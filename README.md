# SmartClass — Nền tảng Lớp học Thông minh & Lộ trình Học tập Cá nhân hóa (AI)

Hệ thống hỗ trợ quản lý lớp học, ngân hàng câu hỏi gắn chủ đề theo đồ thị tiên quyết (DAG), thi trực tuyến có giám sát chống gian lận, đánh giá mức độ nắm vững kiến thức bằng **Bayesian Knowledge Tracing (BKT + Forget)** và gợi ý **Lộ trình học tập cá nhân hóa** thông qua **Gemini Structured Output**.

---

## 1. Kiến trúc hệ thống

| Thành phần | Công nghệ | Đường dẫn | Cổng mặc định |
|---|---|---|---|
| **Frontend** | React + TypeScript + Vite + Tailwind CSS | [`src/web`](./src/web) | `5173` (dev) |
| **Backend API** | ASP.NET Core (.NET 8.0) + EF Core + Dapper + Hangfire | [`src/api`](./src/api) | `5000` (host) → `8080` |
| **AI Service** | Python + FastAPI | [`src/ai-service`](./src/ai-service) | `8000` |
| **AI Worker** | Celery Worker (Redis Broker/Backend) | [`src/ai-service`](./src/ai-service) | — |
| **Database** | PostgreSQL 16 | Docker `postgres` | `5434` (host) → `5432` |
| **Cache & Queue** | Redis | Docker `redis` | `6379` |

### Luồng xử lý AI Pipeline

```text
Học sinh nộp bài
  → Backend chấm trắc nghiệm & commit DB (tạo ai_analysis_jobs: PENDING)
  → Hangfire / OutboxSweeperJob gọi POST /internal/jobs/analyze
  → AI Service đẩy task vào Redis Broker → Celery Worker xử lý:
      1. BKT + Forget cập nhật mức độ nắm vững (student_topic_mastery)
      2. NetworkX DAG truy tìm lỗ hổng kiến thức gốc (Root Knowledge Gaps)
      3. Gemini Structured Output sinh nội dung gợi ý tiếng Việt (hoặc Rule-based Fallback khi mất kết nối/quota)
      4. Post-check DAG & lưu Learning Path (trạng thái Bản nháp - DRAFT)
  → Giáo viên duyệt & xuất bản (PUBLISHED)
  → Học sinh học và đánh dấu hoàn thành từng mục
```

---

## 2. Tham số BKT Production Baseline (Đang khóa cố định)

Cấu hình tại [`src/ai-service/app/config.py`](./src/ai-service/app/config.py):

| Tham số | Ý nghĩa | Giá trị |
|---|---|---:|
| `P(L0)` | Xác suất nắm vững ban đầu | `0.25` |
| `P(T)` | Xác suất tiếp thu kiến thức | `0.15` |
| `P(G)` | Xác suất đoán đúng | `0.25` |
| `P(S)` | Xác suất trả lời sai dù đã biết | `0.10` |
| `P(F)` | Hệ số suy giảm kiến thức theo ngày | `0.03` |
| `CORRECT_THRESHOLD` | Ngưỡng quy đổi đúng/sai | `0.70` |

> **Lưu ý:** Không tự ý thay đổi bộ tham số này khi chưa có dữ liệu học sinh thực tế đủ lớn và phê duyệt chính thức.

---

### Kết quả thực nghiệm trên tập kiểm thử

| Giai đoạn | Dữ liệu | Mô hình | NLL ↓ | AUC ↑ | ECE ↓ |
|---|---|---|---:|---:|---:|
| [Phase 5](./experiments/phase5/outputs/stage_5/final_evaluation/real_vs_baseline_summary.json) | ASSISTments 2015 | BKT4 B1, cố định P(F) = 0 | 0,547662 | 0,662612 | 0,007369 |
| [Phase 7](./experiments/phase7/results/phase7_4/bkt5_final_eval/final_test_comparison.csv) | ASSISTments 2012–2013 | BKT4 đối chứng | 0,578602 | 0,658000 | 0,017941 |
| [Phase 7](./experiments/phase7/results/phase7_4/bkt5_final_eval/final_test_comparison.csv) | ASSISTments 2012–2013 | BKT5, ước lượng P(F) = 0,002559 | 0,576100 | 0,663791 | 0,012043 |

Hai giai đoạn dùng các bộ dữ liệu khác nhau. Trên cùng tập kiểm thử Phase 7, BKT5 cải thiện cả ba chỉ số so với BKT4. Kết quả nghiên cứu này chưa thay đổi tham số vận hành ở mục 2.

## 3. Cấu trúc thư mục chính

