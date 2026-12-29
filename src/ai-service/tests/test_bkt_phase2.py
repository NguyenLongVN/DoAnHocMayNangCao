import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.main import app
from app.config import settings
from app.scoring import (
    BktObservation,
    BktParams,
    BktThresholds,
    InvalidBktParameterError,
    RawAnswerRecord,
    apply_forget,
    apply_learning_transition,
    bayesian_update,
    classify_knowledge_state,
    compute_bkt_confidence,
    normalize_observations,
    replay_from_raw_records,
    replay_student_class_from_db,
    replay_topic_bkt,
    step_bkt,
)


def _obs(
    source_id: str,
    *,
    student_id: str = "stu-1",
    topic_id: str = "t-1",
    question_id: str | None = None,
    correct: int = 1,
    raw_score: float | None = None,
    submitted_at: str = "2026-12-01T00:00:00Z",
    attempt_number: int = 1,
    delta_days: float = 0.0,
) -> BktObservation:
    rs = float(correct) if raw_score is None else raw_score
    return BktObservation(
        source_id=source_id,
        student_id=student_id,
        question_id=question_id or f"q-{source_id}",
        primary_topic_id=topic_id,
        raw_score=rs,
        correct=correct,  # type: ignore[arg-type]
        question_type="SINGLE",
        num_options=4,
        difficulty=2,
        submitted_at=submitted_at,  # type: ignore[arg-type]
        attempt_number=attempt_number,
        status="GRADED",
        delta_days=delta_days,
    )


def _raw(
    source_id: str,
    *,
    student_id: str = "stu-1",
    topic_id: str = "t-1",
    question_id: str | None = None,
    awarded: float = 1.0,
    max_pts: float = 1.0,
    submitted_at: str = "2026-12-01T00:00:00Z",
    attempt_number: int = 1,
    attempt_decision: str = "VALID",
    answer_status: str = "GRADED",
) -> RawAnswerRecord:
    return RawAnswerRecord(
        source_id=source_id,
        student_id=student_id,
        question_id=question_id or f"q-{source_id}",
        attempt_status="SUBMITTED",
        attempt_decision=attempt_decision,
        answer_status=answer_status,
        question_type="SINGLE",
        awarded_points=awarded,
        max_points=max_pts,
        topic_weights_snapshot=[{"topic_id": topic_id, "weight": 1.0}],
        options_snapshot=[{"id": "a"}, {"id": "b"}, {"id": "c"}, {"id": "d"}],
        difficulty=2,
        submitted_at=submitted_at,
        attempt_number=attempt_number,
    )


# ==============================================================================
# G1. BKT cơ bản
# ==============================================================================
def test_g1_bkt_initialization_and_empty_topic():
    params = BktParams(p_l0=0.30, p_t=0.20, p_g=0.25, p_s=0.10, p_f=0.05)
    ev = replay_topic_bkt("stu-1", "t-1", [], params=params)
    assert ev.mastery_score == 0.30
    assert ev.confidence_level == 0.0
    assert ev.classification == "INSUFFICIENT_DATA"
    assert ev.bkt_state == "GAP"
    assert ev.total_attempts == 0


def test_g1_bayesian_update_correct_incorrect_guess_and_slip():
    p = 0.25
    p_g = 0.25
    p_s = 0.10
    p_t = 0.15

    # Correct when prior is low (possible lucky guess, posterior must be > p but < 1)
    post_ok = bayesian_update(p, 1, p_g, p_s)
    expected_ok = (p * (1 - p_s)) / (p * (1 - p_s) + (1 - p) * p_g)
    assert post_ok == pytest.approx(expected_ok, rel=1e-9)
    assert p < post_ok < 1.0

    # Incorrect when already high mastery (slip protection: shouldn't collapse to 0)
    post_slip = bayesian_update(0.95, 0, p_g, p_s)
    expected_slip = (0.95 * p_s) / (0.95 * p_s + 0.05 * (1 - p_g))
    assert post_slip == pytest.approx(expected_slip, rel=1e-9)
    assert post_slip > 0.65

    # Learning transition formula
    p_next = apply_learning_transition(post_ok, p_t)
    assert p_next == pytest.approx(post_ok + (1 - post_ok) * p_t, rel=1e-9)
    assert 0.0 <= p_next <= 1.0


