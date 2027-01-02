using System.IO.Compression;
using System.Net.Http.Json;
using System.Security;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Dapper;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Modules.QuestionBank.Domain;
using Modules.QuestionBank.Infrastructure;
using Npgsql;
using Shared.Kernel.Authorization;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Interactions;
using Shared.Kernel.Results;

namespace Modules.QuestionBank.Application;

public sealed record HybridParsedOptionDto(string Label, string Content, bool IsCorrect);

public sealed record HybridParsedQuestionDto(
    string TempId,
    int OrderIndex,
    string Content,
    string QuestionType,
    short Difficulty,
    List<HybridParsedOptionDto> Options,
    string? CorrectAnswerText,
    string? Explanation,
    List<string> ValidationErrors);

public sealed record ParseQuestionsResponse(
    string ModeUsed,
    string FileName,
    int TotalDetected,
    int ValidCount,
    int WarningCount,
    bool SuggestAiMode,
    List<string> GlobalWarnings,
    List<HybridParsedQuestionDto> Items);

public sealed record CommitQuestionOptionInput(string Label, string Content, bool IsCorrect);

public sealed record CommitImportedQuestionItemDto(
    string Content,
    string QuestionType,
    short Difficulty,
    List<CommitQuestionOptionInput>? Options,
    string? CorrectAnswerText,
    string? Explanation,
    List<Guid>? TopicIds);

public sealed record CommitImportedQuestionsRequest(
    Guid ClassId,
    Guid? QuizId,
    List<CommitImportedQuestionItemDto> Items);

public sealed record CommittedQuestionSummaryDto(
    Guid Id,
    string Content,
    string QuestionType,
    short Difficulty,
    List<CommitQuestionOptionInput> Options,
    string? CorrectAnswerText,
    string? Explanation,
    List<Guid> TopicIds);

public sealed record CommitImportedQuestionsResponse(
    int ImportedCount,
    List<Guid> QuestionIds,
    int AddedToQuizCount,
    List<CommittedQuestionSummaryDto> CreatedQuestions);

public sealed record HybridAiQuestionPayload(
    string Content,
    string QuestionType,
    short Difficulty,
    List<HybridParsedOptionDto>? Options,
    string? CorrectAnswerText,
    string? Explanation);

public sealed record HybridAiExtractRequest(
    string FileName,
    string TextContent,
    string? FileBase64,
    string? MimeType,
    int MaxQuestions = 100);

public sealed record HybridAiExtractResult(
    string Status,
    string? ErrorCode,
    string Message,
    List<HybridAiQuestionPayload> Questions);

public interface IHybridAiExtractor
{
    Task<HybridAiExtractResult> ExtractQuestionsAsync(HybridAiExtractRequest req, CancellationToken ct);
}

