using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Auth.Infrastructure;
using StackExchange.Redis;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class PasswordRecoveryTests(TestWebAppFactory factory) : IDisposable
{
    private const string Original = "Original-123";
    private const string Updated = "Changed-123";
    private readonly HttpClient client = factory.CreateClient();

    public void Dispose()
    {
        client.Dispose();
        var cache = factory.Services.GetRequiredService<IConnectionMultiplexer>().GetDatabase();
        cache.KeyDelete(new RedisKey[]
        {
            $"{factory.RateLimitKeyPrefix}ratelimit:recovery:forgot:ip:",
            $"{factory.RateLimitKeyPrefix}ratelimit:recovery:reset:ip:"
        });
    }

    private async Task<JsonElement> Forgot(string email)
    {
        var response = await client.PostAsJsonAsync("/api/v1/auth/forgot-password", new { email });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Nếu email hợp lệ và hỗ trợ đăng nhập bằng mật khẩu, liên kết đặt lại mật khẩu đã được gửi.",
            json.GetProperty("message").GetString());
        return json;
    }

    private async Task<string> Issue(string email)
    {
        var uri = new Uri((await Forgot(email)).GetProperty("devResetLink").GetString()!);
        Assert.Equal("/reset-password", uri.AbsolutePath);
        var token = QueryHelpers.ParseQuery(uri.Query)["token"].ToString();
        Assert.Equal(32, WebEncoders.Base64UrlDecode(token).Length);
        return token;
    }

    private Task<HttpResponseMessage> Reset(string token) =>
        client.PostAsJsonAsync("/api/v1/auth/reset-password", new { token, newPassword = Updated });

    private static async Task Invalid(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var error = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("INVALID_OR_EXPIRED_RESET_TOKEN", error.GetProperty("errorCode").GetString());
    }

    private async Task<string> Register()
    {
        var email = $"{Guid.NewGuid():N}@example.org";
        var result = await client.PostAsJsonAsync("/api/v1/auth/register",
            new { email, password = Original, fullName = "Recovery Test", role = "STUDENT" });
        result.EnsureSuccessStatusCode();
        return email;
    }

    [Fact]
    public async Task MissingAndGoogleOnly_NoLinkOrDatabaseToken()
    {
        var email = $"{Guid.NewGuid():N}@gmail.com";
        var (_, id, _, _) = await factory.CreateAuthenticatedClientAsync(email);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
        Assert.Null((await db.Users.SingleAsync(u => u.Id == id)).PasswordHash);
        var before = await db.PasswordResetTokens.CountAsync();
        foreach (var address in new[] { email, $"{Guid.NewGuid():N}@example.org" })
            Assert.False((await Forgot(address)).TryGetProperty("devResetLink", out _));
        Assert.Equal(before, await db.PasswordResetTokens.CountAsync());
    }

    [Fact]
    public async Task LockedAccount_CannotIssueOrRedeem()
    {
        var email = await Register();
        var token = await Issue(email);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
        await db.Users.Where(u => u.Email == email).ExecuteUpdateAsync(s => s.SetProperty(u => u.Status, "LOCKED"));
        Assert.False((await Forgot(email)).TryGetProperty("devResetLink", out _));
        var response = await Reset(token);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        var error = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("ACCOUNT_LOCKED", error.GetProperty("errorCode").GetString());
    }

    [Fact]
    public async Task IpLimit_SilentlySuppressesForgotAndThrottlesReset()
    {
        var email = await Register();
        for (var i = 0; i < 4; i++) await Forgot($"{Guid.NewGuid():N}@example.org");
        var token = await Issue(email);
        Assert.False((await Forgot(email)).TryGetProperty("devResetLink", out _));
        for (var i = 0; i < 10; i++) await Invalid(await Reset("invalid"));
        Assert.Equal(HttpStatusCode.TooManyRequests, (await Reset(token)).StatusCode);
    }

    [Fact]
    public async Task Reset_OnlyOneWinner_RevokesSessionsAndChangesCredentials()
    {
        var email = await Register();
        Task<HttpResponseMessage> Login(string password) =>
            client.PostAsJsonAsync("/api/v1/auth/login", new { email, password });
        (await Login(Original)).EnsureSuccessStatusCode();
        var first = await Issue($" {email.ToUpperInvariant()} ");
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
        var id = (await db.Users.SingleAsync(u => u.Email == email)).Id;
        var row = await db.PasswordResetTokens.AsNoTracking().SingleAsync(t => t.UserId == id);
        Assert.Equal(Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(first))).ToLowerInvariant(), row.TokenHash);
        Assert.Equal(TimeSpan.FromMinutes(15), row.ExpiresAt - row.CreatedAt);
        await db.PasswordResetTokens.Where(t => t.Id == row.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.ExpiresAt, DateTimeOffset.UtcNow.AddMinutes(-1)));
        await Invalid(await Reset(first));
        await Invalid(await Reset("invalid"));
        var superseded = await Issue(email);
        var current = await Issue(email);
        await Invalid(await Reset(superseded));
        Assert.False((await Forgot(email)).TryGetProperty("devResetLink", out _));
        var results = await Task.WhenAll(Reset(current), Reset(current));
        Assert.Single(results, r => r.StatusCode == HttpStatusCode.OK);
        await Invalid(Assert.Single(results, r => r.StatusCode != HttpStatusCode.OK));
        await Invalid(await Reset(current));
        var sessions = await db.RefreshTokens.Where(t => t.UserId == id).ToListAsync();
        Assert.Equal(2, sessions.Count);
        Assert.All(sessions, s => Assert.NotNull(s.RevokedAt));
        Assert.Equal(1, await db.AuditLogs.CountAsync(l => l.ActorUserId == id && l.Action == "PASSWORD_RESET"));
        Assert.Equal(HttpStatusCode.Unauthorized, (await Login(Original)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Login(Updated)).StatusCode);
    }
}
