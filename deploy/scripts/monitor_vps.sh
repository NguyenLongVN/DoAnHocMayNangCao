#!/usr/bin/env bash
set -euo pipefail

# Lightweight VPS health, resource, DB connection, Redis memory, Celery, and TLS expiry monitor.

DEPLOY_DIR="${DEPLOY_DIR:-/opt/smartclasshub}"
COMPOSE_FILE="${COMPOSE_FILE:-${DEPLOY_DIR}/docker-compose.production.yml}"
ENV_FILE="${ENV_FILE:-${DEPLOY_DIR}/.env.production}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-smartclasshub}"
DOMAIN="${DOMAIN:-smartclasshub.id.vn}"

if [ "$(id -u)" -eq 0 ] || docker info >/dev/null 2>&1; then
  DOCKER_BIN=(docker)
elif sudo -n docker info >/dev/null 2>&1; then
  DOCKER_BIN=(sudo -n docker)
elif [ -t 0 ]; then
  DOCKER_BIN=(sudo docker)
else
  echo "[monitor] ERROR: Docker requires root or sudo." >&2
  exit 1
fi

dc() { "${DOCKER_BIN[@]}" compose --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }

echo "=== SmartClassHub VPS Monitor ($(date -u +%Y-%m-%dT%H:%M:%SZ)) ==="
echo "--- Memory & Swap ---"
free -h

echo "--- Disk Usage ---"
df -h "$DEPLOY_DIR"

echo "--- Container Stats & Restarts ---"
"${DOCKER_BIN[@]}" stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"
dc ps -q | xargs -r "${DOCKER_BIN[@]}" inspect --format '{{.Name}}: status={{.State.Status}} restarts={{.RestartCount}} oom={{.State.OOMKilled}}'

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a

  echo "--- PostgreSQL Connections ---"
  dc exec -T postgres psql -U "${POSTGRES_USER:-aiclassroom}" -d "${POSTGRES_DB:-aiclassroom}" -c \
    "SELECT count(*) AS active_connections, current_setting('max_connections') AS max_connections FROM pg_stat_activity;"

  echo "--- Redis Memory ---"
  dc exec -T redis sh -c 'redis-cli -a "$REDIS_PASSWORD" info memory | grep -E "used_memory_human|maxmemory_human|maxmemory_policy"'

  echo "--- Celery Worker Ping ---"
  dc exec -T ai-worker celery -A app.worker.celery_app inspect ping --timeout 5 || true
fi

if [ -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" ]; then
  echo "--- TLS Certificate Expiry ---"
  openssl x509 -in "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" -noout -enddate
fi

echo "--- Recent Kernel OOM Events ---"
dmesg -T 2>/dev/null | grep -i "killed process" | tail -n 5 || true
