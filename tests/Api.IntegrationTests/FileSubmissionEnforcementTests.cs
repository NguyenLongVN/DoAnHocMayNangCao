using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Modules.Classroom.Infrastructure.Configurations;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class FileSubmissionEnforcementTests(TestWebAppFactory factory)
{
    private static async Task<JsonElement> ReadJsonAsync(HttpResponseMessage res)
    {
        var raw = await res.Content.ReadAsStringAsync();
        Assert.True(res.IsSuccessStatusCode, $"Expected 2xx, got {(int)res.StatusCode}: {raw}");
        return JsonDocument.Parse(raw).RootElement;
    }

    private async Task<(HttpClient Teacher, HttpClient Student, Guid ClassId)> SetupClassAsync(string tag)
    {
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"fse_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"fse_s_{tag}@gmail.com");

        var cls = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"File Policy Class {tag}"
        }));
        var classId = cls.GetProperty("id").GetGuid();
        var joinCode = cls.GetProperty("joinCode").GetString()!;
        await ReadJsonAsync(await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode }));
        return (teacher, student, classId);
    }

    [Fact]
    public async Task Homework_RequireFileSubmission_RejectsTextOnly_InvalidExt_AndFakeMagicBytes_AcceptsValidPdf()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, student, classId) = await SetupClassAsync(tag);

        var created = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = "Bài tập bắt buộc nộp PDF/DOCX",
            instructions = "Nộp file báo cáo thực hành",
            assignmentType = "HOMEWORK",
            status = "PUBLISHED",
            maxScore = 10m,
            requireFileSubmission = true,
            allowedFileExtensions = new[] { ".pdf", "docx" },
            maxFileSizeMb = 5
        }));
        var assignmentId = created.GetProperty("id").GetGuid();
        Assert.True(created.GetProperty("requireFileSubmission").GetBoolean());

        var work = await ReadJsonAsync(await student.GetAsync($"/api/v1/assignments/{assignmentId}/my-work"));
        Assert.True(work.GetProperty("assignment").GetProperty("requireFileSubmission").GetBoolean());
        Assert.Equal(5, work.GetProperty("assignment").GetProperty("maxFileSizeMb").GetInt32());

        // 1. Text-only submission -> 400 FILE_REQUIRED
        var textOnlyRes = await student.PostAsJsonAsync($"/api/v1/assignments/{assignmentId}/submissions", new
        {
            textContent = "ewrtdyfgyiu"
        });
        Assert.Equal(HttpStatusCode.BadRequest, textOnlyRes.StatusCode);
        var textOnlyErr = JsonDocument.Parse(await textOnlyRes.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("FILE_REQUIRED", textOnlyErr.GetProperty("errorCode").GetString());

        // 2. Presign with disallowed extension (.txt) -> 400 INVALID_FILE_FORMAT
        var txtPresignRes = await student.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId,
            assignmentId,
            purpose = "SUBMISSION",
            fileName = "notes.txt",
            contentType = "text/plain",
            fileSizeBytes = 128
        });
        Assert.Equal(HttpStatusCode.BadRequest, txtPresignRes.StatusCode);
        var txtErr = JsonDocument.Parse(await txtPresignRes.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("INVALID_FILE_FORMAT", txtErr.GetProperty("errorCode").GetString());

        // 3. Upload a fake .pdf (plain text bytes renamed to fake.pdf) -> submit rejected 400 INVALID_FILE_FORMAT
        var fakeBytes = "ewrtdyfgyiu plain text pretending to be pdf"u8.ToArray();
        var fakeSigned = await ReadJsonAsync(await student.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId,
            assignmentId,
            purpose = "SUBMISSION",
            fileName = "fake.pdf",
            contentType = "application/pdf",
            fileSizeBytes = fakeBytes.Length
        }));
        using (var fakeBody = new ByteArrayContent(fakeBytes))
        {
            fakeBody.Headers.ContentType = new("application/pdf");
            (await student.PutAsync(fakeSigned.GetProperty("uploadUrl").GetString(), fakeBody)).EnsureSuccessStatusCode();
        }
        var fakeSubmitRes = await student.PostAsJsonAsync($"/api/v1/assignments/{assignmentId}/submissions", new
        {
            textContent = "ghi chú",
            attachmentKey = fakeSigned.GetProperty("objectKey").GetString(),
            attachmentMime = "application/pdf"
        });
        Assert.Equal(HttpStatusCode.BadRequest, fakeSubmitRes.StatusCode);
        var fakeErr = JsonDocument.Parse(await fakeSubmitRes.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("INVALID_FILE_FORMAT", fakeErr.GetProperty("errorCode").GetString());

        // 4. Upload real %PDF- file and submit -> 201 Created
        var pdfBytes = "%PDF-1.4 valid report"u8.ToArray();
        var okSigned = await ReadJsonAsync(await student.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId,
            assignmentId,
            purpose = "SUBMISSION",
            fileName = "bao-cao.pdf",
            contentType = "application/pdf",
            fileSizeBytes = pdfBytes.Length
        }));
        using (var okBody = new ByteArrayContent(pdfBytes))
        {
            okBody.Headers.ContentType = new("application/pdf");
            (await student.PutAsync(okSigned.GetProperty("uploadUrl").GetString(), okBody)).EnsureSuccessStatusCode();
        }
        var okSubmit = await ReadJsonAsync(await student.PostAsJsonAsync($"/api/v1/assignments/{assignmentId}/submissions", new
        {
            attachmentKey = okSigned.GetProperty("objectKey").GetString(),
            attachmentMime = "application/pdf"
        }));
        Assert.Equal("SUBMITTED", okSubmit.GetProperty("status").GetString());
    }

    [Fact]
    public async Task ExamQuestion_FileUpload_EnforcesAllowedExtensionsAndMagicBytes()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, student, classId) = await SetupClassAsync(tag);

        var asg = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = "Thực hành Python nộp mã nguồn",
            assignmentType = "EXAM",
            status = "DRAFT",
            maxScore = 10m
        }));
        var assignmentId = asg.GetProperty("id").GetGuid();

        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/assignments/{assignmentId}/questions", new
        {
            questions = new[]
            {
                new
                {
                    position = 1,
                    questionType = "FILE",
                    interactionType = "FILE_UPLOAD",
                    content = "Nộp file code .py hoặc .zip",
                    maxPoints = 10m,
                    interactionConfig = new { allowedExtensions = new[] { ".py", ".zip" }, maxFileSizeMb = 5 }
                }
            }
        }));

        var detail = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/assignments/{assignmentId}"));
        var rv = detail.GetProperty("assignment").GetProperty("rowVersion").GetInt32();
        await ReadJsonAsync(await teacher.PatchAsJsonAsync($"/api/v1/assignments/{assignmentId}", new
        {
            title = "Thực hành Python nộp mã nguồn",
            maxScore = 10m,
            status = "PUBLISHED",
            rowVersion = rv
        }));

        var work = await ReadJsonAsync(await student.GetAsync($"/api/v1/assignments/{assignmentId}/my-work"));
        var qId = work.GetProperty("questions")[0].GetProperty("id").GetGuid();

        // 1. Submit without any file -> 400 FILE_REQUIRED
        var emptySubmit = await student.PostAsJsonAsync($"/api/v1/assignments/{assignmentId}/submit-answers", new
        {
            rowVersion = (int?)null,
            answers = new[] { new { assignmentQuestionId = qId, selectedOptionIds = Array.Empty<string>(), clientSeq = 1 } }
        });
        Assert.Equal(HttpStatusCode.BadRequest, emptySubmit.StatusCode);

        // 2. Presign .txt for question expecting .py/.zip -> 400 INVALID_FILE_FORMAT
        var badPresign = await student.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId,
            assignmentId,
            questionId = qId,
            purpose = "SUBMISSION",
            fileName = "wrong.txt",
            contentType = "text/plain",
            fileSizeBytes = 20
        });
        Assert.Equal(HttpStatusCode.BadRequest, badPresign.StatusCode);

        // 3. Upload fake .zip (plain text bytes) via un-scoped presign, then submit -> 400 INVALID_FILE_FORMAT
        var fakeZipBytes = "not-really-a-zip"u8.ToArray();
        var fakeZipSigned = await ReadJsonAsync(await student.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId,
            purpose = "SUBMISSION",
            fileName = "fake.zip",
            contentType = "application/zip",
            fileSizeBytes = fakeZipBytes.Length
        }));
        using (var body = new ByteArrayContent(fakeZipBytes))
        {
            body.Headers.ContentType = new("application/zip");
            (await student.PutAsync(fakeZipSigned.GetProperty("uploadUrl").GetString(), body)).EnsureSuccessStatusCode();
        }
        var fakeZipSubmit = await student.PostAsJsonAsync($"/api/v1/assignments/{assignmentId}/submit-answers", new
        {
            rowVersion = (int?)null,
            answers = new[]
            {
                new
                {
                    assignmentQuestionId = qId,
                    selectedOptionIds = Array.Empty<string>(),
                    attachmentKey = fakeZipSigned.GetProperty("objectKey").GetString(),
                    clientSeq = 1
                }
            }
        });
        Assert.Equal(HttpStatusCode.BadRequest, fakeZipSubmit.StatusCode);
        var fakeZipErr = JsonDocument.Parse(await fakeZipSubmit.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("INVALID_FILE_FORMAT", fakeZipErr.GetProperty("errorCode").GetString());

        // 4. Upload valid .py -> submit succeeds 200 OK
        var pyBytes = "print('Hello SmartClass')"u8.ToArray();
        var pySigned = await ReadJsonAsync(await student.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId,
            assignmentId,
            questionId = qId,
            purpose = "SUBMISSION",
            fileName = "solution.py",
            contentType = "text/x-python",
            fileSizeBytes = pyBytes.Length
        }));
        using (var body = new ByteArrayContent(pyBytes))
        {
            body.Headers.ContentType = new("text/x-python");
            (await student.PutAsync(pySigned.GetProperty("uploadUrl").GetString(), body)).EnsureSuccessStatusCode();
        }
        var okKey = pySigned.GetProperty("objectKey").GetString()!;
        var okSubmit = await ReadJsonAsync(await student.PostAsJsonAsync($"/api/v1/assignments/{assignmentId}/submit-answers", new
        {
            rowVersion = (int?)null,
            answers = new[]
            {
                new
                {
                    assignmentQuestionId = qId,
                    selectedOptionIds = Array.Empty<string>(),
                    attachmentKey = okKey,
                    clientSeq = 2,
                    structuredAnswer = new { fileKey = okKey, fileName = "solution.py" }
                }
            }
        }));
        Assert.True(okSubmit.GetProperty("hasSubmitted").GetBoolean());
    }

    [Fact]
    public async Task Homework_OptionalFileSubmission_AllowsTextOnlyAsBefore()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, student, classId) = await SetupClassAsync(tag);

        var created = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = "Bài tập tự luận không bắt buộc tệp",
            instructions = "Trả lời ngắn gọn",
            assignmentType = "HOMEWORK",
            status = "PUBLISHED",
            maxScore = 10m,
            requireFileSubmission = false
        }));
        var assignmentId = created.GetProperty("id").GetGuid();

        var sub = await ReadJsonAsync(await student.PostAsJsonAsync($"/api/v1/assignments/{assignmentId}/submissions", new
        {
            textContent = "Câu trả lời dạng văn bản thuần túy"
        }));
        Assert.Equal("SUBMITTED", sub.GetProperty("status").GetString());
    }
}
