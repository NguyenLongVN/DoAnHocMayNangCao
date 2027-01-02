using System.Net.Http.Json;
using System.Text.Json;
using Xunit;

namespace Api.IntegrationTests;

internal static class ClassAuditAssert
{
    public static async Task Recorded(HttpClient admin, Guid adminId, Guid classId, Guid targetId, string action, int count = 1)
    {
        var entries = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/admin/audit-logs?action={action}&pageSize=100");
        var matches = entries.EnumerateArray().Where(item =>
            item.GetProperty("actorUserId").GetGuid() == adminId &&
            item.GetProperty("targetId").GetString() == targetId.ToString()).ToArray();
        Assert.Equal(count, matches.Length);
        foreach (var entry in matches)
        {
            using var meta = JsonDocument.Parse(entry.GetProperty("metadata").GetString()!);
            Assert.Equal(classId, meta.RootElement.GetProperty("classId").GetGuid());
        }
    }
}
