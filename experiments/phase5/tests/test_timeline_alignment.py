from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from sequence_builder.builder import build_timelines_a_and_b
from sequence_builder.validation import validate_timeline_alignment


def test_timeline_a_and_b_perfect_alignment_and_only_label_diffs() -> None:
    df_raw = pd.DataFrame(
        [
            {"user_id": 10, "log_id": 1, "sequence_id": 1, "correct": 1.0},
            {"user_id": 10, "log_id": 2, "sequence_id": 2, "correct": 0.666666667},
            {"user_id": 10, "log_id": 3, "sequence_id": 1, "correct": 0.0},
            {"user_id": 20, "log_id": 4, "sequence_id": 2, "correct": 0.75},
            {"user_id": 30, "log_id": 5, "sequence_id": 1, "correct": 1.0},
        ]
    )
    splits = {"train": [10], "val": [20], "test": [30]}
    timeline_a, timeline_b, _ = build_timelines_a_and_b(df_raw, splits, threshold_a=0.70)

    report = validate_timeline_alignment(timeline_a, timeline_b)
    assert report["aligned_rows"] == 5
    assert report["binary_labels_identical"] is True
    assert report["fractional_a_observed_b_unlabeled"] is True
    assert report["fractional_rows_aligned"] == 2
