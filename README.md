# SmartClassHub (SmartClass) — Nền tảng Lớp học Thông minh & Lộ trình Học tập Cá nhân hóa bằng AI

**SmartClassHub** là hệ thống quản lý lớp học, ngân hàng câu hỏi, thi/kiểm tra trực tuyến có giám sát và phân tích năng lực học tập cá nhân hóa bằng **Bayesian Knowledge Tracing (BKT + Forget)**, **Đồ thị tiên quyết (DAG)** và **Gemini Structured Output**.

- **Production URL:** https://smartclasshub.id.vn
- **Container Registry:** `ghcr.io/nguyenlongvn` (`smartclasshub-api`, `smartclasshub-ai`, `smartclasshub-web`)

---

## 1. Tính năng chính theo vai trò

| Vai trò | Tính năng chính |
|---|---|
| **Học sinh (`STUDENT`)** | Tham gia lớp bằng mã mời; xem học liệu; làm bài tập và bài kiểm tra trực tuyến (hỗ trợ lưu nháp, đồng bộ khi mất mạng, phòng thi giám sát chống gian lận); theo dõi mức độ nắm vững kiến thức theo chủ đề, lịch học/hạn nộp và lộ trình học tập cá nhân hóa đã được giáo viên xuất bản. |
| **Giáo viên (`TEACHER`)** | Tạo và quản lý lớp học, duyệt thành viên; upload học liệu (kèm gợi ý gắn chủ đề bằng AI); xây dựng cây chủ đề và cạnh tiên quyết (DAG); quản lý ngân hàng câu hỏi đa dạng (`SINGLE`, `MULTI`, `TRUE_FALSE_GROUP`, `MATCHING`, `FILL_BLANK`, `ORDERING`, `SHORT`, `ESSAY`, `FILE`), import câu hỏi từ DOCX/PDF; tạo/xuất bản đề thi và bài tập (chia section, trộn câu/đáp án); chấm tự luận thủ công; duyệt, chỉnh sửa và xuất bản/từ chối lộ trình học tập AI cho từng học sinh; xem thống kê và cảnh báo vi phạm cấp lớp. |
| **Quản trị viên (`ADMIN`)** | Quản lý danh sách người dùng (`ACTIVE` / `LOCKED`), quản lý danh mục môn học hệ thống, cấu hình ngưỡng AI/BKT cấp hệ thống và xem nhật ký kiểm toán (`AuditLogs`). |

### Xác thực & Phân quyền (`Auth`)
- Hỗ trợ đăng nhập/đăng ký bằng **Email + Mật khẩu** (có quên mật khẩu, đặt lại qua token và đổi mật khẩu) và **Google OAuth 2.0 (PKCE + State + Nonce)**.
- **Chọn vai trò cho tài khoản Google mới:** Người dùng Google lần đầu chưa có tài khoản sẽ được chuyển sang màn hình chọn vai trò **Học sinh** hoặc **Giáo viên** (bảo vệ bằng `registrationToken` lưu hash SHA-256 trên Redis TTL 10 phút, tiêu thụ một lần); tài khoản đã tồn tại đăng nhập thẳng theo vai trò hiện có, không bao giờ tự gán hoặc ghi đè `ADMIN`.
- **JWT + Refresh Token Rotation:** Phát hiện tái sử dụng refresh token (`TOKEN_REUSE_DETECTED`) để thu hồi toàn bộ chuỗi phiên; hỗ trợ **Dev Mode** (`Auth__EnableDevAuth=true`) ở môi trường phát triển và khóa cứng tắt trên Production.

---

## 2. Kiến trúc hệ thống & Công nghệ

```text
Browser
  │ HTTPS (TLS 1.2/1.3)
  ▼
Cloudflare DNS & Proxy ──► Host Nginx (:443) ──► Web Container (Nginx 1.29-alpine :80, React SPA)
                                                      │ proxy /api/ & /health
                                                      ▼
                                               Backend API (.NET 8 on Ubuntu 24.04 Noble :8080)
                                                 ├── Hangfire Workers + OutboxSweeperJob
                                                 ├── PostgreSQL 16 (Dữ liệu chính & EF Core Migrations)
                                                 ├── Redis 7 (Cache, PKCE/Pending OAuth, Rate Limit, Celery)
                                                 ├── Cloudflare R2 / Local Storage (Học liệu & File nộp)
                                                 └── AI Service (FastAPI) ──► AI Worker (Celery, Python 3.11 Alpine 3.24)
                                                                                 └── BKT+Forget → NetworkX DAG → Gemini + Fallback
```

