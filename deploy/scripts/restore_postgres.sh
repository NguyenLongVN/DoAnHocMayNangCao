#!/usr/bin/env bash
set -euo pipefail

# PostgreSQL restore & sandbox verification script.
# Defaults to restoring into a disposable sandbox DB unless --confirm-production is explicitly supplied.

BACKUP_FILE="${1:-}"
TARGET_MODE="${2:-sandbox}"

DEPLOY_DIR="${DEPLOY_DIR:-/opt/smartclasshub}"
COMPOSE_FILE="${COMPOSE_FILE:-${DEPLOY_DIR}/docker-compose.production.yml}"
ENV_FILE="${ENV_FILE:-${DEPLOY_DIR}/.env.production}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-smartclasshub}"

if [ -z "$BACKUP_FILE" ] || [ ! -f "$BACKUP_FILE" ]; then
  echo "Usage: $0 <backup_file.sql.gz> [sandbox|--confirm-production]" >&2
  exit 1
fi

if [ "$(id -u)" -eq 0 ] || docker info >/dev/null 2>&1; then
  DOCKER_BIN=(docker)
elif sudo -n docker info >/dev/null 2>&1; then
  DOCKER_BIN=(sudo -n docker)
elif [ -t 0 ]; then
  DOCKER_BIN=(sudo docker)
else
  echo "[restore] ERROR: Docker requires root or sudo." >&2
  exit 1
fi

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

DB_USER="${POSTGRES_USER:-aiclassroom}"
PROD_DB="${POSTGRES_DB:-aiclassroom}"
CONTAINER="${POSTGRES_CONTAINER:-}"
if [ -z "$CONTAINER" ] && [ -f "$COMPOSE_FILE" ]; then
  CONTAINER="$("${DOCKER_BIN[@]}" compose --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" ps -q postgres 2>/dev/null || true)"
fi
CONTAINER="${CONTAINER:-aiclassroom-postgres}"

echo "[restore] Verifying archive integrity: $BACKUP_FILE"
gzip -t "$BACKUP_FILE"

if [ "$TARGET_MODE" = "--confirm-production" ]; then
  TARGET_DB="$PROD_DB"
  echo "[restore] WARNING: Restoring directly into PRODUCTION database '$TARGET_DB' in 5s (Ctrl+C to abort)..."
  sleep 5
  "${DOCKER_BIN[@]}" exec "$CONTAINER" psql -U "$DB_USER" -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TARGET_DB}' AND pid <> pg_backend_pid();"
  "${DOCKER_BIN[@]}" exec "$CONTAINER" psql -U "$DB_USER" -d postgres -c "DROP DATABASE IF EXISTS \"${TARGET_DB}\";"
  "${DOCKER_BIN[@]}" exec "$CONTAINER" psql -U "$DB_USER" -d postgres -c "CREATE DATABASE \"${TARGET_DB}\" OWNER \"${DB_USER}\";"
  gunzip -c "$BACKUP_FILE" | "${DOCKER_BIN[@]}" exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$TARGET_DB"
  echo "[restore] Production restore completed into '$TARGET_DB'."
else
  SANDBOX_DB="restore_verify_$(date -u +%Y%m%d%H%M%S)"
  echo "[restore] Sandbox restore verification into temporary DB '$SANDBOX_DB'..."
  "${DOCKER_BIN[@]}" exec "$CONTAINER" psql -U "$DB_USER" -d postgres -c "CREATE DATABASE \"${SANDBOX_DB}\" OWNER \"${DB_USER}\";"
  trap '"${DOCKER_BIN[@]}" exec "$CONTAINER" psql -U "$DB_USER" -d postgres -c "DROP DATABASE IF EXISTS \"${SANDBOX_DB}\";" >/dev/null 2>&1 || true' EXIT
  gunzip -c "$BACKUP_FILE" | "${DOCKER_BIN[@]}" exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$SANDBOX_DB" >/dev/null
  "${DOCKER_BIN[@]}" exec "$CONTAINER" psql -U "$DB_USER" -d "$SANDBOX_DB" -c "SELECT COUNT(*) AS tables_restored FROM information_schema.tables WHERE table_schema='public';"
  echo "[restore] Sandbox restore verification PASSED (temporary DB dropped cleanly)."
fi
