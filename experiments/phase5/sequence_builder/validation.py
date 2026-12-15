from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from sequence_builder.schemas import TIMELINE_COLUMNS


def validate_student_interaction_index(
    df_indexed: pd.DataFrame,
    *,
    expected_counts_per_student: dict[int, int] | None = None,
) -> dict[str, Any]:
    """Verify 1-based contiguous indexing, zero duplicates, and preserved skill transitions."""
    if df_indexed.duplicated(subset=["student_id", "student_interaction_index"]).any():
        raise AssertionError("Duplicate (student_id, student_interaction_index) found.")

    grouped = df_indexed.groupby("student_id")["student_interaction_index"].agg(["min", "max", "count"])
    bad_min = int((grouped["min"] != 1).sum())
    bad_contiguous = int((grouped["max"] != grouped["count"]).sum())
    if bad_min > 0 or bad_contiguous > 0:
        raise AssertionError(
            f"Non-contiguous index detected: bad_min={bad_min}, bad_contiguous={bad_contiguous}."
        )

    count_mismatches = 0
    if expected_counts_per_student is not None:
        for sid, cnt in grouped["count"].items():
            if expected_counts_per_student.get(int(sid)) != int(cnt):
                count_mismatches += 1
        if count_mismatches > 0:
            raise AssertionError(f"Student interaction counts mismatch raw CSV: {count_mismatches}")

    # Count skill switches within each student timeline
    ordered = df_indexed.sort_values(["student_id", "student_interaction_index"], kind="mergesort")
    same_stu = ordered["student_id"] == ordered["student_id"].shift(1)
    skill_switch_events = int(((ordered["skill_id"] != ordered["skill_id"].shift(1)) & same_stu).sum())

    return {
        "students_checked": int(len(grouped)),
        "total_rows": int(len(df_indexed)),
        "all_start_at_1": bad_min == 0,
        "all_contiguous_1_to_n": bad_contiguous == 0,
        "zero_duplicate_student_index": True,
        "raw_count_mismatches": count_mismatches,
        "skill_switch_events_preserved": skill_switch_events,
    }


def validate_timeline_a(df_a: pd.DataFrame, *, threshold: float = 0.70) -> dict[str, Any]:
    if list(df_a.columns) != TIMELINE_COLUMNS:
        raise AssertionError(f"Timeline A columns mismatch: {list(df_a.columns)}")
    if not (df_a["experiment"] == "A").all():
        raise AssertionError("Timeline A has non-'A' experiment value.")
    if not df_a["label_observed"].all():
        raise AssertionError("Timeline A must have label_observed=True for all rows.")
    if df_a["correct"].isna().any():
        raise AssertionError("Timeline A must not contain null `correct` values.")
    unique_correct = set(df_a["correct"].astype(int).unique().tolist())
    if not unique_correct.issubset({0, 1}):
        raise AssertionError(f"Timeline A invalid correct labels: {unique_correct}")

    expected_correct = (df_a["raw_score"] >= float(threshold)).astype("int64")
    if not np.array_equal(df_a["correct"].astype("int64").to_numpy(), expected_correct.to_numpy()):
        raise AssertionError("Timeline A labels do not strictly match `raw_score >= threshold`.")

    return {
        "rows": int(len(df_a)),
        "unique_students": int(df_a["student_id"].nunique()),
        "unique_skills": int(df_a["skill_id"].nunique()),
        "labeled_rows": int(df_a["label_observed"].sum()),
        "unlabeled_rows": int((~df_a["label_observed"]).sum()),
        "fractional_rows": int(df_a["is_fractional"].sum()),
        "positive_count": int((df_a["correct"] == 1).sum()),
        "negative_count": int((df_a["correct"] == 0).sum()),
    }


