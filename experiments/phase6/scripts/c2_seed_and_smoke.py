from __future__ import annotations

import json
import subprocess
import time
from pathlib import Path
from typing import Any

import httpx

PHASE6_ROOT = Path(__file__).resolve().parents[1]
OUT_PATH = PHASE6_ROOT / "outputs" / "c2_seed_smoke_results.json"

API_BASE = "http://localhost:5000"
AI_BASE = "http://localhost:8000"
MATH_SUBJECT_ID = "11111111-1111-1111-1111-111111111101"


def _dev_login(client: httpx.Client, email: str, full_name: str, sys_role: str = "USER") -> tuple[str, str]:
    r = client.post(
        f"{API_BASE}/api/v1/auth/dev-login",
        json={"email": email, "fullName": full_name, "sysRole": sys_role},
        timeout=15.0,
    )
    r.raise_for_status()
    data = r.json()
    return str(data["user"]["id"]), str(data["accessToken"])


def _auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def main() -> None:
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    report: dict[str, Any] = {
        "api_health": None,
        "ai_health": None,
        "accounts": {},
        "class": {},
        "topics": {},
        "dag_edges": [],
        "questions": [],
        "quiz": {},
        "student1_submission": {},
        "student2_submission": {},
        "smoke_checks": {},
    }

    with httpx.Client() as client:
        # 1. Health smoke
        h_api = client.get(f"{API_BASE}/health", timeout=10.0)
        h_api.raise_for_status()
        report["api_health"] = h_api.json()

        h_ai = client.get(f"{AI_BASE}/health", timeout=10.0)
        h_ai.raise_for_status()
        report["ai_health"] = h_ai.json()

        # 2. Accounts via dev-login (AuthService enforces @gmail.com/@googlemail.com; NEVER persist tokens!)
        admin_id, _ = _dev_login(client, "phase6_admin_test@gmail.com", "Phase6 Admin", "ADMIN")
        teacher_id, teacher_tok = _dev_login(client, "phase6_teacher_test@gmail.com", "Phase6 Teacher", "USER")
        s1_id, s1_tok = _dev_login(client, "phase6_student1_test@gmail.com", "Phase6 Student One", "USER")
        s2_id, s2_tok = _dev_login(client, "phase6_student2_test@gmail.com", "Phase6 Student Two", "USER")
        report["accounts"] = {
            "admin_id": admin_id,
            "teacher_id": teacher_id,
            "student1_id": s1_id,
            "student2_id": s2_id,
        }

        me_r = client.get(f"{API_BASE}/api/v1/users/me", headers=_auth_headers(s1_tok), timeout=10.0)
        me_r.raise_for_status()
        subj_r = client.get(f"{API_BASE}/api/v1/subjects", headers=_auth_headers(teacher_tok), timeout=10.0)
        subj_r.raise_for_status()
        report["smoke_checks"]["users_me_status"] = me_r.status_code
        report["smoke_checks"]["subjects_count"] = len(subj_r.json())

        # 3. Lookup or create Class: Phase6 Test Class (ai_auto_approve=false)
        existing_cls = client.get(f"{API_BASE}/api/v1/classes", headers=_auth_headers(teacher_tok), timeout=10.0)
        existing_cls.raise_for_status()
        cls_list = existing_cls.json()
        cls_match = next((c for c in cls_list if c["name"] == "Phase6 Test Class"), None)
        if cls_match is None:
            cls_r = client.post(
                f"{API_BASE}/api/v1/classes",
                headers=_auth_headers(teacher_tok),
                json={
                    "subjectId": MATH_SUBJECT_ID,
                    "name": "Phase6 Test Class",
                    "description": "Isolated Phase 6 Docker Integration Test Class",
                },
                timeout=15.0,
            )
            cls_r.raise_for_status()
            cls_data = cls_r.json()
        else:
            cls_r = client.get(
                f"{API_BASE}/api/v1/classes/{cls_match['id']}",
                headers=_auth_headers(teacher_tok),
                timeout=10.0,
            )
            cls_r.raise_for_status()
            cls_data = cls_r.json()

        class_id = str(cls_data["id"])
        join_code = str(cls_data["joinCode"])
        report["class"] = {"id": class_id, "name": cls_data["name"], "status": cls_data["status"]}

        for tok in (s1_tok, s2_tok):
            s_cls = client.get(f"{API_BASE}/api/v1/classes", headers=_auth_headers(tok), timeout=10.0)
            s_cls.raise_for_status()
            if not any(str(c["id"]) == class_id for c in s_cls.json()):
                jr = client.post(
                    f"{API_BASE}/api/v1/classes/join",
                    headers=_auth_headers(tok),
                    json={"joinCode": join_code},
                    timeout=10.0,
                )
                jr.raise_for_status()

        # 4. Lookup or create 3 active topics T1 -> T2 -> T3 under MATH
        t_list_r = client.get(
            f"{API_BASE}/api/v1/subjects/{MATH_SUBJECT_ID}/topics",
            headers=_auth_headers(teacher_tok),
            timeout=10.0,
        )
        t_list_r.raise_for_status()
        existing_topics = {t["slug"]: str(t["id"]) for t in t_list_r.json()}

        topic_ids: dict[str, str] = {}
        for idx, (code_key, t_name, t_slug) in enumerate(
            [
                ("T1", "P6 Topic 1 Co ban", "p6-topic-1-co-ban"),
                ("T2", "P6 Topic 2 Trung cap", "p6-topic-2-trung-cap"),
                ("T3", "P6 Topic 3 Nang cao", "p6-topic-3-nang-cao"),
            ],
            start=1,
        ):
            if t_slug in existing_topics:
                topic_ids[code_key] = existing_topics[t_slug]
            else:
                tr = client.post(
                    f"{API_BASE}/api/v1/subjects/{MATH_SUBJECT_ID}/topics",
                    headers=_auth_headers(teacher_tok),
                    json={
                        "subjectId": MATH_SUBJECT_ID,
                        "parentId": None,
                        "name": t_name,
                        "slug": t_slug,
                        "sortOrder": idx,
                    },
                    timeout=10.0,
                )
                tr.raise_for_status()
                topic_ids[code_key] = str(tr.json()["id"])
        report["topics"] = topic_ids

        # Add DAG prerequisites: T1 -> T2 and T2 -> T3 only if newly seeded (AddPrerequisite returns 500 on 23505 duplicate - Finding F-07)
        if not ("p6-topic-2-trung-cap" in existing_topics and "p6-topic-3-nang-cao" in existing_topics):
            for child_k, prereq_k in (("T2", "T1"), ("T3", "T2")):
                pr = client.post(
                    f"{API_BASE}/api/v1/topics/{topic_ids[child_k]}/prerequisites",
                    headers=_auth_headers(teacher_tok),
                    json={"prerequisiteTopicId": topic_ids[prereq_k]},
                    timeout=10.0,
                )
                pr.raise_for_status()
        for child_k, prereq_k in (("T2", "T1"), ("T3", "T2")):
            report["dag_edges"].append({"prerequisite": topic_ids[prereq_k], "topic": topic_ids[child_k]})

        # 5. Lookup or create Quiz Phase6 Seed Quiz
        qz_list_r = client.get(
            f"{API_BASE}/api/v1/classes/{class_id}/quizzes",
            headers=_auth_headers(teacher_tok),
            timeout=10.0,
        )
        qz_list_r.raise_for_status()
        existing_qz = next((q for q in qz_list_r.json() if q["title"] == "Phase6 Seed Quiz"), None)

        if existing_qz is None:
            q_specs = [
                ("T1", "1 + 1 = ?", "2", "3"),
                ("T2", "2 * 3 = ?", "6", "5"),
                ("T3", "10 / 2 = ?", "5", "4"),
            ]
            q_ids: list[str] = []
            for pos, (tk, prompt_txt, ok_ans, bad_ans) in enumerate(q_specs, start=1):
                qr = client.post(
                    f"{API_BASE}/api/v1/questions",
                    headers=_auth_headers(teacher_tok),
                    json={
                        "subjectId": MATH_SUBJECT_ID,
                        "type": "SINGLE",
                        "content": prompt_txt,
                        "explanation": "Phase 6 seed question",
                        "difficulty": pos,
                        "options": [
                            {"label": "A", "content": ok_ans, "isCorrect": True, "position": 1},
                            {"label": "B", "content": bad_ans, "isCorrect": False, "position": 2},
                        ],
                        "topics": [{"topicId": topic_ids[tk], "weight": 1.0}],
                    },
                    timeout=10.0,
                )
                qr.raise_for_status()
                qid = str(qr.json()["id"])
                q_ids.append(qid)
                report["questions"].append({"question_id": qid, "topic_key": tk, "topic_id": topic_ids[tk]})

            qz_r = client.post(
                f"{API_BASE}/api/v1/classes/{class_id}/quizzes",
                headers=_auth_headers(teacher_tok),
                json={
                    "title": "Phase6 Seed Quiz",
                    "description": "Isolated C2 Seed Quiz",
                    "selectionMode": "MANUAL",
                    "questions": [
                        {"questionId": qid, "position": idx, "maxPoints": 10.0}
                        for idx, qid in enumerate(q_ids, start=1)
                    ],
                    "maxScore": 30.0,
                    "durationMinutes": 30,
                    "maxAttempts": 2,
                    "shuffleQuestions": False,
                    "shuffleOptions": False,
                },
                timeout=15.0,
            )
            qz_r.raise_for_status()
            quiz_id = str(qz_r.json()["id"])
            pub_r = client.post(
                f"{API_BASE}/api/v1/quizzes/{quiz_id}/publish",
                headers=_auth_headers(teacher_tok),
                timeout=10.0,
            )
            pub_r.raise_for_status()
        else:
            quiz_id = str(existing_qz["id"])
            if existing_qz["status"] != "PUBLISHED":
                pub_r = client.post(
                    f"{API_BASE}/api/v1/quizzes/{quiz_id}/publish",
                    headers=_auth_headers(teacher_tok),
                    timeout=10.0,
                )
                pub_r.raise_for_status()

        report["quiz"] = {"id": quiz_id, "status": "PUBLISHED", "maxScore": 30.0}

        # Smoke reads
        c_get = client.get(f"{API_BASE}/api/v1/classes/{class_id}", headers=_auth_headers(s1_tok), timeout=10.0)
        c_get.raise_for_status()
        t_get = client.get(
            f"{API_BASE}/api/v1/subjects/{MATH_SUBJECT_ID}/topics",
            headers=_auth_headers(s1_tok),
            timeout=10.0,
        )
        t_get.raise_for_status()
        qz_get = client.get(
            f"{API_BASE}/api/v1/classes/{class_id}/quizzes",
            headers=_auth_headers(s1_tok),
            timeout=10.0,
        )
        qz_get.raise_for_status()
        report["smoke_checks"].update(
            {
                "class_read_status": c_get.status_code,
                "topics_read_count": len(t_get.json()),
                "quizzes_read_count": len(qz_get.json()),
            }
        )

        # 6. Submit Student 1 & Student 2 attempts
        def _submit_student_attempt(tok: str, make_wrong_positions: set[int]) -> dict[str, Any]:
            st_r = client.post(
                f"{API_BASE}/api/v1/quizzes/{quiz_id}/attempts",
                headers=_auth_headers(tok),
                timeout=15.0,
            )
            st_r.raise_for_status()
            st_json = st_r.json()
            att_id = str(st_json["attemptId"])
            sess_tok = st_json.get("sessionToken")
            q_list = st_json["questions"]

            answers_payload = []
            for idx, q_item in enumerate(q_list, start=1):
                snap_id = str(q_item["id"])
                opts_by_label = {o["label"]: o for o in q_item["optionsSnapshot"]}
                # Label "A" was authored isCorrect=True, "B" was authored isCorrect=False
                chosen_opt = opts_by_label["B"] if q_item["position"] in make_wrong_positions else opts_by_label["A"]
                answers_payload.append(
                    {
                        "snapshotId": snap_id,
                        "selectedOptionIds": [str(chosen_opt["id"])],
                        "textAnswer": None,
                        "clientSeq": idx,
                    }
                )

            save_headers = {**_auth_headers(tok)}
            if sess_tok:
                save_headers["X-Exam-Session"] = str(sess_tok)
            sv_r = client.patch(
                f"{API_BASE}/api/v1/attempts/{att_id}/answers",
                headers=save_headers,
                json={"sessionToken": sess_tok, "answers": answers_payload},
                timeout=10.0,
            )
            sv_r.raise_for_status()

            sub_r = client.post(
                f"{API_BASE}/api/v1/attempts/{att_id}/submit",
                headers=_auth_headers(tok),
                timeout=15.0,
            )
            sub_r.raise_for_status()
            sub_json = sub_r.json()
            return {
                "attempt_id": att_id,
                "status": sub_json["status"],
                "final_score": sub_json["finalScore"],
            }

        # Student 1: wrong on pos 1 & 2 (T1, T2), right on pos 3 (T3) -> score 10/30
        report["student1_submission"] = _submit_student_attempt(s1_tok, make_wrong_positions={1, 2})
        # Student 2: right on pos 1 & 2 (T1, T2), wrong on pos 3 (T3) -> score 20/30
        report["student2_submission"] = _submit_student_attempt(s2_tok, make_wrong_positions={3})

    # Inspect ai_analysis_jobs inside aiclassroom_phase6_test ONLY (poll up to 5s quickly for worker finish)
    deadline = time.monotonic() + 8.0
    jobs: list[dict[str, Any]] = []
    psql_sql = """
    SELECT id, student_id, attempt_id, status,
           COALESCE(result_summary->>'source', ''),
           COALESCE(result_summary->>'llm_status', ''),
           COALESCE(result_summary->>'fallback_used', ''),
           COALESCE(result_summary->>'root_gaps_count', ''),
           COALESCE(result_summary->>'items_count', '')
    FROM ai_analysis_jobs
    ORDER BY created_at;
    """
    while True:
        raw = subprocess.check_output(
            [
                "docker",
                "exec",
                "aiclassroom-postgres",
                "psql",
                "-U",
                "aiclassroom",
                "-d",
                "aiclassroom_phase6_test",
                "-t",
                "-A",
                "-F",
                "|",
                "-c",
                psql_sql,
            ],
            text=True,
        )
        jobs = []
        for line in raw.strip().splitlines():
            if not line:
                continue
            parts = line.split("|")
            jobs.append(
                {
                    "job_id": parts[0],
                    "student_id": parts[1],
                    "attempt_id": parts[2],
                    "status": parts[3],
                    "lp_source": parts[4],
                    "llm_status": parts[5],
                    "fallback_used": parts[6],
                    "root_gaps_cnt": parts[7],
                    "lp_items_cnt": parts[8],
                }
            )
        if len(jobs) >= 2 and all(j["status"] in ("DONE", "FALLBACK", "FAILED") for j in jobs):
            break
        if time.monotonic() >= deadline:
            break
        time.sleep(0.5)

    report["smoke_checks"]["phase6_test_db_ai_jobs"] = jobs
    OUT_PATH.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
