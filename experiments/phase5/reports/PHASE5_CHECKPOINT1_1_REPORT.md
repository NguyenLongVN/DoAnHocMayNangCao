# PHASE 5 – CHECKPOINT 1.1 REPORT
## ASSISTments Preprocessing & Student-Grouped Split

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 5 – Offline BKT Optimization & Forget Validation  
**Checkpoint:** 1.1 – ASSISTments Preprocessing & Student-Grouped Split  
**Ngày thực hiện:** 2026-12-09  
**Random Seed:** `42`  
**License Status:** `License verification: DEFERRED / NOT VERIFIED`  
**Verdict:** **`PASS`** (Dừng tại Checkpoint 1.1 — chờ phê duyệt để chuyển sang Checkpoint 1.2)

---

## 1. Executive Summary

- **Mục tiêu:** Xác thực lại bộ dữ liệu ASSISTments 2015, xây dựng pipeline tiền xử lý độc lập cho cả hai phương án xử lý nhãn (**Experiment A – Threshold `0.70`** và **Experiment B – Strict Binary**), trích xuất tập học sinh chung đủ điều kiện (**Common Student Cohort**), và thực hiện chia tập **Train / Validation / Test (`70% / 15% / 15%`) theo `student_id`** không rò rỉ dữ liệu.
- **Kết quả nổi bật:**
  - Bộ dữ liệu gốc (`708,631` bản ghi, `19,917` học sinh, `100` `sequence_id`) khớp 100% với số liệu Checkpoint 0 (`0` null, `0` duplicate, `log_id` đơn điệu 100%).
  - **Experiment A (`A_full`):** Giữ toàn bộ `708,631` bản ghi (bao gồm `24,830` fractional), tỷ lệ nhãn `1` đạt `70.6526%`.
  - **Experiment B (`B_full`):** Loại `24,830` (`3.5039%`) bản ghi fractional → còn `683,801` bản ghi trên `19,840` học sinh (`77` học sinh bị loại hết tương tác), tỷ lệ nhãn `1` tăng lên `73.1761%`.
  - **Common Cohort (`min_interactions >= 2`, `min_distinct_skills >= 1` trong cả A & B):** **`19,350` học sinh chung**, tương ứng `A_common` (`707,954` dòng) và `B_common` (`683,311` dòng).
  - **Student-Grouped Split (`70/15/15`, seed `42`):** Train `13,545` (`70.000%`), Val `2,902` (`14.997%`), Test `2,903` (`15.003%`) — **Zero student leakage**, **100% student parity giữa `A_common` và `B_common`**, và cả `100` `skill_id` đều có mặt ở cả 3 split.
- **Kiểm thử & An toàn:** `7/7` unit tests Checkpoint 1.1 PASS (`0.93s`); `75/75` tests Phase 1–4 PASS (`1` Live Gemini skipped); không sửa `src/`, `datasets/`, `reports/` hay cấu hình production, không auto-commit/push.

---

## 2. Dataset Validation (Đối chiếu với Checkpoint 0)

Chạy kiểm tra độc lập bằng `experiments/phase5/src/data_loader.py` trên `datasets/phase5/assistments/2015_100_skill_builders_main_problems.csv`:

| Chỉ tiêu kiểm tra | Giá trị đo thực tế (Checkpoint 1.1) | Giá trị Checkpoint 0 | Đối chiếu |
|---|---:|---:|---|
| Tổng số rows | `708,631` | `708,631` | Khớp 100% |
| Tổng số `user_id` duy nhất | `19,917` | `19,917` | Khớp 100% |
| Tổng số `sequence_id` duy nhất | `100` | `100` | Khớp 100% |
| Số `log_id` duy nhất | `708,631` | `708,631` | Khớp 100% |
| Số cặp `(user_id, sequence_id)` | `124,936` | `124,936` | Khớp 100% |
| Null values (cả 4 cột) | `0` | `0` | Khớp 100% |
| Exact duplicate rows | `0` | `0` | Khớp 100% |
| Duplicate `log_id` | `0` | `0` | Khớp 100% |
| `log_id <= 0` | `0` | — | Hợp lệ 100% |
| `log_id` không đơn điệu theo file order trong user | `0` | `0` | Khớp 100% |
| Số lượng `correct == 0.0` | `183,422` (`25.8840%`) | `183,422` | Khớp 100% |
| Số lượng `correct == 1.0` | `500,379` (`70.6121%`) | `500,379` | Khớp 100% |
| Số lượng fractional (`0 < correct < 1`) | `24,830` (`3.5039%`) | `24,830` | Khớp 100% |
| Min / Max / Mean `correct` | `0.0` / `1.0` / `0.725502` | `0.0` / `1.0` / `0.725502` | Khớp 100% |
| Interactions / student (min / median / mean / p95 / max) | `1` / `21.0` / `35.58` / `116.0` / `632` | Khớp chính xác | Khớp 100% |
| Interactions / (student, sequence) (min / median / mean / p95 / max) | `1` / `4.0` / `5.67` / `14.0` / `130` | Khớp chính xác | Khớp 100% |

