using Shared.Kernel.Authorization;
using System.Text.Json;
using Dapper;
using Microsoft.EntityFrameworkCore;
using Modules.Exam.Domain;
using Modules.Exam.Infrastructure;
using Npgsql;
using Shared.Kernel.Exceptions;

namespace Modules.Exam.Application;

public sealed record TeacherExamsSummaryDto(
    int TotalExams,
    int DraftCount,
    int PublishedCount,
    int ClosedCount,
    int ProctoredCount,
    int ExamAssignmentCount);

public sealed record TeacherExamClassDto(
    Guid ClassId,
    string ClassName,
    Guid SubjectId,
    string SubjectName,
    string Status);

public sealed record TeacherExamItemDto(
    Guid Id,
    string Kind,
    string Title,
    Guid ClassId,
    string ClassName,
    string ClassStatus,
    Guid SubjectId,
    string SubjectName,
    string Status,
    int? DurationMinutes,
    decimal MaxScore,
    int QuestionCount,
    int AttemptOrSubmissionCount,
    DateTimeOffset? OpenAt,
    DateTimeOffset? CloseAt,
    DateTimeOffset UpdatedAt,
    string EditUrl,
    string MonitorUrl,
    bool HasSupervision = false,
    bool HasPassword = false);

public sealed record StudentAttemptSummaryDto(
    Guid Id,
    int AttemptNumber,
    DateTimeOffset? SubmittedAt);

public sealed record ScopedQuizListItemDto(
    Guid Id,
    Guid ClassId,
    string ClassName,
    string ClassStatus,
    Guid SubjectId,
    string SubjectName,
    Guid CreatedBy,
    string Title,
    string? Description,
    string Status,
    string SelectionMode,
    decimal MaxScore,
    int? DurationMinutes,
    int? MaxAttempts,
    DateTimeOffset? OpenAt,
    DateTimeOffset? CloseAt,
    bool StrictClose,
    int RowVersion,
    bool HasSupervision,
    bool HasPassword,
    int QuestionCount,
    int AttemptCount,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    string EditUrl,
    string MonitorUrl,
    StudentAttemptSummaryDto? LatestAttempt = null,
    Guid? ActiveAttemptId = null);

public sealed record TeacherExamsResponseDto(
    TeacherExamsSummaryDto Summary,
    IReadOnlyList<TeacherExamClassDto> Classes,
    IReadOnlyList<TeacherExamItemDto> Items);

internal sealed class TeacherExamsService(ExamDbContext db)
{
    public async Task<TeacherExamsResponseDto> GetExamsAsync(
        Guid actorUserId,
        Guid? classId,
        bool? hasSupervision,
        string? rawKind,
        string? rawStatus,
        string? searchQuery,
        CancellationToken ct)
    {
        var kindFilter = NormalizeKindFilter(rawKind);
        var statusFilter = NormalizeStatusFilter(rawStatus);
        var qFilter = string.IsNullOrWhiteSpace(searchQuery) ? null : searchQuery.Trim();

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open)
            await conn.OpenAsync(ct);

        const string classScopeWhere = ClassAccess.CanManage;

        if (classId.HasValue)
        {
            var classCheck = await conn.QuerySingleOrDefaultAsync<(bool Exists, bool IsTeacher)>(new CommandDefinition(
                $"""
                SELECT TRUE AS Exists,
                       ({classScopeWhere}) AS IsTeacher
                FROM classes c
                WHERE c.id = @ClassId
                LIMIT 1;
                """,
                new { ClassId = classId.Value, UserId = actorUserId },
                cancellationToken: ct));

            if (!classCheck.Exists)
                throw new NotFoundException("Không tìm thấy lớp học.");
            if (!classCheck.IsTeacher)
                throw new ForbiddenException("Bạn không có quyền truy cập đề thi của lớp này.");
        }

