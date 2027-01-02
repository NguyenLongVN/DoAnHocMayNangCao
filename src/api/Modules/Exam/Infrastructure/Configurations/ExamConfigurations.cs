using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Modules.Exam.Domain;

namespace Modules.Exam.Infrastructure.Configurations;

public sealed class QuizConfiguration : IEntityTypeConfiguration<Quiz>
{
    public void Configure(EntityTypeBuilder<Quiz> builder)
    {
        builder.ToTable("quizzes");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Title).HasMaxLength(255).IsRequired();
        builder.Property(x => x.SelectionMode).HasMaxLength(20).HasDefaultValue("MANUAL").IsRequired();
        builder.Property(x => x.Purpose).HasMaxLength(20).HasDefaultValue("EXAM").IsRequired();
        builder.Property(x => x.Matrix).HasColumnType("jsonb");
        builder.Property(x => x.MaxScore).HasPrecision(7, 2).HasDefaultValue(10m).IsRequired();
        builder.Property(x => x.DurationMinutes).IsRequired(false);
        builder.Property(x => x.MaxAttempts).IsRequired(false);
        builder.Property(x => x.OpenAt).HasColumnType("timestamptz");
        builder.Property(x => x.CloseAt).HasColumnType("timestamptz");
        builder.Property(x => x.StrictClose).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.ShuffleQuestions).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.ShuffleOptions).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.ShowResultPolicy).HasMaxLength(20).HasDefaultValue("IMMEDIATE").IsRequired();
        builder.Property(x => x.ShowCorrectAnswers).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.MaxViolations).HasDefaultValue(5).IsRequired();
        builder.Property(x => x.AutoSubmitOnLimit).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.PreventScreenshot).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.AccessPasswordHash).HasMaxLength(255);
        builder.Property(x => x.Status).HasMaxLength(20).HasDefaultValue("DRAFT").IsRequired();
        builder.Property(x => x.RowVersion).HasDefaultValue(1).IsConcurrencyToken().IsRequired();
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => new { x.ClassId, x.Status });
        builder.HasIndex(x => new { x.ClassId, x.Purpose, x.Status });
    }
}

