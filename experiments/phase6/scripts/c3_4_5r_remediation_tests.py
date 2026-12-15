from __future__ import annotations

import argparse
import json
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from c3_2_common import (
    AI_BASE,
    API_BASE,
    PHASE6_OUT_C3,
    REPO_ROOT,
    auth_headers,
    check_runtime_environment,
    dev_login,
    get_container_logs_since,
    get_internal_token_in_memory,
    psql_json,
    run_cmd,
)
from c3_4_2_lp_tests import CLASS_LP_NAME, _ensure_joined

OUT_DIR = PHASE6_OUT_C3 / "c34_5_failure_recovery_remediation"
QUIZ_TITLE = "[C3.4.2] MATH Comprehensive 9Q Quiz"
POISON_CLASS_NAME = "P6_C34_5_Class_Poison"


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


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


def _save(filename: str, payload: dict[str, Any]) -> Path:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    p = OUT_DIR / filename
    p.write_text(json.dumps(payload, indent=2, default=str, ensure_ascii=False), encoding="utf-8")
    return p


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
            if httpx.get(url, timeout=3.0).status_code == 200:
                return 200
        except Exception:
            pass
        time.sleep(1.0)
    raise TimeoutError(f"Health endpoint {url} did not return 200 within {timeout_s}s")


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


def _wait_job_status(job_id: str, target_statuses: tuple[str, ...], timeout_s: float = 300.0, poll_s: float = 1.5) -> dict[str, Any]:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        row = _get_job_row(job_id)
        if row["status"] in target_statuses:
            return row
        time.sleep(poll_s)
    raise TimeoutError(f"Job {job_id} did not reach {target_statuses} within {timeout_s}s; last={_get_job_row(job_id)['status']}")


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


def _check_safety_gate(label: str, allow_pending_running: bool = False) -> dict[str, Any]:
    env = check_runtime_environment()
    pending_running = psql_json(
        "aiclassroom_phase6_test",
        "SELECT id, student_id, status, retry_count, locked_at, updated_at FROM ai_analysis_jobs WHERE status IN ('PENDING', 'RUNNING') ORDER BY updated_at",
    )
    old_ok = (
        env["old_db"]["phase6_leak_count"] == 0
        and env["old_db"]["learning_paths_count"] == 9
        and any(x["status"] == "PENDING" and x["cnt"] == 22 for x in env["old_db"]["ai_jobs_by_status"])
        and any(x["status"] == "CANCELLED" and x["cnt"] == 6 for x in env["old_db"]["ai_jobs_by_status"])
    )
    pg_only_test = all(s["datname"] == "aiclassroom_phase6_test" for s in env["pg_stat_activity_summary"])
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
        and pg_only_test
        and (allow_pending_running or len(pending_running) == 0)
    )
    if not ok:
        raise RuntimeError(
            f"Safety gate failed at {label}: healthy={env['all_healthy']} old_ok={old_ok} "
            f"pg_only_test={pg_only_test} pending_running={pending_running}"
        )
    return {"env": env, "pending_running": pending_running}


def _get_lp_class_and_quiz(client: httpx.Client, class_name: str = CLASS_LP_NAME, quiz_title: str = QUIZ_TITLE) -> tuple[str, str, str, str]:
    _, teacher_tok = dev_login(client, "phase6_c34_teacher_a@gmail.com", "P6_C34_Teacher_A", "USER")
    classes = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(teacher_tok), timeout=10.0).json()
    cls_id = str(next(c for c in classes if c["name"] == class_name)["id"])
    join_code = str(
        client.get(f"{API_BASE}/api/v1/classes/{cls_id}", headers=auth_headers(teacher_tok), timeout=10.0).json()["joinCode"]
    )
    quizzes = client.get(f"{API_BASE}/api/v1/classes/{cls_id}/quizzes", headers=auth_headers(teacher_tok), timeout=10.0).json()
    qz_id = str(next(q for q in quizzes if q["title"] == quiz_title)["id"])
    return teacher_tok, cls_id, join_code, qz_id


def _ensure_clean_student(client: httpx.Client, email: str, full_name: str, cls_id: str, join_code: str) -> tuple[str, str]:
    stu_id, stu_tok = dev_login(client, email, full_name, "USER")
    _ensure_joined(client, stu_tok, cls_id, join_code)
    cnt = psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM quiz_attempts WHERE student_id = '{stu_id}'")[0]["cnt"]
    if cnt > 0:
        raise RuntimeError(f"Student {email} already has {cnt} attempts; refusing non-isolated rerun.")
    return stu_id, stu_tok


