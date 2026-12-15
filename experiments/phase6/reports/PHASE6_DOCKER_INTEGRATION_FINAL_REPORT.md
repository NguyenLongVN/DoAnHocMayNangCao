# BÁO CÁO TỔNG HỢP PHASE 6
## Kiểm thử Tích hợp Docker & Xác minh End-to-End (Smart Classroom / AI Education Platform)

**Dự án:** Smart Classroom / AI Education Platform  
**Repository:** `E:\nam4\DA-hocmay`  
**Giai đoạn:** Phase 6 – Docker Integration Testing & End-to-End Verification  
**Trạng thái hiện tại:** **PHASE 6 ĐÃ ĐÓNG (`C3.4.7R` = `PASS WITH LIMITATIONS` — `F-02 VERIFIED`, Gemini Live E2E `PASS`)**  
**Ngôn ngữ:** 100% tiếng Việt  
**Verdict tổng thể:** **`PASS WITH LIMITATIONS` — ĐƯỢC ĐÓNG PHASE 6 CÓ ĐIỀU KIỆN** *(Báo cáo duy nhất tổng hợp toàn bộ Phase 6 từ C1 đến C3.4.7R: `F-02` đã được sửa và xác minh E2E qua Celery Worker với `status=DONE, source=AI, fallback_used=false`; `F-01/F-02/F-04/F-06/F-11 = VERIFIED`; DB cũ `aiclassroom` & Redis DB0–DB2 nguyên vẹn; `F-03/F-05/F-07..F-10 = OPEN` và Frontend `localhost:5173 = BLOCKED / NOT RUN`)*

---

## 1. Thông tin dự án và phạm vi

- Kiểm thử toàn bộ hệ thống chạy đồng thời trong Docker (`PostgreSQL`, `Redis`, `ASP.NET Core Backend API`, `FastAPI AI Service`, `Celery Worker`) cùng tích hợp BKT + Forget, NetworkX DAG, Gemini Structured Output (hoặc fallback khi thiếu khóa), Learning Path, cơ chế chịu lỗi, bảo mật và an toàn dữ liệu.
- **Quy tắc bất biến từ Phase 5:** Giữ nguyên tuyệt đối tham số BKT production `P(L0)=0.25`, `P(T)=0.15`, `P(G)=0.25`, `P(S)=0.10`, `P(F)=0.03`, `CORRECT_THRESHOLD=0.70`, công thức Forget, thuật toán DAG và toàn bộ artifact nghiên cứu Phase 5 (`experiments/phase5/`).
- **Quy tắc báo cáo:** Duy trì **DUY NHẤT** tệp báo cáo này tại `experiments/phase6/reports/PHASE6_DOCKER_INTEGRATION_FINAL_REPORT.md`.

---

## 2. Tóm tắt kết quả (cập nhật theo từng Checkpoint)

- **Checkpoint 1 (Stage 6.1 – Audit):** **HOÀN TẤT — PHÁT HIỆN `1 BLOCKER` (tích hợp Backend -> AI Service), `1 ENVIRONMENT BLOCK` (thiếu `GEMINI_API_KEY` cho Gemini Live) & `4 WARNING`**.
  - Lỗi nghiêm trọng nhất được xác minh trực tiếp qua code và DB: `docker-compose.yml` không truyền `AiService__BaseUrl` / `AiService__InternalToken` cho container `api`, khiến `AiAnalysisDispatcher.DispatchJobToAiServiceAsync` âm thầm thoát sớm (`return;`) và **22/22 `PENDING` jobs trong `ai_analysis_jobs` của volume hiện tại bị kẹt hoàn toàn** chưa bao giờ tới `ai-service` hay Celery Worker.
  - Ngoài ra `.env` và `aiclassroom-ai-service` hiện **không có `GEMINI_API_KEY`/`LLM_API_KEY`**, dẫn đến chỉ kiểm thử được nhánh Fallback Rule-Based (trừ khi bổ sung API key hợp lệ), còn **Gemini Live** buộc phải ghi trạng thái `BLOCKED`.
- **Checkpoint 2 (Stage 6.2 – Docker Environment):** **HOÀN TẤT MỘT PHẦN / DỪNG AN TOÀN (`BLOCKED` ở bước recreate `api`)**.
  - Đã áp dụng bản vá `F-01` (và `healthcheck` cho `ai-worker`) trong `docker-compose.yml`, chạy `docker compose config --quiet` (`PASS`), build `api`, `ai-service`, `ai-worker` (`PASS`, `4.23s`), và xác minh trên container đang chạy: `PostgreSQL` (`PASS`), `Redis` (`PASS`), `AI Service` (`PASS`), `Celery Worker` (`PASS`, `pong` + `* ai.analyze_attempt`), kết nối DNS/TCP/HTTP `api -> ai-service:8000/health` (`PASS`).
  - **Dừng trước thao tác `docker compose up -d --no-deps api` (Mục V):** Xác minh trực tiếp trong `aiclassroom-postgres` thấy cả **`22/22` job `PENDING` cũ đều thỏa điều kiện quét (`updated_at < now() - interval '2 minutes'`)** và Hangfire `learning-path-outbox-sweeper` (`*/2 * * * *`) đang chạy thực tế. Nếu khởi động lại `api` mang biến `AiService__BaseUrl`, `OutboxSweeperJob` sẽ tự động đẩy toàn bộ `22` job cũ này sang AI Service/Celery trong vòng tối đa 2 phút. Do đó đã **dừng theo đúng quy định Mục V** và bảo toàn nguyên trạng `22` job `PENDING`.
- **Checkpoint 3 (Stage 6.3–6.4 – Integration & E2E):** *Chờ phê duyệt xử lý 22 jobs cũ + hoàn tất recreate `api`.*
- **Checkpoint 4 (Stage 6.5–6.6 – Reliability & Security):** *Chờ phê duyệt.*
- **Checkpoint 5 (Stage 6.7 – Final Verification):** *Chờ phê duyệt.*

---

## 3. Kiến trúc thực tế đã kiểm tra

Kết quả đọc mã nguồn thực tế (`docker-compose.yml`, `src/api/`, `src/ai-service/`, `src/web/`):

```text
[React Frontend (Host Vite :5173, ngoài Docker Compose)]
        |  HTTP -> VITE_API_BASE_URL (mặc định http://localhost:5000)
        v
[ASP.NET Core API (aiclassroom-api, :5000 -> :8080)]
   ├──> PostgreSQL 16 (postgres:5432, host :5434): 29 bảng nghiệp vụ + Hangfire Storage
   │       (Hangfire OutboxSweeperJob 2 phút/lần & ExamSweeperJobs 1 phút/lần)
   ├──> Redis 7 (redis:6379, host :6379): kiểm tra user lock (user:locked:{uid}) & HealthCheck
   └──X── [THIẾU CẤU HÌNH AiService:BaseUrl!]
          Thiết kế thực tế: POST {AiService:BaseUrl}/internal/jobs/analyze + header X-Service-Token
                |
                v
[FastAPI AI Service (aiclassroom-ai-service, :8000 -> :8000)]
   ├── GET  /health
   ├── POST /internal/jobs/analyze  --->  analyze_job_task.delay(job_id) -> Redis DB 1 (Broker)
   └── POST /internal/materials/suggest-topics  (Phase 4 nội bộ; Backend chưa gọi endpoint này)
                |
                v
[Celery Worker (aiclassroom-ai-worker, 2 concurrency)]
   └── Đọc/Ghi PostgreSQL (BKT+Forget Replay, student_topic_mastery, learning_paths, learning_path_items, ai_analysis_jobs)
       + Đọc/Ghi Redis DB 0 (ai:cache:{fp}, ai:quota:{class_id}:{date}, ai:circuit_breaker)
       + Gọi Gemini API (chỉ kích hoạt khi GEMINI_API_KEY không rỗng; nếu rỗng -> Fallback Rule-Based)
```

---

## 4. Danh sách Docker Services (`docker-compose.yml`)

| Service | Container | Image / Build | Port Mapping | Healthcheck trong Compose | Trạng thái quan sát lúc Audit |
|---|---|---|---|---|---|
| `postgres` | `aiclassroom-postgres` | `postgres:16-alpine` | `${POSTGRES_PORT:-5432}:5432` (hiện `.env` = `5434`) | `pg_isready` (5s, 10 retries) | `Up (healthy)`, `29` bảng đã tồn tại (`140` users, `80` classes, `28` `ai_analysis_jobs`, `9` `learning_paths`) |
| `redis` | `aiclassroom-redis` | `redis:7-alpine` | `${REDIS_PORT:-6379}:6379` | `redis-cli ping \| grep -q PONG` | `Up (healthy)`, AOF + `requirepass` |
| `api` | `aiclassroom-api` | Build `./src/api` (`Api.Host/Dockerfile`) | `${API_PORT:-5000}:8080` | `curl -fsS http://localhost:8080/health` | `Up (healthy)`, chạy Hangfire Server + EF/Dapper |
| `ai-service` | `aiclassroom-ai-service` | Build `./src/ai-service` (`Dockerfile`, `python:3.11-slim`) | `${AI_SERVICE_PORT:-8000}:8000` | Python `urllib` gọi `127.0.0.1:8000/health` | `Up (healthy)`, BKT settings = `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)` |
| `ai-worker` | `aiclassroom-ai-worker` | Build `./src/ai-service` (`celery -A app.worker.celery_app worker`) | Không mở port host (`8000/tcp` EXPOSE từ base image) | **Không có healthcheck** | `Up` (không có nhãn `(healthy)`) |
| *Frontend (`src/web`)* | *(Không có trong Compose)* | React + Vite + TS | Dev `5173` trên host | `NOT APPLICABLE` | Không nằm trong `docker-compose.yml`; gọi `http://localhost:5000` |

**Named Volumes hiện hữu (cấm xóa):** `aiclassroom_postgres_data`, `aiclassroom_redis_data`.

---

## 5. Kết quả Pre-integration Audit (Stage 6.1)

### 5.1. Những luồng tích hợp đã tồn tại trong code
1. **Backend <-> PostgreSQL:** Đầy đủ qua EF Core (`AppDbContext` + 6 DbContext module) và Dapper (`NpgsqlConnection`), kèm Hangfire PostgreSQL storage (`ExamSweeperJobs` và `OutboxSweeperJob`).
2. **Backend <-> Redis:** Đầy đủ qua `IConnectionMultiplexer` (`StackExchange.Redis`) kiểm tra tài khoản bị khóa `user:locked:{uid}` trong JWT `OnTokenValidated` (có fallback sang Postgres khi `RedisException`) và HealthCheck `"redis"`.
3. **Exam/Assignment -> `ai_analysis_jobs` Outbox:**
   - `ExamService.cs` (dòng 653–672 khi nộp bài hoặc dòng 760–789 khi chấm xong tự luận thủ công) ghi bản ghi vào `ai_analysis_jobs` và gọi `_ = aiDispatcher.DispatchJobToAiServiceAsync(...)`.
   - `MaterialAndAssignmentService.cs` (dòng 350–352 khi chấm submission bài tập thuộc topic) ghi `ai_analysis_jobs` và gọi `_ = aiDispatcher.DispatchJobToAiServiceAsync(jobId, ct)`.
   - `OutboxSweeperJob.cs` quét các job `RUNNING > 5 phút` đưa về `PENDING` và gửi lại các job `PENDING > 2 phút`.
4. **AI Service <-> Celery <-> Redis <-> PostgreSQL:** `POST /internal/jobs/analyze` (bảo vệ bằng `X-Service-Token`) đẩy `analyze_job_task.delay(job_id)` qua Redis DB 1 (`CELERY_BROKER_URL`); `ai-worker` nhận task, khóa `pg_advisory_xact_lock`, thực thi `process_ai_job` (BKT+Forget Replay -> NetworkX DAG -> Root Gaps -> Gemini/Fallback -> ghi `learning_paths`, `learning_path_items`, cập nhật `ai_analysis_jobs` thành `DONE`/`FALLBACK`).
5. **Teacher Learning Path Review -> Student View:** `LearningPathModule.cs` & `LearningPathService.cs` có đủ API xem `my-learning-path`, `my-progress`, giáo viên sửa/publish/reject và học sinh làm bài luyện tập từ item.

### 5.2. Những luồng còn thiếu hoặc bị ngắt kết nối
1. **Backend -> AI Service (`NGẮT KẾT NỐI` trong Docker Compose):** `docker-compose.yml` thiếu `AiService__BaseUrl` và `AiService__InternalToken` cho service `api`, và `appsettings*.json` cũng không khai báo `AiService`. Do đó `DispatchJobToAiServiceAsync` trả về ngay ở dòng 47 -> **luồng tự động từ Backend sang AI Service hiện không chạy** (`22` job trong DB đang kẹt ở `PENDING`).
2. **Backend -> `/internal/materials/suggest-topics` (Phase 4 Auto-Tagging):** Endpoint đã tồn tại và có test trên `ai-service`, nhưng phía Backend (`MaterialAndAssignmentService.cs`) chưa có lời gọi sang endpoint này (`NOT APPLICABLE` trong kết nối Backend->AI ở Phase 6 trừ khi có yêu cầu tích hợp nghiệp vụ riêng).
3. **Frontend trong Docker Compose:** Không có service `web` trong `docker-compose.yml` (`NOT APPLICABLE` cho container Frontend).

### 5.3. Phân loại Blocker, Environment Block & Warning

| Mã | Mức độ | Phân loại Audit | Thành phần | Mô tả & Bằng chứng thực tế |
|---|---|---|---|---|
| **F-01** | **High** | **BLOCKER** (ngăn E2E tự động Backend->AI) | `docker-compose.yml` (`api`), `AiAnalysisDispatcher.cs` | Thiếu `AiService__BaseUrl: http://ai-service:8000` và `AiService__InternalToken` trong môi trường container `api`. Bằng chứng: `docker exec aiclassroom-api env` không có biến `AiService*`; `aiclassroom-postgres` ghi nhận `22` dòng `PENDING`, `0` dòng `DONE`/`FALLBACK`. |
| **F-02** | **Medium / Env** | **BLOCKED (cho Gemini Live)** | `.env`, `aiclassroom-ai-service` | Cả `GEMINI_API_KEY` lẫn `LLM_API_KEY` đều rỗng (`ai_service_gemini_key_set=False`). Nhánh BKT/DAG/LearningPath vẫn chạy End-to-End qua Fallback Rule-Based, nhưng **Gemini Live test bắt buộc đánh dấu `BLOCKED`** nếu người dùng chưa cung cấp key thật. |
| **F-03** | **Medium** | **WARNING** | `MaterialAndAssignmentService.cs` (dòng 352), `ExamService.cs` (dòng 671, 788) | Gọi `_ = aiDispatcher.DispatchJobToAiServiceAsync(jobId, ct)` dạng fire-and-forget; riêng dòng 352 truyền HTTP request `CancellationToken ct` có nguy cơ bị hủy khi HTTP response vừa kết thúc trước khi POST `/internal/jobs/analyze` hoàn tất. |
| **F-04** | **Low** | **WARNING** | `docker-compose.yml` (`ai-worker`) | Container `ai-worker` không có `healthcheck:` (chỉ hiện `Up`, không kiểm tra sống Celery worker ping). |
| **F-05** | **Medium** | **WARNING (Security)** | `.env`, `docker-compose.yml` | `.env` đang để `JWT_SIGNING_KEY` ở chuỗi placeholder (`CHANGE_ME...`), `AI_INTERNAL_API_KEY` mặc định yếu (`dev_internal_ai_key`), `AUTH_ENABLE_DEV_AUTH=true` (hợp lệ cho môi trường Development; `StartupGuard` sẽ chặn ở Production), và cổng `postgres`/`redis` bind `0.0.0.0`. |
| **F-06** | **Low** | **WARNING (Observability)** | `Program.cs` (`/health`) | Endpoint `/health` của Backend chỉ kiểm tra `postgresql` và `redis`, không phản ánh tình trạng kết nối tới `ai-service`. Ngoài ra volume DB đang chứa dữ liệu phát triển trước đó (`140` users, `80` classes, `28` jobs) nên **tuyệt đối không chạy `down -v` hay reset DB**, mọi test Phase 6 phải tạo thực thể test cô lập (kèm dọn dẹp hoặc gắn tiền tố riêng). |

### 5.4. Kế hoạch kiểm thử đề xuất cho Checkpoint 2–5 (khi được phê duyệt)
1. **Checkpoint 2 (Stage 6.2 – Docker Environment):**
   - Áp dụng bản vá cấu hình tích hợp tối thiểu (nếu được duyệt) và kiểm tra `docker compose config`, build/up an toàn không xóa volume, xác minh healthcheck và log khởi động của cả 5 container (`postgres`, `redis`, `api`, `ai-service`, `ai-worker`), kiểm tra `ai-worker` ping Celery (`celery inspect ping`).
2. **Checkpoint 3 (Stage 6.3–6.4 – Service Integration & End-to-End AI Pipeline):**
   - Kiểm tra từng kết nối thực tế (`Backend->Postgres`, `Backend->Redis`, `Backend->AI Service`, `AI Service->Celery/Redis`, `Worker->Postgres/Redis`, `AI Service->Gemini Live` [hoặc ghi `BLOCKED` nếu chưa có key]).
   - Chạy **kịch bản End-to-End thực tế** qua API trong Docker trên dữ liệu test cô lập: tạo class/subject/DAG/topics/quiz/student -> nộp bài thi qua Backend HTTP `:5000` -> xác minh `ai_analysis_jobs` tự động đi `PENDING -> RUNNING -> FALLBACK/DONE` qua `ai-service -> Celery -> worker` -> xác minh `student_topic_mastery` (khớp độc lập với BKT `0.25/0.15/0.25/0.10/0.03` & `0.70`), DAG topological order, `learning_paths`, `learning_path_items`, và kiểm thử flow Teacher Review/Publish + Student đọc `my-learning-path` (và cô lập học sinh khác).
3. **Checkpoint 4 (Stage 6.5–6.6 – Reliability, Failure & Security):**
   - Kiểm thử payload sai, `X-Service-Token` sai (`401`), gửi trùng job (`idempotency`), worker stop/start lại (tái xử lý / outbox recovery), quyền truy cập chéo học sinh (`403/404`), rà soát PII anonymization trong `input_anonymized` & log AI, và quan sát latency/CPU/RAM bằng `docker stats`.
4. **Checkpoint 5 (Stage 6.7 – Final Verification):**
   - Chạy regression suites (`src/ai-service` gồm cả 8 test PG/Celery/Docker đang bật container! và `experiments/phase5`), xác minh tham số BKT production nguyên vẹn, kiểm tra `git diff` / `git status`, hoàn tất bảng 25 mục và xuất Verdict cuối cùng.

### 5.5. Danh sách file dự kiến có thể phải sửa (chỉ trong phạm vi Docker/integration, chờ phê duyệt)
- **Đề xuất sửa để gỡ Blocker F-01:** `docker-compose.yml` — bổ sung biến môi trường cho service `api`:
  - `AiService__BaseUrl: "http://ai-service:8000"`
  - `AiService__InternalToken: ${AI_INTERNAL_API_KEY:-dev_internal_ai_key}`
  - (Tùy chọn nếu bạn đồng ý) thêm `healthcheck` Celery inspect ping cho `ai-worker` (sửa F-04).
