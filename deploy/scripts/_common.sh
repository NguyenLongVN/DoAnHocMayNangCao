#!/usr/bin/env bash
# Shared reliability, dotenv-safety, lock, container-verification, and release-manifest helpers.
#
# Supported dotenv subset:
# - Blank lines and full-line comments (`# ...`)
# - `KEY=VALUE` assignments matching `^[A-Za-z_][A-Za-z0-9_]*=.*$` (no `export `, no multi-line values)
# - Duplicate keys are rejected (fail closed)
# - Forbidden Compose/Docker/shell/libpq control keys are rejected
# - `build_effective_compose_env` normalizes CRLF -> LF, omits overridden release identity keys,
#   and forwards all other lines unchanged to Docker Compose's native dotenv parser.
# - `read_dotenv_scalar` requires clean scalar metadata (fails closed on inline comments, `$` interpolation,
#   or unsupported escapes/quotes).

resolve_docker_bin() {
  if [ -n "${DOCKER_BIN_OVERRIDE:-}" ]; then
    DOCKER_BIN=("$DOCKER_BIN_OVERRIDE")
  elif [ "$(id -u)" -eq 0 ] || docker info >/dev/null 2>&1; then
    DOCKER_BIN=(docker)
  elif sudo -n docker info >/dev/null 2>&1; then
    DOCKER_BIN=(sudo -n docker)
  elif [ -t 0 ]; then
    DOCKER_BIN=(sudo docker)
  else
    echo "ERROR: Docker requires root or restricted sudo wrapper (deploy user is not in docker group)." >&2
    return 1
  fi
}

is_forbidden_control_key() {
  case "$1" in
    COMPOSE_FILE|COMPOSE_PROJECT_NAME|COMPOSE_ENV_FILES|COMPOSE_PROFILES|\
    COMPOSE_IGNORE_ORPHANS|COMPOSE_COMPATIBILITY|\
    DOCKER_HOST|DOCKER_CONTEXT|DOCKER_CONFIG|DOCKER_TLS_VERIFY|DOCKER_CERT_PATH|DOCKER_API_VERSION|\
    PATH|LD_PRELOAD|LD_LIBRARY_PATH|BASH_ENV|ENV|IFS|\
    PGHOST|PGPORT|PGDATABASE|PGUSER|PGPASSWORD|PGPASSFILE|PGSERVICE)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

validate_pg_identifier() {
  local label="$1"
  local value="$2"
  if [[ ! "$value" =~ ^[a-zA-Z_][a-zA-Z0-9_]{0,62}$ ]]; then
    echo "ERROR: Invalid PostgreSQL ${label} '${value}'. Expected ^[a-zA-Z_][a-zA-Z0-9_]{0,62}$." >&2
    return 1
  fi
}

