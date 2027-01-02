using System.Text.Json;
using Shared.Kernel.Authorization;
using Dapper;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Logging;
using Npgsql;
using Shared.Kernel.Contracts;
using Shared.Kernel.Interactions;
using Modules.Exam.Domain;
using Shared.Kernel.Exceptions;

namespace Modules.Exam.Application;

internal sealed partial class ExamService
{
    public async Task<IReadOnlyList<object>> GetManualGradingQueueAsync(Guid quizId, Guid callerId, CancellationToken ct)
    {
        await EnsureQuizTeacherAsync(quizId, callerId, ct);
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var rows = await conn.QueryAsync(new CommandDefinition(
            """
            SELECT aa.id AS answer_id, aa.attempt_id, qa.student_id, aqs.position, aqs.content_snapshot,
                   aqs.interaction_type, aqs.interaction_config, aqs.max_points, aqs.grading_rubric,
                   aa.text_answer, aa.structured_answer, aa.status, aa.awarded_points
            FROM attempt_answers aa
            JOIN quiz_attempts qa ON qa.id = aa.attempt_id
            JOIN attempt_question_snapshots aqs ON aqs.id = aa.snapshot_id
            WHERE qa.quiz_id = @QuizId
              AND qa.status = 'SUBMITTED'
              AND aa.status = 'NEEDS_MANUAL'
            ORDER BY qa.submitted_at ASC, aqs.position ASC;
            """,
            new { QuizId = quizId },
            cancellationToken: ct));

        return rows.ToList();
    }

    public async Task<object> GetAnswerDownloadAsync(Guid attemptId, Guid answerId, Guid callerId, CancellationToken ct)
    {
        await EnsureAttemptTeacherAsync(attemptId, callerId, ct);
        var file = await (from answer in db.AttemptAnswers
                          join attempt in db.QuizAttempts on answer.AttemptId equals attempt.Id
                          join quiz in db.Quizzes on attempt.QuizId equals quiz.Id
                          join snap in db.AttemptQuestionSnapshots on answer.SnapshotId equals snap.Id
                          where answer.Id == answerId && attempt.Id == attemptId && snap.AttemptId == attemptId
                            && attempt.Status == "SUBMITTED" && snap.InteractionType == QuestionInteractionTypes.FileUpload
                          select new { quiz.ClassId, answer.StructuredAnswer, snap.InteractionConfig })
            .SingleOrDefaultAsync(ct) ?? throw new NotFoundException("Không tìm thấy bài nộp.");
        var key = file.StructuredAnswer == null ? null : ExtractFileKey(file.StructuredAnswer);
        if (string.IsNullOrWhiteSpace(key) || !key.StartsWith($"uploads/{file.ClassId}/submission/", StringComparison.Ordinal)
            || key.Contains("..") || key.Contains('\\'))
            throw new NotFoundException("Không tìm thấy tệp bài làm.");
        var config = QuestionInteractionSupport.ParseEssayUploadConfig(file.InteractionConfig);
        await FileFormatValidator.ValidateStoredObjectAsync(storage, key, config.AllowedExtensions, config.MaxFileSizeMb, ct);
        return new { url = await storage.CreatePresignedDownloadUrlAsync(key, TimeSpan.FromMinutes(5), ct) };
    }

