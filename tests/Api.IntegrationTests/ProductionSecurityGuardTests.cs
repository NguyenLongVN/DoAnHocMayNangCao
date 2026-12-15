using Api.Host;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;

namespace Api.IntegrationTests;

public sealed class ProductionSecurityGuardTests
{
    private sealed class FakeHostEnvironment(string envName) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = envName;
        public string ApplicationName { get; set; } = "Api.Host";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    [Fact]
    public void Development_allows_dev_defaults()
    {
        var cfg = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Auth:EnableDevAuth"] = "true",
                ["Auth:Jwt:SigningKey"] = ProductionSecurityGuard.DevPlaceholderSigningKey,
                ["AiService:InternalToken"] = ProductionSecurityGuard.DevPlaceholderInternalToken,
            })
            .Build();

        ProductionSecurityGuard.ValidateOrThrow(cfg, new FakeHostEnvironment(Environments.Development));
    }

    [Fact]
    public void Production_rejects_enable_dev_auth_true()
    {
        var cfg = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Auth:EnableDevAuth"] = "true",
                ["Auth:Jwt:SigningKey"] = "a-very-strong-production-secret-key-with-more-than-32-chars",
                ["AiService:InternalToken"] = "prod-internal-token-xyz",
            })
            .Build();

        Assert.Throws<InvalidOperationException>(() =>
            ProductionSecurityGuard.ValidateOrThrow(cfg, new FakeHostEnvironment(Environments.Production)));
    }

    [Fact]
    public void Production_rejects_placeholder_signing_key()
    {
        var cfg = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Auth:EnableDevAuth"] = "false",
                ["Auth:Jwt:SigningKey"] = ProductionSecurityGuard.DevPlaceholderSigningKey,
                ["AiService:InternalToken"] = "prod-internal-token-xyz",
            })
            .Build();

        Assert.Throws<InvalidOperationException>(() =>
            ProductionSecurityGuard.ValidateOrThrow(cfg, new FakeHostEnvironment(Environments.Production)));
    }

    [Fact]
    public void Production_rejects_placeholder_internal_token()
    {
        var cfg = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Auth:EnableDevAuth"] = "false",
                ["Auth:Jwt:SigningKey"] = "a-very-strong-production-secret-key-with-more-than-32-chars",
                ["AiService:InternalToken"] = ProductionSecurityGuard.DevPlaceholderInternalToken,
            })
            .Build();

        Assert.Throws<InvalidOperationException>(() =>
            ProductionSecurityGuard.ValidateOrThrow(cfg, new FakeHostEnvironment(Environments.Production)));
    }

    [Fact]
    public void Production_accepts_valid_non_placeholder_secrets()
    {
        var cfg = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Auth:EnableDevAuth"] = "false",
                ["Auth:Jwt:SigningKey"] = "a-very-strong-production-secret-key-with-more-than-32-chars",
                ["AiService:InternalToken"] = "prod-internal-token-xyz",
            })
            .Build();

        ProductionSecurityGuard.ValidateOrThrow(cfg, new FakeHostEnvironment(Environments.Production));
    }
}
