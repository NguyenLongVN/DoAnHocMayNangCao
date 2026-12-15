from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from typing import Any, Sequence

import numpy as np
from scipy.optimize import minimize_scalar

from bkt.constraints import clip_probability
from bkt.evaluation import compute_binary_metrics
from bkt.schemas import Bkt4Params, EmIterationRecord, MissingLabelTransitionMode


@dataclass(frozen=True)
class Bkt5Params:
    """Five-parameter BKT model including daily exponential retention decay P(F)."""

    p_l0: float
    p_t: float
    p_g: float
    p_s: float
    p_f: float

    def to_dict(self) -> dict[str, float]:
        return {
            "p_l0": float(self.p_l0),
            "p_t": float(self.p_t),
            "p_g": float(self.p_g),
            "p_s": float(self.p_s),
            "p_f": float(self.p_f),
        }

    def to_bkt4(self) -> Bkt4Params:
        return Bkt4Params(p_l0=self.p_l0, p_t=self.p_t, p_g=self.p_g, p_s=self.p_s)


@dataclass(frozen=True)
class ForgetSequenceData:
    """
    Chronological `(student_id, skill_id)` sequence with time gaps `delta_days`.
    - `delta_days[0]` must be 0.0 (Forget is never applied before the first observation).
    - `delta_days[t]` for `t >= 1` is elapsed days between interaction `t - 1` and `t`.
    - `correct`: int8 in {0, 1} when observed, -1 when unlabeled (`label_observed[t] == False`).
    """

    student_id: int
    skill_id: int
    student_interaction_index: np.ndarray
    delta_days: np.ndarray
    correct: np.ndarray
    label_observed: np.ndarray
    true_states: np.ndarray | None = None
    true_mastery_probs: np.ndarray | None = None

    def __post_init__(self) -> None:
        t = len(self.student_interaction_index)
        if t == 0:
            raise ValueError("ForgetSequenceData must contain at least 1 observation.")
        if (
            len(self.delta_days) != t
            or len(self.correct) != t
            or len(self.label_observed) != t
        ):
            raise ValueError("Sequence arrays must share identical length.")
        if not np.all(np.isfinite(self.delta_days)) or np.any(self.delta_days < 0.0):
            raise ValueError("delta_days must be finite and >= 0.0.")
        if float(self.delta_days[0]) != 0.0:
            raise ValueError(f"delta_days[0] must be 0.0 (first observation), got {self.delta_days[0]}.")


@dataclass(frozen=True)
class ForgetEmConfig:
    missing_label_transition: MissingLabelTransitionMode = "learn"
    max_iterations: int = 150
    tolerance: float = 1e-7
    random_seed: int = 42
    n_initializations: int = 5
    eps: float = 1e-6
    eps_f: float = 1e-6
    max_p_f: float = 0.95
    boundary_warning_threshold: float = 1e-4
    min_denom: float = 1e-12
    ll_drop_tolerance: float = 1e-7
    fit_forget: bool = True
    fixed_p_f: float | None = None


@dataclass(frozen=True)
class ForgetConstraintCheckResult:
    in_domain: bool
    identifiable_gs_sum_lt_1: bool
    is_valid: bool
    is_degenerate: bool
    boundary_warnings: list[str]
    reasons: list[str]


@dataclass(frozen=True)
class ForgetForwardBackwardResult:
    log_likelihood: float
    prior_mastery: np.ndarray
    gamma: np.ndarray
    xi: np.ndarray
    learn_opportunity_mask: np.ndarray
    scaling_factors: np.ndarray


@dataclass(frozen=True)
class ForgetEmRunResult:
    init_index: int
    init_params: Bkt5Params
    final_params: Bkt5Params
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
class ForgetEmMultiSeedResult:
    best_run: ForgetEmRunResult | None
    all_runs: list[ForgetEmRunResult]
    config: dict[str, Any]
    valid_run_count: int
    degenerate_run_count: int
    converged_run_count: int


def clip_5params(params: Bkt5Params, config: ForgetEmConfig) -> Bkt5Params:
    if config.fit_forget:
        pf = min(config.max_p_f, max(config.eps_f, float(params.p_f)))
    else:
        fixed = 0.0 if config.fixed_p_f is None else float(config.fixed_p_f)
        pf = min(config.max_p_f, max(0.0, fixed))
    return Bkt5Params(
        p_l0=clip_probability(params.p_l0, config.eps),
        p_t=clip_probability(params.p_t, config.eps),
        p_g=clip_probability(params.p_g, config.eps),
        p_s=clip_probability(params.p_s, config.eps),
        p_f=pf,
    )


