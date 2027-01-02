using System.Diagnostics;
using System.Net;
using System.Net.Mail;
using System.Net.Mime;
using System.Security.Authentication;
using System.Text;
using System.Threading.Channels;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Shared.Kernel.Email;

namespace Modules.Auth.Application;

internal interface IEmailSender
{
    // Only returns a link in Development without SMTP.
    string? SendResetLink(string recipient, string token, string? recipientName = null);
}

internal sealed record SmtpMailSettings(
    string Host,
    int Port,
    string Username,
    string Password,
    string FromEmail);

internal sealed record SmtpMailMessage(
    string Recipient,
    string Subject,
    string TextBody,
    string HtmlBody,
    string CorrelationId,
    string EmailMessageId)
{
    public string Body => TextBody;
}

internal interface ISmtpMailTransport
{
    Task SendAsync(SmtpMailSettings settings, SmtpMailMessage message, CancellationToken ct);
}

internal sealed class SystemSmtpMailTransport : ISmtpMailTransport
{
    internal static MailMessage BuildMailMessage(SmtpMailSettings settings, SmtpMailMessage message)
    {
        var safeRecipient = EmailTemplateLayout.SanitizeSingleLine(message.Recipient, nameof(message.Recipient));
        var safeSubject = EmailTemplateLayout.SanitizeSingleLine(message.Subject, nameof(message.Subject));
        var fromAddress = new MailAddress(settings.FromEmail, "SmartClass", Encoding.UTF8);

        var mail = new MailMessage
        {
            From = fromAddress,
            Subject = safeSubject,
            SubjectEncoding = Encoding.UTF8,
            BodyEncoding = Encoding.UTF8,
            HeadersEncoding = Encoding.UTF8
        };
        mail.To.Add(safeRecipient);

        var host = string.IsNullOrWhiteSpace(fromAddress.Host) ? "smartclasshub.id.vn" : fromAddress.Host;
        mail.Headers.Add("Message-ID", $"<{message.EmailMessageId}.{Guid.NewGuid():N}@{host}>");

        // RFC 2046 multipart/alternative: plain text fallback first, preferred HTML second.
        var plainView = AlternateView.CreateAlternateViewFromString(
            message.TextBody,
            Encoding.UTF8,
            MediaTypeNames.Text.Plain);
        plainView.TransferEncoding = TransferEncoding.QuotedPrintable;

        var htmlView = AlternateView.CreateAlternateViewFromString(
            message.HtmlBody,
            Encoding.UTF8,
            MediaTypeNames.Text.Html);
        htmlView.TransferEncoding = TransferEncoding.QuotedPrintable;

        mail.AlternateViews.Add(plainView);
        mail.AlternateViews.Add(htmlView);
        return mail;
    }

    public async Task SendAsync(SmtpMailSettings settings, SmtpMailMessage message, CancellationToken ct)
    {
        using var client = new SmtpClient(settings.Host, settings.Port)
        {
            DeliveryMethod = SmtpDeliveryMethod.Network,
            UseDefaultCredentials = false,
            EnableSsl = true,
            Credentials = new NetworkCredential(settings.Username, settings.Password),
            Timeout = 25_000
        };
        using var mail = BuildMailMessage(settings, message);
        await client.SendMailAsync(mail, ct);
    }
}

internal enum SmtpConfigState
{
    Unconfigured,
    Valid,
    Invalid
}

internal sealed record SmtpConfigEvaluation(
    SmtpConfigState State,
    SmtpMailSettings? Settings,
    string? ErrorCode,
    string? DiagnosticReason);

internal sealed class ResetEmailSender : BackgroundService, IEmailSender
{
    private static readonly TimeSpan[] DefaultRetryDelays = [TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(5)];
    private readonly IConfiguration config;
    private readonly IHostEnvironment env;
    private readonly ILogger<ResetEmailSender> logger;
    private readonly ISmtpMailTransport transport;
    private readonly TimeSpan[] retryDelays;
    private readonly TimeSpan sendAttemptTimeout;

