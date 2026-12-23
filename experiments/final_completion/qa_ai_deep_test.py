import concurrent.futures
import json
import time
import uuid
import httpx
import psycopg

API_BASE = "http://localhost:5000/api/v1"
DB_DSN = "postgresql://aiclassroom:aiclassroom_dev_pwd@localhost:5434/aiclassroom_merged_demo"


def dev_login(client: httpx.Client, email: str, sys_role: str = "TEACHER") -> tuple[str, str]:
    r = client.post(f"{API_BASE}/auth/dev-login", json={"email": email, "sysRole": sys_role})
    r.raise_for_status()
    d = r.json()
    return d["accessToken"], d["user"]["id"]


def test_material_auto_tagging(client: httpx.Client):
    tok, _ = dev_login(client, "teacher@gmail.com", "TEACHER")
    th = {"Authorization": f"Bearer {tok}"}

    classes = client.get(f"{API_BASE}/classes", headers=th).json()
    cs_class = next((c for c in classes if "Tin học" in c["name"]), classes[0])
    class_id = cs_class["id"]
    topics = client.get(f"{API_BASE}/topics?subjectId={cs_class['subjectId']}", headers=th).json()
    allowed_topic_ids = {t["id"] for t in topics}
    topic_names = {t["id"]: t["name"] for t in topics}

    cases = [
        ("simple_clear", "Cơ sở dữ liệu quan hệ SQL và câu lệnh JOIN", "Hướng dẫn thực hành SELECT, WHERE, INNER JOIN trong hệ quản trị CSDL."),
        ("complex_multi", "Thuật toán sắp xếp QuickSort, đệ quy và bảo mật dữ liệu", "Phân tích độ phức tạp O(n log n) kết hợp an toàn thông tin."),
        ("typo_informal", "giai bai tap sql select bang va sap xep mang tin hoc 11", None),
        ("vague_ambiguous", "Ôn tập kiểm tra giữa kỳ", "Tổng hợp kiến thức trọng tâm."),
        ("out_of_scope", "Công thức nấu phở bò Hà Nội truyền thống", "Ninh xương ống bò với hồi, quế, thảo quả trong 8 tiếng."),
        ("contradictory", "Tài liệu không dạy về SQL nhưng hướng dẫn chi tiết SELECT FROM JOIN SQL", "Bài đọc thêm."),
        ("too_short", "a", None),
        ("empty_title", "", "Mô tả không có tiêu đề"),
        ("very_long", "Thuật toán sắp xếp và cơ sở dữ liệu SQL " * 60, "Chi tiết " * 100),
    ]

    results = []
    for name, title, desc in cases:
        t0 = time.time()
        r = client.post(
            f"{API_BASE}/classes/{class_id}/materials/suggest-topics",
            headers=th,
            json={"materialTitle": title, "materialDescription": desc},
            timeout=25.0,
        )
        ms = round((time.time() - t0) * 1000)
        body = r.json() if r.headers.get("content-type", "").startswith("application/json") else r.text
        suggestions = body.get("suggestions", []) if isinstance(body, dict) else []
        hallucinated = [s.get("topic_id") for s in suggestions if s.get("topic_id") not in allowed_topic_ids]
        results.append({
            "case": name,
            "http": r.status_code,
            "latency_ms": ms,
            "status": body.get("status") if isinstance(body, dict) else None,
            "fallback_used": body.get("fallback_used") if isinstance(body, dict) else None,
            "count": len(suggestions),
            "topics": [topic_names.get(s.get("topic_id"), s.get("topic_id")) for s in suggestions],
            "reasons": [s.get("reason") for s in suggestions],
            "hallucinated_ids": hallucinated,
            "message": body.get("message") if isinstance(body, dict) else str(body)[:120],
        })

    # Concurrent duplicate bursts
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        def call_one(_):
            return client.post(
                f"{API_BASE}/classes/{class_id}/materials/suggest-topics",
                headers=th,
                json={"materialTitle": "Thuật toán sắp xếp nổi bọt", "materialDescription": "Tin học 11"},
                timeout=25.0,
            ).status_code
        burst = list(pool.map(call_one, range(2)))

    return {"class_name": cs_class["name"], "cases": results, "concurrent_burst_codes": burst}


