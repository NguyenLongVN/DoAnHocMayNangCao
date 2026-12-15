using System;
using System.Net;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

#pragma warning disable CA1814 // Prefer jagged arrays over multidimensional

namespace Api.Host.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class InitialSchema : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                CREATE EXTENSION IF NOT EXISTS pgcrypto;
                CREATE EXTENSION IF NOT EXISTS citext;
                """);

            migrationBuilder.AlterDatabase()
                .Annotation("Npgsql:PostgresExtension:citext", ",,")
                .Annotation("Npgsql:PostgresExtension:pgcrypto", ",,");

            migrationBuilder.CreateTable(
                name: "subjects",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    code = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    description = table.Column<string>(type: "text", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_subjects", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "users",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    google_sub = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    email = table.Column<string>(type: "citext", nullable: false),
                    full_name = table.Column<string>(type: "character varying(150)", maxLength: 150, nullable: false),
                    avatar_url = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    sys_role = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "USER"),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "ACTIVE"),
                    last_login_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_users", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "topics",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    subject_id = table.Column<Guid>(type: "uuid", nullable: false),
                    parent_id = table.Column<Guid>(type: "uuid", nullable: true),
                    name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    slug = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    depth = table.Column<short>(type: "smallint", nullable: false),
                    sort_order = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_topics", x => x.id);
                    table.ForeignKey(
                        name: "fk_topics_subjects_subject_id",
                        column: x => x.subject_id,
                        principalTable: "subjects",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_topics_topics_parent_id",
                        column: x => x.parent_id,
                        principalTable: "topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "audit_logs",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityAlwaysColumn),
                    actor_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    action = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    target_type = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: false),
                    target_id = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    ip_address = table.Column<IPAddress>(type: "inet", nullable: true),
                    user_agent = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    metadata = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'{}'::jsonb"),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_audit_logs", x => x.id);
                    table.ForeignKey(
                        name: "fk_audit_logs_users_actor_user_id",
                        column: x => x.actor_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateTable(
                name: "classes",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    subject_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_teacher_id = table.Column<Guid>(type: "uuid", nullable: false),
                    join_code = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    join_code_expires_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false),
                    name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    description = table.Column<string>(type: "text", nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "ACTIVE"),
                    settings = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'{\"require_approval\":false,\"allow_late\":true,\"max_violations\":5,\"auto_submit_on_limit\":true,\"show_result_policy\":\"IMMEDIATE\",\"show_correct_answers\":true,\"ai_auto_approve\":false,\"ai_daily_quota\":50}'::jsonb"),
                    row_version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_classes", x => x.id);
                    table.ForeignKey(
                        name: "fk_classes_subjects_subject_id",
                        column: x => x.subject_id,
                        principalTable: "subjects",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_classes_users_owner_teacher_id",
                        column: x => x.owner_teacher_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "notifications",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    type = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: false),
                    title = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    body = table.Column<string>(type: "text", nullable: false),
                    payload = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'{}'::jsonb"),
                    is_read = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    read_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_notifications", x => x.id);
                    table.ForeignKey(
                        name: "fk_notifications_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "questions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    subject_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    type = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    content = table.Column<string>(type: "text", nullable: false),
                    explanation = table.Column<string>(type: "text", nullable: true),
                    difficulty = table.Column<short>(type: "smallint", nullable: false, defaultValue: (short)1),
                    accepted_answers = table.Column<string>(type: "jsonb", nullable: true),
                    grading_rubric = table.Column<string>(type: "jsonb", nullable: true),
                    version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "ACTIVE"),
                    row_version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_questions", x => x.id);
                    table.ForeignKey(
                        name: "fk_questions_subjects_subject_id",
                        column: x => x.subject_id,
                        principalTable: "subjects",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_questions_users_created_by",
                        column: x => x.created_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "refresh_tokens",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    token_hash = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    family_id = table.Column<Guid>(type: "uuid", nullable: false),
                    expires_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false),
                    revoked_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    replaced_by = table.Column<Guid>(type: "uuid", nullable: true),
                    created_by_ip = table.Column<IPAddress>(type: "inet", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_refresh_tokens", x => x.id);
                    table.ForeignKey(
                        name: "fk_refresh_tokens_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "topic_prerequisites",
                columns: table => new
                {
                    topic_id = table.Column<Guid>(type: "uuid", nullable: false),
                    prerequisite_topic_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_topic_prerequisites", x => new { x.topic_id, x.prerequisite_topic_id });
                    table.ForeignKey(
                        name: "fk_topic_prerequisites_topics_prerequisite_topic_id",
                        column: x => x.prerequisite_topic_id,
                        principalTable: "topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_topic_prerequisites_topics_topic_id",
                        column: x => x.topic_id,
                        principalTable: "topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "assignments",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    class_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    title = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    instructions = table.Column<string>(type: "text", nullable: true),
                    max_score = table.Column<decimal>(type: "numeric(6,2)", precision: 6, scale: 2, nullable: false, defaultValue: 100m),
                    open_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    due_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    close_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    allow_late = table.Column<bool>(type: "boolean", nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "DRAFT"),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    row_version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_assignments", x => x.id);
                    table.ForeignKey(
                        name: "fk_assignments_classes_class_id",
                        column: x => x.class_id,
                        principalTable: "classes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_assignments_users_created_by",
                        column: x => x.created_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "class_members",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    class_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    role = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "PENDING"),
                    joined_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    removed_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_class_members", x => x.id);
                    table.ForeignKey(
                        name: "fk_class_members_classes_class_id",
                        column: x => x.class_id,
                        principalTable: "classes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_class_members_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "class_topic_stats",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    class_id = table.Column<Guid>(type: "uuid", nullable: false),
                    topic_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    avg_mastery = table.Column<decimal>(type: "numeric(5,4)", precision: 5, scale: 4, nullable: false, defaultValue: 0m),
                    median_mastery = table.Column<decimal>(type: "numeric(5,4)", precision: 5, scale: 4, nullable: false, defaultValue: 0m),
                    weak_student_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    computed_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_class_topic_stats", x => x.id);
                    table.ForeignKey(
                        name: "fk_class_topic_stats_classes_class_id",
                        column: x => x.class_id,
                        principalTable: "classes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_class_topic_stats_topics_topic_id",
                        column: x => x.topic_id,
                        principalTable: "topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "materials",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    class_id = table.Column<Guid>(type: "uuid", nullable: false),
                    uploaded_by = table.Column<Guid>(type: "uuid", nullable: false),
                    title = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    description = table.Column<string>(type: "text", nullable: true),
                    material_type = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    storage_key = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    external_url = table.Column<string>(type: "character varying(1024)", maxLength: 1024, nullable: true),
                    mime_type = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    file_size_bytes = table.Column<long>(type: "bigint", nullable: true),
                    scan_status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "CLEAN"),
                    is_published = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_materials", x => x.id);
                    table.ForeignKey(
                        name: "fk_materials_classes_class_id",
                        column: x => x.class_id,
                        principalTable: "classes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_materials_users_uploaded_by",
                        column: x => x.uploaded_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "quizzes",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    class_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    title = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    description = table.Column<string>(type: "text", nullable: true),
                    selection_mode = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "MANUAL"),
                    matrix = table.Column<string>(type: "jsonb", nullable: true),
                    max_score = table.Column<decimal>(type: "numeric(7,2)", precision: 7, scale: 2, nullable: false, defaultValue: 10m),
                    duration_minutes = table.Column<int>(type: "integer", nullable: false),
                    max_attempts = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    open_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    close_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    strict_close = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    shuffle_questions = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    shuffle_options = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    show_result_policy = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "IMMEDIATE"),
                    show_correct_answers = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    max_violations = table.Column<int>(type: "integer", nullable: false, defaultValue: 5),
                    auto_submit_on_limit = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "DRAFT"),
                    row_version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_quizzes", x => x.id);
                    table.ForeignKey(
                        name: "fk_quizzes_classes_class_id",
                        column: x => x.class_id,
                        principalTable: "classes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_quizzes_users_created_by",
                        column: x => x.created_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "student_topic_mastery",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    class_id = table.Column<Guid>(type: "uuid", nullable: false),
                    topic_id = table.Column<Guid>(type: "uuid", nullable: false),
                    mastery_score = table.Column<decimal>(type: "numeric(5,4)", precision: 5, scale: 4, nullable: false, defaultValue: 0m),
                    confidence_level = table.Column<decimal>(type: "numeric(5,4)", precision: 5, scale: 4, nullable: false, defaultValue: 0m),
                    total_attempts = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    correct_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    last_assessed_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_student_topic_mastery", x => x.id);
                    table.ForeignKey(
                        name: "fk_student_topic_mastery_classes_class_id",
                        column: x => x.class_id,
                        principalTable: "classes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_student_topic_mastery_topics_topic_id",
                        column: x => x.topic_id,
                        principalTable: "topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_student_topic_mastery_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "question_options",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    label = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    content = table.Column<string>(type: "text", nullable: false),
                    is_correct = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    position = table.Column<int>(type: "integer", nullable: false, defaultValue: 0)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_question_options", x => x.id);
                    table.ForeignKey(
                        name: "fk_question_options_questions_question_id",
                        column: x => x.question_id,
                        principalTable: "questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "question_topics",
                columns: table => new
                {
                    question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    topic_id = table.Column<Guid>(type: "uuid", nullable: false),
                    weight = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false, defaultValue: 1.00m)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_question_topics", x => new { x.question_id, x.topic_id });
                    table.ForeignKey(
                        name: "fk_question_topics_questions_question_id",
                        column: x => x.question_id,
                        principalTable: "questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_question_topics_topics_topic_id",
                        column: x => x.topic_id,
                        principalTable: "topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "assignment_topics",
                columns: table => new
                {
                    assignment_id = table.Column<Guid>(type: "uuid", nullable: false),
                    topic_id = table.Column<Guid>(type: "uuid", nullable: false),
                    weight = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false, defaultValue: 1.00m)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_assignment_topics", x => new { x.assignment_id, x.topic_id });
                    table.ForeignKey(
                        name: "fk_assignment_topics_assignments_assignment_id",
                        column: x => x.assignment_id,
                        principalTable: "assignments",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_assignment_topics_topics_topic_id",
                        column: x => x.topic_id,
                        principalTable: "topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "submissions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    assignment_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    text_content = table.Column<string>(type: "text", nullable: true),
                    attachment_key = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    attachment_mime = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    file_size_bytes = table.Column<long>(type: "bigint", nullable: true),
                    scan_status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "CLEAN"),
                    is_late = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "SUBMITTED"),
                    score = table.Column<decimal>(type: "numeric(6,2)", precision: 6, scale: 2, nullable: true),
                    feedback = table.Column<string>(type: "text", nullable: true),
                    submitted_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    graded_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    graded_by = table.Column<Guid>(type: "uuid", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_submissions", x => x.id);
                    table.ForeignKey(
                        name: "fk_submissions_assignments_assignment_id",
                        column: x => x.assignment_id,
                        principalTable: "assignments",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_submissions_users_graded_by",
                        column: x => x.graded_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_submissions_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "material_topics",
                columns: table => new
                {
                    material_id = table.Column<Guid>(type: "uuid", nullable: false),
                    topic_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_material_topics", x => new { x.material_id, x.topic_id });
                    table.ForeignKey(
                        name: "fk_material_topics_materials_material_id",
                        column: x => x.material_id,
                        principalTable: "materials",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_material_topics_topics_topic_id",
                        column: x => x.topic_id,
                        principalTable: "topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "quiz_attempts",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    quiz_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    attempt_number = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    attempt_mode = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "GRADED"),
                    seed = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false, defaultValue: ""),
                    status = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "IN_PROGRESS"),
                    submit_reason = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true),
                    started_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    deadline_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false),
                    submitted_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    final_score = table.Column<decimal>(type: "numeric(7,2)", precision: 7, scale: 2, nullable: true),
                    max_score = table.Column<decimal>(type: "numeric(7,2)", precision: 7, scale: 2, nullable: false, defaultValue: 0m),
                    violation_score = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    flagged = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    decision = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "VALID"),
                    needs_manual_grading = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_quiz_attempts", x => x.id);
                    table.ForeignKey(
                        name: "fk_quiz_attempts_quizzes_quiz_id",
                        column: x => x.quiz_id,
                        principalTable: "quizzes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_quiz_attempts_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "quiz_questions",
                columns: table => new
                {
                    quiz_id = table.Column<Guid>(type: "uuid", nullable: false),
                    question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    position = table.Column<int>(type: "integer", nullable: false),
                    max_points = table.Column<decimal>(type: "numeric(6,2)", precision: 6, scale: 2, nullable: false, defaultValue: 1.00m)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_quiz_questions", x => new { x.quiz_id, x.question_id });
                    table.ForeignKey(
                        name: "fk_quiz_questions_questions_question_id",
                        column: x => x.question_id,
                        principalTable: "questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_quiz_questions_quizzes_quiz_id",
                        column: x => x.quiz_id,
                        principalTable: "quizzes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "ai_analysis_jobs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    class_id = table.Column<Guid>(type: "uuid", nullable: false),
                    attempt_id = table.Column<Guid>(type: "uuid", nullable: true),
                    submission_id = table.Column<Guid>(type: "uuid", nullable: true),
                    job_type = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false, defaultValue: "PATH_RECOMMENDATION"),
                    status = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "PENDING"),
                    retry_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    payload = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'{}'::jsonb"),
                    input_anonymized = table.Column<string>(type: "jsonb", nullable: true),
                    fingerprint = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    result_summary = table.Column<string>(type: "jsonb", nullable: true),
                    error_message = table.Column<string>(type: "text", nullable: true),
                    locked_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    completed_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_ai_analysis_jobs", x => x.id);
                    table.ForeignKey(
                        name: "fk_ai_analysis_jobs_classes_class_id",
                        column: x => x.class_id,
                        principalTable: "classes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_ai_analysis_jobs_quiz_attempts_attempt_id",
                        column: x => x.attempt_id,
                        principalTable: "quiz_attempts",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_ai_analysis_jobs_submissions_submission_id",
                        column: x => x.submission_id,
                        principalTable: "submissions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_ai_analysis_jobs_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "attempt_question_snapshots",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    attempt_id = table.Column<Guid>(type: "uuid", nullable: false),
                    source_question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    position = table.Column<int>(type: "integer", nullable: false),
                    type = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    content_snapshot = table.Column<string>(type: "text", nullable: false),
                    options_snapshot = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb"),
                    max_points = table.Column<decimal>(type: "numeric(6,2)", precision: 6, scale: 2, nullable: false),
                    correct_option_ids = table.Column<Guid[]>(type: "uuid[]", nullable: true),
                    accepted_answers = table.Column<string>(type: "jsonb", nullable: true),
                    grading_rubric = table.Column<string>(type: "jsonb", nullable: true),
                    explanation = table.Column<string>(type: "text", nullable: true),
                    topic_weights_snapshot = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_attempt_question_snapshots", x => x.id);
                    table.ForeignKey(
                        name: "fk_attempt_question_snapshots_questions_source_question_id",
                        column: x => x.source_question_id,
                        principalTable: "questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_attempt_question_snapshots_quiz_attempts_attempt_id",
                        column: x => x.attempt_id,
                        principalTable: "quiz_attempts",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "exam_violation_logs",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityAlwaysColumn),
                    attempt_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    event_uid = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    violation_type = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    weight = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    severity = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "LOW"),
                    occurred_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    details = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'{}'::jsonb"),
                    dismissed = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    review_status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "ACTIVE"),
                    reviewed_by = table.Column<Guid>(type: "uuid", nullable: true),
                    reviewed_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_exam_violation_logs", x => x.id);
                    table.ForeignKey(
                        name: "fk_exam_violation_logs_quiz_attempts_attempt_id",
                        column: x => x.attempt_id,
                        principalTable: "quiz_attempts",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_exam_violation_logs_users_reviewed_by",
                        column: x => x.reviewed_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_exam_violation_logs_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "learning_paths",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    class_id = table.Column<Guid>(type: "uuid", nullable: false),
                    generated_by_job_id = table.Column<Guid>(type: "uuid", nullable: true),
                    title = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    goal_summary = table.Column<string>(type: "text", nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "DRAFT"),
                    source = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "AI"),
                    mastery_snapshot = table.Column<string>(type: "jsonb", nullable: true),
                    fingerprint = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    published_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    row_version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_learning_paths", x => x.id);
                    table.ForeignKey(
                        name: "fk_learning_paths_ai_analysis_jobs_generated_by_job_id",
                        column: x => x.generated_by_job_id,
                        principalTable: "ai_analysis_jobs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_learning_paths_classes_class_id",
                        column: x => x.class_id,
                        principalTable: "classes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_learning_paths_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "attempt_answers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    attempt_id = table.Column<Guid>(type: "uuid", nullable: false),
                    snapshot_id = table.Column<Guid>(type: "uuid", nullable: false),
                    selected_option_ids = table.Column<Guid[]>(type: "uuid[]", nullable: true),
                    text_answer = table.Column<string>(type: "text", nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "PENDING"),
                    client_seq = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    awarded_points = table.Column<decimal>(type: "numeric(6,2)", precision: 6, scale: 2, nullable: true),
                    is_correct = table.Column<bool>(type: "boolean", nullable: true),
                    grader_feedback = table.Column<string>(type: "text", nullable: true),
                    graded_by = table.Column<Guid>(type: "uuid", nullable: true),
                    graded_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_attempt_answers", x => x.id);
                    table.ForeignKey(
                        name: "fk_attempt_answers_attempt_question_snapshots_snapshot_id",
                        column: x => x.snapshot_id,
                        principalTable: "attempt_question_snapshots",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_attempt_answers_quiz_attempts_attempt_id",
                        column: x => x.attempt_id,
                        principalTable: "quiz_attempts",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_attempt_answers_users_graded_by",
                        column: x => x.graded_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateTable(
                name: "learning_path_items",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    learning_path_id = table.Column<Guid>(type: "uuid", nullable: false),
                    topic_id = table.Column<Guid>(type: "uuid", nullable: false),
                    target_material_id = table.Column<Guid>(type: "uuid", nullable: true),
                    target_quiz_id = table.Column<Guid>(type: "uuid", nullable: true),
                    item_type = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "REVIEW_MATERIAL"),
                    priority_order = table.Column<int>(type: "integer", nullable: false),
                    reason = table.Column<string>(type: "text", nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "TODO"),
                    completed_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "now()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_learning_path_items", x => x.id);
                    table.ForeignKey(
                        name: "fk_learning_path_items_learning_paths_learning_path_id",
                        column: x => x.learning_path_id,
                        principalTable: "learning_paths",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_learning_path_items_materials_target_material_id",
                        column: x => x.target_material_id,
                        principalTable: "materials",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_learning_path_items_quizzes_target_quiz_id",
                        column: x => x.target_quiz_id,
                        principalTable: "quizzes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_learning_path_items_topics_topic_id",
                        column: x => x.topic_id,
                        principalTable: "topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.InsertData(
                table: "subjects",
                columns: new[] { "id", "code", "created_at", "description", "is_active", "name", "updated_at" },
                values: new object[,]
                {
                    { new Guid("11111111-1111-1111-1111-111111111101"), "MATH", new DateTimeOffset(new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Môn Toán học (MVP)", true, "Toán học", new DateTimeOffset(new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)) },
                    { new Guid("11111111-1111-1111-1111-111111111102"), "CS", new DateTimeOffset(new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Môn Tin học / Khoa học máy tính (MVP)", true, "Tin học", new DateTimeOffset(new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)) }
                });

            migrationBuilder.CreateIndex(
                name: "ix_ai_analysis_jobs_attempt_id",
                table: "ai_analysis_jobs",
                column: "attempt_id");

            migrationBuilder.CreateIndex(
                name: "ix_ai_analysis_jobs_class_id",
                table: "ai_analysis_jobs",
                column: "class_id");

            migrationBuilder.CreateIndex(
                name: "ix_ai_analysis_jobs_student_id",
                table: "ai_analysis_jobs",
                column: "student_id");

            migrationBuilder.CreateIndex(
                name: "ix_ai_analysis_jobs_submission_id",
                table: "ai_analysis_jobs",
                column: "submission_id");

            migrationBuilder.CreateIndex(
                name: "ix_assignment_topics_topic_id",
                table: "assignment_topics",
                column: "topic_id");

            migrationBuilder.CreateIndex(
                name: "ix_assignments_class_id_status",
                table: "assignments",
                columns: new[] { "class_id", "status" });

            migrationBuilder.CreateIndex(
                name: "ix_assignments_created_by",
                table: "assignments",
                column: "created_by");

            migrationBuilder.CreateIndex(
                name: "ix_attempt_answers_attempt_id_snapshot_id",
                table: "attempt_answers",
                columns: new[] { "attempt_id", "snapshot_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_attempt_answers_graded_by",
                table: "attempt_answers",
                column: "graded_by");

            migrationBuilder.CreateIndex(
                name: "ix_attempt_answers_snapshot_id",
                table: "attempt_answers",
                column: "snapshot_id");

            migrationBuilder.CreateIndex(
                name: "ix_attempt_question_snapshots_attempt_id_position",
                table: "attempt_question_snapshots",
                columns: new[] { "attempt_id", "position" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_attempt_question_snapshots_source_question_id",
                table: "attempt_question_snapshots",
                column: "source_question_id");

            migrationBuilder.CreateIndex(
                name: "ix_audit_logs_actor_user_id_created_at",
                table: "audit_logs",
                columns: new[] { "actor_user_id", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_audit_logs_target_type_target_id",
                table: "audit_logs",
                columns: new[] { "target_type", "target_id" });

            migrationBuilder.CreateIndex(
                name: "ix_class_members_class_id_user_id",
                table: "class_members",
                columns: new[] { "class_id", "user_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_class_members_user_id_status",
                table: "class_members",
                columns: new[] { "user_id", "status" });

            migrationBuilder.CreateIndex(
                name: "ix_class_topic_stats_class_id_topic_id",
                table: "class_topic_stats",
                columns: new[] { "class_id", "topic_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_class_topic_stats_topic_id",
                table: "class_topic_stats",
                column: "topic_id");

            migrationBuilder.CreateIndex(
                name: "ix_classes_join_code",
                table: "classes",
                column: "join_code",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_classes_owner_teacher_id",
                table: "classes",
                column: "owner_teacher_id");

            migrationBuilder.CreateIndex(
                name: "ix_classes_subject_id",
                table: "classes",
                column: "subject_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_violation_logs_attempt_id_event_uid",
                table: "exam_violation_logs",
                columns: new[] { "attempt_id", "event_uid" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_exam_violation_logs_reviewed_by",
                table: "exam_violation_logs",
                column: "reviewed_by");

            migrationBuilder.CreateIndex(
                name: "ix_exam_violation_logs_student_id",
                table: "exam_violation_logs",
                column: "student_id");

            migrationBuilder.CreateIndex(
                name: "ix_learning_path_items_learning_path_id_priority_order",
                table: "learning_path_items",
                columns: new[] { "learning_path_id", "priority_order" });

            migrationBuilder.CreateIndex(
                name: "ix_learning_path_items_target_material_id",
                table: "learning_path_items",
                column: "target_material_id");

            migrationBuilder.CreateIndex(
                name: "ix_learning_path_items_target_quiz_id",
                table: "learning_path_items",
                column: "target_quiz_id");

            migrationBuilder.CreateIndex(
                name: "ix_learning_path_items_topic_id",
                table: "learning_path_items",
                column: "topic_id");

            migrationBuilder.CreateIndex(
                name: "ix_learning_paths_class_id",
                table: "learning_paths",
                column: "class_id");

            migrationBuilder.CreateIndex(
                name: "ix_learning_paths_generated_by_job_id",
                table: "learning_paths",
                column: "generated_by_job_id");

            migrationBuilder.CreateIndex(
                name: "ix_learning_paths_student_id",
                table: "learning_paths",
                column: "student_id");

            migrationBuilder.CreateIndex(
                name: "ix_material_topics_topic_id",
                table: "material_topics",
                column: "topic_id");

            migrationBuilder.CreateIndex(
                name: "ix_materials_class_id_created_at",
                table: "materials",
                columns: new[] { "class_id", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_materials_uploaded_by",
                table: "materials",
                column: "uploaded_by");

            migrationBuilder.CreateIndex(
                name: "ix_notifications_user_id_is_read_created_at",
                table: "notifications",
                columns: new[] { "user_id", "is_read", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_question_options_question_id_position",
                table: "question_options",
                columns: new[] { "question_id", "position" });

            migrationBuilder.CreateIndex(
                name: "ix_question_topics_topic_id",
                table: "question_topics",
                column: "topic_id");

            migrationBuilder.CreateIndex(
                name: "ix_questions_created_by",
                table: "questions",
                column: "created_by");

            migrationBuilder.CreateIndex(
                name: "ix_questions_subject_id_status",
                table: "questions",
                columns: new[] { "subject_id", "status" });

            migrationBuilder.CreateIndex(
                name: "ix_quiz_attempts_quiz_id_student_id_attempt_number",
                table: "quiz_attempts",
                columns: new[] { "quiz_id", "student_id", "attempt_number" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_quiz_attempts_student_id",
                table: "quiz_attempts",
                column: "student_id");

            migrationBuilder.CreateIndex(
                name: "ix_quiz_questions_question_id",
                table: "quiz_questions",
                column: "question_id");

            migrationBuilder.CreateIndex(
                name: "ix_quiz_questions_quiz_id_position",
                table: "quiz_questions",
                columns: new[] { "quiz_id", "position" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_quizzes_class_id_status",
                table: "quizzes",
                columns: new[] { "class_id", "status" });

            migrationBuilder.CreateIndex(
                name: "ix_quizzes_created_by",
                table: "quizzes",
                column: "created_by");

            migrationBuilder.CreateIndex(
                name: "ix_refresh_tokens_token_hash",
                table: "refresh_tokens",
                column: "token_hash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_refresh_tokens_user_id_family_id",
                table: "refresh_tokens",
                columns: new[] { "user_id", "family_id" });

            migrationBuilder.CreateIndex(
                name: "ix_student_topic_mastery_class_id",
                table: "student_topic_mastery",
                column: "class_id");

            migrationBuilder.CreateIndex(
                name: "ix_student_topic_mastery_student_id_class_id_topic_id",
                table: "student_topic_mastery",
                columns: new[] { "student_id", "class_id", "topic_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_student_topic_mastery_topic_id",
                table: "student_topic_mastery",
                column: "topic_id");

            migrationBuilder.CreateIndex(
                name: "ix_subjects_code",
                table: "subjects",
                column: "code",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_submissions_assignment_id_student_id_version",
                table: "submissions",
                columns: new[] { "assignment_id", "student_id", "version" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_submissions_graded_by",
                table: "submissions",
                column: "graded_by");

            migrationBuilder.CreateIndex(
                name: "ix_submissions_student_id",
                table: "submissions",
                column: "student_id");

            migrationBuilder.CreateIndex(
                name: "ix_topic_prerequisites_prerequisite_topic_id",
                table: "topic_prerequisites",
                column: "prerequisite_topic_id");

            migrationBuilder.CreateIndex(
                name: "ix_topics_parent_id",
                table: "topics",
                column: "parent_id");

            migrationBuilder.CreateIndex(
                name: "ix_topics_subject_id_slug",
                table: "topics",
                columns: new[] { "subject_id", "slug" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_users_email",
                table: "users",
                column: "email",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_users_google_sub",
                table: "users",
                column: "google_sub",
                unique: true);

            migrationBuilder.Sql("""
                -- 1. CHECK constraints
                ALTER TABLE users
                    ADD CONSTRAINT chk_users_email_google_domain CHECK (email ~* '^[^@\s]+@(gmail\.com|googlemail\.com)$'),
                    ADD CONSTRAINT chk_users_sys_role CHECK (sys_role IN ('USER', 'ADMIN')),
                    ADD CONSTRAINT chk_users_status CHECK (status IN ('ACTIVE', 'LOCKED'));

                ALTER TABLE classes
                    ADD CONSTRAINT chk_classes_status CHECK (status IN ('ACTIVE', 'ARCHIVED')),
                    ADD CONSTRAINT chk_classes_row_version CHECK (row_version >= 1);

                ALTER TABLE class_members
                    ADD CONSTRAINT chk_class_members_role CHECK (role IN ('TEACHER', 'STUDENT')),
                    ADD CONSTRAINT chk_class_members_status CHECK (status IN ('PENDING', 'ACTIVE', 'REMOVED')),
                    ADD CONSTRAINT chk_class_members_teacher_always_active CHECK (role <> 'TEACHER' OR status = 'ACTIVE');

                ALTER TABLE materials
                    ADD CONSTRAINT chk_materials_type CHECK (material_type IN ('PDF', 'VIDEO', 'LINK', 'MARKDOWN', 'FILE')),
                    ADD CONSTRAINT chk_materials_scan_status CHECK (scan_status IN ('PENDING', 'CLEAN', 'REJECTED'));

                ALTER TABLE assignments
                    ADD CONSTRAINT chk_assignments_status CHECK (status IN ('DRAFT', 'PUBLISHED', 'CLOSED')),
                    ADD CONSTRAINT chk_assignments_max_score CHECK (max_score > 0),
                    ADD CONSTRAINT chk_assignments_window CHECK (open_at IS NULL OR close_at IS NULL OR close_at > open_at),
                    ADD CONSTRAINT chk_assignments_row_version CHECK (row_version >= 1);

                ALTER TABLE assignment_topics
                    ADD CONSTRAINT chk_assignment_topics_weight CHECK (weight > 0 AND weight <= 1);

                ALTER TABLE submissions
                    ADD CONSTRAINT chk_submissions_status CHECK (status IN ('DRAFT', 'SUBMITTED', 'LATE', 'GRADED')),
                    ADD CONSTRAINT chk_submissions_scan_status CHECK (scan_status IN ('PENDING', 'CLEAN', 'REJECTED')),
                    ADD CONSTRAINT chk_submissions_score CHECK (score IS NULL OR score >= 0);

                ALTER TABLE topics
                    ADD CONSTRAINT chk_topics_depth CHECK (depth BETWEEN 1 AND 4);

                ALTER TABLE topic_prerequisites
                    ADD CONSTRAINT chk_topic_prereq_not_self CHECK (topic_id <> prerequisite_topic_id);

                ALTER TABLE questions
                    ADD CONSTRAINT chk_questions_type CHECK (type IN ('SINGLE', 'MULTI', 'SHORT')),
                    ADD CONSTRAINT chk_questions_difficulty CHECK (difficulty BETWEEN 1 AND 5),
                    ADD CONSTRAINT chk_questions_version CHECK (version >= 1),
                    ADD CONSTRAINT chk_questions_status CHECK (status IN ('ACTIVE', 'ARCHIVED')),
                    ADD CONSTRAINT chk_questions_row_version CHECK (row_version >= 1);

                ALTER TABLE question_topics
                    ADD CONSTRAINT chk_question_topics_weight CHECK (weight > 0 AND weight <= 1);

                ALTER TABLE quizzes
                    ADD CONSTRAINT chk_quizzes_selection_mode CHECK (selection_mode IN ('MANUAL', 'MATRIX')),
                    ADD CONSTRAINT chk_quizzes_max_score CHECK (max_score > 0),
                    ADD CONSTRAINT chk_quizzes_duration CHECK (duration_minutes > 0),
                    ADD CONSTRAINT chk_quizzes_max_attempts CHECK (max_attempts >= 1),
                    ADD CONSTRAINT chk_quizzes_window CHECK (open_at IS NULL OR close_at IS NULL OR close_at > open_at),
                    ADD CONSTRAINT chk_quizzes_result_policy CHECK (show_result_policy IN ('IMMEDIATE', 'AFTER_CLOSE', 'NEVER')),
                    ADD CONSTRAINT chk_quizzes_status CHECK (status IN ('DRAFT', 'PUBLISHED', 'CLOSED')),
                    ADD CONSTRAINT chk_quizzes_row_version CHECK (row_version >= 1);

                ALTER TABLE quiz_questions
                    ADD CONSTRAINT chk_quiz_questions_max_points CHECK (max_points > 0);

                ALTER TABLE quiz_attempts
                    ADD CONSTRAINT chk_quiz_attempts_number CHECK (attempt_number >= 1),
                    ADD CONSTRAINT chk_quiz_attempts_mode CHECK (attempt_mode IN ('GRADED', 'PRACTICE')),
                    ADD CONSTRAINT chk_quiz_attempts_status CHECK (status IN ('IN_PROGRESS', 'SUBMITTED')),
                    ADD CONSTRAINT chk_quiz_attempts_submit_reason CHECK (submit_reason IS NULL OR submit_reason IN ('MANUAL', 'TIMEOUT', 'VIOLATION_LIMIT')),
                    ADD CONSTRAINT chk_quiz_attempts_decision CHECK (decision IN ('VALID', 'VOID')),
                    ADD CONSTRAINT chk_quiz_attempts_score CHECK (final_score IS NULL OR final_score >= 0),
                    ADD CONSTRAINT chk_quiz_attempts_deadline CHECK (deadline_at > started_at);

                ALTER TABLE attempt_answers
                    ADD CONSTRAINT chk_attempt_answers_status CHECK (status IN ('PENDING', 'GRADED', 'NEEDS_MANUAL'));

                ALTER TABLE exam_violation_logs
                    ADD CONSTRAINT chk_exam_violation_severity CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH')),
                    ADD CONSTRAINT chk_exam_violation_review_status CHECK (review_status IN ('ACTIVE', 'DISMISSED', 'CONFIRMED'));

                ALTER TABLE student_topic_mastery
                    ADD CONSTRAINT chk_mastery_score_range CHECK (mastery_score >= 0 AND mastery_score <= 1),
                    ADD CONSTRAINT chk_mastery_confidence_range CHECK (confidence_level >= 0 AND confidence_level <= 1);

                ALTER TABLE ai_analysis_jobs
                    ADD CONSTRAINT chk_ai_jobs_status CHECK (status IN (
                        'WAITING_MANUAL_GRADING', 'PENDING', 'RUNNING', 'DONE', 'FALLBACK', 'FAILED', 'CANCELLED'
                    ));

                ALTER TABLE learning_paths
                    ADD CONSTRAINT chk_learning_paths_status CHECK (status IN ('DRAFT', 'PUBLISHED', 'SUPERSEDED', 'REJECTED')),
                    ADD CONSTRAINT chk_learning_paths_source CHECK (source IN ('AI', 'RULE_BASED', 'TEACHER_EDITED')),
                    ADD CONSTRAINT chk_learning_paths_row_version CHECK (row_version >= 1);

                ALTER TABLE learning_path_items
                    ADD CONSTRAINT chk_learning_path_items_type CHECK (item_type IN ('REVIEW_MATERIAL', 'PRACTICE_QUIZ', 'REMEDIAL_ASSIGNMENT')),
                    ADD CONSTRAINT chk_learning_path_items_status CHECK (status IN ('TODO', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED'));

                -- 2. Partial UNIQUE indexes & Hot operational indexes
                CREATE UNIQUE INDEX uq_class_single_teacher
                    ON class_members (class_id)
                    WHERE role = 'TEACHER';

                CREATE UNIQUE INDEX uq_attempt_in_progress
                    ON quiz_attempts (quiz_id, student_id)
                    WHERE status = 'IN_PROGRESS' AND attempt_mode = 'GRADED';

                CREATE UNIQUE INDEX uq_learning_path_published
                    ON learning_paths (student_id, class_id)
                    WHERE status = 'PUBLISHED';

                CREATE UNIQUE INDEX uq_topic_sibling_name
                    ON topics (subject_id, parent_id, name) NULLS NOT DISTINCT;

                CREATE INDEX ix_ai_jobs_sweeper
                    ON ai_analysis_jobs (status, updated_at)
                    WHERE status IN ('PENDING', 'RUNNING');

                CREATE INDEX ix_vlog_attempt_time
                    ON exam_violation_logs (attempt_id, occurred_at);

                CREATE INDEX ix_vlog_active
                    ON exam_violation_logs (attempt_id, occurred_at)
                    WHERE dismissed = false;

                CREATE INDEX ix_attempt_sweeper_deadline
                    ON quiz_attempts (deadline_at)
                    WHERE status = 'IN_PROGRESS';

                CREATE INDEX ix_attempt_flagged
                    ON quiz_attempts (quiz_id, student_id)
                    WHERE flagged = true;

                -- 3. Storage tuning
                ALTER TABLE quiz_attempts SET (fillfactor = 90);

                -- 4. Security view isolating answer keys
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

                -- 5. DAG cycle & same-subject prevention trigger
                CREATE OR REPLACE FUNCTION fn_prevent_topic_prereq_cycle()
                RETURNS TRIGGER AS $$
                DECLARE
                    v_subject_id uuid;
                    v_prereq_subject_id uuid;
                BEGIN
                    IF NEW.topic_id = NEW.prerequisite_topic_id THEN
                        RAISE EXCEPTION 'DAG cycle rejected: topic (%) cannot depend on itself.', NEW.topic_id
                            USING ERRCODE = 'check_violation';
                    END IF;

                    SELECT subject_id INTO v_subject_id FROM topics WHERE id = NEW.topic_id;
                    SELECT subject_id INTO v_prereq_subject_id FROM topics WHERE id = NEW.prerequisite_topic_id;

                    IF v_subject_id IS NULL OR v_prereq_subject_id IS NULL OR v_subject_id <> v_prereq_subject_id THEN
                        RAISE EXCEPTION 'Prerequisite topics must exist and belong to the same subject (% vs %).',
                            v_subject_id, v_prereq_subject_id
                            USING ERRCODE = 'check_violation';
                    END IF;

                    PERFORM pg_advisory_xact_lock(hashtext('dag:' || v_subject_id::text));

                    IF EXISTS (
                        WITH RECURSIVE ancestors(id) AS (
                            SELECT NEW.prerequisite_topic_id
                            UNION
                            SELECT tp.prerequisite_topic_id
                            FROM topic_prerequisites tp
                            INNER JOIN ancestors a ON tp.topic_id = a.id
                        )
                        SELECT 1 FROM ancestors WHERE id = NEW.topic_id
                    ) THEN
                        RAISE EXCEPTION 'DAG cycle detected in topic_prerequisites (% -> %).',
                            NEW.topic_id, NEW.prerequisite_topic_id
                            USING ERRCODE = 'check_violation';
                    END IF;

                    RETURN NEW;
                END;
                $$ LANGUAGE plpgsql;

                CREATE TRIGGER trg_prevent_topic_prereq_cycle
                    BEFORE INSERT OR UPDATE ON topic_prerequisites
                    FOR EACH ROW
                    EXECUTE FUNCTION fn_prevent_topic_prereq_cycle();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS trg_prevent_topic_prereq_cycle ON topic_prerequisites;
                DROP FUNCTION IF EXISTS fn_prevent_topic_prereq_cycle();
                DROP VIEW IF EXISTS v_attempt_questions_public;
                """);
            migrationBuilder.DropTable(
                name: "assignment_topics");

            migrationBuilder.DropTable(
                name: "attempt_answers");

            migrationBuilder.DropTable(
                name: "audit_logs");

            migrationBuilder.DropTable(
                name: "class_members");

            migrationBuilder.DropTable(
                name: "class_topic_stats");

            migrationBuilder.DropTable(
                name: "exam_violation_logs");

            migrationBuilder.DropTable(
                name: "learning_path_items");

            migrationBuilder.DropTable(
                name: "material_topics");

            migrationBuilder.DropTable(
                name: "notifications");

            migrationBuilder.DropTable(
                name: "question_options");

            migrationBuilder.DropTable(
                name: "question_topics");

            migrationBuilder.DropTable(
                name: "quiz_questions");

            migrationBuilder.DropTable(
                name: "refresh_tokens");

            migrationBuilder.DropTable(
                name: "student_topic_mastery");

            migrationBuilder.DropTable(
                name: "topic_prerequisites");

            migrationBuilder.DropTable(
                name: "attempt_question_snapshots");

            migrationBuilder.DropTable(
                name: "learning_paths");

            migrationBuilder.DropTable(
                name: "materials");

            migrationBuilder.DropTable(
                name: "topics");

            migrationBuilder.DropTable(
                name: "questions");

            migrationBuilder.DropTable(
                name: "ai_analysis_jobs");

            migrationBuilder.DropTable(
                name: "quiz_attempts");

            migrationBuilder.DropTable(
                name: "submissions");

            migrationBuilder.DropTable(
                name: "quizzes");

            migrationBuilder.DropTable(
                name: "assignments");

            migrationBuilder.DropTable(
                name: "classes");

            migrationBuilder.DropTable(
                name: "subjects");

            migrationBuilder.DropTable(
                name: "users");
        }
    }
}
