from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import settings
from app.llm_provider import (
    CircuitBreaker,
    GeminiStructuredLlmProvider,
    build_gemini_response_schema,
)
from app.main import app, get_tagging_circuit_breaker, get_tagging_provider
from app.tagging import (
    MaterialTopicSuggestionRequest,
    suggest_material_topics,
)
from app.tagging.schemas import build_material_tagging_gemini_schema


def _sample_payload() -> dict[str, Any]:
    return {
        "material_title": "Bài giảng phương trình bậc hai",
        "material_description": "Trình bày công thức nghiệm, biệt thức Delta và cách giải phương trình bậc hai.",
        "subject_name": "Toán học",
        "available_topics": [
            {"topic_id": "T01", "topic_name": "Phương trình bậc hai"},
            {"topic_id": "T02", "topic_name": "Biệt thức Delta"},
            {"topic_id": "T03", "topic_name": "Phương trình bậc nhất"},
            {"topic_id": "T04", "topic_name": "Hệ phương trình tuyến tính"},
        ],
    }


class _FakeRedis:
    def __init__(self) -> None:
        self.store: dict[str, str] = {}

    def get(self, key: str) -> str | None:
        return self.store.get(key)

    def incr(self, key: str) -> int:
        val = int(self.store.get(key, "0")) + 1
        self.store[key] = str(val)
        return val

    def setex(self, key: str, _ttl: int, value: str) -> None:
        self.store[key] = value

    def delete(self, *keys: str) -> None:
        for k in keys:
            self.store.pop(k, None)


# ---------------------------------------------------------------------------
# 1. Gemini Structured Output & Phase 3 Provider Compatibility Tests
# ---------------------------------------------------------------------------


def test_gemini_structured_json_schema_and_phase3_compatibility() -> None:
    schema = build_material_tagging_gemini_schema()
    assert schema["type"] == "object"
    assert schema["additionalProperties"] is False
    item_props = schema["properties"]["suggestions"]["items"]["properties"]
    assert set(item_props.keys()) == {"topic_id", "reason"}
    assert schema["properties"]["suggestions"]["items"]["additionalProperties"] is False

    # Phase 3 schema & method signature remain completely intact
    p3_schema = build_gemini_response_schema()
    assert "recommendations" in p3_schema["properties"]

    captured: list[tuple[httpx.Request, dict[str, Any]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        captured.append((request, body))
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "text": json.dumps(
                                        {
                                            "suggestions": [
                                                {
                                                    "topic_id": "T01",
                                                    "reason": "Bài giảng trình bày chi tiết phương trình bậc hai.",
                                                }
                                            ]
                                        },
                                        ensure_ascii=False,
                                    )
                                }
                            ]
                        }
                    }
                ]
            },
        )

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        provider = GeminiStructuredLlmProvider(
            api_key="test-fake-key",
            model="gemini-2.5-flash",
            timeout_seconds=7.5,
            http_client=client,
        )
        res = suggest_material_topics(
            MaterialTopicSuggestionRequest(**_sample_payload()),
            provider=provider,
            sleep_fn=lambda _: None,
        )

        # Phase 3 method also works cleanly through the shared provider
        p3_raw = provider.generate_learning_path({"student_ref": "stu_123", "topics": []})
        assert "suggestions" in p3_raw

    assert res.status == "SUGGESTED"
    assert res.fallback_used is False
    assert res.model == settings.gemini_model
    req, req_body = captured[0]
    assert "test-fake-key" not in str(req.url)
    assert req.headers.get("x-goog-api-key") == "test-fake-key"
    assert req_body["generationConfig"]["responseMimeType"] == "application/json"
    assert req_body["generationConfig"]["responseJsonSchema"] == schema


