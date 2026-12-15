from __future__ import annotations

import argparse
import json
import subprocess
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from c3_2_common import (
    AI_BASE,
    API_BASE,
    MATH_SUBJECT_ID,
    PHASE6_OUT_C3,
    REPO_ROOT,
    auth_headers,
    check_runtime_environment,
    dev_login,
    get_container_logs_since,
    get_internal_token_in_memory,
    get_redis_db_key_counts,
    psql_json,
    run_cmd,
)
from c3_4_2_lp_tests import CLASS_LP_NAME, _create_published_quiz, _create_single_q, _ensure_joined

OUT_DIR = PHASE6_OUT_C3 / "c34_5_failure_recovery"
BASELINE_JOB_ID = "c349907a-43eb-407b-b85c-c969e35f308c"
BASELINE_STUDENT_ID = "e2e1351c-fecd-4393-bded-821b50ee5847"
BASELINE_LP_ID = "c5ffa7fa-0225-4614-b947-5d060935c8cd"
QUIZ_TITLE = "[C3.4.2] MATH Comprehensive 9Q Quiz"


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _wait_container_healthy(container_name: str, timeout_s: float = 90.0) -> str:
    deadline = time.time() + timeout_s
    last = ""
    while time.time() < deadline:
        last = run_cmd(
            [
                "docker",
                "inspect",
                "--format",
                "{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}",
                container_name,
            ]
        )
        if last == "running|healthy":
            return last
        time.sleep(1.5)
    raise TimeoutError(f"Container {container_name} did not become running|healthy within {timeout_s}s (last={last})")


def _wait_container_stopped(container_name: str, timeout_s: float = 30.0) -> str:
    deadline = time.time() + timeout_s
    last = ""
    while time.time() < deadline:
        last = run_cmd(["docker", "inspect", "--format", "{{.State.Status}}", container_name])
        if last == "exited":
            return last
        time.sleep(0.5)
    raise TimeoutError(f"Container {container_name} did not stop within {timeout_s}s (last={last})")


def _wait_http_health(url: str, timeout_s: float = 60.0) -> int:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            r = httpx.get(url, timeout=3.0)
            if r.status_code == 200:
                return 200
        except Exception:
            pass
        time.sleep(1.0)
    raise TimeoutError(f"Health endpoint {url} did not return 200 within {timeout_s}s")


def _psql_exec(db_name: str, sql: str) -> str:
    return run_cmd(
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
            sql,
        ]
    )


def _redis_db4_llen() -> int:
    raw = run_cmd(
        [
            "docker",
            "exec",
            "aiclassroom-ai-service",
            "python",
            "-c",
            "import os, redis; r = redis.Redis.from_url(os.environ['CELERY_BROKER_URL']); print(r.llen('celery'))",
        ]
    )
    return int(raw)


def _snapshot_db_counts() -> dict[str, Any]:
    test_jobs_by_status = psql_json(
        "aiclassroom_phase6_test",
        "SELECT status, count(*)::int AS cnt FROM ai_analysis_jobs GROUP BY status ORDER BY status",
    )
    pending_running = psql_json(
        "aiclassroom_phase6_test",
        "SELECT id, student_id, status, retry_count, locked_at, updated_at FROM ai_analysis_jobs WHERE status IN ('PENDING', 'RUNNING') ORDER BY updated_at",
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
    baseline_job = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id, status, retry_count, completed_at FROM ai_analysis_jobs WHERE id = '{BASELINE_JOB_ID}'",
    )
    baseline_lp = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id, status, row_version FROM learning_paths WHERE id = '{BASELINE_LP_ID}'",
    )
    return {
        "timestamp_utc": _utc_now(),
        "test_jobs_by_status": test_jobs_by_status,
        "pending_running_jobs": pending_running,
        "test_totals": test_totals,
        "old_db_aiclassroom": old_totals,
        "baseline_p6_c34_5": {
            "job": baseline_job[0] if baseline_job else None,
            "lp": baseline_lp[0] if baseline_lp else None,
        },
    }


def _check_safety_gate(label: str, allow_pending_running: bool = False) -> dict[str, Any]:
    env = check_runtime_environment()
    snap = _snapshot_db_counts()
    redis_dbs = env["redis_db_keys"]
    old_ok = (
        snap["old_db_aiclassroom"]["pending_jobs"] == 22
        and snap["old_db_aiclassroom"]["cancelled_jobs"] == 6
        and snap["old_db_aiclassroom"]["learning_paths"] == 9
        and snap["old_db_aiclassroom"]["phase6_users"] == 0
    )
    redis_old_ok = redis_dbs.get("db_0") == 90 and redis_dbs.get("db_1") == 3 and redis_dbs.get("db_2") == 28
    pg_only_test = all(s["datname"] == "aiclassroom_phase6_test" for s in env["pg_stat_activity_summary"])
    baseline_ok = (
        snap["baseline_p6_c34_5"]["job"] is not None
        and snap["baseline_p6_c34_5"]["job"]["status"] == "FALLBACK"
        and snap["baseline_p6_c34_5"]["lp"] is not None
        and snap["baseline_p6_c34_5"]["lp"]["status"] == "DRAFT"
    )
    ok = bool(
        env["all_healthy"]
        and env["api_health"]["status_code"] == 200
        and env["ai_health"]["status_code"] == 200
        and env["celery_ping_ok"]
        and env["celery_has_analyze_task"]
        and env["ai_service_current_db"] == "aiclassroom_phase6_test"
        and env["ai_worker_current_db"] == "aiclassroom_phase6_test"
        and env["bkt_matches_baseline"]
        and old_ok
        and redis_old_ok
        and pg_only_test
        and baseline_ok
        and (allow_pending_running or len(snap["pending_running_jobs"]) == 0)
    )
    if not ok:
        raise RuntimeError(
            f"Safety gate failed at {label}: env_healthy={env['all_healthy']} old_ok={old_ok} "
            f"redis_old_ok={redis_old_ok} pg_only_test={pg_only_test} baseline_ok={baseline_ok} "
            f"pending_running={snap['pending_running_jobs']}"
        )
    return {"env": env, "snapshot": snap}


def _get_job_row(job_id: str) -> dict[str, Any]:
    rows = psql_json(
        "aiclassroom_phase6_test",
        f"""
        SELECT id, student_id, class_id, attempt_id, job_type, status, retry_count,
               fingerprint, error_message, locked_at, completed_at, created_at, updated_at,
               result_summary
        FROM ai_analysis_jobs
        WHERE id = '{job_id}'
        """,
    )
    if not rows:
        raise RuntimeError(f"Job {job_id} not found")
    return rows[0]


def _snapshot_student(student_id: str, class_id: str, job_id: str | None = None) -> dict[str, Any]:
    mastery = psql_json(
        "aiclassroom_phase6_test",
        f"""
        SELECT topic_id, mastery_score, confidence_level, total_attempts, correct_count, last_assessed_at
        FROM student_topic_mastery
        WHERE student_id = '{student_id}' AND class_id = '{class_id}'
        ORDER BY topic_id
        """,
    )
    lps = psql_json(
        "aiclassroom_phase6_test",
        f"""
        SELECT id, student_id, class_id, generated_by_job_id, status, source, row_version, created_at
        FROM learning_paths
        WHERE student_id = '{student_id}' AND class_id = '{class_id}'
        ORDER BY created_at
        """,
    )
    items = psql_json(
        "aiclassroom_phase6_test",
        f"""
        SELECT lpi.learning_path_id, lpi.topic_id, lpi.item_type, lpi.priority_order, lpi.status
        FROM learning_path_items lpi
        JOIN learning_paths lp ON lp.id = lpi.learning_path_id
        WHERE lp.student_id = '{student_id}' AND lp.class_id = '{class_id}'
        ORDER BY lp.created_at, lpi.priority_order
        """,
    )
    return {
        "timestamp_utc": _utc_now(),
        "job": _get_job_row(job_id) if job_id else None,
        "mastery": mastery,
        "mastery_count": len(mastery),
        "learning_paths": lps,
        "learning_paths_count": len(lps),
        "learning_path_items": items,
        "learning_path_items_count": len(items),
    }