    public async Task<object> GradeManualAnswerAsync(
        Guid attemptId,
        Guid answerId,
        Guid teacherId,
        GradeManualAnswerRequest req,
        CancellationToken ct)
    {
        var classId = await EnsureAttemptTeacherAsync(attemptId, teacherId, ct);
        Guid? promotedJobId = null;
        decimal newFinalScore;
        bool remainingManual;

        await using var tx = await db.Database.BeginTransactionAsync(ct);

        var ans = await db.AttemptAnswers.FirstOrDefaultAsync(a => a.Id == answerId && a.AttemptId == attemptId, ct)
                  ?? throw new NotFoundException("Attempt answer not found.");

        var snap = await db.AttemptQuestionSnapshots.AsNoTracking()
            .FirstAsync(s => s.Id == ans.SnapshotId, ct);

        var roundedPoints = Math.Round(req.AwardedPoints ?? throw new BadRequestException("Chưa nhập điểm."), 2);
        if (roundedPoints < 0 || roundedPoints > snap.MaxPoints)
            throw new BadRequestException($"awarded_points must be within [0, {snap.MaxPoints}].");

        var attempt = await db.QuizAttempts.FirstAsync(a => a.Id == attemptId, ct);
        var quiz = await db.Quizzes.AsNoTracking().FirstAsync(q => q.Id == attempt.QuizId, ct);

        var visibleBefore = attempt.Status == "SUBMITTED"
            && attempt.Decision != "VOID"
            && CanShowScore(quiz)
            && !attempt.NeedsManualGrading;
        var oldFinalScore = attempt.FinalScore;
        var oldFeedback = ans.GraderFeedback;

        var wasAlreadyGraded = ans.Status == "GRADED" && ans.AwardedPoints.HasValue;
        var oldPoints = ans.AwardedPoints;

        ans.AwardedPoints = roundedPoints;
        ans.IsCorrect = roundedPoints >= snap.MaxPoints;
        ans.GraderFeedback = req.Feedback?.Trim();
        ans.GradedBy = teacherId;
        ans.GradedAt = DateTimeOffset.UtcNow;
        ans.Status = "GRADED";
        ans.UpdatedAt = DateTimeOffset.UtcNow;

        await db.SaveChangesAsync(ct);

        var allAnswers = await db.AttemptAnswers.AsNoTracking()
            .Where(a => a.AttemptId == attemptId)
            .ToListAsync(ct);

        newFinalScore = Math.Round(allAnswers.Sum(a => a.AwardedPoints ?? 0m), 2);
        remainingManual = allAnswers.Any(a => a.Status is "PENDING" or "NEEDS_MANUAL");

        attempt.FinalScore = newFinalScore;
        attempt.NeedsManualGrading = remainingManual;
        attempt.UpdatedAt = DateTimeOffset.UtcNow;
        var audited = await db.SaveClassWriteAsync(teacherId, classId, "ATTEMPT_GRADED", "ATTEMPT",
            attemptId, ct, details: new { answerId, oldPoints, newPoints = roundedPoints });

        if (!remainingManual)
        {
            var conn = (NpgsqlConnection)db.Database.GetDbConnection();
            promotedJobId = await conn.ExecuteScalarAsync<Guid?>(new CommandDefinition(
                """
                UPDATE ai_analysis_jobs
                SET status = 'PENDING', updated_at = now()
                WHERE attempt_id = @AttemptId
                  AND status = 'WAITING_MANUAL_GRADING'
                RETURNING id;
                """,
                new { AttemptId = attemptId },
                transaction: tx.GetDbTransaction(),
                cancellationToken: ct));
        }

        // Commit the recalculation request with the corrected score, then dispatch below.
        if (wasAlreadyGraded && oldPoints != roundedPoints && promotedJobId is null)
        {
            promotedJobId = await db.Database.GetDbConnection().ExecuteScalarAsync<Guid>(new CommandDefinition(
                """
                INSERT INTO ai_analysis_jobs (id, student_id, class_id, attempt_id, job_type, status, created_at, updated_at)
                SELECT gen_random_uuid(), @StudentId, class_id, @AttemptId, 'PATH_RECOMMENDATION', 'PENDING', now(), now()
                FROM quizzes WHERE id = @QuizId RETURNING id;
                """,
                new { attempt.StudentId, attempt.QuizId, AttemptId = attemptId }, transaction: tx.GetDbTransaction(), cancellationToken: ct));
        }

        await tx.CommitAsync(ct);

        if (wasAlreadyGraded && !audited)
        {
            await auditLogger.LogAsync(
                teacherId,
                "ANSWER_REGRADED",
                "ATTEMPT_ANSWER",
                answerId.ToString(),
                metadata: new { attemptId, oldPoints, newPoints = roundedPoints },
                ct: ct);
        }

        if (promotedJobId.HasValue)
        {
            var jobIdToDispatch = promotedJobId.Value;
            backgroundJobs.Enqueue<IAiAnalysisDispatcher>(d => d.DispatchJobToAiServiceAsync(jobIdToDispatch, CancellationToken.None));
        }

        var visibleAfter = attempt.Status == "SUBMITTED"
            && attempt.Decision != "VOID"
            && CanShowScore(quiz)
            && !remainingManual;
        var contentChanged = oldFinalScore != newFinalScore
            || oldPoints != roundedPoints
            || !string.Equals(oldFeedback ?? string.Empty, ans.GraderFeedback ?? string.Empty, StringComparison.Ordinal);

        if (visibleAfter && (!visibleBefore || contentChanged))
        {
            var isUpdate = visibleBefore;
            var title = isUpdate
                ? "Điểm bài kiểm tra đã được cập nhật"
                : "Đã có điểm bài kiểm tra";
            var body = isUpdate
                ? $"Kết quả bài kiểm tra \"{quiz.Title}\" vừa được giáo viên cập nhật. Nhấn để xem chi tiết."
                : $"Bài kiểm tra \"{quiz.Title}\" đã có điểm. Nhấn để xem chi tiết kết quả.";
            var payload = new
            {
                classId = quiz.ClassId,
                quizId = quiz.Id,
                attemptId
            };

            try
            {
                await notifications.SendAsync(attempt.StudentId, "QUIZ_GRADED", title, body, payload, ct);
            }
            catch (Exception ex)
            {
                logger.LogError(
                    ex,
                    "Failed to send QUIZ_GRADED notification for AttemptId={AttemptId} StudentId={StudentId}",
                    attemptId,
                    attempt.StudentId);
            }
        }

        return new { answerId, awardedPoints = roundedPoints, finalScore = newFinalScore, needsManualGrading = remainingManual };
    }

