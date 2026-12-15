from __future__ import annotations

import json
import math
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

from c3_2_common import PHASE6_OUT_C3, check_runtime_environment, psql_json

TOLERANCE = 1e-6


def ref_bkt_step(
    p_cur: float,
    correct: int,
    delta_days: float,
    *,
    is_first: bool,
    p_t: float,
    p_g: float,
    p_s: float,
    p_f: float,
) -> tuple[float, float, float, float]:
    """Independent reference implementation of Forget -> Bayesian update -> Learning transition."""
    if is_first or delta_days == 0.0 or p_f == 0.0:
        p_after_forget = p_cur
    else:
        p_after_forget = max(0.0, min(1.0, p_cur * ((1.0 - p_f) ** delta_days)))

    if correct == 1:
        num = p_after_forget * (1.0 - p_s)
        den = num + (1.0 - p_after_forget) * p_g
    else:
        num = p_after_forget * p_s
        den = num + (1.0 - p_after_forget) * (1.0 - p_g)

    p_post = p_after_forget if den <= 1e-15 else max(0.0, min(1.0, num / den))
    p_next = max(0.0, min(1.0, p_post + (1.0 - p_post) * p_t))
    return p_after_forget, p_post, p_next, delta_days


def ref_confidence(scores_and_qids: list[tuple[float, str]]) -> float:
    n = len(scores_and_qids)
    if n == 0:
        return 0.0
    vol = n / (n + 3.0)
    unique_q = len({q for _, q in scores_and_qids})
    div = min(1.0, unique_q / 3.0)
    if n == 1:
        cons = 0.5
    else:
        scores = [s for s, _ in scores_and_qids]
        mean = sum(scores) / n
        var = sum((s - mean) ** 2 for s in scores) / n
        cons = max(0.0, 1.0 - 2.0 * math.sqrt(max(0.0, var)))
    return round(max(0.0, min(1.0, vol * (0.5 * div + 0.5 * cons))), 3)


def resolve_primary_topic(weights_snapshot: Any, active_topics: set[str]) -> str:
    parsed = json.loads(weights_snapshot) if isinstance(weights_snapshot, str) else (weights_snapshot or [])
    valid = [e for e in parsed if str(e.get("topic_id")) in active_topics and float(e.get("weight", 0)) > 0]
    best = max(valid, key=lambda e: (float(e["weight"]), [-ord(c) for c in str(e["topic_id"])]))
    # Note: break tie by smallest lexical topic_id
    max_w = max(float(e["weight"]) for e in valid)
    tied = sorted(str(e["topic_id"]) for e in valid if float(e["weight"]) == max_w)
    return tied[0]


