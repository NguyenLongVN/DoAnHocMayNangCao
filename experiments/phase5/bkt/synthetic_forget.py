from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Literal, Sequence

import numpy as np
import pandas as pd

from bkt.forget_em import (
    Bkt5Params,
    ForgetEmConfig,
    ForgetEmRunResult,
    ForgetSequenceData,
    evaluate_5param_on_packed,
    fit_forget_bkt_em_single,
    generate_5param_initial_params_list,
    pack_forget_sequences,
)
from bkt.schemas import MissingLabelTransitionMode

GapProfile = Literal[
    "mixed_realistic",
    "short_junyi_like",
    "long_gaps",
    "irregular_wide",
    "unidentifiable_unlabeled_tail",
]


@dataclass(frozen=True)
class SyntheticScenarioSpec:
    name: str
    label: str
    p_l0: float
    p_t: float
    p_g: float
    p_s: float
    p_f: float
    n_students: int
    seq_len: int
    n_skills: int
    gap_profile: GapProfile
    missing_rate: float = 0.0
    missing_transition: MissingLabelTransitionMode = "learn"
    heterogeneous_pt_range: tuple[float, float] | None = None

    @property
    def ground_truth(self) -> Bkt5Params:
        return Bkt5Params(
            p_l0=self.p_l0,
            p_t=self.p_t,
            p_g=self.p_g,
            p_s=self.p_s,
            p_f=self.p_f,
        )


def _sample_delta_days(
    rng: np.random.Generator,
    seq_len: int,
    profile: GapProfile,
) -> np.ndarray:
    deltas = np.zeros(seq_len, dtype=np.float64)
    if seq_len <= 1:
        return deltas

    if profile == "mixed_realistic":
        # Mix of same-day practice (0d) and multi-day spacing (1 to 21 days)
        choices = np.array([0.0, 0.5, 1.0, 2.0, 4.0, 7.0, 14.0, 21.0], dtype=np.float64)
        probs = np.array([0.22, 0.08, 0.20, 0.16, 0.14, 0.10, 0.06, 0.04], dtype=np.float64)
        deltas[1:] = rng.choice(choices, size=seq_len - 1, p=probs)
    elif profile == "short_junyi_like":
        # Mimics Junyi's ~85% delta=0 / cramped same-day or <=1 day intervals
        choices = np.array([0.0, 0.25, 0.5, 1.0], dtype=np.float64)
        probs = np.array([0.85, 0.05, 0.05, 0.05], dtype=np.float64)
        deltas[1:] = rng.choice(choices, size=seq_len - 1, p=probs)
    elif profile == "long_gaps":
        choices = np.array([7.0, 14.0, 21.0, 30.0], dtype=np.float64)
        probs = np.array([0.30, 0.30, 0.25, 0.15], dtype=np.float64)
        deltas[1:] = rng.choice(choices, size=seq_len - 1, p=probs)
    elif profile == "irregular_wide":
        # Burst sessions interspersed with wide 3-28 day breaks
        is_same_session = rng.random(seq_len - 1) < 0.35
        vals = np.where(is_same_session, 0.0, rng.uniform(1.0, 28.0, size=seq_len - 1))
        deltas[1:] = np.round(vals, 3)
    elif profile == "unidentifiable_unlabeled_tail":
        # First 10 steps occur in one session (delta=0); large gaps happen only before unlabeled tail
        pivot = min(10, seq_len - 1)
        if pivot < seq_len - 1:
            deltas[pivot:] = rng.choice([5.0, 10.0, 15.0], size=seq_len - pivot)
    else:
        raise ValueError(f"Unknown gap_profile: {profile}")

    deltas[0] = 0.0
    return deltas


