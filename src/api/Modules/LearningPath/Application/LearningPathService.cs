using Shared.Kernel.Authorization;
using System.Text.Json;
using Dapper;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Modules.LearningPath.Domain;
using Modules.LearningPath.Infrastructure;
using Npgsql;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Interactions;
using Shared.Kernel.Results;

namespace Modules.LearningPath.Application;

public sealed record UpdatePathItemStatusRequest(string Status);
public sealed record EditLearningPathItemInput(Guid? Id, Guid TopicId, Guid? TargetMaterialId, Guid? TargetQuizId, string ItemType, int PriorityOrder, string? Reason);
public sealed record UpdateLearningPathRequest(string Title, string? GoalSummary, List<EditLearningPathItemInput>? Items, int RowVersion);

internal sealed class LearningPathService(
    LearningPathDbContext db,
    Microsoft.Extensions.Configuration.IConfiguration configuration,
    IQuestionBankSnapshotReader questionBankReader,
    INotificationSender notifications,
    IAuditLogger auditLogger)
{
    public async Task<object?> GetMyLearningPathAsync(Guid classId, Guid studentId, CancellationToken ct)
    {
        var path = await db.LearningPaths.AsNoTracking()
            .FirstOrDefaultAsync(lp => lp.ClassId == classId && lp.StudentId == studentId && lp.Status == "PUBLISHED", ct);

        if (path is null)
            return null;

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var items = (await conn.QueryAsync(new CommandDefinition(
            """
            SELECT lpi.id, lpi.learning_path_id, lpi.topic_id, lpi.target_material_id, lpi.target_quiz_id,
                   lpi.item_type, lpi.priority_order, lpi.reason, lpi.status, lpi.completed_at,
                   t.name AS title, lpi.priority_order AS position, lpi.topic_id AS "topicId",
                   lpi.item_type AS "itemType", lpi.completed_at AS "completedAt",
                   array_remove(ARRAY[lpi.target_material_id], NULL) AS "materialIds",
                   CASE
                       WHEN lpi.target_material_id IS NULL THEN NULL
                       WHEN m.id IS NULL OR m.is_active = false OR m.scan_status <> 'CLEAN' THEN 'UNAVAILABLE'
                       ELSE 'AVAILABLE'
                   END AS material_status
            FROM learning_path_items lpi
            JOIN topics t ON t.id = lpi.topic_id
            LEFT JOIN materials m ON m.id = lpi.target_material_id
            WHERE lpi.learning_path_id = @PathId
            ORDER BY lpi.priority_order ASC;
            """,
            new { PathId = path.Id },
            cancellationToken: ct))).ToList();

        var stepGroups = ParseStepGroups(path.GoalSummary);
        var masteryByTopic = (await db.StudentTopicMasteries.AsNoTracking()
            .Where(m => m.ClassId == classId && m.StudentId == studentId)
            .Select(m => new { m.TopicId, m.MasteryScore, m.ConfidenceLevel })
            .ToListAsync(ct))
            .ToDictionary(m => m.TopicId, m => (m.MasteryScore, m.ConfidenceLevel));

        foreach (IDictionary<string, object?> item in items)
        {
            var type = (string)item["itemType"]!;
            var topicId = (Guid)item["topicId"]!;
            item["estimatedMinutes"] = StudentHubService.EstimateMinutes(type, "");
            item["practiceConfig"] = type == "PRACTICE_QUIZ" ? new { targetQuizId = item["target_quiz_id"] } : null;
            item["pedagogicalGroup"] = ResolvePedagogicalGroup(topicId, stepGroups, masteryByTopic);
        }
        return new { path, items };
    }

    public async Task<LearningPathItem> UpdateItemStatusAsync(Guid itemId, Guid studentId, string rawStatus, CancellationToken ct)
    {
        var status = rawStatus.Trim().ToUpperInvariant();
        if (status == "DONE")
            status = "COMPLETED";
        if (status is not ("TODO" or "IN_PROGRESS" or "COMPLETED" or "SKIPPED"))
            throw new BadRequestException("status must be TODO, IN_PROGRESS, COMPLETED, DONE, or SKIPPED.");

        var item = await db.LearningPathItems.FirstOrDefaultAsync(i => i.Id == itemId, ct)
                   ?? throw new NotFoundException("Learning path item not found.");

        var path = await db.LearningPaths.AsNoTracking().FirstAsync(lp => lp.Id == item.LearningPathId, ct);
        if (path.StudentId != studentId)
            throw new ForbiddenException();

        item.Status = status;
        item.CompletedAt = status == "COMPLETED" ? DateTimeOffset.UtcNow : null;
        item.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(ct);

        return item;
    }

    public async Task<object> StartPracticeFromItemAsync(Guid itemId, Guid studentId, CancellationToken ct)
    {
        var item = await db.LearningPathItems.AsNoTracking().FirstOrDefaultAsync(i => i.Id == itemId, ct)
                   ?? throw new NotFoundException("Learning path item not found.");

        var path = await db.LearningPaths.AsNoTracking().FirstAsync(lp => lp.Id == item.LearningPathId, ct);
        if (path.StudentId != studentId)
            throw new ForbiddenException();

        // UC-05 step 6: select questions by topic & difficulty 1 level below current mastery
        var mastery = await db.StudentTopicMasteries.AsNoTracking()
            .Where(m => m.StudentId == studentId && m.ClassId == path.ClassId && m.TopicId == item.TopicId && m.ConfidenceLevel >= MasteryRules.MinimumConfidence)
            .Select(m => (decimal?)m.MasteryScore)
            .FirstOrDefaultAsync(ct) ?? 0.50m;

        short maxDifficulty = mastery switch
        {
            >= MasteryRules.Strong => 2, // STRONG -> medium (1 level below hard)
            >= MasteryRules.Gap => 1, // SHAKY -> easy (1 level below medium)
            _ => 1 // GAP -> foundational
        };

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);
        var scope = await conn.QuerySingleAsync<(Guid TeacherId, Guid SubjectId)>(new CommandDefinition(
            "SELECT owner_teacher_id, subject_id FROM classes WHERE id = @ClassId",
            new { path.ClassId }, cancellationToken: ct));
        var practiceQuestions = await questionBankReader.GetAdaptivePracticeQuestionsAsync(
            scope.TeacherId, scope.SubjectId, item.TopicId, maxDifficulty, 5, path.ClassId, ct);
        if (practiceQuestions.Count == 0)
        {
            // UC-05 Exception E3: no practice questions left -> suggest reviewing material only, no error!
            return new
            {
                practiceAvailable = false,
                fallbackMaterialId = item.TargetMaterialId,
                message = "Không còn câu hỏi luyện tập cho chủ đề này; vui lòng ôn học liệu và báo giáo viên bổ sung câu hỏi."
            };
        }

        var quizId = await conn.ExecuteScalarAsync<Guid?>(new CommandDefinition(
            "SELECT id FROM quizzes WHERE class_id = @ClassId AND (@TargetQuizId::uuid IS NULL OR id = @TargetQuizId) ORDER BY created_at DESC LIMIT 1;",
            new { path.ClassId, item.TargetQuizId },
            cancellationToken: ct));

        if (!quizId.HasValue)
        {
            return new
            {
                practiceAvailable = false,
                fallbackMaterialId = item.TargetMaterialId,
                message = "Chưa có đề khung trong lớp để khởi tạo lượt luyện tập."
            };
        }

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var dbTx = tx.GetDbTransaction();
        var nextNumber = await AttemptSession.NextNumberAsync(conn, dbTx, quizId.Value, studentId, ct);

        var practiceAttemptId = Guid.NewGuid();
        var now = DateTimeOffset.UtcNow;
        decimal totalPts = practiceQuestions.Count;

        await conn.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO quiz_attempts
                (id, quiz_id, student_id, attempt_number, attempt_mode, seed, status, started_at, deadline_at, max_score, created_at, updated_at)
            VALUES
                (@AttemptId, @QuizId, @StudentId, @AttemptNum, 'PRACTICE', 'practice', 'IN_PROGRESS', @Now, @Now + interval '180 minutes', @MaxScore, @Now, @Now);
            """,
            new { AttemptId = practiceAttemptId, QuizId = quizId.Value, StudentId = studentId, AttemptNum = nextNumber, Now = now, MaxScore = totalPts },
            transaction: dbTx,
            cancellationToken: ct));

        var pos = 1;
        var publicList = new List<object>();
        foreach (var q in practiceQuestions)
        {
            var snapId = Guid.NewGuid();
            var optsJson = JsonSerializer.Serialize(q.Options.Select(o => new { id = o.Id, label = o.Label, content = o.Content }));
            var correctIds = q.Options.Where(o => o.IsCorrect).Select(o => o.Id).ToArray();
            var twJson = JsonSerializer.Serialize(q.Topics.Select(t => new { topic_id = t.TopicId, weight = t.Weight }));
            var interactionType = QuestionInteractionTypes.Normalize(q.InteractionType, q.Type);
            var (pubCfg, ansCfg) = QuestionInteractionSupport.BuildPublicAndAnswerSnapshots(
                interactionType, q.InteractionConfigJson, Random.Shared);

            await conn.ExecuteAsync(new CommandDefinition(
                """
                INSERT INTO attempt_question_snapshots
                    (id, attempt_id, source_question_id, position, type, interaction_type, interaction_config, content_snapshot, options_snapshot, max_points, correct_option_ids, correct_interaction_answer, accepted_answers, grading_rubric, explanation, topic_weights_snapshot)
                VALUES
                    (@SnapId, @AttemptId, @SourceId, @Pos, @Type, @InteractionType, CAST(@PubCfg AS jsonb), @Content, CAST(@Opts AS jsonb), 1.00, @CorrectIds, CAST(@AnsCfg AS jsonb), CAST(@Accepted AS jsonb), CAST(@Rubric AS jsonb), @Expl, CAST(@Tw AS jsonb));
                """,
                new
                {
                    SnapId = snapId,
                    AttemptId = practiceAttemptId,
                    SourceId = q.Id,
                    Pos = pos,
                    q.Type,
                    InteractionType = interactionType,
                    PubCfg = pubCfg,
                    q.Content,
                    Opts = optsJson,
                    CorrectIds = correctIds,
                    AnsCfg = ansCfg,
                    Accepted = q.AcceptedAnswersJson,
                    Rubric = q.GradingRubricJson,
                    Expl = q.Explanation,
                    Tw = twJson
                },
                transaction: dbTx,
                cancellationToken: ct));

            publicList.Add(new
            {
                id = snapId,
                attemptId = practiceAttemptId,
                position = pos,
                type = q.Type,
                interactionType,
                interactionConfig = string.IsNullOrWhiteSpace(pubCfg) ? (JsonElement?)null : JsonDocument.Parse(pubCfg).RootElement,
                contentSnapshot = q.Content,
                optionsSnapshot = JsonDocument.Parse(optsJson).RootElement,
                maxPoints = 1.00m
            });
            pos++;
        }

        await tx.CommitAsync(ct);

        return new
        {
            practiceAvailable = true,
            attemptId = practiceAttemptId,
            quizId = quizId.Value,
            attemptMode = "PRACTICE",
            sessionToken = AttemptSession.PracticeToken(studentId, practiceAttemptId, configuration["Auth:Jwt:SigningKey"]!),
            targetMaxDifficulty = maxDifficulty,
            questions = publicList
        };
    }

    public async Task<object> GetMyProgressAsync(Guid classId, Guid studentId, CancellationToken ct)
    {
        var masteries = await db.StudentTopicMasteries.AsNoTracking()
            .Where(m => m.ClassId == classId && m.StudentId == studentId)
            .OrderBy(m => m.MasteryScore)
            .ToListAsync(ct);

        return new
        {
            classId,
            studentId,
            thresholds = MasteryRules.Thresholds,
            topicCount = masteries.Count,
            avgMastery = masteries.Count > 0 ? Math.Round(masteries.Average(m => m.MasteryScore), 3) : 0m,
            masteries
        };
    }

    public async Task<List<object>> GetClassLearningPathsAsync(Guid classId, CancellationToken ct)
    {
        var paths = await db.LearningPaths.AsNoTracking().Where(lp => lp.ClassId == classId)
            .OrderByDescending(lp => lp.CreatedAt).ToListAsync(ct);
        var ids = paths.Select(p => p.Id).ToArray();
        var items = await db.LearningPathItems.AsNoTracking().Where(i => ids.Contains(i.LearningPathId))
            .OrderBy(i => i.PriorityOrder).ToListAsync(ct);
        var names = (await db.Database.GetDbConnection().QueryAsync<(Guid Id, string Name)>(new CommandDefinition(
            "SELECT id, name FROM topics WHERE id = ANY(@Ids)",
            new { Ids = items.Select(i => i.TopicId).Distinct().ToArray() }, cancellationToken: ct)))
            .ToDictionary(t => t.Id, t => t.Name);
        var allStudentIds = paths.Select(path => path.StudentId).Distinct().ToArray();
        var currentMasteries = (await db.StudentTopicMasteries.AsNoTracking()
            .Where(m => m.ClassId == classId && allStudentIds.Contains(m.StudentId))
            .Select(m => new { m.StudentId, m.TopicId, m.MasteryScore, m.ConfidenceLevel }).ToListAsync(ct))
            .ToDictionary(m => (m.StudentId, m.TopicId), m => (m.MasteryScore, m.ConfidenceLevel));
        decimal Drift(LearningPathEntity path)
        {
            if (path.Status != "DRAFT" || string.IsNullOrWhiteSpace(path.MasterySnapshot)) return 0;
            var snapshot = JsonSerializer.Deserialize<Dictionary<Guid, decimal>>(path.MasterySnapshot) ?? [];
            return snapshot.Select(pair => currentMasteries.TryGetValue((path.StudentId, pair.Key), out var m)
                ? Math.Abs(m.MasteryScore - pair.Value) : 0m).DefaultIfEmpty().Max();
        }
        var byPath = items.ToLookup(i => i.LearningPathId);
        return paths.Select(p =>
        {
            var drift = Drift(p);
            var stepGroups = ParseStepGroups(p.GoalSummary);
            return (object)new
            {
                isStale = drift > 0.05m, masteryDrift = drift,
                p.Id, p.ClassId, p.StudentId, p.GeneratedByJobId, p.Title, p.GoalSummary, p.Status, p.Source,
                p.MasterySnapshot, p.Fingerprint, p.PublishedAt, p.RowVersion, p.CreatedAt, p.UpdatedAt,
                items = byPath[p.Id].Select(i => new
                {
                    i.Id, i.TopicId, i.ItemType, i.PriorityOrder, i.Status, i.CompletedAt, i.Reason,
                    i.TargetMaterialId, i.TargetQuizId, position = i.PriorityOrder, title = names.GetValueOrDefault(i.TopicId),
                    materialIds = i.TargetMaterialId is Guid id ? new[] { id } : Array.Empty<Guid>(),
                    practiceConfig = i.ItemType == "PRACTICE_QUIZ" ? new { i.TargetQuizId } : null,
                    estimatedMinutes = StudentHubService.EstimateMinutes(i.ItemType, ""),
                    pedagogicalGroup = ResolvePedagogicalGroup(
                        i.TopicId,
                        stepGroups,
                        currentMasteries.TryGetValue((p.StudentId, i.TopicId), out var m) ? m : ((decimal, decimal)?)null)
                })
            };
        }).ToList();
    }

    public async Task<LearningPathEntity> UpdateLearningPathAsync(Guid pathId, Guid actorId, UpdateLearningPathRequest req, CancellationToken ct)
    {
        var path = await db.LearningPaths.FirstOrDefaultAsync(lp => lp.Id == pathId, ct)
                   ?? throw new NotFoundException("Learning path not found.");

        if (req.RowVersion != path.RowVersion)
            throw new ConflictException("Concurrency conflict on learning path.", ErrorCode.ConcurrencyConflict);

        db.Entry(path).Property(x => x.RowVersion).OriginalValue = req.RowVersion;
        path.Title = req.Title.Trim();
        path.GoalSummary = MergeGoalSummaryPreservingInsights(path.GoalSummary, req.GoalSummary);
        path.Source = "TEACHER_EDITED";

        path.UpdatedAt = DateTimeOffset.UtcNow;
        if (req.Items != null)
        {
            var remaining = await db.LearningPathItems.Where(i => i.LearningPathId == pathId)
                .ToDictionaryAsync(i => i.Id, ct);
            foreach (var it in req.Items)
            {
                if (it.ItemType is not ("REVIEW_MATERIAL" or "PRACTICE_QUIZ" or "REMEDIAL_ASSIGNMENT"))
                    throw new BadRequestException("Loại chặng học tập không hợp lệ.");
                if (it.TopicId == Guid.Empty) throw new BadRequestException("Chặng cần có chủ đề.");
                LearningPathItem item;
                if (it.Id is Guid id)
                {
                    if (!remaining.Remove(id, out var existing))
                        throw new BadRequestException("Chặng bị trùng hoặc không thuộc lộ trình.");
                    item = existing;
                }
                else
                {
                    item = new LearningPathItem { LearningPathId = pathId };
                    db.LearningPathItems.Add(item);
                }
                item.TopicId = it.TopicId;
                item.TargetMaterialId = it.TargetMaterialId;
                item.TargetQuizId = it.TargetQuizId;
                item.ItemType = it.ItemType;
                item.PriorityOrder = it.PriorityOrder;
                item.Reason = it.Reason;
            }
            db.LearningPathItems.RemoveRange(remaining.Values);
        }

        await db.SaveClassWriteAsync(actorId, path.ClassId, "LEARNING_PATH_UPDATED", "LEARNING_PATH", pathId, ct);
        return path;
    }

    public async Task<object> PublishLearningPathAsync(Guid pathId, Guid teacherId, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var path = await db.LearningPaths.FirstOrDefaultAsync(lp => lp.Id == pathId, ct)
                   ?? throw new NotFoundException("Learning path not found.");

        if (path.Status is not ("DRAFT" or "PUBLISHED"))
            throw new BusinessRuleException($"Cannot publish learning path in status '{path.Status}'.");

        await db.Database.ExecuteSqlRawAsync(
            "SELECT pg_advisory_xact_lock(hashtext('lp:' || {0} || ':' || {1}))",
            [path.StudentId.ToString(), path.ClassId.ToString()],
            ct);

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        var dbTx = tx.GetDbTransaction();

        await conn.ExecuteAsync(new CommandDefinition(
            """
            UPDATE learning_paths
            SET status = 'SUPERSEDED', updated_at = now()
            WHERE student_id = @StudentId AND class_id = @ClassId AND status = 'PUBLISHED' AND id <> @PathId;
            """,
            new { path.StudentId, path.ClassId, PathId = pathId },
            transaction: dbTx,
            cancellationToken: ct));

        path.Status = "PUBLISHED";
        path.PublishedAt = DateTimeOffset.UtcNow;
        var audited = await db.SaveClassWriteAsync(teacherId, path.ClassId, "LEARNING_PATH_PUBLISHED", "LEARNING_PATH", pathId, ct);
        await tx.CommitAsync(ct);

        await notifications.SendAsync(
            path.StudentId,
            "LEARNING_PATH_PUBLISHED",
            "Lộ trình học tập mới đã được duyệt",
            path.Title,
            new { path.Id, path.ClassId },
            ct);

        if (!audited) await auditLogger.LogAsync(teacherId, "LEARNING_PATH_PUBLISHED", "LEARNING_PATH", pathId.ToString(), ct: ct);

        return new { path };
    }

    public async Task<LearningPathEntity> RejectLearningPathAsync(Guid pathId, Guid teacherId, CancellationToken ct)
    {
        var path = await db.LearningPaths.FirstOrDefaultAsync(lp => lp.Id == pathId, ct)
                   ?? throw new NotFoundException("Learning path not found.");

        path.Status = "REJECTED";
        var audited = await db.SaveClassWriteAsync(teacherId, path.ClassId, "LEARNING_PATH_REJECTED", "LEARNING_PATH", pathId, ct);
        if (!audited) await auditLogger.LogAsync(teacherId, "LEARNING_PATH_REJECTED", "LEARNING_PATH", pathId.ToString(), ct: ct);
        return path;
    }

    private static Dictionary<string, string> ParseStepGroups(string? rawGoalSummary)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(rawGoalSummary))
            return result;

        try
        {
            using var doc = JsonDocument.Parse(rawGoalSummary);
            if (doc.RootElement.ValueKind == JsonValueKind.Object &&
                doc.RootElement.TryGetProperty("step_groups", out var groupsEl) &&
                groupsEl.ValueKind == JsonValueKind.Object)
            {
                foreach (var prop in groupsEl.EnumerateObject())
                {
                    if (prop.Value.ValueKind == JsonValueKind.String)
                    {
                        var val = prop.Value.GetString()?.Trim().ToUpperInvariant();
                        if (val is "ADD" or "REINFORCE")
                            result[prop.Name] = val;
                    }
                }
            }
        }
        catch (JsonException)
        {
            // Plain text goal_summary
        }
        return result;
    }

    private static string ResolvePedagogicalGroup(
        Guid topicId,
        Dictionary<string, string> stepGroups,
        Dictionary<Guid, (decimal MasteryScore, decimal ConfidenceLevel)> masteryByTopic)
    {
        var mastery = masteryByTopic.TryGetValue(topicId, out var m) ? m : ((decimal, decimal)?)null;
        return ResolvePedagogicalGroup(topicId, stepGroups, mastery);
    }

    private static string ResolvePedagogicalGroup(
        Guid topicId,
        Dictionary<string, string> stepGroups,
        (decimal MasteryScore, decimal ConfidenceLevel)? mastery)
    {
        if (stepGroups.TryGetValue(topicId.ToString(), out var explicitGroup))
            return explicitGroup;

        if (mastery.HasValue && MasteryRules.Classify(mastery.Value.MasteryScore, mastery.Value.ConfidenceLevel) == "GAP")
            return "ADD";

        return "REINFORCE";
    }

    private static string? MergeGoalSummaryPreservingInsights(string? existingRaw, string? incomingRaw)
    {
        var trimmedIncoming = incomingRaw?.Trim();
        if (string.IsNullOrWhiteSpace(trimmedIncoming))
            return null;

        // If caller explicitly sends structured JSON with a "summary" field, store it directly.
        if (trimmedIncoming.StartsWith('{'))
        {
            try
            {
                using var incomingDoc = JsonDocument.Parse(trimmedIncoming);
                if (incomingDoc.RootElement.ValueKind == JsonValueKind.Object &&
                    incomingDoc.RootElement.TryGetProperty("summary", out _))
                {
                    return trimmedIncoming;
                }
            }
            catch (JsonException)
            {
                // Treat as plain text
            }
        }

        // Preserve existing strengths / weaknesses / step_groups when teacher edits summary text.
        if (!string.IsNullOrWhiteSpace(existingRaw) && existingRaw.TrimStart().StartsWith('{'))
        {
            try
            {
                var node = System.Text.Json.Nodes.JsonNode.Parse(existingRaw)?.AsObject();
                if (node is not null && node.ContainsKey("summary"))
                {
                    node["summary"] = trimmedIncoming;
                    return node.ToJsonString();
                }
            }
            catch (JsonException)
            {
                // Existing goal_summary was plain text
            }
        }

        return trimmedIncoming;
    }
}
