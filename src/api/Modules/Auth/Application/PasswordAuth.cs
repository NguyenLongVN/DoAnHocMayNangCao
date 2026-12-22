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
               { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "ix_users_email" })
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

    private async Task<(AuthTokenResponse, string, DateTimeOffset)> CompletePasswordAuthAsync(
        User user, IPAddress? ip, CancellationToken ct)
    {
        var (access, expires, refresh, refreshExpires, _) = await IssueTokensAsync(user, Guid.NewGuid(), ip, ct);
        await SaveAccountAsync(ct);
        return (new AuthTokenResponse(access, expires, ToDto(user)), refresh, refreshExpires);
    }
}
