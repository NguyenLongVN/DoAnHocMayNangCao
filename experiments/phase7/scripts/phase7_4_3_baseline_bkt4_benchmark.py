from __future__ import annotations

import csv
import json
import sys
import time
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "experiments" / "phase5"))

from bkt.batched_em import fit_batched_bkt_em_multiseed, pack_dataframe_for_bkt  # noqa: E402
from bkt.evaluation import compute_binary_metrics, predict_pre_observation_probs  # noqa: E402
from bkt.forget_em import (  # noqa: E402
    Bkt5Params,
    ForgetSequenceData,
    batched_forward_backward_5param,
    pack_forget_sequences,
)
from bkt.schemas import Bkt4Params, EmConfig  # noqa: E402

DATA_DIR = REPO_ROOT / "experiments" / "phase7" / "data" / "phase7_4"
OUT_DIR = REPO_ROOT / "experiments" / "phase7" / "results" / "phase7_4" / "baseline_bkt4"

BASELINE_5 = Bkt5Params(p_l0=0.25, p_t=0.15, p_g=0.25, p_s=0.10, p_f=0.03)
SEED = 42


def _df_to_forget_sequences(df: pd.DataFrame) -> list[ForgetSequenceData]:
    stu = df["student_id"].to_numpy(dtype=np.int64)
    sk = df["skill_id"].to_numpy(dtype=np.int64)
    idx_arr = df["student_interaction_index"].to_numpy(dtype=np.int64)
    dt_arr = df["delta_days"].to_numpy(dtype=np.float64)
    corr_arr = df["correct"].to_numpy(dtype=np.int8)
    obs_arr = df["label_observed"].to_numpy(dtype=np.bool_)

    same_seq = (stu[1:] == stu[:-1]) & (sk[1:] == sk[:-1])
    starts = np.concatenate(([0], np.flatnonzero(~same_seq) + 1))
    ends = np.concatenate((starts[1:], [len(df)]))

    seqs: list[ForgetSequenceData] = []
    for s, e in zip(starts, ends):
        seqs.append(
            ForgetSequenceData(
                student_id=int(stu[s]),
                skill_id=int(sk[s]),
                student_interaction_index=idx_arr[s:e],
                delta_days=dt_arr[s:e],
                correct=corr_arr[s:e],
                label_observed=obs_arr[s:e],
            )
        )
    return seqs


def _predict_5param_aligned(df: pd.DataFrame, params: Bkt5Params) -> tuple[np.ndarray, np.ndarray]:
    """Compute pre-observation predicted probability aligned 1-to-1 with df rows (sorted by student, skill, index)."""
    seqs = _df_to_forget_sequences(df)
    packed = pack_forget_sequences(seqs)
    _, prior_list, _, _, _, _ = batched_forward_backward_5param(packed, params, missing_label_transition="learn")

    # Map back from packed (desc length) to sequence order
    lengths = [len(s.student_interaction_index) for s in seqs]
    indexed = sorted(enumerate(seqs), key=lambda x: (-len(x[1].student_interaction_index), x[0]))
    seq_priors: dict[int, np.ndarray] = {}
    for packed_i, (orig_i, s) in enumerate(indexed):
        L = len(s.student_interaction_index)
        arr = np.empty(L, dtype=np.float64)
        for t in range(L):
            arr[t] = prior_list[t][packed_i]
        seq_priors[orig_i] = arr

    priors_flat = np.concatenate([seq_priors[i] for i in range(len(seqs))])
    p_pred = priors_flat * (1.0 - float(params.p_s)) + (1.0 - priors_flat) * float(params.p_g)
    return priors_flat, p_pred


