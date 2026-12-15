from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Iterable

import networkx as nx
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.dag.schemas import (
    DagEdge,
    DagValidationIssue,
    DagValidationStatus,
    KnowledgeDagResult,
    TopicMetadata,
)

logger = logging.getLogger(__name__)


@dataclass
class KnowledgeDag:
    """In-memory Directed Acyclic Graph representing topic prerequisites (prereq -> dependent)."""

    subject_id: str | None
    graph: nx.DiGraph
    topics: dict[str, TopicMetadata]
    raw_edges: list[DagEdge]
    validation: KnowledgeDagResult = field(init=False)

    def __post_init__(self) -> None:
        self.validation = validate_knowledge_dag(self)

    @property
    def is_valid(self) -> bool:
        return self.validation.is_valid

    @property
    def topological_order(self) -> list[str]:
        return self.validation.topological_order


def build_knowledge_dag(
    topics: Iterable[TopicMetadata | dict | str],
    edges: Iterable[DagEdge | tuple[str, str] | dict],
    *,
    subject_id: str | None = None,
    strict_cross_subject: bool = True,
    reject_duplicate_edges: bool = True,
) -> KnowledgeDag:
    """
    Build a directed Knowledge DAG with edge direction: prerequisite_topic_id -> topic_id.
    Never invents nodes or edges not present in inputs, and never strips cycles silently.
    """
    topic_map: dict[str, TopicMetadata] = {}
    extra_issues: list[DagValidationIssue] = []

    for raw_t in topics:
        if isinstance(raw_t, str):
            tid = raw_t.strip()
            t_meta = TopicMetadata(topic_id=tid, name=tid, subject_id=subject_id, is_active=True)
        elif isinstance(raw_t, dict):
            t_meta = TopicMetadata.model_validate(raw_t)
        else:
            t_meta = raw_t

        tid = t_meta.topic_id.strip()
        if not tid:
            extra_issues.append(
                DagValidationIssue(code="INVALID_NODE_ID", message="Empty topic_id encountered.", topic_ids=[])
            )
            continue
        if not t_meta.is_active:
            continue
        if strict_cross_subject and subject_id and t_meta.subject_id and t_meta.subject_id != subject_id:
            extra_issues.append(
                DagValidationIssue(
                    code="INVALID_CROSS_SUBJECT",
                    message=f"Topic {tid} belongs to subject {t_meta.subject_id}, expected {subject_id}.",
                    topic_ids=[tid],
                )
            )
            continue
        topic_map[tid] = t_meta

    parsed_edges: list[DagEdge] = []
    for raw_e in edges:
        if isinstance(raw_e, tuple):
            # Support (prerequisite_topic_id, topic_id) tuple
            prereq_id, tid = str(raw_e[0]).strip(), str(raw_e[1]).strip()
            e_obj = DagEdge(prerequisite_topic_id=prereq_id, topic_id=tid, subject_id=subject_id)
        elif isinstance(raw_e, dict):
            e_obj = DagEdge.model_validate(raw_e)
        else:
            e_obj = raw_e
        parsed_edges.append(e_obj)

    graph = nx.DiGraph()
    for tid in sorted(topic_map):
        graph.add_node(tid, name=topic_map[tid].name, subject_id=topic_map[tid].subject_id)

    dag = KnowledgeDag(
        subject_id=subject_id,
        graph=graph,
        topics=topic_map,
        raw_edges=parsed_edges,
    )
    if extra_issues:
        dag.validation = validate_knowledge_dag(
            dag,
            extra_issues=extra_issues,
            reject_duplicate_edges=reject_duplicate_edges,
        )
    elif not reject_duplicate_edges:
        dag.validation = validate_knowledge_dag(dag, reject_duplicate_edges=False)
    return dag


