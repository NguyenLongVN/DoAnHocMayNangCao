from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from src.preprocessing import build_common_student_cohort, build_experiment_a, build_experiment_b
from src.split import (
    apply_student_split,
    build_split_verification_summary,
    split_students_grouped,
)


def _synthetic_ab_data(n_students: int = 40) -> tuple[pd.DataFrame, pd.DataFrame]:
    rows = []
    log_counter = 1
    for stu in range(1, n_students + 1):
        for step in range(4):
            score = 0.666666667 if step == 1 else float((stu + step) % 2)
            rows.append(
                {
                    "user_id": stu * 10,
                    "log_id": log_counter,
                    "sequence_id": 100 + (step % 2),
                    "correct": score,
                }
            )
            log_counter += 1
    df_raw = pd.DataFrame(rows)
    df_a, _ = build_experiment_a(df_raw, threshold=0.70)
    df_b, _ = build_experiment_b(df_raw)
    df_a_c, df_b_c, _ = build_common_student_cohort(df_a, df_b, min_interactions_per_student=2)
    return df_a_c, df_b_c


def test_student_grouped_split_zero_leakage_and_ab_parity() -> None:
    df_a_c, df_b_c = _synthetic_ab_data(40)
    split_students = split_students_grouped(
        df_a_c["student_id"].unique().tolist(),
        train_ratio=0.70,
        val_ratio=0.15,
        test_ratio=0.15,
        seed=42,
    )

    assert len(split_students["train"]) == 28
    assert len(split_students["val"]) == 6
    assert len(split_students["test"]) == 6

    splits_a = apply_student_split(df_a_c, split_students)
    splits_b = apply_student_split(df_b_c, split_students)
    summary = build_split_verification_summary(splits_a, splits_b, split_students)

    assert summary["zero_student_leakage"] is True
    assert summary["a_b_exact_student_parity_across_all_splits"] is True
    assert all(v == 0 for v in summary["leakage_overlap_counts"].values())


def test_split_reproducibility_independent_of_row_order() -> None:
    df_a_c, _ = _synthetic_ab_data(50)
    shuffled_ids = df_a_c["student_id"].sample(frac=1.0, random_state=99).tolist()

    s1 = split_students_grouped(df_a_c["student_id"].tolist(), seed=42)
    s2 = split_students_grouped(shuffled_ids, seed=42)
    s3 = split_students_grouped(shuffled_ids, seed=123)

    assert s1 == s2
    assert s1 != s3


def test_persisted_checkpoint1_1_outputs_invariants() -> None:
    out_dir = EXP_ROOT / "outputs" / "assistments"
    summary_path = out_dir / "split_metadata" / "checkpoint1_1_summary.json"
    if not summary_path.exists():
        return

    with open(summary_path, "r", encoding="utf-8") as f:
        summary = json.load(f)

    assert summary["split_verification"]["zero_student_leakage"] is True
    assert summary["split_verification"]["a_b_exact_student_parity_across_all_splits"] is True

    a_test = pd.read_parquet(out_dir / "A_common" / "test.parquet")
    b_test = pd.read_parquet(out_dir / "B_common" / "test.parquet")
    assert set(a_test["student_id"].unique().tolist()) == set(b_test["student_id"].unique().tolist())
    assert set(b_test["raw_score"].unique().tolist()).issubset({0.0, 1.0})
    assert ((a_test["raw_score"] > 0.0) & (a_test["raw_score"] < 1.0)).sum() > 0
