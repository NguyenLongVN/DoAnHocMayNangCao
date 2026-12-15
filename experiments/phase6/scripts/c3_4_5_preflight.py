from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

import httpx

from c3_2_common import (
    API_BASE,
    PHASE6_OUT_C3,
    REPO_ROOT,
    auth_headers,
    check_runtime_environment,
    dev_login,
    get_redis_db_key_counts,
    psql_json,
    run_cmd,
)
from c3_4_2_lp_tests import CLASS_LP_NAME, _ensure_joined, _submit_quiz_and_wait


def _snapshot_db_counts() -> dict[str, Any]:
    test_jobs_by_status = psql_json(
        "aiclassroom_phase6_test",
        "SELECT status, count(*)::int AS cnt FROM ai_analysis_jobs GROUP BY status ORDER BY status",
    )
    test_totals = psql_json(
        "aiclassroom_phase6_test",
        """
        SELECT
            (SELECT count(*)::int FROM users) AS users,
            (SELECT count(*)::int FROM classes) AS classes,
            (SELECT count(*)::int FROM quizzes) AS quizzes,
            (SELECT count(*)::int FROM quiz_attempts) AS quiz_attempts,
            (SELECT count(*)::int FROM ai_analysis_jobs) AS ai_analysis_jobs,
            (SELECT count(*)::int FROM student_topic_mastery) AS student_topic_mastery,
            (SELECT count(*)::int FROM learning_paths) AS learning_paths,
            (SELECT count(*)::int FROM learning_path_items) AS learning_path_items
        """,
    )[0]
    old_totals = psql_json(
        "aiclassroom",
        """
        SELECT
            (SELECT count(*)::int FROM ai_analysis_jobs WHERE status = 'PENDING') AS pending_jobs,
            (SELECT count(*)::int FROM ai_analysis_jobs WHERE status = 'CANCELLED') AS cancelled_jobs,
            (SELECT count(*)::int FROM learning_paths) AS learning_paths,
            (SELECT count(*)::int FROM users WHERE email LIKE 'phase6_%') AS phase6_users
        """,
    )[0]
    return {
        "test_jobs_by_status": test_jobs_by_status,
        "test_totals": test_totals,
        "old_db_aiclassroom": old_totals,
    }


def _check_hangfire_and_pg_activity() -> dict[str, Any]:
    pg_activity = psql_json(
        "aiclassroom_phase6_test",
        """
        SELECT datname, state, count(*)::int AS cnt
        FROM pg_stat_activity
        WHERE datname IN ('aiclassroom', 'aiclassroom_phase6_test')
        GROUP BY datname, state
        ORDER BY datname, state
        """,
    )
    hangfire_schemas = psql_json(
        "aiclassroom_phase6_test",
        "SELECT nspname FROM pg_namespace WHERE nspname LIKE 'hangfire%' ORDER BY nspname",
    )
    hangfire_servers: list[dict[str, Any]] = []
    hangfire_recurring_jobs: list[dict[str, Any]] = []
    if hangfire_schemas:
        hangfire_servers = psql_json(
            "aiclassroom_phase6_test",
            "SELECT id, data::text AS data, lastheartbeat FROM hangfire.server ORDER BY lastheartbeat DESC LIMIT 5",
        )
        hangfire_recurring_jobs = psql_json(
            "aiclassroom_phase6_test",
            """
            SELECT h.key, h.field, h.value
            FROM hangfire.hash h
            WHERE h.key LIKE 'recurring-job:%'
            ORDER BY h.key, h.field
            """,
        )
    return {
        "pg_stat_activity": pg_activity,
        "hangfire_schemas": hangfire_schemas,
        "hangfire_servers": hangfire_servers,
        "hangfire_recurring_jobs": hangfire_recurring_jobs,
    }


def _inspect_celery_worker() -> dict[str, Any]:
    py_snippet = (
        "import json; from app.worker import celery_app, analyze_job_task; "
        "i = celery_app.control.inspect(timeout=5.0); "
        "print(json.dumps({"
        "'conf': {"
        "'task_acks_late': celery_app.conf.task_acks_late, "
        "'task_reject_on_worker_lost': celery_app.conf.task_reject_on_worker_lost, "
        "'task_acks_on_failure_or_timeout': celery_app.conf.task_acks_on_failure_or_timeout, "
        "'worker_prefetch_multiplier': celery_app.conf.worker_prefetch_multiplier, "
        "'broker_transport_options': celery_app.conf.broker_transport_options, "
        "'task_acks_late_task_attr': analyze_job_task.acks_late, "
        "'max_retries': analyze_job_task.max_retries, "
        "'default_retry_delay': analyze_job_task.default_retry_delay, "
        "'autoretry_for': str(getattr(analyze_job_task, 'autoretry_for', None)), "
        "'throws': str(getattr(analyze_job_task, 'throws', None))"
        "}, "
        "'ping': i.ping(), "
        "'registered': i.registered(), "
        "'active': i.active(), "
        "'reserved': i.reserved()"
        "}, default=str))"
    )
    raw = run_cmd(["docker", "exec", "aiclassroom-ai-worker", "python", "-c", py_snippet])
    return {"ok": True, "data": json.loads(raw)}