def _gap_subgroup_metrics(df: pd.DataFrame, p_pred: np.ndarray) -> dict[str, Any]:
    y = df["correct"].to_numpy(dtype=np.int64)
    dt = df["delta_days"].to_numpy(dtype=np.float64)
    is_followup = df["student_interaction_index"].to_numpy(dtype=np.int64) > 1

    groups = {
        "gap_lt_1d_followup": is_followup & (dt < 1.0),
        "gap_1_to_3d": is_followup & (dt >= 1.0) & (dt < 3.0),
        "gap_3_to_7d": is_followup & (dt >= 3.0) & (dt < 7.0),
        "gap_7_to_14d": is_followup & (dt >= 7.0) & (dt < 14.0),
        "gap_ge_14d": is_followup & (dt >= 14.0),
    }
    out: dict[str, Any] = {}
    for gname, mask in groups.items():
        cnt = int(np.sum(mask))
        if cnt < 10:
            out[gname] = {"count": cnt, "status": "INSUFFICIENT_SAMPLES"}
            continue
        m = compute_binary_metrics(y[mask], p_pred[mask])
        out[gname] = {
            "count": cnt,
            "positive_rate": round(float(np.mean(y[mask])), 6),
            "nll": round(m["nll"], 6),
            "brier_score": round(m["brier_score"], 6),
            "auc": round(m["roc_auc"], 6) if m["roc_auc"] is not None else None,
            "ece": round(m["ece"], 6),
            "accuracy": round(m["accuracy"], 6),
        }
    return out


