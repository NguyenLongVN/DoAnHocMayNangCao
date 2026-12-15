from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from bkt.emissions import compute_emission_probs, should_apply_learning_transition
from bkt.schemas import Bkt4Params, MissingLabelTransitionMode, SequenceData


@dataclass(frozen=True)
class SequenceForwardBackwardResult:
    """
    Forward-Backward outputs for one independent (student_id, skill_id) sequence.
    State 0 = U (Unlearned), State 1 = K (Known).
    - `prior_mastery`: P(K_t | y_{0..t-1}) BEFORE observing/updating interaction t (leakage-free prediction).
    - `gamma`: shape (T, 2), posterior P(s_t | y_{0..T-1}).
    - `xi`: shape (T-1, 2, 2), posterior P(s_t, s_{t+1} | y_{0..T-1}).
    - `learn_opportunity_mask`: bool shape (T-1,), True if transition t->t+1 applied P(T).
    - `log_likelihood`: log P(y_{0..T-1}); unlabeled observations contribute 0.0 to LL.
    """

    log_likelihood: float
    prior_mastery: np.ndarray
    gamma: np.ndarray
    xi: np.ndarray
    learn_opportunity_mask: np.ndarray
    scaling_factors: np.ndarray


def forward_backward_sequence(
    seq: SequenceData,
    params: Bkt4Params,
    *,
    missing_label_transition: MissingLabelTransitionMode = "learn",
) -> SequenceForwardBackwardResult:
    """
    Scaled Forward-Backward for 2-state BKT HMM supporting missing emission observations.
    Uses per-step scaling c_t = P(y_t | y_{0..t-1}) so alpha/beta remain O(1) without underflow.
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
    trans_learn = np.array([[1.0 - p_t, p_t], [0.0, 1.0]], dtype=np.float64)
    trans_frozen = np.eye(2, dtype=np.float64)

    for t in range(t_len):
        obs_flag = bool(seq.label_observed[t])
        corr_val = int(seq.correct[t]) if obs_flag else None
        e_u, e_k = compute_emission_probs(obs_flag, corr_val, params)
        emissions[t, 0] = e_u
        emissions[t, 1] = e_k
        if t < t_len - 1:
            learn_mask[t] = should_apply_learning_transition(obs_flag, missing_label_transition)

    # Forward pass
    pred = np.array([1.0 - p_l0, p_l0], dtype=np.float64)
    prior_mastery[0] = pred[1]
    unnorm_0 = pred * emissions[0]
    c0 = float(unnorm_0[0] + unnorm_0[1])
    if not math.isfinite(c0) or c0 <= 0.0:
        raise FloatingPointError(f"Invalid scaling constant c0={c0} at t=0.")
    c[0] = c0
    alpha[0] = unnorm_0 / c0

    for t in range(1, t_len):
        trans = trans_learn if learn_mask[t - 1] else trans_frozen
        pred = alpha[t - 1] @ trans
        prior_mastery[t] = float(pred[1])
        unnorm_t = pred * emissions[t]
        ct = float(unnorm_t[0] + unnorm_t[1])
        if not math.isfinite(ct) or ct <= 0.0:
            raise FloatingPointError(f"Invalid scaling constant c_t={ct} at t={t}.")
        c[t] = ct
        alpha[t] = unnorm_t / ct

    log_likelihood = float(np.sum(np.log(c)))

    # Backward pass using exact Rabiner scaling divisor c[t+1]
    for t in range(t_len - 2, -1, -1):
        trans = trans_learn if learn_mask[t] else trans_frozen
        weighted_next = emissions[t + 1] * beta[t + 1]
        beta[t] = (trans @ weighted_next) / c[t + 1]

    # Posterior state probabilities gamma_t(s)
    gamma = alpha * beta
    gamma_sums = gamma.sum(axis=1, keepdims=True)
    gamma = np.divide(gamma, gamma_sums, out=np.full_like(gamma, 0.5), where=gamma_sums > 0.0)

    # Posterior transition probabilities xi_t(s, s')
    xi = np.zeros((max(0, t_len - 1), 2, 2), dtype=np.float64)
    for t in range(t_len - 1):
        trans = trans_learn if learn_mask[t] else trans_frozen
        mat = np.outer(alpha[t], emissions[t + 1] * beta[t + 1]) * trans / c[t + 1]
        mat_sum = float(mat.sum())
        if mat_sum > 0.0:
            mat = mat / mat_sum
        xi[t] = mat

    return SequenceForwardBackwardResult(
        log_likelihood=log_likelihood,
        prior_mastery=prior_mastery,
        gamma=gamma,
        xi=xi,
        learn_opportunity_mask=learn_mask,
        scaling_factors=c,
    )
