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
        Guid? classId = null,
        CancellationToken ct = default);

    Task<IReadOnlyList<SnapshotSourceQuestion>> GetActiveQuestionsByTopicAndDifficultyAsync(
        Guid teacherId,
        Guid subjectId,
        Guid topicId,
        short difficulty,
        Guid? classId = null,
        CancellationToken ct = default);

    Task<int> CountActiveQuestionsAsync(
        Guid teacherId,
        Guid subjectId,
        Guid topicId,
        short difficulty,
        Guid? classId = null,
        CancellationToken ct = default);

    Task<IReadOnlyList<SnapshotSourceQuestion>> GetAdaptivePracticeQuestionsAsync(
        Guid teacherId,
        Guid subjectId,
        Guid topicId,
        short maxDifficulty,
        int limit = 5,
        Guid? classId = null,
        CancellationToken ct = default);
}

public interface IQuestionBankCloner
{
    Task<Dictionary<Guid, Guid>> CloneQuestionsInTransactionAsync(
        System.Data.Common.DbConnection connection,
        System.Data.Common.DbTransaction transaction,
        Guid sourceClassId,
        Guid targetClassId,
        Guid targetSubjectId,
        Guid callerId,
        IReadOnlyCollection<Guid> questionIds,
        bool includeArchived = false,
        CancellationToken ct = default);
}
