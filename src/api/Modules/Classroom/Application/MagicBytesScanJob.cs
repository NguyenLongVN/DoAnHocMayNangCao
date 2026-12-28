using Microsoft.EntityFrameworkCore;
using Modules.Classroom.Infrastructure;
using Shared.Kernel.Contracts;
using Shared.Kernel.Interactions;

namespace Modules.Classroom.Application;

public sealed class MagicBytesScanJob(ClassroomDbContext db, IObjectStorageService storage, INotificationSender notifications)
{
    public async Task ScanMaterialAsync(Guid materialId)
    {
        var mat = await db.Materials.FirstOrDefaultAsync(m => m.Id == materialId);
        if (mat is null || string.IsNullOrWhiteSpace(mat.StorageKey))
            return;

        var header = await storage.ReadHeaderBytesAsync(mat.StorageKey);
        var isSafe = IsAllowedMagicBytes(header, mat.MimeType);

        mat.ScanStatus = isSafe ? "CLEAN" : "REJECTED";
        mat.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync();

        if (!isSafe)
        {
            await storage.DeleteObjectAsync(mat.StorageKey);
        }
    }

    public async Task ScanSubmissionAsync(Guid submissionId)
    {
        var sub = await db.Submissions.FirstOrDefaultAsync(s => s.Id == submissionId);
        if (sub is null || sub.ScanStatus != "PENDING" || string.IsNullOrWhiteSpace(sub.AttachmentKey))
            return;

        var header = await storage.ReadHeaderBytesAsync(sub.AttachmentKey);
        var ext = Path.GetExtension(sub.AttachmentKey);
        var isSafe = string.IsNullOrWhiteSpace(ext)
            ? IsAllowedMagicBytes(header, sub.AttachmentMime)
            : FileFormatValidator.HasValidMagicBytesForExtension(ext, header, sub.AttachmentMime);

        sub.ScanStatus = isSafe ? "CLEAN" : "REJECTED";
        sub.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync();

        if (!isSafe)
        {
            var assignment = await db.Assignments.AsNoTracking().SingleAsync(a => a.Id == sub.AssignmentId);
            await notifications.SendAsync(sub.StudentId, "SUBMISSION_REJECTED", "Tệp bài nộp bị từ chối",
                $"Tệp của bài {assignment.Title} không đạt kiểm tra an toàn. Hãy nộp lại tệp hợp lệ.",
                new { classId = assignment.ClassId, assignmentId = assignment.Id, submissionId });
            await storage.DeleteObjectAsync(sub.AttachmentKey);
        }
    }

    public static bool IsAllowedMagicBytes(byte[] header, string? declaredMime)
    {
        if (header.Length == 0)
            return false;

        // Reject ELF (0x7F E L F) and Windows PE/MZ executables (M Z)
        if (header.Length >= 4 && header[0] == 0x7F && header[1] == 0x45 && header[2] == 0x4C && header[3] == 0x46)
            return false;
        if (header.Length >= 2 && header[0] == 0x4D && header[1] == 0x5A)
            return false;

        // PDF: %PDF-
        if (header.Length >= 5 && header[0] == 0x25 && header[1] == 0x50 && header[2] == 0x44 && header[3] == 0x46 && header[4] == 0x2D)
            return true;

        // PNG: 89 50 4E 47
        if (header.Length >= 4 && header[0] == 0x89 && header[1] == 0x50 && header[2] == 0x4E && header[3] == 0x47)
            return true;

        // JPEG: FF D8 FF
        if (header.Length >= 3 && header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF)
            return true;

        // WebP: RIFF....WEBP
        if (header.Length >= 12 &&
            header[0] == 0x52 && header[1] == 0x49 && header[2] == 0x46 && header[3] == 0x46 &&
            header[8] == 0x57 && header[9] == 0x45 && header[10] == 0x42 && header[11] == 0x50)
            return true;

        // ZIP / Office OpenXML (DOCX/XLSX/PPTX): PK 0x03 0x04
        if (header.Length >= 4 && header[0] == 0x50 && header[1] == 0x4B && header[2] == 0x03 && header[3] == 0x04)
            return true;

        // MP4 / ISO Base Media: bytes 4..7 == "ftyp"
        if (header.Length >= 8 && header[4] == 0x66 && header[5] == 0x74 && header[6] == 0x79 && header[7] == 0x70)
            return true;

        // Plain/Markdown text if declared text/*
        if (!string.IsNullOrWhiteSpace(declaredMime) && declaredMime.StartsWith("text/", StringComparison.OrdinalIgnoreCase))
            return !header.Contains((byte)0);

        return false;
    }

    public static (string Extension, string MimeType)? DetectSafeImageFormat(byte[] data, string? declaredMime)
    {
        if (data.Length < 12)
            return null;

        var mime = declaredMime?.Trim().ToLowerInvariant();
        if (mime is "image/svg+xml" or "text/html" or "application/xhtml+xml" or "text/xml" or "application/xml")
            return null;

        // PNG: 89 50 4E 47 0D 0A 1A 0A
        if (data[0] == 0x89 && data[1] == 0x50 && data[2] == 0x4E && data[3] == 0x47 &&
            data[4] == 0x0D && data[5] == 0x0A && data[6] == 0x1A && data[7] == 0x0A)
        {
            if (!string.IsNullOrWhiteSpace(mime) && mime != "image/png")
                return null;
            return ("png", "image/png");
        }

        // JPEG: FF D8 FF
        if (data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF)
        {
            if (!string.IsNullOrWhiteSpace(mime) && mime is not ("image/jpeg" or "image/jpg"))
                return null;
            return ("jpg", "image/jpeg");
        }

        // WebP: RIFF....WEBP
        if (data[0] == 0x52 && data[1] == 0x49 && data[2] == 0x46 && data[3] == 0x46 &&
            data[8] == 0x57 && data[9] == 0x45 && data[10] == 0x42 && data[11] == 0x50)
        {
            if (!string.IsNullOrWhiteSpace(mime) && mime != "image/webp")
                return null;
            return ("webp", "image/webp");
        }

        return null;
    }
}
