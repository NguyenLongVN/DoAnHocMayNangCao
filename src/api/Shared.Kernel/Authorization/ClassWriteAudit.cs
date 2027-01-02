using Microsoft.EntityFrameworkCore;

namespace Shared.Kernel.Authorization;

public static class ClassWriteAudit
{
    // Save the change and its audit row atomically, also inside an existing clone/grade transaction.
    public static async Task<bool> SaveClassWriteAsync(this DbContext db, Guid actorId, Guid classId,
        string action, string entityType, Guid entityId, CancellationToken ct, Guid? sourceClassId = null,
        object? details = null)
    {
        await using var tx = db.Database.CurrentTransaction is null
            ? await db.Database.BeginTransactionAsync(ct) : null;
        await db.SaveChangesAsync(ct);
        var recorded = await db.AuditClassWriteAsync(actorId, classId, action, entityType, entityId, ct,
            sourceClassId, details);
        if (tx is not null) await tx.CommitAsync(ct);
        return recorded;
    }

    public static async Task<bool> AuditClassWriteAsync(this DbContext db, Guid actorId, Guid classId,
        string action, string entityType, Guid entityId, CancellationToken ct, Guid? sourceClassId = null,
        object? details = null)
    {
        var context = System.Text.Json.JsonSerializer.Serialize(new { adminId = actorId, classId, sourceClassId, details });
        var count = await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, metadata)
            SELECT actor.id, {action}, {entityType}, {entityId.ToString()},
                   {context}::jsonb || jsonb_build_object('ownerTeacherId', c.owner_teacher_id)
            FROM classes c JOIN users actor ON actor.id = {actorId}
            LEFT JOIN classes source ON source.id = {sourceClassId}::uuid
            WHERE c.id = {classId} AND actor.sys_role = 'ADMIN'
              AND (c.owner_teacher_id <> actor.id OR source.owner_teacher_id <> actor.id)
            """, ct);
        return count == 1;
    }
}
