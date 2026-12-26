using System.Text.Json;
using Microsoft.Extensions.Logging;
using StackExchange.Redis;

namespace Shared.Kernel.Contracts;

public sealed record AiSystemConfigDto(bool Enabled, string Model, int DefaultDailyQuota, double Temperature,
    [property: System.Text.Json.Serialization.JsonPropertyName("mastery_gap_threshold")] decimal Gap = MasteryRules.Gap,
    [property: System.Text.Json.Serialization.JsonPropertyName("mastery_strong_threshold")] decimal Strong = MasteryRules.Strong,
    [property: System.Text.Json.Serialization.JsonPropertyName("ai_auto_approve")] bool AutoApprove = false,
    DateTimeOffset? UpdatedAt = null,
    bool? AiEnabled = null)
{
    [System.Text.Json.Serialization.JsonIgnore]
    public bool IsEnabled => AiEnabled ?? Enabled;
}

public sealed class AiSystemConfig(IConnectionMultiplexer redis, ILogger<AiSystemConfig> logger)
{
    private const string Key = "ai:system_config";
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
    private static readonly AiSystemConfigDto Defaults = new(true, "gemini-2.5-flash", 50, 0.2);

    public async Task<AiSystemConfigDto> ReadAsync()
    {
        try
        {
            var raw = await redis.GetDatabase().StringGetAsync(Key);
            if (!raw.IsNullOrEmpty && JsonSerializer.Deserialize<AiSystemConfigDto>(raw.ToString(), Options) is { } cfg)
                return cfg with { Enabled = cfg.IsEnabled, AiEnabled = null };
        }
        catch (Exception ex) when (ex is RedisException or TimeoutException or JsonException)
        {
            logger.LogWarning(ex, "AI configuration unavailable, using defaults");
        }
        return Defaults;
    }

    public async Task<AiSystemConfigDto> SaveAsync(AiSystemConfigDto config)
    {
        var saved = config with { Enabled = config.IsEnabled, AiEnabled = null, UpdatedAt = DateTimeOffset.UtcNow };
        await redis.GetDatabase().StringSetAsync(Key, JsonSerializer.Serialize(saved, Options));
        return saved;
    }
}