    public async Task<object> ReopenAttemptAsync(
        Guid attemptId,
        Guid teacherId,
        ReopenAttemptRequest req,
        CancellationToken ct)
    {
        var classId = await EnsureAttemptTeacherAsync(attemptId, teacherId, ct);
        if (req.ExtraMinutes is < 1 or > 120)
            throw new BadRequestException("extra_minutes must be between 1 and 120.");

        var attempt = await db.QuizAttempts.FirstOrDefaultAsync(a => a.Id == attemptId, ct)
                      ?? throw new NotFoundException("Attempt not found.");

        if (attempt.Status != "SUBMITTED")
            throw new BusinessRuleException("Only SUBMITTED attempts can be reopened.");

        var now = DateTimeOffset.UtcNow;
        var granted = now.AddMinutes(req.ExtraMinutes);
        var newDeadline = granted > attempt.DeadlineAt ? granted : attempt.DeadlineAt;
        if (attempt.SupervisionSnapshot == null && attempt.AttemptMode == "GRADED")
        {
            var quiz = await db.Quizzes.SingleAsync(q => q.Id == attempt.QuizId, ct);
            attempt.SupervisionSnapshot = SupervisionPolicy.From(quiz).Serialize();
        }
        attempt.Status = "IN_PROGRESS";
        attempt.SubmitReason = null;
        attempt.SubmittedAt = null;
        attempt.FinalScore = null;
        attempt.ReopenedUntil = newDeadline;
        attempt.LastHeartbeatAt = now;
        attempt.UpdatedAt = now;

        var audited = await db.SaveClassWriteAsync(teacherId, classId, "ATTEMPT_REOPENED", "QUIZ_ATTEMPT",
            attemptId, ct, details: new { req.ExtraMinutes, req.Reason, newDeadline });

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);
        await conn.ExecuteAsync(new CommandDefinition(
            """
            UPDATE ai_analysis_jobs
            SET status = 'CANCELLED', updated_at = now()
            WHERE attempt_id = @AttemptId AND status IN ('WAITING_MANUAL_GRADING', 'PENDING');
            """,
            new { AttemptId = attemptId },
            cancellationToken: ct));

        var newSessionToken = await IssueExamSessionTokenAsync(attempt.StudentId, attempt.Id, ct);

        backgroundJobs.Schedule<ExamSweeperJobs>(
            j => j.AutoSubmitAttemptAsync(attemptId),
            (newDeadline - now).Add(TimeSpan.FromSeconds(5)));

        if (!audited) await auditLogger.LogAsync(
            teacherId,
            "ATTEMPT_REOPENED",
            "QUIZ_ATTEMPT",
            attemptId.ToString(),
            metadata: new { classId, req.ExtraMinutes, req.Reason, newDeadline },
            ct: ct);

