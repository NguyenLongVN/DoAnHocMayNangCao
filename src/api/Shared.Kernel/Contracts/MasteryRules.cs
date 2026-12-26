namespace Shared.Kernel.Contracts;

public static class MasteryRules
{
    public const decimal MinimumConfidence = 0.30m;
    public const decimal Gap = 0.50m;
    public const decimal Strong = 0.80m;

    public static readonly object Thresholds = new { confidence = MinimumConfidence, gap = Gap, strong = Strong };

    public static string Classify(decimal mastery, decimal confidence) =>
        confidence < MinimumConfidence ? "INSUFFICIENT_DATA" :
        mastery < Gap ? "GAP" : mastery < Strong ? "SHAKY" : "STRONG";
}
