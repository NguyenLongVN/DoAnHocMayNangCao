using Microsoft.EntityFrameworkCore;
using Modules.Classroom.Domain;

namespace Modules.Classroom.Infrastructure;

public sealed class ClassroomDbContext(DbContextOptions<ClassroomDbContext> options) : DbContext(options)
{
    public DbSet<Subject> Subjects => Set<Subject>();
    public DbSet<ClassroomClass> Classes => Set<ClassroomClass>();
    public DbSet<ClassMember> ClassMembers => Set<ClassMember>();
    public DbSet<Material> Materials => Set<Material>();
    public DbSet<MaterialTopic> MaterialTopics => Set<MaterialTopic>();
    public DbSet<Assignment> Assignments => Set<Assignment>();
    public DbSet<AssignmentTopic> AssignmentTopics => Set<AssignmentTopic>();
    public DbSet<AssignmentQuestion> AssignmentQuestions => Set<AssignmentQuestion>();
    public DbSet<Submission> Submissions => Set<Submission>();
    public DbSet<SubmissionAnswer> SubmissionAnswers => Set<SubmissionAnswer>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(ClassroomDbContext).Assembly);
    }
}
