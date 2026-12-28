#!/usr/bin/env bash
set -euo pipefail

# PostgreSQL restore & sandbox verification script.
# Defaults to restoring into a disposable sandbox DB.
# Production restore requires BOTH `--confirm-production` AND `CONFIRM_PRODUCTION_RESTORE_DB=<db_name>`.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/scripts/_common.sh
source "${SCRIPT_DIR}/_common.sh"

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

echo "[restore] Verifying archive integrity before any database action: $BACKUP_FILE"
gzip -t "$BACKUP_FILE"

resolve_docker_bin

ENV_POSTGRES_USER=""
ENV_POSTGRES_DB=""
if [ -f "$ENV_FILE" ]; then
  ENV_POSTGRES_USER="$(read_dotenv_scalar "$ENV_FILE" "POSTGRES_USER")"
  ENV_POSTGRES_DB="$(read_dotenv_scalar "$ENV_FILE" "POSTGRES_DB")"
fi

DB_USER="${POSTGRES_USER:-${ENV_POSTGRES_USER:-aiclassroom}}"
PROD_DB="${POSTGRES_DB:-${ENV_POSTGRES_DB:-aiclassroom}}"
validate_pg_identifier "user" "$DB_USER"
validate_pg_identifier "database" "$PROD_DB"

run_psql_stdin() {
  local db_name="$1"
  local sql_stmt="$2"
  shift 2
  printf '%s\n' "$sql_stmt" | "${DOCKER_BIN[@]}" exec -i "$CONTAINER" \
    psql -v ON_ERROR_STOP=1 "$@" -U "$DB_USER" -d "$db_name"
}

if [ "$TARGET_MODE" = "--confirm-production" ]; then
  TARGET_DB="$PROD_DB"
  if [ "${CONFIRM_PRODUCTION_RESTORE_DB:-}" != "$TARGET_DB" ]; then
    echo "ERROR: Production restore blocked (fail closed). Set CONFIRM_PRODUCTION_RESTORE_DB='${TARGET_DB}' alongside --confirm-production." >&2
    exit 1
  fi

  acquire_release_lock
  resolve_verified_postgres_container "$COMPOSE_FILE" "$ENV_FILE" "$PROJECT_NAME"
  CONTAINER="$VERIFIED_PG_CONTAINER"

  EFFECTIVE_ENV_FILE="$(mktemp "${DEPLOY_DIR}/releases/.restore-env.XXXXXX" 2>/dev/null || mktemp)"
  trap 'rm -f "$EFFECTIVE_ENV_FILE"' EXIT
  if [ -f "$ENV_FILE" ]; then
    validate_dotenv_structure "$ENV_FILE"
    restore_ns="$(read_dotenv_scalar "$ENV_FILE" "DOCKER_REGISTRY_NAMESPACE")"
    restore_tag="$(read_dotenv_scalar "$ENV_FILE" "IMAGE_TAG")"
    if [ -z "$restore_tag" ] || [[ "$restore_tag" == *REPLACE* ]]; then
      restore_tag="000000000000"
    fi
    build_effective_compose_env "$ENV_FILE" "$EFFECTIVE_ENV_FILE" "$restore_ns" "$restore_tag"
  else
    : > "$EFFECTIVE_ENV_FILE"
    chmod 600 "$EFFECTIVE_ENV_FILE"
  fi

  echo "[restore] Quiescing application services (web, ai-worker, ai-service, api) to prevent reconnects during restore..."
  "${DOCKER_BIN[@]}" compose --project-name "$PROJECT_NAME" --env-file "$EFFECTIVE_ENV_FILE" -f "$COMPOSE_FILE" \
    stop web ai-worker ai-service api

  echo "[restore] Restoring directly into PRODUCTION database '$TARGET_DB' on verified container '$CONTAINER'..."
  run_psql_stdin postgres \
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = :'target_db' AND pid <> pg_backend_pid();" \
    -v target_db="$TARGET_DB"
  run_psql_stdin postgres \
    'DROP DATABASE IF EXISTS :"target_db";' \
    -v target_db="$TARGET_DB"
  run_psql_stdin postgres \
    'CREATE DATABASE :"target_db" OWNER :"target_owner";' \
    -v target_db="$TARGET_DB" -v target_owner="$DB_USER"

  gunzip -c "$BACKUP_FILE" | "${DOCKER_BIN[@]}" exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$TARGET_DB"
  echo "[restore] Production restore completed into '$TARGET_DB'. Explicitly re-run deployment or start/verify services afterward."
elif [ "$TARGET_MODE" = "sandbox" ]; then
  resolve_verified_postgres_container "$COMPOSE_FILE" "$ENV_FILE" "$PROJECT_NAME"
  CONTAINER="$VERIFIED_PG_CONTAINER"

  SANDBOX_DB="restore_verify_$(date -u +%Y%m%d%H%M%S)_$$"
  validate_pg_identifier "sandbox database" "$SANDBOX_DB"

  cleanup_sandbox() {
    printf 'DROP DATABASE IF EXISTS :"sandbox_db";\n' | "${DOCKER_BIN[@]}" exec -i "$CONTAINER" \
      psql -v ON_ERROR_STOP=1 -v sandbox_db="$SANDBOX_DB" -U "$DB_USER" -d postgres >/dev/null 2>&1 || true
  }
  trap cleanup_sandbox EXIT

  echo "[restore] Sandbox restore verification into temporary DB '$SANDBOX_DB' on verified container '$CONTAINER'..."
  run_psql_stdin postgres \
    'CREATE DATABASE :"sandbox_db" OWNER :"target_owner";' \
    -v sandbox_db="$SANDBOX_DB" -v target_owner="$DB_USER"
  gunzip -c "$BACKUP_FILE" | "${DOCKER_BIN[@]}" exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$SANDBOX_DB" >/dev/null
  run_psql_stdin "$SANDBOX_DB" \
    "SELECT COUNT(*) AS tables_restored FROM information_schema.tables WHERE table_schema='public';"
  echo "[restore] Sandbox restore verification PASSED (temporary DB will be dropped cleanly)."
else
  echo "ERROR: Invalid target mode '${TARGET_MODE}'. Expected 'sandbox' or '--confirm-production'." >&2
  exit 1
fi
