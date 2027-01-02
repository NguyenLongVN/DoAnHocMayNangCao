using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Modules.Classroom.Infrastructure.Configurations;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class CloneWorkflowsTests(TestWebAppFactory factory)
{
    private static async Task<JsonElement> ReadJsonAsync(HttpResponseMessage res)
    {
        var raw = await res.Content.ReadAsStringAsync();
        Assert.True(res.IsSuccessStatusCode, $"Expected 2xx, got {(int)res.StatusCode}: {raw}");
        return JsonDocument.Parse(raw).RootElement;
    }

    [Fact]
    public async Task CloneQuestionsFromClass_CopiesOptionsAndTopicsIndependently_AndEnforcesOwnershipAndSameSubject()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        var (teacherA, _, _, _) = await factory.CreateAuthenticatedClientAsync($"clq_ta_{tag}@gmail.com", "TEACHER");
        var (teacherB, _, _, _) = await factory.CreateAuthenticatedClientAsync($"clq_tb_{tag}@gmail.com", "TEACHER");
        var (admin, adminId, _, _) = await factory.CreateAuthenticatedClientAsync($"clq_adm_{tag}@gmail.com", "ADMIN");

        var csClassAId = (await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Tin 11A1-{tag}"
        }))).GetProperty("id").GetGuid();

        var csClassBId = (await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Tin 11A2-{tag}"
        }))).GetProperty("id").GetGuid();

        var mathClassId = (await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Toan 11A1-{tag}"
        }))).GetProperty("id").GetGuid();

        var otherTeacherCsId = (await ReadJsonAsync(await teacherB.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Tin 11B1-{tag}"
        }))).GetProperty("id").GetGuid();

        var topicId = (await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"CloneTopic-{tag}",
            slug = $"clone-topic-{tag}"
        }))).GetProperty("id").GetGuid();

        var q1 = await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = csClassAId,
            type = "SINGLE",
            content = $"Câu gốc 1 {tag}",
            explanation = "Giải thích gốc 1",
            difficulty = 2,
            options = new[]
            {
                new { label = "A", content = "Đáp án đúng", isCorrect = true, position = 1 },
                new { label = "B", content = "Đáp án sai", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        }));
        var q1Id = q1.GetProperty("id").GetGuid();
        var q1RowVersion = q1.GetProperty("rowVersion").GetInt32();

        var q2 = await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = csClassAId,
            type = "MULTI",
            interactionType = "TRUE_FALSE_GROUP",
            content = $"Câu gốc 2 {tag}",
            difficulty = 3,
            interactionConfig = new
            {
                statements = new[]
                {
                    new { id = "s1", text = "Ý 1", isCorrect = true },
                    new { id = "s2", text = "Ý 2", isCorrect = false }
                }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        }));
        var q2Id = q2.GetProperty("id").GetGuid();

        // Validation: same class -> 400
        Assert.Equal(HttpStatusCode.BadRequest, (await teacherA.PostAsJsonAsync("/api/v1/questions/clone-from-class", new
        {
            sourceClassId = csClassAId,
            targetClassId = csClassAId,
            questionIds = new[] { q1Id }
        })).StatusCode);

        // Validation: empty list -> 400
        Assert.Equal(HttpStatusCode.BadRequest, (await teacherA.PostAsJsonAsync("/api/v1/questions/clone-from-class", new
        {
            sourceClassId = csClassAId,
            targetClassId = csClassBId,
            questionIds = Array.Empty<Guid>()
        })).StatusCode);

        // Validation: different subject -> 400 with Vietnamese message
        var diffSubjRes = await teacherA.PostAsJsonAsync("/api/v1/questions/clone-from-class", new
        {
            sourceClassId = csClassAId,
            targetClassId = mathClassId,
            questionIds = new[] { q1Id }
        });
        Assert.Equal(HttpStatusCode.BadRequest, diffSubjRes.StatusCode);
        Assert.Contains("cùng môn học", await diffSubjRes.Content.ReadAsStringAsync());

        var copy = await ReadJsonAsync(await admin.PostAsJsonAsync("/api/v1/questions/clone-from-class", new
        {
            sourceClassId = csClassAId, targetClassId = otherTeacherCsId, questionIds = new[] { q1Id }
        }));
        await ClassAuditAssert.Recorded(admin, adminId, otherTeacherCsId, copy.GetProperty("copiedQuestionIds")[0].GetGuid(), "QUESTION_CLONED");
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync("/api/v1/questions/clone-from-class", new
        {
            sourceClassId = csClassAId, targetClassId = mathClassId, questionIds = new[] { q1Id }
        })).StatusCode);

        Assert.Equal(HttpStatusCode.Forbidden, (await teacherA.PostAsJsonAsync("/api/v1/questions/clone-from-class", new
        {
            sourceClassId = csClassAId,
            targetClassId = otherTeacherCsId,
            questionIds = new[] { q1Id }
        })).StatusCode);

        // Happy path: deep clone both questions from csClassA -> csClassB
        var cloneJson = await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/questions/clone-from-class", new
        {
            sourceClassId = csClassAId,
            targetClassId = csClassBId,
            questionIds = new[] { q1Id, q2Id }
        }));
        Assert.Equal(2, cloneJson.GetProperty("copiedCount").GetInt32());
        var copiedIds = cloneJson.GetProperty("copiedQuestionIds").EnumerateArray().Select(x => x.GetGuid()).ToList();
        Assert.Equal(2, copiedIds.Count);
        Assert.DoesNotContain(q1Id, copiedIds);
        Assert.DoesNotContain(q2Id, copiedIds);

        // Verify cloned detail in csClassB preserves options, interactionConfig, topics, PRIVATE visibility
        var clonedQ1Detail = await ReadJsonAsync(await teacherA.GetAsync($"/api/v1/questions/{copiedIds[0]}"));
        Assert.Equal(csClassBId, clonedQ1Detail.GetProperty("classId").GetGuid());
        Assert.Equal("PRIVATE", clonedQ1Detail.GetProperty("visibility").GetString());
        Assert.Equal($"Câu gốc 1 {tag}", clonedQ1Detail.GetProperty("content").GetString());
        Assert.Equal(2, clonedQ1Detail.GetProperty("options").GetArrayLength());
        Assert.True(clonedQ1Detail.GetProperty("options")[0].GetProperty("isCorrect").GetBoolean());
        Assert.Equal(topicId, clonedQ1Detail.GetProperty("topics")[0].GetProperty("topicId").GetGuid());
        Assert.Equal(1.00m, clonedQ1Detail.GetProperty("topics")[0].GetProperty("weight").GetDecimal());

        var clonedQ2Detail = await ReadJsonAsync(await teacherA.GetAsync($"/api/v1/questions/{copiedIds[1]}"));
        Assert.Equal("TRUE_FALSE_GROUP", clonedQ2Detail.GetProperty("interactionType").GetString());
        Assert.Equal(2, clonedQ2Detail.GetProperty("interactionConfig").GetProperty("statements").GetArrayLength());

        // Independence: edit q1 and archive q2 in csClassA -> clones in csClassB remain untouched
        var patchOrig = await teacherA.PatchAsJsonAsync($"/api/v1/questions/{q1Id}", new
        {
            type = "SINGLE",
            content = "Đã sửa ở lớp A",
            difficulty = 2,
            rowVersion = q1RowVersion,
            options = new[]
            {
                new { label = "A", content = "Mới 1", isCorrect = false, position = 1 },
                new { label = "B", content = "Mới 2", isCorrect = true, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        patchOrig.EnsureSuccessStatusCode();

        var archOrig2 = await teacherA.DeleteAsync($"/api/v1/questions/{q2Id}");
        Assert.Equal(HttpStatusCode.NoContent, archOrig2.StatusCode);

        var classBQuestions = await ReadJsonAsync(await teacherA.GetAsync($"/api/v1/questions?classId={csClassBId}"));
        Assert.Equal(2, classBQuestions.GetArrayLength());
        var afterCheckQ1 = await ReadJsonAsync(await teacherA.GetAsync($"/api/v1/questions/{copiedIds[0]}"));
        Assert.Equal($"Câu gốc 1 {tag}", afterCheckQ1.GetProperty("content").GetString());
        Assert.True(afterCheckQ1.GetProperty("options")[0].GetProperty("isCorrect").GetBoolean());
    }

    [Fact]
    public async Task CloneQuizToClass_ClonesPublishedPasswordQuizAsDraftWithIsolatedQuestions_AndEnforcesGuards()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        var (teacherA, _, _, _) = await factory.CreateAuthenticatedClientAsync($"clqz_ta_{tag}@gmail.com", "TEACHER");
        var (admin, adminId, _, _) = await factory.CreateAuthenticatedClientAsync($"clqz_adm_{tag}@gmail.com", "ADMIN");
        var (studentB, _, _, _) = await factory.CreateAuthenticatedClientAsync($"clqz_sb_{tag}@gmail.com");

        var csClassAId = (await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Tin 11A1-{tag}"
        }))).GetProperty("id").GetGuid();

        var csClassBJson = await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Tin 11A2-{tag}"
        }));
        var csClassBId = csClassBJson.GetProperty("id").GetGuid();
        await studentB.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = csClassBJson.GetProperty("joinCode").GetString() });

        var mathClassId = (await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Toan 11A1-{tag}"
        }))).GetProperty("id").GetGuid();

        var topicId = (await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"CloneQuizTopic-{tag}",
            slug = $"clone-quiz-topic-{tag}"
        }))).GetProperty("id").GetGuid();

        var qId = (await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = csClassAId,
            type = "SINGLE",
            content = $"Câu đề gốc {tag}",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "Đúng", isCorrect = true, position = 1 },
                new { label = "B", content = "Sai", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        }))).GetProperty("id").GetGuid();

        var now = DateTimeOffset.UtcNow;
        var quizId = (await ReadJsonAsync(await teacherA.PostAsJsonAsync($"/api/v1/classes/{csClassAId}/quizzes", new
        {
            title = $"Kiểm tra 15p {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m, sectionTitle = "Phần I" } },
            maxScore = 10m,
            durationMinutes = 15,
            openAt = now.AddMinutes(-5),
            closeAt = now.AddDays(2),
            accessPassword = "MatKhauLopA",
            preventScreenshot = true,
            shuffleQuestions = true,
            shuffleOptions = true
        }))).GetProperty("id").GetGuid();
        (await teacherA.PostAsync($"/api/v1/quizzes/{quizId}/publish", null)).EnsureSuccessStatusCode();

        // Cross-subject clone rejected (400)
        Assert.Equal(HttpStatusCode.BadRequest, (await teacherA.PostAsJsonAsync($"/api/v1/quizzes/{quizId}/clone-to-class", new
        {
            targetClassId = mathClassId
        })).StatusCode);

        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync($"/api/v1/quizzes/{quizId}/clone-to-class", new
        {
            targetClassId = mathClassId
        })).StatusCode);
        var adminCopy = await ReadJsonAsync(await admin.PostAsJsonAsync($"/api/v1/quizzes/{quizId}/clone-to-class", new
        {
            targetClassId = csClassBId
        }));
        await ClassAuditAssert.Recorded(admin, adminId, csClassBId, adminCopy.GetProperty("id").GetGuid(), "QUIZ_CLONED");

        // Clone PUBLISHED password quiz from csClassA -> csClassB
        var cloneRes = await teacherA.PostAsJsonAsync($"/api/v1/quizzes/{quizId}/clone-to-class", new
        {
            targetClassId = csClassBId
        });
        Assert.Equal(HttpStatusCode.Created, cloneRes.StatusCode);
        var cloned = await ReadJsonAsync(cloneRes);
        var clonedQuizId = cloned.GetProperty("id").GetGuid();
        Assert.Equal(csClassBId, cloned.GetProperty("classId").GetGuid());
        Assert.Equal($"Kiểm tra 15p {tag} (Bản sao)", cloned.GetProperty("title").GetString());
        Assert.Equal("DRAFT", cloned.GetProperty("status").GetString());
        Assert.False(cloned.GetProperty("hasPassword").GetBoolean());
        Assert.Equal(JsonValueKind.Null, cloned.GetProperty("openAt").ValueKind);
        Assert.Equal(JsonValueKind.Null, cloned.GetProperty("closeAt").ValueKind);
        Assert.Equal(1, cloned.GetProperty("clonedQuestionCount").GetInt32());

        // Cloned quiz uses a new isolated question in csClassB, keeps preventScreenshot & sections
        var preview = await ReadJsonAsync(await teacherA.GetAsync($"/api/v1/quizzes/{clonedQuizId}/preview"));
        var clonedQuizMeta = preview.GetProperty("quiz");
        Assert.True(clonedQuizMeta.GetProperty("preventScreenshot").GetBoolean());
        Assert.False(clonedQuizMeta.GetProperty("hasPassword").GetBoolean());
        var clonedQQ = preview.GetProperty("quizQuestions")[0];
        var clonedQuestionId = clonedQQ.GetProperty("questionId").GetGuid();
        Assert.NotEqual(qId, clonedQuestionId);
        Assert.Equal("Phần I", clonedQQ.GetProperty("sectionTitle").GetString());

        // Archive original question in csClassA -> cloned quiz in csClassB can still be published and taken!
        Assert.Equal(HttpStatusCode.NoContent, (await teacherA.DeleteAsync($"/api/v1/questions/{qId}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await teacherA.PostAsync($"/api/v1/quizzes/{clonedQuizId}/publish", null)).StatusCode);
        var startAttempt = await studentB.PostAsync($"/api/v1/quizzes/{clonedQuizId}/attempts", null);
        Assert.Equal(HttpStatusCode.OK, startAttempt.StatusCode);
    }
}