def check_5param_constraints(
    params: Bkt5Params,
    *,
    fit_forget: bool = True,
    boundary_threshold: float = 1e-4,
) -> ForgetConstraintCheckResult:
    in_domain = True
    reasons: list[str] = []
    boundary_warnings: list[str] = []

    for name in ("p_l0", "p_t", "p_g", "p_s"):
        v = float(getattr(params, name))
        if not math.isfinite(v) or not (0.0 < v < 1.0):
            in_domain = False
            reasons.append(f"{name}={v} outside (0, 1)")
        elif v <= boundary_threshold or v >= (1.0 - boundary_threshold):
            boundary_warnings.append(f"{name}={v:.6g} near boundary")

    pf = float(params.p_f)
    if fit_forget:
        if not math.isfinite(pf) or not (0.0 <= pf < 1.0):
            in_domain = False
            reasons.append(f"p_f={pf} outside [0, 1)")
        elif pf <= boundary_threshold or pf >= (1.0 - boundary_threshold):
            boundary_warnings.append(f"p_f={pf:.6g} near boundary")
    else:
        if not math.isfinite(pf) or not (0.0 <= pf < 1.0):
            in_domain = False
            reasons.append(f"p_f={pf} outside [0, 1)")

    gs_sum = float(params.p_g + params.p_s)
    gs_ok = gs_sum < 1.0
    if not gs_ok:
        reasons.append(f"Degenerate solution: p_g + p_s = {gs_sum:.6f} >= 1.0")
    if params.p_g >= 0.5 or params.p_s >= 0.5:
        boundary_warnings.append(f"High noise parameter: p_g={params.p_g:.4f}, p_s={params.p_s:.4f}")

    is_valid = in_domain and gs_ok
    is_degenerate = not is_valid
    return ForgetConstraintCheckResult(
        in_domain=in_domain,
        identifiable_gs_sum_lt_1=gs_ok,
        is_valid=is_valid,
        is_degenerate=is_degenerate,
        boundary_warnings=boundary_warnings,
        reasons=reasons,
    )


def generate_5param_initial_params_list(
    n_initializations: int = 5,
    *,
    random_seed: int = 42,
    fit_forget: bool = True,
    fixed_p_f: float | None = None,
) -> list[Bkt5Params]:
    """
    Deterministic multi-start points avoiding any ground-truth copy and avoiding
    degenerate G + S >= 1 starts.
    """
    if n_initializations < 1:
        raise ValueError("n_initializations must be >= 1.")

    def _pf(val: float) -> float:
        if not fit_forget:
            return 0.0 if fixed_p_f is None else float(fixed_p_f)
        return float(val)

    # First neutral center distinct from (0.25, 0.15, 0.25, 0.10, 0.03)
    inits: list[Bkt5Params] = [
        Bkt5Params(p_l0=0.35, p_t=0.22, p_g=0.20, p_s=0.12, p_f=_pf(0.06))
    ]
    rng = np.random.default_rng(random_seed)
    while len(inits) < n_initializations:
        p_l0 = float(rng.uniform(0.08, 0.65))
        p_t = float(rng.uniform(0.05, 0.45))
        p_g = float(rng.uniform(0.05, 0.38))
        p_s = float(rng.uniform(0.03, 0.32))
        p_f = _pf(float(rng.uniform(0.005, 0.20)))
        if p_g + p_s < 0.85:
            inits.append(Bkt5Params(p_l0=p_l0, p_t=p_t, p_g=p_g, p_s=p_s, p_f=p_f))
    return inits


