using System.Net;
using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Shared.Kernel.Contracts;

namespace Modules.Classroom.Infrastructure;

public sealed record R2StorageOptions(
    string Endpoint,
    string BucketName,
    string AccessKeyId,
    string SecretAccessKey,
    string Region = "auto",
    int TimeoutSeconds = 30);

/// <summary>
/// S3-compatible Cloudflare R2 object storage provider implementing IObjectStorageService.
/// Keeps buckets private and issues short-lived SigV4 presigned URLs without leaking secrets into logs.
/// </summary>
public sealed class R2ObjectStorageService : IObjectStorageService, IDisposable
{
    private const long MaxInMemoryReadBytes = 55L * 1024 * 1024;

    private readonly IAmazonS3 _s3;
    private readonly bool _ownsClient;
    private readonly string _bucketName;
    private readonly bool _useHttp;
    private readonly ILogger<R2ObjectStorageService> _logger;

    public R2ObjectStorageService(
        IConfiguration configuration,
        ILogger<R2ObjectStorageService> logger)
    {
        _logger = logger;
        var opts = ParseAndValidateOptions(configuration);
        _bucketName = opts.BucketName;
        _useHttp = opts.Endpoint.StartsWith("http://", StringComparison.OrdinalIgnoreCase);

        var config = new AmazonS3Config
        {
            ServiceURL = opts.Endpoint,
            UseHttp = _useHttp,
            ForcePathStyle = true,
            AuthenticationRegion = opts.Region,
            Timeout = TimeSpan.FromSeconds(opts.TimeoutSeconds),
            MaxErrorRetry = 2,
            RequestChecksumCalculation = RequestChecksumCalculation.WHEN_REQUIRED,
            ResponseChecksumValidation = ResponseChecksumValidation.WHEN_REQUIRED
        };

        var creds = new BasicAWSCredentials(opts.AccessKeyId, opts.SecretAccessKey);
        _s3 = new AmazonS3Client(creds, config);
        _ownsClient = true;
    }

