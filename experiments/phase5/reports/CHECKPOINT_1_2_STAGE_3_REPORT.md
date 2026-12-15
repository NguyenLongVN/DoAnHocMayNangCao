# BÁO CÁO PHASE 5 – CHECKPOINT 1.2 / STAGE 3
## Triển khai Mô hình BKT 4 Tham số & Thuật toán EM (Hỗ trợ Missing Emission)

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 5 – BKT Research & Optimization  
**Checkpoint:** 1.2 — **Stage:** 3 (BKT 4 Parameters & EM Implementation)  
**Ngày thực hiện:** 2026-12-09  
**Chế độ:** Nghiên cứu ngoại tuyến (`Offline Research Only`) — Chưa huấn luyện trên toàn bộ Timeline A/B  
**Verdict:** **`PASS`** (Dừng hoàn toàn tại Stage 3 — chờ phê duyệt để chuyển sang Stage 4)

---

## 1. Mục tiêu Stage 3

Xây dựng và kiểm chứng thuật toán mô hình **Bayesian Knowledge Tracing (BKT) 4 tham số** (`P(L0)`, `P(T)`, `P(G)`, `P(S)`) kết hợp **Expectation-Maximization (EM)** trong vùng nghiên cứu độc lập `experiments/phase5/`, đáp ứng các yêu cầu kỹ thuật trọng tâm:
1. Chuẩn hóa công thức Forward-Backward có scale ổn định số trên từng cặp `(student_id, skill_id)` độc lập, sắp theo `student_interaction_index`.
2. Hỗ trợ chuẩn xác **missing emission** (`label_observed=False`, `correct=None`) cho các tương tác fractional trong Timeline B, tuyệt đối không đánh đồng `None` thành `0`.
3. Tách rõ thành cấu hình hai chế độ xử lý chuyển trạng thái sau tương tác không nhãn: `missing_label_transition = "learn"` (phương án chính) và `"no_learn"` (phương án đối chứng).
4. Kiểm thử đầy đủ qua bộ test toán học, synthetic ground-truth recovery, ổn định số, ràng buộc/nghiệm suy biến và cách ly production — **chưa chạy EM chính thức trên toàn bộ Timeline A/B**.

---

## 2. Các file đã đọc

- Tài liệu & mã nguồn Stage 2 (Read-only):
  - `experiments/phase5/README.md`
  - `experiments/phase5/sequence_builder/schemas.py`
  - `experiments/phase5/sequence_builder/builder.py`
  - `experiments/phase5/sequence_builder/validation.py`
  - `experiments/phase5/reports/CHECKPOINT_1_2_STAGE_2_REPORT.md`
  - `experiments/phase5/outputs/checkpoint_1_2/metadata/sequence_summary.json`
  - `experiments/phase5/outputs/checkpoint_1_2/validation/alignment_report.json`
- Mã nguồn BKT production (Read-only để đối chiếu công thức, không ghi đè):
  - `src/ai-service/app/config.py`
  - `src/ai-service/app/scoring/schemas.py`
  - `src/ai-service/app/scoring/bkt_engine.py`
  - `src/ai-service/app/scoring/replay.py`

---

## 3. Các file đã tạo / chỉnh sửa

Toàn bộ tệp tạo mới chỉ nằm trong `experiments/phase5/`:

### Tạo mới
- Gói thuật toán `experiments/phase5/bkt/`:
  - `experiments/phase5/bkt/__init__.py`
  - `experiments/phase5/bkt/schemas.py` (`Bkt4Params`, `SequenceData`, `EmConfig`, `EmIterationRecord`, `EmRunResult`, `EmMultiSeedResult`)
  - `experiments/phase5/bkt/emissions.py` (`compute_emission_probs`, `should_apply_learning_transition`)
  - `experiments/phase5/bkt/forward_backward.py` (`forward_backward_sequence`, `SequenceForwardBackwardResult`)
  - `experiments/phase5/bkt/constraints.py` (`clip_probability`, `clip_params`, `check_parameter_constraints`)
  - `experiments/phase5/bkt/initialization.py` (`generate_initial_params_list`)
  - `experiments/phase5/bkt/em.py` (`group_dataframe_to_sequences`, `evaluate_total_log_likelihood`, `fit_bkt_em_single`, `fit_bkt_em_multiseed`)
  - `experiments/phase5/bkt/diagnostics.py` (`generate_synthetic_bkt_sequences`, `evaluate_synthetic_recovery`, `mask_sequences_missing`)
