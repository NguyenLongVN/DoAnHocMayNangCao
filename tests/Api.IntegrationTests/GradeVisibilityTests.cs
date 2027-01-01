using System.Net.Http.Json;
using System.Text.Json;
using Modules.Classroom.Infrastructure.Configurations;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class GradeVisibilityTests(TestWebAppFactory factory)
{
    private static async Task<JsonElement> ReadJsonAsync(HttpResponseMessage resp)
    {
        var body = await resp.Content.ReadAsStringAsync();
        Assert.True(resp.IsSuccessStatusCode, $"Expected 2xx, got {(int)resp.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement;
    }

    private async Task<(HttpClient Teacher, HttpClient Student, Guid ClassId)> SetupClassAsync(string prefix)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"{prefix}_t{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"{prefix}_s{tag}@gmail.com");

        var cls = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Lop GV {tag}"
        }));
        var classId = cls.GetProperty("id").GetGuid();
        var joinCode = cls.GetProperty("joinCode").GetString()!;
        await ReadJsonAsync(await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode }));

        return (teacher, student, classId);
    }

    private static async Task<(Guid AssignmentId, Guid SubmissionId)> CreateAndSubmitSimpleHomeworkAsync(
        HttpClient teacher,
        HttpClient student,
        Guid classId,
        string policy,
        DateTimeOffset? closeAt = null)
    {
        var asg = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = $"HW {policy}",
            instructions = "Lam bai tap",
            assignmentType = "HOMEWORK",
            maxScore = 10,
            status = "PUBLISHED",
            publishGradesPolicy = policy,
            closeAt
        }));
        var assignmentId = asg.GetProperty("id").GetGuid();

        var sub = await ReadJsonAsync(await student.PostAsJsonAsync($"/api/v1/assignments/{assignmentId}/submissions", new
        {
            textContent = "Bai lam cua hoc sinh"
        }));
        return (assignmentId, sub.GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task StudentSubmissionsEndpoint_HidesScoreAndFeedbackByPolicy_AndShowsWhenManualPublished()
    {
        var (teacher, student, classId) = await SetupClassAsync("gv1");

        // 1. MANUAL: unpublished hides score/feedback from student (teacher still sees full data), published shows them
        var (manualAsgId, manualSubId) = await CreateAndSubmitSimpleHomeworkAsync(teacher, student, classId, "MANUAL");
        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{manualSubId}/grade", new
        {
            score = 8.25m,
            feedback = "Nhan xet bi mat MANUAL",
            publishGrades = false
        }));

        var studentManualUnpub = await ReadJsonAsync(await student.GetAsync($"/api/v1/assignments/{manualAsgId}/submissions"));
        var sManual0 = studentManualUnpub[0];
        Assert.Equal(JsonValueKind.Null, sManual0.GetProperty("score").ValueKind);
        Assert.Equal(JsonValueKind.Null, sManual0.GetProperty("feedback").ValueKind);
        Assert.False(sManual0.GetProperty("gradesPublished").GetBoolean());

        var teacherManualUnpub = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/assignments/{manualAsgId}/submissions"));
        var tManual0 = teacherManualUnpub[0];
        Assert.Equal(8.25m, tManual0.GetProperty("score").GetDecimal());
        Assert.Equal("Nhan xet bi mat MANUAL", tManual0.GetProperty("feedback").GetString());
        Assert.False(tManual0.GetProperty("gradesPublished").GetBoolean());

        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{manualSubId}/grade", new
        {
            score = 8.25m,
            feedback = "Nhan xet da cong bo",
            publishGrades = true
        }));

        var studentManualPub = await ReadJsonAsync(await student.GetAsync($"/api/v1/assignments/{manualAsgId}/submissions"));
        var sManualPub0 = studentManualPub[0];
        Assert.Equal(8.25m, sManualPub0.GetProperty("score").GetDecimal());
        Assert.Equal("Nhan xet da cong bo", sManualPub0.GetProperty("feedback").GetString());
        Assert.True(sManualPub0.GetProperty("gradesPublished").GetBoolean());

        // 2. AFTER_CLOSE (still open): hidden from student even with publishGrades = true
        var (afterCloseAsgId, afterCloseSubId) = await CreateAndSubmitSimpleHomeworkAsync(
            teacher, student, classId, "AFTER_CLOSE", DateTimeOffset.UtcNow.AddHours(1));
        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{afterCloseSubId}/grade", new
        {
            score = 9.0m,
            feedback = "Nhan xet AFTER_CLOSE",
            publishGrades = true
        }));

        var studentAfterClose = await ReadJsonAsync(await student.GetAsync($"/api/v1/assignments/{afterCloseAsgId}/submissions"));
        var sAfterClose0 = studentAfterClose[0];
        Assert.Equal(JsonValueKind.Null, sAfterClose0.GetProperty("score").ValueKind);
        Assert.Equal(JsonValueKind.Null, sAfterClose0.GetProperty("feedback").ValueKind);
        Assert.False(sAfterClose0.GetProperty("gradesPublished").GetBoolean());

        // 3. NEVER: always hidden from student even with publishGrades = true
        var (neverAsgId, neverSubId) = await CreateAndSubmitSimpleHomeworkAsync(teacher, student, classId, "NEVER");
        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{neverSubId}/grade", new
        {
            score = 7.5m,
            feedback = "Nhan xet NEVER",
            publishGrades = true
        }));

        var studentNever = await ReadJsonAsync(await student.GetAsync($"/api/v1/assignments/{neverAsgId}/submissions"));
        var sNever0 = studentNever[0];
        Assert.Equal(JsonValueKind.Null, sNever0.GetProperty("score").ValueKind);
        Assert.Equal(JsonValueKind.Null, sNever0.GetProperty("feedback").ValueKind);
        Assert.False(sNever0.GetProperty("gradesPublished").GetBoolean());
    }

    [Fact]
    public async Task ManualPolicy_GradingWithoutPublishGrades_KeepsGradesUnpublished()
    {
        var (teacher, student, classId) = await SetupClassAsync("gv2");

        // 1. Simple homework (no questions): omit publishGrades
        var (simpleAsgId, simpleSubId) = await CreateAndSubmitSimpleHomeworkAsync(teacher, student, classId, "MANUAL");
        var gradedSimple = await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{simpleSubId}/grade", new
        {
            score = 8.5m,
            feedback = "Tot"
        }));
        Assert.False(gradedSimple.GetProperty("gradesPublished").GetBoolean());
        Assert.False(gradedSimple.GetProperty("needsManualGrading").GetBoolean());

        var studentSubs = await ReadJsonAsync(await student.GetAsync($"/api/v1/assignments/{simpleAsgId}/submissions"));
        Assert.Equal(JsonValueKind.Null, studentSubs[0].GetProperty("score").ValueKind);
        Assert.Equal(JsonValueKind.Null, studentSubs[0].GetProperty("feedback").ValueKind);
        Assert.False(studentSubs[0].GetProperty("gradesPublished").GetBoolean());

        var simpleWork = await ReadJsonAsync(await student.GetAsync($"/api/v1/assignments/{simpleAsgId}/my-work"));
        var simpleVer0 = simpleWork.GetProperty("submittedVersions")[0];
        Assert.Equal(JsonValueKind.Null, simpleVer0.GetProperty("score").ValueKind);
        Assert.Equal(JsonValueKind.Null, simpleVer0.GetProperty("feedback").ValueKind);
        Assert.False(simpleVer0.GetProperty("gradesPublished").GetBoolean());

        // 2. Question-based ESSAY assignment: omit publishGrades
        var qAsg = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = "HW Essay MANUAL",
            assignmentType = "HOMEWORK",
            maxScore = 10,
            status = "DRAFT",
            publishGradesPolicy = "MANUAL"
        }));
        var qAsgId = qAsg.GetProperty("id").GetGuid();

        var synced = await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/assignments/{qAsgId}/questions", new
        {
            questions = new[]
            {
                new
                {
                    position = 1,
                    questionType = "ESSAY",
                    content = "Giai thich",
                    maxPoints = 10
                }
            }
        }));
        var essayQId = synced.GetProperty("questions")[0].GetProperty("id").GetGuid();

        await ReadJsonAsync(await teacher.PatchAsJsonAsync($"/api/v1/assignments/{qAsgId}", new
        {
            title = "HW Essay MANUAL",
            maxScore = 10,
            status = "PUBLISHED",
            publishGradesPolicy = "MANUAL",
            rowVersion = synced.GetProperty("rowVersion").GetInt32()
        }));

        var essaySub = await ReadJsonAsync(await student.PostAsJsonAsync($"/api/v1/assignments/{qAsgId}/submit-answers", new
        {
            answers = new[]
            {
                new { assignmentQuestionId = essayQId, textAnswer = "Bai lam tu luan", clientSeq = 1 }
            }
        }));
        var essaySubId = essaySub.GetProperty("id").GetGuid();

        var overview = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/assignments/{qAsgId}/overview"));
        var answerId = overview.GetProperty("students")[0]
            .GetProperty("latestSubmission")
            .GetProperty("answers")[0]
            .GetProperty("id")
            .GetGuid();

        var gradedAnswers = await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/submissions/{essaySubId}/grade-answers", new
        {
            answers = new[] { new { submissionAnswerId = answerId, awardedPoints = 9.0m, feedback = "Tot" } },
            overallFeedback = "Dat yeu cau"
        }));
        Assert.False(gradedAnswers.GetProperty("gradesPublished").GetBoolean());

        var essayWork = await ReadJsonAsync(await student.GetAsync($"/api/v1/assignments/{qAsgId}/my-work"));
        var essayVer0 = essayWork.GetProperty("submittedVersions")[0];
        Assert.Equal(JsonValueKind.Null, essayVer0.GetProperty("score").ValueKind);
        Assert.Equal(JsonValueKind.Null, essayVer0.GetProperty("feedback").ValueKind);
        Assert.False(essayVer0.GetProperty("gradesPublished").GetBoolean());
    }
}
