using System.IdentityModel.Tokens.Jwt;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Results;

namespace Modules.Auth.Application;

public sealed record GoogleVerifiedUser(
    string GoogleSub,
    string Email,
    string FullName,
    string? AvatarUrl);

public interface IGoogleOAuthVerifier
{
    Task<GoogleVerifiedUser> ExchangeAndVerifyAsync(
        string code,
        string codeVerifier,
        string expectedCodeChallenge,
        string expectedNonce,
        string redirectUri,
        CancellationToken ct = default);
}

internal sealed class GoogleOAuthVerifier(
    IHttpClientFactory httpClientFactory,
    IConfiguration configuration) : IGoogleOAuthVerifier
{
    public async Task<GoogleVerifiedUser> ExchangeAndVerifyAsync(
        string code,
        string codeVerifier,
        string expectedCodeChallenge,
        string expectedNonce,
        string redirectUri,
        CancellationToken ct = default)
    {
        // Verify PKCE S256 challenge locally before exchanging code
        var hash = SHA256.HashData(Encoding.ASCII.GetBytes(codeVerifier));
        var computedChallenge = Base64UrlEncoder.Encode(hash);
        if (!CryptographicOperations.FixedTimeEquals(
                Encoding.ASCII.GetBytes(computedChallenge),
                Encoding.ASCII.GetBytes(expectedCodeChallenge)))
        {
            throw new UnauthorizedAppException("PKCE code_verifier mismatch.", ErrorCode.InvalidOAuthState);
        }

        var clientId = configuration["Auth:Google:ClientId"];
        var clientSecret = configuration["Auth:Google:ClientSecret"];
        if (string.IsNullOrWhiteSpace(clientId))
            throw new InvalidOperationException("Auth:Google:ClientId is not configured.");

        var client = httpClientFactory.CreateClient("GoogleOAuth");
        var form = new Dictionary<string, string>
        {
            ["code"] = code,
            ["client_id"] = clientId,
            ["redirect_uri"] = redirectUri,
            ["grant_type"] = "authorization_code",
            ["code_verifier"] = codeVerifier
        };
        if (!string.IsNullOrWhiteSpace(clientSecret))
            form["client_secret"] = clientSecret;

        var tokenRes = await client.PostAsync("https://oauth2.googleapis.com/token", new FormUrlEncodedContent(form), ct);
        if (!tokenRes.IsSuccessStatusCode)
            throw new UnauthorizedAppException("Google token exchange failed.");

        var tokenPayload = await tokenRes.Content.ReadFromJsonAsync<GoogleTokenResponse>(cancellationToken: ct);
        if (string.IsNullOrWhiteSpace(tokenPayload?.IdToken))
            throw new UnauthorizedAppException("Google did not return an id_token.");

        var jwksJson = await client.GetStringAsync("https://www.googleapis.com/oauth2/v3/certs", ct);
        var jwks = new JsonWebKeySet(jwksJson);

        var handler = new JwtSecurityTokenHandler();
        var validationParams = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidIssuers = ["https://accounts.google.com", "accounts.google.com"],
            ValidateAudience = true,
            ValidAudience = clientId,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            IssuerSigningKeys = jwks.GetSigningKeys()
        };

        var principal = handler.ValidateToken(tokenPayload.IdToken, validationParams, out var validatedToken);
        var jwt = (JwtSecurityToken)validatedToken;

        var nonce = jwt.Claims.FirstOrDefault(c => c.Type == "nonce")?.Value;
        if (!string.Equals(nonce, expectedNonce, StringComparison.Ordinal))
            throw new UnauthorizedAppException("Google ID token nonce mismatch.", ErrorCode.InvalidOAuthState);

        var emailVerified = jwt.Claims.FirstOrDefault(c => c.Type == "email_verified")?.Value;
        if (!string.Equals(emailVerified, "true", StringComparison.OrdinalIgnoreCase))
            throw new ForbiddenException("Google account email must be verified.");

        var sub = principal.FindFirstValue(ClaimTypes.NameIdentifier)
                  ?? jwt.Claims.FirstOrDefault(c => c.Type == "sub")?.Value
                  ?? throw new UnauthorizedAppException("Missing Google sub claim.");

        var email = principal.FindFirstValue(ClaimTypes.Email)
                    ?? jwt.Claims.FirstOrDefault(c => c.Type == "email")?.Value
                    ?? throw new UnauthorizedAppException("Missing email claim.");

        if (!email.EndsWith("@gmail.com", StringComparison.OrdinalIgnoreCase) &&
            !email.EndsWith("@googlemail.com", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Only @gmail.com or @googlemail.com accounts are allowed.");
        }

        var name = jwt.Claims.FirstOrDefault(c => c.Type == "name")?.Value ?? email.Split('@')[0];
        var picture = jwt.Claims.FirstOrDefault(c => c.Type == "picture")?.Value;

        return new GoogleVerifiedUser(sub, email.ToLowerInvariant(), name, picture);
    }

    private sealed record GoogleTokenResponse(
        [property: JsonPropertyName("id_token")] string? IdToken,
        [property: JsonPropertyName("access_token")] string? AccessToken);
}
