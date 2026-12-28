# Hướng dẫn Triển khai Production từng bước (25 Bước chính thức — Cho người mới DevOps)

Hướng dẫn này tuân theo **đúng 25 bước** theo nguyên tắc **Review → Commit → Push → CI PASS → Build từ commit sạch → Pull-only lên VPS**, có checkpoint kiểm tra ở cuối mỗi bước. Tuyệt đối **không build image trên VPS `2 GB RAM`**.

---

## Quy ước nơi thực thi

- **[PowerShell Windows]:** Máy phát triển Windows (`E:\nam4\DA-hocmay`), dùng SSH key `$env:USERPROFILE\.ssh\lanit_deploy` kết nối `deploy@103.146.122.70`.
- **[SSH Terminal VPS]:** Máy chủ Ubuntu 24.04 (`103.146.122.70`, user `deploy` — **không nằm trong nhóm `docker`**, dùng `sudo docker` hoặc wrapper do `root` sở hữu).
- **[GitHub] / [Docker Hub Dashboard] / [Cloudflare Dashboard] / [Jenkins Dashboard]:** Thao tác trên trình duyệt.

---

## Giai đoạn A — Chuẩn hóa Git & CI (Bước 1 – Bước 5)

### Bước 1 — Kiểm định cuối trước khi tạo bản phát hành
- **Mục tiêu:** Đảm bảo không còn lỗi cấu hình, secret lộ lọt hoặc file build rác trong hàng đợi commit.
- **Nơi thực hiện:** **[PowerShell Windows]** tại `E:\nam4\DA-hocmay`.
- **Lệnh kiểm tra:**
  ```powershell
  git status -sb
  git diff --stat src/ai-service/app/config.py
  ```
- **Kết quả mong đợi:** `src/ai-service/app/config.py` không có thay đổi; `src/web/tsconfig.tsbuildinfo` không được phép đưa vào `git add`.

### Bước 2 — Review Git Diff toàn bộ thay đổi
- **Mục tiêu:** Kiểm tra từng file sửa/mới trước khi commit; bảo đảm không có file `.env.production`, khóa riêng tư hoặc dump DB.
- **Nơi thực hiện:** **[PowerShell Windows]**.
- **Lệnh:**
  ```powershell
  git diff --stat
  git ls-files --others --exclude-standard
  ```
- **Điều kiện dừng:** Nếu thấy file chứa key thật hoặc file nhạy cảm, loại trừ ngay khỏi danh sách commit trước khi sang Bước 3.

### Bước 3 — Commit mã nguồn (từ danh sách đã review)
- **Mục tiêu:** Tạo commit sạch trên nhánh `main` để lấy SHA chính xác cho tag Docker image (không gắn tag commit cũ cho mã nguồn chưa commit).
- **Nơi thực hiện:** **[PowerShell Windows]**.
- **Lệnh (chỉ stage đúng danh sách trong mục "Danh sách file cần commit" ở [PRODUCTION_READINESS_REPORT.md](./PRODUCTION_READINESS_REPORT.md)):**
  ```powershell
  git restore --staged src/web/tsconfig.tsbuildinfo 2>$null
  git add .env.example .env.production.example .github/workflows/ci-cd.yml .gitignore Jenkinsfile `
    docker-compose.yml docker-compose.production.yml docker-compose.production.build.yml `
    deploy/nginx/ deploy/scripts/ src/ai-service/ src/api/ src/web/src/ src/web/Dockerfile src/web/.dockerignore src/web/nginx.conf `
    tests/Api.IntegrationTests/R2AndSecurityProductionTests.cs
  git status -sb
  git commit -m "chore(deploy): hoan thien Docker production, Cloudflare R2, Jenkins CI/CD va scripts van hanh"
  ```
- **Lưu ý:** Giữ `src/web/tsconfig.tsbuildinfo` ngoài commit (`git reset HEAD src/web/tsconfig.tsbuildinfo` nếu lỡ stage).

### Bước 4 — Push lên GitHub
- **Mục tiêu:** Đẩy commit sạch lên `origin/main`.
- **Nơi thực hiện:** **[PowerShell Windows]**.
- **Lệnh:** `git push origin main`
- **Kiểm tra:** `git status -sb` báo `## main...origin/main` (không còn `ahead`).

