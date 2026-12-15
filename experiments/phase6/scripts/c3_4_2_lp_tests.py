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
    check_runtime_environment,
    dev_login,
    psql_json,
)

CS_SUBJECT_ID = "11111111-1111-1111-1111-111111111102"

CLASS_LP_NAME = "P6_C34_Class_LP"
CLASS_CS_NAME = "P6_C34_Class_MultiRoot_CS"
CLASS_AUTO_NAME = "P6_C34_Class_AutoApprove"


def _ensure_joined(client: httpx.Client, student_tok: str, class_id: str, join_code: str) -> None:
    cls_list = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(student_tok), timeout=10.0).json()
    if not any(str(c["id"]) == class_id for c in cls_list):
        jr = client.post(
            f"{API_BASE}/api/v1/classes/join",
            headers=auth_headers(student_tok),
            json={"joinCode": join_code},
            timeout=10.0,
        )
        jr.raise_for_status()


def _create_single_q(client: httpx.Client, teacher_tok: str, subject_id: str, topic_id: str, prompt: str, diff: int = 1) -> str:
    r = client.post(
        f"{API_BASE}/api/v1/questions",
        headers=auth_headers(teacher_tok),
        json={
            "subjectId": subject_id,
            "type": "SINGLE",
            "content": prompt,
            "explanation": "P6_C34 LP generation test question",
            "difficulty": diff,
            "options": [
                {"label": "A", "content": "Dap an dung", "isCorrect": True, "position": 1},
                {"label": "B", "content": "Dap an sai", "isCorrect": False, "position": 2},
            ],
            "topics": [{"topicId": topic_id, "weight": 1.0}],
        },
        timeout=10.0,
    )
    r.raise_for_status()
    return str(r.json()["id"])


def _create_published_quiz(
    client: httpx.Client,
    teacher_tok: str,
    class_id: str,
    title: str,
    question_ids: list[str],
    max_attempts: int = 5,
) -> str:
    r = client.post(
        f"{API_BASE}/api/v1/classes/{class_id}/quizzes",
        headers=auth_headers(teacher_tok),
        json={
            "title": title,
            "description": f"{title} isolated fixture",
            "selectionMode": "MANUAL",
            "questions": [
                {"questionId": qid, "position": idx, "maxPoints": 10.0}
                for idx, qid in enumerate(question_ids, start=1)
            ],
            "maxScore": float(len(question_ids) * 10),
            "durationMinutes": 60,
            "maxAttempts": max_attempts,
            "shuffleQuestions": False,
            "shuffleOptions": False,
        },
        timeout=15.0,
    )
    r.raise_for_status()
    qid = str(r.json()["id"])
    client.post(f"{API_BASE}/api/v1/quizzes/{qid}/publish", headers=auth_headers(teacher_tok), timeout=10.0).raise_for_status()
    return qid


def _submit_quiz_and_wait(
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

    sub_r = client.post(f"{API_BASE}/api/v1/attempts/{att_id}/submit", headers=auth_headers(student_tok), timeout=15.0)
    sub_r.raise_for_status()

    deadline = time.time() + 20.0
    job: dict[str, Any] | None = None
    while time.time() < deadline:
        rows = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, status, result_summary, fingerprint, completed_at FROM ai_analysis_jobs WHERE attempt_id = '{att_id}'",
        )
        if rows and rows[0]["status"] in ("DONE", "FALLBACK", "FAILED", "CANCELLED"):
            job = rows[0]
            break
        time.sleep(0.4)
    if not job:
        raise TimeoutError(f"Job for attempt {att_id} timed out")

    job_id = str(job["id"])
    lp = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id, student_id, class_id, generated_by_job_id, title, goal_summary, status, source, mastery_snapshot, fingerprint, published_at, row_version FROM learning_paths WHERE generated_by_job_id = '{job_id}'",
    )[0]
    items = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id, topic_id, target_material_id, target_quiz_id, item_type, priority_order, reason, status FROM learning_path_items WHERE learning_path_id = '{lp['id']}' ORDER BY priority_order ASC",
    )
    return {
        "attempt_id": att_id,
        "job": job,
        "learning_path": lp,
        "items": items,
    }


