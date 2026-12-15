import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.dag import (
    DagEdge,
    TopicMetadata,
    analyze_root_knowledge_gaps,
    build_knowledge_dag,
    get_ancestors,
    get_dependents,
    get_prerequisites,
    get_topological_order,
)
from app.scoring.bkt_engine import BktThresholds
from app.scoring.replay import BktTopicEvaluation


def _ev(
    topic_id: str,
    *,
    student_id: str = "stu-1",
    mastery: float = 0.25,
    confidence: float = 0.65,
    bkt_state: str = "GAP",
    classification: str = "GAP",
    total_attempts: int = 4,
) -> BktTopicEvaluation:
    return BktTopicEvaluation(
        student_id=student_id,
        topic_id=topic_id,
        mastery_score=mastery,
        previous_mastery_score=0.25,
        trend=round(mastery - 0.25, 3),
        confidence_level=confidence,
        confidence_sufficient=(confidence >= 0.30),
        bkt_state=bkt_state,  # type: ignore[arg-type]
        classification=classification,  # type: ignore[arg-type]
        consecutive_strong_count=0,
        total_attempts=total_attempts,
        correct_count=0 if mastery < 0.5 else total_attempts,
    )


# ==============================================================================
# Phase 3.1: Knowledge DAG Builder & Validator
# ==============================================================================
def test_dag_valid_multi_prereq_multi_dependent_isolated_and_topo_order():
    topics = [
        TopicMetadata(topic_id="base", name="Phép tính cơ bản", subject_id="sub-math"),
        TopicMetadata(topic_id="frac", name="Phân số", subject_id="sub-math"),
        TopicMetadata(topic_id="alg", name="Đại số cơ bản", subject_id="sub-math"),
        TopicMetadata(topic_id="eq", name="Phương trình", subject_id="sub-math"),
        TopicMetadata(topic_id="geo", name="Hình học độc lập", subject_id="sub-math"),
    ]
    edges = [
        ("base", "frac"),
        ("base", "alg"),
        ("frac", "eq"),
        ("alg", "eq"),
    ]
    dag = build_knowledge_dag(topics, edges, subject_id="sub-math")
    assert dag.is_valid is True
    assert dag.validation.graph_validation_status == "VALID"
    assert dag.validation.isolated_topics == ["geo"]
    assert get_dependents(dag, "base") == ["alg", "frac"]
    assert get_prerequisites(dag, "eq") == ["alg", "frac"]
    assert get_ancestors(dag, "eq") == {"base", "frac", "alg"}

    topo = get_topological_order(dag)
    assert set(topo) == {"base", "frac", "alg", "eq", "geo"}
    assert topo.index("base") < topo.index("frac") < topo.index("eq")
    assert topo.index("base") < topo.index("alg") < topo.index("eq")


def test_dag_isolated_single_node():
    dag = build_knowledge_dag(["t1"], [], subject_id="sub-1")
    assert dag.is_valid is True
    assert dag.validation.isolated_topics == ["t1"]
    assert get_topological_order(dag) == ["t1"]


def test_dag_rejects_cycle_self_loop_missing_node_duplicate_and_cross_subject():
    # Cycle: t1 -> t2 -> t3 -> t1
    cyc = build_knowledge_dag(["t1", "t2", "t3"], [("t1", "t2"), ("t2", "t3"), ("t3", "t1")], subject_id="s1")
    assert cyc.is_valid is False
    assert cyc.validation.graph_validation_status == "INVALID_CYCLE"
    assert get_topological_order(cyc) == []
    assert any(i.code == "INVALID_CYCLE" for i in cyc.validation.issues)

    # Self-loop: t1 -> t1
    sl = build_knowledge_dag(["t1"], [("t1", "t1")], subject_id="s1")
    assert sl.is_valid is False
    assert sl.validation.graph_validation_status == "INVALID_SELF_LOOP"

    # Missing node: t1 -> t_ghost
    mn = build_knowledge_dag(["t1"], [("t1", "t_ghost")], subject_id="s1")
    assert mn.is_valid is False
    assert mn.validation.graph_validation_status == "INVALID_MISSING_NODE"

    # Duplicate edge: (t1, t2) twice
    dup = build_knowledge_dag(["t1", "t2"], [("t1", "t2"), ("t1", "t2")], subject_id="s1")
    assert dup.is_valid is False
    assert dup.validation.graph_validation_status == "INVALID_DUPLICATE_EDGE"

    # Cross-subject mixing
    cs = build_knowledge_dag(
        [
            TopicMetadata(topic_id="t1", name="T1", subject_id="math"),
            TopicMetadata(topic_id="t2", name="T2", subject_id="cs"),
        ],
        [DagEdge(prerequisite_topic_id="t1", topic_id="t2", subject_id="cs")],
        subject_id="math",
    )
    assert cs.is_valid is False
    assert cs.validation.graph_validation_status == "INVALID_CROSS_SUBJECT"