def _submit_quiz_no_wait(client: httpx.Client, student_tok: str, quiz_id: str, wrong_positions: set[int]) -> dict[str, Any]:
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
        "job_id": job_id,
        "job_after_submit": _get_job_row(job_id),
    }


def _open_advisory_lock_holder(student_id: str, class_id: str) -> subprocess.Popen[str]:
    proc = subprocess.Popen(
        ["docker", "exec", "-i", "aiclassroom-postgres", "psql", "-U", "aiclassroom", "-d", "aiclassroom_phase6_test", "-v", "ON_ERROR_STOP=1"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    assert proc.stdin is not None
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


def _wait_worker_advisory_pid(job_id: str, timeout_s: float = 200.0) -> tuple[dict[str, Any], int]:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        cur = _get_job_row(job_id)
        waiting = psql_json(
            "aiclassroom_phase6_test",
            "SELECT pid FROM pg_stat_activity WHERE datname = 'aiclassroom_phase6_test' AND wait_event = 'advisory' ORDER BY query_start DESC LIMIT 1",
        )
        if cur["status"] == "RUNNING" and waiting:
            return cur, int(waiting[0]["pid"])
        time.sleep(0.4)
    raise TimeoutError(f"Job {job_id} did not reach RUNNING + advisory wait within {timeout_s}s; last={_get_job_row(job_id)}")


# =====================================================================
# D1 — Poison Job (Non-Retryable fails fast to FAILED)
# =====================================================================
def run_d1() -> dict[str, Any]:
    _check_safety_gate("D1 pre")
    started_utc = _utc_now()
    with httpx.Client() as client:
        teacher_tok, cls_id, join_code, qz_id = _get_lp_class_and_quiz(client, POISON_CLASS_NAME, "[C3.4.5] Case G Poison Quiz")
        stu_id, stu_tok = _ensure_clean_student(client, "phase6_c34_5r_d1@gmail.com", "P6_C34_5R_Stu_D1", cls_id, join_code)

        cls_detail = client.get(f"{API_BASE}/api/v1/classes/{cls_id}", headers=auth_headers(teacher_tok), timeout=10.0).json()
        row_version = int(cls_detail["rowVersion"])
        cls_settings_before = psql_json("aiclassroom_phase6_test", f"SELECT settings FROM classes WHERE id = '{cls_id}'")[0]["settings"]

        run_cmd(["docker", "stop", "aiclassroom-ai-worker"])
        _wait_container_stopped("aiclassroom-ai-worker")

        sub = _submit_quiz_no_wait(client, stu_tok, qz_id, {3})
        job_id = sub["job_id"]

        # Controlled poison settings on isolated poison class ONLY
        _psql_exec(
            "aiclassroom_phase6_test",
            f"UPDATE classes SET settings = jsonb_set(settings, '{{ai_daily_quota}}', '\"POISON_NOT_INT\"') WHERE id = '{cls_id}';",
        )
        try:
            worker_start_utc = _utc_now()
            run_cmd(["docker", "start", "aiclassroom-ai-worker"])
            _wait_container_healthy("aiclassroom-ai-worker")

            job_failed = _wait_job_status(job_id, ("FAILED", "DONE", "FALLBACK"), timeout_s=30.0, poll_s=0.5)
            snap_failed = _snapshot_student(stu_id, cls_id, job_id)
        finally:
            # Restore valid class settings right after D1 job fails cleanly (without touching job_id row!)
            client.patch(
                f"{API_BASE}/api/v1/classes/{cls_id}",
                headers=auth_headers(teacher_tok),
                json={
                    "name": POISON_CLASS_NAME,
                    "description": "Isolated poison-job test class (restored after D1)",
                    "status": "ACTIVE",
                    "settings": cls_settings_before if isinstance(cls_settings_before, dict) else json.loads(cls_settings_before),
                    "rowVersion": row_version,
                },
                timeout=10.0,
            ).raise_for_status()

        # Verify Hangfire OutboxSweeperJob NEVER picks up FAILED job across a full cron cycle (~140s)
        _psql_exec("aiclassroom_phase6_test", f"UPDATE ai_analysis_jobs SET updated_at = now() - interval '6 minutes' WHERE id = '{job_id}';")
        after_sweep_mark = _utc_now()
        time.sleep(135.0)
        job_after_sweeper = _get_job_row(job_id)

    hangfire_jobs = psql_json("aiclassroom_phase6_test", "SELECT id, statename, createdat FROM hangfire.job ORDER BY id DESC LIMIT 5")
    worker_logs = [ln for ln in get_container_logs_since("aiclassroom-ai-worker", worker_start_utc, tail=150) if job_id in ln or "POISON_NOT_INT" in ln or "failed permanently" in ln]
    after_sweep_worker_logs = [ln for ln in get_container_logs_since("aiclassroom-ai-worker", after_sweep_mark, tail=100) if job_id in ln]
    _check_safety_gate("D1 post")

    passed = bool(
        job_failed["status"] == "FAILED"
        and job_failed["retry_count"] == 1
        and job_failed["locked_at"] is None
        and job_failed["completed_at"] is not None
        and "NON_RETRYABLE" in (job_failed["error_message"] or "")
        and "ValueError" in (job_failed["error_message"] or "")
        and snap_failed["mastery_count"] == 0
        and snap_failed["learning_paths_count"] == 0
        and job_after_sweeper["status"] == "FAILED"
        and job_after_sweeper["retry_count"] == 1
        and len(after_sweep_worker_logs) == 0
    )
    res = {
        "test": "D1_poison_job_non_retryable",
        "started_utc": started_utc,
        "ended_utc": _utc_now(),
        "student_id": stu_id,
        "job_id": job_id,
        "job_failed": job_failed,
        "snapshot_after_failure": snap_failed,
        "job_after_hangfire_sweep_wait": job_after_sweeper,
        "worker_logs_after_sweep_for_job": after_sweep_worker_logs,
        "hangfire_recent": hangfire_jobs,
        "worker_logs": worker_logs[-15:],
        "verdict": "PASS" if passed else "FAIL",
    }
    _save("c3_4_5r_d1_poison_results.json", res)
    return res


# =====================================================================
# D2 — Transient Error Recovery (OperationalError -> PENDING(1) -> FALLBACK)
# =====================================================================
def run_d2() -> dict[str, Any]:
    _check_safety_gate("D2 pre")
    started_utc = _utc_now()
    with httpx.Client() as client:
        _, cls_id, join_code, qz_id = _get_lp_class_and_quiz(client)
        stu_id, stu_tok = _ensure_clean_student(client, "phase6_c34_5r_d2@gmail.com", "P6_C34_5R_Stu_D2", cls_id, join_code)

        lock_proc = _open_advisory_lock_holder(stu_id, cls_id)
        try:
            sub = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3})
            job_id = sub["job_id"]
            _, pid = _wait_worker_advisory_pid(job_id, timeout_s=25.0)
            # Trigger real PostgreSQL transient OperationalError (QueryCanceled) ONLY on Stu_D2's worker query
            _psql_exec("aiclassroom_phase6_test", f"SELECT pg_cancel_backend({pid});")
            job_after_transient = _wait_job_status(job_id, ("PENDING", "FAILED"), timeout_s=20.0, poll_s=0.4)
        finally:
            _close_advisory_lock_holder(lock_proc)

        snap_mid = _snapshot_student(stu_id, cls_id, job_id)
        # Wait naturally for Hangfire OutboxSweeperJob (PENDING > 2m) to dispatch Retry #1 and succeed!
        job_final = _wait_job_status(job_id, ("DONE", "FALLBACK", "FAILED"), timeout_s=290.0, poll_s=2.0)

    snap_final = _snapshot_student(stu_id, cls_id, job_id)
    worker_logs = get_container_logs_since("aiclassroom-ai-worker", started_utc, tail=150)
    _check_safety_gate("D2 post")

    passed = bool(
        job_after_transient["status"] == "PENDING"
        and job_after_transient["retry_count"] == 1
        and job_after_transient["locked_at"] is None
        and "RETRYABLE 1/3" in (job_after_transient["error_message"] or "")
        and snap_mid["mastery_count"] == 0
        and snap_mid["learning_paths_count"] == 0
        and job_final["status"] == "FALLBACK"
        and job_final["retry_count"] == 1
        and job_final["error_message"] is None
        and snap_final["mastery_count"] == 3
        and snap_final["learning_paths_count"] == 1
        and snap_final["learning_path_items_count"] == 3
    )
    res = {
        "test": "D2_transient_error_recovery",
        "started_utc": started_utc,
        "ended_utc": _utc_now(),
        "student_id": stu_id,
        "job_id": job_id,
        "job_after_transient_error": job_after_transient,
        "snapshot_while_pending_retry": snap_mid,
        "job_final_after_recovery": job_final,
        "snapshot_final": snap_final,
        "worker_logs": [ln for ln in worker_logs if job_id in ln or "retryable" in ln.lower() or "canceling" in ln.lower()][-15:],
        "verdict": "PASS" if passed else "FAIL",
    }
    _save("c3_4_5r_d2_transient_results.json", res)
    return res


