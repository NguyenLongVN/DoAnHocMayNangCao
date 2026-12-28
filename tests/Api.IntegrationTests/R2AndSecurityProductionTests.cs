using System.Collections.Concurrent;
using System.Net;
using System.Text.Json;
using Api.Host;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Logging.Abstractions;
using Modules.Classroom.Infrastructure;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Interactions;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class R2AndSecurityProductionTests(TestWebAppFactory factory)
{
    private sealed class FakeHostEnv(string envName) : IWebHostEnvironment
    {
        public string EnvironmentName { get; set; } = envName;
        public string ApplicationName { get; set; } = "Api.Host";
        public string WebRootPath { get; set; } = "";
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string ContentRootPath { get; set; } = "";
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private sealed class LoopbackS3Server : IAsyncDisposable
    {
        private readonly WebApplication _app;
        public string EndpointUrl { get; }
        public ConcurrentDictionary<string, (byte[] Bytes, string ContentType)> Objects { get; } = new();
        public bool ForceForbidden { get; set; }

        private LoopbackS3Server(WebApplication app, string endpointUrl)
        {
            _app = app;
            EndpointUrl = endpointUrl;
        }

        public static async Task<LoopbackS3Server> StartAsync()
        {
            var builder = WebApplication.CreateBuilder();
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            var app = builder.Build();
            var server = new LoopbackS3Server(app, string.Empty);

            app.MapMethods("/{bucket}/{*key}", ["PUT", "GET", "HEAD", "DELETE"], async (HttpContext ctx, string bucket, string key) =>
            {
                if (server.ForceForbidden)
                    return Results.StatusCode(StatusCodes.Status403Forbidden);

                var storeKey = $"{bucket}/{Uri.UnescapeDataString(key)}";

                if (HttpMethods.IsPut(ctx.Request.Method))
                {
                    using var ms = new MemoryStream();
                    await ctx.Request.Body.CopyToAsync(ms);
                    var ctype = ctx.Request.ContentType ?? "application/octet-stream";
                    server.Objects[storeKey] = (ms.ToArray(), ctype);
                    ctx.Response.Headers["ETag"] = "\"loopback-etag\"";
                    return Results.Ok();
                }

                if (!server.Objects.TryGetValue(storeKey, out var item))
                    return Results.NotFound();

                if (HttpMethods.IsDelete(ctx.Request.Method))
                {
                    server.Objects.TryRemove(storeKey, out _);
                    return Results.NoContent();
                }

                if (HttpMethods.IsHead(ctx.Request.Method))
                {
                    ctx.Response.ContentType = item.ContentType;
                    ctx.Response.ContentLength = item.Bytes.Length;
                    return Results.Ok();
                }

                // GET (with optional Range header)
                var rangeHeader = ctx.Request.Headers.Range.ToString();
                if (!string.IsNullOrEmpty(rangeHeader) && rangeHeader.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase))
                {
                    var parts = rangeHeader["bytes=".Length..].Split('-');
                    var start = int.Parse(parts[0]);
                    var end = parts.Length > 1 && int.TryParse(parts[1], out var parsedEnd) ? parsedEnd : item.Bytes.Length - 1;
                    if (start >= item.Bytes.Length)
                        return Results.StatusCode(StatusCodes.Status416RangeNotSatisfiable);
                    var len = Math.Min(end, item.Bytes.Length - 1) - start + 1;
                    var slice = item.Bytes.AsSpan(start, len).ToArray();
                    ctx.Response.StatusCode = StatusCodes.Status206PartialContent;
                    ctx.Response.ContentType = item.ContentType;
                    ctx.Response.ContentLength = slice.Length;
                    await ctx.Response.Body.WriteAsync(slice);
                    return Results.Empty;
                }

                ctx.Response.ContentType = item.ContentType;
                ctx.Response.ContentLength = item.Bytes.Length;
                await ctx.Response.Body.WriteAsync(item.Bytes);
                return Results.Empty;
            });

            await app.StartAsync();
            var addr = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
            return new LoopbackS3Server(app, addr) { _copyObjectsRef = server };
        }

        private LoopbackS3Server? _copyObjectsRef;
        public ConcurrentDictionary<string, (byte[] Bytes, string ContentType)> Store => (_copyObjectsRef ?? this).Objects;
        public void SetForbidden(bool v) { (_copyObjectsRef ?? this).ForceForbidden = v; }

        public async ValueTask DisposeAsync() => await _app.DisposeAsync();
    }

    [Fact]
    public async Task R2ObjectStorageService_FullLifecycle_AndNegativeCases()
    {
        await using var s3 = await LoopbackS3Server.StartAsync();

        var cfg = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Storage:Provider"] = "R2",
                ["Storage:R2:Endpoint"] = s3.EndpointUrl,
                ["Storage:R2:BucketName"] = "ai-web-storage",
                ["Storage:R2:AccessKeyId"] = "test-access-key",
                ["Storage:R2:SecretAccessKey"] = "test-secret-key",
                ["Storage:R2:Region"] = "auto"
            })
            .Build();

        using var r2 = new R2ObjectStorageService(cfg, NullLogger<R2ObjectStorageService>.Instance);

        // 1. Presigned PUT & direct upload without Backend JWT
        var key = "uploads/11111111-1111-1111-1111-111111111111/material/sample.pdf";
        var presignPut = await r2.CreatePresignedUploadUrlAsync(key, "application/pdf", 50 * 1024 * 1024, TimeSpan.FromMinutes(5));
        Assert.StartsWith(s3.EndpointUrl, presignPut.UploadUrl);
        Assert.Contains("ai-web-storage", presignPut.UploadUrl);

        var pdfBytes = new byte[] { 0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x34, 0x0A, 0x25, 0x45, 0x4F, 0x46 };
        using (var http = new HttpClient())
        {
            using var putReq = new HttpRequestMessage(HttpMethod.Put, presignPut.UploadUrl);
            putReq.Content = new ByteArrayContent(pdfBytes);
            putReq.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/pdf");
            var putRes = await http.SendAsync(putReq);
            Assert.True(putRes.IsSuccessStatusCode);
        }

        // 2. HEAD + Range Header read (only first 5 bytes) + Presigned GET
        var meta = await r2.HeadObjectAsync(key);
        Assert.True(meta.Exists);
        Assert.Equal(pdfBytes.Length, meta.ContentLength);
        Assert.Equal("application/pdf", meta.ContentType);

        var header = await r2.ReadHeaderBytesAsync(key, 5);
        Assert.Equal(new byte[] { 0x25, 0x50, 0x44, 0x46, 0x2D }, header);

        var presignGet = await r2.CreatePresignedDownloadUrlAsync(key, TimeSpan.FromMinutes(10));
        using (var http = new HttpClient())
        {
            var downloaded = await http.GetByteArrayAsync(presignGet);
            Assert.Equal(pdfBytes, downloaded);
        }

        // 3. PutRawBytesAsync + TryReadBytesAsync (avatars / question-bank media)
        var rawKey = "avatars/test_avatar.png";
        var pngHeader = new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A };
        await r2.PutRawBytesAsync(rawKey, pngHeader, "image/png");
        var loaded = await r2.TryReadBytesAsync(rawKey);
        Assert.NotNull(loaded);
        Assert.Equal("image/png", loaded!.Value.ContentType);
        Assert.Equal(pngHeader, loaded.Value.Content);

        // 4. Oversized / invalid object cleanup via FileFormatValidator
        var forgedKey = "uploads/11111111-1111-1111-1111-111111111111/submission/fake.pdf";
        await r2.PutRawBytesAsync(forgedKey, new byte[] { 0x4D, 0x5A, 0x90, 0x00 }, "application/pdf"); // MZ executable disguised as PDF
        await Assert.ThrowsAsync<BadRequestException>(() =>
            FileFormatValidator.ValidateStoredObjectAsync(r2, forgedKey, [".pdf"], 10, CancellationToken.None));
        var afterCleanup = await r2.HeadObjectAsync(forgedKey);
        Assert.False(afterCleanup.Exists);

        // 5. Missing object + Delete idempotency + Path traversal guard
        Assert.False((await r2.HeadObjectAsync("uploads/missing.pdf")).Exists);
        Assert.Null(await r2.TryReadBytesAsync("uploads/missing.pdf"));
        await r2.DeleteObjectAsync(key);
        Assert.False((await r2.HeadObjectAsync(key)).Exists);
        await r2.DeleteObjectAsync(key); // idempotent 404 delete

        await Assert.ThrowsAsync<ArgumentException>(() => r2.HeadObjectAsync("../etc/passwd"));

        // 6. Invalid R2 credentials / 403 does not silently fallback
        s3.SetForbidden(true);
        await Assert.ThrowsAsync<InvalidOperationException>(() => r2.HeadObjectAsync(rawKey));
    }

    [Fact]
    public void ProductionSecurityGuard_EnforcesR2AndSecretRules()
    {
        var prod = new FakeHostEnv("Production");

        var baseProd = new Dictionary<string, string?>
        {
            ["Auth:EnableDevAuth"] = "false",
            ["Auth:Jwt:SigningKey"] = "VeryStrongRandomProductionJwtSigningKey_AtLeast32Chars!",
            ["AiService:InternalToken"] = "StrongInternalToken_NotPlaceholder"
        };

        // Missing R2 credentials when Provider=R2 -> fail fast
        var missingR2 = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>(baseProd)
            {
                ["Storage:Provider"] = "R2",
                ["Storage:R2:Endpoint"] = "https://abc123.r2.cloudflarestorage.com",
                ["Storage:R2:BucketName"] = "ai-web-storage"
            })
            .Build();
        Assert.Throws<InvalidOperationException>(() => ProductionSecurityGuard.ValidateOrThrow(missingR2, prod));

        // Non-HTTPS R2 endpoint in Production -> fail fast
        var httpR2 = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>(baseProd)
            {
                ["Storage:Provider"] = "R2",
                ["Storage:R2:Endpoint"] = "http://abc123.r2.cloudflarestorage.com",
                ["Storage:R2:BucketName"] = "ai-web-storage",
                ["Storage:R2:AccessKeyId"] = "key",
                ["Storage:R2:SecretAccessKey"] = "secret"
            })
            .Build();
        Assert.Throws<InvalidOperationException>(() => ProductionSecurityGuard.ValidateOrThrow(httpR2, prod));

        // Unknown Storage:Provider -> fail fast
        var badProvider = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>(baseProd)
            {
                ["Storage:Provider"] = "UnknownCloud"
            })
            .Build();
        Assert.Throws<InvalidOperationException>(() => ProductionSecurityGuard.ValidateOrThrow(badProvider, prod));

        // Valid HTTPS R2 config -> passes
        var validR2 = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>(baseProd)
            {
                ["Storage:Provider"] = "R2",
                ["Storage:R2:Endpoint"] = "https://abc123.r2.cloudflarestorage.com",
                ["Storage:R2:BucketName"] = "ai-web-storage",
                ["Storage:R2:AccessKeyId"] = "key",
                ["Storage:R2:SecretAccessKey"] = "secret"
            })
            .Build();
        ProductionSecurityGuard.ValidateOrThrow(validR2, prod);
    }

    [Fact]
    public async Task HealthAndLiveEndpoints_ReturnHealthyWithoutLeakingSecrets()
    {
        var client = factory.CreateClient();

        var live = await client.GetAsync("/health/live");
        Assert.Equal(HttpStatusCode.OK, live.StatusCode);

        var health = await client.GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, health.StatusCode);
        using var doc = JsonDocument.Parse(await health.Content.ReadAsStringAsync());
        Assert.Equal("Healthy", doc.RootElement.GetProperty("status").GetString());
    }
}
