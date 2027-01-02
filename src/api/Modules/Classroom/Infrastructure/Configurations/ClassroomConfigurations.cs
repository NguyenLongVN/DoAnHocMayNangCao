using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Modules.Classroom.Domain;

namespace Modules.Classroom.Infrastructure.Configurations;

public sealed class SubjectConfiguration : IEntityTypeConfiguration<Subject>
{
    public static readonly Guid MathSubjectId = Guid.Parse("11111111-1111-1111-1111-111111111101");
    public static readonly Guid CsSubjectId = Guid.Parse("11111111-1111-1111-1111-111111111102");

    public void Configure(EntityTypeBuilder<Subject> builder)
    {
        builder.ToTable("subjects");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Code).HasMaxLength(32).IsRequired();
        builder.Property(x => x.Name).HasMaxLength(120).IsRequired();
        builder.Property(x => x.IsActive).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => x.Code).IsUnique();

        var seedTime = new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);
        builder.HasData(
            new { Id = MathSubjectId, Code = "MATH", Name = "Toán học", Description = "Môn Toán học (MVP)", IsActive = true, CreatedAt = seedTime, UpdatedAt = seedTime },
            new { Id = CsSubjectId, Code = "CS", Name = "Tin học", Description = "Môn Tin học / Khoa học máy tính (MVP)", IsActive = true, CreatedAt = seedTime, UpdatedAt = seedTime });
    }
}

public sealed class ClassroomClassConfiguration : IEntityTypeConfiguration<ClassroomClass>
{
    public void Configure(EntityTypeBuilder<ClassroomClass> builder)
    {
        builder.ToTable("classes");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.JoinCode).HasMaxLength(16).IsRequired();
        builder.Property(x => x.JoinCodeExpiresAt).HasColumnType("timestamptz").IsRequired(false);
        builder.Property(x => x.Name).HasMaxLength(200).IsRequired();
        builder.Property(x => x.Status).HasMaxLength(20).HasDefaultValue("ACTIVE").IsRequired();
        builder.Property(x => x.Settings)
            .HasColumnType("jsonb")
            .HasDefaultValueSql($"'{ClassroomClass.DefaultSettingsJson}'::jsonb")
            .IsRequired();
        builder.Property(x => x.RowVersion).HasDefaultValue(1).IsConcurrencyToken().IsRequired();
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => x.JoinCode).IsUnique();
        builder.HasIndex(x => x.SubjectId);

        builder.HasOne<Subject>()
            .WithMany()
            .HasForeignKey(x => x.SubjectId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}