    public R2ObjectStorageService(
        IAmazonS3 s3Client,
        string bucketName,
        ILogger<R2ObjectStorageService> logger)
    {
        _s3 = s3Client ?? throw new ArgumentNullException(nameof(s3Client));
        _bucketName = !string.IsNullOrWhiteSpace(bucketName)
            ? bucketName.Trim()
            : throw new ArgumentException("Bucket name is required.", nameof(bucketName));
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));
        _ownsClient = false;
    }

    public static R2StorageOptions ParseAndValidateOptions(IConfiguration configuration)
    {
        var section = configuration.GetSection("Storage:R2");
        var endpoint = section["Endpoint"]?.Trim();
        var bucket = section["BucketName"]?.Trim();
        var accessKey = section["AccessKeyId"]?.Trim();
        var secretKey = section["SecretAccessKey"]?.Trim();
        var region = string.IsNullOrWhiteSpace(section["Region"]) ? "auto" : section["Region"]!.Trim();
        var timeoutSeconds = int.TryParse(section["TimeoutSeconds"], out var t) && t is > 0 and <= 300 ? t : 30;

        if (string.IsNullOrWhiteSpace(endpoint) ||
            !Uri.TryCreate(endpoint, UriKind.Absolute, out var uri) ||
            uri.Scheme is not ("https" or "http"))
        {
            throw new InvalidOperationException("Storage:R2:Endpoint must be a valid http(s) URL when Storage:Provider=R2.");
        }

        if (string.IsNullOrWhiteSpace(bucket) ||
            string.IsNullOrWhiteSpace(accessKey) ||
            string.IsNullOrWhiteSpace(secretKey) ||
            bucket.StartsWith("<REPLACE", StringComparison.OrdinalIgnoreCase) ||
            accessKey.StartsWith("<REPLACE", StringComparison.OrdinalIgnoreCase) ||
            secretKey.StartsWith("<REPLACE", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                "Storage:R2:BucketName, AccessKeyId, and SecretAccessKey are required non-placeholder settings when Storage:Provider=R2.");
        }

        return new R2StorageOptions(endpoint, bucket, accessKey, secretKey, region, timeoutSeconds);
    }

    public Task<PresignedUploadResult> CreatePresignedUploadUrlAsync(
        string objectKey,
        string contentType,
        long maxBytes,
        TimeSpan ttl,
        CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        var key = NormalizeKey(objectKey);
        if (maxBytes <= 0)
            throw new ArgumentOutOfRangeException(nameof(maxBytes), "maxBytes must be positive.");
        if (ttl <= TimeSpan.Zero)
            throw new ArgumentOutOfRangeException(nameof(ttl), "ttl must be positive.");

        var expiresAt = DateTimeOffset.UtcNow.Add(ttl);
        var req = new GetPreSignedUrlRequest
        {
            BucketName = _bucketName,
            Key = key,
            Verb = HttpVerb.PUT,
            Protocol = _useHttp ? Protocol.HTTP : Protocol.HTTPS,
            Expires = expiresAt.UtcDateTime,
            ContentType = string.IsNullOrWhiteSpace(contentType) ? "application/octet-stream" : contentType.Trim()
        };

        var url = _s3.GetPreSignedURL(req);
        _logger.LogInformation("Issued R2 presigned PUT URL for key {ObjectKey} expiring at {ExpiresAt}", key, expiresAt);
        return Task.FromResult(new PresignedUploadResult(key, url, expiresAt));
    }

    public Task<string> CreatePresignedDownloadUrlAsync(
        string objectKey,
        TimeSpan ttl,
        CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        var key = NormalizeKey(objectKey);
        if (ttl <= TimeSpan.Zero)
            throw new ArgumentOutOfRangeException(nameof(ttl), "ttl must be positive.");

        var expiresAt = DateTimeOffset.UtcNow.Add(ttl);
        var req = new GetPreSignedUrlRequest
        {
            BucketName = _bucketName,
            Key = key,
            Verb = HttpVerb.GET,
            Protocol = _useHttp ? Protocol.HTTP : Protocol.HTTPS,
            Expires = expiresAt.UtcDateTime
        };

        var url = _s3.GetPreSignedURL(req);
        _logger.LogInformation("Issued R2 presigned GET URL for key {ObjectKey} expiring at {ExpiresAt}", key, expiresAt);
        return Task.FromResult(url);
    }

    public async Task<StoredObjectMetadata> HeadObjectAsync(string objectKey, CancellationToken ct = default)
    {
        var key = NormalizeKey(objectKey);
        try
        {
            var res = await _s3.GetObjectMetadataAsync(new GetObjectMetadataRequest
            {
                BucketName = _bucketName,
                Key = key
            }, ct);

            var contentType = string.IsNullOrWhiteSpace(res.Headers.ContentType)
                ? "application/octet-stream"
                : res.Headers.ContentType;
            return new StoredObjectMetadata(true, res.ContentLength, contentType);
        }
        catch (AmazonS3Exception ex) when (ex.StatusCode == HttpStatusCode.NotFound)
        {
            return new StoredObjectMetadata(false, 0, "application/octet-stream");
        }
        catch (AmazonS3Exception ex)
        {
            _logger.LogError("R2 HEAD failed for key {ObjectKey} with HTTP {StatusCode}.", key, (int)ex.StatusCode);
            throw new InvalidOperationException("Object storage HEAD request failed.", ex);
        }
    }

    public async Task<byte[]> ReadHeaderBytesAsync(string objectKey, int count = 16, CancellationToken ct = default)
    {
        if (count <= 0)
            return [];

        var key = NormalizeKey(objectKey);
        try
        {
            using var res = await _s3.GetObjectAsync(new GetObjectRequest
            {
                BucketName = _bucketName,
                Key = key,
                ByteRange = new ByteRange(0, count - 1)
            }, ct);

            await using var ms = new MemoryStream(count);
            await res.ResponseStream.CopyToAsync(ms, ct);
            var bytes = ms.ToArray();
            return bytes.Length > count ? bytes[..count] : bytes;
        }
        catch (AmazonS3Exception ex) when (ex.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.RequestedRangeNotSatisfiable)
        {
            return [];
        }
        catch (AmazonS3Exception ex)
        {
            _logger.LogError("R2 range GET failed for key {ObjectKey} with HTTP {StatusCode}.", key, (int)ex.StatusCode);
            throw new InvalidOperationException("Object storage header read failed.", ex);
        }
    }

    public async Task DeleteObjectAsync(string objectKey, CancellationToken ct = default)
    {
        var key = NormalizeKey(objectKey);
        try
        {
            await _s3.DeleteObjectAsync(new DeleteObjectRequest
            {
                BucketName = _bucketName,
                Key = key
            }, ct);
        }
        catch (AmazonS3Exception ex) when (ex.StatusCode == HttpStatusCode.NotFound)
        {
            // Idempotent delete
        }
        catch (AmazonS3Exception ex)
        {
            _logger.LogError("R2 DELETE failed for key {ObjectKey} with HTTP {StatusCode}.", key, (int)ex.StatusCode);
            throw new InvalidOperationException("Object storage delete failed.", ex);
        }
    }

    public async Task PutRawBytesAsync(string objectKey, byte[] content, string contentType, CancellationToken ct = default)
    {
        var key = NormalizeKey(objectKey);
        if (content.LongLength > MaxInMemoryReadBytes)
            throw new InvalidOperationException("Payload exceeds raw upload buffer limit.");

        try
        {
            using var ms = new MemoryStream(content, writable: false);
            var req = new PutObjectRequest
            {
                BucketName = _bucketName,
                Key = key,
                InputStream = ms,
                AutoCloseStream = false,
                ContentType = string.IsNullOrWhiteSpace(contentType) ? "application/octet-stream" : contentType.Trim(),
                UseChunkEncoding = false,
                DisablePayloadSigning = !_useHttp
            };
            await _s3.PutObjectAsync(req, ct);
        }
        catch (AmazonS3Exception ex)
        {
            _logger.LogError("R2 PUT failed for key {ObjectKey} with HTTP {StatusCode}.", key, (int)ex.StatusCode);
            throw new InvalidOperationException("Object storage write failed.", ex);
        }
    }

    public async Task<(byte[] Content, string ContentType)?> TryReadBytesAsync(string objectKey, CancellationToken ct = default)
    {
        var key = NormalizeKey(objectKey);
        try
        {
            using var res = await _s3.GetObjectAsync(new GetObjectRequest
            {
                BucketName = _bucketName,
                Key = key
            }, ct);

            if (res.ContentLength > MaxInMemoryReadBytes)
                throw new InvalidOperationException("Stored object exceeds buffered read limit.");

            using var ms = new MemoryStream();
            var buffer = new byte[81920];
            long total = 0;
            int read;
            while ((read = await res.ResponseStream.ReadAsync(buffer.AsMemory(0, buffer.Length), ct)) > 0)
            {
                total += read;
                if (total > MaxInMemoryReadBytes)
                    throw new InvalidOperationException("Stored object exceeds buffered read limit.");
                ms.Write(buffer, 0, read);
            }

            var contentType = string.IsNullOrWhiteSpace(res.Headers.ContentType)
                ? "application/octet-stream"
                : res.Headers.ContentType;
            return (ms.ToArray(), contentType);
        }
        catch (AmazonS3Exception ex) when (ex.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }
        catch (AmazonS3Exception ex)
        {
            _logger.LogError("R2 GET failed for key {ObjectKey} with HTTP {StatusCode}.", key, (int)ex.StatusCode);
            throw new InvalidOperationException("Object storage read failed.", ex);
        }
    }

    private static string NormalizeKey(string objectKey)
    {
        if (string.IsNullOrWhiteSpace(objectKey))
            throw new ArgumentException("Object key cannot be empty.", nameof(objectKey));

        var normalized = objectKey.Trim().TrimStart('/');
        if (normalized.Contains("..", StringComparison.Ordinal) || normalized.Contains('\\'))
            throw new ArgumentException("Invalid object key path.", nameof(objectKey));

        return normalized;
    }

    public void Dispose()
    {
        if (_ownsClient)
            _s3.Dispose();
    }
}
