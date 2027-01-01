using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Dapper;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Modules.Exam.Domain;
using Modules.Exam.Infrastructure;
using Npgsql;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Interactions;
using Shared.Kernel.Results;
using StackExchange.Redis;

namespace Modules.Exam.Application;

public sealed record QuizQuestionInput(
    Guid QuestionId,
    int Position,
    decimal MaxPoints,
    string? SectionTitle = null,
    string? SectionInstructions = null);

public sealed record CreateQuizRequest(
    string Title,
    string? Description,
    string SelectionMode, // MANUAL | MATRIX
    List<QuizQuestionInput>? Questions,
    List<MatrixCellInput>? Matrix,
    decimal MaxScore,
    int DurationMinutes,
    int MaxAttempts = 1,
    DateTimeOffset? OpenAt = null,
    DateTimeOffset? CloseAt = null,
    bool StrictClose = true,
    bool ShuffleQuestions = true,
    bool ShuffleOptions = true,
    string ShowResultPolicy = "IMMEDIATE",
    bool ShowCorrectAnswers = true,
    int MaxViolations = 5,
    bool AutoSubmitOnLimit = true,
    bool RequireFullscreen = false,
    bool TrackFocusLoss = false,
    bool BlockClipboard = false,
    bool DetectDevTools = false,
    bool TrackResizeAnomaly = false,
    JsonElement? DraftContent = null);

public sealed record UpdateQuizRequest(
    string Title,
    string? Description,
    string SelectionMode,
    List<QuizQuestionInput>? Questions,
    List<MatrixCellInput>? Matrix,
    decimal MaxScore,
    int DurationMinutes,
    int MaxAttempts,
    DateTimeOffset? OpenAt,
    DateTimeOffset? CloseAt,
    bool StrictClose,
    bool? ShuffleQuestions,
    bool? ShuffleOptions,
    string ShowResultPolicy,
    bool ShowCorrectAnswers,
    int MaxViolations,
    bool AutoSubmitOnLimit,
    int RowVersion,
    bool? RequireFullscreen = null,
    bool? TrackFocusLoss = null,
    bool? BlockClipboard = null,
    bool? DetectDevTools = null,
    bool? TrackResizeAnomaly = null,
    JsonElement? DraftContent = null);

public sealed record AutoSaveAnswerItem(
    Guid SnapshotId,
    Guid[]? SelectedOptionIds,
    string? TextAnswer,
    int ClientSeq,
    JsonElement? StructuredAnswer = null);
public sealed record AutoSaveAnswersRequest(string? SessionToken, List<AutoSaveAnswerItem> Answers);
public sealed record SubmitAttemptRequest(List<AutoSaveAnswerItem>? FinalAnswers, string? SessionToken);
public sealed record GradeManualAnswerRequest(decimal? AwardedPoints, string? Feedback);
public sealed record ReopenAttemptRequest(int ExtraMinutes, string? Reason);

