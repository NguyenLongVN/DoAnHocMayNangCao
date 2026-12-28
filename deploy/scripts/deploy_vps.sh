#!/usr/bin/env bash
set -euo pipefail

# Sequential pull-only Production deployment script for SmartClassHub on Ubuntu 24.04 VPS.
# Compatible with root execution, restricted sudoers wrappers, or interactive `sudo docker` for `deploy`.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/scripts/_common.sh
source "${SCRIPT_DIR}/_common.sh"

DEPLOY_DIR="${DEPLOY_DIR:-/opt/smartclasshub}"
COMPOSE_FILE="${COMPOSE_FILE:-${DEPLOY_DIR}/docker-compose.production.yml}"
ENV_FILE="${ENV_FILE:-${DEPLOY_DIR}/.env.production}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-smartclasshub}"
RELEASE_DIR="${RELEASE_DIR:-${DEPLOY_DIR}/releases}"
RECOVERY_DIR="${RELEASE_DIR}/.recovery"
PROMOTION_JOURNAL="${RELEASE_DIR}/.promotion-in-progress.env"
PREV_MANIFEST="${RELEASE_DIR}/previous.env"
CURR_MANIFEST="${RELEASE_DIR}/current.env"
MIGRATION_MARKER_FILE="${RELEASE_DIR}/.migration-state.env"
LOG_DIR="${LOG_DIR:-/var/log/smartclasshub}"
MIN_FREE_DISK_MB="${MIN_FREE_DISK_MB:-3072}"
MIN_AVAIL_MEM_SWAP_MB="${MIN_AVAIL_MEM_SWAP_MB:-1024}"

resolve_docker_bin

log() { printf '[deploy][%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

if [ ! -f "$COMPOSE_FILE" ]; then
  echo "ERROR: Compose file not found: $COMPOSE_FILE" >&2
  exit 1
fi
if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: Env file not found: $ENV_FILE" >&2
  exit 1
fi

acquire_release_lock
export SMARTCLASSHUB_RELEASE_LOCK_HELD=1

CLI_IMAGE_TAG=""
CLI_MANIFEST_FILE=""
QUIESCE_BEFORE_MIGRATE="${QUIESCE_APP_BEFORE_MIGRATE:-false}"

for arg in "$@"; do
  case "$arg" in
    --quiesce-before-migrate)
      QUIESCE_BEFORE_MIGRATE="true"
      ;;
    *)
      if [ -z "$CLI_IMAGE_TAG" ]; then
        CLI_IMAGE_TAG="$arg"
      elif [ -z "$CLI_MANIFEST_FILE" ]; then
        CLI_MANIFEST_FILE="$arg"
      else
        echo "ERROR: Unexpected extra argument '${arg}'." >&2
        exit 1
      fi
      ;;
  esac
done

CALLER_IMAGE_TAG="${CLI_IMAGE_TAG:-${IMAGE_TAG:-}}"
CALLER_NAMESPACE="${DOCKER_REGISTRY_NAMESPACE:-}"

mkdir -p "$RELEASE_DIR" "$LOG_DIR"
if [ "$(id -u)" -eq 0 ]; then
  chown root:root "$RELEASE_DIR" "$LOG_DIR"
fi
chmod 700 "$RELEASE_DIR" "$LOG_DIR"

if [ -f "$PROMOTION_JOURNAL" ]; then
  echo "ERROR: Unresolved release manifest promotion journal found (${PROMOTION_JOURNAL})." >&2
  echo "RECOVERY: Inspect ${PROMOTION_JOURNAL}, ${RECOVERY_DIR}, running container digests, then restore or clear the journal explicitly before retrying." >&2
  exit 1
fi

EFFECTIVE_ENV_FILE=""
DEPLOY_PHASE="PREFLIGHT"
MIGRATION_COMPLETED="false"
CONTAINERS_UPDATED="false"
PREV_MANIFEST_ROTATED="false"
CURR_MANIFEST_WRITTEN="false"
MIGRATE_LOG=""

cleanup() {
  if [ -n "$EFFECTIVE_ENV_FILE" ] && [ -f "$EFFECTIVE_ENV_FILE" ]; then
    rm -f "$EFFECTIVE_ENV_FILE"
  fi
}

