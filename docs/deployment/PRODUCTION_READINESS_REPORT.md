# BÁO CÁO NGHIỆM THU PRODUCTION READINESS & FINAL PRE-DEPLOYMENT AUDIT — SMARTCLASSHUB

- **Ngày cập nhật:** 29/12/2026
- **Repository:** `E:\nam4\DA-hocmay` (nhánh `main`, baseline CI xanh `d272d05ad6c2437007d9492ff7b1141d7a603d9c`, PR #7 đã merge)
- **Registry mục tiêu:** GitHub Container Registry (**`ghcr.io/nguyenlongvn`**), tài khoản `NguyenLongVN` *(chuyển từ Docker Hub do giới hạn private repository; official base images giữ nguyên từ upstream)*.
- **Hạ tầng đích:** LANIT Ubuntu 24.04 LTS VPS (`103.146.122.70`, `2 vCPU`, `2 GB RAM`, `2 GB Swap`, `40 GB SSD`, `linux/amd64`), Domain `smartclasshub.id.vn` + `www.smartclasshub.id.vn`, Cloudflare R2 Bucket `ai-web-storage`.
- **Trạng thái cuối cùng:** **`READY_FOR_GIT_REVIEW_WITH_RUNTIME_CONDITIONS`** *(Toàn bộ bản vá GHCR, Step 6.11 REL-01..REL-08 và Final Targeted Fixes REL-F01..REL-F08 đã hoàn thiện và kiểm tra tĩnh/mock cô lập; mọi bước runtime trên VPS, GHCR push/pull, R2 thật, Jenkins agent và backup/restore thật vẫn ở trạng thái NOT_RUN/BLOCKED).*

---

## 1. Kiểm định Git, Release Integrity & Nguồn gốc HEAD (`272f487` → `e9ce06b`)

- **Giải thích thay đổi `HEAD` dựa trên lịch sử Git thực tế:**
  - Baseline trước đây là commit `272f487` (`fix(qa): sua loi mobile QuestionBank...`).
  - Trong quá trình phát triển tiếp theo của nhóm, `origin/feat/nam` được gộp lên `origin/main` qua **PR #2 (`22405ae`)** và **PR #3 (`e9ce06b`)** (tổng cộng 21 commit mới từ `8a0f99d` đến `e9ce06b`, bao gồm 4 migrations mới, nhập câu hỏi DOCX/PDF, câu hỏi tương tác đa dạng, bắt buộc nộp tệp + magic bytes, hồ sơ/ảnh đại diện và vá CI).
  - Sau khi người dùng yêu cầu kéo code mới nhất (`git merge --ff-only origin/main`), nhánh `main` local tiến thẳng lên `e9ce06b` trùng khớp 100% với `origin/main`. **Không có bất kỳ commit hay push trái phạm vi nào.**
- **Kiểm tra Secret trên toàn bộ working tree (`37` file modified + untracked):**
  - Quét regex (`AIza...`, `GOCSPX-...`, `AQ.Ab8RN...`, `sk-...`, `AKIA...`, `BEGIN ... PRIVATE KEY`) trên cả file staged, unstaged và untracked (loại trừ `tsconfig.tsbuildinfo`, `node_modules`, `.audit_venv`): **0 kết quả rò rỉ**.
- **Quy tắc gắn tag phát hành:** Hiện working tree đang dirty (chứa các thay đổi triển khai chưa commit). **Tuyệt đối không** dùng SHA `e9ce06b` hiện tại để gắn tag image phát hành; phải **Review → Commit → Push GitHub → Chờ CI xanh → Lấy SHA commit mới sạch** để build và gắn tag image.
- **File không đưa vào release:** `src/web/tsconfig.tsbuildinfo` là build cache cục bộ, **không** đưa vào commit release.

### Danh sách file cần Commit *(Người dùng tự review & thực hiện, Agent không tự commit)*
- **Modified (24 file):** `.env.example`, `.env.production.example`, `.github/workflows/ci-cd.yml`, `.gitignore`, `deploy/nginx/nginx.conf`, `deploy/nginx/nginx.tls.conf.template`, `deploy/scripts/backup_postgres.sh`, `docker-compose.production.yml`, `docker-compose.yml`, `src/ai-service/Dockerfile`, `src/ai-service/app/worker.py`, `src/api/Api.Host/Dockerfile`, `src/api/Api.Host/ProductionSecurityGuard.cs`, `src/api/Api.Host/Program.cs`, `src/api/Modules/Auth/Endpoints/AuthModule.cs`, `src/api/Modules/Classroom/Application/AssignmentWorkflowService.cs`, `src/api/Modules/Classroom/Application/MaterialAndAssignmentService.cs`, `src/api/Modules/Classroom/Endpoints/ClassroomModule.cs`, `src/api/Modules/Classroom/Modules.Classroom.csproj`, `src/api/Shared.Kernel/Interactions/FileFormatValidator.cs`, `src/api/Shared.Kernel/Logging/SensitiveDataRedactor.cs`, `src/web/Dockerfile`, `src/web/src/components/assignment/AssignmentGradingPanel.tsx`, `src/web/src/lib/api-client.ts`.
- **Untracked mới cần commit (13 file):** `Jenkinsfile`, `docker-compose.production.build.yml`, `deploy/nginx/smartclasshub.id.vn.conf`, `deploy/scripts/deploy_vps.sh`, `deploy/scripts/monitor_vps.sh`, `deploy/scripts/restore_postgres.sh`, `deploy/scripts/rollback_vps.sh`, `deploy/scripts/smoke_test.sh`, `src/ai-service/.dockerignore`, `src/web/.dockerignore`, `src/web/nginx.conf`, `src/api/Modules/Classroom/Infrastructure/R2ObjectStorageService.cs`, `tests/Api.IntegrationTests/R2AndSecurityProductionTests.cs`.
- **Không commit:** `src/web/tsconfig.tsbuildinfo` (cache build); `docs/deployment/*.md` nằm trong rule `*.md` của `.gitignore`.

---

## 2. Các vấn đề mới phát hiện & đã xử lý trong Final Pre-Deployment Audit

| Mã | Mức độ | Vấn đề phát hiện | Giải pháp đã áp dụng & Vị trí |
|---|---|---|---|
| **PRE-01** | **HIGH** | Scripts VPS (`deploy_vps.sh`, `rollback_vps.sh`, `backup_postgres.sh`, `restore_postgres.sh`, `monitor_vps.sh`) gọi thẳng `docker`, sẽ lỗi `permission denied` với user `deploy` không có nhóm `docker` và dễ lỗi working directory khi Cron chạy | Thêm logic tự chọn `DOCKER_BIN` (`docker` nếu root/có quyền, `sudo -n docker` nếu qua wrapper, hoặc `sudo docker` khi chạy interactive) + chuẩn hóa đường dẫn tuyệt đối `DEPLOY_DIR`; cập nhật hướng dẫn phân quyền least-privilege (không `NOPASSWD: ALL`, không thêm `deploy` vào nhóm `docker`) trong [OPERATIONS_RUNBOOK.md](./OPERATIONS_RUNBOOK.md) |
| **PRE-02** | **HIGH** | `Jenkinsfile` giai đoạn `Image Vulnerability Scan` trước đó chỉ `echo` và thoát `0` khi không có `trivy` → cho phép release vượt qua scan bảo mật một cách âm thầm | Sửa [Jenkinsfile](../../Jenkinsfile) bắt buộc fail stage nếu thiếu `trivy`, trừ khi người dùng chủ động bật tham số `ALLOW_UNSCANNED_RELEASE=true` (mặc định `false`) |
| **PRE-03** | **HIGH** | `Program.cs` tin cả 3 dải RFC1918 (`10/8`, `172.16/12`, `192.168/16`) và `smartclasshub.id.vn.conf` dùng `$proxy_add_x_forwarded_for` có thể giữ lại header client giả mạo ở lớp edge | Thu hẹp `KnownNetworks` trong [Program.cs](../../src/api/Api.Host/Program.cs) còn loopback `127.0.0.0/8` + Docker bridge `172.16.0.0/12` (cấu hình được qua `ForwardedHeaders:TrustedCidrs`); đổi Host Nginx [smartclasshub.id.vn.conf](../../deploy/nginx/smartclasshub.id.vn.conf) thành `X-Forwarded-For $remote_addr` |
| **PRE-04** | **MEDIUM** | Hướng dẫn SSH trước đó thiếu cờ `-i "$env:USERPROFILE\.ssh\lanit_deploy"`, thiếu hướng dẫn `sudo mkdir` `/opt/smartclasshub`, thiếu giải thích Jenkins Agent Linux/NAT, và đặt thứ tự Build image trước Git commit/push/CI | Chuẩn hóa toàn bộ 25 bước trong [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md) theo đúng thứ tự chính thức; kiểm tra tồn tại khóa `$env:USERPROFILE\.ssh\lanit_deploy` (`True`); tách biệt SSH key Jenkins & kiểm chứng fingerprint out-of-band |
| **PRE-05** | **LOW** | Ghi chú kiểm tra quyền token/versioning R2 cho off-site backup trước đó còn khẳng định cứng việc dùng Versioning + Write-only | Sửa [OPERATIONS_RUNBOOK.md](./OPERATIONS_RUNBOOK.md) yêu cầu kiểm tra thực tế tính năng bucket và tập quyền tối thiểu trên Cloudflare Dashboard trước khi bật |

---

## 3. Phân tích chi tiết AI Tests còn thiếu (`1 skipped`, `8 deselected`)

Tổng cộng `src/ai-service/tests` thu thập được **`95` tests**, trong đó `86` tests đã chạy PASS, **`1 skipped`** và **`8 deselected`**:

| Test ID | Trạng thái | Lý do không chạy & Root Cause | Ảnh hưởng Production | Điều kiện kiểm thử lại |
|---|---|---|---|---|
| `tests/test_material_tagging_api_and_provider.py::test_live_gemini_material_auto_tagging_optional` | **SKIPPED (1)** | `@pytest.mark.skipif(not os.getenv("GEMINI_API_KEY", "").strip())` — tắt trong chạy offline vì không dùng key thật trong test tự động | **Thấp:** Logic hậu kiểm, chống bịa ID và fallback đều đã được kiểm thử offline; luồng live đã kiểm tra trước đây khi có key | Đặt `GEMINI_API_KEY` hợp lệ và chạy riêng test này trên môi trường thử nghiệm |
| `tests/test_pg_audit_phase2.py::test_pg_g1_advisory_lock_commit_rollback_parallel_and_key_consistency` | **DESELECTED (1/8)** | Bị loại bởi bộ lọc `-k "not test_pg_"` của CI; bản thân test này chỉ gọi `pg_advisory_xact_lock`, không insert `users` | **Trung bình (Hồi quy AI):** Cơ chế lock PostgreSQL đang hoạt động ở DB, nhưng test DB của AI Service không chạy trong CI | Chạy trực tiếp trên DB test cô lập với `DATABASE_URL` |
| `tests/test_pg_audit_phase2.py::test_pg_g1_g2_g6_g10_e2e_upsert_scope_concurrent_replay_and_regrade` | **DESELECTED (2/8)** | Bị loại bởi `-k "not test_pg_"`; **Root cause lỗi khi chạy DB mới:** fixture SQL chèn `sys_role='USER'` (dòng 213), vi phạm check constraint `chk_users_sys_role` (`ADMIN`/`TEACHER`/`STUDENT`) sau migration `20261222104339` | **Không ảnh hưởng logic Production** (Backend & `Api.IntegrationTests` 92/92 dùng đúng `TEACHER`/`STUDENT`); **giảm độ phủ hồi quy SQL phía AI** | Cập nhật fixture sang `'TEACHER'`/`'STUDENT'` và chạy trên DB test riêng của AI *(chưa sửa fixture trong đợt audit này)* |
| `tests/test_pg_audit_phase2.py::test_pg_g10_job_status_retry_and_worker_callable` | **DESELECTED (3/8)** | Cùng nguyên nhân: fixture chèn `sys_role='USER'` (dòng 453) | nt | nt |
| `tests/test_phase3_integration.py::test_phase3_pg_integration_gemini_dag_order_fake_id_retry_and_teacher_review` | **DESELECTED (4/8)** | Bị loại bởi `-k "not test_phase3_"`; gọi `_seed_phase3_world()` chèn `sys_role='USER'` (dòng 68) | nt | nt |
| `tests/test_phase3_integration.py::test_phase3_pg_integration_strong_prereq_insufficient_only_and_invalid_dag` | **DESELECTED (5/8)** | Cùng `_seed_phase3_world()` (`sys_role='USER'`) | nt | nt |
| `tests/test_phase3_integration.py::test_phase3_real_celery_worker_e2e_rejected_preserve_and_rollback` | **DESELECTED (6/8)** | Cùng `_seed_phase3_world()` (`sys_role='USER'`) | nt | nt |
| `tests/test_phase3_integration.py::test_a3_all_strong_no_fallback_and_a4_teacher_edited_protection` | **DESELECTED (7/8)** | Cùng `_seed_phase3_world()` (`sys_role='USER'`) | nt | nt |
| `tests/test_phase3_integration.py::test_docker_container_e2e_api_redis_worker_postgres` | **DESELECTED (8/8)** | Bị loại bởi `-k "not test_docker_container_e2e"` + `_seed_phase3_world()` (`sys_role='USER'`), đồng thời test này gọi trực tiếp `http://localhost:8000` đang chạy | nt | Cập nhật `_seed_phase3_world()` và chạy riêng trên sandbox Docker AI tách biệt |

---

## 4. Kiểm định Bảo mật R2, Trust Boundary & Resource Budget

- **Trust Boundary (`Cloudflare → Host Nginx → Web Container Nginx → API`):**
  - Host Nginx ép `X-Forwarded-For $remote_addr` và `X-Forwarded-Proto https` (khối Cloudflare `set_real_ip_from` chỉ mở khi Proxy đã bật).
  - Web Container bind `127.0.0.1:8088:80`, giữ `$http_x_forwarded_proto`.
  - Backend API chỉ tin `127.0.0.0/8`, `::1/128` và `172.16.0.0/12` với `ForwardLimit = 2`, đồng thời `AuthModule` không còn đọc raw `X-Forwarded-For` trong Production.
- **Giới hạn hiện tại của Cloudflare R2:**
  - S3/R2 Presigned PUT **không tự chặn upload quá kích thước `maxBytes` ở biên R2** nếu client cố tình gửi payload lớn hơn khai báo lúc presign. Biện pháp hiện tại của hệ thống là **kiểm tra `HeadObjectAsync` + magic bytes phía Backend khi finalize/submit và gọi `DeleteObjectAsync` để xóa ngay object vi phạm**, kết hợp hạn URL ngắn (`5 phút` cho PUT, `5–10 phút` cho GET).
  - **Rủi ro orphan objects:** Nếu client upload trực tiếp lên R2 qua Presigned PUT rồi tắt trình duyệt **trước khi** gọi API finalize/submit, object mồ côi vẫn nằm trên R2 (cần cấu hình thêm R2 Lifecycle Rule hoặc job dọn định kỳ nếu lượng upload lớn).
  - **R2 bucket thật chưa test:** Toàn bộ kiểm thử R2 hiện mới chạy trên loopback HTTP S3 server (`R2ObjectStorageService_FullLifecycle_AndNegativeCases`); chưa test CORS trình duyệt hay chữ ký thật với `ai-web-storage`.
- **Resource Budget (`1,884 MiB` cap vs `354.92 MiB` idle vs Peak chưa đo):**
  - Tổng `mem_limit` (`700 + 320 + 256 + 320 + 192 + 96 = 1,884 MiB`) là giới hạn trần chống OOM tràn lan, **chưa tính ~400–550 MiB OS/Host Nginx/Docker** và **chưa có số đo peak load trên VPS 2 GB RAM**. Khi chạy nhiều tác vụ nặng cùng lúc (`PdfPig` import + nhiều học sinh nộp bài + AI), hệ thống sẽ mượn thêm từ **2 GB Swap**. PostgreSQL `max_connections=60` đủ cho tổng pool tối đa ~38 kết nối (`20 API + 8 AI Service + 5 AI Worker + 5 ops`).

---

## 5. Bằng chứng Kiểm thử Thực tế (Kế thừa P10 + Kiểm định hẹp sau vá cuối)

| Hạng mục | Phạm vi kiểm thử | Kết quả thực tế | Ghi chú thời điểm |
|---|---|---|---|
| **1. Kết quả lịch sử Sandbox (P10 — baseline cũ)** | Full Backend (`92/92`), Frontend (`34` file / `162` test), AI offline (`86 passed, 1 skipped, 8 deselected`), 7-Service Sandbox (`354.92 MiB` idle, `33/33` bảng restore) | **Lịch sử (cũ)** | Chạy trước PR #7 & GHCR migration |
| **2. GitHub Actions CI của PR #7 (`d272d05` — đã merge `main`)** | `backend-build-test` (101/101), `ai-service-test` (88 unit + 9 PG/Redis integration với `--no-launch-profile -- --migrate-only`), `frontend-build-test` (162/162), `compose-and-script-validation` | **PASS (4/4)** | Đã xác nhận trên PR #7 trước đợt GHCR |
| **3. Kiểm định GHCR & Targeted Fixes hiện tại (cục bộ)** | `bash -n` 7/7 script (LF), YAML parse, `docker compose config --quiet` + per-service digest verify, `git diff --check`, mock CLI tests (`N1`–`N13` gồm REL-F01..REL-F08: psql stdin, cấm fallback `aiclassroom-postgres`, inherited `API_IMAGE_REF` bị chặn, manifest promotion journal recovery, restore bị chặn bởi `release.lock`, dotenv trùng key/inline comment/quote/`$`/`#`/CRLF) | **PASS (Static/Mock)** | Không động VPS, không kết nối Docker daemon thật, không chạy thật production restore/deploy |
| **4. Hạng mục CHƯA kiểm chứng (`NOT_RUN` / `BLOCKED`)** | Push GHCR (`ghcr.io/nguyenlongvn`), CI PR mới cho nhánh `deploy/ghcr-migration`, Jenkins pipeline runtime, SSH auto-deploy (`BLOCKED` tới Bước 21), R2 `ai-web-storage` thật + CORS, Certbot/HTTPS, Cloudflare `Full (strict)`, OAuth Production, Peak load `k6` 2 GB | **NOT_RUN / BLOCKED** | Chờ PR `deploy/ghcr-migration` CI xanh và triển khai thủ công theo 25 bước |

---

## 6. Kiểm tra Tác động tới Máy phát triển Windows

- **Các lệnh đã chạy trong P0–P11 & Audit:** Chỉ chạy `git fetch`/`merge --ff-only`, đọc/sửa file repo, `dotnet test` / `docker compose build` / `vitest` / `pytest`, chạy sandbox cô lập `smartclasshub_p10_sandbox` (đã dọn bằng `docker compose -p smartclasshub_p10_sandbox down -v`) và các DB test tạm (`aiclassroom_p1_verify`, `aiclassroom_it_p10_test`, `aiclassroom_it_narrow`, `restore_verify_tmp` — đều đã `DROP DATABASE` ngay sau test).
- **Trạng thái Docker local hiện tại (đã kiểm tra nguyên vẹn, không xóa bớt theo ràng buộc):**
  - **Containers đang chạy (7/7 untouched):** `aiclassroom-api`, `aiclassroom-ai-service`, `aiclassroom-ai-worker`, `aiclassroom-postgres`, `aiclassroom-redis`, `temporal-legal-postgres`, `thuvien_postgres`. Không còn container hay volume nào của `smartclasshub_p10_sandbox`.
  - **Images có trên máy (từ P10 + các đợt trước):** `verify-local/smartclasshub-{api,ai,web}:p10-verify`, `verify-placeholder/smartclasshub-{ai,web}:verify-sha`, `smartclass-{api,ai,web}:latest` (cộng các image dev/cũ từ `da-hocmay-*`, `aiclassroom_staging-*`, `postgres:16-alpine`, `redis:7-alpine`, `mcr.microsoft.com/dotnet/sdk:8.0`, `alpine:3.20`, v.v.).
  - **Networks & Volumes:** Chỉ còn networks/volumes sẵn có của `da-hocmay_default`, `lms_default`, `temporal-legal-graph-rag_default`, `thuvien_postgres_data`, `aiclassroom_*`.
  - **Tiến trình nền tại thời điểm kiểm tra (`21:21`):** Chỉ có `com.docker.build` (Docker Desktop daemon component) và `python` (tiến trình nền ngoài task kiểm thử này); không có `dotnet test` hay `vitest` treo.
- **Mạng Windows / WSL2 / Docker Desktop:** Dựa trên các lệnh Agent đã thực thi trong lịch sử phiên hiện tại, **không có lệnh nào chỉnh sửa DNS, Proxy, Firewall, network adapter, routing table, WSL2 hay cấu hình Docker Desktop**. *(Lưu ý: Các lần `dotnet restore` và `docker build` trước đó có tải nhiều gói NuGet/image qua mạng, có thể gây nghẽn băng thông tạm thời nếu đường truyền yếu; Agent không tự reset mạng và không tự ý xóa image cũ khi chưa có yêu cầu.)*

---

## 7. Điều kiện bắt đầu GitHub Release (Bước tiếp theo của người dùng)

1. Review diff (`git status -sb`, `git diff`) và xác nhận giữ `src/web/tsconfig.tsbuildinfo` ngoài commit.
2. Tạo nhánh **`deploy/ghcr-migration`**, stage & commit thay đổi, push nhánh và mở Pull Request vào `main` (**không push trực tiếp `main`**) theo **Bước 3 → Bước 5** trong [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md).
3. Chỉ sau khi CI **4/4 PASS**, merge vào `main`, đồng bộ `main` sạch và thực hiện **Bước 6 → Bước 25** (tạo `release-<SHA12>.env` có đủ 3 `@sha256:` digest cho mỗi lần build/push `API → AI → Web` lên `ghcr.io/nguyenlongvn` và triển khai qua vùng staging → thư mục `root:root` trên `103.146.122.70`).
