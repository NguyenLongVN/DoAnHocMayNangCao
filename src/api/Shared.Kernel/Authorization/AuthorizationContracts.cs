using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Results;

namespace Shared.Kernel.Authorization;

public static class SystemRoles
{
    public const string Teacher = "TEACHER";
    public const string Student = "STUDENT";
    public const string Admin = "ADMIN";
}

public static class ClassRoles
{
    public const string Teacher = "TEACHER";
    public const string Student = "STUDENT";
}

public static class PolicyNames
{
    public const string RequireEducator = "SystemRole.Educator";
    public const string RequireStudent = "SystemRole.Student";
    public const string RequireUser = "SystemRole.User";
    public const string RequireAdmin = "SystemRole.Admin";
    public const string RequireClassTeacher = "ClassRole.Teacher";
    public const string RequireClassMember = "ClassRole.Member";
}

public enum ClassResourceType
{
    Class,
    Assignment,
    Submission,
    Material,
    Quiz,
    QuizAttempt,
    LearningPath,
    LearningPathItem,
    ViolationLog,
    AttemptAnswer
}

public static class ClassAccess
{
    // Caller queries use alias c for the persisted class, never a client-supplied owner.
    public const string CanManage = """
        EXISTS (SELECT 1 FROM users actor WHERE actor.id = @UserId AND actor.status = 'ACTIVE'
                AND (actor.sys_role = 'ADMIN' OR (actor.sys_role = 'TEACHER' AND c.owner_teacher_id = actor.id)))
        """;

    public static Task<bool> CanManageClassAsync(this IClassMembershipChecker checker, Guid userId,
        Guid classId, CancellationToken ct) =>
        checker.HasActiveClassRoleAsync(userId, ClassResourceType.Class, classId, null, [ClassRoles.Teacher], ct);
}

public interface IClassMembershipChecker
{
    Task<bool> HasActiveClassRoleAsync(
        Guid userId,
        ClassResourceType resourceType,
        Guid? guidResourceId,
        long? longResourceId,
        IReadOnlyCollection<string> allowedRoles,
        CancellationToken cancellationToken = default);

    Task<bool> IsActiveTeacherAsync(
        Guid userId,
        Guid? subjectId = null,
        CancellationToken cancellationToken = default);

    Task<bool> CanReadSubjectAsync(
        Guid userId,
        Guid subjectId,
        CancellationToken cancellationToken = default);

    Task<bool> IsClassArchivedAsync(
        ClassResourceType resourceType,
        Guid? guidResourceId,
        long? longResourceId,
        CancellationToken cancellationToken = default);
}

public static class ClassRouteResourceResolver
{
    private static readonly (string RouteKey, ClassResourceType ResourceType, bool IsLong)[] ResourceRouteKeys =
    [
        ("assignmentId", ClassResourceType.Assignment, false),
        ("submissionId", ClassResourceType.Submission, false),
        ("materialId", ClassResourceType.Material, false),
        ("quizId", ClassResourceType.Quiz, false),
        ("attemptId", ClassResourceType.QuizAttempt, false),
        ("pathId", ClassResourceType.LearningPath, false),
        ("learningPathId", ClassResourceType.LearningPath, false),
        ("itemId", ClassResourceType.LearningPathItem, false),
        ("answerId", ClassResourceType.AttemptAnswer, false),
        ("logId", ClassResourceType.ViolationLog, true),
        ("classId", ClassResourceType.Class, false)
    ];

    public static bool TryResolveFromRoute(
        HttpContext httpContext,
        out ClassResourceType resourceType,
        out Guid? guidId,
        out long? longId)
    {
        foreach (var (routeKey, type, isLong) in ResourceRouteKeys)
        {
            var rawId = httpContext.Request.RouteValues[routeKey]?.ToString();
            if (string.IsNullOrWhiteSpace(rawId))
                continue;

            if (!isLong && Guid.TryParse(rawId, out var parsedGuid))
            {
                resourceType = type;
                guidId = parsedGuid;
                longId = null;
                return true;
            }

            if (isLong && long.TryParse(rawId, out var parsedLong))
            {
                resourceType = type;
                guidId = null;
                longId = parsedLong;
                return true;
            }
        }

        resourceType = default;
        guidId = null;
        longId = null;
        return false;
    }
}

/// <summary>
/// Enforces read-only behavior on ARCHIVED classes across POST/PUT/PATCH/DELETE endpoints
/// (except admin edits to class metadata and the separate restore endpoint).
/// </summary>
public sealed class ArchivedClassReadOnlyEndpointFilter(
    IClassMembershipChecker membershipChecker) : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var http = context.HttpContext;
        if (!HttpMethods.IsGet(http.Request.Method) &&
            !HttpMethods.IsHead(http.Request.Method) &&
            !(http.User.GetSystemRole() == SystemRoles.Admin &&
              (HttpMethods.IsPatch(http.Request.Method) || HttpMethods.IsPut(http.Request.Method)) &&
              http.GetEndpoint()?.Metadata.GetMetadata<AllowArchivedClassEdit>() is not null))
        {
            if (ClassRouteResourceResolver.TryResolveFromRoute(http, out var resourceType, out var guidId, out var longId))
            {
                var archived = await membershipChecker.IsClassArchivedAsync(
                    resourceType, guidId, longId, http.RequestAborted);
                if (archived)
                {
                    throw new ConflictException("Class is archived and read-only.", ErrorCode.ClassArchived);
                }
            }
        }

        return await next(context);
    }
}

public sealed class AllowArchivedClassEdit;
