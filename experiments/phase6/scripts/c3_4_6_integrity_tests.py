from __future__ import annotations

import json
import math
import os
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from c3_2_common import (
    AI_BASE,
    API_BASE,
    MATH_SUBJECT_ID,
    REPO_ROOT,
    auth_headers,
    check_runtime_environment,
    dev_login,
    get_internal_token_in_memory,
    psql_json,
    run_cmd,
)
from c3_4_2_lp_tests import CLASS_CS_NAME, CLASS_LP_NAME, _ensure_joined

REPORT_DIR = REPO_ROOT / "experiments" / "phase6" / "reports" / "c3_4_6"
QUIZ_TITLE = "[C3.4.2] MATH Comprehensive 9Q Quiz"
POISON_CLASS_NAME = "P6_C34_5_Class_Poison"
POISON_QUIZ_TITLE = "[C3.4.5] Case G Poison Quiz"


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _save_json(filename: str, payload: Any) -> Path:
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    p = REPORT_DIR / filename
    p.write_text(json.dumps(payload, indent=2, default=str, ensure_ascii=False), encoding="utf-8")
    return p


def _psql_exec(db_name: str, sql: str) -> str:
    return run_cmd(
        ["docker", "exec", "aiclassroom-postgres", "psql", "-U", "aiclassroom", "-d", db_name, "-t", "-A", "-c", sql]
    )


def _get_job_row(job_id: str) -> dict[str, Any]:
    return psql_json(
        "aiclassroom_phase6_test",
        f"""
        SELECT id, student_id, class_id, attempt_id, job_type, status, retry_count,
               fingerprint, error_message, locked_at, completed_at, created_at, updated_at,
               result_summary
        FROM ai_analysis_jobs WHERE id = '{job_id}'
        """,
    )[0]


def _wait_job_terminal(job_id: str, timeout_s: float = 30.0) -> dict[str, Any]:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        r = _get_job_row(job_id)
        if r["status"] in ("DONE", "FALLBACK", "FAILED", "CANCELLED"):
            return r
        time.sleep(0.4)
    raise TimeoutError(f"Job {job_id} did not finish within {timeout_s}s; last={_get_job_row(job_id)['status']}")


def _get_class_and_quiz(client: httpx.Client, teacher_tok: str, class_name: str, quiz_title: str | None = None) -> tuple[str, str, str | None]:
    classes = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(teacher_tok), timeout=10.0).json()
    cls_id = str(next(c for c in classes if c["name"] == class_name)["id"])
    join_code = str(client.get(f"{API_BASE}/api/v1/classes/{cls_id}", headers=auth_headers(teacher_tok), timeout=10.0).json()["joinCode"])
    qz_id = None
    if quiz_title is not None:
        quizzes = client.get(f"{API_BASE}/api/v1/classes/{cls_id}/quizzes", headers=auth_headers(teacher_tok), timeout=10.0).json()
        qz_id = str(next(q for q in quizzes if q["title"] == quiz_title)["id"])
    return cls_id, join_code, qz_id


def _ensure_clean_student(client: httpx.Client, email: str, full_name: str, cls_id: str, join_code: str) -> tuple[str, str]:
    stu_id, stu_tok = dev_login(client, email, full_name, "USER")
    _ensure_joined(client, stu_tok, cls_id, join_code)
    cnt = psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM quiz_attempts WHERE student_id = '{stu_id}'")[0]["cnt"]
    if cnt > 0:
        raise RuntimeError(f"Student {email} already has {cnt} attempts; refusing non-isolated rerun.")
    return stu_id, stu_tok


def _submit_quiz(client: httpx.Client, stu_tok: str, quiz_id: str, wrong_positions: set[int]) -> dict[str, Any]:
    st_r = client.post(f"{API_BASE}/api/v1/quizzes/{quiz_id}/attempts", headers=auth_headers(stu_tok), timeout=15.0)
    st_r.raise_for_status()
    st = st_r.json()
    att_id = str(st["attemptId"])
    sess_tok = st.get("sessionToken")

    answers = []
    for idx, q in enumerate(st["questions"], start=1):
        opts = {o["label"]: o for o in q["optionsSnapshot"]}
        chosen = opts["B"] if q["position"] in wrong_positions else opts["A"]
        answers.append({"snapshotId": str(q["id"]), "selectedOptionIds": [str(chosen["id"])], "textAnswer": None, "clientSeq": idx})

    save_h = {**auth_headers(stu_tok)}
    if sess_tok:
        save_h["X-Exam-Session"] = str(sess_tok)
    client.patch(f"{API_BASE}/api/v1/attempts/{att_id}/answers", headers=save_h, json={"sessionToken": sess_tok, "answers": answers}, timeout=10.0).raise_for_status()

    sub_r = client.post(f"{API_BASE}/api/v1/attempts/{att_id}/submit", headers=auth_headers(stu_tok), timeout=20.0)
    sub_r.raise_for_status()
    job_id = str(psql_json("aiclassroom_phase6_test", f"SELECT id FROM ai_analysis_jobs WHERE attempt_id = '{att_id}' ORDER BY created_at DESC LIMIT 1")[0]["id"])
    return {"attempt_id": att_id, "submit_status": sub_r.status_code, "submit_body": sub_r.json(), "job_id": job_id}


