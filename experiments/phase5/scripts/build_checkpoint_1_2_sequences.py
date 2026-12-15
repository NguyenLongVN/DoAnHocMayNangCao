from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

REPO_ROOT = Path(__file__).resolve().parents[3]
EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from sequence_builder.builder import (
    assign_student_interaction_index,
    build_timelines_a_and_b,
    load_split_students_metadata,
)
from sequence_builder.validation import (
    validate_split_integrity,
    validate_student_interaction_index,
    validate_timeline_a,
    validate_timeline_alignment,
    validate_timeline_b,
)


def main() -> dict:
    raw_csv_path = REPO_ROOT / "datasets" / "phase5" / "assistments" / "2015_100_skill_builders_main_problems.csv"
    split_json_path = EXP_ROOT / "outputs" / "assistments" / "split_metadata" / "split_students.json"
    out_base = EXP_ROOT / "outputs" / "checkpoint_1_2"

    for sub in ("timeline_a", "timeline_b", "metadata", "validation"):
        (out_base / sub).mkdir(parents=True, exist_ok=True)

    df_raw = pd.read_csv(raw_csv_path, low_memory=False)
    split_students = load_split_students_metadata(split_json_path)

    # Validate student_interaction_index on full raw CSV prior to filtering
    raw_counts = df_raw.groupby("user_id").size().to_dict()
    df_raw_indexed = assign_student_interaction_index(df_raw)
    raw_index_report = validate_student_interaction_index(
        df_raw_indexed,
        expected_counts_per_student={int(k): int(v) for k, v in raw_counts.items()},
    )

    # Build aligned Timeline A & B for the 19,350 common cohort
    timeline_a, timeline_b, build_meta = build_timelines_a_and_b(df_raw, split_students, threshold_a=0.70)

    # Run full validations
    cohort_counts = {int(k): int(v) for k, v in raw_counts.items() if int(k) in set(timeline_a["student_id"].unique())}
    cohort_index_a = validate_student_interaction_index(timeline_a, expected_counts_per_student=cohort_counts)
    cohort_index_b = validate_student_interaction_index(timeline_b, expected_counts_per_student=cohort_counts)

    report_a = validate_timeline_a(timeline_a, threshold=0.70)
    report_b = validate_timeline_b(timeline_b)
    split_report_a = validate_split_integrity(timeline_a, split_students)
    split_report_b = validate_split_integrity(timeline_b, split_students)
    alignment_report = validate_timeline_alignment(timeline_a, timeline_b)

    # Persist Parquet splits (ignored by outputs/.gitignore) & JSON metadata/validation reports
    timeline_a.to_parquet(out_base / "timeline_a" / "timeline_a_all.parquet", index=False)
    timeline_b.to_parquet(out_base / "timeline_b" / "timeline_b_all.parquet", index=False)
    for split_name in ("train", "val", "test"):
        timeline_a.loc[timeline_a["split"] == split_name].reset_index(drop=True).to_parquet(
            out_base / "timeline_a" / f"{split_name}.parquet",
            index=False,
        )
        timeline_b.loc[timeline_b["split"] == split_name].reset_index(drop=True).to_parquet(
            out_base / "timeline_b" / f"{split_name}.parquet",
            index=False,
        )

    summary_payload = {
        "build_metadata": build_meta,
        "raw_index_validation": raw_index_report,
        "cohort_index_validation_a": cohort_index_a,
        "cohort_index_validation_b": cohort_index_b,
        "timeline_a_stats": report_a,
        "timeline_b_stats": report_b,
        "split_integrity_a": split_report_a,
        "split_integrity_b": split_report_b,
    }
    with open(out_base / "metadata" / "sequence_summary.json", "w", encoding="utf-8") as f:
        json.dump(summary_payload, f, indent=2, ensure_ascii=False)
    with open(out_base / "validation" / "alignment_report.json", "w", encoding="utf-8") as f:
        json.dump(alignment_report, f, indent=2, ensure_ascii=False)

    return {"summary": summary_payload, "alignment": alignment_report}


if __name__ == "__main__":
    res = main()
    s = res["summary"]
    al = res["alignment"]
    print("STAGE 2 SEQUENCE BUILDER COMPLETED")
    print("Raw rows:", s["build_metadata"]["raw_total_rows"], "Raw index OK:", s["raw_index_validation"]["all_contiguous_1_to_n"])
    print("Timeline A:", s["timeline_a_stats"]["rows"], "students:", s["timeline_a_stats"]["unique_students"])
    print("Timeline B:", s["timeline_b_stats"]["rows"], "labeled:", s["timeline_b_stats"]["labeled_binary_rows"], "unlabeled:", s["timeline_b_stats"]["unlabeled_fractional_rows"])
    print("Aligned rows:", al["aligned_rows"], "Binary identical:", al["binary_labels_identical"])
