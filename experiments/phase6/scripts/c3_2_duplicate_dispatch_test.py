from __future__ import annotations

import json
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any

import httpx

from c3_2_common import (
    AI_BASE,
    API_BASE,
    MATH_SUBJECT_ID,
    PHASE6_OUT_C3,
    auth_headers,
    dev_login,
    get_container_logs_since,
    get_internal_token_in_memory,
    psql_json,
    run_cmd,
)

C32_CANCEL_STUDENT_EMAIL = "phase6_c32_cancel_test@gmail.com"
C32_CANCEL_STUDENT_NAME = "P6_C32_Cancel_Test"
C32_CANCEL_QUIZ_TITLE = "[C3.2] Cancel Job Fixture Quiz"


def _snapshot_job_state(job_id: str, student_id: str) -> dict[str, Any]:
    job = psql_json(
        "aiclassroom_phase6_test",
        (
            "SELECT id, student_id, class_id, status, retry_count, locked_at, completed_at, fingerprint, result_summary "
            f"FROM ai_analysis_jobs WHERE id = '{job_id}'"
        ),
    )[0]
    lps = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id, status, source, row_version, generated_by_job_id FROM learning_paths WHERE generated_by_job_id = '{job_id}'",
    )
    items_cnt = (
        psql_json(
            "aiclassroom_phase6_test",
            f"SELECT count(*) AS cnt FROM learning_path_items WHERE learning_path_id = '{lps[0]['id']}'",
        )[0]["cnt"]
        if lps
        else 0
    )
    total_student_lps = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT count(*) AS cnt FROM learning_paths WHERE student_id = '{student_id}'",
    )[0]["cnt"]
    mastery = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT topic_id, mastery_score, previous_mastery_score, trend, confidence_level, total_attempts, correct_count FROM student_topic_mastery WHERE student_id = '{student_id}' ORDER BY topic_id",
    )
    return {
        "job": job,
        "lps_for_job": lps,
        "lp_items_for_job_count": items_cnt,
        "total_student_lps": total_student_lps,
        "mastery": mastery,
    }


def _latest_celery_metas(limit: int = 5) -> list[dict[str, Any]]:
    py = (
        "import json, os, redis; "
        "r = redis.Redis.from_url(os.environ['CELERY_RESULT_BACKEND'], decode_responses=True); "
        "keys = r.keys('celery-task-meta-*'); "
        "vals = [json.loads(r.get(k)) for k in keys if r.get(k)]; "
        "vals.sort(key=lambda x: x.get('date_done') or '', reverse=True); "
        f"print(json.dumps(vals[:{limit}]))"
    )
    return json.loads(run_cmd(["docker", "exec", "aiclassroom-ai-service", "python", "-c", py]))