```text
DA-hocmay/
├── src/
│   ├── api/                 # Backend .NET 8 (Api.Host, Modules: Auth, Classroom, QuestionBank, Exam, LearningPath, Analytics)
│   ├── ai-service/          # FastAPI + Celery Worker + BKT/Forget/DAG/Gemini
│   └── web/                 # Frontend React + TypeScript
├── tests/
│   └── Api.IntegrationTests/# Bộ 47 integration tests Backend (.NET 8)
├── deploy/
│   ├── nginx/               # Cấu hình Reverse Proxy & mẫu TLS
│   └── scripts/             # Script backup PostgreSQL
├── docs/
│   ├── TESTING_HANDOVER_SCENARIOS.md  # Kịch bản kiểm thử bàn giao
│   └── verification/        # Các báo cáo kiểm thử & nghiệm thu
├── experiments/             # Dữ liệu/script nghiên cứu Phase 5–7 & kiểm thử cô lập
├── docker-compose.yml       # Stack phát triển
└── docker-compose.production.yml  # Stack đóng gói chuẩn Production
```

---

## 4. Hướng dẫn chạy hệ thống ở Local

### 4.1. Yêu cầu môi trường
- Docker Desktop (đang chạy)
- Node.js 20+ & npm
- Python 3.10+ (nếu chạy `pytest` trực tiếp trên host)

### 4.2. Khởi chạy Backend, AI Service, PostgreSQL & Redis
```powershell
docker compose up -d
```
Kiểm tra sức khỏe dịch vụ:
- API Health: `http://localhost:5000/health`
- AI Service Health: `http://localhost:8000/health`

### 4.3. Khởi chạy Frontend (Vite Dev Server)
```powershell
cd src/web
npm install
npm run dev -- --port 5173 --strictPort
```
Mở trình duyệt tại: **`http://localhost:5173/`**

> **Đăng nhập nhanh trong môi trường phát triển:** Tại `/login`, sử dụng khung **Đăng nhập nhanh (Dev Mode)** để vào với vai trò Giáo viên (`teacher@gmail.com`), Học sinh (`student@gmail.com`) hoặc Quản trị viên (`admin@gmail.com`).

---

## 5. Hướng dẫn chạy bộ kiểm thử tự động

Chi tiết từng kịch bản kiểm thử thủ công & tự động xem tại: **[TESTING_HANDOVER_SCENARIOS.md](./docs/TESTING_HANDOVER_SCENARIOS.md)**.

### Tóm tắt lệnh kiểm thử nhanh

1. **Frontend (TypeScript, Vitest 25 tests, Production Build, Audit):**
   ```powershell
   cd src/web
   npx tsc -b
   npx vitest run --run
   npm run build
   npm audit --omit=dev
   ```
2. **Backend (`Api.IntegrationTests` — 47 tests, chạy đúng runtime `.NET 8.0` qua Docker):**
   ```powershell
   docker run --rm --add-host=host.docker.internal:host-gateway -v "${PWD}:/app" -w /app `
     -e "TEST_DB_CONNECTION=Host=host.docker.internal;Port=5434;Database=aiclassroom_it_test;Username=aiclassroom;Password=aiclassroom_dev_pwd" `
     -e "TEST_REDIS_CONNECTION=host.docker.internal:6379,password=redis_dev_pwd,defaultDatabase=6,abortConnect=false" `
     -e "ConnectionStrings__DefaultConnection=Host=host.docker.internal;Port=5434;Database=aiclassroom_it_test;Username=aiclassroom;Password=aiclassroom_dev_pwd" `
     -e "ConnectionStrings__Redis=host.docker.internal:6379,password=redis_dev_pwd,defaultDatabase=6,abortConnect=false" `
     mcr.microsoft.com/dotnet/sdk:8.0 dotnet test tests/Api.IntegrationTests/Api.IntegrationTests.csproj --nologo --verbosity minimal
   ```
3. **AI Service (`pytest` — 94 passed, 1 skipped live test):**
   ```powershell
   cd src/ai-service
   $env:DATABASE_URL="postgresql+psycopg://aiclassroom:aiclassroom_dev_pwd@localhost:5434/aiclassroom_final_test"
   python -m pytest -m "not live" -q
   ```

---

## 6. Tài liệu nghiệm thu tham khảo

- Báo cáo tổng hợp gần nhất: [TARGETED_FINAL_FIXES_VERIFICATION_REPORT.md](./docs/verification/TARGETED_FINAL_FIXES_VERIFICATION_REPORT.md)
- Báo cáo chuẩn hóa hiển thị tiếng Việt Frontend: [FRONTEND_USER_FRIENDLY_DISPLAY_REPORT.md](./docs/verification/FRONTEND_USER_FRIENDLY_DISPLAY_REPORT.md)
- Báo cáo chuẩn bị triển khai Production (Local Staging): [PRODUCTION_READINESS_AND_DEPLOYMENT_PREPARATION_FINAL_REPORT.md](./docs/verification/PRODUCTION_READINESS_AND_DEPLOYMENT_PREPARATION_FINAL_REPORT.md)
