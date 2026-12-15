# PHASE 4 – COMPLETION REPORT
## AI Auto-Tagging MaterialTopics (Phương án B: Metadata-based Auto-Tagging)

**Dự án:** Smart Classroom / AI Education Platform  
**Phạm vi:** `src/ai-service` (Python FastAPI + Gemini Structured Output)  
**Phase:** 4 — Auto-Tagging MaterialTopics  
**Ngày hoàn thành:** 2026-12-08  
**Final Verdict:** **`PASS WITH KNOWN LIMITATIONS`**

---

## A. Executive Summary

- **Mục tiêu:** Xây dựng dịch vụ AI đề xuất `MaterialTopics` độc lập dựa thuần túy trên metadata học liệu (`material_title`, `material_description`, `subject_name`, `available_topics`) theo **Phương án B (Metadata-based Auto-Tagging)**, không tự động lưu DB, không sử dụng dữ liệu học sinh hay BKT/DAG.
- **Phạm vi thực hiện:** Chỉ sửa và mở rộng trong `src/ai-service` (giữ nguyên hoàn toàn Backend ASP.NET Core, Frontend React, PostgreSQL schema, Celery pipeline và logic Phase 1–3).
- **Kết quả chính:**
  - Hoàn thành toàn bộ Checkpoint 0 (`PHASE_4_PRE_IMPLEMENTATION_AUDIT.md`), Checkpoint 1 (`PHASE_4_CONTRACT_DESIGN.md`) và Checkpoint 2 (Implementation + Regression + Docker verification).
  - Triển khai endpoint nội bộ đồng bộ `POST /internal/materials/suggest-topics`, schema chặt (`extra="forbid"`), prompt tiếng Việt chống Prompt Injection, kiểm tra ngữ nghĩa `INSUFFICIENT_INFO` (tránh false negative với tiêu đề ngắn có nghĩa như *"Định luật Ohm"*), post-validation 10 bước, từ chối toàn bộ output nếu chứa PII, tách Circuit Breaker riêng và kiểm soát tổng deadline.
  - Tổng kết quả kiểm thử `pytest -v`: **`75 passed, 1 skipped, 0 failed`** (`76` tests thu thập). Tất cả `52/52` tests của Phase 1–3 và Docker AI Service/Worker E2E đều **PASS**.
- **Verdict:** **`PASS WITH KNOWN LIMITATIONS`** — toàn bộ logic, post-validation, retry/deadline, circuit breaker, API contract và regression Phase 1–3 đều đạt, nhưng **Live Gemini API** chưa chạy thực tế (`NOT RUN` do không có `GEMINI_API_KEY` trong môi trường).

---

## B. Architecture

```text
Caller (HTTP POST /internal/materials/suggest-topics + X-Service-Token)
  │
  ├─► 1. Auth (X-Service-Token) & Pydantic Input Validation (422 nếu sai schema / trùng topic_id)
  ├─► 2. Lọc topic không hoạt động (is_active=False)
  ├─► 3. Làm sạch PII đầu vào & trung hòa thẻ delimiter trên metadata + topic_name
  ├─► 4. Kiểm tra NO_VALID_TOPICS (rỗng sau lọc -> trả về ngay, fallback_used=False)
  ├─► 5. Kiểm tra ngữ nghĩa INSUFFICIENT_INFO (nhiễu / boilerplate -> trả về ngay, fallback_used=False)
  ├─► 6. Kiểm tra API key (thiếu key -> FALLBACK ngay, fallback_used=True)
  ├─► 7. Kiểm tra Circuit Breaker riêng Phase 4 ("ai:tagging:circuit_breaker")
  │
  ▼   8. Gọi GeminiStructuredLlmProvider.generate_structured_json(...)
  ├─► Retry ngắn (tối đa 3 attempts, backoff 0.25s, 0.75s) kèm tổng deadline (25s) & per-call timeout (10s)
  ├─► Không retry với Missing API key, HTTP 400, 401, 403
  ├─► 10 bước Post-validation (JSON -> GeminiRawTaggingOutput -> whitelist topic_id -> no dup ->
  │     no max exceed -> no PII -> no Prompt Injection -> natural Vietnamese prose -> lookup topic_name)
  │
  ▼
Response JSON: SUGGESTED | NO_MATCH | INSUFFICIENT_INFO | NO_VALID_TOPICS | FALLBACK (Zero DB Write)
```

