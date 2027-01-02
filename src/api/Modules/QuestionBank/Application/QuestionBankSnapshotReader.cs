using System.Data.Common;
using Dapper;
using Microsoft.EntityFrameworkCore;
using Modules.QuestionBank.Infrastructure;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;

namespace Modules.QuestionBank.Application;

internal static class QuestionVisibility
{
    public static IQueryable<Domain.Question> VisibleTo(this IQueryable<Domain.Question> questions,
        Guid teacherId, Guid subjectId, bool isAdmin = false, Guid? classId = null)
    {
        if (!classId.HasValue)
            return questions.Where(_ => false);

        return questions.Where(q =>
            q.SubjectId == subjectId
            && q.Status == "ACTIVE"
            && q.ClassId == classId.Value);
    }
}

internal sealed class QuestionBankSnapshotReader(QuestionBankDbContext db) : IQuestionBankSnapshotReader
{
    public async Task<IReadOnlyList<SnapshotSourceQuestion>> GetQuestionsByIdsAsync(
        Guid teacherId,
        Guid subjectId,
        IReadOnlyCollection<Guid> questionIds,
        Guid? classId = null,
        CancellationToken ct = default)
    {
        if (questionIds.Count == 0)
            return [];

        var questions = await db.Questions.AsNoTracking().VisibleTo(teacherId, subjectId, false, classId)
            .Where(q => questionIds.Contains(q.Id))
            .ToListAsync(ct);

        return await HydrateAsync(questions, ct);
    }

    public async Task<IReadOnlyList<SnapshotSourceQuestion>> GetActiveQuestionsByTopicAndDifficultyAsync(
        Guid teacherId,
        Guid subjectId,
        Guid topicId,
        short difficulty,
        Guid? classId = null,
        CancellationToken ct = default)
    {
        var questions = await (
            from q in db.Questions.AsNoTracking().VisibleTo(teacherId, subjectId, false, classId)
            join qt in db.QuestionTopics.AsNoTracking() on q.Id equals qt.QuestionId
            where q.Difficulty == difficulty
                  && qt.TopicId == topicId
            select q
        ).Distinct().ToListAsync(ct);

        return await HydrateAsync(questions, ct);
    }

    public async Task<int> CountActiveQuestionsAsync(
        Guid teacherId,
        Guid subjectId,
        Guid topicId,
        short difficulty,
        Guid? classId = null,
        CancellationToken ct = default)
    {
        return await (
            from q in db.Questions.AsNoTracking().VisibleTo(teacherId, subjectId, false, classId)
            join qt in db.QuestionTopics.AsNoTracking() on q.Id equals qt.QuestionId
            where q.Difficulty == difficulty
                  && qt.TopicId == topicId
            select q.Id
        ).Distinct().CountAsync(ct);
    }

    public async Task<IReadOnlyList<SnapshotSourceQuestion>> GetAdaptivePracticeQuestionsAsync(
        Guid teacherId,
        Guid subjectId,
        Guid topicId,
        short maxDifficulty,
        int limit = 5,
        Guid? classId = null,
        CancellationToken ct = default)
    {
        var questions = await (
            from q in db.Questions.AsNoTracking().VisibleTo(teacherId, subjectId, false, classId)
            join qt in db.QuestionTopics.AsNoTracking() on q.Id equals qt.QuestionId
            where q.Difficulty <= maxDifficulty
                  && qt.TopicId == topicId
            orderby q.Difficulty descending, q.CreatedAt descending
            select q
        ).Distinct().Take(limit).ToListAsync(ct);

        return await HydrateAsync(questions, ct);
    }

