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
}