public sealed class QuizQuestionConfiguration : IEntityTypeConfiguration<QuizQuestion>
{
    public void Configure(EntityTypeBuilder<QuizQuestion> builder)
    {
        builder.ToTable("quiz_questions");
        builder.HasKey(x => new { x.QuizId, x.QuestionId });

        builder.Property(x => x.MaxPoints).HasPrecision(6, 2).HasDefaultValue(1.00m).IsRequired();
        builder.Property(x => x.SectionTitle).HasMaxLength(200);
        builder.HasIndex(x => new { x.QuizId, x.Position }).IsUnique();

        builder.HasOne<Quiz>()
            .WithMany()
            .HasForeignKey(x => x.QuizId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class QuizAttemptConfiguration : IEntityTypeConfiguration<QuizAttempt>
{
    public void Configure(EntityTypeBuilder<QuizAttempt> builder)
    {
        builder.ToTable("quiz_attempts");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.AttemptNumber).HasDefaultValue(1).IsRequired();
        builder.Property(x => x.AttemptMode).HasMaxLength(20).HasDefaultValue("GRADED").IsRequired();
        builder.Property(x => x.Seed).HasMaxLength(128).HasDefaultValue("").IsRequired();
        builder.Property(x => x.SessionTokenHash).HasMaxLength(128);
        builder.Property(x => x.LastHeartbeatAt).HasColumnType("timestamptz");
        builder.Property(x => x.ReopenedUntil).HasColumnType("timestamptz");
        builder.Property(x => x.Status).HasMaxLength(30).HasDefaultValue("IN_PROGRESS").IsRequired();
        builder.Property(x => x.SubmitReason).HasMaxLength(30);
        builder.Property(x => x.StartedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()").IsRequired();
        builder.Property(x => x.DeadlineAt).HasColumnType("timestamptz").IsRequired();
        builder.Property(x => x.SubmittedAt).HasColumnType("timestamptz");
        builder.Property(x => x.FinalScore).HasPrecision(7, 2);
        builder.Property(x => x.MaxScore).HasPrecision(7, 2).HasDefaultValue(0m).IsRequired();
        builder.Property(x => x.ViolationScore).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.Flagged).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.Decision).HasMaxLength(20).HasDefaultValue("VALID").IsRequired();
        builder.Property(x => x.NeedsManualGrading).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => new { x.QuizId, x.StudentId, x.AttemptNumber }).IsUnique();

        builder.HasOne<Quiz>()
            .WithMany()
            .HasForeignKey(x => x.QuizId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class AttemptQuestionSnapshotConfiguration : IEntityTypeConfiguration<AttemptQuestionSnapshot>
{
    public void Configure(EntityTypeBuilder<AttemptQuestionSnapshot> builder)
    {
        builder.ToTable("attempt_question_snapshots");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Type).HasMaxLength(30).IsRequired();
        builder.Property(x => x.InteractionType).HasMaxLength(40);
        builder.Property(x => x.InteractionConfig).HasColumnType("jsonb");
        builder.Property(x => x.ContentSnapshot).IsRequired();
        builder.Property(x => x.OptionsSnapshot).HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb").IsRequired();
        builder.Property(x => x.MaxPoints).HasPrecision(6, 2).IsRequired();
        builder.Property(x => x.CorrectOptionIds).HasColumnType("uuid[]");
        builder.Property(x => x.CorrectInteractionAnswer).HasColumnType("jsonb");
        builder.Property(x => x.AcceptedAnswers).HasColumnType("jsonb");
        builder.Property(x => x.GradingRubric).HasColumnType("jsonb");
        builder.Property(x => x.TopicWeightsSnapshot).HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb").IsRequired();

        builder.HasIndex(x => new { x.AttemptId, x.Position }).IsUnique();

        builder.HasOne<QuizAttempt>()
            .WithMany()
            .HasForeignKey(x => x.AttemptId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class AttemptAnswerConfiguration : IEntityTypeConfiguration<AttemptAnswer>
{
    public void Configure(EntityTypeBuilder<AttemptAnswer> builder)
    {
        builder.ToTable("attempt_answers");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.SelectedOptionIds).HasColumnType("uuid[]");
        builder.Property(x => x.StructuredAnswer).HasColumnType("jsonb");
        builder.Property(x => x.Status).HasMaxLength(20).HasDefaultValue("PENDING").IsRequired();
        builder.Property(x => x.ClientSeq).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.AwardedPoints).HasPrecision(6, 2);
        builder.Property(x => x.GradedAt).HasColumnType("timestamptz");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => new { x.AttemptId, x.SnapshotId }).IsUnique();

        builder.HasOne<QuizAttempt>()
            .WithMany()
            .HasForeignKey(x => x.AttemptId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne<AttemptQuestionSnapshot>()
            .WithMany()
            .HasForeignKey(x => x.SnapshotId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class ExamViolationLogConfiguration : IEntityTypeConfiguration<ExamViolationLog>
{
    public void Configure(EntityTypeBuilder<ExamViolationLog> builder)
    {
        builder.ToTable("exam_violation_logs");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).UseIdentityAlwaysColumn();
        builder.Property(x => x.EventUid).HasMaxLength(128).IsRequired();
        builder.Property(x => x.ViolationType).HasMaxLength(50).IsRequired();
        builder.Property(x => x.Weight).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.Severity).HasMaxLength(20).HasDefaultValue("LOW").IsRequired();
        builder.Property(x => x.OccurredAt).HasColumnType("timestamptz").HasDefaultValueSql("now()").IsRequired();
        builder.Property(x => x.Details).HasColumnType("jsonb").HasDefaultValueSql("'{}'::jsonb").IsRequired();
        builder.Property(x => x.Dismissed).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.ReviewStatus).HasMaxLength(20).HasDefaultValue("ACTIVE").IsRequired();
        builder.Property(x => x.ReviewedAt).HasColumnType("timestamptz");

        builder.HasIndex(x => new { x.AttemptId, x.EventUid }).IsUnique();

        builder.HasOne<QuizAttempt>()
            .WithMany()
            .HasForeignKey(x => x.AttemptId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class PublicAttemptQuestionViewConfiguration : IEntityTypeConfiguration<PublicAttemptQuestionView>
{
    public void Configure(EntityTypeBuilder<PublicAttemptQuestionView> builder)
    {
        builder.HasNoKey();
        builder.ToView("v_attempt_questions_public");

        builder.Property(x => x.OptionsSnapshot).HasColumnType("jsonb");
        builder.Property(x => x.MaxPoints).HasPrecision(6, 2);
        builder.Property(x => x.InteractionConfig).HasColumnType("jsonb");
    }
}
