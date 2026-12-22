using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.DependencyInjection;

namespace Shared.Kernel.Authorization;

public static class AuthorizationExtensions
{
    public static IServiceCollection AddAiClassroomAuthorization(this IServiceCollection services)
    {
        services.AddScoped<IAuthorizationHandler, ClassRoleAuthorizationHandler>();

        services.AddAuthorizationBuilder()
            .AddPolicy(PolicyNames.RequireUser, policy =>
                policy.RequireAuthenticatedUser()
                      .RequireRole(SystemRoles.Student, SystemRoles.Teacher, SystemRoles.Admin))
            .AddPolicy(PolicyNames.RequireStudent, policy =>
                policy.RequireAuthenticatedUser()
                      .RequireRole(SystemRoles.Student))
            .AddPolicy(PolicyNames.RequireEducator, policy =>
                policy.RequireAuthenticatedUser().RequireRole(SystemRoles.Teacher, SystemRoles.Admin))
            .AddPolicy(PolicyNames.RequireAdmin, policy =>
                policy.RequireAuthenticatedUser()
                      .RequireRole(SystemRoles.Admin))
            .AddPolicy(PolicyNames.RequireClassTeacher, policy =>
                policy.RequireAuthenticatedUser()
                      .AddRequirements(new ClassRoleRequirement(ClassRoles.Teacher)))
            .AddPolicy(PolicyNames.RequireClassMember, policy =>
                policy.RequireAuthenticatedUser()
                      .AddRequirements(new ClassRoleRequirement(ClassRoles.Teacher, ClassRoles.Student)));

        return services;
    }
}