def _get_lp_class_and_quiz(client: httpx.Client) -> tuple[str, str, str, str]:
    _, teacher_tok = dev_login(client, "phase6_c34_teacher_a@gmail.com", "P6_C34_Teacher_A", "USER")
    classes = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(teacher_tok), timeout=10.0).json()
    cls_id = str(next(c for c in classes if c["name"] == CLASS_LP_NAME)["id"])
    join_code = str(
        client.get(f"{API_BASE}/api/v1/classes/{cls_id}", headers=auth_headers(teacher_tok), timeout=10.0).json()["joinCode"]
    )
    quizzes = client.get(f"{API_BASE}/api/v1/classes/{cls_id}/quizzes", headers=auth_headers(teacher_tok), timeout=10.0).json()
    qz_id = str(next(q for q in quizzes if q["title"] == QUIZ_TITLE)["id"])
    return teacher_tok, cls_id, join_code, qz_id


def _submit_quiz_no_wait(
    client: httpx.Client,
    student_tok: str,
    quiz_id: str,
    wrong_positions: set[int],
) -> dict[str, Any]:
    st_r = client.post(f"{API_BASE}/api/v1/quizzes/{quiz_id}/attempts", headers=auth_headers(student_tok), timeout=15.0)
    st_r.raise_for_status()
    st_json = st_r.json()
    att_id = str(st_json["attemptId"])
    sess_tok = st_json.get("sessionToken")

    answers = []
    for idx, q in enumerate(st_json["questions"], start=1):
        opts = {o["label"]: o for o in q["optionsSnapshot"]}
        chosen = opts["B"] if q["position"] in wrong_positions else opts["A"]
        answers.append(
            {
                "snapshotId": str(q["id"]),
                "selectedOptionIds": [str(chosen["id"])],
                "textAnswer": None,
                "clientSeq": idx,
            }
        )

    save_h = {**auth_headers(student_tok)}
    if sess_tok:
        save_h["X-Exam-Session"] = str(sess_tok)
    client.patch(
        f"{API_BASE}/api/v1/attempts/{att_id}/answers",
        headers=save_h,
        json={"sessionToken": sess_tok, "answers": answers},
        timeout=10.0,
    ).raise_for_status()

    t0 = time.time()
    sub_r = client.post(f"{API_BASE}/api/v1/attempts/{att_id}/submit", headers=auth_headers(student_tok), timeout=30.0)
    elapsed = round(time.time() - t0, 3)
    sub_body = sub_r.json() if sub_r.headers.get("content-type", "").startswith("application/json") else sub_r.text

    rows = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id FROM ai_analysis_jobs WHERE attempt_id = '{att_id}' ORDER BY created_at DESC LIMIT 1",
    )
    if not rows:
        raise RuntimeError(f"No ai_analysis_job created for attempt {att_id}")
    job_id = str(rows[0]["id"])
    return {
        "attempt_id": att_id,
        "submit_http_status": sub_r.status_code,
        "submit_elapsed_s": elapsed,
        "submit_body": sub_body,
        "job_id": job_id,
        "job_after_submit": _get_job_row(job_id),
    }


def _open_advisory_lock_holder(student_id: str, class_id: str) -> subprocess.Popen[str]:
    proc = subprocess.Popen(
        [
            "docker",
            "exec",
            "-i",
            "aiclassroom-postgres",
            "psql",
            "-U",
            "aiclassroom",
            "-d",
            "aiclassroom_phase6_test",
            "-v",
            "ON_ERROR_STOP=1",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    assert proc.stdin is not None and proc.stdout is not None
    proc.stdin.write(f"SELECT pg_advisory_lock(hashtext('bkt:{student_id}:{class_id}'));\n")
    proc.stdin.flush()
    time.sleep(0.6)
    return proc


def _close_advisory_lock_holder(proc: subprocess.Popen[str]) -> None:
    try:
        if proc.stdin and not proc.stdin.closed:
            proc.stdin.write("\\q\n")
            proc.stdin.flush()
            proc.stdin.close()
        proc.wait(timeout=5)
    except Exception:
        proc.kill()


def _wait_job_status(job_id: str, target_statuses: tuple[str, ...], timeout_s: float = 300.0, poll_s: float = 1.5) -> dict[str, Any]:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        row = _get_job_row(job_id)
        if row["status"] in target_statuses:
            return row
        time.sleep(poll_s)
    raise TimeoutError(f"Job {job_id} did not reach {target_statuses} within {timeout_s}s; last={_get_job_row(job_id)['status']}")


def _save_case(filename: str, payload: dict[str, Any]) -> Path:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    p = OUT_DIR / filename
    p.write_text(json.dumps(payload, indent=2, default=str, ensure_ascii=False), encoding="utf-8")
    return p


def _ensure_clean_student(client: httpx.Client, email: str, full_name: str, cls_id: str, join_code: str) -> tuple[str, str]:
    stu_id, stu_tok = dev_login(client, email, full_name, "USER")
    _ensure_joined(client, stu_tok, cls_id, join_code)
    cnt = psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM quiz_attempts WHERE student_id = '{stu_id}'")[0]["cnt"]
    if cnt > 0:
        raise RuntimeError(f"Student {email} already has {cnt} quiz attempts; refusing non-isolated rerun.")
    return stu_id, stu_tok


# =====================================================================
# CASE A — AI Service Unavailable
# =====================================================================
def run_case_a() -> dict[str, Any]:
    pre = _check_safety_gate("Case A pre")
    started_utc = _utc_now()
    with httpx.Client() as client:
        _, cls_id, join_code, qz_id = _get_lp_class_and_quiz(client)
        stu_id, stu_tok = _ensure_clean_student(client, "phase6_c34_5_case_a@gmail.com", "P6_C34_5_Stu_CaseA", cls_id, join_code)
        snap_before = _snapshot_student(stu_id, cls_id)

        # Stop ONLY aiclassroom-ai-service
        run_cmd(["docker", "stop", "aiclassroom-ai-service"])
        _wait_container_stopped("aiclassroom-ai-service")
        ai_down_utc = _utc_now()

        sub = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3})
        job_id = sub["job_id"]
        time.sleep(8.0)
        job_still_pending = _get_job_row(job_id)

        api_logs_down = [
            ln for ln in get_container_logs_since("aiclassroom-api", started_utc, tail=200)
            if job_id in ln or "Deferred" in ln or "AiService" in ln or "ai_analysis" in ln.lower()
        ]

        # Restart aiclassroom-ai-service and wait for real OutboxSweeperJob (*/2 * * * *, PENDING > 2m)
        run_cmd(["docker", "start", "aiclassroom-ai-service"])
        _wait_container_healthy("aiclassroom-ai-service")
        _wait_http_health(f"{AI_BASE}/health")
        ai_up_utc = _utc_now()

        job_recovered = _wait_job_status(job_id, ("DONE", "FALLBACK", "FAILED"), timeout_s=280.0, poll_s=2.0)

    snap_after = _snapshot_student(stu_id, cls_id, job_id)
    logs_after = {
        "api": get_container_logs_since("aiclassroom-api", started_utc, tail=200),
        "ai_service": get_container_logs_since("aiclassroom-ai-service", ai_up_utc, tail=150),
        "ai_worker": get_container_logs_since("aiclassroom-ai-worker", ai_up_utc, tail=150),
    }
    post = _check_safety_gate("Case A post")

    passed = bool(
        sub["submit_http_status"] == 200
        and sub["job_after_submit"]["status"] == "PENDING"
        and job_still_pending["status"] == "PENDING"
        and job_recovered["status"] == "FALLBACK"
        and snap_after["mastery_count"] == 3
        and snap_after["learning_paths_count"] == 1
        and snap_after["learning_path_items_count"] == 3
        and any("Deferred AI job dispatch" in ln for ln in api_logs_down)
    )
    res = {
        "case": "Case A",
        "title": "AI Service Unavailable",
        "started_utc": started_utc,
        "ended_utc": _utc_now(),
        "ai_down_utc": ai_down_utc,
        "ai_up_utc": ai_up_utc,
        "student_id": stu_id,
        "class_id": cls_id,
        "attempt_id": sub["attempt_id"],
        "job_id": job_id,
        "submit": sub,
        "job_still_pending_after_8s": job_still_pending,
        "job_recovered": job_recovered,
        "snapshot_before": snap_before,
        "snapshot_after": snap_after,
        "api_deferred_logs": api_logs_down,
        "logs_tail": {k: v[-25:] for k, v in logs_after.items()},
        "pre_totals": pre["snapshot"]["test_totals"],
        "post_totals": post["snapshot"]["test_totals"],
        "limitations": [
            "AiAnalysisDispatcher.DispatchJobToAiServiceAsync does not increment retry_count or inspect non-2xx HTTP status; relies on OutboxSweeperJob (PENDING > 2 minutes).",
            "OutboxSweeperJob successfully swept and recovered the PENDING job naturally without DB timestamp edits.",
        ],
        "verdict": "PASS" if passed else "FAIL",
    }
    _save_case("c3_4_5_case_a_results.json", res)
    return res


