using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Api.Host.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddQuestionSections : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "section_instructions",
                table: "quiz_questions",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "section_title",
                table: "quiz_questions",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "section_instructions",
                table: "assignment_questions",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "section_title",
                table: "assignment_questions",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "section_instructions",
                table: "quiz_questions");

            migrationBuilder.DropColumn(
                name: "section_title",
                table: "quiz_questions");

            migrationBuilder.DropColumn(
                name: "section_instructions",
                table: "assignment_questions");

            migrationBuilder.DropColumn(
                name: "section_title",
                table: "assignment_questions");
        }
    }
}
