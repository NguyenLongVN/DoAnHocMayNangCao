#!/usr/bin/env bash
set -euo pipefail

# Application rollback script (rolls back API, AI Service, AI Worker, Web to previous release tag).
# NOTE: Does NOT automatically restore database snapshots; verify backward schema compatibility first.

DEPLOY_DIR="${DEPLOY_DIR:-/opt/smartclasshub}"
COMPOSE_FILE="${COMPOSE_FILE:-${DEPLOY_DIR}/docker-compose.production.yml}"
ENV_FILE="${ENV_FILE:-${DEPLOY_DIR}/.env.production}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-smartclasshub}"
PREV_MANIFEST="${DEPLOY_DIR}/releases/previous.env"
CURR_MANIFEST="${DEPLOY_DIR}/releases/current.env"

if [ "$(id -u)" -eq 0 ] || docker info >/dev/null 2>&1; then
  DOCKER_BIN=(docker)
elif sudo -n docker info >/dev/null 2>&1; then
  DOCKER_BIN=(sudo -n docker)
elif [ -t 0 ]; then
  DOCKER_BIN=(sudo docker)
else
  echo "ERROR: Docker requires root or restricted sudo wrapper." >&2
  exit 1
fi

log() { printf '[rollback][%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
dc() { "${DOCKER_BIN[@]}" compose --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }

if [ "${1:-}" != "" ]; then
  TARGET_TAG="$1"
elif [ -f "$PREV_MANIFEST" ]; then
  TARGET_TAG="$(awk -F= '/^IMAGE_TAG=/{print $2}' "$PREV_MANIFEST")"
else
  echo "ERROR: No target tag supplied and $PREV_MANIFEST not found." >&2
  exit 1
fi

if [ -z "${TARGET_TAG:-}" ]; then
  echo "ERROR: Empty target rollback tag." >&2
  exit 1
fi

export IMAGE_TAG="$TARGET_TAG"
log "Rolling back application containers to IMAGE_TAG=${IMAGE_TAG} (Database untouched)..."

dc pull api ai-service web
dc up -d --no-deps --no-build api
dc up -d --no-deps --no-build ai-service
dc up -d --no-deps --no-build ai-worke
dc up -d --no-deps --no-build web

sleep 5
PUBLIC_HTTP_PORT="${PUBLIC_HTTP_PORT:-8088}" bash "${DEPLOY_DIR}/deploy/scripts/smoke_test.sh"

if [ -f "$PREV_MANIFEST" ]; then
  cp "$PREV_MANIFEST" "$CURR_MANIFEST"
  chmod 600 "$CURR_MANIFEST"
fi

log "Application rollback completed to IMAGE_TAG=${IMAGE_TAG}."
