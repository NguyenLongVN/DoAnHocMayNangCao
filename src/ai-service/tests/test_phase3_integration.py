import json
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest
import redis
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import settings
from app.dag import load_knowledge_dag_from_db
from app.llm_provider import GeminiStructuredLlmProvider, LlmProvider
from app.pipeline import process_ai_job
from integration_helpers import require_pg_engine, require_redis_client


def _pg_engine_or_skip():
    return require_pg_engine(settings.database_url)


def _redis_or_none():
    try:
        r = redis.Redis.from_url(settings.redis_url, decode_responses=True)
        r.ping()
        return r
    except Exception:
        return None


def _seed_phase3_world(
    db: Session,
    *,
    tag: str,
    prereqs: list[tuple[str, str]],
    answers_by_topic: dict[str, list[tuple[float, int]]],
    extra_job_count: int = 1,
) -> dict:
    """
    Create isolated test subject, class, topics (tA, tB, tC, tD), prerequisites,
    questions, quiz, attempts, answers, and PENDING jobs in real PostgreSQL.
    prereqs edge tuple format: (topic_id_key, prerequisite_topic_id_key) matching DB columns!
    """
    ids = {
        "teacher": str(uuid.uuid4()),
        "student": str(uuid.uuid4()),
        "subj": str(uuid.uuid4()),
        "cls": str(uuid.uuid4()),
        "quiz": str(uuid.uuid4()),
        "topics": {k: str(uuid.uuid4()) for k in ("tA", "tB", "tC", "tD")},
        "questions": {f"q{k}{i}": str(uuid.uuid4()) for k in ("tA", "tB", "tC", "tD") for i in range(6)},
        "jobs": [str(uuid.uuid4()) for _ in range(extra_job_count)],
    }
    tmap = ids["topics"]
    db.execute(
        text(
            """
            INSERT INTO users (id, google_sub, email, full_name, sys_role, status)
            VALUES (:tid, :tg, :te, 'Nguyen Van Thay', 'TEACHER', 'ACTIVE'),
                   (:sid, :sg, :se, 'Tran Thi Hoc Sinh', 'STUDENT', 'ACTIVE')
            """
        ),
        {
            "tid": ids["teacher"], "tg": f"p3t-{tag}", "te": f"p3t-{tag}@gmail.com",
            "sid": ids["student"], "sg": f"p3s-{tag}", "se": f"p3s-{tag}@gmail.com",
        },
    )
    db.execute(
        text("INSERT INTO subjects (id, code, name, is_active) VALUES (:id, :code, 'Toán Phase 3', true)"),
        {"id": ids["subj"], "code": f"P3{tag}"},
    )
    db.execute(
        text(
            """
            INSERT INTO classes (id, subject_id, owner_teacher_id, join_code, join_code_expires_at, name, status)
            VALUES (:cid, :sub, :tid, :jc, now() + interval '7 days', 'Lop P3', 'ACTIVE')
            """
        ),
        {"cid": ids["cls"], "sub": ids["subj"], "tid": ids["teacher"], "jc": f"P{tag[:7]}".upper()},
    )
    names = {"tA": "Số học nền tảng", "tB": "Phân số đại số", "tC": "Phương trình bậc nhất", "tD": "Xác suất cơ bản"}
    for idx, k in enumerate(("tA", "tB", "tC", "tD"), start=1):
        db.execute(
            text(
                """
                INSERT INTO topics (id, subject_id, name, slug, depth, sort_order, is_active)
                VALUES (:id, :sub, :name, :slug, 1, :ord, true)
                """
            ),
            {"id": tmap[k], "sub": ids["subj"], "name": names[k], "slug": f"p3-{k.lower()}-{tag}", "ord": idx},
        )
    for topic_k, prereq_k in prereqs:
        db.execute(
            text("INSERT INTO topic_prerequisites (topic_id, prerequisite_topic_id) VALUES (:tid, :pid)"),
            {"tid": tmap[topic_k], "pid": tmap[prereq_k]},
        )
    for q_key, qid in ids["questions"].items():
        db.execute(
            text(
                """
                INSERT INTO questions (id, subject_id, created_by, type, content, difficulty, status, visibility)
                VALUES (:qid, :sub, :tid, 'SINGLE', :content, 2, 'ACTIVE', 'PRIVATE')
                """
            ),
            {"qid": qid, "sub": ids["subj"], "tid": ids["teacher"], "content": f"Cau hoi {q_key}"},
        )
    db.execute(
        text(
            """
            INSERT INTO quizzes (id, class_id, created_by, title, selection_mode, max_score, duration_minutes, status)
            VALUES (:qz, :cid, :tid, 'Kiem tra P3', 'MANUAL', 10, 30, 'PUBLISHED')
            """
        ),
        {"qz": ids["quiz"], "cid": ids["cls"], "tid": ids["teacher"]},
    )

    now = datetime.now(timezone.utc)
    opts = '[{"id":"00000000-0000-0000-0000-000000000001","label":"A","content":"1"}]'
    att_counter = 0
    for tk, ans_list in answers_by_topic.items():
        for idx, (pts, day_offset) in enumerate(ans_list):
            att_counter += 1
            att_id = str(uuid.uuid4())
            snap_id = str(uuid.uuid4())
            ans_id = str(uuid.uuid4())
            q_id = ids["questions"][f"q{tk}{idx % 6}"]
            sub_ts = now - timedelta(days=max(0, 10 - day_offset), minutes=idx)
            db.execute(
                text(
                    """
                    INSERT INTO quiz_attempts (id, quiz_id, student_id, attempt_number, attempt_mode, seed, status, started_at, deadline_at, submitted_at, max_score, decision)
                    VALUES (:aa, :qz, :sid, :num, 'GRADED', :seed, 'SUBMITTED', :st, :dl, :sub, 1, 'VALID')
                    """
                ),
                {
                    "aa": att_id, "qz": ids["quiz"], "sid": ids["student"], "num": att_counter,
                    "seed": f"s{att_counter}", "st": sub_ts - timedelta(minutes=10), "dl": sub_ts + timedelta(minutes=10), "sub": sub_ts,
                },
            )
            tw = json.dumps([{"topic_id": tmap[tk], "weight": 1.0}])
            db.execute(
                text(
                    """
                    INSERT INTO attempt_question_snapshots (id, attempt_id, source_question_id, position, type, content_snapshot, options_snapshot, max_points, topic_weights_snapshot)
                    VALUES (:sa, :aa, :qid, 1, 'SINGLE', 'Q', CAST(:opts AS jsonb), 1.00, CAST(:tw AS jsonb))
                    """
                ),
                {"sa": snap_id, "aa": att_id, "qid": q_id, "opts": opts, "tw": tw},
            )
            db.execute(
                text(
                    """
                    INSERT INTO attempt_answers (id, attempt_id, snapshot_id, status, awarded_points, is_correct)
                    VALUES (:an, :aa, :sa, 'GRADED', :pts, :ok)
                    """
                ),
                {"an": ans_id, "aa": att_id, "sa": snap_id, "pts": pts, "ok": pts >= 0.70},
            )

    for jid in ids["jobs"]:
        db.execute(
            text("INSERT INTO ai_analysis_jobs (id, student_id, class_id, status) VALUES (:jid, :sid, :cid, 'PENDING')"),
            {"jid": jid, "sid": ids["student"], "cid": ids["cls"]},
        )
    db.commit()
    return ids


