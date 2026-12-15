from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from typing import Any

from app.scoring.schemas import RawAnswerRecord
from app.scoring.score_converter import InvalidScoreError


class InvalidTimestampError(ValueError):
    """Raised when submitted_at is missing, null, or cannot be parsed into a valid UTC datetime."""


def is_eligible_backend_record(record: RawAnswerRecord) -> tuple[bool, str | None]:
    """
    Filter strictly using actual Backend enum values without mutating them:
    - Must have attempt_status == 'SUBMITTED'
    - Must have attempt_decision == 'VALID' (reject VOID)
    - Must have answer_status == 'GRADED' (reject NEEDS_MANUAL, PENDING)
    - Must have a score present (awarded_points or raw_score)
    """
    decision = (record.attempt_decision or "").strip().upper()
    if decision == "VOID":
        return False, "SKIPPED_VOID"
    if decision != "VALID":
        return False, f"SKIPPED_DECISION_{decision or 'UNKNOWN'}"

    attempt_status = (record.attempt_status or "").strip().upper()
    if attempt_status != "SUBMITTED":
        return False, f"SKIPPED_ATTEMPT_{attempt_status or 'UNKNOWN'}"

    answer_status = (record.answer_status or "").strip().upper()
    if answer_status == "NEEDS_MANUAL":
        return False, "SKIPPED_NEEDS_MANUAL"
    if answer_status != "GRADED":
        return False, f"SKIPPED_ANSWER_{answer_status or 'UNKNOWN'}"

    if record.awarded_points is None and record.raw_score is None:
        return False, "SKIPPED_UNGRADED_SCORE"

    return True, None


def parse_utc_timestamp(value: datetime | str | None) -> datetime:
    """Parse and normalize submitted_at timestamp to timezone-aware UTC."""
    if value is None:
        raise InvalidTimestampError("submitted_at is required and cannot be None.")

    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, str):
        raw = value.strip()
        if not raw:
            raise InvalidTimestampError("submitted_at cannot be an empty string.")
        if raw.endswith("Z"):
            raw = raw[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(raw)
        except ValueError as exc:
            raise InvalidTimestampError(f"Invalid ISO timestamp for submitted_at: {value!r}") from exc
    else:
        raise InvalidTimestampError(f"Unsupported type for submitted_at: {type(value).__name__}")

    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def validate_raw_score(raw_score: float) -> float:
    """Validate normalized score is finite and within [0.0, 1.0]."""
    val = float(raw_score)
    if not math.isfinite(val) or val < 0.0 or val > 1.0:
        raise InvalidScoreError(f"raw_score must be within [0.0, 1.0], got {raw_score!r}.")
    return val


def resolve_num_options(
    question_type: str,
    options_snapshot: Any = None,
    explicit_num_options: int | None = None,
) -> int | None:
    """Return number of options for SINGLE/MULTI questions, or None for SHORT."""
    q_type = question_type.strip().upper()
    if q_type == "SHORT":
        return None

    if explicit_num_options is not None:
        return explicit_num_options if explicit_num_options > 0 else None

    if options_snapshot is None:
        return None

    parsed: Any = options_snapshot
    if isinstance(options_snapshot, str):
        stripped = options_snapshot.strip()
        if not stripped:
            return None
        try:
            parsed = json.loads(stripped)
        except json.JSONDecodeError:
            return None

    if isinstance(parsed, list) and len(parsed) > 0:
        return len(parsed)
    return None