# ---------------------------------------------------------------------------
# 2. Retry / Non-Retryable / Timeout / Malformed JSON / Missing Key Tests
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("status_code", [400, 401, 403])
def test_non_retryable_http_errors_do_not_retry_or_sleep(status_code: int) -> None:
    calls = 0
    sleeps: list[float] = []

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(status_code, json={"error": {"message": f"HTTP {status_code}"}})

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        provider = GeminiStructuredLlmProvider(api_key="test-key", http_client=client)
        res = suggest_material_topics(
            MaterialTopicSuggestionRequest(**_sample_payload()),
            provider=provider,
            sleep_fn=sleeps.append,
            max_attempts=3,
        )

    assert calls == 1
    assert sleeps == []
    assert res.status == "FALLBACK"
    assert res.suggestions == []
    assert res.fallback_used is True
    assert f"GEMINI_HTTP_{status_code}" in res.warnings


def test_retryable_429_500_timeout_malformed_json_and_recovery() -> None:
    req = MaterialTopicSuggestionRequest(**_sample_payload())

    # 429 -> 500 -> 200 recovery using short backoffs (0.25, 0.75)
    attempts = 0
    sleeps: list[float] = []

    def recover_handler(_request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            return httpx.Response(429, json={"error": "rate limit"})
        if attempts == 2:
            return httpx.Response(500, json={"error": "server error"})
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "text": json.dumps(
                                        {
                                            "suggestions": [
                                                {
                                                    "topic_id": "T02",
                                                    "reason": "Mô tả đề cập biệt thức Delta trong công thức nghiệm.",
                                                }
                                            ]
                                        },
                                        ensure_ascii=False,
                                    )
                                }
                            ]
                        }
                    }
                ]
            },
        )

    with httpx.Client(transport=httpx.MockTransport(recover_handler)) as client:
        provider = GeminiStructuredLlmProvider(api_key="test-key", http_client=client)
        res = suggest_material_topics(req, provider=provider, sleep_fn=sleeps.append)

    assert res.status == "SUGGESTED"
    assert res.suggestions[0].topic_id == "T02"
    assert attempts == 3
    assert sleeps == [0.25, 0.75]

    # Timeout -> retries -> FALLBACK + verifies timeout_seconds propagated to request
    seen_timeouts: list[float | None] = []

    def timeout_handler(request: httpx.Request) -> httpx.Response:
        seen_timeouts.append(request.extensions.get("timeout", {}).get("read"))
        raise httpx.ReadTimeout("Simulated read timeout", request=request)

    timeout_sleeps: list[float] = []
    with httpx.Client(transport=httpx.MockTransport(timeout_handler)) as client:
        provider = GeminiStructuredLlmProvider(api_key="test-key", http_client=client)
        timeout_res = suggest_material_topics(
            req,
            provider=provider,
            sleep_fn=timeout_sleeps.append,
            timeout_seconds=4.2,
            max_attempts=3,
        )

    assert timeout_res.status == "FALLBACK"
    assert timeout_res.fallback_used is True
    assert "GEMINI_TIMEOUT" in timeout_res.warnings
    assert len(seen_timeouts) == 3
    assert all(t == 4.2 for t in seen_timeouts)
    assert timeout_sleeps == [0.25, 0.75]

    # Malformed JSON -> retry -> FALLBACK
    malformed_calls = 0

    def malformed_handler(_request: httpx.Request) -> httpx.Response:
        nonlocal malformed_calls
        malformed_calls += 1
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": "{not-valid-json"}]}}]},
        )

    with httpx.Client(transport=httpx.MockTransport(malformed_handler)) as client:
        provider = GeminiStructuredLlmProvider(api_key="test-key", http_client=client)
        malformed_res = suggest_material_topics(
            req, provider=provider, sleep_fn=lambda _: None, max_attempts=2
        )

    assert malformed_calls == 2
    assert malformed_res.status == "FALLBACK"
    assert "MALFORMED_JSON" in malformed_res.warnings

    # Missing API key -> immediate FALLBACK without HTTP calls
    old_key = settings.gemini_api_key
    settings.gemini_api_key = ""
    try:
        no_key_res = suggest_material_topics(req, sleep_fn=lambda _: None)
        assert no_key_res.status == "FALLBACK"
        assert no_key_res.suggestions == []
        assert no_key_res.fallback_used is True
        assert "MISSING_API_KEY" in no_key_res.warnings
    finally:
        settings.gemini_api_key = old_key


