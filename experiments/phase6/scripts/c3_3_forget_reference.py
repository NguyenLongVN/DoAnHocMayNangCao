from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from c3_2_common import PHASE6_OUT_C3, check_runtime_environment
from c3_3_bkt_reference import TOLERANCE, ref_bkt_step


def main() -> None:
    forget_path = PHASE6_OUT_C3 / "c3_3_forget_results.json"
    forget_data = json.loads(forget_path.read_text(encoding="utf-8"))
    env = check_runtime_environment()
    rt = env["bkt_runtime"]
    p_l0 = float(rt["p_l0"])
    p_t = float(rt["p_t"])
    p_g = float(rt["p_g"])
    p_s = float(rt["p_s"])
    p_f = float(rt["p_f"])

    worker_cases: dict[str, Any] = forget_data["worker_controlled_forget_cases"]
    verifications: dict[str, Any] = {}
    all_pass = True

    for case_name, case_val in worker_cases.items():
        if case_name == "missing_timestamp":
            ok = (
                case_val["valid_obs_count"] == 1
                and case_val["total_attempts"] == 1
                and len(case_val["issues"]) == 1
                and case_val["issues"][0]["code"] == "INVALID_SUBMITTED_AT"
            )
            verifications[case_name] = {
                "valid_obs_count": case_val["valid_obs_count"],
                "issue_code": case_val["issues"][0]["code"] if case_val["issues"] else None,
                "verdict": "PASS" if ok else "FAIL",
            }
            if not ok:
                all_pass = False
            continue

        obs = case_val["observations"]
        traces = case_val["traces"]
        cur_p = p_l0
        prev_t: datetime | None = None
        step_errors: list[float] = []
        delta_errors: list[float] = []

        for idx, (o, tr) in enumerate(zip(obs, traces)):
            t_utc = datetime.fromisoformat(o["submitted_at_utc"]).astimezone(timezone.utc)
            exp_dt = 0.0 if prev_t is None else round(max(0.0, (t_utc - prev_t).total_seconds() / 86400.0), 6)
            prev_t = t_utc
            delta_errors.append(abs(float(o["delta_days"]) - exp_dt))

            p_af, p_post, p_next, _ = ref_bkt_step(
                cur_p,
                int(o["correct"]),
                exp_dt,
                is_first=(idx == 0),
                p_t=p_t,
                p_g=p_g,
                p_s=p_s,
                p_f=p_f,
            )
            step_errors.append(abs(float(tr["p_after_forget"]) - p_af))
            step_errors.append(abs(float(tr["p_posterior"]) - p_post))
            step_errors.append(abs(float(tr["p_after_learn"]) - p_next))
            cur_p = p_next

        exp_mastery = round(cur_p, 3)
        act_mastery = float(case_val["mastery_score"])
        mastery_err = abs(act_mastery - exp_mastery)
        max_step_err = max(step_errors) if step_errors else 0.0
        max_delta_err = max(delta_errors) if delta_errors else 0.0
        ok = mastery_err <= TOLERANCE and max_step_err <= TOLERANCE and max_delta_err <= TOLERANCE
        if not ok:
            all_pass = False

        verifications[case_name] = {
            "delta_days_sequence": [o["delta_days"] for o in obs],
            "expected_mastery_rounded_3": exp_mastery,
            "actual_mastery": act_mastery,
            "max_step_abs_error": max_step_err,
            "max_delta_abs_error": max_delta_err,
            "mastery_abs_error": mastery_err,
            "verdict": "PASS" if ok else "FAIL",
        }

    forget_data["independent_reference_verification"] = {
        "verified_at_utc": datetime.now(timezone.utc).isoformat(),
        "tolerance": TOLERANCE,
        "cases": verifications,
        "all_pass": all_pass,
    }
    forget_path.write_text(json.dumps(forget_data, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"forget_ref_all_pass": all_pass, "cases": {k: v["verdict"] for k, v in verifications.items()}}, indent=2))
    if not all_pass:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
