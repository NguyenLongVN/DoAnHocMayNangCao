# Hướng dẫn Triển khai Production từng bước (25 Bước chính thức — Cho người mới DevOps)

Hướng dẫn này tuân theo **đúng 25 bước** theo nguyên tắc **Review → Commit → Push → CI PASS → Build từ commit sạch → Pull-only lên VPS**, có checkpoint kiểm tra ở cuối mỗi bước. Tuyệt đối **không build image trên VPS `2 GB RAM`**.

---

## Quy ước nơi thực thi

- **[PowerShell Windows]:** Máy phát triển Windows (`E:\nam4\DA-hocmay`), dùng SSH key `$env:USERPROFILE\.ssh\lanit_deploy` kết nối `deploy@103.146.122.70`.
- **[SSH Terminal VPS]:** Máy chủ Ubuntu 24.04 (`103.146.122.70`, user `deploy` — **không nằm trong nhóm `docker`**, dùng `sudo docker` hoặc wrapper do `root` sở hữu).
- **[GitHub] / [GitHub Packages (GHCR)] / [Cloudflare Dashboard] / [Jenkins Dashboard]:** Thao tác trên trình duyệt.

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

### Bước 3 — Tạo nhánh `deploy/ghcr-migration` và Commit mã nguồn sạch
- **Mục tiêu:** Đóng gói thay đổi trên nhánh phát hành riêng, tuyệt đối **không push trực tiếp lên `main`**.
- **Nơi thực hiện:** **[PowerShell Windows]**.
- **Lệnh (tạo nhánh, kiểm tra danh sách staging chính xác và giữ `src/web/tsconfig.tsbuildinfo` ngoài commit):**
  ```powershell
  git checkout -b deploy/ghcr-migration
  git restore --staged src/web/tsconfig.tsbuildinfo 2>$null
  git add .env.production.example .github/workflows/ci-cd.yml Jenkinsfile `
    docker-compose.production.yml `
    deploy/scripts/_common.sh deploy/scripts/deploy_vps.sh deploy/scripts/rollback_vps.sh `
    deploy/scripts/backup_postgres.sh deploy/scripts/restore_postgres.sh deploy/scripts/monitor_vps.sh `
    docs/deployment/README.md docs/deployment/DEPLOYMENT_GUIDE.md `
    docs/deployment/OPERATIONS_RUNBOOK.md docs/deployment/PRODUCTION_READINESS_REPORT.md
  git status -sb
  git commit -m "chore(deploy): harden GHCR migration, digest-pinned deploy/rollback and root trust boundary"
  ```
- **Lưu ý:** Giữ `src/web/tsconfig.tsbuildinfo` ngoài commit (`git reset HEAD src/web/tsconfig.tsbuildinfo` nếu lỡ stage).

### Bước 4 — Push nhánh & Tạo Pull Request
- **Mục tiêu:** Đẩy nhánh `deploy/ghcr-migration` lên GitHub và mở Pull Request vào `main`.
- **Nơi thực hiện:** **[PowerShell Windows]** + **[GitHub]**.
- **Lệnh:** `git push -u origin deploy/ghcr-migration`
- **Thao tác:** Mở Pull Request từ `deploy/ghcr-migration` → `main` trên GitHub.

### Bước 5 — Chờ CI 4/4 PASS, Merge `main` & Đồng bộ SHA Release
- **Mục tiêu:** Xác nhận toàn bộ 4 job trong [ci-cd.yml](../../.github/workflows/ci-cd.yml) (`backend-build-test`, `ai-service-test`, `frontend-build-test`, `compose-and-script-validation`) đều **PASS** trước khi merge `main` và lấy SHA phát hành.
- **Nơi thực hiện:** **[GitHub]** → Pull Request Checks → Merge → **[PowerShell Windows]**.
- **Đồng bộ `main` sạch sau khi merge PR:**
  ```powershell
  git checkout main
  git pull --ff-only origin main
  git status -sb          # Phải là ## main...origin/main và working tree sạch
  git rev-parse HEAD      # SHA release chính thức lấy từ main sau merge
  ```
- **Điều kiện dừng:** Nếu CI chưa **4/4 PASS** hoặc `git status --porcelain` trên `main` không rỗng, **không** chuyển sang Bước 8.

---

## Giai đoạn B — GHCR Registry, Cloudflare R2 & Build Images (Bước 6 – Bước 8)

### Bước 6 — Thiết lập GitHub Container Registry (GHCR)
- **Mục tiêu:** Dùng GHCR (`ghcr.io/nguyenlongvn`) cho 3 application images và tách biệt token push (Windows/Jenkins) với token pull-only (VPS). *(Official base images `postgres:16-alpine`, `redis:7-alpine`, `dotnet/*`, `python:*`, `node:*`, `nginx:*` giữ nguyên từ upstream).*
- **Nơi thực hiện:** **[GitHub]** → *Settings → Developer settings → Personal access tokens → Tokens (classic)* & *Packages*.
- **Thao tác:**
  1. Tài khoản đăng nhập GHCR: username **`NguyenLongVN`**, namespace image (chữ thường): **`ghcr.io/nguyenlongvn`**.
  2. Ba application images chính thức (không dùng `:latest`):
     - `ghcr.io/nguyenlongvn/smartclasshub-api:<SHA12>` (dùng chung cho `api` và `migrate`)
     - `ghcr.io/nguyenlongvn/smartclasshub-ai:<SHA12>` (dùng chung cho `ai-service` và `ai-worker`)
     - `ghcr.io/nguyenlongvn/smartclasshub-web:<SHA12>`
  3. Phân tách PAT classic (tuyệt đối không đưa token vào source code, Docker image, `build-args` hay lưu vào lịch sử lệnh):
     - **Windows:** PAT classic có scope `write:packages` (đã đăng nhập qua `--password-stdin`).
     - **VPS (Pull-only):** PAT classic riêng chỉ cấp scope **`read:packages`**.
     - **Jenkins:** PAT classic riêng cấp `write:packages` lưu trong credential ID `ghcr-credentials`.
  4. **Lưu ý vòng đời package trên GHCR:** Các package (`smartclasshub-api`, `smartclasshub-ai`, `smartclasshub-web`) chỉ được tạo tự động khi push image lần đầu ở Bước 8. Ngay sau khi push lần đầu, vào tab *Packages* kiểm tra **Visibility = `Private`** và liên kết từng package với repository **`NguyenLongVN/DoAnHocMayNangCao`** (*Package settings → Connect repository*).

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

### Bước 8 — Build, Verify, Push từng image & Tạo Release Manifest từ `main` sạch
- **Mục tiêu:** Build `linux/amd64` trên máy Windows từ đúng SHA trên `main` sau merge; build, kiểm tra và push **lần lượt từng image `API → AI → Web`** lên GHCR (`ghcr.io/nguyenlongvn`), thu thập registry digest (`RepoDigests`) và xuất `release-manifest.env` (không phụ thuộc Jenkins).
- **Nơi thực hiện:** **[PowerShell Windows]** tại `E:\nam4\DA-hocmay`.
- **Chuẩn bị biến (bảo đảm đang ở `main` đồng bộ và `git status --porcelain` rỗng):**
  ```powershell
  $ErrorActionPreference = "Stop"
  if (git status --porcelain) { throw "Working tree is dirty! Commit/merge cleanly first." }
  $FULL_SHA = (git rev-parse HEAD).Trim()
  $env:DOCKER_REGISTRY_NAMESPACE = "ghcr.io/nguyenlongvn"
  $env:IMAGE_TAG = $FULL_SHA.Substring(0, 12)
  $env:GOOGLE_CLIENT_ID = "<PUBLIC_GOOGLE_CLIENT_ID>"
  $env:POSTGRES_PASSWORD = "build_dummy"
  $env:REDIS_PASSWORD = "build_dummy"
  $env:JWT_SIGNING_KEY = "build_dummy_signing_key_at_least_32_chars"
  $env:AI_INTERNAL_API_KEY = "build_dummy_internal"
  $env:AI_ANON_SALT = "build_dummy_salt"
  ```
- **8.1 API (`smartclasshub-api`):**
  ```powershell
  docker compose -f docker-compose.production.yml -f docker-compose.production.build.yml build api
  docker inspect --format="{{.Architecture}}" "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-api:$($env:IMAGE_TAG)"
  docker run --rm --entrypoint sh "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-api:$($env:IMAGE_TAG)" -c "ls /app/Api.Host.dll /app/storage"
  docker push "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-api:$($env:IMAGE_TAG)"
  $API_DIGEST = (docker inspect --format="{{range .RepoDigests}}{{println .}}{{end}}" "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-api:$($env:IMAGE_TAG)" | Select-String "^$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-api@sha256:[0-9a-f]{64}$" | Select-Object -First 1).Line
  if (-not $API_DIGEST) { throw "Missing GHCR RepoDigest for smartclasshub-api" }
  ```
- **8.2 AI (`smartclasshub-ai` — chỉ thực hiện sau khi 8.1 đạt & push xong):**
  ```powershell
  docker compose -f docker-compose.production.yml -f docker-compose.production.build.yml build ai-service
  docker inspect --format="{{.Architecture}}" "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-ai:$($env:IMAGE_TAG)"
  docker run --rm --entrypoint python "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-ai:$($env:IMAGE_TAG)" -c "import app.main, app.worker; print('AI_OK')"
  docker push "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-ai:$($env:IMAGE_TAG)"
  $AI_DIGEST = (docker inspect --format="{{range .RepoDigests}}{{println .}}{{end}}" "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-ai:$($env:IMAGE_TAG)" | Select-String "^$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-ai@sha256:[0-9a-f]{64}$" | Select-Object -First 1).Line
  if (-not $AI_DIGEST) { throw "Missing GHCR RepoDigest for smartclasshub-ai" }
  ```
- **8.3 Web (`smartclasshub-web` — chỉ thực hiện sau khi 8.2 đạt & push xong):**
  ```powershell
  docker compose -f docker-compose.production.yml -f docker-compose.production.build.yml build web
  docker inspect --format="{{.Architecture}}" "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-web:$($env:IMAGE_TAG)"
  docker run --rm --entrypoint sh "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-web:$($env:IMAGE_TAG)" -c '
    set -eu
    test -f /usr/share/nginx/html/index.html
    js_count=$(find /usr/share/nginx/html/assets -type f -name "*.js" | wc -l)
    test "$js_count" -gt 0
    if grep -qE "http://localhost(:[0-9]+)?" /usr/share/nginx/html/assets/*.js; then
      echo "ERROR: Forbidden localhost API URL embedded in SPA bundle" >&2
      exit 1
    fi
    echo "WEB_ASSETS_VERIFIED count=$js_count"
  '
  docker push "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-web:$($env:IMAGE_TAG)"
  $WEB_DIGEST = (docker inspect --format="{{range .RepoDigests}}{{println .}}{{end}}" "$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-web:$($env:IMAGE_TAG)" | Select-String "^$($env:DOCKER_REGISTRY_NAMESPACE)/smartclasshub-web@sha256:[0-9a-f]{64}$" | Select-Object -First 1).Line
  if (-not $WEB_DIGEST) { throw "Missing GHCR RepoDigest for smartclasshub-web" }
  ```
  *(Lưu ý: Không dùng `nginx -t` độc lập nếu cấu hình yêu cầu DNS service `api` chưa sẵn sàng trong container kiểm tra đơn lẻ; cấu hình Nginx runtime trong mạng Docker `internal_net` được kiểm chứng thực tế cùng container `api` ở Bước 16 qua `/nginx-health` và `/health`).*
- **8.4 Tạo `release-manifest.env` chính thức (dùng cho `deploy_vps.sh` ở Bước 9–16 và `rollback_vps.sh`):**
  ```powershell
  $BUILT_AT = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  @"
  GIT_COMMIT=$FULL_SHA
  IMAGE_TAG=$($env:IMAGE_TAG)
  DOCKER_REGISTRY_NAMESPACE=$($env:DOCKER_REGISTRY_NAMESPACE)
  BUILT_AT=$BUILT_AT
  API_IMAGE_DIGEST=$API_DIGEST
  AI_IMAGE_DIGEST=$AI_DIGEST
  WEB_IMAGE_DIGEST=$WEB_DIGEST
  "@ | Set-Content -Encoding ascii "release-$($env:IMAGE_TAG).env"
  ```
  *(Sau khi push xong cả 3 image lần đầu, quay lại GitHub Packages kiểm tra Visibility = `Private` và Connect Repository với `NguyenLongVN/DoAnHocMayNangCao`).*

---

## Giai đoạn C — Chuẩn bị VPS & Khởi chạy tuần tự (Bước 9 – Bước 16)

### Bước 9 — Thiết lập Staging (`deploy`) vs Production (`root`), quyền `sudo docker` và `.env.production`
- **Mô hình ranh giới tin cậy (Root Trust Boundary — REL-06):**
  - User `deploy` **không** thuộc nhóm `docker` và **không** được cấp `sudo NOPASSWD: ALL` hoặc wildcard `/usr/bin/docker *`.
  - User `deploy` chỉ được upload artifact vào vùng staging (`/opt/smartclasshub-staging`, owner `deploy:deploy`, `chmod 750`).
  - Thư mục production `/opt/smartclasshub` (bao gồm `deploy/scripts/`, `docker-compose.production.yml`, `.env.production`, `releases/`, `backups/`), `/var/log/smartclasshub` và `/run/lock/smartclasshub` phải thuộc **`root:root`** (`chmod 750`/`700`/`600`) — `deploy` **không** có quyền ghi vào các file thực thi dưới quyền `root`.
- **Nơi thực hiện:** **[SSH Terminal VPS]** chuẩn bị 2 thư mục tách biệt trước, sau đó **[PowerShell Windows]** upload vào staging:
  ```powershell
  ssh -i "$env:USERPROFILE\.ssh\lanit_deploy" -o IdentitiesOnly=yes deploy@103.146.122.70 "sudo mkdir -p /opt/smartclasshub-staging/deploy/scripts /opt/smartclasshub-staging/deploy/nginx && sudo chown -R deploy:deploy /opt/smartclasshub-staging && sudo install -d -o root -g root -m 750 /opt/smartclasshub /opt/smartclasshub/deploy /opt/smartclasshub/deploy/nginx && sudo install -d -o root -g root -m 700 /opt/smartclasshub/deploy/scripts /opt/smartclasshub/releases /opt/smartclasshub/backups /var/log/smartclasshub /run/lock/smartclasshub"
  scp -i "$env:USERPROFILE\.ssh\lanit_deploy" -o IdentitiesOnly=yes docker-compose.production.yml .env.production.example "release-$($env:IMAGE_TAG).env" deploy@103.146.122.70:/opt/smartclasshub-staging/
  scp -i "$env:USERPROFILE\.ssh\lanit_deploy" -o IdentitiesOnly=yes deploy/scripts/*.sh deploy@103.146.122.70:/opt/smartclasshub-staging/deploy/scripts/
  scp -i "$env:USERPROFILE\.ssh\lanit_deploy" -o IdentitiesOnly=yes deploy/nginx/smartclasshub.id.vn.conf deploy@103.146.122.70:/opt/smartclasshub-staging/deploy/nginx/
  ```
- **Trên `[SSH Terminal VPS]` (Admin kiểm tra diff/checksum trong staging trước khi cài vào thư mục `root`):**
  ```bash
  # Kiểm tra staging -> cài đặt vào thư mục root-owned /opt/smartclasshub:
  sudo sed -i 's/\r$//' /opt/smartclasshub-staging/deploy/scripts/*.sh
  sudo install -o root -g root -m 640 /opt/smartclasshub-staging/docker-compose.production.yml /opt/smartclasshub/docker-compose.production.yml
  sudo install -o root -g root -m 600 /opt/smartclasshub-staging/.env.production.example /opt/smartclasshub/.env.production.example
  sudo install -o root -g root -m 600 "/opt/smartclasshub-staging/release-${IMAGE_TAG}.env" "/opt/smartclasshub/releases/release-${IMAGE_TAG}.env"
  sudo install -o root -g root -m 700 /opt/smartclasshub-staging/deploy/scripts/*.sh /opt/smartclasshub/deploy/scripts/
  sudo install -o root -g root -m 644 /opt/smartclasshub-staging/deploy/nginx/smartclasshub.id.vn.conf /opt/smartclasshub/deploy/nginx/smartclasshub.id.vn.conf

  if [ ! -f /opt/smartclasshub/.env.production ]; then
    sudo install -o root -g root -m 600 /opt/smartclasshub/.env.production.example /opt/smartclasshub/.env.production
  fi
  sudo nano /opt/smartclasshub/.env.production
  # Điền DOCKER_REGISTRY_NAMESPACE=ghcr.io/nguyenlongvn, IMAGE_TAG=<SHA 12 ký tự ở Bước 8>, mật khẩu PG/Redis (chữ+số),
  # JWT_SIGNING_KEY (>=32 ký tự), AI_INTERNAL_API_KEY, AI_ANON_SALT, GEMINI_API_KEY, R2_*, GOOGLE_CLIENT_*,
  # CORS_ALLOWED_ORIGINS=https://smartclasshub.id.vn, FRONTEND_BASE_URL=https://smartclasshub.id.vn, AI_WORKER_CONCURRENCY=1

  # Đăng nhập GHCR với PAT read:packages dưới quyền sudo (lưu vào /root/.docker/config.json cho sudo docker; nhập token qua stdin)
  read -rsp "GHCR PAT (read:packages): " GHCR_READ_TOKEN; echo
  printf '%s' "$GHCR_READ_TOKEN" | sudo docker login ghcr.io -u NguyenLongVN --password-stdin
  unset GHCR_READ_TOKEN
  sudo docker compose --project-name smartclasshub --env-file /opt/smartclasshub/.env.production -f /opt/smartclasshub/docker-compose.production.yml config --quiet
  ```
- **Điều kiện dừng:** Nếu `config --quiet` báo lỗi hoặc thiếu biến bắt buộc, sửa `.env.production` trước khi sang Bước 10.

*(Ghi chú: Từ Bước 10 → 16, bạn có thể chạy từng bước để kiểm soát từng checkpoint, hoặc chạy `sudo /bin/bash /opt/smartclasshub/deploy/scripts/deploy_vps.sh <IMAGE_TAG> /opt/smartclasshub/releases/release-<IMAGE_TAG>.env` đã tích hợp khóa `flock`, kiểm tra digest-pinned manifest, pre-migration backup gate và smoke test.)*

```bash
# Biến rút gọn trong phiên SSH tại /opt/smartclasshub:
DC="sudo docker compose --project-name smartclasshub --env-file /opt/smartclasshub/.env.production -f /opt/smartclasshub/docker-compose.production.yml"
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
  1. `ghcr-credentials` (*Username with password*): Username **`NguyenLongVN`** + GHCR PAT classic riêng có quyền `write:packages`.
  2. `smartclasshub-vps-ssh` (*SSH Username with private key*): Tạo cặp SSH key riêng cho Jenkins (thêm public key vào `/home/deploy/.ssh/authorized_keys` trên VPS; không dùng chung key cá nhân `lanit_deploy`).
  3. `smartclasshub-known-hosts` (*Secret file*): Kiểm tra fingerprint trên VPS (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) đối chiếu khớp với output của `ssh-keyscan -t ed25519 -H 103.146.122.70` trước khi tải file lên Jenkins.
- **Trạng thái Jenkins SSH Auto-Deploy & Chế độ bàn giao (`DEPLOY_MODE`):**
  - Chế độ mặc định **`MANUAL_HANDOVER`** chạy kiểm tra, build `linux/amd64`, Trivy scan, push GHCR, lưu trữ `release-manifest.env` (chứa full SHA, SHA12, namespace và 3 registry digest) và kết thúc **SUCCESS** sạch để admin cài đặt/triển khai thủ công lên VPS (`sudo /bin/bash /opt/smartclasshub/deploy/scripts/deploy_vps.sh <SHA12> /opt/smartclasshub/releases/release-<SHA12>.env`).
  - Chế độ **`AUTO_SSH_BLOCKED`** (auto-deploy qua SSH) luôn ở trạng thái **`BLOCKED` (fail closed)** cho tới khi thiết lập xong vùng staging, kiểm tra artifact và tách quyền `root:root` trên `/opt/smartclasshub` (xem [OPERATIONS_RUNBOOK.md](./OPERATIONS_RUNBOOK.md)).
- **Integration & Security Gates:** `Jenkinsfile` yêu cầu `JENKINS_CI_SANDBOX_CONFIRMED=true` kèm kiểm tra allowlist chặt chẽ toàn bộ 3 biến DB (`TEST_DB_CONNECTION`, `DATABASE_URL`, `ConnectionStrings__DefaultConnection`) và 5 biến Redis (`TEST_REDIS_CONNECTION`, `REDIS_URL`, `ConnectionStrings__Redis`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND`) trên agent (không in connection string ra log), kiểm tra kiến trúc `linux/amd64`, đối chiếu remote GHCR manifest digest (`docker buildx imagetools inspect`) và yêu cầu `trivy`. Chưa có runtime evidence cho Jenkins pipeline nên không coi Jenkins đã sẵn sàng vận hành tự động.

### Bước 22 — Monitoring VPS
- **Lệnh (`[SSH Terminal VPS]`):** `sudo bash /opt/smartclasshub/deploy/scripts/monitor_vps.sh`
- Kiểm tra RAM, Swap (`<= 1 GiB`), Disk (`trống > 5 GB`), `OOMKilled=false`, `PG active_connections < 60`, Redis `noeviction`, Celery `pong`, hạn SSL Certbot.

### Bước 23 — Thiết lập Backup tự động (Cron `root` với thư mục `root:root`)
- **Nơi thực hiện:** **[SSH Terminal VPS]** — tạo cron chạy dưới quyền `root` tại `/etc/cron.d/smartclasshub-backup`, chỉ gọi script thuộc `root:root` (`/opt/smartclasshub/deploy/scripts/backup_postgres.sh`, **không** thuộc quyền ghi của `deploy`) và ghi log vào `/var/log/smartclasshub/backup.log`:
  ```bash
  sudo install -d -o root -g root -m 700 /opt/smartclasshub/backups /var/log/smartclasshub
  sudo tee /etc/cron.d/smartclasshub-backup >/dev/null <<'EOF'
  0 2 * * * root COMPOSE_PROJECT_NAME=smartclasshub DEPLOY_DIR=/opt/smartclasshub BACKUP_DIR=/opt/smartclasshub/backups /bin/bash /opt/smartclasshub/deploy/scripts/backup_postgres.sh >> /var/log/smartclasshub/backup.log 2>&1
  EOF
  sudo chmod 644 /etc/cron.d/smartclasshub-backup
  sudo /bin/bash /opt/smartclasshub/deploy/scripts/backup_postgres.sh
  ```

### Bước 24 — Kiểm thử Restore trên Sandbox (không đụng DB Production)
- **Lệnh (`[SSH Terminal VPS]`):**
  ```bash
  LATEST=$(sudo ls -1t /opt/smartclasshub/backups/*.sql.gz | head -n 1)
  sudo /bin/bash /opt/smartclasshub/deploy/scripts/restore_postgres.sh "$LATEST" sandbox
  ```
- **Kết quả mong đợi:** In ra `tables_restored` đầy đủ rồi tự xóa DB tạm. *(Chỉ khi thực sự cần restore vào DB production mới truyền thêm `--confirm-production` cùng `CONFIRM_PRODUCTION_RESTORE_DB=<tên_db>`, script sẽ giữ khóa `release.lock` và dừng `web/ai-worker/ai-service/api` để chặn reconnect trước khi tạo lại DB).*

### Bước 25 — Kiểm thử Rollback ứng dụng (theo Manifest đã kiểm chứng)
- **Lệnh (`[SSH Terminal VPS]`):**
  ```bash
  sudo /bin/bash /opt/smartclasshub/deploy/scripts/rollback_vps.sh <previous_sha12_tag> --confirm-schema-compatible
  ```
- **Lưu ý:** Bắt buộc có manifest hợp lệ (`previous.env` hoặc `/opt/smartclasshub/releases/release-<tag>.env`) chứa đủ 3 `@sha256:` digest và xác nhận `--confirm-schema-compatible`. Script không tự động khôi phục DB; xem thêm tại [OPERATIONS_RUNBOOK.md](./OPERATIONS_RUNBOOK.md).
