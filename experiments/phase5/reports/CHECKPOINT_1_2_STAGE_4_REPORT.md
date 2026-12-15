# BÁO CÁO PHASE 5 – CHECKPOINT 1.2 / STAGE 4
## Thí nghiệm Huấn luyện BKT 4 Tham số (EM) trên Timeline A/B — ASSISTments 2015

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 5 – BKT Research & Optimization  
**Checkpoint:** 1.2 — **Stage:** 4 (`BKT Training Experiments trên Timeline A/B`)  
**Ngày thực hiện:** 2026-12-09  
**Chế độ:** Nghiên cứu & Huấn luyện ngoại tuyến (`Offline Research / Training / Experiment Only`)  
**Production changes:** **KHÔNG THAY ĐỔI TUYỆT ĐỐI** (`production_parameters_unchanged = true`)  
**Verdict:** **`PASS WITH LIMITATIONS`** *(Mọi mục tiêu thí nghiệm, kiểm thử và đối chiếu Stage 4 đều đạt; có 3 giới hạn được ghi nhận trung thực ở Mục 19, trong đó có việc ghi nhận `process_peak_rss_mb = 0.0` do hàm đo RSS trên Windows trả về 0)*

---

## 1. Mục tiêu Stage 4

Thực hiện chuỗi thí nghiệm huấn luyện và đánh giá mô hình **Bayesian Knowledge Tracing (BKT) 4 tham số** (`P(L0)`, `P(T)`, `P(G)`, `P(S)`) bằng thuật toán **Expectation-Maximization (EM)** trên dữ liệu thực tế **ASSISTments 2015** (`Timeline A` và `Timeline B` từ Stage 2), đáp ứng các mục tiêu:

1. Chạy huấn luyện EM đa điểm khởi tạo (`5` initializations/thí nghiệm) trên tập `Train` cho ba phương án:
   - **Experiment A:** Huấn luyện trên `Timeline A` (toàn bộ tương tác được gán nhãn nhị phân theo ngưỡng `raw_score >= 0.70`).
   - **Experiment B1:** Huấn luyện trên `Timeline B` (fractional là `label_observed=False, correct=None`) với `missing_label_transition = "learn"`.
   - **Experiment B2:** Huấn luyện trên `Timeline B` với `missing_label_transition = "no_learn"`.
2. Chọn mô hình đại diện theo chỉ số **Validation NLL thấp nhất** trên tập chung `common_binary_subset` (`100.134` tương tác nhị phân) — tuyệt đối không dùng tập `Test` để chọn mô hình hay tinh chỉnh tham số.
3. Đánh giá một lần duy nhất trên tập `Test` (`99.094` tương tác nhị phân `common_binary_subset`, kèm đánh giá phụ trên `102.838` dòng của `A` và `3.744` dòng fractional).
4. Đối chiếu trực tiếp **Baseline (offline `P(F)=0.0`) vs Experiment A vs Experiment B1 vs Experiment B2**, phân tích sai lệch tham số do ép ngưỡng fractional `>= 0.70`, hiệu năng thực thi EM vector hóa, và độ ổn định từng kỹ năng (`skill_id`).
5. Bảo toàn tuyệt đối mã nguồn và tham số production, giữ repo sạch và **dừng hoàn toàn sau Stage 4** để chờ phê duyệt trước Stage 5.

---

## 2. Xác nhận đầu vào từ Stage 2 và Stage 3

Toàn bộ đầu vào đã được xác minh tính toàn vẹn bằng mã băm SHA-256 (`experiments/phase5/outputs/checkpoint_1_2/stage_4/metadata/input_hashes.json`) và đối chiếu khớp hoàn toàn với báo cáo Stage 2/Stage 3:

| Tập dữ liệu / Tệp đầu vào | Đường dẫn | Số dòng | Số học sinh | Tương tác không nhãn (Timeline B) | SHA-256 (8 ký tự đầu) |
|---|---|---:|---:|---:|---|
| Raw CSV ASSISTments 2015 | `datasets/phase5/assistments/2015_100_skill_builders_main_problems.csv` | 708.631 | 19.917 *(Stage 1)* | — | `75e1f461` |
| Split metadata | `experiments/phase5/outputs/assistments/split_metadata/split_students.json` | — | 19.350 *(đủ điều kiện)* | — | `81d4aadf` |
| Timeline A — Train | `experiments/phase5/outputs/checkpoint_1_2/timeline_a/train.parquet` | 501.392 | 13.545 | 0 | `63644ae8` |
| Timeline B — Train | `experiments/phase5/outputs/checkpoint_1_2/timeline_b/train.parquet` | 501.392 | 13.545 | 17.309 | `afc069ef` |
| Timeline A — Validation | `experiments/phase5/outputs/checkpoint_1_2/timeline_a/val.parquet` | 103.724 | 2.902 | 0 | `71412769` |
| Timeline B — Validation | `experiments/phase5/outputs/checkpoint_1_2/timeline_b/val.parquet` | 103.724 | 2.902 | 3.590 | `cc2ecb69` |
| Timeline A — Test | `experiments/phase5/outputs/checkpoint_1_2/timeline_a/test.parquet` | 102.838 | 2.903 | 0 | `014b0276` |
| Timeline B — Test | `experiments/phase5/outputs/checkpoint_1_2/timeline_b/test.parquet` | 102.838 | 2.903 | 3.744 | `8a675cd4` |

- Tổng tương tác đưa vào quy trình A/B: `501.392 + 103.724 + 102.838 = 707.954` tương tác, phân thành:
  - **Train:** `87.754` chuỗi `(student_id, skill_id)`.
  - **Validation:** `18.328` chuỗi (`100.134` dòng nhị phân gốc `common_binary_subset` + `3.590` dòng fractional).
  - **Test:** `18.277` chuỗi (`99.094` dòng nhị phân gốc `common_binary_subset` + `3.744` dòng fractional).
