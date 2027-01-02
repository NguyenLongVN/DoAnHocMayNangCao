using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.LearningPath.Infrastructure;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class AssignmentAiTriggerTests(TestWebAppFactory factory)
{
    private static async Task<JsonElement> ReadJsonAsync(HttpResponseMessage resp)
    {
        var body = await resp.Content.ReadAsStringAsync();
        Assert.True(resp.IsSuccessStatusCode, $"Expected 2xx, got {(int)resp.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement;
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task QuestionBasedAssignment_WithQuestionTopicId_TriggersAiJobOnAutoGradeAndManualGrade(bool asAdmin)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"asgai_t{tag}@gmail.com", "TEACHER");
        var (admin, adminId, _, _) = await factory.CreateAuthenticatedClientAsync($"grader_{tag}@gmail.com", "ADMIN");
        var grader = asAdmin ? admin : teacher;
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"asgai_s{tag}@gmail.com");

        var cls = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Lop AI Assign {tag}"
        }));
        var classId = cls.GetProperty("id").GetGuid();
        var joinCode = cls.GetProperty("joinCode").GetString()!;
        await ReadJsonAsync(await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode }));

        var topic = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Chu de Assign AI {tag}",
            slug = $"asg-ai-{tag}"
        }));
        var topicId = topic.GetProperty("id").GetGuid();

        // Case 1: Auto-graded question assignment with topic ONLY on assignment_questions (no assignment_topics)
        var autoAsg = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = $"Bai tap tu dong {tag}",
            maxScore = 10,
            status = "DRAFT",
            publishGradesPolicy = "MANUAL"
        }));
        var autoAsgId = autoAsg.GetProperty("id").GetGuid();

        var syncedAuto = await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/assignments/{autoAsgId}/questions", new
        {
            questions = new[]
            {
                new
                {
                    topicId,
                    position = 1,
                    questionType = "SINGLE",
                    content = "2 + 2 = ?",
                    maxPoints = 10,
                    options = new[]
                    {
                        new { label = "A", content = "4", isCorrect = true, position = 1 },
                        new { label = "B", content = "5", isCorrect = false, position = 2 }
                    }
                }
            }
        }));
        var autoQ = syncedAuto.GetProperty("questions")[0];
        var autoQId = autoQ.GetProperty("id").GetGuid();
        var correctOptId = autoQ.GetProperty("options")[0].GetProperty("id").GetString()!;

        await ReadJsonAsync(await teacher.PatchAsJsonAsync($"/api/v1/assignments/{autoAsgId}", new
        {
            title = $"Bai tap tu dong {tag}",
            maxScore = 10,
            status = "PUBLISHED",
            publishGradesPolicy = "MANUAL",
            rowVersion = syncedAuto.GetProperty("rowVersion").GetInt32()
        }));

        var autoSub = await ReadJsonAsync(await student.PostAsJsonAsync($"/api/v1/assignments/{autoAsgId}/submit-answers", new
        {
            answers = new[]
            {
                new { assignmentQuestionId = autoQId, selectedOptionIds = new[] { correctOptId }, clientSeq = 1 }
            }
        }));
        var autoSubId = autoSub.GetProperty("id").GetGuid();

        using (var scope = factory.Services.CreateScope())
        {
            var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
            var job = await lpDb.AiAnalysisJobs.AsNoTracking()
                .FirstOrDefaultAsync(j => j.SubmissionId == autoSubId && j.StudentId == studentId);
            Assert.NotNull(job);
            Assert.Equal("PENDING", job.Status);
        }

        // Case 2: Manual essay question with topicId -> NO job on submit, creates job once teacher grades
        var essayAsg = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = $"Bai tap tu luan {tag}",
            maxScore = 10,
            status = "DRAFT"
        }));
        var essayAsgId = essayAsg.GetProperty("id").GetGuid();

        var syncedEssay = await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/assignments/{essayAsgId}/questions", new
        {
            questions = new[]
            {
                new
                {
                    topicId,
                    position = 1,
                    questionType = "ESSAY",
                    content = "Giai thich dinh ly",
                    maxPoints = 10
                }
            }
        }));
        var essayQId = syncedEssay.GetProperty("questions")[0].GetProperty("id").GetGuid();

        await ReadJsonAsync(await teacher.PatchAsJsonAsync($"/api/v1/assignments/{essayAsgId}", new
        {
            title = $"Bai tap tu luan {tag}",
            maxScore = 10,
            status = "PUBLISHED",
            rowVersion = syncedEssay.GetProperty("rowVersion").GetInt32()
        }));

        var essaySub = await ReadJsonAsync(await student.PostAsJsonAsync($"/api/v1/assignments/{essayAsgId}/submit-answers", new
        {
            answers = new[]
            {
                new { assignmentQuestionId = essayQId, textAnswer = "Bai lam cua em", clientSeq = 1 }
            }
        }));
        var essaySubId = essaySub.GetProperty("id").GetGuid();

        using (var scope = factory.Services.CreateScope())
        {
            var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
            Assert.False(await lpDb.AiAnalysisJobs.AnyAsync(j => j.SubmissionId == essaySubId));
        }

        var overview = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/assignments/{essayAsgId}/overview"));
        var answerId = overview.GetProperty("students")[0]
            .GetProperty("latestSubmission")
            .GetProperty("answers")[0]
            .GetProperty("id")
            .GetGuid();

        await ReadJsonAsync(await grader.PutAsJsonAsync($"/api/v1/submissions/{essaySubId}/grade-answers", new
        {
            answers = new[] { new { submissionAnswerId = answerId, awardedPoints = 8.5m, feedback = "Tot" } },
            overallFeedback = "Dat yeu cau",
            publishGrades = false
        }));
        if (asAdmin) await ClassAuditAssert.Recorded(admin, adminId, classId, essayAsgId, "ASSIGNMENT_GRADED");

        using (var scope = factory.Services.CreateScope())
        {
            var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
            var job = await lpDb.AiAnalysisJobs.AsNoTracking()
                .FirstOrDefaultAsync(j => j.SubmissionId == essaySubId && j.StudentId == studentId);
            Assert.NotNull(job);
            Assert.Equal("PENDING", job.Status);
        }
    }
}
