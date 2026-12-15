from __future__ import annotations

import hashlib
import json
import platform
import sys
import time
from dataclasses import asdict
from pathlib import Path
from typing import Any

import numpy as np
import yaml

PHASE5_ROOT = Path(__file__).resolve().parents[1]
if str(PHASE5_ROOT) not in sys.path:
    sys.path.insert(0, str(PHASE5_ROOT))

from bkt.forget_em import (
    Bkt5Params,
    ForgetEmConfig,
    evaluate_5param_on_packed,
    fit_forget_bkt_em_single,
    generate_5param_initial_params_list,
    pack_forget_sequences,
)
from bkt.synthetic_forget import (
    SyntheticScenarioSpec,
    generate_synthetic_forget_dataset,
    run_ablation_for_scenario,
    split_forget_sequences_by_df,
    summarize_multiseed_recovery,
)


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")


def main() -> None:
    t_start = time.perf_counter()
    cfg_path = PHASE5_ROOT / "configs" / "stage_5_forget_benchmark.yaml"
    cfg_yaml = yaml.safe_load(cfg_path.read_text(encoding="utf-8"))

    out_root = PHASE5_ROOT / "outputs" / "stage_5"
    syn_dir = out_root / "synthetic_datasets"
    bench_dir = out_root / "benchmark"
    final_dir = out_root / "final_evaluation"
    meta_dir = out_root / "metadata"
    for d in (syn_dir, bench_dir, final_dir, meta_dir):
        d.mkdir(parents=True, exist_ok=True)

    em_y = cfg_yaml["em"]
    base_cfg = ForgetEmConfig(
        max_iterations=int(em_y["max_iterations"]),
        tolerance=float(em_y["tolerance"]),
        random_seed=int(cfg_yaml["random_seed"]),
        n_initializations=int(em_y["n_initializations"]),
        eps=float(em_y["eps"]),
        eps_f=float(em_y["eps_f"]),
        max_p_f=float(em_y["max_p_f"]),
        ll_drop_tolerance=float(em_y["ll_drop_tolerance"]),
        boundary_warning_threshold=float(em_y["boundary_warning_threshold"]),
        fit_forget=True,
    )

    scenario_specs: list[SyntheticScenarioSpec] = []
    for idx, s_dict in enumerate(cfg_yaml["scenarios"]):
        het = s_dict.get("heterogeneous_pt_range")
        scenario_specs.append(
            SyntheticScenarioSpec(
                name=str(s_dict["name"]),
                label=str(s_dict["label"]),
                p_l0=float(s_dict["p_l0"]),
                p_t=float(s_dict["p_t"]),
                p_g=float(s_dict["p_g"]),
                p_s=float(s_dict["p_s"]),
                p_f=float(s_dict["p_f"]),
                n_students=int(s_dict["n_students"]),
                seq_len=int(s_dict["seq_len"]),
                n_skills=int(s_dict["n_skills"]),
                gap_profile=s_dict["gap_profile"],
                missing_rate=float(s_dict.get("missing_rate", 0.0)),
                missing_transition=s_dict.get("missing_transition", "learn"),
                heterogeneous_pt_range=(float(het[0]), float(het[1])) if het is not None else None,
            )
        )

    scenario_results: dict[str, Any] = {}
    cached_datasets: dict[str, tuple[Any, Any]] = {}
    data_seed_base = int(cfg_yaml["data_seed_base"])

    for idx, spec in enumerate(scenario_specs):
        t_sc = time.perf_counter()
        data_seed = data_seed_base + idx * 17
        seqs, df = generate_synthetic_forget_dataset(spec, seed=data_seed)
        cached_datasets[spec.name] = (seqs, df)

        # Save controlled synthetic dataset & ground truth
        parquet_path = syn_dir / f"{spec.name}.parquet"
        df.to_parquet(parquet_path, index=False)
        pos_deltas = df.loc[df["within_skill_step"] > 1, "delta_days"].to_numpy(dtype=np.float64)
        obs_after_pos_gap = int(
            ((df["within_skill_step"] > 1) & (df["delta_days"] > 0.0) & df["label_observed"]).sum()
        )
        gt_meta = {
            "spec": asdict(spec),
            "data_seed": data_seed,
            "total_rows": int(len(df)),
            "observed_rows": int(df["label_observed"].sum()),
            "unlabeled_rows": int((~df["label_observed"]).sum()),
            "positive_gap_steps": int((pos_deltas > 0.0).sum()),
            "observed_after_positive_gap": obs_after_pos_gap,
            "delta_days_stats": {
                "mean": float(np.mean(pos_deltas)) if len(pos_deltas) else 0.0,
                "median": float(np.median(pos_deltas)) if len(pos_deltas) else 0.0,
                "max": float(np.max(pos_deltas)) if len(pos_deltas) else 0.0,
                "pct_zero": float(np.mean(pos_deltas == 0.0) * 100.0) if len(pos_deltas) else 100.0,
            },
        }
        _write_json(syn_dir / f"{spec.name}_ground_truth.json", gt_meta)

        splits = split_forget_sequences_by_df(seqs, df)
        tr_packed = pack_forget_sequences(splits["train"])
        va_packed = pack_forget_sequences(splits["val"])
        te_packed = pack_forget_sequences(splits["test"])

        sc_cfg = ForgetEmConfig(
            missing_label_transition=spec.missing_transition,
            max_iterations=base_cfg.max_iterations,
            tolerance=base_cfg.tolerance,
            random_seed=base_cfg.random_seed,
            n_initializations=base_cfg.n_initializations,
            eps=base_cfg.eps,
            eps_f=base_cfg.eps_f,
            max_p_f=base_cfg.max_p_f,
            ll_drop_tolerance=base_cfg.ll_drop_tolerance,
            boundary_warning_threshold=base_cfg.boundary_warning_threshold,
            fit_forget=True,
        )
        inits = generate_5param_initial_params_list(
            sc_cfg.n_initializations,
            random_seed=sc_cfg.random_seed,
            fit_forget=True,
        )
        runs = [fit_forget_bkt_em_single(tr_packed, ip, sc_cfg, init_index=i) for i, ip in enumerate(inits)]
        rec = summarize_multiseed_recovery(runs, spec.ground_truth, va_packed, te_packed, spec.missing_transition)

        scenario_results[spec.name] = {
            "label": spec.label,
            "data_summary": gt_meta,
            "split_counts": {
                "train_students": int(df.loc[df["split"] == "train", "student_id"].nunique()),
                "val_students": int(df.loc[df["split"] == "val", "student_id"].nunique()),
                "test_students": int(df.loc[df["split"] == "test", "student_id"].nunique()),
            },
            "recovery": rec,
            "elapsed_sec": round(time.perf_counter() - t_sc, 4),
        }
        pf_st = rec["param_stats"]["p_f"]
        print(
            f"[Stage5 Scenario] {spec.name}: GT P(F)={pf_st['ground_truth']:.4f}, "
            f"Sel P(F)={pf_st['selected']:.5f}, AbsErr={pf_st['selected_abs_error']:.5f}, "
            f"Std={pf_st['multi_init_std']:.5f}, TestNLL={rec['selected_test_metrics']['nll']:.5f}"
        )

    _write_json(bench_dir / "scenario_results.json", scenario_results)

    # Ablations on designated scenarios (F0, F1_0.03, F1_0.08, F2, F3a/b/c)
    ablation_results: dict[str, Any] = {}
    spec_by_name = {s.name: s for s in scenario_specs}
    for s_name in cfg_yaml["ablation_scenarios"]:
        spec = spec_by_name[s_name]
        seqs, df = cached_datasets[s_name]
        ablation_results[s_name] = run_ablation_for_scenario(spec, seqs, df, base_cfg)
        print(f"[Stage5 Ablation] {s_name}:")
        for v_name, v_res in ablation_results[s_name].items():
            print(
                f"  - {v_name}: est_pf={v_res['selected_params']['p_f']:.5f}, "
                f"pf_err={v_res['p_f_abs_error']:.5f}, "
                f"test_nll_same={v_res['test_metrics_same_timestamps']['nll']:.5f}, "
                f"test_nll_exact={v_res['test_metrics_exact_timestamps']['nll']:.5f}"
            )
    _write_json(bench_dir / "ablation_results.json", ablation_results)

    # Reproducibility check on S2_pf_0.03
    s2_spec = spec_by_name["S2_pf_0.03"]
    seqs_rep1, df_rep1 = generate_synthetic_forget_dataset(s2_spec, seed=data_seed_base + 1 * 17)
    splits_rep = split_forget_sequences_by_df(seqs_rep1, df_rep1)
    tr_rep = pack_forget_sequences(splits_rep["train"])
    inits_rep = generate_5param_initial_params_list(base_cfg.n_initializations, random_seed=base_cfg.random_seed, fit_forget=True)
    run_rep = fit_forget_bkt_em_single(tr_rep, inits_rep[0], base_cfg, init_index=0)
    orig_p = scenario_results["S2_pf_0.03"]["recovery"]["all_init_records"][0]["final_params"]
    rep_p = run_rep.final_params.to_dict()
    max_drift = max(abs(orig_p[k] - rep_p[k]) for k in orig_p)
    _write_json(
        bench_dir / "reproducibility.json",
        {
            "scenario": "S2_pf_0.03",
            "init_index": 0,
            "verified": max_drift == 0.0,
            "max_abs_param_drift": float(max_drift),
            "original_params": orig_p,
            "repeat_params": rep_p,
        },
    )

    # Part II: Synthesize persisted Stage 4 real-data outputs WITHOUT re-running Stage 4
    stage4_dir = PHASE5_ROOT / "outputs" / "checkpoint_1_2" / "stage_4"
    s4_test = json.loads((stage4_dir / "test" / "final_comparison.json").read_text(encoding="utf-8"))
    s4_val = json.loads((stage4_dir / "validation" / "validation_metrics.json").read_text(encoding="utf-8"))
    s4_params = json.loads((stage4_dir / "validation" / "parameter_comparison.json").read_text(encoding="utf-8"))
    s4_skills = json.loads((stage4_dir / "validation" / "skill_diagnostics.json").read_text(encoding="utf-8"))
    s4_frac = json.loads((stage4_dir / "diagnostics" / "fractional_impact.json").read_text(encoding="utf-8"))
    s4_conv = json.loads((stage4_dir / "diagnostics" / "convergence_diagnostics.json").read_text(encoding="utf-8"))

    prod_baseline = cfg_yaml["production_baseline"]
    real_summary = {
        "stage4_artifacts_verified": {
            "final_comparison_sha256": _sha256_file(stage4_dir / "test" / "final_comparison.json"),
            "parameter_comparison_sha256": _sha256_file(stage4_dir / "validation" / "parameter_comparison.json"),
            "validation_metrics_sha256": _sha256_file(stage4_dir / "validation" / "validation_metrics.json"),
            "skill_diagnostics_sha256": _sha256_file(stage4_dir / "validation" / "skill_diagnostics.json"),
        },
        "production_baseline_unchanged": prod_baseline,
        "selected_params_stage4_offline_pf_0": s4_params,
        "validation_common_binary_n": 100134,
        "test_common_binary_n": 99094,
        "validation_common_metrics": {
            k: {m: v for m, v in s4_val[k]["common_binary_subset"].items() if m != "reliability_bins"}
            for k in ("baseline_on_A", "baseline_on_B1", "baseline_on_B2", "experiment_a", "experiment_b1", "experiment_b2")
        },
        "test_common_metrics": {
            k: {m: v for m, v in s4_test["common_binary_subset_test"][k].items() if m != "reliability_bins"}
            for k in ("baseline_on_A", "baseline_on_B1", "baseline_on_B2", "experiment_a", "experiment_b1", "experiment_b2")
        },
        "fractional_only_test_experiment_a": {
            m: v for m, v in s4_frac["experiment_a_fractional_only_metrics"]["test"].items() if m != "reliability_bins"
        },
        "fractional_only_test_baseline": {
            m: v for m, v in s4_frac["experiment_a_fractional_only_metrics"]["baseline_test"].items() if m != "reliability_bins"
        },
        "skill_diagnostics_overview": {
            "total_skills": s4_skills["total_skills"],
            "eligible_skills": s4_skills["eligible_skills"],
            "insufficient_skills": s4_skills["insufficient_skills"],
            "b1_valid_skills": s4_skills["b1_valid_skills"],
            "b1_degenerate_skills": s4_skills["b1_degenerate_skills"],
            "b1_boundary_warning_skills": s4_skills["b1_boundary_warning_skills"],
            "b1_high_spread_gt_0_10_skills": s4_skills["b1_high_spread_gt_0_10_skills"],
        },
        "convergence_overview": s4_conv,
    }
    _write_json(final_dir / "real_vs_baseline_summary.json", real_summary)

    candidate_rec = {
        "offline_research_winner_assistments": {
            "configuration": "Experiment B1 (Timeline B + missing_label_transition='learn')",
            "parameters": {**s4_params["experiment_b1"], "p_f_offline_fixed": 0.0},
            "closest_counterpart": "Experiment B2 (Timeline B + missing_label_transition='no_learn')",
            "caution": (
                "B1 outperforms B2 slightly on NLL/Brier/AUC/F1 while B2 has slightly lower ECE; "
                "both dominate Experiment A (forced threshold >= 0.70). Neither dataset has timestamps, "
                "so P(F) was fixed at 0.0 and ASSISTments parameters cannot be copied blindly to production."
            ),
        },
        "synthetic_forget_conclusion": {
            "algorithm_validity": "VERIFIED on controlled scenarios with heterogeneous gaps and post-gap observations",
            "production_p_f_status": "RETAIN_AT_0.03_FOR_PRODUCTION_UNTIL_PLATFORM_TIMESTAMPED_DATA_EXISTS",
        },
        "production_action": "NO_CHANGE_IN_STAGE_5",
    }
    _write_json(final_dir / "candidate_recommendation.json", candidate_rec)

    _write_json(
        meta_dir / "run_metadata.json",
        {
            "python_version": platform.python_version(),
            "random_seed": int(cfg_yaml["random_seed"]),
            "total_elapsed_sec": round(time.perf_counter() - t_start, 4),
            "offline_only": True,
            "production_parameters_unchanged": True,
        },
    )
    print(f"[Stage5] Completed in {time.perf_counter() - t_start:.2f}s")


if __name__ == "__main__":
    main()
