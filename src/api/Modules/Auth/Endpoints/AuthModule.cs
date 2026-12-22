using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Modules.Auth.Application;
using Modules.Auth.Infrastructure;
using Shared.Kernel.Authorization;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using StackExchange.Redis;

namespace Modules.Auth;

public sealed record PkceStartRequest(string CodeChallenge);
public sealed record GoogleCallbackRequest(string Code, string State, string CodeVerifier, string RedirectUri, string? Role = null);
public sealed record DevLoginRequest(string Email, string? FullName, string? SysRole, string? GoogleSub);
public sealed record UpdateProfileRequest(string FullName, string? AvatarUrl, string? Email = null, string? GoogleSub = null, string? SysRole = null);
public sealed record UpdateUserStatusRequest(string Status);
public sealed record AiSystemConfigDto(bool Enabled, string Model, int DefaultDailyQuota, double Temperature,
    [property: System.Text.Json.Serialization.JsonPropertyName("mastery_gap_threshold")] double Gap = 0.50,
    [property: System.Text.Json.Serialization.JsonPropertyName("mastery_strong_threshold")] double Strong = 0.80,
    [property: System.Text.Json.Serialization.JsonPropertyName("ai_auto_approve")] bool AutoApprove = false);

public static class AuthModule
{
    private const string RefreshCookieName = "refresh_token";

    public static IServiceCollection AddAuthModule(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddDbContext<AuthDbContext>((sp, options) =>
        {
            options.UseNpgsql(configuration.GetConnectionString("DefaultConnection"))
                   .UseSnakeCaseNamingConvention();
        });

        services.AddHttpClient("GoogleOAuth");
        services.AddScoped<IGoogleOAuthVerifier, GoogleOAuthVerifier>();
        services.AddScoped<AuthService>();
        services.AddSingleton<ResetEmailSender>();
        services.AddSingleton<IEmailSender>(sp => sp.GetRequiredService<ResetEmailSender>());
        services.AddHostedService(sp => sp.GetRequiredService<ResetEmailSender>());
        services.AddScoped<IAuditLogger, AuditAndNotificationService>();
        services.AddScoped<INotificationSender, AuditAndNotificationService>();

        return services;
    }

    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var env = endpoints.ServiceProvider.GetRequiredService<IHostEnvironment>();
        var config = endpoints.ServiceProvider.GetRequiredService<IConfiguration>();

        var authGroup = endpoints.MapGroup("/api/v1/auth").WithTags("Auth");

        authGroup.MapPost("/forgot-password", async (ForgotPasswordRequest req, HttpContext http,
            AuthService service, IEmailSender sender, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            return TypedResults.Ok(await service.ForgotAsync(req, http.Connection.RemoteIpAddress, sender, ct));
        });

        authGroup.MapPost("/reset-password", async (ResetPasswordRequest req, HttpContext http,
            AuthService service, CancellationToken ct) =>
        {
            await service.ResetAsync(req, http.Connection.RemoteIpAddress, ct);
            return Results.Ok(new { message = "Đặt lại mật khẩu thành công." });
        });

        authGroup.MapPost("/register", async (RegisterRequest req, HttpContext http, AuthService service,
            IConnectionMultiplexer redis, CancellationToken ct) =>
        {
            await LimitAsync(http, redis, "register");
            var (response, refresh, expires) = await service.RegisterAsync(req, http.Connection.RemoteIpAddress, ct);
            SetRefreshCookie(http, refresh, expires, true);
            return Results.Created("/api/v1/users/me", response);
        });

        authGroup.MapPost("/login", async (LoginRequest req, HttpContext http, AuthService service,
            IConnectionMultiplexer redis, CancellationToken ct) =>
        {
            await LimitAsync(http, redis, "password");
            var (response, refresh, expires) = await service.LoginAsync(req, http.Connection.RemoteIpAddress, ct);
            SetRefreshCookie(http, refresh, expires, true);
            return Results.Ok(response);
        });

        authGroup.MapPost("/google/start", async (PkceStartRequest req, AuthService authService, CancellationToken ct) =>
            Results.Ok(await authService.StartGooglePkceAsync(req.CodeChallenge, ct)));