# =====================================================================
# CASE B — Dispatch Authentication / Internal Error
# =====================================================================
def _snap_data_equal(a: dict[str, Any], b: dict[str, Any]) -> bool:
    return {k: v for k, v in a.items() if k != "timestamp_utc"} == {
        k: v for k, v in b.items() if k != "timestamp_utc"
    }


def run_case_b() -> dict[str, Any]:
    pre = _check_safety_gate("Case B pre")
    started_utc = _utc_now()
    with httpx.Client() as client:
        _, cls_id, join_code, qz_id = _get_lp_class_and_quiz(client)
        stu_id, stu_tok = dev_login(client, "phase6_c34_5_case_b@gmail.com", "P6_C34_5_Stu_CaseB", "USER")
        _ensure_joined(client, stu_tok, cls_id, join_code)
        existing_jobs = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id FROM ai_analysis_jobs WHERE student_id = '{stu_id}' ORDER BY created_at LIMIT 1",
        )
        if existing_jobs:
            job_id = str(existing_jobs[0]["id"])
        else:
            sub = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3})
            job_id = sub["job_id"]
            _wait_job_status(job_id, ("DONE", "FALLBACK"), timeout_s=25.0, poll_s=0.4)
        snap_before_b = _snapshot_student(stu_id, cls_id, job_id)
        db4_before = _redis_db4_llen()
        worker_mark = _utc_now()

        # B1: Invalid Token
        r_wrong = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": "INVALID_WRONG_TOKEN_P6_C34_5"},
            json={"job_id": job_id},
            timeout=10.0,
        )
        # B2: Missing Token
        r_missing = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            json={"job_id": job_id},
            timeout=10.0,
        )
        time.sleep(1.5)
        db4_after_auth = _redis_db4_llen()
        worker_logs_auth = get_container_logs_since("aiclassroom-ai-worker", worker_mark, tail=50)
        snap_after_auth = _snapshot_student(stu_id, cls_id, job_id)

        # B3: Schema validation check + F-08 check (not modifying main.py for forced 500)
        valid_token = get_internal_token_in_memory()
        r_malformed = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": valid_token},
            json={"job_id": 12345},
            timeout=10.0,
        )
        missing_uuid = str(uuid.uuid4())
        r_f08 = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": valid_token},
            json={"job_id": missing_uuid},
            timeout=10.0,
        )
        time.sleep(2.0)

    snap_after_all = _snapshot_student(stu_id, cls_id, job_id)
    ai_logs = get_container_logs_since("aiclassroom-ai-service", started_utc, tail=100)
    worker_logs_all = get_container_logs_since("aiclassroom-ai-worker", worker_mark, tail=80)
    post = _check_safety_gate("Case B post")

    b1_pass = r_wrong.status_code == 401 and _snap_data_equal(snap_before_b, snap_after_auth)
    b2_pass = r_missing.status_code == 401 and _snap_data_equal(snap_before_b, snap_after_auth) and db4_before == 0 and db4_after_auth == 0
    no_auth_leak_in_worker = not any(job_id in ln for ln in worker_logs_auth)
    res = {
        "case": "Case B",
        "title": "Dispatch Authentication / Internal Error",
        "started_utc": started_utc,
        "ended_utc": _utc_now(),
        "student_id": stu_id,
        "class_id": cls_id,
        "job_id": job_id,
        "B1_invalid_token": {
            "http_status": r_wrong.status_code,
            "body": r_wrong.text,
            "pass": b1_pass and no_auth_leak_in_worker,
        },
        "B2_missing_token": {
            "http_status": r_missing.status_code,
            "body": r_missing.text,
            "redis_db4_llen_before": db4_before,
            "redis_db4_llen_after": db4_after_auth,
            "worker_received_unauthorized_task": not no_auth_leak_in_worker,
            "pass": b2_pass and no_auth_leak_in_worker,
        },
        "B3_internal_error": {
            "malformed_payload_status": r_malformed.status_code,
            "nonexistent_uuid_f08_status": r_f08.status_code,
            "nonexistent_uuid": missing_uuid,
            "forced_500_injection_status": "BLOCKED",
            "reason": "Cannot inject unhandled 500 inside POST /internal/jobs/analyze without modifying src/ai-service/app/main.py or shutting down shared Redis container.",
        },
        "snapshot_before": snap_before_b,
        "snapshot_after": snap_after_all,
        "ai_service_logs": ai_logs[-25:],
        "worker_logs": worker_logs_all[-25:],
        "pre_totals": pre["snapshot"]["test_totals"],
        "post_totals": post["snapshot"]["test_totals"],
        "verdict": "PASS WITH LIMITATIONS" if (b1_pass and b2_pass and no_auth_leak_in_worker and r_malformed.status_code == 422) else "FAIL",
    }
    _save_case("c3_4_5_case_b_results.json", res)
    return res