# =====================================================================
# INDEPENDENT BKT + FORGET + CONFIDENCE CALCULATOR (NO APP IMPORTS!)
# =====================================================================
def _independent_bkt_replay_topic(obs_list: list[dict[str, Any]]) -> dict[str, Any]:
    # Baseline production parameters (locked in Phase 5)
    p_l0, p_t, p_g, p_s, p_f, threshold = 0.25, 0.15, 0.25, 0.10, 0.03, 0.70

    # Dedup by source_id
    dedup: dict[str, dict[str, Any]] = {}
    for o in obs_list:
        dedup.setdefault(str(o["source_id"]), o)

    def _parse_ts(val: Any) -> datetime:
        dt = datetime.fromisoformat(str(val).replace("Z", "+00:00"))
        return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)

    ordered = sorted(dedup.values(), key=lambda o: (_parse_ts(o["submitted_at"]), int(o["attempt_number"]), str(o["source_id"])))
    if not ordered:
        return {"mastery_score": 0.25, "confidence_level": 0.0, "total_attempts": 0, "correct_count": 0}

    p_curr = p_l0
    prev_ts: datetime | None = None
    raw_scores: list[float] = []
    q_ids: set[str] = set()
    correct_cnt = 0

    for idx, o in enumerate(ordered):
        ts = _parse_ts(o["submitted_at"])
        delta_days = 0.0 if prev_ts is None else round(max(0.0, (ts - prev_ts).total_seconds() / 86400.0), 6)
        prev_ts = ts

        p_after_forget = p_curr if (idx == 0 or delta_days == 0.0) else p_curr * ((1.0 - p_f) ** delta_days)
        raw_score = max(0.0, min(1.0, float(o["raw_score"])))
        correct = 1 if raw_score >= threshold else 0
        correct_cnt += correct

        if correct == 1:
            num = p_after_forget * (1.0 - p_s)
            den = num + (1.0 - p_after_forget) * p_g
        else:
            num = p_after_forget * p_s
            den = num + (1.0 - p_after_forget) * (1.0 - p_g)
        p_post = p_after_forget if den <= 1e-15 else num / den
        p_curr = min(1.0, max(0.0, p_post + (1.0 - p_post) * p_t))

        raw_scores.append(raw_score)
        q_ids.add(str(o["question_id"]))

    n = len(ordered)
    vol = n / (n + 3.0)
    div = min(1.0, len(q_ids) / 3.0)
    if n == 1:
        cons = 0.5
    else:
        mean = sum(raw_scores) / n
        std = math.sqrt(max(0.0, sum((s - mean) ** 2 for s in raw_scores) / n))
        cons = max(0.0, 1.0 - 2.0 * std)
    conf = round(min(1.0, max(0.0, vol * (0.5 * div + 0.5 * cons))), 3)

    return {
        "mastery_score": round(p_curr, 3),
        "confidence_level": conf,
        "total_attempts": n,
        "correct_count": correct_cnt,
        "max_observed_submitted_at": _parse_ts(ordered[-1]["submitted_at"]),
    }