    // SMTP latency and delivery failures must not disclose account existence to the caller.
    private readonly Channel<EmailQueueItem> queue =
        Channel.CreateBounded<EmailQueueItem>(256);

    internal sealed record EmailQueueItem(
        string Recipient,
        string Link,
        DateTimeOffset Deadline,
        string CorrelationId,
        string EmailMessageId,
        string? RecipientName = null,
        string? WebsiteUrl = null);

    public ResetEmailSender(
        IConfiguration config,
        IHostEnvironment env,
        ILogger<ResetEmailSender> logger,
        ISmtpMailTransport transport)
        : this(config, env, logger, transport, DefaultRetryDelays, TimeSpan.FromSeconds(25))
    {
    }

    internal ResetEmailSender(
        IConfiguration config,
        IHostEnvironment env,
        ILogger<ResetEmailSender> logger,
        ISmtpMailTransport transport,
        TimeSpan[] retryDelays,
        TimeSpan sendAttemptTimeout)
    {
        this.config = config;
        this.env = env;
        this.logger = logger;
        this.transport = transport;
        this.retryDelays = retryDelays;
        this.sendAttemptTimeout = sendAttemptTimeout;
    }

    internal static string MaskEmail(string? email)
    {
        if (string.IsNullOrWhiteSpace(email)) return "***";
        var at = email.IndexOf('@');
        if (at <= 0 || at >= email.Length - 1) return "***";
        var local = email[..at];
        var domain = email[(at + 1)..];
        var visible = local.Length <= 2 ? local[..1] : local[..2];
        return $"{visible}***@{domain}";
    }

    internal static SmtpConfigEvaluation EvaluateSmtpConfiguration(IConfiguration config)
    {
        var smtp = config.GetSection("Smtp");
        var host = smtp["Host"]?.Trim() ?? string.Empty;
        var portRaw = smtp["Port"]?.Trim() ?? string.Empty;
        var username = smtp["Username"]?.Trim() ?? string.Empty;
        var password = smtp["Password"] ?? string.Empty;
        var fromEmail = smtp["FromEmail"]?.Trim() ?? string.Empty;

        var provided = new[]
        {
            !string.IsNullOrWhiteSpace(host),
            !string.IsNullOrWhiteSpace(username),
            !string.IsNullOrWhiteSpace(password),
            !string.IsNullOrWhiteSpace(fromEmail)
        };

        if (provided.All(x => !x))
            return new SmtpConfigEvaluation(SmtpConfigState.Unconfigured, null, "SMTP_UNCONFIGURED", "No SMTP settings configured.");

        var missing = new List<string>();
        if (string.IsNullOrWhiteSpace(host)) missing.Add("Smtp:Host");
        if (string.IsNullOrWhiteSpace(portRaw)) missing.Add("Smtp:Port");
        if (string.IsNullOrWhiteSpace(username)) missing.Add("Smtp:Username");
        if (string.IsNullOrWhiteSpace(password)) missing.Add("Smtp:Password");
        if (string.IsNullOrWhiteSpace(fromEmail)) missing.Add("Smtp:FromEmail");
        if (missing.Count > 0)
        {
            return new SmtpConfigEvaluation(
                SmtpConfigState.Invalid,
                null,
                "SMTP_PARTIAL_CONFIG",
                $"Missing required SMTP configuration keys: {string.Join(", ", missing)}");
        }

        if (!int.TryParse(portRaw, out var port) || port is < 1 or > 65535)
        {
            return new SmtpConfigEvaluation(
                SmtpConfigState.Invalid,
                null,
                "SMTP_INVALID_PORT",
                $"Invalid Smtp:Port '{portRaw}'. Expected 1..65535.");
        }

        if (port == 465)
        {
            return new SmtpConfigEvaluation(
                SmtpConfigState.Invalid,
                null,
                "SMTP_PORT_465_UNSUPPORTED",
                "Smtp:Port 465 (Implicit SSL/TLS) is not supported by System.Net.Mail.SmtpClient; use STARTTLS port 587.");
        }

        if (!MailAddress.TryCreate(fromEmail, out var parsedFrom) ||
            !string.Equals(parsedFrom.Address, fromEmail, StringComparison.OrdinalIgnoreCase))
        {
            return new SmtpConfigEvaluation(
                SmtpConfigState.Invalid,
                null,
                "SMTP_INVALID_FROM_EMAIL",
                "Smtp:FromEmail is not a valid email address.");
        }

        return new SmtpConfigEvaluation(
            SmtpConfigState.Valid,
            new SmtpMailSettings(host, port, username, password, fromEmail),
            null,
            null);
    }

