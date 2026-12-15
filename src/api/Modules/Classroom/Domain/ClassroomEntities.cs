using Shared.Kernel.Domain;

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
    public DateTimeOffset JoinCodeExpiresAt { get; set; }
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
    public string? Instructions { get; set; }
    public decimal MaxScore { get; set; } = 100m;
    public DateTimeOffset? OpenAt { get; set; }
    public DateTimeOffset? DueAt { get; set; }
    public DateTimeOffset? CloseAt { get; set; }
    public bool? AllowLate { get; set; }
    public string Status { get; set; } = "DRAFT"; // DRAFT | PUBLISHED | CLOSED
    public bool IsActive { get; set; } = true;
    public int RowVersion { get; set; } = 1;
}

public sealed class AssignmentTopic
{
    public Guid AssignmentId { get; set; }
    public Guid TopicId { get; set; }
    public decimal Weight { get; set; } = 1.00m;
}

public sealed class Submission : BaseEntity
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
    public decimal? Score { get; set; }
    public string? Feedback { get; set; }
    public DateTimeOffset? SubmittedAt { get; set; }
    public DateTimeOffset? GradedAt { get; set; }
    public Guid? GradedBy { get; set; }
}
