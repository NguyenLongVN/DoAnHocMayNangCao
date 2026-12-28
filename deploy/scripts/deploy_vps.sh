#!/usr/bin/env bash
set -euo pipefail

# Sequential pull-only Production deployment script for SmartClassHub on Ubuntu 24.04 VPS.
# Compatible with root execution, restricted sudoers wrappers, or interactive `sudo docker` for `deploy`.

DEPLOY_DIR="${DEPLOY_DIR:-/opt/smartclasshub}"
COMPOSE_FILE="${COMPOSE_FILE:-${DEPLOY_DIR}/docker-compose.production.yml}"
ENV_FILE="${ENV_FILE:-${DEPLOY_DIR}/.env.production}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-smartclasshub}"
RELEASE_DIR="${DEPLOY_DIR}/releases"
PREV_MANIFEST="${RELEASE_DIR}/previous.env"
CURR_MANIFEST="${RELEASE_DIR}/current.env"
MIN_FREE_DISK_MB="${MIN_FREE_DISK_MB:-3072}"
MIN_AVAIL_MEM_SWAP_MB="${MIN_AVAIL_MEM_SWAP_MB:-1024}"

if [ "$(id -u)" -eq 0 ] || docker info >/dev/null 2>&1; then
  DOCKER_BIN=(docker)
elif sudo -n docker info >/dev/null 2>&1; then
  DOCKER_BIN=(sudo -n docker)
elif [ -t 0 ]; then
  DOCKER_BIN=(sudo docker)
else
  echo "ERROR: Docker requires root or restricted sudo wrapper (deploy user is not in docker group)." >&2
  exit 1
fi

log() { printf '[deploy][%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
dc() { "${DOCKER_BIN[@]}" compose --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }

if [ ! -f "$COMPOSE_FILE" ]; then
  echo "ERROR: Compose file not found: $COMPOSE_FILE" >&2
  exit 1
fi
if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: Env file not found: $ENV_FILE" >&2
  exit 1
fi

if [ "${1:-}" != "" ]; then
  export IMAGE_TAG="$1"
fi

mkdir -p "$RELEASE_DIR"

log "1/11 Preflight checks (disk, memory/swap, compose config)..."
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

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

: "${DOCKER_REGISTRY_NAMESPACE:?DOCKER_REGISTRY_NAMESPACE is required}"
: "${IMAGE_TAG:?IMAGE_TAG is required}"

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

FIRST_DEPLOY="true"
if [ -n "$(dc ps -q postgres 2>/dev/null || true)" ]; then
  FIRST_DEPLOY="false"
fi
log "Deployment mode: FIRST_DEPLOY=${FIRST_DEPLOY}, release=${DOCKER_REGISTRY_NAMESPACE}/*:${IMAGE_TAG}"

if [ -f "$CURR_MANIFEST" ]; then
  cp "$CURR_MANIFEST" "$PREV_MANIFEST"
  chmod 600 "$PREV_MANIFEST"
fi

log "2/11 Starting PostgreSQL & Redis..."
if [ "$FIRST_DEPLOY" = "true" ]; then
  dc pull postgres redis
fi
dc up -d --no-build postgres
wait_healthy postgres 90
dc up -d --no-build redis
wait_healthy redis 60

if [ "$FIRST_DEPLOY" = "false" ] && [ "${SKIP_PREDEPLOY_BACKUP:-false}" != "true" ]; then
  log "3/11 Running pre-migration PostgreSQL backup gate..."
  COMPOSE_PROJECT_NAME="$PROJECT_NAME" ENV_FILE="$ENV_FILE" COMPOSE_FILE="$COMPOSE_FILE" \
    bash "${DEPLOY_DIR}/deploy/scripts/backup_postgres.sh"
else
  log "3/11 Skipping pre-migration backup (FIRST_DEPLOY=${FIRST_DEPLOY})."
fi

log "4/11 Pulling application images for tag ${IMAGE_TAG}..."
dc pull api ai-service web

log "5/11 Running EF Core database migrations (--migrate-only)..."
if ! dc run --rm migrate; then
  echo "ERROR: Database migration failed! Aborting deployment before starting API/AI/Web." >&2
  exit 1
fi
log "Database migration succeeded (exit 0)."

log "6/11 Starting API service..."
dc up -d --no-deps --no-build api
wait_healthy api 90

log "7/11 Starting AI Service..."
dc up -d --no-deps --no-build ai-service
wait_healthy ai-service 60

log "8/11 Starting AI Worker..."
dc up -d --no-deps --no-build ai-worke
wait_healthy ai-worker 90

log "9/11 Starting Web Nginx container..."
dc up -d --no-deps --no-build web
wait_healthy web 60

log "10/11 Recording active release manifest..."
{
  echo "DEPLOYED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "DOCKER_REGISTRY_NAMESPACE=${DOCKER_REGISTRY_NAMESPACE}"
  echo "IMAGE_TAG=${IMAGE_TAG}"
  echo "API_IMAGE_DIGEST=$("${DOCKER_BIN[@]}" image inspect --format='{{index .RepoDigests 0}}' "${DOCKER_REGISTRY_NAMESPACE}/smartclasshub-api:${IMAGE_TAG}" 2>/dev/null || echo 'local')"
  echo "AI_IMAGE_DIGEST=$("${DOCKER_BIN[@]}" image inspect --format='{{index .RepoDigests 0}}' "${DOCKER_REGISTRY_NAMESPACE}/smartclasshub-ai:${IMAGE_TAG}" 2>/dev/null || echo 'local')"
  echo "WEB_IMAGE_DIGEST=$("${DOCKER_BIN[@]}" image inspect --format='{{index .RepoDigests 0}}' "${DOCKER_REGISTRY_NAMESPACE}/smartclasshub-web:${IMAGE_TAG}" 2>/dev/null || echo 'local')"
} > "$CURR_MANIFEST"
chmod 600 "$CURR_MANIFEST"

log "11/11 Running post-deploy smoke checks..."
PUBLIC_HTTP_PORT="${PUBLIC_HTTP_PORT:-8088}" bash "${DEPLOY_DIR}/deploy/scripts/smoke_test.sh"

log "Deployment completed successfully for tag ${IMAGE_TAG}."
