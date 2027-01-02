using System.Text.RegularExpressions;
using Serilog.Core;
using Serilog.Events;

namespace Shared.Kernel.Logging;

/// <summary>
/// Redacts sensitive exam answers, keys, and auth headers/cookies across all Serilog events
/// (structured properties, nested objects, dictionaries, and JSON strings).
/// </summary>
public sealed partial class SensitiveDataRedactor : ILogEventEnricher, IDestructuringPolicy
{
    private const string RedactedValue = "[REDACTED]";

    private static readonly HashSet<string> SensitiveKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "correct_option_ids",
        "correctoptionids",
        "accepted_answers",
        "acceptedanswers",
        "selected_option_ids",
        "selectedoptionids",
        "text_answer",
        "textanswer",
        "authorization",
        "cookie",
        "set-cookie",
        "password",
        "signingkey",
        "internaltoken",
        "accesskeyid",
        "secretaccesskey",
        "r2_access_key_id",
        "r2_secret_access_key",
        "gemini_api_key",
        "uploadurl",
        "downloadurl",
        "x-amz-signature",
        "x-amz-credential",
        "sig",
        "resetlink",
        "reset_link",
        "devresetlink",
        "dev_reset_link",
        "resettoken",
        "reset_token",
        "registrationtoken",
        "registration_token",
        "smtppassword",
        "smtp_password",
        "htmlbody",
        "html_body",
        "textbody",
        "text_body"
    };

    [GeneratedRegex(
        "\"(?<key>correct_option_ids|correctOptionIds|accepted_answers|acceptedAnswers|selected_option_ids|selectedOptionIds|text_answer|textAnswer|authorization|cookie|password|signingKey|internalToken|accessKeyId|secretAccessKey|uploadUrl|downloadUrl|resetLink|devResetLink|resetToken|registrationToken|smtpPassword|htmlBody|textBody)\"\\s*:\\s*(?<val>\"(?:\\\\.|[^\"\\\\])*\"|\\[[^\\]]*\\]|null|\\d+|true|false)",
        RegexOptions.IgnoreCase | RegexOptions.Compiled)]
    private static partial Regex SensitiveJsonFieldRegex();

    [GeneratedRegex(
        "(?<prefix>[?&]token=)[^&\\s\"']+",
        RegexOptions.IgnoreCase | RegexOptions.Compiled)]
    private static partial Regex SensitiveQueryTokenRegex();

    public void Enrich(LogEvent logEvent, ILogEventPropertyFactory propertyFactory)
    {
        foreach (var key in logEvent.Properties.Keys.ToList())
        {
            var original = logEvent.Properties[key];
            if (IsSensitiveKey(key))
            {
                logEvent.AddOrUpdateProperty(new LogEventProperty(key, new ScalarValue(RedactedValue)));
                continue;
            }

            var sanitized = SanitizePropertyValue(original);
            if (!ReferenceEquals(sanitized, original))
            {
                logEvent.AddOrUpdateProperty(new LogEventProperty(key, sanitized));
            }
        }
    }

    public bool TryDestructure(object value, ILogEventPropertyValueFactory propertyValueFactory, out LogEventPropertyValue result)
    {
        var type = value.GetType();
        if (type.IsPrimitive || value is string or Guid or DateTime or DateTimeOffset)
        {
            result = null!;
            return false;
        }

        var props = type.GetProperties();
        if (props.Length == 0)
        {
            result = null!;
            return false;
        }

        var hasSensitiveProp = props.Any(p => IsSensitiveKey(p.Name));
        if (!hasSensitiveProp)
        {
            result = null!;
            return false;
        }

        var list = new List<LogEventProperty>(props.Length);
        foreach (var prop in props)
        {
            if (IsSensitiveKey(prop.Name))
            {
                list.Add(new LogEventProperty(prop.Name, new ScalarValue(RedactedValue)));
            }
            else
            {
                var propVal = prop.GetValue(value);
                list.Add(new LogEventProperty(prop.Name, propertyValueFactory.CreatePropertyValue(propVal, destructureObjects: true)));
            }
        }

        result = new StructureValue(list, type.Name);
        return true;
    }

    private static LogEventPropertyValue SanitizePropertyValue(LogEventPropertyValue value)
    {
        return value switch
        {
            ScalarValue { Value: string str } when SensitiveJsonFieldRegex().IsMatch(str) || SensitiveQueryTokenRegex().IsMatch(str)
                => new ScalarValue(SanitizeString(str)),

            StructureValue sv => new StructureValue(
                sv.Properties.Select(p => IsSensitiveKey(p.Name)
                    ? new LogEventProperty(p.Name, new ScalarValue(RedactedValue))
                    : new LogEventProperty(p.Name, SanitizePropertyValue(p.Value))),
                sv.TypeTag),

            SequenceValue seq => new SequenceValue(seq.Elements.Select(SanitizePropertyValue)),

            DictionaryValue dict => new DictionaryValue(
                dict.Elements.Select(kvp =>
                {
                    var dictKey = kvp.Key.Value?.ToString() ?? string.Empty;
                    return IsSensitiveKey(dictKey)
                        ? new KeyValuePair<ScalarValue, LogEventPropertyValue>(kvp.Key, new ScalarValue(RedactedValue))
                        : new KeyValuePair<ScalarValue, LogEventPropertyValue>(kvp.Key, SanitizePropertyValue(kvp.Value));
                })),

            _ => value
        };
    }

    private static bool IsSensitiveKey(string key) => SensitiveKeys.Contains(key);

    private static string SanitizeString(string input)
    {
        var redactedJson = SensitiveJsonFieldRegex().Replace(input, "\"${key}\":\"[REDACTED]\"");
        return SensitiveQueryTokenRegex().Replace(redactedJson, "${prefix}[REDACTED]");
    }
}