def generate_synthetic_forget_dataset(
    spec: SyntheticScenarioSpec,
    *,
    seed: int,
) -> tuple[list[ForgetSequenceData], pd.DataFrame]:
    """
    Generate controlled synthetic sequences matching production BKT+Forget mechanics:
      Step t=0: draw s_0 ~ Bernoulli(P_L0), no forget applied.
      Step t:   emit y_t if label_observed[t]; apply P(T) if triggers_learn;
                then transition across delta_days[t+1] via survival prob (1 - P_F)^delta.
    Returns both sequence objects and a tidy DataFrame with student_split assigned at student level.
    """
    rng = np.random.default_rng(seed)
    gt = spec.ground_truth

    student_ids = np.arange(1, spec.n_students + 1, dtype=np.int64)
    perm_students = rng.permutation(student_ids)
    n_train = int(round(0.70 * spec.n_students))
    n_val = int(round(0.15 * spec.n_students))
    split_map: dict[int, str] = {}
    for sid in perm_students[:n_train]:
        split_map[int(sid)] = "train"
    for sid in perm_students[n_train : n_train + n_val]:
        split_map[int(sid)] = "val"
    for sid in perm_students[n_train + n_val :]:
        split_map[int(sid)] = "test"

    sequences: list[ForgetSequenceData] = []
    rows: list[dict[str, Any]] = []

    for stu in student_ids:
        stu_id = int(stu)
        split_name = split_map[stu_id]
        stu_pt = (
            float(rng.uniform(spec.heterogeneous_pt_range[0], spec.heterogeneous_pt_range[1]))
            if spec.heterogeneous_pt_range is not None
            else gt.p_t
        )

        global_idx = 0
        for skill in range(1, spec.n_skills + 1):
            deltas = _sample_delta_days(rng, spec.seq_len, spec.gap_profile)

            if spec.gap_profile == "unidentifiable_unlabeled_tail":
                pivot = min(10, spec.seq_len - 1)
                obs_flags = np.ones(spec.seq_len, dtype=np.bool_)
                obs_flags[pivot:] = False
            elif spec.missing_rate > 0.0:
                obs_flags = rng.random(spec.seq_len) >= spec.missing_rate
            else:
                obs_flags = np.ones(spec.seq_len, dtype=np.bool_)

            true_states = np.zeros(spec.seq_len, dtype=np.int8)
            corr_arr = np.full(spec.seq_len, -1, dtype=np.int8)
            true_probs = np.zeros(spec.seq_len, dtype=np.float64)

            mastered = bool(rng.random() < gt.p_l0)
            p_track = float(gt.p_l0)

            for t in range(spec.seq_len):
                global_idx += 1
                if t > 0 and deltas[t] > 0.0 and gt.p_f > 0.0:
                    keep_prob = (1.0 - gt.p_f) ** float(deltas[t])
                    p_track = p_track * keep_prob
                    if mastered:
                        mastered = bool(rng.random() < keep_prob)

                true_states[t] = 1 if mastered else 0
                true_probs[t] = p_track

                if obs_flags[t]:
                    p_corr = (1.0 - gt.p_s) if mastered else gt.p_g
                    y_val = 1 if rng.random() < p_corr else 0
                    corr_arr[t] = y_val
                    # Update theoretical filtered p_track alongside binary state
                    if y_val == 1:
                        num = p_track * (1.0 - gt.p_s)
                        den = num + (1.0 - p_track) * gt.p_g
                    else:
                        num = p_track * gt.p_s
                        den = num + (1.0 - p_track) * (1.0 - gt.p_g)
                    p_track = p_track if den <= 1e-15 else (num / den)
                else:
                    y_val = None

                triggers_learn = bool(obs_flags[t]) or (spec.missing_transition == "learn")
                if triggers_learn:
                    p_track = p_track + (1.0 - p_track) * stu_pt
                    if not mastered:
                        mastered = bool(rng.random() < stu_pt)

                rows.append(
                    {
                        "scenario": spec.name,
                        "student_id": stu_id,
                        "skill_id": skill,
                        "student_interaction_index": global_idx,
                        "within_skill_step": t + 1,
                        "delta_days": float(deltas[t]),
                        "label_observed": bool(obs_flags[t]),
                        "correct": y_val,
                        "true_state": int(true_states[t]),
                        "true_mastery_prob": float(true_probs[t]),
                        "student_p_t": float(stu_pt),
                        "split": split_name,
                    }
                )

            sequences.append(
                ForgetSequenceData(
                    student_id=stu_id,
                    skill_id=skill,
                    student_interaction_index=np.arange(1, spec.seq_len + 1, dtype=np.int64),
                    delta_days=deltas,
                    correct=corr_arr,
                    label_observed=obs_flags,
                    true_states=true_states,
                    true_mastery_probs=true_probs,
                )
            )

    df = pd.DataFrame(rows)
    return sequences, df


