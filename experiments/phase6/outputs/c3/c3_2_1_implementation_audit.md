# CHECKPOINT C3.2.1 – READ-ONLY IMPLEMENTATION AUDIT
## Backend (`ASP.NET Core`) → AI Service (`FastAPI`) → Broker (`Redis`) → Worker (`Celery`) → PostgreSQL

**Thời điểm audit:** `2026-12-09`  
**Chế độ:** READ-ONLY AUDIT (chỉ đọc mã nguồn, không ghi DB, không sửa code)  
**Phạm vi mã nguồn đã đọc trực tiếp:**
- Backend C#: `src/api/Modules/LearningPath/Application/AiAnalysisDispatcher.cs`, `OutboxSweeperJob.cs`, `Domain/LearningPathEntities.cs`, `Infrastructure/Configurations/LearningPathConfigurations.cs`, `Endpoints/LearningPathModule.cs`, `Modules/Exam/Application/ExamService.cs`, `Modules/Classroom/Application/MaterialAndAssignmentService.cs`, `Modules/Analytics/Application/AnalyticsService.cs`, `Api.Host/Program.cs`
- AI Service & Worker Python: `src/ai-service/app/main.py`, `app/config.py`, `app/worker.py`, `app/pipeline.py`

---

## 1. Audit Backend (`ASP.NET Core`)

### 1.1. Các điểm khởi tạo và cập nhật `ai_analysis_jobs`
1. **Khi học sinh nộp Quiz (`ExamService.SubmitAttemptCoreAsync`, dòng 648–672):**
   - Chỉ tạo job khi `lockedAttempt.AttemptMode == "GRADED"`.
   - Trong cùng database transaction (`tx`) với việc lưu `quiz_attempts`: chèn bản ghi vào `ai_analysis_jobs` (`job_type = 'PATH_RECOMMENDATION'`, `attempt_id = @AttemptId`, `submission_id = NULL`, `status = 'WAITING_MANUAL_GRADING'` nếu có câu tự luận cần chấm tay `needsManual == true`, ngược lại `'PENDING'`).
   - Sau `await tx.CommitAsync(ct)`: nếu `!needsManual`, gọi fire-and-forget `_ = aiDispatcher.DispatchJobToAiServiceAsync(pendingAiJobId.Value, CancellationToken.None)`.
2. **Khi giáo viên hoàn tất chấm tay Quiz (`ExamService.GradeManualAnswerAsync`, dòng 757–789):**
   - Nếu không còn câu nào ở trạng thái `PENDING`/`NEEDS_MANUAL`, cập nhật `ai_analysis_jobs`: `WAITING_MANUAL_GRADING -> PENDING`, `updated_at = now()`.
   - Sau `tx.CommitAsync(ct)`, gọi fire-and-forget `_ = aiDispatcher.DispatchJobToAiServiceAsync(promotedJobId.Value, CancellationToken.None)`.
3. **Khi giáo viên chấm Assignment (`MaterialAndAssignmentService.GradeSubmissionAsync`, dòng 347–353):**
   - Nếu Assignment có liên kết `assignment_topics`: gọi `aiDispatcher.EnqueueJobAsync(..., attemptId: null, submissionId: submission.Id, initialStatus: "PENDING", ct)` (`SaveChangesAsync`), sau đó gọi fire-and-forget `_ = aiDispatcher.DispatchJobToAiServiceAsync(jobId, ct)`.
   - *Lưu ý kỹ thuật (`F-03` đã ghi nhận từ C1):* chỗ gọi này truyền HTTP request `ct` thay vì `CancellationToken.None`, nên nếu request HTTP kết thúc sớm có thể hủy tác vụ HTTP gửi sang AI Service; khi đó `OutboxSweeperJob` sẽ phải cứu sau 2 phút.
4. **Khi giáo viên Void bài làm (`AnalyticsService.SetAttemptDecisionAsync` → `AiAnalysisDispatcher.RecalculateAfterVoidAsync`, dòng 65–82):**
   - Đánh dấu `CANCELLED` các job `WAITING_MANUAL_GRADING` hoặc `PENDING` gắn `attempt_id` đó.
   - Tạo một job `PENDING` mới (`attempt_id = NULL`, `submission_id = NULL`) để tính lại toàn bộ BKT từ các lần làm bài hợp lệ còn lại và `await DispatchJobToAiServiceAsync(jobId, ct)`.
