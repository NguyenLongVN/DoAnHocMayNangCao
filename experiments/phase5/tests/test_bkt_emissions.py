from __future__ import annotations

import sys
from pathlib import Path

import pytest

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from bkt.emissions import compute_emission_probs, should_apply_learning_transition
from bkt.schemas import Bkt4Params


def test_bkt_emissions_correct_incorrect_and_missing() -> None:
    p = Bkt4Params(p_l0=0.25, p_t=0.15, p_g=0.20, p_s=0.10)

    assert compute_emission_probs(True, 1, p) == pytest.approx((0.20, 0.90))
    assert compute_emission_probs(True, 0, p) == pytest.approx((0.80, 0.10))

    # Unlabeled observation must return (1.0, 1.0) — NOT treated as incorrect (0.80, 0.10)
    e_u_miss, e_k_miss = compute_emission_probs(False, None, p)
    assert e_u_miss == 1.0
    assert e_k_miss == 1.0
    assert (e_u_miss, e_k_miss) != compute_emission_probs(True, 0, p)

    # Observed with invalid correct fails cleanly
    with pytest.raises(ValueError):
        compute_emission_probs(True, -1, p)


def test_missing_label_transition_modes() -> None:
    assert should_apply_learning_transition(True, "learn") is True
    assert should_apply_learning_transition(True, "no_learn") is True
    assert should_apply_learning_transition(False, "learn") is True
    assert should_apply_learning_transition(False, "no_learn") is False
