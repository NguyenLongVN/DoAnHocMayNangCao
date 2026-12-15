from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd
import pytest

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from sequence_builder.builder import assign_student_interaction_index
from sequence_builder.validation import validate_student_interaction_index


def test_student_interaction_index_contiguous_from_1_and_independent_of_log_id() -> None:
    # Deliberately large non-contiguous log_ids and interleaved skill switches
    df_raw = pd.DataFrame(
        [
            {"user_id": 101, "log_id": 1001, "sequence_id": 5, "correct": 1.0},
            {"user_id": 101, "log_id": 5099, "sequence_id": 5, "correct": 0.5},
            {"user_id": 102, "log_id": 1002, "sequence_id": 3, "correct": 0.0},
            {"user_id": 101, "log_id": 9000, "sequence_id": 8, "correct": 0.0},
            {"user_id": 101, "log_id": 9999, "sequence_id": 5, "correct": 1.0},
            {"user_id": 102, "log_id": 1200, "sequence_id": 3, "correct": 1.0},
        ]
    )
    indexed = assign_student_interaction_index(df_raw)
    report = validate_student_interaction_index(
        indexed,
        expected_counts_per_student={101: 4, 102: 2},
    )
    assert report["all_start_at_1"] is True
    assert report["all_contiguous_1_to_n"] is True
    assert report["zero_duplicate_student_index"] is True
    assert report["skill_switch_events_preserved"] == 2  # 101: 5 -> 8 -> 5

    s101 = indexed[indexed["student_id"] == 101]
    assert s101["student_interaction_index"].tolist() == [1, 2, 3, 4]
    assert s101["interaction_order"].tolist() == [1001, 5099, 9000, 9999]
    assert s101["skill_id"].tolist() == [5, 5, 8, 5]


def test_validate_rejects_duplicate_or_gapped_index() -> None:
    bad_dup = pd.DataFrame(
        [
            {"student_id": 1, "student_interaction_index": 1, "skill_id": 10},
            {"student_id": 1, "student_interaction_index": 1, "skill_id": 10},
        ]
    )
    with pytest.raises(AssertionError, match="Duplicate"):
        validate_student_interaction_index(bad_dup)

    bad_gap = pd.DataFrame(
        [
            {"student_id": 1, "student_interaction_index": 1, "skill_id": 10},
            {"student_id": 1, "student_interaction_index": 3, "skill_id": 10},
        ]
    )
    with pytest.raises(AssertionError, match="Non-contiguous"):
        validate_student_interaction_index(bad_gap)
