using System.Text.Json;
using FluentValidation;

namespace Shared.Kernel.Interactions;

public static class QuestionInteractionTypes
{
    public const string SingleChoice = "SINGLE_CHOICE";
    public const string TrueFalse = "TRUE_FALSE";
    public const string MultiChoice = "MULTI_CHOICE";
    public const string TrueFalseGroup = "TRUE_FALSE_GROUP";
    public const string Matching = "MATCHING";
    public const string FillBlank = "FILL_BLANK";
    public const string Ordering = "ORDERING";
    public const string ShortAnswer = "SHORT_ANSWER";
    public const string Essay = "ESSAY";
    public const string FileUpload = "FILE_UPLOAD";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        SingleChoice,
        TrueFalse,
        MultiChoice,
        TrueFalseGroup,
        Matching,
        FillBlank,
        Ordering,
        ShortAnswer,
        Essay,
        FileUpload,
    };

    public static readonly IReadOnlySet<string> StructuredInteractiveTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        TrueFalseGroup,
        Matching,
        FillBlank,
        Ordering,
    };

    public static string Normalize(string? rawInteractionType, string? rawCoreType = null)
    {
        if (!string.IsNullOrWhiteSpace(rawInteractionType))
        {
            var upper = rawInteractionType.Trim().ToUpperInvariant();
            if (upper == "SINGLE") return SingleChoice;
            if (upper == "MULTI") return MultiChoice;
            if (upper == "SHORT") return ShortAnswer;
            if (upper == "FILE") return FileUpload;
            if (All.Contains(upper)) return upper;
        }

        return (rawCoreType ?? "SINGLE").Trim().ToUpperInvariant() switch
        {
            "SINGLE" => SingleChoice,
            "MULTI" => MultiChoice,
            "TRUE_FALSE" => TrueFalse,
            "SHORT" => ShortAnswer,
            "ESSAY" => Essay,
            "FILE" => FileUpload,
            _ => SingleChoice,
        };
    }

    public static string ToCoreQuestionType(string interactionType)
        => interactionType.Trim().ToUpperInvariant() switch
        {
            SingleChoice or TrueFalse => "SINGLE",
            MultiChoice or TrueFalseGroup or Matching or FillBlank or Ordering => "MULTI",
            ShortAnswer or Essay or FileUpload => "SHORT",
            _ => "SINGLE",
        };

    public static bool IsInteractiveStructured(string? interactionType)
        => !string.IsNullOrWhiteSpace(interactionType) && StructuredInteractiveTypes.Contains(interactionType.Trim());

    public static bool IsManualOnly(string? interactionType, string? coreType = null)
    {
        var norm = Normalize(interactionType, coreType);
        return norm is Essay or FileUpload;
    }
}

public sealed record TrueFalseStatementConfig(string Id, string Text, bool IsCorrect);
public sealed record TrueFalseGroupConfig(List<TrueFalseStatementConfig> Statements);

public sealed record MatchingItemConfig(string Id, string Text, string? ImageUrl = null);
public sealed record MatchingPairConfig(string LeftId, string RightId);
public sealed record MatchingConfig(
    List<MatchingItemConfig> LeftItems,
    List<MatchingItemConfig> RightItems,
    List<MatchingPairConfig> CorrectPairs,
    bool ShuffleRight = true);

public sealed record FillBlankItemConfig(
    string Id,
    int Index,
    List<string> AcceptedAnswers,
    bool CaseSensitive = false);
public sealed record FillBlankConfig(List<FillBlankItemConfig> Blanks);

public sealed record OrderingItemConfig(string Id, string Text);
public sealed record OrderingConfig(
    List<OrderingItemConfig> Items,
    List<string>? CorrectOrder = null);

public sealed record EssayUploadConfig(
    int? MinWords = null,
    int? MaxWords = null,
    List<string>? AllowedExtensions = null,
    int? MaxFileSizeMb = null,
    string? GradingRubric = null);

