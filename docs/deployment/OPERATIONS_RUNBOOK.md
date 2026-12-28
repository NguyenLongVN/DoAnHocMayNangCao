# Sổ tay Vận hành, Phân quyền VPS, Resource Budget, Backup & Rollback

Tài liệu vận hành cho Ubuntu 24.04 VPS (`103.146.122.70`, `2 vCPU`, `2 GB RAM`, `2 GB Swap`, `40 GB SSD`), user `deploy` (SSH key, **không thuộc nhóm `docker`**).

---

## 1. Kiến trúc phân quyền VPS (`deploy` + `sudo docker`, không `NOPASSWD: ALL`)

- **Thực tế VPS:** User `deploy` dùng SSH key, root SSH & password SSH đã khóa, `deploy` không nằm trong nhóm `docker` (mọi lệnh Docker cần `sudo docker`).
- **Rủi ro cần tránh:**
  - Tuyệt đối **không** thêm `deploy` vào nhóm `docker` và **không** cấp `deploy ALL=(ALL) NOPASSWD: ALL` hoặc `NOPASSWD: /usr/bin/docker *`, vì bất kỳ user nào chạy được `docker run -v /:/host` đều có thể leo thang đặc quyền `root` ngay lập tức.
- **Hai phương án triển khai phù hợp (chọn 1):**
  - **Phương án 1 — Staging `deploy` + Production `root:root` + Chạy tay có xác thực *(Mặc định bắt buộc)*:**
    - `deploy` chỉ sở hữu thư mục upload staging `/opt/smartclasshub-staging` (`deploy:deploy`, `chmod 750`).
    - Toàn bộ thư mục chạy production `/opt/smartclasshub` (bao gồm `deploy/scripts/`, `docker-compose.production.yml`, `.env.production`, `releases/`, `backups/`), thư mục log `/var/log/smartclasshub` và thư mục khóa `/run/lock/smartclasshub` đều thuộc **`root:root`** (`chmod 750`/`700`/`600`), **không cho `deploy` ghi tùy ý**.
    - Admin kiểm tra artifact/diff/manifest từ staging trước khi `sudo install -o root -g root ...` vào `/opt/smartclasshub`, rồi chạy:
      `sudo /bin/bash /opt/smartclasshub/deploy/scripts/deploy_vps.sh <SHA12> /opt/smartclasshub/releases/release-<SHA12>.env`
    - Jenkins chạy chế độ `MANUAL_HANDOVER` (build, scan, push GHCR, lưu trữ `release-manifest.env`); `AUTO_SSH_BLOCKED` luôn bị khóa cho tới Bước 21.
    - Cron backup chạy `/etc/cron.d/smartclasshub-backup` của `root`, thực thi `/opt/smartclasshub/deploy/scripts/backup_postgres.sh` (thuộc `root:root`, `700`) và ghi vào `/var/log/smartclasshub/backup.log`.
  - **Phương án 2 — Tự động hóa SSH qua Jenkins bằng Wrapper Script thuộc `root` *(hiện tại `BLOCKED` cho tới Bước 21)*:**
    - Chỉ mở khóa khi đã thiết lập đầy đủ vùng upload staging cô lập thuộc `deploy`, kiểm tra chữ ký/checksum artifact từ `root`, và khóa chặt quyền sở hữu `root:root` toàn bộ cây `/opt/smartclasshub` và thư mục cha. Không dùng `NOPASSWD: ALL`, không dùng `NOPASSWD: /usr/bin/docker *`, không thêm `deploy` vào nhóm `docker`.