---

## 3. Experiment A Preprocessing (`Threshold >= 0.70`)

- **Quy tắc ánh xạ:** `student_id <- user_id`, `skill_id <- sequence_id`, `interaction_order <- log_id`, `raw_score <- correct` (giữ nguyên float64 gốc, không làm tròn), `correct <- 1 if raw_score >= 0.70 else 0`.
- **Lưu ý ranh giới:** Không tự tạo timestamp; không tự tạo `question_id`; không coi `sequence_id` là production `topic_id`.
- **Thống kê kết quả `A_full`:**
  - Số bản ghi: **`708,631`** (`0` dòng bị loại)
  - Số học sinh: **`19,917`** | Số skill: **`100`**
  - Nhãn `correct == 1`: **`500,666` (`70.6526%`)** | Nhãn `correct == 0`: **`207,965` (`29.3474%`)**
  - Điểm thập phân được giữ nguyên trong `raw_score`: `24,830` dòng (`287` dòng `>= 0.70` ánh xạ thành `1`; `24,543` dòng `< 0.70` ánh xạ thành `0`).
  - `raw_score` trung bình: `0.725502`.

---

## 4. Experiment B Preprocessing (`Strict Binary: 1.0 / 0.0`)

- **Quy tắc:** Chỉ giữ `raw_score == 1.0` → `1` và `raw_score == 0.0` → `0`; **loại toàn bộ giá trị fractional**, tuyệt đối không làm tròn.
- **Thống kê kết quả `B_full`:**
  - Số dòng trước lọc: `708,631`
  - Số dòng bị loại (fractional): **`24,830` (`3.5039%`)**
  - Số dòng sau lọc: **`683,801`**
  - Số học sinh trước lọc: `19,917` → sau lọc: **`19,840`** (**`77` học sinh bị mất toàn bộ tương tác**, không còn dòng hợp lệ nào)
  - Số skill còn lại: **`100`** (`100/100` skill được giữ nguyên)
  - Phân phối nhãn sau lọc: `correct == 1`: **`500,379` (`73.1761%`)**, `correct == 0`: **`183,422` (`26.8239%`)**.

---

## 5. Fractional Score Analysis

| Giá trị `raw_score` gốc | Số lượng | Tỷ lệ trên toàn tập (%) | Ánh xạ Experiment A (`>= 0.70`) | Xử lý Experiment B |
|---:|---:|---:|---|---|
| `0.666666667` | `15,981` | `2.2552%` | `0` | Loại |
| `0.333333333` | `8,383` | `1.1830%` | `0` | Loại |
| `0.75` | `282` | `0.0398%` | `1` | Loại |
| `0.5` | `101` | `0.0143%` | `0` | Loại |
| `0.25` | `75` | `0.0106%` | `0` | Loại |
| `0.9` | `3` | `0.0004%` | `1` | Loại |
| `0.8` | `2` | `0.0003%` | `1` | Loại |
| `0.2` | `2` | `0.0003%` | `0` | Loại |
| `0.1` | `1` | `0.0001%` | `0` | Loại |
| **Tổng fractional** | **`24,830`** | **`3.5039%`** | **`287` → `1`, `24,543` → `0`** | **Loại 100%** |

Nhận xét: Giá trị `0.666666667` (`2/3`) và `0.333333333` (`1/3`) chiếm `98.12%` tổng số dòng fractional. Với ngưỡng `0.70` của Phase 1, gần như toàn bộ fractional (`98.84%`) bị gán nhãn `0`; khi Experiment B loại hoàn toàn nhóm này, tỷ lệ dương (`positive_rate`) tăng từ `70.65%` lên `73.18%`.

---

## 6. Common Student Cohort (`A_common` & `B_common`)