5. **Khi giáo viên mở lại bài thi (`ExamService.ReopenAttemptAsync`, dòng 959–966):**
   - Đánh dấu `CANCELLED` các job `attempt_id = @AttemptId` đang ở `WAITING_MANUAL_GRADING` hoặc `PENDING`.

### 1.2. Cơ chế Dispatch HTTP & Outbox Sweeper
- **Payload & Headers (`AiAnalysisDispatcher.DispatchJobToAiServiceAsync`, dòng 43–63):**
  - Đọc `configuration["AiService:BaseUrl"]`. Nếu rỗng/null thì `return` âm thầm (đây từng là nguyên nhân lỗi `F-01` đã vá ở Compose).
  - Đọc `configuration["AiService:InternalToken"]` (mặc định fallback trong code là `"dev_internal_ai_key"`).
  - Dùng `HttpClient("AiService")` gửi `POST {BaseUrl}/internal/jobs/analyze` với header `X-Service-Token: <token>` và body JSON chỉ gồm `{"job_id": "<guid>"}` (không gửi kèm điểm số hay câu trả lời qua HTTP).
  - *Quan sát:* Không kiểm tra HTTP status trả về (`EnsureSuccessStatusCode` không được gọi) và không ghi lại trạng thái `DISPATCHED` trong DB ở Backend; chỉ log warning nếu ném `Exception`.
- **Outbox / Hangfire Recurring Job (`OutboxSweeperJob.SweepAsync`, đăng ký ở `Program.cs` dòng 292–295 với cron `*/2 * * * *`):**
  1. Giải cứu job kẹt `RUNNING`: `UPDATE ai_analysis_jobs SET status = 'PENDING', locked_at = NULL, updated_at = now() WHERE status = 'RUNNING' AND updated_at < now() - interval '5 minutes'`.
  2. Lấy tối đa `50` job thỏa `status = 'PENDING' AND updated_at < now() - interval '2 minutes'` theo `updated_at ASC` và gọi tuần tự `dispatcher.DispatchJobToAiServiceAsync(id)`.
  - *Quan sát:* `retry_count` trong bảng `ai_analysis_jobs` có cột (`DEFAULT 0`) nhưng hiện tại không được Backend hay Worker tăng khi sweep/retry.

---

## 2. Audit AI Service (`FastAPI`)

- **Endpoint tiếp nhận (`src/ai-service/app/main.py`, dòng 58–70):**
  - `POST /internal/jobs/analyze`, mặc định trả `202 Accepted` với body `{"status": "accepted", "job_id": body.job_id}`.
  - **Xác thực (`verify_internal_service_token`, dòng 43–47):** Kiểm tra header `X-Service-Token == settings.ai_internal_api_key`; nếu thiếu hoặc sai trả `401 Unauthorized` (`{"detail": "Invalid X-Service-Token"}`).
  - **Request Schema (`AnalyzeJobRequest`):** Yêu cầu `job_id: str` (JSON thiếu field hoặc sai kiểu sẽ trả `422 Unprocessable Entity`; Pydantic không ràng buộc định dạng `UUID` tại lớp schema).
- **Hành vi enqueue (`enqueue_analyze_job`):**
  - Chỉ nhận `job_id`, **không truy vấn PostgreSQL**, **không kiểm tra job có tồn tại hoặc đã `DONE`/`FALLBACK`/`CANCELLED` hay chưa**, **không chống enqueue trùng** ở lớp API.
  - Gọi trực tiếp `analyze_job_task.delay(body.job_id)` để đẩy task `ai.analyze_attempt` vào Redis Celery Broker (`CELERY_BROKER_URL`, trong Phase 6 là Redis DB `4`).
  - Nếu Redis Broker mất kết nối tại thời điểm gọi `.delay()`, ngoại lệ không bị bắt ở route handler (sẽ phát sinh HTTP 500).

---

## 3. Audit Celery Worker (`src/ai-service/app/worker.py` & `app/pipeline.py`)

- **Cấu hình Celery (`worker.py`):**
  - `Celery("aiclassroom_ai", broker=settings.celery_broker_url, backend=settings.celery_result_backend)`.
  - Task `@celery_app.task(name="ai.analyze_attempt")` (`analyze_job_task(job_id)`): không cấu hình `autoretry_for`/`max_retries` trong decorator; mở `Session` SQLAlchemy (`_engine` tới `DATABASE_URL`) và `redis.Redis.from_url(settings.redis_url)`, gọi `process_ai_job(job_id, db, r)`.
