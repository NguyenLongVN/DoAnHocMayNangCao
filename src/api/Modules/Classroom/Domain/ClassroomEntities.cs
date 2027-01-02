using System.ComponentModel.DataAnnotations.Schema;
using System.Text.Json.Serialization;
using Shared.Kernel.Domain;
using Shared.Kernel.Interactions;

namespace Modules.Classroom.Domain;

public sealed class Subject : BaseEntity
{
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class ClassroomClass : BaseEntity, IConcurrencyAware
{
    public Guid SubjectId { get; set; }
    public Guid OwnerTeacherId { get; set; }
    public string JoinCode { get; set; } = string.Empty;
    public DateTimeOffset? JoinCodeExpiresAt { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public string Status { get; set; } = "ACTIVE"; // ACTIVE | ARCHIVED
    public string Settings { get; set; } = DefaultSettingsJson;
    public int RowVersion { get; set; } = 1;

    public const string DefaultSettingsJson =
        """{"require_approval":false,"allow_late":true,"max_violations":5,"auto_submit_on_limit":true,"show_result_policy":"IMMEDIATE","show_correct_answers":true,"ai_auto_approve":false,"ai_daily_quota":50}""";
}

public sealed class ClassMember : BaseEntity
{
    public Guid ClassId { get; set; }
    public Guid UserId { get; set; }
    public string Role { get; set; } = "STUDENT"; // TEACHER | STUDENT
    public string Status { get; set; } = "PENDING"; // PENDING | ACTIVE | REMOVED
    public DateTimeOffset? JoinedAt { get; set; }
    public DateTimeOffset? RemovedAt { get; set; }
}

public sealed class Material : BaseEntity
{
    public Guid ClassId { get; set; }
    public Guid UploadedBy { get; set; }
    public string Title { get; set; } = string.Empty;
    public string? Description { get; set; }
    public string MaterialType { get; set; } = "PDF"; // PDF | VIDEO | LINK | MARKDOWN | FILE
    public string? StorageKey { get; set; }
    public string? ExternalUrl { get; set; }
    public string? MimeType { get; set; }
    public long? FileSizeBytes { get; set; }
    public string ScanStatus { get; set; } = "CLEAN"; // PENDING | CLEAN | REJECTED
    public bool IsPublished { get; set; } = true;
    public bool IsActive { get; set; } = true;
}

public sealed class MaterialTopic
{
    public Guid MaterialId { get; set; }
    public Guid TopicId { get; set; }
}

public sealed class Assignment : BaseEntity, IConcurrencyAware
{
    public Guid ClassId { get; set; }
    public Guid CreatedBy { get; set; }
    public string Title { get; set; } = string.Empty;
    public string AssignmentType { get; set; } = "HOMEWORK"; // FILE_SUBMISSION | QUIZ_HOMEWORK | HOMEWORK | EXAM
    public Guid? LinkedQuizId { get; set; }
    public string? Description { get; set; }
    public string? Instructions { get; set; }
    public decimal MaxScore { get; set; } = 100m;
    public DateTimeOffset? OpenAt { get; set; }
    public DateTimeOffset? DueAt { get; set; }
    public DateTimeOffset? CloseAt { get; set; }
    public bool? AllowLate { get; set; }
    public bool ShuffleQuestions { get; set; } = false;
    public bool ShuffleOptions { get; set; } = false;
    public bool ShowCorrectAnswers { get; set; } = false;
    public string PublishGradesPolicy { get; set; } = "AFTER_GRADING"; // AFTER_GRADING | MANUAL
    public string Status { get; set; } = "DRAFT"; // DRAFT | PUBLISHED | CLOSED
    public bool RequireFileSubmission { get; set; } = false;
    [JsonIgnore]
    public string? AllowedFileExtensions { get; set; } // jsonb
    [NotMapped, JsonPropertyName("allowedFileExtensions")]
    public List<string> AllowedFileExtensionsList => FileFormatValidator.ParseAllowedExtensionsJson(AllowedFileExtensions);
    public int? MaxFileSizeMb { get; set; }
    public bool IsActive { get; set; } = true;
    public int RowVersion { get; set; } = 1;
}

public sealed class AssignmentTopic
{
    public Guid AssignmentId { get; set; }
    public Guid TopicId { get; set; }
    public decimal Weight { get; set; } = 1.00m;
}

public sealed class AssignmentQuestion : BaseEntity, IConcurrencyAware
{
    public Guid AssignmentId { get; set; }
    public Guid? SourceQuestionId { get; set; }
    public Guid? TopicId { get; set; }
    public int Position { get; set; }
    public string QuestionType { get; set; } = "SINGLE"; // SINGLE | MULTI | TRUE_FALSE | SHORT | ESSAY | FILE
    public string? InteractionType { get; set; }
    public string? InteractionConfig { get; set; } // jsonb
    public string Content { get; set; } = string.Empty;
    public string? OptionsJson { get; set; } // jsonb
    public string? AcceptedAnswersJson { get; set; } // jsonb
    public string? GradingRubricJson { get; set; } // jsonb
    public string? Explanation { get; set; }
    public string? SectionTitle { get; set; }
    public string? SectionInstructions { get; set; }
    public decimal MaxPoints { get; set; } = 1.00m;
    public int Version { get; set; } = 1;
    public bool IsActive { get; set; } = true;
    public int RowVersion { get; set; } = 1;
}

public sealed class Submission : BaseEntity, IConcurrencyAware
{
    public Guid AssignmentId { get; set; }
    public Guid StudentId { get; set; }
    public int Version { get; set; } = 1;
    public string? TextContent { get; set; }
    public string? AttachmentKey { get; set; }
    public string? AttachmentMime { get; set; }
    public long? FileSizeBytes { get; set; }
    public string ScanStatus { get; set; } = "CLEAN"; // PENDING | CLEAN | REJECTED
    public bool IsLate { get; set; }
    public string Status { get; set; } = "SUBMITTED"; // DRAFT | SUBMITTED | LATE | GRADED
    public bool NeedsManualGrading { get; set; } = false;
    public bool GradesPublished { get; set; } = true;
    public decimal? Score { get; set; }
    public string? Feedback { get; set; }
    public DateTimeOffset? SubmittedAt { get; set; }
    public DateTimeOffset? GradedAt { get; set; }
    public Guid? GradedBy { get; set; }
    public int RowVersion { get; set; } = 1;
}

public sealed class SubmissionAnswer
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid SubmissionId { get; set; }
    public Guid AssignmentQuestionId { get; set; }
    public int QuestionVersion { get; set; } = 1;
    public string QuestionTypeSnapshot { get; set; } = "SINGLE";
    public string ContentSnapshot { get; set; } = string.Empty;
    public string? OptionsSnapshot { get; set; } // jsonb
    public decimal MaxPointsSnapshot { get; set; }
    public string? SelectedOptionIdsJson { get; set; } // jsonb
    public string? TextAnswer { get; set; }
    public string? StructuredAnswer { get; set; } // jsonb
    public string? AttachmentKey { get; set; }
    public string? AttachmentMime { get; set; }
    public long? FileSizeBytes { get; set; }
    public int ClientSeq { get; set; }
    public string GradingStatus { get; set; } = "PENDING"; // PENDING | AUTO_GRADED | NEEDS_MANUAL | GRADED
    public decimal? AwardedPoints { get; set; }
    public bool? IsCorrect { get; set; }
    public string? Feedback { get; set; }
    public Guid? GradedBy { get; set; }
    public DateTimeOffset? GradedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}
