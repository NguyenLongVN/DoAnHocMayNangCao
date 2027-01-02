using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Api.Host.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddQuestionClassId : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "class_id",
                table: "questions",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_questions_class_id_visibility_status",
                table: "questions",
                columns: new[] { "class_id", "visibility", "status" });

            migrationBuilder.AddForeignKey(
                name: "fk_questions_classes_class_id",
                table: "questions",
                column: "class_id",
                principalTable: "classes",
                principalColumn: "id",
                onDelete: ReferentialAction.SetNull);

            migrationBuilder.Sql("""
                UPDATE questions q
                SET class_id = (
                    SELECT c.id
                    FROM classes c
                    WHERE c.subject_id = q.subject_id
                      AND c.status = 'ACTIVE'
                      AND (
                          c.owner_teacher_id = q.created_by
                          OR EXISTS (
                              SELECT 1 FROM class_members cm
                              WHERE cm.class_id = c.id
                                AND cm.user_id = q.created_by
                                AND cm.role = 'TEACHER'
                                AND cm.status = 'ACTIVE'
                          )
                      )
                    ORDER BY (c.owner_teacher_id = q.created_by) DESC, c.created_at ASC, c.id ASC
                    LIMIT 1
                )
                WHERE q.visibility = 'PRIVATE'
                  AND q.class_id IS NULL;

                UPDATE questions
                SET class_id = NULL
                WHERE visibility = 'SHARED'
                  AND class_id IS NOT NULL;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "fk_questions_classes_class_id",
                table: "questions");

            migrationBuilder.DropIndex(
                name: "ix_questions_class_id_visibility_status",
                table: "questions");

            migrationBuilder.DropColumn(
                name: "class_id",
                table: "questions");
        }
    }
}
