from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd


REQUIRED_ASSISTMENTS_COLUMNS = ("user_id", "log_id", "sequence_id", "correct")


def _summarize_series(arr: np.ndarray) -> dict[str, float]:
    if len(arr) == 0:
        return {}
    return {
        "count": int(len(arr)),
        "min": float(np.min(arr)),
        "p25": float(np.percentile(arr, 25)),
        "median": float(np.median(arr)),
        "mean": float(np.mean(arr)),
        "p75": float(np.percentile(arr, 75)),
        "p95": float(np.percentile(arr, 95)),
        "max": float(np.max(arr)),
    }


def load_assistments_csv(csv_path: str | Path) -> pd.DataFrame:
    """Load ASSISTments 2015 CSV read-only and verify required schema columns exist."""
    path = Path(csv_path)
    if not path.exists():
        raise FileNotFoundError(f"ASSISTments dataset not found at: {path}")

    df = pd.read_csv(path, low_memory=False)
    missing_cols = [c for c in REQUIRED_ASSISTMENTS_COLUMNS if c not in df.columns]
    if missing_cols:
        raise ValueError(f"Missing required columns in ASSISTments CSV: {missing_cols}")
    return df


def validate_assistments_dataframe(df: pd.DataFrame) -> dict[str, Any]:
    """Run independent validation statistics on raw ASSISTments dataframe."""
    missing_cols = [c for c in REQUIRED_ASSISTMENTS_COLUMNS if c not in df.columns]
    if missing_cols:
        raise ValueError(f"Missing required columns: {missing_cols}")

    null_counts = {col: int(df[col].isna().sum()) for col in df.columns}
    exact_duplicates = int(df.duplicated().sum())
    dup_log_id = int(df["log_id"].duplicated().sum())

    correct_series = pd.to_numeric(df["correct"], errors="coerce")
    invalid_correct_parse = int(correct_series.isna().sum()) - null_counts["correct"]

    exact_zero_count = int((correct_series == 0.0).sum())
    exact_one_count = int((correct_series == 1.0).sum())
    fractional_mask = correct_series.notna() & (correct_series != 0.0) & (correct_series != 1.0)
    fractional_count = int(fractional_mask.sum())
    out_of_range_count = int(((correct_series < 0.0) | (correct_series > 1.0)).sum())

    correct_dist = {
        str(k): int(v) for k, v in df["correct"].value_counts(dropna=False).items()
    }

    log_id_numeric = pd.to_numeric(df["log_id"], errors="coerce")
    log_id_non_positive = int((log_id_numeric <= 0).sum())
    file_order_non_monotonic = int((df.groupby("user_id")["log_id"].diff().dropna() <= 0).sum())

    user_counts = df.groupby("user_id").size().to_numpy()
    user_seq_counts = df.groupby(["user_id", "sequence_id"]).size().to_numpy()
    seq_counts = df.groupby("sequence_id").size().to_numpy()

    return {
        "rows": int(len(df)),
        "columns": list(df.columns),
        "dtypes": {col: str(df[col].dtype) for col in df.columns},
        "unique_students": int(df["user_id"].nunique(dropna=True)),
        "unique_sequences": int(df["sequence_id"].nunique(dropna=True)),
        "unique_log_ids": int(df["log_id"].nunique(dropna=True)),
        "unique_user_sequence_pairs": int(len(user_seq_counts)),
        "null_counts": null_counts,
        "exact_duplicates": exact_duplicates,
        "duplicate_log_id": dup_log_id,
        "log_id_non_positive": log_id_non_positive,
        "log_id_non_monotonic_within_user_file_order": file_order_non_monotonic,
        "correct_summary": {
            "exact_zero_count": exact_zero_count,
            "exact_one_count": exact_one_count,
            "fractional_count": fractional_count,
            "fractional_pct": float(fractional_count / len(df) * 100.0) if len(df) else 0.0,
            "out_of_range_count": out_of_range_count,
            "invalid_parse_count": invalid_correct_parse,
            "min": float(correct_series.min()) if len(df) else None,
            "max": float(correct_series.max()) if len(df) else None,
            "mean": float(correct_series.mean()) if len(df) else None,
            "value_counts": correct_dist,
        },
        "interactions_per_student": _summarize_series(user_counts),
        "interactions_per_sequence": _summarize_series(seq_counts),
        "interactions_per_student_sequence": _summarize_series(user_seq_counts),
    }
