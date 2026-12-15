from __future__ import annotations

import json
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any

import httpx

from c3_2_common import (
    AI_BASE,
    API_BASE,
    PHASE6_OUT_C3,
    auth_headers,
    check_runtime_environment,
    dev_login,
    get_container_logs_since,
    get_internal_token_in_memory,
    psql_json,
    run_cmd,
)
from c3_4_2_lp_tests import CLASS_LP_NAME, _ensure_joined, _submit_quiz_and_wait


def _snapshot_student(student_id: str, class_id: str, job_id: str | None = None) -> dict[str, Any]:
    mastery = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT topic_id, mastery_score, confidence_level, total_attempts, correct_count FROM student_topic_mastery WHERE student_id = '{student_id}' AND class_id = '{class_id}' ORDER BY topic_id",
    )
    lps = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id, status, generated_by_job_id, row_version FROM learning_paths WHERE student_id = '{student_id}' AND class_id = '{class_id}' ORDER BY created_at",
    )
    items_cnt = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT count(*) AS cnt FROM learning_path_items lpi JOIN learning_paths lp ON lp.id = lpi.learning_path_id WHERE lp.student_id = '{student_id}' AND lp.class_id = '{class_id}'",
    )[0]["cnt"]
    job = (
        psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, status, retry_count, completed_at FROM ai_analysis_jobs WHERE id = '{job_id}'",
        )[0]
        if job_id
        else None
    )
    return {"mastery": mastery, "lps": lps, "items_count": items_cnt, "job": job}


def _wait_job_done(job_id: str, timeout_s: float = 20.0) -> dict[str, Any]:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        rows = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, status, retry_count, completed_at FROM ai_analysis_jobs WHERE id = '{job_id}'",
        )
        if rows and rows[0]["status"] in ("DONE", "FALLBACK", "FAILED", "CANCELLED"):
            return rows[0]
        time.sleep(0.4)
    raise TimeoutError(f"Job {job_id} did not finish within {timeout_s}s")