public sealed record StudentStructuredAnswer(
    Dictionary<string, bool>? Choices = null,
    Dictionary<string, string>? Pairs = null,
    Dictionary<string, string>? Blanks = null,
    List<string>? OrderedIds = null,
    string? FileKey = null,
    string? FileName = null,
    long? FileSizeBytes = null,
    string? AttachmentMime = null);

internal sealed class TrueFalseGroupConfigValidator : AbstractValidator<TrueFalseGroupConfig>
{
    public TrueFalseGroupConfigValidator()
    {
        RuleFor(x => x.Statements)
            .NotNull().WithMessage("Câu Đúng/Sai nhiều ý cần danh sách mệnh đề.")
            .Must(s => s.Count is >= 2 and <= 6).WithMessage("Câu Đúng/Sai nhiều ý cần từ 2 đến 6 mệnh đề.");
        RuleForEach(x => x.Statements).ChildRules(st =>
        {
            st.RuleFor(s => s.Id).NotEmpty().WithMessage("Mỗi mệnh đề cần mã định danh.");
            st.RuleFor(s => s.Text).NotEmpty().WithMessage("Nội dung từng mệnh đề không được để trống.");
        });
    }
}

internal sealed class MatchingConfigValidator : AbstractValidator<MatchingConfig>
{
    public MatchingConfigValidator()
    {
        RuleFor(x => x.LeftItems)
            .NotNull().WithMessage("Câu ghép nối cần ít nhất 2 mục cột trái.")
            .Must(l => l.Count >= 2).WithMessage("Câu ghép nối cần ít nhất 2 mục ở cột trái.");
        RuleFor(x => x.RightItems)
            .NotNull().WithMessage("Câu ghép nối cần ít nhất 2 mục cột phải.")
            .Must(r => r.Count >= 2).WithMessage("Câu ghép nối cần ít nhất 2 mục ở cột phải.");
        RuleForEach(x => x.LeftItems).ChildRules(item =>
        {
            item.RuleFor(i => i.Id).NotEmpty();
            item.RuleFor(i => i.Text).NotEmpty().WithMessage("Nội dung cột trái không được để trống.");
        });
        RuleForEach(x => x.RightItems).ChildRules(item =>
        {
            item.RuleFor(i => i.Id).NotEmpty();
            item.RuleFor(i => i.Text).NotEmpty().WithMessage("Nội dung cột phải không được để trống.");
        });
        RuleFor(x => x).Must(cfg =>
        {
            if (cfg.LeftItems is null || cfg.RightItems is null || cfg.CorrectPairs is null) return false;
            var leftIds = cfg.LeftItems.Select(l => l.Id).ToHashSet(StringComparer.Ordinal);
            var rightIds = cfg.RightItems.Select(r => r.Id).ToHashSet(StringComparer.Ordinal);
            if (leftIds.Count != cfg.LeftItems.Count || rightIds.Count != cfg.RightItems.Count) return false;
            var pairMap = cfg.CorrectPairs
                .Where(p => leftIds.Contains(p.LeftId) && rightIds.Contains(p.RightId))
                .GroupBy(p => p.LeftId, StringComparer.Ordinal)
                .ToList();
            return pairMap.Count == cfg.LeftItems.Count && pairMap.All(g => g.Count() == 1);
        }).WithMessage("Mỗi mục cột trái phải được ghép với đúng 1 đáp án hợp lệ ở cột phải.");
    }
}

internal sealed class FillBlankConfigValidator : AbstractValidator<FillBlankConfig>
{
    public FillBlankConfigValidator()
    {
        RuleFor(x => x.Blanks)
            .NotNull().WithMessage("Câu điền khuyết cần ít nhất 1 chỗ trống.")
            .Must(b => b.Count >= 1).WithMessage("Câu điền khuyết cần ít nhất 1 chỗ trống.");
        RuleForEach(x => x.Blanks).ChildRules(blank =>
        {
            blank.RuleFor(b => b.Id).NotEmpty();
            blank.RuleFor(b => b.Index).GreaterThanOrEqualTo(1);
            blank.RuleFor(b => b.AcceptedAnswers)
                .NotNull().WithMessage("Mỗi chỗ trống cần ít nhất 1 đáp án chấp nhận.")
                .Must(a => a.Any(s => !string.IsNullOrWhiteSpace(s)))
                .WithMessage("Mỗi chỗ trống phải có ít nhất 1 đáp án chấp nhận không rỗng.");
        });
    }
}