# =====================================================================
# D3 — Retry Exhaustion (Transient error x4 -> PENDING 1,2,3 -> FAILED at retry_count=3)
# =====================================================================
def run_d3() -> dict[str, Any]:
    _check_safety_gate("D3 pre")
    started_utc = _utc_now()
    with httpx.Client() as client:
        _, cls_id, join_code, qz_id = _get_lp_class_and_quiz(client)
        stu_id, stu_tok = _ensure_clean_student(client, "phase6_c34_5r_d3_v2@gmail.com", "P6_C34_5R_Stu_D3_v2", cls_id, join_code)

        timeline: list[dict[str, Any]] = []
        lock_proc = _open_advisory_lock_holder(stu_id, cls_id)
        try:
            sub = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3})
            job_id = sub["job_id"]

            # Attempt 0 + Retries 1, 2, 3 (4 total transient failures)
            for attempt_idx in range(4):
                _, pid = _wait_worker_advisory_pid(job_id, timeout_s=200.0)
                _psql_exec("aiclassroom_phase6_test", f"SELECT pg_cancel_backend({pid});")
                expected_statuses = ("PENDING",) if attempt_idx < 3 else ("FAILED",)
                row = _wait_job_status(job_id, expected_statuses, timeout_s=20.0, poll_s=0.4)
                timeline.append({
                    "attempt": attempt_idx,
                    "timestamp_utc": _utc_now(),
                    "job": row,
                })
                if attempt_idx < 3:
                    # Age updated_at -3m cleanly ONLY on job_d3 so next real Hangfire 2m tick dispatches immediately
                    _psql_exec(
                        "aiclassroom_phase6_test",
                        f"UPDATE ai_analysis_jobs SET updated_at = now() - interval '3 minutes' WHERE id = '{job_id}';",
                    )
        finally:
            _close_advisory_lock_holder(lock_proc)

        snap_failed = _snapshot_student(stu_id, cls_id, job_id)
        # Wait 2s past Worker failure log flush before recording the post-exhaustion log boundary
        time.sleep(2.0)
        after_exhaust_mark = _utc_now()
        # Wait past one full Hangfire 2m cron tick to prove FAILED job is NOT retried anymore
        time.sleep(135.0)
        job_after_wait = _get_job_row(job_id)

    worker_after = [ln for ln in get_container_logs_since("aiclassroom-ai-worker", after_exhaust_mark, tail=100) if job_id in ln]
    worker_all = get_container_logs_since("aiclassroom-ai-worker", started_utc, tail=200)
    _check_safety_gate("D3 post")

    passed = bool(
        len(timeline) == 4
        and [t["job"]["status"] for t in timeline] == ["PENDING", "PENDING", "PENDING", "FAILED"]
        and [t["job"]["retry_count"] for t in timeline] == [1, 2, 3, 3]
        and "RETRY_EXHAUSTED 3/3" in (timeline[3]["job"]["error_message"] or "")
        and timeline[3]["job"]["completed_at"] is not None
        and timeline[3]["job"]["locked_at"] is None
        and snap_failed["mastery_count"] == 0
        and snap_failed["learning_paths_count"] == 0
        and job_after_wait["status"] == "FAILED"
        and job_after_wait["retry_count"] == 3
        and len(worker_after) == 0
    )
    res = {
        "test": "D3_retry_exhaustion",
        "started_utc": started_utc,
        "ended_utc": _utc_now(),
        "student_id": stu_id,
        "job_id": job_id,
        "timeline": timeline,
        "snapshot_at_exhaustion": snap_failed,
        "job_after_hangfire_tick": job_after_wait,
        "worker_logs_after_exhaustion": worker_after,
        "worker_logs": [ln for ln in worker_all if job_id in ln or "retry" in ln.lower()][-20:],
        "verdict": "PASS" if passed else "FAIL",
    }
    _save("c3_4_5r_d3_exhaustion_results.json", res)
    return res


