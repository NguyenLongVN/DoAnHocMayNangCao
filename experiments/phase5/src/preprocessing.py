from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

STANDARD_COLUMNS = [
    "student_id",
    "skill_id",
    "interaction_order",
    "raw_score",
    "correct",
]


def _sanitize_raw(df_raw: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, int]]:
    required = ("user_id", "log_id", "sequence_id", "correct")
    missing_cols = [c for c in required if c not in df_raw.columns]
    if missing_cols:
        raise ValueError(f"Missing required raw columns: {missing_cols}")

    work = df_raw.loc[:, list(required)].copy()
    rows_initial = int(len(work))

    work["user_id"] = pd.to_numeric(work["user_id"], errors="coerce")
    work["log_id"] = pd.to_numeric(work["log_id"], errors="coerce")
    work["sequence_id"] = pd.to_numeric(work["sequence_id"], errors="coerce")
    work["correct"] = pd.to_numeric(work["correct"], errors="coerce")

    null_mask = work.isna().any(axis=1)
    dropped_nulls = int(null_mask.sum())
    work = work.loc[~null_mask].copy()

    out_of_range_mask = (work["correct"] < 0.0) | (work["correct"] > 1.0)
    dropped_out_of_range = int(out_of_range_mask.sum())
    work = work.loc[~out_of_range_mask].copy()

    before_exact_dup = len(work)
    work = work.drop_duplicates()
    dropped_exact_dups = int(before_exact_dup - len(work))

    before_log_dup = len(work)
    work = work.drop_duplicates(subset=["log_id"], keep="first")
    dropped_log_dups = int(before_log_dup - len(work))

    work["student_id"] = work["user_id"].astype(np.int64)
    work["skill_id"] = work["sequence_id"].astype(np.int64)
    work["interaction_order"] = work["log_id"].astype(np.int64)
    work["raw_score"] = work["correct"].astype(np.float64)

    stats = {
        "rows_initial": rows_initial,
        "dropped_nulls": dropped_nulls,
        "dropped_out_of_range_scores": dropped_out_of_range,
        "dropped_exact_duplicates": dropped_exact_dups,
        "dropped_duplicate_interaction_order": dropped_log_dups,
        "rows_after_sanitize": int(len(work)),
    }
    return work, stats


def build_experiment_a(
    df_raw: pd.DataFrame,
    *,
    threshold: float = 0.70,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """
    Experiment A (Primary): keep fractional scores and assign binary label via `raw_score >= threshold`.
    Preserves original `raw_score` without rounding.
    """
    work, sanitize_stats = _sanitize_raw(df_raw)
    work["correct"] = (work["raw_score"] >= float(threshold)).astype(np.int8)

    df_a = (
        work.loc[:, STANDARD_COLUMNS]
        .sort_values(["student_id", "interaction_order"], kind="mergesort")
        .reset_index(drop=True)
    )
    fractional_mask = (df_a["raw_score"] > 0.0) & (df_a["raw_score"] < 1.0)
    pos_count = int((df_a["correct"] == 1).sum())
    neg_count = int((df_a["correct"] == 0).sum())

    stats: dict[str, Any] = {
        **sanitize_stats,
        "threshold": float(threshold),
        "rows": int(len(df_a)),
        "unique_students": int(df_a["student_id"].nunique()),
        "unique_skills": int(df_a["skill_id"].nunique()),
        "fractional_kept_count": int(fractional_mask.sum()),
        "fractional_mapped_to_1": int((fractional_mask & (df_a["correct"] == 1)).sum()),
        "fractional_mapped_to_0": int((fractional_mask & (df_a["correct"] == 0)).sum()),
        "positive_count": pos_count,
        "negative_count": neg_count,
        "positive_rate": float(pos_count / len(df_a)) if len(df_a) else 0.0,
        "raw_score_mean": float(df_a["raw_score"].mean()) if len(df_a) else 0.0,
    }
    return df_a, stats


def build_experiment_b(df_raw: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, Any]]:
    """
    Experiment B (Strict Binary Sensitivity): keep strictly raw_score == 1.0 or 0.0,
    dropping all fractional scores without rounding.
    """
    work, sanitize_stats = _sanitize_raw(df_raw)
    rows_before = int(len(work))
    students_before_set = set(work["student_id"].unique().tolist())
    skills_before = int(work["skill_id"].nunique())

    strict_mask = (work["raw_score"] == 0.0) | (work["raw_score"] == 1.0)
    fractional_dropped = int((~strict_mask).sum())
    filtered = work.loc[strict_mask].copy()
    filtered["correct"] = (filtered["raw_score"] == 1.0).astype(np.int8)

    df_b = (
        filtered.loc[:, STANDARD_COLUMNS]
        .sort_values(["student_id", "interaction_order"], kind="mergesort")
        .reset_index(drop=True)
    )
    students_after_set = set(df_b["student_id"].unique().tolist())
    students_zero_remaining = sorted(students_before_set - students_after_set)
    pos_count = int((df_b["correct"] == 1).sum())
    neg_count = int((df_b["correct"] == 0).sum())

    stats: dict[str, Any] = {
        **sanitize_stats,
        "rows_before_strict_filter": rows_before,
        "rows_after_strict_filter": int(len(df_b)),
        "fractional_dropped_count": fractional_dropped,
        "fractional_dropped_pct": float(fractional_dropped / rows_before * 100.0) if rows_before else 0.0,
        "students_before_strict_filter": len(students_before_set),
        "students_after_strict_filter": len(students_after_set),
        "students_dropped_zero_remaining_count": len(students_zero_remaining),
        "skills_before_strict_filter": skills_before,
        "skills_after_strict_filter": int(df_b["skill_id"].nunique()),
        "positive_count": pos_count,
        "negative_count": neg_count,
        "positive_rate": float(pos_count / len(df_b)) if len(df_b) else 0.0,
    }
    return df_b, stats


