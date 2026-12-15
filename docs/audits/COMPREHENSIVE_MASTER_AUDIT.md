# BÁO CÁO KIỂM TOÁN TOÀN DIỆN DỰ ÁN — COMPREHENSIVE MASTER AUDIT

**Dự án:** Smart Classroom / AI Education Platform  
**Ngày kiểm toán:** `2026-12-14`  
**Chế độ:** **READ-ONLY AUDIT ONLY** (Không sửa source code, không thay đổi DB/schema, không thay đổi BKT baseline)  
**BKT Production Baseline (Bất biến):** `P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03, CORRECT_THRESHOLD=0.70`

---

## 1. Executive Summary

Dự án **Smart Classroom / AI Education Platform** đã có nền tảng kiến trúc vững chắc (ASP.NET Core Modular Monolith, React + TypeScript, Python FastAPI + Celery + PostgreSQL + Redis + Gemini Structured Output) và đã hoàn tất phần lớn các chức năng lõi từ Phase 1 đến Phase 7.4.5 (nghiên cứu công khai). Tuy nhiên, dự án **chưa sẵn sàng chuyển sang Phase 8 / Production Deployment** do còn các khoảng trống hoàn thiện sản phẩm và nợ kỹ thuật cần xử lý song song:

- **Build & Unit Tests hiện tại:**
  - Backend (`AiClassroom.sln`): `Build succeeded` (`0 Warning(s), 0 Error(s)`).
  - AI Service (`pytest` unit/module): `88 passed, 1 skipped, 1 deselected` (`test_docker_container_e2e_api_redis_worker_postgres` bị deselected do trỏ host DB mặc định).
  - Frontend (`tsc --noEmit` + `vitest`): `0` lỗi TypeScript, `13 passed` (`5/5` test files).
- **Tổng hợp phát hiện theo mức độ nghiêm trọng:**
  - **Critical (`1`):** `F-05` — Cấu hình `.env` hiện bật `ASPNETCORE_ENVIRONMENT=Development`, `AUTH_ENABLE_DEV_AUTH=true` và placeholder secrets (`JWT_SIGNING_KEY`, `AI_INTERNAL_API_KEY`) — bắt buộc chặn trước Production.
  - **High (`4`):** `TD-01` (`ExamService.cs` 1,119 dòng & `llm_provider.py` 1,118 dòng + `QuizBuilderPage.tsx` 1,038 dòng), `F-10` (Learning Path `REJECTED` vẫn publish thành `PUBLISHED`), `CS-01` (Phase 4 `/internal/materials/suggest-topics` chưa nối vào Backend/Frontend & `get_tagging_provider()` trả `None`), `FE-01` (Frontend `localhost:5173` chưa chạy & Google OAuth E2E trên trình duyệt là `NOT VERIFIED`).
  - **Medium (`6`):** `F-03` (unawaited fire-and-forget `_ = aiDispatcher.DispatchJobToAiServiceAsync(...)` và thiếu cơ chế quan sát lỗi dispatch), `F-07` (duplicate prerequisite trả HTTP `500`), `TD-02` (`tests/Api.IntegrationTests` target `net10.0` lệch `net8.0` của `src/api`), `TD-03` (legacy `generate_validated_path_with_retry` còn tồn tại song song trong `llm_provider.py`), `FE-02` (hardcode/cảnh báo `VITE_GOOGLE_CLIENT_ID`, chưa kiểm thử responsive/accessibility thực tế trên browser), `BKT-DATA-01` (dữ liệu nội bộ `aiclassroom` mới có `18` obs hợp lệ — `NOT READY`).
  - **Low (`3`):** `F-08` (nonexistent job UUID trả HTTP `202`), `F-09` (`last_assessed_at` lệch nhẹ `submitted_at`), `TD-04` (`AdminPage` / `AuditLog` phân trang cơ bản chưa có export/filter nâng cao).

---

## 2. Project Architecture & Current State

