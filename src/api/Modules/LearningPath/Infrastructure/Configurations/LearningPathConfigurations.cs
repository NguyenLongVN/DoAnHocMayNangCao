using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Modules.LearningPath.Domain;

namespace Modules.LearningPath.Infrastructure.Configurations;

public sealed class StudentTopicMasteryConfiguration : IEntityTypeConfiguration<StudentTopicMastery>
{
    public void Configure(EntityTypeBuilder<StudentTopicMastery> builder)
    {
        builder.ToTable("student_topic_mastery");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.MasteryScore).HasPrecision(5, 4).HasDefaultValue(0m).IsRequired();
        builder.Property(x => x.PreviousMasteryScore).HasPrecision(5, 4);
        builder.Property(x => x.Trend).HasPrecision(6, 4).HasDefaultValue(0m).IsRequired();
        builder.Property(x => x.ConsecutiveStrongCount).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.ConfidenceLevel).HasPrecision(5, 4).HasDefaultValue(0m).IsRequired();
        builder.Property(x => x.TotalAttempts).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.CorrectCount).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.LastAssessedAt).HasColumnType("timestamptz");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()").IsRequired();

        builder.HasIndex(x => new { x.StudentId, x.ClassId, x.TopicId }).IsUnique();
    }
}

public sealed class AiAnalysisJobConfiguration : IEntityTypeConfiguration<AiAnalysisJob>
{
    public void Configure(EntityTypeBuilder<AiAnalysisJob> builder)
    {
        builder.ToTable("ai_analysis_jobs");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.JobType).HasMaxLength(40).HasDefaultValue("PATH_RECOMMENDATION").IsRequired();
        builder.Property(x => x.Status).HasMaxLength(30).HasDefaultValue("PENDING").IsRequired();
        builder.Property(x => x.RetryCount).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.Payload).HasColumnType("jsonb").HasDefaultValueSql("'{}'::jsonb").IsRequired();
        builder.Property(x => x.InputAnonymized).HasColumnType("jsonb");
        builder.Property(x => x.Fingerprint).HasMaxLength(128);
        builder.Property(x => x.ResultSummary).HasColumnType("jsonb");
        builder.Property(x => x.LockedAt).HasColumnType("timestamptz");
        builder.Property(x => x.CompletedAt).HasColumnType("timestamptz");
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
    }
}

public sealed class LearningPathConfiguration : IEntityTypeConfiguration<LearningPathEntity>
{
    public void Configure(EntityTypeBuilder<LearningPathEntity> builder)
    {
        builder.ToTable("learning_paths");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Title).HasMaxLength(255).IsRequired();
        builder.Property(x => x.Status).HasMaxLength(20).HasDefaultValue("DRAFT").IsRequired();
        builder.Property(x => x.Source).HasMaxLength(20).HasDefaultValue("AI").IsRequired();
        builder.Property(x => x.MasterySnapshot).HasColumnType("jsonb");
        builder.Property(x => x.Fingerprint).HasMaxLength(128);
        builder.Property(x => x.PublishedAt).HasColumnType("timestamptz");
        builder.Property(x => x.RowVersion).HasDefaultValue(1).IsConcurrencyToken().IsRequired();
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasOne<AiAnalysisJob>()
            .WithMany()
            .HasForeignKey(x => x.GeneratedByJobId)
            .OnDelete(DeleteBehavior.SetNull);
    }
}

public sealed class LearningPathItemConfiguration : IEntityTypeConfiguration<LearningPathItem>
{
    public void Configure(EntityTypeBuilder<LearningPathItem> builder)
    {
        builder.ToTable("learning_path_items");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.ItemType).HasMaxLength(30).HasDefaultValue("REVIEW_MATERIAL").IsRequired();
        builder.Property(x => x.Status).HasMaxLength(20).HasDefaultValue("TODO").IsRequired();
        builder.Property(x => x.CompletedAt).HasColumnType("timestamptz");
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => new { x.LearningPathId, x.PriorityOrder });

        builder.HasOne<LearningPathEntity>()
            .WithMany()
            .HasForeignKey(x => x.LearningPathId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