def check_c346_1_pg_integrity() -> dict[str, Any]:
    orphans = {
        "quiz_attempts_no_quiz_or_user": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM quiz_attempts qa LEFT JOIN quizzes q ON q.id = qa.quiz_id LEFT JOIN users u ON u.id = qa.student_id WHERE q.id IS NULL OR u.id IS NULL")[0]["cnt"],
        "attempt_snapshots_no_attempt": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM attempt_question_snapshots aqs LEFT JOIN quiz_attempts qa ON qa.id = aqs.attempt_id WHERE qa.id IS NULL")[0]["cnt"],
        "attempt_answers_no_attempt_or_snap": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM attempt_answers aa LEFT JOIN quiz_attempts qa ON qa.id = aa.attempt_id LEFT JOIN attempt_question_snapshots aqs ON aqs.id = aa.snapshot_id WHERE qa.id IS NULL OR aqs.id IS NULL")[0]["cnt"],
        "ai_jobs_no_student_or_class": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM ai_analysis_jobs j LEFT JOIN users u ON u.id = j.student_id LEFT JOIN classes c ON c.id = j.class_id WHERE u.id IS NULL OR c.id IS NULL")[0]["cnt"],
        "ai_jobs_dangling_attempt": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM ai_analysis_jobs j LEFT JOIN quiz_attempts qa ON qa.id = j.attempt_id WHERE j.attempt_id IS NOT NULL AND qa.id IS NULL")[0]["cnt"],
        "mastery_no_student_class_topic": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM student_topic_mastery stm LEFT JOIN users u ON u.id = stm.student_id LEFT JOIN classes c ON c.id = stm.class_id LEFT JOIN topics t ON t.id = stm.topic_id WHERE u.id IS NULL OR c.id IS NULL OR t.id IS NULL")[0]["cnt"],
        "lp_no_student_class": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM learning_paths lp LEFT JOIN users u ON u.id = lp.student_id LEFT JOIN classes c ON c.id = lp.class_id WHERE u.id IS NULL OR c.id IS NULL")[0]["cnt"],
        "lp_items_no_lp_or_topic": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM learning_path_items lpi LEFT JOIN learning_paths lp ON lp.id = lpi.learning_path_id LEFT JOIN topics t ON t.id = lpi.topic_id WHERE lp.id IS NULL OR t.id IS NULL")[0]["cnt"],
        "class_members_no_class_or_user": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM class_members cm LEFT JOIN classes c ON c.id = cm.class_id LEFT JOIN users u ON u.id = cm.user_id WHERE c.id IS NULL OR u.id IS NULL")[0]["cnt"],
    }
    duplicates = {
        "mastery_dup_key": psql_json("aiclassroom_phase6_test", "SELECT student_id, class_id, topic_id, count(*)::int AS cnt FROM student_topic_mastery GROUP BY student_id, class_id, topic_id HAVING count(*) > 1"),
        "lp_dup_by_job": psql_json("aiclassroom_phase6_test", "SELECT generated_by_job_id, count(*)::int AS cnt FROM learning_paths WHERE generated_by_job_id IS NOT NULL GROUP BY generated_by_job_id HAVING count(*) > 1"),
        "lp_dup_published_per_student_class": psql_json("aiclassroom_phase6_test", "SELECT student_id, class_id, count(*)::int AS cnt FROM learning_paths WHERE status = 'PUBLISHED' GROUP BY student_id, class_id HAVING count(*) > 1"),
        "lp_items_dup_order_or_topic": psql_json("aiclassroom_phase6_test", "SELECT learning_path_id, topic_id, item_type, count(*)::int AS cnt FROM learning_path_items GROUP BY learning_path_id, topic_id, item_type HAVING count(*) > 1"),
    }
    invalid_statuses = {
        "jobs_invalid_status": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM ai_analysis_jobs WHERE status NOT IN ('WAITING_MANUAL_GRADING','PENDING','RUNNING','DONE','FALLBACK','FAILED','CANCELLED')")[0]["cnt"],
        "lp_invalid_status": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM learning_paths WHERE status NOT IN ('DRAFT','PUBLISHED','SUPERSEDED','REJECTED')")[0]["cnt"],
        "lpi_invalid_status": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM learning_path_items WHERE status NOT IN ('TODO','IN_PROGRESS','COMPLETED','SKIPPED')")[0]["cnt"],
        "qa_invalid_status": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM quiz_attempts WHERE status NOT IN ('IN_PROGRESS','SUBMITTED','NEEDS_MANUAL_GRADING','GRADED','VOID')")[0]["cnt"],
    }
    timestamps_and_soft = {
        "jobs_completed_before_created": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM ai_analysis_jobs WHERE completed_at IS NOT NULL AND completed_at < created_at")[0]["cnt"],
        "attempts_submitted_before_started": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM quiz_attempts WHERE submitted_at IS NOT NULL AND submitted_at < started_at")[0]["cnt"],
        "inactive_topics_in_active_lp_items": psql_json("aiclassroom_phase6_test", "SELECT count(*)::int AS cnt FROM learning_path_items lpi JOIN learning_paths lp ON lp.id = lpi.learning_path_id JOIN topics t ON t.id = lpi.topic_id WHERE lp.status IN ('DRAFT','PUBLISHED') AND t.is_active = false")[0]["cnt"],
    }
    ok = (
        all(v == 0 for v in orphans.values())
        and all(len(v) == 0 for v in duplicates.values())
        and all(v == 0 for v in invalid_statuses.values())
        and all(v == 0 for v in timestamps_and_soft.values())
    )
    return {
        "orphans": orphans,
        "duplicates": duplicates,
        "invalid_statuses": invalid_statuses,
        "timestamps_and_soft_delete": timestamps_and_soft,
        "verdict": "PASS" if ok else "FAIL",
    }


