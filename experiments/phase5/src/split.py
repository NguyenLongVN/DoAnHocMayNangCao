from __future__ import annotations

from typing import Any, Iterable

import numpy as np
import pandas as pd


def split_students_grouped(
    student_ids: Iterable[int],
    *,
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
    test_ratio: float = 0.15,
    seed: int = 42,
) -> dict[str, list[int]]:
    """
    Deterministically partition unique student_ids into train / val / test sets
    using the provided random seed. Guarantees zero student overlap across splits.
    """
    total_ratio = train_ratio + val_ratio + test_ratio
    if abs(total_ratio - 1.0) > 1e-6:
        raise ValueError(f"Split ratios must sum to 1.0, got {total_ratio}.")

    unique_students = np.array(sorted({int(s) for s in student_ids}), dtype=np.int64)
    n = len(unique_students)
    if n < 3:
        raise ValueError(f"Need at least 3 unique students for 3-way split, got {n}.")

    rng = np.random.default_rng(seed)
    shuffled = rng.permutation(unique_students)

    n_train = max(1, int(round(n * train_ratio)))
    n_val = max(1, int(round(n * val_ratio)))
    if n_train + n_val >= n:
        n_train = max(1, n - 2)
        n_val = 1

    train_ids = sorted(shuffled[:n_train].tolist())
    val_ids = sorted(shuffled[n_train : n_train + n_val].tolist())
    test_ids = sorted(shuffled[n_train + n_val :].tolist())

    _assert_disjoint_splits(train_ids, val_ids, test_ids, expected_total=n)
    return {"train": train_ids, "val": val_ids, "test": test_ids}


def _assert_disjoint_splits(
    train_ids: Iterable[int],
    val_ids: Iterable[int],
    test_ids: Iterable[int],
    *,
    expected_total: int | None = None,
) -> None:
    s_train, s_val, s_test = set(train_ids), set(val_ids), set(test_ids)
    if s_train & s_val or s_train & s_test or s_val & s_test:
        raise AssertionError("Student leakage detected between split sets.")
    if expected_total is not None and (len(s_train) + len(s_val) + len(s_test)) != expected_total:
        raise AssertionError("Split student sets do not cover all input students exactly once.")


def apply_student_split(
    df: pd.DataFrame,
    split_students: dict[str, list[int]],
) -> dict[str, pd.DataFrame]:
    """Slice dataframe strictly by assigned student_id sets while verifying zero leakage."""
    _assert_disjoint_splits(
        split_students["train"],
        split_students["val"],
        split_students["test"],
    )
    out: dict[str, pd.DataFrame] = {}
    observed_sets: dict[str, set[int]] = {}
    for split_name in ("train", "val", "test"):
        allowed = set(split_students[split_name])
        part = (
            df.loc[df["student_id"].isin(allowed)]
            .sort_values(["student_id", "interaction_order"], kind="mergesort")
            .reset_index(drop=True)
        )
        out[split_name] = part
        observed_sets[split_name] = {int(s) for s in part["student_id"].unique().tolist()}

    if (
        (observed_sets["train"] & observed_sets["val"])
        or (observed_sets["train"] & observed_sets["test"])
        or (observed_sets["val"] & observed_sets["test"])
    ):
        raise AssertionError("Student leakage detected in split DataFrames.")

    total_rows = sum(len(part) for part in out.values())
    if total_rows != len(df):
        raise AssertionError(
            f"Split rows ({total_rows}) do not equal input cohort rows ({len(df)})."
        )
    return out


def build_split_verification_summary(
    splits_a: dict[str, pd.DataFrame],
    splits_b: dict[str, pd.DataFrame],
    split_students: dict[str, list[int]],
    *,
    target_ratios: tuple[float, float, float] = (0.70, 0.15, 0.15),
) -> dict[str, Any]:
    total_students = sum(len(v) for v in split_students.values())
    total_rows_a = sum(len(v) for v in splits_a.values())
    total_rows_b = sum(len(v) for v in splits_b.values())

    per_split: dict[str, Any] = {}
    a_b_exact_student_parity = True
    for idx, split_name in enumerate(("train", "val", "test")):
        df_a = splits_a[split_name]
        df_b = splits_b[split_name]
        s_assigned = set(split_students[split_name])
        s_a = {int(s) for s in df_a["student_id"].unique().tolist()}
        s_b = {int(s) for s in df_b["student_id"].unique().tolist()}
        if s_a != s_assigned or s_b != s_assigned:
            a_b_exact_student_parity = False

        stu_pct = len(s_assigned) / total_students * 100.0 if total_students else 0.0
        target_pct = target_ratios[idx] * 100.0
        per_split[split_name] = {
            "students": len(s_assigned),
            "student_pct": stu_pct,
            "target_pct": target_pct,
            "student_pct_diff_pp": stu_pct - target_pct,
            "a_common_rows": int(len(df_a)),
            "a_common_rows_pct": float(len(df_a) / total_rows_a * 100.0) if total_rows_a else 0.0,
            "a_common_positive_rate": float((df_a["correct"] == 1).mean()) if len(df_a) else 0.0,
            "a_common_skills": int(df_a["skill_id"].nunique()),
            "b_common_rows": int(len(df_b)),
            "b_common_rows_pct": float(len(df_b) / total_rows_b * 100.0) if total_rows_b else 0.0,
            "b_common_positive_rate": float((df_b["correct"] == 1).mean()) if len(df_b) else 0.0,
            "b_common_skills": int(df_b["skill_id"].nunique()),
        }

    # Explicit cross-split leakage checks
    leakage_pairs = {
        "train_val_a": len(set(splits_a["train"]["student_id"]) & set(splits_a["val"]["student_id"])),
        "train_test_a": len(set(splits_a["train"]["student_id"]) & set(splits_a["test"]["student_id"])),
        "val_test_a": len(set(splits_a["val"]["student_id"]) & set(splits_a["test"]["student_id"])),
        "train_val_b": len(set(splits_b["train"]["student_id"]) & set(splits_b["val"]["student_id"])),
        "train_test_b": len(set(splits_b["train"]["student_id"]) & set(splits_b["test"]["student_id"])),
        "val_test_b": len(set(splits_b["val"]["student_id"]) & set(splits_b["test"]["student_id"])),
    }

    return {
        "total_common_students": total_students,
        "a_b_exact_student_parity_across_all_splits": a_b_exact_student_parity,
        "zero_student_leakage": all(v == 0 for v in leakage_pairs.values()),
        "leakage_overlap_counts": leakage_pairs,
        "splits": per_split,
    }
