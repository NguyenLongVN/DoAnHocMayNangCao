import concurrent.futures
import json
import subprocess
import time
import uuid
import httpx
import psycopg

API_BASE = "http://localhost:5000/api/v1"
AI_BASE = "http://localhost:8000"
AI_TOKEN = "dev_internal_ai_key"
DB_DSN = "postgresql://aiclassroom:aiclassroom_dev_pwd@localhost:5434/aiclassroom_final_test"


def dev_login(client: httpx.Client, email: str) -> tuple[str, str]:
    r = client.post(f"{API_BASE}/auth/dev-login", json={"email": email, "sysRole": "USER"})
    r.raise_for_status()
    d = r.json()
    return d["accessToken"], d["user"]["id"]


def setup_quiz(client: httpx.Client, tag: str):
    with psycopg.connect(DB_DSN) as conn:
        subject_id = str(conn.execute("SELECT id FROM subjects LIMIT 1").fetchone()[0])

    t_tok, _ = dev_login(client, f"f03_t_{tag}@gmail.com")
    th = {"Authorization": f"Bearer {t_tok}"}

    cls_r = client.post(f"{API_BASE}/classes", headers=th, json={"subjectId": subject_id, "name": f"F03 Class {tag}"})
    cls_r.raise_for_status()
    cls = cls_r.json()
    class_id, join_code = cls["id"], cls["joinCode"]

    top_r = client.post(
        f"{API_BASE}/topics",
        headers=th,
        json={"subjectId": subject_id, "parentId": None, "name": f"F03Top-{tag}", "slug": f"f03-top-{tag}"},
    )
    top_r.raise_for_status()
    topic_id = top_r.json()["id"]

    q_r = client.post(
        f"{API_BASE}/questions",
        headers=th,
        json={
            "subjectId": subject_id,
            "type": "SINGLE",
            "content": f"F03 Q {tag}",
            "difficulty": 1,
            "options": [
                {"label": "A", "content": "Correct", "isCorrect": True, "position": 1},
                {"label": "B", "content": "Wrong", "isCorrect": False, "position": 2},
            ],
            "topics": [{"topicId": topic_id, "weight": 1.0}],
        },
    )
    q_r.raise_for_status()
    q_id = q_r.json()["id"]

    qz_r = client.post(
        f"{API_BASE}/classes/{class_id}/quizzes",
        headers=th,
        json={
            "title": f"F03 Quiz {tag}",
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
    )
    qz_r.raise_for_status()
    quiz_id = qz_r.json()["id"]
    client.post(f"{API_BASE}/quizzes/{quiz_id}/publish", headers=th).raise_for_status()
    return class_id, join_code, topic_id, quiz_id


def start_and_answer_wrong(client: httpx.Client, email: str, join_code: str, quiz_id: str):
    s_tok, s_id = dev_login(client, email)
    sh = {"Authorization": f"Bearer {s_tok}"}
    client.post(f"{API_BASE}/classes/join", headers=sh, json={"joinCode": join_code}).raise_for_status()
    st = client.post(f"{API_BASE}/quizzes/{quiz_id}/attempts", headers=sh)
    st.raise_for_status()
    att = st.json()
    att_id = att["attemptId"]
    sess_h = {**sh, "X-Exam-Session": att["sessionToken"]}
    q = att["questions"][0]
    wrong_id = next(o["id"] for o in q["optionsSnapshot"] if o["content"] == "Wrong")
    client.patch(
        f"{API_BASE}/attempts/{att_id}/answers",
        headers=sess_h,
        json={"answers": [{"snapshotId": q["id"], "selectedOptionIds": [wrong_id], "textAnswer": None, "clientSeq": 1}]},
    ).raise_for_status()
    return s_id, att_id, sess_h


def wait_job_for_attempt(attempt_id: str, timeout: int = 45):
    deadline = time.time() + timeout
    while time.time() < deadline:
        with psycopg.connect(DB_DSN) as conn:
            row = conn.execute(
                "SELECT id, status, retry_count FROM ai_analysis_jobs WHERE attempt_id = %s::uuid",
                (attempt_id,),
            ).fetchone()
            if row and row[1] in ("DONE", "FALLBACK", "FAILED"):
                return row
        time.sleep(1.0)
    raise TimeoutError(f"Job for attempt {attempt_id} did not reach terminal state")


def get_student_metrics(student_id: str, class_id: str, topic_id: str):
    with psycopg.connect(DB_DSN) as conn:
        lp_count = conn.execute(
            "SELECT count(*) FROM learning_paths WHERE student_id = %s::uuid AND class_id = %s::uuid",
            (student_id, class_id),
        ).fetchone()[0]
        m_row = conn.execute(
            "SELECT total_attempts FROM student_topic_mastery WHERE student_id = %s::uuid AND class_id = %s::uuid AND topic_id = %s::uuid",
            (student_id, class_id, topic_id),
        ).fetchone()
        return lp_count, (m_row[0] if m_row else 0)


def main():
    tag = uuid.uuid4().hex[:8]
    results = {}

    with httpx.Client(timeout=20.0) as client:
        class_id, join_code, topic_id, quiz_id = setup_quiz(client, tag)

        # 1. F03-03: Submit completes and client disconnects/cancels immediately
        s1, a1, h1 = start_and_answer_wrong(client, f"f03_s1_{tag}@gmail.com", join_code, quiz_id)
        try:
            client.post(f"{API_BASE}/attempts/{a1}/submit", headers=h1, timeout=0.05)
        except httpx.ReadTimeout:
            pass
        j1 = wait_job_for_attempt(a1)
        lp1, m1 = get_student_metrics(s1, class_id, topic_id)
        results["F03-03"] = {"job_id": str(j1[0]), "attempt_id": a1, "status": j1[1], "retry": j1[2], "lp": lp1, "mastery_attempts": m1}
        assert j1[1] in ("DONE", "FALLBACK") and lp1 == 1 and m1 == 1

        # 2. F03-07: Concurrent dispatch of the SAME job_id (Hangfire + manual internal dispatch)
        s2, a2, h2 = start_and_answer_wrong(client, f"f03_s2_{tag}@gmail.com", join_code, quiz_id)
        client.post(f"{API_BASE}/attempts/{a2}/submit", headers=h2).raise_for_status()
        with psycopg.connect(DB_DSN) as conn:
            j2_id = str(conn.execute("SELECT id FROM ai_analysis_jobs WHERE attempt_id = %s::uuid", (a2,)).fetchone()[0])

        def dispatch_dup(_):
            return httpx.post(f"{AI_BASE}/internal/jobs/analyze", headers={"X-Service-Token": AI_TOKEN}, json={"job_id": j2_id}, timeout=5.0).status_code

        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            dup_codes = list(pool.map(dispatch_dup, range(3)))
        j2 = wait_job_for_attempt(a2)
        lp2, m2 = get_student_metrics(s2, class_id, topic_id)
        results["F03-07"] = {"job_id": j2_id, "attempt_id": a2, "dup_codes": dup_codes, "status": j2[1], "lp": lp2, "mastery_attempts": m2}
        assert j2[1] in ("DONE", "FALLBACK") and lp2 == 1 and m2 == 1

        # 3. F03-13: Commit succeeds while ai-service is down (enqueue fails) -> recover when ai-service restarts + OutboxSweeper
        subprocess.run(["docker", "stop", "aiclassroom-ai-service"], check=True, capture_output=True)
        s3, a3, h3 = start_and_answer_wrong(client, f"f03_s3_{tag}@gmail.com", join_code, quiz_id)
        sub3 = client.post(f"{API_BASE}/attempts/{a3}/submit", headers=h3)
        sub3.raise_for_status()
        with psycopg.connect(DB_DSN) as conn:
            j3_pre = conn.execute("SELECT id, status FROM ai_analysis_jobs WHERE attempt_id = %s::uuid", (a3,)).fetchone()
            # Age updated_at > 2m so OutboxSweeperJob picks it up on sweep
            conn.execute("UPDATE ai_analysis_jobs SET updated_at = now() - interval '3 minutes' WHERE id = %s::uuid", (j3_pre[0],))
            conn.commit()
        subprocess.run(["docker", "start", "aiclassroom-ai-service"], check=True, capture_output=True)
        # Wait for ai-service health & trigger/wait OutboxSweeper (runs every 2m; wait up to 135s)
        for _ in range(15):
            try:
                if httpx.get(f"{AI_BASE}/health", timeout=2.0).status_code == 200:
                    break
            except Exception:
                pass
            time.sleep(1.0)
        j3 = wait_job_for_attempt(a3, timeout=140)
        lp3, m3 = get_student_metrics(s3, class_id, topic_id)
        results["F03-13"] = {"job_id": str(j3[0]), "attempt_id": a3, "pre_status": j3_pre[1], "final_status": j3[1], "lp": lp3, "mastery_attempts": m3}
        assert j3_pre[1] == "PENDING" and j3[1] in ("DONE", "FALLBACK") and lp3 == 1 and m3 == 1

        # 4. F03-10 & F03-14: Worker stopped/restarted while job in-flight -> recovery without duplicate
        subprocess.run(["docker", "stop", "aiclassroom-ai-worker"], check=True, capture_output=True)
        s4, a4, h4 = start_and_answer_wrong(client, f"f03_s4_{tag}@gmail.com", join_code, quiz_id)
        client.post(f"{API_BASE}/attempts/{a4}/submit", headers=h4).raise_for_status()
        with psycopg.connect(DB_DSN) as conn:
            j4_pre = conn.execute("SELECT id, status FROM ai_analysis_jobs WHERE attempt_id = %s::uuid", (a4,)).fetchone()
        subprocess.run(["docker", "start", "aiclassroom-ai-worker"], check=True, capture_output=True)
        subprocess.run(["docker", "restart", "aiclassroom-api"], check=True, capture_output=True)
        for _ in range(20):
            try:
                if httpx.get("http://localhost:5000/health", timeout=2.0).status_code == 200:
                    break
            except Exception:
                pass
            time.sleep(1.0)
        j4 = wait_job_for_attempt(a4, timeout=60)
        lp4, m4 = get_student_metrics(s4, class_id, topic_id)
        results["F03-10_14"] = {"job_id": str(j4[0]), "attempt_id": a4, "pre_status": j4_pre[1], "final_status": j4[1], "lp": lp4, "mastery_attempts": m4}
        assert j4[1] in ("DONE", "FALLBACK") and lp4 == 1 and m4 == 1

    print("F03_RUNTIME_RESULTS:", json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
