from __future__ import annotations

import math
import time
from dataclasses import asdict, dataclass
from typing import Sequence

import numpy as np
import pandas as pd

from bkt.constraints import check_parameter_constraints, clip_params, clip_probability
from bkt.initialization import generate_initial_params_list
from bkt.schemas import (
    Bkt4Params,
    EmConfig,
    EmIterationRecord,
    EmMultiSeedResult,
    EmRunResult,
    MissingLabelTransitionMode,
)


@dataclass(frozen=True)
class PackedSequences:
    """
    Ragged-packed sequence representation sorted descending by sequence length.
    Algebraically identical to independent per-(student_id, skill_id) sequences,
    with `row_indices_by_t` preserving exact back-mapping to original DataFrame rows.
    """

    n_sequences: int
    n_total_rows: int
    max_len: int
    active_counts: np.ndarray
    corr_by_t: list[np.ndarray]
    obs_by_t: list[np.ndarray]
    learn_mask_by_t: list[np.ndarray]
    row_indices_by_t: list[np.ndarray]
    seq_student_ids: np.ndarray
    seq_skill_ids: np.ndarray
    seq_lengths: np.ndarray


def pack_dataframe_for_bkt(
    df: pd.DataFrame,
    *,
    missing_label_transition: MissingLabelTransitionMode = "learn",
) -> PackedSequences:
    """
    Pack Stage 2 Timeline DataFrame into vectorized time-step slices grouped strictly
    by `(student_id, skill_id)` and ordered by `student_interaction_index`.
    """
    if len(df) == 0:
        raise ValueError("Cannot pack an empty DataFrame for BKT.")

    # Preserve caller's original row index position for 1-to-1 evaluation mapping
    work_len = len(df)
    orig_pos = np.arange(work_len, dtype=np.int64)
    stu_arr = df["student_id"].to_numpy(dtype=np.int64)
    sk_arr = df["skill_id"].to_numpy(dtype=np.int64)
    idx_arr = df["student_interaction_index"].to_numpy(dtype=np.int64)
    obs_arr = df["label_observed"].to_numpy(dtype=np.bool_)

    corr_arr = np.full(work_len, -1, dtype=np.int8)
    if np.any(obs_arr):
        corr_arr[obs_arr] = df.loc[obs_arr, "correct"].to_numpy(dtype=np.int8)

    # Sort lexicographically by (student_id, skill_id, student_interaction_index)
    order = np.lexsort((idx_arr, sk_arr, stu_arr))
    stu_s = stu_arr[order]
    sk_s = sk_arr[order]
    obs_s = obs_arr[order]
    corr_s = corr_arr[order]
    pos_s = orig_pos[order]

    # Identify group boundaries
    diff = (stu_s[1:] != stu_s[:-1]) | (sk_s[1:] != sk_s[:-1])
    starts = np.concatenate(([0], np.flatnonzero(diff) + 1))
    ends = np.concatenate((starts[1:], [work_len]))
    lengths = ends - starts

    # Sort sequences descending by length for zero-padding ragged iteration
    desc_order = np.argsort(-lengths, kind="mergesort")
    starts_d = starts[desc_order]
    lengths_d = lengths[desc_order]
    seq_stu_d = stu_s[starts_d]
    seq_sk_d = sk_s[starts_d]

    n_seq = len(lengths_d)
    max_len = int(lengths_d[0])
    active_counts = np.array([int(np.sum(lengths_d > t)) for t in range(max_len)], dtype=np.int64)

    corr_by_t: list[np.ndarray] = []
    obs_by_t: list[np.ndarray] = []
    row_indices_by_t: list[np.ndarray] = []
    for t in range(max_len):
        m_t = int(active_counts[t])
        sel = starts_d[:m_t] + t
        corr_by_t.append(corr_s[sel])
        obs_by_t.append(obs_s[sel])
        row_indices_by_t.append(pos_s[sel])

    learn_mask_by_t: list[np.ndarray] = []
    for t in range(max_len - 1):
        m_next = int(active_counts[t + 1])
        obs_curr = obs_by_t[t][:m_next]
        if missing_label_transition == "learn":
            learn_mask_by_t.append(np.ones(m_next, dtype=np.bool_))
        elif missing_label_transition == "no_learn":
            learn_mask_by_t.append(obs_curr.copy())
        else:
            raise ValueError(f"Unsupported missing_label_transition: {missing_label_transition!r}")

    return PackedSequences(
        n_sequences=n_seq,
        n_total_rows=work_len,
        max_len=max_len,
        active_counts=active_counts,
        corr_by_t=corr_by_t,
        obs_by_t=obs_by_t,
        learn_mask_by_t=learn_mask_by_t,
        row_indices_by_t=row_indices_by_t,
        seq_student_ids=seq_stu_d,
        seq_skill_ids=seq_sk_d,
        seq_lengths=lengths_d,
    )


