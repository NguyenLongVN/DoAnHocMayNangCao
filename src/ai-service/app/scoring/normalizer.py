from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from typing import Iterable

from sqlalchemy import inspect as sa_inspect, text
from sqlalchemy.orm import Session

from app.scoring.schemas import BktObservation, DataQualityIssue, NormalizationResult, RawAnswerRecord
from app.scoring.score_converter import InvalidScoreError, compute_raw_score, resolve_threshold, score_to_correct
from app.scoring.topic_resolver import MissingPrimaryTopicError, resolve_primary_topic
from app.scoring.validators import (
    InvalidTimestampError,
    is_eligible_backend_record,
    parse_utc_timestamp,
    resolve_num_options,
    validate_raw_score,
)


def normalize_observations(
    records: Iterable[RawAnswerRecord | dict],
    *,
    valid_topic_ids: Iterable[str] | None = None,
    threshold: float | None = None,
    existing_source_ids: Iterable[str] | None = None,
) -> NormalizationResult:
    """
    Phase 1 normalization pipeline:
    1. Filter by actual Backend status (only SUBMITTED + VALID + GRADED).
    2. Deduplicate stably by source_id (prevents duplicate observations on job retry / re-delivery).
    3. Validate raw_score in [0, 1] preserving partial credit, compute binary correct at configured threshold.
    4. Resolve single primary_topic_id (highest weight); record structured DataQualityIssue if invalid/missing.
    5. Normalize submitted_at to UTC and compute delta_days per (student_id, primary_topic_id) sorted chronologically.
    """
    resolved_threshold = resolve_threshold(threshold)
    valid_topics_set = {str(t).strip() for t in valid_topic_ids} if valid_topic_ids is not None else None
    seen_source_ids: set[str] = {str(sid).strip() for sid in existing_source_ids} if existing_source_ids else set()

    issues: list[DataQualityIssue] = []
    skipped_status_counts: dict[str, int] = defaultdict(int)
    skipped_duplicate_count = 0

    staged: list[dict] = []

    for raw in records:
        if isinstance(raw, RawAnswerRecord):
            rec = raw
        else:
            src_hint = str(raw.get("source_id") or raw.get("event_id") or "unknown")
            try:
                rec = RawAnswerRecord.model_validate(raw)
            except Exception as exc:
                issues.append(
                    DataQualityIssue(
                        source_id=src_hint,
                        code="INVALID_RECORD_SCHEMA",
                        message=str(exc),
                    )
                )
                continue

        source_id = rec.source_id.strip()
        if not source_id:
            issues.append(
                DataQualityIssue(
                    source_id="",
                    code="INVALID_SOURCE_ID",
                    message="source_id must be non-empty.",
                )
            )
            continue

        # Idempotent deduplication by stable source_id
        if source_id in seen_source_ids:
            skipped_duplicate_count += 1
            continue

        eligible, skip_reason = is_eligible_backend_record(rec)
        if not eligible:
            skipped_status_counts[skip_reason or "SKIPPED_STATUS"] += 1
            continue

        try:
            submitted_utc = parse_utc_timestamp(rec.submitted_at)
        except InvalidTimestampError as exc:
            issues.append(
                DataQualityIssue(
                    source_id=source_id,
                    code="INVALID_SUBMITTED_AT",
                    message=str(exc),
                )
            )
            continue

        try:
            raw_score = compute_raw_score(
                awarded_points=rec.awarded_points,
                max_points=rec.max_points,
                raw_score=rec.raw_score,
            )
            raw_score = validate_raw_score(raw_score)
            correct = score_to_correct(raw_score, threshold=resolved_threshold)
        except InvalidScoreError as exc:
            issues.append(
                DataQualityIssue(
                    source_id=source_id,
                    code="INVALID_RAW_SCORE",
                    message=str(exc),
                )
            )
            continue

        try:
            primary_topic_id = resolve_primary_topic(
                rec.topic_weights_snapshot,
                valid_topic_ids=valid_topics_set,
            )
        except MissingPrimaryTopicError as exc:
            issues.append(
                DataQualityIssue(
                    source_id=source_id,
                    code="MISSING_PRIMARY_TOPIC",
                    message=str(exc),
                )
            )
            continue

        num_options = resolve_num_options(
            rec.question_type,
            options_snapshot=rec.options_snapshot,
            explicit_num_options=rec.num_options,
        )

        difficulty = int(rec.difficulty) if rec.difficulty is not None else None
        seen_source_ids.add(source_id)

        staged.append(
            {
                "source_id": source_id,
                "student_id": rec.student_id.strip(),
                "question_id": rec.question_id.strip(),
                "primary_topic_id": primary_topic_id,
                "raw_score": raw_score,
                "correct": correct,
                "question_type": rec.question_type,
                "num_options": num_options,
                "difficulty": difficulty,
                "submitted_at": submitted_utc,
                "attempt_number": rec.attempt_number,
                "status": rec.answer_status.strip().upper(),
            }
        )

    # Sort & compute delta_days strictly within each (student_id, primary_topic_id) history
    grouped: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for item in staged:
        grouped[(item["student_id"], item["primary_topic_id"])].append(item)

    observations: list[BktObservation] = []
    for _key, items in grouped.items():
        items.sort(key=lambda x: (x["submitted_at"], x["attempt_number"], x["source_id"]))
        prev_time: datetime | None = None
        for item in items:
            cur_time: datetime = item["submitted_at"]
            if prev_time is None:
                delta_days = 0.0
            else:
                delta_days = round(max(0.0, (cur_time - prev_time).total_seconds() / 86400.0), 6)
            prev_time = cur_time

            observations.append(
                BktObservation(
                    source_id=item["source_id"],
                    student_id=item["student_id"],
                    question_id=item["question_id"],
                    primary_topic_id=item["primary_topic_id"],
                    raw_score=item["raw_score"],
                    correct=item["correct"],
                    question_type=item["question_type"],
                    num_options=item["num_options"],
                    difficulty=item["difficulty"],
                    submitted_at=cur_time,
                    attempt_number=item["attempt_number"],
                    status=item["status"],
                    delta_days=delta_days,
                )
            )

    observations.sort(
        key=lambda o: (o.submitted_at, o.student_id, o.primary_topic_id, o.attempt_number, o.source_id)
    )

    return NormalizationResult(
        observations=observations,
        issues=issues,
        skipped_status_counts=dict(skipped_status_counts),
        skipped_duplicate_count=skipped_duplicate_count,
    )


