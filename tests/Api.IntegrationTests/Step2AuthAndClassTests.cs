using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.IdentityModel.Tokens;
using Modules.Classroom.Infrastructure.Configurations;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class Step2AuthAndClassTests(TestWebAppFactory factory)
{
    [Fact]
    public async Task ConcurrentCreateClass_AtLimit4_AllowsOnlyOneSuccessAndRejectsSecondWith409()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacherClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"teacher_{tag}@gmail.com", "TEACHER");

        // Create 4 active classes first
        for (var i = 1; i <= 4; i++)
        {
            var r = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
            {
                subjectId = SubjectConfiguration.MathSubjectId,
                name = $"Class {tag}-{i}"
            });
            Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        }

        // Fire 2 concurrent requests to create the 5th & 6th classes
        var task1 = teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Class {tag}-5A"
        });
        var task2 = teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Class {tag}-5B"
        });

        var responses = await Task.WhenAll(task1, task2);
        var statuses = responses.Select(r => r.StatusCode).OrderBy(s => (int)s).ToArray();

        Assert.Equal([HttpStatusCode.Created, HttpStatusCode.Conflict], statuses);

        var conflictResp = responses.First(r => r.StatusCode == HttpStatusCode.Conflict);
        var errJson = await conflictResp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("MAX_ACTIVE_CLASSES_REACHED", errJson.GetProperty("errorCode").GetString());
    }

    [Fact]
    public async Task CrossClassAccess_ByNonMember_Returns403Forbidden()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacherClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"owner_{tag}@gmail.com", "TEACHER");
        var (outsiderClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"outsider_{tag}@gmail.com");

        var createRes = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Isolated Class {tag}"
        });
        createRes.EnsureSuccessStatusCode();
        var cls = await createRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = cls.GetProperty("id").GetGuid();

        var getRes = await outsiderClient.GetAsync($"/api/v1/classes/{classId}");
        Assert.Equal(HttpStatusCode.Forbidden, getRes.StatusCode);
    }

    [Fact]
    public async Task RefreshTokenReuse_DetectsReuseAndRevokesEntireFamily()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });

        // Google PKCE flow
        var verifier = "verifier_" + Guid.NewGuid().ToString("N") + "_secret_padding";
        var challenge = Base64UrlEncoder.Encode(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));

        var startRes = await client.PostAsJsonAsync("/api/v1/auth/google/start", new { codeChallenge = challenge });
        startRes.EnsureSuccessStatusCode();
        var startJson = await startRes.Content.ReadFromJsonAsync<JsonElement>();
        var state = startJson.GetProperty("state").GetString()!;

        var cbRes = await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
        {
            code = $"pkce_{tag}",
            state,
            codeVerifier = verifier,
            redirectUri = "http://localhost:5173/auth/google/callback"
        });
        cbRes.EnsureSuccessStatusCode();
        var cbJson = await cbRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("ROLE_SELECTION_REQUIRED", cbJson.GetProperty("status").GetString());
        var regToken = cbJson.GetProperty("registrationToken").GetString()!;

        var completeRes = await client.PostAsJsonAsync("/api/v1/auth/google/complete", new
        {
            registrationToken = regToken,
            role = "STUDENT"
        });
        completeRes.EnsureSuccessStatusCode();

        var token1 = ExtractRefreshTokenValue(completeRes);

        // Rotate #1 -> produces token2
        var refreshReq1 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/auth/refresh");
        refreshReq1.Headers.Add("X-Refresh-Token", token1);
        var refreshRes1 = await client.SendAsync(refreshReq1);
        refreshRes1.EnsureSuccessStatusCode();
        var token2 = ExtractRefreshTokenValue(refreshRes1);

        // Replay stale token1 -> MUST return 401 TOKEN_REUSE_DETECTED
        var reuseReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/auth/refresh");
        reuseReq.Headers.Add("X-Refresh-Token", token1);
        var reuseRes = await client.SendAsync(reuseReq);
        Assert.Equal(HttpStatusCode.Unauthorized, reuseRes.StatusCode);
        var reuseBody = await reuseRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("TOKEN_REUSE_DETECTED", reuseBody.GetProperty("errorCode").GetString());

        // Subsequent attempt with token2 MUST ALSO fail because family was revoked
        var postRevokeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/auth/refresh");
        postRevokeReq.Headers.Add("X-Refresh-Token", token2);
        var postRevokeRes = await client.SendAsync(postRevokeReq);
        Assert.Equal(HttpStatusCode.Unauthorized, postRevokeRes.StatusCode);
    }

    [Fact]
    public async Task OwnerCannotJoinAsStudent_And_AdminLockRevokesUser()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacherClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"t_{tag}@gmail.com", "TEACHER");
        var (adminClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"admin_{tag}@gmail.com", "ADMIN");
        var (studentClient, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"s_{tag}@gmail.com");

        var createRes = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Join Test {tag}"
        });
        var cls = await createRes.Content.ReadFromJsonAsync<JsonElement>();
        var joinCode = cls.GetProperty("joinCode").GetString()!;

        // Owner trying to join own class -> 403 FORBIDDEN
        var ownerJoin = await teacherClient.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });
        Assert.Equal(HttpStatusCode.Forbidden, ownerJoin.StatusCode);
        var err = await ownerJoin.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("FORBIDDEN", err.GetProperty("errorCode").GetString());

        // Admin lock student -> subsequent dev-login rejected with 403 ACCOUNT_LOCKED
        var lockRes = await adminClient.PatchAsJsonAsync($"/api/v1/admin/users/{studentId}/status", new { status = "LOCKED" });
        lockRes.EnsureSuccessStatusCode();

        var lockedLogin = await studentClient.PostAsJsonAsync("/api/v1/auth/dev-login", new { email = $"s_{tag}@gmail.com" });
        Assert.Equal(HttpStatusCode.Forbidden, lockedLogin.StatusCode);
    }

    private static string ExtractRefreshTokenValue(HttpResponseMessage response)
    {
        var cookie = response.Headers.GetValues("Set-Cookie")
            .First(c => c.StartsWith("refresh_token=", StringComparison.Ordinal));
        var start = "refresh_token=".Length;
        var end = cookie.IndexOf(';', start);
        return end > start ? cookie[start..end] : cookie[start..];
    }
}
