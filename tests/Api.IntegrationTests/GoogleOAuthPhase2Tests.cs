using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Auth.Domain;
using Modules.Auth.Infrastructure;
using Modules.Classroom.Infrastructure.Configurations;
using StackExchange.Redis;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class GoogleOAuthPhase2Tests(TestWebAppFactory factory) : IClassFixture<TestWebAppFactory>, IAsyncLifetime
{
    private readonly List<string> _isolatedIps = [];

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync()
    {
        if (_isolatedIps.Count == 0) return;
        var redis = factory.Services.GetRequiredService<IConnectionMultiplexer>().GetDatabase();
        var keys = _isolatedIps
            .SelectMany(ip => new RedisKey[]
            {
                $"{factory.RateLimitKeyPrefix}ratelimit:login:{ip}",
                $"{factory.RateLimitKeyPrefix}ratelimit:google-complete:{ip}"
            })
            .ToArray();
        await redis.KeyDeleteAsync(keys);
    }

    private HttpClient CreateIsolatedClient(bool handleCookies = true)
    {
        var bytes = Guid.NewGuid().ToByteArray();
        var ip = $"10.200.{(bytes[0] % 250) + 1}.{(bytes[1] % 250) + 1}";
        _isolatedIps.Add(ip);
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = handleCookies });
        client.DefaultRequestHeaders.Add("X-Forwarded-For", ip);
        return client;
    }
    private static async Task<string> StartPkceAsync(HttpClient client, string challenge = "challenge_123")
    {
        var startRes = await client.PostAsJsonAsync("/api/v1/auth/google/start", new { codeChallenge = challenge });
        startRes.EnsureSuccessStatusCode();
        var startJson = await startRes.Content.ReadFromJsonAsync<JsonElement>();
        return startJson.GetProperty("state").GetString()!;
    }

    private static JwtSecurityToken ParseJwt(string token)
        => new JwtSecurityTokenHandler().ReadJwtToken(token);

    [Fact]
    public async Task NewGoogleUser_WithoutRole_RequiresRoleSelection_AndNeverCreatesDefaultStudent()
    {
        var tag = Guid.NewGuid().ToString("N")[..10];
        var client = CreateIsolatedClient(handleCookies: false);
        var state = await StartPkceAsync(client);
        var code = $"newuser_{tag}";

        var cbRes = await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
        {
            code,
            state,
            codeVerifier = "verifier",
            redirectUri = "https://smartclasshub.id.vn/auth/google/callback"
        });

        Assert.Equal(HttpStatusCode.OK, cbRes.StatusCode);
        var json = await cbRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("ROLE_SELECTION_REQUIRED", json.GetProperty("status").GetString());
        Assert.True(json.GetProperty("requiresRoleSelection").GetBoolean());
        Assert.False(string.IsNullOrWhiteSpace(json.GetProperty("registrationToken").GetString()));
        Assert.Equal($"{code}@gmail.com", json.GetProperty("email").GetString());
        Assert.Equal(JsonValueKind.Null, json.GetProperty("accessToken").ValueKind);
        Assert.Equal(JsonValueKind.Null, json.GetProperty("user").ValueKind);
        Assert.False(cbRes.Headers.TryGetValues("Set-Cookie", out _));

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
        var userExists = await db.Users.AnyAsync(u => u.Email == $"{code}@gmail.com");
        Assert.False(userExists);
    }

    [Fact]
    public async Task NewGoogleUser_ChoosingStudentOrTeacher_SetsExactRoleJwtClaimsAndPolicies()
    {
        var tag = Guid.NewGuid().ToString("N")[..10];
        var client = CreateIsolatedClient();

        // 1. New Google user chooses STUDENT
        var studentCode = $"gstud_{tag}";
        var sState = await StartPkceAsync(client);
        var sCb = await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
        {
            code = studentCode,
            state = sState,
            codeVerifier = "v",
            redirectUri = "https://smartclasshub.id.vn/auth/google/callback"
        });
        var sCbJson = await sCb.Content.ReadFromJsonAsync<JsonElement>();
        var sRegToken = sCbJson.GetProperty("registrationToken").GetString()!;

        var sComplete = await client.PostAsJsonAsync("/api/v1/auth/google/complete", new
        {
            registrationToken = sRegToken,
            role = "STUDENT"
        });
        Assert.Equal(HttpStatusCode.OK, sComplete.StatusCode);
        var sDone = await sComplete.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("STUDENT", sDone.GetProperty("user").GetProperty("sysRole").GetString());
        var sJwt = ParseJwt(sDone.GetProperty("accessToken").GetString()!);
        Assert.Equal("STUDENT", sJwt.Claims.First(c => c.Type == "sys_role").Value);
        Assert.Equal("STUDENT", sJwt.Claims.First(c => c.Type == ClaimTypes.Role).Value);

        var sAuthed = factory.CreateClient();
        sAuthed.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", sDone.GetProperty("accessToken").GetString()!);
        var createAsStudent = await sAuthed.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = "Blocked Class"
        });
        Assert.Equal(HttpStatusCode.Forbidden, createAsStudent.StatusCode);

        // 2. New Google user chooses TEACHER
        var teacherCode = $"gteach_{tag}";
        var tState = await StartPkceAsync(client);
        var tCb = await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
        {
            code = teacherCode,
            state = tState,
            codeVerifier = "v",
            redirectUri = "https://smartclasshub.id.vn/auth/google/callback"
        });
        var tCbJson = await tCb.Content.ReadFromJsonAsync<JsonElement>();
        var tRegToken = tCbJson.GetProperty("registrationToken").GetString()!;

        var tComplete = await client.PostAsJsonAsync("/api/v1/auth/google/complete", new
        {
            registrationToken = tRegToken,
            role = "TEACHER"
        });
        Assert.Equal(HttpStatusCode.OK, tComplete.StatusCode);
        var tDone = await tComplete.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("TEACHER", tDone.GetProperty("user").GetProperty("sysRole").GetString());
        var tJwt = ParseJwt(tDone.GetProperty("accessToken").GetString()!);
        Assert.Equal("TEACHER", tJwt.Claims.First(c => c.Type == "sys_role").Value);
        Assert.Equal("TEACHER", tJwt.Claims.First(c => c.Type == ClaimTypes.Role).Value);

        var tAuthed = factory.CreateClient();
        tAuthed.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tDone.GetProperty("accessToken").GetString()!);
        var createAsTeacher = await tAuthed.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Lớp Toán {tag}"
        });
        Assert.Equal(HttpStatusCode.Created, createAsTeacher.StatusCode);
        var adminBlocked = await tAuthed.PostAsJsonAsync("/api/v1/admin/subjects", new { name = "Blocked", code = tag });
        Assert.Equal(HttpStatusCode.Forbidden, adminBlocked.StatusCode);
    }

    [Fact]
    public async Task ExistingGoogleStudentAndTeacher_LoginDirectlyWithoutRoleSelectionOrOverwrite()
    {
        var tag = Guid.NewGuid().ToString("N")[..10];
        var client = CreateIsolatedClient();

        foreach (var expectedRole in new[] { "STUDENT", "TEACHER" })
        {
            var code = $"exist_{expectedRole.ToLowerInvariant()}_{tag}";
            var s1 = await StartPkceAsync(client);
            var cb1 = await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
            {
                code,
                state = s1,
                codeVerifier = "v",
                redirectUri = "https://smartclasshub.id.vn/auth/google/callback"
            });
            var regToken = (await cb1.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("registrationToken").GetString()!;
            var done1 = await client.PostAsJsonAsync("/api/v1/auth/google/complete", new
            {
                registrationToken = regToken,
                role = expectedRole
            });
            done1.EnsureSuccessStatusCode();

            // Second login: must authenticate directly without ROLE_SELECTION_REQUIRED and preserve existing role
            var s2 = await StartPkceAsync(client);
            var cb2 = await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
            {
                code,
                state = s2,
                codeVerifier = "v",
                redirectUri = "https://smartclasshub.id.vn/auth/google/callback"
            });
            Assert.Equal(HttpStatusCode.OK, cb2.StatusCode);
            var cb2Json = await cb2.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("AUTHENTICATED", cb2Json.GetProperty("status").GetString());
            Assert.False(cb2Json.GetProperty("requiresRoleSelection").GetBoolean());
            Assert.Equal(expectedRole, cb2Json.GetProperty("user").GetProperty("sysRole").GetString());
            Assert.False(string.IsNullOrWhiteSpace(cb2Json.GetProperty("accessToken").GetString()));
        }
    }

    [Fact]
    public async Task ExistingPasswordTeacher_LinkingGoogleFirstTime_PreservesTeacherRole()
    {
        var tag = Guid.NewGuid().ToString("N")[..10];
        var client = CreateIsolatedClient();
        var email = $"pwteach_{tag}@gmail.com";

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
            var user = new User
            {
                Email = email,
                FullName = "Cô Hà",
                SysRole = "TEACHER",
                Status = "ACTIVE",
                EmailVerified = true
            };
            user.PasswordHash = new PasswordHasher<User>().HashPassword(user, "Password123!");
            db.Users.Add(user);
            await db.SaveChangesAsync();
        }

        var s = await StartPkceAsync(client);
        var cbRes = await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
        {
            code = $"pwteach_{tag}",
            state = s,
            codeVerifier = "v",
            redirectUri = "https://smartclasshub.id.vn/auth/google/callback"
        });
        Assert.Equal(HttpStatusCode.OK, cbRes.StatusCode);
        var cbJson = await cbRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("AUTHENTICATED", cbJson.GetProperty("status").GetString());
        Assert.False(cbJson.GetProperty("requiresRoleSelection").GetBoolean());
        Assert.Equal("TEACHER", cbJson.GetProperty("user").GetProperty("sysRole").GetString());
    }

    [Fact]
    public async Task SecurityGates_RejectAdminRole_ForgedOrExpiredOrReplayedOrCancelledTokens()
    {
        var tag = Guid.NewGuid().ToString("N")[..10];
        var client = CreateIsolatedClient();

        // 1. Admin / invalid role rejected on callback AND complete
        var sAdmin = await StartPkceAsync(client);
        var adminCb = await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
        {
            code = $"adminattempt_{tag}",
            state = sAdmin,
            codeVerifier = "v",
            redirectUri = "https://smartclasshub.id.vn/auth/google/callback",
            role = "ADMIN"
        });
        Assert.Equal(HttpStatusCode.BadRequest, adminCb.StatusCode);

        var sValid = await StartPkceAsync(client);
        var validCb = await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
        {
            code = $"secuser_{tag}",
            state = sValid,
            codeVerifier = "v",
            redirectUri = "https://smartclasshub.id.vn/auth/google/callback"
        });
        validCb.EnsureSuccessStatusCode();
        var regToken = (await validCb.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("registrationToken").GetString()!;

        var adminComplete = await client.PostAsJsonAsync("/api/v1/auth/google/complete", new
        {
            registrationToken = regToken,
            role = "ADMIN"
        });
        Assert.Equal(HttpStatusCode.BadRequest, adminComplete.StatusCode);

        // 2. Forged token rejected
        var forgedComplete = await client.PostAsJsonAsync("/api/v1/auth/google/complete", new
        {
            registrationToken = "forged_token_value",
            role = "TEACHER"
        });
        Assert.Equal(HttpStatusCode.Unauthorized, forgedComplete.StatusCode);
        Assert.Equal("INVALID_OAUTH_STATE", (await forgedComplete.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());

        // 3. Concurrent / duplicate replay of the same registrationToken creates only 1 user and rejects replay
        var responses = await Task.WhenAll(
            client.PostAsJsonAsync("/api/v1/auth/google/complete", new { registrationToken = regToken, role = "TEACHER" }),
            client.PostAsJsonAsync("/api/v1/auth/google/complete", new { registrationToken = regToken, role = "TEACHER" })
        );
        var statuses = responses.Select(r => r.StatusCode).ToArray();
        Assert.True(
            statuses.Count(s => s == HttpStatusCode.OK) == 1 && statuses.Count(s => s == HttpStatusCode.Unauthorized) == 1,
            $"Expected [200, 401], got [{string.Join(", ", statuses)}]");

        var replay = await client.PostAsJsonAsync("/api/v1/auth/google/complete", new { registrationToken = regToken, role = "STUDENT" });
        Assert.Equal(HttpStatusCode.Unauthorized, replay.StatusCode);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
            var count = await db.Users.CountAsync(u => u.Email == $"secuser_{tag}@gmail.com");
            Assert.Equal(1, count);
        }

        // 4. Cancelled pending registration cannot be completed and creates 0 users
        var sCancel = await StartPkceAsync(client);
        var cancelCb = await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
        {
            code = $"cancelled_{tag}",
            state = sCancel,
            codeVerifier = "v",
            redirectUri = "https://smartclasshub.id.vn/auth/google/callback"
        });
        var cancelToken = (await cancelCb.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("registrationToken").GetString()!;
        var cancelRes = await client.PostAsJsonAsync("/api/v1/auth/google/cancel", new { registrationToken = cancelToken });
        Assert.Equal(HttpStatusCode.NoContent, cancelRes.StatusCode);

        var afterCancel = await client.PostAsJsonAsync("/api/v1/auth/google/complete", new { registrationToken = cancelToken, role = "TEACHER" });
        Assert.Equal(HttpStatusCode.Unauthorized, afterCancel.StatusCode);

        // 5. Expired registration token in Redis fails cleanly with 401 INVALID_OAUTH_STATE
        var sExp = await StartPkceAsync(client);
        var expCb = await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
        {
            code = $"expired_{tag}",
            state = sExp,
            codeVerifier = "v",
            redirectUri = "https://smartclasshub.id.vn/auth/google/callback"
        });
        var expToken = (await expCb.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("registrationToken").GetString()!;
        using (var scope = factory.Services.CreateScope())
        {
            var redis = scope.ServiceProvider.GetRequiredService<IConnectionMultiplexer>().GetDatabase();
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(expToken))).ToLowerInvariant();
            await redis.KeyDeleteAsync($"oauth:google:pending:{hash}");
        }
        var afterExpire = await client.PostAsJsonAsync("/api/v1/auth/google/complete", new { registrationToken = expToken, role = "STUDENT" });
        Assert.Equal(HttpStatusCode.Unauthorized, afterExpire.StatusCode);
        Assert.Equal("INVALID_OAUTH_STATE", (await afterExpire.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());
    }

    [Fact]
    public async Task AdminCanSwitchUserRole_BetweenStudentAndTeacher_RevokingOldSessionsAndRejectingInvalidTargets()
    {
        var tag = Guid.NewGuid().ToString("N")[..10];
        var (adminClient, adminId, _, _) = await factory.CreateAuthenticatedClientAsync($"admin_role_{tag}@gmail.com", "ADMIN");
        var (userClient, userId, _, refreshCookie) = await factory.CreateAuthenticatedClientAsync($"switch_{tag}@gmail.com", "STUDENT");

        // Non-admin cannot change roles
        var forbiddenRes = await userClient.PatchAsJsonAsync($"/api/v1/admin/users/{userId}/role", new { role = "TEACHER" });
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenRes.StatusCode);

        // Admin cannot change own role or escalate anyone to ADMIN
        var selfChange = await adminClient.PatchAsJsonAsync($"/api/v1/admin/users/{adminId}/role", new { role = "STUDENT" });
        Assert.Equal(HttpStatusCode.BadRequest, selfChange.StatusCode);
        var toAdmin = await adminClient.PatchAsJsonAsync($"/api/v1/admin/users/{userId}/role", new { role = "ADMIN" });
        Assert.Equal(HttpStatusCode.BadRequest, toAdmin.StatusCode);

        // Switch STUDENT -> TEACHER
        var promoteRes = await adminClient.PatchAsJsonAsync($"/api/v1/admin/users/{userId}/role", new { role = "TEACHER" });
        Assert.Equal(HttpStatusCode.OK, promoteRes.StatusCode);
        var promoted = await promoteRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("TEACHER", promoted.GetProperty("sysRole").GetString());

        // Old STUDENT JWT & refresh token are invalidated immediately
        var staleJwtRes = await userClient.GetAsync("/api/v1/users/me");
        Assert.Equal(HttpStatusCode.Unauthorized, staleJwtRes.StatusCode);

        if (!string.IsNullOrEmpty(refreshCookie))
        {
            var rawRefresh = refreshCookie.Split(';', 2)[0]["refresh_token=".Length..];
            var refreshReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/auth/refresh");
            refreshReq.Headers.Add("X-Refresh-Token", rawRefresh);
            var staleRefresh = await factory.CreateClient().SendAsync(refreshReq);
            Assert.Equal(HttpStatusCode.Unauthorized, staleRefresh.StatusCode);
        }

        // Re-login gets TEACHER JWT and can create class
        var (reAuthedTeacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"switch_{tag}@gmail.com");
        var createClassRes = await reAuthedTeacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Lớp sau chuyển role {tag}"
        });
        Assert.Equal(HttpStatusCode.Created, createClassRes.StatusCode);

        // Audit log records USER_ROLE_CHANGED
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
        Assert.True(await db.AuditLogs.AnyAsync(a => a.ActorUserId == adminId && a.Action == "USER_ROLE_CHANGED" && a.TargetId == userId.ToString()));
    }
}
