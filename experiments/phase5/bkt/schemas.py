from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

import numpy as np

MissingLabelTransitionMode = Literal["learn", "no_learn"]


@dataclass(frozen=True)
class Bkt4Params:
    """Four-parameter BKT model (P(F) excluded in Stage 3; strictly offline)."""

    p_l0: float
    p_t: float
    p_g: float
    p_s: float

    def to_dict(self) -> dict[str, float]:
        return {
            "p_l0": float(self.p_l0),
            "p_t": float(self.p_t),
            "p_g": float(self.p_g),
            "p_s": float(self.p_s),
        }


@dataclass(frozen=True)
class SequenceData:
    """
    Single independent (student_id, skill_id) chronological sequence sorted by `student_interaction_index`.
    - `correct`: int8 array of length T; binary values {0, 1} when observed, -1 sentinel when unlabeled.
    - `label_observed`: bool array of length T; False indicates missing/fractional observation.
    """

    student_id: int
    skill_id: int
    student_interaction_index: np.ndarray
    correct: np.ndarray
    label_observed: np.ndarray

    def __post_init__(self) -> None:
        t = len(self.student_interaction_index)
        if len(self.correct) != t or len(self.label_observed) != t:
            raise ValueError("Sequence arrays must share identical length.")
        if t == 0:
            raise ValueError("SequenceData must contain at least 1 observation.")


@dataclass(frozen=True)
class EmConfig:
    missing_label_transition: MissingLabelTransitionMode = "learn"
    max_iterations: int = 100
    tolerance: float = 1e-6
    random_seed: int = 42
    n_initializations: int = 5
    eps: float = 1e-6
    boundary_warning_threshold: float = 1e-4
    min_denom: float = 1e-12
    ll_drop_tolerance: float = 1e-7


@dataclass(frozen=True)
class EmIterationRecord:
    iteration: int
    log_likelihood: float
    ll_delta: float
    params: dict[str, float]
    warnings: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class EmRunResult:
    init_index: int
    init_params: Bkt4Params
    final_params: Bkt4Params
    converged: bool
    iterations_run: int
    final_log_likelihood: float
    ll_monotonic_violations: int
    is_valid_constraint: bool
    is_degenerate: bool
    boundary_warnings: list[str]
    diagnostic_warnings: list[str]
    history: list[EmIterationRecord]


@dataclass(frozen=True)
class EmMultiSeedResult:
    best_run: EmRunResult | None
    all_runs: list[EmRunResult]
    config: dict[str, Any]
    valid_run_count: int
    degenerate_run_count: int
    converged_run_count: int
