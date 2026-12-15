from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from typing import Iterable

from sqlalchemy import text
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
    cls_row = db.execute(
        text("SELECT subject_id FROM classes WHERE id = :class_id"),
        {"class_id": class_id},
    ).mappings().first()

    valid_topic_ids: set[str] | None = None
    if cls_row:
        topic_rows = db.execute(
            text("SELECT id FROM topics WHERE subject_id = :subject_id AND is_active = true"),
            {"subject_id": str(cls_row["subject_id"])},
        ).mappings().all()
        valid_topic_ids = {str(r["id"]) for r in topic_rows}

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

    raw_records = [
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

    return normalize_observations(
        raw_records,
        valid_topic_ids=valid_topic_ids,
        threshold=threshold,
        existing_source_ids=existing_source_ids,
    )