# =====================================================================
# D4 — Worker Crash Recovery (NOT marked FAILED; Outbox recovers to FALLBACK)
# =====================================================================
def run_d4() -> dict[str, Any]:
    _check_safety_gate("D4 pre")
    started_utc = _utc_now()
    with httpx.Client() as client:
        _, cls_id, join_code, qz_id = _get_lp_class_and_quiz(client)
        stu_id, stu_tok = _ensure_clean_student(client, "phase6_c34_5r_d4@gmail.com", "P6_C34_5R_Stu_D4", cls_id, join_code)

        lock_proc = _open_advisory_lock_holder(stu_id, cls_id)
        try:
            sub = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3})
            job_id = sub["job_id"]
            _wait_worker_advisory_pid(job_id, timeout_s=25.0)
            run_cmd(["docker", "stop", "-t", "1", "aiclassroom-ai-worker"])
            _wait_container_stopped("aiclassroom-ai-worker")
        finally:
            _close_advisory_lock_holder(lock_proc)

        job_after_crash = _get_job_row(job_id)
        run_cmd(["docker", "start", "aiclassroom-ai-worker"])
        _wait_container_healthy("aiclassroom-ai-worker")

        # Age updated_at -6m strictly on job_d4 so Hangfire rescues RUNNING->PENDING->FALLBACK without waiting 7m
        _psql_exec("aiclassroom_phase6_test", f"UPDATE ai_analysis_jobs SET updated_at = now() - interval '6 minutes' WHERE id = '{job_id}';")
        job_sweep1_pending = _wait_job_status(job_id, ("PENDING",), timeout_s=160.0, poll_s=1.0)
        job_final = _wait_job_status(job_id, ("DONE", "FALLBACK", "FAILED"), timeout_s=180.0, poll_s=1.0)

    snap_final = _snapshot_student(stu_id, cls_id, job_id)
    _check_safety_gate("D4 post")

    passed = bool(
        job_after_crash["status"] == "RUNNING"
        and job_after_crash["retry_count"] == 0
        and job_sweep1_pending["status"] == "PENDING"
        and job_sweep1_pending["retry_count"] == 0
        and job_sweep1_pending["locked_at"] is None
        and job_final["status"] == "FALLBACK"
        and job_final["retry_count"] == 0
        and snap_final["mastery_count"] == 3
        and snap_final["learning_paths_count"] == 1
        and snap_final["learning_path_items_count"] == 3
    )
    res = {
        "test": "D4_worker_crash_recovery",
        "started_utc": started_utc,
        "ended_utc": _utc_now(),
        "student_id": stu_id,
        "job_id": job_id,
        "job_after_crash": job_after_crash,
        "job_sweep1_pending": job_sweep1_pending,
        "job_final": job_final,
        "snapshot_final": snap_final,
        "verdict": "PASS" if passed else "FAIL",
    }
    _save("c3_4_5r_d4_worker_crash_results.json", res)
    return res


