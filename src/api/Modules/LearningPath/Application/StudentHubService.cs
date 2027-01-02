using Shared.Kernel.Contracts;
using Dapper;
using Microsoft.EntityFrameworkCore;
using Modules.LearningPath.Infrastructure;
using Npgsql;
using Shared.Kernel.Exceptions;

namespace Modules.LearningPath.Application;

public sealed record StudentHubSummaryDto(
    int TotalActiveClasses,
    int TotalSubjects,
    int TotalPublishedPaths,
    int TotalItems,
    int CompletedItems,
    decimal CompletionRate,
    int TotalEstimatedMinutesRemaining,
    int GapTopicsCount,
    int ShakyTopicsCount,
    int StrongTopicsCount);

public sealed record StudentHubPathItemDto(
    Guid ItemId,
    Guid TopicId,
    string TopicName,
    string ItemType,
    string Status,
    int EstimatedMinutes,
    string? Reason,
    IReadOnlyList<Guid> MaterialIds,
    string? MaterialTitle,
    bool HasPractice,
    Guid? TargetQuizId,
    int PriorityOrder,
    DateTimeOffset? CompletedAt);

public sealed record StudentHubPublishedPathDto(
    Guid PathId,
    string Title,
    string? Summary,
    DateTimeOffset? PublishedAt,
    string Source,
    int TotalItems,
    int CompletedItems,
    IReadOnlyList<StudentHubPathItemDto> Items);

public sealed record StudentHubClassDto(
    Guid ClassId,
    string ClassName,
    Guid SubjectId,
    string SubjectCode,
    string SubjectName,
    string TeacherName,
    StudentHubPublishedPathDto? PublishedPath);

public sealed record StudentHubSubjectGroupDto(
    Guid SubjectId,
    string SubjectCode,
    string SubjectName,
    decimal AvgMastery,
    int ClassCount,
    int RemainingItemsCount,
    IReadOnlyList<StudentHubClassDto> Classes);

public sealed record StudentHubPriorityItemDto(
    Guid ItemId,
    Guid ClassId,
    string ClassName,
    Guid SubjectId,
    string SubjectCode,
    string SubjectName,
    Guid TopicId,
    string TopicName,
    decimal? MasteryScore,
    string MasteryStatus,
    string ItemType,
    string Status,
    int EstimatedMinutes,
    string? Reason,
    IReadOnlyList<Guid> MaterialIds,
    bool HasPractice);

public sealed record StudentLearningPathsOverviewDto(
    StudentHubSummaryDto Summary,
    IReadOnlyList<StudentHubSubjectGroupDto> Subjects,
    IReadOnlyList<StudentHubClassDto> Classes,
    IReadOnlyList<StudentHubPriorityItemDto> PriorityQueue);

public sealed record StudentScheduleEventDto(
    string Id,
    string EventType,
    string Title,
    Guid ClassId,
    string ClassName,
    Guid SubjectId,
    string SubjectName,
    DateTimeOffset StartAt,
    DateTimeOffset? EndAt,
    DateTimeOffset? DueAt,
    string Status,
    int? EstimatedMinutes,
    string ActionUrl);

public sealed record StudentScheduleResponseDto(
    DateTimeOffset From,
    DateTimeOffset To,
    IReadOnlyList<StudentScheduleEventDto> Events);

internal sealed class StudentHubService(LearningPathDbContext db)
{
    private static readonly TimeSpan VnOffset = TimeSpan.FromHours(7);

    public async Task<StudentLearningPathsOverviewDto> GetOverviewAsync(
        Guid studentId,
        Guid? subjectId,
        Guid? classId,
        string? rawStatus,
        CancellationToken ct)
    {
        var statusFilter = NormalizeItemStatusFilter(rawStatus);

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open)
            await conn.OpenAsync(ct);

