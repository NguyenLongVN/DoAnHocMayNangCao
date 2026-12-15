from __future__ import annotations

import json
import sys
from pathlib import Path

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from bkt.constraints import check_parameter_constraints
from bkt.diagnostics import evaluate_synthetic_recovery, generate_synthetic_bkt_sequences
from bkt.em import fit_bkt_em_multiseed
from bkt.forward_backward import forward_backward_sequence
from bkt.schemas import Bkt4Params, EmConfig, SequenceData
import numpy as np


def run_stage_3_validation() -> dict:
    out_base = EXP_ROOT / "outputs" / "checkpoint_1_2" / "stage_3"
    for sub in ("synthetic", "diagnostics", "metadata"):
        (out_base / sub).mkdir(parents=True, exist_ok=True)

    ground_truth = Bkt4Params(p_l0=0.25, p_t=0.15, p_g=0.20, p_s=0.10)

    # Scenario 1: Sufficient synthetic full labels (0% missing)
    res_full = evaluate_synthetic_recovery(
        ground_truth,
        n_students=800,
        seq_len=15,
        missing_rate=0.0,
        missing_transition_mode="learn",
        data_seed=101,
        em_seed=42,
        n_initializations=5,
        max_iterations=150,
    )

    # Scenario 2: Synthetic data generated under "learn" with 20% missing labels, recovered by mode="learn"
    res_missing_learn = evaluate_synthetic_recovery(
        ground_truth,
        n_students=800,
        seq_len=15,
        missing_rate=0.20,
        missing_transition_mode="learn",
        data_seed=101,
        em_seed=42,
        n_initializations=5,
        max_iterations=150,
    )

    # Scenario 3: Same "learn"-generated 20% missing data, evaluated under counterfactual mode="no_learn"
    seqs_learn_20 = generate_synthetic_bkt_sequences(
        ground_truth,
        n_students=800,
        seq_len=15,
        missing_rate=0.20,
        missing_transition_mode="learn",
        seed=101,
    )
    res_no_learn_on_learn_data = fit_bkt_em_multiseed(
        seqs_learn_20,
        EmConfig(missing_label_transition="no_learn", max_iterations=150, random_seed=42, n_initializations=5),
    )

    # Scenario 4: Synthetic data generated under "no_learn" with 20% missing labels, recovered by mode="no_learn"
    res_missing_no_learn = evaluate_synthetic_recovery(
        ground_truth,
        n_students=800,
        seq_len=15,
        missing_rate=0.20,
        missing_transition_mode="no_learn",
        data_seed=202,
        em_seed=42,
        n_initializations=5,
        max_iterations=150,
    )

    # Scenario 5: Small / imbalanced dataset stress case (50 students, short len=5, skewed high L0=0.80)
    skewed_gt = Bkt4Params(p_l0=0.80, p_t=0.10, p_g=0.25, p_s=0.05)
    res_small_skewed = evaluate_synthetic_recovery(
        skewed_gt,
        n_students=50,
        seq_len=5,
        missing_rate=0.15,
        missing_transition_mode="learn",
        data_seed=303,
        em_seed=42,
        n_initializations=5,
        max_iterations=120,
    )

    # Diagnostic 1: Convergence summary across multi-seed runs on Scenario 1
    seqs_full = generate_synthetic_bkt_sequences(ground_truth, n_students=800, seq_len=15, seed=101)
    ms_full = fit_bkt_em_multiseed(
        seqs_full,
        EmConfig(missing_label_transition="learn", max_iterations=150, random_seed=42, n_initializations=5),
    )
    conv_summary = {
        "valid_run_count": ms_full.valid_run_count,
        "degenerate_run_count": ms_full.degenerate_run_count,
        "converged_run_count": ms_full.converged_run_count,
        "runs": [
            {
                "init_index": r.init_index,
                "init_params": r.init_params.to_dict(),
                "final_params": r.final_params.to_dict(),
                "converged": r.converged,
                "iterations_run": r.iterations_run,
                "final_log_likelihood": r.final_log_likelihood,
                "ll_monotonic_violations": r.ll_monotonic_violations,
                "is_valid_constraint": r.is_valid_constraint,
                "is_degenerate": r.is_degenerate,
                "boundary_warnings": r.boundary_warnings,
            }
            for r in ms_full.all_runs
        ],
    }

    # Diagnostic 2: Parameter constraint checks (valid, boundary, degenerate label-switch)
    constraint_diag = {
        "valid_baseline": check_parameter_constraints(Bkt4Params(0.25, 0.15, 0.25, 0.10)).__dict__,
        "boundary_near_zero": check_parameter_constraints(Bkt4Params(0.25, 0.00005, 0.25, 0.10)).__dict__,
        "degenerate_label_switch": check_parameter_constraints(Bkt4Params(0.25, 0.15, 0.65, 0.45)).__dict__,
    }

    # Diagnostic 3: Missing-label direct behavior comparison (learn vs no_learn vs naive delete)
    test_seq_with_missing = SequenceData(
        student_id=1,
        skill_id=1,
        student_interaction_index=np.array([1, 2, 3, 4], dtype=np.int64),
        correct=np.array([0, -1, -1, 1], dtype=np.int8),
        label_observed=np.array([True, False, False, True], dtype=np.bool_),
    )
    test_seq_deleted = SequenceData(
        student_id=1,
        skill_id=1,
        student_interaction_index=np.array([1, 4], dtype=np.int64),
        correct=np.array([0, 1], dtype=np.int8),
        label_observed=np.array([True, True], dtype=np.bool_),
    )
    p = Bkt4Params(p_l0=0.25, p_t=0.20, p_g=0.20, p_s=0.10)
    fb_learn = forward_backward_sequence(test_seq_with_missing, p, missing_label_transition="learn")
    fb_no_learn = forward_backward_sequence(test_seq_with_missing, p, missing_label_transition="no_learn")
    fb_deleted = forward_backward_sequence(test_seq_deleted, p, missing_label_transition="learn")

    missing_diag = {
        "sequence_indices": [1, 2, 3, 4],
        "correct_values": [0, None, None, 1],
        "prior_mastery_before_each_step": {
            "learn_mode": fb_learn.prior_mastery.tolist(),
            "no_learn_mode": fb_no_learn.prior_mastery.tolist(),
            "naive_deleted": fb_deleted.prior_mastery.tolist(),
        },
        "log_likelihood": {
            "learn_mode": fb_learn.log_likelihood,
            "no_learn_mode": fb_no_learn.log_likelihood,
            "naive_deleted": fb_deleted.log_likelihood,
        },
        "learn_vs_no_learn_effect_on_learn_generated_data": {
            "learn_mode_est": res_missing_learn["estimated"],
            "no_learn_mode_on_same_data_est": res_no_learn_on_learn_data.best_run.final_params.to_dict(),
        },
    }

    synthetic_gt_payload = {
        "primary_ground_truth": ground_truth.to_dict(),
        "skewed_small_ground_truth": skewed_gt.to_dict(),
        "note": "Synthetic benchmark only verifies BKT+EM recovery under simulated assumptions; not ASSISTments optimization.",
    }
    synthetic_val_payload = {
        "scenario_full_0pct_missing": res_full,
        "scenario_20pct_missing_learn": res_missing_learn,
        "scenario_20pct_missing_no_learn": res_missing_no_learn,
        "scenario_small_skewed_15pct_missing": res_small_skewed,
    }
    stage_3_cfg = {
        "stage": "checkpoint_1_2_stage_3",
        "model": "4-param BKT (L0, T, G, S), P(F) excluded",
        "missing_label_modes": ["learn", "no_learn"],
        "eps": 1e-6,
        "tolerance": 1e-6,
        "max_iterations": 150,
        "n_initializations": 5,
        "random_seed": 42,
        "official_assistments_training_executed": False,
    }

    with open(out_base / "synthetic" / "synthetic_ground_truth.json", "w", encoding="utf-8") as f:
        json.dump(synthetic_gt_payload, f, indent=2, ensure_ascii=False)
    with open(out_base / "synthetic" / "synthetic_validation_results.json", "w", encoding="utf-8") as f:
        json.dump(synthetic_val_payload, f, indent=2, ensure_ascii=False)
    with open(out_base / "diagnostics" / "em_convergence_summary.json", "w", encoding="utf-8") as f:
        json.dump(conv_summary, f, indent=2, ensure_ascii=False)
    with open(out_base / "diagnostics" / "parameter_constraint_summary.json", "w", encoding="utf-8") as f:
        json.dump(constraint_diag, f, indent=2, ensure_ascii=False)
    with open(out_base / "diagnostics" / "missing_label_validation.json", "w", encoding="utf-8") as f:
        json.dump(missing_diag, f, indent=2, ensure_ascii=False)
    with open(out_base / "metadata" / "stage_3_config.json", "w", encoding="utf-8") as f:
        json.dump(stage_3_cfg, f, indent=2, ensure_ascii=False)

    return {
        "synthetic": synthetic_val_payload,
        "convergence": conv_summary,
        "missing_diag": missing_diag,
    }


if __name__ == "__main__":
    res = run_stage_3_validation()
    print("STAGE 3 VALIDATION COMPLETED")
    for k, v in res["synthetic"].items():
        print(k, "-> est:", v["estimated"], "max_abs_err:", round(v["max_abs_error"], 4))
