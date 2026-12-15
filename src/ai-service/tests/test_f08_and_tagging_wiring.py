from __future__ import annotations

from fastapi.testclient import TestClient

from app import main as main_mod
from app.config import settings
from app.llm_provider import GeminiStructuredLlmProvider


def test_f08_invalid_uuid_rejected_with_422(monkeypatch):
    dispatched: list[str] = []
    monkeypatch.setattr(main_mod.analyze_job_task, "delay", lambda jid: dispatched.append(jid))
    client = TestClient(main_mod.app)
    res = client.post(
        "/internal/jobs/analyze",
        headers={"X-Service-Token": settings.ai_internal_api_key},
        json={"job_id": "not-a-uuid"},
    )
    assert res.status_code == 422
    assert dispatched == []


def test_f08_missing_job_returns_404_and_does_not_enqueue(monkeypatch):
    dispatched: list[str] = []
    monkeypatch.setattr(main_mod, "_job_exists", lambda _jid: False)
    monkeypatch.setattr(main_mod.analyze_job_task, "delay", lambda jid: dispatched.append(jid))
    client = TestClient(main_mod.app)
    res = client.post(
        "/internal/jobs/analyze",
        headers={"X-Service-Token": settings.ai_internal_api_key},
        json={"job_id": "00000000-0000-0000-0000-000000000999"},
    )
    assert res.status_code == 404
    assert dispatched == []


def test_f08_existing_job_enqueues_with_202(monkeypatch):
    dispatched: list[str] = []
    valid_id = "00000000-0000-0000-0000-000000000777"
    monkeypatch.setattr(main_mod, "_job_exists", lambda _jid: True)
    monkeypatch.setattr(main_mod.analyze_job_task, "delay", lambda jid: dispatched.append(jid))
    client = TestClient(main_mod.app)
    res = client.post(
        "/internal/jobs/analyze",
        headers={"X-Service-Token": settings.ai_internal_api_key},
        json={"job_id": valid_id},
    )
    assert res.status_code == 202
    assert dispatched == [valid_id]


def test_cs01_get_tagging_provider_respects_api_key(monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "")
    assert main_mod.get_tagging_provider() is None

    monkeypatch.setattr(settings, "gemini_api_key", "test-key-123")
    provider = main_mod.get_tagging_provider()
    assert isinstance(provider, GeminiStructuredLlmProvider)


def test_f05_ai_service_production_guard(monkeypatch):
    import pytest

    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setattr(settings, "ai_internal_api_key", "dev_internal_ai_key")
    with pytest.raises(RuntimeError, match="AI_INTERNAL_API_KEY"):
        main_mod.validate_production_security()

    monkeypatch.setattr(settings, "ai_internal_api_key", "strong-prod-internal-key")
    main_mod.validate_production_security()

