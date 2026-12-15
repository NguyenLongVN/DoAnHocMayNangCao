# BÁO CÁO PHASE 7.4.3 — BASELINE & BKT4 (`P(F)=0`) BENCHMARK

**Script:** [phase7_4_3_baseline_bkt4_benchmark.py](file:///E:/nam4\DA-hocmay/experiments/phase7/scripts/phase7_4_3_baseline_bkt4_benchmark.py)  
**Artifacts:** [benchmark_results.json](file:///E:/nam4\DA-hocmay/experiments/phase7/results/phase7_4/baseline_bkt4/benchmark_results.json), [benchmark_comparison.csv](file:///E:/nam4\DA-hocmay/experiments/phase7/results/phase7_4/baseline_bkt4/benchmark_comparison.csv), [bkt4_config.json](file:///E:/nam4\DA-hocmay/experiments/phase7/results/phase7_4/baseline_bkt4/bkt4_config.json)  
**Thời gian chạy:** `161.69s` | **Seed:** `42` (`5` initializations)

## 1. Kết quả tổng thể trên Validation & Test

| Mô hình | Split | `P(L0)` | `P(T)` | `P(G)` | `P(S)` | `P(F)` | NLL ↓ | Brier ↓ | Accuracy ↑ | F1 ↑ | ROC-AUC ↑ | ECE ↓ |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Baseline (Prod Ref)** | Val | 0.2500 | 0.1500 | 0.2500 | 0.1000 | 0.0300 | 0.623670 | 0.216462 | 0.641169 | 0.725157 | 0.650068 | 0.112067 |
| **Baseline (Prod Ref)** | Test | 0.2500 | 0.1500 | 0.2500 | 0.1000 | 0.0300 | 0.621353 | 0.215556 | 0.642136 | 0.727249 | 0.650382 | 0.111949 |
| **BKT4 EM (Selected)** | Val | 0.633981 | 0.056045 | 0.402710 | 0.174613 | 0.0000 | **0.581428** | **0.197384** | **0.710776** | **0.818030** | **0.657162** | **0.020576** |
| **BKT4 EM (Selected)** | Test | 0.633981 | 0.056045 | 0.402710 | 0.174613 | 0.0000 | **0.578602** | **0.196140** | **0.713104** | **0.820042** | **0.658000** | **0.017941** |

*(Lưu ý khoa học: `BKT4` với `P(F)=0` làm `P(T)` bị nén xuống `0.0560` và `P(S)` phồng lên `0.1746` vì không mô hình hóa được sự suy giảm sau khoảng nghỉ dài.)*

## 2. Kết quả đa hạt giống (`5/5` hội tụ, `0` suy biến)

| `init_index` | Vòng lặp | Hội tụ | Train LL | Val NLL | `P(L0)` | `P(T)` | `P(G)` | `P(S)` |
|---:|---:|:---:|---:|---:|---:|---:|---:|---:|
| 0 | 85 | Có | -1,102,017.21 | 0.581428 | 0.633993 | 0.056046 | 0.402702 | 0.174616 |
| 1 | 111 | Có | -1,102,017.21 | 0.581428 | 0.633993 | 0.056046 | 0.402702 | 0.174616 |
| **2 (Chọn)** | **76** | **Có** | **-1,102,017.21** | **0.581428** | **0.633981** | **0.056045** | **0.402710** | **0.174613** |
| 3 | 106 | Có | -1,102,017.21 | 0.581428 | 0.633994 | 0.056046 | 0.402702 | 0.174617 |
| 4 | 111 | Có | -1,102,017.21 | 0.581428 | 0.633994 | 0.056046 | 0.402702 | 0.174617 |

- Độ lệch chuẩn giữa 5 seeds: `std(p_l0) = 5e-6`, `std(p_t) = 0.0`, `std(p_g) = 3e-6`, `std(p_s) = 1e-6`, `std(val_nll) = 0.0`.

## 3. Phân tích nhóm khoảng nghỉ trên Test (`test_gap_subgroups`)

| Nhóm gap | Số obs | `positive_rate` | Baseline NLL / AUC / ECE | BKT4 NLL / AUC / ECE |
|---|---:|---:|---|---|
| `< 1 ngày` (follow-up) | `290,603` | `0.716679` | `0.5794` / `0.6674` / `0.0816` | `0.5559` / `0.6727` / `0.0285` |
| `1–3 ngày` | `6,052` | `0.657964` | `0.6576` / `0.6164` / `0.1084` | `0.6210` / `0.6406` / `0.0399` |
| `3–7 ngày` | `9,803` | `0.663878` | `0.6304` / `0.6231` / `0.0745` | `0.6120` / `0.6611` / `0.0592` |
| `7–14 ngày` | `12,292` | `0.679629` | `0.6144` / `0.6291` / `0.0779` | `0.5909` / `0.6753` / `0.0558` |
| `>= 14 ngày` | `28,780` | `0.689055` | `0.7814` / `0.5590` / `0.2665` | `0.5982` / `0.6450` / `0.0537` |
