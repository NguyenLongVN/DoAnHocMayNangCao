from __future__ import annotations

import json
import logging
import re
import time
from abc import ABC, abstractmethod
from typing import Any, Callable, Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from app.anonymizer import strip_pii
from app.config import settings
from app.llm_schemas import (
    AiPathOutputSchema,
    LearningPathRecommendation,
    LearningRecommendation,
    PathStepSchema,
    WeaknessSchema,
    _strip_non_empty,
    build_gemini_response_schema,
)

logger = logging.getLogger(__name__)

_VN_DIACRITIC_RE = re.compile(
    r"[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ"
    r"ÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ]"
)
_WORD_RE = re.compile(r"[A-Za-zÀ-ỹ]+")
_TECH_ALLOWLIST = {
    "python", "sql", "html", "css", "js", "ts", "javascript", "typescript",
    "ai", "bkt", "dag", "api", "http", "https", "json", "redis", "docker",
    "fastapi", "celery", "postgresql", "psycopg", "gap", "shaky", "strong",
    "mastery", "confidence", "trend", "quiz", "ok",
    "oop", "mvc", "crud", "dom", "cpu", "ram", "dna", "rna", "atp", "delta", "vector",
}
_VN_PURE_UNACCENTED = {
    "em", "anh", "cho", "trong", "khi", "hay", "sau", "nay", "qua", "xem",
    "theo", "nhau", "nhanh", "chung", "rieng", "hai", "ba", "bon", "nam",
}
_ENGLISH_FUNCTION_WORDS = {
    "the", "and", "or", "but", "for", "with", "about", "from", "into", "onto",
    "this", "that", "these", "those", "should", "must", "could", "would", "can",
    "will", "need", "needs", "student", "students", "you", "your", "they", "their",
    "review", "practice", "more", "less", "learn", "study", "lesson", "lessons",
    "chapter", "topic", "topics", "fraction", "fractions", "equation", "learning",
    "objective", "assessment", "weakness", "knowledge", "mastery", "understand",
    "complete", "foundation", "before", "after", "focus", "improve", "because",
    "therefore", "is", "are", "was", "were", "be", "to", "of", "in", "on", "at",
    "by", "as", "an",
}
_WEAKNESS_ASSERTION_PATTERNS = (
    "yếu kiến thức",
    "chưa nắm",
    "hổng kiến thức",
    "lỗ hổng",
    "mất gốc",
    "thiếu nền tảng",
    "chưa biết",
    "không hiểu",
    "weak knowledge",
    "knowledge gap",
)
_INSUFFICIENT_ACK_PATTERNS = (
    "chưa đủ dữ liệu",
    "thiếu dữ liệu",
    "thu thập thêm",
    "đánh giá bổ sung",
    "khảo sát thêm",
    "bài kiểm tra chẩn đoán",
)


def _sanitize_diagnostic_text(msg: str, known_names: list[str] | None = None) -> str:
    """Strip PII and any accidental API-key/token substrings before logging diagnostics."""
    cleaned = strip_pii(msg or "", known_names)
    cleaned = re.sub(r"AIza[0-9A-Za-z_\-]{10,}|AQ\.[0-9A-Za-z._\-]{10,}", "[REDACTED_KEY]", cleaned)
    cleaned = re.sub(r"(?i)(bearer\s+|x-goog-api-key[:=]\s*|x-service-token[:=]\s*)\S+", r"\1[REDACTED]", cleaned)
    return cleaned[:300]


def _strip_allowed_entities(text: str, allowed_entities: list[str] | None) -> str:
    """Remove verbatim input entity names (subject, topic names, material titles) from prose before language checks."""
    if not allowed_entities:
        return text
    cleaned = text
    unique_entities = sorted({e.strip() for e in allowed_entities if e and e.strip()}, key=len, reverse=True)
    for ent in unique_entities:
        if len(ent) < 2:
            continue
        cleaned = re.sub(re.escape(ent), " ", cleaned, flags=re.IGNORECASE)
    if any("topic" in ent.lower() for ent in unique_entities):
        cleaned = re.sub(r"\bTopic\s+\d+\b", " ", cleaned, flags=re.IGNORECASE)
    return cleaned


def _has_natural_vietnamese_prose(text: str, allowed_entities: list[str] | None = None) -> bool:
    """
    Validate deterministically that educational prose is natural Vietnamese (not English or Viet-Eng mix).
    Strips UUIDs, numeric/math expressions, allowlisted technical terms, and verbatim input entity names before ratio checks.
    """
    if not text or not text.strip():
        return False
    cleaned = _strip_allowed_entities(text, allowed_entities)
    cleaned = re.sub(
        r"[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}|INSUFFICIENT_DATA|HTML/CSS|C\+\+|C#|mastery\s*[=<>≥≤]\s*[0-9.]+|confidence\s*[=<>≥≤]\s*[0-9.]+",
        " ",
        cleaned,
    )
    # Strip standalone math variables adjacent to math operators (e.g. "x + 2 = 5")
    cleaned = re.sub(r"(?:(?<=^)|(?<=[\s(]))[a-zA-Z]\s*(?=[+\-*/=<>^])|(?<=[+\-*/=<>^])\s*[a-zA-Z](?=$|[\s).,])", " ", cleaned)
    words = _WORD_RE.findall(cleaned)
    if not words:
        return False

    non_tech_words = [w for w in words if w.lower() not in _TECH_ALLOWLIST]
    if not non_tech_words:
        return False

    vn_words = [w for w in non_tech_words if _VN_DIACRITIC_RE.search(w)]
    if not vn_words:
        return False

    en_stop_hits = [w for w in non_tech_words if w.lower() in _ENGLISH_FUNCTION_WORDS]
    unknown_ascii = [
        w
        for w in non_tech_words
        if not _VN_DIACRITIC_RE.search(w) and w.lower() not in _VN_PURE_UNACCENTED
    ]

    if len(en_stop_hits) >= 2:
        return False
    if len(en_stop_hits) >= 1 and len(unknown_ascii) >= 2:
        return False
    if len(unknown_ascii) >= 2 and (len(vn_words) / len(non_tech_words)) < 0.65:
        return False
    if len(vn_words) == 1 and len(non_tech_words) >= 3 and len(unknown_ascii) >= 2:
        return False
    return True


