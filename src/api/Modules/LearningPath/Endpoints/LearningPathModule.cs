using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Modules.LearningPath.Application;
using Modules.LearningPath.Infrastructure;
using Shared.Kernel.Authorization;
using Shared.Kernel.Concurrency;
using Shared.Kernel.Contracts;

namespace Modules.LearningPath;

public static class LearningPathModule
{
    public static IServiceCollection AddLearningPathModule(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddDbContext<LearningPathDbContext>((sp, options) =>
        {
            options.UseNpgsql(configuration.GetConnectionString("DefaultConnection"))
                   .UseSnakeCaseNamingConvention();
            options.AddInterceptors(sp.GetRequiredService<ConcurrencySaveChangesInterceptor>());
        });

        services.AddHttpClient("AiService");
        services.AddScoped<IAiAnalysisDispatcher, AiAnalysisDispatcher>();
        services.AddScoped<OutboxSweeperJob>();
        services.AddScoped<LearningPathService>();
        services.AddScoped<StudentHubService>();
        return services;
    }

    public static IEndpointRouteBuilder MapLearningPathEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var classGroup = endpoints.MapGroup("/api/v1/classes/{classId:guid}")
            .WithTags("LearningPath")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>();

        classGroup.MapGet("/my-learning-path", async (
            Guid classId,
            HttpContext http,
            LearningPathService svc,
            CancellationToken ct) =>
        {
            var res = await svc.GetMyLearningPathAsync(classId, http.User.GetUserId(), ct);
            return res is null ? Results.Ok(new { path = (object?)null, items = Array.Empty<object>() }) : Results.Ok(res);
        }).RequireAuthorization(PolicyNames.RequireClassMember);

        classGroup.MapGet("/my-progress", async (
            Guid classId,
            HttpContext http,
            LearningPathService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetMyProgressAsync(classId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        classGroup.MapGet("/learning-paths", async (Guid classId, LearningPathService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetClassLearningPathsAsync(classId, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        var lpGroup = endpoints.MapGroup("/api/v1/learning-paths/{pathId:guid}")
            .WithTags("LearningPath")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>();

        lpGroup.MapPatch("/", async (
            Guid pathId, HttpContext http,
            UpdateLearningPathRequest req,
            LearningPathService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.UpdateLearningPathAsync(pathId, http.User.GetUserId(), req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        lpGroup.MapPost("/publish", async (
            Guid pathId,
            HttpContext http,
            LearningPathService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.PublishLearningPathAsync(pathId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        lpGroup.MapPost("/reject", async (
            Guid pathId,
            HttpContext http,
            LearningPathService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.RejectLearningPathAsync(pathId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        var itemGroup = endpoints.MapGroup("/api/v1/learning-path-items/{itemId:guid}")
            .WithTags("LearningPath")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>();

        itemGroup.MapPatch("/status", async (
            Guid itemId,
            UpdatePathItemStatusRequest req,
            HttpContext http,
            LearningPathService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.UpdateItemStatusAsync(itemId, http.User.GetUserId(), req.Status, ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        itemGroup.MapPost("/practice", async (
            Guid itemId,
            HttpContext http,
            LearningPathService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.StartPracticeFromItemAsync(itemId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        var studentGroup = endpoints.MapGroup("/api/v1/student")
            .WithTags("StudentHub")
            .RequireAuthorization(PolicyNames.RequireStudent);

        studentGroup.MapGet("/learning-paths/overview", async (
            Guid? subjectId,
            Guid? classId,
            string? status,
            HttpContext http,
            StudentHubService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetOverviewAsync(http.User.GetUserId(), subjectId, classId, status, ct)));

        studentGroup.MapGet("/schedule", async (
            DateTimeOffset? from,
            DateTimeOffset? to,
            Guid? subjectId,
            Guid? classId,
            HttpContext http,
            StudentHubService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetScheduleAsync(http.User.GetUserId(), from, to, subjectId, classId, ct)));

        return endpoints;
    }
}
