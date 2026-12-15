import json
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.llm_provider import (
    CircuitBreaker,
    GeminiStructuredLlmProvider,
    LearningPathRecommendation,
    LlmProvider,
    _has_natural_vietnamese_prose,
    build_gemini_response_schema,
    generate_phase3_recommendations_with_retry,
)


def _sample_context() -> dict:
    return {
        "prompt_version": "path-v2-dag",
        "student_ref": "stu_abc123",
        "subject": "Toán học",
        "language": "vi",
        "topics": [
            {"topic_id": "tA", "name": "Phép cộng", "mastery": 0.20, "status": "GAP", "confidence": 0.70, "trend": -0.05, "top_errors": [], "prerequisites": []},
            {"topic_id": "tB", "name": "Phân số", "mastery": 0.35, "status": "GAP", "confidence": 0.65, "trend": -0.05, "top_errors": [], "prerequisites": ["tA"]},
            {"topic_id": "tC", "name": "Phương trình", "mastery": 0.62, "status": "SHAKY", "confidence": 0.60, "trend": 0.05, "top_errors": [], "prerequisites": ["tB"]},
            {"topic_id": "tD", "name": "Xác suất", "mastery": 0.25, "status": "INSUFFICIENT_DATA", "confidence": 0.10, "trend": 0.0, "top_errors": [], "prerequisites": []},
        ],
        "root_gaps": ["tA"],
        "recommended_learning_order": ["tA", "tB", "tC"],
        "available_materials": [{"material_id": "m1", "title": "Ôn tập phép cộng", "topic_ids": ["tA"]}],
        "practice_pool": [{"set_id": "p1", "topic_id": "tA", "difficulty": 1, "size": 5}],
        "root_gap_analysis": {
            "graph_validation_status": "VALID",
            "root_gaps": [
                {
                    "topic_id": "tA",
                    "topic_name": "Phép cộng",
                    "mastery_score": 0.20,
                    "confidence_level": 0.70,
                    "affected_topics": ["tB", "tC"],
                    "prerequisite_path": [["tA", "tB"], ["tA", "tB", "tC"]],
                    "reason": "Chủ đề Phép cộng đạt GAP với bằng chứng đủ tin cậy.",
                }
            ],
            "downstream_gaps": [
                {
                    "topic_id": "tB",
                    "topic_name": "Phân số",
                    "mastery_score": 0.35,
                    "confidence_level": 0.65,
                    "weak_prerequisites": ["tA"],
                    "prerequisite_path": [["tA", "tB"]],
                    "reason": "Chủ đề Phân số có bằng chứng GAP và phụ thuộc vào Phép cộng.",
                }
            ],
            "shaky_topics": [{"topic_id": "tC", "topic_name": "Phương trình", "mastery_score": 0.62, "confidence_level": 0.60}],
            "insufficient_data_topics": [{"topic_id": "tD", "topic_name": "Xác suất", "confidence_level": 0.10, "has_observations": True}],
        },
    }


def _valid_vn_payload(order_topics: list[str] | None = None, *, extra_field: bool = False) -> dict:
    topics = order_topics or ["tA", "tB", "tC"]
    recs = []
    for tid in topics:
        rec = {
            "topic_id": tid,
            "recommendation_type": "REINFORCE_SHAKY" if tid == "tC" else "REMEDIAL_GAP",
            "learning_objective": f"Củng cố kiến thức trọng tâm cho chủ đề {tid}.",
            "explanation": f"Học sinh cần ôn lại khái niệm cơ bản ở chủ đề {tid} dựa trên kết quả BKT.",
            "recommended_activities": [f"Đọc lại tài liệu hướng dẫn và giải 5 bài tập cơ bản của chủ đề {tid}."],
            "estimated_difficulty": "BASIC",
            "completion_criteria": "Đạt từ 80% câu trả lời đúng trong bài luyện tập.",
            "suggested_assessment": "Thực hiện bài kiểm tra ngắn 5 câu để xác nhận mức nắm vững.",
            "estimated_minutes": 20,
            "material_ids": ["m1"] if tid == "tA" else [],
            "practice_set_ids": ["p1"] if tid == "tA" else [],
        }
        if extra_field:
            rec["unexpected_extra"] = "bad"
        recs.append(rec)
    return {
        "summary": "Lộ trình ưu tiên củng cố Phép cộng trước khi học Phân số và Phương trình.",
        "strengths": [],
        "recommendations": recs,
        "insufficient_data_notes": ["Chủ đề Xác suất hiện chưa đủ dữ liệu đánh giá để kết luận."],
        "fallback_used": False,
    }