- Tổng số tương tác fractional toàn phần A/B: `17.309 + 3.590 + 3.744 = 24.643` dòng (`~3,48%`).
- `Timeline A` và `Timeline B` khớp `100%` về học sinh, kỹ năng, `student_interaction_index` và nhãn nhị phân gốc (`binary_eq = True` trên cả 3 tập).

---

## 3. Các file đã tạo / chỉnh sửa ở Stage 4

Toàn bộ tệp mới chỉ nằm trong vùng nghiên cứu ngoại tuyến `experiments/phase5/`:

### Tệp mới tạo
1. **Mô-đun BKT vector hóa và đánh giá:**
   - `experiments/phase5/bkt/batched_em.py` (`PackedSequences`, `pack_dataframe_for_bkt`, `batched_forward_backward`, `fit_batched_bkt_em_single`, `fit_batched_bkt_em_multiseed`)
   - `experiments/phase5/bkt/evaluation.py` (`predict_pre_observation_probs`, `compute_binary_metrics`)
2. **Cấu hình & script thực nghiệm:**
   - `experiments/phase5/configs/checkpoint_1_2_stage_4.yaml`
   - `experiments/phase5/scripts/run_checkpoint_1_2_stage_4.py`
3. **Bộ kiểm thử Stage 4:**
   - `experiments/phase5/tests/test_batched_em_and_evaluation.py`
4. **Kết quả đầu ra JSON tại `experiments/phase5/outputs/checkpoint_1_2/stage_4/`:**
   - `config/experiment_config.json`
   - `training/experiment_{a,b1,b2}/{initialization_results,selected_parameters,convergence_history}.json`
   - `validation/{validation_metrics,parameter_comparison,skill_diagnostics}.json`
   - `test/{test_metrics,final_comparison}.json`
   - `diagnostics/{training_performance,convergence_diagnostics,fractional_impact,reproducibility}.json`
   - `metadata/{input_hashes,run_metadata}.json`
5. **Báo cáo Stage 4:**
   - `experiments/phase5/reports/CHECKPOINT_1_2_STAGE_4_REPORT.md`

### Tệp chỉnh sửa
- **Không chỉnh sửa** bất kỳ tệp nào thuộc `src/ai-service/`, `src/api/`, `src/web/`, `datasets/`, database schema, Stage 1, Stage 2 hay Stage 3.

---

## 4. Thiết kế thí nghiệm (Baseline vs A vs B1 vs B2)

Bốn cấu hình mô hình được đặt trên cùng một hệ quy chiếu công bằng:

| Cấu hình | Bộ dữ liệu Train | Xử lý fractional trong chuỗi | Cập nhật sau `missing` | `P(F)` | Khởi tạo EM |
|---|---|---|---|---:|---|
| **Baseline (offline)** | Tham số cố định từ production | Chạy trên cả A / B1 / B2 khi đối chiếu | Theo từng timeline | 0.0 | Không huấn luyện (`L0=0.25, T=0.15, G=0.25, S=0.10`) |
| **Experiment A** | `Timeline A` | Ép thành nhị phân: `raw_score >= 0.70 -> 1`, `< 0.70 -> 0` | Không có missing | 0.0 | 5 điểm khởi tạo cố định (`seed=42`) |
| **Experiment B1** | `Timeline B` | Giữ vị trí trong chuỗi, `label_observed=False, correct=None` | `"learn"` (áp dụng `P(T)`) | 0.0 | 5 điểm khởi tạo cố định (`seed=42`) |
| **Experiment B2** | `Timeline B` | Giữ vị trí trong chuỗi, `label_observed=False, correct=None` | `"no_learn"` (giữ nguyên trạng thái) | 0.0 | 5 điểm khởi tạo cố định (`seed=42`) |

### Năm điểm khởi tạo EM cố định (`seed = 42`)

| `init_index` | `P(L0)` | `P(T)` | `P(G)` | `P(S)` |
|---:|---:|---:|---:|---:|
| `0` | 0.300000 | 0.200000 | 0.200000 | 0.100000 |
| `1` | 0.521155 | 0.247495 | 0.333337 | 0.253158 |
| `2` | 0.133681 | 0.489030 | 0.301176 | 0.281541 |
| `3` | 0.153025 | 0.252674 | 0.172363 | 0.326565 |
| `4` | 0.447003 | 0.420243 | 0.196327 | 0.102716 |

Cài đặt chung: `max_iterations = 150`, `tolerance = 1e-6`, `eps = 1e-6`, `ll_drop_tolerance = 1e-7`, `boundary_warning_threshold = 1e-4`.

---

## 5. Khẳng định giữ nguyên Baseline Production (`P(F) = 0.0` cho đối chiếu offline)

- Theo quyết định đã khóa tại Checkpoint 1, toàn bộ hệ thống production trong `src/ai-service/` vẫn giữ nguyên bộ tham số gốc: `P(L0)=0.25`, `P(T)=0.15`, `P(G)=0.25`, `P(S)=0.10`, `P(F)=0.03`, ngưỡng `0.70`.
- Do bộ dữ liệu **ASSISTments 2015 Skill Builders** chỉ chứa thứ tự tuần tự và **không có timestamps**, mọi đánh giá trên tập này bắt buộc cố định `P(F) = 0.0` cho cả Baseline lẫn `A/B1/B2`.
- Kết quả Stage 4 chỉ nhằm nghiên cứu độ nhạy nhãn và khả năng ước lượng BKT 4 tham số; việc nghiên cứu quên (`P(F)`) bằng dữ liệu tổng hợp có ground truth và đối chiếu hành vi thời gian thực thuộc các bước tiếp theo (Stage 5 / Checkpoint tiếp theo).

