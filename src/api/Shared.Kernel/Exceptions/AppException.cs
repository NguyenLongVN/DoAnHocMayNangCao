using Shared.Kernel.Results;

namespace Shared.Kernel.Exceptions;

public abstract class AppException : Exception
{
    protected AppException(int statusCode, string errorCode, string message) : base(message)
    {
        StatusCode = statusCode;
        ErrorCode = errorCode;
    }

    public int StatusCode { get; }
    public string ErrorCode { get; }
}

public sealed class BadRequestException(string message, string errorCode = Results.ErrorCode.ValidationError)
    : AppException(400, errorCode, message);

public sealed class UnauthorizedAppException(string message, string errorCode = Results.ErrorCode.Unauthorized)
    : AppException(401, errorCode, message);

public sealed class ForbiddenException(
    string message = "You do not have permission to access this resource.",
    string errorCode = Results.ErrorCode.Forbidden)
    : AppException(403, errorCode, message);

public sealed class QuizLockedBeforeOpenException(string message, DateTimeOffset openAt)
    : AppException(403, Results.ErrorCode.QuizLockedBeforeOpenTime, message)
{
    public DateTimeOffset OpenAt { get; } = openAt;
}

public sealed class NotFoundException(string message)
    : AppException(404, Results.ErrorCode.NotFound, message);

public sealed class ConflictException(string message, string errorCode = Results.ErrorCode.ConcurrencyConflict)
    : AppException(409, errorCode, message);

public sealed class BusinessRuleException(string message, string errorCode = Results.ErrorCode.BusinessRuleViolation)
    : AppException(422, errorCode, message);

public sealed class RateLimitException(string message)
    : AppException(429, Results.ErrorCode.RateLimitExceeded, message);

public sealed class ExternalAiUnavailableException(string message, string errorCode = "AI_IMPORT_UNAVAILABLE", int statusCode = 422)
    : AppException(statusCode, errorCode, message);