def split_forget_sequences_by_df(
    sequences: Sequence[ForgetSequenceData],
    df: pd.DataFrame,
) -> dict[str, list[ForgetSequenceData]]:
    student_split = df[["student_id", "split"]].drop_duplicates().set_index("student_id")["split"].to_dict()
    out: dict[str, list[ForgetSequenceData]] = {"train": [], "val": [], "test": []}
    for s in sequences:
        out[str(student_split[int(s.student_id)])].append(s)
    return out


def summarize_multiseed_recovery(
    runs: Sequence[ForgetEmRunResult],
    gt: Bkt5Params,
    val_packed,
    test_packed,
    missing_transition: MissingLabelTransitionMode,
) -> dict[str, Any]:
    """
    Evaluate all initializations on Val, select best valid init strictly by lowest Val NLL,
    and report mean/std/worst-case across all valid runs plus single held-out Test evaluation.
    """
    gt_dict = gt.to_dict()
    valid_runs = [r for r in runs if r.is_valid_constraint]
    all_init_records: list[dict[str, Any]] = []
    for r in runs:
        val_m = evaluate_5param_on_packed(
            val_packed,
            r.final_params,
            missing_label_transition=missing_transition,
        )
        est_d = r.final_params.to_dict()
        abs_err = {k: abs(est_d[k] - gt_dict[k]) for k in gt_dict}
        all_init_records.append(
            {
                "init_index": r.init_index,
                "init_params": r.init_params.to_dict(),
                "final_params": est_d,
                "abs_error": abs_err,
                "iterations_run": r.iterations_run,
                "converged": r.converged,
                "is_valid_constraint": r.is_valid_constraint,
                "is_degenerate": r.is_degenerate,
                "ll_monotonic_violations": r.ll_monotonic_violations,
                "train_log_likelihood": r.final_log_likelihood,
                "val_nll": val_m["nll"],
                "val_brier": val_m["brier_score"],
                "val_roc_auc": val_m["roc_auc"],
                "val_ece": val_m["ece"],
                "boundary_warnings": r.boundary_warnings,
            }
        )

    candidates = [rec for rec in all_init_records if rec["is_valid_constraint"]] or all_init_records
    selected_rec = min(candidates, key=lambda rec: (rec["val_nll"], rec["init_index"]))
    selected_run = runs[selected_rec["init_index"]]
    test_m = evaluate_5param_on_packed(
        test_packed,
        selected_run.final_params,
        missing_label_transition=missing_transition,
    )

    stats_by_param: dict[str, Any] = {}
    stat_pool = valid_runs if valid_runs else list(runs)
    for k in ("p_l0", "p_t", "p_g", "p_s", "p_f"):
        vals = np.array([float(getattr(r.final_params, k)) for r in stat_pool], dtype=np.float64)
        gt_val = gt_dict[k]
        errs = np.abs(vals - gt_val)
        signed_bias = vals - gt_val
        mean_val = float(np.mean(vals))
        mean_abs_err = float(np.mean(errs))
        worst_abs_err = float(np.max(errs))
        rel_err_sel = (
            abs(selected_rec["final_params"][k] - gt_val) / gt_val
            if gt_val > 0.0
            else None
        )
        stats_by_param[k] = {
            "ground_truth": gt_val,
            "selected": selected_rec["final_params"][k],
            "selected_abs_error": abs(selected_rec["final_params"][k] - gt_val),
            "selected_rel_error": rel_err_sel,
            "selected_bias": selected_rec["final_params"][k] - gt_val,
            "multi_init_mean": mean_val,
            "multi_init_std": float(np.std(vals)),
            "multi_init_min": float(np.min(vals)),
            "multi_init_max": float(np.max(vals)),
            "multi_init_spread": float(np.max(vals) - np.min(vals)),
            "multi_init_mean_bias": float(np.mean(signed_bias)),
            "multi_init_mean_abs_error": mean_abs_err,
            "multi_init_worst_abs_error": worst_abs_err,
        }

    return {
        "n_initializations": len(runs),
        "valid_runs": len(valid_runs),
        "degenerate_runs": sum(1 for r in runs if r.is_degenerate),
        "converged_runs": sum(1 for r in runs if r.converged),
        "selected_init_index": selected_rec["init_index"],
        "selected_params": selected_rec["final_params"],
        "param_stats": stats_by_param,
        "selected_val_metrics": {
            "nll": selected_rec["val_nll"],
            "brier_score": selected_rec["val_brier"],
            "roc_auc": selected_rec["val_roc_auc"],
            "ece": selected_rec["val_ece"],
        },
        "selected_test_metrics": test_m,
        "all_init_records": all_init_records,
    }