def check_c346_5_bkt_independent() -> dict[str, Any]:
    # Verify selected multi-attempt & forget students independently against DB student_topic_mastery
    sample_students = psql_json(
        "aiclassroom_phase6_test",
        """
        SELECT DISTINCT u.id AS student_id, u.email, stm.class_id
        FROM users u
        JOIN student_topic_mastery stm ON stm.student_id = u.id
        WHERE u.email IN (
            'phase6_c34_5_base@gmail.com',
            'phase6_c34_5_case_e@gmail.com',
            'phase6_c34_5r_d2@gmail.com',
            'phase6_c34_5r_d7@gmail.com',
            'phase6_c33_stu_a@gmail.com'
        )
        ORDER BY u.email
        """,
    )
    comparisons = []
    f09_mismatches = []
    all_math_match = True

    for stu in sample_students:
        sid = str(stu["student_id"])
        cid = str(stu["class_id"])
        raw_obs = psql_json(
            "aiclassroom_phase6_test",
            f"""
            SELECT
                qa.student_id,
                qa.attempt_number,
                qa.submitted_at,
                aqs.source_question_id AS question_id,
                aa.id AS source_id,
                CASE WHEN aqs.max_points > 0 THEN LEAST(1.0, GREATEST(0.0, aa.awarded_points / aqs.max_points)) ELSE 0.0 END AS raw_score,
                (aqs.topic_weights_snapshot->0->>'topic_id') AS primary_topic_id
            FROM attempt_answers aa
            JOIN attempt_question_snapshots aqs ON aqs.id = aa.snapshot_id
            JOIN quiz_attempts qa ON qa.id = aa.attempt_id
            JOIN quizzes q ON q.id = qa.quiz_id
            WHERE qa.student_id = '{sid}'
              AND q.class_id = '{cid}'
              AND qa.status IN ('SUBMITTED', 'GRADED')
              AND COALESCE(qa.decision, 'VALID') = 'VALID'
              AND aa.status = 'GRADED'
              AND aa.awarded_points IS NOT NULL
            ORDER BY qa.submitted_at ASC, qa.attempt_number ASC, aa.id ASC
            """,
        )
        by_topic: dict[str, list[dict[str, Any]]] = {}
        for r in raw_obs:
            if r["primary_topic_id"]:
                by_topic.setdefault(str(r["primary_topic_id"]), []).append(r)

        db_masteries = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT topic_id, mastery_score, confidence_level, total_attempts, correct_count, last_assessed_at FROM student_topic_mastery WHERE student_id = '{sid}' AND class_id = '{cid}' ORDER BY topic_id",
        )
        for dm in db_masteries:
            tid = str(dm["topic_id"])
            indep = _independent_bkt_replay_topic(by_topic.get(tid, []))
            match = (
                abs(float(dm["mastery_score"]) - indep["mastery_score"]) <= 1e-3
                and abs(float(dm["confidence_level"]) - indep["confidence_level"]) <= 1e-3
                and int(dm["total_attempts"]) == indep["total_attempts"]
                and int(dm["correct_count"]) == indep["correct_count"]
            )
            if not match:
                all_math_match = False

            db_last = datetime.fromisoformat(str(dm["last_assessed_at"]).replace("Z", "+00:00"))
            obs_last = indep.get("max_observed_submitted_at")
            delta_last_s = abs((db_last - obs_last).total_seconds()) if obs_last else None
            if delta_last_s is not None and delta_last_s > 5.0:
                f09_mismatches.append({"student_email": stu["email"], "topic_id": tid, "db_last_assessed_at": str(dm["last_assessed_at"]), "obs_max_submitted_at": obs_last.isoformat(), "diff_seconds": round(delta_last_s, 1)})

            comparisons.append({
                "email": stu["email"],
                "topic_id": tid,
                "db": {"mastery": float(dm["mastery_score"]), "confidence": float(dm["confidence_level"]), "attempts": int(dm["total_attempts"]), "correct": int(dm["correct_count"])},
                "independent": {k: v for k, v in indep.items() if k != "max_observed_submitted_at"},
                "math_match": match,
            })

    return {
        "students_checked": len(sample_students),
        "topic_comparisons_count": len(comparisons),
        "all_math_match": all_math_match,
        "f09_last_assessed_at_mismatches_count": len(f09_mismatches),
        "f09_sample_mismatches": f09_mismatches[:5],
        "comparisons_sample": comparisons[:10],
        "verdict": "PASS WITH LIMITATIONS" if (all_math_match and len(comparisons) > 0) else "FAIL",
    }


def check_c346_6_dag_lp_consistency() -> dict[str, Any]:
    lps = psql_json(
        "aiclassroom_phase6_test",
        """
        SELECT lp.id AS lp_id, lp.student_id, lp.class_id, lp.generated_by_job_id, lp.source, lp.status,
               c.subject_id, j.result_summary
        FROM learning_paths lp
        JOIN classes c ON c.id = lp.class_id
        LEFT JOIN ai_analysis_jobs j ON j.id = lp.generated_by_job_id
        WHERE lp.source IN ('AI', 'RULE_BASED')
        ORDER BY lp.created_at
        """,
    )
    prereqs = psql_json("aiclassroom_phase6_test", "SELECT topic_id, prerequisite_topic_id FROM topic_prerequisites")
    topics_by_id = {
        str(r["id"]): str(r["subject_id"])
        for r in psql_json("aiclassroom_phase6_test", "SELECT id, subject_id FROM topics WHERE is_active = true")
    }
    prereq_edges = [(str(r["topic_id"]), str(r["prerequisite_topic_id"])) for r in prereqs]

    subject_mismatch = 0
    missing_topic = 0
    dag_order_violations = []
    item_count_mismatch = 0

    for lp in lps:
        items = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT topic_id, priority_order FROM learning_path_items WHERE learning_path_id = '{lp['lp_id']}' ORDER BY priority_order ASC",
        )
        pos_map: dict[str, int] = {}
        for it in items:
            tid = str(it["topic_id"])
            pos_map[tid] = int(it["priority_order"])
            if tid not in topics_by_id:
                missing_topic += 1
            elif topics_by_id[tid] != str(lp["subject_id"]):
                subject_mismatch += 1

        for dep, pre in prereq_edges:
            if dep in pos_map and pre in pos_map and pos_map[pre] >= pos_map[dep]:
                dag_order_violations.append({"lp_id": str(lp["lp_id"]), "prereq": pre, "prereq_order": pos_map[pre], "dep": dep, "dep_order": pos_map[dep]})

        if lp["result_summary"] and isinstance(lp["result_summary"], dict):
            expected_cnt = lp["result_summary"].get("items_count")
            if expected_cnt is not None and int(expected_cnt) != len(items):
                item_count_mismatch += 1

    ok = (missing_topic == 0 and subject_mismatch == 0 and len(dag_order_violations) == 0 and item_count_mismatch == 0)
    return {
        "ai_or_rule_lps_checked": len(lps),
        "missing_topic_count": missing_topic,
        "subject_mismatch_count": subject_mismatch,
        "dag_order_violations": dag_order_violations,
        "item_count_mismatch": item_count_mismatch,
        "verdict": "PASS" if ok else "FAIL",
    }