# =====================================================================
# CASE C — Celery Worker Crash During Processing
# =====================================================================
def run_case_c() -> dict[str, Any]:
    pre = _check_safety_gate("Case C pre")
    started_utc = _utc_now()
    with httpx.Client() as client:
        _, cls_id, join_code, qz_id = _get_lp_class_and_quiz(client)
        stu_id, stu_tok = _ensure_clean_student(client, "phase6_c34_5_case_c@gmail.com", "P6_C34_5_Stu_CaseC", cls_id, join_code)
        snap_before = _snapshot_student(stu_id, cls_id)

        lock_proc = _open_advisory_lock_holder(stu_id, cls_id)
        try:
            sub = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3})
            job_id = sub["job_id"]

            # Wait for Worker to claim RUNNING & block on advisory lock
            deadline = time.time() + 25.0
            mid_job = None
            waiting_sessions = []
            worker_received_logs: list[str] = []
            while time.time() < deadline:
                mid_job = _get_job_row(job_id)
                worker_received_logs = [
                    ln for ln in get_container_logs_since("aiclassroom-ai-worker", started_utc, tail=100)
                    if job_id in ln or "received" in ln.lower()
                ]
                waiting_sessions = psql_json(
                    "aiclassroom_phase6_test",
                    """
                    SELECT pid, state, wait_event_type, wait_event, left(query, 120) AS query_prefix
                    FROM pg_stat_activity
                    WHERE datname = 'aiclassroom_phase6_test'
                      AND wait_event = 'advisory'
                    """,
                )
                if mid_job["status"] == "RUNNING" and mid_job["locked_at"] is not None and waiting_sessions:
                    break
                time.sleep(0.4)

            if not (mid_job and mid_job["status"] == "RUNNING" and waiting_sessions):
                raise RuntimeError(f"Case C precondition failed: mid_job={mid_job}, waiting={waiting_sessions}")

            db4_while_running = _redis_db4_llen()
            snap_mid = _snapshot_student(stu_id, cls_id, job_id)

            # Stop Worker abruptly while task is RUNNING (early ACK already popped Redis DB4 message)
            run_cmd(["docker", "stop", "-t", "1", "aiclassroom-ai-worker"])
            _wait_container_stopped("aiclassroom-ai-worker")
            worker_stopped_utc = _utc_now()
        finally:
            _close_advisory_lock_holder(lock_proc)

        time.sleep(1.0)
        snap_after_crash = _snapshot_student(stu_id, cls_id, job_id)
        db4_after_crash = _redis_db4_llen()
        pg_locks_after_crash = psql_json(
            "aiclassroom_phase6_test",
            "SELECT pid, state, wait_event FROM pg_stat_activity WHERE datname = 'aiclassroom_phase6_test' AND wait_event = 'advisory'",
        )

        # Restart Worker and observe 35s to verify Celery does NOT redeliver early-ACKed message
        run_cmd(["docker", "start", "aiclassroom-ai-worker"])
        _wait_container_healthy("aiclassroom-ai-worker")
        worker_restarted_utc = _utc_now()
        time.sleep(35.0)
        job_after_35s = _get_job_row(job_id)
        db4_after_35s = _redis_db4_llen()
        worker_logs_35s = get_container_logs_since("aiclassroom-ai-worker", worker_restarted_utc, tail=80)
        celery_redelivered = (job_after_35s["status"] != "RUNNING") or any(job_id in ln for ln in worker_logs_35s)

        # Now wait naturally for real Hangfire OutboxSweeperJob: RUNNING >5m -> PENDING -> >2m -> FALLBACK
        pending_recovery_row = _wait_job_status(job_id, ("PENDING", "DONE", "FALLBACK"), timeout_s=460.0, poll_s=2.0)
        pending_observed_utc = _utc_now()
        final_job = _wait_job_status(job_id, ("DONE", "FALLBACK", "FAILED"), timeout_s=260.0, poll_s=2.0)

    snap_final = _snapshot_student(stu_id, cls_id, job_id)
    logs_after = {
        "api": get_container_logs_since("aiclassroom-api", started_utc, tail=200),
        "ai_worker_recovery": get_container_logs_since("aiclassroom-ai-worker", worker_restarted_utc, tail=150),
    }
    post = _check_safety_gate("Case C post")

    recovered_ok = bool(
        snap_mid["job"]["status"] == "RUNNING"
        and db4_while_running == 0
        and snap_after_crash["job"]["status"] == "RUNNING"
        and snap_after_crash["mastery_count"] == 0
        and snap_after_crash["learning_paths_count"] == 0
        and not celery_redelivered
        and final_job["status"] == "FALLBACK"
        and snap_final["mastery_count"] == 3
        and snap_final["learning_paths_count"] == 1
        and snap_final["learning_path_items_count"] == 3
    )
    verdict = (
        "PASS WITH LIMITATIONS – Celery message not redelivered; DB outbox recovery succeeded"
        if recovered_ok
        else "FAIL"
    )
    res = {
        "case": "Case C",
        "title": "Celery Worker Crash During Processing",
        "started_utc": started_utc,
        "worker_stopped_utc": worker_stopped_utc,
        "worker_restarted_utc": worker_restarted_utc,
        "pending_observed_utc": pending_observed_utc,
        "ended_utc": _utc_now(),
        "student_id": stu_id,
        "class_id": cls_id,
        "attempt_id": sub["attempt_id"],
        "job_id": job_id,
        "mid_flight_evidence": {
            "redis_db4_llen_while_running": db4_while_running,
            "pg_advisory_waiting_sessions": waiting_sessions,
            "worker_received_logs": worker_received_logs,
            "snapshot_mid": snap_mid,
        },
        "after_crash_evidence": {
            "redis_db4_llen": db4_after_crash,
            "pg_advisory_waiting_after_crash": pg_locks_after_crash,
            "snapshot_after_crash": snap_after_crash,
        },
        "after_worker_restart_35s": {
            "job_status_after_35s": job_after_35s["status"],
            "redis_db4_llen_after_35s": db4_after_35s,
            "celery_redelivered": celery_redelivered,
        },
        "outbox_recovery": {
            "pending_recovery_row": pending_recovery_row,
            "final_job": final_job,
        },
        "snapshot_before": snap_before,
        "snapshot_final": snap_final,
        "logs_tail": {k: v[-30:] for k, v in logs_after.items()},
        "pre_totals": pre["snapshot"]["test_totals"],
        "post_totals": post["snapshot"]["test_totals"],
        "verdict": verdict,
    }
    _save_case("c3_4_5_case_c_results.json", res)
    return res


# =====================================================================
# CASE D — RUNNING Job Stuck & Outbox Recovery
# =====================================================================
def run_case_d() -> dict[str, Any]:
    pre = _check_safety_gate("Case D pre", allow_pending_running=True)
    started_utc = _utc_now()
    with httpx.Client() as client:
        _, cls_id, join_code, qz_id = _get_lp_class_and_quiz(client)
        stu_id, stu_tok = dev_login(client, "phase6_c34_5_case_d@gmail.com", "P6_C34_5_Stu_CaseD", "USER")
        _ensure_joined(client, stu_tok, cls_id, join_code)
        existing_running = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, status FROM ai_analysis_jobs WHERE student_id = '{stu_id}' AND status = 'RUNNING' ORDER BY created_at DESC LIMIT 1",
        )
        if existing_running:
            job_id = str(existing_running[0]["id"])
            snap_before = {"note": "Resumed from active RUNNING fixture job after psql_json UPDATE fix", "job_id": job_id}
            snap_running_fresh = _snapshot_student(stu_id, cls_id, job_id)
        else:
            snap_before = _snapshot_student(stu_id, cls_id)
            # Put Job D into REAL RUNNING via advisory lock + Worker stop/start
            lock_proc = _open_advisory_lock_holder(stu_id, cls_id)
            try:
                sub = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3})
                job_id = sub["job_id"]
                deadline = time.time() + 25.0
                while time.time() < deadline:
                    row = _get_job_row(job_id)
                    waiting = psql_json(
                        "aiclassroom_phase6_test",
                        "SELECT pid FROM pg_stat_activity WHERE datname = 'aiclassroom_phase6_test' AND wait_event = 'advisory'",
                    )
                    if row["status"] == "RUNNING" and waiting:
                        break
                    time.sleep(0.4)
                run_cmd(["docker", "stop", "-t", "1", "aiclassroom-ai-worker"])
                _wait_container_stopped("aiclassroom-ai-worker")
            finally:
                _close_advisory_lock_holder(lock_proc)

            run_cmd(["docker", "start", "aiclassroom-ai-worker"])
            _wait_container_healthy("aiclassroom-ai-worker")
            snap_running_fresh = _snapshot_student(stu_id, cls_id, job_id)

        # Controlled DB fixture aging ONLY on Case D job updated_at to test Hangfire >5m sweep explicitly
        _psql_exec(
            "aiclassroom_phase6_test",
            f"UPDATE ai_analysis_jobs SET updated_at = now() - interval '6 minutes' WHERE id = '{job_id}';",
        )
        snap_stale_running = _snapshot_student(stu_id, cls_id, job_id)

        # Step 1 recovery: RUNNING -> PENDING (locked_at cleared)
        row_pending = _wait_job_status(job_id, ("PENDING",), timeout_s=160.0, poll_s=1.5)
        sweep1_utc = _utc_now()
        snap_after_sweep1 = _snapshot_student(stu_id, cls_id, job_id)

        # Step 2 execution: PENDING (>2m) -> dispatch -> FALLBACK
        row_final = _wait_job_status(job_id, ("DONE", "FALLBACK", "FAILED"), timeout_s=180.0, poll_s=1.5)
        sweep2_utc = _utc_now()

    snap_final = _snapshot_student(stu_id, cls_id, job_id)
    hangfire_jobs = psql_json(
        "aiclassroom_phase6_test",
        "SELECT id, statename, invocationdata::text AS invocation, createdat FROM hangfire.job ORDER BY id DESC LIMIT 10",
    )
    logs_after = {
        "api": get_container_logs_since("aiclassroom-api", started_utc, tail=200),
        "ai_service": get_container_logs_since("aiclassroom-ai-service", started_utc, tail=150),
        "ai_worker": get_container_logs_since("aiclassroom-ai-worker", started_utc, tail=150),
    }
    post = _check_safety_gate("Case D post")

    passed = bool(
        snap_stale_running["job"]["status"] == "RUNNING"
        and row_pending["status"] == "PENDING"
        and row_pending["locked_at"] is None
        and snap_after_sweep1["mastery_count"] == 0
        and snap_after_sweep1["learning_paths_count"] == 0
        and row_final["status"] == "FALLBACK"
        and snap_final["mastery_count"] == 3
        and snap_final["learning_paths_count"] == 1
        and snap_final["learning_path_items_count"] == 3
    )
    res = {
        "case": "Case D",
        "title": "RUNNING Job Stuck and Outbox Recovery",
        "started_utc": started_utc,
        "sweep1_pending_utc": sweep1_utc,
        "sweep2_final_utc": sweep2_utc,
        "ended_utc": _utc_now(),
        "student_id": stu_id,
        "class_id": cls_id,
        "job_id": job_id,
        "controlled_db_fixture_note": "Set updated_at = now() - interval '6 minutes' strictly on Case D job_id after Worker crash left real RUNNING row, to verify Hangfire Sweep 1 (RUNNING>5m -> PENDING) and Sweep 2 (PENDING>2m -> FALLBACK) cleanly in two distinct phases.",
        "snapshot_before": snap_before,
        "snapshot_running_fresh": snap_running_fresh,
        "snapshot_stale_running": snap_stale_running,
        "step1_recovery_running_to_pending": row_pending,
        "snapshot_after_sweep1": snap_after_sweep1,
        "step2_execution_pending_to_terminal": row_final,
        "snapshot_final": snap_final,
        "hangfire_recent_jobs": hangfire_jobs,
        "logs_tail": {k: v[-25:] for k, v in logs_after.items()},
        "pre_totals": pre["snapshot"]["test_totals"],
        "post_totals": post["snapshot"]["test_totals"],
        "verdict": "PASS" if passed else "FAIL",
    }
    _save_case("c3_4_5_case_d_results.json", res)
    return res