        var classes = (await conn.QueryAsync<TeacherExamClassDto>(new CommandDefinition(
            $"""
            SELECT c.id AS ClassId,
                   c.name AS ClassName,
                   s.id AS SubjectId,
                   s.name AS SubjectName,
                   c.status AS Status
            FROM classes c
            JOIN subjects s ON s.id = c.subject_id
            WHERE {classScopeWhere}
            ORDER BY CASE WHEN c.status = 'ACTIVE' THEN 0 ELSE 1 END,
                     c.created_at DESC;
            """,
            new { UserId = actorUserId },
            cancellationToken: ct))).ToList();

        var quizRows = (await conn.QueryAsync<QuizAggregateRow>(new CommandDefinition(
            $"""
            SELECT q.id AS Id,
                   q.title AS Title,
                   c.id AS ClassId,
                   c.name AS ClassName,
                   c.status AS ClassStatus,
                   s.id AS SubjectId,
                   s.name AS SubjectName,
                   q.status AS Status,
                   q.selection_mode AS SelectionMode,
                   (q.require_fullscreen OR q.track_focus_loss OR q.block_clipboard
                       OR q.detect_dev_tools OR q.track_resize_anomaly OR q.prevent_screenshot) AS HasSupervision,
                   (q.access_password_hash IS NOT NULL) AS HasPassword,
                   q.matrix AS MatrixJson,
                   q.duration_minutes AS DurationMinutes,
                   q.max_score AS MaxScore,
                   q.open_at AS OpenAt,
                   q.close_at AS CloseAt,
                   COALESCE(q.updated_at, q.created_at) AS UpdatedAt,
                   (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id)::int AS ManualQuestionCount,
                   (SELECT COUNT(*) FROM quiz_attempts qa
                    WHERE qa.quiz_id = q.id
                      AND qa.attempt_mode = 'GRADED'
                      AND qa.status = 'SUBMITTED')::int AS AttemptCount
            FROM quizzes q
            JOIN classes c ON c.id = q.class_id
            JOIN subjects s ON s.id = c.subject_id
            WHERE q.purpose = 'EXAM'
              AND {classScopeWhere};
            """,
            new { UserId = actorUserId },
            cancellationToken: ct))).ToList();

        var assignmentRows = (await conn.QueryAsync<AssignmentExamRow>(new CommandDefinition(
            $"""
            SELECT a.id AS Id,
                   a.title AS Title,
                   c.id AS ClassId,
                   c.name AS ClassName,
                   c.status AS ClassStatus,
                   s.id AS SubjectId,
                   s.name AS SubjectName,
                   a.status AS Status,
                   a.max_score AS MaxScore,
                   a.open_at AS OpenAt,
                   COALESCE(a.close_at, a.due_at) AS CloseAt,
                   COALESCE(a.updated_at, a.created_at) AS UpdatedAt,
                   (SELECT COUNT(*) FROM assignment_questions aq
                    WHERE aq.assignment_id = a.id
                      AND aq.is_active = TRUE)::int AS QuestionCount,
                   (SELECT COUNT(*) FROM submissions sub
                    WHERE sub.assignment_id = a.id
                      AND sub.status IN ('SUBMITTED', 'LATE', 'GRADED'))::int AS SubmissionCount
            FROM assignments a
            JOIN classes c ON c.id = a.class_id
            JOIN subjects s ON s.id = c.subject_id
            WHERE a.is_active = TRUE
              AND a.assignment_type = 'EXAM'
              AND {classScopeWhere};
            """,
            new { UserId = actorUserId },
            cancellationToken: ct))).ToList();

        var allItems = new List<TeacherExamItemDto>(quizRows.Count + assignmentRows.Count);