---

## 6. Triển khai kỹ thuật & Tối ưu hiệu năng EM trên 501k dòng

Ở quy mô `501.392` tương tác / `87.754` chuỗi (nhân với 15 lần chạy EM = 3 thí nghiệm × 5 seeds, cộng thêm chẩn đoán 100 kỹ năng), vòng lặp Python thuần từng chuỗi ở Stage 3 tốn chi phí lớn cho phân bổ dict/list và hàm Python từng bước. Do đó ở Stage 4, chúng tôi đã xây dựng mô-đun **`experiments/phase5/bkt/batched_em.py`**:

1. **Vector hóa theo bước thời gian (Bucketed/Masked Batched Forward-Backward):**
   - Hàm `pack_dataframe_for_bkt` đóng gói toàn bộ `N` chuỗi thành mảng NumPy `float64` dày đặc theo `max_len` của từng bucket, kèm mặt nạ `valid_mask`, `observed_mask` (`label_observed`) và `obs_values` (`0/1`).
   - Tại mỗi bước thời gian `t = 0 .. max_len-1`, Forward (`alpha`) và Backward (`beta`) với chuẩn hóa hằng số tỷ lệ `c_t` cập nhật đồng thời cho hàng chục nghìn chuỗi bằng phép toán mảng NumPy (`N` phần tử mỗi vector), tái hiện chính xác **từng bit/sai số dấu phẩy động `< 1e-12`** công thức Stage 3.
2. **Đo thời gian thực tế (`training_performance.json`):**
   - Nạp 6 tệp Parquet: `0.1833 s`.
   - Đóng gói chuỗi `Train`/`Val`/`Test`: `0.6675 s`.
   - Huấn luyện EM 5 seeds cho **Experiment A** (`491` vòng lặp): `32.32 s` (E-step: `32.29 s`, M-step: `0.0043 s`).
   - Huấn luyện EM 5 seeds cho **Experiment B1** (`555` vòng lặp): `34.88 s` (E-step: `34.84 s`, M-step: `0.0048 s`).
   - Huấn luyện EM 5 seeds cho **Experiment B2** (`540` vòng lặp): `33.48 s` (E-step: `33.44 s`, M-step: `0.0047 s`).
   - Đánh giá Val/Test đầy đủ: `0.7656 s`.
   - Chẩn đoán 100 kỹ năng (`98` kỹ năng × 3 seeds × 2 nhánh `A`/`B1`): `211.09 s`.
   - **Tổng thời gian toàn pipeline Stage 4:** `320.85 s` (~5 phút 21 giây), không có bất kỳ lỗi tràn bộ nhớ hay tối ưu hóa xấp xỉ nào.

---

## 7. Đảm bảo không rò rỉ dữ liệu & không rò rỉ nhãn tương lai

1. **Tách biệt hoàn toàn theo học sinh:** Tập `Train` (`13.545` HS), `Validation` (`2.902` HS), `Test` (`2.903` HS) hoàn toàn rời nhau (`disjoint student_id`, kế thừa từ Checkpoint 1.1 và Stage 2). Không có học sinh nào xuất hiện ở hai tập.
2. **Dự đoán tiền quan sát (Pre-observation Filtering Only):**
   - Trong `evaluation.py` (`predict_pre_observation_probs`), tại vị trí tương tác `t` của chuỗi, xác suất dự đoán đúng $\hat{p}_t = P(y_t = 1 \mid y_{0:t-1})$ chỉ được suy từ niềm tin tiền nghiệm trước quan sát $P(L_t^{\text{prior}})$:
     $$\hat{p}_t = P(L_t^{\text{prior}})(1 - P(S)) + (1 - P(L_t^{\text{prior}}))P(G)$$
   - Sau khi tính $\hat{p}_t$, mô hình mới cập nhật hậu nghiệm theo $y_t$ (nếu `label_observed=True`) rồi thực hiện chuyển trạng thái $P(T)$ sang bước `t+1`.
   - Test tự động `test_zero_future_label_leakage` trong `test_batched_em_and_evaluation.py` kiểm chứng trực tiếp rằng việc thay đổi nhãn tương lai ở `t > k` hoàn toàn không làm thay đổi dù chỉ `1e-15` xác suất dự đoán tại `k`.
3. **Kỷ luật chọn mô hình và đánh giá:**
   - Mọi so sánh chọn `init_index` đều chỉ dùng Validation `common_binary_subset` NLL.
   - Tập `Test` (`99.094` dòng nhị phân gốc) chỉ được chấm đúng một lần trên bộ tham số đã khóa.

---

## 8. Kết quả huấn luyện EM trên Train — Experiment A

Tất cả `5/5` lần khởi tạo của **Experiment A** hội tụ sạch (`converged=True`, `0` nghiệm suy biến `P(G)+P(S)>=1`, `0` lần vi phạm đơn điệu Log-Likelihood):

| `init_index` | Vòng lặp | Hội tụ | Train Log-Likelihood | Validation NLL | `P(L0)` | `P(T)` | `P(G)` | `P(S)` |
|---:|---:|:---:|---:|---:|---:|---:|---:|---:|
| `0` | 123 | Có | -289.789,1136 | 0.557827 | 0.683631 | 0.154735 | 0.356666 | 0.162424 |
| `1` | 95 | Có | -289.789,1136 | 0.557827 | 0.683658 | 0.154738 | 0.356647 | 0.162432 |
| `2` | 125 | Có | -289.789,1136 | 0.557827 | 0.683631 | 0.154735 | 0.356666 | 0.162424 |
| `3` | 105 | Có | -289.789,1136 | 0.557827 | 0.683631 | 0.154735 | 0.356666 | 0.162424 |
| **`4` (Chọn)** | **43** | **Có** | **-289.789,1136** | **0.557827** | **0.683646** | **0.154739** | **0.356652** | **0.162429** |

