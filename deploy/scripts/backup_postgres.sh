#!/usr/bin/env bash
set -euo pipefail

# Hardened PostgreSQL backup script:
# - Uses explicit DEPLOY_DIR paths (safe from root Cron regardless of working directory)
# - Resolves active Docker Compose container dynamically via DOCKER_BIN
# - Enforces restrictive permissions (umask 077), disk check, atomic .tmp -> gzip -t -> mv

umask 077

DEPLOY_DIR="${DEPLOY_DIR:-/opt/smartclasshub}"
COMPOSE_FILE="${COMPOSE_FILE:-${DEPLOY_DIR}/docker-compose.production.yml}"
ENV_FILE="${ENV_FILE:-${DEPLOY_DIR}/.env.production}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-smartclasshub}"
BACKUP_DIR="${BACKUP_DIR:-${DEPLOY_DIR}/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
MIN_FREE_DISK_MB="${MIN_FREE_DISK_MB:-1024}"

if [ "$(id -u)" -eq 0 ] || docker info >/dev/null 2>&1; then
  DOCKER_BIN=(docker)
elif sudo -n docker info >/dev/null 2>&1; then
  DOCKER_BIN=(sudo -n docker)
elif [ -t 0 ]; then
  DOCKER_BIN=(sudo docker)
else
  echo "[backup] ERROR: Docker requires root (run via /etc/cron.d as root or sudo)." >&2
  exit 1
fi

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

DB_USER="${POSTGRES_USER:-aiclassroom}"
DB_NAME="${POSTGRES_DB:-aiclassroom}"

CONTAINER="${POSTGRES_CONTAINER:-}"
if [ -z "$CONTAINER" ] && [ -f "$COMPOSE_FILE" ]; then
  if [ -f "$ENV_FILE" ]; then
    CONTAINER="$("${DOCKER_BIN[@]}" compose --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" ps -q postgres 2>/dev/null || true)"
  else
    CONTAINER="$("${DOCKER_BIN[@]}" compose --project-name "$PROJECT_NAME" -f "$COMPOSE_FILE" ps -q postgres 2>/dev/null || true)"
  fi
fi
CONTAINER="${CONTAINER:-aiclassroom-postgres}"

mkdir -p "$BACKUP_DIR"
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

echo "[backup] Dumping ${DB_NAME} from container ${CONTAINER}..."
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
mv "$TMP_FILE" "$OUT_FILE"

find "$BACKUP_DIR" -name "${DB_NAME}_*.sql.gz" -type f -mtime +"$RETENTION_DAYS" -delete
echo "[backup] Verified and saved: $OUT_FILE ($(du -h "$OUT_FILE" | awk '{print $1}'))"
