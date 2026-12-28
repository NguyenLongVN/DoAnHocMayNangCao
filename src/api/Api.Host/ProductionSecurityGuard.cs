namespace Api.Host;

public static class ProductionSecurityGuard
{
    public const string DevPlaceholderSigningKey = "CHANGE_ME_DEV_ONLY_SUPER_SECRET_KEY_AT_LEAST_32_CHARS";
    public const string DevPlaceholderInternalToken = "dev_internal_ai_key";

    public static void ValidateOrThrow(IConfiguration configuration, IHostEnvironment environment)
    {
        if (!environment.IsProduction())
            return;

        if (configuration.GetValue<bool>("Auth:EnableDevAuth"))
            throw new InvalidOperationException("SECURITY: Auth:EnableDevAuth must be false in Production.");

        var signingKey = configuration["Auth:Jwt:SigningKey"];
        if (string.IsNullOrWhiteSpace(signingKey) ||
            signingKey.Length < 32 ||
            string.Equals(signingKey, DevPlaceholderSigningKey, StringComparison.Ordinal))
        {
            throw new InvalidOperationException("SECURITY: Auth:Jwt:SigningKey must be a strong (>=32 chars) non-placeholder secret in Production.");
        }

        var internalToken = configuration["AiService:InternalToken"];
        if (string.IsNullOrWhiteSpace(internalToken) ||
            string.Equals(internalToken, DevPlaceholderInternalToken, StringComparison.Ordinal))
        {
            throw new InvalidOperationException("SECURITY: AiService:InternalToken must be a non-placeholder secret in Production.");
        }

        var storageProvider = (configuration["Storage:Provider"] ?? "Local").Trim();
        if (string.Equals(storageProvider, "R2", StringComparison.OrdinalIgnoreCase))
        {
            var opts = Modules.Classroom.Infrastructure.R2ObjectStorageService.ParseAndValidateOptions(configuration);
            if (!Uri.TryCreate(opts.Endpoint, UriKind.Absolute, out var r2Uri) || r2Uri.Scheme != Uri.UriSchemeHttps)
                throw new InvalidOperationException("SECURITY: Storage:R2:Endpoint must use HTTPS in Production.");
        }
        else if (!string.Equals(storageProvider, "Local", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException($"CONFIGURATION: Unsupported Storage:Provider '{storageProvider}'. Expected Local or R2.");
        }
    }
}
