namespace Shared.Kernel.Results;

public static class ErrorCode
{
    public const string ValidationError = "VALIDATION_ERROR";
    public const string Unauthorized = "UNAUTHORIZED";
    public const string Forbidden = "FORBIDDEN";
    public const string NotFound = "NOT_FOUND";
    public const string ConcurrencyConflict = "CONCURRENCY_CONFLICT";
    public const string BusinessRuleViolation = "BUSINESS_RULE_VIOLATION";
    public const string InternalServerError = "INTERNAL_SERVER_ERROR";

    // Auth & Users
    public const string TokenReuseDetected = "TOKEN_REUSE_DETECTED";
    public const string AccountLocked = "ACCOUNT_LOCKED";
    public const string InvalidOAuthState = "INVALID_OAUTH_STATE";

    // Classroom & Membership
    public const string MaxActiveClassesReached = "MAX_ACTIVE_CLASSES_REACHED";
    public const string OwnerCannotJoinAsStudent = "OWNER_CANNOT_JOIN_AS_STUDENT";
    public const string RateLimitExceeded = "RATE_LIMIT_EXCEEDED";
    public const string InvalidJoinCode = "INVALID_JOIN_CODE";
    public const string SameJoinCode = "SAME_JOIN_CODE";
    public const string JoinCodeAlreadyExists = "JOIN_CODE_ALREADY_EXISTS";
    public const string AssignmentHasSubmissions = "ASSIGNMENT_HAS_SUBMISSIONS";
    public const string ClassArchived = "CLASS_ARCHIVED";
    public const string FileRequired = "FILE_REQUIRED";
    public const string InvalidFileFormat = "INVALID_FILE_FORMAT";
    public const string FileRejected = "FILE_REJECTED";

    // QuestionBank & Exam
    public const string CyclicPrerequisite = "CYCLIC_PREREQUISITE";
    public const string QuizLockedByAttempts = "QUIZ_LOCKED_BY_ATTEMPTS";
    public const string QuizMustRevokeToDraft = "QUIZ_MUST_REVOKE_TO_DRAFT";
    public const string QuizHasActiveAttempts = "QUIZ_HAS_ACTIVE_ATTEMPTS";
    public const string AssignmentHasActiveAttempts = "ASSIGNMENT_HAS_ACTIVE_ATTEMPTS";
    public const string QuizLockedBeforeOpenTime = "QUIZ_LOCKED_BEFORE_OPEN_TIME";
    public const string QuizPasswordRequired = "QUIZ_PASSWORD_REQUIRED";
    public const string InvalidQuizPassword = "INVALID_QUIZ_PASSWORD";
    public const string AssignmentMustRevokeToDraft = "ASSIGNMENT_MUST_REVOKE_TO_DRAFT";
    public const string InvalidTopicWeights = "INVALID_TOPIC_WEIGHTS";
    public const string ExamSessionConflict = "EXAM_SESSION_CONFLICT";
}

public sealed record Error(string Code, string Message, int StatusCode = 400);

public class Result
{
    protected Result(bool isSuccess, Error? error)
    {
        if (isSuccess && error is not null)
            throw new InvalidOperationException("Success result cannot contain an error.");
        if (!isSuccess && error is null)
            throw new InvalidOperationException("Failure result must contain an error.");

        IsSuccess = isSuccess;
        Error = error;
    }

    public bool IsSuccess { get; }
    public bool IsFailure => !IsSuccess;
    public Error? Error { get; }

    public static Result Success() => new(true, null);
    public static Result Failure(Error error) => new(false, error);
    public static Result<T> Success<T>(T value) => new(value, true, null);
    public static Result<T> Failure<T>(Error error) => new(default, false, error);
}

public sealed class Result<T> : Result
{
    private readonly T? _value;

    internal Result(T? value, bool isSuccess, Error? error) : base(isSuccess, error)
    {
        _value = value;
    }

    public T Value => IsSuccess
        ? _value!
        : throw new InvalidOperationException("Cannot access Value of a failed result.");
}
