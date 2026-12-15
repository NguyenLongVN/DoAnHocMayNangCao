from __future__ import annotations

import math
from typing import Literal

from app.config import settings
from app.scoring.schemas import ALLOWED_CORRECT_THRESHOLDS


class InvalidScoreError(ValueError):
    """Raised when awarded_points, max_points, or raw_score is invalid or outside [0, 1]."""


class InvalidThresholdError(ValueError):
    """Raised when correct threshold is not one of the supported configured values."""


def resolve_threshold(threshold: float | None = None) -> float:
    """Resolve and validate the binary correctness threshold (0.50, 0.70, or 0.80)."""
    candidate = settings.bkt_correct_threshold if threshold is None else threshold
    if isinstance(candidate, bool) or not isinstance(candidate, (int, float)):
        raise InvalidThresholdError(f"Threshold must be numeric, got {candidate!r}.")

    val = float(candidate)
    if not math.isfinite(val):
        raise InvalidThresholdError("Threshold must be a finite number.")

    rounded = round(val, 2)
    if not any(math.isclose(rounded, allowed, abs_tol=1e-9) for allowed in ALLOWED_CORRECT_THRESHOLDS):
        raise InvalidThresholdError(
            f"Unsupported threshold {candidate}. Allowed values: {ALLOWED_CORRECT_THRESHOLDS}."
        )
    return rounded


def compute_raw_score(
    *,
    awarded_points: float | None = None,
    max_points: float | None = None,
    raw_score: float | None = None,
) -> float:
    """
    Compute continuous raw_score in [0.0, 1.0] without losing partial credit
    from MULTI or SHORT questions.
    """
    if raw_score is not None:
        val = float(raw_score)
    else:
        if awarded_points is None or max_points is None:
            raise InvalidScoreError("Both awarded_points and max_points are required when raw_score is omitted.")
        max_pts = float(max_points)
        awarded = float(awarded_points)
        if not math.isfinite(max_pts) or max_pts <= 0.0:
            raise InvalidScoreError(f"max_points must be > 0, got {max_points!r}.")
        if not math.isfinite(awarded):
            raise InvalidScoreError(f"awarded_points must be finite, got {awarded_points!r}.")
        val = round(awarded / max_pts, 6)

    if not math.isfinite(val) or val < 0.0 or val > 1.0:
        raise InvalidScoreError(f"raw_score must be within [0.0, 1.0], got {val}.")

    return val


def score_to_correct(raw_score: float, threshold: float | None = None) -> Literal[0, 1]:
    """Convert normalized raw_score in [0.0, 1.0] to binary 0/1 using the configured threshold."""
    resolved_threshold = resolve_threshold(threshold)
    score = float(raw_score)
    if not math.isfinite(score) or score < 0.0 or score > 1.0:
        raise InvalidScoreError(f"raw_score must be within [0.0, 1.0], got {raw_score}.")
    return 1 if score >= resolved_threshold else 0