| Thành phần | Công nghệ & Cấu trúc thực tế | Trạng thái vận hành (lúc Audit) |
|---|---|---|
| **Frontend** (`src/web/`) | React 18 + TypeScript + Vite + Tailwind v4 + React Query + Zustand (`13` pages, `5` test files) | Build/Test PASS; **Vite dev server `localhost:5173` = `NOT_RUNNING`** |
| **Backend** (`src/api/`) | ASP.NET Core `net8.0` Modular Monolith: `Auth`, `Classroom`, `QuestionBank`, `Exam`, `LearningPath`, `Analytics` + `Shared.Kernel` + `Api.Host` + Hangfire | `aiclassroom-api` `running (healthy)`, `dotnet build` 0 lỗi |
| **AI Service & Worker** (`src/ai-service/`) | FastAPI + Celery + NetworkX + `httpx` Gemini (`gemini-3.1-flash-lite`) + BKT/Forget (`scoring/`) + `tagging/` | `aiclassroom-ai-service` & `aiclassroom-ai-worker` `running (healthy)` |
| **Data & Cache** | PostgreSQL (`29` bảng EF Core) + Redis (DB `0–2` cũ; DB `3–5` Phase 6 test) | `aiclassroom-postgres` & `aiclassroom-redis` `running (healthy)` |

---

## 3. Review of Previous Phase 5–7 Results

- **Phase 5 (`COMPLETE — PASS WITH LIMITATIONS`):** Hoàn thành nghiên cứu BKT 4 tham số trên ASSISTments 2015 (`Experiment B1`, `Test NLL=0.547662, AUC=0.662612, ECE=0.007369`) và Synthetic Forget Benchmark (`11` kịch bản + Ablation `F0..F3`). Tham số `B1` không đưa vào production.
- **Phase 6 (`CLOSED — PASS WITH LIMITATIONS`):** Hoàn thành kiểm thử Docker E2E cô lập (`aiclassroom_phase6_test`). `F-01`, `F-02`, `F-04`, `F-06`, `F-11` đã `VERIFIED`; `F-03`, `F-05`, `F-07..F-10` vẫn `OPEN`; Frontend browser E2E `BLOCKED / NOT RUN`.
- **Phase 7 (`NOT FULLY CLOSED`):**
  - `7.1`: Dữ liệu nội bộ `aiclassroom` chỉ có `18` obs hợp lệ (`NOT READY`).
  - `7.1R–7.3`: Xác minh & tải ASSISTments 2012–2013 (`2,711,602` obs sạch, `385,864` gaps `>= 1d`).
  - `7.4.1–7.4.5`: Nghiên cứu công khai **`COMPLETED / PASS`**; chốt **BKT5 (`init=3`) = Primary Research Model** (`Test NLL=0.576100, AUC=0.663791, ECE=0.012043`), **BKT4 = Comparison Model**, giữ nguyên Production Baseline (`0.25, 0.15, 0.25, 0.10, 0.03, 0.70`); Internal Fine-tuning = `BLOCKED / WAITING FOR SUFFICIENT REAL STUDENT DATA`; Production Update = `NOT APPROVED / NOT PERFORMED`.

---

## 4. Technical Debt Audit

| ID | Hạng mục & Bằng chứng thực tế | Module / Path | Trạng thái | Priority | Hướng xử lý đề xuất |
|---|---|---|---|---|---|
| **TD-01** | **God Classes / Files quá lớn:** `ExamService.cs` (`1,119` dòng), `llm_provider.py` (`1,118` dòng), `QuizBuilderPage.tsx` (`1,038` dòng), `ClassDetailPage.tsx` (`821` dòng), `ExamAttemptPage.tsx` (`792` dòng), `TeacherDashboardPage.tsx` (`759` dòng) | Backend / AI / FE | `PARTIALLY IMPLEMENTED` | **High** | Tách `ExamService` (Attempt/Grading/Reopen), tách `llm_provider.py` (Schemas/Validators/Client/Fallback), tách sub-components FE. |
| **TD-02** | **Lệch Target Framework ở Integration Test:** `Api.IntegrationTests` compile ra `net10.0` trong khi `Api.Host` và các Modules target `net8.0` (quan sát trong `dotnet build` output) | `tests/Api.IntegrationTests` | `IMPLEMENTED BUT NOT VERIFIED` | **Medium** | Đồng bộ `<TargetFramework>net8.0</TargetFramework>` và chạy toàn bộ `Api.IntegrationTests` trên DB test. |
| **TD-03** | **Dead / Legacy Code song song:** `generate_validated_path_with_retry` (`llm_provider.py:815-914`) tồn tại song song với `generate_phase3_recommendations_with_retry` | `src/ai-service/app/llm_provider.py` | `DEPRECATED` | **Medium** | Rà soát test phụ thuộc rồi loại bỏ hàm legacy nếu không còn dùng. |
| **F-03** | **Fire-and-forget Dispatch:** `ExamService.cs:671` gọi `_ = aiDispatcher.DispatchJobToAiServiceAsync(pendingAiJobId.Value, CancellationToken.None)` không await, nuốt task exception và phụ thuộc OutboxSweeper (2 phút) nếu HTTP fail | `src/api/Modules/Exam/Application/ExamService.cs` | `IMPLEMENTED BUT NOT VERIFIED` | **Medium** | Ghi nhận rõ giới hạn hoặc chuyển sang outbox thuần / Hangfire enqueue ngay thay vì `_ =`. |
| **F-07** | **Missing Domain Error Mapping:** `QuestionBankService.AddPrerequisiteAsync` (`line 176+`) không bắt Postgres unique violation `23505`, trả HTTP `500` khi trùng prerequisite | `src/api/Modules/QuestionBank/Application/QuestionBankService.cs` | `IMPLEMENTED BUT NOT VERIFIED` | **Medium** | Bắt `23505` và trả `409 Conflict` (`ConflictException`). |
| **F-08** | **Validation thiếu ở AI endpoint:** `main.py:67-70` (`POST /internal/jobs/analyze`) nhận bất kỳ string/UUID nào không tồn tại vẫn enqueue Celery và trả `202 Accepted` | `src/ai-service/app/main.py` | `IMPLEMENTED BUT NOT VERIFIED` | **Low** | Validate UUID format & tồn tại `job_id` trước khi `.delay()`. |

