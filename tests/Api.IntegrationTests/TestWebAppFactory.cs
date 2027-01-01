using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Modules.Auth.Application;
using Npgsql;
using StackExchange.Redis;

namespace Api.IntegrationTests;

public sealed class FakeGoogleOAuthVerifier : IGoogleOAuthVerifier
{
    public Func<string, GoogleVerifiedUser>? Resolver { get; set; }

    public Task<GoogleVerifiedUser> ExchangeAndVerifyAsync(
        string code,
        string codeVerifier,
        string expectedCodeChallenge,
        string expectedNonce,
        string redirectUri,
        CancellationToken ct = default)
    {
        var user = Resolver?.Invoke(code)
                   ?? new GoogleVerifiedUser($"gsub-{code}", $"{code}@gmail.com", $"User {code}", null);
        return Task.FromResult(user);
    }
}

public sealed class TestWebAppFactory : WebApplicationFactory<Program>
{
    public FakeGoogleOAuthVerifier FakeGoogle { get; } = new();
    public string RateLimitKeyPrefix { get; } = $"it:{Guid.NewGuid():N}:";

    public static void ValidateTestEnvironment(string testDbConn, string testRedisConn)
    {
        var csb = new NpgsqlConnectionStringBuilder(testDbConn);
        var dbName = (csb.Database ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(dbName) ||
            string.Equals(dbName, "aiclassroom", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(dbName, "aiclassroom_phase6_test", StringComparison.OrdinalIgnoreCase) ||
            dbName.Contains("prod", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                $"SAFETY GUARD: Api.IntegrationTests refused forbidden database '{dbName}'. Use an isolated test database.");
        }

        if (!testRedisConn.Contains("defaultDatabase=", StringComparison.OrdinalIgnoreCase) ||
            testRedisConn.Contains("defaultDatabase=0", StringComparison.OrdinalIgnoreCase) ||
            testRedisConn.Contains("defaultDatabase=1", StringComparison.OrdinalIgnoreCase) ||
            testRedisConn.Contains("defaultDatabase=2", StringComparison.OrdinalIgnoreCase) ||
            testRedisConn.Contains("defaultDatabase=3", StringComparison.OrdinalIgnoreCase) ||
            testRedisConn.Contains("defaultDatabase=4", StringComparison.OrdinalIgnoreCase) ||
            testRedisConn.Contains("defaultDatabase=5", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                "SAFETY GUARD: Api.IntegrationTests refused shared/Phase6 Redis DB 0..5. Set defaultDatabase>=6.");
        }
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, cfg) =>
        {
            var testDbConn = Environment.GetEnvironmentVariable("TEST_DB_CONNECTION")
                ?? "Host=localhost;Port=5434;Database=aiclassroom_it_test;Username=aiclassroom;Password=aiclassroom_dev_pwd";
            var testRedisConn = Environment.GetEnvironmentVariable("TEST_REDIS_CONNECTION")
                ?? "localhost:6379,password=redis_dev_pwd,defaultDatabase=6,abortConnect=false";

            ValidateTestEnvironment(testDbConn, testRedisConn);

            cfg.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] = testDbConn,
                ["ConnectionStrings:Redis"] = testRedisConn,
                ["Auth:EnableDevAuth"] = "true",
                ["SeedDemoData"] = "false",
                ["Auth:Jwt:Issuer"] = "AiClassroom",
                ["Auth:Jwt:Audience"] = "AiClassroom.Clients",
                ["Auth:Jwt:SigningKey"] = "CHANGE_ME_DEV_ONLY_SUPER_SECRET_KEY_AT_LEAST_32_CHARS",
                ["Auth:RateLimitKeyPrefix"] = RateLimitKeyPrefix,
                ["AiService:BaseUrl"] = ""
            });
        });

        builder.ConfigureServices(services =>
        {
            services.RemoveAll<IGoogleOAuthVerifier>();
            services.AddSingleton<IGoogleOAuthVerifier>(FakeGoogle);
        });
    }

    public async Task<(HttpClient Client, Guid UserId, string AccessToken, string? RefreshCookie)> CreateAuthenticatedClientAsync(
        string email,
        string sysRole = "STUDENT")
    {
        var client = CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        var res = await client.PostAsJsonAsync("/api/v1/auth/dev-login", new
        {
            email,
            fullName = email.Split('@')[0],
            sysRole
        });
        res.EnsureSuccessStatusCode();

        var payload = await res.Content.ReadFromJsonAsync<DevLoginPayload>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", payload!.AccessToken);

        string? cookieHeader = null;
        if (res.Headers.TryGetValues("Set-Cookie", out var setCookies))
        {
            cookieHeader = setCookies.FirstOrDefault(c => c.StartsWith("refresh_token="));
        }

        return (client, payload.User.Id, payload.AccessToken, cookieHeader);
    }

    public override async ValueTask DisposeAsync()
    {
        try
        {
            var redis = Services.GetService<IConnectionMultiplexer>();
            if (redis is not null)
            {
                var db = redis.GetDatabase();
                var keys = new List<RedisKey>();
                foreach (var endpoint in redis.GetEndPoints())
                {
                    var server = redis.GetServer(endpoint);
                    await foreach (var key in server.KeysAsync(db.Database, $"{RateLimitKeyPrefix}ratelimit:*"))
                    {
                        keys.Add(key);
                    }
                }
                if (keys.Count > 0)
                    await db.KeyDeleteAsync(keys.ToArray());
            }
        }
        catch
        {
            // Best-effort cleanup of test-scoped Redis keys during teardown.
        }

        await base.DisposeAsync();
    }

    private sealed record DevLoginPayload(string AccessToken, UserPayload User);
    private sealed record UserPayload(Guid Id, string Email, string SysRole);
}
