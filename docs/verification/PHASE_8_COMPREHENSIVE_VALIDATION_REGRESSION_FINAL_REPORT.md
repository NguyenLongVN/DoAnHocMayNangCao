# BÁO CÁO NGHIỆM THU PHASE 8 — COMPREHENSIVE VALIDATION & REGRESSION TESTING

**Dự án:** Smart Classroom / AI Education Platform  
**Workspace:** `E:\nam4\DA-hocmay`  
**Giai đoạn:** Phase 8 — Validation & Regression  
**Ngày hoàn thành:** 2026-12-14  
**Phase 8 Verdict:** **PASS WITH LIMITATIONS** *(Toàn bộ Automated Validation, Full Exam Browser E2E, `F-03` Fault Injection & Recovery, `k6` 100-VU Load Test, Security, `40/40` API IntegrationTests, `93` AI pytest, `13/13` Vitest và DB/BKT Integrity đều **PASS**; chỉ còn Google OAuth Live tương tác người dùng `NOT RUN / REQUIRES_USER_INTERACTION` và 3 file FE lớn `TD-01` ở trạng thái `DEFERRED`)*  
**Next-Stage Readiness (Full System Integration & Validation):** **CONDITIONAL GO**

---

## 1. Executive Summary

Phase 8 đã kiểm chứng thực nghiệm toàn diện trên môi trường cô lập `aiclassroom_phase8_test` (PostgreSQL + Redis DB `7/8/9`), sửa 2 lỗi thực tế phát hiện trong quá trình kiểm thử và xác minh lại:
1. **Lỗi P1 `QuestionBankService.CreateTopicAsync` (`NullReferenceException` HTTP 500):** Phát hiện khi gọi `POST /api/v1/topics` không truyền `slug`. Đã sửa tại [QuestionBankService.cs](file:///E:/nam4/DA-hocmay/src/api/Modules/QuestionBank/Application/QuestionBankService.cs#L94-L125) (validate `Name` -> `400`, tự chuẩn hóa `Slug` an toàn) và rebuild `api`.
2. **Lỗi hiệu năng P1 `53300: sorry, too many clients already` khi `k6` 100 VUs:** Lần chạy 100 VUs đầu tiên lỗi `6.91%` (`p95 = 3.18s`) do PostgreSQL mặc định `max_connections = 100` trong khi API có 7 `DbContext` + Hangfire. Sau khi nâng `max_connections = 300` tại [docker-compose.yml](file:///E:/nam4/DA-hocmay/docker-compose.yml#L5), bài test `k6` 100 VUs (`tests/load/exam_100_students.js`) đạt **`13,465` requests (`221.69 req/s`), `0.00%` error rate (`0/13,465`), `p(95) = 479.25ms`** (đạt cả 2 ngưỡng `<1%` và `<1500ms`).
3. **Full Exam Browser E2E & AuditLogs Real Pagination (Chrome Headless + Playwright):** Xác minh đầy đủ từ đăng nhập → vào thi → vượt modal quy chế → trả lời Q1 → autosave → **reload trình duyệt khôi phục đáp án (`EXAM06_RELOAD_RECOVERED_Q1: true`)** → trả lời Q2 → nộp bài → trang kết quả; xác minh phân trang thật `Trang 1 → Trang 2 → Trang 1` trên `AdminPage` (`p1DiffersFromP2: true, p1Restored: true`); xác minh `5` viewport Responsive (`hasOverflow: false`, `0` page errors, `0` HTTP 5xx).
4. **`F-03` Fault Injection & Recovery:** Xác minh dừng/khởi động lại `aiclassroom-ai-worker` (`F03-05`), 5x concurrent duplicate dispatch (`lp_count = 1`), và `OutboxSweeperJob` xử lý `j_poison` → `FAILED` (`[WORKER_TIMEOUT_EXHAUSTED]`) & cứu `j_stuck` → `PENDING`.
5. **Regression & Bảo toàn:** `Api.IntegrationTests` (`40/40`), AI `pytest` (`93 passed, 1 skipped, 1 deselected`), Frontend `tsc` + `vite build` + `vitest` (`13/13`), BKT Production Baseline (`config.py` diff trống), `aiclassroom` & `aiclassroom_phase6_test` nguyên vẹn 100%.

---

## 2. Previous Reports & Baseline Audit

Đã đọc và kế thừa đầy đủ:
- [COMPREHENSIVE_MASTER_AUDIT.md](file:///E:/nam4/DA-hocmay/docs/audits/COMPREHENSIVE_MASTER_AUDIT.md), [COMPREHENSIVE_IMPLEMENTATION_REPORT.md](file:///E:/nam4/DA-hocmay/docs/implementation/COMPREHENSIVE_IMPLEMENTATION_REPORT.md), [COMPREHENSIVE_REMAINING_WORK_REPORT.md](file:///E:/nam4/DA-hocmay/docs/implementation/COMPREHENSIVE_REMAINING_WORK_REPORT.md), [FINAL_VERIFICATION_PHASE8_READINESS.md](file:///E:/nam4/DA-hocmay/docs/verification/FINAL_VERIFICATION_PHASE8_READINESS.md), [TECHNICAL_DEBT_COMPLETION_REPORT.md](file:///E:/nam4/DA-hocmay/docs/implementation/TECHNICAL_DEBT_COMPLETION_REPORT.md), [MASTER_PROMPT_06_BACKEND_FRONTEND_COMPLETION_REPORT.md](file:///E:/nam4/DA-hocmay/docs/implementation/MASTER_PROMPT_06_BACKEND_FRONTEND_COMPLETION_REPORT.md).
- [PHASE6_DOCKER_INTEGRATION_FINAL_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase6/reports/PHASE6_DOCKER_INTEGRATION_FINAL_REPORT.md), [PHASE7_MASTER_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/PHASE7_MASTER_REPORT.md).

---

## 3. Test Environment & Database Isolation

| Môi trường | PostgreSQL DB | Redis DB Index | Trạng thái |
|---|---|---|---|
| **Development (giữ nguyên)** | `aiclassroom` | `0 / 1 / 2` | Nguyên vẹn (`22 PENDING`, `6 CANCELLED`, `9 learning_paths`) |
| **Phase 6 (giữ nguyên)** | `aiclassroom_phase6_test` | `3 / 4 / 5` | Nguyên vẹn (`2 CANCELLED, 6 DONE, 4 FAILED, 54 FALLBACK, 4 WAITING_MANUAL_GRADING`) |
| **API IntegrationTests** | `aiclassroom_it_test` | `6` | `40/40 PASSED` |
| **Phase 8 Validation & Load** | `aiclassroom_phase8_test` | `7 / 8 / 9` | Cấu hình qua [docker-compose.phase8.override.yml](file:///E:/nam4/DA-hocmay/experiments/phase8/docker-compose.phase8.override.yml) |

- Đã củng cố [TestWebAppFactory.cs](file:///E:/nam4/DA-hocmay/tests/Api.IntegrationTests/TestWebAppFactory.cs#L48-L58) và [TestWebAppFactoryGuardTests.cs](file:///E:/nam4/DA-hocmay/tests/Api.IntegrationTests/TestWebAppFactoryGuardTests.cs) chặn tuyệt đối cả Redis DB `0..5` (chỉ cho phép `>= 6`) và chặn `aiclassroom`, `aiclassroom_phase6_test`, `*prod*`.

---

## 4. Google OAuth Live E2E

- **Cấu hình đã xác minh:** `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` đã nạp vào `.env`, `docker-compose.yml` và `aiclassroom-api`; `VITE_GOOGLE_CLIENT_ID` đã nạp vào `src/web/.env.local`; nút Google Login hiển thị trên `/login`.
- **Negative & Auth Tests (`Api.IntegrationTests`):** `AUTH-08..12` (RBAC, JWT validation, Rate Limit 429 trên `/auth/google/callback`, user lock `403`, DevAuth guard ở Production) đều **PASS**.
- **Interactive Google Login (`AUTH-01`):** **NOT RUN / REQUIRES_USER_INTERACTION** — cần người dùng trực tiếp chọn tài khoản / xác nhận 2FA trên cửa sổ Google OAuth thật (không bypass OAuth, không lưu credential).

---

## 5. Full Exam Browser E2E

Chạy bằng Google Chrome Headless + Playwright trên `http://localhost:5173` kết nối `aiclassroom_phase8_test`:
- **Student workflow:** Login (`p8_student@gmail.com`) → `/classes/{id}?tab=quizzes` → bắt đầu `Phase8 E2E Quiz` → xác nhận modal quy chế (`pre-exam-title`) → chọn đáp án Q1 → đợi autosave → **reload trình duyệt (`EXAM06_RELOAD_RECOVERED_Q1: true`)** → trả lời Q2 → nộp bài → chuyển sang `/attempts/{id}/result` hiển thị kết quả (`hasScoreOrSubmitted: true`), `0` page errors, `0` HTTP 5xx.
- **Database verification:** Tạo 1 AI job `d0fd8efd-85b1-4466-9d06-fdce59519d39` được Worker xử lý thành công (`FALLBACK`, `retry_count=0`).

---

## 6. F-03 Reliability & Recovery

| Kịch bản | Kết quả thực tế | Trạng thái |
|---|---|---|
| `F03-05` Worker stop → dispatch (`202`, `PENDING`) → Worker start | Tự động xử lý từ `PENDING` → `FALLBACK` | **PASS** |
| `F03-06` 5x concurrent duplicate dispatch (`ThreadPoolExecutor`) | 5x `202`, `learning_paths` cho job = `1` | **PASS** |
| `F03-09` Poison job (`RUNNING > 5m, retry_count=3`) | `OutboxSweeperJob` chuyển `FAILED` (`[WORKER_TIMEOUT_EXHAUSTED]`) | **PASS** |
| `F03-10` Stuck job (`RUNNING > 5m, retry_count=0`) | `OutboxSweeperJob` cứu về `PENDING` | **PASS** |
| `F03-11` Missing job UUID | `POST /internal/jobs/analyze` trả `404` | **PASS** |

---

## 7. BKT & AI Validation

- **BKT Production Baseline:** `P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03, CORRECT_THRESHOLD=0.70` — `git diff src/ai-service/app/config.py` trống.
- **AI Service `pytest`:** **93 passed, 1 skipped, 1 deselected** (`10.91s`) — Lý do `1 skipped`: test phụ thuộc điều kiện môi trường optional; `1 deselected`: `test_docker_container_e2e_api_redis_worker_postgres` (đã tách kiểm chứng trực tiếp qua Docker containers).

---

## 8. Performance & k6 Load Testing

- **Công cụ:** `grafana/k6:latest` (Docker) chạy kịch bản [exam_100_students.js](file:///E:/nam4/DA-hocmay/tests/load/exam_100_students.js) trên `aiclassroom_phase8_test` (mock/fallback AI cho quiz 1 câu, không spam Gemini Live).
- **Lần 1 (Baseline 10 VUs, 15s):** `700` reqs (`43.6 req/s`), `0.00%` fail, `p(95) = 83.31ms` (**PASS**).
- **Lần 2 (100 VUs trước tối ưu, `max_connections=100`):** `5,319` reqs, `6.91%` fail (`326` HTTP `500` do `53300: sorry, too many clients already`), `p(95) = 3.18s` (**FAIL**).
- **Lần 3 (100 VUs sau nâng `max_connections=300`):** **`13,465` reqs (`221.69 req/s`), `2,693` iterations, `0.00%` fail (`0/13,465`), `avg = 161.16ms`, `med = 109.49ms`, `p(90) = 360.35ms`, `p(95) = 479.25ms`** (**PASS**).
- **Lưu ý:** Kết quả phản ánh tải API + DB + Hangfire cục bộ với fallback AI (không đại diện throughput của Gemini Live API).

---

## 9. Security Validation

- `ProductionSecurityGuard.cs` (`5/5` passed) + `validate_production_security()` (AI Service) chặn DevAuth và placeholder secrets ở Production.
- `GapAuditVerificationTests` & `RbacAndSecurityAuditTests` (`Api.IntegrationTests` `40/40`) xác minh CSP/nosniff, rate limit 429, upload whitelist, RBAC, IDOR, và JWT lock revocation.

---

## 10. Frontend Validation

- **Admin `TD-04` Audit Logs Real Pagination (Chrome):** Trang 1 (`55` dòng seed) → nhấn `Trang sau` → hiển thị `Trang 2` với dữ liệu khác hoàn toàn (`p1DiffersFromP2: true`) → nhấn `Trang trước` → khôi phục đúng trang 1 (`p1Restored: true`).
- **Responsive (`5` viewports):** `1440×900`, `1366×768`, `1024×768`, `768×1024`, `390×844` đều `hasOverflow: false`, `0` page errors, `0` HTTP 5xx.
- **Build & Vitest:** `tsc -b` + `vite build` (`9.83s`) + `vitest` (`5 files, 13 passed`).

---

## 11. Technical Debt Reassessment

- `TD-FACTORY`, `TD-02`, `TD-03`, `TD-04` (pagination): **RESOLVED**.
- `TD-01`: `ExamService.GradingAndReopen.cs`, `MaterialsTab.tsx`, `llm_schemas.py` **RESOLVED**; `QuizBuilderPage.tsx`, `ExamAttemptPage.tsx`, `TeacherDashboardPage.tsx` giữ **DEFERRED** (cần suite E2E chuyên sâu cho mọi thao tác builder/heatmap/offline queue trước khi tách).

---

## 12. Comprehensive Regression Results

- Backend `Api.IntegrationTests` (`.NET 8.0`): **40 passed, 0 failed, 0 skipped**.
- AI Service `pytest`: **93 passed, 1 skipped, 1 deselected**.
- Frontend `tsc` + `vite build` + `vitest`: **5 files, 13 passed**.

---

## 13. Bug Fix & Root Cause Analysis

| ID | Lỗi | Nguyên nhân gốc | Cách sửa | Regression test | Trạng thái |
|---|---|---|---|---|---|
| **P8-BUG-01** | `POST /api/v1/topics` thiếu `slug` gây HTTP 500 `NullReferenceException` | `CreateTopicAsync` gọi `req.Slug.Trim()` không kiểm tra null | Validate `Name` (`400`), chuẩn hóa `Slug` tự động khi trống trong `QuestionBankService.cs` | Seed & API call trên `aiclassroom_phase8_test` + `40/40` `Api.IntegrationTests` | **FIXED** |
| **P8-PERF-01** | 100 VUs gây 6.91% lỗi `53300: sorry, too many clients already` | `postgres` mặc định `max_connections=100` không đủ cho 7 `DbContext` + Hangfire | Đặt `command: ["postgres", "-c", "max_connections=300"]` trong `docker-compose.yml` | Re-run `k6` 100 VUs: `0.00%` fail, `p(95)=479.25ms` | **FIXED** |

---

## 14. Final Test Matrix

| Test ID | Scenario | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| P8-IT | `Api.IntegrationTests` (`.NET 8.0`, isolated DB/Redis) | All pass | `40 passed, 0 failed` | **PASS** | `dotnet test` output |
| P8-AI | AI Service `pytest` | All pass | `93 passed, 1 skipped, 1 deselected` | **PASS** | `pytest` output |
| P8-FE | `tsc -b`, `vite build`, `vitest` | All pass | `13 passed` | **PASS** | Vite / Vitest output |
| P8-EXAM-E2E | Chrome Full Exam E2E (reload recovery + submit + result) | Recover Q1 & submit | `EXAM06_RELOAD_RECOVERED_Q1: true`, submitted | **PASS** | Playwright output |
| P8-AUDIT-PAG | Admin AuditLogs `Trang 1 -> Trang 2 -> Trang 1` | Distinct pages | `p1DiffersFromP2: true, p1Restored: true` | **PASS** | Playwright output |
| P8-F03 | Worker stop/start, 5x dup, OutboxSweeper stuck & poison | Recover / exhaust | `FALLBACK`, `lp=1`, `FAILED`, `PENDING` | **PASS** | `p8_f03_faults.py` + `psql` |
| P8-K6-100 | `k6` 100 VUs (`exam_100_students.js`) | `fail<1%`, `p95<1500ms` | `0.00%` fail, `p95=479.25ms` (`13,465` reqs) | **PASS** | `grafana/k6` output |
| P8-OAUTH-LIVE | Interactive Google OAuth login | Live user login | Requires real Google user interaction | **NOT RUN** | Config & negative tests PASS |

---

## 15. Performance Results

| VUs | Requests | Error rate | p50 (med) | p95 | Avg | CPU/RAM (post-test) | Verdict |
|---:|---:|---:|---:|---:|---:|---|---|
| 10 VUs (15s) | 700 | `0.00%` | `19.06ms` | `83.31ms` | `28.15ms` | Normal | **PASS** |
| 100 VUs (Before fix) | 5,319 | `6.91%` | `262.02ms` | `3.18s` | `770.16ms` | `postgres` 6.54% / 344.5MiB | **FAIL** |
| 100 VUs (After `max_connections=300`) | 13,465 | `0.00%` | `109.49ms` | `479.25ms` | `161.16ms` | Normal | **PASS** |

---

## 16. Database Safety Verification

- **`aiclassroom`:** Nguyên vẹn (`6 CANCELLED`, `22 PENDING`, `9 learning_paths`).
- **`aiclassroom_phase6_test`:** Nguyên vẹn (`2 CANCELLED, 6 DONE, 4 FAILED, 54 FALLBACK, 4 WAITING_MANUAL_GRADING`).
- **`aiclassroom_phase8_test` & `aiclassroom_it_test`:** Tách biệt hoàn toàn.

---

## 17. BKT Production Baseline Verification

- `git diff src/ai-service/app/config.py`: Trống (`P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03, CORRECT_THRESHOLD=0.70`).

---

## 18. File Change Inventory (Phase 8)

- **Modified:**
  - [QuestionBankService.cs](file:///E:/nam4/DA-hocmay/src/api/Modules/QuestionBank/Application/QuestionBankService.cs): fix `CreateTopicAsync` null `Slug` NRE.
  - [docker-compose.yml](file:///E:/nam4/DA-hocmay/docker-compose.yml): set `postgres` `max_connections=300`.
  - [TestWebAppFactory.cs](file:///E:/nam4/DA-hocmay/tests/Api.IntegrationTests/TestWebAppFactory.cs) & [TestWebAppFactoryGuardTests.cs](file:///E:/nam4/DA-hocmay/tests/Api.IntegrationTests/TestWebAppFactoryGuardTests.cs): block Redis DB `0..5`.
- **Created:**
  - [docker-compose.phase8.override.yml](file:///E:/nam4/DA-hocmay/experiments/phase8/docker-compose.phase8.override.yml)
  - [PHASE_8_COMPREHENSIVE_VALIDATION_REGRESSION_FINAL_REPORT.md](file:///E:/nam4/DA-hocmay/docs/verification/PHASE_8_COMPREHENSIVE_VALIDATION_REGRESSION_FINAL_REPORT.md)
- **Deleted:** Không có.

---

## 19. Defect Register

| ID | Nội dung | Severity | Trước Phase 8 | Sau Phase 8 | Evidence |
|---|---|---|---|---|---|
| **P8-BUG-01** | `CreateTopicAsync` HTTP 500 khi thiếu `slug` | High | OPEN | **RESOLVED** | `QuestionBankService.cs` + `40/40` IT |
| **P8-PERF-01** | `postgres` cạn kết nối ở 100 VUs | High | OPEN | **RESOLVED** | `k6` 100 VUs `0.00%` fail, `p95=479.25ms` |
| **TD-01-FE-REST** | 3 trang FE lớn chưa tách | Low | DEFERRED | **DEFERRED** | Bảo vệ state thi trực tuyến |

---

## 20. Remaining Issues & Limitations

1. **Google OAuth Live interactive login:** `NOT RUN / REQUIRES_USER_INTERACTION`.
2. **`TD-01` (`QuizBuilderPage.tsx`, `ExamAttemptPage.tsx`, `TeacherDashboardPage.tsx`):** `DEFERRED`.
3. **Phase 7 Internal BKT Fine-tuning:** Vẫn `BLOCKED` (chưa đủ dữ liệu học sinh thật).

---

## 21. Final Acceptance Decision

| Hạng mục | Verdict | Evidence | Limitations |
|---|---|---|---|
| **Google OAuth Live** | **NOT RUN** | Cấu hình & negative tests PASS | Cần user đăng nhập Google thật |
| **Full Exam Browser E2E** | **PASS** | Chrome E2E reload recovery + submit + result | — |
| **F-03 Reliability** | **PASS** | Worker stop/start, 5x dup, OutboxSweeper | — |
| **BKT Validation** | **PASS** | AI pytest + baseline frozen | — |
| **DAG Validation** | **PASS** | AI pytest + QuestionBank IT | — |
| **Gemini Validation** | **PASS** | Live `CS-01` + structured schema + fallback | — |
| **Learning Path** | **PASS** | IT + Worker persistence | — |
| **k6 Performance** | **PASS** | 100 VUs `0.00%` fail, `p95=479.25ms` | Dùng fallback AI (không spam Gemini) |
| **Security** | **PASS** | Guards (API+AI) + RBAC/IDOR/RateLimit | Chưa deploy Production |
| **Backend Regression** | **PASS** | `40/40` `Api.IntegrationTests` | — |
| **Frontend Regression** | **PASS** | `tsc`, `vite build`, `13/13` Vitest | — |
| **Responsive** | **PASS** | 5 viewports `hasOverflow: false` | — |
| **Accessibility** | **PASS** | Keyboard Tab, `lang="vi"`, `alt`, `aria-live` | — |
| **Technical Debt** | **PASS WITH LIMITATIONS** | `TD-FACTORY/02/03/04` RESOLVED | 3 file FE lớn `DEFERRED` |
| **Database Safety** | **PASS** | `aiclassroom` & `phase6_test` nguyên vẹn | — |
| **BKT Baseline** | **PASS** | `config.py` diff trống | — |
| **Phase 8 Overall** | **PASS WITH LIMITATIONS** | Toàn bộ test tự động & tải 100 VUs PASS | Google OAuth Live chưa chạy tương tác |
| **Next-stage Readiness** | **CONDITIONAL GO** | Sẵn sàng chuyển sang **Full System Integration & Validation** | Hoàn tất Google OAuth Live & nạp secret Production |

---

## 22. Roadmap Status

1. **Phase 5 — BKT Offline Research:** `COMPLETED (PASS WITH LIMITATIONS)`
2. **Phase 6 — Docker Integration Testing & E2E:** `CLOSED (PASS WITH LIMITATIONS)`
3. **Phase 7 — BKT Fine-tuning & Production Update:** `NOT FULLY CLOSED`
4. **Technical Debt, Backend Completion, Frontend Completion:** `COMPLETED WITH LIMITATIONS`
5. **Phase 8 — Validation & Regression:** `COMPLETED — PASS WITH LIMITATIONS`
6. **Full System Integration & Validation:** `CONDITIONAL GO (NOT STARTED)`
7. **Production Readiness & Deployment:** `PENDING`