- Script kiểm thử & chẩn đoán:
  - `experiments/phase5/scripts/validate_stage_3.py`
- Bộ unit tests Stage 3 (7 tệp):
  - `experiments/phase5/tests/test_bkt_emissions.py`
  - `experiments/phase5/tests/test_forward_backward.py`
  - `experiments/phase5/tests/test_em_missing_labels.py`
  - `experiments/phase5/tests/test_em_convergence.py`
  - `experiments/phase5/tests/test_parameter_constraints.py`
  - `experiments/phase5/tests/test_numerical_stability.py`
  - `experiments/phase5/tests/test_production_isolation.py`
- Dữ liệu chẩn đoán JSON trong `experiments/phase5/outputs/checkpoint_1_2/stage_3/`:
  - `synthetic/synthetic_ground_truth.json`
  - `synthetic/synthetic_validation_results.json`
  - `diagnostics/em_convergence_summary.json`
  - `diagnostics/parameter_constraint_summary.json`
  - `diagnostics/missing_label_validation.json`
  - `metadata/stage_3_config.json`
- Báo cáo: `experiments/phase5/reports/CHECKPOINT_1_2_STAGE_3_REPORT.md`

### Chỉnh sửa
- **Không chỉnh sửa bất kỳ file nào** trong `src/ai-service/`, `src/api/`, `src/web/`, `datasets/`, database schema, hay đầu ra/báo cáo của Checkpoint 1.1 và Stage 2.

---

## 4. Kiến trúc BKT 4 Tham số

Mô hình sử dụng HMM 2 trạng thái ẩn cho từng cặp `(student_id, skill_id)` độc lập (`U = 0`: Chưa biết kiến thức, `K = 1`: Đã biết kiến thức), cố định không có quên (`P(F) = 0.0` không nằm trong EM Stage 3):

- `P(L0)`: Xác suất ở trạng thái `K` trước tương tác đầu tiên (`pi = [1 - P(L0), P(L0)]`).
- `P(T)`: Xác suất chuyển `U -> K` sau cơ hội học (`P(K -> U) = 0`, `P(K -> K) = 1`).
- `P(G)`: Xác suất đoán đúng khi ở trạng thái `U`.
- `P(S)`: Xác suất trả lời sai khi ở trạng thái `K`.

Thứ tự cập nhật cho chuỗi quan sát đầy đủ nhãn khớp 100% với hàm `step_bkt(..., p_f=0.0)` của production (`bayesian_update` → `apply_learning_transition`), đã được xác minh sai số `< 1e-12` trong `test_production_isolation.py`.

---

## 5. Công thức Forward-Backward (Ổn định số bằng hệ số tỷ lệ Rabiner)

Để tránh underflow trên chuỗi dài hàng nghìn bước, sử dụng chuẩn hóa theo từng bước thời gian $t$:

- **Emission $e_t(s)$:**
  - Nếu có nhãn $y_t = 1$: $e_t(U) = P(G),\; e_t(K) = 1 - P(S)$
  - Nếu có nhãn $y_t = 0$: $e_t(U) = 1 - P(G),\; e_t(K) = P(S)$
  - Nếu không có nhãn (`label_observed = False`): $e_t(U) = 1.0,\; e_t(K) = 1.0$