def apply_ablation_time_transformation(
    sequences: Sequence[ForgetSequenceData],
    mode: str,
) -> list[ForgetSequenceData]:
    """
    Prepare sequences for Forget ablation variants:
      - `exact`: preserve exact synthetic `delta_days`
      - `zero_timestamps`: set all `delta_days = 0.0` (simulates missing timestamps like ASSISTments)
      - `unit_imputed`: replace all `t >= 1` gaps with naive constant `1.0` day
      - `half_missing_timestamps`: drop 50% of positive gaps to `0.0`
    """
    if mode == "exact":
        return list(sequences)

    out: list[ForgetSequenceData] = []
    for s in sequences:
        d = s.delta_days.copy()
        if len(d) > 1:
            if mode == "zero_timestamps":
                d[1:] = 0.0
            elif mode == "unit_imputed":
                d[1:] = 1.0
            elif mode == "half_missing_timestamps":
                mask = (np.arange(len(d)) % 2) == 1
                d[mask] = 0.0
            else:
                raise ValueError(f"Unknown ablation time mode: {mode}")
        out.append(
            ForgetSequenceData(
                student_id=s.student_id,
                skill_id=s.skill_id,
                student_interaction_index=s.student_interaction_index.copy(),
                delta_days=d,
                correct=s.correct.copy(),
                label_observed=s.label_observed.copy(),
                true_states=s.true_states,
                true_mastery_probs=s.true_mastery_probs,
            )
        )
    return out


