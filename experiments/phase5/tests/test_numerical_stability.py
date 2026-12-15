from __future__ import annotations

import math
import sys
from pathlib import Path

import numpy as np

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from bkt.em import fit_bkt_em_single
from bkt.forward_backward import forward_backward_sequence
from bkt.schemas import Bkt4Params, EmConfig, SequenceData


def test_numerical_stability_extreme_lengths_and_tiny_probabilities() -> None:
    tiny_params = Bkt4Params(p_l0=1e-5, p_t=1e-5, p_g=1e-5, p_s=1e-5)
    t_len = 2500
    rng = np.random.default_rng(99)
    obs = rng.random(t_len) > 0.10
    corr = np.where(obs, rng.integers(0, 2, size=t_len), -1).astype(np.int8)
    seq = SequenceData(1, 1, np.arange(1, t_len + 1, dtype=np.int64), corr, obs)

    fb = forward_backward_sequence(seq, tiny_params, missing_label_transition="learn")
    assert math.isfinite(fb.log_likelihood)
    assert not np.isnan(fb.gamma).any()
    assert not np.isinf(fb.gamma).any()
    assert np.all(fb.gamma >= 0.0)
    assert not np.isnan(fb.xi).any()
    assert not np.isinf(fb.xi).any()
    assert np.all(fb.xi >= 0.0)
    np.testing.assert_allclose(fb.gamma.sum(axis=1), 1.0, atol=1e-10)

    run = fit_bkt_em_single(
        [seq],
        tiny_params,
        EmConfig(max_iterations=10, eps=1e-6),
    )
    assert math.isfinite(run.final_log_likelihood)
    for val in run.final_params.to_dict().values():
        assert math.isfinite(val)
        assert 0.0 < val < 1.0
