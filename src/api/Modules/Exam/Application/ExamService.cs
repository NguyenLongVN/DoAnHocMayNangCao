using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Dapper;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Configuration;
using Modules.Exam.Domain;
using Modules.Exam.Infrastructure;
using Npgsql;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Results;
using StackExchange.Redis;

namespace Modules.Exam.Application;

public sealed record QuizQuestionInput(Guid QuestionId, int Position, decimal MaxPoints);
public sealed record MatrixCellInput(Guid TopicId, short Difficulty, int Count, decimal PointsPerQuestion);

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
    bool AutoSubmitOnLimit = true);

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
    bool ShuffleQuestions,
    bool ShuffleOptions,
    string ShowResultPolicy,
    bool ShowCorrectAnswers,
    int MaxViolations,
    bool AutoSubmitOnLimit,
    int RowVersion);

public sealed record AutoSaveAnswerItem(Guid SnapshotId, Guid[]? SelectedOptionIds, string? TextAnswer, int ClientSeq);
public sealed record AutoSaveAnswersRequest(string? SessionToken, List<AutoSaveAnswerItem> Answers);
public sealed record GradeManualAnswerRequest(decimal AwardedPoints, string? Feedback);
public sealed record ReopenAttemptRequest(int ExtraMinutes, string? Reason);