---

## 5. Backend Completion Audit

Toàn bộ **6 module Backend** đều đã có Endpoints, EF Core Configurations, Migrations, Services và Authorization policies:

| Module | Endpoints thực tế | Trạng thái | Khoảng trống / Lỗi cần xử lý |
|---|---|---|---|
| **M1 — Auth, Admin & Notifications** (`AuthModule.cs`) | `/api/v1/auth/*` (Google PKCE, callback, refresh, logout, dev-login), `/users/me`, `/admin/*` (`users`, `ai-config`, `audit-logs`), `/notifications/*` (list, read, SSE `stream`) | `COMPLETED & VERIFIED` *(trừ Google OAuth live & SSE browser)* | `F-05` cấu hình dev auth/secrets; chưa có endpoint xóa/lọc nâng cao cho notification/audit log. |
| **M2 — Classroom, Materials & Assignments** (`ClassroomModule.cs`) | `/api/v1/classes/*`, `/members/*`, `/materials`, `/uploads/*`, `/assignments/*`, `/submissions/*`, `/grade` | `COMPLETED & VERIFIED` | **Chưa tích hợp Phase 4 Auto-Tagging** (`/internal/materials/suggest-topics`) vào luồng upload/tạo material (`CS-01`). |
| **M3 — QuestionBank & Knowledge Graph** (`QuestionBankModule.cs`) | `/api/v1/subjects/*`, `/topics/*`, `/prerequisites` (POST/DELETE), `/questions/*` | `PARTIALLY IMPLEMENTED` | `F-07`: Duplicate prerequisite trả HTTP `500` thay vì `409`. |
| **M4 — Exam, Anti-Cheat & Grading** (`ExamModule.cs`) | `/quizzes/*`, `/attempts/*` (start, state, answers, submit, grade, events, result, heartbeat, reopen) | `COMPLETED & VERIFIED` | `ExamService.cs` quá lớn (`1,119` dòng); `F-03` fire-and-forget dispatch; `F-09` `last_assessed_at` lệch nhẹ `submitted_at`. |
| **M5 — LearningPath & AI Bridge** (`LearningPathModule.cs`) | `/my-learning-path`, `/my-progress`, `/learning-paths`, `PATCH /`, `/publish`, `/reject`, `/items/{id}/status`, `/practice` | `PARTIALLY IMPLEMENTED` | **`F-10` (High):** `LearningPathService.PublishLearningPathAsync` (`line 269-308`) không kiểm tra trạng thái hiện tại, cho phép publish cả LP `REJECTED` / `SUPERSEDED`. |
| **M6 — Analytics & Dashboard** (`AnalyticsModule.cs`) | `/dashboard/overview`, `/heatmap`, `/at-risk-students`, `/quizzes/{id}/violations`, `/attempts/{id}/violations`, `/dismiss`, `/decision` | `COMPLETED & VERIFIED` | Đã kiểm chứng API trong Phase 6; cần xác minh hiển thị chart trên FE thực tế. |

---

## 6. Frontend Completion Audit

