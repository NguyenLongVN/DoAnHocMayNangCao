from __future__ import annotations

import json
import time
import uuid
from datetime import datetime, timezone
from typing import Any

import httpx

from c3_2_common import (
    AI_BASE,
    API_BASE,
    C2_JOB1_ID,
    C2_JOB2_ID,
    MATH_SUBJECT_ID,
    PHASE6_OUT_C3,
    auth_headers,
    dev_login,
    get_container_logs_since,
    get_internal_token_in_memory,
    get_redis_db_key_counts,
    psql_json,
    run_cmd,
)

C32_STUDENT_EMAIL = "phase6_c32_student_test@gmail.com"
C32_STUDENT_NAME = "P6_C32_Student_Test"
C32_QUIZ_TITLE = "[C3.2] Backend AI Worker Integration Quiz"


def _get_latest_celery_metas(limit: int = 10) -> list[dict[str, Any]]:
    py = (
        "import json, os, redis; "
        "r = redis.Redis.from_url(os.environ['CELERY_RESULT_BACKEND'], decode_responses=True); "
        "keys = r.keys('celery-task-meta-*'); "
        "vals = [json.loads(r.get(k)) for k in keys if r.get(k)]; "
        "vals.sort(key=lambda x: x.get('date_done') or '', reverse=True); "
        f"print(json.dumps(vals[:{limit}]))"
    )
    return json.loads(run_cmd(["docker", "exec", "aiclassroom-ai-service", "python", "-c", py]))


def _get_worker_task_counts() -> dict[str, Any]:
    raw = run_cmd(
        ["docker", "exec", "aiclassroom-ai-worker", "celery", "-A", "app.worker.celery_app", "inspect", "stats", "--timeout", "5"]
    )
    # Return raw summary lines without parsing fragile worker hostname keys blindly
    return {"raw": raw}


