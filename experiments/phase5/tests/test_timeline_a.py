from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from sequence_builder.builder import build_timelines_a_and_b
from sequence_builder.schemas import TIMELINE_COLUMNS
from sequence_builder.validation import validate_timeline_a


def test_timeline_a_threshold_0_70_and_no_null_labels() -> None:
    df_raw = pd.DataFrame(
        [
            {"user_id": 1, "log_id": 10, "sequence_id": 7, "correct": 0.70},
            {"user_id": 1, "log_id": 20, "sequence_id": 7, "correct": 0.6999},
            {"user_id": 1, "log_id": 30, "sequence_id": 7, "correct": 0.333333333},
            {"user_id": 2, "log_id": 40, "sequence_id": 8, "correct": 1.0},
            {"user_id": 3, "log_id": 50, "sequence_id": 8, "correct": 0.0},
        ]
    )
    splits = {"train": [1], "val": [2], "test": [3]}
    timeline_a, _, _ = build_timelines_a_and_b(df_raw, splits, threshold_a=0.70)

    assert list(timeline_a.columns) == TIMELINE_COLUMNS
    stats = validate_timeline_a(timeline_a, threshold=0.70)
    assert stats["rows"] == 5
    assert stats["labeled_rows"] == 5
    assert stats["unlabeled_rows"] == 0
    assert stats["fractional_rows"] == 3
    assert timeline_a.loc[timeline_a["student_id"] == 1, "correct"].astype(int).tolist() == [1, 0, 0]
