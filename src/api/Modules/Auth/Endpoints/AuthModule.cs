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
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Modules.Auth.Application;
using Modules.Auth.Infrastructure;
using Shared.Kernel.Authorization;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Interactions;
using Shared.Kernel.Results;
using StackExchange.Redis;

namespace Modules.Auth;

public sealed record PkceStartRequest(string CodeChallenge);
public sealed record GoogleCallbackRequest(string Code, string State, string CodeVerifier, string RedirectUri, string? Role = null);
public sealed record CompleteGoogleRegistrationRequest(string RegistrationToken, string Role);
public sealed record CancelGoogleRegistrationRequest(string? RegistrationToken);
public sealed record DevLoginRequest(string Email, string? FullName, string? SysRole, string? GoogleSub);
public sealed record UpdateProfileRequest(string FullName, string? AvatarUrl, string? Email = null, string? GoogleSub = null, string? SysRole = null);
public sealed record UpdateUserStatusRequest(string Status);
public sealed record UpdateUserRoleRequest(string Role);
public static class AuthModule
{
    private const string RefreshCookieName = "refresh_token";
    private const string AvatarUrlPrefix = "/api/v1/users/avatars/";
    private const long MaxAvatarBytes = 5L * 1024 * 1024;
    private const string InvalidAvatarMessage = "Chỉ chấp nhận ảnh JPG, PNG hoặc WebP (tối đa 5 MB).";

    public static IServiceCollection AddAuthModule(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddSingleton<AiSystemConfig>();
        services.AddDbContext<AuthDbContext>((sp, options) =>
        {
            options.UseNpgsql(configuration.GetConnectionString("DefaultConnection"))
                   .UseSnakeCaseNamingConvention();
        });

        services.AddHttpClient("GoogleOAuth", client =>
        {
            client.Timeout = TimeSpan.FromSeconds(15);
        });
        services.AddScoped<IGoogleOAuthVerifier, GoogleOAuthVerifier>();
        services.AddScoped<AuthService>();
        services.TryAddSingleton<ISmtpMailTransport, SystemSmtpMailTransport>();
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
        var rateLimitPrefix = ResolveRateLimitPrefix(config, env);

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

        authGroup.MapPost("/change-password", async (ChangePasswordRequest req, HttpContext http,
            AuthService service, IConnectionMultiplexer redis, CancellationToken ct) =>
        {
            var userId = http.User.GetUserId();
            await LimitAsync(http, redis, rateLimitPrefix, $"change-password:{userId}");
            await service.ChangePasswordAsync(userId, req, http.Connection.RemoteIpAddress, ct);
            return Results.Ok(new { message = "Đã cập nhật mật khẩu." });
        }).RequireAuthorization(PolicyNames.RequireUser);

        authGroup.MapPost("/register", async (RegisterRequest req, HttpContext http, AuthService service,
            IConnectionMultiplexer redis, CancellationToken ct) =>
        {
            await LimitAsync(http, redis, rateLimitPrefix, "register");
            var (response, refresh, expires) = await service.RegisterAsync(req, http.Connection.RemoteIpAddress, ct);
            SetRefreshCookie(http, refresh, expires, true);
            return Results.Created("/api/v1/users/me", response);
        });

        authGroup.MapPost("/login", async (LoginRequest req, HttpContext http, AuthService service,
            IConnectionMultiplexer redis, CancellationToken ct) =>
        {
            await LimitAsync(http, redis, rateLimitPrefix, "password");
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
            var ipStr = ResolveGoogleRateLimitIp(http, env);
            await EnforceFixedWindowRateLimitAsync(
                redis,
                $"{rateLimitPrefix}ratelimit:login:{ipStr}",
                10,
                "Too many login attempts from this IP. Limit is 10 per minute.");

            var ip = http.Connection.RemoteIpAddress;
            var ua = http.Request.Headers.UserAgent.ToString();
            var (res, rawRefresh, refreshExp) = await authService.HandleGoogleCallbackAsync(
                req.Code, req.State, req.CodeVerifier, req.RedirectUri, req.Role, ip, ua, ct);

            if (!res.RequiresRoleSelection && rawRefresh is not null && refreshExp is not null)
                SetRefreshCookie(http, rawRefresh, refreshExp.Value, !env.IsDevelopment());
            return Results.Ok(res);
        });

        authGroup.MapPost("/google/complete", async (
            CompleteGoogleRegistrationRequest req,
            HttpContext http,
            AuthService authService,
            IConnectionMultiplexer redis,
            CancellationToken ct) =>
        {
            var ipStr = ResolveGoogleRateLimitIp(http, env);
            await EnforceFixedWindowRateLimitAsync(
                redis,
                $"{rateLimitPrefix}ratelimit:google-complete:{ipStr}",
                10,
                "Vui lòng thử lại sau một phút.");

            var ip = http.Connection.RemoteIpAddress;
            var ua = http.Request.Headers.UserAgent.ToString();
            var (res, rawRefresh, refreshExp) = await authService.CompleteGoogleRegistrationAsync(
                req.RegistrationToken, req.Role, ip, ua, ct);

            SetRefreshCookie(http, rawRefresh, refreshExp, !env.IsDevelopment());
            return Results.Ok(res);
        });

        authGroup.MapPost("/google/cancel", async (
            CancelGoogleRegistrationRequest req,
            AuthService authService) =>
        {
            await authService.CancelGoogleRegistrationAsync(req.RegistrationToken);
            return Results.NoContent();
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
            IObjectStorageService storage,
            CancellationToken ct) =>
        {
            if (req.Email is not null || req.GoogleSub is not null || req.SysRole is not null)
                throw new ForbiddenException("Cannot modify email, google_sub, or sys_role.");

            var fullName = req.FullName?.Trim();
            if (fullName is not { Length: >= 2 and <= 100 })
                throw new BadRequestException("Họ và tên cần từ 2 đến 100 ký tự.", "INVALID_FULL_NAME");
            var avatar = string.IsNullOrWhiteSpace(req.AvatarUrl) ? null : req.AvatarUrl.Trim();
            if (avatar is not null && (avatar.Length > 512 ||
                (!avatar.StartsWith("/avatars/", StringComparison.Ordinal) &&
                 !avatar.StartsWith(AvatarUrlPrefix, StringComparison.Ordinal) &&
                 (!Uri.TryCreate(avatar, UriKind.Absolute, out var url) || url.Scheme is not ("https" or "http")))))
                throw new BadRequestException("Đường dẫn ảnh đại diện không hợp lệ.", "INVALID_AVATAR_URL");

            var userId = http.User.GetUserId();
            var user = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct)
                       ?? throw new NotFoundException("User not found.");

            var previousAvatarUrl = user.AvatarUrl;
            user.FullName = fullName;
            user.AvatarUrl = avatar;
            user.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync(ct);

            if (!string.Equals(previousAvatarUrl, avatar, StringComparison.Ordinal)
                && TryExtractInternalAvatarKey(previousAvatarUrl, out var oldObjectKey))
            {
                await storage.DeleteObjectAsync(oldObjectKey, ct);
            }

            return Results.Ok(AuthService.ToDto(user));
        });