        authGroup.MapPost("/google/callback", async (
            GoogleCallbackRequest req,
            HttpContext http,
            AuthService authService,
            IConnectionMultiplexer redis,
            CancellationToken ct) =>
        {
            var ipStr = http.Request.Headers["X-Forwarded-For"].FirstOrDefault()
                        ?? http.Connection.RemoteIpAddress?.ToString()
                        ?? "local";
            var rateKey = $"ratelimit:login:{ipStr}";
            var dbRedis = redis.GetDatabase();
            var attempts = await dbRedis.StringIncrementAsync(rateKey);
            if (attempts == 1)
                await dbRedis.KeyExpireAsync(rateKey, TimeSpan.FromMinutes(1));
            if (attempts > 10)
                throw new RateLimitException("Too many login attempts from this IP. Limit is 10 per minute.");

            var ip = http.Connection.RemoteIpAddress;
            var ua = http.Request.Headers.UserAgent.ToString();
            var (res, rawRefresh, refreshExp) = await authService.HandleGoogleCallbackAsync(
                req.Code, req.State, req.CodeVerifier, req.RedirectUri, req.Role, ip, ua, ct);

            SetRefreshCookie(http, rawRefresh, refreshExp, !env.IsDevelopment());
            return Results.Ok(res);
        });

        authGroup.MapPost("/refresh", async (HttpContext http, AuthService authService, CancellationToken ct) =>
        {
            var rawRefresh = http.Request.Cookies[RefreshCookieName]
                             ?? http.Request.Headers["X-Refresh-Token"].FirstOrDefault();

            var ip = http.Connection.RemoteIpAddress;
            var ua = http.Request.Headers.UserAgent.ToString();
            var (res, newRawRefresh, refreshExp) = await authService.RefreshAsync(rawRefresh ?? "", ip, ua, ct);

            SetRefreshCookie(http, newRawRefresh, refreshExp, true);
            return Results.Ok(res);
        });

        authGroup.MapPost("/logout", async (HttpContext http, AuthService authService, CancellationToken ct) =>
        {
            var rawRefresh = http.Request.Cookies[RefreshCookieName];
            await authService.LogoutAsync(rawRefresh, ct);
            http.Response.Cookies.Delete(RefreshCookieName, new CookieOptions
            {
                HttpOnly = true,
                Secure = !env.IsDevelopment(),
                SameSite = SameSiteMode.Strict,
                Path = "/api/v1/auth"
            });
            return Results.NoContent();
        });

        if (!env.IsProduction() && config.GetValue<bool>("Auth:EnableDevAuth"))
        {
            authGroup.MapPost("/dev-login", async (
                DevLoginRequest req,
                HttpContext http,
                AuthService authService,
                CancellationToken ct) =>
            {
                var (res, rawRefresh, refreshExp) = await authService.DevLoginAsync(
                    req.Email, req.FullName, req.SysRole, req.GoogleSub, http.Connection.RemoteIpAddress, ct);
                SetRefreshCookie(http, rawRefresh, refreshExp, !env.IsDevelopment());
                return Results.Ok(res);
            });
        }

        // Users & Admin
        var usersGroup = endpoints.MapGroup("/api/v1/users").WithTags("Users").RequireAuthorization(PolicyNames.RequireUser);

