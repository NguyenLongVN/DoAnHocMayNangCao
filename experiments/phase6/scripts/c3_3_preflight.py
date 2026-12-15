from __future__ import annotations

import json
from datetime import datetime, timezone

from c3_2_common import PHASE6_OUT_C3, REPO_ROOT, check_runtime_environment, psql_json, run_cmd


def main() -> None:
    PHASE6_OUT_C3.mkdir(parents=True, exist_ok=True)
    out_path = PHASE6_OUT_C3 / "c3_3_preflight.json"

    env = check_runtime_environment()
    git_info = {
        "branch": run_cmd(["git", "branch", "--show-current"], cwd=REPO_ROOT),
        "head_commit": run_cmd(["git", "log", "-1", "--oneline"], cwd=REPO_ROOT),
        "diff_stat": run_cmd(["git", "diff", "--stat"], cwd=REPO_ROOT),
    }

    test_db_counts = psql_json(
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

    checks_pass = (
        env["all_healthy"]
        and env["api_health"]["status_code"] == 200
        and env["ai_health"]["status_code"] == 200
        and env["celery_ping_ok"]
        and env["celery_has_analyze_task"]
        and env["ai_service_current_db"] == "aiclassroom_phase6_test"
        and env["ai_worker_current_db"] == "aiclassroom_phase6_test"
        and all(s["datname"] == "aiclassroom_phase6_test" for s in env["pg_stat_activity_summary"])
        and env["bkt_matches_baseline"]
        and env["old_db"]["phase6_leak_count"] == 0
        and env["old_db"]["learning_paths_count"] == 9
    )

    payload = {
        "checkpoint": "C3.3-preflight",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "git": git_info,
        "environment": env,
        "test_db_counts_before": test_db_counts,
        "preflight_pass": checks_pass,
    }
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"preflight_pass": checks_pass, "test_db_counts_before": test_db_counts}, indent=2))
    if not checks_pass:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