def _compute_emissions_at_t(
    obs_t: np.ndarray,
    corr_t: np.ndarray,
    p_g: float,
    p_s: float,
) -> np.ndarray:
    m_t = len(obs_t)
    emis = np.ones((m_t, 2), dtype=np.float64)
    if np.any(obs_t):
        y_obs = corr_t[obs_t]
        e_u = np.where(y_obs == 1, p_g, 1.0 - p_g)
        e_k = np.where(y_obs == 1, 1.0 - p_s, p_s)
        emis[obs_t, 0] = e_u
        emis[obs_t, 1] = e_k
    return emis


def batched_forward_backward(
    packed: PackedSequences,
    params: Bkt4Params,
) -> tuple[float, list[np.ndarray], list[np.ndarray], list[np.ndarray], list[np.ndarray], list[np.ndarray]]:
    """
    Exact vectorized Rabiner-scaled Forward-Backward matching Stage 3 per-sequence math.
    Returns: (total_ll, alpha, beta, c_list, emis_list, prior_mastery_list)
    """
    p_l0 = float(params.p_l0)
    p_t = float(params.p_t)
    p_g = float(params.p_g)
    p_s = float(params.p_s)

    t_max = packed.max_len
    m0 = int(packed.active_counts[0])

    alpha: list[np.ndarray] = []
    c_list: list[np.ndarray] = []
    emis_list: list[np.ndarray] = []
    prior_list: list[np.ndarray] = []

    # t = 0
    e0 = _compute_emissions_at_t(packed.obs_by_t[0], packed.corr_by_t[0], p_g, p_s)
    emis_list.append(e0)
    prior_list.append(np.full(m0, p_l0, dtype=np.float64))

    unnorm0 = np.empty((m0, 2), dtype=np.float64)
    unnorm0[:, 0] = (1.0 - p_l0) * e0[:, 0]
    unnorm0[:, 1] = p_l0 * e0[:, 1]
    c0 = unnorm0[:, 0] + unnorm0[:, 1]
    c_list.append(c0)
    alpha.append(unnorm0 / c0[:, None])

    total_ll = float(np.sum(np.log(c0)))

    # Forward t = 1 .. t_max - 1
    for t in range(1, t_max):
        m_t = int(packed.active_counts[t])
        prev_a = alpha[t - 1][:m_t]
        lm = packed.learn_mask_by_t[t - 1]

        pred_learn_u = prev_a[:, 0] * (1.0 - p_t)
        pred_learn_k = prev_a[:, 0] * p_t + prev_a[:, 1]
        pred_u = np.where(lm, pred_learn_u, prev_a[:, 0])
        pred_k = np.where(lm, pred_learn_k, prev_a[:, 1])

        prior_list.append(pred_k)
        et = _compute_emissions_at_t(packed.obs_by_t[t], packed.corr_by_t[t], p_g, p_s)
        emis_list.append(et)

        unnorm_u = pred_u * et[:, 0]
        unnorm_k = pred_k * et[:, 1]
        ct = unnorm_u + unnorm_k
        c_list.append(ct)

        at = np.empty((m_t, 2), dtype=np.float64)
        at[:, 0] = unnorm_u / ct
        at[:, 1] = unnorm_k / ct
        alpha.append(at)

        total_ll += float(np.sum(np.log(ct)))

    # Backward t = t_max - 2 .. 0
    beta: list[np.ndarray] = [np.ones((int(packed.active_counts[t]), 2), dtype=np.float64) for t in range(t_max)]
    for t in range(t_max - 2, -1, -1):
        m_next = int(packed.active_counts[t + 1])
        lm = packed.learn_mask_by_t[t]
        w = emis_list[t + 1] * beta[t + 1]
        c_next = c_list[t + 1]

        b_learn_u = ((1.0 - p_t) * w[:, 0] + p_t * w[:, 1]) / c_next
        b_learn_k = w[:, 1] / c_next
        b_froz_u = w[:, 0] / c_next
        b_froz_k = w[:, 1] / c_next

        beta[t][:m_next, 0] = np.where(lm, b_learn_u, b_froz_u)
        beta[t][:m_next, 1] = np.where(lm, b_learn_k, b_froz_k)

    return total_ll, alpha, beta, c_list, emis_list, prior_list


