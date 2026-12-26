using System.Net;
using System.Security.Claims;

namespace Shared.Kernel.Contracts;

public static class ClaimsPrincipalExtensions
{
    public static Guid GetUserId(this ClaimsPrincipal user)
    {
        var raw = user.FindFirstValue(ClaimTypes.NameIdentifier) ?? user.FindFirstValue("sub");
        return Guid.TryParse(raw, out var id)
            ? id
            : throw new UnauthorizedAccessException("Missing or invalid user id claim.");
    }

    public static string GetSystemRole(this ClaimsPrincipal user)
        => user.FindFirstValue("sys_role") ?? user.FindFirstValue(ClaimTypes.Role) ?? "STUDENT";

    public static Guid? GetSessionId(this ClaimsPrincipal user)
    {
        var raw = user.FindFirstValue("sid");
        return Guid.TryParse(raw, out var id) ? id : null;
    }
}

public interface IAuditLogger
{
    Task LogAsync(
        Guid? actorUserId,
        string action,
        string targetType,
        string? targetId,
        IPAddress? ipAddress = null,
        string? userAgent = null,
        object? metadata = null,
        CancellationToken ct = default);
}

public interface INotificationSender
{
    Task SendAsync(
        Guid userId,
        string type,
        string title,
        string body,
        object? payload = null,
        CancellationToken ct = default);
}

public sealed record PresignedUploadResult(
    string ObjectKey,
    string UploadUrl,
    DateTimeOffset ExpiresAt);

public sealed record StoredObjectMetadata(
    bool Exists,
    long ContentLength,
    string ContentType);

public interface IObjectStorageService
{
    Task<PresignedUploadResult> CreatePresignedUploadUrlAsync(
        string objectKey,
        string contentType,
        long maxBytes,
        TimeSpan ttl,
        CancellationToken ct = default);

    Task<string> CreatePresignedDownloadUrlAsync(
        string objectKey,
        TimeSpan ttl,
        CancellationToken ct = default);

    Task<StoredObjectMetadata> HeadObjectAsync(string objectKey, CancellationToken ct = default);
    Task<byte[]> ReadHeaderBytesAsync(string objectKey, int count = 16, CancellationToken ct = default);
    Task DeleteObjectAsync(string objectKey, CancellationToken ct = default);
    Task PutRawBytesAsync(string objectKey, byte[] content, string contentType, CancellationToken ct = default);
    Task<(byte[] Content, string ContentType)?> TryReadBytesAsync(string objectKey, CancellationToken ct = default);
}

public interface IExamSubmissionContract
{
    Task SubmitAttemptInternalAsync(Guid attemptId, string submitReason, CancellationToken ct = default);
}

public interface IAiAnalysisDispatcher
{
    Task<Guid> EnqueueJobAsync(
        Guid studentId,
        Guid classId,
        Guid? attemptId,
        Guid? submissionId,
        string initialStatus,
        CancellationToken ct = default);

    Task DispatchJobToAiServiceAsync(Guid jobId, CancellationToken ct = default);
    Task RecalculateAfterVoidAsync(Guid attemptId, Guid studentId, Guid classId, CancellationToken ct = default);
}
