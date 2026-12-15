# XÁC MINH SCHEMA 4 THÀNH PHẦN BẮT BUỘC (`DATASET_SCHEMA_VERIFICATION`)

Quy ước: `VERIFIED` (có bằng chứng trực tiếp từ tài liệu chính thức/schema), `PARTIAL` (có nhưng còn giới hạn/cần xử lý), `MISSING` (không có), `UNKNOWN` (chưa đủ bằng chứng khi chưa tải file).

## 1. Bảng xác minh 4 trường cốt lõi

| Dataset | `student_id` | `skill_id` / Knowledge Component | `correct` | Interaction `timestamp` |
|---|---|---|---|---|
| **ASSISTments 2012–2013** | **VERIFIED** (`user_id`, ẩn danh ổn định; ~`27,066` HS ở tập lọc pyKT) | **VERIFIED** (`skill_id` / `skill`; cần kiểm tra dòng `skill_id` null hoặc multi-skill khi tải) | **VERIFIED** (`correct`: `1` đúng lần đầu, `0` sai/gợi ý; có thể có thập phân nếu bật partial credit) | **VERIFIED** (`start_time`, `end_time` ở từng tương tác bài toán) |
| **Junyi Academy (Kaggle 2018–2019)** | **VERIFIED** (`uuid` trong `Log_Problem.csv`, ~`72,630` HS) | **VERIFIED** (`ucid` trong `Log_Problem.csv` join `Info_Content.csv` chứa `level1_id`..`level4_id` / phân cấp bài học) | **VERIFIED** (`is_correct` nhị phân trực tiếp trong `Log_Problem.csv`, **khác** `points_earned` trong bộ 2019–2024 Parquet) | **PARTIAL** (`timestamp_TW` giờ Đài Loan UTC+8, bị làm tròn theo lưới **15 phút** để ẩn danh) |
| **EdNet (`KT1`)** | **VERIFIED** (`user_id` theo file từng học sinh, `784,309` HS) | **PARTIAL** (`tags` trong `questions.csv` là **multi-skill tags** TOEIC; phải chọn primary skill hoặc tách chuỗi) | **VERIFIED** (suy diễn tất định `user_answer == correct_answer` qua `questions.csv`) | **VERIFIED** (`timestamp` Unix epoch **mili-giây** ở từng câu hỏi) |
| **KDD Cup 2010 (Algebra)** | **VERIFIED** (`Anon Student Id`) | **PARTIAL** (`KC(Model_Name)` có thể đa kỹ năng phân tách bằng `~~`) | **VERIFIED** (`Correct First Attempt` ∈ `{0, 1}`) | **VERIFIED** (`First Transaction Time`, `Step Start Time`, `Step End Time`) |
| **ASSISTments 2017** | **VERIFIED** (`studentId`, ~`686` HS) | **VERIFIED** (`skill` / `problemId`) | **VERIFIED** (`correct`) | **VERIFIED** (`startTime`, `endTime`) |
| **ASSISTments 2009–2010** | **VERIFIED** (`user_id`, ~`4,217` HS) | **VERIFIED** (`skill_id`, `skill_name`) | **VERIFIED** (`correct`) | **MISSING** (bản chuẩn chỉ có `ms_first_response` & `order_id`, thiếu calendar timestamp) |

## 2. Phân biệt rõ `problem_id`, `content_id` và `skill_id`

- **ASSISTments 2012–2013:** Tách bạch rõ `problem_id` (câu hỏi), `assignment_id` (bài giao) và `skill_id` (kiến thức).
- **Junyi Kaggle (2018–2019):** `upid` (lần giải bài) / `ucid` (đơn vị bài tập), và ánh xạ phân cấp kỹ năng qua `Info_Content.csv` (`level1_id..`).
- **EdNet:** `question_id` (câu hỏi TOEIC) tách khỏi `tags` (kỹ năng ngữ pháp/đọc hiểu, thường multi-label).
