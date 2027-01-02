using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;
using FluentValidation;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Modules.Auth.Domain;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Results;
using StackExchange.Redis;

namespace Modules.Auth.Application;

public sealed record ForgotPasswordRequest(string Email);
public sealed record ResetPasswordRequest(string Token, string NewPassword);
public sealed record ForgotPasswordResponse(string Message,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? DevResetLink = null);

internal sealed class ForgotPasswordValidator : AbstractValidator<ForgotPasswordRequest>
{
    public ForgotPasswordValidator() => RuleFor(x => x.Email).NotEmpty().EmailAddress()
        .Must(email => System.Net.Mail.MailAddress.TryCreate(email, out var address)
            && address.Address == email && !email.Any(char.IsWhiteSpace));
}

internal sealed class ResetPasswordValidator : AbstractValidator<ResetPasswordRequest>
{
    public ResetPasswordValidator()
    {
        RuleFor(x => x.Token).NotEmpty();
        RuleFor(x => x.NewPassword).NotEmpty().MinimumLength(8);
    }
}

internal sealed partial class AuthService
{
    private const string Sent = "Nếu email hợp lệ và hỗ trợ đăng nhập bằng mật khẩu, liên kết đặt lại mật khẩu đã được gửi.";
    private static readonly ConcurrentDictionary<string, (long Count, DateTimeOffset ExpiresAt)> LocalRecoveryRateLimit = new();

    private async Task<bool> WithinLimitAsync(string key, int limit)
    {
        const string script = """
            local count = redis.call('INCR', KEYS[1])
            if count == 1 or redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], 900) end
            return count
            """;
        var prefix = env is not null && !env.IsProduction()
            ? (configuration["Auth:RateLimitKeyPrefix"] ?? string.Empty)
            : string.Empty;
        var fullKey = prefix + "ratelimit:recovery:" + key;
        try
        {
            var count = await redis.GetDatabase().ScriptEvaluateAsync(script, new RedisKey[] { fullKey });
            return (long)count <= limit;
        }
        catch (RedisException ex)
        {
            logger?.LogWarning(
                "RECOVERY_RATE_LIMIT_REDIS_FALLBACK ExceptionType={ExceptionType} CorrelationId={CorrelationId}",
                ex.GetType().Name, Activity.Current?.Id ?? "none");
            var now = DateTimeOffset.UtcNow;
            var entry = LocalRecoveryRateLimit.AddOrUpdate(
                fullKey,
                _ => (1L, now.AddMinutes(15)),
                (_, existing) => existing.ExpiresAt <= now ? (1L, now.AddMinutes(15)) : (existing.Count + 1, existing.ExpiresAt));
            return entry.Count <= limit;
        }
    }

    // Serialize issuance, reset and session rotation for this account, not for unrelated users.
    private Task<User?> LockUserAsync(Guid id, CancellationToken ct) =>
        db.Users.FromSqlInterpolated($"SELECT * FROM users WHERE id = {id} FOR UPDATE").SingleOrDefaultAsync(ct);

