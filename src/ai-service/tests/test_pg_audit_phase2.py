import sys
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
import redis
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import settings
from app.pipeline import process_ai_job
from integration_helpers import require_pg_engine, require_redis_client


def _pg_engine_or_skip():
    return require_pg_engine(settings.database_url)


@pytest.mark.integration_pg
def test_pg_g1_advisory_lock_commit_rollback_parallel_and_key_consistency():
    engine = _pg_engine_or_skip()
    sid1, sid2, cid = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())

    # 1. Lock key consistency check across separate sessions
    with Session(engine) as s:
        h1 = s.execute(
            text("SELECT hashtext('bkt:' || :sid || ':' || :cid)"),
            {"sid": sid1, "cid": cid},
        ).scalar()
        h2 = s.execute(
            text("SELECT hashtext('bkt:' || :sid || ':' || :cid)"),
            {"sid": sid1, "cid": cid},
        ).scalar()
        assert h1 == h2

    # 2. COMMIT releases transaction-level advisory lock
    with Session(engine) as db1:
        db1.execute(
            text("SELECT pg_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))"),
            {"student_id": sid1, "class_id": cid},
        )
        with Session(engine) as db_probe:
            acquired = db_probe.execute(
                text("SELECT pg_try_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))"),
                {"student_id": sid1, "class_id": cid},
            ).scalar()
            assert acquired is False
            db_probe.rollback()
        db1.commit()

    with Session(engine) as db_after_commit:
        assert (
            db_after_commit.execute(
                text("SELECT pg_try_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))"),
                {"student_id": sid1, "class_id": cid},
            ).scalar()
            is True
        )
        db_after_commit.commit()

    # 3. ROLLBACK releases transaction-level advisory lock
    with Session(engine) as db1:
        db1.execute(
            text("SELECT pg_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))"),
            {"student_id": sid1, "class_id": cid},
        )
        db1.rollback()

    with Session(engine) as db_after_rb:
        assert (
            db_after_rb.execute(
                text("SELECT pg_try_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))"),
                {"student_id": sid1, "class_id": cid},
            ).scalar()
            is True
        )
        db_after_rb.commit()

    # 4. Same (student_id, class_id) serializes; different students run in parallel
    def hold_same(dur: float):
        with Session(engine) as s:
            s.execute(
                text("SELECT pg_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))"),
                {"student_id": sid1, "class_id": cid},
            )
            acq = time.monotonic()
            time.sleep(dur)
            s.commit()
            rel = time.monotonic()
            return acq, rel

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(hold_same, 0.45)
        time.sleep(0.08)
        f2 = pool.submit(hold_same, 0.15)
        _a1, r1 = f1.result()
        a2, _r2 = f2.result()
    assert a2 >= r1 - 0.02

    def hold_diff(sid: str):
        with Session(engine) as s:
            s.execute(
                text("SELECT pg_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))"),
                {"student_id": sid, "class_id": cid},
            )
            time.sleep(0.40)
            s.commit()

    t0 = time.monotonic()
    with ThreadPoolExecutor(max_workers=2) as pool:
        fa = pool.submit(hold_diff, sid1)
        fb = pool.submit(hold_diff, sid2)
        fa.result()
        fb.result()
    assert (time.monotonic() - t0) < 0.75

    # 5. Direct pg_locks + pg_stat_activity verification with Event synchronization
    got_lock1 = threading.Event()
    release_lock1 = threading.Event()

    def holder_tx():
        with Session(engine) as s1:
            s1.execute(
                text("SELECT pg_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))"),
                {"student_id": sid1, "class_id": cid},
            )
            got_lock1.set()
            release_lock1.wait(timeout=5.0)
            s1.commit()

    def waiter_tx():
        got_lock1.wait(timeout=5.0)
        with Session(engine) as s2:
            s2.execute(
                text("SELECT pg_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))"),
                {"student_id": sid1, "class_id": cid},
            )
            s2.commit()

    th_holder = threading.Thread(target=holder_tx)
    th_waiter = threading.Thread(target=waiter_tx)
    th_holder.start()
    assert got_lock1.wait(timeout=5.0)
    th_waiter.start()
    time.sleep(0.25)
    with Session(engine) as s_obs:
        lock_rows = s_obs.execute(
            text(
                """
                SELECT l.granted, a.wait_event_type, a.wait_event
                FROM pg_locks l
                JOIN pg_stat_activity a ON a.pid = l.pid
                WHERE l.locktype = 'advisory'
                """
            )
        ).mappings().all()
        assert any(r["granted"] is True for r in lock_rows)
        assert any(r["granted"] is False and r["wait_event"] == "advisory" for r in lock_rows)
    release_lock1.set()
    th_holder.join(timeout=5.0)
    th_waiter.join(timeout=5.0)
    with Session(engine) as s_obs:
        remaining_locks = s_obs.execute(
            text("SELECT COUNT(*) FROM pg_locks WHERE locktype = 'advisory'")
        ).scalar()
        assert remaining_locks == 0


