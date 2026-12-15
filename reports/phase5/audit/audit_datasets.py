from __future__ import annotations

import json
import os
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

ROOT = Path(r"E:\nam4\DA-hocmay")
ASS_DIR = ROOT / "datasets" / "phase5" / "assistments"
JUNYI_DIR = ROOT / "datasets" / "phase5" / "junyi"
OUT_JSON = ROOT / "reports" / "phase5" / "audit" / "audit_results.json"


def check_magic_bytes(path: Path) -> str:
    with open(path, "rb") as f:
        head = f.read(8)
        f.seek(max(0, path.stat().st_size - 4))
        tail = f.read(4)
    if head[:4] == b"PAR1" and tail == b"PAR1":
        return "PARQUET_PAR1"
    return f"TEXT_OR_OTHER(head={head[:4]!r})"


def percentile_summary(arr: np.ndarray) -> dict[str, float]:
    if len(arr) == 0:
        return {}
    return {
        "count": int(len(arr)),
        "min": float(np.min(arr)),
        "p25": float(np.percentile(arr, 25)),
        "median": float(np.median(arr)),
        "mean": float(np.mean(arr)),
        "p75": float(np.percentile(arr, 75)),
        "p95": float(np.percentile(arr, 95)),
        "max": float(np.max(arr)),
    }


def audit_assistments() -> dict:
    csv_files = sorted(ASS_DIR.rglob("*.csv"))
    inventory = []
    for p in csv_files:
        df = pd.read_csv(p, low_memory=False)
        nulls = {col: int(df[col].isna().sum()) for col in df.columns}
        dtypes = {col: str(df[col].dtype) for col in df.columns}

        exact_dup_rows = int(df.duplicated().sum())
        dup_log_id = int(df["log_id"].duplicated().sum()) if "log_id" in df.columns else None
        dup_user_log = int(df.duplicated(subset=["user_id", "log_id"]).sum()) if {"user_id", "log_id"}.issubset(df.columns) else None
        dup_user_seq = int(df.duplicated(subset=["user_id", "sequence_id"]).sum()) if {"user_id", "sequence_id"}.issubset(df.columns) else None

        correct_vals = {str(k): int(v) for k, v in df["correct"].value_counts(dropna=False).items()}
        # Check monotonic log_id within user_id ordered as stored in file
        log_diffs = df.groupby("user_id")["log_id"].diff().dropna()
        non_monotonic_users = int((log_diffs <= 0).sum())

        user_counts = df.groupby("user_id").size().to_numpy()
        seq_counts = df.groupby("sequence_id").size().to_numpy()
        user_seq_counts = df.groupby(["user_id", "sequence_id"]).size().to_numpy()
        user_distinct_seq = df.groupby("user_id")["sequence_id"].nunique().to_numpy()
        seq_correct_rates = df.groupby("sequence_id")["correct"].mean().to_numpy()

        inventory.append(
            {
                "file": p.name,
                "relative_path": str(p.relative_to(ROOT)).replace("\\", "/"),
                "magic": check_magic_bytes(p),
                "size_bytes": p.stat().st_size,
                "rows": int(len(df)),
                "columns": int(len(df.columns)),
                "schema": dtypes,
                "readable": True,
                "missing_values": nulls,
                "unique_counts": {
                    "user_id": int(df["user_id"].nunique(dropna=True)),
                    "log_id": int(df["log_id"].nunique(dropna=True)),
                    "sequence_id": int(df["sequence_id"].nunique(dropna=True)),
                    "user_sequence_pairs": int(len(user_seq_counts)),
                },
                "duplicates": {
                    "exact_duplicate_rows": exact_dup_rows,
                    "duplicate_log_id": dup_log_id,
                    "duplicate_user_id_log_id": dup_user_log,
                    "duplicate_user_id_sequence_id": dup_user_seq,
                    "non_monotonic_log_id_within_user_file_order": non_monotonic_users,
                },
                "correct_distribution": correct_vals,
                "correct_mean": float(df["correct"].mean()),
                "sequence_correct_rate_stats": percentile_summary(seq_correct_rates),
                "interactions_per_user": percentile_summary(user_counts),
                "interactions_per_sequence": percentile_summary(seq_counts),
                "interactions_per_user_sequence": percentile_summary(user_seq_counts),
                "distinct_sequences_per_user": percentile_summary(user_distinct_seq),
                "pct_user_seq_with_ge_2": float(np.mean(user_seq_counts >= 2) * 100.0),
                "pct_user_seq_with_ge_3": float(np.mean(user_seq_counts >= 3) * 100.0),
                "sample_rows": df.head(5).to_dict(orient="records"),
            }
        )
    return {"files": inventory}


