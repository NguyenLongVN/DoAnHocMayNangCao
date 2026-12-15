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
    c32_integ = json.loads((PHASE6_OUT_C3 / "c3_2_integration_results.json").read_text(encoding="utf-8"))
    c32_dup = json.loads((PHASE6_OUT_C3 / "c3_2_duplicate_dispatch.json").read_text(encoding="utf-8"))
    bkt_ref = json.loads((PHASE6_OUT_C3 / "c3_3_bkt_reference_results.json").read_text(encoding="utf-8"))
    forget_ref = json.loads((PHASE6_OUT_C3 / "c3_3_forget_results.json").read_text(encoding="utf-8"))
    obs_data = json.loads((PHASE6_OUT_C3 / "c3_3_observation_results.json").read_text(encoding="utf-8"))
    out_path = PHASE6_OUT_C3 / "c3_3_integrity.json"

    env = check_runtime_environment()

    # 1. C3.3 DB isolation & multi-student integrity checks
    sa_id = obs_data["fixtures"]["student_a"]["id"]
    sb_id = obs_data["fixtures"]["student_b"]["id"]
    sc_id = obs_data["fixtures"]["student_c"]["id"]

    # Check no duplicate learning paths by job, no stuck RUNNING, no orphan jobs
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
    stuck_running = psql_json("aiclassroom_phase6_test", "SELECT count(*) AS cnt FROM ai_analysis_jobs WHERE status = 'RUNNING'")[0]["cnt"]
    dup_lps = psql_json(
        "aiclassroom_phase6_test",
        "SELECT generated_by_job_id, count(*) AS cnt FROM learning_paths GROUP BY generated_by_job_id HAVING count(*) > 1",
    )
    missing_mastery_fk = psql_json(
        "aiclassroom_phase6_test",
        """
        SELECT count(*) AS cnt
        FROM student_topic_mastery m
        LEFT JOIN users u ON u.id = m.student_id
        LEFT JOIN topics t ON t.id = m.topic_id
        WHERE u.id IS NULL OR t.id IS NULL
        """,
    )[0]["cnt"]

    # Inspect timestamp delta between latest submitted_at and DB last_assessed_at
    ts_deltas = [
        {
            "student_label": c["student_label"],
            "topic_id": c["topic_id"],
            "latest_submitted_at_utc": c["latest_submitted_at_utc"],
            "actual_db_last_assessed_at": c["actual_db_last_assessed_at"],
        }
        for c in bkt_ref["comparisons"]
    ]

    # 2. C2 & C3.2 preservation verification
    c2_jobs = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id, status, completed_at, retry_count FROM ai_analysis_jobs WHERE id IN ('{C2_JOB1_ID}', '{C2_JOB2_ID}') ORDER BY id",
    )
    c2_lps = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT id, status, row_version FROM learning_paths WHERE id IN ('{C2_LP1_ID}', '{C2_LP2_ID}') ORDER BY id",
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

    c32_sid = c32_integ["fixture"]["student_id"]
    c32_job_id = c32_integ["fixture"]["job_id"]
    c32_cancel_job_id = c32_dup["test_cases"]["TC-3.2-15"]["cancel_fixture"]["job_id"]
    c32_job = psql_json("aiclassroom_phase6_test", f"SELECT id, status, completed_at, retry_count FROM ai_analysis_jobs WHERE id = '{c32_job_id}'")[0]
    c32_cancel_job = psql_json("aiclassroom_phase6_test", f"SELECT id, status, completed_at FROM ai_analysis_jobs WHERE id = '{c32_cancel_job_id}'")[0]
    c32_mastery_cnt = psql_json("aiclassroom_phase6_test", f"SELECT count(*) AS cnt FROM student_topic_mastery WHERE student_id = '{c32_sid}'")[0]["cnt"]
    c32_lps_cnt = psql_json("aiclassroom_phase6_test", f"SELECT count(*) AS cnt FROM learning_paths WHERE generated_by_job_id = '{c32_job_id}'")[0]["cnt"]
    c32_preserved = (
        c32_job["status"] == "FALLBACK"
        and c32_job["retry_count"] == 0
        and c32_cancel_job["status"] == "CANCELLED"
        and c32_cancel_job["completed_at"] is None
        and c32_mastery_cnt == 3
        and c32_lps_cnt == 1
    )

    # 3. Old DB & Redis 0/1/2 unchanged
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
    db_isolation_ok = all(s["datname"] == "aiclassroom_phase6_test" for s in env["pg_stat_activity_summary"])

    # 4. Phase 5 regression & Git check
    pytest_out = subprocess.run(
        ["pytest", "experiments/phase5/tests/test_production_isolation.py", "-q"],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
    )
    git_diff_stat = run_cmd(["git", "diff", "--stat"], cwd=REPO_ROOT)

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

    overall_ok = (
        bkt_ref["all_pass"]
        and forget_ref["independent_reference_verification"]["all_pass"]
        and orphan_jobs == 0
        and stuck_running == 0
        and len(dup_lps) == 0
        and missing_mastery_fk == 0
        and c2_preserved
        and c32_preserved
        and old_db_ok
        and redis_012_ok
        and db_isolation_ok
        and env["bkt_matches_baseline"]
        and pytest_out.returncode == 0
    )

    payload: dict[str, Any] = {
        "checkpoint": "C3.3-final-integrity-audit",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "test_db_counts": test_db_counts,
        "c33_student_ids": {"student_a": sa_id, "student_b": sb_id, "student_c": sc_id},
        "job_and_mastery_consistency": {
            "orphan_jobs_count": orphan_jobs,
            "stuck_running_jobs_count": stuck_running,
            "duplicate_lps_by_job": dup_lps,
            "missing_mastery_fk_count": missing_mastery_fk,
            "last_assessed_vs_submitted_sample": ts_deltas[:3],
        },
        "c2_preserved": c2_preserved,
        "c32_preserved": c32_preserved,
        "old_db_verification": {"ok": old_db_ok, "details": env["old_db"]},
        "redis_db_keys": {"ok_012": redis_012_ok, "counts": env["redis_db_keys"]},
        "db_isolation_ok": db_isolation_ok,
        "bkt_baseline": {"matches": env["bkt_matches_baseline"], "runtime": env["bkt_runtime"]},
        "gemini": env["gemini"],
        "phase5_isolation_test": {"returncode": pytest_out.returncode, "output": pytest_out.stdout.strip()},
        "git_diff_stat": git_diff_stat,
        "overall_integrity_pass": overall_ok,
    }
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"out_path": str(out_path), "overall_integrity_pass": overall_ok, "test_db_counts": test_db_counts}, indent=2))
    if not overall_ok:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
