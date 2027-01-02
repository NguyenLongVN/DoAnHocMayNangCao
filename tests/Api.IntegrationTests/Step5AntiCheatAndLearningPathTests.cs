using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Infrastructure;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.Exam.Infrastructure;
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
            classId,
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
            requireFullscreen = true,
            trackFocusLoss = true,
            detectDevTools = true,
            maxViolations = 2,
            autoSubmitOnLimit = true
        });
        var quizId = (await quizRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        var attemptId = (await startRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("attemptId").GetGuid();

        // Batch 1: TAB_HIDDEN (1) + duplicate ignored (0) + DEVTOOLS_SUSPECTED (0, review-only in v2) + FULLSCREEN_UNSUPPORTED (0) = 1
        var ev1 = await student.PostAsJsonAsync($"/api/v1/attempts/{attemptId}/events", new
        {
            events = new[]
            {
                new { eventUid = "ev-1", violationType = "TAB_HIDDEN" },
                new { eventUid = "ev-1", violationType = "TAB_HIDDEN" }, // duplicate ignored
                new { eventUid = "ev-2", violationType = "DEVTOOLS_SUSPECTED" },
                new { eventUid = "ev-fs-unsup", violationType = "FULLSCREEN_UNSUPPORTED" }
            }
        });
        ev1.EnsureSuccessStatusCode();
        var ev1Json = await ev1.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, ev1Json.GetProperty("violationScore").GetInt32());
        Assert.False(ev1Json.GetProperty("autoSubmitted").GetBoolean());

        // Batch 2: EXIT_FULLSCREEN (1) -> total 2 >= 2 -> auto-submits!
        var ev2 = await student.PostAsJsonAsync($"/api/v1/attempts/{attemptId}/events", new
        {
            events = new[] { new { eventUid = "ev-3", violationType = "EXIT_FULLSCREEN" } }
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

    [Fact]
    public async Task UnifiedQuizSupervision_CoversDrafts_Practice_Snapshot_LegacyV1_Dedup_And_StrictClose()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"uni_t_{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"uni_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Unified {tag}"
        });
        clsRes.EnsureSuccessStatusCode();
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;
        await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });

        var topicRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"UniTopic-{tag}",
            slug = $"uni-topic-{tag}"
        });
        var topicId = (await topicRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId,
            type = "SINGLE",
            content = "Python keyword?",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "def", isCorrect = true, position = 1 },
                new { label = "B", content = "var", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        var qId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // 1. Default new quiz has supervision disabled; incomplete draft saves & blocks publish (422)
        var draftRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = "Draft Mismatch",
            selectionMode = "MANUAL",
            maxScore = 10m,
            durationMinutes = 15,
            draftContent = new { drafts = new[] { new { content = "WIP" } } }
        });
        draftRes.EnsureSuccessStatusCode();
        var draftQuiz = await draftRes.Content.ReadFromJsonAsync<JsonElement>();
        var quizId = draftQuiz.GetProperty("id").GetGuid();
        Assert.False(draftQuiz.GetProperty("hasSupervision").GetBoolean());

        var badPub = await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, badPub.StatusCode);

        // Complete the quiz cleanly and publish
        var rv1 = draftQuiz.GetProperty("rowVersion").GetInt32();
        var closeFuture = DateTimeOffset.UtcNow.AddMinutes(30);
        var completeRes = await teacher.PatchAsJsonAsync($"/api/v1/quizzes/{quizId}", new
        {
            title = "Unified Quiz",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            maxAttempts = 2,
            closeAt = closeFuture,
            strictClose = false,
            shuffleQuestions = true,
            shuffleOptions = true,
            showResultPolicy = "IMMEDIATE",
            showCorrectAnswers = true,
            maxViolations = 5,
            autoSubmitOnLimit = true,
            trackFocusLoss = true,
            rowVersion = rv1,
            draftContent = (object?)null
        });
        completeRes.EnsureSuccessStatusCode();
        var completeQuiz = await completeRes.Content.ReadFromJsonAsync<JsonElement>();
        var pubRes = await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);
        pubRes.EnsureSuccessStatusCode();
        var publishedQuiz = await pubRes.Content.ReadFromJsonAsync<JsonElement>();

        // 2. PRACTICE attempt via LearningPath does NOT enforce supervision nor lock supervision/shuffle
        Guid practiceAttemptId;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
            var lp = new LearningPathEntity
            {
                ClassId = classId,
                StudentId = studentId,
                Title = "Practice Path",
                Status = "PUBLISHED",
                Source = "TEACHER_EDITED"
            };
            var lpItem = new LearningPathItem
            {
                LearningPathId = lp.Id,
                TopicId = topicId,
                TargetQuizId = quizId,
                ItemType = "PRACTICE_QUIZ",
                PriorityOrder = 1,
                Reason = "Practice"
            };
            lpDb.LearningPaths.Add(lp);
            lpDb.LearningPathItems.Add(lpItem);
            await lpDb.SaveChangesAsync();

            var practiceRes = await student.PostAsync($"/api/v1/learning-path-items/{lpItem.Id}/practice", null);
            practiceRes.EnsureSuccessStatusCode();
            var practiceJson = await practiceRes.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("PRACTICE", practiceJson.GetProperty("attemptMode").GetString());
            practiceAttemptId = practiceJson.GetProperty("attemptId").GetGuid();
        }

        var practiceStateRes = await student.GetAsync($"/api/v1/attempts/{practiceAttemptId}/state");
        practiceStateRes.EnsureSuccessStatusCode();
        var practiceState = await practiceStateRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("PRACTICE", practiceState.GetProperty("attemptMode").GetString());
        Assert.Equal(0, practiceState.GetProperty("supervision").GetProperty("version").GetInt32());

        var revokedRes = await teacher.PostAsync($"/api/v1/quizzes/{quizId}/revoke", null);
        revokedRes.EnsureSuccessStatusCode();
        var revokedQuiz = await revokedRes.Content.ReadFromJsonAsync<JsonElement>();

        var editAfterPractice = await teacher.PatchAsJsonAsync($"/api/v1/quizzes/{quizId}", new
        {
            title = "Unified Quiz",
            selectionMode = "MANUAL",
            maxScore = 10m,
            durationMinutes = 15,
            maxAttempts = 2,
            closeAt = closeFuture,
            strictClose = false,
            shuffleQuestions = false,
            shuffleOptions = true,
            showResultPolicy = "IMMEDIATE",
            showCorrectAnswers = true,
            maxViolations = 5,
            autoSubmitOnLimit = true,
            trackFocusLoss = true,
            rowVersion = revokedQuiz.GetProperty("rowVersion").GetInt32()
        });
        editAfterPractice.EnsureSuccessStatusCode();
        var rePubRes = await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);
        rePubRes.EnsureSuccessStatusCode();
        var editedQuiz = await rePubRes.Content.ReadFromJsonAsync<JsonElement>();

        // 3. First GRADED attempt creates supervision_snapshot & blocks revoke while IN_PROGRESS
        var gradedRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        gradedRes.EnsureSuccessStatusCode();
        var gradedJson = await gradedRes.Content.ReadFromJsonAsync<JsonElement>();
        var attemptId = gradedJson.GetProperty("attemptId").GetGuid();
        Assert.Equal(2, gradedJson.GetProperty("supervision").GetProperty("version").GetInt32());

        var lockedEditPublished = await teacher.PatchAsJsonAsync($"/api/v1/quizzes/{quizId}", new
        {
            title = "Unified Quiz",
            selectionMode = "MANUAL",
            maxScore = 10m,
            durationMinutes = 15,
            maxAttempts = 2,
            closeAt = closeFuture,
            strictClose = false,
            shuffleQuestions = false,
            shuffleOptions = true,
            showResultPolicy = "IMMEDIATE",
            showCorrectAnswers = true,
            maxViolations = 5,
            autoSubmitOnLimit = true,
            trackFocusLoss = false,
            rowVersion = editedQuiz.GetProperty("rowVersion").GetInt32()
        });
        Assert.Equal(HttpStatusCode.Conflict, lockedEditPublished.StatusCode);
        Assert.Equal("QUIZ_MUST_REVOKE_TO_DRAFT", (await lockedEditPublished.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());

        var activeRevoke = await teacher.PostAsync($"/api/v1/quizzes/{quizId}/revoke", null);
        Assert.Equal(HttpStatusCode.Conflict, activeRevoke.StatusCode);
        Assert.Equal("QUIZ_HAS_ACTIVE_ATTEMPTS", (await activeRevoke.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());

        // 4. TAB_HIDDEN + WINDOW_BLUR within 4s dedups to total weight 1; disabled RESIZE_ANOMALY = 0
        var evRes = await student.PostAsJsonAsync($"/api/v1/attempts/{attemptId}/events", new
        {
            events = new object[]
            {
                new { eventUid = "d1", violationType = "TAB_HIDDEN" },
                new { eventUid = "d2", violationType = "WINDOW_BLUR", details = new { durationMs = 3500 } },
                new { eventUid = "d3", violationType = "RESIZE_ANOMALY" },
                new { eventUid = "d4", violationType = "UNKNOWN_EVENT" }
            }
        });
        evRes.EnsureSuccessStatusCode();
        var evJson = await evRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, evJson.GetProperty("addedWeight").GetInt32());

        // 5. StrictClose = false lets IN_PROGRESS student reload/resume even after CloseAt passed
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var examDb = scope.ServiceProvider.GetRequiredService<ExamDbContext>();
            var quizEntity = await examDb.Quizzes.SingleAsync(q => q.Id == quizId);
            quizEntity.CloseAt = DateTimeOffset.UtcNow.AddMinutes(-2);
            await examDb.SaveChangesAsync();
        }

        var resumeAfterClose = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        resumeAfterClose.EnsureSuccessStatusCode();
        Assert.Equal(attemptId, (await resumeAfterClose.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("attemptId").GetGuid());

        // 6. Legacy V1 quiz preserves DEVTOOLS_SUSPECTED=2 and MULTI_SESSION=3
        var legacyQuizRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = "Legacy V1 Quiz",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            detectDevTools = true,
            maxViolations = 6,
            autoSubmitOnLimit = false
        });
        legacyQuizRes.EnsureSuccessStatusCode();
        var legacyQuizId = (await legacyQuizRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var examDb = scope.ServiceProvider.GetRequiredService<ExamDbContext>();
            var lq = await examDb.Quizzes.SingleAsync(q => q.Id == legacyQuizId);
            lq.LegacySupervision = true;
            await examDb.SaveChangesAsync();
        }
        await teacher.PostAsync($"/api/v1/quizzes/{legacyQuizId}/publish", null);
        var legacyStart = await student.PostAsync($"/api/v1/quizzes/{legacyQuizId}/attempts", null);
        legacyStart.EnsureSuccessStatusCode();
        var legacyAttemptId = (await legacyStart.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("attemptId").GetGuid();
        var legacyEv = await student.PostAsJsonAsync($"/api/v1/attempts/{legacyAttemptId}/events", new
        {
            events = new object[]
            {
                new { eventUid = "leg-1", violationType = "DEVTOOLS_SUSPECTED" },
                new { eventUid = "leg-2", violationType = "MULTI_SESSION" }
            }
        });
        legacyEv.EnsureSuccessStatusCode();
        Assert.Equal(5, (await legacyEv.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("addedWeight").GetInt32());
    }

    [Fact]
    public async Task PreventScreenshot_FreezesSnapshot_LogsScreenshotAndWatermarkViolations_AndAutoSubmitsAtLimit()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ps_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ps_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"PreventSS Class {tag}"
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
            name = $"TopicPS-{tag}",
            slug = $"topic-ps-{tag}"
        });
        tRes.EnsureSuccessStatusCode();
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId,
            type = "SINGLE",
            content = $"PS Question {tag}",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "True", isCorrect = true, position = 1 },
                new { label = "B", content = "False", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        qRes.EnsureSuccessStatusCode();
        var qId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var quizRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"Protected Quiz {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            preventScreenshot = true,
            maxViolations = 2,
            autoSubmitOnLimit = true
        });
        quizRes.EnsureSuccessStatusCode();
        var quiz = await quizRes.Content.ReadFromJsonAsync<JsonElement>();
        var quizId = quiz.GetProperty("id").GetGuid();
        Assert.True(quiz.GetProperty("preventScreenshot").GetBoolean());

        await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);

        var detailRes = await student.GetAsync($"/api/v1/quizzes/{quizId}");
        detailRes.EnsureSuccessStatusCode();
        var detail = await detailRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(detail.GetProperty("quiz").GetProperty("preventScreenshot").GetBoolean());

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        startRes.EnsureSuccessStatusCode();
        var attemptJson = await startRes.Content.ReadFromJsonAsync<JsonElement>();
        var attemptId = attemptJson.GetProperty("attemptId").GetGuid();
        Assert.True(attemptJson.GetProperty("supervision").GetProperty("preventScreenshot").GetBoolean());

        // Event 1: SCREENSHOT_ATTEMPT -> +1 violationScore (1/2)
        var ev1 = await student.PostAsJsonAsync($"/api/v1/attempts/{attemptId}/events", new
        {
            events = new[] { new { eventUid = $"ss-{tag}-1", violationType = "SCREENSHOT_ATTEMPT" } }
        });
        ev1.EnsureSuccessStatusCode();
        var ev1Json = await ev1.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, ev1Json.GetProperty("addedWeight").GetInt32());
        Assert.Equal(1, ev1Json.GetProperty("violationScore").GetInt32());
        Assert.Equal(1, ev1Json.GetProperty("remainingViolations").GetInt32());
        Assert.False(ev1Json.GetProperty("autoSubmitted").GetBoolean());

        // Event 2: WATERMARK_TAMPER -> +1 violationScore (2/2) -> autoSubmitted = true
        var ev2 = await student.PostAsJsonAsync($"/api/v1/attempts/{attemptId}/events", new
        {
            events = new[] { new { eventUid = $"wm-{tag}-2", violationType = "WATERMARK_TAMPER" } }
        });
        ev2.EnsureSuccessStatusCode();
        var ev2Json = await ev2.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, ev2Json.GetProperty("addedWeight").GetInt32());
        Assert.Equal(2, ev2Json.GetProperty("violationScore").GetInt32());
        Assert.Equal(0, ev2Json.GetProperty("remainingViolations").GetInt32());
        Assert.True(ev2Json.GetProperty("autoSubmitted").GetBoolean());

        using var scope = factory.Services.CreateScope();
        var examDb = scope.ServiceProvider.GetRequiredService<ExamDbContext>();
        var savedAttempt = await examDb.QuizAttempts.AsNoTracking().SingleAsync(a => a.Id == attemptId);
        Assert.Equal("SUBMITTED", savedAttempt.Status);
        Assert.Equal("VIOLATION_LIMIT", savedAttempt.SubmitReason);
        Assert.True(JsonDocument.Parse(savedAttempt.SupervisionSnapshot!).RootElement.GetProperty("preventScreenshot").GetBoolean());
    }
}
