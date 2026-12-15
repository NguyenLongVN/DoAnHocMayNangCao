from __future__ import annotations

import argparse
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

from bkt.forget_em import (  # noqa: E402
    Bkt5Params,
    ForgetEmConfig,
    ForgetSequenceData,
    evaluate_5param_on_packed,
    fit_forget_bkt_em_single,
    generate_5param_initial_params_list,
    pack_forget_sequences,
)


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

    return [
        ForgetSequenceData(
            student_id=int(stu[s]),
            skill_id=int(sk[s]),
            student_interaction_index=idx_arr[s:e],
            delta_days=dt_arr[s:e],
            correct=corr_arr[s:e],
            label_observed=obs_arr[s:e],
        )
        for s, e in zip(starts, ends)
    ]


def _resolve_parquet(dir_or_file: Path, default_name: str) -> Path:
    if dir_or_file.is_file():
        return dir_or_file
    cand = dir_or_file / default_name
    if cand.exists():
        return cand
    parquets = sorted(dir_or_file.glob("*.parquet"))
    if not parquets:
        raise FileNotFoundError(f"No parquet file found in {dir_or_file}")
    return parquets[0]


def main() -> None:
    parser = argparse.ArgumentParser(description="Phase 7.4.4 — Offline BKT5 (with Forget P(F)) EM Fine-Tuning")
    parser.add_argument("--train", required=True, help="Path to train directory or parquet file")
    parser.add_argument("--validation", required=True, help="Path to validation directory or parquet file")
    parser.add_argument("--config", required=True, help="Path to bkt5_research.json")
    parser.add_argument("--seed", type=int, default=42, help="Random seed for initialization")
    parser.add_argument("--max-iterations", type=int, default=500, help="Maximum EM iterations")
    parser.add_argument("--tolerance", type=float, default=1e-6, help="EM convergence tolerance")
    parser.add_argument("--init-index", type=int, default=0, help="Initialization index (0..n_initializations-1)")
    parser.add_argument("--output", required=True, help="Output directory for checkpoints, logs, and results")
    args = parser.parse_args()

    out_dir = Path(args.output)
    out_dir.mkdir(parents=True, exist_ok=True)
    cfg_raw = json.loads(Path(args.config).read_text(encoding="utf-8"))

    em_cfg = ForgetEmConfig(
        missing_label_transition=cfg_raw.get("missing_label_transition", "learn"),
        max_iterations=int(args.max_iterations),
        tolerance=float(args.tolerance),
        random_seed=int(args.seed),
        n_initializations=int(cfg_raw.get("n_initializations", 5)),
        eps=float(cfg_raw.get("eps", 1e-6)),
        eps_f=float(cfg_raw.get("eps_f", 1e-6)),
        max_p_f=float(cfg_raw.get("max_p_f", 0.95)),
        boundary_warning_threshold=float(cfg_raw.get("boundary_warning_threshold", 1e-4)),
        min_denom=float(cfg_raw.get("min_denom", 1e-12)),
        ll_drop_tolerance=float(cfg_raw.get("ll_drop_tolerance", 1e-7)),
        fit_forget=bool(cfg_raw.get("fit_forget", True)),
    )

    train_path = _resolve_parquet(Path(args.train), "train.parquet")
    val_path = _resolve_parquet(Path(args.validation), "validation.parquet")

    print(f"[Phase 7.4.4] Loading Train={train_path} & Validation={val_path} ...")
    t0 = time.perf_counter()
    train_df = pd.read_parquet(train_path)
    val_df = pd.read_parquet(val_path)

    packed_train = pack_forget_sequences(_df_to_forget_sequences(train_df))
    packed_val = pack_forget_sequences(_df_to_forget_sequences(val_df))

    inits = generate_5param_initial_params_list(
        em_cfg.n_initializations,
        random_seed=em_cfg.random_seed,
        fit_forget=em_cfg.fit_forget,
    )
    if args.init_index < 0 or args.init_index >= len(inits):
        raise ValueError(f"--init-index must be in [0, {len(inits) - 1}]")
    init_params: Bkt5Params = inits[args.init_index]

    print(f"[Phase 7.4.4] Running BKT5 EM (seed={args.seed}, init_index={args.init_index}, max_iter={em_cfg.max_iterations}, tol={em_cfg.tolerance}) ...")
    run_res = fit_forget_bkt_em_single(packed_train, init_params, em_cfg, init_index=args.init_index)
    val_metrics = evaluate_5param_on_packed(
        packed_val,
        run_res.final_params,
        missing_label_transition=em_cfg.missing_label_transition,
    )
    elapsed = round(time.perf_counter() - t0, 2)

    # Save per-iteration EM log CSV
    iter_log_path = out_dir / "em_iteration_log.csv"
    with iter_log_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["iteration", "log_likelihood", "ll_delta", "p_l0", "p_t", "p_g", "p_s", "p_f", "warnings"])
        for rec in run_res.history:
            w.writerow([
                rec.iteration,
                rec.log_likelihood,
                rec.ll_delta,
                rec.params.get("p_l0"),
                rec.params.get("p_t"),
                rec.params.get("p_g"),
                rec.params.get("p_s"),
                rec.params.get("p_f"),
                ";".join(rec.warnings),
            ])

    result_payload: dict[str, Any] = {
        "completed_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "elapsed_sec": elapsed,
        "seed": args.seed,
        "init_index": args.init_index,
        "config": asdict(em_cfg),
        "initial_params": run_res.init_params.to_dict(),
        "final_params": run_res.final_params.to_dict(),
        "train_log_likelihood": run_res.final_log_likelihood,
        "validation_metrics": {k: v for k, v in val_metrics.items() if k != "reliability_bins"},
        "validation_nll": val_metrics["nll"],
        "converged": run_res.converged,
        "iterations_run": run_res.iterations_run,
        "is_valid_constraint": run_res.is_valid_constraint,
        "is_degenerate": run_res.is_degenerate,
        "ll_monotonic_violations": run_res.ll_monotonic_violations,
        "boundary_warnings": run_res.boundary_warnings,
        "diagnostic_warnings": run_res.diagnostic_warnings,
    }
    (out_dir / "bkt5_result.json").write_text(json.dumps(result_payload, indent=2, ensure_ascii=False), encoding="utf-8")
    (out_dir / "checkpoint_params.json").write_text(json.dumps(run_res.final_params.to_dict(), indent=2), encoding="utf-8")

    print(
        f"[Phase 7.4.4] DONE in {elapsed}s | converged={run_res.converged} iter={run_res.iterations_run} "
        f"| TrainLL={run_res.final_log_likelihood:.2f} | ValNLL={val_metrics['nll']:.6f} "
        f"| Params={run_res.final_params.to_dict()}"
    )


if __name__ == "__main__":
    main()