# =====================================================================
# CASE E — Concurrent Recovery / Duplicate Processing
# =====================================================================
def run_case_e() -> dict[str, Any]:
    pre = _check_safety_gate("Case E pre")
    started_utc = _utc_now()
    internal_token = get_internal_token_in_memory()

    with httpx.Client() as client:
        _, cls_id, join_code, qz_id = _get_lp_class_and_quiz(client)
        stu_id, stu_tok = _ensure_clean_student(client, "phase6_c34_5_case_e@gmail.com", "P6_C34_5_Stu_CaseE", cls_id, join_code)
        snap_before = _snapshot_student(stu_id, cls_id)

        # Pause worker briefly so Job1, Job2, + duplicate dispatch of Job1 hit Redis DB4 simultaneously
        run_cmd(["docker", "stop", "aiclassroom-ai-worker"])
        _wait_container_stopped("aiclassroom-ai-worker")

        sub1 = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3})   # 6/9 correct (T3 wrong)
        sub2 = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3, 4})  # 5/9 correct (T3 + T2 partial wrong)
        job1_id = sub1["job_id"]
        job2_id = sub2["job_id"]

        # Parallel duplicate dispatches of Job1 + Job2 while Worker is starting
        def _dispatch(jid: str) -> int:
            with httpx.Client() as c2:
                r = c2.post(
                    f"{AI_BASE}/internal/jobs/analyze",
                    headers={"X-Service-Token": internal_token},
                    json={"job_id": jid},
                    timeout=10.0,
                )
                return r.status_code

        with ThreadPoolExecutor(max_workers=4) as pool:
            dup_statuses = list(pool.map(_dispatch, [job1_id, job2_id, job1_id, job2_id]))

        queued_len = _redis_db4_llen()
        worker_start_utc = _utc_now()
        run_cmd(["docker", "start", "aiclassroom-ai-worker"])
        _wait_container_healthy("aiclassroom-ai-worker")

        j1_final = _wait_job_status(job1_id, ("DONE", "FALLBACK", "FAILED"), timeout_s=60.0, poll_s=1.0)
        j2_final = _wait_job_status(job2_id, ("DONE", "FALLBACK", "FAILED"), timeout_s=60.0, poll_s=1.0)
        time.sleep(2.0)

    snap_after = _snapshot_student(stu_id, cls_id)

    # Independent BKT math check in Worker against replay_student_class_from_db
    bkt_verify = json.loads(
        run_cmd(
            [
                "docker",
                "exec",
                "aiclassroom-ai-worker",
                "python",
                "-c",
                (
                    "import json; from app.worker import _SessionLocal; "
                    "from app.scoring.replay import replay_student_class_from_db; "
                    f"db = _SessionLocal(); nr, ev = replay_student_class_from_db(db, '{stu_id}', '{cls_id}'); "
                    "print(json.dumps({tid: {'mastery': r.mastery_score, 'attempts': r.total_attempts, 'correct': r.correct_count} for tid, r in sorted(ev.items())})); "
                    "db.close()"
                ),
            ]
        )
    )

    lp_by_job = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT generated_by_job_id, count(*)::int AS cnt FROM learning_paths WHERE generated_by_job_id IN ('{job1_id}', '{job2_id}') GROUP BY generated_by_job_id",
    )
    deadlock_logs = [
        ln for ln in get_container_logs_since("aiclassroom-ai-worker", worker_start_utc, tail=200)
        if "deadlock" in ln.lower() or "traceback" in ln.lower() or "error" in ln.lower()
    ]
    worker_logs = get_container_logs_since("aiclassroom-ai-worker", worker_start_utc, tail=200)
    post = _check_safety_gate("Case E post")

    mastery_matches_replay = all(
        abs(m["mastery_score"] - bkt_verify[m["topic_id"]]["mastery"]) < 1e-6
        and m["total_attempts"] == bkt_verify[m["topic_id"]]["attempts"] == 6
        for m in snap_after["mastery"]
    )
    passed = bool(
        dup_statuses == [202, 202, 202, 202]
        and j1_final["status"] == "FALLBACK"
        and j2_final["status"] == "FALLBACK"
        and snap_after["mastery_count"] == 3
        and mastery_matches_replay
        and all(row["cnt"] == 1 for row in lp_by_job)
        and len(lp_by_job) == 2
        and snap_after["learning_paths_count"] == 2
        and snap_after["learning_path_items_count"] == 6
        and len(deadlock_logs) == 0
    )
    res = {
        "case": "Case E",
        "title": "Concurrent Recovery and Duplicate Processing",
        "started_utc": started_utc,
        "ended_utc": _utc_now(),
        "student_id": stu_id,
        "class_id": cls_id,
        "job1_id": job1_id,
        "job2_id": job2_id,
        "queued_redis_db4_before_start": queued_len,
        "duplicate_dispatch_statuses": dup_statuses,
        "job1_final": j1_final,
        "job2_final": j2_final,
        "lp_by_job_counts": lp_by_job,
        "bkt_replay_verify": bkt_verify,
        "mastery_matches_replay": mastery_matches_replay,
        "deadlock_or_error_logs": deadlock_logs,
        "business_note": "Per current design, idempotency is keyed by generated_by_job_id: 2 distinct attempts/jobs generate 2 DRAFT Learning Paths sequentially via pg_advisory_xact_lock('lp:student:class'), 0 deadlock, 0 duplicate LP per job.",
        "snapshot_before": snap_before,
        "snapshot_after": snap_after,
        "worker_logs_tail": worker_logs[-30:],
        "pre_totals": pre["snapshot"]["test_totals"],
        "post_totals": post["snapshot"]["test_totals"],
        "verdict": "PASS" if passed else "FAIL",
    }
    _save_case("c3_4_5_case_e_results.json", res)
    return res


