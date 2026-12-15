# BÁO CÁO GIAI ĐOẠN 0 — CHECKPOINT C3.4.5
## PREFLIGHT, SOURCE AUDIT, BASELINE SNAPSHOT & KẾ HOẠCH FAILURE INJECTION

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 6 – Checkpoint C3.4.5 (Failure / Retry / Recovery – Docker Integration Testing)  
**Chế độ thực hiện:** Giai đoạn 0 ONLY (Chỉ đọc mã nguồn, kiểm tra preflight, tạo 1 baseline snapshot cô lập `P6_C34_5_`, **chưa inject lỗi, chưa stop/restart container**)  
**Ngôn ngữ:** 100% tiếng Việt  
**Thời điểm ghi nhận:** 2026-12-09T05:09:32Z  

---

## 1. XÁC NHẬN PREFLIGHT & AN TOÀN MÔI TRƯỜNG

Dữ liệu kiểm chứng từ [`c3_4_5_preflight_snapshot.json`](./c3_4_5_preflight_snapshot.json):

| Hạng mục kiểm tra | Trạng thái thực tế | Kết luận |
|---|---|---|
| 5 Docker containers (`postgres`, `redis`, `api`, `ai-service`, `ai-worker`) | Tất cả `running`, `healthy` | **PASS** |
| Backend `/health` & AI Service `/health` | HTTP `200` (`postgresql`: Healthy, `redis`: Healthy) | **PASS** |
| DB kết nối của `api`, `ai-service`, `ai-worker` | `aiclassroom_phase6_test` (`pg_stat_activity`: 0 kết nối sang `aiclassroom`) | **PASS** |
| Hangfire trên `aiclassroom_phase6_test` | Schema `hangfire`, 1 server active (`WorkerCount=20`), 2 recurring jobs (`exam-overdue-attempt-sweeper` `* * * * *`, `learning-path-outbox-sweeper` `*/2 * * * *`) | **PASS** |
| Celery Worker live inspection | Worker `celery@efeff952b646` ping `pong`, đăng ký `ai.analyze_attempt`, `active=[]`, `reserved=[]` | **PASS** |
| BKT Production Baseline runtime | `P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03, threshold=0.70` | **PASS (Không đổi)** |
| Gemini Live | `key_set=false`, `model=gemini-2.5-flash` | **`BLOCKED / NOT RUN`** |
| Bảo vệ DB cũ `aiclassroom` | `22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` user `phase6_*` | **PASS (Nguyên vẹn)** |
| Bảo vệ Redis DB cũ vs Phase 6 | `DB0=90, DB1=3, DB2=28` \| `DB3=21, DB4=3, DB5=51` | **PASS (Cô lập)** |
| Git working tree (`git diff --stat`) | Trống (không sửa file production đã tracked) | **PASS** |

---

## 2. SOURCE CODE AUDIT CƠ CHẾ RETRY, RECOVERY & FAILURE HANDLING

### 2.1. Backend ASP.NET Core (`Program.cs`, `AiAnalysisDispatcher.cs`, `OutboxSweeperJob.cs`)

1. **HTTP Dispatch & Timeout (`src/api/Api.Host/Program.cs`, `src/api/Modules/LearningPath/Application/AiAnalysisDispatcher.cs`):**
   - `HttpClient("AiService")` không cấu hình `Timeout` tùy chỉnh nên dùng mặc định `100s` của .NET `HttpClient`, không dùng Polly/transient HTTP retry.
   - `DispatchJobToAiServiceAsync(Guid jobId)` tạo payload `{"job_id": jobId.ToString()}`, gắn `X-Service-Token`, gọi `POST /internal/jobs/analyze`.
   - **Xử lý lỗi HTTP & Exception:** Không gọi `response.EnsureSuccessStatusCode()`. Mọi exception mạng/timeout hoặc lỗi kết nối đều bị bắt trong `catch (Exception ex)` và ghi log `Warning` (`"Deferred AI job dispatch..."`). Khi dispatch fail (từ chối kết nối hoặc AI Service trả HTTP `500`), hàm thoát bình thường, **không cập nhật `ai_analysis_jobs.status` và không tăng `retry_count`**. Job tiếp tục nằm ở `PENDING` để chờ Hangfire `OutboxSweeperJob`.
   - **Nếu API timeout nhưng AI Service đã kịp `.delay()`:** Backend bỏ qua exception ở phía caller, trong khi Celery vẫn tiếp tục chạy task ngầm và cập nhật DB. Nếu sau đó `OutboxSweeperJob` quét lại (trong lúc chưa xong hoặc đã xong), guard DB sẽ serialize/chặn xử lý trùng.

