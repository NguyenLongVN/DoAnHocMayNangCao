using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Auth.Infrastructure;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class ChangePasswordAndProfileTests(TestWebAppFactory factory)
{
    [Fact]
    public async Task UsersMe_And_ChangePassword_EnforceValidationAndWorkEndToEnd()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var email = $"pw_{tag}@school.edu.vn";
        const string oldPass = "OldPass-1234";
        const string newPass = "NewPass-5678";

        var client = factory.CreateClient();
        var regRes = await client.PostAsJsonAsync("/api/v1/auth/register", new
        {
            email,
            password = oldPass,
            fullName = "Nguyễn Văn Test",
            role = "TEACHER"
        });
        Assert.Equal(HttpStatusCode.Created, regRes.StatusCode);
        var regJson = await regRes.Content.ReadFromJsonAsync<JsonElement>();
        var userId = regJson.GetProperty("user").GetProperty("id").GetGuid();
        var token = regJson.GetProperty("accessToken").GetString()!;
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

        // 1. GET /api/v1/users/me returns hasPassword, hasGoogleLink, hasGoogleLogin, lastLoginAt, createdAt
        var meRes = await client.GetAsync("/api/v1/users/me");
        meRes.EnsureSuccessStatusCode();
        var me = await meRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(me.GetProperty("hasPassword").GetBoolean());
        Assert.False(me.GetProperty("hasGoogleLink").GetBoolean());
        Assert.False(me.GetProperty("hasGoogleLogin").GetBoolean());
        Assert.NotEqual(JsonValueKind.Null, me.GetProperty("lastLoginAt").ValueKind);
        Assert.NotEqual(JsonValueKind.Null, me.GetProperty("createdAt").ValueKind);

        // 2. Wrong current password -> 400 INVALID_CURRENT_PASSWORD
        var badCurRes = await client.PostAsJsonAsync("/api/v1/auth/change-password", new
        {
            currentPassword = "WrongPassword1",
            newPassword = newPass
        });
        Assert.Equal(HttpStatusCode.BadRequest, badCurRes.StatusCode);
        var badCurBody = await badCurRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("INVALID_CURRENT_PASSWORD", badCurBody.GetProperty("errorCode").GetString());
        Assert.Equal("Mật khẩu hiện tại không đúng.", badCurBody.GetProperty("message").GetString());

        // 3. Too short -> 400 PASSWORD_TOO_SHORT
        var shortRes = await client.PostAsJsonAsync("/api/v1/auth/change-password", new
        {
            currentPassword = oldPass,
            newPassword = "123"
        });
        Assert.Equal(HttpStatusCode.BadRequest, shortRes.StatusCode);
        Assert.Equal("PASSWORD_TOO_SHORT", (await shortRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());

        // 4. Same password -> 400 PASSWORD_UNCHANGED
        var sameRes = await client.PostAsJsonAsync("/api/v1/auth/change-password", new
        {
            currentPassword = oldPass,
            newPassword = oldPass
        });
        Assert.Equal(HttpStatusCode.BadRequest, sameRes.StatusCode);
        Assert.Equal("PASSWORD_UNCHANGED", (await sameRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());

        // 5. Valid password change -> 200 OK, old password fails, new password succeeds, audit log written
        var okRes = await client.PostAsJsonAsync("/api/v1/auth/change-password", new
        {
            currentPassword = oldPass,
            newPassword = newPass
        });
        Assert.Equal(HttpStatusCode.OK, okRes.StatusCode);

        var oldLoginRes = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = oldPass });
        Assert.Equal(HttpStatusCode.Unauthorized, oldLoginRes.StatusCode);

        var newLoginRes = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = newPass });
        Assert.Equal(HttpStatusCode.OK, newLoginRes.StatusCode);

        using (var scope = factory.Services.CreateScope())
        {
            var authDb = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
            var hasAudit = await authDb.AuditLogs.AnyAsync(
                a => a.ActorUserId == userId && a.Action == "PASSWORD_CHANGED");
            Assert.True(hasAudit);
        }

        // 6. Google-only user -> 400 PASSWORD_LOGIN_NOT_ENABLED
        var oauthCode = $"gonly_{tag}";
        var startRes = await client.PostAsJsonAsync("/api/v1/auth/google/start", new { codeChallenge = "c1" });
        startRes.EnsureSuccessStatusCode();
        var state = (await startRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("state").GetString()!;

        var cbRes = await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
        {
            code = oauthCode,
            state,
            codeVerifier = "v1",
            redirectUri = "http://localhost",
            role = "STUDENT"
        });
        cbRes.EnsureSuccessStatusCode();
        var gToken = (await cbRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("accessToken").GetString()!;

        var gClient = factory.CreateClient();
        gClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", gToken);

        var gMeRes = await gClient.GetAsync("/api/v1/users/me");
        gMeRes.EnsureSuccessStatusCode();
        var gMe = await gMeRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(gMe.GetProperty("hasPassword").GetBoolean());
        Assert.True(gMe.GetProperty("hasGoogleLink").GetBoolean());

        var gChangeRes = await gClient.PostAsJsonAsync("/api/v1/auth/change-password", new
        {
            currentPassword = "anything",
            newPassword = "NewPassword123"
        });
        Assert.Equal(HttpStatusCode.BadRequest, gChangeRes.StatusCode);
        Assert.Equal("PASSWORD_LOGIN_NOT_ENABLED", (await gChangeRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());
    }
}
