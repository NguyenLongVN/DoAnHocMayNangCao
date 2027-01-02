using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Microsoft.AspNetCore.Http;
using Shared.Kernel.Exceptions;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Core;

namespace Modules.QuestionBank.Application;

public sealed record ImportedOptionDto(string Label, string Text, bool IsCorrect);

public sealed record ImportedQuestionDto(
    string TempId,
    string SectionTitle,
    string Content,
    string QuestionType,
    bool IsTrueFalsePreset,
    short Difficulty,
    List<ImportedOptionDto> Options,
    List<string> AcceptedAnswers,
    string? Explanation,
    List<string> Warnings);

public sealed record ImportedSectionDto(string Title, List<ImportedQuestionDto> Questions);

public sealed record ImportSummaryDto(
    int TotalQuestions,
    int SectionCount,
    int SingleCount,
    int MultiCount,
    int TrueFalseCount,
    int ShortCount,
    int EssayCount,
    int WarningCount);

public sealed record DocumentImportResponse(ImportSummaryDto Summary, List<ImportedSectionDto> Sections);

internal sealed record FormattedSpan(int Start, int Length, bool HasUnderline, bool HasHighlightOrColor, bool IsBold);

internal sealed record ExtractedLine(string Text, List<FormattedSpan> Spans)
{
    public bool OverlapsUnderline(int start, int length)
        => Spans.Any(s => s.HasUnderline && s.Start < start + length && s.Start + s.Length > start);

    public bool OverlapsHighlightOrColor(int start, int length)
        => Spans.Any(s => s.HasHighlightOrColor && s.Start < start + length && s.Start + s.Length > start);

    public bool IsSpanBold(int start, int length)
    {
        var overlapping = Spans.Where(s => s.Start < start + length && s.Start + s.Length > start).ToList();
        return overlapping.Count > 0 && overlapping.All(s => s.IsBold);
    }
}

public sealed partial class DocumentQuestionImportService
{
    private const long MaxFileBytes = 10L * 1024 * 1024;
    private static readonly XNamespace W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

    public async Task<DocumentImportResponse> ImportAsync(IFormFile? file, string? targetMode, CancellationToken ct)
    {
        if (file is null || file.Length == 0)
            throw new BadRequestException("Vui lòng chọn tệp Word (.docx) hoặc PDF (.pdf) hợp lệ.");

        if (file.Length > MaxFileBytes)
            throw new BadRequestException("Kích thước tệp vượt quá giới hạn tối đa 10 MB.");

        var ext = Path.GetExtension(file.FileName ?? string.Empty).ToLowerInvariant();
        if (ext is not (".docx" or ".pdf"))
            throw new BadRequestException("Chỉ hỗ trợ tệp định dạng .docx hoặc .pdf.");

        using var ms = new MemoryStream((int)file.Length);
        await file.CopyToAsync(ms, ct);
        var bytes = ms.ToArray();

        if (!HasValidMagicBytes(ext, bytes))
            throw new BadRequestException("Nội dung tệp không khớp định dạng .docx hoặc .pdf hợp lệ.");

        var mode = string.Equals(targetMode?.Trim(), "ASSIGNMENT", StringComparison.OrdinalIgnoreCase)
            ? "ASSIGNMENT"
            : "QUIZ";

        var lines = ext == ".docx"
            ? ExtractDocxLines(bytes)
            : ExtractPdfLines(bytes);

        return VietnameseExamDocumentParser.Parse(lines, mode);
    }

    internal static bool HasValidMagicBytes(string ext, byte[] bytes)
    {
        if (ext == ".docx")
        {
            return bytes.Length >= 4 && bytes[0] == 0x50 && bytes[1] == 0x4B && bytes[2] == 0x03 && bytes[3] == 0x04;
        }
        return bytes.Length >= 5
            && bytes[0] == 0x25 && bytes[1] == 0x50 && bytes[2] == 0x44 && bytes[3] == 0x46 && bytes[4] == 0x2D;
    }