# ---------------------------------------------------------------------------
# 3. Circuit Breaker Isolation & Fail-Open Tests
# ---------------------------------------------------------------------------


def test_circuit_breaker_isolation_from_phase3_and_redis_fail_open() -> None:
    fake_redis = _FakeRedis()
    phase3_cb = CircuitBreaker(redis_client=fake_redis)  # default prefix ai:circuit_breaker
    phase4_cb = CircuitBreaker(redis_client=fake_redis, key_prefix="ai:tagging:circuit_breaker")

    req = MaterialTopicSuggestionRequest(**_sample_payload())
    calls = 0

    def failing_handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(503, json={"error": "unavailable"})

    with httpx.Client(transport=httpx.MockTransport(failing_handler)) as client:
        provider = GeminiStructuredLlmProvider(api_key="test-key", http_client=client)
        for _ in range(5):
            r = suggest_material_topics(
                req,
                provider=provider,
                circuit_breaker=phase4_cb,
                sleep_fn=lambda _: None,
                max_attempts=1,
            )
            assert r.status == "FALLBACK"

        assert calls == 5
        assert phase4_cb.is_open() is True
        # Phase 3 CircuitBreaker must NOT be tripped by Phase 4 failures
        assert phase3_cb.is_open() is False

        # 6th call skips HTTP completely
        r6 = suggest_material_topics(
            req,
            provider=provider,
            circuit_breaker=phase4_cb,
            sleep_fn=lambda _: None,
            max_attempts=1,
        )
        assert calls == 5
        assert r6.status == "FALLBACK"
        assert "CIRCUIT_BREAKER_OPEN" in r6.warnings

    # Fail-open if Redis throws connection error
    class _BrokenRedis:
        def get(self, _k: str) -> Any:
            raise ConnectionError("Redis offline")

        def incr(self, _k: str) -> int:
            raise ConnectionError("Redis offline")

        def setex(self, _k: str, _t: int, _v: str) -> None:
            raise ConnectionError("Redis offline")

        def delete(self, *_k: str) -> None:
            raise ConnectionError("Redis offline")

    broken_cb = CircuitBreaker(redis_client=_BrokenRedis(), key_prefix="ai:tagging:circuit_breaker")
    for _ in range(5):
        broken_cb.record_failure()
    assert broken_cb.is_open() is True
    broken_cb.record_success()
    assert broken_cb.is_open() is False


# ---------------------------------------------------------------------------
# 4. FastAPI Endpoint Tests (Zero DB, Zero BE/FE dependency)
# ---------------------------------------------------------------------------


def test_retry_stops_when_total_deadline_exceeded() -> None:
    req = MaterialTopicSuggestionRequest(**_sample_payload())
    now = [0.0]
    calls = 0
    sleeps: list[float] = []
    seen_timeouts: list[float | None] = []

    def fake_monotonic() -> float:
        return now[0]

    def fake_sleep(seconds: float) -> None:
        sleeps.append(seconds)
        now[0] += seconds

    def slow_timeout_handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        seen_timeouts.append(request.extensions.get("timeout", {}).get("read"))
        now[0] += 10.0  # simulate 10s elapsed per HTTP call
        return httpx.Response(503, json={"error": "slow upstream"})

    with httpx.Client(transport=httpx.MockTransport(slow_timeout_handler)) as client:
        provider = GeminiStructuredLlmProvider(api_key="test-key", http_client=client)
        res = suggest_material_topics(
            req,
            provider=provider,
            sleep_fn=fake_sleep,
            monotonic_fn=fake_monotonic,
            timeout_seconds=10.0,
            total_budget_seconds=15.0,
            max_attempts=3,
            retry_backoffs=(0.25, 0.75),
        )

    # Attempt 1 spends 10s -> sleeps 0.25s (now=10.25s, remaining=4.75s) ->
    # Attempt 2 gets call_timeout=4.75s, spends 10s (now=20.25s >= 15s) -> stops BEFORE Attempt 3!
    assert calls == 2
    assert sleeps == [0.25]
    assert seen_timeouts == [10.0, 4.75]
    assert res.status == "FALLBACK"
    assert "RETRY_BUDGET_EXCEEDED" in res.warnings


