using System.Diagnostics;
using System.Net;
using System.Text.RegularExpressions;
using Api.Host;
using Api.Host.Persistence;
using Hangfire;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Npgsql;
using StackExchange.Redis;

namespace Api.IntegrationTests;

public sealed class MigrationOnlyUnitTests
{
    private static string[] BuildValidArgs(string environment, string? enableDevAuth = null)
    {
        var args = new List<string>
        {
            "--environment", environment,
            "--ConnectionStrings:DefaultConnection=Host=127.0.0.1;Port=5432;Database=ci_dummy;Username=ci;Password=ci",
            "--Auth:Jwt:SigningKey=ci_jwt_signing_key_at_least_32_characters_long",
            "--AiService:InternalToken=ci_internal_ai_token_value",
            "--Storage:Provider=Local"
        };

        if (enableDevAuth is not null)
        {
            args.Add($"--Auth:EnableDevAuth={enableDevAuth}");
        }

        return args.ToArray();
    }

    [Theory]
    [InlineData("Development")]
    [InlineData("Production")]
    public void BuildMigrationHost_validates_di_and_excludes_workers_and_http_server(string environment)
    {
        using var host = MigrationRunner.BuildMigrationHost(
            BuildValidArgs(environment, enableDevAuth: "false"));

        // Strictly zero hosted services: no Kestrel HTTP server, no Hangfire Server, no ResetEmailSender.
        var hostedServices = host.Services.GetServices<IHostedService>().ToList();
        Assert.Empty(hostedServices);

        // No Hangfire client/recurring jobs, no Redis multiplexer registered in migration-only container.
        Assert.Null(host.Services.GetService<IBackgroundJobClient>());
        Assert.Null(host.Services.GetService<IRecurringJobManager>());
        Assert.Null(host.Services.GetService<IConnectionMultiplexer>());

        using var scope = host.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var migrations = db.Database.GetMigrations().ToList();
        Assert.NotEmpty(migrations);
    }

    [Fact]
    public void BuildMigrationHost_still_enforces_production_security_guard()
    {
        Assert.Throws<InvalidOperationException>(() =>
            MigrationRunner.BuildMigrationHost(
                BuildValidArgs(Environments.Production, enableDevAuth: "true")));

        var placeholderKeyArgs = new[]
        {
            "--environment", Environments.Production,
            "--ConnectionStrings:DefaultConnection=Host=127.0.0.1;Port=5432;Database=ci_dummy;Username=ci;Password=ci",
            "--Auth:EnableDevAuth=false",
            $"--Auth:Jwt:SigningKey={ProductionSecurityGuard.DevPlaceholderSigningKey}",
            "--AiService:InternalToken=ci_internal_ai_token_value",
            "--Storage:Provider=Local"
        };
        Assert.Throws<InvalidOperationException>(() =>
            MigrationRunner.BuildMigrationHost(placeholderKeyArgs));

        var placeholderTokenArgs = new[]
        {
            "--environment", Environments.Production,
            "--ConnectionStrings:DefaultConnection=Host=127.0.0.1;Port=5432;Database=ci_dummy;Username=ci;Password=ci",
            "--Auth:EnableDevAuth=false",
            "--Auth:Jwt:SigningKey=ci_jwt_signing_key_at_least_32_characters_long",
            $"--AiService:InternalToken={ProductionSecurityGuard.DevPlaceholderInternalToken}",
            "--Storage:Provider=Local"
        };
        Assert.Throws<InvalidOperationException>(() =>
            MigrationRunner.BuildMigrationHost(placeholderTokenArgs));
    }

    [Fact]
    public async Task RunAsync_fails_with_exception_on_unreachable_database()
    {
        var badArgs = new[]
        {
            "--environment", Environments.Production,
            "--ConnectionStrings:DefaultConnection=Host=127.0.0.1;Port=59999;Database=nonexistent;Username=bad;Password=bad;Timeout=2",
            "--Auth:EnableDevAuth=false",
            "--Auth:Jwt:SigningKey=ci_jwt_signing_key_at_least_32_characters_long",
            "--AiService:InternalToken=ci_internal_ai_token_value",
            "--Storage:Provider=Local"
        };

        await Assert.ThrowsAnyAsync<Exception>(() => MigrationRunner.RunAsync(badArgs));
    }
}

