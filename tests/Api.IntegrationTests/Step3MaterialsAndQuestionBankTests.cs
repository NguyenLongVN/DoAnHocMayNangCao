using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Application;
using Modules.Classroom.Infrastructure.Configurations;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class Step3MaterialsAndQuestionBankTests(TestWebAppFactory factory)
{
    [Fact]
    public async Task TopicDagCycle_AtoBtoCtoA_Returns422CyclicPrerequisite()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacherClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"dag_{tag}@gmail.com", "TEACHER");
        var clsRes = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"DAG Math Class {tag}"
        });
        clsRes.EnsureSuccessStatusCode();

        var tA = await CreateTopicAsync(teacherClient, $"TopicA-{tag}", $"topic-a-{tag}");
        var tB = await CreateTopicAsync(teacherClient, $"TopicB-{tag}", $"topic-b-{tag}");
        var tC = await CreateTopicAsync(teacherClient, $"TopicC-{tag}", $"topic-c-{tag}");

        // A -> B (B requires A) and B -> C (C requires B)
        var e1 = await teacherClient.PostAsJsonAsync($"/api/v1/topics/{tB}/prerequisites", new { prerequisiteTopicId = tA });
        Assert.Equal(HttpStatusCode.Created, e1.StatusCode);

        var e2 = await teacherClient.PostAsJsonAsync($"/api/v1/topics/{tC}/prerequisites", new { prerequisiteTopicId = tB });
        Assert.Equal(HttpStatusCode.Created, e2.StatusCode);

        // C -> A (A requires C) closes cycle A -> B -> C -> A => MUST return 422 CYCLIC_PREREQUISITE
        var cycleRes = await teacherClient.PostAsJsonAsync($"/api/v1/topics/{tA}/prerequisites", new { prerequisiteTopicId = tC });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, cycleRes.StatusCode);

        var err = await cycleRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("CYCLIC_PREREQUISITE", err.GetProperty("errorCode").GetString());
    }

    [Fact]
    public async Task QuestionTopicWeightsNotEqual1_Returns422InvalidTopicWeights()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacherClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qw_{tag}@gmail.com", "TEACHER");
        var clsRes = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Weights Math Class {tag}"
        });
        clsRes.EnsureSuccessStatusCode();
        var classId = (await clsRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var topicId = await CreateTopicAsync(teacherClient, $"TopicQ-{tag}", $"topic-q-{tag}");

        var res = await teacherClient.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "SINGLE",
            content = "1 + 1 = ?",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "2", isCorrect = true, position = 1 },
                new { label = "B", content = "3", isCorrect = false, position = 2 }
            },
            topics = new[]
            {
                new { topicId, weight = 0.80m }
            }
        });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, res.StatusCode);
        var err = await res.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("INVALID_TOPIC_WEIGHTS", err.GetProperty("errorCode").GetString());
    }

    [Fact]
    public async Task OtherClassStudent_CannotGetPresignedDownloadUrlForMaterial()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacherClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"mat_t_{tag}@gmail.com", "TEACHER");
        var (otherStudentClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"mat_s_{tag}@gmail.com");

        // Create class
        var clsRes = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Materials Class {tag}"
        });
        clsRes.EnsureSuccessStatusCode();
        var classId = (await clsRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Presign PDF upload
        var pdfBytes = Encoding.ASCII.GetBytes("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");
        var presignRes = await teacherClient.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId,
            purpose = "MATERIAL",
            fileName = "lecture.pdf",
            contentType = "application/pdf",
            fileSizeBytes = pdfBytes.LongLength
        });
        presignRes.EnsureSuccessStatusCode();
        var presignJson = await presignRes.Content.ReadFromJsonAsync<JsonElement>();
        var objectKey = presignJson.GetProperty("objectKey").GetString()!;
        var uploadUrl = presignJson.GetProperty("uploadUrl").GetString()!;

        // Upload bytes via presigned PUT URL
        using var putContent = new ByteArrayContent(pdfBytes);
        putContent.Headers.ContentType = new MediaTypeHeaderValue("application/pdf");
        var putRes = await teacherClient.PutAsync(uploadUrl, putContent);
        putRes.EnsureSuccessStatusCode();

        // Create material record
        var matRes = await teacherClient.PostAsJsonAsync($"/api/v1/classes/{classId}/materials", new
        {
            title = "Lecture 1",
            materialType = "PDF",
            storageKey = objectKey,
            mimeType = "application/pdf"
        });
        matRes.EnsureSuccessStatusCode();
        var matId = (await matRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Finish the same scan as the background worker before asserting teacher access.
        using var scope = factory.Services.CreateScope();
        await ActivatorUtilities.CreateInstance<MagicBytesScanJob>(scope.ServiceProvider).ScanMaterialAsync(matId);
        var teacherDl = await teacherClient.GetAsync($"/api/v1/materials/{matId}/download");
        Assert.Equal(HttpStatusCode.OK, teacherDl.StatusCode);

        // Student from another class -> 403 Forbidden (anti-IDOR)
        var outsiderDl = await otherStudentClient.GetAsync($"/api/v1/materials/{matId}/download");
        Assert.Equal(HttpStatusCode.Forbidden, outsiderDl.StatusCode);
    }

    private static async Task<Guid> CreateTopicAsync(HttpClient client, string name, string slug)
    {
        var res = await client.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name,
            slug,
            sortOrder = 1
        });
        res.EnsureSuccessStatusCode();
        var json = await res.Content.ReadFromJsonAsync<JsonElement>();
        return json.GetProperty("id").GetGuid();
    }

    [Fact]
    public async Task GetQuestionById_ReturnsFullDetailForClassOwner_AndAdmin_BlocksOtherTeacher()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qb_adm_{tag}@gmail.com", "ADMIN");
        var (teacherA, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qb_ta_{tag}@gmail.com", "TEACHER");
        var (teacherB, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qb_tb_{tag}@gmail.com", "TEACHER");

        var clsARes = await teacherA.PostAsJsonAsync("/api/v1/classes", new { subjectId = SubjectConfiguration.CsSubjectId, name = $"CS Detail A {tag}" });
        clsARes.EnsureSuccessStatusCode();
        var classAId = (await clsARes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var clsAdmRes = await admin.PostAsJsonAsync("/api/v1/classes", new { subjectId = SubjectConfiguration.CsSubjectId, name = $"CS Detail Adm {tag}" });
        clsAdmRes.EnsureSuccessStatusCode();
        var classAdmId = (await clsAdmRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var topicRes = await admin.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"DetailTopic-{tag}",
            slug = $"detail-topic-{tag}"
        });
        topicRes.EnsureSuccessStatusCode();
        var topicId = (await topicRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qPrivateRes = await teacherA.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = classAId,
            type = "SINGLE",
            content = $"Câu hỏi riêng tư {tag}",
            explanation = "Giải thích chi tiết cho câu riêng tư.",
            difficulty = 2,
            options = new[]
            {
                new { label = "A", content = "Phương án đúng", isCorrect = true, position = 1 },
                new { label = "B", content = "Phương án sai", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        qPrivateRes.EnsureSuccessStatusCode();
        var qPrivateId = (await qPrivateRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qAdmClassRes = await admin.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = classAdmId,
            type = "SHORT",
            content = $"Câu hỏi lớp Admin {tag}",
            explanation = "Dùng mệnh đề HAVING.",
            difficulty = 1,
            acceptedAnswers = new[] { "HAVING" },
            gradingRubric = new { criteria = "Ghi đúng từ khóa HAVING." },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        qAdmClassRes.EnsureSuccessStatusCode();
        var qAdmClassId = (await qAdmClassRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Owner sees full detail with canEdit = true
        var ownerRes = await teacherA.GetAsync($"/api/v1/questions/{qPrivateId}");
        Assert.Equal(HttpStatusCode.OK, ownerRes.StatusCode);
        var ownerJson = await ownerRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("SINGLE", ownerJson.GetProperty("questionType").GetString());
        Assert.True(ownerJson.GetProperty("canEdit").GetBoolean());
        Assert.False(string.IsNullOrWhiteSpace(ownerJson.GetProperty("subjectName").GetString()));
        Assert.Equal("Giải thích chi tiết cho câu riêng tư.", ownerJson.GetProperty("explanation").GetString());
        var ownerOpts = ownerJson.GetProperty("options").EnumerateArray().ToList();
        Assert.Equal(2, ownerOpts.Count);
        Assert.Equal("Phương án đúng", ownerOpts[0].GetProperty("text").GetString());
        Assert.Equal(1, ownerOpts[0].GetProperty("order").GetInt32());
        Assert.True(ownerOpts[0].GetProperty("isCorrect").GetBoolean());
        Assert.Equal($"DetailTopic-{tag}", ownerJson.GetProperty("topics")[0].GetProperty("topicName").GetString());

        // Only the owner and ADMIN may access this question.
        Assert.Equal(HttpStatusCode.Forbidden, (await teacherB.GetAsync($"/api/v1/questions/{qPrivateId}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await teacherB.DeleteAsync($"/api/v1/questions/{qPrivateId}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/questions/{qPrivateId}")).StatusCode);

        // Teacher B cannot view Admin's class question; Admin CAN view Admin's own class question
        Assert.Equal(HttpStatusCode.Forbidden, (await teacherB.GetAsync($"/api/v1/questions/{qAdmClassId}")).StatusCode);
        var admRes = await admin.GetAsync($"/api/v1/questions/{qAdmClassId}");
        Assert.Equal(HttpStatusCode.OK, admRes.StatusCode);
        var admJson = await admRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("SHORT", admJson.GetProperty("questionType").GetString());
        Assert.True(admJson.GetProperty("canEdit").GetBoolean());
        Assert.Equal("PRIVATE", admJson.GetProperty("visibility").GetString());
        Assert.Contains("HAVING", admJson.GetProperty("acceptedAnswers").GetString());
    }

    [Fact]
    public async Task Private_Questions_Are_Scoped_By_ClassId_Across_QuestionBank_And_Quizzes()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        var (teacher1, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qbcls_t1_{tag}@gmail.com", "TEACHER");
        var (teacher2, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qbcls_t2_{tag}@gmail.com", "TEACHER");
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qbcls_adm_{tag}@gmail.com", "ADMIN");

        // Create two active classes for teacher1 under the same subject (CS)
        var classARes = await teacher1.PostAsJsonAsync("/api/v1/classes", new
        {
            name = $"Tin 11A1-{tag}",
            subjectId = SubjectConfiguration.CsSubjectId,
            description = "Lớp A1"
        });
        classARes.EnsureSuccessStatusCode();
        var classAId = (await classARes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var classBRes = await teacher1.PostAsJsonAsync("/api/v1/classes", new
        {
            name = $"Tin 11A2-{tag}",
            subjectId = SubjectConfiguration.CsSubjectId,
            description = "Lớp A2"
        });
        classBRes.EnsureSuccessStatusCode();
        var classBId = (await classBRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Topic in CS
        var topicRes = await teacher1.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"ClassScopeTopic-{tag}",
            slug = $"class-scope-topic-{tag}"
        });
        topicRes.EnsureSuccessStatusCode();
        var topicId = (await topicRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Question scoped strictly to Class A (diff 2)
        var qClassARes = await teacher1.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = classAId,
            type = "SINGLE",
            content = $"Câu riêng tư lớp A1 {tag}",
            difficulty = 2,
            options = new[]
            {
                new { label = "A", content = "Đáp án đúng", isCorrect = true, position = 1 },
                new { label = "B", content = "Đáp án sai", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        qClassARes.EnsureSuccessStatusCode();
        var qClassAId = (await qClassARes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Question scoped strictly to Class B (diff 3)
        var qClassBRes = await teacher1.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = classBId,
            type = "SINGLE",
            content = $"Câu riêng tư lớp A2 {tag}",
            difficulty = 3,
            options = new[]
            {
                new { label = "A", content = "Đúng", isCorrect = true, position = 1 },
                new { label = "B", content = "Sai", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        qClassBRes.EnsureSuccessStatusCode();
        var qClassBId = (await qClassBRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Teacher1 filtering by Class A sees ONLY qClassA
        var listARes = await teacher1.GetAsync($"/api/v1/questions?classId={classAId}");
        Assert.Equal(HttpStatusCode.OK, listARes.StatusCode);
        var idsA = (await listARes.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToList();
        Assert.Contains(qClassAId, idsA);
        Assert.DoesNotContain(qClassBId, idsA);

        // Teacher1 filtering by Class B sees ONLY qClassB
        var listBRes = await teacher1.GetAsync($"/api/v1/questions?classId={classBId}");
        Assert.Equal(HttpStatusCode.OK, listBRes.StatusCode);
        var idsB = (await listBRes.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToList();
        Assert.Contains(qClassBId, idsB);
        Assert.DoesNotContain(qClassAId, idsB);

        // Class A is accessible to ADMIN but not another teacher.
        Assert.Equal(HttpStatusCode.Forbidden, (await teacher2.GetAsync($"/api/v1/questions?classId={classAId}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/questions?classId={classAId}")).StatusCode);

        // Quiz available-count & matrix publish in Class B cannot pull Class A's PRIVATE question (diff 2)
        var availB = await teacher1.GetAsync($"/api/v1/classes/{classBId}/quizzes/available-count?topicId={topicId}&difficulty=2");
        availB.EnsureSuccessStatusCode();
        Assert.Equal(0, (await availB.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("count").GetInt32());

        var availA = await teacher1.GetAsync($"/api/v1/classes/{classAId}/quizzes/available-count?topicId={topicId}&difficulty=2");
        availA.EnsureSuccessStatusCode();
        Assert.Equal(1, (await availA.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("count").GetInt32());

        var badQuizRes = await teacher1.PostAsJsonAsync($"/api/v1/classes/{classBId}/quizzes", new
        {
            title = $"Đề trộn sai lớp {tag}",
            selectionMode = "MATRIX",
            maxScore = 10m,
            durationMinutes = 15,
            matrix = new[] { new { topicId, difficulty = (short)2, count = 1, pointsPerQuestion = 10m } }
        });
        badQuizRes.EnsureSuccessStatusCode();
        var badQuizId = (await badQuizRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var badPublish = await teacher1.PostAsync($"/api/v1/quizzes/{badQuizId}/publish", null);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, badPublish.StatusCode);

        // Manual quiz in Class B referencing Class A's PRIVATE question must be rejected with 400 Bad Request
        var badManualQuizRes = await teacher1.PostAsJsonAsync($"/api/v1/classes/{classBId}/quizzes", new
        {
            title = $"Đề tay sai lớp {tag}",
            selectionMode = "MANUAL",
            maxScore = 10m,
            durationMinutes = 15,
            questions = new[] { new { questionId = qClassAId, position = 1, maxPoints = 10m } }
        });
        Assert.Equal(HttpStatusCode.BadRequest, badManualQuizRes.StatusCode);

        // Matrix quiz in Class A referencing Class A's PRIVATE question succeeds
        var goodQuizRes = await teacher1.PostAsJsonAsync($"/api/v1/classes/{classAId}/quizzes", new
        {
            title = $"Đề đúng lớp {tag}",
            selectionMode = "MATRIX",
            maxScore = 10m,
            durationMinutes = 15,
            matrix = new[] { new { topicId, difficulty = (short)2, count = 1, pointsPerQuestion = 10m } }
        });
        goodQuizRes.EnsureSuccessStatusCode();
        var goodQuizId = (await goodQuizRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var goodPublish = await teacher1.PostAsync($"/api/v1/quizzes/{goodQuizId}/publish", null);
        Assert.Equal(HttpStatusCode.OK, goodPublish.StatusCode);
    }

    [Fact]
    public async Task Admin_Manages_Questions_Across_Classes_With_Audit()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        var (admin, adminId, _, _) = await factory.CreateAuthenticatedClientAsync($"adm_qb_{tag}@gmail.com", "ADMIN");
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"tch_qb_{tag}@gmail.com", "TEACHER");

        var teacherClsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Tin 11B-{tag}"
        });
        teacherClsRes.EnsureSuccessStatusCode();
        var teacherClassId = (await teacherClsRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var adminClsRes = await admin.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Tin 11 Admin-{tag}"
        });
        adminClsRes.EnsureSuccessStatusCode();
        var adminClassId = (await adminClsRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var topicRes = await admin.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            parentId = (Guid?)null,
            name = $"AdminScopeTopic-{tag}",
            slug = $"admin-scope-topic-{tag}"
        });
        topicRes.EnsureSuccessStatusCode();
        var topicId = (await topicRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // classId is strictly required on GET & POST
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.GetAsync($"/api/v1/questions?subjectId={SubjectConfiguration.CsSubjectId}")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            type = "SINGLE",
            content = "Missing classId",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "1", isCorrect = true, position = 1 },
                new { label = "B", content = "2", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        })).StatusCode);

        // Teacher creates a question inside teacherClassId
        var teacherCreate = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = teacherClassId,
            type = "SINGLE",
            content = $"Teacher Class Q {tag}",
            difficulty = 2,
            options = new[]
            {
                new { label = "A", content = "Đúng", isCorrect = true, position = 1 },
                new { label = "B", content = "Sai", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        teacherCreate.EnsureSuccessStatusCode();
        var teacherQJson = await teacherCreate.Content.ReadFromJsonAsync<JsonElement>();
        var teacherQId = teacherQJson.GetProperty("id").GetGuid();
        var teacherQRowVersion = teacherQJson.GetProperty("rowVersion").GetInt32();

        // Admin creates a question inside Admin's OWN class -> succeeds with PRIVATE + adminClassId
        var adminCreate = await admin.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = adminClassId,
            type = "SINGLE",
            content = $"Admin Own Class Q {tag}",
            difficulty = 1,
            visibility = "SHARED",
            options = new[]
            {
                new { label = "A", content = "Có", isCorrect = true, position = 1 },
                new { label = "B", content = "Không", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        Assert.Equal(HttpStatusCode.Created, adminCreate.StatusCode);
        var adminQJson = await adminCreate.Content.ReadFromJsonAsync<JsonElement>();
        var adminQId = adminQJson.GetProperty("id").GetGuid();
        var adminQRowVersion = adminQJson.GetProperty("rowVersion").GetInt32();
        Assert.Equal("PRIVATE", adminQJson.GetProperty("visibility").GetString());
        Assert.Equal(adminClassId, adminQJson.GetProperty("classId").GetGuid());

        // Admin CAN view, update, and archive questions inside Admin's own class
        var adminOwnList = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/questions?classId={adminClassId}");
        Assert.Single(adminOwnList.EnumerateArray());
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/questions/{adminQId}")).StatusCode);

        var adminPutOwn = await admin.PutAsJsonAsync($"/api/v1/questions/{adminQId}", new
        {
            type = "SINGLE",
            content = $"Admin Updated Own Q {tag}",
            difficulty = 1,
            rowVersion = adminQRowVersion,
            options = new[]
            {
                new { label = "A", content = "Có mới", isCorrect = true, position = 1 },
                new { label = "B", content = "Không mới", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        Assert.Equal(HttpStatusCode.OK, adminPutOwn.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/v1/questions/{adminQId}")).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/questions?classId={teacherClassId}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/questions/{teacherQId}")).StatusCode);
        var added = await admin.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            classId = teacherClassId,
            type = "SINGLE",
            content = "Admin intrude",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "1", isCorrect = true, position = 1 },
                new { label = "B", content = "2", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        var addedJson = await added.Content.ReadFromJsonAsync<JsonElement>();
        var addedId = addedJson.GetProperty("id").GetGuid();
        await ClassAuditAssert.Recorded(admin, adminId, teacherClassId, addedId, "QUESTION_CREATED");

        using (var form = new MultipartFormDataContent())
        {
            var dummyContent = new ByteArrayContent(Encoding.UTF8.GetBytes("dummy"));
            form.Add(dummyContent, "file", "de.pdf");
            Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsync($"/api/v1/questions/import-document?classId={teacherClassId}", form)).StatusCode);
        }

        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/v1/questions/{addedId}", new
        {
            type = "SINGLE",
            content = "Admin overwrite attempt",
            difficulty = 2,
            rowVersion = addedJson.GetProperty("rowVersion").GetInt32(),
            options = new[]
            {
                new { label = "A", content = "1", isCorrect = true, position = 1 },
                new { label = "B", content = "2", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        })).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await admin.PatchAsJsonAsync($"/api/v1/questions/{addedId}", new
        {
            type = "SINGLE",
            content = "Admin patch attempt",
            difficulty = 2,
            rowVersion = (await admin.GetFromJsonAsync<JsonElement>($"/api/v1/questions/{addedId}")).GetProperty("rowVersion").GetInt32(),
            options = new[]
            {
                new { label = "A", content = "1", isCorrect = true, position = 1 },
                new { label = "B", content = "2", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        })).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/v1/questions/{addedId}")).StatusCode);
        await ClassAuditAssert.Recorded(admin, adminId, teacherClassId, addedId, "QUESTION_UPDATED", 2);
        await ClassAuditAssert.Recorded(admin, adminId, teacherClassId, addedId, "QUESTION_ARCHIVED");

        var ownerClass = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/classes/{teacherClassId}");
        (await admin.PatchAsJsonAsync($"/api/v1/classes/{teacherClassId}", new
        {
            status = "ARCHIVED", rowVersion = ownerClass.GetProperty("rowVersion").GetInt32()
        })).EnsureSuccessStatusCode();
        var archivedCreate = await admin.PostAsJsonAsync("/api/v1/questions", new
        {
            classId = teacherClassId, type = "SINGLE", content = "Lớp lưu trữ", difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "1", isCorrect = true, position = 1 },
                new { label = "B", content = "2", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1m } }
        });
        Assert.Equal(HttpStatusCode.Conflict, archivedCreate.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.DeleteAsync($"/api/v1/questions/{teacherQId}")).StatusCode);
        (await admin.PostAsync($"/api/v1/classes/{teacherClassId}/restore", null)).EnsureSuccessStatusCode();

        // Owning teacher CAN still update & archive their class question
        var teacherPutOwn = await teacher.PutAsJsonAsync($"/api/v1/questions/{teacherQId}", new
        {
            type = "SINGLE",
            content = $"Teacher Updated Own Q {tag}",
            difficulty = 2,
            rowVersion = teacherQRowVersion,
            options = new[]
            {
                new { label = "A", content = "Đúng 2", isCorrect = true, position = 1 },
                new { label = "B", content = "Sai 2", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        Assert.Equal(HttpStatusCode.OK, teacherPutOwn.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await teacher.DeleteAsync($"/api/v1/questions/{teacherQId}")).StatusCode);
    }
}
