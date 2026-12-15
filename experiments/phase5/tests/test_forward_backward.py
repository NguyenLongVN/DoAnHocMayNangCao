from __future__ import annotations

import itertools
import math
import sys
from pathlib import Path

import numpy as np
import pytest

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from bkt.emissions import compute_emission_probs, should_apply_learning_transition
from bkt.forward_backward import forward_backward_sequence
from bkt.schemas import Bkt4Params, MissingLabelTransitionMode, SequenceData


def _brute_force_hmm(
    seq: SequenceData,
    params: Bkt4Params,
    mode: MissingLabelTransitionMode,
) -> tuple[float, np.ndarray, np.ndarray]:
    """Exact O(2^T) enumeration over all hidden K/U state paths for independent verification."""
    t_len = len(seq.student_interaction_index)
    gamma_joint = np.zeros((t_len, 2), dtype=np.float64)
    xi_joint = np.zeros((max(0, t_len - 1), 2, 2), dtype=np.float64)
    total_prob = 0.0

    for path in itertools.product((0, 1), repeat=t_len):
        prob = (1.0 - params.p_l0) if path[0] == 0 else params.p_l0
        for t in range(t_len):
            obs = bool(seq.label_observed[t])
            c = int(seq.correct[t]) if obs else None
            e_u, e_k = compute_emission_probs(obs, c, params)
            prob *= e_u if path[t] == 0 else e_k

            if t < t_len - 1:
                learn = should_apply_learning_transition(obs, mode)
                s, s_next = path[t], path[t + 1]
                if learn:
                    if s == 0 and s_next == 0:
                        prob *= (1.0 - params.p_t)
                    elif s == 0 and s_next == 1:
                        prob *= params.p_t
                    elif s == 1 and s_next == 0:
                        prob *= 0.0
                    else:
                        prob *= 1.0
                else:
                    prob *= 1.0 if s == s_next else 0.0

        total_prob += prob
        for t in range(t_len):
            gamma_joint[t, path[t]] += prob
        for t in range(t_len - 1):
            xi_joint[t, path[t], path[t + 1]] += prob

    return math.log(total_prob), gamma_joint / total_prob, xi_joint / total_prob


@pytest.mark.parametrize(
    "corr,obs,mode",
    [
        ([1], [True], "learn"),
        ([0], [True], "learn"),
        ([-1], [False], "learn"),
        ([1, 1, 1, 1], [True, True, True, True], "learn"),
        ([0, 0, 0, 0], [True, True, True, True], "learn"),
        ([0, 1, 0, 1, 1], [True, True, True, True, True], "learn"),
        ([0, -1, -1, 1, 1], [True, False, False, True, True], "learn"),
        ([0, -1, -1, 1, 1], [True, False, False, True, True], "no_learn"),
    ],
)
def test_forward_backward_matches_exact_bruteforce_hmm(
    corr: list[int],
    obs: list[bool],
    mode: MissingLabelTransitionMode,
) -> None:
    p = Bkt4Params(p_l0=0.25, p_t=0.18, p_g=0.22, p_s=0.11)
    seq = SequenceData(
        student_id=1,
        skill_id=10,
        student_interaction_index=np.arange(1, len(corr) + 1, dtype=np.int64),
        correct=np.array(corr, dtype=np.int8),
        label_observed=np.array(obs, dtype=np.bool_),
    )
    fb = forward_backward_sequence(seq, p, missing_label_transition=mode)
    bf_ll, bf_gamma, bf_xi = _brute_force_hmm(seq, p, mode)

    assert fb.log_likelihood == pytest.approx(bf_ll, abs=1e-12)
    np.testing.assert_allclose(fb.gamma, bf_gamma, atol=1e-12)
    if len(corr) > 1:
        np.testing.assert_allclose(fb.xi, bf_xi, atol=1e-12)
    assert np.all(fb.gamma >= 0.0)
    np.testing.assert_allclose(fb.gamma.sum(axis=1), 1.0, atol=1e-12)
    # Single unlabeled observation contributes 0.0 to log-likelihood
    if obs == [False]:
        assert fb.log_likelihood == pytest.approx(0.0, abs=1e-12)


def test_long_sequence_underflow_free() -> None:
    p = Bkt4Params(p_l0=0.20, p_t=0.10, p_g=0.25, p_s=0.10)
    rng = np.random.default_rng(7)
    t_len = 600
    obs = rng.random(t_len) > 0.15
    corr = np.where(obs, rng.integers(0, 2, size=t_len), -1).astype(np.int8)
    seq = SequenceData(1, 1, np.arange(1, t_len + 1, dtype=np.int64), corr, obs)

    fb = forward_backward_sequence(seq, p, missing_label_transition="learn")
    assert math.isfinite(fb.log_likelihood)
    assert np.all(np.isfinite(fb.gamma))
    assert np.all(np.isfinite(fb.xi))
    np.testing.assert_allclose(fb.gamma.sum(axis=1), 1.0, atol=1e-12)