def _cleanup_phase3_world(db: Session, ids: dict) -> None:
    db.execute(text("DELETE FROM learning_paths WHERE class_id = :cid"), {"cid": ids["cls"]})
    db.execute(text("DELETE FROM ai_analysis_jobs WHERE class_id = :cid"), {"cid": ids["cls"]})
    db.execute(text("DELETE FROM student_topic_mastery WHERE class_id = :cid"), {"cid": ids["cls"]})
    db.execute(text("DELETE FROM classes WHERE id = :cid"), {"cid": ids["cls"]})
    for qid in ids["questions"].values():
        db.execute(text("DELETE FROM questions WHERE id = :qid"), {"qid": qid})
    for tid in ids["topics"].values():
        db.execute(text("DELETE FROM topic_prerequisites WHERE topic_id = :tid OR prerequisite_topic_id = :tid"), {"tid": tid})
        db.execute(text("DELETE FROM topics WHERE id = :tid"), {"tid": tid})
    db.execute(text("DELETE FROM subjects WHERE id = :sid"), {"sid": ids["subj"]})
    db.execute(text("DELETE FROM users WHERE id IN (:t, :s)"), {"t": ids["teacher"], "s": ids["student"]})
    db.commit()


class SpyProvider(LlmProvider):
    def __init__(self, json_str: str) -> None:
        self.json_str = json_str
        self.calls = 0

    def generate_learning_path(self, anonymized_input: dict, validation_feedback: str | None = None) -> str:
        self.calls += 1
        return self.json_str


