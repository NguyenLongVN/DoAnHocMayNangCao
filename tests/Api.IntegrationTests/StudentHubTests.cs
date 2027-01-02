using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Domain;
using Modules.Classroom.Infrastructure;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.LearningPath.Domain;
using Modules.LearningPath.Infrastructure;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class StudentHubTests(TestWebAppFactory factory)
{
    [Fact]
    public async Task Overview_AggregatesMultiSubjectAndMultiClass_AndNeverLeaksDraftOrOtherStudents()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"hub_t_{tag}@gmail.com", "TEACHER");
        var (studentA, studentAId, _, _) = await factory.CreateAuthenticatedClientAsync($"hub_sa_{tag}@gmail.com");
        var (studentB, studentBId, _, _) = await factory.CreateAuthenticatedClientAsync($"hub_sb_{tag}@gmail.com");

        // Class 1: CS
        var csClsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Hub CS {tag}"
        });
        csClsRes.EnsureSuccessStatusCode();
        var csCls = await csClsRes.Content.ReadFromJsonAsync<JsonElement>();
        var csClassId = csCls.GetProperty("id").GetGuid();
        var csCode = csCls.GetProperty("joinCode").GetString()!;

        // Class 2: MATH
        var mathClsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Hub Math {tag}"
        });
        mathClsRes.EnsureSuccessStatusCode();
        var mathCls = await mathClsRes.Content.ReadFromJsonAsync<JsonElement>();
        var mathClassId = mathCls.GetProperty("id").GetGuid();
        var mathCode = mathCls.GetProperty("joinCode").GetString()!;

        // Class 3: Pending class for studentA (must NOT appear)
        var pendingClsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Hub Pending {tag}",
            requireApproval = true
        });
        pendingClsRes.EnsureSuccessStatusCode();
        var pendingCode = (await pendingClsRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("joinCode").GetString()!;

        await studentA.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = csCode });
        await studentA.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = mathCode });
        await studentA.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = pendingCode });
        await studentB.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = csCode });

        // Topics in CS & MATH
        var csTopicRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"TopicCS-{tag}",
            slug = $"hub-cs-{tag}"
        });
        var csTopicId = (await csTopicRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var mathTopicRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"TopicMath-{tag}",
            slug = $"hub-math-{tag}"
        });
        var mathTopicId = (await mathTopicRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Material + Question in CS
        var matRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{csClassId}/materials", new
        {
            title = $"Mat-{tag}",
            materialType = "LINK",
            externalUrl = "https://example.com/cs",
            topicIds = new[] { csTopicId }
        });
        var matId = (await matRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = csClassId,
            type = "SINGLE",
            content = $"Q-{tag}",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "Yes", isCorrect = true, position = 1 },
                new { label = "B", content = "No", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId = csTopicId, weight = 1.00m } }
        });

        using (var scope = factory.Services.CreateScope())
        {
            var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
            lpDb.StudentTopicMasteries.AddRange(
                new StudentTopicMastery
                {
                    StudentId = studentAId,
                    ClassId = csClassId,
                    TopicId = csTopicId,
                    MasteryScore = 0.30m,
                    ConfidenceLevel = 0.70m,
                    LastAssessedAt = DateTimeOffset.UtcNow.AddDays(-1)
                },
                new StudentTopicMastery
                {
                    StudentId = studentAId,
                    ClassId = mathClassId,
                    TopicId = mathTopicId,
                    MasteryScore = 0.65m,
                    ConfidenceLevel = 0.60m,
                    LastAssessedAt = DateTimeOffset.UtcNow.AddDays(-1)
                },
                new StudentTopicMastery
                {
                    StudentId = studentAId,
                    ClassId = mathClassId,
                    TopicId = csTopicId, // low confidence -> should NOT count in gap/shaky/strong
                    MasteryScore = 0.20m,
                    ConfidenceLevel = 0.20m
                });

            // studentA CS: PUBLISHED path
            var pubCsPath = new LearningPathEntity
            {
                StudentId = studentAId,
                ClassId = csClassId,
                Title = "CS Published",
                GoalSummary = "Fix CS gap",
                Status = "PUBLISHED",
                Source = "AI",
                PublishedAt = DateTimeOffset.UtcNow
            };
            lpDb.LearningPaths.Add(pubCsPath);

            // studentA MATH: DRAFT path (MUST NEVER LEAK!)
            var draftMathPath = new LearningPathEntity
            {
                StudentId = studentAId,
                ClassId = mathClassId,
                Title = "Secret Math Draft",
                Status = "DRAFT",
                Source = "AI"
            };
            lpDb.LearningPaths.Add(draftMathPath);

            // studentB CS: PUBLISHED path (MUST NEVER LEAK to studentA!)
            var otherStudentPath = new LearningPathEntity
            {
                StudentId = studentBId,
                ClassId = csClassId,
                Title = "StudentB Path",
                Status = "PUBLISHED",
                Source = "AI",
                PublishedAt = DateTimeOffset.UtcNow
            };
            lpDb.LearningPaths.Add(otherStudentPath);

            await lpDb.SaveChangesAsync();

            lpDb.LearningPathItems.AddRange(
                new LearningPathItem
                {
                    LearningPathId = pubCsPath.Id,
                    TopicId = csTopicId,
                    TargetMaterialId = matId,
                    ItemType = "REVIEW_MATERIAL",
                    PriorityOrder = 1,
                    Reason = "Review core concept",
                    Status = "TODO"
                },
                new LearningPathItem
                {
                    LearningPathId = pubCsPath.Id,
                    TopicId = csTopicId,
                    ItemType = "PRACTICE_QUIZ",
                    PriorityOrder = 2,
                    Reason = "Practice quiz",
                    Status = "COMPLETED"
                },
                new LearningPathItem
                {
                    LearningPathId = draftMathPath.Id,
                    TopicId = mathTopicId,
                    ItemType = "REVIEW_MATERIAL",
                    PriorityOrder = 1,
                    Reason = "Draft secret",
                    Status = "TODO"
                },
                new LearningPathItem
                {
                    LearningPathId = otherStudentPath.Id,
                    TopicId = csTopicId,
                    ItemType = "REVIEW_MATERIAL",
                    PriorityOrder = 1,
                    Reason = "Other student secret",
                    Status = "TODO"
                });

            await lpDb.SaveChangesAsync();
        }

        // Security checks: Teacher cannot call student hub endpoint; anonymous gets 401
        var teacherRes = await teacher.GetAsync("/api/v1/student/learning-paths/overview");
        Assert.Equal(HttpStatusCode.Forbidden, teacherRes.StatusCode);

        var anonClient = factory.CreateClient();
        var anonRes = await anonClient.GetAsync("/api/v1/student/learning-paths/overview");
        Assert.Equal(HttpStatusCode.Unauthorized, anonRes.StatusCode);

        // StudentA overview
        var res = await studentA.GetAsync("/api/v1/student/learning-paths/overview");
        res.EnsureSuccessStatusCode();
        var body = await res.Content.ReadFromJsonAsync<JsonElement>();

        var summary = body.GetProperty("summary");
        Assert.Equal(2, summary.GetProperty("totalActiveClasses").GetInt32()); // PENDING excluded
        Assert.Equal(2, summary.GetProperty("totalSubjects").GetInt32());
        Assert.Equal(1, summary.GetProperty("totalPublishedPaths").GetInt32()); // DRAFT excluded
        Assert.Equal(2, summary.GetProperty("totalItems").GetInt32());
        Assert.Equal(1, summary.GetProperty("completedItems").GetInt32());
        Assert.Equal(50.0m, summary.GetProperty("completionRate").GetDecimal());
        Assert.Equal(1, summary.GetProperty("gapTopicsCount").GetInt32());
        Assert.Equal(1, summary.GetProperty("shakyTopicsCount").GetInt32());

        var classes = body.GetProperty("classes").EnumerateArray().ToList();
        Assert.Equal(2, classes.Count);
        var mathRow = classes.Single(c => c.GetProperty("classId").GetGuid() == mathClassId);
        Assert.Equal(JsonValueKind.Null, mathRow.GetProperty("publishedPath").ValueKind);

        var rawText = body.GetRawText();
        Assert.DoesNotContain("Secret Math Draft", rawText);
        Assert.DoesNotContain("StudentB Path", rawText);

        // Status filter TODO returns only the TODO item
        var todoRes = await studentA.GetAsync("/api/v1/student/learning-paths/overview?status=TODO");
        todoRes.EnsureSuccessStatusCode();
        var todoBody = await todoRes.Content.ReadFromJsonAsync<JsonElement>();
        var csItems = todoBody.GetProperty("classes").EnumerateArray()
            .Single(c => c.GetProperty("classId").GetGuid() == csClassId)
            .GetProperty("publishedPath").GetProperty("items").EnumerateArray().ToList();
        Assert.Single(csItems);
        Assert.Equal("TODO", csItems[0].GetProperty("status").GetString());
        Assert.True(csItems[0].GetProperty("hasPractice").GetBoolean());
    }

    [Fact]
    public async Task Schedule_ReturnsQuizAssignmentStudyPlanAndReminder_AndFiltersByClassAndSubject()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"sch_t_{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"sch_s_{tag}@gmail.com");

        var csClsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Sched CS {tag}"
        });
        var csCls = await csClsRes.Content.ReadFromJsonAsync<JsonElement>();
        var csClassId = csCls.GetProperty("id").GetGuid();
        var csCode = csCls.GetProperty("joinCode").GetString()!;

        var mathClsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Sched Math {tag}"
        });
        var mathCls = await mathClsRes.Content.ReadFromJsonAsync<JsonElement>();
        var mathClassId = mathCls.GetProperty("id").GetGuid();
        var mathCode = mathCls.GetProperty("joinCode").GetString()!;

        await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = csCode });
        await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = mathCode });

        var csTopicRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"SchedTopic-{tag}",
            slug = $"sched-cs-{tag}"
        });
        var csTopicId = (await csTopicRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = csClassId,
            type = "SINGLE",
            content = $"SchedQ-{tag}",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "1", isCorrect = true, position = 1 },
                new { label = "B", content = "2", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId = csTopicId, weight = 1.00m } }
        });
        var qId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var now = DateTimeOffset.UtcNow;
        var quizRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{csClassId}/quizzes", new
        {
            title = $"SchedQuiz-{tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            openAt = now.AddDays(-1),
            closeAt = now.AddDays(3)
        });
        var quizId = (await quizRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);

        var assignRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{mathClassId}/assignments", new
        {
            title = $"SchedAssign-{tag}",
            instructions = "Solve problems",
            maxScore = 10m,
            dueAt = now.AddDays(2),
            status = "PUBLISHED"
        });
        assignRes.EnsureSuccessStatusCode();

        using (var scope = factory.Services.CreateScope())
        {
            var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
            lpDb.StudentTopicMasteries.Add(new StudentTopicMastery
            {
                StudentId = studentId,
                ClassId = csClassId,
                TopicId = csTopicId,
                MasteryScore = 0.60m,
                ConfidenceLevel = 0.70m,
                LastAssessedAt = now.AddDays(-9) // >= 7 days & < 0.85 -> REVIEW_REMINDER
            });

            var lp = new LearningPathEntity
            {
                StudentId = studentId,
                ClassId = csClassId,
                Title = "Sched Path",
                Status = "PUBLISHED",
                Source = "AI",
                PublishedAt = now
            };
            lpDb.LearningPaths.Add(lp);
            await lpDb.SaveChangesAsync();

            lpDb.LearningPathItems.Add(new LearningPathItem
            {
                LearningPathId = lp.Id,
                TopicId = csTopicId,
                ItemType = "REVIEW_MATERIAL",
                PriorityOrder = 1,
                Status = "TODO"
            });
            await lpDb.SaveChangesAsync();
        }

        var fromStr = Uri.EscapeDataString(now.AddDays(-2).ToString("O"));
        var toStr = Uri.EscapeDataString(now.AddDays(10).ToString("O"));
        var res = await student.GetAsync($"/api/v1/student/schedule?from={fromStr}&to={toStr}");
        res.EnsureSuccessStatusCode();

        var body = await res.Content.ReadFromJsonAsync<JsonElement>();
        var events = body.GetProperty("events").EnumerateArray().ToList();
        var types = events.Select(e => e.GetProperty("eventType").GetString()).ToHashSet();

        Assert.Contains("QUIZ_WINDOW", types);
        Assert.Contains("ASSIGNMENT_DUE", types);
        Assert.Contains("STUDY_PLAN", types);
        Assert.Contains("REVIEW_REMINDER", types);

        // Filter by classId = mathClassId -> only ASSIGNMENT_DUE from Math
        var mathOnly = await student.GetAsync($"/api/v1/student/schedule?from={fromStr}&to={toStr}&classId={mathClassId}");
        mathOnly.EnsureSuccessStatusCode();
        var mathEvents = (await mathOnly.Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("events").EnumerateArray().ToList();
        Assert.Single(mathEvents);
        Assert.Equal("ASSIGNMENT_DUE", mathEvents[0].GetProperty("eventType").GetString());
        Assert.Equal($"SchedAssign-{tag}", mathEvents[0].GetProperty("title").GetString());
    }
}