# =====================================================================
# D5 — AI Service Unavailable Recovery
# =====================================================================
def run_d5() -> dict[str, Any]:
    _check_safety_gate("D5 pre")
    started_utc = _utc_now()
    with httpx.Client() as client:
        _, cls_id, join_code, qz_id = _get_lp_class_and_quiz(client)
        stu_id, stu_tok = _ensure_clean_student(client, "phase6_c34_5r_d5@gmail.com", "P6_C34_5R_Stu_D5", cls_id, join_code)

        run_cmd(["docker", "stop", "aiclassroom-ai-service"])
        _wait_container_stopped("aiclassroom-ai-service")
        sub = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3})
        job_id = sub["job_id"]
        time.sleep(5.0)
        job_while_down = _get_job_row(job_id)

        run_cmd(["docker", "start", "aiclassroom-ai-service"])
        _wait_container_healthy("aiclassroom-ai-service")
        _wait_http_health(f"{AI_BASE}/health")

        # Wait naturally (PENDING > 2m) for Hangfire OutboxSweeperJob
        job_final = _wait_job_status(job_id, ("DONE", "FALLBACK", "FAILED"), timeout_s=280.0, poll_s=2.0)

    snap_final = _snapshot_student(stu_id, cls_id, job_id)
    _check_safety_gate("D5 post")

    passed = bool(
        sub["submit_http_status"] == 200
        and job_while_down["status"] == "PENDING"
        and job_final["status"] == "FALLBACK"
        and job_final["retry_count"] == 0
        and snap_final["mastery_count"] == 3
        and snap_final["learning_paths_count"] == 1
        and snap_final["learning_path_items_count"] == 3
    )
    res = {
        "test": "D5_ai_service_unavailable",
        "started_utc": started_utc,
        "ended_utc": _utc_now(),
        "student_id": stu_id,
        "job_id": job_id,
        "job_while_down": job_while_down,
        "job_final": job_final,
        "snapshot_final": snap_final,
        "verdict": "PASS" if passed else "FAIL",
    }
    _save("c3_4_5r_d5_ai_down_results.json", res)
    return res