### Bước 5 — Chờ & Xác minh GitHub Actions CI Validation
- **Mục tiêu:** Xác nhận toàn bộ test Backend, AI unit/service, Frontend `tsc`/`vitest`/`build` và `compose` check trên [ci-cd.yml](../../.github/workflows/ci-cd.yml) đều **PASS**.
- **Nơi thực hiện:** **[GitHub]** → tab *Actions* → *CI Validation Pipeline*.
- **Điều kiện dừng:** Nếu CI báo đỏ, sửa lỗi trên nhánh và push lại; **không build release image** khi CI chưa xanh.

---

## Giai đoạn B — Registry, Cloudflare R2 & Build Images (Bước 6 – Bước 8)

### Bước 6 — Thiết lập Docker Hub
- **Mục tiêu:** Tạo 3 repository và phân tách token push (Jenkins/Dev) với token pull-only (VPS).
- **Nơi thực hiện:** **[Docker Hub Dashboard]**.
- **Thao tác:**
  1. Tạo 3 repository (`Private` khuyến nghị): `<DOCKERHUB_USER>/smartclasshub-api`, `<DOCKERHUB_USER>/smartclasshub-ai`, `<DOCKERHUB_USER>/smartclasshub-web`.
  2. Tạo 2 Personal Access Tokens: 1 token `Read & Write` (dùng trên Windows/Jenkins), 1 token **`Read-only`** (chỉ dùng để `sudo docker login` trên VPS).

### Bước 7 — Xác minh Cloudflare R2 Credentials, Privacy & CORS
- **Mục tiêu:** Đảm bảo bucket `ai-web-storage` ở trạng thái **Private** và cho phép trình duyệt upload/tải qua Presigned URL an toàn.
- **Nơi thực hiện:** **[Cloudflare Dashboard]** → *R2* → `ai-web-storage` → *Settings*.
- **Checklist bắt buộc:**
  1. **R2.dev subdomain = Disabled** và **Custom Domains = None** *(không bật public bucket)*.
  2. Cấu hình **CORS Policy**:
     ```json
     [
       {
         "AllowedOrigins": ["https://smartclasshub.id.vn"],
         "AllowedMethods": ["PUT", "GET", "HEAD"],
         "AllowedHeaders": ["Content-Type"],
         "ExposeHeaders": ["ETag"],
         "MaxAgeSeconds": 3600
       }
     ]
     ```
  3. Token `ai-backend-token` chỉ cấp quyền *Object Read & Write* cho đúng bucket `ai-web-storage`.
  4. Google Cloud Console: cấu hình Origin `https://smartclasshub.id.vn` và Redirect URI `https://smartclasshub.id.vn/auth/google/callback` (lưu ý `www.smartclasshub.id.vn` redirect 301 về canonical apex nên callback luôn nằm trên `https://smartclasshub.id.vn/auth/google/callback`).

### Bước 8 — Build, Verify & Push từng image từ Commit sạch
- **Mục tiêu:** Build `linux/amd64` trên máy Windows từ đúng SHA vừa push lên GitHub, kiểm tra từng image trước khi đẩy lên Docker Hub.
- **Nơi thực hiện:** **[PowerShell Windows]** tại `E:\nam4\DA-hocmay`.
- **Chuẩn bị biến (bảo đảm `git status --porcelain` không chứa sửa đổi chưa commit ở code nguồn):**
  ```powershell
  $env:DOCKER_REGISTRY_NAMESPACE = "<DOCKERHUB_USER>"
  $env:IMAGE_TAG = (git rev-parse --short=12 HEAD)
  $env:GOOGLE_CLIENT_ID = "<PUBLIC_GOOGLE_CLIENT_ID>"
  $env:POSTGRES_PASSWORD = "build_dummy"
  $env:REDIS_PASSWORD = "build_dummy"
  $env:JWT_SIGNING_KEY = "build_dummy_signing_key_at_least_32_chars"
  $env:AI_INTERNAL_API_KEY = "build_dummy_internal"
  $env:AI_ANON_SALT = "build_dummy_salt"
  docker login -u $env:DOCKER_REGISTRY_NAMESPACE
  ```