internal sealed class HttpHybridAiExtractor(
    IHttpClientFactory httpClientFactory,
    IConfiguration configuration,
    ILogger<HttpHybridAiExtractor> logger) : IHybridAiExtractor
{
    private sealed record PythonExtractApiResponse(
        [property: JsonPropertyName("status")] string Status,
        [property: JsonPropertyName("error_code")] string? ErrorCode,
        [property: JsonPropertyName("message")] string Message,
        [property: JsonPropertyName("questions")] List<PythonExtractedQuestion>? Questions);

    private sealed record PythonExtractedOption(
        [property: JsonPropertyName("label")] string? Label,
        [property: JsonPropertyName("content")] string? Content,
        [property: JsonPropertyName("is_correct")] bool IsCorrect);

    private sealed record PythonExtractedQuestion(
        [property: JsonPropertyName("content")] string? Content,
        [property: JsonPropertyName("question_type")] string? QuestionType,
        [property: JsonPropertyName("difficulty")] int Difficulty,
        [property: JsonPropertyName("options")] List<PythonExtractedOption>? Options,
        [property: JsonPropertyName("correct_answer_text")] string? CorrectAnswerText,
        [property: JsonPropertyName("explanation")] string? Explanation);

    public async Task<HybridAiExtractResult> ExtractQuestionsAsync(HybridAiExtractRequest req, CancellationToken ct)
    {
        var baseUrl = configuration["AiService:BaseUrl"];
        if (string.IsNullOrWhiteSpace(baseUrl))
        {
            return new HybridAiExtractResult(
                "UNAVAILABLE",
                "AI_NOT_CONFIGURED",
                "Dịch vụ AI chưa được cấu hình (thiếu AiService:BaseUrl). Vui lòng dùng chế độ phân tích chuẩn hoặc cấu hình AI Service.",
                []);
        }

        var token = configuration["AiService:InternalToken"] ?? "dev_internal_ai_key";
        try
        {
            var client = httpClientFactory.CreateClient("AiService");
            client.Timeout = TimeSpan.FromSeconds(55);
            using var httpReq = new HttpRequestMessage(
                HttpMethod.Post,
                $"{baseUrl.TrimEnd('/')}/internal/questions/import-extract");
            httpReq.Headers.Add("X-Service-Token", token);
            httpReq.Content = JsonContent.Create(new
            {
                text_content = req.TextContent,
                file_base64 = req.FileBase64,
                mime_type = req.MimeType,
                file_name = req.FileName,
                max_questions = req.MaxQuestions,
            });

            using var resp = await client.SendAsync(httpReq, ct);
            if (!resp.IsSuccessStatusCode)
            {
                logger.LogWarning("AI Service import-extract returned HTTP {StatusCode}.", (int)resp.StatusCode);
                return new HybridAiExtractResult(
                    "UNAVAILABLE",
                    "AI_IMPORT_UNAVAILABLE",
                    "Dịch vụ AI tạm thời không khả dụng. Vui lòng thử lại sau ít phút hoặc dùng chế độ phân tích chuẩn.",
                    []);
            }

            var body = await resp.Content.ReadFromJsonAsync<PythonExtractApiResponse>(cancellationToken: ct);
            if (body is null)
            {
                return new HybridAiExtractResult(
                    "UNAVAILABLE",
                    "AI_IMPORT_UNAVAILABLE",
                    "Phản hồi từ dịch vụ AI không hợp lệ.",
                    []);
            }

            var questions = (body.Questions ?? [])
                .Select(q => new HybridAiQuestionPayload(
                    Content: q.Content ?? string.Empty,
                    QuestionType: q.QuestionType ?? "SINGLE",
                    Difficulty: (short)Math.Clamp(q.Difficulty == 0 ? 2 : q.Difficulty, 1, 5),
                    Options: (q.Options ?? [])
                        .Select(o => new HybridParsedOptionDto(
                            o.Label ?? string.Empty,
                            o.Content ?? string.Empty,
                            o.IsCorrect))
                        .ToList(),
                    CorrectAnswerText: q.CorrectAnswerText,
                    Explanation: q.Explanation))
                .ToList();

            return new HybridAiExtractResult(body.Status, body.ErrorCode, body.Message, questions);
        }
        catch (TaskCanceledException) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning("AI Service import-extract timed out.");
            return new HybridAiExtractResult(
                "UNAVAILABLE",
                "AI_IMPORT_UNAVAILABLE",
                "Phân tích bằng AI mất quá nhiều thời gian và đã hết giờ chờ. Vui lòng thử chia nhỏ tệp hoặc dùng chế độ phân tích chuẩn.",
                []);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Failed to call AI Service import-extract.");
            return new HybridAiExtractResult(
                "UNAVAILABLE",
                "AI_IMPORT_UNAVAILABLE",
                "Không thể kết nối tới dịch vụ AI nâng cao lúc này.",
                []);
        }
    }
}