- Độ phân tán cực đại (`max - min`) trên cả 5 seeds của Experiment A: `P(L0) = 2.66e-5`, `P(T) = 4.09e-6`, `P(G) = 1.96e-5`, `P(S) = 8.21e-6`.
- Tổng `P(G) + P(S) = 0.519081 < 1.0`. `init_index = 4` vừa có Train LL cao nhất vừa đạt Validation NLL thấp nhất (`0.557827`).

---

## 9. Kết quả huấn luyện EM trên Train — Experiment B1 & Experiment B2

### 9.1. Experiment B1 (`Timeline B`, `missing_label_transition = "learn"`)

| `init_index` | Vòng lặp | Hội tụ | Train Log-Likelihood | Validation NLL | `P(L0)` | `P(T)` | `P(G)` | `P(S)` |
|---:|---:|:---:|---:|---:|---:|---:|---:|---:|
| `0` | 113 | Có | -266.585,1053 | 0.552628 | 0.682082 | 0.148861 | 0.384347 | 0.133021 |
| **`1` (Chọn)** | **117** | **Có** | **-266.585,1053** | **0.552628** | **0.682109** | **0.148864** | **0.384326** | **0.133030** |
| `2` | 113 | Có | -266.585,1053 | 0.552628 | 0.682082 | 0.148861 | 0.384347 | 0.133021 |
| `3` | 95 | Có | -266.585,1053 | 0.552628 | 0.682109 | 0.148864 | 0.384326 | 0.133030 |
| `4` | 117 | Có | -266.585,1053 | 0.552628 | 0.682109 | 0.148864 | 0.384326 | 0.133029 |

- Độ phân tán cực đại trên cả 5 seeds của Experiment B1: `P(L0) = 2.67e-5`, `P(T) = 3.61e-6`, `P(G) = 2.14e-5`, `P(S) = 8.43e-6`.
- Tổng `P(G) + P(S) = 0.517355 < 1.0`. Lưu ý kỹ thuật: `init_index = 1` thắng `init_index = 0` về Validation NLL ở chữ số thập phân sâu (`val_and_train_agree_on_best_init = False`), tuy nhiên chênh lệch tham số giữa chúng chỉ cỡ `~2.7e-5` vì cả 5 seed đều hội tụ về cùng một điểm cực đại toàn cục.

### 9.2. Experiment B2 (`Timeline B`, `missing_label_transition = "no_learn"`)

| `init_index` | Vòng lặp | Hội tụ | Train Log-Likelihood | Validation NLL | `P(L0)` | `P(T)` | `P(G)` | `P(S)` |
|---:|---:|:---:|---:|---:|---:|---:|---:|---:|
| `0` | 114 | Có | -266.751,9413 | 0.552954 | 0.689742 | 0.149525 | 0.383217 | 0.134164 |
| `1` | 115 | Có | -266.751,9413 | 0.552954 | 0.689768 | 0.149528 | 0.383196 | 0.134172 |
| `2` | 110 | Có | -266.751,9413 | 0.552954 | 0.689742 | 0.149525 | 0.383217 | 0.134164 |
| `3` | 87 | Có | -266.751,9413 | 0.552954 | 0.689768 | 0.149528 | 0.383196 | 0.134172 |
| **`4` (Chọn)** | **114** | **Có** | **-266.751,9413** | **0.552954** | **0.689768** | **0.149529** | **0.383196** | **0.134172** |

- Độ phân tán cực đại trên cả 5 seeds của Experiment B2: `P(L0) = 2.62e-5`, `P(T) = 3.44e-6`, `P(G) = 2.12e-5`, `P(S) = 8.36e-6`.
- Tổng `P(G) + P(S) = 0.517368 < 1.0`.
- Lưu ý: Không được so sánh trực tiếp `Train Log-Likelihood` giữa A (`-289.789`) và B1/B2 (`-266.585` / `-266.752`), vì A tính tổng trên `501.392` nhãn quan sát còn B1/B2 tính trên `484.083` nhãn quan sát (`17.309` dòng bị che nhãn). Trong khi đó `B1` cao hơn `B2` `+166,84` đơn vị Log-Likelihood trên đúng cùng `484.083` nhãn quan sát — chứng tỏ cho phép chuyển trạng thái học `P(T)` qua các tương tác fractional tốt hơn giả định đóng băng hoàn toàn.

---

## 10. Chẩn đoán hội tụ & ổn định tham số

Từ `diagnostics/convergence_diagnostics.json`:

| Tiêu chí chẩn đoán | Experiment A | Experiment B1 | Experiment B2 |
|---|---:|---:|---:|
| Số seed hợp lệ (`P(G)+P(S) < 1`) | 5 / 5 | 5 / 5 | 5 / 5 |
| Số seed suy biến | 0 | 0 | 0 |
| Số seed hội tụ (`tol=1e-6`) | 5 / 5 | 5 / 5 | 5 / 5 |
| Số bước vi phạm đơn điệu LL | 0 | 0 | 0 |
| Max spread `P(L0)` | 2.66e-5 | 2.67e-5 | 2.62e-5 |
| Max spread `P(T)` | 4.09e-6 | 3.61e-6 | 3.44e-6 |
| Max spread `P(G)` | 1.96e-5 | 2.14e-5 | 2.12e-5 |
| Max spread `P(S)` | 8.21e-6 | 8.43e-6 | 8.36e-6 |

