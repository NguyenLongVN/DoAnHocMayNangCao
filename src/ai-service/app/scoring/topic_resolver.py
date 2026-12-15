from __future__ import annotations

import json
import math
from typing import Any, Iterable

from app.scoring.schemas import TopicWeightEntry


class MissingPrimaryTopicError(ValueError):
    """Raised when no valid topic_id can be determined for a question answer."""


def parse_topic_weights(raw_snapshot: Any) -> list[TopicWeightEntry]:
    """Parse topic_weights_snapshot (JSON string, list of dicts, or TopicWeightEntry list)."""
    if raw_snapshot is None:
        return []

    parsed: Any = raw_snapshot
    if isinstance(raw_snapshot, str):
        stripped = raw_snapshot.strip()
        if not stripped:
            return []
        try:
            parsed = json.loads(stripped)
        except json.JSONDecodeError as exc:
            raise MissingPrimaryTopicError(f"Malformed topic_weights_snapshot JSON: {exc}") from exc

    if not isinstance(parsed, list):
        raise MissingPrimaryTopicError("topic_weights_snapshot must be a JSON array.")

    entries: list[TopicWeightEntry] = []
    for item in parsed:
        if isinstance(item, TopicWeightEntry):
            entries.append(item)
            continue
        if not isinstance(item, dict):
            continue
        raw_tid = item.get("topic_id")
        raw_weight = item.get("weight", 1.0)
        if raw_tid is None:
            continue
        tid = str(raw_tid).strip()
        if not tid:
            continue
        try:
            weight = float(raw_weight)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(weight) or weight <= 0.0:
            continue
        entries.append(TopicWeightEntry(topic_id=tid, weight=weight))

    return entries


def resolve_primary_topic(
    raw_snapshot: Any,
    valid_topic_ids: Iterable[str] | None = None,
) -> str:
    """
    Resolve exactly one primary_topic_id from topic_weights_snapshot:
    - Single valid topic -> use it.
    - Multiple valid topics -> pick highest weight (tie-broken deterministically by topic_id).
    - Never guess or assign a random topic if missing/invalid -> raise MissingPrimaryTopicError.
    """
    entries = parse_topic_weights(raw_snapshot)
    allowed_set = {str(t).strip() for t in valid_topic_ids} if valid_topic_ids is not None else None

    candidates = [
        e for e in entries if allowed_set is None or e.topic_id in allowed_set
    ]

    if not candidates:
        raise MissingPrimaryTopicError("No valid primary topic found in topic_weights_snapshot.")

    # Pick highest weight; deterministic tie-break on smallest topic_id string
    best = max(candidates, key=lambda e: (e.weight, _ReverseStr(e.topic_id)))
    return best.topic_id


class _ReverseStr:
    """Helper to break weight ties deterministically using smallest lexical topic_id."""

    def __init__(self, value: str) -> None:
        self.value = value

    def __lt__(self, other: _ReverseStr) -> bool:
        return self.value > other.value

    def __eq__(self, other: object) -> bool:
        return isinstance(other, _ReverseStr) and self.value == other.value