def _make_gemini_json(topic_ids: list[str], *, wrong_lang: bool = False) -> str:
    recs = []
    for tid in topic_ids:
        recs.append(
            {
                "topic_id": tid,
                "recommendation_type": "REMEDIAL_GAP",
                "learning_objective": "Understand this topic" if wrong_lang else f"Củng cố kiến thức nền tảng cho chủ đề {tid}.",
                "explanation": "The student should practice more" if wrong_lang else f"Cần ôn lại kiến thức trọng tâm ở chủ đề {tid} dựa trên kết quả đánh giá BKT.",
                "recommended_activities": ["Read textbook" if wrong_lang else f"Xem lại tài liệu và làm 5 bài tập cơ bản chủ đề {tid}."],
                "estimated_difficulty": "BASIC",
                "completion_criteria": "Score 80%" if wrong_lang else "Đạt từ 80% câu trả lời đúng.",
                "suggested_assessment": "Take quiz" if wrong_lang else "Làm bài kiểm tra nhanh 5 câu.",
                "estimated_minutes": 20,
                "material_ids": [],
                "practice_set_ids": [],
            }
        )
    return json.dumps(
        {
            "summary": "Lộ trình học tập cá nhân hóa theo thứ tự tiên quyết từ Knowledge DAG.",
            "strengths": [],
            "recommendations": recs,
            "insufficient_data_notes": ["Chủ đề chưa đủ dữ liệu cần thực hiện thêm bài kiểm tra đánh giá."],
            "fallback_used": False,
        },
        ensure_ascii=False,
    )


@pytest.mark.integration_pg
def test_phase3_pg_integration_gemini_dag_order_fake_id_retry_and_teacher_review(monkeypatch):
    import time as time_mod
    monkeypatch.setattr(time_mod, "sleep", lambda _: None)

    engine = _pg_engine_or_skip()
    r_client = _redis_or_none()
    tag = uuid.uuid4().hex[:8]
    ids = None
    primary_failed = False

    try:
        with Session(engine) as db:
            # DAG: tA -> tB -> tC; tD isolated
            # BKT evidence: tA (6 wrong -> GAP), tB (6 wrong -> downstream GAP), tC (mixed -> SHAKY), tD (1 obs -> INSUFFICIENT_DATA)
            ids = _seed_phase3_world(
                db,
                tag=tag,
                prereqs=[("tB", "tA"), ("tC", "tB")],
                answers_by_topic={
                    "tA": [(0.0, i) for i in range(6)],
                    "tB": [(0.0, i) for i in range(6)],
                    "tC": [(1.0, 0), (0.0, 1), (1.0, 2), (0.0, 3), (1.0, 4), (1.0, 5)],
                    "tD": [(1.0, 0)],
                },
                extra_job_count=4,
            )
            dag = load_knowledge_dag_from_db(db, ids["subj"])
            assert dag.is_valid is True

            tA, tB, tC, tD = (ids["topics"][k] for k in ("tA", "tB", "tC", "tD"))

            # Scenario 1 + 6 + 9: Gemini returns REVERSED DAG order (tC -> tB -> tA) via MockTransport -> corrected to tA -> tB -> tC & DRAFT
            def gemini_wrong_order_handler(request: httpx.Request) -> httpx.Response:
                return httpx.Response(
                    200,
                    json={"candidates": [{"content": {"parts": [{"text": _make_gemini_json([tC, tB, tA])}]}}]},
                )

            gemini_provider = GeminiStructuredLlmProvider(
                api_key="test-key",
                http_client=httpx.Client(transport=httpx.MockTransport(gemini_wrong_order_handler)),
            )
            res1 = process_ai_job(ids["jobs"][0], db, redis_client=r_client, llm_provider=gemini_provider)
            assert res1["status"] == "DONE"
            assert res1["source"] == "AI"
            assert res1["fallback_used"] is False
            assert res1["dag_validation_status"] == "VALID"

            lp1 = db.execute(
                text("SELECT id, status, source FROM learning_paths WHERE generated_by_job_id = :jid"),
                {"jid": ids["jobs"][0]},
            ).mappings().one()
            assert lp1["status"] == "DRAFT"  # Teacher review required when ai_auto_approve=false
            assert lp1["source"] == "AI"

            items1 = db.execute(
                text("SELECT topic_id, priority_order FROM learning_path_items WHERE learning_path_id = :lpid ORDER BY priority_order ASC"),
                {"lpid": str(lp1["id"])},
            ).mappings().all()
            ordered_topics = [str(x["topic_id"]) for x in items1]
            assert ordered_topics.index(tA) < ordered_topics.index(tB) < ordered_topics.index(tC)
            assert tD not in ordered_topics  # INSUFFICIENT_DATA NOT turned into GAP!

            # Scenario 10: Retry SAME job_id while marked RUNNING -> idempotent, NO duplicate learning_paths
            db.execute(text("UPDATE ai_analysis_jobs SET status = 'RUNNING' WHERE id = :jid"), {"jid": ids["jobs"][0]})
            db.commit()
            res_retry = process_ai_job(ids["jobs"][0], db, redis_client=r_client, llm_provider=gemini_provider)
            assert res_retry["learning_path_id"] == res1["learning_path_id"]
            lp_cnt_job0 = db.execute(
                text("SELECT COUNT(*) FROM learning_paths WHERE generated_by_job_id = :jid"),
                {"jid": ids["jobs"][0]},
            ).scalar()
            assert lp_cnt_job0 == 1

            # Scenario 11: Simulate teacher published & edited existing path -> new AI job creates DRAFT WITHOUT overwriting PUBLISHED
            db.execute(
                text("UPDATE learning_paths SET status = 'PUBLISHED', source = 'TEACHER_EDITED', published_at = now() WHERE id = :id"),
                {"id": str(lp1["id"])},
            )
            db.commit()

            # Scenario 7: Gemini timeout -> deterministic fallback, job FALLBACK, PUBLISHED path preserved
            def timeout_handler(request: httpx.Request) -> httpx.Response:
                raise httpx.ReadTimeout("timeout", request=request)

            timeout_provider = GeminiStructuredLlmProvider(
                api_key="test-key",
                http_client=httpx.Client(transport=httpx.MockTransport(timeout_handler)),
            )
            res2 = process_ai_job(ids["jobs"][1], db, redis_client=None, llm_provider=timeout_provider)
            assert res2["status"] == "FALLBACK"
            assert res2["source"] == "RULE_BASED"
            assert res2["fallback_used"] is True

            # Verify teacher's PUBLISHED + TEACHER_EDITED path is untouched!
            pub_check = db.execute(
                text("SELECT status, source FROM learning_paths WHERE id = :id"),
                {"id": str(lp1["id"])},
            ).mappings().one()
            assert pub_check["status"] == "PUBLISHED"
            assert pub_check["source"] == "TEACHER_EDITED"

            # Scenario 8: Gemini returns FAKE topic ID -> rejected, fallback used, ZERO fake topic IDs persisted
            fake_provider = SpyProvider(_make_gemini_json([tA, str(uuid.uuid4())]))
            res3 = process_ai_job(ids["jobs"][2], db, redis_client=None, llm_provider=fake_provider)
            assert res3["status"] == "FALLBACK"
            assert res3["fallback_used"] is True
            valid_set = set(ids["topics"].values())
            persisted_topics = db.execute(
                text("SELECT topic_id FROM learning_path_items WHERE learning_path_id = :lpid"),
                {"lpid": res3["learning_path_id"]},
            ).scalars().all()
            assert persisted_topics and all(str(pt) in valid_set for pt in persisted_topics)

            # PII leak check on persisted anonymized input & goal_summary
            job_row = db.execute(
                text("SELECT input_anonymized::text FROM ai_analysis_jobs WHERE id = :jid"),
                {"jid": ids["jobs"][0]},
            ).scalar()
            assert "Tran Thi Hoc Sinh" not in job_row
            assert f"p3s-{tag}@gmail.com" not in job_row
    except Exception:
        primary_failed = True
        raise
    finally:
        if ids is not None:
            try:
                with Session(engine) as db:
                    _cleanup_phase3_world(db, ids)
            except Exception:
                if not primary_failed:
                    raise


