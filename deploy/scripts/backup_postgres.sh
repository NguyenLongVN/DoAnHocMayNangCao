#!/usr/bin/env bash
set -euo pipefail

# Hardened PostgreSQL backup script:
# - Uses explicit DEPLOY_DIR paths (safe from root Cron regardless of working directory)
# - Acquires release lock when standalone (prevents racing deploy/rollback/restore) and backup lock
# - Resolves & verifies PostgreSQL Compose container strictly (zero fallback to `aiclassroom-postgres`)
# - Parses non-secret metadata safely without `source`/`eval` under root

umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/scripts/_common.sh
source "${SCRIPT_DIR}/_common.sh"

DEPLOY_DIR="${DEPLOY_DIR:-/opt/smartclasshub}"
COMPOSE_FILE="${COMPOSE_FILE:-${DEPLOY_DIR}/docker-compose.production.yml}"
ENV_FILE="${ENV_FILE:-${DEPLOY_DIR}/.env.production}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-smartclasshub}"
BACKUP_DIR="${BACKUP_DIR:-${DEPLOY_DIR}/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
MIN_FREE_DISK_MB="${MIN_FREE_DISK_MB:-1024}"

resolve_docker_bin

if [ "${SMARTCLASSHUB_RELEASE_LOCK_HELD:-0}" != "1" ]; then
  acquire_release_lock
fi
acquire_backup_lock

ENV_POSTGRES_USER=""
ENV_POSTGRES_DB=""
if [ -f "$ENV_FILE" ]; then
  ENV_POSTGRES_USER="$(read_dotenv_scalar "$ENV_FILE" "POSTGRES_USER")"
  ENV_POSTGRES_DB="$(read_dotenv_scalar "$ENV_FILE" "POSTGRES_DB")"
fi

DB_USER="${POSTGRES_USER:-${ENV_POSTGRES_USER:-aiclassroom}}"
DB_NAME="${POSTGRES_DB:-${ENV_POSTGRES_DB:-aiclassroom}}"
validate_pg_identifier "user" "$DB_USER"
validate_pg_identifier "database" "$DB_NAME"

resolve_verified_postgres_container "$COMPOSE_FILE" "$ENV_FILE" "$PROJECT_NAME"
CONTAINER="$VERIFIED_PG_CONTAINER"

mkdir -p "$BACKUP_DIR"
if [ "$(id -u)" -eq 0 ]; then
  chown root:root "$BACKUP_DIR"
fi
chmod 700 "$BACKUP_DIR"

avail_mb=$(df -Pm "$BACKUP_DIR" | awk 'NR==2 {print $4}')
if [ "${avail_mb:-0}" -lt "$MIN_FREE_DISK_MB" ]; then
  echo "[backup] ERROR: Insufficient disk space (${avail_mb}MB < ${MIN_FREE_DISK_MB}MB)." >&2
  exit 1
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/${DB_NAME}_${STAMP}.sql.gz"
TMP_FILE="${OUT_FILE}.tmp"
trap 'rm -f "$TMP_FILE"' EXIT

echo "[backup] Dumping ${DB_NAME} from verified container ${CONTAINER}..."
"${DOCKER_BIN[@]}" exec "$CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" --no-owner --no-acl --format=plain | gzip -9 > "$TMP_FILE"

if [ ! -s "$TMP_FILE" ]; then
  echo "[backup] ERROR: Backup file is empty; retaining existing backups." >&2
  exit 1
fi

if ! gzip -t "$TMP_FILE"; then
  echo "[backup] ERROR: Backup gzip integrity check failed; retaining existing backups." >&2
  exit 1
fi

chmod 600 "$TMP_FILE"
mv -f "$TMP_FILE" "$OUT_FILE"

find "$BACKUP_DIR" -name "${DB_NAME}_*.sql.gz" -type f -mtime +"$RETENTION_DAYS" -delete
echo "[backup] Verified and saved: $OUT_FILE ($(du -h "$OUT_FILE" | awk '{print $1}'))"
