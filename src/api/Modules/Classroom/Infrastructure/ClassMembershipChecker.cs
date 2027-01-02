using Dapper;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Shared.Kernel.Authorization;

namespace Modules.Classroom.Infrastructure;

/// <summary>Resolve the owning class from persisted resources before evaluating permissions.</summary>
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

        var sql = $"""
            SELECT EXISTS (
                SELECT 1 FROM classes c WHERE c.id = ({ClassIdSql(resourceType)}) AND (
                  (@CanTeach AND {ClassAccess.CanManage})
                  OR (@CanStudy AND EXISTS (
                      SELECT 1 FROM class_members cm JOIN users u ON u.id = cm.user_id
                      WHERE cm.class_id = c.id AND cm.user_id = @UserId AND cm.status = 'ACTIVE'
                        AND cm.role = 'STUDENT' AND u.sys_role = 'STUDENT' AND u.status = 'ACTIVE'))
                )
            )
            """;

        var cmd = new CommandDefinition(
            sql,
            new
            {
                GuidId = guidResourceId,
                LongId = longResourceId,
                UserId = userId,
                CanTeach = allowedRoles.Contains(ClassRoles.Teacher),
                CanStudy = allowedRoles.Contains(ClassRoles.Student)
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

        var sql = $"SELECT EXISTS (SELECT 1 FROM classes WHERE id = ({ClassIdSql(resourceType)}) AND status = 'ARCHIVED')";

        return await conn.ExecuteScalarAsync<bool>(new CommandDefinition(
            sql,
            new { GuidId = guidResourceId, LongId = longResourceId },
            cancellationToken: cancellationToken));
    }

    private static string ClassIdSql(ClassResourceType type) => type switch
    {
        ClassResourceType.Class => "SELECT @GuidId",
        ClassResourceType.Material => "SELECT class_id FROM materials WHERE id = @GuidId",
        ClassResourceType.Assignment => "SELECT class_id FROM assignments WHERE id = @GuidId",
        ClassResourceType.Submission => "SELECT a.class_id FROM submissions s JOIN assignments a ON a.id = s.assignment_id WHERE s.id = @GuidId",
        ClassResourceType.Quiz => "SELECT class_id FROM quizzes WHERE id = @GuidId",
        ClassResourceType.QuizAttempt => "SELECT q.class_id FROM quiz_attempts qa JOIN quizzes q ON q.id = qa.quiz_id WHERE qa.id = @GuidId",
        ClassResourceType.AttemptAnswer => "SELECT q.class_id FROM attempt_answers aa JOIN quiz_attempts qa ON qa.id = aa.attempt_id JOIN quizzes q ON q.id = qa.quiz_id WHERE aa.id = @GuidId",
        ClassResourceType.ViolationLog => "SELECT q.class_id FROM exam_violation_logs v JOIN quiz_attempts qa ON qa.id = v.attempt_id JOIN quizzes q ON q.id = qa.quiz_id WHERE v.id = @LongId",
        ClassResourceType.LearningPath => "SELECT class_id FROM learning_paths WHERE id = @GuidId",
        ClassResourceType.LearningPathItem => "SELECT lp.class_id FROM learning_path_items i JOIN learning_paths lp ON lp.id = i.learning_path_id WHERE i.id = @GuidId",
        _ => throw new ArgumentOutOfRangeException(nameof(type))
    };
}
