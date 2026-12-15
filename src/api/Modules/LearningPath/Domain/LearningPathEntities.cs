using Shared.Kernel.Domain;

namespace Modules.LearningPath.Domain;

public sealed class StudentTopicMastery
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid StudentId { get; set; }
    public Guid ClassId { get; set; }
    public Guid TopicId { get; set; }
    public decimal MasteryScore { get; set; }
    public decimal? PreviousMasteryScore { get; set; }
    public decimal Trend { get; set; }
    public int ConsecutiveStrongCount { get; set; }
    public decimal ConfidenceLevel { get; set; }
    public int TotalAttempts { get; set; }
    public int CorrectCount { get; set; }
    public DateTimeOffset? LastAssessedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class AiAnalysisJob : BaseEntity
{
    public Guid StudentId { get; set; }
    public Guid ClassId { get; set; }
    public Guid? AttemptId { get; set; }
    public Guid? SubmissionId { get; set; }
    public string JobType { get; set; } = "PATH_RECOMMENDATION";
    // 7 states: WAITING_MANUAL_GRADING | PENDING | RUNNING | DONE | FALLBACK | FAILED | CANCELLED
    public string Status { get; set; } = "PENDING";
    public int RetryCount { get; set; }
    public string Payload { get; set; } = "{}"; // jsonb
    public string? InputAnonymized { get; set; } // jsonb
    public string? Fingerprint { get; set; }
    public string? ResultSummary { get; set; } // jsonb
    public string? ErrorMessage { get; set; }
    public DateTimeOffset? LockedAt { get; set; }
    public DateTimeOffset? CompletedAt { get; set; }
}

public sealed class LearningPathEntity : BaseEntity, IConcurrencyAware
{
    public Guid StudentId { get; set; }
    public Guid ClassId { get; set; }
    public Guid? GeneratedByJobId { get; set; }
    public string Title { get; set; } = string.Empty;
    public string? GoalSummary { get; set; }
    public string Status { get; set; } = "DRAFT"; // DRAFT | PUBLISHED | SUPERSEDED | REJECTED
    public string Source { get; set; } = "AI"; // AI | RULE_BASED | TEACHER_EDITED
    public string? MasterySnapshot { get; set; } // jsonb
    public string? Fingerprint { get; set; }
    public DateTimeOffset? PublishedAt { get; set; }
    public int RowVersion { get; set; } = 1;
}

public sealed class LearningPathItem : BaseEntity
{
    public Guid LearningPathId { get; set; }
    public Guid TopicId { get; set; }
    public Guid? TargetMaterialId { get; set; }
    public Guid? TargetQuizId { get; set; }
    public string ItemType { get; set; } = "REVIEW_MATERIAL"; // REVIEW_MATERIAL | PRACTICE_QUIZ | REMEDIAL_ASSIGNMENT
    public int PriorityOrder { get; set; }
    public string? Reason { get; set; }
    public string Status { get; set; } = "TODO"; // TODO | IN_PROGRESS | COMPLETED | SKIPPED
    public DateTimeOffset? CompletedAt { get; set; }
}
