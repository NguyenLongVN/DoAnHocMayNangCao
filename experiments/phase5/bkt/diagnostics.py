from __future__ import annotations

from typing import Sequence

import numpy as np

from bkt.em import fit_bkt_em_multiseed
from bkt.schemas import (
    Bkt4Params,
    EmConfig,
    MissingLabelTransitionMode,
    SequenceData,
)


def generate_synthetic_bkt_sequences(
    ground_truth: Bkt4Params,
    *,
    n_students: int = 300,
    seq_len: int = 12,
    missing_rate: float = 0.0,
    missing_transition_mode: MissingLabelTransitionMode = "learn",
    seed: int = 42,
) -> list[SequenceData]:
    """
    Generate synthetic 4-parameter BKT sequences with exact known ground truth
    and optional masked missing emissions (`label_observed=False`, `correct=-1`).
    """
    rng = np.random.default_rng(seed)
    sequences: list[SequenceData] = []

    for stu in range(1, n_students + 1):
        mastered = bool(rng.random() < ground_truth.p_l0)
        obs_flags = np.ones(seq_len, dtype=np.bool_)
        if missing_rate > 0.0:
            obs_flags = rng.random(seq_len) >= missing_rate

        correct_arr = np.full(seq_len, -1, dtype=np.int8)
        for t in range(seq_len):
            if obs_flags[t]:
                p_corr = (1.0 - ground_truth.p_s) if mastered else ground_truth.p_g
                correct_arr[t] = 1 if rng.random() < p_corr else 0

            triggers_learn = bool(obs_flags[t]) or (missing_transition_mode == "learn")
            if not mastered and triggers_learn:
                mastered = bool(rng.random() < ground_truth.p_t)

        sequences.append(
            SequenceData(
                student_id=stu,
                skill_id=1,
                student_interaction_index=np.arange(1, seq_len + 1, dtype=np.int64),
                correct=correct_arr,
                label_observed=obs_flags,
            )
        )
    return sequences


def evaluate_synthetic_recovery(
    ground_truth: Bkt4Params,
    *,
    n_students: int = 400,
    seq_len: int = 15,
    missing_rate: float = 0.0,
    missing_transition_mode: MissingLabelTransitionMode = "learn",
    data_seed: int = 101,
    em_seed: int = 42,
    n_initializations: int = 5,
    max_iterations: int = 120,
) -> dict:
    seqs = generate_synthetic_bkt_sequences(
        ground_truth,
        n_students=n_students,
        seq_len=seq_len,
        missing_rate=missing_rate,
        missing_transition_mode=missing_transition_mode,
        seed=data_seed,
    )
    cfg = EmConfig(
        missing_label_transition=missing_transition_mode,
        max_iterations=max_iterations,
        tolerance=1e-6,
        random_seed=em_seed,
        n_initializations=n_initializations,
    )
    res = fit_bkt_em_multiseed(seqs, cfg)
    assert res.best_run is not None
    est = res.best_run.final_params
    gt = ground_truth.to_dict()
    est_dict = est.to_dict()
    abs_err = {k: abs(est_dict[k] - gt[k]) for k in gt}
    return {
        "ground_truth": gt,
        "estimated": est_dict,
        "absolute_error": abs_err,
        "max_abs_error": max(abs_err.values()),
        "n_students": n_students,
        "seq_len": seq_len,
        "missing_rate": missing_rate,
        "missing_transition_mode": missing_transition_mode,
        "converged_runs": res.converged_run_count,
        "valid_runs": res.valid_run_count,
        "degenerate_runs": res.degenerate_run_count,
        "best_log_likelihood": res.best_run.final_log_likelihood,
        "best_iterations": res.best_run.iterations_run,
        "ll_monotonic_violations": res.best_run.ll_monotonic_violations,
        "boundary_warnings": res.best_run.boundary_warnings,
    }


def mask_sequences_missing(
    sequences: Sequence[SequenceData],
    mask_positions: dict[int, set[int]],
) -> list[SequenceData]:
    """Deterministically hide selected observation indices (for paired missing-label tests)."""
    masked: list[SequenceData] = []
    for seq in sequences:
        hide_set = mask_positions.get(seq.student_id, set())
        obs_flags = seq.label_observed.copy()
        corr = seq.correct.copy()
        for pos in hide_set:
            if 0 <= pos < len(obs_flags):
                obs_flags[pos] = False
                corr[pos] = -1
        masked.append(
            SequenceData(
                student_id=seq.student_id,
                skill_id=seq.skill_id,
                student_interaction_index=seq.student_interaction_index.copy(),
                correct=corr,
                label_observed=obs_flags,
            )
        )
    return masked
