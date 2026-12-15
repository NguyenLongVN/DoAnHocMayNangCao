from __future__ import annotations

import csv
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "experiments" / "phase5"))
sys.path.insert(0, str(REPO_ROOT / "experiments" / "phase7" / "scripts"))

from bkt.evaluation import compute_binary_metrics  # noqa: E402
from bkt.forget_em import Bkt5Params  # noqa: E402
from phase7_4_3_baseline_bkt4_benchmark import _gap_subgroup_metrics, _predict_5param_aligned  # noqa: E402

DATA_DIR = REPO_ROOT / "experiments" / "phase7" / "data" / "phase7_4"
RES_DIR = REPO_ROOT / "experiments" / "phase7" / "results" / "phase7_4"
OUT_DIR = RES_DIR / "bkt5_final_eval"


def main() -> None:
    t0 = time.perf_counter()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Load all 5 BKT5 initialization results (seed=42, init_index 0..4)
    init_records: list[dict[str, Any]] = []
    for idx in range(5):
        p = RES_DIR / f"bkt5_seed_42_init{idx}" / "bkt5_result.json"
        init_records.append(json.loads(p.read_text(encoding="utf-8")))

    valid_runs = [r for r in init_records if r["is_valid_constraint"] and not r["is_degenerate"]]
    selected = min(valid_runs, key=lambda r: (float(r["validation_nll"]), int(r["init_index"])))

    param_keys = ("p_l0", "p_t", "p_g", "p_s", "p_f")
    stability = {
        k: {
            "mean": float(np.mean([r["final_params"][k] for r in init_records])),
            "std": float(np.std([r["final_params"][k] for r in init_records])),
            "min": float(np.min([r["final_params"][k] for r in init_records])),
            "max": float(np.max([r["final_params"][k] for r in init_records])),
            "range": float(np.max([r["final_params"][k] for r in init_records]) - np.min([r["final_params"][k] for r in init_records])),
        }
        for k in param_keys
    }

    selection_manifest = {
        "selected_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "selection_criterion": "lowest_unrounded_validation_nll_among_valid_non_degenerate_runs",
        "note": "5 initializations generated from seed=42 (init_index 0..4), not 5 independent random seeds.",
        "selected_init_index": selected["init_index"],
        "selected_validation_nll": selected["validation_nll"],
        "selected_train_log_likelihood": selected["train_log_likelihood"],
        "selected_iterations_run": selected["iterations_run"],
        "locked_params": selected["final_params"],
        "all_5_initializations_summary": [
            {
                "init_index": r["init_index"],
                "converged": r["converged"],
                "iterations_run": r["iterations_run"],
                "ll_monotonic_violations": r["ll_monotonic_violations"],
                "is_valid_constraint": r["is_valid_constraint"],
                "is_degenerate": r["is_degenerate"],
                "boundary_warnings": r["boundary_warnings"],
                "diagnostic_warnings": r["diagnostic_warnings"],
                "train_log_likelihood": r["train_log_likelihood"],
                "validation_nll": r["validation_nll"],
                "validation_auc": r["validation_metrics"]["roc_auc"],
                "validation_ece": r["validation_metrics"]["ece"],
                "final_params": r["final_params"],
            }
            for r in init_records
        ],
        "parameter_stability_across_5_inits": stability,
    }
    (OUT_DIR / "model_selection_manifest.json").write_text(
        json.dumps(selection_manifest, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    print(f"Selected BKT5 init_index={selected['init_index']}, Val NLL={selected['validation_nll']:.12f}")

    # 2. One-time Test evaluation for locked BKT5
    test_df = pd.read_parquet(DATA_DIR / "test" / "test.parquet")
    bkt5_params = Bkt5Params(**selected["final_params"])
    _, bkt5_test_p = _predict_5param_aligned(test_df, bkt5_params)
    bkt5_test_m = compute_binary_metrics(test_df["correct"].to_numpy(), bkt5_test_p)
    bkt5_test_subgroups = _gap_subgroup_metrics(test_df, bkt5_test_p)

    # 3. Load Baseline & BKT4 results from 7.4.3
    bench_743 = json.loads((RES_DIR / "baseline_bkt4" / "benchmark_results.json").read_text(encoding="utf-8"))
    base_ref = bench_743["baseline_production_ref"]
    bkt4_ref = bench_743["bkt4_em"]

    final_cmp = {
        "evaluated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "elapsed_sec": round(time.perf_counter() - t0, 2),
        "test_observations": int(len(test_df)),
        "models": {
            "production_ref": base_ref,
            "bkt4_em": {
                "params": bkt4_ref["selected_params"],
                "val_metrics": bkt4_ref["val_metrics"],
                "test_metrics": bkt4_ref["test_metrics"],
                "test_gap_subgroups": bkt4_ref["test_gap_subgroups"],
            },
            "bkt5_em": {
                "selected_init_index": selected["init_index"],
                "params": selected["final_params"],
                "val_metrics": selected["validation_metrics"],
                "test_metrics": {k: v for k, v in bkt5_test_m.items() if k != "reliability_bins"},
                "test_gap_subgroups": bkt5_test_subgroups,
            },
        },
    }
    (OUT_DIR / "final_test_comparison.json").write_text(
        json.dumps(final_cmp, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    csv_path = OUT_DIR / "final_test_comparison.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["model", "p_l0", "p_t", "p_g", "p_s", "p_f", "val_nll", "test_nll", "test_brier", "test_acc", "test_f1", "test_auc", "test_ece"])
        for label, m in (
            ("Production Ref", final_cmp["models"]["production_ref"]),
            ("BKT4 EM (P_F=0)", final_cmp["models"]["bkt4_em"]),
            ("BKT5 EM (Selected)", final_cmp["models"]["bkt5_em"]),
        ):
            p = m["params"]
            vm = m["val_metrics"]
            tm = m["test_metrics"]
            w.writerow([
                label,
                round(p["p_l0"], 6), round(p["p_t"], 6), round(p["p_g"], 6), round(p["p_s"], 6), round(p["p_f"], 6),
                round(vm["nll"], 6), round(tm["nll"], 6), round(tm["brier_score"], 6),
                round(tm["accuracy"], 6), round(tm["f1"], 6), round(tm["roc_auc"], 6), round(tm["ece"], 6),
            ])

    print(
        f"BKT5 Test NLL={bkt5_test_m['nll']:.6f}, AUC={bkt5_test_m['roc_auc']:.6f}, "
        f"ECE={bkt5_test_m['ece']:.6f}, Brier={bkt5_test_m['brier_score']:.6f}"
    )
    print("BKT5 Test Subgroups:", json.dumps(bkt5_test_subgroups))


if __name__ == "__main__":
    main()
