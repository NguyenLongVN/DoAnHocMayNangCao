using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Api.Host.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class EmailPasswordAndSystemRoles : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_email_google_domain,
                    DROP CONSTRAINT IF EXISTS chk_users_gmail,
                    DROP CONSTRAINT IF EXISTS chk_users_sys_role;
                UPDATE users u SET sys_role = CASE
                    WHEN u.email = 'teacher@gmail.com' OR EXISTS
                        (SELECT 1 FROM classes c WHERE c.owner_teacher_id = u.id)
                    THEN 'TEACHER' ELSE 'STUDENT' END
                WHERE sys_role = 'USER';
                """);

            migrationBuilder.DropIndex(
                name: "ix_users_google_sub",
                table: "users");

            migrationBuilder.AlterColumn<string>(
                name: "sys_role",
                table: "users",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "STUDENT",
                oldClrType: typeof(string),
                oldType: "character varying(20)",
                oldMaxLength: 20,
                oldDefaultValue: "USER");

            migrationBuilder.AlterColumn<string>(
                name: "google_sub",
                table: "users",
                type: "character varying(128)",
                maxLength: 128,
                nullable: true,
                oldClrType: typeof(string),
                oldType: "character varying(128)",
                oldMaxLength: 128);

            migrationBuilder.AddColumn<bool>(
                name: "email_verified",
                table: "users",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.Sql("UPDATE users SET email_verified = true;");

            migrationBuilder.AddColumn<string>(
                name: "password_hash",
                table: "users",
                type: "text",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_users_google_sub",
                table: "users",
                column: "google_sub",
                unique: true,
                filter: "google_sub IS NOT NULL");

            migrationBuilder.AddCheckConstraint(
                name: "chk_users_email",
                table: "users",
                sql: "email ~ '^[^@[:space:]]+@[^@[:space:]]+$'");

            migrationBuilder.AddCheckConstraint(
                name: "chk_users_sys_role",
                table: "users",
                sql: "sys_role IN ('STUDENT', 'TEACHER', 'ADMIN')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_users_google_sub",
                table: "users");

            migrationBuilder.DropCheckConstraint(
                name: "chk_users_email",
                table: "users");

            migrationBuilder.DropCheckConstraint(
                name: "chk_users_sys_role",
                table: "users");

            migrationBuilder.Sql("""
                DO $$ BEGIN
                    IF EXISTS (SELECT 1 FROM users WHERE password_hash IS NOT NULL OR google_sub IS NULL) THEN
                        RAISE EXCEPTION 'Cannot downgrade while password accounts exist';
                    END IF;
                END $$;
                UPDATE users SET sys_role = 'USER' WHERE sys_role IN ('TEACHER','STUDENT');
                ALTER TABLE users ADD CONSTRAINT chk_users_sys_role CHECK (sys_role IN ('USER','ADMIN')),
                    ADD CONSTRAINT chk_users_email_google_domain CHECK (email ~* '^[^@\s]+@(gmail\.com|googlemail\.com)$');
                """);

            migrationBuilder.DropColumn(
                name: "email_verified",
                table: "users");

            migrationBuilder.DropColumn(
                name: "password_hash",
                table: "users");

            migrationBuilder.AlterColumn<string>(
                name: "sys_role",
                table: "users",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "USER",
                oldClrType: typeof(string),
                oldType: "character varying(20)",
                oldMaxLength: 20,
                oldDefaultValue: "STUDENT");

            migrationBuilder.AlterColumn<string>(
                name: "google_sub",
                table: "users",
                type: "character varying(128)",
                maxLength: 128,
                nullable: false,
                defaultValue: "",
                oldClrType: typeof(string),
                oldType: "character varying(128)",
                oldMaxLength: 128,
                oldNullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_users_google_sub",
                table: "users",
                column: "google_sub",
                unique: true);
        }
    }
}