def validate_vietnamese_recommendation(
    rec: LearningPathRecommendation,
    allowed_entities: list[str] | None = None,
) -> list[str]:
    errors: list[str] = []
    if not _has_natural_vietnamese_prose(rec.summary, allowed_entities=allowed_entities):
        errors.append("summary is not valid Vietnamese educational prose.")
    for item in rec.recommendations:
        for field_name, val in (
            ("learning_objective", item.learning_objective),
            ("explanation", item.explanation),
            ("completion_criteria", item.completion_criteria),
            ("suggested_assessment", item.suggested_assessment),
        ):
            if not _has_natural_vietnamese_prose(val, allowed_entities=allowed_entities):
                errors.append(f"{field_name} for topic {item.topic_id} is not written in natural Vietnamese.")
        for act_idx, act in enumerate(item.recommended_activities, start=1):
            if not _has_natural_vietnamese_prose(act, allowed_entities=allowed_entities):
                errors.append(
                    f"recommended_activities[{act_idx}] for topic {item.topic_id} is not written in natural Vietnamese."
                )
    for note in rec.insufficient_data_notes:
        if note.strip() and not _has_natural_vietnamese_prose(note, allowed_entities=allowed_entities):
            errors.append("insufficient_data_notes contains non-Vietnamese text.")
    return errors


def validate_insufficient_data_rules(
    rec: LearningPathRecommendation,
    insufficient_topic_ids: set[str],
    topic_names: dict[str, str] | None = None,
) -> list[str]:
    errors: list[str] = []
    for item in rec.recommendations:
        if item.topic_id not in insufficient_topic_ids:
            continue
        if item.recommendation_type == "REMEDIAL_GAP":
            errors.append(
                f"INSUFFICIENT_DATA topic {item.topic_id} must not be classified as REMEDIAL_GAP."
            )
        combined = " ".join([item.learning_objective, item.explanation, item.completion_criteria]).lower()
        for bad in _WEAKNESS_ASSERTION_PATTERNS:
            if bad in combined:
                errors.append(
                    f"INSUFFICIENT_DATA topic {item.topic_id} must not assert student weakness ('{bad}')."
                )
        if not any(ack in combined for ack in _INSUFFICIENT_ACK_PATTERNS):
            errors.append(
                f"INSUFFICIENT_DATA topic {item.topic_id} must explicitly state insufficient evidence / additional assessment."
            )
    if insufficient_topic_ids and topic_names:
        for tid in insufficient_topic_ids:
            tname = (topic_names.get(tid) or "").lower()
            if not tname or len(tname) < 3:
                continue
            for note in rec.insufficient_data_notes:
                low = note.lower()
                if tname in low and any(bad in low for bad in _WEAKNESS_ASSERTION_PATTERNS):
                    errors.append(f"insufficient_data_notes asserts weakness for INSUFFICIENT_DATA topic {tid}.")
    return errors


class LlmProvider(ABC):
    @abstractmethod
    def generate_learning_path(
        self,
        anonymized_input: dict[str, Any],
        validation_feedback: str | None = None,
    ) -> str:
        """Returns raw JSON string conforming to expected schema."""


class DeterministicRuleLlmProvider(LlmProvider):
    def generate_learning_path(
        self,
        anonymized_input: dict[str, Any],
        validation_feedback: str | None = None,
    ) -> str:
        if "root_gap_analysis" in anonymized_input or "recommended_learning_order" in anonymized_input:
            return build_phase3_fallback_recommendation(anonymized_input).model_dump_json()
        return build_rule_based_path(anonymized_input).model_dump_json()


