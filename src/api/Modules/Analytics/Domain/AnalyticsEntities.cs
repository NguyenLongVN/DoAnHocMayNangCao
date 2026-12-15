namespace Modules.Analytics.Domain;

public sealed class ClassTopicStat
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ClassId { get; set; }
    public Guid TopicId { get; set; }
    public int StudentCount { get; set; }
    public decimal AvgMastery { get; set; }
    public decimal MedianMastery { get; set; }
    public int WeakStudentCount { get; set; }
    public DateTimeOffset ComputedAt { get; set; } = DateTimeOffset.UtcNow;
}
