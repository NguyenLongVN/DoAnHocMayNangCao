from __future__ import annotations

import math
from dataclasses import dataclass

from bkt.schemas import Bkt4Params


@dataclass(frozen=True)
class ConstraintCheckResult:
    in_open_unit_interval: bool
    identifiable_gs_sum_lt_1: bool
    is_valid: bool
    is_degenerate: bool
    boundary_warnings: list[str]
    reasons: list[str]


def clip_probability(value: float, eps: float = 1e-6) -> float:
    if not math.isfinite(value):
        raise ValueError(f"Non-finite probability encountered: {value!r}")
    return min(1.0 - eps, max(eps, float(value)))


def clip_params(params: Bkt4Params, eps: float = 1e-6) -> Bkt4Params:
    """Apply explicit numerical stability clipping [eps, 1 - eps] without distorting G+S."""
    return Bkt4Params(
        p_l0=clip_probability(params.p_l0, eps),
        p_t=clip_probability(params.p_t, eps),
        p_g=clip_probability(params.p_g, eps),
        p_s=clip_probability(params.p_s, eps),
    )


def check_parameter_constraints(
    params: Bkt4Params,
    *,
    boundary_threshold: float = 1e-4,
) -> ConstraintCheckResult:
    """
    Validate mathematical bounds (0, 1), semantic identifiability P(G) + P(S) < 1,
    and detect boundary / degenerate parameter estimates.
    """
    vals = params.to_dict()
    in_open = True
    reasons: list[str] = []
    boundary_warnings: list[str] = []

    for name, v in vals.items():
        if not math.isfinite(v) or not (0.0 < v < 1.0):
            in_open = False
            reasons.append(f"{name}={v} outside (0, 1)")
        elif v <= boundary_threshold or v >= (1.0 - boundary_threshold):
            boundary_warnings.append(f"{name}={v:.6g} near boundary")

    gs_sum = params.p_g + params.p_s
    gs_ok = gs_sum < 1.0
    if not gs_ok:
        reasons.append(f"Degenerate/label-switched solution: p_g + p_s = {gs_sum:.6f} >= 1.0")

    semantic_flip = params.p_g >= 0.5 or params.p_s >= 0.5
    if semantic_flip:
        boundary_warnings.append(f"High noise parameter: p_g={params.p_g:.4f}, p_s={params.p_s:.4f}")

    is_valid = in_open and gs_ok
    is_degenerate = (not gs_ok) or (not in_open)

    return ConstraintCheckResult(
        in_open_unit_interval=in_open,
        identifiable_gs_sum_lt_1=gs_ok,
        is_valid=is_valid,
        is_degenerate=is_degenerate,
        boundary_warnings=boundary_warnings,
        reasons=reasons,
    )
