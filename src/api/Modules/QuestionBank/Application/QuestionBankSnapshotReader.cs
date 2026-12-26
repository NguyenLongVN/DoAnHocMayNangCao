using Microsoft.EntityFrameworkCore;
using Modules.QuestionBank.Infrastructure;
using Shared.Kernel.Contracts;

namespace Modules.QuestionBank.Application;

internal static class QuestionVisibility
{
    public static IQueryable<Domain.Question> VisibleTo(this IQueryable<Domain.Question> questions,
        Guid teacherId, Guid subjectId, bool isAdmin = false) =>
        questions.Where(q => q.SubjectId == subjectId && q.Status == "ACTIVE" &&
            (isAdmin || q.CreatedBy == teacherId || q.Visibility == "SHARED"));
}

internal sealed class QuestionBankSnapshotReader(QuestionBankDbContext db) : IQuestionBankSnapshotReader
{
    public async Task<IReadOnlyList<SnapshotSourceQuestion>> GetQuestionsByIdsAsync(
        Guid teacherId,
        Guid subjectId,
        IReadOnlyCollection<Guid> questionIds,
        CancellationToken ct = default)
    {
        if (questionIds.Count == 0)
            return [];

        var questions = await db.Questions.AsNoTracking().VisibleTo(teacherId, subjectId)
            .Where(q => questionIds.Contains(q.Id))
            .ToListAsync(ct);

        return await HydrateAsync(questions, ct);
    }

    public async Task<IReadOnlyList<SnapshotSourceQuestion>> GetActiveQuestionsByTopicAndDifficultyAsync(
        Guid teacherId,
        Guid subjectId,
        Guid topicId,
        short difficulty,
        CancellationToken ct = default)
    {
        var questions = await (
            from q in db.Questions.AsNoTracking().VisibleTo(teacherId, subjectId)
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
        CancellationToken ct = default)
    {
        return await (
            from q in db.Questions.AsNoTracking().VisibleTo(teacherId, subjectId)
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
        CancellationToken ct = default)
    {
        var questions = await (
            from q in db.Questions.AsNoTracking().VisibleTo(teacherId, subjectId)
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
