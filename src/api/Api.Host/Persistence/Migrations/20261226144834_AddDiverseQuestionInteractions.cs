using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Api.Host.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddDiverseQuestionInteractions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "structured_answer",
                table: "submission_answers",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "interaction_config",
                table: "questions",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "interaction_type",
                table: "questions",
                type: "character varying(40)",
                maxLength: 40,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "correct_interaction_answer",
                table: "attempt_question_snapshots",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "interaction_config",
                table: "attempt_question_snapshots",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "interaction_type",
                table: "attempt_question_snapshots",
                type: "character varying(40)",
                maxLength: 40,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "structured_answer",
                table: "attempt_answers",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "interaction_config",
                table: "assignment_questions",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "interaction_type",
                table: "assignment_questions",
                type: "character varying(40)",
                maxLength: 40,
                nullable: true);

            migrationBuilder.Sql("""
                CREATE OR REPLACE VIEW v_attempt_questions_public AS
                SELECT
                    id,
                    attempt_id,
                    position,
                    type,
                    content_snapshot,
                    options_snapshot,
                    max_points,
                    interaction_type,
                    interaction_config
                FROM attempt_question_snapshots;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP VIEW IF EXISTS v_attempt_questions_public;
                CREATE OR REPLACE VIEW v_attempt_questions_public AS
                SELECT
                    id,
                    attempt_id,
                    position,
                    type,
                    content_snapshot,
                    options_snapshot,
                    max_points
                FROM attempt_question_snapshots;
                """);

            migrationBuilder.DropColumn(
                name: "structured_answer",
                table: "submission_answers");

            migrationBuilder.DropColumn(
                name: "interaction_config",
                table: "questions");

            migrationBuilder.DropColumn(
                name: "interaction_type",
                table: "questions");

            migrationBuilder.DropColumn(
                name: "correct_interaction_answer",
                table: "attempt_question_snapshots");

            migrationBuilder.DropColumn(
                name: "interaction_config",
                table: "attempt_question_snapshots");

            migrationBuilder.DropColumn(
                name: "interaction_type",
                table: "attempt_question_snapshots");

            migrationBuilder.DropColumn(
                name: "structured_answer",
                table: "attempt_answers");

            migrationBuilder.DropColumn(
                name: "interaction_config",
                table: "assignment_questions");

            migrationBuilder.DropColumn(
                name: "interaction_type",
                table: "assignment_questions");
        }
    }
}