def check_c346_7_and_8_rbac_isolation(client: httpx.Client) -> dict[str, Any]:
    _, teacher_a_tok = dev_login(client, "phase6_c34_teacher_a@gmail.com", "P6_C34_Teacher_A", "USER")
    _, teacher_b_tok = dev_login(client, "phase6_c34_6_teacher_other@gmail.com", "P6_C34_6_Teacher_Other", "USER")

    cls_lp_id, cls_lp_code, qz_lp_id = _get_class_and_quiz(client, teacher_a_tok, CLASS_LP_NAME, QUIZ_TITLE)
    cls_cs_id, cls_cs_code, _ = _get_class_and_quiz(client, teacher_a_tok, CLASS_CS_NAME, None)

    # 1. Cross-class isolation for same student joined to 2 classes (submit ONLY in MATH Class_LP)
    stu_iso_id, stu_iso_tok = _ensure_clean_student(client, "phase6_c34_6_iso_v3@gmail.com", "P6_C34_6_Stu_Iso_v3", cls_lp_id, cls_lp_code)
    _ensure_joined(client, stu_iso_tok, cls_cs_id, cls_cs_code)
    sub_iso = _submit_quiz(client, stu_iso_tok, qz_lp_id, {1, 2, 3})
    job_iso = _wait_job_terminal(sub_iso["job_id"])

    math_mastery_cnt = psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM student_topic_mastery WHERE student_id = '{stu_iso_id}' AND class_id = '{cls_lp_id}'")[0]["cnt"]
    cs_mastery_cnt = psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM student_topic_mastery WHERE student_id = '{stu_iso_id}' AND class_id = '{cls_cs_id}'")[0]["cnt"]
    cs_lp_cnt = psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM learning_paths WHERE student_id = '{stu_iso_id}' AND class_id = '{cls_cs_id}'")[0]["cnt"]

    # 2. Student cannot view DRAFT LP before publish; Teacher other cannot manage Class_LP; Student A cannot update another student's LP item
    me_before_pub = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/my-learning-path", headers=auth_headers(stu_iso_tok), timeout=10.0)
    other_teacher_list = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/learning-paths", headers=auth_headers(teacher_b_tok), timeout=10.0)
    lp_iso = psql_json("aiclassroom_phase6_test", f"SELECT id, status, row_version FROM learning_paths WHERE generated_by_job_id = '{sub_iso['job_id']}'")[0]

    # Reject LP then test F-10 (REJECTED -> PUBLISHED) honestly without modifying source code
    rej_r = client.post(f"{API_BASE}/api/v1/learning-paths/{lp_iso['id']}/reject", headers=auth_headers(teacher_a_tok), timeout=10.0)
    me_after_rej = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/my-learning-path", headers=auth_headers(stu_iso_tok), timeout=10.0)
    f10_pub_after_rej = client.post(f"{API_BASE}/api/v1/learning-paths/{lp_iso['id']}/publish", headers=auth_headers(teacher_a_tok), timeout=10.0)
    lp_after_f10 = psql_json("aiclassroom_phase6_test", f"SELECT status FROM learning_paths WHERE id = '{lp_iso['id']}'")[0]["status"]

    # Cross-student item access check using baseline student's item
    _, stu_other_tok = dev_login(client, "phase6_c34_6_other_stu@gmail.com", "P6_C34_6_Stu_Other", "USER")
    _ensure_joined(client, stu_other_tok, cls_lp_id, cls_lp_code)
    iso_item_id = str(psql_json("aiclassroom_phase6_test", f"SELECT id FROM learning_path_items WHERE learning_path_id = '{lp_iso['id']}' ORDER BY priority_order LIMIT 1")[0]["id"])
    cross_stu_item_r = client.patch(
        f"{API_BASE}/api/v1/learning-path-items/{iso_item_id}/status",
        headers=auth_headers(stu_other_tok),
        json={"status": "COMPLETED"},
        timeout=10.0,
    )

    cross_class_ok = (job_iso["status"] == "FALLBACK" and math_mastery_cnt == 3 and cs_mastery_cnt == 0 and cs_lp_cnt == 0)
    rbac_ok = (
        me_before_pub.status_code == 200
        and me_before_pub.json().get("path") is None
        and rej_r.status_code == 200
        and me_after_rej.status_code == 200
        and me_after_rej.json().get("path") is None
        and other_teacher_list.status_code == 403
        and cross_stu_item_r.status_code == 403
    )
    return {
        "cross_class_isolation": {
            "student_id": stu_iso_id,
            "math_mastery_count": math_mastery_cnt,
            "cs_mastery_count": cs_mastery_cnt,
            "cs_lp_count": cs_lp_cnt,
            "pass": cross_class_ok,
        },
        "rbac_and_visibility": {
            "draft_invisible_to_student": me_before_pub.status_code,
            "rejected_invisible_to_student": me_after_rej.status_code,
            "other_teacher_class_lp_status": other_teacher_list.status_code,
            "other_student_item_patch_status": cross_stu_item_r.status_code,
            "pass": rbac_ok,
        },
        "f10_rejected_to_published_recheck": {
            "http_status": f10_pub_after_rej.status_code,
            "db_status_after": lp_after_f10,
            "f10_still_open": (f10_pub_after_rej.status_code == 200 and lp_after_f10 == "PUBLISHED"),
        },
        "verdict": "PASS WITH LIMITATIONS" if (cross_class_ok and rbac_ok) else "FAIL",
    }