def run_ablation_for_scenario(
    spec: SyntheticScenarioSpec,
    sequences: Sequence[ForgetSequenceData],
    df: pd.DataFrame,
    base_cfg: ForgetEmConfig,
) -> dict[str, Any]:
    """
    Compare F0 (No Forget p_f=0), F1 (Fixed p_f=0.03 and F1_high fixed=0.08),
    F2 (Estimated p_f with exact timestamps), and F3 (Missing/corrupted timestamps).
    """
    splits = split_forget_sequences_by_df(sequences, df)
    train_exact = pack_forget_sequences(splits["train"])
    val_exact = pack_forget_sequences(splits["val"])
    test_exact = pack_forget_sequences(splits["test"])

    variants = [
        ("F0_no_forget", False, 0.0, "exact"),
        ("F1_fixed_0.03", False, 0.03, "exact"),
        ("F1_fixed_0.08_misspec", False, 0.08, "exact"),
        ("F2_estimate_exact_gaps", True, None, "exact"),
        ("F3a_estimate_no_timestamps", True, None, "zero_timestamps"),
        ("F3b_estimate_unit_1d_imputed", True, None, "unit_imputed"),
        ("F3c_estimate_partial_50pct_gaps", True, None, "half_missing_timestamps"),
    ]

    results: dict[str, Any] = {}
    for v_name, fit_forget, fixed_pf, time_mode in variants:
        cfg = ForgetEmConfig(
            missing_label_transition=spec.missing_transition,
            max_iterations=base_cfg.max_iterations,
            tolerance=base_cfg.tolerance,
            random_seed=base_cfg.random_seed,
            n_initializations=base_cfg.n_initializations,
            eps=base_cfg.eps,
            eps_f=base_cfg.eps_f,
            max_p_f=base_cfg.max_p_f,
            boundary_warning_threshold=base_cfg.boundary_warning_threshold,
            min_denom=base_cfg.min_denom,
            ll_drop_tolerance=base_cfg.ll_drop_tolerance,
            fit_forget=fit_forget,
            fixed_p_f=fixed_pf,
        )
        tr_seqs = apply_ablation_time_transformation(splits["train"], time_mode)
        va_seqs = apply_ablation_time_transformation(splits["val"], time_mode)
        te_seqs = apply_ablation_time_transformation(splits["test"], time_mode)

        tr_packed = train_exact if time_mode == "exact" else pack_forget_sequences(tr_seqs)
        va_packed = val_exact if time_mode == "exact" else pack_forget_sequences(va_seqs)
        te_packed = test_exact if time_mode == "exact" else pack_forget_sequences(te_seqs)

        inits = generate_5param_initial_params_list(
            cfg.n_initializations,
            random_seed=cfg.random_seed,
            fit_forget=cfg.fit_forget,
            fixed_p_f=cfg.fixed_p_f,
        )
        runs = [fit_forget_bkt_em_single(tr_packed, ip, cfg, init_index=i) for i, ip in enumerate(inits)]
        summary = summarize_multiseed_recovery(
            runs,
            spec.ground_truth,
            va_packed,
            te_packed,
            spec.missing_transition,
        )
        # Also evaluate F2 vs F3b/F3c on true exact-gap Test if timestamp corruption happened only at training,
        # while F3a matches ASSISTments (no timestamps at test time either). Report both cleanly!
        exact_test_m = (
            evaluate_5param_on_packed(
                test_exact,
                Bkt5Params(**summary["selected_params"]),
                missing_label_transition=spec.missing_transition,
            )
            if time_mode != "exact"
            else summary["selected_test_metrics"]
        )
        results[v_name] = {
            "fit_forget": fit_forget,
            "fixed_p_f": fixed_pf,
            "time_mode": time_mode,
            "selected_params": summary["selected_params"],
            "p_f_abs_error": summary["param_stats"]["p_f"]["selected_abs_error"],
            "p_f_rel_error": summary["param_stats"]["p_f"]["selected_rel_error"],
            "p_f_bias": summary["param_stats"]["p_f"]["selected_bias"],
            "p_t_abs_error": summary["param_stats"]["p_t"]["selected_abs_error"],
            "multi_init_p_f_mean": summary["param_stats"]["p_f"]["multi_init_mean"],
            "multi_init_p_f_std": summary["param_stats"]["p_f"]["multi_init_std"],
            "converged_runs": summary["converged_runs"],
            "valid_runs": summary["valid_runs"],
            "val_nll": summary["selected_val_metrics"]["nll"],
            "test_metrics_same_timestamps": summary["selected_test_metrics"],
            "test_metrics_exact_timestamps": exact_test_m,
        }
    return results
