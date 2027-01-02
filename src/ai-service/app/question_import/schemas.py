from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ImportExtractRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text_content: str = ""
    file_base64: str | None = None
    mime_type: str | None = None
    file_name: str = "document"
    max_questions: int = Field(default=100, ge=1, le=100)

    @model_validator(mode="after")
    def _validate_input_present(self) -> ImportExtractRequest:
        if not self.text_content.strip() and not (self.file_base64 and self.file_base64.strip()):
            raise ValueError("Either text_content or file_base64 must be provided.")
        if self.file_base64 and self.file_base64.strip() and not (self.mime_type and self.mime_type.strip()):
            raise ValueError("mime_type is required when file_base64 is provided.")
        return self


class AiExtractedOption(BaseModel):
    model_config = ConfigDict(extra="ignore")

    label: str = ""
    content: str = ""
    is_correct: bool = False


class AiExtractedQuestion(BaseModel):
    model_config = ConfigDict(extra="ignore")

    content: str = ""
    question_type: Literal["SINGLE", "MULTI", "SHORT"] = "SINGLE"
    difficulty: int = 2
    options: list[AiExtractedOption] = Field(default_factory=list)
    correct_answer_text: str | None = None
    explanation: str | None = None


class GeminiExtractedQuestionsOutput(BaseModel):
    model_config = ConfigDict(extra="ignore")

    questions: list[AiExtractedQuestion] = Field(default_factory=list)


class ImportExtractResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["EXTRACTED", "UNAVAILABLE"]
    error_code: str | None = None
    message: str
    questions: list[AiExtractedQuestion] = Field(default_factory=list)


def build_question_extract_gemini_schema() -> dict[str, Any]:
    return {
        "type": "object",
        "properties": {
            "questions": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "content": {"type": "string"},
                        "question_type": {"type": "string", "enum": ["SINGLE", "MULTI", "SHORT"]},
                        "difficulty": {"type": "integer"},
                        "options": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "label": {"type": "string"},
                                    "content": {"type": "string"},
                                    "is_correct": {"type": "boolean"},
                                },
                                "required": ["label", "content", "is_correct"],
                            },
                        },
                        "correct_answer_text": {"type": "string"},
                        "explanation": {"type": "string"},
                    },
                    "required": ["content", "question_type", "difficulty", "options"],
                },
            }
        },
        "required": ["questions"],
    }