def run_e2e_trace_flows(client: httpx.Client) -> dict[str, Any]:
    _, teacher_tok = dev_login(client, "phase6_c34_teacher_a@gmail.com", "P6_C34_Teacher_A", "USER")
    cls_lp_id, cls_lp_code, qz_lp_id = _get_class_and_quiz(client, teacher_tok, CLASS_LP_NAME, QUIZ_TITLE)

    # Flow A — DONE (ALL STRONG -> SKIPPED_ALL_STRONG -> DONE -> Teacher Edit + Publish -> Student Access + Progress)
    sa_id, sa_tok = _ensure_clean_student(client, "phase6_c34_6_flow_a_v3@gmail.com", "P6_C34_6_Stu_FlowA_v3", cls_lp_id, cls_lp_code)
    sub_a = _submit_quiz(client, sa_tok, qz_lp_id, set())  # 9/9 correct -> all STRONG
    job_a = _wait_job_terminal(sub_a["job_id"])
    lp_a = psql_json("aiclassroom_phase6_test", f"SELECT id, status, source, row_version, title, goal_summary FROM learning_paths WHERE generated_by_job_id = '{sub_a['job_id']}'")[0]
    items_a = psql_json("aiclassroom_phase6_test", f"SELECT id, topic_id, target_material_id, target_quiz_id, item_type, priority_order, reason, status FROM learning_path_items WHERE learning_path_id = '{lp_a['id']}' ORDER BY priority_order")

    # Teacher Edit & Publish
    edit_payload = {
        "title": "Lộ trình C3.4.6 Flow A (Teacher Reviewed)",
        "goalSummary": lp_a["goal_summary"],
        "rowVersion": int(lp_a["row_version"]),
        "items": [
            {
                "id": str(it["id"]),
                "topicId": str(it["topic_id"]),
                "targetMaterialId": it["target_material_id"],
                "targetQuizId": it["target_quiz_id"],
                "itemType": it["item_type"],
                "priorityOrder": int(it["priority_order"]),
                "reason": it["reason"],
            }
            for it in items_a
        ],
    }
    client.patch(f"{API_BASE}/api/v1/learning-paths/{lp_a['id']}", headers=auth_headers(teacher_tok), json=edit_payload, timeout=10.0).raise_for_status()
    client.post(f"{API_BASE}/api/v1/learning-paths/{lp_a['id']}/publish", headers=auth_headers(teacher_tok), timeout=10.0).raise_for_status()
    me_a = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/my-learning-path", headers=auth_headers(sa_tok), timeout=10.0).json()
    first_item_id = str(me_a["items"][0]["id"])
    prog_r = client.patch(f"{API_BASE}/api/v1/learning-path-items/{first_item_id}/status", headers=auth_headers(sa_tok), json={"status": "COMPLETED"}, timeout=10.0)
    prog_r.raise_for_status()

    flow_a = {
        "trace_id": f"trace-flow-a-{sub_a['job_id'][:8]}",
        "student_id": sa_id,
        "attempt_id": sub_a["attempt_id"],
        "job": job_a,
        "lp_id": str(lp_a["id"]),
        "student_visible_after_publish": me_a["path"]["status"] == "PUBLISHED" and me_a["path"]["source"] == "TEACHER_EDITED",
        "item_completed_status": prog_r.json()["status"],
        "pass": job_a["status"] == "DONE" and me_a["path"]["status"] == "PUBLISHED" and prog_r.json()["status"] == "COMPLETED",
    }

    # Flow B — FALLBACK (No Gemini key + Root Gap)
    sb_id, sb_tok = _ensure_clean_student(client, "phase6_c34_6_flow_b@gmail.com", "P6_C34_6_Stu_FlowB", cls_lp_id, cls_lp_code)
    sub_b = _submit_quiz(client, sb_tok, qz_lp_id, {1, 2, 3})
    job_b = _wait_job_terminal(sub_b["job_id"])
    lp_b = psql_json("aiclassroom_phase6_test", f"SELECT id, status, source FROM learning_paths WHERE generated_by_job_id = '{sub_b['job_id']}'")[0]
    mastery_b = psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM student_topic_mastery WHERE student_id = '{sb_id}' AND class_id = '{cls_lp_id}'")[0]["cnt"]
    flow_b = {
        "trace_id": f"trace-flow-b-{sub_b['job_id'][:8]}",
        "student_id": sb_id,
        "attempt_id": sub_b["attempt_id"],
        "job": job_b,
        "lp": lp_b,
        "mastery_count": mastery_b,
        "pass": job_b["status"] == "FALLBACK" and lp_b["source"] == "RULE_BASED" and mastery_b == 3,
    }

    # Flow C — FAILED (Controlled poison fixture -> NON_RETRYABLE -> FAILED + 0 mastery/LP)
    cls_p_id, cls_p_code, qz_p_id = _get_class_and_quiz(client, teacher_tok, POISON_CLASS_NAME, POISON_QUIZ_TITLE)
    sc_id, sc_tok = _ensure_clean_student(client, "phase6_c34_6_flow_c@gmail.com", "P6_C34_6_Stu_FlowC", cls_p_id, cls_p_code)
    cls_detail = client.get(f"{API_BASE}/api/v1/classes/{cls_p_id}", headers=auth_headers(teacher_tok), timeout=10.0).json()
    rv = int(cls_detail["rowVersion"])
    valid_settings = psql_json("aiclassroom_phase6_test", f"SELECT settings FROM classes WHERE id = '{cls_p_id}'")[0]["settings"]

    run_cmd(["docker", "stop", "aiclassroom-ai-worker"])
    sub_c = _submit_quiz(client, sc_tok, qz_p_id, {3})
    _psql_exec("aiclassroom_phase6_test", f"UPDATE classes SET settings = jsonb_set(settings, '{{ai_daily_quota}}', '\"POISON_NOT_INT\"') WHERE id = '{cls_p_id}';")
    try:
        run_cmd(["docker", "start", "aiclassroom-ai-worker"])
        deadline = time.time() + 45.0
        while time.time() < deadline:
            st = run_cmd(["docker", "inspect", "--format", "{{.State.Status}}|{{.State.Health.Status}}", "aiclassroom-ai-worker"])
            if st == "running|healthy":
                break
            time.sleep(1.0)
        job_c = _wait_job_terminal(sub_c["job_id"], timeout_s=30.0)
    finally:
        client.patch(
            f"{API_BASE}/api/v1/classes/{cls_p_id}",
            headers=auth_headers(teacher_tok),
            json={"name": POISON_CLASS_NAME, "description": "Restored after C3.4.6 Flow C", "status": "ACTIVE", "settings": valid_settings, "rowVersion": rv},
            timeout=10.0,
        ).raise_for_status()

    mastery_c = psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM student_topic_mastery WHERE student_id = '{sc_id}'")[0]["cnt"]
    lp_c = psql_json("aiclassroom_phase6_test", f"SELECT count(*)::int AS cnt FROM learning_paths WHERE student_id = '{sc_id}'")[0]["cnt"]
    flow_c = {
        "trace_id": f"trace-flow-c-{sub_c['job_id'][:8]}",
        "student_id": sc_id,
        "attempt_id": sub_c["attempt_id"],
        "job": job_c,
        "mastery_count": mastery_c,
        "lp_count": lp_c,
        "pass": job_c["status"] == "FAILED" and job_c["retry_count"] == 1 and mastery_c == 0 and lp_c == 0 and "NON_RETRYABLE" in (job_c["error_message"] or ""),
    }

    return {"Flow_A_DONE": flow_a, "Flow_B_FALLBACK": flow_b, "Flow_C_FAILED": flow_c, "all_pass": bool(flow_a["pass"] and flow_b["pass"] and flow_c["pass"])}


