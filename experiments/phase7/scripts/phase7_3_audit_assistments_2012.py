from __future__ import annotations

import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

REPO_ROOT = Path(__file__).resolve().parents[3]
CSV_PATH = REPO_ROOT / "datasets" / "phase7" / "assistments_2012_2013" / "2012-2013-data-with-predictions-4-final.csv"
OUT_DIR = REPO_ROOT / "experiments" / "phase7" / "reports" / "phase7_3_dataset_audit"

USECOLS = [
    "problem_log_id",
    "user_id",
    "skill_id",
    "skill",
    "problem_id",
    "correct",
    "start_time",
    "end_time",
    "original",
]


def _summary_stats(arr: np.ndarray) -> dict[str, float]:
    if arr.size == 0:
        return {}
    return {
        "min": round(float(np.min(arr)), 6),
        "p25": round(float(np.percentile(arr, 25)), 6),
        "median": round(float(np.median(arr)), 6),
        "mean": round(float(np.mean(arr)), 6),
        "p75": round(float(np.percentile(arr, 75)), 6),
        "p90": round(float(np.percentile(arr, 90)), 6),
        "p95": round(float(np.percentile(arr, 95)), 6),
        "max": round(float(np.max(arr)), 6),
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    total_rows = 0
    null_counts: Counter[str] = Counter()
    correct_value_counts: Counter[str] = Counter()
    invalid_correct_count = 0
    invalid_start_time_count = 0
    invalid_end_time_count = 0
    end_before_start_count = 0
    all_users: set[int] = set()
    all_skills: set[int] = set()
    all_skill_names: set[str] = set()
    all_problems: set[int] = set()
    seen_log_ids_count = 0
    unique_log_ids: set[int] = set()

    valid_chunks: list[pd.DataFrame] = []

    print(f"Streaming {CSV_PATH} in chunks...")
    for chunk_idx, chunk in enumerate(
        pd.read_csv(
            CSV_PATH,
            usecols=USECOLS,
            chunksize=500_000,
            low_memory=False,
        )
    ):
        total_rows += len(chunk)
        for col in USECOLS:
            null_counts[col] += int(chunk[col].isna().sum())

        if chunk["problem_log_id"].notna().all():
            unique_log_ids.update(chunk["problem_log_id"].astype("int64").tolist())
            seen_log_ids_count += len(chunk)

        all_users.update(chunk["user_id"].dropna().astype("int64").tolist())
        all_skills.update(chunk["skill_id"].dropna().astype("int64").tolist())
        all_skill_names.update(chunk["skill"].dropna().astype(str).tolist())
        all_problems.update(chunk["problem_id"].dropna().astype("int64").tolist())

        # Correctness audit
        c_num = pd.to_numeric(chunk["correct"], errors="coerce")
        c_valid_mask = c_num.notna() & (c_num >= 0.0) & (c_num <= 1.0)
        invalid_correct_count += int((~c_valid_mask).sum())
        for val, cnt in c_num[c_valid_mask].round(6).value_counts().items():
            correct_value_counts[str(val)] += int(cnt)

        # Timestamp parsing
        st = pd.to_datetime(chunk["start_time"], errors="coerce", format="mixed")
        et = pd.to_datetime(chunk["end_time"], errors="coerce", format="mixed")
        st_valid = st.notna()
        et_valid = et.notna()
        invalid_start_time_count += int((~st_valid).sum())
        invalid_end_time_count += int((~et_valid).sum())
        both_ts = st_valid & et_valid
        end_before_start_count += int((et[both_ts] < st[both_ts]).sum())

        # Eligible rows for BKT temporal sequence audit:
        # non-null user_id, non-null skill_id, valid correct in [0,1], valid start_time
        elig = (
            chunk["user_id"].notna()
            & chunk["skill_id"].notna()
            & c_valid_mask
            & st_valid
        )
        if elig.any():
            sub = pd.DataFrame(
                {
                    "problem_log_id": chunk.loc[elig, "problem_log_id"].astype("int64").to_numpy(),
                    "user_id": chunk.loc[elig, "user_id"].astype("int64").to_numpy(),
                    "skill_id": chunk.loc[elig, "skill_id"].astype("int64").to_numpy(),
                    "correct": c_num.loc[elig].astype("float64").to_numpy(),
                    "start_ns": st.loc[elig].astype("int64").to_numpy(),
                    "csv_order": np.arange(total_rows - len(chunk), total_rows, dtype="int64")[elig.to_numpy()],
                }
            )
            valid_chunks.append(sub)
        if (chunk_idx + 1) % 4 == 0:
            print(f"  processed {total_rows:,} rows...")

    valid_df = pd.concat(valid_chunks, ignore_index=True)
    del valid_chunks
    print(f"Total rows={total_rows:,}, Eligible valid rows={len(valid_df):,}")

    # Check exact logical duplicates on valid rows
    dup_logical = int(valid_df.duplicated(subset=["user_id", "skill_id", "start_ns", "correct", "problem_log_id"]).sum())

    # Sort deterministically by (user_id, skill_id, start_ns, problem_log_id)
    valid_df.sort_values(["user_id", "skill_id", "start_ns", "problem_log_id"], kind="mergesort", inplace=True)
    valid_df.reset_index(drop=True, inplace=True)

    u = valid_df["user_id"].to_numpy()
    sk = valid_df["skill_id"].to_numpy()
    ts_ns = valid_df["start_ns"].to_numpy()
    corr = valid_df["correct"].to_numpy()
    csv_ord = valid_df["csv_order"].to_numpy()

    # Sequence boundaries
    same_seq = (u[1:] == u[:-1]) & (sk[1:] == sk[:-1])
    seq_starts = np.concatenate(([0], np.where(~same_seq)[0] + 1))
    seq_ends = np.concatenate((seq_starts[1:], [len(valid_df)]))
    seq_lens = seq_ends - seq_starts

    # Check out-of-order csv_order within sorted sequence
    out_of_order_in_csv = int(np.sum(same_seq & (csv_ord[1:] < csv_ord[:-1])))

    # Inter-observation gaps in days (only within same sequence)
    deltas_days = ((ts_ns[1:] - ts_ns[:-1])[same_seq]) / (86400.0 * 1e9)

    # Per-student and per-skill stats
    stu_counts = valid_df.groupby("user_id").size().to_numpy()
    skill_counts = valid_df.groupby("skill_id").size().to_numpy()
    seq_df = pd.DataFrame({"user_id": u[seq_starts], "skill_id": sk[seq_starts], "seq_len": seq_lens})
    stu_seqs_ge3 = seq_df[seq_df["seq_len"] >= 3].groupby("user_id").size()
    stu_seqs_ge5 = seq_df[seq_df["seq_len"] >= 5].groupby("user_id").size()

    # Exact fractional count on valid rows
    frac_valid = int(np.sum((corr > 0.0) & (corr < 1.0)))
    exact1_valid = int(np.sum(corr == 1.0))
    exact0_valid = int(np.sum(corr == 0.0))

    raw_audit = {
        "audit_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source_csv": str(CSV_PATH.relative_to(REPO_ROOT)).replace("\\", "/"),
        "total_rows": total_rows,
        "unique_problem_log_id": len(unique_log_ids),
        "duplicate_problem_log_id": seen_log_ids_count - len(unique_log_ids),
        "unique_users_raw": len(all_users),
        "unique_skill_ids_raw": len(all_skills),
        "unique_skill_names_raw": len(all_skill_names),
        "unique_problem_ids_raw": len(all_problems),
        "null_counts": dict(null_counts),
        "correctness_audit_raw": {
            "invalid_or_null_count": invalid_correct_count,
            "value_distribution_top15": dict(correct_value_counts.most_common(15)),
        },
        "timestamp_audit_raw": {
            "invalid_or_null_start_time": invalid_start_time_count,
            "invalid_or_null_end_time": invalid_end_time_count,
            "end_before_start_count": end_before_start_count,
            "min_start_time_utc": pd.Timestamp(int(ts_ns.min()), unit="ns").isoformat(),
            "max_start_time_utc": pd.Timestamp(int(ts_ns.max()), unit="ns").isoformat(),
        },
        "eligible_valid_rows": {
            "count": int(len(valid_df)),
            "dropped_rows": total_rows - int(len(valid_df)),
            "retained_pct": round(float(len(valid_df) / total_rows * 100.0), 4),
            "unique_users": int(len(stu_counts)),
            "unique_skill_ids": int(len(skill_counts)),
            "duplicate_logical_rows": dup_logical,
            "out_of_order_vs_csv_within_seq": out_of_order_in_csv,
            "exact_1": exact1_valid,
            "exact_0": exact0_valid,
            "fractional": frac_valid,
            "correct_mean": round(float(np.mean(corr)), 6),
            "interactions_per_student": _summary_stats(stu_counts),
            "interactions_per_skill": _summary_stats(skill_counts),
        },
    }

    # Gap duration buckets
    pos_deltas = deltas_days[deltas_days > 0.0]
    gap_buckets = {
        "eq_0": int(np.sum(deltas_days == 0.0)),
        "gt_0_lt_1h": int(np.sum((deltas_days > 0.0) & (deltas_days < (1.0 / 24.0)))),
        "1h_to_6h": int(np.sum((deltas_days >= (1.0 / 24.0)) & (deltas_days < (6.0 / 24.0)))),
        "6h_to_24h": int(np.sum((deltas_days >= (6.0 / 24.0)) & (deltas_days < 1.0))),
        "1d_to_3d": int(np.sum((deltas_days >= 1.0) & (deltas_days < 3.0))),
        "3d_to_7d": int(np.sum((deltas_days >= 3.0) & (deltas_days < 7.0))),
        "7d_to_14d": int(np.sum((deltas_days >= 7.0) & (deltas_days < 14.0))),
        "14d_to_30d": int(np.sum((deltas_days >= 14.0) & (deltas_days < 30.0))),
        "ge_30d": int(np.sum(deltas_days >= 30.0)),
    }

    # Per-sequence max gap
    full_deltas = np.zeros(len(valid_df), dtype="float64")
    full_deltas[1:] = np.where(same_seq, (ts_ns[1:] - ts_ns[:-1]) / (86400.0 * 1e9), 0.0)
    seq_max_gap = np.maximum.reduceat(full_deltas, seq_starts)
    seq_df["max_gap_days"] = seq_max_gap
    stu_max_gap = seq_df.groupby("user_id")["max_gap_days"].max().to_numpy()

    temporal_audit = {
        "total_sequences": int(len(seq_lens)),
        "sequence_length_counts": {
            "len_1": int(np.sum(seq_lens == 1)),
            "len_2": int(np.sum(seq_lens == 2)),
            "len_ge_3": int(np.sum(seq_lens >= 3)),
            "len_ge_5": int(np.sum(seq_lens >= 5)),
            "len_ge_10": int(np.sum(seq_lens >= 10)),
        },
        "sequence_length_stats": _summary_stats(seq_lens),
        "students_with_ge_2_seqs_len_ge_3": int((stu_seqs_ge3 >= 2).sum()),
        "students_with_ge_2_seqs_len_ge_5": int((stu_seqs_ge5 >= 2).sum()),
        "total_transitions": int(len(deltas_days)),
        "all_transitions_gap_stats_days": _summary_stats(deltas_days),
        "positive_transitions_count": int(len(pos_deltas)),
        "positive_transitions_gap_stats_days": _summary_stats(pos_deltas),
        "gap_duration_buckets": gap_buckets,
        "per_sequence_max_gap_stats_days": _summary_stats(seq_max_gap),
        "per_student_max_gap_stats_days": _summary_stats(stu_max_gap),
    }

    # Post-gap observation analysis
    # For each threshold T in [1, 3, 7, 14] days:
    # An edge i -> i+1 is a gap >= T iff same_seq[i] and full_deltas[i+1] >= T
    post_gap_results: dict[str, Any] = {}
    seq_id_per_row = np.repeat(np.arange(len(seq_starts), dtype="int64"), seq_lens)

    for thresh in (1, 3, 7, 14):
        gap_mask = (full_deltas >= float(thresh))  # length == len(valid_df), True at immediate post-gap row
        gap_indices = np.where(gap_mask)[0]
        pre_indices = gap_indices - 1

        seqs_with_gap = np.unique(seq_id_per_row[gap_indices])
        users_with_gap = np.unique(u[gap_indices])

        # Compute cumulative max/count of gaps >= thresh within each sequence to find ALL unique post-gap rows without double-counting
        # A row j in a sequence is a post-gap observation iff there exists at least one gap >= thresh at index <= j in the same sequence
        # Propagate within each sequence cleanly:
        in_post_gap = np.zeros(len(valid_df), dtype=bool)
        if len(gap_indices) > 0:
            # Mark gap starts and propagate forward within same sequence
            cur = False
            for idx in range(len(valid_df)):
                if idx == 0 or not same_seq[idx - 1]:
                    cur = False
                if gap_mask[idx]:
                    cur = True
                in_post_gap[idx] = cur

        unique_post_gap_obs = int(np.sum(in_post_gap))
        # Distribution of post-gap obs count per sequence that has >= 1 gap >= thresh
        post_gap_counts_per_seq = np.add.reduceat(in_post_gap.astype("int64"), seq_starts)[seqs_with_gap]

        imm_corr = corr[gap_indices]
        pre_corr = corr[pre_indices]

        post_gap_results[f"gap_ge_{thresh}_days"] = {
            "threshold_days": thresh,
            "gap_events_count": int(len(gap_indices)),
            "sequences_with_gap": int(len(seqs_with_gap)),
            "students_with_gap": int(len(users_with_gap)),
            "immediate_post_gap_obs_count": int(len(gap_indices)),
            "unique_all_post_gap_obs_count": unique_post_gap_obs,
            "post_gap_obs_per_gapped_seq_stats": _summary_stats(post_gap_counts_per_seq),
            "pre_gap_correct_mean": round(float(np.mean(pre_corr)), 6) if len(pre_corr) else None,
            "immediate_post_gap_correct_mean": round(float(np.mean(imm_corr)), 6) if len(imm_corr) else None,
            "immediate_post_gap_exact_1": int(np.sum(imm_corr == 1.0)),
            "immediate_post_gap_exact_0": int(np.sum(imm_corr == 0.0)),
        }

    (OUT_DIR / "raw_data_audit.json").write_text(json.dumps(raw_audit, indent=2, ensure_ascii=False), encoding="utf-8")
    (OUT_DIR / "temporal_sequence_audit.json").write_text(json.dumps(temporal_audit, indent=2, ensure_ascii=False), encoding="utf-8")
    (OUT_DIR / "post_gap_analysis.json").write_text(json.dumps(post_gap_results, indent=2, ensure_ascii=False), encoding="utf-8")

    print("WROTE JSONs to", OUT_DIR)
    print("ELIGIBLE:", raw_audit["eligible_valid_rows"]["count"], "/", raw_audit["total_rows"])
    print("SEQS:", temporal_audit["total_sequences"], "len>=3:", temporal_audit["sequence_length_counts"]["len_ge_3"])
    print("GAPS:", json.dumps(gap_buckets))
    print("POST_GAP >=1d:", post_gap_results["gap_ge_1_days"]["gap_events_count"], "seqs:", post_gap_results["gap_ge_1_days"]["sequences_with_gap"], "students:", post_gap_results["gap_ge_1_days"]["students_with_gap"])


if __name__ == "__main__":
    main()
