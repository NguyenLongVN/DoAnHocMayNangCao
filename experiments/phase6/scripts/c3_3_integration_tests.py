from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from typing import Any

import httpx

from c3_2_common import (
    API_BASE,
    MATH_SUBJECT_ID,
    PHASE6_OUT_C3,
    auth_headers,
    dev_login,
    psql_json,
    run_cmd,
)

C33_STUDENT_A_EMAIL = "phase6_c33_student_a@gmail.com"
C33_STUDENT_A_NAME = "P6_C33_Student_A"
C33_STUDENT_B_EMAIL = "phase6_c33_student_b@gmail.com"
C33_STUDENT_B_NAME = "P6_C33_Student_B"
C33_STUDENT_C_EMAIL = "phase6_c33_student_c@gmail.com"
C33_STUDENT_C_NAME = "P6_C33_Student_C"

C33_QUIZ_MULTI_TITLE = "[C3.3] BKT Multi Attempt Integration Quiz"
C33_QUIZ_BOUNDARY_TITLE = "[C3.3] Boundary & Filter Quiz"


def _ensure_joined(client: httpx.Client, student_tok: str, class_id: str, join_code: str) -> None:
    s_cls = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(student_tok), timeout=10.0).json()
    if not any(str(c["id"]) == class_id for c in s_cls):
        jr = client.post(
            f"{API_BASE}/api/v1/classes/join",
            headers=auth_headers(student_tok),
            json={"joinCode": join_code},
            timeout=10.0,
        )
        jr.raise_for_status()


def _wait_job_by_attempt(attempt_id: str, timeout_s: float = 20.0) -> dict[str, Any]:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        rows = psql_json(
            "aiclassroom_phase6_test",
            (
                "SELECT id, student_id, class_id, attempt_id, status, retry_count, "
                "fingerprint, result_summary, error_message, locked_at, completed_at, created_at "
                f"FROM ai_analysis_jobs WHERE attempt_id = '{attempt_id}' ORDER BY created_at DESC LIMIT 1"
            ),
        )
        if rows and rows[0]["status"] in ("DONE", "FALLBACK", "FAILED", "CANCELLED"):
            return rows[0]
        time.sleep(0.4)
    raise TimeoutError(f"AI job for attempt {attempt_id} did not finish within {timeout_s}s")


def _wait_latest_job_for_student(student_id: str, min_created_after: str, timeout_s: float = 20.0) -> dict[str, Any]:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        rows = psql_json(
            "aiclassroom_phase6_test",
            (
                "SELECT id, student_id, class_id, attempt_id, status, retry_count, "
                "fingerprint, result_summary, error_message, locked_at, completed_at, created_at "
                f"FROM ai_analysis_jobs WHERE student_id = '{student_id}' "
                f"AND attempt_id IS NULL AND created_at >= '{min_created_after}' "
                "ORDER BY created_at DESC LIMIT 1"
            ),
        )
        if rows and rows[0]["status"] in ("DONE", "FALLBACK", "FAILED", "CANCELLED"):
            return rows[0]
        time.sleep(0.4)
    raise TimeoutError(f"Recalculate AI job for student {student_id} did not finish within {timeout_s}s")


def _fetch_student_mastery(student_id: str) -> list[dict[str, Any]]:
    return psql_json(
        "aiclassroom_phase6_test",
        (
            "SELECT topic_id, mastery_score, previous_mastery_score, trend, "
            "consecutive_strong_count, confidence_level, total_attempts, correct_count, last_assessed_at, updated_at "
            f"FROM student_topic_mastery WHERE student_id = '{student_id}' ORDER BY topic_id"
        ),
    )


