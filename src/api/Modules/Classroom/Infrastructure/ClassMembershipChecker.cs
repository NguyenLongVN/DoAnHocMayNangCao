using Dapper;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Shared.Kernel.Authorization;

namespace Modules.Classroom.Infrastructure;

/// <summary>
/// Anti-IDOR membership resolver: always resolves class_id from DB for child resources,
/// then checks class_members (status = 'ACTIVE' AND role IN allowedRoles).
/// </summary>
internal sealed class ClassMembershipChecker(IConfiguration configuration) : IClassMembershipChecker
{
    public async Task<bool> HasActiveClassRoleAsync(
        Guid userId,
        ClassResourceType resourceType,
        Guid? guidResourceId,
        long? longResourceId,
        IReadOnlyCollection<string> allowedRoles,
        CancellationToken cancellationToken = default)
    {
        var connString = configuration.GetConnectionString("DefaultConnection");
        if (string.IsNullOrWhiteSpace(connString))
            return false;

        await using var conn = new NpgsqlConnection(connString);
        await conn.OpenAsync(cancellationToken);

        var sql = resourceType switch
        {
            ClassResourceType.Class => """
                SELECT EXISTS (
                    SELECT 1 FROM class_members
                    WHERE class_id = @GuidId
                      AND user_id = @UserId
                      AND status = 'ACTIVE'
                      AND role = ANY(@AllowedRoles)
                );
                """,
            ClassResourceType.Assignment => """
                SELECT EXISTS (
                    SELECT 1 FROM assignments a
                    JOIN class_members cm ON cm.class_id = a.class_id
                    WHERE a.id = @GuidId
                      AND cm.user_id = @UserId
                      AND cm.status = 'ACTIVE'
                      AND cm.role = ANY(@AllowedRoles)
                );
                """,
            ClassResourceType.Submission => """
                SELECT EXISTS (
                    SELECT 1 FROM submissions s
                    JOIN assignments a ON a.id = s.assignment_id
                    JOIN class_members cm ON cm.class_id = a.class_id
                    WHERE s.id = @GuidId
                      AND cm.user_id = @UserId
                      AND cm.status = 'ACTIVE'
                      AND cm.role = ANY(@AllowedRoles)
                );
                """,
            ClassResourceType.Material => """
                SELECT EXISTS (
                    SELECT 1 FROM materials m
                    JOIN class_members cm ON cm.class_id = m.class_id
                    WHERE m.id = @GuidId
                      AND cm.user_id = @UserId
                      AND cm.status = 'ACTIVE'
                      AND cm.role = ANY(@AllowedRoles)
                );
                """,
            ClassResourceType.Quiz => """
                SELECT EXISTS (
                    SELECT 1 FROM quizzes q
                    JOIN class_members cm ON cm.class_id = q.class_id
                    WHERE q.id = @GuidId
                      AND cm.user_id = @UserId
                      AND cm.status = 'ACTIVE'
                      AND cm.role = ANY(@AllowedRoles)
                );
                """,
            ClassResourceType.QuizAttempt => """
                SELECT EXISTS (
                    SELECT 1 FROM quiz_attempts qa
                    JOIN quizzes q ON q.id = qa.quiz_id
                    JOIN class_members cm ON cm.class_id = q.class_id
                    WHERE qa.id = @GuidId
                      AND cm.user_id = @UserId
                      AND cm.status = 'ACTIVE'
                      AND cm.role = ANY(@AllowedRoles)
                );
                """,
            ClassResourceType.LearningPath => """
                SELECT EXISTS (
                    SELECT 1 FROM learning_paths lp
                    JOIN class_members cm ON cm.class_id = lp.class_id
                    WHERE lp.id = @GuidId
                      AND cm.user_id = @UserId
                      AND cm.status = 'ACTIVE'
                      AND cm.role = ANY(@AllowedRoles)
                );
                """,
            ClassResourceType.LearningPathItem => """
                SELECT EXISTS (
                    SELECT 1 FROM learning_path_items lpi
                    JOIN learning_paths lp ON lp.id = lpi.learning_path_id
                    JOIN class_members cm ON cm.class_id = lp.class_id
                    WHERE lpi.id = @GuidId
                      AND cm.user_id = @UserId
                      AND cm.status = 'ACTIVE'
                      AND cm.role = ANY(@AllowedRoles)
                );
                """,
            ClassResourceType.AttemptAnswer => """
                SELECT EXISTS (
                    SELECT 1 FROM attempt_answers aa
                    JOIN quiz_attempts qa ON qa.id = aa.attempt_id
                    JOIN quizzes q ON q.id = qa.quiz_id
                    JOIN class_members cm ON cm.class_id = q.class_id
                    WHERE aa.id = @GuidId
                      AND cm.user_id = @UserId
                      AND cm.status = 'ACTIVE'
                      AND cm.role = ANY(@AllowedRoles)
                );
                """,
            ClassResourceType.ViolationLog => """
                SELECT EXISTS (
                    SELECT 1 FROM exam_violation_logs evl
                    JOIN quiz_attempts qa ON qa.id = evl.attempt_id
                    JOIN quizzes q ON q.id = qa.quiz_id
                    JOIN class_members cm ON cm.class_id = q.class_id
                    WHERE evl.id = @LongId
                      AND cm.user_id = @UserId
                      AND cm.status = 'ACTIVE'
                      AND cm.role = ANY(@AllowedRoles)
                );
                """,
            _ => throw new ArgumentOutOfRangeException(nameof(resourceType), resourceType, null)
        };

        var cmd = new CommandDefinition(
            sql,
            new
            {
                GuidId = guidResourceId,
                LongId = longResourceId,
                UserId = userId,
                AllowedRoles = allowedRoles.ToArray()
            },
            cancellationToken: cancellationToken);

        return await conn.ExecuteScalarAsync<bool>(cmd);
    }