def validate_timeline_b(df_b: pd.DataFrame) -> dict[str, Any]:
    if list(df_b.columns) != TIMELINE_COLUMNS:
        raise AssertionError(f"Timeline B columns mismatch: {list(df_b.columns)}")
    if not (df_b["experiment"] == "B").all():
        raise AssertionError("Timeline B has non-'B' experiment value.")

    obs_mask = df_b["label_observed"].to_numpy(dtype=bool)
    frac_mask = df_b["is_fractional"].to_numpy(dtype=bool)
    raw_vals = df_b["raw_score"].to_numpy(dtype=np.float64)

    # Observed rows must be strictly 0.0 or 1.0 and have non-null 0/1 correct
    if np.any(obs_mask & frac_mask):
        raise AssertionError("Fractional row erroneously marked label_observed=True in Timeline B.")
    if np.any((~obs_mask) & (~frac_mask)):
        raise AssertionError("Binary row erroneously marked label_observed=False in Timeline B.")

    obs_df = df_b.loc[obs_mask]
    if obs_df["correct"].isna().any():
        raise AssertionError("Observed rows in Timeline B must have non-null correct.")
    obs_correct = set(obs_df["correct"].astype(int).unique().tolist())
    if not obs_correct.issubset({0, 1}):
        raise AssertionError(f"Observed rows in Timeline B have invalid correct values: {obs_correct}")
    if not np.array_equal(obs_df["correct"].astype(np.float64).to_numpy(), obs_df["raw_score"].to_numpy()):
        raise AssertionError("Observed rows in Timeline B do not strictly match raw_score == 0.0/1.0.")

    unlabeled_df = df_b.loc[~obs_mask]
    if not unlabeled_df["correct"].isna().all():
        raise AssertionError("Unlabeled fractional rows in Timeline B MUST have correct=None/NA.")
    if np.any((raw_vals[~obs_mask] <= 0.0) | (raw_vals[~obs_mask] >= 1.0)):
        raise AssertionError("Unlabeled rows must strictly satisfy 0.0 < raw_score < 1.0.")

    return {
        "rows": int(len(df_b)),
        "unique_students": int(df_b["student_id"].nunique()),
        "unique_skills": int(df_b["skill_id"].nunique()),
        "labeled_binary_rows": int(obs_mask.sum()),
        "unlabeled_fractional_rows": int((~obs_mask).sum()),
        "positive_count_labeled": int((obs_df["correct"] == 1).sum()),
        "negative_count_labeled": int((obs_df["correct"] == 0).sum()),
    }


def validate_split_integrity(
    df: pd.DataFrame,
    split_students: dict[str, list[int]],
) -> dict[str, Any]:
    s_train = set(split_students["train"])
    s_val = set(split_students["val"])
    s_test = set(split_students["test"])
    if (s_train & s_val) or (s_train & s_test) or (s_val & s_test):
        raise AssertionError("Student overlap in split_students metadata.")

    expected_all = s_train | s_val | s_test
    observed_all = set(df["student_id"].astype(int).unique().tolist())
    if observed_all != expected_all:
        raise AssertionError(
            f"Cohort students mismatch: expected {len(expected_all)}, got {len(observed_all)}."
        )

    per_split_counts: dict[str, Any] = {}
    for name, expected_set in (("train", s_train), ("val", s_val), ("test", s_test)):
        part = df.loc[df["split"] == name]
        part_students = set(part["student_id"].astype(int).unique().tolist())
        if part_students != expected_set:
            raise AssertionError(f"Students in split '{name}' do not match metadata.")
        per_split_counts[name] = {
            "students": len(part_students),
            "rows": int(len(part)),
            "labeled_rows": int(part["label_observed"].sum()),
            "unlabeled_rows": int((~part["label_observed"]).sum()),
            "skills": int(part["skill_id"].nunique()),
        }

    return {
        "zero_overlap": True,
        "exact_cohort_match": True,
        "total_students": len(expected_all),
        "per_split": per_split_counts,
    }


def validate_timeline_alignment(df_a: pd.DataFrame, df_b: pd.DataFrame) -> dict[str, Any]:
    """
    Strictly verify that Timeline A and Timeline B share the exact same rows, student ordering,
    `student_interaction_index`, `skill_id`, `interaction_order`, `raw_score`, `is_fractional`,
    and `split`, differing ONLY in `label_observed`, `correct` (on fractional rows), and `experiment`.
    """
    if len(df_a) != len(df_b):
        raise AssertionError(f"Row count mismatch between A ({len(df_a)}) and B ({len(df_b)}).")

    aligned_cols = (
        "student_id",
        "student_interaction_index",
        "skill_id",
        "interaction_order",
        "raw_score",
        "is_fractional",
        "split",
    )
    for col in aligned_cols:
        arr_a = df_a[col].to_numpy()
        arr_b = df_b[col].to_numpy()
        if not np.array_equal(arr_a, arr_b):
            raise AssertionError(f"Timeline A/B alignment failed on column '{col}'.")

    # Non-fractional rows must match identically in correct label too
    non_frac_mask = ~df_a["is_fractional"].to_numpy(dtype=bool)
    a_non_frac = df_a.loc[non_frac_mask, "correct"].astype(np.int8).to_numpy()
    b_non_frac = df_b.loc[non_frac_mask, "correct"].astype(np.int8).to_numpy()
    if not np.array_equal(a_non_frac, b_non_frac):
        raise AssertionError("Binary non-fractional `correct` labels differ between A and B.")

    frac_mask = ~non_frac_mask
    if not df_a.loc[frac_mask, "label_observed"].all():
        raise AssertionError("Timeline A fractional rows must have label_observed=True.")
    if df_b.loc[frac_mask, "label_observed"].any():
        raise AssertionError("Timeline B fractional rows must have label_observed=False.")
    if not df_b.loc[frac_mask, "correct"].isna().all():
        raise AssertionError("Timeline B fractional rows must have correct=NA/None.")

    return {
        "aligned_rows": int(len(df_a)),
        "exact_column_alignment": list(aligned_cols),
        "binary_labels_identical": True,
        "fractional_a_observed_b_unlabeled": True,
        "fractional_rows_aligned": int(frac_mask.sum()),
    }
