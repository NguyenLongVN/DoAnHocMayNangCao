from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable, Mapping
import networkx as nx

DEFAULT_ACTIVITY_WEIGHTS: dict[str, float] = {
    "exam": 1.0,
    "assignment": 0.6,
    "practice": 0.4,
}


def difficulty_multiplier(difficulty: int) -> float:
    if difficulty <= 1:
        return 1.0
    if difficulty == 2:
        return 1.5
    return 2.0


@dataclass(frozen=True)
class TopicObservation:
    topic_id: str
    earned_ratio: float  # 0.0 .. 1.0
    difficulty: int = 1
    activity_type: str = "exam"  # exam | assignment | practice
    age_days: float = 0.0
    topic_weight: float = 1.0


@dataclass(frozen=True)
class TopicMasteryResult:
    topic_id: str
    mastery_score: float
    previous_mastery_score: float | None
    trend: float
    confidence_level: float
    classification: str  # INSUFFICIENT_DATA | GAP | SHAKY | STRONG
    total_attempts: int
    correct_count: int


def classify_mastery(mastery_score: float, confidence_level: float) -> str:
    if confidence_level < 0.30:
        return "INSUFFICIENT_DATA"
    if mastery_score < 0.50:
        return "GAP"
    if mastery_score <= 0.80:
        return "SHAKY"
    return "STRONG"


def compute_topic_mastery(
    topic_id: str,
    observations: Iterable[TopicObservation],
    previous_mastery: float | None = None,
    activity_weights: Mapping[str, float] | None = None,
    p0: float = 0.5,
    k: float = 2.0,
    half_life_days: float = 21.0,
) -> TopicMasteryResult:
    obs_list = list(observations)
    if not obs_list:
        return TopicMasteryResult(
            topic_id=topic_id,
            mastery_score=round(p0, 3),
            previous_mastery_score=previous_mastery,
            trend=0.0,
            confidence_level=0.0,
            classification="INSUFFICIENT_DATA",
            total_attempts=0,
            correct_count=0,
        )

    act_map = activity_weights or DEFAULT_ACTIVITY_WEIGHTS
    weighted_sum = 0.0
    weighted_score_sum = 0.0

    for o in obs_list:
        d_i = difficulty_multiplier(o.difficulty)
        a_i = float(act_map.get(o.activity_type, 1.0))
        r_i = 0.5 ** (max(0.0, o.age_days) / half_life_days)
        c_i = max(0.0, float(o.topic_weight))
        w_i = d_i * a_i * r_i * c_i

        score_i = max(0.0, min(1.0, float(o.earned_ratio)))
        weighted_sum += w_i
        weighted_score_sum += w_i * score_i

    mastery = round((weighted_score_sum + k * p0) / (weighted_sum + k), 3)
    confidence = round(weighted_sum / (weighted_sum + k), 3) if (weighted_sum + k) > 0 else 0.0
    classification = classify_mastery(mastery, confidence)
    trend = round(mastery - previous_mastery, 3) if previous_mastery is not None else 0.0
    correct_count = sum(1 for o in obs_list if o.earned_ratio >= 0.999)

    return TopicMasteryResult(
        topic_id=topic_id,
        mastery_score=mastery,
        previous_mastery_score=previous_mastery,
        trend=trend,
        confidence_level=confidence,
        classification=classification,
        total_attempts=len(obs_list),
        correct_count=correct_count,
    )


def analyze_dag_gaps(
    masteries: dict[str, TopicMasteryResult],
    prerequisites: list[tuple[str, str]],  # (topic_id, prerequisite_topic_id)
) -> tuple[list[str], list[str]]:
    """
    Traces deepest weak prerequisites (GAP or SHAKY) in TopicPrerequisites DAG.
    Edge direction in DiGraph: prerequisite_topic_id -> topic_id.
    Returns (root_gaps, topologically_ordered_target_topics).
    """
    graph = nx.DiGraph()
    for tid in masteries:
        graph.add_node(tid)
    for topic_id, prereq_id in prerequisites:
        graph.add_edge(prereq_id, topic_id)

    weak_ids = {
        tid
        for tid, res in masteries.items()
        if res.classification in ("GAP", "SHAKY")
    }

    # For each weak topic, find its deepest weak ancestors (weak nodes with no weak prerequisites)
    root_gap_set: set[str] = set()
    for tid in weak_ids:
        ancestors = nx.ancestors(graph, tid) if tid in graph else set()
        weak_ancestors = {a for a in ancestors if a in weak_ids}
        candidates = weak_ancestors | {tid}
        for c in candidates:
            c_ancs = nx.ancestors(graph, c) if c in graph else set()
            if not any(ca in weak_ids for ca in c_ancs):
                root_gap_set.add(c)

    sub_nodes = set(weak_ids) | root_gap_set
    subgraph = graph.subgraph(sub_nodes)
    try:
        topo_order = list(nx.topological_sort(subgraph))
    except nx.NetworkXUnfeasible:
        topo_order = sorted(sub_nodes)

    return sorted(root_gap_set), topo_order