on_deploy_error() {
  local exit_code="$?"
  echo "ERROR: Deployment failed at phase=${DEPLOY_PHASE} (exit=${exit_code})." >&2
  case "$DEPLOY_PHASE" in
    MIGRATION_RUNNING)
      echo "CRITICAL: EF Core migration failed mid-run; database schema may be partially altered. Inspect log: ${MIGRATE_LOG:-unavailable}" >&2
      ;;
    MIGRATION_COMPLETED|CONTAINERS_UPDATING)
      echo "CRITICAL: Migration completed and application containers were updated or partially updated. Manifests current.env/previous.env were NOT modified." >&2
      echo "ACTION: Verify schema compatibility and container logs before retrying deploy or running rollback_vps.sh." >&2
      ;;
    MANIFEST_UPDATING)
      echo "CRITICAL: Manifest promotion interrupted (PREV_MANIFEST_ROTATED=${PREV_MANIFEST_ROTATED}, CURR_MANIFEST_WRITTEN=${CURR_MANIFEST_WRITTEN})." >&2
      if [ -f "${RECOVERY_DIR}/previous.env.bak" ]; then
        cp "${RECOVERY_DIR}/previous.env.bak" "$PREV_MANIFEST" 2>/dev/null || true
      fi
      if [ -f "${RECOVERY_DIR}/current.env.bak" ] && [ "$CURR_MANIFEST_WRITTEN" = "false" ]; then
        cp "${RECOVERY_DIR}/current.env.bak" "$CURR_MANIFEST" 2>/dev/null || true
      fi
      echo "RECOVERY: Check ${PROMOTION_JOURNAL} and ${RECOVERY_DIR} to confirm final manifest state." >&2
      ;;
  esac
  echo "NOTICE: Database was NOT automatically rolled back." >&2
}

trap cleanup EXIT
trap on_deploy_error ERR

ENV_NAMESPACE="$(read_dotenv_scalar "$ENV_FILE" "DOCKER_REGISTRY_NAMESPACE")"
ENV_IMAGE_TAG="$(read_dotenv_scalar "$ENV_FILE" "IMAGE_TAG")"
ENV_PUBLIC_HTTP_PORT="$(read_dotenv_scalar "$ENV_FILE" "PUBLIC_HTTP_PORT")"
ENV_POSTGRES_USER="$(read_dotenv_scalar "$ENV_FILE" "POSTGRES_USER")"
ENV_POSTGRES_DB="$(read_dotenv_scalar "$ENV_FILE" "POSTGRES_DB")"

TARGET_TAG="${CALLER_IMAGE_TAG:-$ENV_IMAGE_TAG}"
TARGET_NAMESPACE="${CALLER_NAMESPACE:-$ENV_NAMESPACE}"
PUBLIC_HTTP_PORT="${PUBLIC_HTTP_PORT:-${ENV_PUBLIC_HTTP_PORT:-8088}}"
DB_USER="${ENV_POSTGRES_USER:-aiclassroom}"
DB_NAME="${ENV_POSTGRES_DB:-aiclassroom}"

validate_release_tag "$TARGET_TAG"
validate_ghcr_namespace "$TARGET_NAMESPACE"
validate_pg_identifier "user" "$DB_USER"
validate_pg_identifier "database" "$DB_NAME"

MANIFEST_FILE="${CLI_MANIFEST_FILE:-${RELEASE_MANIFEST:-}}"
if [ -z "$MANIFEST_FILE" ]; then
  if [ -f "${RELEASE_DIR}/release-${TARGET_TAG}.env" ]; then
    MANIFEST_FILE="${RELEASE_DIR}/release-${TARGET_TAG}.env"
  elif [ -f "${DEPLOY_DIR}/release-manifest.env" ]; then
    MANIFEST_FILE="${DEPLOY_DIR}/release-manifest.env"
  fi
fi

if [ -z "$MANIFEST_FILE" ]; then
  echo "ERROR: A verified release manifest is required (supply arg #2, RELEASE_MANIFEST, or ${RELEASE_DIR}/release-${TARGET_TAG}.env)." >&2
  exit 1
fi

load_and_verify_release_manifest "$MANIFEST_FILE" "$TARGET_NAMESPACE" "$TARGET_TAG"

