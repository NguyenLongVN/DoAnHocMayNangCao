from __future__ import annotations

import math
from dataclasses import asdict
from typing import Sequence

import numpy as np
import pandas as pd

from bkt.constraints import check_parameter_constraints, clip_params, clip_probability
from bkt.forward_backward import forward_backward_sequence
from bkt.initialization import generate_initial_params_list
from bkt.schemas import (
    Bkt4Params,
    EmConfig,
    EmIterationRecord,
    EmMultiSeedResult,
    EmRunResult,
    SequenceData,
)


def group_dataframe_to_sequences(df: pd.DataFrame) -> list[SequenceData]:
    """
    Convert a Stage 2 Timeline DataFrame into independent `(student_id, skill_id)`
    sequences sorted strictly by `student_interaction_index`.
    Never mixes different skills of a student into the same sequence.
    """
    required = ("student_id", "skill_id", "student_interaction_index", "correct", "label_observed")
    missing = [c for c in required if c not in df.columns]
    if missing:
        raise ValueError(f"Missing required columns for BKT sequence grouping: {missing}")

    if len(df) == 0:
        return []

    ordered = df.sort_values(
        ["student_id", "skill_id", "student_interaction_index"],
        kind="mergesort",
    )
    sequences: list[SequenceData] = []
    for (sid, kid), grp in ordered.groupby(["student_id", "skill_id"], sort=True):
        obs_arr = grp["label_observed"].to_numpy(dtype=np.bool_)
        corr_raw = grp["correct"].to_numpy()
        corr_int = np.full(len(grp), -1, dtype=np.int8)
        if np.any(obs_arr):
            corr_int[obs_arr] = grp.loc[obs_arr, "correct"].to_numpy(dtype=np.int8)

        sequences.append(
            SequenceData(
                student_id=int(sid),
                skill_id=int(kid),
                student_interaction_index=grp["student_interaction_index"].to_numpy(dtype=np.int64),
                correct=corr_int,
                label_observed=obs_arr,
            )
        )
    return sequences


def evaluate_total_log_likelihood(
    sequences: Sequence[SequenceData],
    params: Bkt4Params,
    config: EmConfig,
) -> float:
    total_ll = 0.0
    for seq in sequences:
        fb = forward_backward_sequence(
            seq,
            params,
            missing_label_transition=config.missing_label_transition,
        )
        total_ll += fb.log_likelihood
    return float(total_ll)


