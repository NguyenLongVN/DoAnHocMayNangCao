using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Configuration;
using Shared.Kernel.Contracts;

namespace Modules.Classroom.Infrastructure;

/// <summary>
/// Object storage service supporting local/dev persistent disk storage (with Docker volume support)
/// and HMAC-signed temporary URLs. Ready to swap with AWS S3 SDK when Storage:Provider=S3.
/// </summary>
internal sealed class LocalPresignedObjectStorageService(IConfiguration configuration) : IObjectStorageService
{
    private readonly string _secret = configuration["Auth:Jwt:SigningKey"] ?? "DEV_STORAGE_SIGNING_KEY";
    private readonly string _rootPath = Path.GetFullPath(
        configuration["Storage:LocalRootPath"] ?? Path.Combine(AppContext.BaseDirectory, "storage"));

    public Task<PresignedUploadResult> CreatePresignedUploadUrlAsync(
        string objectKey,
        string contentType,
        long maxBytes,
        TimeSpan ttl,
        CancellationToken ct = default)
    {
        var expiresAt = DateTimeOffset.UtcNow.Add(ttl);
        var sig = Sign($"PUT:{objectKey}:{expiresAt.ToUnixTimeSeconds()}:{maxBytes}");
        var url = $"/api/v1/uploads/object/{Uri.EscapeDataString(objectKey)}?exp={expiresAt.ToUnixTimeSeconds()}&max={maxBytes}&sig={sig}";
        return Task.FromResult(new PresignedUploadResult(objectKey, url, expiresAt));
    }

    public Task<string> CreatePresignedDownloadUrlAsync(string objectKey, TimeSpan ttl, CancellationToken ct = default)
    {
        var expiresAt = DateTimeOffset.UtcNow.Add(ttl);
        var sig = Sign($"GET:{objectKey}:{expiresAt.ToUnixTimeSeconds()}");
        return Task.FromResult($"/api/v1/uploads/object/{Uri.EscapeDataString(objectKey)}?exp={expiresAt.ToUnixTimeSeconds()}&sig={sig}");
    }

    public Task<StoredObjectMetadata> HeadObjectAsync(string objectKey, CancellationToken ct = default)
    {
        var filePath = ResolveSafePath(objectKey);
        if (filePath is not null && File.Exists(filePath))
        {
            var info = new FileInfo(filePath);
            var ctype = ReadContentType(filePath);
            return Task.FromResult(new StoredObjectMetadata(true, info.Length, ctype));
        }

        return Task.FromResult(new StoredObjectMetadata(false, 0, "application/octet-stream"));
    }

    public async Task<byte[]> ReadHeaderBytesAsync(string objectKey, int count = 16, CancellationToken ct = default)
    {
        var filePath = ResolveSafePath(objectKey);
        if (filePath is null || !File.Exists(filePath))
            return [];

        await using var fs = File.OpenRead(filePath);
        var len = (int)Math.Min(count, fs.Length);
        var buf = new byte[len];
        var read = await fs.ReadAsync(buf.AsMemory(0, len), ct);
        if (read < len) Array.Resize(ref buf, read);
        return buf;
    }

    public Task DeleteObjectAsync(string objectKey, CancellationToken ct = default)
    {
        var filePath = ResolveSafePath(objectKey);
        if (filePath is not null)
        {
            if (File.Exists(filePath)) File.Delete(filePath);
            var metaPath = filePath + ".ctype";
            if (File.Exists(metaPath)) File.Delete(metaPath);
        }
        return Task.CompletedTask;
    }

    public async Task PutRawBytesAsync(string objectKey, byte[] content, string contentType, CancellationToken ct = default)
    {
        var filePath = ResolveSafePath(objectKey)
            ?? throw new InvalidOperationException("Invalid storage objectKey.");
        var dir = Path.GetDirectoryName(filePath);
        if (!string.IsNullOrEmpty(dir))
            Directory.CreateDirectory(dir);

        await File.WriteAllBytesAsync(filePath, content, ct);
        await File.WriteAllTextAsync(filePath + ".ctype", contentType, ct);
    }

    public bool VerifySignature(string method, string objectKey, long expUnix, long? maxBytes, string sig)
    {
        if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() > expUnix)
            return false;

        var payload = maxBytes.HasValue
            ? $"{method}:{objectKey}:{expUnix}:{maxBytes.Value}"
            : $"{method}:{objectKey}:{expUnix}";

        var expected = Sign(payload);
        return CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(expected),
            Encoding.UTF8.GetBytes(sig));
    }

    public Task<(byte[] Content, string ContentType)?> TryReadBytesAsync(string objectKey, CancellationToken ct = default)
    {
        if (TryGetRawBytes(objectKey, out var data, out var contentType))
            return Task.FromResult<(byte[] Content, string ContentType)?>((data, contentType));
        return Task.FromResult<(byte[] Content, string ContentType)?>(null);
    }

    public bool TryGetRawBytes(string objectKey, out byte[] data, out string contentType)
    {
        var filePath = ResolveSafePath(objectKey);
        if (filePath is not null && File.Exists(filePath))
        {
            data = File.ReadAllBytes(filePath);
            contentType = ReadContentType(filePath);
            return true;
        }
        data = [];
        contentType = "application/octet-stream";
        return false;
    }

    private string? ResolveSafePath(string objectKey)
    {
        if (string.IsNullOrWhiteSpace(objectKey))
            return null;

        var normalized = objectKey.Replace('/', Path.DirectorySeparatorChar).TrimStart(Path.DirectorySeparatorChar);
        var full = Path.GetFullPath(Path.Combine(_rootPath, normalized));
        if (!full.StartsWith(_rootPath + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(full, _rootPath, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }
        return full;
    }

    private static string ReadContentType(string filePath)
    {
        var metaPath = filePath + ".ctype";
        if (File.Exists(metaPath))
        {
            var raw = File.ReadAllText(metaPath).Trim();
            if (!string.IsNullOrWhiteSpace(raw)) return raw;
        }
        return "application/octet-stream";
    }

    private string Sign(string payload)
    {
        var keyBytes = Encoding.UTF8.GetBytes(_secret);
        var hash = HMACSHA256.HashData(keyBytes, Encoding.UTF8.GetBytes(payload));
        return Convert.ToHexString(hash).ToLowerInvariant();
    }
}