- **Vòng đời xử lý & Idempotency trong `process_ai_job` (`pipeline.py`, dòng 32–531):**
  1. **Truy vấn khóa hàng (`SELECT ... FROM ai_analysis_jobs WHERE id = :job_id FOR UPDATE`, dòng 40–50):**
     - *Lưu ý:* Nếu `job_id` là chuỗi không phải UUID hợp lệ, PostgreSQL sẽ ném lỗi `DataError` (`invalid input syntax for type uuid`) khiến task Celery thất bại.
     - Nếu không tìm thấy bản ghi trong DB -> trả `{"status": "NOT_FOUND"}` (không tạo bản ghi mới, không crash vòng lặp vô hạn).
     - **Kiểm tra terminal status (dòng 55–56):** Nếu `job["status"] in ("CANCELLED", "DONE", "FALLBACK")` -> **trả về ngay `{"status": job["status"]}`** (bỏ qua xử lý, đảm bảo idempotency cho job đã xong hoặc đã hủy).
  2. **Chuyển trạng thái `RUNNING` (dòng 58–62):**
     - Cập nhật `status = 'RUNNING', locked_at = now(), updated_at = now()` và **`db.commit()` ngay**.
     - *Hệ quả đồng thời:* Sau `db.commit()` ở dòng 62, row lock `FOR UPDATE` được giải phóng. Nếu có 2 Celery task cùng `job_id` chạy gần như đồng thời khi job còn `PENDING`, task thứ 2 nếu đọc sau thời điểm `db.commit()` sẽ thấy `status = 'RUNNING'` (không thuộc nhóm early-return), nên cũng đi tiếp xuống bước khóa tư vấn PostgreSQL dưới đây.
  3. **Kiểm tra lớp & học sinh (dòng 67–86):**
     - Nếu thiếu `classes`/`subjects`/`users` tương ứng -> cập nhật `status = 'FAILED', error_message = 'Class or student not found'`, `db.commit()`, trả `{"status": "FAILED"}`.
  4. **Khóa tuần tự BKT (`pg_advisory_xact_lock`, dòng 95–99):**
     - Thực thi `SELECT pg_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))`, khóa suốt transaction tới cuối hàm để tuần tự hóa `replay_student_class_from_db` và `INSERT ... ON CONFLICT DO UPDATE` vào `student_topic_mastery`.
  5. **Phân tích DAG + Quyết định LLM/Fallback (dòng 187–369):**
     - Xây dựng Knowledge DAG từ DB (`load_knowledge_dag_from_db`), chạy `analyze_root_knowledge_gaps`, ẩn danh hóa dữ liệu (`anonymizer.py`).
     - Chọn nhánh: `SKIPPED_NO_ACTIONABLE_DATA` (nếu rỗng hoặc chỉ toàn `INSUFFICIENT_DATA`), `AI_SUCCESS` từ Redis cache (`ai:cache:{fingerprint}`), `SKIPPED_ALL_STRONG` (toàn bộ `STRONG`), hoặc gọi `GeminiStructuredLlmProvider` nếu có `GEMINI_API_KEY`; khi thiếu `GEMINI_API_KEY` (hoặc circuit breaker mở / lỗi), chuyển sang `build_phase3_fallback_recommendation` (`source = "RULE_BASED"`, `llm_status = "FALLBACK_RULE_BASED"`).
  6. **Khóa Learning Path & Chống tạo trùng theo Job (`dòng 371–474`):**
     - Lấy thêm khóa `pg_advisory_xact_lock(hashtext('lp:' || :student_id || ':' || :class_id))`.
     - Kiểm tra `SELECT id FROM learning_paths WHERE generated_by_job_id = :job_id LIMIT 1`. Nếu đã tồn tại `existing_lp` thì **tái sử dụng `lp_id`**, bỏ qua việc chèn mới `learning_paths` và `learning_path_items` (đảm bảo không bao giờ tạo Learning Path trùng cho cùng `job_id` kể cả khi chạy đồng thời).
     - Bảo vệ `TEACHER_EDITED`: không ghi đè hoặc `SUPERSEDED` lộ trình đã do giáo viên xuất bản (`source = 'TEACHER_EDITED'`).
  7. **Cập nhật trạng thái cuối của Job (`dòng 475–512`):**
     - `final_job_status = "DONE"` nếu `source == "AI" or llm_status == "SKIPPED_ALL_STRONG"`; ngược lại `"FALLBACK"`.
     - Ghi `input_anonymized`, `fingerprint`, `result_summary`, `completed_at = now()`, `updated_at = now()`, và `db.commit()`.

