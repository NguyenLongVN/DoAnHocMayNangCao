using System.Text;
using System.Text.Json;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Results;

namespace Shared.Kernel.Interactions;

public static class FileFormatValidator
{
    public const long DefaultMaxMaterialBytes = 50L * 1024 * 1024;
    public const long DefaultMaxSubmissionBytes = 20L * 1024 * 1024;

    private static readonly HashSet<string> DangerousExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".exe", ".dll", ".bat", ".cmd", ".msi", ".scr", ".com", ".pif", ".vbs", ".vbe", ".ps1", ".sh", ".elf", ".html", ".htm", ".svg"
    };

    private static readonly HashSet<string> DefaultSafeExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".pdf", ".docx", ".doc", ".pptx", ".xlsx",
        ".png", ".jpg", ".jpeg", ".webp",
        ".zip", ".mp4", ".mp3", ".wav", ".m4a", ".ogg",
        ".py", ".cpp", ".c", ".cs", ".java", ".ts", ".tsx", ".txt", ".md", ".csv", ".json"
    };

    private static readonly HashSet<string> TextBasedExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".py", ".cpp", ".c", ".cs", ".java", ".ts", ".tsx", ".txt", ".md", ".csv", ".json"
    };

    public static List<string> NormalizeExtensions(IEnumerable<string>? raw)
    {
        if (raw is null) return [];
        var result = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var item in raw)
        {
            if (string.IsNullOrWhiteSpace(item)) continue;
            var cleaned = item.Trim().ToLowerInvariant();
            if (!cleaned.StartsWith('.'))
                cleaned = "." + cleaned;
            if (cleaned.Length < 2 || cleaned.Contains(' ') || cleaned.Contains('/') || cleaned.Contains('\\'))
                continue;
            if (DangerousExtensions.Contains(cleaned))
                continue;
            if (seen.Add(cleaned))
                result.Add(cleaned);
        }

        return result;
    }

    public static List<string> ParseAllowedExtensionsJson(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            var raw = JsonSerializer.Deserialize<List<string>>(json);
            return NormalizeExtensions(raw);
        }
        catch
        {
            return [];
        }
    }

    public static string? SerializeAllowedExtensionsJson(IEnumerable<string>? raw)
    {
        var norm = NormalizeExtensions(raw);
        return norm.Count == 0 ? null : JsonSerializer.Serialize(norm);
    }

    public static void ValidateMetadata(
        string fileName,
        long fileSizeBytes,
        IReadOnlyCollection<string>? allowedExtensions,
        int? maxFileSizeMb,
        string? contentType,
        bool isMaterialDefault = false)
    {
        var ext = Path.GetExtension(fileName ?? string.Empty).Trim().ToLowerInvariant();
        var normAllowed = NormalizeExtensions(allowedExtensions);

        if (DangerousExtensions.Contains(ext))
        {
            if (isMaterialDefault)
                throw new BusinessRuleException("Định dạng tệp này không được phép tải lên vì lý do an toàn.", ErrorCode.InvalidFileFormat);
            throw new BadRequestException("Định dạng tệp không hợp lệ vì lý do an toàn.", ErrorCode.InvalidFileFormat);
        }

        if (normAllowed.Count > 0)
        {
            if (string.IsNullOrWhiteSpace(ext) || !normAllowed.Contains(ext, StringComparer.OrdinalIgnoreCase))
            {
                throw new BadRequestException(
                    $"Định dạng tệp không hợp lệ. Chỉ chấp nhận: {string.Join(", ", normAllowed)}.",
                    ErrorCode.InvalidFileFormat);
            }
        }
        else if (string.IsNullOrWhiteSpace(ext) || !DefaultSafeExtensions.Contains(ext))
        {
            if (isMaterialDefault)
                throw new BusinessRuleException(
                    "File type not allowed. Allowed: PDF, DOCX, PPTX, XLSX, PNG, JPG, WebP, ZIP, MP4, MP3, PY, CPP, CS.",
                    ErrorCode.InvalidFileFormat);

            throw new BadRequestException(
                "Định dạng tệp không hợp lệ.",
                ErrorCode.InvalidFileFormat);
        }

        var maxBytes = maxFileSizeMb is > 0 and <= 50
            ? maxFileSizeMb.Value * 1024L * 1024L
            : (isMaterialDefault ? DefaultMaxMaterialBytes : DefaultMaxSubmissionBytes);

        if (fileSizeBytes <= 0 || fileSizeBytes > maxBytes)
        {
            throw new BadRequestException(
                $"Dung lượng tệp phải lớn hơn 0 và không vượt quá {maxBytes / (1024 * 1024)} MB.",
                ErrorCode.InvalidFileFormat);
        }

        var mime = contentType?.Trim().ToLowerInvariant() ?? string.Empty;
        if (mime is "image/svg+xml" or "text/html" or "application/xhtml+xml")
        {
            throw new BadRequestException("Loại nội dung tệp không hợp lệ.", ErrorCode.InvalidFileFormat);
        }

        if (ext == ".pdf" && mime == "text/plain")
        {
            throw new BadRequestException(
                normAllowed.Count > 0
                    ? $"Định dạng tệp không hợp lệ. Chỉ chấp nhận: {string.Join(", ", normAllowed)}."
                    : "Nội dung MIME không khớp với định dạng tệp .pdf.",
                ErrorCode.InvalidFileFormat);
        }
    }

    public static bool HasValidMagicBytesForExtension(string ext, byte[] header, string? declaredMime = null)
    {
        if (header is null || header.Length == 0)
            return false;

        var normExt = ext.StartsWith('.') ? ext.ToLowerInvariant() : "." + ext.ToLowerInvariant();
        if (DangerousExtensions.Contains(normExt))
            return false;

        // Always block ELF / Windows PE executables
        if (header.Length >= 4 && header[0] == 0x7F && header[1] == 0x45 && header[2] == 0x4C && header[3] == 0x46)
            return false;
        if (header.Length >= 2 && header[0] == 0x4D && header[1] == 0x5A)
            return false;

        // Block disguised HTML/SVG
        var headText = Encoding.UTF8.GetString(header, 0, Math.Min(header.Length, 128)).TrimStart().ToLowerInvariant();
        if (headText.StartsWith("<html") || headText.StartsWith("<!doctype html") || headText.StartsWith("<svg"))
            return false;

        return normExt switch
        {
            ".pdf" => header.Length >= 5 && header[0] == 0x25 && header[1] == 0x50 && header[2] == 0x44 && header[3] == 0x46 && header[4] == 0x2D,
            ".docx" or ".xlsx" or ".pptx" or ".zip" => header.Length >= 4 && header[0] == 0x50 && header[1] == 0x4B && header[2] == 0x03 && header[3] == 0x04,
            ".doc" => header.Length >= 8 && header[0] == 0xD0 && header[1] == 0xCF && header[2] == 0x11 && header[3] == 0xE0 && header[4] == 0xA1 && header[5] == 0xB1 && header[6] == 0x1A && header[7] == 0xE1,
            ".png" => header.Length >= 8 && header[0] == 0x89 && header[1] == 0x50 && header[2] == 0x4E && header[3] == 0x47 && header[4] == 0x0D && header[5] == 0x0A && header[6] == 0x1A && header[7] == 0x0A,
            ".jpg" or ".jpeg" => header.Length >= 3 && header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF,
            ".webp" => header.Length >= 12 && header[0] == 0x52 && header[1] == 0x49 && header[2] == 0x46 && header[3] == 0x46 && header[8] == 0x57 && header[9] == 0x45 && header[10] == 0x42 && header[11] == 0x50,
            ".mp4" or ".m4a" => header.Length >= 8 && header[4] == 0x66 && header[5] == 0x74 && header[6] == 0x79 && header[7] == 0x70,
            ".mp3" => (header.Length >= 3 && header[0] == 0x49 && header[1] == 0x44 && header[2] == 0x33) ||
                      (header.Length >= 2 && header[0] == 0xFF && (header[1] & 0xE0) == 0xE0),
            ".wav" => header.Length >= 12 && header[0] == 0x52 && header[1] == 0x49 && header[2] == 0x46 && header[3] == 0x46 && header[8] == 0x57 && header[9] == 0x41 && header[10] == 0x56 && header[11] == 0x45,
            ".ogg" => header.Length >= 4 && header[0] == 0x4F && header[1] == 0x67 && header[2] == 0x67 && header[3] == 0x53,
            _ when TextBasedExtensions.Contains(normExt) => !header.Contains((byte)0),
            _ => false
        };
    }

    public static async Task<StoredObjectMetadata> ValidateStoredObjectAsync(
        IObjectStorageService storage,
        string objectKey,
        IReadOnlyCollection<string>? allowedExtensions,
        int? maxFileSizeMb,
        CancellationToken ct,
        string? errorPrefix = null)
    {
        var meta = await storage.HeadObjectAsync(objectKey, ct);
        if (!meta.Exists)
            throw new BadRequestException($"{errorPrefix}Không tìm thấy tệp đã tải lên trong kho lưu trữ.", ErrorCode.FileRequired);

        var ext = Path.GetExtension(objectKey).Trim().ToLowerInvariant();
        var normAllowed = NormalizeExtensions(allowedExtensions);

        if (normAllowed.Count > 0 && !normAllowed.Contains(ext, StringComparer.OrdinalIgnoreCase))
        {
            await storage.DeleteObjectAsync(objectKey, ct);
            throw new BadRequestException(
                $"{errorPrefix}Định dạng tệp không hợp lệ. Chỉ chấp nhận: {string.Join(", ", normAllowed)}.",
                ErrorCode.InvalidFileFormat);
        }

        if (normAllowed.Count == 0 && !DefaultSafeExtensions.Contains(ext))
        {
            await storage.DeleteObjectAsync(objectKey, ct);
            throw new BadRequestException(
                $"{errorPrefix}Định dạng tệp không hợp lệ.",
                ErrorCode.InvalidFileFormat);
        }

        var maxBytes = maxFileSizeMb is > 0 and <= 50
            ? maxFileSizeMb.Value * 1024L * 1024L
            : DefaultMaxSubmissionBytes;
        if (meta.ContentLength <= 0 || meta.ContentLength > maxBytes)
        {
            await storage.DeleteObjectAsync(objectKey, ct);
            throw new BadRequestException(
                $"{errorPrefix}Dung lượng tệp vượt quá giới hạn {maxBytes / (1024 * 1024)} MB.",
                ErrorCode.InvalidFileFormat);
        }

        var header = await storage.ReadHeaderBytesAsync(objectKey, ct: ct);
        if (!HasValidMagicBytesForExtension(ext, header, meta.ContentType))
        {
            await storage.DeleteObjectAsync(objectKey, ct);
            var suffix = normAllowed.Count > 0
                ? $" Chỉ chấp nhận: {string.Join(", ", normAllowed)}."
                : string.Empty;
            throw new BadRequestException(
                $"{errorPrefix}Định dạng tệp không hợp lệ hoặc nội dung tệp bị giả mạo.{suffix}",
                ErrorCode.InvalidFileFormat);
        }

        return meta;
    }
}
