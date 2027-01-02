using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.Exam.Infrastructure;
using Modules.LearningPath.Domain;
using Modules.LearningPath.Infrastructure;
using Shared.Kernel.Contracts;
using StackExchange.Redis;

namespace Api.IntegrationTests;

public sealed partial class Step4ExamCoreTests
{
    [Fact]
    public async Task Dashboard_UsesConfidentActiveStudents_AndOnlyFinalScoresOnTenPointScale()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"dash_t{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"dash_s{tag}@gmail.com");
        var (other, otherId, _, _) = await factory.CreateAuthenticatedClientAsync($"dash_o{tag}@gmail.com");
        var (classId, topicId, questionId, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var url = $"/api/v1/classes/{classId}";
        var cls = await Json(await teacher.GetAsync(url));
        await Json(await other.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = cls.GetProperty("joinCode") }));
        var quizId = await CreateAndPublishManualQuizAsync(teacher, classId, questionId, 20);
        using var scope = factory.Services.CreateScope();
        var lp = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
        lp.AddRange(
            new StudentTopicMastery { ClassId = classId, TopicId = topicId, StudentId = studentId, ConfidenceLevel = .30m, MasteryScore = .8m },
            new StudentTopicMastery { ClassId = classId, TopicId = topicId, StudentId = otherId, ConfidenceLevel = .29m, MasteryScore = .1m },
            new LearningPathEntity { ClassId = classId, StudentId = studentId, Title = "Draft", Status = "DRAFT",
                MasterySnapshot = JsonSerializer.Serialize(new Dictionary<Guid, decimal> { [topicId] = .74m }) });
        await lp.SaveChangesAsync();
        var draft = (await Json(await teacher.GetAsync(url + "/learning-paths")))[0];
        Assert.True(draft.GetProperty("isStale").GetBoolean());
        Assert.Equal(.06m, draft.GetProperty("masteryDrift").GetDecimal());
        var heatmap = await Json(await teacher.GetAsync(url + "/dashboard/heatmap"));
        var topic = heatmap.GetProperty("topics").EnumerateArray().Single(t => t.GetProperty("topic_id").GetGuid() == topicId);
        Assert.Equal(2, topic.GetProperty("total_active_students").GetInt32());
        Assert.Equal(1, topic.GetProperty("evaluated_student_count").GetInt32());
        Assert.Equal(.8m, topic.GetProperty("avg_mastery").GetDecimal());
        Assert.Equal(.3m, topic.GetProperty("avg_confidence").GetDecimal());
        Assert.Equal(0, topic.GetProperty("weak_student_count").GetInt32());

        var db = scope.ServiceProvider.GetRequiredService<ExamDbContext>();
        foreach (var client in new[] { student, other })
        {
            var start = await Json(await client.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null));
            var id = start.GetProperty("attemptId").GetGuid();
            await Json(await client.PostAsync($"/api/v1/attempts/{id}/submit", null));
            var attempt = await db.QuizAttempts.SingleAsync(x => x.Id == id);
            attempt.FinalScore = client == student ? 16 : 2;
            attempt.NeedsManualGrading = client == other;
        }
        await db.SaveChangesAsync();
        var overview = await Json(await teacher.GetAsync(url + "/dashboard/overview?quizId=" + quizId));
        Assert.Equal(8m, overview.GetProperty("avgScore").GetDecimal());
        Assert.Equal(8m, overview.GetProperty("medianScore").GetDecimal());
        Assert.Equal(1, overview.GetProperty("pendingManualGrading").GetInt32());
        Assert.Equal(5, overview.GetProperty("scoreDistribution")[0].GetProperty("bucket").GetInt32());
        Assert.Equal(1, overview.GetProperty("scoreDistribution").GetArrayLength());
        var empty = await Json(await teacher.GetAsync(url + "/dashboard/overview?quizId=" + Guid.NewGuid()));
        Assert.Equal(0, empty.GetProperty("submittedStudents").GetInt32());
    }

    [Fact]
    public async Task SchedulePrioritizesLiveAttempt_AndArchivedClassBlocksAnalyticsWrites()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"arch_t{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"arch_s{tag}@gmail.com");
        var (classId, _, questionId, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var quizId = await CreateAndPublishManualQuizAsync(teacher, classId, questionId, 10);
        var startUrl = $"/api/v1/quizzes/{quizId}/attempts";
        var first = (await Json(await student.PostAsync(startUrl, null))).GetProperty("attemptId").GetGuid();
        await Json(await student.PostAsync($"/api/v1/attempts/{first}/submit", null));
        var id = (await Json(await student.PostAsync(startUrl, null))).GetProperty("attemptId").GetGuid();
        var schedule = await Json(await student.GetAsync($"/api/v1/student/schedule?classId={classId}"));
        var ev = schedule.GetProperty("events").EnumerateArray().Single(e => e.GetProperty("eventType").GetString() == "QUIZ_WINDOW");
        Assert.Equal("IN_PROGRESS", ev.GetProperty("status").GetString());
        Assert.Equal($"/attempts/{id}", ev.GetProperty("actionUrl").GetString());
        var attemptUrl = $"/api/v1/attempts/{id}";
        await Json(await student.PostAsJsonAsync(attemptUrl + "/events", new
        {
            events = new[] { new { eventUid = tag, violationType = "DEVTOOLS_SUSPECTED" } }
        }));
        var logId = (await Json(await teacher.GetAsync(attemptUrl + "/violations")))[0].GetProperty("id").GetInt64();
        await Json(await teacher.PatchAsJsonAsync($"/api/v1/classes/{classId}", new { status = "ARCHIVED", rowVersion = 1 }));
        Assert.Equal(HttpStatusCode.Conflict, (await teacher.PatchAsync($"/api/v1/violations/{logId}/dismiss", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await teacher.PatchAsJsonAsync(attemptUrl + "/decision", new { decision = "VOID", reason = tag })).StatusCode);
    }

    [Fact]
    public async Task RegradeAndRestoredAttempt_EachScheduleRecalculation()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"grade_t{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"grade_s{tag}@gmail.com");
        var (classId, topicId, _, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var question = await Json(await teacher.PostAsJsonAsync("/api/v1/questions", new {
            subjectId = SubjectConfiguration.MathSubjectId, classId, type = "SHORT", content = "Giải thích", difficulty = 1,
            gradingRubric = new { criteria = "Giải thích đúng" }, topics = new[] { new { topicId, weight = 1 } }
        }));
        var quizId = await CreateAndPublishManualQuizAsync(teacher, classId, question.GetProperty("id").GetGuid(), 10);
        var start = await Json(await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null));
        var id = start.GetProperty("attemptId").GetGuid();
        var url = $"/api/v1/attempts/{id}";
        var snapshotId = start.GetProperty("questions")[0].GetProperty("id").GetGuid();
        await Json(await student.PostAsJsonAsync(url + "/submit", new {
            sessionToken = start.GetProperty("sessionToken"),
            finalAnswers = new[] { new { snapshotId, textAnswer = "Kết quả", clientSeq = 1 } }
        }));
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ExamDbContext>();
        var lp = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
        var answer = await db.AttemptAnswers.AsNoTracking().SingleAsync(a => a.AttemptId == id);
        var gradeUrl = url + $"/answers/{answer.Id}/grade";
        Task<int> CountJobs() => lp.AiAnalysisJobs.CountAsync(j => j.StudentId == studentId && j.ClassId == classId && j.Status == "PENDING");
        await Json(await teacher.PatchAsJsonAsync(gradeUrl, new { awardedPoints = 5 }));
        var before = await CountJobs();
        await Json(await teacher.PatchAsJsonAsync(gradeUrl, new { awardedPoints = 7 }));
        Assert.Equal(before + 1, await CountJobs());
        await Json(await teacher.PatchAsJsonAsync(url + "/decision", new { decision = "VOID", reason = tag }));
        var afterVoid = await CountJobs();
        await Json(await teacher.PatchAsJsonAsync(url + "/decision", new { decision = "VALID" }));
        Assert.Equal(afterVoid + 1, await CountJobs());
        await Json(await teacher.PatchAsJsonAsync(url + "/decision", new { decision = "VALID" }));
        Assert.Equal(afterVoid + 1, await CountJobs());
    }

    private sealed class RecordingAiHandler : HttpMessageHandler
    {
        public int Calls { get; private set; }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));
        }
    }

    [Fact]
    public async Task AdminConfig_AppliesToNewClassAndDispatch_AuditShowsActor()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var email = $"admin{tag}@gmail.com";
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync(email, "ADMIN");
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ai_t{tag}@gmail.com", "TEACHER");
        var cache = factory.Services.GetRequiredService<IConnectionMultiplexer>().GetDatabase();
        const string key = "ai:system_config";
        var original = await cache.StringGetAsync(key);
        var handler = new RecordingAiHandler();
        using var host = factory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureAppConfiguration((_, cfg) => cfg.AddInMemoryCollection(
                new Dictionary<string, string?> { ["AiService:BaseUrl"] = "http://test.invalid" }));
            builder.ConfigureServices(services => services.AddHttpClient("AiService").ConfigurePrimaryHttpMessageHandler(() => handler));
        });
        using var scope = host.Services.CreateScope();
        var dispatcher = scope.ServiceProvider.GetRequiredService<IAiAnalysisDispatcher>();
        Task<HttpResponseMessage> Save(bool enabled) => admin.PatchAsJsonAsync("/api/v1/admin/ai-config", new {
            enabled, model = "test", defaultDailyQuota = 73, temperature = .2, ai_auto_approve = true,
            mastery_gap_threshold = .41, mastery_strong_threshold = .87
        });
        try
        {
            var saved = await Json(await Save(false));
            Assert.NotNull(saved.GetProperty("updatedAt").GetString());
            var cls = await Json(await teacher.PostAsJsonAsync("/api/v1/classes", new {
                subjectId = SubjectConfiguration.MathSubjectId, name = tag, requireApproval = true
            }));
            var settings = JsonSerializer.Deserialize<JsonElement>(cls.GetProperty("settings").GetString()!);
            Assert.Equal(73, settings.GetProperty("ai_daily_quota").GetInt32());
            Assert.True(settings.GetProperty("ai_auto_approve").GetBoolean());
            Assert.Equal(.41m, settings.GetProperty("mastery_gap_threshold").GetDecimal());
            Assert.Equal(.87m, settings.GetProperty("mastery_strong_threshold").GetDecimal());
            await dispatcher.DispatchJobToAiServiceAsync(Guid.NewGuid());
            Assert.Equal(0, handler.Calls);
            await Json(await Save(true));
            await dispatcher.DispatchJobToAiServiceAsync(Guid.NewGuid());
            Assert.Equal(1, handler.Calls);
            var logs = await Json(await admin.GetAsync("/api/v1/admin/audit-logs?action=AI_CONFIG_UPDATED"));
            Assert.Equal(email, logs[0].GetProperty("actorEmail").GetString());
            Assert.Equal(email.Split('@')[0], logs[0].GetProperty("actorName").GetString());
        }
        finally
        {
            if (original.IsNull) await cache.KeyDeleteAsync(key);
            else await cache.StringSetAsync(key, original);
        }
    }

    [Fact]
    public async Task QuestionEditor_RoundTripsOptionsAndRejectsWhitespace()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"edit_t{tag}@gmail.com", "TEACHER");
        var (otherTeacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"edit_t2{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"edit_s{tag}@gmail.com");
        var (_, topicId, id, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        (await otherTeacher.PostAsJsonAsync("/api/v1/classes", new { subjectId = SubjectConfiguration.MathSubjectId, name = $"Other {tag}" })).EnsureSuccessStatusCode();
        var url = $"/api/v1/questions/{id}";
        var detail = await Json(await teacher.GetAsync(url));
        Assert.True(detail.TryGetProperty("subjectId", out _));
        Assert.True(detail.GetProperty("options")[0].GetProperty("isCorrect").GetBoolean());
        Assert.Equal(1m, detail.GetProperty("topics")[0].GetProperty("weight").GetDecimal());
        Assert.Equal(HttpStatusCode.Forbidden, (await student.GetAsync(url)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await otherTeacher.GetAsync(url)).StatusCode);
        Task<HttpResponseMessage> Edit(string content) => teacher.PatchAsJsonAsync(url, new {
            type = "SINGLE", content = "2+2", explanation = "Cộng", difficulty = 1,
            rowVersion = detail.GetProperty("rowVersion"),
            topics = new[] { new { topicId, weight = 1m } },
            options = new[] {
                new { label = "A", content, isCorrect = true, position = 1 },
                new { label = "B", content = "5", isCorrect = false, position = 2 }
            }
        });
        Assert.Equal(HttpStatusCode.BadRequest, (await Edit("   ")).StatusCode);
        await Json(await Edit("4"));
        var updated = await Json(await teacher.GetAsync(url));
        Assert.Equal("Cộng", updated.GetProperty("explanation").GetString());
        Assert.Equal(2, updated.GetProperty("options").GetArrayLength());
    }
}
