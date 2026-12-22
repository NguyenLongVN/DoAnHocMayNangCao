using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.LearningPath.Application;
using Modules.LearningPath.Domain;
using Modules.LearningPath.Infrastructure;
using Shared.Kernel.Contracts;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class F03ReliabilityTests(TestWebAppFactory factory)
{
    private async Task<(Guid StudentId, Guid ClassId)> CreateStudentAndClassAsync(string prefix)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"{prefix}_t_{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"{prefix}_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"{prefix} Class {tag}"
        });
        clsRes.EnsureSuccessStatusCode();
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;

        var joinRes = await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });
        joinRes.EnsureSuccessStatusCode();

        return (studentId, classId);
    }

    [Fact]
    public async Task F03_08_TransactionRollback_LeavesNoAiJobOrOrphanRecord()
    {
        var (studentId, classId) = await CreateStudentAndClassAsync("f03_08");

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
        var dispatcher = scope.ServiceProvider.GetRequiredService<IAiAnalysisDispatcher>();

        Guid rolledBackJobId;
        await using (var tx = await db.Database.BeginTransactionAsync())
        {
            rolledBackJobId = await dispatcher.EnqueueJobAsync(
                studentId,
                classId,
                null,
                null,
                "PENDING",
                CancellationToken.None);

            await tx.RollbackAsync();
        }

        db.ChangeTracker.Clear();
        var exists = await db.AiAnalysisJobs.AsNoTracking().AnyAsync(j => j.Id == rolledBackJobId);
        Assert.False(exists);
    }

    [Fact]
    public async Task F03_07_10_13_OutboxSweeper_HandlesPendingRescue_StuckRunning_AndMaxRetries_Concurrently()
    {
        var (studentId, classId) = await CreateStudentAndClassAsync("f03_13");

        Guid pendingOldId;
        Guid runningRecoverableId;
        Guid runningExhaustedId;

        using (var seedScope = factory.Services.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
            var now = DateTimeOffset.UtcNow;

            var pendingOld = new AiAnalysisJob
            {
                StudentId = studentId,
                ClassId = classId,
                JobType = "PATH_RECOMMENDATION",
                Status = "PENDING",
                RetryCount = 0,
                CreatedAt = now.AddMinutes(-5),
                UpdatedAt = now.AddMinutes(-3)
            };
            var runningRecoverable = new AiAnalysisJob
            {
                StudentId = studentId,
                ClassId = classId,
                JobType = "PATH_RECOMMENDATION",
                Status = "RUNNING",
                RetryCount = 1,
                LockedAt = now.AddMinutes(-6),
                CreatedAt = now.AddMinutes(-7),
                UpdatedAt = now.AddMinutes(-6)
            };
            var runningExhausted = new AiAnalysisJob
            {
                StudentId = studentId,
                ClassId = classId,
                JobType = "PATH_RECOMMENDATION",
                Status = "RUNNING",
                RetryCount = 3,
                LockedAt = now.AddMinutes(-6),
                CreatedAt = now.AddMinutes(-8),
                UpdatedAt = now.AddMinutes(-6)
            };

            db.AiAnalysisJobs.AddRange(pendingOld, runningRecoverable, runningExhausted);
            await db.SaveChangesAsync();

            pendingOldId = pendingOld.Id;
            runningRecoverableId = runningRecoverable.Id;
            runningExhaustedId = runningExhausted.Id;

            await db.Database.ExecuteSqlRawAsync(
                "UPDATE ai_analysis_jobs SET updated_at = now() - interval '3 minutes' WHERE id = {0}",
                pendingOldId);
            await db.Database.ExecuteSqlRawAsync(
                "UPDATE ai_analysis_jobs SET updated_at = now() - interval '6 minutes' WHERE id IN ({0}, {1})",
                runningRecoverableId,
                runningExhaustedId);
        }

        // F03-07: Run two sweeper invocations concurrently (simulating Hangfire + Outbox overlap)
        var t1 = Task.Run(async () =>
        {
            using var s = factory.Services.CreateScope();
            var sweeper = s.ServiceProvider.GetRequiredService<OutboxSweeperJob>();
            await sweeper.SweepAsync();
        });
        var t2 = Task.Run(async () =>
        {
            using var s = factory.Services.CreateScope();
            var sweeper = s.ServiceProvider.GetRequiredService<OutboxSweeperJob>();
            await sweeper.SweepAsync();
        });
        await Task.WhenAll(t1, t2);

        using var verifyScope = factory.Services.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
        var pendingAfter = await verifyDb.AiAnalysisJobs.AsNoTracking().SingleAsync(j => j.Id == pendingOldId);
        var recoverableAfter = await verifyDb.AiAnalysisJobs.AsNoTracking().SingleAsync(j => j.Id == runningRecoverableId);
        var exhaustedAfter = await verifyDb.AiAnalysisJobs.AsNoTracking().SingleAsync(j => j.Id == runningExhaustedId);

        // Stuck RUNNING with retry_count=1 -> rescued to PENDING with locked_at cleared
        Assert.Equal("PENDING", recoverableAfter.Status);
        Assert.Null(recoverableAfter.LockedAt);

        // Stuck RUNNING with retry_count=3 -> FAILED (no infinite retry)
        Assert.Equal("FAILED", exhaustedAfter.Status);
        Assert.NotNull(exhaustedAfter.ErrorMessage);
        Assert.Contains("WORKER_TIMEOUT_EXHAUSTED", exhaustedAfter.ErrorMessage);

        // PENDING > 2m remains valid PENDING (since AiService BaseUrl is empty in TestWebAppFactory)
        Assert.Equal("PENDING", pendingAfter.Status);
    }

    [Fact]
    public async Task F03_03_CancelledRequestToken_DoesNotCancelBackgroundDispatchWithNone()
    {
        var (studentId, classId) = await CreateStudentAndClassAsync("f03_03");

        using var scope = factory.Services.CreateScope();
        var dispatcher = scope.ServiceProvider.GetRequiredService<IAiAnalysisDispatcher>();
        var jobId = await dispatcher.EnqueueJobAsync(
            studentId,
            classId,
            null,
            null,
            "PENDING",
            CancellationToken.None);

        using var requestCts = new CancellationTokenSource();
        requestCts.Cancel();

        // Dispatch uses CancellationToken.None (as Hangfire does after tx.CommitAsync)
        var ex = await Record.ExceptionAsync(() =>
            dispatcher.DispatchJobToAiServiceAsync(jobId, CancellationToken.None));
        Assert.Null(ex);
    }
}
