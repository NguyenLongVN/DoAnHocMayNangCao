#!/usr/bin/env bash
set -euo pipefail

# Application rollback script (rolls back API, AI Service, AI Worker, Web to a digest-verified release manifest).
# NOTE: Does NOT automatically restore database snapshots; requires explicit schema-compatibility confirmation.
# Preserves `previous.env` unchanged on rollback (so a subsequent rollback does not bounce back to a broken release).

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

resolve_docker_bin

log() { printf '[rollback][%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

if [ ! -f "$COMPOSE_FILE" ]; then
  echo "ERROR: Compose file not found: $COMPOSE_FILE" >&2
  exit 1
fi
if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: Env file not found: $ENV_FILE" >&2
  exit 1
fi

acquire_release_lock

TARGET_TAG=""
MANIFEST_FILE="${RELEASE_MANIFEST:-}"
SCHEMA_CONFIRMED="${CONFIRM_SCHEMA_COMPATIBLE:-false}"

for arg in "$@"; do
  case "$arg" in
    --confirm-schema-compatible)
      SCHEMA_CONFIRMED="true"
      ;;
    *)
      if [ -z "$TARGET_TAG" ]; then
        TARGET_TAG="$arg"
      elif [ -z "$MANIFEST_FILE" ]; then
        MANIFEST_FILE="$arg"
      else
        echo "ERROR: Unexpected extra argument '${arg}'." >&2
        exit 1
      fi
      ;;
  esac
done

if [ "$SCHEMA_CONFIRMED" != "true" ]; then
  echo "ERROR: Rollback requires explicit backward schema compatibility confirmation (--confirm-schema-compatible or CONFIRM_SCHEMA_COMPATIBLE=true)." >&2
  echo "NOTICE: rollback_vps.sh never auto-restores PostgreSQL backups." >&2
  exit 1
fi

mkdir -p "$RELEASE_DIR"
if [ "$(id -u)" -eq 0 ]; then
  chown root:root "$RELEASE_DIR"
fi
chmod 700 "$RELEASE_DIR"

if [ -f "$PROMOTION_JOURNAL" ]; then
  echo "ERROR: Unresolved release manifest promotion journal found (${PROMOTION_JOURNAL})." >&2
  echo "RECOVERY: Inspect ${PROMOTION_JOURNAL} and ${RECOVERY_DIR} before proceeding." >&2
  exit 1
fi

EFFECTIVE_ENV_FILE=""
ROLLBACK_PHASE="PREFLIGHT"
CONTAINERS_UPDATED="false"
CURR_MANIFEST_WRITTEN="false"

cleanup() {
  if [ -n "$EFFECTIVE_ENV_FILE" ] && [ -f "$EFFECTIVE_ENV_FILE" ]; then
    rm -f "$EFFECTIVE_ENV_FILE"
  fi
}

on_rollback_error() {
  local exit_code="$?"
  echo "ERROR: Rollback failed at phase=${ROLLBACK_PHASE} (exit=${exit_code}, CONTAINERS_UPDATED=${CONTAINERS_UPDATED}, CURR_MANIFEST_WRITTEN=${CURR_MANIFEST_WRITTEN})." >&2
  if [ "$CONTAINERS_UPDATED" = "true" ] && [ "$CURR_MANIFEST_WRITTEN" = "false" ]; then
    echo "CRITICAL: Application containers may be in a partially rolled-back state; current.env was NOT updated." >&2
  fi
  if [ "$ROLLBACK_PHASE" = "MANIFEST_UPDATING" ] && [ -f "${RECOVERY_DIR}/current.env.bak" ] && [ "$CURR_MANIFEST_WRITTEN" = "false" ]; then
    cp "${RECOVERY_DIR}/current.env.bak" "$CURR_MANIFEST" 2>/dev/null || true
    echo "RECOVERY: Restored previous current.env from ${RECOVERY_DIR}/current.env.bak; inspect ${PROMOTION_JOURNAL}." >&2
  fi
  echo "NOTICE: Database was NOT automatically restored or modified." >&2
}

trap cleanup EXIT
trap on_rollback_error ERR