        foreach (var q in quizRows)
        {
            var qCount = string.Equals(q.SelectionMode, "MATRIX", StringComparison.OrdinalIgnoreCase)
                ? CountMatrixQuestions(q.MatrixJson)
                : q.ManualQuestionCount;

            allItems.Add(new TeacherExamItemDto(
                Id: q.Id,
                Kind: "PROCTORED",
                HasSupervision: q.HasSupervision,
                HasPassword: q.HasPassword,
                Title: q.Title,
                ClassId: q.ClassId,
                ClassName: q.ClassName,
                ClassStatus: q.ClassStatus,
                SubjectId: q.SubjectId,
                SubjectName: q.SubjectName,
                Status: q.Status,
                DurationMinutes: q.DurationMinutes,
                MaxScore: q.MaxScore,
                QuestionCount: qCount,
                AttemptOrSubmissionCount: q.AttemptCount,
                OpenAt: q.OpenAt,
                CloseAt: q.CloseAt,
                UpdatedAt: q.UpdatedAt,
                EditUrl: $"/quizzes/{q.Id}/manage?classId={q.ClassId}&subjectId={q.SubjectId}",
                MonitorUrl: $"/classes/{q.ClassId}/dashboard?quizId={q.Id}"));
        }

        foreach (var a in assignmentRows)
        {
            allItems.Add(new TeacherExamItemDto(
                Id: a.Id,
                Kind: "EXAM_ASSIGNMENT",
                Title: a.Title,
                ClassId: a.ClassId,
                ClassName: a.ClassName,
                ClassStatus: a.ClassStatus,
                SubjectId: a.SubjectId,
                SubjectName: a.SubjectName,
                Status: a.Status,
                DurationMinutes: null,
                MaxScore: a.MaxScore,
                QuestionCount: a.QuestionCount,
                AttemptOrSubmissionCount: a.SubmissionCount,
                OpenAt: a.OpenAt,
                CloseAt: a.CloseAt,
                UpdatedAt: a.UpdatedAt,
                EditUrl: $"/exams/{a.Id}/manage",
                MonitorUrl: $"/exams/{a.Id}/manage?panel=grading"));
        }

        // Compute KPI summary for accessible exams (scoped by classId if selected, before status/kind/search filters)
        var summaryScope = classId.HasValue
            ? allItems.Where(x => x.ClassId == classId.Value).ToList()
            : allItems;

        var summary = new TeacherExamsSummaryDto(
            TotalExams: summaryScope.Count,
            DraftCount: summaryScope.Count(x => x.Status == "DRAFT"),
            PublishedCount: summaryScope.Count(x => x.Status == "PUBLISHED"),
            ClosedCount: summaryScope.Count(x => x.Status == "CLOSED"),
            ProctoredCount: summaryScope.Count(x => x.Kind == "PROCTORED"),
            ExamAssignmentCount: summaryScope.Count(x => x.Kind == "EXAM_ASSIGNMENT"));

        IEnumerable<TeacherExamItemDto> filtered = allItems;
        if (classId.HasValue)
            filtered = filtered.Where(x => x.ClassId == classId.Value);
        if (hasSupervision.HasValue)
            filtered = filtered.Where(x => x.HasSupervision == hasSupervision.Value);
        if (kindFilter is not null)
            filtered = filtered.Where(x => string.Equals(x.Kind, kindFilter, StringComparison.OrdinalIgnoreCase));
        if (statusFilter is not null)
            filtered = filtered.Where(x => string.Equals(x.Status, statusFilter, StringComparison.OrdinalIgnoreCase));
        if (qFilter is not null)
            filtered = filtered.Where(x => x.Title.Contains(qFilter, StringComparison.OrdinalIgnoreCase));

        var orderedItems = filtered
            .OrderByDescending(x => x.UpdatedAt)
            .ThenBy(x => x.Title, StringComparer.OrdinalIgnoreCase)
            .ToList();