# =====================================================================
# CASE F — Circuit Breaker / Redis Failure Isolation
# =====================================================================
def run_case_f() -> dict[str, Any]:
    pre = _check_safety_gate("Case F pre")
    started_utc = _utc_now()

    # Snapshot Redis DB3 keys before
    redis_db3_before = json.loads(
        run_cmd(
            [
                "docker",
                "exec",
                "aiclassroom-ai-service",
                "python",
                "-c",
                "import json, os, redis; r = redis.Redis.from_url(os.environ['REDIS_URL'], decode_responses=True); "
                "print(json.dumps({k: r.ttl(k) for k in sorted(r.keys('*'))}))",
            ]
        )
    )

    # F1: Real Redis DB3 CircuitBreaker behavior under isolated test prefix + F2 in-process Redis failure check
    f_script = """
import json, os, redis
from app.llm_provider import CircuitBreaker, LlmProvider, generate_phase3_recommendations_with_retry

r = redis.Redis.from_url(os.environ['REDIS_URL'], decode_responses=True)
live_cb_open = r.get('ai:circuit_breaker:open')
live_cb_failures = r.get('ai:circuit_breaker:failures')

prefix = 'ai:circuit_breaker:p6_casef_test'
r.delete(f'{prefix}:failures', f'{prefix}:open')
cb = CircuitBreaker(r, key_prefix=prefix)

class FailingProvider(LlmProvider):
    def __init__(self):
        self.calls = 0
    def generate_learning_path(self, anonymized_input, feedback=None):
        self.calls += 1
        raise RuntimeError('Simulated Gemini outage for C3.4.5 Case F')

prov = FailingProvider()
anon = {
    'student_id': 'anon_s',
    'subject': 'MATH',
    'topics': [
        {'topic_id': 't1', 'name': 'Co ban', 'mastery': 0.2, 'status': 'GAP', 'confidence': 0.5, 'trend': 0.0, 'top_errors': [], 'prerequisites': []},
    ],
    'root_gaps': ['t1'],
    'available_materials': [],
    'practice_pool': [],
    'recommended_learning_order': ['t1'],
    'prerequisite_edges': [],
}
notes_seq = []
for i in range(6):
    _, _, src, notes = generate_phase3_recommendations_with_retry(
        anonymized_input=anon,
        provider=prov,
        valid_topic_ids={'t1'},
        valid_material_ids=set(),
        valid_practice_set_ids=set(),
        topo_order=['t1'],
        quota_remaining=50,
        circuit_breaker=cb,
        sleep_fn=lambda _: None,
    )
    notes_seq.append({'call': i + 1, 'source': src, 'notes': notes, 'is_open_after': cb.is_open(), 'redis_failures': r.get(f'{prefix}:failures'), 'open_ttl': r.ttl(f'{prefix}:open'), 'provider_calls': prov.calls})

cb.record_success()
after_reset_open = r.get(f'{prefix}:open')
after_reset_failures = r.get(f'{prefix}:failures')

# F2 in-process check: Failing Redis client triggers memory mode fallback cleanly
class BrokenRedis:
    def get(self, k): raise redis.ConnectionError('Simulated DB3 connection drop')
    def incr(self, k): raise redis.ConnectionError('Simulated DB3 connection drop')
    def setex(self, k, t, v): raise redis.ConnectionError('Simulated DB3 connection drop')
    def delete(self, *k): raise redis.ConnectionError('Simulated DB3 connection drop')

mem_cb = CircuitBreaker(BrokenRedis(), key_prefix='ai:circuit_breaker:p6_mem_test')
mem_is_open_0 = mem_cb.is_open()
mem_fails = [mem_cb.record_failure() for _ in range(5)]
mem_is_open_5 = mem_cb.is_open()

print(json.dumps({
    'live_cb_open': live_cb_open,
    'live_cb_failures': live_cb_failures,
    'f1_sequence': notes_seq,
    'after_reset_open': after_reset_open,
    'after_reset_failures': after_reset_failures,
    'f2_inprocess_memory_fallback': {
        'use_memory_mode': mem_cb._use_memory_mode,
        'open_before': mem_is_open_0,
        'failures': mem_fails,
        'open_after_5': mem_is_open_5,
    }
}))
"""
    cb_test = json.loads(run_cmd(["docker", "exec", "aiclassroom-ai-service", "python", "-c", f_script]))

    # Real E2E attempt on Stu_CaseF without Gemini key -> clean FALLBACK_PRE_GUARD
    with httpx.Client() as client:
        _, cls_id, join_code, qz_id = _get_lp_class_and_quiz(client)
        stu_id, stu_tok = _ensure_clean_student(client, "phase6_c34_5_case_f@gmail.com", "P6_C34_5_Stu_CaseF", cls_id, join_code)
        sub = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3})
        job_id = sub["job_id"]
        job_f = _wait_job_status(job_id, ("DONE", "FALLBACK"), timeout_s=25.0, poll_s=0.4)
        snap_f = _snapshot_student(stu_id, cls_id, job_id)

    redis_db3_after = json.loads(
        run_cmd(
            [
                "docker",
                "exec",
                "aiclassroom-ai-service",
                "python",
                "-c",
                "import json, os, redis; r = redis.Redis.from_url(os.environ['REDIS_URL'], decode_responses=True); "
                "print(json.dumps({k: r.ttl(k) for k in sorted(r.keys('*'))}))",
            ]
        )
    )
    post = _check_safety_gate("Case F post")

    seq = cb_test["f1_sequence"]
    f1_pass = bool(
        seq[4]["is_open_after"] is True
        and seq[4]["redis_failures"] == "5"
        and 280 <= seq[4]["open_ttl"] <= 300
        and seq[5]["notes"] == ["FALLBACK_PRE_GUARD"]
        and seq[5]["provider_calls"] == seq[4]["provider_calls"] == 15
        and cb_test["after_reset_open"] is None
        and cb_test["after_reset_failures"] is None
        and job_f["status"] == "FALLBACK"
        and cb_test["f2_inprocess_memory_fallback"]["open_after_5"] is True
    )
    res = {
        "case": "Case F",
        "title": "Circuit Breaker and Redis Failure Isolation",
        "started_utc": started_utc,
        "ended_utc": _utc_now(),
        "redis_db3_keys_before": redis_db3_before,
        "redis_db3_keys_after": redis_db3_after,
        "F1_circuit_breaker_live_redis_db3": cb_test,
        "F1_real_attempt_stu_id": stu_id,
        "F1_real_attempt_job": job_f,
        "F1_real_attempt_snapshot": snap_f,
        "F2_live_docker_redis_db3_cut": "BLOCKED_SHARED_REDIS",
        "F2_blocked_reason": "Shared container aiclassroom-redis serves DB0/DB1/DB2 (aiclassroom) and DB4/DB5 (Celery); stopping or firewalling Redis container globally is prohibited by safety rules.",
        "audit_observation": "CircuitBreaker catches Redis errors cleanly and latches into in-memory mode; however pipeline.py lines 308 & 318 call redis_client.get(...) directly for cache/quota without try/except.",
        "pre_totals": pre["snapshot"]["test_totals"],
        "post_totals": post["snapshot"]["test_totals"],
        "verdict": "PASS WITH LIMITATIONS" if f1_pass else "FAIL",
    }
    _save_case("c3_4_5_case_f_results.json", res)
    return res


