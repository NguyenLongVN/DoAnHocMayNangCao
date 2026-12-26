using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Api.Host.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddAssignmentShuffleFlags : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "shuffle_options",
                table: "assignments",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "shuffle_questions",
                table: "assignments",
                type: "boolean",
                nullable: false,
                defaultValue: false);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "shuffle_options",
                table: "assignments");

            migrationBuilder.DropColumn(
                name: "shuffle_questions",
                table: "assignments");
        }
    }
}
