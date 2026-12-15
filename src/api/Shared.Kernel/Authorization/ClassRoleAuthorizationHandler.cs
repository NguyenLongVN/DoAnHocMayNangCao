using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;

namespace Shared.Kernel.Authorization;

public sealed class ClassRoleRequirement(params string[] allowedRoles) : IAuthorizationRequirement
{
    public IReadOnlyCollection<string> AllowedRoles { get; } = allowedRoles;
}

public sealed class ClassRoleAuthorizationHandler(
    IClassMembershipChecker membershipChecker) : AuthorizationHandler<ClassRoleRequirement>
{
    protected override async Task HandleRequirementAsync(
        AuthorizationHandlerContext context,
        ClassRoleRequirement requirement)
    {
        var userIdClaim = context.User.FindFirstValue(ClaimTypes.NameIdentifier)
                          ?? context.User.FindFirstValue("sub");

        if (!Guid.TryParse(userIdClaim, out var userId))
            return;

        var sysRole = context.User.FindFirstValue("sys_role") ?? context.User.FindFirstValue(ClaimTypes.Role);
        if (string.Equals(sysRole, SystemRoles.Admin, StringComparison.OrdinalIgnoreCase))
        {
            context.Succeed(requirement);
            return;
        }

        if (context.Resource is not HttpContext httpContext)
            return;

        // Strictly resolve from RouteValues only (never Query strings) to prevent query-param IDOR bypasses.
        if (!ClassRouteResourceResolver.TryResolveFromRoute(httpContext, out var resourceType, out var guidId, out var longId))
            return;

        var ok = await membershipChecker.HasActiveClassRoleAsync(
            userId, resourceType, guidId, longId, requirement.AllowedRoles, httpContext.RequestAborted);

        if (ok)
            context.Succeed(requirement);
    }
}
