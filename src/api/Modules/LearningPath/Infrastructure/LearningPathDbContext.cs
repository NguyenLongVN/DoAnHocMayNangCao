using Microsoft.EntityFrameworkCore;
using Modules.LearningPath.Domain;

namespace Modules.LearningPath.Infrastructure;

public sealed class LearningPathDbContext(DbContextOptions<LearningPathDbContext> options) : DbContext(options)
{
    public DbSet<StudentTopicMastery> StudentTopicMasteries => Set<StudentTopicMastery>();
    public DbSet<AiAnalysisJob> AiAnalysisJobs => Set<AiAnalysisJob>();
    public DbSet<LearningPathEntity> LearningPaths => Set<LearningPathEntity>();
    public DbSet<LearningPathItem> LearningPathItems => Set<LearningPathItem>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(LearningPathDbContext).Assembly);
    }
}