| Thành phần | Công nghệ & Runtime | Vị trí | Cổng mặc định (Local) |
|---|---|---|---|
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS, Zustand, React Query, Nginx `1.29-alpine` | [`src/web`](./src/web) | `5173` (Vite dev) / `3000` (Docker `full`) |
| **Backend API** | ASP.NET Core `.NET 8.0`, EF Core, Dapper, Hangfire, `PdfPig`, `AWSSDK.S3` (`aspnet:8.0-noble`) | [`src/api`](./src/api) | `5000` → `8080` |
| **AI Service & Worker** | Python `3.11-alpine3.24`, FastAPI, Celery 5.4, SQLAlchemy, `psycopg[binary]`, NetworkX, Pydantic | [`src/ai-service`](./src/ai-service) | `8000` |
| **Database** | PostgreSQL `16-alpine` | Docker `postgres` | `5432` *(dev)* / `5434` *(tuỳ biến qua `.env`)* |
| **Cache & Queue** | Redis `7-alpine` | Docker `redis` | `6379` |

### Luồng xử lý AI Pipeline

1. Học sinh nộp bài thi/bài tập → Backend chấm tự động các câu khách quan, commit DB và tạo bản ghi `ai_analysis_jobs` (`PENDING`).
2. Hangfire (cùng `OutboxSweeperJob` dự phòng lỗi enqueue/crash) gửi job tới `POST /internal/jobs/analyze` của AI Service.
3. Celery Worker thực thi tuần tự:
   - **BKT + Forget:** Tái lập lịch sử trả lời theo thứ tự thời gian, áp dụng hệ số suy giảm theo số ngày nghỉ (`P(F)`) để tính mastery và confidence của từng chủ đề (`student_topic_mastery`).
   - **NetworkX DAG:** Xác định các lỗ hổng kiến thức gốc (Root Knowledge Gaps) theo đồ thị tiên quyết giáo viên thiết lập.
   - **Gemini Structured Output & Fallback:** Gọi Gemini API bằng payload đã ẩn danh PII để sinh giải thích và đề xuất học tập tiếng Việt; tự động chuyển sang `RULE_BASED` fallback khi mất kết nối/lỗi/circuit breaker mở; mọi đầu ra AI đều qua **post-check bằng code/DAG** để loại bỏ ID giả hoặc thứ tự sai tiên quyết.
4. Kết quả được lưu thành Learning Path trạng thái `DRAFT` để giáo viên duyệt/chỉnh sửa trước khi `PUBLISHED` cho học sinh.

---

## 3. Tham số BKT Production & Nghiên cứu Offline

### Tham số BKT Production Baseline (Đang khóa cố định)

Cấu hình tại [`src/ai-service/app/config.py`](./src/ai-service/app/config.py):

| Tham số | Ý nghĩa | Giá trị |
|---|---|---:|
| `P(L0)` | Xác suất nắm vững ban đầu | `0.25` |
| `P(T)` | Xác suất tiếp thu kiến thức | `0.15` |
| `P(G)` | Xác suất đoán đúng | `0.25` |
| `P(S)` | Xác suất trả lời sai dù đã biết | `0.10` |
| `P(F)` | Hệ số suy giảm kiến thức theo ngày | `0.03` |
| `CORRECT_THRESHOLD` | Ngưỡng quy đổi đúng/sai | `0.70` |

> **Quy tắc an toàn:** Không thay đổi bộ tham số vận hành này khi chưa có dữ liệu học sinh thực tế nội bộ đủ lớn và phê duyệt chính thức.

### Tóm tắt kết quả nghiên cứu BKT (Phase 5 & Phase 7)

| Giai đoạn | Dữ liệu | Mô hình | Test NLL ↓ | Test AUC ↑ | Test ECE ↓ |
|---|---|---|---:|---:|---:|
| [Phase 5](./experiments/phase5/outputs/stage_5/final_evaluation/real_vs_baseline_summary.json) | ASSISTments 2015 | BKT4 `B1` (`P(F)=0`) | `0.547662` | `0.662612` | `0.007369` |
| [Phase 7](./experiments/phase7/results/phase7_4/bkt5_final_eval/final_test_comparison.csv) | ASSISTments 2012–2013 | BKT4 đối chứng (`P(F)=0`) | `0.578602` | `0.658000` | `0.017941` |
| [Phase 7](./experiments/phase7/results/phase7_4/bkt5_final_eval/final_test_comparison.csv) | ASSISTments 2012–2013 | BKT5 (`P(F)=0.002559`) | **`0.576100`** | **`0.663791`** | **`0.012043`** |

Chi tiết quyết định nghiên cứu xem tại [`experiments/phase7/reports/PHASE7_MASTER_REPORT.md`](./experiments/phase7/reports/PHASE7_MASTER_REPORT.md).

---

## 4. Cấu trúc thư mục repository