internal sealed partial class ExamService(
    ExamDbContext db,
    IConnectionMultiplexer redis,
    IQuestionBankSnapshotReader questionBankReader,
    IBackgroundJobClient backgroundJobs,
    IAuditLogger auditLogger,
    IConfiguration configuration) : IExamSubmissionContract
{
    [GeneratedRegex(@"\s+")]
    private static partial Regex MultiWhitespaceRegex();

    public async Task<Quiz> CreateQuizAsync(Guid classId, Guid teacherId, CreateQuizRequest req, CancellationToken ct)
    {
        ValidateQuizTimingAndPolicy(req.MaxScore, req.DurationMinutes, req.MaxAttempts, req.OpenAt, req.CloseAt, req.ShowResultPolicy);

        var mode = req.SelectionMode.Trim().ToUpperInvariant();
        if (mode is not ("MANUAL" or "MATRIX"))
            throw new BadRequestException("selection_mode must be MANUAL or MATRIX.");

        var quiz = new Quiz
        {
            ClassId = classId,
            CreatedBy = teacherId,
            Title = req.Title.Trim(),
            Description = req.Description?.Trim(),
            SelectionMode = mode,
            Matrix = mode == "MATRIX" && req.Matrix is not null ? JsonSerializer.Serialize(req.Matrix) : null,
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
                    MaxPoints = qq.MaxPoints
                });
            }
        }

        await db.SaveChangesAsync(ct);
        return quiz;
    }

    public async Task<Quiz> UpdateQuizAsync(Guid quizId, UpdateQuizRequest req, CancellationToken ct)
    {
        var quiz = await db.Quizzes.FirstOrDefaultAsync(q => q.Id == quizId, ct)
                   ?? throw new NotFoundException("Quiz not found.");

        if (req.RowVersion != quiz.RowVersion)
            throw new ConflictException("Concurrency conflict on quiz.", ErrorCode.ConcurrencyConflict);

        ValidateQuizTimingAndPolicy(req.MaxScore, req.DurationMinutes, req.MaxAttempts, req.OpenAt, req.CloseAt, req.ShowResultPolicy);

        var hasAttempts = await db.QuizAttempts.AnyAsync(a => a.QuizId == quizId, ct);
        var mode = req.SelectionMode.Trim().ToUpperInvariant();
        var newMatrixJson = mode == "MATRIX" && req.Matrix is not null ? JsonSerializer.Serialize(req.Matrix) : null;

        if (hasAttempts)
        {
            if (quiz.SelectionMode != mode ||
                quiz.Matrix != newMatrixJson ||
                quiz.MaxScore != req.MaxScore ||
                quiz.DurationMinutes != req.DurationMinutes ||
                req.Questions is not null)
            {
                throw new ConflictException(
                    "Quiz structure (selection_mode, matrix, questions, max_score, duration_minutes) is locked after attempts exist.",
                    ErrorCode.QuizLockedByAttempts);
            }
        }

        db.Entry(quiz).Property(x => x.RowVersion).OriginalValue = req.RowVersion;
        quiz.Title = req.Title.Trim();
        quiz.Description = req.Description?.Trim();
        quiz.OpenAt = req.OpenAt;
        quiz.CloseAt = req.CloseAt;
        quiz.StrictClose = req.StrictClose;
        quiz.ShuffleQuestions = req.ShuffleQuestions;
        quiz.ShuffleOptions = req.ShuffleOptions;
        quiz.ShowResultPolicy = req.ShowResultPolicy.Trim().ToUpperInvariant();
        quiz.ShowCorrectAnswers = req.ShowCorrectAnswers;
        quiz.MaxViolations = req.MaxViolations;
        quiz.AutoSubmitOnLimit = req.AutoSubmitOnLimit;

        if (!hasAttempts)
        {
            quiz.SelectionMode = mode;
            quiz.Matrix = newMatrixJson;
            quiz.MaxScore = req.MaxScore;
            quiz.DurationMinutes = req.DurationMinutes;
            quiz.MaxAttempts = req.MaxAttempts;

            if (mode == "MANUAL" && req.Questions is not null)
            {
                var old = await db.QuizQuestions.Where(x => x.QuizId == quizId).ToListAsync(ct);
                db.QuizQuestions.RemoveRange(old);
                foreach (var qq in req.Questions)
                {
                    db.QuizQuestions.Add(new QuizQuestion
                    {
                        QuizId = quizId,
                        QuestionId = qq.QuestionId,
                        Position = qq.Position,
                        MaxPoints = qq.MaxPoints
                    });
                }
            }
        }

        await db.SaveChangesAsync(ct);
        return quiz;
    }

    public async Task<Quiz> PublishQuizAsync(Guid quizId, CancellationToken ct)
    {
        var quiz = await db.Quizzes.FirstOrDefaultAsync(q => q.Id == quizId, ct)
                   ?? throw new NotFoundException("Quiz not found.");

        var subjectId = await GetClassSubjectIdAsync(quiz.ClassId, ct);

        if (quiz.SelectionMode == "MANUAL")
        {
            var items = await db.QuizQuestions.AsNoTracking().Where(x => x.QuizId == quizId).ToListAsync(ct);
            if (items.Count == 0)
                throw new BusinessRuleException("MANUAL quiz must contain at least 1 question.");

            var totalPoints = Math.Round(items.Sum(x => x.MaxPoints), 2);
            if (totalPoints != Math.Round(quiz.MaxScore, 2))
                throw new BusinessRuleException($"Sum of question points ({totalPoints}) must equal quiz max_score ({quiz.MaxScore}).");
        }
        else
        {
            var cells = string.IsNullOrWhiteSpace(quiz.Matrix)
                ? []
                : JsonSerializer.Deserialize<List<MatrixCellInput>>(quiz.Matrix) ?? [];

            if (cells.Count == 0)
                throw new BusinessRuleException("MATRIX quiz requires at least 1 matrix cell.");

            var matrixTotal = Math.Round(cells.Sum(c => c.Count * c.PointsPerQuestion), 2);
            if (matrixTotal != Math.Round(quiz.MaxScore, 2))
                throw new BusinessRuleException($"Matrix total points ({matrixTotal}) must equal quiz max_score ({quiz.MaxScore}).");

            foreach (var cell in cells)
            {
                var available = await questionBankReader.CountActiveQuestionsAsync(subjectId, cell.TopicId, cell.Difficulty, ct);
                if (available < cell.Count)
                {
                    throw new BusinessRuleException(
                        $"Insufficient active questions for topic {cell.TopicId}, difficulty {cell.Difficulty}: needed {cell.Count}, available {available}.");
                }
            }
        }

        quiz.Status = "PUBLISHED";
        await db.SaveChangesAsync(ct);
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

        var questions = qq.Count > 0
            ? await questionBankReader.GetQuestionsByIdsAsync(qq.Select(x => x.QuestionId).ToList(), ct)
            : [];

        return new { quiz, quizQuestions = qq, questions };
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
            var quiz = await db.Quizzes.AsNoTracking().FirstOrDefaultAsync(q => q.Id == quizId, ct)
                       ?? throw new NotFoundException("Quiz not found.");

            if (quiz.Status != "PUBLISHED")
                throw new BusinessRuleException("Quiz is not open for attempts.");

            var now = DateTimeOffset.UtcNow;
            if (quiz.OpenAt.HasValue && now < quiz.OpenAt.Value)
                throw new BusinessRuleException("Quiz has not opened yet.");
            if (quiz.CloseAt.HasValue && now >= quiz.CloseAt.Value)
                throw new BusinessRuleException("Quiz has already closed.");

            // Resume if an IN_PROGRESS GRADED attempt already exists
            var existingInProgress = await db.QuizAttempts
                .FirstOrDefaultAsync(a => a.QuizId == quizId && a.StudentId == studentId && a.Status == "IN_PROGRESS" && a.AttemptMode == "GRADED", ct);

            if (existingInProgress is not null)
            {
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
            if (quiz.ShuffleQuestions)
                FisherYatesShuffle(drawnQuestions, rng);

            var durationDeadline = now.AddMinutes(quiz.DurationMinutes);
            var effectiveDeadline = quiz.StrictClose && quiz.CloseAt.HasValue && quiz.CloseAt.Value < durationDeadline
                ? quiz.CloseAt.Value
                : durationDeadline;

            await using var tx = await db.Database.BeginTransactionAsync(ct);

            var attempt = new QuizAttempt
            {
                QuizId = quiz.Id,
                StudentId = studentId,
                AttemptNumber = priorAttemptsCount + 1,
                AttemptMode = "GRADED",
                Seed = seedHex,
                Status = "IN_PROGRESS",
                StartedAt = now,
                DeadlineAt = effectiveDeadline,
                MaxScore = quiz.MaxScore
            };
            // Preserve exact generated attemptId so seed matches
            typeof(QuizAttempt).GetProperty("Id")!.SetValue(attempt, attemptId);
            db.QuizAttempts.Add(attempt);

            var snapshots = new List<AttemptQuestionSnapshot>(drawnQuestions.Count);
            for (var idx = 0; idx < drawnQuestions.Count; idx++)
            {
                var (src, maxPoints) = drawnQuestions[idx];
                var opts = src.Options.OrderBy(o => o.Position).ToList();
                if (quiz.ShuffleOptions && opts.Count > 1)
                    FisherYatesShuffle(opts, rng);

                var publicOptsJson = JsonSerializer.Serialize(
                    opts.Select(o => new { id = o.Id, label = o.Label, content = o.Content }));

                var topicWeightsJson = JsonSerializer.Serialize(
                    src.Topics.Select(t => new { topic_id = t.TopicId, weight = t.Weight }));

                snapshots.Add(new AttemptQuestionSnapshot
                {
                    AttemptId = attemptId,
                    SourceQuestionId = src.Id,
                    Position = idx + 1,
                    Type = src.Type,
                    ContentSnapshot = src.Content,
                    OptionsSnapshot = publicOptsJson,
                    MaxPoints = maxPoints,
                    CorrectOptionIds = opts.Where(o => o.IsCorrect).Select(o => o.Id).ToArray(),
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
        return await BuildAttemptStateResponseAsync(attempt, quiz, null, ct);
    }

    public async Task<object> AutoSaveAnswersAsync(
        Guid attemptId,
        Guid studentId,
        string? headerSessionToken,
        AutoSaveAnswersRequest req,
        CancellationToken ct)
    {
        var token = headerSessionToken ?? req.SessionToken;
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

        if (req.Answers.Count == 0)
            return new { saved = 0 };

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        await conn.ExecuteAsync(new CommandDefinition(
            "UPDATE quiz_attempts SET last_heartbeat_at = now(), updated_at = now() WHERE id = @AttemptId;",
            new { AttemptId = attemptId },
            cancellationToken: ct));

        var savedCount = 0;
        foreach (var item in req.Answers)
        {
            var rows = await conn.ExecuteAsync(new CommandDefinition(
                """
                INSERT INTO attempt_answers (id, attempt_id, snapshot_id, selected_option_ids, text_answer, status, client_seq, updated_at)
                VALUES (gen_random_uuid(), @AttemptId, @SnapshotId, @SelectedOptionIds, @TextAnswer, 'PENDING', @ClientSeq, now())
                ON CONFLICT (attempt_id, snapshot_id) DO UPDATE
                SET selected_option_ids = EXCLUDED.selected_option_ids,
                    text_answer = EXCLUDED.text_answer,
                    client_seq = EXCLUDED.client_seq,
                    updated_at = now()
                WHERE attempt_answers.client_seq <= EXCLUDED.client_seq;
                """,
                new
                {
                    AttemptId = attemptId,
                    item.SnapshotId,
                    item.SelectedOptionIds,
                    item.TextAnswer,
                    item.ClientSeq
                },
                cancellationToken: ct));

            savedCount += rows;
        }

        return new { saved = savedCount, serverTime = DateTimeOffset.UtcNow };
    }

    public Task<object> SubmitAttemptAsync(Guid attemptId, Guid? callerStudentId, string submitReason, CancellationToken ct)
        => SubmitAttemptCoreAsync(attemptId, callerStudentId, submitReason, ct);

    public Task SubmitAttemptInternalAsync(Guid attemptId, string submitReason, CancellationToken ct = default)
        => SubmitAttemptCoreAsync(attemptId, null, submitReason, ct);

    private async Task<object> SubmitAttemptCoreAsync(
        Guid attemptId,
        Guid? callerStudentId,
        string submitReason,
        CancellationToken ct)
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

        // Idempotent return if already submitted (zero duplicate AI jobs)
        if (lockedAttempt.Status == "SUBMITTED")
        {
            await tx.CommitAsync(ct);
            return new
            {
                attemptId = lockedAttempt.Id,
                status = lockedAttempt.Status,
                submitReason = lockedAttempt.SubmitReason,
                finalScore = lockedAttempt.FinalScore,
                needsManualGrading = lockedAttempt.NeedsManualGrading,
                submittedAt = lockedAttempt.SubmittedAt
            };
        }

        var snapshots = await db.AttemptQuestionSnapshots.AsNoTracking()
            .Where(s => s.AttemptId == attemptId)
            .ToListAsync(ct);

        var answers = await db.AttemptAnswers
            .Where(a => a.AttemptId == attemptId)
            .ToListAsync(ct);

        var answerBySnapshot = answers.ToDictionary(a => a.SnapshotId);
        decimal totalScore = 0m;
        var needsManual = false;
        var now = DateTimeOffset.UtcNow;

        foreach (var snap in snapshots)
        {
            if (!answerBySnapshot.TryGetValue(snap.Id, out var ans))
            {
                ans = new AttemptAnswer
                {
                    AttemptId = attemptId,
                    SnapshotId = snap.Id,
                    Status = "GRADED",
                    AwardedPoints = 0m,
                    IsCorrect = false,
                    GradedAt = now,
                    UpdatedAt = now
                };
                db.AttemptAnswers.Add(ans);
                continue;
            }

            if (snap.Type == "SINGLE")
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
        var attemptEntity = await db.QuizAttempts.FirstAsync(a => a.Id == attemptId, ct);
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
            var quiz = await db.Quizzes.AsNoTracking().FirstAsync(q => q.Id == lockedAttempt.QuizId, ct);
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

        return new
        {
            attemptId,
            status = "SUBMITTED",
            submitReason,
            finalScore = totalScore,
            needsManualGrading = needsManual,
            submittedAt = now
        };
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

        var savedAnswers = await db.AttemptAnswers
            .AsNoTracking()
            .Where(a => a.AttemptId == attempt.Id)
            .Select(a => new
            {
                a.SnapshotId,
                a.SelectedOptionIds,
                a.TextAnswer,
                a.ClientSeq,
                a.UpdatedAt
            })
            .ToListAsync(ct);

        var now = DateTimeOffset.UtcNow;
        var effectiveDeadline = GetEffectiveDeadline(attempt, quiz);
        var remaining = Math.Max(0, (int)Math.Floor((effectiveDeadline - now).TotalSeconds));

        return new
        {
            attemptId = attempt.Id,
            quizId = attempt.QuizId,
            status = attempt.Status,
            attemptMode = attempt.AttemptMode,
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
                contentSnapshot = q.ContentSnapshot,
                optionsSnapshot = JsonDocument.Parse(q.OptionsSnapshot).RootElement,
                q.MaxPoints
            }),
            savedAnswers
        };
    }

    private async Task<List<(SnapshotSourceQuestion Question, decimal MaxPoints)>> DrawQuestionsAsync(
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

            var questions = await questionBankReader.GetQuestionsByIdsAsync(qq.Select(x => x.QuestionId).ToList(), ct);
            var map = questions.ToDictionary(q => q.Id);
            return qq.Select(x => (map[x.QuestionId], x.MaxPoints)).ToList();
        }

        var cells = JsonSerializer.Deserialize<List<MatrixCellInput>>(quiz.Matrix ?? "[]") ?? [];
        var chosenIds = new HashSet<Guid>();
        var result = new List<(SnapshotSourceQuestion, decimal)>();

        foreach (var cell in cells)
        {
            var pool = (await questionBankReader.GetActiveQuestionsByTopicAndDifficultyAsync(
                    subjectId, cell.TopicId, cell.Difficulty, ct))
                .Where(q => !chosenIds.Contains(q.Id))
                .ToList();

            if (pool.Count < cell.Count)
                throw new BusinessRuleException($"Not enough distinct questions for matrix cell ({cell.TopicId}, d={cell.Difficulty}).");

            FisherYatesShuffle(pool, rng);
            foreach (var picked in pool.Take(cell.Count))
            {
                chosenIds.Add(picked.Id);
                result.Add((picked, cell.PointsPerQuestion));
            }
        }

        return result;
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

    private async Task ValidateExamSessionAsync(Guid studentId, Guid attemptId, string? token)
    {
        if (string.IsNullOrWhiteSpace(token))
            throw new ConflictException("Missing exam session token.", ErrorCode.ExamSessionConflict);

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

    private static void FisherYatesShuffle<T>(IList<T> list, Random rng)
    {
        for (var i = list.Count - 1; i > 0; i--)
        {
            var j = rng.Next(i + 1);
            (list[i], list[j]) = (list[j], list[i]);
        }
    }

    private static DateTimeOffset GetEffectiveDeadline(QuizAttempt attempt, Quiz quiz)
        => quiz.StrictClose && quiz.CloseAt.HasValue && quiz.CloseAt.Value < attempt.DeadlineAt
            ? quiz.CloseAt.Value
            : attempt.DeadlineAt;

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
