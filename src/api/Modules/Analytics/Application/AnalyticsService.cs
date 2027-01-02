using System.Text.Json;
using Dapper;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using StackExchange.Redis;

namespace Modules.Analytics.Application;

public sealed record AttemptDecisionRequest(string Decision, string? Reason = null); // VALID | VOID

internal sealed class AnalyticsService(
    IConfiguration configuration,
    IConnectionMultiplexer redis,
    IAiAnalysisDispatcher aiDispatcher,
    IAuditLogger auditLogger)
{
    private NpgsqlConnection CreateConnection()
        => new(configuration.GetConnectionString("DefaultConnection")
               ?? throw new InvalidOperationException("Missing DefaultConnection."));

    public async Task<object> GetOverviewAsync(Guid classId, Guid? quizId, CancellationToken ct)
    {
        await using var conn = CreateConnection();
        await conn.OpenAsync(ct);

        var summary = await conn.QueryFirstAsync(new CommandDefinition(
            """
            WITH active_students AS (
                SELECT user_id FROM class_members
                WHERE class_id = @ClassId AND role = 'STUDENT' AND status = 'ACTIVE'
            ),
            valid_attempts AS (
                SELECT qa.student_id, qa.needs_manual_grading,
                       CASE WHEN NOT qa.needs_manual_grading THEN qa.final_score * 10.0 / NULLIF(qa.max_score, 0) END AS score,
                       EXTRACT(EPOCH FROM (qa.submitted_at - qa.started_at)) AS duration_sec
                FROM quiz_attempts qa
                JOIN quizzes q ON q.id = qa.quiz_id
                JOIN active_students ast ON ast.user_id = qa.student_id
                WHERE q.class_id = @ClassId
                  AND qa.status = 'SUBMITTED'
                  AND qa.decision = 'VALID'
                  AND qa.attempt_mode = 'GRADED'
                  AND (@QuizId::uuid IS NULL OR q.id = @QuizId)
            )
            SELECT
                (SELECT COUNT(*) FROM active_students) AS total_students,
                COUNT(DISTINCT student_id) AS submitted_students,
                COUNT(score) AS graded_attempts,
                COUNT(*) FILTER (WHERE needs_manual_grading) AS pending_count,
                ROUND(COALESCE(AVG(score), 0), 2) AS avg_score,
                ROUND(COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY score), 0)::numeric, 2) AS median_score,
                ROUND(COALESCE(AVG(duration_sec) FILTER (WHERE score IS NOT NULL), 0)::numeric, 1) AS avg_duration_seconds
            FROM valid_attempts;
            """,
            new { ClassId = classId, QuizId = quizId },
            cancellationToken: ct));

        var histogram = (await conn.QueryAsync(new CommandDefinition(
            """
            SELECT LEAST(5, width_bucket(qa.final_score * 10.0 / qa.max_score, 0, 10, 5)) AS bucket,
                   COUNT(*) AS count
            FROM quiz_attempts qa
            JOIN quizzes q ON q.id = qa.quiz_id
            JOIN class_members cm ON cm.class_id = q.class_id AND cm.user_id = qa.student_id AND cm.status = 'ACTIVE' AND cm.role = 'STUDENT'
            WHERE (@QuizId::uuid IS NULL OR q.id = @QuizId)
              AND q.class_id = @ClassId
              AND qa.status = 'SUBMITTED'
              AND qa.decision = 'VALID'
              AND qa.attempt_mode = 'GRADED'
              AND qa.final_score IS NOT NULL AND qa.max_score > 0 AND NOT qa.needs_manual_grading
            GROUP BY bucket
            ORDER BY bucket;
            """,
            new { ClassId = classId, QuizId = quizId },
            cancellationToken: ct))).ToList();

        long totalStudents = summary.total_students;
        long submittedStudents = summary.submitted_students;
        var submissionRate = totalStudents > 0 ? Math.Round((decimal)submittedStudents / totalStudents, 4) : 0m;

        return new
        {
            classId,
            totalStudents,
            submittedStudents,
            submissionRate,
            gradedAttempts = (long)summary.graded_attempts,
            pendingManualGrading = (long)summary.pending_count,
            avgScore = (decimal)summary.avg_score,
            medianScore = (decimal)summary.median_score,
            avgDurationSeconds = (decimal)summary.avg_duration_seconds,
            scoreDistribution = histogram
        };
    }

    public async Task<object> GetHeatmapAsync(Guid classId, CancellationToken ct)
    {
        var cache = redis.GetDatabase();
        var cacheKey = $"dashboard:heatmap:v2:{classId}";
        var cached = await cache.StringGetAsync(cacheKey);
        if (!cached.IsNullOrEmpty)
        {
            var report = JsonSerializer.Deserialize<JsonElement>(cached.ToString());
            if (report.TryGetProperty("thresholds", out _)) return report;
        }

        await using var conn = CreateConnection();
        await conn.OpenAsync(ct);

        var rows = (await conn.QueryAsync(new CommandDefinition(
            """
            WITH active AS (
                SELECT user_id FROM class_members
                WHERE class_id = @ClassId AND role = 'STUDENT' AND status = 'ACTIVE'
            )
            SELECT t.id AS topic_id, t.name AS topic_name,
                   COUNT(stm.id) AS student_count,
                   COUNT(stm.id) AS evaluated_student_count,
                   (SELECT COUNT(*) FROM active) AS total_active_students,
                   ROUND(AVG(stm.confidence_level), 4) AS avg_confidence,
                   ROUND(AVG(stm.mastery_score), 4) AS avg_mastery,
                   ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY stm.mastery_score)::numeric, 4) AS median_mastery,
                   COUNT(stm.id) FILTER (WHERE stm.mastery_score < @Gap) AS weak_student_count
            FROM topics t
            JOIN classes c ON c.subject_id = t.subject_id
            LEFT JOIN student_topic_mastery stm ON stm.topic_id = t.id AND stm.class_id = c.id
                 AND stm.confidence_level >= @MinimumConfidence AND stm.student_id IN (SELECT user_id FROM active)
            WHERE c.id = @ClassId AND t.is_active
            GROUP BY t.id, t.name
            HAVING COUNT(stm.id) > 0
                OR NOT EXISTS (SELECT 1 FROM topics ch WHERE ch.parent_id = t.id AND ch.is_active)
            ORDER BY avg_mastery ASC, t.name ASC;
            """,
            new { ClassId = classId, MasteryRules.MinimumConfidence, MasteryRules.Gap },
            cancellationToken: ct))).ToList();

        var payload = new { classId, topics = rows, thresholds = MasteryRules.Thresholds, cachedSeconds = 60 };
        await cache.StringSetAsync(cacheKey, JsonSerializer.Serialize(payload), TimeSpan.FromSeconds(60));
        return payload;
    }

    public async Task<IReadOnlyList<object>> GetAtRiskStudentsAsync(Guid classId, CancellationToken ct)
    {
        await using var conn = CreateConnection();
        await conn.OpenAsync(ct);

        var rows = await conn.QueryAsync(new CommandDefinition(
            """
            WITH active_students AS (
                SELECT u.id AS student_id, u.full_name, u.email
                FROM class_members cm
                JOIN users u ON u.id = cm.user_id
                WHERE cm.class_id = @ClassId AND cm.role = 'STUDENT' AND cm.status = 'ACTIVE'
            ),
            gap_counts AS (
                SELECT student_id,
                       COUNT(*) FILTER (WHERE mastery_score < @Gap AND confidence_level >= @MinimumConfidence) AS gap_count
                FROM student_topic_mastery
                WHERE class_id = @ClassId
                GROUP BY student_id
            ),
            recent_scores AS (
                SELECT qa.student_id, qa.final_score * 10.0 / qa.max_score AS final_score,
                       ROW_NUMBER() OVER (PARTITION BY qa.student_id ORDER BY qa.submitted_at DESC) AS rn
                FROM quiz_attempts qa
                JOIN quizzes q ON q.id = qa.quiz_id
                WHERE q.class_id = @ClassId
                  AND qa.status = 'SUBMITTED'
                  AND qa.decision = 'VALID'
                  AND qa.attempt_mode = 'GRADED'
                  AND qa.final_score IS NOT NULL AND qa.max_score > 0 AND NOT qa.needs_manual_grading
            ),
            trend_check AS (
                SELECT student_id,
                       MAX(CASE WHEN rn = 1 THEN final_score END) AS s1,
                       MAX(CASE WHEN rn = 2 THEN final_score END) AS s2,
                       MAX(CASE WHEN rn = 3 THEN final_score END) AS s3
                FROM recent_scores
                WHERE rn <= 3
                GROUP BY student_id
            )
            SELECT ast.student_id, ast.full_name, ast.email,
                   COALESCE(gc.gap_count, 0) AS gap_count,
                   (tc.s1 IS NOT NULL AND tc.s2 IS NOT NULL AND tc.s3 IS NOT NULL AND tc.s1 < tc.s2 AND tc.s2 < tc.s3) AS negative_trend
            FROM active_students ast
            LEFT JOIN gap_counts gc ON gc.student_id = ast.student_id
            LEFT JOIN trend_check tc ON tc.student_id = ast.student_id
            WHERE COALESCE(gc.gap_count, 0) >= 2
               OR (tc.s1 IS NOT NULL AND tc.s2 IS NOT NULL AND tc.s3 IS NOT NULL AND tc.s1 < tc.s2 AND tc.s2 < tc.s3)
            ORDER BY gap_count DESC, ast.full_name ASC;
            """,
            new { ClassId = classId, MasteryRules.Gap, MasteryRules.MinimumConfidence },
            cancellationToken: ct));

        return rows.ToList();
    }

    public async Task<IReadOnlyList<object>> GetQuizViolationsAsync(Guid quizId, CancellationToken ct)
    {
        await using var conn = CreateConnection();
        await conn.OpenAsync(ct);

        var rows = await conn.QueryAsync(new CommandDefinition(
            """
            SELECT qa.id AS attempt_id, qa.student_id, u.full_name, u.email,
                   qa.final_score, qa.max_score, qa.violation_score, qa.flagged, qa.decision, qa.status, qa.submitted_at,
                   COUNT(evl.id) FILTER (WHERE evl.dismissed = false) AS active_event_count
            FROM quiz_attempts qa
            JOIN users u ON u.id = qa.student_id
            LEFT JOIN exam_violation_logs evl ON evl.attempt_id = qa.id
            WHERE qa.quiz_id = @QuizId
              AND qa.attempt_mode = 'GRADED'
              AND (qa.violation_score > 0 OR qa.flagged = true OR EXISTS (
                  SELECT 1 FROM exam_violation_logs review
                  WHERE review.attempt_id = qa.id AND NOT review.dismissed
                    AND ((review.violation_type = 'RESIZE_ANOMALY' AND (qa.supervision_snapshot->>'trackResizeAnomaly')::boolean)
                      OR (review.violation_type = 'DEVTOOLS_SUSPECTED' AND (qa.supervision_snapshot->>'detectDevTools')::boolean))))
            GROUP BY qa.id, qa.student_id, u.full_name, u.email, qa.violation_score, qa.flagged, qa.decision, qa.status, qa.submitted_at
            ORDER BY qa.violation_score DESC;
            """,
            new { QuizId = quizId },
            cancellationToken: ct));

        return rows.ToList();
    }

    public async Task<IReadOnlyList<object>> GetAttemptViolationsAsync(Guid attemptId, CancellationToken ct)
    {
        await using var conn = CreateConnection();
        await conn.OpenAsync(ct);

        var rows = await conn.QueryAsync(new CommandDefinition(
            """
            SELECT id, attempt_id, student_id, event_uid, violation_type, weight, severity, occurred_at, details, dismissed, review_status, reviewed_by, reviewed_at
            FROM exam_violation_logs
            WHERE attempt_id = @AttemptId
            ORDER BY occurred_at ASC;
            """,
            new { AttemptId = attemptId },
            cancellationToken: ct));

        return rows.ToList();
    }

    public async Task<object> DismissViolationLogAsync(long logId, Guid teacherId, CancellationToken ct)
    {
        await using var conn = CreateConnection();
        await conn.OpenAsync(ct);

        await using var tx = await conn.BeginTransactionAsync(ct);

        var attemptId = await conn.ExecuteScalarAsync<Guid?>(new CommandDefinition(
            """
            UPDATE exam_violation_logs
            SET dismissed = true,
                review_status = 'DISMISSED',
                reviewed_by = @TeacherId,
                reviewed_at = now()
            WHERE id = @LogId
            RETURNING attempt_id;
            """,
            new { LogId = logId, TeacherId = teacherId },
            transaction: tx,
            cancellationToken: ct)) ?? throw new NotFoundException("Violation log not found.");

        var updatedAttempt = await conn.QueryFirstAsync(new CommandDefinition(
            """
            UPDATE quiz_attempts qa
            SET violation_score = COALESCE((
                    SELECT SUM(weight) FROM exam_violation_logs WHERE attempt_id = @AttemptId AND dismissed = false
                ), 0),
                flagged = CASE
                    WHEN COALESCE((SELECT SUM(weight) FROM exam_violation_logs WHERE attempt_id = @AttemptId AND dismissed = false), 0)
                         < COALESCE((qa.supervision_snapshot->>'maxViolations')::int,
                                     (SELECT max_violations FROM quizzes WHERE id = qa.quiz_id))
                    THEN false
                    ELSE qa.flagged
                END,
                updated_at = now()
            WHERE qa.id = @AttemptId
            RETURNING qa.id AS attempt_id, qa.violation_score, qa.flagged,
                      (SELECT class_id FROM quizzes WHERE id = qa.quiz_id) AS class_id;
            """,
            new { AttemptId = attemptId },
            transaction: tx,
            cancellationToken: ct));

        await tx.CommitAsync(ct);

        await auditLogger.LogAsync(
            teacherId,
            "VIOLATION_DISMISSED",
            "EXAM_VIOLATION_LOG",
            logId.ToString(),
            metadata: new { classId = (Guid)updatedAttempt.class_id, attemptId, newViolationScore = (int)updatedAttempt.violation_score },
            ct: ct);

        return new
        {
            logId,
            dismissed = true,
            attemptId = (Guid)updatedAttempt.attempt_id,
            violationScore = (int)updatedAttempt.violation_score,
            flagged = (bool)updatedAttempt.flagged
        };
    }

    public async Task<object> SetAttemptDecisionAsync(
        Guid attemptId,
        Guid teacherId,
        string rawDecision,
        string? reason,
        CancellationToken ct)
    {
        if (reason != null && string.IsNullOrWhiteSpace(reason)) throw new BadRequestException("Vui lòng nhập lý do.");
        var decision = rawDecision.Trim().ToUpperInvariant();
        if (decision is not ("VALID" or "VOID"))
            throw new BadRequestException("decision must be VALID or VOID.");

        await using var conn = CreateConnection();
        await conn.OpenAsync(ct);

        var info = await conn.QueryFirstOrDefaultAsync(new CommandDefinition(
            """
            WITH previous AS (
                SELECT id, decision FROM quiz_attempts WHERE id = @AttemptId FOR UPDATE
            )
            UPDATE quiz_attempts qa
            SET decision = @Decision,
                updated_at = now()
            FROM quizzes q, previous p
            WHERE qa.id = p.id AND q.id = qa.quiz_id
            RETURNING qa.id, qa.student_id, q.class_id, p.decision AS old_decision;
            """,
            new { AttemptId = attemptId, Decision = decision },
            cancellationToken: ct)) ?? throw new NotFoundException("Attempt not found.");

        Guid studentId = info.student_id;
        Guid classId = info.class_id;

        await auditLogger.LogAsync(
            teacherId,
            $"ATTEMPT_DECISION_{decision}",
            "QUIZ_ATTEMPT",
            attemptId.ToString(),
            metadata: new { classId, studentId, decision, reason = reason?.Trim() },
            ct: ct);

        if (decision != (string)info.old_decision)
        {
            await aiDispatcher.RecalculateAfterVoidAsync(attemptId, studentId, classId, ct);
        }

        await redis.GetDatabase().KeyDeleteAsync($"dashboard:heatmap:{classId}");

        return new { attemptId, decision, classId, studentId };
    }
}
