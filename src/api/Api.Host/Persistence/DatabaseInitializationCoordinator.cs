using System.Collections.Concurrent;
using Npgsql;

namespace Api.Host.Persistence;

/// <summary>
/// Serializes EF Core migrations and Hangfire PostgreSQL schema initialization across
/// concurrent threads and processes targeting the same database via PostgreSQL advisory locks.
/// </summary>
internal static class DatabaseInitializationCoordinator
{
    private const long EfMigrationLockId = 5_348_001_001L;
    private const long HangfireSchemaLockId = 5_348_001_002L;

    private static readonly ConcurrentDictionary<string, SemaphoreSlim> ProcessLocks = new(StringComparer.Ordinal);

    public static Task RunWithMigrationLockAsync(
        string connectionString,
        Func<CancellationToken, Task> action,
        CancellationToken ct = default) =>
        RunWithAdvisoryLockAsync(connectionString, EfMigrationLockId, action, ct);

    public static Task RunWithHangfireInitLockAsync(
        string connectionString,
        Func<CancellationToken, Task> action,
        CancellationToken ct = default) =>
        RunWithAdvisoryLockAsync(connectionString, HangfireSchemaLockId, action, ct);

    private static async Task RunWithAdvisoryLockAsync(
        string connectionString,
        long lockId,
        Func<CancellationToken, Task> action,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(connectionString))
            throw new InvalidOperationException("Missing ConnectionStrings:DefaultConnection.");

        var semaphore = ProcessLocks.GetOrAdd(BuildProcessLockKey(connectionString, lockId), _ => new SemaphoreSlim(1, 1));
        await semaphore.WaitAsync(ct);
        try
        {
            await using var lockConn = new NpgsqlConnection(connectionString);
            await lockConn.OpenAsync(ct);

            await using (var lockCmd = lockConn.CreateCommand())
            {
                lockCmd.CommandText = "SELECT pg_advisory_lock(@lockId);";
                lockCmd.Parameters.AddWithValue("lockId", lockId);
                await lockCmd.ExecuteNonQueryAsync(ct);
            }

            try
            {
                await action(ct);
            }
            finally
            {
                if (lockConn.State == System.Data.ConnectionState.Open)
                {
                    try
                    {
                        await using var unlockCmd = lockConn.CreateCommand();
                        unlockCmd.CommandText = "SELECT pg_advisory_unlock(@lockId);";
                        unlockCmd.Parameters.AddWithValue("lockId", lockId);
                        await unlockCmd.ExecuteNonQueryAsync(CancellationToken.None);
                    }
                    catch
                    {
                        // Closing/disposing lockConn releases the session-level advisory lock automatically.
                    }
                }
            }
        }
        finally
        {
            semaphore.Release();
        }
    }

    private static string BuildProcessLockKey(string connectionString, long lockId)
    {
        var csb = new NpgsqlConnectionStringBuilder(connectionString);
        return $"{csb.Host?.Trim().ToLowerInvariant()}|{csb.Port}|{csb.Database?.Trim()}|{lockId}";
    }
}
