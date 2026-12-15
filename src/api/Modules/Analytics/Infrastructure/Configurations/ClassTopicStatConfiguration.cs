using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Modules.Analytics.Domain;

namespace Modules.Analytics.Infrastructure.Configurations;

public sealed class ClassTopicStatConfiguration : IEntityTypeConfiguration<ClassTopicStat>
{
    public void Configure(EntityTypeBuilder<ClassTopicStat> builder)
    {
        builder.ToTable("class_topic_stats");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.StudentCount).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.AvgMastery).HasPrecision(5, 4).HasDefaultValue(0m).IsRequired();
        builder.Property(x => x.MedianMastery).HasPrecision(5, 4).HasDefaultValue(0m).IsRequired();
        builder.Property(x => x.WeakStudentCount).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.ComputedAt).HasColumnType("timestamptz").HasDefaultValueSql("now()").IsRequired();

        builder.HasIndex(x => new { x.ClassId, x.TopicId }).IsUnique();
    }
}