- **Vị trí trong AI Service:** Đặt trong gói độc lập `src/ai-service/app/tagging/`, tách khỏi `app/scoring/` (Phase 1–2) và `app/dag/` + `app/pipeline.py` (Phase 3).
- **Quan hệ với Phase 3:** Dùng lại `GeminiStructuredLlmProvider`, `CircuitBreaker`, `_has_natural_vietnamese_prose()` từ `app/llm_provider.py` và `strip_pii()` từ `app/anonymizer.py` thông qua hàm tổng quát `generate_structured_json()` và `key_prefix` cô lập, không làm thay đổi hành vi Phase 3.

---

## C. Implementation

### C.1. File tạo mới & sửa đổi
- **Tạo mới:**
  - `src/ai-service/app/tagging/__init__.py`
  - `src/ai-service/app/tagging/schemas.py`
  - `src/ai-service/app/tagging/service.py`
  - `src/ai-service/tests/test_material_tagging_unit.py`
  - `src/ai-service/tests/test_material_tagging_api_and_provider.py`
  - `PHASE_4_PRE_IMPLEMENTATION_AUDIT.md`, `PHASE_4_CONTRACT_DESIGN.md`, `PHASE_4_REPORT.md`
- **Sửa đổi:**
  - `src/ai-service/app/config.py`: Bổ sung `material_tagging_prompt_version`, `material_tagging_max_topics`, `material_tagging_max_suggestions`, `material_tagging_timeout_seconds`, `material_tagging_total_budget_seconds`, `material_tagging_max_attempts`.
  - `src/ai-service/app/llm_provider.py`: Thêm `GeminiApiError(RuntimeError)`, `build_structured_payload()`, `generate_structured_json()` trong `GeminiStructuredLlmProvider`; thêm `key_prefix` và cơ chế chốt sang in-memory nhất quán (`_use_memory_mode`) khi Redis lỗi trong `CircuitBreaker`; bổ sung một số thuật ngữ STEM/CS an toàn vào `_TECH_ALLOWLIST`.
  - `src/ai-service/app/main.py`: Tách `verify_internal_service_token`, khởi tạo `_tagging_circuit_breaker` với prefix `ai:tagging:circuit_breaker`, bổ sung `POST /internal/materials/suggest-topics`.

### C.2. Thành phần, Schema & Endpoint thực tế
- **Prompt version:** `material-tag-v1` (`settings.material_tagging_prompt_version`).
- **Input schema (`MaterialTopicSuggestionRequest`, `extra="forbid"`):**
  - `material_title` (`1..250`, non-blank)
  - `material_description` (`1..4000`, non-blank)
  - `subject_name` (`1..150`, phải có ký tự chữ)
  - `available_topics` (`1..50` `AvailableTopicInput`: `topic_id`, `topic_name`, `is_active=True`, cấm trùng `topic_id`)
- **Output schema (`MaterialTopicSuggestionResponse`, `extra="forbid"`):**
  - `status`: `"SUGGESTED" | "NO_MATCH" | "INSUFFICIENT_INFO" | "NO_VALID_TOPICS" | "FALLBACK"`
  - `suggestions`: Danh sách `MaterialTopicSuggestionItem` (`topic_id`, `topic_name`, `reason`)
  - `fallback_used`: `bool`
  - `model`, `prompt_version`, `message`, `warnings`
- **Endpoint nội bộ:** `POST /internal/materials/suggest-topics` (HTTP `200`, xác thực `X-Service-Token`, zero DB/Celery/Backend HTTP calls).

---

## D. Gemini Integration

- **Model mặc định:** `settings.gemini_model` (`gemini-2.5-flash` nếu chưa override env).
- **Structured Output:** `generationConfig.responseMimeType = "application/json"` và `responseJsonSchema` chuẩn lowercase JSON Schema (`build_material_tagging_gemini_schema()`), `additionalProperties: False`, chỉ cho phép Gemini trả `suggestions[].topic_id` và `suggestions[].reason`. `topic_name` luôn do AI Service tự tra cứu từ `active_topic_map`.
- **Retry, Timeout & Deadline:**
  - Timeout mặc định: `10.0s`/lần gọi (`timeout_seconds`), tổng deadline toàn phiên gọi: `25.0s` (`total_budget_seconds`); timeout từng lần kế tiếp được giới hạn theo `min(effective_timeout, remaining_budget)`.
  - Tối đa `3` attempts, backoff ngắn `0.25s`, `0.75s` (không dùng backoff `5s, 30s, 120s` của Phase 3).
  - **Không retry** khi: thiếu API key (`MISSING_API_KEY`), `HTTP 400`, `401`, `403`.
  - **Có retry** khi: `HTTP 429`, `HTTP 5xx`, timeout/transport error, malformed JSON, sai schema hoặc fail post-validation — dừng ngay nếu hết deadline (`RETRY_BUDGET_EXCEEDED`).
