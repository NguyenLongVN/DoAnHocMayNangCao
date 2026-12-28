from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from typing import Iterable, Sequence

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.scoring.bkt_engine import (
    BktKnowledgeState,
    BktParams,
    BktStepTrace,
    BktThresholds,
    UiKnowledgeClassification,
    classify_knowledge_state,
    compute_bkt_confidence,
    default_bkt_params,
    default_bkt_thresholds,
    step_bkt,
)
from app.scoring.normalizer import (
    load_and_normalize_exam_observations,
    load_and_normalize_student_class_observations,
    normalize_observations,
)
from app.scoring.schemas import BktObservation, NormalizationResult, RawAnswerRecord


class BktTopicEvaluation(BaseModel):
    """Deterministic Full Replay output for a single (student_id, topic_id) pair."""

    model_config = ConfigDict(frozen=True)

    student_id: str
    topic_id: str
    mastery_score: float
    previous_mastery_score: float | None
    trend: float
    confidence_level: float
    confidence_sufficient: bool
    bkt_state: BktKnowledgeState
    classification: UiKnowledgeClassification
    consecutive_strong_count: int
    total_attempts: int
    correct_count: int
    last_observed_at: datetime | None = None
    traces: list[BktStepTrace] = Field(default_factory=list)


def _recompute_topic_deltas(ordered_obs: Sequence[BktObservation]) -> list[BktObservation]:
    """
    Ensure delta_days strictly reflects valid observations in chronological order
    within this single (student_id, primary_topic_id) history.
    """
    out: list[BktObservation] = []
    prev_ts: datetime | None = None
    for obs in ordered_obs:
        dt = 0.0 if prev_ts is None else round(max(0.0, (obs.submitted_at - prev_ts).total_seconds() / 86400.0), 6)
        prev_ts = obs.submitted_at
        if dt == obs.delta_days:
            out.append(obs)
        else:
            out.append(obs.model_copy(update={"delta_days": dt}))
    return out


def replay_topic_bkt(
    student_id: str,
    topic_id: str,
    observations: Sequence[BktObservation],
    *,
    params: BktParams | None = None,
    thresholds: BktThresholds | None = None,
) -> BktTopicEvaluation:
    """
    Execute deterministic Full Replay from P(L0) over valid observations belonging
    strictly to (student_id, topic_id). Never reads prior materialized state.
    """
    p = params or default_bkt_params()
    th = thresholds or default_bkt_thresholds()

    filtered = [
        o for o in observations
        if o.student_id == student_id and o.primary_topic_id == topic_id
    ]
    if not filtered:
        mastery_0 = round(p.p_l0, 3)
        bkt_state, ui_state, sufficient = classify_knowledge_state(mastery_0, 0.0, th)
        return BktTopicEvaluation(
            student_id=student_id,
            topic_id=topic_id,
            mastery_score=mastery_0,
            previous_mastery_score=None,
            trend=0.0,
            confidence_level=0.0,
            confidence_sufficient=sufficient,
            bkt_state=bkt_state,
            classification=ui_state,
            consecutive_strong_count=0,
            total_attempts=0,
            correct_count=0,
            last_observed_at=None,
            traces=[],
        )

    # Deduplicate defensively by source_id and sort deterministically (same-timestamp safe)
    dedup_by_src: dict[str, BktObservation] = {}
    for o in filtered:
        dedup_by_src.setdefault(o.source_id, o)

    sorted_raw = sorted(
        dedup_by_src.values(),
        key=lambda o: (o.submitted_at, o.attempt_number, o.source_id),
    )
    ordered = _recompute_topic_deltas(sorted_raw)

    # Group into timestamped assessment batches so previous_mastery, trend, and consecutive_strong_count
    # are 100% idempotent across retries and independent of materialized DB rows.
    batches: list[list[BktObservation]] = []
    for obs in ordered:
        batch_key = (obs.submitted_at, obs.attempt_number)
        if not batches or (batches[-1][0].submitted_at, batches[-1][0].attempt_number) != batch_key:
            batches.append([obs])
        else:
            batches[-1].append(obs)

    current_p = p.p_l0
    traces: list[BktStepTrace] = []
    processed_obs: list[BktObservation] = []
    batch_post_mastery: list[tuple[float, float]] = []  # (mastery, confidence)
    obs_index = 0

    for batch in batches:
        for obs in batch:
            trace = step_bkt(
                current_p,
                obs.correct,
                obs.delta_days,
                p,
                is_first_observation=(obs_index == 0),
                source_id=obs.source_id,
            )
            traces.append(trace)
            current_p = trace.p_after_learn
            processed_obs.append(obs)
            obs_index += 1

        batch_conf = compute_bkt_confidence(processed_obs)
        batch_post_mastery.append((round(current_p, 3), batch_conf))

    mastery = batch_post_mastery[-1][0]
    confidence = batch_post_mastery[-1][1]
    prev_mastery = batch_post_mastery[-2][0] if len(batch_post_mastery) >= 2 else None
    trend = round(mastery - prev_mastery, 3) if prev_mastery is not None else 0.0

    consecutive_strong = 0
    for b_mastery, b_conf in reversed(batch_post_mastery):
        if b_mastery >= th.strong_threshold and b_conf >= th.min_confidence:
            consecutive_strong += 1
        else:
            break

    bkt_state, ui_state, sufficient = classify_knowledge_state(mastery, confidence, th)
    correct_count = sum(1 for o in ordered if o.correct == 1)

    return BktTopicEvaluation(
        student_id=student_id,
        topic_id=topic_id,
        mastery_score=mastery,
        previous_mastery_score=prev_mastery,
        trend=trend,
        confidence_level=confidence,
        confidence_sufficient=sufficient,
        bkt_state=bkt_state,
        classification=ui_state,
        consecutive_strong_count=consecutive_strong,
        total_attempts=len(ordered),
        correct_count=correct_count,
        last_observed_at=ordered[-1].submitted_at,
        traces=traces,
    )


