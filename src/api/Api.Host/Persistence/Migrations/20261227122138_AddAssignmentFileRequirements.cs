using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Api.Host.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddAssignmentFileRequirements : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "allowed_file_extensions",
                table: "assignments",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "max_file_size_mb",
                table: "assignments",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "require_file_submission",
                table: "assignments",
                type: "boolean",
                nullable: false,
                defaultValue: false);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "allowed_file_extensions",
                table: "assignments");

            migrationBuilder.DropColumn(
                name: "max_file_size_mb",
                table: "assignments");

            migrationBuilder.DropColumn(
                name: "require_file_submission",
                table: "assignments");
        }
    }
}
