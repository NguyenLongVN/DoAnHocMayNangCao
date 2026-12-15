import json
import subprocess
import time
import uuid
import httpx
import psycopg

API_BASE = "http://localhost:5000/api/v1"
DB_DSN = "postgresql://aiclassroom:aiclassroom_dev_pwd@localhost:5434/aiclassroom_final_test"


def dev_login(client: httpx.Client, email: str) -> tuple[str, str]:
    r = client.post(f"{API_BASE}/auth/dev-login", json={"email": email, "sysRole": "USER"})
    r.raise_for_status()
    d = r.json()
    return d["accessToken"], d["user"]["id"]


def main():
    tag = uuid.uuid4().hex[:8]
    with psycopg.connect(DB_DSN) as conn:
        subject_id = str(conn.execute("SELECT id FROM subjects LIMIT 1").fetchone()[0])

    with httpx.Client(timeout=20.0) as client:
        t_tok, _ = dev_login(client, f"crash_t_{tag}@gmail.com")
        th = {"Authorization": f"Bearer {t_tok}"}
        cls = client.post(f"{API_BASE}/classes", headers=th, json={"subjectId": subject_id, "name": f"Crash Class {tag}"}).json()
        class_id, join_code = cls["id"], cls["joinCode"]
        topic_id = client.post(
            f"{API_BASE}/topics",
            headers=th,
            json={"subjectId": subject_id, "parentId": None, "name": f"CrashTop-{tag}", "slug": f"crash-top-{tag}"},
        ).json()["id"]
        q_id = client.post(
            f"{API_BASE}/questions",
            headers=th,
            json={
                "subjectId": subject_id,
                "type": "SINGLE",
                "content": f"Crash Q {tag}",
                "difficulty": 1,
                "options": [
                    {"label": "A", "content": "Correct", "isCorrect": True, "position": 1},
                    {"label": "B", "content": "Wrong", "isCorrect": False, "position": 2},
                ],
                "topics": [{"topicId": topic_id, "weight": 1.0}],
            },
        ).json()["id"]
        quiz_id = client.post(
            f"{API_BASE}/classes/{class_id}/quizzes",
            headers=th,
            json={
                "title": f"Crash Quiz {tag}",
                "type": "GRADED",
                "selectionMode": "MANUAL",
                "questions": [{"questionId": q_id, "position": 1, "maxPoints": 10.0}],
                "maxScore": 10.0,
                "durationMinutes": 15,
                "maxViolations": 5,
                "autoSubmitOnLimit": True,
                "showResultMode": "IMMEDIATE",
                "showCorrectAnswers": True,
            },
        ).json()["id"]
        client.post(f"{API_BASE}/quizzes/{quiz_id}/publish", headers=th).raise_for_status()

        # Hold bkt advisory lock so worker commits RUNNING and pauses deterministically mid-flight
        s_tok, s_id = dev_login(client, f"crash_s_{tag}@gmail.com")
        sh = {"Authorization": f"Bearer {s_tok}"}
        client.post(f"{API_BASE}/classes/join", headers=sh, json={"joinCode": join_code}).raise_for_status()
        att = client.post(f"{API_BASE}/quizzes/{quiz_id}/attempts", headers=sh).json()
        att_id = att["attemptId"]
        sess_h = {**sh, "X-Exam-Session": att["sessionToken"]}
        q = att["questions"][0]
        wrong_id = next(o["id"] for o in q["optionsSnapshot"] if o["content"] == "Wrong")
        client.patch(
            f"{API_BASE}/attempts/{att_id}/answers",
            headers=sess_h,
            json={"answers": [{"snapshotId": q["id"], "selectedOptionIds": [wrong_id], "textAnswer": None, "clientSeq": 1}]},
        ).raise_for_status()

        lock_conn = psycopg.connect(DB_DSN, autocommit=True)
        lock_conn.execute("SELECT pg_advisory_lock(hashtext('bkt:' || %s || ':' || %s))", (s_id, class_id))

        client.post(f"{API_BASE}/attempts/{att_id}/submit", headers=sess_h).raise_for_status()
        job_id = None
        deadline = time.time() + 15
        with psycopg.connect(DB_DSN) as conn:
            while time.time() < deadline:
                row = conn.execute(
                    "SELECT id, status FROM ai_analysis_jobs WHERE attempt_id = %s::uuid",
                    (att_id,),
                ).fetchone()
                if row and row[1] == "RUNNING":
                    job_id = str(row[0])
                    subprocess.run(["docker", "kill", "-s", "SIGKILL", "aiclassroom-ai-worker"], check=True, capture_output=True)
                    break
                time.sleep(0.05)

        lock_conn.close()
        assert job_id is not None, "Did not observe RUNNING state while holding lock"

        with psycopg.connect(DB_DSN) as conn:
            stuck_status = conn.execute("SELECT status FROM ai_analysis_jobs WHERE id = %s::uuid", (job_id,)).fetchone()[0]
            assert stuck_status == "RUNNING", f"Expected RUNNING after SIGKILL, got {stuck_status}"
            # Age updated_at > 5m so OutboxSweeperJob rescues the crashed RUNNING job
            conn.execute("UPDATE ai_analysis_jobs SET updated_at = now() - interval '6 minutes' WHERE id = %s::uuid", (job_id,))
            conn.commit()

        # Restart crashed worker
        subprocess.run(["docker", "start", "aiclassroom-ai-worker"], check=True, capture_output=True)

        # Wait for OutboxSweeperJob (every 2m) + worker completion
        final_row = None
        for _ in range(150):
            with psycopg.connect(DB_DSN) as conn:
                r = conn.execute("SELECT status, retry_count FROM ai_analysis_jobs WHERE id = %s::uuid", (job_id,)).fetchone()
                if r and r[0] in ("DONE", "FALLBACK", "FAILED"):
                    final_row = r
                    break
            time.sleep(1.0)

        assert final_row is not None and final_row[0] in ("DONE", "FALLBACK"), f"Unexpected final_row={final_row}"

        with psycopg.connect(DB_DSN) as conn:
            lp_count = conn.execute(
                "SELECT count(*) FROM learning_paths WHERE student_id = %s::uuid AND class_id = %s::uuid",
                (s_id, class_id),
            ).fetchone()[0]
            m_attempts = conn.execute(
                "SELECT total_attempts FROM student_topic_mastery WHERE student_id = %s::uuid AND class_id = %s::uuid AND topic_id = %s::uuid",
                (s_id, class_id, topic_id),
            ).fetchone()[0]

        print("F03_10_CRASH_RECOVERY:", json.dumps({
            "job_id": job_id,
            "attempt_id": att_id,
            "status_when_killed": stuck_status,
            "final_status": final_row[0],
            "retry_count": final_row[1],
            "lp_count": lp_count,
            "mastery_attempts": m_attempts,
        }, indent=2))
        assert lp_count == 1 and m_attempts == 1


if __name__ == "__main__":
    main()