def replay_from_observations(
    observations: Sequence[BktObservation],
    *,
    topic_ids: Iterable[str] | None = None,
    student_id: str | None = None,
    params: BktParams | None = None,
    thresholds: BktThresholds | None = None,
) -> dict[tuple[str, str], BktTopicEvaluation]:
    """Replay BKT across all (student_id, primary_topic_id) pairs cleanly without cross-mixing."""
    by_pair: dict[tuple[str, str], list[BktObservation]] = defaultdict(list)
    for o in observations:
        if student_id is not None and o.student_id != student_id:
            continue
        by_pair[(o.student_id, o.primary_topic_id)].append(o)

    if topic_ids is not None and student_id is not None:
        for tid in topic_ids:
            by_pair.setdefault((student_id, str(tid)), [])

    results: dict[tuple[str, str], BktTopicEvaluation] = {}
    for (sid, tid), obs_list in sorted(by_pair.items()):
        results[(sid, tid)] = replay_topic_bkt(
            sid, tid, obs_list, params=params, thresholds=thresholds
        )
    return results


def replay_from_raw_records(
    records: Iterable[RawAnswerRecord | dict],
    *,
    valid_topic_ids: Iterable[str] | None = None,
    threshold: float | None = None,
    params: BktParams | None = None,
    thresholds: BktThresholds | None = None,
) -> tuple[NormalizationResult, dict[tuple[str, str], BktTopicEvaluation]]:
    """Run Phase 1 normalization then deterministic Full Replay across all pairs."""
    norm = normalize_observations(
        records,
        valid_topic_ids=valid_topic_ids,
        threshold=threshold,
    )
    evals = replay_from_observations(
        norm.observations,
        params=params,
        thresholds=thresholds,
    )
    return norm, evals


def replay_student_class_from_db(
    db: Session,
    student_id: str,
    class_id: str,
    *,
    correct_threshold: float | None = None,
    params: BktParams | None = None,
    thresholds: BktThresholds | None = None,
) -> tuple[NormalizationResult, dict[str, BktTopicEvaluation]]:
    """
    Full Replay directly from Backend PostgreSQL source-of-truth tables for (student_id, class_id).
    Returns (NormalizationResult, {topic_id: BktTopicEvaluation}) covering all active topics of the subject.
    """
    cls_row = db.execute(
        text("SELECT subject_id FROM classes WHERE id = :class_id"),
        {"class_id": class_id},
    ).mappings().first()

    active_topic_ids: list[str] = []
    if cls_row:
        t_rows = db.execute(
            text("SELECT id FROM topics WHERE subject_id = :subject_id AND is_active = true"),
            {"subject_id": str(cls_row["subject_id"])},
        ).mappings().all()
        active_topic_ids = [str(r["id"]) for r in t_rows]

    norm = load_and_normalize_student_class_observations(
        db,
        student_id,
        class_id,
        threshold=correct_threshold,
    )
    pair_evals = replay_from_observations(
        norm.observations,
        topic_ids=active_topic_ids,
        student_id=student_id,
        params=params,
        thresholds=thresholds,
    )
    by_topic = {tid: ev for (_sid, tid), ev in pair_evals.items()}
    return norm, by_topic
