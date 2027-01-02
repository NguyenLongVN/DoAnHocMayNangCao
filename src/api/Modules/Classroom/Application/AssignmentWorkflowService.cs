using Shared.Kernel.Authorization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Dapper;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using Modules.Classroom.Domain;
using Npgsql;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Interactions;
using Shared.Kernel.Results;

namespace Modules.Classroom.Application;

public sealed record QuestionImageRef(string ObjectKey, string MimeType, long SizeBytes, string? Alt = null, int Position = 0);

public sealed record AssignmentQuestionOptionInput(
    string? Id,
    string Label,
    string Content,
    bool IsCorrect,
    int Position,
    List<QuestionImageRef>? Images = null);

public sealed record AssignmentQuestionInput(
    Guid? Id,
    Guid? SourceQuestionId,
    Guid? TopicId,
    int Position,
    string QuestionType,
    string Content,
    List<AssignmentQuestionOptionInput>? Options,
    JsonElement? AcceptedAnswers,
    JsonElement? GradingRubric,
    string? Explanation,
    decimal MaxPoints,
    string? SectionTitle = null,
    string? SectionInstructions = null,
    string? InteractionType = null,
    JsonElement? InteractionConfig = null);

public sealed record SyncAssignmentQuestionsRequest(List<AssignmentQuestionInput> Questions);

public sealed record SaveDraftAnswerInput(
    Guid AssignmentQuestionId,
    List<string>? SelectedOptionIds,
    string? TextAnswer,
    string? AttachmentKey,
    string? AttachmentMime,
    long? FileSizeBytes,
    int ClientSeq,
    JsonElement? StructuredAnswer = null);

public sealed record SaveAssignmentDraftRequest(int? RowVersion, List<SaveDraftAnswerInput> Answers);

public sealed record SubmitAssignmentAnswersRequest(int? RowVersion, List<SaveDraftAnswerInput>? Answers);

public sealed record GradeAnswerInput(Guid SubmissionAnswerId, decimal? AwardedPoints, string? Feedback);

public sealed record GradeSubmissionAnswersRequest(List<GradeAnswerInput> Answers, string? OverallFeedback, bool? PublishGrades);

internal sealed partial class MaterialAndAssignmentService
{
    private static readonly JsonSerializerOptions CamelJsonOptions = new(JsonSerializerDefaults.Web);