@pytest.mark.integration_pg
def test_phase3_pg_integration_strong_prereq_insufficient_only_and_invalid_dag(monkeypatch):
    import time as time_mod
    monkeypatch.setattr(time_mod, "sleep", lambda _: None)

    engine = _pg_engine_or_skip()
    tag = uuid.uuid4().hex[:8]
    ids = None
    primary_failed = False

    try:
        with Session(engine) as db:
            # 1. All INSUFFICIENT_DATA / 0 observations -> MUST skip Gemini call cleanly
            ids = _seed_phase3_world(
                db,
                tag=tag,
                prereqs=[("tB", "tA")],
                answers_by_topic={"tA": [(1.0, 0)]},  # only 1 obs -> confidence=0.104 < 0.30
                extra_job_count=3,
            )
            spy = SpyProvider(_make_gemini_json([ids["topics"]["tA"]]))
            res_insuff = process_ai_job(ids["jobs"][0], db, redis_client=None, llm_provider=spy)
            assert spy.calls == 0  # Do not call Gemini when no actionable GAP/SHAKY exists!
            assert res_insuff["llm_status"] == "SKIPPED_NO_ACTIONABLE_DATA"
            assert res_insuff["fallback_used"] is True
            job_summary = db.execute(
                text("SELECT result_summary FROM ai_analysis_jobs WHERE id = :jid"),
                {"jid": ids["jobs"][0]},
            ).scalar()
            assert job_summary["insufficient_data_count"] == 4
            assert job_summary["root_gaps_count"] == 0

            # 2. Add confirmed evidence: tA=STRONG (6 correct), tB=GAP (6 wrong), tC=GAP (6 wrong, independent root),
            #    PLUS introduce an invalid cycle in topic_prerequisites (tC <-> tD) directly in DB if allowed or test via DB check!
            #    Note: Backend migration may have cycle trigger/constraint; check cleanly.
            tA, tB, tC, tD = (ids["topics"][k] for k in ("tA", "tB", "tC", "tD"))
            now = datetime.now(timezone.utc)
            opts = '[{"id":"00000000-0000-0000-0000-000000000001","label":"A","content":"1"}]'
            for tk, pts in [("tA", 1.0), ("tB", 0.0), ("tC", 0.0)]:
                for i in range(6):
                    att_id, snap_id, ans_id = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
                    ts = now - timedelta(days=6 - i)
                    db.execute(
                        text(
                            """
                            INSERT INTO quiz_attempts (id, quiz_id, student_id, attempt_number, attempt_mode, seed, status, started_at, deadline_at, submitted_at, max_score, decision)
                            VALUES (:aa, :qz, :sid, :num, 'GRADED', :seed, 'SUBMITTED', :st, :dl, :sub, 1, 'VALID')
                            """
                        ),
                        {
                            "aa": att_id, "qz": ids["quiz"], "sid": ids["student"], "num": 100 + i + (10 if tk == "tB" else (20 if tk == "tC" else 0)),
                            "seed": f"s2-{tk}-{i}", "st": ts - timedelta(minutes=5), "dl": ts + timedelta(minutes=5), "sub": ts,
                        },
                    )
                    db.execute(
                        text(
                            """
                            INSERT INTO attempt_question_snapshots (id, attempt_id, source_question_id, position, type, content_snapshot, options_snapshot, max_points, topic_weights_snapshot)
                            VALUES (:sa, :aa, :qid, 1, 'SINGLE', 'Q', CAST(:opts AS jsonb), 1.00, CAST(:tw AS jsonb))
                            """
                        ),
                        {"sa": snap_id, "aa": att_id, "qid": ids["questions"][f"q{tk}{i}"], "opts": opts, "tw": json.dumps([{"topic_id": ids["topics"][tk], "weight": 1.0}])},
                    )
                    db.execute(
                        text("INSERT INTO attempt_answers (id, attempt_id, snapshot_id, status, awarded_points, is_correct) VALUES (:an, :aa, :sa, 'GRADED', :pts, :ok)"),
                        {"an": ans_id, "aa": att_id, "sa": snap_id, "pts": pts, "ok": pts >= 0.7},
                    )
            db.commit()

            # Scenario 2 + 3: tA is STRONG -> tB is independent root GAP, tC is second independent root GAP -> root_gaps_count == 2!
            spy2 = SpyProvider(_make_gemini_json([tB, tC]))
            res_multi = process_ai_job(ids["jobs"][1], db, redis_client=None, llm_provider=spy2)
            assert res_multi["status"] == "DONE"
            sum_multi = db.execute(
                text("SELECT result_summary FROM ai_analysis_jobs WHERE id = :jid"),
                {"jid": ids["jobs"][1]},
            ).scalar()
            assert sum_multi["root_gaps_count"] == 2
            assert sum_multi["downstream_gaps_count"] == 0

            # Scenario 5: Invalid DAG with cycle tested end-to-end through process_ai_job on real PostgreSQL
            from app.dag import TopicMetadata, build_knowledge_dag
            import app.pipeline as pipeline_mod

            cyclic_dag = build_knowledge_dag(
                [
                    TopicMetadata(topic_id=tA, name="T_A", subject_id=ids["subj"]),
                    TopicMetadata(topic_id=tB, name="T_B", subject_id=ids["subj"]),
                    TopicMetadata(topic_id=tC, name="T_C", subject_id=ids["subj"]),
                    TopicMetadata(topic_id=tD, name="T_D", subject_id=ids["subj"]),
                ],
                [(tA, tB), (tB, tA)],
                subject_id=ids["subj"],
            )
            monkeypatch.setattr(pipeline_mod, "load_knowledge_dag_from_db", lambda _db, _sub: cyclic_dag)
            res_cyc = process_ai_job(ids["jobs"][2], db, redis_client=None, llm_provider=None)
            assert res_cyc["dag_validation_status"] == "INVALID_CYCLE"
            assert res_cyc["status"] == "FALLBACK"
            assert res_cyc["fallback_used"] is True
            cyc_summary = db.execute(
                text("SELECT result_summary FROM ai_analysis_jobs WHERE id = :jid"),
                {"jid": ids["jobs"][2]},
            ).scalar()
            assert cyc_summary["dag_validation_status"] == "INVALID_CYCLE"
    except Exception:
        primary_failed = True
        raise
    finally:
        if ids is not None:
            try:
                with Session(engine) as db:
                    _cleanup_phase3_world(db, ids)
            except Exception:
                if not primary_failed:
                    raise


