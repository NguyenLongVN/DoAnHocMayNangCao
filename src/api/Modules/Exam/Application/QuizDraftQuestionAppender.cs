using System.Data.Common;
using System.Text.Json;
using System.Text.Json.Nodes;
using Dapper;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Results;

namespace Modules.Exam.Application;

internal sealed class QuizDraftQuestionAppender : IQuizDraftQuestionAppender
{
    public async Task<int> AppendQuestionsToDraftQuizAsync(
        DbConnection connection,
        DbTransaction transaction,
        Guid quizId,
        Guid classId,
        IReadOnlyList<DraftQuestionAppendItem> items,
        CancellationToken ct = default)
    {
        if (items.Count == 0) return 0;

        var quizRow = await connection.QuerySingleOrDefaultAsync<(Guid Id, Guid ClassId, string Status, string? DraftContent)>(
            new CommandDefinition(
                """
                SELECT id AS Id, class_id AS ClassId, status AS Status, draft_content::text AS DraftContent
                FROM quizzes
                WHERE id = @QuizId
                FOR UPDATE;
                """,
                new { QuizId = quizId },
                transaction: transaction,
                cancellationToken: ct));

        if (quizRow.Id == Guid.Empty)
            throw new NotFoundException("Không tìm thấy đề thi.");

        if (quizRow.ClassId != classId)
            throw new BadRequestException("Đề thi không thuộc lớp học đang chọn.");

        if (!string.Equals(quizRow.Status, "DRAFT", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                "Đề thi đang ở trạng thái đã xuất bản hoặc đã đóng. Vui lòng thu hồi về Nháp trước khi thêm câu hỏi.",
                ErrorCode.QuizMustRevokeToDraft);
        }

        var maxPos = await connection.ExecuteScalarAsync<int?>(
            new CommandDefinition(
                "SELECT MAX(position) FROM quiz_questions WHERE quiz_id = @QuizId;",
                new { QuizId = quizId },
                transaction: transaction,
                cancellationToken: ct)) ?? 0;

        var nextPos = maxPos + 1;
        var addedCount = 0;

        foreach (var item in items)
        {
            var inserted = await connection.ExecuteAsync(
                new CommandDefinition(
                    """
                    INSERT INTO quiz_questions (quiz_id, question_id, position, max_points, section_title)
                    VALUES (@QuizId, @QuestionId, @Position, 1.00, 'Phần 1')
                    ON CONFLICT (quiz_id, question_id) DO NOTHING;
                    """,
                    new { QuizId = quizId, item.QuestionId, Position = nextPos },
                    transaction: transaction,
                    cancellationToken: ct));
            if (inserted > 0)
            {
                addedCount++;
                nextPos++;
            }
        }

        var updatedDraftContent = MergeIntoDraftContentIfPresent(quizRow.DraftContent, items);

        await connection.ExecuteAsync(
            new CommandDefinition(
                """
                UPDATE quizzes
                SET selection_mode = 'MANUAL',
                    draft_content = COALESCE(@DraftContent::jsonb, draft_content),
                    row_version = row_version + 1,
                    updated_at = now()
                WHERE id = @QuizId;
                """,
                new { QuizId = quizId, DraftContent = updatedDraftContent },
                transaction: transaction,
                cancellationToken: ct));

        return addedCount;
    }

    private static string? MergeIntoDraftContentIfPresent(
        string? rawDraftContent,
        IReadOnlyList<DraftQuestionAppendItem> items)
    {
        if (string.IsNullOrWhiteSpace(rawDraftContent)) return null;
        try
        {
            var root = JsonNode.Parse(rawDraftContent)?.AsObject();
            if (root is null) return null;

            var sections = root["sections"] as JsonArray ?? [];
            if (sections.Count == 0)
            {
                sections.Add(new JsonObject
                {
                    ["id"] = "sec-1",
                    ["title"] = "Phần 1",
                    ["instructions"] = "",
                });
                root["sections"] = sections;
            }

            var targetSectionId = sections[0]?["id"]?.GetValue<string>() ?? "sec-1";
            var drafts = root["drafts"] as JsonArray ?? new JsonArray();

            foreach (var item in items)
            {
                var accepted = new JsonArray();
                if (!string.IsNullOrWhiteSpace(item.AcceptedAnswersJson))
                {
                    try
                    {
                        var parsed = JsonSerializer.Deserialize<string[]>(item.AcceptedAnswersJson);
                        if (parsed is not null)
                        {
                            foreach (var a in parsed) accepted.Add(a);
                        }
                    }
                    catch
                    {
                        // Ignore malformed accepted answers JSON
                    }
                }
                if (accepted.Count == 0) accepted.Add("");

                var opts = new JsonArray();
                foreach (var o in item.Options)
                {
                    opts.Add(new JsonObject
                    {
                        ["id"] = o.Id.ToString(),
                        ["label"] = o.Label,
                        ["content"] = o.Content,
                        ["isCorrect"] = o.IsCorrect,
                        ["position"] = o.Position,
                    });
                }

                drafts.Add(new JsonObject
                {
                    ["localId"] = $"imp-{item.QuestionId}",
                    ["sectionId"] = targetSectionId,
                    ["questionBankId"] = item.QuestionId.ToString(),
                    ["sourceQuestionId"] = item.QuestionId.ToString(),
                    ["rowVersion"] = 1,
                    ["isFromBank"] = true,
                    ["topicId"] = item.TopicIds.Count > 0 ? item.TopicIds[0].ToString() : "",
                    ["difficulty"] = item.Difficulty,
                    ["kind"] = item.CoreType,
                    ["content"] = item.Content,
                    ["imageUrl"] = "",
                    ["audioUrl"] = "",
                    ["options"] = opts,
                    ["acceptedAnswers"] = accepted,
                    ["gradingRubric"] = "",
                    ["explanation"] = item.Explanation ?? "",
                    ["maxPoints"] = 1,
                });
            }

            root["drafts"] = drafts;
            return root.ToJsonString();
        }
        catch
        {
            return null;
        }
    }
}