# ==============================================================================
# Phase 3.2: Root Knowledge Gap Analysis
# ==============================================================================
def test_root_and_downstream_gaps_shaky_strong_and_insufficient_data():
    # Graph: A -> B -> C; X -> Y; isolated Z
    topics = [
        TopicMetadata(topic_id="A", name="Cộng trừ", subject_id="math"),
        TopicMetadata(topic_id="B", name="Phân số", subject_id="math"),
        TopicMetadata(topic_id="C", name="Phương trình", subject_id="math"),
        TopicMetadata(topic_id="X", name="Số âm", subject_id="math"),
        TopicMetadata(topic_id="Y", name="Bất phương trình", subject_id="math"),
        TopicMetadata(topic_id="Z", name="Tổ hợp", subject_id="math"),
        TopicMetadata(topic_id="W", name="Hình không gian", subject_id="math"),
    ]
    dag = build_knowledge_dag(topics, [("A", "B"), ("B", "C"), ("X", "Y")], subject_id="math")
    evals = {
        "A": _ev("A", mastery=0.20, confidence=0.70, bkt_state="GAP", classification="GAP"),
        "B": _ev("B", mastery=0.30, confidence=0.65, bkt_state="GAP", classification="GAP"),  # downstream GAP kept!
        "C": _ev("C", mastery=0.62, confidence=0.60, bkt_state="SHAKY", classification="SHAKY"),
        "X": _ev("X", mastery=0.10, confidence=0.15, bkt_state="GAP", classification="INSUFFICIENT_DATA", total_attempts=1),  # low conf NOT GAP!
        "Y": _ev("Y", mastery=0.35, confidence=0.72, bkt_state="GAP", classification="GAP"),  # X is INSUFFICIENT_DATA => Y is root gap
        "Z": _ev("Z", mastery=0.90, confidence=0.80, bkt_state="STRONG", classification="STRONG"),
        # W has 0 observations (absent from evals) -> INSUFFICIENT_DATA
    }
    res = analyze_root_knowledge_gaps("stu-1", "cls-1", "math", evals, dag)
    assert res.graph_validation_status == "VALID"
    root_ids = [g.topic_id for g in res.root_gaps]
    down_ids = [g.topic_id for g in res.downstream_gaps]
    shaky_ids = [t.topic_id for t in res.shaky_topics]
    insuff_ids = [t.topic_id for t in res.insufficient_data_topics]
    strong_ids = [t.topic_id for t in res.strong_topics]

    assert set(root_ids) == {"A", "Y"}
    assert down_ids == ["B"]
    assert shaky_ids == ["C"]
    assert set(insuff_ids) == {"X", "W"}
    assert strong_ids == ["Z"]

    # Check A affects B and C
    gap_a = next(g for g in res.root_gaps if g.topic_id == "A")
    assert set(gap_a.affected_topics) == {"B", "C"}
    assert ["A", "B"] in gap_a.prerequisite_path

    # Check Y does not falsely cite X as weak prerequisite and notes X has insufficient data
    gap_y = next(g for g in res.root_gaps if g.topic_id == "Y")
    assert "chưa đủ dữ liệu" in gap_y.reason

    # Check B kept in downstream_gaps with A as weak prerequisite
    gap_b = res.downstream_gaps[0]
    assert gap_b.weak_prerequisites == ["A"]
    assert ["A", "B"] in gap_b.prerequisite_path

    # Learning order preserves DAG A -> B -> C and does NOT include INSUFFICIENT_DATA or STRONG
    order = res.recommended_learning_order
    assert set(order) == {"A", "B", "C", "Y"}
    assert order.index("A") < order.index("B") < order.index("C")


