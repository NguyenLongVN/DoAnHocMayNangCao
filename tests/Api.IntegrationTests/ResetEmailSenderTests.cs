using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Net.Mail;
using System.Net.Mime;
using System.Text;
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
using Shared.Kernel.Email;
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
        Assert.Contains("http://localhost:5173/reset-password?token=", sentMail.TextBody);
        Assert.Contains("http://localhost:5173/reset-password?token=", sentMail.HtmlBody);
        Assert.Contains("Xin chào Gmail User,", sentMail.HtmlBody);
        Assert.Contains("Đặt lại mật khẩu", sentMail.HtmlBody);
        Assert.Equal(sentMail.TextBody, sentMail.Body);
        var match = Regex.Match(sentMail.TextBody, @"http://localhost:5173/reset-password\?token=([^\s]+)");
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

    [Fact]
    public void PasswordResetEmailTemplate_RendersResponsiveHtmlAndPlainTextWithVietnameseContent()
    {
        const string resetUrl = "https://smartclasshub.id.vn/reset-password?token=demo_token_abc123";
        var rendered = PasswordResetEmailTemplate.Render(
            resetUrl,
            "https://smartclasshub.id.vn",
            "Nguyễn Minh Anh",
            15);

        Assert.Equal("SmartClass – Đặt lại mật khẩu", rendered.Subject);

        // HTML structure & branding
        Assert.Contains("<!DOCTYPE html>", rendered.HtmlBody);
        Assert.Contains("lang=\"vi\"", rendered.HtmlBody);
        Assert.Contains("charset=\"UTF-8\"", rendered.HtmlBody);
        Assert.Contains("role=\"presentation\"", rendered.HtmlBody);
        Assert.Contains("#4F46E5", rendered.HtmlBody);
        Assert.Contains("v:roundrect", rendered.HtmlBody);
        Assert.Contains("SmartClass", rendered.HtmlBody);
        Assert.Contains("Xin chào Nguyễn Minh Anh,", rendered.HtmlBody);
        Assert.Contains("Đặt lại mật khẩu tài khoản", rendered.HtmlBody);
        Assert.Contains("Đặt lại mật khẩu", rendered.HtmlBody);
        Assert.Contains("15 phút", rendered.HtmlBody);
        Assert.Contains("chỉ sử dụng được một lần", rendered.HtmlBody);
        Assert.Contains("Nếu bạn không thực hiện yêu cầu này", rendered.HtmlBody);
        Assert.Contains(resetUrl, rendered.HtmlBody);
        Assert.Contains("https://smartclasshub.id.vn", rendered.HtmlBody);

        // Security hygiene: no scripts, external stylesheets, images, or tracking pixels
        Assert.DoesNotContain("<script", rendered.HtmlBody, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("<link ", rendered.HtmlBody, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("<img ", rendered.HtmlBody, StringComparison.OrdinalIgnoreCase);

        // Plain-text fallback
        Assert.Contains("SmartClass", rendered.TextBody);
        Assert.Contains("Xin chào Nguyễn Minh Anh,", rendered.TextBody);
        Assert.Contains("15 phút", rendered.TextBody);
        Assert.Contains("một lần", rendered.TextBody);
        Assert.Contains(resetUrl, rendered.TextBody);
        Assert.Contains("https://smartclasshub.id.vn", rendered.TextBody);
        Assert.DoesNotContain("<table", rendered.TextBody, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void EmailTemplateLayout_HtmlEncodesDynamicDataAndRejectsUnsafeUrls()
    {
        const string xssName = "<script>alert('xss')</script> & \"An\"";
        const string resetUrl = "https://smartclasshub.id.vn/reset-password?token=tok_1&lang=vi";

        var rendered = PasswordResetEmailTemplate.Render(
            resetUrl,
            "https://smartclasshub.id.vn",
            xssName,
            15);

        Assert.DoesNotContain("<script>", rendered.HtmlBody, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("&lt;script&gt;alert(&#x27;xss&#x27;)&lt;/script&gt; &amp; &quot;An&quot;", rendered.HtmlBody);
        Assert.Contains("https://smartclasshub.id.vn/reset-password?token=tok_1&amp;lang=vi", rendered.HtmlBody);

        Assert.Throws<ArgumentException>(() =>
            PasswordResetEmailTemplate.Render("javascript:alert(1)", "https://smartclasshub.id.vn"));
        Assert.Throws<ArgumentException>(() =>
            PasswordResetEmailTemplate.Render(resetUrl, "ftp://smartclasshub.id.vn"));
    }

    [Fact]
    public void SystemSmtpMailTransport_BuildMailMessage_ProducesUtf8MultipartAlternativeMime()
    {
        const string resetUrl = "https://smartclasshub.id.vn/reset-password?token=mime_check_tok_987";
        var rendered = PasswordResetEmailTemplate.Render(
            resetUrl,
            "https://smartclasshub.id.vn",
            "Trần Quốc Bảo",
            15);

        var settings = new SmtpMailSettings(
            "smtp.gmail.com",
            587,
            "noreply@smartclasshub.id.vn",
            "app-pass",
            "noreply@smartclasshub.id.vn");
        var msg = new SmtpMailMessage(
            "baotran@gmail.com",
            rendered.Subject,
            rendered.TextBody,
            rendered.HtmlBody,
            "corr-mime",
            "msgid001");

        using var mail = SystemSmtpMailTransport.BuildMailMessage(settings, msg);
        Assert.Equal("noreply@smartclasshub.id.vn", mail.From!.Address);
        Assert.Equal("SmartClass", mail.From.DisplayName);
        Assert.Equal(Encoding.UTF8, mail.SubjectEncoding);
        Assert.Equal(2, mail.AlternateViews.Count);
        Assert.Equal(MediaTypeNames.Text.Plain, mail.AlternateViews[0].ContentType.MediaType);
        Assert.Equal(MediaTypeNames.Text.Html, mail.AlternateViews[1].ContentType.MediaType);
        Assert.False(string.IsNullOrWhiteSpace(mail.Headers["Message-ID"]));

        var pickupDir = Path.Combine(Path.GetTempPath(), $"smartclass-eml-{Guid.NewGuid():N}");
        Directory.CreateDirectory(pickupDir);
        try
        {
            using var client = new SmtpClient
            {
                DeliveryMethod = SmtpDeliveryMethod.SpecifiedPickupDirectory,
                PickupDirectoryLocation = pickupDir
            };
            client.Send(mail);

            var emlPath = Assert.Single(Directory.GetFiles(pickupDir, "*.eml"));
            var rawEml = File.ReadAllText(emlPath, Encoding.UTF8);

            Assert.Contains("MIME-Version: 1.0", rawEml);
            Assert.Contains("Content-Type: multipart/alternative", rawEml);
            Assert.Contains("Content-Type: text/plain; charset=utf-8", rawEml);
            Assert.Contains("Content-Type: text/html; charset=utf-8", rawEml);
            Assert.Contains("Message-ID:", rawEml);

            var plainIdx = rawEml.IndexOf("Content-Type: text/plain; charset=utf-8", StringComparison.OrdinalIgnoreCase);
            var htmlIdx = rawEml.IndexOf("Content-Type: text/html; charset=utf-8", StringComparison.OrdinalIgnoreCase);
            Assert.True(plainIdx > 0 && htmlIdx > plainIdx, "Plain text fallback must precede HTML part per RFC 2046.");
        }
        finally
        {
            Directory.Delete(pickupDir, recursive: true);
        }
    }

    [Fact]
    public async Task ProcessQueueItemAsync_PersonalizedHtmlAndPlainText_NeverLogsTokenOrHtml()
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

        const string secretToken = "SecretResetTok_XYZ789";
        await sender.ProcessQueueItemAsync(
            new ResetEmailSender.EmailQueueItem(
                "user@gmail.com",
                $"https://smartclasshub.id.vn/reset-password?token={secretToken}",
                DateTimeOffset.UtcNow.AddMinutes(10),
                "corr-html-1",
                "msg-html-1",
                "Lê Thu Hà",
                "https://smartclasshub.id.vn"),
            CancellationToken.None);

        var sent = Assert.Single(transport.SentMessages);
        Assert.Contains("Xin chào Lê Thu Hà,", sent.HtmlBody);
        Assert.Contains("Xin chào Lê Thu Hà,", sent.TextBody);
        Assert.Contains(secretToken, sent.HtmlBody);
        Assert.Contains(secretToken, sent.TextBody);

        Assert.DoesNotContain(logger.Entries, e => e.Message.Contains(secretToken, StringComparison.Ordinal));
        Assert.DoesNotContain(logger.Entries, e => e.Message.Contains("Lê Thu Hà", StringComparison.Ordinal));
        Assert.DoesNotContain(logger.Entries, e => e.Message.Contains("<!DOCTYPE html>", StringComparison.Ordinal));
    }
}
