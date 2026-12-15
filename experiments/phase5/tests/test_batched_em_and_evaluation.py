from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from bkt.batched_em import (
    batched_forward_backward,
    fit_batched_bkt_em_single,
    pack_dataframe_for_bkt,
)
from bkt.em import fit_bkt_em_single, group_dataframe_to_sequences
from bkt.evaluation import compute_binary_metrics, predict_pre_observation_probs
from bkt.forward_backward import forward_backward_sequence
from bkt.schemas import Bkt4Params, EmConfig


def _mixed_df() -> pd.DataFrame:
    return pd.DataFrame(
        [
            {"student_id": 2, "skill_id": 10, "student_interaction_index": 1, "correct": 1, "label_observed": True},
            {"student_id": 2, "skill_id": 10, "student_interaction_index": 2, "correct": pd.NA, "label_observed": False},
            {"student_id": 2, "skill_id": 10, "student_interaction_index": 3, "correct": 0, "label_observed": True},
            {"student_id": 2, "skill_id": 10, "student_interaction_index": 4, "correct": 1, "label_observed": True},
            {"student_id": 1, "skill_id": 20, "student_interaction_index": 1, "correct": 0, "label_observed": True},
            {"student_id": 1, "skill_id": 10, "student_interaction_index": 2, "correct": 1, "label_observed": True},
            {"student_id": 1, "skill_id": 10, "student_interaction_index": 3, "correct": pd.NA, "label_observed": False},
            {"student_id": 1, "skill_id": 10, "student_interaction_index": 4, "correct": 1, "label_observed": True},
            {"student_id": 3, "skill_id": 30, "student_interaction_index": 1, "correct": 0, "label_observed": True},
        ]
    )


@pytest.mark.parametrize("mode", ["learn", "no_learn"])
def test_batched_em_matches_stage3_per_sequence_em_exact(mode: str) -> None:
    df = _mixed_df()
    seqs = group_dataframe_to_sequences(df)
    packed = pack_dataframe_for_bkt(df, missing_label_transition=mode)  # type: ignore[arg-type]

    params = Bkt4Params(0.28, 0.17, 0.21, 0.11)
    # 1. Exact LL & pre-observation mastery equivalence
    batched_ll, *_ = batched_forward_backward(packed, params)
    ref_ll = sum(
        forward_backward_sequence(s, params, missing_label_transition=mode).log_likelihood  # type: ignore[arg-type]
        for s in seqs
    )
    assert batched_ll == pytest.approx(ref_ll, abs=1e-12)

    # 2. Exact EM run equivalence across 15 iterations
    cfg = EmConfig(missing_label_transition=mode, max_iterations=15, tolerance=1e-9)  # type: ignore[arg-type]
    init = Bkt4Params(0.30, 0.20, 0.20, 0.10)
    res_stage3 = fit_bkt_em_single(seqs, init, cfg)
    res_batched, _ = fit_batched_bkt_em_single(packed, init, cfg)

    assert res_batched.iterations_run == res_stage3.iterations_run
    assert res_batched.final_log_likelihood == pytest.approx(res_stage3.final_log_likelihood, abs=1e-12)
    assert res_batched.final_params.to_dict() == pytest.approx(res_stage3.final_params.to_dict(), abs=1e-12)


def test_pre_observation_predictions_have_zero_future_leakage() -> None:
    df_orig = _mixed_df()
    df_flipped = df_orig.copy()
    # Flip the LAST observation of student 2, skill 10 (row index 3) from 1 -> 0
    df_flipped.loc[3, "correct"] = 0

    params = Bkt4Params(0.25, 0.15, 0.25, 0.10)
    packed_orig = pack_dataframe_for_bkt(df_orig, missing_label_transition="learn")
    packed_flip = pack_dataframe_for_bkt(df_flipped, missing_label_transition="learn")

    prior_orig, pred_orig = predict_pre_observation_probs(packed_orig, params)
    prior_flip, pred_flip = predict_pre_observation_probs(packed_flip, params)

    # Prediction at row index 3 itself (and all earlier rows 0, 1, 2) must be 100% invariant to flipping row 3!
    np.testing.assert_allclose(prior_orig[:4], prior_flip[:4], atol=1e-15)
    np.testing.assert_allclose(pred_orig[:4], pred_flip[:4], atol=1e-15)


def test_binary_metrics_nll_brier_auc_ece() -> None:
    y = np.array([1, 0, 1, 1, 0, 0, 1, 0])
    p = np.array([0.85, 0.20, 0.70, 0.60, 0.30, 0.15, 0.90, 0.40])
    m = compute_binary_metrics(y, p)
    assert m["n_evaluated"] == 8
    assert m["nll"] > 0.0
    assert m["brier_score"] < 0.15
    assert m["accuracy"] == 1.0
    assert m["roc_auc"] == 1.0
    assert 0.0 <= m["ece"] <= 1.0
    assert len(m["reliability_bins"]) == 10
