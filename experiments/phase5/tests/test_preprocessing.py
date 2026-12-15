from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from src.data_loader import validate_assistments_dataframe
from src.preprocessing import (
    STANDARD_COLUMNS,
    build_common_student_cohort,
    build_experiment_a,
    build_experiment_b,
)


def _sample_raw_df() -> pd.DataFrame:
    return pd.DataFrame(
        [
            # Student 1: boundary 0.70, below boundary 0.699999, fractional 0.666666667, exact 1.0, exact 0.0
            {"user_id": 1, "log_id": 101, "sequence_id": 10, "correct": 0.70},
            {"user_id": 1, "log_id": 102, "sequence_id": 10, "correct": 0.699999},
            {"user_id": 1, "log_id": 103, "sequence_id": 10, "correct": 0.666666667},
            {"user_id": 1, "log_id": 104, "sequence_id": 10, "correct": 1.0},
            {"user_id": 1, "log_id": 105, "sequence_id": 10, "correct": 0.0},
            # Student 2: 2 exact binary + 1 fractional 0.75 (survives B with 2 interactions)
            {"user_id": 2, "log_id": 201, "sequence_id": 11, "correct": 1.0},
            {"user_id": 2, "log_id": 202, "sequence_id": 11, "correct": 0.75},
            {"user_id": 2, "log_id": 203, "sequence_id": 11, "correct": 0.0},
            # Student 3: 1 exact + 1 fractional -> drops to 1 in B (ineligible for min_interactions=2)
            {"user_id": 3, "log_id": 301, "sequence_id": 10, "correct": 1.0},
            {"user_id": 3, "log_id": 302, "sequence_id": 10, "correct": 0.50},
            # Student 4: ONLY fractional -> 0 rows left in B
            {"user_id": 4, "log_id": 401, "sequence_id": 12, "correct": 0.333333333},
            {"user_id": 4, "log_id": 402, "sequence_id": 12, "correct": 0.666666667},
        ]
    )


def test_experiment_a_threshold_0_70_and_boundary_and_raw_score_preserved() -> None:
    df_raw = _sample_raw_df()
    df_a, stats_a = build_experiment_a(df_raw, threshold=0.70)

    assert list(df_a.columns) == STANDARD_COLUMNS
    assert len(df_a) == len(df_raw)
    assert stats_a["fractional_kept_count"] == 7

    s1 = df_a[df_a["student_id"] == 1].sort_values("interaction_order")
    # 0.70 -> 1, 0.699999 -> 0, 0.666666667 -> 0, 1.0 -> 1, 0.0 -> 0
    assert s1["correct"].tolist() == [1, 0, 0, 1, 0]
    # Exact raw_score preserved without rounding
    assert np.isclose(s1.iloc[2]["raw_score"], 0.666666667, atol=1e-12)
    assert np.isclose(s1.iloc[1]["raw_score"], 0.699999, atol=1e-12)


def test_experiment_b_strict_binary_drops_all_fractional_never_rounds() -> None:
    df_raw = _sample_raw_df()
    df_b, stats_b = build_experiment_b(df_raw)

    # Fractional values (0.70, 0.699999, 0.666666667, 0.75, 0.50, 0.333333333, 0.666666667) dropped -> 5 rows left
    assert len(df_b) == 5
    assert stats_b["fractional_dropped_count"] == 7
    assert stats_b["students_before_strict_filter"] == 4
    assert stats_b["students_after_strict_filter"] == 3
    assert stats_b["students_dropped_zero_remaining_count"] == 1
    assert set(df_b["raw_score"].unique().tolist()).issubset({0.0, 1.0})
    assert set(df_b["correct"].unique().tolist()).issubset({0, 1})


def test_null_out_of_range_and_duplicate_handling() -> None:
    df_dirty = pd.DataFrame(
        [
            {"user_id": 10, "log_id": 1001, "sequence_id": 1, "correct": 1.0},
            {"user_id": 10, "log_id": 1001, "sequence_id": 1, "correct": 1.0},  # exact duplicate
            {"user_id": 10, "log_id": 1002, "sequence_id": 1, "correct": 0.0},
            {"user_id": 10, "log_id": 1002, "sequence_id": 1, "correct": 1.0},  # duplicate log_id
            {"user_id": None, "log_id": 1003, "sequence_id": 1, "correct": 1.0},  # null user_id
            {"user_id": 10, "log_id": 1004, "sequence_id": 1, "correct": None},  # null correct
            {"user_id": 10, "log_id": 1005, "sequence_id": 1, "correct": 1.5},   # invalid score > 1
            {"user_id": 10, "log_id": 1006, "sequence_id": 1, "correct": -0.1},  # invalid score < 0
        ]
    )
    val = validate_assistments_dataframe(df_dirty)
    assert val["exact_duplicates"] == 1
    assert val["duplicate_log_id"] == 2
    assert val["correct_summary"]["out_of_range_count"] == 2

    df_a, stats_a = build_experiment_a(df_dirty, threshold=0.70)
    assert len(df_a) == 2
    assert stats_a["dropped_nulls"] == 2
    assert stats_a["dropped_out_of_range_scores"] == 2
    assert stats_a["dropped_exact_duplicates"] == 1
    assert stats_a["dropped_duplicate_interaction_order"] == 1


def test_common_student_cohort_intersection_enforces_min_interactions() -> None:
    df_raw = _sample_raw_df()
    df_a, _ = build_experiment_a(df_raw, threshold=0.70)
    df_b, _ = build_experiment_b(df_raw)

    df_a_common, df_b_common, cohort_stats = build_common_student_cohort(
        df_a,
        df_b,
        min_interactions_per_student=2,
        min_distinct_skills_per_student=1,
    )
    # Only students 1 and 2 have >= 2 valid rows in BOTH A and B (student 3 only has 1 in B, student 4 has 0 in B)
    assert cohort_stats["students_common_eligible"] == 2
    assert set(df_a_common["student_id"].unique().tolist()) == {1, 2}
    assert set(df_b_common["student_id"].unique().tolist()) == {1, 2}
    assert cohort_stats["a_common_summary"]["fractional_count"] == 4
    assert cohort_stats["b_common_summary"]["fractional_count"] == 0