- **Cơ chế An toàn Deploy, Rollback, Restore & Backup (`_common.sh`, `deploy_vps.sh`, `rollback_vps.sh`, `backup_postgres.sh`, `restore_postgres.sh`):**
  - **Khóa độc quyền & chống deadlock (`flock`):** `deploy_vps.sh`, `rollback_vps.sh` và `restore_postgres.sh` dùng chung `/run/lock/smartclasshub/release.lock` (`root:root`, `700`). `backup_postgres.sh` dùng `/run/lock/smartclasshub/backup.lock`; khi chạy độc lập từ cron sẽ kiểm tra `release.lock` để không đua với migration/restore, còn khi chạy từ `deploy_vps.sh` (`SMARTCLASSHUB_RELEASE_LOCK_HELD=1`) sẽ không tự khóa chính mình.
  - **Dotenv an toàn (REL-F08):** Không dùng `source` hay `eval` dưới quyền `root`; từ chối key trùng lặp, cú pháp ngoài `KEY=VALUE`, ký tự nội suy/comment trên metadata và biến điều khiển nguy hiểm (`DOCKER_HOST`, `COMPOSE_FILE`, `PG*`, `PATH`...). `build_effective_compose_env` chuẩn hóa CRLF → LF, giữ nguyên các dòng secret còn lại và chỉ ghi đè release/digest refs qua file tạm quyền `600` (tự xóa khi thoát).
  - **Digest pinning & Identity verify:** Bắt buộc manifest chứa full SHA40, SHA12, namespace `ghcr.io/nguyenlongvn` và 3 `@sha256:` digest đúng repository; khóa cả biến môi trường tiến trình lẫn file env hiệu lực, kiểm tra resolved image của 5 service Compose (không in secret) trước `pull`/`migrate`, verify digest sau pull và verify container `.Image`/`.Config.Image` sau khi chạy.
  - **Promotion journal & Rollback semantics (REL-F04):** Ghi nhận trạng thái chuyển manifest trong `releases/.promotion-in-progress.env` kèm bản dự phòng tại `releases/.recovery/` trước khi cập nhật `release-<tag>.env`, `previous.env` và `current.env` (không coi nhiều lệnh `mv` là một transaction đơn). Khi `rollback_vps.sh` thành công, `previous.env` được giữ nguyên về bản nền đã xác minh và `current.env` vừa bị thay thế được lưu sang `rolled-back-from-<old_tag>.env` để lần rollback tiếp theo không vô tình lùi ngược về bản lỗi.
  - **Pre-migration backup gate 4 tầng:** Kiểm tra đồng thời container (kể cả stopped), volume `prod_postgres_data`, manifest/migration metadata và đếm bảng trong schema `public` (không fallback về `aiclassroom-postgres`).
  - **Quiescence / Maintenance Policy (REL-F07):** Triển khai tuần tự trên 1 VPS 2 GB RAM **không phải zero-downtime** (có gián đoạn ngắn khi restart container). Với migration không tương thích ngược, bắt buộc dùng `--quiesce-before-migrate` (`QUIESCE_APP_BEFORE_MIGRATE=true`) để dừng `web`, `ai-worker`, `ai-service`, `api` trước khi backup & migrate.
  - **Lưu log migration:** Mỗi lần chạy `migrate` ghi log chi tiết vào `/var/log/smartclasshub/migrate-<SHA12>-<timestamp>.log`.
- **Lưu ý Credential Store GHCR trên VPS:** Vì `sudo docker` đọc cấu hình tại `/root/.docker/config.json` (khác `/home/deploy/.docker/config.json`), khi đăng nhập token **`read:packages`** trên VPS phải chạy `printf '%s' "$GHCR_READ_TOKEN" | sudo docker login ghcr.io -u NguyenLongVN --password-stdin`.

---

## 2. Kiểm định Resource Budget trên VPS 2 GB RAM (+ 2 GB Swap)

| Container | `mem_limit` trong Compose | RAM đo lúc Idle (Sandbox) | Ghi chú tài nguyên |
|---|---:|---:|---|
| `api` (.NET 8 + Hangfire 4 workers) | `700 MiB` | `107.8 MiB` | Npgsql pool tối đa `20` kết nối |
| `ai-worker` (Celery `--concurrency=1`) | `320 MiB` | `97.15 MiB` | `prefetch=1`, recycle sau `100` task, DB pool `2+3=5` |
| `ai-service` (FastAPI) | `256 MiB` | `84.15 MiB` | DB pool `3+5=8` |
| `postgres` (`postgres:16-alpine`) | `320 MiB` | `51.12 MiB` | `max_connections=60`, `shared_buffers=128MB`, `work_mem=4MB` |
| `redis` (`redis:7-alpine`) | `192 MiB` | `4.93 MiB` | `--maxmemory 128mb --maxmemory-policy noeviction` |
| `web` (Nginx + SPA) | `96 MiB` | `9.77 MiB` | Static files + reverse proxy |
| **Tổng giới hạn container** | **`1,884 MiB`** | **`354.92 MiB`** | *(Chưa tính OS Ubuntu + Host Nginx + Docker daemon ~400–550 MiB)* |

### Đánh giá áp lực bộ nhớ & Rủi ro thực tế
- **Phân biệt số liệu đã đo vs chưa đo:** Con số `354.92 MiB` là **RAM idle đo thực tế** trong sandbox `smartclasshub_p10_sandbox` ngay sau khởi động; **tải đỉnh (peak load)** trên VPS thật chưa được đo bằng `k6` trên máy 2 GB.
- **Ý nghĩa của tổng `mem_limit = 1,884 MiB`:** `mem_limit` là mức **trần tối đa (cap)** của từng container để ngăn 1 container rò bộ nhớ kéo sập cả VPS, **không phải** tổng RAM tất cả container cấp phát cùng lúc. Tuy nhiên nếu cả `api` + `ai-worker` + `postgres` cùng chạm gần trần cùng 1 thời điểm (ví dụ import PDF lớn qua `PdfPig` cùng lúc nhiều người nộp bài thi + chạy AI), tổng RAM có thể vượt `2 GB` vật lý và tràn sang **`2 GB Swap`** (`Swap` là lớp đệm chống OOM, nhưng nếu tràn Swap nặng web sẽ chậm).
- **Quy tắc an toàn:** Không hạ thấp `mem_limit` thêm nếu chưa có số đo tải thật (đặc biệt `api` cần trần `700 MiB` khi parse DOCX/PDF 10 MB bằng `PdfPig` và `ai-worker` cần `320 MiB` khi dựng đồ thị NetworkX + Pandas/Pydantic). Luôn giám sát `SwapUsed` và `OOMKilled` qua [monitor_vps.sh](../../deploy/scripts/monitor_vps.sh).

