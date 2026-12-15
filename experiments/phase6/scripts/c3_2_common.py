from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import httpx

REPO_ROOT = Path(__file__).resolve().parents[3]
PHASE6_OUT_C3 = REPO_ROOT / "experiments" / "phase6" / "outputs" / "c3"

API_BASE = "http://localhost:5000"
AI_BASE = "http://localhost:8000"
MATH_SUBJECT_ID = "11111111-1111-1111-1111-111111111101"

EXPECTED_BASELINE = {
    "p_l0": 0.25,
    "p_t": 0.15,
    "p_g": 0.25,
    "p_s": 0.10,
    "p_f": 0.03,
    "correct_threshold": 0.70,
}

# Fixed C2 seed identifiers (read-only reference for preservation verification)
C2_QUIZ_ID = "64a0325a-e98d-41e9-a795-9463cfdce711"
C2_STUDENT1_ID = "9ef8988c-9956-4dfb-9444-a3d3387f46b5"
C2_STUDENT2_ID = "bb5375c4-68bc-4e16-85a2-0740332775b1"
C2_JOB1_ID = "3979727b-9ff4-4ed5-8070-21e1b769ac34"
C2_JOB2_ID = "20c14636-55d5-4951-906b-2b91285dde6b"
C2_LP1_ID = "c9c00e72-21e8-4cd9-b5c0-a7c3f76dd23a"
C2_LP2_ID = "8f203873-906a-425f-b98e-d89bfff72591"


def run_cmd(cmd: list[str], cwd: Path | None = None) -> str:
    return subprocess.check_output(cmd, cwd=cwd, text=True).strip()


def psql_json(db_name: str, sql: str) -> Any:
    wrapped = f"SELECT COALESCE(json_agg(t), '[]'::json) FROM ({sql.strip().rstrip(';')}) t;"
    out = run_cmd(
        [
            "docker",
            "exec",
            "aiclassroom-postgres",
            "psql",
            "-U",
            "aiclassroom",
            "-d",
            db_name,
            "-t",
            "-A",
            "-c",
            wrapped,
        ]
    )
    return json.loads(out or "[]")


def get_internal_token_in_memory() -> str:
    """Read AI service internal key strictly in memory without persisting or printing it."""
    return run_cmd(
        [
            "docker",
            "exec",
            "aiclassroom-ai-service",
            "python",
            "-c",
            "from app.config import settings; print(settings.ai_internal_api_key)",
        ]
    )


def get_redis_db_key_counts() -> dict[str, int]:
    py_script = (
        "import json, redis; "
        "out = {}; "
        "[out.__setitem__(f'db_{i}', redis.Redis(host='redis', port=6379, db=i, password='redis_dev_pwd').dbsize()) for i in range(6)]; "
        "print(json.dumps(out))"
    )
    # Use configured REDIS_URL host/password without hardcoding beyond what is in container env
    py_env_script = (
        "import json, os, urllib.parse, redis; "
        "u = urllib.parse.urlparse(os.environ['REDIS_URL']); "
        "out = {f'db_{i}': redis.Redis(host=u.hostname, port=u.port or 6379, db=i, password=u.password).dbsize() for i in range(6)}; "
        "print(json.dumps(out))"
    )
    raw = run_cmd(["docker", "exec", "aiclassroom-ai-service", "python", "-c", py_env_script])
    return json.loads(raw)


