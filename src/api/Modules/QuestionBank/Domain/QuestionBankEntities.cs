using Shared.Kernel.Domain;

namespace Modules.QuestionBank.Domain;

public sealed class Topic : BaseEntity
{
    public Guid SubjectId { get; set; }
    public Guid? ParentId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Slug { get; set; } = string.Empty;
    public short Depth { get; set; } // 1..4
    public int SortOrder { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class TopicPrerequisite
{
    public Guid TopicId { get; set; }
    public Guid PrerequisiteTopicId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class Question : BaseEntity, IConcurrencyAware
{
    public Guid SubjectId { get; set; }
    public Guid? ClassId { get; set; }
    public Guid CreatedBy { get; set; }
    public string Type { get; set; } = "SINGLE"; // SINGLE | MULTI | SHORT
    public string? InteractionType { get; set; }
    public string? InteractionConfig { get; set; } // jsonb
    public string Content { get; set; } = string.Empty;
    public string? Explanation { get; set; }
    public short Difficulty { get; set; } = 1; // 1..5
    public string? AcceptedAnswers { get; set; } // jsonb
    public string? GradingRubric { get; set; } // jsonb
    public int Version { get; set; } = 1;
    public string Status { get; set; } = "ACTIVE"; // ACTIVE | ARCHIVED
    public string Visibility { get; set; } = "PRIVATE"; // PRIVATE | SHARED (only ADMIN can share)
    public int RowVersion { get; set; } = 1;
}

public sealed class QuestionOption
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid QuestionId { get; set; }
    public string Label { get; set; } = string.Empty;
    public string Content { get; set; } = string.Empty;
    public bool IsCorrect { get; set; }
    public int Position { get; set; }
}

public sealed class QuestionTopic
{
    public Guid QuestionId { get; set; }
    public Guid TopicId { get; set; }
    public decimal Weight { get; set; } = 1.00m;
}