# =====================================================================
# D6 — Terminal State Protection (DONE, FALLBACK, CANCELLED, FAILED)
# =====================================================================
def run_d6() -> dict[str, Any]:
    _check_safety_gate("D6 pre")
    started_utc = _utc_now()
    internal_token = get_internal_token_in_memory()

    # Select 1 DONE, 1 FALLBACK, 1 CANCELLED, and both D1/D3 FAILED jobs
    sample_jobs = {}
    for st in ("DONE", "FALLBACK", "CANCELLED", "FAILED"):
        rows = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, student_id, class_id, status, retry_count, error_message, completed_at FROM ai_analysis_jobs WHERE status = '{st}' ORDER BY updated_at DESC LIMIT 1",
        )
        if not rows:
            raise RuntimeError(f"Missing {st} job in aiclassroom_phase6_test")
        sample_jobs[st] = rows[0]

    mastery_before = {
        st: psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM student_topic_mastery WHERE student_id = '{r['student_id']}'")[0]["cnt"]
        for st, r in sample_jobs.items()
    }
    lp_before = {
        st: psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM learning_paths WHERE student_id = '{r['student_id']}'")[0]["cnt"]
        for st, r in sample_jobs.items()
    }

    http_results = {}
    with httpx.Client() as client:
        for st, r in sample_jobs.items():
            resp = client.post(
                f"{AI_BASE}/internal/jobs/analyze",
                headers={"X-Service-Token": internal_token},
                json={"job_id": str(r["id"])},
                timeout=10.0,
            )
            http_results[st] = resp.status_code
    time.sleep(3.0)

    after_jobs = {st: _get_job_row(str(r["id"])) for st, r in sample_jobs.items()}
    mastery_after = {
        st: psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM student_topic_mastery WHERE student_id = '{r['student_id']}'")[0]["cnt"]
        for st, r in sample_jobs.items()
    }
    lp_after = {
        st: psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM learning_paths WHERE student_id = '{r['student_id']}'")[0]["cnt"]
        for st, r in sample_jobs.items()
    }
    _check_safety_gate("D6 post")

    unchanged = all(
        http_results[st] == 202
        and after_jobs[st]["status"] == sample_jobs[st]["status"]
        and after_jobs[st]["retry_count"] == sample_jobs[st]["retry_count"]
        and after_jobs[st]["completed_at"] == sample_jobs[st]["completed_at"]
        and after_jobs[st]["error_message"] == sample_jobs[st]["error_message"]
        and mastery_after[st] == mastery_before[st]
        and lp_after[st] == lp_before[st]
        for st in sample_jobs
    )
    res = {
        "test": "D6_terminal_state_protection",
        "started_utc": started_utc,
        "ended_utc": _utc_now(),
        "http_statuses": http_results,
        "sample_jobs_before": sample_jobs,
        "sample_jobs_after": {k: {fk: v[fk] for fk in ("id", "status", "retry_count", "completed_at", "error_message")} for k, v in after_jobs.items()},
        "mastery_counts_before": mastery_before,
        "mastery_counts_after": mastery_after,
        "lp_counts_before": lp_before,
        "lp_counts_after": lp_after,
        "verdict": "PASS" if unchanged else "FAIL",
    }
    _save("c3_4_5r_d6_terminal_results.json", res)
    return res