def main() -> None:
    out_dir = PHASE6_OUT_C3 / "c34_4_idempotency"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "c3_4_4_idempotency_results.json"

    internal_token = get_internal_token_in_memory()

    with httpx.Client() as client:
        _, teacher_tok = dev_login(client, "phase6_c34_teacher_a@gmail.com", "P6_C34_Teacher_A", "USER")
        classes = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(teacher_tok), timeout=10.0).json()
        cls_lp_id = str(next(c for c in classes if c["name"] == CLASS_LP_NAME)["id"])
        cls_lp_code = str(
            client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}", headers=auth_headers(teacher_tok), timeout=10.0).json()["joinCode"]
        )
        quizzes = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/quizzes", headers=auth_headers(teacher_tok), timeout=10.0).json()
        qz_id = str(next(q for q in quizzes if q["title"] == "[C3.4.2] MATH Comprehensive 9Q Quiz")["id"])

        # Dedicated students for C3.4.4
        sa_id, sa_tok = dev_login(client, "phase6_c34_idemp_a@gmail.com", "P6_C34_Stu_Idemp_A", "USER")
        sc_id, sc_tok = dev_login(client, "phase6_c34_idemp_c@gmail.com", "P6_C34_Stu_Idemp_C", "USER")
        sd_id, sd_tok = dev_login(client, "phase6_c34_idemp_d@gmail.com", "P6_C34_Stu_Idemp_D", "USER")
        se_id, se_tok = dev_login(client, "phase6_c34_idemp_e@gmail.com", "P6_C34_Stu_Idemp_E", "USER")
        sf_id, sf_tok = dev_login(client, "phase6_c34_idemp_f@gmail.com", "P6_C34_Stu_Idemp_F", "USER")

        for tok in (sa_tok, sc_tok, sd_tok, se_tok, sf_tok):
            _ensure_joined(client, tok, cls_lp_id, cls_lp_code)

        existing = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT count(*) AS cnt FROM quiz_attempts WHERE student_id IN ('{sa_id}', '{sc_id}', '{sd_id}', '{se_id}', '{sf_id}')",
        )[0]["cnt"]
        if existing > 0:
            raise RuntimeError("C3.4.4 students already have attempts; refusing duplicate run.")

        cases: dict[str, Any] = {}

        # Setup A (FALLBACK job) -> Case A (Sequential 3x) & Case B (Concurrent 4x)
        sub_a = _submit_quiz_and_wait(client, sa_tok, qz_id, {1, 2, 3})
        job_a_id = str(sub_a["job"]["id"])
        snap_a_before = _snapshot_student(sa_id, cls_lp_id, job_a_id)

        # Case A: Sequential duplicate 3 times
        seq_statuses = []
        for _ in range(3):
            r = client.post(
                f"{AI_BASE}/internal/jobs/analyze",
                headers={"X-Service-Token": internal_token},
                json={"job_id": job_a_id},
                timeout=10.0,
            )
            seq_statuses.append(r.status_code)
            time.sleep(0.8)
        time.sleep(1.5)
        snap_a_after_seq = _snapshot_student(sa_id, cls_lp_id, job_a_id)
        cases["Case_A_sequential_duplicate_3x"] = {
            "job_id": job_a_id,
            "http_statuses": seq_statuses,
            "before": snap_a_before,
            "after": snap_a_after_seq,
            "pass": (
                seq_statuses == [202, 202, 202]
                and snap_a_before == snap_a_after_seq
                and len(snap_a_after_seq["lps"]) == 1
                and snap_a_after_seq["items_count"] == 3
            ),
        }

        # Case B: Concurrent duplicate (4 parallel dispatches on same job_id)
        since_b = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

        def _dispatch(jid: str) -> int:
            with httpx.Client() as c2:
                return c2.post(
                    f"{AI_BASE}/internal/jobs/analyze",
                    headers={"X-Service-Token": internal_token},
                    json={"job_id": jid},
                    timeout=10.0,
                ).status_code

        with ThreadPoolExecutor(max_workers=4) as pool:
            conc_b_statuses = list(pool.map(_dispatch, [job_a_id] * 4))
        time.sleep(2.5)
        snap_a_after_conc = _snapshot_student(sa_id, cls_lp_id, job_a_id)
        logs_b = get_container_logs_since("aiclassroom-ai-worker", since_b, tail=80)
        cases["Case_B_concurrent_duplicate_4x"] = {
            "job_id": job_a_id,
            "http_statuses": conc_b_statuses,
            "before": snap_a_after_seq,
            "after": snap_a_after_conc,
            "worker_errors": [l for l in logs_b if "error" in l.lower() or "traceback" in l.lower() or "deadlock" in l.lower()],
            "pass": (
                conc_b_statuses == [202, 202, 202, 202]
                and snap_a_after_seq == snap_a_after_conc
                and not any("traceback" in l.lower() or "deadlock" in l.lower() for l in logs_b)
            ),
        }

        # Case C: Different job_ids referencing the SAME attempt_id (controlled fixture row for Stu_Idemp_C)
        sub_c = _submit_quiz_and_wait(client, sc_tok, qz_id, {1, 2, 3})
        att_c_id = str(sub_c["attempt_id"])
        job_c1_id = str(sub_c["job"]["id"])
        snap_c_before = _snapshot_student(sc_id, cls_lp_id)
        job_c2_id = str(uuid.uuid4())
        run_cmd(
            [
                "docker",
                "exec",
                "aiclassroom-postgres",
                "psql",
                "-U",
                "aiclassroom",
                "-d",
                "aiclassroom_phase6_test",
                "-c",
                (
                    "INSERT INTO ai_analysis_jobs (id, student_id, class_id, attempt_id, job_type, status, payload, created_at, updated_at) "
                    f"VALUES ('{job_c2_id}', '{sc_id}', '{cls_lp_id}', '{att_c_id}', 'PATH_RECOMMENDATION', 'PENDING', '{{\"fixture\":\"P6_C34_CaseC\"}}'::jsonb, now(), now());"
                ),
            ]
        )
        r_c2 = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": internal_token},
            json={"job_id": job_c2_id},
            timeout=10.0,
        )
        job_c2_done = _wait_job_done(job_c2_id)
        snap_c_after = _snapshot_student(sc_id, cls_lp_id)
        cases["Case_C_different_jobs_same_attempt"] = {
            "attempt_id": att_c_id,
            "job_c1_id": job_c1_id,
            "job_c2_id": job_c2_id,
            "dispatch_c2_http": r_c2.status_code,
            "job_c2_final": job_c2_done,
            "mastery_unchanged": snap_c_before["mastery"] == snap_c_after["mastery"],
            "lps_after": snap_c_after["lps"],
            "pass": (
                r_c2.status_code == 202
                and job_c2_done["status"] == "FALLBACK"
                and snap_c_before["mastery"] == snap_c_after["mastery"]
                and len(snap_c_after["lps"]) == 2
                and {lp["generated_by_job_id"] for lp in snap_c_after["lps"]} == {job_c1_id, job_c2_id}
            ),
        }

        # Case D: Different jobs, same (student, class) -> 2 attempts + publish lifecycle & uq_learning_path_published check
        sub_d1 = _submit_quiz_and_wait(client, sd_tok, qz_id, {1, 2, 3})
        sub_d2 = _submit_quiz_and_wait(client, sd_tok, qz_id, {1, 2, 3})
        lp_d1_id = sub_d1["learning_path"]["id"]
        lp_d2_id = sub_d2["learning_path"]["id"]
        client.post(f"{API_BASE}/api/v1/learning-paths/{lp_d1_id}/publish", headers=auth_headers(teacher_tok), timeout=10.0).raise_for_status()
        client.post(f"{API_BASE}/api/v1/learning-paths/{lp_d2_id}/publish", headers=auth_headers(teacher_tok), timeout=10.0).raise_for_status()
        snap_d = _snapshot_student(sd_id, cls_lp_id)
        pub_d_cnt = sum(1 for lp in snap_d["lps"] if lp["status"] == "PUBLISHED")
        sup_d_cnt = sum(1 for lp in snap_d["lps"] if lp["status"] == "SUPERSEDED")
        cases["Case_D_different_jobs_same_student_class"] = {
            "lps": snap_d["lps"],
            "published_count": pub_d_cnt,
            "superseded_count": sup_d_cnt,
            "pass": (len(snap_d["lps"]) == 2 and lp_d1_id != lp_d2_id and pub_d_cnt == 1 and sup_d_cnt == 1),
        }

        # Case E: Terminal statuses DONE / FALLBACK / CANCELLED re-dispatch
        sub_e_done = _submit_quiz_and_wait(client, se_tok, qz_id, set())  # All right -> job DONE!
        job_e_done_id = str(sub_e_done["job"]["id"])
        snap_e_before = _snapshot_student(se_id, cls_lp_id, job_e_done_id)
        r_e_done = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": internal_token},
            json={"job_id": job_e_done_id},
            timeout=10.0,
        )
        time.sleep(1.5)
        snap_e_after = _snapshot_student(se_id, cls_lp_id, job_e_done_id)

        # Cancelled job from C3.2 fixture (read-only re-dispatch verify? Prompt says don't touch C2/C3.2, so create own SHORT reopen CANCELLED or test own!)
        # Wait: let's reuse existing Cancel Quiz title "[C3.2] Cancel Job Fixture Quiz" NO — prompt says don't reuse C3.2 fixtures! Let's check: we can create a fresh C3.4.4 CANCELLED job via our own teacher/class!
        q_short_r = client.post(
            f"{API_BASE}/api/v1/questions",
            headers=auth_headers(teacher_tok),
            json={
                "subjectId": "11111111-1111-1111-1111-111111111101",
                "type": "SHORT",
                "content": "[P6_C34_Idemp] Cancel Q",
                "explanation": "C3.4.4 cancel fixture",
                "difficulty": 1,
                "acceptedAnswers": ["42"],
                "options": [],
                "topics": [{"topicId": sub_a["items"][0]["topic_id"], "weight": 1.0}],
            },
            timeout=10.0,
        )
        q_short_r.raise_for_status()
        qz_c34_cancel_r = client.post(
            f"{API_BASE}/api/v1/classes/{cls_lp_id}/quizzes",
            headers=auth_headers(teacher_tok),
            json={
                "title": "[C3.4.4] Cancel Fixture Quiz",
                "description": "C3.4.4 Case E CANCELLED job fixture",
                "selectionMode": "MANUAL",
                "questions": [{"questionId": str(q_short_r.json()["id"]), "position": 1, "maxPoints": 10.0}],
                "maxScore": 10.0,
                "durationMinutes": 60,
                "maxAttempts": 2,
                "shuffleQuestions": False,
                "shuffleOptions": False,
            },
            timeout=15.0,
        )
        qz_c34_cancel_r.raise_for_status()
        qz_c34_cancel_id = str(qz_c34_cancel_r.json()["id"])
        client.post(f"{API_BASE}/api/v1/quizzes/{qz_c34_cancel_id}/publish", headers=auth_headers(teacher_tok), timeout=10.0).raise_for_status()

        st_can = client.post(f"{API_BASE}/api/v1/quizzes/{qz_c34_cancel_id}/attempts", headers=auth_headers(se_tok), timeout=15.0).json()
        att_can_id = str(st_can["attemptId"])
        sess_can = st_can.get("sessionToken")
        h_can = {**auth_headers(se_tok), **({"X-Exam-Session": str(sess_can)} if sess_can else {})}
        client.patch(
            f"{API_BASE}/api/v1/attempts/{att_can_id}/answers",
            headers=h_can,
            json={"sessionToken": sess_can, "answers": [{"snapshotId": str(st_can["questions"][0]["id"]), "selectedOptionIds": [], "textAnswer": "not42", "clientSeq": 1}]},
            timeout=10.0,
        ).raise_for_status()
        client.post(f"{API_BASE}/api/v1/attempts/{att_can_id}/submit", headers=auth_headers(se_tok), timeout=15.0).raise_for_status()
        job_can_id = str(psql_json("aiclassroom_phase6_test", f"SELECT id FROM ai_analysis_jobs WHERE attempt_id = '{att_can_id}'")[0]["id"])
        client.post(
            f"{API_BASE}/api/v1/attempts/{att_can_id}/reopen",
            headers=auth_headers(teacher_tok),
            json={"extraMinutes": 120, "reason": "P6_C34.4 Case E CANCELLED fixture"},
            timeout=10.0,
        ).raise_for_status()

        r_e_can = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": internal_token},
            json={"job_id": job_can_id},
            timeout=10.0,
        )
        time.sleep(1.5)
        job_can_after = psql_json("aiclassroom_phase6_test", f"SELECT id, status, completed_at FROM ai_analysis_jobs WHERE id = '{job_can_id}'")[0]
        lps_can_cnt = psql_json("aiclassroom_phase6_test", f"SELECT count(*) AS cnt FROM learning_paths WHERE generated_by_job_id = '{job_can_id}'")[0]["cnt"]

        cases["Case_E_terminal_statuses_DONE_FALLBACK_CANCELLED"] = {
            "DONE_job_id": job_e_done_id,
            "DONE_initial_status": snap_e_before["job"]["status"],
            "DONE_redispatch_http": r_e_done.status_code,
            "DONE_unchanged": snap_e_before == snap_e_after,
            "FALLBACK_unchanged": snap_a_before == snap_a_after_seq,
            "CANCELLED_job_id": job_can_id,
            "CANCELLED_redispatch_http": r_e_can.status_code,
            "CANCELLED_job_after": job_can_after,
            "CANCELLED_lps_created": lps_can_cnt,
            "pass": (
                snap_e_before["job"]["status"] == "DONE"
                and r_e_done.status_code == 202
                and snap_e_before == snap_e_after
                and snap_a_before == snap_a_after_seq
                and r_e_can.status_code == 202
                and job_can_after["status"] == "CANCELLED"
                and job_can_after["completed_at"] is None
                and lps_can_cnt == 0
            ),
        }

        # Case F: Worker concurrency — 2 distinct PENDING jobs for the SAME (sf_id, cls_lp_id) dispatched simultaneously across 2 Celery worker processes!
        sub_f1 = _submit_quiz_and_wait(client, sf_tok, qz_id, {1, 2, 3})
        att_f_id = str(sub_f1["attempt_id"])
        snap_f_before = _snapshot_student(sf_id, cls_lp_id)
        job_f2_id = str(uuid.uuid4())
        job_f3_id = str(uuid.uuid4())
        run_cmd(
            [
                "docker",
                "exec",
                "aiclassroom-postgres",
                "psql",
                "-U",
                "aiclassroom",
                "-d",
                "aiclassroom_phase6_test",
                "-c",
                (
                    "INSERT INTO ai_analysis_jobs (id, student_id, class_id, attempt_id, job_type, status, payload, created_at, updated_at) VALUES "
                    f"('{job_f2_id}', '{sf_id}', '{cls_lp_id}', '{att_f_id}', 'PATH_RECOMMENDATION', 'PENDING', '{{\"fixture\":\"P6_C34_CaseF_2\"}}'::jsonb, now(), now()), "
                    f"('{job_f3_id}', '{sf_id}', '{cls_lp_id}', '{att_f_id}', 'PATH_RECOMMENDATION', 'PENDING', '{{\"fixture\":\"P6_C34_CaseF_3\"}}'::jsonb, now(), now());"
                ),
            ]
        )
        since_f = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        with ThreadPoolExecutor(max_workers=2) as pool:
            conc_f_statuses = list(pool.map(_dispatch, [job_f2_id, job_f3_id]))
        j_f2 = _wait_job_done(job_f2_id)
        j_f3 = _wait_job_done(job_f3_id)
        snap_f_after = _snapshot_student(sf_id, cls_lp_id)
        logs_f = get_container_logs_since("aiclassroom-ai-worker", since_f, tail=80)
        dup_lp_for_f = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT generated_by_job_id, count(*) AS cnt FROM learning_paths WHERE student_id = '{sf_id}' GROUP BY generated_by_job_id HAVING count(*) > 1",
        )
        cases["Case_F_worker_concurrency_same_student"] = {
            "job_f2": j_f2,
            "job_f3": j_f3,
            "http_statuses": conc_f_statuses,
            "mastery_unchanged": snap_f_before["mastery"] == snap_f_after["mastery"],
            "lps_count_after": len(snap_f_after["lps"]),
            "duplicate_lps_by_job": dup_lp_for_f,
            "worker_logs_sample": logs_f,
            "pass": (
                conc_f_statuses == [202, 202]
                and j_f2["status"] == "FALLBACK"
                and j_f3["status"] == "FALLBACK"
                and snap_f_before["mastery"] == snap_f_after["mastery"]
                and len(snap_f_after["lps"]) == 3
                and len(dup_lp_for_f) == 0
                and not any("deadlock" in l.lower() or "traceback" in l.lower() for l in logs_f)
            ),
        }

    env_after = check_runtime_environment()
    dup_lps_global = psql_json(
        "aiclassroom_phase6_test",
        "SELECT generated_by_job_id, count(*) AS cnt FROM learning_paths GROUP BY generated_by_job_id HAVING count(*) > 1",
    )
    all_pass = (
        all(c["pass"] for c in cases.values())
        and len(dup_lps_global) == 0
        and env_after["bkt_matches_baseline"]
        and env_after["old_db"]["phase6_leak_count"] == 0
        and env_after["old_db"]["learning_paths_count"] == 9
        and env_after["redis_db_keys"]["db_0"] == 90
        and env_after["redis_db_keys"]["db_1"] == 3
        and env_after["redis_db_keys"]["db_2"] == 28
        and all(s["datname"] == "aiclassroom_phase6_test" for s in env_after["pg_stat_activity_summary"])
    )

    payload = {
        "checkpoint": "C3.4.4-idempotency",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "test_cases": cases,
        "global_duplicate_lps_by_job": dup_lps_global,
        "isolation_after": env_after,
        "all_pass": all_pass,
    }
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(
        json.dumps(
            {
                "out_path": str(out_path),
                "all_pass": all_pass,
                "verdicts": {k: ("PASS" if v["pass"] else "FAIL") for k, v in cases.items()},
            },
            indent=2,
        )
    )
    if not all_pass:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