        return new TeacherExamsResponseDto(summary, classes, orderedItems);
    }

    public async Task<IReadOnlyList<ScopedQuizListItemDto>> GetQuizzesAsync(
        Guid actorUserId,
        string? sysRole,
        Guid? classId,
        string? rawStatus,
        string? searchQuery,
        CancellationToken ct)
    {
        var statusFilter = NormalizeStatusFilter(rawStatus);
        var qFilter = string.IsNullOrWhiteSpace(searchQuery) ? null : searchQuery.Trim();
        var isEducator = string.Equals(sysRole, "TEACHER", StringComparison.OrdinalIgnoreCase)
            || string.Equals(sysRole, "ADMIN", StringComparison.OrdinalIgnoreCase);

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open)
            await conn.OpenAsync(ct);

        if (isEducator)
        {
            const string teacherScopeWhere = ClassAccess.CanManage;

            if (classId.HasValue)
            {
                var check = await conn.QuerySingleOrDefaultAsync<(bool Exists, bool IsTeacher)>(new CommandDefinition(
                    $"""
                    SELECT TRUE AS Exists, ({teacherScopeWhere}) AS IsTeacher
                    FROM classes c
                    WHERE c.id = @ClassId
                    LIMIT 1;
                    """,
                    new { ClassId = classId.Value, UserId = actorUserId },
                    cancellationToken: ct));

                if (!check.Exists)
                    throw new NotFoundException("Không tìm thấy lớp học.");
                if (!check.IsTeacher)
                    throw new ForbiddenException("Bạn không có quyền truy cập đề thi của lớp này.");
            }

            var rows = (await conn.QueryAsync<ScopedQuizQueryRow>(new CommandDefinition(
                $"""
                SELECT q.id AS Id,
                       q.class_id AS ClassId,
                       c.name AS ClassName,
                       c.status AS ClassStatus,
                       s.id AS SubjectId,
                       s.name AS SubjectName,
                       q.created_by AS CreatedBy,
                       q.title AS Title,
                       q.description AS Description,
                       q.status AS Status,
                       q.selection_mode AS SelectionMode,
                       q.matrix AS MatrixJson,
                       q.max_score AS MaxScore,
                       q.duration_minutes AS DurationMinutes,
                       q.max_attempts AS MaxAttempts,
                       q.open_at AS OpenAt,
                       q.close_at AS CloseAt,
                       q.strict_close AS StrictClose,
                       q.row_version AS RowVersion,
                       (q.require_fullscreen OR q.track_focus_loss OR q.block_clipboard
                           OR q.detect_dev_tools OR q.track_resize_anomaly OR q.prevent_screenshot) AS HasSupervision,
                       (q.access_password_hash IS NOT NULL) AS HasPassword,
                       q.created_at AS CreatedAt,
                       COALESCE(q.updated_at, q.created_at) AS UpdatedAt,
                       (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id)::int AS ManualQuestionCount,
                       (SELECT COUNT(*) FROM quiz_attempts qa
                        WHERE qa.quiz_id = q.id
                          AND qa.attempt_mode = 'GRADED'
                          AND qa.status = 'SUBMITTED')::int AS AttemptCount
                FROM quizzes q
                JOIN classes c ON c.id = q.class_id
                JOIN subjects s ON s.id = c.subject_id
                WHERE q.purpose = 'EXAM'
                  AND {teacherScopeWhere}
                  AND (@ClassId IS NULL OR q.class_id = @ClassId)
                  AND (@Status IS NULL OR q.status = @Status)
                  AND (@Search IS NULL OR q.title ILIKE '%' || @Search || '%')
                ORDER BY COALESCE(q.updated_at, q.created_at) DESC, q.title ASC;
                """,
                new { UserId = actorUserId, ClassId = classId, Status = statusFilter, Search = qFilter },
                cancellationToken: ct))).ToList();

            return rows.Select(r => new ScopedQuizListItemDto(
                Id: r.Id,
                ClassId: r.ClassId,
                ClassName: r.ClassName,
                ClassStatus: r.ClassStatus,
                SubjectId: r.SubjectId,
                SubjectName: r.SubjectName,
                CreatedBy: r.CreatedBy,
                Title: r.Title,
                Description: r.Description,
                Status: r.Status,
                SelectionMode: r.SelectionMode,
                MaxScore: r.MaxScore,
                DurationMinutes: r.DurationMinutes,
                MaxAttempts: r.MaxAttempts,
                OpenAt: r.OpenAt,
                CloseAt: r.CloseAt,
                StrictClose: r.StrictClose,
                RowVersion: r.RowVersion,
                HasSupervision: r.HasSupervision,
                HasPassword: r.HasPassword,
                QuestionCount: string.Equals(r.SelectionMode, "MATRIX", StringComparison.OrdinalIgnoreCase)
                    ? CountMatrixQuestions(r.MatrixJson)
                    : r.ManualQuestionCount,
                AttemptCount: r.AttemptCount,
                CreatedAt: r.CreatedAt,
                UpdatedAt: r.UpdatedAt,
                EditUrl: $"/quizzes/{r.Id}/manage?classId={r.ClassId}&subjectId={r.SubjectId}",
                MonitorUrl: $"/classes/{r.ClassId}/dashboard?quizId={r.Id}")).ToList();
        }

        // STUDENT view: only PUBLISHED / CLOSED quizzes in ACTIVE classes where caller is ACTIVE member
        if (classId.HasValue)
        {
            var memberCheck = await conn.QuerySingleOrDefaultAsync<(bool Exists, string? ClassStatus, bool IsMember)>(new CommandDefinition(
                """
                SELECT TRUE AS Exists,
                       c.status AS ClassStatus,
                       EXISTS (
                           SELECT 1 FROM class_members cm
                           WHERE cm.class_id = c.id
                             AND cm.user_id = @UserId
                             AND cm.role = 'STUDENT'
                             AND cm.status = 'ACTIVE'
                       ) AS IsMember
                FROM classes c
                WHERE c.id = @ClassId
                LIMIT 1;
                """,
                new { ClassId = classId.Value, UserId = actorUserId },
                cancellationToken: ct));

            if (!memberCheck.Exists)
                throw new NotFoundException("Không tìm thấy lớp học.");
            if (!memberCheck.IsMember || !string.Equals(memberCheck.ClassStatus, "ACTIVE", StringComparison.OrdinalIgnoreCase))
                throw new ForbiddenException("Bạn không phải thành viên đang hoạt động của lớp học này.");
        }

        if (string.Equals(statusFilter, "DRAFT", StringComparison.OrdinalIgnoreCase))
            return [];

        var studentRows = (await conn.QueryAsync<ScopedQuizQueryRow>(new CommandDefinition(
            """
            SELECT q.id AS Id,
                   q.class_id AS ClassId,
                   c.name AS ClassName,
                   c.status AS ClassStatus,
                   s.id AS SubjectId,
                   s.name AS SubjectName,
                   q.created_by AS CreatedBy,
                   q.title AS Title,
                   q.description AS Description,
                   q.status AS Status,
                   q.selection_mode AS SelectionMode,
                   q.matrix AS MatrixJson,
                   q.max_score AS MaxScore,
                   q.duration_minutes AS DurationMinutes,
                   q.max_attempts AS MaxAttempts,
                   q.open_at AS OpenAt,
                   q.close_at AS CloseAt,
                   q.strict_close AS StrictClose,
                   q.row_version AS RowVersion,
                   (q.require_fullscreen OR q.track_focus_loss OR q.block_clipboard
                       OR q.detect_dev_tools OR q.track_resize_anomaly OR q.prevent_screenshot) AS HasSupervision,
                   (q.access_password_hash IS NOT NULL) AS HasPassword,
                   q.created_at AS CreatedAt,
                   COALESCE(q.updated_at, q.created_at) AS UpdatedAt,
                   (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id)::int AS ManualQuestionCount,
                   0 AS AttemptCount
            FROM quizzes q
            JOIN classes c ON c.id = q.class_id
            JOIN subjects s ON s.id = c.subject_id
            WHERE c.status = 'ACTIVE'
              AND q.purpose = 'EXAM'
              AND EXISTS (
                  SELECT 1 FROM class_members cm
                  WHERE cm.class_id = c.id
                    AND cm.user_id = @UserId
                    AND cm.role = 'STUDENT'
                    AND cm.status = 'ACTIVE'
              )
              AND q.status IN ('PUBLISHED', 'CLOSED')
              AND (@ClassId IS NULL OR q.class_id = @ClassId)
              AND (@Status IS NULL OR q.status = @Status)
              AND (@Search IS NULL OR q.title ILIKE '%' || @Search || '%')
            ORDER BY COALESCE(q.updated_at, q.created_at) DESC, q.title ASC;
            """,
            new { UserId = actorUserId, ClassId = classId, Status = statusFilter, Search = qFilter },
            cancellationToken: ct))).ToList();

        var quizIds = studentRows.Select(r => r.Id).ToArray();
        var latestByQuiz = new Dictionary<Guid, StudentAttemptSummaryDto>();
        var activeByQuiz = new Dictionary<Guid, Guid>();
        if (quizIds.Length > 0)
        {
            var attempts = await db.QuizAttempts.AsNoTracking()
                .Where(a => a.StudentId == actorUserId && a.AttemptMode == "GRADED" && quizIds.Contains(a.QuizId))
                .ToListAsync(ct);
            var quizzesById = studentRows.ToDictionary(r => r.Id);
            var now = DateTimeOffset.UtcNow;

            foreach (var grp in attempts.GroupBy(a => a.QuizId))
            {
                var latest = grp.Where(a => a.Status == "SUBMITTED")
                    .OrderByDescending(a => a.SubmittedAt)
                    .Select(a => new StudentAttemptSummaryDto(a.Id, a.AttemptNumber, a.SubmittedAt))
                    .FirstOrDefault();
                if (latest is not null)
                    latestByQuiz[grp.Key] = latest;

                var meta = quizzesById[grp.Key];
                var active = grp.Where(a => a.Status == "IN_PROGRESS"
                    && (a.ReopenedUntil > now || (a.DeadlineAt > now && (!meta.StrictClose || !meta.CloseAt.HasValue || meta.CloseAt > now))))
                    .Select(a => a.Id)
                    .FirstOrDefault();
                if (active != Guid.Empty)
                    activeByQuiz[grp.Key] = active;
            }
        }

        return studentRows.Select(r => new ScopedQuizListItemDto(
            Id: r.Id,
            ClassId: r.ClassId,
            ClassName: r.ClassName,
            ClassStatus: r.ClassStatus,
            SubjectId: r.SubjectId,
            SubjectName: r.SubjectName,
            CreatedBy: r.CreatedBy,
            Title: r.Title,
            Description: r.Description,
            Status: r.Status,
            SelectionMode: r.SelectionMode,
            MaxScore: r.MaxScore,
            DurationMinutes: r.DurationMinutes,
            MaxAttempts: r.MaxAttempts,
            OpenAt: r.OpenAt,
            CloseAt: r.CloseAt,
            StrictClose: r.StrictClose,
            RowVersion: r.RowVersion,
            HasSupervision: r.HasSupervision,
            HasPassword: r.HasPassword,
            QuestionCount: string.Equals(r.SelectionMode, "MATRIX", StringComparison.OrdinalIgnoreCase)
                ? CountMatrixQuestions(r.MatrixJson)
                : r.ManualQuestionCount,
            AttemptCount: 0,
            CreatedAt: r.CreatedAt,
            UpdatedAt: r.UpdatedAt,
            EditUrl: $"/quizzes/{r.Id}",
            MonitorUrl: $"/quizzes/{r.Id}",
            LatestAttempt: latestByQuiz.GetValueOrDefault(r.Id),
            ActiveAttemptId: activeByQuiz.TryGetValue(r.Id, out var activeId) ? activeId : null)).ToList();
    }

    private static int CountMatrixQuestions(string? matrixJson)
    {
        if (string.IsNullOrWhiteSpace(matrixJson)) return 0;
        try
        {
            var cells = JsonSerializer.Deserialize<List<MatrixCellInput>>(matrixJson, Quiz.MatrixJson);
            return cells?.Sum(c => Math.Max(0, c.Count)) ?? 0;
        }
        catch
        {
            return 0;
        }
    }

    private static string? NormalizeKindFilter(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var norm = raw.Trim().ToUpperInvariant();
        return norm is "PROCTORED" or "EXAM_ASSIGNMENT" ? norm : null;
    }

    private static string? NormalizeStatusFilter(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var norm = raw.Trim().ToUpperInvariant();
        return norm is "DRAFT" or "PUBLISHED" or "CLOSED" ? norm : null;
    }

    private sealed class QuizAggregateRow
    {
        public Guid Id { get; init; }
        public string Title { get; init; } = string.Empty;
        public Guid ClassId { get; init; }
        public string ClassName { get; init; } = string.Empty;
        public string ClassStatus { get; init; } = string.Empty;
        public Guid SubjectId { get; init; }
        public string SubjectName { get; init; } = string.Empty;
        public string Status { get; init; } = string.Empty;
        public string SelectionMode { get; init; } = "MANUAL";
        public string? MatrixJson { get; init; }
        public int? DurationMinutes { get; init; }
        public decimal MaxScore { get; init; }
        public DateTimeOffset? OpenAt { get; init; }
        public DateTimeOffset? CloseAt { get; init; }
        public DateTimeOffset UpdatedAt { get; init; }
        public bool HasSupervision { get; init; }
        public bool HasPassword { get; init; }
        public int ManualQuestionCount { get; init; }
        public int AttemptCount { get; init; }
    }

    private sealed class ScopedQuizQueryRow
    {
        public Guid Id { get; init; }
        public Guid ClassId { get; init; }
        public string ClassName { get; init; } = string.Empty;
        public string ClassStatus { get; init; } = string.Empty;
        public Guid SubjectId { get; init; }
        public string SubjectName { get; init; } = string.Empty;
        public Guid CreatedBy { get; init; }
        public string Title { get; init; } = string.Empty;
        public string? Description { get; init; }
        public string Status { get; init; } = string.Empty;
        public string SelectionMode { get; init; } = "MANUAL";
        public string? MatrixJson { get; init; }
        public decimal MaxScore { get; init; }
        public int? DurationMinutes { get; init; }
        public int? MaxAttempts { get; init; }
        public DateTimeOffset? OpenAt { get; init; }
        public DateTimeOffset? CloseAt { get; init; }
        public bool StrictClose { get; init; }
        public int RowVersion { get; init; }
        public bool HasSupervision { get; init; }
        public bool HasPassword { get; init; }
        public DateTimeOffset CreatedAt { get; init; }
        public DateTimeOffset UpdatedAt { get; init; }
        public int ManualQuestionCount { get; init; }
        public int AttemptCount { get; init; }
    }

    private sealed class AssignmentExamRow
    {
        public Guid Id { get; init; }
        public string Title { get; init; } = string.Empty;
        public Guid ClassId { get; init; }
        public string ClassName { get; init; } = string.Empty;
        public string ClassStatus { get; init; } = string.Empty;
        public Guid SubjectId { get; init; }
        public string SubjectName { get; init; } = string.Empty;
        public string Status { get; init; } = string.Empty;
        public decimal MaxScore { get; init; }
        public DateTimeOffset? OpenAt { get; init; }
        public DateTimeOffset? CloseAt { get; init; }
        public DateTimeOffset UpdatedAt { get; init; }
        public int QuestionCount { get; init; }
        public int SubmissionCount { get; init; }
    }
}
