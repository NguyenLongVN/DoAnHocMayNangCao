using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.LearningPath.Domain;
using Modules.LearningPath.Infrastructure;
using Shared.Kernel.Contracts;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class Step6DashboardViolationsAndSseTests(TestWebAppFactory factory)
{
    [Fact]
    public async Task DashboardOverviewHeatmapAtRisk_And_ViolationDismissAndVoidDecision()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"d_t_{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"d_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Dashboard Class {tag}"
        });
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;
        await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });

        // Create 2 topics & 1 question
        var t1Res = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"DashT1-{tag}",
            slug = $"dash-t1-{tag}"
        });
        var t1 = (await t1Res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var t2Res = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"DashT2-{tag}",
            slug = $"dash-t2-{tag}"
        });
        var t2 = (await t2Res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "SINGLE",
            content = "Q?",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "Yes", isCorrect = true, position = 1 },
                new { label = "B", content = "No", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId = t1, weight = 1.00m } }
        });
        var qId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var quizRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = "Dash Quiz",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 20,
            maxViolations = 2,
            autoSubmitOnLimit = false
        });
        var quizId = (await quizRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        var attemptId = (await startRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("attemptId").GetGuid();

        // Trigger violation flag (DEVTOOLS_SUSPECTED weight=2 >= maxViolations=2)
        await student.PostAsJsonAsync($"/api/v1/attempts/{attemptId}/events", new
        {
            events = new[] { new { eventUid = "d-ev-1", violationType = "DEVTOOLS_SUSPECTED" } }
        });
        await student.PostAsync($"/api/v1/attempts/{attemptId}/submit", null);

        // Seed 2 GAP masteries for at-risk detection
        using (var scope = factory.Services.CreateScope())
        {
            var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
            lpDb.StudentTopicMasteries.AddRange(
                new StudentTopicMastery { StudentId = studentId, ClassId = classId, TopicId = t1, MasteryScore = 0.25m, ConfidenceLevel = 0.60m, TotalAttempts = 5 },
                new StudentTopicMastery { StudentId = studentId, ClassId = classId, TopicId = t2, MasteryScore = 0.30m, ConfidenceLevel = 0.60m, TotalAttempts = 5 }
            );
            await lpDb.SaveChangesAsync();
        }

        var overviewRes = await teacher.GetAsync($"/api/v1/classes/{classId}/dashboard/overview");
        overviewRes.EnsureSuccessStatusCode();
        var overview = await overviewRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, overview.GetProperty("submittedStudents").GetInt64());

        var heatmapRes = await teacher.GetAsync($"/api/v1/classes/{classId}/dashboard/heatmap");
        heatmapRes.EnsureSuccessStatusCode();

        var atRiskRes = await teacher.GetAsync($"/api/v1/classes/{classId}/dashboard/at-risk-students");
        atRiskRes.EnsureSuccessStatusCode();
        var atRisk = await atRiskRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, atRisk.GetArrayLength());

        // Dismiss violation log -> recalculates violation_score = 0, flagged = false
        var vLogsRes = await teacher.GetAsync($"/api/v1/attempts/{attemptId}/violations");
        vLogsRes.EnsureSuccessStatusCode();
        var vLogs = await vLogsRes.Content.ReadFromJsonAsync<JsonElement>();
        var logId = vLogs[0].GetProperty("id").GetInt64();

        var dismissRes = await teacher.PatchAsync($"/api/v1/violations/{logId}/dismiss", null);
        dismissRes.EnsureSuccessStatusCode();
        var dismissed = await dismissRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(0, dismissed.GetProperty("violationScore").GetInt32());
        Assert.False(dismissed.GetProperty("flagged").GetBoolean());

        // Decision VOID -> cancels pending AI job for attempt and queues recalculation job
        var voidRes = await teacher.PatchAsJsonAsync($"/api/v1/attempts/{attemptId}/decision", new { decision = "VOID" });
        voidRes.EnsureSuccessStatusCode();

        using (var scope = factory.Services.CreateScope())
        {
            var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
            var attemptJob = await lpDb.AiAnalysisJobs.FirstAsync(j => j.AttemptId == attemptId);
            Assert.Equal("CANCELLED", attemptJob.Status);

            var recalcJobCount = await lpDb.AiAnalysisJobs.CountAsync(j => j.StudentId == studentId && j.AttemptId == null && j.Status == "PENDING");
            Assert.True(recalcJobCount >= 1);
        }
    }

    [Fact]
    public async Task Notifications_SseStream_And_MarkRead()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"sse_s_{tag}@gmail.com");

        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        using var req = new HttpRequestMessage(HttpMethod.Get, "/api/v1/notifications/stream");
        using var streamRes = await student.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cts.Token);
        streamRes.EnsureSuccessStatusCode();
        Assert.Equal("text/event-stream", streamRes.Content.Headers.ContentType?.MediaType);

        await using var stream = await streamRes.Content.ReadAsStreamAsync(cts.Token);
        using var reader = new StreamReader(stream);

        // Read initial CONNECTED heartbeat
        var line1 = await reader.ReadLineAsync(cts.Token);
        var line2 = await reader.ReadLineAsync(cts.Token);
        Assert.Contains("CONNECTED", (line1 ?? "") + (line2 ?? ""));

        // Push notification via INotificationSender -> should arrive on SSE stream & in GET /notifications
        using (var scope = factory.Services.CreateScope())
        {
            var sender = scope.ServiceProvider.GetRequiredService<INotificationSender>();
            await sender.SendAsync(studentId, "TEST_SSE", "Xin chào SSE", "Nội dung thông báo", ct: cts.Token);
        }

        string? pushedData = null;
        for (var i = 0; i < 6; i++)
        {
            var l = await reader.ReadLineAsync(cts.Token);
            if (l is not null && l.Contains("TEST_SSE"))
            {
                pushedData = l;
                break;
            }
        }
        Assert.NotNull(pushedData);

        var listRes = await student.GetAsync("/api/v1/notifications");
        listRes.EnsureSuccessStatusCode();
        var list = await listRes.Content.ReadFromJsonAsync<JsonElement>();
        var notifId = list[0].GetProperty("id").GetGuid();

        var readRes = await student.PatchAsync($"/api/v1/notifications/{notifId}/read", null);
        readRes.EnsureSuccessStatusCode();
        var readJson = await readRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(readJson.GetProperty("isRead").GetBoolean());
    }
}
