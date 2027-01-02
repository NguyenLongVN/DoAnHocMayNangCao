using System.ComponentModel.DataAnnotations.Schema;
using System.Text.Json;
using System.Text.Json.Serialization;
using Shared.Kernel.Domain;

namespace Modules.Exam.Domain;

public sealed record MatrixCellInput(Guid TopicId, short Difficulty, int Count, decimal PointsPerQuestion);

public sealed class Quiz : BaseEntity, IConcurrencyAware
{
    public Guid ClassId { get; set; }
    public Guid CreatedBy { get; set; }
    public string Title { get; set; } = string.Empty;
    public string? Description { get; set; }
    public string SelectionMode { get; set; } = "MANUAL"; // MANUAL | MATRIX
    public string Purpose { get; set; } = "EXAM"; // EXAM | HOMEWORK
    internal static readonly JsonSerializerOptions MatrixJson = new(JsonSerializerDefaults.Web);
    [JsonIgnore]
    public string? Matrix { get; set; } // Stored JSONB may contain legacy PascalCase fields.
    [NotMapped, JsonPropertyName("matrix")]
    public List<MatrixCellInput>? MatrixCells => string.IsNullOrWhiteSpace(Matrix)
        ? null : JsonSerializer.Deserialize<List<MatrixCellInput>>(Matrix, MatrixJson);
    public decimal MaxScore { get; set; } = 10m;
    public int? DurationMinutes { get; set; }
    public int? MaxAttempts { get; set; } = 1;
    public DateTimeOffset? OpenAt { get; set; }
    public DateTimeOffset? CloseAt { get; set; }
    public bool StrictClose { get; set; } = true;
    public bool ShuffleQuestions { get; set; } = true;
    public bool ShuffleOptions { get; set; } = true;
    public string ShowResultPolicy { get; set; } = "IMMEDIATE"; // IMMEDIATE | AFTER_CLOSE | NEVER
    public bool ShowCorrectAnswers { get; set; } = true;
    public bool RequireFullscreen { get; set; }
    public bool TrackFocusLoss { get; set; }
    public bool BlockClipboard { get; set; }
    public bool DetectDevTools { get; set; }
    public bool TrackResizeAnomaly { get; set; }
    public bool PreventScreenshot { get; set; }
    [JsonIgnore] public bool LegacySupervision { get; set; }
    [JsonIgnore] public string? AccessPasswordHash { get; set; }
    [NotMapped] public bool HasPassword => !string.IsNullOrEmpty(AccessPasswordHash);
    [JsonIgnore, Column(TypeName = "jsonb")] public string? DraftContent { get; set; }
    [NotMapped] public bool HasSupervision => RequireFullscreen || TrackFocusLoss || BlockClipboard || DetectDevTools || TrackResizeAnomaly || PreventScreenshot;
    public int MaxViolations { get; set; } = 5;
    public bool AutoSubmitOnLimit { get; set; } = true;
    public string Status { get; set; } = "DRAFT"; // DRAFT | PUBLISHED | CLOSED
    public int RowVersion { get; set; } = 1;
}

public sealed class QuizQuestion
{
    public Guid QuizId { get; set; }
    public Guid QuestionId { get; set; }
    public int Position { get; set; }
    public decimal MaxPoints { get; set; } = 1.00m;
    public string? SectionTitle { get; set; }
    public string? SectionInstructions { get; set; }
}

public sealed class QuizAttempt : BaseEntity
{
    public Guid QuizId { get; set; }
    public Guid StudentId { get; set; }
    public int AttemptNumber { get; set; } = 1;
    public string AttemptMode { get; set; } = "GRADED"; // GRADED | PRACTICE
    public string Seed { get; set; } = string.Empty;
    public string? SessionTokenHash { get; set; }
    public DateTimeOffset? LastHeartbeatAt { get; set; }
    public DateTimeOffset? ReopenedUntil { get; set; }
    public string Status { get; set; } = "IN_PROGRESS"; // IN_PROGRESS | SUBMITTED
    public string? SubmitReason { get; set; } // MANUAL | TIMEOUT | VIOLATION_LIMIT
    public DateTimeOffset StartedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset DeadlineAt { get; set; }
    public DateTimeOffset? SubmittedAt { get; set; }
    public decimal? FinalScore { get; set; }
    public decimal MaxScore { get; set; }
    [Column(TypeName = "jsonb")] public string? SupervisionSnapshot { get; set; }
    public int ViolationScore { get; set; }
    public bool Flagged { get; set; }
    public string Decision { get; set; } = "VALID"; // VALID | VOID
    public bool NeedsManualGrading { get; set; }
}

public sealed class AttemptQuestionSnapshot
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid AttemptId { get; set; }
    public Guid SourceQuestionId { get; set; }
    public int Position { get; set; }
    public string Type { get; set; } = "SINGLE";
    public string? InteractionType { get; set; }
    public string? InteractionConfig { get; set; } // jsonb (public display only)
    public string ContentSnapshot { get; set; } = string.Empty;
    public string OptionsSnapshot { get; set; } = "[]"; // jsonb
    public decimal MaxPoints { get; set; }
    public Guid[]? CorrectOptionIds { get; set; } // uuid[]
    public string? CorrectInteractionAnswer { get; set; } // jsonb (server-only answer key)
    public string? AcceptedAnswers { get; set; } // jsonb
    public string? GradingRubric { get; set; } // jsonb
    public string? Explanation { get; set; }
    public string TopicWeightsSnapshot { get; set; } = "[]"; // jsonb
}

public sealed class AttemptAnswer
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid AttemptId { get; set; }
    public Guid SnapshotId { get; set; }
    public Guid[]? SelectedOptionIds { get; set; } // uuid[]
    public string? TextAnswer { get; set; }
    public string? StructuredAnswer { get; set; } // jsonb
    public string Status { get; set; } = "PENDING"; // PENDING | GRADED | NEEDS_MANUAL
    public int ClientSeq { get; set; }
    public decimal? AwardedPoints { get; set; }
    public bool? IsCorrect { get; set; }
    public string? GraderFeedback { get; set; }
    public Guid? GradedBy { get; set; }
    public DateTimeOffset? GradedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class ExamViolationLog
{
    public long Id { get; set; }
    public Guid AttemptId { get; set; }
    public Guid StudentId { get; set; }
    public string EventUid { get; set; } = string.Empty;
    public string ViolationType { get; set; } = string.Empty;
    public int Weight { get; set; }
    public string Severity { get; set; } = "LOW"; // LOW | MEDIUM | HIGH
    public DateTimeOffset OccurredAt { get; set; } = DateTimeOffset.UtcNow;
    public string Details { get; set; } = "{}"; // jsonb
    public bool Dismissed { get; set; }
    public string ReviewStatus { get; set; } = "ACTIVE"; // ACTIVE | DISMISSED | CONFIRMED
    public Guid? ReviewedBy { get; set; }
    public DateTimeOffset? ReviewedAt { get; set; }
}

/// <summary>
/// Keyless Entity mapped to security view 'v_attempt_questions_public'.
/// Exposes ONLY 7 display columns; strictly excludes correct_option_ids and accepted_answers.
/// </summary>
public sealed class PublicAttemptQuestionView
{
    public Guid Id { get; init; }
    public Guid AttemptId { get; init; }
    public int Position { get; init; }
    public string Type { get; init; } = string.Empty;
    public string ContentSnapshot { get; init; } = string.Empty;
    public string OptionsSnapshot { get; init; } = "[]";
    public decimal MaxPoints { get; init; }
    public string? InteractionType { get; init; }
    public string? InteractionConfig { get; init; }
}
