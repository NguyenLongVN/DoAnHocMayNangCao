from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from sequence_builder.builder import build_timelines_a_and_b
from sequence_builder.validation import validate_timeline_b


def test_timeline_b_keeps_fractional_as_unlabeled_none_without_deletion() -> None:
    df_raw = pd.DataFrame(
        [
            {"user_id": 1, "log_id": 10, "sequence_id": 5, "correct": 1.0},
            {"user_id": 1, "log_id": 20, "sequence_id": 5, "correct": 0.666666667},
            {"user_id": 1, "log_id": 30, "sequence_id": 5, "correct": 0.75},
            {"user_id": 1, "log_id": 40, "sequence_id": 5, "correct": 0.0},
            {"user_id": 2, "log_id": 50, "sequence_id": 6, "correct": 1.0},
            {"user_id": 3, "log_id": 60, "sequence_id": 6, "correct": 0.0},
        ]
    )
    splits = {"train": [1], "val": [2], "test": [3]}
    _, timeline_b, _ = build_timelines_a_and_b(df_raw, splits, threshold_a=0.70)

    stats = validate_timeline_b(timeline_b)
    assert stats["rows"] == 6
    assert stats["labeled_binary_rows"] == 4
    assert stats["unlabeled_fractional_rows"] == 2

    s1 = timeline_b[timeline_b["student_id"] == 1].sort_values("student_interaction_index")
    assert s1["student_interaction_index"].tolist() == [1, 2, 3, 4]
    assert s1["label_observed"].tolist() == [True, False, False, True]
    assert int(s1.iloc[0]["correct"]) == 1
    assert pd.isna(s1.iloc[1]["correct"])
    assert pd.isna(s1.iloc[2]["correct"])
    assert int(s1.iloc[3]["correct"]) == 0
