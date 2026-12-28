using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.LearningPath.Domain;
using Modules.LearningPath.Infrastructure;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class LearningPathInsightsTests(TestWebAppFactory factory)
{
    private static async Task<JsonElement> ReadJsonAsync(HttpResponseMessage resp)
    {
        var body = await resp.Content.ReadAsStringAsync();
        Assert.True(resp.IsSuccessStatusCode, $"Expected 2xx, got {(int)resp.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement;
    }

    [Fact]
    public async Task LearningPath_ExposesAddReinforceGroups_AndPreservesInsightsOnTeacherEdit()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"lpi_t{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"lpi_s{tag}@gmail.com");

        var cls = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Lop LP Insights {tag}"
        }));
        var classId = cls.GetProperty("id").GetGuid();
        var joinCode = cls.GetProperty("joinCode").GetString()!;
        await ReadJsonAsync(await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode }));

        var topicGap = (await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Chu de GAP {tag}",
            slug = $"lpi-gap-{tag}"
        }))).GetProperty("id").GetGuid();

        var topicShaky = (await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Chu de SHAKY {tag}",
            slug = $"lpi-shaky-{tag}"
        }))).GetProperty("id").GetGuid();

        Guid pathId;
        using (var scope = factory.Services.CreateScope())
        {
            var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
            var structuredGoal = JsonSerializer.Serialize(new
            {
                summary = "Tóm tắt ban đầu từ AI",
                strengths = new[] { "Nắm chắc kiến thức nền" },
                weaknesses = new[]
                {
                    new
                    {
                        topic_id = topicGap.ToString(),
                        topic_name = $"Chu de GAP {tag}",
                        explanation = "Cần bổ sung kiến thức gốc",
                        common_mistakes = new[] { "Nhầm dấu" }
                    }
                },
                step_groups = new Dictionary<string, string>
                {
                    [topicGap.ToString()] = "ADD",
                    [topicShaky.ToString()] = "REINFORCE"
                }
            });

            var lp = new LearningPathEntity
            {
                StudentId = studentId,
                ClassId = classId,
                Title = "Lộ trình AI",
                GoalSummary = structuredGoal,
                Status = "DRAFT",
                Source = "AI",
                RowVersion = 1
            };
            lpDb.LearningPaths.Add(lp);
            lpDb.LearningPathItems.AddRange(
                new LearningPathItem
                {
                    LearningPathId = lp.Id,
                    TopicId = topicGap,
                    ItemType = "REVIEW_MATERIAL",
                    PriorityOrder = 1,
                    Reason = "Ôn lại kiến thức nền",
                    Status = "TODO"
                },
                new LearningPathItem
                {
                    LearningPathId = lp.Id,
                    TopicId = topicShaky,
                    ItemType = "PRACTICE_QUIZ",
                    PriorityOrder = 2,
                    Reason = "Luyện thêm bài tập củng cố",
                    Status = "TODO"
                });
            await lpDb.SaveChangesAsync();
            pathId = lp.Id;
        }

        // Teacher edits plain summary text -> strengths, weaknesses, and step_groups MUST be preserved!
        var updated = await ReadJsonAsync(await teacher.PatchAsJsonAsync($"/api/v1/learning-paths/{pathId}", new
        {
            title = "Lộ trình đã chỉnh sửa",
            goalSummary = "Giáo viên cập nhật tóm tắt mới",
            rowVersion = 1
        }));
        Assert.Equal("TEACHER_EDITED", updated.GetProperty("source").GetString());

        var mergedGoal = JsonDocument.Parse(updated.GetProperty("goalSummary").GetString()!).RootElement;
        Assert.Equal("Giáo viên cập nhật tóm tắt mới", mergedGoal.GetProperty("summary").GetString());
        Assert.Equal("Nắm chắc kiến thức nền", mergedGoal.GetProperty("strengths")[0].GetString());
        Assert.Equal(1, mergedGoal.GetProperty("weaknesses").GetArrayLength());
        Assert.Equal("ADD", mergedGoal.GetProperty("step_groups").GetProperty(topicGap.ToString()).GetString());

        // Publish and verify student endpoint exposes pedagogicalGroup (ADD vs REINFORCE)
        await ReadJsonAsync(await teacher.PostAsync($"/api/v1/learning-paths/{pathId}/publish", null));
        var myPath = await ReadJsonAsync(await student.GetAsync($"/api/v1/classes/{classId}/my-learning-path"));
        var items = myPath.GetProperty("items").EnumerateArray().ToList();
        Assert.Equal(2, items.Count);
        Assert.Equal("ADD", items[0].GetProperty("pedagogicalGroup").GetString());
        Assert.Equal("REINFORCE", items[1].GetProperty("pedagogicalGroup").GetString());
    }
}
