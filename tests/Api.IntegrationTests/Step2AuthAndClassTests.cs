using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Modules.Classroom.Infrastructure;
using Modules.Classroom.Infrastructure.Configurations;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class Step2AuthAndClassTests(TestWebAppFactory factory)
{
    [Fact]
    public async Task ConcurrentCreateClass_AtLimit19_AllowsOnlyOneSuccessAndRejects21stWith409()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacherClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"teacher_{tag}@gmail.com", "TEACHER");

        // Create 19 active classes first
        for (var i = 1; i <= 19; i++)
        {
            var r = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
            {
                subjectId = SubjectConfiguration.MathSubjectId,
                name = $"Class {tag}-{i}"
            });
            Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        }

        // Fire 2 concurrent requests to create the 20th & 21st classes
        var task1 = teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Class {tag}-20A"
        });
        var task2 = teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Class {tag}-20B"
        });

        var responses = await Task.WhenAll(task1, task2);
        var statuses = responses.Select(r => r.StatusCode).OrderBy(s => (int)s).ToArray();

        Assert.Equal([HttpStatusCode.Created, HttpStatusCode.Conflict], statuses);

        var conflictResp = responses.First(r => r.StatusCode == HttpStatusCode.Conflict);
        var errJson = await conflictResp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("MAX_ACTIVE_CLASSES_REACHED", errJson.GetProperty("errorCode").GetString());
        Assert.Contains("20 lớp đang hoạt động", errJson.GetProperty("message").GetString());
    }

    [Fact]
    public async Task ArchivedClasses_DoNotCountTowardLimit20_AndRestoreAtLimit20IsBlocked()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacherClient, teacherId, _, _) = await factory.CreateAuthenticatedClientAsync($"limit_{tag}@gmail.com", "TEACHER");

        // Create 19 active classes
        for (var i = 1; i <= 19; i++)
        {
            var r = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
            {
                subjectId = SubjectConfiguration.MathSubjectId,
                name = $"Active {tag}-{i}"
            });
            Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        }

        // Create 2 classes and archive them (19 ACTIVE + 2 ARCHIVED)
        var archivedIds = new List<Guid>();
        for (var i = 1; i <= 2; i++)
        {
            var createdRes = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
            {
                subjectId = SubjectConfiguration.MathSubjectId,
                name = $"Archive {tag}-{i}"
            });
            Assert.Equal(HttpStatusCode.Created, createdRes.StatusCode);
            var created = await createdRes.Content.ReadFromJsonAsync<JsonElement>();
            var id = created.GetProperty("id").GetGuid();
            var rowVersion = created.GetProperty("rowVersion").GetInt32();

            var archRes = await teacherClient.PatchAsJsonAsync($"/api/v1/classes/{id}", new
            {
                status = "ARCHIVED",
                rowVersion
            });
            Assert.Equal(HttpStatusCode.OK, archRes.StatusCode);
            archivedIds.Add(id);
        }

        // 19 ACTIVE + 2 ARCHIVED -> creating the 20th ACTIVE class MUST succeed
        var twentieth = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Active {tag}-20"
        });
        Assert.Equal(HttpStatusCode.Created, twentieth.StatusCode);

        // Verify GET /api/v1/classes exposes maxActiveClasses = 20
        var listJson = await teacherClient.GetFromJsonAsync<JsonElement>("/api/v1/classes");
        Assert.Equal(20, listJson[0].GetProperty("maxActiveClasses").GetInt32());

        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"limit_admin_{tag}@gmail.com", "ADMIN");
        var delegated = await admin.PostAsJsonAsync("/api/v1/classes", new
        {
            teacherId, subjectId = SubjectConfiguration.MathSubjectId, name = $"Over limit {tag}"
        });
        Assert.Equal(HttpStatusCode.Conflict, delegated.StatusCode);
        var archived = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/classes/{archivedIds[0]}");
        var bypass = await admin.PatchAsJsonAsync($"/api/v1/classes/{archivedIds[0]}", new
        {
            status = "ACTIVE", rowVersion = archived.GetProperty("rowVersion").GetInt32()
        });
        Assert.Equal(HttpStatusCode.Conflict, bypass.StatusCode);

        // Now at 20 ACTIVE + 2 ARCHIVED -> restoring an ARCHIVED class MUST be blocked
        var restoreRes = await teacherClient.PostAsync($"/api/v1/classes/{archivedIds[0]}/restore", null);
        Assert.Equal(HttpStatusCode.Conflict, restoreRes.StatusCode);
        var restoreErr = await restoreRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("MAX_ACTIVE_CLASSES_REACHED", restoreErr.GetProperty("errorCode").GetString());
        Assert.Equal(
            "Bạn đã đạt giới hạn 20 lớp đang hoạt động. Hãy lưu trữ bớt một lớp trước khi khôi phục.",
            restoreErr.GetProperty("message").GetString());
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

    [Fact]
    public async Task RotateJoinCode_AlwaysGeneratesUniqueRandomCode_RejectsStudentAndArchivedClass()
    {
        var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var (teacherClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"rot_t_{tag}@gmail.com", "TEACHER");
        var (studentClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"rot_s_{tag}@gmail.com");

        var resA = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Tin 11A1 {tag}"
        });
        resA.EnsureSuccessStatusCode();
        var clsA = await resA.Content.ReadFromJsonAsync<JsonElement>();
        var classAId = clsA.GetProperty("id").GetGuid();
        var initialCodeA = clsA.GetProperty("joinCode").GetString()!;

        var resB = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Tin 11A2 {tag}"
        });
        resB.EnsureSuccessStatusCode();
        var clsB = await resB.Content.ReadFromJsonAsync<JsonElement>();
        var codeB = clsB.GetProperty("joinCode").GetString()!;

        Assert.Matches("^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$", initialCodeA);
        Assert.NotEqual(initialCodeA, codeB);

        // 1. Student cannot rotate join code -> 403 Forbidden
        var studentRotate = await studentClient.PostAsync($"/api/v1/classes/{classAId}/join-code/rotate", null);
        Assert.Equal(HttpStatusCode.Forbidden, studentRotate.StatusCode);

        // 2. Empty body generates a new unique random code
        var rotate1 = await teacherClient.PostAsync($"/api/v1/classes/{classAId}/join-code/rotate", null);
        rotate1.EnsureSuccessStatusCode();
        var rotate1Json = await rotate1.Content.ReadFromJsonAsync<JsonElement>();
        var code2 = rotate1Json.GetProperty("joinCode").GetString()!;
        Assert.Matches("^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$", code2);
        Assert.NotEqual(initialCodeA, code2);
        Assert.NotEqual(codeB, code2);

        // 3. Passing any custom payload is ignored; server still generates an independent unique random code
        var rotate2 = await teacherClient.PostAsJsonAsync($"/api/v1/classes/{classAId}/join-code/rotate", new { newCode = "CUSTOM99" });
        rotate2.EnsureSuccessStatusCode();
        var rotate2Json = await rotate2.Content.ReadFromJsonAsync<JsonElement>();
        var code3 = rotate2Json.GetProperty("joinCode").GetString()!;
        Assert.Matches("^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$", code3);
        Assert.NotEqual("CUSTOM99", code3);
        Assert.NotEqual(code2, code3);
        Assert.NotEqual(codeB, code3);

        // 4. Old code is invalidated; student joins successfully with latest generated code
        var oldJoin = await studentClient.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = code2 });
        Assert.Equal(HttpStatusCode.BadRequest, oldJoin.StatusCode);

        var newJoin = await studentClient.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = code3 });
        newJoin.EnsureSuccessStatusCode();

        // 5. Archived class blocks rotation
        var latestClass = await teacherClient.GetFromJsonAsync<JsonElement>($"/api/v1/classes/{classAId}");
        var archiveRes = await teacherClient.PatchAsJsonAsync($"/api/v1/classes/{classAId}", new
        {
            status = "ARCHIVED",
            rowVersion = latestClass.GetProperty("rowVersion").GetInt32()
        });
        archiveRes.EnsureSuccessStatusCode();

        var archivedRotate = await teacherClient.PostAsync($"/api/v1/classes/{classAId}/join-code/rotate", null);
        Assert.Equal(HttpStatusCode.Conflict, archivedRotate.StatusCode);
        Assert.Equal("CLASS_ARCHIVED", (await archivedRotate.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());
    }

    [Fact]
    public async Task JoinCode_OnlyExpiresWhenClassIsArchived_AndReactivatesOnRestore()
    {
        var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var (teacherClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"life_t_{tag}@gmail.com", "TEACHER");
        var (student1Client, _, _, _) = await factory.CreateAuthenticatedClientAsync($"life_s1_{tag}@gmail.com");
        var (student2Client, _, _, _) = await factory.CreateAuthenticatedClientAsync($"life_s2_{tag}@gmail.com");

        // 1. Newly created class sets joinCodeExpiresAt = null
        var createRes = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = $"Lifecycle {tag}"
        });
        createRes.EnsureSuccessStatusCode();
        var cls = await createRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = cls.GetProperty("id").GetGuid();
        var joinCode = cls.GetProperty("joinCode").GetString()!;
        Assert.True(
            !cls.TryGetProperty("joinCodeExpiresAt", out var expProp) || expProp.ValueKind == JsonValueKind.Null,
            "New class should not set an automatic clock expiration on join code.");

        // 2. Legacy row with past join_code_expires_at still allows join while ACTIVE
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ClassroomDbContext>();
            var entity = await db.Classes.SingleAsync(c => c.Id == classId);
            entity.JoinCodeExpiresAt = DateTimeOffset.UtcNow.AddDays(-90);
            await db.SaveChangesAsync();
        }

        var joinWithPastTimestamp = await student1Client.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });
        joinWithPastTimestamp.EnsureSuccessStatusCode();

        // 3. Rotate generates a new server code and clears joinCodeExpiresAt back to null
        var rotateRes = await teacherClient.PostAsync($"/api/v1/classes/{classId}/join-code/rotate", null);
        rotateRes.EnsureSuccessStatusCode();
        var rotatedJson = await rotateRes.Content.ReadFromJsonAsync<JsonElement>();
        var rotatedCode = rotatedJson.GetProperty("joinCode").GetString()!;
        Assert.NotEqual(joinCode, rotatedCode);
        Assert.Equal(JsonValueKind.Null, rotatedJson.GetProperty("joinCodeExpiresAt").ValueKind);

        // 4. Archiving class invalidates the code for new joins with 400 + clear Vietnamese message
        var currentCls = await teacherClient.GetFromJsonAsync<JsonElement>($"/api/v1/classes/{classId}");
        var archiveRes = await teacherClient.PatchAsJsonAsync($"/api/v1/classes/{classId}", new
        {
            status = "ARCHIVED",
            rowVersion = currentCls.GetProperty("rowVersion").GetInt32()
        });
        archiveRes.EnsureSuccessStatusCode();

        var joinWhileArchived = await student2Client.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = rotatedCode });
        Assert.Equal(HttpStatusCode.BadRequest, joinWhileArchived.StatusCode);
        var archivedErr = await joinWhileArchived.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("CLASS_ARCHIVED", archivedErr.GetProperty("errorCode").GetString());
        Assert.Equal("Mã lớp đã hết hạn vì lớp học đang ở trạng thái lưu trữ.", archivedErr.GetProperty("message").GetString());

        // 5. Restoring class reactivates the same join code immediately
        var restoreRes = await teacherClient.PostAsync($"/api/v1/classes/{classId}/restore", null);
        restoreRes.EnsureSuccessStatusCode();

        var joinAfterRestore = await student2Client.PostAsJsonAsync("/api/v1/classes/join", new { joinCode = rotatedCode });
        joinAfterRestore.EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task CreateClass_WithCustomSubjectName_CreatesSubjectOnce_DeduplicatesCaseAndWhitespace_AndRejectsEmpty()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacherClient, _, _, _) = await factory.CreateAuthenticatedClientAsync($"subj_{tag}@gmail.com", "TEACHER");
        var customSubjectName = $"Vật lý {tag}";

        // 1. Empty subjectName (and no subjectId) -> 400 Vietnamese error
        var emptyRes = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectName = "   ",
            name = $"Lớp trống môn {tag}"
        });
        Assert.Equal(HttpStatusCode.BadRequest, emptyRes.StatusCode);
        var emptyErr = await emptyRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Vui lòng nhập tên môn học.", emptyErr.GetProperty("message").GetString());

        // 2. Custom subjectName creates a new Subject and binds the class to it
        var create1 = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectName = customSubjectName,
            name = $"12A1 - {tag}"
        });
        Assert.Equal(HttpStatusCode.Created, create1.StatusCode);
        var cls1 = await create1.Content.ReadFromJsonAsync<JsonElement>();
        var subjectId1 = cls1.GetProperty("subjectId").GetGuid();
        Assert.NotEqual(Guid.Empty, subjectId1);

        // 3. Second class with different casing and extra spaces reuses the SAME Subject.Id
        var create2 = await teacherClient.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectName = $"  {customSubjectName.ToLowerInvariant().Replace(" ", "   ")}  ",
            name = $"12A2 - {tag}"
        });
        Assert.Equal(HttpStatusCode.Created, create2.StatusCode);
        var cls2 = await create2.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(subjectId1, cls2.GetProperty("subjectId").GetGuid());

        // 4. GET /api/v1/classes exposes subjectName accurately
        var myClasses = await teacherClient.GetFromJsonAsync<JsonElement>("/api/v1/classes");
        Assert.Contains(myClasses.EnumerateArray(), item =>
            item.GetProperty("subjectId").GetGuid() == subjectId1 &&
            item.GetProperty("subjectName").GetString() == customSubjectName);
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
