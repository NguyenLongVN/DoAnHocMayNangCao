using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Net.Mail;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Modules.Auth.Application;
using Serilog.Events;
using Serilog.Parsing;
using Shared.Kernel.Logging;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class ResetEmailSenderTests
{
    private sealed class TestHostEnv(string envName) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = envName;
        public string ApplicationName { get; set; } = "Api.Host";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private sealed class ListLogger<T> : ILogger<T>
    {
        public ConcurrentQueue<(LogLevel Level, string Message)> Entries { get; } = new();
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            Entries.Enqueue((logLevel, formatter(state, exception)));
        }
    }

    private sealed class StubTransport(Func<SmtpMailSettings, SmtpMailMessage, CancellationToken, Task> handler)
        : ISmtpMailTransport
    {
        public int CallCount => calls;
        private int calls;
        public ConcurrentQueue<SmtpMailMessage> SentMessages { get; } = new();

        public async Task SendAsync(SmtpMailSettings settings, SmtpMailMessage message, CancellationToken ct)
        {
            Interlocked.Increment(ref calls);
            await handler(settings, message, ct);
            SentMessages.Enqueue(message);
        }
    }

    private static IConfiguration BuildConfig(Dictionary<string, string?> values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values).Build();

    [Fact]
    public void EvaluateSmtpConfiguration_DistinguishesValidPartialInvalidAndPort465()
    {
        var unconfigured = ResetEmailSender.EvaluateSmtpConfiguration(BuildConfig([]));
        Assert.Equal(SmtpConfigState.Unconfigured, unconfigured.State);

        var partial = ResetEmailSender.EvaluateSmtpConfiguration(BuildConfig(new()
        {
            ["Smtp:Host"] = "smtp.gmail.com",
            ["Smtp:Port"] = "587"
        }));
        Assert.Equal(SmtpConfigState.Invalid, partial.State);
        Assert.Equal("SMTP_PARTIAL_CONFIG", partial.ErrorCode);

        var port465 = ResetEmailSender.EvaluateSmtpConfiguration(BuildConfig(new()
        {
            ["Smtp:Host"] = "smtp.gmail.com",
            ["Smtp:Port"] = "465",
            ["Smtp:Username"] = "user@gmail.com",
            ["Smtp:Password"] = "app-pass",
            ["Smtp:FromEmail"] = "user@gmail.com"
        }));
        Assert.Equal(SmtpConfigState.Invalid, port465.State);
        Assert.Equal("SMTP_PORT_465_UNSUPPORTED", port465.ErrorCode);

        var badEmail = ResetEmailSender.EvaluateSmtpConfiguration(BuildConfig(new()
        {
            ["Smtp:Host"] = "smtp.gmail.com",
            ["Smtp:Port"] = "587",
            ["Smtp:Username"] = "user@gmail.com",
            ["Smtp:Password"] = "app-pass",
            ["Smtp:FromEmail"] = "not-an-email"
        }));
        Assert.Equal(SmtpConfigState.Invalid, badEmail.State);
        Assert.Equal("SMTP_INVALID_FROM_EMAIL", badEmail.ErrorCode);

        var valid = ResetEmailSender.EvaluateSmtpConfiguration(BuildConfig(new()
        {
            ["Smtp:Host"] = "smtp.gmail.com",
            ["Smtp:Port"] = "587",
            ["Smtp:Username"] = "user@gmail.com",
            ["Smtp:Password"] = "app-pass",
            ["Smtp:FromEmail"] = "user@gmail.com"
        }));
        Assert.Equal(SmtpConfigState.Valid, valid.State);
        Assert.Equal(587, valid.Settings!.Port);
    }

    [Fact]
    public void MaskEmail_MasksLocalPartAndPreservesDomain()
    {
        Assert.Equal("12***@gmail.com", ResetEmailSender.MaskEmail("129longnguyen@gmail.com"));
        Assert.Equal("a***@gmail.com", ResetEmailSender.MaskEmail("ab@gmail.com"));
        Assert.Equal("***", ResetEmailSender.MaskEmail("invalid"));
    }

    [Fact]
    public void SendResetLink_DevWithoutSmtp_ReturnsLinkAndNeverLogsRawToken()
    {
        var logger = new ListLogger<ResetEmailSender>();
        var transport = new StubTransport((_, _, _) => Task.CompletedTask);
        var sender = new ResetEmailSender(
            BuildConfig(new() { ["FrontendBaseUrl"] = "http://localhost:5173" }),
            new TestHostEnv(Environments.Development),
            logger,
            transport,
            [TimeSpan.FromMilliseconds(1)],
            TimeSpan.FromSeconds(5));

        const string secretToken = "SecretResetTokenValue_123456";
        var link = sender.SendResetLink("student@gmail.com", secretToken);

        Assert.Equal($"http://localhost:5173/reset-password?token={secretToken}", link);
        Assert.Equal(0, transport.CallCount);
        Assert.Contains(logger.Entries, e => e.Message.Contains("RESET_EMAIL_DEV_LINK_ISSUED"));
        Assert.DoesNotContain(logger.Entries, e => e.Message.Contains(secretToken, StringComparison.Ordinal));
    }

    [Fact]
    public async Task ProcessQueueItemAsync_TransientFailureRetriesAndLogsProviderAccepted()
    {
        var logger = new ListLogger<ResetEmailSender>();
        var attempt = 0;
        var transport = new StubTransport((_, _, _) =>
        {
            if (Interlocked.Increment(ref attempt) == 1)
                throw new SmtpException(SmtpStatusCode.MailboxBusy, "Temporary busy");
            return Task.CompletedTask;
        });

        var sender = new ResetEmailSender(
            BuildConfig(new()
            {
                ["Smtp:Host"] = "smtp.gmail.com",
                ["Smtp:Port"] = "587",
                ["Smtp:Username"] = "sender@gmail.com",
                ["Smtp:Password"] = "app-pass",
                ["Smtp:FromEmail"] = "sender@gmail.com"
            }),
            new TestHostEnv(Environments.Production),
            logger,
            transport,
            [TimeSpan.FromMilliseconds(5), TimeSpan.FromMilliseconds(5)],
            TimeSpan.FromSeconds(5));

        await sender.ProcessQueueItemAsync(
            new ResetEmailSender.EmailQueueItem(
                "user@gmail.com",
                "https://smartclasshub.id.vn/reset-password?token=tok_123",
                DateTimeOffset.UtcNow.AddMinutes(10),
                "corr-1",
                "msg-1"),
            CancellationToken.None);

        Assert.Equal(2, transport.CallCount);
        Assert.Single(transport.SentMessages);
        Assert.Contains(logger.Entries, e => e.Message.Contains("EMAIL_RETRY_SCHEDULED"));
        Assert.Contains(logger.Entries, e => e.Message.Contains("EMAIL_PROVIDER_ACCEPTED"));
        Assert.DoesNotContain(logger.Entries, e => e.Message.Contains("tok_123"));
        Assert.DoesNotContain(logger.Entries, e => e.Message.Contains("app-pass"));
    }

    [Fact]
    public async Task ProcessQueueItemAsync_TimeoutStopsAtMaxRetries_NeverInfinite()
    {
        var logger = new ListLogger<ResetEmailSender>();
        var transport = new StubTransport((_, _, _) => throw new TimeoutException("SMTP timed out"));
        var sender = new ResetEmailSender(
            BuildConfig(new()
            {
                ["Smtp:Host"] = "smtp.gmail.com",
                ["Smtp:Port"] = "587",
                ["Smtp:Username"] = "sender@gmail.com",
                ["Smtp:Password"] = "app-pass",
                ["Smtp:FromEmail"] = "sender@gmail.com"
            }),
            new TestHostEnv(Environments.Production),
            logger,
            transport,
            [TimeSpan.FromMilliseconds(5), TimeSpan.FromMilliseconds(5)],
            TimeSpan.FromSeconds(5));

        await sender.ProcessQueueItemAsync(
            new ResetEmailSender.EmailQueueItem(
                "user@gmail.com",
                "https://smartclasshub.id.vn/reset-password?token=tok_timeout",
                DateTimeOffset.UtcNow.AddMinutes(10),
                "corr-2",
                "msg-2"),
            CancellationToken.None);

        Assert.Equal(3, transport.CallCount);
        Assert.Contains(logger.Entries, e => e.Message.Contains("EMAIL_RETRY_EXHAUSTED"));
    }

    [Fact]
    public async Task ProcessQueueItemAsync_PermanentAuthFailure_DoesNotRetry()
    {
        var logger = new ListLogger<ResetEmailSender>();
        var transport = new StubTransport((_, _, _) =>
            throw new SmtpException(SmtpStatusCode.ClientNotPermitted, "535 Authentication failed"));
        var sender = new ResetEmailSender(
            BuildConfig(new()
            {
                ["Smtp:Host"] = "smtp.gmail.com",
                ["Smtp:Port"] = "587",
                ["Smtp:Username"] = "sender@gmail.com",
                ["Smtp:Password"] = "bad-pass",
                ["Smtp:FromEmail"] = "sender@gmail.com"
            }),
            new TestHostEnv(Environments.Production),
            logger,
            transport,
            [TimeSpan.FromMilliseconds(5), TimeSpan.FromMilliseconds(5)],
            TimeSpan.FromSeconds(5));

        await sender.ProcessQueueItemAsync(
            new ResetEmailSender.EmailQueueItem(
                "user@gmail.com",
                "https://smartclasshub.id.vn/reset-password?token=tok_perm",
                DateTimeOffset.UtcNow.AddMinutes(10),
                "corr-3",
                "msg-3"),
            CancellationToken.None);

        Assert.Equal(1, transport.CallCount);
        Assert.Contains(logger.Entries, e => e.Message.Contains("EMAIL_SEND_FAILED"));
        Assert.DoesNotContain(logger.Entries, e => e.Message.Contains("EMAIL_RETRY_SCHEDULED"));
    }

    [Fact]
    public async Task ProcessQueueItemAsync_ExpiredDeadline_NeverSendsExpiredToken()
    {
        var logger = new ListLogger<ResetEmailSender>();
        var transport = new StubTransport((_, _, _) => Task.CompletedTask);
        var sender = new ResetEmailSender(
            BuildConfig(new()
            {
                ["Smtp:Host"] = "smtp.gmail.com",
                ["Smtp:Port"] = "587",
                ["Smtp:Username"] = "sender@gmail.com",
                ["Smtp:Password"] = "app-pass",
                ["Smtp:FromEmail"] = "sender@gmail.com"
            }),
            new TestHostEnv(Environments.Production),
            logger,
            transport,
            [TimeSpan.FromMilliseconds(5)],
            TimeSpan.FromSeconds(5));

        await sender.ProcessQueueItemAsync(
            new ResetEmailSender.EmailQueueItem(
                "user@gmail.com",
                "https://smartclasshub.id.vn/reset-password?token=tok_expired",
                DateTimeOffset.UtcNow.AddSeconds(-1),
                "corr-4",
                "msg-4"),
            CancellationToken.None);

        Assert.Equal(0, transport.CallCount);
        Assert.Contains(logger.Entries, e => e.Message.Contains("EMAIL_DROPPED_EXPIRED"));
    }

    [Fact]
    public void SensitiveDataRedactor_RedactsResetTokenUrlsAndSmtpSecrets()
    {
        var redactor = new SensitiveDataRedactor();
        var parser = new MessageTemplateParser();
        var template = parser.Parse("Event {resetLink} {smtpPassword} {payload}");
        var evt = new LogEvent(
            DateTimeOffset.UtcNow,
            LogEventLevel.Information,
            null,
            template,
            [
                new LogEventProperty("resetLink", new ScalarValue("http://localhost:5173/reset-password?token=raw_secret_123")),
                new LogEventProperty("smtpPassword", new ScalarValue("gmail_app_password")),
                new LogEventProperty("payload", new ScalarValue("https://smartclasshub.id.vn/reset-password?token=raw_secret_456&foo=bar"))
            ]);

        redactor.Enrich(evt, new SimplePropFactory());

        Assert.Equal("\"[REDACTED]\"", evt.Properties["resetLink"].ToString());
        Assert.Equal("\"[REDACTED]\"", evt.Properties["smtpPassword"].ToString());
        Assert.DoesNotContain("raw_secret_456", evt.Properties["payload"].ToString());
        Assert.Contains("?token=[REDACTED]", evt.Properties["payload"].ToString());
    }

    private sealed class SimplePropFactory : Serilog.Core.ILogEventPropertyFactory
    {
        public LogEventProperty CreateProperty(string name, object? value, bool destructureObjects = false)
            => new(name, new ScalarValue(value));
    }

    [Fact]
    public async Task ForgotPassword_WithSmtpConfigured_EnqueuesDeliversAndCompletesResetFlow()
    {
        var testDbConn = Environment.GetEnvironmentVariable("TEST_DB_CONNECTION")
            ?? "Host=localhost;Port=5434;Database=aiclassroom_it_test;Username=aiclassroom;Password=aiclassroom_dev_pwd";
        var testRedisConn = Environment.GetEnvironmentVariable("TEST_REDIS_CONNECTION")
            ?? "localhost:6379,password=redis_dev_pwd,defaultDatabase=6,abortConnect=false";
        TestWebAppFactory.ValidateTestEnvironment(testDbConn, testRedisConn);

        var tcs = new TaskCompletionSource<SmtpMailMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
        var transport = new StubTransport((_, msg, _) =>
        {
            tcs.TrySetResult(msg);
            return Task.CompletedTask;
        });

        await using var appFactory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.ConfigureAppConfiguration((_, cfg) =>
            {
                cfg.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["ConnectionStrings:DefaultConnection"] = testDbConn,
                    ["ConnectionStrings:Redis"] = testRedisConn,
                    ["Auth:EnableDevAuth"] = "true",
                    ["SeedDemoData"] = "false",
                    ["Auth:Jwt:Issuer"] = "AiClassroom",
                    ["Auth:Jwt:Audience"] = "AiClassroom.Clients",
                    ["Auth:Jwt:SigningKey"] = "CHANGE_ME_DEV_ONLY_SUPER_SECRET_KEY_AT_LEAST_32_CHARS",
                    ["Auth:RateLimitKeyPrefix"] = $"it:smtp:{Guid.NewGuid():N}:",
                    ["FrontendBaseUrl"] = "http://localhost:5173",
                    ["Smtp:Host"] = "smtp.gmail.com",
                    ["Smtp:Port"] = "587",
                    ["Smtp:Username"] = "noreply@smartclass.local",
                    ["Smtp:Password"] = "test-app-password",
                    ["Smtp:FromEmail"] = "noreply@smartclass.local"
                });
            });
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<ISmtpMailTransport>();
                services.AddSingleton<ISmtpMailTransport>(transport);
            });
        });

        var client = appFactory.CreateClient();
        var email = $"smtp_{Guid.NewGuid():N}@gmail.com";
        const string oldPass = "OldPassword-123";
        const string newPass = "NewPassword-456";

        var reg = await client.PostAsJsonAsync("/api/v1/auth/register",
            new { email, password = oldPass, fullName = "Gmail User", role = "STUDENT" });
        reg.EnsureSuccessStatusCode();

        var forgot = await client.PostAsJsonAsync("/api/v1/auth/forgot-password", new { email });
        Assert.Equal(HttpStatusCode.OK, forgot.StatusCode);
        var forgotJson = await forgot.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(forgotJson.TryGetProperty("devResetLink", out _));

        var sentMail = await tcs.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(email, sentMail.Recipient);
        Assert.Contains("http://localhost:5173/reset-password?token=", sentMail.Body);
        var match = Regex.Match(sentMail.Body, @"http://localhost:5173/reset-password\?token=([^\s]+)");
        Assert.True(match.Success);
        var resetToken = match.Groups[1].Value;

        var reset = await client.PostAsJsonAsync("/api/v1/auth/reset-password", new { token = resetToken, newPassword = newPass });
        Assert.Equal(HttpStatusCode.OK, reset.StatusCode);

        var oldLogin = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = oldPass });
        Assert.Equal(HttpStatusCode.Unauthorized, oldLogin.StatusCode);

        var newLogin = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = newPass });
        Assert.Equal(HttpStatusCode.OK, newLogin.StatusCode);

        var reuse = await client.PostAsJsonAsync("/api/v1/auth/reset-password", new { token = resetToken, newPassword = "AnotherPassword-789" });
        Assert.Equal(HttpStatusCode.BadRequest, reuse.StatusCode);
    }

    [Fact]
    public async Task ForgotPassword_WhenRedisUnavailable_FallsBackWithoutCrashing500()
    {
        var testDbConn = Environment.GetEnvironmentVariable("TEST_DB_CONNECTION")
            ?? "Host=localhost;Port=5434;Database=aiclassroom_it_test;Username=aiclassroom;Password=aiclassroom_dev_pwd";
        var testRedisConn = Environment.GetEnvironmentVariable("TEST_REDIS_CONNECTION")
            ?? "localhost:6379,password=redis_dev_pwd,defaultDatabase=6,abortConnect=false";
        TestWebAppFactory.ValidateTestEnvironment(testDbConn, testRedisConn);

        await using var appFactory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.ConfigureAppConfiguration((_, cfg) =>
            {
                cfg.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["ConnectionStrings:DefaultConnection"] = testDbConn,
                    // Unreachable Redis port to simulate Redis crash-loop fault injection
                    ["ConnectionStrings:Redis"] = "127.0.0.1:59998,defaultDatabase=6,abortConnect=false,connectTimeout=200,syncTimeout=200,asyncTimeout=200",
                    ["Auth:EnableDevAuth"] = "true",
                    ["SeedDemoData"] = "false",
                    ["Auth:Jwt:Issuer"] = "AiClassroom",
                    ["Auth:Jwt:Audience"] = "AiClassroom.Clients",
                    ["Auth:Jwt:SigningKey"] = "CHANGE_ME_DEV_ONLY_SUPER_SECRET_KEY_AT_LEAST_32_CHARS",
                    ["Auth:RateLimitKeyPrefix"] = $"it:redisdown:{Guid.NewGuid():N}:"
                });
            });
        });

        var client = appFactory.CreateClient();
        var forgot = await client.PostAsJsonAsync("/api/v1/auth/forgot-password", new { email = "offline_redis@gmail.com" });
        Assert.Equal(HttpStatusCode.OK, forgot.StatusCode);
    }
}
