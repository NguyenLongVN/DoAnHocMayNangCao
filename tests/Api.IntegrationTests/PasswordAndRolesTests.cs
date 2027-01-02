using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Modules.Classroom.Infrastructure.Configurations;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class PasswordAndRolesTests(TestWebAppFactory factory)
{
    private const string Password = "Valid-pass-01";

    private static async Task<JsonElement> Check(HttpResponseMessage response, HttpStatusCode expected, string? code = null)
    {
        Assert.Equal(expected, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        if (code != null) Assert.Equal(code, body.GetProperty("errorCode").GetString());
        return body;
    }

    private async Task<(HttpClient Client, Guid Id, string Email)> Register(string role)
    {
        var client = factory.CreateClient();
        var email = $"{Guid.NewGuid():N}@school.edu.vn";
        var res = await client.PostAsJsonAsync("/api/v1/auth/register", new
        {
            email = $" {email.ToUpperInvariant()} ", password = Password, fullName = "Test User", role
        });
        var json = await Check(res, HttpStatusCode.Created);
        var cookie = res.Headers.GetValues("Set-Cookie").Single().ToLowerInvariant();
        Assert.Contains("httponly", cookie);
        Assert.Contains("secure", cookie);
        Assert.Contains("samesite=strict", cookie);
        var user = json.GetProperty("user");
        Assert.Equal(role, user.GetProperty("sysRole").GetString());
        Assert.Equal(email, user.GetProperty("email").GetString());
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", json.GetProperty("accessToken").GetString());
        return (client, user.GetProperty("id").GetGuid(), email);
    }

    [Fact]
    public async Task PasswordAccounts_RejectDuplicatesInvalidCredentialsAndLockedUsers()
    {
        var client = factory.CreateClient();
        var (_, id, email) = await Register("STUDENT");
        Task<HttpResponseMessage> Login(string address, string password) =>
            client.PostAsJsonAsync("/api/v1/auth/login", new { email = address, password });
        Task<HttpResponseMessage> SignUp(string address, string role) =>
            client.PostAsJsonAsync("/api/v1/auth/register", new { email = address, password = "Different123", role, fullName = "Other User" });
        await Check(await SignUp("bad@example.org", "ADMIN"), HttpStatusCode.BadRequest);
        await Check(await SignUp(email.ToUpperInvariant(), "TEACHER"), HttpStatusCode.Conflict, "EMAIL_ALREADY_EXISTS");
        await Check(await Login(email, "Different123"), HttpStatusCode.Unauthorized, "INVALID_CREDENTIALS");
        await Check(await Login("missing@example.org", Password), HttpStatusCode.Unauthorized, "INVALID_CREDENTIALS");
        var logged = await Check(await Login(email, Password), HttpStatusCode.OK);
        Assert.Equal("STUDENT", logged.GetProperty("user").GetProperty("sysRole").GetString());
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"adm{Guid.NewGuid():N}@gmail.com", "ADMIN");
        (await admin.PatchAsJsonAsync($"/api/v1/admin/users/{id}/status", new { status = "LOCKED" })).EnsureSuccessStatusCode();
        await Check(await Login(email, Password), HttpStatusCode.Forbidden, "ACCOUNT_LOCKED");
    }

    [Fact]
    public async Task GoogleRoleIsStable_RegistrationCannotAttachAPassword()
    {
        var client = factory.CreateClient();
        var code = $"oauth{Guid.NewGuid():N}";
        foreach (var role in new[] { "TEACHER", "STUDENT" })
        {
            var start = await Check(await client.PostAsJsonAsync("/api/v1/auth/google/start", new { codeChallenge = "challenge" }), HttpStatusCode.OK);
            var response = await Check(await client.PostAsJsonAsync("/api/v1/auth/google/callback", new
            {
                code, role, state = start.GetProperty("state").GetString(), codeVerifier = "verifier", redirectUri = "http://localhost"
            }), HttpStatusCode.OK);
            Assert.Equal("TEACHER", response.GetProperty("user").GetProperty("sysRole").GetString());
        }
        var email = $"{code}@gmail.com";
        await Check(await client.PostAsJsonAsync("/api/v1/auth/register", new
            { email, fullName = "New User", role = "STUDENT", password = Password }), HttpStatusCode.Conflict, "EMAIL_ALREADY_EXISTS");
        await Check(await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = Password }),
            HttpStatusCode.Unauthorized, "INVALID_CREDENTIALS");
    }

    [Fact]
    public async Task AdminFiltersAndSubjectCreation_WorkWithNewRoles()
    {
        var tag = Guid.NewGuid().ToString("N");
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"admin{tag}@gmail.com", "ADMIN");
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"teach{tag}@gmail.com", "TEACHER");
        var users = await Check(await admin.GetAsync($"/api/v1/admin/users?page=1&pageSize=10&search={tag}&role=TEACHER&status=ACTIVE"), HttpStatusCode.OK);
        Assert.Equal(1, users.GetProperty("total").GetInt32());
        var subject = new { name = "Vật lý", code = tag };
        Assert.Equal(HttpStatusCode.Forbidden, (await teacher.PostAsJsonAsync("/api/v1/admin/subjects", subject)).StatusCode);
        await Check(await admin.PostAsJsonAsync("/api/v1/admin/subjects", subject), HttpStatusCode.Created);
        await Check(await admin.PostAsJsonAsync("/api/v1/admin/subjects", subject), HttpStatusCode.Conflict, "SUBJECT_ALREADY_EXISTS");
        var config = await Check(await admin.GetAsync("/api/v1/admin/ai-config"), HttpStatusCode.OK);
        Assert.Equal("gemini-2.5-flash", config.GetProperty("model").GetString());
        Assert.Equal(0.5, config.GetProperty("mastery_gap_threshold").GetDouble());
        Assert.Equal(0.8, config.GetProperty("mastery_strong_threshold").GetDouble());
        Assert.False(config.GetProperty("ai_auto_approve").GetBoolean());
    }

    [Fact]
    public async Task RoleMatrix_ApprovalAndDirectJoin()
    {
        var (teacher, _, _) = await Register("TEACHER");
        var (student, _, _) = await Register("STUDENT");
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"admin{Guid.NewGuid():N}@gmail.com", "ADMIN");
        var (next, _, _, _) = await factory.CreateAuthenticatedClientAsync($"next{Guid.NewGuid():N}@gmail.com");
        var subjectId = SubjectConfiguration.MathSubjectId;
        var payload = new { subjectId, name = "Math", requireApproval = true };
        var admCls = await Check(await admin.PostAsJsonAsync("/api/v1/classes", payload), HttpStatusCode.Created);
        var admClsId = admCls.GetProperty("id").GetGuid();
        await Check(await student.PostAsJsonAsync("/api/v1/classes", payload), HttpStatusCode.Forbidden, "FORBIDDEN");
        var cls = await Check(await teacher.PostAsJsonAsync("/api/v1/classes", payload), HttpStatusCode.Created);
        var id = cls.GetProperty("id").GetGuid();
        Assert.Equal(HttpStatusCode.OK, (await teacher.GetAsync($"/api/v1/questions?classId={id}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/questions?classId={admClsId}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/v1/questions?classId={id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await student.GetAsync($"/api/v1/questions?classId={id}")).StatusCode);
        var join = new { joinCode = cls.GetProperty("joinCode").GetString() };
        foreach (var client in new[] { teacher, admin })
            await Check(await client.PostAsJsonAsync("/api/v1/classes/join", join), HttpStatusCode.Forbidden, "FORBIDDEN");
        var pending = await Check(await student.PostAsJsonAsync("/api/v1/classes/join", join), HttpStatusCode.OK);
        Assert.Equal("PENDING", pending.GetProperty("status").GetString());
        var patch = new { requireApproval = false, rowVersion = cls.GetProperty("rowVersion").GetInt32() };
        await Check(await teacher.PatchAsJsonAsync($"/api/v1/classes/{id}", patch), HttpStatusCode.OK);
        await Check(await teacher.PatchAsJsonAsync($"/api/v1/classes/{id}", patch), HttpStatusCode.Conflict);
        var active = await Check(await next.PostAsJsonAsync("/api/v1/classes/join", join), HttpStatusCode.OK);
        Assert.Equal("ACTIVE", active.GetProperty("status").GetString());
    }
}