ENV_NAMESPACE="$(read_dotenv_scalar "$ENV_FILE" "DOCKER_REGISTRY_NAMESPACE")"
ENV_PUBLIC_HTTP_PORT="$(read_dotenv_scalar "$ENV_FILE" "PUBLIC_HTTP_PORT")"
ENV_POSTGRES_USER="$(read_dotenv_scalar "$ENV_FILE" "POSTGRES_USER")"
ENV_POSTGRES_DB="$(read_dotenv_scalar "$ENV_FILE" "POSTGRES_DB")"
TARGET_NAMESPACE="${DOCKER_REGISTRY_NAMESPACE:-$ENV_NAMESPACE}"
PUBLIC_HTTP_PORT="${PUBLIC_HTTP_PORT:-${ENV_PUBLIC_HTTP_PORT:-8088}}"
DB_USER="${ENV_POSTGRES_USER:-aiclassroom}"
DB_NAME="${ENV_POSTGRES_DB:-aiclassroom}"

validate_ghcr_namespace "$TARGET_NAMESPACE"
validate_pg_identifier "user" "$DB_USER"
validate_pg_identifier "database" "$DB_NAME"

if [ -z "$TARGET_TAG" ]; then
  if [ -f "$PREV_MANIFEST" ]; then
    TARGET_TAG="$(read_dotenv_scalar "$PREV_MANIFEST" "IMAGE_TAG")"
    MANIFEST_FILE="${MANIFEST_FILE:-$PREV_MANIFEST}"
  else
    echo "ERROR: First deployment has no previous release manifest (${PREV_MANIFEST}) and no target tag was supplied." >&2
    exit 1
  fi
fi

validate_release_tag "$TARGET_TAG"

if [ -z "$MANIFEST_FILE" ]; then
  if [ -f "$PREV_MANIFEST" ] && [ "$(read_dotenv_scalar "$PREV_MANIFEST" "IMAGE_TAG")" = "$TARGET_TAG" ]; then
    MANIFEST_FILE="$PREV_MANIFEST"
  elif [ -f "${RELEASE_DIR}/release-${TARGET_TAG}.env" ]; then
    MANIFEST_FILE="${RELEASE_DIR}/release-${TARGET_TAG}.env"
  fi
fi

if [ -z "$MANIFEST_FILE" ]; then
  echo "ERROR: Cannot roll back to '${TARGET_TAG}' without a verified release manifest (no matching previous.env or ${RELEASE_DIR}/release-${TARGET_TAG}.env)." >&2
  exit 1
fi

load_and_verify_release_manifest "$MANIFEST_FILE" "$TARGET_NAMESPACE" "$TARGET_TAG"

EFFECTIVE_ENV_FILE="$(mktemp "${RELEASE_DIR}/.rollback-env.XXXXXX")"
build_effective_compose_env \
  "$ENV_FILE" \
  "$EFFECTIVE_ENV_FILE" \
  "$TARGET_NAMESPACE" \
  "$TARGET_TAG" \
  "$MANIFEST_API_DIGEST" \
  "$MANIFEST_AI_DIGEST" \
  "$MANIFEST_WEB_DIGEST"

# Lock BOTH process env and EFFECTIVE_ENV_FILE against inherited env override.
export DOCKER_REGISTRY_NAMESPACE="$TARGET_NAMESPACE"
export IMAGE_TAG="$TARGET_TAG"
export API_IMAGE_REF="$MANIFEST_API_DIGEST"
export AI_IMAGE_REF="$MANIFEST_AI_DIGEST"
export WEB_IMAGE_REF="$MANIFEST_WEB_DIGEST"
export PUBLIC_HTTP_PORT

dc() { "${DOCKER_BIN[@]}" compose --project-name "$PROJECT_NAME" --env-file "$EFFECTIVE_ENV_FILE" -f "$COMPOSE_FILE" "$@"; }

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

dc config --quiet
verify_resolved_compose_targets dc \
  "$MANIFEST_API_DIGEST" \
  "$MANIFEST_AI_DIGEST" \
  "$MANIFEST_WEB_DIGEST" \
  "$DB_NAME" \
  "$DB_USER"

