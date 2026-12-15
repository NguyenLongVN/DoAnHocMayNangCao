import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.anonymizer import build_anonymized_input, strip_pii
from app.llm_provider import CircuitBreaker, LlmProvider, generate_validated_path_with_retry
from app.mastery import TopicObservation, analyze_dag_gaps, compute_topic_mastery


def test_bayesian_mastery_formula_and_trend_and_classification():
    # Exact SRS formula: p0=0.5, k=2.0, w_i = d_i * a_i * r_i * c_i
    # 1 medium exam question (d=1.5, a=1.0, age=0 => r=1.0, c=1.0) answered correctly => w=1.5
    # mastery = (1.5 * 1.0 + 2.0 * 0.5) / (1.5 + 2.0) = 2.5 / 3.5 = 0.714 (SHAKY)
    # confidence = 1.5 / 3.5 = 0.429 >= 0.30
    obs_shaky = [TopicObservation("t1", earned_ratio=1.0, difficulty=2, activity_type="exam", age_days=0.0, topic_weight=1.0)]
    res1 = compute_topic_mastery("t1", obs_shaky, previous_mastery=0.500)
    assert res1.mastery_score == 0.714
    assert res1.confidence_level == 0.429
    assert res1.classification == "SHAKY"
    assert res1.trend == 0.214

    # Insufficient data: 1 practice question (d=1.0, a=0.4, r=1.0, c=1.0) => w=0.4
    # confidence = 0.4 / (0.4 + 2.0) = 0.167 < 0.30 => INSUFFICIENT_DATA
    obs_low = [TopicObservation("t2", earned_ratio=1.0, difficulty=1, activity_type="practice", age_days=0.0, topic_weight=1.0)]
    res2 = compute_topic_mastery("t2", obs_low)
    assert res2.confidence_level == 0.167
    assert res2.classification == "INSUFFICIENT_DATA"

    # Decay check: age_days=21 halves weight (r=0.5)
    obs_decayed = [TopicObservation("t3", earned_ratio=0.0, difficulty=2, activity_type="exam", age_days=21.0, topic_weight=1.0)]
    res3 = compute_topic_mastery("t3", obs_decayed)
    # w = 1.5 * 1.0 * 0.5 * 1.0 = 0.75 => conf = 0.75 / 2.75 = 0.273 < 0.30
    assert res3.confidence_level == 0.273


def test_deepest_root_gap_and_topological_sort():
    t1, t2, t3 = "t1", "t2", "t3"
    masteries = {
        t1: compute_topic_mastery(t1, [TopicObservation(t1, 0.0, difficulty=2)]),  # GAP (root)
        t2: compute_topic_mastery(t2, [TopicObservation(t2, 0.2, difficulty=2)]),  # GAP (depends on t1)
        t3: compute_topic_mastery(t3, [TopicObservation(t3, 0.1, difficulty=2)]),  # GAP (depends on t2)
    }
    root_gaps, topo = analyze_dag_gaps(masteries, [(t2, t1), (t3, t2)])
    assert root_gaps == [t1]
    assert topo == [t1, t2, t3]


class BrokenJsonLlmProvider(LlmProvider):
    def __init__(self) -> None:
        self.calls = 0

    def generate_learning_path(self, anonymized_input: dict, validation_feedback: str | None = None) -> str:
        self.calls += 1
        return "{invalid"


class HallucinatingLlmProvider(LlmProvider):
    def generate_learning_path(self, anonymized_input: dict, validation_feedback: str | None = None) -> str:
        # 2 out of 3 steps are invalid (>30% dropped => rejected!)
        return json.dumps({
            "summary": "Lộ trình gợi ý",
            "strengths": [],
            "weaknesses": [],
            "path": [
                {"order": 1, "type": "ADD", "topic_id": "t1", "reason": "ok", "material_ids": [], "practice_set_ids": [], "estimated_minutes": 20},
                {"order": 2, "type": "ADD", "topic_id": "fake_topic_1", "reason": "bad", "material_ids": [], "practice_set_ids": [], "estimated_minutes": 20},
                {"order": 3, "type": "ADD", "topic_id": "fake_topic_2", "reason": "bad", "material_ids": [], "practice_set_ids": [], "estimated_minutes": 20},
            ],
        })


def test_anti_hallucination_and_circuit_breaker_and_fallback():
    anon = build_anonymized_input(
        student_id="stu-1",
        salt="salt",
        subject_name="Toán 10",
        topics_payload=[
            {"topic_id": "t1", "name": "PT bậc 2", "mastery": 0.35, "status": "GAP", "confidence": 0.7, "trend": -0.05, "top_errors": [], "prerequisites": []},
            {"topic_id": "t2", "name": "Hàm số", "mastery": 0.40, "status": "GAP", "confidence": 0.7, "trend": -0.05, "top_errors": [], "prerequisites": ["t1"]},
        ],
        root_gaps=["t1"],
        available_materials=[{"material_id": "m1", "title": "Ôn PT bậc 2", "topic_ids": ["t1"]}],
        practice_pool=[{"set_id": "p1", "topic_id": "t1", "difficulty": 1, "size": 5}],
    )

    cb = CircuitBreaker()
    broken = BrokenJsonLlmProvider()
    for _ in range(5):
        out, src = generate_validated_path_with_retry(
            anon, broken, {"t1", "t2"}, {"m1"}, {"p1"}, ["t1", "t2"], quota_remaining=10, circuit_breaker=cb, sleep_fn=lambda _: None
        )
        assert src == "RULE_BASED"

    # After 5 consecutive failures, circuit breaker is OPEN => 6th call skips LLM entirely!
    assert cb.is_open()
    calls_before = broken.calls
    out6, src6 = generate_validated_path_with_retry(
        anon, broken, {"t1", "t2"}, {"m1"}, {"p1"}, ["t1", "t2"], quota_remaining=10, circuit_breaker=cb, sleep_fn=lambda _: None
    )
    assert broken.calls == calls_before
    assert src6 == "RULE_BASED"
    assert out6.path[0].topic_id == "t1"

    # Hallucination >30% dropped => rejected & falls back
    hallucinator = HallucinatingLlmProvider()
    out_h, src_h = generate_validated_path_with_retry(
        anon, hallucinator, {"t1", "t2"}, {"m1"}, {"p1"}, ["t1", "t2"], quota_remaining=10, sleep_fn=lambda _: None
    )
    assert src_h == "RULE_BASED"


def test_anonymizer_removes_all_pii():
    anon = build_anonymized_input(
        student_id="99999999-9999-9999-9999-999999999999",
        salt="salt",
        subject_name="Tin học",
        topics_payload=[
            {
                "topic_id": "t1",
                "name": "Bài của Nguyen Van A (0912345678, sv@gmail.com, https://evil.com/leak)",
                "mastery": 0.4,
                "status": "GAP",
                "confidence": 0.6,
                "trend": 0.0,
                "top_errors": ["Lỗi từ email a@b.com"],
                "prerequisites": [],
            }
        ],
        root_gaps=["t1"],
        available_materials=[{"material_id": "m1", "title": "Doc cho Nguyen Van A", "topic_ids": ["t1"]}],
        practice_pool=[],
        known_names=["Nguyen Van A"],
    )
    dump = json.dumps(anon, ensure_ascii=False)
    assert "99999999" not in dump
    assert "0912345678" not in dump
    assert "sv@gmail.com" not in dump
    assert "Nguyen Van A" not in dump
    assert "https://evil.com" not in dump
    assert "[PHONE_REDACTED]" in strip_pii("Call 0987654321 now")