def test_circuit_breaker_redis_fail_from_start_and_mid_sequence_latch() -> None:
    # 1. Fail from start: even if underlying Redis recovers later, instance stays latched in memory mode
    class _RecoverLaterRedis:
        def __init__(self) -> None:
            self.fail = True
            self.get_calls = 0
            self.incr_calls = 0
            self.store: dict[str, str] = {}

        def get(self, key: str) -> str | None:
            self.get_calls += 1
            if self.fail:
                raise ConnectionError("Redis offline")
            return self.store.get(key)

        def incr(self, key: str) -> int:
            self.incr_calls += 1
            if self.fail:
                raise ConnectionError("Redis offline")
            val = int(self.store.get(key, "0")) + 1
            self.store[key] = str(val)
            return val

        def setex(self, key: str, _ttl: int, value: str) -> None:
            if self.fail:
                raise ConnectionError("Redis offline")
            self.store[key] = value

        def delete(self, *keys: str) -> None:
            for k in keys:
                self.store.pop(k, None)

    start_fail_redis = _RecoverLaterRedis()
    cb_start = CircuitBreaker(redis_client=start_fail_redis, key_prefix="ai:tagging:circuit_breaker")
    cb_start.record_failure()  # fails once -> latches to memory mode
    assert start_fail_redis.incr_calls == 1
    start_fail_redis.fail = False  # Redis comes back online, but cb_start must NOT oscillate back
    for _ in range(4):
        cb_start.record_failure()
    assert start_fail_redis.incr_calls == 1  # stayed in memory mode!
    assert cb_start.is_open() is True
    assert start_fail_redis.get_calls == 0

    # 2. Fail mid-sequence: 3 Redis failures, 4th fails on Redis -> latches to memory keeping count 4 -> 5th opens!
    mid_redis = _RecoverLaterRedis()
    mid_redis.fail = False
    cb_mid = CircuitBreaker(redis_client=mid_redis, key_prefix="ai:tagging:circuit_breaker")
    for _ in range(3):
        assert cb_mid.record_failure() <= 3
    assert mid_redis.incr_calls == 3

    mid_redis.fail = True
    assert cb_mid.record_failure() == 4  # latches memory mode with _mem_failures=4
    assert cb_mid.is_open() is False

    mid_redis.fail = False  # Redis recovers and still only had 3 -> must NOT flip back & report closed at failure 5!
    assert cb_mid.record_failure() == 5
    assert cb_mid.is_open() is True
    assert mid_redis.get_calls == 0