2. **Hangfire Recurring Outbox Sweeper (`src/api/Modules/LearningPath/Application/OutboxSweeperJob.cs`):**
   - Cron: `*/2 * * * *` (chạy mỗi 2 phút trên schema `hangfire` trong `aiclassroom_phase6_test`).
   - **Bước 1 – Giải cứu job bị kẹt ở `RUNNING`:**
     ```sql
     UPDATE learning.ai_analysis_jobs
     SET status = 'PENDING', locked_at = NULL, updated_at = now()
     WHERE status = 'RUNNING'
       AND updated_at < now() - interval '5 minutes';
     ```
   - **Bước 2 – Quét và dispatch lại `PENDING`:** Lấy tối đa `50` job (`LIMIT 50`) thỏa `status = 'PENDING' AND updated_at < now() - interval '2 minutes'`, sau đó gọi `dispatcher.DispatchJobToAiServiceAsync(jobId)`.
   - **Khoảng trống phát hiện được khi Audit (`Audit Observation`):**
     - `OutboxSweeperJob` **không tăng cột `retry_count`** và **không có ngưỡng `MAX_RETRIES` / chuyển `FAILED`**. Nếu một job rơi vào lỗi poison (ném exception sau khi chuyển `RUNNING`), hệ thống có thể lặp lại chu kỳ `PENDING -> RUNNING -> crash -> (sau >5 phút về PENDING) -> (sau >2 phút dispatch lại)` vô hạn nếu không có cơ chế tự đánh `FAILED`.

### 2.2. AI Service & Celery Worker (`main.py`, `worker.py`, `pipeline.py`, `llm_provider.py`, `docker-compose.yml`)

3. **FastAPI Endpoint (`src/ai-service/app/main.py`):**
   - `POST /internal/jobs/analyze` xác thực `X-Service-Token`, sau đó gọi thẳng `analyze_job_task.delay(body.job_id)` và trả HTTP `202 Accepted`.
   - Không có `try/except` quanh `.delay()`: nếu Redis Broker (DB 4) sập tại thời điểm nhận HTTP, FastAPI sẽ ném exception và trả HTTP `500`. Phía Backend không crash vì không dùng `EnsureSuccessStatusCode()`.

4. **Cấu hình Celery Worker thực tế trên container `aiclassroom-ai-worker`:**
   - Lệnh khởi chạy trong `docker-compose.yml`: `celery -A app.worker.celery_app worker --loglevel=info --concurrency=2`.
   - Thông số trích xuất trực tiếp từ Worker đang chạy:
     - `task_acks_late = false` (và `analyze_job_task.acks_late = false`)
     - `worker_prefetch_multiplier = 4`
     - `task_acks_on_failure_or_timeout = true`
     - `autoretry_for = "None"`, `max_retries = 3`, `default_retry_delay = 180`
   - **Ý nghĩa vận hành quan trọng:** Vì `task_acks_late = false`, Celery Worker ACK message với Redis DB 4 **ngay khi nhận task** (hoặc prefetch). Celery sẽ **không tự redeliver** nếu Worker bị `SIGKILL` hoặc restart giữa chừng khi đang xử lý. Toàn bộ khả năng phục hồi khi Worker chết giữa chừng **phụ thuộc hoàn toàn vào `OutboxSweeperJob`** (`PENDING > 2 phút` hoặc `RUNNING > 5 phút`).

5. **Transaction, Lock & Rollback trong Worker (`worker.py` & `pipeline.py`):**
   - `worker.py`: Mở phiên `with _SessionLocal() as db:` và gọi `run_analysis_pipeline(db, job_id)`. Không có `try/except` ghi trạng thái `FAILED` hay tăng `retry_count` ở lớp Celery task.
   - `pipeline.py`:
     - Khóa row job bằng `SELECT ... FROM learning.ai_analysis_jobs WHERE id = :job_id FOR UPDATE` và kiểm tra terminal guard (`DONE`, `FALLBACK`, `CANCELLED`).
     - Tại **dòng 62**, `pipeline.py` thực hiện `UPDATE ... SET status = 'RUNNING', locked_at = now(), updated_at = now()` và **`db.commit()` ngay lập tức**.
     - Sau dòng 62, các bước BKT (`pg_advisory_xact_lock('bkt:...')`), DAG Root Gap, LLM/Fallback, và tạo Learning Path (`pg_advisory_xact_lock('lp:...')` + kiểm tra `generated_by_job_id`) chạy trong transaction tiếp theo trước khi commit trạng thái `DONE` hoặc `FALLBACK`.
     - **Hệ quả nếu crash giữa chừng:** BKT & Learning Path chưa commit sẽ bị PostgreSQL rollback sạch (không để lại dữ liệu nửa vời), nhưng trạng thái `RUNNING` đã commit ở dòng 62 vẫn giữ nguyên trong `ai_analysis_jobs` cho đến khi `OutboxSweeperJob` giải cứu sau `> 5 phút`.