def step_forget_bkt_filter(
    p_current: float,
    observed: bool,
    correct: int | None,
    delta_days: float,
    params: Bkt5Params,
    *,
    is_first_observation: bool,
    missing_label_transition: MissingLabelTransitionMode = "learn",
) -> tuple[float, float, float, float]:
    """
    Single-step predictive filter aligned with production `bkt_engine.step_bkt`:
    Forget (if not first obs) -> Bayesian update (if observed) -> Learning transition.
    Returns (p_after_forget, p_posterior, p_after_learn, p_pred_correct).
    """
    p_after_forget = (
        float(p_current)
        if is_first_observation or delta_days == 0.0 or params.p_f == 0.0
        else float(p_current) * ((1.0 - float(params.p_f)) ** float(delta_days))
    )
    p_pred_correct = p_after_forget * (1.0 - float(params.p_s)) + (1.0 - p_after_forget) * float(params.p_g)

    if observed:
        assert correct in (0, 1)
        if correct == 1:
            num = p_after_forget * (1.0 - float(params.p_s))
            den = num + (1.0 - p_after_forget) * float(params.p_g)
        else:
            num = p_after_forget * float(params.p_s)
            den = num + (1.0 - p_after_forget) * (1.0 - float(params.p_g))
        p_post = p_after_forget if den <= 1e-15 else (num / den)
    else:
        p_post = p_after_forget

    triggers_learn = observed or (missing_label_transition == "learn")
    p_after_learn = (p_post + (1.0 - p_post) * float(params.p_t)) if triggers_learn else p_post
    return p_after_forget, p_post, p_after_learn, p_pred_correct


def forward_backward_5param_sequence(
    seq: ForgetSequenceData,
    params: Bkt5Params,
    *,
    missing_label_transition: MissingLabelTransitionMode = "learn",
) -> ForgetForwardBackwardResult:
    """
    Reference per-sequence scaled Forward-Backward with time-dependent Forget transition:
      A_learn(learn_mask[t]) @ A_forget(delta_days[t + 1])
    Exact match to `bkt_engine.step_bkt` order: Forget(gap) -> Emit(t) -> Learn(t).
    """
    t_len = len(seq.student_interaction_index)
    alpha = np.zeros((t_len, 2), dtype=np.float64)
    beta = np.ones((t_len, 2), dtype=np.float64)
    c = np.ones(t_len, dtype=np.float64)
    prior_mastery = np.zeros(t_len, dtype=np.float64)
    emissions = np.ones((t_len, 2), dtype=np.float64)
    learn_mask = np.zeros(max(0, t_len - 1), dtype=np.bool_)

    p_l0 = float(params.p_l0)
    p_t = float(params.p_t)
    p_g = float(params.p_g)
    p_s = float(params.p_s)
    p_f = float(params.p_f)

    for t in range(t_len):
        obs_flag = bool(seq.label_observed[t])
        if obs_flag:
            corr = int(seq.correct[t])
            if corr == 1:
                emissions[t, 0] = p_g
                emissions[t, 1] = 1.0 - p_s
            else:
                emissions[t, 0] = 1.0 - p_g
                emissions[t, 1] = p_s
        if t < t_len - 1:
            learn_mask[t] = obs_flag or (missing_label_transition == "learn")

    def _trans(t_idx: int) -> np.ndarray:
        dt = float(seq.delta_days[t_idx + 1])
        phi = 1.0 if (dt == 0.0 or p_f == 0.0) else ((1.0 - p_f) ** dt)
        if learn_mask[t_idx]:
            return np.array(
                [
                    [1.0 - p_t * phi, p_t * phi],
                    [1.0 - phi, phi],
                ],
                dtype=np.float64,
            )
        return np.array(
            [
                [1.0, 0.0],
                [1.0 - phi, phi],
            ],
            dtype=np.float64,
        )

    pred = np.array([1.0 - p_l0, p_l0], dtype=np.float64)
    prior_mastery[0] = pred[1]
    unnorm_0 = pred * emissions[0]
    c0 = float(unnorm_0[0] + unnorm_0[1])
    if not math.isfinite(c0) or c0 <= 0.0:
        raise FloatingPointError(f"Invalid scaling c0={c0}")
    c[0] = c0
    alpha[0] = unnorm_0 / c0

    trans_mats = [_trans(t) for t in range(t_len - 1)]
    for t in range(1, t_len):
        pred = alpha[t - 1] @ trans_mats[t - 1]
        prior_mastery[t] = float(pred[1])
        unnorm_t = pred * emissions[t]
        ct = float(unnorm_t[0] + unnorm_t[1])
        if not math.isfinite(ct) or ct <= 0.0:
            raise FloatingPointError(f"Invalid scaling ct={ct} at t={t}")
        c[t] = ct
        alpha[t] = unnorm_t / ct

    log_likelihood = float(np.sum(np.log(c)))

    for t in range(t_len - 2, -1, -1):
        weighted_next = emissions[t + 1] * beta[t + 1]
        beta[t] = (trans_mats[t] @ weighted_next) / c[t + 1]

    gamma = alpha * beta
    gamma_sums = gamma.sum(axis=1, keepdims=True)
    gamma = np.divide(gamma, gamma_sums, out=np.full_like(gamma, 0.5), where=gamma_sums > 0.0)

    xi = np.zeros((max(0, t_len - 1), 2, 2), dtype=np.float64)
    for t in range(t_len - 1):
        mat = np.outer(alpha[t], emissions[t + 1] * beta[t + 1]) * trans_mats[t] / c[t + 1]
        s = float(mat.sum())
        if s > 0.0:
            mat = mat / s
        xi[t] = mat

    return ForgetForwardBackwardResult(
        log_likelihood=log_likelihood,
        prior_mastery=prior_mastery,
        gamma=gamma,
        xi=xi,
        learn_opportunity_mask=learn_mask,
        scaling_factors=c,
    )