Tất cả `15/15` lần chạy huấn luyện toàn cục đạt tính đơn điệu tuyệt đối của EM (`0` lần sụt giảm Log-Likelihood vượt ngưỡng `1e-7`) và đồng quy về một miền cực trị duy nhất bất chấp 5 điểm khởi tạo rất phân tán.

---

## 11. Kết quả trên Validation & Chọn mô hình

Đánh giá công bằng trên đúng cùng tập `common_binary_subset` của Validation (`n = 100.134`, tỷ lệ dương thực tế `positive_rate = 0.727146`):

| Mô hình (Validation) | Predictive LL | NLL ↓ | Brier ↓ | Accuracy ↑ | F1 ↑ | ROC-AUC ↑ | ECE ↓ |
|---|---:|---:|---:|---:|---:|---:|---:|
| `Baseline (on A)` | -61.322,49 | 0.612404 | 0.211781 | 0.642189 | 0.733068 | 0.642212 | 0.127083 |
| `Baseline (on B1)` | -60.511,62 | 0.604306 | 0.208144 | 0.649250 | 0.740954 | 0.647899 | 0.117387 |
| `Baseline (on B2)` | -60.741,15 | 0.606599 | 0.209206 | 0.647952 | 0.739318 | 0.646410 | 0.121298 |
| `EM Experiment A` | -55.857,46 | 0.557827 | 0.186846 | 0.731530 | 0.839624 | 0.652019 | 0.021651 |
| **`EM Experiment B1`** | **-55.336,82** | **0.552628** | **0.184884** | **0.733617** | **0.841620** | **0.661141** | 0.007431 |
| `EM Experiment B2` | -55.369,49 | 0.552954 | 0.185017 | 0.733387 | 0.841370 | 0.659768 | **0.007257** |

- **Quyết định chọn mô hình trên Validation:** Theo quy tắc đã khóa, **`EM Experiment B1`** đạt **NLL thấp nhất (`0.552628`)**, đồng thời dẫn đầu về Brier Score (`0.184884`), Accuracy (`0.733617`), F1 (`0.841620`) và ROC-AUC (`0.661141`).
- Cả hai mô hình giữ nguyên fractional ở dạng `unlabeled` (`B1` và `B2`) đều vượt trội đáng kể so với `A` về NLL (`-0.00520`), ROC-AUC (`+0.00912`) và hiệu chuẩn ECE (`0.00743` so với `0.02165`, tức giảm gần 3 lần sai số hiệu chuẩn).

---

## 12. Đánh giá cuối cùng trên Test (1 lần duy nhất)

### 12.1. Bảng so sánh trực tiếp trên `common_binary_subset` của Test (`n = 99.094`, `positive_rate = 0.731689`)

| Mô hình (Test) | Predictive LL | NLL ↓ | Brier ↓ | Accuracy ↑ | Precision | Recall | F1 ↑ | ROC-AUC ↑ | ECE ↓ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `Baseline (on A)` | -60.476,88 | 0.610298 | 0.210991 | 0.641391 | 0.804591 | 0.673448 | 0.733201 | 0.642342 | 0.127783 |
| `Baseline (on B1)` | -59.618,42 | 0.601635 | 0.207074 | 0.649535 | 0.803825 | 0.689226 | 0.742127 | 0.648024 | 0.117304 |
| `Baseline (on B2)` | -59.854,44 | 0.604017 | 0.208183 | 0.648072 | 0.804210 | 0.686040 | 0.740440 | 0.646760 | 0.121283 |
| `EM Experiment A` | -54.859,36 | 0.553609 | 0.184936 | 0.736190 | 0.746943 | 0.967092 | 0.842880 | 0.653020 | 0.025597 |
| **`EM Experiment B1`** | **-54.269,98** | **0.547662** | **0.182682** | **0.738289** | 0.746007 | **0.973906** | **0.844857** | **0.662612** | 0.007369 |
| `EM Experiment B2` | -54.301,00 | 0.547975 | 0.182812 | 0.738117 | **0.746226** | 0.972968 | 0.844645 | 0.661353 | **0.006492** |

### 12.2. Đánh giá mở rộng trên nhánh A (toàn tập và riêng fractional)

| Tập đánh giá trên Test | Mô hình | Số dòng | Positive rate | NLL ↓ | Brier ↓ | Accuracy ↑ | ROC-AUC ↑ | ECE ↓ |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `native_all_labeled` (A toàn tập) | `Baseline (on A)` | 102.838 | 0.705216 | 0.622930 | 0.216136 | 0.635825 | 0.638095 | 0.117098 |
| `native_all_labeled` (A toàn tập) | `EM Experiment A` | 102.838 | 0.705216 | 0.577064 | 0.195483 | 0.712285 | 0.648536 | 0.015806 |
| `fractional_only` (`raw < 1 & > 0`) | `Baseline (on A)` | 3.744 | 0.004541 | 0.957257 | 0.352328 | 0.488515 | 0.595685 | 0.561337 |
| `fractional_only` (`raw < 1 & > 0`) | `EM Experiment A` | 3.744 | 0.004541 | **1.197838** | **0.474637** | **0.079594** | 0.633833 | **0.677530** |

**Phát hiện nghiêm trọng ở bảng 12.2:** Khi ép `3.744` dòng fractional trên Test qua ngưỡng `>= 0.70`, chỉ có **0,454%** (`17` dòng) trở thành nhãn `1`, còn lại **99,546%** bị gắn nhãn `0` (từ những bài tập có điểm gợi ý/nhiều lần thử). Hậu quả là `EM Experiment A` dự đoán sai gần như toàn bộ phân nhóm này (`Accuracy = 7.96%`, `NLL = 1.198`, `ECE = 0.678`).