[Collection("IntegrationTests")]
public sealed partial class MigrationOnlyIntegrationTests(TestWebAppFactory factory)
{
    [GeneratedRegex("^aiclassroom_mig_ci_[0-9a-f]{11}$", RegexOptions.CultureInvariant)]
    private static partial Regex ScratchDbNameRegex();

    private static void EnsureSafeScratchDatabaseName(string dbName)
    {
        if (!ScratchDbNameRegex().IsMatch(dbName))
        {
            throw new InvalidOperationException(
                $"SAFETY GUARD: Refused unexpected scratch database identifier '{dbName}'.");
        }
    }

    private static async Task CleanupScratchDatabaseAsync(
        string adminConnectionString,
        string scratchConnectionString,
        string scratchDb)
    {
        EnsureSafeScratchDatabaseName(scratchDb);

        await using (var scratchPoolConn = new NpgsqlConnection(scratchConnectionString))
        {
            NpgsqlConnection.ClearPool(scratchPoolConn);
        }

        await using var adminConn = new NpgsqlConnection(adminConnectionString);
        await adminConn.OpenAsync();

        await using (var termCmd = adminConn.CreateCommand())
        {
            termCmd.CommandText = """
                SELECT pg_terminate_backend(pid)
                FROM pg_stat_activity
                WHERE datname = @db AND pid <> pg_backend_pid()
                """;
            termCmd.Parameters.AddWithValue("db", scratchDb);
            await termCmd.ExecuteNonQueryAsync();
        }

        await using (var dropCmd = adminConn.CreateCommand())
        {
            dropCmd.CommandText = $"DROP DATABASE IF EXISTS \"{scratchDb}\"";
            await dropCmd.ExecuteNonQueryAsync();
        }
    }

    private static async Task<int> RunMigrateCliAsync(
        string runtimeConfig,
        string depsFile,
        string apiDll,
        string connectionString,
        TimeSpan timeout)
    {
        using var proc = Process.Start(new ProcessStartInfo("dotnet")
        {
            Arguments = $"exec --runtimeconfig \"{runtimeConfig}\" --depsfile \"{depsFile}\" \"{apiDll}\" --migrate-only",
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            Environment =
            {
                ["ASPNETCORE_ENVIRONMENT"] = "Production",
                ["ConnectionStrings__DefaultConnection"] = connectionString,
                ["Auth__EnableDevAuth"] = "false",
                ["Auth__Jwt__SigningKey"] = "ci_jwt_signing_key_at_least_32_characters_long",
                ["AiService__InternalToken"] = "ci_internal_ai_token_value",
                ["Storage__Provider"] = "Local"
            }
        }) ?? throw new InvalidOperationException("Failed to start dotnet --migrate-only subprocess.");

        using var cts = new CancellationTokenSource(timeout);
        var stdoutTask = proc.StandardOutput.ReadToEndAsync(cts.Token);
        var stderrTask = proc.StandardError.ReadToEndAsync(cts.Token);

        try
        {
            await proc.WaitForExitAsync(cts.Token);
            await Task.WhenAll(stdoutTask, stderrTask);
            return proc.ExitCode;
        }
        catch (OperationCanceledException ex)
        {
            if (!proc.HasExited)
            {
                proc.Kill(entireProcessTree: true);
            }
            throw new TimeoutException(
                $"dotnet --migrate-only subprocess timed out after {timeout.TotalSeconds:0}s.",
                ex);
        }
    }