EFFECTIVE_ENV_FILE="$(mktemp "${RELEASE_DIR}/.compose-env.XXXXXX")"
build_effective_compose_env \
  "$ENV_FILE" \
  "$EFFECTIVE_ENV_FILE" \
  "$TARGET_NAMESPACE" \
  "$TARGET_TAG" \
  "$MANIFEST_API_DIGEST" \
  "$MANIFEST_AI_DIGEST" \
  "$MANIFEST_WEB_DIGEST"

# Lock BOTH process environment and EFFECTIVE_ENV_FILE so inherited env cannot override digest-pinned refs.
export DOCKER_REGISTRY_NAMESPACE="$TARGET_NAMESPACE"
export IMAGE_TAG="$TARGET_TAG"
export API_IMAGE_REF="$MANIFEST_API_DIGEST"
export AI_IMAGE_REF="$MANIFEST_AI_DIGEST"
export WEB_IMAGE_REF="$MANIFEST_WEB_DIGEST"
export PUBLIC_HTTP_PORT

dc() { "${DOCKER_BIN[@]}" compose --project-name "$PROJECT_NAME" --env-file "$EFFECTIVE_ENV_FILE" -f "$COMPOSE_FILE" "$@"; }

log "1/12 Preflight checks (disk, memory/swap, compose config, digest targets)..."
avail_disk_mb=$(df -Pm "$DEPLOY_DIR" | awk 'NR==2 {print $4}')
if [ "${avail_disk_mb:-0}" -lt "$MIN_FREE_DISK_MB" ]; then
  echo "ERROR: Insufficient free disk (${avail_disk_mb}MB < ${MIN_FREE_DISK_MB}MB)." >&2
  exit 1
fi

