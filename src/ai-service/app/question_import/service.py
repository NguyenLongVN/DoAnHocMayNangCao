from __future__ import annotations

import inspect
import json
import logging
from typing import Any, Protocol

from pydantic import ValidationError

from app.llm_provider import CircuitBreaker, GeminiApiError
from app.question_import.schemas import (
    AiExtractedOption,
    AiExtractedQuestion,
    GeminiExtractedQuestionsOutput,
    ImportExtractRequest,
    ImportExtractResponse,
    build_question_extract_gemini_schema,
)

logger = logging.getLogger(__name__)

_MAX_TEXT_CHUNK_CHARS = 18000


class QuestionExtractLlmProtocol(Protocol):
    def generate_structured_json(
        self,
        system_instruction: str,
        user_payload: dict[str, Any],
        response_schema: dict[str, Any],
        *,
        timeout_seconds: float | None = None,
        extra_parts: list[dict[str, Any]] | None = None,
    ) -> str:
        """Generate structured JSON output."""


def _build_system_instruction(max_questions: int) -> str:
    return (
        "Bạn là chuyên gia trích xuất đề thi tiếng Việt cho hệ thống SmartClass.\n"
        "NHIỆM VỤ: Đọc văn bản đề thi (hoặc tệp PDF đính kèm, kể cả bố cục 2 cột hoặc trang scan) "
        f"và chuyển thành tối đa {max_questions} câu hỏi có cấu trúc JSON chuẩn.\n"
        "QUY TẮC BẮT BUỘC:\n"
        "1. Phân loại `question_type` thành đúng một trong 3 giá trị: `SINGLE` (trắc nghiệm 1 đáp án đúng), "
        "`MULTI` (trắc nghiệm nhiều đáp án đúng), hoặc `SHORT` (tự luận ngắn / điền đáp án).\n"
        "2. Không tự bịa thêm câu hỏi không có trong đề gốc; giữ nguyên công thức, nội dung câu hỏi và phương án bằng tiếng Việt.\n"
        "3. Đọc kỹ dấu hiệu đáp án đúng (*, in đậm/gạch chân, bảng đáp án cuối đề, dòng Đáp án:/Key:). "
        "Nếu không chắc đáp án đúng cho câu trắc nghiệm, đặt tất cả `is_correct: false`.\n"
        "4. `difficulty` trong khoảng 1..5 (mặc định 2 nếu tài liệu không ghi rõ).\n"
        "5. Với `SHORT`, điền `correct_answer_text` nếu tài liệu có đáp án, và để `options: []`."
    )


def _split_text_chunks(text: str, max_chars: int = _MAX_TEXT_CHUNK_CHARS) -> list[str]:
    stripped = text.strip()
    if not stripped:
        return []
    if len(stripped) <= max_chars:
        return [stripped]
    chunks: list[str] = []
    start = 0
    while start < len(stripped):
        end = min(len(stripped), start + max_chars)
        if end < len(stripped):
            nl = stripped.rfind("\n", start + max_chars // 2, end)
            if nl > start:
                end = nl
        chunks.append(stripped[start:end].strip())
        start = end
    return [c for c in chunks if c]


def _invoke_provider(
    provider: QuestionExtractLlmProtocol,
    system_instruction: str,
    user_payload: dict[str, Any],
    response_schema: dict[str, Any],
    timeout_seconds: float,
    extra_parts: list[dict[str, Any]] | None = None,
) -> str:
    fn = provider.generate_structured_json
    try:
        sig = inspect.signature(fn)
        params = sig.parameters
        has_var_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values())
        kwargs: dict[str, Any] = {}
        if "timeout_seconds" in params or has_var_kw:
            kwargs["timeout_seconds"] = timeout_seconds
        if extra_parts and ("extra_parts" in params or has_var_kw):
            kwargs["extra_parts"] = extra_parts
        return fn(system_instruction, user_payload, response_schema, **kwargs)
    except TypeError:
        return fn(system_instruction, user_payload, response_schema)


def _normalize_question(raw: AiExtractedQuestion) -> AiExtractedQuestion:
    q_type = raw.question_type if raw.question_type in ("SINGLE", "MULTI", "SHORT") else "SINGLE"
    diff = max(1, min(5, int(raw.difficulty or 2)))
    opts: list[AiExtractedOption] = []
    for idx, opt in enumerate(raw.options[:6]):
        text = (opt.content or "").strip()
        if not text:
            continue
        label = (opt.label or "").strip().upper() or chr(65 + len(opts))
        opts.append(AiExtractedOption(label=label[:2], content=text, is_correct=bool(opt.is_correct)))

    if q_type != "SHORT" and len(opts) == 0 and raw.correct_answer_text and raw.correct_answer_text.strip():
        q_type = "SHORT"

    if q_type != "SHORT":
        correct_count = sum(1 for o in opts if o.is_correct)
        if correct_count >= 2:
            q_type = "MULTI"

    return AiExtractedQuestion(
        content=(raw.content or "").strip(),
        question_type=q_type,
        difficulty=diff,
        options=[] if q_type == "SHORT" else opts,
        correct_answer_text=(raw.correct_answer_text or "").strip() or None,
        explanation=(raw.explanation or "").strip() or None,
    )


