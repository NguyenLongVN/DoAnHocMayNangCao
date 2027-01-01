using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Dapper;
using Microsoft.EntityFrameworkCore;
using Modules.Classroom.Domain;
using Modules.Classroom.Infrastructure;
using Npgsql;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Results;
using StackExchange.Redis;

namespace Modules.Classroom.Application;

public sealed record CreateClassRequest(Guid? SubjectId, string Name, string? Description, JsonElement? Settings, bool? RequireApproval = null, string? SubjectName = null);
public sealed record UpdateClassRequest(string? Name, string? Description, string? Status, JsonElement? Settings, int RowVersion, bool? RequireApproval = null, string? SubjectName = null);
public sealed record JoinClassRequest(string JoinCode);
public sealed record UpdateMemberRequest(string Action); // APPROVE | REJECT | REMOVE | LEAVE

public sealed record ClassSettingsDto(
    bool RequireApproval,
    bool AllowLate,
    int MaxViolations,
    bool AutoSubmitOnLimit,
    string ShowResultPolicy,
    bool ShowCorrectAnswers,
    bool AiAutoApprove,
    int AiDailyQuota);

internal sealed class ClassService(
    ClassroomDbContext db,
    AiSystemConfig aiConfig,
    IConnectionMultiplexer redis,
    INotificationSender notifications,
    IAuditLogger auditLogger)
{
    private const string JoinCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // No 0/O/1/I
    public const int MaxActiveClassesPerTeacher = 20;
    private const int MaxJoinFailuresPerHour = 10;

    public async Task<ClassroomClass> CreateClassAsync(Guid teacherId, string role, CreateClassRequest req, CancellationToken ct)
    {
        if (role is not ("TEACHER" or "ADMIN")) throw new ForbiddenException();
        if (string.IsNullOrWhiteSpace(req.Name))
            throw new BadRequestException("Class name is required.");

        var defaults = await aiConfig.ReadAsync();
        await using var tx = await db.Database.BeginTransactionAsync(ct);

        // Advisory lock serialized per teacher user_id to prevent race > MaxActiveClassesPerTeacher active classes
        await db.Database.ExecuteSqlRawAsync(
            "SELECT pg_advisory_xact_lock(hashtext('create_class:' || {0}))",
            [teacherId.ToString()],
            ct);

        var activeCount = await db.Classes.CountAsync(
            c => c.OwnerTeacherId == teacherId && c.Status == "ACTIVE", ct);

        if (activeCount >= MaxActiveClassesPerTeacher)
        {
            throw new ConflictException(
                $"Bạn đã đạt giới hạn {MaxActiveClassesPerTeacher} lớp đang hoạt động. Hãy lưu trữ bớt lớp cũ trước khi tạo lớp mới.",
                ErrorCode.MaxActiveClassesReached);
        }

        var resolvedSubjectId = await ResolveOrCreateSubjectAsync(req.SubjectId, req.SubjectName, tx, ct);

        var settingsJson = NormalizeSettingsJson(req.Settings, ClassroomClass.DefaultSettingsJson, defaults);

        var now = DateTimeOffset.UtcNow;
        var cls = new ClassroomClass
        {
            SubjectId = resolvedSubjectId,
            OwnerTeacherId = teacherId,
            JoinCode = await GenerateUniqueJoinCodeAsync(null, ct),
            JoinCodeExpiresAt = null,
            Name = req.Name.Trim(),
            Description = req.Description?.Trim(),
            Status = "ACTIVE",
            Settings = WithApproval(settingsJson, req.RequireApproval),
            RowVersion = 1
        };
        db.Classes.Add(cls);

        var teacherMember = new ClassMember
        {
            ClassId = cls.Id,
            UserId = teacherId,
            Role = "TEACHER",
            Status = "ACTIVE",
            JoinedAt = now
        };
        db.ClassMembers.Add(teacherMember);

        for (var attempt = 0; attempt < 5; attempt++)
        {
            await tx.CreateSavepointAsync("before_insert_class", ct);
            try
            {
                await db.SaveChangesAsync(ct);
                await tx.ReleaseSavepointAsync("before_insert_class", ct);
                break;
            }
            catch (DbUpdateException ex) when (attempt < 4 && ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                await tx.RollbackToSavepointAsync("before_insert_class", ct);
                cls.JoinCode = await GenerateUniqueJoinCodeAsync(cls.JoinCode, ct);
            }
        }

        await tx.CommitAsync(ct);

        return cls;
    }

    public async Task<List<object>> GetMyClassesAsync(Guid userId, CancellationToken ct)
    {
        return await (
            from c in db.Classes.AsNoTracking()
            join m in db.ClassMembers.AsNoTracking() on c.Id equals m.ClassId
            join s in db.Subjects.AsNoTracking() on c.SubjectId equals s.Id into subjGroup
            from subj in subjGroup.DefaultIfEmpty()
            where m.UserId == userId && (m.Status == "ACTIVE" || m.Status == "PENDING")
            orderby c.CreatedAt descending
            select (object)new
            {
                c.Id, c.Name, c.SubjectId,
                subjectName = subj != null ? subj.Name : null,
                subjectCode = subj != null ? subj.Code : null,
                c.OwnerTeacherId, c.Description, c.Status, c.CreatedAt, c.UpdatedAt,
                c.RowVersion, joinCode = m.Status == "ACTIVE" ? c.JoinCode : null,
                joinCodeExpiresAt = m.Status == "ACTIVE" ? (DateTimeOffset?)c.JoinCodeExpiresAt : null,
                settings = m.Status == "ACTIVE" ? c.Settings : null,
                maxActiveClasses = MaxActiveClassesPerTeacher,
                membershipStatus = m.Status, requestedAt = m.Status == "PENDING" ? (DateTimeOffset?)m.UpdatedAt : null
            }
        ).ToListAsync(ct);
    }

    public async Task CancelRequestAsync(Guid classId, Guid userId, CancellationToken ct)
    {
        var removed = await db.ClassMembers.Where(m => m.ClassId == classId && m.UserId == userId
            && m.Role == "STUDENT" && m.Status == "PENDING").ExecuteDeleteAsync(ct);
        if (removed == 0) throw new NotFoundException("Không tìm thấy yêu cầu đang chờ duyệt.");
    }

    public async Task<ClassroomClass> RestoreAsync(Guid classId, Guid userId, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(hashtext('create_class:' || {0}))",
            [userId.ToString()], ct);
        var cls = await db.Classes.SingleOrDefaultAsync(c => c.Id == classId, ct)
            ?? throw new NotFoundException("Không tìm thấy lớp.");
        if (cls.OwnerTeacherId != userId) throw new ForbiddenException();
        if (cls.Status != "ARCHIVED") throw new ConflictException("Lớp đang hoạt động.");
        if (await db.Classes.CountAsync(c => c.OwnerTeacherId == userId && c.Status == "ACTIVE", ct) >= MaxActiveClassesPerTeacher)
            throw new ConflictException(
                $"Bạn đã đạt giới hạn {MaxActiveClassesPerTeacher} lớp đang hoạt động. Hãy lưu trữ bớt một lớp trước khi khôi phục.",
                ErrorCode.MaxActiveClassesReached);
        cls.Status = "ACTIVE";
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        await auditLogger.LogAsync(userId, "CLASS_RESTORED", "CLASS", classId.ToString(), metadata: new { cls.Name }, ct: ct);
        return cls;
    }

    public async Task<ClassroomClass> UpdateClassAsync(Guid classId, Guid actorId, UpdateClassRequest req, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var cls = await db.Classes.FirstOrDefaultAsync(c => c.Id == classId, ct)
                  ?? throw new NotFoundException("Class not found.");

        if (cls.OwnerTeacherId != actorId && (req.Settings.HasValue || req.RequireApproval.HasValue || req.SubjectName != null))
            throw new ForbiddenException();
        if (req.RowVersion != cls.RowVersion)
            throw new ConflictException("Concurrency conflict on class.", ErrorCode.ConcurrencyConflict);

        var status = (req.Status ?? cls.Status).Trim().ToUpperInvariant();
        if (status is not ("ACTIVE" or "ARCHIVED"))
            throw new BadRequestException("status must be ACTIVE or ARCHIVED.");

        if (req.SubjectName is not null)
        {
            if (string.IsNullOrWhiteSpace(req.SubjectName))
                throw new BadRequestException("Vui lòng nhập tên môn học.");
            cls.SubjectId = await ResolveOrCreateSubjectAsync(null, req.SubjectName, tx, ct);
        }

        db.Entry(cls).Property(x => x.RowVersion).OriginalValue = req.RowVersion;
        cls.Name = string.IsNullOrWhiteSpace(req.Name) ? cls.Name : req.Name.Trim();
        if (req.Name != null || req.Description != null) cls.Description = req.Description?.Trim();
        var statusChanged = cls.Status != status;
        cls.Status = status;
        if (req.Settings.HasValue)
            cls.Settings = NormalizeSettingsJson(req.Settings, cls.Settings);
        cls.Settings = WithApproval(cls.Settings, req.RequireApproval);

        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if (statusChanged)
            await auditLogger.LogAsync(actorId, status == "ARCHIVED" ? "CLASS_ARCHIVED" : "CLASS_RESTORED",
                "CLASS", cls.Id.ToString(), metadata: new { cls.Name }, ct: ct);
        return cls;
    }

    public async Task<object> RotateJoinCodeAsync(Guid classId, CancellationToken ct)
    {
        var cls = await db.Classes.FirstOrDefaultAsync(c => c.Id == classId, ct)
                  ?? throw new NotFoundException("Class not found.");

        var previousCode = cls.JoinCode;
        for (var attempt = 0; attempt < 5; attempt++)
        {
            cls.JoinCode = await GenerateUniqueJoinCodeAsync(previousCode, ct);
            cls.JoinCodeExpiresAt = null;
            cls.UpdatedAt = DateTimeOffset.UtcNow;

            try
            {
                await db.SaveChangesAsync(ct);
                return new { cls.Id, cls.JoinCode, cls.JoinCodeExpiresAt };
            }
            catch (DbUpdateException ex) when (attempt < 4 && ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                // Concurrent rotation hit the same random code; retry with a fresh candidate.
            }
        }

        throw new ConflictException("Không thể tạo mã lớp duy nhất lúc này, vui lòng thử lại.", ErrorCode.ConcurrencyConflict);
    }

    public async Task<ClassMember> JoinByCodeAsync(Guid userId, string role, string rawCode, CancellationToken ct)
    {
        if (role != "STUDENT") throw new ForbiddenException();
        var cache = redis.GetDatabase();
        var rateKey = $"ratelimit:join_fail:{userId}";
        var currentFails = (int?)await cache.StringGetAsync(rateKey) ?? 0;
        if (currentFails >= MaxJoinFailuresPerHour)
            throw new RateLimitException("Too many failed join attempts. Try again in 1 hour.");

        var code = rawCode.Trim().ToUpperInvariant();
        var cls = await db.Classes.AsNoTracking()
            .FirstOrDefaultAsync(c => c.JoinCode == code, ct);

        if (cls is not null && cls.Status == "ARCHIVED")
        {
            throw new BadRequestException(
                "Mã lớp đã hết hạn vì lớp học đang ở trạng thái lưu trữ.",
                ErrorCode.ClassArchived);
        }

        if (cls is null || cls.Status != "ACTIVE")
        {
            var fails = await cache.StringIncrementAsync(rateKey);
            if (fails == 1)
                await cache.KeyExpireAsync(rateKey, TimeSpan.FromHours(1));

            throw new BadRequestException("Mã lớp không đúng.", ErrorCode.InvalidJoinCode);
        }

        if (cls.OwnerTeacherId == userId)
            throw new ForbiddenException("Class owner cannot join as a student.", ErrorCode.OwnerCannotJoinAsStudent);

        var settings = ParseSettings(cls.Settings);
        var targetStatus = settings.RequireApproval ? "PENDING" : "ACTIVE";
        var now = DateTimeOffset.UtcNow;

        var existing = await db.ClassMembers.FirstOrDefaultAsync(
            m => m.ClassId == cls.Id && m.UserId == userId, ct);

        if (existing?.Status is "ACTIVE" or "PENDING") return existing;
        var member = existing ?? new ClassMember { ClassId = cls.Id, UserId = userId, Role = "STUDENT" };
        if (existing == null) db.ClassMembers.Add(member);
        member.Status = targetStatus;
        member.RemovedAt = null;
        member.JoinedAt = targetStatus == "ACTIVE" ? now : null;
        member.UpdatedAt = now;
        await db.SaveChangesAsync(ct);
        if (targetStatus == "PENDING")
        {
            var studentName = await db.Database.GetDbConnection().QuerySingleAsync<string>(new CommandDefinition(
                "SELECT full_name FROM users WHERE id = @userId", new { userId }, cancellationToken: ct));
            await notifications.SendAsync(cls.OwnerTeacherId, "JOIN_REQUESTED", "Yêu cầu tham gia lớp",
                $"{studentName} xin tham gia lớp {cls.Name}.", new { classId = cls.Id, studentName }, ct);
        }
        return member;
    }

    public async Task<IReadOnlyList<object>> GetMembersAsync(Guid classId, Guid callerId, bool isAdmin, CancellationToken ct)
    {
        var isTeacherView = isAdmin;
        if (!isAdmin)
        {
            var caller = await db.ClassMembers.AsNoTracking()
                .FirstOrDefaultAsync(m => m.ClassId == classId && m.UserId == callerId && m.Status == "ACTIVE", ct)
                ?? throw new ForbiddenException();
            isTeacherView = caller.Role == "TEACHER";
        }

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open)
            await conn.OpenAsync(ct);

        var sql = isTeacherView
            ? """
              SELECT cm.id, cm.class_id, cm.user_id, u.full_name, u.email, cm.role, cm.status, cm.joined_at
              FROM class_members cm
              JOIN users u ON u.id = cm.user_id
              WHERE cm.class_id = @ClassId AND cm.status IN ('ACTIVE', 'PENDING')
              ORDER BY cm.role DESC, cm.created_at ASC;
              """
            : """
              SELECT cm.id, cm.class_id, cm.user_id, u.full_name, u.email, cm.role, cm.status, cm.joined_at
              FROM class_members cm
              JOIN users u ON u.id = cm.user_id
              WHERE cm.class_id = @ClassId AND cm.status = 'ACTIVE'
              ORDER BY cm.role DESC, cm.created_at ASC;
              """;

        var rows = await conn.QueryAsync(new CommandDefinition(sql, new { ClassId = classId }, cancellationToken: ct));
        return rows.ToList();
    }

    public async Task<object> UpdateMemberAsync(
        Guid classId,
        Guid memberId,
        Guid actorId,
        string action,
        CancellationToken ct)
    {
        var actorMembership = await db.ClassMembers.AsNoTracking()
            .FirstOrDefaultAsync(m => m.ClassId == classId && m.UserId == actorId && m.Status == "ACTIVE", ct)
            ?? throw new ForbiddenException();

        var target = await db.ClassMembers
            .FirstOrDefaultAsync(m => m.Id == memberId && m.ClassId == classId, ct)
            ?? throw new NotFoundException("Member not found.");

        if (target.Role == "TEACHER")
            throw new BadRequestException("Cannot modify or remove the class teacher.");

        var act = action.Trim().ToUpperInvariant();
        var now = DateTimeOffset.UtcNow;

        async Task NotifyDecisionAsync(bool approved)
        {
            var name = await db.Classes.Where(c => c.Id == classId).Select(c => c.Name).SingleAsync(ct);
            await notifications.SendAsync(target.UserId, approved ? "MEMBER_APPROVED" : "MEMBER_REJECTED",
                approved ? "Đã duyệt yêu cầu tham gia lớp" : "Yêu cầu tham gia lớp bị từ chối",
                approved ? $"Bạn đã tham gia lớp {name}." : $"Giáo viên đã từ chối yêu cầu vào lớp {name}.",
                new { classId }, ct);
        }

        switch (act)
        {
            case "APPROVE":
                if (actorMembership.Role != "TEACHER") throw new ForbiddenException();
                if (target.Status != "PENDING") throw new BadRequestException("Only PENDING members can be approved.");
                target.Status = "ACTIVE";
                target.JoinedAt = now;
                target.UpdatedAt = now;
                await db.SaveChangesAsync(ct);
                await NotifyDecisionAsync(true);
                await auditLogger.LogAsync(actorId, "MEMBER_APPROVED", "CLASS_MEMBER", memberId.ToString(),
                    metadata: new { classId, target.UserId }, ct: ct);
                return new { target.Id, target.Status };

            case "REJECT":
                if (actorMembership.Role != "TEACHER") throw new ForbiddenException();
                if (target.Status != "PENDING") throw new BadRequestException("Only PENDING members can be rejected.");
                db.ClassMembers.Remove(target);
                await db.SaveChangesAsync(ct);
                await NotifyDecisionAsync(false);
                await auditLogger.LogAsync(actorId, "MEMBER_REJECTED", "CLASS_MEMBER", memberId.ToString(),
                    metadata: new { classId, target.UserId }, ct: ct);
                return new { id = memberId, status = "REJECTED" };

            case "REMOVE":
                if (actorMembership.Role != "TEACHER") throw new ForbiddenException();
                if (target.Status != "ACTIVE") throw new BadRequestException("Only ACTIVE students can be removed.");
                target.Status = "REMOVED";
                target.RemovedAt = now;
                target.UpdatedAt = now;
                await db.SaveChangesAsync(ct);
                await auditLogger.LogAsync(actorId, "MEMBER_REMOVED_BY_TEACHER", "CLASS_MEMBER", memberId.ToString(),
                    metadata: new { classId, target.UserId }, ct: ct);
                return new { target.Id, target.Status };

            case "LEAVE":
                if (target.UserId != actorId) throw new ForbiddenException("You can only leave your own membership.");
                if (target.Status != "ACTIVE") throw new BadRequestException("Only ACTIVE students can leave.");
                target.Status = "REMOVED";
                target.RemovedAt = now;
                target.UpdatedAt = now;
                await db.SaveChangesAsync(ct);
                await auditLogger.LogAsync(actorId, "MEMBER_LEFT", "CLASS_MEMBER", memberId.ToString(),
                    metadata: new { classId, target.UserId }, ct: ct);
                return new { target.Id, target.Status };

            default:
                throw new BadRequestException("action must be APPROVE, REJECT, REMOVE, or LEAVE.");
        }
    }

    public static ClassSettingsDto ParseSettings(string settingsJson)
    {
        using var doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(settingsJson) ? ClassroomClass.DefaultSettingsJson : settingsJson);
        var root = doc.RootElement;
        return new ClassSettingsDto(
            root.TryGetProperty("require_approval", out var ra) && ra.GetBoolean(),
            !root.TryGetProperty("allow_late", out var al) || al.GetBoolean(),
            root.TryGetProperty("max_violations", out var mv) ? mv.GetInt32() : 5,
            !root.TryGetProperty("auto_submit_on_limit", out var asol) || asol.GetBoolean(),
            root.TryGetProperty("show_result_policy", out var srp) ? srp.GetString() ?? "IMMEDIATE" : "IMMEDIATE",
            !root.TryGetProperty("show_correct_answers", out var sca) || sca.GetBoolean(),
            root.TryGetProperty("ai_auto_approve", out var aaa) && aaa.GetBoolean(),
            root.TryGetProperty("ai_daily_quota", out var adq) ? adq.GetInt32() : 50);
    }

    private static string WithApproval(string json, bool? approval)
    {
        if (approval is null) return json;
        var settings = System.Text.Json.Nodes.JsonNode.Parse(json)!.AsObject();
        settings["require_approval"] = approval.Value;
        return settings.ToJsonString();
    }

    private static string NormalizeSettingsJson(JsonElement? input, string current, AiSystemConfigDto? defaults = null)
    {
        var settings = System.Text.Json.Nodes.JsonNode.Parse(current)!.AsObject();
        if (defaults != null)
        {
            settings["ai_auto_approve"] = defaults.AutoApprove;
            settings["ai_daily_quota"] = defaults.DefaultDailyQuota;
            settings["mastery_gap_threshold"] = defaults.Gap;
            settings["mastery_strong_threshold"] = defaults.Strong;
        }
        if (input is { ValueKind: JsonValueKind.Object } json)
            foreach (var property in json.EnumerateObject())
                if (property.Name is not ("mastery_gap_threshold" or "mastery_strong_threshold"))
                    settings[property.Name] = System.Text.Json.Nodes.JsonNode.Parse(property.Value.GetRawText());
        var d = ParseSettings(settings.ToJsonString());
        return JsonSerializer.Serialize(new
        {
            require_approval = d.RequireApproval,
            allow_late = d.AllowLate,
            max_violations = Math.Clamp(d.MaxViolations, 1, 50),
            auto_submit_on_limit = d.AutoSubmitOnLimit,
            show_result_policy = d.ShowResultPolicy is "IMMEDIATE" or "AFTER_CLOSE" or "NEVER" ? d.ShowResultPolicy : "IMMEDIATE",
            show_correct_answers = d.ShowCorrectAnswers,
            mastery_gap_threshold = settings["mastery_gap_threshold"]?.GetValue<decimal>() ?? MasteryRules.Gap,
            mastery_strong_threshold = settings["mastery_strong_threshold"]?.GetValue<decimal>() ?? MasteryRules.Strong,
            ai_auto_approve = d.AiAutoApprove,
            ai_daily_quota = Math.Clamp(d.AiDailyQuota, 1, 1000)
        });
    }

    private async Task<string> GenerateUniqueJoinCodeAsync(string? currentCode, CancellationToken ct)
    {
        for (var attempt = 0; attempt < 15; attempt++)
        {
            var candidate = GenerateJoinCode();
            if (string.Equals(candidate, currentCode, StringComparison.Ordinal))
                continue;

            var exists = await db.Classes.AnyAsync(c => c.JoinCode == candidate, ct);
            if (!exists)
                return candidate;
        }

        return GenerateJoinCode();
    }

    private static readonly Regex MultiWhitespace = new(@"\s+", RegexOptions.Compiled);

    private static string NormalizeSubjectName(string? raw)
        => string.IsNullOrWhiteSpace(raw) ? string.Empty : MultiWhitespace.Replace(raw.Trim(), " ");

    private static string BuildSubjectCodeBase(string normalizedName)
    {
        var decomposed = normalizedName.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(20);
        foreach (var ch in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) == UnicodeCategory.NonSpacingMark)
                continue;
            var mapped = ch switch
            {
                'đ' or 'Đ' => 'D',
                _ => char.ToUpperInvariant(ch),
            };
            if (mapped is (>= 'A' and <= 'Z') or (>= '0' and <= '9'))
            {
                sb.Append(mapped);
                if (sb.Length >= 20) break;
            }
        }
        return sb.Length > 0 ? sb.ToString() : "SUBJ";
    }

    private async Task<Guid> ResolveOrCreateSubjectAsync(
        Guid? subjectId,
        string? rawSubjectName,
        Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction tx,
        CancellationToken ct)
    {
        var normalized = NormalizeSubjectName(rawSubjectName);
        if (string.IsNullOrEmpty(normalized))
        {
            if (subjectId is { } sid && sid != Guid.Empty)
            {
                var subjectExists = await db.Subjects.AnyAsync(s => s.Id == sid && s.IsActive, ct);
                if (!subjectExists)
                    throw new NotFoundException("Subject not found or inactive.");
                return sid;
            }

            throw new BadRequestException("Vui lòng nhập tên môn học.");
        }

        if (normalized.Length < 2 || normalized.Length > 100)
            throw new BadRequestException("Tên môn học cần từ 2 đến 100 ký tự.");

        var normalizedLower = normalized.ToLowerInvariant();
        await db.Database.ExecuteSqlRawAsync(
            "SELECT pg_advisory_xact_lock(hashtext('subject_name:' || {0}))",
            [normalizedLower],
            ct);

        var existingSubjects = await db.Subjects
            .OrderByDescending(s => s.IsActive)
            .ThenBy(s => s.CreatedAt)
            .Select(s => new { s.Id, s.Name, s.Code, s.IsActive })
            .ToListAsync(ct);

        var matched = existingSubjects.FirstOrDefault(s =>
            NormalizeSubjectName(s.Name).Equals(normalized, StringComparison.OrdinalIgnoreCase));
        if (matched is not null)
        {
            if (!matched.IsActive)
            {
                var entity = await db.Subjects.FirstAsync(s => s.Id == matched.Id, ct);
                entity.IsActive = true;
                await db.SaveChangesAsync(ct);
            }
            return matched.Id;
        }

        var codeBase = BuildSubjectCodeBase(normalized);
        var usedCodes = existingSubjects.Select(s => s.Code).ToHashSet(StringComparer.OrdinalIgnoreCase);

        for (var attempt = 0; attempt < 5; attempt++)
        {
            var candidateCode = attempt == 0 && !usedCodes.Contains(codeBase)
                ? codeBase
                : $"{codeBase}_{RandomNumberGenerator.GetHexString(4)}";
            if (candidateCode.Length > 32)
                candidateCode = candidateCode[..32];

            var subj = new Subject
            {
                Code = candidateCode,
                Name = normalized,
                Description = $"Môn {normalized}",
                IsActive = true,
            };

            await tx.CreateSavepointAsync("before_insert_subject", ct);
            db.Subjects.Add(subj);
            try
            {
                await db.SaveChangesAsync(ct);
                await tx.ReleaseSavepointAsync("before_insert_subject", ct);
                return subj.Id;
            }
            catch (DbUpdateException ex) when (attempt < 4 && ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                await tx.RollbackToSavepointAsync("before_insert_subject", ct);
                db.Entry(subj).State = EntityState.Detached;
                usedCodes.Add(candidateCode);
            }
        }

        throw new ConflictException("Không thể tạo môn học mới lúc này, vui lòng thử lại.", ErrorCode.ConcurrencyConflict);
    }

    public async Task<object> GetAdminClassesAsync(
        string? search,
        string? status,
        Guid? subjectId,
        Guid? teacherId,
        int page,
        int pageSize,
        CancellationToken ct)
    {
        var safePage = Math.Max(1, page);
        var safePageSize = Math.Clamp(pageSize <= 0 ? 12 : pageSize, 1, 50);
        var offset = (safePage - 1) * safePageSize;

        var normalizedStatus = string.IsNullOrWhiteSpace(status) ? null : status.Trim().ToUpperInvariant();
        if (normalizedStatus is not (null or "ACTIVE" or "ARCHIVED"))
            normalizedStatus = null;

        var searchPattern = string.IsNullOrWhiteSpace(search) ? null : $"%{search.Trim()}%";

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open)
            await conn.OpenAsync(ct);

        const string summarySql = """
            SELECT
                (SELECT COUNT(*)::int FROM classes) AS total_classes,
                (SELECT COUNT(*)::int FROM classes WHERE status = 'ACTIVE') AS active_classes,
                (SELECT COUNT(DISTINCT cm.user_id)::int FROM class_members cm WHERE cm.role = 'STUDENT' AND cm.status = 'ACTIVE') AS unique_students,
                (SELECT COUNT(DISTINCT owner_teacher_id)::int FROM classes) AS total_teachers;
            """;

        var summary = await conn.QuerySingleAsync<AdminClassesSummaryRow>(
            new CommandDefinition(summarySql, cancellationToken: ct));

        const string teachersSql = """
            SELECT DISTINCT u.id, u.full_name
            FROM classes c
            JOIN users u ON u.id = c.owner_teacher_id
            ORDER BY u.full_name ASC;
            """;

        var teachers = (await conn.QueryAsync<AdminClassTeacherOptionRow>(
            new CommandDefinition(teachersSql, cancellationToken: ct))).ToList();

        var parameters = new
        {
            SearchPattern = searchPattern,
            Status = normalizedStatus,
            SubjectId = subjectId,
            TeacherId = teacherId,
            Limit = safePageSize,
            Offset = offset,
        };

        const string countSql = """
            SELECT COUNT(*)::int
            FROM classes c
            WHERE (@Status IS NULL OR c.status = @Status)
              AND (@SubjectId IS NULL OR c.subject_id = @SubjectId)
              AND (@TeacherId IS NULL OR c.owner_teacher_id = @TeacherId)
              AND (@SearchPattern IS NULL OR c.name ILIKE @SearchPattern OR c.join_code ILIKE @SearchPattern);
            """;

        var totalCount = await conn.QuerySingleAsync<int>(
            new CommandDefinition(countSql, parameters, cancellationToken: ct));

        const string itemsSql = """
            SELECT
                c.id,
                c.name,
                c.join_code,
                c.subject_id,
                s.name AS subject_name,
                s.code AS subject_code,
                c.owner_teacher_id,
                u.full_name AS owner_teacher_name,
                c.status,
                c.created_at,
                COALESCE(sc.student_count, 0)::int AS student_count
            FROM classes c
            LEFT JOIN subjects s ON s.id = c.subject_id
            LEFT JOIN users u ON u.id = c.owner_teacher_id
            LEFT JOIN (
                SELECT class_id, COUNT(*)::int AS student_count
                FROM class_members
                WHERE role = 'STUDENT' AND status = 'ACTIVE'
                GROUP BY class_id
            ) sc ON sc.class_id = c.id
            WHERE (@Status IS NULL OR c.status = @Status)
              AND (@SubjectId IS NULL OR c.subject_id = @SubjectId)
              AND (@TeacherId IS NULL OR c.owner_teacher_id = @TeacherId)
              AND (@SearchPattern IS NULL OR c.name ILIKE @SearchPattern OR c.join_code ILIKE @SearchPattern)
            ORDER BY c.created_at DESC
            LIMIT @Limit OFFSET @Offset;
            """;

        var items = (await conn.QueryAsync<AdminClassListRow>(
            new CommandDefinition(itemsSql, parameters, cancellationToken: ct))).ToList();

        return new
        {
            summary = new
            {
                summary.TotalClasses,
                summary.ActiveClasses,
                summary.UniqueStudents,
                summary.TotalTeachers,
            },
            teachers = teachers.Select(t => new { t.Id, t.FullName }),
            items = items.Select(x => new
            {
                x.Id,
                x.Name,
                x.JoinCode,
                x.SubjectId,
                x.SubjectName,
                x.SubjectCode,
                x.OwnerTeacherId,
                x.OwnerTeacherName,
                x.Status,
                x.StudentCount,
                x.CreatedAt,
            }),
            totalCount,
            page = safePage,
            pageSize = safePageSize,
        };
    }

    private sealed class AdminClassesSummaryRow
    {
        public int TotalClasses { get; set; }
        public int ActiveClasses { get; set; }
        public int UniqueStudents { get; set; }
        public int TotalTeachers { get; set; }
    }

    private sealed class AdminClassTeacherOptionRow
    {
        public Guid Id { get; set; }
        public string FullName { get; set; } = string.Empty;
    }

    private sealed class AdminClassListRow
    {
        public Guid Id { get; set; }
        public string Name { get; set; } = string.Empty;
        public string JoinCode { get; set; } = string.Empty;
        public Guid SubjectId { get; set; }
        public string? SubjectName { get; set; }
        public string? SubjectCode { get; set; }
        public Guid OwnerTeacherId { get; set; }
        public string? OwnerTeacherName { get; set; }
        public string Status { get; set; } = string.Empty;
        public int StudentCount { get; set; }
        public DateTimeOffset CreatedAt { get; set; }
    }

    private static string GenerateJoinCode()
    {
        Span<char> chars = stackalloc char[8];
        for (var i = 0; i < chars.Length; i++)
        {
            chars[i] = JoinCodeAlphabet[RandomNumberGenerator.GetInt32(JoinCodeAlphabet.Length)];
        }
        return new string(chars);
    }
}
