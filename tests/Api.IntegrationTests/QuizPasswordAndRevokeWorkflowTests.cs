using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.Exam.Infrastructure;
using Xunit;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class QuizPasswordAndRevokeWorkflowTests(TestWebAppFactory factory)
{
    private static async Task<JsonElement> ReadJsonAsync(HttpResponseMessage res)
    {
        var body = await res.Content.ReadAsStringAsync();
        Assert.True(res.IsSuccessStatusCode, $"Expected 2xx, got {(int)res.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement;
    }

    private static async Task<(Guid ClassId, Guid TopicId, Guid QuestionId)> SetupClassWithQuestionAsync(
        HttpClient teacher,
        HttpClient student1,
        HttpClient student2,
        string tag)
    {
        var cls = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Class {tag}"
        }));
        var classId = cls.GetProperty("id").GetGuid();
        var joinCode = cls.GetProperty("joinCode").GetString()!;

        (await student1.PostAsJsonAsync("/api/v1/classes/join", new { joinCode })).EnsureSuccessStatusCode();
        (await student2.PostAsJsonAsync("/api/v1/classes/join", new { joinCode })).EnsureSuccessStatusCode();

        var topic = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"Topic-{tag}",
            slug = $"topic-{tag}"
        }));
        var topicId = topic.GetProperty("id").GetGuid();

        var qRes = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId,
            type = "SINGLE",
            content = $"Câu hỏi {tag}",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "Đúng", isCorrect = true, position = 1 },
                new { label = "B", content = "Sai", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        }));
        return (classId, topicId, qRes.GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task QuizDetail_PasswordGate_OpenTimeEnforcement_And_RateLimit()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qpwd_t_{tag}@gmail.com", "TEACHER");
        var (student1, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qpwd_s1_{tag}@gmail.com");
        var (student2, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qpwd_s2_{tag}@gmail.com");
        var (classId, _, questionId) = await SetupClassWithQuestionAsync(teacher, student1, student2, tag);

        // 1. Quiz without password -> student can view detail immediately (without leaking questions/answers)
        var freeQuiz = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"Đề mở tự do {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15
        }));
        var freeQuizId = freeQuiz.GetProperty("id").GetGuid();

        // Student cannot see DRAFT quiz
        var draftView = await student1.GetAsync($"/api/v1/quizzes/{freeQuizId}");
        Assert.Equal(HttpStatusCode.NotFound, draftView.StatusCode);

        await ReadJsonAsync(await teacher.PostAsync($"/api/v1/quizzes/{freeQuizId}/publish", null));
        var freeDetail = await ReadJsonAsync(await student1.GetAsync($"/api/v1/quizzes/{freeQuizId}"));
        Assert.False(freeDetail.GetProperty("quiz").GetProperty("hasPassword").GetBoolean());
        Assert.False(freeDetail.TryGetProperty("questions", out _));
        Assert.Equal(1, freeDetail.GetProperty("quiz").GetProperty("questionCount").GetInt32());

        // 2. Setting password without OpenAt is rejected
        var missingOpenAt = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"Đề thiếu giờ mở {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            accessPassword = "Secret123"
        });
        Assert.Equal(HttpStatusCode.BadRequest, missingOpenAt.StatusCode);

        // 3. Quiz with password BEFORE OpenAt -> blocked 403 QUIZ_LOCKED_BEFORE_OPEN_TIME
        var futureOpen = DateTimeOffset.UtcNow.AddHours(2);
        var lockedQuiz = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"Đề bảo mật {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            openAt = futureOpen,
            closeAt = futureOpen.AddHours(2),
            accessPassword = "ExamPass2027"
        }));
        var lockedQuizId = lockedQuiz.GetProperty("id").GetGuid();
        Assert.True(lockedQuiz.GetProperty("hasPassword").GetBoolean());
        Assert.False(lockedQuiz.TryGetProperty("accessPasswordHash", out _));

        await ReadJsonAsync(await teacher.PostAsync($"/api/v1/quizzes/{lockedQuizId}/publish", null));

        var beforeOpenGet = await student1.GetAsync($"/api/v1/quizzes/{lockedQuizId}");
        Assert.Equal(HttpStatusCode.Forbidden, beforeOpenGet.StatusCode);
        var beforeOpenBody = await beforeOpenGet.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("QUIZ_LOCKED_BEFORE_OPEN_TIME", beforeOpenBody.GetProperty("errorCode").GetString());
        Assert.True(beforeOpenBody.TryGetProperty("openAt", out _));

        var beforeOpenVerify = await student1.PostAsJsonAsync($"/api/v1/quizzes/{lockedQuizId}/verify-password", new
        {
            password = "ExamPass2027"
        });
        Assert.Equal(HttpStatusCode.Forbidden, beforeOpenVerify.StatusCode);
        Assert.Equal("QUIZ_LOCKED_BEFORE_OPEN_TIME",
            (await beforeOpenVerify.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());

        // 4. Advance OpenAt into the past -> student sees 403 QUIZ_PASSWORD_REQUIRED until verified
        using (var scope = factory.Services.CreateScope())
        {
            var examDb = scope.ServiceProvider.GetRequiredService<ExamDbContext>();
            var entity = await examDb.Quizzes.SingleAsync(q => q.Id == lockedQuizId);
            entity.OpenAt = DateTimeOffset.UtcNow.AddMinutes(-5);
            await examDb.SaveChangesAsync();
        }

        var unverifiedGet = await student1.GetAsync($"/api/v1/quizzes/{lockedQuizId}");
        Assert.Equal(HttpStatusCode.Forbidden, unverifiedGet.StatusCode);
        Assert.Equal("QUIZ_PASSWORD_REQUIRED",
            (await unverifiedGet.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());

        var unverifiedStart = await student1.PostAsync($"/api/v1/quizzes/{lockedQuizId}/attempts", null);
        Assert.Equal(HttpStatusCode.Forbidden, unverifiedStart.StatusCode);
        Assert.Equal("QUIZ_PASSWORD_REQUIRED",
            (await unverifiedStart.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());

        // 5. Wrong password 5 times -> 403 INVALID_QUIZ_PASSWORD; 6th attempt -> 429 RATE_LIMIT_EXCEEDED
        for (var i = 0; i < 5; i++)
        {
            var wrong = await student1.PostAsJsonAsync($"/api/v1/quizzes/{lockedQuizId}/verify-password", new
            {
                password = $"Wrong-{i}"
            });
            Assert.Equal(HttpStatusCode.Forbidden, wrong.StatusCode);
            Assert.Equal("INVALID_QUIZ_PASSWORD",
                (await wrong.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());
        }

        var rateLimited = await student1.PostAsJsonAsync($"/api/v1/quizzes/{lockedQuizId}/verify-password", new
        {
            password = "ExamPass2027"
        });
        Assert.Equal((HttpStatusCode)429, rateLimited.StatusCode);

        // 6. Student 2 enters right password -> 200 unlocked -> can view detail & start attempt
        var verifyOk = await ReadJsonAsync(await student2.PostAsJsonAsync($"/api/v1/quizzes/{lockedQuizId}/verify-password", new
        {
            password = "ExamPass2027"
        }));
        Assert.True(verifyOk.GetProperty("unlocked").GetBoolean());

        var unlockedDetail = await ReadJsonAsync(await student2.GetAsync($"/api/v1/quizzes/{lockedQuizId}"));
        Assert.True(unlockedDetail.GetProperty("quiz").GetProperty("hasPassword").GetBoolean());

        var attempt = await ReadJsonAsync(await student2.PostAsync($"/api/v1/quizzes/{lockedQuizId}/attempts", null));
        var attemptId = attempt.GetProperty("attemptId").GetGuid();
        await ReadJsonAsync(await student2.PostAsync($"/api/v1/attempts/{attemptId}/submit", null));

        // 7. Teacher revokes & changes password -> student2's previous unlock is invalidated after republish
        var revoked = await ReadJsonAsync(await teacher.PostAsync($"/api/v1/quizzes/{lockedQuizId}/revoke", null));
        var rv = revoked.GetProperty("rowVersion").GetInt32();
        await ReadJsonAsync(await teacher.PatchAsJsonAsync($"/api/v1/quizzes/{lockedQuizId}", new
        {
            title = $"Đề bảo mật mới {tag}",
            selectionMode = "MANUAL",
            maxScore = 10m,
            durationMinutes = 15,
            maxAttempts = 3,
            openAt = DateTimeOffset.UtcNow.AddMinutes(-5),
            closeAt = DateTimeOffset.UtcNow.AddHours(2),
            strictClose = true,
            showResultPolicy = "IMMEDIATE",
            showCorrectAnswers = true,
            maxViolations = 5,
            autoSubmitOnLimit = true,
            rowVersion = rv,
            accessPassword = "NewPassword99"
        }));
        await ReadJsonAsync(await teacher.PostAsync($"/api/v1/quizzes/{lockedQuizId}/publish", null));

        var invalidatedGet = await student2.GetAsync($"/api/v1/quizzes/{lockedQuizId}");
        Assert.Equal(HttpStatusCode.Forbidden, invalidatedGet.StatusCode);
        Assert.Equal("QUIZ_PASSWORD_REQUIRED",
            (await invalidatedGet.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Quiz_And_Assignment_Enforce_Revoke_To_Draft_Before_Edit_And_Preserve_Submissions(bool asAdmin)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"rev_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"rev_s_{tag}@gmail.com");
        var (classId, _, questionId) = await SetupClassWithQuestionAsync(teacher, student, student, tag);

        var (admin, adminId, _, _) = await factory.CreateAuthenticatedClientAsync($"rev_a_{tag}@gmail.com", "ADMIN");
        var actor = asAdmin ? admin : teacher;
        // --- Part A: Quiz ---
        var quiz = await ReadJsonAsync(await actor.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"Quiz Revoke {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            maxAttempts = 2
        }));
        var quizId = quiz.GetProperty("id").GetGuid();
        var pubQuiz = await ReadJsonAsync(await actor.PostAsync($"/api/v1/quizzes/{quizId}/publish", null));
        var quizRv = pubQuiz.GetProperty("rowVersion").GetInt32();

        // Edit PUBLISHED quiz -> 409 QUIZ_MUST_REVOKE_TO_DRAFT
        var editPubQuiz = await actor.PatchAsJsonAsync($"/api/v1/quizzes/{quizId}", new
        {
            title = "Edited while published",
            selectionMode = "MANUAL",
            maxScore = 10m,
            durationMinutes = 15,
            maxAttempts = 2,
            strictClose = true,
            showResultPolicy = "IMMEDIATE",
            showCorrectAnswers = true,
            maxViolations = 5,
            autoSubmitOnLimit = true,
            rowVersion = quizRv
        });
        Assert.Equal(HttpStatusCode.Conflict, editPubQuiz.StatusCode);
        Assert.Equal("QUIZ_MUST_REVOKE_TO_DRAFT",
            (await editPubQuiz.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());

        // Student starts attempt -> IN_PROGRESS blocks revoke with 409 QUIZ_HAS_ACTIVE_ATTEMPTS
        var start = await ReadJsonAsync(await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null));
        var attemptId = start.GetProperty("attemptId").GetGuid();

        var revokeDuringAttempt = await actor.PostAsync($"/api/v1/quizzes/{quizId}/revoke", null);
        Assert.Equal(HttpStatusCode.Conflict, revokeDuringAttempt.StatusCode);
        Assert.Equal("QUIZ_HAS_ACTIVE_ATTEMPTS",
            (await revokeDuringAttempt.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());

        // Submit attempt -> teacher can now revoke -> status = DRAFT -> edit succeeds -> republish succeeds
        await ReadJsonAsync(await student.PostAsync($"/api/v1/attempts/{attemptId}/submit", null));
        var revokedQuiz = await ReadJsonAsync(await actor.PostAsync($"/api/v1/quizzes/{quizId}/revoke", null));
        Assert.Equal("DRAFT", revokedQuiz.GetProperty("status").GetString());

        var updatedQuiz = await ReadJsonAsync(await actor.PatchAsJsonAsync($"/api/v1/quizzes/{quizId}", new
        {
            title = $"Quiz Updated After Revoke {tag}",
            selectionMode = "MANUAL",
            maxScore = 10m,
            durationMinutes = 15,
            maxAttempts = 2,
            strictClose = true,
            showResultPolicy = "IMMEDIATE",
            showCorrectAnswers = true,
            maxViolations = 5,
            autoSubmitOnLimit = true,
            rowVersion = revokedQuiz.GetProperty("rowVersion").GetInt32()
        }));
        Assert.Equal($"Quiz Updated After Revoke {tag}", updatedQuiz.GetProperty("title").GetString());

        var republishedQuiz = await ReadJsonAsync(await actor.PostAsync($"/api/v1/quizzes/{quizId}/publish", null));
        Assert.Equal("PUBLISHED", republishedQuiz.GetProperty("status").GetString());

        // Prior submitted attempt result is still preserved
        var resultRes = await student.GetAsync($"/api/v1/attempts/{attemptId}/result");
        Assert.Equal(HttpStatusCode.OK, resultRes.StatusCode);

        // --- Part B: Assignment (HOMEWORK) ---
        var asg = await ReadJsonAsync(await actor.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = $"BT Về Nhà {tag}",
            instructions = "Làm bài tập 1",
            maxScore = 10m,
            status = "PUBLISHED",
            assignmentType = "HOMEWORK"
        }));
        var asgId = asg.GetProperty("id").GetGuid();
        var asgRv = asg.GetProperty("rowVersion").GetInt32();

        // Student submits homework before revoke
        var subRes = await student.PostAsJsonAsync($"/api/v1/assignments/{asgId}/submissions", new
        {
            textContent = "Bài làm của em"
        });
        Assert.Equal(HttpStatusCode.Created, subRes.StatusCode);

        // Editing PUBLISHED assignment -> 409 ASSIGNMENT_MUST_REVOKE_TO_DRAFT
        var editPubAsg = await actor.PatchAsJsonAsync($"/api/v1/assignments/{asgId}", new
        {
            title = "Sửa khi đang xuất bản",
            instructions = "Nội dung mới",
            maxScore = 10m,
            status = "PUBLISHED",
            rowVersion = asgRv
        });
        Assert.Equal(HttpStatusCode.Conflict, editPubAsg.StatusCode);
        Assert.Equal("ASSIGNMENT_MUST_REVOKE_TO_DRAFT",
            (await editPubAsg.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());

        // Revoke -> status = DRAFT -> student cannot see in list -> edit succeeds -> publish succeeds -> student sees updated title & submission preserved
        var revokedAsg = await ReadJsonAsync(await actor.PostAsync($"/api/v1/assignments/{asgId}/revoke", null));
        Assert.Equal("DRAFT", revokedAsg.GetProperty("status").GetString());

        var studentListWhileDraft = await ReadJsonAsync(await student.GetAsync($"/api/v1/classes/{classId}/assignments"));
        Assert.Equal(0, studentListWhileDraft.GetArrayLength());

        var editedAsg = await ReadJsonAsync(await actor.PutAsJsonAsync($"/api/v1/assignments/{asgId}", new
        {
            title = $"BT Đã Cập Nhật {tag}",
            instructions = "Nội dung đã cập nhật",
            maxScore = 10m,
            status = "DRAFT",
            rowVersion = revokedAsg.GetProperty("rowVersion").GetInt32()
        }));
        Assert.Equal($"BT Đã Cập Nhật {tag}", editedAsg.GetProperty("title").GetString());

        var publishedAsg = await ReadJsonAsync(await actor.PostAsync($"/api/v1/assignments/{asgId}/publish", null));
        Assert.Equal("PUBLISHED", publishedAsg.GetProperty("status").GetString());

        var studentWork = await ReadJsonAsync(await student.GetAsync($"/api/v1/assignments/{asgId}/my-work"));
        Assert.Equal($"BT Đã Cập Nhật {tag}", studentWork.GetProperty("assignment").GetProperty("title").GetString());
        Assert.Equal(1, studentWork.GetProperty("submittedVersions").GetArrayLength());

        if (asAdmin)
        {
            foreach (var decision in new[] { "VOID", "VALID" })
            {
                var res = await admin.PatchAsJsonAsync($"/api/v1/attempts/{attemptId}/decision", new { decision });
                Assert.Equal(HttpStatusCode.OK, res.StatusCode);
                await ClassAuditAssert.Recorded(admin, adminId, classId, attemptId, "ATTEMPT_DECISION_" + decision);
            }
            foreach (var kind in new[] { "CREATED", "REVOKED", "UPDATED", "PUBLISHED" })
            {
                await ClassAuditAssert.Recorded(admin, adminId, classId, quizId, "QUIZ_" + kind, kind == "PUBLISHED" ? 2 : 1);
                await ClassAuditAssert.Recorded(admin, adminId, classId, asgId, "ASSIGNMENT_" + kind);
            }
        }
    }
}