- **Ma trận chuyển $A^{(t)}$ từ $t$ sang $t+1$:**
  - Nếu bước $t$ kích hoạt học tập (`learn_mask[t] == True`): $A^{(t)} = \begin{pmatrix} 1 - P(T) & P(T) \\ 0 & 1 \end{pmatrix}$
  - Nếu không (`learn_mask[t] == False`): $A^{(t)} = I_2$
- **Forward ($\alpha_t$):**
  - Tại $t = 0$: $\tilde{\alpha}_0(s) = \pi(s) e_0(s),\; c_0 = \sum_s \tilde{\alpha}_0(s),\; \alpha_0(s) = \tilde{\alpha}_0(s) / c_0$.
  - Tại $t \ge 1$: $\text{pred}_t(s') = \sum_s \alpha_{t-1}(s) A^{(t-1)}_{s,s'}$ (chính là dự báo **trước** khi thấy nhãn $t$, không rò rỉ nhãn tương lai); $\tilde{\alpha}_t(s') = \text{pred}_t(s') e_t(s'),\; c_t = \sum_{s'} \tilde{\alpha}_t(s'),\; \alpha_t = \tilde{\alpha}_t / c_t$.
  - **Log-likelihood:** $\ell = \sum_{t=0}^{T-1} \log(c_t)$. Với bước không nhãn, $e_t = [1, 1] \Rightarrow c_t = 1 \Rightarrow \log(c_t) = 0$ (không đóng góp vào likelihood).
- **Backward ($\beta_t$):**
  - $\beta_{T-1}(s) = 1.0$; với $t = T-2 \dots 0$: $\beta_t(s) = \frac{1}{c_{t+1}} \sum_{s'} A^{(t)}_{s,s'} e_{t+1}(s') \beta_{t+1}(s')$.
- **Posterior trạng thái & chuyển trạng thái:**
  - $\gamma_t(s) = \alpha_t(s) \beta_t(s)$ (chuẩn hóa tổng bằng $1$).
  - $\xi_t(s, s') = \frac{\alpha_t(s) A^{(t)}_{s,s'} e_{t+1}(s') \beta_{t+1}(s')}{c_{t+1}}$ (chuẩn hóa tổng bằng $1$).

Độ chính xác công thức đã được đối chiếu trùng khớp sai số $< 10^{-12}$ với phép vét cạn toàn bộ $2^T$ quỹ đạo ẩn trong `test_forward_backward.py`.

---

## 6. Công thức E-step và M-step

Trên tập các chuỗi độc lập $m = 1 \dots M$:

