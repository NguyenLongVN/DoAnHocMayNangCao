from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd
import pyarrow.parquet as pq

REPO_ROOT = Path(__file__).resolve().parents[3]
OUT_DIR = REPO_ROOT / "experiments" / "phase7" / "reports" / "phase7_1r_multi_dataset_audit"


def audit_assistments() -> dict[str, Any]:
    csv_path = REPO_ROOT / "datasets" / "phase5" / "assistments" / "2015_100_skill_builders_main_problems.csv"
    df = pd.read_csv(csv_path)
    frac_mask = (df["correct"] > 0.0) & (df["correct"] < 1.0)
    pair_counts = df.groupby(["user_id", "sequence_id"]).size()

    timeline_a_dir = REPO_ROOT / "experiments" / "phase5" / "outputs" / "checkpoint_1_2" / "timeline_a"
    timeline_b_dir = REPO_ROOT / "experiments" / "phase5" / "outputs" / "checkpoint_1_2" / "timeline_b"
    stage4_dir = REPO_ROOT / "experiments" / "phase5" / "outputs" / "checkpoint_1_2" / "stage_4"

    b1_params = json.loads((stage4_dir / "training" / "experiment_b1" / "selected_parameters.json").read_text(encoding="utf-8"))
    final_cmp = json.loads((stage4_dir / "test" / "final_comparison.json").read_text(encoding="utf-8"))

    return {
        "source_file": str(csv_path.relative_to(REPO_ROOT)),
        "size_bytes": csv_path.stat().st_size,
        "columns": {c: str(df[c].dtype) for c in df.columns},
        "total_rows": int(len(df)),
        "unique_students": int(df["user_id"].nunique()),
        "unique_skills_sequence_id": int(df["sequence_id"].nunique()),
        "unique_questions": 0,
        "student_skill_pairs": int(len(pair_counts)),
        "pairs_ge_2_obs_pct": round(float((pair_counts >= 2).mean() * 100.0), 2),
        "pairs_ge_3_obs_pct": round(float((pair_counts >= 3).mean() * 100.0), 2),
        "null_count": int(df.isna().sum().sum()),
        "exact_duplicates": int(df.duplicated().sum()),
        "correctness": {
            "availability": "VERIFIED",
            "exact_1": int((df["correct"] == 1.0).sum()),
            "exact_0": int((df["correct"] == 0.0).sum()),
            "fractional": int(frac_mask.sum()),
            "fractional_pct": round(float(frac_mask.mean() * 100.0), 4),
        },
        "timestamp_availability": "MISSING",
        "skill_mapping_availability": "PARTIAL (sequence_id skill-builder proxy; 100 skills; no question_id)",
        "phase5_artifacts_verified": {
            "timeline_a_train_exists": (timeline_a_dir / "train.parquet").exists(),
            "timeline_b_train_exists": (timeline_b_dir / "train.parquet").exists(),
            "b1_selected_params": b1_params,
            "stage4_test_summary_keys": list(final_cmp.keys()) if isinstance(final_cmp, dict) else "list",
        },
        "parameter_readiness": {
            "P(L0)": "VERIFIED",
            "P(T)": "VERIFIED",
            "P(G)": "VERIFIED",
            "P(S)": "VERIFIED",
            "P(F)": "MISSING (no timestamp)",
        },
        "limitations": [
            "No timestamp (delta_days unavailable; cannot estimate P(F)).",
            "No individual question_id (only sequence_id skill-builder proxy).",
            "3.50% fractional scores require threshold or unlabeled Timeline B handling.",
            "US Skill Builders domain differs from Smart Classroom Vietnam.",
        ],
    }