# =====================================================================
# CASE G — Retry Exhaustion / Poison Job
# =====================================================================
def run_case_g() -> dict[str, Any]:
    existing_poison_rows = psql_json(
        "aiclassroom_phase6_test",
        "SELECT id FROM classes WHERE name = 'P6_C34_5_Class_Poison' LIMIT 1",
    )
    started_utc = _utc_now()

    with httpx.Client() as client:
        teacher_id, teacher_tok = dev_login(client, "phase6_c34_teacher_a@gmail.com", "P6_C34_Teacher_A", "USER")

        # Lookup existing MATH topics
        math_topics = client.get(
            f"{API_BASE}/api/v1/subjects/{MATH_SUBJECT_ID}/topics",
            headers=auth_headers(teacher_tok),
            timeout=10.0,
        ).json()
        by_slug = {t["slug"]: str(t["id"]) for t in math_topics}
        t1_id = by_slug["p6-topic-1-co-ban"]
        t2_id = by_slug["p6-topic-2-trung-cap"]
        t3_id = by_slug["p6-topic-3-nang-cao"]

        poison_class_name = "P6_C34_5_Class_Poison"
        if existing_poison_rows:
            poison_cls_id = str(existing_poison_rows[0]["id"])
            cls_detail = client.get(
                f"{API_BASE}/api/v1/classes/{poison_cls_id}",
                headers=auth_headers(teacher_tok),
                timeout=10.0,
            ).json()
            join_code = str(cls_detail["joinCode"])
            row_version = int(cls_detail["rowVersion"])
            stu_id, stu_tok = dev_login(client, "phase6_c34_5_case_g@gmail.com", "P6_C34_5_Stu_CaseG", "USER")
            _ensure_joined(client, stu_tok, poison_cls_id, join_code)
            existing_jobs = psql_json(
                "aiclassroom_phase6_test",
                f"SELECT id, attempt_id, status FROM ai_analysis_jobs WHERE student_id = '{stu_id}' ORDER BY created_at DESC LIMIT 1",
            )
            if not existing_jobs or existing_jobs[0]["status"] not in ("PENDING", "RUNNING"):
                raise RuntimeError(f"Expected active PENDING/RUNNING Case G job to resume, got: {existing_jobs}")
            job_id = str(existing_jobs[0]["id"])
            resumed_status = existing_jobs[0]["status"]
            pre = {"snapshot": _snapshot_db_counts(), "resumed": True, "resumed_status": resumed_status}
        else:
            resumed_status = None
            pre = _check_safety_gate("Case G pre")
            cr = client.post(
                f"{API_BASE}/api/v1/classes",
                headers=auth_headers(teacher_tok),
                json={
                    "subjectId": MATH_SUBJECT_ID,
                    "name": poison_class_name,
                    "description": "Isolated poison-job test class for C3.4.5 Case G",
                },
                timeout=10.0,
            )
            cr.raise_for_status()
            poison_cls = cr.json()
            poison_cls_id = str(poison_cls["id"])
            cls_detail = client.get(
                f"{API_BASE}/api/v1/classes/{poison_cls_id}",
                headers=auth_headers(teacher_tok),
                timeout=10.0,
            ).json()
            join_code = str(cls_detail["joinCode"])
            row_version = int(cls_detail["rowVersion"])

            q_ids = [
                _create_single_q(client, teacher_tok, MATH_SUBJECT_ID, t1_id, "[C3.4.5-G] Q1 T1"),
                _create_single_q(client, teacher_tok, MATH_SUBJECT_ID, t2_id, "[C3.4.5-G] Q2 T2"),
                _create_single_q(client, teacher_tok, MATH_SUBJECT_ID, t3_id, "[C3.4.5-G] Q3 T3"),
            ]
            qz_id = _create_published_quiz(client, teacher_tok, poison_cls_id, "[C3.4.5] Case G Poison Quiz", q_ids)
            stu_id, stu_tok = _ensure_clean_student(client, "phase6_c34_5_case_g@gmail.com", "P6_C34_5_Stu_CaseG", poison_cls_id, join_code)

            # Pause worker for 3s to submit cleanly and set controlled DB fixture on isolated poison class settings
            run_cmd(["docker", "stop", "aiclassroom-ai-worker"])
            _wait_container_stopped("aiclassroom-ai-worker")

            sub = _submit_quiz_no_wait(client, stu_tok, qz_id, {3})
            job_id = sub["job_id"]

        qz_rows = client.get(f"{API_BASE}/api/v1/classes/{poison_cls_id}/quizzes", headers=auth_headers(teacher_tok), timeout=10.0).json()
        qz_id = str(qz_rows[0]["id"])
        valid_default_settings = {
            "require_approval": False,
            "allow_late": True,
            "max_violations": 5,
            "auto_submit_on_limit": True,
            "show_result_policy": "IMMEDIATE",
            "show_correct_answers": True,
            "ai_auto_approve": False,
            "ai_daily_quota": 50,
        }
        cls_settings_before = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, settings, row_version FROM classes WHERE id = '{poison_cls_id}'",
        )[0]
        _psql_exec(
            "aiclassroom_phase6_test",
            f"""
            UPDATE classes
            SET settings = jsonb_set(settings, '{{ai_daily_quota}}', '"POISON_NOT_INT"')
            WHERE id = '{poison_cls_id}';
            """,
        )
        cls_settings_poison = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, settings, row_version FROM classes WHERE id = '{poison_cls_id}'",
        )[0]

        cycles: list[dict[str, Any]] = []
        # Cycle 0: Wait for initial or currently pending poison crash at pipeline.py:90 int("POISON_NOT_INT")
        if resumed_status == "RUNNING":
            j0 = _get_job_row(job_id)
            w0 = [ln for ln in get_container_logs_since("aiclassroom-ai-worker", "2026-12-09T05:58:00Z", tail=200) if "ValueError" in ln or "POISON_NOT_INT" in ln or "raised unexpected" in ln]
        elif resumed_status == "PENDING":
            c0_mark = _utc_now()
            deadline = time.time() + 280.0
            while time.time() < deadline:
                cur = _get_job_row(job_id)
                w_logs = get_container_logs_since("aiclassroom-ai-worker", "2026-12-09T05:58:00Z", tail=120)
                if cur["status"] == "RUNNING" and any("POISON_NOT_INT" in ln or "ValueError" in ln for ln in w_logs):
                    break
                time.sleep(1.5)
            j0 = _get_job_row(job_id)
            if j0["status"] != "RUNNING":
                raise TimeoutError(f"Resumed PENDING Case G job did not crash within 280s; last={j0}")
            w0 = [ln for ln in get_container_logs_since("aiclassroom-ai-worker", "2026-12-09T05:58:00Z", tail=200) if "ValueError" in ln or "POISON_NOT_INT" in ln or "raised unexpected" in ln]
        else:
            c0_mark = _utc_now()
            run_cmd(["docker", "start", "aiclassroom-ai-worker"])
            _wait_container_healthy("aiclassroom-ai-worker")
            time.sleep(4.0)
            j0 = _get_job_row(job_id)
            w0 = [ln for ln in get_container_logs_since("aiclassroom-ai-worker", c0_mark, tail=120) if "ValueError" in ln or "POISON_NOT_INT" in ln or job_id in ln or "raised unexpected" in ln]

        cycles.append({
            "cycle": 0,
            "kind": "initial_dispatch_crash",
            "timestamp_utc": _utc_now(),
            "job": j0,
            "worker_error_logs": w0[-10:],
        })

        # Observe 3 consecutive recovery + failure cycles driven by real Hangfire OutboxSweeperJob
        for cyc in range(1, 4):
            # Age ONLY Job G updated_at by 6 minutes (leaving status='RUNNING' & retry_count=0 completely untouched!)
            _psql_exec(
                "aiclassroom_phase6_test",
                f"UPDATE ai_analysis_jobs SET updated_at = now() - interval '6 minutes' WHERE id = '{job_id}';",
            )
            aged_utc = _utc_now()
            pending_row = _wait_job_status(job_id, ("PENDING",), timeout_s=180.0, poll_s=1.5)
            pending_utc = _utc_now()

            # Wait for real Hangfire OutboxSweeperJob Sweep 2 (PENDING > 2m -> dispatch -> Worker RUNNING crash)
            deadline = time.time() + 280.0
            crashed_row = None
            while time.time() < deadline:
                cur = _get_job_row(job_id)
                w_logs = get_container_logs_since("aiclassroom-ai-worker", pending_utc, tail=120)
                if cur["status"] == "RUNNING" and any("POISON_NOT_INT" in ln or "ValueError" in ln for ln in w_logs):
                    crashed_row = cur
                    break
                time.sleep(1.5)
            if crashed_row is None:
                raise TimeoutError(f"Case G Cycle {cyc} did not re-crash in Worker within 280s; last={_get_job_row(job_id)}")

            time.sleep(1.0)
            crashed_row = _get_job_row(job_id)
            cycles.append({
                "cycle": cyc,
                "kind": "outbox_sweeper_recovery_re_crash",
                "aged_utc": aged_utc,
                "pending_observed_utc": pending_utc,
                "pending_row": pending_row,
                "crash_observed_utc": _utc_now(),
                "job_after_crash": crashed_row,
                "worker_error_logs": [
                    ln for ln in get_container_logs_since("aiclassroom-ai-worker", pending_utc, tail=120)
                    if "ValueError" in ln or "POISON_NOT_INT" in ln or job_id in ln or "raised unexpected" in ln
                ][-10:],
            })

        snap_at_infinite_loop_proof = _snapshot_student(stu_id, poison_cls_id, job_id)

        # Clean up ONLY the synthetic class settings via legitimate Teacher PATCH so Worker isn't flooded forever in C3.4.6
        patch_r = client.patch(
            f"{API_BASE}/api/v1/classes/{poison_cls_id}",
            headers=auth_headers(teacher_tok),
            json={
                "name": poison_class_name,
                "description": "Isolated poison-job test class for C3.4.5 Case G (restored after 3-cycle proof)",
                "status": "ACTIVE",
                "settings": valid_default_settings,
                "rowVersion": row_version,
            },
            timeout=10.0,
        )
        patch_r.raise_for_status()

        # Age updated_at by 6m so Job G settles cleanly via real OutboxSweeperJob before finishing C3.4.5
        _psql_exec(
            "aiclassroom_phase6_test",
            f"UPDATE ai_analysis_jobs SET updated_at = now() - interval '6 minutes' WHERE id = '{job_id}';",
        )
        _wait_job_status(job_id, ("PENDING",), timeout_s=180.0, poll_s=1.5)
        settled_job = _wait_job_status(job_id, ("DONE", "FALLBACK"), timeout_s=280.0, poll_s=1.5)

    snap_post_cleanup = _snapshot_student(stu_id, poison_cls_id, job_id)
    post = _check_safety_gate("Case G post")

    loop_reproduced = all(
        c.get("job", c.get("job_after_crash"))["status"] == "RUNNING"
        and c.get("job", c.get("job_after_crash"))["retry_count"] == 0
        and c.get("job", c.get("job_after_crash"))["error_message"] is None
        for c in cycles
    )
    res = {
        "case": "Case G",
        "title": "Retry Exhaustion and Poison Job",
        "started_utc": started_utc,
        "ended_utc": _utc_now(),
        "student_id": stu_id,
        "poison_class_id": poison_cls_id,
        "quiz_id": qz_id,
        "job_id": job_id,
        "controlled_db_fixture_explanation": "Backend ClassService.NormalizeSettingsJson forces ai_daily_quota to integer; therefore setting 'ai_daily_quota': 'POISON_NOT_INT' strictly on isolated P6_C34_5_Class_Poison.settings required a controlled DB update without modifying source code or ai_analysis_jobs.status/retry_count.",
        "class_settings_before": cls_settings_before,
        "class_settings_poison": cls_settings_poison,
        "cycles": cycles,
        "infinite_loop_reproduced_across_3_recoveries": loop_reproduced,
        "snapshot_at_infinite_loop_proof": snap_at_infinite_loop_proof,
        "cleanup_note": "After capturing all 4 crash cycles (Cycle 0..3) proving infinite loop without touching ai_analysis_jobs.status/retry_count, restored P6_C34_5_Class_Poison.settings via Teacher PATCH API so real OutboxSweeperJob could drain Job G cleanly before subsequent checkpoints.",
        "settled_job_after_cleanup": settled_job,
        "snapshot_post_cleanup": snap_post_cleanup,
        "defect": {
            "id": "F-11",
            "severity": "High",
            "component": "OutboxSweeperJob + Celery Worker + pipeline.py",
            "status": "Open",
            "summary": "Unbounded retry / infinite recovery loop on poison job: retry_count stays 0, error_message stays NULL, no MAX_RETRIES -> FAILED transition.",
        } if loop_reproduced else None,
        "pre_totals": pre["snapshot"]["test_totals"],
        "post_totals": post["snapshot"]["test_totals"],
        "verdict": "FAIL",
    }
    _save_case("c3_4_5_case_g_results.json", res)
    return res


