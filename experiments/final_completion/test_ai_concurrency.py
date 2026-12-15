import concurrent.futures
import json
import time
import uuid
import httpx
import psycopg

API_BASE = "http://localhost:5000/api/v1"
DB_DSN = "postgresql://aiclassroom:aiclassroom_dev_pwd@localhost:5434/aiclassroom_final_test"


def dev_login(client: httpx.Client, email: str, role: str = "USER") -> tuple[str, str]:
    r = client.post(f"{API_BASE}/auth/dev-login", json={"email": email, "sysRole": role})
    r.raise_for_status()
    data = r.json()
    return data["accessToken"], data["user"]["id"]


def main():
    tag = uuid.uuid4().hex[:8]
    with psycopg.connect(DB_DSN) as conn:
        subject_id = str(conn.execute("SELECT id FROM subjects LIMIT 1").fetchone()[0])

    with httpx.Client(timeout=20.0) as client:
        t_tok, _ = dev_login(client, f"conc_t_{tag}@gmail.com")
        t_headers = {"Authorization": f"Bearer {t_tok}"}

        # Create class
        cls_r = client.post(
            f"{API_BASE}/classes",
            headers=t_headers,
            json={"subjectId": subject_id, "name": f"Conc Class {tag}"},
        )
        cls_r.raise_for_status()
        cls_data = cls_r.json()
        class_id = cls_data["id"]
        join_code = cls_data["joinCode"]

        # Create 2 topics + prerequisite T1 -> T2
        t1 = client.post(
            f"{API_BASE}/topics",
            headers=t_headers,
            json={"subjectId": subject_id, "parentId": None, "name": f"ConcT1-{tag}", "slug": f"conc-t1-{tag}"},
        )
        t1.raise_for_status()
        t1_id = t1.json()["id"]

        t2 = client.post(
            f"{API_BASE}/topics",
            headers=t_headers,
            json={"subjectId": subject_id, "parentId": None, "name": f"ConcT2-{tag}", "slug": f"conc-t2-{tag}"},
        )
        t2.raise_for_status()
        t2_id = t2.json()["id"]

        pr = client.post(
            f"{API_BASE}/topics/{t2_id}/prerequisites",
            headers=t_headers,
            json={"prerequisiteTopicId": t1_id},
        )
        pr.raise_for_status()

        # Create 2 questions
        q1 = client.post(
            f"{API_BASE}/questions",
            headers=t_headers,
            json={
                "subjectId": subject_id,
                "type": "SINGLE",
                "content": f"Q1 {tag}",
                "difficulty": 1,
                "options": [
                    {"label": "A", "content": "Correct", "isCorrect": True, "position": 1},
                    {"label": "B", "content": "Wrong", "isCorrect": False, "position": 2},
                ],
                "topics": [{"topicId": t1_id, "weight": 1.0}],
            },
        )
        q1.raise_for_status()
        q1_id = q1.json()["id"]

        q2 = client.post(
            f"{API_BASE}/questions",
            headers=t_headers,
            json={
                "subjectId": subject_id,
                "type": "SINGLE",
                "content": f"Q2 {tag}",
                "difficulty": 1,
                "options": [
                    {"label": "A", "content": "Correct", "isCorrect": True, "position": 1},
                    {"label": "B", "content": "Wrong", "isCorrect": False, "position": 2},
                ],
                "topics": [{"topicId": t2_id, "weight": 1.0}],
            },
        )
        q2.raise_for_status()
        q2_id = q2.json()["id"]

        # Create quiz + publish
        qz = client.post(
            f"{API_BASE}/classes/{class_id}/quizzes",
            headers=t_headers,
            json={
                "title": f"Conc Quiz {tag}",
                "type": "GRADED",
                "selectionMode": "MANUAL",
                "questions": [
                    {"questionId": q1_id, "position": 1, "maxPoints": 5.0},
                    {"questionId": q2_id, "position": 2, "maxPoints": 5.0},
                ],
                "maxScore": 10.0,
                "durationMinutes": 15,
                "maxViolations": 5,
                "autoSubmitOnLimit": True,
                "showResultMode": "IMMEDIATE",
                "showCorrectAnswers": True,
            },
        )
        qz.raise_for_status()
        quiz_id = qz.json()["id"]

        pub = client.post(f"{API_BASE}/quizzes/{quiz_id}/publish", headers=t_headers)
        pub.raise_for_status()

        # Prepare 5 students
        students = []
        for i in range(5):
            s_tok, s_id = dev_login(client, f"conc_s{i}_{tag}@gmail.com")
            s_h = {"Authorization": f"Bearer {s_tok}"}
            jr = client.post(f"{API_BASE}/classes/join", headers=s_h, json={"joinCode": join_code})
            jr.raise_for_status()
            students.append((i, s_id, s_h))

    def run_student_submit(item):
        idx, sid, s_h = item
        with httpx.Client(timeout=20.0) as sc:
            st = sc.post(f"{API_BASE}/quizzes/{quiz_id}/attempts", headers=s_h)
            st.raise_for_status()
            att = st.json()
            att_id = att["attemptId"]
            sess_headers = {**s_h, "X-Exam-Session": att["sessionToken"]}
            payload_answers = []
            for q in att["questions"]:
                # Answer Wrong on Q1, Correct on Q2 -> root gap on T1
                chosen = next(o["id"] for o in q["optionsSnapshot"] if o["content"] == ("Wrong" if q["position"] == 1 else "Correct"))
                payload_answers.append({
                    "snapshotId": q["id"],
                    "selectedOptionIds": [chosen],
                    "textAnswer": None,
                    "clientSeq": q["position"],
                })
            ans = sc.patch(
                f"{API_BASE}/attempts/{att_id}/answers",
                headers=sess_headers,
                json={"answers": payload_answers},
            )
            ans.raise_for_status()
            sub = sc.post(f"{API_BASE}/attempts/{att_id}/submit", headers=sess_headers)
            sub.raise_for_status()
            return sid, att_id

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(run_student_submit, students))

    attempt_ids = [r[1] for r in results]
    student_ids = [r[0] for r in results]

    # Wait for all 5 AI jobs to reach terminal states
    deadline = time.time() + 60
    jobs = []
    while time.time() < deadline:
        with psycopg.connect(DB_DSN) as conn:
            jobs = conn.execute(
                "SELECT id, student_id, attempt_id, status, retry_count FROM ai_analysis_jobs WHERE attempt_id = ANY(%s::uuid[])",
                (attempt_ids,),
            ).fetchall()
        if len(jobs) == 5 and all(j[3] in ("DONE", "FALLBACK", "FAILED") for j in jobs):
            break
        time.sleep(1.5)

    with psycopg.connect(DB_DSN) as conn:
        lp_rows = conn.execute(
            "SELECT id, student_id, generated_by_job_id, status FROM learning_paths WHERE class_id = %s::uuid AND student_id = ANY(%s::uuid[])",
            (class_id, student_ids),
        ).fetchall()
        mastery_rows = conn.execute(
            "SELECT student_id, topic_id, total_attempts FROM student_topic_mastery WHERE class_id = %s::uuid AND student_id = ANY(%s::uuid[])",
            (class_id, student_ids),
        ).fetchall()
        orphan_lp_items = conn.execute(
            "SELECT count(*) FROM learning_path_items lpi LEFT JOIN learning_paths lp ON lp.id = lpi.learning_path_id WHERE lp.id IS NULL"
        ).fetchone()[0]
        orphan_answers = conn.execute(
            "SELECT count(*) FROM attempt_answers aa LEFT JOIN quiz_attempts qa ON qa.id = aa.attempt_id WHERE qa.id IS NULL"
        ).fetchone()[0]

    summary = {
        "jobs_total": len(jobs),
        "job_statuses": {s: sum(1 for j in jobs if j[3] == s) for s in set(j[3] for j in jobs)},
        "max_retry_count": max((j[4] for j in jobs), default=0),
        "learning_paths_total": len(lp_rows),
        "mastery_rows_total": len(mastery_rows),
        "mastery_max_attempts": max((m[2] for m in mastery_rows), default=0),
        "orphan_lp_items": orphan_lp_items,
        "orphan_answers": orphan_answers,
    }
    print("CONCURRENT_AI_OUTCOME:", json.dumps(summary))
    assert summary["jobs_total"] == 5
    assert all(j[3] in ("DONE", "FALLBACK") for j in jobs), f"Unexpected job statuses: {jobs}"
    assert summary["learning_paths_total"] == 5
    assert summary["mastery_rows_total"] == 10
    assert summary["mastery_max_attempts"] == 1
    assert orphan_lp_items == 0 and orphan_answers == 0


if __name__ == "__main__":
    main()