mem_avail_mb=$(awk '/MemAvailable:/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)
swap_free_mb=$(awk '/SwapFree:/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)
total_headroom_mb=$((mem_avail_mb + swap_free_mb))
if [ "$total_headroom_mb" -gt 0 ] && [ "$total_headroom_mb" -lt "$MIN_AVAIL_MEM_SWAP_MB" ]; then
  echo "ERROR: Low memory+swap headroom (${total_headroom_mb}MB < ${MIN_AVAIL_MEM_SWAP_MB}MB)." >&2
  exit 1
fi

dc config --quiet
verify_resolved_compose_targets dc \
  "$MANIFEST_API_DIGEST" \
  "$MANIFEST_AI_DIGEST" \
  "$MANIFEST_WEB_DIGEST" \
  "$DB_NAME" \
  "$DB_USER"

wait_healthy() {
  local svc="$1"
  local max_wait="${2:-90}"
  local elapsed=0
  local cid
  cid="$(dc ps -q "$svc")"
  if [ -z "$cid" ]; then
    echo "ERROR: Container for service '$svc' not found." >&2
    return 1
  fi
  while [ "$elapsed" -lt "$max_wait" ]; do
    local status
    status="$("${DOCKER_BIN[@]}" inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || echo "missing")"
    if [ "$status" = "healthy" ]; then
      log "Service '$svc' is healthy."
      return 0
    fi
    if [ "$status" = "exited" ] || [ "$status" = "dead" ]; then
      echo "ERROR: Service '$svc' exited unexpectedly." >&2
      dc logs --tail=50 "$svc" || true
      return 1
    fi
    sleep 3
    elapsed=$((elapsed + 3))
  done
  echo "ERROR: Timed out waiting for '$svc' health." >&2
  dc logs --tail=50 "$svc" || true
  return 1
}

# REL-03: Strict pre-existence checks before touching postgres container/volume (never swallow Docker errors).
PREEXISTING_INFRA="false"
PREEXISTING_REASON=""

pg_cid="$(dc ps -a -q postgres)"
if [ -n "$pg_cid" ]; then
  PREEXISTING_INFRA="true"
  PREEXISTING_REASON="existing postgres container (${pg_cid})"
fi

PG_VOL_NAME="${PROJECT_NAME}_prod_postgres_data"
vol_err=""
if vol_err="$("${DOCKER_BIN[@]}" volume inspect "$PG_VOL_NAME" 2>&1 >/dev/null)"; then
  PREEXISTING_INFRA="true"
  PREEXISTING_REASON="${PREEXISTING_REASON:+${PREEXISTING_REASON}; }existing volume ${PG_VOL_NAME}"
elif ! printf '%s' "$vol_err" | grep -qi "no such volume"; then
  echo "ERROR: Failed to inspect PostgreSQL volume '${PG_VOL_NAME}': ${vol_err}" >&2
  exit 1
fi

if [ -f "$CURR_MANIFEST" ] || [ -f "$PREV_MANIFEST" ] || [ -f "$MIGRATION_MARKER_FILE" ]; then
  PREEXISTING_INFRA="true"
  PREEXISTING_REASON="${PREEXISTING_REASON:+${PREEXISTING_REASON}; }existing release/migration metadata"
fi

log "2/12 Starting PostgreSQL & Redis..."
if [ -z "$pg_cid" ]; then
  dc pull postgres redis
fi
dc up -d --no-build postgres
wait_healthy postgres 90
dc up -d --no-build redis
wait_healthy redis 60
DEPLOY_PHASE="INFRA_READY"

public_table_count="$(dc exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -tAc \
  "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';" | tr -d '[:space:]')"
if [[ ! "$public_table_count" =~ ^[0-9]+$ ]]; then
  echo "ERROR: Unable to verify public schema table count (got '${public_table_count}'). Aborting." >&2
  exit 1
fi

TRUE_FIRST_DEPLOY="false"
if [ "$PREEXISTING_INFRA" = "false" ] && [ "$public_table_count" -eq 0 ]; then
  TRUE_FIRST_DEPLOY="true"
fi
log "Release=${TARGET_NAMESPACE}/*:${TARGET_TAG} commit=${MANIFEST_GIT_COMMIT} TRUE_FIRST_DEPLOY=${TRUE_FIRST_DEPLOY} tables=${public_table_count} preexisting='${PREEXISTING_REASON:-none}'"

if [ "$QUIESCE_BEFORE_MIGRATE" = "true" ]; then
  log "Quiescing existing application services (web, ai-worker, ai-service, api) before backup and migration..."
  dc stop web ai-worker ai-service api
fi

if [ "$TRUE_FIRST_DEPLOY" = "false" ]; then
  log "3/12 Running mandatory pre-migration PostgreSQL backup gate..."
  COMPOSE_PROJECT_NAME="$PROJECT_NAME" ENV_FILE="$EFFECTIVE_ENV_FILE" COMPOSE_FILE="$COMPOSE_FILE" \
    bash "${SCRIPT_DIR}/backup_postgres.sh"
  DEPLOY_PHASE="BACKUP_DONE"
else
  log "3/12 Verified clean empty initial database (0 tables, no prior volume/container/manifest); skipping pre-migration backup."
fi

log "4/12 Pulling digest-pinned application images (${TARGET_TAG})..."
dc pull api ai-service web
verify_pulled_image_digest "$MANIFEST_API_DIGEST"
verify_pulled_image_digest "$MANIFEST_AI_DIGEST"
verify_pulled_image_digest "$MANIFEST_WEB_DIGEST"
DEPLOY_PHASE="IMAGE_PULL_VERIFIED"

MIGRATE_LOG="${LOG_DIR}/migrate-${TARGET_TAG}-$(date -u +%Y%m%dT%H%M%SZ).log"
{
  echo "LAST_ATTEMPTED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "IMAGE_TAG=${TARGET_TAG}"
  echo "GIT_COMMIT=${MANIFEST_GIT_COMMIT}"
  echo "API_IMAGE_DIGEST=${MANIFEST_API_DIGEST}"
  echo "MIGRATE_LOG=${MIGRATE_LOG}"
} > "${MIGRATION_MARKER_FILE}.tmp"
chmod 600 "${MIGRATION_MARKER_FILE}.tmp"
mv -f "${MIGRATION_MARKER_FILE}.tmp" "$MIGRATION_MARKER_FILE"

log "5/12 Running EF Core database migrations (--migrate-only) -> ${MIGRATE_LOG}..."
DEPLOY_PHASE="MIGRATION_RUNNING"
dc run --rm migrate 2>&1 | tee "$MIGRATE_LOG"
MIGRATION_COMPLETED="true"
DEPLOY_PHASE="MIGRATION_COMPLETED"
log "Database migration succeeded (exit 0)."

DEPLOY_PHASE="CONTAINERS_UPDATING"
CONTAINERS_UPDATED="true"

log "6/12 Starting API service..."
dc up -d --no-deps --no-build api
wait_healthy api 90

log "7/12 Starting AI Service..."
dc up -d --no-deps --no-build ai-service
wait_healthy ai-service 60

log "8/12 Starting AI Worker..."
dc up -d --no-deps --no-build ai-worker
wait_healthy ai-worker 90

log "9/12 Starting Web Nginx container..."
dc up -d --no-deps --no-build web
wait_healthy web 60

log "10/12 Verifying running container image identities against digest-pinned manifest..."
verify_running_service_image api "$MANIFEST_API_DIGEST"
verify_running_service_image ai-service "$MANIFEST_AI_DIGEST"
verify_running_service_image ai-worker "$MANIFEST_AI_DIGEST"
verify_running_service_image web "$MANIFEST_WEB_DIGEST"

log "11/12 Running post-deploy smoke checks before updating release manifests..."
PUBLIC_HTTP_PORT="$PUBLIC_HTTP_PORT" bash "${SCRIPT_DIR}/smoke_test.sh"

log "12/12 Recording release manifests with promotion journal & recovery..."
DEPLOY_PHASE="MANIFEST_UPDATING"
mkdir -p "$RECOVERY_DIR"
chmod 700 "$RECOVERY_DIR"
rm -f "${RECOVERY_DIR}/previous.env.bak" "${RECOVERY_DIR}/current.env.bak"

if [ -f "$PREV_MANIFEST" ]; then
  cp "$PREV_MANIFEST" "${RECOVERY_DIR}/previous.env.bak"
  chmod 600 "${RECOVERY_DIR}/previous.env.bak"
fi
if [ -f "$CURR_MANIFEST" ]; then
  cp "$CURR_MANIFEST" "${RECOVERY_DIR}/current.env.bak"
  chmod 600 "${RECOVERY_DIR}/current.env.bak"
fi

{
  echo "PROMOTION_KIND=DEPLOY"
  echo "STARTED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "TARGET_TAG=${TARGET_TAG}"
  echo "API_IMAGE_DIGEST=${MANIFEST_API_DIGEST}"
} > "${PROMOTION_JOURNAL}.tmp"
chmod 600 "${PROMOTION_JOURNAL}.tmp"
mv -f "${PROMOTION_JOURNAL}.tmp" "$PROMOTION_JOURNAL"

emit_release_manifest() {
  echo "DEPLOYED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "GIT_COMMIT=${MANIFEST_GIT_COMMIT}"
  echo "IMAGE_TAG=${TARGET_TAG}"
  echo "DOCKER_REGISTRY_NAMESPACE=${TARGET_NAMESPACE}"
  echo "API_IMAGE_DIGEST=${MANIFEST_API_DIGEST}"
  echo "AI_IMAGE_DIGEST=${MANIFEST_AI_DIGEST}"
  echo "WEB_IMAGE_DIGEST=${MANIFEST_WEB_DIGEST}"
  echo "MIGRATION_LOG=${MIGRATE_LOG}"
}

arch_tmp="$(mktemp "${RELEASE_DIR}/.tmp-arch.XXXXXX")"
chmod 600 "$arch_tmp"
emit_release_manifest > "$arch_tmp"
mv -f "$arch_tmp" "${RELEASE_DIR}/release-${TARGET_TAG}.env"

if [ -f "${RECOVERY_DIR}/current.env.bak" ]; then
  prev_tmp="$(mktemp "${RELEASE_DIR}/.tmp-prev.XXXXXX")"
  chmod 600 "$prev_tmp"
  cp "${RECOVERY_DIR}/current.env.bak" "$prev_tmp"
  mv -f "$prev_tmp" "$PREV_MANIFEST"
  PREV_MANIFEST_ROTATED="true"
fi

curr_tmp="$(mktemp "${RELEASE_DIR}/.tmp-curr.XXXXXX")"
chmod 600 "$curr_tmp"
emit_release_manifest > "$curr_tmp"
mv -f "$curr_tmp" "$CURR_MANIFEST"
CURR_MANIFEST_WRITTEN="true"

rm -f "$PROMOTION_JOURNAL" "${RECOVERY_DIR}/previous.env.bak" "${RECOVERY_DIR}/current.env.bak"
DEPLOY_PHASE="COMPLETED"
log "Deployment completed successfully for ${TARGET_NAMESPACE}/*:${TARGET_TAG} (API=${MANIFEST_API_DIGEST})."
