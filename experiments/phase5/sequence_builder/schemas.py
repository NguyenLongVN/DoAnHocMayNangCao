from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

TIMELINE_COLUMNS: list[str] = [
    "student_id",
    "skill_id",
    "interaction_order",
    "student_interaction_index",
    "raw_score",
    "correct",
    "label_observed",
    "is_fractional",
    "split",
    "experiment",
]


@dataclass(frozen=True)
class TimelineRowSchema:
    student_id: int
    skill_id: int
    interaction_order: int
    student_interaction_index: int
    raw_score: float
    correct: int | None
    label_observed: bool
    is_fractional: bool
    split: Literal["train", "val", "test"]
    experiment: Literal["A", "B"]

    def __post_init__(self) -> None:
        if self.student_interaction_index < 1:
            raise ValueError("student_interaction_index must be >= 1.")
        if not (0.0 <= self.raw_score <= 1.0):
            raise ValueError(f"raw_score out of [0, 1]: {self.raw_score}")
        if self.label_observed:
            if self.correct not in (0, 1):
                raise ValueError(f"Observed row must have correct in {{0, 1}}, got {self.correct!r}.")
        else:
            if self.correct is not None:
                raise ValueError(f"Unlabeled row must have correct=None, got {self.correct!r}.")