class StaticJsonProvider(LlmProvider):
    def __init__(self, payloads: list[str]) -> None:
        self._payloads = payloads
        self.calls = 0

    def generate_learning_path(self, anonymized_input: dict, validation_feedback: str | None = None) -> str:
        idx = min(self.calls, len(self._payloads) - 1)
        self.calls += 1
        return self._payloads[idx]


def test_gemini_http_provider_success_timeout_rate_limit_and_malformed():
    schema = build_gemini_response_schema()
    assert schema["required"] == ["summary", "strengths", "recommendations", "insufficient_data_notes", "fallback_used"]

    ctx = _sample_context()
    seen_headers: dict[str, str] = {}
    seen_urls: list[str] = []

    # 1. HTTP 200 Valid Vietnamese response via MockTransport
    def ok_handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        seen_headers.update(dict(request.headers))
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {"content": {"parts": [{"text": json.dumps(_valid_vn_payload(), ensure_ascii=False)}]}}
                ]
            },
        )

    client_ok = httpx.Client(transport=httpx.MockTransport(ok_handler))
    provider_ok = GeminiStructuredLlmProvider(
        api_key="fake-secret-key",
        model="gemini-2.5-flash",
        http_client=client_ok,
    )
    rec_ok, path_ok, src_ok, notes_ok = generate_phase3_recommendations_with_retry(
        ctx, provider_ok, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, sleep_fn=lambda _: None
    )
    assert src_ok == "AI"
    assert rec_ok.fallback_used is False
    assert [r.topic_id for r in rec_ok.recommendations] == ["tA", "tB", "tC"]
    assert path_ok.path[0].topic_id == "tA"
    assert "fake-secret-key" not in seen_urls[0]
    assert seen_headers.get("x-goog-api-key") == "fake-secret-key"
    assert notes_ok == []

    # 2. Timeout -> fallback_used=True
    def timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=request)

    provider_to = GeminiStructuredLlmProvider(
        api_key="fake-secret-key",
        http_client=httpx.Client(transport=httpx.MockTransport(timeout_handler)),
    )
    rec_to, _, src_to, notes_to = generate_phase3_recommendations_with_retry(
        ctx, provider_to, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, sleep_fn=lambda _: None
    )
    assert src_to == "RULE_BASED"
    assert rec_to.fallback_used is True
    assert any("ATTEMPT_1_ERR" in n for n in notes_to)

    # 3. HTTP 429 rate limit -> fallback_used=True
    def rate_limit_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": {"message": "Quota exceeded"}})

    provider_429 = GeminiStructuredLlmProvider(
        api_key="fake-secret-key",
        http_client=httpx.Client(transport=httpx.MockTransport(rate_limit_handler)),
    )
    rec_429, _, src_429, _ = generate_phase3_recommendations_with_retry(
        ctx, provider_429, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, sleep_fn=lambda _: None
    )
    assert src_429 == "RULE_BASED"
    assert rec_429.fallback_used is True

    # 4. Malformed JSON -> fallback_used=True
    provider_bad_json = StaticJsonProvider(["{broken_json"])
    rec_bj, _, src_bj, _ = generate_phase3_recommendations_with_retry(
        ctx, provider_bad_json, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, sleep_fn=lambda _: None
    )
    assert src_bj == "RULE_BASED"
    assert rec_bj.fallback_used is True


