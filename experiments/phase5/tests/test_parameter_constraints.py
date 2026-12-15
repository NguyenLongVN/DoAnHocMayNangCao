from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from bkt.constraints import check_parameter_constraints
from bkt.em import fit_bkt_em_multiseed, fit_bkt_em_single
from bkt.schemas import Bkt4Params, EmConfig, SequenceData


def test_parameter_constraint_checks_valid_boundary_and_degenerate() -> None:
    ok = check_parameter_constraints(Bkt4Params(0.25, 0.15, 0.25, 0.10))
    assert ok.is_valid is True
    assert ok.is_degenerate is False
    assert ok.boundary_warnings == []

    bound = check_parameter_constraints(Bkt4Params(0.25, 1e-6, 0.25, 0.10))
    assert bound.is_valid is True
    assert len(bound.boundary_warnings) >= 1

    # Label switching: p_g + p_s >= 1.0
    deg = check_parameter_constraints(Bkt4Params(0.25, 0.15, 0.70, 0.35))
    assert deg.identifiable_gs_sum_lt_1 is False
    assert deg.is_valid is False
    assert deg.is_degenerate is True


def test_em_zero_denominator_guard_and_single_obs_sequences() -> None:
    # Only single-observation sequences -> zero learning transition opportunities -> must NOT divide by zero
    seqs_single = [
        SequenceData(stu, 1, np.array([1], dtype=np.int64), np.array([stu % 2], dtype=np.int8), np.array([True]))
        for stu in range(1, 21)
    ]
    cfg = EmConfig(max_iterations=10, n_initializations=2)
    run = fit_bkt_em_single(seqs_single, Bkt4Params(0.3, 0.2, 0.2, 0.1), cfg)
    assert any("ZERO_DENOM_P_T" in w for w in run.diagnostic_warnings)
    assert 0.0 < run.final_params.p_l0 < 1.0
    assert 0.0 < run.final_params.p_t < 1.0

    # All unlabeled sequence -> zero G/S denominator -> must NOT divide by zero
    seqs_all_missing = [
        SequenceData(1, 1, np.array([1, 2], dtype=np.int64), np.array([-1, -1], dtype=np.int8), np.array([False, False]))
    ]
    run_miss = fit_bkt_em_single(seqs_all_missing, Bkt4Params(0.3, 0.2, 0.2, 0.1), cfg)
    assert any("ZERO_DENOM_P_G" in w for w in run_miss.diagnostic_warnings)
    assert any("ZERO_DENOM_P_S" in w for w in run_miss.diagnostic_warnings)


def test_multiseed_excludes_degenerate_label_switched_init_when_valid_exists() -> None:
    from bkt.diagnostics import generate_synthetic_bkt_sequences

    # 1. Pure unstructured coin flips -> no valid non-degenerate model exists (both degenerate)
    rng = np.random.default_rng(12)
    coin_seqs = [
        SequenceData(
            stu,
            1,
            np.arange(1, 7, dtype=np.int64),
            rng.integers(0, 2, size=6, dtype=np.int8),
            np.ones(6, dtype=np.bool_),
        )
        for stu in range(1, 41)
    ]
    inits = [
        Bkt4Params(0.25, 0.15, 0.80, 0.70),
        Bkt4Params(0.25, 0.15, 0.20, 0.10),
    ]
    ms_coin = fit_bkt_em_multiseed(coin_seqs, EmConfig(max_iterations=25), initial_params_list=inits)
    assert ms_coin.degenerate_run_count == 2
    assert ms_coin.best_run is None

    # 2. Structured BKT data -> label-switched init stays degenerate while valid init recovers valid model
    bkt_seqs = generate_synthetic_bkt_sequences(
        Bkt4Params(0.25, 0.20, 0.20, 0.10),
        n_students=120,
        seq_len=10,
        seed=12,
    )
    ms_valid = fit_bkt_em_multiseed(bkt_seqs, EmConfig(max_iterations=40), initial_params_list=inits)
    assert ms_valid.all_runs[0].is_degenerate is True
    assert ms_valid.valid_run_count == 1
    assert ms_valid.best_run is not None
    assert ms_valid.best_run.init_index == 1
    assert ms_valid.best_run.is_valid_constraint is True
    assert ms_valid.best_run.final_params.p_g + ms_valid.best_run.final_params.p_s < 1.0
