using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Api.Host.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class UnifiedQuizSupervision : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "block_clipboard",
                table: "quizzes",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "detect_dev_tools",
                table: "quizzes",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "draft_content",
                table: "quizzes",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "legacy_supervision",
                table: "quizzes",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "require_fullscreen",
                table: "quizzes",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "track_focus_loss",
                table: "quizzes",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "track_resize_anomaly",
                table: "quizzes",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "supervision_snapshot",
                table: "quiz_attempts",
                type: "jsonb",
                nullable: true);

            // Only quizzes that predate the migration inherit the original monitoring policy.
            // NULL on submitted attempts means that no historical policy was recorded.
            migrationBuilder.Sql("""
                UPDATE quizzes SET legacy_supervision = true, require_fullscreen = true,
                    track_focus_loss = true, block_clipboard = true,
                    detect_dev_tools = true, track_resize_anomaly = true;

                UPDATE quiz_attempts a SET supervision_snapshot = jsonb_build_object(
                    'version', 1, 'shuffleQuestions', q.shuffle_questions,
                    'shuffleOptions', q.shuffle_options, 'requireFullscreen', true,
                    'trackFocusLoss', true, 'blockClipboard', true, 'detectDevTools', true,
                    'trackResizeAnomaly', true, 'maxViolations', q.max_violations,
                    'autoSubmitOnLimit', q.auto_submit_on_limit)
                FROM quizzes q WHERE a.quiz_id = q.id
                    AND a.attempt_mode = 'GRADED' AND a.status = 'IN_PROGRESS';
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "block_clipboard",
                table: "quizzes");

            migrationBuilder.DropColumn(
                name: "detect_dev_tools",
                table: "quizzes");

            migrationBuilder.DropColumn(
                name: "draft_content",
                table: "quizzes");

            migrationBuilder.DropColumn(
                name: "legacy_supervision",
                table: "quizzes");

            migrationBuilder.DropColumn(
                name: "require_fullscreen",
                table: "quizzes");

            migrationBuilder.DropColumn(
                name: "track_focus_loss",
                table: "quizzes");

            migrationBuilder.DropColumn(
                name: "track_resize_anomaly",
                table: "quizzes");

            migrationBuilder.DropColumn(
                name: "supervision_snapshot",
                table: "quiz_attempts");
        }
    }
}
