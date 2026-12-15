using Dapper;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;

namespace Modules.Exam.Application;

internal sealed partial class ExamService
{
    public async Task<IReadOnlyList<object>> GetManualGradingQueueAsync(Guid quizId, CancellationToken ct)
    {
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);

        var rows = await conn.QueryAsync(new CommandDefinition(
            """
            SELECT aa.id AS answer_id, aa.attempt_id, qa.student_id, aqs.position, aqs.content_snapshot,
                   aqs.max_points, aqs.grading_rubric, aa.text_answer, aa.status, aa.awarded_points
            FROM attempt_answers aa
            JOIN quiz_attempts qa ON qa.id = aa.attempt_id
            JOIN attempt_question_snapshots aqs ON aqs.id = aa.snapshot_id
            WHERE qa.quiz_id = @QuizId
              AND qa.status = 'SUBMITTED'
              AND aa.status = 'NEEDS_MANUAL'
            ORDER BY qa.submitted_at ASC, aqs.position ASC;
            """,
            new { QuizId = quizId },
            cancellationToken: ct));

        return rows.ToList();
    }

    public async Task<object> GradeManualAnswerAsync(
        Guid attemptId,
        Guid answerId,
        Guid teacherId,
        GradeManualAnswerRequest req,
        CancellationToken ct)
    {
        Guid? promotedJobId = null;
        decimal newFinalScore;
        bool remainingManual;

        await using var tx = await db.Database.BeginTransactionAsync(ct);

        var ans = await db.AttemptAnswers.FirstOrDefaultAsync(a => a.Id == answerId && a.AttemptId == attemptId, ct)
                  ?? throw new NotFoundException("Attempt answer not found.");

        var snap = await db.AttemptQuestionSnapshots.AsNoTracking()
            .FirstAsync(s => s.Id == ans.SnapshotId, ct);

        var roundedPoints = Math.Round(req.AwardedPoints, 2);
        if (roundedPoints < 0 || roundedPoints > snap.MaxPoints)
            throw new BadRequestException($"awarded_points must be within [0, {snap.MaxPoints}].");

        var wasAlreadyGraded = ans.Status == "GRADED" && ans.AwardedPoints.HasValue;
        var oldPoints = ans.AwardedPoints;

        ans.AwardedPoints = roundedPoints;
        ans.IsCorrect = roundedPoints >= snap.MaxPoints;
        ans.GraderFeedback = req.Feedback?.Trim();
        ans.GradedBy = teacherId;
        ans.GradedAt = DateTimeOffset.UtcNow;
        ans.Status = "GRADED";
        ans.UpdatedAt = DateTimeOffset.UtcNow;

        await db.SaveChangesAsync(ct);

        var allAnswers = await db.AttemptAnswers.AsNoTracking()
            .Where(a => a.AttemptId == attemptId)
            .ToListAsync(ct);

        newFinalScore = Math.Round(allAnswers.Sum(a => a.AwardedPoints ?? 0m), 2);
        remainingManual = allAnswers.Any(a => a.Status is "PENDING" or "NEEDS_MANUAL");

        var attempt = await db.QuizAttempts.FirstAsync(a => a.Id == attemptId, ct);
        attempt.FinalScore = newFinalScore;
        attempt.NeedsManualGrading = remainingManual;
        attempt.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(ct);

        if (!remainingManual)
        {
            var conn = (NpgsqlConnection)db.Database.GetDbConnection();
            promotedJobId = await conn.ExecuteScalarAsync<Guid?>(new CommandDefinition(
                """
                UPDATE ai_analysis_jobs
                SET status = 'PENDING', updated_at = now()
                WHERE attempt_id = @AttemptId
                  AND status = 'WAITING_MANUAL_GRADING'
                RETURNING id;
                """,
                new { AttemptId = attemptId },
                transaction: tx.GetDbTransaction(),
                cancellationToken: ct));
        }

        await tx.CommitAsync(ct);

        if (wasAlreadyGraded)
        {
            await auditLogger.LogAsync(
                teacherId,
                "ANSWER_REGRADED",
                "ATTEMPT_ANSWER",
                answerId.ToString(),
                metadata: new { attemptId, oldPoints, newPoints = roundedPoints },
                ct: ct);
        }

        if (promotedJobId.HasValue)
        {
            var jobIdToDispatch = promotedJobId.Value;
            backgroundJobs.Enqueue<IAiAnalysisDispatcher>(d => d.DispatchJobToAiServiceAsync(jobIdToDispatch, CancellationToken.None));
        }

        return new { answerId, awardedPoints = roundedPoints, finalScore = newFinalScore, needsManualGrading = remainingManual };
    }

    public async Task<object> ReopenAttemptAsync(
        Guid attemptId,
        Guid teacherId,
        ReopenAttemptRequest req,
        CancellationToken ct)
    {
        if (req.ExtraMinutes is < 1 or > 120)
            throw new BadRequestException("extra_minutes must be between 1 and 120.");

        var attempt = await db.QuizAttempts.FirstOrDefaultAsync(a => a.Id == attemptId, ct)
                      ?? throw new NotFoundException("Attempt not found.");

        if (attempt.Status != "SUBMITTED")
            throw new BusinessRuleException("Only SUBMITTED attempts can be reopened.");

        var now = DateTimeOffset.UtcNow;
        var newDeadline = now.AddMinutes(req.ExtraMinutes);
        attempt.Status = "IN_PROGRESS";
        attempt.SubmitReason = null;
        attempt.SubmittedAt = null;
        attempt.DeadlineAt = newDeadline;
        attempt.ReopenedUntil = newDeadline;
        attempt.LastHeartbeatAt = now;
        attempt.UpdatedAt = now;

        await db.SaveChangesAsync(ct);

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);
        await conn.ExecuteAsync(new CommandDefinition(
            """
            UPDATE ai_analysis_jobs
            SET status = 'CANCELLED', updated_at = now()
            WHERE attempt_id = @AttemptId AND status IN ('WAITING_MANUAL_GRADING', 'PENDING');
            """,
            new { AttemptId = attemptId },
            cancellationToken: ct));

        var newSessionToken = await IssueExamSessionTokenAsync(attempt.StudentId, attempt.Id, ct);

        backgroundJobs.Schedule<ExamSweeperJobs>(
            j => j.AutoSubmitAttemptAsync(attemptId),
            TimeSpan.FromMinutes(req.ExtraMinutes).Add(TimeSpan.FromSeconds(5)));

        await auditLogger.LogAsync(
            teacherId,
            "ATTEMPT_REOPENED",
            "QUIZ_ATTEMPT",
            attemptId.ToString(),
            metadata: new { req.ExtraMinutes, req.Reason, newDeadline },
            ct: ct);

        return new
        {
            attemptId = attempt.Id,
            status = attempt.Status,
            deadlineAt = newDeadline,
            sessionToken = newSessionToken
        };
    }
}