        var classes = (await conn.QueryAsync<EnrolledClassRow>(new CommandDefinition(
            """
            SELECT c.id AS ClassId,
                   c.name AS ClassName,
                   s.id AS SubjectId,
                   s.code AS SubjectCode,
                   s.name AS SubjectName,
                   u.full_name AS TeacherName
            FROM class_members cm
            JOIN classes c ON c.id = cm.class_id
            JOIN subjects s ON s.id = c.subject_id
            JOIN users u ON u.id = c.owner_teacher_id
            WHERE cm.user_id = @StudentId
              AND cm.role = 'STUDENT'
              AND cm.status = 'ACTIVE'
              AND c.status = 'ACTIVE'
              AND (@SubjectId IS NULL OR c.subject_id = @SubjectId)
              AND (@ClassId IS NULL OR c.id = @ClassId)
            ORDER BY s.name ASC, c.name ASC;
            """,
            new { StudentId = studentId, SubjectId = subjectId, ClassId = classId },
            cancellationToken: ct))).ToList();

        if (classes.Count == 0)
        {
            return new StudentLearningPathsOverviewDto(
                new StudentHubSummaryDto(0, 0, 0, 0, 0, 0m, 0, 0, 0, 0),
                [],
                [],
                []);
        }

        var classIds = classes.Select(c => c.ClassId).ToArray();

        // Strictly ONLY PUBLISHED learning paths owned by this student
        var paths = (await conn.QueryAsync<PublishedPathRow>(new CommandDefinition(
            """
            SELECT lp.id AS PathId,
                   lp.class_id AS ClassId,
                   lp.title AS Title,
                   lp.goal_summary AS GoalSummary,
                   lp.published_at AS PublishedAt,
                   lp.source AS Source
            FROM learning_paths lp
            WHERE lp.student_id = @StudentId
              AND lp.class_id = ANY(@ClassIds)
              AND lp.status = 'PUBLISHED'
            ORDER BY lp.published_at DESC NULLS LAST;
            """,
            new { StudentId = studentId, ClassIds = classIds },
            cancellationToken: ct))).ToList();

        var pathByClass = paths
            .GroupBy(p => p.ClassId)
            .ToDictionary(g => g.Key, g => g.First());

        var pathIds = pathByClass.Values.Select(p => p.PathId).ToArray();

        var pathItems = pathIds.Length == 0
            ? []
            : (await conn.QueryAsync<PathItemRow>(new CommandDefinition(
                """
                SELECT lpi.id AS ItemId,
                       lpi.learning_path_id AS LearningPathId,
                       lpi.topic_id AS TopicId,
                       t.name AS TopicName,
                       lpi.target_material_id AS TargetMaterialId,
                       CASE
                           WHEN m.id IS NOT NULL AND m.is_active = true AND m.is_published AND m.scan_status = 'CLEAN' THEN m.title
                           ELSE NULL
                       END AS MaterialTitle,
                       (m.id IS NOT NULL AND m.is_active = true AND m.is_published AND m.scan_status = 'CLEAN') AS MaterialAvailable,
                       lpi.target_quiz_id AS TargetQuizId,
                       lpi.item_type AS ItemType,
                       lpi.priority_order AS PriorityOrder,
                       lpi.reason AS Reason,
                       lpi.status AS Status,
                       lpi.completed_at AS CompletedAt,
                       EXISTS (
                           SELECT 1
                           FROM question_topics qt
                           JOIN questions q ON q.id = qt.question_id
                           WHERE qt.topic_id = lpi.topic_id
                             AND q.status = 'ACTIVE'
                          AND (q.visibility = 'SHARED' OR q.created_by =
                              (SELECT owner_teacher_id FROM classes WHERE id = lp.class_id))
                       ) AS HasPractice
                FROM learning_path_items lpi
                JOIN learning_paths lp ON lp.id = lpi.learning_path_id
                JOIN topics t ON t.id = lpi.topic_id
                LEFT JOIN materials m ON m.id = lpi.target_material_id
                WHERE lpi.learning_path_id = ANY(@PathIds)
                ORDER BY lpi.priority_order ASC, lpi.created_at ASC;
                """,
                new { PathIds = pathIds },
                cancellationToken: ct))).ToList();

