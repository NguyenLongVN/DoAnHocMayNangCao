from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.config import settings

TaggingStatus = Literal[
    "SUGGESTED",
    "NO_MATCH",
    "INSUFFICIENT_INFO",
    "NO_VALID_TOPICS",
    "FALLBACK",
]

_ALPHA_CHAR_RE = re.compile(r"[A-Za-zÀ-ỹ]")


def _require_non_blank(value: str, field_name: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field_name} must not be blank.")
    return cleaned


class AvailableTopicInput(BaseModel):
    """Candidate curriculum topic provided for metadata-based material tagging."""

    model_config = ConfigDict(extra="forbid")

    topic_id: str = Field(min_length=1, max_length=100)
    topic_name: str = Field(min_length=1, max_length=200)
    is_active: bool = True

    @field_validator("topic_id")
    @classmethod
    def _validate_topic_id(cls, value: str) -> str:
        return _require_non_blank(value, "topic_id")

    @field_validator("topic_name")
    @classmethod
    def _validate_topic_name(cls, value: str) -> str:
        return _require_non_blank(value, "topic_name")


class MaterialTopicSuggestionRequest(BaseModel):
    """Phase 4 input contract: purely material metadata and subject candidate topics."""

    model_config = ConfigDict(extra="forbid")

    material_title: str = Field(min_length=1, max_length=250)
    material_description: str = Field(min_length=1, max_length=4000)
    subject_name: str = Field(min_length=1, max_length=150)
    available_topics: list[AvailableTopicInput] = Field(min_length=1)

    @field_validator("material_title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        return _require_non_blank(value, "material_title")

    @field_validator("material_description")
    @classmethod
    def _validate_description(cls, value: str) -> str:
        return _require_non_blank(value, "material_description")

    @field_validator("subject_name")
    @classmethod
    def _validate_subject_name(cls, value: str) -> str:
        cleaned = _require_non_blank(value, "subject_name")
        if not _ALPHA_CHAR_RE.search(cleaned):
            raise ValueError("subject_name must contain alphabetic subject characters.")
        return cleaned

    @model_validator(mode="after")
    def _validate_topics(self) -> MaterialTopicSuggestionRequest:
        if len(self.available_topics) > settings.material_tagging_max_topics:
            raise ValueError(
                f"available_topics must not exceed {settings.material_tagging_max_topics} items."
            )
        seen_ids: set[str] = set()
        for topic in self.available_topics:
            if topic.topic_id in seen_ids:
                raise ValueError(f"Duplicate topic_id in available_topics: '{topic.topic_id}'.")
            seen_ids.add(topic.topic_id)
        return self


class MaterialTopicSuggestionItem(BaseModel):
    """Single validated topic suggestion returned by AI Service."""

    model_config = ConfigDict(extra="forbid")

    topic_id: str = Field(min_length=1, max_length=100)
    topic_name: str = Field(min_length=1, max_length=200)
    reason: str = Field(min_length=1, max_length=500)


class MaterialTopicSuggestionResponse(BaseModel):
    """Phase 4 response contract for POST /internal/materials/suggest-topics."""

    model_config = ConfigDict(extra="forbid")

    status: TaggingStatus
    suggestions: list[MaterialTopicSuggestionItem] = Field(default_factory=list)
    fallback_used: bool
    model: str
    prompt_version: str
    message: str = Field(min_length=1, max_length=300)
    warnings: list[str] = Field(default_factory=list)


class GeminiRawSuggestionItem(BaseModel):
    """Strict schema returned directly by Gemini (topic_id and reason only)."""

    model_config = ConfigDict(extra="forbid")

    topic_id: str = Field(min_length=1, max_length=100)
    reason: str = Field(min_length=1, max_length=500)

    @field_validator("topic_id")
    @classmethod
    def _validate_raw_topic_id(cls, value: str) -> str:
        return _require_non_blank(value, "topic_id")

    @field_validator("reason")
    @classmethod
    def _validate_raw_reason(cls, value: str) -> str:
        return _require_non_blank(value, "reason")


class GeminiRawTaggingOutput(BaseModel):
    """Root JSON output schema parsed directly from Gemini structured response."""

    model_config = ConfigDict(extra="forbid")

    suggestions: list[GeminiRawSuggestionItem] = Field(default_factory=list)


def build_material_tagging_gemini_schema() -> dict[str, Any]:
    """Standard lowercase JSON Schema compatible with Gemini v1beta responseJsonSchema."""
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "suggestions": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {
                        "topic_id": {"type": "string"},
                        "reason": {"type": "string"},
                    },
                    "required": ["topic_id", "reason"],
                },
            }
        },
        "required": ["suggestions"],
    }
