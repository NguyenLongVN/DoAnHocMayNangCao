from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "experiments" / "phase6" / "scripts"))
sys.path.insert(0, str(REPO_ROOT / "src" / "ai-service"))

from c3_2_common import psql_json  # noqa: E402
from app.scoring.score_converter import compute_raw_score, score_to_correct  # noqa: E402
from app.scoring.topic_resolver import resolve_primary_topic  # noqa: E402
from app.scoring.validators import is_eligible_backend_record, parse_utc_timestamp  # noqa: E402
from app.scoring.schemas import RawAnswerRecord  # noqa: E402

OUT_DIR = REPO_ROOT / "experiments" / "phase7" / "reports" / "phase7_1_data_audit"


def _audit_database(db_name: str) -> dict[str, Any]:
    counts = psql_json(
        db_name,
        """
        SELECT
            (SELECT COUNT(*)::int FROM users) AS total_users,
            (SELECT COUNT(DISTINCT student_id)::int FROM quiz_attempts) AS students_with_attempts,
            (SELECT COUNT(*)::int FROM classes) AS total_classes,
            (SELECT COUNT(*)::int FROM subjects) AS total_subjects,
            (SELECT COUNT(*)::int FROM topics) AS total_topics,
            (SELECT COUNT(*)::int FROM topics WHERE is_active = true) AS active_topics,
            (SELECT COUNT(*)::int FROM questions) AS total_questions,
            (SELECT COUNT(*)::int FROM quizzes) AS total_quizzes,
            (SELECT COUNT(*)::int FROM quiz_attempts) AS total_quiz_attempts,
            (SELECT COUNT(*)::int FROM attempt_answers) AS total_attempt_answers,
            (SELECT COUNT(*)::int FROM submissions) AS total_submissions,
            (SELECT COUNT(*)::int FROM student_topic_mastery) AS total_mastery_rows
        """,
    )[0]

    attempt_status_breakdown = psql_json(
        db_name,
        """
        SELECT status, decision, COUNT(*)::int AS cnt,
               COUNT(*) FILTER (WHERE submitted_at IS NULL)::int AS missing_submitted_at
        FROM quiz_attempts
        GROUP BY status, decision
        ORDER BY cnt DESC
        """,
    )

    answer_rows = psql_json(
        db_name,
        """
        SELECT
            aa.id AS answer_id,
            qa.id AS attempt_id,
            qa.student_id,
            q.class_id,
            aqs.source_question_id AS question_id,
            qa.status AS attempt_status,
            qa.decision AS attempt_decision,
            aa.status AS answer_status,
            aqs.type AS question_type,
            aa.awarded_points,
            aqs.max_points,
            aqs.topic_weights_snapshot,
            aqs.options_snapshot,
            qa.started_at,
            qa.submitted_at,
            qa.attempt_number
        FROM attempt_answers aa
        JOIN attempt_question_snapshots aqs ON aqs.id = aa.snapshot_id
        JOIN quiz_attempts qa ON qa.id = aa.attempt_id
        JOIN quizzes q ON q.id = qa.quiz_id
        ORDER BY qa.student_id, qa.submitted_at NULLS LAST, qa.attempt_number, aa.id
        """,
    )

    topic_rows = psql_json(
        db_name,
        "SELECT id, subject_id, is_active FROM topics ORDER BY id",
    )
    active_topic_ids = {str(t["id"]) for t in topic_rows if t["is_active"]}
    all_topic_ids = {str(t["id"]) for t in topic_rows}

    issue_counts: Counter[str] = Counter()
    skip_reasons: Counter[str] = Counter()
    valid_obs: list[dict[str, Any]] = []
    fractional_scores = 0
    correct_1 = 0
    correct_0 = 0
    ts_before_start = 0
    ts_future = 0
    now_utc = datetime.now(timezone.utc)

    for r in answer_rows:
        rec = RawAnswerRecord(
            source_id=str(r["answer_id"]),
            student_id=str(r["student_id"]),
            question_id=str(r["question_id"]),
            attempt_status=str(r["attempt_status"]),
            attempt_decision=str(r["attempt_decision"]),
            answer_status=str(r["answer_status"]),
            question_type=str(r["question_type"]),
            awarded_points=float(r["awarded_points"]) if r["awarded_points"] is not None else None,
            max_points=float(r["max_points"]) if r["max_points"] is not None else None,
            topic_weights_snapshot=r["topic_weights_snapshot"],
            options_snapshot=r["options_snapshot"],
            submitted_at=r["submitted_at"],
            attempt_number=int(r["attempt_number"]),
        )
        eligible, skip_reason = is_eligible_backend_record(rec)
        if not eligible:
            skip_reasons[skip_reason or "INELIGIBLE"] += 1
            continue

        try:
            sub_utc = parse_utc_timestamp(r["submitted_at"])
        except Exception:
            issue_counts["INVALID_OR_MISSING_SUBMITTED_AT"] += 1
            continue

        if r["started_at"] is not None:
            try:
                start_utc = parse_utc_timestamp(r["started_at"])
                if sub_utc < start_utc:
                    ts_before_start += 1
            except Exception:
                pass
        if sub_utc > now_utc:
            ts_future += 1

        try:
            raw_score = compute_raw_score(
                awarded_points=rec.awarded_points,
                max_points=rec.max_points,
                raw_score=rec.raw_score,
            )
            if raw_score < 0.0 or raw_score > 1.0:
                raise ValueError("out of range")
            correct = score_to_correct(raw_score, threshold=0.70)
        except Exception:
            issue_counts["INVALID_SCORE"] += 1
            continue

        try:
            primary_topic_id = resolve_primary_topic(
                rec.topic_weights_snapshot,
                valid_topic_ids=active_topic_ids if active_topic_ids else all_topic_ids,
            )
        except Exception:
            issue_counts["MISSING_OR_INVALID_TOPIC"] += 1
            continue

        if 0.0 < raw_score < 1.0:
            fractional_scores += 1
        if correct == 1:
            correct_1 += 1
        else:
            correct_0 += 1

        valid_obs.append(
            {
                "answer_id": str(r["answer_id"]),
                "attempt_id": str(r["attempt_id"]),
                "student_id": str(r["student_id"]),
                "topic_id": primary_topic_id,
                "question_id": str(r["question_id"]),
                "raw_score": round(raw_score, 6),
                "correct": correct,
                "submitted_at": sub_utc,
                "attempt_number": int(r["attempt_number"]),
            }
        )

    # Duplicates check
    dup_answer_ids = len(answer_rows) - len({str(r["answer_id"]) for r in answer_rows})
    logical_keys = [(o["student_id"], o["topic_id"], o["question_id"], o["submitted_at"].isoformat()) for o in valid_obs]
    dup_logical_obs = len(logical_keys) - len(set(logical_keys))

    # Per-topic coverage
    obs_by_topic: dict[str, list[dict[str, Any]]] = defaultdict(list)
    obs_by_student: dict[str, list[dict[str, Any]]] = defaultdict(list)
    obs_by_st_topic: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)

    for o in valid_obs:
        obs_by_topic[o["topic_id"]].append(o)
        obs_by_student[o["student_id"]].append(o)
        obs_by_st_topic[(o["student_id"], o["topic_id"])].append(o)

    topic_obs_counts = {tid: len(obs_by_topic.get(tid, [])) for tid in sorted(all_topic_ids)}
    topic_students_counts = {
        tid: len({o["student_id"] for o in obs_by_topic.get(tid, [])})
        for tid in sorted(all_topic_ids)
    }

    topic_buckets = {
        "zero_obs": sum(1 for c in topic_obs_counts.values() if c == 0),
        "lt_5_obs": sum(1 for c in topic_obs_counts.values() if 1 <= c < 5),
        "5_to_19_obs": sum(1 for c in topic_obs_counts.values() if 5 <= c < 20),
        "20_to_49_obs": sum(1 for c in topic_obs_counts.values() if 20 <= c < 50),
        "ge_50_obs": sum(1 for c in topic_obs_counts.values() if c >= 50),
    }

    # Sequence lengths per (student, topic)
    seq_lens = [len(v) for v in obs_by_st_topic.values()]
    seq_len_buckets = {
        "len_1": sum(1 for l in seq_lens if l == 1),
        "len_2": sum(1 for l in seq_lens if l == 2),
        "len_3_4": sum(1 for l in seq_lens if 3 <= l <= 4),
        "len_5_9": sum(1 for l in seq_lens if 5 <= l <= 9),
        "len_ge_10": sum(1 for l in seq_lens if l >= 10),
    }

    # Temporal / Forget analysis across distinct timestamps per (student, topic)
    positive_deltas_days: list[float] = []
    sequences_with_distinct_ts_ge_2 = 0
    sequences_with_gap_ge_1d = 0
    sequences_with_gap_ge_7d = 0
    same_ts_transitions = 0
    attempt_order_inversions = 0

    for (sid, tid), seq in obs_by_st_topic.items():
        seq_sorted = sorted(seq, key=lambda x: (x["submitted_at"], x["attempt_number"], x["answer_id"]))
        distinct_ts = sorted({o["submitted_at"] for o in seq_sorted})
        if len(distinct_ts) >= 2:
            sequences_with_distinct_ts_ge_2 += 1
        max_gap = 0.0
        for i in range(1, len(seq_sorted)):
            dt = (seq_sorted[i]["submitted_at"] - seq_sorted[i - 1]["submitted_at"]).total_seconds() / 86400.0
            if dt == 0.0:
                same_ts_transitions += 1
            else:
                positive_deltas_days.append(round(dt, 6))
                if dt > max_gap:
                    max_gap = dt
            if seq_sorted[i]["attempt_number"] < seq_sorted[i - 1]["attempt_number"]:
                attempt_order_inversions += 1
        if max_gap >= 1.0:
            sequences_with_gap_ge_1d += 1
        if max_gap >= 7.0:
            sequences_with_gap_ge_7d += 1

    # Student-level distinct timestamps (across all topics)
    stu_distinct_ts_ge_2 = sum(
        1 for seq in obs_by_student.values() if len({o["submitted_at"] for o in seq}) >= 2
    )

    gap_buckets = {
        "gt_0_lt_1h": sum(1 for d in positive_deltas_days if 0 < d < (1.0 / 24.0)),
        "1h_to_1d": sum(1 for d in positive_deltas_days if (1.0 / 24.0) <= d < 1.0),
        "1d_to_3d": sum(1 for d in positive_deltas_days if 1.0 <= d < 3.0),
        "3d_to_7d": sum(1 for d in positive_deltas_days if 3.0 <= d < 7.0),
        "ge_7d": sum(1 for d in positive_deltas_days if d >= 7.0),
    }

    min_ts = min((o["submitted_at"] for o in valid_obs), default=None)
    max_ts = max((o["submitted_at"] for o in valid_obs), default=None)

    return {
        "database": db_name,
        "inventory": counts,
        "attempt_status_breakdown": attempt_status_breakdown,
        "eligibility": {
            "total_attempt_answers": len(answer_rows),
            "eligible_valid_observations": len(valid_obs),
            "skipped_by_status": dict(skip_reasons),
            "data_quality_issues": dict(issue_counts),
        },
        "label_distribution": {
            "correct_1": correct_1,
            "correct_0": correct_0,
            "correct_rate": round(correct_1 / len(valid_obs), 4) if valid_obs else None,
            "fractional_raw_scores": fractional_scores,
        },
        "integrity_checks": {
            "duplicate_answer_ids": dup_answer_ids,
            "duplicate_logical_observations": dup_logical_obs,
            "submitted_before_started": ts_before_start,
            "future_timestamps": ts_future,
            "attempt_number_order_inversions": attempt_order_inversions,
        },
        "topic_coverage": {
            "total_topics_in_db": len(all_topic_ids),
            "active_topics_in_db": len(active_topic_ids),
            "topics_with_valid_obs": len(obs_by_topic),
            "topic_obs_buckets": topic_buckets,
            "per_topic_summary": [
                {
                    "topic_index": idx,
                    "is_active": tid in active_topic_ids,
                    "valid_observations": topic_obs_counts[tid],
                    "unique_students": topic_students_counts[tid],
                }
                for idx, tid in enumerate(sorted(all_topic_ids), start=1)
            ],
        },
        "temporal_coverage": {
            "unique_students_with_valid_obs": len(obs_by_student),
            "students_with_ge_2_distinct_timestamps": stu_distinct_ts_ge_2,
            "total_student_topic_sequences": len(obs_by_st_topic),
            "sequence_length_buckets": seq_len_buckets,
            "sequences_with_distinct_ts_ge_2": sequences_with_distinct_ts_ge_2,
            "sequences_with_gap_ge_1_day": sequences_with_gap_ge_1d,
            "sequences_with_gap_ge_7_days": sequences_with_gap_ge_7d,
            "same_timestamp_transitions": same_ts_transitions,
            "positive_delta_transitions": len(positive_deltas_days),
            "gap_duration_buckets": gap_buckets,
            "min_submitted_at_utc": min_ts.isoformat() if min_ts else None,
            "max_submitted_at_utc": max_ts.isoformat() if max_ts else None,
        },
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    prod_dev = _audit_database("aiclassroom")
    phase6_test = _audit_database("aiclassroom_phase6_test")

    data_quality = {
        "audit_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "target_schema": ["student_id", "topic_id", "correct", "timestamp"],
        "recommended_sequence_metadata": ["attempt_number", "source_id", "raw_score", "delta_days"],
        "primary_internal_db": {
            k: prod_dev[k]
            for k in ("database", "inventory", "attempt_status_breakdown", "eligibility", "label_distribution", "integrity_checks")
        },
        "phase6_synthetic_test_db": {
            k: phase6_test[k]
            for k in ("database", "inventory", "attempt_status_breakdown", "eligibility", "label_distribution", "integrity_checks")
        },
    }
    topic_coverage = {
        "audit_utc": data_quality["audit_utc"],
        "primary_internal_db": prod_dev["topic_coverage"],
        "phase6_synthetic_test_db": phase6_test["topic_coverage"],
    }
    temporal_coverage = {
        "audit_utc": data_quality["audit_utc"],
        "primary_internal_db": prod_dev["temporal_coverage"],
        "phase6_synthetic_test_db": phase6_test["temporal_coverage"],
    }

    (OUT_DIR / "BKT_DATA_QUALITY.json").write_text(json.dumps(data_quality, indent=2, ensure_ascii=False), encoding="utf-8")
    (OUT_DIR / "BKT_TOPIC_COVERAGE.json").write_text(json.dumps(topic_coverage, indent=2, ensure_ascii=False), encoding="utf-8")
    (OUT_DIR / "BKT_TEMPORAL_COVERAGE.json").write_text(json.dumps(temporal_coverage, indent=2, ensure_ascii=False), encoding="utf-8")

    print("=== PRIMARY INTERNAL DB (aiclassroom) ===")
    print("inventory:", json.dumps(prod_dev["inventory"]))
    print("eligibility:", json.dumps(prod_dev["eligibility"]))
    print("labels:", json.dumps(prod_dev["label_distribution"]))
    print("topic_buckets:", json.dumps(prod_dev["topic_coverage"]["topic_obs_buckets"]))
    print("temporal:", json.dumps(prod_dev["temporal_coverage"]))
    print("=== PHASE 6 TEST DB (aiclassroom_phase6_test) ===")
    print("inventory:", json.dumps(phase6_test["inventory"]))
    print("eligibility:", json.dumps(phase6_test["eligibility"]))
    print("labels:", json.dumps(phase6_test["label_distribution"]))
    print("temporal:", json.dumps(phase6_test["temporal_coverage"]))


if __name__ == "__main__":
    main()
