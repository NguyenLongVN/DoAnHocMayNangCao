using System.Text.Json;
using Dapper;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Modules.LearningPath.Domain;
using Modules.LearningPath.Infrastructure;
using Npgsql;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Results;

namespace Modules.LearningPath.Application;

public sealed record UpdatePathItemStatusRequest(string Status);
public sealed record EditLearningPathItemInput(Guid? Id, Guid TopicId, Guid? TargetMaterialId, Guid? TargetQuizId, string ItemType, int PriorityOrder, string? Reason);
public sealed record UpdateLearningPathRequest(string Title, string? GoalSummary, List<EditLearningPathItemInput> Items, int RowVersion);

internal sealed class LearningPathService(
    LearningPathDbContext db,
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
                   CASE
                       WHEN lpi.target_material_id IS NULL THEN NULL
                       WHEN m.id IS NULL OR m.is_active = false OR m.scan_status = 'REJECTED' THEN 'UNAVAILABLE'
                       ELSE 'AVAILABLE'
                   END AS material_status
            FROM learning_path_items lpi
            LEFT JOIN materials m ON m.id = lpi.target_material_id
            WHERE lpi.learning_path_id = @PathId
            ORDER BY lpi.priority_order ASC;
            """,
            new { PathId = path.Id },
            cancellationToken: ct))).ToList();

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
            .Where(m => m.StudentId == studentId && m.ClassId == path.ClassId && m.TopicId == item.TopicId)
            .Select(m => (decimal?)m.MasteryScore)
            .FirstOrDefaultAsync(ct) ?? 0.50m;

        short maxDifficulty = mastery switch
        {
            > 0.80m => 2, // STRONG -> medium (1 level below hard)
            >= 0.50m => 1, // SHAKY -> easy (1 level below medium)
            _ => 1 // GAP -> foundational
        };

        var practiceQuestions = await questionBankReader.GetAdaptivePracticeQuestionsAsync(item.TopicId, maxDifficulty, 5, ct);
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

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var quizId = item.TargetQuizId ?? await conn.ExecuteScalarAsync<Guid?>(new CommandDefinition(
            "SELECT id FROM quizzes WHERE class_id = @ClassId ORDER BY created_at DESC LIMIT 1;",
            new { path.ClassId },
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

        var nextNumber = await conn.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT COALESCE(MAX(attempt_number), 0) + 1 FROM quiz_attempts WHERE quiz_id = @QuizId AND student_id = @StudentId;",
            new { QuizId = quizId.Value, StudentId = studentId },
            cancellationToken: ct));

        var practiceAttemptId = Guid.NewGuid();
        var now = DateTimeOffset.UtcNow;
        decimal totalPts = practiceQuestions.Count;

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var dbTx = tx.GetDbTransaction();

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

            await conn.ExecuteAsync(new CommandDefinition(
                """
                INSERT INTO attempt_question_snapshots
                    (id, attempt_id, source_question_id, position, type, content_snapshot, options_snapshot, max_points, correct_option_ids, accepted_answers, grading_rubric, explanation, topic_weights_snapshot)
                VALUES
                    (@SnapId, @AttemptId, @SourceId, @Pos, @Type, @Content, CAST(@Opts AS jsonb), 1.00, @CorrectIds, CAST(@Accepted AS jsonb), CAST(@Rubric AS jsonb), @Expl, CAST(@Tw AS jsonb));
                """,
                new
                {
                    SnapId = snapId,
                    AttemptId = practiceAttemptId,
                    SourceId = q.Id,
                    Pos = pos,
                    q.Type,
                    q.Content,
                    Opts = optsJson,
                    CorrectIds = correctIds,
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
            topicCount = masteries.Count,
            avgMastery = masteries.Count > 0 ? Math.Round(masteries.Average(m => m.MasteryScore), 3) : 0m,
            masteries
        };
    }

    public async Task<List<LearningPathEntity>> GetClassLearningPathsAsync(Guid classId, CancellationToken ct)
        => await db.LearningPaths.AsNoTracking()
            .Where(lp => lp.ClassId == classId)
            .OrderByDescending(lp => lp.CreatedAt)
            .ToListAsync(ct);

    public async Task<LearningPathEntity> UpdateLearningPathAsync(Guid pathId, UpdateLearningPathRequest req, CancellationToken ct)
    {
        var path = await db.LearningPaths.FirstOrDefaultAsync(lp => lp.Id == pathId, ct)
                   ?? throw new NotFoundException("Learning path not found.");

        if (req.RowVersion != path.RowVersion)
            throw new ConflictException("Concurrency conflict on learning path.", ErrorCode.ConcurrencyConflict);

        db.Entry(path).Property(x => x.RowVersion).OriginalValue = req.RowVersion;
        path.Title = req.Title.Trim();
        path.GoalSummary = req.GoalSummary?.Trim();
        path.Source = "TEACHER_EDITED";

        var oldItems = await db.LearningPathItems.Where(i => i.LearningPathId == pathId).ToListAsync(ct);
        db.LearningPathItems.RemoveRange(oldItems);

        foreach (var it in req.Items)
        {
            db.LearningPathItems.Add(new LearningPathItem
            {
                LearningPathId = pathId,
                TopicId = it.TopicId,
                TargetMaterialId = it.TargetMaterialId,
                TargetQuizId = it.TargetQuizId,
                ItemType = it.ItemType,
                PriorityOrder = it.PriorityOrder,
                Reason = it.Reason,
                Status = "TODO"
            });
        }

        await db.SaveChangesAsync(ct);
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

        // Warn if current mastery has drifted since DRAFT generation
        var drifted = false;
        if (!string.IsNullOrWhiteSpace(path.MasterySnapshot))
        {
            var snap = JsonSerializer.Deserialize<Dictionary<string, decimal>>(path.MasterySnapshot) ?? [];
            var current = await db.StudentTopicMasteries.AsNoTracking()
                .Where(m => m.StudentId == path.StudentId && m.ClassId == path.ClassId)
                .ToDictionaryAsync(m => m.TopicId.ToString(), m => m.MasteryScore, ct);

            drifted = snap.Any(kvp => current.TryGetValue(kvp.Key, out var cur) && Math.Abs(cur - kvp.Value) > 0.05m);
        }

        path.Status = "PUBLISHED";
        path.PublishedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        await notifications.SendAsync(
            path.StudentId,
            "LEARNING_PATH_PUBLISHED",
            "Lộ trình học tập mới đã được duyệt",
            path.Title,
            new { path.Id, path.ClassId },
            ct);

        await auditLogger.LogAsync(teacherId, "LEARNING_PATH_PUBLISHED", "LEARNING_PATH", pathId.ToString(), ct: ct);

        return new { path, masteryDriftedWarning = drifted };
    }

    public async Task<LearningPathEntity> RejectLearningPathAsync(Guid pathId, Guid teacherId, CancellationToken ct)
    {
        var path = await db.LearningPaths.FirstOrDefaultAsync(lp => lp.Id == pathId, ct)
                   ?? throw new NotFoundException("Learning path not found.");

        path.Status = "REJECTED";
        await db.SaveChangesAsync(ct);
        await auditLogger.LogAsync(teacherId, "LEARNING_PATH_REJECTED", "LEARNING_PATH", pathId.ToString(), ct: ct);
        return path;
    }
}
