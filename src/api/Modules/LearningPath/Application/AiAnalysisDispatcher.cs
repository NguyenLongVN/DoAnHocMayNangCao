using System.Net.Http.Json;
using Dapper;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Modules.LearningPath.Domain;
using Modules.LearningPath.Infrastructure;
using Npgsql;
using Shared.Kernel.Contracts;

namespace Modules.LearningPath.Application;

internal sealed class AiAnalysisDispatcher(
    LearningPathDbContext db,
    AiSystemConfig aiConfig,
    IHttpClientFactory httpClientFactory,
    IConfiguration configuration,
    ILogger<AiAnalysisDispatcher> logger) : IAiAnalysisDispatcher
{
    public async Task<Guid> EnqueueJobAsync(
        Guid studentId,
        Guid classId,
        Guid? attemptId,
        Guid? submissionId,
        string initialStatus,
        CancellationToken ct = default)
    {
        var job = new AiAnalysisJob
        {
            StudentId = studentId,
            ClassId = classId,
            AttemptId = attemptId,
            SubmissionId = submissionId,
            JobType = "PATH_RECOMMENDATION",
            Status = initialStatus,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        db.AiAnalysisJobs.Add(job);
        await db.SaveChangesAsync(ct);
        return job.Id;
    }

    public async Task DispatchJobToAiServiceAsync(Guid jobId, CancellationToken ct = default)
    {
        if (!(await aiConfig.ReadAsync()).Enabled)
        {
            logger.LogInformation("AI disabled by admin. Job {JobId} deferred until AI is enabled.", jobId);
            return;
        }
        var baseUrl = configuration["AiService:BaseUrl"];
        if (string.IsNullOrWhiteSpace(baseUrl))
            return;

        var token = configuration["AiService:InternalToken"] ?? "dev_internal_ai_key";
        try
        {
            var client = httpClientFactory.CreateClient("AiService");
            using var req = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl.TrimEnd('/')}/internal/jobs/analyze");
            req.Headers.Add("X-Service-Token", token);
            req.Content = JsonContent.Create(new { job_id = jobId });
            using var resp = await client.SendAsync(req, ct);
            if (!resp.IsSuccessStatusCode)
            {
                logger.LogWarning(
                    "AI service returned HTTP {StatusCode} for JobId={JobId}; job remains PENDING for sweeper.",
                    (int)resp.StatusCode,
                    jobId);
            }
        }
        catch (Exception ex)
        {
            // Outbox sweeper will pick up any PENDING job > 2 minutes
            logger.LogWarning(ex, "Deferred AI job dispatch for JobId={JobId}; sweeper will retry.", jobId);
        }
    }

    public async Task RecalculateAfterVoidAsync(Guid attemptId, Guid studentId, Guid classId, CancellationToken ct = default)
    {
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        await conn.ExecuteAsync(new CommandDefinition(
            """
            UPDATE ai_analysis_jobs
            SET status = 'CANCELLED', updated_at = now()
            WHERE attempt_id = @AttemptId
              AND status IN ('WAITING_MANUAL_GRADING', 'PENDING');
            """,
            new { AttemptId = attemptId },
            cancellationToken: ct));

        var jobId = await EnqueueJobAsync(studentId, classId, null, null, "PENDING", ct);
        await DispatchJobToAiServiceAsync(jobId, ct);
    }
}
