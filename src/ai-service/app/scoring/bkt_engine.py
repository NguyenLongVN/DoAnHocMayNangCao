from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal, Sequence

from pydantic import BaseModel, ConfigDict

from app.config import settings
from app.scoring.schemas import BktObservation

BktKnowledgeState = Literal["GAP", "SHAKY", "STRONG"]
UiKnowledgeClassification = Literal["INSUFFICIENT_DATA", "GAP", "SHAKY", "STRONG"]


class InvalidBktParameterError(ValueError):
    """Raised when BKT parameters or probabilities violate domain constraints."""


def _validate_prob(value: float, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise InvalidBktParameterError(f"{name} must be numeric, got {value!r}.")
    val = float(value)
    if not math.isfinite(val) or val < 0.0 or val > 1.0:
        raise InvalidBktParameterError(f"{name} must be finite within [0.0, 1.0], got {value!r}.")
    return val


def _clamp_prob(value: float) -> float:
    if not math.isfinite(value):
        raise InvalidBktParameterError(f"Non-finite probability encountered: {value!r}.")
    return min(1.0, max(0.0, float(value)))


@dataclass(frozen=True)
class BktParams:
    """Centralized 4-parameter BKT + daily Forget parameter configuration."""

    p_l0: float = 0.25
    p_t: float = 0.15
    p_g: float = 0.25
    p_s: float = 0.10
    p_f: float = 0.03

    def __post_init__(self) -> None:
        _validate_prob(self.p_l0, "p_l0")
        _validate_prob(self.p_t, "p_t")
        _validate_prob(self.p_g, "p_g")
        _validate_prob(self.p_s, "p_s")
        _validate_prob(self.p_f, "p_f")
        if self.p_g + self.p_s >= 1.0:
            raise InvalidBktParameterError(
                f"Degenerate BKT parameters: p_g ({self.p_g}) + p_s ({self.p_s}) must be < 1.0."
            )


@dataclass(frozen=True)
class BktThresholds:
    """Centralized state classification & minimum confidence thresholds."""

    gap_threshold: float = 0.50
    strong_threshold: float = 0.80
    min_confidence: float = 0.30

    def __post_init__(self) -> None:
        _validate_prob(self.gap_threshold, "gap_threshold")
        _validate_prob(self.strong_threshold, "strong_threshold")
        _validate_prob(self.min_confidence, "min_confidence")
        if self.gap_threshold >= self.strong_threshold:
            raise InvalidBktParameterError(
                f"gap_threshold ({self.gap_threshold}) must be < strong_threshold ({self.strong_threshold})."
            )


def default_bkt_params() -> BktParams:
    return BktParams(
        p_l0=settings.bkt_p_l0,
        p_t=settings.bkt_p_t,
        p_g=settings.bkt_p_g,
        p_s=settings.bkt_p_s,
        p_f=settings.bkt_p_f,
    )


def default_bkt_thresholds() -> BktThresholds:
    return BktThresholds(
        gap_threshold=settings.bkt_gap_threshold,
        strong_threshold=settings.bkt_strong_threshold,
        min_confidence=settings.bkt_min_confidence,
    )


def apply_forget(p_previous: float, delta_days: float, p_forget: float) -> float:
    """
    Step 1 — Time-based memory decay:
    P(L_after_gap) = P(L_previous) * (1 - P(F)) ^ delta_days
    """
    prev = _validate_prob(p_previous, "p_previous")
    forget = _validate_prob(p_forget, "p_forget")
    if isinstance(delta_days, bool) or not isinstance(delta_days, (int, float)):
        raise InvalidBktParameterError(f"delta_days must be numeric, got {delta_days!r}.")
    dt = float(delta_days)
    if not math.isfinite(dt) or dt < 0.0:
        raise InvalidBktParameterError(f"delta_days must be finite and >= 0, got {delta_days!r}.")

    if dt == 0.0 or forget == 0.0:
        return _clamp_prob(prev)

    return _clamp_prob(prev * ((1.0 - forget) ** dt))


def bayesian_update(p_prior: float, correct: int, p_guess: float, p_slip: float) -> float:
    """
    Step 2 — Bayesian posterior update given binary observation (0 or 1):
    - If correct == 1: p*(1-S) / [p*(1-S) + (1-p)*G]
    - If correct == 0: p*S / [p*S + (1-p)*(1-G)]
    Safely handles zero denominator by returning p_prior unchanged.
    """
    prior = _validate_prob(p_prior, "p_prior")
    guess = _validate_prob(p_guess, "p_guess")
    slip = _validate_prob(p_slip, "p_slip")
    if correct not in (0, 1) or isinstance(correct, bool):
        raise InvalidBktParameterError(f"correct must be 0 or 1, got {correct!r}.")

    if correct == 1:
        numerator = prior * (1.0 - slip)
        denominator = numerator + (1.0 - prior) * guess
    else:
        numerator = prior * slip
        denominator = numerator + (1.0 - prior) * (1.0 - guess)

    if denominator <= 1e-15:
        return _clamp_prob(prior)

    return _clamp_prob(numerator / denominator)


def apply_learning_transition(p_posterior: float, p_learn: float) -> float:
    """
    Step 3 — Learning transition after observation:
    P(L_next) = P(L | Observation) + (1 - P(L | Observation)) * P(T)
    """
    post = _validate_prob(p_posterior, "p_posterior")
    learn = _validate_prob(p_learn, "p_learn")
    return _clamp_prob(post + (1.0 - post) * learn)


class BktStepTrace(BaseModel):
    model_config = ConfigDict(frozen=True)

    source_id: str
    delta_days: float
    p_before_forget: float
    p_after_forget: float
    p_posterior: float
    p_after_learn: float


def step_bkt(
    p_current: float,
    correct: int,
    delta_days: float,
    params: BktParams,
    *,
    is_first_observation: bool,
    source_id: str = "",
) -> BktStepTrace:
    """Execute Forget (if not first observation) -> Bayesian Update -> Learning Transition."""
    p_before = _validate_prob(p_current, "p_current")
    p_after_forget = (
        p_before
        if is_first_observation or delta_days == 0.0
        else apply_forget(p_before, delta_days, params.p_f)
    )
    p_post = bayesian_update(p_after_forget, correct, params.p_g, params.p_s)
    p_next = apply_learning_transition(p_post, params.p_t)
    return BktStepTrace(
        source_id=source_id,
        delta_days=delta_days,
        p_before_forget=p_before,
        p_after_forget=p_after_forget,
        p_posterior=p_post,
        p_after_learn=p_next,
    )


def compute_bkt_confidence(
    observations: Sequence[BktObservation],
    *,
    volume_k: float | None = None,
    diversity_k: float | None = None,
    diversity_weight: float | None = None,
    consistency_weight: float | None = None,
) -> float:
    """
    Heuristic Confidence index in [0.0, 1.0], strictly separate from Mastery:
    Confidence = volume_factor * (w_div * diversity_factor + w_cons * consistency_factor)
    - volume_factor = n / (n + volume_k)
    - diversity_factor = min(1.0, unique_questions / diversity_k)
    - consistency_factor = 0.5 if n == 1 else max(0.0, 1.0 - 2.0 * std(raw_scores))
    NOTE: This is an interpretable evidence-quality heuristic, NOT a calibrated statistical probability.
    """
    n = len(observations)
    if n == 0:
        return 0.0

    vk = float(settings.bkt_confidence_volume_k if volume_k is None else volume_k)
    dk = float(settings.bkt_confidence_diversity_k if diversity_k is None else diversity_k)
    w_div = float(settings.bkt_confidence_diversity_weight if diversity_weight is None else diversity_weight)
    w_cons = float(settings.bkt_confidence_consistency_weight if consistency_weight is None else consistency_weight)

    w_sum = w_div + w_cons
    if w_sum <= 0:
        raise InvalidBktParameterError("Confidence weights sum must be > 0.")
    w_div_norm = w_div / w_sum
    w_cons_norm = w_cons / w_sum

    volume_factor = n / (n + vk)
    unique_q = len({o.question_id for o in observations})
    diversity_factor = min(1.0, unique_q / dk)

    if n == 1:
        consistency_factor = 0.5
    else:
        scores = [float(o.raw_score) for o in observations]
        mean = sum(scores) / n
        variance = sum((s - mean) ** 2 for s in scores) / n
        std_dev = math.sqrt(max(0.0, variance))
        # Binary/partial scores in [0,1] have max pop std_dev = 0.5
        consistency_factor = max(0.0, 1.0 - 2.0 * std_dev)

    conf = volume_factor * (w_div_norm * diversity_factor + w_cons_norm * consistency_factor)
    return round(_clamp_prob(conf), 3)


def classify_knowledge_state(
    mastery_score: float,
    confidence_level: float,
    thresholds: BktThresholds | None = None,
) -> tuple[BktKnowledgeState, UiKnowledgeClassification, bool]:
    """
    Classify mastery into (bkt_state_3way, ui_classification, confidence_sufficient).
    - Never returns STRONG when confidence_level < min_confidence (downgrades 3-way state to SHAKY).
    - ui_classification returns INSUFFICIENT_DATA when confidence_level < min_confidence for UI/DB compatibility.
    """
    th = thresholds or default_bkt_thresholds()
    m = _validate_prob(mastery_score, "mastery_score")
    c = _validate_prob(confidence_level, "confidence_level")
    sufficient = c >= th.min_confidence

    if m < th.gap_threshold:
        bkt_state: BktKnowledgeState = "GAP"
    elif m < th.strong_threshold:
        bkt_state = "SHAKY"
    else:
        bkt_state = "STRONG" if sufficient else "SHAKY"

    ui_state: UiKnowledgeClassification = bkt_state if sufficient else "INSUFFICIENT_DATA"
    return bkt_state, ui_state, sufficient
