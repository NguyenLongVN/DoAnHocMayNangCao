using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Application;
using Modules.Classroom.Domain;
using Modules.Classroom.Infrastructure;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.Exam.Application;
using Modules.Exam.Infrastructure;

namespace Api.IntegrationTests;

public sealed partial class Step4ExamCoreTests
{
    [Fact]
    public async Task PendingMembership_CancelReapplyNotifyAndRestore()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"approve_t{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"approve_s{tag}@gmail.com");
        var (other, _, _, _) = await factory.CreateAuthenticatedClientAsync($"approve_o{tag}@gmail.com");
        const string list = "/api/v1/classes";
        var cls = await Json(await teacher.PostAsJsonAsync(list, new
        {
            name = "Approval " + tag, subjectId = SubjectConfiguration.MathSubjectId, requireApproval = true
        }));
        var id = cls.GetProperty("id").GetGuid();
        var url = $"{list}/{id}";
        async Task<Guid> Join()
        {
            var member = await Json(await student.PostAsJsonAsync(list + "/join", new { joinCode = cls.GetProperty("joinCode") }));
            return member.GetProperty("id").GetGuid();
        }
        async Task CheckNotice(HttpClient client, string type)
        {
            var notices = await Json(await client.GetAsync("/api/v1/notifications"));
            var notice = notices.EnumerateArray().First(n => n.GetProperty("type").GetString() == type);
            var payload = JsonSerializer.Deserialize<JsonElement>(notice.GetProperty("payload").GetString()!);
            Assert.Equal(id, payload.GetProperty("classId").GetGuid());
            if (type == "JOIN_REQUESTED") Assert.False(string.IsNullOrWhiteSpace(payload.GetProperty("studentName").GetString()));
        }
        await Join();
        var pending = (await Json(await student.GetAsync(list)))[0];
        Assert.Equal("PENDING", pending.GetProperty("membershipStatus").GetString());
        Assert.True(pending.GetProperty("requestedAt").TryGetDateTimeOffset(out _));
        Assert.Equal(HttpStatusCode.Forbidden, (await student.GetAsync(url)).StatusCode);
        await CheckNotice(teacher, "JOIN_REQUESTED");
        Assert.Equal(HttpStatusCode.NotFound, (await other.DeleteAsync(url + "/join-request")).StatusCode);
        (await student.DeleteAsync(url + "/join-request")).EnsureSuccessStatusCode();
        Assert.Empty((await Json(await student.GetAsync(list))).EnumerateArray());
        foreach (var action in new[] { "REJECT", "APPROVE" })
        {
            var member = await Join();
            await Json(await teacher.PatchAsJsonAsync($"{url}/members/{member}", new { action }));
            await CheckNotice(student, action == "REJECT" ? "MEMBER_REJECTED" : "MEMBER_APPROVED");
        }
        Assert.Equal("ACTIVE", (await Json(await student.GetAsync(list)))[0].GetProperty("membershipStatus").GetString());
        Assert.Equal(HttpStatusCode.NotFound, (await student.DeleteAsync(url + "/join-request")).StatusCode);
        await Json(await teacher.PatchAsJsonAsync(url, new { status = "ARCHIVED", rowVersion = 1 }));
        Assert.Equal(HttpStatusCode.Forbidden, (await student.PostAsync(url + "/restore", null)).StatusCode);
        var restored = await Json(await teacher.PostAsync(url + "/restore", null));
        Assert.Equal("ACTIVE", restored.GetProperty("status").GetString());
    }

    [Fact]
    public async Task StudentImages_PendingMaterialsAndRejectedSubmissions_AreHandledSeparately()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, teacherId, _, _) = await factory.CreateAuthenticatedClientAsync($"scan_t{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"scan_s{tag}@gmail.com");
        var (classId, _, _, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var url = $"/api/v1/classes/{classId}";
        async Task<HttpResponseMessage> Image(byte[] data)
        {
            using var form = new MultipartFormDataContent();
            var file = new ByteArrayContent(data);
            file.Headers.ContentType = new("image/png");
            form.Add(file, "file", "answer.png");
            return await student.PostAsync(url + "/submission-images", form);
        }
        Assert.Equal(HttpStatusCode.BadRequest, (await Image("not an image"u8.ToArray())).StatusCode);
        var png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX8AAAAASUVORK5CYII=");
        var image = await Json(await Image(png));
        var imageUrl = url + "/question-images?objectKey=" + Uri.EscapeDataString(image.GetProperty("objectKey").GetString()!);
        Assert.Equal(png, await teacher.GetByteArrayAsync(imageUrl));
        Assert.Equal(png, await student.GetByteArrayAsync(imageUrl));

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClassroomDbContext>();
        var mat = new Material { ClassId = classId, Title = "Pending", UploadedBy = teacherId,
            ScanStatus = "PENDING", StorageKey = $"uploads/{classId}/material/{tag}.pdf" };
        var homework = new Assignment { ClassId = classId, CreatedBy = teacherId, Title = "File", Status = "PUBLISHED" };
        db.AddRange(mat, homework);
        await db.SaveChangesAsync();
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await student.GetAsync($"/api/v1/materials/{mat.Id}/download")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await student.GetAsync(url + "/files?objectKey=" + mat.StorageKey)).StatusCode);
        async Task<string> Upload(byte[] bytes)
        {
            var signed = await Json(await student.PostAsJsonAsync("/api/v1/uploads/presign", new
            {
                classId, purpose = "SUBMISSION", fileName = "test.pdf", contentType = "application/pdf", fileSizeBytes = bytes.Length
            }));
            using var body = new ByteArrayContent(bytes);
            body.Headers.ContentType = new("application/pdf");
            (await student.PutAsync(signed.GetProperty("uploadUrl").GetString(), body)).EnsureSuccessStatusCode();
            return signed.GetProperty("objectKey").GetString()!;
        }
        var sub = new Submission { AssignmentId = homework.Id, StudentId = studentId, Status = "SUBMITTED",
            SubmittedAt = DateTimeOffset.UtcNow, ScanStatus = "PENDING", AttachmentKey = await Upload("MZinvalid"u8.ToArray()) };
        db.Add(sub);
        await db.SaveChangesAsync();
        await ActivatorUtilities.CreateInstance<MagicBytesScanJob>(scope.ServiceProvider).ScanSubmissionAsync(sub.Id);
        var assignmentUrl = $"/api/v1/assignments/{homework.Id}";
        var rejected = await Json(await student.GetAsync(assignmentUrl + "/my-work"));
        Assert.Equal("REJECTED", rejected.GetProperty("submittedVersions")[0].GetProperty("scanStatus").GetString());
        Assert.Contains("SUBMISSION_REJECTED", await student.GetStringAsync("/api/v1/notifications"));
        var replacement = await Json(await student.PostAsJsonAsync(assignmentUrl + "/submissions",
            new { attachmentKey = await Upload("%PDF-1.4 ok"u8.ToArray()) }));
        Assert.Equal(2, replacement.GetProperty("version").GetInt32());
        Assert.Equal(HttpStatusCode.Conflict, (await student.PostAsJsonAsync(assignmentUrl + "/submissions", new { textContent = "duplicate" })).StatusCode);
    }

    [Theory]
    [InlineData("IMMEDIATE", true)]
    [InlineData("AFTER_CLOSE", false)]
    [InlineData("NEVER", false)]
    public async Task AssignmentPolicy_ProtectsResultsAndDraftStructure(string policy, bool visible)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, teacherId, _, _) = await factory.CreateAuthenticatedClientAsync($"policy_t{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"policy_s{tag}@gmail.com");
        var (classId, _, _, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClassroomDbContext>();
        var exam = new Assignment { ClassId = classId, CreatedBy = teacherId, AssignmentType = "EXAM", Title = policy,
            Status = "PUBLISHED", PublishGradesPolicy = policy, MaxScore = 10, ShowCorrectAnswers = true, CloseAt = DateTimeOffset.UtcNow.AddHours(1) };
        db.Add(exam);
        await db.SaveChangesAsync();
        var q = new AssignmentQuestion { AssignmentId = exam.Id, Position = 1, MaxPoints = 10, Content = "2+2",
            OptionsJson = """[{"id":"a","label":"A","content":"4","isCorrect":true,"position":1},{"id":"b","label":"B","content":"5","isCorrect":false,"position":2}]""" };
        db.Add(q);
        await db.SaveChangesAsync();
        var url = $"/api/v1/assignments/{exam.Id}";
        var answers = new[] { new { assignmentQuestionId = q.Id, selectedOptionIds = new[] { "a" }, clientSeq = 1 } };
        await Json(await student.PutAsJsonAsync(url + "/draft", new { answers }));
        var detail = await Json(await teacher.GetAsync(url));
        Assert.True(detail.GetProperty("hasAnyWork").GetBoolean());
        Assert.False(detail.GetProperty("hasSubmissions").GetBoolean());
        var receipt = await Json(await student.PostAsJsonAsync(url + "/submit-answers", new { answers }));
        Assert.Equal(visible, receipt.GetProperty("score").ValueKind == JsonValueKind.Number);
        async Task Verify(bool show)
        {
            var work = await Json(await student.GetAsync(url + "/my-work"));
            var versions = work.GetProperty("submittedVersions");
            Assert.Equal(show ? 1 : 0, versions.GetArrayLength());
            if (!show) { Assert.Empty(work.GetProperty("questions").EnumerateArray()); return; }
            Assert.Equal(10m, versions[0].GetProperty("score").GetDecimal());
            Assert.Equal("a", versions[0].GetProperty("answers")[0].GetProperty("selectedOptionIds")[0].GetString());
            Assert.True(work.GetProperty("questions")[0].GetProperty("options")[0].GetProperty("isCorrect").GetBoolean());
        }
        await Verify(visible);
        exam.CloseAt = DateTimeOffset.UtcNow.AddMinutes(-1);
        await db.SaveChangesAsync();
        await Verify(policy != "NEVER");
    }

    [Theory]
    [InlineData("NEVER")]
    [InlineData("AFTER_CLOSE")]
    public async Task MatrixHistory_ReopenAndHiddenScores_UseEffectiveDeadline(string policy)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"reopen_t{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"reopen_s{tag}@gmail.com");
        var (classId, topicId, _, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var list = $"/api/v1/classes/{classId}/quizzes";
        var available = await Json(await teacher.GetAsync($"{list}/available-count?topicId={topicId}&difficulty=1"));
        Assert.Equal(1, available.GetProperty("count").GetInt32());
        var matrix = new[] { new { topicId, difficulty = 1, count = 1, pointsPerQuestion = 10 } };
        var future = DateTimeOffset.UtcNow.AddMinutes(10);
        var quiz = await Json(await teacher.PostAsJsonAsync(list, new
        {
            title = "Matrix", selectionMode = "MATRIX", matrix, maxScore = 10, durationMinutes = 20,
            maxViolations = 9, autoSubmitOnLimit = false, showResultPolicy = policy, closeAt = future
        }));
        var id = quiz.GetProperty("id").GetGuid();
        var quizUrl = $"/api/v1/quizzes/{id}";
        await Json(await teacher.PostAsync(quizUrl + "/publish", null));
        async Task<JsonElement> Preview(bool locked)
        {
            var preview = await Json(await teacher.GetAsync(quizUrl + "/preview"));
            Assert.Equal(locked, preview.GetProperty("hasAttempts").GetBoolean());
            var cell = preview.GetProperty("quiz").GetProperty("matrix")[0];
            Assert.Equal(topicId, cell.GetProperty("topicId").GetGuid());
            Assert.Equal(1, cell.GetProperty("count").GetInt32());
            Assert.Equal(1, cell.GetProperty("difficulty").GetInt32());
            return preview.GetProperty("quiz");
        }
        await Preview(false);
        var state = await Json(await student.PostAsync(quizUrl + "/attempts", null));
        Assert.Equal(9, state.GetProperty("remainingViolationPoints").GetInt32());
        Assert.False(state.GetProperty("autoSubmitOnLimit").GetBoolean());
        var version = (await Preview(true)).GetProperty("rowVersion").GetInt32();
        var publishedEdit = await teacher.PatchAsJsonAsync(quizUrl, new
        {
            title = "Updated", selectionMode = "MATRIX", maxScore = 10, durationMinutes = 20, maxAttempts = 1,
            strictClose = true, maxViolations = 9, autoSubmitOnLimit = false, showResultPolicy = policy,
            closeAt = future, rowVersion = version, showCorrectAnswers = true
        });
        Assert.Equal(HttpStatusCode.Conflict, publishedEdit.StatusCode);
        Assert.Equal("QUIZ_MUST_REVOKE_TO_DRAFT", (await publishedEdit.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());
        await Preview(true);
        var attemptId = state.GetProperty("attemptId").GetGuid();
        var url = $"/api/v1/attempts/{attemptId}";
        for (var i = 0; i < 2; i++)
        {
            var receipt = await Json(await student.PostAsync(url + "/submit", null));
            Assert.False(receipt.TryGetProperty("finalScore", out _));
            Assert.False(receipt.TryGetProperty("autoScore", out _));
        }
        var hidden = await Json(await student.GetAsync(url + "/result"));
        Assert.True(hidden.GetProperty("resultsHidden").GetBoolean());
        Assert.True(hidden.GetProperty("closeAt").TryGetDateTimeOffset(out _));
        await Json(await teacher.PostAsync(quizUrl + "/close", null));
        var history = (await Json(await student.GetAsync(list)))[0];
        Assert.Equal("CLOSED", history.GetProperty("status").GetString());
        Assert.Equal(attemptId, history.GetProperty("latestAttempt").GetProperty("id").GetGuid());
        var closed = await Json(await student.GetAsync(url + "/result"));
        if (policy == "NEVER") Assert.True(closed.GetProperty("resultsHidden").GetBoolean());
        else Assert.Equal(2, closed.GetProperty("items")[0].GetProperty("optionsSnapshot").GetArrayLength());

        await Json(await teacher.PostAsJsonAsync(url + "/reopen", new { extraMinutes = 25 }));
        using var scope = factory.Services.CreateScope();
        var jobs = scope.ServiceProvider.GetRequiredService<ExamSweeperJobs>();
        await jobs.AutoSubmitAttemptAsync(attemptId);
        await jobs.SweepOverdueAttemptsAsync();
        var resumed = await Json(await student.PostAsync(quizUrl + "/attempts", null));
        Assert.Equal(attemptId, resumed.GetProperty("attemptId").GetGuid());
        Assert.True(resumed.GetProperty("remainingSeconds").GetInt32() > 1300);
        var snap = resumed.GetProperty("questions")[0];
        var option = snap.GetProperty("optionsSnapshot")[0].GetProperty("id").GetGuid();
        await Json(await student.PatchAsJsonAsync(url + "/answers", new {
            sessionToken = resumed.GetProperty("sessionToken"),
            answers = new[] { new { snapshotId = snap.GetProperty("id"), selectedOptionIds = new[] { option }, clientSeq = 1 } }
        }));
        await Json(await student.PostAsync(url + "/submit", null));
    }
}