    private async Task<IReadOnlyList<SnapshotSourceQuestion>> HydrateAsync(
        List<Domain.Question> questions,
        CancellationToken ct)
    {
        if (questions.Count == 0)
            return [];

        var ids = questions.Select(q => q.Id).ToList();
        var options = await db.QuestionOptions.AsNoTracking()
            .Where(o => ids.Contains(o.QuestionId))
            .OrderBy(o => o.Position)
            .ToListAsync(ct);

        var topics = await db.QuestionTopics.AsNoTracking()
            .Where(t => ids.Contains(t.QuestionId))
            .ToListAsync(ct);

        var optLookup = options.ToLookup(o => o.QuestionId);
        var topicLookup = topics.ToLookup(t => t.QuestionId);

        return questions.Select(q => new SnapshotSourceQuestion(
            q.Id,
            q.Type,
            q.Content,
            q.Explanation,
            q.Difficulty,
            q.AcceptedAnswers,
            q.GradingRubric,
            optLookup[q.Id].Select(o => new SnapshotSourceOption(o.Id, o.Label, o.Content, o.IsCorrect, o.Position)).ToList(),
            topicLookup[q.Id].Select(t => new SnapshotSourceTopicWeight(t.TopicId, t.Weight)).ToList(),
            q.CreatedBy,
            q.RowVersion,
            q.InteractionType,
            q.InteractionConfig
        )).ToList();
    }
}

internal sealed class QuestionBankCloner : IQuestionBankCloner
{
    private sealed class SourceQuestionRow
    {
        public Guid Id { get; init; }
        public Guid SubjectId { get; init; }
        public Guid? ClassId { get; init; }
        public Guid CreatedBy { get; init; }
        public string Type { get; init; } = "SINGLE";
        public string? InteractionType { get; init; }
        public string? InteractionConfig { get; init; }
        public string Content { get; init; } = string.Empty;
        public string? Explanation { get; init; }
        public short Difficulty { get; init; }
        public string? AcceptedAnswers { get; init; }
        public string? GradingRubric { get; init; }
        public string Status { get; init; } = "ACTIVE";
    }

    private sealed class SourceOptionRow
    {
        public Guid Id { get; init; }
        public Guid QuestionId { get; init; }
        public string Label { get; init; } = string.Empty;
        public string Content { get; init; } = string.Empty;
        public bool IsCorrect { get; init; }
        public int Position { get; init; }
    }

    private sealed class SourceTopicRow
    {
        public Guid QuestionId { get; init; }
        public Guid TopicId { get; init; }
        public decimal Weight { get; init; }
    }

