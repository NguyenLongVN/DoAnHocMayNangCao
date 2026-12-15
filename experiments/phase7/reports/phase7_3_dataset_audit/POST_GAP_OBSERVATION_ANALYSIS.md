# PHÂN TÍCH QUAN SÁT SAU KHOẢNG NGHỈ (`POST_GAP_OBSERVATION_ANALYSIS`)

**Artifact JSON:** [post_gap_analysis.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/post_gap_analysis.json)

## 1. Thống kê theo từng ngưỡng khoảng nghỉ (không đếm trùng)

| Ngưỡng gap | Số sự kiện gap | Số chuỗi có gap | Số học sinh có gap | Tổng quan sát duy nhất sau gap | Số obs sau gap / chuỗi (median / mean / p95) | Tỷ lệ đúng **trước gap** | Tỷ lệ đúng **ngay sau gap** | Độ sụt giảm (`Δ correct`) |
|---|---:|---:|---:|---:|---|---:|---:|---:|
| **`>= 1 ngày`** | `385,864` | `143,710` | `16,383` | `1,285,307` | `5.0 / 8.94 / 31.0` | `0.752359` | **`0.679558`** | **`-0.0728`** (`-7.28 pp`) |
| **`>= 3 ngày`** | `346,179` | `134,489` | `15,183` | `1,192,360` | `4.0 / 8.87 / 31.0` | `0.772403` | **`0.683245`** | **`-0.0892`** (`-8.92 pp`) |
| **`>= 7 ngày`** | `280,648` | `122,198` | `13,954` | `1,026,237` | `4.0 / 8.40 / 29.0` | `0.793985` | **`0.687530`** | **`-0.1065`** (`-10.65 pp`) |
| **`>= 14 ngày`** | `199,082` | `105,339` | `12,143` | `793,299` | `4.0 / 7.53 / 25.0` | `0.805158` | **`0.691740`** | **`-0.1134`** (`-11.34 pp`) |

## 2. Ý nghĩa đối với khả năng học `P(F)`

1. **Tín hiệu suy giảm kiến thức rõ rệt và đơn điệu theo độ dài khoảng nghỉ:** Độ chính xác trung bình ngay trước khoảng nghỉ tăng dần ở nhóm học sinh đã luyện tập tốt (`75.2%` → `80.5%`), nhưng ngay tại tương tác đầu tiên sau khoảng nghỉ bị sụt giảm nhất quán và tăng dần theo thời gian nghỉ: `-7.28 pp` (`>=1d`) → `-8.92 pp` (`>=3d`) → `-10.65 pp` (`>=7d`) → **`-11.34 pp` (`>=14d`)**.
2. **Quy mô cực lớn & không bị nghẽn `S10_no_post_gap_obs`:** Có tới `143,710` chuỗi (`16,383` học sinh) có quan sát hợp lệ sau khoảng nghỉ `>= 1 ngày` (trung vị `5` quan sát tiếp theo sau gap), cho phép EM phân tách tác động của Forget `P(F)` khỏi `P(T)`, `P(G)` và `P(S)`.
3. **Lưu ý phân biệt nhiễu:** Một phần tỷ lệ `3.41M` dòng bị loại ở raw CSV là do `skill_id = NaN` (bài không gắn skill); nếu trong khoảng nghỉ học sinh có làm các bài không gắn `skill_id`, dữ liệu đó không xuất hiện trong chuỗi `(user_id, skill_id)`. Cần ghi nhận điều này như một giới hạn quan sát của dữ liệu thực tế.