- **Ngưỡng lọc đã khóa trong `config/assistments.yaml` (trước khi chạy split):**
  - `min_interactions_per_student = 2` (vì đánh giá dự báo bước kế tiếp trong BKT cần ít nhất 2 quan sát/học sinh để hình thành ít nhất 1 chuyển trạng thái; học sinh chỉ còn 1 dòng sau khi lọc fractional ở B sẽ không đủ dữ liệu chuỗi công bằng giữa A và B).
  - `min_distinct_skills_per_student = 1` (không loại học sinh chỉ học 1 skill).
- **Diễn biến lọc tập học sinh:**
  - Học sinh có `>= 1` dòng trong `A_full`: `19,917` | đủ ngưỡng `>= 2` dòng trong A: `19,424` (`493` chỉ có 1 dòng).
  - Học sinh có `>= 1` dòng trong `B_full`: `19,840` (`77` mất 100% dòng khi lọc fractional) | đủ ngưỡng `>= 2` dòng trong B: `19,350` (`490` chỉ còn 1 dòng).
  - **Tập học sinh chung (`common_eligible` = A ∩ B thỏa ngưỡng ở cả hai):** **`19,350` học sinh** (loại tổng `567` học sinh khỏi `A_full` và `490` học sinh khỏi `B_full`).

---

## 7. Full-Data vs Common-Cohort Analysis

| Tập dữ liệu | Số rows | Số học sinh | Số skills | Fractional count | Positive rate (%) | Interactions/student (min / median / mean / max) |
|---|---:|---:|---:|---:|---:|---|
| **`A_full`** | `708,631` | `19,917` | `100` | `24,830` | `70.6526%` | `1 / 21.0 / 35.58 / 632` |
| **`B_full`** | `683,801` | `19,840` | `100` | `0` | `73.1761%` | `1 / 20.0 / 34.47 / 618` |
| **`A_common`** | `707,954` | `19,350` | `100` | `24,643` | `70.7098%` | `2 / 22.0 / 36.59 / 632` |
| **`B_common`** | `683,311` | `19,350` | `100` | `0` | `73.2181%` | `2 / 21.0 / 35.31 / 618` |

Nhận xét: Dù loại `567` học sinh đơn lẻ (`2.85%` số học sinh), **`A_common` giữ lại tới `99.904%` tổng số interactions của `A_full`** (`707,954 / 708,631`), bảo đảm kết quả so sánh trên tập chung đại diện sát cho toàn bộ dữ liệu.

---

## 8. Train / Validation / Test Split (`seed = 42`)

- **Phương pháp:** Sắp xếp tăng dần danh sách `19,350` `student_id` chung → hoán vị tất định bằng `numpy.random.default_rng(42)` → cắt theo `n_train = round(0.70 * N) = 13,545`, `n_val = round(0.15 * N) = 2,902`, `n_test = N - n_train - n_val = 2,903`. Áp dụng **cùng danh sách `student_id`** lên cả `A_common` và `B_common`.

| Split | Students (% / sai lệch) | `A_common` Rows (% / pos rate / skills) | `B_common` Rows (% / pos rate / skills) |
|---|---|---|---|
| **Train** | `13,545` (`70.000%` / `0.000 pp`) | `501,392` (`70.82%` / `70.85%` / `100`) | `484,083` (`70.84%` / `73.33%` / `100`) |
| **Validation** | `2,902` (`14.997%` / `-0.003 pp`) | `103,724` (`14.65%` / `70.22%` / `100`) | `100,134` (`14.65%` / `72.71%` / `100`) |
| **Test** | `2,903` (`15.003%` / `+0.003 pp`) | `102,838` (`14.53%` / `70.52%` / `100`) | `99,094` (`14.50%` / `73.17%` / `100`) |
| **Tổng cộng** | **`19,350` (`100.0%`)** | **`707,954` (`100.0%`)** | **`683,311` (`100.0%`)** |

---

## 9. Student Leakage Verification

- `a_b_exact_student_parity_across_all_splits`: **`True`** (tập `student_id` trong Train/Val/Test của `A_common` và `B_common` trùng khớp 1-1).
- Giao thoa học sinh giữa các split (`train ∩ val`, `train ∩ test`, `val ∩ test`) cho cả A và B: **`0 / 0 / 0`** (`zero_student_leakage = True`).
- Danh sách học sinh và thống kê đầy đủ được lưu tại `experiments/phase5/outputs/assistments/split_metadata/` (`train_students.csv`, `val_students.csv`, `test_students.csv`, `split_students.json`, `checkpoint1_1_summary.json`).

---

## 10. Unit Test Results

