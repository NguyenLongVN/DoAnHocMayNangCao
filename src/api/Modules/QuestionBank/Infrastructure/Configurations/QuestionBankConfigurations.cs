using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Modules.QuestionBank.Domain;

namespace Modules.QuestionBank.Infrastructure.Configurations;

public sealed class TopicConfiguration : IEntityTypeConfiguration<Topic>
{
    public void Configure(EntityTypeBuilder<Topic> builder)
    {
        builder.ToTable("topics");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Name).HasMaxLength(200).IsRequired();
        builder.Property(x => x.Slug).HasMaxLength(200).IsRequired();
        builder.Property(x => x.Depth).IsRequired();
        builder.Property(x => x.SortOrder).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.IsActive).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => new { x.SubjectId, x.Slug }).IsUnique();
        builder.HasIndex(x => x.ParentId);

        builder.HasOne<Topic>()
            .WithMany()
            .HasForeignKey(x => x.ParentId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}

public sealed class TopicPrerequisiteConfiguration : IEntityTypeConfiguration<TopicPrerequisite>
{
    public void Configure(EntityTypeBuilder<TopicPrerequisite> builder)
    {
        builder.ToTable("topic_prerequisites");
        builder.HasKey(x => new { x.TopicId, x.PrerequisiteTopicId });

        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasOne<Topic>()
            .WithMany()
            .HasForeignKey(x => x.TopicId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne<Topic>()
            .WithMany()
            .HasForeignKey(x => x.PrerequisiteTopicId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class QuestionConfiguration : IEntityTypeConfiguration<Question>
{
    public void Configure(EntityTypeBuilder<Question> builder)
    {
        builder.ToTable("questions");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Type).HasMaxLength(30).IsRequired();
        builder.Property(x => x.InteractionType).HasMaxLength(40);
        builder.Property(x => x.InteractionConfig).HasColumnType("jsonb");
        builder.Property(x => x.Content).IsRequired();
        builder.Property(x => x.Difficulty).HasDefaultValue((short)1).IsRequired();
        builder.Property(x => x.AcceptedAnswers).HasColumnType("jsonb");
        builder.Property(x => x.GradingRubric).HasColumnType("jsonb");
        builder.Property(x => x.Version).HasDefaultValue(1).IsRequired();
        builder.Property(x => x.Status).HasMaxLength(20).HasDefaultValue("ACTIVE").IsRequired();
        builder.Property(x => x.Visibility).HasMaxLength(20).HasDefaultValue("PRIVATE").IsRequired();
        builder.Property(x => x.RowVersion).HasDefaultValue(1).IsConcurrencyToken().IsRequired();
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");
        builder.Property(x => x.UpdatedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()");

        builder.HasIndex(x => new { x.SubjectId, x.Status });
        builder.HasIndex(x => new { x.ClassId, x.Visibility, x.Status });
    }
}

public sealed class QuestionOptionConfiguration : IEntityTypeConfiguration<QuestionOption>
{
    public void Configure(EntityTypeBuilder<QuestionOption> builder)
    {
        builder.ToTable("question_options");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Label).HasMaxLength(10).IsRequired();
        builder.Property(x => x.Content).IsRequired();
        builder.Property(x => x.IsCorrect).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.Position).HasDefaultValue(0).IsRequired();

        builder.HasIndex(x => new { x.QuestionId, x.Position });

        builder.HasOne<Question>()
            .WithMany()
            .HasForeignKey(x => x.QuestionId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class QuestionTopicConfiguration : IEntityTypeConfiguration<QuestionTopic>
{
    public void Configure(EntityTypeBuilder<QuestionTopic> builder)
    {
        builder.ToTable("question_topics");
        builder.HasKey(x => new { x.QuestionId, x.TopicId });

        builder.Property(x => x.Weight).HasPrecision(4, 2).HasDefaultValue(1.00m).IsRequired();

        builder.HasOne<Question>()
            .WithMany()
            .HasForeignKey(x => x.QuestionId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne<Topic>()
            .WithMany()
            .HasForeignKey(x => x.TopicId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