- **Circuit Breaker:**
  - Dùng key prefix riêng `ai:tagging:circuit_breaker` (`FAILURE_THRESHOLD = 5`, `OPEN_TTL_SECONDS = 300`).
  - Cô lập hoàn toàn với Phase 3 (`ai:circuit_breaker`).
  - Khi Redis lỗi từ đầu hoặc lỗi giữa chuỗi request, instance chốt chuyển sang `_use_memory_mode = True` nhất quán, không luân phiên quay lại Redis gây lệch đếm trạng thái.
- **Fallback:** Khi gặp sự cố cấu hình/mạng/API/validation hoặc Circuit Breaker mở → trả `status = "FALLBACK"`, `suggestions = []`, `fallback_used = True`, `warnings` chứa mã lỗi an toàn; tuyệt đối không tự bịa Topic ID.

---

## E. Testing

### E.1. Tổng hợp kết quả chạy mới nhất (`pytest -v` tại `src/ai-service`)
- **Tổng số test thu thập:** `76` items
- **Passed:** **`75`**
- **Failed:** **`0`**
- **Skipped:** **`1`** (`test_live_gemini_material_auto_tagging_optional` — skip do chưa cấu hình `GEMINI_API_KEY`)

| Nhóm kiểm thử | Tệp test | Kết quả |
|---|---|---|
| Phase 4 Unit Tests (Schema, `INSUFFICIENT_INFO` gồm *"Định luật Ohm"*, `NO_VALID_TOPICS`, Topic integrity, Vietnamese STEM reason, PII reject, Prompt Injection) | `tests/test_material_tagging_unit.py` | **14 passed** |
| Phase 4 Provider (`httpx.MockTransport` 200/400/401/403/429/500/timeout/malformed JSON/missing key), Total deadline, Redis latch start & mid-sequence, Circuit Breaker isolation, FastAPI endpoint & Zero-DB/Zero-Celery | `tests/test_material_tagging_api_and_provider.py` | **9 passed, 1 skipped (Live)** |
| Phase 1–2 BKT & PG Concurrency Audit | `test_ai_pipeline.py`, `test_bkt_scoring_phase1.py`, `test_bkt_phase2.py`, `test_pg_audit_phase2.py` | **37 passed** (`4 + 17 + 13 + 3`) |
| Phase 3 DAG, Gemini Structured Output & Celery/Docker Worker E2E | `test_dag_root_gaps_phase3.py`, `test_gemini_validation_phase3.py`, `test_phase3_integration.py` | **15 passed** (`6 + 4 + 5`) |

### E.2. Kiểm thử Docker Container & Live Gemini Status
- **Docker rebuild & runtime verification:** Đã rebuild và khởi chạy `aiclassroom-ai-service` (`Up (healthy)`, `0.0.0.0:8000->8000/tcp`) và `aiclassroom-ai-worker` (`Up`).
  - Gọi trực tiếp `POST http://localhost:8000/internal/materials/suggest-topics` trên container trả về `HTTP 200 FALLBACK True ['MISSING_API_KEY']` đúng thiết kế khi env không có API key.
  - Bài test Docker Celery E2E Phase 3 (`test_docker_container_e2e_api_redis_worker_postgres`) trong `pytest -v` tiếp tục **PASS**.
- **Live Gemini Test:** **`NOT RUN`** (`SKIPPED` vì không có `GEMINI_API_KEY` trong môi trường). Toàn bộ kịch bản HTTP Gemini được kiểm thử bằng `httpx.MockTransport`, không giả lập kết quả live.

---

## F. Security

- **Prompt Injection:** Toàn bộ `material_title`, `material_description` được `strip_pii()`, làm sạch thẻ delimiter giả mạo, và đóng gói vào `untrusted_material_metadata` tách biệt hoàn toàn khỏi `systemInstruction` (không ghép metadata vào system instruction). Đầu ra được quét bằng `_contains_prompt_injection()`.
- **Topic ID & Subject Integrity:** Whitelist nghiêm ngặt theo `active_topic_map`; từ chối toàn bộ response nếu có `topic_id` giả, inactive, trùng lặp hoặc có trường lạ (`topic_name` do LLM tự sinh); không cho phép đổi `subject_name`.
- **PII Protection:** Input làm sạch bằng `strip_pii()`; ở đầu ra, nếu `reason` chứa PII (email, URL, SĐT, mã số dài hoặc redaction token), **từ chối toàn bộ output** (retry hoặc fallback) chứ không âm thầm xóa PII rồi trả về câu khuyết nghĩa.
- **Không tự động ghi dữ liệu:** AI Service chỉ đọc payload request và trả JSON đề xuất; không kết nối PostgreSQL, không ghi `MaterialTopics`, không gọi Celery hay Backend API.

---