    private static readonly HashSet<string> ValidQuestionTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "SINGLE", "MULTI", "TRUE_FALSE", "SHORT", "ESSAY", "FILE"
    };

    private static void ValidateAssignmentDates(DateTimeOffset? openAt, DateTimeOffset? dueAt, DateTimeOffset? closeAt)
    {
        if (openAt.HasValue && closeAt.HasValue && closeAt <= openAt)
            throw new BadRequestException("close_at must be greater than open_at.");
        if (openAt.HasValue && dueAt.HasValue && dueAt <= openAt)
            throw new BadRequestException("due_at must be greater than open_at.");
        if (dueAt.HasValue && closeAt.HasValue && closeAt < dueAt)
            throw new BadRequestException("close_at must be greater than or equal to due_at.");
    }

    private async Task ValidateAssignmentForPublishAsync(
        Guid assignmentId,
        string title,
        string? instructions,
        decimal maxScore,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(title))
            throw new BadRequestException("Không thể xuất bản: thiếu tiêu đề bài tập.");

        var questions = await db.AssignmentQuestions.AsNoTracking()
            .Where(q => q.AssignmentId == assignmentId && q.IsActive)
            .OrderBy(q => q.Position)
            .ToListAsync(ct);

        if (questions.Count == 0 && string.IsNullOrWhiteSpace(instructions))
            throw new BadRequestException("Không thể xuất bản: bài tập cần có ít nhất 1 câu hỏi hoặc hướng dẫn làm bài.");

        if (questions.Count > 0)
        {
            var sumPoints = Math.Round(questions.Sum(q => q.MaxPoints), 2);
            if (sumPoints != Math.Round(maxScore, 2))
                throw new BusinessRuleException(
                    $"Tổng điểm các câu hỏi ({sumPoints}) phải bằng điểm tối đa bài tập ({Math.Round(maxScore, 2)}).");

            foreach (var q in questions)
            {
                if (q.MaxPoints <= 0)
                    throw new BadRequestException($"Câu hỏi #{q.Position} phải có điểm lớn hơn 0.");

                var normType = QuestionInteractionTypes.Normalize(q.InteractionType, q.QuestionType);
                if (QuestionInteractionTypes.IsInteractiveStructured(normType))
                {
                    var (_, cfgErr) = QuestionInteractionSupport.ValidateAndNormalizeConfig(normType, q.InteractionConfig);
                    if (!string.IsNullOrEmpty(cfgErr))
                        throw new BadRequestException($"Câu hỏi #{q.Position}: {cfgErr}");
                }
                else if (normType is QuestionInteractionTypes.SingleChoice or QuestionInteractionTypes.MultiChoice or QuestionInteractionTypes.TrueFalse)
                {
                    var opts = DeserializeOptions(q.OptionsJson);
                    if (opts.Count < 2)
                        throw new BadRequestException($"Câu hỏi #{q.Position} cần ít nhất 2 lựa chọn.");
                    var correctCount = opts.Count(o => o.IsCorrect);
                    if (correctCount == 0)
                        throw new BadRequestException($"Câu hỏi #{q.Position} chưa chọn đáp án đúng.");
                    if (normType is QuestionInteractionTypes.SingleChoice or QuestionInteractionTypes.TrueFalse && correctCount != 1)
                        throw new BadRequestException($"Câu hỏi #{q.Position} chỉ được có đúng 1 đáp án đúng.");
                }
                else if (normType == QuestionInteractionTypes.ShortAnswer)
                {
                    var accepted = ParseAcceptedAnswers(q.AcceptedAnswersJson);
                    if (accepted.Answers.Count == 0)
                        throw new BadRequestException($"Câu trả lời ngắn #{q.Position} cần ít nhất 1 đáp án mẫu.");
                }
            }
        }
    }

    public async Task<IReadOnlyList<object>> ListClassAssignmentsAsync(Guid classId, Guid userId, string? assignmentType, CancellationToken ct)
    {
        var isTeacher = await membershipChecker.CanManageClassAsync(userId, classId, ct);

        var query = db.Assignments.AsNoTracking()
            .Where(a => a.ClassId == classId && a.IsActive);

        if (!isTeacher)
            query = query.Where(a => a.Status != "DRAFT");

        if (!string.IsNullOrWhiteSpace(assignmentType))
        {
            var normalizedType = assignmentType.Trim().ToUpperInvariant();
            query = query.Where(a => a.AssignmentType == normalizedType);
        }

        var assignments = await query.OrderByDescending(a => a.CreatedAt).ToListAsync(ct);
        var ids = assignments.Select(a => a.Id).ToList();
        if (ids.Count == 0)
            return Array.Empty<object>();

        var qCounts = await db.AssignmentQuestions.AsNoTracking()
            .Where(q => ids.Contains(q.AssignmentId) && q.IsActive)
            .GroupBy(q => q.AssignmentId)
            .Select(g => new { AssignmentId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.AssignmentId, x => x.Count, ct);

        var topicRows = await db.AssignmentTopics.AsNoTracking()
            .Where(at => ids.Contains(at.AssignmentId))
            .ToListAsync(ct);
        var topicsByAssign = topicRows.GroupBy(t => t.AssignmentId)
            .ToDictionary(g => g.Key, g => g.Select(x => new { x.TopicId, x.Weight }).ToList());

        Dictionary<Guid, int> submittedCounts = new();
        Dictionary<Guid, Submission> myLatestSubs = new();

        if (isTeacher)
        {
            submittedCounts = await db.Submissions.AsNoTracking()
                .Where(s => ids.Contains(s.AssignmentId) && s.Status != "DRAFT")
                .GroupBy(s => s.AssignmentId)
                .Select(g => new { AssignmentId = g.Key, Count = g.Select(s => s.StudentId).Distinct().Count() })
                .ToDictionaryAsync(x => x.AssignmentId, x => x.Count, ct);
        }
        else
        {
            var mySubs = await db.Submissions.AsNoTracking()
                .Where(s => ids.Contains(s.AssignmentId) && s.StudentId == userId)
                .OrderByDescending(s => s.Version)
                .ToListAsync(ct);
            foreach (var s in mySubs)
            {
                myLatestSubs.TryAdd(s.AssignmentId, s);
            }
        }

        var linkedQuizIds = assignments
            .Where(a => a.LinkedQuizId.HasValue)
            .Select(a => a.LinkedQuizId!.Value)
            .Distinct()
            .ToArray();

        var linkedQuizMeta = new Dictionary<Guid, LinkedQuizMetaRow>();
        var quizSubmittedStudentCounts = new Dictionary<Guid, int>();
        var studentQuizProgress = new Dictionary<Guid, (int AttemptCount, decimal? BestScore, Guid? ActiveAttemptId, Guid? LatestAttemptId)>();

        if (linkedQuizIds.Length > 0)
        {
            var conn = (NpgsqlConnection)db.Database.GetDbConnection();
            if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

            var metaRows = await conn.QueryAsync<LinkedQuizMetaRow>(new CommandDefinition(
                """
                SELECT q.id AS QuizId,
                       q.duration_minutes AS DurationMinutes,
                       q.max_attempts AS MaxAttempts,
                       q.show_correct_answers AS ShowAnswersAfterSubmit,
                       q.selection_mode AS SelectionMode,
                       q.matrix::text AS MatrixJson,
                       (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id)::int AS ManualQuestionCount
                FROM quizzes q
                WHERE q.id = ANY(@QuizIds);
                """,
                new { QuizIds = linkedQuizIds },
                cancellationToken: ct));
            foreach (var row in metaRows)
                linkedQuizMeta[row.QuizId] = row;

            if (isTeacher)
            {
                var qSubRows = await conn.QueryAsync<(Guid QuizId, int Count)>(new CommandDefinition(
                    """
                    SELECT quiz_id AS QuizId,
                           COUNT(DISTINCT student_id)::int AS Count
                    FROM quiz_attempts
                    WHERE quiz_id = ANY(@QuizIds)
                      AND attempt_mode = 'GRADED'
                      AND status = 'SUBMITTED'
                    GROUP BY quiz_id;
                    """,
                    new { QuizIds = linkedQuizIds },
                    cancellationToken: ct));
                foreach (var row in qSubRows)
                    quizSubmittedStudentCounts[row.QuizId] = row.Count;
            }
            else
            {
                var attemptRows = (await conn.QueryAsync<StudentLinkedAttemptRow>(new CommandDefinition(
                    """
                    SELECT id AS Id,
                           quiz_id AS QuizId,
                           status AS Status,
                           final_score AS FinalScore,
                           deadline_at AS DeadlineAt,
                           reopened_until AS ReopenedUntil,
                           submitted_at AS SubmittedAt
                    FROM quiz_attempts
                    WHERE quiz_id = ANY(@QuizIds)
                      AND student_id = @StudentId
                      AND attempt_mode = 'GRADED'
                    ORDER BY attempt_number DESC;
                    """,
                    new { QuizIds = linkedQuizIds, StudentId = userId },
                    cancellationToken: ct))).ToList();

                var now = DateTimeOffset.UtcNow;
                foreach (var grp in attemptRows.GroupBy(x => x.QuizId))
                {
                    var submitted = grp.Where(x => x.Status == "SUBMITTED").ToList();
                    var active = grp.FirstOrDefault(x =>
                        x.Status == "IN_PROGRESS" &&
                        (x.ReopenedUntil > now || x.DeadlineAt > now));
                    decimal? best = submitted.Where(x => x.FinalScore.HasValue).Select(x => x.FinalScore!.Value) is var scores && scores.Any()
                        ? scores.Max()
                        : null;
                    studentQuizProgress[grp.Key] = (
                        grp.Count(),
                        best,
                        active?.Id,
                        submitted.FirstOrDefault()?.Id);
                }
            }
        }

        return assignments.Select(a =>
        {
            myLatestSubs.TryGetValue(a.Id, out var mySub);
            var isExam = string.Equals(a.AssignmentType, "EXAM", StringComparison.OrdinalIgnoreCase);
            var isQuizHomework = string.Equals(a.AssignmentType, "QUIZ_HOMEWORK", StringComparison.OrdinalIgnoreCase) && a.LinkedQuizId.HasValue;

            if (isQuizHomework)
            {
                linkedQuizMeta.TryGetValue(a.LinkedQuizId!.Value, out var qMeta);
                var qCount = qMeta is null ? 0
                    : string.Equals(qMeta.SelectionMode, "MATRIX", StringComparison.OrdinalIgnoreCase)
                        ? CountLinkedMatrixQuestions(qMeta.MatrixJson)
                        : qMeta.ManualQuestionCount;

                studentQuizProgress.TryGetValue(a.LinkedQuizId.Value, out var prog);
                var qStuStatus = prog.ActiveAttemptId.HasValue
                    ? "IN_PROGRESS"
                    : prog.AttemptCount > 0 ? "SUBMITTED" : null;

                return (object)new
                {
                    a.Id,
                    a.ClassId,
                    a.CreatedBy,
                    a.Title,
                    a.AssignmentType,
                    a.LinkedQuizId,
                    a.Description,
                    instructions = a.Instructions,
                    a.MaxScore,
                    a.OpenAt,
                    a.DueAt,
                    a.CloseAt,
                    a.AllowLate,
                    a.ShowCorrectAnswers,
                    showAnswersAfterSubmit = qMeta?.ShowAnswersAfterSubmit ?? a.ShowCorrectAnswers,
                    durationMinutes = qMeta?.DurationMinutes,
                    maxAttempts = qMeta?.MaxAttempts,
                    a.PublishGradesPolicy,
                    a.Status,
                    a.IsActive,
                    a.RowVersion,
                    a.CreatedAt,
                    a.UpdatedAt,
                    questionCount = qCount,
                    topics = topicsByAssign.TryGetValue(a.Id, out var tListQ) ? (object)tListQ : Array.Empty<object>(),
                    submittedStudentCount = isTeacher ? quizSubmittedStudentCounts.GetValueOrDefault(a.LinkedQuizId.Value, 0) : (int?)null,
                    myAttemptCount = isTeacher ? (int?)null : prog.AttemptCount,
                    myBestScore = isTeacher ? null : prog.BestScore,
                    myActiveAttemptId = isTeacher ? null : prog.ActiveAttemptId,
                    myLatestAttemptId = isTeacher ? null : prog.LatestAttemptId,
                    mySubmissionStatus = isTeacher ? null : qStuStatus,
                    mySubmissionScore = isTeacher ? null : prog.BestScore,
                };
            }

            var canSeeScore = mySub != null && CanShowResult(a, mySub);
            var studentStatus = mySub?.ScanStatus == "REJECTED" ? "REJECTED"
                : isExam && mySub is not null && mySub.Status is "SUBMITTED" or "LATE" or "GRADED"
                ? "SUBMITTED"
                : mySub?.Status;
            return (object)new
            {
                a.Id,
                a.ClassId,
                a.CreatedBy,
                a.Title,
                a.AssignmentType,
                a.LinkedQuizId,
                a.Description,
                instructions = !isTeacher && IsBeforeOpening(a) ? null : a.Instructions,
                a.MaxScore,
                a.OpenAt,
                a.DueAt,
                a.CloseAt,
                a.AllowLate,
                a.ShowCorrectAnswers,
                a.PublishGradesPolicy,
                a.Status,
                a.RequireFileSubmission,
                allowedFileExtensions = a.AllowedFileExtensionsList,
                a.MaxFileSizeMb,
                a.IsActive,
                a.RowVersion,
                a.CreatedAt,
                a.UpdatedAt,
                questionCount = qCounts.GetValueOrDefault(a.Id, 0),
                topics = topicsByAssign.TryGetValue(a.Id, out var tList) ? (object)tList : Array.Empty<object>(),
                submittedStudentCount = isTeacher ? submittedCounts.GetValueOrDefault(a.Id, 0) : (int?)null,
                mySubmissionStatus = studentStatus,
                mySubmissionScore = canSeeScore ? mySub?.Score : null
            };
        }).ToList();
    }

    internal static bool CanShowResult(Assignment assignment, Submission submission) =>
        submission.Status == "GRADED" && submission.ScanStatus == "CLEAN" &&
        submission.GradesPublished && !submission.NeedsManualGrading &&
        assignment.PublishGradesPolicy switch
        {
            "NEVER" => false,
            "AFTER_CLOSE" => assignment.CloseAt <= DateTimeOffset.UtcNow || assignment.Status == "CLOSED",
            _ => true
        };

    private static bool IsBeforeOpening(Assignment a) =>
        a.AssignmentType == "EXAM" && a.OpenAt > DateTimeOffset.UtcNow;

    private static object WaitingForExam(Assignment a) => new
    {
        assignment = new { a.Id, a.ClassId, a.AssignmentType, a.Title, a.Description, a.OpenAt, a.CloseAt, status = "NOT_OPENED" }
    };

    public async Task<object> GetAssignmentDetailAsync(Guid assignmentId, Guid userId, CancellationToken ct)
    {
        var assignment = await db.Assignments.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
            ?? throw new NotFoundException("Assignment not found.");

        var isTeacher = await membershipChecker.CanManageClassAsync(userId, assignment.ClassId, ct);

        if (!isTeacher && assignment.Status == "DRAFT")
            throw new ForbiddenException("Bài tập chưa được xuất bản.");
        if (!isTeacher && IsBeforeOpening(assignment)) return WaitingForExam(assignment);

        var topics = await db.AssignmentTopics.AsNoTracking()
            .Where(t => t.AssignmentId == assignmentId)
            .Select(t => new { t.TopicId, t.Weight })
            .ToListAsync(ct);

        if (string.Equals(assignment.AssignmentType, "QUIZ_HOMEWORK", StringComparison.OrdinalIgnoreCase) &&
            assignment.LinkedQuizId.HasValue)
        {
            var conn = (NpgsqlConnection)db.Database.GetDbConnection();
            if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);
            var qMeta = await conn.QuerySingleOrDefaultAsync<LinkedQuizMetaRow>(new CommandDefinition(
                """
                SELECT q.id AS QuizId,
                       q.duration_minutes AS DurationMinutes,
                       q.max_attempts AS MaxAttempts,
                       q.show_correct_answers AS ShowAnswersAfterSubmit,
                       q.selection_mode AS SelectionMode,
                       q.matrix::text AS MatrixJson,
                       (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id)::int AS ManualQuestionCount
                FROM quizzes q
                WHERE q.id = @QuizId
                LIMIT 1;
                """,
                new { QuizId = assignment.LinkedQuizId.Value },
                cancellationToken: ct));

            var qCount = qMeta is null ? 0
                : string.Equals(qMeta.SelectionMode, "MATRIX", StringComparison.OrdinalIgnoreCase)
                    ? CountLinkedMatrixQuestions(qMeta.MatrixJson)
                    : qMeta.ManualQuestionCount;

            var attemptCount = await conn.ExecuteScalarAsync<int>(new CommandDefinition(
                "SELECT COUNT(*)::int FROM quiz_attempts WHERE quiz_id = @QuizId AND attempt_mode = 'GRADED';",
                new { QuizId = assignment.LinkedQuizId.Value },
                cancellationToken: ct));

            if (isTeacher)
            {
                var studentAttempts = (await conn.QueryAsync(new CommandDefinition(
                    """
                    SELECT qa.id AS AttemptId,
                           qa.student_id AS StudentId,
                           u.full_name AS StudentName,
                           u.email AS StudentEmail,
                           qa.attempt_number AS AttemptNumber,
                           qa.status AS Status,
                           qa.started_at AS StartedAt,
                           qa.submitted_at AS SubmittedAt,
                           qa.final_score AS FinalScore,
                           qa.max_score AS MaxScore,
                           qa.needs_manual_grading AS NeedsManualGrading
                    FROM quiz_attempts qa
                    JOIN users u ON u.id = qa.student_id
                    WHERE qa.quiz_id = @QuizId
                      AND qa.attempt_mode = 'GRADED'
                    ORDER BY qa.submitted_at DESC NULLS LAST, qa.started_at DESC;
                    """,
                    new { QuizId = assignment.LinkedQuizId.Value },
                    cancellationToken: ct))).ToList();

                return new
                {
                    assignment,
                    topics,
                    questions = Array.Empty<object>(),
                    hasSubmissions = attemptCount > 0,
                    hasAnyWork = attemptCount > 0,
                    linkedQuiz = qMeta is null ? null : new
                    {
                        id = qMeta.QuizId,
                        qMeta.DurationMinutes,
                        qMeta.MaxAttempts,
                        qMeta.ShowAnswersAfterSubmit,
                        qMeta.SelectionMode,
                        questionCount = qCount,
                    },
                    studentAttempts,
                };
            }

            var myAttempts = (await conn.QueryAsync<StudentLinkedAttemptDetailRow>(new CommandDefinition(
                """
                SELECT id AS Id,
                       attempt_number AS AttemptNumber,
                       status AS Status,
                       started_at AS StartedAt,
                       submitted_at AS SubmittedAt,
                       final_score AS FinalScore,
                       max_score AS MaxScore,
                       deadline_at AS DeadlineAt,
                       reopened_until AS ReopenedUntil,
                       needs_manual_grading AS NeedsManualGrading
                FROM quiz_attempts
                WHERE quiz_id = @QuizId
                  AND student_id = @StudentId
                  AND attempt_mode = 'GRADED'
                ORDER BY attempt_number DESC;
                """,
                new { QuizId = assignment.LinkedQuizId.Value, StudentId = userId },
                cancellationToken: ct))).ToList();

            var now = DateTimeOffset.UtcNow;
            var activeAttemptId = myAttempts
                .Where(a => a.Status == "IN_PROGRESS" && (a.ReopenedUntil > now || a.DeadlineAt > now))
                .Select(a => (Guid?)a.Id)
                .FirstOrDefault();
            var submittedScores = myAttempts.Where(a => a.Status == "SUBMITTED" && a.FinalScore.HasValue)
                .Select(a => a.FinalScore!.Value).ToList();
            decimal? bestScore = submittedScores.Count > 0 ? submittedScores.Max() : null;

            return new
            {
                assignment,
                topics,
                questions = Array.Empty<object>(),
                hasSubmissions = myAttempts.Any(a => a.Status == "SUBMITTED"),
                hasAnyWork = myAttempts.Count > 0,
                linkedQuiz = qMeta is null ? null : new
                {
                    id = qMeta.QuizId,
                    qMeta.DurationMinutes,
                    qMeta.MaxAttempts,
                    qMeta.ShowAnswersAfterSubmit,
                    qMeta.SelectionMode,
                    questionCount = qCount,
                },
                attempts = myAttempts.Select(a => new
                {
                    a.Id,
                    a.AttemptNumber,
                    a.Status,
                    a.StartedAt,
                    a.SubmittedAt,
                    a.FinalScore,
                    a.MaxScore,
                    a.NeedsManualGrading,
                }),
                activeAttemptId,
                bestScore,
            };
        }

        var questions = await db.AssignmentQuestions.AsNoTracking()
            .Where(q => q.AssignmentId == assignmentId && q.IsActive)
            .OrderBy(q => q.Position)
            .ToListAsync(ct);

        var hasSubmissions = await db.Submissions.AsNoTracking()
            .AnyAsync(s => s.AssignmentId == assignmentId && s.Status != "DRAFT", ct);
        var hasAnyWork = hasSubmissions || await db.Submissions.AsNoTracking()
            .AnyAsync(s => s.AssignmentId == assignmentId, ct);

        var mappedQuestions = questions.Select(q => MapQuestionDto(q, includeSecrets: isTeacher)).ToList();

        return new
        {
            assignment,
            topics,
            questions = mappedQuestions,
            hasSubmissions, hasAnyWork
        };
    }

    public async Task<object> SyncAssignmentQuestionsAsync(
        Guid assignmentId, Guid actorId,
        SyncAssignmentQuestionsRequest req,
        CancellationToken ct)
    {
        var assignment = await db.Assignments.FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
                         ?? throw new NotFoundException("Assignment not found.");

        if (assignment.Status != "DRAFT")
            throw new ConflictException(
                "Cần thu hồi bài tập về trạng thái Nháp trước khi chỉnh sửa.",
                ErrorCode.AssignmentMustRevokeToDraft);

        var hasAnyAnswersOrSubs = await db.Submissions.AsNoTracking()
            .AnyAsync(s => s.AssignmentId == assignmentId, ct);
        if (hasAnyAnswersOrSubs)
            throw new ConflictException(
                "Không thể chỉnh sửa hoặc xóa câu hỏi khi đã có học sinh làm hoặc nộp bài.",
                ErrorCode.AssignmentHasSubmissions);

        var incoming = req.Questions ?? [];
        var bankIds = incoming
            .Where(q => q.SourceQuestionId.HasValue)
            .Select(q => q.SourceQuestionId!.Value)
            .Distinct()
            .ToList();

        var bankMap = bankIds.Count > 0
            ? (await questionBankReader.GetQuestionsByIdsAsync(assignment.CreatedBy,
                await db.Classes.Where(c => c.Id == assignment.ClassId).Select(c => c.SubjectId).SingleAsync(ct),
                bankIds, assignment.ClassId, ct)).ToDictionary(x => x.Id)
            : new Dictionary<Guid, SnapshotSourceQuestion>();

        if (bankMap.Count != bankIds.Count)
            throw new BadRequestException("Câu hỏi phải thuộc ngân hàng câu hỏi của lớp này.");

        var existingQuestions = await db.AssignmentQuestions
            .Where(q => q.AssignmentId == assignmentId)
            .ToListAsync(ct);
        var existingById = existingQuestions.ToDictionary(q => q.Id);

        var keepIds = new HashSet<Guid>();
        var resultList = new List<AssignmentQuestion>();

        for (var i = 0; i < incoming.Count; i++)
        {
            var item = incoming[i];
            var position = item.Position > 0 ? item.Position : i + 1;
            if (item.MaxPoints <= 0)
                throw new BadRequestException($"Câu hỏi #{position} phải có điểm lớn hơn 0.");

            string qType;
            string interactionType;
            string? interactionConfigJson;
            string content;
            string? optionsJson;
            string? acceptedJson;
            string? rubricJson;
            string? explanation;
            Guid? topicId = item.TopicId;

            if (string.IsNullOrWhiteSpace(item.Content) && item.SourceQuestionId.HasValue && bankMap.TryGetValue(item.SourceQuestionId.Value, out var src))
            {
                qType = src.Type;
                interactionType = QuestionInteractionTypes.Normalize(src.InteractionType, src.Type);
                interactionConfigJson = src.InteractionConfigJson;
                content = src.Content;
                optionsJson = src.Options.Count > 0
                    ? JsonSerializer.Serialize(src.Options.Select(o => new AssignmentQuestionOptionInput(
                        o.Id.ToString(), o.Label, o.Content, o.IsCorrect, o.Position)), CamelJsonOptions)
                    : null;
                acceptedJson = src.AcceptedAnswersJson;
                rubricJson = src.GradingRubricJson;
                explanation = src.Explanation;
                topicId ??= src.Topics.OrderByDescending(t => t.Weight).Select(t => (Guid?)t.TopicId).FirstOrDefault();
            }
            else
            {
                var rawQType = item.QuestionType.Trim().ToUpperInvariant();
                interactionType = QuestionInteractionTypes.Normalize(item.InteractionType, rawQType);
                if (!ValidQuestionTypes.Contains(rawQType) && !QuestionInteractionTypes.All.Contains(rawQType))
                    throw new BadRequestException($"Loại câu hỏi không hợp lệ: {item.QuestionType}");
                if (string.IsNullOrWhiteSpace(item.Content))
                    throw new BadRequestException($"Câu hỏi #{position} thiếu nội dung.");

                qType = interactionType switch
                {
                    QuestionInteractionTypes.TrueFalse => "TRUE_FALSE",
                    QuestionInteractionTypes.Essay => "ESSAY",
                    QuestionInteractionTypes.FileUpload => "FILE",
                    _ => QuestionInteractionTypes.ToCoreQuestionType(interactionType)
                };

                content = item.Content.Trim();
                explanation = item.Explanation?.Trim();

                var rawCfg = item.InteractionConfig.HasValue && item.InteractionConfig.Value.ValueKind != JsonValueKind.Null
                    ? item.InteractionConfig.Value.GetRawText()
                    : null;
                var (normalizedCfg, cfgErr) = QuestionInteractionSupport.ValidateAndNormalizeConfig(interactionType, rawCfg);
                if (!string.IsNullOrEmpty(cfgErr))
                    throw new BadRequestException($"Câu hỏi #{position}: {cfgErr}");
                interactionConfigJson = normalizedCfg;

                if (interactionType is QuestionInteractionTypes.SingleChoice or QuestionInteractionTypes.MultiChoice or QuestionInteractionTypes.TrueFalse)
                {
                    var opts = (item.Options ?? []).Select((o, idx) => new AssignmentQuestionOptionInput(
                        string.IsNullOrWhiteSpace(o.Id) ? Guid.NewGuid().ToString() : o.Id,
                        string.IsNullOrWhiteSpace(o.Label) ? ((char)('A' + idx)).ToString() : o.Label.Trim(),
                        o.Content?.Trim() ?? string.Empty,
                        o.IsCorrect,
                        o.Position > 0 ? o.Position : idx + 1,
                        o.Images)).ToList();

                    if (opts.Count < 2 || opts.Any(o => string.IsNullOrWhiteSpace(o.Content) && (o.Images is null || o.Images.Count == 0)))
                        throw new BadRequestException($"Câu hỏi #{position} cần ít nhất 2 lựa chọn có nội dung hoặc hình ảnh.");
                    optionsJson = JsonSerializer.Serialize(opts, CamelJsonOptions);
                }
                else
                {
                    optionsJson = null;
                }

                acceptedJson = item.AcceptedAnswers.HasValue && item.AcceptedAnswers.Value.ValueKind != JsonValueKind.Null
                    ? item.AcceptedAnswers.Value.GetRawText()
                    : null;
                rubricJson = item.GradingRubric.HasValue && item.GradingRubric.Value.ValueKind != JsonValueKind.Null
                    ? item.GradingRubric.Value.GetRawText()
                    : null;
            }

            var sectionTitle = string.IsNullOrWhiteSpace(item.SectionTitle) ? null : item.SectionTitle.Trim();
            var sectionInstructions = string.IsNullOrWhiteSpace(item.SectionInstructions) ? null : item.SectionInstructions.Trim();

            if (item.Id.HasValue && existingById.TryGetValue(item.Id.Value, out var existing))
            {
                keepIds.Add(existing.Id);
                var changed = existing.Content != content ||
                              existing.QuestionType != qType ||
                              existing.InteractionType != interactionType ||
                              existing.InteractionConfig != interactionConfigJson ||
                              existing.OptionsJson != optionsJson ||
                              existing.AcceptedAnswersJson != acceptedJson ||
                              existing.MaxPoints != Math.Round(item.MaxPoints, 2);

                existing.SourceQuestionId = item.SourceQuestionId ?? existing.SourceQuestionId;
                existing.TopicId = topicId;
                existing.Position = position;
                existing.QuestionType = qType;
                existing.InteractionType = interactionType;
                existing.InteractionConfig = interactionConfigJson;
                existing.Content = content;
                existing.OptionsJson = optionsJson;
                existing.AcceptedAnswersJson = acceptedJson;
                existing.GradingRubricJson = rubricJson;
                existing.Explanation = explanation;
                existing.SectionTitle = sectionTitle;
                existing.SectionInstructions = sectionInstructions;
                existing.MaxPoints = Math.Round(item.MaxPoints, 2);
                existing.IsActive = true;
                if (changed) existing.Version += 1;
                existing.UpdatedAt = DateTimeOffset.UtcNow;
                resultList.Add(existing);
            }
            else
            {
                var created = new AssignmentQuestion
                {
                    AssignmentId = assignmentId,
                    SourceQuestionId = item.SourceQuestionId,
                    TopicId = topicId,
                    Position = position,
                    QuestionType = qType,
                    InteractionType = interactionType,
                    InteractionConfig = interactionConfigJson,
                    Content = content,
                    OptionsJson = optionsJson,
                    AcceptedAnswersJson = acceptedJson,
                    GradingRubricJson = rubricJson,
                    Explanation = explanation,
                    SectionTitle = sectionTitle,
                    SectionInstructions = sectionInstructions,
                    MaxPoints = Math.Round(item.MaxPoints, 2),
                    Version = 1,
                    IsActive = true,
                    RowVersion = 1
                };
                db.AssignmentQuestions.Add(created);
                resultList.Add(created);
            }
        }

        // Remove unreferenced questions not in keepIds
        foreach (var old in existingQuestions.Where(q => !keepIds.Contains(q.Id)))
        {
            var referenced = await db.SubmissionAnswers.AnyAsync(sa => sa.AssignmentQuestionId == old.Id, ct);
            if (referenced)
                throw new ConflictException("Không thể xóa câu hỏi đã có câu trả lời của học sinh.", ErrorCode.AssignmentHasSubmissions);
            db.AssignmentQuestions.Remove(old);
        }

        assignment.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveClassWriteAsync(actorId, assignment.ClassId, "ASSIGNMENT_QUESTIONS_UPDATED", "ASSIGNMENT", assignment.Id, ct);

        return new
        {
            rowVersion = assignment.RowVersion,
            questions = resultList.OrderBy(q => q.Position).Select(q => MapQuestionDto(q, includeSecrets: true)).ToList()
        };
    }

    public async Task<object> GetStudentWorkAsync(Guid assignmentId, Guid studentId, CancellationToken ct)
    {
        var assignment = await db.Assignments.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
            ?? throw new NotFoundException("Assignment not found.");

        if (assignment.Status == "DRAFT")
            throw new ForbiddenException("Bài tập chưa được xuất bản.");
        if (IsBeforeOpening(assignment)) return WaitingForExam(assignment);

        if (string.Equals(assignment.AssignmentType, "QUIZ_HOMEWORK", StringComparison.OrdinalIgnoreCase) &&
            assignment.LinkedQuizId.HasValue)
        {
            var conn = (NpgsqlConnection)db.Database.GetDbConnection();
            if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);
            var qMeta = await conn.QuerySingleOrDefaultAsync<LinkedQuizMetaRow>(new CommandDefinition(
                """
                SELECT q.id AS QuizId,
                       q.duration_minutes AS DurationMinutes,
                       q.max_attempts AS MaxAttempts,
                       q.show_correct_answers AS ShowAnswersAfterSubmit,
                       q.selection_mode AS SelectionMode,
                       q.matrix::text AS MatrixJson,
                       (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id)::int AS ManualQuestionCount
                FROM quizzes q
                WHERE q.id = @QuizId
                LIMIT 1;
                """,
                new { QuizId = assignment.LinkedQuizId.Value },
                cancellationToken: ct));

            var qCount = qMeta is null ? 0
                : string.Equals(qMeta.SelectionMode, "MATRIX", StringComparison.OrdinalIgnoreCase)
                    ? CountLinkedMatrixQuestions(qMeta.MatrixJson)
                    : qMeta.ManualQuestionCount;

            var myAttempts = (await conn.QueryAsync<StudentLinkedAttemptDetailRow>(new CommandDefinition(
                """
                SELECT id AS Id,
                       attempt_number AS AttemptNumber,
                       status AS Status,
                       started_at AS StartedAt,
                       submitted_at AS SubmittedAt,
                       final_score AS FinalScore,
                       max_score AS MaxScore,
                       deadline_at AS DeadlineAt,
                       reopened_until AS ReopenedUntil,
                       needs_manual_grading AS NeedsManualGrading
                FROM quiz_attempts
                WHERE quiz_id = @QuizId
                  AND student_id = @StudentId
                  AND attempt_mode = 'GRADED'
                ORDER BY attempt_number DESC;
                """,
                new { QuizId = assignment.LinkedQuizId.Value, StudentId = studentId },
                cancellationToken: ct))).ToList();

            var now = DateTimeOffset.UtcNow;
            var activeAttemptId = myAttempts
                .Where(a => a.Status == "IN_PROGRESS" && (a.ReopenedUntil > now || a.DeadlineAt > now))
                .Select(a => (Guid?)a.Id)
                .FirstOrDefault();
            var submittedScores = myAttempts.Where(a => a.Status == "SUBMITTED" && a.FinalScore.HasValue)
                .Select(a => a.FinalScore!.Value).ToList();
            decimal? bestScore = submittedScores.Count > 0 ? submittedScores.Max() : null;

            return new
            {
                assignment,
                questions = Array.Empty<object>(),
                draftSubmission = (object?)null,
                submittedVersions = Array.Empty<object>(),
                linkedQuiz = qMeta is null ? null : new
                {
                    id = qMeta.QuizId,
                    qMeta.DurationMinutes,
                    qMeta.MaxAttempts,
                    qMeta.ShowAnswersAfterSubmit,
                    qMeta.SelectionMode,
                    questionCount = qCount,
                },
                attempts = myAttempts.Select(a => new
                {
                    a.Id,
                    a.AttemptNumber,
                    a.Status,
                    a.StartedAt,
                    a.SubmittedAt,
                    a.FinalScore,
                    a.MaxScore,
                    a.NeedsManualGrading,
                }),
                activeAttemptId,
                bestScore,
            };
        }

        var questions = await db.AssignmentQuestions.AsNoTracking()
            .Where(q => q.AssignmentId == assignmentId && q.IsActive)
            .OrderBy(q => q.Position)
            .ToListAsync(ct);

        if (assignment.ShuffleQuestions && questions.Count > 1)
        {
            var qRng = CreateDeterministicRandom($"{assignmentId}:{studentId}:q");
            var sectionOrder = new List<string>();
            var buckets = new Dictionary<string, List<AssignmentQuestion>>(StringComparer.Ordinal);
            foreach (var q in questions)
            {
                var key = q.SectionTitle?.Trim() ?? string.Empty;
                if (!buckets.TryGetValue(key, out var list))
                {
                    list = [];
                    buckets[key] = list;
                    sectionOrder.Add(key);
                }
                list.Add(q);
            }

            var shuffledQuestions = new List<AssignmentQuestion>(questions.Count);
            foreach (var key in sectionOrder)
            {
                var list = buckets[key];
                FisherYatesShuffle(list, qRng);
                shuffledQuestions.AddRange(list);
            }
            questions = shuffledQuestions;
        }

        var submissions = await db.Submissions.AsNoTracking()
            .Where(s => s.AssignmentId == assignmentId && s.StudentId == studentId)
            .OrderByDescending(s => s.Version)
            .ToListAsync(ct);

        var questionPos = questions
            .Select((q, idx) => (q.Id, Order: idx))
            .ToDictionary(x => x.Id, x => x.Order);
        var subIds = submissions.Select(s => s.Id).ToList();
        var answersBySub = subIds.Count > 0
            ? (await db.SubmissionAnswers.AsNoTracking()
                .Where(a => subIds.Contains(a.SubmissionId))
                .ToListAsync(ct))
                .GroupBy(a => a.SubmissionId)
                .ToDictionary(
                    g => g.Key,
                    g => g.OrderBy(a => questionPos.GetValueOrDefault(a.AssignmentQuestionId, int.MaxValue))
                          .ThenBy(a => a.Id)
                          .ToList())
            : new Dictionary<Guid, List<SubmissionAnswer>>();

        var readOnly = await db.Classes.AnyAsync(c => c.Id == assignment.ClassId && c.Status == "ARCHIVED", ct);
        var isExam = string.Equals(assignment.AssignmentType, "EXAM", StringComparison.OrdinalIgnoreCase);
        var draft = submissions.FirstOrDefault(s => s.Status == "DRAFT");
        var submitted = submissions.Where(s => s.Status != "DRAFT").ToList();
        var latestSubmitted = submitted.FirstOrDefault();

        if (isExam && latestSubmitted != null && !CanShowResult(assignment, latestSubmitted))
        {
            return new
            {
                assignment,
                readOnly,
                hasSubmitted = true,
                submittedAt = latestSubmitted?.SubmittedAt,
                questions = Array.Empty<object>(),
                draftSubmission = (object?)null,
                submittedVersions = Array.Empty<object>()
            };
        }

        var allowShowAnswers = assignment.ShowCorrectAnswers && latestSubmitted != null
            && CanShowResult(assignment, latestSubmitted);

        var mappedQuestions = questions.Select((q, idx) =>
        {
            var optRng = assignment.ShuffleOptions
                ? CreateDeterministicRandom($"{assignmentId}:{studentId}:{q.Id}:opt")
                : null;
            var interactionRng = CreateDeterministicRandom($"{assignmentId}:{studentId}:{q.Id}:inter");
            return MapQuestionDto(q, includeSecrets: allowShowAnswers, displayPosition: idx + 1, optionShuffleRng: optRng, interactionShuffleRng: interactionRng);
        }).ToList();

        return new
        {
            assignment,
            readOnly,
            hasSubmitted = submitted.Count > 0,
            submittedAt = latestSubmitted?.SubmittedAt,
            questions = mappedQuestions,
            draftSubmission = draft is null
                ? null
                : new
                {
                    draft.Id,
                    draft.Version,
                    draft.RowVersion,
                    draft.UpdatedAt,
                    answers = answersBySub.GetValueOrDefault(draft.Id, []).Select(a => MapStudentAnswerDto(a, allowShowScore: false))
                },
            submittedVersions = submitted.Select(s =>
            {
                var allowScore = CanShowResult(assignment, s);
                return new
                {
                    s.Id,
                    s.Version,
                    s.Status,
                    s.IsLate,
                    s.NeedsManualGrading,
                    gradesPublished = allowScore,
                    score = allowScore ? s.Score : null,
                    feedback = allowScore ? s.Feedback : null,
                    s.TextContent,
                    s.AttachmentKey,
                    s.ScanStatus,
                    s.SubmittedAt,
                    s.GradedAt,
                    answers = answersBySub.GetValueOrDefault(s.Id, []).Select(a => MapStudentAnswerDto(a, allowScore))
                };
            })
        };
    }

    public async Task<object> SaveDraftAsync(
        Guid assignmentId,
        Guid studentId,
        SaveAssignmentDraftRequest req,
        CancellationToken ct)
    {
        var assignment = await db.Assignments.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
            ?? throw new NotFoundException("Assignment not found.");

        await EnsureSubmissionWindowOpenAsync(assignment, ct);

        var isExam = string.Equals(assignment.AssignmentType, "EXAM", StringComparison.OrdinalIgnoreCase);
        await using var tx = isExam && db.Database.IsRelational() && db.Database.CurrentTransaction is null
            ? await db.Database.BeginTransactionAsync(ct)
            : null;
        if (isExam)
        {
            await AcquireStudentExamLockAsync(assignmentId, studentId, ct);
            var alreadySubmitted = await db.Submissions.AnyAsync(
                s => s.AssignmentId == assignmentId && s.StudentId == studentId && s.Status != "DRAFT",
                ct);
            if (alreadySubmitted)
                throw new ConflictException(
                    "Bạn đã hoàn thành bài kiểm tra. Bài kiểm tra này chỉ được nộp một lần.",
                    ErrorCode.AssignmentHasSubmissions);
        }

        var draft = await db.Submissions
            .FirstOrDefaultAsync(s => s.AssignmentId == assignmentId && s.StudentId == studentId && s.Status == "DRAFT", ct);

        if (draft is not null && req.RowVersion.HasValue && req.RowVersion.Value != draft.RowVersion)
            throw new ConflictException("Bài nháp đã được cập nhật ở phiên khác.", ErrorCode.ConcurrencyConflict);

        if (draft is null)
        {
            var maxVersion = await db.Submissions
                .Where(s => s.AssignmentId == assignmentId && s.StudentId == studentId)
                .MaxAsync(s => (int?)s.Version, ct) ?? 0;

            draft = new Submission
            {
                AssignmentId = assignmentId,
                StudentId = studentId,
                Version = maxVersion + 1,
                Status = "DRAFT",
                NeedsManualGrading = false,
                GradesPublished = false,
                RowVersion = 1
            };
            db.Submissions.Add(draft);
        }
        else
        {
            db.Entry(draft).Property(x => x.RowVersion).OriginalValue = draft.RowVersion;
            draft.UpdatedAt = DateTimeOffset.UtcNow;
        }

        await UpsertSubmissionAnswersAsync(draft, assignmentId, req.Answers, ct);
        await db.SaveChangesAsync(ct);
        if (tx is not null) await tx.CommitAsync(ct);

        var savedAnswers = await db.SubmissionAnswers.AsNoTracking()
            .Where(a => a.SubmissionId == draft.Id)
            .ToListAsync(ct);

        return new
        {
            draft.Id,
            draft.Version,
            draft.RowVersion,
            draft.UpdatedAt,
            answers = savedAnswers.Select(a => MapStudentAnswerDto(a, allowShowScore: false))
        };
    }

    public async Task<object> SubmitQuestionAnswersAsync(
        Guid assignmentId,
        Guid studentId,
        SubmitAssignmentAnswersRequest req,
        CancellationToken ct)
    {
        var assignment = await db.Assignments.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
            ?? throw new NotFoundException("Assignment not found.");

        var isLate = await EnsureSubmissionWindowOpenAsync(assignment, ct);
        var now = DateTimeOffset.UtcNow;

        var isExam = string.Equals(assignment.AssignmentType, "EXAM", StringComparison.OrdinalIgnoreCase);
        await using var tx = isExam && db.Database.IsRelational() && db.Database.CurrentTransaction is null
            ? await db.Database.BeginTransactionAsync(ct)
            : null;
        if (isExam)
        {
            await AcquireStudentExamLockAsync(assignmentId, studentId, ct);
            var alreadySubmitted = await db.Submissions.AnyAsync(
                s => s.AssignmentId == assignmentId && s.StudentId == studentId && s.Status != "DRAFT",
                ct);
            if (alreadySubmitted)
                throw new ConflictException(
                    "Bạn đã hoàn thành bài kiểm tra. Bài kiểm tra này chỉ được nộp một lần.",
                    ErrorCode.AssignmentHasSubmissions);
        }

        var submission = await db.Submissions
            .FirstOrDefaultAsync(s => s.AssignmentId == assignmentId && s.StudentId == studentId && s.Status == "DRAFT", ct);

        if (submission is not null && req.RowVersion.HasValue && req.RowVersion.Value != submission.RowVersion)
            throw new ConflictException("Phiên làm bài đã thay đổi. Vui lòng tải lại.", ErrorCode.ConcurrencyConflict);

        if (submission is null)
        {
            var maxVersion = await db.Submissions
                .Where(s => s.AssignmentId == assignmentId && s.StudentId == studentId)
                .MaxAsync(s => (int?)s.Version, ct) ?? 0;

            submission = new Submission
            {
                AssignmentId = assignmentId,
                StudentId = studentId,
                Version = maxVersion + 1,
                Status = "DRAFT",
                RowVersion = 1
            };
            db.Submissions.Add(submission);
        }
        else
        {
            db.Entry(submission).Property(x => x.RowVersion).OriginalValue = submission.RowVersion;
        }

        if (req.Answers is { Count: > 0 })
        {
            await UpsertSubmissionAnswersAsync(submission, assignmentId, req.Answers, ct);
        }

        var questions = await db.AssignmentQuestions.AsNoTracking()
            .Where(q => q.AssignmentId == assignmentId && q.IsActive)
            .OrderBy(q => q.Position)
            .ToListAsync(ct);

        var dbAnswers = await db.SubmissionAnswers
            .Where(a => a.SubmissionId == submission.Id)
            .ToListAsync(ct);
        var answersByQ = dbAnswers.ToDictionary(a => a.AssignmentQuestionId);
        foreach (var localAns in db.SubmissionAnswers.Local.Where(a => a.SubmissionId == submission.Id))
        {
            answersByQ.TryAdd(localAns.AssignmentQuestionId, localAns);
        }

        // Ensure every active question has a SubmissionAnswer snapshot & run auto-grading
        var needsManual = false;
        decimal autoSum = 0m;
        var hasAnyUploadedQuestionFile = false;

        foreach (var q in questions)
        {
            if (!answersByQ.TryGetValue(q.Id, out var ans))
            {
                ans = new SubmissionAnswer
                {
                    SubmissionId = submission.Id,
                    AssignmentQuestionId = q.Id,
                    QuestionVersion = q.Version,
                    QuestionTypeSnapshot = q.QuestionType,
                    ContentSnapshot = q.Content,
                    OptionsSnapshot = SanitizeOptionsJson(q.OptionsJson),
                    MaxPointsSnapshot = q.MaxPoints,
                    UpdatedAt = now
                };
                db.SubmissionAnswers.Add(ans);
            }

            var normType = QuestionInteractionTypes.Normalize(q.InteractionType, q.QuestionType);
            if (string.IsNullOrWhiteSpace(ans.AttachmentKey) && !string.IsNullOrWhiteSpace(ans.StructuredAnswer))
            {
                var fileKeyFromStructured = ExtractFileKey(ans.StructuredAnswer);
                if (!string.IsNullOrWhiteSpace(fileKeyFromStructured))
                    ans.AttachmentKey = fileKeyFromStructured;
            }

            if (ans.AttachmentKey is { Length: > 0 } key)
            {
                if (normType == QuestionInteractionTypes.FileUpload)
                {
                    var fileCfg = QuestionInteractionSupport.ParseEssayUploadConfig(q.InteractionConfig);
                    var meta = await ValidateQuestionFileAsync(
                        assignment.ClassId, key, fileCfg.AllowedExtensions, fileCfg.MaxFileSizeMb, q.Position, ct);
                    ans.FileSizeBytes = meta.ContentLength;
                    ans.AttachmentMime = meta.ContentType;
                    hasAnyUploadedQuestionFile = true;
                }
                else
                {
                    var meta = await CheckSubmissionFileAsync(assignment.ClassId, key, ct);
                    ans.FileSizeBytes = meta.ContentLength;
                    ans.AttachmentMime = meta.ContentType;
                }
            }

            if (QuestionInteractionTypes.IsInteractiveStructured(normType))
            {
                var (_, isCorrect, points) = QuestionInteractionSupport.GradeStructuredAnswer(
                    normType, q.MaxPoints, q.InteractionConfig, ans.StructuredAnswer);
                ans.GradingStatus = "AUTO_GRADED";
                ans.IsCorrect = isCorrect;
                ans.AwardedPoints = points ?? 0m;
                ans.GradedAt = now;
                autoSum += ans.AwardedPoints.Value;
            }
            else if (!QuestionInteractionTypes.IsManualOnly(normType, q.QuestionType)
                     && q.QuestionType is "SINGLE" or "MULTI" or "TRUE_FALSE" or "SHORT")
            {
                var (isCorrect, points) = AutoGradeAnswer(q, ans);
                ans.GradingStatus = "AUTO_GRADED";
                ans.IsCorrect = isCorrect;
                ans.AwardedPoints = points;
                ans.GradedAt = now;
                autoSum += points;
            }
            else
            {
                ans.GradingStatus = "NEEDS_MANUAL";
                ans.IsCorrect = null;
                ans.AwardedPoints = null;
                needsManual = true;
            }
        }

        if (questions.Count > 0 &&
            questions.All(q => QuestionInteractionTypes.Normalize(q.InteractionType, q.QuestionType) == QuestionInteractionTypes.FileUpload) &&
            !hasAnyUploadedQuestionFile)
        {
            throw new BadRequestException("Bài kiểm tra yêu cầu tải lên tệp bài làm trước khi nộp.", ErrorCode.FileRequired);
        }

        submission.IsLate = isLate;
        submission.SubmittedAt = now;
        submission.UpdatedAt = now;
        submission.NeedsManualGrading = needsManual;

        if (needsManual)
        {
            submission.Status = isLate ? "LATE" : "SUBMITTED";
            submission.Score = null;
            submission.GradesPublished = false;
        }
        else
        {
            submission.Status = "GRADED";
            submission.Score = Math.Round(autoSum, 2);
            submission.GradedAt = now;
            submission.GradesPublished = assignment.PublishGradesPolicy is "AFTER_GRADING" or "IMMEDIATE" or "AFTER_CLOSE";
        }

        await db.SaveChangesAsync(ct);
        if (tx is not null) await tx.CommitAsync(ct);

        if (!needsManual && await HasAssignmentTopicMappingAsync(assignment.Id, ct))
        {
            var jobId = await aiDispatcher.EnqueueJobAsync(
                submission.StudentId, assignment.ClassId, null, submission.Id, "PENDING", ct);
            backgroundJobs.Enqueue<IAiAnalysisDispatcher>(d => d.DispatchJobToAiServiceAsync(jobId, CancellationToken.None));
        }

        var allowScore = CanShowResult(assignment, submission);
        return new
        {
            submission.Id,
            submission.Version,
            hasSubmitted = true,
            status = isExam ? "SUBMITTED" : submission.Status,
            submission.IsLate,
            needsManualGrading = isExam ? false : submission.NeedsManualGrading,
            gradesPublished = allowScore,
            score = allowScore ? submission.Score : null,
            submission.SubmittedAt
        };
    }

    public async Task<object> GetAssignmentOverviewAsync(Guid assignmentId, CancellationToken ct)
    {
        var assignment = await db.Assignments.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
            ?? throw new NotFoundException("Assignment not found.");

        var questions = await db.AssignmentQuestions.AsNoTracking()
            .Where(q => q.AssignmentId == assignmentId && q.IsActive)
            .OrderBy(q => q.Position)
            .ToListAsync(ct);

        // Fetch active students in class with their name & email
        var students = new List<(Guid UserId, string FullName, string Email)>();
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);
        await using (var cmd = new NpgsqlCommand(
            """
            SELECT u.id, COALESCE(u.full_name, u.email), u.email
            FROM class_members cm
            JOIN users u ON u.id = cm.user_id
            WHERE cm.class_id = @cid AND cm.status = 'ACTIVE' AND cm.role = 'STUDENT'
            ORDER BY COALESCE(u.full_name, u.email)
            """, conn))
        {
            cmd.Parameters.AddWithValue("cid", assignment.ClassId);
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                students.Add((reader.GetGuid(0), reader.GetString(1), reader.GetString(2)));
            }
        }

        var allSubs = await db.Submissions.AsNoTracking()
            .Where(s => s.AssignmentId == assignmentId && s.Status != "DRAFT")
            .OrderByDescending(s => s.Version)
            .ToListAsync(ct);

        var latestByStudent = new Dictionary<Guid, Submission>();
        foreach (var s in allSubs)
            latestByStudent.TryAdd(s.StudentId, s);

        var latestSubIds = latestByStudent.Values.Select(s => s.Id).ToList();
        var answersBySub = latestSubIds.Count > 0
            ? (await db.SubmissionAnswers.AsNoTracking()
                .Where(a => latestSubIds.Contains(a.SubmissionId))
                .ToListAsync(ct))
                .GroupBy(a => a.SubmissionId)
                .ToDictionary(g => g.Key, g => g.ToList())
            : new Dictionary<Guid, List<SubmissionAnswer>>();

        var submittedCount = latestByStudent.Count;
        var unsubmittedCount = Math.Max(0, students.Count - submittedCount);
        var pendingGradingCount = latestByStudent.Values.Count(s => s.Status != "GRADED" || s.NeedsManualGrading);
        var gradedCount = latestByStudent.Values.Count(s => s.Status == "GRADED" && !s.NeedsManualGrading);

        var studentRows = students.Select(st =>
        {
            latestByStudent.TryGetValue(st.UserId, out var sub);
            return new
            {
                studentId = st.UserId,
                fullName = st.FullName,
                email = st.Email,
                hasSubmitted = sub is not null,
                latestSubmission = sub is null
                    ? null
                    : new
                    {
                        sub.Id,
                        sub.Version,
                        sub.Status,
                        sub.IsLate,
                        sub.NeedsManualGrading,
                        sub.GradesPublished,
                        sub.Score,
                        sub.Feedback,
                        sub.TextContent,
                        fileName = SubmissionFileName(sub.AttachmentKey),
                        sub.FileSizeBytes,
                        sub.ScanStatus,
                        sub.SubmittedAt,
                        sub.GradedAt,
                        answers = answersBySub.GetValueOrDefault(sub.Id, []).Select(a => new
                        {
                            a.Id, a.SubmissionId, a.AssignmentQuestionId, a.QuestionVersion, a.QuestionTypeSnapshot,
                            a.ContentSnapshot, a.OptionsSnapshot, a.MaxPointsSnapshot, a.SelectedOptionIdsJson, a.ClientSeq,
                            a.TextAnswer, structuredAnswer = ParseJsonElementOrNull(a.StructuredAnswer), fileName = SubmissionFileName(a.AttachmentKey), a.FileSizeBytes,
                            a.AttachmentMime, a.GradingStatus, a.AwardedPoints, a.IsCorrect, a.Feedback,
                            a.GradedAt, a.GradedBy, a.UpdatedAt
                        })
                    }
            };
        }).ToList();

        return new
        {
            assignment,
            questions = questions.Select(q => MapQuestionDto(q, includeSecrets: true)),
            stats = new
            {
                totalStudents = students.Count,
                submittedCount,
                unsubmittedCount,
                pendingGradingCount,
                gradedCount
            },
            students = studentRows
        };
    }

    private static string? SubmissionFileName(string? key)
    {
        if (string.IsNullOrWhiteSpace(key)) return null;
        var name = Path.GetFileName(key);
        return name.Length > 33 && name[32] == '-' ? name[33..] : $"Bài nộp{Path.GetExtension(name)}";
    }

    private async Task<StoredObjectMetadata> ValidateQuestionFileAsync(
        Guid classId,
        string key,
        IReadOnlyCollection<string>? allowedExts,
        int? maxFileSizeMb,
        int position,
        CancellationToken ct)
    {
        if (!key.StartsWith($"uploads/{classId}/submission/", StringComparison.Ordinal)
            || key.Contains("..") || key.Contains('\\'))
            throw new ForbiddenException("Tệp không thuộc lớp này.");

        return await FileFormatValidator.ValidateStoredObjectAsync(
            storage,
            key,
            allowedExts,
            maxFileSizeMb,
            ct,
            $"Câu #{position}: ");
    }

    private static string? ExtractFileKey(string structuredJson)
    {
        try
        {
            using var doc = JsonDocument.Parse(structuredJson);
            if (doc.RootElement.ValueKind == JsonValueKind.Object &&
                doc.RootElement.TryGetProperty("fileKey", out var fk) &&
                fk.ValueKind == JsonValueKind.String)
            {
                return fk.GetString();
            }
        }
        catch
        {
            // Ignore malformed JSON
        }
        return null;
    }

    private async Task<StoredObjectMetadata> CheckSubmissionFileAsync(Guid classId, string key, CancellationToken ct)
    {
        if (!key.StartsWith($"uploads/{classId}/submission/", StringComparison.Ordinal)
            || key.Contains("..") || key.Contains('\\'))
            throw new ForbiddenException("Tệp không thuộc lớp này.");
        var meta = await storage.HeadObjectAsync(key, ct);
        if (!meta.Exists) throw new NotFoundException("Không tìm thấy tệp bài nộp.");
        if (meta.ContentLength <= 0 || meta.ContentLength > MaxSubmissionBytes ||
            !MagicBytesScanJob.IsAllowedMagicBytes(await storage.ReadHeaderBytesAsync(key, ct: ct), meta.ContentType))
        {
            await storage.DeleteObjectAsync(key, ct);
            throw new ForbiddenException("Tệp chưa đạt kiểm tra an toàn.");
        }
        return meta;
    }

    public async Task<object> DownloadSubmissionAsync(Guid submissionId, Guid? answerId, CancellationToken ct)
    {
        var sub = await db.Submissions.AsNoTracking().SingleOrDefaultAsync(s => s.Id == submissionId, ct)
            ?? throw new NotFoundException("Không tìm thấy bài nộp.");
        if (sub.Status == "DRAFT" || sub.ScanStatus != "CLEAN")
            throw new ForbiddenException("Bài nộp chưa đạt kiểm tra an toàn.");
        var key = answerId.HasValue
            ? await db.SubmissionAnswers.Where(a => a.SubmissionId == submissionId && a.Id == answerId)
                .Select(a => a.AttachmentKey).SingleOrDefaultAsync(ct)
            : sub.AttachmentKey;
        if (string.IsNullOrWhiteSpace(key)) throw new NotFoundException("Không tìm thấy tệp bài nộp.");
        var classId = await db.Assignments.Where(a => a.Id == sub.AssignmentId).Select(a => a.ClassId).SingleAsync(ct);
        var meta = await CheckSubmissionFileAsync(classId, key, ct);
        var url = await storage.CreatePresignedDownloadUrlAsync(key, TimeSpan.FromMinutes(5), ct);
        return new { url, fileName = SubmissionFileName(key), fileSizeBytes = meta.ContentLength, sub.ScanStatus };
    }

    public async Task<object> GradeSubmissionAnswersAsync(
        Guid submissionId,
        Guid teacherId,
        GradeSubmissionAnswersRequest req,
        CancellationToken ct)
    {
        var submission = await db.Submissions.FirstOrDefaultAsync(s => s.Id == submissionId, ct)
                         ?? throw new NotFoundException("Submission not found.");
        if (submission.Status == "DRAFT")
            throw new BadRequestException("Cannot grade a DRAFT submission.");

        var assignment = await db.Assignments.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == submission.AssignmentId, ct)
            ?? throw new NotFoundException("Assignment not found.");

        var answers = await db.SubmissionAnswers
            .Where(a => a.SubmissionId == submissionId)
            .ToListAsync(ct);

        if (answers.Count == 0)
            throw new BadRequestException("Bài nộp này cần nhập điểm tổng.");

        var visibleBefore = CanShowResult(assignment, submission);
        var oldScore = submission.Score;
        var oldFeedback = submission.Feedback;
        var oldAnswerSnapshots = answers.ToDictionary(
            a => a.Id,
            a => (a.AwardedPoints, Feedback: a.Feedback ?? string.Empty));

        var now = DateTimeOffset.UtcNow;
        var inputMap = (req.Answers ?? []).ToDictionary(x => x.SubmissionAnswerId);

        foreach (var ans in answers)
        {
            if (inputMap.TryGetValue(ans.Id, out var g) && g.AwardedPoints.HasValue)
            {
                if (g.AwardedPoints < 0 || g.AwardedPoints > ans.MaxPointsSnapshot)
                    throw new BadRequestException($"Điểm câu hỏi phải nằm trong [0, {ans.MaxPointsSnapshot}].");

                ans.AwardedPoints = Math.Round(g.AwardedPoints.Value, 2);
                ans.Feedback = g.Feedback?.Trim();
                ans.GradingStatus = "GRADED";
                ans.IsCorrect = ans.AwardedPoints == ans.MaxPointsSnapshot;
                ans.GradedBy = teacherId;
                ans.GradedAt = now;
                ans.UpdatedAt = now;
            }
        }

        var missing = answers.Count(a => a.AwardedPoints == null || a.GradingStatus is "PENDING" or "NEEDS_MANUAL");
        var stillNeedsManual = missing > 0;
        if (stillNeedsManual && req.PublishGrades != false)
            throw new BusinessRuleException($"Còn {missing} câu chưa nhập điểm.");
        var totalScore = Math.Round(answers.Sum(a => a.AwardedPoints ?? 0m), 2);
        if (totalScore > assignment.MaxScore)
            totalScore = assignment.MaxScore;

        submission.Feedback = req.OverallFeedback?.Trim();
        submission.NeedsManualGrading = stillNeedsManual;
        submission.UpdatedAt = now;

        if (stillNeedsManual)
        {
            submission.Score = null;
            submission.GradesPublished = false;
        }
        else
        {
            submission.Score = totalScore;
            submission.Status = "GRADED";
            submission.GradedBy = teacherId;
            submission.GradedAt = now;
            submission.GradesPublished = req.PublishGrades ?? (assignment.PublishGradesPolicy != "MANUAL");
        }

        var audited = await db.SaveClassWriteAsync(teacherId, assignment.ClassId, "ASSIGNMENT_GRADED",
            "ASSIGNMENT", assignment.Id, ct, details: new { submissionId, oldScore, newScore = submission.Score });

        if (!audited && oldScore.HasValue && !stillNeedsManual)
        {
            await auditLogger.LogAsync(
                teacherId,
                "SUBMISSION_REGRADED",
                "SUBMISSION",
                submissionId.ToString(),
                metadata: new { oldScore, newScore = submission.Score },
                ct: ct);
        }

        if (!stillNeedsManual && await HasAssignmentTopicMappingAsync(assignment.Id, ct))
        {
            var jobId = await aiDispatcher.EnqueueJobAsync(
                submission.StudentId, assignment.ClassId, null, submission.Id, "PENDING", ct);
            backgroundJobs.Enqueue<IAiAnalysisDispatcher>(d => d.DispatchJobToAiServiceAsync(jobId, CancellationToken.None));
        }

        var answerChanged = answers.Any(a =>
            !oldAnswerSnapshots.TryGetValue(a.Id, out var prev)
            || prev.AwardedPoints != a.AwardedPoints
            || !string.Equals(prev.Feedback, a.Feedback ?? string.Empty, StringComparison.Ordinal));
        var contentChanged = oldScore != submission.Score
            || !string.Equals(oldFeedback ?? string.Empty, submission.Feedback ?? string.Empty, StringComparison.Ordinal)
            || answerChanged;
        await TrySendAssignmentGradedNotificationAsync(assignment, submission, visibleBefore, contentChanged, ct);

        return new
        {
            submission.Id,
            submission.Status,
            submission.NeedsManualGrading,
            submission.GradesPublished,
            submission.Score,
            submission.Feedback,
            submission.GradedAt,
            answers
        };
    }

    private async Task<bool> HasAssignmentTopicMappingAsync(Guid assignmentId, CancellationToken ct)
        => await db.AssignmentTopics.AnyAsync(at => at.AssignmentId == assignmentId, ct)
           || await db.AssignmentQuestions.AnyAsync(q => q.AssignmentId == assignmentId && q.IsActive && q.TopicId != null, ct);

    private async Task<bool> EnsureSubmissionWindowOpenAsync(Assignment assignment, CancellationToken ct)
    {
        if (assignment.Status != "PUBLISHED")
            throw new ForbiddenException("Bài tập hiện không mở để làm hoặc nộp.");

        var now = DateTimeOffset.UtcNow;
        if (assignment.OpenAt.HasValue && now < assignment.OpenAt.Value)
            throw new ForbiddenException("Chưa đến thời gian mở bài tập.");
        if (assignment.CloseAt.HasValue && now > assignment.CloseAt.Value)
            throw new ForbiddenException("Bài tập đã hết hạn đóng nộp.");

        var cls = await db.Classes.AsNoTracking().FirstOrDefaultAsync(c => c.Id == assignment.ClassId, ct)
                  ?? throw new NotFoundException("Class not found.");
        var classSettings = ClassService.ParseSettings(cls.Settings);
        var allowLate = assignment.AllowLate ?? classSettings.AllowLate;

        var isLate = assignment.DueAt.HasValue && now > assignment.DueAt.Value;
        if (isLate && !allowLate)
            throw new ForbiddenException("Đã quá hạn nộp bài và bài tập không cho phép nộp muộn.");

        return isLate;
    }

    private async Task UpsertSubmissionAnswersAsync(
        Submission submission,
        Guid assignmentId,
        List<SaveDraftAnswerInput> inputs,
        CancellationToken ct)
    {
        var questions = await db.AssignmentQuestions.AsNoTracking()
            .Where(q => q.AssignmentId == assignmentId && q.IsActive)
            .ToDictionaryAsync(q => q.Id, ct);

        var existingAnswers = await db.SubmissionAnswers
            .Where(a => a.SubmissionId == submission.Id)
            .ToDictionaryAsync(a => a.AssignmentQuestionId, ct);

        var now = DateTimeOffset.UtcNow;
        foreach (var item in inputs)
        {
            if (!questions.TryGetValue(item.AssignmentQuestionId, out var q))
                throw new BadRequestException($"Câu hỏi {item.AssignmentQuestionId} không thuộc bài tập này.");

            var selectedJson = item.SelectedOptionIds is { Count: > 0 }
                ? JsonSerializer.Serialize(item.SelectedOptionIds, CamelJsonOptions)
                : null;
            var structuredJson = item.StructuredAnswer.HasValue && item.StructuredAnswer.Value.ValueKind != JsonValueKind.Null
                ? item.StructuredAnswer.Value.GetRawText()
                : null;

            if (existingAnswers.TryGetValue(q.Id, out var existing))
            {
                // Prevent stale out-of-order concurrent overwrite
                if (item.ClientSeq < existing.ClientSeq)
                    continue;

                existing.ClientSeq = item.ClientSeq;
                existing.SelectedOptionIdsJson = selectedJson;
                existing.TextAnswer = item.TextAnswer;
                existing.StructuredAnswer = structuredJson;
                existing.AttachmentKey = item.AttachmentKey;
                existing.AttachmentMime = item.AttachmentMime;
                existing.FileSizeBytes = item.FileSizeBytes;
                existing.QuestionVersion = q.Version;
                existing.QuestionTypeSnapshot = q.QuestionType;
                existing.ContentSnapshot = q.Content;
                existing.OptionsSnapshot = SanitizeOptionsJson(q.OptionsJson);
                existing.MaxPointsSnapshot = q.MaxPoints;
                existing.UpdatedAt = now;
            }
            else
            {
                var created = new SubmissionAnswer
                {
                    SubmissionId = submission.Id,
                    AssignmentQuestionId = q.Id,
                    QuestionVersion = q.Version,
                    QuestionTypeSnapshot = q.QuestionType,
                    ContentSnapshot = q.Content,
                    OptionsSnapshot = SanitizeOptionsJson(q.OptionsJson),
                    MaxPointsSnapshot = q.MaxPoints,
                    SelectedOptionIdsJson = selectedJson,
                    TextAnswer = item.TextAnswer,
                    StructuredAnswer = structuredJson,
                    AttachmentKey = item.AttachmentKey,
                    AttachmentMime = item.AttachmentMime,
                    FileSizeBytes = item.FileSizeBytes,
                    ClientSeq = item.ClientSeq,
                    GradingStatus = "PENDING",
                    UpdatedAt = now
                };
                db.SubmissionAnswers.Add(created);
                existingAnswers[q.Id] = created;
            }
        }
    }

    private static (bool IsCorrect, decimal AwardedPoints) AutoGradeAnswer(AssignmentQuestion q, SubmissionAnswer ans)
    {
        if (q.QuestionType is "SINGLE" or "TRUE_FALSE")
        {
            var opts = DeserializeOptions(q.OptionsJson);
            var correctIds = opts.Where(o => o.IsCorrect && !string.IsNullOrWhiteSpace(o.Id)).Select(o => o.Id!).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var selected = DeserializeStringList(ans.SelectedOptionIdsJson);
            var ok = selected.Count == 1 && correctIds.Contains(selected[0]);
            return (ok, ok ? q.MaxPoints : 0m);
        }

        if (q.QuestionType == "MULTI")
        {
            var opts = DeserializeOptions(q.OptionsJson);
            var correctIds = opts.Where(o => o.IsCorrect && !string.IsNullOrWhiteSpace(o.Id)).Select(o => o.Id!).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var selected = DeserializeStringList(ans.SelectedOptionIdsJson).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var ok = correctIds.Count > 0 && selected.SetEquals(correctIds);
            return (ok, ok ? q.MaxPoints : 0m);
        }

        if (q.QuestionType == "SHORT")
        {
            var cfg = ParseAcceptedAnswers(q.AcceptedAnswersJson);
            var studentText = ans.TextAnswer ?? string.Empty;
            if (cfg.TrimWhitespace) studentText = studentText.Trim();
            var cmp = cfg.CaseSensitive ? StringComparison.Ordinal : StringComparison.OrdinalIgnoreCase;
            var ok = !string.IsNullOrEmpty(studentText) && cfg.Answers.Any(a =>
            {
                var candidate = cfg.TrimWhitespace ? a.Trim() : a;
                return string.Equals(studentText, candidate, cmp);
            });
            return (ok, ok ? q.MaxPoints : 0m);
        }

        return (false, 0m);
    }

    private static List<AssignmentQuestionOptionInput> DeserializeOptions(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            return JsonSerializer.Deserialize<List<AssignmentQuestionOptionInput>>(json, CamelJsonOptions) ?? [];
        }
        catch { return []; }
    }

    private static string? SanitizeOptionsJson(string? json)
    {
        var opts = DeserializeOptions(json);
        if (opts.Count == 0) return null;
        return JsonSerializer.Serialize(opts.Select(o => new
        {
            id = o.Id,
            label = o.Label,
            content = o.Content,
            position = o.Position,
            images = o.Images
        }), CamelJsonOptions);
    }

    private static List<string> DeserializeStringList(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            return JsonSerializer.Deserialize<List<string>>(json, CamelJsonOptions) ?? [];
        }
        catch { return []; }
    }

    private sealed record ShortAnswerConfig(List<string> Answers, bool CaseSensitive, bool TrimWhitespace);

    private static ShortAnswerConfig ParseAcceptedAnswers(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new([], false, true);
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind == JsonValueKind.Array)
            {
                var list = doc.RootElement.EnumerateArray()
                    .Where(e => e.ValueKind == JsonValueKind.String)
                    .Select(e => e.GetString()!)
                    .Where(s => !string.IsNullOrWhiteSpace(s))
                    .ToList();
                return new(list, false, true);
            }
            if (doc.RootElement.ValueKind == JsonValueKind.Object)
            {
                var list = doc.RootElement.TryGetProperty("answers", out var arr) && arr.ValueKind == JsonValueKind.Array
                    ? arr.EnumerateArray().Where(e => e.ValueKind == JsonValueKind.String).Select(e => e.GetString()!).Where(s => !string.IsNullOrWhiteSpace(s)).ToList()
                    : new List<string>();
                var cs = doc.RootElement.TryGetProperty("caseSensitive", out var csEl) && csEl.ValueKind == JsonValueKind.True;
                var tw = !doc.RootElement.TryGetProperty("trimWhitespace", out var twEl) || twEl.ValueKind != JsonValueKind.False;
                return new(list, cs, tw);
            }
        }
        catch { }
        return new([], false, true);
    }

    private static object MapQuestionDto(
        AssignmentQuestion q,
        bool includeSecrets,
        int? displayPosition = null,
        Random? optionShuffleRng = null,
        Random? interactionShuffleRng = null)
    {
        var opts = DeserializeOptions(q.OptionsJson);
        if (q.QuestionType is "SINGLE" or "MULTI" or "TRUE_FALSE" && opts.Count > 1)
        {
            if (IsTrueFalseOptionSet(opts))
            {
                opts = opts
                    .OrderBy(o => o.Content.Trim().Equals("Đúng", StringComparison.OrdinalIgnoreCase) ? 0 : 1)
                    .Select((o, idx) => o with { Label = ((char)('A' + idx)).ToString(), Position = idx + 1 })
                    .ToList();
            }
            else if (optionShuffleRng is not null)
            {
                FisherYatesShuffle(opts, optionShuffleRng);
                opts = opts
                    .Select((o, idx) => o with { Label = ((char)('A' + idx)).ToString(), Position = idx + 1 })
                    .ToList();
            }
        }

        var interactionType = QuestionInteractionTypes.Normalize(q.InteractionType, q.QuestionType);
        JsonElement? interactionConfigEl;
        if (includeSecrets)
        {
            interactionConfigEl = ParseJsonElementOrNull(q.InteractionConfig);
        }
        else
        {
            var (pubCfg, _) = QuestionInteractionSupport.BuildPublicAndAnswerSnapshots(
                interactionType, q.InteractionConfig, interactionShuffleRng);
            interactionConfigEl = ParseJsonElementOrNull(pubCfg);
        }

        return new
        {
            q.Id,
            q.AssignmentId,
            q.SourceQuestionId,
            q.TopicId,
            position = displayPosition ?? q.Position,
            q.QuestionType,
            interactionType,
            interactionConfig = interactionConfigEl,
            q.Content,
            q.MaxPoints,
            q.Version,
            options = opts.Select(o => includeSecrets
                ? (object)new { o.Id, o.Label, o.Content, o.IsCorrect, o.Position, o.Images }
                : new { o.Id, o.Label, o.Content, o.Position, o.Images }),
            acceptedAnswers = includeSecrets && !string.IsNullOrWhiteSpace(q.AcceptedAnswersJson)
                ? JsonSerializer.Deserialize<JsonElement>(q.AcceptedAnswersJson)
                : (JsonElement?)null,
            gradingRubric = includeSecrets && !string.IsNullOrWhiteSpace(q.GradingRubricJson)
                ? JsonSerializer.Deserialize<JsonElement>(q.GradingRubricJson)
                : (JsonElement?)null,
            explanation = includeSecrets ? q.Explanation : null,
            q.SectionTitle,
            q.SectionInstructions
        };
    }

    private static JsonElement? ParseJsonElementOrNull(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        try { return JsonDocument.Parse(raw).RootElement; }
        catch { return null; }
    }

    private static bool IsTrueFalseOptionSet(IReadOnlyList<AssignmentQuestionOptionInput> opts)
    {
        if (opts.Count != 2) return false;
        var a = opts[0].Content.Trim();
        var b = opts[1].Content.Trim();
        return (string.Equals(a, "Đúng", StringComparison.OrdinalIgnoreCase) && string.Equals(b, "Sai", StringComparison.OrdinalIgnoreCase))
            || (string.Equals(a, "Sai", StringComparison.OrdinalIgnoreCase) && string.Equals(b, "Đúng", StringComparison.OrdinalIgnoreCase));
    }

    private static Random CreateDeterministicRandom(string seedInput)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(seedInput));
        return new Random(BitConverter.ToInt32(hash, 0));
    }

    private static void FisherYatesShuffle<T>(IList<T> list, Random rng)
    {
        for (var i = list.Count - 1; i > 0; i--)
        {
            var j = rng.Next(i + 1);
            (list[i], list[j]) = (list[j], list[i]);
        }
    }

    private async Task AcquireStudentExamLockAsync(Guid assignmentId, Guid studentId, CancellationToken ct)
    {
        if (!db.Database.IsRelational()) return;
        var k1 = BitConverter.ToInt32(assignmentId.ToByteArray(), 0);
        var k2 = BitConverter.ToInt32(studentId.ToByteArray(), 0);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({k1}, {k2})", ct);
    }

    private static object MapStudentAnswerDto(SubmissionAnswer a, bool allowShowScore)
        => new
        {
            a.Id,
            a.AssignmentQuestionId,
            a.QuestionVersion,
            a.QuestionTypeSnapshot,
            a.ContentSnapshot,
            a.MaxPointsSnapshot,
            selectedOptionIds = DeserializeStringList(a.SelectedOptionIdsJson),
            a.TextAnswer,
            structuredAnswer = ParseJsonElementOrNull(a.StructuredAnswer),
            a.AttachmentKey,
            a.AttachmentMime,
            a.FileSizeBytes,
            a.ClientSeq,
            gradingStatus = allowShowScore ? a.GradingStatus : (a.GradingStatus == "NEEDS_MANUAL" ? "NEEDS_MANUAL" : "PENDING"),
            awardedPoints = allowShowScore ? a.AwardedPoints : null,
            isCorrect = allowShowScore ? a.IsCorrect : null,
            feedback = allowShowScore ? a.Feedback : null,
            a.UpdatedAt
        };

    private static int CountLinkedMatrixQuestions(string? matrixJson)
    {
        if (string.IsNullOrWhiteSpace(matrixJson)) return 0;
        try
        {
            using var doc = JsonDocument.Parse(matrixJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Array) return 0;
            var sum = 0;
            foreach (var cell in doc.RootElement.EnumerateArray())
            {
                if (cell.TryGetProperty("count", out var cnt) && cnt.TryGetInt32(out var val))
                    sum += Math.Max(0, val);
                else if (cell.TryGetProperty("Count", out var cntPascal) && cntPascal.TryGetInt32(out var valP))
                    sum += Math.Max(0, valP);
            }
            return sum;
        }
        catch
        {
            return 0;
        }
    }

    private sealed class LinkedQuizMetaRow
    {
        public Guid QuizId { get; init; }
        public int? DurationMinutes { get; init; }
        public int? MaxAttempts { get; init; }
        public bool ShowAnswersAfterSubmit { get; init; }
        public string SelectionMode { get; init; } = "MANUAL";
        public string? MatrixJson { get; init; }
        public int ManualQuestionCount { get; init; }
    }

    private sealed class StudentLinkedAttemptRow
    {
        public Guid Id { get; init; }
        public Guid QuizId { get; init; }
        public string Status { get; init; } = string.Empty;
        public decimal? FinalScore { get; init; }
        public DateTimeOffset DeadlineAt { get; init; }
        public DateTimeOffset? ReopenedUntil { get; init; }
        public DateTimeOffset? SubmittedAt { get; init; }
    }

    private sealed class StudentLinkedAttemptDetailRow
    {
        public Guid Id { get; init; }
        public int AttemptNumber { get; init; }
        public string Status { get; init; } = string.Empty;
        public DateTimeOffset StartedAt { get; init; }
        public DateTimeOffset? SubmittedAt { get; init; }
        public decimal? FinalScore { get; init; }
        public decimal MaxScore { get; init; }
        public DateTimeOffset DeadlineAt { get; init; }
        public DateTimeOffset? ReopenedUntil { get; init; }
        public bool NeedsManualGrading { get; init; }
    }
}