    internal static List<ExtractedLine> ExtractDocxLines(byte[] bytes)
    {
        try
        {
            using var ms = new MemoryStream(bytes);
            using var zip = new ZipArchive(ms, ZipArchiveMode.Read);
            var docEntry = zip.Entries.FirstOrDefault(e =>
                string.Equals(e.FullName, "word/document.xml", StringComparison.OrdinalIgnoreCase));
            if (docEntry is null)
                throw new BadRequestException("Tệp Word (.docx) thiếu nội dung word/document.xml.");

            using var stream = docEntry.Open();
            var xdoc = XDocument.Load(stream);
            var body = xdoc.Root?.Element(W + "body");
            if (body is null)
                return [];

            var lines = new List<ExtractedLine>();
            foreach (var child in body.Elements())
            {
                if (child.Name == W + "p")
                {
                    AddParagraphLines(child, lines);
                }
                else if (child.Name == W + "tbl")
                {
                    AddTableLines(child, lines);
                }
            }
            return lines;
        }
        catch (BadRequestException)
        {
            throw;
        }
        catch (Exception)
        {
            throw new BadRequestException("Không thể đọc tệp Word (.docx). Tệp có thể bị hỏng hoặc được bảo vệ bằng mật khẩu.");
        }
    }

    private static void AddParagraphLines(XElement paragraph, List<ExtractedLine> output)
    {
        var sb = new StringBuilder();
        var spans = new List<FormattedSpan>();

        void AppendSegment(string text, bool underline, bool colorOrHighlight, bool bold)
        {
            if (string.IsNullOrEmpty(text)) return;
            var start = sb.Length;
            sb.Append(text);
            if (!string.IsNullOrWhiteSpace(text))
            {
                spans.Add(new FormattedSpan(start, text.Length, underline, colorOrHighlight, bold));
            }
        }

        foreach (var node in paragraph.Descendants())
        {
            if (node.Name == W + "t")
            {
                var rPr = node.Parent?.Element(W + "rPr");
                var (underline, colorOrHighlight, bold) = ReadRunFormatting(rPr);
                AppendSegment(node.Value, underline, colorOrHighlight, bold);
            }
            else if (node.Name == W + "tab")
            {
                AppendSegment("   ", false, false, false);
            }
            else if (node.Name == W + "br" || node.Name == W + "cr")
            {
                FlushLineBuilder(sb, spans, output);
            }
        }

        FlushLineBuilder(sb, spans, output);
    }

    private static void FlushLineBuilder(StringBuilder sb, List<FormattedSpan> spans, List<ExtractedLine> output)
    {
        var raw = sb.ToString();
        sb.Clear();
        if (!string.IsNullOrWhiteSpace(raw))
        {
            output.Add(new ExtractedLine(raw.TrimEnd(), [.. spans]));
        }
        spans.Clear();
    }

