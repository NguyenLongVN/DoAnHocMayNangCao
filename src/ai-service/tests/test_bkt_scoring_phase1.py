import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.scoring import (
    InvalidScoreError,
    InvalidThresholdError,
    InvalidTimestampError,
    MissingPrimaryTopicError,
    RawAnswerRecord,
    compute_raw_score,
    load_and_normalize_exam_observations,
    normalize_observations,
    parse_utc_timestamp,
    resolve_primary_topic,
    score_to_correct,
    validate_raw_score,
)


def _make_record(**overrides) -> RawAnswerRecord:
    base = {
        "source_id": "ans-1",
        "student_id": "stu-1",
        "question_id": "q-1",
        "attempt_status": "SUBMITTED",
        "attempt_decision": "VALID",
        "answer_status": "GRADED",
        "question_type": "SINGLE",
        "awarded_points": 2.0,
        "max_points": 2.0,
        "topic_weights_snapshot": [{"topic_id": "t-1", "weight": 1.0}],
        "options_snapshot": [
            {"id": "o1", "label": "A", "content": "1"},
            {"id": "o2", "label": "B", "content": "2"},
            {"id": "o3", "label": "C", "content": "3"},
            {"id": "o4", "label": "D", "content": "4"},
        ],
        "difficulty": 2,
        "submitted_at": "2026-12-08T08:00:00+00:00",
        "attempt_number": 1,
    }
    base.update(overrides)
    return RawAnswerRecord(**base)


# 1. SINGLE đúng
def test_01_single_correct():
    res = normalize_observations([_make_record(awarded_points=2.0, max_points=2.0)])
    assert len(res.observations) == 1
    obs = res.observations[0]
    assert obs.question_type == "SINGLE"
    assert obs.raw_score == 1.0
    assert obs.correct == 1
    assert obs.num_options == 4
    assert obs.status == "GRADED"


# 2. SINGLE sai
def test_02_single_incorrect():
    res = normalize_observations([_make_record(awarded_points=0.0, max_points=2.0)])
    assert len(res.observations) == 1
    obs = res.observations[0]
    assert obs.raw_score == 0.0
    assert obs.correct == 0


# 3. MULTI có điểm từng phần (không làm mất điểm từng phần)
def test_03_multi_partial_credit_preserved():
    rec = _make_record(
        source_id="ans-multi",
        question_type="MULTI",
        awarded_points=1.5,
        max_points=2.0,
    )
    res_50 = normalize_observations([rec], threshold=0.50)
    res_80 = normalize_observations([rec], threshold=0.80)

    assert res_50.observations[0].raw_score == 0.75
    assert res_50.observations[0].correct == 1
    assert res_80.observations[0].raw_score == 0.75
    assert res_80.observations[0].correct == 0


# 4. SHORT đã chấm
def test_04_short_graded_partial_and_null_options():
    rec = _make_record(
        source_id="ans-short-ok",
        question_type="SHORT",
        awarded_points=1.2,
        max_points=2.0,
        options_snapshot="[]",
    )
    res = normalize_observations([rec], threshold=0.50)
    assert len(res.observations) == 1
    obs = res.observations[0]
    assert obs.question_type == "SHORT"
    assert obs.raw_score == 0.6
    assert obs.correct == 1
    assert obs.num_options is None


# 5. SHORT chưa chấm
def test_05_short_ungraded_pending_excluded():
    rec = _make_record(
        source_id="ans-short-pending",
        question_type="SHORT",
        answer_status="PENDING",
        awarded_points=None,
        max_points=2.0,
    )
    res = normalize_observations([rec])
    assert len(res.observations) == 0
    assert res.skipped_status_counts["SKIPPED_ANSWER_PENDING"] == 1


# 6. Một câu hỏi có một topic
def test_06_single_topic_selected():
    rec = _make_record(topic_weights_snapshot='[{"topic_id": "topic-alpha", "weight": 1.0}]')
    res = normalize_observations([rec])
    assert len(res.observations) == 1
    assert res.observations[0].primary_topic_id == "topic-alpha"


