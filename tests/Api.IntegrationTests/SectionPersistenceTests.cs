using System.Net.Http.Json;
using System.Text.Json;

namespace Api.IntegrationTests;

public sealed partial class Step4ExamCoreTests
{
    [Fact]
    public async Task QuizAndAssignment_PersistAndReturnSectionTitleAndInstructions()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"sec_t{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"sec_s{tag}@gmail.com");
        var (classId, topicId, q1Id, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var q2Res = await Json(await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = Modules.Classroom.Infrastructure.Configurations.SubjectConfiguration.MathSubjectId,
            classId,
            type = "SHORT",
            content = $"Câu tự luận {tag}",
            difficulty = 1,
            acceptedAnswers = new[] { "42" },
            topics = new[] { new { topicId, weight = 1.00m } }
        }));
        var q2Id = q2Res.GetProperty("id").GetGuid();

        // 1. Quiz stores and returns sectionTitle + sectionInstructions per question
        var quizRes = await Json(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = $"Đề phân phần {tag}",
            selectionMode = "MANUAL",
            maxScore = 10m,
            durationMinutes = 30,
            questions = new[]
            {
                new
                {
                    questionId = q1Id,
                    position = 1,
                    maxPoints = 4m,
                    sectionTitle = "Phần 1: Trắc nghiệm",
                    sectionInstructions = "Chọn 1 đáp án đúng"
                },
                new
                {
                    questionId = q2Id,
                    position = 2,
                    maxPoints = 6m,
                    sectionTitle = "Phần 2: Tự luận",
                    sectionInstructions = "Trình bày ngắn gọn"
                }
            }
        }));
        var quizId = quizRes.GetProperty("id").GetGuid();

        var preview = await Json(await teacher.GetAsync($"/api/v1/quizzes/{quizId}/preview"));
        var quizQuestions = preview.GetProperty("quizQuestions");
        Assert.Equal(2, quizQuestions.GetArrayLength());
        Assert.Equal("Phần 1: Trắc nghiệm", quizQuestions[0].GetProperty("sectionTitle").GetString());
        Assert.Equal("Chọn 1 đáp án đúng", quizQuestions[0].GetProperty("sectionInstructions").GetString());
        Assert.Equal("Phần 2: Tự luận", quizQuestions[1].GetProperty("sectionTitle").GetString());
        Assert.Equal("Trình bày ngắn gọn", quizQuestions[1].GetProperty("sectionInstructions").GetString());

        // 2. Assignment stores and returns sectionTitle + sectionInstructions
        var asgRes = await Json(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = $"Bài phân phần {tag}",
            maxScore = 10m,
            status = "DRAFT",
            assignmentType = "EXAM",
            topics = new[] { new { topicId, weight = 1.0m } }
        }));
        var assignmentId = asgRes.GetProperty("id").GetGuid();

        await Json(await teacher.PutAsJsonAsync($"/api/v1/assignments/{assignmentId}/questions", new
        {
            questions = new object[]
            {
                new
                {
                    position = 1,
                    questionType = "SINGLE",
                    content = "Câu đúng sai chuẩn",
                    maxPoints = 4m,
                    sectionTitle = "Phần A: Đúng / Sai",
                    sectionInstructions = "Chọn Đúng hoặc Sai",
                    options = new[]
                    {
                        new { label = "A", content = "Đúng", isCorrect = true, position = 1 },
                        new { label = "B", content = "Sai", isCorrect = false, position = 2 }
                    }
                },
                new
                {
                    position = 2,
                    questionType = "ESSAY",
                    content = "Phân tích thuật toán",
                    maxPoints = 6m,
                    sectionTitle = "Phần B: Tự luận",
                    sectionInstructions = (string?)null
                }
            }
        }));

        var detail = await Json(await teacher.GetAsync($"/api/v1/assignments/{assignmentId}"));
        var asgQuestions = detail.GetProperty("questions");
        Assert.Equal(2, asgQuestions.GetArrayLength());
        Assert.Equal("Phần A: Đúng / Sai", asgQuestions[0].GetProperty("sectionTitle").GetString());
        Assert.Equal("Chọn Đúng hoặc Sai", asgQuestions[0].GetProperty("sectionInstructions").GetString());
        Assert.Equal("Phần B: Tự luận", asgQuestions[1].GetProperty("sectionTitle").GetString());
        Assert.Equal(JsonValueKind.Null, asgQuestions[1].GetProperty("sectionInstructions").ValueKind);
    }
}