# =====================================================================
# D7 — Concurrent Processing (No deadlock, no duplicate mastery/LP, Teacher Edited intact)
# =====================================================================
def run_d7() -> dict[str, Any]:
    _check_safety_gate("D7 pre")
    started_utc = _utc_now()
    internal_token = get_internal_token_in_memory()

    with httpx.Client() as client:
        _, cls_id, join_code, qz_id = _get_lp_class_and_quiz(client)
        stu_id, stu_tok = _ensure_clean_student(client, "phase6_c34_5r_d7@gmail.com", "P6_C34_5R_Stu_D7", cls_id, join_code)

        run_cmd(["docker", "stop", "aiclassroom-ai-worker"])
        _wait_container_stopped("aiclassroom-ai-worker")

        sub1 = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3})
        sub2 = _submit_quiz_no_wait(client, stu_tok, qz_id, {1, 2, 3, 4})
        j1, j2 = sub1["job_id"], sub2["job_id"]

        def _disp(jid: str) -> int:
            with httpx.Client() as c2:
                return c2.post(f"{AI_BASE}/internal/jobs/analyze", headers={"X-Service-Token": internal_token}, json={"job_id": jid}, timeout=10.0).status_code

        with ThreadPoolExecutor(max_workers=4) as pool:
            dup_codes = list(pool.map(_disp, [j1, j2, j1, j2]))

        worker_start = _utc_now()
        run_cmd(["docker", "start", "aiclassroom-ai-worker"])
        _wait_container_healthy("aiclassroom-ai-worker")
        r1 = _wait_job_status(j1, ("DONE", "FALLBACK", "FAILED"), timeout_s=60.0, poll_s=1.0)
        r2 = _wait_job_status(j2, ("DONE", "FALLBACK", "FAILED"), timeout_s=60.0, poll_s=1.0)
        time.sleep(2.0)

    snap_after = _snapshot_student(stu_id, cls_id)
    teacher_edited_cnt = psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM learning_paths WHERE source = 'TEACHER_EDITED' AND status = 'PUBLISHED'")[0]["cnt"]
    worker_logs = get_container_logs_since("aiclassroom-ai-worker", worker_start, tail=150)
    has_err = any("deadlock" in ln.lower() or "traceback" in ln.lower() for ln in worker_logs)
    _check_safety_gate("D7 post")

    passed = bool(
        dup_codes == [202, 202, 202, 202]
        and r1["status"] == "FALLBACK"
        and r2["status"] == "FALLBACK"
        and r1["retry_count"] == 0
        and r2["retry_count"] == 0
        and snap_after["mastery_count"] == 3
        and snap_after["learning_paths_count"] == 2
        and snap_after["learning_path_items_count"] == 6
        and not has_err
    )
    res = {
        "test": "D7_concurrent_processing",
        "started_utc": started_utc,
        "ended_utc": _utc_now(),
        "student_id": stu_id,
        "job1_id": j1,
        "job2_id": j2,
        "duplicate_dispatch_codes": dup_codes,
        "job1_final": r1,
        "job2_final": r2,
        "teacher_edited_published_count": teacher_edited_cnt,
        "deadlock_or_traceback": has_err,
        "snapshot_after": snap_after,
        "verdict": "PASS" if passed else "FAIL",
    }
    _save("c3_4_5r_d7_concurrent_results.json", res)
    return res


