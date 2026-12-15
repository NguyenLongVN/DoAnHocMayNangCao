# BÁO CÁO TỔNG KẾT PHASE 5 – STAGE 5
## Controlled Synthetic Forget Benchmark & Final BKT Evaluation

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 5 – Stage 5 (Forget Benchmark & Final BKT Evaluation)  
**Ngày hoàn thành:** 2026-12-09  
**Chế độ:** Nghiên cứu & Đánh giá ngoại tuyến (`Offline Research & Evaluation Only`)  
**Production changes:** **KHÔNG THAY ĐỔI TUYỆT ĐỐI** (`P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03`, threshold `0.70`)  
**Verdict:** **`PASS WITH LIMITATIONS`**

---

## 1. Tổng quan mục tiêu

Stage 5 hợp nhất hai nhiệm vụ nghiên cứu cuối cùng của Phase 5 trước khi chuyển sang kiểm thử tích hợp Phase 6:

1. **Nhiệm vụ A – Controlled Synthetic Forget Benchmark:** Xây dựng bộ sinh dữ liệu tổng hợp có tham số gốc (`ground truth`) và thuật toán EM 5 tham số hỗ trợ suy giảm trí nhớ `P(F)` tương thích hoàn toàn với công thức production, nhằm kiểm chứng khả năng khôi phục `P(F)` dưới các điều kiện khoảng nghỉ, mật độ dữ liệu, thiếu nhãn, thiếu timestamp và bất đồng nhất học sinh.
2. **Nhiệm vụ B – Final BKT Evaluation:** Tổng hợp kết quả dữ liệu thực tế ASSISTments 2015 (`A`, `B1`, `B2` từ Stage 4 — không chạy lại Stage 4), đối chiếu với Baseline production và Synthetic Benchmark (giữ tách biệt tuyệt đối giữa metric dữ liệu thực và dữ liệu tổng hợp), xác định bộ tham số ứng viên và các điều kiện bắt buộc trước khi xem xét cập nhật production.

---

## 2. Các giai đoạn đã hoàn thành trong Phase 5

| Giai đoạn | Nội dung trọng tâm | Trạng thái |
|---|---|---|
| Checkpoint 0 | Audit dữ liệu ASSISTments 2015 và Junyi Academy 2019–2024 | `PASS WITH LIMITATIONS` |
| Checkpoint 1.0 | Audit an toàn repository & thiết lập không gian nghiên cứu cách ly | `PASS` |
| Checkpoint 1.1 | Chuẩn hóa A/B (`A_common`, `B_common`) & Student-grouped split (`70/15/15`, seed `42`) | `PASS` |
| Checkpoint 1.2 Stage 1–2 | Sequence Builder (`student_interaction_index`, khôi phục 24.643 fractional không nhãn ở Timeline B) | `PASS` |
| Checkpoint 1.2 Stage 3 | BKT 4 tham số & Forward-Backward/EM hỗ trợ missing emission (`learn` / `no_learn`) | `PASS` |
| Checkpoint 1.2 Stage 4 | Huấn luyện & đánh giá EM toàn cục + chẩn đoán 100 kỹ năng trên ASSISTments 2015 | `PASS WITH LIMITATIONS` |
| **Stage 5** | **Controlled Synthetic Forget Benchmark + Final BKT Evaluation** | **`PASS WITH LIMITATIONS`** |

---

## 3. Dữ liệu nghiên cứu và nguồn dữ liệu

1. **Dữ liệu thực tế — ASSISTments 2015 Skill Builders (`datasets/phase5/assistments/2015_100_skill_builders_main_problems.csv`):**
   - `19.350` học sinh chung, `100` `sequence_id`, `707.954` tương tác chia cố định theo học sinh (`Train`: `13.545` HS / `501.392` dòng; `Val`: `2.902` HS / `103.724` dòng; `Test`: `2.903` HS / `102.838` dòng).
   - Có `24.643` tương tác fractional (`17.309` Train / `3.590` Val / `3.744` Test) và `683.311` dòng nhị phân gốc (`100.134` Val / `99.094` Test thuộc `common_binary_subset`).
   - **Giới hạn cốt lõi:** Không có `timestamp` thực tế (`P(F)` cố định `= 0.0`), không có `question_id` riêng, `sequence_id` không đồng nhất với `topic_id` Smart Classroom.
2. **Dữ liệu hành vi thời gian — Junyi Academy 2019–2024 (`datasets/phase5/junyi/*.parquet`):**
   - Quy mô ~1,187 tỷ bản ghi có `activity_hour_tw`, nhưng **không được dùng để huấn luyện BKT/EM** vì thiếu nhãn `correct` và bảng `Info_Content`. Phân tích Checkpoint 0 ghi nhận ~85,46% cặp lặp `Exercise` cùng nội dung có `delta_days = 0`, là cơ sở thiết kế kịch bản khoảng nghỉ hẹp `S5_short_gaps`.
3. **Dữ liệu tổng hợp có kiểm soát (Stage 5 Synthetic Datasets, lưu tại `experiments/phase5/outputs/stage_5/synthetic_datasets/*.parquet`):**
   - 11 kịch bản độc lập với hạt giống cố định, chia `70% Train / 15% Validation / 15% Test` theo `student_id`. **Tuyệt đối không trộn lẫn dữ liệu synthetic với ASSISTments.**

---

## 4. Thiết kế Synthetic Forget Benchmark

Bộ sinh dữ liệu (`experiments/phase5/bkt/synthetic_forget.py`) tái tạo chính xác quy trình sinh Markov 5 tham số đồng bộ 100% với hàm `step_bkt` trong production (`src/ai-service/app/scoring/bkt_engine.py`):