def _submit_single_choice_attempt(
    client: httpx.Client,
    student_tok: str,
    quiz_id: str,
    wrong_positions: set[int],
) -> dict[str, Any]:
    st_r = client.post(
        f"{API_BASE}/api/v1/quizzes/{quiz_id}/attempts",
        headers=auth_headers(student_tok),
        timeout=15.0,
    )
    st_r.raise_for_status()
    st_json = st_r.json()
    att_id = str(st_json["attemptId"])
    sess_tok = st_json.get("sessionToken")

    answers_payload = []
    for idx, q_item in enumerate(st_json["questions"], start=1):
        opts = {o["label"]: o for o in q_item["optionsSnapshot"]}
        chosen = opts["B"] if q_item["position"] in wrong_positions else opts["A"]
        answers_payload.append(
            {
                "snapshotId": str(q_item["id"]),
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
        json={"sessionToken": sess_tok, "answers": answers_payload},
        timeout=10.0,
    ).raise_for_status()

    sub_r = client.post(
        f"{API_BASE}/api/v1/attempts/{att_id}/submit",
        headers=auth_headers(student_tok),
        timeout=15.0,
    )
    sub_r.raise_for_status()
    sub_json = sub_r.json()
    job = _wait_job_by_attempt(att_id)

    obs_rows = psql_json(
        "aiclassroom_phase6_test",
        (
            "SELECT aa.id AS source_id, aqs.source_question_id AS question_id, aqs.position, "
            "aqs.topic_weights_snapshot, aa.awarded_points, aqs.max_points, aa.status AS answer_status, "
            "qa.status AS attempt_status, qa.decision AS attempt_decision, qa.submitted_at, qa.attempt_number "
            "FROM attempt_answers aa "
            "JOIN attempt_question_snapshots aqs ON aqs.id = aa.snapshot_id "
            "JOIN quiz_attempts qa ON qa.id = aa.attempt_id "
            f"WHERE qa.id = '{att_id}' ORDER BY aqs.position"
        ),
    )

    return {
        "attempt_id": att_id,
        "submit_response": sub_json,
        "job": job,
        "observations_db": obs_rows,
    }


def _submit_and_grade_short_attempt(
    client: httpx.Client,
    student_tok: str,
    teacher_tok: str,
    quiz_id: str,
    text_answer: str,
    awarded_points: float | None,
) -> dict[str, Any]:
    st_r = client.post(
        f"{API_BASE}/api/v1/quizzes/{quiz_id}/attempts",
        headers=auth_headers(student_tok),
        timeout=15.0,
    )
    st_r.raise_for_status()
    st_json = st_r.json()
    att_id = str(st_json["attemptId"])
    sess_tok = st_json.get("sessionToken")
    snap_id = str(st_json["questions"][0]["id"])

    save_h = {**auth_headers(student_tok)}
    if sess_tok:
        save_h["X-Exam-Session"] = str(sess_tok)
    client.patch(
        f"{API_BASE}/api/v1/attempts/{att_id}/answers",
        headers=save_h,
        json={
            "sessionToken": sess_tok,
            "answers": [{"snapshotId": snap_id, "selectedOptionIds": [], "textAnswer": text_answer, "clientSeq": 1}],
        },
        timeout=10.0,
    ).raise_for_status()

    sub_r = client.post(
        f"{API_BASE}/api/v1/attempts/{att_id}/submit",
        headers=auth_headers(student_tok),
        timeout=15.0,
    )
    sub_r.raise_for_status()
    sub_json = sub_r.json()

    ans_row = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id, status FROM attempt_answers WHERE attempt_id = '{att_id}' LIMIT 1",
    )[0]
    ans_id = str(ans_row["id"])

    grade_resp = None
    job = None
    if awarded_points is not None:
        gr = client.patch(
            f"{API_BASE}/api/v1/attempts/{att_id}/answers/{ans_id}/grade",
            headers=auth_headers(teacher_tok),
            json={"awardedPoints": awarded_points, "feedback": f"P6_C33 grade {awarded_points}"},
            timeout=15.0,
        )
        gr.raise_for_status()
        grade_resp = gr.json()
        job = _wait_job_by_attempt(att_id)

    return {
        "attempt_id": att_id,
        "answer_id": ans_id,
        "submit_response": sub_json,
        "grade_response": grade_resp,
        "job": job,
    }


