using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Configuration;
using Shared.Kernel.Contracts;

namespace Modules.Classroom.Infrastructure;

/// <summary>
/// Object storage service supporting local/dev presigned PUT/GET/HEAD (for integration tests & local dev)
/// and HMAC-signed temporary URLs. Ready to swap with AWS S3 SDK when Storage:Provider=S3.
/// </summary>
internal sealed class LocalPresignedObjectStorageService(IConfiguration configuration) : IObjectStorageService
{
    private static readonly ConcurrentDictionary<string, (byte[] Data, string ContentType)> InMemoryStore = new();
    private readonly string _secret = configuration["Auth:Jwt:SigningKey"] ?? "DEV_STORAGE_SIGNING_KEY";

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
        if (InMemoryStore.TryGetValue(objectKey, out var item))
            return Task.FromResult(new StoredObjectMetadata(true, item.Data.LongLength, item.ContentType));

        return Task.FromResult(new StoredObjectMetadata(false, 0, "application/octet-stream"));
    }

    public Task<byte[]> ReadHeaderBytesAsync(string objectKey, int count = 16, CancellationToken ct = default)
    {
        if (!InMemoryStore.TryGetValue(objectKey, out var item))
            return Task.FromResult(Array.Empty<byte>());

        var len = Math.Min(count, item.Data.Length);
        var buf = new byte[len];
        Array.Copy(item.Data, buf, len);
        return Task.FromResult(buf);
    }

    public Task DeleteObjectAsync(string objectKey, CancellationToken ct = default)
    {
        InMemoryStore.TryRemove(objectKey, out _);
        return Task.CompletedTask;
    }

    public Task PutRawBytesAsync(string objectKey, byte[] content, string contentType, CancellationToken ct = default)
    {
        InMemoryStore[objectKey] = (content, contentType);
        return Task.CompletedTask;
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

    public bool TryGetRawBytes(string objectKey, out byte[] data, out string contentType)
    {
        if (InMemoryStore.TryGetValue(objectKey, out var item))
        {
            data = item.Data;
            contentType = item.ContentType;
            return true;
        }
        data = [];
        contentType = "application/octet-stream";
        return false;
    }

    private string Sign(string payload)
    {
        var keyBytes = Encoding.UTF8.GetBytes(_secret);
        var hash = HMACSHA256.HashData(keyBytes, Encoding.UTF8.GetBytes(payload));
        return Convert.ToHexString(hash).ToLowerInvariant();
    }
}