def fit_bkt_em_single(
    sequences: Sequence[SequenceData],
    init_params: Bkt4Params,
    config: EmConfig,
    *,
    init_index: int = 0,
) -> EmRunResult:
    """
    Fit 4-parameter BKT via Baum-Welch EM on independent `(student_id, skill_id)` sequences,
    properly ignoring unlabeled observations in emission statistics and supporting configurable
    `missing_label_transition` (`learn` vs `no_learn`).
    """
    if not sequences:
        raise ValueError("Cannot run EM on an empty sequence list.")

    current = clip_params(init_params, config.eps)
    history: list[EmIterationRecord] = []
    diagnostic_warnings: list[str] = []
    ll_monotonic_violations = 0
    prev_ll: float | None = None
    converged = False

    for iteration in range(1, config.max_iterations + 1):
        iter_warnings: list[str] = []
        total_ll = 0.0

        sum_gamma0_k = 0.0
        count_seq = 0
        sum_xi_uk = 0.0
        sum_denom_t = 0.0
        sum_gamma_u_pos = 0.0
        sum_gamma_u_obs = 0.0
        sum_gamma_k_neg = 0.0
        sum_gamma_k_obs = 0.0

        for seq in sequences:
            fb = forward_backward_sequence(
                seq,
                current,
                missing_label_transition=config.missing_label_transition,
            )
            total_ll += fb.log_likelihood
            sum_gamma0_k += float(fb.gamma[0, 1])
            count_seq += 1

            t_len = len(seq.student_interaction_index)
            if t_len > 1:
                opp = fb.learn_opportunity_mask
                if np.any(opp):
                    sum_xi_uk += float(np.sum(fb.xi[opp, 0, 1]))
                    sum_denom_t += float(np.sum(fb.xi[opp, 0, 0] + fb.xi[opp, 0, 1]))

            obs_mask = seq.label_observed
            if np.any(obs_mask):
                y_obs = seq.correct[obs_mask]
                gamma_obs = fb.gamma[obs_mask]
                sum_gamma_u_obs += float(np.sum(gamma_obs[:, 0]))
                sum_gamma_u_pos += float(np.sum(gamma_obs[y_obs == 1, 0]))
                sum_gamma_k_obs += float(np.sum(gamma_obs[:, 1]))
                sum_gamma_k_neg += float(np.sum(gamma_obs[y_obs == 0, 1]))

        if not math.isfinite(total_ll):
            raise FloatingPointError(f"Non-finite total log-likelihood at iteration {iteration}: {total_ll}")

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

        if prev_ll is not None and abs(ll_delta) < config.tolerance:
            converged = True
            prev_ll = total_ll
            break

        prev_ll = total_ll

        # M-step parameter updates with zero-denominator protection
        new_l0 = clip_probability(sum_gamma0_k / count_seq, config.eps)

        if sum_denom_t > config.min_denom:
            new_t = clip_probability(sum_xi_uk / sum_denom_t, config.eps)
        else:
            new_t = current.p_t
            w = f"ZERO_DENOM_P_T at iter {iteration}"
            if w not in diagnostic_warnings:
                diagnostic_warnings.append(w)

        if sum_gamma_u_obs > config.min_denom:
            new_g = clip_probability(sum_gamma_u_pos / sum_gamma_u_obs, config.eps)
        else:
            new_g = current.p_g
            w = f"ZERO_DENOM_P_G at iter {iteration}"
            if w not in diagnostic_warnings:
                diagnostic_warnings.append(w)

        if sum_gamma_k_obs > config.min_denom:
            new_s = clip_probability(sum_gamma_k_neg / sum_gamma_k_obs, config.eps)
        else:
            new_s = current.p_s
            w = f"ZERO_DENOM_P_S at iter {iteration}"
            if w not in diagnostic_warnings:
                diagnostic_warnings.append(w)

        current = Bkt4Params(p_l0=new_l0, p_t=new_t, p_g=new_g, p_s=new_s)

    if not converged:
        # Evaluate final updated parameter likelihood cleanly
        final_ll = evaluate_total_log_likelihood(sequences, current, config)
    else:
        final_ll = float(prev_ll) if prev_ll is not None else evaluate_total_log_likelihood(sequences, current, config)

    constraint_check = check_parameter_constraints(
        current,
        boundary_threshold=config.boundary_warning_threshold,
    )
    if constraint_check.reasons:
        diagnostic_warnings.extend(constraint_check.reasons)

    return EmRunResult(
        init_index=init_index,
        init_params=init_params,
        final_params=current,
        converged=converged,
        iterations_run=len(history),
        final_log_likelihood=float(final_ll),
        ll_monotonic_violations=ll_monotonic_violations,
        is_valid_constraint=constraint_check.is_valid,
        is_degenerate=constraint_check.is_degenerate,
        boundary_warnings=constraint_check.boundary_warnings,
        diagnostic_warnings=diagnostic_warnings,
        history=history,
    )


def fit_bkt_em_multiseed(
    sequences: Sequence[SequenceData],
    config: EmConfig,
    *,
    initial_params_list: Sequence[Bkt4Params] | None = None,
) -> EmMultiSeedResult:
    """
    Run multi-seed EM and select the best solution among constraint-valid (non-degenerate) runs.
    All runs (including any boundary or degenerate solutions) are preserved in `all_runs`.
    """
    inits = (
        list(initial_params_list)
        if initial_params_list is not None
        else generate_initial_params_list(
            config.n_initializations,
            random_seed=config.random_seed,
        )
    )
    all_runs = [
        fit_bkt_em_single(sequences, init_p, config, init_index=idx)
        for idx, init_p in enumerate(inits)
    ]

    valid_runs = [r for r in all_runs if r.is_valid_constraint]
    converged_valid = [r for r in valid_runs if r.converged]
    pool = converged_valid if converged_valid else valid_runs
    best_run = max(pool, key=lambda r: r.final_log_likelihood) if pool else None

    return EmMultiSeedResult(
        best_run=best_run,
        all_runs=all_runs,
        config=asdict(config),
        valid_run_count=len(valid_runs),
        degenerate_run_count=sum(1 for r in all_runs if r.is_degenerate),
        converged_run_count=sum(1 for r in all_runs if r.converged),
    )
