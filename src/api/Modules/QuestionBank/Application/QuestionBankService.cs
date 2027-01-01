using System.Text.Json;
using Dapper;
using Microsoft.EntityFrameworkCore;
using Modules.QuestionBank.Domain;
using Modules.QuestionBank.Infrastructure;
using Npgsql;
using Shared.Kernel.Authorization;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Interactions;
using Shared.Kernel.Results;
using StackExchange.Redis;

namespace Modules.QuestionBank.Application;

public sealed record CreateSubjectRequest(string Code, string Name, string? Description);
public sealed record SubjectAccessDto(
    Guid Id,
    string Code,
    string Name,
    string? Description,
    bool IsActive,
    bool CanWrite);
public sealed record CreateTopicRequest(Guid SubjectId, Guid? ParentId, string Name, string Slug, int SortOrder = 0);
public sealed record UpdateTopicRequest(string Name, string Slug, int SortOrder, bool IsActive);
public sealed record AddPrerequisiteRequest(Guid PrerequisiteTopicId);

public sealed record QuestionOptionInput(string Label, string Content, bool IsCorrect, int Position);
public sealed record QuestionTopicInput(Guid TopicId, decimal Weight);
public sealed record CreateQuestionRequest(
    Guid SubjectId,
    string Type,
    string Content,
    string? Explanation,
    short Difficulty,
    JsonElement? AcceptedAnswers,
    JsonElement? GradingRubric,
    List<QuestionOptionInput>? Options,
    List<QuestionTopicInput> Topics,
    string? Visibility = null,
    string? InteractionType = null,
    JsonElement? InteractionConfig = null);

public sealed record UpdateQuestionRequest(
    string Type,
    string Content,
    string? Explanation,
    short Difficulty,
    JsonElement? AcceptedAnswers,
    JsonElement? GradingRubric,
    List<QuestionOptionInput>? Options,
    List<QuestionTopicInput> Topics,
    int RowVersion,
    string? Visibility = null,
    string? InteractionType = null,
    JsonElement? InteractionConfig = null);