@dataclass(frozen=True)
class PackedForgetSequences:
    """
    Length-sorted dense batch representation for vectorized 5-parameter Forget EM.
    Sequences are ordered descending by length so step t operates on contiguous slice `:n_active[t]`.
    """

    n_sequences: int
    n_total_rows: int
    max_len: int
    lengths: np.ndarray
    n_active: np.ndarray
    obs_by_t: list[np.ndarray]
    corr_by_t: list[np.ndarray]
    delta_by_t: list[np.ndarray]
    seq_order: list[tuple[int, int]]


def pack_forget_sequences(sequences: Sequence[ForgetSequenceData]) -> PackedForgetSequences:
    if not sequences:
        raise ValueError("Cannot pack empty ForgetSequenceData list.")

    indexed = sorted(enumerate(sequences), key=lambda x: (-len(x[1].student_interaction_index), x[0]))
    n_seq = len(indexed)
    lengths = np.array([len(s.student_interaction_index) for _, s in indexed], dtype=np.int64)
    max_len = int(lengths[0])
    n_total_rows = int(np.sum(lengths))
    n_active = np.array([int(np.sum(lengths > t)) for t in range(max_len)], dtype=np.int64)

    obs_pad = np.zeros((n_seq, max_len), dtype=np.bool_)
    corr_pad = np.full((n_seq, max_len), -1, dtype=np.int8)
    delta_pad = np.zeros((n_seq, max_len), dtype=np.float64)
    seq_order: list[tuple[int, int]] = []

    for i, (_, s) in enumerate(indexed):
        L = len(s.student_interaction_index)
        obs_pad[i, :L] = s.label_observed
        corr_pad[i, :L] = s.correct
        delta_pad[i, :L] = s.delta_days
        seq_order.append((int(s.student_id), int(s.skill_id)))

    obs_by_t = [obs_pad[: int(n_active[t]), t].copy() for t in range(max_len)]
    corr_by_t = [corr_pad[: int(n_active[t]), t].copy() for t in range(max_len)]
    delta_by_t = [delta_pad[: int(n_active[t]), t].copy() for t in range(max_len)]

    return PackedForgetSequences(
        n_sequences=n_seq,
        n_total_rows=n_total_rows,
        max_len=max_len,
        lengths=lengths,
        n_active=n_active,
        obs_by_t=obs_by_t,
        corr_by_t=corr_by_t,
        delta_by_t=delta_by_t,
        seq_order=seq_order,
    )


def _solve_forget_mstep(
    delta_pos: np.ndarray,
    remember_w: np.ndarray,
    forget_w: np.ndarray,
    config: ForgetEmConfig,
) -> float:
    """
    Maximize exact complete-data Q(F) over F in [eps_f, max_p_f]:
      u = -log(1 - F) > 0
      Q(u) = sum_{d > 0} [ -r * d * u + f * log(1 - exp(-d * u)) ]
    Since d^2/du^2 log(1 - exp(-d*u)) < 0 strictly, Q(u) has a unique global optimum.
    """
    if len(delta_pos) == 0:
        return clip_probability(float(config.eps_f), eps=config.eps_f)

    sum_f = float(np.sum(forget_w))
    sum_r = float(np.sum(remember_w))
    if sum_f <= config.min_denom:
        return float(config.eps_f)
    if sum_r <= config.min_denom:
        return float(config.max_p_f)

    # Aggregate duplicate delta_days to accelerate 1D objective evaluation
    uniq_d, inv_idx = np.unique(delta_pos, return_inverse=True)
    r_agg = np.bincount(inv_idx, weights=remember_w)
    f_agg = np.bincount(inv_idx, weights=forget_w)
    rd_agg = r_agg * uniq_d

    u_low = -math.log(1.0 - float(config.eps_f))
    u_high = -math.log(1.0 - float(config.max_p_f))

    def _neg_q(u: float) -> float:
        du = uniq_d * u
        # log(1 - exp(-du)) computed stably via log1p(-exp(-du)) / log(-expm1(-du))
        expm1_val = np.expm1(-du)
        log_forget = np.log(np.maximum(-expm1_val, 1e-300))
        q = float(np.sum(-rd_agg * u + f_agg * log_forget))
        return -q

    res = minimize_scalar(
        _neg_q,
        bounds=(u_low, u_high),
        method="bounded",
        options={"xatol": 1e-11, "maxiter": 80},
    )
    u_opt = float(res.x)
    p_f_opt = 1.0 - math.exp(-u_opt)
    return min(float(config.max_p_f), max(float(config.eps_f), p_f_opt))


