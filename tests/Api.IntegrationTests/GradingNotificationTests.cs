using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Modules.Auth.Domain;
using Modules.Auth.Infrastructure;
using Modules.Classroom.Infrastructure;
using Modules.Classroom.Infrastructure.Configurations;
using Shared.Kernel.Contracts;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class GradingNotificationTests(TestWebAppFactory factory)
{
    private sealed class ThrowingNotificationSender : INotificationSender
    {
        public Task SendAsync(
            Guid userId,
            string type,
            string title,
            string body,
            object? payload = null,
            CancellationToken ct = default)
            => throw new InvalidOperationException("Simulated notification outage");
    }

    private static async Task<JsonElement> ReadJsonAsync(HttpResponseMessage resp)
    {
        var body = await resp.Content.ReadAsStringAsync();
        Assert.True(resp.IsSuccessStatusCode, $"Expected 2xx, got {(int)resp.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement;
    }

    private static async Task<(HttpClient Client, Guid UserId)> CreateAuthClientAsync(
        Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> appFactory,
        string email,
        string sysRole = "STUDENT")
    {
        var client = appFactory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions
        {
            HandleCookies = true
        });
        var res = await client.PostAsJsonAsync("/api/v1/auth/dev-login", new
        {
            email,
            fullName = email.Split('@')[0],
            sysRole
        });
        res.EnsureSuccessStatusCode();
        var body = JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement;
        var token = body.GetProperty("accessToken").GetString()!;
        var userId = body.GetProperty("user").GetProperty("id").GetGuid();
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
        return (client, userId);
    }

    private static async Task<(HttpClient Teacher, Guid TeacherId, HttpClient Student, Guid StudentId, Guid ClassId)> SetupClassAsync(
        Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> appFactory,
        string prefix)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, teacherId) = await CreateAuthClientAsync(appFactory, $"{prefix}_t{tag}@gmail.com", "TEACHER");
        var (student, studentId) = await CreateAuthClientAsync(appFactory, $"{prefix}_s{tag}@gmail.com");

        var cls = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Lop Notif {tag}"
        }));
        var classId = cls.GetProperty("id").GetGuid();
        var joinCode = cls.GetProperty("joinCode").GetString()!;
        await ReadJsonAsync(await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode }));

        return (teacher, teacherId, student, studentId, classId);
    }

    private static async Task<(Guid AssignmentId, Guid SubmissionId)> CreateAndSubmitSimpleHomeworkAsync(
        HttpClient teacher,
        HttpClient student,
        Guid classId,
        string policy,
        decimal maxScore = 10m,
        DateTimeOffset? closeAt = null,
        string titlePrefix = "HW")
    {
        var asg = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = $"{titlePrefix} {policy}",
            instructions = "Lam bai tap",
            assignmentType = "HOMEWORK",
            maxScore,
            status = "PUBLISHED",
            publishGradesPolicy = policy,
            closeAt
        }));
        var assignmentId = asg.GetProperty("id").GetGuid();

        var sub = await ReadJsonAsync(await student.PostAsJsonAsync($"/api/v1/assignments/{assignmentId}/submissions", new
        {
            textContent = "Bai lam"
        }));
        return (assignmentId, sub.GetProperty("id").GetGuid());
    }

    private async Task<List<Notification>> GetNotificationsAsync(Guid userId, string? type = null)
    {
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
        var query = db.Notifications.AsNoTracking().Where(n => n.UserId == userId);
        if (!string.IsNullOrEmpty(type))
            query = query.Where(n => n.Type == type);
        return await query.OrderBy(n => n.CreatedAt).ToListAsync();
    }

    private static async Task<(Guid QuizId, Guid AttemptId, List<Guid> AnswerIds)> CreateAndSubmitTwoEssayQuizAsync(
        HttpClient teacher,
        HttpClient student,
        Guid classId,
        decimal maxScore = 10m)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var topicId = (await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Topic Notif {tag}",
            slug = $"notif-topic-{tag}"
        }))).GetProperty("id").GetGuid();

        var qIds = new List<Guid>();
        for (var i = 1; i <= 2; i++)
        {
            var qId = (await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/questions", new
            {
                subjectId = SubjectConfiguration.MathSubjectId,
                classId,
                type = "SHORT",
                interactionType = "ESSAY",
                content = $"Cau tu luan {i} ({tag})",
                difficulty = 2,
                interactionConfig = new { minWords = 1, maxWords = 200, gradingRubric = "Dung y" },
                topics = new[] { new { topicId, weight = 1.00m } }
            }))).GetProperty("id").GetGuid();
            qIds.Add(qId);
        }

        var half = Math.Round(maxScore / 2m, 2);
        var second = maxScore - half;
        var quiz = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"Quiz Tu Luan {tag}",
            selectionMode = "MANUAL",
            showResultPolicy = "IMMEDIATE",
            showCorrectAnswers = false,
            maxScore,
            durationMinutes = 30,
            maxAttempts = 1,
            questions = new[]
            {
                new { questionId = qIds[0], position = 1, maxPoints = half },
                new { questionId = qIds[1], position = 2, maxPoints = second }
            }
        }));
        var quizId = quiz.GetProperty("id").GetGuid();
        await ReadJsonAsync(await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null));

        var start = await ReadJsonAsync(await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null));
        var attemptId = start.GetProperty("attemptId").GetGuid();
        var sessionToken = start.GetProperty("sessionToken").GetString()!;
        var snaps = start.GetProperty("questions").EnumerateArray().ToList();

        var saveReq = new HttpRequestMessage(HttpMethod.Patch, $"/api/v1/attempts/{attemptId}/answers");
        saveReq.Headers.Add("X-Exam-Session", sessionToken);
        saveReq.Content = JsonContent.Create(new
        {
            answers = snaps.Select(s => new
            {
                snapshotId = s.GetProperty("id").GetGuid(),
                selectedOptionIds = Array.Empty<Guid>(),
                textAnswer = "Tra loi tu luan",
                clientSeq = 1
            }).ToArray()
        });
        (await student.SendAsync(saveReq)).EnsureSuccessStatusCode();

        var submit = await ReadJsonAsync(await student.PostAsync($"/api/v1/attempts/{attemptId}/submit", null));
        Assert.True(submit.GetProperty("needsManualGrading").GetBoolean());

        var queue = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/quizzes/{quizId}/manual-grading"));
        var answerIds = queue.EnumerateArray()
            .Where(r => r.GetProperty("attempt_id").GetGuid() == attemptId)
            .Select(r => r.GetProperty("answer_id").GetGuid())
            .ToList();
        Assert.Equal(2, answerIds.Count);

        return (quizId, attemptId, answerIds);
    }

    [Fact]
    public async Task AfterGrading_SimpleHomework_SendsOnce_SkipsUnchanged_SendsUpdateOnScoreOrFeedbackChange()
    {
        var (teacher, teacherId, student, studentId, classId) = await SetupClassAsync(factory, "gn1");
        var (asgId, subId) = await CreateAndSubmitSimpleHomeworkAsync(teacher, student, classId, "AFTER_GRADING");

        // First grade -> 1 notification ("Đã có điểm")
        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{subId}/grade", new
        {
            score = 8.0m,
            feedback = "Nhan xet 1"
        }));

        var notifs = await GetNotificationsAsync(studentId, "ASSIGNMENT_GRADED");
        Assert.Single(notifs);
        Assert.Contains("Đã có điểm", notifs[0].Title);
        Assert.Empty(await GetNotificationsAsync(teacherId, "ASSIGNMENT_GRADED"));
        var payload = JsonDocument.Parse(notifs[0].Payload).RootElement;
        Assert.Equal(classId, payload.GetProperty("classId").GetGuid());
        Assert.Equal(asgId, payload.GetProperty("assignmentId").GetGuid());
        Assert.Equal("HOMEWORK", payload.GetProperty("assignmentType").GetString());

        // Re-save identical score and feedback -> still 1
        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{subId}/grade", new
        {
            score = 8.0m,
            feedback = "Nhan xet 1"
        }));
        Assert.Single(await GetNotificationsAsync(studentId, "ASSIGNMENT_GRADED"));

        // Change score -> 2 notifications ("đã được cập nhật")
        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{subId}/grade", new
        {
            score = 9.0m,
            feedback = "Nhan xet 1"
        }));
        notifs = await GetNotificationsAsync(studentId, "ASSIGNMENT_GRADED");
        Assert.Equal(2, notifs.Count);
        Assert.Contains("đã được cập nhật", notifs[1].Title);

        // Change feedback only -> 3 notifications ("đã được cập nhật")
        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{subId}/grade", new
        {
            score = 9.0m,
            feedback = "Nhan xet moi"
        }));
        notifs = await GetNotificationsAsync(studentId, "ASSIGNMENT_GRADED");
        Assert.Equal(3, notifs.Count);
        Assert.Contains("đã được cập nhật", notifs[2].Title);
    }

    [Fact]
    public async Task ManualPolicy_SendsOnlyWhenPublished()
    {
        var (teacher, _, student, studentId, classId) = await SetupClassAsync(factory, "gn2");
        var (_, subId) = await CreateAndSubmitSimpleHomeworkAsync(teacher, student, classId, "MANUAL");

        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{subId}/grade", new
        {
            score = 8.0m,
            feedback = "Chua cong bo",
            publishGrades = false
        }));
        Assert.Empty(await GetNotificationsAsync(studentId, "ASSIGNMENT_GRADED"));

        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{subId}/grade", new
        {
            score = 8.0m,
            feedback = "Chua cong bo",
            publishGrades = true
        }));
        var notifs = await GetNotificationsAsync(studentId, "ASSIGNMENT_GRADED");
        Assert.Single(notifs);
        Assert.Contains("Đã có điểm", notifs[0].Title);
    }

    [Fact]
    public async Task NeverAndAfterClose_RespectPolicyBeforeSending()
    {
        var (teacher, _, student, studentId, classId) = await SetupClassAsync(factory, "gn3");

        var (_, neverSubId) = await CreateAndSubmitSimpleHomeworkAsync(teacher, student, classId, "NEVER");
        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{neverSubId}/grade", new
        {
            score = 7.0m,
            feedback = "NEVER",
            publishGrades = true
        }));

        var (_, afterCloseSubId) = await CreateAndSubmitSimpleHomeworkAsync(
            teacher, student, classId, "AFTER_CLOSE", 10m, DateTimeOffset.UtcNow.AddHours(1));
        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{afterCloseSubId}/grade", new
        {
            score = 8.0m,
            feedback = "AFTER_CLOSE",
            publishGrades = true
        }));

        Assert.Empty(await GetNotificationsAsync(studentId, "ASSIGNMENT_GRADED"));

        // Separate AFTER_CLOSE assignment that is already closed before grading -> 1 notification
        var (closedAfterCloseId, closedAfterCloseSubId) = await CreateAndSubmitSimpleHomeworkAsync(
            teacher, student, classId, "AFTER_CLOSE", 10m, DateTimeOffset.UtcNow.AddHours(1), "HW Closed");
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ClassroomDbContext>();
            var asg = await db.Assignments.FirstAsync(a => a.Id == closedAfterCloseId);
            asg.Status = "CLOSED";
            asg.CloseAt = DateTimeOffset.UtcNow.AddMinutes(-5);
            await db.SaveChangesAsync();
        }

        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{closedAfterCloseSubId}/grade", new
        {
            score = 8.0m,
            feedback = "AFTER_CLOSE CLOSED",
            publishGrades = true
        }));
        var notifs = await GetNotificationsAsync(studentId, "ASSIGNMENT_GRADED");
        Assert.Single(notifs);
        Assert.Equal(closedAfterCloseId, JsonDocument.Parse(notifs[0].Payload).RootElement.GetProperty("assignmentId").GetGuid());
    }

    [Fact]
    public async Task QuestionBasedAssignment_SendsOnlyWhenAllQuestionsGraded()
    {
        var (teacher, _, student, studentId, classId) = await SetupClassAsync(factory, "gn4");

        var asg = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = "Bai 2 cau tu luan",
            assignmentType = "HOMEWORK",
            maxScore = 10,
            status = "DRAFT",
            publishGradesPolicy = "AFTER_GRADING"
        }));
        var asgId = asg.GetProperty("id").GetGuid();

        var synced = await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/assignments/{asgId}/questions", new
        {
            questions = new[]
            {
                new { position = 1, questionType = "ESSAY", content = "Cau 1", maxPoints = 5 },
                new { position = 2, questionType = "ESSAY", content = "Cau 2", maxPoints = 5 }
            }
        }));
        var q1Id = synced.GetProperty("questions")[0].GetProperty("id").GetGuid();
        var q2Id = synced.GetProperty("questions")[1].GetProperty("id").GetGuid();

        await ReadJsonAsync(await teacher.PatchAsJsonAsync($"/api/v1/assignments/{asgId}", new
        {
            title = "Bai 2 cau tu luan",
            maxScore = 10,
            status = "PUBLISHED",
            publishGradesPolicy = "AFTER_GRADING",
            rowVersion = synced.GetProperty("rowVersion").GetInt32()
        }));

        var sub = await ReadJsonAsync(await student.PostAsJsonAsync($"/api/v1/assignments/{asgId}/submit-answers", new
        {
            answers = new[]
            {
                new { assignmentQuestionId = q1Id, textAnswer = "Tra loi 1", clientSeq = 1 },
                new { assignmentQuestionId = q2Id, textAnswer = "Tra loi 2", clientSeq = 1 }
            }
        }));
        var subId = sub.GetProperty("id").GetGuid();

        var overview = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/assignments/{asgId}/overview"));
        var answerIds = overview.GetProperty("students")[0]
            .GetProperty("latestSubmission")
            .GetProperty("answers")
            .EnumerateArray()
            .Select(a => a.GetProperty("id").GetGuid())
            .ToList();
        Assert.Equal(2, answerIds.Count);

        // Partial grade (1 of 2 questions) -> 0 notifications
        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{subId}/grade-answers", new
        {
            answers = new[] { new { submissionAnswerId = answerIds[0], awardedPoints = 4m, feedback = "On" } },
            publishGrades = false
        }));
        Assert.Empty(await GetNotificationsAsync(studentId, "ASSIGNMENT_GRADED"));

        // Finish grading question 2 and publish -> 1 notification
        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{subId}/grade-answers", new
        {
            answers = new[] { new { submissionAnswerId = answerIds[1], awardedPoints = 3m, feedback = "Kha" } },
            publishGrades = true
        }));
        var notifs = await GetNotificationsAsync(studentId, "ASSIGNMENT_GRADED");
        Assert.Single(notifs);
        Assert.Contains("Đã có điểm", notifs[0].Title);
    }

    [Fact]
    public async Task QuizManualGrading_SendsWhenAllManualGraded_AndNeverWhenVoid()
    {
        var (teacher, teacherId, student, studentId, classId) = await SetupClassAsync(factory, "gn5");

        // Normal attempt: 2 essay questions
        var (quizId, attemptId, answerIds) = await CreateAndSubmitTwoEssayQuizAsync(teacher, student, classId, 10m);

        await ReadJsonAsync(await teacher.PatchAsJsonAsync(
            $"/api/v1/attempts/{attemptId}/answers/{answerIds[0]}/grade",
            new { awardedPoints = 4m, feedback = "Cau 1 tot" }));
        Assert.Empty(await GetNotificationsAsync(studentId, "QUIZ_GRADED"));

        await ReadJsonAsync(await teacher.PatchAsJsonAsync(
            $"/api/v1/attempts/{attemptId}/answers/{answerIds[1]}/grade",
            new { awardedPoints = 5m, feedback = "Cau 2 tot" }));

        var notifs = await GetNotificationsAsync(studentId, "QUIZ_GRADED");
        Assert.Single(notifs);
        Assert.Contains("Đã có điểm", notifs[0].Title);
        Assert.Empty(await GetNotificationsAsync(teacherId, "QUIZ_GRADED"));
        var payload = JsonDocument.Parse(notifs[0].Payload).RootElement;
        Assert.Equal(classId, payload.GetProperty("classId").GetGuid());
        Assert.Equal(quizId, payload.GetProperty("quizId").GetGuid());
        Assert.Equal(attemptId, payload.GetProperty("attemptId").GetGuid());

        // VOID attempt: grading both essay questions must send 0 notifications
        var (_, voidAttemptId, voidAnswerIds) = await CreateAndSubmitTwoEssayQuizAsync(teacher, student, classId, 10m);
        await ReadJsonAsync(await teacher.PatchAsJsonAsync(
            $"/api/v1/attempts/{voidAttemptId}/decision",
            new { decision = "VOID", reason = "Vi pham quy che" }));

        await ReadJsonAsync(await teacher.PatchAsJsonAsync(
            $"/api/v1/attempts/{voidAttemptId}/answers/{voidAnswerIds[0]}/grade",
            new { awardedPoints = 2m, feedback = "Void 1" }));
        await ReadJsonAsync(await teacher.PatchAsJsonAsync(
            $"/api/v1/attempts/{voidAttemptId}/answers/{voidAnswerIds[1]}/grade",
            new { awardedPoints = 3m, feedback = "Void 2" }));

        Assert.Single(await GetNotificationsAsync(studentId, "QUIZ_GRADED"));
    }

    [Fact]
    public async Task NotificationsNeverContainScoreOrFeedback()
    {
        var (teacher, _, student, studentId, classId) = await SetupClassAsync(factory, "gn6");
        var forbiddenTokens = new[]
        {
            "7.37", "7,37", "13.75", "13,75",
            "BI_MAT_NHAN_XET_XYZ987", "CHI_TIET_BI_MAT_Q1"
        };

        // Simple homework
        var (_, hwSubId) = await CreateAndSubmitSimpleHomeworkAsync(teacher, student, classId, "AFTER_GRADING", maxScore: 13.75m);
        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{hwSubId}/grade", new
        {
            score = 7.37m,
            feedback = "BI_MAT_NHAN_XET_XYZ987"
        }));

        // Quiz with 2 essay questions
        var (_, attemptId, answerIds) = await CreateAndSubmitTwoEssayQuizAsync(teacher, student, classId, 13.75m);
        await ReadJsonAsync(await teacher.PatchAsJsonAsync(
            $"/api/v1/attempts/{attemptId}/answers/{answerIds[0]}/grade",
            new { awardedPoints = 3.37m, feedback = "CHI_TIET_BI_MAT_Q1" }));
        await ReadJsonAsync(await teacher.PatchAsJsonAsync(
            $"/api/v1/attempts/{attemptId}/answers/{answerIds[1]}/grade",
            new { awardedPoints = 4.00m, feedback = "BI_MAT_NHAN_XET_XYZ987" }));

        var allNotifs = await GetNotificationsAsync(studentId);
        Assert.Equal(2, allNotifs.Count);

        foreach (var n in allNotifs)
        {
            foreach (var token in forbiddenTokens)
            {
                Assert.DoesNotContain(token, n.Title, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain(token, n.Body, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain(token, n.Payload, StringComparison.OrdinalIgnoreCase);
            }
        }
    }

    [Fact]
    public async Task NotificationSenderException_DoesNotFailGradingOrLoseScore()
    {
        await using var failingFactory = factory.WithWebHostBuilder(builder =>
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<INotificationSender>();
                services.AddScoped<INotificationSender, ThrowingNotificationSender>();
            }));

        var (teacher, _, student, _, classId) = await SetupClassAsync(failingFactory, "gn7");

        // 1. GradeSubmissionAsync
        var (_, simpleSubId) = await CreateAndSubmitSimpleHomeworkAsync(teacher, student, classId, "AFTER_GRADING");
        var resSimple = await teacher.PutAsJsonAsync($"/api/v1/submissions/{simpleSubId}/grade", new
        {
            score = 8.25m,
            feedback = "Van luu diem"
        });
        Assert.Equal(HttpStatusCode.OK, resSimple.StatusCode);
        Assert.Equal(8.25m, (await ReadJsonAsync(resSimple)).GetProperty("score").GetDecimal());

        // 2. GradeSubmissionAnswersAsync
        var asg = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = "Essay outage",
            assignmentType = "HOMEWORK",
            maxScore = 10,
            status = "DRAFT",
            publishGradesPolicy = "AFTER_GRADING"
        }));
        var asgId = asg.GetProperty("id").GetGuid();
        var synced = await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/assignments/{asgId}/questions", new
        {
            questions = new[] { new { position = 1, questionType = "ESSAY", content = "Cau 1", maxPoints = 10 } }
        }));
        var qId = synced.GetProperty("questions")[0].GetProperty("id").GetGuid();
        await ReadJsonAsync(await teacher.PatchAsJsonAsync($"/api/v1/assignments/{asgId}", new
        {
            title = "Essay outage",
            maxScore = 10,
            status = "PUBLISHED",
            publishGradesPolicy = "AFTER_GRADING",
            rowVersion = synced.GetProperty("rowVersion").GetInt32()
        }));
        var sub = await ReadJsonAsync(await student.PostAsJsonAsync($"/api/v1/assignments/{asgId}/submit-answers", new
        {
            answers = new[] { new { assignmentQuestionId = qId, textAnswer = "Bai lam", clientSeq = 1 } }
        }));
        var subId = sub.GetProperty("id").GetGuid();
        var ov = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/assignments/{asgId}/overview"));
        var ansId = ov.GetProperty("students")[0].GetProperty("latestSubmission").GetProperty("answers")[0].GetProperty("id").GetGuid();

        var resAnswers = await teacher.PutAsJsonAsync($"/api/v1/submissions/{subId}/grade-answers", new
        {
            answers = new[] { new { submissionAnswerId = ansId, awardedPoints = 7.5m, feedback = "Tot" } },
            publishGrades = true
        });
        Assert.Equal(HttpStatusCode.OK, resAnswers.StatusCode);
        Assert.Equal(7.5m, (await ReadJsonAsync(resAnswers)).GetProperty("score").GetDecimal());

        // 3. GradeManualAnswerAsync
        var (_, attemptId, quizAnsIds) = await CreateAndSubmitTwoEssayQuizAsync(teacher, student, classId, 10m);
        await ReadJsonAsync(await teacher.PatchAsJsonAsync(
            $"/api/v1/attempts/{attemptId}/answers/{quizAnsIds[0]}/grade",
            new { awardedPoints = 4m, feedback = "OK" }));
        var resQuiz = await teacher.PatchAsJsonAsync(
            $"/api/v1/attempts/{attemptId}/answers/{quizAnsIds[1]}/grade",
            new { awardedPoints = 5m, feedback = "OK" });
        Assert.Equal(HttpStatusCode.OK, resQuiz.StatusCode);
        Assert.Equal(9m, (await ReadJsonAsync(resQuiz)).GetProperty("finalScore").GetDecimal());
    }
}