    public async Task<ForgotPasswordResponse> ForgotAsync(ForgotPasswordRequest request, IPAddress? ip,
        IEmailSender sender, CancellationToken ct)
    {
        var correlationId = Activity.Current?.Id ?? Guid.NewGuid().ToString("N")[..12];
        var email = request.Email?.Trim().ToLowerInvariant() ?? "";
        var maskedEmail = ResetEmailSender.MaskEmail(email);

        logger?.LogInformation(
            "FORGOT_PASSWORD_REQUEST_RECEIVED EventName=FORGOT_PASSWORD_REQUEST_RECEIVED CorrelationId={CorrelationId} Email={Email}",
            correlationId, maskedEmail);

        if (!await WithinLimitAsync($"forgot:ip:{ip}", 5))
        {
            logger?.LogWarning(
                "FORGOT_PASSWORD_RATE_LIMITED Scope=IP CorrelationId={CorrelationId}",
                correlationId);
            return new(Sent);
        }

        await new ForgotPasswordValidator().ValidateAndThrowAsync(new(email), ct);
        if (!await WithinLimitAsync("forgot:email:" + ComputeSha256(email), 3))
        {
            logger?.LogWarning(
                "FORGOT_PASSWORD_RATE_LIMITED Scope=EMAIL CorrelationId={CorrelationId} Email={Email}",
                correlationId, maskedEmail);
            return new(Sent);
        }

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var user = await db.Users.FromSqlInterpolated($"SELECT * FROM users WHERE email = {email}::citext FOR UPDATE")
            .SingleOrDefaultAsync(ct);
        if (user is not { Status: "ACTIVE", PasswordHash: not null })
        {
            var reason = user is null ? "NOT_FOUND" : user.Status != "ACTIVE" ? "INACTIVE_OR_LOCKED" : "NO_PASSWORD_HASH_OAUTH_ONLY";
            logger?.LogInformation(
                "USER_LOOKUP_COMPLETED EventName=USER_LOOKUP_COMPLETED CorrelationId={CorrelationId} Eligible=false Reason={Reason}",
                correlationId, reason);
            return new(Sent);
        }

        logger?.LogInformation(
            "USER_LOOKUP_COMPLETED EventName=USER_LOOKUP_COMPLETED CorrelationId={CorrelationId} Eligible=true UserId={UserId}",
            correlationId, user.Id);

        var now = DateTimeOffset.UtcNow;
        await db.PasswordResetTokens.Where(t => t.UserId == user.Id && t.UsedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.UsedAt, now), ct);
        var raw = WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var expiresAt = now.AddMinutes(15);
        db.PasswordResetTokens.Add(new PasswordResetToken
        {
            UserId = user.Id, TokenHash = ComputeSha256(raw), CreatedAt = now, ExpiresAt = expiresAt
        });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        logger?.LogInformation(
            "RESET_TOKEN_GENERATED EventName=RESET_TOKEN_GENERATED CorrelationId={CorrelationId} UserId={UserId} ExpiresAtUtc={ExpiresAtUtc:O}",
            correlationId, user.Id, expiresAt);

        return new(Sent, sender.SendResetLink(user.Email, raw, user.FullName));
    }

    private static BadRequestException InvalidReset() =>
        new("Liên kết không hợp lệ hoặc đã hết hạn.", "INVALID_OR_EXPIRED_RESET_TOKEN");

    public async Task ResetAsync(ResetPasswordRequest request, IPAddress? ip, CancellationToken ct)
    {
        if (!await WithinLimitAsync($"reset:ip:{ip}", 10))
            throw new RateLimitException("Quá nhiều yêu cầu. Vui lòng thử lại sau 15 phút.");
        await new ResetPasswordValidator().ValidateAndThrowAsync(request, ct);
        var hash = ComputeSha256(request.Token);
        var tokens = db.PasswordResetTokens.Where(t => t.TokenHash == hash && t.UsedAt == null);
        var id = await tokens.Select(t => (Guid?)t.UserId).SingleOrDefaultAsync(ct) ?? throw InvalidReset();

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var user = await LockUserAsync(id, ct) ?? throw InvalidReset();
        var now = DateTimeOffset.UtcNow;
        var token = await tokens.SingleOrDefaultAsync(t => t.ExpiresAt > now && t.UserId == id, ct)
            ?? throw InvalidReset();
        if (user.Status == "LOCKED")
            throw new ForbiddenException("Tài khoản đã bị khóa.", ErrorCode.AccountLocked);
        if (user.Status != "ACTIVE" || user.PasswordHash == null) throw InvalidReset();

        user.PasswordHash = Hasher.HashPassword(user, request.NewPassword);
        user.UpdatedAt = now;
        token.UsedAt = now;
        await db.RefreshTokens.Where(t => t.UserId == id && t.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, now).SetProperty(t => t.UpdatedAt, now), ct);
        db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = id, Action = "PASSWORD_RESET", TargetType = "USER",
            TargetId = id.ToString(), IpAddress = ip, CreatedAt = now
        });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }
}