def _load_active_topic_ids(db: Session, class_id: str) -> set[str] | None:
    cls_row = db.execute(
        text("SELECT subject_id FROM classes WHERE id = :class_id"),
        {"class_id": class_id},
    ).mappings().first()

    if not cls_row:
        return None

    topic_rows = db.execute(
        text("SELECT id FROM topics WHERE subject_id = :subject_id AND is_active = true"),
        {"subject_id": str(cls_row["subject_id"])},
    ).mappings().all()
    return {str(r["id"]) for r in topic_rows}


def _normalize_assignment_question_type(raw_type: str | None) -> str:
    q_type = (raw_type or "").strip().upper()
    if q_type in ("SINGLE", "TRUE_FALSE"):
        return "SINGLE"
    if q_type == "MULTI":
        return "MULTI"
    return "SHORT"


def _load_exam_raw_records(
    db: Session,
    student_id: str,
    class_id: str,
) -> list[RawAnswerRecord]:
    rows = db.execute(
        text(
            """
            SELECT
                aa.id AS answer_id,
                qa.student_id,
                aqs.source_question_id AS question_id,
                qa.status AS attempt_status,
                qa.decision AS attempt_decision,
                aa.status AS answer_status,
                aqs.type AS question_type,
                aa.awarded_points,
                aqs.max_points,
                aqs.topic_weights_snapshot,
                aqs.options_snapshot,
                q2.difficulty,
                qa.submitted_at,
                qa.attempt_number
            FROM attempt_answers aa
            JOIN attempt_question_snapshots aqs ON aqs.id = aa.snapshot_id
            JOIN quiz_attempts qa ON qa.id = aa.attempt_id
            JOIN quizzes q ON q.id = qa.quiz_id
            LEFT JOIN questions q2 ON q2.id = aqs.source_question_id
            WHERE qa.student_id = :student_id
              AND q.class_id = :class_id
            """
        ),
        {"student_id": student_id, "class_id": class_id},
    ).mappings().all()

    return [
        RawAnswerRecord(
            source_id=str(r["answer_id"]),
            student_id=str(r["student_id"]),
            question_id=str(r["question_id"]),
            attempt_status=str(r["attempt_status"]),
            attempt_decision=str(r["attempt_decision"]),
            answer_status=str(r["answer_status"]),
            question_type=str(r["question_type"]),
            awarded_points=float(r["awarded_points"]) if r["awarded_points"] is not None else None,
            max_points=float(r["max_points"]) if r["max_points"] is not None else None,
            topic_weights_snapshot=r["topic_weights_snapshot"],
            options_snapshot=r["options_snapshot"],
            difficulty=int(r["difficulty"]) if r["difficulty"] is not None else None,
            submitted_at=r["submitted_at"],
            attempt_number=int(r["attempt_number"]),
        )
        for r in rows
    ]


