# BÁO CÁO TRIỂN KHAI TỔNG THỂ — MASTER PROMPT 02
## Xử lý Technical Debt, Hoàn thiện Backend, Hoàn thiện Frontend & Kiểm thử Tích hợp

**Dự án:** Smart Classroom / AI Education Platform  
**Workspace:** `E:\nam4\DA-hocmay`  
**Ngày thực hiện:** 2026-12-14  
**Nguồn đầu vào:** [COMPREHENSIVE_MASTER_AUDIT.md](file:///E:/nam4/DA-hocmay/docs/audits/COMPREHENSIVE_MASTER_AUDIT.md)  
**Trạng thái tổng thể:** **PASS WITH LIMITATIONS** (Live Chrome browser inspection `NOT RUN` do Chrome DevTools remote debugging chưa bật; toàn bộ build, unit tests, và Docker integration API/AI/DB tests đã `PASS`)

---

## 1. Tóm tắt điều hành (Executive Summary)

Đợt triển khai này đã giải quyết các hạng mục Technical Debt, hoàn thiện Backend và hoàn thiện Frontend được xác định trong [COMPREHENSIVE_MASTER_AUDIT.md](file:///E:/nam4/DA-hocmay/docs/audits/COMPREHENSIVE_MASTER_AUDIT.md), đồng thời giữ nguyên tuyệt đối cấu hình BKT Production Baseline, dữ liệu Phase 5–7, database `aiclassroom` và Redis DB `0/1/2`.

Các kết quả chính đã đạt được và xác minh thực tế:
1. **Backend (`src/api`)**:
   - **F-10 (Resolved)**: Chặn publish Learning Path ở trạng thái `REJECTED` hoặc `SUPERSEDED` trong `LearningPathService.PublishLearningPathAsync` (trả về HTTP `422 BusinessRuleException`, xác minh live `422` trên Docker).
   - **F-07 (Resolved)**: Bắt `PostgresErrorCodes.UniqueViolation` (`23505`) trong `QuestionBankService.AddPrerequisiteAsync` để trả về HTTP `409 ConflictException` thay vì `500` (xác minh live `409` trên Docker).
   - **CS-01 Backend Proxy (Resolved)**: Thêm endpoint `POST /api/v1/classes/{classId:guid}/materials/suggest-topics` trong `ClassroomModule` và `MaterialAndAssignmentService.SuggestMaterialTopicsAsync`, đọc danh sách topic đang hoạt động của môn học từ PostgreSQL, gọi AI Service `/internal/materials/suggest-topics` và fallback an toàn nếu AI Service không khả dụng (xác minh live HTTP `200` qua Gemini `gemini-3.1-flash-lite` trên Docker).
   - **TD-02 (Resolved)**: Đồng bộ `tests/Api.IntegrationTests/Api.IntegrationTests.csproj` từ `net10.0` về `net8.0` và `Microsoft.AspNetCore.Mvc.Testing` `8.0.11` khớp với `Api.Host` (`dotnet build` 0 warnings, 0 errors).
2. **AI Service (`src/ai-service`)**:
   - **F-08 (Resolved)**: Thêm kiểm tra định dạng UUID (`422`) và tồn tại trong `ai_analysis_jobs` (`404`) tại `POST /internal/jobs/analyze` trong `src/ai-service/app/main.py` trước khi đẩy task vào Celery (xác minh cả unit tests và live Docker `422` / `404`).
   - **CS-01 Provider Wiring (Resolved)**: Nối `get_tagging_provider()` trong `src/ai-service/app/main.py` trả về `GeminiStructuredLlmProvider()` khi `settings.gemini_api_key` được cấu hình.
   - **TD-03 (Verified & Retained)**: Kiểm tra `generate_validated_path_with_retry` trong `app/llm_provider.py` — hàm vẫn đang được kiểm thử trực tiếp trong `tests/test_ai_pipeline.py` (3 assertions) nên được giữ lại để không làm vỡ regression suite.
3. **Frontend (`src/web`)**:
   - **CS-01 UI & Accessibility (`frontend-design`, `web-design-guidelines`)**: Bổ sung mô tả ngắn (`Textarea`), nút CTA `"Gợi ý chủ đề (AI)"` với trạng thái loading `"Đang phân tích…"`, vùng thông báo `aria-live="polite"`, danh sách checkbox chọn chủ đề liên quan kèm lý do gợi ý AI, và `focus-visible:ring-2` trên `src/web/src/pages/ClassDetailPage.tsx`.
   - `tsc -b`, `vite build` và `vitest run --run` (`5 files, 13 tests`) đều `PASS`.

---

## 2. Tuân thủ nguyên tắc bất biến (Phase 5–7 & Isolation Guardrails)

| Ràng buộc | Giá trị / Trạng thái | Kết quả xác minh |
|---|---|---|
| BKT Production Baseline (`src/ai-service/app/config.py`) | `P_L0=0.25`, `P_T=0.15`, `P_G=0.25`, `P_S=0.10`, `P_F=0.03`, `CORRECT_THRESHOLD=0.70` | **GIỮ NGUYÊN 100%** (đã đọc lại `config.py` lines 30–37) |
| Database cũ (`aiclassroom`) | `ai_analysis_jobs`: `22 PENDING`, `6 CANCELLED`; `learning_paths`: `9` | **KHÔNG BỊ ẢNH HƯỞNG** (đã kiểm tra lại bằng `psql` sau Docker test) |
| Redis cô lập Phase 6 | DB `3` (cache), DB `4` (Celery broker), DB `5` (Celery result); DB `0/1/2` giữ nguyên | **TUÂN THỦ** |
| Docker Compose recreation | Chỉ rebuild & recreate `--no-deps` 3 service `api`, `ai-service`, `ai-worker`; `postgres` và `redis` giữ nguyên | **TUÂN THỦ** |
| Phase 8 / Production Deploy / Git Push | Không thực hiện | **TUÂN THỦ** |

---

## 3. Sử dụng Frontend Skills (Bắt buộc)

| Skill đã đọc & áp dụng | Đường dẫn | Áp dụng thực tế trong `ClassDetailPage.tsx` |
|---|---|---|
| `frontend-design` | `E:\nam4\DA-hocmay\.agents\skills\frontend-design\SKILL.md` | CTA chủ động `"Gợi ý chủ đề (AI)"`, phân biệt trạng thái gợi ý thành công vs fallback hướng dẫn chọn thủ công, hierarchy rõ ràng trong modal đăng học liệu |
| `web-design-guidelines` | `E:\nam4\DA-hocmay\.agents\skills\web-design-guidelines\SKILL.md` | Gắn `htmlFor` cho `<label>`, placeholder kết thúc bằng `…`, loading text `"Đang phân tích…"`, `aria-hidden="true"` cho icon trang trí, `aria-live="polite"` cho phản hồi AI, `focus-visible:ring-2` cho `<select>`, `<input>`, checkbox |

---

## 4. Chi tiết thay đổi theo Workstream

### 4.1. Workstream A — Technical Debt Resolution

| Mã | File thay đổi | Thay đổi thực hiện | Kết quả |
|---|---|---|---|
| **F-08** | [main.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/main.py) | Thêm `uuid.UUID(body.job_id)` (`422`) và `_job_exists(body.job_id)` kiểm tra bảng `ai_analysis_jobs` (`404`) trước `analyze_job_task.delay(body.job_id)` | **PASS** (Unit test + Live Docker `422` & `404`) |
| **F-08 (test sync)** | [test_bkt_phase2.py](file:///E:/nam4/DA-hocmay/src/ai-service/tests/test_bkt_phase2.py), [test_f08_and_tagging_wiring.py](file:///E:/nam4/DA-hocmay/src/ai-service/tests/test_f08_and_tagging_wiring.py) | Cập nhật UUID hợp lệ trong `test_g5` và bổ sung 4 unit tests mới cho `F-08` và `get_tagging_provider()` | **PASS** (`92 passed, 1 skipped, 1 deselected`) |
| **TD-02** | [Api.IntegrationTests.csproj](file:///E:/nam4/DA-hocmay/tests/Api.IntegrationTests/Api.IntegrationTests.csproj) | Chuyển `<TargetFramework>` từ `net10.0` sang `net8.0` và `Microsoft.AspNetCore.Mvc.Testing` từ `10.0.5` sang `8.0.11` | **PASS** (`dotnet build` 0 errors) |
| **TD-03** | [llm_provider.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/llm_provider.py) | Kiểm tra tham chiếu `generate_validated_path_with_retry`: đang được test tại `test_ai_pipeline.py` (3 calls) | **RETAINED** (không xóa code đang được test) |

### 4.2. Workstream B — Backend Completion

| Mã | File thay đổi | Thay đổi thực hiện | Kết quả |
|---|---|---|---|
| **F-10** | [LearningPathService.cs](file:///E:/nam4/DA-hocmay/src/api/Modules/LearningPath/Application/LearningPathService.cs#L272-L276) | Chặn publish khi `path.Status is not ("DRAFT" or "PUBLISHED")`, ném `BusinessRuleException` (HTTP `422`) | **PASS** (Live Docker: `422 BUSINESS_RULE_VIOLATION` trên path `SUPERSEDED`) |
| **F-07** | [QuestionBankService.cs](file:///E:/nam4/DA-hocmay/src/api/Modules/QuestionBank/Application/QuestionBankService.cs#L200-L209) | Bắt `PostgresErrorCodes.UniqueViolation` (`23505`) và ném `ConflictException` (HTTP `409`) | **PASS** (Live Docker: `409 CONCURRENCY_CONFLICT` khi thêm prerequisite trùng) |
| **CS-01 (BE)** | [MaterialAndAssignmentService.cs](file:///E:/nam4/DA-hocmay/src/api/Modules/Classroom/Application/MaterialAndAssignmentService.cs), [ClassroomModule.cs](file:///E:/nam4/DA-hocmay/src/api/Modules/Classroom/Endpoints/ClassroomModule.cs) | Thêm `POST /api/v1/classes/{classId:guid}/materials/suggest-topics` (`RequireClassTeacher`), truy vấn topic hoạt động theo `subject_id`, gọi AI Service `/internal/materials/suggest-topics`, fallback an toàn nếu AI lỗi/thiếu cấu hình | **PASS** (Live Docker: `200`, `status="SUGGESTED"`, `model="gemini-3.1-flash-lite"`, `fallback_used=false`) |
| **CS-01 (AI)** | [main.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/main.py#L54-L57) | Nối `get_tagging_provider()` trả về `GeminiStructuredLlmProvider()` khi có `GEMINI_API_KEY` | **PASS** |

### 4.3. Workstream C — Frontend Completion

| Mã | File thay đổi | Thay đổi thực hiện | Kết quả |
|---|---|---|---|
| **CS-01 (FE) & A11y** | [ClassDetailPage.tsx](file:///E:/nam4/DA-hocmay/src/web/src/pages/ClassDetailPage.tsx) | Truyền `subjectId` vào `MaterialsTab`; thêm input `Mô tả ngắn`, nút `"Gợi ý chủ đề (AI)"`, danh sách checkbox topic kèm lý do gợi ý từ AI, `aria-live="polite"`, `focus-visible:ring-2`, và gửi `description` + `topicIds` khi tạo học liệu | **PASS** (`tsc -b`, `vite build`, `vitest` 13/13) |

---

## 5. Kết quả kiểm thử & xác minh (Verification Matrix)

| Kiểm tra | Lệnh / Phương thức | Kết quả quan sát thực tế |
|---|---|---|
| Backend Build | `dotnet build src/api/Api.Host/Api.Host.csproj --no-restore` + `dotnet build tests/Api.IntegrationTests/Api.IntegrationTests.csproj` | **PASS** (`0 Warning(s), 0 Error(s)`) |
| AI Service Unit Tests | `pytest src/ai-service/tests -k "not test_docker_container_e2e_api_redis_worker_postgres" -q` | **PASS** (`92 passed, 1 skipped, 1 deselected`) |
| Frontend Typecheck + Build + Test | `npx tsc --noEmit`, `npm run build`, `npm test -- --run` | **PASS** (`vite build` thành công; `5 test files, 13 tests passed`) |
| Docker Containers Health | `docker compose -f docker-compose.yml -f experiments/phase6/docker-compose.phase6.override.yml up -d --no-deps api ai-service ai-worker` | **PASS** (5/5 container `healthy`, `GET /health` -> `200` trên cả `5000` và `8000`) |
| Live `F-08` (AI Service) | `POST http://localhost:8000/internal/jobs/analyze` (`bad-uuid`, `00000000-0000-0000-0000-000000000999`) | **PASS** (`422` cho UUID sai định dạng, `404` cho job không tồn tại) |
| Live `F-07` (Backend → PG) | `POST http://localhost:5000/api/v1/topics/{id}/prerequisites` với cặp đã tồn tại | **PASS** (`409 CONCURRENCY_CONFLICT`) |
| Live `F-10` (Backend → PG) | `POST http://localhost:5000/api/v1/learning-paths/{supersededId}/publish` | **PASS** (`422 BUSINESS_RULE_VIOLATION`) |
| Live `CS-01` E2E (BE → AI → Gemini) | `POST http://localhost:5000/api/v1/classes/{classId}/materials/suggest-topics` | **PASS** (`200`, `status: "SUGGESTED"`, `model: "gemini-3.1-flash-lite"`) |
| Live Browser Preview (`localhost:5173`) | Vite dev server + `browser` subagent | **NOT RUN** (Chrome DevTools `DevToolsActivePort` không khả dụng vì Chrome remote debugging chưa bật trên máy host) |

---

## 6. Kết luận & Điều kiện sẵn sàng Phase 8

- **Verdict:** **PASS WITH LIMITATIONS**
- Toàn bộ lỗ hổng ưu tiên đã xử lý (`F-07`, `F-08`, `F-10`, `CS-01`, `TD-02`), được kiểm chứng bằng build, unit test và Docker integration test trực tiếp trên database cô lập `aiclassroom_phase6_test`.
- **Giới hạn còn lại:**
  1. Kiểm thử giao diện trực tiếp qua Chrome DevTools trên `http://localhost:5173` chưa chạy được do thiếu `DevToolsActivePort` (có thể kiểm tra thủ công bằng trình duyệt hoặc bật `chrome://inspect/#remote-debugging`).
  2. Các hạng mục ngoài phạm vi đợt này như `F-05` (secret dev mặc định trong `docker-compose.yml` cho môi trường local) vẫn giữ để không phá vỡ luồng dev local và cần thay bằng secret management thực tế khi triển khai production ở Phase 8.