def main() -> None:
    PHASE6_OUT_C3.mkdir(parents=True, exist_ok=True)
    obs_out_path = PHASE6_OUT_C3 / "c3_3_observation_results.json"
    multi_out_path = PHASE6_OUT_C3 / "c3_3_multi_attempt_results.json"
    conf_out_path = PHASE6_OUT_C3 / "c3_3_confidence_results.json"
    forget_out_path = PHASE6_OUT_C3 / "c3_3_forget_results.json"

    with httpx.Client() as client:
        teacher_id, teacher_tok = dev_login(client, "phase6_teacher_test@gmail.com", "Phase6 Teacher", "USER")
        sa_id, sa_tok = dev_login(client, C33_STUDENT_A_EMAIL, C33_STUDENT_A_NAME, "USER")
        sb_id, sb_tok = dev_login(client, C33_STUDENT_B_EMAIL, C33_STUDENT_B_NAME, "USER")
        sc_id, sc_tok = dev_login(client, C33_STUDENT_C_EMAIL, C33_STUDENT_C_NAME, "USER")

        cls_list = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(teacher_tok), timeout=10.0).json()
        class_id = str(next(c for c in cls_list if c["name"] == "Phase6 Test Class")["id"])
        join_code = str(
            client.get(f"{API_BASE}/api/v1/classes/{class_id}", headers=auth_headers(teacher_tok), timeout=10.0).json()["joinCode"]
        )
        for tok in (sa_tok, sb_tok, sc_tok):
            _ensure_joined(client, tok, class_id, join_code)

        topics = client.get(
            f"{API_BASE}/api/v1/subjects/{MATH_SUBJECT_ID}/topics",
            headers=auth_headers(teacher_tok),
            timeout=10.0,
        ).json()
        topic_by_slug = {t["slug"]: str(t["id"]) for t in topics}
        t1_id = topic_by_slug["p6-topic-1-co-ban"]
        t2_id = topic_by_slug["p6-topic-2-trung-cap"]
        t3_id = topic_by_slug["p6-topic-3-nang-cao"]

        # Create/lookup Quiz 1: [C3.3] BKT Multi Attempt Integration Quiz
        qz_list = client.get(f"{API_BASE}/api/v1/classes/{class_id}/quizzes", headers=auth_headers(teacher_tok), timeout=10.0).json()
        qz_multi = next((q for q in qz_list if q["title"] == C33_QUIZ_MULTI_TITLE), None)
        if qz_multi is None:
            q_ids = []
            for pos, (tid, prompt, ok_a, bad_a) in enumerate(
                [
                    (t1_id, "[P6_C33] T1: 6 + 7 = ?", "13", "12"),
                    (t2_id, "[P6_C33] T2: 8 * 4 = ?", "32", "28"),
                    (t3_id, "[P6_C33] T3: 45 / 9 = ?", "5", "6"),
                ],
                start=1,
            ):
                qr = client.post(
                    f"{API_BASE}/api/v1/questions",
                    headers=auth_headers(teacher_tok),
                    json={
                        "subjectId": MATH_SUBJECT_ID,
                        "type": "SINGLE",
                        "content": prompt,
                        "explanation": "P6_C33 multi-attempt question",
                        "difficulty": pos,
                        "options": [
                            {"label": "A", "content": ok_a, "isCorrect": True, "position": 1},
                            {"label": "B", "content": bad_a, "isCorrect": False, "position": 2},
                        ],
                        "topics": [{"topicId": tid, "weight": 1.0}],
                    },
                    timeout=10.0,
                )
                qr.raise_for_status()
                q_ids.append(str(qr.json()["id"]))

            qz_r = client.post(
                f"{API_BASE}/api/v1/classes/{class_id}/quizzes",
                headers=auth_headers(teacher_tok),
                json={
                    "title": C33_QUIZ_MULTI_TITLE,
                    "description": "P6_C33 Multi-Attempt BKT & Confidence Quiz",
                    "selectionMode": "MANUAL",
                    "questions": [{"questionId": qid, "position": idx, "maxPoints": 10.0} for idx, qid in enumerate(q_ids, start=1)],
                    "maxScore": 30.0,
                    "durationMinutes": 60,
                    "maxAttempts": 10,
                    "shuffleQuestions": False,
                    "shuffleOptions": False,
                },
                timeout=15.0,
            )
            qz_r.raise_for_status()
            qz_multi_id = str(qz_r.json()["id"])
            client.post(f"{API_BASE}/api/v1/quizzes/{qz_multi_id}/publish", headers=auth_headers(teacher_tok), timeout=10.0).raise_for_status()
        else:
            qz_multi_id = str(qz_multi["id"])

        # Create/lookup Quiz 2: [C3.3] Boundary & Filter Quiz
        qz_bound = next((q for q in qz_list if q["title"] == C33_QUIZ_BOUNDARY_TITLE), None)
        if qz_bound is None:
            q_short = client.post(
                f"{API_BASE}/api/v1/questions",
                headers=auth_headers(teacher_tok),
                json={
                    "subjectId": MATH_SUBJECT_ID,
                    "type": "SHORT",
                    "content": "[P6_C33_Bound] Giai thich ngan",
                    "explanation": "P6_C33 threshold boundary and status filter question",
                    "difficulty": 2,
                    "acceptedAnswers": ["EXACT_TOKEN_NEVER_MATCHED"],
                    "options": [],
                    "topics": [{"topicId": t1_id, "weight": 1.0}],
                },
                timeout=10.0,
            )
            q_short.raise_for_status()
            q_short_id = str(q_short.json()["id"])

            qz_b = client.post(
                f"{API_BASE}/api/v1/classes/{class_id}/quizzes",
                headers=auth_headers(teacher_tok),
                json={
                    "title": C33_QUIZ_BOUNDARY_TITLE,
                    "description": "P6_C33 Threshold 0.69/0.70/0.71 & Status Filter Quiz",
                    "selectionMode": "MANUAL",
                    "questions": [{"questionId": q_short_id, "position": 1, "maxPoints": 10.0}],
                    "maxScore": 10.0,
                    "durationMinutes": 120,
                    "maxAttempts": 10,
                    "shuffleQuestions": False,
                    "shuffleOptions": False,
                },
                timeout=15.0,
            )
            qz_b.raise_for_status()
            qz_bound_id = str(qz_b.json()["id"])
            client.post(f"{API_BASE}/api/v1/quizzes/{qz_bound_id}/publish", headers=auth_headers(teacher_tok), timeout=10.0).raise_for_status()
        else:
            qz_bound_id = str(qz_bound["id"])

        # Refuse accidental duplicate runs on C3.3 quizzes
        existing_c33 = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT count(*) AS cnt FROM quiz_attempts WHERE quiz_id IN ('{qz_multi_id}', '{qz_bound_id}')",
        )[0]["cnt"]
        if existing_c33 > 0:
            raise RuntimeError(f"C3.3 quizzes already contain {existing_c33} attempts; refusing duplicate execution.")

        # ------------------------------------------------------------------
        # 1. Student A: 3 consecutive attempts
        #    T1: Sai -> Dung -> Dung
        #    T2: Dung -> Dung -> Dung (all correct sequence + confidence >= 0.30)
        #    T3: Sai -> Sai -> Sai    (all wrong sequence + confidence >= 0.30 -> GAP -> actionable)
        # ------------------------------------------------------------------
        sa_steps = []
        # Attempt 1: wrong T1 (pos 1), right T2 (pos 2), wrong T3 (pos 3)
        # Attempt 2 & 3: right T1 (pos 1), right T2 (pos 2), wrong T3 (pos 3)
        for att_idx, wrong_set in enumerate(({1, 3}, {3}, {3}), start=1):
            res = _submit_single_choice_attempt(client, sa_tok, qz_multi_id, wrong_set)
            res["attempt_seq"] = att_idx
            res["mastery_snapshot_after"] = _fetch_student_mastery(sa_id)
            sa_steps.append(res)
            if att_idx < 3:
                time.sleep(1.1)

        # ------------------------------------------------------------------
        # 2. Student B: 3 independent attempts on same quiz (T1: Dung -> Sai -> Dung; T2: Sai -> Dung -> Sai; T3: Dung -> Dung -> Dung)
        # ------------------------------------------------------------------
        sb_steps = []
        for att_idx, wrong_set in enumerate(({2}, {1}, {2}), start=1):
            res = _submit_single_choice_attempt(client, sb_tok, qz_multi_id, wrong_set)
            res["attempt_seq"] = att_idx
            res["mastery_snapshot_after"] = _fetch_student_mastery(sb_id)
            sb_steps.append(res)

        # ------------------------------------------------------------------
        # 3. Student C: Threshold boundary (0.69, 0.70, 0.71) + Status Filtering (VOID, NEEDS_MANUAL, IN_PROGRESS)
        # ------------------------------------------------------------------
        sc_steps = []
        for label, ans_txt, pts in (
            ("boundary_0.69", "c33_069", 6.9),
            ("boundary_0.70", "c33_070", 7.0),
            ("boundary_0.71", "c33_071", 7.1),
            ("to_be_voided", "c33_void", 10.0),
            ("needs_manual_ungraded", "c33_manual", None),
        ):
            r_step = _submit_and_grade_short_attempt(client, sc_tok, teacher_tok, qz_bound_id, ans_txt, pts)
            r_step["label"] = label
            r_step["awarded_points"] = pts
            r_step["mastery_after"] = _fetch_student_mastery(sc_id)
            sc_steps.append(r_step)

        # Start Attempt 6 and leave IN_PROGRESS
        st_inprog = client.post(
            f"{API_BASE}/api/v1/quizzes/{qz_bound_id}/attempts",
            headers=auth_headers(sc_tok),
            timeout=15.0,
        )
        st_inprog.raise_for_status()
        inprog_json = st_inprog.json()
        inprog_att_id = str(inprog_json["attemptId"])
        inprog_sess = inprog_json.get("sessionToken")
        inprog_h = {**auth_headers(sc_tok)}
        if inprog_sess:
            inprog_h["X-Exam-Session"] = str(inprog_sess)
        client.patch(
            f"{API_BASE}/api/v1/attempts/{inprog_att_id}/answers",
            headers=inprog_h,
            json={
                "sessionToken": inprog_sess,
                "answers": [{"snapshotId": str(inprog_json["questions"][0]["id"]), "selectedOptionIds": [], "textAnswer": "in_prog", "clientSeq": 1}],
            },
            timeout=10.0,
        ).raise_for_status()

        # Void Attempt 4 via Teacher API -> RecalculateAfterVoidAsync triggers full replay
        void_att_id = sc_steps[3]["attempt_id"]
        void_mark_time = psql_json("aiclassroom_phase6_test", "SELECT now() AS ts")[0]["ts"]
        void_r = client.patch(
            f"{API_BASE}/api/v1/attempts/{void_att_id}/decision",
            headers=auth_headers(teacher_tok),
            json={"decision": "VOID"},
            timeout=15.0,
        )
        void_r.raise_for_status()
        recalc_job = _wait_latest_job_for_student(sc_id, str(void_mark_time))
        sc_mastery_after_filter = _fetch_student_mastery(sc_id)

        # ------------------------------------------------------------------
        # 4. Controlled Docker Worker tests for Dedup source_id + Multi-day/UTC/Missing-timestamp Forget (TC-3.3-08 & TC-3.3-11..15)
        # ------------------------------------------------------------------
        worker_norm_dedup_py = """
import json
from app.scoring.replay import replay_from_raw_records
t1 = '00000000-0000-0000-0000-000000000001'
recs = [
    {'source_id': 'src-dedup-1', 'student_id': 'stu-d', 'question_id': 'q1', 'question_type': 'SINGLE', 'awarded_points': 10.0, 'max_points': 10.0, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-01T10:00:00Z', 'attempt_number': 1},
    {'source_id': 'src-dedup-1', 'student_id': 'stu-d', 'question_id': 'q1', 'question_type': 'SINGLE', 'awarded_points': 10.0, 'max_points': 10.0, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-01T10:00:00Z', 'attempt_number': 1},
]
norm, evals = replay_from_raw_records(recs, valid_topic_ids=[t1])
ev = evals[('stu-d', t1)]
print(json.dumps({
    'skipped_duplicate_count': norm.skipped_duplicate_count,
    'valid_obs_count': len(norm.observations),
    'total_attempts': ev.total_attempts,
    'correct_count': ev.correct_count,
    'mastery_score': ev.mastery_score,
    'confidence_level': ev.confidence_level,
}))
"""
        dedup_check = json.loads(run_cmd(["docker", "exec", "aiclassroom-ai-worker", "python", "-c", worker_norm_dedup_py]))

        worker_forget_py = """
import json
from app.scoring.replay import replay_from_raw_records
t1 = '00000000-0000-0000-0000-000000000001'
def run_case(obs_list):
    norm, evals = replay_from_raw_records(obs_list, valid_topic_ids=[t1])
    sid = obs_list[0]['student_id']
    ev = evals[(sid, t1)]
    return {
        'observations': [{'source_id': o.source_id, 'delta_days': o.delta_days, 'correct': o.correct, 'submitted_at_utc': o.submitted_at.isoformat()} for o in norm.observations],
        'issues': [i.model_dump() for i in norm.issues],
        'traces': [t.model_dump() for t in ev.traces],
        'mastery_score': ev.mastery_score,
        'total_attempts': ev.total_attempts,
        'confidence_level': ev.confidence_level,
    }

# TC-3.3-10 exact same timestamp (0s) & same UTC day (3600s = 1h)
c_same_0 = run_case([
    {'source_id': 's0a', 'student_id': 'stu-10a', 'question_id': 'q1', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-01T10:00:00Z', 'attempt_number': 1},
    {'source_id': 's0b', 'student_id': 'stu-10a', 'question_id': 'q2', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-01T10:00:00Z', 'attempt_number': 1},
])
c_same_1h = run_case([
    {'source_id': 's0c', 'student_id': 'stu-10b', 'question_id': 'q1', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-01T10:00:00Z', 'attempt_number': 1},
    {'source_id': 's0d', 'student_id': 'stu-10b', 'question_id': 'q2', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-01T11:00:00Z', 'attempt_number': 2},
])
# TC-3.3-11: exact 1.0 day gap
c_1d = run_case([
    {'source_id': 's1a', 'student_id': 'stu-11', 'question_id': 'q1', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-01T10:00:00Z', 'attempt_number': 1},
    {'source_id': 's1b', 'student_id': 'stu-11', 'question_id': 'q2', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-02T10:00:00Z', 'attempt_number': 2},
])
# TC-3.3-12: exact 7.0 day gap
c_7d = run_case([
    {'source_id': 's7a', 'student_id': 'stu-12', 'question_id': 'q1', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-01T10:00:00Z', 'attempt_number': 1},
    {'source_id': 's7b', 'student_id': 'stu-12', 'question_id': 'q2', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-08T10:00:00Z', 'attempt_number': 2},
])
# TC-3.3-13: 30.0 day gap
c_30d = run_case([
    {'source_id': 's30a', 'student_id': 'stu-13', 'question_id': 'q1', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-11-01T10:00:00Z', 'attempt_number': 1},
    {'source_id': 's30b', 'student_id': 'stu-13', 'question_id': 'q2', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-01T10:00:00Z', 'attempt_number': 2},
])
# TC-3.3-14: UTC vs +07:00 timezone boundary (2026-12-08T23:55:00+07:00 == 16:55Z, and 2026-12-08T17:05:00Z == 00:05+07:00 -> exactly 10 min = 600s apart, plus 23:55Z vs 00:05Z next day = 600s apart)
c_utc_vn = run_case([
    {'source_id': 'su1', 'student_id': 'stu-14a', 'question_id': 'q1', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-08T23:55:00+07:00', 'attempt_number': 1},
    {'source_id': 'su2', 'student_id': 'stu-14a', 'question_id': 'q2', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-08T17:05:00Z', 'attempt_number': 2},
])
c_utc_mid = run_case([
    {'source_id': 'su3', 'student_id': 'stu-14b', 'question_id': 'q1', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-08T23:55:00Z', 'attempt_number': 1},
    {'source_id': 'su4', 'student_id': 'stu-14b', 'question_id': 'q2', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-09T00:05:00Z', 'attempt_number': 2},
])
# TC-3.3-15: Missing submitted_at
norm_miss, evals_miss = replay_from_raw_records([
    {'source_id': 'sm1', 'student_id': 'stu-15', 'question_id': 'q1', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': '2026-12-01T10:00:00Z', 'attempt_number': 1},
    {'source_id': 'sm_null', 'student_id': 'stu-15', 'question_id': 'q2', 'question_type': 'SINGLE', 'awarded_points': 10, 'max_points': 10, 'topic_weights_snapshot': [{'topic_id': t1, 'weight': 1.0}], 'submitted_at': None, 'attempt_number': 2},
], valid_topic_ids=[t1])
c_missing_ts = {
    'valid_obs_count': len(norm_miss.observations),
    'issues': [i.model_dump() for i in norm_miss.issues],
    'total_attempts': evals_miss[('stu-15', t1)].total_attempts,
    'mastery_score': evals_miss[('stu-15', t1)].mastery_score,
}

print(json.dumps({
    'same_day_0s': c_same_0,
    'same_day_1h': c_same_1h,
    'gap_1d': c_1d,
    'gap_7d': c_7d,
    'gap_30d': c_30d,
    'utc_vn_boundary': c_utc_vn,
    'utc_midnight_boundary': c_utc_mid,
    'missing_timestamp': c_missing_ts,
}))
"""
        forget_worker_data = json.loads(run_cmd(["docker", "exec", "aiclassroom-ai-worker", "python", "-c", worker_forget_py]))

    # Write 4 structured output files
    now_iso = datetime.now(timezone.utc).isoformat()
    fixtures_meta = {
        "teacher_id": teacher_id,
        "class_id": class_id,
        "student_a": {"id": sa_id, "email": C33_STUDENT_A_EMAIL},
        "student_b": {"id": sb_id, "email": C33_STUDENT_B_EMAIL},
        "student_c": {"id": sc_id, "email": C33_STUDENT_C_EMAIL},
        "quiz_multi_id": qz_multi_id,
        "quiz_boundary_id": qz_bound_id,
        "topics": {"T1": t1_id, "T2": t2_id, "T3": t3_id},
    }

    obs_payload = {
        "checkpoint": "C3.3-observations",
        "timestamp_utc": now_iso,
        "fixtures": fixtures_meta,
        "TC-3.3-05_and_06_boundary_and_fractional": sc_steps[:3],
        "TC-3.3-08_dedup_normalizer": dedup_check,
        "TC-3.3-09_invalid_status_filtering": {
            "voided_attempt_id": void_att_id,
            "void_api_status": void_r.status_code,
            "ungraded_needs_manual_attempt_id": sc_steps[4]["attempt_id"],
            "in_progress_attempt_id": inprog_att_id,
            "recalculate_job": recalc_job,
            "mastery_after_before_void": sc_steps[3]["mastery_after"],
            "mastery_after_void_and_filter": sc_mastery_after_filter,
        },
    }
    obs_out_path.write_text(json.dumps(obs_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    multi_payload = {
        "checkpoint": "C3.3-multi-attempt",
        "timestamp_utc": now_iso,
        "fixtures": fixtures_meta,
        "student_a_steps": sa_steps,
        "student_b_steps": sb_steps,
    }
    multi_out_path.write_text(json.dumps(multi_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    conf_payload = {
        "checkpoint": "C3.3-confidence",
        "timestamp_utc": now_iso,
        "student_a_progression": [
            {
                "attempt_seq": s["attempt_seq"],
                "job_status": s["job"]["status"],
                "llm_status": (s["job"].get("result_summary") or {}).get("llm_status"),
                "root_gaps_count": (s["job"].get("result_summary") or {}).get("root_gaps_count"),
                "mastery": s["mastery_snapshot_after"],
            }
            for s in sa_steps
        ],
    }
    conf_out_path.write_text(json.dumps(conf_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    # Compute actual delta_days observed in real Student A DB attempts
    real_t1_times = [
        datetime.fromisoformat(s["observations_db"][0]["submitted_at"]) for s in sa_steps
    ]
    real_deltas = [0.0] + [
        round(max(0.0, (real_t1_times[i] - real_t1_times[i - 1]).total_seconds() / 86400.0), 6)
        for i in range(1, len(real_t1_times))
    ]
    forget_payload = {
        "checkpoint": "C3.3-forget",
        "timestamp_utc": now_iso,
        "real_same_day_attempts_student_a": {
            "submitted_at_utc": [t.isoformat() for t in real_t1_times],
            "computed_delta_days": real_deltas,
        },
        "worker_controlled_forget_cases": forget_worker_data,
    }
    forget_out_path.write_text(json.dumps(forget_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    print(
        json.dumps(
            {
                "student_a_final_mastery": sa_steps[-1]["mastery_snapshot_after"],
                "student_b_final_mastery": sb_steps[-1]["mastery_snapshot_after"],
                "student_c_after_filter": sc_mastery_after_filter,
                "dedup_check": dedup_check,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
