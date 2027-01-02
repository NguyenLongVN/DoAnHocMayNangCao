from __future__ import annotations

import logging
import os
import uuid

import redis
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.config import settings
from app.llm_provider import CircuitBreaker, GeminiStructuredLlmProvider
from app.question_import import (
    ImportExtractRequest,
    ImportExtractResponse,
    extract_questions_with_ai,
)
from app.tagging import (
    MaterialTopicSuggestionRequest,
    MaterialTopicSuggestionResponse,
    StructuredJsonLlmProtocol,
    suggest_material_topics,
)
from app.worker import _SessionLocal, analyze_job_task

logger = logging.getLogger(__name__)


def validate_production_security() -> None:
    if os.getenv("APP_ENV", "").strip().lower() != "production":
        return
    if settings.ai_internal_api_key.strip() in ("", "dev_internal_ai_key"):
        raise RuntimeError("SECURITY: AI_INTERNAL_API_KEY must be a non-placeholder secret in production.")


validate_production_security()

app = FastAPI(title="AiClassroom AI Service", version="1.0.0")


def _create_tagging_redis_client() -> redis.Redis | None:
    try:
        return redis.Redis.from_url(
            settings.redis_url,
            decode_responses=True,
            socket_connect_timeout=0.5,
            socket_timeout=0.5,
        )
    except Exception as exc:
        logger.warning("Tagging Redis client init failed; using memory breaker: %s", type(exc).__name__)
        return None


_tagging_circuit_breaker = CircuitBreaker(
    redis_client=_create_tagging_redis_client(),
    key_prefix="ai:tagging:circuit_breaker",
)
_import_circuit_breaker = CircuitBreaker(
    redis_client=_create_tagging_redis_client(),
    key_prefix="ai:question_import:circuit_breaker",
)


def verify_internal_service_token(
    x_service_token: str = Header(default="", alias="X-Service-Token"),
) -> None:
    if x_service_token != settings.ai_internal_api_key:
        raise HTTPException(status_code=401, detail="Invalid X-Service-Token")


def get_tagging_circuit_breaker() -> CircuitBreaker:
    return _tagging_circuit_breaker


def get_import_circuit_breaker() -> CircuitBreaker:
    return _import_circuit_breaker


def get_tagging_provider() -> StructuredJsonLlmProtocol | None:
    if settings.gemini_api_key.strip():
        return GeminiStructuredLlmProvider()
    return None


def _job_exists(job_id: str) -> bool | None:
    try:
        with _SessionLocal() as db:
            row = db.execute(
                text("SELECT 1 FROM ai_analysis_jobs WHERE id = :jid"),
                {"jid": job_id},
            ).first()
            return row is not None
    except SQLAlchemyError as exc:
        logger.warning("Job existence check skipped due to DB error: %s", type(exc).__name__)
        return None


class AnalyzeJobRequest(BaseModel):
    job_id: str


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "ai-service"}


@app.post("/internal/jobs/analyze", status_code=202, dependencies=[Depends(verify_internal_service_token)])
def enqueue_analyze_job(body: AnalyzeJobRequest) -> dict[str, str]:
    try:
        uuid.UUID(body.job_id)
    except ValueError:
        raise HTTPException(status_code=422, detail="job_id must be a valid UUID")

    exists = _job_exists(body.job_id)
    if exists is False:
        raise HTTPException(status_code=404, detail="AI analysis job not found")

    analyze_job_task.delay(body.job_id)
    return {"status": "accepted", "job_id": body.job_id}


@app.post(
    "/internal/materials/suggest-topics",
    status_code=200,
    response_model=MaterialTopicSuggestionResponse,
    dependencies=[Depends(verify_internal_service_token)],
)
def suggest_topics_for_material(
    body: MaterialTopicSuggestionRequest,
    provider: StructuredJsonLlmProtocol | None = Depends(get_tagging_provider),
    circuit_breaker: CircuitBreaker = Depends(get_tagging_circuit_breaker),
) -> MaterialTopicSuggestionResponse:
    """Internal synchronous Phase 4 endpoint: suggests topics from material metadata only (zero DB writes)."""
    return suggest_material_topics(
        body,
        provider=provider,
        circuit_breaker=circuit_breaker,
    )


@app.post(
    "/internal/questions/import-extract",
    status_code=200,
    response_model=ImportExtractResponse,
    dependencies=[Depends(verify_internal_service_token)],
)
def extract_questions_endpoint(
    body: ImportExtractRequest,
    provider: StructuredJsonLlmProtocol | None = Depends(get_tagging_provider),
    circuit_breaker: CircuitBreaker = Depends(get_import_circuit_breaker),
) -> ImportExtractResponse:
    """Internal synchronous endpoint: extracts structured questions from document text or scanned PDF via Gemini."""
    return extract_questions_with_ai(
        body,
        provider=provider,  # type: ignore[arg-type]
        circuit_breaker=circuit_breaker,
    )