---

## 3. Giám sát, Logging & Health

```bash
sudo bash /opt/smartclasshub/deploy/scripts/monitor_vps.sh
```

- **Log rotation:** `max-size: 20m`, `max-file: 5` cho mỗi container (10m x 3 cho `migrate`).
- **Redaction & Health:** `SensitiveDataRedactor` che token/password/R2 key/presigned URL/đáp án; `/health` ở Production ẩn toàn bộ `Exception.Message` (`error: null`); `/health/live` phục vụ kiểm tra sống không chạm DB.

---

## 4. Backup, Off-site Storage & Restore

### 4.1. Quyền & Working Directory của Backup Cron
- File cron `/etc/cron.d/smartclasshub-backup` chạy dưới quyền `root` với script thuộc `root:root` (`/opt/smartclasshub/deploy/scripts/backup_postgres.sh`), đường dẫn tuyệt đối và log tại `/var/log/smartclasshub/backup.log`.
- Script [backup_postgres.sh](../../deploy/scripts/backup_postgres.sh) dùng `umask 077`, đọc metadata DB không dùng `source`, tạo thư mục quyền `700`, ghi `.tmp`, kiểm tra `gzip -t`, đặt quyền `600`, đổi tên atomic rồi mới xóa file cũ quá `14` ngày.

### 4.2. Backup ngoài VPS (Off-site) & Encryption — Lưu ý xác minh R2
- **Tuyệt đối không** dùng chung bucket `ai-web-storage` (chứa tệp học liệu/bài nộp người dùng) làm nơi chứa bản sao lưu PostgreSQL.
- Nếu lưu backup lên Cloudflare R2, tạo bucket riêng (ví dụ `smartclasshub-db-backups`). **Trước khi cấu hình tự động:** phải tự xác minh trong Cloudflare Dashboard xem gói tài khoản của bạn hỗ trợ Object Versioning / Lifecycle Rules ra sao và kiểm tra tập quyền tối thiểu của R2 API Token cho tool đẩy backup (ví dụ `rclone` hoặc `aws s3 cp` cần quyền Write; nếu script tự đối soát lại checksum/file trên cloud sau khi upload thì token sẽ cần thêm quyền Read hoặc tách làm 2 bước; đồng thời nên mã hóa file `.sql.gz` bằng `gpg`/`age` trước khi đẩy ra khỏi VPS).

### 4.3. Kiểm thử Restore & Tương thích Migration
- **Kiểm thử định kỳ trên sandbox (không đè Production):**
  ```bash
  sudo bash /opt/smartclasshub/deploy/scripts/restore_postgres.sh /opt/smartclasshub/backups/<file>.sql.gz sandbox
  ```
- **Cảnh báo tương thích ngược sau Migration:** Không phải mọi EF Core migration đều tự động tương thích ngược (ví dụ migration thêm cột `NOT NULL` mới, đổi ràng buộc `chk_users_sys_role` hay xóa/đổi tên cột). Do đó:
  - Luôn backup ngay trước khi chạy migration mới (đã tích hợp vào Bước 3 của [deploy_vps.sh](../../deploy/scripts/deploy_vps.sh)).
  - Khi cần rollback bằng [rollback_vps.sh](../../deploy/scripts/rollback_vps.sh), **phải kiểm tra xem bản migration mới vừa chạy có phá vỡ phiên bản app cũ hay không** trước khi truyền `--confirm-schema-compatible`; script yêu cầu manifest đã kiểm chứng (full SHA, SHA12, namespace, đủ 3 `@sha256:` digests), verify running image identity + health checks + `smoke_test.sh` đạt mới cập nhật `current.env` (giữ nguyên `previous.env`, lưu bản cũ sang `rolled-back-from-<old_tag>.env`), và không tự động khôi phục DB. Nếu cần khôi phục DB thật bằng [restore_postgres.sh](../../deploy/scripts/restore_postgres.sh), phải truyền cả `--confirm-production` và `CONFIRM_PRODUCTION_RESTORE_DB=<db_name>` để script giữ khóa `release.lock`, dừng `web/ai-worker/ai-service/api` ngăn reconnect và chạy SQL qua `psql` stdin với `ON_ERROR_STOP=1`. Nếu xảy ra lỗi giữa chừng khi rollback hoặc manifest promotion bị ngắt (`.promotion-in-progress.env`), kiểm tra container trạng thái hiện tại, log và khôi phục metadata từ `releases/.recovery/`.