# 7. Một câu hỏi có nhiều topic và trọng số -> chỉ tạo 1 observation với topic trọng số lớn nhất
def test_07_multi_topic_picks_highest_weight_without_duplicating():
    rec = _make_record(
        topic_weights_snapshot=[
            {"topic_id": "t-low", "weight": 0.25},
            {"topic_id": "t-main", "weight": 0.60},
            {"topic_id": "t-mid", "weight": 0.15},
        ]
    )
    res = normalize_observations([rec])
    assert len(res.observations) == 1
    assert res.observations[0].primary_topic_id == "t-main"


# 8. Không tìm thấy topic hợp lệ -> không gán ngẫu nhiên, ghi nhận lỗi dữ liệu
def test_08_missing_or_invalid_topic_rejected_with_issue():
    with pytest.raises(MissingPrimaryTopicError):
        resolve_primary_topic([])

    rec_empty = _make_record(source_id="ans-no-topic", topic_weights_snapshot=[])
    rec_inactive = _make_record(
        source_id="ans-inactive-topic",
        topic_weights_snapshot=[{"topic_id": "t-archived", "weight": 1.0}],
    )
    res = normalize_observations([rec_empty, rec_inactive], valid_topic_ids={"t-1", "t-2"})
    assert len(res.observations) == 0
    assert len(res.issues) == 2
    assert all(issue.code == "MISSING_PRIMARY_TOPIC" for issue in res.issues)


# 9. Bài làm VOID
def test_09_void_attempt_excluded():
    rec = _make_record(source_id="ans-void", attempt_decision="VOID")
    res = normalize_observations([rec])
    assert len(res.observations) == 0
    assert res.skipped_status_counts["SKIPPED_VOID"] == 1


# 10. Bài làm NEEDS_MANUAL (và IN_PROGRESS)
def test_10_needs_manual_and_in_progress_excluded():
    rec_manual = _make_record(
        source_id="ans-manual",
        question_type="SHORT",
        answer_status="NEEDS_MANUAL",
        awarded_points=None,
    )
    rec_in_prog = _make_record(
        source_id="ans-prog",
        attempt_status="IN_PROGRESS",
    )
    res = normalize_observations([rec_manual, rec_in_prog])
    assert len(res.observations) == 0
    assert res.skipped_status_counts["SKIPPED_NEEDS_MANUAL"] == 1
    assert res.skipped_status_counts["SKIPPED_ATTEMPT_IN_PROGRESS"] == 1


# 11. Dữ liệu gửi lại không tạo bản ghi trùng
def test_11_idempotent_deduplication_on_resend_and_retry():
    rec1 = _make_record(source_id="ans-dup-1")
    rec1_resend = _make_record(source_id="ans-dup-1")
    rec_via_event_alias = RawAnswerRecord(
        event_id="ans-dup-1",
        student_id="stu-1",
        question_id="q-1",
        question_type="SINGLE",
        awarded_points=1.0,
        max_points=1.0,
        topic_weights_snapshot=[{"topic_id": "t-1", "weight": 1.0}],
        submitted_at="2026-12-08T08:00:00Z",
    )

    first_run = normalize_observations([rec1, rec1_resend, rec_via_event_alias])
    assert len(first_run.observations) == 1
    assert first_run.skipped_duplicate_count == 2

    # Simulated job retry passing previously normalized source_ids
    retry_run = normalize_observations(
        [rec1],
        existing_source_ids={o.source_id for o in first_run.observations},
    )
    assert len(retry_run.observations) == 0
    assert retry_run.skipped_duplicate_count == 1