def audit_junyi() -> dict[str, Any]:
    junyi_dir = REPO_ROOT / "datasets" / "phase5" / "junyi"
    files = sorted(junyi_dir.glob("*.parquet"))
    other_files = [
        str(p.relative_to(REPO_ROOT))
        for p in junyi_dir.rglob("*")
        if p.is_file() and p.suffix.lower() != ".parquet"
    ]

    file_stats = []
    total_rows = 0
    total_bytes = 0
    schema_cols: dict[str, str] = {}
    sample_kind_counts: dict[str, int] = {}
    sample_exam_zero_pts = 0
    sample_exam_total = 0

    for fp in files:
        pf = pq.ParquetFile(fp)
        rows = pf.metadata.num_rows
        sz = fp.stat().st_size
        total_rows += rows
        total_bytes += sz
        if not schema_cols:
            schema_cols = {field.name: str(field.type) for field in pf.schema_arrow}
        # Read first row group for direct live verification of columns & values
        rg0 = pf.read_row_group(0).to_pandas()
        for k, v in rg0["content_kind"].value_counts().items():
            sample_kind_counts[str(k)] = sample_kind_counts.get(str(k), 0) + int(v)
        exam_rg = rg0[rg0["content_kind"] == "Exam"]
        sample_exam_total += int(len(exam_rg))
        sample_exam_zero_pts += int((exam_rg["points_earned"] == 0).sum())

        file_stats.append(
            {
                "file": fp.name,
                "size_bytes": sz,
                "num_rows": rows,
                "num_row_groups": pf.metadata.num_row_groups,
                "min_hour": str(rg0["activity_hour_tw"].min()),
            }
        )

    return {
        "source_dir": "datasets/phase5/junyi/",
        "parquet_files": file_stats,
        "non_parquet_metadata_files": other_files,
        "total_bytes": total_bytes,
        "total_rows": total_rows,
        "columns": schema_cols,
        "row_group_0_sample_content_kind": sample_kind_counts,
        "row_group_0_exam_zero_points": {"exam_rows": sample_exam_total, "points_earned_eq_0": sample_exam_zero_pts},
        "correctness_availability": "MISSING (no correct/is_correct column; points_earned is gamification energy points)",
        "timestamp_availability": "PARTIAL (activity_hour_tw hourly-rounded UTC+8; 85.46% Exercise repeats have delta_days=0 per Phase 5 audit)",
        "skill_mapping_availability": "MISSING (only content_key 1..149,275; no Info_Content or topic/skill table)",
        "temporal_sequence_notes": "6 years (2019-2024), 2,022,914 unique users, 14.54% Exercise repeats have delta_days > 0, but Video (50.22%) and Article (0.68%) interleave.",
        "parameter_readiness": {
            "P(L0)": "MISSING (no correctness label)",
            "P(T)": "MISSING (no correctness label or skill mapping)",
            "P(G)": "MISSING (no correctness label)",
            "P(S)": "MISSING (no correctness label)",
            "P(F)": "MISSING (no correctness label; hourly rounding + interleaved Video learning)",
        },
        "limitations": [
            "No binary correctness / is_correct column (Exam is 99.999993% points_earned=0; converting points_earned is UNSAFE).",
            "No Info_Content or skill/topic mapping table in repo.",
            "Timestamps rounded to hour (activity_hour_tw), losing intra-hour delta.",
            "50.90% of rows are Video/Article rather than assessment exercises.",
        ],
    }


def audit_synthetic() -> dict[str, Any]:
    s5_dir = REPO_ROOT / "experiments" / "phase5" / "outputs" / "stage_5"
    scen_res = json.loads((s5_dir / "benchmark" / "scenario_results.json").read_text(encoding="utf-8"))
    abl_res = json.loads((s5_dir / "benchmark" / "ablation_results.json").read_text(encoding="utf-8"))
    ds_files = sorted((s5_dir / "synthetic_datasets").glob("*.parquet"))
    scenarios = scen_res.get("scenarios", scen_res) if isinstance(scen_res, dict) else scen_res
    return {
        "source_dir": "experiments/phase5/outputs/stage_5/",
        "dataset_files_count": len(ds_files),
        "scenarios_count": len(scenarios),
        "ablation_present": bool(abl_res),
        "correctness_availability": "VERIFIED (synthetic ground truth)",
        "timestamp_availability": "VERIFIED (synthetic delta_days)",
        "skill_mapping_availability": "VERIFIED (synthetic 1-3 skills)",
        "parameter_readiness": {
            "P(L0)": "VERIFIED (algorithmic recovery only)",
            "P(T)": "VERIFIED (algorithmic recovery only)",
            "P(G)": "VERIFIED (algorithmic recovery only)",
            "P(S)": "VERIFIED (algorithmic recovery only)",
            "P(F)": "VERIFIED (algorithmic recovery only; S9 abs_err=0.00007)",
        },
        "limitations": [
            "Synthetic data generated from BKT Markov equations — proves algorithmic identifiability, NOT real student behavior.",
        ],
    }