def test_g1_zero_denominator_and_bounds_and_invalid_params():
    # Zero denominator edge case: p_prior=0.0, p_g=0.0, correct=1 => denom=0, safe fallback
    assert bayesian_update(0.0, 1, p_guess=0.0, p_slip=0.1) == 0.0
    # p_prior=1.0, p_s=0.0, correct=0 => denom=0, safe fallback
    assert bayesian_update(1.0, 0, p_guess=0.2, p_slip=0.0) == 1.0

    with pytest.raises(InvalidBktParameterError):
        BktParams(p_l0=1.2)
    with pytest.raises(InvalidBktParameterError):
        BktParams(p_g=0.6, p_s=0.5)  # P(G) + P(S) >= 1.0 degenerate
    with pytest.raises(InvalidBktParameterError):
        apply_forget(0.8, delta_days=-1.0, p_forget=0.05)


# ==============================================================================
# G2. Forget
# ==============================================================================
def test_g2_forget_zero_one_and_multi_days():
    assert apply_forget(0.80, 0.0, 0.05) == 0.80
    assert apply_forget(0.80, 1.0, 0.05) == pytest.approx(0.80 * 0.95, rel=1e-9)
    assert apply_forget(0.80, 10.0, 0.05) == pytest.approx(0.80 * (0.95**10), rel=1e-9)
    # Result strictly bounded [0, 1]
    assert 0.0 <= apply_forget(1.0, 10000.0, 0.50) <= 1.0


def test_g2_forget_not_applied_on_first_obs_and_not_across_void_or_topics_or_students():
    params = BktParams(p_l0=0.40, p_t=0.15, p_g=0.20, p_s=0.10, p_f=0.10)

    # First observation must NOT apply Forget even if passed non-zero trace check
    t_first = step_bkt(params.p_l0, 1, delta_days=15.0, params=params, is_first_observation=True)
    assert t_first.p_after_forget == params.p_l0

    # Observation between Day 1 and Day 11 is VOID -> Forget must compute over 10 valid days, NOT split through VOID!
    r_day1 = _raw("r1", submitted_at="2026-12-01T00:00:00Z", awarded=1.0)
    r_void_day4 = _raw("r-void", submitted_at="2026-12-04T00:00:00Z", awarded=0.0, attempt_decision="VOID")
    r_day11 = _raw("r2", submitted_at="2026-12-11T00:00:00Z", awarded=1.0, attempt_number=2)

    _, evals_with_void = replay_from_raw_records([r_day1, r_void_day4, r_day11], params=params)
    _, evals_without_void = replay_from_raw_records([r_day1, r_day11], params=params)
    assert evals_with_void[("stu-1", "t-1")].mastery_score == evals_without_void[("stu-1", "t-1")].mastery_score
    assert evals_with_void[("stu-1", "t-1")].traces[1].delta_days == 10.0

    # Isolation across students & topics: stu-2 / t-2 events never decay stu-1 / t-1
    r_other_topic = _raw("r-t2", topic_id="t-2", submitted_at="2026-12-05T00:00:00Z")
    r_other_stu = _raw("r-s2", student_id="stu-2", submitted_at="2026-12-03T00:00:00Z")
    _, evals_mixed = replay_from_raw_records([r_day1, r_other_topic, r_other_stu, r_day11], params=params)
    assert evals_mixed[("stu-1", "t-1")].mastery_score == evals_without_void[("stu-1", "t-1")].mastery_score
    assert evals_mixed[("stu-2", "t-1")].total_attempts == 1
    assert evals_mixed[("stu-1", "t-2")].total_attempts == 1