    public string? SendResetLink(string recipient, string token, string? recipientName = null)
    {
        var correlationId = Activity.Current?.Id ?? Guid.NewGuid().ToString("N")[..12];
        var emailMessageId = Guid.NewGuid().ToString("N")[..16];
        var maskedRecipient = MaskEmail(recipient);

        var eval = EvaluateSmtpConfiguration(config);
        var origin = config["FrontendBaseUrl"];
        if (env.IsDevelopment() && string.IsNullOrWhiteSpace(origin)) origin = "http://localhost:5173";
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri) ||
            (uri.Scheme != "https" && !(env.IsDevelopment() && uri.Scheme == "http")))
        {
            logger.LogError(
                "EMAIL_ENQUEUE_FAILED EventName=EMAIL_ENQUEUE_FAILED ErrorCode=INVALID_FRONTEND_BASE_URL CorrelationId={CorrelationId} Recipient={Recipient}",
                correlationId, maskedRecipient);
            return null;
        }

        var websiteUrl = uri.GetLeftPart(UriPartial.Authority);
        var link = $"{uri.GetLeftPart(UriPartial.Path).TrimEnd('/')}/reset-password?token={token}";
        if (eval.State == SmtpConfigState.Unconfigured && env.IsDevelopment())
        {
            logger.LogInformation(
                "RESET_EMAIL_DEV_LINK_ISSUED EventName=RESET_EMAIL_DEV_LINK_ISSUED CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient} Origin={Origin} LinkPath=/reset-password?token=[REDACTED]",
                correlationId, emailMessageId, maskedRecipient, websiteUrl);
            return link;
        }

        if (eval.State != SmtpConfigState.Valid)
        {
            logger.LogError(
                "EMAIL_ENQUEUE_FAILED EventName=EMAIL_ENQUEUE_FAILED ErrorCode={ErrorCode} CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient} Reason={Reason}",
                eval.ErrorCode ?? "SMTP_INVALID", correlationId, emailMessageId, maskedRecipient, eval.DiagnosticReason ?? "SMTP unavailable.");
            return null;
        }

        var deadline = DateTimeOffset.UtcNow.AddMinutes(PasswordResetEmailTemplate.DefaultExpiryMinutes);
        if (!queue.Writer.TryWrite(new EmailQueueItem(recipient, link, deadline, correlationId, emailMessageId, recipientName, websiteUrl)))
        {
            logger.LogError(
                "EMAIL_ENQUEUE_FAILED EventName=EMAIL_ENQUEUE_FAILED ErrorCode=QUEUE_CAPACITY_EXCEEDED CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient}",
                correlationId, emailMessageId, maskedRecipient);
            return null;
        }

        logger.LogInformation(
            "EMAIL_ENQUEUED EventName=EMAIL_ENQUEUED CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient} ExpiresAtUtc={ExpiresAtUtc:O}",
            correlationId, emailMessageId, maskedRecipient, deadline);
        return null;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        LogStartupConfigurationStatus();
        await foreach (var item in queue.Reader.ReadAllAsync(stoppingToken))
        {
            await ProcessQueueItemAsync(item, stoppingToken);
        }
    }

    private void LogStartupConfigurationStatus()
    {
        var eval = EvaluateSmtpConfiguration(config);
        if (eval.State == SmtpConfigState.Valid && eval.Settings is { } s)
        {
            logger.LogInformation(
                "SMTP_EMAIL_SENDER_READY Host={SmtpHost} Port={SmtpPort} From={FromEmail}",
                s.Host, s.Port, MaskEmail(s.FromEmail));
        }
        else if (eval.State == SmtpConfigState.Unconfigured && env.IsDevelopment())
        {
            logger.LogWarning("SMTP_EMAIL_SENDER_DEV_MODE SMTP is not configured; Development password reset links will be returned in API DevResetLink response instead of sending real email.");
        }
        else
        {
            logger.LogError("SMTP_EMAIL_SENDER_INVALID ErrorCode={ErrorCode} Reason={Reason}", eval.ErrorCode, eval.DiagnosticReason);
        }
    }

    internal async Task ProcessQueueItemAsync(EmailQueueItem item, CancellationToken stoppingToken)
    {
        var maskedRecipient = MaskEmail(item.Recipient);
        if (item.Deadline <= DateTimeOffset.UtcNow)
        {
            logger.LogWarning(
                "EMAIL_DROPPED_EXPIRED EventName=EMAIL_DROPPED_EXPIRED CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient} Reason=TokenExpiredBeforeSend",
                item.CorrelationId, item.EmailMessageId, maskedRecipient);
            return;
        }

        var eval = EvaluateSmtpConfiguration(config);
        if (eval.State != SmtpConfigState.Valid || eval.Settings is not { } settings)
        {
            logger.LogError(
                "EMAIL_SEND_FAILED EventName=EMAIL_SEND_FAILED ErrorCode={ErrorCode} ErrorCategory=Configuration CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient} Reason={Reason}",
                eval.ErrorCode ?? "SMTP_INVALID", item.CorrelationId, item.EmailMessageId, maskedRecipient, eval.DiagnosticReason);
            return;
        }

        var websiteUrl = !string.IsNullOrWhiteSpace(item.WebsiteUrl)
            ? item.WebsiteUrl
            : Uri.TryCreate(item.Link, UriKind.Absolute, out var linkUri)
                ? linkUri.GetLeftPart(UriPartial.Authority)
                : "https://smartclasshub.id.vn";

        var rendered = PasswordResetEmailTemplate.Render(
            item.Link,
            websiteUrl,
            item.RecipientName,
            PasswordResetEmailTemplate.DefaultExpiryMinutes);

        var maxAttempts = retryDelays.Length + 1;
        var mailMessage = new SmtpMailMessage(
            item.Recipient,
            rendered.Subject,
            rendered.TextBody,
            rendered.HtmlBody,
            item.CorrelationId,
            item.EmailMessageId);

        for (var attempt = 1; attempt <= maxAttempts; attempt++)
        {
            if (stoppingToken.IsCancellationRequested) return;
            if (item.Deadline <= DateTimeOffset.UtcNow)
            {
                logger.LogWarning(
                    "EMAIL_DROPPED_EXPIRED EventName=EMAIL_DROPPED_EXPIRED CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient} AttemptNumber={AttemptNumber} Reason=TokenExpiredBeforeRetry",
                    item.CorrelationId, item.EmailMessageId, maskedRecipient, attempt);
                return;
            }

            var started = Stopwatch.GetTimestamp();
            logger.LogInformation(
                "EMAIL_SEND_STARTED EventName=EMAIL_SEND_STARTED CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient} AttemptNumber={AttemptNumber} SmtpHost={SmtpHost} SmtpPort={SmtpPort}",
                item.CorrelationId, item.EmailMessageId, maskedRecipient, attempt, settings.Host, settings.Port);

            try
            {
                using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                timeoutCts.CancelAfter(sendAttemptTimeout);
                await transport.SendAsync(settings, mailMessage, timeoutCts.Token);

                var elapsedMs = (long)Stopwatch.GetElapsedTime(started).TotalMilliseconds;
                logger.LogInformation(
                    "EMAIL_PROVIDER_ACCEPTED EventName=EMAIL_PROVIDER_ACCEPTED DeliveryStatus=PROVIDER_ACCEPTED CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient} AttemptNumber={AttemptNumber} DurationMs={DurationMs} SmtpHost={SmtpHost} SmtpPort={SmtpPort}",
                    item.CorrelationId, item.EmailMessageId, maskedRecipient, attempt, elapsedMs, settings.Host, settings.Port);
                return;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning(
                    "EMAIL_SEND_FAILED EventName=EMAIL_SEND_FAILED ErrorCode=HOST_SHUTDOWN ErrorCategory=Cancellation CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient} AttemptNumber={AttemptNumber}",
                    item.CorrelationId, item.EmailMessageId, maskedRecipient, attempt);
                return;
            }
            catch (Exception ex)
            {
                var elapsedMs = (long)Stopwatch.GetElapsedTime(started).TotalMilliseconds;
                var (isTransient, errorCode, errorCategory) = ClassifyFailure(ex);
                var canRetry = isTransient && attempt < maxAttempts;

                if (canRetry)
                {
                    var delay = retryDelays[attempt - 1];
                    if (DateTimeOffset.UtcNow + delay >= item.Deadline)
                    {
                        logger.LogWarning(
                            "EMAIL_DROPPED_EXPIRED EventName=EMAIL_DROPPED_EXPIRED CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient} AttemptNumber={AttemptNumber} Reason=TokenWouldExpireDuringBackoff",
                            item.CorrelationId, item.EmailMessageId, maskedRecipient, attempt);
                        return;
                    }

                    logger.LogWarning(
                        "EMAIL_RETRY_SCHEDULED EventName=EMAIL_RETRY_SCHEDULED ErrorCode={ErrorCode} ErrorCategory={ErrorCategory} CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient} AttemptNumber={AttemptNumber} DurationMs={DurationMs} DelayMs={DelayMs}",
                        errorCode, errorCategory, item.CorrelationId, item.EmailMessageId, maskedRecipient, attempt, elapsedMs, (long)delay.TotalMilliseconds);
                    await Task.Delay(delay, stoppingToken);
                    continue;
                }

                var eventName = attempt >= maxAttempts && isTransient ? "EMAIL_RETRY_EXHAUSTED" : "EMAIL_SEND_FAILED";
                logger.LogError(
                    "{EventName} EventName={EventNameTag} ErrorCode={ErrorCode} ErrorCategory={ErrorCategory} ExceptionType={ExceptionType} CorrelationId={CorrelationId} EmailMessageId={EmailMessageId} Recipient={Recipient} AttemptNumber={AttemptNumber} DurationMs={DurationMs}",
                    eventName, eventName, errorCode, errorCategory, ex.GetType().Name, item.CorrelationId, item.EmailMessageId, maskedRecipient, attempt, elapsedMs);
                return;
            }
        }
    }

    private static (bool IsTransient, string ErrorCode, string ErrorCategory) ClassifyFailure(Exception ex)
    {
        if (ex is OperationCanceledException or TimeoutException)
            return (true, "SMTP_TIMEOUT", "Timeout");

        if (ex is FormatException or ArgumentException)
            return (false, "INVALID_MAIL_FORMAT", "Configuration");

        if (ex is AuthenticationException)
            return (false, "TLS_AUTHENTICATION_FAILED", "TlsSecurity");

        if (ex is SmtpException smtpEx)
        {
            return smtpEx.StatusCode switch
            {
                SmtpStatusCode.ServiceNotAvailable or
                SmtpStatusCode.ServiceClosingTransmissionChannel or
                SmtpStatusCode.MailboxBusy or
                SmtpStatusCode.InsufficientStorage or
                SmtpStatusCode.LocalErrorInProcessing or
                SmtpStatusCode.GeneralFailure => (true, $"SMTP_{(int)smtpEx.StatusCode}_{smtpEx.StatusCode}", "TransientSmtp"),

                SmtpStatusCode.ClientNotPermitted or
                SmtpStatusCode.MustIssueStartTlsFirst => (false, $"SMTP_{(int)smtpEx.StatusCode}_{smtpEx.StatusCode}", "AuthenticationOrTls"),

                _ => (false, $"SMTP_{(int)smtpEx.StatusCode}_{smtpEx.StatusCode}", "PermanentSmtp")
            };
        }

        if (ex.InnerException is not null)
            return ClassifyFailure(ex.InnerException);

        return (false, ex.GetType().Name, "Unexpected");
    }
}
