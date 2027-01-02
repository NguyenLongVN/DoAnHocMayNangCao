using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Hangfire;
using Hangfire.Common;
using Hangfire.States;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.IdentityModel.Tokens;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.LearningPath.Application;
using Modules.LearningPath.Infrastructure;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class ExamAndF03EdgeCasesTests(TestWebAppFactory factory)
{
    private sealed class FailingEnqueueBackgroundJobClient : IBackgroundJobClient
    {
        public string Create(Job job, IState state) =>
            throw new InvalidOperationException("Simulated Hangfire enqueue failure after DB commit");

        public bool ChangeState(string jobId, IState state, string expectedState) => false;
    }

    [Fact]
    public async Task F03_13_RealHangfireEnqueueFailure_LeavesCommittedPendingJob_RescuedByOutboxSweeper()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"f0313_t_{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"f0313_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"F0313 Class {tag}"
        });
        clsRes.EnsureSuccessStatusCode();
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;
        (await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode })).EnsureSuccessStatusCode();

        var tRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"F0313Top-{tag}",
            slug = $"f0313-top-{tag}"
        });
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId,
            type = "SINGLE",
            content = $"F0313 Q {tag}",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "Yes", isCorrect = true, position = 1 },
                new { label = "B", content = "No", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        var qId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qzRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"F0313 Quiz {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            maxViolations = 5,
            autoSubmitOnLimit = true
        });
        var quizId = (await qzRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        (await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null)).EnsureSuccessStatusCode();

        // Start attempt via standard client
        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        startRes.EnsureSuccessStatusCode();
        var startJson = await startRes.Content.ReadFromJsonAsync<JsonElement>();
        var attemptId = startJson.GetProperty("attemptId").GetGuid();
        var sessionToken = startJson.GetProperty("sessionToken").GetString()!;

        // Submit using a factory whose IBackgroundJobClient throws on Enqueue after DB commit!
        using var failingFactory = factory.WithWebHostBuilder(b =>
        {
            b.ConfigureTestServices(services =>
            {
                services.RemoveAll<IBackgroundJobClient>();
                services.AddSingleton<IBackgroundJobClient>(new FailingEnqueueBackgroundJobClient());
            });
        });

        var failingStudentClient = failingFactory.CreateClient();
        // Copy auth header by logging in via dev-login on failingFactory
        var loginRes = await failingStudentClient.PostAsJsonAsync("/api/v1/auth/dev-login", new
        {
            email = $"f0313_s_{tag}@gmail.com",
            sysRole = "STUDENT"
        });
        var tok = (await loginRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("accessToken").GetString()!;
        failingStudentClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tok);

        var subReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/attempts/{attemptId}/submit");
        subReq.Headers.Add("X-Exam-Session", sessionToken);

        // Even if Hangfire throws post-commit (or returns 500 if unhandled), DB commit MUST persist attempt + PENDING job!
        try
        {
            await failingStudentClient.SendAsync(subReq);
        }
        catch
        {
            // Expected if exception propagates after commit
        }

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
        var job = await db.AiAnalysisJobs.AsNoTracking().SingleOrDefaultAsync(j => j.AttemptId == attemptId);
        Assert.NotNull(job);
        Assert.Equal("PENDING", job!.Status);

        // Age > 2 minutes and run OutboxSweeperJob -> rescues PENDING job without duplicating
        await db.Database.ExecuteSqlRawAsync(
            "UPDATE ai_analysis_jobs SET updated_at = now() - interval '3 minutes' WHERE id = {0}",
            job.Id);

        var sweeper = scope.ServiceProvider.GetRequiredService<OutboxSweeperJob>();
        await sweeper.SweepAsync();

        var jobCount = await db.AiAnalysisJobs.AsNoTracking().CountAsync(j => j.AttemptId == attemptId && j.StudentId == studentId);
        Assert.Equal(1, jobCount);
    }

    [Fact]
    public async Task Exam_ExpiredJwt_Returns401Unauthorized_DuringAttempt()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (_, userId, _, _) = await factory.CreateAuthenticatedClientAsync($"exp_jwt_{tag}@gmail.com");

        // Mint a real JWT with exp in the past using TestWebAppFactory's exact Jwt settings
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes("CHANGE_ME_DEV_ONLY_SUPER_SECRET_KEY_AT_LEAST_32_CHARS"));
        var creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);
        var expiredToken = new JwtSecurityToken(
            issuer: "AiClassroom",
            audience: "AiClassroom.Clients",
            claims: [new Claim(JwtRegisteredClaimNames.Sub, userId.ToString()), new Claim("role", "STUDENT")],
            notBefore: DateTime.UtcNow.AddMinutes(-10),
            expires: DateTime.UtcNow.AddMinutes(-2),
            signingCredentials: creds);
        var jwtString = new JwtSecurityTokenHandler().WriteToken(expiredToken);

        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", jwtString);

        var res = await client.PatchAsJsonAsync($"/api/v1/attempts/{Guid.NewGuid()}/answers", new
        {
            answers = Array.Empty<object>()
        });
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
    }

    [Fact]
    public async Task Exam_ConcurrentAutosaveAndSubmit_ProducesSingleSubmittedAttemptAndSingleAiJob()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"conc_as_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"conc_as_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"ConcAS Class {tag}"
        });
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;
        await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });

        var tRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"ConcASTop-{tag}",
            slug = $"conc-as-top-{tag}"
        });
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId,
            type = "SINGLE",
            content = $"ConcAS Q {tag}",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "Right", isCorrect = true, position = 1 },
                new { label = "B", content = "Wrong", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        var qId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qzRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"ConcAS Quiz {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            maxViolations = 5,
            autoSubmitOnLimit = true
        });
        var quizId = (await qzRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        var startJson = await startRes.Content.ReadFromJsonAsync<JsonElement>();
        var attemptId = startJson.GetProperty("attemptId").GetGuid();
        var sessionToken = startJson.GetProperty("sessionToken").GetString()!;
        var snap = startJson.GetProperty("questions")[0];
        var snapId = snap.GetProperty("id").GetGuid();
        var rightOptId = snap.GetProperty("optionsSnapshot").EnumerateArray()
            .First(o => o.GetProperty("content").GetString() == "Right")
            .GetProperty("id").GetGuid();

        var saveReq = new HttpRequestMessage(HttpMethod.Patch, $"/api/v1/attempts/{attemptId}/answers");
        saveReq.Headers.Add("X-Exam-Session", sessionToken);
        saveReq.Content = JsonContent.Create(new
        {
            answers = new[] { new { snapshotId = snapId, selectedOptionIds = new[] { rightOptId }, textAnswer = (string?)null, clientSeq = 1 } }
        });

        var submitReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/attempts/{attemptId}/submit");
        submitReq.Headers.Add("X-Exam-Session", sessionToken);

        var tSave = student.SendAsync(saveReq);
        var tSubmit = student.SendAsync(submitReq);
        var responses = await Task.WhenAll(tSave, tSubmit);

        // Neither may return 500; submit succeeds (200)
        Assert.DoesNotContain(responses, r => (int)r.StatusCode >= 500);
        Assert.Equal(HttpStatusCode.OK, responses[1].StatusCode);

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
        var jobsCount = await db.AiAnalysisJobs.AsNoTracking().CountAsync(j => j.AttemptId == attemptId);
        Assert.Equal(1, jobsCount);
    }

    [Fact]
    public async Task Exam_MultiTabSessionConflict_RejectsStaleSessionTokenWith409()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"mt_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"mt_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"MT Class {tag}"
        });
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;
        await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });

        var tRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"MTTop-{tag}",
            slug = $"mt-top-{tag}"
        });
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId,
            type = "SINGLE",
            content = $"MT Q {tag}",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "Yes", isCorrect = true, position = 1 },
                new { label = "B", content = "No", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        var qId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qzRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"MT Quiz {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            maxViolations = 5,
            autoSubmitOnLimit = true
        });
        var quizId = (await qzRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);

        // Tab 1 starts attempt -> gets sessionToken1
        var tab1Res = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        tab1Res.EnsureSuccessStatusCode();
        var tab1Json = await tab1Res.Content.ReadFromJsonAsync<JsonElement>();
        var attemptId = tab1Json.GetProperty("attemptId").GetGuid();
        var sessionToken1 = tab1Json.GetProperty("sessionToken").GetString()!;

        // Tab 2 resumes/takes over attempt -> issues new sessionToken2
        var tab2Res = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        tab2Res.EnsureSuccessStatusCode();
        var tab2Json = await tab2Res.Content.ReadFromJsonAsync<JsonElement>();
        var sessionToken2 = tab2Json.GetProperty("sessionToken").GetString()!;
        Assert.NotEqual(sessionToken1, sessionToken2);

        // Tab 1 heartbeat with stale sessionToken1 -> 409 Conflict (EXAM_SESSION_CONFLICT)
        var hbReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/attempts/{attemptId}/heartbeat");
        hbReq.Headers.Add("X-Exam-Session", sessionToken1);
        var hbRes = await student.SendAsync(hbReq);
        Assert.Equal(HttpStatusCode.Conflict, hbRes.StatusCode);
    }

    [Fact]
    public async Task ExamSweeper_AutoClosesPublishedQuizPastCloseAt_AndSubmitsStrictCloseAttempts()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"close_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"close_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Close Class {tag}"
        });
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;
        await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });

        var tRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"CloseTop-{tag}",
            slug = $"close-top-{tag}"
        });
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId,
            type = "SINGLE",
            content = $"Close Q {tag}",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "Yes", isCorrect = true, position = 1 },
                new { label = "B", content = "No", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        var qId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qzRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"Close Quiz {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            maxViolations = 5,
            autoSubmitOnLimit = true,
            strictClose = true
        });
        var quizId = (await qzRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        var attemptId = (await startRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("attemptId").GetGuid();

        using var scope = factory.Services.CreateScope();
        var examDb = scope.ServiceProvider.GetRequiredService<Modules.Exam.Infrastructure.ExamDbContext>();
        await examDb.Database.ExecuteSqlRawAsync(
            "UPDATE quizzes SET close_at = now() - interval '1 minute' WHERE id = {0}",
            quizId);

        var sweeper = scope.ServiceProvider.GetRequiredService<Modules.Exam.Application.ExamSweeperJobs>();
        await sweeper.SweepOverdueAttemptsAsync();

        var updatedQuiz = await examDb.Quizzes.AsNoTracking().SingleAsync(q => q.Id == quizId);
        var updatedAttempt = await examDb.QuizAttempts.AsNoTracking().SingleAsync(a => a.Id == attemptId);
        Assert.Equal("CLOSED", updatedQuiz.Status);
        Assert.Equal("SUBMITTED", updatedAttempt.Status);
        Assert.Equal("TIMEOUT", updatedAttempt.SubmitReason);
    }
}
