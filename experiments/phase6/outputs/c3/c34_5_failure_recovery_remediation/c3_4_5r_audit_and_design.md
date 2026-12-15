# BÁO CÁO AUDIT & THIẾT KẾ REMEDIATION F-11 (C3.4.5R)

**Dự án:** Smart Classroom / AI Education Platform  
**Defect:** `F-11` (`High`) — Poison Job Retry Vô Hạn  
**Trạng thái sau kiểm chứng:** **`VERIFIED`** (`8/8` Docker D1–D8 `PASS`, `72 passed, 1 skipped` Python pytest, `dotnet build -c Release` `0 Warning(s) / 0 Error(s)`)  

---

## 1. PHẦN A — AUDIT LUỒNG XỬ LÝ JOB TRƯỚC KHI SỬA

1. **Backend tạo & dispatch (`AiAnalysisDispatcher.cs`):** Tạo `ai_analysis_jobs` (`status='PENDING'`, `retry_count=0`, `error_message=NULL`) và gọi `POST /internal/jobs/analyze` (`HttpClient` mặc định 100s). Bắt exception nhưng không ghi nhận non-2xx warning.
2. **AI Service enqueue (`main.py`):** Nhận `POST /internal/jobs/analyze` và gọi `analyze_job_task.delay(job_id)` vào Celery Redis DB 4 (`task_acks_late=false`).
3. **Worker & Pipeline (`worker.py`, `pipeline.py`):**
   - `pipeline.py` trước khi sửa chỉ guard `('CANCELLED', 'DONE', 'FALLBACK')` (**thiếu `'FAILED'`** và không chặn double-dispatch khi đang `'RUNNING'` với `locked_at` mới).
   - `pipeline.py:62` commit `status='RUNNING', locked_at=now()` sớm trước khi thực thi logic BKT/DAG/LP.
   - Bất kỳ exception nào sau dòng 62 làm session rollback BKT/LP, **nhưng không ghi `error_message`, không tăng `retry_count`, không đưa về `PENDING` hay `FAILED`**.
4. **Outbox Sweeper (`OutboxSweeperJob.cs`):** Chạy `*/2 * * * *`; giải cứu `RUNNING > 5 phút` về `PENDING` và re-dispatch `PENDING > 2 phút` mà **không kiểm tra `retry_count` hay ngưỡng `MAX_RETRIES`**, khiến poison job lặp vô hạn `RUNNING <-> PENDING`.

---

## 2. PHẦN B — THIẾT KẾ CƠ CHẾ RETRY THỐNG NHẤT (`MAX_RETRIES = 3`)

1. **Phân loại lỗi (`classify_job_exception` trong `src/ai-service/app/pipeline.py`):**
   - **Lỗi có thể thử lại (`RETRYABLE`):** `TransientJobError`, `sqlalchemy.exc.OperationalError`, `sqlalchemy.exc.InterfaceError`, `sqlalchemy.exc.TimeoutError`, `redis.exceptions.RedisError`, `TimeoutError`, `ConnectionError`, `httpx.TransportError`.
   - **Lỗi không thể thử lại (`NON_RETRYABLE`):** Kiểm tra trước `_PERMANENT_SA_ERRORS` (`DataError`, `IntegrityError`, `ProgrammingError`), cùng mọi lỗi dữ liệu/logic (`ValueError`, `TypeError`, `KeyError`, `LookupError`, `json.JSONDecodeError`, `pydantic.ValidationError`, hoặc exception không nằm trong allowlist `RETRYABLE`). Dừng sớm ngay ở lần chạy đầu tiên (`FAILED`).
2. **Quy ước đếm retry (`MAX_RETRIES = 3` — cấu hình qua `Settings.ai_job_max_retries` / `OutboxSweeperJob.MaxRetries`):**
   - `NON_RETRYABLE`: Ghi nhận thất bại 1 lần (`retry_count = cur_retry + 1`), ghi `error_message` đã che PII/secret (`sanitize_job_error_message`), `status = 'FAILED'`, `locked_at = NULL`, `completed_at = now()`.
   - `RETRYABLE`:
     - Khi `cur_retry < 3`: tăng `retry_count = cur_retry + 1` (`1, 2, 3`), đặt `status = 'PENDING'`, `locked_at = NULL`, `error_message = '[RETRYABLE k/3] ...'`, giao `OutboxSweeperJob` re-dispatch sau `> 2 phút`.
     - Khi `cur_retry >= 3`: hết hạn retry -> `status = 'FAILED'`, giữ `retry_count = 3` (`<= MAX_RETRIES`), `locked_at = NULL`, `completed_at = now()`, `error_message = '[RETRY_EXHAUSTED 3/3] ...'`.
3. **Tránh tăng trùng & Bảo vệ Worker Crash:**
   - **Một nguồn ghi thất bại duy nhất:** Chỉ `_handle_job_failure` trong `pipeline.py` (dưới khóa `SELECT ... FOR UPDATE` + điều kiện `WHERE id = :job_id AND status = 'RUNNING'`) ghi `retry_count` và `error_message` khi có exception.
   - **Bảo vệ Worker Crash (`OutboxSweeperJob.cs`):**
     - `RUNNING > 5 phút` và `retry_count < 3`: reset `status = 'PENDING', locked_at = NULL` **mà không tăng `retry_count`** (không đánh dấu `FAILED` nhầm khi Worker bị dừng/OOM).
     - `RUNNING > 5 phút` và `retry_count >= 3`: fail-safe chuyển `FAILED` (`[WORKER_TIMEOUT_EXHAUSTED]`) thay vì treo mãi.
     - `PENDING`: chỉ re-dispatch khi `status = 'PENDING' AND updated_at < now() - interval '2 minutes' AND retry_count <= 3`; `FAILED` không bao giờ được lấy lại.
   - **Concurrency guard:** Nếu `status == 'RUNNING'` và `locked_at` mới trong vòng `120s`, worker trùng trả `{"status": "ALREADY_RUNNING"}` không chạy đè hay tăng đúp `retry_count` (nhưng vẫn tương thích các test Phase 2/3 gọi lại trên job `RUNNING` có `locked_at IS NULL`).

---

## 3. FILES ĐÃ THAY ĐỔI / BỔ SUNG

1. `src/ai-service/app/config.py`: Thêm `ai_job_max_retries = 3` (`AI_JOB_MAX_RETRIES`).
2. `src/ai-service/app/pipeline.py`: Thêm `TERMINAL_JOB_STATUSES` (gồm `FAILED`), `TransientJobError`, `classify_job_exception`, `sanitize_job_error_message`, `_handle_job_failure`, fresh-lock concurrency guard (`<120s`), làm sạch `error_message = NULL` và `locked_at = NULL` khi job hoàn tất.
3. `src/api/Modules/LearningPath/Application/OutboxSweeperJob.cs`: Bổ sung `MaxRetries = 3`, ngưỡng `retry_count < @MaxRetries` khi rescue `RUNNING -> PENDING`, fail-safe `RUNNING/PENDING` quá ngưỡng -> `FAILED`, và `retry_count <= @MaxRetries` khi quét `PENDING`.
4. `src/api/Modules/LearningPath/Application/AiAnalysisDispatcher.cs`: Ghi log cảnh báo khi AI Service trả HTTP non-2xx (không làm thay đổi `retry_count`).
5. `src/ai-service/tests/test_job_retry_f11.py`: 5 unit tests mới cho F-11.
6. `experiments/phase6/scripts/c3_4_5r_remediation_tests.py`: Suite kiểm thử Docker D1–D8.
