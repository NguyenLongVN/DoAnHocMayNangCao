using System.Net;
using System.Security.Claims;

namespace Shared.Kernel.Contracts;

public static class ClaimsPrincipalExtensions
{
    public static Guid GetUserId(this ClaimsPrincipal user)
    {
        var raw = user.FindFirstValue(ClaimTypes.NameIdentifier) ?? user.FindFirstValue("sub");
        return Guid.TryParse(raw, out var id)
            ? id
            : throw new UnauthorizedAccessException("Missing or invalid user id claim.");
    }

    public static string GetSystemRole(this ClaimsPrincipal user)
        => user.FindFirstValue("sys_role") ?? user.FindFirstValue(ClaimTypes.Role) ?? "STUDENT";

    public static Guid? GetSessionId(this ClaimsPrincipal user)
    {
        var raw = user.FindFirstValue("sid");
        return Guid.TryParse(raw, out var id) ? id : null;
    }
}

public interface IAuditLogger
{
    Task LogAsync(
        Guid? actorUserId,
        string action,
        string targetType,
        string? targetId,
        IPAddress? ipAddress = null,
        string? userAgent = null,
        object? metadata = null,
        CancellationToken ct = default);
}

public interface INotificationSender
{
    Task SendAsync(
        Guid userId,
        string type,
        string title,
        string body,
        object? payload = null,
        CancellationToken ct = default);
}

public sealed record PresignedUploadResult(
    string ObjectKey,
    string UploadUrl,
    DateTimeOffset ExpiresAt);

public sealed record StoredObjectMetadata(
    bool Exists,
    long ContentLength,
    string ContentType);

public interface IObjectStorageService
{
    Task<PresignedUploadResult> CreatePresignedUploadUrlAsync(
        string objectKey,
        string contentType,
        long maxBytes,
        TimeSpan ttl,
        CancellationToken ct = default);

    Task<string> CreatePresignedDownloadUrlAsync(
        string objectKey,
        TimeSpan ttl,
        CancellationToken ct = default);

    Task<StoredObjectMetadata> HeadObjectAsync(string objectKey, CancellationToken ct = default);
    Task<byte[]> ReadHeaderBytesAsync(string objectKey, int count = 16, CancellationToken ct = default);
    Task DeleteObjectAsync(string objectKey, CancellationToken ct = default);
    Task PutRawBytesAsync(string objectKey, byte[] content, string contentType, CancellationToken ct = default);
    Task<(byte[] Content, string ContentType)?> TryReadBytesAsync(string objectKey, CancellationToken ct = default);
}

public interface IExamSubmissionContract
{
    Task SubmitAttemptInternalAsync(Guid attemptId, string submitReason, CancellationToken ct = default);
}

public interface IAiAnalysisDispatcher
{
    Task<Guid> EnqueueJobAsync(
        Guid studentId,
        Guid classId,
        Guid? attemptId,
        Guid? submissionId,
        string initialStatus,
        CancellationToken ct = default);

    Task DispatchJobToAiServiceAsync(Guid jobId, CancellationToken ct = default);
    Task RecalculateAfterVoidAsync(Guid attemptId, Guid studentId, Guid classId, CancellationToken ct = default);
}

public sealed record DraftQuestionAppendOption(
    Guid Id,
    string Label,
    string Content,
    bool IsCorrect,
    int Position);

public sealed record DraftQuestionAppendItem(
    Guid QuestionId,
    string CoreType,
    string Content,
    short Difficulty,
    string? Explanation,
    string? AcceptedAnswersJson,
    IReadOnlyList<DraftQuestionAppendOption> Options,
    IReadOnlyList<Guid> TopicIds);

public interface IQuizDraftQuestionAppender
{
    Task<int> AppendQuestionsToDraftQuizAsync(
        System.Data.Common.DbConnection connection,
        System.Data.Common.DbTransaction transaction,
        Guid quizId,
        Guid classId,
        IReadOnlyList<DraftQuestionAppendItem> items,
        CancellationToken ct = default);
}

public sealed record HomeworkQuizQuestionInput(
    Guid QuestionId,
    int Position,
    decimal MaxPoints,
    string? SectionTitle = null,
    string? SectionInstructions = null);

public sealed record HomeworkQuizCreateInput(
    Guid ClassId,
    Guid TeacherId,
    string Title,
    string? Description,
    string SelectionMode,
    decimal MaxScore,
    int? DurationMinutes,
    int? MaxAttempts,
    DateTimeOffset? OpenAt,
    DateTimeOffset? DueAt,
    bool ShuffleQuestions,
    bool ShuffleOptions,
    bool ShowAnswersAfterSubmit,
    IReadOnlyList<HomeworkQuizQuestionInput>? Questions);

public sealed record HomeworkQuizSyncResult(
    Guid QuizId,
    string Status,
    decimal MaxScore,
    int? DurationMinutes,
    int? MaxAttempts,
    bool ShowAnswersAfterSubmit);

public interface IHomeworkQuizSyncService
{
    Task<HomeworkQuizSyncResult> CreateHomeworkQuizAsync(
        System.Data.Common.DbConnection connection,
        System.Data.Common.DbTransaction transaction,
        HomeworkQuizCreateInput input,
        CancellationToken ct = default);

    Task UpdateHomeworkQuizMetadataAsync(
        System.Data.Common.DbConnection connection,
        System.Data.Common.DbTransaction transaction,
        Guid quizId,
        string title,
        string? description,
        decimal maxScore,
        DateTimeOffset? dueAt,
        int? durationMinutes,
        int? maxAttempts,
        bool? showAnswersAfterSubmit,
        bool? shuffleQuestions,
        bool? shuffleOptions,
        CancellationToken ct = default);

    Task<HomeworkQuizSyncResult> PublishLinkedQuizAsync(
        System.Data.Common.DbConnection connection,
        System.Data.Common.DbTransaction transaction,
        Guid quizId,
        Guid actorId,
        CancellationToken ct = default);

    Task RevokeLinkedQuizAsync(
        System.Data.Common.DbConnection connection,
        System.Data.Common.DbTransaction transaction,
        Guid quizId,
        Guid actorId,
        CancellationToken ct = default);

    Task DeleteLinkedQuizIfUnusedAsync(
        System.Data.Common.DbConnection connection,
        System.Data.Common.DbTransaction transaction,
        Guid quizId,
        CancellationToken ct = default);
}