def main() -> None:
    out_dir = PHASE6_OUT_C3 / "c34_2_learning_path"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "c3_4_2_lp_results.json"

    with httpx.Client() as client:
        # 1. Create dedicated C3.4 Teacher & Classes (never touching C2/C3.2/C3.3 class or MATH DAG!)
        teacher_id, teacher_tok = dev_login(client, "phase6_c34_teacher_a@gmail.com", "P6_C34_Teacher_A", "USER")

        # Existing MATH topics T1 -> T2 -> T3
        math_topics = client.get(
            f"{API_BASE}/api/v1/subjects/{MATH_SUBJECT_ID}/topics",
            headers=auth_headers(teacher_tok),
            timeout=10.0,
        ).json()
        by_slug = {t["slug"]: str(t["id"]) for t in math_topics}
        t1_id = by_slug["p6-topic-1-co-ban"]
        t2_id = by_slug["p6-topic-2-trung-cap"]
        t3_id = by_slug["p6-topic-3-nang-cao"]

        # Lookup/create 3 isolated C3.4 classes (idempotent on re-run after partial setup)
        existing_classes = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(teacher_tok), timeout=10.0).json()

        def _get_or_create_class(name: str, subject_id: str, desc: str, settings: dict | None = None) -> tuple[str, str]:
            match = next((c for c in existing_classes if c["name"] == name), None)
            if match is None:
                body: dict[str, Any] = {"subjectId": subject_id, "name": name, "description": desc}
                if settings is not None:
                    body["settings"] = settings
                cr = client.post(f"{API_BASE}/api/v1/classes", headers=auth_headers(teacher_tok), json=body, timeout=15.0)
                cr.raise_for_status()
                cdata = cr.json()
            else:
                cr = client.get(f"{API_BASE}/api/v1/classes/{match['id']}", headers=auth_headers(teacher_tok), timeout=10.0)
                cr.raise_for_status()
                cdata = cr.json()
            return str(cdata["id"]), str(cdata["joinCode"])

        cls_lp_id, cls_lp_code = _get_or_create_class(
            CLASS_LP_NAME, MATH_SUBJECT_ID, "P6_C34 LP Test Class (auto_approve=false)"
        )
        cls_cs_id, cls_cs_code = _get_or_create_class(
            CLASS_CS_NAME, CS_SUBJECT_ID, "P6_C34 Multi-Root CS DAG Class"
        )
        cls_auto_id, cls_auto_code = _get_or_create_class(
            CLASS_AUTO_NAME, MATH_SUBJECT_ID, "P6_C34 AutoApprove Class", settings={"ai_auto_approve": True, "ai_daily_quota": 50}
        )

        # Add 1 CLEAN LINK material tagged to T1 inside CLASS_LP_NAME (lookup first)
        existing_mats = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/materials", headers=auth_headers(teacher_tok), timeout=10.0).json()
        mat_match = next((m for m in existing_mats if m["title"] == "[P6_C34] Tai lieu On tap T1 Co ban"), None)
        if mat_match is None:
            mat_r = client.post(
                f"{API_BASE}/api/v1/classes/{cls_lp_id}/materials",
                headers=auth_headers(teacher_tok),
                json={
                    "title": "[P6_C34] Tai lieu On tap T1 Co ban",
                    "description": "Clean LINK material for REVIEW_MATERIAL mapping",
                    "materialType": "LINK",
                    "externalUrl": "https://example.org/p6-c34-t1",
                    "topicIds": [t1_id],
                },
                timeout=10.0,
            )
            mat_r.raise_for_status()
            t1_material_id = str(mat_r.json()["id"])
        else:
            t1_material_id = str(mat_match["id"])

        # CS subject multi-root DAG: CS_R1 -> CS_Leaf, CS_R2 -> CS_Leaf (cls_cs_id already exists so teacher is authorized!)
        cs_topics = client.get(
            f"{API_BASE}/api/v1/subjects/{CS_SUBJECT_ID}/topics",
            headers=auth_headers(teacher_tok),
            timeout=10.0,
        ).json()
        cs_by_slug = {t["slug"]: str(t["id"]) for t in cs_topics}

        def _mk_cs_topic(name: str, slug: str, order: int) -> tuple[str, bool]:
            if slug in cs_by_slug:
                return cs_by_slug[slug], False
            tr = client.post(
                f"{API_BASE}/api/v1/subjects/{CS_SUBJECT_ID}/topics",
                headers=auth_headers(teacher_tok),
                json={"subjectId": CS_SUBJECT_ID, "parentId": None, "name": name, "slug": slug, "sortOrder": order},
                timeout=10.0,
            )
            tr.raise_for_status()
            return str(tr.json()["id"]), True

        cs_r1_id, _ = _mk_cs_topic("P6_C34 CS Root 1", "p6-c34-cs-r1", 1)
        cs_r2_id, _ = _mk_cs_topic("P6_C34 CS Root 2", "p6-c34-cs-r2", 2)
        cs_leaf_id, leaf_created = _mk_cs_topic("P6_C34 CS Leaf", "p6-c34-cs-leaf", 3)
        if leaf_created:
            for prereq_id in (cs_r1_id, cs_r2_id):
                client.post(
                    f"{API_BASE}/api/v1/topics/{cs_leaf_id}/prerequisites",
                    headers=auth_headers(teacher_tok),
                    json={"prerequisiteTopicId": prereq_id},
                    timeout=10.0,
                ).raise_for_status()

        # Quizzes for MATH CLASS_LP:
        # Quiz A (9 distinct Qs: pos 1-3 = T1, pos 4-6 = T2, pos 7-9 = T3 -> 1 attempt gives confidence=0.500 >= 0.30!)
        math_9q_ids = (
            [_create_single_q(client, teacher_tok, MATH_SUBJECT_ID, t1_id, f"[P6_C34] MATH T1 Q{i}", 1) for i in range(1, 4)]
            + [_create_single_q(client, teacher_tok, MATH_SUBJECT_ID, t2_id, f"[P6_C34] MATH T2 Q{i}", 2) for i in range(1, 4)]
            + [_create_single_q(client, teacher_tok, MATH_SUBJECT_ID, t3_id, f"[P6_C34] MATH T3 Q{i}", 3) for i in range(1, 4)]
        )
        qz_math_9q = _create_published_quiz(client, teacher_tok, cls_lp_id, "[C3.4.2] MATH Comprehensive 9Q Quiz", math_9q_ids)

        # Quiz B (3 Qs: 1 per topic -> 1 attempt gives conf=0.104 < 0.30 INSUFFICIENT_DATA)
        math_3q_ids = [
            _create_single_q(client, teacher_tok, MATH_SUBJECT_ID, t1_id, "[P6_C34] LowConf T1", 1),
            _create_single_q(client, teacher_tok, MATH_SUBJECT_ID, t2_id, "[P6_C34] LowConf T2", 2),
            _create_single_q(client, teacher_tok, MATH_SUBJECT_ID, t3_id, "[P6_C34] LowConf T3", 3),
        ]
        qz_math_3q = _create_published_quiz(client, teacher_tok, cls_lp_id, "[C3.4.2] MATH LowConf 3Q Quiz", math_3q_ids)

        # Quiz CS (9 distinct Qs: pos 1-3 = CS_R1, pos 4-6 = CS_R2, pos 7-9 = CS_Leaf)
        cs_9q_ids = (
            [_create_single_q(client, teacher_tok, CS_SUBJECT_ID, cs_r1_id, f"[P6_C34] CS R1 Q{i}", 1) for i in range(1, 4)]
            + [_create_single_q(client, teacher_tok, CS_SUBJECT_ID, cs_r2_id, f"[P6_C34] CS R2 Q{i}", 1) for i in range(1, 4)]
            + [_create_single_q(client, teacher_tok, CS_SUBJECT_ID, cs_leaf_id, f"[P6_C34] CS Leaf Q{i}", 2) for i in range(1, 4)]
        )
        qz_cs_9q = _create_published_quiz(client, teacher_tok, cls_cs_id, "[C3.4.2] CS Multi-Root 9Q Quiz", cs_9q_ids)

        # Quiz AutoApprove (reusing math_9q_ids in cls_auto_id)
        qz_auto_9q = _create_published_quiz(client, teacher_tok, cls_auto_id, "[C3.4.2] AutoApprove 9Q Quiz", math_9q_ids)

        test_cases: dict[str, Any] = {}

        # LP-01: 1 Root Gap (T1=GAP, T2=STRONG, T3=STRONG) in CLASS_LP
        s1_id, s1_tok = dev_login(client, "phase6_c34_stu_1root@gmail.com", "P6_C34_Stu_OneRoot", "USER")
        _ensure_joined(client, s1_tok, cls_lp_id, cls_lp_code)
        res_01 = _submit_quiz_and_wait(client, s1_tok, qz_math_9q, {1, 2, 3})
        sum_01 = res_01["job"]["result_summary"]
        items_01 = res_01["items"]
        test_cases["LP-01_single_root_gap"] = {
            "student_id": s1_id,
            "class_id": cls_lp_id,
            "data": res_01,
            "pass": (
                res_01["learning_path"]["status"] == "DRAFT"
                and res_01["learning_path"]["published_at"] is None
                and sum_01["root_gaps_count"] == 1
                and sum_01["downstream_gaps_count"] == 0
                and sum_01["recommendation_types"] == ["REMEDIAL_GAP", "MAINTENANCE", "MAINTENANCE"]
                and [i["topic_id"] for i in items_01] == [t1_id, t2_id, t3_id]
                and items_01[0]["item_type"] == "REVIEW_MATERIAL"
                and items_01[0]["target_material_id"] == t1_material_id
                and items_01[1]["item_type"] == "PRACTICE_QUIZ"
                and items_01[1]["target_quiz_id"] is None
            ),
        }

        # LP-02: Multiple Root Gaps (CS_R1=GAP, CS_R2=GAP, CS_Leaf=STRONG) in CLASS_CS
        s2_id, s2_tok = dev_login(client, "phase6_c34_stu_multiroot@gmail.com", "P6_C34_Stu_MultiRoot", "USER")
        _ensure_joined(client, s2_tok, cls_cs_id, cls_cs_code)
        res_02 = _submit_quiz_and_wait(client, s2_tok, qz_cs_9q, {1, 2, 3, 4, 5, 6})
        sum_02 = res_02["job"]["result_summary"]
        items_02 = res_02["items"]
        cs_topic_set = {cs_r1_id, cs_r2_id, cs_leaf_id}
        test_cases["LP-02_multiple_root_gaps_and_cross_class"] = {
            "student_id": s2_id,
            "class_id": cls_cs_id,
            "data": res_02,
            "no_math_topic_leak": all(i["topic_id"] in cs_topic_set for i in items_02),
            "pass": (
                res_02["learning_path"]["status"] == "DRAFT"
                and res_02["learning_path"]["class_id"] == cls_cs_id
                and sum_02["root_gaps_count"] == 2
                and sum_02["downstream_gaps_count"] == 0
                and sum_02["recommendation_types"] == ["REMEDIAL_GAP", "REMEDIAL_GAP", "MAINTENANCE"]
                and items_02[-1]["topic_id"] == cs_leaf_id
                and all(i["topic_id"] in cs_topic_set for i in items_02)
            ),
        }

        # LP-03: Root Gap + Downstream Gaps (T1=GAP, T2=GAP, T3=GAP)
        s3_id, s3_tok = dev_login(client, "phase6_c34_stu_rootdown@gmail.com", "P6_C34_Stu_RootDown", "USER")
        _ensure_joined(client, s3_tok, cls_lp_id, cls_lp_code)
        res_03 = _submit_quiz_and_wait(client, s3_tok, qz_math_9q, set(range(1, 10)))
        sum_03 = res_03["job"]["result_summary"]
        items_03 = res_03["items"]
        test_cases["LP-03_root_and_downstream_gaps"] = {
            "student_id": s3_id,
            "class_id": cls_lp_id,
            "data": res_03,
            "pass": (
                sum_03["root_gaps_count"] == 1
                and sum_03["downstream_gaps_count"] == 2
                and sum_03["recommendation_types"] == ["REMEDIAL_GAP", "REMEDIAL_GAP", "REMEDIAL_GAP"]
                and [i["topic_id"] for i in items_03] == [t1_id, t2_id, t3_id]
                and [i["priority_order"] for i in items_03] == [1, 2, 3]
                and len({i["topic_id"] for i in items_03}) == 3
            ),
        }

        # LP-04: Partial Mastered (T1=STRONG, T2=GAP, T3=STRONG)
        s4_id, s4_tok = dev_login(client, "phase6_c34_stu_partial@gmail.com", "P6_C34_Stu_PartialMastered", "USER")
        _ensure_joined(client, s4_tok, cls_lp_id, cls_lp_code)
        res_04 = _submit_quiz_and_wait(client, s4_tok, qz_math_9q, {4, 5, 6})
        sum_04 = res_04["job"]["result_summary"]
        items_04 = res_04["items"]
        # Note: _priority_key puts root_gap T2 (tier 0) with T1->T2->T3 topo constraint -> T1 (STRONG) must still precede T2 (GAP) in dag_topological_order, followed by T3 (STRONG)!
        # Wait: let's check actual item recommendation_types and target_quiz_id!
        test_cases["LP-04_partial_mastered"] = {
            "student_id": s4_id,
            "class_id": cls_lp_id,
            "data": res_04,
            "pass": (
                sum_04["root_gaps_count"] == 1
                and [i["topic_id"] for i in items_04] == [t1_id, t2_id, t3_id]
                and items_04[0]["target_quiz_id"] is None
                and items_04[1]["target_quiz_id"] is not None
                and items_04[2]["target_quiz_id"] is None
                and sum_04["recommendation_types"] == ["MAINTENANCE", "REMEDIAL_GAP", "MAINTENANCE"]
            ),
        }

        # LP-05 & LP-06: Insufficient data / Low confidence (< 0.30)
        s5_id, s5_tok = dev_login(client, "phase6_c34_stu_lowconf@gmail.com", "P6_C34_Stu_LowConf", "USER")
        _ensure_joined(client, s5_tok, cls_lp_id, cls_lp_code)
        res_05 = _submit_quiz_and_wait(client, s5_tok, qz_math_3q, {1, 2})
        sum_05 = res_05["job"]["result_summary"]
        test_cases["LP-05_06_insufficient_data_low_confidence"] = {
            "student_id": s5_id,
            "class_id": cls_lp_id,
            "data": res_05,
            "pass": (
                res_05["job"]["status"] == "FALLBACK"
                and sum_05["llm_status"] == "SKIPPED_NO_ACTIONABLE_DATA"
                and sum_05["insufficient_data_count"] == 3
                and sum_05["root_gaps_count"] == 0
                and sum_05["recommendation_types"] == ["DIAGNOSTIC_ASSESSMENT", "DIAGNOSTIC_ASSESSMENT", "DIAGNOSTIC_ASSESSMENT"]
                and res_05["learning_path"]["status"] == "DRAFT"
            ),
        }

        # LP-07: All STRONG (no actionable gaps -> DONE + SKIPPED_ALL_STRONG + non-empty MAINTENANCE LP)
        s6_id, s6_tok = dev_login(client, "phase6_c34_stu_strong@gmail.com", "P6_C34_Stu_AllStrong", "USER")
        _ensure_joined(client, s6_tok, cls_lp_id, cls_lp_code)
        res_06 = _submit_quiz_and_wait(client, s6_tok, qz_math_9q, set())
        sum_06 = res_06["job"]["result_summary"]
        test_cases["LP-07_no_actionable_gaps_all_strong"] = {
            "student_id": s6_id,
            "class_id": cls_lp_id,
            "data": res_06,
            "pass": (
                res_06["job"]["status"] == "DONE"
                and sum_06["llm_status"] == "SKIPPED_ALL_STRONG"
                and sum_06["fallback_used"] is False
                and sum_06["recommendation_types"] == ["MAINTENANCE", "MAINTENANCE", "MAINTENANCE"]
                and len(res_06["items"]) == 3
                and res_06["learning_path"]["status"] == "DRAFT"
            ),
        }

        # LP-08: Auto-approve=false does not overwrite PUBLISHED; Auto-approve=true auto-publishes & preserves TEACHER_EDITED PUBLISHED
        # Part A: Publish s4's LP in CLASS_LP (ai_auto_approve=false), then s4 submits Attempt 2 -> existing PUBLISHED stays PUBLISHED, new LP is DRAFT
        lp4_id = res_04["learning_path"]["id"]
        pub4_r = client.post(f"{API_BASE}/api/v1/learning-paths/{lp4_id}/publish", headers=auth_headers(teacher_tok), timeout=10.0)
        pub4_r.raise_for_status()
        res_04_att2 = _submit_quiz_and_wait(client, s4_tok, qz_math_9q, {4, 5, 6})
        lp4_after = psql_json("aiclassroom_phase6_test", f"SELECT id, status FROM learning_paths WHERE id = '{lp4_id}'")[0]

        # Part B: AutoApprove class (ai_auto_approve=true)
        s7_id, s7_tok = dev_login(client, "phase6_c34_stu_auto@gmail.com", "P6_C34_Stu_Auto", "USER")
        _ensure_joined(client, s7_tok, cls_auto_id, cls_auto_code)
        res_07_att1 = _submit_quiz_and_wait(client, s7_tok, qz_auto_9q, {1, 2, 3})
        auto_lp1_id = res_07_att1["learning_path"]["id"]
        auto_lp1_ver = res_07_att1["learning_path"]["row_version"]
        auto_items1 = res_07_att1["items"]

        # Teacher edits auto_lp1 -> sets source='TEACHER_EDITED'
        patch_r = client.patch(
            f"{API_BASE}/api/v1/learning-paths/{auto_lp1_id}",
            headers=auth_headers(teacher_tok),
            json={
                "title": "[P6_C34] Teacher Edited Published Path",
                "goalSummary": "Teacher locked edited summary",
                "rowVersion": auto_lp1_ver,
                "items": [
                    {
                        "id": None,
                        "topicId": it["topic_id"],
                        "targetMaterialId": it["target_material_id"],
                        "targetQuizId": it["target_quiz_id"],
                        "itemType": it["item_type"],
                        "priorityOrder": it["priority_order"],
                        "reason": it["reason"],
                    }
                    for it in auto_items1
                ],
            },
            timeout=10.0,
        )
        patch_r.raise_for_status()

        # Submit Attempt 2 in AutoApprove class -> must NOT overwrite/supersede TEACHER_EDITED PUBLISHED, new LP must be DRAFT!
        res_07_att2 = _submit_quiz_and_wait(client, s7_tok, qz_auto_9q, {1, 2, 3})
        auto_lp1_after = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT id, status, source, row_version FROM learning_paths WHERE id = '{auto_lp1_id}'",
        )[0]

        test_cases["LP-08_auto_approve_and_published_protection"] = {
            "auto_approve_false_existing_published_status": lp4_after["status"],
            "auto_approve_false_new_lp_status": res_04_att2["learning_path"]["status"],
            "auto_approve_true_first_lp_status": res_07_att1["learning_path"]["status"],
            "auto_approve_true_first_lp_published_at": res_07_att1["learning_path"]["published_at"],
            "auto_approve_true_teacher_edited_after_att2": auto_lp1_after,
            "auto_approve_true_second_lp_status_when_teacher_edited_exists": res_07_att2["learning_path"]["status"],
            "pass": (
                lp4_after["status"] == "PUBLISHED"
                and res_04_att2["learning_path"]["status"] == "DRAFT"
                and res_07_att1["learning_path"]["status"] == "PUBLISHED"
                and res_07_att1["learning_path"]["published_at"] is not None
                and auto_lp1_after["status"] == "PUBLISHED"
                and auto_lp1_after["source"] == "TEACHER_EDITED"
                and res_07_att2["learning_path"]["status"] == "DRAFT"
            ),
        }

    # Verify C2/C3.2/C3.3 preservation & DB isolation
    env_after = check_runtime_environment()
    dup_items = psql_json(
        "aiclassroom_phase6_test",
        "SELECT learning_path_id, topic_id, count(*) AS cnt FROM learning_path_items GROUP BY learning_path_id, topic_id HAVING count(*) > 1",
    )
    c2_lps = psql_json(
        "aiclassroom_phase6_test",
        "SELECT id, status, row_version FROM learning_paths WHERE id IN ('c9c00e72-21e8-4cd9-b5c0-a7c3f76dd23a', '8f203873-906a-425f-b98e-d89bfff72591') ORDER BY id",
    )
    all_pass = (
        all(tc["pass"] for tc in test_cases.values())
        and len(dup_items) == 0
        and len(c2_lps) == 2
        and all(lp["status"] == "DRAFT" and lp["row_version"] == 1 for lp in c2_lps)
        and env_after["bkt_matches_baseline"]
        and env_after["old_db"]["phase6_leak_count"] == 0
        and env_after["old_db"]["learning_paths_count"] == 9
        and env_after["redis_db_keys"]["db_0"] == 90
        and env_after["redis_db_keys"]["db_1"] == 3
        and env_after["redis_db_keys"]["db_2"] == 28
        and all(s["datname"] == "aiclassroom_phase6_test" for s in env_after["pg_stat_activity_summary"])
    )

    payload = {
        "checkpoint": "C3.4.2-learning-path-generation",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "fixtures_meta": {
            "teacher_id": teacher_id,
            "class_lp_id": cls_lp_id,
            "class_cs_id": cls_cs_id,
            "class_auto_id": cls_auto_id,
            "t1_material_id": t1_material_id,
            "math_topics": {"T1": t1_id, "T2": t2_id, "T3": t3_id},
            "cs_topics": {"CS_R1": cs_r1_id, "CS_R2": cs_r2_id, "CS_Leaf": cs_leaf_id},
        },
        "test_cases": test_cases,
        "duplicate_lp_items": dup_items,
        "c2_lps_preserved": c2_lps,
        "isolation_after": env_after,
        "all_pass": all_pass,
    }
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(
        json.dumps(
            {
                "out_path": str(out_path),
                "all_pass": all_pass,
                "verdicts": {k: ("PASS" if v["pass"] else "FAIL") for k, v in test_cases.items()},
            },
            indent=2,
        )
    )
    if not all_pass:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