def _create_or_load_baseline_fixture() -> dict[str, Any]:
    with httpx.Client() as client:
        _, teacher_tok = dev_login(client, "phase6_c34_teacher_a@gmail.com", "P6_C34_Teacher_A", "USER")
        classes = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(teacher_tok), timeout=10.0).json()
        cls_lp_id = str(next(c for c in classes if c["name"] == CLASS_LP_NAME)["id"])
        cls_lp_code = str(
            client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}", headers=auth_headers(teacher_tok), timeout=10.0).json()["joinCode"]
        )
        quizzes = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/quizzes", headers=auth_headers(teacher_tok), timeout=10.0).json()
        qz_id = str(next(q for q in quizzes if q["title"] == "[C3.4.2] MATH Comprehensive 9Q Quiz")["id"])

        stu_id, stu_tok = dev_login(client, "phase6_c34_5_base@gmail.com", "P6_C34_5_Stu_Base", "USER")
        _ensure_joined(client, stu_tok, cls_lp_id, cls_lp_code)

        existing_attempts = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id FROM quiz_attempts WHERE student_id = '{stu_id}' ORDER BY created_at LIMIT 1",
        )
        created_new = False
        if existing_attempts:
            attempt_id = str(existing_attempts[0]["id"])
            job_rows = psql_json(
                "aiclassroom_phase6_test",
                f"SELECT id, status, retry_count, llm_status, completed_at FROM ai_analysis_jobs WHERE source_id = '{attempt_id}' ORDER BY created_at LIMIT 1",
            )
            job = job_rows[0] if job_rows else None
        else:
            sub = _submit_quiz_and_wait(client, stu_tok, qz_id, {1, 2, 3})
            attempt_id = str(sub["attempt_id"])
            job = sub["job"]
            created_new = True

    mastery = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT topic_id, mastery_score, confidence_level, total_attempts, correct_count FROM student_topic_mastery WHERE student_id = '{stu_id}' AND class_id = '{cls_lp_id}' ORDER BY topic_id",
    )
    lps = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id, status, generated_by_job_id, row_version FROM learning_paths WHERE student_id = '{stu_id}' AND class_id = '{cls_lp_id}' ORDER BY created_at",
    )
    lp_items_count = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT count(*)::int AS cnt FROM learning_path_items lpi JOIN learning_paths lp ON lp.id = lpi.learning_path_id WHERE lp.student_id = '{stu_id}' AND lp.class_id = '{cls_lp_id}'",
    )[0]["cnt"]
    return {
        "created_new": created_new,
        "student_id": stu_id,
        "student_email": "phase6_c34_5_base@gmail.com",
        "class_id": cls_lp_id,
        "class_name": CLASS_LP_NAME,
        "quiz_id": qz_id,
        "attempt_id": attempt_id,
        "job": job,
        "mastery_count": len(mastery),
        "mastery": mastery,
        "learning_paths": lps,
        "learning_path_items_count": lp_items_count,
    }


def main() -> None:
    out_dir = PHASE6_OUT_C3 / "c34_5_failure_recovery"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "c3_4_5_preflight_snapshot.json"

    env_check = check_runtime_environment()
    db_before = _snapshot_db_counts()
    redis_dbs = get_redis_db_key_counts()
    hangfire_pg = _check_hangfire_and_pg_activity()
    celery_info = _inspect_celery_worker()

    git_status = run_cmd(["git", "-C", str(REPO_ROOT), "status", "--short"])
    git_diff = run_cmd(["git", "-C", str(REPO_ROOT), "diff", "--stat"])

    baseline_fixture = _create_or_load_baseline_fixture()
    db_after = _snapshot_db_counts()

    old_ok = (
        db_after["old_db_aiclassroom"]["pending_jobs"] == 22
        and db_after["old_db_aiclassroom"]["cancelled_jobs"] == 6
        and db_after["old_db_aiclassroom"]["learning_paths"] == 9
        and db_after["old_db_aiclassroom"]["phase6_users"] == 0
    )
    redis_old_ok = (
        redis_dbs.get("db_0") == 90
        and redis_dbs.get("db_1") == 3
        and redis_dbs.get("db_2") == 28
    )
    baseline_job_ok = (
        baseline_fixture["job"] is not None
        and baseline_fixture["job"]["status"] in ("DONE", "FALLBACK")
        and len(baseline_fixture["learning_paths"]) == 1
        and baseline_fixture["learning_path_items_count"] == 3
    )
    env_ok = bool(
        env_check.get("all_healthy")
        and env_check.get("celery_ping_ok")
        and env_check.get("celery_has_analyze_task")
        and env_check.get("bkt_matches_baseline")
        and env_check.get("ai_service_current_db") == "aiclassroom_phase6_test"
        and env_check.get("ai_worker_current_db") == "aiclassroom_phase6_test"
        and env_check.get("api_health", {}).get("status_code") == 200
        and env_check.get("ai_health", {}).get("status_code") == 200
    )
    preflight_pass = bool(
        env_ok
        and old_ok
        and redis_old_ok
        and celery_info.get("ok")
        and baseline_job_ok
    )

    payload = {
        "checkpoint": "C3.4.5_stage_0_preflight",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "preflight_pass": preflight_pass,
        "env_ok": env_ok,
        "env_check": env_check,
        "old_db_protected": old_ok,
        "redis_db_key_counts": redis_dbs,
        "redis_old_protected": redis_old_ok,
        "db_before_baseline_fixture": db_before,
        "db_after_baseline_fixture": db_after,
        "hangfire_and_pg_activity": hangfire_pg,
        "celery_worker_inspection": celery_info,
        "baseline_fixture_p6_c34_5": baseline_fixture,
        "git_status_short": git_status,
        "git_diff_stat": git_diff,
    }
    out_path.write_text(json.dumps(payload, indent=2, default=str), encoding="utf-8")
    print(json.dumps({
        "preflight_pass": preflight_pass,
        "old_db_protected": old_ok,
        "redis_old_protected": redis_old_ok,
        "baseline_job_status": baseline_fixture["job"]["status"] if baseline_fixture["job"] else None,
        "baseline_job_id": baseline_fixture["job"]["id"] if baseline_fixture["job"] else None,
        "test_totals_after": db_after["test_totals"],
        "out_path": str(out_path),
    }, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
