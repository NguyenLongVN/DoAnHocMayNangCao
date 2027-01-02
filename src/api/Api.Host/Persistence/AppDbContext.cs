using Microsoft.EntityFrameworkCore;
using Modules.Analytics.Domain;
using Modules.Auth.Domain;
using Modules.Classroom.Domain;
using Modules.Exam.Domain;
using Modules.LearningPath.Domain;
using Modules.QuestionBank.Domain;

namespace Api.Host.Persistence;

/// <summary>
/// Unified EF Core DbContext serving as the schema & migration owner across all 6 modules (28 tables + 1 view).
/// Modules remain compile-time isolated (no cross-module references); cross-module FKs are wired here at the composition root.
/// </summary>
public sealed class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    // M1: Auth
    public DbSet<User> Users => Set<User>();
    public DbSet<PasswordResetToken> PasswordResetTokens => Set<PasswordResetToken>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();

    // M2: Classroom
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

    // M3: QuestionBank
    public DbSet<Topic> Topics => Set<Topic>();
    public DbSet<TopicPrerequisite> TopicPrerequisites => Set<TopicPrerequisite>();
    public DbSet<Question> Questions => Set<Question>();
    public DbSet<QuestionOption> QuestionOptions => Set<QuestionOption>();
    public DbSet<QuestionTopic> QuestionTopics => Set<QuestionTopic>();

    // M4: Exam
    public DbSet<Quiz> Quizzes => Set<Quiz>();
    public DbSet<QuizQuestion> QuizQuestions => Set<QuizQuestion>();
    public DbSet<QuizAttempt> QuizAttempts => Set<QuizAttempt>();
    public DbSet<AttemptQuestionSnapshot> AttemptQuestionSnapshots => Set<AttemptQuestionSnapshot>();
    public DbSet<AttemptAnswer> AttemptAnswers => Set<AttemptAnswer>();
    public DbSet<ExamViolationLog> ExamViolationLogs => Set<ExamViolationLog>();
    public DbSet<PublicAttemptQuestionView> PublicAttemptQuestions => Set<PublicAttemptQuestionView>();

    // M5: LearningPath
    public DbSet<StudentTopicMastery> StudentTopicMasteries => Set<StudentTopicMastery>();
    public DbSet<AiAnalysisJob> AiAnalysisJobs => Set<AiAnalysisJob>();
    public DbSet<LearningPathEntity> LearningPaths => Set<LearningPathEntity>();
    public DbSet<LearningPathItem> LearningPathItems => Set<LearningPathItem>();

    // M6: Analytics
    public DbSet<ClassTopicStat> ClassTopicStats => Set<ClassTopicStat>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasPostgresExtension("pgcrypto");
        modelBuilder.HasPostgresExtension("citext");

        // Apply all IEntityTypeConfiguration<T> from the 6 module assemblies
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(User).Assembly);
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(Subject).Assembly);
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(Topic).Assembly);
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(Quiz).Assembly);
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(LearningPathEntity).Assembly);
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(ClassTopicStat).Assembly);

        ConfigureCrossModuleForeignKeys(modelBuilder);
    }

    private static void ConfigureCrossModuleForeignKeys(ModelBuilder b)
    {
        // Classroom -> Auth / QuestionBank
        b.Entity<ClassroomClass>().HasOne<User>().WithMany().HasForeignKey(x => x.OwnerTeacherId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<ClassMember>().HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<Material>().HasOne<User>().WithMany().HasForeignKey(x => x.UploadedBy).OnDelete(DeleteBehavior.Restrict);
        b.Entity<MaterialTopic>().HasOne<Topic>().WithMany().HasForeignKey(x => x.TopicId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<Assignment>().HasOne<User>().WithMany().HasForeignKey(x => x.CreatedBy).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Assignment>().HasOne<Quiz>().WithMany().HasForeignKey(x => x.LinkedQuizId).OnDelete(DeleteBehavior.SetNull);
        b.Entity<AssignmentTopic>().HasOne<Topic>().WithMany().HasForeignKey(x => x.TopicId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<AssignmentQuestion>().HasOne<Question>().WithMany().HasForeignKey(x => x.SourceQuestionId).OnDelete(DeleteBehavior.SetNull);
        b.Entity<AssignmentQuestion>().HasOne<Topic>().WithMany().HasForeignKey(x => x.TopicId).OnDelete(DeleteBehavior.SetNull);
        b.Entity<Submission>().HasOne<User>().WithMany().HasForeignKey(x => x.StudentId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<Submission>().HasOne<User>().WithMany().HasForeignKey(x => x.GradedBy).OnDelete(DeleteBehavior.SetNull);
        b.Entity<SubmissionAnswer>().HasOne<User>().WithMany().HasForeignKey(x => x.GradedBy).OnDelete(DeleteBehavior.SetNull);

        // QuestionBank -> Classroom (Subject, Class) / Auth (User)
        b.Entity<Topic>().HasOne<Subject>().WithMany().HasForeignKey(x => x.SubjectId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Question>().HasOne<Subject>().WithMany().HasForeignKey(x => x.SubjectId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Question>().HasOne<ClassroomClass>().WithMany().HasForeignKey(x => x.ClassId).OnDelete(DeleteBehavior.SetNull);
        b.Entity<Question>().HasOne<User>().WithMany().HasForeignKey(x => x.CreatedBy).OnDelete(DeleteBehavior.Restrict);

        // Exam -> Classroom / Auth / QuestionBank
        b.Entity<Quiz>().HasOne<ClassroomClass>().WithMany().HasForeignKey(x => x.ClassId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<Quiz>().HasOne<User>().WithMany().HasForeignKey(x => x.CreatedBy).OnDelete(DeleteBehavior.Restrict);
        b.Entity<QuizQuestion>().HasOne<Question>().WithMany().HasForeignKey(x => x.QuestionId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<QuizAttempt>().HasOne<User>().WithMany().HasForeignKey(x => x.StudentId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<AttemptQuestionSnapshot>().HasOne<Question>().WithMany().HasForeignKey(x => x.SourceQuestionId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<AttemptAnswer>().HasOne<User>().WithMany().HasForeignKey(x => x.GradedBy).OnDelete(DeleteBehavior.SetNull);
        b.Entity<ExamViolationLog>().HasOne<User>().WithMany().HasForeignKey(x => x.StudentId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<ExamViolationLog>().HasOne<User>().WithMany().HasForeignKey(x => x.ReviewedBy).OnDelete(DeleteBehavior.SetNull);

        // LearningPath -> Auth / Classroom / QuestionBank / Exam
        b.Entity<StudentTopicMastery>().HasOne<User>().WithMany().HasForeignKey(x => x.StudentId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<StudentTopicMastery>().HasOne<ClassroomClass>().WithMany().HasForeignKey(x => x.ClassId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<StudentTopicMastery>().HasOne<Topic>().WithMany().HasForeignKey(x => x.TopicId).OnDelete(DeleteBehavior.Cascade);

        b.Entity<AiAnalysisJob>().HasOne<User>().WithMany().HasForeignKey(x => x.StudentId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<AiAnalysisJob>().HasOne<ClassroomClass>().WithMany().HasForeignKey(x => x.ClassId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<AiAnalysisJob>().HasOne<QuizAttempt>().WithMany().HasForeignKey(x => x.AttemptId).OnDelete(DeleteBehavior.SetNull);
        b.Entity<AiAnalysisJob>().HasOne<Submission>().WithMany().HasForeignKey(x => x.SubmissionId).OnDelete(DeleteBehavior.SetNull);

        b.Entity<LearningPathEntity>().HasOne<User>().WithMany().HasForeignKey(x => x.StudentId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<LearningPathEntity>().HasOne<ClassroomClass>().WithMany().HasForeignKey(x => x.ClassId).OnDelete(DeleteBehavior.Cascade);

        b.Entity<LearningPathItem>().HasOne<Topic>().WithMany().HasForeignKey(x => x.TopicId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<LearningPathItem>().HasOne<Material>().WithMany().HasForeignKey(x => x.TargetMaterialId).OnDelete(DeleteBehavior.SetNull);
        b.Entity<LearningPathItem>().HasOne<Quiz>().WithMany().HasForeignKey(x => x.TargetQuizId).OnDelete(DeleteBehavior.SetNull);

        // Analytics -> Classroom / QuestionBank
        b.Entity<ClassTopicStat>().HasOne<ClassroomClass>().WithMany().HasForeignKey(x => x.ClassId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<ClassTopicStat>().HasOne<Topic>().WithMany().HasForeignKey(x => x.TopicId).OnDelete(DeleteBehavior.Cascade);
    }
}
