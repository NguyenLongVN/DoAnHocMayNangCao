using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.Tokens;
using Modules.Auth.Domain;
using Modules.Auth.Infrastructure;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Results;
using StackExchange.Redis;

namespace Modules.Auth.Application;

public sealed record PkceStartResponse(string State, string CodeChallenge, string Nonce);
public sealed record AuthTokenResponse(string AccessToken, DateTimeOffset ExpiresAt, AuthUserDto User);
public sealed record GoogleCallbackResponse(
    string Status,
    bool RequiresRoleSelection,
    string? AccessToken,
    DateTimeOffset? ExpiresAt,
    AuthUserDto? User,
    string? RegistrationToken,
    string? Email,
    string? FullName,
    string? AvatarUrl,
    int? ExpiresInSeconds);
public sealed record AuthUserDto(Guid Id, string Email, string FullName, string? AvatarUrl, string SysRole, string Status,
    bool HasPassword, bool HasGoogleLogin, DateTimeOffset? LastLoginAt, DateTimeOffset CreatedAt)
{
    public bool HasGoogleLink => HasGoogleLogin;
}

internal sealed partial class AuthService(
    AuthDbContext db,
    IConnectionMultiplexer redis,
    IGoogleOAuthVerifier googleVerifier,
    IAuditLogger auditLogger,
    IConfiguration configuration,
    IHostEnvironment? env = null,
    ILogger<AuthService>? logger = null)
{
    private const string PkcePrefix = "oauth:pkce:";
    private const string PendingGoogleRegPrefix = "oauth:google:pending:";
    private static readonly TimeSpan PendingRegistrationTtl = TimeSpan.FromMinutes(10);

    public async Task<PkceStartResponse> StartGooglePkceAsync(string codeChallenge, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(codeChallenge))
            throw new BadRequestException("code_challenge is required.");

        var state = Convert.ToHexString(RandomNumberGenerator.GetBytes(24)).ToLowerInvariant();
        var nonce = Convert.ToHexString(RandomNumberGenerator.GetBytes(24)).ToLowerInvariant();

        var cache = redis.GetDatabase();
        var payload = JsonSerializer.Serialize(new PkceSession(codeChallenge, nonce));
        await cache.StringSetAsync($"{PkcePrefix}{state}", payload, TimeSpan.FromMinutes(10));

        return new PkceStartResponse(state, codeChallenge, nonce);
    }

    public async Task<(GoogleCallbackResponse Response, string? RawRefreshToken, DateTimeOffset? RefreshExpiresAt)> HandleGoogleCallbackAsync(
        string code,
        string state,
        string codeVerifier,
        string redirectUri,
        string? role,
        IPAddress? ipAddress,
        string? userAgent,
        CancellationToken ct)
    {
        if (!string.IsNullOrWhiteSpace(role) && role is not ("STUDENT" or "TEACHER"))
            throw new BadRequestException("Chỉ được chọn vai trò Học sinh hoặc Giáo viên.");

        var cache = redis.GetDatabase();
        var rawPkce = await cache.StringGetDeleteAsync($"{PkcePrefix}{state}");
        if (rawPkce.IsNullOrEmpty)
            throw new UnauthorizedAppException("Invalid or expired OAuth state.", ErrorCode.InvalidOAuthState);

        var pkce = JsonSerializer.Deserialize<PkceSession>(rawPkce.ToString())
                   ?? throw new UnauthorizedAppException("Corrupted OAuth state.", ErrorCode.InvalidOAuthState);

        var googleUser = await googleVerifier.ExchangeAndVerifyAsync(
            code, codeVerifier, pkce.CodeChallenge, pkce.Nonce, redirectUri, ct);

        if (!googleUser.Email.EndsWith("@gmail.com", StringComparison.OrdinalIgnoreCase) &&
            !googleUser.Email.EndsWith("@googlemail.com", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Only @gmail.com or @googlemail.com accounts are allowed.");
        }

        var email = googleUser.Email.Trim().ToLowerInvariant();
        var user = await db.Users.FirstOrDefaultAsync(u => u.GoogleSub == googleUser.GoogleSub, ct)
                   ?? await db.Users.FirstOrDefaultAsync(u => u.Email == email, ct);
        if (user != null && user.GoogleSub != null && user.GoogleSub != googleUser.GoogleSub)
            throw DuplicateEmail();

        if (user is null)
        {
            if (string.IsNullOrWhiteSpace(role))
            {
                var registrationToken = Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
                var pending = new PendingGoogleRegistration(
                    googleUser.GoogleSub,
                    email,
                    googleUser.FullName,
                    googleUser.AvatarUrl);

                await cache.StringSetAsync(
                    $"{PendingGoogleRegPrefix}{ComputeSha256(registrationToken)}",
                    JsonSerializer.Serialize(pending),
                    PendingRegistrationTtl);

                return (new GoogleCallbackResponse(
                    Status: "ROLE_SELECTION_REQUIRED",
                    RequiresRoleSelection: true,
                    AccessToken: null,
                    ExpiresAt: null,
                    User: null,
                    RegistrationToken: registrationToken,
                    Email: email,
                    FullName: googleUser.FullName,
                    AvatarUrl: googleUser.AvatarUrl,
                    ExpiresInSeconds: (int)PendingRegistrationTtl.TotalSeconds), null, null);
            }

            user = new User
            {
                GoogleSub = googleUser.GoogleSub,
                Email = email,
                FullName = googleUser.FullName,
                AvatarUrl = googleUser.AvatarUrl,
                EmailVerified = true,
                SysRole = role,
                Status = "ACTIVE",
                LastLoginAt = DateTimeOffset.UtcNow
            };
            db.Users.Add(user);
        }
        else
        {
            if (user.Status == "LOCKED")
                throw new ForbiddenException("Your account has been locked.", ErrorCode.AccountLocked);

            user.GoogleSub ??= googleUser.GoogleSub;
            user.EmailVerified = true;
            user.FullName = googleUser.FullName;
            user.AvatarUrl = googleUser.AvatarUrl;
            user.LastLoginAt = DateTimeOffset.UtcNow;
            user.UpdatedAt = DateTimeOffset.UtcNow;
        }

        var (accessToken, accessExpires, rawRefresh, refreshExpires, _) = await IssueTokensAsync(
            user, Guid.NewGuid(), ipAddress, ct);

        await SaveAccountAsync(ct);
        await auditLogger.LogAsync(user.Id, "USER_LOGIN_GOOGLE", "USER", user.Id.ToString(), ipAddress, userAgent, null, ct);

        return (new GoogleCallbackResponse(
            Status: "AUTHENTICATED",
            RequiresRoleSelection: false,
            AccessToken: accessToken,
            ExpiresAt: accessExpires,
            User: ToDto(user),
            RegistrationToken: null,
            Email: null,
            FullName: null,
            AvatarUrl: null,
            ExpiresInSeconds: null), rawRefresh, refreshExpires);
    }

    public async Task<(AuthTokenResponse Response, string RawRefreshToken, DateTimeOffset RefreshExpiresAt)> CompleteGoogleRegistrationAsync(
        string registrationToken,
        string role,
        IPAddress? ipAddress,
        string? userAgent,
        CancellationToken ct)
    {
        if (role is not ("STUDENT" or "TEACHER"))
            throw new BadRequestException("Chỉ được chọn vai trò Học sinh hoặc Giáo viên.");

        if (string.IsNullOrWhiteSpace(registrationToken))
            throw new UnauthorizedAppException("Phiên đăng ký Google không hợp lệ hoặc đã hết hạn.", ErrorCode.InvalidOAuthState);

        var cache = redis.GetDatabase();
        var key = $"{PendingGoogleRegPrefix}{ComputeSha256(registrationToken.Trim())}";
        var rawPending = await cache.StringGetDeleteAsync(key);
        if (rawPending.IsNullOrEmpty)
            throw new UnauthorizedAppException("Phiên đăng ký Google không hợp lệ hoặc đã hết hạn.", ErrorCode.InvalidOAuthState);

        var pending = JsonSerializer.Deserialize<PendingGoogleRegistration>(rawPending.ToString())
                      ?? throw new UnauthorizedAppException("Phiên đăng ký Google bị lỗi.", ErrorCode.InvalidOAuthState);

        var email = pending.Email.Trim().ToLowerInvariant();
        if (!email.EndsWith("@gmail.com", StringComparison.OrdinalIgnoreCase) &&
            !email.EndsWith("@googlemail.com", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Only @gmail.com or @googlemail.com accounts are allowed.");
        }

        var existing = await db.Users.FirstOrDefaultAsync(u => u.GoogleSub == pending.GoogleSub, ct)
                       ?? await db.Users.FirstOrDefaultAsync(u => u.Email == email, ct);
        User user;
        if (existing != null)
        {
            if (existing.GoogleSub != null && existing.GoogleSub != pending.GoogleSub)
                throw DuplicateEmail();
            if (existing.Status == "LOCKED")
                throw new ForbiddenException("Your account has been locked.", ErrorCode.AccountLocked);

            existing.GoogleSub ??= pending.GoogleSub;
            existing.EmailVerified = true;
            existing.FullName = pending.FullName;
            existing.AvatarUrl = pending.AvatarUrl;
            existing.LastLoginAt = DateTimeOffset.UtcNow;
            existing.UpdatedAt = DateTimeOffset.UtcNow;
            user = existing;
        }
        else
        {
            user = new User
            {
                GoogleSub = pending.GoogleSub,
                Email = email,
                FullName = pending.FullName,
                AvatarUrl = pending.AvatarUrl,
                EmailVerified = true,
                SysRole = role,
                Status = "ACTIVE",
                LastLoginAt = DateTimeOffset.UtcNow
            };
            db.Users.Add(user);
        }

        var (accessToken, accessExpires, rawRefresh, refreshExpires, _) = await IssueTokensAsync(
            user, Guid.NewGuid(), ipAddress, ct);

        await SaveAccountAsync(ct);
        await auditLogger.LogAsync(user.Id, "USER_LOGIN_GOOGLE", "USER", user.Id.ToString(), ipAddress, userAgent,
            new { role = user.SysRole, via = "google_role_selection" }, ct);

        return (new AuthTokenResponse(accessToken, accessExpires, ToDto(user)), rawRefresh, refreshExpires);
    }

    public async Task CancelGoogleRegistrationAsync(string? registrationToken)
    {
        if (string.IsNullOrWhiteSpace(registrationToken))
            return;

        var cache = redis.GetDatabase();
        await cache.KeyDeleteAsync($"{PendingGoogleRegPrefix}{ComputeSha256(registrationToken.Trim())}");
    }

    public async Task<(AuthTokenResponse Response, string RawRefreshToken, DateTimeOffset RefreshExpiresAt)> DevLoginAsync(
        string email,
        string? fullName,
        string? sysRole,
        string? googleSub,
        IPAddress? ipAddress,
        CancellationToken ct)
    {
        var normalizedEmail = email.Trim().ToLowerInvariant();
        if (!normalizedEmail.EndsWith("@gmail.com") && !normalizedEmail.EndsWith("@googlemail.com"))
            throw new BadRequestException("DevLogin email must end with @gmail.com or @googlemail.com.");

        var sub = string.IsNullOrWhiteSpace(googleSub)
            ? $"dev:{normalizedEmail}"
            : googleSub.Trim();

        var user = await db.Users.FirstOrDefaultAsync(u => u.GoogleSub == sub || u.Email == normalizedEmail, ct);
        if (user is null)
        {
            user = new User
            {
                GoogleSub = sub,
                Email = normalizedEmail,
                FullName = string.IsNullOrWhiteSpace(fullName) ? normalizedEmail.Split('@')[0] : fullName.Trim(),
                SysRole = normalizedEmail switch
                {
                    "teacher@gmail.com" => "TEACHER",
                    "admin@gmail.com" => "ADMIN",
                    "student@gmail.com" or "student1@gmail.com" => "STUDENT",
                    _ => sysRole is "ADMIN" or "TEACHER" ? sysRole : "STUDENT"
                },
                Status = "ACTIVE",
                LastLoginAt = DateTimeOffset.UtcNow
            };
            db.Users.Add(user);
        }
        else
        {
            if (user.Status == "LOCKED")
                throw new ForbiddenException("Your account has been locked.", ErrorCode.AccountLocked);

            user.LastLoginAt = DateTimeOffset.UtcNow;
        }

        var (accessToken, accessExpires, rawRefresh, refreshExpires, _) = await IssueTokensAsync(
            user, Guid.NewGuid(), ipAddress, ct);

        await db.SaveChangesAsync(ct);
        return (new AuthTokenResponse(accessToken, accessExpires, ToDto(user)), rawRefresh, refreshExpires);
    }

    public async Task<(AuthTokenResponse Response, string RawRefreshToken, DateTimeOffset RefreshExpiresAt)> RefreshAsync(
        string rawRefreshToken,
        IPAddress? ipAddress,
        string? userAgent,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(rawRefreshToken))
            throw new UnauthorizedAppException("Missing refresh token.");

        var tokenHash = ComputeSha256(rawRefreshToken);
        var ownerId = await db.RefreshTokens.Where(t => t.TokenHash == tokenHash)
            .Select(t => (Guid?)t.UserId).SingleOrDefaultAsync(ct)
            ?? throw new UnauthorizedAppException("Invalid refresh token.");
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var user = await LockUserAsync(ownerId, ct) ?? throw new UnauthorizedAppException("User not found.");
        var existing = await db.RefreshTokens.FirstOrDefaultAsync(t => t.TokenHash == tokenHash, ct);
        if (existing is null)
            throw new UnauthorizedAppException("Invalid refresh token.");

        // Token reuse detection: if already rotated/revoked, revoke entire family!
        if (existing.ReplacedBy is not null || existing.RevokedAt is not null)
        {
            var familyTokens = await db.RefreshTokens
                .Where(t => t.FamilyId == existing.FamilyId && t.RevokedAt == null)
                .ToListAsync(ct);

            var now = DateTimeOffset.UtcNow;
            foreach (var t in familyTokens)
            {
                t.RevokedAt = now;
                t.UpdatedAt = now;
            }
            await db.SaveChangesAsync(ct);

            await tx.CommitAsync(ct);
            await auditLogger.LogAsync(
                existing.UserId,
                "TOKEN_REUSE_DETECTED",
                "REFRESH_TOKEN_FAMILY",
                existing.FamilyId.ToString(),
                ipAddress,
                userAgent,
                new { existing.Id },
                ct);

            throw new UnauthorizedAppException(
                "Refresh token reuse detected. Entire token family has been revoked.",
                ErrorCode.TokenReuseDetected);
        }

        if (existing.ExpiresAt <= DateTimeOffset.UtcNow)
            throw new UnauthorizedAppException("Refresh token has expired.");

        if (user.Status == "LOCKED")
            throw new ForbiddenException("Your account has been locked.", ErrorCode.AccountLocked);

        var (accessToken, accessExpires, newRawRefresh, refreshExpires, newTokenEntity) = await IssueTokensAsync(
            user, existing.FamilyId, ipAddress, ct);

        existing.ReplacedBy = newTokenEntity.Id;
        existing.RevokedAt = DateTimeOffset.UtcNow;
        existing.UpdatedAt = DateTimeOffset.UtcNow;

        await db.SaveChangesAsync(ct);

        await tx.CommitAsync(ct);
        return (new AuthTokenResponse(accessToken, accessExpires, ToDto(user)), newRawRefresh, refreshExpires);
    }

    public async Task LogoutAsync(string? rawRefreshToken, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(rawRefreshToken))
            return;

        var hash = ComputeSha256(rawRefreshToken);
        var token = await db.RefreshTokens.FirstOrDefaultAsync(t => t.TokenHash == hash, ct);
        if (token is null)
            return;

        var familyTokens = await db.RefreshTokens
            .Where(t => t.FamilyId == token.FamilyId && t.RevokedAt == null)
            .ToListAsync(ct);

        var now = DateTimeOffset.UtcNow;
        foreach (var t in familyTokens)
        {
            t.RevokedAt = now;
            t.UpdatedAt = now;
        }
        await db.SaveChangesAsync(ct);
    }

    private Task<(string AccessToken, DateTimeOffset AccessExpires, string RawRefresh, DateTimeOffset RefreshExpires, RefreshToken Entity)> IssueTokensAsync(
        User user,
        Guid familyId,
        IPAddress? ipAddress,
        CancellationToken ct)
    {
        var jwtSection = configuration.GetSection("Auth:Jwt");
        var signingKey = jwtSection["SigningKey"] ?? "CHANGE_ME_DEV_ONLY_SUPER_SECRET_KEY_AT_LEAST_32_CHARS";
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(signingKey));
        var creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);

        var now = DateTimeOffset.UtcNow;
        var accessExpires = now.AddMinutes(15);
        var refreshExpires = now.AddDays(7);
        var sessionId = Guid.NewGuid();

        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
            new(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new("sys_role", user.SysRole),
            new(ClaimTypes.Role, user.SysRole),
            new("sid", sessionId.ToString()),
            new(JwtRegisteredClaimNames.Email, user.Email)
        };

        var jwt = new JwtSecurityToken(
            issuer: jwtSection["Issuer"],
            audience: jwtSection["Audience"],
            claims: claims,
            notBefore: now.UtcDateTime,
            expires: accessExpires.UtcDateTime,
            signingCredentials: creds);

        var accessToken = new JwtSecurityTokenHandler().WriteToken(jwt);

        var rawRefresh = Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
        var refreshEntity = new RefreshToken
        {
            UserId = user.Id,
            TokenHash = ComputeSha256(rawRefresh),
            FamilyId = familyId,
            ExpiresAt = refreshExpires,
            CreatedByIp = ipAddress
        };
        db.RefreshTokens.Add(refreshEntity);

        return Task.FromResult((accessToken, accessExpires, rawRefresh, refreshExpires, refreshEntity));
    }

    public static string ComputeSha256(string input)
        => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();

    public static AuthUserDto ToDto(User u)
        => new(u.Id, u.Email, u.FullName, u.AvatarUrl, u.SysRole, u.Status,
            !string.IsNullOrEmpty(u.PasswordHash), !string.IsNullOrEmpty(u.GoogleSub), u.LastLoginAt, u.CreatedAt);

    private sealed record PkceSession(string CodeChallenge, string Nonce);
    private sealed record PendingGoogleRegistration(string GoogleSub, string Email, string FullName, string? AvatarUrl);
}