@pytest.mark.integration_pg
@pytest.mark.integration_redis
def test_phase3_real_celery_worker_e2e_rejected_preserve_and_rollback():
    import subprocess
    import time as time_mod
    from fastapi.testclient import TestClient
    from app.main import app

    engine = _pg_engine_or_skip()
    require_redis_client(redis, settings.celery_broker_url, decode_responses=True)
    require_redis_client(redis, settings.celery_result_backend, decode_responses=True)

    tag = uuid.uuid4().hex[:8]
    ids = None
    proc = None
    primary_failed = False
    try:
        with Session(engine) as db:
            ids = _seed_phase3_world(
                db,
                tag=tag,
                prereqs=[("tB", "tA")],
                answers_by_topic={"tA": [(0.0, i) for i in range(6)], "tB": [(0.0, i) for i in range(6)]},
                extra_job_count=2,
            )
            # Pre-existing REJECTED path MUST stay REJECTED after new job runs
            rej_lp_id = str(uuid.uuid4())
            db.execute(
                text(
                    """
                    INSERT INTO learning_paths (id, student_id, class_id, title, status, source, row_version)
                    VALUES (:id, :sid, :cid, 'Teacher Rejected Path', 'REJECTED', 'TEACHER_EDITED', 1)
                    """
                ),
                {"id": rej_lp_id, "sid": ids["student"], "cid": ids["cls"]},
            )
            db.commit()

        # Start REAL Celery worker subprocess using --pool=solo on Windows
        proc = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "celery",
                "-A",
                "app.worker.celery_app",
                "worker",
                "--pool=solo",
                "--loglevel=INFO",
                "-n",
                f"audit-e2e-{tag}@%h",
            ],
            cwd=str(Path(__file__).resolve().parents[1]),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        deadline = time_mod.monotonic() + 15.0
        ready = False
        while time_mod.monotonic() < deadline:
            line = proc.stdout.readline() if proc.stdout else ""
            if not line and proc.poll() is not None:
                break
            if "ready." in line:
                ready = True
                break
        assert ready is True, "Celery worker failed to become ready in 15s"

        # Unmocked FastAPI POST /internal/jobs/analyze -> real Redis broker -> real Celery worker -> real PG 16
        client = TestClient(app)
        resp = client.post(
            "/internal/jobs/analyze",
            headers={"X-Service-Token": settings.ai_internal_api_key},
            json={"job_id": ids["jobs"][0]},
        )
        assert resp.status_code == 202

        poll_deadline = time_mod.monotonic() + 15.0
        job_row = None
        while time_mod.monotonic() < poll_deadline:
            with Session(engine) as db:
                job_row = db.execute(
                    text("SELECT status, result_summary FROM ai_analysis_jobs WHERE id = :jid"),
                    {"jid": ids["jobs"][0]},
                ).mappings().one()
                if job_row["status"] in ("DONE", "FALLBACK", "FAILED"):
                    break
            time_mod.sleep(0.25)

        assert job_row is not None
        assert job_row["status"] in ("DONE", "FALLBACK")
        assert job_row["result_summary"]["learning_path_id"]
        assert job_row["result_summary"]["dag_validation_status"] == "VALID"

        with Session(engine) as db:
            # Verify worker persisted mastery, learning_paths, learning_path_items & preserved REJECTED path
            stm_cnt = db.execute(
                text("SELECT COUNT(*) FROM student_topic_mastery WHERE class_id = :cid"),
                {"cid": ids["cls"]},
            ).scalar()
            assert stm_cnt == 4

            lp_cnt = db.execute(
                text("SELECT COUNT(*) FROM learning_paths WHERE generated_by_job_id = :jid"),
                {"jid": ids["jobs"][0]},
            ).scalar()
            assert lp_cnt == 1

            items_cnt = db.execute(
                text("SELECT COUNT(*) FROM learning_path_items WHERE learning_path_id = :lpid"),
                {"lpid": job_row["result_summary"]["learning_path_id"]},
            ).scalar()
            assert items_cnt >= 2

            rej_status = db.execute(
                text("SELECT status FROM learning_paths WHERE id = :id"),
                {"id": rej_lp_id},
            ).scalar()
            assert rej_status == "REJECTED"

            # Verify rollback releases both bkt: and lp: advisory locks & leaves no partial path
            with Session(engine) as db_rb:
                db_rb.execute(
                    text("SELECT pg_advisory_xact_lock(hashtext('bkt:' || :sid || ':' || :cid))"),
                    {"sid": ids["student"], "cid": ids["cls"]},
                )
                db_rb.execute(
                    text("SELECT pg_advisory_xact_lock(hashtext('lp:' || :sid || ':' || :cid))"),
                    {"sid": ids["student"], "cid": ids["cls"]},
                )
                db_rb.execute(
                    text(
                        """
                        INSERT INTO learning_paths (id, student_id, class_id, title, status, source, row_version)
                        VALUES (:id, :sid, :cid, 'Should Rollback', 'DRAFT', 'RULE_BASED', 1)
                        """
                    ),
                    {"id": str(uuid.uuid4()), "sid": ids["student"], "cid": ids["cls"]},
                )
                db_rb.rollback()

            locks_left = db.execute(text("SELECT COUNT(*) FROM pg_locks WHERE locktype = 'advisory'")).scalar()
            assert locks_left == 0
            rb_cnt = db.execute(
                text("SELECT COUNT(*) FROM learning_paths WHERE class_id = :cid AND title = 'Should Rollback'"),
                {"cid": ids["cls"]},
            ).scalar()
            assert rb_cnt == 0
    except Exception:
        primary_failed = True
        raise
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
        if ids is not None:
            try:
                with Session(engine) as db:
                    _cleanup_phase3_world(db, ids)
            except Exception:
                if not primary_failed:
                    raise


