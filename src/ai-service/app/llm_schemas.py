from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class WeaknessSchema(BaseModel):
    topic_id: str
    explanation: str = Field(min_length=1, max_length=600)
    common_mistakes: list[str] = Field(default_factory=list)


class PathStepSchema(BaseModel):
    order: int = Field(ge=1)
    type: Literal["ADD", "REINFORCE"]
    topic_id: str
    reason: str = Field(min_length=1, max_length=600)
    material_ids: list[str] = Field(default_factory=list)
    practice_set_ids: list[str] = Field(default_factory=list)
    estimated_minutes: int = Field(ge=5, le=180, default=20)


class AiPathOutputSchema(BaseModel):
    summary: str = Field(min_length=1, max_length=600)
    strengths: list[str] = Field(default_factory=list)
    weaknesses: list[WeaknessSchema] = Field(default_factory=list)
    path: list[PathStepSchema] = Field(min_length=1)


def _strip_non_empty(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Field must not be blank.")
    return cleaned


class LearningRecommendation(BaseModel):
    """Phase 3 Strict Structured Output recommendation per topic."""

    model_config = ConfigDict(extra="forbid")

    topic_id: str = Field(min_length=1)
    recommendation_type: Literal[
        "REMEDIAL_GAP",
        "REINFORCE_SHAKY",
        "DIAGNOSTIC_ASSESSMENT",
        "MAINTENANCE",
    ] = "REMEDIAL_GAP"
    learning_objective: str = Field(min_length=1, max_length=300)
    explanation: str = Field(min_length=1, max_length=600)
    recommended_activities: list[str] = Field(min_length=1, max_length=6)
    estimated_difficulty: Literal["BASIC", "INTERMEDIATE", "ADVANCED"] = "BASIC"
    completion_criteria: str = Field(min_length=1, max_length=300)
    suggested_assessment: str = Field(min_length=1, max_length=300)
    estimated_minutes: int = Field(ge=5, le=180, default=20)
    material_ids: list[str] = Field(default_factory=list)
    practice_set_ids: list[str] = Field(default_factory=list)

    @field_validator(
        "topic_id",
        "learning_objective",
        "explanation",
        "completion_criteria",
        "suggested_assessment",
    )
    @classmethod
    def _non_blank_str(cls, v: str) -> str:
        return _strip_non_empty(v)

    @field_validator("recommended_activities")
    @classmethod
    def _non_blank_activities(cls, items: list[str]) -> list[str]:
        cleaned = [x.strip() for x in items if x and x.strip()]
        if not cleaned:
            raise ValueError("recommended_activities must contain at least one non-empty activity.")
        return cleaned


class LearningPathRecommendation(BaseModel):
    """Phase 3 Strict Structured Output root container returned by Gemini / fallback."""

    model_config = ConfigDict(extra="forbid")

    summary: str = Field(min_length=1, max_length=600)
    strengths: list[str] = Field(default_factory=list)
    recommendations: list[LearningRecommendation] = Field(min_length=1)
    insufficient_data_notes: list[str] = Field(default_factory=list)
    fallback_used: bool = False

    @field_validator("summary")
    @classmethod
    def _non_blank_summary(cls, v: str) -> str:
        return _strip_non_empty(v)


def build_gemini_response_schema() -> dict[str, Any]:
    """Build standard lowercase JSON Schema compatible with Gemini v1beta responseJsonSchema."""
    rec_props = {
        "topic_id": {"type": "string"},
        "recommendation_type": {
            "type": "string",
            "enum": ["REMEDIAL_GAP", "REINFORCE_SHAKY", "DIAGNOSTIC_ASSESSMENT", "MAINTENANCE"],
        },
        "learning_objective": {"type": "string"},
        "explanation": {"type": "string"},
        "recommended_activities": {"type": "array", "items": {"type": "string"}},
        "estimated_difficulty": {
            "type": "string",
            "enum": ["BASIC", "INTERMEDIATE", "ADVANCED"],
        },
        "completion_criteria": {"type": "string"},
        "suggested_assessment": {"type": "string"},
        "estimated_minutes": {"type": "integer"},
        "material_ids": {"type": "array", "items": {"type": "string"}},
        "practice_set_ids": {"type": "array", "items": {"type": "string"}},
    }
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "summary": {"type": "string"},
            "strengths": {"type": "array", "items": {"type": "string"}},
            "recommendations": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": rec_props,
                    "required": [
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
                    ],
                },
            },
            "insufficient_data_notes": {"type": "array", "items": {"type": "string"}},
            "fallback_used": {"type": "boolean"},
        },
        "required": ["summary", "strengths", "recommendations", "insufficient_data_notes", "fallback_used"],
    }
