from __future__ import annotations

import ctypes
import hashlib
import json
import sys
import time
from ctypes import wintypes
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]
EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from bkt.batched_em import (
    fit_batched_bkt_em_multiseed,
    fit_batched_bkt_em_single,
    pack_dataframe_for_bkt,
)
from bkt.evaluation import compute_binary_metrics, predict_pre_observation_probs
from bkt.initialization import generate_initial_params_list
from bkt.schemas import Bkt4Params, EmConfig, EmMultiSeedResult, EmRunResult


def _get_process_memory_mb() -> tuple[float, float]:
    """Return (working_set_mb, peak_working_set_mb) on Windows with zero allocation overhead."""
    try:
        class _PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", wintypes.DWORD),
                ("PageFaultCount", wintypes.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        counters = _PROCESS_MEMORY_COUNTERS()
        counters.cb = ctypes.sizeof(counters)
        hproc = ctypes.windll.kernel32.GetCurrentProcess()
        if ctypes.windll.psapi.GetProcessMemoryInfo(hproc, ctypes.byref(counters), counters.cb):
            return (
                counters.WorkingSetSize / (1024 * 1024),
                counters.PeakWorkingSetSize / (1024 * 1024),
            )
    except Exception:
        pass
    return 0.0, 0.0


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _serialize_run(run: EmRunResult, timing: dict[str, float], val_common_metrics: dict[str, Any] | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {
        "init_index": run.init_index,
        "init_params": run.init_params.to_dict(),
        "final_params": run.final_params.to_dict(),
        "p_g_plus_p_s": float(run.final_params.p_g + run.final_params.p_s),
        "converged": run.converged,
        "iterations_run": run.iterations_run,
        "final_train_log_likelihood": run.final_log_likelihood,
        "ll_monotonic_violations": run.ll_monotonic_violations,
        "is_valid_constraint": run.is_valid_constraint,
        "is_degenerate": run.is_degenerate,
        "boundary_warnings": run.boundary_warnings,
        "diagnostic_warnings": run.diagnostic_warnings,
        "timing": timing,
    }
    if val_common_metrics is not None:
        out["val_common_binary_metrics"] = val_common_metrics
    return out


def _param_spread(runs: list[EmRunResult]) -> dict[str, Any]:
    valid = [r for r in runs if r.is_valid_constraint]
    if not valid:
        return {"valid_count": 0}
    spread: dict[str, Any] = {"valid_count": len(valid)}
    for k in ("p_l0", "p_t", "p_g", "p_s"):
        vals = [getattr(r.final_params, k) for r in valid]
        spread[k] = {
            "min": float(min(vals)),
            "max": float(max(vals)),
            "range": float(max(vals) - min(vals)),
            "std": float(np.std(vals)),
        }
    return spread


def _evaluate_model_on_splits(
    params: Bkt4Params,
    packed_a_val,
    packed_b_val,
    packed_a_test,
    packed_b_test,
    y_a_val: np.ndarray,
    y_b_val_common: np.ndarray,
    val_common_mask: np.ndarray,
    val_frac_mask: np.ndarray,
    y_a_test: np.ndarray,
    y_b_test_common: np.ndarray,
    test_common_mask: np.ndarray,
    test_frac_mask: np.ndarray,
    *,
    timeline_type: str,
) -> tuple[dict[str, Any], dict[str, Any]]:
    packed_v = packed_a_val if timeline_type == "A" else packed_b_val
    packed_t = packed_a_test if timeline_type == "A" else packed_b_test

    _, pred_v_all = predict_pre_observation_probs(packed_v, params)
    _, pred_t_all = predict_pre_observation_probs(packed_t, params)

    val_res = {
        "common_binary_subset": compute_binary_metrics(y_b_val_common, pred_v_all[val_common_mask]),
    }
    test_res = {
        "common_binary_subset": compute_binary_metrics(y_b_test_common, pred_t_all[test_common_mask]),
    }

    if timeline_type == "A":
        val_res["native_all_labeled"] = compute_binary_metrics(y_a_val, pred_v_all)
        val_res["fractional_only_threshold_0_70"] = compute_binary_metrics(
            y_a_val[val_frac_mask], pred_v_all[val_frac_mask]
        )
        test_res["native_all_labeled"] = compute_binary_metrics(y_a_test, pred_t_all)
        test_res["fractional_only_threshold_0_70"] = compute_binary_metrics(
            y_a_test[test_frac_mask], pred_t_all[test_frac_mask]
        )

    return val_res, test_res


def _run_per_skill_diagnostics(
    df_a_train: pd.DataFrame,
    df_b_train: pd.DataFrame,
    *,
    min_labeled_rows: int = 300,
    min_sequences: int = 50,
    n_inits: int = 3,
    max_iters: int = 80,
) -> dict[str, Any]:
    inits = generate_initial_params_list(n_inits, random_seed=42)
    cfg_b1 = EmConfig(
        missing_label_transition="learn",
        max_iterations=max_iters,
        tolerance=1e-6,
        random_seed=42,
        n_initializations=n_inits,
    )
    cfg_a = EmConfig(
        missing_label_transition="learn",
        max_iterations=max_iters,
        tolerance=1e-6,
        random_seed=42,
        n_initializations=n_inits,
    )

    skills = sorted(df_b_train["skill_id"].unique().tolist())
    skill_rows: list[dict[str, Any]] = []
    eligible_count = 0
    insufficient_count = 0
    b1_valid_skills = 0
    b1_deg_skills = 0
    b1_boundary_skills = 0
    b1_high_spread_skills = 0

    for idx_s, sid in enumerate(skills, start=1):
        if idx_s % 25 == 0:
            print(f"  per-skill diagnostics {idx_s}/{len(skills)}...", flush=True)
        sub_a = df_a_train.loc[df_a_train["skill_id"] == sid].reset_index(drop=True)
        sub_b = df_b_train.loc[df_b_train["skill_id"] == sid].reset_index(drop=True)
        obs_b = sub_b["label_observed"].to_numpy(dtype=bool)
        n_students = int(sub_b["student_id"].nunique())
        n_total = int(len(sub_b))
        n_labeled = int(obs_b.sum())
        n_frac = int(n_total - n_labeled)
        pos_b = float(sub_b.loc[obs_b, "correct"].mean()) if n_labeled > 0 else 0.0
        pos_a = float(sub_a["correct"].mean()) if len(sub_a) > 0 else 0.0
        stu_seq_sizes = sub_b.groupby("student_id").size().to_numpy()
        pct_ge_2 = float(np.mean(stu_seq_sizes >= 2) * 100.0) if len(stu_seq_sizes) else 0.0

        entry: dict[str, Any] = {
            "skill_id": int(sid),
            "train_students": n_students,
            "train_total_rows": n_total,
            "train_labeled_binary_rows": n_labeled,
            "train_fractional_rows": n_frac,
            "fractional_pct": float(n_frac / n_total * 100.0) if n_total else 0.0,
            "binary_positive_rate": pos_b,
            "threshold_a_positive_rate": pos_a,
            "pct_student_sequences_ge_2": pct_ge_2,
        }

        if n_labeled < min_labeled_rows or n_students < min_sequences:
            insufficient_count += 1
            entry["eligible_for_per_skill_em"] = False
            entry["status"] = "INSUFFICIENT_DATA"
            skill_rows.append(entry)
            continue

        eligible_count += 1
        entry["eligible_for_per_skill_em"] = True

        pk_a = pack_dataframe_for_bkt(sub_a, missing_label_transition="learn")
        pk_b1 = pack_dataframe_for_bkt(sub_b, missing_label_transition="learn")

        ms_a, _ = fit_batched_bkt_em_multiseed(pk_a, cfg_a, initial_params_list=inits)
        ms_b1, _ = fit_batched_bkt_em_multiseed(pk_b1, cfg_b1, initial_params_list=inits)

        spread_b1 = _param_spread(ms_b1.all_runs)
        b1_best = ms_b1.best_run
        a_best = ms_a.best_run

        is_deg = b1_best is None
        has_bound = bool(b1_best and len(b1_best.boundary_warnings) > 0)
        high_spread = bool(
            spread_b1.get("valid_count", 0) >= 2
            and any(spread_b1[p]["range"] > 0.10 for p in ("p_l0", "p_t", "p_g", "p_s"))
        )

        if not is_deg:
            b1_valid_skills += 1
        else:
            b1_deg_skills += 1
        if has_bound:
            b1_boundary_skills += 1
        if high_spread:
            b1_high_spread_skills += 1

        entry["status"] = "DEGENERATE" if is_deg else ("UNSTABLE_SPREAD_OR_BOUNDARY" if (has_bound or high_spread) else "STABLE")
        entry["b1_converged_runs"] = ms_b1.converged_run_count
        entry["b1_valid_runs"] = ms_b1.valid_run_count
        entry["b1_best_params"] = b1_best.final_params.to_dict() if b1_best else None
        entry["b1_boundary_warnings"] = b1_best.boundary_warnings if b1_best else []
        entry["b1_param_spread"] = spread_b1
        entry["a_valid_runs"] = ms_a.valid_run_count
        entry["a_best_params"] = a_best.final_params.to_dict() if a_best else None
        skill_rows.append(entry)

    # Summary quantiles for stable/valid B1 per-skill params
    valid_b1_entries = [e for e in skill_rows if e.get("b1_best_params") is not None]
    param_summary: dict[str, Any] = {}
    if valid_b1_entries:
        for k in ("p_l0", "p_t", "p_g", "p_s"):
            arr = np.array([e["b1_best_params"][k] for e in valid_b1_entries], dtype=np.float64)
            param_summary[k] = {
                "min": float(np.min(arr)),
                "p25": float(np.percentile(arr, 25)),
                "median": float(np.median(arr)),
                "mean": float(np.mean(arr)),
                "p75": float(np.percentile(arr, 75)),
                "max": float(np.max(arr)),
            }

    return {
        "thresholds": {"min_labeled_rows": min_labeled_rows, "min_sequences": min_sequences, "n_inits": n_inits},
        "total_skills": len(skills),
        "eligible_skills": eligible_count,
        "insufficient_skills": insufficient_count,
        "b1_valid_skills": b1_valid_skills,
        "b1_degenerate_skills": b1_deg_skills,
        "b1_boundary_warning_skills": b1_boundary_skills,
        "b1_high_spread_gt_0_10_skills": b1_high_spread_skills,
        "b1_valid_param_distribution": param_summary,
        "skills": skill_rows,
    }


def main() -> dict[str, Any]:
    overall_start = time.perf_counter()

    cfg_path = EXP_ROOT / "configs" / "checkpoint_1_2_stage_4.yaml"
    with open(cfg_path, "r", encoding="utf-8") as f:
        cfg = yaml.safe_load(f)

    c12_base = EXP_ROOT / "outputs" / "checkpoint_1_2"
    out_base = c12_base / "stage_4"
    for sub in (
        "config",
        "training/experiment_a",
        "training/experiment_b1",
        "training/experiment_b2",
        "validation",
        "test",
        "diagnostics",
        "metadata",
    ):
        (out_base / sub).mkdir(parents=True, exist_ok=True)

    # 1. Input hashes & integrity verification
    raw_csv_path = REPO_ROOT / "datasets" / "phase5" / "assistments" / "2015_100_skill_builders_main_problems.csv"
    split_json_path = EXP_ROOT / "outputs" / "assistments" / "split_metadata" / "split_students.json"
    parquet_paths = {
        "timeline_a_train": c12_base / "timeline_a" / "train.parquet",
        "timeline_a_val": c12_base / "timeline_a" / "val.parquet",
        "timeline_a_test": c12_base / "timeline_a" / "test.parquet",
        "timeline_b_train": c12_base / "timeline_b" / "train.parquet",
        "timeline_b_val": c12_base / "timeline_b" / "val.parquet",
        "timeline_b_test": c12_base / "timeline_b" / "test.parquet",
    }
    input_hashes = {
        "raw_csv": {"path": str(raw_csv_path.relative_to(REPO_ROOT)).replace("\\", "/"), "sha256": _sha256_file(raw_csv_path)},
        "split_students_json": {"path": str(split_json_path.relative_to(REPO_ROOT)).replace("\\", "/"), "sha256": _sha256_file(split_json_path)},
    }
    for key, p in parquet_paths.items():
        input_hashes[key] = {"path": str(p.relative_to(REPO_ROOT)).replace("\\", "/"), "sha256": _sha256_file(p)}

    # 2. Load Parquet splits & benchmark load time
    t_load0 = time.perf_counter()
    df_a_train = pd.read_parquet(parquet_paths["timeline_a_train"])
    df_a_val = pd.read_parquet(parquet_paths["timeline_a_val"])
    df_a_test = pd.read_parquet(parquet_paths["timeline_a_test"])
    df_b_train = pd.read_parquet(parquet_paths["timeline_b_train"])
    df_b_val = pd.read_parquet(parquet_paths["timeline_b_val"])
    df_b_test = pd.read_parquet(parquet_paths["timeline_b_test"])
    load_sec = time.perf_counter() - t_load0

    # Strict input integrity verification
    assert (len(df_a_train), len(df_a_val), len(df_a_test)) == (501392, 103724, 102838)
    assert (len(df_b_train), len(df_b_val), len(df_b_test)) == (501392, 103724, 102838)
    assert int((~df_b_train["label_observed"]).sum()) == 17309
    assert int((~df_b_val["label_observed"]).sum()) == 3590
    assert int((~df_b_test["label_observed"]).sum()) == 3744

    # 3. Pack sequences & benchmark packing time
    t_pack0 = time.perf_counter()
    pk_a_train = pack_dataframe_for_bkt(df_a_train, missing_label_transition="learn")
    pk_b1_train = pack_dataframe_for_bkt(df_b_train, missing_label_transition="learn")
    pk_b2_train = pack_dataframe_for_bkt(df_b_train, missing_label_transition="no_learn")

    pk_a_val = pack_dataframe_for_bkt(df_a_val, missing_label_transition="learn")
    pk_b1_val = pack_dataframe_for_bkt(df_b_val, missing_label_transition="learn")
    pk_b2_val = pack_dataframe_for_bkt(df_b_val, missing_label_transition="no_learn")

    pk_a_test = pack_dataframe_for_bkt(df_a_test, missing_label_transition="learn")
    pk_b1_test = pack_dataframe_for_bkt(df_b_test, missing_label_transition="learn")
    pk_b2_test = pack_dataframe_for_bkt(df_b_test, missing_label_transition="no_learn")
    pack_sec = time.perf_counter() - t_pack0

    # Masks & labels for fair common-subset vs native evaluation
    y_a_val = df_a_val["correct"].to_numpy(dtype=np.int8)
    val_common_mask = df_b_val["label_observed"].to_numpy(dtype=bool)
    val_frac_mask = df_a_val["is_fractional"].to_numpy(dtype=bool)
    y_b_val_common = df_b_val.loc[val_common_mask, "correct"].to_numpy(dtype=np.int8)

    y_a_test = df_a_test["correct"].to_numpy(dtype=np.int8)
    test_common_mask = df_b_test["label_observed"].to_numpy(dtype=bool)
    test_frac_mask = df_a_test["is_fractional"].to_numpy(dtype=bool)
    y_b_test_common = df_b_test.loc[test_common_mask, "correct"].to_numpy(dtype=np.int8)

    # 4. Shared multi-seed EM configuration
    seed = int(cfg["random_seed"])
    n_inits = int(cfg["n_initializations"])
    max_iters = int(cfg["max_iterations"])
    tol = float(cfg["tolerance"])
    eps = float(cfg["eps"])
    b_thresh = float(cfg["boundary_warning_threshold"])
    ll_drop_tol = float(cfg["ll_drop_tolerance"])
    shared_inits = generate_initial_params_list(n_inits, random_seed=seed)

    exp_specs = [
        ("experiment_a", "A", pk_a_train, "learn", "A"),
        ("experiment_b1", "B1", pk_b1_train, "learn", "B1"),
        ("experiment_b2", "B2", pk_b2_train, "no_learn", "B2"),
    ]

    training_summaries: dict[str, Any] = {}
    selected_models: dict[str, Bkt4Params] = {}
    val_all_metrics: dict[str, Any] = {}
    test_all_metrics: dict[str, Any] = {}
    perf_breakdown: dict[str, Any] = {
        "load_parquet_sec": float(load_sec),
        "pack_sequences_sec": float(pack_sec),
        "train_sequences": int(pk_a_train.n_sequences),
        "val_sequences": int(pk_a_val.n_sequences),
        "test_sequences": int(pk_a_test.n_sequences),
        "experiments": {},
    }

    # 5. Train & Validation selection (NO Test peeking here)
    for exp_dir_name, label_name, pk_train, mode, tl_key in exp_specs:
        em_cfg = EmConfig(
            missing_label_transition=mode,  # type: ignore[arg-type]
            max_iterations=max_iters,
            tolerance=tol,
            random_seed=seed,
            n_initializations=n_inits,
            eps=eps,
            boundary_warning_threshold=b_thresh,
            ll_drop_tolerance=ll_drop_tol,
        )
        t_em0 = time.perf_counter()
        ms_res, timings = fit_batched_bkt_em_multiseed(
            pk_train, em_cfg, initial_params_list=shared_inits
        )
        em_wall_sec = time.perf_counter() - t_em0

        # Score EVERY initialization on Validation (common binary subset) for honest selection
        init_records = []
        valid_candidates: list[tuple[EmRunResult, dict[str, Any]]] = []
        for run, tm in zip(ms_res.all_runs, timings):
            pk_val_target = pk_a_val if tl_key == "A" else (pk_b1_val if tl_key == "B1" else pk_b2_val)
            _, pred_v = predict_pre_observation_probs(pk_val_target, run.final_params)
            v_common = compute_binary_metrics(y_b_val_common, pred_v[val_common_mask])
            init_records.append(_serialize_run(run, tm, v_common))
            if run.is_valid_constraint:
                valid_candidates.append((run, v_common))

        # Select best valid run strictly by lowest Validation NLL on common_binary_subset
        if not valid_candidates:
            raise RuntimeError(f"No constraint-valid solution found for {label_name}.")
        best_by_val_run, _ = min(valid_candidates, key=lambda pair: pair[1]["nll"])
        best_by_train_run = ms_res.best_run

        selected_models[label_name] = best_by_val_run.final_params
        conv_history = [
            {
                "init_index": r.init_index,
                "history": [
                    {
                        "iteration": h.iteration,
                        "log_likelihood": h.log_likelihood,
                        "ll_delta": h.ll_delta,
                        "params": h.params,
                        "warnings": h.warnings,
                    }
                    for h in r.history
                ],
            }
            for r in ms_res.all_runs
        ]
        sel_payload = {
            "experiment": label_name,
            "missing_label_transition": mode,
            "selected_by": "lowest_validation_nll_on_common_binary_subset",
            "selected_init_index": best_by_val_run.init_index,
            "train_ll_best_init_index": best_by_train_run.init_index if best_by_train_run else None,
            "val_and_train_agree_on_best_init": bool(
                best_by_train_run and best_by_train_run.init_index == best_by_val_run.init_index
            ),
            "selected_parameters": best_by_val_run.final_params.to_dict(),
            "p_g_plus_p_s": float(best_by_val_run.final_params.p_g + best_by_val_run.final_params.p_s),
            "converged": best_by_val_run.converged,
            "iterations_run": best_by_val_run.iterations_run,
            "final_train_log_likelihood": best_by_val_run.final_log_likelihood,
            "ll_monotonic_violations": best_by_val_run.ll_monotonic_violations,
            "valid_run_count": ms_res.valid_run_count,
            "degenerate_run_count": ms_res.degenerate_run_count,
            "converged_run_count": ms_res.converged_run_count,
            "parameter_spread_across_valid_inits": _param_spread(ms_res.all_runs),
        }

        training_summaries[label_name] = sel_payload
        perf_breakdown["experiments"][label_name] = {
            "total_multiseed_sec": float(em_wall_sec),
            "sum_e_step_sec": float(sum(t["e_step_sec"] for t in timings)),
            "sum_m_step_sec": float(sum(t["m_step_sec"] for t in timings)),
            "total_iterations_across_5_inits": sum(r.iterations_run for r in ms_res.all_runs),
        }

        with open(out_base / "training" / exp_dir_name / "initialization_results.json", "w", encoding="utf-8") as f:
            json.dump(init_records, f, indent=2, ensure_ascii=False)
        with open(out_base / "training" / exp_dir_name / "selected_parameters.json", "w", encoding="utf-8") as f:
            json.dump(sel_payload, f, indent=2, ensure_ascii=False)
        with open(out_base / "training" / exp_dir_name / "convergence_history.json", "w", encoding="utf-8") as f:
            json.dump(conv_history, f, indent=2, ensure_ascii=False)
        print(f"Finished global EM {label_name} in {em_wall_sec:.2f}s", flush=True)

    # 6. Evaluate Baseline (offline F=0.0) & locked EM models A, B1, B2 on Validation & Test
    bl_cfg = cfg["baseline_offline"]
    baseline_params = Bkt4Params(
        p_l0=float(bl_cfg["p_l0"]),
        p_t=float(bl_cfg["p_t"]),
        p_g=float(bl_cfg["p_g"]),
        p_s=float(bl_cfg["p_s"]),
    )

    t_eval0 = time.perf_counter()
    eval_specs = [
        ("baseline_on_A", baseline_params, pk_a_val, pk_a_test, "A"),
        ("baseline_on_B1", baseline_params, pk_b1_val, pk_b1_test, "B"),
        ("baseline_on_B2", baseline_params, pk_b2_val, pk_b2_test, "B"),
        ("experiment_a", selected_models["A"], pk_a_val, pk_a_test, "A"),
        ("experiment_b1", selected_models["B1"], pk_b1_val, pk_b1_test, "B"),
        ("experiment_b2", selected_models["B2"], pk_b2_val, pk_b2_test, "B"),
    ]
    for model_key, m_params, pv, pt, tl_type in eval_specs:
        val_m, test_m = _evaluate_model_on_splits(
            m_params,
            pv if tl_type == "A" else pk_a_val,
            pv if tl_type == "B" else pk_b1_val,
            pt if tl_type == "A" else pk_a_test,
            pt if tl_type == "B" else pk_b1_test,
            y_a_val,
            y_b_val_common,
            val_common_mask,
            val_frac_mask,
            y_a_test,
            y_b_test_common,
            test_common_mask,
            test_frac_mask,
            timeline_type=tl_type,
        )
        val_all_metrics[model_key] = val_m
        test_all_metrics[model_key] = test_m
    eval_sec = time.perf_counter() - t_eval0
    perf_breakdown["evaluation_sec"] = float(eval_sec)

    # 7. Per-Skill Diagnostics on Train (diagnostic only, does not alter global parameters)
    print("Running per-skill diagnostics across 100 skills...", flush=True)
    ps_cfg = cfg["per_skill_diagnostics"]
    t_skill0 = time.perf_counter()
    skill_diag = _run_per_skill_diagnostics(
        df_a_train,
        df_b_train,
        min_labeled_rows=int(ps_cfg["min_labeled_rows"]),
        min_sequences=int(ps_cfg["min_sequences"]),
        n_inits=int(ps_cfg["n_initializations"]),
        max_iters=int(ps_cfg["max_iterations"]),
    )
    perf_breakdown["per_skill_diagnostics_sec"] = float(time.perf_counter() - t_skill0)

    # 8. Fractional Impact Analysis
    a_p = selected_models["A"].to_dict()
    b1_p = selected_models["B1"].to_dict()
    b2_p = selected_models["B2"].to_dict()
    fractional_impact = {
        "fractional_counts": {"train": 17309, "val": 3590, "test": 3744, "total": 24643},
        "parameter_deltas": {
            "A_minus_B1": {k: float(a_p[k] - b1_p[k]) for k in a_p},
            "B1_minus_B2": {k: float(b1_p[k] - b2_p[k]) for k in a_p},
            "A_minus_B2": {k: float(a_p[k] - b2_p[k]) for k in a_p},
        },
        "validation_common_binary_comparison": {
            k: val_all_metrics[k]["common_binary_subset"]
            for k in ("baseline_on_A", "baseline_on_B1", "experiment_a", "experiment_b1", "experiment_b2")
        },
        "test_common_binary_comparison": {
            k: test_all_metrics[k]["common_binary_subset"]
            for k in ("baseline_on_A", "baseline_on_B1", "experiment_a", "experiment_b1", "experiment_b2")
        },
        "experiment_a_fractional_only_metrics": {
            "val": val_all_metrics["experiment_a"]["fractional_only_threshold_0_70"],
            "test": test_all_metrics["experiment_a"]["fractional_only_threshold_0_70"],
            "baseline_val": val_all_metrics["baseline_on_A"]["fractional_only_threshold_0_70"],
            "baseline_test": test_all_metrics["baseline_on_A"]["fractional_only_threshold_0_70"],
        },
    }

    # 9. Reproducibility Check (re-run init 0 of B1 independently and assert exact 0 drift)
    repro_cfg = EmConfig(
        missing_label_transition="learn",
        max_iterations=max_iters,
        tolerance=tol,
        random_seed=seed,
        n_initializations=n_inits,
        eps=eps,
    )
    repro_run, _ = fit_batched_bkt_em_single(pk_b1_train, shared_inits[0], repro_cfg, init_index=0)
    with open(out_base / "training" / "experiment_b1" / "initialization_results.json", "r", encoding="utf-8") as f:
        b1_inits_saved = json.load(f)
    orig_0 = b1_inits_saved[0]["final_params"]
    repro_0 = repro_run.final_params.to_dict()
    max_repro_diff = max(abs(orig_0[k] - repro_0[k]) for k in orig_0)
    reproducibility_payload = {
        "verified": max_repro_diff < 1e-14,
        "max_abs_param_drift_on_repeat": float(max_repro_diff),
        "seed": seed,
        "init_0_original": orig_0,
        "init_0_repeated": repro_0,
    }

    current_mem_mb, peak_mem_mb = _get_process_memory_mb()
    perf_breakdown["total_wall_sec"] = float(time.perf_counter() - overall_start)
    perf_breakdown["process_peak_rss_mb"] = float(peak_mem_mb)
    perf_breakdown["process_final_rss_mb"] = float(current_mem_mb)

    param_comp = {
        "baseline_offline": baseline_params.to_dict(),
        "experiment_a": a_p,
        "experiment_b1": b1_p,
        "experiment_b2": b2_p,
    }
    conv_diag = {
        k: {
            "valid_run_count": training_summaries[k]["valid_run_count"],
            "degenerate_run_count": training_summaries[k]["degenerate_run_count"],
            "converged_run_count": training_summaries[k]["converged_run_count"],
            "ll_monotonic_violations": training_summaries[k]["ll_monotonic_violations"],
            "parameter_spread_across_valid_inits": training_summaries[k]["parameter_spread_across_valid_inits"],
        }
        for k in ("A", "B1", "B2")
    }
    final_comp = {
        "common_binary_subset_test": {
            k: test_all_metrics[k]["common_binary_subset"]
            for k in ("baseline_on_A", "baseline_on_B1", "baseline_on_B2", "experiment_a", "experiment_b1", "experiment_b2")
        },
        "selected_parameters": param_comp,
    }

    # Save all JSON artifacts
    with open(out_base / "config" / "experiment_config.json", "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2, ensure_ascii=False)
    with open(out_base / "metadata" / "input_hashes.json", "w", encoding="utf-8") as f:
        json.dump(input_hashes, f, indent=2, ensure_ascii=False)
    with open(out_base / "metadata" / "run_metadata.json", "w", encoding="utf-8") as f:
        json.dump(
            {
                "python_version": sys.version,
                "random_seed": seed,
                "algorithm_version": "batched_rabiner_em_v1_exact_stage3",
                "offline_only": True,
                "production_parameters_unchanged": True,
            },
            f,
            indent=2,
            ensure_ascii=False,
        )
    with open(out_base / "validation" / "validation_metrics.json", "w", encoding="utf-8") as f:
        json.dump(val_all_metrics, f, indent=2, ensure_ascii=False)
    with open(out_base / "validation" / "parameter_comparison.json", "w", encoding="utf-8") as f:
        json.dump(param_comp, f, indent=2, ensure_ascii=False)
    with open(out_base / "validation" / "skill_diagnostics.json", "w", encoding="utf-8") as f:
        json.dump(skill_diag, f, indent=2, ensure_ascii=False)
    with open(out_base / "test" / "test_metrics.json", "w", encoding="utf-8") as f:
        json.dump(test_all_metrics, f, indent=2, ensure_ascii=False)
    with open(out_base / "test" / "final_comparison.json", "w", encoding="utf-8") as f:
        json.dump(final_comp, f, indent=2, ensure_ascii=False)
    with open(out_base / "diagnostics" / "training_performance.json", "w", encoding="utf-8") as f:
        json.dump(perf_breakdown, f, indent=2, ensure_ascii=False)
    with open(out_base / "diagnostics" / "convergence_diagnostics.json", "w", encoding="utf-8") as f:
        json.dump(conv_diag, f, indent=2, ensure_ascii=False)
    with open(out_base / "diagnostics" / "fractional_impact.json", "w", encoding="utf-8") as f:
        json.dump(fractional_impact, f, indent=2, ensure_ascii=False)
    with open(out_base / "diagnostics" / "reproducibility.json", "w", encoding="utf-8") as f:
        json.dump(reproducibility_payload, f, indent=2, ensure_ascii=False)

    return {
        "parameters": param_comp,
        "test_common": final_comp["common_binary_subset_test"],
        "performance": perf_breakdown,
    }


if __name__ == "__main__":
    res = main()
    print("STAGE 4 COMPLETED IN", round(res["performance"]["total_wall_sec"], 2), "s")
    print("PARAMS:", json.dumps(res["parameters"], indent=2))
    for k, m in res["test_common"].items():
        print(f"TEST {k}: NLL={m['nll']:.5f}, Brier={m['brier_score']:.5f}, Acc={m['accuracy']:.5f}, F1={m['f1']:.5f}, AUC={m['roc_auc']:.5f}, ECE={m['ece']:.5f}")
