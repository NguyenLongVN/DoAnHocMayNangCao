# BÁO CÁO PHASE 7.4.1 — TIỀN XỬ LÝ DỮ LIỆU ASSISTMENTS 2012–2013

**Script tái chạy:** `python -u experiments/phase7/scripts/phase7_4_1_and_2_preprocess_split.py`  
**Manifest:** [preprocessing_manifest.json](file:///E:/nam4/DA-hocmay/experiments/phase7/data/phase7_4/preprocessing_manifest.json)  
**File gốc:** `datasets/phase7/assistments_2012_2013/2012-2013-data-with-predictions-4-final.csv` (`SHA-256 = 1d06aee9e649c5ba9db49052fe9a86e68d0c3ccb4709a7487289d7721f5464db`, đã xác minh khớp Phase 7.3)

## 1. Chính sách tiền xử lý & Số dòng từng bước

| Bước lọc | Số dòng bị loại | Còn lại | Ghi chú |
|---|---:|---:|---|
| Dữ liệu thô (`raw_rows`) | — | `6,123,270` | File gốc giữ nguyên bất biến |
| Thiếu `user_id` | `0` | `6,123,270` | — |
| Thiếu `skill_id` | `3,411,457` (`55.71%`) | `2,711,813` | Bắt buộc loại vì không xác định được KC |
| `correct` ngoài `[0, 1]` hoặc null | `0` | `2,711,813` | — |
| `correct` thập phân (`0 < correct < 1`) | **`211` (`0.0078%`)** | **`2,711,602`** | Loại bỏ, tuyệt đối không tự làm tròn thành 0/1 |
| `start_time` null hoặc parse lỗi | `0` | `2,711,602` | — |
| Trùng `problem_log_id` | `0` | **`2,711,602`** | Kết quả cuối cùng |

- **Chính sách `end_time < start_time` (`376` dòng trên tập giữ lại):** Giữ nguyên bản ghi và sử dụng `start_time` làm mốc thời gian tương tác; `end_time` không dùng trong phép tính `delta_days`.
- **Thứ tự & Tie-breaker:** Sort tất định theo `(student_id, skill_id, start_ts_ns, problem_log_id)` để khắc phục thứ tự đảo trong CSV gốc.

## 2. Kết quả tạo chuỗi `(student_id, skill_id)`

- **File đầu ra:** `experiments/phase7/data/phase7_4/processed_observations.parquet`
- **Tổng quan sát hợp lệ:** `2,711,602` (`1,885,667` đúng / `825,935` sai, tỷ lệ đúng `0.695407`)
- **Số học sinh:** `29,018` | **Số `skill_id`:** `265` | **Tổng số chuỗi `(student_id, skill_id)`:** `378,628`.