# 12. Tính delta_days cùng chủ đề (kèm chuẩn hóa UTC từ +07:00)
def test_12_delta_days_same_topic_sorted_and_utc_normalized():
    # Intentionally unsorted input, mixed +07:00 and Z
    r_later = _make_record(
        source_id="ans-t1-2",
        submitted_at="2026-12-05T15:00:00+07:00",  # 08:00:00 UTC (+3.5 days after r_first)
    )
    r_first = _make_record(
        source_id="ans-t1-1",
        submitted_at="2026-12-01T20:00:00Z",
    )
    r_third = _make_record(
        source_id="ans-t1-3",
        submitted_at="2026-12-07T08:00:00Z",  # +2.0 days after r_later
    )

    res = normalize_observations([r_later, r_third, r_first])
    assert [o.source_id for o in res.observations] == ["ans-t1-1", "ans-t1-2", "ans-t1-3"]
    assert res.observations[0].submitted_at == datetime(2026, 12, 1, 20, 0, tzinfo=timezone.utc)
    assert res.observations[0].delta_days == 0.0
    assert res.observations[1].delta_days == 3.5
    assert res.observations[2].delta_days == 2.0


# 13. Tính delta_days giữa hai chủ đề độc lập
def test_13_delta_days_independent_across_topics():
    t1_day1 = _make_record(
        source_id="a1",
        topic_weights_snapshot=[{"topic_id": "t-1", "weight": 1.0}],
        submitted_at="2026-12-01T00:00:00Z",
    )
    t2_day4 = _make_record(
        source_id="a2",
        topic_weights_snapshot=[{"topic_id": "t-2", "weight": 1.0}],
        submitted_at="2026-12-04T00:00:00Z",
    )
    t1_day6 = _make_record(
        source_id="a3",
        topic_weights_snapshot=[{"topic_id": "t-1", "weight": 1.0}],
        submitted_at="2026-12-06T00:00:00Z",
    )

    res = normalize_observations([t1_day1, t2_day4, t1_day6])
    by_id = {o.source_id: o for o in res.observations}
    assert by_id["a1"].delta_days == 0.0
    assert by_id["a2"].delta_days == 0.0  # First observation of t-2 must be 0, NOT 3.0!
    assert by_id["a3"].delta_days == 5.0  # Distance from t-1 (Dec 1 -> Dec 6), ignoring t-2


# 14. raw_score ngoài khoảng [0, 1]
def test_14_raw_score_out_of_bounds_rejected():
    with pytest.raises(InvalidScoreError):
        validate_raw_score(-0.01)
    with pytest.raises(InvalidScoreError):
        validate_raw_score(1.01)
    with pytest.raises(InvalidScoreError):
        compute_raw_score(awarded_points=3.0, max_points=2.0)
    with pytest.raises(InvalidScoreError):
        compute_raw_score(awarded_points=1.0, max_points=0.0)

    bad_rec = _make_record(source_id="ans-bad-score", awarded_points=2.5, max_points=2.0)
    res = normalize_observations([bad_rec])
    assert len(res.observations) == 0
    assert len(res.issues) == 1
    assert res.issues[0].code == "INVALID_RAW_SCORE"


# 15. submitted_at không hợp lệ
def test_15_invalid_submitted_at_rejected():
    with pytest.raises(InvalidTimestampError):
        parse_utc_timestamp(None)
    with pytest.raises(InvalidTimestampError):
        parse_utc_timestamp("   ")
    with pytest.raises(InvalidTimestampError):
        parse_utc_timestamp("not-a-date")

    res = normalize_observations(
        [
            _make_record(source_id="ans-null-ts", submitted_at=None),
            _make_record(source_id="ans-bad-ts", submitted_at="31/12/2026-broken"),
        ]
    )
    assert len(res.observations) == 0
    assert len(res.issues) == 2
    assert all(i.code == "INVALID_SUBMITTED_AT" for i in res.issues)


# 16. Các threshold 0.50, 0.70, 0.80
def test_16_supported_thresholds_50_70_80():
    assert score_to_correct(0.50, threshold=0.50) == 1
    assert score_to_correct(0.49, threshold=0.50) == 0

    assert score_to_correct(0.70, threshold=0.70) == 1
    assert score_to_correct(0.69, threshold=0.70) == 0

    assert score_to_correct(0.80, threshold=0.80) == 1
    assert score_to_correct(0.79, threshold=0.80) == 0

    with pytest.raises(InvalidThresholdError):
        score_to_correct(0.75, threshold=0.65)