        usersGroup.MapPost("/me/avatar", async (
            HttpRequest request,
            HttpContext http,
            AuthDbContext db,
            IObjectStorageService storage,
            CancellationToken ct) =>
        {
            if (!request.HasFormContentType)
                throw new BadRequestException(InvalidAvatarMessage, ErrorCode.InvalidFileFormat);

            var form = await request.ReadFormAsync(ct);
            var file = form.Files.GetFile("file") ?? form.Files.FirstOrDefault();
            if (file is null || file.Length <= 0 || file.Length > MaxAvatarBytes)
                throw new BadRequestException(InvalidAvatarMessage, ErrorCode.InvalidFileFormat);

            var ext = Path.GetExtension(file.FileName ?? string.Empty).Trim().ToLowerInvariant();
            if (ext is not (".jpg" or ".jpeg" or ".png" or ".webp"))
                throw new BadRequestException(InvalidAvatarMessage, ErrorCode.InvalidFileFormat);

            using var ms = new MemoryStream();
            await file.CopyToAsync(ms, ct);
            var bytes = ms.ToArray();
            if (bytes.Length == 0 || bytes.Length > MaxAvatarBytes
                || !FileFormatValidator.HasValidMagicBytesForExtension(ext, bytes, file.ContentType))
            {
                throw new BadRequestException(InvalidAvatarMessage, ErrorCode.InvalidFileFormat);
            }

            var (canonicalExt, mimeType) = ext switch
            {
                ".png" => (".png", "image/png"),
                ".webp" => (".webp", "image/webp"),
                _ => (".jpg", "image/jpeg")
            };

            var userId = http.User.GetUserId();
            var user = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct)
                       ?? throw new NotFoundException("User not found.");

            var fileName = $"{userId:N}_{Guid.NewGuid():N}{canonicalExt}";
            var objectKey = $"avatars/{fileName}";
            await storage.PutRawBytesAsync(objectKey, bytes, mimeType, ct);

            var previousAvatarUrl = user.AvatarUrl;
            user.AvatarUrl = $"{AvatarUrlPrefix}{fileName}";
            user.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync(ct);

            if (TryExtractInternalAvatarKey(previousAvatarUrl, out var oldObjectKey)
                && !string.Equals(oldObjectKey, objectKey, StringComparison.Ordinal))
            {
                await storage.DeleteObjectAsync(oldObjectKey, ct);
            }

            return Results.Ok(AuthService.ToDto(user));
        }).DisableAntiforgery();

        endpoints.MapGet("/api/v1/users/avatars/{fileName}", async (
            string fileName,
            HttpContext http,
            IObjectStorageService storage,
            CancellationToken ct) =>
        {
            if (!IsSafeAvatarFileName(fileName))
                return Results.BadRequest(new { errorCode = ErrorCode.InvalidFileFormat, message = "Tên tệp ảnh đại diện không hợp lệ." });

            var loaded = await storage.TryReadBytesAsync($"avatars/{fileName}", ct);
            if (loaded is null)
                return Results.NotFound();

            var contentType = loaded.Value.ContentType;
            if (string.IsNullOrWhiteSpace(contentType) || contentType == "application/octet-stream")
            {
                contentType = Path.GetExtension(fileName).ToLowerInvariant() switch
                {
                    ".png" => "image/png",
                    ".webp" => "image/webp",
                    _ => "image/jpeg"
                };
            }

            http.Response.Headers["X-Content-Type-Options"] = "nosniff";
            http.Response.Headers["Cache-Control"] = "public, max-age=86400";
            return Results.File(loaded.Value.Content, contentType);
        }).WithTags("Users");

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

        adminGroup.MapPatch("/users/{userId:guid}/role", async (
            Guid userId,
            UpdateUserRoleRequest req,
            HttpContext http,
            AuthDbContext db,
            IConnectionMultiplexer redis,
            IAuditLogger auditLogger,
            CancellationToken ct) =>
        {
            var adminId = http.User.GetUserId();
            if (adminId == userId)
                throw new BadRequestException("Không thể tự thay đổi vai trò của tài khoản quản trị đang đăng nhập.");

            var role = (req.Role ?? string.Empty).Trim().ToUpperInvariant();
            if (role is not (SystemRoles.Student or SystemRoles.Teacher))
                throw new BadRequestException("Chỉ có thể chuyển đổi vai trò giữa Học sinh và Giáo viên.");

            var target = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct)
                         ?? throw new NotFoundException("User not found.");

            if (string.Equals(target.SysRole, SystemRoles.Admin, StringComparison.OrdinalIgnoreCase))
                throw new BadRequestException("Không thể thay đổi vai trò của tài khoản quản trị viên.");

            if (string.Equals(target.SysRole, role, StringComparison.OrdinalIgnoreCase))
                return Results.Ok(AuthService.ToDto(target));

            var oldRole = target.SysRole;
            var now = DateTimeOffset.UtcNow;
            target.SysRole = role;
            target.UpdatedAt = now;

            var tokens = await db.RefreshTokens
                .Where(t => t.UserId == userId && t.RevokedAt == null)
                .ToListAsync(ct);
            foreach (var t in tokens)
            {
                t.RevokedAt = now;
                t.UpdatedAt = now;
            }

            await db.SaveChangesAsync(ct);
            await redis.GetDatabase().StringSetAsync($"user:role:{userId}", role, TimeSpan.FromMinutes(20));

            await auditLogger.LogAsync(
                adminId,
                "USER_ROLE_CHANGED",
                "USER",
                userId.ToString(),
                http.Connection.RemoteIpAddress,
                http.Request.Headers.UserAgent.ToString(),
                new { oldRole, newRole = role },
                ct);

            return Results.Ok(AuthService.ToDto(target));
        });

        adminGroup.MapGet("/ai-config", async (AiSystemConfig config) => Results.Ok(await config.ReadAsync()));

        adminGroup.MapPatch("/ai-config", async (
            AiSystemConfigDto req,
            HttpContext http,
            AiSystemConfig config,
            IAuditLogger auditLogger,
            CancellationToken ct) =>
        {
            if (req.Gap < 0 || req.Strong > 1 || req.Gap >= req.Strong)
                throw new BadRequestException("Cần 0 ≤ ngưỡng yếu < ngưỡng mạnh ≤ 1.");
            if (req.DefaultDailyQuota is < 1 or > 1000)
                throw new BadRequestException("Hạn mức mỗi ngày phải từ 1 đến 1000.");
            req = await config.SaveAsync(req);
            await auditLogger.LogAsync(http.User.GetUserId(), "AI_CONFIG_UPDATED", "SYSTEM_CONFIG", "ai:system_config",
                http.Connection.RemoteIpAddress, metadata: req, ct: ct);
            return Results.Ok(req);
        });

        adminGroup.MapGet("/audit-logs", async (string? action, int? page, int? pageSize, AuthDbContext db, CancellationToken ct) =>
        {
            var p = Math.Max(1, page ?? 1);
            var ps = pageSize is > 0 ? Math.Min(pageSize.Value, 200) : 50;
            var query = db.AuditLogs.AsNoTracking();
            if (!string.IsNullOrWhiteSpace(action))
                query = query.Where(l => l.Action.Contains(action.Trim().ToUpper()));
            var logs = await (
                from log in query
                join user in db.Users on log.ActorUserId equals user.Id into actors
                from actor in actors.DefaultIfEmpty()
                orderby log.CreatedAt descending, log.Id descending
                select new
                {
                    log.Id, log.ActorUserId, log.Action, log.TargetType, log.TargetId, log.Metadata,
                    log.CreatedAt, log.UserAgent, ipAddress = log.IpAddress == null ? null : log.IpAddress.ToString(),
                    actorName = log.ActorUserId == null ? "Hệ thống" : actor == null ? "Tài khoản đã xóa" : actor.FullName,
                    actorEmail = actor == null ? null : actor.Email,
                    meta = log.Metadata
                }).Skip((p - 1) * ps).Take(ps).ToListAsync(ct);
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

    private static string ResolveRateLimitPrefix(IConfiguration config, IHostEnvironment env) =>
        !env.IsProduction() ? (config["Auth:RateLimitKeyPrefix"] ?? string.Empty) : string.Empty;

    private static string ResolveGoogleRateLimitIp(HttpContext http, IHostEnvironment env) =>
        http.Connection.RemoteIpAddress?.ToString()
        ?? (env.IsDevelopment() ? http.Request.Headers["X-Forwarded-For"].FirstOrDefault() : null)
        ?? "local";

    private static Task LimitAsync(HttpContext http, IConnectionMultiplexer redis, string rateLimitPrefix, string route)
    {
        var key = $"{rateLimitPrefix}ratelimit:{route}:{http.Connection.RemoteIpAddress}";
        return EnforceFixedWindowRateLimitAsync(redis, key, 10, "Vui lòng thử lại sau một phút.");
    }

    private static async Task EnforceFixedWindowRateLimitAsync(
        IConnectionMultiplexer redis,
        string rateKey,
        int limit,
        string errorMessage)
    {
        const string script =
            "local n=redis.call('INCR',KEYS[1]); if n==1 or redis.call('TTL',KEYS[1])<0 then redis.call('EXPIRE',KEYS[1],60) end; return n";
        if ((long)await redis.GetDatabase().ScriptEvaluateAsync(script, [rateKey]) > limit)
            throw new RateLimitException(errorMessage);
    }

    private static bool IsSafeAvatarFileName(string? fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName) || fileName.Length > 128)
            return false;
        if (fileName.Contains("..", StringComparison.Ordinal)
            || fileName.Contains('/')
            || fileName.Contains('\\'))
        {
            return false;
        }
        var ext = Path.GetExtension(fileName).ToLowerInvariant();
        if (ext is not (".jpg" or ".jpeg" or ".png" or ".webp"))
            return false;
        foreach (var ch in fileName)
        {
            if (!(char.IsAsciiLetterOrDigit(ch) || ch is '.' or '_' or '-'))
                return false;
        }
        return true;
    }

    private static bool TryExtractInternalAvatarKey(string? avatarUrl, out string objectKey)
    {
        objectKey = string.Empty;
        if (string.IsNullOrWhiteSpace(avatarUrl)
            || !avatarUrl.StartsWith(AvatarUrlPrefix, StringComparison.Ordinal))
        {
            return false;
        }
        var fileName = avatarUrl[AvatarUrlPrefix.Length..];
        if (!IsSafeAvatarFileName(fileName))
            return false;
        objectKey = $"avatars/{fileName}";
        return true;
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