        var masteries = (await conn.QueryAsync<MasteryRow>(new CommandDefinition(
            """
            SELECT stm.class_id AS ClassId,
                   c.subject_id AS SubjectId,
                   stm.topic_id AS TopicId,
                   t.name AS TopicName,
                   stm.mastery_score AS MasteryScore,
                   stm.confidence_level AS ConfidenceLevel,
                   stm.last_assessed_at AS LastAssessedAt
            FROM student_topic_mastery stm
            JOIN classes c ON c.id = stm.class_id
            JOIN topics t ON t.id = stm.topic_id
            WHERE stm.student_id = @StudentId
              AND stm.class_id = ANY(@ClassIds)
              AND t.is_active = true;
            """,
            new { StudentId = studentId, ClassIds = classIds },
            cancellationToken: ct))).ToList();

        var masteryByClassTopic = masteries.ToDictionary(m => (m.ClassId, m.TopicId));
        var itemsByPath = pathItems.GroupBy(i => i.LearningPathId).ToDictionary(g => g.Key, g => g.ToList());

        var totalItemsAll = 0;
        var completedItemsAll = 0;
        var totalEstimatedMinutesRemaining = 0;

        var classDtos = new List<StudentHubClassDto>(classes.Count);
        var priorityCandidates = new List<(int Bucket, decimal Mastery, int PriorityOrder, StudentHubPriorityItemDto Item)>();

        foreach (var cls in classes)
        {
            StudentHubPublishedPathDto? publishedDto = null;
            if (pathByClass.TryGetValue(cls.ClassId, out var lp))
            {
                var rawItems = itemsByPath.GetValueOrDefault(lp.PathId, []);
                var allItemDtos = new List<StudentHubPathItemDto>(rawItems.Count);

                foreach (var it in rawItems)
                {
                    var normalizedStatus = ToExternalItemStatus(it.Status);
                    masteryByClassTopic.TryGetValue((cls.ClassId, it.TopicId), out var mRow);
                    var masteryStatus = ClassifyMastery(mRow);
                    var estMinutes = EstimateMinutes(it.ItemType, masteryStatus);

                    IReadOnlyList<Guid> matIds = it.TargetMaterialId.HasValue && it.MaterialAvailable
                        ? [it.TargetMaterialId.Value]
                        : [];

                    var dto = new StudentHubPathItemDto(
                        it.ItemId,
                        it.TopicId,
                        it.TopicName,
                        it.ItemType,
                        normalizedStatus,
                        estMinutes,
                        it.Reason,
                        matIds,
                        it.MaterialTitle,
                        it.HasPractice,
                        it.TargetQuizId,
                        it.PriorityOrder,
                        it.CompletedAt);

                    allItemDtos.Add(dto);

                    totalItemsAll++;
                    if (normalizedStatus == "DONE")
                    {
                        completedItemsAll++;
                    }
                    else if (normalizedStatus != "SKIPPED")
                    {
                        totalEstimatedMinutesRemaining += estMinutes;
                        var bucket = PriorityBucket(masteryStatus);
                        var score = mRow?.MasteryScore ?? 0.50m;
                        priorityCandidates.Add((
                            bucket,
                            score,
                            it.PriorityOrder,
                            new StudentHubPriorityItemDto(
                                it.ItemId,
                                cls.ClassId,
                                cls.ClassName,
                                cls.SubjectId,
                                cls.SubjectCode,
                                cls.SubjectName,
                                it.TopicId,
                                it.TopicName,
                                mRow?.MasteryScore,
                                masteryStatus,
                                it.ItemType,
                                normalizedStatus,
                                estMinutes,
                                it.Reason,
                                matIds,
                                it.HasPractice)));
                    }
                }

                var filteredItems = statusFilter is null
                    ? allItemDtos
                    : allItemDtos.Where(i => i.Status == statusFilter).ToList();

                publishedDto = new StudentHubPublishedPathDto(
                    lp.PathId,
                    lp.Title,
                    lp.GoalSummary,
                    lp.PublishedAt,
                    lp.Source,
                    allItemDtos.Count,
                    allItemDtos.Count(i => i.Status == "DONE"),
                    filteredItems);
            }

            classDtos.Add(new StudentHubClassDto(
                cls.ClassId,
                cls.ClassName,
                cls.SubjectId,
                cls.SubjectCode,
                cls.SubjectName,
                cls.TeacherName,
                publishedDto));
        }

