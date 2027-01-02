using Shared.Kernel.Authorization;
using System.Text.Json;
using Dapper;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Modules.Exam.Domain;
using Modules.Exam.Infrastructure;
using Npgsql;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Interactions;
using StackExchange.Redis;

namespace Modules.Exam.Application;

public sealed record ViolationEventInput(string EventUid, string ViolationType, DateTimeOffset? OccurredAt, JsonElement? Details);
public sealed record RecordViolationEventsRequest(List<ViolationEventInput> Events);

internal sealed class AntiCheatAndResultService(
    ExamDbContext db,
    IConnectionMultiplexer redis,
    IExamSubmissionContract submissionContract)
{
    private const int DefaultBlurGraceSeconds = 3;
    private const int MaxEventBatchesPerMinutePerAttempt = 60;

    public async Task<object> RecordEventsAsync(
        Guid attemptId,
        Guid studentId,
        RecordViolationEventsRequest req,
        CancellationToken ct)
    {
        try
        {
            var rDb = redis.GetDatabase();
            var rateKey = $"ratelimit:events:{attemptId}";
            var count = await rDb.StringIncrementAsync(rateKey);
            if (count == 1)
                await rDb.KeyExpireAsync(rateKey, TimeSpan.FromMinutes(1));
            if (count > MaxEventBatchesPerMinutePerAttempt)
                throw new RateLimitException("Rate limit exceeded: max 60 violation event batches per minute per attempt.");
        }
        catch (RedisException)
        {
            // Do not block exam event logging if Redis is temporarily unreachable
        }

        if (req.Events?.Count > 20)
            throw new BadRequestException("Batch cannot exceed 20 violation events.");

        // Serialize event batches for this attempt, including events from distinct browser callbacks.
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var attempt = await db.QuizAttempts.FromSqlInterpolated(
                $"SELECT * FROM quiz_attempts WHERE id = {attemptId} AND student_id = {studentId} FOR UPDATE")
            .AsNoTracking().SingleOrDefaultAsync(ct) ?? throw new NotFoundException("Attempt not found.");
        var policy = SupervisionPolicy.Read(attempt);
        if (attempt.AttemptMode != "GRADED" || attempt.Status != "IN_PROGRESS" || req.Events is not { Count: > 0 })
            return new
            {
                addedWeight = 0,
                attempt.ViolationScore,
                remainingViolations = Math.Max(0, policy.MaxViolations - attempt.ViolationScore),
                autoSubmitted = attempt.Status == "SUBMITTED" && attempt.SubmitReason == "VIOLATION_LIMIT"
            };

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var addedWeight = 0;
        foreach (var ev in req.Events)
        {
            if (string.IsNullOrWhiteSpace(ev.EventUid))
                throw new BadRequestException("event_uid is required.");

            var type = ev.ViolationType.Trim().ToUpperInvariant();
            var weight = policy.Weight(type);
            var occurredAt = ev.OccurredAt ?? DateTimeOffset.UtcNow;
            if (weight > 0 && type is "WINDOW_BLUR" or "TAB_HIDDEN")
            {
                // A tab switch often emits both signals. Older clients reported blur after 3 seconds.
                var other = type == "TAB_HIDDEN" ? "WINDOW_BLUR" : "TAB_HIDDEN";
                if (await db.ExamViolationLogs.AnyAsync(log => log.AttemptId == attemptId &&
                    log.ViolationType == other && log.Weight > 0 &&
                    log.OccurredAt >= occurredAt.AddSeconds(-4) && log.OccurredAt <= occurredAt.AddSeconds(4), ct))
                    weight = 0;
            }
            if (type == "EXIT_FULLSCREEN" && await db.ExamViolationLogs.AnyAsync(log =>
                log.AttemptId == attemptId && log.ViolationType == "FULLSCREEN_UNAVAILABLE", ct))
                weight = 0;
            var severity = type switch
            {
                "DEVTOOLS_SUSPECTED" or "SCREENSHOT_ATTEMPT" => "MEDIUM",
                "MULTI_SESSION" or "WATERMARK_TAMPER" => "HIGH",
                _ => "LOW"
            };

            // Apply blur_grace_seconds (default 3s): ignore WINDOW_BLUR shorter than grace period
            if (type == "WINDOW_BLUR" && IsWithinBlurGrace(ev.Details, DefaultBlurGraceSeconds))
            {
                weight = 0;
            }

            var insertedWeight = await conn.ExecuteScalarAsync<int?>(new CommandDefinition(
                """
                INSERT INTO exam_violation_logs
                    (attempt_id, student_id, event_uid, violation_type, weight, severity, occurred_at, details, dismissed, review_status)
                VALUES
                    (@AttemptId, @StudentId, @EventUid, @ViolationType, @Weight, @Severity, @OccurredAt, CAST(@Details AS jsonb), false, 'ACTIVE')
                ON CONFLICT (attempt_id, event_uid) DO NOTHING
                RETURNING weight;
                """,
                new
                {
                    AttemptId = attemptId,
                    StudentId = studentId,
                    EventUid = ev.EventUid.Trim(),
                    ViolationType = type,
                    Weight = weight,
                    Severity = severity,
                    OccurredAt = occurredAt,
                    Details = ev.Details?.GetRawText() ?? "{}"
                },
                transaction: tx.GetDbTransaction(), cancellationToken: ct));

            if (insertedWeight.HasValue)
                addedWeight += insertedWeight.Value;
        }

        var newScore = await conn.ExecuteScalarAsync<int>(new CommandDefinition(
            """
            UPDATE quiz_attempts
            SET violation_score = violation_score + @AddedWeight,
                flagged = flagged OR (NOT @AutoSubmit AND @AddedWeight > 0 AND violation_score + @AddedWeight >= @Threshold),
                last_heartbeat_at = now(),
                updated_at = now()
            WHERE id = @AttemptId
            RETURNING violation_score;
            """,
            new { AttemptId = attemptId, AddedWeight = addedWeight, Threshold = policy.MaxViolations,
                AutoSubmit = policy.AutoSubmitOnLimit },
            transaction: tx.GetDbTransaction(), cancellationToken: ct));
        await tx.CommitAsync(ct);

        // Submission takes its own row lock. A retry after a lost response is idempotent.
        var autoSubmitted = policy.AutoSubmitOnLimit && policy.MaxViolations > 0 && newScore >= policy.MaxViolations;
        if (autoSubmitted)
            await submissionContract.SubmitAttemptInternalAsync(attemptId, "VIOLATION_LIMIT", ct);

        return new
        {
            addedWeight,
            violationScore = newScore,
            remainingViolations = Math.Max(0, policy.MaxViolations - newScore),
            autoSubmitted
        };
    }

    private static bool IsWithinBlurGrace(JsonElement? details, int graceSeconds)
    {
        if (!details.HasValue || details.Value.ValueKind != JsonValueKind.Object)
            return false;

        if (details.Value.TryGetProperty("duration_ms", out var d1) && d1.TryGetInt32(out var ms1))
            return ms1 < graceSeconds * 1000;

        if (details.Value.TryGetProperty("durationMs", out var d2) && d2.TryGetInt32(out var ms2))
            return ms2 < graceSeconds * 1000;

        return false;
    }

    public async Task<object> GetAttemptResultAsync(Guid attemptId, Guid callerId, CancellationToken ct)
    {
        var attempt = await db.QuizAttempts.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == attemptId, ct)
            ?? throw new NotFoundException("Attempt not found.");

        var quiz = await db.Quizzes.AsNoTracking().FirstAsync(q => q.Id == attempt.QuizId, ct);

        if (attempt.StudentId != callerId)
        {
            var conn = (NpgsqlConnection)db.Database.GetDbConnection();
            if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);
            var isTeacher = await conn.ExecuteScalarAsync<bool>(new CommandDefinition(
                $"SELECT EXISTS(SELECT 1 FROM classes c WHERE c.id = @ClassId AND {ClassAccess.CanManage});",
                new { quiz.ClassId, UserId = callerId },
                cancellationToken: ct));
            if (!isTeacher) throw new ForbiddenException();
        }

        if (attempt.Decision == "VOID")
        {
            return new
            {
                attemptId = attempt.Id,
                status = attempt.Status,
                decision = attempt.Decision,
                resultsHidden = true
            };
        }

        var canSeeScore = attempt.Status == "SUBMITTED" && ExamService.CanShowScore(quiz);

        if (!canSeeScore)
        {
            return new
            {
                attemptId = attempt.Id,
                status = attempt.Status,
                submittedAt = attempt.SubmittedAt,
                policy = quiz.ShowResultPolicy,
                quiz.CloseAt,
                resultsHidden = true
            };
        }

        var snapshots = await db.AttemptQuestionSnapshots.AsNoTracking()
            .Where(s => s.AttemptId == attemptId)
            .OrderBy(s => s.Position)
            .ToListAsync(ct);

        var answers = await db.AttemptAnswers.AsNoTracking()
            .Where(a => a.AttemptId == attemptId)
            .ToDictionaryAsync(a => a.SnapshotId, ct);

        var conn2 = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn2.State != System.Data.ConnectionState.Open) await conn2.OpenAsync(ct);
        var linkedAssignmentId = await conn2.ExecuteScalarAsync<Guid?>(new CommandDefinition(
            "SELECT id FROM assignments WHERE linked_quiz_id = @QuizId AND is_active = true LIMIT 1;",
            new { QuizId = quiz.Id },
            cancellationToken: ct));

        return new
        {
            attemptId = attempt.Id,
            quizId = quiz.Id,
            classId = quiz.ClassId,
            purpose = quiz.Purpose,
            linkedAssignmentId,
            showAnswersAfterSubmit = quiz.ShowCorrectAnswers,
            status = attempt.Status,
            attemptMode = attempt.AttemptMode,
            decision = attempt.Decision,
            finalScore = attempt.FinalScore,
            maxScore = attempt.MaxScore,
            needsManualGrading = attempt.NeedsManualGrading,
            submittedAt = attempt.SubmittedAt,
            items = snapshots.Select(s =>
            {
                answers.TryGetValue(s.Id, out var a);
                return new
                {
                    snapshotId = s.Id,
                    s.Position,
                    s.Type,
                    interactionType = QuestionInteractionTypes.Normalize(s.InteractionType, s.Type),
                    interactionConfig = ParseJsonElementOrNull(s.InteractionConfig),
                    s.ContentSnapshot,
                    optionsSnapshot = JsonDocument.Parse(s.OptionsSnapshot).RootElement,
                    gradingStatus = a?.Status,
                    feedback = a?.GraderFeedback,
                    s.MaxPoints,
                    selectedOptionIds = a?.SelectedOptionIds,
                    textAnswer = a?.TextAnswer,
                    structuredAnswer = ParseJsonElementOrNull(a?.StructuredAnswer),
                    awardedPoints = a?.AwardedPoints,
                    isCorrect = a?.IsCorrect,
                    correctOptionIds = quiz.ShowCorrectAnswers ? s.CorrectOptionIds : null,
                    correctInteractionAnswer = quiz.ShowCorrectAnswers ? ParseJsonElementOrNull(s.CorrectInteractionAnswer) : null,
                    acceptedAnswers = quiz.ShowCorrectAnswers ? s.AcceptedAnswers : null,
                    explanation = quiz.ShowCorrectAnswers ? s.Explanation : null
                };
            })
        };
    }

    private static JsonElement? ParseJsonElementOrNull(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        try { return JsonDocument.Parse(raw).RootElement; }
        catch { return null; }
    }
}