# ==============================================================================
# G3. Mastery và Confidence
# ==============================================================================
def test_g3_confidence_distinct_from_mastery_and_thresholds():
    params = BktParams(p_l0=0.70, p_t=0.20, p_g=0.20, p_s=0.05, p_f=0.02)
    thresholds = BktThresholds(gap_threshold=0.50, strong_threshold=0.80, min_confidence=0.30)

    # 1. Missing data (0 obs)
    assert compute_bkt_confidence([]) == 0.0
    ev0 = replay_topic_bkt("stu-1", "t-1", [], params=params, thresholds=thresholds)
    assert ev0.confidence_level == 0.0
    assert ev0.classification == "INSUFFICIENT_DATA"

    # 2. High Mastery (> 0.80) with ONLY 1 observation -> Low Confidence (< 0.30) -> MUST NOT be STRONG!
    one_correct = [_obs("o1", correct=1, raw_score=1.0)]
    ev_one = replay_topic_bkt("stu-1", "t-1", one_correct, params=params, thresholds=thresholds)
    assert ev_one.mastery_score >= 0.80
    assert ev_one.confidence_level < 0.30
    assert ev_one.confidence_sufficient is False
    assert ev_one.bkt_state != "STRONG"  # Downgraded to SHAKY
    assert ev_one.classification == "INSUFFICIENT_DATA"

    # 3. Low Mastery (< 0.50) with MANY diverse consistent wrong observations -> High Confidence (>= 0.30) -> GAP!
    many_wrong = [
        _obs(f"w{i}", question_id=f"q-{i}", correct=0, raw_score=0.0, submitted_at=f"2026-12-0{i+1}T00:00:00Z")
        for i in range(6)
    ]
    ev_low = replay_topic_bkt("stu-1", "t-1", many_wrong, params=params, thresholds=thresholds)
    assert ev_low.mastery_score < 0.50
    assert ev_low.confidence_level >= 0.60
    assert ev_low.bkt_state == "GAP"
    assert ev_low.classification == "GAP"

    # 4. Inconsistent scores lower confidence vs consistent scores
    inconsistent = [
        _obs(f"m{i}", question_id=f"qm-{i}", correct=i % 2, raw_score=float(i % 2))
        for i in range(6)
    ]
    assert compute_bkt_confidence(many_wrong) > compute_bkt_confidence(inconsistent)

    # 5. Exact boundary tests for classify_knowledge_state
    assert classify_knowledge_state(0.499, 0.50, thresholds)[:2] == ("GAP", "GAP")
    assert classify_knowledge_state(0.50, 0.50, thresholds)[:2] == ("SHAKY", "SHAKY")
    assert classify_knowledge_state(0.799, 0.50, thresholds)[:2] == ("SHAKY", "SHAKY")
    assert classify_knowledge_state(0.80, 0.50, thresholds)[:2] == ("STRONG", "STRONG")
    assert classify_knowledge_state(0.95, 0.29, thresholds) == ("SHAKY", "INSUFFICIENT_DATA", False)


# ==============================================================================
# G4. Full Replay, Same Timestamp, Regrade, VOID, Concurrency
# ==============================================================================
def test_g4_full_replay_idempotent_regrade_void_delete_and_same_timestamp():
    params = BktParams(p_l0=0.25, p_t=0.15, p_g=0.25, p_s=0.10, p_f=0.03)
    records = [
        _raw("a1", question_id="q1", awarded=1.0, max_pts=1.0, submitted_at="2026-12-01T10:00:00Z", attempt_number=1),
        _raw("a2", question_id="q2", awarded=1.0, max_pts=1.0, submitted_at="2026-12-01T10:00:00Z", attempt_number=1),  # Same timestamp!
        _raw("a3", question_id="q3", awarded=0.0, max_pts=1.0, submitted_at="2026-12-03T10:00:00Z", attempt_number=2),
        _raw("a4", question_id="q4", awarded=1.0, max_pts=1.0, submitted_at="2026-12-05T10:00:00Z", attempt_number=3),
    ]

    # 1. Replay twice & shuffled order -> bit-for-bit identical output
    _, evals1 = replay_from_raw_records(records, params=params)
    _, evals2 = replay_from_raw_records(list(reversed(records)), params=params)
    ev1 = evals1[("stu-1", "t-1")]
    ev2 = evals2[("stu-1", "t-1")]
    assert ev1 == ev2
    # Same-timestamp a1 & a2 MUST have delta_days=0 and NO Forget between them
    assert ev1.traces[0].delta_days == 0.0
    assert ev1.traces[1].delta_days == 0.0
    assert ev1.traces[1].p_after_forget == ev1.traces[1].p_before_forget

    # 2. Regrade a3 from wrong (0.0) -> right (1.0): Full Replay increases mastery cleanly
    regraded = [
        r.model_copy(update={"awarded_points": 1.0}) if r.source_id == "a3" else r
        for r in records
    ]
    _, evals_regraded = replay_from_raw_records(regraded, params=params)
    assert evals_regraded[("stu-1", "t-1")].mastery_score > ev1.mastery_score
    assert evals_regraded[("stu-1", "t-1")].correct_count == 4

    # 3. Mark a4 as VOID -> Full Replay excludes it cleanly
    voided = [
        r.model_copy(update={"attempt_decision": "VOID"}) if r.source_id == "a4" else r
        for r in records
    ]
    _, evals_voided = replay_from_raw_records(voided, params=params)
    assert evals_voided[("stu-1", "t-1")].total_attempts == 3

    # 4. Delete a3 from sequence -> replay matches sequence without a3
    deleted = [r for r in records if r.source_id != "a3"]
    _, evals_deleted = replay_from_raw_records(deleted, params=params)
    assert evals_deleted[("stu-1", "t-1")].total_attempts == 3
    assert evals_deleted[("stu-1", "t-1")].traces[-1].delta_days == 4.0  # Dec 5 - Dec 1