```text
DA-hocmay/
├── src/
│   ├── api/                        # Backend .NET 8 (Api.Host, Shared.Kernel, 6 Modules: Auth, Classroom, QuestionBank, Exam, LearningPath, Analytics)
│   ├── ai-service/                 # FastAPI + Celery Worker + BKT/Forget/DAG/Gemini + pytest
│   └── web/                        # Frontend React + TypeScript + Vite + Vitest
├── tests/
│   └── Api.IntegrationTests/       # Bộ integration tests Backend (.NET 8)
├── deploy/
│   ├── nginx/                      # Cấu hình Nginx container & Host TLS (smartclasshub.id.vn.conf)
│   └── scripts/                    # Scripts vận hành VPS: _common.sh, deploy_vps.sh, rollback_vps.sh, backup_postgres.sh, restore_postgres.sh, smoke_test.sh, monitor_vps.sh
├── docs/
│   ├── TESTING_HANDOVER_SCENARIOS.md  # Kịch bản kiểm thử thủ công & tự động khi bàn giao
│   └── deployment/                 # Tài liệu triển khai & vận hành Production (README, DEPLOYMENT_GUIDE, OPERATIONS_RUNBOOK)
├── experiments/                    # Thí nghiệm nghiên cứu BKT Phase 5–7 & kết quả định lượng
├── .github/workflows/ci-cd.yml     # GitHub Actions CI validation
├── Jenkinsfile                     # Jenkins CI/CD Pipeline (Test, Trivy Scan, GHCR Push, AUTO_SSH VPS Deploy)
├── docker-compose.yml              # Stack phát triển Local
├── docker-compose.production.yml   # Stack Production pull-only cho VPS
├── docker-compose.production.build.yml # Override build image linux/amd64
├── .env.example                    # Mẫu biến môi trường phát triển
└── .env.production.example         # Mẫu biến môi trường Production
```

---

## 5. Hướng dẫn chạy hệ thống ở Local

### 5.1. Yêu cầu môi trường
- Docker Desktop (đang chạy)
- Node.js `22+` & `npm`
- *(Tùy chọn trên host)* `.NET 8.0 SDK` và `Python 3.11+` nếu chạy build/test trực tiếp ngoài Docker

### 5.2. Cấu hình biến môi trường phát triển
Tạo file `.env` từ `.env.example` (cập nhật `GEMINI_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` nếu kiểm thử AI/Google OAuth thật):

```powershell
Copy-Item .env.example .env
```

Nếu cấu hình Google OAuth cho local, đảm bảo Google Cloud Console cho phép:
- **Authorized JavaScript origins:** `http://localhost:5173`
- **Authorized redirect URIs:** `http://localhost:5173/auth/google/callback`

### 5.3. Khởi chạy Backend, AI Service, AI Worker, PostgreSQL & Redis
```powershell
docker compose up -d
```
Kiểm tra trạng thái và health:
- API Health: `http://localhost:5000/health`
- AI Service Health: `http://localhost:8000/health`
- Swagger UI *(môi trường Development)*: `http://localhost:5000/swagger`

### 5.4. Khởi chạy Frontend (Vite Dev Server)
```powershell
cd src/web
npm install
npm run dev -- --port 5173 --strictPort
```
Truy cập ứng dụng tại **`http://localhost:5173/`**.

> **Đăng nhập nhanh trong môi trường phát triển:** Khi `AUTH_ENABLE_DEV_AUTH=true`, tại trang `/login` có sẵn mục **Đăng nhập nhanh (Dev Mode)** cho Giáo viên (`teacher@gmail.com`), Học sinh (`student1@gmail.com`) và Quản trị viên (`admin@gmail.com`).

---

## 6. Hướng dẫn chạy kiểm thử

Chi tiết kịch bản kiểm thử thủ công trên trình duyệt xem tại **[TESTING_HANDOVER_SCENARIOS.md](./docs/TESTING_HANDOVER_SCENARIOS.md)**.

### 6.1. Frontend (TypeScript + Vitest + Production Build + Audit)
```powershell
cd src/web
npx tsc -b
npx vitest run --minWorkers=1 --maxWorkers=2
npm run build
npm audit --omit=dev
```
*Kiểm chứng hiện tại:* `36` test files / **`173/173` tests PASS**, `0` lỗi TypeScript, `0` lỗ hổng production dependencies.

### 6.2. Backend (`Api.IntegrationTests` trên `.NET 8.0` + PostgreSQL 16 + Redis 7 cô lập)
> Luôn dùng database riêng (`aiclassroom_it_test`) và Redis `defaultDatabase>=6` (test guard sẽ từ chối chạy nếu trỏ vào DB `aiclassroom` hoặc Redis DB `0..5`).