# 17. Integration check reading real DB table structure via SQLAlchemy Session
def test_17_end_to_end_sql_loader_with_backend_schema():
    engine = create_engine("sqlite+pysqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE classes (id TEXT PRIMARY KEY, subject_id TEXT)"))
        conn.execute(text("CREATE TABLE topics (id TEXT PRIMARY KEY, subject_id TEXT, is_active INTEGER)"))
        conn.execute(text("CREATE TABLE questions (id TEXT PRIMARY KEY, difficulty INTEGER)"))
        conn.execute(text("CREATE TABLE quizzes (id TEXT PRIMARY KEY, class_id TEXT)"))
        conn.execute(
            text(
                """
                CREATE TABLE quiz_attempts (
                    id TEXT PRIMARY KEY, quiz_id TEXT, student_id TEXT,
                    attempt_number INTEGER, status TEXT, decision TEXT, submitted_at TEXT
                )
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE TABLE attempt_question_snapshots (
                    id TEXT PRIMARY KEY, attempt_id TEXT, source_question_id TEXT,
                    type TEXT, max_points REAL, topic_weights_snapshot TEXT, options_snapshot TEXT
                )
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE TABLE attempt_answers (
                    id TEXT PRIMARY KEY, attempt_id TEXT, snapshot_id TEXT,
                    status TEXT, awarded_points REAL
                )
                """
            )
        )

        conn.execute(text("INSERT INTO classes VALUES ('c1', 'sub1')"))
        conn.execute(text("INSERT INTO topics VALUES ('t1', 'sub1', 1), ('t2', 'sub1', 1)"))
        conn.execute(text("INSERT INTO questions VALUES ('q1', 2), ('q2', 3)"))
        conn.execute(text("INSERT INTO quizzes VALUES ('qz1', 'c1')"))
        conn.execute(
            text(
                """
                INSERT INTO quiz_attempts VALUES
                    ('att-ok', 'qz1', 'stu1', 1, 'SUBMITTED', 'VALID', '2026-12-01T10:00:00+00:00'),
                    ('att-void', 'qz1', 'stu1', 2, 'SUBMITTED', 'VOID', '2026-12-02T10:00:00+00:00')
                """
            )
        )
        conn.execute(
            text(
                """
                INSERT INTO attempt_question_snapshots VALUES
                    ('snap1', 'att-ok', 'q1', 'MULTI', 2.0, :tw1, :opts1),
                    ('snap2', 'att-ok', 'q2', 'SHORT', 4.0, :tw2, '[]'),
                    ('snap3', 'att-void', 'q1', 'SINGLE', 1.0, :tw3, :opts3)
                """
            ),
            {
                "tw1": '[{"topic_id":"t1","weight":0.7},{"topic_id":"t2","weight":0.3}]',
                "opts1": '[{"id":"o1"},{"id":"o2"},{"id":"o3"}]',
                "tw2": '[{"topic_id":"t2","weight":1.0}]',
                "tw3": '[{"topic_id":"t1","weight":1.0}]',
                "opts3": '[{"id":"o1"},{"id":"o2"}]',
            },
        )
        conn.execute(
            text(
                """
                INSERT INTO attempt_answers VALUES
                    ('ans-ok-multi', 'att-ok', 'snap1', 'GRADED', 1.5),
                    ('ans-needs-manual', 'att-ok', 'snap2', 'NEEDS_MANUAL', NULL),
                    ('ans-void-row', 'att-void', 'snap3', 'GRADED', 1.0)
                """
            )
        )

    with Session(engine) as session:
        result = load_and_normalize_exam_observations(session, "stu1", "c1", threshold=0.70)

    assert len(result.observations) == 1
    obs = result.observations[0]
    assert obs.source_id == "ans-ok-multi"
    assert obs.primary_topic_id == "t1"
    assert obs.raw_score == 0.75
    assert obs.correct == 1
    assert obs.num_options == 3
    assert obs.difficulty == 2
    assert obs.delta_days == 0.0
    assert result.skipped_status_counts["SKIPPED_NEEDS_MANUAL"] == 1
    assert result.skipped_status_counts["SKIPPED_VOID"] == 1