- **E-step:** Chạy Forward-Backward trên từng chuỗi để thu $\gamma^{(m)}_t(s)$ và $\xi^{(m)}_t(s, s')$.
- **M-step:**
  - $P(L_0)^{\text{new}} = \frac{1}{M} \sum_{m=1}^{M} \gamma^{(m)}_0(K)$
  - $P(T)^{\text{new}} = \frac{\sum_m \sum_{t \in \mathcal{L}_m} \xi^{(m)}_t(U, K)}{\sum_m \sum_{t \in \mathcal{L}_m} (\xi^{(m)}_t(U, U) + \xi^{(m)}_t(U, K))}$, trong đó $\mathcal{L}_m \subseteq \{0, \dots, T_m - 2\}$ chỉ gồm các bước có cơ hội chuyển học tập (không bao giờ đếm bước cuối chuỗi).
  - $P(G)^{\text{new}} = \frac{\sum_m \sum_{t \in \mathcal{O}_m,\; y^{(m)}_t = 1} \gamma^{(m)}_t(U)}{\sum_m \sum_{t \in \mathcal{O}_m} \gamma^{(m)}_t(U)}$
  - $P(S)^{\text{new}} = \frac{\sum_m \sum_{t \in \mathcal{O}_m,\; y^{(m)}_t = 0} \gamma^{(m)}_t(K)}{\sum_m \sum_{t \in \mathcal{O}_m} \gamma^{(m)}_t(K)}$
  - Trong đó $\mathcal{O}_m = \{t : \text{label\_observed}^{(m)}_t = \text{True}\}$ — **toàn bộ tương tác không nhãn bị loại hoàn toàn khỏi tử số và mẫu số của $P(G), P(S)$**. Khi mẫu số $\le 10^{-12}$ (vd chuỗi toàn độ dài 1 hoặc toàn bộ mất nhãn), giữ nguyên tham số cũ và ghi cảnh báo `ZERO_DENOM_*`, không chia cho 0.

---

## 7. Cách xử lý Missing Emission

- Không chuyển `correct = None` thành `0` hoặc `1`.
- Gán `e_t = (1.0, 1.0)` khi `label_observed = False` để bước lọc Bayesian giữ nguyên phân bố posterior trước tương tác, đồng thời loại bước này khỏi thống kê emission $P(G)/P(S)$ và log-likelihood quan sát ($c_t = 1.0 \Rightarrow \log c_t = 0$).

---

## 8. So sánh hai chế độ `learn` và `no_learn`

| Khía cạnh | Chế độ `"learn"` (phương án chính) | Chế độ `"no_learn"` (đối chứng) |
|---|---|---|
| Giả định | Tương tác fractional vẫn là một cơ hội học (cho phép $U \to K$ với xác suất $P(T)$) | Tương tác fractional không tạo chuyển trạng thái học tập ($A^{(t)} = I_2$) |
| Chuỗi mẫu `[0, None, None, 1]` (`L0=0.25, T=0.20, G=0.20, S=0.10`) | `prior_mastery`: `[0.25, 0.232, 0.3856, 0.50848]`, LL = `-1.0571` | `prior_mastery`: `[0.25, 0.232, 0.232, 0.232]`, LL = `-1.4850` (tương đương giữ nguyên trạng thái như xóa hàng nhưng giữ đúng index) |
| Khi sinh dữ liệu theo `"learn"` (20% missing, `P(T)_true = 0.15`) | Ước lượng `P(T) = 0.1583`, `P(L0) = 0.2620` (khớp sát) | Ước lượng lệch tăng thành `P(T) = 0.1878`, `P(L0) = 0.2958` (vì số bước học bị nén) |

**Ghi chú phương pháp luận:** Chưa thể kết luận chế độ nào đúng hơn trên học sinh thật khi chưa chạy đánh giá trên Timeline B của ASSISTments ở Stage 4; hai chế độ được giữ song song qua tham số cấu hình tường minh `missing_label_transition`.

---

## 9. Ràng buộc tham số

- **Ổn định số (`eps = 1e-6`):** Mọi tham số được clip vào khoảng $[\varepsilon, 1 - \varepsilon] = [10^{-6}, 1 - 10^{-6}]$ tại M-step để tránh $\log(0)$ và chia cho 0.
- **Ràng buộc nhận dạng ngữ nghĩa:** $P(G) + P(S) < 1.0$ (bảo đảm $P(\text{đúng} \mid K) > P(\text{đúng} \mid U)$).
- **Cảnh báo sát biên:** Ghi `boundary_warnings` nếu bất kỳ tham số nào $\le 10^{-4}$ hoặc $\ge 1 - 10^{-4}$, hoặc khi $P(G) \ge 0.5$ hay $P(S) \ge 0.5$.

---

## 10. Cách xử lý nghiệm suy biến

- **Không ép giá trị tùy tiện:** Trong M-step, không chỉnh sửa nhân tạo $P(G)$ hay $P(S)$ để ép đạt $P(G) + P(S) < 1.0$.
- **Lọc tại bước chọn Multi-seed:** Tất cả các lần khởi tạo (cả hợp lệ và suy biến) đều được lưu lại để chẩn đoán. Khi chọn nghiệm tốt nhất (`best_run`), chỉ xét trong nhóm nghiệm thỏa mãn ràng buộc (`is_valid_constraint == True`, ưu tiên các lần `converged == True`). Nếu toàn bộ các lần chạy đều suy biến (vd trên dữ liệu nhiễu ngẫu nhiên không có cấu trúc học tập, đã kiểm thử trong `test_parameter_constraints.py`), `best_run` trả về `None` thay vì trả kết quả giả.

---

## 11. Kết quả kiểm thử Synthetic (`validate_stage_3.py`)

Chạy EM 5 lần khởi tạo (`max_iterations = 150`, `tolerance = 1e-6`, `seed = 42`):

| Kịch bản Synthetic | Ground Truth `(L0, T, G, S)` | Kết quả EM `(L0, T, G, S)` | Sai số tuyệt đối lớn nhất (`max_abs_err`) | Hội tụ / Suy biến |
|---|---|---|---|---|
| **Full `0%` missing** (`800` HS × `15` bước) | `(0.25, 0.15, 0.20, 0.10)` | `(0.2405, 0.1535, 0.2174, 0.0994)` | **`0.0174`** | `5/5` hội tụ, `0` suy biến, `0` vi phạm LL |
| **`20%` missing (`learn` → `learn`)** | `(0.25, 0.15, 0.20, 0.10)` | `(0.2620, 0.1583, 0.2064, 0.0984)` | **`0.0120`** | `5/5` hội tụ, `0` suy biến, `0` vi phạm LL |
| **`20%` missing (`no_learn` → `no_learn`)** | `(0.25, 0.15, 0.20, 0.10)` | `(0.2640, 0.1348, 0.2086, 0.1053)` | **`0.0152`** | `5/5` hội tụ, `0` suy biến, `0` vi phạm LL |
| **Mẫu nhỏ & lệch** (`50` HS × `5` bước, `15%` missing, `L0=0.80`) | `(0.80, 0.10, 0.25, 0.05)` | `(0.7659, 0.3187, 0.3217, 0.0310)` | **`0.2187`** (lệch ở `P(T)`) | `5/5` hội tụ — ghi nhận hạn chế nhận dạng khi mẫu ngắn & lệch |

---

## 12. Kết quả Unit Tests (`experiments/phase5`)

Lệnh: `Set-Location E:\nam4\DA-hocmay\experiments\phase5; pytest -v`
- **Tổng kết quả:** **`36 passed, 0 failed, 0 skipped`** (`61.08s`):
  - Nhóm 1 – Emission (`test_bkt_emissions.py`): `2 passed`
  - Nhóm 2 – Forward-Backward (`test_forward_backward.py`): `9 passed` (bao gồm đối chiếu exact $2^T$ brute-force và chuỗi dài 600)
  - Nhóm 3 – EM & Missing Labels (`test_em_missing_labels.py`, `test_em_convergence.py`): `5 passed`
  - Nhóm 4 – Constraints & Degeneracy (`test_parameter_constraints.py`): `3 passed` (gồm zero-denom guard, boundary, label-switch filter trên dữ liệu nhiễu & có cấu trúc)
  - Nhóm 5 – Numerical Stability (`test_numerical_stability.py`): `1 passed` (chuỗi dài `2,500`, xác suất `1e-5`, không NaN/Inf/âm)
  - Nhóm 6 – Production Isolation (`test_production_isolation.py`): `2 passed` (khớp công thức `step_bkt` production khi `p_f=0.0` tới `1e-12`)
  - Regression Checkpoint 1.1 & Stage 2: `14 passed` (`test_preprocessing.py`, `test_split.py`, `test_student_interaction_index.py`, `test_timeline_a.py`, `test_timeline_b.py`, `test_timeline_alignment.py`, `test_split_integrity.py`, `test_fractional_observations.py`).

---

## 13. Kết quả Production Regression (`src/ai-service`)

Lệnh: `Set-Location E:\nam4\DA-hocmay\src\ai-service; pytest -v -m "not skip"`
- **Kết quả:** **`75 passed, 1 skipped, 0 failed`** (`9.23s`; `1 skipped` là test optional Live Gemini do không cấu hình `GEMINI_API_KEY`). Không có bất kỳ regression nào ở Phase 1–4.

---

## 14. Kiểm tra an toàn Git

Chạy `git branch --show-current`, `git log -1 --oneline`, `git diff --stat`, `git status --short`:
- Branch hiện tại: `main`, commit `d6639d3 Initial commit`.
- `git diff --stat`: Trống (không có tệp tracked nào bị chỉnh sửa).
- `git status --short`: Chỉ bổ sung thư mục/tệp bên trong `experiments/phase5/`; không có tệp mới hay sửa đổi ngoài `experiments/phase5/`; không tự động commit, push hay tạo PR.

---

## 15. Xác nhận Production và dữ liệu Stage 1/2 bất biến

- Xác nhận **`src/ai-service/`**, `src/api/`, `src/web/`, `datasets/`, database/Docker và bộ tham số baseline `(0.25, 0.15, 0.25, 0.10, 0.03)` cùng ngưỡng `0.70` hoàn toàn bất biến.
- Xác nhận toàn bộ output Checkpoint 1.1 (`outputs/assistments/`) và Stage 2 (`timeline_a/`, `timeline_b/`, `sequence_summary.json`, `alignment_report.json`) còn nguyên vẹn, chưa chỉnh sửa.
- Xác nhận **Stage 3 chưa thực hiện huấn luyện EM chính thức trên toàn bộ Timeline A/B**.

---

## 16. Những hạn chế chưa giải quyết

1. **Nhạy với cỡ mẫu nhỏ & phân bố lệch:** Như thấy ở kịch bản `50` học sinh × `5` bước (`L0 = 0.80`), khi có ít học sinh khởi đầu ở trạng thái `U`, ước lượng `P(T)` có sai số cao (`0.2187`). Cần kiểm tra cẩn thận theo từng `skill_id` ở Stage 4 vì một số skill ít dữ liệu có thể gặp hiện tượng tương tự.
2. **Hiệu năng vòng lặp EM thuần Python cho Stage 4:** Với `124,359` chuỗi trong Timeline A/B (`~501k` tương tác Train × `100` skills), vòng lặp tuần tự theo từng chuỗi Python có thể chạy chậm nếu không nhóm vector hóa theo độ dài/batch hoặc phân chia song song theo skill — cần tối ưu hóa (giữ nguyên toán học đã kiểm chứng) khi triển khai Stage 4.
3. **Chưa có kết luận thực nghiệm cho ASSISTments:** Chưa có bộ tham số tốt nhất cho ASSISTments vì Stage 4 chưa chạy; dữ liệu synthetic chỉ chứng minh tính đúng đắn của thuật toán trong điều kiện mô phỏng.

---

## 17. Verdict và Đề xuất Stage 4

- **Verdict Stage 3:** **`PASS`** — Đáp ứng 100% tiêu chí nghiệm thu (`BKT 4 tham số`, `Forward-Backward` khớp brute-force `< 1e-12`, `EM` hỗ trợ missing emission với cả hai chế độ `learn`/`no_learn`, `36/36` tests Phase 5 PASS, `75/75` production regression PASS, production & Stage 1/2 bất biến).
- **Đề xuất Stage 4 — BKT Training Experiments trên Timeline A/B:**
  1. Fit EM đa hạt giống (`multi-seed`) cho **Timeline A**, **Timeline B (`mode="learn"`)**, và **Timeline B (`mode="no_learn"`)** chỉ trên tập **Train (`13,545` học sinh)** (có thể xem xét fit toàn cục 4 tham số và/hoặc theo từng `skill_id` sau khi được phê duyệt rõ cấu hình).
  2. Chọn mô hình trên **Validation (`2,902` học sinh)** bằng NLL / Log-Likelihood / Brier / ROC-AUC / Calibration (tính thuần trên quan sát có nhãn và dự báo trước emission — zero leakage).
  3. Khóa mô hình và đánh giá một lần cuối trên **Test (`2,903` học sinh)**.

**Đang dừng hoàn toàn tại Stage 3 — Chờ phê duyệt của bạn để chuyển sang Stage 4.**
