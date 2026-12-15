using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;

namespace Shared.Kernel.Guards;

public static class Guard
{
    public static T AgainstNull<T>(T? value, string paramName) where T : class
        => value ?? throw new ArgumentNullException(paramName);

    public static string AgainstNullOrWhiteSpace(string? value, string paramName)
        => string.IsNullOrWhiteSpace(value)
            ? throw new ArgumentException($"'{paramName}' cannot be null or whitespace.", paramName)
            : value;
}

public static class StartupGuard
{
    /// <summary>
    /// Fail-fast guard: prevents running with DevAuth bypass enabled in Production.
    /// </summary>
    public static void EnsureSafeConfiguration(IHostEnvironment environment, IConfiguration configuration)
    {
        var enableDevAuth = configuration.GetValue<bool>("Auth:EnableDevAuth");
        if (environment.IsProduction() && enableDevAuth)
        {
            throw new InvalidOperationException(
                "CRITICAL SECURITY VIOLATION: 'Auth:EnableDevAuth' MUST NOT be enabled in Production environment.");
        }
    }
}
