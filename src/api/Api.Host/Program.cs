using System.Net;
using System.Security.Claims;
using System.Text;
using Api.Host.Persistence;
using Dapper;
using Hangfire;
using Hangfire.PostgreSql;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;
using Modules.Analytics;
using Modules.Auth;
using Modules.Classroom;
using Modules.Exam;
using Modules.LearningPath;
using Modules.QuestionBank;
using Npgsql;
using Serilog;
using Shared.Kernel.Authorization;
using Shared.Kernel.Concurrency;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Guards;
using Shared.Kernel.Logging;
using Shared.Kernel.Results;
using StackExchange.Redis;

DefaultTypeMap.MatchNamesWithUnderscores = true;

var redactor = new SensitiveDataRedactor();

Log.Logger = new LoggerConfiguration()
    .Enrich.FromLogContext()
    .Enrich.With(redactor)
    .Destructure.With(redactor)
    .WriteTo.Console()
    .CreateLogger();

try
{
    if (args.Contains("--migrate-only", StringComparer.OrdinalIgnoreCase))
    {
        await Api.Host.MigrationRunner.RunAsync(args, redactor);
        return;
    }

    var builder = WebApplication.CreateBuilder(args);
    builder.WebHost.ConfigureKestrel(options =>
    {
        // Support 50 MB material uploads with small header/overhead margin
        options.Limits.MaxRequestBodySize = 55L * 1024 * 1024;
    });

    // 1. Fail-fast Startup Guard
    StartupGuard.EnsureSafeConfiguration(builder.Environment, builder.Configuration);

    // 2. Serilog + Redaction
    builder.Host.UseSerilog((ctx, services, cfg) => cfg
        .ReadFrom.Configuration(ctx.Configuration)
        .ReadFrom.Services(services)
        .Enrich.FromLogContext()
        .Enrich.With(redactor)
        .Destructure.With(redactor)
        .WriteTo.Console(),
        preserveStaticLogger: true);

    // 3. Sentry (.NET SDK)
    var sentryDsn = builder.Configuration["Sentry:Dsn"];
    if (!string.IsNullOrWhiteSpace(sentryDsn))
    {
        builder.WebHost.UseSentry(o =>
        {
            o.Dsn = sentryDsn;
            o.TracesSampleRate = builder.Environment.IsProduction() ? 0.2 : 1.0;
        });
    }

    // 4. Global Exception Handler
    builder.Services.AddExceptionHandler<GlobalExceptionHandler>();
    builder.Services.AddProblemDetails();

    // 5. Shared Kernel Services, EF Core Interceptor & AppDbContext (Schema Owner)
    builder.Services.AddSingleton<ConcurrencySaveChangesInterceptor>();
    builder.Services.AddDbContext<AppDbContext>((sp, options) =>
    {
        var connStr = sp.GetRequiredService<IConfiguration>().GetConnectionString("DefaultConnection")
                      ?? throw new InvalidOperationException("Missing ConnectionStrings:DefaultConnection.");
        options.UseNpgsql(connStr)
               .UseSnakeCaseNamingConvention();
        options.AddInterceptors(sp.GetRequiredService<ConcurrencySaveChangesInterceptor>());
    });

    // CORS for Vite Frontend (with AllowCredentials for HttpOnly Refresh Token cookie)
    var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>()
                         ?? ["http://localhost:5173", "http://127.0.0.1:5173"];
    builder.Services.AddCors(options =>
    {
        options.AddPolicy("FrontendCors", policy => policy
            .WithOrigins(allowedOrigins)
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials());
    });

    // 6. Authentication (JWT) & 2-Tier Policy-Based Authorization
    Api.Host.ProductionSecurityGuard.ValidateOrThrow(builder.Configuration, builder.Environment);
    var jwtSection = builder.Configuration.GetSection("Auth:Jwt");
    var signingKey = jwtSection["SigningKey"] ?? "CHANGE_ME_DEV_ONLY_SUPER_SECRET_KEY_AT_LEAST_32_CHARS";

    builder.Services
        .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
        .AddJwtBearer(options =>
        {
            options.TokenValidationParameters = new TokenValidationParameters
            {
                ValidateIssuer = true,
                ValidateAudience = true,
                ValidateLifetime = true,
                ValidateIssuerSigningKey = true,
                ValidIssuer = jwtSection["Issuer"],
                ValidAudience = jwtSection["Audience"],
                IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(signingKey)),
                ClockSkew = TimeSpan.FromSeconds(30)
            };
            options.Events = new JwtBearerEvents
            {
                OnTokenValidated = async ctx =>
                {
                    var uidStr = ctx.Principal?.FindFirstValue(ClaimTypes.NameIdentifier)
                                 ?? ctx.Principal?.FindFirstValue("sub");
                    if (!Guid.TryParse(uidStr, out var uid))
                        return;

                    var redisMux = ctx.HttpContext.RequestServices.GetRequiredService<IConnectionMultiplexer>();
                    var tokenRole = ctx.Principal?.FindFirstValue("sys_role");
                    var isLocked = false;
                    var roleMismatch = false;
                    try
                    {
                        var redisDb = redisMux.GetDatabase();
                        isLocked = await redisDb.KeyExistsAsync($"user:locked:{uid}");
                        if (!isLocked)
                        {
                            var expectedRole = await redisDb.StringGetAsync($"user:role:{uid}");
                            if (!expectedRole.IsNullOrEmpty &&
                                !string.Equals(expectedRole.ToString(), tokenRole, StringComparison.OrdinalIgnoreCase))
                            {
                                roleMismatch = true;
                            }
                        }
                    }
                    catch (RedisException)
                    {
                        var cfg = ctx.HttpContext.RequestServices.GetRequiredService<IConfiguration>();
                        await using var conn = new NpgsqlConnection(cfg.GetConnectionString("DefaultConnection"));
                        var row = await conn.QuerySingleOrDefaultAsync<(string Status, string SysRole)>(
                            "SELECT status AS Status, sys_role AS SysRole FROM users WHERE id = @Id;", new { Id = uid });
                        isLocked = row.Status == "LOCKED";
                        roleMismatch = !string.IsNullOrEmpty(row.SysRole) &&
                                       !string.Equals(row.SysRole, tokenRole, StringComparison.OrdinalIgnoreCase);
                    }

                    if (isLocked)
                    {
                        throw new ForbiddenException("Your account has been locked.", ErrorCode.AccountLocked);
                    }

                    if (roleMismatch)
                    {
                        ctx.Fail("User role has changed; please sign in again.");
                    }
                }
            };
        });

    builder.Services.AddAiClassroomAuthorization();

    // 7. Redis & HealthChecks (PostgreSQL + Redis)
    builder.Services.AddSingleton<IConnectionMultiplexer>(sp =>
    {
        var redisConn = sp.GetRequiredService<IConfiguration>().GetConnectionString("Redis")
                        ?? throw new InvalidOperationException("Missing ConnectionStrings:Redis.");
        return ConnectionMultiplexer.Connect(redisConn);
    });

    builder.Services.AddHealthChecks()
        .AddNpgSql(
            sp => sp.GetRequiredService<IConfiguration>().GetConnectionString("DefaultConnection")
                  ?? throw new InvalidOperationException("Missing ConnectionStrings:DefaultConnection."),
            name: "postgresql",
            failureStatus: HealthStatus.Unhealthy,
            tags: ["db", "ready"])
        .AddRedis(
            sp => sp.GetRequiredService<IConfiguration>().GetConnectionString("Redis")
                  ?? throw new InvalidOperationException("Missing ConnectionStrings:Redis."),
            name: "redis",
            failureStatus: HealthStatus.Unhealthy,
            tags: ["cache", "ready"]);

    // 8. Hangfire (PostgreSQL Storage)
    builder.Services.AddHangfire((sp, cfg) =>
    {
        var pgConn = sp.GetRequiredService<IConfiguration>().GetConnectionString("DefaultConnection")
                     ?? throw new InvalidOperationException("Missing ConnectionStrings:DefaultConnection.");
        cfg.SetDataCompatibilityLevel(CompatibilityLevel.Version_180)
           .UseSimpleAssemblyNameTypeSerializer()
           .UseRecommendedSerializerSettings()
           .UsePostgreSqlStorage(opt => opt.UseNpgsqlConnection(pgConn));
    });
    var hangfireWorkers = builder.Configuration.GetValue<int?>("Hangfire:WorkerCount")
                          ?? (builder.Environment.IsProduction() ? 4 : 10);
    builder.Services.AddHangfireServer(opt => opt.WorkerCount = Math.Clamp(hangfireWorkers, 1, 20));

    // 9. Swagger / OpenAPI (FE TypeScript codegen)
    builder.Services.AddEndpointsApiExplorer();
    builder.Services.AddSwaggerGen(options =>
    {
        options.SwaggerDoc("v1", new OpenApiInfo
        {
            Title = "AI Classroom Platform API",
            Version = "v1",
            Description = "Modular Monolith Backend (.NET 8 LTS)"
        });
        options.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
        {
            Name = "Authorization",
            Type = SecuritySchemeType.Http,
            Scheme = "bearer",
            BearerFormat = "JWT",
            In = ParameterLocation.Header,
            Description = "Nhập JWT Bearer token"
        });
        options.AddSecurityRequirement(new OpenApiSecurityRequirement
        {
            {
                new OpenApiSecurityScheme
                {
                    Reference = new OpenApiReference { Type = ReferenceType.SecurityScheme, Id = "Bearer" }
                },
                Array.Empty<string>()
            }
        });
    });

    // 10. Register 6 Independent Modules
    builder.Services
        .AddAuthModule(builder.Configuration)
        .AddClassroomModule(builder.Configuration)
        .AddQuestionBankModule(builder.Configuration)
        .AddExamModule(builder.Configuration)
        .AddLearningPathModule(builder.Configuration)
        .AddAnalyticsModule(builder.Configuration);

    var app = builder.Build();

    // Double-check Startup Guard on built app
    StartupGuard.EnsureSafeConfiguration(app.Environment, app.Configuration);

    var forwardedHeadersOptions = new ForwardedHeadersOptions
    {
        ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
        ForwardLimit = 2
    };
    forwardedHeadersOptions.KnownNetworks.Clear();
    forwardedHeadersOptions.KnownProxies.Clear();
    forwardedHeadersOptions.KnownProxies.Add(IPAddress.Loopback);
    forwardedHeadersOptions.KnownProxies.Add(IPAddress.IPv6Loopback);
    forwardedHeadersOptions.KnownNetworks.Add(new Microsoft.AspNetCore.HttpOverrides.IPNetwork(IPAddress.Parse("127.0.0.0"), 8));
    // Trust only local Docker bridge subnets (override via ForwardedHeaders:TrustedCidrs if needed)
    var trustedCidrs = builder.Configuration.GetSection("ForwardedHeaders:TrustedCidrs").Get<string[]>()
                       ?? ["172.16.0.0/12"];
    foreach (var cidr in trustedCidrs)
    {
        var parts = cidr.Split('/', StringSplitOptions.TrimEntries);
        if (parts.Length == 2 && IPAddress.TryParse(parts[0], out var netIp) && int.TryParse(parts[1], out var prefix))
            forwardedHeadersOptions.KnownNetworks.Add(new Microsoft.AspNetCore.HttpOverrides.IPNetwork(netIp, prefix));
    }
    app.UseForwardedHeaders(forwardedHeadersOptions);

    if (app.Environment.IsDevelopment() && app.Configuration.GetValue<bool>("Auth:EnableDevAuth"))
    {
        var migrationConnStr = app.Configuration.GetConnectionString("DefaultConnection")
                               ?? throw new InvalidOperationException("Missing ConnectionStrings:DefaultConnection.");
        await DatabaseInitializationCoordinator.RunWithMigrationLockAsync(migrationConnStr, async ct =>
        {
            using var scope = app.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await db.Database.MigrateAsync(ct);
            if (app.Configuration.GetValue("SeedDemoData", true))
                await DevelopmentSeed.RunAsync(db);
        });
    }

    app.UseExceptionHandler();

    app.UseSerilogRequestLogging(options =>
    {
        options.EnrichDiagnosticContext = (diagnosticContext, httpContext) =>
        {
            // Sensitive headers like Authorization/Cookie are never attached, and redactor protects all logs
            diagnosticContext.Set("RequestId", httpContext.TraceIdentifier);
            diagnosticContext.Set("ClientIp", httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown");
        };
    });

    if (app.Environment.IsDevelopment())
    {
        app.UseSwagger();
        app.UseSwaggerUI();
    }
    else
    {
        app.UseHsts();
    }

    app.Use(async (context, next) =>
    {
        if (app.Environment.IsDevelopment() && context.Request.Path.StartsWithSegments("/swagger"))
        {
            context.Response.Headers["Content-Security-Policy"] =
                "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'";
        }
        else
        {
            context.Response.Headers["Content-Security-Policy"] =
                "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'";
        }
        context.Response.Headers["X-Content-Type-Options"] = "nosniff";
        context.Response.Headers["X-Frame-Options"] = "DENY";
        context.Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
        await next();
    });

    app.UseCors("FrontendCors");
    app.UseAuthentication();
    app.UseAuthorization();

    app.MapGet("/health/live", () => Results.Ok(new { status = "Healthy" })).AllowAnonymous();

    app.MapHealthChecks("/health", new HealthCheckOptions
    {
        ResponseWriter = async (context, report) =>
        {
            context.Response.ContentType = "application/json";
            var payload = new
            {
                status = report.Status.ToString(),
                totalDurationMs = report.TotalDuration.TotalMilliseconds,
                checks = report.Entries.Select(e => new
                {
                    name = e.Key,
                    status = e.Value.Status.ToString(),
                    durationMs = e.Value.Duration.TotalMilliseconds,
                    error = app.Environment.IsDevelopment() ? e.Value.Exception?.Message : null
                })
            };
            await context.Response.WriteAsJsonAsync(payload);
        }
    });

    // Map 6 Module Endpoints
    app.MapAuthEndpoints()
        .MapClassroomEndpoints()
        .MapQuestionBankEndpoints()
        .MapExamEndpoints()
        .MapLearningPathEndpoints()
        .MapAnalyticsEndpoints();

    var hangfireConnStr = app.Configuration.GetConnectionString("DefaultConnection")
                          ?? throw new InvalidOperationException("Missing ConnectionStrings:DefaultConnection.");
    await DatabaseInitializationCoordinator.RunWithHangfireInitLockAsync(hangfireConnStr, _ct =>
    {
        using var scope = app.Services.CreateScope();
        // Force Hangfire PostgreSQL schema creation inside the distributed advisory lock.
        _ = scope.ServiceProvider.GetRequiredService<JobStorage>();
        var recurringJobs = scope.ServiceProvider.GetRequiredService<IRecurringJobManager>();
        recurringJobs.AddOrUpdate<Modules.Exam.Application.ExamSweeperJobs>(
            "exam-overdue-attempt-sweeper",
            job => job.SweepOverdueAttemptsAsync(),
            "* * * * *");

        recurringJobs.AddOrUpdate<Modules.LearningPath.Application.OutboxSweeperJob>(
            "learning-path-outbox-sweeper",
            job => job.SweepAsync(),
            "*/2 * * * *");
        return Task.CompletedTask;
    });

    app.Run();
}
catch (Exception ex) when (ex.GetType().Name != "HostAbortedException")
{
    Log.Fatal(ex, "Application terminated unexpectedly during startup.");
    throw;
}
finally
{
    Log.CloseAndFlush();
}

public partial class Program;
