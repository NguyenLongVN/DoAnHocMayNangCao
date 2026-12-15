from __future__ import annotations

import json
import subprocess
from datetime import datetime, timezone
from typing import Any

from c3_2_common import (
    C2_JOB1_ID,
    C2_JOB2_ID,
    C2_LP1_ID,
    C2_LP2_ID,
    C2_QUIZ_ID,
    C2_STUDENT1_ID,
    C2_STUDENT2_ID,
    PHASE6_OUT_C3,
    REPO_ROOT,
    check_runtime_environment,
    psql_json,
    run_cmd,
)


def main() -> None:
    PHASE6_OUT_C3.mkdir(parents=True, exist_ok=True)
    integ_data = json.loads((PHASE6_OUT_C3 / "c3_2_integration_results.json").read_text(encoding="utf-8"))
    dup_data = json.loads((PHASE6_OUT_C3 / "c3_2_duplicate_dispatch.json").read_text(encoding="utf-8"))
    out_path = PHASE6_OUT_C3 / "c3_2_integrity.json"

    env = check_runtime_environment()

    # 1. Network connectivity checks inside Docker network (API -> AI Service /health, AI -> Redis, Worker -> Postgres)
    api_to_ai = run_cmd(
        ["docker", "exec", "aiclassroom-api", "curl", "-fsS", "http://ai-service:8000/health"]
    )
    ai_redis_ping = run_cmd(
        [
            "docker",
            "exec",
            "aiclassroom-ai-service",
            "python",
            "-c",
            (
                "import json, os, redis; "
                "print(json.dumps({"
                "'cache_db3': redis.Redis.from_url(os.environ['REDIS_URL']).ping(), "
                "'broker_db4': redis.Redis.from_url(os.environ['CELERY_BROKER_URL']).ping(), "
                "'result_db5': redis.Redis.from_url(os.environ['CELERY_RESULT_BACKEND']).ping()"
                "}))"
            ),
        ]
    )

    tc_17 = {
        "description": "Docker network connectivity (API -> AI Service, AI/Worker -> Redis DB 3/4/5, Worker -> Postgres)",
        "api_to_ai_health": json.loads(api_to_ai),
        "ai_redis_pings": json.loads(ai_redis_ping),
        "ai_service_db": env["ai_service_current_db"],
        "ai_worker_db": env["ai_worker_current_db"],
        "verdict": "PASS" if (env["ai_service_current_db"] == "aiclassroom_phase6_test" and env["ai_worker_current_db"] == "aiclassroom_phase6_test") else "FAIL",
    }

    tc_18 = {
        "description": "Database isolation via pg_stat_activity (0 sessions on old aiclassroom DB)",
        "pg_stat_activity_summary": env["pg_stat_activity_summary"],
        "old_db_sessions_count": sum(s["cnt"] for s in env["pg_stat_activity_summary"] if s["datname"] == "aiclassroom"),
        "verdict": "PASS" if all(s["datname"] == "aiclassroom_phase6_test" for s in env["pg_stat_activity_summary"]) else "FAIL",
    }

    # 2. Test DB full audit
    c32_student_id = integ_data["fixture"]["student_id"]
    c32_job_id = integ_data["fixture"]["job_id"]
    c32_cancel_job_id = dup_data["test_cases"]["TC-3.2-15"]["cancel_fixture"]["job_id"]

    test_counts = psql_json(
        "aiclassroom_phase6_test",
        """
        SELECT
          (SELECT count(*) FROM users) AS users,
          (SELECT count(*) FROM classes) AS classes,
          (SELECT count(*) FROM quizzes) AS quizzes,
          (SELECT count(*) FROM quiz_attempts) AS quiz_attempts,
          (SELECT count(*) FROM ai_analysis_jobs) AS ai_analysis_jobs,
          (SELECT count(*) FROM student_topic_mastery) AS student_topic_mastery,
          (SELECT count(*) FROM learning_paths) AS learning_paths,
          (SELECT count(*) FROM learning_path_items) AS learning_path_items
        """,
    )[0]

    orphan_jobs = psql_json(
        "aiclassroom_phase6_test",
        """
        SELECT count(*) AS cnt
        FROM ai_analysis_jobs j
        LEFT JOIN users u ON u.id = j.student_id
        LEFT JOIN classes c ON c.id = j.class_id
        WHERE u.id IS NULL OR c.id IS NULL
           OR (j.attempt_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM quiz_attempts qa WHERE qa.id = j.attempt_id))
           OR (j.submission_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.id = j.submission_id))
        """,
    )[0]["cnt"]

    stuck_running_jobs = psql_json(
        "aiclassroom_phase6_test",
        "SELECT count(*) AS cnt FROM ai_analysis_jobs WHERE status = 'RUNNING'",
    )[0]["cnt"]

    dup_lps_by_job = psql_json(
        "aiclassroom_phase6_test",
        "SELECT generated_by_job_id, count(*) AS cnt FROM learning_paths GROUP BY generated_by_job_id HAVING count(*) > 1",
    )

    # 3. C2 seed data unchanged check
    c2_jobs = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id, status, completed_at, retry_count FROM ai_analysis_jobs WHERE id IN ('{C2_JOB1_ID}', '{C2_JOB2_ID}') ORDER BY id",
    )
    c2_lps = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id, status, source, row_version FROM learning_paths WHERE id IN ('{C2_LP1_ID}', '{C2_LP2_ID}') ORDER BY id",
    )
    c2_mastery_cnt = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT count(*) AS cnt FROM student_topic_mastery WHERE student_id IN ('{C2_STUDENT1_ID}', '{C2_STUDENT2_ID}')",
    )[0]["cnt"]
    c2_attempts_cnt = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT count(*) AS cnt FROM quiz_attempts WHERE quiz_id = '{C2_QUIZ_ID}'",
    )[0]["cnt"]

    c2_preserved = (
        len(c2_jobs) == 2
        and all(j["status"] == "FALLBACK" and j["retry_count"] == 0 for j in c2_jobs)
        and len(c2_lps) == 2
        and all(lp["status"] == "DRAFT" and lp["row_version"] == 1 for lp in c2_lps)
        and c2_mastery_cnt == 6
        and c2_attempts_cnt == 2
    )

    # 4. Old DB & Redis DB 0/1/2 unchanged check
    old_db_ok = (
        env["old_db"]["ai_jobs_by_status"] == [{"status": "CANCELLED", "cnt": 6}, {"status": "PENDING", "cnt": 22}]
        and env["old_db"]["learning_paths_count"] == 9
        and env["old_db"]["phase6_leak_count"] == 0
    )
    redis_012_ok = (
        env["redis_db_keys"]["db_0"] == 90
        and env["redis_db_keys"]["db_1"] == 3
        and env["redis_db_keys"]["db_2"] == 28
    )

    # 5. Phase 5 isolation pytest + Git check
    pytest_out = subprocess.run(
        ["pytest", "experiments/phase5/tests/test_production_isolation.py", "-q"],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
    )
    git_diff_stat = run_cmd(["git", "diff", "--stat"], cwd=REPO_ROOT)

    integrity_ok = (
        tc_17["verdict"] == "PASS"
        and tc_18["verdict"] == "PASS"
        and orphan_jobs == 0
        and stuck_running_jobs == 0
        and len(dup_lps_by_job) == 0
        and c2_preserved
        and old_db_ok
        and redis_012_ok
        and env["bkt_matches_baseline"]
        and pytest_out.returncode == 0
    )

    payload = {
        "checkpoint": "C3.2-final-integrity-audit",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "test_cases": {
            "TC-3.2-17": tc_17,
            "TC-3.2-18": tc_18,
        },
        "test_db_counts": test_counts,
        "tracked_c32_ids": {
            "c32_student_id": c32_student_id,
            "c32_job_id": c32_job_id,
            "c32_cancel_job_id": c32_cancel_job_id,
        },
        "job_consistency": {
            "orphan_jobs_count": orphan_jobs,
            "stuck_running_jobs_count": stuck_running_jobs,
            "duplicate_lps_by_job": dup_lps_by_job,
        },
        "c2_seed_preservation": {
            "preserved": c2_preserved,
            "c2_jobs": c2_jobs,
            "c2_lps": c2_lps,
            "c2_mastery_count": c2_mastery_cnt,
            "c2_attempts_count": c2_attempts_cnt,
        },
        "old_db_verification": {
            "ok": old_db_ok,
            "details": env["old_db"],
        },
        "redis_db_keys": {
            "ok_012": redis_012_ok,
            "counts": env["redis_db_keys"],
        },
        "bkt_baseline": {
            "matches": env["bkt_matches_baseline"],
            "runtime": env["bkt_runtime"],
        },
        "gemini": env["gemini"],
        "phase5_isolation_test": {
            "returncode": pytest_out.returncode,
            "output": pytest_out.stdout.strip(),
        },
        "git_diff_stat": git_diff_stat,
        "overall_integrity_pass": integrity_ok,
    }
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"out_path": str(out_path), "overall_integrity_pass": integrity_ok, "TC-3.2-17": tc_17["verdict"], "TC-3.2-18": tc_18["verdict"]}, indent=2))
    if not integrity_ok:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