def fit_batched_bkt_em_single(
    packed: PackedSequences,
    init_params: Bkt4Params,
    config: EmConfig,
    *,
    init_index: int = 0,
) -> tuple[EmRunResult, dict[str, float]]:
    """
    Run vectorized Baum-Welch EM on packed `(student_id, skill_id)` sequences
    with exact step-level timing (`e_step_sec`, `m_step_sec`, `total_sec`).
    """
    current = clip_params(init_params, config.eps)
    history: list[EmIterationRecord] = []
    diagnostic_warnings: list[str] = []
    ll_monotonic_violations = 0
    prev_ll: float | None = None
    converged = False

    e_step_sec_total = 0.0
    m_step_sec_total = 0.0
    run_start = time.perf_counter()

    t_max = packed.max_len
    m0 = packed.n_sequences

    for iteration in range(1, config.max_iterations + 1):
        iter_warnings: list[str] = []
        t0 = time.perf_counter()
        total_ll, alpha, beta, c_list, emis_list, _ = batched_forward_backward(packed, current)
        if not math.isfinite(total_ll):
            raise FloatingPointError(f"Non-finite total LL at iter {iteration}: {total_ll}")

        p_t = float(current.p_t)
        sum_gamma0_k = 0.0
        sum_xi_uk = 0.0
        sum_denom_t = 0.0
        sum_gamma_u_pos = 0.0
        sum_gamma_u_obs = 0.0
        sum_gamma_k_neg = 0.0
        sum_gamma_k_obs = 0.0

        # Gamma expectations
        for t in range(t_max):
            g_t = alpha[t] * beta[t]
            g_sum = g_t[:, 0] + g_t[:, 1]
            g_u = np.divide(g_t[:, 0], g_sum, out=np.full(len(g_sum), 0.5), where=g_sum > 0.0)
            g_k = np.divide(g_t[:, 1], g_sum, out=np.full(len(g_sum), 0.5), where=g_sum > 0.0)
            if t == 0:
                sum_gamma0_k = float(np.sum(g_k))

            obs_t = packed.obs_by_t[t]
            if np.any(obs_t):
                y_obs = packed.corr_by_t[t][obs_t]
                gu_obs = g_u[obs_t]
                gk_obs = g_k[obs_t]
                sum_gamma_u_obs += float(np.sum(gu_obs))
                sum_gamma_u_pos += float(np.sum(gu_obs[y_obs == 1]))
                sum_gamma_k_obs += float(np.sum(gk_obs))
                sum_gamma_k_neg += float(np.sum(gk_obs[y_obs == 0]))

        # Transition expectations xi_t(U, K) on learning opportunities only
        for t in range(t_max - 1):
            m_next = int(packed.active_counts[t + 1])
            lm = packed.learn_mask_by_t[t]
            if not np.any(lm):
                continue
            a_u = alpha[t][:m_next, 0][lm]
            a_k = alpha[t][:m_next, 1][lm]
            eb0 = (emis_list[t + 1][:, 0] * beta[t + 1][:, 0])[lm]
            eb1 = (emis_list[t + 1][:, 1] * beta[t + 1][:, 1])[lm]
            c_next = c_list[t + 1][lm]

            xi_uu = a_u * (1.0 - p_t) * eb0 / c_next
            xi_uk = a_u * p_t * eb1 / c_next
            xi_kk = a_k * eb1 / c_next
            xi_sum = xi_uu + xi_uk + xi_kk

            sum_xi_uk += float(np.sum(np.divide(xi_uk, xi_sum, out=np.zeros_like(xi_uk), where=xi_sum > 0.0)))
            sum_denom_t += float(
                np.sum(np.divide(xi_uu + xi_uk, xi_sum, out=np.zeros_like(xi_uk), where=xi_sum > 0.0))
            )

        e_step_sec_total += time.perf_counter() - t0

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

        # M-step
        t_m0 = time.perf_counter()
        new_l0 = clip_probability(sum_gamma0_k / m0, config.eps)
        if sum_denom_t > config.min_denom:
            new_t = clip_probability(sum_xi_uk / sum_denom_t, config.eps)
        else:
            new_t = current.p_t
            diagnostic_warnings.append(f"ZERO_DENOM_P_T at iter {iteration}")

        if sum_gamma_u_obs > config.min_denom:
            new_g = clip_probability(sum_gamma_u_pos / sum_gamma_u_obs, config.eps)
        else:
            new_g = current.p_g
            diagnostic_warnings.append(f"ZERO_DENOM_P_G at iter {iteration}")

        if sum_gamma_k_obs > config.min_denom:
            new_s = clip_probability(sum_gamma_k_neg / sum_gamma_k_obs, config.eps)
        else:
            new_s = current.p_s
            diagnostic_warnings.append(f"ZERO_DENOM_P_S at iter {iteration}")

        current = Bkt4Params(p_l0=new_l0, p_t=new_t, p_g=new_g, p_s=new_s)
        m_step_sec_total += time.perf_counter() - t_m0

    if not converged:
        t0 = time.perf_counter()
        final_ll, _, _, _, _, _ = batched_forward_backward(packed, current)
        e_step_sec_total += time.perf_counter() - t0
    else:
        final_ll = float(prev_ll) if prev_ll is not None else 0.0

    total_sec = time.perf_counter() - run_start
    constraint_check = check_parameter_constraints(
        current,
        boundary_threshold=config.boundary_warning_threshold,
    )
    if constraint_check.reasons:
        diagnostic_warnings.extend(constraint_check.reasons)

    run_res = EmRunResult(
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
    timing = {
        "e_step_sec": float(e_step_sec_total),
        "m_step_sec": float(m_step_sec_total),
        "total_sec": float(total_sec),
    }
    return run_res, timing


def fit_batched_bkt_em_multiseed(
    packed: PackedSequences,
    config: EmConfig,
    *,
    initial_params_list: Sequence[Bkt4Params] | None = None,
) -> tuple[EmMultiSeedResult, list[dict[str, float]]]:
    inits = (
        list(initial_params_list)
        if initial_params_list is not None
        else generate_initial_params_list(
            config.n_initializations,
            random_seed=config.random_seed,
        )
    )
    all_runs: list[EmRunResult] = []
    timings: list[dict[str, float]] = []
    for idx, init_p in enumerate(inits):
        r, tm = fit_batched_bkt_em_single(packed, init_p, config, init_index=idx)
        all_runs.append(r)
        timings.append(tm)

    valid_runs = [r for r in all_runs if r.is_valid_constraint]
    converged_valid = [r for r in valid_runs if r.converged]
    pool = converged_valid if converged_valid else valid_runs
    best_run = max(pool, key=lambda r: r.final_log_likelihood) if pool else None

    return (
        EmMultiSeedResult(
            best_run=best_run,
            all_runs=all_runs,
            config=asdict(config),
            valid_run_count=len(valid_runs),
            degenerate_run_count=sum(1 for r in all_runs if r.is_degenerate),
            converged_run_count=sum(1 for r in all_runs if r.converged),
        ),
        timings,
    )
