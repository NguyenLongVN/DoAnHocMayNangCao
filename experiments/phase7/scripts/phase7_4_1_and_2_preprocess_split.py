from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

REPO_ROOT = Path(__file__).resolve().parents[3]
CSV_PATH = REPO_ROOT / "datasets" / "phase7" / "assistments_2012_2013" / "2012-2013-data-with-predictions-4-final.csv"
MANIFEST_7_3 = REPO_ROOT / "experiments" / "phase7" / "reports" / "phase7_3_dataset_audit" / "DATASET_ACQUISITION_MANIFEST.json"
DATA_OUT = REPO_ROOT / "experiments" / "phase7" / "data" / "phase7_4"
REPORT_DIR = REPO_ROOT / "experiments" / "phase7" / "reports" / "phase7_4"

SEED = 42
USECOLS = [
    "problem_log_id",
    "user_id",
    "skill_id",
    "problem_id",
    "correct",
    "start_time",
    "end_time",
]


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            buf = f.read(4 * 1024 * 1024)
            if not buf:
                break
            h.update(buf)
    return h.hexdigest()


def main() -> None:
    DATA_OUT.mkdir(parents=True, exist_ok=True)
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    for sub in ("train", "validation", "test"):
        (DATA_OUT / sub).mkdir(parents=True, exist_ok=True)

    manifest_73 = json.loads(MANIFEST_7_3.read_text(encoding="utf-8"))
    expected_sha256 = manifest_73["extracted_files"][0]["sha256"]
    actual_sha256 = _sha256(CSV_PATH)
    if actual_sha256 != expected_sha256:
        raise RuntimeError(f"Source CSV SHA-256 mismatch: {actual_sha256} != {expected_sha256}")
    print(f"Verified source CSV SHA-256: {actual_sha256}")

    raw_rows = 0
    dropped_missing_user = 0
    dropped_missing_skill = 0
    dropped_invalid_correct = 0
    dropped_fractional_correct = 0
    dropped_invalid_start_time = 0
    end_before_start_on_kept = 0

    chunks: list[pd.DataFrame] = []
    for idx, chunk in enumerate(pd.read_csv(CSV_PATH, usecols=USECOLS, chunksize=500_000, low_memory=False)):
        raw_rows += len(chunk)

        m_user = chunk["user_id"].notna()
        dropped_missing_user += int((~m_user).sum())
        c1 = chunk[m_user]

        m_skill = c1["skill_id"].notna()
        dropped_missing_skill += int((~m_skill).sum())
        c2 = c1[m_skill]

        c_num = pd.to_numeric(c2["correct"], errors="coerce")
        m_valid_c = c_num.notna() & (c_num >= 0.0) & (c_num <= 1.0)
        dropped_invalid_correct += int((~m_valid_c).sum())
        c3 = c2[m_valid_c]
        c3_num = c_num[m_valid_c]

        m_strict_bin = (c3_num == 0.0) | (c3_num == 1.0)
        dropped_fractional_correct += int((~m_strict_bin).sum())
        c4 = c3[m_strict_bin]
        c4_num = c3_num[m_strict_bin]

        st = pd.to_datetime(c4["start_time"], errors="coerce", format="mixed")
        m_st = st.notna()
        dropped_invalid_start_time += int((~m_st).sum())
        c5 = c4[m_st]
        st5 = st[m_st]
        c5_num = c4_num[m_st]

        et = pd.to_datetime(c5["end_time"], errors="coerce", format="mixed")
        both = et.notna()
        end_before_start_on_kept += int((et[both] < st5[both]).sum())

        chunks.append(
            pd.DataFrame(
                {
                    "student_id": c5["user_id"].astype("int64").to_numpy(),
                    "skill_id": c5["skill_id"].astype("int64").to_numpy(),
                    "problem_id": c5["problem_id"].astype("int64").to_numpy(),
                    "problem_log_id": c5["problem_log_id"].astype("int64").to_numpy(),
                    "start_ts_ns": st5.astype("int64").to_numpy(),
                    "timestamp": st5.dt.strftime("%Y-%m-%dT%H:%M:%S").to_numpy(),
                    "correct": c5_num.astype("int8").to_numpy(),
                }
            )
        )
        if (idx + 1) % 4 == 0:
            print(f"  streamed {raw_rows:,} rows...")

    df = pd.concat(chunks, ignore_index=True)
    del chunks

    # Deduplicate on problem_log_id if any (verified 0 in Phase 7.3)
    before_dedup = len(df)
    df.drop_duplicates(subset=["problem_log_id"], keep="first", inplace=True)
    dropped_duplicates = before_dedup - len(df)

    # Sort deterministically by (student_id, skill_id, start_ts_ns, problem_log_id)
    df.sort_values(["student_id", "skill_id", "start_ts_ns", "problem_log_id"], kind="mergesort", inplace=True)
    df.reset_index(drop=True, inplace=True)

    stu = df["student_id"].to_numpy()
    sk = df["skill_id"].to_numpy()
    ts_ns = df["start_ts_ns"].to_numpy()
    same_seq = (stu[1:] == stu[:-1]) & (sk[1:] == sk[:-1])

    # Compute student_interaction_index (1..L within each (student_id, skill_id)) and delta_days
    seq_idx = np.ones(len(df), dtype=np.int32)
    for i in range(1, len(df)):
        if same_seq[i - 1]:
            seq_idx[i] = seq_idx[i - 1] + 1

    delta_days = np.zeros(len(df), dtype=np.float64)
    delta_days[1:] = np.where(same_seq, (ts_ns[1:] - ts_ns[:-1]) / (86400.0 * 1e9), 0.0)

    df["student_interaction_index"] = seq_idx
    df["delta_days"] = np.round(delta_days, 6)
    df["label_observed"] = True

    processed_path = DATA_OUT / "processed_observations.parquet"
    df.to_parquet(processed_path, index=False)

    n_sequences = int(np.sum(~same_seq) + 1) if len(df) > 0 else 0
    unique_students = np.sort(df["student_id"].unique())
    unique_skills = np.sort(df["skill_id"].unique())

    prep_manifest = {
        "created_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source_csv": str(CSV_PATH.relative_to(REPO_ROOT)).replace("\\", "/"),
        "source_sha256_verified": actual_sha256,
        "processed_parquet": str(processed_path.relative_to(REPO_ROOT)).replace("\\", "/"),
        "filtering_counts": {
            "raw_rows": raw_rows,
            "dropped_missing_user_id": dropped_missing_user,
            "dropped_missing_skill_id": dropped_missing_skill,
            "dropped_invalid_correct": dropped_invalid_correct,
            "dropped_fractional_correct": dropped_fractional_correct,
            "dropped_invalid_start_time": dropped_invalid_start_time,
            "dropped_duplicates": dropped_duplicates,
            "final_valid_rows": int(len(df)),
        },
        "end_before_start_policy": {
            "count_in_kept_rows": end_before_start_on_kept,
            "policy": "Kept using valid start_time; end_time is not used in delta_days calculation.",
        },
        "tie_breaker_policy": "Sorted deterministically by (student_id, skill_id, start_ts_ns, problem_log_id).",
        "summary": {
            "unique_students": int(len(unique_students)),
            "unique_skills": int(len(unique_skills)),
            "total_sequences": n_sequences,
            "correct_1": int((df["correct"] == 1).sum()),
            "correct_0": int((df["correct"] == 0).sum()),
            "positive_rate": round(float(df["correct"].mean()), 6),
        },
    }
    (DATA_OUT / "preprocessing_manifest.json").write_text(json.dumps(prep_manifest, indent=2, ensure_ascii=False), encoding="utf-8")

    # Phase 7.4.2: Student-grouped split 70 / 15 / 15 with seed=42
    rng = np.random.default_rng(SEED)
    perm = rng.permutation(unique_students)
    n_stu = len(perm)
    n_train = int(round(0.70 * n_stu))
    n_val = int(round(0.15 * n_stu))

    train_students = set(int(x) for x in perm[:n_train])
    val_students = set(int(x) for x in perm[n_train : n_train + n_val])
    test_students = set(int(x) for x in perm[n_train + n_val :])

    assert train_students.isdisjoint(val_students)
    assert train_students.isdisjoint(test_students)
    assert val_students.isdisjoint(test_students)
    assert len(train_students) + len(val_students) + len(test_students) == n_stu

    splits = {
        "train": df[df["student_id"].isin(train_students)].copy(),
        "validation": df[df["student_id"].isin(val_students)].copy(),
        "test": df[df["student_id"].isin(test_students)].copy(),
    }

    split_stats: dict[str, Any] = {}
    for name, sdf in splits.items():
        out_p = DATA_OUT / name / f"{name}.parquet"
        sdf.to_parquet(out_p, index=False)
        s_stu = sdf["student_id"].to_numpy()
        s_sk = sdf["skill_id"].to_numpy()
        s_same = (s_stu[1:] == s_stu[:-1]) & (s_sk[1:] == s_sk[:-1])
        n_seq = int(np.sum(~s_same) + 1) if len(sdf) > 0 else 0
        split_stats[name] = {
            "parquet": str(out_p.relative_to(REPO_ROOT)).replace("\\", "/"),
            "students": int(sdf["student_id"].nunique()),
            "sequences": n_seq,
            "observations": int(len(sdf)),
            "unique_skills": int(sdf["skill_id"].nunique()),
            "positive_rate": round(float(sdf["correct"].mean()), 6),
            "gaps_ge_1d": int((sdf["delta_days"] >= 1.0).sum()),
        }

    split_manifest = {
        "created_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "seed": SEED,
        "ratios": {"train": 0.70, "validation": 0.15, "test": 0.15},
        "total_students": n_stu,
        "splits": split_stats,
    }
    split_validation = {
        "train_val_disjoint": train_students.isdisjoint(val_students),
        "train_test_disjoint": train_students.isdisjoint(test_students),
        "val_test_disjoint": val_students.isdisjoint(test_students),
        "total_students_preserved": sum(split_stats[k]["students"] for k in splits) == n_stu,
        "total_observations_preserved": sum(split_stats[k]["observations"] for k in splits) == len(df),
    }

    (DATA_OUT / "split_manifest.json").write_text(json.dumps(split_manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    (DATA_OUT / "split_validation.json").write_text(json.dumps(split_validation, indent=2, ensure_ascii=False), encoding="utf-8")

    print("PREPROCESSING SUMMARY:", json.dumps(prep_manifest["filtering_counts"]))
    print("SPLIT STATS:", json.dumps(split_stats))
    print("SPLIT VALIDATION:", json.dumps(split_validation))


if __name__ == "__main__":
    main()