```powershell
docker run --rm --add-host=host.docker.internal:host-gateway -v "${PWD}:/work" -w /work `
  -e "TEST_DB_CONNECTION=Host=host.docker.internal;Port=5432;Database=aiclassroom_it_test;Username=aiclassroom;Password=aiclassroom_dev_pwd" `
  -e "TEST_REDIS_CONNECTION=host.docker.internal:6379,password=redis_dev_pwd,defaultDatabase=6,abortConnect=false" `
  mcr.microsoft.com/dotnet/sdk:8.0 `
  dotnet test tests/Api.IntegrationTests/Api.IntegrationTests.csproj -c Release --verbosity minimal
```
*Kiểm chứng hiện tại:* **`106/106` integration tests PASS**.

### 6.3. AI Service (`pytest`)
```powershell
cd src/ai-service
pytest -c pytest.ini tests -m "unit" -v
```
Khi đã kết nối PostgreSQL CI đã migrate và Redis CI (`REQUIRE_POSTGRES_INTEGRATION=1`, `REQUIRE_REDIS_INTEGRATION=1`):
```powershell
pytest -c pytest.ini tests -m "(integration_pg or integration_redis) and not docker_e2e and not live" -v
```
*Kiểm chứng hiện tại:* **`97` tests PASS** (`unit` + `integration_pg` + `integration_redis`), `2` test `docker_e2e`/`live` deselected.

---

## 7. CI/CD & Triển khai Production

### 7.1. Luồng CI/CD tự động
- **GitHub Actions ([`.github/workflows/ci-cd.yml`](./.github/workflows/ci-cd.yml)):** Chạy kiểm thử Backend, AI Service (kèm EF Core `--migrate-only` lên Postgres CI), Frontend và kiểm tra syntax Docker Compose + deployment scripts trên mỗi push/PR vào `main`.
- **Jenkins ([`Jenkinsfile`](./Jenkinsfile)):**
  - Tự động kiểm tra commit mới trên `main` mỗi 5 phút (`pollSCM('H/5 * * * *')`).
  - Chạy Secret Scan, kiểm chứng sandbox CI, full Backend/AI/Frontend tests.
  - Build 3 image `linux/amd64` tối ưu bảo mật (`aspnet:8.0-noble` + `Newtonsoft.Json 13.0.4`, `python:3.11-alpine3.24`, `nginx:1.29-alpine`).
  - Quét **Trivy** bắt buộc `--severity HIGH,CRITICAL --exit-code 1` (không cho phép `ALLOW_UNSCANNED_RELEASE` ở chế độ `AUTO_SSH`).
  - Push lên `ghcr.io/nguyenlongvn`, xác minh remote `@sha256:` digest, sinh `release-manifest.env` (tự động dọn manifest tạm trước guard & ở `post { cleanup }`).
  - Khi `DEPLOY_MODE=AUTO_SSH` (mặc định), kết nối SSH tới forced-command gateway trên VPS (`probe` → `deploy <SHA12>` nhận manifest qua `stdin`) để backup DB, migrate, triển khai pull-only theo digest và chạy [`smoke_test.sh`](./deploy/scripts/smoke_test.sh).

### 7.2. Cấu hình Google OAuth Production
Trên Google Cloud Console cho OAuth Client ID dùng trên Production:
- **Authorized JavaScript origins:** `https://smartclasshub.id.vn`
- **Authorized redirect URIs:** `https://smartclasshub.id.vn/auth/google/callback`
- Truyền public `VITE_GOOGLE_CLIENT_ID` vào build environment của Jenkins; truyền `GOOGLE_CLIENT_ID` và `GOOGLE_CLIENT_SECRET` vào `.env.production` trên VPS (không bao giờ nhúng `GOOGLE_CLIENT_SECRET` vào image Frontend).

### 7.3. Tài liệu triển khai & vận hành chi tiết
- Chỉ mục kiến trúc triển khai: [`docs/deployment/README.md`](./docs/deployment/README.md)
- Hướng dẫn triển khai từng bước (25 bước): [`docs/deployment/DEPLOYMENT_GUIDE.md`](./docs/deployment/DEPLOYMENT_GUIDE.md)
- Sổ tay vận hành VPS, phân quyền, Resource Budget, Backup & Rollback: [`docs/deployment/OPERATIONS_RUNBOOK.md`](./docs/deployment/OPERATIONS_RUNBOOK.md)
- Kịch bản kiểm thử bàn giao: [`docs/TESTING_HANDOVER_SCENARIOS.md`](./docs/TESTING_HANDOVER_SCENARIOS.md)
- Báo cáo nghiên cứu BKT Phase 5–7: [`experiments/phase7/reports/PHASE7_MASTER_REPORT.md`](./experiments/phase7/reports/PHASE7_MASTER_REPORT.md)
