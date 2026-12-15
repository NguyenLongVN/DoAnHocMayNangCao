using System.Net;
using System.Text.Json;
using Modules.Auth.Domain;
using Shared.Kernel.Contracts;
using StackExchange.Redis;

namespace Modules.Auth.Infrastructure;

internal sealed class AuditAndNotificationService(
    AuthDbContext db,
    IConnectionMultiplexer redis) : IAuditLogger, INotificationSender
{
    public async Task LogAsync(
        Guid? actorUserId,
        string action,
        string targetType,
        string? targetId,
        IPAddress? ipAddress = null,
        string? userAgent = null,
        object? metadata = null,
        CancellationToken ct = default)
    {
        var entry = new AuditLog
        {
            ActorUserId = actorUserId,
            Action = action,
            TargetType = targetType,
            TargetId = targetId,
            IpAddress = ipAddress,
            UserAgent = userAgent,
            Metadata = metadata is null ? "{}" : JsonSerializer.Serialize(metadata),
            CreatedAt = DateTimeOffset.UtcNow
        };
        db.AuditLogs.Add(entry);
        await db.SaveChangesAsync(ct);
    }

    public async Task SendAsync(
        Guid userId,
        string type,
        string title,
        string body,
        object? payload = null,
        CancellationToken ct = default)
    {
        var notif = new Notification
        {
            UserId = userId,
            Type = type,
            Title = title,
            Body = body,
            Payload = payload is null ? "{}" : JsonSerializer.Serialize(payload),
            IsRead = false,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        db.Notifications.Add(notif);
        await db.SaveChangesAsync(ct);

        var eventJson = JsonSerializer.Serialize(new
        {
            notif.Id,
            notif.Type,
            notif.Title,
            notif.Body,
            notif.CreatedAt
        });
        await redis.GetSubscriber().PublishAsync(RedisChannel.Literal($"notif:{userId}"), eventJson);
    }
}
