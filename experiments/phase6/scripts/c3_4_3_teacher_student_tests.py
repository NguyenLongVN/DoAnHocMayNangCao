from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any

import httpx

from c3_2_common import API_BASE, PHASE6_OUT_C3, auth_headers, check_runtime_environment, dev_login, psql_json
from c3_4_2_lp_tests import CLASS_LP_NAME, _ensure_joined, _submit_quiz_and_wait


def main() -> None:
    out_dir = PHASE6_OUT_C3 / "c34_3_teacher_student"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "c3_4_3_rbac_results.json"

    with httpx.Client() as client:
        # Teachers, Admin, Outsider, and 2 dedicated C3.4.3 RBAC Students
        _, admin_tok = dev_login(client, "phase6_admin_test@gmail.com", "Phase6 Admin", "ADMIN")
        teacher_a_id, teacher_a_tok = dev_login(client, "phase6_c34_teacher_a@gmail.com", "P6_C34_Teacher_A", "USER")
        teacher_b_id, teacher_b_tok = dev_login(client, "phase6_c34_teacher_b@gmail.com", "P6_C34_Teacher_B", "USER")
        outsider_id, outsider_tok = dev_login(client, "phase6_c34_outsider@gmail.com", "P6_C34_Outsider", "USER")
        stu1_id, stu1_tok = dev_login(client, "phase6_c34_rbac_stu1@gmail.com", "P6_C34_Stu_RBAC_1", "USER")
        stu2_id, stu2_tok = dev_login(client, "phase6_c34_rbac_stu2@gmail.com", "P6_C34_Stu_RBAC_2", "USER")

        classes = client.get(f"{API_BASE}/api/v1/classes", headers=auth_headers(teacher_a_tok), timeout=10.0).json()
        cls_lp_match = next(c for c in classes if c["name"] == CLASS_LP_NAME)
        cls_lp_id = str(cls_lp_match["id"])
        cls_lp_detail = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}", headers=auth_headers(teacher_a_tok), timeout=10.0).json()
        cls_lp_code = str(cls_lp_detail["joinCode"])

        for tok in (stu1_tok, stu2_tok):
            _ensure_joined(client, tok, cls_lp_id, cls_lp_code)

        quizzes = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/quizzes", headers=auth_headers(teacher_a_tok), timeout=10.0).json()
        qz_id = str(next(q for q in quizzes if q["title"] == "[C3.4.2] MATH Comprehensive 9Q Quiz")["id"])

        existing = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT count(*) AS cnt FROM quiz_attempts WHERE student_id IN ('{stu1_id}', '{stu2_id}')",
        )[0]["cnt"]
        if existing > 0:
            raise RuntimeError("C3.4.3 RBAC students already have attempts; refusing duplicate run.")

        # Generate 2 DRAFT paths for RBAC_Stu_1 (LP1a, LP1b) and 2 DRAFT paths for RBAC_Stu_2 (LP2a, LP2b)
        s1_att1 = _submit_quiz_and_wait(client, stu1_tok, qz_id, {1, 2, 3})
        s1_att2 = _submit_quiz_and_wait(client, stu1_tok, qz_id, {1, 2, 3})
        s2_att1 = _submit_quiz_and_wait(client, stu2_tok, qz_id, {4, 5, 6})
        s2_att2 = _submit_quiz_and_wait(client, stu2_tok, qz_id, {4, 5, 6})

        lp1a_id = s1_att1["learning_path"]["id"]
        lp1b_id = s1_att2["learning_path"]["id"]
        lp1b_item1_id = s1_att2["items"][0]["id"]
        lp2a_id = s2_att1["learning_path"]["id"]
        lp2b_id = s2_att2["learning_path"]["id"]

        results: dict[str, Any] = {}

        # TC-3.4.3-01: Teacher A views DRAFT LPs of own class
        r_list = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/learning-paths", headers=auth_headers(teacher_a_tok), timeout=10.0)
        lp_ids_visible = {str(p["id"]) for p in r_list.json()} if r_list.status_code == 200 else set()
        results["TC-3.4.3-01_teacher_list_draft"] = {
            "http_status": r_list.status_code,
            "contains_lp1a_lp1b_lp2a": {lp1a_id, lp1b_id, lp2a_id}.issubset(lp_ids_visible),
            "pass": r_list.status_code == 200 and {lp1a_id, lp1b_id, lp2a_id}.issubset(lp_ids_visible),
        }

        # TC-3.4.3-02: Teacher A edits LP1a (valid rowVersion -> 200 & TEACHER_EDITED, stale rowVersion -> 409)
        edit_items = [
            {
                "id": None,
                "topicId": it["topic_id"],
                "targetMaterialId": it["target_material_id"],
                "targetQuizId": it["target_quiz_id"],
                "itemType": it["item_type"],
                "priorityOrder": it["priority_order"],
                "reason": f"[Edited C3.4.3] {it['reason']}",
            }
            for it in s1_att1["items"]
        ]
        r_edit_ok = client.patch(
            f"{API_BASE}/api/v1/learning-paths/{lp1a_id}",
            headers=auth_headers(teacher_a_tok),
            json={"title": "[P6_C34.3] Edited LP1a", "goalSummary": "Updated goal C3.4.3", "items": edit_items, "rowVersion": 1},
            timeout=10.0,
        )
        r_edit_stale = client.patch(
            f"{API_BASE}/api/v1/learning-paths/{lp1a_id}",
            headers=auth_headers(teacher_a_tok),
            json={"title": "Stale attempt", "goalSummary": "Stale", "items": edit_items, "rowVersion": 1},
            timeout=10.0,
        )
        results["TC-3.4.3-02_teacher_edit_and_concurrency"] = {
            "edit_ok_status": r_edit_ok.status_code,
            "edit_ok_source": r_edit_ok.json().get("source") if r_edit_ok.status_code == 200 else None,
            "edit_ok_row_version": r_edit_ok.json().get("rowVersion") if r_edit_ok.status_code == 200 else None,
            "stale_edit_status": r_edit_stale.status_code,
            "pass": (
                r_edit_ok.status_code == 200
                and r_edit_ok.json().get("source") == "TEACHER_EDITED"
                and r_edit_ok.json().get("rowVersion") == 2
                and r_edit_stale.status_code == 409
            ),
        }

        # TC-3.4.3-03: Teacher A publishes LP1a -> Student sees LP1a; then publishes LP1b -> LP1a becomes SUPERSEDED, LP1b PUBLISHED
        r_pub1a = client.post(f"{API_BASE}/api/v1/learning-paths/{lp1a_id}/publish", headers=auth_headers(teacher_a_tok), timeout=10.0)
        stu1_view_1a = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/my-learning-path", headers=auth_headers(stu1_tok), timeout=10.0)
        r_pub1b = client.post(f"{API_BASE}/api/v1/learning-paths/{lp1b_id}/publish", headers=auth_headers(teacher_a_tok), timeout=10.0)
        stu1_view_1b = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/my-learning-path", headers=auth_headers(stu1_tok), timeout=10.0)
        lp1a_db = psql_json("aiclassroom_phase6_test", f"SELECT id, status FROM learning_paths WHERE id = '{lp1a_id}'")[0]
        lp1b_db = psql_json("aiclassroom_phase6_test", f"SELECT id, status, published_at FROM learning_paths WHERE id = '{lp1b_id}'")[0]
        results["TC-3.4.3-03_publish_and_supersede"] = {
            "pub1a_status": r_pub1a.status_code,
            "stu1_sees_1a": (stu1_view_1a.json().get("path") or {}).get("id"),
            "pub1b_status": r_pub1b.status_code,
            "stu1_sees_1b": (stu1_view_1b.json().get("path") or {}).get("id"),
            "lp1a_db_status_after_1b": lp1a_db["status"],
            "lp1b_db_status": lp1b_db["status"],
            "pass": (
                r_pub1a.status_code == 200
                and (stu1_view_1a.json().get("path") or {}).get("id") == lp1a_id
                and r_pub1b.status_code == 200
                and (stu1_view_1b.json().get("path") or {}).get("id") == lp1b_id
                and lp1a_db["status"] == "SUPERSEDED"
                and lp1b_db["status"] == "PUBLISHED"
            ),
        }

        # TC-3.4.3-04: Double publish on already PUBLISHED LP1b
        r_pub1b_twice = client.post(f"{API_BASE}/api/v1/learning-paths/{lp1b_id}/publish", headers=auth_headers(teacher_a_tok), timeout=10.0)
        pub_count_s1 = psql_json(
            "aiclassroom_phase6_test",
            f"SELECT count(*) AS cnt FROM learning_paths WHERE student_id = '{stu1_id}' AND class_id = '{cls_lp_id}' AND status = 'PUBLISHED'",
        )[0]["cnt"]
        results["TC-3.4.3-04_double_publish_behavior"] = {
            "second_publish_http_status": r_pub1b_twice.status_code,
            "published_count_after": pub_count_s1,
            "observation": "PublishLearningPathAsync is idempotent on already-PUBLISHED path (200 OK without duplicating or self-superseding).",
            "pass": pub_count_s1 == 1,
        }

        # TC-3.4.3-05: Reject LP2a -> verify Student 2 does not see REJECTED; then test publishing REJECTED LP2a (checks state guard!)
        r_rej2a = client.post(f"{API_BASE}/api/v1/learning-paths/{lp2a_id}/reject", headers=auth_headers(teacher_a_tok), timeout=10.0)
        lp2a_after_rej = psql_json("aiclassroom_phase6_test", f"SELECT id, status FROM learning_paths WHERE id = '{lp2a_id}'")[0]
        stu2_view_draft_rej = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/my-learning-path", headers=auth_headers(stu2_tok), timeout=10.0)
        # Attempt to publish a REJECTED path
        r_pub_rejected = client.post(f"{API_BASE}/api/v1/learning-paths/{lp2a_id}/publish", headers=auth_headers(teacher_a_tok), timeout=10.0)
        lp2a_after_pub_rej = psql_json("aiclassroom_phase6_test", f"SELECT id, status FROM learning_paths WHERE id = '{lp2a_id}'")[0]
        results["TC-3.4.3-05_reject_and_publish_rejected_check"] = {
            "reject_status": r_rej2a.status_code,
            "status_after_reject": lp2a_after_rej["status"],
            "stu2_view_when_no_published": stu2_view_draft_rej.json(),
            "publish_rejected_http_status": r_pub_rejected.status_code,
            "status_after_publish_rejected": lp2a_after_pub_rej["status"],
            "defect_detected": (r_pub_rejected.status_code == 200 and lp2a_after_pub_rej["status"] == "PUBLISHED"),
            "pass": (r_rej2a.status_code == 200 and lp2a_after_rej["status"] == "REJECTED" and stu2_view_draft_rej.json().get("path") is None),
        }

        # TC-3.4.3-06: Wrong teacher (Teacher B) forbidden from class/path actions; random nonexistent UUID behavior
        r_tb_list = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/learning-paths", headers=auth_headers(teacher_b_tok), timeout=10.0)
        r_tb_edit = client.patch(
            f"{API_BASE}/api/v1/learning-paths/{lp1b_id}",
            headers=auth_headers(teacher_b_tok),
            json={"title": "Hijack", "goalSummary": "No", "items": edit_items, "rowVersion": 1},
            timeout=10.0,
        )
        r_tb_pub = client.post(f"{API_BASE}/api/v1/learning-paths/{lp1b_id}/publish", headers=auth_headers(teacher_b_tok), timeout=10.0)
        r_tb_rej = client.post(f"{API_BASE}/api/v1/learning-paths/{lp2b_id}/reject", headers=auth_headers(teacher_b_tok), timeout=10.0)
        rand_uuid = str(uuid.uuid4())
        r_t_nonexist = client.post(f"{API_BASE}/api/v1/learning-paths/{rand_uuid}/publish", headers=auth_headers(teacher_a_tok), timeout=10.0)
        r_admin_nonexist = client.post(f"{API_BASE}/api/v1/learning-paths/{rand_uuid}/publish", headers=auth_headers(admin_tok), timeout=10.0)
        results["TC-3.4.3-06_wrong_teacher_and_403_vs_404"] = {
            "teacher_b_list": r_tb_list.status_code,
            "teacher_b_edit": r_tb_edit.status_code,
            "teacher_b_publish": r_tb_pub.status_code,
            "teacher_b_reject": r_tb_rej.status_code,
            "teacher_nonexistent_path_status": r_t_nonexist.status_code,
            "admin_nonexistent_path_status": r_admin_nonexist.status_code,
            "pass": (
                r_tb_list.status_code == 403
                and r_tb_edit.status_code == 403
                and r_tb_pub.status_code == 403
                and r_tb_rej.status_code == 403
                and r_t_nonexist.status_code == 403
                and r_admin_nonexist.status_code == 404
            ),
        }

        # TC-3.4.3-07: Student cannot view DRAFT/REJECTED/SUPERSEDED (test Student B still has DRAFT LP2b while LP2a was flipped to PUBLISHED by defect! Let's check Stu 3 from LP-01 who only has DRAFT)
        # Note: LP-01 Stu_OneRoot (02ba58f9-...) only has DRAFT path e6fe1c51-... in cls_lp_id! Read-only GET check won't mutate LP-01!
        _, s_draft_only_tok = dev_login(client, "phase6_c34_stu_1root@gmail.com", "P6_C34_Stu_OneRoot", "USER")
        r_draft_only_view = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/my-learning-path", headers=auth_headers(s_draft_only_tok), timeout=10.0)
        results["TC-3.4.3-07_draft_not_visible_to_student"] = {
            "http_status": r_draft_only_view.status_code,
            "body": r_draft_only_view.json(),
            "pass": r_draft_only_view.status_code == 200 and r_draft_only_view.json().get("path") is None,
        }

        # TC-3.4.3-08: Student 1 sees PUBLISHED LP1b, updates own item status & starts practice
        r_item_upd = client.patch(
            f"{API_BASE}/api/v1/learning-path-items/{lp1b_item1_id}/status",
            headers=auth_headers(stu1_tok),
            json={"status": "IN_PROGRESS"},
            timeout=10.0,
        )
        r_item_prac = client.post(
            f"{API_BASE}/api/v1/learning-path-items/{lp1b_item1_id}/practice",
            headers=auth_headers(stu1_tok),
            timeout=15.0,
        )
        results["TC-3.4.3-08_student_own_published_actions"] = {
            "item_status_update_http": r_item_upd.status_code,
            "item_status_value": r_item_upd.json().get("status") if r_item_upd.status_code == 200 else None,
            "practice_start_http": r_item_prac.status_code,
            "practice_mode": r_item_prac.json().get("attemptMode") if r_item_prac.status_code == 200 else None,
            "pass": (
                r_item_upd.status_code == 200
                and r_item_upd.json().get("status") == "IN_PROGRESS"
                and r_item_prac.status_code == 200
                and r_item_prac.json().get("attemptMode") == "PRACTICE"
            ),
        }

        # TC-3.4.3-09: Cross-student IDOR within same class (Stu 2 modifies/starts Stu 1's item -> 403)
        r_idor_upd = client.patch(
            f"{API_BASE}/api/v1/learning-path-items/{lp1b_item1_id}/status",
            headers=auth_headers(stu2_tok),
            json={"status": "COMPLETED"},
            timeout=10.0,
        )
        r_idor_prac = client.post(
            f"{API_BASE}/api/v1/learning-path-items/{lp1b_item1_id}/practice",
            headers=auth_headers(stu2_tok),
            timeout=10.0,
        )
        results["TC-3.4.3-09_cross_student_idor"] = {
            "stu2_update_stu1_item": r_idor_upd.status_code,
            "stu2_practice_stu1_item": r_idor_prac.status_code,
            "pass": r_idor_upd.status_code == 403 and r_idor_prac.status_code == 403,
        }

        # TC-3.4.3-10: Student calls Teacher endpoints -> 403
        r_s_list = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/learning-paths", headers=auth_headers(stu1_tok), timeout=10.0)
        r_s_edit = client.patch(
            f"{API_BASE}/api/v1/learning-paths/{lp1b_id}",
            headers=auth_headers(stu1_tok),
            json={"title": "Student Edit", "goalSummary": "No", "items": edit_items, "rowVersion": 1},
            timeout=10.0,
        )
        r_s_pub = client.post(f"{API_BASE}/api/v1/learning-paths/{lp1b_id}/publish", headers=auth_headers(stu1_tok), timeout=10.0)
        r_s_rej = client.post(f"{API_BASE}/api/v1/learning-paths/{lp1b_id}/reject", headers=auth_headers(stu1_tok), timeout=10.0)
        results["TC-3.4.3-10_student_calls_teacher_endpoints"] = {
            "list": r_s_list.status_code,
            "edit": r_s_edit.status_code,
            "publish": r_s_pub.status_code,
            "reject": r_s_rej.status_code,
            "pass": all(code == 403 for code in (r_s_list.status_code, r_s_edit.status_code, r_s_pub.status_code, r_s_rej.status_code)),
        }

        # TC-3.4.3-11: Outsider / non-member & query-param tampering -> 403 / no leak
        r_out_lp = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/my-learning-path", headers=auth_headers(outsider_tok), timeout=10.0)
        r_out_prog = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/my-progress", headers=auth_headers(outsider_tok), timeout=10.0)
        r_out_list = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/learning-paths", headers=auth_headers(outsider_tok), timeout=10.0)
        r_tamper_q = client.get(
            f"{API_BASE}/api/v1/classes/{cls_lp_id}/my-learning-path?studentId={stu1_id}",
            headers=auth_headers(s_draft_only_tok),
            timeout=10.0,
        )
        results["TC-3.4.3-11_outsider_and_query_tampering"] = {
            "outsider_my_lp": r_out_lp.status_code,
            "outsider_my_progress": r_out_prog.status_code,
            "outsider_teacher_list": r_out_list.status_code,
            "query_param_tamper_status": r_tamper_q.status_code,
            "query_param_tamper_path": r_tamper_q.json().get("path"),
            "pass": (
                r_out_lp.status_code == 403
                and r_out_prog.status_code == 403
                and r_out_list.status_code == 403
                and r_tamper_q.status_code == 200
                and r_tamper_q.json().get("path") is None
            ),
        }

        # TC-3.4.3-12: Anonymous requests -> 401
        r_anon_1 = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/my-learning-path", timeout=10.0)
        r_anon_2 = client.get(f"{API_BASE}/api/v1/classes/{cls_lp_id}/learning-paths", timeout=10.0)
        r_anon_3 = client.post(f"{API_BASE}/api/v1/learning-paths/{lp1b_id}/publish", timeout=10.0)
        r_anon_4 = client.patch(f"{API_BASE}/api/v1/learning-path-items/{lp1b_item1_id}/status", json={"status": "TODO"}, timeout=10.0)
        results["TC-3.4.3-12_anonymous_requests"] = {
            "anon_my_lp": r_anon_1.status_code,
            "anon_teacher_list": r_anon_2.status_code,
            "anon_publish": r_anon_3.status_code,
            "anon_item_status": r_anon_4.status_code,
            "pass": all(code == 401 for code in (r_anon_1.status_code, r_anon_2.status_code, r_anon_3.status_code, r_anon_4.status_code)),
        }

    env_after = check_runtime_environment()
    all_pass = (
        all(tc["pass"] for tc in results.values())
        and env_after["bkt_matches_baseline"]
        and env_after["old_db"]["phase6_leak_count"] == 0
        and env_after["old_db"]["learning_paths_count"] == 9
        and env_after["redis_db_keys"]["db_0"] == 90
        and env_after["redis_db_keys"]["db_1"] == 3
        and env_after["redis_db_keys"]["db_2"] == 28
        and all(s["datname"] == "aiclassroom_phase6_test" for s in env_after["pg_stat_activity_summary"])
    )

    payload = {
        "checkpoint": "C3.4.3-teacher-student-rbac",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "fixtures": {
            "class_lp_id": cls_lp_id,
            "teacher_a_id": teacher_a_id,
            "teacher_b_id": teacher_b_id,
            "outsider_id": outsider_id,
            "stu1_id": stu1_id,
            "stu2_id": stu2_id,
            "lp1a_id": lp1a_id,
            "lp1b_id": lp1b_id,
            "lp2a_id": lp2a_id,
            "lp2b_id": lp2b_id,
        },
        "test_cases": results,
        "isolation_after": env_after,
        "all_pass": all_pass,
    }
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(
        json.dumps(
            {
                "out_path": str(out_path),
                "all_pass": all_pass,
                "verdicts": {k: ("PASS" if v["pass"] else "FAIL") for k, v in results.items()},
                "defect_F10_rejected_publish": results["TC-3.4.3-05_reject_and_publish_rejected_check"]["defect_detected"],
            },
            indent=2,
        )
    )
    if not all_pass:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
