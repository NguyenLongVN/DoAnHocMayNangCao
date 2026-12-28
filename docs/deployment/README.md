# SmartClassHub — Tài liệu Triển khai & Vận hành Production

Tài liệu tập trung cho toàn bộ quy trình kiểm định cuối, bàn giao Git/CI, đóng gói container `linux/amd64`, triển khai lên Ubuntu 24.04 VPS (`103.146.122.70`), cấu hình Cloudflare DNS/Proxy/R2, Jenkins CI/CD và vận hành hàng ngày.

## 1. Kiến trúc triển khai mục tiêu

```text
Browser
  │ HTTPS (TLS 1.2/1.3)
  ▼
Cloudflare DNS & Proxy (Full strict)
  │ HTTPS :443
  ▼
Nginx Host trên Ubuntu 24.04 VPS (/etc/nginx/sites-available/smartclasshub.id.vn.conf)
  │ HTTP 127.0.0.1:8088 -> :80 (X-Forwarded-For: $remote_addr, X-Forwarded-Proto: https)
  ▼
Web Container Nginx (smartclasshub-web) ── static React/Vite SPA
  │ Proxy /api/ & /health (Docker bridge 172.16.0.0/12 -> API :8080, giữ X-Forwarded-Proto)
  ▼
Backend API (.NET 8 - smartclasshub-api, ForwardLimit=2, trusted loopback + Docker bridge)
  ├── Hangfire (4 workers)
  ├── PostgreSQL 16 (postgres:16-alpine, max_connections=60, shared_buffers=128MB)
  ├── Redis 7 (redis:7-alpine, 128MB noeviction)
  ├── AI Service (FastAPI - smartclasshub-ai) ──► Redis Broker ──► AI Worker (Celery concurrency=1)
  ├── Cloudflare R2 (ai-web-storage, Private Bucket, S3 SigV4 Presigned URL)
  └── Google Gemini API / Google OAuth / SMTP
```

## 2. Danh mục tài liệu & file triển khai

| Thành phần | Đường dẫn | Mục đích |
|---|---|---|
| **Tổng quan (file này)** | [README.md](./README.md) | Sơ đồ kiến trúc và chỉ mục 4 tài liệu triển khai |
| **Hướng dẫn triển khai 25 bước** | [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md) | Runbook từng bước từ Git Review/Commit/Push/CI → GHCR (`ghcr.io/nguyenlongvn`)/R2 → VPS → HTTPS/Cloudflare → Jenkins → Backup/Restore/Rollback |
| **Sổ tay vận hành & sự cố** | [OPERATIONS_RUNBOOK.md](./OPERATIONS_RUNBOOK.md) | Quyền VPS (`deploy` + `sudo docker` / wrapper), Resource Budget 2 GB, Cron root Backup, Restore sandbox & Rollback |
| **Báo cáo Pre-Deployment Audit** | [PRODUCTION_READINESS_REPORT.md](./PRODUCTION_READINESS_REPORT.md) | Kết quả kiểm định P0–P11 + GHCR Migration & Reliability Audit, bằng chứng, tác động máy local, danh sách commit & trạng thái bàn giao |
| **Compose Production (pull-only)** | [docker-compose.production.yml](../../docker-compose.production.yml) | Chạy 7 service từ GHCR (`ghcr.io/nguyenlongvn`) trên VPS 2 GB RAM (hỗ trợ digest-pinned `*_IMAGE_REF`) |
| **Compose Build (`linux/amd64`)** | [docker-compose.production.build.yml](../../docker-compose.production.build.yml) | Override build image trên máy dev / Jenkins Agent |
| **Mẫu biến môi trường Production** | [.env.production.example](../../.env.production.example) | Toàn bộ biến bắt buộc & tùy chọn (không chứa secret thật) |
| **Nginx Host & Container** | [smartclasshub.id.vn.conf](../../deploy/nginx/smartclasshub.id.vn.conf), [nginx.conf](../../src/web/nginx.conf) | Reverse proxy 2 lớp, TLS Let's Encrypt, chặn IP spoofing & giữ `X-Forwarded-Proto` |
| **Scripts vận hành VPS** | [deploy/scripts/](../../deploy/scripts/) | `_common.sh` (dotenv an toàn, `flock`, digest verify), `deploy_vps.sh`, `rollback_vps.sh`, `backup_postgres.sh`, `restore_postgres.sh`, `smoke_test.sh`, `monitor_vps.sh` |
| **CI/CD** | [Jenkinsfile](../../Jenkinsfile), [.github/workflows/ci-cd.yml](../../.github/workflows/ci-cd.yml) | GitHub Actions chạy PR/CI validation; Jenkins build/scan/push GHCR + handover manifest (`AUTO_SSH_BLOCKED` tới Bước 21) |
