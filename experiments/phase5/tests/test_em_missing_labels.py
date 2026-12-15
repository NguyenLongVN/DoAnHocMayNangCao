from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from bkt.diagnostics import evaluate_synthetic_recovery, generate_synthetic_bkt_sequences
from bkt.em import fit_bkt_em_single, group_dataframe_to_sequences
from bkt.forward_backward import forward_backward_sequence
from bkt.schemas import Bkt4Params, EmConfig, SequenceData


def test_unlabeled_learn_vs_no_learn_vs_deleted_behavior() -> None:
    p = Bkt4Params(p_l0=0.25, p_t=0.20, p_g=0.20, p_s=0.10)
    seq_with_unlabeled = SequenceData(
        student_id=1,
        skill_id=5,
        student_interaction_index=np.array([1, 2, 3, 4], dtype=np.int64),
        correct=np.array([0, -1, -1, 1], dtype=np.int8),
        label_observed=np.array([True, False, False, True], dtype=np.bool_),
    )
    seq_deleted = SequenceData(
        student_id=1,
        skill_id=5,
        student_interaction_index=np.array([1, 4], dtype=np.int64),
        correct=np.array([0, 1], dtype=np.int8),
        label_observed=np.array([True, True], dtype=np.bool_),
    )

    fb_learn = forward_backward_sequence(seq_with_unlabeled, p, missing_label_transition="learn")
    fb_no_learn = forward_backward_sequence(seq_with_unlabeled, p, missing_label_transition="no_learn")
    fb_deleted = forward_backward_sequence(seq_deleted, p, missing_label_transition="learn")

    # No-learn preserves mastery across steps 2 & 3 identical to naive deletion,
    # whereas "learn" applies P(T) across unlabeled opportunities and increases prior mastery!
    assert fb_learn.prior_mastery[3] > fb_no_learn.prior_mastery[3]
    assert fb_no_learn.prior_mastery[3] == pytest.approx(fb_deleted.prior_mastery[1], abs=1e-12)
    assert fb_learn.log_likelihood != pytest.approx(fb_deleted.log_likelihood, abs=1e-5)

    # Unlabeled step t=1, 2 contribute 0 to log-likelihood (scaling factor c == 1.0)
    assert fb_learn.scaling_factors[1] == pytest.approx(1.0, abs=1e-12)
    assert fb_learn.scaling_factors[2] == pytest.approx(1.0, abs=1e-12)


def test_missing_labels_excluded_from_guess_slip_m_step() -> None:
    # Two sequences identical on labeled steps; seq_b adds an unlabeled step that must NOT pollute G/S counts.
    seq_a = SequenceData(
        student_id=1,
        skill_id=1,
        student_interaction_index=np.array([1, 2], dtype=np.int64),
        correct=np.array([1, 0], dtype=np.int8),
        label_observed=np.array([True, True], dtype=np.bool_),
    )
    seq_b = SequenceData(
        student_id=1,
        skill_id=1,
        student_interaction_index=np.array([1, 2, 3], dtype=np.int64),
        correct=np.array([1, -1, 0], dtype=np.int8),
        label_observed=np.array([True, False, True], dtype=np.bool_),
    )
    cfg_no_learn = EmConfig(missing_label_transition="no_learn", max_iterations=1)
    init = Bkt4Params(0.30, 0.20, 0.20, 0.10)
    r_a = fit_bkt_em_single([seq_a], init, cfg_no_learn)
    r_b = fit_bkt_em_single([seq_b], init, cfg_no_learn)

    # Under no_learn, inserting an unlabeled step does not change L0, T, G, S M-step at all!
    assert r_b.final_params.to_dict() == pytest.approx(r_a.final_params.to_dict(), abs=1e-12)


def test_synthetic_parameter_recovery_with_missing_labels() -> None:
    gt = Bkt4Params(p_l0=0.25, p_t=0.15, p_g=0.20, p_s=0.10)
    res_full = evaluate_synthetic_recovery(
        gt, n_students=800, seq_len=15, missing_rate=0.0, missing_transition_mode="learn", data_seed=101
    )
    res_miss = evaluate_synthetic_recovery(
        gt, n_students=800, seq_len=15, missing_rate=0.20, missing_transition_mode="learn", data_seed=101
    )
    assert res_full["max_abs_error"] < 0.04
    assert res_miss["max_abs_error"] < 0.05


def test_group_dataframe_isolates_skills_independently() -> None:
    df = pd.DataFrame(
        [
            {"student_id": 1, "skill_id": 10, "student_interaction_index": 1, "correct": 1, "label_observed": True},
            {"student_id": 1, "skill_id": 20, "student_interaction_index": 2, "correct": pd.NA, "label_observed": False},
            {"student_id": 1, "skill_id": 10, "student_interaction_index": 3, "correct": 0, "label_observed": True},
        ]
    )
    seqs = group_dataframe_to_sequences(df)
    assert len(seqs) == 2
    assert seqs[0].skill_id == 10
    assert seqs[0].student_interaction_index.tolist() == [1, 3]
    assert seqs[0].correct.tolist() == [1, 0]
    assert seqs[1].skill_id == 20
    assert seqs[1].label_observed.tolist() == [False]
