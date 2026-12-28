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

    [Fact]
    public async Task UploadAvatar_And_GetAvatar_EnforcesFormatSizeMagicBytes_AndWorksForStudent()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (client, _, _, _) = await factory.CreateAuthenticatedClientAsync($"stu_avatar_{tag}@gmail.com", "STUDENT");

        // 1. Valid PNG upload
        byte[] validPng = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D];
        using (var form = new MultipartFormDataContent())
        {
            var fileContent = new ByteArrayContent(validPng);
            fileContent.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            form.Add(fileContent, "file", "avatar.png");

            var upRes = await client.PostAsync("/api/v1/users/me/avatar", form);
            Assert.Equal(HttpStatusCode.OK, upRes.StatusCode);
            var upJson = await upRes.Content.ReadFromJsonAsync<JsonElement>();
            var avatarUrl = upJson.GetProperty("avatarUrl").GetString()!;
            Assert.StartsWith("/api/v1/users/avatars/", avatarUrl, StringComparison.Ordinal);

            // 2. Persisted on GET /users/me
            var meRes = await client.GetAsync("/api/v1/users/me");
            meRes.EnsureSuccessStatusCode();
            var meJson = await meRes.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(avatarUrl, meJson.GetProperty("avatarUrl").GetString());

            // 3. Direct image read works without auth header (for <img src>)
            var anonClient = factory.CreateClient();
            var imgRes = await anonClient.GetAsync(avatarUrl);
            Assert.Equal(HttpStatusCode.OK, imgRes.StatusCode);
            Assert.Equal("image/png", imgRes.Content.Headers.ContentType?.MediaType);
            Assert.Equal(validPng, await imgRes.Content.ReadAsByteArrayAsync());

            // 4. Rejects .txt extension
            using var txtForm = new MultipartFormDataContent();
            var txtContent = new ByteArrayContent("plain text"u8.ToArray());
            txtContent.Headers.ContentType = new MediaTypeHeaderValue("text/plain");
            txtForm.Add(txtContent, "file", "notes.txt");
            var txtRes = await client.PostAsync("/api/v1/users/me/avatar", txtForm);
            Assert.Equal(HttpStatusCode.BadRequest, txtRes.StatusCode);

            // 5. Rejects disguised .png with invalid magic bytes
            using var fakeForm = new MultipartFormDataContent();
            var fakeContent = new ByteArrayContent("not a real png file"u8.ToArray());
            fakeContent.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            fakeForm.Add(fakeContent, "file", "fake.png");
            var fakeRes = await client.PostAsync("/api/v1/users/me/avatar", fakeForm);
            Assert.Equal(HttpStatusCode.BadRequest, fakeRes.StatusCode);

            // 6. Rejects oversized file (> 5 MB)
            using var bigForm = new MultipartFormDataContent();
            var bigBytes = new byte[(5 * 1024 * 1024) + 128];
            Array.Copy(validPng, bigBytes, validPng.Length);
            var bigContent = new ByteArrayContent(bigBytes);
            bigContent.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            bigForm.Add(bigContent, "file", "huge.png");
            var bigRes = await client.PostAsync("/api/v1/users/me/avatar", bigForm);
            Assert.Equal(HttpStatusCode.BadRequest, bigRes.StatusCode);

            // 7. Rejects path traversal on avatar read
            var travRes = await anonClient.GetAsync("/api/v1/users/avatars/..%2Fsecret.png");
            Assert.True(travRes.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.NotFound);

            // 8. Clear avatar via PATCH /users/me removes old internal avatar file
            var clearRes = await client.PatchAsJsonAsync("/api/v1/users/me", new
            {
                fullName = "Trần Minh Học",
                avatarUrl = (string?)null
            });
            Assert.Equal(HttpStatusCode.OK, clearRes.StatusCode);
            var cleared = await clearRes.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(JsonValueKind.Null, cleared.GetProperty("avatarUrl").ValueKind);

            var deletedImgRes = await anonClient.GetAsync(avatarUrl);
            Assert.Equal(HttpStatusCode.NotFound, deletedImgRes.StatusCode);
        }
    }
}