### 12.3. Độ hiệu chuẩn chi tiết theo bin xác suất trên Test (`common_binary_subset`)

| Bin xác suất dự đoán | `EM Experiment A` (`n`, `pred` vs `emp`) | `EM Experiment B1` (`n`, `pred` vs `emp`) | `EM Experiment B2` (`n`, `pred` vs `emp`) |
|---|---|---|---|
| `[0.4, 0.5]` | `n=5.218`: `0.4682` vs `0.4573` | `n=4.438`: `0.4824` vs `0.4263` | `n=4.557`: `0.4820` vs `0.4301` |
| `[0.5, 0.6]` | `n=13.993`: `0.5561` vs `0.5939` | `n=12.484`: `0.5602` vs `0.5678` | `n=12.797`: `0.5624` vs `0.5719` |
| `[0.6, 0.7]` | `n=29.623`: `0.6782` vs `0.6855` | `n=8.556`: `0.6516` vs `0.6698` | `n=8.463`: `0.6544` vs `0.6708` |
| **`[0.7, 0.8]`** | **`n=25.499`: `0.7635` vs `0.8062` (lệch `-0.0427`)** | **`n=44.622`: `0.7482` vs `0.7450` (lệch `+0.0032`)** | **`n=45.690`: `0.7507` vs `0.7487` (lệch `+0.0020`)** |
| `[0.8, 0.9]` | `n=24.761`: `0.8199` vs `0.8460` | `n=28.994`: `0.8436` vs `0.8467` | `n=27.587`: `0.8442` vs `0.8462` |

Trên vùng trọng tâm `[0.7, 0.9]` (chiếm `~74%` tập Test của B1/B2), xác suất dự đoán của `B1` và `B2` bám sát tỷ lệ thực nghiệm trong vòng `0.002–0.003`, trong khi `A` bị kéo lệch hệ thống xuống dưới do `P(S)` bị thổi phồng.

---

## 13. Bảng so sánh tham số trực tiếp: Baseline vs A vs B1 vs B2

| Tham số / Thuộc tính | Baseline (Production / Offline `F=0`) | Experiment A (`Threshold >= 0.70`) | Experiment B1 (`Timeline B + learn`) | Experiment B2 (`Timeline B + no_learn`) | Chênh lệch `A - B1` | Chênh lệch `B1 - B2` |
|---|---:|---:|---:|---:|---:|---:|
| **`P(L0)`** | 0.250000 | 0.683646 | 0.682109 | 0.689768 | +0.001537 | -0.007659 |
| **`P(T)`** | 0.150000 | 0.154739 | 0.148864 | 0.149529 | +0.005875 | -0.000664 |
| **`P(G)`** | 0.250000 | 0.356652 | **0.384326** | 0.383196 | **-0.027674** | +0.001129 |
| **`P(S)`** | 0.100000 | **0.162429** | **0.133030** | 0.134172 | **+0.029400** | -0.001142 |
| `P(G) + P(S)` | 0.350000 | 0.519081 | 0.517355 | 0.517368 | +0.001726 | -0.000013 |
| `P(F)` *(cố định offline)* | 0.000000 | 0.000000 | 0.000000 | 0.000000 | 0.0 | 0.0 |
| **Test NLL (`common`)** | `0.601635` *(on B1)* / `0.610298` *(on A)* | 0.553609 | **0.547662** | 0.547975 | +0.005947 | -0.000313 |
| **Test ROC-AUC (`common`)** | `0.648024` *(on B1)* / `0.642342` *(on A)* | 0.653020 | **0.662612** | 0.661353 | -0.009592 | +0.001259 |
| **Test ECE (`common`)** | `0.117304` *(on B1)* / `0.127783` *(on A)* | 0.025597 | 0.007369 | **0.006492** | +0.018228 | +0.000877 |

---

## 14. Phân tích ảnh hưởng của xử lý nhãn fractional (`A` vs `B1` vs `B2`)

Từ `diagnostics/fractional_impact.json` và `validation/skill_diagnostics.json`, cơ chế gây sai lệch của việc gán ngưỡng `raw_score >= 0.70` trên ASSISTments 2015 được lý giải định lượng rõ ràng:

1. **Định kiến âm hóa từ ngưỡng `>= 0.70`:** Trong `24.643` tương tác fractional (phát sinh khi hệ thống trừ điểm từng phần cho nhiều lần thử hoặc xin gợi ý), trên `Val`/`Test` hơn **99,3%–99,5%** có giá trị `< 0.70` nên bị `Experiment A` gắn cứng là `correct = 0`.
2. **Thổi phồng tham số `P(S)` và bóp nghẹt `P(G)`:** Khi chuỗi đang ở trạng thái nắm vững cao (`L0 ~ 0.68`, tỷ lệ đúng nhị phân gốc `~73%`) mà xuất hiện nhiều nhãn `0` giả tạo, bước M-step của EM bắt buộc đẩy xác suất trượt tay **`P(S)` tăng thêm `+0.0294`** (`0.1624` ở `A` so với `0.1330` ở `B1`), đồng thời kéo **`P(G)` giảm `-0.0277`** (`0.3567` so với `0.3843`) để bù cân bằng phát xạ.
3. **Bằng chứng khuếch đại ở các kỹ năng nhiều fractional:** Trên các kỹ năng có tỷ lệ fractional cao nhất trong tập `Train`:
   - `skill_id = 11836` (`11.58%` fractional, `97/838` dòng): `A` đẩy `P(S)` tăng `+0.1168` và giảm `P(G)` `-0.2068` so với `B1`.
   - `skill_id = 7014` (`11.67%` fractional, `1.369/11.732` dòng): `A` đẩy `P(S)` tăng `+0.0505` và giảm `P(G)` `-0.1095`.
   - `skill_id = 7160` (`11.04%` fractional, `176/1.594` dòng): `A` đẩy `P(S)` tăng `+0.0861` và giảm `P(G)` `-0.0924`.
   - `skill_id = 7159` (`8.80%` fractional, `978/11.110` dòng): `A` đẩy `P(S)` tăng `+0.0447` và giảm `P(G)` `-0.0926`.
   - `skill_id = 5962` (`8.64%` fractional, `568/6.574` dòng): `A` đẩy `P(S)` tăng `+0.0724` và giảm `P(G)` `-0.0925`.