def test_post_validation_guards_fake_topic_wrong_dag_order_english_and_insufficient_data():
    ctx = _sample_context()

    # 1. Wrong DAG order (tC -> tA -> tB) + missing root gap tA omitted -> corrected & sorted deterministically
    wrong_order = StaticJsonProvider([json.dumps(_valid_vn_payload(["tC", "tB"]), ensure_ascii=False)])
    rec_ord, path_ord, src_ord, notes_ord = generate_phase3_recommendations_with_retry(
        ctx, wrong_order, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, sleep_fn=lambda _: None
    )
    assert src_ord == "AI"
    assert [r.topic_id for r in rec_ord.recommendations] == ["tA", "tB", "tC"]
    assert [s.topic_id for s in path_ord.path] == ["tA", "tB", "tC"]
    assert "INJECTED_ROOT_GAP:tA" in notes_ord
    assert "DAG_ORDER_CORRECTED" in notes_ord

    # 2. Fake topic ID -> rejected across retries, triggers fallback without fake ID persisted
    fake_topic = StaticJsonProvider([json.dumps(_valid_vn_payload(["tA", "FAKE_TOPIC_ID"]), ensure_ascii=False)])
    rec_fake, _, src_fake, _ = generate_phase3_recommendations_with_retry(
        ctx, fake_topic, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, sleep_fn=lambda _: None
    )
    assert src_fake == "RULE_BASED"
    assert rec_fake.fallback_used is True
    assert all(r.topic_id != "FAKE_TOPIC_ID" for r in rec_fake.recommendations)

    # 3. English prose (even with Vietnamese summary or keyword trick) -> rejected, fallback in Vietnamese
    english_payload = {
        "summary": "Lộ trình học tập cá nhân hóa.",
        "strengths": [],
        "recommendations": [
            {
                "topic_id": "tA",
                "recommendation_type": "REMEDIAL_GAP",
                "learning_objective": "The student should review addition fundamentals before fractions.",
                "explanation": "Because the mastery score is low, the student needs more practice problems.",
                "recommended_activities": ["Review the textbook chapter and complete practice problems."],
                "estimated_difficulty": "BASIC",
                "completion_criteria": "Achieve 80% accuracy on the next assessment.",
                "suggested_assessment": "Take a 5-question diagnostic quiz.",
                "estimated_minutes": 20,
                "material_ids": [],
                "practice_set_ids": [],
            }
        ],
        "insufficient_data_notes": [],
        "fallback_used": False,
    }
    en_provider = StaticJsonProvider([json.dumps(english_payload)])
    rec_en, _, src_en, _ = generate_phase3_recommendations_with_retry(
        ctx, en_provider, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, sleep_fn=lambda _: None
    )
    assert src_en == "RULE_BASED"
    assert rec_en.fallback_used is True

    # 4. INSUFFICIENT_DATA topic falsely asserted as weakness/REMEDIAL_GAP -> rejected & fallback safely uses DIAGNOSTIC_ASSESSMENT
    bad_insuff = _valid_vn_payload(["tA", "tD"])
    bad_insuff["recommendations"][1]["recommendation_type"] = "REMEDIAL_GAP"
    bad_insuff["recommendations"][1]["explanation"] = "Học sinh yếu kiến thức ở chủ đề Xác suất và bị hổng kiến thức."
    insuff_provider = StaticJsonProvider([json.dumps(bad_insuff, ensure_ascii=False)])
    rec_ins, _, src_ins, _ = generate_phase3_recommendations_with_retry(
        ctx, insuff_provider, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, sleep_fn=lambda _: None
    )
    assert src_ins == "RULE_BASED"
    assert rec_ins.fallback_used is True

    # 5. Extra field forbidden by schema
    extra_provider = StaticJsonProvider([json.dumps(_valid_vn_payload(extra_field=True), ensure_ascii=False)])
    rec_ex, _, src_ex, _ = generate_phase3_recommendations_with_retry(
        ctx, extra_provider, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, sleep_fn=lambda _: None
    )
    assert src_ex == "RULE_BASED"
    assert rec_ex.fallback_used is True

    # 6. Circuit breaker opens after 5 consecutive failures -> 6th call skips LLM calls completely
    cb = CircuitBreaker()
    broken = StaticJsonProvider(["{bad"])
    for _ in range(5):
        generate_phase3_recommendations_with_retry(
            ctx, broken, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, circuit_breaker=cb, sleep_fn=lambda _: None
        )
    assert cb.is_open() is True
    calls_before = broken.calls
    rec_cb, _, src_cb, notes_cb = generate_phase3_recommendations_with_retry(
        ctx, broken, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, circuit_breaker=cb, sleep_fn=lambda _: None
    )
    assert broken.calls == calls_before
    assert src_cb == "RULE_BASED"
    assert rec_cb.fallback_used is True
    assert "FALLBACK_PRE_GUARD" in notes_cb

    # 7. Partial English attack: summary & explanation are Vietnamese, ONLY recommended_activities is English -> MUST reject!
    mixed_en = _valid_vn_payload(["tA"])
    mixed_en["recommendations"][0]["recommended_activities"] = [
        "Review the chapter and complete the practice exercises before the test."
    ]
    mixed_provider = StaticJsonProvider([json.dumps(mixed_en, ensure_ascii=False)])
    rec_mix, _, src_mix, _ = generate_phase3_recommendations_with_retry(
        ctx, mixed_provider, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, sleep_fn=lambda _: None
    )
    assert src_mix == "RULE_BASED"
    assert rec_mix.fallback_used is True