def validate_knowledge_dag(
    dag: KnowledgeDag,
    *,
    extra_issues: list[DagValidationIssue] | None = None,
    reject_duplicate_edges: bool = True,
) -> KnowledgeDagResult:
    """
    Validate graph structure strictly:
    - Non-empty valid topic IDs
    - No cross-subject edges
    - No edges pointing to missing/inactive nodes
    - No self-loops
    - No duplicate edges (when reject_duplicate_edges=True)
    - No cycles (nx.is_directed_acyclic_graph)
    """
    issues: list[DagValidationIssue] = list(extra_issues or [])
    valid_nodes = set(dag.topics.keys())
    seen_edges: set[tuple[str, str]] = set()
    valid_edges: list[DagEdge] = []

    # Reset edges on graph and populate only structurally clean edges for DAG cycle test
    dag.graph.clear_edges()

    has_cross_subject = any(i.code == "INVALID_CROSS_SUBJECT" for i in issues)
    has_missing_node = any(i.code == "INVALID_NODE_ID" for i in issues)
    has_self_loop = False
    has_duplicate = False

    for edge in dag.raw_edges:
        prereq_id = edge.prerequisite_topic_id.strip()
        tid = edge.topic_id.strip()

        if not prereq_id or not tid:
            has_missing_node = True
            issues.append(
                DagValidationIssue(
                    code="INVALID_MISSING_NODE",
                    message="Prerequisite edge contains empty topic_id.",
                    topic_ids=[x for x in (prereq_id, tid) if x],
                )
            )
            continue

        if dag.subject_id and edge.subject_id and edge.subject_id != dag.subject_id:
            has_cross_subject = True
            issues.append(
                DagValidationIssue(
                    code="INVALID_CROSS_SUBJECT",
                    message=f"Edge ({prereq_id} -> {tid}) belongs to subject {edge.subject_id}, expected {dag.subject_id}.",
                    topic_ids=[prereq_id, tid],
                )
            )
            continue

        if prereq_id == tid:
            has_self_loop = True
            issues.append(
                DagValidationIssue(
                    code="INVALID_SELF_LOOP",
                    message=f"Self-loop prerequisite detected on topic {tid}.",
                    topic_ids=[tid],
                )
            )
            continue

        if prereq_id not in valid_nodes or tid not in valid_nodes:
            missing = [x for x in (prereq_id, tid) if x not in valid_nodes]
            has_missing_node = True
            issues.append(
                DagValidationIssue(
                    code="INVALID_MISSING_NODE",
                    message=f"Edge ({prereq_id} -> {tid}) references non-existent or out-of-scope topic(s): {missing}.",
                    topic_ids=[prereq_id, tid],
                )
            )
            continue

        pair = (prereq_id, tid)
        if pair in seen_edges:
            if reject_duplicate_edges:
                has_duplicate = True
                issues.append(
                    DagValidationIssue(
                        code="INVALID_DUPLICATE_EDGE",
                        message=f"Duplicate prerequisite edge ({prereq_id} -> {tid}).",
                        topic_ids=[prereq_id, tid],
                    )
                )
            continue

        seen_edges.add(pair)
        valid_edges.append(edge)
        dag.graph.add_edge(prereq_id, tid)

    has_cycle = False
    topo_order: list[str] = []

    if not valid_nodes and not issues:
        return KnowledgeDagResult(
            subject_id=dag.subject_id,
            graph_validation_status="EMPTY",
            is_valid=True,
            issues=[],
            node_ids=[],
            edges=[],
            isolated_topics=[],
            topological_order=[],
        )

    if not nx.is_directed_acyclic_graph(dag.graph):
        has_cycle = True
        try:
            cycle_edges = nx.find_cycle(dag.graph, orientation="original")
            cycle_nodes = sorted({u for u, _v, _ in cycle_edges} | {v for _u, v, _ in cycle_edges})
            edge_desc = ", ".join(f"{u}->{v}" for u, v, _ in cycle_edges)
        except Exception:
            cycle_nodes = []
            edge_desc = "unknown"
        issues.append(
            DagValidationIssue(
                code="INVALID_CYCLE",
                message=f"Cycle detected in knowledge DAG: [{edge_desc}].",
                topic_ids=cycle_nodes,
            )
        )
        logger.error("Knowledge DAG cycle detected for subject_id=%s edges=[%s]", dag.subject_id, edge_desc)
    elif not issues and valid_nodes:
        topo_order = list(nx.lexicographical_topological_sort(dag.graph))

    isolated = sorted(
        tid for tid in valid_nodes if dag.graph.in_degree(tid) == 0 and dag.graph.out_degree(tid) == 0
    )

    status: DagValidationStatus
    if has_cycle:
        status = "INVALID_CYCLE"
    elif has_self_loop:
        status = "INVALID_SELF_LOOP"
    elif has_cross_subject:
        status = "INVALID_CROSS_SUBJECT"
    elif has_missing_node:
        status = "INVALID_MISSING_NODE"
    elif has_duplicate:
        status = "INVALID_DUPLICATE_EDGE"
    elif not valid_nodes:
        status = "EMPTY"
    else:
        status = "VALID"

    is_valid = status in ("VALID", "EMPTY") and not issues
    if not is_valid:
        topo_order = []
        for iss in issues:
            logger.warning(
                "Knowledge DAG validation issue [%s] subject_id=%s topics=%s: %s",
                iss.code,
                dag.subject_id,
                iss.topic_ids,
                iss.message,
            )

    return KnowledgeDagResult(
        subject_id=dag.subject_id,
        graph_validation_status=status,
        is_valid=is_valid,
        issues=issues,
        node_ids=sorted(valid_nodes),
        edges=valid_edges,
        isolated_topics=isolated,
        topological_order=topo_order,
    )