6. **Circuit Breaker LLM (`src/ai-service/app/services/llm_provider.py`):**
   - Dùng Redis DB 3 (`ai:circuit_breaker:failures` và `ai:circuit_breaker:open`) với TTL mở mạch `300s` sau `5` lỗi liên tiếp. Nếu Redis lỗi, Circuit Breaker tự chuyển sang chế độ memory (`_memory_failures` / `_memory_open_until`) mà không làm sập pipeline; kết quả cuối cùng rơi về `FALLBACK` rule-based an toàn.

---

## 3. BASELINE SNAPSHOT (`P6_C34_5_`) TRƯỚC FAILURE INJECTION

Đã tạo 1 học sinh baseline sạch (`P6_C34_5_Stu_Base`) nộp 1 quiz hợp lệ trong điều kiện bình thường trên `aiclassroom_phase6_test`:

- **Student:** `phase6_c34_5_base@gmail.com` (`id = e2e1351c-fecd-4393-bded-821b50ee5847`)
- **Class / Quiz:** `P6_C34_Class_LP` (`94e561b0-7741-418d-9d56-baaa8ad4400e`) / `[C3.4.2] MATH Comprehensive 9Q Quiz` (`43654155-aa9a-4d5b-bbe7-0fabaaa2bfe0`)
- **Attempt / Job:** `attempt_id = fa1837ea-de1c-4808-8911-271fbd853130`, `job_id = c349907a-43eb-407b-b85c-c969e35f308c`
- **Trạng thái Job:** `status = FALLBACK`, `llm_status = FALLBACK_RULE_BASED`, `source = RULE_BASED`, `completed_at = 2026-12-09T05:09:31.115423+00:00`
- **Mastery & Learning Path:** `3` dòng `student_topic_mastery` (`0.967`, `0.967`, `0.173`), `1` Learning Path (`c5ffa7fa-0225-4614-b947-5d060935c8cd`, `status = DRAFT`, `row_version = 1`), `3` items.
- **Tổng số liệu DB `aiclassroom_phase6_test` sau Preflight:** `users=27`, `classes=4`, `quizzes=10`, `quiz_attempts=38`, `ai_analysis_jobs=41` (`CANCELLED=2, DONE=2, FALLBACK=35, WAITING_MANUAL_GRADING=2`), `student_topic_mastery=63`, `learning_paths=37`, `learning_path_items=111`.

---

## 4. KẾ HOẠCH FAILURE INJECTION AN TOÀN (CHỜ PHÊ DUYỆT GIAI ĐOẠN 1)

Mọi test case dưới đây chỉ sử dụng tài khoản mới riêng cho C3.4.5 (`phase6_c34_5_case_*@gmail.com`) trên `aiclassroom_phase6_test`, không chạm dữ liệu các checkpoint trước và **tuyệt đối không tắt/restart PostgreSQL hoặc Redis container dùng chung**.