log "Pulling and verifying digest-pinned images for rollback tag=${TARGET_TAG} commit=${MANIFEST_GIT_COMMIT}..."
dc pull api ai-service web
verify_pulled_image_digest "$MANIFEST_API_DIGEST"
verify_pulled_image_digest "$MANIFEST_AI_DIGEST"
verify_pulled_image_digest "$MANIFEST_WEB_DIGEST"
ROLLBACK_PHASE="IMAGES_VERIFIED"

log "Rolling back application containers (Database untouched; schema compatibility confirmed by operator)..."
ROLLBACK_PHASE="CONTAINERS_UPDATING"
CONTAINERS_UPDATED="true"

dc up -d --no-deps --no-build api
wait_healthy api 90
dc up -d --no-deps --no-build ai-service
wait_healthy ai-service 60
dc up -d --no-deps --no-build ai-worker
wait_healthy ai-worker 90
dc up -d --no-deps --no-build web
wait_healthy web 60

verify_running_service_image api "$MANIFEST_API_DIGEST"
verify_running_service_image ai-service "$MANIFEST_AI_DIGEST"
verify_running_service_image ai-worker "$MANIFEST_AI_DIGEST"
verify_running_service_image web "$MANIFEST_WEB_DIGEST"

PUBLIC_HTTP_PORT="$PUBLIC_HTTP_PORT" bash "${SCRIPT_DIR}/smoke_test.sh"

ROLLBACK_PHASE="MANIFEST_UPDATING"
mkdir -p "$RECOVERY_DIR"
chmod 700 "$RECOVERY_DIR"
rm -f "${RECOVERY_DIR}/current.env.bak"
if [ -f "$CURR_MANIFEST" ]; then
  cp "$CURR_MANIFEST" "${RECOVERY_DIR}/current.env.bak"
  chmod 600 "${RECOVERY_DIR}/current.env.bak"
  old_tag="$(read_dotenv_scalar "$CURR_MANIFEST" "IMAGE_TAG" 2>/dev/null || true)"
  if [ -n "$old_tag" ] && [ "$old_tag" != "$TARGET_TAG" ]; then
    cp "$CURR_MANIFEST" "${RELEASE_DIR}/rolled-back-from-${old_tag}.env"
    chmod 600 "${RELEASE_DIR}/rolled-back-from-${old_tag}.env"
  fi
fi

{
  echo "PROMOTION_KIND=ROLLBACK"
  echo "STARTED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "TARGET_TAG=${TARGET_TAG}"
  echo "API_IMAGE_DIGEST=${MANIFEST_API_DIGEST}"
} > "${PROMOTION_JOURNAL}.tmp"
chmod 600 "${PROMOTION_JOURNAL}.tmp"
mv -f "${PROMOTION_JOURNAL}.tmp" "$PROMOTION_JOURNAL"

curr_tmp="$(mktemp "${RELEASE_DIR}/.tmp-curr.XXXXXX")"
chmod 600 "$curr_tmp"
{
  echo "ROLLED_BACK_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "GIT_COMMIT=${MANIFEST_GIT_COMMIT}"
  echo "IMAGE_TAG=${TARGET_TAG}"
  echo "DOCKER_REGISTRY_NAMESPACE=${TARGET_NAMESPACE}"
  echo "API_IMAGE_DIGEST=${MANIFEST_API_DIGEST}"
  echo "AI_IMAGE_DIGEST=${MANIFEST_AI_DIGEST}"
  echo "WEB_IMAGE_DIGEST=${MANIFEST_WEB_DIGEST}"
} > "$curr_tmp"
mv -f "$curr_tmp" "$CURR_MANIFEST"
CURR_MANIFEST_WRITTEN="true"

rm -f "$PROMOTION_JOURNAL" "${RECOVERY_DIR}/current.env.bak"
ROLLBACK_PHASE="COMPLETED"
log "Application rollback completed and verified for ${TARGET_NAMESPACE}/*:${TARGET_TAG} (previous.env preserved)."