- **8.1 API (`smartclasshub-api`):**
  ```powershell
  docker compose -f docker-compose.production.yml -f docker-compose.production.build.yml build api
  docker inspect --format="{{.Architecture}}" "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-api:$($env:IMAGE_TAG)"
  docker run --rm --entrypoint sh "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-api:$($env:IMAGE_TAG)" -c "ls /app/Api.Host.dll /app/storage"
  docker push "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-api:$($env:IMAGE_TAG)"
  ```
- **8.2 AI (`smartclasshub-ai`):**
  ```powershell
  docker compose -f docker-compose.production.yml -f docker-compose.production.build.yml build ai-service
  docker inspect --format="{{.Architecture}}" "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-ai:$($env:IMAGE_TAG)"
  docker run --rm --entrypoint python "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-ai:$($env:IMAGE_TAG)" -c "import app.main, app.worker; print('AI_OK')"
  docker push "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-ai:$($env:IMAGE_TAG)"
  ```
- **8.3 Web (`smartclasshub-web`):**
  ```powershell
  docker compose -f docker-compose.production.yml -f docker-compose.production.build.yml build web
  docker run --rm --entrypoint nginx "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-web:$($env:IMAGE_TAG)" -t
  docker run --rm --entrypoint sh "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-web:$($env:IMAGE_TAG)" -c "grep -o 'http://localhost:5000' /usr/share/nginx/html/assets/*.js || echo 'CLEAN_RELATIVE_API'"
  docker push "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-web:$($env:IMAGE_TAG)"
  ```

---

## Giai đoạn C — Chuẩn bị VPS & Khởi chạy tuần tự (Bước 9 – Bước 16)

### Bước 9 — Thiết lập `/opt/smartclasshub`, quyền `sudo docker` và `.env.production`
- **Lưu ý quan trọng về SSH & Quyền VPS:**
  - Luôn kết nối bằng key Windows hiện có: `ssh -i "$env:USERPROFILE\.ssh\lanit_deploy" -o IdentitiesOnly=yes deploy@103.146.122.70`.
  - User `deploy` **không** thuộc nhóm `docker` và **không** được cấp `sudo NOPASSWD: ALL`. Trên VPS luôn dùng `sudo docker` (khi chạy tay) hoặc các wrapper do `root` sở hữu (khi tự động hóa qua Jenkins/Cron — xem [OPERATIONS_RUNBOOK.md](./OPERATIONS_RUNBOOK.md)).
- **Nơi thực hiện:** **[SSH Terminal VPS]** tạo thư mục trước, sau đó **[PowerShell Windows]** chép file cấu hình:
  ```powershell
  ssh -i "$env:USERPROFILE\.ssh\lanit_deploy" -o IdentitiesOnly=yes deploy@103.146.122.70 "sudo mkdir -p /opt/smartclasshub/deploy/scripts /opt/smartclasshub/deploy/nginx /opt/smartclasshub/backups /opt/smartclasshub/releases && sudo chown -R deploy:deploy /opt/smartclasshub"
  scp -i "$env:USERPROFILE\.ssh\lanit_deploy" -o IdentitiesOnly=yes docker-compose.production.yml .env.production.example deploy@103.146.122.70:/opt/smartclasshub/
  scp -i "$env:USERPROFILE\.ssh\lanit_deploy" -o IdentitiesOnly=yes deploy/scripts/*.sh deploy@103.146.122.70:/opt/smartclasshub/deploy/scripts/
  scp -i "$env:USERPROFILE\.ssh\lanit_deploy" -o IdentitiesOnly=yes deploy/nginx/smartclasshub.id.vn.conf deploy@103.146.122.70:/opt/smartclasshub/deploy/nginx/
  ```