def test_root_gap_converging_strong_and_shaky_prerequisites_and_equal_mastery():
    # A (STRONG) -> C (GAP); B (SHAKY) -> C (GAP); D (GAP) and E (GAP) equal mastery
    topics = [
        TopicMetadata(topic_id="A", name="A", subject_id="s1"),
        TopicMetadata(topic_id="B", name="B", subject_id="s1"),
        TopicMetadata(topic_id="C", name="C", subject_id="s1"),
        TopicMetadata(topic_id="D", name="D", subject_id="s1"),
        TopicMetadata(topic_id="E", name="E", subject_id="s1"),
    ]
    dag = build_knowledge_dag(topics, [("A", "C"), ("B", "C")], subject_id="s1")
    evals = {
        "A": _ev("A", mastery=0.92, confidence=0.80, bkt_state="STRONG", classification="STRONG"),
        "B": _ev("B", mastery=0.60, confidence=0.70, bkt_state="SHAKY", classification="SHAKY"),
        "C": _ev("C", mastery=0.30, confidence=0.70, bkt_state="GAP", classification="GAP"),
        "D": _ev("D", mastery=0.30, confidence=0.70, bkt_state="GAP", classification="GAP"),
        "E": _ev("E", mastery=0.30, confidence=0.70, bkt_state="GAP", classification="GAP"),
    }
    res = analyze_root_knowledge_gaps("stu-1", "cls-1", "s1", evals, dag, thresholds=BktThresholds())
    # C has no GAP ancestors -> C is a root gap; B is shaky -> topological order places B before C
    assert {g.topic_id for g in res.root_gaps} == {"C", "D", "E"}
    assert res.downstream_gaps == []
    assert res.recommended_learning_order.index("B") < res.recommended_learning_order.index("C")
    # Unconfigured prerequisites check on D
    gap_d = next(g for g in res.root_gaps if g.topic_id == "D")
    assert gap_d.has_configured_prerequisites is False
    assert "chưa có chủ đề tiên quyết" in gap_d.reason


def test_root_gap_empty_invalid_dag_and_student_subject_isolation():
    # Empty DAG
    empty_dag = build_knowledge_dag([], [], subject_id="s1")
    empty_res = analyze_root_knowledge_gaps("stu-1", "cls-1", "s1", {}, empty_dag)
    assert empty_res.graph_validation_status == "EMPTY"
    assert empty_res.root_gaps == []

    # Invalid DAG (cycle): refuses cycle inference
    cyc_dag = build_knowledge_dag(
        [TopicMetadata(topic_id="t1", name="T1", subject_id="s1"), TopicMetadata(topic_id="t2", name="T2", subject_id="s1")],
        [("t1", "t2"), ("t2", "t1")],
        subject_id="s1",
    )
    mixed_evals = [
        _ev("t1", student_id="stu-1", mastery=0.20, confidence=0.70),
        _ev("t2", student_id="stu-OTHER", mastery=0.10, confidence=0.90),  # different student MUST NOT leak!
        _ev("foreign-topic", student_id="stu-1", mastery=0.10, confidence=0.90),  # foreign subject MUST NOT leak!
    ]
    cyc_res = analyze_root_knowledge_gaps("stu-1", "cls-1", "s1", mixed_evals, cyc_dag)
    assert cyc_res.graph_validation_status == "INVALID_CYCLE"
    assert [g.topic_id for g in cyc_res.root_gaps] == ["t1"]
    assert "DAG không hợp lệ" in cyc_res.root_gaps[0].reason
    assert cyc_res.downstream_gaps == []
    assert all(t.topic_id in {"t1", "t2"} for t in cyc_res.insufficient_data_topics)
