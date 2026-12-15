from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

EXP_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = EXP_ROOT.parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from sequence_builder.validation import validate_timeline_a, validate_timeline_alignment, validate_timeline_b


def test_persisted_fractional_preservation_and_full_alignment_with_raw_csv() -> None:
    raw_csv = REPO_ROOT / "datasets" / "phase5" / "assistments" / "2015_100_skill_builders_main_problems.csv"
    c12_summary = EXP_ROOT / "outputs" / "checkpoint_1_2" / "metadata" / "sequence_summary.json"
    if not raw_csv.exists() or not c12_summary.exists():
        return

    with open(c12_summary, "r", encoding="utf-8") as f:
        meta = json.load(f)

    a_all = pd.read_parquet(EXP_ROOT / "outputs" / "checkpoint_1_2" / "timeline_a" / "timeline_a_all.parquet")
    b_all = pd.read_parquet(EXP_ROOT / "outputs" / "checkpoint_1_2" / "timeline_b" / "timeline_b_all.parquet")

    stats_a = validate_timeline_a(a_all, threshold=0.70)
    stats_b = validate_timeline_b(b_all)
    align = validate_timeline_alignment(a_all, b_all)

    assert stats_a["rows"] == 707954
    assert stats_b["rows"] == 707954
    assert stats_b["labeled_binary_rows"] == 683311
    assert stats_b["unlabeled_fractional_rows"] == 24643
    assert align["aligned_rows"] == 707954
    assert align["fractional_rows_aligned"] == 24643
    assert meta["raw_index_validation"]["all_contiguous_1_to_n"] is True