def batched_forward_backward_5param(
    packed: PackedForgetSequences,
    params: Bkt5Params,
    *,
    missing_label_transition: MissingLabelTransitionMode = "learn",
) -> tuple[
    float,
    list[np.ndarray],
    list[np.ndarray],
    list[np.ndarray],
    list[np.ndarray],
    list[np.ndarray],
]:
    """
    Exact vectorized scaled Forward-Backward supporting time-varying Forget (delta_days)
    and missing emission labels.
    Returns (total_ll, prior_list, gamma_list, xi00_list, xi01_list, xi10_list, xi11_list...Wait: returns
    total_ll, prior_list, gamma1_list, xi00_list, xi01_list, xi10_list, xi11_list packed cleanly).
    To keep exact tuple parity & expose xi10 for Forget M-step, returns:
      (total_ll, prior_list, gamma1_list, xi_list, learn_mask_list, phi_list)
    where `xi_list[t]` has shape `(n_next, 4)` holding `[xi00, xi01, xi10, xi11]`.
    """
    p_l0 = float(params.p_l0)
    p_t = float(params.p_t)
    p_g = float(params.p_g)
    p_s = float(params.p_s)
    p_f = float(params.p_f)

    max_len = packed.max_len
    alpha0_list: list[np.ndarray] = [None] * max_len  # type: ignore[list-item]
    alpha1_list: list[np.ndarray] = [None] * max_len  # type: ignore[list-item]
    c_list: list[np.ndarray] = [None] * max_len  # type: ignore[list-item]
    eu_list: list[np.ndarray] = [None] * max_len  # type: ignore[list-item]
    ek_list: list[np.ndarray] = [None] * max_len  # type: ignore[list-item]
    prior_list: list[np.ndarray] = [None] * max_len  # type: ignore[list-item]
    learn_mask_list: list[np.ndarray] = [None] * max(0, max_len - 1)  # type: ignore[list-item]
    phi_list: list[np.ndarray] = [None] * max(0, max_len - 1)  # type: ignore[list-item]

    for t in range(max_len):
        obs = packed.obs_by_t[t]
        corr = packed.corr_by_t[t]
        n_t = int(packed.n_active[t])
        eu = np.ones(n_t, dtype=np.float64)
        ek = np.ones(n_t, dtype=np.float64)
        if np.any(obs):
            pos = obs & (corr == 1)
            neg = obs & (corr == 0)
            eu[pos] = p_g
            ek[pos] = 1.0 - p_s
            eu[neg] = 1.0 - p_g
            ek[neg] = p_s
        eu_list[t] = eu
        ek_list[t] = ek

    # Forward t = 0
    n0 = int(packed.n_active[0])
    prior0 = np.full(n0, p_l0, dtype=np.float64)
    prior_list[0] = prior0
    u0 = (1.0 - prior0) * eu_list[0]
    u1 = prior0 * ek_list[0]
    c0 = u0 + u1
    c_list[0] = c0
    alpha0_list[0] = u0 / c0
    alpha1_list[0] = u1 / c0
    total_ll = float(np.sum(np.log(c0)))

    # Forward t >= 1
    for t in range(1, max_len):
        n_t = int(packed.n_active[t])
        obs_prev = packed.obs_by_t[t - 1][:n_t]
        learn_m = obs_prev if missing_label_transition == "no_learn" else np.ones(n_t, dtype=np.bool_)
        learn_mask_list[t - 1] = learn_m

        dt = packed.delta_by_t[t]
        if p_f == 0.0:
            phi = np.ones(n_t, dtype=np.float64)
        else:
            phi = np.where(dt == 0.0, 1.0, np.power(1.0 - p_f, dt))
        phi_list[t - 1] = phi

        a0_prev = alpha0_list[t - 1][:n_t]
        a1_prev = alpha1_list[t - 1][:n_t]

        # Row transition: learn -> [[1 - T*phi, T*phi], [1 - phi, phi]]; no_learn -> [[1, 0], [1 - phi, phi]]
        p01 = np.where(learn_m, p_t * phi, 0.0)
        p00 = 1.0 - p01
        p11 = phi
        p10 = 1.0 - phi

        pred0 = a0_prev * p00 + a1_prev * p10
        pred1 = a0_prev * p01 + a1_prev * p11
        prior_list[t] = pred1

        ut0 = pred0 * eu_list[t]
        ut1 = pred1 * ek_list[t]
        ct = ut0 + ut1
        c_list[t] = ct
        alpha0_list[t] = ut0 / ct
        alpha1_list[t] = ut1 / ct
        total_ll += float(np.sum(np.log(ct)))

    # Backward & posteriors
    gamma1_list: list[np.ndarray] = [None] * max_len  # type: ignore[list-item]
    xi_list: list[np.ndarray] = [None] * max(0, max_len - 1)  # type: ignore[list-item]

    beta0 = np.ones(int(packed.n_active[max_len - 1]), dtype=np.float64)
    beta1 = np.ones(int(packed.n_active[max_len - 1]), dtype=np.float64)

    g0_last = alpha0_list[max_len - 1] * beta0
    g1_last = alpha1_list[max_len - 1] * beta1
    gs_last = g0_last + g1_last
    gamma1_list[max_len - 1] = np.divide(g1_last, gs_last, out=np.full_like(g1_last, 0.5), where=gs_last > 0.0)

    for t in range(max_len - 2, -1, -1):
        n_t = int(packed.n_active[t])
        n_next = int(packed.n_active[t + 1])

        w0 = eu_list[t + 1] * beta0[:n_next]
        w1 = ek_list[t + 1] * beta1[:n_next]

        learn_m = learn_mask_list[t]
        phi = phi_list[t]
        p01 = np.where(learn_m, p_t * phi, 0.0)
        p00 = 1.0 - p01
        p11 = phi
        p10 = 1.0 - phi

        a0_sub = alpha0_list[t][:n_next]
        a1_sub = alpha1_list[t][:n_next]
        c_next = c_list[t + 1]

        m00 = a0_sub * p00 * w0 / c_next
        m01 = a0_sub * p01 * w1 / c_next
        m10 = a1_sub * p10 * w0 / c_next
        m11 = a1_sub * p11 * w1 / c_next
        msum = m00 + m01 + m10 + m11
        safe = msum > 0.0
        xi_arr = np.empty((n_next, 4), dtype=np.float64)
        xi_arr[:, 0] = np.where(safe, m00 / np.where(safe, msum, 1.0), 0.0)
        xi_arr[:, 1] = np.where(safe, m01 / np.where(safe, msum, 1.0), 0.0)
        xi_arr[:, 2] = np.where(safe, m10 / np.where(safe, msum, 1.0), 0.0)
        xi_arr[:, 3] = np.where(safe, m11 / np.where(safe, msum, 1.0), 0.0)
        xi_list[t] = xi_arr

        beta0_new = np.ones(n_t, dtype=np.float64)
        beta1_new = np.ones(n_t, dtype=np.float64)
        beta0_new[:n_next] = (p00 * w0 + p01 * w1) / c_next
        beta1_new[:n_next] = (p10 * w0 + p11 * w1) / c_next
        beta0 = beta0_new
        beta1 = beta1_new

        g0 = alpha0_list[t] * beta0
        g1 = alpha1_list[t] * beta1
        gs = g0 + g1
        gamma1_list[t] = np.divide(g1, gs, out=np.full_like(g1, 0.5), where=gs > 0.0)

    return total_ll, prior_list, gamma1_list, xi_list, learn_mask_list, phi_list


