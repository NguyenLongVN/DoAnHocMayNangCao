pipeline {
    agent {
        label "${env.JENKINS_AGENT_LABEL ?: 'linux-docker'}"
    }

    parameters {
        booleanParam(
            name: 'ALLOW_UNSCANNED_RELEASE',
            defaultValue: false,
            description: 'Only set true for an explicit emergency bypass when Trivy is unavailable; default blocks unscanned releases.'
        )
    }

    options {
        disableConcurrentBuilds()
        timeout(time: 45, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '20'))
    }

    environment {
        DOCKER_REGISTRY_NAMESPACE = "${env.DOCKER_REGISTRY_NAMESPACE ?: ''}"
        IMAGE_TAG = "${env.GIT_COMMIT ? env.GIT_COMMIT.take(12) : 'manual'}"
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
                sh '''
                    set -euo pipefail
                    test -f docker-compose.production.yml
                    test -f docker-compose.production.build.yml
                    test -f deploy/scripts/deploy_vps.sh
                    git status -s
                '''
            }
        }

        stage('Secret Scan') {
            steps {
                sh '''
                    set -euo pipefail
                    # Fail if real API keys or OAuth client secrets are committed in tracked files
                    if git grep -nE 'AIza[0-9A-Za-z_-]{20,}|GOCSPX-[0-9A-Za-z_-]{15,}|AQ\\.Ab8RN[0-9A-Za-z._-]{15,}' -- ':!.env*' ':!*.example'; then
                        echo "ERROR: Potential hardcoded secret found in repository!" >&2
                        exit 1
                    fi
                '''
            }
        }

        stage('Backend Build & Test') {
            steps {
                sh '''
                    set -euo pipefail
                    dotnet restore src/api/Api.Host/Api.Host.csproj
                    dotnet build src/api/Api.Host/Api.Host.csproj -c Release --no-restore
                    if [ -n "${TEST_DB_CONNECTION:-}" ] && [ -n "${TEST_REDIS_CONNECTION:-}" ]; then
                        dotnet test tests/Api.IntegrationTests/Api.IntegrationTests.csproj -c Release --verbosity minimal
                    else
                        echo "NOT_RUN: TEST_DB_CONNECTION/TEST_REDIS_CONNECTION not set on Jenkins agent; compilation verified."
                    fi
                '''
            }
        }

        stage('AI Service Tests') {
            steps {
                sh '''
                    set -euo pipefail
                    python3 -m venv .ci_ai_venv
                    . .ci_ai_venv/bin/activate
                    pip install --no-cache-dir -r src/ai-service/requirements.txt pytest
                    pytest -c src/ai-service/pytest.ini src/ai-service/tests -m "unit" -v
                    if [ -n "${DATABASE_URL:-}" ] && [ -n "${REDIS_URL:-}" ]; then
                        export REQUIRE_POSTGRES_INTEGRATION=1
                        export REQUIRE_REDIS_INTEGRATION=1
                        pytest -c src/ai-service/pytest.ini src/ai-service/tests -m "(integration_pg or integration_redis) and not docker_e2e and not live" -v
                    elif [ -n "${DATABASE_URL:-}" ]; then
                        export REQUIRE_POSTGRES_INTEGRATION=1
                        pytest -c src/ai-service/pytest.ini src/ai-service/tests -m "integration_pg and not integration_redis and not docker_e2e and not live" -v
                        echo "NOT_RUN: REDIS_URL not set on Jenkins agent; skipping integration_redis suite."
                    else
                        echo "NOT_RUN: DATABASE_URL/REDIS_URL not set on Jenkins agent; skipping integration_pg and integration_redis suites."
                    fi
                '''
            }
            post {
                always {
                    sh 'rm -rf .ci_ai_venv'
                }
            }
        }

        stage('Frontend Typecheck, Test & Build') {
            steps {
                dir('src/web') {
                    sh '''
                        set -euo pipefail
                        npm ci
                        npx tsc -b
                        npx vitest run --run
                        npm run build
                    '''
                }
            }
        }

        stage('Compose & Script Validation') {
            steps {
                sh '''
                    set -euo pipefail
                    bash -n deploy/scripts/deploy_vps.sh
                    bash -n deploy/scripts/rollback_vps.sh
                    bash -n deploy/scripts/backup_postgres.sh
                    bash -n deploy/scripts/restore_postgres.sh
                    bash -n deploy/scripts/smoke_test.sh
                    bash -n deploy/scripts/monitor_vps.sh

                    DOCKER_REGISTRY_NAMESPACE="${DOCKER_REGISTRY_NAMESPACE:-placeholder}" \
                    IMAGE_TAG="${IMAGE_TAG}" \
                    POSTGRES_PASSWORD="ci_pg_placeholder_only" \
                    REDIS_PASSWORD="ci_redis_placeholder_only" \
                    JWT_SIGNING_KEY="ci_jwt_signing_key_at_least_32_characters_long" \
                    AI_INTERNAL_API_KEY="ci_internal_ai_placeholder_key" \
                    AI_ANON_SALT="ci_anon_salt_placeholder" \
                    docker compose -f "${COMPOSE_PROD}" config --quiet
                '''
            }
        }

        stage('Build linux/amd64 Images') {
            when {
                expression { env.BRANCH_NAME == 'main' || env.GIT_BRANCH == 'origin/main' }
            }
            steps {
                sh '''
                    set -euo pipefail
                    : "${DOCKER_REGISTRY_NAMESPACE:?Set DOCKER_REGISTRY_NAMESPACE in Jenkins config}"
                    export POSTGRES_PASSWORD="build_only_unused"
                    export REDIS_PASSWORD="build_only_unused"
                    export JWT_SIGNING_KEY="build_only_placeholder_secret_32_chars_min"
                    export AI_INTERNAL_API_KEY="build_only_internal_key"
                    export AI_ANON_SALT="build_only_anon_salt"
                    export GOOGLE_CLIENT_ID="${VITE_GOOGLE_CLIENT_ID:-}"

                    docker compose -f "${COMPOSE_PROD}" -f "${COMPOSE_BUILD}" build api ai-service web
                '''
            }
        }

        stage('Image Vulnerability Scan') {
            when {
                expression { env.BRANCH_NAME == 'main' || env.GIT_BRANCH == 'origin/main' }
            }
            steps {
                sh '''
                    set -euo pipefail
                    if command -v trivy >/dev/null 2>&1; then
                        for repo in smartclasshub-api smartclasshub-ai smartclasshub-web; do
                            trivy image --severity HIGH,CRITICAL --exit-code 1 "${DOCKER_REGISTRY_NAMESPACE}/${repo}:${IMAGE_TAG}"
                        done
                    elif [ "${ALLOW_UNSCANNED_RELEASE:-false}" = "true" ]; then
                        echo "WARNING: trivy unavailable; explicit ALLOW_UNSCANNED_RELEASE=true override used."
                    else
                        echo "ERROR: trivy is not installed on Jenkins agent. Release security scan cannot be silently skipped." >&2
                        exit 1
                    fi
                '''
            }
        }

        stage('Push Images & Generate Release Manifest') {
            when {
                expression { env.BRANCH_NAME == 'main' || env.GIT_BRANCH == 'origin/main' }
            }
            steps {
                withCredentials([usernamePassword(credentialsId: 'dockerhub-credentials', usernameVariable: 'REG_USER', passwordVariable: 'REG_PASS')]) {
                    sh '''
                        set -euo pipefail
                        echo "$REG_PASS" | docker login -u "$REG_USER" --password-stdin
                        trap 'docker logout || true' EXIT

                        docker push "${DOCKER_REGISTRY_NAMESPACE}/smartclasshub-api:${IMAGE_TAG}"
                        docker push "${DOCKER_REGISTRY_NAMESPACE}/smartclasshub-ai:${IMAGE_TAG}"
                        docker push "${DOCKER_REGISTRY_NAMESPACE}/smartclasshub-web:${IMAGE_TAG}"

                        {
                            echo "GIT_COMMIT=${GIT_COMMIT}"
                            echo "IMAGE_TAG=${IMAGE_TAG}"
                            echo "DOCKER_REGISTRY_NAMESPACE=${DOCKER_REGISTRY_NAMESPACE}"
                            echo "BUILT_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
                        } > release-manifest.env
                    '''
                }
                archiveArtifacts artifacts: 'release-manifest.env', fingerprint: true
            }
        }

        stage('Production Approval Gate') {
            when {
                expression { env.BRANCH_NAME == 'main' || env.GIT_BRANCH == 'origin/main' }
            }
            steps {
                timeout(time: 30, unit: 'MINUTES') {
                    input message: "Approve Production deploy of tag ${IMAGE_TAG} to ${VPS_HOST}?"
                }
            }
        }

        stage('Deploy Sequentially via SSH') {
            when {
                expression { env.BRANCH_NAME == 'main' || env.GIT_BRANCH == 'origin/main' }
            }
            steps {
                sshagent(credentials: ['smartclasshub-vps-ssh']) {
                    withCredentials([file(credentialsId: 'smartclasshub-known-hosts', variable: 'SSH_KNOWN_HOSTS')]) {
                        sh '''
                            set -euo pipefail
                            SSH_OPTS="-o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${SSH_KNOWN_HOSTS}"
                            scp ${SSH_OPTS} docker-compose.production.yml "${VPS_USER}@${VPS_HOST}:${VPS_DEPLOY_DIR}/docker-compose.production.yml"
                            scp ${SSH_OPTS} deploy/scripts/*.sh "${VPS_USER}@${VPS_HOST}:${VPS_DEPLOY_DIR}/deploy/scripts/"
                            # Expects root-owned sudoers wrapper /usr/local/sbin/smartclasshub-deploy (no NOPASSWD: ALL, no docker group for deploy)
                            ssh ${SSH_OPTS} "${VPS_USER}@${VPS_HOST}" "chmod 700 ${VPS_DEPLOY_DIR}/deploy/scripts/*.sh && sudo -n /usr/local/sbin/smartclasshub-deploy ${IMAGE_TAG}"
                        '''
                    }
                }
            }
        }
    }

    post {
        failure {
            echo "Pipeline failed for tag ${IMAGE_TAG}. If deployment reached VPS and failed health/smoke checks, execute rollback_vps.sh after verifying DB schema compatibility."
        }
        always {
            sh 'docker builder prune -f --filter "until=24h" >/dev/null 2>&1 || true'
        }
    }
}
