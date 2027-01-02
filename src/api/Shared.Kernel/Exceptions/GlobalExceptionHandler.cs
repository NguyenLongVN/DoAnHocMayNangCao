using System.Diagnostics;
using FluentValidation;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Shared.Kernel.Results;

namespace Shared.Kernel.Exceptions;

public sealed record ApiErrorResponse(
    int StatusCode,
    string ErrorCode,
    string Message,
    string RequestId);

public sealed class GlobalExceptionHandler(
    ILogger<GlobalExceptionHandler> logger,
    IHostEnvironment environment) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext httpContext,
        Exception exception,
        CancellationToken cancellationToken)
    {
        var requestId = Activity.Current?.Id ?? httpContext.TraceIdentifier;

        var (statusCode, errorCode, message) = exception switch
        {
            DbUpdateConcurrencyException => (
                StatusCodes.Status409Conflict,
                ErrorCode.ConcurrencyConflict,
                "Dữ liệu đã được cập nhật bởi phiên làm việc khác. Vui lòng tải lại và thử lại."),

            AppException appEx => (
                appEx.StatusCode,
                appEx.ErrorCode,
                appEx.Message),

            ValidationException valEx => (
                StatusCodes.Status400BadRequest,
                ErrorCode.ValidationError,
                string.Join("; ", valEx.Errors.Select(e => e.ErrorMessage).Distinct())),

            UnauthorizedAccessException => (
                StatusCodes.Status401Unauthorized,
                ErrorCode.Unauthorized,
                "Phiên đăng nhập không hợp lệ hoặc đã hết hạn."),

            _ => (
                StatusCodes.Status500InternalServerError,
                ErrorCode.InternalServerError,
                environment.IsDevelopment()
                    ? exception.Message
                    : "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau.")
        };

        if (statusCode >= 500)
        {
            logger.LogError(exception, "Unhandled exception [{ErrorCode}] RequestId={RequestId}", errorCode, requestId);
        }
        else
        {
            logger.LogWarning("Handled exception [{ErrorCode}] Status={StatusCode} RequestId={RequestId}: {Message}",
                errorCode, statusCode, requestId, message);
        }

        httpContext.Response.StatusCode = statusCode;
        if (exception is QuizLockedBeforeOpenException lockedEx)
        {
            await httpContext.Response.WriteAsJsonAsync(
                new { statusCode, errorCode, message, openAt = lockedEx.OpenAt, requestId },
                cancellationToken);
            return true;
        }

        await httpContext.Response.WriteAsJsonAsync(
            new ApiErrorResponse(statusCode, errorCode, message, requestId),
            cancellationToken);

        return true;
    }
}
