namespace Shared.Kernel.Contracts;

public sealed record SnapshotSourceOption(Guid Id, string Label, string Content, bool IsCorrect, int Position);
public sealed record SnapshotSourceTopicWeight(Guid TopicId, decimal Weight);

public sealed record SnapshotSourceQuestion(
    Guid Id,
    string Type,
    string Content,
    string? Explanation,
    short Difficulty,
    string? AcceptedAnswersJson,
    string? GradingRubricJson,
    IReadOnlyList<SnapshotSourceOption> Options,
    IReadOnlyList<SnapshotSourceTopicWeight> Topics,
    Guid? CreatedBy = null,
    int RowVersion = 1,
    string? InteractionType = null,
    string? InteractionConfigJson = null);

public interface IQuestionBankSnapshotReader
{
    Task<IReadOnlyList<SnapshotSourceQuestion>> GetQuestionsByIdsAsync(
        Guid teacherId,
        Guid subjectId,
        IReadOnlyCollection<Guid> questionIds,
        CancellationToken ct = default);

    Task<IReadOnlyList<SnapshotSourceQuestion>> GetActiveQuestionsByTopicAndDifficultyAsync(
        Guid teacherId,
        Guid subjectId,
        Guid topicId,
        short difficulty,
        CancellationToken ct = default);

    Task<int> CountActiveQuestionsAsync(
        Guid teacherId,
        Guid subjectId,
        Guid topicId,
        short difficulty,
        CancellationToken ct = default);

    Task<IReadOnlyList<SnapshotSourceQuestion>> GetAdaptivePracticeQuestionsAsync(
        Guid teacherId,
        Guid subjectId,
        Guid topicId,
        short maxDifficulty,
        int limit = 5,
        CancellationToken ct = default);
}