        var levels = masteries.Select(m => MasteryRules.Classify(m.MasteryScore, m.ConfidenceLevel)).ToList();
        var gapCount = levels.Count(level => level == "GAP");
        var shakyCount = levels.Count(level => level == "SHAKY");
        var strongCount = levels.Count(level => level == "STRONG");

        var subjectGroups = classDtos
            .GroupBy(c => new { c.SubjectId, c.SubjectCode, c.SubjectName })
            .Select(g =>
            {
                var subjMasteries = masteries.Where(m => m.SubjectId == g.Key.SubjectId).ToList();
                var avgMastery = subjMasteries.Count > 0
                    ? Math.Round(subjMasteries.Average(m => m.MasteryScore), 4)
                    : 0m;
                var remaining = g.Sum(c => c.PublishedPath is null
                    ? 0
                    : Math.Max(0, c.PublishedPath.TotalItems - c.PublishedPath.CompletedItems));

                return new StudentHubSubjectGroupDto(
                    g.Key.SubjectId,
                    g.Key.SubjectCode,
                    g.Key.SubjectName,
                    avgMastery,
                    g.Count(),
                    remaining,
                    g.ToList());
            })
            .OrderBy(s => s.SubjectName)
            .ToList();

        var completionRate = totalItemsAll > 0
            ? Math.Round((decimal)completedItemsAll / totalItemsAll * 100m, 1)
            : 0m;

        var summary = new StudentHubSummaryDto(
            classDtos.Count,
            subjectGroups.Count,
            pathByClass.Count,
            totalItemsAll,
            completedItemsAll,
            completionRate,
            totalEstimatedMinutesRemaining,
            gapCount,
            shakyCount,
            strongCount);

        var priorityQueue = priorityCandidates
            .OrderBy(x => x.Bucket)
            .ThenBy(x => x.Mastery)
            .ThenBy(x => x.PriorityOrder)
            .Take(5)
            .Select(x => x.Item)
            .ToList();

