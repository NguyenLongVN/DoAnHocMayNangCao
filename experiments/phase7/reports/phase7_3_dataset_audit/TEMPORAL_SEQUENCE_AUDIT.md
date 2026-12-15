# KIỂM TOÁN CHUỖI THỜI GIAN (`TEMPORAL_SEQUENCE_AUDIT`)

**Artifact JSON:** [temporal_sequence_audit.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/temporal_sequence_audit.json)

## 1. Thống kê độ dài chuỗi `(student_id, skill_id)`

Trên `2,711,813` quan sát hợp lệ được sắp xếp theo `(user_id, skill_id, start_time, problem_log_id)`:

- **Tổng số chuỗi `(user_id, skill_id)`:** **`378,661`**
- Phân bố độ dài:
  - `len == 1`: `85,340` (`22.54%`)
  - `len == 2`: `45,459` (`12.01%`)
  - **`len >= 3`:** **`247,862` (`65.46%`)**
  - **`len >= 5`:** **`166,609` (`44.00%`)**
  - **`len >= 10`:** **`79,175` (`20.91%`)**
- Thống kê độ dài chuỗi: min `1`, p25 `2`, median **`4`**, mean `7.16`, p75 `8`, p90 `16`, p95 `24`, max `335`.
- Học sinh có **`>= 2` chuỗi dài `>= 3`**: **`21,490` học sinh**; có **`>= 2` chuỗi dài `>= 5`**: **`17,793` học sinh**.

## 2. Phân bố khoảng thời gian giữa 2 quan sát liên tiếp (`delta_days`)

Tổng số bước chuyển liên tiếp trong cùng chuỗi `(user_id, skill_id)`: **`2,333,152`** (`2,333,086` bước có `delta_days > 0`).

- **Toàn bộ bước chuyển (ngày):** min `0.0`, p25 `0.000266` (~23s), median `0.000729` (~63s), mean **`4.6207` ngày**, p75 `0.003461` (~5 phút), p90 **`11.098` ngày**, p95 **`27.200` ngày**, max `361.51` ngày.

| Khoảng thời gian (`gap`) | Số bước chuyển | Tỷ lệ (%) |
|---|---:|---:|
| `== 0` | `66` | `0.003%` |
| `(0, 1 giờ)` | `1,903,525` | `81.586%` |
| `[1 giờ, 6 giờ)` | `15,100` | `0.647%` |
| `[6 giờ, 24 giờ)` | `28,597` | `1.226%` |
| `[1 ngày, 3 ngày)` | `39,685` | `1.701%` |
| `[3 ngày, 7 ngày)` | `65,531` | `2.809%` |
| `[7 ngày, 14 ngày)` | `81,566` | `3.496%` |
| `[14 ngày, 30 ngày)` | `98,289` | `4.213%` |
| `>= 30 ngày` | `100,793` | `4.320%` |
| **Tổng `>= 1 ngày`** | **`385,864`** | **`16.538%`** |

- **Khoảng nghỉ lớn nhất theo từng chuỗi (`per_sequence_max_gap`):** p75 = `19.81` ngày, p90 = `62.86` ngày, p95 = `98.01` ngày.
- **Khoảng nghỉ lớn nhất theo từng học sinh (`per_student_max_gap`):** median = **`5.36` ngày**, p75 = `61.32` ngày, p90 = `147.15` ngày.
