using System.Text;
using System.Text.Encodings.Web;
using System.Text.Unicode;

namespace Shared.Kernel.Email;

public enum EmailNoticeTone
{
    Neutral,
    Brand,
    Warning
}

public sealed record EmailNoticeBlock(
    string Label,
    string Message,
    EmailNoticeTone Tone = EmailNoticeTone.Neutral);

public sealed record RenderedEmail(
    string Subject,
    string HtmlBody,
    string TextBody);

public sealed record EmailLayoutContent(
    string Subject,
    string Title,
    string Preheader,
    string? Greeting,
    IReadOnlyList<string> BodyParagraphs,
    string? PrimaryActionText = null,
    string? PrimaryActionUrl = null,
    IReadOnlyList<EmailNoticeBlock>? Notices = null,
    string? FallbackLinkIntro = null,
    string? FallbackLinkUrl = null,
    string WebsiteUrl = "https://smartclasshub.id.vn",
    string BrandName = "SmartClass",
    string BrandTagline = "Nền tảng lớp học trực tuyến & lộ trình ôn tập",
    string? FooterNote = null,
    int? Year = null);

/// <summary>
/// Renders responsive, email-client-safe HTML (table layout + inline CSS) and Plain Text
/// representations from structured content while strictly encoding dynamic fields.
/// </summary>
public static class EmailTemplateLayout
{
    private const string FontStack =
        "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

    public static RenderedEmail Render(EmailLayoutContent content)
    {
        ArgumentNullException.ThrowIfNull(content);

        var subject = SanitizeSingleLine(content.Subject, nameof(content.Subject));
        var title = SanitizeRequiredText(content.Title, nameof(content.Title));
        var brandName = SanitizeRequiredText(content.BrandName, nameof(content.BrandName));
        var brandTagline = SanitizeRequiredText(content.BrandTagline, nameof(content.BrandTagline));
        var websiteUri = ValidateHttpUrl(content.WebsiteUrl, nameof(content.WebsiteUrl));
        var websiteHref = websiteUri.GetLeftPart(UriPartial.Path).TrimEnd('/');
        var websiteDisplay = websiteUri.Authority;
        var year = content.Year ?? DateTimeOffset.UtcNow.Year;

        Uri? actionUri = null;
        string? actionText = null;
        if (!string.IsNullOrWhiteSpace(content.PrimaryActionUrl) || !string.IsNullOrWhiteSpace(content.PrimaryActionText))
        {
            actionText = SanitizeRequiredText(content.PrimaryActionText, nameof(content.PrimaryActionText));
            actionUri = ValidateHttpUrl(content.PrimaryActionUrl, nameof(content.PrimaryActionUrl));
        }

        Uri? fallbackUri = null;
        if (!string.IsNullOrWhiteSpace(content.FallbackLinkUrl))
        {
            fallbackUri = ValidateHttpUrl(content.FallbackLinkUrl, nameof(content.FallbackLinkUrl));
        }

        var html = BuildHtml(
            brandName,
            brandTagline,
            content.Preheader?.Trim() ?? string.Empty,
            title,
            content.Greeting?.Trim(),
            content.BodyParagraphs ?? [],
            actionText,
            actionUri?.AbsoluteUri,
            content.Notices ?? [],
            content.FallbackLinkIntro?.Trim(),
            fallbackUri?.AbsoluteUri,
            websiteHref,
            websiteDisplay,
            content.FooterNote?.Trim(),
            year);

        var text = BuildPlainText(
            brandName,
            brandTagline,
            title,
            content.Greeting?.Trim(),
            content.BodyParagraphs ?? [],
            actionText,
            actionUri?.AbsoluteUri,
            content.Notices ?? [],
            content.FallbackLinkIntro?.Trim(),
            fallbackUri?.AbsoluteUri,
            websiteHref,
            content.FooterNote?.Trim(),
            year);

        return new RenderedEmail(subject, html, text);
    }

    public static string SanitizeSingleLine(string? value, string paramName)
    {
        if (string.IsNullOrWhiteSpace(value))
            throw new ArgumentException("Value cannot be empty.", paramName);

        var cleaned = value.Replace("\r", " ").Replace("\n", " ").Trim();
        if (cleaned.Length == 0)
            throw new ArgumentException("Value cannot be empty.", paramName);

        return cleaned;
    }

    private static string SanitizeRequiredText(string? value, string paramName)
    {
        if (string.IsNullOrWhiteSpace(value))
            throw new ArgumentException("Value cannot be empty.", paramName);

        return value.Trim();
    }

