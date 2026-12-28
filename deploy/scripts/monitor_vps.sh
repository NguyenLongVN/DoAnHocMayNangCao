#!/usr/bin/env bash
set -euo pipefail

# Lightweight VPS health, resource, DB connection, Redis memory, Celery, and TLS expiry monitor.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/scripts/_common.sh
source "${SCRIPT_DIR}/_common.sh"

DEPLOY_DIR="${DEPLOY_DIR:-/opt/smartclasshub}"
COMPOSE_FILE="${COMPOSE_FILE:-${DEPLOY_DIR}/docker-compose.production.yml}"
ENV_FILE="${ENV_FILE:-${DEPLOY_DIR}/.env.production}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-smartclasshub}"
DOMAIN="${DOMAIN:-smartclasshub.id.vn}"

resolve_docker_bin

if [ ! -f "$COMPOSE_FILE" ]; then
  echo "[monitor] ERROR: Compose file not found: $COMPOSE_FILE" >&2
  exit 1
fi
if [ -f "$ENV_FILE" ]; then
  validate_dotenv_structure "$ENV_FILE"
  dc() { "${DOCKER_BIN[@]}" compose --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }
else
  dc() { "${DOCKER_BIN[@]}" compose --project-name "$PROJECT_NAME" -f "$COMPOSE_FILE" "$@"; }
fi

echo "=== SmartClassHub VPS Monitor ($(date -u +%Y-%m-%dT%H:%M:%SZ)) ==="
echo "--- Memory & Swap ---"
free -h

echo "--- Disk Usage ---"
df -h "$DEPLOY_DIR"

echo "--- Container Stats & Restarts ---"
"${DOCKER_BIN[@]}" stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"
dc ps -q | xargs -r "${DOCKER_BIN[@]}" inspect --format '{{.Name}}: status={{.State.Status}} restarts={{.RestartCount}} oom={{.State.OOMKilled}}'

if [ -f "$ENV_FILE" ]; then
  ENV_POSTGRES_USER="$(read_dotenv_scalar "$ENV_FILE" "POSTGRES_USER")"
  ENV_POSTGRES_DB="$(read_dotenv_scalar "$ENV_FILE" "POSTGRES_DB")"
  DB_USER="${POSTGRES_USER:-${ENV_POSTGRES_USER:-aiclassroom}}"
  DB_NAME="${POSTGRES_DB:-${ENV_POSTGRES_DB:-aiclassroom}}"
  validate_pg_identifier "user" "$DB_USER"
  validate_pg_identifier "database" "$DB_NAME"

  resolve_verified_postgres_container "$COMPOSE_FILE" "$ENV_FILE" "$PROJECT_NAME"

  echo "--- PostgreSQL Connections (${VERIFIED_PG_CONTAINER}) ---"
  "${DOCKER_BIN[@]}" exec "$VERIFIED_PG_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -c \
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