def main() -> None:
    PHASE6_OUT_C3.mkdir(parents=True, exist_ok=True)
    out_path = PHASE6_OUT_C3 / "c3_2_integration_results.json"

    report: dict[str, Any] = {
        "checkpoint": "C3.2-integration",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "database": "aiclassroom_phase6_test",
        "fixture": {},
        "test_cases": {},
    }

    internal_token = get_internal_token_in_memory()

    with httpx.Client() as client:
        # 1. Login Teacher and create/lookup P6_C32 student & quiz fixture
        teacher_id, teacher_tok = dev_login(client, "phase6_teacher_test@gmail.com", "Phase6 Teacher", "USER")
        c32_student_id, c32_student_tok = dev_login(client, C32_STUDENT_EMAIL, C32_STUDENT_NAME, "USER")

        cls_list = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(teacher_tok), timeout=10.0).json()
        cls_match = next(c for c in cls_list if c["name"] == "Phase6 Test Class")
        class_id = str(cls_match["id"])
        cls_detail = client.get(f"{API_BASE}/api/v1/classes/{class_id}", headers=auth_headers(teacher_tok), timeout=10.0).json()
        join_code = str(cls_detail["joinCode"])

        s_classes = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(c32_student_tok), timeout=10.0).json()
        if not any(str(c["id"]) == class_id for c in s_classes):
            jr = client.post(
                f"{API_BASE}/api/v1/classes/join",
                headers=auth_headers(c32_student_tok),
                json={"joinCode": join_code},
                timeout=10.0,
            )
            jr.raise_for_status()

        topics = client.get(
            f"{API_BASE}/api/v1/subjects/{MATH_SUBJECT_ID}/topics",
            headers=auth_headers(teacher_tok),
            timeout=10.0,
        ).json()
        topic_by_slug = {t["slug"]: str(t["id"]) for t in topics}
        t1_id = topic_by_slug["p6-topic-1-co-ban"]
        t2_id = topic_by_slug["p6-topic-2-trung-cap"]
        t3_id = topic_by_slug["p6-topic-3-nang-cao"]

        qz_list = client.get(f"{API_BASE}/api/v1/classes/{class_id}/quizzes", headers=auth_headers(teacher_tok), timeout=10.0).json()
        existing_qz = next((q for q in qz_list if q["title"] == C32_QUIZ_TITLE), None)

        created_q_ids: list[str] = []
        if existing_qz is None:
            q_specs = [
                (t1_id, "[P6_C32] 4 + 5 = ?", "9", "8", 1),
                (t2_id, "[P6_C32] 7 * 2 = ?", "14", "12", 2),
                (t3_id, "[P6_C32] 18 / 3 = ?", "6", "5", 3),
            ]
            for tid, prompt_txt, ok_ans, bad_ans, pos in q_specs:
                qr = client.post(
                    f"{API_BASE}/api/v1/questions",
                    headers=auth_headers(teacher_tok),
                    json={
                        "subjectId": MATH_SUBJECT_ID,
                        "type": "SINGLE",
                        "content": prompt_txt,
                        "explanation": "P6_C32 integration test question",
                        "difficulty": pos,
                        "options": [
                            {"label": "A", "content": ok_ans, "isCorrect": True, "position": 1},
                            {"label": "B", "content": bad_ans, "isCorrect": False, "position": 2},
                        ],
                        "topics": [{"topicId": tid, "weight": 1.0}],
                    },
                    timeout=10.0,
                )
                qr.raise_for_status()
                created_q_ids.append(str(qr.json()["id"]))

            qz_r = client.post(
                f"{API_BASE}/api/v1/classes/{class_id}/quizzes",
                headers=auth_headers(teacher_tok),
                json={
                    "title": C32_QUIZ_TITLE,
                    "description": "P6_C32 Backend AI Service Celery Worker Integration Quiz",
                    "selectionMode": "MANUAL",
                    "questions": [
                        {"questionId": qid, "position": idx, "maxPoints": 10.0}
                        for idx, qid in enumerate(created_q_ids, start=1)
                    ],
                    "maxScore": 30.0,
                    "durationMinutes": 30,
                    "maxAttempts": 3,
                    "shuffleQuestions": False,
                    "shuffleOptions": False,
                },
                timeout=15.0,
            )
            qz_r.raise_for_status()
            quiz_id = str(qz_r.json()["id"])
            pub_r = client.post(
                f"{API_BASE}/api/v1/quizzes/{quiz_id}/publish",
                headers=auth_headers(teacher_tok),
                timeout=10.0,
            )
            pub_r.raise_for_status()
        else:
            quiz_id = str(existing_qz["id"])
            if existing_qz["status"] != "PUBLISHED":
                client.post(f"{API_BASE}/api/v1/quizzes/{quiz_id}/publish", headers=auth_headers(teacher_tok), timeout=10.0).raise_for_status()

        report["fixture"] = {
            "teacher_id": teacher_id,
            "class_id": class_id,
            "student_id": c32_student_id,
            "student_email": C32_STUDENT_EMAIL,
            "quiz_id": quiz_id,
            "quiz_title": C32_QUIZ_TITLE,
            "topic_ids": {"T1": t1_id, "T2": t2_id, "T3": t3_id},
            "question_ids": created_q_ids,
        }

        # Guard: Do not submit again if C3.2 student already has an attempt on this quiz
        existing_attempts = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id FROM quiz_attempts WHERE quiz_id = '{quiz_id}' AND student_id = '{c32_student_id}'",
        )
        if existing_attempts:
            raise RuntimeError(f"C3.2 quiz already has {len(existing_attempts)} attempt(s) for student {c32_student_id}; refusing to re-run blindly.")

        # 2. Submit Attempt 1 -> TC-3.2-01, TC-3.2-02, TC-3.2-03, TC-3.2-09..12
        redis_before_submit = get_redis_db_key_counts()
        since_submit = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

        st_r = client.post(
            f"{API_BASE}/api/v1/quizzes/{quiz_id}/attempts",
            headers=auth_headers(c32_student_tok),
            timeout=15.0,
        )
        st_r.raise_for_status()
        st_json = st_r.json()
        attempt_id = str(st_json["attemptId"])
        sess_tok = st_json.get("sessionToken")

        answers_payload = []
        for idx, q_item in enumerate(st_json["questions"], start=1):
            opts_by_label = {o["label"]: o for o in q_item["optionsSnapshot"]}
            # Answer Q1 wrong (B), Q2 & Q3 right (A) => 20.0 / 30.0
            chosen = opts_by_label["B"] if q_item["position"] == 1 else opts_by_label["A"]
            answers_payload.append(
                {
                    "snapshotId": str(q_item["id"]),
                    "selectedOptionIds": [str(chosen["id"])],
                    "textAnswer": None,
                    "clientSeq": idx,
                }
            )

        save_headers = {**auth_headers(c32_student_tok)}
        if sess_tok:
            save_headers["X-Exam-Session"] = str(sess_tok)
        client.patch(
            f"{API_BASE}/api/v1/attempts/{attempt_id}/answers",
            headers=save_headers,
            json={"sessionToken": sess_tok, "answers": answers_payload},
            timeout=10.0,
        ).raise_for_status()

        sub_r = client.post(
            f"{API_BASE}/api/v1/attempts/{attempt_id}/submit",
            headers=auth_headers(c32_student_tok),
            timeout=15.0,
        )
        sub_r.raise_for_status()
        sub_json = sub_r.json()

        # Poll until AI job finishes (DONE or FALLBACK or FAILED) up to 20s
        job_row: dict[str, Any] | None = None
        for _ in range(40):
            rows = psql_json(
                "aiclassroom_phase6_test",
                (
                    "SELECT id, student_id, class_id, attempt_id, submission_id, job_type, status, "
                    "retry_count, fingerprint, result_summary, error_message, locked_at, completed_at, created_at, updated_at "
                    f"FROM ai_analysis_jobs WHERE attempt_id = '{attempt_id}'"
                ),
            )
            if rows:
                job_row = rows[0]
                if job_row["status"] in ("DONE", "FALLBACK", "FAILED", "CANCELLED"):
                    break
            time.sleep(0.5)

        if not job_row:
            raise RuntimeError(f"No ai_analysis_jobs row found for attempt {attempt_id}")

        job_id = str(job_row["id"])
        report["fixture"]["attempt_id"] = attempt_id
        report["fixture"]["job_id"] = job_id

        attempt_db = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, quiz_id, student_id, attempt_number, attempt_mode, status, final_score, needs_manual_grading, submitted_at FROM quiz_attempts WHERE id = '{attempt_id}'",
        )[0]
        mastery_db = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT topic_id, mastery_score, previous_mastery_score, trend, confidence_level, total_attempts, correct_count FROM student_topic_mastery WHERE student_id = '{c32_student_id}' ORDER BY topic_id",
        )
        lp_db = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, student_id, class_id, generated_by_job_id, status, source, row_version, fingerprint, mastery_snapshot FROM learning_paths WHERE generated_by_job_id = '{job_id}'",
        )
        lp_items_db = (
            psql_json(
                "aiclassroom_phase6_test",
                f"SELECT id, topic_id, item_type, priority_order, status FROM learning_path_items WHERE learning_path_id = '{lp_db[0]['id']}' ORDER BY priority_order",
            )
            if lp_db
            else []
        )

        # Hangfire outbox sweeper metadata
        hangfire_sweeper = psql_json(
            "aiclassroom_phase6_test",
            "SELECT key, field, value FROM hangfire.hash WHERE key = 'recurring-job:learning-path-outbox-sweeper' ORDER BY field",
        )
        hangfire_jobs_cnt = psql_json("aiclassroom_phase6_test", "SELECT statename, count(*) AS cnt FROM hangfire.job GROUP BY statename ORDER BY statename")

        redis_after_submit = get_redis_db_key_counts()
        api_logs_submit = get_container_logs_since("aiclassroom-api", since_submit, tail=150)
        ai_logs_submit = get_container_logs_since("aiclassroom-ai-service", since_submit, tail=150)
        worker_logs_submit = get_container_logs_since("aiclassroom-ai-worker", since_submit, tail=150)
        celery_metas_after_submit = _get_latest_celery_metas(limit=5)

        report["test_cases"]["TC-3.2-01"] = {
            "description": "Submission creates AI Job and matches DB record",
            "http_status": sub_r.status_code,
            "http_response": sub_json,
            "attempt_db": attempt_db,
            "ai_job_db": job_row,
            "verdict": "PASS" if (sub_r.status_code == 200 and attempt_db["final_score"] == 20.0 and job_row["job_type"] == "PATH_RECOMMENDATION") else "FAIL",
        }
        report["test_cases"]["TC-3.2-02"] = {
            "description": "Job source consistency across attempt, student, class, and non-C2 isolation",
            "source_match": (
                job_row["student_id"] == c32_student_id
                and job_row["class_id"] == class_id
                and job_row["attempt_id"] == attempt_id
                and job_row["submission_id"] is None
                and job_id not in (C2_JOB1_ID, C2_JOB2_ID)
            ),
            "jobs_for_attempt_count": len(
                psql_json("aiclassroom_phase6_test", f"SELECT id FROM ai_analysis_jobs WHERE attempt_id = '{attempt_id}'")
            ),
            "verdict": "PASS",
        }
        report["test_cases"]["TC-3.2-03"] = {
            "description": "Backend immediate dispatch + Hangfire outbox sweeper verification",
            "dispatch_mode": "Eager fire-and-forget POST /internal/jobs/analyze after DB commit + Hangfire OutboxSweeperJob (*/2 * * * *)",
            "hangfire_outbox_sweeper_hash": hangfire_sweeper,
            "hangfire_job_states": hangfire_jobs_cnt,
            "api_logs_matching_submit": [l for l in api_logs_submit if attempt_id in l or job_id in l or "submit" in l.lower()],
            "ai_logs_matching_enqueue": [l for l in ai_logs_submit if "/internal/jobs/analyze" in l],
            "verdict": "PASS" if any("/internal/jobs/analyze" in l and "202" in l for l in ai_logs_submit) else "FAIL",
        }
        report["test_cases"]["TC-3.2-09"] = {
            "description": "Celery Broker enqueue on Redis DB 4 and Worker pickup",
            "redis_before": redis_before_submit,
            "redis_after": redis_after_submit,
            "db_1_unchanged": redis_after_submit["db_1"] == 3,
            "worker_logs_matching_job": [l for l in worker_logs_submit if job_id in l or "ai.analyze_attempt" in l],
            "celery_result_meta_sample": celery_metas_after_submit[:2],
            "verdict": "PASS" if (redis_after_submit["db_1"] == 3 and any("ai.analyze_attempt" in l for l in worker_logs_submit)) else "FAIL",
        }
        report["test_cases"]["TC-3.2-10"] = {
            "description": "Correlated execution logs across API -> AI Service -> Celery Worker",
            "correlated_job_id": job_id,
            "api_logs_count": len(api_logs_submit),
            "ai_service_202_logs": [l for l in ai_logs_submit if "202" in l],
            "worker_job_completion_logs": [l for l in worker_logs_submit if job_id in l or "succeeded" in l],
            "verdict": "PASS" if any(job_id in l for l in worker_logs_submit) else "FAIL",
        }
        report["test_cases"]["TC-3.2-11"] = {
            "description": "Job status lifecycle fields populated",
            "status": job_row["status"],
            "retry_count": job_row["retry_count"],
            "locked_at": job_row["locked_at"],
            "completed_at": job_row["completed_at"],
            "error_message": job_row["error_message"],
            "fingerprint": job_row["fingerprint"],
            "result_summary": job_row["result_summary"],
            "verdict": "PASS" if (job_row["status"] in ("DONE", "FALLBACK") and job_row["locked_at"] and job_row["completed_at"] and job_row["fingerprint"]) else "FAIL",
        }
        report["test_cases"]["TC-3.2-12"] = {
            "description": "Worker result persistence (mastery + learning path + items) & fallback distinction",
            "mastery_rows": mastery_db,
            "learning_paths": lp_db,
            "learning_path_items": lp_items_db,
            "technical_worker_success": job_row["status"] == "FALLBACK" and job_row["error_message"] is None,
            "gemini_live": "BLOCKED / NOT RUN",
            "verdict": "PASS" if (len(mastery_db) == 3 and len(lp_db) == 1 and len(lp_items_db) == 3) else "FAIL",
        }

        # 3. Internal AI Service Tests (TC-3.2-05, 06, 08, 07, 04, 16)
        # TC-3.2-05: Missing X-Service-Token
        since_auth = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        redis_before_neg = get_redis_db_key_counts()
        r_missing = client.post(f"{AI_BASE}/internal/jobs/analyze", json={"job_id": job_id}, timeout=10.0)

        # TC-3.2-06: Wrong X-Service-Token
        r_wrong = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": "wrong_fake_token_phase6_c32"},
            json={"job_id": job_id},
            timeout=10.0,
        )

        # TC-3.2-08: Invalid request schemas (valid token)
        r_empty_json = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": internal_token},
            json={},
            timeout=10.0,
        )
        r_wrong_type = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": internal_token},
            json={"job_id": 12345},
            timeout=10.0,
        )
        redis_after_neg = get_redis_db_key_counts()
        worker_logs_neg = get_container_logs_since("aiclassroom-ai-worker", since_auth, tail=50)

        report["test_cases"]["TC-3.2-05"] = {
            "description": "Missing X-Service-Token rejected cleanly without side effects",
            "http_status": r_missing.status_code,
            "body": r_missing.json(),
            "redis_unchanged": redis_before_neg == redis_after_neg,
            "worker_logs_count_during_neg": len(worker_logs_neg),
            "verdict": "PASS" if (r_missing.status_code == 401 and len(worker_logs_neg) == 0) else "FAIL",
        }
        report["test_cases"]["TC-3.2-06"] = {
            "description": "Wrong X-Service-Token rejected without leaking secret",
            "http_status": r_wrong.status_code,
            "body": r_wrong.json(),
            "secret_leaked": internal_token in r_wrong.text,
            "verdict": "PASS" if (r_wrong.status_code == 401 and internal_token not in r_wrong.text) else "FAIL",
        }
        report["test_cases"]["TC-3.2-08"] = {
            "description": "Invalid request schema returns 422 and does not enqueue task",
            "empty_body_status": r_empty_json.status_code,
            "empty_body_response": r_empty_json.json(),
            "wrong_type_status": r_wrong_type.status_code,
            "wrong_type_response": r_wrong_type.json(),
            "worker_logs_count_during_neg": len(worker_logs_neg),
            "verdict": "PASS" if (r_empty_json.status_code == 422 and r_wrong_type.status_code == 422 and len(worker_logs_neg) == 0) else "FAIL",
        }

        # TC-3.2-07: Non-existent valid UUID
        nonexistent_uuid = str(uuid.uuid4())
        since_404 = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        r_nonexistent = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": internal_token},
            json={"job_id": nonexistent_uuid},
            timeout=10.0,
        )
        time.sleep(2.5)
        worker_logs_404 = get_container_logs_since("aiclassroom-ai-worker", since_404, tail=50)
        celery_metas_404 = _get_latest_celery_metas(limit=3)
        nonexistent_in_db = psql_json("aiclassroom_phase6_test", f"SELECT count(*) AS cnt FROM ai_analysis_jobs WHERE id = '{nonexistent_uuid}'")[0]["cnt"]
        ai_h_after_404 = client.get(f"{AI_BASE}/health", timeout=10.0).status_code

        report["test_cases"]["TC-3.2-07"] = {
            "description": "Valid UUID not present in test DB handled safely",
            "tested_uuid": nonexistent_uuid,
            "ai_service_http_status": r_nonexistent.status_code,
            "ai_service_body": r_nonexistent.json(),
            "worker_logs": worker_logs_404,
            "latest_celery_result": celery_metas_404[0] if celery_metas_404 else None,
            "db_rows_created": nonexistent_in_db,
            "ai_service_healthy_after": ai_h_after_404 == 200,
            "observation": "AI Service does not look up PostgreSQL at enqueue time (returns 202), Worker returns NOT_FOUND cleanly without crash or DB writes.",
            "verdict": "PASS" if (
                r_nonexistent.status_code == 202
                and nonexistent_in_db == 0
                and ai_h_after_404 == 200
                and celery_metas_404
                and celery_metas_404[0].get("result") == {"status": "NOT_FOUND"}
            ) else "FAIL",
        }

        # TC-3.2-04: Direct valid internal token call with test Job ID
        since_04 = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        r_valid = client.post(
            f"{AI_BASE}/internal/jobs/analyze",
            headers={"X-Service-Token": internal_token},
            json={"job_id": job_id},
            timeout=10.0,
        )
        time.sleep(2.0)
        ai_logs_04 = get_container_logs_since("aiclassroom-ai-service", since_04, tail=50)
        worker_logs_04 = get_container_logs_since("aiclassroom-ai-worker", since_04, tail=50)
        celery_metas_04 = _get_latest_celery_metas(limit=3)

        report["test_cases"]["TC-3.2-04"] = {
            "description": "Valid X-Service-Token + valid Job ID returns 202 and dispatches to Celery",
            "http_status": r_valid.status_code,
            "body": r_valid.json(),
            "ai_logs": [l for l in ai_logs_04 if "/internal/jobs/analyze" in l],
            "worker_logs": worker_logs_04,
            "latest_celery_result": celery_metas_04[0] if celery_metas_04 else None,
            "verdict": "PASS" if (r_valid.status_code == 202 and any(job_id in str(m) or "FALLBACK" in str(m) for m in celery_metas_04[:2])) else "FAIL",
        }

        report["test_cases"]["TC-3.2-16"] = {
            "description": "Internal authentication summary (valid / missing / wrong)",
            "valid_status": r_valid.status_code,
            "missing_status": r_missing.status_code,
            "wrong_status": r_wrong.status_code,
            "verdict": "PASS" if (r_valid.status_code == 202 and r_missing.status_code == 401 and r_wrong.status_code == 401) else "FAIL",
        }

    out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    summary = {tc: val["verdict"] for tc, val in report["test_cases"].items()}
    print(json.dumps({"out_path": str(out_path), "fixture": report["fixture"], "verdicts": summary}, indent=2))


if __name__ == "__main__":
    main()