@pytest.mark.integration_pg
def test_pg_g1_g2_g6_g10_e2e_upsert_scope_concurrent_replay_and_regrade():
    engine = _pg_engine_or_skip()
    tag = uuid.uuid4().hex[:8]
    teacher_id = str(uuid.uuid4())
    student_id = str(uuid.uuid4())
    other_student_id = str(uuid.uuid4())
    subj_id = str(uuid.uuid4())
    class_a_id = str(uuid.uuid4())
    class_b_id = str(uuid.uuid4())
    t1_id = str(uuid.uuid4())
    t2_id = str(uuid.uuid4())
    q1_id = str(uuid.uuid4())
    q2_id = str(uuid.uuid4())
    quiz_a_id = str(uuid.uuid4())
    quiz_b_id = str(uuid.uuid4())
    att_a1_id = str(uuid.uuid4())
    att_b1_id = str(uuid.uuid4())
    snap_a1_id = str(uuid.uuid4())
    snap_a2_id = str(uuid.uuid4())
    snap_b1_id = str(uuid.uuid4())
    ans_a1_id = str(uuid.uuid4())
    ans_a2_id = str(uuid.uuid4())
    ans_b1_id = str(uuid.uuid4())
    job_a1_id = str(uuid.uuid4())
    job_a2_id = str(uuid.uuid4())
    job_a3_id = str(uuid.uuid4())
    job_b1_id = str(uuid.uuid4())

    now = datetime.now(timezone.utc)
    try:
        r_client = redis.Redis.from_url(settings.redis_url, decode_responses=True)
        r_client.ping()
    except Exception:
        r_client = None

    primary_failed = False
    try:
        with Session(engine) as db:
            db.execute(
                text(
                    """
                    INSERT INTO users (id, google_sub, email, full_name, sys_role, status)
                    VALUES (:tid, :tg, :te, 'Teacher PG', 'TEACHER', 'ACTIVE'),
                           (:sid, :sg, :se, 'Student PG', 'STUDENT', 'ACTIVE'),
                           (:oid, :og, :oe, 'Other PG', 'STUDENT', 'ACTIVE')
                    """
                ),
                {
                    "tid": teacher_id, "tg": f"tg-{tag}", "te": f"tp-{tag}@gmail.com",
                    "sid": student_id, "sg": f"sg-{tag}", "se": f"sp-{tag}@gmail.com",
                    "oid": other_student_id, "og": f"og-{tag}", "oe": f"op-{tag}@gmail.com",
                },
            )
            db.execute(
                text("INSERT INTO subjects (id, code, name, is_active) VALUES (:id, :code, 'PG Audit Sub', true)"),
                {"id": subj_id, "code": f"PGA{tag}"},
            )
            db.execute(
                text(
                    """
                    INSERT INTO classes (id, subject_id, owner_teacher_id, join_code, join_code_expires_at, name, status)
                    VALUES (:ca, :sub, :tid, :jca, now() + interval '7 days', 'PG Class A', 'ACTIVE'),
                           (:cb, :sub, :tid, :jcb, now() + interval '7 days', 'PG Class B', 'ACTIVE')
                    """
                ),
                {"ca": class_a_id, "cb": class_b_id, "sub": subj_id, "tid": teacher_id, "jca": f"C{tag[:7]}".upper(), "jcb": f"D{tag[:7]}".upper()},
            )
            db.execute(
                text(
                    """
                    INSERT INTO topics (id, subject_id, name, slug, depth, sort_order, is_active)
                    VALUES (:t1, :sub, 'Topic PG 1', :s1, 1, 1, true),
                           (:t2, :sub, 'Topic PG 2', :s2, 1, 2, true)
                    """
                ),
                {"t1": t1_id, "t2": t2_id, "sub": subj_id, "s1": f"pg1-{tag}", "s2": f"pg2-{tag}"},
            )
            db.execute(
                text(
                    """
                    INSERT INTO questions (id, subject_id, created_by, type, content, difficulty, status, visibility)
                    VALUES (:q1, :sub, :tid, 'SINGLE', 'Q1', 2, 'ACTIVE', 'PRIVATE'),
                           (:q2, :sub, :tid, 'SINGLE', 'Q2', 2, 'ACTIVE', 'PRIVATE')
                    """
                ),
                {"q1": q1_id, "q2": q2_id, "sub": subj_id, "tid": teacher_id},
            )
            db.execute(
                text(
                    """
                    INSERT INTO quizzes (id, class_id, created_by, title, selection_mode, max_score, duration_minutes, status)
                    VALUES (:qza, :ca, :tid, 'Quiz A', 'MANUAL', 10, 30, 'PUBLISHED'),
                           (:qzb, :cb, :tid, 'Quiz B', 'MANUAL', 10, 30, 'PUBLISHED')
                    """
                ),
                {"qza": quiz_a_id, "qzb": quiz_b_id, "ca": class_a_id, "cb": class_b_id, "tid": teacher_id},
            )
            db.execute(
                text(
                    """
                    INSERT INTO quiz_attempts (id, quiz_id, student_id, attempt_number, attempt_mode, seed, status, started_at, deadline_at, submitted_at, max_score, decision)
                    VALUES
                        (:aa, :qza, :sid, 1, 'GRADED', 'sa', 'SUBMITTED', :st1, :dl1, :sub1, 2, 'VALID'),
                        (:ab, :qzb, :sid, 1, 'GRADED', 'sb', 'SUBMITTED', :st1, :dl1, :sub1, 1, 'VALID')
                    """
                ),
                {
                    "aa": att_a1_id, "ab": att_b1_id, "qza": quiz_a_id, "qzb": quiz_b_id, "sid": student_id,
                    "st1": now - timedelta(minutes=20), "dl1": now + timedelta(minutes=10), "sub1": now - timedelta(minutes=5),
                },
            )
            opts = '[{"id":"00000000-0000-0000-0000-000000000001","label":"A","content":"1"}]'
            tw1 = f'[{{"topic_id":"{t1_id}","weight":1.0}}]'
            tw2 = f'[{{"topic_id":"{t2_id}","weight":1.0}}]'
            db.execute(
                text(
                    """
                    INSERT INTO attempt_question_snapshots (id, attempt_id, source_question_id, position, type, content_snapshot, options_snapshot, max_points, topic_weights_snapshot)
                    VALUES
                        (:sa1, :aa, :q1, 1, 'SINGLE', 'Q1', CAST(:opts AS jsonb), 1.00, CAST(:tw1 AS jsonb)),
                        (:sa2, :aa, :q2, 2, 'SINGLE', 'Q2', CAST(:opts AS jsonb), 1.00, CAST(:tw2 AS jsonb)),
                        (:sb1, :ab, :q1, 1, 'SINGLE', 'Q1', CAST(:opts AS jsonb), 1.00, CAST(:tw1 AS jsonb))
                    """
                ),
                {
                    "sa1": snap_a1_id, "sa2": snap_a2_id, "sb1": snap_b1_id,
                    "aa": att_a1_id, "ab": att_b1_id, "q1": q1_id, "q2": q2_id,
                    "opts": opts, "tw1": tw1, "tw2": tw2,
                },
            )
            db.execute(
                text(
                    """
                    INSERT INTO attempt_answers (id, attempt_id, snapshot_id, status, awarded_points, is_correct)
                    VALUES
                        (:ana1, :aa, :sa1, 'GRADED', 1.00, true),
                        (:ana2, :aa, :sa2, 'GRADED', 0.00, false),
                        (:anb1, :ab, :sb1, 'GRADED', 0.00, false)
                    """
                ),
                {"ana1": ans_a1_id, "ana2": ans_a2_id, "anb1": ans_b1_id, "aa": att_a1_id, "ab": att_b1_id, "sa1": snap_a1_id, "sa2": snap_a2_id, "sb1": snap_b1_id},
            )
            db.execute(
                text(
                    """
                    INSERT INTO student_topic_mastery (id, student_id, class_id, topic_id, mastery_score, confidence_level, total_attempts, correct_count)
                    VALUES (gen_random_uuid(), :oid, :ca, :t1, 0.9123, 0.8000, 5, 5)
                    """
                ),
                {"oid": other_student_id, "ca": class_a_id, "t1": t1_id},
            )
            db.execute(
                text(
                    """
                    INSERT INTO ai_analysis_jobs (id, student_id, class_id, attempt_id, status)
                    VALUES (:ja1, :sid, :ca, :aa, 'PENDING'),
                           (:ja2, :sid, :ca, :aa, 'PENDING'),
                           (:jb1, :sid, :cb, :ab, 'PENDING')
                    """
                ),
                {"ja1": job_a1_id, "ja2": job_a2_id, "jb1": job_b1_id, "sid": student_id, "ca": class_a_id, "cb": class_b_id, "aa": att_a1_id, "ab": att_b1_id},
            )
            db.commit()

        def run_job(jid: str):
            with Session(engine) as s:
                return process_ai_job(jid, s, redis_client=r_client)

        with ThreadPoolExecutor(max_workers=3) as pool:
            res_a1 = pool.submit(run_job, job_a1_id).result()
            res_a2 = pool.submit(run_job, job_a2_id).result()
            res_b1 = pool.submit(run_job, job_b1_id).result()

        assert res_a1["status"] in ("DONE", "FALLBACK")
        assert res_a2["status"] in ("DONE", "FALLBACK")
        assert res_b1["status"] in ("DONE", "FALLBACK")

        with Session(engine) as db:
            cnt_a = db.execute(
                text("SELECT COUNT(*) FROM student_topic_mastery WHERE student_id = :sid AND class_id = :ca"),
                {"sid": student_id, "ca": class_a_id},
            ).scalar()
            assert cnt_a == 2

            row_a1 = db.execute(
                text("SELECT id, mastery_score, correct_count FROM student_topic_mastery WHERE student_id = :sid AND class_id = :ca AND topic_id = :t1"),
                {"sid": student_id, "ca": class_a_id, "t1": t1_id},
            ).mappings().one()
            row_b1 = db.execute(
                text("SELECT mastery_score, correct_count FROM student_topic_mastery WHERE student_id = :sid AND class_id = :cb AND topic_id = :t1"),
                {"sid": student_id, "cb": class_b_id, "t1": t1_id},
            ).mappings().one()
            assert float(row_a1["mastery_score"]) > 0.50 and row_a1["correct_count"] == 1
            assert float(row_b1["mastery_score"]) < 0.25 and row_b1["correct_count"] == 0

            other_score = db.execute(
                text("SELECT mastery_score FROM student_topic_mastery WHERE student_id = :oid AND class_id = :ca AND topic_id = :t1"),
                {"oid": other_student_id, "ca": class_a_id, "t1": t1_id},
            ).scalar()
            assert float(other_score) == 0.9123

            # Simulate regrade on Class A t1 (1.0 -> 0.0) + replay via job_a3_id -> updates in-place (same row id)
            db.execute(
                text("UPDATE attempt_answers SET awarded_points = 0.00, is_correct = false WHERE id = :ana1"),
                {"ana1": ans_a1_id},
            )
            db.execute(
                text("INSERT INTO ai_analysis_jobs (id, student_id, class_id, status) VALUES (:j3, :sid, :ca, 'PENDING')"),
                {"j3": job_a3_id, "sid": student_id, "ca": class_a_id},
            )
            db.commit()

        run_job(job_a3_id)

        with Session(engine) as db:
            after_regrade = db.execute(
                text("SELECT id, mastery_score, correct_count FROM student_topic_mastery WHERE student_id = :sid AND class_id = :ca AND topic_id = :t1"),
                {"sid": student_id, "ca": class_a_id, "t1": t1_id},
            ).mappings().one()
            assert after_regrade["id"] == row_a1["id"]
            assert float(after_regrade["mastery_score"]) < 0.25
            assert after_regrade["correct_count"] == 0

            # Rollback leaves no partial update
            with Session(engine) as db_rb:
                db_rb.execute(
                    text("UPDATE student_topic_mastery SET mastery_score = 0.9999 WHERE id = :id"),
                    {"id": row_a1["id"]},
                )
                db_rb.rollback()
            check_rb = db.execute(
                text("SELECT mastery_score FROM student_topic_mastery WHERE id = :id"),
                {"id": row_a1["id"]},
            ).scalar()
            assert check_rb == after_regrade["mastery_score"]

    except Exception:
        primary_failed = True
        raise
    finally:
        try:
            with Session(engine) as db:
                db.execute(text("DELETE FROM learning_paths WHERE class_id IN (:ca, :cb)"), {"ca": class_a_id, "cb": class_b_id})
                db.execute(text("DELETE FROM ai_analysis_jobs WHERE class_id IN (:ca, :cb)"), {"ca": class_a_id, "cb": class_b_id})
                db.execute(text("DELETE FROM student_topic_mastery WHERE class_id IN (:ca, :cb)"), {"ca": class_a_id, "cb": class_b_id})
                db.execute(text("DELETE FROM classes WHERE id IN (:ca, :cb)"), {"ca": class_a_id, "cb": class_b_id})
                db.execute(text("DELETE FROM questions WHERE id IN (:q1, :q2)"), {"q1": q1_id, "q2": q2_id})
                db.execute(text("DELETE FROM topics WHERE id IN (:t1, :t2)"), {"t1": t1_id, "t2": t2_id})
                db.execute(text("DELETE FROM subjects WHERE id = :sid"), {"sid": subj_id})
                db.execute(text("DELETE FROM users WHERE id IN (:t, :s, :o)"), {"t": teacher_id, "s": student_id, "o": other_student_id})
                db.commit()
        except Exception:
            if not primary_failed:
                raise