internal sealed class HybridQuestionImportService(
    QuestionBankDbContext db,
    IClassMembershipChecker membershipChecker,
    IHybridAiExtractor aiExtractor,
    IQuizDraftQuestionAppender quizAppender)
{
    private const long MaxFileBytes = 10L * 1024 * 1024;
    private const int MaxQuestionsPerImport = 100;
    private const int MaxPdfPagesForAi = 25;

    public byte[] BuildSampleTemplateDocx()
    {
        var paragraphs = new[]
        {
            "MẪU NHẬP CÂU HỎI SMARTCLASS (.DOCX)",
            "Lưu ý quy ước: Mỗi câu bắt đầu bằng 'Câu 1:', phương án 'A.', 'B.', 'C.', 'D.', kèm 'Đáp án:', 'Giải thích:' (tùy chọn), 'Độ khó: 1..5' (tùy chọn).",
            "",
            "Câu 1: Thủ đô của nước Cộng hòa Xã hội Chủ nghĩa Việt Nam là thành phố nào?",
            "A. Thành phố Hồ Chí Minh",
            "B. Hà Nội",
            "C. Đà Nẵng",
            "D. Hải Phòng",
            "Đáp án: B",
            "Giải thích: Hà Nội là thủ đô của Việt Nam.",
            "Độ khó: 1",
            "",
            "Câu 2: Những giao thức nào thuộc tầng vận chuyển (Transport Layer) trong mô hình TCP/IP?",
            "A. TCP",
            "B. HTTP",
            "C. UDP",
            "D. DNS",
            "Đáp án: A, C",
            "Giải thích: TCP và UDP là hai giao thức chính ở tầng vận chuyển.",
            "Độ khó: 2",
            "",
            "Câu 3: Giá trị gần đúng của hằng số Pi làm tròn đến 2 chữ số thập phân là bao nhiêu?",
            "Loại: Tự luận ngắn",
            "Đáp án: 3.14",
            "Giải thích: Hằng số toán học Pi ≈ 3,14159.",
            "Độ khó: 1",
        };

        var pXml = new StringBuilder();
        foreach (var line in paragraphs)
        {
            if (string.IsNullOrEmpty(line))
            {
                pXml.Append("<w:p/>");
            }
            else
            {
                pXml.Append("<w:p><w:r><w:t xml:space=\"preserve\">")
                    .Append(SecurityElement.Escape(line))
                    .Append("</w:t></w:r></w:p>");
            }
        }

        const string contentTypesXml = """
            <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
              <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
              <Default Extension="xml" ContentType="application/xml"/>
              <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
            </Types>
            """;

        const string relsXml = """
            <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
            </Relationships>
            """;

        var docXml = $"""
            <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
              <w:body>
                {pXml}
                <w:sectPr/>
              </w:body>
            </w:document>
            """;

        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            WriteZipEntry(zip, "[Content_Types].xml", contentTypesXml.Trim());
            WriteZipEntry(zip, "_rels/.rels", relsXml.Trim());
            WriteZipEntry(zip, "word/document.xml", docXml.Trim());
        }
        return ms.ToArray();
    }

    private static void WriteZipEntry(ZipArchive zip, string path, string utf8Content)
    {
        var entry = zip.CreateEntry(path, CompressionLevel.Optimal);
        using var writer = new StreamWriter(entry.Open(), new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
        writer.Write(utf8Content);
    }

    public async Task<ParseQuestionsResponse> ParseAsync(
        Guid callerId,
        Guid classId,
        IFormFile? file,
        string? rawMode,
        CancellationToken ct)
    {
        if (classId == Guid.Empty)
            throw new BadRequestException("Vui lòng chọn lớp học (classId) hợp lệ.");

        await EnsureActiveManagedClassSubjectAsync(classId, callerId, ct);

        if (file is null || file.Length == 0)
            throw new BadRequestException("Vui lòng chọn tệp Word (.docx) hoặc PDF (.pdf) hợp lệ.");

        if (file.Length > MaxFileBytes)
            throw new BadRequestException("Kích thước tệp vượt quá giới hạn tối đa 10 MB.");

        var fileName = Path.GetFileName(file.FileName ?? "document");
        var ext = Path.GetExtension(fileName).ToLowerInvariant();
        if (ext is not (".docx" or ".pdf"))
            throw new BadRequestException("Chỉ hỗ trợ tệp định dạng .docx hoặc .pdf.");

        var mode = string.IsNullOrWhiteSpace(rawMode) ? "rule" : rawMode.Trim().ToLowerInvariant();
        if (mode is not ("rule" or "ai"))
            throw new BadRequestException("Chế độ phân tích chỉ hỗ trợ 'rule' hoặc 'ai'.");

        using var ms = new MemoryStream((int)file.Length);
        await file.CopyToAsync(ms, ct);
        var bytes = ms.ToArray();

        if (!DocumentQuestionImportService.HasValidMagicBytes(ext, bytes))
            throw new BadRequestException("Nội dung tệp không khớp định dạng .docx hoặc .pdf hợp lệ.");

        if (mode == "rule")
        {
            return ParseRuleMode(fileName, ext, bytes);
        }

        return await ParseAiModeAsync(fileName, ext, bytes, ct);
    }

    private static ParseQuestionsResponse ParseRuleMode(string fileName, string ext, byte[] bytes)
    {
        List<ExtractedLine> lines;
        var globalWarnings = new List<string>();
        var suggestAiMode = false;

        if (ext == ".docx")
        {
            lines = DocumentQuestionImportService.ExtractDocxLines(bytes);
        }
        else
        {
            var (pdfLines, pageCount, totalChars) = DocumentQuestionImportService.ExtractPdfLinesWithStats(bytes);
            lines = pdfLines;
            var threshold = Math.Max(30, pageCount * 25);
            if (totalChars < threshold)
            {
                suggestAiMode = true;
                globalWarnings.Add(
                    "Tệp PDF này có thể là ảnh scan hoặc không có lớp văn bản. Bạn nên chuyển sang chế độ Phân tích nâng cao bằng AI.");
                return new ParseQuestionsResponse(
                    ModeUsed: "rule",
                    FileName: fileName,
                    TotalDetected: 0,
                    ValidCount: 0,
                    WarningCount: 0,
                    SuggestAiMode: true,
                    GlobalWarnings: globalWarnings,
                    Items: []);
            }
        }

        var legacyParsed = VietnameseExamDocumentParser.Parse(lines, "QUIZ");
        var rawQuestions = legacyParsed.Sections.SelectMany(s => s.Questions).ToList();

        if (rawQuestions.Count > MaxQuestionsPerImport)
            throw new BadRequestException($"Tệp chứa {rawQuestions.Count} câu hỏi, vượt quá giới hạn tối đa {MaxQuestionsPerImport} câu hỏi/lần nhập.");

        var items = new List<HybridParsedQuestionDto>(rawQuestions.Count);
        for (var i = 0; i < rawQuestions.Count; i++)
        {
            var q = rawQuestions[i];
            var normalized = BuildValidatedItem(
                index: i + 1,
                content: q.Content,
                rawQuestionType: q.QuestionType,
                difficulty: q.Difficulty,
                options: q.Options.Select(o => new HybridParsedOptionDto(o.Label, o.Text, o.IsCorrect)).ToList(),
                correctAnswerText: q.AcceptedAnswers.Count > 0 ? string.Join(" | ", q.AcceptedAnswers) : null,
                explanation: q.Explanation);
            items.Add(normalized);
        }

        if (items.Count == 0)
        {
            suggestAiMode = true;
            globalWarnings.Add(
                "Không tách được câu hỏi theo định dạng chuẩn. Bạn có thể tải tệp mẫu (.docx) hoặc thử chế độ Phân tích nâng cao bằng AI.");
        }

        var warningCount = items.Count(x => x.ValidationErrors.Count > 0);
        return new ParseQuestionsResponse(
            ModeUsed: "rule",
            FileName: fileName,
            TotalDetected: items.Count,
            ValidCount: items.Count - warningCount,
            WarningCount: warningCount,
            SuggestAiMode: suggestAiMode,
            GlobalWarnings: globalWarnings,
            Items: items);
    }

    private async Task<ParseQuestionsResponse> ParseAiModeAsync(
        string fileName,
        string ext,
        byte[] bytes,
        CancellationToken ct)
    {
        string textContent;
        string? fileBase64 = null;
        string? mimeType = null;

        if (ext == ".docx")
        {
            var lines = DocumentQuestionImportService.ExtractDocxLines(bytes);
            textContent = string.Join("\n", lines.Select(l => l.Text));
            if (string.IsNullOrWhiteSpace(textContent))
                throw new BadRequestException("Tệp Word không có nội dung văn bản để phân tích bằng AI.");
        }
        else
        {
            var (pdfLines, pageCount, totalChars) = DocumentQuestionImportService.ExtractPdfLinesWithStats(bytes);
            if (pageCount > MaxPdfPagesForAi)
                throw new BadRequestException($"Tệp PDF vượt quá giới hạn tối đa {MaxPdfPagesForAi} trang cho chế độ AI nâng cao.");

            textContent = string.Join("\n", pdfLines.Select(l => l.Text));
            var threshold = Math.Max(30, pageCount * 25);
            if (totalChars < threshold)
            {
                fileBase64 = Convert.ToBase64String(bytes);
                mimeType = "application/pdf";
            }
        }

        var aiResp = await aiExtractor.ExtractQuestionsAsync(
            new HybridAiExtractRequest(
                FileName: fileName,
                TextContent: textContent,
                FileBase64: fileBase64,
                MimeType: mimeType,
                MaxQuestions: MaxQuestionsPerImport),
            ct);

        if (!string.Equals(aiResp.Status, "EXTRACTED", StringComparison.OrdinalIgnoreCase))
        {
            var errorCode = string.IsNullOrWhiteSpace(aiResp.ErrorCode) ? "AI_IMPORT_UNAVAILABLE" : aiResp.ErrorCode;
            var statusCode = string.Equals(errorCode, "AI_NOT_CONFIGURED", StringComparison.OrdinalIgnoreCase) ? 503 : 422;
            throw new ExternalAiUnavailableException(
                string.IsNullOrWhiteSpace(aiResp.Message)
                    ? "Không thể sử dụng chế độ phân tích nâng cao bằng AI vào lúc này."
                    : aiResp.Message,
                errorCode,
                statusCode);
        }

        if (aiResp.Questions.Count > MaxQuestionsPerImport)
            throw new BadRequestException($"AI trích xuất {aiResp.Questions.Count} câu, vượt quá giới hạn {MaxQuestionsPerImport} câu/lần nhập.");

        var items = new List<HybridParsedQuestionDto>(aiResp.Questions.Count);
        for (var i = 0; i < aiResp.Questions.Count; i++)
        {
            var q = aiResp.Questions[i];
            items.Add(BuildValidatedItem(
                index: i + 1,
                content: q.Content,
                rawQuestionType: q.QuestionType,
                difficulty: q.Difficulty,
                options: q.Options ?? [],
                correctAnswerText: q.CorrectAnswerText,
                explanation: q.Explanation));
        }

        var globalWarnings = new List<string>();
        if (items.Count == 0)
        {
            globalWarnings.Add("AI không tìm thấy câu hỏi nào trong tài liệu này. Vui lòng kiểm tra lại tệp nguồn.");
        }

        var warningCount = items.Count(x => x.ValidationErrors.Count > 0);
        return new ParseQuestionsResponse(
            ModeUsed: "ai",
            FileName: fileName,
            TotalDetected: items.Count,
            ValidCount: items.Count - warningCount,
            WarningCount: warningCount,
            SuggestAiMode: false,
            GlobalWarnings: globalWarnings,
            Items: items);
    }

    private static HybridParsedQuestionDto BuildValidatedItem(
        int index,
        string content,
        string rawQuestionType,
        short difficulty,
        List<HybridParsedOptionDto> options,
        string? correctAnswerText,
        string? explanation)
    {
        var cleanContent = (content ?? string.Empty).Trim();
        var cleanType = (rawQuestionType ?? "SINGLE").Trim().ToUpperInvariant();
        if (cleanType is not ("SINGLE" or "MULTI" or "SHORT"))
        {
            cleanType = options.Count > 0 ? "SINGLE" : "SHORT";
        }
        var cleanDifficulty = (short)Math.Clamp(difficulty == 0 ? 2 : difficulty, 1, 5);
        var cleanOptions = options
            .Select((o, idx) => new HybridParsedOptionDto(
                Label: string.IsNullOrWhiteSpace(o.Label) ? ((char)('A' + idx)).ToString() : o.Label.Trim().ToUpperInvariant(),
                Content: (o.Content ?? string.Empty).Trim(),
                IsCorrect: o.IsCorrect))
            .ToList();
        var cleanAnswerText = string.IsNullOrWhiteSpace(correctAnswerText) ? null : correctAnswerText.Trim();
        var cleanExplanation = string.IsNullOrWhiteSpace(explanation) ? null : explanation.Trim();

        var errors = ValidateItemFields(cleanContent, cleanType, cleanOptions, cleanAnswerText);

        return new HybridParsedQuestionDto(
            TempId: $"imp-{index}",
            OrderIndex: index,
            Content: cleanContent,
            QuestionType: cleanType,
            Difficulty: cleanDifficulty,
            Options: cleanOptions,
            CorrectAnswerText: cleanAnswerText,
            Explanation: cleanExplanation,
            ValidationErrors: errors);
    }

    private static List<string> ValidateItemFields(
        string content,
        string questionType,
        List<HybridParsedOptionDto> options,
        string? correctAnswerText)
    {
        var errors = new List<string>();
        if (string.IsNullOrWhiteSpace(content))
            errors.Add("Nội dung câu hỏi đang trống.");

        if (questionType is "SINGLE" or "MULTI")
        {
            if (options.Count < 2)
                errors.Add("Cần ít nhất 2 phương án trả lời.");
            if (options.Any(o => string.IsNullOrWhiteSpace(o.Content)))
                errors.Add("Không được để trống nội dung phương án trả lời.");

            var correctCount = options.Count(o => o.IsCorrect);
            if (correctCount == 0)
                errors.Add("Chưa xác định được đáp án đúng.");
            else if (questionType == "SINGLE" && correctCount > 1)
                errors.Add("Câu trắc nghiệm 1 đáp án chỉ được chọn đúng 1 đáp án.");
        }
        else if (questionType == "SHORT")
        {
            if (string.IsNullOrWhiteSpace(correctAnswerText))
                errors.Add("Chưa nhập đáp án chấp nhận cho câu tự luận ngắn.");
        }
        else
        {
            errors.Add("Loại câu hỏi không hợp lệ.");
        }

        return errors;
    }

    public async Task<CommitImportedQuestionsResponse> CommitAsync(
        Guid callerId,
        CommitImportedQuestionsRequest req,
        CancellationToken ct)
    {
        if (req.ClassId == Guid.Empty)
            throw new BadRequestException("Vui lòng chọn lớp học (classId) hợp lệ.");

        if (req.Items is null || req.Items.Count == 0)
            throw new BadRequestException("Danh sách câu hỏi cần lưu không được rỗng.");

        if (req.Items.Count > MaxQuestionsPerImport)
            throw new BadRequestException($"Mỗi lần lưu chỉ hỗ trợ tối đa {MaxQuestionsPerImport} câu hỏi.");

        var subjectId = await EnsureActiveManagedClassSubjectAsync(req.ClassId, callerId, ct);

        // Validate all topic IDs belong to target class's subject
        var allTopicIds = req.Items
            .SelectMany(i => i.TopicIds ?? [])
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();

        if (allTopicIds.Count > 0)
        {
            var validTopicCount = await db.Topics.AsNoTracking()
                .CountAsync(t => allTopicIds.Contains(t.Id) && t.SubjectId == subjectId && t.IsActive, ct);
            if (validTopicCount != allTopicIds.Count)
                throw new BadRequestException("Có chủ đề kiến thức không thuộc môn học của lớp hoặc không hoạt động.");
        }

        // Validate every single question before committing
        var validationMessages = new List<string>();
        var prepared = new List<(
            string Content,
            string CoreType,
            string InteractionType,
            short Difficulty,
            List<CommitQuestionOptionInput> Options,
            string? AcceptedAnswersJson,
            string? CleanAnswerText,
            string? Explanation,
            List<Guid> TopicIds)>(req.Items.Count);

        for (var i = 0; i < req.Items.Count; i++)
        {
            var item = req.Items[i];
            var qType = (item.QuestionType ?? string.Empty).Trim().ToUpperInvariant();
            if (qType is not ("SINGLE" or "MULTI" or "SHORT"))
            {
                validationMessages.Add($"Câu #{i + 1}: Loại câu hỏi phải là SINGLE, MULTI hoặc SHORT.");
                continue;
            }
            if (item.Difficulty is < 1 or > 5)
            {
                validationMessages.Add($"Câu #{i + 1}: Độ khó phải từ 1 đến 5.");
                continue;
            }

            var cleanContent = (item.Content ?? string.Empty).Trim();
            var cleanOptions = (item.Options ?? [])
                .Select((o, idx) => new CommitQuestionOptionInput(
                    string.IsNullOrWhiteSpace(o.Label) ? ((char)('A' + idx)).ToString() : o.Label.Trim().ToUpperInvariant(),
                    (o.Content ?? string.Empty).Trim(),
                    o.IsCorrect))
                .ToList();
            var cleanAnswer = string.IsNullOrWhiteSpace(item.CorrectAnswerText) ? null : item.CorrectAnswerText.Trim();
            var parsedOptsForCheck = cleanOptions
                .Select(o => new HybridParsedOptionDto(o.Label, o.Content, o.IsCorrect))
                .ToList();
            var itemErrors = ValidateItemFields(cleanContent, qType, parsedOptsForCheck, cleanAnswer);
            if (itemErrors.Count > 0)
            {
                validationMessages.Add($"Câu #{i + 1}: {string.Join(" ", itemErrors)}");
                continue;
            }

            string? acceptedAnswersJson = null;
            if (qType == "SHORT" && cleanAnswer is not null)
            {
                var splitAnswers = cleanAnswer
                    .Split(['|', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .ToArray();
                acceptedAnswersJson = JsonSerializer.Serialize(splitAnswers);
            }

            var interactionType = qType switch
            {
                "MULTI" => QuestionInteractionTypes.MultiChoice,
                "SHORT" => QuestionInteractionTypes.ShortAnswer,
                _ => QuestionInteractionTypes.SingleChoice,
            };

            var itemTopicIds = (item.TopicIds ?? [])
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();

            prepared.Add((
                cleanContent,
                qType,
                interactionType,
                item.Difficulty,
                qType == "SHORT" ? [] : cleanOptions,
                acceptedAnswersJson,
                cleanAnswer,
                string.IsNullOrWhiteSpace(item.Explanation) ? null : item.Explanation.Trim(),
                itemTopicIds));
        }

        if (validationMessages.Count > 0)
            throw new BadRequestException(string.Join(" ", validationMessages));

        await using var tx = await db.Database.BeginTransactionAsync(ct);

        var createdIds = new List<Guid>(prepared.Count);
        var appendItems = new List<DraftQuestionAppendItem>(prepared.Count);
        var summaries = new List<CommittedQuestionSummaryDto>(prepared.Count);

        foreach (var entry in prepared)
        {
            var question = new Question
            {
                SubjectId = subjectId,
                ClassId = req.ClassId,
                CreatedBy = callerId,
                Type = entry.CoreType,
                InteractionType = entry.InteractionType,
                Content = entry.Content,
                Explanation = entry.Explanation,
                Difficulty = entry.Difficulty,
                AcceptedAnswers = entry.AcceptedAnswersJson,
                Version = 1,
                Status = "ACTIVE",
                Visibility = "PRIVATE",
                RowVersion = 1,
            };
            db.Questions.Add(question);

            var appendOpts = new List<DraftQuestionAppendOption>(entry.Options.Count);
            for (var optIdx = 0; optIdx < entry.Options.Count; optIdx++)
            {
                var optInput = entry.Options[optIdx];
                var optEntity = new QuestionOption
                {
                    QuestionId = question.Id,
                    Label = optInput.Label,
                    Content = optInput.Content,
                    IsCorrect = optInput.IsCorrect,
                    Position = optIdx + 1,
                };
                db.QuestionOptions.Add(optEntity);
                appendOpts.Add(new DraftQuestionAppendOption(
                    optEntity.Id,
                    optEntity.Label,
                    optEntity.Content,
                    optEntity.IsCorrect,
                    optEntity.Position));
            }

            if (entry.TopicIds.Count > 0)
            {
                var count = entry.TopicIds.Count;
                var baseWeight = Math.Round(1.00m / count, 2, MidpointRounding.AwayFromZero);
                var sumExceptFirst = baseWeight * (count - 1);
                var firstWeight = 1.00m - sumExceptFirst;

                for (var tIdx = 0; tIdx < count; tIdx++)
                {
                    db.QuestionTopics.Add(new QuestionTopic
                    {
                        QuestionId = question.Id,
                        TopicId = entry.TopicIds[tIdx],
                        Weight = tIdx == 0 ? firstWeight : baseWeight,
                    });
                }
            }

            createdIds.Add(question.Id);
            appendItems.Add(new DraftQuestionAppendItem(
                question.Id,
                entry.CoreType,
                entry.Content,
                entry.Difficulty,
                entry.Explanation,
                entry.AcceptedAnswersJson,
                appendOpts,
                entry.TopicIds));
            summaries.Add(new CommittedQuestionSummaryDto(
                question.Id,
                entry.Content,
                entry.CoreType,
                entry.Difficulty,
                entry.Options,
                entry.CleanAnswerText,
                entry.Explanation,
                entry.TopicIds));
        }

        await db.SaveChangesAsync(ct);

        var addedToQuizCount = 0;
        if (req.QuizId.HasValue && req.QuizId.Value != Guid.Empty)
        {
            var conn = db.Database.GetDbConnection();
            addedToQuizCount = await quizAppender.AppendQuestionsToDraftQuizAsync(
                conn,
                tx.GetDbTransaction(),
                req.QuizId.Value,
                req.ClassId,
                appendItems,
                ct);
        }

        await db.AuditClassWriteAsync(
            callerId,
            req.ClassId,
            "QUESTION_BULK_IMPORTED",
            "CLASS",
            req.ClassId,
            ct,
            details: new
            {
                importedCount = createdIds.Count,
                quizId = req.QuizId,
                addedToQuizCount,
            });

        await tx.CommitAsync(ct);

        return new CommitImportedQuestionsResponse(
            ImportedCount: createdIds.Count,
            QuestionIds: createdIds,
            AddedToQuizCount: addedToQuizCount,
            CreatedQuestions: summaries);
    }

    private async Task<Guid> EnsureActiveManagedClassSubjectAsync(Guid classId, Guid callerId, CancellationToken ct)
    {
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var cls = await conn.QuerySingleOrDefaultAsync<(Guid Id, Guid SubjectId, string Status)>(
            new CommandDefinition(
                "SELECT id AS Id, subject_id AS SubjectId, status AS Status FROM classes WHERE id = @ClassId LIMIT 1;",
                new { ClassId = classId },
                cancellationToken: ct));

        if (cls.Id == Guid.Empty)
            throw new NotFoundException("Không tìm thấy lớp học.");

        if (!await membershipChecker.CanManageClassAsync(callerId, classId, ct))
            throw new ForbiddenException("Bạn không có quyền nhập câu hỏi vào lớp học này.");

        if (!string.Equals(cls.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
            throw new BadRequestException("Lớp học đang ở trạng thái lưu trữ, vui lòng khôi phục trước khi nhập câu hỏi.", ErrorCode.ClassArchived);

        return cls.SubjectId;
    }
}