class GeminiApiError(RuntimeError):
    """Structured Gemini provider exception preserving RuntimeError compatibility."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        retryable: bool = True,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.retryable = retryable


class GeminiStructuredLlmProvider(LlmProvider):
    """
    Google Gemini REST Structured Output client (`responseMimeType=application/json`).
    Never embeds API key in URLs or logs, and enforces configured timeout/model.
    """

    def __init__(
        self,
        api_key: str | None = None,
        model: str | None = None,
        base_url: str | None = None,
        timeout_seconds: float | None = None,
        temperature: float | None = None,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._api_key = (settings.gemini_api_key if api_key is None else api_key).strip()
        self._model = (settings.gemini_model if model is None else model).strip()
        self._base_url = (settings.gemini_api_base_url if base_url is None else base_url).rstrip("/")
        self._timeout = float(settings.gemini_timeout_seconds if timeout_seconds is None else timeout_seconds)
        self._temperature = float(settings.gemini_temperature if temperature is None else temperature)
        self._client = http_client

    def build_structured_payload(
        self,
        system_instruction: str,
        user_payload: dict[str, Any],
        response_schema: dict[str, Any],
        extra_parts: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        user_parts: list[dict[str, Any]] = [*(extra_parts or []), {"text": json.dumps(user_payload, ensure_ascii=False)}]
        return {
            "systemInstruction": {"parts": [{"text": system_instruction}]},
            "contents": [
                {
                    "role": "user",
                    "parts": user_parts,
                }
            ],
            "generationConfig": {
                "temperature": self._temperature,
                "responseMimeType": "application/json",
                "responseJsonSchema": response_schema,
            },
        }

    def generate_structured_json(
        self,
        system_instruction: str,
        user_payload: dict[str, Any],
        response_schema: dict[str, Any],
        *,
        timeout_seconds: float | None = None,
        extra_parts: list[dict[str, Any]] | None = None,
    ) -> str:
        if not self._api_key:
            raise GeminiApiError("Gemini API key is not configured.", retryable=False)

        effective_timeout = float(self._timeout if timeout_seconds is None else timeout_seconds)
        url = f"{self._base_url}/models/{self._model}:generateContent"
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": self._api_key,
        }
        payload = self.build_structured_payload(
            system_instruction,
            user_payload,
            response_schema,
            extra_parts=extra_parts,
        )

        owns_client = self._client is None
        client = self._client or httpx.Client(timeout=effective_timeout)
        try:
            resp = client.post(url, headers=headers, json=payload, timeout=effective_timeout)
        except httpx.TimeoutException as exc:
            logger.warning("Gemini API timeout after %.1fs (model=%s).", effective_timeout, self._model)
            raise GeminiApiError(f"Gemini request timed out after {effective_timeout}s", retryable=True) from exc
        except httpx.HTTPError as exc:
            logger.warning("Gemini HTTP transport error (model=%s): %s", self._model, type(exc).__name__)
            raise GeminiApiError(f"Gemini transport failure: {type(exc).__name__}", retryable=True) from exc
        finally:
            if owns_client:
                client.close()

        if resp.status_code == 429:
            logger.warning("Gemini rate limit HTTP 429 (model=%s).", self._model)
            raise GeminiApiError("Gemini rate limit exceeded (HTTP 429)", status_code=429, retryable=True)
        if resp.status_code in (400, 401, 403):
            logger.warning("Gemini API returned non-retryable HTTP %s (model=%s).", resp.status_code, self._model)
            raise GeminiApiError(
                f"Gemini API HTTP {resp.status_code}",
                status_code=resp.status_code,
                retryable=False,
            )
        if resp.status_code >= 400:
            logger.warning("Gemini API returned HTTP %s (model=%s).", resp.status_code, self._model)
            raise GeminiApiError(
                f"Gemini API HTTP {resp.status_code}",
                status_code=resp.status_code,
                retryable=(resp.status_code >= 500),
            )

        try:
            body = resp.json()
            candidates = body.get("candidates") or []
            parts = candidates[0]["content"]["parts"]
            text_out = parts[0]["text"]
            if not isinstance(text_out, str) or not text_out.strip():
                raise ValueError("Empty Gemini candidate text.")
            return text_out
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise GeminiApiError("Invalid Gemini response envelope.", retryable=True) from exc

    def build_request_payload(
        self,
        anonymized_input: dict[str, Any],
        validation_feedback: str | None = None,
    ) -> dict[str, Any]:
        system_instruction = (
            "Bạn là trợ lý sư phạm AI cho nền tảng Smart Classroom. "
            "NHIỆM VỤ: Chỉ giải thích lỗ hổng kiến thức dựa trên dữ liệu BKT và Knowledge DAG đã cung cấp, "
            "đề xuất mục tiêu, hoạt động học tập và cách đánh giá lại bằng TIẾNG VIỆT tự nhiên.\n"
            "QUY TẮC BẮT BUỘC:\n"
            "1. Toàn bộ nội dung văn bản (summary, strengths, learning_objective, explanation, "
            "recommended_activities, completion_criteria, suggested_assessment, insufficient_data_notes) PHẢI viết bằng tiếng Việt; KHÔNG trả lời bằng tiếng Anh.\n"
            "2. Giữ nguyên topic_id, material_id, set_id từ dữ liệu đầu vào; tuyệt đối KHÔNG tự bịa ID mới.\n"
            "3. Không tính lại mastery, confidence hoặc bkt_state; không tự thay đổi hay đảo ngược thứ tự tiên quyết trong recommended_learning_order.\n"
            "4. Với chủ đề INSUFFICIENT_DATA, tuyệt đối KHÔNG khẳng định học sinh yếu hay chưa nắm kiến thức; chỉ ghi rõ cần thu thập thêm dữ liệu / đánh giá bổ sung.\n"
            "5. Trả về đúng JSON theo schema, không thêm trường ngoài schema, set fallback_used = false."
        )
        user_payload: dict[str, Any] = {"context": anonymized_input}
        if validation_feedback:
            user_payload["validation_feedback_from_previous_attempt"] = validation_feedback

        return self.build_structured_payload(system_instruction, user_payload, build_gemini_response_schema())

    def generate_learning_path(
        self,
        anonymized_input: dict[str, Any],
        validation_feedback: str | None = None,
    ) -> str:
        payload = self.build_request_payload(anonymized_input, validation_feedback)
        user_payload = json.loads(payload["contents"][0]["parts"][0]["text"])
        system_instruction = payload["systemInstruction"]["parts"][0]["text"]
        response_schema = payload["generationConfig"]["responseJsonSchema"]
        return self.generate_structured_json(system_instruction, user_payload, response_schema)


class CircuitBreaker:
    """Opens for 5 minutes (300s) after 5 consecutive LLM job failures."""

    FAILURE_THRESHOLD = 5
    OPEN_TTL_SECONDS = 300

    def __init__(self, redis_client=None, key_prefix: str = "ai:circuit_breaker") -> None:
        self._redis = redis_client
        self._use_memory_mode = redis_client is None
        self._key_prefix = key_prefix.rstrip(":")
        self._failures_key = f"{self._key_prefix}:failures"
        self._open_key = f"{self._key_prefix}:open"
        self._mem_failures = 0
        self._mem_open_until = 0.0

    def is_open(self) -> bool:
        if not self._use_memory_mode and self._redis is not None:
            try:
                return bool(self._redis.get(self._open_key))
            except Exception as exc:
                self._use_memory_mode = True
                logger.warning("CircuitBreaker Redis read failed; latching memory mode (%s): %s", self._key_prefix, type(exc).__name__)
        return time.monotonic() < self._mem_open_until

    def record_success(self) -> None:
        self._mem_failures = 0
        self._mem_open_until = 0.0
        if not self._use_memory_mode and self._redis is not None:
            try:
                self._redis.delete(self._failures_key, self._open_key)
            except Exception as exc:
                self._use_memory_mode = True
                logger.warning("CircuitBreaker Redis reset failed; latching memory mode (%s): %s", self._key_prefix, type(exc).__name__)

    def record_failure(self) -> int:
        self._mem_failures += 1
        if self._mem_failures >= self.FAILURE_THRESHOLD:
            self._mem_open_until = time.monotonic() + self.OPEN_TTL_SECONDS
        if not self._use_memory_mode and self._redis is not None:
            try:
                fails = int(self._redis.incr(self._failures_key))
                if fails >= self.FAILURE_THRESHOLD:
                    self._redis.setex(self._open_key, self.OPEN_TTL_SECONDS, "1")
                return fails
            except Exception as exc:
                self._use_memory_mode = True
                logger.warning("CircuitBreaker Redis write failed; latching memory mode (%s): %s", self._key_prefix, type(exc).__name__)
        return self._mem_failures


def build_rule_based_path(
    anonymized_input: dict[str, Any],
    topo_order: list[str] | None = None,
) -> AiPathOutputSchema:
    topics = anonymized_input.get("topics", [])
    topic_map = {t["topic_id"]: t for t in topics}
    materials_by_topic: dict[str, list[str]] = {}
    for m in anonymized_input.get("available_materials", []):
        for tid in m.get("topic_ids", []):
            materials_by_topic.setdefault(tid, []).append(m["material_id"])

    practice_by_topic: dict[str, list[str]] = {}
    for p in anonymized_input.get("practice_pool", []):
        practice_by_topic.setdefault(p["topic_id"], []).append(p["set_id"])

    ordered_ids = topo_order or [
        t["topic_id"]
        for t in topics
        if t.get("status") in ("GAP", "SHAKY", "INSUFFICIENT_DATA")
    ]
    if not ordered_ids and topics:
        ordered_ids = [topics[0]["topic_id"]]

    strengths = [
        f"Nắm tốt chủ đề {t['name']} (mastery={t['mastery']})"
        for t in topics
        if t.get("status") == "STRONG"
    ]
    weaknesses: list[WeaknessSchema] = []
    steps: list[PathStepSchema] = []

    for idx, tid in enumerate(ordered_ids, start=1):
        t = topic_map.get(tid, {"name": tid, "status": "GAP", "mastery": 0.0, "top_errors": []})
        status = t.get("status", "GAP")
        step_type: Literal["ADD", "REINFORCE"] = "ADD" if status in ("GAP", "INSUFFICIENT_DATA") else "REINFORCE"
        if status in ("GAP", "SHAKY"):
            weaknesses.append(
                WeaknessSchema(
                    topic_id=tid,
                    explanation=f"Chủ đề {t['name']} đang ở mức {status} (mastery={t.get('mastery', 0)}).",
                    common_mistakes=list(t.get("top_errors", [])),
                )
            )
        reason = (
            f"Chủ đề {t['name']} chưa đủ dữ liệu đánh giá; đề xuất làm bài kiểm tra chẩn đoán bổ sung."
            if status == "INSUFFICIENT_DATA"
            else f"Ôn tập & luyện tập {t['name']} ({status}, mastery={t.get('mastery', 0)})."
        )
        steps.append(
            PathStepSchema(
                order=idx,
                type=step_type,
                topic_id=tid,
                reason=reason,
                material_ids=materials_by_topic.get(tid, []),
                practice_set_ids=practice_by_topic.get(tid, []),
                estimated_minutes=25 if step_type == "ADD" else 15,
            )
        )

    return AiPathOutputSchema(
        summary="Lộ trình cá nhân hóa ưu tiên lấp lỗ hổng nền tảng theo thứ tự tiên quyết.",
        strengths=strengths,
        weaknesses=weaknesses,
        path=steps,
    )


def build_phase3_fallback_recommendation(
    anonymized_input: dict[str, Any],
    topo_order: list[str] | None = None,
    *,
    fallback_used: bool = True,
    maintenance_only: bool = False,
) -> LearningPathRecommendation:
    """Deterministic Vietnamese recommendation builder grounded in BKT + Root Gap Analysis + DAG order."""
    topics = anonymized_input.get("topics", [])
    topic_map = {t["topic_id"]: t for t in topics}
    rga = anonymized_input.get("root_gap_analysis") or {}
    root_gap_map = {g["topic_id"]: g for g in rga.get("root_gaps", [])}
    down_gap_map = {d["topic_id"]: d for d in rga.get("downstream_gaps", [])}
    insufficient_list = rga.get("insufficient_data_topics", [])

    materials_by_topic: dict[str, list[str]] = {}
    for m in anonymized_input.get("available_materials", []):
        for tid in m.get("topic_ids", []):
            materials_by_topic.setdefault(tid, []).append(m["material_id"])

    practice_by_topic: dict[str, list[str]] = {}
    for p in anonymized_input.get("practice_pool", []):
        practice_by_topic.setdefault(p["topic_id"], []).append(p["set_id"])

    ordered_ids = list(
        topo_order
        or anonymized_input.get("recommended_learning_order")
        or [t["topic_id"] for t in topics if t.get("status") in ("GAP", "SHAKY")]
    )
    if not ordered_ids:
        ordered_ids = [t["topic_id"] for t in topics if t.get("status") == "INSUFFICIENT_DATA"][:3]
    if not ordered_ids and topics:
        ordered_ids = [t["topic_id"] for t in topics[:3]] if maintenance_only else [topics[0]["topic_id"]]

    strengths = [
        f"Đã nắm vững chủ đề {t['name']} (mức độ nắm vững {round(float(t['mastery']) * 100)}%, độ tin cậy {round(float(t['confidence']) * 100)}%)."
        for t in topics
        if t.get("status") == "STRONG"
    ]
    insufficient_notes = [
        f"Chủ đề {t.get('name', t.get('topic_name', ''))} chưa đủ dữ liệu quan sát (độ tin cậy {round(float(t.get('confidence', t.get('confidence_level', 0))) * 100)}%); cần thực hiện thêm bài đánh giá để xác định năng lực."
        for t in (insufficient_list if insufficient_list else [x for x in topics if x.get("status") == "INSUFFICIENT_DATA"])
    ]

    recs: list[LearningRecommendation] = []
    for tid in ordered_ids:
        t = topic_map.get(tid, {"name": tid, "status": "GAP", "mastery": 0.25, "confidence": 0.0})
        t_name = t.get("name", tid)
        status = t.get("status", "GAP")
        mats = materials_by_topic.get(tid, [])
        pracs = practice_by_topic.get(tid, [])
        m_pct = round(float(t.get("mastery", 0)) * 100)
        c_pct = round(float(t.get("confidence", 0)) * 100)

        if status == "INSUFFICIENT_DATA":
            recs.append(
                LearningRecommendation(
                    topic_id=tid,
                    recommendation_type="DIAGNOSTIC_ASSESSMENT",
                    learning_objective=f"Thu thập thêm dữ liệu đánh giá năng lực cho chủ đề {t_name}.",
                    explanation=(
                        f"Chủ đề {t_name} hiện chưa đủ dữ liệu đánh giá (độ tin cậy {c_pct}%), "
                        "nên chưa thể kết luận lỗ hổng kiến thức và cần làm thêm câu hỏi chẩn đoán."
                    ),
                    recommended_activities=[
                        f"Hoàn thành bài kiểm tra chẩn đoán ngắn về chủ đề {t_name}.",
                        f"Xem lướt học liệu giới thiệu của chủ đề {t_name} nếu cần nhớ lại khái niệm.",
                    ],
                    estimated_difficulty="BASIC",
                    completion_criteria=f"Hoàn thành ít nhất 3 câu hỏi đa dạng về {t_name} để đạt độ tin cậy tối thiểu 30%.",
                    suggested_assessment=f"Làm 1 bài luyện tập ngắn (3–5 câu cơ bản) cho chủ đề {t_name}.",
                    estimated_minutes=15,
                    material_ids=mats,
                    practice_set_ids=pracs,
                )
            )
            continue

        if status == "STRONG":
            recs.append(
                LearningRecommendation(
                    topic_id=tid,
                    recommendation_type="MAINTENANCE",
                    learning_objective=f"Duy trì mức thành thạo và mở rộng vận dụng cho chủ đề {t_name}.",
                    explanation=(
                        f"Chủ đề {t_name} đã đạt mức nắm vững tốt ({m_pct}%, độ tin cậy {c_pct}%); "
                        "chỉ cần ôn tập duy trì định kỳ để tránh suy giảm ghi nhớ."
                    ),
                    recommended_activities=[
                        f"Luyện tập thêm bài toán vận dụng nâng cao của chủ đề {t_name}.",
                        f"Ôn nhanh trọng tâm chủ đề {t_name} theo chu kỳ hàng tuần.",
                    ],
                    estimated_difficulty="ADVANCED",
                    completion_criteria=f"Duy trì mức độ nắm vững từ 80% trở lên qua các lần kiểm tra định kỳ ở chủ đề {t_name}.",
                    suggested_assessment=f"Thực hiện 1 lượt ôn tập nhanh (3 câu nâng cao) cho chủ đề {t_name}.",
                    estimated_minutes=15,
                    material_ids=mats,
                    practice_set_ids=pracs,
                )
            )
            continue

        if tid in root_gap_map:
            explanation = root_gap_map[tid].get("reason") or (
                f"Chủ đề {t_name} là kiến thức nền tảng đang còn yếu (mức độ nắm vững {m_pct}%, độ tin cậy {c_pct}%), cần ưu tiên củng cố trước."
            )
        elif tid in down_gap_map:
            explanation = down_gap_map[tid].get("reason") or (
                f"Chủ đề {t_name} đang chưa vững ({m_pct}%) và chịu ảnh hưởng từ kiến thức tiên quyết."
            )
        else:
            explanation = (
                f"Chủ đề {t_name} đang ở mức chưa vững ({m_pct}%, độ tin cậy {c_pct}%), cần luyện tập thêm để đạt mức thành thạo."
            )

        rec_type: Literal["REMEDIAL_GAP", "REINFORCE_SHAKY", "DIAGNOSTIC_ASSESSMENT", "MAINTENANCE"] = (
            "REMEDIAL_GAP" if status == "GAP" else "REINFORCE_SHAKY"
        )
        difficulty: Literal["BASIC", "INTERMEDIATE", "ADVANCED"] = (
            "BASIC" if status == "GAP" else "INTERMEDIATE"
        )
        recs.append(
            LearningRecommendation(
                topic_id=tid,
                recommendation_type=rec_type,
                learning_objective=f"Củng cố và nắm vững kiến thức trọng tâm của chủ đề {t_name}.",
                explanation=explanation[:600],
                recommended_activities=[
                    f"Ôn lại lý thuyết cốt lõi và ví dụ mẫu của chủ đề {t_name}.",
                    f"Làm bài tập thực hành có hướng dẫn cho chủ đề {t_name}.",
                ],
                estimated_difficulty=difficulty,
                completion_criteria=f"Đạt từ 80% số câu trả lời đúng và duy trì mastery ≥ 0.80 ở chủ đề {t_name}.",
                suggested_assessment=f"Thực hiện bài kiểm tra củng cố 5 câu cho chủ đề {t_name}.",
                estimated_minutes=25 if rec_type == "REMEDIAL_GAP" else 15,
                material_ids=mats,
                practice_set_ids=pracs,
            )
        )

    graph_status = rga.get("graph_validation_status", "VALID")
    if all(r.recommendation_type == "MAINTENANCE" for r in recs):
        summary = "Học sinh đã nắm vững toàn bộ các chủ đề hiện tại; đề xuất hoạt động duy trì kiến thức và luyện tập nâng cao định kỳ."
    elif root_gap_map:
        summary = (
            f"Lộ trình học tập cá nhân hóa ưu tiên khắc phục {len(root_gap_map)} lỗ hổng gốc rễ "
            f"và củng cố {len(down_gap_map)} chủ đề kế tiếp theo thứ tự tiên quyết."
        )
    elif all(r.recommendation_type == "DIAGNOSTIC_ASSESSMENT" for r in recs):
        summary = "Đề xuất đánh giá bổ sung do dữ liệu học tập hiện tại chưa đủ độ tin cậy để kết luận lỗ hổng."
    else:
        summary = "Lộ trình ôn tập và củng cố kiến thức cá nhân hóa theo năng lực BKT hiện tại."

    if graph_status not in ("VALID", "EMPTY"):
        summary = f"Lộ trình học tập cá nhân hóa (lưu ý đồ thị tiên quyết {graph_status})."

    return LearningPathRecommendation(
        summary=summary[:600],
        strengths=strengths,
        recommendations=recs,
        insufficient_data_notes=insufficient_notes,
        fallback_used=fallback_used,
    )


def recommendation_to_ai_path_output(
    rec: LearningPathRecommendation,
    topic_status_map: dict[str, str],
) -> AiPathOutputSchema:
    weaknesses: list[WeaknessSchema] = []
    steps: list[PathStepSchema] = []
    for idx, item in enumerate(rec.recommendations, start=1):
        status = topic_status_map.get(item.topic_id, "GAP")
        step_type: Literal["ADD", "REINFORCE"] = (
            "REINFORCE"
            if item.recommendation_type in ("REINFORCE_SHAKY", "MAINTENANCE") or status in ("SHAKY", "STRONG")
            else "ADD"
        )
        if item.recommendation_type != "DIAGNOSTIC_ASSESSMENT" and status in ("GAP", "SHAKY"):
            weaknesses.append(
                WeaknessSchema(
                    topic_id=item.topic_id,
                    explanation=item.explanation[:600],
                    common_mistakes=[item.learning_objective],
                )
            )
        combined_reason = f"{item.learning_objective} — {item.explanation}".strip()
        steps.append(
            PathStepSchema(
                order=idx,
                type=step_type,
                topic_id=item.topic_id,
                reason=combined_reason[:600],
                material_ids=list(item.material_ids),
                practice_set_ids=list(item.practice_set_ids),
                estimated_minutes=item.estimated_minutes,
            )
        )

    return AiPathOutputSchema(
        summary=rec.summary[:600],
        strengths=list(rec.strengths),
        weaknesses=weaknesses,
        path=steps,
    )


def generate_validated_path_with_retry(
    anonymized_input: dict[str, Any],
    provider: LlmProvider,
    valid_topic_ids: set[str],
    valid_material_ids: set[str],
    valid_practice_set_ids: set[str],
    topo_order: list[str],
    quota_remaining: int,
    circuit_breaker: CircuitBreaker | None = None,
    known_names: list[str] | None = None,
    sleep_fn: Callable[[float], None] | None = None,
) -> tuple[AiPathOutputSchema, str]:
    """
    Executes up to 3 LLM calls (1 initial + 2 retries, backoff 5s, 30s, 120s).
    Applies 5 anti-hallucination post-checks + Circuit Breaker (5 failures -> 5 min fallback).
    """
    if quota_remaining <= 0 or (circuit_breaker is not None and circuit_breaker.is_open()):
        return build_rule_based_path(anonymized_input, topo_order), "RULE_BASED"

    sleeper = sleep_fn or time.sleep
    backoffs = [5.0, 30.0, 120.0]
    topo_index = {tid: idx for idx, tid in enumerate(topo_order)}
    root_gaps: list[str] = list(anonymized_input.get("root_gaps", []))
    materials_by_topic: dict[str, list[str]] = {}
    for m in anonymized_input.get("available_materials", []):
        for tid in m.get("topic_ids", []):
            materials_by_topic.setdefault(tid, []).append(m["material_id"])
    practice_by_topic: dict[str, list[str]] = {}
    for p in anonymized_input.get("practice_pool", []):
        practice_by_topic.setdefault(p["topic_id"], []).append(p["set_id"])

    last_feedback: str | None = None

    for attempt in range(3):
        try:
            raw_json = provider.generate_learning_path(anonymized_input, last_feedback)
            # Check 1: Strict Pydantic validation
            parsed = AiPathOutputSchema.model_validate(json.loads(raw_json))

            # Check 2: Remove hallucinated IDs; > 30% dropped steps => treat as failed attempt
            original_count = len(parsed.path)
            cleaned_steps: list[PathStepSchema] = []
            for step in parsed.path:
                if step.topic_id not in valid_topic_ids:
                    continue
                step.material_ids = [mid for mid in step.material_ids if mid in valid_material_ids]
                step.practice_set_ids = [sid for sid in step.practice_set_ids if sid in valid_practice_set_ids]
                cleaned_steps.append(step)

            dropped_ratio = (original_count - len(cleaned_steps)) / original_count if original_count > 0 else 1.0
            if dropped_ratio > 0.30 or not cleaned_steps:
                raise ValueError(f"Hallucinated >30% path items ({dropped_ratio:.0%} dropped).")

            parsed.weaknesses = [w for w in parsed.weaknesses if w.topic_id in valid_topic_ids]

            # Check 4: Inject missing root_gaps in code
            present_topics = {s.topic_id for s in cleaned_steps}
            for rg in root_gaps:
                if rg in valid_topic_ids and rg not in present_topics:
                    cleaned_steps.append(
                        PathStepSchema(
                            order=len(cleaned_steps) + 1,
                            type="ADD",
                            topic_id=rg,
                            reason="Bổ sung chủ đề gốc rễ còn thiếu.",
                            material_ids=materials_by_topic.get(rg, []),
                            practice_set_ids=practice_by_topic.get(rg, []),
                            estimated_minutes=25,
                        )
                    )
                    present_topics.add(rg)

            # Check 3: Re-sort strictly by topological order in code
            cleaned_steps.sort(key=lambda s: (topo_index.get(s.topic_id, 9999), s.order))
            for idx, s in enumerate(cleaned_steps, start=1):
                s.order = idx
                s.reason = strip_pii(s.reason, known_names)[:600]

            # Check 5: Sanitize PII & enforce summary <= 600 chars
            parsed.summary = strip_pii(parsed.summary, known_names)[:600]
            parsed.strengths = [strip_pii(x, known_names) for x in parsed.strengths]
            for w in parsed.weaknesses:
                w.explanation = strip_pii(w.explanation, known_names)[:600]
                w.common_mistakes = [strip_pii(cm, known_names) for cm in w.common_mistakes]
            parsed.path = cleaned_steps

            if circuit_breaker is not None:
                circuit_breaker.record_success()

            return parsed, "AI"
        except (ValidationError, json.JSONDecodeError, ValueError, RuntimeError) as exc:
            last_feedback = str(exc)
            if attempt < 2:
                sleeper(backoffs[attempt])

    if circuit_breaker is not None:
        circuit_breaker.record_failure()

    return build_rule_based_path(anonymized_input, topo_order), "RULE_BASED"


def generate_phase3_recommendations_with_retry(
    anonymized_input: dict[str, Any],
    provider: LlmProvider | None,
    valid_topic_ids: set[str],
    valid_material_ids: set[str],
    valid_practice_set_ids: set[str],
    topo_order: list[str],
    quota_remaining: int,
    circuit_breaker: CircuitBreaker | None = None,
    known_names: list[str] | None = None,
    sleep_fn: Callable[[float], None] | None = None,
) -> tuple[LearningPathRecommendation, AiPathOutputSchema, Literal["AI", "RULE_BASED"], list[str]]:
    """
    Phase 3 Structured Output orchestration with full post-validation & deterministic Vietnamese fallback:
    1. Strict Pydantic validation (LearningPathRecommendation, extra='forbid')
    2. Topic ID / material ID / practice ID verification (rejects fake topic IDs cleanly)
    3. INSUFFICIENT_DATA guard (forbids asserting weakness on insufficient-data topics)
    4. Vietnamese language validation (prose check beyond naive keyword check)
    5. Missing root gap injection & strict DAG topological ordering guard
    6. PII sanitization + CircuitBreaker + deterministic fallback
    """
    topics = anonymized_input.get("topics", [])
    topic_status_map = {t["topic_id"]: t.get("status", "GAP") for t in topics}
    topic_names = {t["topic_id"]: t.get("name", t["topic_id"]) for t in topics}
    insufficient_topic_ids = {tid for tid, st in topic_status_map.items() if st == "INSUFFICIENT_DATA"}
    root_gaps: list[str] = list(anonymized_input.get("root_gaps", []))

    def _fallback(warnings_list: list[str]) -> tuple[LearningPathRecommendation, AiPathOutputSchema, Literal["AI", "RULE_BASED"], list[str]]:
        fb_rec = build_phase3_fallback_recommendation(anonymized_input, topo_order)
        fb_path = recommendation_to_ai_path_output(fb_rec, topic_status_map)
        return fb_rec, fb_path, "RULE_BASED", warnings_list

    if provider is None or quota_remaining <= 0 or (circuit_breaker is not None and circuit_breaker.is_open()):
        return _fallback(["FALLBACK_PRE_GUARD"])

    sleeper = sleep_fn or time.sleep
    backoffs = [5.0, 30.0, 120.0]
    topo_index = {tid: idx for idx, tid in enumerate(topo_order)}
    materials_by_topic: dict[str, list[str]] = {}
    for m in anonymized_input.get("available_materials", []):
        for tid in m.get("topic_ids", []):
            materials_by_topic.setdefault(tid, []).append(m["material_id"])
    practice_by_topic: dict[str, list[str]] = {}
    for p in anonymized_input.get("practice_pool", []):
        practice_by_topic.setdefault(p["topic_id"], []).append(p["set_id"])

    allowed_entities: list[str] = [
        *( [str(anonymized_input.get("subject"))] if anonymized_input.get("subject") else [] ),
        *[str(t.get("name") or "") for t in topics],
        *[str(m.get("title") or "") for m in anonymized_input.get("available_materials", [])],
    ]
    provider_name = type(provider).__name__

    last_feedback: str | None = None
    validation_notes: list[str] = []

    for attempt in range(3):
        try:
            raw_json = provider.generate_learning_path(anonymized_input, last_feedback)
            parsed = LearningPathRecommendation.model_validate(json.loads(raw_json))

            invalid_topics = [r.topic_id for r in parsed.recommendations if r.topic_id not in valid_topic_ids]
            if invalid_topics:
                raise ValueError(f"Invalid/hallucinated topic_id(s): {invalid_topics}")

            seen_topics: set[str] = set()
            cleaned_recs: list[LearningRecommendation] = []
            for r in parsed.recommendations:
                if r.topic_id in seen_topics:
                    continue
                seen_topics.add(r.topic_id)
                r.material_ids = [mid for mid in r.material_ids if mid in valid_material_ids]
                r.practice_set_ids = [sid for sid in r.practice_set_ids if sid in valid_practice_set_ids]
                cleaned_recs.append(r)

            if not cleaned_recs:
                raise ValueError("No valid recommendations after filtering.")

            parsed.recommendations = cleaned_recs

            vn_errors = validate_vietnamese_recommendation(parsed, allowed_entities=allowed_entities)
            if vn_errors:
                raise ValueError("; ".join(vn_errors))

            insuff_errors = validate_insufficient_data_rules(parsed, insufficient_topic_ids, topic_names)
            if insuff_errors:
                raise ValueError("; ".join(insuff_errors))

            # Inject any root gap dropped by LLM
            for rg in root_gaps:
                if rg in valid_topic_ids and rg not in seen_topics:
                    t_name = topic_names.get(rg, rg)
                    parsed.recommendations.append(
                        LearningRecommendation(
                            topic_id=rg,
                            recommendation_type="REMEDIAL_GAP",
                            learning_objective=f"Khắc phục lỗ hổng nền tảng ở chủ đề {t_name}.",
                            explanation=f"Bổ sung chủ đề gốc rễ {t_name} theo kết quả phân tích BKT + DAG.",
                            recommended_activities=[f"Ôn tập lại khái niệm cơ bản và làm bài tập chủ đề {t_name}."],
                            estimated_difficulty="BASIC",
                            completion_criteria=f"Đạt mastery ≥ 0.80 ở chủ đề {t_name}.",
                            suggested_assessment=f"Làm bài kiểm tra củng cố cho chủ đề {t_name}.",
                            estimated_minutes=25,
                            material_ids=materials_by_topic.get(rg, []),
                            practice_set_ids=practice_by_topic.get(rg, []),
                        )
                    )
                    seen_topics.add(rg)
                    validation_notes.append(f"INJECTED_ROOT_GAP:{rg}")

            # Enforce DAG topological order deterministically (code always overrides wrong LLM order)
            before_order = [r.topic_id for r in parsed.recommendations]
            parsed.recommendations.sort(
                key=lambda r: (
                    topo_index.get(r.topic_id, 9999),
                    before_order.index(r.topic_id),
                )
            )
            after_order = [r.topic_id for r in parsed.recommendations]
            if before_order != after_order:
                validation_notes.append("DAG_ORDER_CORRECTED")

            # Sanitize PII across all text fields
            parsed.summary = strip_pii(parsed.summary, known_names)[:600]
            parsed.strengths = [strip_pii(x, known_names) for x in parsed.strengths]
            parsed.insufficient_data_notes = [strip_pii(x, known_names) for x in parsed.insufficient_data_notes]
            for r in parsed.recommendations:
                r.learning_objective = strip_pii(r.learning_objective, known_names)[:300]
                r.explanation = strip_pii(r.explanation, known_names)[:600]
                r.recommended_activities = [strip_pii(a, known_names) for a in r.recommended_activities]
                r.completion_criteria = strip_pii(r.completion_criteria, known_names)[:300]
                r.suggested_assessment = strip_pii(r.suggested_assessment, known_names)[:300]
            parsed.fallback_used = False

            if circuit_breaker is not None:
                circuit_breaker.record_success()

            logger.info(
                "Phase3 LLM recommendation accepted: provider=%s attempt=%d/%d recommendations=%d notes=%s fallback_used=%s",
                provider_name,
                attempt + 1,
                3,
                len(parsed.recommendations),
                validation_notes,
                False,
            )
            return parsed, recommendation_to_ai_path_output(parsed, topic_status_map), "AI", validation_notes
        except (ValidationError, json.JSONDecodeError, ValueError, RuntimeError) as exc:
            last_feedback = str(exc)
            validation_notes.append(f"ATTEMPT_{attempt + 1}_ERR:{type(exc).__name__}")
            logger.warning(
                "Phase3 LLM validation/call failed: provider=%s attempt=%d/%d exc_class=%s error=%s topic_count=%d valid_topic_count=%d fallback_used=%s",
                provider_name,
                attempt + 1,
                3,
                type(exc).__name__,
                _sanitize_diagnostic_text(last_feedback, known_names),
                len(topics),
                len(valid_topic_ids),
                False,
            )
            if attempt < 2:
                sleeper(backoffs[attempt])

    if circuit_breaker is not None:
        circuit_breaker.record_failure()

    logger.warning(
        "Phase3 LLM falling back to RULE_BASED: provider=%s attempts=%d notes=%s last_feedback=%s fallback_used=%s",
        provider_name,
        3,
        validation_notes,
        _sanitize_diagnostic_text(last_feedback or "", known_names),
        True,
    )
    return _fallback(validation_notes + ["FALLBACK_AFTER_RETRIES"])
