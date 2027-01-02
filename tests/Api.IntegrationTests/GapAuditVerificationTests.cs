using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.Exam.Application;
using Modules.Exam.Infrastructure;
using Modules.LearningPath.Domain;
using Modules.LearningPath.Infrastructure;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class GapAuditVerificationTests(TestWebAppFactory factory)
{
    [Fact]
    public async Task SecurityHeaders_CspAndNosniff_ArePresent()
    {
        var client = factory.CreateClient();
        var res = await client.GetAsync("/health");
        Assert.True(res.Headers.Contains("Content-Security-Policy"));
        Assert.Equal("nosniff", res.Headers.GetValues("X-Content-Type-Options").First());
        Assert.Equal("DENY", res.Headers.GetValues("X-Frame-Options").First());
    }

    [Fact]
    public async Task GoogleCallbackRateLimit_Exceeding10PerMinutePerIp_Returns429()
    {
        var client = factory.CreateClient();
        var ip = $"198.51.100.{Random.Shared.Next(2, 250)}";

        for (var i = 0; i < 10; i++)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/auth/google/callback");
            req.Headers.Add("X-Forwarded-For", ip);
            req.Content = JsonContent.Create(new
            {
                code = "c",
                state = "invalid-state",
                codeVerifier = "v",
                redirectUri = "http://localhost"
            });
            var r = await client.SendAsync(req);
            Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
        }

        using var req11 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/auth/google/callback");
        req11.Headers.Add("X-Forwarded-For", ip);
        req11.Content = JsonContent.Create(new
        {
            code = "c",
            state = "invalid-state",
            codeVerifier = "v",
            redirectUri = "http://localhost"
        });
        var r11 = await client.SendAsync(req11);
        Assert.Equal(HttpStatusCode.TooManyRequests, r11.StatusCode);
    }

    [Fact]
    public async Task LockingActiveUser_ImmediatelyRejectsExistingJwtWith403()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ga_adm_{tag}@gmail.com", "ADMIN");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"ga_stu_{tag}@gmail.com");

        // Works before lock
        var beforeRes = await student.GetAsync("/api/v1/users/me");
        Assert.Equal(HttpStatusCode.OK, beforeRes.StatusCode);

        // Admin locks user
        var lockRes = await admin.PatchAsJsonAsync($"/api/v1/admin/users/{studentId}/status", new { status = "LOCKED" });
        lockRes.EnsureSuccessStatusCode();

        // Existing JWT is IMMEDIATELY rejected with 403 ACCOUNT_LOCKED
        var afterRes = await student.GetAsync("/api/v1/users/me");
        Assert.Equal(HttpStatusCode.Forbidden, afterRes.StatusCode);
    }

    [Fact]
    public async Task UploadExtensionAndVideoUrlWhitelists_Enforced()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ga_mat_{tag}@gmail.com", "TEACHER");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Whitelist Class {tag}"
        });
        var classId = (await clsRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // .exe rejected
        var exeRes = await teacher.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId,
            purpose = "MATERIAL",
            fileName = "malware.exe",
            contentType = "application/octet-stream",
            fileSizeBytes = 1024
        });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, exeRes.StatusCode);

        // Non-YouTube/Vimeo video rejected
        var badVideo = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/materials", new
        {
            title = "Bad video",
            materialType = "VIDEO",
            externalUrl = "https://evil.example.com/video.mp4"
        });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, badVideo.StatusCode);

        // YouTube accepted
        var goodVideo = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/materials", new
        {
            title = "Good video",
            materialType = "VIDEO",
            externalUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
        });
        Assert.Equal(HttpStatusCode.Created, goodVideo.StatusCode);
    }

    [Fact]
    public async Task BlurGracePeriod_ReopenAttempt_HeartbeatLost_And_AdaptivePracticeFallback()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ga_ex_t_{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"ga_ex_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Gap Exam {tag}"
        });
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;
        await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });

        var t1Res = await teacher.PostAsJsonAsync($"/api/v1/subjects/{SubjectConfiguration.MathSubjectId}/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"GapT1-{tag}",
            slug = $"gap-t1-{tag}"
        });
        var t1 = (await t1Res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var tEmptyRes = await teacher.PostAsJsonAsync($"/api/v1/subjects/{SubjectConfiguration.MathSubjectId}/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"GapTEmpty-{tag}",
            slug = $"gap-t-empty-{tag}"
        });
        var tEmpty = (await tEmptyRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "SINGLE",
            content = "3 + 3 = ?",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "6", isCorrect = true, position = 1 },
                new { label = "B", content = "7", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId = t1, weight = 1.00m } }
        });
        var qId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var quizRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = "Grace & Reopen Quiz",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 30,
            trackFocusLoss = true,
            maxViolations = 1,
            autoSubmitOnLimit = true
        });
        var quizId = (await quizRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        var attemptId = (await startRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("attemptId").GetGuid();

        // 1. WINDOW_BLUR < 3s (1200ms) -> weight 0, NOT auto-submitted!
        var blurShort = await student.PostAsJsonAsync($"/api/v1/attempts/{attemptId}/events", new
        {
            events = new[] { new { eventUid = "b-short", violationType = "WINDOW_BLUR", details = new { duration_ms = 1200 } } }
        });
        var blurShortJson = await blurShort.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(0, blurShortJson.GetProperty("violationScore").GetInt32());
        Assert.False(blurShortJson.GetProperty("autoSubmitted").GetBoolean());

        // 2. WINDOW_BLUR >= 3s (5000ms) -> weight 1 >= maxViolations(1) -> auto-submitted
        var blurLong = await student.PostAsJsonAsync($"/api/v1/attempts/{attemptId}/events", new
        {
            events = new[] { new { eventUid = "b-long", violationType = "WINDOW_BLUR", details = new { duration_ms = 5000 } } }
        });
        var blurLongJson = await blurLong.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(blurLongJson.GetProperty("autoSubmitted").GetBoolean());

        // 3. Teacher reopens attempt (UC-06 flow 7a)
        var reopenRes = await teacher.PostAsJsonAsync($"/api/v1/attempts/{attemptId}/reopen", new
        {
            extraMinutes = 15,
            reason = "False positive OS notification"
        });
        reopenRes.EnsureSuccessStatusCode();
        var reopenJson = await reopenRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("IN_PROGRESS", reopenJson.GetProperty("status").GetString());

        // 4. Simulate silent > 60s -> RecordLostHeartbeatsAsync logs HEARTBEAT_LOST (weight 0)
        using (var scope = factory.Services.CreateScope())
        {
            var examDb = scope.ServiceProvider.GetRequiredService<ExamDbContext>();
            var att = await examDb.QuizAttempts.FirstAsync(a => a.Id == attemptId);
            att.LastHeartbeatAt = DateTimeOffset.UtcNow.AddMinutes(-2);
            await examDb.SaveChangesAsync();

            var sweeper = scope.ServiceProvider.GetRequiredService<ExamSweeperJobs>();
            await sweeper.RecordLostHeartbeatsAsync();

            var hasHbLost = await examDb.ExamViolationLogs
                .AnyAsync(l => l.AttemptId == attemptId && l.ViolationType == "HEARTBEAT_LOST" && l.Weight == 0);
            Assert.True(hasHbLost);
        }

        // 5. Adaptive PRACTICE: topic with questions succeeds, empty topic returns practiceAvailable=false (UC-05 E3)
        Guid itemWithQId;
        Guid itemEmptyId;
        using (var scope = factory.Services.CreateScope())
        {
            var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
            var lp = new LearningPathEntity
            {
                StudentId = studentId,
                ClassId = classId,
                Title = "Adaptive Path",
                Status = "PUBLISHED",
                Source = "AI"
            };
            lpDb.LearningPaths.Add(lp);
            await lpDb.SaveChangesAsync();

            var i1 = new LearningPathItem
            {
                LearningPathId = lp.Id,
                TopicId = t1,
                TargetQuizId = quizId,
                ItemType = "PRACTICE_QUIZ",
                PriorityOrder = 1
            };
            var i2 = new LearningPathItem
            {
                LearningPathId = lp.Id,
                TopicId = tEmpty,
                ItemType = "PRACTICE_QUIZ",
                PriorityOrder = 2
            };
            lpDb.LearningPathItems.AddRange(i1, i2);
            await lpDb.SaveChangesAsync();
            itemWithQId = i1.Id;
            itemEmptyId = i2.Id;
        }

        var pracOk = await student.PostAsync($"/api/v1/learning-path-items/{itemWithQId}/practice", null);
        pracOk.EnsureSuccessStatusCode();
        var pracOkJson = await pracOk.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(pracOkJson.GetProperty("practiceAvailable").GetBoolean());
        Assert.Equal("PRACTICE", pracOkJson.GetProperty("attemptMode").GetString());
        Assert.True(pracOkJson.GetProperty("questions").GetArrayLength() >= 1);

        var pracEmpty = await student.PostAsync($"/api/v1/learning-path-items/{itemEmptyId}/practice", null);
        pracEmpty.EnsureSuccessStatusCode();
        var pracEmptyJson = await pracEmpty.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(pracEmptyJson.GetProperty("practiceAvailable").GetBoolean());
    }
}