1. **Tại bước đầu tiên (`t = 0`, `delta_days = 0.0`):** Khởi tạo trạng thái ẩn `s_0 ~ Bernoulli(P(L0))`, không áp dụng Forget trước quan sát đầu tiên.
2. **Quan sát (`t >= 0`):** Nếu `label_observed[t] = True`, sinh nhãn `y_t` theo `P(y_t=1 | s_t=K) = 1 - P(S)` và `P(y_t=1 | s_t=U) = P(G)`; nếu `False`, đánh dấu `correct = -1` (unlabeled).
3. **Chuyển trạng thái học (`Learn`):** Nếu là tương tác có nhãn hoặc `missing_transition == "learn"`, học sinh ở trạng thái `U` chuyển sang `K` với xác suất `P(T)`.
4. **Suy giảm theo khoảng nghỉ (`Forget` sang bước `t + 1` với `delta_days[t + 1]`):**
   $$P(L_{\text{after\_gap}}) = P(L_{\text{previous}}) \cdot (1 - P(F))^{\Delta_{t+1}}$$
   Học sinh ở trạng thái `K` giữ lại kiến thức với xác suất $\phi_{t} = (1 - P(F))^{\Delta_{t+1}}$ và quên về `U` với xác suất $1 - \phi_t$.

Kiểm thử tự động đã xác nhận `step_forget_bkt_filter` trùng khớp tuyệt đối (`< 1e-12`) với `step_bkt` của production.

---

## 5. Cấu hình Ground-Truth của 11 Kịch bản (Scenarios)

Mọi cấu hình dùng chung `P(L0)=0.25`, `P(G)=0.25`, `P(S)=0.10`, kết hợp biến thiên `P(F)`, phân bố `delta_days`, tỷ lệ thiếu nhãn, số kỹ năng, mật độ mẫu và tính bất đồng nhất:

| Kịch bản | `P(T)` | `P(F)` | HS × Độ dài × Kỹ năng | Phân bố `delta_days` / Ghi chú | Tổng dòng | Dòng quan sát sau gap > 0 |
|---|---:|---:|---|---|---:|---:|
| `S1_pf_0.01` | 0.15 | **0.01** | 600 × 16 × 1 | Hỗn hợp (`0..21` ngày, `mean=3.53d`, `21.9% delta=0`) | 9.600 | 7.033 |
| `S2_pf_0.03` | 0.15 | **0.03** | 600 × 16 × 1 | Hỗn hợp (`mean=3.45d`, `22.4% delta=0`, tương ứng production `0.03`) | 9.600 | 6.982 |
| `S3_pf_0.05` | 0.15 | **0.05** | 600 × 16 × 1 | Hỗn hợp (`mean=3.51d`, `22.2% delta=0`) | 9.600 | 6.998 |
| `S4_pf_0.10` | 0.15 | **0.10** | 600 × 16 × 1 | Hỗn hợp (`mean=3.56d`, `21.7% delta=0`) | 9.600 | 7.046 |
| `S5_short_gaps` | 0.15 | 0.03 | 600 × 16 × 1 | Gần Junyi (`85.4% delta=0`, còn lại `<= 1d`, `mean=0.08d`) | 9.600 | 1.313 |
| `S6_long_gaps` | 0.15 | 0.05 | 600 × 16 × 1 | Toàn khoảng nghỉ dài `{7, 14, 21, 30}` ngày (`mean=16.11d`) | 9.600 | 9.000 |
| `S7_irregular_missing_multiskill` | 0.15 | 0.03 | 500 × 16 × **3** | Không đều (`0..28d`, `mean=9.52d`) + **25% thiếu nhãn** (`learn`) | 24.000 | 11.023 |
| `S8_low_density` | 0.15 | 0.03 | **100 × 6 × 1** | Cỡ mẫu nhỏ (`mean=3.81d`) | 600 | 391 |
| `S9_high_density` | 0.15 | 0.03 | **1500 × 20 × 1** | Cỡ mẫu lớn (`mean=3.50d`) | 30.000 | 22.252 |
| `S10_no_post_gap_obs` | 0.15 | 0.05 | 500 × 14 × 1 | Gap `>0` chỉ nằm trước đuôi **100% thiếu nhãn** (`obs_pos_gap=0`) | 7.000 | **0** |
| `S11_student_heterogeneity` | *U[0.06, 0.30]* *(TB=0.18)* | 0.03 | 600 × 16 × 1 | Bất đồng nhất tốc độ học từng học sinh (`mean=3.55d`) | 9.600 | 7.093 |

---

## 6. Phương pháp ước lượng P(F) — BKT 5-Parameter EM

Thuật toán EM trong Stage 4 chỉ hỗ trợ 4 tham số tĩnh. Vì vậy Stage 5 đã xây dựng **`experiments/phase5/bkt/forget_em.py`** với cơ sở toán học chặt chẽ:

1. **E-step (Scaled Forward-Backward phụ thuộc thời gian):** Tại bước chuyển `t -> t + 1` với $\phi_t = (1 - P(F))^{\Delta_{t+1}}$, ma trận chuyển trạng thái hợp nhất `Learn -> Forget` là:
   - Nếu là cơ hội học (`learn_mask[t]=True`): $A_t = \begin{pmatrix} 1 - P(T)\phi_t & P(T)\phi_t \\ 1 - \phi_t & \phi_t \end{pmatrix}$
   - Nếu không áp dụng học (`no_learn`): $A_t = \begin{pmatrix} 1 & 0 \\ 1 - \phi_t & \phi_t \end{pmatrix}$
   Phát xạ cho quan sát thiếu nhãn giữ bằng `[1.0, 1.0]`. Kiểm thử vét cạn `O(2^T)` xác nhận kết quả khớp chính xác `< 1e-12` trên cả `"learn"` lẫn `"no_learn"`.