def main() -> None:
    PHASE6_OUT_C3.mkdir(parents=True, exist_ok=True)
    integ_path = PHASE6_OUT_C3 / "c3_2_integration_results.json"
    out_path = PHASE6_OUT_C3 / "c3_2_duplicate_dispatch.json"

    integ_data = json.loads(integ_path.read_text(encoding="utf-8"))
    job_id = str(integ_data["fixture"]["job_id"])
    student_id = str(integ_data["fixture"]["student_id"])
    class_id = str(integ_data["fixture"]["class_id"])
    t1_id = str(integ_data["fixture"]["topic_ids"]["T1"])

    internal_token = get_internal_token_in_memory()
    report: dict[str, Any] = {
        "checkpoint": "C3.2-duplicate-dispatch",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "database": "aiclassroom_phase6_test",
        "target_job_id": job_id,
        "test_cases": {},
    }

    with httpx.Client() as client:
        # TC-3.2-13: Single controlled duplicate dispatch on completed C3.2 job
        before_13 = _snapshot_job_state(job_id, student_id)
        since_13 = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        r13 = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": internal_token},
            json={"job_id": job_id},
            timeout=10.0,
        )
        time.sleep(2.5)
        after_13 = _snapshot_job_state(job_id, student_id)
        worker_logs_13 = get_container_logs_since("aiclassroom-ai-worker", since_13, tail=60)
        metas_13 = _latest_celery_metas(limit=3)

        no_side_effects_13 = (
            before_13["job"]["status"] == after_13["job"]["status"]
            and before_13["job"]["retry_count"] == after_13["job"]["retry_count"]
            and before_13["job"]["completed_at"] == after_13["job"]["completed_at"]
            and len(before_13["lps_for_job"]) == len(after_13["lps_for_job"]) == 1
            and before_13["lp_items_for_job_count"] == after_13["lp_items_for_job_count"] == 3
            and before_13["total_student_lps"] == after_13["total_student_lps"]
            and before_13["mastery"] == after_13["mastery"]
        )
        report["test_cases"]["TC-3.2-13"] = {
            "description": "Duplicate dispatch of same completed Job ID produces zero duplicate LPs/items/mastery",
            "before": before_13,
            "ai_service_http_status": r13.status_code,
            "ai_service_body": r13.json(),
            "after": after_13,
            "worker_logs": worker_logs_13,
            "latest_celery_result": metas_13[0] if metas_13 else None,
            "no_duplicate_side_effects": no_side_effects_13,
            "verdict": "PASS" if (r13.status_code == 202 and no_side_effects_13 and metas_13 and metas_13[0].get("result") == {"status": "FALLBACK"}) else "FAIL",
        }

        # TC-3.2-14: Concurrent duplicate dispatch (2 simultaneous POST /internal/jobs/analyze)
        before_14 = _snapshot_job_state(job_id, student_id)
        since_14 = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

        def _fire(_: int) -> dict[str, Any]:
            with httpx.Client() as c2:
                resp = c2.post(
                    f"{AI_BASE}/internal/jobs/analyze",
                    headers={"X-Service-Token": internal_token},
                    json={"job_id": job_id},
                    timeout=10.0,
                )
                return {"status_code": resp.status_code, "body": resp.json()}

        with ThreadPoolExecutor(max_workers=2) as pool:
            conc_responses = list(pool.map(_fire, [1, 2]))

        time.sleep(3.0)
        after_14 = _snapshot_job_state(job_id, student_id)
        worker_logs_14 = get_container_logs_since("aiclassroom-ai-worker", since_14, tail=80)
        metas_14 = _latest_celery_metas(limit=4)

        no_side_effects_14 = (
            before_14["job"]["status"] == after_14["job"]["status"]
            and len(after_14["lps_for_job"]) == 1
            and after_14["lp_items_for_job_count"] == 3
            and before_14["total_student_lps"] == after_14["total_student_lps"]
            and before_14["mastery"] == after_14["mastery"]
        )
        no_errors_14 = not any("traceback" in l.lower() or "deadlock" in l.lower() for l in worker_logs_14)
        report["test_cases"]["TC-3.2-14"] = {
            "description": "Concurrent duplicate dispatch (2 parallel requests) guarded without deadlock or duplicates",
            "responses": conc_responses,
            "before": before_14,
            "after": after_14,
            "worker_logs": worker_logs_14,
            "latest_celery_results": metas_14[:2],
            "no_duplicate_side_effects": no_side_effects_14,
            "no_deadlock_or_exception": no_errors_14,
            "verdict": "PASS" if (all(r["status_code"] == 202 for r in conc_responses) and no_side_effects_14 and no_errors_14) else "FAIL",
        }

        # TC-3.2-15: Cancelled job fixture via API (SHORT question -> WAITING_MANUAL_GRADING -> ReopenAttempt -> CANCELLED)
        _, teacher_tok = dev_login(client, "phase6_teacher_test@gmail.com", "Phase6 Teacher", "USER")
        cancel_student_id, cancel_student_tok = dev_login(client, C32_CANCEL_STUDENT_EMAIL, C32_CANCEL_STUDENT_NAME, "USER")

        cls_detail = client.get(f"{API_BASE}/api/v1/classes/{class_id}", headers=auth_headers(teacher_tok), timeout=10.0).json()
        join_code = str(cls_detail["joinCode"])
        s_classes = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(cancel_student_tok), timeout=10.0).json()
        if not any(str(c["id"]) == class_id for c in s_classes):
            client.post(
                f"{API_BASE}/api/v1/classes/join",
                headers=auth_headers(cancel_student_tok),
                json={"joinCode": join_code},
                timeout=10.0,
            ).raise_for_status()

        qz_list = client.get(f"{API_BASE}/api/v1/classes/{class_id}/quizzes", headers=auth_headers(teacher_tok), timeout=10.0).json()
        cancel_qz = next((q for q in qz_list if q["title"] == C32_CANCEL_QUIZ_TITLE), None)
        if cancel_qz is None:
            q_short = client.post(
                f"{API_BASE}/api/v1/questions",
                headers=auth_headers(teacher_tok),
                json={
                    "subjectId": MATH_SUBJECT_ID,
                    "type": "SHORT",
                    "content": "[P6_C32_Cancel] Nhap so 42",
                    "explanation": "Cancel fixture short answer question",
                    "difficulty": 1,
                    "acceptedAnswers": ["42"],
                    "options": [],
                    "topics": [{"topicId": t1_id, "weight": 1.0}],
                },
                timeout=10.0,
            )
            q_short.raise_for_status()
            q_short_id = str(q_short.json()["id"])

            qz_c = client.post(
                f"{API_BASE}/api/v1/classes/{class_id}/quizzes",
                headers=auth_headers(teacher_tok),
                json={
                    "title": C32_CANCEL_QUIZ_TITLE,
                    "description": "P6_C32 Cancelled Job Fixture via ReopenAttempt",
                    "selectionMode": "MANUAL",
                    "questions": [{"questionId": q_short_id, "position": 1, "maxPoints": 10.0}],
                    "maxScore": 10.0,
                    "durationMinutes": 30,
                    "maxAttempts": 2,
                    "shuffleQuestions": False,
                    "shuffleOptions": False,
                },
                timeout=15.0,
            )
            qz_c.raise_for_status()
            cancel_qz_id = str(qz_c.json()["id"])
            client.post(f"{API_BASE}/api/v1/quizzes/{cancel_qz_id}/publish", headers=auth_headers(teacher_tok), timeout=10.0).raise_for_status()
        else:
            cancel_qz_id = str(cancel_qz["id"])

        existing_cancel_att = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id FROM quiz_attempts WHERE quiz_id = '{cancel_qz_id}' AND student_id = '{cancel_student_id}'",
        )
        if existing_cancel_att:
            raise RuntimeError("Cancel fixture attempt already exists; refusing duplicate setup.")

        st_c = client.post(
            f"{API_BASE}/api/v1/quizzes/{cancel_qz_id}/attempts",
            headers=auth_headers(cancel_student_tok),
            timeout=15.0,
        )
        st_c.raise_for_status()
        st_c_json = st_c.json()
        cancel_att_id = str(st_c_json["attemptId"])
        cancel_sess = st_c_json.get("sessionToken")
        snap_id = str(st_c_json["questions"][0]["id"])

        save_h = {**auth_headers(cancel_student_tok)}
        if cancel_sess:
            save_h["X-Exam-Session"] = str(cancel_sess)
        client.patch(
            f"{API_BASE}/api/v1/attempts/{cancel_att_id}/answers",
            headers=save_h,
            json={
                "sessionToken": cancel_sess,
                "answers": [{"snapshotId": snap_id, "selectedOptionIds": [], "textAnswer": "khong biet", "clientSeq": 1}],
            },
            timeout=10.0,
        ).raise_for_status()

        sub_c = client.post(
            f"{API_BASE}/api/v1/attempts/{cancel_att_id}/submit",
            headers=auth_headers(cancel_student_tok),
            timeout=15.0,
        )
        sub_c.raise_for_status()

        cancel_job_initial = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, status FROM ai_analysis_jobs WHERE attempt_id = '{cancel_att_id}'",
        )[0]
        cancel_job_id = str(cancel_job_initial["id"])

        # Teacher reopens attempt -> business API cancels job (WAITING_MANUAL_GRADING -> CANCELLED)
        reopen_r = client.post(
            f"{API_BASE}/api/v1/attempts/{cancel_att_id}/reopen",
            headers=auth_headers(teacher_tok),
            json={"extraMinutes": 120, "reason": "P6 C3.2 TC-3.2-15 Cancel Fixture"},
            timeout=15.0,
        )
        reopen_r.raise_for_status()

        cancel_job_before = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, status, completed_at, locked_at FROM ai_analysis_jobs WHERE id = '{cancel_job_id}'",
        )[0]

        since_15 = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        r15 = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": internal_token},
            json={"job_id": cancel_job_id},
            timeout=10.0,
        )
        time.sleep(2.5)
        cancel_job_after = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, status, completed_at, locked_at FROM ai_analysis_jobs WHERE id = '{cancel_job_id}'",
        )[0]
        cancel_lps = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT count(*) AS cnt FROM learning_paths WHERE generated_by_job_id = '{cancel_job_id}'",
        )[0]["cnt"]
        cancel_mastery = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT count(*) AS cnt FROM student_topic_mastery WHERE student_id = '{cancel_student_id}'",
        )[0]["cnt"]
        worker_logs_15 = get_container_logs_since("aiclassroom-ai-worker", since_15, tail=50)
        metas_15 = _latest_celery_metas(limit=3)

        report["test_cases"]["TC-3.2-15"] = {
            "description": "Worker safely skips legitimately CANCELLED job without creating LP/mastery",
            "cancel_fixture": {
                "student_id": cancel_student_id,
                "quiz_id": cancel_qz_id,
                "attempt_id": cancel_att_id,
                "job_id": cancel_job_id,
                "initial_job_status_on_submit": cancel_job_initial["status"],
                "reopen_http_status": reopen_r.status_code,
            },
            "job_before_dispatch": cancel_job_before,
            "ai_service_http_status": r15.status_code,
            "job_after_dispatch": cancel_job_after,
            "lps_created": cancel_lps,
            "mastery_rows_created": cancel_mastery,
            "worker_logs": worker_logs_15,
            "latest_celery_result": metas_15[0] if metas_15 else None,
            "verdict": "PASS" if (
                cancel_job_before["status"] == "CANCELLED"
                and cancel_job_after["status"] == "CANCELLED"
                and cancel_job_after["completed_at"] is None
                and cancel_lps == 0
                and cancel_mastery == 0
                and metas_15
                and metas_15[0].get("result") == {"status": "CANCELLED"}
            ) else "FAIL",
        }

    out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    summary = {tc: val["verdict"] for tc, val in report["test_cases"].items()}
    print(json.dumps({"out_path": str(out_path), "verdicts": summary}, indent=2))


if __name__ == "__main__":
    main()
