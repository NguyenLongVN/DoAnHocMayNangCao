using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Modules.Analytics.Application;
using Shared.Kernel.Authorization;
using Shared.Kernel.Contracts;

namespace Modules.Analytics;

public static class AnalyticsModule
{
    public static IServiceCollection AddAnalyticsModule(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddScoped<AnalyticsService>();
        return services;
    }

    public static IEndpointRouteBuilder MapAnalyticsEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var dashGroup = endpoints.MapGroup("/api/v1/classes/{classId:guid}/dashboard")
            .WithTags("Analytics")
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        dashGroup.MapGet("/overview", async (Guid classId, Guid? quizId, AnalyticsService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetOverviewAsync(classId, quizId, ct)));

        dashGroup.MapGet("/heatmap", async (Guid classId, AnalyticsService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetHeatmapAsync(classId, ct)));

        dashGroup.MapGet("/at-risk-students", async (Guid classId, AnalyticsService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetAtRiskStudentsAsync(classId, ct)));

        // Violation Management & Attempt Decision (Teacher only, Anti-IDOR)
        endpoints.MapGet("/api/v1/quizzes/{quizId:guid}/violations", async (
            Guid quizId,
            AnalyticsService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetQuizViolationsAsync(quizId, ct)))
            .WithTags("Violations")
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        endpoints.MapGet("/api/v1/attempts/{attemptId:guid}/violations", async (
            Guid attemptId,
            AnalyticsService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetAttemptViolationsAsync(attemptId, ct)))
            .WithTags("Violations")
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        endpoints.MapPatch("/api/v1/violations/{logId:long}/dismiss", async (
            long logId,
            HttpContext http,
            AnalyticsService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.DismissViolationLogAsync(logId, http.User.GetUserId(), ct)))
            .WithTags("Violations")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>()
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        endpoints.MapPatch("/api/v1/attempts/{attemptId:guid}/decision", async (
            Guid attemptId,
            AttemptDecisionRequest req,
            HttpContext http,
            AnalyticsService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.SetAttemptDecisionAsync(attemptId, http.User.GetUserId(), req.Decision, req.Reason, ct)))
            .WithTags("Violations")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>()
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        return endpoints;
    }
}
