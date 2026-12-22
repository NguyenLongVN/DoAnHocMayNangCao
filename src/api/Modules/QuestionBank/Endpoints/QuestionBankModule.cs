using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Modules.QuestionBank.Application;
using Modules.QuestionBank.Infrastructure;
using Shared.Kernel.Authorization;
using Shared.Kernel.Concurrency;
using Shared.Kernel.Contracts;

namespace Modules.QuestionBank;

public static class QuestionBankModule
{
    private static bool IsAdmin(HttpContext http)
        => string.Equals(http.User.GetSystemRole(), SystemRoles.Admin, StringComparison.OrdinalIgnoreCase);

    public static IServiceCollection AddQuestionBankModule(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddDbContext<QuestionBankDbContext>((sp, options) =>
        {
            options.UseNpgsql(configuration.GetConnectionString("DefaultConnection"))
                   .UseSnakeCaseNamingConvention();
            options.AddInterceptors(sp.GetRequiredService<ConcurrencySaveChangesInterceptor>());
        });

        services.AddScoped<QuestionBankService>();
        services.AddScoped<IQuestionBankSnapshotReader, QuestionBankSnapshotReader>();
        return services;
    }

    public static IEndpointRouteBuilder MapQuestionBankEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var subjGroup = endpoints.MapGroup("/api/v1/subjects").WithTags("Subjects");

        subjGroup.MapGet("/", async (QuestionBankService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetSubjectsAsync(ct)))
            .RequireAuthorization(PolicyNames.RequireUser);

        subjGroup.MapPost("/", async (CreateSubjectRequest req, QuestionBankService svc, CancellationToken ct) =>
            Results.Created("/api/v1/subjects", await svc.CreateSubjectAsync(req, ct)))
            .RequireAuthorization(PolicyNames.RequireAdmin);

        endpoints.MapPost("/api/v1/admin/subjects", async (CreateSubjectRequest req, QuestionBankService svc, CancellationToken ct) =>
            Results.Created("/api/v1/subjects", await svc.CreateSubjectAsync(req, ct)))
            .WithTags("Subjects")
            .RequireAuthorization(PolicyNames.RequireAdmin);

        subjGroup.MapGet("/{subjectId:guid}/topics", async (Guid subjectId, QuestionBankService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetTopicsAsync(subjectId, ct)))
            .RequireAuthorization(PolicyNames.RequireUser);

        subjGroup.MapPost("/{subjectId:guid}/topics", async (
            Guid subjectId,
            CreateTopicRequest req,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
        {
            var created = await svc.CreateTopicAsync(
                http.User.GetUserId(), IsAdmin(http), req with { SubjectId = subjectId }, ct);
            return Results.Created($"/api/v1/topics/{created.Id}", created);
        }).RequireAuthorization(PolicyNames.RequireUser);

        var topicGroup = endpoints.MapGroup("/api/v1/topics").WithTags("Topics").RequireAuthorization(PolicyNames.RequireUser);

        topicGroup.MapGet("/", async (Guid subjectId, QuestionBankService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetTopicsAsync(subjectId, ct)));

        topicGroup.MapPost("/", async (
            CreateTopicRequest req,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
        {
            var created = await svc.CreateTopicAsync(http.User.GetUserId(), IsAdmin(http), req, ct);
            return Results.Created($"/api/v1/topics/{created.Id}", created);
        });

        topicGroup.MapPatch("/{topicId:guid}", async (Guid topicId, UpdateTopicRequest req, QuestionBankService svc, CancellationToken ct) =>
            Results.Ok(await svc.UpdateTopicAsync(topicId, req, ct)))
            .RequireAuthorization(PolicyNames.RequireAdmin);

        topicGroup.MapDelete("/{topicId:guid}", async (Guid topicId, QuestionBankService svc, CancellationToken ct) =>
        {
            await svc.DeleteOrDeactivateTopicAsync(topicId, ct);
            return Results.NoContent();
        }).RequireAuthorization(PolicyNames.RequireAdmin);

        topicGroup.MapPost("/{topicId:guid}/prerequisites", async (
            Guid topicId,
            AddPrerequisiteRequest req,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
            Results.Created(
                $"/api/v1/topics/{topicId}/prerequisites",
                await svc.AddPrerequisiteAsync(topicId, req.PrerequisiteTopicId, http.User.GetUserId(), IsAdmin(http), ct)));

        topicGroup.MapDelete("/{topicId:guid}/prerequisites/{prereqId:guid}", async (
            Guid topicId,
            Guid prereqId,
            QuestionBankService svc,
            CancellationToken ct) =>
        {
            await svc.DeletePrerequisiteAsync(topicId, prereqId, ct);
            return Results.NoContent();
        }).RequireAuthorization(PolicyNames.RequireAdmin);

        var qGroup = endpoints.MapGroup("/api/v1/questions").WithTags("Questions").RequireAuthorization(PolicyNames.RequireEducator);

        qGroup.MapGet("/", async (
            Guid subjectId,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetQuestionsAsync(subjectId, http.User.GetUserId(), IsAdmin(http), ct)));

        qGroup.MapPost("/", async (
            CreateQuestionRequest req,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
        {
            var created = await svc.CreateQuestionAsync(http.User.GetUserId(), IsAdmin(http), req, ct);
            return Results.Created($"/api/v1/questions/{created.Id}", created);
        });

        qGroup.MapPatch("/{questionId:guid}", async (
            Guid questionId,
            UpdateQuestionRequest req,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.UpdateQuestionAsync(questionId, http.User.GetUserId(), IsAdmin(http), req, ct)));

        qGroup.MapDelete("/{questionId:guid}", async (
            Guid questionId,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
        {
            await svc.ArchiveQuestionAsync(questionId, http.User.GetUserId(), IsAdmin(http), ct);
            return Results.NoContent();
        });

        return endpoints;
    }
}