public sealed class ClassMemberConfiguration : IEntityTypeConfiguration<ClassMember>
{
    public void Configure(EntityTypeBuilder<ClassMember> builder)
    {
        builder.ToTable("class_members");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Role).HasMaxLength(20).IsRequired();
        builder.Property(x => x.Status).HasMaxLength(20).HasDefaultValue("PENDING").IsRequired();
        builder.Property(x => x.JoinedAt).HasColumnType("timestamptz");
        builder.Property(x => x.RemovedAt).HasColumnType("timestamptz");
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => new { x.ClassId, x.UserId }).IsUnique();
        builder.HasIndex(x => new { x.UserId, x.Status });

        builder.HasOne<ClassroomClass>()
            .WithMany()
            .HasForeignKey(x => x.ClassId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class MaterialConfiguration : IEntityTypeConfiguration<Material>
{
    public void Configure(EntityTypeBuilder<Material> builder)
    {
        builder.ToTable("materials");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Title).HasMaxLength(255).IsRequired();
        builder.Property(x => x.MaterialType).HasMaxLength(30).IsRequired();
        builder.Property(x => x.StorageKey).HasMaxLength(512);
        builder.Property(x => x.ExternalUrl).HasMaxLength(1024);
        builder.Property(x => x.MimeType).HasMaxLength(128);
        builder.Property(x => x.ScanStatus).HasMaxLength(20).HasDefaultValue("CLEAN").IsRequired();
        builder.Property(x => x.IsPublished).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.IsActive).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => new { x.ClassId, x.CreatedAt });

        builder.HasOne<ClassroomClass>()
            .WithMany()
            .HasForeignKey(x => x.ClassId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class MaterialTopicConfiguration : IEntityTypeConfiguration<MaterialTopic>
{
    public void Configure(EntityTypeBuilder<MaterialTopic> builder)
    {
        builder.ToTable("material_topics");
        builder.HasKey(x => new { x.MaterialId, x.TopicId });

        builder.HasOne<Material>()
            .WithMany()
            .HasForeignKey(x => x.MaterialId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class AssignmentConfiguration : IEntityTypeConfiguration<Assignment>
{
    public void Configure(EntityTypeBuilder<Assignment> builder)
    {
        builder.ToTable("assignments");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Title).HasMaxLength(255).IsRequired();
        builder.Property(x => x.AssignmentType).HasMaxLength(20).HasDefaultValue("HOMEWORK").IsRequired();
        builder.Property(x => x.LinkedQuizId).IsRequired(false);
        builder.Property(x => x.MaxScore).HasPrecision(6, 2).HasDefaultValue(100m).IsRequired();
        builder.Property(x => x.OpenAt).HasColumnType("timestamptz");
        builder.Property(x => x.DueAt).HasColumnType("timestamptz");
        builder.Property(x => x.CloseAt).HasColumnType("timestamptz");
        builder.Property(x => x.ShuffleQuestions).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.ShuffleOptions).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.ShowCorrectAnswers).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.PublishGradesPolicy).HasMaxLength(32).HasDefaultValue("AFTER_GRADING").IsRequired();
        builder.Property(x => x.Status).HasMaxLength(20).HasDefaultValue("DRAFT").IsRequired();
        builder.Property(x => x.RequireFileSubmission).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.AllowedFileExtensions).HasColumnType("jsonb");
        builder.Property(x => x.MaxFileSizeMb);
        builder.Property(x => x.IsActive).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.RowVersion).HasDefaultValue(1).IsConcurrencyToken().IsRequired();
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => new { x.ClassId, x.Status });
        builder.HasIndex(x => x.LinkedQuizId).IsUnique().HasFilter("linked_quiz_id IS NOT NULL");

        builder.HasOne<ClassroomClass>()
            .WithMany()
            .HasForeignKey(x => x.ClassId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class AssignmentTopicConfiguration : IEntityTypeConfiguration<AssignmentTopic>
{
    public void Configure(EntityTypeBuilder<AssignmentTopic> builder)
    {
        builder.ToTable("assignment_topics");
        builder.HasKey(x => new { x.AssignmentId, x.TopicId });

        builder.Property(x => x.Weight).HasPrecision(4, 2).HasDefaultValue(1.00m).IsRequired();

        builder.HasOne<Assignment>()
            .WithMany()
            .HasForeignKey(x => x.AssignmentId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class AssignmentQuestionConfiguration : IEntityTypeConfiguration<AssignmentQuestion>
{
    public void Configure(EntityTypeBuilder<AssignmentQuestion> builder)
    {
        builder.ToTable("assignment_questions");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Position).IsRequired();
        builder.Property(x => x.QuestionType).HasMaxLength(20).IsRequired();
        builder.Property(x => x.InteractionType).HasMaxLength(40);
        builder.Property(x => x.InteractionConfig).HasColumnType("jsonb");
        builder.Property(x => x.Content).IsRequired();
        builder.Property(x => x.OptionsJson).HasColumnType("jsonb");
        builder.Property(x => x.AcceptedAnswersJson).HasColumnType("jsonb");
        builder.Property(x => x.GradingRubricJson).HasColumnType("jsonb");
        builder.Property(x => x.SectionTitle).HasMaxLength(200);
        builder.Property(x => x.MaxPoints).HasPrecision(6, 2).HasDefaultValue(1.00m).IsRequired();
        builder.Property(x => x.Version).HasDefaultValue(1).IsRequired();
        builder.Property(x => x.IsActive).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.RowVersion).HasDefaultValue(1).IsConcurrencyToken().IsRequired();
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => new { x.AssignmentId, x.Position });

        builder.HasOne<Assignment>()
            .WithMany()
            .HasForeignKey(x => x.AssignmentId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class SubmissionConfiguration : IEntityTypeConfiguration<Submission>
{
    public void Configure(EntityTypeBuilder<Submission> builder)
    {
        builder.ToTable("submissions");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Version).HasDefaultValue(1).IsRequired();
        builder.Property(x => x.AttachmentKey).HasMaxLength(512);
        builder.Property(x => x.AttachmentMime).HasMaxLength(128);
        builder.Property(x => x.ScanStatus).HasMaxLength(20).HasDefaultValue("CLEAN").IsRequired();
        builder.Property(x => x.IsLate).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.Status).HasMaxLength(20).HasDefaultValue("SUBMITTED").IsRequired();
        builder.Property(x => x.NeedsManualGrading).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.GradesPublished).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.Score).HasPrecision(6, 2);
        builder.Property(x => x.SubmittedAt).HasColumnType("timestamptz");
        builder.Property(x => x.GradedAt).HasColumnType("timestamptz");
        builder.Property(x => x.RowVersion).HasDefaultValue(1).IsConcurrencyToken().IsRequired();
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => new { x.AssignmentId, x.StudentId, x.Version }).IsUnique();
        builder.HasIndex(x => new { x.AssignmentId, x.StudentId })
            .HasFilter("status = 'DRAFT'")
            .IsUnique()
            .HasDatabaseName("ix_submissions_single_draft_per_student");

        builder.HasOne<Assignment>()
            .WithMany()
            .HasForeignKey(x => x.AssignmentId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class SubmissionAnswerConfiguration : IEntityTypeConfiguration<SubmissionAnswer>
{
    public void Configure(EntityTypeBuilder<SubmissionAnswer> builder)
    {
        builder.ToTable("submission_answers");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.QuestionVersion).HasDefaultValue(1).IsRequired();
        builder.Property(x => x.QuestionTypeSnapshot).HasMaxLength(20).IsRequired();
        builder.Property(x => x.ContentSnapshot).IsRequired();
        builder.Property(x => x.OptionsSnapshot).HasColumnType("jsonb");
        builder.Property(x => x.MaxPointsSnapshot).HasPrecision(6, 2).IsRequired();
        builder.Property(x => x.SelectedOptionIdsJson).HasColumnType("jsonb");
        builder.Property(x => x.StructuredAnswer).HasColumnType("jsonb");
        builder.Property(x => x.AttachmentKey).HasMaxLength(512);
        builder.Property(x => x.AttachmentMime).HasMaxLength(128);
        builder.Property(x => x.ClientSeq).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.GradingStatus).HasMaxLength(20).HasDefaultValue("PENDING").IsRequired();
        builder.Property(x => x.AwardedPoints).HasPrecision(6, 2);
        builder.Property(x => x.GradedAt).HasColumnType("timestamptz");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => new { x.SubmissionId, x.AssignmentQuestionId }).IsUnique();

        builder.HasOne<Submission>()
            .WithMany()
            .HasForeignKey(x => x.SubmissionId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne<AssignmentQuestion>()
            .WithMany()
            .HasForeignKey(x => x.AssignmentQuestionId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