internal sealed partial class ExamService(
    ExamDbContext db,
    IConnectionMultiplexer redis,
    IQuestionBankSnapshotReader questionBankReader,
    IObjectStorageService storage,
    IBackgroundJobClient backgroundJobs,
    IAuditLogger auditLogger,
    INotificationSender notifications,
    ILogger<ExamService> logger,
    IConfiguration configuration) : IExamSubmissionContract
{
    [GeneratedRegex(@"\s+")]
    private static partial Regex MultiWhitespaceRegex();

    public async Task<int> AvailableAsync(Guid classId, Guid teacherId, Guid topicId, short difficulty, CancellationToken ct)
        => await questionBankReader.CountActiveQuestionsAsync(teacherId,
            await GetClassSubjectIdAsync(classId, ct), topicId, difficulty, ct);

    private static void ValidatePoints(decimal maxScore, string mode, List<QuizQuestionInput>? questions,
        List<MatrixCellInput>? matrix)
    {
        var total = mode == "MATRIX" ? matrix?.Sum(c => c.Count * c.PointsPerQuestion)
            : questions?.Sum(q => q.MaxPoints);
        if (!total.HasValue || Math.Round(total.Value, 2, MidpointRounding.AwayFromZero) !=
            Math.Round(maxScore, 2, MidpointRounding.AwayFromZero))
            throw new BusinessRuleException($"Tổng điểm các câu ({total:0.##}) phải bằng điểm tối đa ({maxScore:0.##}).");
    }

    public async Task<Quiz> CreateQuizAsync(Guid classId, Guid teacherId, CreateQuizRequest req, CancellationToken ct)
    {
        ValidateQuizTimingAndPolicy(req.MaxScore, req.DurationMinutes, req.MaxAttempts, req.OpenAt, req.CloseAt, req.ShowResultPolicy);

        var mode = req.SelectionMode.Trim().ToUpperInvariant();
        if (mode is not ("MANUAL" or "MATRIX"))
            throw new BadRequestException("selection_mode must be MANUAL or MATRIX.");

        ValidateQuizSettings(req.Title, req.MaxViolations);
        var quiz = new Quiz
        {
            ClassId = classId,
            CreatedBy = teacherId,
            Title = req.Title.Trim(),
            Description = req.Description?.Trim(),
            SelectionMode = mode,
            Matrix = mode == "MATRIX" && req.Matrix is not null ? JsonSerializer.Serialize(req.Matrix, Quiz.MatrixJson) : null,
            MaxScore = req.MaxScore,
            DurationMinutes = req.DurationMinutes,
            MaxAttempts = req.MaxAttempts,
            OpenAt = req.OpenAt,
            CloseAt = req.CloseAt,
            StrictClose = req.StrictClose,
            ShuffleQuestions = req.ShuffleQuestions,
            ShuffleOptions = req.ShuffleOptions,
            ShowResultPolicy = req.ShowResultPolicy.Trim().ToUpperInvariant(),
            ShowCorrectAnswers = req.ShowCorrectAnswers,
            MaxViolations = req.MaxViolations,
            AutoSubmitOnLimit = req.AutoSubmitOnLimit,
            RequireFullscreen = req.RequireFullscreen,
            TrackFocusLoss = req.TrackFocusLoss,
            BlockClipboard = req.BlockClipboard,
            DetectDevTools = req.DetectDevTools,
            TrackResizeAnomaly = req.TrackResizeAnomaly,
            DraftContent = req.DraftContent?.GetRawText(),
            Status = "DRAFT",
            RowVersion = 1
        };
        db.Quizzes.Add(quiz);

        if (mode == "MANUAL" && req.Questions is { Count: > 0 })
        {
            foreach (var qq in req.Questions)
            {
                db.QuizQuestions.Add(new QuizQuestion
                {
                    QuizId = quiz.Id,
                    QuestionId = qq.QuestionId,
                    Position = qq.Position,
                    MaxPoints = qq.MaxPoints,
                    SectionTitle = string.IsNullOrWhiteSpace(qq.SectionTitle) ? null : qq.SectionTitle.Trim(),
                    SectionInstructions = string.IsNullOrWhiteSpace(qq.SectionInstructions) ? null : qq.SectionInstructions.Trim()
                });
            }
        }

        await db.SaveChangesAsync(ct);
        return quiz;
    }

    private static void ValidateQuizSettings(string title, int maxViolations)
    {
        if (string.IsNullOrWhiteSpace(title)) throw new BadRequestException("Cần nhập tiêu đề đề kiểm tra.");
        if (maxViolations is < 1 or > 20) throw new BadRequestException("Ngưỡng vi phạm phải từ 1 đến 20 điểm.");
    }

    private async Task<Quiz> LockQuizAsync(Guid id, CancellationToken ct) =>
        await db.Quizzes.FromSqlInterpolated($"SELECT * FROM quizzes WHERE id = {id} FOR UPDATE")
            .SingleOrDefaultAsync(ct) ?? throw new NotFoundException("Quiz not found.");

    public async Task<Quiz> UpdateQuizAsync(Guid quizId, UpdateQuizRequest req, CancellationToken ct)
    {
        ValidateQuizSettings(req.Title, req.MaxViolations);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var quiz = await LockQuizAsync(quizId, ct);
        if (req.DraftContent.HasValue && quiz.Status != "DRAFT")
            throw new BadRequestException("Không thể lưu câu hỏi chưa hoàn chỉnh vào đề đã xuất bản.");

        if (req.RowVersion != quiz.RowVersion)
            throw new ConflictException("Concurrency conflict on quiz.", ErrorCode.ConcurrencyConflict);

        ValidateQuizTimingAndPolicy(req.MaxScore, req.DurationMinutes, req.MaxAttempts, req.OpenAt, req.CloseAt, req.ShowResultPolicy);

        var hasAttempts = await db.QuizAttempts.AnyAsync(a => a.QuizId == quizId && a.AttemptMode == "GRADED", ct);
        var mode = req.SelectionMode.Trim().ToUpperInvariant();
        if (mode is not ("MANUAL" or "MATRIX")) throw new BadRequestException("Chế độ đề không hợp lệ.");
        var newMatrixJson = mode != "MATRIX" ? null : req.Matrix == null ? quiz.Matrix
            : JsonSerializer.Serialize(req.Matrix, Quiz.MatrixJson);

        if (hasAttempts)
        {
            if ((req.ShuffleQuestions ?? quiz.ShuffleQuestions) != quiz.ShuffleQuestions ||
                (req.ShuffleOptions ?? quiz.ShuffleOptions) != quiz.ShuffleOptions ||
                quiz.MaxViolations != req.MaxViolations || quiz.AutoSubmitOnLimit != req.AutoSubmitOnLimit ||
                (req.RequireFullscreen ?? quiz.RequireFullscreen) != quiz.RequireFullscreen ||
                (req.TrackFocusLoss ?? quiz.TrackFocusLoss) != quiz.TrackFocusLoss ||
                (req.BlockClipboard ?? quiz.BlockClipboard) != quiz.BlockClipboard ||
                (req.DetectDevTools ?? quiz.DetectDevTools) != quiz.DetectDevTools ||
                (req.TrackResizeAnomaly ?? quiz.TrackResizeAnomaly) != quiz.TrackResizeAnomaly)
                throw new ConflictException("Đã có lượt thi. Không thể thay đổi trộn đề hoặc giám sát.", ErrorCode.QuizLockedByAttempts);

            if (quiz.SelectionMode != mode ||
                req.Matrix is not null ||
                quiz.MaxScore != req.MaxScore ||
                quiz.DurationMinutes != req.DurationMinutes ||
                req.Questions is not null)
            {
                throw new ConflictException(
                    "Quiz structure (selection_mode, matrix, questions, max_score, duration_minutes) is locked after attempts exist.",
                    ErrorCode.QuizLockedByAttempts);
            }
        }
        if (!hasAttempts)
        {
            var items = req.Questions;
            if (mode == "MANUAL" && items == null)
                items = await db.QuizQuestions.Where(q => q.QuizId == quizId)
                    .Select(q => new QuizQuestionInput(q.QuestionId, q.Position, q.MaxPoints, q.SectionTitle, q.SectionInstructions)).ToListAsync(ct);
            if (quiz.Status != "DRAFT") ValidatePoints(req.MaxScore, mode, items, req.Matrix ?? quiz.MatrixCells);
            if (quiz.Status == "PUBLISHED" && mode == "MATRIX" && req.Matrix != null)
                await MatchMatrixAsync(quiz, await GetClassSubjectIdAsync(quiz.ClassId, ct), req.Matrix, null, ct);
            if (quiz.Status == "PUBLISHED" && mode == "MANUAL" && req.Questions != null)
                await ReadManualQuestionsAsync(quiz, await GetClassSubjectIdAsync(quiz.ClassId, ct),
                    req.Questions.Select(q => new QuizQuestion { QuestionId = q.QuestionId }).ToList(), ct);
        }

        db.Entry(quiz).Property(x => x.RowVersion).OriginalValue = req.RowVersion;
        quiz.Title = req.Title.Trim();
        quiz.Description = req.Description?.Trim();
        quiz.OpenAt = req.OpenAt;
        quiz.CloseAt = req.CloseAt;
        quiz.StrictClose = req.StrictClose;
        quiz.ShuffleQuestions = req.ShuffleQuestions ?? quiz.ShuffleQuestions;
        quiz.ShuffleOptions = req.ShuffleOptions ?? quiz.ShuffleOptions;
        quiz.ShowResultPolicy = req.ShowResultPolicy.Trim().ToUpperInvariant();
        quiz.ShowCorrectAnswers = req.ShowCorrectAnswers;
        quiz.MaxViolations = req.MaxViolations;
        quiz.AutoSubmitOnLimit = req.AutoSubmitOnLimit;

        if (!hasAttempts)
        {
            quiz.RequireFullscreen = req.RequireFullscreen ?? quiz.RequireFullscreen;
            quiz.TrackFocusLoss = req.TrackFocusLoss ?? quiz.TrackFocusLoss;
            quiz.BlockClipboard = req.BlockClipboard ?? quiz.BlockClipboard;
            quiz.DetectDevTools = req.DetectDevTools ?? quiz.DetectDevTools;
            quiz.TrackResizeAnomaly = req.TrackResizeAnomaly ?? quiz.TrackResizeAnomaly;
            if (req.DraftContent.HasValue || req.Questions != null || req.Matrix != null)
                quiz.DraftContent = req.DraftContent?.GetRawText();
            quiz.SelectionMode = mode;
            quiz.Matrix = newMatrixJson;
            quiz.MaxScore = req.MaxScore;
            quiz.DurationMinutes = req.DurationMinutes;
            quiz.MaxAttempts = req.MaxAttempts;

            if (mode == "MANUAL" && req.Questions is not null || mode == "MATRIX" && req.Matrix is not null)
            {
                var old = await db.QuizQuestions.Where(x => x.QuizId == quizId).ToListAsync(ct);
                db.QuizQuestions.RemoveRange(old);
                foreach (var qq in req.Questions ?? [])
                {
                    db.QuizQuestions.Add(new QuizQuestion
                    {
                        QuizId = quizId,
                        QuestionId = qq.QuestionId,
                        Position = qq.Position,
                        MaxPoints = qq.MaxPoints,
                        SectionTitle = string.IsNullOrWhiteSpace(qq.SectionTitle) ? null : qq.SectionTitle.Trim(),
                        SectionInstructions = string.IsNullOrWhiteSpace(qq.SectionInstructions) ? null : qq.SectionInstructions.Trim()
                    });
                }
            }
        }

        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return quiz;
    }

    public async Task<Quiz> PublishQuizAsync(Guid quizId, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var quiz = await LockQuizAsync(quizId, ct);
        if (quiz.DraftContent != null)
            throw new BusinessRuleException("Vui lòng hoàn thiện câu hỏi hoặc ma trận trong trang soạn đề trước khi xuất bản.");
        var subjectId = await GetClassSubjectIdAsync(quiz.ClassId, ct);

        if (quiz.SelectionMode == "MANUAL")
        {
            var items = await db.QuizQuestions.AsNoTracking().Where(x => x.QuizId == quizId).ToListAsync(ct);
            if (items.Count == 0)
                throw new BusinessRuleException("MANUAL quiz must contain at least 1 question.");
            await ReadManualQuestionsAsync(quiz, subjectId, items, ct);

            ValidatePoints(quiz.MaxScore, quiz.SelectionMode, items.Select(q =>
                new QuizQuestionInput(q.QuestionId, q.Position, q.MaxPoints)).ToList(), null);
        }
        else
        {
            var cells = quiz.MatrixCells ?? [];

            if (cells.Count == 0)
                throw new BusinessRuleException("MATRIX quiz requires at least 1 matrix cell.");

            ValidatePoints(quiz.MaxScore, quiz.SelectionMode, null, cells);

            await MatchMatrixAsync(quiz, subjectId, cells, null, ct);
        }

        quiz.Status = "PUBLISHED";
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return quiz;
    }

    public async Task<object> PreviewQuizAsync(Guid quizId, CancellationToken ct)
    {
        var quiz = await db.Quizzes.AsNoTracking().FirstOrDefaultAsync(q => q.Id == quizId, ct)
                   ?? throw new NotFoundException("Quiz not found.");

        var qq = await db.QuizQuestions.AsNoTracking()
            .Where(x => x.QuizId == quizId)
            .OrderBy(x => x.Position)
            .ToListAsync(ct);

        var hasAttempts = await db.QuizAttempts.AnyAsync(a => a.QuizId == quizId && a.AttemptMode == "GRADED", ct);
        var subjectId = await GetClassSubjectIdAsync(quiz.ClassId, ct);
        IReadOnlyList<SnapshotSourceQuestion> questions;
        try
        {
            questions = quiz.SelectionMode == "MANUAL"
                ? await ReadManualQuestionsAsync(quiz, subjectId, qq, ct)
                : (await DrawQuestionsAsync(quiz, subjectId, Random.Shared, ct)).Select(q => q.Question).ToList();
        }
        catch (BusinessRuleException ex) when (quiz.Status == "DRAFT")
        {
            // Keep an incomplete draft editable without disclosing unavailable questions.
            return new { quiz, draftContent = ParseJsonElementOrNull(quiz.DraftContent), hasAttempts, quizQuestions = qq, questions = Array.Empty<SnapshotSourceQuestion>(), warning = ex.Message };
        }

        return new { quiz, draftContent = ParseJsonElementOrNull(quiz.DraftContent), hasAttempts, quizQuestions = qq, questions };
    }

    public async Task<Quiz> CloseQuizAsync(Guid quizId, CancellationToken ct)
    {
        var quiz = await db.Quizzes.FirstOrDefaultAsync(q => q.Id == quizId, ct)
                   ?? throw new NotFoundException("Quiz not found.");

        var now = DateTimeOffset.UtcNow;
        quiz.Status = "CLOSED";
        if (!quiz.CloseAt.HasValue || quiz.CloseAt > now)
            quiz.CloseAt = now;

        await db.SaveChangesAsync(ct);
        return quiz;
    }

    public async Task<object> StartOrResumeAttemptAsync(Guid quizId, Guid studentId, CancellationToken ct)
    {
        var cache = redis.GetDatabase();
        var lockKey = $"lock:start:{quizId}:{studentId}";
        var lockVal = Guid.NewGuid().ToString("N");
        var lockAcquiredInRedis = false;

        try
        {
            var acquired = await cache.StringSetAsync(lockKey, lockVal, TimeSpan.FromSeconds(10), When.NotExists);
            if (!acquired)
                throw new ConflictException("Attempt start already in progress. Please retry shortly.");
            lockAcquiredInRedis = true;
        }
        catch (RedisException)
        {
            // Fallback to DB partial unique index uq_attempt_in_progress when Redis is temporarily unavailable
        }

        try
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            // Shared locks allow concurrent starts but serialize policy edits with the first graded start.
            var quiz = await db.Quizzes.FromSqlInterpolated($"SELECT * FROM quizzes WHERE id = {quizId} FOR SHARE")
                .AsNoTracking().SingleOrDefaultAsync(ct) ?? throw new NotFoundException("Quiz not found.");
            var nextNumber = await AttemptSession.NextNumberAsync(db.Database.GetDbConnection(),
                tx.GetDbTransaction(), quizId, studentId, ct);

            // Resume if an IN_PROGRESS GRADED attempt already exists
            var existingInProgress = await db.QuizAttempts
                .FirstOrDefaultAsync(a => a.QuizId == quizId && a.StudentId == studentId && a.Status == "IN_PROGRESS" && a.AttemptMode == "GRADED", ct);

            var now = DateTimeOffset.UtcNow;
            if (existingInProgress == null || GetEffectiveDeadline(existingInProgress, quiz) <= now)
            {
                if (quiz.Status != "PUBLISHED" || quiz.OpenAt > now || quiz.CloseAt <= now)
                    throw new BusinessRuleException("Đề thi chưa mở hoặc đã đóng.");
            }
            if (existingInProgress is not null)
            {
                await tx.CommitAsync(ct);
                var resumedToken = await IssueExamSessionTokenAsync(studentId, existingInProgress.Id, ct);
                return await BuildAttemptStateResponseAsync(existingInProgress, quiz, resumedToken, ct);
            }

            var priorAttemptsCount = await db.QuizAttempts
                .CountAsync(a => a.QuizId == quizId && a.StudentId == studentId && a.AttemptMode == "GRADED", ct);

            if (priorAttemptsCount >= quiz.MaxAttempts)
                throw new BusinessRuleException("Maximum attempts reached for this quiz.");

            var subjectId = await GetClassSubjectIdAsync(quiz.ClassId, ct);
            var attemptId = Guid.NewGuid();
            var seedHex = ComputeHmacSeed(attemptId);
            var rng = CreateSeededRandom(seedHex);

            var drawnQuestions = await DrawQuestionsAsync(quiz, subjectId, rng, ct);
            if (quiz.ShuffleQuestions && drawnQuestions.Count > 1)
            {
                var orderedSectionKeys = new List<string>();
                var sectionBuckets = new Dictionary<string, List<(SnapshotSourceQuestion Question, decimal MaxPoints, string? SectionTitle)>>(StringComparer.Ordinal);
                foreach (var item in drawnQuestions)
                {
                    var secKey = item.SectionTitle?.Trim() ?? string.Empty;
                    if (!sectionBuckets.TryGetValue(secKey, out var bucket))
                    {
                        bucket = new List<(SnapshotSourceQuestion, decimal, string?)>();
                        sectionBuckets[secKey] = bucket;
                        orderedSectionKeys.Add(secKey);
                    }
                    bucket.Add(item);
                }

                var shuffled = new List<(SnapshotSourceQuestion Question, decimal MaxPoints, string? SectionTitle)>(drawnQuestions.Count);
                foreach (var secKey in orderedSectionKeys)
                {
                    var bucket = sectionBuckets[secKey];
                    FisherYatesShuffle(bucket, rng);
                    shuffled.AddRange(bucket);
                }
                drawnQuestions = shuffled;
            }

            var durationDeadline = now.AddMinutes(quiz.DurationMinutes);
            var effectiveDeadline = quiz.StrictClose && quiz.CloseAt.HasValue && quiz.CloseAt.Value < durationDeadline
                ? quiz.CloseAt.Value
                : durationDeadline;

            var attempt = new QuizAttempt
            {
                QuizId = quiz.Id,
                StudentId = studentId,
                AttemptNumber = nextNumber,
                AttemptMode = "GRADED",
                Seed = seedHex,
                Status = "IN_PROGRESS",
                StartedAt = now,
                SupervisionSnapshot = SupervisionPolicy.From(quiz).Serialize(),
                DeadlineAt = effectiveDeadline,
                MaxScore = quiz.MaxScore
            };
            // Preserve exact generated attemptId so seed matches
            typeof(QuizAttempt).GetProperty("Id")!.SetValue(attempt, attemptId);
            db.QuizAttempts.Add(attempt);

            var snapshots = new List<AttemptQuestionSnapshot>(drawnQuestions.Count);
            for (var idx = 0; idx < drawnQuestions.Count; idx++)
            {
                var (src, maxPoints, _) = drawnQuestions[idx];
                var opts = src.Options.OrderBy(o => o.Position).ToList();
                if (IsTrueFalseOptionSet(opts))
                {
                    opts = opts
                        .OrderBy(o => o.Content.Trim().Equals("Đúng", StringComparison.OrdinalIgnoreCase) ? 0 : 1)
                        .ToList();
                }
                else if (quiz.ShuffleOptions && opts.Count > 1)
                {
                    FisherYatesShuffle(opts, rng);
                }

                var publicOptsJson = JsonSerializer.Serialize(
                    opts.Select((o, oIdx) => new { id = o.Id, label = ((char)('A' + oIdx)).ToString(), content = o.Content }));

                var topicWeightsJson = JsonSerializer.Serialize(
                    src.Topics.Select(t => new { topic_id = t.TopicId, weight = t.Weight }));

                var interactionType = QuestionInteractionTypes.Normalize(src.InteractionType, src.Type);
                var (publicInteractionCfg, correctInteractionAns) = QuestionInteractionSupport.BuildPublicAndAnswerSnapshots(
                    interactionType, src.InteractionConfigJson, rng);

                snapshots.Add(new AttemptQuestionSnapshot
                {
                    AttemptId = attemptId,
                    SourceQuestionId = src.Id,
                    Position = idx + 1,
                    Type = src.Type,
                    InteractionType = interactionType,
                    InteractionConfig = publicInteractionCfg,
                    ContentSnapshot = src.Content,
                    OptionsSnapshot = publicOptsJson,
                    MaxPoints = maxPoints,
                    CorrectOptionIds = opts.Where(o => o.IsCorrect).Select(o => o.Id).ToArray(),
                    CorrectInteractionAnswer = correctInteractionAns,
                    AcceptedAnswers = src.AcceptedAnswersJson,
                    GradingRubric = src.GradingRubricJson,
                    Explanation = src.Explanation,
                    TopicWeightsSnapshot = topicWeightsJson
                });
            }

            db.AttemptQuestionSnapshots.AddRange(snapshots);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            var sessionToken = await IssueExamSessionTokenAsync(studentId, attemptId, ct);

            // Schedule delayed auto-submit at deadline_at + 5s
            var delay = effectiveDeadline.AddSeconds(5) - DateTimeOffset.UtcNow;
            if (delay < TimeSpan.Zero) delay = TimeSpan.FromSeconds(1);
            backgroundJobs.Schedule<ExamSweeperJobs>(j => j.AutoSubmitAttemptAsync(attemptId), delay);

            return await BuildAttemptStateResponseAsync(attempt, quiz, sessionToken, ct);
        }
        finally
        {
            if (lockAcquiredInRedis)
            {
                try { await cache.KeyDeleteAsync(lockKey); } catch (RedisException) { }
            }
        }
    }

    public async Task<object> GetAttemptStateAsync(Guid attemptId, Guid studentId, CancellationToken ct)
    {
        var attempt = await db.QuizAttempts.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == attemptId && a.StudentId == studentId, ct)
            ?? throw new NotFoundException("Attempt not found.");

        var quiz = await db.Quizzes.AsNoTracking().FirstAsync(q => q.Id == attempt.QuizId, ct);
        var token = attempt.AttemptMode == "PRACTICE" ? PracticeToken(studentId, attemptId) : null;
        return await BuildAttemptStateResponseAsync(attempt, quiz, token, ct);
    }

    public async Task<object> AutoSaveAnswersAsync(
        Guid attemptId,
        Guid studentId,
        string? headerSessionToken,
        AutoSaveAnswersRequest req,
        CancellationToken ct)
    {
        var token = headerSessionToken ?? req.SessionToken;
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT id FROM quiz_attempts WHERE id = {attemptId} FOR UPDATE", ct);
        await ValidateExamSessionAsync(studentId, attemptId, token);

        var attempt = await db.QuizAttempts.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == attemptId && a.StudentId == studentId, ct)
            ?? throw new NotFoundException("Attempt not found.");

        if (attempt.Status != "IN_PROGRESS")
            throw new ConflictException("Attempt has already been submitted.");

        var quiz = await db.Quizzes.AsNoTracking().FirstAsync(q => q.Id == attempt.QuizId, ct);
        var effectiveDeadline = GetEffectiveDeadline(attempt, quiz);
        if (DateTimeOffset.UtcNow > effectiveDeadline.AddSeconds(5))
            throw new BusinessRuleException("Attempt deadline has passed.");

        var validIds = await db.AttemptQuestionSnapshots.Where(s => s.AttemptId == attemptId)
            .Select(s => s.Id).ToListAsync(ct);
        var answers = await db.AttemptAnswers.Where(a => a.AttemptId == attemptId)
            .ToDictionaryAsync(a => a.SnapshotId, ct);
        var saved = MergeAnswers(attemptId, req.Answers, validIds.ToHashSet(), answers, false);
        await db.QuizAttempts.Where(a => a.Id == attemptId)
            .ExecuteUpdateAsync(u => u.SetProperty(a => a.LastHeartbeatAt, DateTimeOffset.UtcNow), ct);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return new { saved, serverTime = DateTimeOffset.UtcNow };
    }

    private int MergeAnswers(Guid attemptId, List<AutoSaveAnswerItem> items, HashSet<Guid> validIds,
        Dictionary<Guid, AttemptAnswer> answers, bool final)
    {
        var saved = 0;
        foreach (var item in items)
        {
            if (!validIds.Remove(item.SnapshotId) || item.ClientSeq < 0)
                throw new BadRequestException("Câu trả lời bị trùng hoặc không thuộc lượt làm bài.");
            if (!answers.TryGetValue(item.SnapshotId, out var answer))
            {
                answer = new AttemptAnswer { AttemptId = attemptId, SnapshotId = item.SnapshotId };
                db.AttemptAnswers.Add(answer);
                answers.Add(item.SnapshotId, answer);
            }
            else if (answer.ClientSeq > item.ClientSeq)
            {
                if (final) throw new ConflictException("Đã có câu trả lời mới hơn trên máy chủ.");
                continue;
            }
            answer.SelectedOptionIds = item.SelectedOptionIds;
            answer.TextAnswer = item.TextAnswer;
            answer.StructuredAnswer = item.StructuredAnswer.HasValue && item.StructuredAnswer.Value.ValueKind != JsonValueKind.Null
                ? item.StructuredAnswer.Value.GetRawText()
                : null;
            answer.ClientSeq = item.ClientSeq;
            answer.UpdatedAt = DateTimeOffset.UtcNow;
            saved++;
        }
        return saved;
    }

    public Task<object> SubmitAttemptAsync(Guid attemptId, Guid? callerStudentId, string submitReason, CancellationToken ct,
        List<AutoSaveAnswerItem>? finalAnswers = null, string? token = null)
        => SubmitAttemptCoreAsync(attemptId, callerStudentId, submitReason, ct, finalAnswers, token);

    public Task SubmitAttemptInternalAsync(Guid attemptId, string submitReason, CancellationToken ct = default)
        => SubmitAttemptCoreAsync(attemptId, null, submitReason, ct);

    private async Task<object> SubmitAttemptCoreAsync(
        Guid attemptId,
        Guid? callerStudentId,
        string submitReason,
        CancellationToken ct,
        List<AutoSaveAnswerItem>? finalAnswers = null,
        string? token = null)
    {
        Guid? pendingAiJobId = null;

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        var dbTx = tx.GetDbTransaction();

        // Row-level lock to make concurrent submits 100% serialized & idempotent
        var lockedAttempt = await conn.QueryFirstOrDefaultAsync<QuizAttemptRow>(new CommandDefinition(
            """
            SELECT id, quiz_id, student_id, attempt_mode, status, final_score, needs_manual_grading, submitted_at, submit_reason
            FROM quiz_attempts
            WHERE id = @AttemptId
            FOR UPDATE;
            """,
            new { AttemptId = attemptId },
            transaction: dbTx,
            cancellationToken: ct));

        if (lockedAttempt is null)
            throw new NotFoundException("Attempt not found.");

        if (callerStudentId.HasValue && lockedAttempt.StudentId != callerStudentId.Value)
            throw new ForbiddenException();

        finalAnswers ??= [];
        if (callerStudentId.HasValue && (token != null || finalAnswers.Count > 0 || lockedAttempt.AttemptMode == "PRACTICE"))
            await ValidateExamSessionAsync(callerStudentId.Value, attemptId, token);

        var quiz = await db.Quizzes.AsNoTracking().FirstAsync(q => q.Id == lockedAttempt.QuizId, ct);
        var attemptEntity = await db.QuizAttempts.FirstAsync(a => a.Id == attemptId, ct);
        // A delayed timeout job may predate a teacher's extension. Recheck under the row lock.
        if (submitReason == "TIMEOUT" && DateTimeOffset.UtcNow < GetEffectiveDeadline(attemptEntity, quiz))
            return new { attemptId, status = attemptEntity.Status };

        object Receipt(decimal? score, bool manual, DateTimeOffset? submittedAt, string? reason)
        {
            var confirmedAnswerCount = finalAnswers.Count;
            if (attemptEntity.Decision == "VOID" || !CanShowScore(quiz))
                return new { attemptId, confirmedAnswerCount, status = "SUBMITTED", submitReason = reason, submittedAt, resultsHidden = true };
            return new { attemptId, confirmedAnswerCount, status = "SUBMITTED", submitReason = reason,
                submittedAt, finalScore = score, needsManualGrading = manual };
        }

        var answerBySnapshot = await db.AttemptAnswers.Where(a => a.AttemptId == attemptId)
            .ToDictionaryAsync(a => a.SnapshotId, ct);
        // Idempotent return if already submitted (zero duplicate AI jobs)
        if (lockedAttempt.Status == "SUBMITTED")
        {
            // A timeout or another tab may have submitted a different set of answers.
            if (finalAnswers.Any(item => !answerBySnapshot.TryGetValue(item.SnapshotId, out var saved)
                || saved.ClientSeq != item.ClientSeq || saved.TextAnswer != item.TextAnswer
                || !(saved.SelectedOptionIds ?? []).SequenceEqual(item.SelectedOptionIds ?? [])))
                throw new ConflictException("Bài đã nộp chưa có đủ câu trả lời cuối.");
            await tx.CommitAsync(ct);
            return Receipt(lockedAttempt.FinalScore, lockedAttempt.NeedsManualGrading, lockedAttempt.SubmittedAt, lockedAttempt.SubmitReason);
        }

        var snapshots = await db.AttemptQuestionSnapshots.AsNoTracking()
            .Where(s => s.AttemptId == attemptId)
            .ToListAsync(ct);

        if (finalAnswers.Count > 0)
        {
            if (DateTimeOffset.UtcNow > GetEffectiveDeadline(attemptEntity, quiz).AddSeconds(5))
                throw new BusinessRuleException("Đã hết thời gian làm bài.");
            MergeAnswers(attemptId, finalAnswers, snapshots.Select(s => s.Id).ToHashSet(), answerBySnapshot, true);
        }
        decimal totalScore = 0m;
        var needsManual = false;
        var now = DateTimeOffset.UtcNow;

        foreach (var snap in snapshots)
        {
            var interactionType = QuestionInteractionTypes.Normalize(snap.InteractionType, snap.Type);
            if (!answerBySnapshot.TryGetValue(snap.Id, out var ans))
            {
                var manualMissing = QuestionInteractionTypes.IsManualOnly(interactionType, snap.Type);
                ans = new AttemptAnswer
                {
                    AttemptId = attemptId,
                    SnapshotId = snap.Id,
                    Status = manualMissing ? "NEEDS_MANUAL" : "GRADED",
                    AwardedPoints = manualMissing ? null : 0m,
                    IsCorrect = manualMissing ? null : false,
                    GradedAt = manualMissing ? null : now,
                    UpdatedAt = now
                };
                if (manualMissing) needsManual = true;
                db.AttemptAnswers.Add(ans);
                continue;
            }

            if (QuestionInteractionTypes.IsInteractiveStructured(interactionType))
            {
                var (_, isCorrect, points) = QuestionInteractionSupport.GradeStructuredAnswer(
                    interactionType, snap.MaxPoints, snap.CorrectInteractionAnswer, ans.StructuredAnswer);
                ans.AwardedPoints = points ?? 0m;
                ans.IsCorrect = isCorrect ?? false;
                ans.Status = "GRADED";
                ans.GradedAt = now;
                totalScore += ans.AwardedPoints.Value;
            }
            else if (QuestionInteractionTypes.IsManualOnly(interactionType, snap.Type))
            {
                if (callerStudentId.HasValue && interactionType == QuestionInteractionTypes.FileUpload &&
                    !string.IsNullOrWhiteSpace(ans.StructuredAnswer))
                {
                    var fileKey = ExtractFileKey(ans.StructuredAnswer);
                    if (!string.IsNullOrWhiteSpace(fileKey))
                    {
                        if (!fileKey.StartsWith($"uploads/{quiz.ClassId}/submission/", StringComparison.Ordinal)
                            || fileKey.Contains("..") || fileKey.Contains('\\'))
                            throw new ForbiddenException("Tệp không thuộc lớp này.");
                        var fileCfg = QuestionInteractionSupport.ParseEssayUploadConfig(snap.InteractionConfig);
                        await FileFormatValidator.ValidateStoredObjectAsync(
                            storage,
                            fileKey,
                            fileCfg.AllowedExtensions,
                            fileCfg.MaxFileSizeMb,
                            ct,
                            $"Câu #{snap.Position}: ");
                    }
                }
                ans.AwardedPoints = null;
                ans.IsCorrect = null;
                ans.Status = "NEEDS_MANUAL";
                needsManual = true;
            }
            else if (snap.Type == "SINGLE")
            {
                var selected = ans.SelectedOptionIds ?? [];
                var correct = snap.CorrectOptionIds ?? [];
                var isExact = selected.Length == 1 && correct.Contains(selected[0]);
                ans.AwardedPoints = isExact ? snap.MaxPoints : 0m;
                ans.IsCorrect = isExact;
                ans.Status = "GRADED";
                ans.GradedAt = now;
                totalScore += ans.AwardedPoints.Value;
            }
            else if (snap.Type == "MULTI")
            {
                var selected = (ans.SelectedOptionIds ?? []).Distinct().ToHashSet();
                var correct = (snap.CorrectOptionIds ?? []).ToHashSet();
                if (correct.Count == 0)
                {
                    ans.AwardedPoints = 0m;
                    ans.IsCorrect = false;
                }
                else
                {
                    var correctHits = selected.Count(id => correct.Contains(id));
                    var wrongHits = selected.Count(id => !correct.Contains(id));
                    var ratio = Math.Max(0m, (decimal)(correctHits - wrongHits) / correct.Count);
                    ans.AwardedPoints = Math.Round(snap.MaxPoints * ratio, 2);
                    ans.IsCorrect = correctHits == correct.Count && wrongHits == 0;
                }
                ans.Status = "GRADED";
                ans.GradedAt = now;
                totalScore += ans.AwardedPoints.Value;
            }
            else if (snap.Type == "SHORT")
            {
                var normalizedStudent = NormalizeText(ans.TextAnswer);
                if (string.IsNullOrEmpty(normalizedStudent))
                {
                    ans.AwardedPoints = 0m;
                    ans.IsCorrect = false;
                    ans.Status = "GRADED";
                    ans.GradedAt = now;
                }
                else
                {
                    var acceptedList = string.IsNullOrWhiteSpace(snap.AcceptedAnswers)
                        ? []
                        : JsonSerializer.Deserialize<List<string>>(snap.AcceptedAnswers) ?? [];

                    var matched = acceptedList.Any(acc => string.Equals(
                        NormalizeText(acc), normalizedStudent, StringComparison.OrdinalIgnoreCase));

                    if (matched)
                    {
                        ans.AwardedPoints = snap.MaxPoints;
                        ans.IsCorrect = true;
                        ans.Status = "GRADED";
                        ans.GradedAt = now;
                        totalScore += snap.MaxPoints;
                    }
                    else
                    {
                        ans.AwardedPoints = null;
                        ans.IsCorrect = null;
                        ans.Status = "NEEDS_MANUAL";
                        needsManual = true;
                    }
                }
            }
        }

        totalScore = Math.Round(totalScore, 2);
        attemptEntity.Status = "SUBMITTED";
        attemptEntity.SubmitReason = submitReason;
        attemptEntity.SubmittedAt = now;
        attemptEntity.FinalScore = totalScore;
        attemptEntity.NeedsManualGrading = needsManual;
        attemptEntity.UpdatedAt = now;

        await db.SaveChangesAsync(ct);

        // Outbox AI job for GRADED attempts
        if (lockedAttempt.AttemptMode == "GRADED")
        {
            var jobStatus = needsManual ? "WAITING_MANUAL_GRADING" : "PENDING";

            var jobId = await conn.ExecuteScalarAsync<Guid>(new CommandDefinition(
                """
                INSERT INTO ai_analysis_jobs (id, student_id, class_id, attempt_id, job_type, status, created_at, updated_at)
                VALUES (gen_random_uuid(), @StudentId, @ClassId, @AttemptId, 'PATH_RECOMMENDATION', @Status, now(), now())
                RETURNING id;
                """,
                new { lockedAttempt.StudentId, quiz.ClassId, AttemptId = attemptId, Status = jobStatus },
                transaction: dbTx,
                cancellationToken: ct));

            if (!needsManual)
                pendingAiJobId = jobId;
        }

        await tx.CommitAsync(ct);

        if (pendingAiJobId.HasValue)
        {
            var jobIdToDispatch = pendingAiJobId.Value;
            backgroundJobs.Enqueue<IAiAnalysisDispatcher>(d => d.DispatchJobToAiServiceAsync(jobIdToDispatch, CancellationToken.None));
        }

        return Receipt(totalScore, needsManual, now, submitReason);
    }

    private async Task<object> BuildAttemptStateResponseAsync(
        QuizAttempt attempt,
        Quiz quiz,
        string? sessionToken,
        CancellationToken ct)
    {
        // STRICT SECURITY RULE: Query ONLY keyless PublicAttemptQuestionView (v_attempt_questions_public)
        var publicQuestions = await db.PublicAttemptQuestions
            .AsNoTracking()
            .Where(q => q.AttemptId == attempt.Id)
            .OrderBy(q => q.Position)
            .ToListAsync(ct);

        var savedAnswersRaw = await db.AttemptAnswers
            .AsNoTracking()
            .Where(a => a.AttemptId == attempt.Id)
            .Select(a => new
            {
                a.SnapshotId,
                a.SelectedOptionIds,
                a.TextAnswer,
                a.StructuredAnswer,
                a.ClientSeq,
                a.UpdatedAt
            })
            .ToListAsync(ct);

        var savedAnswers = savedAnswersRaw.Select(a => new
        {
            a.SnapshotId,
            a.SelectedOptionIds,
            a.TextAnswer,
            structuredAnswer = ParseJsonElementOrNull(a.StructuredAnswer),
            a.ClientSeq,
            a.UpdatedAt
        }).ToList();

        var now = DateTimeOffset.UtcNow;
        var effectiveDeadline = GetEffectiveDeadline(attempt, quiz);
        var policy = SupervisionPolicy.Read(attempt);
        var remaining = Math.Max(0, (int)Math.Floor((effectiveDeadline - now).TotalSeconds));

        return new
        {
            attemptId = attempt.Id,
            quizId = attempt.QuizId,
            classId = quiz.ClassId,
            status = attempt.Status,
            attemptMode = attempt.AttemptMode,
            supervision = policy,
            policy.MaxViolations,
            attempt.ViolationScore,
            remainingViolationPoints = Math.Max(0, policy.MaxViolations - attempt.ViolationScore),
            policy.AutoSubmitOnLimit,
            startedAt = attempt.StartedAt,
            deadlineAt = effectiveDeadline,
            serverTime = now,
            remainingSeconds = remaining,
            sessionToken,
            questions = publicQuestions.Select(q => new
            {
                q.Id,
                q.AttemptId,
                q.Position,
                q.Type,
                interactionType = QuestionInteractionTypes.Normalize(q.InteractionType, q.Type),
                interactionConfig = ParseJsonElementOrNull(q.InteractionConfig),
                contentSnapshot = q.ContentSnapshot,
                optionsSnapshot = JsonDocument.Parse(q.OptionsSnapshot).RootElement,
                q.MaxPoints
            }),
            savedAnswers
        };
    }

    private static JsonElement? ParseJsonElementOrNull(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        try { return JsonDocument.Parse(raw).RootElement; }
        catch { return null; }
    }

    private async Task<List<(SnapshotSourceQuestion Question, decimal MaxPoints, string? SectionTitle)>> DrawQuestionsAsync(
        Quiz quiz,
        Guid subjectId,
        Random rng,
        CancellationToken ct)
    {
        if (quiz.SelectionMode == "MANUAL")
        {
            var qq = await db.QuizQuestions.AsNoTracking()
                .Where(x => x.QuizId == quiz.Id)
                .OrderBy(x => x.Position)
                .ToListAsync(ct);

            var questions = await ReadManualQuestionsAsync(quiz, subjectId, qq, ct);
            var map = questions.ToDictionary(q => q.Id);
            return qq.Select(x => (map[x.QuestionId], x.MaxPoints, x.SectionTitle)).ToList();
        }

        var cells = quiz.MatrixCells ?? [];
        return (await MatchMatrixAsync(quiz, subjectId, cells, rng, ct))
            .Select(x => (x.Item1, x.Item2, (string?)null))
            .ToList();
    }

    private async Task<IReadOnlyList<SnapshotSourceQuestion>> ReadManualQuestionsAsync(
        Quiz quiz, Guid subjectId, List<QuizQuestion> items, CancellationToken ct)
    {
        var questions = await questionBankReader.GetQuestionsByIdsAsync(quiz.CreatedBy, subjectId,
            items.Select(x => x.QuestionId).ToList(), ct);
        if (questions.Count != items.Count)
            throw new BusinessRuleException("Đề có câu hỏi không còn khả dụng hoặc không có quyền sử dụng.");
        return questions;
    }

    private async Task<List<(SnapshotSourceQuestion, decimal)>> MatchMatrixAsync(
        Quiz quiz, Guid subjectId, List<MatrixCellInput> cells, Random? rng, CancellationToken ct)
    {
        var pools = new List<List<SnapshotSourceQuestion>>();
        var slots = new List<int>();
        var chosen = new List<SnapshotSourceQuestion>();
        var owner = new Dictionary<Guid, int>();

        // Augmenting paths let a more constrained cell displace an earlier pick.
        bool Match(int slot, HashSet<Guid> visited)
        {
            foreach (var q in pools[slots[slot]])
            {
                if (!visited.Add(q.Id)) continue;
                if (owner.TryGetValue(q.Id, out var previous) && !Match(previous, visited)) continue;
                owner[q.Id] = slot;
                chosen[slot] = q;
                return true;
            }
            return false;
        }

        for (var i = 0; i < cells.Count; i++)
        {
            var cell = cells[i];
            if (cell.Count <= 0 || cell.PointsPerQuestion <= 0)
                throw new BusinessRuleException($"Ô {i + 1} cần số câu và điểm lớn hơn 0.");
            var pool = (await questionBankReader.GetActiveQuestionsByTopicAndDifficultyAsync(
                quiz.CreatedBy, subjectId, cell.TopicId, cell.Difficulty, ct)).ToList();
            if (rng != null) FisherYatesShuffle(pool, rng);
            pools.Add(pool);
            for (var j = 0; j < cell.Count; j++)
            {
                slots.Add(i);
                if (pool.Count > 0) chosen.Add(pool[0]);
                if (!Match(slots.Count - 1, []))
                    throw new BusinessRuleException($"Ô {i + 1} (độ khó {cell.Difficulty}) thiếu {cell.Count - j} câu hỏi không trùng với các ô trước.");
            }
        }
        return chosen.Select((q, slot) => (q, cells[slots[slot]].PointsPerQuestion)).ToList();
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

    private async Task<Guid> GetClassSubjectIdAsync(Guid classId, CancellationToken ct)
    {
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var subjectId = await conn.ExecuteScalarAsync<Guid?>(new CommandDefinition(
            "SELECT subject_id FROM classes WHERE id = @ClassId;",
            new { ClassId = classId },
            cancellationToken: ct));

        return subjectId ?? throw new NotFoundException("Class not found.");
    }

    public async Task<object> TouchHeartbeatAsync(Guid attemptId, Guid studentId, string? sessionToken, CancellationToken ct)
    {
        await ValidateExamSessionAsync(studentId, attemptId, sessionToken);
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var affected = await conn.ExecuteAsync(new CommandDefinition(
            """
            UPDATE quiz_attempts
            SET last_heartbeat_at = now(), updated_at = now()
            WHERE id = @AttemptId AND student_id = @StudentId AND status = 'IN_PROGRESS';
            """,
            new { AttemptId = attemptId, StudentId = studentId },
            cancellationToken: ct));

        if (affected == 0)
            throw new NotFoundException("Active attempt not found.");

        return new { attemptId, serverTime = DateTimeOffset.UtcNow };
    }

    /// <summary>
    /// UC-06 Flow 7a: Teacher reopens an attempt falsely auto-submitted (e.g., false positive violation)
    /// granting extraMinutes compensation time and recording AuditLogs.
    /// </summary>
    private async Task<string> IssueExamSessionTokenAsync(Guid studentId, Guid attemptId, CancellationToken ct)
    {
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
        var tokenHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))).ToLowerInvariant();

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);
        await conn.ExecuteAsync(new CommandDefinition(
            "UPDATE quiz_attempts SET session_token_hash = @Hash, last_heartbeat_at = now() WHERE id = @AttemptId;",
            new { Hash = tokenHash, AttemptId = attemptId },
            cancellationToken: ct));

        try
        {
            var cache = redis.GetDatabase();
            var payload = JsonSerializer.Serialize(new ExamSessionRecord(attemptId, token));
            await cache.StringSetAsync($"exam:session:{studentId}", payload, TimeSpan.FromHours(6));
        }
        catch (RedisException)
        {
            // DB session_token_hash serves as fallback when Redis is unavailable
        }
        return token;
    }

    private string PracticeToken(Guid studentId, Guid attemptId) =>
        AttemptSession.PracticeToken(studentId, attemptId, configuration["Auth:Jwt:SigningKey"]!);

    private async Task ValidateExamSessionAsync(Guid studentId, Guid attemptId, string? token)
    {
        if (string.IsNullOrWhiteSpace(token))
            throw new ConflictException("Missing exam session token.", ErrorCode.ExamSessionConflict);

        if (await db.QuizAttempts.AsNoTracking().AnyAsync(a =>
            a.Id == attemptId && a.StudentId == studentId && a.AttemptMode == "PRACTICE"))
        {
            if (!CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(token),
                    Encoding.UTF8.GetBytes(PracticeToken(studentId, attemptId))))
                throw new ConflictException("Phiên luyện tập không hợp lệ.", ErrorCode.ExamSessionConflict);
            return;
        }

        try
        {
            var raw = await redis.GetDatabase().StringGetAsync($"exam:session:{studentId}");
            if (!raw.IsNullOrEmpty)
            {
                var session = JsonSerializer.Deserialize<ExamSessionRecord>(raw.ToString());
                if (session is not null && session.AttemptId == attemptId &&
                    CryptographicOperations.FixedTimeEquals(
                        Encoding.UTF8.GetBytes(session.Token),
                        Encoding.UTF8.GetBytes(token)))
                {
                    return;
                }
                throw new ConflictException("Exam session superseded by another device/tab.", ErrorCode.ExamSessionConflict);
            }
        }
        catch (RedisException)
        {
            // Fallback to DB session_token_hash when Redis is unavailable
        }

        var tokenHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))).ToLowerInvariant();
        var dbHash = await db.QuizAttempts.AsNoTracking()
            .Where(a => a.Id == attemptId && a.StudentId == studentId)
            .Select(a => a.SessionTokenHash)
            .FirstOrDefaultAsync();

        if (string.IsNullOrEmpty(dbHash) ||
            !CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(dbHash), Encoding.UTF8.GetBytes(tokenHash)))
        {
            throw new ConflictException("Exam session expired or superseded.", ErrorCode.ExamSessionConflict);
        }
    }

    private string ComputeHmacSeed(Guid attemptId)
    {
        var secret = configuration["Auth:Jwt:SigningKey"] ?? "DEV_EXAM_SEED_SECRET";
        var hash = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), attemptId.ToByteArray());
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    private static Random CreateSeededRandom(string seedHex)
    {
        var bytes = Convert.FromHexString(seedHex);
        var intSeed = BitConverter.ToInt32(bytes, 0);
        return new Random(intSeed);
    }

    private static bool IsTrueFalseOptionSet(IReadOnlyList<SnapshotSourceOption> opts)
    {
        if (opts.Count != 2) return false;
        var a = opts[0].Content.Trim();
        var b = opts[1].Content.Trim();
        return (string.Equals(a, "Đúng", StringComparison.OrdinalIgnoreCase) && string.Equals(b, "Sai", StringComparison.OrdinalIgnoreCase))
            || (string.Equals(a, "Sai", StringComparison.OrdinalIgnoreCase) && string.Equals(b, "Đúng", StringComparison.OrdinalIgnoreCase));
    }

    private static void FisherYatesShuffle<T>(IList<T> list, Random rng)
    {
        for (var i = list.Count - 1; i > 0; i--)
        {
            var j = rng.Next(i + 1);
            (list[i], list[j]) = (list[j], list[i]);
        }
    }

    internal static bool CanShowScore(Quiz quiz) => quiz.ShowResultPolicy == "IMMEDIATE" ||
        (quiz.ShowResultPolicy == "AFTER_CLOSE" && (quiz.Status == "CLOSED" || quiz.CloseAt <= DateTimeOffset.UtcNow));

    internal static DateTimeOffset GetEffectiveDeadline(QuizAttempt attempt, Quiz quiz)
    {
        if (attempt.ReopenedUntil is { } extension)
            return extension > attempt.DeadlineAt ? extension : attempt.DeadlineAt;
        return attempt.AttemptMode == "GRADED" && quiz.StrictClose && quiz.CloseAt < attempt.DeadlineAt
            ? quiz.CloseAt.Value : attempt.DeadlineAt;
    }

    private static string NormalizeText(string? input)
        => string.IsNullOrWhiteSpace(input) ? string.Empty : MultiWhitespaceRegex().Replace(input.Trim(), " ");

    private static void ValidateQuizTimingAndPolicy(
        decimal maxScore,
        int durationMinutes,
        int maxAttempts,
        DateTimeOffset? openAt,
        DateTimeOffset? closeAt,
        string showResultPolicy)
    {
        if (maxScore <= 0) throw new BadRequestException("max_score must be > 0.");
        if (durationMinutes <= 0) throw new BadRequestException("duration_minutes must be > 0.");
        if (maxAttempts < 1) throw new BadRequestException("max_attempts must be >= 1.");
        if (openAt.HasValue && closeAt.HasValue && closeAt <= openAt)
            throw new BadRequestException("close_at must be greater than open_at.");

        var policy = showResultPolicy.Trim().ToUpperInvariant();
        if (policy is not ("IMMEDIATE" or "AFTER_CLOSE" or "NEVER"))
            throw new BadRequestException("show_result_policy must be IMMEDIATE, AFTER_CLOSE, or NEVER.");
    }

    private sealed record ExamSessionRecord(Guid AttemptId, string Token);

    private sealed class QuizAttemptRow
    {
        public Guid Id { get; init; }
        public Guid QuizId { get; init; }
        public Guid StudentId { get; init; }
        public string AttemptMode { get; init; } = string.Empty;
        public string Status { get; init; } = string.Empty;
        public decimal? FinalScore { get; init; }
        public bool NeedsManualGrading { get; init; }
        public DateTimeOffset? SubmittedAt { get; init; }
        public string? SubmitReason { get; init; }
    }
}
