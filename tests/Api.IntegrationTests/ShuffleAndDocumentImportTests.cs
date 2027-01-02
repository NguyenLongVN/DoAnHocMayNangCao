using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Modules.Classroom.Infrastructure.Configurations;
using UglyToad.PdfPig.Content;
using UglyToad.PdfPig.Core;
using UglyToad.PdfPig.Fonts.Standard14Fonts;
using UglyToad.PdfPig.Writer;

namespace Api.IntegrationTests;

public sealed partial class Step4ExamCoreTests
{
    [Fact]
    public async Task AssignmentAndQuiz_ShuffleDeterministicallyWithinSections_PreserveTrueFalse_AndGradeByOptionId()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"shf_t{tag}@gmail.com", "TEACHER");
        var (studentA, _, _, _) = await factory.CreateAuthenticatedClientAsync($"shf_a{tag}@gmail.com");
        var (studentB, _, _, _) = await factory.CreateAuthenticatedClientAsync($"shf_b{tag}@gmail.com");

        var (classId, topicId, q1Id, _) = await SetupClassAndQuestionsAsync(teacher, studentA, tag);
        var cls = await Json(await teacher.GetAsync($"/api/v1/classes/{classId}"));
        await Json(await studentB.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = cls.GetProperty("joinCode") }));

        // 1. Assignment deterministic per-student shuffle across 2 sections
        var asgRes = await Json(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = $"Đề đảo {tag}",
            maxScore = 8m,
            status = "DRAFT",
            assignmentType = "EXAM",
            shuffleQuestions = true,
            shuffleOptions = true,
            topics = new[] { new { topicId, weight = 1.0m } }
        }));
        var assignmentId = asgRes.GetProperty("id").GetGuid();

        var inputQuestions = new List<object>();
        for (var i = 1; i <= 5; i++)
        {
            inputQuestions.Add(new
            {
                position = i,
                questionType = "SINGLE",
                content = $"P1-Q{i}",
                maxPoints = 1m,
                sectionTitle = "Phần 1: Trắc nghiệm",
                options = new[]
                {
                    new { label = "A", content = $"Opt1-{i}", isCorrect = true, position = 1 },
                    new { label = "B", content = $"Opt2-{i}", isCorrect = false, position = 2 },
                    new { label = "C", content = $"Opt3-{i}", isCorrect = false, position = 3 },
                    new { label = "D", content = $"Opt4-{i}", isCorrect = false, position = 4 },
                }
            });
        }
        // Preset Đúng/Sai in Phần 2 + 2 more questions in Phần 2
        inputQuestions.Add(new
        {
            position = 6,
            questionType = "SINGLE",
            content = "P2-TF",
            maxPoints = 1m,
            sectionTitle = "Phần 2: Đúng sai",
            options = new[]
            {
                new { label = "A", content = "Sai", isCorrect = false, position = 1 },
                new { label = "B", content = "Đúng", isCorrect = true, position = 2 },
            }
        });
        inputQuestions.Add(new
        {
            position = 7,
            questionType = "SINGLE",
            content = "P2-Q2",
            maxPoints = 1m,
            sectionTitle = "Phần 2: Đúng sai",
            options = new[]
            {
                new { label = "A", content = "X", isCorrect = true, position = 1 },
                new { label = "B", content = "Y", isCorrect = false, position = 2 },
            }
        });
        inputQuestions.Add(new
        {
            position = 8,
            questionType = "SINGLE",
            content = "P2-Q3",
            maxPoints = 1m,
            sectionTitle = "Phần 2: Đúng sai",
            options = new[]
            {
                new { label = "A", content = "M", isCorrect = true, position = 1 },
                new { label = "B", content = "N", isCorrect = false, position = 2 },
            }
        });

        await Json(await teacher.PutAsJsonAsync($"/api/v1/assignments/{assignmentId}/questions", new { questions = inputQuestions }));
        var detailBeforePub = await Json(await teacher.GetAsync($"/api/v1/assignments/{assignmentId}"));
        var rv = detailBeforePub.GetProperty("assignment").GetProperty("rowVersion").GetInt32();

        await Json(await teacher.PatchAsJsonAsync($"/api/v1/assignments/{assignmentId}", new
        {
            title = $"Đề đảo {tag}",
            maxScore = 8m,
            status = "PUBLISHED",
            assignmentType = "EXAM",
            shuffleQuestions = true,
            shuffleOptions = true,
            rowVersion = rv,
            topics = new[] { new { topicId, weight = 1.0m } }
        }));

        var workA1 = await Json(await studentA.GetAsync($"/api/v1/assignments/{assignmentId}/my-work"));
        var workA2 = await Json(await studentA.GetAsync($"/api/v1/assignments/{assignmentId}/my-work"));
        var workB = await Json(await studentB.GetAsync($"/api/v1/assignments/{assignmentId}/my-work"));

        var qIdsA1 = workA1.GetProperty("questions").EnumerateArray().Select(q => q.GetProperty("id").GetGuid()).ToList();
        var qIdsA2 = workA2.GetProperty("questions").EnumerateArray().Select(q => q.GetProperty("id").GetGuid()).ToList();
        var qIdsB = workB.GetProperty("questions").EnumerateArray().Select(q => q.GetProperty("id").GetGuid()).ToList();

        // Same student F5 gets identical question & option order
        Assert.Equal(qIdsA1, qIdsA2);
        var optsA1 = workA1.GetProperty("questions")[0].GetProperty("options").EnumerateArray().Select(o => o.GetProperty("id").GetString()).ToList();
        var optsA2 = workA2.GetProperty("questions")[0].GetProperty("options").EnumerateArray().Select(o => o.GetProperty("id").GetString()).ToList();
        Assert.Equal(optsA1, optsA2);

        // Two students get different order (with 5! * 3! permutations)
        Assert.NotEqual(qIdsA1, qIdsB);

        // Section grouping preserved: first 5 questions are Phần 1, last 3 are Phần 2
        var sectionsA = workA1.GetProperty("questions").EnumerateArray().Select(q => q.GetProperty("sectionTitle").GetString()).ToList();
        Assert.All(sectionsA.Take(5), s => Assert.Equal("Phần 1: Trắc nghiệm", s));
        Assert.All(sectionsA.Skip(5), s => Assert.Equal("Phần 2: Đúng sai", s));

        // Đúng/Sai preset always keeps "Đúng" first and "Sai" second
        var tfQuestion = workA1.GetProperty("questions").EnumerateArray().First(q => q.GetProperty("content").GetString() == "P2-TF");
        var tfOpts = tfQuestion.GetProperty("options").EnumerateArray().ToList();
        Assert.Equal("Đúng", tfOpts[0].GetProperty("content").GetString());
        Assert.Equal("Sai", tfOpts[1].GetProperty("content").GetString());

        // Map correct option IDs from teacher detail and submit shuffled answers for Student A -> 8/8 full score!
        var correctByQId = detailBeforePub.GetProperty("questions").EnumerateArray().ToDictionary(
            q => q.GetProperty("id").GetGuid(),
            q => q.GetProperty("options").EnumerateArray().First(o => o.GetProperty("isCorrect").GetBoolean()).GetProperty("id").GetString()!);

        var submitPayload = new
        {
            answers = workA1.GetProperty("questions").EnumerateArray().Select((q, idx) =>
            {
                var qid = q.GetProperty("id").GetGuid();
                return new
                {
                    assignmentQuestionId = qid,
                    selectedOptionIds = new[] { correctByQId[qid] },
                    clientSeq = idx + 1
                };
            }).ToList()
        };
        var subRes = await Json(await studentA.PostAsJsonAsync($"/api/v1/assignments/{assignmentId}/submit-answers", submitPayload));
        Assert.Equal(8m, subRes.GetProperty("score").GetDecimal());

        // 2. Quiz preserves section order & True/False order during shuffle
        var tfBankRes = await Json(await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "SINGLE",
            content = $"Quiz Đúng Sai {tag}",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "Sai", isCorrect = false, position = 1 },
                new { label = "B", content = "Đúng", isCorrect = true, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        }));
        var tfBankId = tfBankRes.GetProperty("id").GetGuid();

        var quizRes = await Json(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"Quiz đảo phần {tag}",
            selectionMode = "MANUAL",
            maxScore = 10m,
            durationMinutes = 20,
            shuffleQuestions = true,
            shuffleOptions = true,
            questions = new[]
            {
                new { questionId = q1Id, position = 1, maxPoints = 5m, sectionTitle = "Phần 1" },
                new { questionId = tfBankId, position = 2, maxPoints = 5m, sectionTitle = "Phần 2" }
            }
        }));
        var quizId = quizRes.GetProperty("id").GetGuid();
        await Json(await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null));

        var startA = await Json(await studentA.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null));
        var startQs = startA.GetProperty("questions").EnumerateArray().ToList();
        Assert.Equal("2 + 2 = ?", startQs[0].GetProperty("contentSnapshot").GetString());
        Assert.Equal($"Quiz Đúng Sai {tag}", startQs[1].GetProperty("contentSnapshot").GetString());

        var quizTfOpts = startQs[1].GetProperty("optionsSnapshot").EnumerateArray().ToList();
        Assert.Equal("Đúng", quizTfOpts[0].GetProperty("content").GetString());
        Assert.Equal("Sai", quizTfOpts[1].GetProperty("content").GetString());
    }

    [Fact]
    public async Task ImportDocument_ParsesDocxAndPdf_AndEnforcesMagicBytesAndRbac()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"imp_t{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"imp_s{tag}@gmail.com");
        (await teacher.PostAsJsonAsync("/api/v1/classes", new { subjectId = SubjectConfiguration.CsSubjectId, name = $"Import CS {tag}" })).EnsureSuccessStatusCode();

        // 1. STUDENT forbidden (403)
        var docxBytes = BuildSampleDocx();
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"imp_adm{tag}@gmail.com", "ADMIN");
        var (other, _, _, _) = await factory.CreateAuthenticatedClientAsync($"imp_other{tag}@gmail.com", "TEACHER");
        var (classId, _, _, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var importUrl = $"/api/v1/questions/import-document?targetMode=QUIZ&classId={classId}";
        Assert.Equal(HttpStatusCode.OK, (await PostMultipartFileAsync(admin, importUrl, "exam.docx", docxBytes)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await PostMultipartFileAsync(other, importUrl, "exam.docx", docxBytes)).StatusCode);
        var studentRes = await PostMultipartFileAsync(student, "/api/v1/questions/import-document?targetMode=QUIZ", "de-thi.docx", docxBytes);
        Assert.Equal(HttpStatusCode.Forbidden, studentRes.StatusCode);

        // 2. Spoofed .docx fails magic bytes check (400)
        var fakeDocx = Encoding.UTF8.GetBytes("not a zip archive");
        var fakeRes = await PostMultipartFileAsync(teacher, "/api/v1/questions/import-document", "fake.docx", fakeDocx);
        Assert.Equal(HttpStatusCode.BadRequest, fakeRes.StatusCode);

        // 3. Valid .docx with 2 sections, *A., underline/red formatting, MULTI Đáp án, True/False via trailing table, and SHORT
        var parsedDocx = await Json(await PostMultipartFileAsync(teacher, "/api/v1/questions/import-document?targetMode=QUIZ", "de-tin-11.docx", docxBytes));
        var summary = parsedDocx.GetProperty("summary");
        Assert.Equal(5, summary.GetProperty("totalQuestions").GetInt32());
        Assert.Equal(2, summary.GetProperty("sectionCount").GetInt32());

        var sections = parsedDocx.GetProperty("sections").EnumerateArray().ToList();
        Assert.Equal("Phần I: Trắc nghiệm", sections[0].GetProperty("title").GetString());
        Assert.Equal("Phần II: Tự luận", sections[1].GetProperty("title").GetString());

        var sec1Qs = sections[0].GetProperty("questions").EnumerateArray().ToList();
        Assert.Equal(4, sec1Qs.Count);

        // Q1: *A.
        Assert.Equal("SINGLE", sec1Qs[0].GetProperty("questionType").GetString());
        Assert.True(sec1Qs[0].GetProperty("options")[0].GetProperty("isCorrect").GetBoolean());

        // Q2: underline + red color on option B
        Assert.Equal("SINGLE", sec1Qs[1].GetProperty("questionType").GetString());
        Assert.False(sec1Qs[1].GetProperty("options")[0].GetProperty("isCorrect").GetBoolean());
        Assert.True(sec1Qs[1].GetProperty("options")[1].GetProperty("isCorrect").GetBoolean());

        // Q3: MULTI via "Đáp án: A, C" + explanation
        Assert.Equal("MULTI", sec1Qs[2].GetProperty("questionType").GetString());
        Assert.True(sec1Qs[2].GetProperty("options")[0].GetProperty("isCorrect").GetBoolean());
        Assert.True(sec1Qs[2].GetProperty("options")[2].GetProperty("isCorrect").GetBoolean());
        Assert.Contains("Chính xác", sec1Qs[2].GetProperty("explanation").GetString());

        // Q4: True/False preset resolved from trailing answer table (4 -> B "Sai")
        Assert.True(sec1Qs[3].GetProperty("isTrueFalsePreset").GetBoolean());
        Assert.False(sec1Qs[3].GetProperty("options")[0].GetProperty("isCorrect").GetBoolean());
        Assert.True(sec1Qs[3].GetProperty("options")[1].GetProperty("isCorrect").GetBoolean());

        // Q5: SHORT with accepted answer
        var sec2Qs = sections[1].GetProperty("questions").EnumerateArray().ToList();
        Assert.Equal("SHORT", sec2Qs[0].GetProperty("questionType").GetString());
        Assert.Equal("HAVING", sec2Qs[0].GetProperty("acceptedAnswers")[0].GetString());

        // 4. Valid text-layer PDF
        var pdfBytes = BuildTextPdf(
            "1. Which SQL command retrieves data?",
            "A. INSERT",
            "B. SELECT",
            "C. DELETE",
            "Key: B");
        Assert.Equal(HttpStatusCode.OK, (await PostMultipartFileAsync(admin, importUrl, "exam.pdf", pdfBytes)).StatusCode);
        var parsedPdf = await Json(await PostMultipartFileAsync(teacher, "/api/v1/questions/import-document?targetMode=QUIZ", "de.pdf", pdfBytes));
        Assert.Equal(1, parsedPdf.GetProperty("summary").GetProperty("totalQuestions").GetInt32());
        Assert.True(parsedPdf.GetProperty("sections")[0].GetProperty("questions")[0].GetProperty("options")[1].GetProperty("isCorrect").GetBoolean());

        // 5. Empty/scanned PDF without text layer -> 422
        var emptyPdf = BuildEmptyPdf();
        var emptyRes = await PostMultipartFileAsync(teacher, "/api/v1/questions/import-document", "scan.pdf", emptyPdf);
        Assert.Equal((HttpStatusCode)422, emptyRes.StatusCode);
    }

    private static async Task<HttpResponseMessage> PostMultipartFileAsync(
        HttpClient client, string url, string fileName, byte[] content)
    {
        using var form = new MultipartFormDataContent();
        var fileContent = new ByteArrayContent(content);
        fileContent.Headers.ContentType = MediaTypeHeaderValue.Parse("application/octet-stream");
        form.Add(fileContent, "file", fileName);
        return await client.PostAsync(url, form);
    }

    private static byte[] BuildSampleDocx()
    {
        const string documentXml = """
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Phần I: Trắc nghiệm</w:t></w:r></w:p>
    <w:p><w:r><w:t>Câu 1: Hệ điều hành có chức năng gì?</w:t></w:r></w:p>
    <w:p><w:r><w:t>*A. Quản lý phần cứng và phần mềm</w:t></w:r></w:p>
    <w:p><w:r><w:t>B. Chỉ dùng để vẽ tranh</w:t></w:r></w:p>
    <w:p><w:r><w:t>Câu 2: Cổng logic nào cho kết quả 1 khi cả 2 đầu vào bằng 1?</w:t></w:r></w:p>
    <w:p><w:r><w:t>A. OR</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:u w:val="single"/><w:color w:val="FF0000"/></w:rPr><w:t>B. AND</w:t></w:r></w:p>
    <w:p><w:r><w:t>C. XOR</w:t></w:r></w:p>
    <w:p><w:r><w:t>Câu 3: Chọn các đặc điểm của phần mềm nguồn mở:</w:t></w:r></w:p>
    <w:p><w:r><w:t>A. Công khai mã nguồn</w:t></w:r></w:p>
    <w:p><w:r><w:t>B. Độc quyền đóng kín</w:t></w:r></w:p>
    <w:p><w:r><w:t>C. Cho phép sửa đổi và phân phối lại</w:t></w:r></w:p>
    <w:p><w:r><w:t>Đáp án: A, C</w:t></w:r></w:p>
    <w:p><w:r><w:t>Giải thích: Chính xác theo định nghĩa phần mềm nguồn mở.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Câu 4: Khóa chính có thể nhận giá trị NULL.</w:t></w:r></w:p>
    <w:p><w:r><w:t>A. Đúng</w:t></w:r><w:tab/><w:r><w:t>B. Sai</w:t></w:r></w:p>
    <w:p><w:r><w:t>Phần II: Tự luận</w:t></w:r></w:p>
    <w:p><w:r><w:t>Câu 5: Viết từ khóa SQL lọc nhóm sau GROUP BY:</w:t></w:r></w:p>
    <w:p><w:r><w:t>Đáp án: HAVING</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Câu 4</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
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