def audit_junyi() -> dict:
    parquet_files = sorted(JUNYI_DIR.rglob("*.parquet"))

    # Pre-scan metadata to size bitmaps safely
    max_user_key = 0
    max_content_key = 0
    for p in parquet_files:
        pf = pq.ParquetFile(p)
        md = pf.metadata
        for rg_idx in range(md.num_row_groups):
            u_st = md.row_group(rg_idx).column(0).statistics
            c_st = md.row_group(rg_idx).column(1).statistics
            if u_st and u_st.has_min_max:
                max_user_key = max(max_user_key, int(u_st.max))
            if c_st and c_st.has_min_max:
                max_content_key = max(max_content_key, int(c_st.max))

    global_user_bitmap = np.zeros(max_user_key + 1, dtype=np.bool_)
    global_content_bitmap = np.zeros(max_content_key + 1, dtype=np.bool_)
    user_year_counts = np.zeros(max_user_key + 1, dtype=np.uint8)

    per_file_stats = []
    global_kind_counts = Counter()
    global_mission_counts = Counter()
    global_kind_mission_counts = Counter()
    global_nulls = defaultdict(int)
    global_seconds_zero = 0
    global_seconds_1800 = 0
    global_seconds_neg = 0
    global_seconds_sum = 0
    global_total_rows = 0
    global_exercise_points = Counter()
    global_video_points = Counter()
    global_article_points = Counter()
    global_other_points = Counter()
    monthly_counts = Counter()

    # Deterministic 1/32 student cohort (user_key % 32 == 0) across all 6 files
    cohort_chunks: list[pd.DataFrame] = []

    for p in parquet_files:
        pf = pq.ParquetFile(p)
        schema_dict = {field.name: str(field.type) for field in pf.schema_arrow}
        file_user_bitmap = np.zeros(max_user_key + 1, dtype=np.bool_)
        file_content_bitmap = np.zeros(max_content_key + 1, dtype=np.bool_)
        file_kind_counts = Counter()
        file_nulls = defaultdict(int)
        file_rows = 0
        min_ts = None
        max_ts = None
        min_seq = None
        max_seq = None
        min_pts = None
        max_pts = None
        file_seconds_zero = 0
        file_seconds_1800 = 0

        for batch in pf.iter_batches(batch_size=524_288):
            n = batch.num_rows
            file_rows += n
            global_total_rows += n

            for col_name in batch.schema.names:
                nc = int(batch[col_name].null_count)
                if nc:
                    file_nulls[col_name] += nc
                    global_nulls[col_name] += nc

            u_np = batch["user_key"].to_numpy(zero_copy_only=False)
            c_np = batch["content_key"].to_numpy(zero_copy_only=False)
            seq_np = batch["user_record_seq"].to_numpy(zero_copy_only=False)
            sec_np = batch["total_seconds_taken"].to_numpy(zero_copy_only=False)
            pts_np = batch["points_earned"].to_numpy(zero_copy_only=False)
            mis_np = batch["is_mission_mode"].to_numpy(zero_copy_only=False)
            ts_arr = batch["activity_hour_tw"]
            ts_int = ts_arr.cast(pa.int64()).to_numpy(zero_copy_only=False)

            file_user_bitmap[u_np] = True
            file_content_bitmap[c_np] = True
            global_user_bitmap[u_np] = True
            global_content_bitmap[c_np] = True

            # min/max
            b_min_ts = int(ts_int.min())
            b_max_ts = int(ts_int.max())
            min_ts = b_min_ts if min_ts is None or b_min_ts < min_ts else min_ts
            max_ts = b_max_ts if max_ts is None or b_max_ts > max_ts else max_ts

            b_min_seq, b_max_seq = int(seq_np.min()), int(seq_np.max())
            min_seq = b_min_seq if min_seq is None or b_min_seq < min_seq else min_seq
            max_seq = b_max_seq if max_seq is None or b_max_seq > max_seq else max_seq

            b_min_pts, b_max_pts = int(pts_np.min()), int(pts_np.max())
            min_pts = b_min_pts if min_pts is None or b_min_pts < min_pts else min_pts
            max_pts = b_max_pts if max_pts is None or b_max_pts > max_pts else max_pts

            sz = int((sec_np == 0).sum())
            s1800 = int((sec_np == 1800).sum())
            sneg = int((sec_np < 0).sum())
            file_seconds_zero += sz
            file_seconds_1800 += s1800
            global_seconds_zero += sz
            global_seconds_1800 += s1800
            global_seconds_neg += sneg
            global_seconds_sum += int(sec_np.sum())

            # Mission mode
            t_mis = int(mis_np.sum())
            global_mission_counts[True] += t_mis
            global_mission_counts[False] += (n - t_mis)

            # Content kind & points distribution using fast NumPy/Arrow vectorization
            kind_np = batch["content_kind"].to_numpy(zero_copy_only=False)
            for kind_name, target_counter in (
                ("Exercise", global_exercise_points),
                ("Video", global_video_points),
                ("Article", global_article_points),
            ):
                k_mask = (kind_np == kind_name)
                k_cnt = int(k_mask.sum())
                if k_cnt > 0:
                    file_kind_counts[kind_name] += k_cnt
                    global_kind_counts[kind_name] += k_cnt
                    sub_pts = pts_np[k_mask]
                    u_p, c_p = np.unique(sub_pts, return_counts=True)
                    for up, cp in zip(u_p, c_p):
                        target_counter[int(up)] += int(cp)
                    m_true = int(mis_np[k_mask].sum())
                    global_kind_mission_counts[(kind_name, True)] += m_true
                    global_kind_mission_counts[(kind_name, False)] += (k_cnt - m_true)

            # Check if any unexpected content_kind exists
            other_mask = (kind_np != "Exercise") & (kind_np != "Video") & (kind_np != "Article")
            if np.any(other_mask):
                u_o, c_o = np.unique(kind_np[other_mask], return_counts=True)
                for uo, co in zip(u_o, c_o):
                    file_kind_counts[str(uo)] += int(co)
                    global_kind_counts[str(uo)] += int(co)

            # Monthly activity counts using fast integer year*100+month (zero string allocation)
            ym_arr = (pc.year(ts_arr).to_numpy(zero_copy_only=False) * 100) + pc.month(ts_arr).to_numpy(zero_copy_only=False)
            uniq_ym, cnt_ym = np.unique(ym_arr, return_counts=True)
            for uym, cym in zip(uniq_ym, cnt_ym):
                monthly_counts[f"{int(uym) // 100}-{int(uym) % 100:02d}"] += int(cym)

            # Collect deterministic 1/64 student cohort (user_key % 64 == 0) with lean memory types
            cohort_mask = (u_np % 64) == 0
            if np.any(cohort_mask):
                sub_tbl = batch.filter(pa.array(cohort_mask)).to_pandas()
                sub_tbl["content_kind"] = sub_tbl["content_kind"].astype("category")
                cohort_chunks.append(sub_tbl)

        print(f"Finished {p.name}: {file_rows} rows", flush=True)
        user_year_counts += file_user_bitmap.astype(np.uint8)
        per_file_stats.append(
            {
                "file": p.name,
                "relative_path": str(p.relative_to(ROOT)).replace("\\", "/"),
                "magic": check_magic_bytes(p),
                "size_bytes": p.stat().st_size,
                "rows": file_rows,
                "columns": len(schema_dict),
                "schema": schema_dict,
                "readable": True,
                "missing_values": dict(file_nulls),
                "unique_users": int(file_user_bitmap.sum()),
                "unique_contents": int(file_content_bitmap.sum()),
                "content_kind_counts": dict(file_kind_counts),
                "min_timestamp": str(pd.Timestamp(min_ts, unit="us")),
                "max_timestamp": str(pd.Timestamp(max_ts, unit="us")),
                "user_record_seq_min": min_seq,
                "user_record_seq_max": max_seq,
                "points_earned_min": min_pts,
                "points_earned_max": max_pts,
                "seconds_zero_count": file_seconds_zero,
                "seconds_1800_count": file_seconds_1800,
            }
        )

    # Cohort full-history analysis
    cohort_df = pd.concat(cohort_chunks, ignore_index=True)
    cohort_rows = int(len(cohort_df))
    cohort_exact_dup_rows = int(cohort_df.duplicated().sum())
    cohort_dup_user_seq = int(cohort_df.duplicated(subset=["user_key", "user_record_seq"]).sum())
    cohort_dup_user_content_all = int(cohort_df.duplicated(subset=["user_key", "content_key"]).sum())
    cohort_user_counts = cohort_df.groupby("user_key").size().to_numpy()
    cohort_user_distinct_content = cohort_df.groupby("user_key")["content_key"].nunique().to_numpy()

    ex_df = cohort_df[cohort_df["content_kind"] == "Exercise"].copy()
    ex_rows = int(len(ex_df))
    ex_dup_user_content = int(ex_df.duplicated(subset=["user_key", "content_key"]).sum())
    ex_user_counts = ex_df.groupby("user_key").size().to_numpy()
    ex_user_content_counts = ex_df.groupby(["user_key", "content_key"]).size().to_numpy()

    # Temporal gap (delta_days) between consecutive Exercise interactions on same (user_key, content_key)
    ex_sorted = ex_df.sort_values(["user_key", "content_key", "activity_hour_tw", "user_record_seq"])
    same_pair = (
        (ex_sorted["user_key"] == ex_sorted["user_key"].shift(1))
        & (ex_sorted["content_key"] == ex_sorted["content_key"].shift(1))
    )
    delta_hours = (
        ex_sorted["activity_hour_tw"] - ex_sorted["activity_hour_tw"].shift(1)
    ).dt.total_seconds() / 3600.0
    valid_deltas_days = (delta_hours[same_pair] / 24.0).to_numpy()

    delta_buckets = {
        "total_consecutive_same_pair": int(len(valid_deltas_days)),
        "exact_0_days_same_hour": int(np.sum(valid_deltas_days == 0.0)),
        "gt_0_to_1_day": int(np.sum((valid_deltas_days > 0.0) & (valid_deltas_days <= 1.0))),
        "gt_1_to_7_days": int(np.sum((valid_deltas_days > 1.0) & (valid_deltas_days <= 7.0))),
        "gt_7_to_30_days": int(np.sum((valid_deltas_days > 7.0) & (valid_deltas_days <= 30.0))),
        "gt_30_days": int(np.sum(valid_deltas_days > 30.0)),
        "summary": percentile_summary(valid_deltas_days),
    }

    # Check user-level day gaps on Exercise across ANY content_key
    ex_user_sorted = ex_df.sort_values(["user_key", "activity_hour_tw", "user_record_seq"])
    same_user = ex_user_sorted["user_key"] == ex_user_sorted["user_key"].shift(1)
    user_delta_days = (
        (ex_user_sorted["activity_hour_tw"] - ex_user_sorted["activity_hour_tw"].shift(1)).dt.total_seconds()
        / 86400.0
    )[same_user].to_numpy()

    user_year_hist = {
        f"{y}_years": int((user_year_counts == y).sum()) for y in range(1, len(parquet_files) + 1)
    }

    return {
        "files": per_file_stats,
        "global_summary": {
            "total_rows": global_total_rows,
            "unique_users": int(global_user_bitmap.sum()),
            "unique_contents": int(global_content_bitmap.sum()),
            "user_multi_year_histogram": user_year_hist,
            "missing_values": dict(global_nulls),
            "content_kind_counts": dict(global_kind_counts),
            "mission_mode_counts": {str(k): v for k, v in global_mission_counts.items()},
            "kind_mission_counts": {f"{k[0]}_{k[1]}": v for k, v in global_kind_mission_counts.items()},
            "seconds_zero_count": global_seconds_zero,
            "seconds_1800_cap_count": global_seconds_1800,
            "seconds_negative_count": global_seconds_neg,
            "seconds_mean": float(global_seconds_sum / global_total_rows),
            "exercise_points_top25": dict(global_exercise_points.most_common(25)),
            "exercise_points_zero_count": int(global_exercise_points.get(0, 0)),
            "exercise_points_unique_values": len(global_exercise_points),
            "video_points_top15": dict(global_video_points.most_common(15)),
            "article_points_top15": dict(global_article_points.most_common(15)),
            "monthly_counts": dict(sorted(monthly_counts.items())),
        },
        "cohort_1_of_64_full_history": {
            "cohort_rows": cohort_rows,
            "cohort_unique_users": int(cohort_df["user_key"].nunique()),
            "cohort_exact_duplicate_rows_without_filename": cohort_exact_dup_rows,
            "cohort_duplicate_user_record_seq": cohort_dup_user_seq,
            "cohort_duplicate_user_content_all_kinds": cohort_dup_user_content_all,
            "all_events_per_user": percentile_summary(cohort_user_counts),
            "distinct_contents_per_user": percentile_summary(cohort_user_distinct_content),
            "exercise_rows": ex_rows,
            "exercise_unique_users": int(ex_df["user_key"].nunique()),
            "exercise_unique_contents": int(ex_df["content_key"].nunique()),
            "exercise_duplicate_user_content": ex_dup_user_content,
            "exercise_events_per_user": percentile_summary(ex_user_counts),
            "exercise_events_per_user_content_pair": percentile_summary(ex_user_content_counts),
            "pct_ex_pairs_with_ge_2": float(np.mean(ex_user_content_counts >= 2) * 100.0),
            "pct_ex_pairs_with_ge_3": float(np.mean(ex_user_content_counts >= 3) * 100.0),
            "exercise_same_pair_delta_days": delta_buckets,
            "exercise_any_content_delta_days": percentile_summary(user_delta_days),
        },
    }


def main() -> None:
    print("Auditing ASSISTments...", flush=True)
    ass_res = audit_assistments()
    print("Auditing Junyi...", flush=True)
    junyi_res = audit_junyi()
    out = {"assistments": ass_res, "junyi": junyi_res}
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
    print(f"WROTE {OUT_JSON}")


if __name__ == "__main__":
    main()