    [Fact]
    public void NormalApiStartup_still_registers_hangfire_client_and_server()
    {
        Assert.NotNull(factory.Services.GetRequiredService<IBackgroundJobClient>());
        Assert.NotNull(factory.Services.GetRequiredService<IRecurringJobManager>());

        var hostedServices = factory.Services.GetServices<IHostedService>()
            .Select(s => s.GetType().FullName ?? s.GetType().Name)
            .ToList();
        Assert.Contains(hostedServices, name => name.Contains("Hangfire", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task MigrateOnly_first_run_second_idempotent_run_and_schema_for_ai_tests()
    {
        var baseConn = Environment.GetEnvironmentVariable("TEST_DB_CONNECTION")
            ?? "Host=localhost;Port=5434;Database=aiclassroom_it_test;Username=aiclassroom;Password=aiclassroom_dev_pwd";
        TestWebAppFactory.ValidateTestEnvironment(baseConn, "localhost:6379,defaultDatabase=6,abortConnect=false");

        var scratchDb = $"aiclassroom_mig_ci_{Guid.NewGuid():N}"[..30];
        EnsureSafeScratchDatabaseName(scratchDb);

        var adminBuilder = new NpgsqlConnectionStringBuilder(baseConn) { Database = "postgres" };
        var scratchBuilder = new NpgsqlConnectionStringBuilder(baseConn) { Database = scratchDb };

        await using (var adminConn = new NpgsqlConnection(adminBuilder.ConnectionString))
        {
            await adminConn.OpenAsync();
            await using var createCmd = adminConn.CreateCommand();
            createCmd.CommandText = $"CREATE DATABASE \"{scratchDb}\"";
            await createCmd.ExecuteNonQueryAsync();
        }

        Exception? primaryException = null;
        try
        {
            var prodArgs = new[]
            {
                "--environment", Environments.Production,
                $"--ConnectionStrings:DefaultConnection={scratchBuilder.ConnectionString}",
                "--Auth:EnableDevAuth=false",
                "--Auth:Jwt:SigningKey=ci_jwt_signing_key_at_least_32_characters_long",
                "--AiService:InternalToken=ci_internal_ai_token_value",
                "--Storage:Provider=Local"
            };

            // 1. First migration run on clean empty database
            await MigrationRunner.RunAsync(prodArgs);

            // 2. Second migration run must be safely idempotent with 0 pending migrations
            await MigrationRunner.RunAsync(prodArgs);

            using (var host = MigrationRunner.BuildMigrationHost(prodArgs))
            using (var scope = host.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var pending = (await db.Database.GetPendingMigrationsAsync()).ToList();
                Assert.Empty(pending);
            }

            // 3. Verify core tables required by Backend & AI Service integration tests exist
            await using var checkConn = new NpgsqlConnection(scratchBuilder.ConnectionString);
            await checkConn.OpenAsync();
            await using var checkCmd = checkConn.CreateCommand();
            checkCmd.CommandText = """
                SELECT tablename
                FROM pg_tables
                WHERE schemaname = 'public'
                """;
            var tables = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            await using (var reader = await checkCmd.ExecuteReaderAsync())
            {
                while (await reader.ReadAsync())
                    tables.Add(reader.GetString(0));
            }

            foreach (var required in new[]
            {
                "users", "classes", "topics", "topic_prerequisites",
                "questions", "quizzes", "quiz_attempts", "attempt_answers",
                "ai_analysis_jobs", "learning_paths", "learning_path_items",
                "student_topic_mastery"
            })
            {
                Assert.Contains(required, tables);
            }
        }
        catch (Exception ex)
        {
            primaryException = ex;
            throw;
        }
        finally
        {
            try
            {
                await CleanupScratchDatabaseAsync(
                    adminBuilder.ConnectionString,
                    scratchBuilder.ConnectionString,
                    scratchDb);
            }
            catch (Exception cleanupEx)
            {
                if (primaryException is not null)
                {
                    throw new AggregateException(
                        "Primary migration test failure followed by scratch database cleanup failure.",
                        primaryException,
                        cleanupEx);
                }
                throw;
            }
        }
    }

    [Fact]
    public async Task PublishedOrBuiltDll_migrate_only_exits_zero_on_valid_db_and_nonzero_on_invalid_db()
    {
        var apiDll = typeof(MigrationRunner).Assembly.Location;
        var baseDir = Path.GetDirectoryName(apiDll)!;
        var runtimeConfig = Path.Combine(baseDir, "Api.Host.runtimeconfig.json");
        var depsFile = Path.Combine(baseDir, "Api.Host.deps.json");
        Assert.True(File.Exists(runtimeConfig), $"Missing runtimeconfig: {runtimeConfig}");
        Assert.True(File.Exists(depsFile), $"Missing depsfile: {depsFile}");

        var testDbConn = Environment.GetEnvironmentVariable("TEST_DB_CONNECTION")
            ?? "Host=localhost;Port=5434;Database=aiclassroom_it_test;Username=aiclassroom;Password=aiclassroom_dev_pwd";

        var okExitCode = await RunMigrateCliAsync(
            runtimeConfig,
            depsFile,
            apiDll,
            testDbConn,
            TimeSpan.FromSeconds(30));
        Assert.Equal(0, okExitCode);

        var failExitCode = await RunMigrateCliAsync(
            runtimeConfig,
            depsFile,
            apiDll,
            "Host=127.0.0.1;Port=59999;Database=nonexistent;Username=bad;Password=bad;Timeout=2",
            TimeSpan.FromSeconds(30));
        Assert.NotEqual(0, failExitCode);
    }

    [Fact]
    public async Task ConcurrentHosts_OnEmptyDatabase_InitializeMigrationsAndHangfireSafely()
    {
        var baseConn = Environment.GetEnvironmentVariable("TEST_DB_CONNECTION")
            ?? "Host=localhost;Port=5434;Database=aiclassroom_it_test;Username=aiclassroom;Password=aiclassroom_dev_pwd";
        var testRedisConn = Environment.GetEnvironmentVariable("TEST_REDIS_CONNECTION")
            ?? "localhost:6379,password=redis_dev_pwd,defaultDatabase=6,abortConnect=false";
        TestWebAppFactory.ValidateTestEnvironment(baseConn, testRedisConn);

        var scratchDb = $"aiclassroom_mig_ci_{Guid.NewGuid():N}"[..30];
        EnsureSafeScratchDatabaseName(scratchDb);

        var adminBuilder = new NpgsqlConnectionStringBuilder(baseConn) { Database = "postgres" };
        var scratchBuilder = new NpgsqlConnectionStringBuilder(baseConn) { Database = scratchDb };

        await using (var adminConn = new NpgsqlConnection(adminBuilder.ConnectionString))
        {
            await adminConn.OpenAsync();
            await using var createCmd = adminConn.CreateCommand();
            createCmd.CommandText = $"CREATE DATABASE \"{scratchDb}\"";
            await createCmd.ExecuteNonQueryAsync();
        }

        Exception? primaryException = null;
        try
        {
            var hostTasks = Enumerable.Range(0, 3).Select(_ => Task.Run(async () =>
            {
                await using var concurrentFactory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
                {
                    builder.UseEnvironment("Development");
                    builder.ConfigureAppConfiguration((_, cfg) =>
                    {
                        cfg.AddInMemoryCollection(new Dictionary<string, string?>
                        {
                            ["ConnectionStrings:DefaultConnection"] = scratchBuilder.ConnectionString,
                            ["ConnectionStrings:Redis"] = testRedisConn,
                            ["Auth:EnableDevAuth"] = "true",
                            ["SeedDemoData"] = "false",
                            ["Auth:Jwt:Issuer"] = "AiClassroom",
                            ["Auth:Jwt:Audience"] = "AiClassroom.Clients",
                            ["Auth:Jwt:SigningKey"] = "CHANGE_ME_DEV_ONLY_SUPER_SECRET_KEY_AT_LEAST_32_CHARS",
                            ["Auth:RateLimitKeyPrefix"] = $"it:conc:{Guid.NewGuid():N}:",
                            ["AiService:BaseUrl"] = ""
                        });
                    });
                });
                var client = concurrentFactory.CreateClient();
                var health = await client.GetAsync("/health");
                Assert.Equal(HttpStatusCode.OK, health.StatusCode);
            }));

            await Task.WhenAll(hostTasks);
        }
        catch (Exception ex)
        {
            primaryException = ex;
            throw;
        }
        finally
        {
            try
            {
                await CleanupScratchDatabaseAsync(
                    adminBuilder.ConnectionString,
                    scratchBuilder.ConnectionString,
                    scratchDb);
            }
            catch (Exception cleanupEx)
            {
                if (primaryException is not null)
                {
                    throw new AggregateException(
                        "Concurrent host initialization failure followed by scratch database cleanup failure.",
                        primaryException,
                        cleanupEx);
                }
                throw;
            }
        }
    }
}
