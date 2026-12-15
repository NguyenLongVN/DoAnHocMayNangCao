#!/usr/bin/env bash
set -euo pipefail

CONTAINER="${POSTGRES_CONTAINER:-aiclassroom-postgres}"
DB_USER="${POSTGRES_USER:-aiclassroom}"
DB_NAME="${POSTGRES_DB:-aiclassroom}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/${DB_NAME}_${STAMP}.sql.gz"

echo "[backup] Dumping ${DB_NAME} from ${CONTAINER}..."
docker exec "$CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" --no-owner --no-acl | gzip > "$OUT_FILE"

if [ ! -s "$OUT_FILE" ]; then
  echo "[backup] ERROR: Backup file is empty: $OUT_FILE" >&2
  exit 1
fi

gzip -t "$OUT_FILE"
find "$BACKUP_DIR" -name "${DB_NAME}_*.sql.gz" -type f -mtime +"$RETENTION_DAYS" -delete
echo "[backup] Verified and saved: $OUT_FILE"