1. **Unit tests mới cho Checkpoint 1.1 (`Set-Location E:\nam4\DA-hocmay\experiments\phase5; pytest -v`):**
   - **`7 passed, 0 failed, 0 skipped`** (`0.93s`):
     - `test_preprocessing.py`: 4 passed (threshold `0.70` & boundary `0.699999`, strict binary & non-rounding fractional drop, null/out-of-range/duplicate handling, common cohort intersection).
     - `test_split.py`: 3 passed (student-grouped split zero leakage & A/B parity, reproducibility independent of row order, persisted Parquet/JSON invariants).
2. **Regression tests production (`Set-Location E:\nam4\DA-hocmay\src\ai-service; pytest -v -m "not skip"`):**
   - **`75 passed, 1 skipped, 0 failed`** (`9.31s`; `1 skipped` là optional Live Gemini test). Không có regression.

---

## 11. File Changes

### Tạo mới (chỉ trong `experiments/phase5/`)
- `experiments/phase5/config/assistments.yaml`
- `experiments/phase5/src/__init__.py`
- `experiments/phase5/src/data_loader.py`
- `experiments/phase5/src/preprocessing.py`
- `experiments/phase5/src/split.py`
- `experiments/phase5/src/run_checkpoint1_1.py`
- `experiments/phase5/tests/test_preprocessing.py`
- `experiments/phase5/tests/test_split.py`
- `experiments/phase5/outputs/.gitignore`
- `experiments/phase5/outputs/assistments/` (Parquet files `A_full`, `B_full`, `A_common`, `B_common` bị ignore bởi `.gitignore` và JSON/CSV metadata trong `split_metadata/`)
- `experiments/phase5/reports/PHASE5_CHECKPOINT1_1_REPORT.md`

### Sửa đổi
- **Không sửa bất kỳ file nào ngoài `experiments/phase5/`** (`src/`, `datasets/`, `reports/`, `docker-compose.yml`, `.env` nguyên vẹn).

---

## 12. Git Safety Verification

- Branch hiện tại: `* main d6639d3 [origin/main] Initial commit`
- Kiểm tra `git status -s` trước và sau Checkpoint 1.1: Không có file nào trong `src/`, `datasets/`, `reports/` bị chỉnh sửa/xóa; các tệp dữ liệu sinh ra (`*.parquet`, `*.csv`) nằm trong `experiments/phase5/outputs/` đã được loại trừ bởi `experiments/phase5/outputs/.gitignore` và `.gitignore` gốc; không thực hiện commit hay push tự động.

---

## 13. Limitations

1. `License verification: DEFERRED / NOT VERIFIED` — hoãn xác minh giấy phép theo quyết định đã khóa.
2. ASSISTments 2015 thiếu timestamp (`submitted_at`), thiếu `question_id` riêng lẻ; `sequence_id` chỉ đóng vai trò proxy kỹ năng trong phạm vi thí nghiệm offline.
3. Trên Experiment B (`B_common`), các giá trị fractional bị loại có thể tạo khoảng trống trong chuỗi tương tác gốc của học sinh (hệ quả tất yếu của việc loại bỏ fractional mà không làm tròn — cần phân tích tác động này trong Checkpoint 1.2).

---

## 14. Verdict

**`PASS`** — Đáp ứng 100% Acceptance Criteria của Checkpoint 1.1 (xác thực CSV khớp Checkpoint 0, A/B preprocessing chính xác, bảo toàn `raw_score`, common student cohort công bằng, split 70/15/15 theo học sinh với `0` leakage, tái lập được, `7/7` unit tests PASS, production & datasets gốc bất biến).

---

## 15. Recommendation for Checkpoint 1.2

Đề xuất chuyển sang **Checkpoint 1.2 — BKT 4-Parameter EM Experiment**:
- Giữ cố định `P(F) = 0.0` cho cả Experiment A và B (do không có timestamp).
- Triển khai module BKT 4 tham số + EM đa hạt giống (`multi-seed initialization`) trong `experiments/phase5/src/bkt.py` và `em.py` với ràng buộc `0 < P(L0), P(T), P(G), P(S) < 1` và `P(G) + P(S) < 1`, chống label switching / parameter degeneracy.
- Đánh giá so sánh công bằng trên cùng tập `A_common` và `B_common` (Train/Val/Test) bằng đầy đủ các metric: Log-likelihood, NLL, Accuracy, Precision, Recall, F1, ROC-AUC, Brier Score và Calibration.

**Đang dừng hoàn toàn tại Checkpoint 1.1 — chờ phê duyệt để bắt đầu Checkpoint 1.2.**