---

## 4. Sơ đồ luồng thực tế (`Mermaid Sequence Diagram`)

```mermaid
sequenceDiagram
    participant Client as Học sinh / Giáo viên
    participant API as ASP.NET Core API
    participant DB as PostgreSQL (Test DB)
    participant Hangfire as OutboxSweeperJob (*/2m)
    participant AI as FastAPI AI Service
    participant Redis as Redis (DB 3/4/5)
    participant Worker as Celery Worker

    Client->>API: Submit Quiz / Hoàn tất chấm tay / Chấm Assignment
    API->>DB: Transaction: Lưu bài làm + INSERT ai_analysis_jobs (PENDING / WAITING_MANUAL_GRADING)
    API-->>Client: HTTP 200 (trả kết quả nộp/chấm, không chờ AI)
    API--)AI: Fire-and-forget POST /internal/jobs/analyze + X-Service-Token {job_id}

    alt Dispatch trực tiếp lỗi hoặc ct bị hủy
        Hangfire->>DB: Quét PENDING > 2 phút (hoặc RUNNING > 5 phút)
        Hangfire->>AI: POST /internal/jobs/analyze {job_id}
    end

    AI->>AI: Verify X-Service-Token (401 nếu thiếu/sai)
    AI->>Redis: Enqueue task ai.analyze_attempt(job_id) vào Celery Broker (DB 4)
    AI-->>API: 202 Accepted {status: "accepted", job_id}

    Redis->>Worker: Deliver task ai.analyze_attempt(job_id)
    Worker->>DB: SELECT ... FROM ai_analysis_jobs WHERE id=:job_id FOR UPDATE
    alt Job không tồn tại
        Worker-->>Redis: Return NOT_FOUND (result DB 5)
    else Status in (CANCELLED, DONE, FALLBACK)
        Worker-->>Redis: Return status hiện tại (idempotent skip)
    else Status = PENDING / RUNNING
        Worker->>DB: UPDATE status='RUNNING', locked_at=now() + COMMIT
        Worker->>DB: pg_advisory_xact_lock('bkt:student:class')
        Worker->>DB: Replay BKT từ DB + UPSERT student_topic_mastery
        Worker->>DB: Load Knowledge DAG + Root Gap Analysis
        Worker->>Redis: Đọc/ghi cache & quota (DB 3) nếu có actionable data
        Worker->>DB: pg_advisory_xact_lock('lp:student:class') + check generated_by_job_id
        Worker->>DB: INSERT learning_paths + learning_path_items (nếu chưa có)
        Worker->>DB: UPDATE ai_analysis_jobs status=DONE|FALLBACK, fingerprint, result_summary + COMMIT
        Worker-->>Redis: Lưu Celery result vào DB 5
    end
```

---

## 5. Điểm cần chú ý để kiểm chứng ở C3.2.2–C3.2.8
1. Khi gửi `POST /internal/jobs/analyze` với `job_id` là **UUID hợp lệ không tồn tại trong DB**, AI Service sẽ trả `202 Accepted` và Worker xử lý an toàn bằng cách trả `{"status": "NOT_FOUND"}` (không crash liên tục). Nếu gửi chuỗi **không phải UUID** (ví dụ `"not-a-uuid"`), AI Service vẫn nhận `202` do schema `job_id: str` nhưng Worker sẽ ném lỗi Postgres `DataError` — đây là điểm cần ghi nhận trung thực trong `TC-3.2-07` / `TC-3.2-08`.
2. Do `GEMINI_API_KEY` chưa được cấu hình và bài làm tối thiểu chỉ 1 lần/topic (`confidence < 0.30`), job đi qua nhánh `FALLBACK` (`SKIPPED_NO_ACTIONABLE_DATA`) nhưng Worker vẫn hoàn tất toàn bộ pipeline kỹ thuật (`DONE/FALLBACK`, `mastery`, `learning_path`) hợp lệ.
3. Khi kiểm thử concurrent duplicate dispatch (`TC-3.2-14`), cần xác minh `pg_advisory_xact_lock` + kiểm tra `generated_by_job_id` ngăn tuyệt đối việc sinh `2` Learning Path trùng cho cùng `job_id`, đồng thời ghi nhận xem task thứ 2 trả về trạng thái gì.
