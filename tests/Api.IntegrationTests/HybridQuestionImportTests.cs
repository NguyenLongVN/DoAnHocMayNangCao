using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Dapper;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.QuestionBank.Application;
using Modules.QuestionBank.Infrastructure;
using UglyToad.PdfPig.Content;
using UglyToad.PdfPig.Core;
using UglyToad.PdfPig.Fonts.Standard14Fonts;
using UglyToad.PdfPig.Writer;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class HybridQuestionImportTests(TestWebAppFactory factory)
{
    private sealed class StubHybridAiExtractor : IHybridAiExtractor
    {
        public Func<HybridAiExtractRequest, HybridAiExtractResult>? Handler { get; set; }

        public Task<HybridAiExtractResult> ExtractQuestionsAsync(HybridAiExtractRequest req, CancellationToken ct)
        {
            if (Handler is not null)
            {
                return Task.FromResult(Handler(req));
            }

            return Task.FromResult(new HybridAiExtractResult(
                Status: "EXTRACTED",
                ErrorCode: null,
                Message: "OK",
                Questions:
                [
                    new HybridAiQuestionPayload(
                        Content: "Câu AI 1: Hệ quản trị CSDL nào phổ biến?",
                        QuestionType: "SINGLE",
                        Difficulty: 2,
                        Options:
                        [
                            new HybridParsedOptionDto("A", "PostgreSQL", true),
                            new HybridParsedOptionDto("B", "Notepad", false),
                        ],
                        CorrectAnswerText: null,
                        Explanation: "PostgreSQL là hệ quản trị CSDL quan hệ."),
                    new HybridAiQuestionPayload(
                        Content: "Câu AI 2: Câu hỏi thiếu đáp án?",
                        QuestionType: "SINGLE",
                        Difficulty: 1,
                        Options:
                        [
                            new HybridParsedOptionDto("A", "Lựa chọn 1", false),
                            new HybridParsedOptionDto("B", "Lựa chọn 2", false),
                        ],
                        CorrectAnswerText: null,
                        Explanation: null),
                ]));
        }
    }

    [Fact]
    public async Task GetTemplate_ReturnsValidDocx_ThatRoundTripsThroughRuleParser()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"hyb_tpl_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"hyb_tpl_s_{tag}@gmail.com");

        // Student forbidden
        var studentRes = await student.GetAsync("/api/v1/questions/import/template");
        Assert.Equal(HttpStatusCode.Forbidden, studentRes.StatusCode);

        // Teacher downloads valid .docx ZIP
        var tplRes = await teacher.GetAsync("/api/v1/questions/import/template");
        Assert.Equal(HttpStatusCode.OK, tplRes.StatusCode);
        Assert.Equal(
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            tplRes.Content.Headers.ContentType?.MediaType);
        var tplBytes = await tplRes.Content.ReadAsByteArrayAsync();
        Assert.True(tplBytes.Length > 100);
        Assert.Equal(0x50, tplBytes[0]);
        Assert.Equal(0x4B, tplBytes[1]);

        var (classId, _) = await SetupClassAndTopicAsync(teacher, tag);

        // Re-uploading the sample template to Rule parser succeeds with 0 warnings
        var parseRes = await PostMultipartImportAsync(teacher, "/api/v1/questions/import/parse", classId, "rule", "Mau.docx", tplBytes);
        Assert.Equal(HttpStatusCode.OK, parseRes.StatusCode);
        var json = await parseRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("rule", json.GetProperty("modeUsed").GetString());
        Assert.True(json.GetProperty("totalDetected").GetInt32() >= 3);
        Assert.Equal(0, json.GetProperty("warningCount").GetInt32());
        Assert.Equal(json.GetProperty("totalDetected").GetInt32(), json.GetProperty("validCount").GetInt32());
    }

    [Fact]
    public async Task ParseRuleMode_HandlesDocxFormatting_TextPdf_ScannedPdfSuggestion_AndValidationErrors()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"hyb_prs_t_{tag}@gmail.com", "TEACHER");
        var (otherTeacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"hyb_prs_o_{tag}@gmail.com", "TEACHER");
        var (classId, _) = await SetupClassAndTopicAsync(teacher, tag);

        // Cross-teacher 403
        var validDocx = BuildRuleTestDocx();
        var crossRes = await PostMultipartImportAsync(otherTeacher, "/api/v1/questions/import/parse", classId, "rule", "de.docx", validDocx);
        Assert.Equal(HttpStatusCode.Forbidden, crossRes.StatusCode);

        // Bad extension 400
        var badExtRes = await PostMultipartImportAsync(teacher, "/api/v1/questions/import/parse", classId, "rule", "de.txt", "hello"u8.ToArray());
        Assert.Equal(HttpStatusCode.BadRequest, badExtRes.StatusCode);

        // Bad magic bytes 400
        var badMagicRes = await PostMultipartImportAsync(teacher, "/api/v1/questions/import/parse", classId, "rule", "spoof.docx", "NOT_A_ZIP"u8.ToArray());
        Assert.Equal(HttpStatusCode.BadRequest, badMagicRes.StatusCode);

        // > 10 MB rejected with 400
        var hugeBytes = new byte[10 * 1024 * 1024 + 128];
        hugeBytes[0] = 0x50;
        hugeBytes[1] = 0x4B;
        hugeBytes[2] = 0x03;
        hugeBytes[3] = 0x04;
        var hugeRes = await PostMultipartImportAsync(teacher, "/api/v1/questions/import/parse", classId, "rule", "huge.docx", hugeBytes);
        Assert.Equal(HttpStatusCode.BadRequest, hugeRes.StatusCode);

        // Rule DOCX with *A., underline, MULTI, SHORT, Question N:, missing answer warning
        var parsedDocxRes = await PostMultipartImportAsync(teacher, "/api/v1/questions/import/parse", classId, "rule", "de-tin.docx", validDocx);
        Assert.Equal(HttpStatusCode.OK, parsedDocxRes.StatusCode);
        var docxJson = await parsedDocxRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("rule", docxJson.GetProperty("modeUsed").GetString());
        Assert.Equal(4, docxJson.GetProperty("totalDetected").GetInt32());
        Assert.Equal(1, docxJson.GetProperty("warningCount").GetInt32());
        Assert.Equal(3, docxJson.GetProperty("validCount").GetInt32());
        Assert.False(docxJson.GetProperty("suggestAiMode").GetBoolean());

        var items = docxJson.GetProperty("items").EnumerateArray().ToList();
        Assert.True(items[0].GetProperty("options")[0].GetProperty("isCorrect").GetBoolean()); // *A.
        Assert.Equal(3, items[0].GetProperty("difficulty").GetInt32()); // Độ khó: 3
        Assert.True(items[1].GetProperty("options")[1].GetProperty("isCorrect").GetBoolean()); // underline B
        Assert.Equal("SHORT", items[2].GetProperty("questionType").GetString());
        Assert.Equal("PRIMARY KEY", items[2].GetProperty("correctAnswerText").GetString());
        Assert.True(items[3].GetProperty("validationErrors").GetArrayLength() > 0); // missing correct option

        // Text-layer PDF (ASCII Standard14 font)
        var textPdfBytes = BuildTextPdf(
            "Question 1: Which port is HTTPS?",
            "A. 80",
            "B. 443",
            "Key: B");
        var pdfRes = await PostMultipartImportAsync(teacher, "/api/v1/questions/import/parse", classId, "rule", "text.pdf", textPdfBytes);
        Assert.Equal(HttpStatusCode.OK, pdfRes.StatusCode);
        var pdfJson = await pdfRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, pdfJson.GetProperty("totalDetected").GetInt32());
        Assert.True(pdfJson.GetProperty("items")[0].GetProperty("options")[1].GetProperty("isCorrect").GetBoolean());

        // Scanned / empty PDF triggers SuggestAiMode = true
        var scanPdfBytes = BuildEmptyPdf();
        var scanRes = await PostMultipartImportAsync(teacher, "/api/v1/questions/import/parse", classId, "rule", "scan.pdf", scanPdfBytes);
        Assert.Equal(HttpStatusCode.OK, scanRes.StatusCode);
        var scanJson = await scanRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(0, scanJson.GetProperty("totalDetected").GetInt32());
        Assert.True(scanJson.GetProperty("suggestAiMode").GetBoolean());
    }

    [Fact]
    public async Task ParseAiMode_HandlesSuccess_AndUnavailableErrorsGracefully()
    {
        var stub = new StubHybridAiExtractor();
        using var aiFactory = factory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<IHybridAiExtractor>();
                services.AddSingleton<IHybridAiExtractor>(stub);
            });
        });

        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _) = await CreateAuthenticatedClientAsync(aiFactory, $"hyb_ai_t_{tag}@gmail.com", "TEACHER");
        var (classId, _) = await SetupClassAndTopicAsync(teacher, tag);
        var scanPdf = BuildEmptyPdf();

        // 1. Success path (scans PDF -> passes FileBase64 to extractor)
        HybridAiExtractRequest? capturedReq = null;
        stub.Handler = req =>
        {
            capturedReq = req;
            return new HybridAiExtractResult(
                "EXTRACTED",
                null,
                "OK",
                [
                    new HybridAiQuestionPayload(
                        "Câu từ AI scan PDF?",
                        "SINGLE",
                        2,
                        [
                            new HybridParsedOptionDto("A", "Đúng A", true),
                            new HybridParsedOptionDto("B", "Sai B", false),
                        ],
                        null,
                        "Giải thích AI"),
                    new HybridAiQuestionPayload(
                        "Câu thiếu đáp án từ AI?",
                        "SINGLE",
                        1,
                        [
                            new HybridParsedOptionDto("A", "X", false),
                            new HybridParsedOptionDto("B", "Y", false),
                        ],
                        null,
                        null),
                ]);
        };

        var okRes = await PostMultipartImportAsync(teacher, "/api/v1/questions/import/parse", classId, "ai", "scan.pdf", scanPdf);
        Assert.Equal(HttpStatusCode.OK, okRes.StatusCode);
        Assert.NotNull(capturedReq?.FileBase64);
        var okJson = await okRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("ai", okJson.GetProperty("modeUsed").GetString());
        Assert.Equal(2, okJson.GetProperty("totalDetected").GetInt32());
        Assert.Equal(1, okJson.GetProperty("validCount").GetInt32());
        Assert.Equal(1, okJson.GetProperty("warningCount").GetInt32());

        // 2. AI not configured -> 503 AI_NOT_CONFIGURED
        stub.Handler = _ => new HybridAiExtractResult("UNAVAILABLE", "AI_NOT_CONFIGURED", "Thiếu API key Gemini.", []);
        var notCfgRes = await PostMultipartImportAsync(teacher, "/api/v1/questions/import/parse", classId, "ai", "scan.pdf", scanPdf);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, notCfgRes.StatusCode);
        var notCfgText = await notCfgRes.Content.ReadAsStringAsync();
        Assert.Contains("AI_NOT_CONFIGURED", notCfgText);

        // 3. AI invalid JSON / unavailable -> 422 AI_IMPORT_UNAVAILABLE (never raw 500)
        stub.Handler = _ => new HybridAiExtractResult("UNAVAILABLE", "AI_IMPORT_UNAVAILABLE", "AI trả về dữ liệu không hợp lệ.", []);
        var errRes = await PostMultipartImportAsync(teacher, "/api/v1/questions/import/parse", classId, "ai", "scan.pdf", scanPdf);
        Assert.Equal((HttpStatusCode)422, errRes.StatusCode);
        var errText = await errRes.Content.ReadAsStringAsync();
        Assert.Contains("AI_IMPORT_UNAVAILABLE", errText);
    }

    [Fact]
    public async Task CommitQuestions_EnforcesClassIsolation_TransactionRollback_QuizDraftVsPublished409_AndAdminAudit()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"hyb_com_t_{tag}@gmail.com", "TEACHER");
        var (otherTeacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"hyb_com_o_{tag}@gmail.com", "TEACHER");
        var (admin, adminId, _, _) = await factory.CreateAuthenticatedClientAsync($"hyb_com_a_{tag}@gmail.com", "ADMIN");
        var (classId, topicId) = await SetupClassAndTopicAsync(teacher, tag);

        // 1. Atomic rollback: item 1 is valid, item 2 is missing correct option -> entire commit fails 400 and inserts 0 rows
        var rollbackRes = await teacher.PostAsJsonAsync("/api/v1/questions/import/commit", new
        {
            classId,
            items = new object[]
            {
                new
                {
                    content = $"Valid rollback probe {tag}",
                    questionType = "SINGLE",
                    difficulty = 1,
                    options = new[]
                    {
                        new { label = "A", content = "Đúng", isCorrect = true },
                        new { label = "B", content = "Sai", isCorrect = false },
                    },
                    topicIds = new[] { topicId },
                },
                new
                {
                    content = $"Broken item {tag}",
                    questionType = "SINGLE",
                    difficulty = 1,
                    options = new[]
                    {
                        new { label = "A", content = "Không chọn đúng", isCorrect = false },
                        new { label = "B", content = "Sai", isCorrect = false },
                    },
                    topicIds = new[] { topicId },
                }
            }
        });
        Assert.Equal(HttpStatusCode.BadRequest, rollbackRes.StatusCode);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<QuestionBankDbContext>();
            var conn = db.Database.GetDbConnection();
            var leaked = await conn.ExecuteScalarAsync<int>(
                "SELECT COUNT(*) FROM questions WHERE class_id = @ClassId AND content LIKE @Pattern;",
                new { ClassId = classId, Pattern = $"%{tag}%" });
            Assert.Equal(0, leaked);
        }

        // 2. Commit valid batch to class -> PRIVATE, class_id set, topic weight = 1.00
        var commitBankRes = await teacher.PostAsJsonAsync("/api/v1/questions/import/commit", new
        {
            classId,
            items = new object[]
            {
                new
                {
                    content = $"Imported Bank Q1 {tag}",
                    questionType = "SINGLE",
                    difficulty = 2,
                    options = new[]
                    {
                        new { label = "A", content = "Đúng 1", isCorrect = true },
                        new { label = "B", content = "Sai 1", isCorrect = false },
                    },
                    explanation = "Giải thích 1",
                    topicIds = new[] { topicId },
                },
                new
                {
                    content = $"Imported Bank Q2 {tag}",
                    questionType = "SHORT",
                    difficulty = 3,
                    options = Array.Empty<object>(),
                    correctAnswerText = "SELECT",
                    topicIds = new[] { topicId },
                }
            }
        });
        Assert.Equal(HttpStatusCode.Created, commitBankRes.StatusCode);
        var commitBankJson = await commitBankRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(2, commitBankJson.GetProperty("importedCount").GetInt32());
        Assert.Equal(0, commitBankJson.GetProperty("addedToQuizCount").GetInt32());
        var firstQId = commitBankJson.GetProperty("questionIds")[0].GetGuid();

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<QuestionBankDbContext>();
            var conn = db.Database.GetDbConnection();
            var row = await conn.QuerySingleAsync<(string Visibility, Guid? ClassId, Guid SubjectId, decimal WeightSum)>(
                """
                SELECT q.visibility AS Visibility,
                       q.class_id AS ClassId,
                       q.subject_id AS SubjectId,
                       COALESCE((SELECT SUM(qt.weight) FROM question_topics qt WHERE qt.question_id = q.id), 0) AS WeightSum
                FROM questions q
                WHERE q.id = @QId;
                """,
                new { QId = firstQId });
            Assert.Equal("PRIVATE", row.Visibility);
            Assert.Equal(classId, row.ClassId);
            Assert.Equal(SubjectConfiguration.MathSubjectId, row.SubjectId);
            Assert.Equal(1.00m, row.WeightSum);
        }

        // 3. Cross-teacher commit -> 403 Forbidden
        var crossCommitRes = await otherTeacher.PostAsJsonAsync("/api/v1/questions/import/commit", new
        {
            classId,
            items = new object[]
            {
                new
                {
                    content = $"Unauthorized Q {tag}",
                    questionType = "SHORT",
                    difficulty = 1,
                    options = Array.Empty<object>(),
                    correctAnswerText = "42",
                    topicIds = new[] { topicId },
                }
            }
        });
        Assert.Equal(HttpStatusCode.Forbidden, crossCommitRes.StatusCode);

        // 4. Create DRAFT quiz and commit directly with quizId -> attaches question into quiz_questions
        var draftQuizRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"Draft Quiz {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = firstQId, position = 1, maxPoints = 5m } },
            maxScore = 10m,
            durationMinutes = 15,
            maxAttempts = 1
        });
        draftQuizRes.EnsureSuccessStatusCode();
        var draftQuizId = (await draftQuizRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var commitToDraftRes = await teacher.PostAsJsonAsync("/api/v1/questions/import/commit", new
        {
            classId,
            quizId = draftQuizId,
            items = new object[]
            {
                new
                {
                    content = $"Quiz Draft Attached {tag}",
                    questionType = "SINGLE",
                    difficulty = 1,
                    options = new[]
                    {
                        new { label = "A", content = "True", isCorrect = true },
                        new { label = "B", content = "False", isCorrect = false },
                    },
                    topicIds = new[] { topicId },
                }
            }
        });
        Assert.Equal(HttpStatusCode.Created, commitToDraftRes.StatusCode);
        var draftCommitJson = await commitToDraftRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, draftCommitJson.GetProperty("importedCount").GetInt32());
        Assert.Equal(1, draftCommitJson.GetProperty("addedToQuizCount").GetInt32());

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<QuestionBankDbContext>();
            var conn = db.Database.GetDbConnection();
            var qqCount = await conn.ExecuteScalarAsync<int>(
                "SELECT COUNT(*) FROM quiz_questions WHERE quiz_id = @QuizId;",
                new { QuizId = draftQuizId });
            Assert.Equal(2, qqCount);
        }

        // 5. Publish a clean quiz -> commit with its quizId MUST fail with 409 QUIZ_MUST_REVOKE_TO_DRAFT and rollback
        var pubQuizRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"Published Quiz {tag}",
            selectionMode = "MANUAL",
            questions = new[]
            {
                new { questionId = firstQId, position = 1, maxPoints = 10m },
            },
            maxScore = 10m,
            durationMinutes = 15,
            maxAttempts = 1,
        });
        pubQuizRes.EnsureSuccessStatusCode();
        var pubQuizId = (await pubQuizRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var pubRes = await teacher.PostAsync($"/api/v1/quizzes/{pubQuizId}/publish", null);
        pubRes.EnsureSuccessStatusCode();

        var publishedCommitRes = await teacher.PostAsJsonAsync("/api/v1/questions/import/commit", new
        {
            classId,
            quizId = pubQuizId,
            items = new object[]
            {
                new
                {
                    content = $"Should Rollback On Published {tag}",
                    questionType = "SHORT",
                    difficulty = 1,
                    options = Array.Empty<object>(),
                    correctAnswerText = "X",
                    topicIds = new[] { topicId },
                }
            }
        });
        Assert.Equal(HttpStatusCode.Conflict, publishedCommitRes.StatusCode);
        var pubErrText = await publishedCommitRes.Content.ReadAsStringAsync();
        Assert.Contains("QUIZ_MUST_REVOKE_TO_DRAFT", pubErrText);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<QuestionBankDbContext>();
            var conn = db.Database.GetDbConnection();
            var leaked = await conn.ExecuteScalarAsync<int>(
                "SELECT COUNT(*) FROM questions WHERE class_id = @ClassId AND content LIKE @Pattern;",
                new { ClassId = classId, Pattern = $"Should Rollback On Published {tag}%" });
            Assert.Equal(0, leaked);
        }

        // 6. ADMIN committing to teacher's foreign class succeeds (201) and writes audit_logs
        var adminCommitRes = await admin.PostAsJsonAsync("/api/v1/questions/import/commit", new
        {
            classId,
            items = new object[]
            {
                new
                {
                    content = $"Admin Imported Foreign {tag}",
                    questionType = "SHORT",
                    difficulty = 1,
                    options = Array.Empty<object>(),
                    correctAnswerText = "OK",
                    topicIds = new[] { topicId },
                }
            }
        });
        Assert.Equal(HttpStatusCode.Created, adminCommitRes.StatusCode);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<QuestionBankDbContext>();
            var conn = db.Database.GetDbConnection();
            var auditCount = await conn.ExecuteScalarAsync<int>(
                """
                SELECT COUNT(*)
                FROM audit_logs
                WHERE actor_user_id = @AdminId
                  AND action = 'QUESTION_BULK_IMPORTED'
                  AND target_id = @TargetId;
                """,
                new { AdminId = adminId, TargetId = classId.ToString() });
            Assert.True(auditCount >= 1);
        }
    }

    private static async Task<(HttpClient Client, Guid UserId)> CreateAuthenticatedClientAsync(
        WebApplicationFactory<Program> waf,
        string email,
        string sysRole = "STUDENT")
    {
        var client = waf.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        var res = await client.PostAsJsonAsync("/api/v1/auth/dev-login", new
        {
            email,
            fullName = email.Split('@')[0],
            sysRole
        });
        res.EnsureSuccessStatusCode();
        var payload = await res.Content.ReadFromJsonAsync<JsonElement>();
        var token = payload.GetProperty("accessToken").GetString()!;
        var userId = payload.GetProperty("user").GetProperty("id").GetGuid();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return (client, userId);
    }

    private static async Task<(Guid ClassId, Guid TopicId)> SetupClassAndTopicAsync(HttpClient teacher, string tag)
    {
        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Hybrid Import Class {tag}"
        });
        clsRes.EnsureSuccessStatusCode();
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();

        var tRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"HybridTopic-{tag}",
            slug = $"hybrid-topic-{tag}",
            sortOrder = 1
        });
        tRes.EnsureSuccessStatusCode();
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        return (classId, topicId);
    }

    private static async Task<HttpResponseMessage> PostMultipartImportAsync(
        HttpClient client,
        string url,
        Guid classId,
        string mode,
        string fileName,
        byte[] content)
    {
        using var form = new MultipartFormDataContent();
        var fileContent = new ByteArrayContent(content);
        fileContent.Headers.ContentType = MediaTypeHeaderValue.Parse("application/octet-stream");
        form.Add(fileContent, "file", fileName);
        form.Add(new StringContent(classId.ToString()), "classId");
        form.Add(new StringContent(mode), "mode");
        return await client.PostAsync(url, form);
    }

    private static byte[] BuildRuleTestDocx()
    {
        const string documentXml = """
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Câu 1: Thủ đô của Việt Nam là gì?</w:t></w:r></w:p>
    <w:p><w:r><w:t>*A. Hà Nội</w:t></w:r></w:p>
    <w:p><w:r><w:t>B. Hải Phòng</w:t></w:r></w:p>
    <w:p><w:r><w:t>Độ khó: 3</w:t></w:r></w:p>
    <w:p><w:r><w:t>Câu 2: Giao thức truyền siêu văn bản bảo mật?</w:t></w:r></w:p>
    <w:p><w:r><w:t>A. HTTP</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>B. HTTPS</w:t></w:r></w:p>
    <w:p><w:r><w:t>Câu 3: Ràng buộc khóa chính trong SQL viết như thế nào?</w:t></w:r></w:p>
    <w:p><w:r><w:t>Loại: Tự luận ngắn</w:t></w:r></w:p>
    <w:p><w:r><w:t>Đáp án: PRIMARY KEY</w:t></w:r></w:p>
    <w:p><w:r><w:t>Question 4: Missing answer test?</w:t></w:r></w:p>
    <w:p><w:r><w:t>A. Option 1</w:t></w:r></w:p>
    <w:p><w:r><w:t>B. Option 2</w:t></w:r></w:p>
  </w:body>
</w:document>
""";
        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var entry = zip.CreateEntry("word/document.xml");
            using var writer = new StreamWriter(entry.Open(), Encoding.UTF8);
            writer.Write(documentXml);
        }
        return ms.ToArray();
    }

    private static byte[] BuildTextPdf(params string[] lines)
    {
        var builder = new PdfDocumentBuilder();
        var page = builder.AddPage(PageSize.A4);
        var font = builder.AddStandard14Font(Standard14Font.Helvetica);
        var y = 780;
        foreach (var line in lines)
        {
            page.AddText(line, 12, new PdfPoint(50, y), font);
            y -= 20;
        }
        return builder.Build();
    }

    private static byte[] BuildEmptyPdf()
    {
        var builder = new PdfDocumentBuilder();
        builder.AddPage(PageSize.A4);
        return builder.Build();
    }
}
