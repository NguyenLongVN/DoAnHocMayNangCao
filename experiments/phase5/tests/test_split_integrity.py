from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from sequence_builder.validation import validate_split_integrity


def test_persisted_stage2_split_integrity_matches_checkpoint1_1() -> None:
    c11_split_path = EXP_ROOT / "outputs" / "assistments" / "split_metadata" / "split_students.json"
    c12_summary_path = EXP_ROOT / "outputs" / "checkpoint_1_2" / "metadata" / "sequence_summary.json"
    if not c12_summary_path.exists():
        return

    with open(c11_split_path, "r", encoding="utf-8") as f:
        split_students = json.load(f)

    assert len(split_students["train"]) == 13545
    assert len(split_students["val"]) == 2902
    assert len(split_students["test"]) == 2903

    a_all = pd.read_parquet(EXP_ROOT / "outputs" / "checkpoint_1_2" / "timeline_a" / "timeline_a_all.parquet")
    b_all = pd.read_parquet(EXP_ROOT / "outputs" / "checkpoint_1_2" / "timeline_b" / "timeline_b_all.parquet")

    rep_a = validate_split_integrity(a_all, split_students)
    rep_b = validate_split_integrity(b_all, split_students)
    assert rep_a["zero_overlap"] is True
    assert rep_b["zero_overlap"] is True
    assert rep_a["per_split"]["train"]["rows"] == rep_b["per_split"]["train"]["rows"] == 501392
    assert rep_a["per_split"]["val"]["rows"] == rep_b["per_split"]["val"]["rows"] == 103724
    assert rep_a["per_split"]["test"]["rows"] == rep_b["per_split"]["test"]["rows"] == 102838