def fit_forget_bkt_em_single(
    packed: PackedForgetSequences,
    init_params: Bkt5Params,
    config: ForgetEmConfig,
    *,
    init_index: int = 0,
) -> ForgetEmRunResult:
    """Fit 4- or 5-parameter BKT via exact Baum-Welch EM with optional Forget estimation."""
    current = clip_5params(init_params, config)
    history: list[EmIterationRecord] = []
    diagnostic_warnings: list[str] = []
    ll_monotonic_violations = 0
    prev_ll: float | None = None
    converged = False

    for iteration in range(1, config.max_iterations + 1):
        iter_warnings: list[str] = []
        total_ll, _, gamma1_list, xi_list, learn_mask_list, phi_list = batched_forward_backward_5param(
            packed,
            current,
            missing_label_transition=config.missing_label_transition,
        )
        if not math.isfinite(total_ll):
            raise FloatingPointError(f"Non-finite total_ll={total_ll} at iter {iteration}")

        ll_delta = 0.0 if prev_ll is None else (total_ll - prev_ll)
        if prev_ll is not None and ll_delta < -config.ll_drop_tolerance:
            ll_monotonic_violations += 1
            msg = f"LL decreased at iter {iteration}: delta={ll_delta:.6e}"
            iter_warnings.append(msg)
            diagnostic_warnings.append(msg)

        history.append(
            EmIterationRecord(
                iteration=iteration,
                log_likelihood=float(total_ll),
                ll_delta=float(ll_delta),
                params=current.to_dict(),
                warnings=iter_warnings,
            )
        )

        # Emission sufficient statistics
        sum_gamma_u_pos = 0.0
        sum_gamma_u_obs = 0.0
        sum_gamma_k_neg = 0.0
        sum_gamma_k_obs = 0.0
        for t in range(packed.max_len):
            obs = packed.obs_by_t[t]
            if not np.any(obs):
                continue
            corr = packed.corr_by_t[t]
            g1 = gamma1_list[t][obs]
            g0 = 1.0 - g1
            y_obs = corr[obs]
            sum_gamma_u_obs += float(np.sum(g0))
            sum_gamma_u_pos += float(np.sum(g0[y_obs == 1]))
            sum_gamma_k_obs += float(np.sum(g1))
            sum_gamma_k_neg += float(np.sum(g1[y_obs == 0]))

        # Transition sufficient statistics for P(T) and P(F)
        sum_learn_num = 0.0
        sum_learn_den = 0.0
        pos_deltas: list[np.ndarray] = []
        pos_r: list[np.ndarray] = []
        pos_f: list[np.ndarray] = []

        p_t_cur = float(current.p_t)
        for t in range(packed.max_len - 1):
            xi_arr = xi_list[t]
            learn_m = learn_mask_list[t]
            phi = phi_list[t]
            dt = packed.delta_by_t[t + 1]

            xi00 = xi_arr[:, 0]
            xi01 = xi_arr[:, 1]
            xi10 = xi_arr[:, 2]
            xi11 = xi_arr[:, 3]

            # Exact posterior weight for path s_t=0 -> s'_t=1 -> s_{t+1}=0
            den_split = 1.0 - p_t_cur * phi
            w_split = np.where(
                learn_m & (den_split > config.min_denom),
                (p_t_cur * (1.0 - phi)) / np.where(den_split > config.min_denom, den_split, 1.0),
                0.0,
            )

            if np.any(learn_m):
                sum_learn_num += float(np.sum(xi01[learn_m] + xi00[learn_m] * w_split[learn_m]))
                sum_learn_den += float(np.sum(xi00[learn_m] + xi01[learn_m]))

            if config.fit_forget:
                pos_mask = dt > 0.0
                if np.any(pos_mask):
                    r_t = xi01[pos_mask] + xi11[pos_mask]
                    f_t = xi10[pos_mask] + xi00[pos_mask] * w_split[pos_mask]
                    pos_deltas.append(dt[pos_mask])
                    pos_r.append(r_t)
                    pos_f.append(f_t)

        new_l0 = float(np.mean(gamma1_list[0]))
        if sum_learn_den > config.min_denom:
            new_t = sum_learn_num / sum_learn_den
        else:
            new_t = current.p_t
            diagnostic_warnings.append(f"Zero P(T) opportunity denom at iter {iteration}")

        if sum_gamma_u_obs > config.min_denom:
            new_g = sum_gamma_u_pos / sum_gamma_u_obs
        else:
            new_g = current.p_g
            diagnostic_warnings.append(f"Zero P(G) denom at iter {iteration}")

        if sum_gamma_k_obs > config.min_denom:
            new_s = sum_gamma_k_neg / sum_gamma_k_obs
        else:
            new_s = current.p_s
            diagnostic_warnings.append(f"Zero P(S) denom at iter {iteration}")

        if config.fit_forget:
            if pos_deltas:
                new_f = _solve_forget_mstep(
                    np.concatenate(pos_deltas),
                    np.concatenate(pos_r),
                    np.concatenate(pos_f),
                    config,
                )
            else:
                new_f = float(current.p_f)
                diagnostic_warnings.append(f"No positive delta_days at iter {iteration}; P(F) unidentifiable")
        else:
            new_f = float(current.p_f)

        updated = clip_5params(
            Bkt5Params(p_l0=new_l0, p_t=new_t, p_g=new_g, p_s=new_s, p_f=new_f),
            config,
        )
        max_param_diff = max(
            abs(updated.p_l0 - current.p_l0),
            abs(updated.p_t - current.p_t),
            abs(updated.p_g - current.p_g),
            abs(updated.p_s - current.p_s),
            abs(updated.p_f - current.p_f),
        )
        if prev_ll is not None and abs(ll_delta) < config.tolerance and max_param_diff < config.tolerance:
            converged = True
            current = updated
            break

        prev_ll = total_ll
        current = updated

    final_ll, _, _, _, _, _ = batched_forward_backward_5param(
        packed,
        current,
        missing_label_transition=config.missing_label_transition,
    )
    chk = check_5param_constraints(
        current,
        fit_forget=config.fit_forget,
        boundary_threshold=config.boundary_warning_threshold,
    )
    if chk.reasons:
        diagnostic_warnings.extend(chk.reasons)

    return ForgetEmRunResult(
        init_index=init_index,
        init_params=clip_5params(init_params, config),
        final_params=current,
        converged=converged,
        iterations_run=len(history),
        final_log_likelihood=float(final_ll),
        ll_monotonic_violations=ll_monotonic_violations,
        is_valid_constraint=chk.is_valid,
        is_degenerate=chk.is_degenerate,
        boundary_warnings=chk.boundary_warnings,
        diagnostic_warnings=diagnostic_warnings,
        history=history,
    )


