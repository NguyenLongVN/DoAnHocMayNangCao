using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Modules.Classroom.Infrastructure.Configurations;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class TeacherExamsHubTests(TestWebAppFactory factory)
{
    private static async Task<JsonElement> ReadJsonAsync(HttpResponseMessage res)
    {
        var raw = await res.Content.ReadAsStringAsync();
        Assert.True(res.IsSuccessStatusCode, $"Expected 2xx, got {(int)res.StatusCode}: {raw}");
        return JsonDocument.Parse(raw).RootElement;
    }

    [Fact]
    public async Task TeacherExamsHub_EnforcesRoleScope_MergesProctoredAndExamAssignments_AndFiltersCorrectly()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacherA, _, _, _) = await factory.CreateAuthenticatedClientAsync($"hub_ta_{tag}@gmail.com", "TEACHER");
        var (teacherB, _, _, _) = await factory.CreateAuthenticatedClientAsync($"hub_tb_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"hub_stu_{tag}@gmail.com", "STUDENT");
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"hub_adm_{tag}@gmail.com", "ADMIN");

        // 1. STUDENT is forbidden (403)
        var stuRes = await student.GetAsync("/api/v1/teacher/exams");
        Assert.Equal(HttpStatusCode.Forbidden, stuRes.StatusCode);

        // 2. Teacher A creates 2 classes; Teacher B creates 1 class
        var clsA1 = await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"11A1-{tag}"
        }));
        var classA1Id = clsA1.GetProperty("id").GetGuid();

        var clsA2 = await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"11A2-{tag}"
        }));
        var classA2Id = clsA2.GetProperty("id").GetGuid();

        var clsB = await ReadJsonAsync(await teacherB.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"12B1-{tag}"
        }));
        var classBId = clsB.GetProperty("id").GetGuid();

        // Topic + question for Teacher A and Teacher B
        var topicA = await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"HubTopicA-{tag}",
            slug = $"hub-topic-a-{tag}",
            sortOrder = 1
        }));
        var topicAId = topicA.GetProperty("id").GetGuid();

        var qA = await ReadJsonAsync(await teacherA.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            type = "SINGLE",
            content = "Câu hỏi A",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "Đúng", isCorrect = true, position = 1 },
                new { label = "B", content = "Sai", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId = topicAId, weight = 1.00m } }
        }));
        var qAId = qA.GetProperty("id").GetGuid();

        var topicB = await ReadJsonAsync(await teacherB.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"HubTopicB-{tag}",
            slug = $"hub-topic-b-{tag}",
            sortOrder = 1
        }));
        var topicBId = topicB.GetProperty("id").GetGuid();

        var qB = await ReadJsonAsync(await teacherB.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            type = "SINGLE",
            content = "Câu hỏi B",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "1", isCorrect = true, position = 1 },
                new { label = "B", content = "2", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId = topicBId, weight = 1.00m } }
        }));
        var qBId = qB.GetProperty("id").GetGuid();

        // Teacher A:
        // - Quiz 1 (PROCTORED, PUBLISHED) in A1
        var quizA1 = await ReadJsonAsync(await teacherA.PostAsJsonAsync($"/api/v1/classes/{classA1Id}/quizzes", new
        {
            title = $"Kiểm tra 15p SQL {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qAId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 15,
            maxAttempts = 1
        }));
        var quizA1Id = quizA1.GetProperty("id").GetGuid();
        await ReadJsonAsync(await teacherA.PostAsync($"/api/v1/quizzes/{quizA1Id}/publish", null));

        // - Quiz 2 (PROCTORED, DRAFT) in A2
        var quizA2 = await ReadJsonAsync(await teacherA.PostAsJsonAsync($"/api/v1/classes/{classA2Id}/quizzes", new
        {
            title = $"Nháp Giữa kỳ {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qAId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 45,
            maxAttempts = 1
        }));
        var quizA2Id = quizA2.GetProperty("id").GetGuid();

        // - Assignment 1 (EXAM, DRAFT -> 1 question) in A1
        var asgExam = await ReadJsonAsync(await teacherA.PostAsJsonAsync($"/api/v1/classes/{classA1Id}/assignments", new
        {
            title = $"Thực hành tổng hợp SQL {tag}",
            assignmentType = "EXAM",
            status = "DRAFT",
            maxScore = 10m,
            showCorrectAnswers = true,
            publishGradesPolicy = "AFTER_GRADING"
        }));
        var asgExamId = asgExam.GetProperty("id").GetGuid();
        await ReadJsonAsync(await teacherA.PutAsJsonAsync($"/api/v1/assignments/{asgExamId}/questions", new
        {
            questions = new[]
            {
                new
                {
                    position = 1,
                    questionType = "ESSAY",
                    interactionType = "ESSAY",
                    content = "Viết báo cáo SQL",
                    maxPoints = 10m
                }
            }
        }));

        // - Assignment 2 (HOMEWORK - must NEVER appear in /teacher/exams)
        await ReadJsonAsync(await teacherA.PostAsJsonAsync($"/api/v1/classes/{classA1Id}/assignments", new
        {
            title = $"Bài tập về nhà {tag}",
            assignmentType = "HOMEWORK",
            instructions = "Đọc tài liệu",
            maxScore = 10m
        }));

        // Teacher B creates 1 quiz in class B
        var quizB = await ReadJsonAsync(await teacherB.PostAsJsonAsync($"/api/v1/classes/{classBId}/quizzes", new
        {
            title = $"Đề riêng giáo viên B {tag}",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId = qBId, position = 1, maxPoints = 10m } },
            maxScore = 10m,
            durationMinutes = 20,
            maxAttempts = 1
        }));
        var quizBId = quizB.GetProperty("id").GetGuid();

        // 3. Teacher A query -> sees ONLY 3 items (2 PROCTORED + 1 EXAM_ASSIGNMENT), NOT Homework, NOT Teacher B's quiz
        var hubA = await ReadJsonAsync(await teacherA.GetAsync("/api/v1/teacher/exams"));
        var summaryA = hubA.GetProperty("summary");
        Assert.Equal(3, summaryA.GetProperty("totalExams").GetInt32());
        Assert.Equal(2, summaryA.GetProperty("draftCount").GetInt32());
        Assert.Equal(1, summaryA.GetProperty("publishedCount").GetInt32());
        Assert.Equal(0, summaryA.GetProperty("closedCount").GetInt32());
        Assert.Equal(2, summaryA.GetProperty("proctoredCount").GetInt32());
        Assert.Equal(1, summaryA.GetProperty("examAssignmentCount").GetInt32());

        var itemsA = hubA.GetProperty("items").EnumerateArray().ToList();
        Assert.Equal(3, itemsA.Count);
        Assert.DoesNotContain(itemsA, x => x.GetProperty("id").GetGuid() == quizBId);
        Assert.DoesNotContain(itemsA, x => x.GetProperty("title").GetString()!.Contains("Bài tập về nhà"));

        var proctoredA1 = itemsA.Single(x => x.GetProperty("id").GetGuid() == quizA1Id);
        Assert.Equal("PROCTORED", proctoredA1.GetProperty("kind").GetString());
        Assert.Equal(1, proctoredA1.GetProperty("questionCount").GetInt32());
        Assert.Contains($"/quizzes/{quizA1Id}/manage", proctoredA1.GetProperty("editUrl").GetString());
        Assert.Contains($"/classes/{classA1Id}/dashboard", proctoredA1.GetProperty("monitorUrl").GetString());

        var examAsgRow = itemsA.Single(x => x.GetProperty("id").GetGuid() == asgExamId);
        Assert.Equal("EXAM_ASSIGNMENT", examAsgRow.GetProperty("kind").GetString());
        Assert.Equal(1, examAsgRow.GetProperty("questionCount").GetInt32());
        Assert.Equal($"/exams/{asgExamId}/manage", examAsgRow.GetProperty("editUrl").GetString());
        Assert.Equal($"/exams/{asgExamId}/manage?panel=grading", examAsgRow.GetProperty("monitorUrl").GetString());

        // 4. Filter combinations on Teacher A: classId + kind + status + q
        var filteredByClassAndKind = await ReadJsonAsync(await teacherA.GetAsync(
            $"/api/v1/teacher/exams?classId={classA1Id}&kind=PROCTORED&status=PUBLISHED&q=SQL"));
        var filteredItems = filteredByClassAndKind.GetProperty("items").EnumerateArray().ToList();
        Assert.Single(filteredItems);
        Assert.Equal(quizA1Id, filteredItems[0].GetProperty("id").GetGuid());

        var filteredSearchA2 = await ReadJsonAsync(await teacherA.GetAsync(
            $"/api/v1/teacher/exams?status=DRAFT&q={Uri.EscapeDataString($"Giữa kỳ {tag}")}"));
        var itemsSearchA2 = filteredSearchA2.GetProperty("items").EnumerateArray().ToList();
        Assert.Single(itemsSearchA2);
        Assert.Equal(quizA2Id, itemsSearchA2[0].GetProperty("id").GetGuid());

        // 5. ADMIN sees BOTH Teacher A's and Teacher B's exams
        var hubAdmin = await ReadJsonAsync(await admin.GetAsync($"/api/v1/teacher/exams?q={Uri.EscapeDataString(tag)}"));
        var adminIds = hubAdmin.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToList();
        Assert.Contains(quizA1Id, adminIds);
        Assert.Contains(quizA2Id, adminIds);
        Assert.Contains(asgExamId, adminIds);
        Assert.Contains(quizBId, adminIds);
    }
}