internal sealed class OrderingConfigValidator : AbstractValidator<OrderingConfig>
{
    public OrderingConfigValidator()
    {
        RuleFor(x => x.Items)
            .NotNull().WithMessage("Câu sắp xếp thứ tự cần ít nhất 3 mục.")
            .Must(i => i.Count >= 3).WithMessage("Câu sắp xếp thứ tự cần ít nhất 3 mục.");
        RuleForEach(x => x.Items).ChildRules(item =>
        {
            item.RuleFor(i => i.Id).NotEmpty();
            item.RuleFor(i => i.Text).NotEmpty().WithMessage("Nội dung bước sắp xếp không được để trống.");
        });
        RuleFor(x => x).Must(cfg =>
        {
            if (cfg.Items is null || cfg.Items.Count < 3) return false;
            var itemIds = cfg.Items.Select(i => i.Id).ToHashSet(StringComparer.Ordinal);
            if (itemIds.Count != cfg.Items.Count) return false;
            var order = cfg.CorrectOrder is { Count: > 0 } ? cfg.CorrectOrder : cfg.Items.Select(i => i.Id).ToList();
            return order.Count == cfg.Items.Count && order.ToHashSet(StringComparer.Ordinal).SetEquals(itemIds);
        }).WithMessage("Thứ tự đúng phải bao gồm đầy đủ và không trùng lặp tất cả các mục.");
    }
}

