using System.Data.Common;
using Dapper;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Results;

namespace Modules.Exam.Application;

internal sealed class HomeworkQuizSyncService : IHomeworkQuizSyncService
{
    public async Task<HomeworkQuizSyncResult> CreateHomeworkQuizAsync(
        DbConnection connection,
        DbTransaction transaction,
        HomeworkQuizCreateInput input,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(input.Title))
            throw new BadRequestException("Vui lòng nhập tiêu đề bài tập.");
        if (input.MaxScore <= 0)
            throw new BadRequestException("Thang điểm tối đa phải lớn hơn 0.");

        var mode = string.IsNullOrWhiteSpace(input.SelectionMode)
            ? "MANUAL"
            : input.SelectionMode.Trim().ToUpperInvariant();
        if (mode is not ("MANUAL" or "MATRIX"))
            throw new BadRequestException("selection_mode must be MANUAL or MATRIX.");

        var normalizedDuration = input.DurationMinutes is > 0 ? input.DurationMinutes : null;
        var normalizedMaxAttempts = input.MaxAttempts is > 0 ? input.MaxAttempts : null;

        if (input.Questions is { Count: > 0 })
        {
            var distinctIds = input.Questions.Select(x => x.QuestionId).Where(id => id != Guid.Empty).Distinct().ToArray();
            var subjectId = await connection.ExecuteScalarAsync<Guid>(new CommandDefinition(
                "SELECT subject_id FROM classes WHERE id = @ClassId LIMIT 1;",
                new { input.ClassId },
                transaction,
                cancellationToken: ct));

            var matchedCount = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
                """
                SELECT COUNT(*)
                FROM questions
                WHERE id = ANY(@Ids)
                  AND subject_id = @SubjectId
                  AND status = 'ACTIVE'
                  AND class_id = @ClassId
                  AND visibility = 'PRIVATE';
                """,
                new { Ids = distinctIds, SubjectId = subjectId, input.ClassId },
                transaction,
                cancellationToken: ct));

            if (matchedCount != distinctIds.Length)
                throw new BadRequestException("Câu hỏi không thuộc ngân hàng câu hỏi của lớp này hoặc không còn hoạt động.");
        }

        var quizId = Guid.NewGuid();
        var openAt = input.OpenAt ?? DateTimeOffset.UtcNow;
        var closeAt = input.DueAt;
        if (closeAt.HasValue && closeAt <= openAt)
            openAt = closeAt.Value < DateTimeOffset.UtcNow ? closeAt.Value.AddMinutes(-1) : DateTimeOffset.UtcNow;

        await connection.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO quizzes (
                id, class_id, created_by, title, description, selection_mode, purpose,
                max_score, duration_minutes, max_attempts, open_at, close_at, strict_close,
                shuffle_questions, shuffle_options, show_result_policy, show_correct_answers,
                require_fullscreen, track_focus_loss, block_clipboard, detect_dev_tools,
                track_resize_anomaly, prevent_screenshot, access_password_hash,
                max_violations, auto_submit_on_limit, status, row_version, created_at, updated_at
            )
            VALUES (
                @Id, @ClassId, @CreatedBy, @Title, @Description, @SelectionMode, 'HOMEWORK',
                @MaxScore, @DurationMinutes, @MaxAttempts, @OpenAt, @CloseAt, @StrictClose,
                @ShuffleQuestions, @ShuffleOptions, 'IMMEDIATE', @ShowCorrectAnswers,
                false, false, false, false,
                false, false, NULL,
                5, false, 'DRAFT', 1, now(), now()
            );
            """,
            new
            {
                Id = quizId,
                input.ClassId,
                CreatedBy = input.TeacherId,
                Title = input.Title.Trim(),
                Description = input.Description?.Trim(),
                SelectionMode = mode,
                input.MaxScore,
                DurationMinutes = normalizedDuration,
                MaxAttempts = normalizedMaxAttempts,
                OpenAt = openAt,
                CloseAt = closeAt,
                StrictClose = closeAt.HasValue,
                input.ShuffleQuestions,
                input.ShuffleOptions,
                ShowCorrectAnswers = input.ShowAnswersAfterSubmit,
            },
            transaction,
            cancellationToken: ct));

        if (mode == "MANUAL" && input.Questions is { Count: > 0 })
        {
            foreach (var qq in input.Questions)
            {
                await connection.ExecuteAsync(new CommandDefinition(
                    """
                    INSERT INTO quiz_questions (quiz_id, question_id, position, max_points, section_title, section_instructions)
                    VALUES (@QuizId, @QuestionId, @Position, @MaxPoints, @SectionTitle, @SectionInstructions);
                    """,
                    new
                    {
                        QuizId = quizId,
                        qq.QuestionId,
                        qq.Position,
                        qq.MaxPoints,
                        SectionTitle = string.IsNullOrWhiteSpace(qq.SectionTitle) ? null : qq.SectionTitle.Trim(),
                        SectionInstructions = string.IsNullOrWhiteSpace(qq.SectionInstructions) ? null : qq.SectionInstructions.Trim(),
                    },
                    transaction,
                    cancellationToken: ct));
            }
        }

        return new HomeworkQuizSyncResult(
            QuizId: quizId,
            Status: "DRAFT",
            MaxScore: input.MaxScore,
            DurationMinutes: normalizedDuration,
            MaxAttempts: normalizedMaxAttempts,
            ShowAnswersAfterSubmit: input.ShowAnswersAfterSubmit);
    }

    public async Task UpdateHomeworkQuizMetadataAsync(
        DbConnection connection,
        DbTransaction transaction,
        Guid quizId,
        string title,
        string? description,
        decimal maxScore,
        DateTimeOffset? dueAt,
        int? durationMinutes,
        int? maxAttempts,
        bool? showAnswersAfterSubmit,
        bool? shuffleQuestions,
        bool? shuffleOptions,
        CancellationToken ct = default)
    {
        var row = await connection.QuerySingleOrDefaultAsync<(Guid Id, string Status)>(new CommandDefinition(
            "SELECT id AS Id, status AS Status FROM quizzes WHERE id = @QuizId FOR UPDATE;",
            new { QuizId = quizId },
            transaction,
            cancellationToken: ct));

        if (row.Id == Guid.Empty)
            throw new NotFoundException("Không tìm thấy bộ câu hỏi liên kết.");

        if (!string.Equals(row.Status, "DRAFT", StringComparison.OrdinalIgnoreCase))
            throw new ConflictException("Cần thu hồi bài tập về trạng thái Nháp trước khi chỉnh sửa.", ErrorCode.AssignmentMustRevokeToDraft);

        var normDuration = durationMinutes is > 0 ? durationMinutes : (durationMinutes == 0 ? null : (int?)null);
        var normAttempts = maxAttempts is > 0 ? maxAttempts : (maxAttempts == 0 ? null : (int?)null);

        await connection.ExecuteAsync(new CommandDefinition(
            """
            UPDATE quizzes
            SET title = @Title,
                description = @Description,
                max_score = @MaxScore,
                close_at = @CloseAt,
                strict_close = (@CloseAt IS NOT NULL),
                duration_minutes = CASE WHEN @UpdateDuration THEN @DurationMinutes ELSE duration_minutes END,
                max_attempts = CASE WHEN @UpdateAttempts THEN @MaxAttempts ELSE max_attempts END,
                show_correct_answers = COALESCE(@ShowAnswersAfterSubmit, show_correct_answers),
                shuffle_questions = COALESCE(@ShuffleQuestions, shuffle_questions),
                shuffle_options = COALESCE(@ShuffleOptions, shuffle_options),
                row_version = row_version + 1,
                updated_at = now()
            WHERE id = @QuizId;
            """,
            new
            {
                QuizId = quizId,
                Title = title.Trim(),
                Description = description?.Trim(),
                MaxScore = maxScore,
                CloseAt = dueAt,
                UpdateDuration = durationMinutes.HasValue,
                DurationMinutes = normDuration,
                UpdateAttempts = maxAttempts.HasValue,
                MaxAttempts = normAttempts,
                ShowAnswersAfterSubmit = showAnswersAfterSubmit,
                ShuffleQuestions = shuffleQuestions,
                ShuffleOptions = shuffleOptions,
            },
            transaction,
            cancellationToken: ct));
    }

    public async Task<HomeworkQuizSyncResult> PublishLinkedQuizAsync(
        DbConnection connection,
        DbTransaction transaction,
        Guid quizId,
        Guid actorId,
        CancellationToken ct = default)
    {
        var quiz = await connection.QuerySingleOrDefaultAsync<QuizLockRow>(new CommandDefinition(
            """
            SELECT id AS Id,
                   class_id AS ClassId,
                   status AS Status,
                   selection_mode AS SelectionMode,
                   max_score AS MaxScore,
                   duration_minutes AS DurationMinutes,
                   max_attempts AS MaxAttempts,
                   show_correct_answers AS ShowCorrectAnswers,
                   draft_content::text AS DraftContent
            FROM quizzes
            WHERE id = @QuizId
            FOR UPDATE;
            """,
            new { QuizId = quizId },
            transaction,
            cancellationToken: ct)) ?? throw new NotFoundException("Không tìm thấy bộ câu hỏi liên kết.");

        if (!string.IsNullOrWhiteSpace(quiz.DraftContent))
            throw new BadRequestException("Vui lòng lưu và hoàn thiện các câu hỏi trong trình soạn bài tập trước khi giao bài.");

        if (string.Equals(quiz.SelectionMode, "MANUAL", StringComparison.OrdinalIgnoreCase))
        {
            var stats = await connection.QuerySingleAsync<(int Count, decimal SumPoints)>(new CommandDefinition(
                """
                SELECT COUNT(*)::int AS Count, COALESCE(SUM(max_points), 0) AS SumPoints
                FROM quiz_questions
                WHERE quiz_id = @QuizId;
                """,
                new { QuizId = quizId },
                transaction,
                cancellationToken: ct));

            if (stats.Count == 0)
                throw new BadRequestException("Không thể xuất bản: bài tập trắc nghiệm phải có ít nhất 1 câu hỏi.");

            if (Math.Round(stats.SumPoints, 2) != Math.Round(quiz.MaxScore, 2))
                throw new BusinessRuleException($"Tổng điểm các câu ({stats.SumPoints:0.##}) phải bằng điểm tối đa ({quiz.MaxScore:0.##}).");
        }

        if (!string.Equals(quiz.Status, "PUBLISHED", StringComparison.OrdinalIgnoreCase))
        {
            await connection.ExecuteAsync(new CommandDefinition(
                "UPDATE quizzes SET status = 'PUBLISHED', row_version = row_version + 1, updated_at = now() WHERE id = @QuizId;",
                new { QuizId = quizId },
                transaction,
                cancellationToken: ct));
        }

        return new HomeworkQuizSyncResult(
            QuizId: quiz.Id,
            Status: "PUBLISHED",
            MaxScore: quiz.MaxScore,
            DurationMinutes: quiz.DurationMinutes,
            MaxAttempts: quiz.MaxAttempts,
            ShowAnswersAfterSubmit: quiz.ShowCorrectAnswers);
    }

    public async Task RevokeLinkedQuizAsync(
        DbConnection connection,
        DbTransaction transaction,
        Guid quizId,
        Guid actorId,
        CancellationToken ct = default)
    {
        var status = await connection.ExecuteScalarAsync<string?>(new CommandDefinition(
            "SELECT status FROM quizzes WHERE id = @QuizId FOR UPDATE;",
            new { QuizId = quizId },
            transaction,
            cancellationToken: ct)) ?? throw new NotFoundException("Không tìm thấy bộ câu hỏi liên kết.");

        if (string.Equals(status, "DRAFT", StringComparison.OrdinalIgnoreCase))
            return;

        var hasInProgress = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            """
            SELECT EXISTS (
                SELECT 1
                FROM quiz_attempts
                WHERE quiz_id = @QuizId
                  AND attempt_mode = 'GRADED'
                  AND status = 'IN_PROGRESS'
            );
            """,
            new { QuizId = quizId },
            transaction,
            cancellationToken: ct));

        if (hasInProgress)
            throw new ConflictException(
                "Đang có học sinh làm bài tập, không thể thu hồi về nháp lúc này.",
                ErrorCode.AssignmentHasActiveAttempts);

        await connection.ExecuteAsync(new CommandDefinition(
            "UPDATE quizzes SET status = 'DRAFT', row_version = row_version + 1, updated_at = now() WHERE id = @QuizId;",
            new { QuizId = quizId },
            transaction,
            cancellationToken: ct));
    }

    public async Task DeleteLinkedQuizIfUnusedAsync(
        DbConnection connection,
        DbTransaction transaction,
        Guid quizId,
        CancellationToken ct = default)
    {
        var hasAttempts = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "SELECT EXISTS (SELECT 1 FROM quiz_attempts WHERE quiz_id = @QuizId);",
            new { QuizId = quizId },
            transaction,
            cancellationToken: ct));

        if (hasAttempts)
            throw new ConflictException(
                "Bài tập đã có học sinh làm bài, không thể xóa.",
                ErrorCode.AssignmentHasSubmissions);

        await connection.ExecuteAsync(new CommandDefinition(
            "DELETE FROM quizzes WHERE id = @QuizId;",
            new { QuizId = quizId },
            transaction,
            cancellationToken: ct));
    }

    private sealed class QuizLockRow
    {
        public Guid Id { get; init; }
        public Guid ClassId { get; init; }
        public string Status { get; init; } = string.Empty;
        public string SelectionMode { get; init; } = "MANUAL";
        public decimal MaxScore { get; init; }
        public int? DurationMinutes { get; init; }
        public int? MaxAttempts { get; init; }
        public bool ShowCorrectAnswers { get; init; }
        public string? DraftContent { get; init; }
    }
}
