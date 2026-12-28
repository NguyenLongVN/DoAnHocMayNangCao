# Sổ tay Vận hành, Phân quyền VPS, Resource Budget, Backup & Rollback

Tài liệu vận hành cho Ubuntu 24.04 VPS (`103.146.122.70`, `2 vCPU`, `2 GB RAM`, `2 GB Swap`, `40 GB SSD`), user `deploy` (SSH key, **không thuộc nhóm `docker`**).

---

## 1. Kiến trúc phân quyền VPS (`deploy` + `sudo docker`, không `NOPASSWD: ALL`)

- **Thực tế VPS:** User `deploy` dùng SSH key, root SSH & password SSH đã khóa, `deploy` không nằm trong nhóm `docker` (mọi lệnh Docker cần `sudo docker`).
- **Rủi ro cần tránh:**
  - Tuyệt đối **không** thêm `deploy` vào nhóm `docker` và **không** cấp `deploy ALL=(ALL) NOPASSWD: ALL` hoặc `NOPASSWD: /usr/bin/docker *`, vì bất kỳ user nào chạy được `docker run -v /:/host` đều có thể leo thang đặc quyền `root` ngay lập tức.
- **Hai phương án triển khai phù hợp (chọn 1):**
  - **Phương án 1 — Chạy tay có xác thực (An toàn nhất cho đồ án / nhóm nhỏ):**
    - `deploy` tạo `/opt/smartclasshub` qua `sudo` (`sudo chown -R deploy:deploy /opt/smartclasshub`), giữ quyền chỉnh file deploy.
    - Mỗi lần deploy/rollback/monitor thủ công, admin gõ `sudo bash /opt/smartclasshub/deploy/scripts/deploy_vps.sh <TAG>` và nhập mật khẩu `sudo`.
    - Jenkins vẫn chạy CI, build, Trivy scan, push Docker Hub và dừng ở Approval Gate; admin tự chạy 1 lệnh `deploy_vps.sh` trên VPS.
    - Cron backup chạy dưới `/etc/cron.d/smartclasshub-backup` của `root` nên **không cần `NOPASSWD` cho `deploy`**.
  - **Phương án 2 — Tự động hóa SSH qua Jenkins bằng Wrapper Script thuộc `root`:**
    - Tạo wrapper cố định thuộc `root:root` (`chmod 750 /usr/local/sbin/smartclasshub-deploy`) chỉ gọi đúng script cố định (nhận duy nhất tham số `<IMAGE_TAG>` đã kiểm tra định dạng `[a-zA-Z0-9._-]+`, chặn injection):
      ```bash
      sudo tee /usr/local/sbin/smartclasshub-deploy >/dev/null <<'EOF'
      #!/usr/bin/env bash
      set -euo pipefail
      TAG="${1:-}"
      if [[ ! "$TAG" =~ ^[a-zA-Z0-9._-]{1,64}$ ]]; then
        echo "Invalid IMAGE_TAG" >&2; exit 1
      fi
      exec /bin/bash /opt/smartclasshub/deploy/scripts/deploy_vps.sh "$TAG"
      EOF
      sudo chown root:root /usr/local/sbin/smartclasshub-deploy
      sudo chmod 750 /usr/local/sbin/smartclasshub-deploy
      ```
    - Và chỉ cấp `sudoers` đúng 1 dòng lệnh đó (dùng `sudo visudo -f /etc/sudoers.d/smartclasshub`):
      ```text
      deploy ALL=(root) NOPASSWD: /usr/local/sbin/smartclasshub-deploy *
      ```
    - **Lưu ý bảo mật bổ sung cho Phương án 2:** Để tránh user `deploy` tự sửa nội dung `/opt/smartclasshub/deploy/scripts/deploy_vps.sh` hoặc `.env.production` rồi leo thang thành `root`, cần đặt chủ sở hữu `/opt/smartclasshub/deploy/scripts/` và `docker-compose.production.yml` là **`root:deploy` với quyền `750`/`640`** (chỉ `root` được ghi, hoặc Jenkins `scp` vào thư mục tạm rồi wrapper kiểm tra). Nếu muốn đơn giản và an toàn tuyệt đối khi chưa thiết lập owner `root:deploy`, hãy dùng **Phương án 1**.
- **Lưu ý Credential Store Docker Hub trên VPS:** Vì `sudo docker` đọc cấu hình tại `/root/.docker/config.json` (khác `/home/deploy/.docker/config.json`), khi đăng nhập token **Read-only** trên VPS phải chạy `sudo docker login -u <DOCKERHUB_USER>`.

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
- File cron `/etc/cron.d/smartclasshub-backup` chạy dưới quyền `root` với đường dẫn tuyệt đối (`DEPLOY_DIR=/opt/smartclasshub`, không phụ thuộc thư mục làm việc hiện tại của `cron`).
- Script [backup_postgres.sh](../../deploy/scripts/backup_postgres.sh) dùng `umask 077`, tạo thư mục quyền `700`, ghi `.tmp`, kiểm tra `gzip -t`, đặt quyền `600`, đổi tên atomic rồi mới xóa file cũ quá `14` ngày.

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
  - Khi cần rollback bằng [rollback_vps.sh](../../deploy/scripts/rollback_vps.sh), **phải kiểm tra xem bản migration mới vừa chạy có phá vỡ phiên bản app cũ hay không** trước khi lùi container; nếu schema không tương thích ngược, phải đánh giá khôi phục DB có chủ đích bằng bản backup trước migration (có nguy cơ mất dữ liệu phát sinh sau thời điểm backup).
