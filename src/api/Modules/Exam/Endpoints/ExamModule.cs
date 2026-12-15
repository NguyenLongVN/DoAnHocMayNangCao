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
        services.AddScoped<AntiCheatAndResultService>();
        services.AddScoped<IExamSubmissionContract>(sp => sp.GetRequiredService<ExamService>());
        services.AddScoped<ExamSweeperJobs>();

        return services;
    }

    public static IEndpointRouteBuilder MapExamEndpoints(this IEndpointRouteBuilder endpoints)
    {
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

        classQuizGroup.MapGet("/", async (Guid classId, ExamDbContext db, CancellationToken ct) =>
            Results.Ok(await db.Quizzes.AsNoTracking()
                .Where(q => q.ClassId == classId)
                .OrderByDescending(q => q.CreatedAt)
                .ToListAsync(ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        var quizGroup = endpoints.MapGroup("/api/v1/quizzes/{quizId:guid}")
            .WithTags("Quizzes")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>();

        quizGroup.MapPatch("/", async (Guid quizId, UpdateQuizRequest req, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.UpdateQuizAsync(quizId, req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        quizGroup.MapPost("/publish", async (Guid quizId, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.PublishQuizAsync(quizId, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        quizGroup.MapGet("/preview", async (Guid quizId, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.PreviewQuizAsync(quizId, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        quizGroup.MapPost("/close", async (Guid quizId, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.CloseQuizAsync(quizId, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        quizGroup.MapPost("/attempts", async (Guid quizId, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.StartOrResumeAttemptAsync(quizId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        quizGroup.MapGet("/manual-grading", async (Guid quizId, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetManualGradingQueueAsync(quizId, ct)))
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

        attemptGroup.MapPost("/submit", async (Guid attemptId, HttpContext http, ExamService svc, CancellationToken ct) =>
            Results.Ok(await svc.SubmitAttemptAsync(attemptId, http.User.GetUserId(), "MANUAL", ct)))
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
