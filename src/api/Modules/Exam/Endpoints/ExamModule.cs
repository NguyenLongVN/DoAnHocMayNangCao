using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Modules.Exam.Application;
using Modules.Exam.Infrastructure;
using Shared.Kernel.Authorization;
using Shared.Kernel.Concurrency;
using Shared.Kernel.Contracts;

namespace Modules.Exam;

public static class ExamModule
{
    public static IServiceCollection AddExamModule(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddDbContext<ExamDbContext>((sp, options) =>
        {
            options.UseNpgsql(configuration.GetConnectionString("DefaultConnection"))
                   .UseSnakeCaseNamingConvention();
            options.AddInterceptors(sp.GetRequiredService<ConcurrencySaveChangesInterceptor>());
        });

        services.AddScoped<ExamService>();
        services.AddScoped<TeacherExamsService>();
        services.AddScoped<AntiCheatAndResultService>();
        services.AddScoped<IExamSubmissionContract>(sp => sp.GetRequiredService<ExamService>());
        services.AddScoped<IQuizDraftQuestionAppender, QuizDraftQuestionAppender>();
        services.AddScoped<IHomeworkQuizSyncService, HomeworkQuizSyncService>();
        services.AddScoped<ExamSweeperJobs>();

        return services;
    }

    public static IEndpointRouteBuilder MapExamEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/v1/teacher/exams", async (
            Guid? classId,
            bool? hasSupervision,
            string? kind,
            string? status,
            string? q,
            HttpContext http,
            TeacherExamsService svc,
            CancellationToken ct) =>
        {
            return Results.Ok(await svc.GetExamsAsync(
                http.User.GetUserId(), classId, hasSupervision, kind, status, q, ct));
        })
        .WithTags("Quizzes")
        .RequireAuthorization(PolicyNames.RequireEducator);

        endpoints.MapGet("/api/v1/quizzes", async (
            Guid? classId,
            string? status,
            string? search,
            string? q,
            HttpContext http,
            TeacherExamsService svc,
            CancellationToken ct) =>
        {
            return Results.Ok(await svc.GetQuizzesAsync(
                http.User.GetUserId(),
                http.User.GetSystemRole(),
                classId,
                status,
                string.IsNullOrWhiteSpace(search) ? q : search,
                ct));
        })
        .WithTags("Quizzes")
        .RequireAuthorization();

        endpoints.MapPost("/api/v1/quizzes", async (
            CreateQuizRequest req,
            HttpContext http,
            ExamService svc,
            CancellationToken ct) =>
        {
            if (!req.ClassId.HasValue || req.ClassId.Value == Guid.Empty)
                return Results.BadRequest(new { message = "Bắt buộc chọn lớp học (classId) cho đề thi." });
            var created = await svc.CreateQuizAsync(req.ClassId.Value, http.User.GetUserId(), req, ct);
            return Results.Created($"/api/v1/quizzes/{created.Id}", created);
        })
        .WithTags("Quizzes")
        .RequireAuthorization(PolicyNames.RequireEducator);

        var classQuizGroup = endpoints.MapGroup("/api/v1/classes/{classId:guid}/quizzes")
            .WithTags("Quizzes")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>();

        classQuizGroup.MapPost("/", async (
            Guid classId,
            CreateQuizRequest req,
            HttpContext http,
            ExamService svc,
            CancellationToken ct) =>
        {
            var created = await svc.CreateQuizAsync(classId, http.User.GetUserId(), req, ct);
            return Results.Created($"/api/v1/quizzes/{created.Id}", created);
        }).RequireAuthorization(PolicyNames.RequireClassTeacher);

        classQuizGroup.MapGet("/available-count", async (Guid classId, Guid topicId, short difficulty,
            HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(new { count = await svc.AvailableAsync(classId, http.User.GetUserId(), topicId, difficulty, ct) }))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        classQuizGroup.MapGet("/", async (Guid classId, HttpContext http, ExamDbContext db, ExamService svc, CancellationToken ct) =>
        {
            var userId = http.User.GetUserId();
            var isTeacher = await svc.IsClassTeacherAsync(classId, userId, ct);
            if (!isTeacher && !await svc.IsActiveClassMemberAsync(classId, userId, ct))
                return Results.Forbid();
            var attempts = db.QuizAttempts.AsNoTracking().Where(a => a.StudentId == userId && a.AttemptMode == "GRADED");
            var query = db.Quizzes.AsNoTracking().Where(q => q.ClassId == classId && q.Purpose == "EXAM");
            if (!isTeacher)
                query = query.Where(q => q.Status != "DRAFT");

            return Results.Ok(await query
                .OrderByDescending(q => q.CreatedAt)
                .Select(q => new
                {
                    q.Id, q.ClassId, q.CreatedBy, q.Title, q.Description, q.Status, q.SelectionMode, q.MaxScore,
                    q.DurationMinutes, q.MaxAttempts, q.OpenAt, q.CloseAt, q.StrictClose, q.RowVersion,
                    q.ShowResultPolicy, q.ShowCorrectAnswers, q.MaxViolations, q.AutoSubmitOnLimit,
                    q.ShuffleQuestions, q.ShuffleOptions, q.RequireFullscreen, q.TrackFocusLoss, q.BlockClipboard,
                    q.DetectDevTools, q.TrackResizeAnomaly, q.PreventScreenshot, q.HasSupervision,
                    hasPassword = !string.IsNullOrEmpty(q.AccessPasswordHash),
                    q.CreatedAt, q.UpdatedAt, matrix = q.MatrixCells,
                    latestAttempt = attempts.Where(a => a.QuizId == q.Id && a.Status == "SUBMITTED")
                        .OrderByDescending(a => a.SubmittedAt).Select(a => new { a.Id, a.AttemptNumber, a.SubmittedAt }).FirstOrDefault(),
                    activeAttemptId = attempts.Where(a => a.QuizId == q.Id && a.Status == "IN_PROGRESS"
                            && (a.ReopenedUntil > DateTimeOffset.UtcNow || (a.DeadlineAt > DateTimeOffset.UtcNow
                                && (!q.StrictClose || !q.CloseAt.HasValue || q.CloseAt > DateTimeOffset.UtcNow))))
                        .Select(a => (Guid?)a.Id).FirstOrDefault()
                }).ToListAsync(ct));
        })
            .RequireAuthorization(PolicyNames.RequireClassMember);

        var quizGroup = endpoints.MapGroup("/api/v1/quizzes/{quizId:guid}")
            .WithTags("Quizzes")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>();

        quizGroup.MapGet("/", async (Guid quizId, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetQuizDetailAsync(quizId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        quizGroup.MapPatch("/", async (Guid quizId, UpdateQuizRequest req, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.UpdateQuizAsync(quizId, http.User.GetUserId(), req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        quizGroup.MapPut("/", async (Guid quizId, UpdateQuizRequest req, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.UpdateQuizAsync(quizId, http.User.GetUserId(), req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        quizGroup.MapPost("/publish", async (Guid quizId, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.PublishQuizAsync(quizId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        quizGroup.MapPost("/revoke", async (Guid quizId, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.RevokeQuizAsync(quizId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        quizGroup.MapPost("/verify-password", async (
            Guid quizId, VerifyQuizPasswordRequest req, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.VerifyQuizPasswordAsync(quizId, http.User.GetUserId(), req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        quizGroup.MapGet("/preview", async (Guid quizId, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.PreviewQuizAsync(quizId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        quizGroup.MapPost("/close", async (Guid quizId, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.CloseQuizAsync(quizId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        quizGroup.MapDelete("/", async (Guid quizId, HttpContext http, ExamService svc, CancellationToken ct) =>
        {
            await svc.DeleteQuizAsync(quizId, http.User.GetUserId(), ct);
            return Results.NoContent();
        }).RequireAuthorization(PolicyNames.RequireClassTeacher);

        endpoints.MapPost("/api/v1/quizzes/{quizId:guid}/clone-to-class", async (
            Guid quizId,
            CloneQuizToClassRequest req,
            HttpContext http,
            ExamService svc,
            CancellationToken ct) =>
        {
            var created = await svc.CloneQuizToClassAsync(quizId, http.User.GetUserId(), req, ct);
            return Results.Created($"/api/v1/quizzes/{created.Id}", created);
        })
            .WithTags("Quizzes")
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        quizGroup.MapPost("/attempts", async (Guid quizId, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.StartOrResumeAttemptAsync(quizId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        quizGroup.MapGet("/manual-grading", async (Guid quizId, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetManualGradingQueueAsync(quizId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        quizGroup.MapGet("/submissions", async (Guid quizId, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetQuizSubmissionsOverviewAsync(quizId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        var attemptGroup = endpoints.MapGroup("/api/v1/attempts/{attemptId:guid}")
            .WithTags("Attempts")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>();

        attemptGroup.MapGet("/state", async (Guid attemptId, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetAttemptStateAsync(attemptId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        attemptGroup.MapPatch("/answers", async (
            Guid attemptId,
            AutoSaveAnswersRequest req,
            HttpContext http,
            ExamService svc,
            CancellationToken ct) =>
        {
            var token = http.Request.Headers["X-Exam-Session"].FirstOrDefault();
            return Results.Ok(await svc.AutoSaveAnswersAsync(attemptId, http.User.GetUserId(), token, req, ct));
        }).RequireAuthorization(PolicyNames.RequireClassMember);

        attemptGroup.MapPost("/submit", async (Guid attemptId, HttpContext http, SubmitAttemptRequest? req, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.SubmitAttemptAsync(attemptId, http.User.GetUserId(), "MANUAL", ct,
                req?.FinalAnswers, http.Request.Headers["X-Exam-Session"].FirstOrDefault() ?? req?.SessionToken)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        attemptGroup.MapPatch("/answers/{answerId:guid}/grade", async (
            Guid attemptId,
            Guid answerId,
            GradeManualAnswerRequest req,
            HttpContext http,
            ExamService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GradeManualAnswerAsync(attemptId, answerId, http.User.GetUserId(), req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        attemptGroup.MapGet("/answers/{answerId:guid}/download", async (
            Guid attemptId, Guid answerId, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetAnswerDownloadAsync(attemptId, answerId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        attemptGroup.MapPost("/events", async (
            Guid attemptId,
            RecordViolationEventsRequest req,
            HttpContext http,
            AntiCheatAndResultService antiCheat,
            CancellationToken ct) =>
            Results.Ok(await antiCheat.RecordEventsAsync(attemptId, http.User.GetUserId(), req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        attemptGroup.MapGet("/result", async (
            Guid attemptId,
            HttpContext http,
            AntiCheatAndResultService antiCheat,
            CancellationToken ct) =>
            Results.Ok(await antiCheat.GetAttemptResultAsync(attemptId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        attemptGroup.MapGet("/review", async (
            Guid attemptId,
            HttpContext http,
            ExamService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetAttemptTeacherReviewAsync(attemptId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        attemptGroup.MapPost("/heartbeat", async (
            Guid attemptId,
            HttpContext http,
            ExamService svc,
            CancellationToken ct) =>
        {
            var token = http.Request.Headers["X-Exam-Session"].FirstOrDefault();
            return Results.Ok(await svc.TouchHeartbeatAsync(attemptId, http.User.GetUserId(), token, ct));
        }).RequireAuthorization(PolicyNames.RequireClassMember);

        attemptGroup.MapPost("/reopen", async (
            Guid attemptId,
            ReopenAttemptRequest req,
            HttpContext http,
            ExamService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.ReopenAttemptAsync(attemptId, http.User.GetUserId(), req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        return endpoints;
    }
}
