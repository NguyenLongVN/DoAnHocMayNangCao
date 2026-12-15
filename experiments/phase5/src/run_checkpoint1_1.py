from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd
import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]
EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from src.data_loader import load_assistments_csv, validate_assistments_dataframe
from src.preprocessing import (
    build_common_student_cohort,
    build_experiment_a,
    build_experiment_b,
    summarize_dataset,
)
from src.split import (
    apply_student_split,
    build_split_verification_summary,
    split_students_grouped,
)


def run_checkpoint1_1(config_path: Path | None = None) -> dict:
    cfg_file = config_path or (EXP_ROOT / "config" / "assistments.yaml")
    with open(cfg_file, "r", encoding="utf-8") as f:
        cfg = yaml.safe_load(f)

    csv_path = REPO_ROOT / cfg["dataset"]["csv_path"]
    out_dir = REPO_ROOT / cfg["outputs"]["base_dir"]
    for sub in ("A_full", "B_full", "A_common", "B_common", "split_metadata"):
        (out_dir / sub).mkdir(parents=True, exist_ok=True)

    # 1.1.1 Validation
    df_raw = load_assistments_csv(csv_path)
    validation_stats = validate_assistments_dataframe(df_raw)

    # 1.1.2 Experiment A (Threshold 0.70) & 1.1.3 Experiment B (Strict Binary)
    threshold_a = float(cfg["experiment_a"]["threshold"])
    df_a_full, stats_a_full = build_experiment_a(df_raw, threshold=threshold_a)
    df_b_full, stats_b_full = build_experiment_b(df_raw)

    # Save A_full and B_full (parquet inside outputs/, ignored by outputs/.gitignore)
    df_a_full.to_parquet(out_dir / "A_full" / "assistments_a_full.parquet", index=False)
    df_b_full.to_parquet(out_dir / "B_full" / "assistments_b_full.parquet", index=False)

    # 1.1.4 Common Student Cohort
    min_inter = int(cfg["common_cohort"]["min_interactions_per_student"])
    min_skills = int(cfg["common_cohort"]["min_distinct_skills_per_student"])
    df_a_common, df_b_common, cohort_stats = build_common_student_cohort(
        df_a_full,
        df_b_full,
        min_interactions_per_student=min_inter,
        min_distinct_skills_per_student=min_skills,
    )

    # 1.1.5 Student-Grouped Split (70 / 15 / 15 with locked seed)
    seed = int(cfg["split"]["seed"])
    train_ratio = float(cfg["split"]["train_ratio"])
    val_ratio = float(cfg["split"]["val_ratio"])
    test_ratio = float(cfg["split"]["test_ratio"])

    common_student_ids = df_a_common["student_id"].unique().tolist()
    split_students = split_students_grouped(
        common_student_ids,
        train_ratio=train_ratio,
        val_ratio=val_ratio,
        test_ratio=test_ratio,
        seed=seed,
    )
    splits_a = apply_student_split(df_a_common, split_students)
    splits_b = apply_student_split(df_b_common, split_students)

    for split_name in ("train", "val", "test"):
        splits_a[split_name].to_parquet(out_dir / "A_common" / f"{split_name}.parquet", index=False)
        splits_b[split_name].to_parquet(out_dir / "B_common" / f"{split_name}.parquet", index=False)
        pd.DataFrame({"student_id": split_students[split_name]}).to_csv(
            out_dir / "split_metadata" / f"{split_name}_students.csv",
            index=False,
        )

    split_summary = build_split_verification_summary(
        splits_a,
        splits_b,
        split_students,
        target_ratios=(train_ratio, val_ratio, test_ratio),
    )

    full_summary = {
        "config": cfg,
        "validation": validation_stats,
        "experiment_a_full": stats_a_full,
        "experiment_b_full": stats_b_full,
        "a_full_summary": summarize_dataset(df_a_full),
        "b_full_summary": summarize_dataset(df_b_full),
        "common_cohort": cohort_stats,
        "split_verification": split_summary,
    }

    with open(out_dir / "split_metadata" / "checkpoint1_1_summary.json", "w", encoding="utf-8") as f:
        json.dump(full_summary, f, indent=2, ensure_ascii=False)
    with open(out_dir / "split_metadata" / "split_students.json", "w", encoding="utf-8") as f:
        json.dump(split_students, f, indent=2)

    return full_summary


if __name__ == "__main__":
    summary = run_checkpoint1_1()
    print("CHECKPOINT 1.1 COMPLETED")
    print("Rows raw:", summary["validation"]["rows"])
    print("A_full rows:", summary["experiment_a_full"]["rows"], "students:", summary["experiment_a_full"]["unique_students"])
    print("B_full rows:", summary["experiment_b_full"]["rows_after_strict_filter"], "students:", summary["experiment_b_full"]["students_after_strict_filter"], "dropped_frac:", summary["experiment_b_full"]["fractional_dropped_count"])
    print("Common cohort students:", summary["common_cohort"]["students_common_eligible"])
    print("Zero student leakage:", summary["split_verification"]["zero_student_leakage"])
    print("Exact A/B student parity:", summary["split_verification"]["a_b_exact_student_parity_across_all_splits"])