    public async Task<Dictionary<Guid, Guid>> CloneQuestionsInTransactionAsync(
        DbConnection connection,
        DbTransaction transaction,
        Guid sourceClassId,
        Guid targetClassId,
        Guid targetSubjectId,
        Guid callerId,
        IReadOnlyCollection<Guid> questionIds,
        bool includeArchived = false,
        CancellationToken ct = default)
    {
        var distinctIds = questionIds.Where(id => id != Guid.Empty).Distinct().ToArray();
        var map = new Dictionary<Guid, Guid>();
        if (distinctIds.Length == 0)
            return map;

        var sql = includeArchived
            ? """
              SELECT id AS Id, subject_id AS SubjectId, class_id AS ClassId, created_by AS CreatedBy,
                     type AS Type, interaction_type AS InteractionType, interaction_config::text AS InteractionConfig,
                     content AS Content, explanation AS Explanation, difficulty AS Difficulty,
                     accepted_answers::text AS AcceptedAnswers, grading_rubric::text AS GradingRubric, status AS Status
              FROM questions
              WHERE id = ANY(@Ids) AND class_id = @SourceClassId;
              """
            : """
              SELECT id AS Id, subject_id AS SubjectId, class_id AS ClassId, created_by AS CreatedBy,
                     type AS Type, interaction_type AS InteractionType, interaction_config::text AS InteractionConfig,
                     content AS Content, explanation AS Explanation, difficulty AS Difficulty,
                     accepted_answers::text AS AcceptedAnswers, grading_rubric::text AS GradingRubric, status AS Status
              FROM questions
              WHERE id = ANY(@Ids) AND class_id = @SourceClassId AND status = 'ACTIVE';
              """;

        var sources = (await connection.QueryAsync<SourceQuestionRow>(new CommandDefinition(
            sql,
            new { Ids = distinctIds, SourceClassId = sourceClassId },
            transaction: transaction,
            cancellationToken: ct))).ToDictionary(x => x.Id);

        if (sources.Count != distinctIds.Length)
            throw new BadRequestException("Có câu hỏi không tồn tại, đã lưu trữ hoặc không thuộc lớp nguồn.");

        var options = (await connection.QueryAsync<SourceOptionRow>(new CommandDefinition(
            """
            SELECT id AS Id, question_id AS QuestionId, label AS Label, content AS Content,
                   is_correct AS IsCorrect, position AS Position
            FROM question_options
            WHERE question_id = ANY(@Ids)
            ORDER BY position;
            """,
            new { Ids = distinctIds },
            transaction: transaction,
            cancellationToken: ct))).ToLookup(x => x.QuestionId);

        var topics = (await connection.QueryAsync<SourceTopicRow>(new CommandDefinition(
            """
            SELECT question_id AS QuestionId, topic_id AS TopicId, weight AS Weight
            FROM question_topics
            WHERE question_id = ANY(@Ids);
            """,
            new { Ids = distinctIds },
            transaction: transaction,
            cancellationToken: ct))).ToLookup(x => x.QuestionId);

        var now = DateTimeOffset.UtcNow;

        foreach (var sourceId in distinctIds)
        {
            var src = sources[sourceId];
            var newId = Guid.NewGuid();
            map[sourceId] = newId;

            await connection.ExecuteAsync(new CommandDefinition(
                """
                INSERT INTO questions
                    (id, subject_id, class_id, created_by, type, interaction_type, interaction_config,
                     content, explanation, difficulty, accepted_answers, grading_rubric,
                     version, status, visibility, row_version, created_at, updated_at)
                VALUES
                    (@Id, @SubjectId, @ClassId, @CreatedBy, @Type, @InteractionType, CAST(@InteractionConfig AS jsonb),
                     @Content, @Explanation, @Difficulty, CAST(@AcceptedAnswers AS jsonb), CAST(@GradingRubric AS jsonb),
                     1, 'ACTIVE', 'PRIVATE', 1, @Now, @Now);
                """,
                new
                {
                    Id = newId,
                    SubjectId = targetSubjectId,
                    ClassId = targetClassId,
                    CreatedBy = callerId,
                    src.Type,
                    src.InteractionType,
                    src.InteractionConfig,
                    src.Content,
                    src.Explanation,
                    src.Difficulty,
                    src.AcceptedAnswers,
                    src.GradingRubric,
                    Now = now
                },
                transaction: transaction,
                cancellationToken: ct));

            foreach (var opt in options[sourceId])
            {
                await connection.ExecuteAsync(new CommandDefinition(
                    """
                    INSERT INTO question_options (id, question_id, label, content, is_correct, position)
                    VALUES (@Id, @QuestionId, @Label, @Content, @IsCorrect, @Position);
                    """,
                    new
                    {
                        Id = Guid.NewGuid(),
                        QuestionId = newId,
                        opt.Label,
                        opt.Content,
                        opt.IsCorrect,
                        opt.Position
                    },
                    transaction: transaction,
                    cancellationToken: ct));
            }

            foreach (var tp in topics[sourceId])
            {
                await connection.ExecuteAsync(new CommandDefinition(
                    """
                    INSERT INTO question_topics (question_id, topic_id, weight)
                    VALUES (@QuestionId, @TopicId, @Weight);
                    """,
                    new
                    {
                        QuestionId = newId,
                        tp.TopicId,
                        tp.Weight
                    },
                    transaction: transaction,
                    cancellationToken: ct));
            }
        }

        return map;
    }
}
