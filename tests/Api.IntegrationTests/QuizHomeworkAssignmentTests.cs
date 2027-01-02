using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.Exam.Infrastructure;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class QuizHomeworkAssignmentTests(TestWebAppFactory factory)
{
    [Fact]
    public async Task CreateQuizHomework_ExcludesFromExamLists_AndBlocksPublishWithZeroQuestions()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qh_crt_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qh_crt_s_{tag}@gmail.com");
        var (classId, _, _) = await SetupClassTopicAndQuestionAsync(teacher, student, tag);

        var createRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = $"Bài tập trắc nghiệm {tag}",
            description = "Ôn tập bài cũ",
            assignmentType = "QUIZ_HOMEWORK",
            maxScore = 10m,
            showAnswersAfterSubmit = true
        });
        Assert.Equal(HttpStatusCode.Created, createRes.StatusCode);
        var created = await createRes.Content.ReadFromJsonAsync<JsonElement>();
        var assignmentId = created.GetProperty("id").GetGuid();
        var linkedQuizId = created.GetProperty("linkedQuizId").GetGuid();
        Assert.Equal("QUIZ_HOMEWORK", created.GetProperty("assignmentType").GetString());
        Assert.Equal("DRAFT", created.GetProperty("status").GetString());

        // DB state: linked quiz has Purpose=HOMEWORK, DRAFT, 0 supervision, null duration & maxAttempts
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ExamDbContext>();
            var conn = db.Database.GetDbConnection();
            var qRow = await conn.QuerySingleAsync<(string Purpose, string Status, int? Duration, int? MaxAttempts, bool AnySup, bool HasPwd, bool ShowCorrect)>(
                """
                SELECT purpose AS Purpose,
                       status AS Status,
                       duration_minutes AS Duration,
                       max_attempts AS MaxAttempts,
                       (require_fullscreen OR track_focus_loss OR block_clipboard OR detect_dev_tools OR track_resize_anomaly OR prevent_screenshot) AS AnySup,
                       (access_password_hash IS NOT NULL) AS HasPwd,
                       show_correct_answers AS ShowCorrect
                FROM quizzes
                WHERE id = @QuizId;
                """,
                new { QuizId = linkedQuizId });

            Assert.Equal("HOMEWORK", qRow.Purpose);
            Assert.Equal("DRAFT", qRow.Status);
            Assert.Null(qRow.Duration);
            Assert.Null(qRow.MaxAttempts);
            Assert.False(qRow.AnySup);
            Assert.False(qRow.HasPwd);
            Assert.True(qRow.ShowCorrect);
        }

        // Must NOT appear in Exam lists
        var examsHubText = await (await teacher.GetAsync($"/api/v1/teacher/exams?classId={classId}")).Content.ReadAsStringAsync();
        Assert.DoesNotContain(linkedQuizId.ToString(), examsHubText);

        var quizzesGlobalText = await (await teacher.GetAsync($"/api/v1/quizzes?classId={classId}")).Content.ReadAsStringAsync();
        Assert.DoesNotContain(linkedQuizId.ToString(), quizzesGlobalText);

        var classQuizzesText = await (await teacher.GetAsync($"/api/v1/classes/{classId}/quizzes")).Content.ReadAsStringAsync();
        Assert.DoesNotContain(linkedQuizId.ToString(), classQuizzesText);

        // Appears in class assignments list
        var assignList = await teacher.GetFromJsonAsync<JsonElement>($"/api/v1/classes/{classId}/assignments");
        Assert.Contains(assignList.EnumerateArray(), x => x.GetProperty("id").GetGuid() == assignmentId);

        // Cannot publish with 0 questions -> 400 BadRequest
        var emptyPubRes = await teacher.PostAsync($"/api/v1/assignments/{assignmentId}/publish", null);
        Assert.Equal(HttpStatusCode.BadRequest, emptyPubRes.StatusCode);
    }

    [Fact]
    public async Task QuizHomework_PublishAttemptGradeRevokeLifecycle_WorksAndRespectsActiveAttemptLock()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qh_lc_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qh_lc_s_{tag}@gmail.com");
        var (classId, topicId, _) = await SetupClassTopicAndQuestionAsync(teacher, student, tag);

        // Create QUIZ_HOMEWORK
        var createRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = $"Homework Lifecycle {tag}",
            description = "Làm hết câu hỏi",
            assignmentType = "QUIZ_HOMEWORK",
            maxScore = 10m,
            showAnswersAfterSubmit = true
        });
        createRes.EnsureSuccessStatusCode();
        var created = await createRes.Content.ReadFromJsonAsync<JsonElement>();
        var assignmentId = created.GetProperty("id").GetGuid();
        var linkedQuizId = created.GetProperty("linkedQuizId").GetGuid();

        // Commit 1 question via Hybrid import commit directly into linkedQuizId (DRAFT)
        var commitRes = await teacher.PostAsJsonAsync("/api/v1/questions/import/commit", new
        {
            classId,
            quizId = linkedQuizId,
            items = new object[]
            {
                new
                {
                    content = $"Thủ đô của Việt Nam là gì? ({tag})",
                    questionType = "SINGLE",
                    difficulty = 1,
                    options = new[]
                    {
                        new { label = "A", content = "Hà Nội", isCorrect = true },
                        new { label = "B", content = "Đà Nẵng", isCorrect = false },
                    },
                    explanation = "Hà Nội là thủ đô.",
                    topicIds = new[] { topicId },
                }
            }
        });
        Assert.Equal(HttpStatusCode.Created, commitRes.StatusCode);
        var importedQId = (await commitRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("questionIds")[0].GetGuid();

        // Set question points to match maxScore=10 on the DRAFT linkedQuiz
        var previewJson = await teacher.GetFromJsonAsync<JsonElement>($"/api/v1/quizzes/{linkedQuizId}/preview");
        var rv = previewJson.GetProperty("quiz").GetProperty("rowVersion").GetInt32();
        var updateDraftQuiz = await teacher.PatchAsJsonAsync($"/api/v1/quizzes/{linkedQuizId}", new
        {
            title = $"Homework Lifecycle {tag}",
            description = "Làm hết câu hỏi",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = importedQId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = (int?)null,
            maxAttempts = (int?)null,
            openAt = (DateTimeOffset?)null,
            closeAt = (DateTimeOffset?)null,
            strictClose = false,
            shuffleQuestions = false,
            shuffleOptions = false,
            showResultPolicy = "IMMEDIATE",
            showCorrectAnswers = true,
            showAnswersAfterSubmit = true,
            maxViolations = 5,
            autoSubmitOnLimit = false,
            rowVersion = rv,
        });
        updateDraftQuiz.EnsureSuccessStatusCode();

        // Publish Assignment -> syncs BOTH Assignment and LinkedQuiz to PUBLISHED
        var pubRes = await teacher.PostAsync($"/api/v1/assignments/{assignmentId}/publish", null);
        Assert.Equal(HttpStatusCode.OK, pubRes.StatusCode);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ExamDbContext>();
            var conn = db.Database.GetDbConnection();
            var statuses = await conn.QuerySingleAsync<(string AStatus, string QStatus)>(
                """
                SELECT a.status AS AStatus, q.status AS QStatus
                FROM assignments a
                JOIN quizzes q ON q.id = a.linked_quiz_id
                WHERE a.id = @AssignmentId;
                """,
                new { AssignmentId = assignmentId });
            Assert.Equal("PUBLISHED", statuses.AStatus);
            Assert.Equal("PUBLISHED", statuses.QStatus);
        }

        // Edit while PUBLISHED must fail with 409 MUST_REVOKE_TO_DRAFT on both Assignment & LinkedQuiz
        var editPublishedAssign = await teacher.PatchAsJsonAsync($"/api/v1/assignments/{assignmentId}", new
        {
            title = "Should Fail",
            instructions = "x",
            maxScore = 10m,
            status = "PUBLISHED",
            rowVersion = 1,
        });
        Assert.Equal(HttpStatusCode.Conflict, editPublishedAssign.StatusCode);
        Assert.Contains("MUST_REVOKE_TO_DRAFT", await editPublishedAssign.Content.ReadAsStringAsync());

        var editPublishedQuiz = await teacher.PatchAsJsonAsync($"/api/v1/quizzes/{linkedQuizId}", new
        {
            title = "Should Fail",
            selectionMode = "MANUAL",
            maxScore = 10m,
            durationMinutes = (int?)null,
            maxAttempts = (int?)null,
            strictClose = false,
            showResultPolicy = "IMMEDIATE",
            showCorrectAnswers = true,
            maxViolations = 5,
            autoSubmitOnLimit = false,
            rowVersion = rv + 2,
        });
        Assert.Equal(HttpStatusCode.Conflict, editPublishedQuiz.StatusCode);
        Assert.Contains("MUST_REVOKE_TO_DRAFT", await editPublishedQuiz.Content.ReadAsStringAsync());

        // Student sees homework in assignment list and starts attempt without password/supervision
        var stuDetail = await student.GetFromJsonAsync<JsonElement>($"/api/v1/assignments/{assignmentId}/my-work");
        Assert.Equal("QUIZ_HOMEWORK", stuDetail.GetProperty("assignment").GetProperty("assignmentType").GetString());

        var startRes = await student.PostAsync($"/api/v1/quizzes/{linkedQuizId}/attempts", null);
        Assert.Equal(HttpStatusCode.OK, startRes.StatusCode);
        var attemptState = await startRes.Content.ReadFromJsonAsync<JsonElement>();
        var attemptId = attemptState.GetProperty("attemptId").GetGuid();
        var sessionToken = attemptState.GetProperty("sessionToken").GetString()!;
        Assert.Equal("HOMEWORK", attemptState.GetProperty("purpose").GetString());
        Assert.False(attemptState.GetProperty("hasTimeLimit").GetBoolean());
        var sup = attemptState.GetProperty("supervision");
        Assert.False(sup.GetProperty("requireFullscreen").GetBoolean());
        Assert.False(sup.GetProperty("preventScreenshot").GetBoolean());

        // While IN_PROGRESS, revoke MUST return 409 ASSIGNMENT_HAS_ACTIVE_ATTEMPTS
        var blockedRevoke = await teacher.PostAsync($"/api/v1/assignments/{assignmentId}/revoke", null);
        Assert.Equal(HttpStatusCode.Conflict, blockedRevoke.StatusCode);
        Assert.Contains("ASSIGNMENT_HAS_ACTIVE_ATTEMPTS", await blockedRevoke.Content.ReadAsStringAsync());

        // Student answers & submits -> auto graded 10/10 + shows correct answer/explanation + enqueues AI job
        var snap = attemptState.GetProperty("questions")[0];
        var snapId = snap.GetProperty("id").GetGuid();
        var correctOptId = snap.GetProperty("optionsSnapshot").EnumerateArray()
            .First(o => o.GetProperty("content").GetString() == "Hà Nội")
            .GetProperty("id").GetGuid();

        var submitRes = await student.PostAsJsonAsync($"/api/v1/attempts/{attemptId}/submit", new
        {
            sessionToken,
            finalAnswers = new[]
            {
                new { snapshotId = snapId, selectedOptionIds = new[] { correctOptId }, clientSeq = 1 }
            }
        });
        Assert.Equal(HttpStatusCode.OK, submitRes.StatusCode);
        var receipt = await submitRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(10m, receipt.GetProperty("finalScore").GetDecimal());

        var resultRes = await student.GetFromJsonAsync<JsonElement>($"/api/v1/attempts/{attemptId}/result");
        Assert.Equal("HOMEWORK", resultRes.GetProperty("purpose").GetString());
        Assert.Equal(10m, resultRes.GetProperty("finalScore").GetDecimal());
        Assert.Contains("Hà Nội là thủ đô.", resultRes.GetRawText());
        Assert.NotEqual(JsonValueKind.Null, resultRes.GetProperty("items")[0].GetProperty("correctOptionIds").ValueKind);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ExamDbContext>();
            var conn = db.Database.GetDbConnection();
            var aiJobs = await conn.ExecuteScalarAsync<int>(
                "SELECT COUNT(*) FROM ai_analysis_jobs WHERE attempt_id = @AttemptId;",
                new { AttemptId = attemptId });
            Assert.True(aiJobs >= 1);
        }

        // Now revoke succeeds -> both Assignment and LinkedQuiz back to DRAFT, and teacher can update title
        var okRevoke = await teacher.PostAsync($"/api/v1/assignments/{assignmentId}/revoke", null);
        Assert.Equal(HttpStatusCode.OK, okRevoke.StatusCode);

        var afterRevokeAssign = await teacher.GetFromJsonAsync<JsonElement>($"/api/v1/assignments/{assignmentId}");
        var afterRevokeQuiz = await teacher.GetFromJsonAsync<JsonElement>($"/api/v1/quizzes/{linkedQuizId}");
        Assert.Equal("DRAFT", afterRevokeAssign.GetProperty("assignment").GetProperty("status").GetString());
        Assert.Equal("DRAFT", afterRevokeQuiz.GetProperty("quiz").GetProperty("status").GetString());

        var aRv = afterRevokeAssign.GetProperty("assignment").GetProperty("rowVersion").GetInt32();
        var editDraftOk = await teacher.PatchAsJsonAsync($"/api/v1/assignments/{assignmentId}", new
        {
            title = $"Homework Updated {tag}",
            instructions = "Đã sửa sau thu hồi",
            maxScore = 10m,
            status = "DRAFT",
            rowVersion = aRv,
        });
        Assert.Equal(HttpStatusCode.OK, editDraftOk.StatusCode);
    }

    [Fact]
    public async Task QuizHomework_EnforcesCrossTeacher403_AndWritesAdminAuditLogs()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qh_aud_t_{tag}@gmail.com", "TEACHER");
        var (otherTeacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qh_aud_o_{tag}@gmail.com", "TEACHER");
        var (admin, adminId, _, _) = await factory.CreateAuthenticatedClientAsync($"qh_aud_a_{tag}@gmail.com", "ADMIN");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qh_aud_s_{tag}@gmail.com");
        var (classId, _, questionId) = await SetupClassTopicAndQuestionAsync(teacher, student, tag);

        // Other teacher forbidden (403)
        var otherCreate = await otherTeacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = $"Forbidden {tag}",
            assignmentType = "QUIZ_HOMEWORK",
            maxScore = 10m,
        });
        Assert.Equal(HttpStatusCode.Forbidden, otherCreate.StatusCode);

        // ADMIN creates, publishes, and revokes on teacher's foreign class -> succeeds & logs audit_logs
        var admCreate = await admin.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = $"Admin Homework {tag}",
            assignmentType = "QUIZ_HOMEWORK",
            maxScore = 10m,
            questions = new[] { new { questionId, position = 1, maxPoints = 10m } },
        });
        Assert.Equal(HttpStatusCode.Created, admCreate.StatusCode);
        var assignId = (await admCreate.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var admPub = await admin.PostAsync($"/api/v1/assignments/{assignId}/publish", null);
        Assert.Equal(HttpStatusCode.OK, admPub.StatusCode);

        var admRevoke = await admin.PostAsync($"/api/v1/assignments/{assignId}/revoke", null);
        Assert.Equal(HttpStatusCode.OK, admRevoke.StatusCode);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ExamDbContext>();
            var conn = db.Database.GetDbConnection();
            var actions = (await conn.QueryAsync<string>(
                """
                SELECT action
                FROM audit_logs
                WHERE actor_user_id = @AdminId
                  AND target_id = @TargetId;
                """,
                new { AdminId = adminId, TargetId = assignId.ToString() })).ToHashSet();

            Assert.Contains("ASSIGNMENT_CREATED", actions);
            Assert.Contains("ASSIGNMENT_PUBLISHED", actions);
            Assert.Contains("ASSIGNMENT_REVOKED", actions);
        }
    }

    private static async Task<(Guid ClassId, Guid TopicId, Guid QuestionId)> SetupClassTopicAndQuestionAsync(
        HttpClient teacher,
        HttpClient student,
        string tag)
    {
        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Homework Class {tag}"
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
            name = $"QHTopic-{tag}",
            slug = $"qh-topic-{tag}",
            sortOrder = 1
        });
        tRes.EnsureSuccessStatusCode();
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "SINGLE",
            content = $"1 + 1 = ? ({tag})",
            explanation = "1 + 1 = 2",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "2", isCorrect = true, position = 1 },
                new { label = "B", content = "3", isCorrect = false, position = 2 },
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        qRes.EnsureSuccessStatusCode();
        var qId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        return (classId, topicId, qId);
    }
}