| Case | Mục tiêu kiểm chứng | Thao tác dự kiến (sau khi được phê duyệt) | Rủi ro & Biện pháp cô lập | Tiêu chí PASS |
|---|---|---|---|---|
| **Case A** | AI Service ngừng hoạt động khi Student nộp bài (`ai-service` down) | 1. Xác minh không có job đang chạy (`RUNNING`/`PENDING`).<br>2. `docker stop aiclassroom-ai-service`.<br>3. Student `P6_C34_5_Stu_A` submit quiz qua Backend API.<br>4. Kiểm tra DB (`PENDING`), log Backend (`Deferred AI job dispatch`).<br>5. `docker start aiclassroom-ai-service`, đợi health healthy.<br>6. Kích hoạt phục hồi (chờ OutboxSweeper hoặc age timestamp riêng của Job A >2m để kích hoạt sweeper thực tế). | Không mất dữ liệu; cần đảm bảo `api` & `ai-worker` vẫn trỏ đúng `aiclassroom_phase6_test` sau khi `ai-service` start lại. | API submit trả 200/201 không crash; Job ở `PENDING`; sau khi `ai-service` lên lại + quét OutboxSweeper, Job về `FALLBACK`, đúng 3 mastery & 1 LP (3 items). |
| **Case B** | Token sai / HTTP 401/5xx không làm sập API hoặc hỏng Job | Dispatch nội bộ thử với token sai (`401`) và payload job không tồn tại / lỗi (`F-08` đã biết) để đối chiếu log & trạng thái job thật hợp lệ. | Không cần dừng container; tách biệt với fixture khác. | Job thật không đổi trạng thái ngoài ý muốn; DB cũ không bị ảnh hưởng. |
| **Case C** | Worker dừng đột ngột khi có job chờ xử lý (`ai-worker` stop/restart) | 1. `docker stop aiclassroom-ai-worker`.<br>2. Student `P6_C34_5_Stu_C` submit quiz (Backend -> AI Service `202` -> task vào Redis DB 4).<br>3. Thực hiện restart `ai-worker` có kiểm soát (`docker start aiclassroom-ai-worker`), kiểm tra Celery nhận và chạy task từ queue Redis DB 4 (hoặc nếu mất message khi crash giữa chừng thì đối chiếu hành vi `task_acks_late=false`). | Không tắt Redis; kiểm tra queue `celery` DB 4 trước/sau start. | Worker sau khi bật lại xử lý xong Job C về `FALLBACK`, 0 duplicate LP/mastery. |
| **Case D** | Mô phỏng Job bị treo `RUNNING` giữa chừng & phục hồi qua `OutboxSweeperJob` | Tạo Job D mới cho `P6_C34_5_Stu_D` (dùng fixture riêng), hoặc tạm cô lập để kiểm chứng `OutboxSweeperJob` giải cứu `RUNNING` (`updated_at < now() - 5m` -> `PENDING`) rồi tự động quét (`PENDING` >2m) và chạy hoàn tất qua Worker. *(Chỉ set trạng thái/timestamp trên đúng `job_id` của Case D nếu cần kích hoạt điều kiện 5 phút mà không chờ 7 phút, hoặc ghi nhận log thực tế).* | Cần tách biệt chặt chẽ chỉ tác động trên `job_id` Case D; xác nhận không chạm job nào khác. | `OutboxSweeperJob` chuyển `RUNNING -> PENDING -> FALLBACK`, BKT/LP cuối cùng nhất quán (1 LP, 3 items, 3 mastery). |
| **Case E** | Worker chạy lại trên job đã hoàn thành hoặc không bị trùng khi Sweeper + Worker giao nhau | Cho job Case D hoàn tất rồi kích hoạt dispatch trùng / kiểm tra log `advisory lock` & `generated_by_job_id` guard. | Không làm thay đổi kết quả của các student trước. | `COUNT(learning_paths) = 1`, `items = 3`, `mastery` không bị tính lặp. |
| **Case F** | Phục hồi / cô lập khi lỗi Redis / Circuit Breaker *(Giới hạn do Redis dùng chung)* | **KHÔNG** stop container `aiclassroom-redis` (vì chứa DB 0/1/2 của `aiclassroom`). Chỉ kiểm chứng hành vi `CircuitBreaker` trên Redis DB 3 (`ai:circuit_breaker:*`) bằng API/script an toàn hoặc ghi rõ giới hạn `BLOCKED_SHARED_REDIS` cho kịch bản cắt hẳn Redis broker để bảo vệ DB 0–2. | Tuân thủ tuyệt đối quy tắc không dừng container Redis dùng chung. | Ghi nhận chính xác ranh giới an toàn và kết quả Circuit Breaker Redis DB 3. |
| **Case G** | Kiểm tra `retry_count` & hành vi khi job lỗi lặp (Poison Job Audit) | Xác minh `retry_count` trong DB trên các job recovery (Case A/C/D) và kiểm chứng bằng chứng thiết kế thiếu `MAX_RETRIES` từ Audit để ghi nhận Defect / Finding chính xác (không tạo vòng lặp vô hạn làm nghẽn Worker). | Nếu tạo poison job thật không giới hạn có thể gây loop 2–5 phút mãi mãi; chỉ kiểm tra an toàn hoặc đối chiếu có giới hạn rồi hủy sạch (`CANCELLED`) sau test. | Chứng minh chính xác `retry_count` có tăng hay giữ nguyên `0` và trạng thái hệ thống ổn định sau test. |

---

## 5. TRẠNG THÁI CHỜ PHÊ DUYỆT

- Giai đoạn 0 của `C3.4.5` đã hoàn thành 100% đúng phạm vi an toàn: chưa inject lỗi, chưa dừng/khởi động lại bất kỳ container nào.
- Đang **DỪNG** chờ người dùng phê duyệt kế hoạch Failure Injection (`Cases A–G`) ở Mục 4 (đặc biệt xác nhận cho phép stop/start có kiểm soát hai container `aiclassroom-ai-service` và `aiclassroom-ai-worker`, cũng như hướng xử lý Case D & giới hạn Case F không dừng Redis chung).
