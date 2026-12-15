from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from sequence_builder.schemas import TIMELINE_COLUMNS


def load_split_students_metadata(split_json_path: str | Path) -> dict[str, list[int]]:
    path = Path(split_json_path)
    if not path.exists():
        raise FileNotFoundError(f"Checkpoint 1.1 split metadata not found: {path}")
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    for key in ("train", "val", "test"):
        if key not in data or not isinstance(data[key], list):
            raise ValueError(f"Invalid split_students.json: missing list '{key}'.")
    return {k: [int(x) for x in data[k]] for k in ("train", "val", "test")}


def assign_student_interaction_index(df_raw: pd.DataFrame) -> pd.DataFrame:
    """
    Assign contiguous 1-based `student_interaction_index` per student strictly in
    original raw CSV appearance order, BEFORE any cohort or fractional filtering.
    Never re-sorts by `sequence_id` and never infers gaps from `log_id` differences.
    """
    required = ("user_id", "log_id", "sequence_id", "correct")
    missing = [c for c in required if c not in df_raw.columns]
    if missing:
        raise ValueError(f"Missing required columns in raw dataframe: {missing}")

    work = df_raw.loc[:, list(required)].copy()
    if work.isna().any().any():
        raise ValueError("Unexpected null values encountered in raw dataframe.")

    work["student_id"] = work["user_id"].astype(np.int64)
    work["skill_id"] = work["sequence_id"].astype(np.int64)
    work["interaction_order"] = work["log_id"].astype(np.int64)
    work["raw_score"] = work["correct"].astype(np.float64)

    # Strict raw file appearance order per student
    work["student_interaction_index"] = (
        work.groupby("student_id", sort=False).cumcount().astype(np.int64) + 1
    )
    work["is_fractional"] = (work["raw_score"] > 0.0) & (work["raw_score"] < 1.0)
    return work


def build_timelines_a_and_b(
    df_raw: pd.DataFrame,
    split_students: dict[str, list[int]],
    *,
    threshold_a: float = 0.70,
) -> tuple[pd.DataFrame, pd.DataFrame, dict[str, Any]]:
    """
    Reconstruct aligned Timeline A and Timeline B from raw CSV + Checkpoint 1.1 splits:
    1. Index all raw interactions per student (`1..N`) prior to any filtering.
    2. Filter to the 19,350 common students and assign `split` from `split_students`.
    3. Preserve identical row ordering `(student_id, student_interaction_index)` for A and B.
    4. Experiment A labels all interactions via `raw_score >= threshold_a` (`label_observed=True`).
    5. Experiment B keeps binary `0.0`/`1.0` (`label_observed=True`) and marks fractional
       interactions as unlabeled (`label_observed=False`, `correct=pd.NA`) in place.
    """
    indexed_raw = assign_student_interaction_index(df_raw)

    student_to_split: dict[int, str] = {}
    for split_name in ("train", "val", "test"):
        for sid in split_students[split_name]:
            if sid in student_to_split:
                raise ValueError(f"Student {sid} appears in multiple splits.")
            student_to_split[sid] = split_name

    cohort_ids = set(student_to_split.keys())
    cohort_df = indexed_raw.loc[indexed_raw["student_id"].isin(cohort_ids)].copy()
    cohort_df["split"] = cohort_df["student_id"].map(student_to_split)

    # Sort deterministically by (student_id, student_interaction_index) — never by skill_id
    cohort_df = cohort_df.sort_values(
        ["student_id", "student_interaction_index"],
        kind="mergesort",
    ).reset_index(drop=True)

    # Build Timeline A (threshold >= 0.70, all interactions observed)
    timeline_a = cohort_df.copy()
    timeline_a["correct"] = pd.array(
        np.where(timeline_a["raw_score"] >= float(threshold_a), 1, 0),
        dtype="Int8",
    )
    timeline_a["label_observed"] = True
    timeline_a["experiment"] = "A"
    timeline_a = timeline_a.loc[:, TIMELINE_COLUMNS].copy()

    # Build Timeline B (strict binary observed, fractional kept in place as unlabeled)
    timeline_b = cohort_df.copy()
    is_frac = timeline_b["is_fractional"].to_numpy(dtype=bool)
    raw_vals = timeline_b["raw_score"].to_numpy(dtype=np.float64)

    non_frac_invalid = (~is_frac) & (raw_vals != 0.0) & (raw_vals != 1.0)
    if np.any(non_frac_invalid):
        raise ValueError("Unexpected non-binary non-fractional raw_score encountered.")

    # Vectorized Int8 nullable array: 1 where raw==1.0, 0 where raw==0.0, <NA>/null where is_fractional
    one_mask = (~is_frac) & (raw_vals == 1.0)
    raw_int = np.where(one_mask, 1, 0).astype(np.int8)
    correct_b_arr = pd.Series(raw_int, dtype="Int8").mask(is_frac).array

    timeline_b["correct"] = correct_b_arr
    timeline_b["label_observed"] = ~is_frac
    timeline_b["experiment"] = "B"
    timeline_b = timeline_b.loc[:, TIMELINE_COLUMNS].copy()

    build_meta = {
        "raw_total_rows": int(len(df_raw)),
        "raw_unique_students": int(indexed_raw["student_id"].nunique()),
        "raw_unique_skills": int(indexed_raw["skill_id"].nunique()),
        "raw_fractional_rows": int(indexed_raw["is_fractional"].sum()),
        "cohort_students": len(cohort_ids),
        "cohort_total_rows": int(len(cohort_df)),
        "cohort_binary_rows": int((~is_frac).sum()),
        "cohort_fractional_rows": int(is_frac.sum()),
        "threshold_a": float(threshold_a),
    }
    return timeline_a, timeline_b, build_meta