def fit_forget_bkt_em_multiseed(
    packed: PackedForgetSequences,
    config: ForgetEmConfig,
) -> ForgetEmMultiSeedResult:
    inits = generate_5param_initial_params_list(
        config.n_initializations,
        random_seed=config.random_seed,
        fit_forget=config.fit_forget,
        fixed_p_f=config.fixed_p_f,
    )
    all_runs: list[ForgetEmRunResult] = []
    for idx, init_p in enumerate(inits):
        all_runs.append(fit_forget_bkt_em_single(packed, init_p, config, init_index=idx))

    valid_runs = [r for r in all_runs if r.is_valid_constraint]
    deg_count = sum(1 for r in all_runs if r.is_degenerate)
    conv_count = sum(1 for r in all_runs if r.converged)

    best_run: ForgetEmRunResult | None = None
    if valid_runs:
        best_run = max(valid_runs, key=lambda r: (r.final_log_likelihood, -r.init_index))
    elif all_runs:
        best_run = max(all_runs, key=lambda r: (r.final_log_likelihood, -r.init_index))

    return ForgetEmMultiSeedResult(
        best_run=best_run,
        all_runs=all_runs,
        config=asdict(config),
        valid_run_count=len(valid_runs),
        degenerate_run_count=deg_count,
        converged_run_count=conv_count,
    )


def evaluate_5param_on_packed(
    packed: PackedForgetSequences,
    params: Bkt5Params,
    *,
    missing_label_transition: MissingLabelTransitionMode = "learn",
) -> dict[str, Any]:
    """
    Leakage-free pre-observation evaluation on observed labels in `packed`.
    """
    _, prior_list, _, _, _, _ = batched_forward_backward_5param(
        packed,
        params,
        missing_label_transition=missing_label_transition,
    )
    y_parts: list[np.ndarray] = []
    p_parts: list[np.ndarray] = []
    for t in range(packed.max_len):
        obs = packed.obs_by_t[t]
        if not np.any(obs):
            continue
        prior_t = prior_list[t][obs]
        p_pred_t = prior_t * (1.0 - float(params.p_s)) + (1.0 - prior_t) * float(params.p_g)
        y_t = packed.corr_by_t[t][obs]
        y_parts.append(y_t)
        p_parts.append(p_pred_t)

    y_all = np.concatenate(y_parts)
    p_all = np.concatenate(p_parts)
    return compute_binary_metrics(y_all, p_all)
