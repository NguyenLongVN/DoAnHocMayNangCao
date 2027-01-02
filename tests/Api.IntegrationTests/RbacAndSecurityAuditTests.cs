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
        var classId = clsJson.GetProperty("id").GetGuid();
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

        var getRes = await student.GetAsync($"/api/v1/questions?classId={classId}");
        Assert.Equal(HttpStatusCode.Forbidden, getRes.StatusCode);

        var postRes = await student.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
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
    public async Task TeacherQuestionIsolation_PrivateHiddenFromOtherTeachers_AdminCanManage()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"adm_q_{tag}@gmail.com", "ADMIN");
        var (teacherA, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ta_q_{tag}@gmail.com", "TEACHER");
        var (teacherB, _, _, _) = await factory.CreateAuthenticatedClientAsync($"tb_q_{tag}@gmail.com", "TEACHER");

        var clsARes = await teacherA.PostAsJsonAsync("/api/v1/classes", new { subjectId = SubjectConfiguration.CsSubjectId, name = $"CS A {tag}" });
        var clsAId = (await clsARes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var clsBRes = await teacherB.PostAsJsonAsync("/api/v1/classes", new { subjectId = SubjectConfiguration.CsSubjectId, name = $"CS B {tag}" });
        var clsBId = (await clsBRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var clsAdmRes = await admin.PostAsJsonAsync("/api/v1/classes", new { subjectId = SubjectConfiguration.CsSubjectId, name = $"CS Adm {tag}" });
        var clsAdmId = (await clsAdmRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var tRes = await admin.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"VisTopic-{tag}",
            slug = $"vis-topic-{tag}"
        });
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Teacher A creates question in clsAId (even if attempting visibility=SHARED, forced PRIVATE)
        var qARes = await teacherA.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = clsAId,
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
        var qAJson = await qARes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("PRIVATE", qAJson.GetProperty("visibility").GetString());
        var qAId = qAJson.GetProperty("id").GetGuid();

        // Admin creates question in admin's own class clsAdmId (also forced PRIVATE, isolated from Teacher B)
        var qAdminRes = await admin.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = clsAdmId,
            type = "SINGLE",
            content = $"Admin Class Q {tag}",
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
        var qAdminJson = await qAdminRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("PRIVATE", qAdminJson.GetProperty("visibility").GetString());
        var qAdminId = qAdminJson.GetProperty("id").GetGuid();

        var listB = await teacherB.GetFromJsonAsync<JsonElement>($"/api/v1/questions?classId={clsBId}");
        var idsB = listB.EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToHashSet();

        Assert.DoesNotContain(qAId, idsB);
        Assert.DoesNotContain(qAdminId, idsB);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/questions?classId={clsAId}")).StatusCode);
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
            classId,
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

    [Fact]
    public async Task Admin_DelegatesClassToActiveTeacher_WithAuditFiltersAndContentAccess()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, adminId, _, _) = await factory.CreateAuthenticatedClientAsync($"admin_delegate_{tag}@gmail.com", "ADMIN");
        var (teacher, teacherId, _, _) = await factory.CreateAuthenticatedClientAsync($"owner_{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"pupil_{tag}@gmail.com");

        var options = await admin.GetFromJsonAsync<JsonElement>("/api/v1/classes/teachers");
        Assert.Contains(options.EnumerateArray(), o => o.GetProperty("id").GetGuid() == teacherId);
        Assert.DoesNotContain(options.EnumerateArray(), o => o.GetProperty("id").GetGuid() == studentId);
        Assert.Equal(HttpStatusCode.Forbidden, (await teacher.GetAsync("/api/v1/classes/teachers")).StatusCode);

        var payload = new { name = $"Delegated {tag}", teacherId, subjectName = $"Vật lý {tag}", requireApproval = true };
        var created = await admin.PostAsJsonAsync("/api/v1/classes", payload);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var cls = await created.Content.ReadFromJsonAsync<JsonElement>();
        var id = cls.GetProperty("id").GetGuid();
        var subjectId = cls.GetProperty("subjectId").GetGuid();
        Assert.Equal(teacherId, cls.GetProperty("ownerTeacherId").GetGuid());
        Assert.Equal(8, cls.GetProperty("joinCode").GetString()!.Length);
        Assert.Equal(JsonValueKind.Null, cls.GetProperty("joinCodeExpiresAt").ValueKind);

        var query = $"/api/v1/classes?search={tag}&status=ACTIVE&teacherId={teacherId}&subjectId={subjectId}";
        var row = Assert.Single((await admin.GetFromJsonAsync<JsonElement>(query)).EnumerateArray());
        Assert.Equal(id, row.GetProperty("id").GetGuid());
        Assert.Equal(payload.subjectName, row.GetProperty("subjectName").GetString());
        foreach (var filter in new[] { "status=ARCHIVED", $"teacherId={adminId}", $"subjectId={Guid.NewGuid()}", $"keyword=unknown_{tag}" })
            Assert.DoesNotContain((await admin.GetFromJsonAsync<JsonElement>($"/api/v1/classes?{filter}")).EnumerateArray(),
                item => item.GetProperty("id").GetGuid() == id);
        Assert.Empty((await admin.GetFromJsonAsync<JsonElement>("/api/v1/classes?ownedOnly=true")).EnumerateArray());
        Assert.Contains((await teacher.GetFromJsonAsync<JsonElement>("/api/v1/classes")).EnumerateArray(),
            item => item.GetProperty("id").GetGuid() == id);
        var members = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/classes/{id}/members");
        Assert.Equal(teacherId, Assert.Single(members.EnumerateArray()).GetProperty("user_id").GetGuid());
        var logs = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/audit-logs?action=CLASS_CREATED");
        var audit = Assert.Single(logs.EnumerateArray(), item => item.GetProperty("targetId").GetString() == id.ToString());
        Assert.Equal(adminId, audit.GetProperty("actorUserId").GetGuid());
        Assert.Contains(teacherId.ToString(), audit.GetProperty("metadata").GetString());
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/questions?classId={id}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/classes/{id}/quizzes")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await teacher.GetAsync($"/api/v1/questions?classId={id}")).StatusCode);

        var assignments = $"/api/v1/classes/{id}/assignments";
        var exam = new { title = "Kiểm tra", assignmentType = "EXAM", maxScore = 10 };
        Assert.Equal(HttpStatusCode.Created, (await admin.PostAsJsonAsync(assignments, exam)).StatusCode);
        var examResponse = await teacher.PostAsJsonAsync(assignments, exam);
        Assert.Equal(HttpStatusCode.Created, examResponse.StatusCode);
        var examId = (await examResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var detail = $"/api/v1/assignments/{examId}";
        Assert.Equal(2, (await admin.GetFromJsonAsync<JsonElement>(assignments)).GetArrayLength());
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync(assignments + "?assignmentType=EXAM")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync(detail)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await teacher.GetAsync(detail)).StatusCode);
        var revoked = await admin.PostAsync(detail + "/revoke", null);
        revoked.EnsureSuccessStatusCode();
        var version = (await revoked.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("rowVersion").GetInt32();
        Assert.Equal(HttpStatusCode.OK, (await admin.PatchAsJsonAsync(detail, new
            { title = "Sửa", status = "DRAFT", maxScore = 10, rowVersion = version })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync(detail)).StatusCode);
        await ClassAuditAssert.Recorded(admin, adminId, id, examId, "ASSIGNMENT_DELETED");
    }

    [Fact]
    public async Task Admin_RejectsInvalidOwners_AndTeacherCannotAssignClassesToOthers()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, adminId, _, _) = await factory.CreateAuthenticatedClientAsync($"assign_{tag}@gmail.com", "ADMIN");
        var (teacher, teacherId, _, _) = await factory.CreateAuthenticatedClientAsync($"locked_{tag}@gmail.com", "TEACHER");
        var (_, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"unassigned_{tag}@gmail.com");
        var (_, otherAdminId, _, _) = await factory.CreateAuthenticatedClientAsync($"other_admin_{tag}@gmail.com", "ADMIN");
        Task<HttpResponseMessage> Assign(HttpClient client, Guid owner) => client.PostAsJsonAsync("/api/v1/classes",
            new { teacherId = owner, name = $"Class {tag}", subjectId = SubjectConfiguration.MathSubjectId });
        Assert.Equal(HttpStatusCode.Forbidden, (await Assign(teacher, adminId)).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await Assign(admin, otherAdminId)).StatusCode);
        (await admin.PatchAsJsonAsync($"/api/v1/admin/users/{teacherId}/status", new { status = "LOCKED" })).EnsureSuccessStatusCode();
        foreach (var invalid in new[] { studentId, teacherId, Guid.NewGuid() })
        {
            var result = await Assign(admin, invalid);
            Assert.Equal(HttpStatusCode.BadRequest, result.StatusCode);
            Assert.Equal("INVALID_CLASS_TEACHER", (await result.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());
        }
        var options = await admin.GetFromJsonAsync<JsonElement>("/api/v1/classes/teachers");
        Assert.DoesNotContain(options.EnumerateArray(), o => o.GetProperty("id").GetGuid() == teacherId);
    }

    [Fact]
    public async Task Admin_Manages_All_Classes_Globally_With_AuditLogs_While_OwnedOnly_Filters_Self()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, adminId, _, _) = await factory.CreateAuthenticatedClientAsync($"adm_cls_{tag}@gmail.com", "ADMIN");
        var (teacherA, teacherAId, _, _) = await factory.CreateAuthenticatedClientAsync($"ta_cls_{tag}@gmail.com", "TEACHER");
        var (teacherB, _, _, _) = await factory.CreateAuthenticatedClientAsync($"tb_cls_{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"stu_cls_{tag}@gmail.com", "STUDENT");

        // Teacher A creates 2 classes (one will be archived), Teacher B creates 1, Admin creates 1 own class
        var clsA1Res = await teacherA.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"11A1-{tag}",
            description = "Lớp A1"
        });
        clsA1Res.EnsureSuccessStatusCode();
        var clsA1Json = await clsA1Res.Content.ReadFromJsonAsync<JsonElement>();
        var clsA1Id = clsA1Json.GetProperty("id").GetGuid();
        var clsA1Code = clsA1Json.GetProperty("joinCode").GetString()!;
        var clsA1Ver = clsA1Json.GetProperty("rowVersion").GetInt32();

        var clsA2Res = await teacherA.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"11A2-{tag}"
        });
        clsA2Res.EnsureSuccessStatusCode();
        var clsA2Json = await clsA2Res.Content.ReadFromJsonAsync<JsonElement>();
        var clsA2Id = clsA2Json.GetProperty("id").GetGuid();
        var clsA2Ver = clsA2Json.GetProperty("rowVersion").GetInt32();

        // Teacher A archives clsA2
        (await teacherA.PatchAsJsonAsync($"/api/v1/classes/{clsA2Id}", new
        {
            status = "ARCHIVED",
            rowVersion = clsA2Ver
        })).EnsureSuccessStatusCode();

        var clsB1Res = await teacherB.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"11B1-{tag}"
        });
        clsB1Res.EnsureSuccessStatusCode();
        var clsB1Json = await clsB1Res.Content.ReadFromJsonAsync<JsonElement>();
        var clsB1Id = clsB1Json.GetProperty("id").GetGuid();
        var clsB1Code = clsB1Json.GetProperty("joinCode").GetString()!;

        var clsAdmRes = await admin.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"11Adm-{tag}"
        });
        Assert.Equal(HttpStatusCode.Created, clsAdmRes.StatusCode);
        var ownClass = await clsAdmRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(adminId, ownClass.GetProperty("ownerTeacherId").GetGuid());
        var clsAdmId = ownClass.GetProperty("id").GetGuid();

        // Same student joins both clsA1 and clsB1 (tests unique student count deduplication)
        (await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = clsA1Code })).EnsureSuccessStatusCode();
        (await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = clsB1Code })).EnsureSuccessStatusCode();

        // 1. GET /api/v1/classes as ADMIN returns ALL classes (active + archived across all teachers)
        var allClasses = await admin.GetFromJsonAsync<JsonElement>("/api/v1/classes");
        var allIds = allClasses.EnumerateArray().Select(c => c.GetProperty("id").GetGuid()).ToList();
        Assert.Contains(clsA1Id, allIds);
        Assert.Contains(clsA2Id, allIds);
        Assert.Contains(clsB1Id, allIds);
        Assert.Contains(clsAdmId, allIds);

        var rowA1 = allClasses.EnumerateArray().First(c => c.GetProperty("id").GetGuid() == clsA1Id);
        Assert.Equal(1, rowA1.GetProperty("studentCount").GetInt32());
        Assert.False(string.IsNullOrWhiteSpace(rowA1.GetProperty("ownerTeacherName").GetString()));

        // 2. GET /api/v1/classes?ownedOnly=true as ADMIN returns ONLY ADMIN's own class
        var ownedClasses = await admin.GetFromJsonAsync<JsonElement>("/api/v1/classes?ownedOnly=true");
        var ownedIds = ownedClasses.EnumerateArray().Select(c => c.GetProperty("id").GetGuid()).ToList();
        Assert.Contains(clsAdmId, ownedIds);
        Assert.DoesNotContain(clsA1Id, ownedIds);
        Assert.DoesNotContain(clsA2Id, ownedIds);
        Assert.DoesNotContain(clsB1Id, ownedIds);

        var ownedWithFilter = await admin.GetFromJsonAsync<JsonElement>(
            $"/api/v1/classes?ownedOnly=true&teacherId={teacherAId}");
        Assert.Equal(clsAdmId, Assert.Single(ownedWithFilter.EnumerateArray()).GetProperty("id").GetGuid());

        // 3. GET /api/v1/classes/admin-summary works for ADMIN and returns 403 for TEACHER/STUDENT
        Assert.Equal(HttpStatusCode.Forbidden, (await teacherA.GetAsync("/api/v1/classes/admin-summary")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await student.GetAsync("/api/v1/classes/admin-summary")).StatusCode);
        var summaryRes = await admin.GetAsync("/api/v1/classes/admin-summary");
        summaryRes.EnsureSuccessStatusCode();
        var summaryJson = await summaryRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(summaryJson.GetProperty("totalClasses").GetInt32() >= 4);
        Assert.True(summaryJson.GetProperty("activeClasses").GetInt32() >= 3);
        Assert.True(summaryJson.GetProperty("uniqueStudentCount").GetInt32() >= 1);
        Assert.True(summaryJson.GetProperty("uniqueTeacherCount").GetInt32() >= 3);

        // 4. ADMIN can GET detail, PUT/PATCH update, rotate code, archive, restore, and remove member on Teacher A's class
        (await teacherA.PostAsJsonAsync($"/api/v1/classes/{clsA1Id}/assignments", new
        {
            title = "Ôn tập", maxScore = 10, assignmentType = "HOMEWORK"
        })).EnsureSuccessStatusCode();
        var detailRes = await admin.GetAsync($"/api/v1/classes/{clsA1Id}");
        Assert.Equal(HttpStatusCode.OK, detailRes.StatusCode);

        var detail = await detailRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(clsA1Code, detail.GetProperty("joinCode").GetString());
        Assert.Equal(1, detail.GetProperty("studentCount").GetInt32());
        Assert.Equal(0, detail.GetProperty("pendingStudentCount").GetInt32());
        Assert.Equal(0, detail.GetProperty("materialCount").GetInt32());
        Assert.Equal(1, detail.GetProperty("homeworkCount").GetInt32());
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/classes/{clsA1Id}/materials")).StatusCode);
        var homework = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/classes/{clsA1Id}/assignments");
        Assert.Equal("Ôn tập", Assert.Single(homework.EnumerateArray()).GetProperty("title").GetString());

        var materialList = $"/api/v1/classes/{clsA1Id}/materials";
        var materialRes = await admin.PostAsJsonAsync(materialList, new
        {
            title = "Tài liệu", materialType = "LINK", externalUrl = "https://example.org/lesson"
        });
        Assert.Equal(HttpStatusCode.Created, materialRes.StatusCode);
        var materialId = (await materialRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var material = $"/api/v1/materials/{materialId}";
        Assert.Equal(HttpStatusCode.Forbidden, (await teacherB.DeleteAsync(material)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.PatchAsJsonAsync(material, new { title = "Đã sửa" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.PostAsync(material + "/revoke", null)).StatusCode);
        Assert.Empty((await student.GetFromJsonAsync<JsonElement>(materialList)).EnumerateArray());
        Assert.Single((await admin.GetFromJsonAsync<JsonElement>(materialList)).EnumerateArray());
        Assert.Equal(HttpStatusCode.OK, (await admin.PostAsync(material + "/publish", null)).StatusCode);
        Assert.Single((await student.GetFromJsonAsync<JsonElement>(materialList)).EnumerateArray());
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync(material)).StatusCode);
        foreach (var action in new[] { "CREATED", "UPDATED", "REVOKED", "PUBLISHED", "DELETED" })
            await ClassAuditAssert.Recorded(admin, adminId, clsA1Id, materialId, "MATERIAL_" + action);

        var putRes = await admin.PutAsJsonAsync($"/api/v1/classes/{clsA1Id}", new
        {
            name = $"11A1-Edited-{tag}",
            subjectName = "Tin học ứng dụng",
            description = "Cập nhật bởi Admin",
            status = "ACTIVE",
            requireApproval = true,
            rowVersion = clsA1Ver
        });
        Assert.Equal(HttpStatusCode.OK, putRes.StatusCode);
        var editedCls = await putRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal($"11A1-Edited-{tag}", editedCls.GetProperty("name").GetString());
        var editedVer = editedCls.GetProperty("rowVersion").GetInt32();

        var rotateRes = await admin.PostAsync($"/api/v1/classes/{clsA1Id}/join-code/rotate", null);
        Assert.Equal(HttpStatusCode.OK, rotateRes.StatusCode);
        var rotateJson = await rotateRes.Content.ReadFromJsonAsync<JsonElement>();
        var rotatedCode = rotateJson.GetProperty("joinCode").GetString()!;
        var rotatedVer = rotateJson.GetProperty("rowVersion").GetInt32();
        Assert.NotEqual(clsA1Code, rotatedCode);

        // Remove student from Teacher A's class as ADMIN
        var members = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/classes/{clsA1Id}/members");
        var studentMemberId = members.EnumerateArray()
            .First(m => m.GetProperty("user_id").GetGuid() == studentId)
            .GetProperty("id").GetGuid();
        var removeRes = await admin.PatchAsJsonAsync($"/api/v1/classes/{clsA1Id}/members/{studentMemberId}", new
        {
            action = "REMOVE"
        });
        Assert.Equal(HttpStatusCode.OK, removeRes.StatusCode);

        // Archive then restore Teacher A's class as ADMIN (using PATCH + POST /restore)
        var archiveRes = await admin.PatchAsJsonAsync($"/api/v1/classes/{clsA1Id}", new
        {
            status = "ARCHIVED",
            rowVersion = rotatedVer
        });
        Assert.Equal(HttpStatusCode.OK, archiveRes.StatusCode);

        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync($"/api/v1/classes/{clsA1Id}/assignments",
            new { title = "Không được tạo", maxScore = 10 })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync($"/api/v1/classes/{clsA1Id}/quizzes",
            new { title = "Không được tạo", maxScore = 10, selectionMode = "MANUAL", durationMinutes = 10 })).StatusCode);
        var restoreRes = await admin.PostAsync($"/api/v1/classes/{clsA1Id}/restore", null);
        Assert.Equal(HttpStatusCode.OK, restoreRes.StatusCode);

        // 5. Verify audit logs recorded adminId + classId
        foreach (var (action, targetId) in new[]
        {
            ("CLASS_UPDATED", clsA1Id), ("CLASS_JOIN_CODE_ROTATED", clsA1Id),
            ("MEMBER_REMOVED_BY_ADMIN", studentMemberId), ("CLASS_ARCHIVED", clsA1Id),
            ("CLASS_RESTORED", clsA1Id)
        })
        {
            var logs = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/admin/audit-logs?action={action}&pageSize=20");
            var log = Assert.Single(logs.EnumerateArray(), entry =>
                entry.GetProperty("actorUserId").GetGuid() == adminId &&
                entry.GetProperty("targetId").GetString() == targetId.ToString());
            using var metadata = JsonDocument.Parse(log.GetProperty("metadata").GetString()!);
            Assert.Equal(adminId, metadata.RootElement.GetProperty("adminId").GetGuid());
            Assert.Equal(clsA1Id, metadata.RootElement.GetProperty("classId").GetGuid());
        }

        // 6. ADMIN can manage the same class across all three modules.
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/questions?classId={clsA1Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/quizzes?classId={clsA1Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/classes/{clsA1Id}/quizzes")).StatusCode);
    }
}