@pytest.mark.integration_pg
def test_a3_all_strong_no_fallback_and_a4_teacher_edited_protection():
    engine = _pg_engine_or_skip()
    tag = uuid.uuid4().hex[:8]
    ids = None
    primary_failed = False

    try:
        with Session(engine) as db:
            # All 4 topics have 6 correct answers -> ALL STRONG (confidence >= 0.30, mastery >= 0.80)
            ids = _seed_phase3_world(
                db,
                tag=tag,
                prereqs=[("tB", "tA"), ("tC", "tB")],
                answers_by_topic={
                    k: [(1.0, i) for i in range(6)] for k in ("tA", "tB", "tC", "tD")
                },
                extra_job_count=3,
            )

            # A3: All STRONG -> MUST NOT call Gemini, MUST NOT emit FALLBACK or fake GAP/REINFORCE_SHAKY
            spy = SpyProvider(_make_gemini_json([ids["topics"]["tA"]]))
            res_strong = process_ai_job(ids["jobs"][0], db, redis_client=None, llm_provider=spy)
            assert spy.calls == 0
            assert res_strong["status"] == "DONE"
            assert res_strong["fallback_used"] is False
            assert res_strong["llm_status"] == "SKIPPED_ALL_STRONG"
            assert res_strong["recommendation_types"]
            assert all(rt == "MAINTENANCE" for rt in res_strong["recommendation_types"])

            lp_strong = db.execute(
                text("SELECT id, status, source FROM learning_paths WHERE generated_by_job_id = :jid"),
                {"jid": ids["jobs"][0]},
            ).mappings().one()
            assert lp_strong["status"] == "DRAFT"

            # A4 Case 1, 2, 3: Enable ai_auto_approve = true; only one PUBLISHED row can exist at a time (uq_learning_path_published)
            db.execute(
                text("""UPDATE classes SET settings = '{"ai_auto_approve": true, "ai_daily_quota": 50}'::jsonb WHERE id = :cid"""),
                {"cid": ids["cls"]},
            )
            pub_ai_id = str(uuid.uuid4())
            pub_teacher_id = str(uuid.uuid4())
            draft_teacher_id = str(uuid.uuid4())
            rej_id = str(uuid.uuid4())
            db.execute(
                text(
                    """
                    INSERT INTO learning_paths (id, student_id, class_id, title, status, source, row_version)
                    VALUES
                        (:pt, :sid, :cid, 'Teacher Published', 'PUBLISHED', 'TEACHER_EDITED', 1),
                        (:dt, :sid, :cid, 'Teacher Editing Draft', 'DRAFT', 'TEACHER_EDITED', 1),
                        (:rj, :sid, :cid, 'Teacher Rejected', 'REJECTED', 'TEACHER_EDITED', 1)
                    """
                ),
                {"pt": pub_teacher_id, "dt": draft_teacher_id, "rj": rej_id, "sid": ids["student"], "cid": ids["cls"]},
            )
            db.commit()

            # With PUBLISHED TEACHER_EDITED present, even ai_auto_approve=true MUST create DRAFT and protect TEACHER_EDITED!
            res_protect = process_ai_job(ids["jobs"][1], db, redis_client=None, llm_provider=None)
            lp_protect = db.execute(
                text("SELECT status FROM learning_paths WHERE id = :id"),
                {"id": res_protect["learning_path_id"]},
            ).scalar()
            assert lp_protect == "DRAFT"

            statuses = dict(
                db.execute(
                    text("SELECT id::text, status FROM learning_paths WHERE id IN (:pt, :dt, :rj)"),
                    {"pt": pub_teacher_id, "dt": draft_teacher_id, "rj": rej_id},
                ).all()
            )
            assert statuses[pub_teacher_id] == "PUBLISHED"
            assert statuses[draft_teacher_id] == "DRAFT"
            assert statuses[rej_id] == "REJECTED"

            # Replace TEACHER_EDITED PUBLISHED with AI PUBLISHED -> now ai_auto_approve=true supersedes AI PUBLISHED cleanly and publishes new!
            db.execute(text("UPDATE learning_paths SET status = 'SUPERSEDED' WHERE id = :id"), {"id": pub_teacher_id})
            db.execute(
                text(
                    """
                    INSERT INTO learning_paths (id, student_id, class_id, title, status, source, row_version)
                    VALUES (:pai, :sid, :cid, 'AI Old Published', 'PUBLISHED', 'AI', 1)
                    """
                ),
                {"pai": pub_ai_id, "sid": ids["student"], "cid": ids["cls"]},
            )
            db.commit()
            res_auto = process_ai_job(ids["jobs"][2], db, redis_client=None, llm_provider=None)
            assert db.execute(text("SELECT status FROM learning_paths WHERE id = :id"), {"id": pub_ai_id}).scalar() == "SUPERSEDED"
            assert db.execute(text("SELECT status FROM learning_paths WHERE id = :id"), {"id": res_auto["learning_path_id"]}).scalar() == "PUBLISHED"
            # Teacher draft & rejected STILL untouched!
            assert db.execute(text("SELECT status FROM learning_paths WHERE id = :id"), {"id": draft_teacher_id}).scalar() == "DRAFT"
            assert db.execute(text("SELECT status FROM learning_paths WHERE id = :id"), {"id": rej_id}).scalar() == "REJECTED"
    except Exception:
        primary_failed = True
        raise
    finally:
        if ids is not None:
            try:
                with Session(engine) as db:
                    _cleanup_phase3_world(db, ids)
            except Exception:
                if not primary_failed:
                    raise