def finalize_all() -> dict[str, Any]:
    env = check_runtime_environment()
    post_snap = _snapshot_db_counts()
    git_status = run_cmd(["git", "-C", str(REPO_ROOT), "status", "--short"])
    git_diff = run_cmd(["git", "-C", str(REPO_ROOT), "diff", "--stat"])

    case_files = {
        "Case A": "c3_4_5_case_a_results.json",
        "Case B": "c3_4_5_case_b_results.json",
        "Case C": "c3_4_5_case_c_results.json",
        "Case D": "c3_4_5_case_d_results.json",
        "Case E": "c3_4_5_case_e_results.json",
        "Case F": "c3_4_5_case_f_results.json",
        "Case G": "c3_4_5_case_g_results.json",
    }
    loaded_cases: dict[str, Any] = {}
    for k, fname in case_files.items():
        p = OUT_DIR / fname
        loaded_cases[k] = json.loads(p.read_text(encoding="utf-8")) if p.exists() else {"verdict": "NOT RUN"}

    dup_lps = psql_json(
        "aiclassroom_phase6_test",
        "SELECT generated_by_job_id, count(*)::int AS cnt FROM learning_paths WHERE generated_by_job_id IS NOT NULL GROUP BY generated_by_job_id HAVING count(*) > 1",
    )
    dup_mastery = psql_json(
        "aiclassroom_phase6_test",
        "SELECT student_id, class_id, topic_id, count(*)::int AS cnt FROM student_topic_mastery GROUP BY student_id, class_id, topic_id HAVING count(*) > 1",
    )

    integrity = {
        "timestamp_utc": _utc_now(),
        "old_db_aiclassroom": post_snap["old_db_aiclassroom"],
        "redis_db_keys": env["redis_db_keys"],
        "duplicate_learning_paths_by_job": dup_lps,
        "duplicate_student_topic_mastery": dup_mastery,
        "pending_or_running_jobs_remaining": post_snap["pending_running_jobs"],
        "bkt_runtime": env["bkt_runtime"],
        "bkt_matches_baseline": env["bkt_matches_baseline"],
        "gemini": env["gemini"],
        "git_diff_stat": git_diff,
        "git_status_short": git_status,
    }
    _save_case("c3_4_5_database_integrity.json", integrity)
    _save_case("c3_4_5_postflight_snapshot.json", {"env": env, "db_snapshot": post_snap})

    # Collect container logs tail (stdout + stderr)
    log_sections = []
    for cname in ("aiclassroom-api", "aiclassroom-ai-service", "aiclassroom-ai-worker"):
        tail_txt = subprocess.check_output(
            ["docker", "logs", "--tail", "180", cname],
            stderr=subprocess.STDOUT,
            text=True,
        )
        log_sections.append(f"===== {cname} (last 180 lines) =====\n{tail_txt}\n")
    (OUT_DIR / "c3_4_5_container_logs.txt").write_text("\n".join(log_sections), encoding="utf-8")

    summary = {
        "checkpoint": "C3.4.5",
        "timestamp_utc": _utc_now(),
        "verdicts": {k: v.get("verdict") for k, v in loaded_cases.items()},
        "overall_verdict": "FAIL" if loaded_cases.get("Case G", {}).get("infinite_loop_reproduced_across_3_recoveries") else "PASS WITH LIMITATIONS",
        "overall_reason": "Case A/D recovery & Case E concurrency verified, Case C Celery early-ACK limitation + DB outbox recovery verified, Case F F2 BLOCKED_SHARED_REDIS, Case G infinite poison-job loop reproduced (Defect F-11).",
        "defects_new": [loaded_cases["Case G"]["defect"]] if loaded_cases.get("Case G", {}).get("defect") else [],
        "integrity_ok": bool(len(dup_lps) == 0 and len(dup_mastery) == 0 and len(post_snap["pending_running_jobs"]) == 0 and env["bkt_matches_baseline"]),
    }
    _save_case("c3_4_5_failure_recovery_results.json", summary)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--case", choices=["A", "B", "C", "D", "E", "F", "G"], required=False)
    parser.add_argument("--finalize", action="store_true")
    args = parser.parse_args()

    runners = {
        "A": run_case_a,
        "B": run_case_b,
        "C": run_case_c,
        "D": run_case_d,
        "E": run_case_e,
        "F": run_case_f,
        "G": run_case_g,
    }
    if args.case:
        out = runners[args.case]()
        print(json.dumps({"case": out["case"], "verdict": out["verdict"], "ended_utc": out["ended_utc"]}, ensure_ascii=False, indent=2))
    if args.finalize:
        out = finalize_all()
        print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
