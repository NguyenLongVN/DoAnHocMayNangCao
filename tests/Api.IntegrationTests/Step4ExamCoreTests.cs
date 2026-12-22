using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.LearningPath.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class Step4ExamCoreTests(TestWebAppFactory factory)
{
    [Fact]
    public async Task StartAndStateResponses_ContainZeroAnswerKeyFields()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ex_t1_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ex_s1_{tag}@gmail.com");

        var (classId, _, qSingleId, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var quizId = await CreateAndPublishManualQuizAsync(teacher, classId, qSingleId, 10m);

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        startRes.EnsureSuccessStatusCode();
        var startRaw = await startRes.Content.ReadAsStringAsync();

        AssertNoSecretKeys(startRaw);

        var attemptId = JsonDocument.Parse(startRaw).RootElement.GetProperty("attemptId").GetGuid();
        var stateRes = await student.GetAsync($"/api/v1/attempts/{attemptId}/state");
        stateRes.EnsureSuccessStatusCode();
        var stateRaw = await stateRes.Content.ReadAsStringAsync();

        AssertNoSecretKeys(stateRaw);
    }

    [Fact]
    public async Task EditingQuestionAfterAttempt_DoesNotAlterPastAttemptScore()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ex_t2_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ex_s2_{tag}@gmail.com");

        var (classId, topicId, qSingleId, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var quizId = await CreateAndPublishManualQuizAsync(teacher, classId, qSingleId, 10m);

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        startRes.EnsureSuccessStatusCode();
        var startJson = await startRes.Content.ReadFromJsonAsync<JsonElement>();
        var attemptId = startJson.GetProperty("attemptId").GetGuid();
        var sessionToken = startJson.GetProperty("sessionToken").GetString()!;
        var snap = startJson.GetProperty("questions")[0];
        var snapId = snap.GetProperty("id").GetGuid();
        var correctOptionId = snap.GetProperty("optionsSnapshot").EnumerateArray()
            .First(o => o.GetProperty("content").GetString() == "4")
            .GetProperty("id").GetGuid();

        var saveReq = new HttpRequestMessage(HttpMethod.Patch, $"/api/v1/attempts/{attemptId}/answers");
        saveReq.Headers.Add("X-Exam-Session", sessionToken);
        saveReq.Content = JsonContent.Create(new
        {
            answers = new[]
            {
                new { snapshotId = snapId, selectedOptionIds = new[] { correctOptionId }, textAnswer = (string?)null, clientSeq = 1 }
            }
        });
        var saveRes = await student.SendAsync(saveReq);
        saveRes.EnsureSuccessStatusCode();

        var submitRes = await student.PostAsync($"/api/v1/attempts/{attemptId}/submit", null);
        submitRes.EnsureSuccessStatusCode();
        var submitJson = await submitRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(10m, submitJson.GetProperty("finalScore").GetDecimal());

        // Teacher updates question in QuestionBank (flips correct option)
        var patchQ = await teacher.PatchAsJsonAsync($"/api/v1/questions/{qSingleId}", new
        {
            type = "SINGLE",
            content = "Updated stem",
            explanation = "Updated",
            difficulty = 2,
            options = new[]
            {
                new { label = "A", content = "Wrong now", isCorrect = false, position = 1 },
                new { label = "B", content = "Right now", isCorrect = true, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } },
            rowVersion = 1
        });
        patchQ.EnsureSuccessStatusCode();
        var updatedQ = await patchQ.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(2, updatedQ.GetProperty("version").GetInt32());

        // Past attempt score remains 10.00!
        var recheckSubmit = await student.PostAsync($"/api/v1/attempts/{attemptId}/submit", null);
        var recheckJson = await recheckSubmit.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(10m, recheckJson.GetProperty("finalScore").GetDecimal());
    }

    [Fact]
    public async Task ConcurrentDoubleSubmit_IsIdempotent_And_CreatesOnlyOneAiJob()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ex_t3_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ex_s3_{tag}@gmail.com");

        var (classId, _, qSingleId, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var quizId = await CreateAndPublishManualQuizAsync(teacher, classId, qSingleId, 10m);

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        startRes.EnsureSuccessStatusCode();
        var attemptId = (await startRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("attemptId").GetGuid();

        var t1 = student.PostAsync($"/api/v1/attempts/{attemptId}/submit", null);
        var t2 = student.PostAsync($"/api/v1/attempts/{attemptId}/submit", null);
        var results = await Task.WhenAll(t1, t2);

        Assert.All(results, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));

        using var scope = factory.Services.CreateScope();
        var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
        var jobCount = await lpDb.AiAnalysisJobs.CountAsync(j => j.AttemptId == attemptId);
        Assert.Equal(1, jobCount);
    }

    private static void AssertNoSecretKeys(string rawJson)
    {
        Assert.DoesNotContain("is_correct", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("isCorrect", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("correct_option_ids", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("correctOptionIds", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("accepted_answers", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("acceptedAnswers", rawJson, StringComparison.OrdinalIgnoreCase);
    }

    private static async Task<(Guid ClassId, Guid TopicId, Guid QuestionId, Guid CorrectOptionId)> SetupClassAndQuestionsAsync(
        HttpClient teacher,
        HttpClient student,
        string tag)
    {
        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Exam Class {tag}"
        });
        clsRes.EnsureSuccessStatusCode();
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;

        var joinRes = await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });
        joinRes.EnsureSuccessStatusCode();

        var tRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"ExamTopic-{tag}",
            slug = $"exam-topic-{tag}",
            sortOrder = 1
        });
        tRes.EnsureSuccessStatusCode();
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            type = "SINGLE",
            content = "2 + 2 = ?",
            explanation = "Basic arithmetic",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "4", isCorrect = true, position = 1 },
                new { label = "B", content = "5", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        qRes.EnsureSuccessStatusCode();
        var questionId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Get option ID via preview later or DB? Wait: let's preview quiz after creating it to get exact option ID!
        return (classId, topicId, questionId, Guid.Empty);
    }

    private static async Task<Guid> CreateAndPublishManualQuizAsync(HttpClient teacher, Guid classId, Guid questionId, decimal maxScore)
    {
        var quizRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = "Quiz 1",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId, position = 1, maxPoints = maxScore } },
            maxScore,
            durationMinutes = 30,
            maxAttempts = 2
        });
        quizRes.EnsureSuccessStatusCode();
        var quizId = (await quizRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var pubRes = await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);
        pubRes.EnsureSuccessStatusCode();
        return quizId;
    }
}