def check_runtime_environment() -> dict[str, Any]:
    ps_raw = run_cmd(
        [
            "docker",
            "compose",
            "-f",
            "docker-compose.yml",
            "-f",
            "experiments/phase6/docker-compose.phase6.override.yml",
            "ps",
            "--format",
            "json",
        ],
        cwd=REPO_ROOT,
    )
    containers = [
        {"name": c.get("Name"), "service": c.get("Service"), "state": c.get("State"), "health": c.get("Health")}
        for c in (json.loads(line) for line in ps_raw.splitlines() if line.strip())
    ]

    with httpx.Client() as client:
        api_h = client.get(f"{API_BASE}/health", timeout=10.0)
        ai_h = client.get(f"{AI_BASE}/health", timeout=10.0)

    ping_out = run_cmd(["docker", "exec", "aiclassroom-ai-worker", "celery", "-A", "app.worker.celery_app", "inspect", "ping", "--timeout", "5"])
    reg_out = run_cmd(["docker", "exec", "aiclassroom-ai-worker", "celery", "-A", "app.worker.celery_app", "inspect", "registered", "--timeout", "5"])

    ai_svc_db = run_cmd(
        [
            "docker",
            "exec",
            "aiclassroom-ai-service",
            "python",
            "-c",
            "from sqlalchemy import create_engine, text; from app.config import settings; print(create_engine(settings.database_url).connect().execute(text('SELECT current_database()')).scalar())",
        ]
    )
    ai_worker_db = run_cmd(
        [
            "docker",
            "exec",
            "aiclassroom-ai-worker",
            "python",
            "-c",
            "from sqlalchemy import text; from app.worker import _engine; print(_engine.connect().execute(text('SELECT current_database()')).scalar())",
        ]
    )

    pg_sessions = psql_json(
        "postgres",
        "SELECT datname, state, count(*) AS cnt FROM pg_stat_activity WHERE datname IN ('aiclassroom', 'aiclassroom_phase6_test') GROUP BY datname, state ORDER BY datname, state",
    )
    old_jobs = psql_json(
        "aiclassroom",
        "SELECT status, count(*) AS cnt FROM ai_analysis_jobs GROUP BY status ORDER BY status",
    )
    old_lp = psql_json("aiclassroom", "SELECT count(*) AS cnt FROM learning_paths")[0]["cnt"]
    old_leak = psql_json("aiclassroom", "SELECT count(*) AS cnt FROM users WHERE email LIKE 'phase6_%'")[0]["cnt"]

    bkt_runtime = json.loads(
        run_cmd(
            [
                "docker",
                "exec",
                "aiclassroom-ai-service",
                "python",
                "-c",
                (
                    "import json; from app.config import settings; "
                    "print(json.dumps({"
                    "'p_l0': settings.bkt_p_l0, 'p_t': settings.bkt_p_t, 'p_g': settings.bkt_p_g, "
                    "'p_s': settings.bkt_p_s, 'p_f': settings.bkt_p_f, 'correct_threshold': settings.bkt_correct_threshold, "
                    "'gemini_key_set': bool(settings.gemini_api_key.strip()), 'gemini_model': settings.gemini_model"
                    "}))"
                ),
            ]
        )
    )

    return {
        "containers": containers,
        "all_healthy": len(containers) == 5 and all(c["state"] == "running" and c["health"] == "healthy" for c in containers),
        "api_health": {"status_code": api_h.status_code, "body": api_h.json()},
        "ai_health": {"status_code": ai_h.status_code, "body": ai_h.json()},
        "celery_ping_ok": "pong" in ping_out,
        "celery_has_analyze_task": "ai.analyze_attempt" in reg_out,
        "ai_service_current_db": ai_svc_db,
        "ai_worker_current_db": ai_worker_db,
        "pg_stat_activity_summary": pg_sessions,
        "redis_db_keys": get_redis_db_key_counts(),
        "old_db": {
            "ai_jobs_by_status": old_jobs,
            "learning_paths_count": old_lp,
            "phase6_leak_count": old_leak,
        },
        "bkt_runtime": {
            k: bkt_runtime[k] for k in ("p_l0", "p_t", "p_g", "p_s", "p_f", "correct_threshold")
        },
        "bkt_matches_baseline": all(bkt_runtime[k] == v for k, v in EXPECTED_BASELINE.items()),
        "gemini": {
            "live_status": "BLOCKED / NOT RUN",
            "key_set": bkt_runtime["gemini_key_set"],
            "model": bkt_runtime["gemini_model"],
        },
    }


def dev_login(client: httpx.Client, email: str, full_name: str, sys_role: str = "USER") -> tuple[str, str]:
    r = client.post(
        f"{API_BASE}/api/v1/auth/dev-login",
        json={"email": email, "fullName": full_name, "sysRole": sys_role},
        timeout=15.0,
    )
    r.raise_for_status()
    data = r.json()
    return str(data["user"]["id"]), str(data["accessToken"])


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def get_container_logs_since(container_name: str, since_iso: str, tail: int = 200) -> list[str]:
    out = subprocess.check_output(
        ["docker", "logs", "--since", since_iso, "--tail", str(tail), container_name],
        stderr=subprocess.STDOUT,
        text=True,
    )
    return [line for line in out.splitlines() if line.strip()]