- **Trên `[SSH Terminal VPS]`:**
  ```bash
  cd /opt/smartclasshub
  sed -i 's/\r$//' deploy/scripts/*.sh
  chmod 700 deploy/scripts/*.sh
  cp .env.production.example .env.production
  chmod 600 .env.production
  nano .env.production
  # Điền IMAGE_TAG=<SHA 12 ký tự ở Bước 8>, DOCKER_REGISTRY_NAMESPACE, mật khẩu PG/Redis (chữ+số),
  # JWT_SIGNING_KEY (>=32 ký tự), AI_INTERNAL_API_KEY, AI_ANON_SALT, GEMINI_API_KEY, R2_*, GOOGLE_CLIENT_*,
  # CORS_ALLOWED_ORIGINS=https://smartclasshub.id.vn, FRONTEND_BASE_URL=https://smartclasshub.id.vn, AI_WORKER_CONCURRENCY=1

  # Đăng nhập Docker Hub với token Read-only dưới quyền sudo (lưu vào /root/.docker/config.json cho sudo docker)
  sudo docker login -u <DOCKERHUB_USER>
  sudo docker compose --project-name smartclasshub --env-file .env.production -f docker-compose.production.yml config --quiet
  ```
- **Điều kiện dừng:** Nếu `config --quiet` báo lỗi hoặc thiếu biến bắt buộc, sửa `.env.production` trước khi sang Bước 10.

*(Ghi chú: Từ Bước 10 → 16, bạn có thể chạy từng bước để kiểm soát từng checkpoint, hoặc chạy `sudo bash /opt/smartclasshub/deploy/scripts/deploy_vps.sh <IMAGE_TAG>` đã gộp đúng thứ tự này.)*

```bash
# Biến rút gọn trong phiên SSH tại /opt/smartclasshub:
DC="sudo docker compose --project-name smartclasshub --env-file .env.production -f docker-compose.production.yml"
```

### Bước 10 — Khởi động PostgreSQL
```bash
$DC pull postgres
$DC up -d --no-build postgres
$DC ps postgres   # Đợi status: healthy
```
- **Kiểm tra:** `$DC exec postgres psql -U aiclassroom -d aiclassroom -c "SHOW max_connections;"` trả về `60`.

### Bước 11 — Khởi động Redis
```bash
$DC pull redis
$DC up -d --no-build redis
$DC ps redis      # Đợi status: healthy
```
- **Kiểm tra:** `noeviction` và `maxmemory 128mb` có hiệu lực.

### Bước 12 — Chạy EF Core Migration (`--migrate-only`)
```bash
$DC pull api
$DC run --rm migrate
echo "MIGRATE_EXIT=$?"
```
- **Điều kiện dừng:** Nếu `MIGRATE_EXIT` khác `0`, **DỪNG NGAY** và kiểm tra `$DC logs migrate` / `.env.production`. Tuyệt đối không bật `api` nếu migration lỗi.

### Bước 13 — Khởi động Backend API
```bash
$DC up -d --no-deps --no-build api
$DC ps api        # Đợi status: healthy
```

### Bước 14 — Khởi động AI Service
```bash
$DC pull ai-service
$DC up -d --no-deps --no-build ai-service
$DC ps ai-service # Đợi status: healthy
```

### Bước 15 — Khởi động AI Worker
```bash
$DC up -d --no-deps --no-build ai-worker
$DC ps ai-worker  # Đợi status: healthy
$DC exec ai-worker celery -A app.worker.celery_app inspect ping --timeout 5
```

### Bước 16 — Khởi động Web Container (`127.0.0.1:8088:80`)
```bash
$DC pull web
$DC up -d --no-deps --no-build web
$DC ps web
sudo bash /opt/smartclasshub/deploy/scripts/smoke_test.sh
```
- **Kết quả mong đợi:** In ra `[smoke] ALL SMOKE CHECKS PASSED.`.

---

## Giai đoạn D — Nginx Host, HTTPS, Cloudflare & Nghiệm thu Live (Bước 17 – Bước 20)