def main() -> None:
    PHASE6_OUT_C3.mkdir(parents=True, exist_ok=True)
    multi_data = json.loads((PHASE6_OUT_C3 / "c3_3_multi_attempt_results.json").read_text(encoding="utf-8"))
    obs_data = json.loads((PHASE6_OUT_C3 / "c3_3_observation_results.json").read_text(encoding="utf-8"))
    out_path = PHASE6_OUT_C3 / "c3_3_bkt_reference_results.json"

    env = check_runtime_environment()
    rt = env["bkt_runtime"]
    p_l0 = float(rt["p_l0"])
    p_t = float(rt["p_t"])
    p_g = float(rt["p_g"])
    p_s = float(rt["p_s"])
    p_f = float(rt["p_f"])
    thresh = float(rt["correct_threshold"])

    fixtures = multi_data["fixtures"]
    class_id = fixtures["class_id"]
    active_topic_rows = psql_json(
        "aiclassroom_phase6_test",
        f"SELECT t.id FROM topics t JOIN classes c ON c.subject_id = t.subject_id WHERE c.id = '{class_id}' AND t.is_active = true",
    )
    active_topics = {str(r["id"]) for r in active_topic_rows}

    c33_students = [
        ("P6_C33_Student_A", fixtures["student_a"]["id"]),
        ("P6_C33_Student_B", fixtures["student_b"]["id"]),
        ("P6_C33_Student_C", fixtures["student_c"]["id"]),
    ]

    comparisons: list[dict[str, Any]] = []
    all_pass = True

    for stu_label, sid in c33_students:
        raw_rows = psql_json(
            "aiclassroom_phase6_test",
            (
                "SELECT aa.id AS source_id, qa.student_id, aqs.source_question_id AS question_id, "
                "qa.status AS attempt_status, qa.decision AS attempt_decision, aa.status AS answer_status, "
                "aa.awarded_points, aqs.max_points, aqs.topic_weights_snapshot, qa.submitted_at, qa.attempt_number "
                "FROM attempt_answers aa "
                "JOIN attempt_question_snapshots aqs ON aqs.id = aa.snapshot_id "
                "JOIN quiz_attempts qa ON qa.id = aa.attempt_id "
                "JOIN quizzes q ON q.id = qa.quiz_id "
                f"WHERE qa.student_id = '{sid}' AND q.class_id = '{class_id}'"
            ),
        )

        # Independent eligibility filtering & normalization
        by_topic: dict[str, list[dict[str, Any]]] = defaultdict(list)
        seen_src: set[str] = set()
        for r in raw_rows:
            src_id = str(r["source_id"])
            if src_id in seen_src:
                continue
            if (
                str(r["attempt_decision"]).upper() != "VALID"
                or str(r["attempt_status"]).upper() != "SUBMITTED"
                or str(r["answer_status"]).upper() != "GRADED"
                or r["awarded_points"] is None
            ):
                continue
            seen_src.add(src_id)
            tid = resolve_primary_topic(r["topic_weights_snapshot"], active_topics)
            raw_score = round(float(r["awarded_points"]) / float(r["max_points"]), 6)
            correct = 1 if raw_score >= thresh else 0
            ts = datetime.fromisoformat(r["submitted_at"]).astimezone(timezone.utc)
            by_topic[tid].append(
                {
                    "source_id": src_id,
                    "question_id": str(r["question_id"]),
                    "raw_score": raw_score,
                    "correct": correct,
                    "submitted_at": ts,
                    "attempt_number": int(r["attempt_number"]),
                }
            )

        actual_rows = psql_json(
            "aiclassroom_phase6_test",
            (
                "SELECT topic_id, mastery_score, previous_mastery_score, trend, confidence_level, total_attempts, correct_count, last_assessed_at "
                f"FROM student_topic_mastery WHERE student_id = '{sid}' AND class_id = '{class_id}' ORDER BY topic_id"
            ),
        )
        actual_by_topic = {str(r["topic_id"]): r for r in actual_rows}

        for tid in sorted(active_topics):
            obs_list = sorted(by_topic.get(tid, []), key=lambda x: (x["submitted_at"], x["attempt_number"], x["source_id"]))
            if not obs_list and tid not in actual_by_topic:
                continue

            cur_p = p_l0
            prev_ts: datetime | None = None
            batches: list[list[dict[str, Any]]] = []
            for o in obs_list:
                dt = 0.0 if prev_ts is None else round(max(0.0, (o["submitted_at"] - prev_ts).total_seconds() / 86400.0), 6)
                prev_ts = o["submitted_at"]
                o["delta_days"] = dt
                k = (o["submitted_at"], o["attempt_number"])
                if not batches or (batches[-1][0]["submitted_at"], batches[-1][0]["attempt_number"]) != k:
                    batches.append([o])
                else:
                    batches[-1].append(o)

            step_traces: list[dict[str, Any]] = []
            acc_conf_items: list[tuple[float, str]] = []
            batch_masteries: list[float] = []
            idx = 0
            for b in batches:
                for o in b:
                    p_af, p_post, p_next, dt = ref_bkt_step(
                        cur_p,
                        o["correct"],
                        o["delta_days"],
                        is_first=(idx == 0),
                        p_t=p_t,
                        p_g=p_g,
                        p_s=p_s,
                        p_f=p_f,
                    )
                    step_traces.append(
                        {
                            "source_id": o["source_id"],
                            "raw_score": o["raw_score"],
                            "correct": o["correct"],
                            "delta_days": dt,
                            "p_before": round(cur_p, 8),
                            "p_after_forget": round(p_af, 8),
                            "p_posterior": round(p_post, 8),
                            "p_after_learn": round(p_next, 8),
                        }
                    )
                    cur_p = p_next
                    acc_conf_items.append((o["raw_score"], o["question_id"]))
                    idx += 1
                batch_masteries.append(round(cur_p, 3))

            exp_mastery = batch_masteries[-1] if batch_masteries else round(p_l0, 3)
            exp_prev = batch_masteries[-2] if len(batch_masteries) >= 2 else None
            exp_conf = ref_confidence(acc_conf_items)
            exp_attempts = len(obs_list)
            exp_correct = sum(o["correct"] for o in obs_list)

            act = actual_by_topic[tid]
            act_mastery = float(act["mastery_score"])
            act_conf = float(act["confidence_level"])
            act_attempts = int(act["total_attempts"])
            act_correct = int(act["correct_count"])
            abs_err_mastery = abs(act_mastery - exp_mastery)
            abs_err_conf = abs(act_conf - exp_conf)

            row_pass = (
                abs_err_mastery <= TOLERANCE
                and abs_err_conf <= TOLERANCE
                and act_attempts == exp_attempts
                and act_correct == exp_correct
            )
            if not row_pass:
                all_pass = False

            comparisons.append(
                {
                    "student_label": stu_label,
                    "student_id": sid,
                    "topic_id": tid,
                    "source_ids": [o["source_id"] for o in obs_list],
                    "raw_observations": [
                        {
                            "raw_score": o["raw_score"],
                            "correct": o["correct"],
                            "delta_days": o["delta_days"],
                            "submitted_at_utc": o["submitted_at"].isoformat(),
                        }
                        for o in obs_list
                    ],
                    "step_traces": step_traces,
                    "expected_mastery_unrounded": round(cur_p, 8),
                    "expected_mastery_rounded_3": exp_mastery,
                    "actual_mastery": act_mastery,
                    "abs_error_mastery": abs_err_mastery,
                    "expected_prev_mastery": exp_prev,
                    "actual_prev_mastery": float(act["previous_mastery_score"]) if act["previous_mastery_score"] is not None else None,
                    "expected_confidence": exp_conf,
                    "actual_confidence": act_conf,
                    "abs_error_confidence": abs_err_conf,
                    "expected_attempts": exp_attempts,
                    "actual_attempts": act_attempts,
                    "expected_correct_count": exp_correct,
                    "actual_correct_count": act_correct,
                    "latest_submitted_at_utc": obs_list[-1]["submitted_at"].isoformat() if obs_list else None,
                    "actual_db_last_assessed_at": act["last_assessed_at"],
                    "verdict": "PASS" if row_pass else "FAIL",
                }
            )

    payload = {
        "checkpoint": "C3.3-independent-bkt-reference",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "runtime_parameters": rt,
        "tolerance": TOLERANCE,
        "rounding_note": "Production replay rounds per-batch stored mastery_score and confidence_level to 3 decimal places while preserving full float64 precision internally across steps.",
        "comparisons": comparisons,
        "all_pass": all_pass,
    }
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"out_path": str(out_path), "rows_checked": len(comparisons), "all_pass": all_pass}, indent=2))
    if not all_pass:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