    public async Task<bool> IsActiveTeacherAsync(
        Guid userId,
        Guid? subjectId = null,
        CancellationToken cancellationToken = default)
    {
        var connString = configuration.GetConnectionString("DefaultConnection");
        if (string.IsNullOrWhiteSpace(connString))
            return false;

        await using var conn = new NpgsqlConnection(connString);
        await conn.OpenAsync(cancellationToken);

        const string sql = """
            SELECT EXISTS (
                SELECT 1
                FROM class_members cm
                JOIN classes c ON c.id = cm.class_id
                WHERE cm.user_id = @UserId
                  AND cm.role = 'TEACHER'
                  AND cm.status = 'ACTIVE'
                  AND c.status = 'ACTIVE'
                  AND (@SubjectId IS NULL OR c.subject_id = @SubjectId)
            );
            """;

        return await conn.ExecuteScalarAsync<bool>(new CommandDefinition(
            sql,
            new { UserId = userId, SubjectId = subjectId },
            cancellationToken: cancellationToken));
    }

    public async Task<bool> CanReadSubjectAsync(
        Guid userId,
        Guid subjectId,
        CancellationToken cancellationToken = default)
    {
        var connString = configuration.GetConnectionString("DefaultConnection");
        if (string.IsNullOrWhiteSpace(connString))
            return false;

        await using var conn = new NpgsqlConnection(connString);
        await conn.OpenAsync(cancellationToken);

        const string sql = """
            SELECT EXISTS (
                SELECT 1
                FROM class_members cm
                JOIN classes c ON c.id = cm.class_id
                WHERE cm.user_id = @UserId
                  AND cm.role = 'TEACHER'
                  AND cm.status = 'ACTIVE'
                  AND c.status IN ('ACTIVE', 'ARCHIVED')
                  AND c.subject_id = @SubjectId
            );
            """;

        return await conn.ExecuteScalarAsync<bool>(new CommandDefinition(
            sql,
            new { UserId = userId, SubjectId = subjectId },
            cancellationToken: cancellationToken));
    }