def main() -> None:
    t0 = time.perf_counter()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    train_df = pd.read_parquet(DATA_DIR / "train" / "train.parquet")
    val_df = pd.read_parquet(DATA_DIR / "validation" / "validation.parquet")
    test_df = pd.read_parquet(DATA_DIR / "test" / "test.parquet")

    print(f"Loaded Train={len(train_df):,}, Val={len(val_df):,}, Test={len(test_df):,}")

    # 1. Production Baseline (P_F = 0.03) on Val & Test
    _, base_val_p = _predict_5param_aligned(val_df, BASELINE_5)
    _, base_test_p = _predict_5param_aligned(test_df, BASELINE_5)
    base_val_m = compute_binary_metrics(val_df["correct"].to_numpy(), base_val_p)
    base_test_m = compute_binary_metrics(test_df["correct"].to_numpy(), base_test_p)
    base_test_subgroups = _gap_subgroup_metrics(test_df, base_test_p)
    print(f"Baseline Val NLL={base_val_m['nll']:.6f}, Test NLL={base_test_m['nll']:.6f}, Test AUC={base_test_m['roc_auc']:.6f}")

    # 2. BKT4 EM (P_F = 0.0) on Train with 5 seeds (Phase 5 config)
    packed_train = pack_dataframe_for_bkt(train_df, missing_label_transition="learn")
    packed_val = pack_dataframe_for_bkt(val_df, missing_label_transition="learn")
    packed_test = pack_dataframe_for_bkt(test_df, missing_label_transition="learn")

    em_cfg = EmConfig(
        missing_label_transition="learn",
        max_iterations=150,
        tolerance=1e-6,
        random_seed=SEED,
        n_initializations=5,
    )
    bkt4_res, bkt4_timings = fit_batched_bkt_em_multiseed(packed_train, em_cfg)

    init_rows = []
    val_y = val_df["correct"].to_numpy()
    best_val_nll = float("inf")
    selected_run = None

    for r in bkt4_res.all_runs:
        _, val_p = predict_pre_observation_probs(packed_val, r.final_params)
        vm = compute_binary_metrics(val_y, val_p)
        row = {
            "init_index": r.init_index,
            "converged": r.converged,
            "is_valid_constraint": r.is_valid_constraint,
            "iterations_run": r.iterations_run,
            "train_log_likelihood": round(r.final_log_likelihood, 6),
            "val_nll": round(vm["nll"], 6),
            "val_auc": round(vm["roc_auc"], 6) if vm["roc_auc"] is not None else None,
            "val_brier": round(vm["brier_score"], 6),
            "val_ece": round(vm["ece"], 6),
            "p_l0": round(r.final_params.p_l0, 6),
            "p_t": round(r.final_params.p_t, 6),
            "p_g": round(r.final_params.p_g, 6),
            "p_s": round(r.final_params.p_s, 6),
        }
        init_rows.append(row)
        if r.is_valid_constraint and vm["nll"] < best_val_nll:
            best_val_nll = vm["nll"]
            selected_run = (r, vm)

    assert selected_run is not None
    sel_run, bkt4_val_m = selected_run
    _, bkt4_test_p = predict_pre_observation_probs(packed_test, sel_run.final_params)
    bkt4_test_m = compute_binary_metrics(test_df["correct"].to_numpy(), bkt4_test_p)
    bkt4_test_subgroups = _gap_subgroup_metrics(test_df, bkt4_test_p)

    # Multi-seed summary stats
    param_arrs = {
        k: np.array([row[k] for row in init_rows], dtype=np.float64)
        for k in ("p_l0", "p_t", "p_g", "p_s", "val_nll")
    }
    multiseed_summary = {
        k: {
            "mean": round(float(np.mean(v)), 6),
            "std": round(float(np.std(v)), 6),
            "min": round(float(np.min(v)), 6),
            "max": round(float(np.max(v)), 6),
        }
        for k, v in param_arrs.items()
    }

    summary = {
        "run_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "elapsed_sec": round(time.perf_counter() - t0, 2),
        "seed": SEED,
        "dataset": "ASSISTments 2012-2013 (Phase 7.4 splits)",
        "baseline_production_ref": {
            "params": BASELINE_5.to_dict(),
            "val_metrics": {k: v for k, v in base_val_m.items() if k != "reliability_bins"},
            "test_metrics": {k: v for k, v in base_test_m.items() if k != "reliability_bins"},
            "test_gap_subgroups": base_test_subgroups,
        },
        "bkt4_em": {
            "selected_init_index": sel_run.init_index,
            "selected_params": {**asdict(sel_run.final_params), "p_f": 0.0},
            "val_metrics": {k: v for k, v in bkt4_val_m.items() if k != "reliability_bins"},
            "test_metrics": {k: v for k, v in bkt4_test_m.items() if k != "reliability_bins"},
            "test_gap_subgroups": bkt4_test_subgroups,
            "all_initializations": init_rows,
            "multiseed_summary": multiseed_summary,
            "converged_count": bkt4_res.converged_run_count,
            "degenerate_count": bkt4_res.degenerate_run_count,
        },
    }

    (OUT_DIR / "benchmark_results.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    (OUT_DIR / "bkt4_config.json").write_text(json.dumps(asdict(em_cfg), indent=2), encoding="utf-8")

    # CSV comparison table
    csv_path = OUT_DIR / "benchmark_comparison.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["model", "split", "p_l0", "p_t", "p_g", "p_s", "p_f", "nll", "brier", "accuracy", "f1", "roc_auc", "ece"])
        for name, p_dict, vm, tm in (
            ("Baseline (Prod Ref)", BASELINE_5.to_dict(), base_val_m, base_test_m),
            ("BKT4 EM (Selected)", {**asdict(sel_run.final_params), "p_f": 0.0}, bkt4_val_m, bkt4_test_m),
        ):
            for sp, m in (("validation", vm), ("test", tm)):
                w.writerow([
                    name, sp,
                    round(p_dict["p_l0"], 6), round(p_dict["p_t"], 6),
                    round(p_dict["p_g"], 6), round(p_dict["p_s"], 6), round(p_dict["p_f"], 6),
                    round(m["nll"], 6), round(m["brier_score"], 6),
                    round(m["accuracy"], 6), round(m["f1"], 6),
                    round(m["roc_auc"], 6) if m["roc_auc"] is not None else "",
                    round(m["ece"], 6),
                ])

    print(f"BKT4 Selected (init={sel_run.init_index}): {asdict(sel_run.final_params)}")
    print(f"BKT4 Val NLL={bkt4_val_m['nll']:.6f}, Test NLL={bkt4_test_m['nll']:.6f}, Test AUC={bkt4_test_m['roc_auc']:.6f}, ECE={bkt4_test_m['ece']:.6f}")
    print("DONE in", summary["elapsed_sec"], "s")


if __name__ == "__main__":
    main()
