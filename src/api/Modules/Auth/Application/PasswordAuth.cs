using System.Net;
using FluentValidation;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Modules.Auth.Domain;
using Npgsql;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Results;

namespace Modules.Auth.Application;

public sealed record RegisterRequest(string FullName, string Email, string Password, string Role);
public sealed record ChangePasswordRequest(string CurrentPassword, string NewPassword);
public sealed record LoginRequest(string Email, string Password);

internal sealed class RegisterValidator : AbstractValidator<RegisterRequest>
{
    public RegisterValidator()
    {
        RuleFor(r => r.FullName).NotEmpty().Length(2, 100);
        RuleFor(r => r.Email).NotEmpty().EmailAddress().Must(email =>
            System.Net.Mail.MailAddress.TryCreate(email, out var address)
            && address.Address == email && !email.Any(char.IsWhiteSpace));
        RuleFor(r => r.Password).NotEmpty().MinimumLength(8);
        RuleFor(r => r.Role).Must(role => role is "STUDENT" or "TEACHER")
            .WithMessage("Chỉ được chọn Giáo viên hoặc Học sinh.");
    }
}

internal sealed partial class AuthService
{
    private static readonly PasswordHasher<User> Hasher = new();
    private static ConflictException DuplicateEmail() =>
        new("Email đã được sử dụng.", "EMAIL_ALREADY_EXISTS");

    private async Task SaveAccountAsync(CancellationToken ct)
    {
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException
               { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "ix_users_email" or "ix_users_google_sub" })
        {
            throw DuplicateEmail();
        }
    }

    public async Task<(AuthTokenResponse, string, DateTimeOffset)> RegisterAsync(
        RegisterRequest input, IPAddress? ip, CancellationToken ct)
    {
        var req = input with { Email = input.Email?.Trim().ToLowerInvariant() ?? "",
                              FullName = input.FullName?.Trim() ?? "" };
        await new RegisterValidator().ValidateAndThrowAsync(req, ct);
        if (await db.Users.AnyAsync(u => u.Email == req.Email, ct)) throw DuplicateEmail();
        var user = new User { Email = req.Email, FullName = req.FullName, SysRole = req.Role,
            Status = "ACTIVE", EmailVerified = true, LastLoginAt = DateTimeOffset.UtcNow };
        user.PasswordHash = Hasher.HashPassword(user, req.Password);
        db.Users.Add(user);
        return await CompletePasswordAuthAsync(user, ip, ct);
    }

    public async Task<(AuthTokenResponse, string, DateTimeOffset)> LoginAsync(
        LoginRequest req, IPAddress? ip, CancellationToken ct)
    {
        var email = req.Email?.Trim().ToLowerInvariant() ?? "";
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var user = await db.Users.FromSqlInterpolated($"SELECT * FROM users WHERE email = {email}::citext FOR UPDATE")
            .SingleOrDefaultAsync(ct);
        var result = user?.PasswordHash == null || req.Password == null
            ? PasswordVerificationResult.Failed
            : Hasher.VerifyHashedPassword(user, user.PasswordHash, req.Password);
        if (user == null || result == PasswordVerificationResult.Failed)
            throw new UnauthorizedAppException("Email hoặc mật khẩu không đúng.", "INVALID_CREDENTIALS");
        if (user.Status == "LOCKED")
            throw new ForbiddenException("Tài khoản đã bị khóa.", ErrorCode.AccountLocked);
        if (result == PasswordVerificationResult.SuccessRehashNeeded)
            user.PasswordHash = Hasher.HashPassword(user, req.Password!);
        user.LastLoginAt = DateTimeOffset.UtcNow;
        var response = await CompletePasswordAuthAsync(user, ip, ct);
        await tx.CommitAsync(ct);
        return response;
    }

    public async Task ChangePasswordAsync(Guid id, ChangePasswordRequest request, IPAddress? ip, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var user = await LockUserAsync(id, ct) ?? throw new NotFoundException("Không tìm thấy tài khoản.");
        if (user.Status != "ACTIVE")
            throw new ForbiddenException("Tài khoản không hoạt động.", ErrorCode.AccountLocked);
        if (string.IsNullOrEmpty(user.PasswordHash))
            throw new BadRequestException("Tài khoản chưa bật đăng nhập bằng mật khẩu.", "PASSWORD_LOGIN_NOT_ENABLED");
        if (string.IsNullOrWhiteSpace(request.NewPassword) || request.NewPassword.Length < 8)
            throw new BadRequestException("Mật khẩu mới cần ít nhất 8 ký tự.", "PASSWORD_TOO_SHORT");
        if (request.CurrentPassword == request.NewPassword)
            throw new BadRequestException("Mật khẩu mới phải khác mật khẩu hiện tại.", "PASSWORD_UNCHANGED");
        if (string.IsNullOrEmpty(request.CurrentPassword) ||
            Hasher.VerifyHashedPassword(user, user.PasswordHash, request.CurrentPassword) == PasswordVerificationResult.Failed)
            throw new BadRequestException("Mật khẩu hiện tại không đúng.", "INVALID_CURRENT_PASSWORD");

        var now = DateTimeOffset.UtcNow;
        user.PasswordHash = Hasher.HashPassword(user, request.NewPassword);
        user.UpdatedAt = now;
        // A link issued before the change must not override the new password.
        await db.PasswordResetTokens.Where(t => t.UserId == id && t.UsedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.UsedAt, now), ct);
        db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = id, Action = "PASSWORD_CHANGED", TargetType = "USER",
            TargetId = id.ToString(), IpAddress = ip, CreatedAt = now
        });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    private async Task<(AuthTokenResponse, string, DateTimeOffset)> CompletePasswordAuthAsync(
        User user, IPAddress? ip, CancellationToken ct)
    {
        var (access, expires, refresh, refreshExpires, _) = await IssueTokensAsync(user, Guid.NewGuid(), ip, ct);
        await SaveAccountAsync(ct);
        return (new AuthTokenResponse(access, expires, ToDto(user)), refresh, refreshExpires);
    }
}
