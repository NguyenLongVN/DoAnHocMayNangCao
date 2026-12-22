using System.Net;
using System.Net.Mail;
using System.Threading.Channels;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Modules.Auth.Application;

internal interface IEmailSender
{
    // Only returns a link in Development without SMTP.
    string? SendResetLink(string recipient, string token);
}

internal sealed class ResetEmailSender(IConfiguration config, IHostEnvironment env,
    ILogger<ResetEmailSender> logger) : BackgroundService, IEmailSender
{
    // SMTP latency and delivery failures must not disclose account existence to the caller.
    private readonly Channel<(string Recipient, string Link, DateTimeOffset Deadline)> queue =
        Channel.CreateBounded<(string, string, DateTimeOffset)>(256);

    public string? SendResetLink(string recipient, string token)
    {
        var smtp = config.GetSection("Smtp");
        var configured = new[] { "Host", "Port", "Username", "Password", "FromEmail" }
            .All(key => !string.IsNullOrWhiteSpace(smtp[key]));
        var origin = config["FrontendBaseUrl"];
        if (env.IsDevelopment() && string.IsNullOrWhiteSpace(origin)) origin = "http://localhost:5173";
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri) ||
            (uri.Scheme != "https" && !(env.IsDevelopment() && uri.Scheme == "http")))
        {
            logger.LogError("Invalid FrontendBaseUrl for password recovery.");
            return null;
        }

        var link = $"{uri.GetLeftPart(UriPartial.Path).TrimEnd('/')}/reset-password?token={token}";
        if (!configured && env.IsDevelopment())
        {
            logger.LogInformation("Development password reset: {ResetLink}", link);
            return link;
        }
        if (!configured || !queue.Writer.TryWrite((recipient, link, DateTimeOffset.UtcNow.AddMinutes(15))))
            logger.LogError("Reset mail unavailable: check SMTP configuration and queue capacity.");
        return null;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (var item in queue.Reader.ReadAllAsync(stoppingToken))
        {
            if (item.Deadline <= DateTimeOffset.UtcNow) continue;
            try
            {
                var smtp = config.GetSection("Smtp");
                using var client = new SmtpClient(smtp["Host"], smtp.GetValue<int>("Port"))
                {
                    EnableSsl = true,
                    Credentials = new NetworkCredential(smtp["Username"], smtp["Password"])
                };
                using var message = new MailMessage(smtp["FromEmail"]!, item.Recipient,
                    "SmartClass – Đặt lại mật khẩu",
                    $"Để đặt lại mật khẩu SmartClass, hãy mở liên kết sau trong vòng 15 phút:\n{item.Link}\n\nLiên kết chỉ dùng một lần. Nếu bạn không yêu cầu, hãy bỏ qua email này.");
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                timeout.CancelAfter(TimeSpan.FromSeconds(30));
                await client.SendMailAsync(message, timeout.Token);
            }
            catch (Exception ex)
            {
                logger.LogError("Reset mail delivery failed ({ErrorType}).", ex.GetType().Name);
            }
        }
    }
}
