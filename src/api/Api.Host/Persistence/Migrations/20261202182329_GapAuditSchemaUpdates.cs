using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Api.Host.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class GapAuditSchemaUpdates : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "consecutive_strong_count",
                table: "student_topic_mastery",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<decimal>(
                name: "previous_mastery_score",
                table: "student_topic_mastery",
                type: "numeric(5,4)",
                precision: 5,
                scale: 4,
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "trend",
                table: "student_topic_mastery",
                type: "numeric(6,4)",
                precision: 6,
                scale: 4,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "last_heartbeat_at",
                table: "quiz_attempts",
                type: "timestamptz",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "reopened_until",
                table: "quiz_attempts",
                type: "timestamptz",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "session_token_hash",
                table: "quiz_attempts",
                type: "character varying(128)",
                maxLength: 128,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "consecutive_strong_count",
                table: "student_topic_mastery");

            migrationBuilder.DropColumn(
                name: "previous_mastery_score",
                table: "student_topic_mastery");

            migrationBuilder.DropColumn(
                name: "trend",
                table: "student_topic_mastery");

            migrationBuilder.DropColumn(
                name: "last_heartbeat_at",
                table: "quiz_attempts");

            migrationBuilder.DropColumn(
                name: "reopened_until",
                table: "quiz_attempts");

            migrationBuilder.DropColumn(
                name: "session_token_hash",
                table: "quiz_attempts");
        }
    }
}
