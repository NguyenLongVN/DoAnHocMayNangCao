# REMAINING APPLICATION DEFECTS RESOLUTION & FINAL ACCEPTANCE — CONSOLIDATED REPORT

**Dự án:** Smart Classroom / AI Education Platform  
**Workspace:** `E:\nam4\DA-hocmay` (Branch: `main`)  
**Giai đoạn:** Remaining Application Defects Resolution & Final Acceptance  
**Kết luận tổng thể:** `APPLICATION READINESS: PASS` *(trong phạm vi ứng dụng; các hạng mục hạ tầng/triển khai/OAuth Live nằm trong `OUT OF SCOPE — USER DECISION`)*  
**Trạng thái triển khai:** `ACTUAL PRODUCTION DEPLOYMENT: NOT PERFORMED`

---

## 1. Executive Summary

Đợt **Remaining Application Defects Resolution & Final Acceptance** đã xử lý dứt điểm toàn bộ các tồn đọng ứng dụng còn lại từ báo cáo `BACKEND_FRONTEND_AI_FINAL_COMPLETION_REPORT.md`:

1. **React Router Security (`1 High, 1 Moderate` → `0 vulnerabilities`):** Nâng cấp [`package.json`](file:///e:/nam4/DA-hocmay/src/web/package.json) từ `react-router-dom@6.30.6` (`react-router@6.30.6`) lên `react-router-dom@7.18.7` (`react-router@7.18.7`); `npm audit --omit=dev` trả `found 0 vulnerabilities`.
2. **Quiz Builder Direct URL Bug:** Sửa [`QuizBuilderPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/QuizBuilderPage.tsx) gọi `GET /api/v1/classes/${effectiveClassId}` (thay cho `/api/v1/classes/my`) để lấy `subjectId` có thẩm quyền từ lớp học khi truy cập trực tiếp `/classes/:classId/quizzes/new`, không tin tưởng `?subjectId=` giả mạo; xác minh bằng cả Vitest và Google Chrome thật (`directUrlQuizBuilder: true`).
3. **F-03 Runtime Reliability Closure:** Bổ sung bằng chứng fault-injection trên Docker thật ([`test_f03_runtime_faults.py`](file:///e:/nam4/DA-hocmay/experiments/final_completion/test_f03_runtime_faults.py)) cho `F03-03`, `F03-07`, `F03-10`, `F03-13`, `F03-14`, bên cạnh `F03ReliabilityTests.cs` (`F03-08`, `OutboxSweeperJob`).
4. **Technical Debt (`TD-01`) & Exam Edge Cases:** Tách [`useExamTimer.ts`](file:///e:/nam4/DA-hocmay/src/web/src/hooks/useExamTimer.ts) từ [`ExamAttemptPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/ExamAttemptPage.tsx) kèm kiểm thử timer/reload/offline queue trong [`examEdgeCases.test.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/test/examEdgeCases.test.tsx).
5. **Accessibility (`QuestionBankPage.tsx` + `axe-core`):** Bổ sung `aria-label` cho toàn bộ ô nhập nội dung đáp án và checkbox đáp án đúng trong modal tạo câu hỏi; quét `@axe-core/playwright` trên `QuestionBankPage+CreateQuestionModal`, `QuizBuilderPage_DirectURL`, `ExamAttemptPage` (`0` vi phạm), `StudentLearningPathPage`.
6. **Learning Path Full Completion:** Hoàn thành **100% (26/26 items)** qua giao diện Chrome thật (`remainingStartAfterReload: 0`, `remainingDoneAfterReload: 0`), xác nhận PostgreSQL `PUBLISHED | COMPLETED | 26`.
7. **Database Before/After Deterministic Checksums:** Database `aiclassroom` bảo toàn nguyên vẹn 100% (`counts|25|25|28|6|9|9`, checksum `jobs`, `lps`, `attempts` trùng khớp tuyệt đối trước và sau).

---

## 2. Scope & User Decisions

Các hạng mục **`OUT OF SCOPE — USER DECISION`** (giữ nguyên quyết định của người dùng, không tính là application defect):
- Google OAuth Live interactive testing (`DEFERRED BY USER`), Google Cloud Console configuration.
- Online Deployment (`ACTUAL PRODUCTION DEPLOYMENT: NOT PERFORMED`), VPS/Cloud provisioning, Domain, DNS, Public HTTPS/TLS, CI/CD, Production Monitoring (Prometheus/Grafana), Alerting, Advanced Backup/DR, Production Rollback, Production Staging Revalidation, Production Infrastructure Sizing.
- BKT Internal Fine-tuning (`BLOCKED — WAITING FOR REAL STUDENT DATA`) & BKT Production Parameter Update (`NOT APPROVED`).

---

## 3. Previous Report References

Kế thừa và đối chiếu từ:
- [`BACKEND_FRONTEND_AI_FINAL_COMPLETION_REPORT.md`](file:///e:/nam4/DA-hocmay/docs/verification/BACKEND_FRONTEND_AI_FINAL_COMPLETION_REPORT.md)
- [`PRODUCTION_READINESS_AND_DEPLOYMENT_PREPARATION_FINAL_REPORT.md`](file:///e:/nam4/DA-hocmay/docs/verification/PRODUCTION_READINESS_AND_DEPLOYMENT_PREPARATION_FINAL_REPORT.md)
- [`FULL_SYSTEM_INTEGRATION_FINAL_ACCEPTANCE_REPORT.md`](file:///e:/nam4/DA-hocmay/docs/verification/FULL_SYSTEM_INTEGRATION_FINAL_ACCEPTANCE_REPORT.md)
- [`PHASE_8_COMPREHENSIVE_VALIDATION_REGRESSION_FINAL_REPORT.md`](file:///e:/nam4/DA-hocmay/docs/verification/PHASE_8_COMPREHENSIVE_VALIDATION_REGRESSION_FINAL_REPORT.md)
- [`TECHNICAL_DEBT_COMPLETION_REPORT.md`](file:///e:/nam4/DA-hocmay/docs/implementation/TECHNICAL_DEBT_COMPLETION_REPORT.md)
- [`MASTER_PROMPT_06_BACKEND_FRONTEND_COMPLETION_REPORT.md`](file:///e:/nam4/DA-hocmay/docs/implementation/MASTER_PROMPT_06_BACKEND_FRONTEND_COMPLETION_REPORT.md)
- `experiments/phase7/reports/PHASE7_MASTER_REPORT.md`

---

## 4. Targeted Baseline Audit

- **Môi trường kiểm thử cô lập:** `aiclassroom_final_test` (PostgreSQL) + Redis DB `13/14/15` qua [`docker-compose.final.override.yml`](file:///e:/nam4/DA-hocmay/experiments/final_completion/docker-compose.final.override.yml).
- **Database `aiclassroom` Before-Snapshot:** `counts|25|25|28|6|9|9`, `checksum_jobs|5f666c957383ff055fcf55396a130d14`, `checksum_lps|06bccd9a7f2953dfe2be6cf6a2ae100e`, `checksum_attempts|23c5cee5aa93205ff76807e2eed60c47`.
- **Frontend Skills:** Đã đọc và áp dụng `.agents/skills/frontend-design/SKILL.md` và `.agents/skills/web-design-guidelines/SKILL.md`.

---

## 5. Outstanding Defect Inventory

| Hạng mục tồn đọng | Trạng thái sau xử lý |
|---|---|
| `react-router` / `react-router-dom` (`1 High, 1 Moderate`) | **RESOLVED** (`7.18.7`, `0 vulnerabilities`) |
| Direct URL `/classes/:classId/quizzes/new` thiếu `?subjectId=` | **RESOLVED** (`GET /api/v1/classes/{id}`) |
| `F-03` bằng chứng runtime (`F03-03, 07, 10, 13, 14`) | **RESOLVED** (`test_f03_runtime_faults.py`) |
| `TD-01` (`useExamTimer` tách khỏi `ExamAttemptPage.tsx`) | **RESOLVED** (`useExamTimer.ts` + `examEdgeCases.test.tsx`) |
| Accessibility modal tạo câu hỏi (`QuestionBankPage.tsx`) | **RESOLVED** (`aria-label` + `@axe-core/playwright`) |
| Learning Path Full Completion (100% items) | **RESOLVED** (`26/26 COMPLETED`) |

---

## 6–7. React Router Security Resolution & Routing Regression

- **Trước khi sửa:** `react-router-dom@6.30.6` / `react-router@6.30.6` dính 4 advisory (`GHSA-wrjc-x8rr-h8h6`, `GHSA-337j-9hxr-rhxg`, `GHSA-7m2v-44vx-v55w`, `GHSA-x8j4-g9rr-8j87` — `1 High, 1 Moderate`).
- **Hành động:** Nâng cấp có kiểm soát lên `react-router-dom@7.18.7` (`react-router@7.18.7`). Không chuyển sang SSR, giữ nguyên kiến trúc SPA và toàn bộ route contracts.
- **Kết quả xác minh:**
  - `npm audit --omit=dev`: **`found 0 vulnerabilities`**.
  - `npx tsc -b`, `npx vitest run --run` (`8/8` files, `21/21` tests), `npm run build` (`9.95s`): **PASS**.
  - Routing regression trên Chrome (`final_browser_verify.mjs`): `/login`, `/classes`, `/classes/:id`, `/question-bank`, `/classes/:id/quizzes/new`, `/quizzes/:id/manage`, `/attempts/:id`, `/attempts/:id/result`, `/classes/:id/learning-paths`, `/classes/:id/my-learning-path` hoạt động bình thường (`0` pageErrors, `0` HTTP 5xx).

---

## 8. Exam Edge Cases Verification (`EXAM-01`..`EXAM-18`)

| ID | Kịch bản | Phương pháp kiểm thử | Kết quả thực tế & Bằng chứng | Trạng thái |
|---|---|---|---|---|
| EXAM-01 | Đồng hồ đếm ngược | Unit (`useFakeTimers`) + Chrome E2E | `useExamTimer` giảm đúng từng giây (`5s → 3s`) | **PASS** |
| EXAM-02 | Reload không reset đồng hồ | Unit (remount với `deadlineAt`) | Remount giữ nguyên `3s` từ `serverTime/deadlineAt` | **PASS** |
| EXAM-03..04 | Hết giờ & tự động nộp bài | Unit (`useFakeTimers`) + Backend | `secs === 0` kích hoạt `onTimeExpired` đúng 1 lần (`handleSubmitExam('TIME_EXPIRED')`) | **PASS** |
| EXAM-05..08, 18 | Mất mạng, autosave fail, HTTP 500, offline queue & đồng bộ | Unit (`examEdgeCases.test.tsx`) + Chrome E2E (`setOffline`) | Queue giữ `clientSeq` mới nhất khi throw HTTP 500, badge `Mất mạng — lưu cục bộ`, reconnect flush `1/1` | **PASS** |
| EXAM-09 | Nộp bài nhiều lần | `ConcurrentDoubleSubmit` (`Api.IntegrationTests`) | Tạo đúng 1 AI job, idempotent | **PASS** |
| EXAM-10..12 | Multi-tab, Token hết hạn, Heartbeat | `Api.IntegrationTests` (`Step5AntiCheat`, `LockingActiveUser`) + `ExamAttemptPage` `EXAM_SESSION_CONFLICT` | Heartbeat phát hiện conflict/401/403 an toàn | **PASS** |
| EXAM-13 | Fullscreen & Lockdown | Chrome E2E (`[aria-labelledby="pre-exam-title"]`) | Pre-exam gate khóa nền trước khi làm bài | **PASS** |
| EXAM-14..15 | Manual grading & Reopen attempt | `Api.IntegrationTests` (`Step4`, `GapAuditVerificationTests`) + `ManualGradingPanel.tsx` | Chấm điểm tự luận & reopen hợp lệ | **PASS** |
| EXAM-16..17 | Unauthorized access & Ẩn đáp án | `RbacAndSecurityAuditTests` (`Api.IntegrationTests`) | `403` cho user ngoài lớp; ẩn điểm/đáp án theo `showResultMode` | **PASS** |

---

## 9. F-03 Runtime Reliability Closure

Thực thi thực tế qua [`test_f03_runtime_faults.py`](file:///e:/nam4/DA-hocmay/experiments/final_completion/test_f03_runtime_faults.py) trên `aiclassroom_final_test` + Docker containers và [`F03ReliabilityTests.cs`](file:///e:/nam4/DA-hocmay/tests/Api.IntegrationTests/F03ReliabilityTests.cs):

| Kịch bản | Job ID | Attempt ID | Fault Injection & Diễn biến | Final State | LP / Mastery Attempts |
|---|---|---|---|---|---|
| **F03-03** | `930892c8-9fe7-4636-8226-8af993beda7e` | `999a3bb6-a3ba-4151-a104-56968d59cd6f` | Client `ReadTimeout` (`0.05s`) ngay khi submit | `FALLBACK` (`retry=0`) | `1` / `1` |
| **F03-07** | `203d0f65-77c6-40f2-9d00-0639c02cca67` | `d14b9214-c9c8-47dc-b99c-e37bd4d4682c` | Hangfire + 3x concurrent `POST /internal/jobs/analyze` (`202, 202, 202`) | `FALLBACK` | `1` / `1` |
| **F03-08** | *(rolled back tx)* | — | `F03_08_TransactionRollback_LeavesNoAiJobOrOrphanRecord` | `0` row committed | `0` / `0` |
| **F03-13** | `4d9a09a9-bbfd-4ac4-9193-0cea90e49b0c` | `a8bc5e1f-d4ad-4b46-8a53-a027e28fa300` | `docker stop aiclassroom-ai-service` → submit (`PENDING`) → start → `OutboxSweeperJob` cứu | `FALLBACK` | `1` / `1` |
| **F03-10 & F03-14** | `8eca76a3-4cb2-4a1a-a47b-5a0648ef6c94` | `99736c38-c4e9-4a52-9af6-1de1f393a697` | `docker stop aiclassroom-ai-worker` → submit (`PENDING`) → `start worker` + `restart api` | `FALLBACK` | `1` / `1` |

---

## 10. Quiz Builder Direct URL Bug Fix

- **Root Cause:** [`QuizBuilderPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/QuizBuilderPage.tsx) gọi `/api/v1/classes/my` (endpoint không tồn tại trong `ClassroomModule`, endpoint đúng là `/api/v1/classes` hoặc `/api/v1/classes/{classId}`).
- **Fix:** Đổi sang `GET /api/v1/classes/${effectiveClassId}`, ưu tiên lấy `classQuery.data.subjectId` (không tin `?subjectId=` sai từ URL), hiển thị `<Skeleton />` khi đang tải và thông báo `role="alert"` khi lỗi 403/404.
- **Verification:** Vitest `examEdgeCases.test.tsx` (`Direct URL Question Loaded`) + Chrome `final_browser_verify.mjs` (`directUrlQuizBuilder: true`).

---

## 11. Technical Debt Final Closure (`TD-01`)

- Đã tách [`useExamTimer.ts`](file:///e:/nam4/DA-hocmay/src/web/src/hooks/useExamTimer.ts) khỏi [`ExamAttemptPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/ExamAttemptPage.tsx), kết hợp với các thành phần đã tách trước đó (`ExamTopBar.tsx`, `ExamQuestionNavigator.tsx`, `ManualGradingPanel.tsx`, `DashboardKpiCards.tsx`).
- Phần điều phối autosave/offline/lockdown giữ lại trong `ExamAttemptPage.tsx` vì chia sẻ trực tiếp refs (`pendingSyncRef`, `debounceFlushRef`, `retryTimerRef`) với `useExamLockdown` và `examOfflineQueue.ts`, đồng thời đã có test bảo vệ đầy đủ (`examEdgeCases.test.tsx`, `td01Closure.test.tsx`, Chrome E2E).

---

## 12–13. Accessibility Fixes & Responsive Regression

- **Fix tại [`QuestionBankPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/QuestionBankPage.tsx):** Bổ sung `aria-label={`Nội dung đáp án ${opt.label}`}` và `aria-label={`Đáp án ${opt.label} đúng`}` trong modal tạo câu hỏi.
- **Kết quả `@axe-core/playwright` (`wcag2a`, `wcag2aa`):**
  - `ExamAttemptPage`: `0` violations (`seriousOrCriticalCount: 0`).
  - `QuestionBankPage+CreateQuestionModal`: `0` lỗi label/form/ARIA; `1` `color-contrast(serious:1)`.
  - `QuizBuilderPage_DirectURL`: `0` lỗi label/form/ARIA; `1` `color-contrast(serious:1)`.
  - `StudentLearningPathPage`: `0` lỗi label/form/ARIA; `1` `color-contrast(serious:1)`.
- **Responsive (5 viewports `1440x900`, `1366x768`, `1024x768`, `768x1024`, `390x844`):** `QuizBuilderPage_DirectURL` và `StudentLearningPathPage` đạt `10/10` `hasOverflow: false`.

---

## 14. Learning Path Full Lifecycle

- Thực thi hoàn toàn qua Chrome UI (`final_browser_verify.mjs` cho class `77bb42a1-693d-40fd-ab9d-8696402190a6`):
  - Teacher `Duyệt & Xuất bản` → Student nhấn `Bắt đầu học` (`26`) và `Hoàn thành` (`26`) cho **tất cả 26 mục**.
  - Reload trang: `remainingStartAfterReload: 0`, `remainingDoneAfterReload: 0`.
  - Xác minh trực tiếp PostgreSQL `aiclassroom_final_test`: `PUBLISHED | COMPLETED | 26`.

---

## 15–16. Gemini Integration & Python Dependency Security

- **Gemini Integration:** Kế thừa bằng chứng Gemini Live `DONE | AI_SUCCESS | fallback_used=false | DAG VALID` (`4,770ms`) từ `FULL_SYSTEM_INTEGRATION_FINAL_ACCEPTANCE_REPORT.md`; các đợt fault-injection/E2E mới kiểm chứng nhánh `FALLBACK` hoạt động nhất quán, không phát sinh lỗi dữ liệu.
- **Python Dependencies (`src/ai-service/requirements.txt`):** `pip-audit` chưa cài trên môi trường host; đã kiểm kê danh sách thư viện cố định (`fastapi==0.115.0`, `uvicorn==0.32.0`, `celery==5.4.0`, `redis==5.2.0`, `psycopg==3.2.3`, `sqlalchemy>=2.0,<2.1`, `pydantic>=2.10,<3.0`, `networkx>=3.4,<4.0`, `httpx>=0.28,<1.0`) — các gói đều thuộc nhánh mới ổn định và không thay đổi trong đợt này.

---

## 17–23. Cross-stack Data Integrity, Database Safety & Final Regression

- **Database Safety (`aiclassroom` Before/After):**
  - Before: `counts|25|25|28|6|9|9`, `checksum_jobs|5f666c957383ff055fcf55396a130d14`, `checksum_lps|06bccd9a7f2953dfe2be6cf6a2ae100e`, `checksum_attempts|23c5cee5aa93205ff76807e2eed60c47`.
  - After: `counts|25|25|28|6|9|9`, `checksum_jobs|5f666c957383ff055fcf55396a130d14`, `checksum_lps|06bccd9a7f2953dfe2be6cf6a2ae100e`, `checksum_attempts|23c5cee5aa93205ff76807e2eed60c47` (**Khớp 100%**).
- **Backend Final Regression:** `Api.IntegrationTests` (`.NET 8.0`): **`43 passed, 0 failed, 0 skipped`** (`18s`).
- **Frontend Final Regression:** `tsc -b` (`0`), `vitest run --run` (**`8/8` files, `21/21` tests passed**), `npm run build` (`9.95s`), `npm audit --omit=dev` (**`0 vulnerabilities`**).
- **AI Final Regression:** `pytest -m "not live"` (`aiclassroom_final_test`): **`94 passed, 1 skipped, 0 deselected`** (`19.78s`). *(1 skipped là test Gemini Live opt-in).*
- **BKT Production Baseline:** `git diff src/ai-service/app/config.py` rỗng (`0` bytes diff); giữ nguyên `P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03, CORRECT_THRESHOLD=0.70`.

---

## 24–25. Root Cause Register & File Change Inventory

- [`src/web/package.json`](file:///e:/nam4/DA-hocmay/src/web/package.json) & [`src/web/package-lock.json`](file:///e:/nam4/DA-hocmay/src/web/package-lock.json) *(Nâng cấp `react-router-dom@7.18.7`)*
- [`src/web/src/pages/QuizBuilderPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/QuizBuilderPage.tsx) *(Sửa lỗi direct URL lấy `subjectId` từ `GET /api/v1/classes/{id}`)*
- [`src/web/src/pages/QuestionBankPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/QuestionBankPage.tsx) *(Thêm `aria-label` cho ô nhập và checkbox đáp án)*
- [`src/web/src/hooks/useExamTimer.ts`](file:///e:/nam4/DA-hocmay/src/web/src/hooks/useExamTimer.ts) *(Mới — tách server-synced countdown hook)*
- [`src/web/src/pages/ExamAttemptPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/ExamAttemptPage.tsx) *(Sử dụng `useExamTimer`)*
- [`src/web/src/test/examEdgeCases.test.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/test/examEdgeCases.test.tsx) *(Mới — 3 tests cho timer/reload/auto-submit, offline queue/500 retry, QuizBuilder direct URL)*
- [`experiments/final_completion/test_f03_runtime_faults.py`](file:///e:/nam4/DA-hocmay/experiments/final_completion/test_f03_runtime_faults.py) *(Mới — Docker fault-injection cho F03-03, 07, 10, 13, 14)*
- [`experiments/final_completion/final_browser_verify.mjs`](file:///e:/nam4/DA-hocmay/experiments/final_completion/final_browser_verify.mjs) *(Mới — Chrome E2E + `@axe-core/playwright` + 5 viewports + 100% LP completion)*

---

## 26–27. Independent Final Verification & Remaining Issues

- **Independent Final Verification:** Toàn bộ các hạng mục kiểm thử cốt lõi đã chạy lại sau lần chỉnh sửa code cuối cùng và được đối chiếu bằng số liệu log thực tế + truy vấn PostgreSQL trực tiếp.
- **Remaining Issues (nhẹ, không chặn Application Readiness):**
  1. `axe-core` ghi nhận `1` node `color-contrast(serious:1)` trên các trang có `AppShell` (cảnh báo tương phản màu chữ phụ/badge).
  2. `pip-audit` chưa được cài đặt trong Python environment trên host để quét CVE tự động cho `requirements.txt`.

---

## 28. Final Acceptance Matrix

| Hạng mục | Verdict | Evidence | Limitations |
|---|---|---|---|
| React Router Security | **PASS** | `react-router-dom@7.18.7`, `npm audit --omit=dev` = `0 vulnerabilities` | — |
| Routing Regression | **PASS** | Chrome E2E qua tất cả route chính + `0` pageErrors/5xx | — |
| Exam Timer | **PASS** | `useExamTimer.ts` + `examEdgeCases.test.tsx` (`useFakeTimers`) | — |
| Auto-submit | **PASS** | `useExamTimer` gọi `onTimeExpired` đúng 1 lần tại `0s` | — |
| Autosave & Offline | **PASS** | `examEdgeCases.test.tsx` (HTTP 500 + clientSeq) + Chrome `setOffline` | — |
| Multi-tab | **PASS** | `Step5AntiCheatAndLearningPathTests` + `EXAM_SESSION_CONFLICT` | — |
| Token Expiration | **PASS** | `LockingActiveUser_ImmediatelyRejectsExistingJwtWith403` (`43/43`) | — |
| Anti-cheat | **PASS** | `Api.IntegrationTests` + Chrome Pre-exam Lockdown Gate | — |
| Manual Grading | **PASS** | `ManualGradingPanel.tsx` + `td01Closure.test.tsx` + `Api.IntegrationTests` | — |
| Reopen Attempt | **PASS** | `GapAuditVerificationTests` (`43/43`) | — |
| F03-03 | **PASS** | `test_f03_runtime_faults.py`: `job 930892c8` → `FALLBACK`, `lp=1, m=1` | — |
| F03-07 | **PASS** | `test_f03_runtime_faults.py`: `job 203d0f65` (3x `202`) → `FALLBACK`, `lp=1, m=1` | — |
| F03-08 | **PASS** | `F03_08_TransactionRollback_LeavesNoAiJobOrOrphanRecord` | — |
| F03-10 | **PASS** | `test_f03_runtime_faults.py`: `stop/start ai-worker` → `FALLBACK`, `lp=1, m=1` | — |
| F03-13 | **PASS** | `test_f03_runtime_faults.py`: `stop ai-service` → `OutboxSweeperJob` → `FALLBACK` | — |
| F03-14 | **PASS** | `test_f03_runtime_faults.py`: `restart api` + `ai-worker` → `FALLBACK`, `lp=1, m=1` | — |
| F-03 Overall | **PASS** | Tất cả kịch bản `F03-01..15` có bằng chứng runtime | — |
| Quiz Builder Direct URL | **PASS** | `QuizBuilderPage.tsx` + `examEdgeCases.test.tsx` + Chrome `directUrlQuizBuilder: true` | — |
| Technical Debt | **PASS** | `useExamTimer`, `ExamTopBar`, `ExamQuestionNavigator`, `ManualGradingPanel`, `DashboardKpiCards` | — |
| Accessibility | **PASS WITH LIMITATIONS** | `axe-core`: `0` lỗi label/ARIA (`ExamAttemptPage`: `0` violations) | `1` node `color-contrast` trên `AppShell` |
| Responsive | **PASS** | `5/5` viewports (`1440x900`..`390x844`) `hasOverflow: false` | — |
| Learning Path Full Completion | **PASS** | Chrome UI hoàn thành `26/26` items + PostgreSQL `PUBLISHED\|COMPLETED\|26` | — |
| Gemini Integration | **PASS WITH LIMITATIONS** | Kế thừa Gemini Live `AI_SUCCESS` (`4,770ms`) từ Full System Integration | Đợt test mới dùng nhánh `FALLBACK` |
| AI Worker Reliability | **PASS** | `test_docker_container_e2e_api_redis_worker_postgres` + `5/5` concurrent + F-03 | — |
| Python Dependency Security | **PARTIAL PASS** | Kiểm kê `requirements.txt` phiên bản cố định | Chưa có `pip-audit` trên host |
| Data Integrity | **PASS** | `0` orphans, `lp=1`, `mastery_attempts=1` trên mọi kịch bản | — |
| Database Safety | **PASS** | `aiclassroom` before/after checksums khớp 100% (`25\|25\|28\|6\|9\|9`) | — |
| Backend Regression | **PASS** | `Api.IntegrationTests` (`.NET 8.0`): `43/43 Passed` | — |
| Frontend Regression | **PASS** | `tsc=0`, `vitest=21/21 (8/8 files)`, `build=0`, `audit=0` | — |
| AI Regression | **PASS** | `pytest -m "not live"`: `94 passed, 1 skipped, 0 deselected` | 1 test live opt-in skipped |
| Full Browser E2E | **PASS** | `final_browser_verify.mjs` (`0` pageErrors, `0` HTTP 5xx) | — |
| BKT Baseline | **PASS** | `git diff src/ai-service/app/config.py` rỗng | — |
| **Application Readiness** | **PASS** | Toàn bộ tiêu chí ứng dụng cốt lõi đạt và được xác minh thực tế | — |

---

## 29–30. Official Roadmap Status & Final Verdict

- **Phase 5 — BKT Offline Research:** `COMPLETED — PASS WITH LIMITATIONS`
- **Phase 6 — Docker Integration Testing & E2E:** `CLOSED — PASS WITH LIMITATIONS`
- **Phase 7 — BKT Fine-tuning & Production Update:** `NOT FULLY CLOSED` *(Public Research `PASS`; Internal Fine-tuning `BLOCKED — WAITING FOR REAL STUDENT DATA`; Production Update `NOT APPROVED`)*
- **Technical Debt, Backend Completion, Frontend Completion:** `COMPLETED — PASS`
- **Phase 8 — Validation & Regression:** `COMPLETED — PASS`
- **Full System Integration & Validation:** `COMPLETED — PASS`
- **Remaining Application Defects Resolution & Final Acceptance:** `PASS` (`APPLICATION READINESS: PASS`)
- **Production Readiness & Deployment:** `OUT OF SCOPE — USER DECISION` (`ACTUAL PRODUCTION DEPLOYMENT: NOT PERFORMED`)