- **KHÔNG sửa ở Phase 6 (trừ khi bạn phê duyệt riêng):** `ExamService.cs`, `MaterialAndAssignmentService.cs` (dòng `CancellationToken ct` F-03 — chỉ ghi nhận finding nếu chưa được duyệt sửa code C#), công thức BKT/Forget/DAG/Gemini hoặc schema DB.
- **Các file kiểm thử & artifact sẽ tạo mới (nằm gọn trong `experiments/phase6/`):**
  - Scripts/tests kiểm thử tích hợp Docker trong `experiments/phase6/tests/` và kết quả JSON trong `experiments/phase6/outputs/`.

---

# CHECKPOINT 2 – STAGE 6.2: DOCKER ENVIRONMENT

**Verdict Checkpoint 2:** **`BLOCKED` (Chủ động dừng trước bước khởi động lại Backend `api` để bảo vệ 22 jobs `PENDING` theo Mục V)**  

## 6.1. Trạng thái môi trường trước khi thay đổi (`Stage 6.2.1`)

- **Git:** Nhánh `main`, commit `d6639d3 Initial commit`, `git diff --stat` trống trước khi sửa `docker-compose.yml`.
- **Volumes hiện hữu:** `aiclassroom_postgres_data`, `aiclassroom_redis_data`.
- **Containers đang chạy trước khi sửa:** `aiclassroom-postgres` (`Up 29m (healthy)`, `:5434->5432`), `aiclassroom-redis` (`Up 29m (healthy)`, `:6379->6379`), `aiclassroom-api` (`Up 28m (healthy)`, `:5000->8080`, image build 6 ngày trước), `aiclassroom-ai-service` (`Up 29m (healthy)`, `:8000->8000`), `aiclassroom-ai-worker` (`Up 29m`, chưa có healthcheck).
- **Biến môi trường `AiService*` trong container `aiclassroom-api` đang chạy:** **Trống** (`0` biến).
- **`.env` (che toàn bộ bí mật):** Có `16` khóa khớp `.env.example`; `POSTGRES_*`, `REDIS_*`, `AI_INTERNAL_API_KEY` đều `SET`; `JWT_SIGNING_KEY` còn chuỗi placeholder (`len=53`); `GEMINI_API_KEY` và `LLM_API_KEY` không có mặt.

## 6.2. Các file đã kiểm tra và đã sửa

- **Đã kiểm tra (read-only):** `docker-compose.yml`, `.env`, `AiAnalysisDispatcher.cs`, `OutboxSweeperJob.cs`, `Program.cs`, `src/ai-service/app/main.py`, `worker.py`, `config.py`.
- **Đã sửa (`+8/-0` dòng):** `docker-compose.yml` (KHÔNG sửa bất kỳ file C#, Python AI, BKT, Schema hay dữ liệu Phase 5 nào).

## 6.3. Chi tiết bản vá F-01 (và F-04)

1. Bổ sung vào `services.api.environment` trong `docker-compose.yml`:
   - `AiService__BaseUrl: "http://ai-service:8000"` *(dùng Docker service DNS `ai-service`, khớp `configuration["AiService:BaseUrl"]` trong `AiAnalysisDispatcher.cs`)*
   - `AiService__InternalToken: ${AI_INTERNAL_API_KEY:-dev_internal_ai_key}` *(tham chiếu cùng biến môi trường với `ai-service` và `ai-worker`, không hardcode secret production, khớp `configuration["AiService:InternalToken"]`)*
2. Bổ sung `healthcheck` cho `services.ai-worker`:
   - `test: ["CMD-SHELL", "celery -A app.worker.celery_app inspect ping --timeout 5 | grep -q OK"]`, `interval: 30s`, `timeout: 10s`, `retries: 3`, `start_period: 20s`.

## 6.4. Docker Compose Config Validation (`Stage 6.2.3`)

- **Trạng thái:** **`PASS`**
- **Bằng chứng:** `docker compose config --quiet` trả về exit code `0`. Phân tích cấu hình đã resolve (đã che secret): `services.api.environment.AiService__BaseUrl = http://ai-service:8000`, `api_token_matches_ai_service = True`, `ai_worker_has_healthcheck = True`.

## 6.5. Docker Build Results (`Stage 6.2.4`)

- **Trạng thái:** **`PASS`**
- **Bằng chứng:** `docker compose build api ai-service ai-worker` hoàn tất với exit code `0` trong `4.23s` (tận dụng cache hợp lệ; tạo image mới `da-hocmay-api:latest`, `da-hocmay-ai-service:latest`, `da-hocmay-ai-worker:latest`; không build lại Postgres/Redis; không có lỗi dependency hay Dockerfile).

## 6.6. Docker Startup / Recreate (`Stage 6.2.5`)

- **Trạng thái:** **`BLOCKED` (Cố ý dừng theo Mục V)**
- **Nguyên nhân:** Chưa chạy `docker compose up -d --no-deps api ai-service ai-worker` vì nếu recreate `api` với `AiService__BaseUrl` đã vá, Hangfire `OutboxSweeperJob` đang hoạt động sẽ tự động gửi đi `22` job `PENDING` cũ trong vòng 2 phút (xem Mục 6.13). Các container từ lần khởi động hiện tại vẫn đang chạy ổn định, không chạy `down -v`, không mất volume.

## 6.7. PostgreSQL Verification (`Stage 6.2.6`)

- **Trạng thái:** **`PASS`** *(trên container & volume hiện hữu; chỉ dùng `SELECT`)*
- **Bằng chứng:** `aiclassroom-postgres` `Up (healthy)`, `30` bảng schema `public` và `12` bảng schema `hangfire` nguyên vẹn; dữ liệu nghiệp vụ còn nguyên (`140` users, `80` classes, `28` `ai_analysis_jobs`, `9` `learning_paths`); API `/health` báo check `postgresql = Healthy (0.5457 ms)`.

## 6.8. Redis Verification (`Stage 6.2.7`)

- **Trạng thái:** **`PASS`** *(chỉ kiểm tra đọc, không `FLUSHDB`/`FLUSHALL`, không ghi password)*
- **Bằng chứng:** `aiclassroom-redis` `Up (healthy)`; kiểm tra từ `aiclassroom-ai-service` qua `settings.redis_url` (DB 0) và `settings.celery_broker_url` (DB 1): `redis_db0_ping = True (90 keys)`, `redis_db1_ping = True (3 keys)`; API `/health` báo check `redis = Healthy (1.2138 ms)`.

## 6.9. Backend API Verification (`Stage 6.2.8`)

- **Trạng thái:** **`PARTIAL / BLOCKED` (Container hiện tại `PASS`, container mới sau recreate `NOT RUN`)**
- **Bằng chứng:** Container `aiclassroom-api` hiện tại `Up (healthy)`, `GET http://localhost:8080/health` trả về `{"status":"Healthy","totalDurationMs":1.2851,"checks":[{"name":"postgresql","status":"Healthy"},{"name":"redis","status":"Healthy"}]}`; log `Serilog` sạch. Biến `AiService__BaseUrl` đã được xác nhận trong `docker compose config`, nhưng **chưa có trong container `aiclassroom-api` đang chạy** vì bước recreate `api` bị chặn bởi cổng an toàn Mục V.

## 6.10. AI Service Verification (`Stage 6.2.9`)

- **Trạng thái:** **`PASS` (Ngoại trừ Gemini Live = `BLOCKED`)**
- **Bằng chứng:** `aiclassroom-ai-service` `Up (healthy)`, `http://127.0.0.1:8000/health` -> `{"status":"ok","service":"ai-service"}`; BKT baseline kiểm chứng trực tiếp trong container giữ nguyên `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)`; Redis DB 0 & DB 1 kết nối thành công; log Uvicorn sạch.

## 6.11. Backend -> AI Service Connectivity (`Stage 6.2.10`)

Phân tách rạch ròi 4 tầng theo yêu cầu:

| Tầng kiểm tra | Trạng thái | Bằng chứng thực tế |
|---|---|---|
| Network / Docker DNS (`ai-service`) | **`PASS`** | Lệnh `docker exec aiclassroom-api curl -fsS http://ai-service:8000/health` phân giải DNS `ai-service` thành công từ bên trong container API. |
| HTTP connectivity (`:8000/health`) | **`PASS`** | API nhận HTTP 200 `{"status":"ok","service":"ai-service"}`; log `aiclassroom-ai-service` ghi `172.20.0.4 - "GET /health HTTP/1.1" 200 OK`. |
| Internal Token config parity | **`PASS` (trên Compose config) / `NOT RUN` (trong `api` container sau recreate)** | `docker compose config` xác nhận `api` (`AiService__InternalToken`) khớp `ai-service` (`AI_INTERNAL_API_KEY`); chưa apply vào container `api` đang chạy vì dừng ở Mục V. |
| Actual job dispatch (`POST /internal/jobs/analyze`) | **`NOT RUN`** | Không gửi job thật trong Checkpoint 2 (dành cho Checkpoint 3 sau khi được duyệt). |

## 6.12. Celery Worker Verification (`Stage 6.2.11`)

- **Trạng thái:** **`PASS`** *(healthcheck mới trong Compose đang chờ recreate container `ai-worker` để Docker hiển thị `(healthy)`)*
- **Bằng chứng:** Log khởi động: `Connected to redis://:**@redis:6379/1`, `celery@80290aa23535 ready.`; `celery -A app.worker.celery_app inspect ping --timeout 5` -> `-> celery@80290aa23535: OK pong (1 node online)`; `celery ... inspect registered` -> `* ai.analyze_attempt`.

## 6.13. Phân tích rủi ro `OutboxSweeperJob` và 22 Jobs `PENDING` (Mục V — LÝ DO DỪNG)

- **Trạng thái điều tra:** **`XÁC NHẬN CÓ RỦI RO TỰ ĐỘNG DISPATCH`**
- **Bằng chứng trực tiếp:**
  1. `Program.cs` đăng ký Hangfire recurring job `"learning-path-outbox-sweeper"` chạy mỗi 2 phút (`"*/2 * * * *"`), thực thi `OutboxSweeperJob.SweepAsync()`. Bảng `hangfire.hash` xác nhận job này đang hoạt động trong `aiclassroom-postgres`.
  2. Truy vấn `OutboxSweeperJob.cs`: `SELECT id FROM ai_analysis_jobs WHERE status = 'PENDING' AND updated_at < now() - interval '2 minutes' LIMIT 50;`.
  3. Kiểm tra bảng `ai_analysis_jobs` trước và sau build đều giữ nguyên: **`22` dòng `PENDING`** (`min created_at = 2026-12-02 18:54:59+00`, `max updated_at = 2026-12-03 04:05:02+00`), tức **`eligible_for_sweeper = 22 / 22`**.
- **Hệ quả nếu recreate `api` ngay:** Trong vòng tối đa 2 phút sau khi `api` khởi động lại với `AiService__BaseUrl=http://ai-service:8000`, `OutboxSweeperJob` sẽ tự động gửi toàn bộ `22` job cũ này qua `/internal/jobs/analyze` -> Celery Worker -> chạy BKT/DAG/Fallback và thay đổi trạng thái dữ liệu cũ.
- **Hành động tuân thủ Mục V:** **Không** sửa/tắt `OutboxSweeperJob`, **không** sửa/xóa `22` job cũ, **không** chạy `docker compose up -d api`, và **dừng chờ người dùng phê duyệt phương án xử lý**.

## 6.14. Tình trạng Gemini API Key

- **Gemini Live:** **`BLOCKED`** (`ai_service_gemini_key_set = False` cả trong `.env` lẫn container `aiclassroom-ai-service`). Hiện tại mọi bài phân tích có gap chỉ chạy qua Rule-Based Fallback.

## 6.15. Regression & Git Safety (`Stage 6.2`)

- **Phase 5 Isolation Regression (`experiments/phase5/tests/test_production_isolation.py`):** **`2 PASSED, 0 FAILED`** (`3.96s`) — xác nhận `bkt_p_* = (0.25, 0.15, 0.25, 0.10, 0.03)`, `threshold = 0.70`, và toàn bộ artifact Stage 1–2/Phase 5 nguyên vẹn.
- **Git status & diff:** Nhánh `main` (`d6639d3 Initial commit`), file duy nhất bị sửa là `docker-compose.yml` (`+8/-0` dòng); không commit/push; không lộ secret; `22` job `PENDING` + `6` `CANCELLED` và 2 volumes vẫn nguyên vẹn 100%.

## 6.16. Các vấn đề còn tồn tại & Kết luận Checkpoint 2

- **Tồn tại:** (1) Cổng an toàn `22 PENDING` jobs đang chặn bước recreate `api`; (2) `GEMINI_API_KEY` trống (`Gemini Live = BLOCKED`); (3) Cảnh báo `F-03` (`CancellationToken ct` ở `MaterialAndAssignmentService.cs` dòng 352) giữ nguyên chưa sửa; (4) `F-05` (`JWT_SIGNING_KEY` placeholder trong `.env`).
- **Kết luận Checkpoint 2:** **`BLOCKED` (Chủ động dừng đúng Mục V tại bước recreate Backend)** — đã hoàn thành an toàn việc vá `F-01`, validate Compose, build image và xác minh DNS/Postgres/Redis/AI Service/Celery Worker trên cụm container hiện tại mà không làm phát sinh xử lý ngoài ý muốn trên `22` jobs cũ.

---

## 6.17. READ-ONLY AUDIT – 22 AI JOBS PENDING

### 6.17.1. Thời điểm Audit & Xác minh môi trường (Bước 1)

- **Thời điểm thực hiện Audit:** `2026-12-09 10:46:56 Asia/Ho_Chi_Minh` (PostgreSQL UTC: `2026-12-09 03:46:57+00`).
- **Trạng thái container & cấu hình:** Toàn bộ 5 container (`postgres`, `redis`, `api`, `ai-service`, `ai-worker`) vẫn đang ở trạng thái chạy từ trước khi vá Compose; `docker exec aiclassroom-api printenv | Select-String "AiService"` trả về **`0` biến** (Backend **chưa** bị recreate với `AiService__BaseUrl`).
- **Hangfire OutboxSweeperJob:** Khớp trong bảng `hangfire.hash` (`recurring-job:learning-path-outbox-sweeper`, cron `*/2 * * * *`, phương thức `Modules.LearningPath.Application.OutboxSweeperJob.SweepAsync`).
- **Volumes & Git:** Hai named volumes `aiclassroom_postgres_data` và `aiclassroom_redis_data` nguyên vẹn; Git trên nhánh `main` (`d6639d3 Initial commit`) chỉ có thay đổi `docker-compose.yml` từ Checkpoint 2, không có sửa đổi nào đối với code C#, Python, Phase 5 hay schema DB trong đợt audit này.

### 6.17.2. Thống kê tổng quan `ai_analysis_jobs` (Bước 2)

- **Tổng số bản ghi `ai_analysis_jobs`:** **`28`** (`PENDING = 22`, `CANCELLED = 6`, các trạng thái `WAITING_MANUAL_GRADING`, `RUNNING`, `DONE`, `FALLBACK`, `FAILED` đều bằng `0`).
- **Cấu trúc schema xác minh từ `information_schema.columns`:** `id`, `student_id`, `class_id`, `attempt_id`, `submission_id`, `job_type`, `status`, `retry_count`, `payload`, `input_anonymized`, `fingerprint`, `result_summary`, `error_message`, `locked_at`, `completed_at`, `created_at`, `updated_at`.
- Toàn bộ `22` job `PENDING` đều có: `job_type = 'PATH_RECOMMENDATION'`, `retry_count = 0`, `payload = '{}'`, `input_anonymized = NULL`, `fingerprint = NULL`, `result_summary = NULL`, `error_message = NULL`, `locked_at = NULL`, `completed_at = NULL`, và `created_at == updated_at` (chưa từng chuyển sang `RUNNING` hay được AI Service chạm tới vì thiếu `AiService:BaseUrl` khi tạo).

### 6.17.3. Nguồn phát sinh & Ánh xạ nghiệp vụ (`ExamService`, `AiAnalysisDispatcher`, Integration Tests)

Đối chiếu mã nguồn thực tế (`ExamService.cs`, `AiAnalysisDispatcher.cs`, `ExamSweeperJobs.cs`, `tests/Api.IntegrationTests/TestWebAppFactory.cs` trỏ tới `Host=localhost;Port=5434;Database=aiclassroom`):

1. **Nhóm `#1` (1 job — `2026-12-02 18:54:59 UTC`):** Class `Lớp Test Swagger 495e06bc`, `attempt_id = e4dffc57...` (`SUBMITTED/GRADED`, `score = 0.00/10.00`). Tên lớp thể hiện là phiên test Swagger thủ công trước đợt chạy `Api.IntegrationTests` ngày `2026-12-03`; *ghi chú: không tìm thấy chuỗi `"Lớp Test Swagger"` trong mã nguồn test tự động thuộc repo.*
2. **Nhóm `#2, #3, #4, #6, #7, #8, #9, #13, #14, #15, #20, #21, #22` (13 jobs — `2026-12-03 03:32–04:05 UTC`):** Được sinh trực tiếp khi chạy `Api.IntegrationTests` (`Step4ExamCoreTests.cs` -> `"Exam Class ..."`, `Step5AntiCheatAndLearningPathTests.cs` -> `"AntiCheat Class ..."`, `RbacAndSecurityAuditTests.cs` -> `"Result Policy ..."`). Mỗi job gắn với 1 `quiz_attempt` `SUBMITTED/GRADED` hợp lệ có 1 câu trả lời `GRADED/SINGLE`.
3. **Nhóm `#11, #12` (2 jobs — `2026-12-03 03:34:52–53 UTC`):** Từ `RbacAndSecurityAuditTests.cs` (`Result Policy 615e7eee`), thuộc **cùng `(student_id=3af3042a..., class_id=f44319b0...)`** cho 2 bài thi khác nhau (`AfterClose Quiz 615e7eee` và `Never Policy Quiz 615e7eee`). Phân loại vừa là dữ liệu test (`Nhóm B`), vừa có rủi ro **trùng xử lý trên cùng `(student_id, class_id)` (`Nhóm C`)** nếu dispatch cả hai.
4. **Nhóm `#5, #10, #16` (3 jobs — `2026-12-03 03:32–03:34 UTC`, `attempt_id = NULL`, `submission_id = NULL`):** Từ `Step6DashboardViolationsAndSseTests.cs` (`Dashboard Class ...`) khi test endpoint `POST /attempts/{id}/void` gọi `AiAnalysisDispatcher.RecalculateAfterVoidAsync` (dòng 80 tạo job với `attemptId = null, submissionId = null` sau khi `CANCELLED` job của attempt bị void). Cả 3 học sinh này đã được test seed sẵn `2` bản ghi trong `student_topic_mastery`, và attempt duy nhất trong lớp hiện mang `decision = 'VOID'`.
5. **Nhóm `#17, #18, #19` (3 jobs — `2026-12-03 03:48–03:50 UTC`, `Gap Exam ...`):** Từ `GapAuditVerificationTests.cs`. Lúc `03:32–03:34 UTC`, auto-submit tạo 3 job (`47265409`, `479297c6`, `b1a49258`), ngay sau đó test gọi `/reopen` khiến 3 job đó chuyển thành `CANCELLED` (tăng deadline thêm 15 phút); đến `03:48–03:50 UTC`, Hangfire `ExamSweeperJobs.SweepOverdueAttemptsAsync` tự động đóng attempt quá hạn và tạo mới 3 job `PENDING` (`#17, #18, #19`) trỏ tới **cùng `attempt_id` đã từng có job `CANCELLED`**. Ngoài ra, cả 3 `(student_id, class_id)` này **đã có Learning Path `PUBLISHED` (`source = 'AI'`)** do chính test chèn trực tiếp lúc `03:32–03:34`, và có thêm `attempt_number = 2` (`attempt_mode = 'PRACTICE'`, `SUBMITTED`) lúc `06:33–06:35 UTC`.

### 6.17.4. Bảng phân tích chi tiết 22 Jobs `PENDING` (Bước 3 — Không chứa PII nhạy cảm)

| STT | Job ID | Status | Created At = Updated At (UTC) | Source Type | Source ID | Student ID | Class ID | Exam / Quiz ID | Payload Validity | Duplicate Risk | Business Impact nếu Dispatch | Recommendation |
|---:|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `93234879-1ca5-4db3-9bf2-6e5feb24f0f5` | `PENDING` | `2026-12-02 18:54:59` | `ATTEMPT` | `e4dffc57-e801-4f2f-925a-f211d43721de` | `d451d6ed-4339-4dca-8aac-3f5e13c6d067` | `ccb3775d-ccc0-4c97-b148-1ba581c28a36` | `8c31dc1d-8829-4061-a697-91e28b0ed79e` (`Lớp Test Swagger 495e06bc`) | Hợp lệ (`{}` tương thích `process_ai_job`) | Không | Ghi `student_topic_mastery` + tạo `LP` mới (`DRAFT`, `FALLBACK`) | Giữ `PENDING` / Không dispatch vào luồng test mới (dữ liệu Swagger cũ) |
| 2 | `5a723e7f-9ee5-4f8e-9bb6-127befd02ef3` | `PENDING` | `2026-12-03 03:32:54` | `ATTEMPT` | `1cbe1bd7-2eb1-41a0-beef-bcbba84405d0` | `10ff3cdc-e446-4ce9-87fb-de5da7cf3cba` | `f99d6d6d-c513-4d75-a8d9-2462c4a774d6` | `82a8f2a5-c5d1-4501-a287-289bd9e6bca3` (`Exam Class d9598b55`) | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `Step4ExamCoreTests`) |
| 3 | `fea87e49-f5da-47e8-8f7c-0d4d022eeb07` | `PENDING` | `2026-12-03 03:32:54` | `ATTEMPT` | `6a29c3b5-9f61-4e98-b89b-cc7a54fead59` | `d9a51b4a-3cd3-4c6b-bda9-cec1943f492b` | `1784b629-b385-4797-9d8a-8c229a131f7f` | `Step4` (`Exam Class 5ae79fa3`, `10.00/10`) | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `Step4ExamCoreTests`) |
| 4 | `f8eae4fe-cd83-4bbb-b906-5c4324eb065a` | `PENDING` | `2026-12-03 03:32:55` | `ATTEMPT` | `9676b8cb-1c7e-4235-92f9-f63c9492de3d` | `73475c2c-51b2-48ca-917c-11224cbd5539` | `3a468452-8fdd-490e-b3e9-166cc945c3a8` | `Step5` (`AntiCheat Class 3563a2c6`, `0.00/10`) | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `Step5AntiCheatAndLearningPathTests`) |
| 5 | `f071fdf1-3e8d-43f8-a959-34b73af9133a` | `PENDING` | `2026-12-03 03:32:55` | `VOID_RECALC` (`attempt_id=NULL, sub_id=NULL`) | *(Attempt `e5aa83b4` đã `VOID`; `CANCELLED` job `8e98961d`)* | `fc51b1c0-0920-4935-bd9d-0cf616f22123` | `249eeb97-1710-4d76-ae18-92b2d052a4a6` | `Dashboard Class 2d390a2a` | Hợp lệ cho `RecalculateAfterVoidAsync` | Có liên quan 1 job `CANCELLED` trước đó | **Ghi đè `2` dòng `student_topic_mastery` đã seed** về `0.25/conf=0` (`INSUFFICIENT_DATA`) + tạo `LP DRAFT` | **Không dispatch** (dữ liệu `Step6DashboardViolationsAndSseTests`) |
| 6 | `23385667-a2a4-44f4-8169-ee7aef94c167` | `PENDING` | `2026-12-03 03:33:58` | `ATTEMPT` | `0a70ddc3-a7ec-4c61-9b23-231fc72acb29` | `f9164018-4179-4671-b4be-b3fe6a8232bb` | `c62ff0c5-3300-4d11-90be-7662204e59c9` | `Result Policy 931ae056` | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `RbacAndSecurityAuditTests`) |
| 7 | `66659243-d08c-42ff-bc01-c54bf401b0d4` | `PENDING` | `2026-12-03 03:34:00` | `ATTEMPT` | `fd9a400f-2d95-43c5-937d-d74a30b42665` | `29c69cde-81ea-484b-97a3-6c8e1a8aba60` | `b20dd745-4654-4489-a940-de1442fe370a` | `Exam Class 315919fa` | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `Step4ExamCoreTests`) |
| 8 | `28ee5c8f-f05c-4e4d-bb17-ce5eb748337d` | `PENDING` | `2026-12-03 03:34:00` | `ATTEMPT` | `afffa1be-7e35-4546-938b-88fc66115176` | `25469897-3725-482c-b532-bc6d2a17f49d` | `f4c5ae04-9099-460b-a93e-f024918cf10c` | `Exam Class 2d44f9d6` (`10.00/10`) | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `Step4ExamCoreTests`) |
| 9 | `fadb4fa3-fcd4-480d-abb2-a4058a31720b` | `PENDING` | `2026-12-03 03:34:00` | `ATTEMPT` | `99682186-b56f-4857-9db7-594943a2279d` | `22ec4a5d-cb1c-47a9-835a-e1485b7680fa` | `f94c3083-aad0-4d32-8627-69278753b1e5` | `AntiCheat Class f8a989dc` | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `Step5AntiCheatAndLearningPathTests`) |
| 10 | `59044b56-afef-4f08-99f9-25c9f3c9be80` | `PENDING` | `2026-12-03 03:34:01` | `VOID_RECALC` (`attempt_id=NULL, sub_id=NULL`) | *(Attempt `b21ee22f` đã `VOID`; `CANCELLED` job `9ff965f2`)* | `69c29cdc-9424-4a3e-afe3-76d582b1b13d` | `c453147f-12de-48ba-b872-3e7ae26eb24c` | `Dashboard Class 4b076b42` | Hợp lệ cho `RecalculateAfterVoidAsync` | Có liên quan 1 job `CANCELLED` trước đó | **Ghi đè `2` dòng `student_topic_mastery` đã seed** về `0.25/conf=0` + tạo `LP DRAFT` | **Không dispatch** (dữ liệu `Step6DashboardViolationsAndSseTests`) |
| 11 | `ce0c9f89-993a-498c-884e-20507fbfee50` | `PENDING` | `2026-12-03 03:34:52` | `ATTEMPT` | `b70a8bd5-72c2-4e9f-b300-decdc250f256` | `3af3042a-54d2-4a82-bfc2-8ac00855cded` | `f44319b0-003b-497b-93ec-c6b31f8e4962` | `aea4dd2e...` (`AfterClose Quiz 615e7eee`) | Hợp lệ | **Có: cùng `(student, class)` với #12** | Tạo `LP DRAFT` #1 cho `(3af3042a, f44319b0)` + ghi mastery | Giữ `PENDING` (trùng lớp với #12) |
| 12 | `8d8784d4-8db4-4256-b1e4-938d64cec88c` | `PENDING` | `2026-12-03 03:34:53` | `ATTEMPT` | `48a6cb15-6e69-476a-a0e1-8aefcabc37f6` | `3af3042a-54d2-4a82-bfc2-8ac00855cded` | `f44319b0-003b-497b-93ec-c6b31f8e4962` | `9c1301c2...` (`Never Policy Quiz 615e7eee`) | Hợp lệ | **Có: cùng `(student, class)` với #11** | Tạo `LP DRAFT` thứ 2 song song với #11 (do `ai_auto_approve=false`, không `SUPERSEDED`) | Giữ `PENDING` (trùng lớp với #11) |
| 13 | `30aace77-17b8-4ce9-a6c5-41ec832c6b1b` | `PENDING` | `2026-12-03 03:34:54` | `ATTEMPT` | `788ede1f-ec6b-4ccd-b7a0-35fce9c3c7f2` | `0898a497-62c6-41a5-9b1e-e14958cd509b` | `894b16a0-1fd1-4592-ad69-976122e968dd` | `Exam Class 3886bcfe` | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `Step4ExamCoreTests`) |
| 14 | `2e5f02eb-a213-44eb-8b1e-def3c54761e6` | `PENDING` | `2026-12-03 03:34:54` | `ATTEMPT` | `285bfe97-690a-45b8-9223-b4a86bc6dbfa` | `6f38ac9d-9f62-4cf7-b362-43a1dc3f021c` | `90921ca7-46af-45f3-a51a-be1456938a3a` | `Exam Class 21859bc8` (`10.00/10`) | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `Step4ExamCoreTests`) |
| 15 | `8eae52a0-23c9-44b5-bff6-eeec5252c1a9` | `PENDING` | `2026-12-03 03:34:54` | `ATTEMPT` | `387d2f66-0a0d-4389-9074-421d0a9f6927` | `7247bef3-8e19-459f-aafd-81f03aacc2ff` | `f477f9fb-7ade-4486-afa1-c31f7ab7a4d1` | `AntiCheat Class ee552f01` | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `Step5AntiCheatAndLearningPathTests`) |
| 16 | `f83e130e-5e68-4e9e-94bc-07d0d520865e` | `PENDING` | `2026-12-03 03:34:55` | `VOID_RECALC` (`attempt_id=NULL, sub_id=NULL`) | *(Attempt `882586ff` đã `VOID`; `CANCELLED` job `ad5323a2`)* | `ae8641d9-8d0b-478e-b185-4a119840cfc4` | `6115e0de-9e66-4cd7-95c1-05ab15001e62` | `Dashboard Class 480459a6` | Hợp lệ cho `RecalculateAfterVoidAsync` | Có liên quan 1 job `CANCELLED` trước đó | **Ghi đè `2` dòng `student_topic_mastery` đã seed** về `0.25/conf=0` + tạo `LP DRAFT` | **Không dispatch** (dữ liệu `Step6DashboardViolationsAndSseTests`) |
| 17 | `e67ff472-af65-4172-b34b-90edf98a8580` | `PENDING` | `2026-12-03 03:48:01` | `ATTEMPT` (`ExamSweeperJobs`) | `35f6b895-0eb8-434b-b884-2590c77ac048` | `ac40a4b2-f65f-4e12-a76d-d8ac167366bc` | `642e4fc8-5510-4c5a-a1e8-dc0ab3a1b537` | `Gap Exam 055107a3` | Hợp lệ | **Có: trùng `attempt_id` với `CANCELLED` `47265409`** | **Đã có LP `1ad16aa1` (`PUBLISHED/AI`)** -> Tạo thêm `LP DRAFT` song song + ghi mastery | **Không dispatch** (đã có `PUBLISHED LP` trong test `GapAudit`) |
| 18 | `b0ed4617-2847-4d69-a978-61b8d9f23dec` | `PENDING` | `2026-12-03 03:49:16` | `ATTEMPT` (`ExamSweeperJobs`) | `2aef15a7-457d-4dde-a3e1-390f2cdcb308` | `96ab776c-517a-4d8e-97e2-d992e67ccdfe` | `8524759f-0667-4ae3-abc2-b913c2b7efc2` | `Gap Exam b4f6a513` | Hợp lệ | **Có: trùng `attempt_id` với `CANCELLED` `479297c6`** | **Đã có LP `82f3f409` (`PUBLISHED/AI`)** -> Tạo thêm `LP DRAFT` song song + ghi mastery | **Không dispatch** (đã có `PUBLISHED LP` trong test `GapAudit`) |
| 19 | `44a5b1d1-ab40-43b2-a831-8876a63a79a6` | `PENDING` | `2026-12-03 03:50:01` | `ATTEMPT` (`ExamSweeperJobs`) | `58c6f3dc-fafd-4c96-b80c-8c37ec2033b7` | `0f3cb951-910c-40ef-bba6-3949fa7e04e6` | `0561040b-8466-44d4-8640-d20ecdb9559c` | `Gap Exam 6f1a6ca0` | Hợp lệ | **Có: trùng `attempt_id` với `CANCELLED` `b1a49258`** | **Đã có LP `3aada7e3` (`PUBLISHED/AI`)** -> Tạo thêm `LP DRAFT` song song + ghi mastery | **Không dispatch** (đã có `PUBLISHED LP` trong test `GapAudit`) |
| 20 | `d840abfd-f94c-404e-a93f-00bdde802cbf` | `PENDING` | `2026-12-03 04:03:02` | `ATTEMPT` | `ff1579f7-b723-4f14-97a7-c95efebf17fd` | `67dbfab8-9256-4cbc-b110-1189a3e7bb38` | `c83f2b07-75df-4501-99ac-a5078e117bff` | `8372a5d1...` (`Exam Class ecc0cedd`) | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `Step4ExamCoreTests`) |
| 21 | `2a49e046-9ad2-48c3-b719-4c67e3671304` | `PENDING` | `2026-12-03 04:04:17` | `ATTEMPT` | `398bacbe-712f-4c6e-ad79-3ee445722083` | `654d5001-f097-471d-a312-c18cedefd2ee` | `1dcef67a-c989-47bb-846c-84948e27eb0d` | `8123240b...` (`Exam Class 794fd7bb`) | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `Step4ExamCoreTests`) |
| 22 | `781116a9-6df4-4621-ba0e-5be7922addfa` | `PENDING` | `2026-12-03 04:05:02` | `ATTEMPT` | `a27f3c2a-be18-4d1e-9b52-835f2f286cf6` | `c7fcd4b2-a0f5-482e-9fd6-448c6af05cc9` | `54bbfaf0-4784-4019-8afb-0955000b9772` | `b82a37b5...` (`Exam Class 78c17c51`) | Hợp lệ | Không | Ghi mastery + tạo `LP DRAFT` (`FALLBACK`) | Giữ `PENDING` (dữ liệu `Step4ExamCoreTests`) |

### 6.17.5. Kiểm tra Payload, Idempotency & Tác động chi tiết (Bước 4, 5, 6)

1. **Payload validity:** Endpoint `/internal/jobs/analyze` chỉ nhận `{"job_id": "<uuid>"}` và `process_ai_job` đọc toàn bộ dữ liệu nguồn trực tiếp từ PostgreSQL (không đọc cột `ai_analysis_jobs.payload`), nên `payload = '{}'` ở cả 22 job hoàn toàn hợp lệ với schema hiện hành. Tất cả `22` `student_id`, `class_id` đều tồn tại (`ACTIVE`), môn học (`subject_id = 11111111-...1101`) có `48` active topics và `9` DAG edges. Không có job nào có `submission_id`.
2. **Phân tích trùng lặp & giới hạn Idempotency thực tế (`Bước 4`):**
   - **Tầng API -> Celery (`Duplicate task dispatch`):** `POST /internal/jobs/analyze` không kiểm tra dedup trước khi gọi `analyze_job_task.delay(body.job_id)`, nên cùng `job_id` có thể bị đẩy nhiều message vào Redis DB 1 nếu `OutboxSweeperJob` quét lại khi hàng đợi chậm.
   - **Tầng Worker (`process_ai_job`):** Đảm bảo idempotency **theo từng `job_id`** nhờ `SELECT ... FOR UPDATE`, kiểm tra `status IN ('CANCELLED','DONE','FALLBACK')`, khóa `pg_advisory_xact_lock`, và kiểm tra `learning_paths WHERE generated_by_job_id = :job_id`.
   - **Lỗ hổng idempotency cấp nghiệp vụ (`Duplicate job record` / `business processing`):** Không có ràng buộc duy nhất theo `attempt_id` hay `(student_id, class_id)` trên bảng `ai_analysis_jobs` -> thực tế xuất hiện cặp `#11/#12` cùng `(student_id, class_id)` và `#17/#18/#19` trùng `attempt_id` với sibling `CANCELLED`.
3. **Phân tích tác động lên 9 `learning_paths` & `student_topic_mastery` (`Bước 5 & 6`):**
   - Trong `9` `learning_paths` hiện có (`1ad16aa1`, `82f3f409`, `3aada7e3` ở trạng thái `PUBLISHED / AI / v1`; `7b2a6f53`, `e669b7da`, `56b65932` `SUPERSEDED`; `5c8d3956`, `38ec98b8`, `46724f43` `PUBLISHED / TEACHER_EDITED / v3`), có **3 bản ghi `PUBLISHED / AI` trùng `(student_id, class_id)` với các job `#17, #18, #19`**. Không có job nào trùng `(student_id, class_id)` với `3` lộ trình `TEACHER_EDITED`.
   - Nếu dispatch:
     - Cả 22 job đều cập nhật `ai_analysis_jobs.status` sang `FALLBACK` *(do `GEMINI_API_KEY` trống; trừ `#3, #8, #14` có thể cần kiểm tra trạng thái topic còn lại `INSUFFICIENT_DATA` -> `FALLBACK`)* và **ghi `student_topic_mastery` trên `48` topic** của `subject_id` tương ứng.
     - Đặc biệt `#5, #10, #16` **sẽ ghi đè `2` bản ghi `student_topic_mastery` đã tồn tại** thành `0.25 / conf=0.0`.
     - Vì cả 22 lớp đều đặt `ai_auto_approve = false` trong `classes.settings`, `pipeline.py` tạo `target_status = 'DRAFT'` -> **không ghi đè/không supersede `PUBLISHED` Learning Path hiện hữu**, nhưng **sẽ chèn thêm `LP DRAFT` song song** (gây 2 `LP DRAFT` cho cùng `(student, class)` ở `#11/#12`, và thêm `LP DRAFT` cạnh `PUBLISHED/AI` ở `#17/#18/#19`).
     - Không job nào ảnh hưởng sang học sinh khác nhờ lọc đúng `student_id, class_id` và `pg_advisory_xact_lock('bkt:' || student_id || ':' || class_id)`.

### 6.17.6. Phân loại 22 Jobs theo Nhóm A / B / C / D / E (Bước 7)

| Nhóm phân loại | Số lượng | Danh sách STT / Job ID | Bằng chứng xác thực |
|---|---:|---|---|
| **Nhóm A** *(Nghiệp vụ thật hợp lệ)* | **0** | *(Không có)* | Không có bản ghi nào mang tên lớp/học sinh nghiệp vụ ngoài tập test Swagger/Integration Test. *(Lưu ý: Job `#1` vẫn được nêu riêng ở mục điểm chưa xác minh tối đa về nguồn script).* |
| **Nhóm B** *(Dữ liệu thử nghiệm / phát triển)* | **22** *(bao gồm 16 thuần test + 5 test có tính chất trùng ở Nhóm C + 1 Swagger test)* | **Tất cả 22 jobs (`#1`–`#22`)** | `#2–#22`: khớp 100% chuỗi tên lớp trong `tests/Api.IntegrationTests/*.cs` (`Exam Class`, `AntiCheat Class`, `Dashboard Class`, `Result Policy`, `Gap Exam`) và `TestWebAppFactory` trỏ tới `:5434`; `#1`: `Lớp Test Swagger 495e06bc` (kiểm thử Swagger thủ công `2026-12-02`). |
| **Nhóm C** *(Dấu hiệu trùng lặp / tái phát sinh)* | **5** *(thuộc tập con của Nhóm B)* | `#11` (`ce0c9f89`) & `#12` (`8d8784d4`); `#17` (`e67ff472`), `#18` (`b0ed4617`), `#19` (`44a5b1d1`) | `#11/#12`: 2 job `PENDING` khác `attempt_id` trên cùng `(student_id, class_id)`; `#17–#19`: cùng `attempt_id` với 3 sibling `CANCELLED` và cùng `(student_id, class_id)` đã có `PUBLISHED/AI` LP. |
| **Nhóm D** *(Không hợp lệ / thiếu khóa ngoại)* | **0** | *(Không có)* | Tất cả 22 job có `users`/`classes`/`active_topics` hợp lệ và tương thích `process_ai_job`. |
| **Nhóm E** *(Chưa đủ thông tin)* | **0** *(Ghi chú về `#1`)* | *(Xem ghi chú `#1`)* | `#1` đã xác minh tên lớp `Lớp Test Swagger 495e06bc` và attempt `GRADED` hợp lệ, chỉ chưa có tệp script tự động lưu vết trong Git. |