public static class QuestionInteractionSupport
{
    public static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true
    };

    public static (string? NormalizedConfigJson, string? ErrorMessage) ValidateAndNormalizeConfig(
        string interactionType,
        string? rawConfigJson)
    {
        var normType = QuestionInteractionTypes.Normalize(interactionType);
        switch (normType)
        {
            case QuestionInteractionTypes.TrueFalseGroup:
            {
                var cfg = DeserializeOrDefault<TrueFalseGroupConfig>(rawConfigJson);
                if (cfg is null) return (null, "Cấu hình câu Đúng/Sai nhiều ý không hợp lệ.");
                var cleaned = new TrueFalseGroupConfig(
                    (cfg.Statements ?? [])
                        .Select((s, idx) => new TrueFalseStatementConfig(
                            string.IsNullOrWhiteSpace(s.Id) ? $"st-{idx + 1}" : s.Id.Trim(),
                            s.Text?.Trim() ?? string.Empty,
                            s.IsCorrect))
                        .ToList());
                var vr = new TrueFalseGroupConfigValidator().Validate(cleaned);
                if (!vr.IsValid) return (null, vr.Errors[0].ErrorMessage);
                return (JsonSerializer.Serialize(cleaned, JsonOptions), null);
            }
            case QuestionInteractionTypes.Matching:
            {
                var cfg = DeserializeOrDefault<MatchingConfig>(rawConfigJson);
                if (cfg is null) return (null, "Cấu hình câu ghép nối không hợp lệ.");
                var lefts = (cfg.LeftItems ?? [])
                    .Select((l, idx) => new MatchingItemConfig(
                        string.IsNullOrWhiteSpace(l.Id) ? $"l-{idx + 1}" : l.Id.Trim(),
                        l.Text?.Trim() ?? string.Empty,
                        string.IsNullOrWhiteSpace(l.ImageUrl) ? null : l.ImageUrl.Trim()))
                    .ToList();
                var rights = (cfg.RightItems ?? [])
                    .Select((r, idx) => new MatchingItemConfig(
                        string.IsNullOrWhiteSpace(r.Id) ? $"r-{idx + 1}" : r.Id.Trim(),
                        r.Text?.Trim() ?? string.Empty,
                        string.IsNullOrWhiteSpace(r.ImageUrl) ? null : r.ImageUrl.Trim()))
                    .ToList();
                var pairs = (cfg.CorrectPairs ?? [])
                    .Select(p => new MatchingPairConfig(p.LeftId?.Trim() ?? "", p.RightId?.Trim() ?? ""))
                    .ToList();
                var cleaned = new MatchingConfig(lefts, rights, pairs, cfg.ShuffleRight);
                var vr = new MatchingConfigValidator().Validate(cleaned);
                if (!vr.IsValid) return (null, vr.Errors[0].ErrorMessage);
                return (JsonSerializer.Serialize(cleaned, JsonOptions), null);
            }
            case QuestionInteractionTypes.FillBlank:
            {
                var cfg = DeserializeOrDefault<FillBlankConfig>(rawConfigJson);
                if (cfg is null) return (null, "Cấu hình câu điền khuyết không hợp lệ.");
                var blanks = (cfg.Blanks ?? [])
                    .Select((b, idx) => new FillBlankItemConfig(
                        string.IsNullOrWhiteSpace(b.Id) ? $"b-{idx + 1}" : b.Id.Trim(),
                        b.Index > 0 ? b.Index : idx + 1,
                        (b.AcceptedAnswers ?? []).Select(a => a?.Trim() ?? "").Where(a => a.Length > 0).Distinct(StringComparer.Ordinal).ToList(),
                        b.CaseSensitive))
                    .OrderBy(b => b.Index)
                    .ToList();
                var cleaned = new FillBlankConfig(blanks);
                var vr = new FillBlankConfigValidator().Validate(cleaned);
                if (!vr.IsValid) return (null, vr.Errors[0].ErrorMessage);
                return (JsonSerializer.Serialize(cleaned, JsonOptions), null);
            }
            case QuestionInteractionTypes.Ordering:
            {
                var cfg = DeserializeOrDefault<OrderingConfig>(rawConfigJson);
                if (cfg is null) return (null, "Cấu hình câu sắp xếp thứ tự không hợp lệ.");
                var items = (cfg.Items ?? [])
                    .Select((it, idx) => new OrderingItemConfig(
                        string.IsNullOrWhiteSpace(it.Id) ? $"ord-{idx + 1}" : it.Id.Trim(),
                        it.Text?.Trim() ?? string.Empty))
                    .ToList();
                var order = cfg.CorrectOrder is { Count: > 0 }
                    ? cfg.CorrectOrder.Select(x => x.Trim()).ToList()
                    : items.Select(i => i.Id).ToList();
                var cleaned = new OrderingConfig(items, order);
                var vr = new OrderingConfigValidator().Validate(cleaned);
                if (!vr.IsValid) return (null, vr.Errors[0].ErrorMessage);
                return (JsonSerializer.Serialize(cleaned, JsonOptions), null);
            }
            case QuestionInteractionTypes.Essay:
            case QuestionInteractionTypes.FileUpload:
            {
                if (string.IsNullOrWhiteSpace(rawConfigJson))
                    return (null, null);
                var cfg = DeserializeOrDefault<EssayUploadConfig>(rawConfigJson);
                if (cfg is null) return (null, "Cấu hình câu tự luận / nộp tệp không hợp lệ.");
                if (cfg.MinWords is < 0 || cfg.MaxWords is < 0 || (cfg.MinWords.HasValue && cfg.MaxWords.HasValue && cfg.MinWords > cfg.MaxWords))
                    return (null, "Giới hạn số từ không hợp lệ.");
                if (cfg.MaxFileSizeMb is <= 0 or > 50)
                    return (null, "Dung lượng tệp tối đa phải trong khoảng 1–50 MB.");
                var normExts = FileFormatValidator.NormalizeExtensions(cfg.AllowedExtensions);
                var normalized = cfg with
                {
                    AllowedExtensions = normExts.Count > 0 ? normExts : null,
                    MaxFileSizeMb = cfg.MaxFileSizeMb ?? (normType == QuestionInteractionTypes.FileUpload ? 10 : null),
                    GradingRubric = string.IsNullOrWhiteSpace(cfg.GradingRubric) ? null : cfg.GradingRubric.Trim()
                };
                return (JsonSerializer.Serialize(normalized, JsonOptions), null);
            }
            default:
                return (string.IsNullOrWhiteSpace(rawConfigJson) ? null : rawConfigJson, null);
        }
    }

    public static EssayUploadConfig ParseEssayUploadConfig(string? rawConfigJson)
    {
        if (string.IsNullOrWhiteSpace(rawConfigJson))
            return new EssayUploadConfig();
        var cfg = DeserializeOrDefault<EssayUploadConfig>(rawConfigJson);
        if (cfg is null) return new EssayUploadConfig();
        var norm = FileFormatValidator.NormalizeExtensions(cfg.AllowedExtensions);
        return cfg with { AllowedExtensions = norm.Count > 0 ? norm : null };
    }

    public static (string? PublicConfigJson, string? CorrectAnswerJson) BuildPublicAndAnswerSnapshots(
        string? interactionType,
        string? rawConfigJson,
        Random? rng = null)
    {
        if (string.IsNullOrWhiteSpace(interactionType) || string.IsNullOrWhiteSpace(rawConfigJson))
            return (null, null);

        var norm = QuestionInteractionTypes.Normalize(interactionType);
        switch (norm)
        {
            case QuestionInteractionTypes.TrueFalseGroup:
            {
                var cfg = DeserializeOrDefault<TrueFalseGroupConfig>(rawConfigJson);
                if (cfg is null) return (null, null);
                var pub = new
                {
                    statements = cfg.Statements.Select(s => new { id = s.Id, text = s.Text }).ToList()
                };
                var ans = new
                {
                    choices = cfg.Statements.ToDictionary(s => s.Id, s => s.IsCorrect)
                };
                return (JsonSerializer.Serialize(pub, JsonOptions), JsonSerializer.Serialize(ans, JsonOptions));
            }
            case QuestionInteractionTypes.Matching:
            {
                var cfg = DeserializeOrDefault<MatchingConfig>(rawConfigJson);
                if (cfg is null) return (null, null);
                var rightItems = cfg.RightItems.ToList();
                if (cfg.ShuffleRight && rightItems.Count > 1 && rng is not null)
                {
                    FisherYatesShuffle(rightItems, rng);
                }
                var pub = new
                {
                    leftItems = cfg.LeftItems,
                    rightItems,
                    shuffleRight = cfg.ShuffleRight
                };
                var ans = new
                {
                    pairs = cfg.CorrectPairs.ToDictionary(p => p.LeftId, p => p.RightId)
                };
                return (JsonSerializer.Serialize(pub, JsonOptions), JsonSerializer.Serialize(ans, JsonOptions));
            }
            case QuestionInteractionTypes.FillBlank:
            {
                var cfg = DeserializeOrDefault<FillBlankConfig>(rawConfigJson);
                if (cfg is null) return (null, null);
                var pub = new
                {
                    blanks = cfg.Blanks.Select(b => new
                    {
                        id = b.Id,
                        index = b.Index,
                        caseSensitive = b.CaseSensitive
                    }).ToList()
                };
                var ans = new
                {
                    blanks = cfg.Blanks
                };
                return (JsonSerializer.Serialize(pub, JsonOptions), JsonSerializer.Serialize(ans, JsonOptions));
            }
            case QuestionInteractionTypes.Ordering:
            {
                var cfg = DeserializeOrDefault<OrderingConfig>(rawConfigJson);
                if (cfg is null) return (null, null);
                var correctOrder = cfg.CorrectOrder is { Count: > 0 }
                    ? cfg.CorrectOrder
                    : cfg.Items.Select(i => i.Id).ToList();
                var shuffled = cfg.Items.ToList();
                if (shuffled.Count > 1 && rng is not null)
                {
                    FisherYatesShuffle(shuffled, rng);
                    if (shuffled.Select(x => x.Id).SequenceEqual(correctOrder, StringComparer.Ordinal))
                    {
                        (shuffled[0], shuffled[1]) = (shuffled[1], shuffled[0]);
                    }
                }
                var pub = new
                {
                    items = shuffled
                };
                var ans = new
                {
                    orderedIds = correctOrder
                };
                return (JsonSerializer.Serialize(pub, JsonOptions), JsonSerializer.Serialize(ans, JsonOptions));
            }
            case QuestionInteractionTypes.Essay:
            case QuestionInteractionTypes.FileUpload:
            {
                var cfg = DeserializeOrDefault<EssayUploadConfig>(rawConfigJson);
                if (cfg is null) return (null, null);
                var pub = new
                {
                    minWords = cfg.MinWords,
                    maxWords = cfg.MaxWords,
                    allowedExtensions = cfg.AllowedExtensions,
                    maxFileSizeMb = cfg.MaxFileSizeMb
                };
                var ans = string.IsNullOrWhiteSpace(cfg.GradingRubric)
                    ? null
                    : JsonSerializer.Serialize(new { gradingRubric = cfg.GradingRubric }, JsonOptions);
                return (JsonSerializer.Serialize(pub, JsonOptions), ans);
            }
            default:
                return (null, null);
        }
    }

    public static (string GradingStatus, bool? IsCorrect, decimal? AwardedPoints) GradeStructuredAnswer(
        string interactionType,
        decimal maxPoints,
        string? correctAnswerOrFullConfigJson,
        string? studentStructuredAnswerJson)
    {
        var norm = QuestionInteractionTypes.Normalize(interactionType);
        if (norm is QuestionInteractionTypes.Essay or QuestionInteractionTypes.FileUpload)
        {
            return ("NEEDS_MANUAL", null, null);
        }

        var student = DeserializeOrDefault<StudentStructuredAnswer>(studentStructuredAnswerJson);

        switch (norm)
        {
            case QuestionInteractionTypes.TrueFalseGroup:
            {
                var correctChoices = ExtractCorrectChoicesMap(correctAnswerOrFullConfigJson);
                if (correctChoices.Count == 0) return ("AUTO_GRADED", false, 0m);
                var studentChoices = student?.Choices ?? [];
                var hits = 0;
                foreach (var kv in correctChoices)
                {
                    if (studentChoices.TryGetValue(kv.Key, out var picked) && picked == kv.Value)
                        hits++;
                }
                var earned = Math.Round(maxPoints * ((decimal)hits / correctChoices.Count), 2);
                return ("AUTO_GRADED", hits == correctChoices.Count, earned);
            }
            case QuestionInteractionTypes.Matching:
            {
                var correctPairs = ExtractCorrectPairsMap(correctAnswerOrFullConfigJson);
                if (correctPairs.Count == 0) return ("AUTO_GRADED", false, 0m);
                var studentPairs = student?.Pairs ?? [];
                var hits = 0;
                foreach (var kv in correctPairs)
                {
                    if (studentPairs.TryGetValue(kv.Key, out var pickedRight)
                        && string.Equals(pickedRight?.Trim(), kv.Value, StringComparison.OrdinalIgnoreCase))
                    {
                        hits++;
                    }
                }
                var earned = Math.Round(maxPoints * ((decimal)hits / correctPairs.Count), 2);
                return ("AUTO_GRADED", hits == correctPairs.Count, earned);
            }
            case QuestionInteractionTypes.FillBlank:
            {
                var blanks = DeserializeOrDefault<FillBlankConfig>(correctAnswerOrFullConfigJson)?.Blanks ?? [];
                if (blanks.Count == 0) return ("AUTO_GRADED", false, 0m);
                var studentBlanks = student?.Blanks ?? [];
                var hits = 0;
                foreach (var b in blanks)
                {
                    if (!studentBlanks.TryGetValue(b.Id, out var rawVal)) continue;
                    var normalizedStudent = (rawVal ?? string.Empty).Trim();
                    if (normalizedStudent.Length == 0) continue;
                    var cmp = b.CaseSensitive ? StringComparison.Ordinal : StringComparison.OrdinalIgnoreCase;
                    if (b.AcceptedAnswers.Any(acc => string.Equals(acc.Trim(), normalizedStudent, cmp)))
                        hits++;
                }
                var earned = Math.Round(maxPoints * ((decimal)hits / blanks.Count), 2);
                return ("AUTO_GRADED", hits == blanks.Count, earned);
            }
            case QuestionInteractionTypes.Ordering:
            {
                var correctOrder = ExtractCorrectOrderList(correctAnswerOrFullConfigJson);
                if (correctOrder.Count == 0) return ("AUTO_GRADED", false, 0m);
                var studentOrder = student?.OrderedIds ?? [];
                var hits = 0;
                for (var i = 0; i < correctOrder.Count; i++)
                {
                    if (i < studentOrder.Count && string.Equals(studentOrder[i]?.Trim(), correctOrder[i], StringComparison.OrdinalIgnoreCase))
                        hits++;
                }
                var earned = Math.Round(maxPoints * ((decimal)hits / correctOrder.Count), 2);
                return ("AUTO_GRADED", hits == correctOrder.Count, earned);
            }
            default:
                return ("AUTO_GRADED", false, 0m);
        }
    }

    private static Dictionary<string, bool> ExtractCorrectChoicesMap(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.TryGetProperty("choices", out var c) && c.ValueKind == JsonValueKind.Object)
            {
                var res = new Dictionary<string, bool>(StringComparer.Ordinal);
                foreach (var prop in c.EnumerateObject())
                {
                    if (prop.Value.ValueKind is JsonValueKind.True or JsonValueKind.False)
                        res[prop.Name] = prop.Value.GetBoolean();
                }
                return res;
            }
        }
        catch { }
        var cfg = DeserializeOrDefault<TrueFalseGroupConfig>(json);
        return cfg?.Statements.ToDictionary(s => s.Id, s => s.IsCorrect) ?? [];
    }

    private static Dictionary<string, string> ExtractCorrectPairsMap(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.TryGetProperty("pairs", out var p) && p.ValueKind == JsonValueKind.Object)
            {
                var res = new Dictionary<string, string>(StringComparer.Ordinal);
                foreach (var prop in p.EnumerateObject())
                {
                    if (prop.Value.ValueKind == JsonValueKind.String)
                        res[prop.Name] = prop.Value.GetString() ?? string.Empty;
                }
                return res;
            }
        }
        catch { }
        var cfg = DeserializeOrDefault<MatchingConfig>(json);
        return cfg?.CorrectPairs.ToDictionary(p => p.LeftId, p => p.RightId) ?? [];
    }

    private static List<string> ExtractCorrectOrderList(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.TryGetProperty("orderedIds", out var o) && o.ValueKind == JsonValueKind.Array)
            {
                return o.EnumerateArray()
                    .Where(e => e.ValueKind == JsonValueKind.String)
                    .Select(e => e.GetString()!)
                    .ToList();
            }
        }
        catch { }
        var cfg = DeserializeOrDefault<OrderingConfig>(json);
        if (cfg is null) return [];
        return cfg.CorrectOrder is { Count: > 0 } ? cfg.CorrectOrder : cfg.Items.Select(i => i.Id).ToList();
    }

    private static T? DeserializeOrDefault<T>(string? json) where T : class
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            return JsonSerializer.Deserialize<T>(json, JsonOptions);
        }
        catch
        {
            return null;
        }
    }

    private static void FisherYatesShuffle<T>(IList<T> list, Random rng)
    {
        for (var i = list.Count - 1; i > 0; i--)
        {
            var j = rng.Next(i + 1);
            (list[i], list[j]) = (list[j], list[i]);
        }
    }
}
