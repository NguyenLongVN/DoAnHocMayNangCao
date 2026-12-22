using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Modules.Classroom.Infrastructure.Configurations;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class RbacAndSecurityAuditTests(TestWebAppFactory factory)
{
    [Fact]
    public async Task PureStudent_CannotReadOrWriteQuestions_Returns403()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qb_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qb_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Math Class {tag}"
        });
        clsRes.EnsureSuccessStatusCode();
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;

        var joinRes = await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });
        joinRes.EnsureSuccessStatusCode();

        var topicRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"Topic-{tag}",
            slug = $"topic-qb-{tag}"
        });
        topicRes.EnsureSuccessStatusCode();
        var topicId = (await topicRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var getRes = await student.GetAsync($"/api/v1/questions?subjectId={SubjectConfiguration.MathSubjectId}");
        Assert.Equal(HttpStatusCode.Forbidden, getRes.StatusCode);

        var postRes = await student.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            type = "SINGLE",
            content = "Student hacked question?",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "1", isCorrect = true, position = 1 },
                new { label = "B", content = "2", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        Assert.Equal(HttpStatusCode.Forbidden, postRes.StatusCode);
    }

    [Fact]
    public async Task StudentWithFakeClass_CannotPatchTopicOrDeletePrerequisite_Returns403()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"adm_{tag}@gmail.com", "ADMIN");
        var (studentFakeTeacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"fake_{tag}@gmail.com");

        // A student cannot become a teacher by creating a dummy class
        var fakeCls = await studentFakeTeacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Dummy Class {tag}"
        });
        Assert.Equal(HttpStatusCode.Forbidden, fakeCls.StatusCode);

        var t1Res = await admin.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"AdmT1-{tag}",
            slug = $"adm-t1-{tag}"
        });
        t1Res.EnsureSuccessStatusCode();
        var t1 = (await t1Res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var t2Res = await admin.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"AdmT2-{tag}",
            slug = $"adm-t2-{tag}"
        });
        t2Res.EnsureSuccessStatusCode();
        var t2 = (await t2Res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var edgeRes = await admin.PostAsJsonAsync($"/api/v1/topics/{t2}/prerequisites", new
        {
            prerequisiteTopicId = t1
        });
        Assert.Equal(HttpStatusCode.Created, edgeRes.StatusCode);

        // Fake teacher MUST receive 403 on PATCH /topics/{id} and DELETE /topics/{id}/prerequisites/{prereqId}
        var patchRes = await studentFakeTeacher.PatchAsJsonAsync($"/api/v1/topics/{t1}", new
        {
            name = "Hijacked Topic",
            slug = $"hijack-{tag}",
            sortOrder = 99,
            isActive = false
        });
        Assert.Equal(HttpStatusCode.Forbidden, patchRes.StatusCode);

        var delPrereqRes = await studentFakeTeacher.DeleteAsync($"/api/v1/topics/{t2}/prerequisites/{t1}");
        Assert.Equal(HttpStatusCode.Forbidden, delPrereqRes.StatusCode);
    }

    [Fact]
    public async Task TeacherQuestionIsolation_PrivateHiddenFromOtherTeachers_AdminSharedVisible()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"adm_q_{tag}@gmail.com", "ADMIN");
        var (teacherA, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ta_q_{tag}@gmail.com", "TEACHER");
        var (teacherB, _, _, _) = await factory.CreateAuthenticatedClientAsync($"tb_q_{tag}@gmail.com", "TEACHER");

        await teacherA.PostAsJsonAsync("/api/v1/classes", new { subjectId = SubjectConfiguration.CsSubjectId, name = $"CS A {tag}" });
        await teacherB.PostAsJsonAsync("/api/v1/classes", new { subjectId = SubjectConfiguration.CsSubjectId, name = $"CS B {tag}" });

        var tRes = await admin.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"VisTopic-{tag}",
            slug = $"vis-topic-{tag}"
        });
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Teacher A creates PRIVATE question (even if attempting visibility=SHARED, forced PRIVATE)
        var qARes = await teacherA.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            type = "SINGLE",
            content = $"Secret Exam Q {tag}",
            difficulty = 1,
            visibility = "SHARED",
            options = new[]
            {
                new { label = "A", content = "True", isCorrect = true, position = 1 },
                new { label = "B", content = "False", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        qARes.EnsureSuccessStatusCode();
        var qAId = (await qARes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Admin creates SHARED question
        var qAdminRes = await admin.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            type = "SINGLE",
            content = $"Shared Sample Q {tag}",
            difficulty = 1,
            visibility = "SHARED",
            options = new[]
            {
                new { label = "A", content = "Yes", isCorrect = true, position = 1 },
                new { label = "B", content = "No", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        qAdminRes.EnsureSuccessStatusCode();
        var qAdminId = (await qAdminRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var listB = await teacherB.GetFromJsonAsync<JsonElement>($"/api/v1/questions?subjectId={SubjectConfiguration.CsSubjectId}");
        var idsB = listB.EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToHashSet();

        Assert.DoesNotContain(qAId, idsB);
        Assert.Contains(qAdminId, idsB);
    }

    [Fact]
    public async Task ArchivedClass_BlocksAllWritesWith409ClassArchived_ExceptGetAndAdmin()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"adm_ar_{tag}@gmail.com", "ADMIN");
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"t_ar_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"s_ar_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Archive Test {tag}"
        });
        clsRes.EnsureSuccessStatusCode();
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;
        var rowVersion = clsJson.GetProperty("rowVersion").GetInt32();

        await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });

        // Archive the class
        var archRes = await teacher.PatchAsJsonAsync($"/api/v1/classes/{classId}", new
        {
            name = $"Archive Test {tag}",
            description = "Locked",
            status = "ARCHIVED",
            rowVersion
        });
        archRes.EnsureSuccessStatusCode();

        // Teacher POST material -> 409 CLASS_ARCHIVED
        var matRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/materials", new
        {
            title = "Should Fail",
            materialType = "LINK",
            externalUrl = "https://example.com"
        });
        Assert.Equal(HttpStatusCode.Conflict, matRes.StatusCode);
        var matErr = await matRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("CLASS_ARCHIVED", matErr.GetProperty("errorCode").GetString());

        // Teacher POST quiz -> 409 CLASS_ARCHIVED
        var quizRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = "Archived Quiz",
            selectionMode = "MANUAL",
            maxScore = 10,
            durationMinutes = 15
        });
        Assert.Equal(HttpStatusCode.Conflict, quizRes.StatusCode);

        // Teacher POST presign -> 409 CLASS_ARCHIVED
        var presignRes = await teacher.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId,
            purpose = "MATERIAL",
            fileName = "test.pdf",
            contentType = "application/pdf",
            fileSizeBytes = 1024
        });
        Assert.Equal(HttpStatusCode.Conflict, presignRes.StatusCode);

        // GET still works for members
        var getCls = await student.GetAsync($"/api/v1/classes/{classId}");
        Assert.Equal(HttpStatusCode.OK, getCls.StatusCode);

        // ADMIN can unarchive the class
        var updatedArch = await archRes.Content.ReadFromJsonAsync<JsonElement>();
        var archRowVersion = updatedArch.GetProperty("rowVersion").GetInt32();
        var unarchRes = await admin.PatchAsJsonAsync($"/api/v1/classes/{classId}", new
        {
            name = $"Archive Test {tag}",
            description = "Reopened by Admin",
            status = "ACTIVE",
            rowVersion = archRowVersion
        });
        Assert.Equal(HttpStatusCode.OK, unarchRes.StatusCode);
    }

    [Fact]
    public async Task PresignRoleEnforcement_MembersVisibility_And_QueryIdorBlocked()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacherA, _, _, _) = await factory.CreateAuthenticatedClientAsync($"tA_idor_{tag}@gmail.com", "TEACHER");
        var (teacherB, _, _, _) = await factory.CreateAuthenticatedClientAsync($"tB_idor_{tag}@gmail.com", "TEACHER");
        var (studentA, _, _, _) = await factory.CreateAuthenticatedClientAsync($"sA_idor_{tag}@gmail.com");
        var (pendingStudent, _, _, _) = await factory.CreateAuthenticatedClientAsync($"sPend_{tag}@gmail.com");

        // Class A
        var clsARes = await teacherA.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Class A {tag}"
        });
        var clsA = await clsARes.Content.ReadFromJsonAsync<JsonElement>();
        var classAId = clsA.GetProperty("id").GetGuid();
        var joinA = clsA.GetProperty("joinCode").GetString()!;

        await studentA.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = joinA });

        // Enable require_approval on Class A so pendingStudent becomes PENDING
        await teacherA.PatchAsJsonAsync($"/api/v1/classes/{classAId}", new
        {
            name = $"Class A {tag}",
            status = "ACTIVE",
            rowVersion = clsA.GetProperty("rowVersion").GetInt32(),
            settings = new { require_approval = true }
        });
        await pendingStudent.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = joinA });

        // Class B (Teacher B only)
        var clsBRes = await teacherB.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Class B {tag}"
        });
        var classBId = (await clsBRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // 1. Presign purpose role check: TEACHER cannot request SUBMISSION, STUDENT cannot request MATERIAL
        var tSubPresign = await teacherA.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId = classAId,
            purpose = "SUBMISSION",
            fileName = "hw.pdf",
            contentType = "application/pdf",
            fileSizeBytes = 1024
        });
        Assert.Equal(HttpStatusCode.Forbidden, tSubPresign.StatusCode);

        var sMatPresign = await studentA.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId = classAId,
            purpose = "MATERIAL",
            fileName = "lec.pdf",
            contentType = "application/pdf",
            fileSizeBytes = 1024
        });
        Assert.Equal(HttpStatusCode.Forbidden, sMatPresign.StatusCode);

        // 2. Members list: student sees only ACTIVE, teacher sees PENDING too
        var studentMembers = await studentA.GetFromJsonAsync<JsonElement>($"/api/v1/classes/{classAId}/members");
        Assert.DoesNotContain(studentMembers.EnumerateArray(), m => m.GetProperty("status").GetString() == "PENDING");

        var teacherMembers = await teacherA.GetFromJsonAsync<JsonElement>($"/api/v1/classes/{classAId}/members");
        Assert.Contains(teacherMembers.EnumerateArray(), m => m.GetProperty("status").GetString() == "PENDING");

        // 3. Query-param IDOR bypass check: Teacher B tries accessing Class A assignment with ?classId={classBId}
        var assignRes = await teacherA.PostAsJsonAsync($"/api/v1/classes/{classAId}/assignments", new
        {
            title = "Secret Assignment",
            maxScore = 10
        });
        assignRes.EnsureSuccessStatusCode();
        var assignId = (await assignRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var idorPatch = await teacherB.PatchAsJsonAsync($"/api/v1/assignments/{assignId}?classId={classBId}", new
        {
            title = "Hijacked",
            maxScore = 10,
            status = "PUBLISHED",
            rowVersion = 1
        });
        Assert.Equal(HttpStatusCode.Forbidden, idorPatch.StatusCode);
    }

    [Fact]
    public async Task AttemptResult_HidesScoresForAfterCloseAndManual_AndHidesAnswersWhenDisabled()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"res_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"res_s_{tag}@gmail.com");

        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Result Policy {tag}"
        });
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;
        await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });

        var tRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"ResTopic-{tag}",
            slug = $"res-topic-{tag}"
        });
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            type = "SINGLE",
            content = "5 + 5 = ?",
            explanation = "Secret explanation",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "10", isCorrect = true, position = 1 },
                new { label = "B", content = "11", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        var qId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Case 1: AFTER_CLOSE with closeAt in the future -> score hidden before close
        var q1Res = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"AfterClose Quiz {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            closeAt = DateTimeOffset.UtcNow.AddHours(2),
            showResultPolicy = "AFTER_CLOSE",
            showCorrectAnswers = false
        });
        var quiz1Id = (await q1Res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await teacher.PostAsync($"/api/v1/quizzes/{quiz1Id}/publish", null);

        var att1Res = await student.PostAsync($"/api/v1/quizzes/{quiz1Id}/attempts", null);
        var att1Id = (await att1Res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("attemptId").GetGuid();
        await student.PostAsync($"/api/v1/attempts/{att1Id}/submit", null);

        var hiddenBeforeClose = await student.GetFromJsonAsync<JsonElement>($"/api/v1/attempts/{att1Id}/result");
        Assert.True(hiddenBeforeClose.GetProperty("resultsHidden").GetBoolean());
        Assert.False(hiddenBeforeClose.TryGetProperty("finalScore", out _));

        // Close quiz -> now score is visible, but correctOptionIds & explanation MUST be null (showCorrectAnswers = false)
        await teacher.PostAsync($"/api/v1/quizzes/{quiz1Id}/close", null);
        var afterClose = await student.GetFromJsonAsync<JsonElement>($"/api/v1/attempts/{att1Id}/result");
        Assert.True(afterClose.TryGetProperty("finalScore", out _));
        var item0 = afterClose.GetProperty("items")[0];
        Assert.Equal(JsonValueKind.Null, item0.GetProperty("correctOptionIds").ValueKind);
        Assert.Equal(JsonValueKind.Null, item0.GetProperty("explanation").ValueKind);

        // Case 2: NEVER policy -> score remains hidden after submit
        var q2Res = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"Never Policy Quiz {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            showResultPolicy = "NEVER",
            showCorrectAnswers = false
        });
        q2Res.EnsureSuccessStatusCode();
        var quiz2Id = (await q2Res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await teacher.PostAsync($"/api/v1/quizzes/{quiz2Id}/publish", null);

        var att2Res = await student.PostAsync($"/api/v1/quizzes/{quiz2Id}/attempts", null);
        var att2Id = (await att2Res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("attemptId").GetGuid();
        await student.PostAsync($"/api/v1/attempts/{att2Id}/submit", null);

        var manualRes = await student.GetFromJsonAsync<JsonElement>($"/api/v1/attempts/{att2Id}/result");
        Assert.True(manualRes.GetProperty("resultsHidden").GetBoolean());
        Assert.False(manualRes.TryGetProperty("finalScore", out _));
    }
}
