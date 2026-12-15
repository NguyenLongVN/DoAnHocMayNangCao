using Dapper;
using Microsoft.EntityFrameworkCore;
using Modules.LearningPath.Infrastructure;
using Npgsql;
using Shared.Kernel.Contracts;

namespace Modules.LearningPath.Application;

public sealed class OutboxSweeperJob(
    LearningPathDbContext db,
    IAiAnalysisDispatcher dispatcher)
{
    private const int MaxRetries = 3;

    public async Task SweepAsync()
    {
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync();

        // 1a. Mark stuck RUNNING > 5 minutes as FAILED if max retries have already been exhausted
        await conn.ExecuteAsync(
            """
            UPDATE ai_analysis_jobs
            SET status = 'FAILED',
                error_message = COALESCE(NULLIF(error_message, ''), '[WORKER_TIMEOUT_EXHAUSTED] Job stuck in RUNNING after max retries.'),
                locked_at = NULL,
                completed_at = COALESCE(completed_at, now()),
                updated_at = now()
            WHERE status = 'RUNNING'
              AND updated_at < now() - interval '5 minutes'
              AND retry_count >= @MaxRetries;
            """,
            new { MaxRetries });

        // 1b. Rescue crashed worker jobs stuck in RUNNING > 5 minutes back to PENDING (without incrementing retry_count)
        await conn.ExecuteAsync(
            """
            UPDATE ai_analysis_jobs
            SET status = 'PENDING', locked_at = NULL, updated_at = now()
            WHERE status = 'RUNNING'
              AND updated_at < now() - interval '5 minutes'
              AND retry_count < @MaxRetries;
            """,
            new { MaxRetries });

        // 2a. Fail-safe: mark any PENDING row whose retry_count exceeded MaxRetries as FAILED
        await conn.ExecuteAsync(
            """
            UPDATE ai_analysis_jobs
            SET status = 'FAILED',
                error_message = COALESCE(NULLIF(error_message, ''), '[RETRY_EXHAUSTED] Pending job exceeded maximum retry limit.'),
                locked_at = NULL,
                completed_at = COALESCE(completed_at, now()),
                updated_at = now()
            WHERE status = 'PENDING'
              AND retry_count > @MaxRetries;
            """,
            new { MaxRetries });

        // 2b. Re-dispatch PENDING jobs older than 2 minutes within retry limit (terminal FAILED jobs are never selected)
        var pendingIds = (await conn.QueryAsync<Guid>(
            """
            SELECT id
            FROM ai_analysis_jobs
            WHERE status = 'PENDING'
              AND updated_at < now() - interval '2 minutes'
              AND retry_count <= @MaxRetries
            ORDER BY updated_at ASC
            LIMIT 50;
            """,
            new { MaxRetries })).ToList();

        foreach (var id in pendingIds)
        {
            await dispatcher.DispatchJobToAiServiceAsync(id);
        }
    }
}
