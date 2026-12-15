from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

QuestionType = Literal["SINGLE", "MULTI", "SHORT"]
ALLOWED_CORRECT_THRESHOLDS: tuple[float, ...] = (0.50, 0.70, 0.80)


class TopicWeightEntry(BaseModel):
    """Represents one item in attempt_question_snapshots.topic_weights_snapshot."""

    model_config = ConfigDict(extra="ignore")

    topic_id: str = Field(..., min_length=1)
    weight: float = Field(..., gt=0.0)


class RawAnswerRecord(BaseModel):
    """
    Raw input row mapped directly from Backend PostgreSQL tables:
    attempt_answers + attempt_question_snapshots + quiz_attempts + questions.
    Supports either `source_id` or `event_id` as the stable deduplication key.
    """

    model_config = ConfigDict(extra="ignore")

    source_id: str = Field(..., min_length=1)
    student_id: str = Field(..., min_length=1)
    question_id: str = Field(..., min_length=1)

    # Backend status fields (mapped faithfully from DB enums without modifying them)
    attempt_status: str = "SUBMITTED"  # IN_PROGRESS | SUBMITTED
    attempt_decision: str = "VALID"  # VALID | VOID
    answer_status: str = "GRADED"  # PENDING | GRADED | NEEDS_MANUAL

    question_type: QuestionType
    awarded_points: float | None = None
    max_points: float | None = None
    raw_score: float | None = None

    topic_weights_snapshot: str | list[dict[str, Any]] | list[TopicWeightEntry] = Field(
        default_factory=list
    )
    options_snapshot: str | list[dict[str, Any]] | None = None
    num_options: int | None = None
    difficulty: int | None = None

    submitted_at: datetime | str | None = None
    attempt_number: int = Field(default=1, ge=1)

    @model_validator(mode="before")
    @classmethod
    def _coerce_event_id_alias(cls, data: Any) -> Any:
        if isinstance(data, dict):
            copied = dict(data)
            if not copied.get("source_id") and copied.get("event_id"):
                copied["source_id"] = str(copied["event_id"])
            return copied
        return data


class BktObservation(BaseModel):
    """Unified, deduplicated Phase 1 observation ready for Phase 2 BKT."""

    model_config = ConfigDict(frozen=True)

    source_id: str
    student_id: str
    question_id: str
    primary_topic_id: str
    raw_score: float = Field(..., ge=0.0, le=1.0)
    correct: Literal[0, 1]
    question_type: QuestionType
    num_options: int | None = None
    difficulty: int | None = None
    submitted_at: datetime
    attempt_number: int = Field(..., ge=1)
    status: str
    delta_days: float = Field(..., ge=0.0)


class DataQualityIssue(BaseModel):
    """Structured error/warning recorded when a raw answer cannot become a valid observation."""

    model_config = ConfigDict(frozen=True)

    source_id: str
    code: str
    message: str


class NormalizationResult(BaseModel):
    """Output container of Phase 1 normalization pipeline."""

    observations: list[BktObservation] = Field(default_factory=list)
    issues: list[DataQualityIssue] = Field(default_factory=list)
    skipped_status_counts: dict[str, int] = Field(default_factory=dict)
    skipped_duplicate_count: int = 0
