using Dapper;
using Microsoft.EntityFrameworkCore;
using Modules.Exam.Infrastructure;
using Npgsql;
using Shared.Kernel.Contracts;

namespace Modules.Exam.Application;

public sealed class ExamSweeperJobs(
    ExamDbContext db,
    IExamSubmissionContract submissionContract)
{
    public async Task AutoSubmitAttemptAsync(Guid attemptId)
    {
        var attempt = await db.QuizAttempts.AsNoTracking().FirstOrDefaultAsync(a => a.Id == attemptId);
        if (attempt is null || attempt.Status != "IN_PROGRESS")
            return;

        var quiz = await db.Quizzes.AsNoTracking().SingleAsync(q => q.Id == attempt.QuizId);
        if (DateTimeOffset.UtcNow < ExamService.GetEffectiveDeadline(attempt, quiz)) return;

        await submissionContract.SubmitAttemptInternalAsync(attemptId, "TIMEOUT");
        await FlagIfOwnerLockedAsync(attemptId, attempt.StudentId);
    }

    public async Task SweepOverdueAttemptsAsync()
    {
        var cutoff = DateTimeOffset.UtcNow.AddSeconds(-5);
        var overdue = await db.QuizAttempts.AsNoTracking()
            .Where(a => a.Status == "IN_PROGRESS" && a.DeadlineAt <= cutoff
                && (!a.ReopenedUntil.HasValue || a.ReopenedUntil <= cutoff))
            .Select(a => new { a.Id, a.StudentId })
            .Take(100)
            .ToListAsync();

        foreach (var item in overdue)
        {
            await AutoSubmitAttemptAsync(item.Id);
        }

        // Section 5.2: record HEARTBEAT_LOST (weight = 0) if active attempt silent > 60s
        await RecordLostHeartbeatsAsync();

        // Auto-close PUBLISHED quizzes whose close_at deadline has passed
        await SweepExpiredQuizzesAsync();
    }

    public async Task SweepExpiredQuizzesAsync()
    {
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync();

        var closedStrictQuizIds = (await conn.QueryAsync<Guid?>(
            """
            UPDATE quizzes
            SET status = 'CLOSED', updated_at = now()
            WHERE status = 'PUBLISHED'
              AND close_at IS NOT NULL
              AND close_at <= now()
            RETURNING CASE WHEN strict_close THEN id ELSE NULL END;
            """)).Where(id => id.HasValue && id.Value != Guid.Empty).Select(id => id!.Value).ToList();

        if (closedStrictQuizIds.Count > 0)
        {
            var attemptsToClose = await db.QuizAttempts.AsNoTracking()
                .Where(a => a.AttemptMode == "GRADED" && a.Status == "IN_PROGRESS" && closedStrictQuizIds.Contains(a.QuizId))
                .Select(a => new { a.Id, a.StudentId })
                .ToListAsync();

            foreach (var item in attemptsToClose)
            {
                await AutoSubmitAttemptAsync(item.Id);
            }
        }
    }

    public async Task RecordLostHeartbeatsAsync()
    {
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync();

        var minuteBucket = DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 60;
        await conn.ExecuteAsync(
            """
            INSERT INTO exam_violation_logs
                (attempt_id, student_id, event_uid, violation_type, weight, severity, occurred_at, details, dismissed, review_status)
            SELECT
                qa.id,
                qa.student_id,
                'hb-' || @Bucket::text,
                'HEARTBEAT_LOST',
                0,
                'LOW',
                now(),
                '{"reason":"client_silent_over_60s"}'::jsonb,
                false,
                'ACTIVE'
            FROM quiz_attempts qa
            WHERE qa.status = 'IN_PROGRESS'
              AND qa.attempt_mode = 'GRADED'
              AND qa.deadline_at > now()
              AND COALESCE(qa.last_heartbeat_at, qa.started_at) < now() - interval '60 seconds'
            ON CONFLICT (attempt_id, event_uid) DO NOTHING;
            """,
            new { Bucket = minuteBucket });
    }

    private async Task FlagIfOwnerLockedAsync(Guid attemptId, Guid studentId)
    {
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync();

        await conn.ExecuteAsync(
            """
            UPDATE quiz_attempts qa
            SET flagged = true, updated_at = now()
            FROM users u
            WHERE qa.id = @AttemptId
              AND u.id = @StudentId
              AND u.status = 'LOCKED';
            """,
            new { AttemptId = attemptId, StudentId = studentId });
    }
}
