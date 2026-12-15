from __future__ import annotations

from typing import Iterable, Mapping

import networkx as nx

from app.dag.knowledge_dag import KnowledgeDag, get_ancestors, get_prerequisites
from app.dag.schemas import (
    DownstreamGap,
    RootGap,
    RootGapAnalysis,
    TopicStatusSummary,
)
from app.scoring.bkt_engine import BktThresholds, default_bkt_thresholds
from app.scoring.replay import BktTopicEvaluation


def _build_topic_summary(
    ev: BktTopicEvaluation,
    topic_name: str,
    has_configured_prerequisites: bool,
) -> TopicStatusSummary:
    return TopicStatusSummary(
        topic_id=ev.topic_id,
        topic_name=topic_name,
        mastery_score=ev.mastery_score,
        confidence_level=ev.confidence_level,
        bkt_state=ev.bkt_state,
        classification=ev.classification,
        total_attempts=ev.total_attempts,
        has_configured_prerequisites=has_prereq_flag(has_configured_prerequisites),
        has_observations=(ev.total_attempts > 0),
    )


def has_prereq_flag(val: bool) -> bool:
    return bool(val)


def analyze_root_knowledge_gaps(
    student_id: str,
    class_id: str,
    subject_id: str,
    evaluations: Mapping[str, BktTopicEvaluation] | Iterable[BktTopicEvaluation],
    dag: KnowledgeDag,
    *,
    topic_names: Mapping[str, str] | None = None,
    thresholds: BktThresholds | None = None,
) -> RootGapAnalysis:
    """
    Analyze root vs downstream knowledge gaps from Phase 2 BktTopicEvaluation outputs
    combined with validated NetworkX Knowledge DAG.

    Invariants:
    - Never recalculates Mastery or Confidence.
    - Never reads total `submissions` scores.
    - Never mixes evaluations belonging to another student or another subject.
    - Never treats INSUFFICIENT_DATA (confidence < min_confidence) as GAP or weak prerequisite.
    - Preserves independent downstream GAP evidence instead of dropping downstream GAPs.
    """
    th = thresholds or default_bkt_thresholds()

    if isinstance(evaluations, Mapping):
        eval_list = list(evaluations.values())
    else:
        eval_list = list(evaluations)

    valid_dag_topics = set(dag.topics.keys())
    scoped_evals: dict[str, BktTopicEvaluation] = {}
    for ev in eval_list:
        if ev.student_id != student_id:
            continue
        if valid_dag_topics and ev.topic_id not in valid_dag_topics:
            continue
        scoped_evals[ev.topic_id] = ev

    def _name(tid: str) -> str:
        if topic_names and tid in topic_names:
            return topic_names[tid]
        if tid in dag.topics:
            return dag.topics[tid].name
        return tid

    def _has_prereq(tid: str) -> bool:
        return len(get_prerequisites(dag, tid)) > 0

    if dag.validation.graph_validation_status == "EMPTY" and not scoped_evals:
        return RootGapAnalysis(
            student_id=student_id,
            class_id=class_id,
            subject_id=subject_id,
            graph_validation_status="EMPTY",
            graph_issues=list(dag.validation.issues),
        )

    confirmed_gap_ids: set[str] = set()
    confirmed_shaky_ids: set[str] = set()
    shaky_topics: list[TopicStatusSummary] = []
    insufficient_data_topics: list[TopicStatusSummary] = []
    strong_topics: list[TopicStatusSummary] = []

    for tid in sorted(scoped_evals):
        ev = scoped_evals[tid]
        summary = _build_topic_summary(ev, _name(tid), _has_prereq(tid))
        confident = (ev.confidence_level >= th.min_confidence) and (ev.classification != "INSUFFICIENT_DATA")
        if not confident:
            insufficient_data_topics.append(summary)
        elif ev.bkt_state == "GAP":
            confirmed_gap_ids.add(tid)
        elif ev.bkt_state == "SHAKY":
            confirmed_shaky_ids.add(tid)
            shaky_topics.append(summary)
        else:
            strong_topics.append(summary)

    # Active topics present in DAG that did not even appear in scoped_evals -> insufficient (0 obs)
    for tid in sorted(valid_dag_topics):
        if tid not in scoped_evals:
            insufficient_data_topics.append(
                TopicStatusSummary(
                    topic_id=tid,
                    topic_name=_name(tid),
                    mastery_score=0.0,
                    confidence_level=0.0,
                    bkt_state="SHAKY",
                    classification="INSUFFICIENT_DATA",
                    total_attempts=0,
                    has_configured_prerequisites=_has_prereq(tid),
                    has_observations=False,
                )
            )
    insufficient_data_topics.sort(key=lambda t: (0 if t.has_observations else 1, t.topic_id))

    root_gaps: list[RootGap] = []
    downstream_gaps: list[DownstreamGap] = []
    root_gap_ids: set[str] = set()
    downstream_gap_ids: set[str] = set()

    if not dag.is_valid:
        # Invalid DAG (e.g. cycle): do NOT invent prerequisite causality or traverse unsafe paths
        for tid in sorted(confirmed_gap_ids, key=lambda x: (scoped_evals[x].mastery_score, x)):
            ev = scoped_evals[tid]
            root_gap_ids.add(tid)
            root_gaps.append(
                RootGap(
                    topic_id=tid,
                    topic_name=_name(tid),
                    mastery_score=ev.mastery_score,
                    confidence_level=ev.confidence_level,
                    bkt_state=ev.bkt_state,
                    has_configured_prerequisites=_has_prereq(tid),
                    affected_topics=[],
                    prerequisite_path=[[tid]],
                    reason=(
                        f"Chủ đề {_name(tid)} có bằng chứng GAP (mastery={ev.mastery_score:.2f}, "
                        f"confidence={ev.confidence_level:.2f}); DAG không hợp lệ "
                        f"({dag.validation.graph_validation_status}) nên chưa thể phân tích quan hệ tiên quyết."
                    ),
                )
            )
        actionable_order = sorted(
            confirmed_gap_ids | confirmed_shaky_ids,
            key=lambda x: (0 if x in confirmed_gap_ids else 1, scoped_evals[x].mastery_score, x),
        )
        return RootGapAnalysis(
            student_id=student_id,
            class_id=class_id,
            subject_id=subject_id,
            root_gaps=root_gaps,
            downstream_gaps=[],
            shaky_topics=sorted(shaky_topics, key=lambda t: (t.mastery_score, t.topic_id)),
            insufficient_data_topics=insufficient_data_topics,
            strong_topics=sorted(strong_topics, key=lambda t: t.topic_id),
            recommended_learning_order=actionable_order,
            dag_topological_order=list(actionable_order),
            graph_validation_status=dag.validation.graph_validation_status,
            graph_issues=list(dag.validation.issues),
        )

    topo_rank = {tid: i for i, tid in enumerate(dag.topological_order)}

    # Step 1: Partition confirmed GAPs into root_gaps vs downstream_gaps using DAG ancestors
    weak_ancestors_map: dict[str, list[str]] = {}
    for tid in sorted(confirmed_gap_ids, key=lambda x: (topo_rank.get(x, 9999), x)):
        ancs = get_ancestors(dag, tid)
        weak_ancs = sorted(
            (a for a in ancs if a in confirmed_gap_ids),
            key=lambda x: (topo_rank.get(x, 9999), x),
        )
        if not weak_ancs:
            root_gap_ids.add(tid)
        else:
            downstream_gap_ids.add(tid)
            weak_ancestors_map[tid] = weak_ancs

    # Step 2: Build RootGap details with affected downstream topics & valid paths
    for tid in sorted(root_gap_ids, key=lambda x: (topo_rank.get(x, 9999), scoped_evals[x].mastery_score, x)):
        ev = scoped_evals[tid]
        direct_prereqs = get_prerequisites(dag, tid)
        has_prereqs = len(direct_prereqs) > 0
        descendants = nx.descendants(dag.graph, tid) if tid in dag.graph else set()
        affected = sorted(
            (d for d in descendants if d in (confirmed_gap_ids | confirmed_shaky_ids)),
            key=lambda x: (topo_rank.get(x, 9999), x),
        )
        paths: list[list[str]] = []
        for target in affected:
            try:
                paths.append(list(nx.shortest_path(dag.graph, tid, target)))
            except nx.NetworkXNoPath:
                continue
        if not paths:
            paths = [[tid]]

        if not has_prereqs:
            prereq_note = "chưa có chủ đề tiên quyết được cấu hình trong DAG"
        elif any(p in {t.topic_id for t in insufficient_data_topics} for p in direct_prereqs):
            prereq_note = "có tiên quyết nhưng chủ đề tiên quyết chưa đủ dữ liệu quan sát"
        else:
            prereq_note = "các chủ đề tiên quyết đều không ở trạng thái GAP"

        affected_names = ", ".join(_name(a) for a in affected[:3])
        affected_clause = (
            f"; có thể ảnh hưởng tới các chủ đề kế tiếp: {affected_names}"
            if affected
            else ""
        )
        reason = (
            f"Chủ đề {_name(tid)} đạt GAP với bằng chứng đủ tin cậy "
            f"(mastery={ev.mastery_score:.2f}, confidence={ev.confidence_level:.2f}, {prereq_note})"
            f"{affected_clause}."
        )
        root_gaps.append(
            RootGap(
                topic_id=tid,
                topic_name=_name(tid),
                mastery_score=ev.mastery_score,
                confidence_level=ev.confidence_level,
                bkt_state=ev.bkt_state,
                has_configured_prerequisites=has_prereqs,
                affected_topics=affected,
                prerequisite_path=paths,
                reason=reason,
            )
        )

    # Step 3: Build DownstreamGap details (never discard independent downstream GAP evidence)
    for tid in sorted(downstream_gap_ids, key=lambda x: (topo_rank.get(x, 9999), scoped_evals[x].mastery_score, x)):
        ev = scoped_evals[tid]
        weak_ancs = weak_ancestors_map.get(tid, [])
        root_ancs = [a for a in weak_ancs if a in root_gap_ids] or weak_ancs
        paths: list[list[str]] = []
        for r in root_ancs:
            try:
                paths.append(list(nx.shortest_path(dag.graph, r, tid)))
            except nx.NetworkXNoPath:
                continue
        if not paths:
            paths = [[tid]]

        anc_names = ", ".join(_name(a) for a in weak_ancs[:3])
        reason = (
            f"Chủ đề {_name(tid)} có bằng chứng GAP độc lập "
            f"(mastery={ev.mastery_score:.2f}, confidence={ev.confidence_level:.2f}) "
            f"và phụ thuộc vào chủ đề tiên quyết đang ở mức GAP: {anc_names}."
        )
        downstream_gaps.append(
            DownstreamGap(
                topic_id=tid,
                topic_name=_name(tid),
                mastery_score=ev.mastery_score,
                confidence_level=ev.confidence_level,
                bkt_state=ev.bkt_state,
                weak_prerequisites=weak_ancs,
                prerequisite_path=paths,
                reason=reason,
            )
        )

    # Step 4: Recommended learning order strictly respects DAG topological constraints
    actionable_ids = confirmed_gap_ids | confirmed_shaky_ids

    def _priority_key(tid: str) -> tuple[int, float, str]:
        if tid in root_gap_ids:
            tier = 0
        elif tid in downstream_gap_ids:
            tier = 1
        elif tid in confirmed_shaky_ids:
            tier = 2
        else:
            tier = 3
        score = scoped_evals[tid].mastery_score if tid in scoped_evals else 1.0
        return (tier, score, tid)

    if dag.graph.number_of_nodes() > 0:
        full_sorted = list(nx.lexicographical_topological_sort(dag.graph, key=_priority_key))
        recommended_order = [tid for tid in full_sorted if tid in actionable_ids]
    else:
        full_sorted = sorted(actionable_ids, key=_priority_key)
        recommended_order = list(full_sorted)

    return RootGapAnalysis(
        student_id=student_id,
        class_id=class_id,
        subject_id=subject_id,
        root_gaps=root_gaps,
        downstream_gaps=downstream_gaps,
        shaky_topics=sorted(shaky_topics, key=lambda t: (t.mastery_score, t.topic_id)),
        insufficient_data_topics=insufficient_data_topics,
        strong_topics=sorted(strong_topics, key=lambda t: t.topic_id),
        recommended_learning_order=recommended_order,
        dag_topological_order=full_sorted,
        graph_validation_status=dag.validation.graph_validation_status,
        graph_issues=list(dag.validation.issues),
    )
