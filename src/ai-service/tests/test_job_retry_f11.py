import json
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

import redis
from sqlalchemy import create_engine, event, exc as sa_exc, text
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import pipeline  # noqa: E402
from app.pipeline import (  # noqa: E402
    TransientJobError,
    classify_job_exception,
    process_ai_job,
    sanitize_job_error_message,
)


def _create_sqlite_session():
    engine = create_engine("sqlite:///:memory:", future=True)

    @event.listens_for(engine, "connect")
    def _register_pg_compat(dbapi_connection: sqlite3.Connection, _connection_record):
        dbapi_connection.create_function("now", 0, lambda: datetime.now(timezone.utc).isoformat())

    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = SessionLocal()
    db.execute(text("CREATE TABLE subjects (id TEXT PRIMARY KEY, name TEXT)"))
    db.execute(text("CREATE TABLE users (id TEXT PRIMARY KEY, full_name TEXT, email TEXT)"))
    db.execute(text("CREATE TABLE classes (id TEXT PRIMARY KEY, subject_id TEXT, settings TEXT)"))
    db.execute(text("CREATE TABLE topics (id TEXT PRIMARY KEY, subject_id TEXT, name TEXT, is_active INTEGER)"))
    db.execute(
        text(
            """
            CREATE TABLE ai_analysis_jobs (
                id TEXT PRIMARY KEY,
                student_id TEXT,
                class_id TEXT,
                attempt_id TEXT,
                submission_id TEXT,
                status TEXT,
                retry_count INTEGER NOT NULL DEFAULT 0,
                input_anonymized TEXT,
                fingerprint TEXT,
                result_summary TEXT,
                error_message TEXT,
                locked_at TEXT,
                completed_at TEXT,
                updated_at TEXT
            )
            """
        )
    )
    db.execute(text("INSERT INTO subjects (id, name) VALUES ('sub-1', 'Toan')"))
    db.execute(text("INSERT INTO users (id, full_name, email) VALUES ('stu-1', 'Nguyen Van Test', 'test@example.com')"))
    db.execute(
        text(
            """
            INSERT INTO classes (id, subject_id, settings)
            VALUES ('cls-valid', 'sub-1', '{"ai_auto_approve": false, "ai_daily_quota": 50}')
            """
        )
    )
    db.execute(
        text(
            """
            INSERT INTO classes (id, subject_id, settings)
            VALUES ('cls-poison', 'sub-1', '{"ai_auto_approve": false, "ai_daily_quota": "POISON_NOT_INT"}')
            """
        )
    )
    db.commit()
    return db


def test_classify_job_exception_distinguishes_transient_and_permanent():
    assert classify_job_exception(TransientJobError("temp")) == (True, "RETRYABLE")
    assert classify_job_exception(sa_exc.OperationalError("stmt", {}, Exception("conn drop"))) == (True, "RETRYABLE")
    assert classify_job_exception(sa_exc.InterfaceError("stmt", {}, Exception("closed"))) == (True, "RETRYABLE")
    assert classify_job_exception(redis.ConnectionError("redis down")) == (True, "RETRYABLE")
    assert classify_job_exception(TimeoutError("timed out")) == (True, "RETRYABLE")
    assert classify_job_exception(ConnectionError("reset")) == (True, "RETRYABLE")

    assert classify_job_exception(ValueError("bad int")) == (False, "NON_RETRYABLE")
    assert classify_job_exception(KeyError("missing")) == (False, "NON_RETRYABLE")
    assert classify_job_exception(json.JSONDecodeError("bad", "{", 0)) == (False, "NON_RETRYABLE")
    assert classify_job_exception(sa_exc.DataError("stmt", {}, Exception("bad uuid"))) == (False, "NON_RETRYABLE")
    assert classify_job_exception(sa_exc.IntegrityError("stmt", {}, Exception("fk"))) == (False, "NON_RETRYABLE")
    assert classify_job_exception(RuntimeError("generic unknown bug")) == (False, "NON_RETRYABLE")


def test_sanitize_job_error_message_redacts_secrets_and_pii():
    exc = ValueError("Bearer secret_tok_123 api_key=abcXYZ for Nguyen Van Test sv@gmail.com 0912345678")
    msg = sanitize_job_error_message(exc, "NON_RETRYABLE retry=1", known_names=["Nguyen Van Test"])
    assert msg.startswith("[NON_RETRYABLE retry=1] ValueError:")
    assert "secret_tok_123" not in msg
    assert "abcXYZ" not in msg
    assert "Nguyen Van Test" not in msg
    assert "sv@gmail.com" not in msg
    assert "0912345678" not in msg