def test_fastapi_endpoint_auth_validation_responses_and_zero_db(monkeypatch: pytest.MonkeyPatch) -> None:
    # Ensure zero DB access AND zero Celery dispatch happen when calling Phase 4 endpoint
    import psycopg
    from app import worker

    def _forbid_db(*_args, **_kwargs):
        raise AssertionError("Phase 4 endpoint must never connect to PostgreSQL")

    def _forbid_celery(*_args, **_kwargs):
        raise AssertionError("Phase 4 endpoint must never dispatch Celery tasks")

    monkeypatch.setattr(psycopg, "connect", _forbid_db)
    monkeypatch.setattr(worker.analyze_job_task, "delay", _forbid_celery)

    local_cb = CircuitBreaker(redis_client=None, key_prefix="ai:tagging:test")

    def _mock_provider_ok() -> GeminiStructuredLlmProvider:
        def handler(_request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "text": json.dumps(
                                            {
                                                "suggestions": [
                                                    {
                                                        "topic_id": "T01",
                                                        "reason": "Học liệu trình bày trực tiếp nội dung phương trình bậc hai.",
                                                    }
                                                ]
                                            },
                                            ensure_ascii=False,
                                        )
                                    }
                                ]
                            }
                        }
                    ]
                },
            )

        return GeminiStructuredLlmProvider(
            api_key="test-key",
            http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        )

    app.dependency_overrides[get_tagging_circuit_breaker] = lambda: local_cb
    try:
        with TestClient(app) as client:
            # 401 invalid token
            r401 = client.post(
                "/internal/materials/suggest-topics",
                headers={"X-Service-Token": "wrong-token"},
                json=_sample_payload(),
            )
            assert r401.status_code == 401

            # 422 validation error (empty available_topics)
            bad_payload = _sample_payload()
            bad_payload["available_topics"] = []
            r422 = client.post(
                "/internal/materials/suggest-topics",
                headers={"X-Service-Token": settings.ai_internal_api_key},
                json=bad_payload,
            )
            assert r422.status_code == 422

            # 200 FALLBACK when API key missing
            old_key = settings.gemini_api_key
            settings.gemini_api_key = ""
            try:
                r_fb = client.post(
                    "/internal/materials/suggest-topics",
                    headers={"X-Service-Token": settings.ai_internal_api_key},
                    json=_sample_payload(),
                )
            finally:
                settings.gemini_api_key = old_key
            assert r_fb.status_code == 200
            fb_body = r_fb.json()
            assert fb_body["status"] == "FALLBACK"
            assert fb_body["suggestions"] == []
            assert fb_body["fallback_used"] is True

            # 200 SUGGESTED with mocked provider
            app.dependency_overrides[get_tagging_provider] = _mock_provider_ok
            r_ok = client.post(
                "/internal/materials/suggest-topics",
                headers={"X-Service-Token": settings.ai_internal_api_key},
                json=_sample_payload(),
            )
            assert r_ok.status_code == 200
            ok_body = r_ok.json()
            assert ok_body["status"] == "SUGGESTED"
            assert ok_body["fallback_used"] is False
            assert ok_body["suggestions"] == [
                {
                    "topic_id": "T01",
                    "topic_name": "Phương trình bậc hai",
                    "reason": "Học liệu trình bày trực tiếp nội dung phương trình bậc hai.",
                }
            ]

            # 200 INSUFFICIENT_INFO
            r_insuff = client.post(
                "/internal/materials/suggest-topics",
                headers={"X-Service-Token": settings.ai_internal_api_key},
                json={
                    "material_title": "Tài liệu học tập",
                    "material_description": "Mô tả đang cập nhật.",
                    "subject_name": "Toán học",
                    "available_topics": _sample_payload()["available_topics"],
                },
            )
            assert r_insuff.status_code == 200
            assert r_insuff.json()["status"] == "INSUFFICIENT_INFO"
            assert r_insuff.json()["fallback_used"] is False
    finally:
        app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# 5. Optional Live Gemini Test (NOT RUN unless GEMINI_API_KEY is configured)
# ---------------------------------------------------------------------------


@pytest.mark.live
@pytest.mark.skipif(
    not os.getenv("GEMINI_API_KEY", "").strip(),
    reason="GEMINI_API_KEY not configured; Live Gemini test NOT RUN",
)
def test_live_gemini_material_auto_tagging_optional() -> None:
    res = suggest_material_topics(MaterialTopicSuggestionRequest(**_sample_payload()))
    assert res.status in ("SUGGESTED", "NO_MATCH")
    assert res.fallback_used is False