- **Kiến trúc & Routing (`src/web/src/App.tsx`):** Đã có đủ `13` routes/pages cho Admin, Teacher, Student (`LoginPage`, `GoogleCallbackPage`, `LockedAccountPage`, `ClassesPage`, `ClassDetailPage`, `QuestionBankPage`, `QuizBuilderPage`, `ExamAttemptPage`, `AttemptResultPage`, `StudentLearningPathPage`, `TeacherLearningPathsPage`, `TeacherDashboardPage`, `ProfilePage`, `AdminPage`) với `ProtectedShell`, `AdminGuard`, `TeacherOrAdminGuard`.
- **API Integration (`api-client.ts`, `NotificationBell.tsx`):** Dùng `openapi-typescript` (`api.d.ts`), tự động refresh JWT khi `401`, xử lý `ACCOUNT_LOCKED`, hỗ trợ SSE `/api/v1/notifications/stream` kèm fallback polling `15s` và offline queue (`examOfflineQueue.ts`). Không phát hiện trang dùng dữ liệu giả/mock.
- **Trạng thái kiểm chứng thực tế (`FE-01`, `FE-02`):**
  - `npx tsc --noEmit` & `vitest` (`13 passed`) PASS trên code/jsdom.
  - Tuy nhiên **`localhost:5173` hiện `NOT_RUNNING`**, chưa chạy kiểm thử trình duyệt thật (Playwright/DevTools) cho các luồng Admin/Teacher/Student, Google OAuth PKCE live, responsive mobile/tablet, và accessibility → đánh dấu **`IMPLEMENTED BUT NOT VERIFIED` / `BLOCKED`**.
  - **Chức năng còn thiếu trên UI:** Chưa có UI gợi ý tag chủ đề tự động cho tài liệu (do `CS-01` chưa nối Phase 4 từ Backend).

---

## 7. Cross-Stack Integration Audit

| Luồng tích hợp | Trạng thái | Bằng chứng & Ghi nhận |
|---|---|---|
| `Backend ↔ PostgreSQL ↔ Redis ↔ Celery ↔ AI Service ↔ Gemini` | **COMPLETED & VERIFIED** | Đã chứng minh E2E ở Phase 6 `C3.4.7R`: `job=e0b66f38-...` đạt `DONE`, `source=AI`, `llm_status=AI_SUCCESS`, `fallback_used=false`, BKT mastery + DAG + LP nhất quán, `F-11 VERIFIED`. |
| `Backend ↔ AI Service (Phase 4 Material Auto-Tagging)` | **NOT IMPLEMENTED** (`CS-01`) | `ai-service` có `POST /internal/materials/suggest-topics`, nhưng `get_tagging_provider()` trả `None` (`main.py:54-55`) và cả `src/api/` lẫn `src/web/` đều **không gọi** endpoint này. |
| `Frontend ↔ Backend` (Runtime Browser) | **IMPLEMENTED BUT NOT VERIFIED** | `api.d.ts` khớp contract, unit test FE PASS, nhưng chưa test live trên browser (`localhost:5173` tắt). |

---

## 8. BKT Data Collection Readiness

- Kế thừa Phase 7.1 (`BKT_INTERNAL_DATA_AUDIT.md`):
  - Pipeline chuẩn hóa [normalizer.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/scoring/normalizer.py) đủ năng lực trích xuất `(student_id, topic_id, correct, timestamp)` từ `attempt_answers` + `quiz_attempts`, lọc `VOID`/`NEEDS_MANUAL`, chống trùng theo `source_id`.
  - Tuy nhiên tại thời điểm audit `aiclassroom` mới có **`18` quan sát hợp lệ** (`16` HS, `16/54` topics, `0` chuỗi `>= 3`, `0` khoảng nghỉ `>= 1 ngày`) → **`NOT READY`** cho internal fine-tuning.

---

## 9. Security, Performance & Reliability Findings

1. **Security (`F-05` — Critical trước Go-Live):** `.env` đang bật `ASPNETCORE_ENVIRONMENT=Development`, `AUTH_ENABLE_DEV_AUTH=true` và placeholder secrets (`JWT_SIGNING_KEY`, `AI_INTERNAL_API_KEY`). Cần checklist hardening trước production (dù `AuthModule.cs:113` đã chặn `/dev-login` khi `env.IsProduction()`).
2. **Performance & Maintainability:** Các file `1,000+` dòng (`ExamService.cs`, `llm_provider.py`, `QuizBuilderPage.tsx`) làm tăng độ phức tạp bảo trì; chưa chạy load test thực tế (`tests/load/` chưa chạy trong audit này → `NOT VERIFIED`).
3. **Reliability:** `F-11` (poison job retry vô hạn) đã `VERIFIED`; `F-03` (fire-and-forget `_ =`) và `F-10` (publish LP `REJECTED`) là 2 rủi ro nghiệp vụ/vận hành cần sửa ở Workstream A/B.

