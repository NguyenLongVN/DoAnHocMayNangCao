pipeline {
    agent {
        label "${env.JENKINS_AGENT_LABEL ?: 'linux-docker'}"
    }

    parameters {
        choice(
            name: 'DEPLOY_MODE',
            choices: ['AUTO_SSH', 'MANUAL_HANDOVER'],
            description: 'AUTO_SSH (default) runs automated forced-command SSH deploy (<SHA12> + stdin manifest) after all CI, Trivy, GHCR push, and remote digest gates pass; MANUAL_HANDOVER archives verified release-manifest.env for manual VPS pull-only deploy.'
        )
        booleanParam(
            name: 'ALLOW_UNSCANNED_RELEASE',
            defaultValue: false,
            description: 'Only set true for an explicit emergency bypass when Trivy is unavailable in MANUAL_HANDOVER; always forbidden for AUTO_SSH.'
        )
    }

    triggers {
        pollSCM('H/5 * * * *')
    }

    options {
        disableConcurrentBuilds()
        timeout(time: 45, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '20'))
    }

    environment {
        DOCKER_REGISTRY_NAMESPACE = "${env.DOCKER_REGISTRY_NAMESPACE ?: 'ghcr.io/nguyenlongvn'}"
        VPS_HOST = "${env.VPS_HOST ?: '103.146.122.70'}"
        VPS_USER = "${env.VPS_USER ?: 'deploy'}"
        VPS_DEPLOY_DIR = '/opt/smartclasshub'
        COMPOSE_PROD = 'docker-compose.production.yml'
        COMPOSE_BUILD = 'docker-compose.production.build.yml'
    }

    stages {
        stage('Checkout & Source Validation') {
            steps {
                checkout scm
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    rm -f release-manifest.env release-manifest.env.tmp
                '''
                script {
                    def fullSha = sh(
                        script: '#!/usr/bin/env bash\nset -euo pipefail\ngit rev-parse HEAD',
                        returnStdout: true
                    ).trim()
                    if (!(fullSha ==~ /^[0-9a-f]{40}$/)) {
                        error("BLOCKED: Invalid Git commit SHA '${fullSha}'.")
                    }

                    def branchName = (env.BRANCH_NAME ?: env.GIT_BRANCH ?: '').trim()
                    def gitRef = sh(
                        script: '#!/usr/bin/env bash\nset -euo pipefail\ngit rev-parse --abbrev-ref HEAD',
                        returnStdout: true
                    ).trim()
                    def isMain = (branchName == 'main' || branchName == 'origin/main' || gitRef == 'main')
                    if (!isMain) {
                        env.IS_MAIN_RELEASE = 'false'
                    } else {
                        def statusOut = sh(
                            script: '#!/usr/bin/env bash\nset -euo pipefail\ngit status --porcelain',
                            returnStdout: true
                        ).trim()
                        if (statusOut) {
                            error("BLOCKED: Working tree must be clean before main release build:\n${statusOut}")
                        }
                        env.IS_MAIN_RELEASE = 'true'
                    }

                    if (params.DEPLOY_MODE == 'AUTO_SSH' && params.ALLOW_UNSCANNED_RELEASE) {
                        error("BLOCKED: ALLOW_UNSCANNED_RELEASE=true is forbidden when DEPLOY_MODE=AUTO_SSH.")
                    }

                    env.FULL_GIT_COMMIT = fullSha
                    env.IMAGE_TAG = fullSha.substring(0, 12)
                }
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    test -f docker-compose.production.yml
                    test -f docker-compose.production.build.yml
                    test -f deploy/scripts/_common.sh
                    test -f deploy/scripts/deploy_vps.sh
                    test -f deploy/scripts/rollback_vps.sh

                    if [[ ! "${DOCKER_REGISTRY_NAMESPACE}" =~ ^ghcr\\.io/[a-z0-9]+([._-][a-z0-9]+)*$ ]]; then
                        echo "ERROR: Invalid GHCR namespace '${DOCKER_REGISTRY_NAMESPACE}'. Expected lowercase ghcr.io/<owner>." >&2
                        exit 1
                    fi
                    if [[ ! "${IMAGE_TAG}" =~ ^[0-9a-f]{12}$ ]]; then
                        echo "ERROR: Invalid IMAGE_TAG '${IMAGE_TAG}'. Expected 12-char lowercase hex commit SHA." >&2
                        exit 1
                    fi
                    echo "Source identity verified: commit=${FULL_GIT_COMMIT} tag=${IMAGE_TAG} main_release=${IS_MAIN_RELEASE} ns=${DOCKER_REGISTRY_NAMESPACE}"
                '''
            }
        }

        stage('Secret Scan') {
            steps {
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    # Distinguish git grep matches (0), clean repo (1), and scanner execution failure (>1).
                    set +e
                    matches="$(git grep -lE 'AIza[0-9A-Za-z_-]{20,}|GOCSPX-[0-9A-Za-z_-]{15,}|AQ\\.Ab8RN[0-9A-Za-z._-]{15,}|ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}' -- ':!.env*' ':!*.example')"
                    grep_rc=$?
                    set -e
                    if [ "$grep_rc" -eq 0 ]; then
                        echo "ERROR: Potential hardcoded secret found in tracked files:" >&2
                        printf '%s\n' "$matches" >&2
                        exit 1
                    elif [ "$grep_rc" -gt 1 ]; then
                        echo "ERROR: Secret scanner git grep failed with exit code ${grep_rc}." >&2
                        exit "$grep_rc"
                    fi
                '''
            }
        }

        stage('CI Target Sandbox Verification') {
            steps {
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    if [ "${JENKINS_CI_SANDBOX_CONFIRMED:-false}" != "true" ]; then
                        echo "BLOCKED (REL-F06): JENKINS_CI_SANDBOX_CONFIRMED=true is required to prove PostgreSQL/Redis are dedicated CI sandboxes." >&2
                        exit 1
                    fi
                    python3 - <<'PY'
import os
import re
from urllib.parse import urlparse

ALLOWED_PG_HOSTS = {"127.0.0.1", "localhost", "postgres-ci", "ci-postgres"}
ALLOWED_REDIS_HOSTS = {"127.0.0.1", "localhost", "redis-ci", "ci-redis"}
CI_DB_PATTERN = re.compile(r"^(aiclassroom_it_test|aiclassroom_[a-z0-9_]*ci[a-z0-9_]*)$")

def check_npgsql(var_name: str) -> None:
    raw = os.environ.get(var_name, "").strip()
    if not raw:
        raise SystemExit(f"BLOCKED (REL-F06): Missing required {var_name}.")
    kv = {}
    for part in raw.split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            kv[k.strip().lower()] = v.strip()
    host = kv.get("host", "").lower()
    db = kv.get("database", "")
    if host not in ALLOWED_PG_HOSTS:
        raise SystemExit(f"BLOCKED (REL-F06): {var_name} host not in CI sandbox allowlist.")
    if not CI_DB_PATTERN.match(db) or "prod" in db.lower() or db in {"aiclassroom", "aiclassroom_phase6_test"}:
        raise SystemExit(f"BLOCKED (REL-F06): {var_name} database name '{db}' is not an approved isolated CI database.")

def check_pg_url(var_name: str) -> None:
    raw = os.environ.get(var_name, "").strip()
    if not raw:
        raise SystemExit(f"BLOCKED (REL-F06): Missing required {var_name}.")
    parsed = urlparse(raw)
    host = (parsed.hostname or "").lower()
    db = parsed.path.lstrip("/")
    if host not in ALLOWED_PG_HOSTS:
        raise SystemExit(f"BLOCKED (REL-F06): {var_name} host not in CI sandbox allowlist.")
    if not CI_DB_PATTERN.match(db) or "prod" in db.lower() or db in {"aiclassroom", "aiclassroom_phase6_test"}:
        raise SystemExit(f"BLOCKED (REL-F06): {var_name} database name '{db}' is not an approved isolated CI database.")

def check_stack_exchange_redis(var_name: str, min_db: int) -> None:
    raw = os.environ.get(var_name, "").strip()
    if not raw:
        raise SystemExit(f"BLOCKED (REL-F06): Missing required {var_name}.")
    parts = [p.strip() for p in raw.split(",") if p.strip()]
    host_port = parts[0]
    host = host_port.split(":", 1)[0].lower()
    if host not in ALLOWED_REDIS_HOSTS:
        raise SystemExit(f"BLOCKED (REL-F06): {var_name} host not in CI Redis allowlist.")
    db_num = None
    for opt in parts[1:]:
        if opt.lower().startswith("defaultdatabase="):
            db_num = int(opt.split("=", 1)[1])
    if db_num is None or db_num < min_db:
        raise SystemExit(f"BLOCKED (REL-F06): {var_name} must declare defaultDatabase>={min_db}.")

def check_redis_url(var_name: str) -> None:
    raw = os.environ.get(var_name, "").strip()
    if not raw:
        raise SystemExit(f"BLOCKED (REL-F06): Missing required {var_name}.")
    parsed = urlparse(raw)
    host = (parsed.hostname or "").lower()
    db_str = parsed.path.lstrip("/")
    if host not in ALLOWED_REDIS_HOSTS:
        raise SystemExit(f"BLOCKED (REL-F06): {var_name} host not in CI Redis allowlist.")
    if not db_str.isdigit():
        raise SystemExit(f"BLOCKED (REL-F06): {var_name} must specify an explicit Redis DB index path.")

check_npgsql("TEST_DB_CONNECTION")
check_npgsql("ConnectionStrings__DefaultConnection")
check_pg_url("DATABASE_URL")
check_stack_exchange_redis("TEST_REDIS_CONNECTION", min_db=6)
check_stack_exchange_redis("ConnectionStrings__Redis", min_db=0)
check_redis_url("REDIS_URL")
check_redis_url("CELERY_BROKER_URL")
check_redis_url("CELERY_RESULT_BACKEND")
print("CI sandbox target allowlist validation PASSED (connection strings redacted).")
PY
                '''
            }
        }

        stage('Backend Build & Test') {
            steps {
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    export MSBUILDDEBUGPATH="/tmp/msbuild-debug-${BUILD_NUMBER:-local}"
                    rm -rf "${MSBUILDDEBUGPATH}"
                    mkdir -p "${MSBUILDDEBUGPATH}"
                    cleanup_msbuild() {
                        local rc=$?
                        if [ "$rc" -ne 0 ] && compgen -G "${MSBUILDDEBUGPATH}/MSBuild_*.failure.txt" >/dev/null; then
                            echo "=== Redacted MSBuild failure diagnostics ===" >&2
                            for f in "${MSBUILDDEBUGPATH}"/MSBuild_*.failure.txt; do
                                echo "--- $(basename "$f") ---" >&2
                                grep -viE '(password|secret|token|signingkey|api_key|connectionstring)' "$f" \
                                    | sed -E 's/([Pp]assword|[Ss]ecret|[Tt]oken|[Kk]ey)=[^;," ]*/\1=REDACTED/g' \
                                    | head -n 40 >&2 || true
                            done
                        fi
                        dotnet build-server shutdown >/dev/null 2>&1 || true
                        rm -rf "${MSBUILDDEBUGPATH}"
                    }
                    trap cleanup_msbuild EXIT

                    dotnet build-server shutdown || true
                    dotnet restore src/api/AiClassroom.sln --disable-build-servers
                    dotnet build src/api/AiClassroom.sln -c Release --no-restore --disable-build-servers -m:1 -nr:false -p:UseSharedCompilation=false
                    dotnet test tests/Api.IntegrationTests/Api.IntegrationTests.csproj -c Release --no-build --disable-build-servers --verbosity minimal
                '''
            }
        }

        stage('AI Service Tests') {
            steps {
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    export ASPNETCORE_ENVIRONMENT=Production
                    export Auth__EnableDevAuth=false
                    export Auth__Jwt__SigningKey="ci_jwt_signing_key_at_least_32_characters_long"
                    export AiService__InternalToken="ci_internal_ai_token_value"
                    export Storage__Provider=Local
                    export AI_INTERNAL_API_KEY="ci_internal_ai_token_value"
                    export AI_ANON_SALT="ci_anon_salt_value"

                    dotnet restore src/api/Api.Host/Api.Host.csproj --disable-build-servers
                    dotnet build src/api/Api.Host/Api.Host.csproj -c Release --no-restore --disable-build-servers -m:1 -nr:false -p:UseSharedCompilation=false
                    dotnet run --project src/api/Api.Host/Api.Host.csproj -c Release --no-build --no-launch-profile -- --migrate-only

                    python3 -m venv .ci_ai_venv
                    # shellcheck disable=SC1091
                    . .ci_ai_venv/bin/activate
                    PIP_CACHE_DIR=/tmp/jenkins-cache/pip pip install -r src/ai-service/requirements.txt pytest

                    python3 - <<'PY'
import os
import redis
from sqlalchemy import create_engine, text

engine = create_engine(os.environ["DATABASE_URL"], pool_pre_ping=True)
with engine.connect() as conn:
    tables = {
        r[0]
        for r in conn.execute(
            text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")
        ).fetchall()
    }
required = {"users", "classes", "topics", "ai_analysis_jobs", "learning_paths", "student_topic_mastery"}
missing = sorted(required - tables)
assert not missing, f"Missing migrated tables: {missing}"
for env_key in ("REDIS_URL", "CELERY_BROKER_URL", "CELERY_RESULT_BACKEND"):
    assert redis.Redis.from_url(os.environ[env_key]).ping() is True
PY

                    pytest -c src/ai-service/pytest.ini src/ai-service/tests -m "unit" -v
                    export REQUIRE_POSTGRES_INTEGRATION=1
                    export REQUIRE_REDIS_INTEGRATION=1
                    pytest -c src/ai-service/pytest.ini src/ai-service/tests -m "(integration_pg or integration_redis) and not docker_e2e and not live" -v
                '''
            }
            post {
                always {
                    sh '''#!/usr/bin/env bash
                        set -euo pipefail
                        rm -rf .ci_ai_venv
                    '''
                }
            }
        }

        stage('Frontend Typecheck, Test & Build') {
            steps {
                dir('src/web') {
                    sh '''#!/usr/bin/env bash
                        set -euo pipefail
                        export npm_config_cache=/tmp/jenkins-cache/npm
                        npm ci --prefer-offline
                        npx tsc -b
                        npx vitest run --minWorkers=1 --maxWorkers=2
                        npm run build
                    '''
                }
            }
        }

        stage('Compose & Script Validation') {
            steps {
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    bash -n deploy/scripts/_common.sh
                    bash -n deploy/scripts/deploy_vps.sh
                    bash -n deploy/scripts/rollback_vps.sh
                    bash -n deploy/scripts/backup_postgres.sh
                    bash -n deploy/scripts/restore_postgres.sh
                    bash -n deploy/scripts/smoke_test.sh
                    bash -n deploy/scripts/monitor_vps.sh

                    DOCKER_REGISTRY_NAMESPACE="${DOCKER_REGISTRY_NAMESPACE}" \
                    IMAGE_TAG="${IMAGE_TAG}" \
                    POSTGRES_PASSWORD="ci_pg_placeholder_only" \
                    REDIS_PASSWORD="ci_redis_placeholder_only" \
                    JWT_SIGNING_KEY="ci_jwt_signing_key_at_least_32_characters_long" \
                    AI_INTERNAL_API_KEY="ci_internal_ai_placeholder_key" \
                    AI_ANON_SALT="ci_anon_salt_placeholder" \
                    STORAGE_PROVIDER="Local" \
                    docker compose -f "${COMPOSE_PROD}" config --quiet

                    DOCKER_REGISTRY_NAMESPACE="${DOCKER_REGISTRY_NAMESPACE}" \
                    IMAGE_TAG="${IMAGE_TAG}" \
                    POSTGRES_PASSWORD="ci_pg_placeholder_only" \
                    REDIS_PASSWORD="ci_redis_placeholder_only" \
                    JWT_SIGNING_KEY="ci_jwt_signing_key_at_least_32_characters_long" \
                    AI_INTERNAL_API_KEY="ci_internal_ai_placeholder_key" \
                    AI_ANON_SALT="ci_anon_salt_placeholder" \
                    STORAGE_PROVIDER="Local" \
                    docker compose -f "${COMPOSE_PROD}" -f "${COMPOSE_BUILD}" config --quiet
                '''
            }
        }

        stage('Build linux/amd64 Images') {
            when {
                expression { env.IS_MAIN_RELEASE == 'true' }
            }
            steps {
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    test -z "$(git status --porcelain)" || { echo "ERROR: Dirty working tree cannot be released." >&2; exit 1; }
                    current_head="$(git rev-parse HEAD)"
                    [ "$current_head" = "${FULL_GIT_COMMIT}" ] || { echo "ERROR: HEAD changed since checkout (${current_head} != ${FULL_GIT_COMMIT})." >&2; exit 1; }

                    export DOCKER_BUILDKIT=1
                    export COMPOSE_DOCKER_CLI_BUILD=1
                    export POSTGRES_PASSWORD="build_only_unused"
                    export REDIS_PASSWORD="build_only_unused"
                    export JWT_SIGNING_KEY="build_only_placeholder_secret_32_chars_min"
                    export AI_INTERNAL_API_KEY="build_only_internal_key"
                    export AI_ANON_SALT="build_only_anon_salt"
                    unset GOOGLE_CLIENT_SECRET || true
                    export GOOGLE_CLIENT_ID="${VITE_GOOGLE_CLIENT_ID:-${GOOGLE_CLIENT_ID:-}}"
                    if [[ "${GOOGLE_CLIENT_ID}" == GOCSPX-* ]]; then
                        echo "ERROR: GOOGLE_CLIENT_ID appears to contain a Google OAuth Client Secret (GOCSPX-*). Refusing to embed secrets into Frontend image." >&2
                        exit 1
                    fi
                    if [ -z "${GOOGLE_CLIENT_ID}" ]; then
                        if [ "${DEPLOY_MODE:-MANUAL_HANDOVER}" = "AUTO_SSH" ]; then
                            echo "ERROR: VITE_GOOGLE_CLIENT_ID / GOOGLE_CLIENT_ID must be set in Jenkins environment for AUTO_SSH production Frontend build so Google OAuth login is preserved." >&2
                            exit 1
                        fi
                        echo "WARNING: VITE_GOOGLE_CLIENT_ID / GOOGLE_CLIENT_ID is empty; Google OAuth button will be disabled in built web image." >&2
                    fi

                    docker compose -f "${COMPOSE_PROD}" -f "${COMPOSE_BUILD}" build --pull --no-cache api ai-service web

                    for repo in smartclasshub-api smartclasshub-ai smartclasshub-web; do
                        ref="${DOCKER_REGISTRY_NAMESPACE}/${repo}:${IMAGE_TAG}"
                        arch="$(docker inspect --format='{{.Os}}/{{.Architecture}}' "$ref")"
                        [ "$arch" = "linux/amd64" ] || { echo "ERROR: Image '${ref}' built for '${arch}', expected 'linux/amd64'." >&2; exit 1; }
                    done
                '''
            }
        }

        stage('Image Vulnerability Scan') {
            when {
                expression { env.IS_MAIN_RELEASE == 'true' }
            }
            steps {
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    if [ "${DEPLOY_MODE:-MANUAL_HANDOVER}" = "AUTO_SSH" ] && [ "${ALLOW_UNSCANNED_RELEASE:-false}" = "true" ]; then
                        echo "ERROR: Security scan bypass (ALLOW_UNSCANNED_RELEASE=true) is forbidden for AUTO_SSH." >&2
                        exit 1
                    fi
                    if command -v trivy >/dev/null 2>&1; then
                        for repo in smartclasshub-api smartclasshub-ai smartclasshub-web; do
                            trivy image --severity HIGH,CRITICAL --exit-code 1 "${DOCKER_REGISTRY_NAMESPACE}/${repo}:${IMAGE_TAG}"
                        done
                    elif [ "${ALLOW_UNSCANNED_RELEASE:-false}" = "true" ] && [ "${DEPLOY_MODE:-MANUAL_HANDOVER}" != "AUTO_SSH" ]; then
                        echo "WARNING: trivy unavailable; explicit ALLOW_UNSCANNED_RELEASE=true override used for MANUAL_HANDOVER only."
                    else
                        echo "ERROR: trivy is not installed on Jenkins agent or scan bypass is forbidden for AUTO_SSH. Release security scan cannot be skipped." >&2
                        exit 1
                    fi
                '''
            }
        }

        stage('Push Images & Verify Remote Registry Digests') {
            when {
                expression { env.IS_MAIN_RELEASE == 'true' }
            }
            steps {
                withCredentials([usernamePassword(credentialsId: 'ghcr-credentials', usernameVariable: 'REG_USER', passwordVariable: 'REG_PASS')]) {
                    sh '''#!/usr/bin/env bash
                        set -euo pipefail
                        DOCKER_CONFIG="$(mktemp -d)"
                        export DOCKER_CONFIG
                        trap 'docker logout ghcr.io >/dev/null 2>&1 || true; rm -rf "$DOCKER_CONFIG"' EXIT

                        printf '%s' "$REG_PASS" | docker login ghcr.io -u "$REG_USER" --password-stdin

                        push_and_verify_digest() {
                            local repo="$1"
                            local image_ref="${DOCKER_REGISTRY_NAMESPACE}/${repo}:${IMAGE_TAG}"
                            local arch local_id local_repo_digest imagetools_out
                            local remote_top_digest remote_media_type remote_amd64_digest verified_hash verified_ref

                            arch="$(docker inspect --format='{{.Os}}/{{.Architecture}}' "$image_ref")"
                            [ "$arch" = "linux/amd64" ] || { echo "ERROR: Pre-push arch check failed for '${image_ref}' (${arch})." >&2; exit 1; }
                            local_id="$(docker inspect --format='{{.Id}}' "$image_ref")"

                            docker push "$image_ref" >&2

                            local expected_prefix="${DOCKER_REGISTRY_NAMESPACE}/${repo}@sha256:"
                            local_repo_digest="$(docker inspect --format='{{range .RepoDigests}}{{println .}}{{end}}' "$image_ref" | grep -E "^${expected_prefix}[0-9a-f]{64}$" | head -n 1 || true)"

                            imagetools_out="$(docker buildx imagetools inspect "$image_ref")"
                            remote_top_digest="$(printf '%s\n' "$imagetools_out" | awk '/^Digest:[[:space:]]+sha256:/ {print $2; exit}')"
                            remote_media_type="$(printf '%s\n' "$imagetools_out" | awk '/^MediaType:[[:space:]]+/ {print $2; exit}')"
                            remote_amd64_digest="$(printf '%s\n' "$imagetools_out" | awk '
                                /Name:[[:space:]]+.*@sha256:[0-9a-f]{64}/ {
                                    if (match($0, /sha256:[0-9a-f]{64}/)) { last=substr($0, RSTART, RLENGTH) }
                                }
                                /^[[:space:]]+Digest:[[:space:]]+sha256:[0-9a-f]{64}/ { last=$2 }
                                /Platform:[[:space:]]+linux[/]amd64/ { if (last != "") { print last; exit } }
                            ')"

                            verified_hash="${remote_amd64_digest:-$remote_top_digest}"
                            if [[ ! "$verified_hash" =~ ^sha256:[0-9a-f]{64}$ ]]; then
                                echo "ERROR: Missing remote GHCR digest for '${image_ref}' (media_type=${remote_media_type:-unknown})." >&2
                                exit 1
                            fi

                            verified_ref="${DOCKER_REGISTRY_NAMESPACE}/${repo}@${verified_hash}"
                            if [ -n "$local_repo_digest" ] && [ "$local_repo_digest" != "${DOCKER_REGISTRY_NAMESPACE}/${repo}@${remote_top_digest}" ] && [ "$local_repo_digest" != "$verified_ref" ]; then
                                echo "ERROR: Remote GHCR digest ('${verified_ref}', index='${remote_top_digest}') mismatches local push RepoDigest ('${local_repo_digest}')." >&2
                                exit 1
                            fi

                            echo "Verified ${repo}: local_image_id=${local_id} media_type=${remote_media_type:-manifest} remote_top=${remote_top_digest} manifest_digest=${verified_ref}" >&2
                            printf '%s' "$verified_ref"
                        }

                        api_digest="$(push_and_verify_digest smartclasshub-api)"
                        ai_digest="$(push_and_verify_digest smartclasshub-ai)"
                        web_digest="$(push_and_verify_digest smartclasshub-web)"

                        {
                            echo "GIT_COMMIT=${FULL_GIT_COMMIT}"
                            echo "IMAGE_TAG=${IMAGE_TAG}"
                            echo "DOCKER_REGISTRY_NAMESPACE=${DOCKER_REGISTRY_NAMESPACE}"
                            echo "BUILT_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
                            echo "API_IMAGE_DIGEST=${api_digest}"
                            echo "AI_IMAGE_DIGEST=${ai_digest}"
                            echo "WEB_IMAGE_DIGEST=${web_digest}"
                        } > release-manifest.env.tmp
                        mv -f release-manifest.env.tmp release-manifest.env
                    '''
                }
                archiveArtifacts artifacts: 'release-manifest.env', fingerprint: true
            }
        }

        stage('Manual Release Handover') {
            when {
                expression { env.IS_MAIN_RELEASE == 'true' && params.DEPLOY_MODE == 'MANUAL_HANDOVER' }
            }
            steps {
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    echo "=== MANUAL_HANDOVER READY ==="
                    echo "Release manifest archived: release-manifest.env"
                    echo "Commit: ${FULL_GIT_COMMIT} | Tag: ${IMAGE_TAG} | Namespace: ${DOCKER_REGISTRY_NAMESPACE}"
                    echo "Next step (Admin on VPS after verifying staging manifest): sudo /bin/bash /opt/smartclasshub/deploy/scripts/deploy_vps.sh ${IMAGE_TAG} /opt/smartclasshub/releases/release-${IMAGE_TAG}.env"
                '''
            }
        }

        stage('Deploy Sequentially via SSH') {
            when {
                expression { env.IS_MAIN_RELEASE == 'true' && params.DEPLOY_MODE == 'AUTO_SSH' }
            }
            steps {
                sshagent(credentials: ['smartclasshub-vps-ssh']) {
                    withCredentials([file(credentialsId: 'smartclasshub-known-hosts', variable: 'KNOWN_HOSTS')]) {
                        sh '''#!/usr/bin/env bash
                            set -euo pipefail
                            if [ "${ALLOW_UNSCANNED_RELEASE:-false}" = "true" ]; then
                                echo "ERROR: ALLOW_UNSCANNED_RELEASE=true is forbidden for AUTO_SSH." >&2
                                exit 1
                            fi

                            expected_sha12="${FULL_GIT_COMMIT:0:12}"
                            if [[ ! "${IMAGE_TAG}" =~ ^[0-9a-f]{12}$ ]] || [ "${IMAGE_TAG}" != "${expected_sha12}" ]; then
                                echo "ERROR: IMAGE_TAG '${IMAGE_TAG}' does not match FULL_GIT_COMMIT SHA12 '${expected_sha12}'." >&2
                                exit 1
                            fi

                            test -f release-manifest.env || { echo "ERROR: release-manifest.env is missing." >&2; exit 1; }
                            grep -Fxq "GIT_COMMIT=${FULL_GIT_COMMIT}" release-manifest.env || { echo "ERROR: release-manifest.env GIT_COMMIT mismatch." >&2; exit 1; }
                            grep -Fxq "IMAGE_TAG=${IMAGE_TAG}" release-manifest.env || { echo "ERROR: release-manifest.env IMAGE_TAG mismatch." >&2; exit 1; }
                            grep -Fxq "DOCKER_REGISTRY_NAMESPACE=${DOCKER_REGISTRY_NAMESPACE}" release-manifest.env || { echo "ERROR: release-manifest.env namespace mismatch." >&2; exit 1; }
                            grep -Eq "^API_IMAGE_DIGEST=${DOCKER_REGISTRY_NAMESPACE}/smartclasshub-api@sha256:[0-9a-f]{64}$" release-manifest.env || { echo "ERROR: Missing valid API_IMAGE_DIGEST in release-manifest.env." >&2; exit 1; }
                            grep -Eq "^AI_IMAGE_DIGEST=${DOCKER_REGISTRY_NAMESPACE}/smartclasshub-ai@sha256:[0-9a-f]{64}$" release-manifest.env || { echo "ERROR: Missing valid AI_IMAGE_DIGEST in release-manifest.env." >&2; exit 1; }
                            grep -Eq "^WEB_IMAGE_DIGEST=${DOCKER_REGISTRY_NAMESPACE}/smartclasshub-web@sha256:[0-9a-f]{64}$" release-manifest.env || { echo "ERROR: Missing valid WEB_IMAGE_DIGEST in release-manifest.env." >&2; exit 1; }

                            test -s "${KNOWN_HOSTS}" || { echo "ERROR: smartclasshub-known-hosts file is missing or empty." >&2; exit 1; }

                            ssh_opts=(
                                -T
                                -o BatchMode=yes
                                -o StrictHostKeyChecking=yes
                                -o "UserKnownHostsFile=${KNOWN_HOSTS}"
                                -o ConnectTimeout=10
                                -o ServerAliveInterval=30
                                -o ServerAliveCountMax=3
                            )
                            target="${VPS_USER}@${VPS_HOST}"

                            echo "Probing VPS forced-command SSH gateway (${target})..."
                            ssh "${ssh_opts[@]}" "${target}" "probe"

                            echo "Deploying release ${IMAGE_TAG} to ${target} via stdin manifest..."
                            ssh "${ssh_opts[@]}" "${target}" "deploy ${IMAGE_TAG}" < release-manifest.env
                            echo "AUTO_SSH deployment succeeded for tag ${IMAGE_TAG}."
                        '''
                    }
                }
            }
        }
    }

    post {
        failure {
            echo "Pipeline failed or blocked for tag ${env.IMAGE_TAG ?: 'UNRESOLVED'}. Never auto-rollback DB; verify schema backward compatibility before running rollback_vps.sh."
        }
        cleanup {
            sh '''#!/usr/bin/env bash
                set -euo pipefail
                rm -f release-manifest.env release-manifest.env.tmp
            '''
        }
    }
}