def test_poison_non_retryable_fails_immediately_and_blocks_reexecution():
    db = _create_sqlite_session()
    db.execute(
        text(
            "INSERT INTO ai_analysis_jobs (id, student_id, class_id, status, retry_count) VALUES ('job-poison', 'stu-1', 'cls-poison', 'PENDING', 0)"
        )
    )
    db.commit()

    res1 = process_ai_job("job-poison", db)
    assert res1["status"] == "FAILED"
    assert res1["retry_count"] == 1
    assert "ValueError" in res1["error_message"]

    row = db.execute(
        text("SELECT status, retry_count, error_message, locked_at, completed_at FROM ai_analysis_jobs WHERE id = 'job-poison'")
    ).mappings().first()
    assert row["status"] == "FAILED"
    assert row["retry_count"] == 1
    assert row["locked_at"] is None
    assert row["completed_at"] is not None
    assert "POISON_NOT_INT" in row["error_message"]

    # Terminal guard: dispatching FAILED job again is a no-op
    res2 = process_ai_job("job-poison", db)
    assert res2 == {"status": "FAILED"}
    row2 = db.execute(text("SELECT retry_count FROM ai_analysis_jobs WHERE id = 'job-poison'")).mappings().first()
    assert row2["retry_count"] == 1
    db.close()


def test_transient_error_exhausts_at_max_retries_then_marks_failed(monkeypatch):
    db = _create_sqlite_session()
    db.execute(
        text(
            "INSERT INTO ai_analysis_jobs (id, student_id, class_id, status, retry_count) VALUES ('job-trans', 'stu-1', 'cls-valid', 'PENDING', 0)"
        )
    )
    db.commit()

    def _boom_replay(_db, _sid, _cid):
        raise sa_exc.OperationalError("SELECT 1", {}, Exception("Canceling statement due to user request"))

    monkeypatch.setattr(pipeline, "replay_student_class_from_db", _boom_replay)

    # Attempt 0 + Retries 1..2 -> PENDING with retry_count 1..3
    for expected_retry in (1, 2, 3):
        out = process_ai_job("job-trans", db)
        assert out["status"] == "PENDING"
        assert out["retry_count"] == expected_retry
        row = db.execute(
            text("SELECT status, retry_count, locked_at, completed_at, error_message FROM ai_analysis_jobs WHERE id = 'job-trans'")
        ).mappings().first()
        assert row["status"] == "PENDING"
        assert row["retry_count"] == expected_retry
        assert row["locked_at"] is None
        assert row["completed_at"] is None
        assert f"[RETRYABLE {expected_retry}/3]" in row["error_message"]

    # Retry 3 fails -> FAILED, retry_count stays capped at 3
    out_final = process_ai_job("job-trans", db)
    assert out_final["status"] == "FAILED"
    assert out_final["retry_count"] == 3
    row_final = db.execute(
        text("SELECT status, retry_count, locked_at, completed_at, error_message FROM ai_analysis_jobs WHERE id = 'job-trans'")
    ).mappings().first()
    assert row_final["status"] == "FAILED"
    assert row_final["retry_count"] == 3
    assert row_final["locked_at"] is None
    assert row_final["completed_at"] is not None
    assert "[RETRY_EXHAUSTED 3/3]" in row_final["error_message"]

    # Further calls stay blocked as FAILED
    assert process_ai_job("job-trans", db) == {"status": "FAILED"}
    db.close()


def test_already_running_and_terminal_states_do_not_double_increment():
    db = _create_sqlite_session()
    now_iso = datetime.now(timezone.utc).isoformat()
    for status in ("RUNNING", "DONE", "FALLBACK", "CANCELLED", "FAILED"):
        locked = now_iso if status == "RUNNING" else None
        db.execute(
            text(
                "INSERT INTO ai_analysis_jobs (id, student_id, class_id, status, retry_count, locked_at) VALUES (:id, 'stu-1', 'cls-valid', :st, 1, :lk)"
            ),
            {"id": f"job-{status}", "st": status, "lk": locked},
        )
    db.commit()

    assert process_ai_job("job-RUNNING", db) == {"status": "ALREADY_RUNNING"}
    assert process_ai_job("job-DONE", db) == {"status": "DONE"}
    assert process_ai_job("job-FALLBACK", db) == {"status": "FALLBACK"}
    assert process_ai_job("job-CANCELLED", db) == {"status": "CANCELLED"}
    assert process_ai_job("job-FAILED", db) == {"status": "FAILED"}

    rows = db.execute(text("SELECT id, retry_count FROM ai_analysis_jobs")).mappings().all()
    assert all(r["retry_count"] == 1 for r in rows)
    db.close()