### Bước 17 — Cấu hình Nginx Host trên Ubuntu VPS
- **Điều kiện trước:** Trên **[Cloudflare Dashboard]**, bản ghi `A smartclasshub.id.vn` và `CNAME www` vẫn đang để **DNS only (đám mây xám)**.
- **Nơi thực hiện:** **[SSH Terminal VPS]**.
  ```bash
  sudo apt-get update && sudo apt-get install -y nginx certbot python3-certbot-nginx
  sudo mkdir -p /var/www/certbot
  sudo tee /etc/nginx/sites-available/smartclasshub.id.vn.conf >/dev/null <<'EOF'
  server {
      listen 80;
      listen [::]:80;
      server_name smartclasshub.id.vn www.smartclasshub.id.vn;
      location ^~ /.well-known/acme-challenge/ { root /var/www/certbot; }
      location / { proxy_pass http://127.0.0.1:8088; proxy_set_header Host $host; }
  }
  EOF
  sudo ln -sf /etc/nginx/sites-available/smartclasshub.id.vn.conf /etc/nginx/sites-enabled/smartclasshub.id.vn.conf
  sudo rm -f /etc/nginx/sites-enabled/default
  sudo nginx -t && sudo systemctl reload nginx
  ```

### Bước 18 — Cấp chứng chỉ HTTPS Let's Encrypt
- **Nơi thực hiện:** **[SSH Terminal VPS]**.
  ```bash
  sudo certbot certonly --webroot -w /var/www/certbot -d smartclasshub.id.vn -d www.smartclasshub.id.vn
  sudo cp /opt/smartclasshub/deploy/nginx/smartclasshub.id.vn.conf /etc/nginx/sites-available/smartclasshub.id.vn.conf
  sudo nginx -t && sudo systemctl reload nginx
  sudo certbot renew --dry-run
  ```
- **Kiểm tra từ máy Windows:** `curl.exe -I https://smartclasshub.id.vn/health` trả `HTTP/2 200` (không lỗi SSL); `https://www.smartclasshub.id.vn` trả `301` về `https://smartclasshub.id.vn`.

### Bước 19 — Bật Cloudflare Proxy (`Full (strict)`)
- **Nơi thực hiện:** **[Cloudflare Dashboard]** → *SSL/TLS* → chọn **`Full (strict)`** *(cấm chọn Flexible)* → *DNS* → bật **Proxied (đám mây cam)** cho `@` và `www`.
- **Nơi thực hiện tiếp:** **[SSH Terminal VPS]** — Bỏ chú thích khối `set_real_ip_from ...` & `real_ip_header CF-Connecting-IP;` trong `/etc/nginx/sites-available/smartclasshub.id.vn.conf`, rồi `sudo nginx -t && sudo systemctl reload nginx`.

### Bước 20 — Smoke Test tổng thể & Kiểm thử Cloudflare R2 thật
- **Nơi thực hiện:** Trình duyệt + **[SSH Terminal VPS]**.
- **Kiểm tra bắt buộc:**
  1. Mở `https://smartclasshub.id.vn`, xác nhận DevAuth không hiển thị, đăng nhập mật khẩu và Google OAuth hoạt động đúng.
  2. Upload học liệu PDF (nhỏ hơn 50 MB) và thử upload file > 50 MB / file `.exe` đổi đuôi `.pdf`: kiểm tra file hợp lệ tải được qua Presigned URL `r2.cloudflarestorage.com` (không lộ JWT Backend lên R2), file vi phạm bị từ chối và xóa khỏi bucket.
  3. Kiểm tra trực tiếp URL R2 không có chữ ký (`https://<bucket>.../key`) trả `403/AccessDenied` (xác nhận bucket private).
  4. Tạo bài làm và xác minh AI Service/Worker xử lý bình thường.

---

## Giai đoạn E — Jenkins CI/CD & Vận hành (Bước 21 – Bước 25)