def test_g4_concurrent_replays_produce_consistent_result():
    records = [
        _raw(f"c{i}", question_id=f"qc-{i}", awarded=1.0 if i % 2 == 0 else 0.0, submitted_at=f"2026-12-0{i+1}T08:00:00Z", attempt_number=i + 1)
        for i in range(6)
    ]

    def _run(_idx: int):
        _, evals = replay_from_raw_records(records)
        return evals[("stu-1", "t-1")]

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(_run, range(8)))

    first = results[0]
    for r in results[1:]:
        assert r == first


# ==============================================================================
# G5. Regression & DB Full Replay + FastAPI endpoint compatibility
# ==============================================================================
def test_g5_db_full_replay_idempotent_across_retries_and_api_health():
    engine = create_engine("sqlite+pysqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE classes (id TEXT PRIMARY KEY, subject_id TEXT)"))
        conn.execute(text("CREATE TABLE topics (id TEXT PRIMARY KEY, subject_id TEXT, is_active INTEGER)"))
        conn.execute(text("CREATE TABLE questions (id TEXT PRIMARY KEY, difficulty INTEGER)"))
        conn.execute(text("CREATE TABLE quizzes (id TEXT PRIMARY KEY, class_id TEXT)"))
        conn.execute(
            text(
                "CREATE TABLE quiz_attempts (id TEXT PRIMARY KEY, quiz_id TEXT, student_id TEXT, attempt_number INTEGER, status TEXT, decision TEXT, submitted_at TEXT)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE attempt_question_snapshots (id TEXT PRIMARY KEY, attempt_id TEXT, source_question_id TEXT, type TEXT, max_points REAL, topic_weights_snapshot TEXT, options_snapshot TEXT)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE attempt_answers (id TEXT PRIMARY KEY, attempt_id TEXT, snapshot_id TEXT, status TEXT, awarded_points REAL)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE assignments (id TEXT PRIMARY KEY, class_id TEXT NOT NULL, max_score REAL NOT NULL DEFAULT 100.0, is_active INTEGER NOT NULL DEFAULT 1)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE assignment_topics (assignment_id TEXT NOT NULL, topic_id TEXT NOT NULL, weight REAL NOT NULL DEFAULT 1.0, PRIMARY KEY (assignment_id, topic_id))"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE assignment_questions (id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL, source_question_id TEXT, topic_id TEXT, question_type TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE submissions (id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL, student_id TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, scan_status TEXT NOT NULL DEFAULT 'CLEAN', status TEXT NOT NULL DEFAULT 'SUBMITTED', score REAL, submitted_at TEXT, graded_at TEXT, updated_at TEXT)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE submission_answers (id TEXT PRIMARY KEY, submission_id TEXT NOT NULL, assignment_question_id TEXT NOT NULL, options_snapshot TEXT, max_points_snapshot REAL NOT NULL, grading_status TEXT NOT NULL DEFAULT 'PENDING', awarded_points REAL, graded_at TEXT)"
            )
        )

        conn.execute(text("INSERT INTO classes VALUES ('c1', 'sub1')"))
        conn.execute(text("INSERT INTO topics VALUES ('t1', 'sub1', 1), ('t2', 'sub1', 1)"))
        conn.execute(text("INSERT INTO questions VALUES ('q1', 1), ('q2', 2), ('q3', 2)"))
        conn.execute(text("INSERT INTO quizzes VALUES ('qz1', 'c1')"))
        conn.execute(
            text(
                """
                INSERT INTO quiz_attempts VALUES
                    ('att1', 'qz1', 'stu1', 1, 'SUBMITTED', 'VALID', '2026-12-01T10:00:00+00:00'),
                    ('att2', 'qz1', 'stu1', 2, 'SUBMITTED', 'VALID', '2026-12-03T10:00:00+00:00')
                """
            )
        )
        conn.execute(
            text(
                """
                INSERT INTO attempt_question_snapshots VALUES
                    ('s1', 'att1', 'q1', 'SINGLE', 1.0, :tw1, :opts),
                    ('s2', 'att2', 'q2', 'SINGLE', 1.0, :tw1, :opts),
                    ('s3', 'att2', 'q3', 'SINGLE', 1.0, :tw1, :opts)
                """
            ),
            {"tw1": '[{"topic_id":"t1","weight":1.0}]', "opts": '[{"id":"a"},{"id":"b"}]'},
        )
        conn.execute(
            text(
                """
                INSERT INTO attempt_answers VALUES
                    ('ans1', 'att1', 's1', 'GRADED', 1.0),
                    ('ans2', 'att2', 's2', 'GRADED', 1.0),
                    ('ans3', 'att2', 's3', 'GRADED', 1.0)
                """
            )
        )

    with Session(engine) as session:
        _, run1 = replay_student_class_from_db(session, "stu1", "c1")
        _, run2 = replay_student_class_from_db(session, "stu1", "c1")
        assert run1["t1"] == run2["t1"]
        assert run1["t1"].total_attempts == 3
        assert run1["t1"].trend != 0.0
        assert run1["t2"].classification == "INSUFFICIENT_DATA"

        # Simulate regrade directly on DB -> replay sees updated score immediately
        session.execute(text("UPDATE attempt_answers SET awarded_points = 0.0 WHERE id = 'ans3'"))
        session.commit()
        _, run_after_regrade = replay_student_class_from_db(session, "stu1", "c1")
        assert run_after_regrade["t1"].mastery_score < run1["t1"].mastery_score

    # FastAPI endpoint smoke test (health & auth guard)
    client = TestClient(app)
    assert client.get("/health").status_code == 200
    assert client.post("/internal/jobs/analyze", json={"job_id": "j1"}).status_code == 401
    assert (
        client.post(
            "/internal/jobs/analyze",
            headers={"X-Service-Token": "wrong"},
            json={"job_id": "j1"},
        ).status_code
        == 401
    )
    assert settings.bkt_p_l0 == 0.25


def test_g5_process_ai_job_status_idempotency_and_celery_dispatch(monkeypatch):
    from app import main as main_mod
    from app.pipeline import process_ai_job

    # Verify terminal job statuses return idempotently without mutating mastery
    engine = create_engine("sqlite+pysqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE ai_analysis_jobs (
                    id TEXT PRIMARY KEY, student_id TEXT, class_id TEXT,
                    attempt_id TEXT, submission_id TEXT, status TEXT
                )
                """
            )
        )
        conn.execute(text("INSERT INTO ai_analysis_jobs VALUES ('j-done', 's1', 'c1', NULL, NULL, 'DONE')"))
        conn.execute(text("INSERT INTO ai_analysis_jobs VALUES ('j-fb', 's1', 'c1', NULL, NULL, 'FALLBACK')"))
        conn.execute(text("INSERT INTO ai_analysis_jobs VALUES ('j-can', 's1', 'c1', NULL, NULL, 'CANCELLED')"))

    with Session(engine) as session:
        # Remove PostgreSQL-specific 'FOR UPDATE' only for SQLite verification
        orig_execute = session.execute

        def _sqlite_exec(stmt, params=None):
            sql_str = str(stmt).replace("FOR UPDATE", "")
            return orig_execute(text(sql_str), params or {})

        session.execute = _sqlite_exec  # type: ignore[method-assign]
        assert process_ai_job("missing-id", session)["status"] == "NOT_FOUND"
        assert process_ai_job("j-done", session)["status"] == "DONE"
        assert process_ai_job("j-fb", session)["status"] == "FALLBACK"
        assert process_ai_job("j-can", session)["status"] == "CANCELLED"

    dispatched: list[str] = []
    sample_job_id = "00000000-0000-0000-0000-000000000123"
    monkeypatch.setattr(main_mod, "_job_exists", lambda _jid: True)
    monkeypatch.setattr(main_mod.analyze_job_task, "delay", lambda jid: dispatched.append(jid))
    client = TestClient(app)
    ok_res = client.post(
        "/internal/jobs/analyze",
        headers={"X-Service-Token": settings.ai_internal_api_key},
        json={"job_id": sample_job_id},
    )
    assert ok_res.status_code == 202
    assert ok_res.json() == {"status": "accepted", "job_id": sample_job_id}
    assert dispatched == [sample_job_id]


def test_audit_confidence_diversity_thresholds_and_consecutive_strong_semantics():
    # 1. Repeated single question vs diverse questions (Confidence heuristic audit)
    repeated_same_q = [
        _obs(f"rep{i}", question_id="q-same", correct=1, raw_score=1.0, submitted_at=f"2026-12-0{i+1}T00:00:00Z")
        for i in range(6)
    ]
    diverse_q = [
        _obs(f"div{i}", question_id=f"q-{i}", correct=1, raw_score=1.0, submitted_at=f"2026-12-0{i+1}T00:00:00Z")
        for i in range(6)
    ]
    alternating_q = [
        _obs(f"alt{i}", question_id=f"qa-{i}", correct=i % 2, raw_score=float(i % 2), submitted_at=f"2026-12-0{i+1}T00:00:00Z")
        for i in range(6)
    ]
    c_rep = compute_bkt_confidence(repeated_same_q)
    c_div = compute_bkt_confidence(diverse_q)
    c_alt = compute_bkt_confidence(alternating_q)
    assert c_div > c_rep
    assert c_div > c_alt

    # 2. Exact boundary 0.30, 0.50, 0.80 + INSUFFICIENT_DATA protection against false GAP
    th = BktThresholds(gap_threshold=0.50, strong_threshold=0.80, min_confidence=0.30)
    assert classify_knowledge_state(0.35, 0.299, th) == ("GAP", "INSUFFICIENT_DATA", False)
    assert classify_knowledge_state(0.50, 0.30, th) == ("SHAKY", "SHAKY", True)
    assert classify_knowledge_state(0.80, 0.30, th) == ("STRONG", "STRONG", True)

    # 3. consecutive_strong_count unit = assessment batch (submitted_at, attempt_number), NOT raw observation count
    # 4 questions inside Attempt 1 at the same timestamp -> counts as ONLY 1 strong batch (not 4!)
    params = BktParams(p_l0=0.40, p_t=0.20, p_g=0.20, p_s=0.05, p_f=0.02)
    same_attempt_4_qs = [
        _raw(f"s1-{i}", question_id=f"qs-{i}", awarded=1.0, submitted_at="2026-12-01T10:00:00Z", attempt_number=1)
        for i in range(4)
    ]
    _, ev_att1 = replay_from_raw_records(same_attempt_4_qs, params=params)
    assert ev_att1[("stu-1", "t-1")].mastery_score >= 0.80
    assert ev_att1[("stu-1", "t-1")].confidence_level >= 0.30
    assert ev_att1[("stu-1", "t-1")].consecutive_strong_count == 1  # 1 attempt batch, NOT 4!

    # Adding Attempt 2 (2 days later) all correct -> consecutive_strong_count becomes 2
    attempt2 = [
        _raw(f"s2-{i}", question_id=f"qs2-{i}", awarded=1.0, submitted_at="2026-12-03T10:00:00Z", attempt_number=2)
        for i in range(2)
    ]
    _, ev_att2 = replay_from_raw_records(same_attempt_4_qs + attempt2, params=params)
    assert ev_att2[("stu-1", "t-1")].consecutive_strong_count == 2

    # Replay again & VOID Attempt 2 -> resets cleanly back to 1
    attempt2_void = [r.model_copy(update={"attempt_decision": "VOID"}) for r in attempt2]
    _, ev_att2_void = replay_from_raw_records(same_attempt_4_qs + attempt2_void, params=params)
    assert ev_att2_void[("stu-1", "t-1")].consecutive_strong_count == 1

    # Regrade Attempt 2 to all wrong -> resets consecutive_strong_count to 0
    attempt2_regrade = [r.model_copy(update={"awarded_points": 0.0}) for r in attempt2]
    _, ev_att2_wrong = replay_from_raw_records(same_attempt_4_qs + attempt2_regrade, params=params)
    assert ev_att2_wrong[("stu-1", "t-1")].consecutive_strong_count == 0


def test_audit_exact_boundaries_confidence_a_to_h_and_strong_to_shaky():
    th = BktThresholds(gap_threshold=0.50, strong_threshold=0.80, min_confidence=0.30)

    # All 6 exact boundary values from G4 Section 7.1
    assert classify_knowledge_state(0.499, 0.300, th) == ("GAP", "GAP", True)
    assert classify_knowledge_state(0.500, 0.300, th) == ("SHAKY", "SHAKY", True)
    assert classify_knowledge_state(0.799, 0.300, th) == ("SHAKY", "SHAKY", True)
    assert classify_knowledge_state(0.800, 0.300, th) == ("STRONG", "STRONG", True)
    assert classify_knowledge_state(0.800, 0.299, th) == ("SHAKY", "INSUFFICIENT_DATA", False)
    assert classify_knowledge_state(0.499, 0.299, th) == ("GAP", "INSUFFICIENT_DATA", False)

    # Confidence Cases A–H exact formula checks
    assert compute_bkt_confidence([]) == 0.0  # Case H
    assert compute_bkt_confidence([_obs("a1", correct=1, raw_score=1.0)]) == 0.104  # Case A & G
    diverse_ok = [_obs(f"b{i}", question_id=f"qb-{i}", correct=1, raw_score=1.0) for i in range(6)]
    diverse_wrong = [_obs(f"c{i}", question_id=f"qc-{i}", correct=0, raw_score=0.0) for i in range(6)]
    alternating = [_obs(f"d{i}", question_id=f"qd-{i}", correct=i % 2, raw_score=float(i % 2)) for i in range(6)]
    repeated = [_obs(f"e{i}", question_id="q-same", correct=1, raw_score=1.0) for i in range(6)]
    assert compute_bkt_confidence(diverse_ok) == 0.667  # Case B & F
    assert compute_bkt_confidence(diverse_wrong) == 0.667  # Case C (consistent wrong = high evidence confidence)
    assert compute_bkt_confidence(alternating) == 0.333  # Case D
    assert compute_bkt_confidence(repeated) == 0.444  # Case E

    # G5 Case 5: STRONG -> SHAKY transition resets consecutive_strong_count to 0
    params = BktParams(p_l0=0.40, p_t=0.20, p_g=0.20, p_s=0.05, p_f=0.02)
    att1 = [_raw(f"k1-{i}", question_id=f"qk-{i}", awarded=1.0, submitted_at="2026-12-01T10:00:00Z", attempt_number=1) for i in range(4)]
    # 1 wrong answer after gap drops mastery from >=0.80 into [0.50, 0.80) (SHAKY)
    att2_drop = [_raw("k2-0", question_id="qk-drop", awarded=0.0, submitted_at="2026-12-03T10:00:00Z", attempt_number=2)]
    _, ev_drop = replay_from_raw_records(att1 + att2_drop, params=params, thresholds=th)
    ev = ev_drop[("stu-1", "t-1")]
    assert ev.bkt_state == "SHAKY"
    assert 0.50 <= ev.mastery_score < 0.80
    assert ev.consecutive_strong_count == 0


def test_audit_confidence_cases_a_to_j_exact():
    """Verify all 10 Confidence cases (A-J) from G3 audit specification."""
    th = BktThresholds(gap_threshold=0.50, strong_threshold=0.80, min_confidence=0.30)
    params = BktParams(p_l0=0.25, p_t=0.15, p_g=0.25, p_s=0.10, p_f=0.03)

    # Case A: 0 observations -> Confidence = 0.0
    assert compute_bkt_confidence([]) == 0.0

    # Case B: 1 observation -> V=0.25, D=1/3, C_cons=0.5 => round(0.25 * (0.5/3 + 0.25), 3) = 0.104 < 0.30
    one_obs = [_obs("b1", question_id="qb1", correct=1, raw_score=1.0)]
    assert compute_bkt_confidence(one_obs) == 0.104

    # Case C: Many consecutive right answers (6 diverse q) -> 0.667, STRONG
    many_right = [
        _obs(f"c{i}", question_id=f"qc-{i}", correct=1, raw_score=1.0, submitted_at=f"2026-12-0{i+1}T08:00:00Z", attempt_number=i + 1)
        for i in range(6)
    ]
    ev_c = replay_topic_bkt("stu-1", "t-1", many_right, params=params, thresholds=th)
    assert ev_c.confidence_level == 0.667
    assert ev_c.mastery_score >= 0.80
    assert ev_c.classification == "STRONG"

    # Case D: Many consecutive wrong answers (6 diverse q) -> Confidence also 0.667, yet Mastery is GAP (NOT STRONG!)
    many_wrong = [
        _obs(f"d{i}", question_id=f"qd-{i}", correct=0, raw_score=0.0, submitted_at=f"2026-12-0{i+1}T08:00:00Z", attempt_number=i + 1)
        for i in range(6)
    ]
    ev_d = replay_topic_bkt("stu-1", "t-1", many_wrong, params=params, thresholds=th)
    assert ev_d.confidence_level == 0.667
    assert ev_d.mastery_score < 0.50
    assert ev_d.bkt_state == "GAP"
    assert ev_d.classification == "GAP"

    # Case E: Alternating right/wrong -> std=0.5, C_cons=0.0 => V=6/9=2/3, D=1 => 0.333
    alternating = [
        _obs(f"e{i}", question_id=f"qe-{i}", correct=i % 2, raw_score=float(i % 2))
        for i in range(6)
    ]
    assert compute_bkt_confidence(alternating) == 0.333

    # Case F vs Case G: Repeated same question_id vs diverse question_ids
    same_q = [_obs(f"f{i}", question_id="q-same", correct=1, raw_score=1.0) for i in range(6)]
    diverse_q = [_obs(f"g{i}", question_id=f"qg-{i}", correct=1, raw_score=1.0) for i in range(6)]
    c_f = compute_bkt_confidence(same_q)
    c_g = compute_bkt_confidence(diverse_q)
    assert c_f == 0.444
    assert c_g == 0.667
    assert c_g > c_f

    # Case H: High Mastery (>= 0.80) with few observations (confidence < 0.30) -> downgraded to SHAKY / INSUFFICIENT_DATA
    hi_mastery_params = BktParams(p_l0=0.75, p_t=0.20, p_g=0.20, p_s=0.05, p_f=0.03)
    ev_h = replay_topic_bkt("stu-1", "t-1", one_obs, params=hi_mastery_params, thresholds=th)
    assert ev_h.mastery_score >= 0.80
    assert ev_h.confidence_level == 0.104 < 0.30
    assert ev_h.confidence_sufficient is False
    assert ev_h.bkt_state == "SHAKY"
    assert ev_h.classification == "INSUFFICIENT_DATA"

    # Case I: Stable low raw_score (0.25 repeated across 6 diverse questions) -> high confidence (0.667), low Mastery (GAP)
    stable_low = [
        _obs(f"i{j}", question_id=f"qi-{j}", correct=0, raw_score=0.25, submitted_at=f"2026-12-0{j+1}T08:00:00Z", attempt_number=j + 1)
        for j in range(6)
    ]
    ev_i = replay_topic_bkt("stu-1", "t-1", stable_low, params=params, thresholds=th)
    assert ev_i.confidence_level == 0.667
    assert ev_i.mastery_score < 0.50
    assert ev_i.classification == "GAP"

    # Case J: Large swings in raw_score ([0.0, 1.0, 0.0, 1.0] across 4 diverse q) -> C_cons=0.0 => 4/7 * 0.5 = 0.286 < 0.30
    high_variance = [
        _obs(f"j{k}", question_id=f"qj-{k}", correct=k % 2, raw_score=float(k % 2))
        for k in range(4)
    ]
    c_j = compute_bkt_confidence(high_variance)
    assert c_j == 0.286
    assert c_j < 0.30
