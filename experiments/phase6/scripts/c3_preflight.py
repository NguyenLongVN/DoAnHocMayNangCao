from __future__ import annotations

import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

REPO_ROOT = Path(__file__).resolve().parents[3]
OUT_PATH = REPO_ROOT / "experiments" / "phase6" / "outputs" / "c3" / "c3_1_preflight.json"


def _run(cmd: list[str], cwd: Path | None = None) -> str:
    return subprocess.check_output(cmd, cwd=cwd, text=True).strip()


def _psql_json(db_name: str, sql: str) -> Any:
    wrapped = f"SELECT COALESCE(json_agg(t), '[]'::json) FROM ({sql.strip().rstrip(';')}) t;"
    out = _run(
        [
            "docker",
            "exec",
            "aiclassroom-postgres",
            "psql",
            "-U",
            "aiclassroom",
            "-d",
            db_name,
            "-t",
            "-A",
            "-c",
            wrapped,
        ]
    )
    return json.loads(out or "[]")


def main() -> None:
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    result: dict[str, Any] = {
        "checkpoint": "C3.1",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "git": {},
        "docker": {},
        "isolation": {},
        "test_db_audit": {},
        "old_db_verification": {},
        "bkt_baseline": {},
        "gemini": {"live_status": "BLOCKED / NOT RUN"},
    }

    # 5.1 Git check (read-only)
    result["git"] = {
        "branch": _run(["git", "branch", "--show-current"], cwd=REPO_ROOT),
        "head_commit": _run(["git", "log", "-1", "--oneline"], cwd=REPO_ROOT),
        "diff_stat": _run(["git", "diff", "--stat"], cwd=REPO_ROOT),
        "status_short": _run(["git", "status", "--short"], cwd=REPO_ROOT).splitlines(),
    }

    # 5.2 Docker & Celery & Health
    ps_raw = _run(
        [
            "docker",
            "compose",
            "-f",
            "docker-compose.yml",
            "-f",
            "experiments/phase6/docker-compose.phase6.override.yml",
            "ps",
            "--format",
            "json",
        ],
        cwd=REPO_ROOT,
    )
    containers = [json.loads(line) for line in ps_raw.splitlines() if line.strip()]
    result["docker"]["containers"] = [
        {"name": c.get("Name"), "service": c.get("Service"), "state": c.get("State"), "health": c.get("Health")}
        for c in containers
    ]

    with httpx.Client() as client:
        api_h = client.get("http://localhost:5000/health", timeout=10.0)
        ai_h = client.get("http://localhost:8000/health", timeout=10.0)
        result["docker"]["api_health"] = {"status_code": api_h.status_code, "body": api_h.json()}
        result["docker"]["ai_health"] = {"status_code": ai_h.status_code, "body": ai_h.json()}

    celery_ping = _run(["docker", "exec", "aiclassroom-ai-worker", "celery", "-A", "app.worker.celery_app", "inspect", "ping", "--timeout", "5"])
    celery_reg = _run(["docker", "exec", "aiclassroom-ai-worker", "celery", "-A", "app.worker.celery_app", "inspect", "registered", "--timeout", "5"])
    result["docker"]["celery_ping_ok"] = "pong" in celery_ping
    result["docker"]["celery_has_analyze_task"] = "ai.analyze_attempt" in celery_reg

    # 5.3 Runtime Isolation
    pg_sessions = _psql_json(
        "postgres",
        "SELECT datname, state, count(*) AS cnt FROM pg_stat_activity WHERE datname IN ('aiclassroom', 'aiclassroom_phase6_test') GROUP BY datname, state ORDER BY datname, state",
    )
    hangfire_info = _psql_json(
        "aiclassroom_phase6_test",
        "SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema='hangfire') AS hf_tables, (SELECT count(*) FROM hangfire.server) AS hf_servers, (SELECT count(DISTINCT split_part(key, ':', 2)) FROM hangfire.hash WHERE key LIKE 'recurring-job:%') AS hf_recurring_jobs",
    )
    ai_runtime = _run(
        [
            "docker",
            "exec",
            "aiclassroom-ai-service",
            "python",
            "-c",
            (
                "import json, redis; from urllib.parse import urlparse; from sqlalchemy import create_engine, text; from app.config import settings; "
                "e=create_engine(settings.database_url); "
                "cur_db=e.connect().execute(text('SELECT current_database()')).scalar(); "
                "p=urlparse(settings.redis_url); "
                "dbs={f'db_{i}': redis.Redis(host=p.hostname, port=p.port, password=p.password, db=i).dbsize() for i in range(6)}; "
                "print(json.dumps({'ai_current_db': cur_db, 'redis_db_keys': dbs, 'bkt': {'p_l0': settings.bkt_p_l0, 'p_t': settings.bkt_p_t, 'p_g': settings.bkt_p_g, 'p_s': settings.bkt_p_s, 'p_f': settings.bkt_p_f, 'correct_threshold': settings.bkt_correct_threshold}, 'gemini_key_set': bool(settings.gemini_api_key.strip()), 'gemini_model': settings.gemini_model}))"
            ),
        ]
    )
    ai_rt_json = json.loads(ai_runtime)
    worker_db = _run(
        [
            "docker",
            "exec",
            "aiclassroom-ai-worker",
            "python",
            "-c",
            "from sqlalchemy import text; from app.worker import _engine; print(_engine.connect().execute(text('SELECT current_database()')).scalar())",
        ]
    )

    result["isolation"] = {
        "pg_stat_activity_summary": pg_sessions,
        "ai_service_current_db": ai_rt_json["ai_current_db"],
        "ai_worker_current_db": worker_db,
        "hangfire_test_db": hangfire_info[0] if hangfire_info else {},
        "redis_db_keys": ai_rt_json["redis_db_keys"],
    }
    result["bkt_baseline"] = ai_rt_json["bkt"]
    result["gemini"]["key_set"] = ai_rt_json["gemini_key_set"]
    result["gemini"]["model"] = ai_rt_json["gemini_model"]

    # 5.4 Test Data Audit on aiclassroom_phase6_test (SELECT only, anonymized internal IDs)
    result["test_db_audit"] = {
        "counts": _psql_json(
            "aiclassroom_phase6_test",
            """
            SELECT
                (SELECT count(*) FROM users) AS users,
                (SELECT count(*) FROM classes) AS classes,
                (SELECT count(*) FROM class_members) AS class_members,
                (SELECT count(*) FROM subjects) AS subjects,
                (SELECT count(*) FROM topics WHERE is_active = true) AS active_topics,
                (SELECT count(*) FROM topic_prerequisites) AS topic_prerequisites,
                (SELECT count(*) FROM quizzes) AS quizzes,
                (SELECT count(*) FROM questions) AS questions,
                (SELECT count(*) FROM quiz_attempts) AS quiz_attempts,
                (SELECT count(*) FROM submissions) AS submissions,
                (SELECT count(*) FROM ai_analysis_jobs) AS ai_analysis_jobs,
                (SELECT count(*) FROM student_topic_mastery) AS student_topic_mastery,
                (SELECT count(*) FROM learning_paths) AS learning_paths,
                (SELECT count(*) FROM learning_path_items) AS learning_path_items
            """,
        )[0],
        "users": _psql_json(
            "aiclassroom_phase6_test",
            "SELECT id, split_part(email::text, '@', 1) AS user_alias, sys_role, status FROM users ORDER BY created_at",
        ),
        "classes": _psql_json(
            "aiclassroom_phase6_test",
            "SELECT id, subject_id, name, status, (settings->>'ai_auto_approve')::bool AS ai_auto_approve FROM classes ORDER BY created_at",
        ),
        "class_members": _psql_json(
            "aiclassroom_phase6_test",
            "SELECT class_id, user_id, role, status FROM class_members ORDER BY joined_at",
        ),
        "topics": _psql_json(
            "aiclassroom_phase6_test",
            "SELECT id, subject_id, name, slug, sort_order, is_active FROM topics ORDER BY sort_order",
        ),
        "topic_prerequisites": _psql_json(
            "aiclassroom_phase6_test",
            "SELECT prerequisite_topic_id, topic_id FROM topic_prerequisites ORDER BY created_at",
        ),
        "quizzes_and_questions": _psql_json(
            "aiclassroom_phase6_test",
            "SELECT qz.id AS quiz_id, qz.title, qz.status, qz.max_score, (SELECT count(*) FROM quiz_questions qq WHERE qq.quiz_id = qz.id) AS q_count FROM quizzes qz",
        ),
        "attempts": _psql_json(
            "aiclassroom_phase6_test",
            "SELECT id, quiz_id, student_id, attempt_number, attempt_mode, status, decision, final_score, submitted_at FROM quiz_attempts ORDER BY submitted_at",
        ),
        "ai_jobs": _psql_json(
            "aiclassroom_phase6_test",
            "SELECT id, student_id, class_id, attempt_id, submission_id, job_type, status, retry_count, fingerprint, result_summary, created_at, completed_at FROM ai_analysis_jobs ORDER BY created_at",
        ),
        "student_topic_mastery": _psql_json(
            "aiclassroom_phase6_test",
            "SELECT student_id, class_id, topic_id, mastery_score, previous_mastery_score, trend, confidence_level, total_attempts, correct_count, consecutive_strong_count FROM student_topic_mastery ORDER BY student_id, topic_id",
        ),
        "learning_paths": _psql_json(
            "aiclassroom_phase6_test",
            "SELECT id, student_id, class_id, generated_by_job_id, status, source, row_version, mastery_snapshot, (SELECT count(*) FROM learning_path_items lpi WHERE lpi.learning_path_id = lp.id) AS items_count FROM learning_paths lp ORDER BY created_at",
        ),
        "learning_path_items": _psql_json(
            "aiclassroom_phase6_test",
            "SELECT id, learning_path_id, topic_id, item_type, priority_order, status FROM learning_path_items ORDER BY learning_path_id, priority_order",
        ),
    }

    # Verify old DB aiclassroom untouched
    result["old_db_verification"] = {
        "ai_jobs_by_status": _psql_json(
            "aiclassroom",
            "SELECT status, count(*) AS cnt FROM ai_analysis_jobs GROUP BY status ORDER BY status",
        ),
        "learning_paths_count": _psql_json(
            "aiclassroom",
            "SELECT count(*) AS cnt FROM learning_paths",
        )[0]["cnt"],
        "phase6_test_users_leak_count": _psql_json(
            "aiclassroom",
            "SELECT count(*) AS cnt FROM users WHERE email::text LIKE 'phase6_%'",
        )[0]["cnt"],
    }

    OUT_PATH.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