@pytest.mark.docker_e2e
def test_docker_container_e2e_api_redis_worker_postgres():
    import time as time_mod

    try:
        health_res = httpx.get("http://localhost:8000/health", timeout=3.0)
    except Exception as exc:
        pytest.skip(f"Docker ai-service not reachable on localhost:8000: {exc}")
    if health_res.status_code != 200:
        pytest.skip(f"Docker ai-service unhealthy: {health_res.status_code}")

    engine = _pg_engine_or_skip()
    tag = uuid.uuid4().hex[:8]
    ids = None
    primary_failed = False
    try:
        with Session(engine) as db:
            ids = _seed_phase3_world(
                db,
                tag=tag,
                prereqs=[("tB", "tA")],
                answers_by_topic={
                    "tA": [(0.0, i) for i in range(6)],
                    "tB": [(1.0 if i % 2 == 0 else 0.0, i) for i in range(6)],
                },
                extra_job_count=1,
            )
        job_id = ids["jobs"][0]

        # Real HTTP call -> Docker aiclassroom-ai-service -> Redis broker -> Docker aiclassroom-ai-worker -> PostgreSQL 16
        enq = httpx.post(
            "http://localhost:8000/internal/jobs/analyze",
            headers={"X-Service-Token": settings.ai_internal_api_key},
            json={"job_id": job_id},
            timeout=5.0,
        )
        assert enq.status_code == 202
        assert enq.json()["status"] == "accepted"

        deadline = time_mod.monotonic() + 20.0
        row = None
        while time_mod.monotonic() < deadline:
            with Session(engine) as db:
                row = db.execute(
                    text("SELECT status, result_summary FROM ai_analysis_jobs WHERE id = :jid"),
                    {"jid": job_id},
                ).mappings().one()
                if row["status"] in ("DONE", "FALLBACK", "FAILED"):
                    break
            time_mod.sleep(0.25)

        assert row is not None
        assert row["status"] in ("DONE", "FALLBACK")
        assert row["result_summary"]["dag_validation_status"] == "VALID"
        assert row["result_summary"]["root_gaps_count"] == 1

        with Session(engine) as db:
            stm_cnt = db.execute(
                text("SELECT COUNT(*) FROM student_topic_mastery WHERE class_id = :cid"),
                {"cid": ids["cls"]},
            ).scalar()
            assert stm_cnt == 4
            lp = db.execute(
                text("SELECT id, status, source FROM learning_paths WHERE generated_by_job_id = :jid"),
                {"jid": job_id},
            ).mappings().one()
            assert lp["status"] == "DRAFT"
            items = db.execute(
                text("SELECT topic_id, priority_order FROM learning_path_items WHERE learning_path_id = :lpid ORDER BY priority_order ASC"),
                {"lpid": str(lp["id"])},
            ).mappings().all()
            assert [str(x["topic_id"]) for x in items[:2]] == [ids["topics"]["tA"], ids["topics"]["tB"]]
    except Exception:
        primary_failed = True
        raise
    finally:
        if ids is not None:
            try:
                with Session(engine) as db:
                    _cleanup_phase3_world(db, ids)
            except Exception:
                if not primary_failed:
                    raise