validate_dotenv_structure() {
  local file="$1"
  local line key lineno=0 seen_keys=""
  while IFS= read -r line || [ -n "$line" ]; do
    lineno=$((lineno + 1))
    line="${line%$'\r'}"
    [[ "$line" =~ ^[[:space:]]*$ ]] && continue
    [[ "$line" =~ ^[[:space:]]*# ]] && continue

    if [[ ! "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
      echo "ERROR: Invalid dotenv syntax in ${file} at line ${lineno}." >&2
      return 1
    fi
    key="${BASH_REMATCH[1]}"
    if is_forbidden_control_key "$key"; then
      echo "ERROR: Forbidden Compose/Docker/runtime control variable '${key}' in ${file} at line ${lineno}." >&2
      return 1
    fi
    if printf '%s\n' "$seen_keys" | grep -Fxq "$key"; then
      echo "ERROR: Duplicate dotenv key '${key}' in ${file} at line ${lineno}." >&2
      return 1
    fi
    seen_keys="${seen_keys}${key}"$'\n'
  done < "$file"
}

# Read a single scalar metadata value strictly without shell execution.
# Rejects inline comments, `$` interpolation, backticks, or mismatched/nested quotes on metadata keys.
read_dotenv_scalar() {
  local file="$1"
  local target_key="$2"
  local line key raw_val val=""
  validate_dotenv_structure "$file" || return 1

  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    [[ "$line" =~ ^[[:space:]]*$ ]] && continue
    [[ "$line" =~ ^[[:space:]]*# ]] && continue
    key="${line%%=*}"
    if [ "$key" = "$target_key" ]; then
      raw_val="${line#*=}"
      if [[ "$raw_val" =~ ^\"([^\"]*)\"$ ]]; then
        val="${BASH_REMATCH[1]}"
        if [[ "$val" == *'$'* ]] || [[ "$val" == *'`'* ]] || [[ "$val" == *'\'* ]]; then
          echo "ERROR: Unsupported escape or interpolation in quoted metadata '${target_key}'." >&2
          return 1
        fi
      elif [[ "$raw_val" =~ ^\'([^\']*)\'$ ]]; then
        val="${BASH_REMATCH[1]}"
      else
        if [[ "$raw_val" =~ [[:space:]]# ]] || [[ "$raw_val" == *'$'* ]] || [[ "$raw_val" == *'`'* ]] || [[ "$raw_val" == *\"* ]] || [[ "$raw_val" == *\'* ]]; then
          echo "ERROR: Unsupported unquoted inline comment, quote, or interpolation in metadata '${target_key}'." >&2
          return 1
        fi
        val="$raw_val"
      fi
    fi
  done < "$file"
  printf '%s' "$val"
}

# Validate dotenv syntax/control/duplicates, preserve secret lines unchanged (CRLF->LF normalized),
# and append authoritative release-identity overrides.
build_effective_compose_env() {
  local src_env="$1"
  local out_env="$2"
  local ns="$3"
  local tag="$4"
  local api_ref="${5:-}"
  local ai_ref="${6:-}"
  local web_ref="${7:-}"

  validate_dotenv_structure "$src_env" || return 1

  : > "$out_env"
  chmod 600 "$out_env"

  local line key
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    if [[ ! "$line" =~ ^[[:space:]]*$ ]] && [[ ! "$line" =~ ^[[:space:]]*# ]]; then
      key="${line%%=*}"
      case "$key" in
        DOCKER_REGISTRY_NAMESPACE|IMAGE_TAG|API_IMAGE_REF|AI_IMAGE_REF|WEB_IMAGE_REF)
          continue
          ;;
      esac
    fi
    printf '%s\n' "$line" >> "$out_env"
  done < "$src_env"

  {
    printf 'DOCKER_REGISTRY_NAMESPACE=%s\n' "$ns"
    printf 'IMAGE_TAG=%s\n' "$tag"
    if [ -n "$api_ref" ]; then
      printf 'API_IMAGE_REF=%s\n' "$api_ref"
    fi
    if [ -n "$ai_ref" ]; then
      printf 'AI_IMAGE_REF=%s\n' "$ai_ref"
    fi
    if [ -n "$web_ref" ]; then
      printf 'WEB_IMAGE_REF=%s\n' "$web_ref"
    fi
  } >> "$out_env"
}

validate_ghcr_namespace() {
  local ns="$1"
  if [ -z "$ns" ]; then
    echo "ERROR: DOCKER_REGISTRY_NAMESPACE is required." >&2
    return 1
  fi
  if [[ ! "$ns" =~ ^ghcr\.io/[a-z0-9]+([._-][a-z0-9]+)*$ ]]; then
    echo "ERROR: Invalid GHCR namespace '${ns}'. Expected lowercase 'ghcr.io/<owner>' (e.g. ghcr.io/nguyenlongvn)." >&2
    return 1
  fi
}

validate_release_tag() {
  local tag="$1"
  if [ -z "$tag" ]; then
    echo "ERROR: IMAGE_TAG is required." >&2
    return 1
  fi
  if [ "${tag,,}" = "latest" ] || [[ "$tag" == *REPLACE* ]] || [ "$tag" = "manual" ]; then
    echo "ERROR: Forbidden release tag '${tag}'. Use a 12-char Git commit SHA paired with verified @sha256 digests." >&2
    return 1
  fi
  if [[ ! "$tag" =~ ^[0-9a-f]{12}$ ]]; then
    echo "ERROR: Invalid IMAGE_TAG '${tag}'. Expected 12-char lowercase hex commit SHA." >&2
    return 1
  fi
}

validate_manifest_digest() {
  local label="$1"
  local digest_ref="$2"
  local ns="$3"
  local repo="$4"
  local expected_prefix="${ns}/${repo}@sha256:"

  if [ -z "$digest_ref" ] || [ "$digest_ref" = "local" ] || [ "$digest_ref" = "unavailable" ]; then
    echo "ERROR: ${label} missing registry digest ('${digest_ref:-empty}')." >&2
    return 1
  fi
  if [[ "$digest_ref" != "${expected_prefix}"* ]]; then
    echo "ERROR: ${label} repository mismatch: got '${digest_ref}', expected prefix '${expected_prefix}'." >&2
    return 1
  fi
  local hash_part="${digest_ref#${expected_prefix}}"
  if [[ ! "$hash_part" =~ ^[0-9a-f]{64}$ ]]; then
    echo "ERROR: ${label} has invalid sha256 digest '${digest_ref}'." >&2
    return 1
  fi
}

load_and_verify_release_manifest() {
  local manifest_file="$1"
  local expected_ns="$2"
  local expected_tag="$3"

  if [ ! -f "$manifest_file" ]; then
    echo "ERROR: Release manifest not found: ${manifest_file}" >&2
    return 1
  fi

  validate_dotenv_structure "$manifest_file" || return 1

  MANIFEST_GIT_COMMIT="$(read_dotenv_scalar "$manifest_file" "GIT_COMMIT")"
  MANIFEST_IMAGE_TAG="$(read_dotenv_scalar "$manifest_file" "IMAGE_TAG")"
  MANIFEST_NAMESPACE="$(read_dotenv_scalar "$manifest_file" "DOCKER_REGISTRY_NAMESPACE")"
  MANIFEST_API_DIGEST="$(read_dotenv_scalar "$manifest_file" "API_IMAGE_DIGEST")"
  MANIFEST_AI_DIGEST="$(read_dotenv_scalar "$manifest_file" "AI_IMAGE_DIGEST")"
  MANIFEST_WEB_DIGEST="$(read_dotenv_scalar "$manifest_file" "WEB_IMAGE_DIGEST")"

  if [[ ! "$MANIFEST_GIT_COMMIT" =~ ^[0-9a-f]{40}$ ]]; then
    echo "ERROR: Invalid GIT_COMMIT in manifest '${manifest_file}': '${MANIFEST_GIT_COMMIT}'." >&2
    return 1
  fi
  if [ "$MANIFEST_NAMESPACE" != "$expected_ns" ]; then
    echo "ERROR: Manifest namespace '${MANIFEST_NAMESPACE}' does not match '${expected_ns}'." >&2
    return 1
  fi
  if [ "$MANIFEST_IMAGE_TAG" != "$expected_tag" ]; then
    echo "ERROR: Manifest IMAGE_TAG '${MANIFEST_IMAGE_TAG}' does not match requested '${expected_tag}'." >&2
    return 1
  fi
  if [ "${MANIFEST_GIT_COMMIT:0:12}" != "$expected_tag" ]; then
    echo "ERROR: Manifest IMAGE_TAG '${expected_tag}' is not the 12-char prefix of GIT_COMMIT '${MANIFEST_GIT_COMMIT}'." >&2
    return 1
  fi

  validate_manifest_digest "API_IMAGE_DIGEST" "$MANIFEST_API_DIGEST" "$expected_ns" "smartclasshub-api" || return 1
  validate_manifest_digest "AI_IMAGE_DIGEST" "$MANIFEST_AI_DIGEST" "$expected_ns" "smartclasshub-ai" || return 1
  validate_manifest_digest "WEB_IMAGE_DIGEST" "$MANIFEST_WEB_DIGEST" "$expected_ns" "smartclasshub-web" || return 1
}

acquire_release_lock() {
  if ! command -v flock >/dev/null 2>&1; then
    echo "ERROR: Required command 'flock' is not installed; refusing concurrent-unsafe release operation." >&2
    return 1
  fi
  local lock_file="${RELEASE_LOCK_FILE:-/run/lock/smartclasshub/release.lock}"
  local lock_dir
  lock_dir="$(dirname "$lock_file")"
  mkdir -p "$lock_dir"
  if [ "$(id -u)" -eq 0 ]; then
    chown root:root "$lock_dir"
  fi
  chmod 700 "$lock_dir"
  exec 9>"$lock_file"
  if ! flock -n 9; then
    echo "ERROR: Another deployment, rollback, or restore is already in progress (lock: ${lock_file})." >&2
    return 1
  fi
}

acquire_backup_lock() {
  if ! command -v flock >/dev/null 2>&1; then
    echo "ERROR: Required command 'flock' is not installed; refusing concurrent-unsafe backup operation." >&2
    return 1
  fi
  local lock_file="${BACKUP_LOCK_FILE:-/run/lock/smartclasshub/backup.lock}"
  local lock_dir
  lock_dir="$(dirname "$lock_file")"
  mkdir -p "$lock_dir"
  if [ "$(id -u)" -eq 0 ]; then
    chown root:root "$lock_dir"
  fi
  chmod 700 "$lock_dir"
  exec 8>"$lock_file"
  if ! flock -n 8; then
    echo "ERROR: Another backup job is already in progress (lock: ${lock_file})." >&2
    return 1
  fi
}

# Parse resolved `docker compose config` in memory (NEVER printing config containing secrets)
# to verify per-service image refs and postgres metadata match expectations BEFORE pull/up/migrate.
verify_resolved_compose_targets() {
  local compose_cmd_fn="$1"
  local exp_api_ref="$2"
  local exp_ai_ref="$3"
  local exp_web_ref="$4"
  local exp_db_name="$5"
  local exp_db_user="$6"

  local resolved_cfg=""
  if ! resolved_cfg="$("$compose_cmd_fn" config)"; then
    echo "ERROR: Failed to resolve Docker Compose configuration." >&2
    return 1
  fi

  extract_compose_service_image() {
    local svc="$1"
    printf '%s\n' "$resolved_cfg" | awk -v target="$svc" '
      /^services:[[:space:]]*$/ { in_services=1; next }
      in_services && /^[^[:space:]]/ { in_services=0 }
      in_services && $0 ~ "^  " target ":[[:space:]]*$" { in_svc=1; next }
      in_svc && /^  [^[:space:]]/ { in_svc=0 }
      in_svc && /^    image:[[:space:]]+/ {
        sub(/^    image:[[:space:]]+/, "");
        gsub(/^["'\'']|["'\'']$/, "");
        print;
        exit
      }
    '
  }

  local img_migrate img_api img_ai_svc img_ai_wrk img_web
  img_migrate="$(extract_compose_service_image migrate)"
  img_api="$(extract_compose_service_image api)"
  img_ai_svc="$(extract_compose_service_image ai-service)"
  img_ai_wrk="$(extract_compose_service_image ai-worker)"
  img_web="$(extract_compose_service_image web)"

  [ "$img_migrate" = "$exp_api_ref" ] || { echo "ERROR: Compose 'migrate' resolved to '${img_migrate}', expected '${exp_api_ref}'." >&2; return 1; }
  [ "$img_api" = "$exp_api_ref" ] || { echo "ERROR: Compose 'api' resolved to '${img_api}', expected '${exp_api_ref}'." >&2; return 1; }
  [ "$img_ai_svc" = "$exp_ai_ref" ] || { echo "ERROR: Compose 'ai-service' resolved to '${img_ai_svc}', expected '${exp_ai_ref}'." >&2; return 1; }
  [ "$img_ai_wrk" = "$exp_ai_ref" ] || { echo "ERROR: Compose 'ai-worker' resolved to '${img_ai_wrk}', expected '${exp_ai_ref}'." >&2; return 1; }
  [ "$img_web" = "$exp_web_ref" ] || { echo "ERROR: Compose 'web' resolved to '${img_web}', expected '${exp_web_ref}'." >&2; return 1; }

  # Verify postgres environment metadata in resolved Compose agrees with script DB_NAME/DB_USER (when present).
  local cfg_pg_db cfg_pg_user
  cfg_pg_db="$(printf '%s\n' "$resolved_cfg" | awk '
    /^services:[[:space:]]*$/ { s=1; next }
    s && /^[^[:space:]]/ { s=0 }
    s && /^  postgres:[[:space:]]*$/ { p=1; next }
    p && /^  [^[:space:]]/ { p=0 }
    p && /^      POSTGRES_DB:[[:space:]]+/ { sub(/^      POSTGRES_DB:[[:space:]]+/, ""); gsub(/^["'\'']|["'\'']$/, ""); print; exit }
  ')"
  cfg_pg_user="$(printf '%s\n' "$resolved_cfg" | awk '
    /^services:[[:space:]]*$/ { s=1; next }
    s && /^[^[:space:]]/ { s=0 }
    s && /^  postgres:[[:space:]]*$/ { p=1; next }
    p && /^  [^[:space:]]/ { p=0 }
    p && /^      POSTGRES_USER:[[:space:]]+/ { sub(/^      POSTGRES_USER:[[:space:]]+/, ""); gsub(/^["'\'']|["'\'']$/, ""); print; exit }
  ')"
  if [ -n "$cfg_pg_db" ] && [ "$cfg_pg_db" != "$exp_db_name" ]; then
    echo "ERROR: Compose POSTGRES_DB ('${cfg_pg_db}') does not match expected DB_NAME ('${exp_db_name}')." >&2
    return 1
  fi
  if [ -n "$cfg_pg_user" ] && [ "$cfg_pg_user" != "$exp_db_user" ]; then
    echo "ERROR: Compose POSTGRES_USER ('${cfg_pg_user}') does not match expected DB_USER ('${exp_db_user}')." >&2
    return 1
  fi
}

# Resolve PostgreSQL container strictly without silent fallback to dev `aiclassroom-postgres`.
resolve_verified_postgres_container() {
  local compose_file="$1"
  local env_file="$2"
  local project_name="$3"
  local cid="${POSTGRES_CONTAINER:-}"

  if [ -z "$cid" ]; then
    if [ ! -f "$compose_file" ]; then
      echo "ERROR: Compose file not found (${compose_file}); cannot resolve postgres container." >&2
      return 1
    fi
    local compose_args=("--project-name" "$project_name")
    if [ -n "$env_file" ] && [ -f "$env_file" ]; then
      compose_args+=("--env-file" "$env_file")
    fi
    compose_args+=("-f" "$compose_file" "ps" "-q" "postgres")

    if ! cid="$("${DOCKER_BIN[@]}" compose "${compose_args[@]}")"; then
      echo "ERROR: Failed to query Docker Compose for service 'postgres' in project '${project_name}'." >&2
      return 1
    fi
  fi

  if [ -z "$cid" ]; then
    echo "ERROR: No running PostgreSQL container found for Compose project '${project_name}' (refusing unsafe fallback)." >&2
    return 1
  fi

  local inspect_meta status label_proj label_svc
  if ! inspect_meta="$("${DOCKER_BIN[@]}" inspect -f '{{.State.Status}}|{{index .Config.Labels "com.docker.compose.project"}}|{{index .Config.Labels "com.docker.compose.service"}}' "$cid")"; then
    echo "ERROR: Failed to inspect PostgreSQL container '${cid}'." >&2
    return 1
  fi

  IFS='|' read -r status label_proj label_svc <<< "$inspect_meta"
  if [ "$status" != "running" ]; then
    echo "ERROR: PostgreSQL container '${cid}' is not running (status=${status})." >&2
    return 1
  fi
  if [ "$label_proj" != "$project_name" ] || [ "$label_svc" != "postgres" ]; then
    echo "ERROR: Container '${cid}' identity mismatch (project='${label_proj}', service='${label_svc}'; expected project='${project_name}', service='postgres')." >&2
    return 1
  fi

  VERIFIED_PG_CONTAINER="$cid"
}

verify_pulled_image_digest() {
  local image_ref="$1"
  local repo_digests
  repo_digests="$("${DOCKER_BIN[@]}" image inspect --format='{{range .RepoDigests}}{{println .}}{{end}}' "$image_ref")" || {
    echo "ERROR: Pulled image '${image_ref}' missing locally." >&2
    return 1
  }
  if ! printf '%s\n' "$repo_digests" | grep -Fxq "$image_ref"; then
    echo "ERROR: Local RepoDigests for '${image_ref}' do not match expected immutable digest." >&2
    return 1
  fi
}

verify_running_service_image() {
  local svc="$1"
  local expected_ref="$2"
  local expected_img_id cid actual_img_id actual_cfg_image

  expected_img_id="$("${DOCKER_BIN[@]}" image inspect --format='{{.Id}}' "$expected_ref")"
  cid="$(dc ps -q "$svc")"
  if [ -z "$cid" ]; then
    echo "ERROR: Container for service '${svc}' not found after startup." >&2
    return 1
  fi
  actual_img_id="$("${DOCKER_BIN[@]}" inspect --format='{{.Image}}' "$cid")"
  actual_cfg_image="$("${DOCKER_BIN[@]}" inspect --format='{{.Config.Image}}' "$cid")"

  if [ "$actual_img_id" != "$expected_img_id" ] || [ "$actual_cfg_image" != "$expected_ref" ]; then
    echo "ERROR: Image identity mismatch on '${svc}': running id=${actual_img_id} ref=${actual_cfg_image}, expected id=${expected_img_id} ref=${expected_ref}." >&2
    return 1
  fi
}