@pytest.mark.integration_pg
@pytest.mark.integration_redis
def test_pg_g10_job_status_retry_and_worker_callable():
    engine = _pg_engine_or_skip()
    require_redis_client(redis, settings.redis_url, decode_responses=True)
    from app.worker import analyze_job_task

    tag = uuid.uuid4().hex[:8]
    teacher_id = str(uuid.uuid4())
    student_id = str(uuid.uuid4())
    subj_id = str(uuid.uuid4())
    class_id = str(uuid.uuid4())
    t1_id = str(uuid.uuid4())
    q1_id = str(uuid.uuid4())
    quiz_id = str(uuid.uuid4())
    att_id = str(uuid.uuid4())
    snap_id = str(uuid.uuid4())
    ans_id = str(uuid.uuid4())
    job_run_id = str(uuid.uuid4())
    job_done_id = str(uuid.uuid4())
    job_fb_id = str(uuid.uuid4())
    job_can_id = str(uuid.uuid4())
    job_running_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc)
    primary_failed = False

    try:
        with Session(engine) as db:
            db.execute(
                text(
                    """
                    INSERT INTO users (id, google_sub, email, full_name, sys_role, status)
                    VALUES (:tid, :tg, :te, 'Teacher Retry', 'TEACHER', 'ACTIVE'),
                           (:sid, :sg, :se, 'Student Retry', 'STUDENT', 'ACTIVE')
                    """
                ),
                {
                    "tid": teacher_id, "tg": f"tr-{tag}", "te": f"tr-{tag}@gmail.com",
                    "sid": student_id, "sg": f"sr-{tag}", "se": f"sr-{tag}@gmail.com",
                },
            )
            db.execute(
                text("INSERT INTO subjects (id, code, name, is_active) VALUES (:id, :code, 'Retry Sub', true)"),
                {"id": subj_id, "code": f"RT{tag}"},
            )
            db.execute(
                text(
                    """
                    INSERT INTO classes (id, subject_id, owner_teacher_id, join_code, join_code_expires_at, name, status)
                    VALUES (:cid, :sub, :tid, :jc, now() + interval '7 days', 'Retry Class', 'ACTIVE')
                    """
                ),
                {"cid": class_id, "sub": subj_id, "tid": teacher_id, "jc": f"R{tag[:7]}".upper()},
            )
            db.execute(
                text(
                    """
                    INSERT INTO topics (id, subject_id, name, slug, depth, sort_order, is_active)
                    VALUES (:t1, :sub, 'Topic Retry', :s1, 1, 1, true)
                    """
                ),
                {"t1": t1_id, "sub": subj_id, "s1": f"rt-{tag}"},
            )
            db.execute(
                text(
                    """
                    INSERT INTO questions (id, subject_id, created_by, type, content, difficulty, status, visibility)
                    VALUES (:q1, :sub, :tid, 'SINGLE', 'Q1', 2, 'ACTIVE', 'PRIVATE')
                    """
                ),
                {"q1": q1_id, "sub": subj_id, "tid": teacher_id},
            )
            db.execute(
                text(
                    """
                    INSERT INTO quizzes (id, class_id, created_by, title, selection_mode, max_score, duration_minutes, status)
                    VALUES (:qz, :cid, :tid, 'Quiz R', 'MANUAL', 10, 30, 'PUBLISHED')
                    """
                ),
                {"qz": quiz_id, "cid": class_id, "tid": teacher_id},
            )
            db.execute(
                text(
                    """
                    INSERT INTO quiz_attempts (id, quiz_id, student_id, attempt_number, attempt_mode, seed, status, started_at, deadline_at, submitted_at, max_score, decision)
                    VALUES (:aa, :qz, :sid, 1, 'GRADED', 'sr', 'SUBMITTED', :st, :dl, :sub, 1, 'VALID')
                    """
                ),
                {
                    "aa": att_id, "qz": quiz_id, "sid": student_id,
                    "st": now - timedelta(minutes=15), "dl": now + timedelta(minutes=15), "sub": now - timedelta(minutes=3),
                },
            )
            db.execute(
                text(
                    """
                    INSERT INTO attempt_question_snapshots (id, attempt_id, source_question_id, position, type, content_snapshot, options_snapshot, max_points, topic_weights_snapshot)
                    VALUES (:sa, :aa, :q1, 1, 'SINGLE', 'Q1', CAST('[{"id":"00000000-0000-0000-0000-000000000001","label":"A","content":"1"}]' AS jsonb), 1.00, CAST(:tw AS jsonb))
                    """
                ),
                {"sa": snap_id, "aa": att_id, "q1": q1_id, "tw": f'[{{"topic_id":"{t1_id}","weight":1.0}}]'},
            )
            db.execute(
                text("INSERT INTO attempt_answers (id, attempt_id, snapshot_id, status, awarded_points, is_correct) VALUES (:an, :aa, :sa, 'GRADED', 1.00, true)"),
                {"an": ans_id, "aa": att_id, "sa": snap_id},
            )
            db.execute(
                text(
                    """
                    INSERT INTO ai_analysis_jobs (id, student_id, class_id, attempt_id, status)
                    VALUES (:jr, :sid, :cid, :aa, 'PENDING'),
                           (:jd, :sid, :cid, :aa, 'DONE'),
                           (:jf, :sid, :cid, :aa, 'FALLBACK'),
                           (:jc, :sid, :cid, :aa, 'CANCELLED'),
                           (:jrun, :sid, :cid, :aa, 'RUNNING')
                    """
                ),
                {
                    "jr": job_run_id,
                    "jd": job_done_id,
                    "jf": job_fb_id,
                    "jc": job_can_id,
                    "jrun": job_running_id,
                    "sid": student_id,
                    "cid": class_id,
                    "aa": att_id,
                },
            )
            db.commit()

        # Execute worker callable directly against real PostgreSQL + Redis
        res_run = analyze_job_task(job_run_id)
        assert res_run["status"] in ("DONE", "FALLBACK")

        with Session(engine) as db:
            lp_before = db.execute(
                text("SELECT COUNT(*) FROM learning_paths WHERE class_id = :cid"),
                {"cid": class_id},
            ).scalar()
            assert lp_before == 1
            mastery_before = db.execute(
                text("SELECT mastery_score, trend, confidence_level FROM student_topic_mastery WHERE class_id = :cid"),
                {"cid": class_id},
            ).mappings().one()

            # Retry terminal states -> strictly no-op
            assert process_ai_job(job_done_id, db)["status"] == "DONE"
            assert process_ai_job(job_fb_id, db)["status"] == "FALLBACK"
            assert process_ai_job(job_can_id, db)["status"] == "CANCELLED"
            lp_after_terminal = db.execute(
                text("SELECT COUNT(*) FROM learning_paths WHERE class_id = :cid"),
                {"cid": class_id},
            ).scalar()
            assert lp_after_terminal == 1

            # Retry a RUNNING job -> mastery remains idempotent, but a new learning_path row is created
            res_running = process_ai_job(job_running_id, db)
            assert res_running["status"] in ("DONE", "FALLBACK")
            mastery_after_running = db.execute(
                text("SELECT mastery_score, trend, confidence_level FROM student_topic_mastery WHERE class_id = :cid"),
                {"cid": class_id},
            ).mappings().one()
            assert mastery_after_running == mastery_before
            stm_count = db.execute(
                text("SELECT COUNT(*) FROM student_topic_mastery WHERE class_id = :cid"),
                {"cid": class_id},
            ).scalar()
            assert stm_count == 1
    except Exception:
        primary_failed = True
        raise
    finally:
        try:
            with Session(engine) as db:
                db.execute(text("DELETE FROM learning_paths WHERE class_id = :cid"), {"cid": class_id})
                db.execute(text("DELETE FROM ai_analysis_jobs WHERE class_id = :cid"), {"cid": class_id})
                db.execute(text("DELETE FROM student_topic_mastery WHERE class_id = :cid"), {"cid": class_id})
                db.execute(text("DELETE FROM classes WHERE id = :cid"), {"cid": class_id})
                db.execute(text("DELETE FROM questions WHERE id = :q1"), {"q1": q1_id})
                db.execute(text("DELETE FROM topics WHERE id = :t1"), {"t1": t1_id})
                db.execute(text("DELETE FROM subjects WHERE id = :sid"), {"sid": subj_id})
                db.execute(text("DELETE FROM users WHERE id IN (:t, :s)"), {"t": teacher_id, "s": student_id})
                db.commit()
        except Exception:
            if not primary_failed:
                raise