def summarize_dataset(df: pd.DataFrame) -> dict[str, Any]:
    if len(df) == 0:
        return {
            "rows": 0,
            "unique_students": 0,
            "unique_skills": 0,
            "positive_count": 0,
            "negative_count": 0,
            "positive_rate": 0.0,
        }
    pos_count = int((df["correct"] == 1).sum())
    neg_count = int((df["correct"] == 0).sum())
    stu_counts = df.groupby("student_id").size().to_numpy()
    return {
        "rows": int(len(df)),
        "unique_students": int(df["student_id"].nunique()),
        "unique_skills": int(df["skill_id"].nunique()),
        "positive_count": pos_count,
        "negative_count": neg_count,
        "positive_rate": float(pos_count / len(df)),
        "raw_score_mean": float(df["raw_score"].mean()),
        "fractional_count": int(((df["raw_score"] > 0.0) & (df["raw_score"] < 1.0)).sum()),
        "interactions_per_student_min": int(np.min(stu_counts)),
        "interactions_per_student_median": float(np.median(stu_counts)),
        "interactions_per_student_mean": float(np.mean(stu_counts)),
        "interactions_per_student_max": int(np.max(stu_counts)),
    }


def _eligible_students(
    df: pd.DataFrame,
    min_interactions_per_student: int,
    min_distinct_skills_per_student: int,
) -> set[int]:
    if len(df) == 0:
        return set()
    grouped = df.groupby("student_id").agg(
        n_interactions=("interaction_order", "size"),
        n_skills=("skill_id", "nunique"),
    )
    ok = grouped[
        (grouped["n_interactions"] >= min_interactions_per_student)
        & (grouped["n_skills"] >= min_distinct_skills_per_student)
    ]
    return {int(s) for s in ok.index.tolist()}


def build_common_student_cohort(
    df_a: pd.DataFrame,
    df_b: pd.DataFrame,
    *,
    min_interactions_per_student: int = 2,
    min_distinct_skills_per_student: int = 1,
) -> tuple[pd.DataFrame, pd.DataFrame, dict[str, Any]]:
    """
    Build common eligible student cohort present in BOTH Experiment A and Experiment B
    and meeting the pre-locked minimum interaction/skill thresholds in both datasets.
    """
    any_a = {int(s) for s in df_a["student_id"].unique().tolist()}
    any_b = {int(s) for s in df_b["student_id"].unique().tolist()}
    any_common = any_a & any_b

    eligible_a = _eligible_students(df_a, min_interactions_per_student, min_distinct_skills_per_student)
    eligible_b = _eligible_students(df_b, min_interactions_per_student, min_distinct_skills_per_student)
    common_eligible = sorted(eligible_a & eligible_b)
    common_set = set(common_eligible)

    df_a_common = (
        df_a.loc[df_a["student_id"].isin(common_set)]
        .sort_values(["student_id", "interaction_order"], kind="mergesort")
        .reset_index(drop=True)
    )
    df_b_common = (
        df_b.loc[df_b["student_id"].isin(common_set)]
        .sort_values(["student_id", "interaction_order"], kind="mergesort")
        .reset_index(drop=True)
    )

    cohort_stats = {
        "min_interactions_per_student": int(min_interactions_per_student),
        "min_distinct_skills_per_student": int(min_distinct_skills_per_student),
        "students_any_a": len(any_a),
        "students_any_b": len(any_b),
        "students_any_common": len(any_common),
        "students_eligible_a": len(eligible_a),
        "students_eligible_b": len(eligible_b),
        "students_common_eligible": len(common_eligible),
        "students_excluded_from_a_full": len(any_a - common_set),
        "students_excluded_from_b_full": len(any_b - common_set),
        "a_common_summary": summarize_dataset(df_a_common),
        "b_common_summary": summarize_dataset(df_b_common),
    }
    return df_a_common, df_b_common, cohort_stats