        return new
        {
            attemptId = attempt.Id,
            status = attempt.Status,
            deadlineAt = newDeadline,
            sessionToken = newSessionToken
        };
    }

    private sealed class SubmissionOverviewRow
    {
        public Guid StudentId { get; init; }
        public string FullName { get; init; } = string.Empty;
        public string Email { get; init; } = string.Empty;
        public Guid? AttemptId { get; init; }
        public int? AttemptNumber { get; init; }
        public string? AttemptStatus { get; init; }
        public DateTimeOffset? StartedAt { get; init; }
        public DateTimeOffset? SubmittedAt { get; init; }
        public decimal? FinalScore { get; init; }
        public decimal? AttemptMaxScore { get; init; }
        public bool? NeedsManualGrading { get; init; }
        public int TotalQuestions { get; init; }
        public int AnsweredCount { get; init; }
        public decimal? McqScore { get; init; }
        public decimal? EssayScore { get; init; }
        public int EssayTotalCount { get; init; }
        public int EssayGradedCount { get; init; }
        public int EssayPendingCount { get; init; }
    }

    private static string ResolveGradingStatus(
        string? attemptStatus,
        bool needsManualGrading,
        int essayGradedCount,
        int essayPendingCount)
    {
        if (string.IsNullOrEmpty(attemptStatus)) return "NOT_STARTED";
        if (attemptStatus != "SUBMITTED") return "IN_PROGRESS";
        if (needsManualGrading || essayPendingCount > 0)
            return essayGradedCount > 0 ? "PARTIALLY_GRADED" : "SUBMITTED_PENDING";
        return "GRADED";
    }

    public async Task<object> GetQuizSubmissionsOverviewAsync(Guid quizId, Guid callerId, CancellationToken ct)
    {
        await EnsureQuizTeacherAsync(quizId, callerId, ct);

        var quiz = await db.Quizzes.AsNoTracking()
            .Where(q => q.Id == quizId)
            .Select(q => new { q.Id, q.ClassId, q.Title, q.MaxScore, q.Status, q.Purpose })
            .FirstOrDefaultAsync(ct) ?? throw new NotFoundException("Quiz not found.");

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var rows = (await conn.QueryAsync<SubmissionOverviewRow>(new CommandDefinition(
            """
            WITH latest_attempts AS (
                SELECT DISTINCT ON (qa.student_id)
                    qa.id, qa.student_id, qa.attempt_number, qa.status,
                    qa.started_at, qa.submitted_at, qa.final_score, qa.max_score, qa.needs_manual_grading
                FROM quiz_attempts qa
                WHERE qa.quiz_id = @QuizId
                ORDER BY qa.student_id, qa.attempt_number DESC
            ),
            attempt_stats AS (
                SELECT
                    la.id AS attempt_id,
                    COUNT(aqs.id)::int AS total_questions,
                    COUNT(aa.id) FILTER (
                        WHERE (aa.selected_option_ids IS NOT NULL AND cardinality(aa.selected_option_ids) > 0)
                           OR NULLIF(BTRIM(COALESCE(aa.text_answer, '')), '') IS NOT NULL
                           OR aa.structured_answer IS NOT NULL
                    )::int AS answered_count,
                    COALESCE(SUM(COALESCE(aa.awarded_points, 0)) FILTER (
                        WHERE aqs.type IN ('SINGLE', 'MULTI', 'TRUE_FALSE')
                           OR (aqs.type = 'SHORT' AND aa.status = 'GRADED' AND aa.graded_by IS NULL)
                    ), 0) AS mcq_score,
                    COUNT(aqs.id) FILTER (
                        WHERE aqs.type IN ('ESSAY', 'FILE')
                           OR aa.status = 'NEEDS_MANUAL'
                           OR aa.graded_by IS NOT NULL
                    )::int AS essay_total_count,
                    COUNT(aa.id) FILTER (
                        WHERE (aqs.type IN ('ESSAY', 'FILE') OR aa.graded_by IS NOT NULL)
                          AND aa.status = 'GRADED'
                    )::int AS essay_graded_count,
                    COUNT(aa.id) FILTER (
                        WHERE aa.status IN ('PENDING', 'NEEDS_MANUAL')
                    )::int AS essay_pending_count,
                    SUM(aa.awarded_points) FILTER (
                        WHERE (aqs.type IN ('ESSAY', 'FILE') OR aa.graded_by IS NOT NULL)
                          AND aa.status = 'GRADED'
                    ) AS essay_score
                FROM latest_attempts la
                LEFT JOIN attempt_question_snapshots aqs ON aqs.attempt_id = la.id
                LEFT JOIN attempt_answers aa ON aa.snapshot_id = aqs.id AND aa.attempt_id = la.id
                GROUP BY la.id
            )
            SELECT
                u.id AS StudentId,
                u.full_name AS FullName,
                u.email AS Email,
                la.id AS AttemptId,
                la.attempt_number AS AttemptNumber,
                la.status AS AttemptStatus,
                la.started_at AS StartedAt,
                la.submitted_at AS SubmittedAt,
                la.final_score AS FinalScore,
                la.max_score AS AttemptMaxScore,
                la.needs_manual_grading AS NeedsManualGrading,
                COALESCE(ast.total_questions, 0) AS TotalQuestions,
                COALESCE(ast.answered_count, 0) AS AnsweredCount,
                ast.mcq_score AS McqScore,
                ast.essay_score AS EssayScore,
                COALESCE(ast.essay_total_count, 0) AS EssayTotalCount,
                COALESCE(ast.essay_graded_count, 0) AS EssayGradedCount,
                COALESCE(ast.essay_pending_count, 0) AS EssayPendingCount
            FROM class_enrollments ce
            JOIN users u ON u.id = ce.student_id
            LEFT JOIN latest_attempts la ON la.student_id = ce.student_id
            LEFT JOIN attempt_stats ast ON ast.attempt_id = la.id
            WHERE ce.class_id = @ClassId
              AND ce.status = 'ACTIVE'
            ORDER BY u.full_name ASC, u.email ASC;
            """,
            new { QuizId = quizId, quiz.ClassId },
            cancellationToken: ct))).ToList();

        var students = rows.Select(r =>
        {
            var isSubmitted = r.AttemptStatus == "SUBMITTED";
            var needsManual = r.NeedsManualGrading ?? false;
            var gradingStatus = ResolveGradingStatus(r.AttemptStatus, needsManual, r.EssayGradedCount, r.EssayPendingCount);
            decimal? mcqScore = isSubmitted ? Math.Round(r.McqScore ?? 0m, 2) : null;
            decimal? essayScore = isSubmitted && r.EssayGradedCount > 0 && r.EssayScore.HasValue
                ? Math.Round(r.EssayScore.Value, 2)
                : null;
            decimal? totalScore = isSubmitted && !needsManual && r.EssayPendingCount == 0
                ? r.FinalScore
                : null;

            return new
            {
                studentId = r.StudentId,
                fullName = r.FullName,
                email = r.Email,
                attemptId = r.AttemptId,
                attemptNumber = r.AttemptNumber,
                attemptStatus = r.AttemptStatus,
                gradingStatus,
                startedAt = r.StartedAt,
                submittedAt = r.SubmittedAt,
                totalQuestions = r.TotalQuestions,
                answeredCount = r.AnsweredCount,
                mcqScore,
                essayScore,
                totalScore,
                maxScore = r.AttemptMaxScore ?? quiz.MaxScore,
                needsManualGrading = needsManual,
                essayTotalCount = r.EssayTotalCount,
                essayGradedCount = r.EssayGradedCount,
                essayPendingCount = r.EssayPendingCount,
            };
        }).ToList();

        return new
        {
            quizId = quiz.Id,
            quizTitle = quiz.Title,
            classId = quiz.ClassId,
            maxScore = quiz.MaxScore,
            quizStatus = quiz.Status,
            students
        };
    }

    public async Task<object> GetAttemptTeacherReviewAsync(Guid attemptId, Guid callerId, CancellationToken ct)
    {
        var classId = await EnsureAttemptTeacherAsync(attemptId, callerId, ct);

        var attempt = await db.QuizAttempts.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == attemptId, ct)
            ?? throw new NotFoundException("Attempt not found.");

        var quiz = await db.Quizzes.AsNoTracking()
            .FirstOrDefaultAsync(q => q.Id == attempt.QuizId, ct)
            ?? throw new NotFoundException("Quiz not found.");

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var meta = await conn.QuerySingleOrDefaultAsync<(string StudentName, string StudentEmail, string ClassName)>(
            new CommandDefinition(
                """
                SELECT u.full_name AS StudentName, u.email AS StudentEmail, c.name AS ClassName
                FROM users u, classes c
                WHERE u.id = @StudentId AND c.id = @ClassId;
                """,
                new { attempt.StudentId, ClassId = classId },
                cancellationToken: ct));

        var snapshots = await db.AttemptQuestionSnapshots.AsNoTracking()
            .Where(s => s.AttemptId == attemptId)
            .OrderBy(s => s.Position)
            .ToListAsync(ct);

        var answers = await db.AttemptAnswers.AsNoTracking()
            .Where(a => a.AttemptId == attemptId)
            .ToDictionaryAsync(a => a.SnapshotId, ct);

        static JsonElement? ParseJson(string? raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return null;
            try
            {
                using var doc = JsonDocument.Parse(raw);
                return doc.RootElement.Clone();
            }
            catch
            {
                return null;
            }
        }

        var items = snapshots.Select(s =>
        {
            answers.TryGetValue(s.Id, out var a);
            var isManual = s.Type is "ESSAY" or "FILE"
                || a?.Status == "NEEDS_MANUAL"
                || a?.GradedBy != null;

            return new
            {
                answerId = a?.Id,
                snapshotId = s.Id,
                position = s.Position,
                type = s.Type,
                interactionType = QuestionInteractionTypes.Normalize(s.InteractionType, s.Type),
                interactionConfig = ParseJson(s.InteractionConfig),
                contentSnapshot = s.ContentSnapshot,
                maxPoints = s.MaxPoints,
                optionsSnapshot = ParseJson(s.OptionsSnapshot),
                correctOptionIds = s.CorrectOptionIds ?? Array.Empty<Guid>(),
                selectedOptionIds = a?.SelectedOptionIds ?? Array.Empty<Guid>(),
                textAnswer = a?.TextAnswer,
                structuredAnswer = ParseJson(a?.StructuredAnswer),
                acceptedAnswers = ParseJson(s.AcceptedAnswers),
                gradingRubric = ParseJson(s.GradingRubric),
                explanation = s.Explanation,
                status = a?.Status ?? "PENDING",
                awardedPoints = a?.AwardedPoints,
                isCorrect = a?.IsCorrect,
                graderFeedback = a?.GraderFeedback,
                gradedAt = a?.GradedAt,
                isManual,
            };
        }).ToList();

        var isSubmitted = attempt.Status == "SUBMITTED";
        var essayTotalCount = items.Count(x => x.isManual);
        var essayGradedCount = items.Count(x => x.isManual && x.status == "GRADED");
        var essayPendingCount = isSubmitted ? items.Count(x => x.status is "PENDING" or "NEEDS_MANUAL") : 0;
        var gradingStatus = ResolveGradingStatus(attempt.Status, attempt.NeedsManualGrading, essayGradedCount, essayPendingCount);

        decimal? mcqScore = isSubmitted
            ? Math.Round(items.Where(x => !x.isManual).Sum(x => x.awardedPoints ?? 0m), 2)
            : null;
        decimal? essayScore = isSubmitted && essayGradedCount > 0
            ? Math.Round(items.Where(x => x.isManual && x.status == "GRADED").Sum(x => x.awardedPoints ?? 0m), 2)
            : null;
        decimal? finalScore = isSubmitted && !attempt.NeedsManualGrading && essayPendingCount == 0
            ? attempt.FinalScore
            : null;

        return new
        {
            attemptId = attempt.Id,
            quizId = quiz.Id,
            quizTitle = quiz.Title,
            classId,
            className = meta.ClassName ?? string.Empty,
            studentId = attempt.StudentId,
            studentName = meta.StudentName ?? string.Empty,
            studentEmail = meta.StudentEmail ?? string.Empty,
            attemptNumber = attempt.AttemptNumber,
            status = attempt.Status,
            gradingStatus,
            startedAt = attempt.StartedAt,
            submittedAt = attempt.SubmittedAt,
            maxScore = attempt.MaxScore,
            mcqScore,
            essayScore,
            finalScore,
            needsManualGrading = attempt.NeedsManualGrading,
            essayTotalCount,
            essayGradedCount,
            essayPendingCount,
            items
        };
    }
}