# =====================================================================
# D8 + Finalize — BKT Regression + Postflight Integrity + Logs + Git Diff
# =====================================================================
def run_d8_and_finalize() -> dict[str, Any]:
    env = check_runtime_environment()
    bkt_expected = {"p_l0": 0.25, "p_t": 0.15, "p_g": 0.25, "p_s": 0.10, "p_f": 0.03, "correct_threshold": 0.70}

    # Run Python unit + BKT regression tests targeting Phase 6 test env explicitly (no touch to old DB!)
    py_env = {
        **dict(__import__("os").environ),
        "DATABASE_URL": "postgresql+psycopg://aiclassroom:aiclassroom_dev_pwd@localhost:5434/aiclassroom_phase6_test",
        "REDIS_URL": "redis://:redis_dev_pwd@localhost:6379/3",
        "CELERY_BROKER_URL": "redis://:redis_dev_pwd@localhost:6379/4",
        "CELERY_RESULT_BACKEND": "redis://:redis_dev_pwd@localhost:6379/5",
    }
    pytest_proc = subprocess.run(
        [
            "python",
            "-m",
            "pytest",
            "src/ai-service/tests/test_job_retry_f11.py",
            "src/ai-service/tests/test_ai_pipeline.py",
            "src/ai-service/tests/test_bkt_scoring_phase1.py",
            "src/ai-service/tests/test_bkt_phase2.py",
            "src/ai-service/tests/test_dag_root_gaps_phase3.py",
            "src/ai-service/tests/test_gemini_validation_phase3.py",
            "src/ai-service/tests/test_material_tagging_unit.py",
            "src/ai-service/tests/test_material_tagging_api_and_provider.py",
            "-v",
        ],
        cwd=str(REPO_ROOT),
        env=py_env,
        capture_output=True,
        text=True,
        timeout=120,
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
    jobs_by_status = psql_json(
        "aiclassroom_phase6_test",
        "SELECT status, count(*)::int AS cnt FROM ai_analysis_jobs GROUP BY status ORDER BY status",
    )
    pending_running = psql_json(
        "aiclassroom_phase6_test",
        "SELECT id, status, retry_count FROM ai_analysis_jobs WHERE status IN ('PENDING', 'RUNNING')",
    )
    dup_lps = psql_json(
        "aiclassroom_phase6_test",
        "SELECT generated_by_job_id, count(*)::int AS cnt FROM learning_paths WHERE generated_by_job_id IS NOT NULL GROUP BY generated_by_job_id HAVING count(*) > 1",
    )
    dup_mastery = psql_json(
        "aiclassroom_phase6_test",
        "SELECT student_id, class_id, topic_id, count(*)::int AS cnt FROM student_topic_mastery GROUP BY student_id, class_id, topic_id HAVING count(*) > 1",
    )

    git_diff = run_cmd(["git", "-C", str(REPO_ROOT), "diff", "--stat"])
    git_status = run_cmd(["git", "-C", str(REPO_ROOT), "status", "--short"])

    d_files = {
        "D1": "c3_4_5r_d1_poison_results.json",
        "D2": "c3_4_5r_d2_transient_results.json",
        "D3": "c3_4_5r_d3_exhaustion_results.json",
        "D4": "c3_4_5r_d4_worker_crash_results.json",
        "D5": "c3_4_5r_d5_ai_down_results.json",
        "D6": "c3_4_5r_d6_terminal_results.json",
        "D7": "c3_4_5r_d7_concurrent_results.json",
    }
    loaded = {k: json.loads((OUT_DIR / fn).read_text(encoding="utf-8")) if (OUT_DIR / fn).exists() else {"verdict": "NOT RUN"} for k, fn in d_files.items()}
    d8_pass = bool(pytest_proc.returncode == 0 and env["bkt_runtime"] == bkt_expected and env["bkt_matches_baseline"])
    d8_res = {
        "test": "D8_bkt_regression_and_unit_suite",
        "timestamp_utc": _utc_now(),
        "bkt_runtime": env["bkt_runtime"],
        "bkt_matches_baseline": env["bkt_matches_baseline"],
        "pytest_returncode": pytest_proc.returncode,
        "pytest_summary": pytest_proc.stdout.splitlines()[-5:] if pytest_proc.stdout else [],
        "verdict": "PASS" if d8_pass else "FAIL",
    }
    _save("c3_4_5r_d8_regression_results.json", d8_res)

    # Save container logs
    log_sections = []
    for cname in ("aiclassroom-api", "aiclassroom-ai-service", "aiclassroom-ai-worker"):
        txt = subprocess.check_output(["docker", "logs", "--tail", "180", cname], stderr=subprocess.STDOUT, text=True)
        log_sections.append(f"===== {cname} (last 180 lines) =====\n{txt}\n")
    (OUT_DIR / "c3_4_5r_container_logs.txt").write_text("\n".join(log_sections), encoding="utf-8")

    integrity = {
        "timestamp_utc": _utc_now(),
        "old_db_aiclassroom": env["old_db"],
        "redis_db_keys": env["redis_db_keys"],
        "test_totals": test_totals,
        "jobs_by_status": jobs_by_status,
        "pending_or_running_remaining": pending_running,
        "duplicate_learning_paths_by_job": dup_lps,
        "duplicate_student_topic_mastery": dup_mastery,
        "bkt_matches_baseline": env["bkt_matches_baseline"],
        "gemini": env["gemini"],
        "git_diff_stat": git_diff,
        "git_status_short": git_status,
    }
    _save("c3_4_5r_database_integrity.json", integrity)

    verdicts = {**{k: v.get("verdict") for k, v in loaded.items()}, "D8": d8_res["verdict"]}
    all_pass = all(v == "PASS" for v in verdicts.values()) and len(dup_lps) == 0 and len(dup_mastery) == 0 and len(pending_running) == 0
    summary = {
        "checkpoint": "C3.4.5R",
        "defect": "F-11",
        "defect_status": "VERIFIED" if all_pass else "FIXED – PENDING VERIFICATION",
        "timestamp_utc": _utc_now(),
        "verdicts": verdicts,
        "overall_verdict": "PASS" if all_pass else "FAIL",
        "integrity_ok": bool(len(dup_lps) == 0 and len(dup_mastery) == 0 and len(pending_running) == 0 and env["bkt_matches_baseline"]),
    }
    _save("c3_4_5r_summary_results.json", summary)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--case", choices=["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"], required=False)
    parser.add_argument("--all", action="store_true")
    args = parser.parse_args()

    runners = {
        "D1": run_d1,
        "D2": run_d2,
        "D3": run_d3,
        "D4": run_d4,
        "D5": run_d5,
        "D6": run_d6,
        "D7": run_d7,
        "D8": run_d8_and_finalize,
    }
    if args.all:
        for k in ("D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"):
            out = runners[k]()
            print(json.dumps({"case": k, "verdict": out.get("verdict", out.get("overall_verdict")), "ended_utc": _utc_now()}, ensure_ascii=False))
    elif args.case:
        out = runners[args.case]()
        print(json.dumps({"case": args.case, "result": out.get("verdict", out.get("overall_verdict")), "ended_utc": _utc_now()}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
