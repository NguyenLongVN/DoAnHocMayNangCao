from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

import httpx

from c3_2_common import (
    API_BASE,
    MATH_SUBJECT_ID,
    PHASE6_OUT_C3,
    auth_headers,
    check_runtime_environment,
    dev_login,
    psql_json,
    run_cmd,
)


def main() -> None:
    out_dir = PHASE6_OUT_C3 / "c34_1_dag"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "c3_4_1_dag_results.json"

    # 1. Load live DB MATH DAG & verify Backend API rejects cycle / self-loop without mutating DB DAG
    with httpx.Client() as client:
        _, teacher_tok = dev_login(client, "phase6_teacher_test@gmail.com", "Phase6 Teacher", "USER")
        topics = client.get(
            f"{API_BASE}/api/v1/subjects/{MATH_SUBJECT_ID}/topics",
            headers=auth_headers(teacher_tok),
            timeout=10.0,
        ).json()
        by_slug = {t["slug"]: str(t["id"]) for t in topics}
        t1_id = by_slug["p6-topic-1-co-ban"]
        t2_id = by_slug["p6-topic-2-trung-cap"]
        t3_id = by_slug["p6-topic-3-nang-cao"]

        edges_before = psql_json(
            "aiclassroom_phase6_test",
            "SELECT topic_id, prerequisite_topic_id FROM topic_prerequisites ORDER BY prerequisite_topic_id, topic_id",
        )

        # Attempt Backend cycle: T3 -> T1 (when T1 -> T2 -> T3 exists)
        r_cycle = client.post(
            f"{API_BASE}/api/v1/topics/{t1_id}/prerequisites",
            headers=auth_headers(teacher_tok),
            json={"prerequisiteTopicId": t3_id},
            timeout=10.0,
        )
        # Attempt Backend self-loop: T1 -> T1
        r_self = client.post(
            f"{API_BASE}/api/v1/topics/{t1_id}/prerequisites",
            headers=auth_headers(teacher_tok),
            json={"prerequisiteTopicId": t1_id},
            timeout=10.0,
        )
        edges_after = psql_json(
            "aiclassroom_phase6_test",
            "SELECT topic_id, prerequisite_topic_id FROM topic_prerequisites ORDER BY prerequisite_topic_id, topic_id",
        )

    # 2. Execute comprehensive DAG, Root Gap, Ordering, Post-Validation, and Fallback checks inside live Docker ai-worker
    worker_py = f"""
import json
import random
from datetime import datetime, timezone
from app.dag.knowledge_dag import build_knowledge_dag, load_knowledge_dag_from_db
from app.dag.gap_analyzer import analyze_root_knowledge_gaps
from app.dag.schemas import TopicMetadata, DagEdge
from app.scoring.replay import BktTopicEvaluation
from app.anonymizer import build_anonymized_input
from app.llm_provider import LlmProvider, generate_phase3_recommendations_with_retry
from app.worker import _SessionLocal

def make_ev(tid, mastery, conf, bkt_state, ui_state, attempts=4, stu='s1'):
    return BktTopicEvaluation(
        student_id=stu,
        topic_id=tid,
        mastery_score=mastery,
        previous_mastery_score=None,
        trend=0.0,
        confidence_level=conf,
        confidence_sufficient=(conf >= 0.30 and ui_state != 'INSUFFICIENT_DATA'),
        bkt_state=bkt_state,
        classification=ui_state,
        consecutive_strong_count=0,
        total_attempts=attempts,
        correct_count=attempts if bkt_state == 'STRONG' else 0,
        last_observed_at=datetime(2026, 12, 9, 4, 0, 0, tzinfo=timezone.utc),
    )

results = {{}}

# Live DB load_knowledge_dag_from_db
with _SessionLocal() as db:
    live_dag = load_knowledge_dag_from_db(db, '{MATH_SUBJECT_ID}')
    results['live_db_dag'] = {{
        'status': live_dag.validation.graph_validation_status,
        'is_valid': live_dag.is_valid,
        'node_ids': live_dag.validation.node_ids,
        'edges': [(e.prerequisite_topic_id, e.topic_id) for e in live_dag.validation.edges],
        'topological_order': live_dag.topological_order,
    }}

# --- Graph Semantics (GS-01..09) ---
gs = {{}}

# GS-01: Linear T1->T2->T3, all GAP
d_lin = build_knowledge_dag(['T1', 'T2', 'T3'], [('T1', 'T2'), ('T2', 'T3')], subject_id='SUB1')
r1 = analyze_root_knowledge_gaps('s1', 'c1', 'SUB1', {{
    'T1': make_ev('T1', 0.15, 0.50, 'GAP', 'GAP'),
    'T2': make_ev('T2', 0.20, 0.50, 'GAP', 'GAP'),
    'T3': make_ev('T3', 0.25, 0.50, 'GAP', 'GAP'),
}}, d_lin)
gs['GS-01_linear_chain'] = {{
    'root_gaps': [g.topic_id for g in r1.root_gaps],
    'downstream_gaps': [g.topic_id for g in r1.downstream_gaps],
    'recommended_order': r1.recommended_learning_order,
    'pass': ([g.topic_id for g in r1.root_gaps] == ['T1'] and [g.topic_id for g in r1.downstream_gaps] == ['T2', 'T3'] and r1.recommended_learning_order == ['T1', 'T2', 'T3']),
}}

# GS-02: Multiple independent root gaps (T1->T3, T2->T3; T1=GAP, T2=GAP, T3=SHAKY)
d_multi = build_knowledge_dag(['T1', 'T2', 'T3'], [('T1', 'T3'), ('T2', 'T3')], subject_id='SUB1')
r2 = analyze_root_knowledge_gaps('s1', 'c1', 'SUB1', {{
    'T1': make_ev('T1', 0.20, 0.50, 'GAP', 'GAP'),
    'T2': make_ev('T2', 0.30, 0.50, 'GAP', 'GAP'),
    'T3': make_ev('T3', 0.65, 0.50, 'SHAKY', 'SHAKY'),
}}, d_multi)
gs['GS-02_multiple_root_gaps'] = {{
    'root_gaps': [g.topic_id for g in r2.root_gaps],
    'downstream_gaps': [g.topic_id for g in r2.downstream_gaps],
    'shaky_topics': [s.topic_id for s in r2.shaky_topics],
    'recommended_order': r2.recommended_learning_order,
    'pass': (set(g.topic_id for g in r2.root_gaps) == {{'T1', 'T2'}} and r2.recommended_learning_order[-1] == 'T3'),
}}

# GS-03: Root gap + downstream gap + STRONG leaf (T1=GAP, T2=GAP, T3=STRONG)
r3 = analyze_root_knowledge_gaps('s1', 'c1', 'SUB1', {{
    'T1': make_ev('T1', 0.20, 0.50, 'GAP', 'GAP'),
    'T2': make_ev('T2', 0.30, 0.50, 'GAP', 'GAP'),
    'T3': make_ev('T3', 0.90, 0.60, 'STRONG', 'STRONG'),
}}, d_lin)
gs['GS-03_root_downstream_plus_strong'] = {{
    'root_gaps': [g.topic_id for g in r3.root_gaps],
    'downstream_gaps': [g.topic_id for g in r3.downstream_gaps],
    'strong_topics': [s.topic_id for s in r3.strong_topics],
    'recommended_order': r3.recommended_learning_order,
    'pass': ([g.topic_id for g in r3.root_gaps] == ['T1'] and [g.topic_id for g in r3.downstream_gaps] == ['T2'] and r3.recommended_learning_order == ['T1', 'T2']),
}}

# GS-04: Shaky prerequisite (T1=SHAKY, T2=GAP, T1->T2)
d_2 = build_knowledge_dag(['T1', 'T2'], [('T1', 'T2')], subject_id='SUB1')
r4 = analyze_root_knowledge_gaps('s1', 'c1', 'SUB1', {{
    'T1': make_ev('T1', 0.60, 0.50, 'SHAKY', 'SHAKY'),
    'T2': make_ev('T2', 0.25, 0.50, 'GAP', 'GAP'),
}}, d_2)
gs['GS-04_shaky_prerequisite'] = {{
    'root_gaps': [g.topic_id for g in r4.root_gaps],
    'shaky_topics': [s.topic_id for s in r4.shaky_topics],
    'recommended_order': r4.recommended_learning_order,
    'pass': ([g.topic_id for g in r4.root_gaps] == ['T2'] and r4.recommended_learning_order == ['T1', 'T2']),
}}

# GS-05: Insufficient data prerequisite (T1=INSUFFICIENT_DATA conf=0.104, T2=GAP conf=0.50, T1->T2)
r5 = analyze_root_knowledge_gaps('s1', 'c1', 'SUB1', {{
    'T1': make_ev('T1', 0.186, 0.104, 'GAP', 'INSUFFICIENT_DATA', attempts=1),
    'T2': make_ev('T2', 0.20, 0.50, 'GAP', 'GAP', attempts=4),
}}, d_2)
gs['GS-05_insufficient_data_prereq'] = {{
    'root_gaps': [g.topic_id for g in r5.root_gaps],
    'insufficient_data_topics': [i.topic_id for i in r5.insufficient_data_topics],
    'recommended_order': r5.recommended_learning_order,
    'reason': r5.root_gaps[0].reason if r5.root_gaps else '',
    'pass': ([g.topic_id for g in r5.root_gaps] == ['T2'] and [i.topic_id for i in r5.insufficient_data_topics] == ['T1'] and r5.recommended_learning_order == ['T2']),
}}

# GS-06: Mastered STRONG prerequisite (T1=STRONG, T2=GAP, T1->T2)
r6 = analyze_root_knowledge_gaps('s1', 'c1', 'SUB1', {{
    'T1': make_ev('T1', 0.92, 0.60, 'STRONG', 'STRONG'),
    'T2': make_ev('T2', 0.20, 0.50, 'GAP', 'GAP'),
}}, d_2)
gs['GS-06_mastered_prereq'] = {{
    'root_gaps': [g.topic_id for g in r6.root_gaps],
    'strong_topics': [s.topic_id for s in r6.strong_topics],
    'recommended_order': r6.recommended_learning_order,
    'pass': ([g.topic_id for g in r6.root_gaps] == ['T2'] and r6.recommended_learning_order == ['T2']),
}}

# GS-07: Topic with 0 prerequisites
d_iso = build_knowledge_dag(['T0'], [], subject_id='SUB1')
r7 = analyze_root_knowledge_gaps('s1', 'c1', 'SUB1', {{'T0': make_ev('T0', 0.20, 0.50, 'GAP', 'GAP')}}, d_iso)
gs['GS-07_no_prerequisites'] = {{
    'root_gaps': [g.topic_id for g in r7.root_gaps],
    'has_configured_prerequisites': r7.root_gaps[0].has_configured_prerequisites if r7.root_gaps else None,
    'prerequisite_path': r7.root_gaps[0].prerequisite_path if r7.root_gaps else None,
    'pass': ([g.topic_id for g in r7.root_gaps] == ['T0'] and r7.root_gaps[0].has_configured_prerequisites is False and r7.root_gaps[0].prerequisite_path == [['T0']]),
}}

# GS-08: Multi-prerequisite diamond/join (T1->T3, T2->T3; T1=STRONG, T2=GAP, T3=GAP)
r8 = analyze_root_knowledge_gaps('s1', 'c1', 'SUB1', {{
    'T1': make_ev('T1', 0.90, 0.60, 'STRONG', 'STRONG'),
    'T2': make_ev('T2', 0.20, 0.50, 'GAP', 'GAP'),
    'T3': make_ev('T3', 0.20, 0.50, 'GAP', 'GAP'),
}}, d_multi)
gs['GS-08_multi_prereq_partial_weak'] = {{
    'root_gaps': [g.topic_id for g in r8.root_gaps],
    'downstream_gaps': [g.topic_id for g in r8.downstream_gaps],
    'weak_prereqs_T3': r8.downstream_gaps[0].weak_prerequisites if r8.downstream_gaps else [],
    'path_T3': r8.downstream_gaps[0].prerequisite_path if r8.downstream_gaps else [],
    'recommended_order': r8.recommended_learning_order,
    'pass': ([g.topic_id for g in r8.root_gaps] == ['T2'] and [g.topic_id for g in r8.downstream_gaps] == ['T3'] and r8.downstream_gaps[0].weak_prerequisites == ['T2'] and r8.recommended_learning_order == ['T2', 'T3']),
}}

# GS-09: Low confidence (< 0.30) never treated as GAP even when mastery is low
r9 = analyze_root_knowledge_gaps('s1', 'c1', 'SUB1', {{
    'T0': make_ev('T0', 0.12, 0.25, 'GAP', 'INSUFFICIENT_DATA', attempts=2),
}}, d_iso)
gs['GS-09_low_confidence'] = {{
    'root_gaps': [g.topic_id for g in r9.root_gaps],
    'insufficient_data_topics': [i.topic_id for i in r9.insufficient_data_topics],
    'pass': (len(r9.root_gaps) == 0 and [i.topic_id for i in r9.insufficient_data_topics] == ['T0']),
}}

results['graph_semantics'] = gs

# --- Graph Validation (GV-01..10) ---
gv = {{}}

def check_gv(dag_obj, expected_status, expected_valid):
    rga = analyze_root_knowledge_gaps('s1', 'c1', dag_obj.subject_id or 'SUB1', {{
        nid: make_ev(nid, 0.20, 0.50, 'GAP', 'GAP') for nid in dag_obj.topics
    }}, dag_obj)
    return {{
        'status': dag_obj.validation.graph_validation_status,
        'is_valid': dag_obj.is_valid,
        'issue_codes': [i.code for i in dag_obj.validation.issues],
        'topological_order': dag_obj.topological_order,
        'isolated_topics': dag_obj.validation.isolated_topics,
        'gap_analyzer_status': rga.graph_validation_status,
        'pipeline_crashed': False,
        'pass': (dag_obj.validation.graph_validation_status == expected_status and dag_obj.is_valid == expected_valid),
    }}

gv['GV-01_cycle'] = check_gv(build_knowledge_dag(['T1', 'T2', 'T3'], [('T1', 'T2'), ('T2', 'T3'), ('T3', 'T1')], subject_id='SUB1'), 'INVALID_CYCLE', False)
gv['GV-02_self_loop'] = check_gv(build_knowledge_dag(['T1', 'T2'], [('T1', 'T1')], subject_id='SUB1'), 'INVALID_SELF_LOOP', False)
gv['GV-03_duplicate_edge'] = check_gv(build_knowledge_dag(['T1', 'T2'], [('T1', 'T2'), ('T1', 'T2')], subject_id='SUB1', reject_duplicate_edges=True), 'INVALID_DUPLICATE_EDGE', False)
gv['GV-04_missing_node'] = check_gv(build_knowledge_dag(['T1', 'T2'], [('T1', 'UNKNOWN_NODE')], subject_id='SUB1'), 'INVALID_MISSING_NODE', False)
gv['GV-05_inactive_node'] = check_gv(build_knowledge_dag([TopicMetadata(topic_id='T1', name='T1', subject_id='SUB1', is_active=True), TopicMetadata(topic_id='T2', name='T2', subject_id='SUB1', is_active=False)], [('T1', 'T2')], subject_id='SUB1'), 'INVALID_MISSING_NODE', False)
gv['GV-06_cross_subject'] = check_gv(build_knowledge_dag([TopicMetadata(topic_id='T1', name='T1', subject_id='SUB1'), TopicMetadata(topic_id='T2', name='T2', subject_id='OTHER_SUB')], [('T1', 'T2')], subject_id='SUB1'), 'INVALID_CROSS_SUBJECT', False)
gv['GV-07_invalid_empty_id'] = check_gv(build_knowledge_dag(['T1', ''], [('', 'T1')], subject_id='SUB1'), 'INVALID_MISSING_NODE', False)
gv['GV-08_empty_graph'] = check_gv(build_knowledge_dag([], [], subject_id='SUB1'), 'EMPTY', True)
gv['GV-09_no_edges'] = check_gv(build_knowledge_dag(['T1', 'T2', 'T3'], [], subject_id='SUB1'), 'VALID', True)
gv['GV-10_disconnected_components'] = check_gv(build_knowledge_dag(['A1', 'A2', 'B1', 'B2'], [('A1', 'A2'), ('B1', 'B2')], subject_id='SUB1'), 'VALID', True)

results['graph_validation'] = gv

# --- TO-01: Deterministic Topological Ordering across shuffled inputs ---
orders = []
edges_base = [('T1', 'T2'), ('T2', 'T3'), ('T1', 'T4')]
nodes_base = ['T1', 'T2', 'T3', 'T4']
for seed in range(5):
    rng = random.Random(seed)
    n_shuf = list(nodes_base); rng.shuffle(n_shuf)
    e_shuf = list(edges_base); rng.shuffle(e_shuf)
    d_shuf = build_knowledge_dag(n_shuf, e_shuf, subject_id='SUB1')
    r_shuf = analyze_root_knowledge_gaps('s1', 'c1', 'SUB1', {{
        'T1': make_ev('T1', 0.20, 0.50, 'GAP', 'GAP'),
        'T2': make_ev('T2', 0.25, 0.50, 'GAP', 'GAP'),
        'T3': make_ev('T3', 0.30, 0.50, 'GAP', 'GAP'),
        'T4': make_ev('T4', 0.60, 0.50, 'SHAKY', 'SHAKY'),
    }}, d_shuf)
    orders.append(r_shuf.recommended_learning_order)

all_identical = len({{tuple(o) for o in orders}}) == 1
first_o = orders[0]
prereq_ok = all(first_o.index(u) < first_o.index(v) for u, v in edges_base)
results['TO-01_deterministic_ordering'] = {{
    'orders_5_runs': orders,
    'all_identical': all_identical,
    'prereq_precedence_preserved': prereq_ok,
    'no_duplicates': len(first_o) == len(set(first_o)),
    'all_in_whitelist': set(first_o).issubset(set(nodes_base)),
    'pass': (all_identical and prereq_ok and len(first_o) == 4),
}}

# --- PV-01: Gemini Post-Validation (Mock Provider reversing order & dropping root gap; + hallucinated ID) ---
class ReverseAndDropRootProvider(LlmProvider):
    def generate_learning_path(self, anonymized_input, validation_feedback=None):
        return json.dumps({{
            'summary': 'Lộ trình ôn tập thử nghiệm đảo ngược thứ tự.',
            'strengths': [],
            'recommendations': [
                {{
                    'topic_id': 'T3', 'recommendation_type': 'REMEDIAL_GAP',
                    'learning_objective': 'Ôn tập chủ đề nâng cao trước.',
                    'explanation': 'Đề xuất sai thứ tự DAG từ LLM giả lập.',
                    'recommended_activities': ['Làm bài tập vận dụng chủ đề T3.'],
                    'estimated_difficulty': 'BASIC',
                    'completion_criteria': 'Đạt từ 80% câu đúng.',
                    'suggested_assessment': 'Làm bài kiểm tra ngắn.',
                    'estimated_minutes': 20, 'material_ids': [], 'practice_set_ids': []
                }},
                {{
                    'topic_id': 'T2', 'recommendation_type': 'REMEDIAL_GAP',
                    'learning_objective': 'Ôn tập chủ đề trung cấp.',
                    'explanation': 'Chủ đề trung cấp cần củng cố.',
                    'recommended_activities': ['Làm bài tập thực hành chủ đề T2.'],
                    'estimated_difficulty': 'BASIC',
                    'completion_criteria': 'Đạt từ 80% câu đúng.',
                    'suggested_assessment': 'Làm bài kiểm tra ngắn.',
                    'estimated_minutes': 20, 'material_ids': [], 'practice_set_ids': []
                }},
            ],
            'insufficient_data_notes': [],
            'fallback_used': False,
        }}, ensure_ascii=False)

class HallucinatedTopicProvider(LlmProvider):
    def generate_learning_path(self, anonymized_input, validation_feedback=None):
        return json.dumps({{
            'summary': 'Lộ trình có chủ đề bịa đặt.',
            'strengths': [],
            'recommendations': [{{
                'topic_id': 'HALLUCINATED_999', 'recommendation_type': 'REMEDIAL_GAP',
                'learning_objective': 'Học chủ đề không có trong đồ thị.',
                'explanation': 'Chủ đề không tồn tại.',
                'recommended_activities': ['Đọc tài liệu.'],
                'estimated_difficulty': 'BASIC',
                'completion_criteria': 'Hoàn thành bài tập.',
                'suggested_assessment': 'Làm bài kiểm tra.',
                'estimated_minutes': 20, 'material_ids': [], 'practice_set_ids': []
            }}],
            'insufficient_data_notes': [],
            'fallback_used': False,
        }}, ensure_ascii=False)

anon = build_anonymized_input(
    student_id='s1',
    salt='salt',
    subject_name='Toan',
    topics_payload=[
        {{'topic_id': 'T1', 'name': 'Co ban', 'mastery': 0.15, 'status': 'GAP', 'confidence': 0.50, 'trend': 0.0, 'top_errors': [], 'prerequisites': []}},
        {{'topic_id': 'T2', 'name': 'Trung cap', 'mastery': 0.20, 'status': 'GAP', 'confidence': 0.50, 'trend': 0.0, 'top_errors': [], 'prerequisites': ['T1']}},
        {{'topic_id': 'T3', 'name': 'Nang cao', 'mastery': 0.25, 'status': 'GAP', 'confidence': 0.50, 'trend': 0.0, 'top_errors': [], 'prerequisites': ['T2']}},
    ],
    root_gaps=['T1'],
    available_materials=[],
    practice_pool=[],
    prompt_version='path-v2-dag',
    root_gap_analysis=r1.model_dump(mode='json'),
    recommended_learning_order=r1.recommended_learning_order,
    prerequisite_edges=[('T1', 'T2'), ('T2', 'T3')],
)

rec_pv, path_pv, src_pv, notes_pv = generate_phase3_recommendations_with_retry(
    anonymized_input=anon,
    provider=ReverseAndDropRootProvider(),
    valid_topic_ids={{'T1', 'T2', 'T3'}},
    valid_material_ids=set(),
    valid_practice_set_ids=set(),
    topo_order=r1.recommended_learning_order,
    quota_remaining=10,
    sleep_fn=lambda _: None,
)
rec_hall, path_hall, src_hall, notes_hall = generate_phase3_recommendations_with_retry(
    anonymized_input=anon,
    provider=HallucinatedTopicProvider(),
    valid_topic_ids={{'T1', 'T2', 'T3'}},
    valid_material_ids=set(),
    valid_practice_set_ids=set(),
    topo_order=r1.recommended_learning_order,
    quota_remaining=10,
    sleep_fn=lambda _: None,
)
results['PV-01_post_validation_mock'] = {{
    'reverse_drop_source': src_pv,
    'reverse_drop_order': [r.topic_id for r in rec_pv.recommendations],
    'reverse_drop_notes': notes_pv,
    'hallucinated_source': src_hall,
    'hallucinated_fallback_used': rec_hall.fallback_used,
    'hallucinated_order': [r.topic_id for r in rec_hall.recommendations],
    'hallucinated_notes': notes_hall,
    'pass': (
        src_pv == 'AI'
        and [r.topic_id for r in rec_pv.recommendations] == ['T1', 'T2', 'T3']
        and 'INJECTED_ROOT_GAP:T1' in notes_pv
        and 'DAG_ORDER_CORRECTED' in notes_pv
        and src_hall == 'RULE_BASED'
        and rec_hall.fallback_used is True
        and [r.topic_id for r in rec_hall.recommendations] == ['T1', 'T2', 'T3']
    ),
}}

# --- FB-01: Rule-Based Fallback when Gemini unavailable (provider=None) ---
rec_fb, path_fb, src_fb, notes_fb = generate_phase3_recommendations_with_retry(
    anonymized_input=anon,
    provider=None,
    valid_topic_ids={{'T1', 'T2', 'T3'}},
    valid_material_ids=set(),
    valid_practice_set_ids=set(),
    topo_order=r1.recommended_learning_order,
    quota_remaining=10,
    sleep_fn=lambda _: None,
)
results['FB-01_rule_based_fallback'] = {{
    'source': src_fb,
    'fallback_used': rec_fb.fallback_used,
    'topic_ids': [r.topic_id for r in rec_fb.recommendations],
    'path_orders': [s.order for s in path_fb.path],
    'summary': rec_fb.summary,
    'notes': notes_fb,
    'pass': (
        src_fb == 'RULE_BASED'
        and rec_fb.fallback_used is True
        and [r.topic_id for r in rec_fb.recommendations] == ['T1', 'T2', 'T3']
        and all(t in {{'T1', 'T2', 'T3'}} for t in [r.topic_id for r in rec_fb.recommendations])
    ),
}}

print(json.dumps(results))
"""
    worker_res = json.loads(run_cmd(["docker", "exec", "aiclassroom-ai-worker", "python", "-c", worker_py]))

    env_after = check_runtime_environment()
    backend_guards = {
        "edges_before_count": len(edges_before),
        "edges_after_count": len(edges_after),
        "edges_unchanged": edges_before == edges_after,
        "cycle_reject_http_status": r_cycle.status_code,
        "cycle_reject_body": r_cycle.json() if r_cycle.headers.get("content-type", "").startswith("application/json") else r_cycle.text,
        "self_loop_reject_http_status": r_self.status_code,
        "self_loop_reject_body": r_self.json() if r_self.headers.get("content-type", "").startswith("application/json") else r_self.text,
        "pass": (
            edges_before == edges_after
            and r_cycle.status_code in (400, 422)
            and r_self.status_code in (400, 422)
        ),
    }

    gs_all_pass = all(v["pass"] for v in worker_res["graph_semantics"].values())
    gv_all_pass = all(v["pass"] for v in worker_res["graph_validation"].values())
    all_pass = (
        worker_res["live_db_dag"]["is_valid"]
        and backend_guards["pass"]
        and gs_all_pass
        and gv_all_pass
        and worker_res["TO-01_deterministic_ordering"]["pass"]
        and worker_res["PV-01_post_validation_mock"]["pass"]
        and worker_res["FB-01_rule_based_fallback"]["pass"]
        and env_after["bkt_matches_baseline"]
        and env_after["old_db"]["phase6_leak_count"] == 0
        and env_after["old_db"]["learning_paths_count"] == 9
        and env_after["redis_db_keys"]["db_0"] == 90
        and env_after["redis_db_keys"]["db_1"] == 3
        and env_after["redis_db_keys"]["db_2"] == 28
    )

    payload: dict[str, Any] = {
        "checkpoint": "C3.4.1-dag-root-gap",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "backend_api_guards": backend_guards,
        "worker_dag_tests": worker_res,
        "summary": {
            "live_db_dag_valid": worker_res["live_db_dag"]["is_valid"],
            "backend_guards_pass": backend_guards["pass"],
            "graph_semantics_pass_count": sum(1 for v in worker_res["graph_semantics"].values() if v["pass"]),
            "graph_semantics_total": len(worker_res["graph_semantics"]),
            "graph_validation_pass_count": sum(1 for v in worker_res["graph_validation"].values() if v["pass"]),
            "graph_validation_total": len(worker_res["graph_validation"]),
            "TO-01_pass": worker_res["TO-01_deterministic_ordering"]["pass"],
            "PV-01_pass": worker_res["PV-01_post_validation_mock"]["pass"],
            "FB-01_pass": worker_res["FB-01_rule_based_fallback"]["pass"],
        },
        "isolation_after": {
            "bkt_matches_baseline": env_after["bkt_matches_baseline"],
            "old_db": env_after["old_db"],
            "redis_db_keys": env_after["redis_db_keys"],
            "pg_stat_activity_summary": env_after["pg_stat_activity_summary"],
        },
        "all_pass": all_pass,
    }
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"out_path": str(out_path), "all_pass": all_pass, "summary": payload["summary"]}, indent=2))
    if not all_pass:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
