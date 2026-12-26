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
        var topicId = await CreateTopicAsync(teacherClient, $"TopicQ-{tag}", $"topic-q-{tag}");

        var res = await teacherClient.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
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
    public async Task GetQuestionById_ReturnsFullDetailForOwnerAndShared_BlocksOtherTeacherPrivate()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qb_adm_{tag}@gmail.com", "ADMIN");
        var (teacherA, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qb_ta_{tag}@gmail.com", "TEACHER");
        var (teacherB, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qb_tb_{tag}@gmail.com", "TEACHER");

        await teacherA.PostAsJsonAsync("/api/v1/classes", new { subjectId = SubjectConfiguration.CsSubjectId, name = $"CS Detail A {tag}" });
        await teacherB.PostAsJsonAsync("/api/v1/classes", new { subjectId = SubjectConfiguration.CsSubjectId, name = $"CS Detail B {tag}" });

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

        var qSharedRes = await admin.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            type = "SHORT",
            content = $"Câu hỏi dùng chung {tag}",
            explanation = "Dùng mệnh đề HAVING.",
            difficulty = 1,
            visibility = "SHARED",
            acceptedAnswers = new[] { "HAVING" },
            gradingRubric = new { criteria = "Ghi đúng từ khóa HAVING." },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        qSharedRes.EnsureSuccessStatusCode();
        var qSharedId = (await qSharedRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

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

        // Other teacher is blocked from viewing PRIVATE question
        var forbiddenRes = await teacherB.GetAsync($"/api/v1/questions/{qPrivateId}");
        Assert.Equal(HttpStatusCode.NotFound, forbiddenRes.StatusCode);

        // Other teacher CAN view SHARED question with canEdit = false
        var sharedRes = await teacherB.GetAsync($"/api/v1/questions/{qSharedId}");
        Assert.Equal(HttpStatusCode.OK, sharedRes.StatusCode);
        var sharedJson = await sharedRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("SHORT", sharedJson.GetProperty("questionType").GetString());
        Assert.False(sharedJson.GetProperty("canEdit").GetBoolean());
        Assert.Equal("SHARED", sharedJson.GetProperty("visibility").GetString());
        Assert.Contains("HAVING", sharedJson.GetProperty("acceptedAnswers").GetString());
    }
}