## G. Limitations

1. **Live Gemini API chưa được xác minh (`NOT RUN`):** Chưa có `GEMINI_API_KEY` để xác minh độ chính xác phân loại và độ trễ thực tế với server Google Gemini thật (mới xác minh JSON payload, `responseJsonSchema`, timeout/retry và post-validation thông qua `httpx.MockTransport`).
2. **Giới hạn ngữ nghĩa của Phương án B:** Vì chỉ sử dụng metadata (`material_title`, `material_description`), học liệu có mô tả quá sơ sài có thể trả về `NO_MATCH` hoặc `INSUFFICIENT_INFO`.
3. **Chưa tích hợp Backend/Frontend:** Theo giới hạn phạm vi, endpoint hiện chỉ mới tồn tại nội bộ ở `ai-service`.

---

## H. Integration Contract for Future BE/FE

- **Endpoint AI Service:** `POST {AI_SERVICE_BASE_URL}/internal/materials/suggest-topics`
- **Header bắt buộc:** `X-Service-Token: <AI_INTERNAL_API_KEY>`, `Content-Type: application/json`
- **Request JSON:**
  - `material_title` (`string`, `1..250`)
  - `material_description` (`string`, `1..4000`)
  - `subject_name` (`string`, `1..150`)
  - `available_topics`: danh sách `{ "topic_id": string, "topic_name": string, "is_active"?: bool }` (`1..50` phần tử, không trùng `topic_id`)
- **Response JSON (`HTTP 200`):**
  - `status`: `"SUGGESTED" | "NO_MATCH" | "INSUFFICIENT_INFO" | "NO_VALID_TOPICS" | "FALLBACK"`
  - `suggestions`: `[{ "topic_id": string, "topic_name": string, "reason": string }]`
  - `fallback_used`: `boolean`
  - `model`, `prompt_version`, `message`, `warnings`
- **Error codes & Timeout khuyến nghị cho Backend:**
  - `401`: Sai `X-Service-Token`.
  - `422`: Lỗi dữ liệu đầu vào (thiếu trường, danh sách topic rỗng, trùng `topic_id`, vượt max topics).
  - Timeout phía Backend HTTP client nên đặt ≥ `30s` (lớn hơn `material_tagging_total_budget_seconds = 25.0s` của AI Service).
  - Hành vi fallback: Khi `status == "FALLBACK"` hoặc AI Service timeout/unavailable, Backend **không làm lỗi thao tác tạo/sửa học liệu** mà trả danh sách gợi ý rỗng để giáo viên chọn Topic thủ công.
- **Validation Backend bắt buộc phải thực hiện lại trước khi lưu `MaterialTopics`:**
  1. Xác minh quyền giáo viên sở hữu/quản lý môn học & học liệu.
  2. Xác minh từng `topic_id` được giáo viên xác nhận thực sự tồn tại trong DB PostgreSQL, thuộc đúng `subject_id` của học liệu và đang `is_active = true`.
  3. Chỉ lưu `MaterialTopics` sau khi giáo viên review và bấm lưu.

---

## I. Scope Compliance

Xác nhận tuân thủ 100% giới hạn phạm vi Phase 4:
- Không sửa ASP.NET Core Backend.
- Không sửa React Frontend.
- Không sửa PostgreSQL schema và không thêm bảng mới.
- Không triển khai Embedding, Vector DB, pgvector hay RAG.
- Không đọc nội dung file PDF/DOCX, không OCR, không text chunking, không tìm kiếm nội dung học liệu.
- Không tự động phân loại `QuestionTopics` và không tự động lưu `MaterialTopics`.
- Không sử dụng BKT mastery, student observations, Learning Path hay Root Knowledge Gaps làm đầu vào.

---

## J. Final Verdict

**`PASS WITH KNOWN LIMITATIONS`**

- **Cơ sở đánh giá:** Toàn bộ chức năng Phase 4 (Phương án B – Metadata-based Auto-Tagging) đã được kiểm toán, thiết kế contract, triển khai và xác minh đầy đủ qua **`75/75` automated tests PASS** (`14` Phase 4 unit tests, `9` Phase 4 provider/API tests, `52` Phase 1–3 regression tests gồm cả PostgreSQL 16 + Redis 7 + Docker Celery Worker E2E) cùng kiểm tra container Docker `aiclassroom-ai-service` (`healthy`).
- **Lý do chưa đánh giá `PASS` tuyệt đối:** `test_live_gemini_material_auto_tagging_optional` đang **`SKIPPED` (`NOT RUN`)** vì môi trường chưa có `GEMINI_API_KEY`, nên hành vi thực tế của Google Gemini Live API chưa được kiểm chứng trực tiếp.