    public async Task<bool> IsClassArchivedAsync(
        ClassResourceType resourceType,
        Guid? guidResourceId,
        long? longResourceId,
        CancellationToken cancellationToken = default)
    {
        var connString = configuration.GetConnectionString("DefaultConnection");
        if (string.IsNullOrWhiteSpace(connString))
            return false;

        await using var conn = new NpgsqlConnection(connString);
        await conn.OpenAsync(cancellationToken);

        var sql = resourceType switch
        {
            ClassResourceType.Class => """
                SELECT EXISTS (
                    SELECT 1 FROM classes WHERE id = @GuidId AND status = 'ARCHIVED'
                );
                """,
            ClassResourceType.Assignment => """
                SELECT EXISTS (
                    SELECT 1 FROM assignments a
                    JOIN classes c ON c.id = a.class_id
                    WHERE a.id = @GuidId AND c.status = 'ARCHIVED'
                );
                """,
            ClassResourceType.Submission => """
                SELECT EXISTS (
                    SELECT 1 FROM submissions s
                    JOIN assignments a ON a.id = s.assignment_id
                    JOIN classes c ON c.id = a.class_id
                    WHERE s.id = @GuidId AND c.status = 'ARCHIVED'
                );
                """,
            ClassResourceType.Material => """
                SELECT EXISTS (
                    SELECT 1 FROM materials m
                    JOIN classes c ON c.id = m.class_id
                    WHERE m.id = @GuidId AND c.status = 'ARCHIVED'
                );
                """,
            ClassResourceType.Quiz => """
                SELECT EXISTS (
                    SELECT 1 FROM quizzes q
                    JOIN classes c ON c.id = q.class_id
                    WHERE q.id = @GuidId AND c.status = 'ARCHIVED'
                );
                """,
            ClassResourceType.QuizAttempt => """
                SELECT EXISTS (
                    SELECT 1 FROM quiz_attempts qa
                    JOIN quizzes q ON q.id = qa.quiz_id
                    JOIN classes c ON c.id = q.class_id
                    WHERE qa.id = @GuidId AND c.status = 'ARCHIVED'
                );
                """,
            ClassResourceType.LearningPath => """
                SELECT EXISTS (
                    SELECT 1 FROM learning_paths lp
                    JOIN classes c ON c.id = lp.class_id
                    WHERE lp.id = @GuidId AND c.status = 'ARCHIVED'
                );
                """,
            ClassResourceType.LearningPathItem => """
                SELECT EXISTS (
                    SELECT 1 FROM learning_path_items lpi
                    JOIN learning_paths lp ON lp.id = lpi.learning_path_id
                    JOIN classes c ON c.id = lp.class_id
                    WHERE lpi.id = @GuidId AND c.status = 'ARCHIVED'
                );
                """,
            ClassResourceType.AttemptAnswer => """
                SELECT EXISTS (
                    SELECT 1 FROM attempt_answers aa
                    JOIN quiz_attempts qa ON qa.id = aa.attempt_id
                    JOIN quizzes q ON q.id = qa.quiz_id
                    JOIN classes c ON c.id = q.class_id
                    WHERE aa.id = @GuidId AND c.status = 'ARCHIVED'
                );
                """,
            ClassResourceType.ViolationLog => """
                SELECT EXISTS (
                    SELECT 1 FROM exam_violation_logs evl
                    JOIN quiz_attempts qa ON qa.id = evl.attempt_id
                    JOIN quizzes q ON q.id = qa.quiz_id
                    JOIN classes c ON c.id = q.class_id
                    WHERE evl.id = @LongId AND c.status = 'ARCHIVED'
                );
                """,
            _ => throw new ArgumentOutOfRangeException(nameof(resourceType), resourceType, null)
        };

        return await conn.ExecuteScalarAsync<bool>(new CommandDefinition(
            sql,
            new { GuidId = guidResourceId, LongId = longResourceId },
            cancellationToken: cancellationToken));
    }
}