def test_bkt_dag_learning_path(client: httpx.Client):
    tag = uuid.uuid4().hex[:6]
    tok, _ = dev_login(client, "teacher@gmail.com", "TEACHER")
    th = {"Authorization": f"Bearer {tok}"}

    classes = client.get(f"{API_BASE}/classes", headers=th).json()
    cs_class = next((c for c in classes if "Tin học" in c["name"]), classes[0])
    subject_id = cs_class["subjectId"]

    # Create fresh class with clean 2-topic DAG: RootGap -> AdvancedTopic
    cls = client.post(f"{API_BASE}/classes", headers=th, json={"subjectId": subject_id, "name": f"AI QA Class {tag}"}).json()
    class_id, join_code = cls["id"], cls["joinCode"]

    t_root = client.post(
        f"{API_BASE}/topics",
        headers=th,
        json={"subjectId": subject_id, "parentId": None, "name": f"Kiến thức nền tảng DAG {tag}", "slug": f"ai-root-{tag}"},
    ).json()["id"]
    t_adv = client.post(
        f"{API_BASE}/topics",
        headers=th,
        json={"subjectId": subject_id, "parentId": None, "name": f"Kiến thức nâng cao DAG {tag}", "slug": f"ai-adv-{tag}"},
    ).json()["id"]
    client.post(f"{API_BASE}/topics/{t_adv}/prerequisites", headers=th, json={"prerequisiteTopicId": t_root}).raise_for_status()

    q_root = client.post(
        f"{API_BASE}/questions",
        headers=th,
        json={
            "subjectId": subject_id,
            "type": "SINGLE",
            "content": f"Câu hỏi nền tảng {tag}",
            "difficulty": 1,
            "options": [
                {"label": "A", "content": "Đúng", "isCorrect": True, "position": 1},
                {"label": "B", "content": "Sai", "isCorrect": False, "position": 2},
            ],
            "topics": [{"topicId": t_root, "weight": 1.0}],
        },
    ).json()["id"]
    q_adv = client.post(
        f"{API_BASE}/questions",
        headers=th,
        json={
            "subjectId": subject_id,
            "type": "SINGLE",
            "content": f"Câu hỏi nâng cao {tag}",
            "difficulty": 2,
            "options": [
                {"label": "A", "content": "Đúng", "isCorrect": True, "position": 1},
                {"label": "B", "content": "Sai", "isCorrect": False, "position": 2},
            ],
            "topics": [{"topicId": t_adv, "weight": 1.0}],
        },
    ).json()["id"]

    quiz_id = client.post(
        f"{API_BASE}/classes/{class_id}/quizzes",
        headers=th,
        json={
            "title": f"AI QA Quiz {tag}",
            "type": "GRADED",
            "selectionMode": "MANUAL",
            "questions": [
                {"questionId": q_root, "position": 1, "maxPoints": 5.0},
                {"questionId": q_adv, "position": 2, "maxPoints": 5.0},
            ],
            "maxScore": 10.0,
            "durationMinutes": 15,
            "maxViolations": 5,
            "autoSubmitOnLimit": True,
            "showResultMode": "IMMEDIATE",
            "showCorrectAnswers": True,
        },
    ).json()["id"]
    client.post(f"{API_BASE}/quizzes/{quiz_id}/publish", headers=th).raise_for_status()

    # Contradictory case: Student misses ROOT (0/5) but passes ADVANCED (5/5)
    s_tok, s_id = dev_login(client, f"ai_qa_s_{tag}@gmail.com", "STUDENT")
    sh = {"Authorization": f"Bearer {s_tok}"}
    client.post(f"{API_BASE}/classes/join", headers=sh, json={"joinCode": join_code}).raise_for_status()
    att = client.post(f"{API_BASE}/quizzes/{quiz_id}/attempts", headers=sh).json()
    att_id = att["attemptId"]
    sess_h = {**sh, "X-Exam-Session": att["sessionToken"]}
    answers = []
    for q in att["questions"]:
        want = "Sai" if q["position"] == 1 else "Đúng"
        opt_id = next(o["id"] for o in q["optionsSnapshot"] if o["content"] == want)
        answers.append({"snapshotId": q["id"], "selectedOptionIds": [opt_id], "textAnswer": None, "clientSeq": q["position"]})
    client.patch(f"{API_BASE}/attempts/{att_id}/answers", headers=sess_h, json={"answers": answers}).raise_for_status()

    t0 = time.time()
    client.post(f"{API_BASE}/attempts/{att_id}/submit", headers=sess_h).raise_for_status()

    # Wait for Celery AI Worker to complete
    job = None
    for _ in range(40):
        with psycopg.connect(DB_DSN) as conn:
            row = conn.execute(
                "SELECT id, status, error_message FROM ai_analysis_jobs WHERE attempt_id = %s::uuid",
                (att_id,),
            ).fetchone()
            if row and row[1] in ("DONE", "FALLBACK", "FAILED"):
                job = row
                break
        time.sleep(0.5)
    ai_ms = round((time.time() - t0) * 1000)

    with psycopg.connect(DB_DSN) as conn:
        lp = conn.execute(
            "SELECT id, title, goal_summary, status, source FROM learning_paths WHERE student_id = %s::uuid AND class_id = %s::uuid",
            (s_id, class_id),
        ).fetchone()
        items = []
        if lp:
            items = conn.execute(
                """
                SELECT lpi.priority_order, t.id::text, t.name, lpi.reason
                FROM learning_path_items lpi
                JOIN topics t ON t.id = lpi.topic_id
                WHERE lpi.learning_path_id = %s::uuid
                ORDER BY lpi.priority_order ASC
                """,
                (lp[0],),
            ).fetchall()

    root_pos = next((it[0] for it in items if it[1] == t_root), None)
    adv_pos = next((it[0] for it in items if it[1] == t_adv), None)
    return {
        "job_status": job[1] if job else "TIMEOUT",
        "job_error": job[2] if job else None,
        "latency_ms": ai_ms,
        "lp_title": lp[1] if lp else None,
        "lp_source": lp[4] if lp else None,
        "lp_goal_summary": lp[2] if lp else None,
        "root_topic_priority": root_pos,
        "adv_topic_priority": adv_pos,
        "dag_order_respected": root_pos is not None and (adv_pos is None or root_pos < adv_pos),
        "first_3_items": [{"order": it[0], "topic": it[2], "reason": it[3]} for it in items[:3]],
    }


def main():
    with httpx.Client(timeout=25.0) as client:
        tagging = test_material_auto_tagging(client)
        lp_res = test_bkt_dag_learning_path(client)
        print("AI_DEEP_TEST_JSON:", json.dumps({"material_auto_tagging": tagging, "bkt_dag_learning_path": lp_res}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