    public static Uri ValidateHttpUrl(string? url, string paramName)
    {
        if (string.IsNullOrWhiteSpace(url) ||
            !Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
        {
            throw new ArgumentException("URL must be an absolute HTTP or HTTPS URI.", paramName);
        }

        return uri;
    }

    private static readonly HtmlEncoder SafeHtmlEncoder = HtmlEncoder.Create(UnicodeRanges.All);

    private static string Encode(string? value) => SafeHtmlEncoder.Encode(value ?? string.Empty);

    private static string BuildMonogram(string brandName)
    {
        var words = brandName
            .Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (words.Length >= 2)
            return string.Concat(char.ToUpperInvariant(words[0][0]), char.ToUpperInvariant(words[1][0]));

        // Extract CamelCase initials (e.g., "SmartClass" -> "SC").
        var capitals = brandName.Where(char.IsUpper).Take(2).ToArray();
        if (capitals.Length == 2)
            return new string(capitals);

        if (brandName.Length >= 2)
            return brandName[..2].ToUpperInvariant();
        return brandName.ToUpperInvariant();
    }

    private static string BuildHtml(
        string brandName,
        string brandTagline,
        string preheader,
        string title,
        string? greeting,
        IReadOnlyList<string> paragraphs,
        string? actionText,
        string? actionUrl,
        IReadOnlyList<EmailNoticeBlock> notices,
        string? fallbackIntro,
        string? fallbackUrl,
        string websiteHref,
        string websiteDisplay,
        string? footerNote,
        int year)
    {
        var monogram = Encode(BuildMonogram(brandName));
        var encodedBrand = Encode(brandName);
        var encodedTagline = Encode(brandTagline);
        var encodedPreheader = Encode(preheader);
        var encodedTitle = Encode(title);
        var encodedWebsiteHref = Encode(websiteHref);
        var encodedWebsiteDisplay = Encode(websiteDisplay);

        var sb = new StringBuilder(4096);
        sb.Append("""
<!DOCTYPE html>
<html lang="vi" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="x-apple-disable-message-reformatting" />
  <meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
""");
        sb.Append($"  <title>{encodedTitle} - {encodedBrand}</title>\n");
        sb.Append("""
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
  <style type="text/css">
    body, table, td, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
    a[x-apple-data-detectors] { color: inherit !important; text-decoration: none !important; }
    @media only screen and (max-width: 620px) {
      .email-outer-pad { padding: 20px 12px !important; }
      .email-card-pad { padding: 24px 20px !important; }
      .email-header-pad { padding: 20px 20px 18px 20px !important; }
      .email-footer-pad { padding: 18px 20px 22px 20px !important; }
      .email-h1 { font-size: 20px !important; line-height: 28px !important; }
      .email-cta { display: block !important; width: 100% !important; text-align: center !important; box-sizing: border-box !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#F8F9FC;color:#0F172A;font-family:
""");
        sb.Append(FontStack);
        sb.Append(";-webkit-font-smoothing:antialiased;\">\n");

        if (!string.IsNullOrEmpty(encodedPreheader))
        {
            sb.Append($"  <div style=\"display:none;font-size:1px;line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;mso-hide:all;\">{encodedPreheader}&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;</div>\n");
        }

        sb.Append($"""
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#F8F9FC" style="width:100%;background-color:#F8F9FC;">
    <tr>
      <td align="center" class="email-outer-pad" style="padding:36px 16px;">
        <!--[if mso]>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center">
          <tr>
            <td>
        <![endif]-->
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;width:100%;margin:0 auto;">
          <!-- Brand Header Card -->
          <tr>
            <td style="background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;overflow:hidden;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                <!-- Top Brand Accent Line -->
                <tr>
                  <td bgcolor="#4F46E5" style="height:4px;line-height:4px;font-size:4px;background-color:#4F46E5;">&nbsp;</td>
                </tr>
                <!-- Header -->
                <tr>
                  <td class="email-header-pad" style="padding:24px 32px 20px 32px;border-bottom:1px solid #E2E8F0;background-color:#FFFFFF;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                      <tr>
                        <td valign="middle" width="44" style="width:44px;padding-right:12px;">
                          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="40" height="40" style="width:40px;height:40px;border-radius:10px;background-color:#4F46E5;">
                            <tr>
                              <td align="center" valign="middle" style="font-family:{FontStack};font-size:15px;font-weight:700;color:#FFFFFF;letter-spacing:0.5px;">
                                {monogram}
                              </td>
                            </tr>
                          </table>
                        </td>
                        <td valign="middle">
                          <div style="font-family:{FontStack};font-size:18px;font-weight:700;line-height:22px;color:#0F172A;letter-spacing:-0.01em;">
                            {encodedBrand}
                          </div>
                          <div style="font-family:{FontStack};font-size:12px;font-weight:400;line-height:18px;color:#64748B;margin-top:2px;">
                            {encodedTagline}
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <!-- Main Content -->
                <tr>
                  <td class="email-card-pad" style="padding:32px;background-color:#FFFFFF;">
                    <h1 class="email-h1" style="margin:0 0 16px 0;font-family:{FontStack};font-size:22px;font-weight:700;line-height:30px;color:#0F172A;letter-spacing:-0.02em;">
                      {encodedTitle}
                    </h1>
""");

        if (!string.IsNullOrWhiteSpace(greeting))
        {
            sb.Append($"""
                    <p style="margin:0 0 14px 0;font-family:{FontStack};font-size:15px;font-weight:600;line-height:24px;color:#0F172A;">
                      {Encode(greeting)}
                    </p>
""");
        }

        foreach (var paragraph in paragraphs)
        {
            if (string.IsNullOrWhiteSpace(paragraph)) continue;
            sb.Append($"""
                    <p style="margin:0 0 16px 0;font-family:{FontStack};font-size:15px;font-weight:400;line-height:24px;color:#334155;">
                      {Encode(paragraph.Trim())}
                    </p>
""");
        }

        if (!string.IsNullOrWhiteSpace(actionText) && !string.IsNullOrWhiteSpace(actionUrl))
        {
            var encodedActionText = Encode(actionText);
            var encodedActionUrl = Encode(actionUrl);
            sb.Append($"""
                    <!-- Primary CTA Button -->
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:24px 0;">
                      <tr>
                        <td align="left">
                          <!--[if mso]>
                          <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="{encodedActionUrl}" style="height:46px;v-text-anchor:middle;width:220px;" arcsize="22%" strokecolor="#4338CA" fillcolor="#4F46E5">
                            <w:anchorlock/>
                            <center style="color:#FFFFFF;font-family:{FontStack};font-size:15px;font-weight:bold;">{encodedActionText}</center>
                          </v:roundrect>
                          <![endif]-->
                          <!--[if !mso]><!-->
                          <a href="{encodedActionUrl}" target="_blank" rel="noopener noreferrer" class="email-cta" style="display:inline-block;background-color:#4F46E5;border:1px solid #4338CA;border-radius:10px;color:#FFFFFF;font-family:{FontStack};font-size:15px;font-weight:600;line-height:20px;padding:13px 28px;text-decoration:none;text-align:center;">
                            {encodedActionText}
                          </a>
                          <!--<![endif]-->
                        </td>
                      </tr>
                    </table>
""");
        }

        foreach (var notice in notices)
        {
            if (string.IsNullOrWhiteSpace(notice.Label) && string.IsNullOrWhiteSpace(notice.Message)) continue;
            var (bg, border, accent, labelColor, textColor) = notice.Tone switch
            {
                EmailNoticeTone.Brand => ("#EEF2FF", "#C7D2FE", "#4F46E5", "#3730A3", "#1E293B"),
                EmailNoticeTone.Warning => ("#FFFBEB", "#FDE68A", "#D97706", "#92400E", "#334155"),
                _ => ("#F8FAFC", "#E2E8F0", "#64748B", "#0F172A", "#475569")
            };

            sb.Append($"""
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 14px 0;background-color:{bg};border:1px solid {border};border-left:4px solid {accent};border-radius:8px;">
                      <tr>
                        <td style="padding:14px 16px;">
                          <div style="font-family:{FontStack};font-size:13px;font-weight:700;line-height:20px;color:{labelColor};margin-bottom:4px;">
                            {Encode(notice.Label.Trim())}
                          </div>
                          <div style="font-family:{FontStack};font-size:14px;font-weight:400;line-height:21px;color:{textColor};">
                            {Encode(notice.Message.Trim())}
                          </div>
                        </td>
                      </tr>
                    </table>
""");
        }

        if (!string.IsNullOrWhiteSpace(fallbackUrl))
        {
            var intro = string.IsNullOrWhiteSpace(fallbackIntro)
                ? "Nếu nút phía trên không hoạt động, hãy sao chép và dán liên kết sau vào trình duyệt:"
                : fallbackIntro;
            var encodedFallbackUrl = Encode(fallbackUrl);

            sb.Append($"""
                    <!-- Fallback Link -->
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-top:20px;padding-top:18px;border-top:1px solid #E2E8F0;">
                      <tr>
                        <td>
                          <p style="margin:0 0 8px 0;font-family:{FontStack};font-size:13px;font-weight:400;line-height:20px;color:#64748B;">
                            {Encode(intro)}
                          </p>
                          <div style="padding:10px 12px;background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:12px;line-height:18px;word-break:break-all;overflow-wrap:anywhere;">
                            <a href="{encodedFallbackUrl}" target="_blank" rel="noopener noreferrer" style="color:#4F46E5;text-decoration:underline;word-break:break-all;">{encodedFallbackUrl}</a>
                          </div>
                        </td>
                      </tr>
                    </table>
""");
        }

        var footerText = string.IsNullOrWhiteSpace(footerNote)
            ? $"Đây là email tự động từ hệ thống {brandName}. Vui lòng không trả lời trực tiếp email này."
            : footerNote;

        sb.Append($"""
                  </td>
                </tr>
                <!-- Footer -->
                <tr>
                  <td class="email-footer-pad" style="padding:20px 32px 24px 32px;background-color:#F8FAFC;border-top:1px solid #E2E8F0;">
                    <p style="margin:0 0 8px 0;font-family:{FontStack};font-size:12px;font-weight:400;line-height:19px;color:#64748B;">
                      {Encode(footerText)}
                    </p>
                    <p style="margin:0;font-family:{FontStack};font-size:12px;font-weight:500;line-height:18px;color:#475569;">
                      &copy; {year} {encodedBrand} &middot;
                      <a href="{encodedWebsiteHref}" target="_blank" rel="noopener noreferrer" style="color:#4F46E5;text-decoration:none;font-weight:600;">{encodedWebsiteDisplay}</a>
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
        <!--[if mso]>
            </td>
          </tr>
        </table>
        <![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>
""");

        return sb.ToString();
    }

    private static string BuildPlainText(
        string brandName,
        string brandTagline,
        string title,
        string? greeting,
        IReadOnlyList<string> paragraphs,
        string? actionText,
        string? actionUrl,
        IReadOnlyList<EmailNoticeBlock> notices,
        string? fallbackIntro,
        string? fallbackUrl,
        string websiteHref,
        string? footerNote,
        int year)
    {
        var sb = new StringBuilder(1024);
        sb.AppendLine($"{brandName} — {brandTagline}");
        sb.AppendLine(new string('=', Math.Min(48, brandName.Length + brandTagline.Length + 3)));
        sb.AppendLine();
        sb.AppendLine(title);
        sb.AppendLine();

        if (!string.IsNullOrWhiteSpace(greeting))
        {
            sb.AppendLine(greeting);
            sb.AppendLine();
        }

        foreach (var paragraph in paragraphs)
        {
            if (string.IsNullOrWhiteSpace(paragraph)) continue;
            sb.AppendLine(paragraph.Trim());
            sb.AppendLine();
        }

        if (!string.IsNullOrWhiteSpace(actionText) && !string.IsNullOrWhiteSpace(actionUrl))
        {
            sb.AppendLine($"{actionText}:");
            sb.AppendLine(actionUrl);
            sb.AppendLine();
        }

        foreach (var notice in notices)
        {
            if (string.IsNullOrWhiteSpace(notice.Label) && string.IsNullOrWhiteSpace(notice.Message)) continue;
            sb.AppendLine($"* {notice.Label.Trim()}: {notice.Message.Trim()}");
        }

        if (notices.Count > 0)
        {
            sb.AppendLine();
        }

        if (!string.IsNullOrWhiteSpace(fallbackUrl) && !string.Equals(fallbackUrl, actionUrl, StringComparison.Ordinal))
        {
            var intro = string.IsNullOrWhiteSpace(fallbackIntro)
                ? "Nếu liên kết trên không mở được, hãy sao chép đường dẫn sau vào trình duyệt:"
                : fallbackIntro;
            sb.AppendLine(intro);
            sb.AppendLine(fallbackUrl);
            sb.AppendLine();
        }

        sb.AppendLine("---");
        sb.AppendLine(string.IsNullOrWhiteSpace(footerNote)
            ? $"Đây là email tự động từ hệ thống {brandName}. Vui lòng không trả lời trực tiếp email này."
            : footerNote);
        sb.AppendLine($"{brandName} ({year}) · {websiteHref}");

        return sb.ToString();
    }
}
