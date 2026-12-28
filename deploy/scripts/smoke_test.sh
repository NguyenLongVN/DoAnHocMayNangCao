#!/usr/bin/env bash
set -euo pipefail

# Post-deployment smoke checks against local production bind (127.0.0.1:8088).

PORT="${PUBLIC_HTTP_PORT:-8088}"
BASE="http://127.0.0.1:${PORT}"

echo "[smoke] Checking Web Nginx /nginx-health..."
curl -fsS "${BASE}/nginx-health" | grep -q "ok"

echo "[smoke] Checking SPA static index..."
curl -fsS "${BASE}/" | grep -qi "SmartClass"

echo "[smoke] Checking API dependency health via proxy (/health)..."
curl -fsS "${BASE}/health" | grep -q "Healthy"

echo "[smoke] Checking API auth guard (unauthenticated /users/me must be 401)..."
code="$(curl -s -o /dev/null -w '%{http_code}' "${BASE}/api/v1/users/me")"
if [ "$code" != "401" ]; then
  echo "[smoke] ERROR: Expected 401 on /api/v1/users/me, got $code" >&2
  exit 1
fi

echo "[smoke] Checking DevAuth is disabled in Production..."
dev_code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "${BASE}/api/v1/auth/dev-login" -H 'Content-Type: application/json' -d '{"email":"teacher@gmail.com"}')"
if [ "$dev_code" != "404" ] && [ "$dev_code" != "405" ]; then
  echo "[smoke] ERROR: SECURITY VIOLATION - /dev-login returned $dev_code in Production!" >&2
  exit 1
fi

echo "[smoke] ALL SMOKE CHECKS PASSED."