def get_prerequisites(dag: KnowledgeDag, topic_id: str) -> list[str]:
    if topic_id not in dag.graph:
        return []
    return sorted(dag.graph.predecessors(topic_id))


def get_dependents(dag: KnowledgeDag, topic_id: str) -> list[str]:
    if topic_id not in dag.graph:
        return []
    return sorted(dag.graph.successors(topic_id))


def get_ancestors(dag: KnowledgeDag, topic_id: str) -> set[str]:
    if not dag.is_valid or topic_id not in dag.graph:
        return set()
    return set(nx.ancestors(dag.graph, topic_id))


def get_topological_order(dag: KnowledgeDag) -> list[str]:
    if not dag.is_valid:
        return []
    return list(dag.validation.topological_order)


def load_knowledge_dag_from_db(db: Session, subject_id: str) -> KnowledgeDag:
    """
    Load active topics and prerequisite edges for a single subject_id from PostgreSQL.
    Detects cross-subject or missing/inactive prerequisite targets cleanly rather than hiding them.
    """
    topic_rows = db.execute(
        text(
            """
            SELECT id, name, subject_id, is_active
            FROM topics
            WHERE subject_id = :subject_id AND is_active = true
            ORDER BY sort_order ASC, name ASC
            """
        ),
        {"subject_id": subject_id},
    ).mappings().all()

    topics = [
        TopicMetadata(
            topic_id=str(r["id"]),
            name=str(r["name"]),
            subject_id=str(r["subject_id"]),
            is_active=bool(r["is_active"]),
        )
        for r in topic_rows
    ]

    edge_rows = db.execute(
        text(
            """
            SELECT tp.topic_id, tp.prerequisite_topic_id,
                   t.subject_id AS topic_subject_id,
                   p.subject_id AS prereq_subject_id
            FROM topic_prerequisites tp
            LEFT JOIN topics t ON t.id = tp.topic_id
            LEFT JOIN topics p ON p.id = tp.prerequisite_topic_id
            WHERE t.subject_id = :subject_id OR p.subject_id = :subject_id
            ORDER BY tp.prerequisite_topic_id ASC, tp.topic_id ASC
            """
        ),
        {"subject_id": subject_id},
    ).mappings().all()

    edges: list[DagEdge] = []
    for r in edge_rows:
        t_sub = str(r["topic_subject_id"]) if r["topic_subject_id"] is not None else None
        p_sub = str(r["prereq_subject_id"]) if r["prereq_subject_id"] is not None else None
        edge_sub = t_sub if t_sub == p_sub else (t_sub or p_sub)
        if t_sub != subject_id or p_sub != subject_id:
            # Explicit cross-subject or missing node marker caught by validator
            edge_sub = t_sub if t_sub != subject_id else p_sub
        edges.append(
            DagEdge(
                prerequisite_topic_id=str(r["prerequisite_topic_id"]),
                topic_id=str(r["topic_id"]),
                subject_id=edge_sub,
            )
        )

    return build_knowledge_dag(topics, edges, subject_id=subject_id)