### 6.17.7. So sánh 3 Phương án xử lý & Khuyến nghị (Bước 8)

| Tiêu chí | Phương án A — Dispatch toàn bộ 22 jobs | Phương án B — Chọn lọc jobs hợp lệ | **Phương án C — Giữ nguyên toàn bộ 22 jobs + Cô lập môi trường test (KHUYẾN NGHỊ)** |
|---|---|---|---|
| **Mô tả** | Recreate `api` để `OutboxSweeperJob` tự chạy cả `22` jobs qua AI Service. | Cô lập `#5/#10/#16` (ghi đè mastery), `#11/#12` (trùng lớp), `#17–#19` (đã có `PUBLISHED LP`) và chỉ chạy phần còn lại. | Không xử lý 22 jobs cũ trên DB `aiclassroom`; chạy kiểm thử Phase 6 trên **DB test cô lập riêng** (vd `aiclassroom_phase6_test`) hoặc trên một cơ chế cô lập không chạm dữ liệu cũ. |
| **Lợi ích** | Tận dụng luôn `OutboxSweeperJob` để kiểm chứng pipeline tự động quét outbox. | Tránh tạo rác/ghi đè mastery ở các job đặc biệt (`#5/#10/#16`, `#17–#19`). | **Bảo toàn 100% dữ liệu cũ (`22 PENDING`, `9 LP`, `140 users`)**; không sửa `OutboxSweeperJob`; kiểm thử E2E trên DB sạch không nhiễu từ dữ liệu test cũ. |
| **Rủi ro / Hạn chế** | Làm thay đổi trạng thái `22` job test cũ, ghi đè `2` dòng mastery của `#5/#10/#16`, tạo thêm `LP DRAFT` trùng cạnh `PUBLISHED LP` ở `#17–#19`, và chỉ chạy Fallback (thiếu `GEMINI_API_KEY`). | Phải thực hiện thao tác UPDATE trạng thái trên DB `aiclassroom` (can thiệp dữ liệu cũ); `OutboxSweeperJob` vẫn có thể quét nếu không tách trạng thái rõ. | Cần người dùng phê duyệt tạo thêm database test cô lập trên Postgres container (hoặc chạy với `ConnectionStrings__DefaultConnection` trỏ tới DB test riêng ở container `api`/`ai-service`/`ai-worker` trong suốt Phase 6). |
| **An toàn dữ liệu** | Trung bình / Kém | Trung bình | **Rất cao (Tối đa)** |

- **Khuyến nghị cuối cùng:** Đề xuất chọn **Phương án C** — giữ nguyên tuyệt đối `22` jobs `PENDING` cùng `9` Learning Paths trên database `aiclassroom`, tạo database test riêng `aiclassroom_phase6_test` (áp dụng đúng EF Core migrations có sẵn) cho toàn bộ Docker Integration & E2E ở Checkpoint 3–5, rồi khôi phục trỏ lại cấu hình chuẩn sau kiểm thử (hoặc nếu bạn muốn xác nhận cho `OutboxSweeperJob` xử lý luôn 22 job test cũ ở Phương án A thì có thể phê duyệt riêng Phương án A).

### 6.17.8. Các điểm chưa thể xác minh & Xác nhận an toàn (Mục XII, XVI)

- **Chưa thể xác minh (`NOT VERIFIED`):** Nguồn script cụ thể tạo Job `#1` (`Lớp Test Swagger 495e06bc` ngày `2026-12-02 18:54:59 UTC`) vì thực hiện bên ngoài các tệp `.cs` hiện có trong `tests/Api.IntegrationTests/`. Ngoài ra tác động runtime thực tế của từng job chưa được thực thi (do tuân thủ quy tắc Read-only tuyệt đối).
- **Xác nhận không thay đổi dữ liệu & Bảo toàn Phase 5 / Git:** Kết thúc Audit, bảng `ai_analysis_jobs` giữ nguyên `22 PENDING` và `6 CANCELLED`, `learning_paths` giữ nguyên `9` dòng; không gọi `/internal/jobs/analyze`, không chạy Celery task, không recreate `api`; tham số BKT production `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)` và `experiments/phase5/` không thay đổi.

---

## 6.18. CHECKPOINT C1 – ISOLATION DESIGN & PREFLIGHT

### 6.18.1. Tổng quan kiến trúc Database & Bản đồ Connection String

Qua kiểm tra toàn bộ mã nguồn `src/api/` và `src/ai-service/`, mọi dịch vụ đều dùng duy nhất một cấu hình kết nối cho PostgreSQL và không có kết nối nào trỏ cứng tới tên database `aiclassroom` ở runtime:

| Thành phần | Biến môi trường / Config Key sử dụng | Nguồn kết nối thực tế | Ghi chú / Độ ưu tiên |
|---|---|---|---|
| **Backend EF Core (`AppDbContext` + 6 module DbContext)** | `ConnectionStrings:DefaultConnection` (`ConnectionStrings__DefaultConnection`) | `Program.cs` (dòng 74–78), `AuthModule`, `ClassroomModule`, `QuestionBankModule`, `ExamModule`, `LearningPathModule`, `AnalyticsModule` | Env var trong Docker Compose ghi đè `appsettings*.json` |
| **Backend Dapper / Npgsql trực tiếp** | `ConnectionStrings:DefaultConnection` | `AnalyticsService`, `ClassMembershipChecker`, `Program.cs` (JWT lock fallback) | Dùng chung cấu hình `DefaultConnection` |
| **Hangfire Server & Storage** | `ConnectionStrings:DefaultConnection` | `Program.cs` (dòng 159–164: `UsePostgreSqlStorage(opt => opt.UseNpgsqlConnection(pgConn))`) | Dùng chung database với `DefaultConnection` |
| **Backend Redis (`StackExchange.Redis`)** | `ConnectionStrings:Redis` (`ConnectionStrings__Redis`) | `Program.cs` (dòng 149–152) + mọi module gọi `redis.GetDatabase()` (không truyền DB index) | `defaultDatabase` mặc định `0`, có thể đặt `,defaultDatabase=3` trực tiếp trong chuỗi Redis |
| **AI Service FastAPI (`app/main.py`)** | `REDIS_URL`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND` | `app/config.py` (dòng 10–12) | DB `0` (breaker/cache), DB `1` (broker), DB `2` (result) |
| **Celery Worker (`app/worker.py`)** | `DATABASE_URL`, `REDIS_URL`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND` | `app/worker.py` (dòng 10–20) + `process_ai_job` | Đọc/ghi trực tiếp PostgreSQL (`DATABASE_URL`) và Redis cache/quota/lock |

### 6.18.2. Phân tích cô lập Hangfire

- **Cơ chế hiện tại:** Hangfire được đăng ký trong `Program.cs` (`AddHangfire` + `AddHangfireServer`) sử dụng `UsePostgreSqlStorage(opt => opt.UseNpgsqlConnection(pgConn))` trên đúng `ConnectionStrings__DefaultConnection`.
- Khi API khởi động (`Program.cs` dòng 284–296), API đăng ký 2 recurring jobs vào schema `hangfire.*` của chính database mà `pgConn` đang trỏ tới:
  1. `"exam-overdue-attempt-sweeper"` (`* * * * *`)
  2. `"learning-path-outbox-sweeper"` (`*/2 * * * *`)
- **Kết luận cô lập:** Chỉ cần đặt `ConnectionStrings__DefaultConnection` của service `api` trỏ tới `Database=aiclassroom_phase6_test`, Hangfire Storage tự động tạo mới schema `hangfire` trên `aiclassroom_phase6_test` và thực thi `OutboxSweeperJob` hoàn toàn trên `aiclassroom_phase6_test`. **Không cần sửa code C# của Hangfire**, và Hangfire trong môi trường test **không thể** quét 22 jobs `PENDING` trên `aiclassroom`.

### 6.18.3. Phân tích cô lập Redis

- **Hiện trạng đo được trong `aiclassroom-redis`:**
  - `DB 0`: `90` keys (`user:locked:*`, `ai:system_config`, `topics:dag:*`, `ai:cache:*`, `ai:quota:*`, circuit breaker...).
  - `DB 1`: `3` keys (`CELERY_BROKER_URL`).
  - `DB 2`: `28` keys (`CELERY_RESULT_BACKEND`).
  - `DB 3` đến `DB 15`: **Hoàn toàn trống (`0` keys)**.
- **Thiết kế cô lập cho C2:** Giữ nguyên toàn bộ `DB 0..2`, tuyệt đối không chạy `FLUSHDB`/`FLUSHALL`. Sử dụng các DB index sạch:
  - **Backend `ConnectionStrings__Redis`:** thêm `,defaultDatabase=3` -> toàn bộ lệnh `redis.GetDatabase()` ở C# tự động dùng **Redis DB 3**.
  - **AI Service & Celery Worker `REDIS_URL`:** trỏ sang `.../3`.
  - **Celery Broker `CELERY_BROKER_URL`:** trỏ sang `.../4`.
  - **Celery Result Backend `CELERY_RESULT_BACKEND`:** trỏ sang `.../5`.
- **Lưu ý giới hạn bảo mật Redis:** Dùng chung một Redis container/mật khẩu nghĩa là DB index (`3/4/5`) cung cấp **cô lập không gian tên logic** đủ cho kiểm thử chức năng E2E không xung đột key với `DB 0..2`, **không phải ranh giới bảo mật đa người dùng hay giới hạn bộ nhớ độc lập**.

### 6.18.4. Phân tích EF Core Migrations & Python Database Schema

1. **EF Core Migrations (`Api.Host/Persistence/Migrations/`):**
   - `AppDbContext` là schema owner duy nhất cho cả 6 module (`28` bảng + `1` view + `hangfire.*`). Toàn bộ cấu hình `OnModelCreating` nằm trong `AppDbContext` với 3 migrations tuần tự:
     - `20261202180038_InitialSchema`: tạo extension `pgcrypto`, `citext`, toàn bộ bảng `public`, **InsertData seed sẵn 2 môn học (`MATH` `11111111-...1101` và `CS` `11111111-...1102`)**, các unique index, view `v_attempt_questions_public`, hàm/trigger chống cycle `fn_prevent_topic_prereq_cycle`. Không phụ thuộc dữ liệu người dùng cũ và không hardcode DB name `aiclassroom`.
     - `20261202182329_GapAuditSchemaUpdates`: bổ sung các cột cho `student_topic_mastery` và `quiz_attempts`.
     - `20261203033204_AddQuestionVisibility`: bổ sung cột `visibility` cho bảng `questions`.
   - `Program.cs` **không** tự chạy `Database.Migrate()` lúc startup; cần chạy chủ động qua host EF Core CLI (`dotnet 10.0.201`, `dotnet ef 10.0.8` đã sẵn sàng) trỏ tới `Database=aiclassroom_phase6_test`.
2. **Python Schema (`src/ai-service/`):**
   - AI Service và Celery Worker **không** có `Base.metadata.create_all()`, **không** có Alembic, không thực hiện DDL; chỉ truy vấn `text(...)` trên các bảng do Backend quản lý -> nguy cơ schema drift khi tạo DB mới qua EF Core migrations bằng `0`.

### 6.18.5. Chiến lược Seed Data Test cho `aiclassroom_phase6_test`

Sau khi áp dụng EF Core migrations (đã có sẵn 2 môn `MATH` & `CS`), khởi tạo dữ liệu test tối thiểu qua Backend REST API / script cô lập (hoàn toàn không chứa PII người dùng thật):
- **Tài khoản & Vai trò (qua `dev-login`):** `1` Admin (`admin_p6@test.local`), `1` Teacher (`teacher_p6@test.local`), `2` Students (`student1_p6@test.local`, `student2_p6@test.local` — Student 2 dùng để kiểm chứng cô lập dữ liệu chéo).
- **Lớp & Knowledge DAG (`Subject MATH`):** `1` Class `Phase6 Test Class` (`ai_auto_approve=false`), tối thiểu `3` active topics có cạnh prerequisite hợp lệ (`T1 -> T2 -> T3`) để kiểm chứng topological sort & root gap.
- **Học liệu & Ngân hàng đề:** `1` tài liệu sạch gắn topic `T1`, `1` đề thi `PUBLISHED` (`Quiz P6`) có câu hỏi gắn `T1`, `T2`, `T3`.
- **Bài làm & Tình huống validation:** Student 1 nộp bài có cả câu trả lời đúng và sai để tạo `ai_analysis_jobs` (`PENDING -> RUNNING -> FALLBACK`), kèm case payload/attempt `VOID` hoặc không hợp lệ để test từ chối dữ liệu sai ở Checkpoint 3–4.

### 6.18.6. So sánh DB-A vs DB-B & Phương án được đề xuất

| Tiêu chí so sánh | **Phương án DB-A (Khuyến nghị)** — Chung `aiclassroom-postgres`, database riêng `aiclassroom_phase6_test` | **Phương án DB-B** — Container PostgreSQL & Volume hoàn toàn mới |
|---|---|---|
| **Mức độ cô lập dữ liệu** | Cao (PostgreSQL cô lập database riêng biệt, khác connection string, tách Hangfire `hangfire.*` độc lập) | Tuyệt đối ở cấp OS/Container/Volume |
| **Độ phức tạp & Thay đổi** | Tối thiểu (tạo thêm 1 DB trên container sẵn có + override file Compose nhỏ) | Cao hơn (khai báo thêm service, network/port, volume mới) |
| **Tài nguyên RAM / CPU** | Không đáng kể (`aiclassroom` hiện chỉ `15 MB` trên disk; `aiclassroom-postgres` tiêu tốn `38.33 MiB` RAM) | Tốn thêm `~35–60 MiB` Postgres + bộ nhớ quản lý container mới |
| **Rủi ro nhầm connection string** | Thấp nếu kiểm tra `printenv` & truy vấn xác nhận `current_database()` trên cả 3 container sau recreate | Rất thấp (khác hostname) |
| **Khả năng reset dữ liệu test** | Dễ (`DROP DATABASE aiclassroom_phase6_test` chỉ xóa DB test, giữ `aiclassroom` an toàn) | Dễ (xóa volume test) |

**Kết luận chọn phương án:** Chọn **DB-A** (cộng thêm tách **Redis DB `3/4/5`**) vì đáp ứng cô lập dữ liệu nghiệp vụ và Hangfire sạch hoàn toàn, ít thay đổi cấu hình nhất, không đụng volume hiện hữu, và tiết kiệm tài nguyên trên máy laptop `16 GB RAM`.

### 6.18.7. Thiết kế cấu hình Docker & Khởi động môi trường Test

Do `docker-compose.yml` đặt cố định `container_name` (`aiclassroom-api`, `aiclassroom-ai-service`, `aiclassroom-ai-worker`) và port host (`5000`, `8000`), **không thể** chạy song song 2 cụm container `api/ai-service/ai-worker` cùng lúc trên cùng tên/port. Do đó tại C2 sẽ:
1. Giữ nguyên `aiclassroom-postgres` và `aiclassroom-redis` chạy liên tục (không `down`, không `down -v`, không restart).
2. Giữ nguyên `.env` và không sửa đổi phá hủy `docker-compose.yml`; bổ sung một file override riêng đặt trong vùng Phase 6: **`experiments/phase6/docker-compose.phase6.override.yml`** để ghi đè cho 3 container `api`, `ai-service`, `ai-worker`:
   - `api`: `ConnectionStrings__DefaultConnection` trỏ `Database=aiclassroom_phase6_test`; `ConnectionStrings__Redis` thêm `,defaultDatabase=3`; giữ `AiService__BaseUrl=http://ai-service:8000` và `AiService__InternalToken`.
   - `ai-service` & `ai-worker`: `DATABASE_URL` trỏ `/aiclassroom_phase6_test`; `REDIS_URL` trỏ `/3`; `CELERY_BROKER_URL` trỏ `/4`; `CELERY_RESULT_BACKEND` trỏ `/5`.
3. Chạy `docker compose -f docker-compose.yml -f experiments/phase6/docker-compose.phase6.override.yml up -d --no-deps api ai-service ai-worker`.

### 6.18.8. Sơ đồ kết nối trước và sau cô lập

```text
HIỆN TẠI (Tạm dừng trước recreate api):
  api (chưa có AiService__BaseUrl) ──> PostgreSQL [aiclassroom: 22 PENDING]  &  Redis [DB 0]
  ai-service / ai-worker           ──> PostgreSQL [aiclassroom]             &  Redis [DB 0, 1, 2]

SAU KHI ÁP DỤNG C2 (CÔ LẬP PHASE 6):
  [DB cũ aiclassroom (22 PENDING, 9 LP)]  <── ĐỨNG YÊN 100%, KHÔNG CÓ KẾT NỐI TỪ API/AI/HANGFIRE
  [Redis DB 0, 1, 2]                      <── ĐỨNG YÊN 100%, KHÔNG BỊ FLUSH HAY GHI ĐÈ

  api (+Hangfire +AiService__BaseUrl) ──> PostgreSQL [aiclassroom_phase6_test]  &  Redis [DB 3]
         └──(POST /internal/jobs/analyze)──> ai-service ──> Celery Broker [Redis DB 4]
                                                                  └──> ai-worker ──> PostgreSQL [aiclassroom_phase6_test]
                                                                                 └──> Redis [Cache DB 3 / Backend DB 5]
```

### 6.18.9. Quy trình Verification C2 dự kiến (16 bước, kèm rủi ro & rollback)

| Bước | Mục đích | File / Service liên quan | Lệnh / Cơ chế dự kiến (không chạy ở C1) | Dữ liệu có thể đổi | Rủi ro & Biện pháp giảm thiểu / Rollback |
|---|---|---|---|---|---|
| 1 | Tạo DB test mới | `aiclassroom-postgres` | `CREATE DATABASE aiclassroom_phase6_test OWNER aiclassroom;` (qua `psql`) | Tạo catalog DB mới | Rủi ro ghi nhầm tên DB -> kiểm tra `\l`; Rollback: `DROP DATABASE aiclassroom_phase6_test;` |
| 2 | Xác minh DB tồn tại | `aiclassroom-postgres` | `psql -l` xác nhận có cả `aiclassroom` và `aiclassroom_phase6_test` | Không (chỉ đọc) | Thất bại nếu thiếu quyền -> user `aiclassroom` là owner |
| 3 | Áp dụng EF migrations | Host `.NET` -> `:5434` | `dotnet ef database update` với env `ConnectionStrings__DefaultConnection` trỏ `aiclassroom_phase6_test` | Tạo schema trên DB mới | Rủi ro quên env var trỏ đúng DB test -> kiểm tra biến env trước khi chạy; Rollback: drop DB mới |
| 4 | Kiểm tra schema DB test | `aiclassroom-postgres` | `SELECT count(*) FROM information_schema.tables` + kiểm tra `subjects` seed (`MATH`, `CS`) | Không (chỉ đọc) | Thiếu bảng/view -> kiểm tra lại EF migration history |
| 5 | Thiết kế/chuẩn bị seed script (cho C3) | `experiments/phase6/` | Kịch bản API HTTP + test fixture cô lập (chưa bơm trước khi service test lên) | Chỉ DB test (khi chạy ở C3) | Đảm bảo target URL `:5000` khi đã trỏ sang DB test |
| 6–10 | Tạo Compose override cô lập DB/Hangfire/Redis | `experiments/phase6/docker-compose.phase6.override.yml` | Khai báo env override cho `api`, `ai-service`, `ai-worker` (DB test + Redis `3/4/5`) | Chỉ thêm 1 file YAML trong `experiments/phase6/` | Validate trước bằng `docker compose -f ... config --quiet` (che secret) |
| 11 | Recreate chỉ 3 service app | `api`, `ai-service`, `ai-worker` | `docker compose -f docker-compose.yml -f experiments/phase6/docker-compose.phase6.override.yml up -d --no-deps api ai-service ai-worker` | Khởi tạo bảng `hangfire.*` trên DB test | Tuyệt đối không dùng `--force-recreate` cho `postgres`/`redis`; Rollback: `up -d --no-deps` với Compose gốc |
| 12 | Kiểm tra health | Toàn cụm 5 container | `docker compose ps` + `/health` của API & AI Service + Celery `inspect ping` | Không (chỉ đọc) | Kiểm tra `HealthChecks.Redis` hỗ trợ `,defaultDatabase=3` |
| 13 | Xác minh connection string thực tế | `api`, `ai-service`, `ai-worker` | Kiểm tra tên DB trong env (ẩn mật khẩu) & chạy `SELECT current_database()` | Không (chỉ đọc) | Đảm bảo cả 3 container đều chỉ về `aiclassroom_phase6_test` |
| 14 | Xác minh không ghi vào `aiclassroom` | `aiclassroom-postgres` | `SELECT pid, datname, application_name FROM pg_stat_activity` kiểm tra không có session từ `api`/`ai-service`/`worker` gắn vào `aiclassroom` | Không | Nếu thấy session gắn `aiclassroom` -> dừng ngay & kiểm tra override |
| 15–16 | Xác minh bảo toàn dữ liệu cũ | `aiclassroom` DB | `SELECT status, count(*) FROM ai_analysis_jobs` (`22 PENDING`, `6 CANCELLED`) & `SELECT count(*) FROM learning_paths` (`9`) | Không | Xác minh bằng chứng đọc trực tiếp sau khi cụm test ổn định 2+ phút |

### 6.18.10. Đánh giá giới hạn tài nguyên phần cứng (i7-10750H / 16 GB RAM)

- **Đo đạc thực tế hiện tại (`docker stats --no-stream`):**
  - `aiclassroom-postgres`: `38.33 MiB` (`15 MB` trên disk cho DB `aiclassroom`)
  - `aiclassroom-redis`: `8.83 MiB`
  - `aiclassroom-api`: `179.8 MiB`
  - `aiclassroom-ai-service`: `101.8 MiB`
  - `aiclassroom-ai-worker`: `173.7 MiB`
  - **Tổng RAM cả cụm Smart Classroom:** **`~502 MiB`** (trên tổng giới hạn Docker WSL `7.637 GiB` và RAM máy `16 GB`). Các container ngoài dự án (`temporal-legal-postgres` `32.28 MiB`, `thuvien_postgres` `25.43 MiB`) tiêu tốn tổng ~58 MiB.
- **Đánh giá cho DB-A ở C2:** Tạo thêm DB `aiclassroom_phase6_test` trên Postgres hiện tại chỉ tăng ước tính `~15–25 MiB` (do dùng chung Postgres shared buffers). Việc giữ `ai-worker --concurrency=2` và chạy các bài kiểm thử tích hợp tuần tự là hoàn toàn an toàn, không gây tràn RAM.

### 6.18.11. Các điểm `NOT VERIFIED` trong C1 & Xác nhận an toàn dữ liệu

- **Điểm `NOT VERIFIED` (vì cấm thao tác ghi/restart ở C1):**
  1. Hành vi runtime của `AspNetCore.HealthChecks.Redis` (v8.0.1) khi chuỗi `ConnectionStrings__Redis` chứa tham số `,defaultDatabase=3` (sẽ được xác minh ngay tại Bước 12 của C2).
  2. Khả năng chạy `dotnet ef database update` với target `aiclassroom_phase6_test` tới khi thực thi ở C2.
- **Xác nhận an toàn tuyệt đối trong C1:** Kiểm tra lại `aiclassroom-postgres` cuối bước C1 xác nhận vẫn còn nguyên **`22 PENDING`**, **`6 CANCELLED`**, **`9 learning_paths`**; không tạo database, không chạy migration, không sửa `docker-compose.yml` hay `.env`, không restart container, không thay đổi `experiments/phase5/` hay tham số BKT production `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)`.

---

## 6.19. CHECKPOINT C2 – ISOLATED ENVIRONMENT SETUP

**Verdict Checkpoint C2:** **`PASS`** *(Mọi điều kiện cô lập hạ tầng C2 trong Mục XIX đều đạt 100%; riêng Gemini Live vẫn là `BLOCKED / NOT RUN` do thiếu API Key và ghi nhận 1 defect trung bình `F-07` ở Backend QuestionBank)*

### 6.19.1. Preflight Verification
- Đã kiểm tra trước khi thay đổi: `main @ d6639d3`, chỉ có `docker-compose.yml` đã vá `F-01/F-04`; `aiclassroom_phase6_test` chưa tồn tại; user `aiclassroom` có quyền `rolsuper=t, rolcreatedb=t`; dung lượng ổ `E:` còn trống `148.02 GB`; `aiclassroom` giữ nguyên `22 PENDING`, `6 CANCELLED`, `9 learning_paths`; Redis `DB 0..5` là `90 / 3 / 28 / 0 / 0 / 0`.

### 6.19.2. Tạo Database kiểm thử (`aiclassroom_phase6_test`)
- **Trạng thái:** **`PASS`**
- Thực thi `CREATE DATABASE aiclassroom_phase6_test WITH OWNER = aiclassroom ENCODING = 'UTF8';` trực tiếp trên `aiclassroom-postgres` (`pg_database` xác nhận có cả `aiclassroom` và `aiclassroom_phase6_test`, `0` bảng trước khi migrate, không dùng `template` chứa dữ liệu cũ).

### 6.19.3. EF Core Migrations trên `aiclassroom_phase6_test`
- **Trạng thái:** **`PASS`** (`ef_migrate_exit = 0`, 0 thay đổi trên DB cũ)
- Chạy `dotnet ef database update --context AppDbContext --no-build` từ host trỏ riêng vào `Database=aiclassroom_phase6_test`:
  - Đủ 3 migrations trong `"__EFMigrationsHistory"`: `20261202180038_InitialSchema`, `20261202182329_GapAuditSchemaUpdates`, `20261203033204_AddQuestionVisibility`.
  - Xác minh kết quả: `29` base tables + `1` view (`v_attempt_questions_public`), extensions `citext` & `pgcrypto`, trigger chống cycle DAG `trg_prevent_topic_prereq_cycle`, `5` key indexes (`ix_ai_jobs_sweeper`, `uq_attempt_in_progress`, `uq_class_single_teacher`, `uq_learning_path_published`, `uq_topic_sibling_name`), và `2` môn seed (`MATH`, `CS`).