4. **Học qua tương tác không nhãn (`B1` vs `B2`):**
   - `B1` (`learn`) đạt Predictive LL tốt hơn `B2` (`no_learn`) trên Train (`+166,84` trên cùng nhãn), Validation (`NLL 0.552628` vs `0.552954`, `AUC 0.66114` vs `0.65977`) và Test (`NLL 0.547662` vs `0.547975`, `AUC 0.66261` vs `0.66135`).
   - Lý do hợp lý về mặt sư phạm: trong lúc thực hiện bài tập đa lần thử/xin gợi ý (tạo ra fractional score), học sinh vẫn tiếp thu thêm kiến thức thông qua phản hồi của hệ thống, nên cho phép chuyển trạng thái `P(T)` phản ánh thực tế tốt hơn giả định trạng thái bị đóng băng hoàn toàn (`no_learn`), trong khi chỉ chênh rất nhỏ (`~0.0077` ở `P(L0)` và `< 0.0012` ở `P(T), P(G), P(S)`). `B2` nhỉnh hơn chút ít về ECE (`0.00649` vs `0.00737`), còn `B1` tối ưu toàn diện hơn về NLL, Brier, Accuracy, F1 và ROC-AUC.

---

## 15. Phân tích theo kỹ năng (`skill_id` Diagnostics)

Từ `validation/skill_diagnostics.json` (`100` kỹ năng trong dữ liệu):

- **Ngưỡng đủ điều kiện:** `min_labeled_rows >= 300`, `min_sequences >= 50`, huấn luyện kiểm chứng với `3` initializations × `80` vòng lặp.
- **Số kỹ năng đủ điều kiện:** **`98 / 100`**.
- **Số kỹ năng thiếu dữ liệu (`INSUFFICIENT_DATA`):** **`2 / 100`**:
  - `skill_id = 6943`: `55` học sinh, `273` dòng nhị phân (`277` tổng dòng).
  - `skill_id = 19362`: `25` học sinh, `190` dòng nhị phân (`193` tổng dòng).
- **Ổn định tham số trên `98` kỹ năng đủ điều kiện (phương án `B1`):**
  - Kỹ năng suy biến (`P(G)+P(S) >= 1`): **`0 / 98`**.
  - Kỹ năng có cảnh báo chạm biên / nhiễu cao (`boundary_warnings`, chủ yếu `P(G) > 0.50` như `skill_id 6913` với `P(G)=0.7265`, `6018` với `P(G)=0.6908`, `7160` với `P(G)=0.6101`): **`29 / 98`**.
  - Kỹ năng có độ phân tán đa khởi tạo cao (`max_init_spread > 0.10`): **`19 / 98`** (ví dụ: `7165` với spread `0.6943`, `11899` với `0.6596`, `8928` với `0.6410`, `6849` với `0.6321`, `24173` với `0.6270`).
- **Phân phối tham số `B1` trên `98` kỹ năng hợp lệ:**
  - `P(L0)`: min `0.1057` | median `0.6698` | mean `0.6207` | max `0.9409`
  - `P(T)`: min `0.0112` | median `0.2592` | mean `0.2941` | max `0.8994`
  - `P(G)`: min `0.00022` | median `0.3739` | mean `0.3787` | max `0.7265`
  - `P(S)`: min `0.0025` | median `0.1359` | mean `0.1349` | max `0.3179`

**Hàm ý quan trọng:** Dù dữ liệu từng kỹ năng có mức chênh lệch lớn (cần kỹ thuật phân cấp/regularization nếu muốn huấn luyện riêng theo từng kỹ năng trong tương lai), việc dùng mô hình toàn cục `global` ở Stage 4 là lựa chọn đúng đắn vì hội tụ cực ổn định (`spread <= 2.67e-5`) và phản ánh rõ bức tranh chung trước khi chuyển sang giai đoạn nghiên cứu tiếp theo.

---

## 16. Kiểm chứng tái lập (`Reproducibility`)

Từ `diagnostics/reproducibility.json` và lần chạy chính thức Stage 4:
- Chạy lặp lại quy trình huấn luyện EM trên cùng cấu hình và seed `42` cho thấy **`max_abs_param_drift_on_repeat = 0.0`**, `verified = true`.
- Toàn bộ kết quả JSON trong `outputs/checkpoint_1_2/stage_4/` gắn với hash đầu vào xác định ở `input_hashes.json`.

---

## 17. Kết quả kiểm thử (Unit Tests & Production Isolation)

Kết quả thực thi thực tế ghi nhận được:

