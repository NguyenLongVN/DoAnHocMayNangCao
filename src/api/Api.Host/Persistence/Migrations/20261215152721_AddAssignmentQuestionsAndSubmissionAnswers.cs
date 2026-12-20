using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Api.Host.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddAssignmentQuestionsAndSubmissionAnswers : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "grades_published",
                table: "submissions",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<bool>(
                name: "needs_manual_grading",
                table: "submissions",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<int>(
                name: "row_version",
                table: "submissions",
                type: "integer",
                nullable: false,
                defaultValue: 1);

            migrationBuilder.AddColumn<string>(
                name: "description",
                table: "assignments",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "publish_grades_policy",
                table: "assignments",
                type: "character varying(32)",
                maxLength: 32,
                nullable: false,
                defaultValue: "AFTER_GRADING");

            migrationBuilder.AddColumn<bool>(
                name: "show_correct_answers",
                table: "assignments",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "assignment_questions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    assignment_id = table.Column<Guid>(type: "uuid", nullable: false),
                    source_question_id = table.Column<Guid>(type: "uuid", nullable: true),
                    topic_id = table.Column<Guid>(type: "uuid", nullable: true),
                    position = table.Column<int>(type: "integer", nullable: false),
                    question_type = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    content = table.Column<string>(type: "text", nullable: false),
                    options_json = table.Column<string>(type: "jsonb", nullable: true),
                    accepted_answers_json = table.Column<string>(type: "jsonb", nullable: true),
                    grading_rubric_json = table.Column<string>(type: "jsonb", nullable: true),
                    explanation = table.Column<string>(type: "text", nullable: true),
                    max_points = table.Column<decimal>(type: "numeric(6,2)", precision: 6, scale: 2, nullable: false, defaultValue: 1.00m),
                    version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    row_version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_assignment_questions", x => x.id);
                    table.ForeignKey(
                        name: "fk_assignment_questions_assignments_assignment_id",
                        column: x => x.assignment_id,
                        principalTable: "assignments",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_assignment_questions_questions_source_question_id",
                        column: x => x.source_question_id,
                        principalTable: "questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_assignment_questions_topics_topic_id",
                        column: x => x.topic_id,
                        principalTable: "topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateTable(
                name: "submission_answers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    submission_id = table.Column<Guid>(type: "uuid", nullable: false),
                    assignment_question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    question_version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    question_type_snapshot = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    content_snapshot = table.Column<string>(type: "text", nullable: false),
                    options_snapshot = table.Column<string>(type: "jsonb", nullable: true),
                    max_points_snapshot = table.Column<decimal>(type: "numeric(6,2)", precision: 6, scale: 2, nullable: false),
                    selected_option_ids_json = table.Column<string>(type: "jsonb", nullable: true),
                    text_answer = table.Column<string>(type: "text", nullable: true),
                    attachment_key = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    attachment_mime = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    file_size_bytes = table.Column<long>(type: "bigint", nullable: true),
                    client_seq = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    grading_status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "PENDING"),
                    awarded_points = table.Column<decimal>(type: "numeric(6,2)", precision: 6, scale: 2, nullable: true),
                    is_correct = table.Column<bool>(type: "boolean", nullable: true),
                    feedback = table.Column<string>(type: "text", nullable: true),
                    graded_by = table.Column<Guid>(type: "uuid", nullable: true),
                    graded_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_submission_answers", x => x.id);
                    table.ForeignKey(
                        name: "fk_submission_answers_assignment_questions_assignment_question",
                        column: x => x.assignment_question_id,
                        principalTable: "assignment_questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_submission_answers_submissions_submission_id",
                        column: x => x.submission_id,
                        principalTable: "submissions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_submission_answers_users_graded_by",
                        column: x => x.graded_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateIndex(
                name: "ix_submissions_single_draft_per_student",
                table: "submissions",
                columns: new[] { "assignment_id", "student_id" },
                unique: true,
                filter: "status = 'DRAFT'");

            migrationBuilder.CreateIndex(
                name: "ix_assignment_questions_assignment_id_position",
                table: "assignment_questions",
                columns: new[] { "assignment_id", "position" });

            migrationBuilder.CreateIndex(
                name: "ix_assignment_questions_source_question_id",
                table: "assignment_questions",
                column: "source_question_id");

            migrationBuilder.CreateIndex(
                name: "ix_assignment_questions_topic_id",
                table: "assignment_questions",
                column: "topic_id");

            migrationBuilder.CreateIndex(
                name: "ix_submission_answers_assignment_question_id",
                table: "submission_answers",
                column: "assignment_question_id");

            migrationBuilder.CreateIndex(
                name: "ix_submission_answers_graded_by",
                table: "submission_answers",
                column: "graded_by");

            migrationBuilder.CreateIndex(
                name: "ix_submission_answers_submission_id_assignment_question_id",
                table: "submission_answers",
                columns: new[] { "submission_id", "assignment_question_id" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "submission_answers");

            migrationBuilder.DropTable(
                name: "assignment_questions");

            migrationBuilder.DropIndex(
                name: "ix_submissions_single_draft_per_student",
                table: "submissions");

            migrationBuilder.DropColumn(
                name: "grades_published",
                table: "submissions");

            migrationBuilder.DropColumn(
                name: "needs_manual_grading",
                table: "submissions");

            migrationBuilder.DropColumn(
                name: "row_version",
                table: "submissions");

            migrationBuilder.DropColumn(
                name: "description",
                table: "assignments");

            migrationBuilder.DropColumn(
                name: "publish_grades_policy",
                table: "assignments");

            migrationBuilder.DropColumn(
                name: "show_correct_answers",
                table: "assignments");
        }
    }
}
