import json
from fastapi.testclient import TestClient

from app.llm_provider import CircuitBreaker, GeminiApiError
from app.main import app, get_import_circuit_breaker, get_tagging_provider, verify_internal_service_token


class _StubImportProvider:
    def __init__(self, response_text: str | Exception) -> None:
        self._resp = response_text
        self.calls: list[dict] = []

    def generate_structured_json(self, system_instruction, user_payload, response_schema, **kwargs):
        self.calls.append({"user_payload": user_payload, "kwargs": kwargs})
        if isinstance(self._resp, Exception):
            raise self._resp
        return self._resp


def test_import_extract_success_and_normalizes_questions():
    stub = _StubImportProvider(
        json.dumps(
            {
                "questions": [
                    {
                        "content": "Thủ đô của Việt Nam là gì?",
                        "question_type": "SINGLE",
                        "difficulty": 1,
                        "options": [
                            {"label": "A", "content": "Hà Nội", "is_correct": True},
                            {"label": "B", "content": "Đà Nẵng", "is_correct": False},
                        ],
                        "explanation": "Thủ đô là Hà Nội.",
                    },
                    {
                        "content": "Giá trị của số Pi làm tròn 2 chữ số thập phân?",
                        "question_type": "SHORT",
                        "difficulty": 2,
                        "options": [],
                        "correct_answer_text": "3.14",
                    },
                ]
            }
        )
    )
    app.dependency_overrides[verify_internal_service_token] = lambda: None
    app.dependency_overrides[get_tagging_provider] = lambda: stub
    app.dependency_overrides[get_import_circuit_breaker] = lambda: CircuitBreaker(redis_client=None)
    try:
        client = TestClient(app)
        resp = client.post(
            "/internal/questions/import-extract",
            json={"text_content": "Câu 1: Thủ đô Việt Nam...", "file_name": "de.docx"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["status"] == "EXTRACTED"
        assert len(body["questions"]) == 2
        assert body["questions"][0]["options"][0]["is_correct"] is True
        assert body["questions"][1]["question_type"] == "SHORT"
        assert body["questions"][1]["correct_answer_text"] == "3.14"
    finally:
        app.dependency_overrides.clear()


def test_import_extract_handles_missing_key_and_malformed_json_gracefully():
    app.dependency_overrides[verify_internal_service_token] = lambda: None
    app.dependency_overrides[get_tagging_provider] = lambda: None
    app.dependency_overrides[get_import_circuit_breaker] = lambda: CircuitBreaker(redis_client=None)
    try:
        client = TestClient(app)
        r1 = client.post(
            "/internal/questions/import-extract",
            json={"text_content": "Nội dung", "file_name": "scan.pdf"},
        )
        assert r1.status_code == 200
        assert r1.json()["status"] == "UNAVAILABLE"
        assert r1.json()["error_code"] == "AI_NOT_CONFIGURED"

        app.dependency_overrides[get_tagging_provider] = lambda: _StubImportProvider("{broken json")
        r2 = client.post(
            "/internal/questions/import-extract",
            json={"text_content": "Nội dung", "file_name": "scan.pdf"},
        )
        assert r2.status_code == 200
        assert r2.json()["status"] == "UNAVAILABLE"
        assert r2.json()["error_code"] == "AI_IMPORT_UNAVAILABLE"

        app.dependency_overrides[get_tagging_provider] = lambda: _StubImportProvider(
            GeminiApiError("timeout", retryable=True)
        )
        r3 = client.post(
            "/internal/questions/import-extract",
            json={"file_base64": "JVBERi0xLjQ=", "mime_type": "application/pdf", "file_name": "scan.pdf"},
        )
        assert r3.status_code == 200
        assert r3.json()["status"] == "UNAVAILABLE"
    finally:
        app.dependency_overrides.clear()