---

## 10. Test Coverage & Execution Results (Chạy tại thời điểm Audit)

| Bộ kiểm thử | Lệnh chạy | Kết quả thực tế |
|---|---|---|
| Backend Build | `dotnet build src/api/AiClassroom.sln --no-restore -v minimal` | **`Build succeeded. 0 Warning(s), 0 Error(s)`** (`13.98s`) |
| Backend Integration Tests | `tests/Api.IntegrationTests` | **`NOT RUN`** (chưa chạy ở audit read-only; cần đồng bộ `net10.0` → `net8.0`) |
| AI Service Unit/Module | `pytest src/ai-service/tests -k "not test_docker_container_e2e_api_redis_worker_postgres" -q` | **`88 passed, 1 skipped, 1 deselected`** (`11.23s`) |
| Frontend Typecheck & Tests | `npx tsc --noEmit; npm test -- --run` | **`0` TS errors; `5` files / `13 passed`** (`4.32s`) |
| Frontend Browser E2E | `http://localhost:5173` | **`BLOCKED / NOT RUN`** (`NOT_RUNNING`) |

---

## 11. Priority Matrix & Recommended Implementation Roadmap

| Thứ tự | Workstream | Hạng mục chính | Priority | Dependency |
|---|---|---|---|---|
| **1** | **Workstream B: Backend Completion** | Sửa `F-10` (chặn publish LP `REJECTED`/`SUPERSEDED`), sửa `F-07` (`409` cho duplicate prerequisite), nối Phase 4 `/internal/materials/suggest-topics` + wire `get_tagging_provider()` (`CS-01`) | **High** | Không bị chặn bởi dữ liệu BKT |
| **2** | **Workstream A: Technical Debt** | Tách `ExamService.cs` & `llm_provider.py`, xử lý `F-03` (fire-and-forget), sửa `F-08` (UUID validation), đồng bộ `Api.IntegrationTests` về `net8.0` (`TD-02`), dọn hàm legacy `TD-03` | **Medium–High** | Song song hoặc ngay sau #1 |
| **3** | **Workstream C: Frontend Completion** | Tách `QuizBuilderPage.tsx` / `ClassDetailPage.tsx`, thêm UI gợi ý tag tài liệu (nếu nối `CS-01`), chạy browser E2E kiểm chứng mọi luồng Admin/Teacher/Student, responsive & Google OAuth | **High** | Phụ thuộc Backend #1 cho phần tagging & `F-10` |
| **4** | **Workstream D: Cross-Stack Integration** | Chạy lại Docker E2E + Browser E2E + `Api.IntegrationTests` + Load test (`tests/load/`) + Security checklist (`F-05` production secrets) | **Critical (Pre-Phase 8)** | Phụ thuộc #1, #2, #3 |

---

## 12. Phase 8 Readiness Assessment & Final Conclusion

- **Đánh giá sẵn sàng Phase 8 (Validation & Regression):** **`NOT READY`**. Cần hoàn thành trước:
  1. Sửa **`F-10`** (chặn publish LP `REJECTED`) và **`F-07`** (`409` duplicate prerequisite).
  2. Quyết định & hoàn tất tích hợp **`CS-01`** (Phase 4 Material Auto-Tagging FE ↔ BE ↔ AI) hoặc chính thức ghi nhận phạm vi hoãn.
  3. Chạy thành công **Frontend Browser E2E** trên `localhost:5173` và **`Api.IntegrationTests`** (sau khi đồng bộ `net8.0`).
  4. Chuẩn bị cấu hình bảo mật production (**`F-05`**).
- **Kết luận cuối cùng:** Hệ thống đã có kiến trúc và AI Pipeline (BKT5 Baseline + Forget + DAG + Gemini Live + F-11) hoạt động ổn định trong Docker; nghiên cứu BKT công khai Phase 7 đã hoàn tất (`BKT5 = Primary Research Model`, `BKT4 = Comparison Model`, `Phase 7 = NOT FULLY CLOSED`). Các nhóm Technical Debt, Backend và Frontend có thể triển khai song song ngay theo lộ trình 4 Workstreams ở trên sau khi người dùng phê duyệt **Master Prompt 02**.