def test_a1_gemini_request_payload_and_lowercase_json_schema_and_http_400():
    schema = build_gemini_response_schema()
    assert schema["type"] == "object"
    assert schema["additionalProperties"] is False
    item_schema = schema["properties"]["recommendations"]["items"]
    assert item_schema["type"] == "object"
    assert item_schema["additionalProperties"] is False
    assert item_schema["properties"]["recommendation_type"]["type"] == "string"
    assert "MAINTENANCE" in item_schema["properties"]["recommendation_type"]["enum"]
    assert item_schema["properties"]["estimated_minutes"]["type"] == "integer"
    assert schema["properties"]["fallback_used"]["type"] == "boolean"
    for req_field in (
        "topic_id",
        "recommendation_type",
        "learning_objective",
        "explanation",
        "recommended_activities",
        "estimated_difficulty",
        "completion_criteria",
        "suggested_assessment",
        "estimated_minutes",
        "material_ids",
        "practice_set_ids",
    ):
        assert req_field in item_schema["properties"]
        assert req_field in item_schema["required"]

    ctx = _sample_context()
    provider = GeminiStructuredLlmProvider(api_key="secret-k", model="gemini-2.5-flash")
    payload = provider.build_request_payload(ctx)
    assert "systemInstruction" in payload
    assert payload["generationConfig"]["responseMimeType"] == "application/json"
    assert payload["generationConfig"]["responseJsonSchema"] == schema

    # Verify HTTP 400/500 also gracefully retry and fall back without crashing
    for err_status in (400, 500):
        client_err = httpx.Client(
            transport=httpx.MockTransport(
                lambda _req, st=err_status: httpx.Response(st, json={"error": {"message": "Bad"}})
            )
        )
        p_err = GeminiStructuredLlmProvider(api_key="secret-k", http_client=client_err)
        rec_err, _, src_err, _ = generate_phase3_recommendations_with_retry(
            ctx, p_err, {"tA", "tB", "tC", "tD"}, {"m1"}, {"p1"}, ["tA", "tB", "tC"], quota_remaining=10, sleep_fn=lambda _: None
        )
        assert src_err == "RULE_BASED"
        assert rec_err.fallback_used is True


def test_a2_vietnamese_validator_matrix_and_edge_cases():
    # Required ACCEPT cases
    accept_cases = [
        "Em cần ôn tập lại phân số",
        "Bạn cần luyện tập thêm về phương trình bậc hai",
        "Học Python cơ bản và thực hành vòng lặp",
        "Sử dụng SQL để truy vấn dữ liệu",
        "Tính giá trị của biểu thức x + 2 = 5",
        "Ôn lại Python và HTML/CSS với BKT",
        "Định lý Pythagoras",
        "Đạt từ 80% câu trả lời đúng (mastery = 0.85)",
    ]
    for s in accept_cases:
        assert _has_natural_vietnamese_prose(s) is True, f"Expected ACCEPT for: {s!r}"

    # Required REJECT cases
    reject_cases = [
        "Làm 5 bài tập about the fractions",
        "You should practice more về phương trình",
        "Practice more and review the lesson",
        "",
        "   ",
        "!@#$%^&*()",
        "12345",
        "On tap lai phan so co ban",  # unaccented cannot be trusted as natural Vietnamese
    ]
    for s in reject_cases:
        assert _has_natural_vietnamese_prose(s) is False, f"Expected REJECT for: {s!r}"