### Bước 21 — Thiết lập Jenkins CI/CD (Build Agent riêng, không cài lên VPS 2 GB)
- **Kiến trúc Agent & NAT:**
  - `Jenkinsfile` yêu cầu **Linux Docker Agent** (`JENKINS_AGENT_LABEL=linux-docker`, có `dotnet 8`, `python3`, `node`, `docker`, `trivy`, `sshagent`).
  - Nếu bạn chạy Jenkins trên máy Windows cá nhân dùng WSL2/Docker Agent sau NAT/router gia đình: **không mở port công khai router về Jenkins**. Hãy bật **SCM Polling** trên Jenkins (ví dụ `H/5 * * * *`) hoặc dùng Cloudflare Tunnel có xác thực nếu muốn webhook; máy chạy Jenkins phải đang bật thì pipeline mới chạy.
- **Credentials trên [Jenkins Dashboard]** *(Manage Jenkins → Credentials)*:
  1. `dockerhub-credentials` (*Username with password*): Tài khoản + token Docker Hub `Read & Write`.
  2. `smartclasshub-vps-ssh` (*SSH Username with private key*): Tạo cặp SSH key riêng cho Jenkins (thêm public key vào `/home/deploy/.ssh/authorized_keys` trên VPS; không dùng chung key cá nhân `lanit_deploy`).
  3. `smartclasshub-known-hosts` (*Secret file*): Kiểm tra fingerprint trên VPS (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) đối chiếu khớp với output của `ssh-keyscan -t ed25519 -H 103.146.122.70` trước khi tải file lên Jenkins.
- **Quyền deploy cho Jenkins trên VPS:** Cài wrapper chỉ định danh thuộc `root` (`/usr/local/sbin/smartclasshub-deploy` — chi tiết trong [OPERATIONS_RUNBOOK.md](./OPERATIONS_RUNBOOK.md)) thay vì cấp `NOPASSWD: ALL`.
- **Security Gate:** `Jenkinsfile` mặc định **chặn release nếu thiếu `trivy`** (trừ khi release manager bật thủ công tham số `ALLOW_UNSCANNED_RELEASE=true`).

### Bước 22 — Monitoring VPS
- **Lệnh (`[SSH Terminal VPS]`):** `sudo bash /opt/smartclasshub/deploy/scripts/monitor_vps.sh`
- Kiểm tra RAM, Swap (`<= 1 GiB`), Disk (`trống > 5 GB`), `OOMKilled=false`, `PG active_connections < 60`, Redis `noeviction`, Celery `pong`, hạn SSL Certbot.

### Bước 23 — Thiết lập Backup tự động
- **Nơi thực hiện:** **[SSH Terminal VPS]** — tạo cron chạy dưới quyền `root` tại `/etc/cron.d/smartclasshub-backup` (không phụ thuộc `$PWD` hay nhóm `docker` của user `deploy`):
  ```bash
  sudo tee /etc/cron.d/smartclasshub-backup >/dev/null <<'EOF'
  0 2 * * * root COMPOSE_PROJECT_NAME=smartclasshub DEPLOY_DIR=/opt/smartclasshub /bin/bash /opt/smartclasshub/deploy/scripts/backup_postgres.sh >> /opt/smartclasshub/backups/backup.log 2>&1
  EOF
  sudo chmod 644 /etc/cron.d/smartclasshub-backup
  sudo bash /opt/smartclasshub/deploy/scripts/backup_postgres.sh
  ```

### Bước 24 — Kiểm thử Restore trên Sandbox
- **Lệnh (`[SSH Terminal VPS]`):**
  ```bash
  LATEST=$(ls -1t /opt/smartclasshub/backups/*.sql.gz | head -n 1)
  sudo bash /opt/smartclasshub/deploy/scripts/restore_postgres.sh "$LATEST" sandbox
  ```
- **Kết quả mong đợi:** In ra `tables_restored` đầy đủ rồi tự xóa DB tạm.

### Bước 25 — Kiểm thử Rollback ứng dụng
- **Lệnh (`[SSH Terminal VPS]`):**
  ```bash
  sudo bash /opt/smartclasshub/deploy/scripts/rollback_vps.sh <previous_image_tag>
  ```
- **Lưu ý:** Chỉ rollback app container khi schema DB tương thích ngược với bản cũ; xem thêm quy trình kiểm tra migration tại [OPERATIONS_RUNBOOK.md](./OPERATIONS_RUNBOOK.md).
