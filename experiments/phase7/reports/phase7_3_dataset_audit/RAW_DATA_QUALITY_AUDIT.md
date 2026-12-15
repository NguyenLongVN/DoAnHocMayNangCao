# KIỂM TOÁN CHẤT LƯỢNG DỮ LIỆU THÔ (`RAW_DATA_QUALITY_AUDIT`)

**Dataset:** `ASSISTments 2012-2013` (`datasets/phase7/assistments_2012_2013/2012-2013-data-with-predictions-4-final.csv`)  
**Script tái chạy:** `python -u experiments/phase7/scripts/phase7_3_audit_assistments_2012.py`  
**Artifact JSON:** [raw_data_audit.json](file:///E:/nam4\DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/raw_data_audit.json)

---

## 1. Tổng quan & Xác minh Schema thực tế

- **Tổng số cột trong CSV:** `35` cột (`problem_log_id`, `skill`, `problem_id`, `user_id`, `assignment_id`, `assistment_id`, `start_time`, `end_time`, `problem_type`, `original`, `correct`, `bottom_hint`, `hint_count`, `actions`, `attempt_count`, `ms_first_response`, `tutor_mode`, `sequence_id`, `student_class_id`, `position`, `type`, `base_sequence_id`, `skill_id`, `teacher_id`, `school_id`, `overlap_time`, `template_id`, `answer_id`, `answer_text`, `first_action`, `problemlogid`, và 4 cột `Average_confidence(...)`).
- **Tổng số dòng gốc:** **`6,123,270`** | `unique_problem_log_id`: **`6,123,270`** (`0` trùng lặp).
- **Tổng học sinh gốc (`user_id`):** **`46,674`** | **Tổng câu hỏi (`problem_id`):** **`179,999`**.
- **Tổng `skill_id` duy nhất:** **`265`** (có `198` `skill` name duy nhất).

## 2. Dữ liệu thiếu (Nulls) & Lọc bản ghi hợp lệ cho BKT

| Cột | Số dòng NULL | Tỷ lệ (%) | Ảnh hưởng |
|---|---:|---:|---|
| `problem_log_id`, `user_id`, `problem_id`, `correct`, `start_time`, `end_time`, `original` | `0` | `0.00%` | Đầy đủ 100% |
| `skill_id` | **`3,411,457`** | **`55.71%`** | Bắt buộc loại khỏi chuỗi BKT vì không gắn kỹ năng |
| `skill` (tên kỹ năng) | `3,493,190` | `57.05%` | Có 81,733 dòng có `skill_id` nhưng thiếu tên `skill` |

- **Số dòng hợp lệ sau lọc (`user_id` ≠ null, `skill_id` ≠ null, `correct ∈ [0,1]`, `start_time` hợp lệ):** **`2,711,813`** (`44.287%`), thuộc **`29,018` học sinh** và **`265` `skill_id`**.
- **Trùng lặp trên tập hợp lệ:** `0` bản ghi trùng logic.

## 3. Kiểm toán `correct` & `start_time` / `end_time`

- **Correctness (trên `2,711,813` dòng hợp lệ):**
  - `1.0` (đúng): **`1,885,667` (`69.535%`)**
  - `0.0` (sai): **`825,935` (`30.457%`)**
  - Điểm thập phân (`0 < correct < 1`): **`211` (`0.0078%`)**
  - Giá trị lỗi/NULL: **`0`** | Mean `correct`: **`0.695402`**.
- **Timestamp:**
  - `start_time` NULL / parse lỗi: **`0`** | `end_time` NULL / parse lỗi: **`0`**.
  - Khoảng thời gian: **`2012-09-01T00:00:06`** → **`2013-08-31T23:59:57`** (trọn năm học 2012–2013).
  - Bất thường `end_time < start_time`: **`727`** dòng (`0.012%` toàn tập).
  - **Phát hiện quan trọng về thứ tự file CSV:** Có **`1,164,103` dòng** trong cùng `(user_id, skill_id)` bị đảo thứ tự thời gian trong CSV gốc → **Bắt buộc phải sort theo `(user_id, skill_id, start_time, problem_log_id)`** trước mọi bước chia chuỗi hay chạy BKT.

## 4. Phân bố mật độ trên tập hợp lệ (`2,711,813` dòng)

- **Interactions / student (`29,018` HS):** min `1`, p25 `11`, median **`36`**, mean `93.45`, p75 `104`, p90 `247`, p95 `399`, max `2,089`.
- **Interactions / skill (`265` skills):** min `1`, p25 `265`, median **`1,490`**, mean `10,233.26`, p75 `11,894`, p90 `24,688.2`, p95 `43,736.2`, max `192,976`.