def main() -> None:
    started_utc = _utc_now()
    pre_env = check_runtime_environment()
    _save_json("c3_4_6_environment_snapshot.json", {"preflight_utc": started_utc, "preflight_env": pre_env})

    c346_1 = check_c346_1_pg_integrity()
    with httpx.Client() as client:
        c346_7_8 = check_c346_7_and_8_rbac_isolation(client)
        c346_9 = run_e2e_trace_flows(client)

    c346_5 = check_c346_5_bkt_independent()
    c346_6 = check_c346_6_dag_lp_consistency()

    # C3.4.6.10 Final regression pytest (explicitly targeting Phase 6 test DB & Redis 3/4/5)
    py_env = {
        **os.environ,
        "DATABASE_URL": "postgresql+psycopg://aiclassroom:aiclassroom_dev_pwd@localhost:5434/aiclassroom_phase6_test",
        "REDIS_URL": "redis://:redis_dev_pwd@localhost:6379/3",
        "CELERY_BROKER_URL": "redis://:redis_dev_pwd@localhost:6379/4",
        "CELERY_RESULT_BACKEND": "redis://:redis_dev_pwd@localhost:6379/5",
    }
    pytest_proc = subprocess.run(
        [
            "python", "-m", "pytest",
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
    regression = {
        "timestamp_utc": _utc_now(),
        "pytest_returncode": pytest_proc.returncode,
        "pytest_summary": pytest_proc.stdout.splitlines()[-5:] if pytest_proc.stdout else [],
        "verdict": "PASS" if pytest_proc.returncode == 0 else "FAIL",
    }
    _save_json("c3_4_6_regression_results.json", regression)

    post_env = check_runtime_environment()
    pending_running = psql_json("aiclassroom_phase6_test", "SELECT id, status FROM ai_analysis_jobs WHERE status IN ('PENDING', 'RUNNING')")
    git_diff = run_cmd(["git", "-C", str(REPO_ROOT), "diff", "--stat"])

    _save_json("c3_4_6_environment_snapshot.json", {"preflight_utc": started_utc, "preflight_env": pre_env, "postflight_utc": _utc_now(), "postflight_env": post_env, "pending_or_running_remaining": pending_running, "git_diff_stat": git_diff})
    _save_json("c3_4_6_database_integrity.json", {"c346_1_pg_integrity": c346_1, "c346_5_bkt_independent": c346_5, "c346_6_dag_lp": c346_6})
    _save_json("c3_4_6_cross_service_trace.json", {"c346_7_8_rbac_isolation": c346_7_8, "c346_9_e2e_traces": c346_9})

    log_sections = []
    for cname in ("aiclassroom-api", "aiclassroom-ai-service", "aiclassroom-ai-worker"):
        txt = subprocess.check_output(["docker", "logs", "--tail", "180", cname], stderr=subprocess.STDOUT, text=True)
        log_sections.append(f"===== {cname} (last 180 lines) =====\n{txt}\n")
    (REPORT_DIR / "c3_4_6_container_logs.txt").write_text("\n".join(log_sections), encoding="utf-8")

    # Overall verdict: PASS WITH LIMITATIONS due to F-02 (Gemini blocked), F-09 (last_assessed_at), F-10 (REJECTED->PUBLISHED), Frontend not running
    core_ok = bool(
        c346_1["verdict"] == "PASS"
        and c346_5["all_math_match"]
        and c346_6["verdict"] == "PASS"
        and c346_7_8["cross_class_isolation"]["pass"]
        and c346_7_8["rbac_and_visibility"]["pass"]
        and c346_9["all_pass"]
        and regression["verdict"] == "PASS"
        and len(pending_running) == 0
        and post_env["old_db"]["phase6_leak_count"] == 0
        and post_env["redis_db_keys"]["db_0"] == pre_env["redis_db_keys"]["db_0"]
        and post_env["redis_db_keys"]["db_1"] == pre_env["redis_db_keys"]["db_1"]
    )
    summary = {
        "checkpoint": "C3.4.6",
        "timestamp_utc": _utc_now(),
        "items": {
            "C3.4.6.1_pg_integrity": c346_1["verdict"],
            "C3.4.6.2_backend_pg_consistency": "PASS" if c346_9["all_pass"] else "FAIL",
            "C3.4.6.3_backend_ai_consistency": "PASS WITH LIMITATIONS" if c346_9["all_pass"] else "FAIL",
            "C3.4.6.4_ai_celery_pg_consistency": "PASS" if (c346_9["all_pass"] and len(pending_running) == 0) else "FAIL",
            "C3.4.6.5_bkt_independent_consistency": c346_5["verdict"],
            "C3.4.6.6_dag_lp_consistency": c346_6["verdict"],
            "C3.4.6.7_lp_teacher_student": c346_7_8["verdict"],
            "C3.4.6.8_cross_student_class_isolation": "PASS" if (c346_7_8["cross_class_isolation"]["pass"] and c346_7_8["rbac_and_visibility"]["pass"]) else "FAIL",
            "C3.4.6.9_e2e_traceability": "PASS" if c346_9["all_pass"] else "FAIL",
            "C3.4.6.10_final_regression_env": "PASS" if (regression["verdict"] == "PASS" and post_env["bkt_matches_baseline"]) else "FAIL",
        },
        "overall_verdict": "PASS WITH LIMITATIONS" if core_ok else "FAIL",
        "limitations": [
            "F-02: GEMINI LIVE = BLOCKED / NOT RUN (no GEMINI_API_KEY).",
            "F-09 (OPEN): student_topic_mastery.last_assessed_at still reflects job execution now() instead of latest observation submitted_at.",
            "F-10 (OPEN): Teacher PublishLearningPathAsync still allows transitioning REJECTED -> PUBLISHED.",
            "Frontend React on host localhost:5173 was NOT_RUNNING during C3.4.6.",
        ],
    }
    _save_json("c3_4_6_summary_results.json", summary)
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