        return new StudentLearningPathsOverviewDto(summary, subjectGroups, classDtos, priorityQueue);
    }

    public async Task<StudentScheduleResponseDto> GetScheduleAsync(
        Guid studentId,
        DateTimeOffset? rawFrom,
        DateTimeOffset? rawTo,
        Guid? subjectId,
        Guid? classId,
        CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        var localNow = now.ToOffset(VnOffset);
        var localToday = localNow.Date;
        var daysSinceMonday = ((int)localToday.DayOfWeek - (int)DayOfWeek.Monday + 7) % 7;

        var from = (rawFrom ?? new DateTimeOffset(localToday.AddDays(-daysSinceMonday), VnOffset)).ToUniversalTime();
        var to = (rawTo ?? from.AddDays(14)).ToUniversalTime();

        if (to < from)
            throw new BadRequestException("'to' must be greater than or equal to 'from'.");

        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open)
            await conn.OpenAsync(ct);

        var classes = (await conn.QueryAsync<EnrolledClassRow>(new CommandDefinition(
            """
            SELECT c.id AS ClassId,
                   c.name AS ClassName,
                   s.id AS SubjectId,
                   s.code AS SubjectCode,
                   s.name AS SubjectName,
                   u.full_name AS TeacherName
            FROM class_members cm
            JOIN classes c ON c.id = cm.class_id
            JOIN subjects s ON s.id = c.subject_id
            JOIN users u ON u.id = c.owner_teacher_id
            WHERE cm.user_id = @StudentId
              AND cm.role = 'STUDENT'
              AND cm.status = 'ACTIVE'
              AND c.status = 'ACTIVE'
              AND (@SubjectId IS NULL OR c.subject_id = @SubjectId)
              AND (@ClassId IS NULL OR c.id = @ClassId);
            """,
            new { StudentId = studentId, SubjectId = subjectId, ClassId = classId },
            cancellationToken: ct))).ToList();

        if (classes.Count == 0)
            return new StudentScheduleResponseDto(from, to, []);

        var classMap = classes.ToDictionary(c => c.ClassId);
        var classIds = classes.Select(c => c.ClassId).ToArray();
        var events = new List<StudentScheduleEventDto>();

        // 1. QUIZ_WINDOW: PUBLISHED quizzes overlapping [from, to]
        var quizzes = (await conn.QueryAsync<QuizScheduleRow>(new CommandDefinition(
            """
            SELECT q.id AS QuizId,
                   q.class_id AS ClassId,
                   q.title AS Title,
                   q.open_at AS OpenAt,
                   q.status = 'CLOSED' AS IsClosed,
                   GREATEST(q.close_at, running.reopened_until) AS CloseAt,
                   running.id AS ActiveAttemptId,
                   q.max_attempts AS MaxAttempts,
                   q.created_at AS CreatedAt,
                   (SELECT COUNT(*)
                    FROM quiz_attempts qa
                    WHERE qa.quiz_id = q.id
                      AND qa.student_id = @StudentId
                      AND qa.attempt_mode = 'GRADED') AS TotalAttempts,
                   (SELECT COUNT(*)
                    FROM quiz_attempts qa
                    WHERE qa.quiz_id = q.id
                      AND qa.student_id = @StudentId
                      AND qa.attempt_mode = 'GRADED'
                      AND qa.status = 'SUBMITTED') AS SubmittedAttempts,
                   (SELECT qa.id
                    FROM quiz_attempts qa
                    WHERE qa.quiz_id = q.id
                      AND qa.student_id = @StudentId
                      AND qa.attempt_mode = 'GRADED'
                      AND qa.status = 'SUBMITTED'
                    ORDER BY qa.submitted_at DESC NULLS LAST
                    LIMIT 1) AS LatestSubmittedAttemptId
            FROM quizzes q
            LEFT JOIN LATERAL (
                SELECT qa.id, qa.reopened_until FROM quiz_attempts qa
                WHERE qa.quiz_id = q.id AND qa.student_id = @StudentId
                  AND qa.attempt_mode = 'GRADED' AND qa.status = 'IN_PROGRESS'
                ORDER BY qa.started_at DESC LIMIT 1
            ) running ON true
            WHERE q.class_id = ANY(@ClassIds)
              AND q.purpose = 'EXAM'
              AND q.status IN ('PUBLISHED', 'CLOSED')
              AND (q.open_at IS NULL OR q.open_at <= @To)
              AND (q.close_at IS NULL OR GREATEST(q.close_at, running.reopened_until) >= @From);
            """,
            new { StudentId = studentId, ClassIds = classIds, From = from, To = to },
            cancellationToken: ct))).ToList();

        foreach (var q in quizzes)
        {
            var cls = classMap[q.ClassId];
            var startAt = q.OpenAt ?? q.CreatedAt;
            if (!q.ActiveAttemptId.HasValue && !q.OpenAt.HasValue && !q.CloseAt.HasValue && (startAt < from || startAt > to))
                continue;

            string status;
            if (q.ActiveAttemptId.HasValue)
                status = "IN_PROGRESS";
            else if (q.SubmittedAttempts > 0 || (q.MaxAttempts is > 0 && q.TotalAttempts >= q.MaxAttempts.Value))
                status = "COMPLETED";
            else if (q.IsClosed || (q.CloseAt.HasValue && q.CloseAt.Value <= now))
                status = "OVERDUE";
            else if ((!q.OpenAt.HasValue || q.OpenAt.Value <= now) && (!q.CloseAt.HasValue || q.CloseAt.Value >= now))
                status = "OPEN_NOW";
            else
                status = "UPCOMING";

            var actionUrl = q.ActiveAttemptId is Guid activeId ? $"/attempts/{activeId}"
                : status == "COMPLETED" && q.LatestSubmittedAttemptId.HasValue
                ? $"/attempts/{q.LatestSubmittedAttemptId.Value}/result"
                : $"/classes/{cls.ClassId}?tab=quizzes";

            events.Add(new StudentScheduleEventDto(
                $"quiz:{q.QuizId}",
                "QUIZ_WINDOW",
                q.Title,
                cls.ClassId,
                cls.ClassName,
                cls.SubjectId,
                cls.SubjectName,
                startAt,
                q.CloseAt,
                q.CloseAt,
                status,
                null,
                actionUrl));
        }

        // 2. ASSIGNMENT_DUE: active PUBLISHED/CLOSED assignments with due_at in [from, to]
        var assignments = (await conn.QueryAsync<AssignmentScheduleRow>(new CommandDefinition(
            """
            SELECT a.id AS AssignmentId,
                   a.class_id AS ClassId,
                   a.title AS Title,
                   a.assignment_type AS AssignmentType,
                   a.due_at AS DueAt,
                   (CASE WHEN a.assignment_type = 'QUIZ_HOMEWORK' AND a.linked_quiz_id IS NOT NULL THEN
                       EXISTS (
                           SELECT 1
                           FROM quiz_attempts qa
                           WHERE qa.quiz_id = a.linked_quiz_id
                             AND qa.student_id = @StudentId
                             AND qa.attempt_mode = 'GRADED'
                             AND qa.status = 'SUBMITTED'
                       )
                   ELSE
                       EXISTS (
                           SELECT 1
                           FROM submissions s
                           WHERE s.assignment_id = a.id
                             AND s.student_id = @StudentId
                             AND s.status <> 'DRAFT' AND s.scan_status IS DISTINCT FROM 'REJECTED'
                       )
                   END) AS HasSubmitted
            FROM assignments a
            WHERE a.class_id = ANY(@ClassIds)
              AND a.is_active = true
              AND a.status IN ('PUBLISHED', 'CLOSED')
              AND a.due_at IS NOT NULL
              AND a.due_at >= @From
              AND a.due_at <= @To;
            """,
            new { StudentId = studentId, ClassIds = classIds, From = from, To = to },
            cancellationToken: ct))).ToList();

        foreach (var a in assignments)
        {
            var cls = classMap[a.ClassId];
            var status = a.HasSubmitted
                ? "COMPLETED"
                : a.DueAt < now
                    ? "OVERDUE"
                    : "UPCOMING";

            var actionUrl = string.Equals(a.AssignmentType, "EXAM", StringComparison.OrdinalIgnoreCase)
                ? $"/exams/{a.AssignmentId}/work"
                : $"/assignments/{a.AssignmentId}/work";

            events.Add(new StudentScheduleEventDto(
                $"assign:{a.AssignmentId}",
                "ASSIGNMENT_DUE",
                a.Title,
                cls.ClassId,
                cls.ClassName,
                cls.SubjectId,
                cls.SubjectName,
                a.DueAt,
                a.DueAt,
                a.DueAt,
                status,
                null,
                actionUrl));
        }

        // 3. STUDY_PLAN: allocate incomplete items from PUBLISHED paths starting today (45-60 min/day)
        var masteries = (await conn.QueryAsync<MasteryRow>(new CommandDefinition(
            """
            SELECT stm.class_id AS ClassId,
                   c.subject_id AS SubjectId,
                   stm.topic_id AS TopicId,
                   t.name AS TopicName,
                   stm.mastery_score AS MasteryScore,
                   stm.confidence_level AS ConfidenceLevel,
                   stm.last_assessed_at AS LastAssessedAt
            FROM student_topic_mastery stm
            JOIN classes c ON c.id = stm.class_id
            JOIN topics t ON t.id = stm.topic_id
            WHERE stm.student_id = @StudentId
              AND stm.class_id = ANY(@ClassIds)
              AND t.is_active = true;
            """,
            new { StudentId = studentId, ClassIds = classIds },
            cancellationToken: ct))).ToList();

        var masteryByClassTopic = masteries.ToDictionary(m => (m.ClassId, m.TopicId));

        var pendingPathItems = (await conn.QueryAsync<SchedulePathItemRow>(new CommandDefinition(
            """
            SELECT lpi.id AS ItemId,
                   lp.class_id AS ClassId,
                   lpi.topic_id AS TopicId,
                   t.name AS TopicName,
                   lpi.item_type AS ItemType,
                   lpi.priority_order AS PriorityOrder
            FROM learning_path_items lpi
            JOIN learning_paths lp ON lp.id = lpi.learning_path_id
            JOIN topics t ON t.id = lpi.topic_id
            WHERE lp.student_id = @StudentId
              AND lp.class_id = ANY(@ClassIds)
              AND lp.status = 'PUBLISHED'
              AND lpi.status NOT IN ('COMPLETED', 'SKIPPED');
            """,
            new { StudentId = studentId, ClassIds = classIds },
            cancellationToken: ct))).ToList();

        var orderedPlanItems = pendingPathItems
            .Select(it =>
            {
                masteryByClassTopic.TryGetValue((it.ClassId, it.TopicId), out var m);
                var mStatus = ClassifyMastery(m);
                return (
                    Bucket: PriorityBucket(mStatus),
                    Score: m?.MasteryScore ?? 0.50m,
                    Item: it,
                    Minutes: EstimateMinutes(it.ItemType, mStatus));
            })
            .OrderBy(x => x.Bucket)
            .ThenBy(x => x.Score)
            .ThenBy(x => x.Item.PriorityOrder)
            .ToList();

        var dayIndex = 0;
        var dayMinutes = 0;
        var slotInDay = 0;
        foreach (var entry in orderedPlanItems)
        {
            if (dayMinutes > 0 && (dayMinutes >= 45 || dayMinutes + entry.Minutes > 60))
            {
                dayIndex++;
                dayMinutes = 0;
                slotInDay = 0;
            }

            var planStart = new DateTimeOffset(
                localToday.AddDays(dayIndex).AddHours(9).AddMinutes(slotInDay * 30),
                VnOffset);
            var planEnd = planStart.AddMinutes(entry.Minutes);
            dayMinutes += entry.Minutes;
            slotInDay++;

            if (planStart >= from && planStart <= to)
            {
                var cls = classMap[entry.Item.ClassId];
                events.Add(new StudentScheduleEventDto(
                    $"study:{entry.Item.ItemId}",
                    "STUDY_PLAN",
                    $"Ôn tập: {entry.Item.TopicName}",
                    cls.ClassId,
                    cls.ClassName,
                    cls.SubjectId,
                    cls.SubjectName,
                    planStart,
                    planEnd,
                    null,
                    "TODO",
                    entry.Minutes,
                    $"/classes/{cls.ClassId}/my-learning-path"));
            }
        }

        // 4. REVIEW_REMINDER: assessed >= 7 days ago and mastery_score < 0.85
        var sevenDaysAgo = now.AddDays(-7);
        var reminderTime = new DateTimeOffset(localToday.AddHours(18), VnOffset);
        if (reminderTime < from)
            reminderTime = from;

        if (reminderTime >= from && reminderTime <= to)
        {
            var reminders = masteries
                .Where(m => m.LastAssessedAt.HasValue && m.LastAssessedAt.Value <= sevenDaysAgo && m.MasteryScore < 0.85m)
                .OrderBy(m => m.MasteryScore)
                .ToList();

            for (var i = 0; i < reminders.Count; i++)
            {
                var r = reminders[i];
                var cls = classMap[r.ClassId];
                var rStart = reminderTime.AddMinutes(i * 15);
                if (rStart > to) break;

                events.Add(new StudentScheduleEventDto(
                    $"review:{r.ClassId}:{r.TopicId}",
                    "REVIEW_REMINDER",
                    $"Nhắc ôn chống quên: {r.TopicName}",
                    cls.ClassId,
                    cls.ClassName,
                    cls.SubjectId,
                    cls.SubjectName,
                    rStart,
                    rStart.AddMinutes(15),
                    null,
                    "TODO",
                    15,
                    $"/classes/{cls.ClassId}/my-learning-path"));
            }
        }

        var sorted = events.OrderBy(e => e.StartAt).ThenBy(e => e.Title).ToList();
        return new StudentScheduleResponseDto(from, to, sorted);
    }

    private static string? NormalizeItemStatusFilter(string? rawStatus)
    {
        if (string.IsNullOrWhiteSpace(rawStatus))
            return null;

        var normalized = rawStatus.Trim().ToUpperInvariant();
        if (normalized == "COMPLETED")
            normalized = "DONE";

        if (normalized is not ("TODO" or "IN_PROGRESS" or "DONE" or "SKIPPED"))
            throw new BadRequestException("status must be TODO, IN_PROGRESS, or DONE.");

        return normalized;
    }

    private static string ToExternalItemStatus(string dbStatus)
        => string.Equals(dbStatus, "COMPLETED", StringComparison.OrdinalIgnoreCase)
            ? "DONE"
            : dbStatus;

    private static string ClassifyMastery(MasteryRow? row)
    {
        return MasteryRules.Classify(row?.MasteryScore ?? 0m, row?.ConfidenceLevel ?? 0m);
    }

    private static int PriorityBucket(string masteryStatus) => masteryStatus switch
    {
        "GAP" => 0,
        "SHAKY" => 1,
        "INSUFFICIENT_DATA" => 2,
        _ => 3
    };

    internal static int EstimateMinutes(string itemType, string masteryStatus) => itemType.ToUpperInvariant() switch
    {
        "REVIEW_MATERIAL" => masteryStatus == "GAP" ? 25 : 20,
        "PRACTICE_QUIZ" => 15,
        "REMEDIAL_ASSIGNMENT" => 30,
        _ => 20
    };

    private sealed class EnrolledClassRow
    {
        public Guid ClassId { get; init; }
        public string ClassName { get; init; } = string.Empty;
        public Guid SubjectId { get; init; }
        public string SubjectCode { get; init; } = string.Empty;
        public string SubjectName { get; init; } = string.Empty;
        public string TeacherName { get; init; } = string.Empty;
    }

    private sealed class PublishedPathRow
    {
        public Guid PathId { get; init; }
        public Guid ClassId { get; init; }
        public string Title { get; init; } = string.Empty;
        public string? GoalSummary { get; init; }
        public DateTimeOffset? PublishedAt { get; init; }
        public string Source { get; init; } = string.Empty;
    }

    private sealed class PathItemRow
    {
        public Guid ItemId { get; init; }
        public Guid LearningPathId { get; init; }
        public Guid TopicId { get; init; }
        public string TopicName { get; init; } = string.Empty;
        public Guid? TargetMaterialId { get; init; }
        public string? MaterialTitle { get; init; }
        public bool MaterialAvailable { get; init; }
        public Guid? TargetQuizId { get; init; }
        public string ItemType { get; init; } = string.Empty;
        public int PriorityOrder { get; init; }
        public string? Reason { get; init; }
        public string Status { get; init; } = string.Empty;
        public DateTimeOffset? CompletedAt { get; init; }
        public bool HasPractice { get; init; }
    }

    private sealed class MasteryRow
    {
        public Guid ClassId { get; init; }
        public Guid SubjectId { get; init; }
        public Guid TopicId { get; init; }
        public string TopicName { get; init; } = string.Empty;
        public decimal MasteryScore { get; init; }
        public decimal ConfidenceLevel { get; init; }
        public DateTimeOffset? LastAssessedAt { get; init; }
    }

    private sealed class QuizScheduleRow
    {
        public Guid QuizId { get; init; }
        public Guid ClassId { get; init; }
        public string Title { get; init; } = string.Empty;
        public DateTimeOffset? OpenAt { get; init; }
        public DateTimeOffset? CloseAt { get; init; }
        public int? MaxAttempts { get; init; }
        public DateTimeOffset CreatedAt { get; init; }
        public int TotalAttempts { get; init; }
        public int SubmittedAttempts { get; init; }
        public bool IsClosed { get; init; }
        public Guid? ActiveAttemptId { get; init; }
        public Guid? LatestSubmittedAttemptId { get; init; }
    }

    private sealed class AssignmentScheduleRow
    {
        public Guid AssignmentId { get; init; }
        public Guid ClassId { get; init; }
        public string Title { get; init; } = string.Empty;
        public string AssignmentType { get; init; } = string.Empty;
        public DateTimeOffset DueAt { get; init; }
        public bool HasSubmitted { get; init; }
    }

    private sealed class SchedulePathItemRow
    {
        public Guid ItemId { get; init; }
        public Guid ClassId { get; init; }
        public Guid TopicId { get; init; }
        public string TopicName { get; init; } = string.Empty;
        public string ItemType { get; init; } = string.Empty;
        public int PriorityOrder { get; init; }
    }
}