def extract_questions_with_ai(
    request: ImportExtractRequest,
    *,
    provider: QuestionExtractLlmProtocol | None,
    circuit_breaker: CircuitBreaker | None = None,
    timeout_seconds: float = 45.0,
) -> ImportExtractResponse:
    if provider is None:
        return ImportExtractResponse(
            status="UNAVAILABLE",
            error_code="AI_NOT_CONFIGURED",
            message="Chế độ phân tích nâng cao bằng AI chưa được cấu hình khóa API trên hệ thống.",
            questions=[],
        )

    if circuit_breaker is not None and circuit_breaker.is_open():
        return ImportExtractResponse(
            status="UNAVAILABLE",
            error_code="AI_IMPORT_UNAVAILABLE",
            message="Dịch vụ AI tạm thời quá tải hoặc ngắt mạch. Vui lòng thử lại sau ít phút.",
            questions=[],
        )

    schema = build_question_extract_gemini_schema()
    sys_instruction = _build_system_instruction(request.max_questions)
    collected: list[AiExtractedQuestion] = []

    try:
        if request.file_base64 and request.file_base64.strip():
            extra_parts = [
                {
                    "inline_data": {
                        "mime_type": request.mime_type or "application/pdf",
                        "data": request.file_base64.strip(),
                    }
                }
            ]
            raw_json = _invoke_provider(
                provider,
                sys_instruction,
                {
                    "file_name": request.file_name,
                    "hint_text": request.text_content[:2000],
                    "max_questions": request.max_questions,
                },
                schema,
                timeout_seconds,
                extra_parts=extra_parts,
            )
            parsed = GeminiExtractedQuestionsOutput.model_validate(json.loads(raw_json))
            collected.extend(_normalize_question(q) for q in parsed.questions)
        else:
            chunks = _split_text_chunks(request.text_content)
            for idx, chunk in enumerate(chunks):
                if len(collected) >= request.max_questions:
                    break
                remaining = request.max_questions - len(collected)
                raw_json = _invoke_provider(
                    provider,
                    sys_instruction,
                    {
                        "file_name": request.file_name,
                        "chunk_index": idx + 1,
                        "total_chunks": len(chunks),
                        "max_questions": remaining,
                        "document_text": chunk,
                    },
                    schema,
                    timeout_seconds,
                )
                parsed = GeminiExtractedQuestionsOutput.model_validate(json.loads(raw_json))
                collected.extend(_normalize_question(q) for q in parsed.questions)

        if circuit_breaker is not None:
            circuit_breaker.record_success()

        final_questions = [q for q in collected if q.content][: request.max_questions]
        return ImportExtractResponse(
            status="EXTRACTED",
            error_code=None,
            message=f"Đã trích xuất {len(final_questions)} câu hỏi bằng AI nâng cao.",
            questions=final_questions,
        )
    except GeminiApiError as exc:
        if exc.status_code in (401, 403):
            logger.warning("Question import AI rejected credentials (HTTP %s).", exc.status_code)
            return ImportExtractResponse(
                status="UNAVAILABLE",
                error_code="AI_NOT_CONFIGURED",
                message="Khóa API AI chưa hợp lệ hoặc chưa được cấp quyền. Vui lòng kiểm tra cấu hình môi trường.",
                questions=[],
            )
        if circuit_breaker is not None:
            circuit_breaker.record_failure()
        logger.warning("Question import AI failed cleanly: %s", type(exc).__name__)
        return ImportExtractResponse(
            status="UNAVAILABLE",
            error_code="AI_IMPORT_UNAVAILABLE",
            message="Không thể trích xuất bằng AI vào lúc này. Bạn có thể thử lại hoặc dùng tệp mẫu chuẩn.",
            questions=[],
        )
    except (json.JSONDecodeError, ValidationError, ValueError, RuntimeError) as exc:
        if circuit_breaker is not None:
            circuit_breaker.record_failure()
        logger.warning("Question import AI output invalid (%s).", type(exc).__name__)
        return ImportExtractResponse(
            status="UNAVAILABLE",
            error_code="AI_IMPORT_UNAVAILABLE",
            message="Kết quả AI không đúng định dạng câu hỏi hợp lệ. Vui lòng thử lại.",
            questions=[],
        )