def _load_assignment_raw_records(
    db: Session,
    student_id: str,
    class_id: str,
) -> list[RawAnswerRecord]:
    """
    Read graded assignment evidence for (student_id, class_id):
    1. Question-based assignments: latest valid submission per assignment joined with
       graded submission_answers + assignment_questions (topic_id or assignment_topics fallback).
    2. Simple file/text assignments (no submission_answers): latest graded submission per
       assignment mapped to its primary topic via assignment_topics.
    """
    bind = db.get_bind()
    inspector = sa_inspect(bind)
    if not (inspector.has_table("assignments") and inspector.has_table("submissions")):
        return []

    has_assignment_topics = inspector.has_table("assignment_topics")
    has_question_tables = inspector.has_table("submission_answers") and inspector.has_table("assignment_questions")

    assignment_topics_map: dict[str, list[dict[str, object]]] = defaultdict(list)
    if has_assignment_topics:
        topic_rows = db.execute(
            text(
                """
                SELECT at.assignment_id, at.topic_id, at.weight
                FROM assignment_topics at
                JOIN assignments a ON a.id = at.assignment_id
                WHERE a.class_id = :class_id
                  AND a.is_active = true
                """
            ),
            {"class_id": class_id},
        ).mappings().all()

        for row in topic_rows:
            assignment_topics_map[str(row["assignment_id"])].append(
                {"topic_id": str(row["topic_id"]), "weight": float(row["weight"])}
            )

    records: list[RawAnswerRecord] = []

    # Path A: Structured question-based assignment answers (latest non-DRAFT, non-REJECTED version per assignment)
    if has_question_tables:
        answer_rows = db.execute(
            text(
                """
                WITH ranked_submissions AS (
                    SELECT
                        s.id,
                        s.assignment_id,
                        s.student_id,
                        s.version,
                        s.submitted_at,
                        s.graded_at,
                        s.updated_at,
                        ROW_NUMBER() OVER (PARTITION BY s.assignment_id ORDER BY s.version DESC) AS rn
                    FROM submissions s
                    JOIN assignments a ON a.id = s.assignment_id
                    WHERE a.class_id = :class_id
                      AND a.is_active = true
                      AND s.student_id = :student_id
                      AND s.status <> 'DRAFT'
                      AND COALESCE(s.scan_status, 'CLEAN') <> 'REJECTED'
                ),
                latest_submissions AS (
                    SELECT * FROM ranked_submissions WHERE rn = 1
                )
                SELECT
                    sa.id AS submission_answer_id,
                    ls.assignment_id,
                    ls.student_id,
                    ls.version,
                    aq.id AS assignment_question_id,
                    aq.source_question_id,
                    aq.topic_id AS question_topic_id,
                    aq.question_type,
                    sa.options_snapshot,
                    sa.awarded_points,
                    sa.max_points_snapshot AS max_points,
                    q2.difficulty,
                    COALESCE(ls.submitted_at, sa.graded_at, ls.graded_at, ls.updated_at) AS effective_submitted_at
                FROM latest_submissions ls
                JOIN submission_answers sa ON sa.submission_id = ls.id
                JOIN assignment_questions aq ON aq.id = sa.assignment_question_id AND aq.is_active = true
                LEFT JOIN questions q2 ON q2.id = aq.source_question_id
                WHERE sa.grading_status IN ('AUTO_GRADED', 'GRADED')
                  AND sa.awarded_points IS NOT NULL
                  AND sa.max_points_snapshot > 0
                """
            ),
            {"student_id": student_id, "class_id": class_id},
        ).mappings().all()

        for r in answer_rows:
            asg_id = str(r["assignment_id"])
            if r["question_topic_id"] is not None:
                tw: list[dict[str, object]] = [{"topic_id": str(r["question_topic_id"]), "weight": 1.0}]
            else:
                tw = assignment_topics_map.get(asg_id, [])
            if not tw:
                continue

            records.append(
                RawAnswerRecord(
                    source_id=f"subans:{r['submission_answer_id']}",
                    student_id=str(r["student_id"]),
                    question_id=str(r["source_question_id"] or r["assignment_question_id"]),
                    attempt_status="SUBMITTED",
                    attempt_decision="VALID",
                    answer_status="GRADED",
                    question_type=_normalize_assignment_question_type(r["question_type"]),
                    awarded_points=float(r["awarded_points"]),
                    max_points=float(r["max_points"]),
                    topic_weights_snapshot=tw,
                    options_snapshot=r["options_snapshot"],
                    difficulty=int(r["difficulty"]) if r["difficulty"] is not None else None,
                    submitted_at=r["effective_submitted_at"],
                    attempt_number=max(1, int(r["version"] or 1)),
                )
            )

    # Path B: Simple file/text submissions (no submission_answers) with assignment_topics
    if has_assignment_topics:
        no_answers_clause = (
            "AND NOT EXISTS (SELECT 1 FROM submission_answers sa WHERE sa.submission_id = ls.id)"
            if has_question_tables
            else ""
        )
        simple_rows = db.execute(
            text(
                f"""
                WITH ranked_submissions AS (
                    SELECT
                        s.id,
                        s.assignment_id,
                        s.student_id,
                        s.version,
                        s.status,
                        s.score,
                        s.submitted_at,
                        s.graded_at,
                        s.updated_at,
                        a.max_score,
                        ROW_NUMBER() OVER (PARTITION BY s.assignment_id ORDER BY s.version DESC) AS rn
                    FROM submissions s
                    JOIN assignments a ON a.id = s.assignment_id
                    WHERE a.class_id = :class_id
                      AND a.is_active = true
                      AND s.student_id = :student_id
                      AND s.status <> 'DRAFT'
                      AND COALESCE(s.scan_status, 'CLEAN') <> 'REJECTED'
                ),
                latest_submissions AS (
                    SELECT * FROM ranked_submissions WHERE rn = 1
                )
                SELECT
                    ls.id AS submission_id,
                    ls.assignment_id,
                    ls.student_id,
                    ls.version,
                    ls.score,
                    ls.max_score,
                    COALESCE(ls.submitted_at, ls.graded_at, ls.updated_at) AS effective_submitted_at
                FROM latest_submissions ls
                WHERE ls.status = 'GRADED'
                  AND ls.score IS NOT NULL
                  AND ls.max_score > 0
                  {no_answers_clause}
                """
            ),
            {"student_id": student_id, "class_id": class_id},
        ).mappings().all()

        for r in simple_rows:
            asg_id = str(r["assignment_id"])
            tw = assignment_topics_map.get(asg_id, [])
            if not tw:
                continue

            records.append(
                RawAnswerRecord(
                    source_id=f"sub:{r['submission_id']}",
                    student_id=str(r["student_id"]),
                    question_id=f"asg:{asg_id}",
                    attempt_status="SUBMITTED",
                    attempt_decision="VALID",
                    answer_status="GRADED",
                    question_type="SHORT",
                    awarded_points=float(r["score"]),
                    max_points=float(r["max_score"]),
                    topic_weights_snapshot=tw,
                    options_snapshot=None,
                    difficulty=None,
                    submitted_at=r["effective_submitted_at"],
                    attempt_number=max(1, int(r["version"] or 1)),
                )
            )

    return records


