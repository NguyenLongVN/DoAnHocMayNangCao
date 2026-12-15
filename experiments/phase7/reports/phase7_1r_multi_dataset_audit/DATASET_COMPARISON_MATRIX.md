# MA TRẬN SO SÁNH CÁC DATASET (`DATASET_COMPARISON_MATRIX`)

**Artifact đối chiếu:** [DATASET_AUDIT_RESULTS.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1r_multi_dataset_audit/DATASET_AUDIT_RESULTS.json)

## 1. Bảng đánh giá khả năng đáp ứng schema & cấu trúc BKT

Quy ước trạng thái: `VERIFIED` (đã xác minh trực tiếp), `PARTIAL` (có nhưng còn hạn chế), `MISSING` (không có), `UNKNOWN` (chưa đủ bằng chứng).

| Dataset | Correctness | Timestamp | Student ID | Topic/Skill Mapping | Chuỗi đa lượt | Chuỗi đa ngày | BKT 4 tham số | BKT 5 tham số |
|---|---|---|---|---|---|---|---|---|
| **ASSISTments 2015** (`708,631` rows, `19,917` HS) | **VERIFIED** *(3.50% fractional)* | **MISSING** *(chỉ có `log_id`)* | **VERIFIED** (`user_id`) | **PARTIAL** (`sequence_id` = 100 skill-builders; không có `question_id`) | **VERIFIED** (`96.50%` cặp `>= 2`, `94.75% >= 3`) | **MISSING** | **VERIFIED** *(Đã hoàn thành B1/B2 ở Stage 4)* | **MISSING** *(không học được `P(F)`)* |
| **Junyi Academy 2019–2024** (`1,187,428,574` rows, `2,022,914` HS) | **MISSING** *(`points_earned` là điểm thưởng; `Exam` 99.99999% = 0)* | **PARTIAL** *(`activity_hour_tw` làm tròn giờ; 85.46% `delta=0`)* | **VERIFIED** (`user_key`) | **MISSING** *(chỉ có `content_key`, thiếu `Info_Content`)* | **VERIFIED** (`94.03%` cặp `Exercise >= 3` trên mẫu 1/64) | **PARTIAL** *(`14.54%` lặp `Exercise` có `delta > 0`, nhưng xen kẽ Video/Article)* | **MISSING** *(thiếu `correct` & skill)* | **MISSING** *(thiếu `correct` & skill)* |
| **Synthetic Forget Benchmark (Stage 5)** (11 kịch bản) | **VERIFIED** *(synthetic ground truth)* | **VERIFIED** *(synthetic `delta_days`)* | **VERIFIED** | **VERIFIED** *(1–3 synthetic skills)* | **VERIFIED** | **VERIFIED** *(`S1..S9, S11`)* | **VERIFIED** *(chỉ kiểm chứng thuật toán)* | **VERIFIED** *(chỉ kiểm chứng thuật toán)* |
| **PostgreSQL nội bộ (`aiclassroom`)** | **VERIFIED** *(nhưng chỉ `18` obs)* | **VERIFIED** *(chỉ `11.7` giờ)* | **VERIFIED** (`16` HS hợp lệ) | **VERIFIED** (`54` active topics, `38` topic = 0 obs) | **MISSING** *(`0` chuỗi dài `>= 3`)* | **MISSING** *(`0` chuỗi `gap >= 1d`)* | **MISSING** *(quá ít mẫu)* | **MISSING** *(0 gap đa ngày)* |

*(Ghi chú: `aiclassroom_phase6_test` có `389` obs synthetic dùng kiểm thử kỹ thuật pipeline Phase 6, không phải dữ liệu học tập thật và có `0` chuỗi `gap >= 1d`.)*
