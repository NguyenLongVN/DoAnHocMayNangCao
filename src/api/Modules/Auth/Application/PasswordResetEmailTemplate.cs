using Shared.Kernel.Email;

namespace Modules.Auth.Application;

internal static class PasswordResetEmailTemplate
{
    public const int DefaultExpiryMinutes = 15;

    public static RenderedEmail Render(
        string resetUrl,
        string websiteUrl,
        string? recipientName = null,
        int expiryMinutes = DefaultExpiryMinutes)
    {
        if (expiryMinutes <= 0)
            throw new ArgumentOutOfRangeException(nameof(expiryMinutes), "Expiry minutes must be positive.");

        var normalizedGreeting = string.IsNullOrWhiteSpace(recipientName)
            ? "Xin chào bạn,"
            : $"Xin chào {EmailTemplateLayout.SanitizeSingleLine(recipientName, nameof(recipientName))},";

        var content = new EmailLayoutContent(
            Subject: "SmartClass – Đặt lại mật khẩu",
            Title: "Đặt lại mật khẩu tài khoản",
            Preheader: $"Liên kết đặt lại mật khẩu SmartClass có hiệu lực trong {expiryMinutes} phút và chỉ sử dụng một lần.",
            Greeting: normalizedGreeting,
            BodyParagraphs:
            [
                "Chúng tôi đã nhận được yêu cầu đặt lại mật khẩu cho tài khoản SmartClass liên kết với địa chỉ email này.",
                "Vui lòng nhấn vào nút bên dưới để tạo mật khẩu mới cho tài khoản của bạn."
            ],
            PrimaryActionText: "Đặt lại mật khẩu",
            PrimaryActionUrl: resetUrl,
            Notices:
            [
                new EmailNoticeBlock(
                    "Thời hạn hiệu lực",
                    $"Liên kết này chỉ có hiệu lực trong {expiryMinutes} phút kể từ thời điểm gửi yêu cầu và chỉ sử dụng được một lần.",
                    EmailNoticeTone.Brand),
                new EmailNoticeBlock(
                    "Nếu bạn không thực hiện yêu cầu này",
                    "Bạn có thể bỏ qua email này. Mật khẩu hiện tại của bạn vẫn giữ nguyên và không có thay đổi nào được áp dụng.",
                    EmailNoticeTone.Neutral)
            ],
            FallbackLinkIntro: "Nếu nút \"Đặt lại mật khẩu\" không hoạt động, vui lòng sao chép và dán đường dẫn dưới đây vào trình duyệt:",
            FallbackLinkUrl: resetUrl,
            WebsiteUrl: websiteUrl,
            BrandName: "SmartClass",
            BrandTagline: "Nền tảng lớp học trực tuyến & lộ trình ôn tập",
            FooterNote: "Email này được gửi tự động từ hệ thống SmartClass theo yêu cầu khôi phục mật khẩu. Vui lòng không trả lời trực tiếp email này.");

        return EmailTemplateLayout.Render(content);
    }
}
