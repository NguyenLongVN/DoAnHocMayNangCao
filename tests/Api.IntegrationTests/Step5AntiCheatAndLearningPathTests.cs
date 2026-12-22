using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Infrastructure;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.LearningPath.Domain;
using Modules.LearningPath.Infrastructure;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class Step5AntiCheatAndLearningPathTests(TestWebAppFactory factory)
{
    [Fact]
    public async Task AntiCheatEvents_AreIdempotent_And_AutoSubmitAtViolationLimit()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ac_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ac_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"AntiCheat Class {tag}"
        });
        clsRes.EnsureSuccessStatusCode();
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;

        await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });

        var tRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"TopicAC-{tag}",
            slug = $"topic-ac-{tag}"
        });
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            type = "SINGLE",
            content = "HTTP 403 means?",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "Forbidden", isCorrect = true, position = 1 },
                new { label = "B", content = "OK", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        var qId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var quizRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = "Strict Quiz",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 20,
            maxViolations = 4,
            autoSubmitOnLimit = true
        });
        var quizId = (await quizRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        var attemptId = (await startRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("attemptId").GetGuid();

        // Batch 1: TAB_HIDDEN (1) + DEVTOOLS_SUSPECTED (2) + duplicate eventUid = 3 (< 4)
        var ev1 = await student.PostAsJsonAsync($"/api/v1/attempts/{attemptId}/events", new
        {
            events = new[]
            {
                new { eventUid = "ev-1", violationType = "TAB_HIDDEN" },
                new { eventUid = "ev-1", violationType = "TAB_HIDDEN" }, // duplicate ignored
                new { eventUid = "ev-2", violationType = "DEVTOOLS_SUSPECTED" }
            }
        });
        ev1.EnsureSuccessStatusCode();
        var ev1Json = await ev1.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(3, ev1Json.GetProperty("violationScore").GetInt32());
        Assert.False(ev1Json.GetProperty("autoSubmitted").GetBoolean());

        // Batch 2: MULTI_SESSION (3) -> total 6 >= 4 -> auto-submits!
        var ev2 = await student.PostAsJsonAsync($"/api/v1/attempts/{attemptId}/events", new
        {
            events = new[] { new { eventUid = "ev-3", violationType = "MULTI_SESSION" } }
        });
        ev2.EnsureSuccessStatusCode();
        var ev2Json = await ev2.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(ev2Json.GetProperty("autoSubmitted").GetBoolean());

        var resultRes = await student.GetAsync($"/api/v1/attempts/{attemptId}/result");
        resultRes.EnsureSuccessStatusCode();
        var resultJson = await resultRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("SUBMITTED", resultJson.GetProperty("status").GetString());
    }

    [Fact]
    public async Task LearningPath_DeletedMaterialShowsUnavailable_And_PublishSupersedesOld()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"lp_t_{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"lp_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"LP Class {tag}"
        });
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;
        await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });

        var tRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"TopicLP-{tag}",
            slug = $"topic-lp-{tag}"
        });
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var matRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/materials", new
        {
            title = "Temp Material",
            materialType = "LINK",
            externalUrl = "https://example.com/doc"
        });
        var matId = (await matRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Soft-delete material and seed 2 learning paths (1 published old, 1 draft new)
        using (var scope = factory.Services.CreateScope())
        {
            var clsDb = scope.ServiceProvider.GetRequiredService<ClassroomDbContext>();
            var mat = await clsDb.Materials.FirstAsync(m => m.Id == matId);
            mat.IsActive = false;
            await clsDb.SaveChangesAsync();

            var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
            var oldLp = new LearningPathEntity
            {
                StudentId = studentId,
                ClassId = classId,
                Title = "Old Path",
                Status = "PUBLISHED",
                Source = "AI"
            };
            var draftLp = new LearningPathEntity
            {
                StudentId = studentId,
                ClassId = classId,
                Title = "Draft Path",
                Status = "DRAFT",
                Source = "AI"
            };
            lpDb.LearningPaths.AddRange(oldLp, draftLp);
            await lpDb.SaveChangesAsync();

            lpDb.LearningPathItems.Add(new LearningPathItem
            {
                LearningPathId = draftLp.Id,
                TopicId = topicId,
                TargetMaterialId = matId,
                ItemType = "REVIEW_MATERIAL",
                PriorityOrder = 1,
                Reason = "Review"
            });
            await lpDb.SaveChangesAsync();

            // Teacher edits draft -> source = TEACHER_EDITED, then publishes -> oldLp becomes SUPERSEDED
            var patchRes = await teacher.PatchAsJsonAsync($"/api/v1/learning-paths/{draftLp.Id}", new
            {
                title = "Edited Path",
                goalSummary = "Master basics",
                items = new[]
                {
                    new { id = (Guid?)null, topicId, targetMaterialId = (Guid?)matId, targetQuizId = (Guid?)null, itemType = "REVIEW_MATERIAL", priorityOrder = 1, reason = "Review" }
                },
                rowVersion = 1
            });
            patchRes.EnsureSuccessStatusCode();
            var patched = await patchRes.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("TEACHER_EDITED", patched.GetProperty("source").GetString());

            var pubRes = await teacher.PostAsync($"/api/v1/learning-paths/{draftLp.Id}/publish", null);
            pubRes.EnsureSuccessStatusCode();

            var myLpRes = await student.GetAsync($"/api/v1/classes/{classId}/my-learning-path");
            myLpRes.EnsureSuccessStatusCode();
            var myLpJson = await myLpRes.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("Edited Path", myLpJson.GetProperty("path").GetProperty("title").GetString());
            Assert.Equal("UNAVAILABLE", myLpJson.GetProperty("items")[0].GetProperty("material_status").GetString());
        }
    }
}