    private static (bool Underline, bool ColorOrHighlight, bool Bold) ReadRunFormatting(XElement? rPr)
    {
        if (rPr is null) return (false, false, false);

        var uEl = rPr.Element(W + "u");
        var underline = uEl is not null &&
            !string.Equals(uEl.Attribute(W + "val")?.Value, "none", StringComparison.OrdinalIgnoreCase);

        var hlEl = rPr.Element(W + "highlight");
        var hasHighlight = hlEl is not null &&
            !string.Equals(hlEl.Attribute(W + "val")?.Value, "none", StringComparison.OrdinalIgnoreCase);

        var colorVal = rPr.Element(W + "color")?.Attribute(W + "val")?.Value?.Trim();
        var hasAccentColor = !string.IsNullOrEmpty(colorVal) &&
            !string.Equals(colorVal, "auto", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(colorVal, "000000", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(colorVal, "000", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(colorVal, "FFFFFF", StringComparison.OrdinalIgnoreCase);

        var shdFill = rPr.Element(W + "shd")?.Attribute(W + "fill")?.Value?.Trim();
        var hasShading = !string.IsNullOrEmpty(shdFill) &&
            !string.Equals(shdFill, "auto", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(shdFill, "FFFFFF", StringComparison.OrdinalIgnoreCase);

        var bEl = rPr.Element(W + "b");
        var boldVal = bEl?.Attribute(W + "val")?.Value;
        var bold = bEl is not null &&
            !string.Equals(boldVal, "0", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(boldVal, "false", StringComparison.OrdinalIgnoreCase);

        return (underline, hasHighlight || hasAccentColor || hasShading, bold);
    }

    private static void AddTableLines(XElement table, List<ExtractedLine> output)
    {
        var rows = table.Elements(W + "tr").ToList();
        var matrix = rows
            .Select(r => r.Elements(W + "tc")
                .Select(c => string.Join(" ", c.Elements(W + "p").Select(p => string.Concat(p.Descendants(W + "t").Select(t => t.Value))).Where(s => !string.IsNullOrWhiteSpace(s))).Trim())
                .ToList())
            .ToList();

        // Check for horizontal 2-row answer key tables (e.g. Row 1: "1 | 2 | 3", Row 2: "A | B | C")
        for (var r = 0; r < matrix.Count - 1; r++)
        {
            var headerRow = matrix[r];
            var answerRow = matrix[r + 1];
            if (headerRow.Count >= 2 && headerRow.Count == answerRow.Count &&
                LooksLikeQuestionNumberRow(headerRow) && LooksLikeAnswerLetterRow(answerRow))
            {
                output.Add(new ExtractedLine("BẢNG ĐÁP ÁN", []));
                for (var c = 0; c < headerRow.Count; c++)
                {
                    var qNumMatch = Regex.Match(headerRow[c], @"\d+");
                    if (qNumMatch.Success && !string.IsNullOrWhiteSpace(answerRow[c]))
                    {
                        output.Add(new ExtractedLine($"{qNumMatch.Value}. {answerRow[c].Trim()}", []));
                    }
                }
                r++;
                return;
            }
        }

        // Default: emit paragraph lines from every cell
        foreach (var row in rows)
        {
            foreach (var cell in row.Elements(W + "tc"))
            {
                foreach (var p in cell.Elements(W + "p"))
                {
                    AddParagraphLines(p, output);
                }
            }
        }
    }

    private static bool LooksLikeQuestionNumberRow(List<string> row)
        => row.Count(cell => Regex.IsMatch(cell, @"^\s*(?:Câu\s*)?\d+\s*[:.]?\s*$", RegexOptions.IgnoreCase)) >= Math.Max(2, row.Count / 2);

    private static bool LooksLikeAnswerLetterRow(List<string> row)
        => row.Count(cell => Regex.IsMatch(cell, @"^\s*[A-F](?:\s*[,;/]\s*[A-F])*\s*$", RegexOptions.IgnoreCase)) >= Math.Max(2, row.Count / 2);

    internal static (List<ExtractedLine> Lines, int PageCount, int TotalChars) ExtractPdfLinesWithStats(byte[] bytes)
    {
        try
        {
            using var document = PdfDocument.Open(bytes);
            var lines = new List<ExtractedLine>();
            var totalChars = 0;
            var pageCount = 0;

            foreach (var page in document.GetPages())
            {
                pageCount++;
                var words = page.GetWords().ToList();
                if (words.Count == 0)
                {
                    var raw = page.Text ?? string.Empty;
                    foreach (var l in raw.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries))
                    {
                        var trimmed = l.TrimEnd();
                        if (!string.IsNullOrWhiteSpace(trimmed))
                        {
                            lines.Add(new ExtractedLine(trimmed, []));
                            totalChars += trimmed.Count(c => !char.IsWhiteSpace(c));
                        }
                    }
                    continue;
                }

                // Group words into horizontal lines by Y baseline (tolerance 4pt)
                var lineGroups = new List<(double BaselineY, List<UglyToad.PdfPig.Content.Word> Words)>();
                foreach (var word in words.OrderByDescending(w => w.BoundingBox.Bottom).ThenBy(w => w.BoundingBox.Left))
                {
                    var y = word.BoundingBox.Bottom;
                    var group = lineGroups.FirstOrDefault(g => Math.Abs(g.BaselineY - y) <= 4.0);
                    if (group.Words is null)
                    {
                        lineGroups.Add((y, [word]));
                    }
                    else
                    {
                        group.Words.Add(word);
                    }
                }

                foreach (var (_, lineWords) in lineGroups.OrderByDescending(g => g.BaselineY))
                {
                    var sorted = lineWords.OrderBy(w => w.BoundingBox.Left).ToList();
                    var sb = new StringBuilder();
                    PdfRectangle? prevBox = null;
                    foreach (var w in sorted)
                    {
                        if (prevBox.HasValue)
                        {
                            var gap = w.BoundingBox.Left - prevBox.Value.Right;
                            sb.Append(gap > 14 ? "   " : " ");
                        }
                        sb.Append(w.Text);
                        prevBox = w.BoundingBox;
                    }
                    var lineText = sb.ToString().TrimEnd();
                    if (!string.IsNullOrWhiteSpace(lineText))
                    {
                        lines.Add(new ExtractedLine(lineText, []));
                        totalChars += lineText.Count(c => !char.IsWhiteSpace(c));
                    }
                }
            }

            return (lines, pageCount, totalChars);
        }
        catch (Exception)
        {
            throw new BadRequestException("Không thể đọc tệp PDF. Tệp có thể bị hỏng hoặc được mã hóa mật khẩu.");
        }
    }

    internal static List<ExtractedLine> ExtractPdfLines(byte[] bytes)
    {
        var (lines, _, totalChars) = ExtractPdfLinesWithStats(bytes);
        if (totalChars < 15)
        {
            throw new BusinessRuleException(
                "File PDF hiện ở dạng ảnh scan chưa có lớp chữ để trích xuất. Vui lòng chuyển sang file Word (.docx) hoặc PDF có thể bôi đen chữ.");
        }
        return lines;
    }
}

internal static partial class VietnameseExamDocumentParser
{
    private sealed class OptionDraft
    {
        public string Label { get; init; } = string.Empty;
        public StringBuilder Text { get; } = new();
        public bool DirectMarkedCorrect { get; set; }
        public bool HasUnderline { get; set; }
        public bool HasHighlightOrColor { get; set; }
        public bool IsBold { get; set; }
    }

    private sealed class QuestionDraft
    {
        public int? Number { get; init; }
        public string SectionTitle { get; init; } = "Phần 1";
        public StringBuilder Content { get; } = new();
        public List<OptionDraft> Options { get; } = [];
        public string? InlineAnswerRaw { get; set; }
        public StringBuilder Explanation { get; } = new();
        public bool ReadingExplanation { get; set; }
        public short Difficulty { get; set; } = 2;
        public bool HintShort { get; set; }
    }

    [GeneratedRegex(@"^\s*(?:BẢNG\s+ĐÁP\s+ÁN|ĐÁP\s+ÁN\s+THAM\s+KHẢO|ĐÁP\s+ÁN\s+CHI\s+TIẾT|ĐÁP\s+ÁN)\s*:?\s*$", RegexOptions.IgnoreCase)]
    private static partial Regex AnswerKeyHeaderRegex();

    [GeneratedRegex(@"^\s*(?:(?:PHẦN|Phần)\s+(?:[IVXLC]+|\d+|[A-Z])(?:\s*[:.\-–]?\s*.*)?|(?:I{1,3}|IV|VI{0,3}|IX|X)\.\s+[A-ZÀ-ỸĐ].{2,})$")]
    private static partial Regex SectionHeaderRegex();

    [GeneratedRegex(@"^\s*(?:Câu|Bài|Question)\s+(\d+)\s*[:.)\-]?\s*(.*)$", RegexOptions.IgnoreCase)]
    private static partial Regex ExplicitQuestionRegex();

    [GeneratedRegex(@"^\s*(\d{1,3})\s*[.)]\s+(.+)$")]
    private static partial Regex NumberedQuestionRegex();

    [GeneratedRegex(@"^\s*(?:Đáp\s*án(?:\s+đúng)?|Key|Answer)\s*[:.]\s*(.+)$", RegexOptions.IgnoreCase)]
    private static partial Regex InlineAnswerRegex();

    [GeneratedRegex(@"^\s*(?:Độ\s*khó|Difficulty)\s*[:.]\s*([1-5])\s*$", RegexOptions.IgnoreCase)]
    private static partial Regex DifficultyRegex();

    [GeneratedRegex(@"^\s*(?:Loại|Dạng|Type)\s*[:.]\s*(.+)$", RegexOptions.IgnoreCase)]
    private static partial Regex TypeHintRegex();

    [GeneratedRegex(@"^\s*(?:Giải\s*thích|Lời\s*giải|Hướng\s*dẫn(?:\s+giải)?)\s*[:.]\s*(.*)$", RegexOptions.IgnoreCase)]
    private static partial Regex ExplanationRegex();

    [GeneratedRegex(@"(?:^|\s)(\*?\s*(?:\[[xX]\]\s*)?)([A-F])\s*[.)](?=\s|$)")]
    private static partial Regex OptionTokenRegex();

    [GeneratedRegex(@"(?:Câu\s*)?(\d+)\s*(?:[.:)\-]|=>|\s)\s*([A-F](?:\s*[,;/]\s*[A-F])*)(?=\s|$|[.;])", RegexOptions.IgnoreCase)]
    private static partial Regex AnswerPairRegex();

    public static DocumentImportResponse Parse(IReadOnlyList<ExtractedLine> lines, string targetMode)
    {
        // Step 1: Split trailing Answer Key section (if present after at least 1 question)
        var bodyLines = new List<ExtractedLine>();
        var answerKeyLines = new List<string>();
        var seenQuestion = false;
        var inAnswerKeyBlock = false;

        foreach (var line in lines)
        {
            var trimmed = line.Text.Trim();
            if (seenQuestion && AnswerKeyHeaderRegex().IsMatch(trimmed))
            {
                inAnswerKeyBlock = true;
                continue;
            }
            if (inAnswerKeyBlock)
            {
                answerKeyLines.Add(trimmed);
            }
            else
            {
                if (ExplicitQuestionRegex().IsMatch(trimmed) || NumberedQuestionRegex().IsMatch(trimmed))
                    seenQuestion = true;
                bodyLines.Add(line);
            }
        }

        var endAnswerKey = ParseAnswerKeyLines(answerKeyLines);

        // Step 2: Parse sections and questions
        var currentSection = "Phần 1";
        var sectionOrder = new List<string>();
        var parsedQuestions = new List<QuestionDraft>();
        QuestionDraft? currentQ = null;

        void FlushCurrentQuestion()
        {
            if (currentQ is null) return;
            parsedQuestions.Add(currentQ);
            if (!sectionOrder.Contains(currentQ.SectionTitle, StringComparer.Ordinal))
                sectionOrder.Add(currentQ.SectionTitle);
            currentQ = null;
        }

        foreach (var line in bodyLines)
        {
            var text = line.Text.Trim();
            if (string.IsNullOrEmpty(text)) continue;

            if (SectionHeaderRegex().IsMatch(text))
            {
                FlushCurrentQuestion();
                currentSection = Regex.Replace(text, @"\s+", " ").Trim();
                if (!sectionOrder.Contains(currentSection, StringComparer.Ordinal))
                    sectionOrder.Add(currentSection);
                continue;
            }

            var expMatch = ExplicitQuestionRegex().Match(text);
            if (expMatch.Success)
            {
                FlushCurrentQuestion();
                var qNum = int.TryParse(expMatch.Groups[1].Value, out var n) ? n : (int?)null;
                currentQ = new QuestionDraft { Number = qNum, SectionTitle = currentSection };
                var rest = expMatch.Groups[2].Value.Trim();
                if (!string.IsNullOrEmpty(rest))
                {
                    AppendContentOrInlineOptions(currentQ, line, rest);
                }
                continue;
            }

            var numMatch = NumberedQuestionRegex().Match(text);
            if (numMatch.Success && (currentQ is null || currentQ.Options.Count > 0 || currentQ.InlineAnswerRaw is not null))
            {
                FlushCurrentQuestion();
                var qNum = int.TryParse(numMatch.Groups[1].Value, out var n) ? n : (int?)null;
                currentQ = new QuestionDraft { Number = qNum, SectionTitle = currentSection };
                AppendContentOrInlineOptions(currentQ, line, numMatch.Groups[2].Value.Trim());
                continue;
            }

            if (currentQ is null)
            {
                // Ignore header boilerplate before first question unless it looks like content
                continue;
            }

            var diffMatch = DifficultyRegex().Match(text);
            if (diffMatch.Success && short.TryParse(diffMatch.Groups[1].Value, out var parsedDiff))
            {
                currentQ.ReadingExplanation = false;
                currentQ.Difficulty = parsedDiff;
                continue;
            }

            var typeHintMatch = TypeHintRegex().Match(text);
            if (typeHintMatch.Success)
            {
                currentQ.ReadingExplanation = false;
                var hintVal = typeHintMatch.Groups[1].Value.Trim();
                if (hintVal.Contains("tự luận", StringComparison.OrdinalIgnoreCase) ||
                    hintVal.Contains("short", StringComparison.OrdinalIgnoreCase))
                {
                    currentQ.HintShort = true;
                }
                continue;
            }

            var explMatch = ExplanationRegex().Match(text);
            if (explMatch.Success)
            {
                currentQ.ReadingExplanation = true;
                var body = explMatch.Groups[1].Value.Trim();
                if (!string.IsNullOrEmpty(body))
                {
                    if (currentQ.Explanation.Length > 0) currentQ.Explanation.Append('\n');
                    currentQ.Explanation.Append(body);
                }
                continue;
            }

            var ansMatch = InlineAnswerRegex().Match(text);
            if (ansMatch.Success)
            {
                currentQ.ReadingExplanation = false;
                currentQ.InlineAnswerRaw = ansMatch.Groups[1].Value.Trim();
                continue;
            }

            if (currentQ.ReadingExplanation)
            {
                if (currentQ.Explanation.Length > 0) currentQ.Explanation.Append('\n');
                currentQ.Explanation.Append(text);
                continue;
            }

            var optionSlices = ExtractSequentialOptions(line);
            if (optionSlices.Count > 0)
            {
                foreach (var slice in optionSlices)
                {
                    currentQ.Options.Add(slice);
                }
                continue;
            }

            if (currentQ.Options.Count > 0)
            {
                var lastOpt = currentQ.Options[^1];
                if (lastOpt.Text.Length > 0) lastOpt.Text.Append(' ');
                lastOpt.Text.Append(text);
            }
            else
            {
                if (currentQ.Content.Length > 0) currentQ.Content.Append('\n');
                currentQ.Content.Append(text);
            }
        }

        FlushCurrentQuestion();

        // Step 3: Build response DTOs
        var sectionsDict = new Dictionary<string, List<ImportedQuestionDto>>(StringComparer.Ordinal);
        foreach (var sec in sectionOrder) sectionsDict[sec] = [];

        int singleCount = 0, multiCount = 0, trueFalseCount = 0, shortCount = 0, essayCount = 0, warningCount = 0;

        for (var i = 0; i < parsedQuestions.Count; i++)
        {
            var q = parsedQuestions[i];
            var qNumKey = q.Number ?? (i + 1);
            var endLetters = endAnswerKey.GetValueOrDefault(qNumKey);

            var dto = FinalizeQuestion(q, i + 1, endLetters, targetMode);
            if (!sectionsDict.ContainsKey(dto.SectionTitle))
            {
                sectionsDict[dto.SectionTitle] = [];
                sectionOrder.Add(dto.SectionTitle);
            }
            sectionsDict[dto.SectionTitle].Add(dto);

            if (dto.IsTrueFalsePreset) trueFalseCount++;
            else if (dto.QuestionType == "SINGLE") singleCount++;
            else if (dto.QuestionType == "MULTI") multiCount++;
            else if (dto.QuestionType == "SHORT") shortCount++;
            else if (dto.QuestionType == "ESSAY") essayCount++;

            if (dto.Warnings.Count > 0) warningCount++;
        }

        var sections = sectionOrder
            .Where(s => sectionsDict[s].Count > 0)
            .Select(s => new ImportedSectionDto(s, sectionsDict[s]))
            .ToList();

        var summary = new ImportSummaryDto(
            TotalQuestions: parsedQuestions.Count,
            SectionCount: sections.Count,
            SingleCount: singleCount,
            MultiCount: multiCount,
            TrueFalseCount: trueFalseCount,
            ShortCount: shortCount,
            EssayCount: essayCount,
            WarningCount: warningCount);

        return new DocumentImportResponse(summary, sections);
    }

    private static void AppendContentOrInlineOptions(QuestionDraft q, ExtractedLine fullLine, string contentSegment)
    {
        var idxInFull = fullLine.Text.IndexOf(contentSegment, StringComparison.Ordinal);
        if (idxInFull >= 0)
        {
            var subLine = new ExtractedLine(contentSegment,
                fullLine.Spans
                    .Where(s => s.Start + s.Length > idxInFull)
                    .Select(s => s with { Start = Math.Max(0, s.Start - idxInFull) })
                    .ToList());
            var slices = ExtractSequentialOptions(subLine);
            if (slices.Count > 0 && Regex.IsMatch(contentSegment, @"^\s*\*?\s*(?:\[[xX]\]\s*)?A\s*[.)]"))
            {
                foreach (var s in slices) q.Options.Add(s);
                return;
            }
        }
        if (q.Content.Length > 0) q.Content.Append('\n');
        q.Content.Append(contentSegment);
    }

    private static List<OptionDraft> ExtractSequentialOptions(ExtractedLine line)
    {
        var text = line.Text;
        var matches = OptionTokenRegex().Matches(text);
        if (matches.Count == 0) return [];

        // Require first option to start near line beginning or follow sequential letters (A -> B -> C...)
        var accepted = new List<Match>();
        foreach (Match m in matches)
        {
            var letter = char.ToUpperInvariant(m.Groups[2].Value[0]);
            if (accepted.Count == 0)
            {
                if (m.Index > 3 && letter != 'A') return [];
                accepted.Add(m);
            }
            else
            {
                var prevLetter = char.ToUpperInvariant(accepted[^1].Groups[2].Value[0]);
                if (letter == prevLetter + 1)
                {
                    accepted.Add(m);
                }
            }
        }

        if (accepted.Count == 0) return [];
        // Must have either >= 2 options on same line OR start at line beginning
        if (accepted.Count == 1 && accepted[0].Index > 3) return [];

        var result = new List<OptionDraft>(accepted.Count);
        for (var i = 0; i < accepted.Count; i++)
        {
            var m = accepted[i];
            var marker = m.Groups[1].Value;
            var label = m.Groups[2].Value.ToUpperInvariant();
            var contentStart = m.Index + m.Length;
            var contentEnd = i + 1 < accepted.Count ? accepted[i + 1].Index : text.Length;
            var optText = text[contentStart..contentEnd].Trim();

            var spanStart = m.Index;
            var spanLen = Math.Max(1, contentEnd - spanStart);

            var draft = new OptionDraft
            {
                Label = label,
                DirectMarkedCorrect = marker.Contains('*') || marker.Contains("[x]", StringComparison.OrdinalIgnoreCase),
                HasUnderline = line.OverlapsUnderline(spanStart, spanLen),
                HasHighlightOrColor = line.OverlapsHighlightOrColor(spanStart, spanLen),
                IsBold = line.IsSpanBold(contentStart, Math.Max(1, contentEnd - contentStart)),
            };
            draft.Text.Append(optText);
            result.Add(draft);
        }

        return result;
    }

    private static Dictionary<int, List<string>> ParseAnswerKeyLines(List<string> lines)
    {
        var map = new Dictionary<int, List<string>>();
        foreach (var line in lines)
        {
            foreach (Match m in AnswerPairRegex().Matches(line))
            {
                if (!int.TryParse(m.Groups[1].Value, out var qNum)) continue;
                var letters = Regex.Matches(m.Groups[2].Value.ToUpperInvariant(), @"[A-F]")
                    .Select(x => x.Value)
                    .Distinct()
                    .ToList();
                if (letters.Count > 0) map[qNum] = letters;
            }
        }
        return map;
    }

    private static ImportedQuestionDto FinalizeQuestion(
        QuestionDraft q,
        int index,
        List<string>? endLetters,
        string targetMode)
    {
        var warnings = new List<string>();
        var content = q.Content.ToString().Trim();
        var explanation = q.Explanation.ToString().Trim();

        if (q.Options.Count > 0)
        {
            var correctLabels = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            // Priority 1: Direct marker (*A., [x] A.)
            foreach (var opt in q.Options.Where(o => o.DirectMarkedCorrect))
                correctLabels.Add(opt.Label);

            // Priority 2: Inline answer line ("Đáp án: A, C")
            if (correctLabels.Count == 0 && !string.IsNullOrWhiteSpace(q.InlineAnswerRaw))
            {
                foreach (Match lm in Regex.Matches(q.InlineAnswerRaw.ToUpperInvariant(), @"\b[A-F]\b"))
                    correctLabels.Add(lm.Value);
            }

            // Priority 3: Answer key block at end of file
            if (correctLabels.Count == 0 && endLetters is { Count: > 0 })
            {
                foreach (var l in endLetters) correctLabels.Add(l);
            }

            // Priority 4: DOCX formatting highlight/underline/distinct bold
            if (correctLabels.Count == 0)
            {
                var styled = q.Options.Where(o => o.HasUnderline || o.HasHighlightOrColor).ToList();
                if (styled.Count > 0 && styled.Count < q.Options.Count)
                {
                    foreach (var s in styled) correctLabels.Add(s.Label);
                }
                else
                {
                    var bolded = q.Options.Where(o => o.IsBold).ToList();
                    if (bolded.Count > 0 && bolded.Count < q.Options.Count)
                    {
                        foreach (var b in bolded) correctLabels.Add(b.Label);
                    }
                }
            }

            var options = q.Options
                .Select((o, idx) => new ImportedOptionDto(
                    ((char)('A' + idx)).ToString(),
                    o.Text.ToString().Trim(),
                    correctLabels.Contains(o.Label)))
                .ToList();

            var isTrueFalse = options.Count == 2 &&
                ((string.Equals(options[0].Text.Trim(), "Đúng", StringComparison.OrdinalIgnoreCase) &&
                  string.Equals(options[1].Text.Trim(), "Sai", StringComparison.OrdinalIgnoreCase)) ||
                 (string.Equals(options[0].Text.Trim(), "Sai", StringComparison.OrdinalIgnoreCase) &&
                  string.Equals(options[1].Text.Trim(), "Đúng", StringComparison.OrdinalIgnoreCase)));

            if (isTrueFalse)
            {
                options = options
                    .OrderBy(o => o.Text.Trim().Equals("Đúng", StringComparison.OrdinalIgnoreCase) ? 0 : 1)
                    .Select((o, idx) => o with { Label = idx == 0 ? "A" : "B" })
                    .ToList();
            }

            var correctCount = options.Count(o => o.IsCorrect);
            var questionType = correctCount >= 2 ? "MULTI" : "SINGLE";

            if (options.Count < 2) warnings.Add("TOO_FEW_OPTIONS");
            if (correctCount == 0) warnings.Add("MISSING_CORRECT_ANSWER");

            return new ImportedQuestionDto(
                TempId: $"imp-{index}",
                SectionTitle: q.SectionTitle,
                Content: content,
                QuestionType: questionType,
                IsTrueFalsePreset: isTrueFalse,
                Difficulty: q.Difficulty,
                Options: options,
                AcceptedAnswers: [],
                Explanation: string.IsNullOrWhiteSpace(explanation) ? null : explanation,
                Warnings: warnings);
        }

        // Open-ended question (SHORT / ESSAY)
        var accepted = !string.IsNullOrWhiteSpace(q.InlineAnswerRaw)
            ? q.InlineAnswerRaw.Split([';', '|'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList()
            : [];

        var openType = targetMode == "ASSIGNMENT" && !q.HintShort && accepted.Count == 0 ? "ESSAY" : "SHORT";
        if (openType == "SHORT" && accepted.Count == 0)
        {
            warnings.Add("MISSING_CORRECT_ANSWER");
        }

        return new ImportedQuestionDto(
            TempId: $"imp-{index}",
            SectionTitle: q.SectionTitle,
            Content: content,
            QuestionType: openType,
            IsTrueFalsePreset: false,
            Difficulty: q.Difficulty,
            Options: [],
            AcceptedAnswers: accepted,
            Explanation: string.IsNullOrWhiteSpace(explanation) ? null : explanation,
            Warnings: warnings);
    }
}