2. **Tách chính xác thống kê ẩn `P(T)` và `P(F)` trong M-step:** Qua trạng thái trung gian $s'_t$ sau `Learn` và trước `Forget`, đường chuyển `s_t=0 -> s_{t+1}=0` gồm hai nhánh với tỷ trọng hậu nghiệm:
   $$w_{\text{split}, t} = P(s'_t=1 \mid s_t=0, s_{t+1}=0, Y) = \frac{P(T)(1 - \phi_t)}{1 - P(T)\phi_t}$$
   Từ đó:
   - Với `P(T)`: cập nhật dạng đóng từ tử số $\xi_t(0,1) + \xi_t(0,0)w_{\text{split},t}$.
   - Với `P(F)`: đặt $u = -\log(1 - P(F)) > 0$, hàm mục tiêu dữ liệu đầy đủ là:
     $$Q(u) = \sum_{\Delta > 0} \left[ -r_\Delta \Delta u + f_\Delta \log(1 - e^{-\Delta u}) \right]$$
     trong đó $r_\Delta = \xi_t(0,1)+\xi_t(1,1)$ (nhớ lại) và $f_\Delta = \xi_t(1,0) + \mathbb{I}(\text{learn}_t)\xi_t(0,0)w_{\text{split},t}$ (quên). Do $d^2/du^2 \log(1 - e^{-\Delta u}) < 0$, $Q(u)$ là **hàm lõm chặt (strictly concave)** có cực đại duy nhất, được tối ưu chính xác bằng `scipy.optimize.minimize_scalar` trên miền bị chặn `[1e-6, 0.95]`.
3. **Tính đơn điệu thực nghiệm:** Trên toàn bộ `55` lần chạy kịch bản (`11 × 5` seeds), số lần vi phạm đơn điệu Log-Likelihood bằng **`0`**.

---

## 7. Kết quả khôi phục tham số theo từng Scenario

Mỗi kịch bản huấn luyện 5 điểm khởi tạo trên `Train` (không có điểm khởi tạo nào trùng ground truth), chọn seed có **Validation NLL thấp nhất** rồi chấm điểm 1 lần trên `Test`:

| Scenario | GT `P(F)` | Est `P(F)` (Chọn) | Abs Err `P(F)` | Rel Err `P(F)` | Est `P(L0)` | Est `P(T)` | Est `P(G)` | Est `P(S)` | Test NLL | Test AUC | Test ECE |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `S1_pf_0.01` | 0.0100 | **0.01041** | 0.00041 | 4.08% | 0.25120 | 0.16067 | 0.24516 | 0.10910 | 0.560545 | 0.743376 | 0.009841 |
| `S2_pf_0.03` | 0.0300 | **0.03337** | 0.00337 | 11.23% | 0.24491 | 0.16999 | 0.25026 | 0.08471 | 0.568883 | 0.758473 | 0.020691 |
| `S3_pf_0.05` | 0.0500 | **0.05066** | 0.00066 | 1.32% | 0.22283 | 0.13823 | 0.24759 | 0.09586 | 0.628447 | 0.697125 | 0.014432 |
| `S4_pf_0.10` | 0.1000 | **0.10792** | 0.00792 | 7.92% | 0.22698 | 0.16892 | 0.24281 | 0.10971 | 0.645562 | 0.656216 | 0.033693 |
| `S5_short_gaps` | 0.0300 | **0.03923** | 0.00923 | **30.78%** | 0.26396 | 0.15434 | 0.26190 | 0.09979 | 0.518422 | 0.754171 | 0.021725 |
| `S6_long_gaps` | 0.0500 | **0.04478** | 0.00522 | 10.44% | 0.24352 | 0.12634 | 0.25974 | **0.17807** | 0.620276 | 0.586093 | 0.023780 |
| `S7_irregular_missing` | 0.0300 | **0.03231** | 0.00231 | 7.70% | 0.24113 | 0.15061 | 0.25024 | 0.09953 | 0.644614 | 0.658719 | 0.021527 |
| `S8_low_density` | 0.0300 | **0.02961** | 0.00039 | 1.29% | **0.33840** | **0.22815** | **0.13653** | 0.10547 | 0.628165 | 0.668262 | **0.096903** |
| `S9_high_density` | 0.0300 | **0.03007** | **0.00007** | **0.25%** | 0.26787 | 0.14592 | 0.25235 | 0.09384 | 0.582528 | 0.740379 | 0.012561 |
| `S10_no_post_gap_obs` | 0.0500 | **0.12817** | **0.07817** | **156.35%** | 0.24762 | 0.16117 | 0.23938 | 0.09495 | 0.526304 | 0.763358 | 0.035871 |
| `S11_heterogeneity` | 0.0300 | **0.02738** | 0.00262 | 8.74% | 0.24294 | 0.17842 | 0.25417 | **0.12700** | 0.577167 | 0.738789 | 0.036533 |

### Phân tích các phát hiện trọng yếu

1. **Khôi phục chuẩn xác khi có đa dạng `delta_days` và quan sát sau gap (`S1..S4`, `S7`, `S9`):**
   - Ở `S1..S4`, sai số tuyệt đối của `P(F)` chỉ từ `0.00041` đến `0.00792`. Khi tăng quy mô lên `1.500` học sinh × `20` bước (`S9`), `Est P(F) = 0.03007` (sai số `0.00007`, tương đương `0.25%`).
   - Ở `S7` (3 kỹ năng + 25% missing labels + gap không đều `0..28d`), mô hình khôi phục đồng thời cả 5 tham số sát gốc (`P(F)=0.03231, P(T)=0.15061, P(G)=0.25024, P(S)=0.09953`).
2. **Ảnh hưởng của khoảng nghỉ hẹp (`S5_short_gaps`, ~85.4% `delta=0`):** Sai số tương đối của `P(F)` vọt lên `30.78%` vì chỉ `1.313/9.600` bước mang tín hiệu thời gian dương. Điều này cảnh báo nếu dữ liệu nền tảng đa số làm bài dồn trong cùng ngày, độ bất định của `P(F)` rất cao.
3. **Bão hòa ở khoảng nghỉ dài (`S6_long_gaps`, 7–30 ngày):** `(1 - 0.05)^16 ≈ 0.44` khiến ký ức bị xóa gần một nửa sau mỗi bước, làm giảm độ phân biệt `P(S)` (vọt lên `0.17807`) và kéo Test AUC xuống `0.5861`.
4. **Cạm bẫy cỡ mẫu nhỏ (`S8_low_density`, 100 HS × 6 bước):** Dù `P(F)` tình cờ gần `0.02961`, toàn bộ `P(L0)`, `P(T)`, `P(G)` bị méo nặng (`P(T)=0.228` vs `0.15`, `P(G)=0.137` vs `0.25`) và `Test ECE = 0.0969` do quá ít dữ liệu.
5. **Chứng minh bất khả định danh khi thiếu quan sát sau gap (`S10_no_post_gap_obs`):** Khi mọi khoảng nghỉ `>0` đều dẫn tới tương tác không nhãn (`obs_pos_gap = 0`), `Est P(F)` dừng ở `0.12817` (sai số `156.35%`) — tức giữ nguyên điểm khởi tạo ban đầu mà hoàn toàn không học được gì.
6. **Nhiễu lẫn với bất đồng nhất học sinh (`S11_student_heterogeneity`):** Khi học sinh có `P(T_i)` khác nhau (`0.06..0.30`), `P(S)` bị đẩy từ `0.10` lên `0.1270` và `P(F)` hơi lệch xuống `0.02738` (lệch chéo giữa giả định đồng nhất và biến thiên cá nhân).

---

## 8. Kết quả Multiple Initialization & Độ hội tụ

Tổng hợp `5` lần khởi tạo độc lập cho mỗi kịch bản (`experiments/phase5/outputs/stage_5/benchmark/scenario_results.json`):

| Scenario | Converged / Total (`tol=1e-7, max=150`) | Valid / Degenerate | Mean `P(F)` | Std `P(F)` | Worst Abs Err `P(F)` | Std `P(T)` | Worst Abs Err `P(T)` |
|---|---:|---:|---:|---:|---:|---:|---:|
| `S1_pf_0.01` | 5 / 5 | 5 / 0 | 0.01041 | 0.00000 | 0.00041 | 0.00000 | 0.01067 |
| `S2_pf_0.03` | 5 / 5 | 5 / 0 | 0.03337 | 0.00000 | 0.00337 | 0.00000 | 0.01999 |
| `S3_pf_0.05` | 5 / 5 | 5 / 0 | 0.05066 | 0.00000 | 0.00066 | 0.00000 | 0.01177 |
| `S4_pf_0.10` | 2 / 5 *(iter 138–150)* | 5 / 0 | 0.10792 | 0.00000 | 0.00792 | 0.00000 | 0.01892 |
| `S5_short_gaps` | 5 / 5 | 5 / 0 | 0.03923 | 0.00000 | 0.00923 | 0.00000 | 0.00434 |
| `S6_long_gaps` | 0 / 5 *(chạm 150 iter)* | 5 / 0 | 0.04860 | 0.00214 | 0.00522 | 0.01407 | 0.03065 |
| `S7_irregular_missing` | 0 / 5 *(chạm 150 iter)* | 5 / 0 | 0.03231 | 0.00000 | 0.00231 | 0.00000 | 0.00062 |
| `S8_low_density` | 5 / 5 | 5 / 0 | 0.02961 | 0.00000 | 0.00039 | 0.00000 | 0.07815 |
| `S9_high_density` | 5 / 5 | 5 / 0 | 0.03007 | 0.00000 | 0.00007 | 0.00000 | 0.00408 |
| **`S10_no_post_gap_obs`** | 5 / 5 | 5 / 0 | 0.07917 | **0.03527** | **0.07817** | 0.00000 | 0.01117 |
| `S11_heterogeneity` | 5 / 5 | 5 / 0 | 0.02738 | 0.00000 | 0.00262 | 0.00000 | 0.00158 |

**Nhận xét trung thực:**
- Trong `S4`, `S6`, `S7`, một số seed dừng ở ngưỡng `max_iterations = 150` trước khi đạt dung sai chặt `1e-7` (hàm mục tiêu gần vùng đỉnh rất phẳng ở khoảng nghỉ dài hoặc missingness 25%), nhưng vẫn đạt `0` nghiệm suy biến, `0` vi phạm đơn điệu LL và độ lệch giữa các seed của `S4`/`S7` thực tế bằng `0.00000`–`0.00001`.
- Riêng `S10` thể hiện rõ dấu hiệu nhận diện tham số hỏng qua đa khởi tạo: `Std(P(F)) = 0.03527` vì gradient theo `P(F)` bằng `0`.

---

## 9. Kết quả Ablation (`F0`, `F1`, `F2`, `F3`)

Thí nghiệm cắt bỏ (`ablation`) chạy trên 3 kịch bản đại diện (`S2_pf_0.03`, `S4_pf_0.10`, `S7_irregular_missing_multiskill`), chấm trên đúng cùng tập `Test` (cả timestamp gốc chính xác `ExactTest` lẫn điều kiện timestamp suy giảm `SameTest`):

| Kịch bản | Phiên bản Ablation | `P(F)` ước lượng / cố định | Sai số `P(F)` | Sai số `P(T)` | `ExactTest` NLL ↓ | `ExactTest` AUC ↑ | `ExactTest` ECE ↓ |
|---|---|---:|---:|---:|---:|---:|---:|
| **`S2` (`GT F=0.03`)** | `F0` (Không Forget, `F=0`) | 0.00000 | 0.03000 | **0.08308** *(T=0.0669)* | 0.60453 | 0.72606 | 0.05013 |
| | `F1` (Cố định đúng `F=0.03`) | 0.03000 | 0.00000 | 0.01449 | **0.56881** | **0.75889** | 0.03247 |
| | `F1_misspec` (Cố định sai `F=0.08`) | 0.08000 | 0.05000 | 0.06598 | 0.58095 | 0.74049 | 0.04092 |
| | **`F2` (Ước lượng EM đủ gap)** | **0.03337** | **0.00337** | 0.01999 | **0.56888** | **0.75847** | **0.02069** |
| | `F3a` (Thiếu timestamp `delta=0`) | 0.09147 *(Std 0.035)* | 0.06147 | 0.08308 | 0.62780 *(Same: 0.6045)* | 0.74671 | 0.09555 |
| | `F3b` (Giả lập `delta=1.0d` cố định) | **0.10542** *(tăng >3.5x)* | 0.07542 | 0.01768 | 0.59755 | 0.74007 | 0.07211 |
| | `F3c` (Mất 50% gap) | 0.04694 | 0.01694 | 0.02198 | 0.57660 | 0.75767 | 0.04885 |
| **`S4` (`GT F=0.10`)** | `F0` (`F=0`) | 0.00000 | 0.10000 | **0.12452** *(T=0.0255)* | 0.67698 | 0.60562 | 0.02877 |
| | `F1` (Cố định lệch `F=0.03`) | 0.03000 | 0.07000 | 0.02850 | 0.65471 | 0.64647 | 0.04014 |
| | `F1_misspec` (Cố định `F=0.08`) | 0.08000 | 0.02000 | 0.00960 | 0.64596 | **0.65636** | **0.03307** |
| | **`F2` (Ước lượng EM đủ gap)** | **0.10792** | **0.00792** | 0.01892 | **0.64556** | **0.65622** | 0.03369 |
| | `F3a` (Thiếu timestamp `delta=0`) | 0.12817 *(Std 0.035)* | 0.02817 | 0.12452 | 0.68652 *(Same: 0.6770)* | 0.65133 | 0.08223 |
| | `F3b` (Giả lập `delta=1.0d` cố định) | **0.25393** *(phóng đại 2.5x)* | 0.15393 | 0.00090 | 0.67189 | 0.63773 | 0.09175 |
| | `F3c` (Mất 50% gap) | 0.13503 | 0.03503 | 0.04910 | 0.66271 | 0.65412 | 0.07846 |
| **`S7` (`GT F=0.03`, 25% missing)** | `F0` (`F=0`) | 0.00000 | 0.03000 | **0.11993** *(T=0.0301)* | 0.67738 | 0.60826 | 0.03553 |
| | `F1` (Cố định đúng `F=0.03`) | 0.03000 | 0.00000 | 0.00185 | 0.64464 | **0.65891** | **0.01961** |
| | **`F2` (Ước lượng EM đủ gap)** | **0.03231** | **0.00231** | **0.00061** | **0.64461** | **0.65872** | 0.02153 |
| | `F3b` (Giả lập `delta=1.0d` cố định) | **0.23227** *(tăng 7.7x)* | 0.20227 | 0.00085 | **0.72308** | 0.58688 | 0.14509 |
| | `F3c` (Mất 50% gap) | 0.04154 | 0.01154 | 0.05963 | 0.65946 | 0.65573 | 0.06384 |

**Bài học cốt lõi từ Ablation:**
1. **`F0` (Bỏ Forget khi thực tế có quên):** Làm sụp đổ ước lượng `P(T)` (ví dụ trên `S7`, `P(T)` rớt từ `0.15` xuống `0.0301`, tức sai gấp 5 lần!) vì EM buộc phải gán các lần trả lời sai sau nghỉ dài vào việc "học sinh chưa học được", đồng thời thổi phồng `P(S)` lên `0.289`.
2. **`F3b` (Tự bịa timestamp giả `delta_days = 1.0`):** Gây sai lệch thảm khốc nhất (`P(F)` bị phóng đại `3.5x–7.7x` ở `S2/S7`, NLL tăng lên `0.723` và ECE lên `0.145`), chứng minh quy tắc **"tuyệt đối không tự bịa timestamp cho ASSISTments"** ở Checkpoint 0–1 là hoàn toàn chính xác.
3. **`F2` đạt hiệu năng tương đương `F1` (biết trước tham số thật)** và vượt trội rõ rệt khi giá trị cố định bị đặt sai (`F1_misspec` trên `S2/S4`), chứng minh thuật toán EM 5 tham số hoạt động hiệu quả khi có timestamp thật.

---

## 10. Tổng hợp kết quả ASSISTments `A` / `B1` / `B2` & So sánh Baseline

Kế thừa nguyên trạng kết quả Stage 4 (`outputs/checkpoint_1_2/stage_4/test/final_comparison.json`, **không chạy lại Stage 4**). Đánh giá trên `common_binary_subset` của Test (`n = 99.094`, cố định `P(F) = 0.0` cho đối chiếu offline không thời gian):

### 10.1. Bảng so sánh tổng hợp bắt buộc (Dữ liệu thực & Synthetic tách biệt rõ nguồn)

| Cấu hình | Nguồn dữ liệu | `P(F)` | NLL ↓ | Brier ↓ | ROC-AUC ↑ | ECE ↓ | Kết luận |
|---|---|---:|---:|---:|---:|---:|---|
| **Baseline Production** *(chấm trên A)* | ASSISTments 2015 Test (`n=99.094`) | 0.0000 *(gốc prod `0.03`)* | 0.610298 | 0.210991 | 0.642342 | 0.127783 | Mốc tham chiếu chưa khớp phân phối ASSISTments (`L0=0.25` thấp) |
| **Baseline Production** *(chấm trên B1)* | ASSISTments 2015 Test (`n=99.094`) | 0.0000 *(gốc prod `0.03`)* | 0.601635 | 0.207074 | 0.648024 | 0.117304 | Mốc tham chiếu công bằng cho nhánh B |
| **Experiment A** *(`raw >= 0.70`)* | ASSISTments 2015 Test (`n=99.094`) | 0.0000 | 0.553609 | 0.184936 | 0.653020 | 0.025597 | Kém hơn B1/B2 vì ép fractional `<0.70` làm `P(S)` phồng (`+0.0294`) |
| **Experiment B1** *(Unlabeled + `learn`)* | ASSISTments 2015 Test (`n=99.094`) | 0.0000 | **0.547662** | **0.182682** | **0.662612** | 0.007369 | **Tốt nhất trên ASSISTments** về NLL, Brier, Accuracy (`0.7383`), F1 (`0.8449`), AUC |
| **Experiment B2** *(Unlabeled + `no_learn`)* | ASSISTments 2015 Test (`n=99.094`) | 0.0000 | 0.547975 | 0.182812 | 0.661353 | **0.006492** | Sát nút B1, ECE tốt nhất trên ASSISTments |
| **Synthetic `F0`** *(No Forget)* | Synthetic `S2` Test (`GT F=0.03`) | 0.0000 *(cố định)* | 0.60453 | 0.20781 | 0.72606 | 0.05013 | Suy giảm nặng khi dữ liệu có quên (`P(T)` rớt còn `0.0669`) |
| **Synthetic `F1`** *(Fixed `0.03`)* | Synthetic `S2` Test (`GT F=0.03`) | 0.0300 *(cố định)* | **0.56881** | **0.19371** | **0.75889** | 0.03247 | Chuẩn tham chiếu oracle khi biết trước `P(F)` đúng |
| **Synthetic `F2`** *(EM 5 tham số)* | Synthetic `S2` Test (`GT F=0.03`) | **0.03337** *(học)* | 0.56888 | 0.19374 | 0.75847 | **0.02069** | Khôi phục sát `P(F)=0.03`, đạt NLL tương đương `F1` |
| **Synthetic `F3a/b`** *(Thiếu / giả gap)* | Synthetic `S2` Test (`ExactTest`) | `0.0915` / `0.1054` | `0.6278` / `0.5976` | `0.2187` / `0.2060` | `0.7467` / `0.7401` | `0.0956` / `0.0721` | Chứng minh không thể học đúng `P(F)` nếu thiếu hoặc giả lập timestamp |

*(Ghi chú nghiêm ngặt: Không gộp giá trị NLL/AUC giữa cột dữ liệu ASSISTments và cột Synthetic vì không gian bài toán và cơ chế sinh dữ liệu hoàn toàn khác nhau.)*

---

## 11. So sánh với Production Baseline

- So với **Production Baseline (`L0=0.25, T=0.15, G=0.25, S=0.10`)** chấm trên cùng chuỗi `Timeline B1`, `EM Experiment B1` giảm Test NLL từ `0.601635` xuống `0.547662` (`-8.97%`), tăng Accuracy từ `0.6495` lên `0.7383` (`+8.88` điểm phần trăm), tăng F1 từ `0.7421` lên `0.8449` và giảm sai số hiệu chuẩn ECE từ `0.1173` xuống `0.0074` (giảm hơn `15x`).
- Nguyên nhân chênh lệch lớn nhất nằm ở **`P(L0)`** (`0.682` trên ASSISTments so với `0.250` của Baseline) và **`P(G)`** (`0.384` so với `0.250`), phản ánh đặc thù tập Skill Builders ASSISTments nơi học sinh trả lời đúng ~73% ngay từ các câu đầu. Điều này **không có nghĩa** học sinh trên Smart Classroom cũng có `P(L0) = 0.68` hay `P(G) = 0.38`.

---

## 12. Phân tích chính sách B1 (`learn`) và B2 (`no_learn`)

- Trên Validation (`n=100.134`) và Test (`n=99.094`), `B1` (`NLL=0.547662, AUC=0.662612, F1=0.844857`) và `B2` (`NLL=0.547975, AUC=0.661353, F1=0.844645`) chỉ chênh nhau rất nhỏ (`ΔNLL = 0.000313`, `ΔAUC = 0.001259`), còn `B2` có ECE nhỉnh hơn chút ít (`0.006492` so với `0.007369`).
- Khác biệt tham số giữa `B1` và `B2` cũng rất nhỏ (`ΔP(L0) = -0.00766`, `ΔP(T) = -0.00066`, `ΔP(G) = +0.00113`, `ΔP(S) = -0.00114`).
- **Kết luận thận trọng:** Cả `B1` và `B2` đều tốt hơn hẳn việc ép nhãn fractional thành `0/1` (`Experiment A`). Tuy nhiên, **không được kết luận `B1` chắc chắn đúng hơn `B2` ngoài thực tế** chỉ dựa vào độ lệch `0.0003` NLL, bởi ta không có nhãn chứng minh học sinh thực sự tiếp thu thêm kiến thức trong `24.643` tương tác fractional. Trong Smart Classroom Phase 1, bài tự luận chưa chấm điểm (`pending`) bị loại khỏi `BktObservation` (`label_observed` không có), còn bài trắc nghiệm nhiều lựa chọn có điểm từng phần được quy về ngưỡng `0.70` — cần lưu ý thiết kế logging tương thích nếu sau này dùng cơ chế `unlabeled` trong huấn luyện offline.

---

## 13. Đánh giá độ ổn định theo Skill (`skill_diagnostics.json`)

- Trong `100` `sequence_id` của ASSISTments: **`98/100`** kỹ năng đủ điều kiện tối thiểu (`>= 300` dòng nhị phân và `>= 50` chuỗi), **`2/100`** kỹ năng thiếu dữ liệu (`6943`: `55` HS / `273` dòng nhị phân; `19362`: `25` HS / `190` dòng nhị phân).
- Trên `98` kỹ năng hợp lệ (nhánh `B1`): `0/98` suy biến (`P(G)+P(S)>=1`), nhưng **`29/98`** chạm cảnh báo tham số cao (đa số `P(G) > 0.50`, tối đa `0.7265` ở kỹ năng `6913`) và **`19/98`** có phân tán đa khởi tạo `max_init_spread > 0.10` (tới `0.6943` ở kỹ năng `7165`).
- Do đó, dùng bộ tham số **toàn cục (`global`)** ổn định hơn hẳn việc fit 100 bộ tham số rời rạc không regularization.

---

## 14. Đánh giá Calibration (`ECE` & Brier Score)

- Trên ASSISTments Test (`common_binary_subset`): `Baseline (on B1)` có `ECE = 0.117304` (dự báo thấp hơn thực nghiệm một cách hệ thống); `EM Experiment A` đạt `ECE = 0.025597` nhưng sai nặng ở bin `[0.7, 0.8]` (`pred=0.7635` vs `emp=0.8062`, lệch `-0.0427`) và trên chính `3.744` dòng fractional đạt `Accuracy = 7.96%, ECE = 0.6775`; trong khi `EM B1` (`ECE = 0.007369`) và `EM B2` (`ECE = 0.006492`) hiệu chuẩn gần như hoàn hảo (`0.7482` vs `0.7450` ở bin `[0.7, 0.8]`).
- Trên Synthetic Benchmark `S2`: `F2` đạt `ECE = 0.02069` (tốt hơn cả `F0 = 0.05013` lẫn `F3a = 0.09555` và `F3b = 0.07211`).

---

## 15. Hạn chế của dữ liệu và mô hình

1. **Dữ liệu thật thiếu đồng bộ `timestamp + correct`:** ASSISTments có `correct` nhưng không có `timestamp`; Junyi có `activity_hour_tw` nhưng thiếu `correct` và `Info_Content`. Do đó **`P(F)` chưa từng được kiểm chứng trên dữ liệu học thật trong Phase 5**.
2. **Giới hạn đồng nhất học sinh & kỹ năng:** Kết quả `S11` cho thấy khi tốc độ học `P(T_i)` thay đổi theo từng học sinh, mô hình toàn cục 1 nhóm dịch nhẹ `P(S)` lên `+0.027`. Tương tự, trên ASSISTments có `19/98` kỹ năng phân tán mạnh khi tách riêng.
3. **Bão hòa và hội tụ chậm ở khoảng nghỉ quá dài (`S6`) hoặc thưa dữ liệu (`S8`):** Khoảng nghỉ 7–30 ngày làm giảm tín hiệu quan sát, `S6`/`S7` cần `> 150` vòng lặp để chạm `tol=1e-7`.
4. **Sự khác biệt miền ứng dụng:** Tham số tối ưu trên bài tập Skill Builders trực tuyến ở Mỹ (`L0 ~ 0.68, G ~ 0.38`) không đương nhiên phù hợp bài kiểm tra trên nền tảng Smart Classroom Việt Nam.

---

## 16. Khả năng áp dụng vào Smart Classroom

- **Được phép kết luận:**
  1. Thuật toán EM 4/5 tham số có xử lý `unlabeled` (`Timeline B`) và `Forget (1 - P(F))^delta_days` hoạt động đúng về toán học, không rò rỉ dữ liệu, hội tụ đơn điệu và khôi phục chính xác ground-truth khi dữ liệu thỏa điều kiện nhận diện.
  2. Trên ASSISTments 2015, giữ fractional ở dạng `label_observed=False` (`B1`/`B2`) vượt trội rõ rệt việc ép ngưỡng `>= 0.70` thành nhãn `0/1` (`Experiment A`).
  3. Bỏ qua Forget (`F0`) hoặc dùng timestamp giả (`F3b`) đều phá hủy tham số `P(T)`/`P(F)`.
- **KHÔNG được kết luận:**
  1. Không khẳng định `L0=0.682, T=0.149, G=0.384, S=0.133` sẽ tối ưu cho học sinh Smart Classroom.
  2. Không khẳng định `P(F) = 0.03` là tốc độ quên thực tế của học sinh ngoài đời (chỉ mới kiểm chứng trên synthetic).
  3. Không khẳng định `B1` luôn tốt hơn `B2` về mặt sư phạm.

---

## 17. Bộ tham số ứng viên & Quyết định cho Baseline Production

| Nhóm cấu hình | `P(L0)` | `P(T)` | `P(G)` | `P(S)` | `P(F)` | Vai trò hiện tại |
|---|---:|---:|---:|---:|---:|---|
| **Production Baseline (Giữ nguyên)** | **0.25** | **0.15** | **0.25** | **0.10** | **0.03** | **Tham số chạy production duy nhất ở Phase 5–6** |
| **Ứng viên Nghiên cứu Offline (B1)** | 0.682109 | 0.148864 | 0.384326 | 0.133030 | *(chưa xác minh thực: `0.0` offline / `0.03` prod)* | **Ứng viên tham chiếu chính cho đối chiếu thí nghiệm tiếp theo**, **CHƯA đưa vào production** |
| **Ứng viên Đối chứng (B2)** | 0.689768 | 0.149529 | 0.383196 | 0.134172 | *(như trên)* | Đối chứng chính sách `no_learn` cho fractional |

---

## 18. Khuyến nghị cho giai đoạn tiếp theo (Phase 6 & sau Phase 6)

1. **Chuyển sang Phase 6 – Docker Integration Testing:** Kiểm thử toàn luồng End-to-End (`Backend ASP.NET Core <-> PostgreSQL <-> Redis/Celery <-> AI Service Docker`), bảo toàn bộ tham số baseline hiện hành (`0.25, 0.15, 0.25, 0.10, 0.03`).
2. **Thu thập nhật ký thực tế trên chính nền tảng Smart Classroom** (bảo đảm đủ 4 trường đồng thời: `student_id`, `primary_topic_id`, `correct`/`raw_score` theo `question_id`, và `submitted_at` UTC chính xác để tính `delta_days`).
3. **Thí nghiệm tinh chỉnh BKT 5 tham số cho production (giai đoạn riêng sau Phase 6):** Khi đã có ít nhất `500+` học sinh và khoảng nghỉ đa dạng có quan sát sau gap, chạy pipeline `forget_em.py` trên dữ liệu nội bộ (với `L2`/hierarchical prior tránh `19/98` kỹ năng phân tán), triển khai A/B offline và **chỉ cập nhật production khi có phê duyệt chính thức riêng**.

---

## 19. Danh sách Artifact Stage 5

- Cấu hình: `experiments/phase5/configs/stage_5_forget_benchmark.yaml`
- Mô-đun nghiên cứu mới:
  - `experiments/phase5/bkt/forget_em.py`
  - `experiments/phase5/bkt/synthetic_forget.py`
- Script chạy benchmark: `experiments/phase5/scripts/run_stage_5.py`
- Bộ kiểm thử Stage 5: `experiments/phase5/tests/test_stage5_forget_benchmark.py`
- Dữ liệu synthetic & ground-truth (11 kịch bản × 2 tệp): `experiments/phase5/outputs/stage_5/synthetic_datasets/*.parquet`, `*_ground_truth.json`
- Kết quả JSON tổng hợp:
  - `experiments/phase5/outputs/stage_5/benchmark/scenario_results.json`
  - `experiments/phase5/outputs/stage_5/benchmark/ablation_results.json`
  - `experiments/phase5/outputs/stage_5/benchmark/reproducibility.json` (`max_abs_param_drift = 0.0`)
  - `experiments/phase5/outputs/stage_5/final_evaluation/real_vs_baseline_summary.json`
  - `experiments/phase5/outputs/stage_5/final_evaluation/candidate_recommendation.json`
  - `experiments/phase5/outputs/stage_5/metadata/run_metadata.json` (`total_elapsed_sec = 74.4684`)
- Báo cáo cuối cùng: `experiments/phase5/reports/PHASE5_STAGE5_FINAL_BKT_EVALUATION.md`

---

## 20. Kết quả kiểm thử (Regression & Verification)

1. **`experiments/phase5/` (`pytest -v`):**
   - **Kết quả:** **`49 passed in 70.01s`** (`0 failed`, `0 skipped`).
   - Bao gồm toàn bộ `40` test Stage 1–4 và `9` test mới của Stage 5 (`test_stage5_forget_benchmark.py`: kiểm tra khớp `1e-12` với `step_bkt` production, khớp vét cạn `O(2^T)`, `P(F)=0`, `delta_days=0`, đơn điệu Log-Likelihood, khôi phục ground truth với missing labels ở cả `"learn"` & `"no_learn"`, bất khả định danh khi `delta=0`, tái lập generator và giữ nguyên production config).
2. **`src/ai-service/` (`pytest -v -m "not skip"`):**
   - **Kết quả:** **`67 passed, 9 skipped, 1 warning in 34.50s`** (`0 failed`).
   - Ghi nhận rõ phạm vi skip: `8` test tích hợp Postgres/Celery/Docker (`test_pg_audit_phase2.py`, `test_phase3_integration.py`) tự động skip do container Postgres/Redis không chạy tại thời điểm kiểm thử, và `1` test `test_live_gemini_material_auto_tagging_optional` skip theo cấu hình tùy chọn. Toàn bộ `67` unit/API/BKT/DAG/material-tagging tests không phụ thuộc Docker đều **PASS 100%**.

---

## 21. Git Safety, Xác nhận không thay đổi Production & Verdict

- **Git status thực tế:** Nhánh `main` tại commit `d6639d3 Initial commit`, `git diff --stat` trống (không sửa bất kỳ tệp nào đã commit; không chạy `commit`, `push`, `reset`, `clean`, `checkout`, `stash`).
- **Xác nhận Production:** `src/ai-service/`, `src/api/`, `src/web/`, `datasets/`, database schema, migration, Docker và các đầu ra Stage 1–4 hoàn toàn nguyên vẹn; `settings.bkt_p_*` giữ nguyên `(0.25, 0.15, 0.25, 0.10, 0.03)` và ngưỡng `0.70`.
- **Verdict cuối cùng:** **`PASS WITH LIMITATIONS`**
  - **Lý do đạt `PASS` về kỹ thuật/thuật toán:** Thuật toán BKT 5 tham số + Forget + Missing Emission khớp tuyệt đối với công thức production, hội tụ đơn điệu `0` vi phạm LL trên toàn bộ `55` lần chạy, khôi phục chính xác ground truth trên các kịch bản có thông tin thời gian (`S1..S4, S7, S9`), tái lập `0.0` drift, ablation chỉ rõ rủi ro của `F0/F3`, và tổng hợp công bằng Stage 4 trên `49/49` Phase 5 tests PASS.
  - **Lý do giữ `WITH LIMITATIONS`:** Dữ liệu thực hiện tại trong repo thiếu cặp `(timestamp + correct)` đồng thời nên chưa định danh được `P(F)` trên dữ liệu học thật; kịch bản `S6`/`S7` chạm trần `150` vòng lặp trước dung sai `1e-7`; và `S10` cho thấy nếu thiếu quan sát sau khoảng nghỉ thì `P(F)` bất khả định danh — do đó chưa đủ cơ sở để thay đổi tham số production.

**Stage 5 hoàn tất. Dừng lại hoàn toàn trước Phase 6 — chờ phê duyệt của người dùng.**