def load_and_normalize_exam_observations(
    db: Session,
    student_id: str,
    class_id: str,
    *,
    threshold: float | None = None,
    existing_source_ids: Iterable[str] | None = None,
) -> NormalizationResult:
    """
    Read actual PostgreSQL exam answer rows for (student_id, class_id) and convert them
    into normalized BktObservation entries without changing Backend or DB schemas.
    """
    valid_topic_ids = _load_active_topic_ids(db, class_id)
    raw_records = _load_exam_raw_records(db, student_id, class_id)

    return normalize_observations(
        raw_records,
        valid_topic_ids=valid_topic_ids,
        threshold=threshold,
        existing_source_ids=existing_source_ids,
    )


def load_and_normalize_assignment_observations(
    db: Session,
    student_id: str,
    class_id: str,
    *,
    threshold: float | None = None,
    existing_source_ids: Iterable[str] | None = None,
) -> NormalizationResult:
    """
    Read graded assignment submissions and structured submission_answers for
    (student_id, class_id) and convert them into normalized BktObservation entries.
    """
    valid_topic_ids = _load_active_topic_ids(db, class_id)
    raw_records = _load_assignment_raw_records(db, student_id, class_id)

    return normalize_observations(
        raw_records,
        valid_topic_ids=valid_topic_ids,
        threshold=threshold,
        existing_source_ids=existing_source_ids,
    )


def load_and_normalize_student_class_observations(
    db: Session,
    student_id: str,
    class_id: str,
    *,
    threshold: float | None = None,
    existing_source_ids: Iterable[str] | None = None,
) -> NormalizationResult:
    """
    Combine graded exam answers and graded assignment observations into a single
    chronologically ordered BKT observation stream so delta_days reflects true time gaps.
    """
    valid_topic_ids = _load_active_topic_ids(db, class_id)
    exam_records = _load_exam_raw_records(db, student_id, class_id)
    assignment_records = _load_assignment_raw_records(db, student_id, class_id)

    return normalize_observations(
        [*exam_records, *assignment_records],
        valid_topic_ids=valid_topic_ids,
        threshold=threshold,
        existing_source_ids=existing_source_ids,
    )