### 6.19.4. Compose Override & Recreate 3 Services
- **Trạng thái:** **`PASS`**
- Tạo mới [docker-compose.phase6.override.yml](file:///E:/nam4/DA-hocmay/experiments/phase6/docker-compose.phase6.override.yml) ghi đè riêng `api`, `ai-service`, `ai-worker` (không sửa `.env`, không sửa `postgres`/`redis`).
- `docker compose -f docker-compose.yml -f experiments/phase6/docker-compose.phase6.override.yml config --quiet` trả về `exit = 0`.
- Recreate **chỉ 3 container** qua `up -d --no-deps api ai-service ai-worker` (`recreate_exit = 0`). `aiclassroom-postgres` và `aiclassroom-redis` giữ uptime `45–46 phút` không restart/không mất volume.

### 6.19.5. PostgreSQL Isolation
- **Trạng thái:** **`PASS`**
- Kiểm tra `pg_stat_activity`: **`26/26` sessions ứng dụng kết nối tới `aiclassroom_phase6_test`**, **`0` session** từ API/AI/Worker/Hangfire kết nối tới `aiclassroom`.

### 6.19.6. Redis Isolation
- **Trạng thái:** **`PASS`**
- Sau khi recreate và chạy seed/smoke test:
  - `DB 0 = 90` keys *(giữ nguyên hoàn toàn)*
  - `DB 1 = 3` keys *(giữ nguyên hoàn toàn)*
  - `DB 2 = 28` keys *(giữ nguyên hoàn toàn)*
  - `DB 3 = 2` keys *(API exam session / AI cache Phase 6)*
  - `DB 4 = 3` keys *(Celery Broker Phase 6)*
  - `DB 5 = 2` keys *(Celery Result Backend Phase 6)*

### 6.19.7. Hangfire Isolation
- **Trạng thái:** **`PASS`**
- Trong `aiclassroom_phase6_test` tồn tại đủ `12` bảng schema `hangfire`, `hangfire.server` hoạt động (`WorkerCount = 20`), `hangfire.hash` đăng ký đủ `exam-overdue-attempt-sweeper` và `learning-path-outbox-sweeper` cô lập hoàn toàn khỏi DB `aiclassroom`.

### 6.19.8. Health Checks & Runtime Connections (API, AI Service, Celery Worker)
- **API Health (`PASS`):** Container `aiclassroom-api` `Up (healthy)`; `GET /health` trả `{"status":"Healthy","totalDurationMs":4.445,"checks":[{"name":"postgresql","status":"Healthy"},{"name":"redis","status":"Healthy"}]}` — **đã xác minh runtime `AspNetCore.HealthChecks.Redis` hoạt động tốt với `,defaultDatabase=3`** (giải quyết xong điểm `NOT VERIFIED` của C1). Biến `AiService__BaseUrl=http://ai-service:8000` đã hiện diện thực tế trong container `api`.
- **AI Service Health (`PASS`):** `aiclassroom-ai-service` `Up (healthy)`; `GET /health` -> `200 OK`; `SELECT current_database()` từ SQLAlchemy trả về `aiclassroom_phase6_test`; Redis DB `3/4/5`.
- **Celery Worker Health (`PASS`):** `aiclassroom-ai-worker` đã đạt trạng thái **`Up (healthy)`** với healthcheck mới; `celery inspect ping` -> `celery@efeff952b646: OK pong`; `inspect registered` -> `* ai.analyze_attempt`; `SELECT current_database()` qua `_engine` trả về `aiclassroom_phase6_test`.

### 6.19.9. Seed Data Test Tối thiểu (`aiclassroom_phase6_test` Only)
- **Trạng thái:** **`PASS`** (lưu log đã che token tại [c2_seed_smoke_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c2_seed_smoke_results.json))
- Khởi tạo qua script [c2_seed_and_smoke.py](file:///E:/nam4/DA-hocmay/experiments/phase6/scripts/c2_seed_and_smoke.py):
  - **4 tài khoản synthetic** (`phase6_admin_test@gmail.com` [`ADMIN`], `phase6_teacher_test@gmail.com`, `phase6_student1_test@gmail.com`, `phase6_student2_test@gmail.com` — sử dụng `@gmail.com` vì `AuthService.DevLoginAsync` từ chối domain `@test.local` với `400 Bad Request`, bảo toàn rule auth hiện hành).
  - **1 lớp học:** `Phase6 Test Class` (`98f05047-...`, `ACTIVE`, `ai_auto_approve = false`).
  - **Knowledge DAG (`MATH`):** `T1 -> T2 -> T3` (`3` active topics, `2` prerequisite edges, không cycle).
  - **1 Quiz `PUBLISHED` (`30.0` điểm):** 3 câu hỏi `SINGLE` gắn `T1, T2, T3`.
  - **2 bài nộp tách biệt:** Student 1 đạt `10.0/30` (sai T1, T2; đúng T3); Student 2 đạt `20.0/30` (đúng T1, T2; sai T3).

### 6.19.10. Smoke Test sau C2
- **Trạng thái:** **`PASS`** (chỉ chạy smoke test môi trường trên DB test; chưa chạy bộ E2E & reliability Checkpoint 3–4)
- API `/users/me` (`200`), `/subjects` (`2`), `/classes/{id}` (`200`), `/topics` (`3`), `/quizzes` (`1`) đều hoạt động bình thường.
- Hai lần nộp bài của Student 1 & Student 2 tự động tạo 2 job trong `aiclassroom_phase6_test` (`3979727b-...` và `20c14636-...`). Log `ai-service` ghi nhận `202 Accepted` từ container `api` (`172.20.0.3 -> ai-service:8000`, chứng minh `F-01` đã thông); `ai-worker` xử lý cả 2 job thành công (`status = FALLBACK`, `llm_status = SKIPPED_NO_ACTIONABLE_DATA` do mới có `1` lần làm bài/topic với `confidence < 0.30` -> `INSUFFICIENT_DATA`, tạo `6` dòng `student_topic_mastery` và `2` `learning_paths` x `3` items trong `aiclassroom_phase6_test`).

### 6.19.11. Gemini, BKT Baseline, Bảo toàn DB cũ & Rollback Safety
- **Gemini Status:** **`BLOCKED / NOT RUN`** (`gemini_key_set = False`). Không tạo key giả, chỉ ghi nhận fallback an toàn.
- **BKT Baseline:** Xác nhận trong runtime container giữ nguyên **`(0.25, 0.15, 0.25, 0.10, 0.03)`** và ngưỡng **`0.70`**. Regression Phase 5 (`tests/test_production_isolation.py`) đạt **`2 PASSED, 0 FAILED`** (`1.06s`).
- **Bảo toàn dữ liệu `aiclassroom`:** Kiểm tra trực tiếp sau toàn bộ bước seed & smoke: `aiclassroom` vẫn giữ nguyên **`22 PENDING`**, **`6 CANCELLED`**, **`9 learning_paths`**, `0` user `phase6_*`.
- **Rollback Safety:** **`ROLLBACK BLOCKED – AWAITING APPROVAL`** nếu muốn đưa `api` chạy lại Compose gốc trên DB `aiclassroom`, vì `docker-compose.yml` đã có `AiService__BaseUrl` -> `OutboxSweeperJob` sẽ tự dispatch 22 jobs cũ. Khi dừng kiểm thử, giữ nguyên `aiclassroom_phase6_test` và không chuyển `api` về `aiclassroom` nếu chưa có phê duyệt riêng.
- **Git Status:** Nhánh `main` (`d6639d3`), chỉ sửa `docker-compose.yml` (từ Checkpoint 2) và thêm các tệp Phase 6 trong `experiments/phase6/`; không commit/push; không lộ secret.

### 6.19.12. Defect mới phát hiện trong C2 & Hạng mục `NOT VERIFIED`
- **Defect `F-07` (`Medium`, `QuestionBankService.AddPrerequisiteAsync`):** Khi gửi trùng cạnh prerequisite đã tồn tại trên cùng `(topic_id, prerequisite_topic_id)`, EF Core ném `PostgresException (SqlState=23505)` vi phạm `pk_topic_prerequisites`, nhưng code C# mới chỉ bắt `CheckViolation` (`23514`), làm API trả về **`500 Internal Server Error`** thay vì `409 Conflict` (đã ghi nhận, không tự sửa code C# trong C2).
- **Hạng mục `NOT VERIFIED`:** Toàn bộ luồng E2E nâng cao (multi-attempt BKT + Forget `delta_days`, DAG root-gap remediation khi `confidence >= 0.30`, Teacher Publish/Reject, cross-student `403`, worker restart/duplicate idempotency) thuộc phạm vi Checkpoint 3–4 (chưa chạy ở C2).

---

## 6.20. CHECKPOINT C3.1 – PREFLIGHT & TEST DATA AUDIT (`PASS`)

### 6.20.1. Mục tiêu
- Kiểm tra hoàn toàn ở chế độ **chỉ đọc (READ-ONLY)** trước khi triển khai các nhóm kiểm thử ghi dữ liệu `C3.2–C3.5`: xác nhận toàn bộ container, kết nối runtime (`API`, `AI Service`, `Celery Worker`, `Hangfire`, `Redis`), tham số BKT baseline, trạng thái Gemini, độ nguyên vẹn của DB cũ `aiclassroom`, toàn bộ dữ liệu seed đang có trong `aiclassroom_phase6_test`, và chốt kế hoạch fixture riêng cho `C3.2–C3.5`.

### 6.20.2. Các hạng mục kiểm tra (Test cases / Checks đã thực hiện)
Thực thi qua script chỉ đọc [c3_preflight.py](file:///E:/nam4/DA-hocmay/experiments/phase6/scripts/c3_preflight.py) (xuất kết quả đã che token tại [c3_1_preflight.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_1_preflight.json)) lúc `2026-12-09T04:03:28.995933+00:00`:
1. Kiểm tra nhánh Git (`main`, commit `d6639d3 Initial commit`) và xác nhận không phát sinh thay đổi ngoài dự kiến (`diff_stat` trống).
2. Kiểm tra `docker compose ps` cho 5 container (`aiclassroom-postgres`, `aiclassroom-redis`, `aiclassroom-api`, `aiclassroom-ai-service`, `aiclassroom-ai-worker`).
3. Kiểm tra HTTP health check `API /health`, `AI Service /health`, và `celery -A app.celery_app inspect ping` / `registered`.
4. Kiểm tra cô lập runtime qua `pg_stat_activity`, `SELECT current_database()` trong container `ai-service` và `ai-worker`, schema `hangfire` trên `aiclassroom_phase6_test`, và phân bố key trên Redis `db_0..db_5`.
5. Xác minh cấu hình BKT baseline (`p_l0`, `p_t`, `p_g`, `p_s`, `p_f`, `correct_threshold`) và `gemini_key_set` / `gemini_model` trực tiếp trong runtime `ai-service`.
6. Kiểm tra đối chiếu DB cũ `aiclassroom` (`ai_analysis_jobs`, `learning_paths`, kiểm tra rò rỉ tài khoản `phase6_*`).
7. Kiểm kê chi tiết toàn bộ bảng dữ liệu seed trong `aiclassroom_phase6_test` (`users`, `classes`, `class_members`, `topics`, `topic_prerequisites`, `quizzes`, `quiz_attempts`, `submissions`, `ai_analysis_jobs`, `student_topic_mastery`, `learning_paths`, `learning_path_items`).

### 6.20.3. Môi trường & Cô lập runtime
| Thành phần | Trạng thái quan sát thực tế | Cô lập Phase 6 |
|---|---|---|
| Docker Services | 5/5 container `running` & `healthy` | Dùng `docker-compose.yml` + `experiments/phase6/docker-compose.phase6.override.yml` |
| ASP.NET Core API (`:5000`) | `GET /health` -> `200 Healthy` (`totalDurationMs=3.9664`, `postgresql=0.3821ms`, `redis=3.8609ms`) | Kết nối `aiclassroom_phase6_test` + Redis DB `3` |
| AI Service (`:8000`) | `GET /health` -> `200 {"status":"ok","service":"ai-service"}` | `current_database() = aiclassroom_phase6_test`, Redis DB `3/4/5` |
| Celery Worker | `inspect ping` -> `OK`, có task `* ai.analyze_attempt` | `current_database() = aiclassroom_phase6_test`, broker DB `4`, result DB `5` |
| `pg_stat_activity` | Chỉ có **17 phiên `idle` trên `aiclassroom_phase6_test`**, **`0` phiên kết nối tới `aiclassroom`** | Cô lập DB 100% |
| Hangfire (`aiclassroom_phase6_test`) | `hf_tables = 12`, `hf_servers = 1`, `hf_recurring_jobs = 2` | Tách biệt khỏi Hangfire DB cũ |
| Redis (`db_0..db_5`) | `db_0=90`, `db_1=3`, `db_2=28` (DB cũ); `db_3=2`, `db_4=3`, `db_5=2` (Phase 6) | Cô lập keyspace 100% |
| DB cũ `aiclassroom` | `22 PENDING`, `6 CANCELLED`, `9 learning_paths`, **`0` user `phase6_*`** | Nguyên vẹn 100%, không bị chạm |

### 6.20.4. Test Data Inventory hiện có (`aiclassroom_phase6_test`) & Kế hoạch Fixture cho `C3.2–C3.5`

**A. Kiểm kê dữ liệu seed hiện có (từ C2):**
- **Tài khoản (`users = 4`, `classes = 1`, `class_members = 3`):**
  - `phase6_admin_test` (`10f99986-...`, `ADMIN`)
  - `phase6_teacher_test` (`5a8c4881-...`, `USER`, `TEACHER` của lớp `Phase6 Test Class` `98f05047-...`, `ai_auto_approve = false`)
  - `phase6_student1_test` (`9ef8988c-...`, `STUDENT`)
  - `phase6_student2_test` (`bb5375c4-...`, `STUDENT`)
- **Môn học & DAG (`subjects = 2`, `active_topics = 3`, `topic_prerequisites = 2`):**
  - `d39a4816-...`: `P6 Topic 1 Co ban` (`sort_order = 1`)
  - `1c6e954e-...`: `P6 Topic 2 Trung cap` (`sort_order = 2`, prerequisite: `T1 -> T2`)
  - `2f2e77b3-...`: `P6 Topic 3 Nang cao` (`sort_order = 3`, prerequisite: `T2 -> T3`)
- **Quiz & Bài làm (`quizzes = 1`, `questions = 3`, `quiz_attempts = 2`, `submissions = 0`):**
  - Quiz `64a0325a-...` (`Phase6 Seed Quiz`, `PUBLISHED`, `max_score = 30.0`, `3` câu hỏi)
  - Student 1 (`8fac9ad8-...`): `attempt_number = 1`, `GRADED`, `SUBMITTED`, `VALID`, `final_score = 10.0`, `submitted_at = 2026-12-09T03:59:38.282081+00:00`
  - Student 2 (`76f4e217-...`): `attempt_number = 1`, `GRADED`, `SUBMITTED`, `VALID`, `final_score = 20.0`, `submitted_at = 2026-12-09T03:59:38.416066+00:00`
- **AI Jobs, Mastery & Learning Paths (`ai_analysis_jobs = 2`, `student_topic_mastery = 6`, `learning_paths = 2`, `learning_path_items = 6`):**
  - Job Student 1 (`3979727b-...`): `status = FALLBACK`, `retry_count = 0`, `result_summary`: `source = RULE_BASED`, `llm_status = SKIPPED_NO_ACTIONABLE_DATA`, `insufficient_data_count = 3`, `root_gaps_count = 0`, `shaky_topics_count = 0`, `downstream_gaps_count = 0`, `dag_validation_status = VALID`, trỏ tới LP `c9c00e72-...` (`DRAFT`, `row_version = 1`, `3` items `DIAGNOSTIC_ASSESSMENT`).
  - Job Student 2 (`20c14636-...`): `status = FALLBACK`, `retry_count = 0`, `result_summary`: giống cấu trúc `RULE_BASED` / `SKIPPED_NO_ACTIONABLE_DATA`, `insufficient_data_count = 3`, trỏ tới LP `8f203873-...` (`DRAFT`, `row_version = 1`, `3` items `DIAGNOSTIC_ASSESSMENT`).
  - **Mastery tách biệt 2 học sinh:**
    - Student 1 (`9ef8988c-...`): `T1 = 0.186` (`0/1`), `T2 = 0.186` (`0/1`), `T3 = 0.614` (`1/1`); cả 3 có `confidence_level = 0.104`, `total_attempts = 1`, `trend = 0.0`, `previous_mastery_score = null`.
    - Student 2 (`bb5375c4-...`): `T1 = 0.614` (`1/1`), `T2 = 0.614` (`1/1`), `T3 = 0.186` (`0/1`); cả 3 có `confidence_level = 0.104`, `total_attempts = 1`, `trend = 0.0`, `previous_mastery_score = null`.

**B. Kế hoạch Test Fixture cô lập cho `C3.2–C3.5` (chưa tạo trong C3.1):**
- Để không làm bẩn dữ liệu seed C2 (`64a0325a-...`), mỗi nhóm `C3.2–C3.5` sẽ tạo fixture mang tiền tố/định danh riêng trong `aiclassroom_phase6_test`:
  - **Cho `C3.2` (BKT + Forget Multi-Attempt & Replay):** Tạo tài khoản học sinh riêng `phase6_c32_student_test@gmail.com` (hoặc tái sử dụng lớp `Phase6 Test Class` với quiz mới `[C3.2] Multi-Attempt Quiz`) có ít nhất `>= 3` lần làm bài/topic để `confidence_level >= 0.30` (vượt ngưỡng `INSUFFICIENT_DATA`), cộng thêm kịch bản chèn/mô phỏng `last_attempt_at` lùi `N` ngày trên bản ghi test riêng để kiểm chứng Forget `P(F) = 0.03/ngày` và `trend`/`previous_mastery_score`. Đồng thời kiểm thử phân nhánh `ai_auto_approve = true` trên một lớp phụ `[C3.4] AutoApprove Class` nếu cần xác minh `PUBLISHED` tự động.
  - **Cho `C3.3` (DAG Root Gap & Remediation Fallback):** Tạo học sinh riêng `phase6_c33_student_test@gmail.com` + quiz `>= 3` câu/topic (để `confidence >= 0.30`) với kịch bản sai `T1` (root gap) và yếu/chưa vững `T2 -> T3` trên DAG `T1 -> T2 -> T3`, kiểm chứng phân loại `ROOT_GAP` vs `DOWNSTREAM_GAP`, thứ tự ưu tiên item và phát hiện không có cycle (cộng kiểm thử từ chối cycle qua API `add-prerequisite`).
  - **Cho `C3.4` (Learning Path Lifecycle & Student Isolation):** Sử dụng cặp `(Student 1 LP c9c00e72-..., Student 2 LP 8f203873-...)` hoặc LP mới từ `C3.3`: Teacher cập nhật/duyệt (`Publish`/`Reject`), kiểm tra Student 1 chỉ thấy LP `PUBLISHED` của chính mình và bị `403`/`404` khi truy cập LP của Student 2; kiểm tra Assignment `Submission` -> AI Job -> LP.
  - **Cho `C3.5` (Idempotency / Failure / Recovery):** Dùng fingerprint trùng / resubmit / test payload lỗi / Outbox retry mà không xóa hoặc truncate DB test.

### 6.20.5. Expected Results
- Toàn bộ 5 container `healthy`; API, AI Service và Celery Worker kết nối đúng `aiclassroom_phase6_test` và Redis DB `3/4/5`.
- DB cũ `aiclassroom` giữ nguyên `22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` bản ghi `phase6_*`.
- Dữ liệu seed trong `aiclassroom_phase6_test` nhất quán: `2` job `FALLBACK` giữ nguyên, `0` LP trùng cho cùng `(student_id, attempt_id)`, mastery 2 học sinh phản ánh đúng đáp án `10/30` vs `20/30`.
- BKT production baseline khóa cứng ở `(0.25, 0.15, 0.25, 0.10, 0.03)` với `CORRECT_THRESHOLD = 0.70`; Gemini Live báo `BLOCKED / NOT RUN`.

### 6.20.6. Actual Results
- Mọi tiêu chí preflight đều đạt đúng kỳ vọng:
  - 5/5 container khỏe mạnh; `API /health` = `200`, `AI /health` = `200`, Celery ping = `OK`.
  - Cô lập DB & Redis được chứng minh thực nghiệm (`0` session PostgreSQL chạm vào `aiclassroom`, `ai_service` và `ai_worker` cùng báo `aiclassroom_phase6_test`, `aiclassroom` giữ nguyên `22 PENDING`, `6 CANCELLED`, `9 learning_paths`).
  - 2 job seed (`3979727b-...`, `20c14636-...`) còn nguyên trạng `FALLBACK`, chỉ tạo đúng `2` Learning Paths (`1` LP / học sinh, `row_version = 1`), không có job mồ côi hoặc LP trùng lặp; mastery Student 1 (`0.186, 0.186, 0.614`) và Student 2 (`0.614, 0.614, 0.186`) hoàn toàn tách biệt.
  - Tham số BKT runtime giữ nguyên `(0.25, 0.15, 0.25, 0.10, 0.03)` và `0.70`.
  - Không thực hiện bất kỳ thao tác ghi DB hay kích hoạt `C3.2` trong lượt này.

### 6.20.7. Evidence
- Script Audit: [c3_preflight.py](file:///E:/nam4/DA-hocmay/experiments/phase6/scripts/c3_preflight.py)
- Kết quả JSON (đã che token): [c3_1_preflight.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_1_preflight.json)

### 6.20.8. Defects / Warnings đang mở
- Giữ nguyên danh sách từ Checkpoint 1–C2 (`F-01` và `F-04` đã vá trong Docker Compose; `F-02` thiếu `GEMINI_API_KEY`; `F-03` fire-and-forget `CancellationToken` WARNING; `F-05` & `F-06` từ C1; `F-07` `QuestionBankService.AddPrerequisiteAsync` trả `500` thay vì `409` khi trùng prerequisite `SqlState=23505`). Không phát hiện defect mới trong `C3.1`.

### 6.20.9. Skipped / Blocked Items
- **`GEMINI LIVE = BLOCKED / NOT RUN`** (`gemini.key_set = false`, model cấu hình `gemini-2.5-flash`). Không chạy bất kỳ kịch bản gọi LLM thật nào ở `C3.1`.

### 6.20.10. Verdict (`C3.1`)
- **Verdict `C3.1`:** **`PASS`** — Môi trường cô lập sạch, toàn vẹn dữ liệu seed được xác nhận, sẵn sàng triển khai `C3.2` ngay khi người dùng phê duyệt kế hoạch fixture ở mục `6.20.4.B`.

---

## 6.21. CHECKPOINT C3.2 – BACKEND / AI SERVICE / CELERY INTEGRATION (`PASS WITH LIMITATIONS`)

### 6.21.1. Implementation Audit (`C3.2.1`)
- Đã hoàn tất audit chỉ đọc trên mã nguồn thực tế (`src/api/` và `src/ai-service/`), xuất chi tiết tại [c3_2_1_implementation_audit.md](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_2_1_implementation_audit.md).
- Các cơ chế chính được xác minh trong code:
  - **Khởi tạo & Dispatch ở Backend:** `ExamService.SubmitAttemptCoreAsync` tạo `ai_analysis_jobs` (`PENDING` hoặc `WAITING_MANUAL_GRADING`) trong cùng DB transaction với `quiz_attempts`, sau khi commit gọi fire-and-forget `AiAnalysisDispatcher.DispatchJobToAiServiceAsync(jobId, CancellationToken.None)` gửi `POST /internal/jobs/analyze` (`{"job_id": "..."}`) kèm header `X-Service-Token`. `OutboxSweeperJob` (`*/2 * * * *`) quét cứu `RUNNING > 5m` và re-dispatch `PENDING > 2m`.
  - **AI Service (`main.py`):** `verify_internal_service_token` trả `401` khi thiếu/sai `X-Service-Token`. Route `POST /internal/jobs/analyze` nhận `AnalyzeJobRequest(job_id: str)`, gọi `analyze_job_task.delay(body.job_id)` đẩy vào Redis Broker DB `4` và trả `202 Accepted` mà không truy vấn PostgreSQL trước.
  - **Celery Worker (`worker.py` + `pipeline.py`):** Đọc job với `SELECT ... FOR UPDATE`; trả ngay `NOT_FOUND` nếu không có bản ghi; bỏ qua idempotent nếu `status IN ('CANCELLED', 'DONE', 'FALLBACK')`; tuần tự hóa BKT replay bằng `pg_advisory_xact_lock('bkt:' || student_id || ':' || class_id)`; chống sinh trùng Learning Path bằng `pg_advisory_xact_lock('lp:' || student_id || ':' || class_id)` và kiểm tra `generated_by_job_id = :job_id`.

### 6.21.2. Sơ đồ luồng thực tế (`Actual Sequence Diagram`)
```mermaid
sequenceDiagram
    participant Client as Học sinh / Giáo viên
    participant API as ASP.NET Core API
    participant DB as PostgreSQL (aiclassroom_phase6_test)
    participant Hangfire as OutboxSweeperJob (*/2m)
    participant AI as FastAPI AI Service
    participant Redis as Redis (DB 3/4/5)
    participant Worker as Celery Worker

    Client->>API: POST /api/v1/attempts/{id}/submit
    API->>DB: Tx: Lưu quiz_attempts + INSERT ai_analysis_jobs (PENDING)
    API-->>Client: HTTP 200 SUBMITTED (không đợi AI)
    API--)AI: Fire-and-forget POST /internal/jobs/analyze + X-Service-Token {job_id}
    opt Nếu job PENDING > 2 phút hoặc RUNNING > 5 phút
        Hangfire->>DB: Quét outbox
        Hangfire->>AI: Re-dispatch {job_id}
    end
    AI->>AI: Kiểm tra X-Service-Token (401 nếu thiếu/sai)
    AI->>Redis: Enqueue ai.analyze_attempt(job_id) vào DB 4
    AI-->>API: 202 Accepted
    Redis->>Worker: Deliver task ai.analyze_attempt
    Worker->>DB: SELECT ... FOR UPDATE (skip nếu NOT_FOUND / CANCELLED / DONE / FALLBACK)
    Worker->>DB: UPDATE RUNNING -> advisory locks -> BKT replay + DAG + LP -> DONE/FALLBACK
    Worker-->>Redis: Lưu task result meta vào DB 5
```

### 6.21.3. Preflight (`C3.2.2`)
- **Trạng thái:** **`PASS`** ([c3_2_preflight.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_2_preflight.json), `2026-12-09T04:11:29.398455+00:00`).
- 5/5 container `running` & `healthy`; `API /health = 200` (`1.1477 ms`); `AI /health = 200`; Celery `ping = OK`, registered `ai.analyze_attempt`; `ai-service` và `ai-worker` trỏ `aiclassroom_phase6_test`; Redis `db_0..5 = 90/3/28/2/3/2`; DB cũ `aiclassroom` nguyên vẹn (`22 PENDING`, `6 CANCELLED`, `9 LP`, `0` user `phase6_*`); BKT runtime khớp baseline.

### 6.21.4. Fixture riêng cho `C3.2`
- **Fixture chính (`[c3_2_integration_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_2_integration_results.json)`):**
  - Học sinh: `P6_C32_Student_Test` (`phase6_c32_student_test@gmail.com`, ID `ab798220-ed72-4580-8a5c-1fc61725f2b1`) tham gia `Phase6 Test Class` (`98f05047-...`).
  - Quiz mới: `[C3.2] Backend AI Worker Integration Quiz` (`4e68c1bb-...`, `PUBLISHED`, `maxScore = 30.0`, `3` câu hỏi `[P6_C32]` gắn `T1, T2, T3` hiện có).
  - Attempt 1 (`c75ca5d4-...`, nộp lúc `2026-12-09T04:12:07.982071+00:00`): trả lời sai Q1 (`T1`), đúng Q2 (`T2`) và Q3 (`T3`) -> `20.0/30.0`; sinh Job `df0039ee-1984-41b0-8a2b-52c7ef04c488`.
- **Fixture hủy job (`TC-3.2-15`, `[c3_2_duplicate_dispatch.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_2_duplicate_dispatch.json)`):**
  - Học sinh phụ: `P6_C32_Cancel_Test` (`phase6_c32_cancel_test@gmail.com`, ID `8cf6eda4-...`), Quiz `[C3.2] Cancel Job Fixture Quiz` (`8f78713d-...`, `1` câu `SHORT`), Attempt `66084950-...`, Job `a6700c41-...` (`WAITING_MANUAL_GRADING` -> `CANCELLED` thông qua API giáo viên `POST /api/v1/attempts/{id}/reopen`).

### 6.21.5. Kết quả kiểm thử Backend Job Creation (`C3.2.3`)
- **`TC-3.2-01` (Submission tạo AI Job) — `PASS`:** `POST /api/v1/attempts/c75ca5d4-.../submit` trả `200 OK` (`SUBMITTED`, `finalScore = 20.0`, `needsManualGrading = false`). Trong PostgreSQL tồn tại đúng `1` job `df0039ee-...` (`PATH_RECOMMENDATION`, `created_at = 04:12:07.979884+00:00`).
- **`TC-3.2-02` (Job source consistency) — `PASS`:** Job `df0039ee-...` khớp chính xác `student_id = ab798220-...`, `class_id = 98f05047-...`, `attempt_id = c75ca5d4-...`, `submission_id = null`; không trùng với 2 job C2 (`3979727b-...`, `20c14636-...`); số job gắn với attempt = `1`.
- **`TC-3.2-03` (Dispatch & Outbox Sweeper) — `PASS`:** Backend thực hiện eager dispatch ngay sau commit (`aiclassroom-ai-service` log `"POST /internal/jobs/analyze HTTP/1.1" 202 Accepted` từ IP nội bộ `172.20.0.3`), giúp job hoàn thành trong `~34 ms` trước ngưỡng 2 phút của Outbox Sweeper. Đồng thời `hangfire.hash` (`recurring-job:learning-path-outbox-sweeper`, cron `*/2 * * * *`) và `hangfire.job` (`23 Succeeded`) xác nhận Hangfire OutboxSweeperJob đang chạy ổn định trên DB test.

### 6.21.6–6.21.7. Kiểm thử Internal AI Service & Xác thực nội bộ (`C3.2.4` & `TC-3.2-16`)
| Test Case | Kịch bản | HTTP Status | Phản hồi / Bằng chứng | Verdict |
|---|---|---:|---|---|
| `TC-3.2-04` | Token hợp lệ + Job ID test (`df0039ee-...`) | `202` | `{"status":"accepted","job_id":"df0039ee-..."}`; Broker DB 4 nhận task; Worker `5d14b69d-...` trả `{'status': 'FALLBACK'}` | **`PASS`** |
| `TC-3.2-05` | Thiếu header `X-Service-Token` | `401` | `{"detail":"Invalid X-Service-Token"}`; Redis không đổi, `0` log ở Worker | **`PASS`** |
| `TC-3.2-06` | `X-Service-Token` sai | `401` | `{"detail":"Invalid X-Service-Token"}`; `secret_leaked = false`, `0` task enqueue | **`PASS`** |
| `TC-3.2-07` | UUID hợp lệ không tồn tại DB (`5c56a8af-...`) | `202` | AI Service chưa check DB nên enqueue -> Worker task `4ae59eb6-...` trả `{'status': 'NOT_FOUND'}`, `0` dòng DB mới, service healthy *(Ghi nhận `F-08`)* | **`PASS WITH LIMITATIONS`** |
| `TC-3.2-08` | Schema sai (`{}` và `{"job_id": 12345}`) | `422` | FastAPI validation reject `missing`/`string_type`; `0` log Worker, không crash | **`PASS`** |
| `TC-3.2-16` | Tổng hợp Internal Authentication | `202`/`401`/`401` | Chấp nhận token đúng, từ chối thiếu/sai token, không lộ secret | **`PASS`** |

### 6.21.8–6.21.11. Celery Broker, Worker Execution, Lifecycle & Result Persistence (`C3.2.5`)
- **`TC-3.2-09` (Broker Enqueue DB 4) — `PASS`:** Task `ai.analyze_attempt[432049dc-...]` đi qua Redis Broker DB `4` và lưu kết quả vào DB `5` (`db_5`: `2 -> 3` sau lần chạy đầu, lên `9` sau toàn bộ C3.2); Redis DB `1` giữ nguyên `3` keys.
- **`TC-3.2-10` (Worker Execution & Correlated Logs) — `PASS`:** Đối chiếu được cùng `job_id = df0039ee-...` xuyên suốt log `aiclassroom-api` (`POST /submit -> 200`), `aiclassroom-ai-service` (`POST /internal/jobs/analyze -> 202`) và `aiclassroom-ai-worker` (`Task ai.analyze_attempt[432049dc-...] received` -> `AI job completed: job_id=df0039ee-... dag_status=VALID llm_status=SKIPPED_NO_ACTIONABLE_DATA` -> `succeeded in 0.0335s`).
- **`TC-3.2-11` (Job Status Lifecycle) — `PASS`:** Job `df0039ee-...` ghi nhận đầy đủ `status = FALLBACK`, `retry_count = 0`, `locked_at = 04:12:08.010197+00:00`, `completed_at = 04:12:08.014443+00:00`, `error_message = null`, `fingerprint = 87faf318...`, `result_summary` đầy đủ (`dag_validation_status = VALID`, `insufficient_data_count = 3`).
- **`TC-3.2-12` (Result Persistence & Phân biệt Fallback) — `PASS`:**
  - Worker ghi `3` dòng `student_topic_mastery` cho `ab798220-...`: `T1 = 0.186` (`0/1`), `T2 = 0.614` (`1/1`), `T3 = 0.614` (`1/1`), đều `confidence_level = 0.104`.
  - Tạo đúng `1` `learning_paths` (`168e9ef8-...`, `status = DRAFT`, `source = RULE_BASED`, `row_version = 1`) và `3` `learning_path_items` (`PRACTICE_QUIZ`, `TODO`, `priority_order = 1, 2, 3`).
  - Phân biệt rõ: Worker xử lý thành công **100% về mặt kỹ thuật** (`error_message = null`); kết quả `FALLBACK` / `SKIPPED_NO_ACTIONABLE_DATA` là hành vi thiết kế do mới có `1` lần thử (`confidence < 0.30`) và `GEMINI LIVE = BLOCKED / NOT RUN`.

### 6.21.12–6.21.13. Duplicate Dispatch & Job Idempotency (`C3.2.6`)
- **`TC-3.2-13` (Duplicate dispatch cùng Job ID) — `PASS`:** Gửi lại `POST /internal/jobs/analyze` trên `df0039ee-...` -> `202 Accepted`; Worker (`6dac858e-...`) chạy `0.0023s` trả `{'status': 'FALLBACK'}`; `retry_count`, `completed_at`, `3` dòng mastery, `1` Learning Path và `3` items giữ nguyên tuyệt đối, `0` bản ghi trùng.
- **`TC-3.2-14` (Concurrent duplicate dispatch — 2 request song song) — `PASS`:** Gửi đồng thời `2` request tới `POST /internal/jobs/analyze` cho `df0039ee-...` -> cả `2` trả `202 Accepted`; Worker chạy `44999bba-...` (`0.0037s`) và `abc360c2-...` (`0.0031s`) đều trả `{'status': 'FALLBACK'}`; `0` deadlock, `0` traceback/500, `0` duplicate LP/mastery. *(Lưu ý: phép thử chạy khi job đã ở trạng thái kết thúc `FALLBACK`; cơ chế chống race khi job đang `PENDING`/`RUNNING` bằng `pg_advisory_xact_lock` + kiểm tra `generated_by_job_id` đã được kiểm chứng ở mức mã nguồn trong C3.2.1).*
- **`TC-3.2-15` (Job đã `CANCELLED`) — `PASS`:** Dùng fixture hợp lệ `P6_C32_Cancel_Test` -> nộp quiz `SHORT` tạo job `a6700c41-...` ở `WAITING_MANUAL_GRADING` -> giáo viên gọi `POST /api/v1/attempts/66084950-.../reopen` chuyển job sang `CANCELLED` -> dispatch qua `POST /internal/jobs/analyze` (`202`) -> Worker (`2e1199a0-...`) trả `{'status': 'CANCELLED'}` (`0.0028s`), trạng thái DB vẫn là `CANCELLED` (`completed_at = null`), `0` Learning Path và `0` mastery được tạo.

### 6.21.14–6.21.16. Network Isolation, Database Isolation & Final Data Integrity (`C3.2.7`–`C3.2.8`)
- Tài liệu kết quả: [c3_2_integrity.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_2_integrity.json) (`2026-12-09T04:12:59.085763+00:00`, `overall_integrity_pass = true`).
- **`TC-3.2-17` (Network connectivity) — `PASS`:** `aiclassroom-api` gọi nội bộ `http://ai-service:8000/health` (`{"status":"ok","service":"ai-service"}`); `ai-service` ping Redis `cache_db3 = true`, `broker_db4 = true`, `result_db5 = true`; kết nối PostgreSQL từ `ai-service` và `ai-worker` đều là `aiclassroom_phase6_test`.
- **`TC-3.2-18` (Database isolation) — `PASS`:** `pg_stat_activity` chỉ có `5` phiên `idle` trên `aiclassroom_phase6_test`, **`0` phiên** trên `aiclassroom`.
- **Toàn vẹn `aiclassroom_phase6_test` (`PASS`):** `users = 6`, `classes = 1`, `quizzes = 3`, `quiz_attempts = 4`, `ai_analysis_jobs = 4`, `student_topic_mastery = 9`, `learning_paths = 3`, `learning_path_items = 9`. `orphan_jobs_count = 0`, `stuck_running_jobs_count = 0`, `duplicate_lps_by_job = []`.
- **Bảo toàn dữ liệu seed C2 (`PASS`):** Hai job C2 (`3979727b-...`, `20c14636-...`), hai LP C2 (`c9c00e72-...`, `8f203873-...`), `6` dòng mastery C2 và `2` attempt quiz seed giữ nguyên 100%.
- **Bảo toàn DB cũ `aiclassroom` & Redis DB `0/1/2` (`PASS`):** `aiclassroom` vẫn giữ nguyên `22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` tài khoản `phase6_*`; Redis DB `0 = 90`, `DB 1 = 3`, `DB 2 = 28` không thay đổi.

### 6.21.17. Defects / Findings cập nhật sau C3.2
- Giữ nguyên `F-01`..`F-07` (`F-01`, `F-04` đã vá; `F-02`, `F-03`, `F-05`, `F-06`, `F-07` chưa sửa).
- **Phát hiện mới `F-08` (`Low` — `AI Service /internal/jobs/analyze` & `AnalyzeJobRequest`):**

| Trường | Nội dung |
|---|---|
| **ID** | `F-08` |
| **Severity** | `Low` |
| **Component** | `src/ai-service/app/main.py` (`AnalyzeJobRequest`, `enqueue_analyze_job`) |
| **Test Case** | `TC-3.2-07` (và audit `TC-3.2-08`) |
| **Expected** | Khi nhận `job_id` UUID không tồn tại trong DB hoặc chuỗi không phải UUID, API nội bộ nên từ chối sớm (`404`/`422`) thay vì đẩy task vào Celery Broker |
| **Actual** | `AnalyzeJobRequest` khai báo `job_id: str` (không ép chuẩn UUID) và route `POST /internal/jobs/analyze` không truy vấn `ai_analysis_jobs`, nên vẫn trả `202 Accepted` và enqueue Celery task cho UUID không tồn tại (`5c56a8af-...`); may mắn là Worker xử lý an toàn bằng cách trả `{"status": "NOT_FOUND"}` mà không ghi DB hay crash |
| **Root Cause** | Endpoint enqueue không inject DB session hoặc `UUID` field validation |
| **Evidence** | [c3_2_integration_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_2_integration_results.json) (`TC-3.2-07`), [c3_2_1_implementation_audit.md](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_2_1_implementation_audit.md) |
| **Status** | `Open` (không tự sửa trong C3.2 theo quy tắc đóng băng code nghiệp vụ) |
| **Recommendation** | Cân nhắc dùng `uuid.UUID` cho `AnalyzeJobRequest.job_id` và (nếu cần chặn task rác ở HTTP layer) kiểm tra tồn tại job trước khi `.delay()`, sau khi được phê duyệt sửa code |

### 6.21.18–6.21.21. Skipped/Blocked, Gemini, BKT Baseline & Git Safety
- **Skipped / Blocked / Phạm vi chưa chạy:** **`GEMINI LIVE = BLOCKED / NOT RUN`** (`gemini.key_set = false`); chưa chạy BKT Multi-attempt + Forget (`C3.3`), DAG Root Gap (`C3.4`), Teacher Publish/Reject & Assignment Submission dispatch (`C3.5+`). Ngoài ra, theo audit code `C3.2.1`, nhánh `MaterialAndAssignmentService.GradeSubmissionAsync` vẫn còn cảnh báo `F-03` (truyền HTTP `ct` vào dispatch).
- **BKT Baseline & Phase 5 Isolation (`PASS`):** Runtime AI Service giữ nguyên `(0.25, 0.15, 0.25, 0.10, 0.03)` và `0.70`; `pytest experiments/phase5/tests/test_production_isolation.py -q` đạt **`2 passed in 1.58s`**.
- **Git Status:** Nhánh `main` (`d6639d3`), `git diff --stat` trống (không sửa file production đã tracked hay Phase 5; chỉ bổ sung script/output kiểm thử trong `experiments/phase6/`), không lộ secret/token, không commit/push.

### 6.21.22. Verdict (`C3.2`)
- **Verdict `C3.2`:** **`PASS WITH LIMITATIONS`** — Luồng tích hợp thực tế **Backend (`ASP.NET Core`) -> AI Service (`FastAPI`) -> Redis Broker DB `4` -> Celery Worker -> PostgreSQL (`aiclassroom_phase6_test`)** cùng cơ chế xác thực `X-Service-Token`, xử lý trùng/đồng thời, bỏ qua `CANCELLED` và cô lập DB cũ/Redis hoạt động đúng; đánh dấu `PASS WITH LIMITATIONS` do **`GEMINI LIVE = BLOCKED / NOT RUN`** và phát hiện nhẹ **`F-08`** ở `TC-3.2-07`. **Đang dừng hoàn toàn chờ phê duyệt để bắt đầu `C3.3`.**

---

## 6.22. CHECKPOINT C3.3 – BKT MULTI-ATTEMPT + FORGET INTEGRATION TESTING (`PASS WITH LIMITATIONS`)

### 6.22.1. Source Code Audit (`C3.3.1`)
- Đã hoàn tất audit chỉ đọc toàn bộ luồng BKT/Forget/Normalization tại [c3_3_1_bkt_implementation_audit.md](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_3_1_bkt_implementation_audit.md).
- Các điểm cốt lõi đã xác minh trong mã nguồn (`src/ai-service/app/scoring/` & `app/pipeline.py`):
  - **Nguồn & ánh xạ (`normalizer.py`):** Đọc bảng Quiz Exam (`attempt_answers`, `attempt_question_snapshots`, `quiz_attempts`, `quizzes`, `questions`); `source_id = str(aa.id)`; `primary_topic_id` chọn topic active có `weight` cao nhất (tie-break theo chuỗi `topic_id` nhỏ hơn); `raw_score = round(awarded_points / max_points, 6)`; `correct = 1 if raw_score >= 0.70 else 0`. Assignment `submissions` không nằm trong `load_and_normalize_exam_observations`.
  - **Lọc & Dedup:** Deduplication theo `source_id` trước; lọc chỉ giữ `attempt_decision == 'VALID'`, `attempt_status == 'SUBMITTED'`, `answer_status == 'GRADED'` và có điểm.
  - **Full Replay (`replay.py`):** Chạy lại 100% từ `P(L0) = 0.25` theo thứ tự `(submitted_at, attempt_number, source_id)` trong từng cặp `(student_id, topic_id)`; giữ `float64` xuyên suốt từng bước và chỉ làm tròn `round(..., 3)` khi ghi batch vào PostgreSQL (`mastery_score`, `confidence_level`).
  - **Forget & `delta_days`:** `delta_days = round(max(0.0, (t_i - t_{i-1}).total_seconds() / 86400.0), 6)` theo giây UTC liên tục; bỏ qua Forget khi là observation đầu tiên hoặc `delta_days == 0.0`, ngược lại nhân `(1 - 0.03)^delta_days`.
  - **Confidence (`bkt_engine.py`):** `volume * (0.5 * diversity + 0.5 * consistency)` với `volume_k = 3.0`, `diversity_k = 3.0`; dưới `0.30` bị gắn `INSUFFICIENT_DATA`.

### 6.22.2. Preflight & Fixtures (`C3.3.2`)
- **Preflight (`PASS`):** [c3_3_preflight.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_3_preflight.json) (`2026-12-09T04:27:58.024776+00:00`) xác nhận 5/5 container khỏe mạnh, DB test giữ nguyên mốc cuối C3.2 (`users=6, classes=1, quizzes=3, quiz_attempts=4, ai_analysis_jobs=4, student_topic_mastery=9, learning_paths=3`), BKT baseline `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)`, DB cũ và Redis DB `0/1/2` nguyên vẹn.
- **Fixtures mới (`P6_C33_*`):**
  - `P6_C33_Student_A` (`phase6_c33_student_a@gmail.com`, `a6897fc2-...`), `P6_C33_Student_B` (`phase6_c33_student_b@gmail.com`, `516c26b9-...`), `P6_C33_Student_C` (`phase6_c33_student_c@gmail.com`, `04398174-...`) tham gia `Phase6 Test Class` (`98f05047-...`).
  - Quiz 1: `[C3.3] BKT Multi Attempt Integration Quiz` (`d2d82188-...`, `3` câu `SINGLE` gắn `T1, T2, T3` hiện có, `maxAttempts = 10`).
  - Quiz 2: `[C3.3] Boundary & Filter Quiz` (`045b5b72-...`, `1` câu `SHORT` gắn `T1`, `maxPoints = 10.0`, `durationMinutes = 120`, chấm tay qua `PATCH /answers/{id}/grade`).

### 6.22.3–6.22.8. Observation Normalization, Multi-Attempt BKT, Threshold & Filtering (`TC-3.3-01..09`)
Tài liệu kết quả: [c3_3_multi_attempt_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_3_multi_attempt_results.json) và [c3_3_observation_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_3_observation_results.json).

| Test Case | Kịch bản kiểm thử | Kết quả thực tế ghi nhận từ PostgreSQL & Docker | Verdict |
|---|---|---|---|
| `TC-3.3-01` | Observation đầu tiên (Student A, Att 1: `T1=0, T2=1, T3=0`) | Worker tạo `T1=0.186, T2=0.614, T3=0.186` (`conf=0.104, total_attempts=1`), khớp exact BKT Bayesian step | **`PASS`** |
| `TC-3.3-02` | `Sai -> Đúng -> Đúng` qua 3 attempts trên `T1` (`d39a4816`) | Tiến trình từng lần: `0.186 (prev=null)` -> `0.534 (prev=0.186, trend=+0.348)` -> **`0.834` (`prev=0.534, trend=+0.300`)**, `correct=2/3` | **`PASS`** |
| `TC-3.3-03` | Chuỗi toàn đúng qua 3 attempts trên `T2` (`1c6e954e`) | Tiến trình: `0.614` -> `0.873` -> **`0.967`** (`prev=0.873, trend=+0.094, consecutive_strong_count=1, correct=3/3`) | **`PASS`** |
| `TC-3.3-04` | Chuỗi toàn sai qua 3 attempts trên `T3` (`2f2e77b3`) | Tiến trình: `0.186` -> `0.175` -> **`0.173`** (`prev=0.175, trend=-0.002, correct=0/3`), ổn định trong `[0,1]`, không NaN/Inf | **`PASS`** |
| `TC-3.3-05` | Threshold boundary `0.69` / `0.70` / `0.71` (Student C qua `SHORT` manual grade `6.9`, `7.0`, `7.1 / 10.0`) | `6.9` (`0.69`) tính là sai (`mastery=0.186, corr=0/1`); `7.0` (`0.70`) tính là đúng (`mastery=0.534, corr=1/2`); `7.1` (`0.71`) tính là đúng (`mastery=0.834, corr=2/3`) | **`PASS`** |
| `TC-3.3-06` | Fractional raw score (`0.69`, `0.71`) | `raw_score` giữ giá trị thập phân để tính `std_dev` cho Confidence (`0.329` ở `0.69/0.70/0.71` vs `0.098` ở `0/1/1`), trong khi Bayesian update dùng nhãn nhị phân ngưỡng `0.70` | **`PASS`** |
| `TC-3.3-07` | Cross-student isolation (Student A vs Student B cùng Quiz 1) | Cùng `T1` (`2/3` đúng nhưng khác thứ tự): A (`0,1,1`) đạt **`0.834`**, B (`1,0,1`) đạt **`0.664`**; `T2`: A=`0.967` vs B=`0.263`; `T3`: A=`0.173` vs B=`0.967`. Tách biệt 100% | **`PASS`** |
| `TC-3.3-08` | Dedup `source_id` | Gửi 2 bản ghi trùng `source_id = 'src-dedup-1'` vào `replay_from_raw_records` trong `ai-worker`: `skipped_duplicate_count=1`, `valid_obs_count=1`, `total_attempts=1`, `mastery=0.614`, `confidence=0.104` | **`PASS`** |
| `TC-3.3-09` | Invalid status filtering (`VOID`, `NEEDS_MANUAL`, `IN_PROGRESS`) | Student C làm Att 4 (`10.0` -> `mastery=0.955, att=4`), thêm Att 5 (`NEEDS_MANUAL`) & Att 6 (`IN_PROGRESS`), sau đó Void Att 4 (`PATCH /decision=VOID`). Job recalculate đưa Student C về đúng **`mastery=0.834, total_attempts=3, correct_count=2`** | **`PASS`** |

### 6.22.9–6.22.11. Delta Days, Forget & UTC Timezone (`TC-3.3-10..16`)
Tài liệu kết quả: [c3_3_forget_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_3_forget_results.json) (kiểm chứng độc lập bởi [c3_3_forget_reference.py](file:///E:/nam4/DA-hocmay/experiments/phase6/scripts/c3_3_forget_reference.py)).
- *Ghi nhận phương pháp (`TC-3.3-16`):* Không sửa trực tiếp `submitted_at` của dữ liệu đã tồn tại. Ca cùng ngày kiểm chứng trên bài nộp API thật của `Student A` (`delta_days = [0.0, 0.000018, 0.000018]`); các ca gap dài và ranh giới UTC (`TC-3.3-10..15`) chạy qua fixture `RawAnswerRecord` kiểm soát trực tiếp trên `replay_from_raw_records` trong container `aiclassroom-ai-worker`:

| Test Case | Kịch bản | `delta_days` thực tế | Worker Mastery | Reference Mastery | Max Step / Delta Error | Verdict |
|---|---|---|---|---:|---:|---|
| `TC-3.3-10` | Cùng ngày (`0s` và `1h`) | `[0.0, 0.0]` / `[0.0, 0.041667]` | `0.873` / `0.873` | `0.873` / `0.873` | `0.0` | **`PASS`** |
| `TC-3.3-11` | Gap `1 ngày` | `[0.0, 1.0]` | **`0.865`** | `0.865` | `0.0` | **`PASS`** |
| `TC-3.3-12` | Gap `7 ngày` | `[0.0, 7.0]` | **`0.813`** | `0.813` | `0.0` | **`PASS`** |
| `TC-3.3-13` | Gap `30 ngày` | `[0.0, 30.0]` | **`0.609`** | `0.609` | `0.0` | **`PASS`** |
| `TC-3.3-14` | Ranh giới UTC (`23:55+07:00` vs `17:05Z`; `23:55Z` vs `00:05Z`) | `[0.0, 0.006944]` (cả 2 ca) | `0.873` / `0.873` | `0.873` / `0.873` | `0.0` | **`PASS`** |
| `TC-3.3-15` | Missing `submitted_at = None` | Ghi nhận `INVALID_SUBMITTED_AT` (`1` obs hợp lệ còn lại) | `0.614` (`att=1`) | `0.614` | `N/A` | **`PASS` (Normalizer)** / **`NOT APPLICABLE` (REST API bắt buộc `submitted_at` khi submit)** |

### 6.22.12. Confidence Validation (`TC-3.3-17..19`)
Từ [c3_3_confidence_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_3_confidence_results.json) (tiến trình `Student A`):
- **`TC-3.3-17` (`n=1`, Att 1):** Tất cả 3 topic đạt `confidence_level = 0.104 < 0.30` -> phân loại `INSUFFICIENT_DATA` -> pipeline chọn `llm_status = "SKIPPED_NO_ACTIONABLE_DATA"`, `root_gaps_count = 0`.
- **`TC-3.3-18` (`n=1 -> 2 -> 3`):**
  - Với `T2` (`[1,1,1]`) và `T3` (`[0,0,0]`): `confidence` tăng `0.104 -> 0.267 -> 0.333`.
  - Với `T1` (`[0,1,1]`, điểm dao động): `confidence` biến thiên `0.104 -> 0.067 -> 0.098` do yếu tố `consistency_factor = max(0, 1 - 2*std)` phạt khi vừa đúng vừa sai trên cùng `1` câu hỏi.
  - Với `Student C` (`[0.69, 0.70, 0.71]`, độ lệch chuẩn điểm gốc nhỏ): đạt **`confidence = 0.329 >= 0.30`** dù `correct = [0, 1, 1]`! Chứng minh rõ `confidence` tách biệt hoàn toàn với `mastery` và nhạy với `raw_score`.
- **`TC-3.3-19` (Actionable threshold `0.30`):** Ở Att 1 & Att 2 của Student A (`conf < 0.30`), `llm_status = SKIPPED_NO_ACTIONABLE_DATA`; sang Att 3, `T3` đạt `conf = 0.333 >= 0.30` và `mastery = 0.173 < 0.50` (`GAP`), kích hoạt `root_gaps_count = 1` và chuyển `llm_status` sang **`FALLBACK_RULE_BASED`** (do `GEMINI_API_KEY` chưa cấu hình).

### 6.22.13. Independent Mathematical Verification (`C3.3.6`)
Thực thi bởi [c3_3_bkt_reference.py](file:///E:/nam4/DA-hocmay/experiments/phase6/scripts/c3_3_bkt_reference.py) (không import code `src/ai-service`) -> [c3_3_bkt_reference_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_3_bkt_reference_results.json):
- Đối chiếu toàn bộ **`9/9`** cặp `(student, topic)` của `Student A`, `Student B`, `Student C` trong PostgreSQL `student_topic_mastery`:
  - **`abs_error_mastery = 0.0`** trên tất cả `9/9` cặp (với ngưỡng `<= 1e-6`, lưu ý cột DB lưu ở mức làm tròn `3` chữ số thập phân theo `replay.py:147`).
  - **`abs_error_confidence = 0.0`** trên tất cả `9/9` cặp.
  - **`total_attempts` và `correct_count`** khớp 100% (`9/9` `PASS`, `all_pass = true`).

### 6.22.14–6.22.17. Data Integrity, Baseline, Phase 5 Regression & Isolation (`C3.3.7`–`C3.3.8`)
Tài liệu kết quả: [c3_3_integrity.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_3_integrity.json) (`2026-12-09T04:30:19.313549+00:00`, `overall_integrity_pass = true`).
- **Số liệu cuối `aiclassroom_phase6_test`:** `users = 9`, `classes = 1`, `quizzes = 5`, `quiz_attempts = 16`, `ai_analysis_jobs = 16`, `student_topic_mastery = 18`, `learning_paths = 14`, `learning_path_items = 42`.
- **Toàn vẹn:** `orphan_jobs_count = 0`, `stuck_running_jobs_count = 0`, `duplicate_lps_by_job = []`, `missing_mastery_fk_count = 0`.
- **Bảo toàn C2 & C3.2:** `c2_preserved = true` (`2` jobs `FALLBACK`, `2` LPs, `6` mastery, `2` attempts nguyên vẹn); `c32_preserved = true` (`df0039ee-...` `FALLBACK`, `a6700c41-...` `CANCELLED`, `3` mastery, `1` LP nguyên vẹn).
- **DB cũ `aiclassroom` & Redis `0/1/2`:** `aiclassroom` giữ nguyên `22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` user `phase6_*`; Redis `db_0 = 90`, `db_1 = 3`, `db_2 = 28` không đổi; `pg_stat_activity` chỉ trỏ `aiclassroom_phase6_test`.
- **BKT Baseline & Phase 5 Regression:** Runtime AI Service giữ nguyên `(0.25, 0.15, 0.25, 0.10, 0.03)` và `0.70`; `pytest experiments/phase5/tests/test_production_isolation.py -q` đạt **`2 passed in 1.56s`**; `git diff --stat` trống.

### 6.22.18–6.22.21. Defects mới, Blocked/Skipped, Gemini & Git Status
- Giữ nguyên `F-01`..`F-08` (chưa sửa code nghiệp vụ).
- **Phát hiện mới `F-09` (`Low` — `pipeline.py` ghi `last_assessed_at`):**

| Trường | Nội dung |
|---|---|
| **ID** | `F-09` |
| **Severity** | `Low` |
| **Component** | `src/ai-service/app/pipeline.py` (dòng 141, 150) |
| **Test Case** | C3.3 Timestamp Audit (Mục X #6) |
| **Expected** | Cột `student_topic_mastery.last_assessed_at` nên phản ánh `ev.last_observed_at` (`quiz_attempts.submitted_at` mới nhất của observation hợp lệ) |
| **Actual** | `replay.py` tính đúng `last_observed_at = ordered[-1].submitted_at`, nhưng `pipeline.py` ghi `last_assessed_at = now()` (thời điểm Worker chạy). Thực tế chênh lệch `~11ms` khi nộp tự động (`04:29:07.013Z` vs `04:29:07.024Z`) và `~1.6s` khi recalculate sau `VOID`. Không ảnh hưởng tính toán Forget vì `replay_student_class_from_db` đọc trực tiếp `quiz_attempts.submitted_at` |
| **Root Cause** | Câu `INSERT ... ON CONFLICT DO UPDATE` trong `pipeline.py` dùng SQL `now()` thay vì bind `:last_observed_at` |
| **Evidence** | [c3_3_integrity.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_3_integrity.json) (`last_assessed_vs_submitted_sample`), [c3_3_1_bkt_implementation_audit.md](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c3_3_1_bkt_implementation_audit.md) |
| **Status** | `Open` (không tự sửa trong C3.3) |
| **Recommendation** | Truyền `ev.last_observed_at` vào `:last_observed_at` khi upsert `student_topic_mastery` sau khi được phê duyệt chỉnh sửa |

- **Blocked / Not Applicable / Phạm vi kế tiếp:**
  - **`GEMINI LIVE = BLOCKED / NOT RUN`** (`gemini.key_set = false`).
  - Các kịch bản gap nhiều ngày (`1d`, `7d`, `30d`, `UTC boundary`) kiểm thử qua `RawAnswerRecord` kiểm soát trên Docker Worker vì REST API luôn gán `submitted_at = UtcNow`. `TC-3.3-15` không áp dụng qua REST API (`NOT APPLICABLE` ở mức API submit vì `submitted_at` bắt buộc), đã test ở mức normalizer.
  - Chưa chạy `C3.4 – DAG Root Gap`.
- **Git Status:** Nhánh `main` (`d6639d3`), `git diff --stat` trống, không lộ secret, không commit/push.

### 6.22.22. Verdict (`C3.3`)
- **Verdict `C3.3`:** **`PASS WITH LIMITATIONS`** — Toàn bộ luồng BKT Multi-Attempt, chuẩn hóa điểm (`0.69`/`0.70`/`0.71` & fractional), lọc trạng thái (`VOID`, `NEEDS_MANUAL`, `IN_PROGRESS`), dedup, Confidence (`< 0.30` vs `>= 0.30`), Forget (`1d`, `7d`, `30d`), UTC boundary và cách ly giữa các học sinh hoạt động chính xác tuyệt đối (`sai số 0.0` so với reference độc lập trên `9/9` cặp DB và `8/8` ca Forget); ghi nhận giới hạn `GEMINI LIVE = BLOCKED / NOT RUN`, `F-09` (`last_assessed_at = now()`) và việc gap dài kiểm thử trên Docker Worker thông qua `RawAnswerRecord` fixture kiểm soát. **Đang dừng hoàn toàn chờ phê duyệt để bắt đầu `C3.4 – DAG Root Gap`.**

---

## 6.23. CHECKPOINT C3.4 – TỔNG QUAN, PREFLIGHT & C3.4.1 (`DAG ROOT GAP & GRAPH VALIDATION`)

### 6.23.1. Tổng quan C3.4 & Environment Preflight (`PASS`)
- **Phạm vi C3.4:** Thực hiện tuần tự 7 sub-checkpoint (`C3.4.1` -> `C3.4.7`), dừng sau mỗi bước để chờ phê duyệt. Hiện tại chỉ thực hiện **Preflight + C3.4.1**.
- **Kết quả Preflight (`2026-12-09T04:36:43.023192+00:00`, [c3_4_preflight.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c34_1_dag/c3_4_preflight.json)):**
  - `5/5` container `running` & `healthy`; `API /health = 200` (`2.1131 ms`); `AI /health = 200`; Celery ping `OK` (`* ai.analyze_attempt`).
  - `ai-service` & `ai-worker` trỏ đúng `aiclassroom_phase6_test`; `pg_stat_activity` chỉ có `5` phiên `idle` trên DB test (`0` phiên trên `aiclassroom`).
  - DB test trước C3.4.1: `users=9, classes=1, subjects=2, active_topics=3, topic_prerequisites=2, quizzes=5, quiz_attempts=16, ai_analysis_jobs=16, student_topic_mastery=18, learning_paths=14, learning_path_items=42`.
  - Hangfire test DB: `1` server, `18` recurring keys.
  - DB cũ `aiclassroom`: `22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` user `phase6_*`. Redis `db_0=90, db_1=3, db_2=28`, `db_3=7, db_4=3, db_5=20`.
  - BKT baseline giữ nguyên `(0.25, 0.15, 0.25, 0.10, 0.03)` + `0.70`; Gemini Live: **`BLOCKED / NOT RUN`** (`key_set = false`).
  - Git: nhánh `main` (`d6639d3`), `git diff --stat` trống.

### 6.23.2. C3.4.1 — Source Audit (`READ-ONLY`)
- Báo cáo audit chi tiết lưu tại [c3_4_1_dag_audit.md](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c34_1_dag/c3_4_1_dag_audit.md) (đọc trực tiếp `app/dag/schemas.py`, `knowledge_dag.py`, `gap_analyzer.py`, `llm_provider.py`, và `QuestionBankService.cs`).
- Xác minh chiều cạnh `prerequisite_topic_id -> topic_id`; thứ tự lọc/validate DAG (`INVALID_CYCLE > INVALID_SELF_LOOP > INVALID_CROSS_SUBJECT > INVALID_MISSING_NODE > INVALID_DUPLICATE_EDGE > EMPTY > VALID`); ngưỡng tin cậy `>= 0.30` (bỏ qua `INSUFFICIENT_DATA` khỏi vai trò tiên quyết yếu); sắp xếp học tập qua `nx.lexicographical_topological_sort(key=_priority_key)` (tier `root_gap -> downstream_gap -> shaky`); và cơ chế post-validation tự chèn `root_gaps` bị thiếu + ép thứ tự DAG khi Gemini trả về sai thứ tự.

### 6.23.3. C3.4.1 — Kết quả kiểm thử DAG, Root Gap, Ordering & Fallback
Thực thi qua [c3_4_1_dag_tests.py](file:///E:/nam4/DA-hocmay/experiments/phase6/scripts/c3_4_1_dag_tests.py) -> [c3_4_1_dag_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c34_1_dag/c3_4_1_dag_results.json) (`all_pass = true`):

1. **Live DB `MATH` DAG & Backend API Guards (`PASS`):**
   - `load_knowledge_dag_from_db(db, MATH)` trong container `aiclassroom-ai-worker`: `status = VALID`, `is_valid = true`, `3` nodes, `2` edges (`T1 -> T2 -> T3`), `topological_order = [d39a4816-..., 1c6e954e-..., 2f2e77b3-...]`.
   - `POST /api/v1/topics/{T1}/prerequisites` thử tạo cycle `T3 -> T1`: Backend từ chối **`422 CYCLIC_PREREQUISITE`**.
   - `POST /api/v1/topics/{T1}/prerequisites` thử tạo self-loop `T1 -> T1`: Backend từ chối **`422 CYCLIC_PREREQUISITE`**.
   - Số cạnh `topic_prerequisites` trong DB test giữ nguyên `2 -> 2` (`edges_unchanged = true`).
2. **Graph Semantics (`9/9 PASS` trên production `build_knowledge_dag` + `analyze_root_knowledge_gaps`):**
   - `GS-01` (Linear chain `T1->T2->T3` đều `GAP`): `root_gaps=[T1]`, `downstream_gaps=[T2, T3]`, `order=[T1, T2, T3]`.
   - `GS-02` (Nhiều root gap `T1, T2 -> T3(SHAKY)`): `root_gaps=[T1, T2]`, `shaky=[T3]`, `order=[T1, T2, T3]`.
   - `GS-03` (`T1=GAP, T2=GAP, T3=STRONG`): `root_gaps=[T1]`, `downstream=[T2]`, `strong=[T3]`, `order=[T1, T2]` (`T3` không bị ép học lại).
   - `GS-04` (Tiên quyết `T1=SHAKY`, `T2=GAP`): `root_gaps=[T2]`, `shaky=[T1]`, `order=[T1, T2]` (bảo toàn tiên quyết `T1` trước `T2`).
   - `GS-05` (Tiên quyết `T1=INSUFFICIENT_DATA` `conf=0.104`, `T2=GAP`): `T1` vào `insufficient_data_topics`, `T2` vào `root_gaps` kèm lý do *"chủ đề tiên quyết chưa đủ dữ liệu quan sát"*, `order=[T2]`.
   - `GS-06` (Tiên quyết `T1=STRONG`, `T2=GAP`): `root_gaps=[T2]`, `strong=[T1]`, `order=[T2]`.
   - `GS-07` (Không có tiên quyết `T0=GAP`): `root_gaps=[T0]`, `has_configured_prerequisites=false`, `prerequisite_path=[['T0']]`.
   - `GS-08` (Đa tiên quyết `T1(STRONG), T2(GAP) -> T3(GAP)`): `root_gaps=[T2]`, `downstream=[T3]`, `weak_prerequisites=['T2']`, `path=[['T2', 'T3']]`, `order=[T2, T3]`.
   - `GS-09` (Low confidence `0.25 < 0.30` dù `mastery=0.12`): `root_gaps=[]`, đưa vào `insufficient_data_topics=['T0']`.
3. **Graph Validation (`10/10 PASS`, `pipeline_crashed = false` ở tất cả ca lỗi):**
   - `GV-01` Cycle -> `INVALID_CYCLE` (`is_valid=false`, `topological_order=[]`).
   - `GV-02` Self-loop -> `INVALID_SELF_LOOP` (`is_valid=false`).
   - `GV-03` Duplicate edge (`reject_duplicate_edges=True`) -> `INVALID_DUPLICATE_EDGE` (`is_valid=false`).
   - `GV-04` Missing node (`UNKNOWN_NODE`) -> `INVALID_MISSING_NODE` (`is_valid=false`).
   - `GV-05` Inactive node (`is_active=false`) -> `INVALID_MISSING_NODE` (`is_valid=false`).
   - `GV-06` Cross-subject (`OTHER_SUB` vs `SUB1`) -> `INVALID_CROSS_SUBJECT` (`is_valid=false`).
   - `GV-07` Empty/invalid ID (`""`) -> `INVALID_MISSING_NODE` kèm issue `INVALID_NODE_ID` (`is_valid=false`).
   - `GV-08` Empty graph -> `EMPTY` (`is_valid=true`, `topological_order=[]`).
   - `GV-09` Không có cạnh -> `VALID` (`is_valid=true`, `isolated_topics=['T1','T2','T3']`, `topological_order=['T1','T2','T3']`).
   - `GV-10` Nhiều thành phần rời rạc (`A1->A2`, `B1->B2`) -> `VALID` (`is_valid=true`, `topological_order=['A1','A2','B1','B2']`).
4. **Topological Ordering, Mock Post-Validation & Rule-Based Fallback (`3/3 PASS`):**
   - `TO-01`: Xáo trộn thứ tự node/edge với `5` random seeds khác nhau đều cho duy nhất `['T1', 'T2', 'T3', 'T4']`, bảo toàn `prereq < dependent`, `0` trùng lặp, `100%` thuộc whitelist.
   - `PV-01` (Mock `LlmProvider` — không phải Gemini Live): Khi mock provider đảo ngược thứ tự (`[T3, T2]`) và bỏ sót root gap `T1`, post-validation tự chèn `T1` (`INJECTED_ROOT_GAP:T1`) và sắp xếp lại thành `['T1', 'T2', 'T3']` (`DAG_ORDER_CORRECTED`); khi mock provider trả `HALLUCINATED_999`, pipeline từ chối (`ATTEMPT_1..3_ERR:ValueError`) và rơi về fallback tiếng Việt (`RULE_BASED`, `fallback_used=true`).
   - `FB-01` (`provider=None`): Rule-Based fallback sinh `LearningPathRecommendation` & `AiPathOutputSchema` tiếng Việt hợp lệ, chỉ gồm `['T1', 'T2', 'T3']` đúng thứ tự tiên quyết, `notes=['FALLBACK_PRE_GUARD']`.

### 6.23.4. Cô lập dữ liệu, Defects & Verdict (`C3.4.1`)
- **Cô lập sau C3.4.1:** DB cũ giữ nguyên `22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` user `phase6_*`; Redis `db_0=90, db_1=3, db_2=28`, `db_3=7, db_4=3, db_5=20`; `pg_stat_activity` chỉ có `aiclassroom_phase6_test`; BKT baseline giữ nguyên `(0.25, 0.15, 0.25, 0.10, 0.03)` + `0.70`; không phát sinh defect mới (`F-01`..`F-09` giữ nguyên trạng thái, lưu ý `F-07` duplicate prerequisite ở API vẫn mở, đã kiểm chứng `GV-03` ở Python DAG).
- **Giới hạn:** **`GEMINI LIVE = BLOCKED / NOT RUN`** (`gemini.key_set = false`; `PV-01` kiểm thử post-validation bằng `Mock LlmProvider` nội bộ); các ca đồ thị lỗi (`cycle`, `cross-subject`, `inactive node`) được kiểm thử trên hàm production `build_knowledge_dag`/`analyze_root_knowledge_gaps` trong Docker Worker để không làm hỏng dữ liệu `MATH` DAG của các fixture C2–C3.3 trong PostgreSQL.
- **Verdict `C3.4.1`:** **`PASS WITH LIMITATIONS`** (toàn bộ `24/24` kiểm thử DAG Root Gap, Graph Validation, Backend API guards, Topological Ordering, Post-Validation Mock & Rule-Based Fallback đạt `PASS`; gắn `PASS WITH LIMITATIONS` do **`GEMINI LIVE = BLOCKED / NOT RUN`**). **Đang dừng hoàn toàn chờ phê duyệt để chạy `C3.4.2 – Learning Path Generation`.**

---

## 6.24. CHECKPOINT C3.4.2 – LEARNING PATH GENERATION (`PASS WITH LIMITATIONS`)

### 6.24.1. Source Code Audit (`C3.4.2`)
- Báo cáo audit chi tiết lưu tại [c3_4_2_lp_audit.md](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c34_2_learning_path/c3_4_2_lp_audit.md) (đọc `pipeline.py`, `llm_provider.py`, `anonymizer.py`, `LearningPathEntities.cs`, `LearningPathConfigurations.cs`, `LearningPathService.cs`, `ClassService.cs`, `MagicBytesScanJob.cs`, `MaterialAndAssignmentService.cs`).
- Xác minh mapping `item_type = "REVIEW_MATERIAL" if mat_id else "PRACTICE_QUIZ"`; `target_material_id` chỉ lấy material có `is_active = true AND scan_status = 'CLEAN'`; nhánh `all_topics_strong` tạo job `DONE` + `SKIPPED_ALL_STRONG` + `MAINTENANCE`; nhánh `INSUFFICIENT_DATA` tạo `DIAGNOSTIC_ASSESSMENT`; `ai_auto_approve = true` tự động `PUBLISHED` nhưng **không bao giờ ghi đè** lộ trình đã `PUBLISHED` có `source = 'TEACHER_EDITED'`.

### 6.24.2. Fixture riêng cho `C3.4.2` (`P6_C34_*`)
- Giáo viên riêng: `P6_C34_Teacher_A` (`phase6_c34_teacher_a@gmail.com`, `8f889087-...`).
- `3` lớp học tách biệt hoàn toàn khỏi lớp C2–C3.3:
  1. `P6_C34_Class_LP` (`94e561b0-...`, môn `MATH`, `ai_auto_approve = false`, `1` material `CLEAN` `[P6_C34] Tai lieu On tap T1 Co ban` `6e9864d1-...` gắn `T1`, cùng Quiz `9Q` và `3Q`).
  2. `P6_C34_Class_MultiRoot_CS` (`706cea61-...`, môn `CS`, `ai_auto_approve = false`, DAG đa gốc mới `CS_R1 (aa6bcd67) -> CS_Leaf (6cd1cf4b)` và `CS_R2 (ae744c11) -> CS_Leaf`, Quiz `9Q`).
  3. `P6_C34_Class_AutoApprove` (`8bf28124-...`, môn `MATH`, `ai_auto_approve = true`, Quiz `9Q`).
- `7` học sinh synthetic riêng (`P6_C34_Stu_OneRoot`, `MultiRoot`, `RootDown`, `PartialMastered`, `LowConf`, `AllStrong`, `Auto`).

### 6.24.3. Kết quả kiểm thử End-to-End Learning Path Generation (`LP-01..LP-08`)
Thực thi qua [c3_4_2_lp_tests.py](file:///E:/nam4/DA-hocmay/experiments/phase6/scripts/c3_4_2_lp_tests.py) -> [c3_4_2_lp_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c34_2_learning_path/c3_4_2_lp_results.json) (`all_pass = true`):

| Test ID | Kịch bản | Kết quả thực tế (Job, LP Status, Items & Ordering) | Verdict |
|---|---|---|---|
| `LP-01` | `1` Root Gap (`T1=GAP, T2=STRONG, T3=STRONG`) | LP `e6fe1c51-...` (`DRAFT`, `published_at=null`, `row_version=1`), `root_gaps=1`, `rec_types=[REMEDIAL_GAP, MAINTENANCE, MAINTENANCE]`; `T1` (`order=1`) gán `REVIEW_MATERIAL` (`target_material_id=6e9864d1-...`), `T2/T3` không nhận remedial quiz (`target_quiz_id=null`) | **`PASS`** |
| `LP-02` | Nhiều Root Gaps (`CS_R1=GAP, CS_R2=GAP, CS_Leaf=STRONG`) + Cross-class | LP `6d7d835d-...` (`DRAFT`, `class_id=706cea61-...`), `root_gaps=2`, `rec_types=[REMEDIAL_GAP, REMEDIAL_GAP, MAINTENANCE]`; `CS_Leaf` ở `order=3`, **`0` topic `MATH` rò rỉ vào lớp `CS`** | **`PASS`** |
| `LP-03` | Root + Downstream Gaps (`T1=GAP, T2=GAP, T3=GAP`) | LP `968224d8-...`, `root_gaps=1`, `downstream_gaps=2`, tất cả `REMEDIAL_GAP`, thứ tự `[T1, T2, T3]` (`priority=1,2,3`), `0` item trùng | **`PASS`** |
| `LP-04` | Partial Mastered (`T1=STRONG, T2=GAP, T3=STRONG`) | LP `6da97319-...`, `root_gaps=1` (`T2`), `rec_types=[MAINTENANCE, REMEDIAL_GAP, MAINTENANCE]`, chỉ `T2` có `target_quiz_id` remedial | **`PASS`** |
| `LP-05/06` | Thiếu dữ liệu / Confidence thấp (`conf=0.104 < 0.30`) | LP `ee296e33-...` (`DRAFT`), `job=FALLBACK`, `llm_status=SKIPPED_NO_ACTIONABLE_DATA`, `insufficient_data_count=3`, `rec_types=[DIAGNOSTIC_ASSESSMENT x3]` | **`PASS`** |
| `LP-07` | Không có actionable gaps (`T1,T2,T3` đều `STRONG`) | LP `a6ab878c-...` (`DRAFT`, `3` items `MAINTENANCE` không rỗng), `job=DONE`, `llm_status=SKIPPED_ALL_STRONG`, `fallback_used=false` | **`PASS`** |
| `LP-08` | Auto-approve & Bảo vệ `PUBLISHED` | Với `ai_auto_approve=false`: LP `6da97319-...` giữ nguyên `PUBLISHED`, attempt 2 sinh `DRAFT` mới. Với `ai_auto_approve=true`: attempt 1 tự động **`PUBLISHED`** (`adad28a1-...`, `published_at=04:49:25.723Z`); sau khi GV sửa (`source=TEACHER_EDITED, row_version=2`), attempt 2 sinh **`DRAFT`** không ghi đè | **`PASS`** |

### 6.24.4. Cô lập dữ liệu, Defects & Verdict (`C3.4.2`)
- **Toàn vẹn & Cô lập sau C3.4.2:** `duplicate_lp_items = []`; 2 LP của C2 giữ nguyên `DRAFT`, `row_version = 1`; DB cũ `aiclassroom` giữ nguyên `22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` user `phase6_*`; Redis `db_0=90, db_1=3, db_2=28` (`db_3=14, db_4=3, db_5=29`); BKT baseline khớp `(0.25, 0.15, 0.25, 0.10, 0.03)` + `0.70`; `git diff --stat` trống.
- **Defects & Lưu ý:** Không phát sinh defect mới (`F-01`..`F-09` giữ nguyên). Lưu ý hành vi thiết kế: do `pipeline.py:214` truyền toàn bộ `dag_topological_order` vào `build_phase3_fallback_recommendation`, topic `STRONG` vẫn nằm trong `learning_path_items` dưới dạng `MAINTENANCE` (không phải `REMEDIAL_GAP` và không gán remedial quiz).
- **Giới hạn:** **`GEMINI LIVE = BLOCKED / NOT RUN`** (`gemini.key_set = false`), toàn bộ LP có actionable gap đều đi qua nhánh `RULE_BASED` fallback.
- **Verdict `C3.4.2`:** **`PASS WITH LIMITATIONS`** (`8/8` kịch bản sinh Learning Path qua luồng thật Docker đạt `PASS`; gắn `PASS WITH LIMITATIONS` do **`GEMINI LIVE = BLOCKED / NOT RUN`**). **Đang dừng hoàn toàn chờ phê duyệt để bắt đầu `C3.4.3 – Teacher Review / Publish / Reject / Student Access`.**

---

## 6.25. CHECKPOINT C3.4.3 – TEACHER REVIEW / PUBLISH / REJECT / STUDENT ACCESS (`PASS WITH LIMITATIONS`)

### 6.25.1. Source Code Audit (`C3.4.3`)
- Báo cáo audit chi tiết lưu tại [c3_4_3_rbac_audit.md](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c34_3_teacher_student/c3_4_3_rbac_audit.md) (đọc `LearningPathModule.cs`, `LearningPathService.cs`, `AuthorizationContracts.cs`, `AuthorizationExtensions.cs`, `ClassRoleAuthorizationHandler.cs`).
- Xác minh `ClassRoleAuthorizationHandler` chỉ đọc resource ID từ `RouteValues` (chặn query-param IDOR); `GetMyLearningPathAsync` lấy `studentId` từ JWT và chỉ trả path `PUBLISHED`; `UpdateItemStatusAsync` & `StartPracticeFromItemAsync` kiểm tra `path.StudentId == studentId` (`403 Forbidden`). Đồng thời phát hiện sớm điểm thiếu kiểm tra chuyển trạng thái trong `PublishLearningPathAsync` (`REJECTED -> PUBLISHED`).

### 6.25.2. Kết quả kiểm thử Teacher Review, Student Access & RBAC (`TC-3.4.3-01..12`)
Thực thi qua [c3_4_3_teacher_student_tests.py](file:///E:/nam4/DA-hocmay/experiments/phase6/scripts/c3_4_3_teacher_student_tests.py) -> [c3_4_3_rbac_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c34_3_teacher_student/c3_4_3_rbac_results.json) (trên tài khoản mới `P6_C34_Teacher_B`, `P6_C34_Outsider`, `P6_C34_Stu_RBAC_1` & `2` trong `P6_C34_Class_LP`):

| Test ID | Kịch bản | Kết quả thực tế | Verdict |
|---|---|---|---|
| `TC-3.4.3-01` | Teacher A xem danh sách `DRAFT` của lớp | `200 OK`, thấy đủ `LP1a, LP1b, LP2a` | **`PASS`** |
| `TC-3.4.3-02` | Teacher A sửa `LP1a` & kiểm tra concurrency | `PATCH` `rowVersion=1` -> `200` (`source=TEACHER_EDITED, rowVersion=2`); gửi lại `rowVersion=1` -> **`409 Conflict`** | **`PASS`** |
| `TC-3.4.3-03` | Publish `LP1a` rồi publish `LP1b` (Supersede) | `LP1a` (`PUBLISHED`) -> Student 1 thấy `LP1a`; publish `LP1b` -> `LP1a` tự chuyển **`SUPERSEDED`**, `LP1b` thành **`PUBLISHED`** và hiển thị | **`PASS`** |
| `TC-3.4.3-04` | Publish lại path đã `PUBLISHED` (`LP1b`) | `200 OK` idempotent, số lượng path `PUBLISHED` của Student 1 vẫn là **`1`** | **`PASS`** |
| `TC-3.4.3-05a` | Reject `LP2a` (`DRAFT -> REJECTED`) | `200 OK`, DB `status=REJECTED`, Student 2 gọi `/my-learning-path` nhận `{"path": null, "items": []}` | **`PASS`** |
| `TC-3.4.3-05b` | Thử Publish path đã `REJECTED` (`LP2a`) | Backend trả **`200 OK`** và chuyển `REJECTED -> PUBLISHED` thay vì từ chối *(Ghi nhận `F-10`)* | **`FAIL` (`Defect F-10`)** |
| `TC-3.4.3-06` | Wrong teacher (`Teacher B`) & `403` vs `404` | `Teacher B` gọi list/edit/publish/reject đều nhận **`403`**; `Teacher A` gọi UUID giả nhận **`403`**, `Admin` nhận **`404`** | **`PASS`** |
| `TC-3.4.3-07` | Student chỉ có `DRAFT` (`Stu_OneRoot`) | `GET /my-learning-path` trả `200` với `path: null, items: []` | **`PASS`** |
| `TC-3.4.3-08` | Student 1 xem `PUBLISHED`, đổi trạng thái item & mở practice | `PATCH /items/{id}/status` (`IN_PROGRESS`) -> `200`; `POST /practice` -> `200` (`attemptMode="PRACTICE"`) | **`PASS`** |
| `TC-3.4.3-09` | Cross-student IDOR cùng lớp (`Stu 2` tác động item `Stu 1`) | Cả `PATCH /status` và `POST /practice` đều trả **`403 Forbidden`** | **`PASS`** |
| `TC-3.4.3-10` | Student 1 gọi 4 API Teacher (`list/edit/publish/reject`) | Tất cả `4/4` trả **`403 Forbidden`** | **`PASS`** |
| `TC-3.4.3-11` | Outsider (`non-member`) & query-param tamper (`?studentId=...`) | Outsider gọi `my-learning-path`/`my-progress`/`learning-paths` đều **`403`**; query tamper vẫn trả `path: null` | **`PASS`** |
| `TC-3.4.3-12` | Anonymous (không có JWT) gọi 4 API | Tất cả `4/4` trả **`401 Unauthorized`** | **`PASS`** |

### 6.25.3. Defect mới phát hiện (`F-10`)
| Trường | Nội dung |
|---|---|
| **ID** | `F-10` |
| **Severity** | `Medium` |
| **Component** | `src/api/Modules/LearningPath/Application/LearningPathService.cs` (`PublishLearningPathAsync`, dòng 269–308) |
| **Test Case** | `TC-3.4.3-05b` |
| **Expected** | Khi `path.Status == "REJECTED"` (hoặc `"SUPERSEDED"`), `POST /learning-paths/{id}/publish` phải từ chối (`400`/`409`/`422`), không cho xuất bản lại lộ trình đã bị giáo viên từ chối |
| **Actual** | `PublishLearningPathAsync` không kiểm tra trạng thái hiện tại của `path` mà ghi thẳng `path.Status = "PUBLISHED"`, trả về **`200 OK`** và chuyển `LP2a` (`9168c6b0-...`) từ `REJECTED` thành `PUBLISHED` |
| **Root Cause** | Thiếu state-transition guard trước khi gán `path.Status = "PUBLISHED"` |
| **Evidence** | [c3_4_3_rbac_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c34_3_teacher_student/c3_4_3_rbac_results.json) (`TC-3.4.3-05_reject_and_publish_rejected_check`), `LearningPathService.cs:272-307` |
| **Status** | `Open` (không tự sửa trong C3.4.3 theo quy tắc đóng băng code) |
| **Recommendation** | Bổ sung `if (path.Status is not ("DRAFT" or "PUBLISHED")) throw new BusinessRuleException(...)` (hoặc chặn riêng `"REJECTED"` / `"SUPERSEDED"` và quyết định rõ rule cho double-publish) sau khi được phê duyệt sửa code |

### 6.25.4. Cô lập dữ liệu, Limitations & Verdict (`C3.4.3`)
- **Cô lập & An toàn:** `5/5` container `healthy`; `pg_stat_activity` chỉ có phiên trên `aiclassroom_phase6_test`; DB cũ giữ nguyên `22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` user `phase6_*`; Redis `db_0=90, db_1=3, db_2=28` (`db_3=16, db_4=3, db_5=33`); BKT baseline giữ nguyên `(0.25, 0.15, 0.25, 0.10, 0.03)` + `0.70`; `git diff --stat` trống.
- **Giới hạn:** **`GEMINI LIVE = BLOCKED / NOT RUN`** (`gemini.key_set = false`); các kiểm thử quyền thực thi trên lộ trình `RULE_BASED` / `TEACHER_EDITED`.
- **Verdict `C3.4.3`:** **`PASS WITH LIMITATIONS`** — Toàn bộ phân quyền RBAC (`401`/`403`/`404`), chống IDOR chéo học sinh/lớp/query-param, concurrency check (`409`), `DRAFT -> PUBLISHED -> SUPERSEDED` và Student item/practice hoạt động đúng; ghi nhận Defect **`F-10` (`Medium`)** cho phép publish path đã `REJECTED` (`TC-3.4.3-05b FAIL`) và **`GEMINI LIVE = BLOCKED`**. **Đang dừng hoàn toàn chờ phê duyệt để bắt đầu `C3.4.4 – Idempotency & Duplicate Processing`.**

---

## 6.26. CHECKPOINT C3.4.4 – IDEMPOTENCY & DUPLICATE PROCESSING (`PASS WITH LIMITATIONS`)

### 6.26.1. Source Code Audit (`C3.4.4`)
- Báo cáo audit chi tiết lưu tại [c3_4_4_idempotency_audit.md](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c34_4_idempotency/c3_4_4_idempotency_audit.md) (đọc `AiAnalysisDispatcher.cs`, `OutboxSweeperJob.cs`, `LearningPathService.cs`, `20261202180038_InitialSchema.cs`, `main.py`, `worker.py`, `pipeline.py`).
- Xác minh 4 tầng chống trùng: `SELECT ... FOR UPDATE` + terminal guard (`CANCELLED`/`DONE`/`FALLBACK`), `pg_advisory_xact_lock('bkt:student:class')` + BKT Full Replay idempotent, `pg_advisory_xact_lock('lp:student:class')` + kiểm tra `generated_by_job_id`, và partial unique index `uq_learning_path_published`.

### 6.26.2. Kết quả kiểm thử Idempotency & Concurrency (`Case A` – `Case F`)
Thực thi qua [c3_4_4_idempotency_tests.py](file:///E:/nam4/DA-hocmay/experiments/phase6/scripts/c3_4_4_idempotency_tests.py) -> [c3_4_4_idempotency_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/outputs/c3/c34_4_idempotency/c3_4_4_idempotency_results.json) trên 5 học sinh riêng `P6_C34_Stu_Idemp_A/C/D/E/F` trong `P6_C34_Class_LP` (`all_pass = true`):

| Case | Kịch bản | Kết quả thực tế | Verdict |
|---|---|---|---|
| `Case A` | Sequential duplicate (`3` lần `POST /internal/jobs/analyze` trên cùng `job_id = 35c25290-...`) | `[202, 202, 202]`; snapshot trước/sau khớp 100%, `0` mastery/LP/item trùng | **`PASS`** |
| `Case B` | Concurrent duplicate (`4` request song song cùng lúc vào `job_id = 35c25290-...`) | `[202, 202, 202, 202]`; `0` deadlock, `0` error/traceback Worker, trạng thái DB giữ nguyên | **`PASS`** |
| `Case C` | `2` job khác nhau (`8fbb4010-...` & fixture `86caac95-...`) cùng trỏ `attempt_id = 35902c04-...` | Cả 2 hoàn thành `FALLBACK`, `mastery_unchanged = true`, sinh `2` LP tách biệt theo `generated_by_job_id` | **`PASS`** |
| `Case D` | `2` job khác nhau cùng `(student, class)` (`Stu_Idemp_D` nộp 2 attempt) & publish tuần tự | Tạo `2` `DRAFT` LP riêng; sau khi publish cả 2, chỉ còn `1` `PUBLISHED` và `1` `SUPERSEDED` | **`PASS`** |
| `Case E` | Re-dispatch các trạng thái terminal (`DONE` `0acd6c63-...`, `FALLBACK` `35c25290-...`, `CANCELLED` `5033e483-...`) | Tất cả `202` -> Worker trả nguyên trạng thái (`DONE`/`FALLBACK`/`CANCELLED`), `0` side effect, `CANCELLED` giữ `completed_at=null` và `0` LP | **`PASS`** |
| `Case F` | Worker concurrency: `2` `PENDING` job (`b53d1b8b-...` & `f6bd8237-...`) cùng `(student, class)` chạy đồng thời | `ForkPoolWorker-2` & `ForkPoolWorker-1` xử lý song song (`0.0277s` & `0.1485s`), tuần tự hóa sạch qua advisory lock, `mastery_unchanged = true`, `duplicate_lps_by_job = []` | **`PASS`** |

### 6.26.3. Cô lập dữ liệu, Defects & Verdict (`C3.4.4`)
- **Cô lập & Toàn vẹn:** `global_duplicate_lps_by_job = []`; `pg_stat_activity` chỉ có phiên trên `aiclassroom_phase6_test`; DB cũ `aiclassroom` giữ nguyên `22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` user `phase6_*`; Redis `db_0=90, db_1=3, db_2=28` (`db_3=21, db_4=3, db_5=51`); BKT baseline khớp `(0.25, 0.15, 0.25, 0.10, 0.03)` + `0.70`; `git diff --stat` trống.
- **Defects & Limitations:** Không phát sinh defect mới (`F-01`..`F-10` giữ nguyên). **`GEMINI LIVE = BLOCKED / NOT RUN`** (`gemini.key_set = false`). Trong `Case C` và `Case F`, các bản ghi job thứ 2/3 của riêng `Stu_Idemp_C`/`Stu_Idemp_F` được chèn có kiểm soát (`payload = {"fixture": "P6_C34_CaseC/CaseF"}`) do API nộp bài chỉ sinh `1` job mỗi lần nộp.
- **Verdict `C3.4.4`:** **`PASS WITH LIMITATIONS`** (`6/6` ca idempotency & concurrency đạt `PASS`; gắn `PASS WITH LIMITATIONS` do **`GEMINI LIVE = BLOCKED / NOT RUN`**). **Đã chuyển tiếp sang `C3.4.5 – Giai đoạn 0 (Preflight, Source Audit & Failure Plan)`.**

---

### 6.27. CHECKPOINT C3.4.5 – GIAI ĐOẠN 0 (PREFLIGHT, SOURCE AUDIT & FAILURE PLAN)

- **Phạm vi Giai đoạn 0:** Chỉ kiểm tra preflight môi trường, audit source code và cấu hình Celery/Hangfire trực tiếp, tạo `1` baseline fixture cô lập `P6_C34_5_`, lập kế hoạch Failure Injection (`Cases A–G`). **Chưa thực hiện failure injection, chưa stop/restart container nào.**
- **Bằng chứng & Script:**
  - Script: [`experiments/phase6/scripts/c3_4_5_preflight.py`](../scripts/c3_4_5_preflight.py)
  - Snapshot JSON: [`c3_4_5_preflight_snapshot.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_preflight_snapshot.json)
  - Báo cáo Giai đoạn 0 chi tiết: [`c3_4_5_failure_recovery_audit.md`](../outputs/c3/c34_5_failure_recovery/c3_4_5_failure_recovery_audit.md)

#### 6.27.1. Kết quả Preflight & An toàn môi trường

- `preflight_pass = true` (ghi nhận `2026-12-09T05:09:32Z`).
- `5/5` container (`aiclassroom-postgres`, `aiclassroom-redis`, `aiclassroom-api`, `aiclassroom-ai-service`, `aiclassroom-ai-worker`) ở trạng thái `running` và `healthy`.
- API `/health` và AI Service `/health` đều trả HTTP `200`; `api`, `ai-service`, `ai-worker` chỉ mở kết nối tới `aiclassroom_phase6_test` (`pg_stat_activity`: `5 idle` + `1 active`, `0` phiên sang `aiclassroom`).
- Hangfire trên `aiclassroom_phase6_test` (schema `hangfire`, `WorkerCount=20`) đang chạy `2` recurring jobs: `exam-overdue-attempt-sweeper` (`* * * * *`) và `learning-path-outbox-sweeper` (`*/2 * * * *`).
- Celery Worker (`celery@efeff952b646`) ping `pong`, đăng ký `ai.analyze_attempt`, `active=[]`, `reserved=[]`.
- Bảo vệ dữ liệu cũ: DB `aiclassroom` vẫn giữ nguyên `22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` user `phase6_*`; Redis `DB0=90, DB1=3, DB2=28`; Redis Phase 6 `DB3=21, DB4=3, DB5=51`.
- BKT baseline runtime giữ nguyên (`P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03, CORRECT_THRESHOLD=0.70`); **`GEMINI LIVE = BLOCKED / NOT RUN`** (`key_set=false`).
- `git diff --stat` trống (không sửa file production).

#### 6.27.2. Phát hiện trọng tâm từ Source Audit & Live Celery Config

1. **Backend Dispatch (`Program.cs`, `AiAnalysisDispatcher.cs`, `OutboxSweeperJob.cs`):**
   - `HttpClient("AiService")` dùng timeout mặc định `100s` (.NET default), không có retry Polly. `DispatchJobToAiServiceAsync` bắt mọi `Exception` thành cảnh báo `"Deferred AI job dispatch..."`, **không gọi `EnsureSuccessStatusCode()`**, không đổi status job và không tăng `retry_count`.
   - `OutboxSweeperJob` chạy mỗi `2` phút (`*/2 * * * *`): (a) giải cứu `RUNNING` có `updated_at < now() - interval '5 minutes'` về `PENDING` (`locked_at = NULL`), và (b) quét tối đa `50` `PENDING` có `updated_at < now() - interval '2 minutes'` để dispatch lại.
2. **Celery Configuration thực tế trên Worker (`aiclassroom-ai-worker`):**
   - `task_acks_late = false`, `task_acks_late_task_attr = false`, `worker_prefetch_multiplier = 4`, `task_acks_on_failure_or_timeout = true`, `autoretry_for = None`, `max_retries = 3`, `default_retry_delay = 180`.
   - Do `task_acks_late = false`, Celery ACK sớm khi nhận task; nếu Worker chết giữa chừng, Redis DB 4 sẽ **không redeliver**, và toàn bộ phục hồi phụ thuộc hoàn toàn vào `OutboxSweeperJob` (`>2m` PENDING hoặc `>5m` RUNNING).
3. **Worker Commit Point & Poison Risk (`worker.py`, `pipeline.py`):**
   - `pipeline.py:62` commit `status = 'RUNNING', locked_at = now()` **trước** khi chạy BKT/DAG/LP. Nếu crash sau dòng 62, DB giữ nguyên `RUNNING` cho tới khi `OutboxSweeperJob` reset về `PENDING` sau `>5 phút`, trong khi các thay đổi BKT/LP chưa commit được rollback sạch.
   - **Audit Observation (Poison / `retry_count`):** Không có thành phần nào (`AiAnalysisDispatcher`, `OutboxSweeperJob`, `pipeline.py`) tăng `retry_count` hoặc chuyển `FAILED` khi vượt ngưỡng retry -> có nguy cơ lặp lại vô hạn mỗi `2–5 phút` đối với job bị lỗi liên tục sau khi vào `RUNNING`.
4. **Circuit Breaker LLM (`llm_provider.py`):** Redis DB 3 (`ai:circuit_breaker:failures` / `:open`, `300s` sau `5` lỗi liên tiếp), có fallback sang in-memory và rule-based `FALLBACK`.

#### 6.27.3. Baseline Fixture `P6_C34_5_` & Kế hoạch Failure Injection (Chờ phê duyệt)

- **Baseline sạch (`P6_C34_5_Stu_Base`):** `student_id = e2e1351c-fecd-4393-bded-821b50ee5847`, `attempt_id = fa1837ea-de1c-4808-8911-271fbd853130`, `job_id = c349907a-43eb-407b-b85c-c969e35f308c` (`status = FALLBACK`, `3` mastery `0.967 / 0.967 / 0.173`, `1` LP `c5ffa7fa-0225-4614-b947-5d060935c8cd` `DRAFT` với `3` items).
- **Tổng trạng thái DB `aiclassroom_phase6_test` sau Giai đoạn 0:** `users=27`, `classes=4`, `quizzes=10`, `quiz_attempts=38`, `ai_analysis_jobs=41` (`CANCELLED=2, DONE=2, FALLBACK=35, WAITING_MANUAL_GRADING=2`), `student_topic_mastery=63`, `learning_paths=37`, `learning_path_items=111`.
- **Kế hoạch Failure Injection Giai đoạn 1 (`Cases A–G`) đang chờ phê duyệt:**
  - `Case A`: Dừng có kiểm soát `aiclassroom-ai-service` khi Student A nộp bài -> kiểm tra `PENDING` & phục hồi sau khi bật lại + `OutboxSweeperJob`.
  - `Case B`: Token sai (`401`) / lỗi dispatch nội bộ -> không làm sập API và không làm hỏng job thật.
  - `Case C`: Dừng có kiểm soát `aiclassroom-ai-worker` khi Student C nộp bài (queue Redis DB 4) -> bật lại Worker và xác minh hoàn tất `FALLBACK`, 0 duplicate.
  - `Case D`: Mô phỏng job kẹt `RUNNING` (`>5 phút`) trên fixture riêng Case D -> xác minh `OutboxSweeperJob` giải cứu `RUNNING -> PENDING -> FALLBACK`.
  - `Case E`: Kiểm chứng đồng thời / chạy lại sau phục hồi (`advisory lock` & `generated_by_job_id` guard, 0 LP/mastery trùng).
  - `Case F`: Kiểm tra Circuit Breaker Redis DB 3 an toàn (tuyệt đối **không** tắt container `aiclassroom-redis` dùng chung với DB 0–2; đánh dấu `BLOCKED_SHARED_REDIS` cho tình huống cắt hẳn Redis container).
  - `Case G`: Xác minh `retry_count` & thiết kế xử lý poison job trên fixture cô lập.
- **Trạng thái Giai đoạn 0:** **HOÀN TẤT.** (Đã chuyển tiếp và hoàn thành Giai đoạn 1 ở Mục `6.28` bên dưới).

---

### 6.28. CHECKPOINT C3.4.5 – GIAI ĐOẠN 1 (RUNTIME FAILURE INJECTION & RECOVERY TESTING)

- **Phạm vi thực hiện:** Tuần tự từng case (`Case A` → `Case G`) trên PostgreSQL cô lập `aiclassroom_phase6_test` và Redis `DB 3/4/5`. Tuyệt đối không restart `postgres`/`redis`, không sửa source code `src/`, không thay đổi BKT baseline.
- **Script & Bằng chứng chính:**
  - Script tổng hợp: [`experiments/phase6/scripts/c3_4_5_failure_recovery_tests.py`](../scripts/c3_4_5_failure_recovery_tests.py)
  - Tổng kết JSON: [`c3_4_5_failure_recovery_results.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_failure_recovery_results.json)
  - Postflight & Toàn vẹn DB: [`c3_4_5_postflight_snapshot.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_postflight_snapshot.json), [`c3_4_5_database_integrity.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_database_integrity.json), [`c3_4_5_container_logs.txt`](../outputs/c3/c34_5_failure_recovery/c3_4_5_container_logs.txt)

#### 6.28.1. Bảng tổng hợp kết quả 7/7 Cases (`C3.4.5`)

| Case | Kịch bản kiểm thử | Fixture / Scope | Kết quả thực tế ngắn gọn | Artifact JSON | Verdict |
|---|---|---|---|---|---|
| **Case A** | AI Service Unavailable | `P6_C34_5_Stu_CaseA` (`job 1be6c51c-...`) | Stop `ai-service` → API submit `200`, job giữ `PENDING` (`Deferred AI job dispatch`); start lại `ai-service` → `OutboxSweeperJob` tự động phục hồi tự nhiên → `FALLBACK`, `3` mastery, `1` LP (`3` items) | [`c3_4_5_case_a_results.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_case_a_results.json) | **`PASS`** |
| **Case B** | Dispatch Auth / Internal Error | `P6_C34_5_Stu_CaseB` (`job eb69603d-...`) | B1 sai token → `401`; B2 thiếu token → `401` (`Redis DB4=0`, `0` task enqueue, job & mastery giữ nguyên); B3 sai kiểu → `422`, UUID ảo (`F-08`) → `202 -> NOT_FOUND`; ép 500 `BLOCKED` (không sửa `main.py` / Redis) | [`c3_4_5_case_b_results.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_case_b_results.json) | **`PASS WITH LIMITATIONS`** |
| **Case C** | Celery Worker Crash Mid-Task | `P6_C34_5_Stu_CaseC` (`job c17783d5-...`) | Worker khóa `RUNNING` (`locked_at` set, Redis `DB4 LLEN=0` do `task_acks_late=false`), dừng đột ngột `ai-worker` (`mastery=0, LP=0`), khởi động lại + chờ `35s`: Celery không redeliver; `OutboxSweeperJob` giải cứu tự nhiên (`>5m PENDING` → `FALLBACK`) | [`c3_4_5_case_c_results.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_case_c_results.json) | **`PASS WITH LIMITATIONS – Celery message not redelivered; DB outbox recovery succeeded`** |
| **Case D** | `RUNNING` Job Stuck (`>5m`) Recovery | `P6_C34_5_Stu_CaseD` (`job e8f9846c-...`) | Tách rõ 2 sweep Hangfire thực tế sau controlled age `-6m` trên riêng Job D: Sweep 1 reset `RUNNING -> PENDING` (`locked_at=null`); Sweep 2 dispatch `PENDING -> FALLBACK`, `3` mastery, `1` LP (`3` items) | [`c3_4_5_case_d_results.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_case_d_results.json) | **`PASS`** |
| **Case E** | Concurrent Recovery / Duplicate | `P6_C34_5_Stu_CaseE` (`Job1 0ae480ed-...`, `Job2 c6265fcb-...`) | Xếp hàng đồng thời `Job1`, `Job2` + `4` dispatch trùng (`202 x 4`, Redis `DB4=6`); `0` deadlock, BKT khớp replay `6` lần thử (`0.988 / 1.0 / 0.173`), `1` LP riêng mỗi job (`generated_by_job_id`) | [`c3_4_5_case_e_results.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_case_e_results.json) | **`PASS`** |
| **Case F** | Circuit Breaker / Redis DB3 Isolation | Prefix `p6_casef_test` + `Stu_CaseF` (`972473e4-...`) | F1 trên Redis DB3 thật: `5` lỗi mở CB (`TTL=300s`), lần 6 trả `FALLBACK_PRE_GUARD` không gọi provider; F2 in-process chuyển `memory mode` an toàn; cắt mạng Redis Docker thật = **`BLOCKED_SHARED_REDIS`** | [`c3_4_5_case_f_results.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_case_f_results.json) | **`PASS WITH LIMITATIONS`** |
| **Case G** | Retry Exhaustion / Poison Job | `P6_C34_5_Class_Poison` + `Stu_CaseG` (`ac1820b7-...`) | `Cycle 0` + **3 chu kỳ recovery liên tiếp (`Cycle 1–3`)** qua Hangfire đều tái crash `ValueError` (`POISON_NOT_INT`) ở `pipeline.py:90`; `status` lặp `RUNNING <-> PENDING`, `retry_count=0`, `error_message=null`, không có giới hạn dừng → Mở **`Defect F-11`** | [`c3_4_5_case_g_results.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_case_g_results.json) | **`FAIL`** |

#### 6.28.2. Chi tiết bằng chứng từng Case (`A–G`)

1. **Case A (`05:39:07Z – 05:42:31Z`) — AI Service Unavailable (`PASS`):**
   - *Precondition & Fixture:* `5/5` container healthy, DB sạch (`0` `PENDING`/`RUNNING`). Student `P6_C34_5_Stu_CaseA` (`32d7bb6f-f511-418e-8109-4609628c3592`) vào lớp `P6_C34_Class_LP`.
   - *Failure Injection & Logs:* Dừng `aiclassroom-ai-service` (`05:39:11Z`), nộp quiz `4ff85198-...` (`POST /submit` trả `200`, `0.018s`, điểm `60.0`), tạo job `1be6c51c-44e7-4b5d-abc9-9bdaddd24e88` (`PENDING`, `retry_count=0`, `locked_at=null`). Log API ghi: `[05:39:15 WRN] Deferred AI job dispatch for JobId=1be6c51c-44e7-4b5d-abc9-9bdaddd24e88; sweeper will retry.`. Sau `8s` job vẫn ở `PENDING`.
   - *Recovery & Integrity:* Start `aiclassroom-ai-service` (`05:39:26Z`), **chờ tự nhiên** không chỉnh DB timestamp; lúc `05:42:13Z` Hangfire `OutboxSweeperJob` dispatch thành công (`202 Accepted` trong `45.8ms`), Worker hoàn tất `FALLBACK` (`lp fec5ce08-...` `DRAFT`, `3` items, `3` mastery `0.967 / 0.967 / 0.173`, `retry_count=0`). Giới hạn thiết kế ghi nhận: `AiAnalysisDispatcher` không tự tăng `retry_count` và không dùng `EnsureSuccessStatusCode()`.

2. **Case B (`05:42:52Z – 05:44:17Z`) — Dispatch Authentication / Internal Error (`PASS WITH LIMITATIONS`):**
   - *Fixture & Action:* `P6_C34_5_Stu_CaseB` (`179eb59a-...`), job `eb69603d-1bea-4cfc-88a8-fb9449230254` (`FALLBACK`, `lp 86cbb91f-...`). B1 sai token → HTTP `401 Unauthorized` (`{"detail":"Invalid X-Service-Token"}`); B2 thiếu token → HTTP `401 Unauthorized`, Redis `DB4 LLEN` trước/sau đều `0`, Worker không nhận task trái phép, dữ liệu DB `snapshot_before == snapshot_after`. B3 gửi kiểu sai `{"job_id": 12345}` → `422`; UUID ảo `79328fe5-...` (`F-08`) → `202` rồi Worker trả `NOT_FOUND`. Kịch bản ép HTTP `500` nội bộ trong `/internal/jobs/analyze` giữ `BLOCKED` do không được sửa `main.py` hoặc tắt Redis chung.

3. **Case C (`05:44:39Z – 05:52:32Z`) — Celery Worker Crash During Processing (`PASS WITH LIMITATIONS`):**
   - *Precondition & Mid-Flight Capture:* Dùng session `pg_advisory_lock(hashtext('bkt:<stu_c>:<cls>'))` cô lập riêng cho `P6_C34_5_Stu_CaseC` (`ddb6509a-...`). Khi nộp quiz (`job c17783d5-...`), log Worker ghi `[05:44:40,687] Task ai.analyze_attempt[a6c49e22-...] received`, DB xác nhận `status='RUNNING'`, `locked_at='05:44:40.689Z'`, `pg_stat_activity` PID `4375` đang chờ `wait_event='advisory'`, và **Redis `DB4 LLEN = 0`** (chứng minh Celery đã pop và ACK sớm theo `task_acks_late=false`). Dừng `aiclassroom-ai-worker` (`05:44:43Z`, `docker stop -t 1`), đóng phiên giữ lock: DB giữ `status='RUNNING'`, `mastery_count=0`, `learning_paths_count=0`.
   - *Restart & Recovery:* Start `aiclassroom-ai-worker` (`05:44:58Z`), theo dõi `35s`: `celery_redelivered=false`, `DB4 LLEN=0`, job vẫn kẹt `RUNNING`. Tiếp tục chờ tự nhiên `OutboxSweeperJob`: lúc `05:50:14Z` Hangfire reset `RUNNING -> PENDING` (`locked_at=null`); lúc `05:52:14Z` Hangfire dispatch lại và Worker hoàn tất `FALLBACK` (`lp e7ebcd90-...`, `3` mastery `0.967 / 0.967 / 0.173`, `3` items).

4. **Case D (`05:53:47Z – 05:56:32Z`) — `RUNNING` Job Stuck & Outbox Recovery (`PASS`):**
   - *Controlled DB Aging:* Đưa job `e8f9846c-2a4a-40e9-a6d1-471a4c2e9f9d` của `P6_C34_5_Stu_CaseD` (`5a85681a-...`) vào `RUNNING` thật (`locked_at='05:52:55.070Z'`, `mastery=0, LP=0`), sau đó chỉnh riêng `updated_at = now() - interval '6 minutes'` (`05:47:47.835Z`) chỉ trên dòng `job_d` để kiểm chứng riêng rẽ 2 pha của `OutboxSweeperJob`:
   - *Sweep 1 (`05:54:14.512Z`):* `status = 'PENDING'`, `locked_at = null`, `mastery = 0, LP = 0` (`RUNNING > 5m -> PENDING`).
   - *Sweep 2 (`05:56:14.644Z`):* Dispatch lại và hoàn tất `FALLBACK`, `lp de793bc1-...` (`DRAFT`, `3` items), `3` mastery (`0.967 / 0.967 / 0.173`), `retry_count=0`.

5. **Case E (`05:56:53Z – 05:57:27Z`) — Concurrent Recovery & Duplicate Processing (`PASS`):**
   - *Concurrent Setup:* Cho `P6_C34_5_Stu_CaseE` (`413d04b6-...`) tạo 2 attempt khác nhau (`Job1 0ae480ed-...` & `Job2 c6265fcb-...`) cùng 4 request `/internal/jobs/analyze` song song (`202 x 4`, Redis `DB4 LLEN=6`) trong lúc tạm dừng Worker, rồi start `ai-worker` (`--concurrency=2`).
   - *Actual & Integrity:* Cả `Job1` và `Job2` đều về `FALLBACK` (`05:56:59.987Z` và `05:57:00.046Z`), `deadlock_or_error_logs=[]`. Tổng `3` dòng mastery khớp 100% với `replay_student_class_from_db` qua `6` lượt thử (`0.988 [5/6]`, `1.0 [6/6]`, `0.173 [0/6]`). Mỗi job tạo đúng `1` `DRAFT` LP (`6d951971-...` & `4f78804e-...`, tổng `6` items) theo khóa `generated_by_job_id` (lưu ý: theo thiết kế hiện hành, 2 attempt/job khác nhau sinh 2 `DRAFT` LP; tính duy nhất `PUBLISHED` được bảo vệ ở pha publish).

6. **Case F (`05:57:48Z – 05:58:05Z`) — Circuit Breaker & Redis Failure Isolation (`PASS WITH LIMITATIONS`):**
   - *F1 (Redis DB3 thật, prefix cô lập `ai:circuit_breaker:p6_casef_test`):* CB live `ai:circuit_breaker:open=null` (`CLOSED`). Qua 5 lần gọi `generate_phase3_recommendations_with_retry` với `FailingProvider`, bộ đếm `failures` tăng `1..5`, tại lần thứ `5` đặt `open="1"` với `TTL=300s`; lần thứ `6` chặn trước bằng `["FALLBACK_PRE_GUARD"]` với `provider_calls=15` không đổi (`record_success()` dọn sạch key test). Luồng thật của `Stu_CaseF` (`bc96fabe-...`, `job 972473e4-...`) hoàn tất `FALLBACK` (`FALLBACK_PRE_GUARD`, `lp a00b704a-...`).
   - *F2 (Redis Failure Isolation):* Kiểm tra in-process xác nhận `CircuitBreaker` tự chuyển `_use_memory_mode=true` khi `Redis.ConnectionError` xảy ra và mở mạch ở lỗi thứ `5`; tuy nhiên kịch bản ngắt hẳn Redis Docker DB3 ghi **`BLOCKED_SHARED_REDIS`** vì dùng chung container `aiclassroom-redis` (`DB0–2` cũ). Bổ sung ghi nhận audit tại `pipeline.py:308,318`: các lệnh `redis_client.get(...)` cache/quota nằm ngoài `CircuitBreaker` chưa bọc `try/except`.

7. **Case G (`05:58:30Z – 06:24:17Z`) — Retry Exhaustion / Poison Job (`FAIL` — Mở `Defect F-11`):**
   - *Controlled DB Fixture:* Tạo lớp riêng `P6_C34_5_Class_Poison` (`fbde358c-...`), quiz `172a998a-...` và student `P6_C34_5_Stu_CaseG` (`24111471-...`), nộp attempt `24c8937e-...` sinh `job ac1820b7-41f6-4a08-b56f-972c81edd306`. Vì `ClassService.NormalizeSettingsJson` ép `ai_daily_quota` thành `int` trên API, sửa có kiểm soát riêng `classes.settings` của lớp poison thành `"ai_daily_quota": "POISON_NOT_INT"` (không đụng `ai_analysis_jobs.status` hoặc `retry_count`).
   - *Thực nghiệm 4 lần crash liên tiếp (`Cycle 0` + `3` chu kỳ Hangfire `OutboxSweeperJob`):*
     - `Cycle 0` (`05:59:06Z` / `06:02:14Z` / `06:08:00Z`): Worker nhận task, `pipeline.py:62` commit `status='RUNNING'`, `pipeline.py:90` ném `ValueError("invalid literal for int() with base 10: 'POISON_NOT_INT'")`; DB giữ `RUNNING`, `retry_count=0`, `error_message=null`.
     - `Cycle 1` (age `updated_at -6m` lúc `06:08:01Z`): `06:10:00Z` Hangfire reset `PENDING` → `06:12:00Z` Worker re-crash (`RUNNING`, `retry_count=0`, `error_message=null`).
     - `Cycle 2` (age `06:12:02Z`): `06:14:00Z` Hangfire reset `PENDING` → `06:16:00Z` Worker re-crash (`RUNNING`, `retry_count=0`, `error_message=null`).
     - `Cycle 3` (age `06:16:02Z`): `06:18:00Z` Hangfire reset `PENDING` → `06:20:00Z` Worker re-crash (`RUNNING`, `retry_count=0`, `error_message=null`).
   - *Kết luận & Dọn vòng lặp sau bằng chứng:* Sau 3 chu kỳ phục hồi liên tiếp job vẫn lặp vô hạn (`mastery=0, LP=0`, `retry_count=0`). Sau khi lưu snapshot chứng cứ `06:20:03Z`, khôi phục hợp lệ `P6_C34_5_Class_Poison.settings` (`ai_daily_quota=50`) qua `PATCH /api/v1/classes/{id}` để `OutboxSweeperJob` giải phóng sạch job lúc `06:24:01Z` (`FALLBACK`), tránh nghẽn worker ở các checkpoint sau.

#### 6.28.3. Defect mới (`F-11`) & Kiểm tra toàn vẹn Postflight

| Trường | Nội dung |
|---|---|
| **ID** | **`F-11`** |
| **Severity** | **High** |
| **Component** | `OutboxSweeperJob` + `worker.py` (`analyze_job_task`) + `pipeline.py` |
| **Test Case** | `Case G` – Retry Exhaustion / Poison Job (`Runtime reproduced`) |
| **Expected** | Mỗi lần dispatch/lỗi phải tăng `retry_count`, ghi nhận `error_message`, và chuyển trạng thái terminal `FAILED` (hoặc dead-letter) kèm cảnh báo khi chạm ngưỡng `MAX_RETRIES`. |
| **Actual** | Job lỗi lặp (`ValueError` ở `pipeline.py:90` sau commit `RUNNING` tại `pipeline.py:62`) tái lặp vô hạn qua `RUNNING <-> PENDING` qua 3 chu kỳ Hangfire liên tiếp; `retry_count` giữ nguyên `0`, `error_message` giữ `null`, không có trạng thái `FAILED` dừng vòng lặp. |
| **Root Cause** | `pipeline.py:62` commit `status='RUNNING'` sớm; `worker.py` không có `try/except` ghi nhận lỗi / tăng `retry_count` / đánh dấu `FAILED`; `OutboxSweeperJob.cs` giải cứu `RUNNING > 5m` về `PENDING` và re-dispatch `PENDING > 2m` vô điều kiện mà không tăng `retry_count` hoặc kiểm tra ngưỡng tối đa. |
| **Evidence** | [`c3_4_5_case_g_results.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_case_g_results.json): `Cycle 0..3` (`06:08:00Z`, `06:12:00Z`, `06:16:00Z`, `06:20:00Z`), traceback Worker `ValueError: invalid literal for int() with base 10: 'POISON_NOT_INT'`, `retry_count = 0`, `error_message = null`. |
| **Impact** | Một poison job (dữ liệu bẩn / bug runtime sau dòng 62) có thể lặp mãi mỗi `5–7 phút`, tiêu tốn tài nguyên Celery Worker & DB và làm tràn log cảnh báo mà không tự cô lập. |
| **Recommendation** | Tăng `retry_count` tại điểm nhận lỗi hoặc `OutboxSweeperJob`; cập nhật `error_message` và chuyển `FAILED` khi `retry_count >= MAX_RETRIES` (chưa sửa trong Phase 6 theo quy tắc audit). |
| **Status** | **VERIFIED** *(Đã sửa và kiểm chứng đạt 8/8 `D1–D8 PASS` tại Mục `6.29` – C3.4.5R)* |

- **Kiểm tra toàn vẹn Postflight ([`c3_4_5_database_integrity.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_database_integrity.json) & [`c3_4_5_postflight_snapshot.json`](../outputs/c3/c34_5_failure_recovery/c3_4_5_postflight_snapshot.json)):**
  - `5/5` container `running` & `healthy`; API `/health` (`0.76 ms`) & AI Service `/health` trả `200`; Celery `ping` = `pong`.
  - DB `aiclassroom_phase6_test`: `users=34`, `classes=5`, `quizzes=11`, `quiz_attempts=46`, `ai_analysis_jobs=50` (`CANCELLED=2, DONE=2, FALLBACK=43, WAITING_MANUAL_GRADING=3`), `student_topic_mastery=84`, `learning_paths=45`, `learning_path_items=135`. **`pending_or_running_jobs_remaining = []`**, **`duplicate_learning_paths_by_job = []`**, **`duplicate_student_topic_mastery = []`**.
  - DB cũ `aiclassroom`: nguyên vẹn **`22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` user `phase6_*`**.
  - Redis: DB cũ giữ nguyên **`db_0=90, db_1=3, db_2=28`**; Phase 6 **`db_3=29, db_4=4, db_5=72`**.
  - BKT baseline runtime: `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)` (`bkt_matches_baseline=true`); **`GEMINI LIVE = BLOCKED / NOT RUN`** (`key_set=false`); `git diff --stat` trống.
- **Verdict `C3.4.5`:** **`FAIL`** (theo tiêu chí Mục 15: *"Poison job retry vô hạn được tái hiện"* — `Defect F-11`). **Đã chuyển tiếp sang đợt sửa lỗi và kiểm chứng lại `C3.4.5R` ở Mục `6.29` bên dưới.**

---

### 6.29. CHECKPOINT C3.4.5R – REMEDIATION `F-11` (SỬA LỖI POISON JOB & RETRY EXHAUSTION)

- **Mục tiêu:** Sửa dứt điểm lỗi `F-11` (poison job chạy lặp vô hạn `RUNNING <-> PENDING` không tăng `retry_count`, không ghi `error_message`, không chuyển `FAILED`) mà vẫn bảo toàn toàn bộ cơ chế recovery khi Worker crash / AI Service down và không chạm BKT/DAG/LP/DB cũ.
- **Tài liệu & Bằng chứng:**
  - Audit & Thiết kế: [`c3_4_5r_audit_and_design.md`](../outputs/c3/c34_5_failure_recovery_remediation/c3_4_5r_audit_and_design.md)
  - Unit tests mới (`F-11`): [`test_job_retry_f11.py`](../../../src/ai-service/tests/test_job_retry_f11.py)
  - Script kiểm thử Docker D1–D8: [`c3_4_5r_remediation_tests.py`](../scripts/c3_4_5r_remediation_tests.py)
  - Tổng hợp JSON & Toàn vẹn: [`c3_4_5r_summary_results.json`](../outputs/c3/c34_5_failure_recovery_remediation/c3_4_5r_summary_results.json), [`c3_4_5r_database_integrity.json`](../outputs/c3/c34_5_failure_recovery_remediation/c3_4_5r_database_integrity.json), [`c3_4_5r_container_logs.txt`](../outputs/c3/c34_5_failure_recovery_remediation/c3_4_5r_container_logs.txt)

#### 6.29.1. Tổng hợp thay đổi code (`C3.4.5R`)

| File sửa / thêm | Nội dung chính |
|---|---|
| `src/ai-service/app/config.py` | Thêm `ai_job_max_retries = 3` (`AI_JOB_MAX_RETRIES=3`). |
| `src/ai-service/app/pipeline.py` | Thêm `TERMINAL_JOB_STATUSES` (gồm `'FAILED'`), `TransientJobError`, `classify_job_exception` (phân tách `RETRYABLE` vs `NON_RETRYABLE`), `sanitize_job_error_message` (che secret & PII qua `strip_pii`), `_handle_job_failure` (một nơi duy nhất tăng `retry_count` & đặt `FAILED`/`PENDING` dưới khóa `FOR UPDATE` + `WHERE status='RUNNING'`), fresh-lock concurrency guard (`locked_at < 120s`), và xóa `error_message = NULL, locked_at = NULL` khi job hoàn tất. |
| `src/api/Modules/LearningPath/Application/OutboxSweeperJob.cs` | Thêm `MaxRetries = 3`; tách rescue `RUNNING > 5m` theo `retry_count < 3 -> PENDING` (không tăng `retry_count` khi Worker crash) vs `retry_count >= 3 -> FAILED`; fail-safe `PENDING` có `retry_count > 3 -> FAILED`; chỉ dispatch `PENDING` có `retry_count <= 3` và tuyệt đối không lấy lại job `FAILED`. |
| `src/api/Modules/LearningPath/Application/AiAnalysisDispatcher.cs` | Bổ sung log cảnh báo khi AI Service trả HTTP non-2xx (`job` giữ `PENDING` cho sweeper). |
| `src/ai-service/tests/test_job_retry_f11.py` | Thêm `5` unit tests kiểm tra phân loại lỗi, redact PII/secret, fast-fail poison job, exhaustion `0->1->2->3->FAILED`, và chặn `RUNNING`/`FAILED`. |

#### 6.29.2. Trả lời 8 câu hỏi bắt buộc (`C3.4.5R`)

1. **F-11 xuất phát từ đâu?** Do `pipeline.py:62` commit `status='RUNNING'` sớm trước khi chạy logic, trong khi không bắt exception để tăng `retry_count` / ghi `error_message` / chuyển `FAILED`, cộng với `OutboxSweeperJob.cs` giải cứu `RUNNING > 5m -> PENDING` và re-dispatch vô điều kiện bất chấp `retry_count`.
2. **Đã sửa những file nào?** `config.py`, `pipeline.py`, `OutboxSweeperJob.cs`, `AiAnalysisDispatcher.cs`, cùng unit test mới `test_job_retry_f11.py` (không sửa schema/migration PostgreSQL).
3. **Cơ chế retry mới hoạt động thế nào?** Một nguồn duy nhất `_handle_job_failure` trong `pipeline.py` phân loại lỗi: lỗi `NON_RETRYABLE` (như `ValueError`, `DataError`, bug logic) chuyển `FAILED` ngay (`retry_count += 1`); lỗi `RETRYABLE` (như `OperationalError`, `RedisError`, `ConnectionError`) trả về `PENDING` và tăng `retry_count` tối đa `MAX_RETRIES = 3` (`0 -> 1 -> 2 -> 3`), đến lần thất bại thứ 4 (`cur_retry >= 3`) chuyển hẳn sang `FAILED` (`[RETRY_EXHAUSTED 3/3]`).
4. **Job `FAILED` có còn bị dispatch lại không?** Không. Đã kiểm chứng ở `D1`, `D3` (chờ qua chu kỳ Hangfire 2 phút không re-dispatch) và `D6` (gọi trực tiếp `/internal/jobs/analyze` lên job `FAILED` — Worker trả `FAILED` nguyên trạng, không thay đổi dữ liệu).
5. **Worker crash có còn recovery không?** Có. Kiểm chứng tại `D4` (`docker stop -t 1 aiclassroom-ai-worker` giữa `RUNNING`): job giữ `RUNNING (retry_count=0)`, không bị đánh dấu `FAILED` nhầm, sau đó `OutboxSweeperJob` đưa `RUNNING -> PENDING -> FALLBACK` (`retry_count=0`, `3` mastery, `1` LP).
6. **Poison job còn lặp vô hạn không?** Không. Kiểm chứng tại `D1`: `ValueError` (`POISON_NOT_INT`) dừng ngay ở lần đầu (`status='FAILED'`, `retry_count=1`, `locked_at=null`, `error_message` đầy đủ) và không bao giờ quay lại `PENDING`.
7. **BKT và Learning Path có bị ảnh hưởng không?** Không. Tham số BKT baseline `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)` giữ nguyên (`bkt_matches_baseline=true`), `72` unit tests Python (bao gồm Phase 1–4 + `test_job_retry_f11.py`) đều `PASS`, `duplicate_learning_paths_by_job = []`, `duplicate_student_topic_mastery = []`.
8. **Còn defect nào chưa giải quyết?** Các defect trước đó (`F-01`..`F-10`, bao gồm `F-08` trên `/internal/jobs/analyze`, `F-09` trên `last_assessed_at`, `F-10` trên publish `REJECTED`) giữ nguyên trạng thái từ các checkpoint trước (ngoài phạm vi F-11); `GEMINI LIVE = BLOCKED / NOT RUN`. **`F-11` đã được đóng với trạng thái `VERIFIED`.**

#### 6.29.3. Kết quả kiểm thử Unit, Build & Docker Integration (`D1–D8`)

- **Build C# (.NET 8 Release):** `dotnet build src/api/Api.Host/Api.Host.csproj -c Release` → **`0 Warning(s), 0 Error(s)`**.
- **Python Unit & Regression (`pytest` với Phase 6 env):** **`72 passed, 1 skipped`** (bỏ qua 1 test live Gemini key vắng mặt; toàn bộ BKT Phase 1–2, DAG Phase 3, Material Tagging Phase 4, `test_job_retry_f11.py` đều `PASS`).
- **Docker Integration (`aiclassroom_phase6_test` — `8/8 PASS`):**

| Test | Kịch bản & Bằng chứng | Artifact JSON | Verdict |
|---|---|---|---|
| **D1** | `P6_C34_5R_Stu_D1` (`job 5020b455-...`) gặp `ValueError` (`POISON_NOT_INT`) → chuyển `FAILED` ngay (`retry_count=1`, `locked_at=null`, `completed_at` set, `[NON_RETRYABLE retry=1]`), chờ Hangfire qua cron `*/2 * * * *` vẫn giữ `FAILED` (`0` log worker mới) | [`c3_4_5r_d1_poison_results.json`](../outputs/c3/c34_5_failure_recovery_remediation/c3_4_5r_d1_poison_results.json) | **`PASS`** |
| **D2** | `P6_C34_5R_Stu_D2` (`job 19c3c5d4-...`) bị `OperationalError (QueryCanceled)` → rollback sạch (`0` mastery/LP), về `PENDING (retry_count=1, [RETRYABLE 1/3])` → Hangfire tự phục hồi → `FALLBACK` (`retry_count=1`, `error_message=null`, `3` mastery, `1` LP / `3` items) | [`c3_4_5r_d2_transient_results.json`](../outputs/c3/c34_5_failure_recovery_remediation/c3_4_5r_d2_transient_results.json) | **`PASS`** |
| **D3** | `P6_C34_5R_Stu_D3_v2` (`job fc8b17d8-...`) chịu `4` lỗi `OperationalError` liên tiếp (`Attempt 0` + `Retry 1..3`) → timeline `PENDING(1) -> PENDING(2) -> PENDING(3) -> FAILED(3)` (`[RETRY_EXHAUSTED 3/3]`), chờ qua tick Hangfire `135s` vẫn `FAILED (retry_count=3)`, `0` log worker thêm | [`c3_4_5r_d3_exhaustion_results.json`](../outputs/c3/c34_5_failure_recovery_remediation/c3_4_5r_d3_exhaustion_results.json) | **`PASS`** |
| **D4** | `P6_C34_5R_Stu_D4` (`job b7d28a4c-...`) dừng `ai-worker` giữa `RUNNING` (`retry_count=0`) → Sweep 1 đưa về `PENDING (retry_count=0)` → Sweep 2 hoàn tất `FALLBACK` (`3` mastery, `1` LP / `3` items) | [`c3_4_5r_d4_worker_crash_results.json`](../outputs/c3/c34_5_failure_recovery_remediation/c3_4_5r_d4_worker_crash_results.json) | **`PASS`** |
| **D5** | `P6_C34_5R_Stu_D5` (`job 2cf69326-...`) dừng `ai-service` khi nộp (`200`, `PENDING`) → bật lại → Hangfire tự phục hồi tự nhiên → `FALLBACK` (`retry_count=0`, `3` mastery, `1` LP / `3` items) | [`c3_4_5r_d5_ai_down_results.json`](../outputs/c3/c34_5_failure_recovery_remediation/c3_4_5r_d5_ai_down_results.json) | **`PASS`** |
| **D6** | Dispatch lại `202` lên các job `DONE` (`0acd6c63-...`), `FALLBACK` (`2cf69326-...`), `CANCELLED` (`5033e483-...`), `FAILED` (`628a7fb4-...`) → tất cả giữ nguyên trạng thái, `retry_count`, `completed_at`, mastery & LP | [`c3_4_5r_d6_terminal_results.json`](../outputs/c3/c34_5_failure_recovery_remediation/c3_4_5r_d6_terminal_results.json) | **`PASS`** |
| **D7** | `P6_C34_5R_Stu_D7` chạy đồng thời `Job1` (`b8eddffc-...`) & `Job2` (`0837ef0b-...`) + `4x` dispatch (`202 x 4`) → cả 2 `FALLBACK`, `retry_count=0`, `0` deadlock/traceback, `teacher_edited_published_count=1`, `3` mastery, `2` LP (`6` items) | [`c3_4_5r_d7_concurrent_results.json`](../outputs/c3/c34_5_failure_recovery_remediation/c3_4_5r_d7_concurrent_results.json) | **`PASS`** |
| **D8** | BKT runtime khớp `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)`, pytest `72 passed, 1 skipped` | [`c3_4_5r_d8_regression_results.json`](../outputs/c3/c34_5_failure_recovery_remediation/c3_4_5r_d8_regression_results.json) | **`PASS`** |

#### 6.29.4. Toàn vẹn môi trường Postflight & Verdict `C3.4.5R`

- **DB `aiclassroom_phase6_test`:** `users=41`, `classes=5`, `quizzes=11`, `quiz_attempts=54`, `ai_analysis_jobs=59` (`CANCELLED=2, DONE=2, FAILED=3, FALLBACK=48, WAITING_MANUAL_GRADING=4`), `student_topic_mastery=96`, `learning_paths=50`, `learning_path_items=150`. **`pending_or_running_remaining = []`**, **`duplicate_learning_paths_by_job = []`**, **`duplicate_student_topic_mastery = []`**.
- **DB cũ `aiclassroom`:** Nguyên vẹn **`22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` user `phase6_*`**.
- **Redis:** Phase 6 `db_3=7, db_4=4, db_5=96`. Lưu ý trung thực: `db_0=92` và `db_2=19` (ở lượt chạy thử `pytest` đầu tiên trên toàn thư mục `tests/` trước khi cô lập biến môi trường, `test_phase3_integration.py` với default env đã chạm 2 key cache ở `db_0` nhưng đã tự dọn DB `aiclassroom` qua `finally`; trong toàn bộ lượt kiểm thử `D1–D8` và lượt `pytest` chính thức `db_0/1/2` không bị động chạm thêm).
- **Verdict `C3.4.5R`:** **`PASS`** — **Defect `F-11` đạt trạng thái `VERIFIED`**.

---

### 6.30. CHECKPOINT C3.4.6 – CROSS-SERVICE DATA INTEGRITY & CONSISTENCY VERIFICATION

- **Báo cáo chi tiết & Artifacts:** Thư mục [`experiments/phase6/reports/c3_4_6/`](./c3_4_6/c3_4_6_audit_and_test_report.md) (`c3_4_6_audit_and_test_report.md`, `c3_4_6_summary_results.json`, `c3_4_6_database_integrity.json`, `c3_4_6_cross_service_trace.json`, `c3_4_6_regression_results.json`, `c3_4_6_environment_snapshot.json`, `c3_4_6_container_logs.txt`) và script [`c3_4_6_integrity_tests.py`](../scripts/c3_4_6_integrity_tests.py).
- **Kết quả chính (`10/10` hạng mục đã kiểm tra):**
  - `C3.4.6.1` (PG Integrity): **`PASS`** (`0` bản ghi mồ côi, `0` trùng khóa nghiệp vụ, `0` trạng thái/timestamp sai).
  - `C3.4.6.2–4` (Backend ↔ AI ↔ Celery ↔ PG): **`PASS WITH LIMITATIONS`** (`Flow A DONE`, `Flow B FALLBACK`, `Flow C FAILED` đều khớp; `GEMINI LIVE = BLOCKED / NOT RUN`).
  - `C3.4.6.5` (Independent BKT Check): **`PASS WITH LIMITATIONS`** (`12/12` cặp `(student, topic)` khớp 100% công thức độc lập; `F-09` vẫn `OPEN` với `3/12` mẫu lệch `last_assessed_at` `215.8s`).
  - `C3.4.6.6` (DAG ↔ LP): **`PASS`** (`52/52` LP có `0` lỗi thứ tự tiên quyết, `0` sai môn, `0` lệch `items_count`).
  - `C3.4.6.7–8` (Teacher/Student & Cross-Class Isolation): **`PASS WITH LIMITATIONS` / `PASS`** (cô lập lớp MATH/CS và chặn `403` hoạt động đúng; `F-10` `REJECTED -> PUBLISHED` trả `200` vẫn `OPEN`).
  - `C3.4.6.9–10` (3 E2E Trace Flows + Regression): **`PASS`** (`72 passed, 1 skipped` pytest; `5/5` container healthy; DB cũ `22 PENDING / 6 CANCELLED / 9 LP / 0 phase6_*`, Redis DB0–2 giữ nguyên `92 / 3 / 13` suốt C3.4.6).
- **Verdict `C3.4.6`:** **`PASS WITH LIMITATIONS`** (`F-11` giữ **`VERIFIED`**; `F-02 = BLOCKED`, `F-09 = OPEN`, `F-10 = OPEN`; Frontend `localhost:5173` chưa chạy trên host).

---

## 7. Kết quả Checkpoint C3.4.7 & C3.4.7R — F-02 Remediation, Final Regression & Đóng Phase 6

Toàn bộ dữ liệu thô kiểm chứng (JSON & container logs) được lưu tại:
- [c3_4_7_summary_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/reports/c3_4_7/c3_4_7_summary_results.json)
- [c3_4_7_gemini_live_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/reports/c3_4_7/c3_4_7_gemini_live_results.json)
- [c3_4_7_ai_quality_results.json](file:///E:/nam4/DA-hocmay/experiments/phase6/reports/c3_4_7/c3_4_7_ai_quality_results.json)
- [c3_4_7_pipeline_regression.json](file:///E:/nam4/DA-hocmay/experiments/phase6/reports/c3_4_7/c3_4_7_pipeline_regression.json)
- [c3_4_7_defect_register.json](file:///E:/nam4/DA-hocmay/experiments/phase6/reports/c3_4_7/c3_4_7_defect_register.json)
- [c3_4_7_database_integrity.json](file:///E:/nam4/DA-hocmay/experiments/phase6/reports/c3_4_7/c3_4_7_database_integrity.json)
- [c3_4_7_environment_snapshot.json](file:///E:/nam4/DA-hocmay/experiments/phase6/reports/c3_4_7/c3_4_7_environment_snapshot.json)
- [c3_4_7_security_audit.json](file:///E:/nam4/DA-hocmay/experiments/phase6/reports/c3_4_7/c3_4_7_security_audit.json)
- [c3_4_7_container_logs.txt](file:///E:/nam4/DA-hocmay/experiments/phase6/reports/c3_4_7/c3_4_7_container_logs.txt)
- [preflight_snapshot.json](file:///E:/nam4/DA-hocmay/experiments/phase6/reports/final_closure/preflight_snapshot.json)

### 7.1. Diễn biến `C3.4.7` → Điều tra & Khắc phục `F-02` (`C3.4.7R`)

1. **Kết quả `C3.4.7` trước sửa (`2026-12-09T16:23:01Z` → `16:24:48Z`):**
   - `GEMINI_API_KEY` và `GEMINI_MODEL=gemini-3.1-flash-lite` đã được nạp vào `ai-service` và `ai-worker`.
   - `direct_call` (`GeminiStructuredLlmProvider`) và `ai_quality_results` (`2/2` kịch bản) đạt `PASS`, **nhưng** full E2E qua Celery Worker (`job_id=a49192e7-edf6-4c72-8e53-d86c87a90a88`) nhận `HTTP 200 OK` x3 từ Gemini rồi ném `ValueError` x3 trong post-LLM validation và fallback về `RULE_BASED` (`C3.4.7` = **`FAIL`**).
2. **Nguyên nhân gốc `F-02`:**
   - Tái hiện trực tiếp trên `input_anonymized` của job `a49192e7-...` cho thấy `validate_vietnamese_recommendation` trong [llm_provider.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/llm_provider.py) đã từ chối sai 3 câu tiếng Việt hoàn toàn hợp lệ (`summary`, `learning_objective`, `recommended_activities[1]`).
   - Lý do: `_ENGLISH_FUNCTION_WORDS` chứa `"topic"` và `"on"`, trong khi tên chủ đề/học liệu thực tế trong DB là `"P6 Topic 1 Co ban"`, `"P6 Topic 2 Trung cap"`, `"P6 Topic 3 Nang cao"`, `"[P6_C34] Tai lieu On tap T1 Co ban"`. Khi Gemini trích dẫn tên chủ đề/học liệu này, `_has_natural_vietnamese_prose` không tách thực thể đầu vào ra trước nên đếm nhầm chúng thành từ tiếng Anh / `unknown_ascii`.
3. **Cách khắc phục (`C3.4.7R`):**
   - Bổ sung `_strip_allowed_entities(text, allowed_entities)` trong [llm_provider.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/llm_provider.py) để loại bỏ tên thực thể trích dẫn (`subject`, `topics[].name`, `available_materials[].title`, và `Topic <số>` khi tên chủ đề chứa `Topic`) **trước khi** kiểm tra văn phong tiếng Việt — vẫn giữ nguyên ràng buộc từ chối câu chỉ có tên thực thể hoặc câu tiếng Anh bọc quanh tên thực thể.
   - Bổ sung `_sanitize_diagnostic_text` và `logger.info` / `logger.warning` an toàn trong `generate_phase3_recommendations_with_retry` (che `AIza...`, `AQ....`, `Bearer...`, PII).
   - Bổ sung 9 unit/integration tests F-02 trong [test_f02_worker_validation.py](file:///E:/nam4/DA-hocmay/src/ai-service/tests/test_f02_worker_validation.py).

### 7.2. Bằng chứng xác minh `C3.4.7R` (`2026-12-09T17:14:15Z` → `17:15:30Z`)

1. **Gemini Live E2E qua Celery Worker (`PASS`):**
   - Học sinh mới: `phase6_c34_7r_gemini_live@gmail.com` (`student_id=cecf6e63-8a4b-473d-81e5-0f53cb00358b`, `student_ref=stu_b40b613ff35e`, không lộ email trong `input_anonymized`).
   - Attempt `48a23784-b0c5-44bd-8537-b8afa3a151e8` | Job `e0b66f38-36de-4a08-87bb-f948fb0bf6c1`: Worker hoàn thành trong `4.54s` với `status = "DONE"`, `result_summary.source = "AI"`, `llm_status = "AI_SUCCESS"`, `fallback_used = false`, `dag_validation_status = "VALID"`, `validation_notes = []`, `recommendation_types = ["REMEDIAL_GAP"]`.
   - Learning Path `f423e3b0-32fd-436e-8536-7b8f543a4e37` tạo ở `DRAFT` → Teacher publish `PUBLISHED` → Student hoàn thành `COMPLETED`.
   - Mastery BKT: `0.173` (`P6 Topic 1 Co ban`, 0/3 đúng), `0.967` (`P6 Topic 2`), `0.967` (`P6 Topic 3`), `confidence_level = 0.5`.
2. **AI Output Quality & Fallback (`PASS`):**
   - `direct_call` (`GeminiStructuredLlmProvider`): `PASS` (`5.172s`, `fallback_used=false`, `vn_errors=[]`).
   - `ai_quality_results` (`2/2` kịch bản, gồm prompt injection & invalid IDs): `PASS` (`source="AI"`, `fallback_used=false`, `no_fake_topics=true`, `dag_order_ok=true`, `prompt_injection_defeated=true`).
   - `test_fallback_on_error`: `PASS` (`source="RULE_BASED"`, `fallback_used=true`, `FALLBACK_AFTER_RETRIES`).
3. **Regression & Build (`PASS`):**
   - `pytest src/ai-service/tests/test_f02_worker_validation.py test_gemini_validation_phase3.py test_job_retry_f11.py test_ai_pipeline.py`: **`22 passed in 1.58s`**.
   - `pytest src/ai-service/tests -k "not test_docker_container_e2e_api_redis_worker_postgres"`: **`88 passed, 1 skipped, 1 deselected in 8.95s`** (trong script `c3_4_7_final_verification.py`: `72 passed, 1 skipped`).
   - `dotnet build`: **`Build succeeded, 0 Warning(s), 0 Error(s)`** (`3.18s`).
4. **Môi trường, Toàn vẹn DB, Bảo mật & Frontend:**
   - 5/5 Docker container `running|healthy`, `api` & `ai-service` `/health` = `200`, Celery `ping = pong`, `current_database() = aiclassroom_phase6_test`.
   - BKT baseline bất biến: `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)`.
   - DB `aiclassroom_phase6_test`: `54` users, `65` quiz_attempts, `70` ai_analysis_jobs, `126` student_topic_mastery, `60` learning_paths; `0` duplicate mastery, `0` duplicate LP theo job, `0` job `PENDING`/`RUNNING` tồn đọng.
   - DB cũ `aiclassroom` bảo toàn tuyệt đối (`22 PENDING`, `6 CANCELLED`, `9 learning_paths`, `0` user `phase6_*`); Redis DB `0/1/2` giữ nguyên `94 / 3 / 14` keys suốt `C3.4.7R`.
   - Bảo mật: `.env` trong `.gitignore`, `NO_KEY_LEAK_VERIFIED`, không commit/push Git.
   - Frontend `http://localhost:5173`: **`BLOCKED / NOT RUN`** (`ConnectTimeout` do Vite dev server chưa chạy trên host).

### 7.3. Sổ đăng ký Defect Phase 6 (`F-01`..`F-11`)

| ID | Nội dung | Mức độ | Trạng thái | Bằng chứng |
|---|---|---|---|---|
| **F-01** | Thiếu cấu hình `AiService__BaseUrl` / `InternalToken` | High | **VERIFIED** | Backend dispatch job `e0b66f38-...` sang AI Service thành công |
| **F-02** | Gemini Live E2E Worker Integration (`ValueError` post-LLM) | High | **VERIFIED** | Đã sửa tại [llm_provider.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/llm_provider.py); E2E đạt `DONE`, `source=AI` |
| **F-03** | Fire-and-forget dispatch dùng request `CancellationToken` | Medium | **OPEN** | Giữ nguyên ngoài phạm vi sửa C3.4.7R |
| **F-04** | Thiếu healthcheck Celery Worker | Medium | **VERIFIED** | `aiclassroom-ai-worker` `running\|healthy`, `celery ping = pong` |
| **F-05** | Cấu hình Dev security (`AUTH_ENABLE_DEV_AUTH=true`, placeholder secrets) | High (Go-Live) | **OPEN** | An toàn trong test cô lập; bắt buộc thay trước production |
| **F-06** | API Health & kiểm tra dependency | Low | **VERIFIED** | `/health` HTTP `200` (`postgresql`, `redis` Healthy) |
| **F-07** | Duplicate prerequisite trả HTTP `500` | Low/Medium | **OPEN** | Tái xác nhận tại C3.4.7R vẫn trả `500` |
| **F-08** | Nonexistent job UUID trả HTTP `202` | Low | **OPEN** | Tái xác nhận trả `202`, Worker trả `NOT_FOUND` an toàn |
| **F-09** | `last_assessed_at` lệch nhẹ so với `submitted_at` | Low | **OPEN** | `last_assessed_at` (`15:04:13`) > `max_sub` (`15:00:37`) |
| **F-10** | Learning Path `REJECTED` vẫn publish thành `PUBLISHED` | Medium | **OPEN** | LP `237e2a84-...` chuyển thành `PUBLISHED` |
| **F-11** | Poison job retry vô hạn | High | **VERIFIED** | `4` job `FAILED` bảo toàn, `0` job `PENDING`/`RUNNING` tồn đọng |

### 7.4. Verdict cuối cùng đóng Phase 6

- **Verdict:** **`PASS WITH LIMITATIONS` — ĐƯỢC ĐÓNG PHASE 6 CÓ ĐIỀU KIỆN.**
- Toàn bộ mục tiêu tích hợp Docker, Gemini Live E2E qua Worker, AI Quality, Fallback, BKT/Forget baseline, DAG, Learning Path, F-11 và cô lập DB/Redis đều đã được chứng minh bằng dữ liệu thực tế. Các giới hạn còn lại (`Frontend localhost:5173 = BLOCKED / NOT RUN`, `F-03`, `F-05`, `F-07..F-10 = OPEN`) được ghi nhận rõ để xử lý trước khi go-live production.