        usersGroup.MapGet("/me", async (HttpContext http, AuthDbContext db, CancellationToken ct) =>
        {
            var userId = http.User.GetUserId();
            var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId, ct)
                       ?? throw new NotFoundException("User not found.");
            return Results.Ok(AuthService.ToDto(user));
        });

        usersGroup.MapPatch("/me", async (
            UpdateProfileRequest req,
            HttpContext http,
            AuthDbContext db,
            CancellationToken ct) =>
        {
            if (req.Email is not null || req.GoogleSub is not null || req.SysRole is not null)
                throw new ForbiddenException("Cannot modify email, google_sub, or sys_role.");

            if (string.IsNullOrWhiteSpace(req.FullName))
                throw new BadRequestException("full_name is required.");

            var userId = http.User.GetUserId();
            var user = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct)
                       ?? throw new NotFoundException("User not found.");

            user.FullName = req.FullName.Trim();
            user.AvatarUrl = req.AvatarUrl;
            user.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync(ct);

            return Results.Ok(AuthService.ToDto(user));
        });

        var adminGroup = endpoints.MapGroup("/api/v1/admin").WithTags("Admin").RequireAuthorization(PolicyNames.RequireAdmin);

        adminGroup.MapGet("/users", async (string? status, string? role, string? search, int page, int pageSize, AuthDbContext db, CancellationToken ct) =>
        {
            var p = Math.Max(1, page);
            var ps = Math.Clamp(pageSize <= 0 ? 20 : pageSize, 1, 100);
            var query = db.Users.AsNoTracking().AsQueryable();
            if (!string.IsNullOrWhiteSpace(status))
                query = query.Where(u => u.Status == status);

            if (!string.IsNullOrWhiteSpace(role)) query = query.Where(u => u.SysRole == role);
            if (!string.IsNullOrWhiteSpace(search))
            {
                var term = search.Trim().ToLowerInvariant();
                query = query.Where(u => u.FullName.ToLower().Contains(term) || u.Email.ToLower().Contains(term));
            }
            var total = await query.CountAsync(ct);
            var items = await query
                .OrderByDescending(u => u.CreatedAt)
                .Skip((p - 1) * ps)
                .Take(ps)
                .Select(u => AuthService.ToDto(u))
                .ToListAsync(ct);

            return Results.Ok(new { total, page = p, pageSize = ps, items });
        });

        adminGroup.MapPatch("/users/{userId:guid}/status", async (
            Guid userId,
            UpdateUserStatusRequest req,
            HttpContext http,
            AuthDbContext db,
            IConnectionMultiplexer redis,
            IAuditLogger auditLogger,
            CancellationToken ct) =>
        {
            var adminId = http.User.GetUserId();
            if (adminId == userId)
                throw new BadRequestException("Admin cannot lock or modify own account status.");

            var status = req.Status.Trim().ToUpperInvariant();
            if (status is not ("ACTIVE" or "LOCKED"))
                throw new BadRequestException("status must be ACTIVE or LOCKED.");

            var target = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct)
                         ?? throw new NotFoundException("User not found.");

            var oldStatus = target.Status;
            target.Status = status;
            target.UpdatedAt = DateTimeOffset.UtcNow;

            if (status == "LOCKED")
            {
                var now = DateTimeOffset.UtcNow;
                var tokens = await db.RefreshTokens
                    .Where(t => t.UserId == userId && t.RevokedAt == null)
                    .ToListAsync(ct);
                foreach (var t in tokens)
                {
                    t.RevokedAt = now;
                    t.UpdatedAt = now;
                }
                await redis.GetDatabase().StringSetAsync($"user:locked:{userId}", "1");
            }
            else
            {
                await redis.GetDatabase().KeyDeleteAsync($"user:locked:{userId}");
            }

            await db.SaveChangesAsync(ct);
            await auditLogger.LogAsync(
                adminId,
                $"USER_STATUS_{status}",
                "USER",
                userId.ToString(),
                http.Connection.RemoteIpAddress,
                http.Request.Headers.UserAgent.ToString(),
                new { oldStatus, newStatus = status },
                ct);

            return Results.Ok(AuthService.ToDto(target));
        });

        adminGroup.MapGet("/ai-config", async (IConnectionMultiplexer redis) =>
        {
            var raw = await redis.GetDatabase().StringGetAsync("ai:system_config");
            var cfg = raw.IsNullOrEmpty
                ? new AiSystemConfigDto(true, "gemini-2.5-flash", 50, 0.2)
                : JsonSerializer.Deserialize<AiSystemConfigDto>(raw.ToString())!;
            return Results.Ok(cfg);
        });

        adminGroup.MapPatch("/ai-config", async (
            AiSystemConfigDto req,
            HttpContext http,
            IConnectionMultiplexer redis,
            IAuditLogger auditLogger,
            CancellationToken ct) =>
        {
            if (req.Gap < 0 || req.Strong > 1 || req.Gap >= req.Strong)
                throw new BadRequestException("Cần 0 ≤ ngưỡng yếu < ngưỡng mạnh ≤ 1.");
            await redis.GetDatabase().StringSetAsync("ai:system_config", JsonSerializer.Serialize(req));
            await auditLogger.LogAsync(http.User.GetUserId(), "AI_CONFIG_UPDATED", "SYSTEM_CONFIG", "ai:system_config",
                http.Connection.RemoteIpAddress, metadata: req, ct: ct);
            return Results.Ok(req);
        });

        adminGroup.MapGet("/audit-logs", async (string? action, int page, int pageSize, AuthDbContext db, CancellationToken ct) =>
        {
            var p = Math.Max(1, page);
            var ps = Math.Clamp(pageSize <= 0 ? 50 : pageSize, 1, 200);
            var query = db.AuditLogs.AsNoTracking();
            if (!string.IsNullOrWhiteSpace(action))
                query = query.Where(l => l.Action.Contains(action.Trim().ToUpper()));
            var logs = await query
                .OrderByDescending(l => l.CreatedAt)
                .Skip((p - 1) * ps)
                .Take(ps)
                .ToListAsync(ct);
            return Results.Ok(logs);
        });

        // In-App Notifications & SSE Stream
        var notifGroup = endpoints.MapGroup("/api/v1/notifications")
            .WithTags("Notifications")
            .RequireAuthorization(PolicyNames.RequireUser);

        notifGroup.MapGet("/", async (HttpContext http, AuthDbContext db, CancellationToken ct) =>
        {
            var userId = http.User.GetUserId();
            var items = await db.Notifications.AsNoTracking()
                .Where(n => n.UserId == userId)
                .OrderByDescending(n => n.CreatedAt)
                .Take(50)
                .ToListAsync(ct);
            return Results.Ok(items);
        });

        notifGroup.MapPatch("/{notificationId:guid}/read", async (
            Guid notificationId,
            HttpContext http,
            AuthDbContext db,
            CancellationToken ct) =>
        {
            var userId = http.User.GetUserId();
            var notif = await db.Notifications.FirstOrDefaultAsync(n => n.Id == notificationId, ct)
                        ?? throw new NotFoundException("Notification not found.");
            if (notif.UserId != userId)
                throw new ForbiddenException();

            notif.IsRead = true;
            notif.ReadAt = DateTimeOffset.UtcNow;
            notif.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync(ct);
            return Results.Ok(notif);
        });

        notifGroup.MapGet("/stream", async (
            HttpContext http,
            IConnectionMultiplexer redis,
            CancellationToken ct) =>
        {
            var userId = http.User.GetUserId();
            http.Response.Headers.ContentType = "text/event-stream";
            http.Response.Headers.CacheControl = "no-cache";
            http.Response.Headers.Connection = "keep-alive";

            try
            {
                await foreach (var payload in StreamUserNotificationsAsync(userId, redis, ct))
                {
                    await http.Response.WriteAsync($"event: notification\ndata: {payload}\n\n", ct);
                    await http.Response.Body.FlushAsync(ct);
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                // Normal SSE client disconnect
            }
        });

        return endpoints;
    }

    private static async IAsyncEnumerable<string> StreamUserNotificationsAsync(
        Guid userId,
        IConnectionMultiplexer redis,
        [EnumeratorCancellation] CancellationToken ct)
    {
        var channel = Channel.CreateUnbounded<string>();
        var sub = redis.GetSubscriber();
        var redisChannel = RedisChannel.Literal($"notif:{userId}");

        await sub.SubscribeAsync(redisChannel, (_, msg) =>
        {
            if (!msg.IsNullOrEmpty)
                channel.Writer.TryWrite(msg.ToString());
        });

        // Emit immediate connected heartbeat so SSE clients confirm stream ready
        yield return JsonSerializer.Serialize(new { type = "CONNECTED", userId });

        try
        {
            while (await channel.Reader.WaitToReadAsync(ct))
            {
                while (channel.Reader.TryRead(out var item))
                    yield return item;
            }
        }
        finally
        {
            await sub.UnsubscribeAsync(redisChannel);
        }
    }

    private static async Task LimitAsync(HttpContext http, IConnectionMultiplexer redis, string route)
    {
        var key = $"ratelimit:{route}:{http.Connection.RemoteIpAddress}";
        const string script = "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n";
        if ((long)await redis.GetDatabase().ScriptEvaluateAsync(script, [key]) > 10)
            throw new RateLimitException("Vui lòng thử lại sau một phút.");
    }

    private static void SetRefreshCookie(HttpContext http, string rawRefresh, DateTimeOffset expiresAt, bool secure)
    {
        http.Response.Cookies.Append(RefreshCookieName, rawRefresh, new CookieOptions
        {
            HttpOnly = true,
            Secure = secure,
            SameSite = SameSiteMode.Strict,
            Expires = expiresAt,
            Path = "/api/v1/auth"
        });
    }
}