1. **Bộ test nghiên cứu `experiments/phase5/` (`pytest -v`):**
   - **Kết quả:** **`40 passed in 57.14s`** (`0 failed`, `0 skipped`).
   - Bao quát đầy đủ các tệp test của Stage 1/2/3/4, trong đó `tests/test_batched_em_and_evaluation.py` xác nhận tính tương đương số học `atol = 1e-12` giữa `batched_forward_backward`/`fit_batched_bkt_em_single` và Stage 3 cho cả `"learn"` lẫn `"no_learn"`, chống rò rỉ nhãn tương lai, và độ chính xác các thước đo NLL/Brier/AUC/ECE.
2. **Bộ test production `src/ai-service/` (`pytest -v -m "not skip"`):**
   - **Kết quả:** **`75 passed, 1 skipped, 1 warning in 9.40s`** (`test_live_gemini_material_auto_tagging_optional` skipped theo cấu hình tùy chọn).
   - Xác nhận toàn bộ dịch vụ AI production hoạt động nguyên vẹn, không bị ảnh hưởng bởi Phase 5.
3. **Tình trạng đo tài nguyên `training_performance.json`:**
   - Tổng thời gian toàn pipeline `320.85 s`. Riêng trường `process_peak_rss_mb` ghi giá trị `0.0` do hàm gọi `psapi.GetProcessMemoryInfo` qua `ctypes` trên Windows không đọc được bộ nhớ tiến trình và rơi về `0.0` (đã ghi nhận trung thực, không suy đoán số liệu RAM).

---

## 18. Xác nhận Git Safety & Không ảnh hưởng Production

- Trạng thái Git xác nhận thực tế: nhánh `main` tại commit `d6639d3 Initial commit`, `git diff --stat` trống (không sửa đổi bất kỳ tệp nào đã commit).
- Quy trình tuân thủ nghiêm ngặt quy tắc an toàn Git: **không chạy** `git commit`, `git push`, `git reset`, `git clean`, `git checkout`, `git stash`.
- Chỉ bổ sung mã nguồn nghiên cứu, unit tests, artifact JSON và báo cáo dưới thư mục `experiments/phase5/`.
- Toàn bộ `src/ai-service/`, `src/api/`, `src/web/`, `datasets/` và kết quả các stage trước không bị sửa đổi.

---

## 19. Những giới hạn hiện tại cần ghi nhận (Limitations)

1. **Thiếu timestamps trong ASSISTments 2015 (`P(F) = 0.0`):** Không thể học hay xác minh tham số quên `P(F)` trên dữ liệu này; toàn bộ đối chiếu Stage 4 chỉ mang tính kiểm chứng cho BKT 4 tham số tĩnh theo thời gian.
2. **Đa cực trị cục bộ ở cấp độ từng kỹ năng (`skill_diagnostics`):** Có `2/100` kỹ năng thiếu dữ liệu (`6943`, `19362`), `29/98` kỹ năng chạm ngưỡng cảnh báo tham số cao (nhất là `P(G) > 0.50`) và `19/98` kỹ năng có độ lệch đa khởi tạo `> 0.10`. Do đó không nên thay thế ngay bằng 100 mô hình độc lập không có regularization.
3. **Thông số `process_peak_rss_mb = 0.0`:** Bộ đo thời gian hoạt động đầy đủ (`320.85 s`), nhưng hàm `ctypes` đo RSS trên Windows trả về `0.0` nên không có số liệu Peak RAM đo được cho lần chạy này.
4. **Sự chênh lệch cấu trúc miền giữa ASSISTments và Smart Classroom:** Các giá trị `P(L0) ~ 0.68`, `P(G) ~ 0.38` phản ánh đặc thù bài tập Skill Builder của học sinh trên ASSISTments; không được trực tiếp copy các hằng số này đè lên tham số production (`0.25, 0.15, 0.25, 0.10, 0.03`) nếu chưa kiểm chứng trên ngữ cảnh nền tảng và cơ chế `P(F)`.

---

## 20. Kết luận & Trạng thái dừng tại Stage 4

### Kết luận khoa học
1. **EM cải thiện mạnh mẽ BKT 4 tham số so với Baseline cố định (khi `P(F)=0`):** Trên `common_binary_subset` của tập Test (`n = 99.094`), `EM Experiment B1` giảm Test NLL từ `0.601635` xuống **`0.547662`**, tăng ROC-AUC từ `0.648024` lên **`0.662612`**, tăng F1 từ `0.742127` lên **`0.844857`**, và giảm sai số hiệu chuẩn ECE hơn 15 lần (từ `0.117304` xuống **`0.007369`**).
2. **Tuyệt đối không ép fractional score `< 0.70` thành nhãn `0` khi huấn luyện EM (`Experiment A` vs `B1`/`B2`):** Việc ép `24.643` dòng fractional làm sai lệch trực tiếp `P(S)` (`+0.0294`) và `P(G)` (`-0.0277`), làm xấu mọi chỉ số tổng quát trên Test (`NLL 0.553609` so với `0.547662`; `AUC 0.653020` so với `0.662612`; `ECE 0.025597` so với `0.007369`), đặc biệt gây sụp đổ độ chính xác trên chính tập fractional (`7.96%`).
3. **`Timeline B` với `missing_label_transition = "learn"` (`Experiment B1`) là phương án tốt nhất trên Validation và Test**, đạt kết quả nhất quán về NLL, Brier, Accuracy, F1 và ROC-AUC, trong khi `"no_learn"` (`B2`) cho kết quả rất gần và hiệu chuẩn ECE nhỉnh hơn nhẹ.

### Trạng thái dự án
- **Stage 4 Verdict:** **`PASS WITH LIMITATIONS`**
- **Trạng thái thực thi:** **ĐÃ DỪNG HOÀN TOÀN TẠI STAGE 4.** Chưa triển khai Stage 5; chờ xác nhận/phê duyệt từ người dùng để chuyển sang bước tiếp theo.