internal sealed class QuestionBankService(
    QuestionBankDbContext db,
    IClassMembershipChecker membershipChecker,
    IConnectionMultiplexer redis)
{
    private sealed class SubjectAccessRow
    {
        public Guid Id { get; set; }
        public string Code { get; set; } = string.Empty;
        public string Name { get; set; } = string.Empty;
        public string? Description { get; set; }
        public bool IsActive { get; set; }
        public bool CanWrite { get; set; }
    }

    public Task EnsureCanWriteAnySubjectAsync(Guid userId, bool isAdmin, CancellationToken ct)
        => EnsureAdminOrActiveTeacherAsync(userId, isAdmin, null, ct);

    private async Task EnsureAdminOrActiveTeacherAsync(Guid userId, bool isAdmin, Guid? subjectId, CancellationToken ct)
    {
        if (isAdmin) return;
        if (!await membershipChecker.IsActiveTeacherAsync(userId, subjectId, ct))
            throw new ForbiddenException("Only system administrators or active teachers of this subject can perform this action.");
    }

    private async Task EnsureCanReadSubjectAsync(Guid userId, bool isAdmin, bool isStudent, Guid subjectId, CancellationToken ct)
    {
        if (isAdmin || isStudent) return;
        if (!await membershipChecker.CanReadSubjectAsync(userId, subjectId, ct))
            throw new ForbiddenException("Bạn không có quyền truy cập ngân hàng câu hỏi của môn học này.");
    }

    private async Task EnsureTopicsBelongToSubjectAsync(Guid subjectId, List<QuestionTopicInput> topics, CancellationToken ct)
    {
        var topicIds = topics.Select(t => t.TopicId).Distinct().ToList();
        var validCount = await db.Topics.AsNoTracking()
            .Where(t => topicIds.Contains(t.Id) && t.SubjectId == subjectId && t.IsActive)
            .CountAsync(ct);
        if (validCount != topicIds.Count)
            throw new BadRequestException("Tất cả chủ đề phải tồn tại, đang hoạt động và thuộc đúng môn học của câu hỏi.");
    }

    public async Task<IReadOnlyList<object>> GetSubjectsAsync(Guid userId, bool isAdmin, bool mine, CancellationToken ct)
    {
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        if (!mine)
        {
            var rows = await conn.QueryAsync(new CommandDefinition(
                "SELECT id, code, name, description, is_active FROM subjects WHERE is_active = true ORDER BY code;",
                cancellationToken: ct));
            return rows.ToList();
        }

        if (isAdmin)
        {
            var adminRows = await conn.QueryAsync<SubjectAccessRow>(new CommandDefinition(
                """
                SELECT id AS "Id", code AS "Code", name AS "Name", description AS "Description",
                       is_active AS "IsActive", true AS "CanWrite"
                FROM subjects
                WHERE is_active = true
                ORDER BY code;
                """,
                cancellationToken: ct));
            return adminRows
                .Select(r => (object)new SubjectAccessDto(r.Id, r.Code, r.Name, r.Description, r.IsActive, r.CanWrite))
                .ToList();
        }

        var teacherRows = await conn.QueryAsync<SubjectAccessRow>(new CommandDefinition(
            """
            SELECT s.id AS "Id", s.code AS "Code", s.name AS "Name", s.description AS "Description",
                   s.is_active AS "IsActive", BOOL_OR(c.status = 'ACTIVE') AS "CanWrite"
            FROM subjects s
            JOIN classes c ON c.subject_id = s.id
            JOIN class_members cm ON cm.class_id = c.id
            WHERE s.is_active = true
              AND cm.user_id = @UserId
              AND cm.role = 'TEACHER'
              AND cm.status = 'ACTIVE'
              AND c.status IN ('ACTIVE', 'ARCHIVED')
            GROUP BY s.id, s.code, s.name, s.description, s.is_active
            ORDER BY s.code;
            """,
            new { UserId = userId },
            cancellationToken: ct));
        return teacherRows
            .Select(r => (object)new SubjectAccessDto(r.Id, r.Code, r.Name, r.Description, r.IsActive, r.CanWrite))
            .ToList();
    }

    public async Task<object> CreateSubjectAsync(CreateSubjectRequest req, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(req.Code) || string.IsNullOrWhiteSpace(req.Name))
            throw new BadRequestException("code and name are required.");

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var id = Guid.NewGuid();
        var code = req.Code.Trim().ToUpperInvariant();
        if (code.Length > 32 || req.Name.Trim().Length > 120)
            throw new BadRequestException("Mã môn tối đa 32 ký tự, tên môn tối đa 120 ký tự.");
        var inserted = await conn.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO subjects (id, code, name, description, is_active, created_at, updated_at)
            VALUES (@Id, @Code, @Name, @Description, true, now(), now()) ON CONFLICT (code) DO NOTHING;
            """,
            new { Id = id, Code = code, Name = req.Name.Trim(), req.Description },
            cancellationToken: ct));

        if (inserted == 0) throw new ConflictException("Mã môn đã tồn tại.", "SUBJECT_ALREADY_EXISTS");
        return new { id, code, name = req.Name.Trim(), req.Description, isActive = true };
    }

    public async Task<List<Topic>> GetTopicsAsync(Guid subjectId, Guid userId, bool isAdmin, bool isStudent, CancellationToken ct)
    {
        await EnsureCanReadSubjectAsync(userId, isAdmin, isStudent, subjectId, ct);
        return await db.Topics.AsNoTracking()
            .Where(t => t.SubjectId == subjectId && t.IsActive)
            .OrderBy(t => t.Depth).ThenBy(t => t.SortOrder).ThenBy(t => t.Name)
            .ToListAsync(ct);
    }

    public async Task<Topic> CreateTopicAsync(Guid userId, bool isAdmin, CreateTopicRequest req, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(req.Name))
            throw new BadRequestException("Topic name is required.");

        await EnsureAdminOrActiveTeacherAsync(userId, isAdmin, req.SubjectId, ct);

        short depth = 1;
        if (req.ParentId.HasValue)
        {
            var parent = await db.Topics.AsNoTracking()
                .FirstOrDefaultAsync(t => t.Id == req.ParentId.Value && t.SubjectId == req.SubjectId, ct)
                ?? throw new NotFoundException("Parent topic not found in subject.");

            depth = (short)(parent.Depth + 1);
            if (depth > 4)
                throw new BusinessRuleException("Topics tree cannot exceed 4 levels.");
        }

        var rawSlug = string.IsNullOrWhiteSpace(req.Slug) ? req.Name : req.Slug;
        var normalizedSlug = System.Text.RegularExpressions.Regex
            .Replace(rawSlug.Trim().ToLowerInvariant(), @"[^a-z0-9]+", "-")
            .Trim('-');
        if (string.IsNullOrEmpty(normalizedSlug))
            normalizedSlug = $"topic-{Guid.NewGuid().ToString("N")[..8]}";

        var topic = new Topic
        {
            SubjectId = req.SubjectId,
            ParentId = req.ParentId,
            Name = req.Name.Trim(),
            Slug = normalizedSlug,
            Depth = depth,
            SortOrder = req.SortOrder,
            IsActive = true
        };
        db.Topics.Add(topic);
        await db.SaveChangesAsync(ct);

        await InvalidateDagCacheAsync(req.SubjectId);
        return topic;
    }

    public async Task<Topic> UpdateTopicAsync(Guid topicId, UpdateTopicRequest req, CancellationToken ct)
    {
        var topic = await db.Topics.FirstOrDefaultAsync(t => t.Id == topicId, ct)
                    ?? throw new NotFoundException("Topic not found.");

        topic.Name = req.Name.Trim();
        topic.Slug = req.Slug.Trim().ToLowerInvariant();
        topic.SortOrder = req.SortOrder;
        topic.IsActive = req.IsActive;
        topic.UpdatedAt = DateTimeOffset.UtcNow;

        await db.SaveChangesAsync(ct);
        await InvalidateDagCacheAsync(topic.SubjectId);
        return topic;
    }

    public async Task DeleteOrDeactivateTopicAsync(Guid topicId, CancellationToken ct)
    {
        var topic = await db.Topics.FirstOrDefaultAsync(t => t.Id == topicId, ct)
                    ?? throw new NotFoundException("Topic not found.");

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var isUsed = await conn.ExecuteScalarAsync<bool>(new CommandDefinition(
            """
            SELECT EXISTS(SELECT 1 FROM question_topics WHERE topic_id = @Id)
                OR EXISTS(SELECT 1 FROM material_topics WHERE topic_id = @Id)
                OR EXISTS(SELECT 1 FROM assignment_topics WHERE topic_id = @Id)
                OR EXISTS(SELECT 1 FROM topic_prerequisites WHERE topic_id = @Id OR prerequisite_topic_id = @Id)
                OR EXISTS(SELECT 1 FROM topics WHERE parent_id = @Id);
            """,
            new { Id = topicId },
            cancellationToken: ct));

        if (isUsed)
        {
            topic.IsActive = false;
            topic.UpdatedAt = DateTimeOffset.UtcNow;
        }
        else
        {
            db.Topics.Remove(topic);
        }

        await db.SaveChangesAsync(ct);
        await InvalidateDagCacheAsync(topic.SubjectId);
    }

    public async Task<TopicPrerequisite> AddPrerequisiteAsync(
        Guid topicId,
        Guid prerequisiteTopicId,
        Guid userId,
        bool isAdmin,
        CancellationToken ct)
    {
        var topic = await db.Topics.AsNoTracking().FirstOrDefaultAsync(t => t.Id == topicId, ct)
                    ?? throw new NotFoundException("Topic not found.");

        await EnsureAdminOrActiveTeacherAsync(userId, isAdmin, topic.SubjectId, ct);

        var prereqTopic = await db.Topics.AsNoTracking().FirstOrDefaultAsync(t => t.Id == prerequisiteTopicId, ct)
                          ?? throw new NotFoundException("Prerequisite topic not found.");
        if (prereqTopic.SubjectId != topic.SubjectId)
            throw new BadRequestException("Chủ đề tiên quyết phải thuộc cùng môn học.");

        var edge = new TopicPrerequisite
        {
            TopicId = topicId,
            PrerequisiteTopicId = prerequisiteTopicId,
            CreatedAt = DateTimeOffset.UtcNow
        };
        db.TopicPrerequisites.Add(edge);

        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException pg && pg.SqlState == PostgresErrorCodes.CheckViolation)
        {
            throw new BusinessRuleException(
                "Adding this prerequisite would create a cycle or cross-subject dependency in topic DAG.",
                ErrorCode.CyclicPrerequisite);
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException pg && pg.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            throw new ConflictException("This prerequisite relationship already exists.");
        }

        await InvalidateDagCacheAsync(topic.SubjectId);
        return edge;
    }

    public async Task DeletePrerequisiteAsync(Guid topicId, Guid prerequisiteTopicId, CancellationToken ct)
    {
        var topic = await db.Topics.AsNoTracking().FirstOrDefaultAsync(t => t.Id == topicId, ct)
                    ?? throw new NotFoundException("Topic not found.");

        var edge = await db.TopicPrerequisites
            .FirstOrDefaultAsync(tp => tp.TopicId == topicId && tp.PrerequisiteTopicId == prerequisiteTopicId, ct);

        if (edge is not null)
        {
            db.TopicPrerequisites.Remove(edge);
            await db.SaveChangesAsync(ct);
            await InvalidateDagCacheAsync(topic.SubjectId);
        }
    }

    public async Task<IReadOnlyList<Question>> GetQuestionsAsync(
        Guid subjectId,
        Guid callerId,
        bool isAdmin,
        CancellationToken ct)
    {
        await EnsureCanReadSubjectAsync(callerId, isAdmin, isStudent: false, subjectId, ct);
        return await db.Questions.AsNoTracking().VisibleTo(callerId, subjectId, isAdmin)
            .OrderByDescending(q => q.CreatedAt)
            .ToListAsync(ct);
    }

    public async Task<object> GetEditableQuestionAsync(Guid id, Guid callerId, bool isAdmin, CancellationToken ct)
    {
        var q = await db.Questions.AsNoTracking()
            .FirstOrDefaultAsync(x => x.Id == id && x.Status == "ACTIVE", ct)
            ?? throw new NotFoundException("Không tìm thấy câu hỏi.");

        await EnsureCanReadSubjectAsync(callerId, isAdmin, isStudent: false, q.SubjectId, ct);

        var isOwner = isAdmin || q.CreatedBy == callerId;
        var isShared = string.Equals(q.Visibility, "SHARED", StringComparison.OrdinalIgnoreCase);
        if (!isOwner && !isShared)
            throw new NotFoundException("Không tìm thấy câu hỏi.");

        var canWrite = isAdmin || await membershipChecker.IsActiveTeacherAsync(callerId, q.SubjectId, ct);
        var canEdit = isAdmin || (q.CreatedBy == callerId && canWrite);

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var subject = await conn.QuerySingleOrDefaultAsync<(string Name, string Code)>(new CommandDefinition(
            "SELECT name AS Name, code AS Code FROM subjects WHERE id = @SubjectId LIMIT 1;",
            new { q.SubjectId },
            cancellationToken: ct));

        var options = await db.QuestionOptions.AsNoTracking()
            .Where(o => o.QuestionId == q.Id)
            .OrderBy(o => o.Position)
            .Select(o => new
            {
                o.Id,
                o.Label,
                o.Content,
                Text = o.Content,
                o.IsCorrect,
                o.Position,
                Order = o.Position
            })
            .ToListAsync(ct);

        var topics = await (
            from qt in db.QuestionTopics.AsNoTracking()
            join t in db.Topics.AsNoTracking() on qt.TopicId equals t.Id
            where qt.QuestionId == q.Id
            select new
            {
                qt.TopicId,
                TopicName = t.Name,
                qt.Weight
            }).ToListAsync(ct);

        var (mediaImageUrl, mediaAudioUrl) = ExtractRichMediaUrls(q.Content);
        JsonElement? interactionConfigEl = null;
        if (!string.IsNullOrWhiteSpace(q.InteractionConfig))
        {
            try { interactionConfigEl = JsonDocument.Parse(q.InteractionConfig).RootElement; }
            catch { }
        }

        return new
        {
            q.Id,
            q.SubjectId,
            SubjectCode = subject.Code ?? string.Empty,
            SubjectName = subject.Name ?? string.Empty,
            q.RowVersion,
            q.Content,
            q.Type,
            QuestionType = q.Type,
            InteractionType = QuestionInteractionTypes.Normalize(q.InteractionType, q.Type),
            InteractionConfig = interactionConfigEl,
            q.Difficulty,
            q.Explanation,
            q.Visibility,
            q.CreatedBy,
            CanEdit = canEdit,
            CanWrite = canWrite,
            q.CreatedAt,
            q.UpdatedAt,
            q.AcceptedAnswers,
            q.GradingRubric,
            MediaImageUrl = mediaImageUrl,
            MediaAudioUrl = mediaAudioUrl,
            options,
            topics
        };
    }

    private static (string? ImageUrl, string? AudioUrl) ExtractRichMediaUrls(string? rawContent)
    {
        if (string.IsNullOrWhiteSpace(rawContent))
            return (null, null);

        var trimmed = rawContent.Trim();
        if (!trimmed.StartsWith("{\"__rich\":1,", StringComparison.Ordinal))
            return (null, null);

        try
        {
            using var doc = JsonDocument.Parse(trimmed);
            var root = doc.RootElement;
            string? img = root.TryGetProperty("mediaImageUrl", out var imgProp) && imgProp.ValueKind == JsonValueKind.String
                ? imgProp.GetString()
                : null;
            string? audio = root.TryGetProperty("mediaAudioUrl", out var audProp) && audProp.ValueKind == JsonValueKind.String
                ? audProp.GetString()
                : null;
            return (string.IsNullOrWhiteSpace(img) ? null : img, string.IsNullOrWhiteSpace(audio) ? null : audio);
        }
        catch (JsonException)
        {
            return (null, null);
        }
    }

    public async Task<Question> CreateQuestionAsync(Guid userId, bool isAdmin, CreateQuestionRequest req, CancellationToken ct)
    {
        await EnsureAdminOrActiveTeacherAsync(userId, isAdmin, req.SubjectId, ct);

        var (type, interactionType, normalizedConfigJson) = ValidateQuestionPayload(
            req.Type, req.InteractionType, req.InteractionConfig,
            req.Difficulty, req.AcceptedAnswers, req.GradingRubric, req.Options, req.Topics);

        await EnsureTopicsBelongToSubjectAsync(req.SubjectId, req.Topics, ct);

        var visibility = isAdmin && string.Equals(req.Visibility?.Trim(), "SHARED", StringComparison.OrdinalIgnoreCase)
            ? "SHARED"
            : "PRIVATE";

        var q = new Question
        {
            SubjectId = req.SubjectId,
            CreatedBy = userId,
            Type = type,
            InteractionType = interactionType,
            InteractionConfig = normalizedConfigJson,
            Content = req.Content.Trim(),
            Explanation = req.Explanation?.Trim(),
            Difficulty = req.Difficulty,
            AcceptedAnswers = req.AcceptedAnswers?.GetRawText(),
            GradingRubric = req.GradingRubric?.GetRawText(),
            Version = 1,
            Status = "ACTIVE",
            Visibility = visibility,
            RowVersion = 1
        };
        db.Questions.Add(q);

        if (req.Options is { Count: > 0 })
        {
            foreach (var opt in req.Options)
            {
                db.QuestionOptions.Add(new QuestionOption
                {
                    QuestionId = q.Id,
                    Label = opt.Label.Trim(),
                    Content = opt.Content.Trim(),
                    IsCorrect = opt.IsCorrect,
                    Position = opt.Position
                });
            }
        }

        foreach (var t in req.Topics)
        {
            db.QuestionTopics.Add(new QuestionTopic
            {
                QuestionId = q.Id,
                TopicId = t.TopicId,
                Weight = Math.Round(t.Weight, 2)
            });
        }

        await db.SaveChangesAsync(ct);
        return q;
    }

    public async Task<Question> UpdateQuestionAsync(
        Guid questionId,
        Guid callerId,
        bool isAdmin,
        UpdateQuestionRequest req,
        CancellationToken ct)
    {
        var q = await db.Questions.FirstOrDefaultAsync(x => x.Id == questionId && x.Status == "ACTIVE", ct)
                ?? throw new NotFoundException("Question not found.");

        await EnsureAdminOrActiveTeacherAsync(callerId, isAdmin, q.SubjectId, ct);

        if (!isAdmin && q.CreatedBy != callerId)
            throw new ForbiddenException("You can only modify questions you created.");

        if (req.RowVersion != q.RowVersion)
            throw new ConflictException("Concurrency conflict on question.", ErrorCode.ConcurrencyConflict);

        var (type, interactionType, normalizedConfigJson) = ValidateQuestionPayload(
            req.Type, req.InteractionType, req.InteractionConfig,
            req.Difficulty, req.AcceptedAnswers, req.GradingRubric, req.Options, req.Topics);

        await EnsureTopicsBelongToSubjectAsync(q.SubjectId, req.Topics, ct);

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var usedInExam = await conn.ExecuteScalarAsync<bool>(new CommandDefinition(
            """
            SELECT EXISTS(SELECT 1 FROM quiz_questions WHERE question_id = @Id)
                OR EXISTS(SELECT 1 FROM attempt_question_snapshots WHERE source_question_id = @Id);
            """,
            new { Id = questionId },
            cancellationToken: ct));

        db.Entry(q).Property(x => x.RowVersion).OriginalValue = req.RowVersion;
        q.Type = type;
        q.InteractionType = interactionType;
        q.InteractionConfig = normalizedConfigJson;
        q.Content = req.Content.Trim();
        q.Explanation = req.Explanation?.Trim();
        q.Difficulty = req.Difficulty;
        q.AcceptedAnswers = req.AcceptedAnswers?.GetRawText();
        q.GradingRubric = req.GradingRubric?.GetRawText();
        if (isAdmin && !string.IsNullOrWhiteSpace(req.Visibility))
        {
            q.Visibility = string.Equals(req.Visibility.Trim(), "SHARED", StringComparison.OrdinalIgnoreCase)
                ? "SHARED"
                : "PRIVATE";
        }
        if (usedInExam) q.Version += 1;

        var oldOpts = await db.QuestionOptions.Where(o => o.QuestionId == questionId).ToListAsync(ct);
        db.QuestionOptions.RemoveRange(oldOpts);
        if (req.Options is { Count: > 0 })
        {
            foreach (var opt in req.Options)
            {
                db.QuestionOptions.Add(new QuestionOption
                {
                    QuestionId = q.Id,
                    Label = opt.Label.Trim(),
                    Content = opt.Content.Trim(),
                    IsCorrect = opt.IsCorrect,
                    Position = opt.Position
                });
            }
        }

        var oldTopics = await db.QuestionTopics.Where(t => t.QuestionId == questionId).ToListAsync(ct);
        db.QuestionTopics.RemoveRange(oldTopics);
        foreach (var t in req.Topics)
        {
            db.QuestionTopics.Add(new QuestionTopic
            {
                QuestionId = q.Id,
                TopicId = t.TopicId,
                Weight = Math.Round(t.Weight, 2)
            });
        }

        await db.SaveChangesAsync(ct);
        return q;
    }

    public async Task ArchiveQuestionAsync(Guid questionId, Guid callerId, bool isAdmin, CancellationToken ct)
    {
        var q = await db.Questions.FirstOrDefaultAsync(x => x.Id == questionId, ct)
                ?? throw new NotFoundException("Question not found.");

        await EnsureAdminOrActiveTeacherAsync(callerId, isAdmin, q.SubjectId, ct);

        if (!isAdmin && q.CreatedBy != callerId)
            throw new ForbiddenException("You can only archive questions you created.");

        q.Status = "ARCHIVED";
        await db.SaveChangesAsync(ct);
    }

    private static (string CoreType, string InteractionType, string? NormalizedConfigJson) ValidateQuestionPayload(
        string rawType,
        string? rawInteractionType,
        JsonElement? interactionConfig,
        short difficulty,
        JsonElement? acceptedAnswers,
        JsonElement? gradingRubric,
        List<QuestionOptionInput>? options,
        List<QuestionTopicInput> topics)
    {
        if (difficulty is < 1 or > 5)
            throw new BadRequestException("difficulty must be between 1 and 5.");

        if (topics is null || topics.Count == 0)
            throw new BusinessRuleException("Question must map to at least 1 topic.", ErrorCode.InvalidTopicWeights);

        if (options?.Any(option => string.IsNullOrWhiteSpace(option.Content)) == true)
            throw new BadRequestException("Phương án trả lời không được để trống.");

        var weightSum = Math.Round(topics.Sum(t => t.Weight), 2);
        if (weightSum != 1.00m || topics.Any(t => t.Weight <= 0))
            throw new BusinessRuleException("Sum of question_topics weights must equal 1.00.", ErrorCode.InvalidTopicWeights);

        var interactionType = QuestionInteractionTypes.Normalize(rawInteractionType, rawType);
        var coreType = QuestionInteractionTypes.ToCoreQuestionType(interactionType);

        if (QuestionInteractionTypes.IsInteractiveStructured(interactionType) ||
            QuestionInteractionTypes.IsManualOnly(interactionType, coreType))
        {
            var rawCfg = interactionConfig.HasValue && interactionConfig.Value.ValueKind != JsonValueKind.Null
                ? interactionConfig.Value.GetRawText()
                : null;
            var (normalizedCfg, err) = QuestionInteractionSupport.ValidateAndNormalizeConfig(interactionType, rawCfg);
            if (!string.IsNullOrEmpty(err))
                throw new BadRequestException(err);
            return (coreType, interactionType, normalizedCfg);
        }

        var type = rawType.Trim().ToUpperInvariant();
        if (!string.IsNullOrWhiteSpace(rawInteractionType) && type != coreType)
            type = coreType;

        switch (type)
        {
            case "SINGLE":
                if (options is null || options.Count < 2 || options.Count(o => o.IsCorrect) != 1)
                    throw new BusinessRuleException("SINGLE choice question must have >= 2 options and exactly 1 correct option.");
                break;

            case "MULTI":
                if (options is null || options.Count < 2 || options.Count(o => o.IsCorrect) < 1)
                    throw new BusinessRuleException("MULTI choice question must have >= 2 options and >= 1 correct option.");
                break;

            case "SHORT":
                var hasAccepted = acceptedAnswers.HasValue &&
                                  acceptedAnswers.Value.ValueKind == JsonValueKind.Array &&
                                  acceptedAnswers.Value.GetArrayLength() > 0;
                if (!hasAccepted && !gradingRubric.HasValue)
                    throw new BusinessRuleException("SHORT question requires accepted_answers or grading_rubric.");
                break;

            default:
                throw new BadRequestException("type must be SINGLE, MULTI, or SHORT.");
        }

        return (type, interactionType, null);
    }

    private async Task InvalidateDagCacheAsync(Guid subjectId)
    {
        await redis.GetDatabase().KeyDeleteAsync($"topics:dag:{subjectId}");
    }
}