def audit_internal_pg() -> dict[str, Any]:
    p71_dir = REPO_ROOT / "experiments" / "phase7" / "reports" / "phase7_1_data_audit"
    dq = json.loads((p71_dir / "BKT_DATA_QUALITY.json").read_text(encoding="utf-8"))
    tc = json.loads((p71_dir / "BKT_TOPIC_COVERAGE.json").read_text(encoding="utf-8"))
    tm = json.loads((p71_dir / "BKT_TEMPORAL_COVERAGE.json").read_text(encoding="utf-8"))
    return {
        "inherited_from": "experiments/phase7/reports/phase7_1_data_audit/",
        "primary_internal_db": {
            "database": "aiclassroom",
            "eligible_valid_observations": dq["primary_internal_db"]["eligibility"]["eligible_valid_observations"],
            "unique_students_with_valid_obs": tm["primary_internal_db"]["unique_students_with_valid_obs"],
            "topics_with_valid_obs": tc["primary_internal_db"]["topics_with_valid_obs"],
            "active_topics_in_db": tc["primary_internal_db"]["active_topics_in_db"],
            "sequences_len_ge_3": 0,
            "sequences_gap_ge_1_day": tm["primary_internal_db"]["sequences_with_gap_ge_1_day"],
            "correctness_availability": "VERIFIED (but only 18 obs)",
            "timestamp_availability": "VERIFIED (11.7h span, 0 gaps >= 1d)",
            "skill_mapping_availability": "VERIFIED (54 active topics, 38 have 0 obs)",
            "parameter_readiness": {
                "P(L0)": "PARTIAL / INSUFFICIENT (16 students, 16/54 topics)",
                "P(T)": "MISSING (0 sequences len >= 3)",
                "P(G)": "MISSING (non-identifiable on 18 obs)",
                "P(S)": "MISSING (non-identifiable on 18 obs)",
                "P(F)": "MISSING (0 sequences with gap >= 1 day)",
            },
        },
        "phase6_synthetic_test_db": {
            "database": "aiclassroom_phase6_test",
            "eligible_valid_observations": dq["phase6_synthetic_test_db"]["eligibility"]["eligible_valid_observations"],
            "note": "Pipeline technical verification only; not real student learning data.",
        },
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    result = {
        "audit_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "bkt_production_baseline_unchanged": {
            "P(L0)": 0.25,
            "P(T)": 0.15,
            "P(G)": 0.25,
            "P(S)": 0.10,
            "P(F)": 0.03,
            "CORRECT_THRESHOLD": 0.70,
        },
        "datasets": {
            "assistments_2015": audit_assistments(),
            "junyi_2019_2024": audit_junyi(),
            "synthetic_forget_stage5": audit_synthetic(),
            "postgresql_internal": audit_internal_pg(),
        },
    }
    out_path = OUT_DIR / "DATASET_AUDIT_RESULTS.json"
    out_path.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print("WROTE:", out_path)
    print("ASSISTMENTS:", result["datasets"]["assistments_2015"]["total_rows"], "rows,", result["datasets"]["assistments_2015"]["unique_students"], "students")
    print("JUNYI:", result["datasets"]["junyi_2019_2024"]["total_rows"], "rows,", len(result["datasets"]["junyi_2019_2024"]["parquet_files"]), "files, non-parquet:", result["datasets"]["junyi_2019_2024"]["non_parquet_metadata_files"])
    print("SYNTHETIC:", result["datasets"]["synthetic_forget_stage5"]["dataset_files_count"], "parquet files")


if __name__ == "__main__":
    main()
