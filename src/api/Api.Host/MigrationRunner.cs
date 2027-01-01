using Api.Host.Persistence;
using Microsoft.EntityFrameworkCore;
using Serilog;
using Shared.Kernel.Concurrency;
using Shared.Kernel.Guards;
using Shared.Kernel.Logging;

namespace Api.Host;

/// <summary>
/// Isolated host builder and runner for `--migrate-only` execution.
/// Registers only configuration guards and AppDbContext so EF Core migrations run
/// with strict DI validation and without starting Kestrel, Hangfire, Redis, email, or storage workers.
/// </summary>
public static class MigrationRunner
{
    public static IHost BuildMigrationHost(string[] args, SensitiveDataRedactor? redactor = null)
    {
        return Microsoft.Extensions.Hosting.Host.CreateDefaultBuilder(args)
            .ConfigureHostConfiguration(cfg =>
            {
                // Support ASPNETCORE_ENVIRONMENT identically to WebApplication.CreateBuilder.
                cfg.AddEnvironmentVariables(prefix: "ASPNETCORE_");
                if (args.Length > 0)
                {
                    cfg.AddCommandLine(args);
                }
            })
            .UseDefaultServiceProvider((_, options) =>
            {
                // Enforce DI scope and constructor validation in both Development and Production.
                options.ValidateScopes = true;
                options.ValidateOnBuild = true;
            })
            .UseSerilog((ctx, services, cfg) =>
            {
                cfg.ReadFrom.Configuration(ctx.Configuration)
                   .ReadFrom.Services(services)
                   .Enrich.FromLogContext();

                if (redactor is not null)
                {
                    cfg.Enrich.With(redactor)
                       .Destructure.With(redactor);
                }

                cfg.WriteTo.Console();
            }, preserveStaticLogger: true)
            .ConfigureServices((ctx, services) =>
            {
                StartupGuard.EnsureSafeConfiguration(ctx.HostingEnvironment, ctx.Configuration);
                ProductionSecurityGuard.ValidateOrThrow(ctx.Configuration, ctx.HostingEnvironment);

                services.AddSingleton<ConcurrencySaveChangesInterceptor>();
                services.AddDbContext<AppDbContext>((sp, options) =>
                {
                    var connStr = sp.GetRequiredService<IConfiguration>().GetConnectionString("DefaultConnection")
                                  ?? throw new InvalidOperationException("Missing ConnectionStrings:DefaultConnection.");
                    options.UseNpgsql(connStr)
                           .UseSnakeCaseNamingConvention();
                    options.AddInterceptors(sp.GetRequiredService<ConcurrencySaveChangesInterceptor>());
                });
            })
            .Build();
    }

    public static async Task RunAsync(
        string[] args,
        SensitiveDataRedactor? redactor = null,
        CancellationToken ct = default)
    {
        using var host = BuildMigrationHost(args, redactor);
        var connStr = host.Services.GetRequiredService<IConfiguration>().GetConnectionString("DefaultConnection")
                      ?? throw new InvalidOperationException("Missing ConnectionStrings:DefaultConnection.");
        await DatabaseInitializationCoordinator.RunWithMigrationLockAsync(connStr, async token =>
        {
            using var scope = host.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await db.Database.MigrateAsync(token);
        }, ct);
        Log.Information("Database migrations completed successfully.");
    }
}
