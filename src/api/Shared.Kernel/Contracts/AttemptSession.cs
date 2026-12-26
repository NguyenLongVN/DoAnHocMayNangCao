using System.Data.Common;
using System.Security.Cryptography;
using System.Text;
using Dapper;

namespace Shared.Kernel.Contracts;

public static class AttemptSession
{
    // A separate statement after the lock sees the preceding transaction's commit.
    public static async Task<int> NextNumberAsync(DbConnection connection, DbTransaction transaction,
        Guid quizId, Guid studentId, CancellationToken ct)
    {
        await connection.ExecuteAsync(new CommandDefinition(
            "SELECT pg_advisory_xact_lock(hashtextextended(@Key, 0));",
            new { Key = $"attempt:{quizId}:{studentId}" }, transaction, cancellationToken: ct));
        return await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT COALESCE(MAX(attempt_number), 0) + 1 FROM quiz_attempts WHERE quiz_id = @QuizId AND student_id = @StudentId;",
            new { quizId, studentId }, transaction, cancellationToken: ct));
    }

    // Practice is resumable by its owner and never replaces the graded Redis session.
    public static string PracticeToken(Guid studentId, Guid attemptId, string signingKey) =>
        Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(signingKey),
            Encoding.UTF8.GetBytes($"practice:{studentId}:{attemptId}")));
}
