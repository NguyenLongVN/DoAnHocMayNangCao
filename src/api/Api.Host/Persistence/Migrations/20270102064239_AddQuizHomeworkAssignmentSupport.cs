using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Api.Host.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddQuizHomeworkAssignmentSupport : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<int>(
                name: "max_attempts",
                table: "quizzes",
                type: "integer",
                nullable: true,
                oldClrType: typeof(int),
                oldType: "integer",
                oldDefaultValue: 1);

            migrationBuilder.AlterColumn<int>(
                name: "duration_minutes",
                table: "quizzes",
                type: "integer",
                nullable: true,
                oldClrType: typeof(int),
                oldType: "integer");

            migrationBuilder.AddColumn<string>(
                name: "purpose",
                table: "quizzes",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "EXAM");

            migrationBuilder.AddColumn<Guid>(
                name: "linked_quiz_id",
                table: "assignments",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_quizzes_class_id_purpose_status",
                table: "quizzes",
                columns: new[] { "class_id", "purpose", "status" });

            migrationBuilder.CreateIndex(
                name: "ix_assignments_linked_quiz_id",
                table: "assignments",
                column: "linked_quiz_id",
                unique: true,
                filter: "linked_quiz_id IS NOT NULL");

            migrationBuilder.AddForeignKey(
                name: "fk_assignments_quizzes_linked_quiz_id",
                table: "assignments",
                column: "linked_quiz_id",
                principalTable: "quizzes",
                principalColumn: "id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "fk_assignments_quizzes_linked_quiz_id",
                table: "assignments");

            migrationBuilder.DropIndex(
                name: "ix_quizzes_class_id_purpose_status",
                table: "quizzes");

            migrationBuilder.DropIndex(
                name: "ix_assignments_linked_quiz_id",
                table: "assignments");

            migrationBuilder.DropColumn(
                name: "purpose",
                table: "quizzes");

            migrationBuilder.DropColumn(
                name: "linked_quiz_id",
                table: "assignments");

            migrationBuilder.AlterColumn<int>(
                name: "max_attempts",
                table: "quizzes",
                type: "integer",
                nullable: false,
                defaultValue: 1,
                oldClrType: typeof(int),
                oldType: "integer",
                oldNullable: true);

            migrationBuilder.AlterColumn<int>(
                name: "duration_minutes",
                table: "quizzes",
                type: "integer",
                nullable: false,
                defaultValue: 0,
                oldClrType: typeof(int),
                oldType: "integer",
                oldNullable: true);
        }
    }
}
