# ĐÁNH GIÁ KHẢ NĂNG NGHIÊN CỨU CHUỖI THỜI GIAN & FORGET (`TEMPORAL_SEQUENCE_FEASIBILITY`)

**Lưu ý phương pháp luận:** Không kết luận dataset đủ điều kiện nghiên cứu `P(F)` chỉ vì có cột timestamp. Các phân bố chi tiết (`< 1h`, `1h–1d`, `1d–7d`, `>= 7d`) chưa thể đo trực tiếp khi chưa tải dữ liệu nên được ghi nhận trung thực là `UNKNOWN` nếu tài liệu công khai không công bố.

| Dataset | Ngữ nghĩa Timestamp | Chuỗi lặp theo `(student, skill)` | Phân bố khoảng nghỉ (`<1h`, `1h–1d`, `1d–7d`, `>=7d`) | Khả năng nghiên cứu `P(F)` |
|---|---|---|---|---|
| **ASSISTments 2012–2013** | `start_time` / `end_time` cho từng tương tác trong năm học `2012–2013` | **VERIFIED** (trung bình ~`94+` tương tác/HS trên ~`27k` HS, có chuỗi lặp theo `skill_id`) | `UNKNOWN` chi tiết phân bố trước khi tải, nhưng dữ liệu trải dài cả năm học 2012–2013 nên có cả làm bài cùng phiên lẫn cách ngày/tuần | **CAO NHẤT** (chuỗi K-12 Math cả năm học, độ phân giải giây/datetime, không bị làm tròn 15–60 phút) |
| **Junyi Kaggle (2018–2019)** | `timestamp_TW` (UTC+8), làm tròn theo **lưới 15 phút** | **VERIFIED** (>16.2M lượt giải trên ~72.6k HS trong 1 năm 08/2018–07/2019) | `UNKNOWN` tỷ lệ cụ thể cho tập Kaggle trước khi tải (từ kinh nghiệm bộ 2019–2024 cho thấy nhiều tương tác dồn cùng phiên nhưng vẫn có khoảng cách đa ngày) | **TRUNG BÌNH–CAO** (bị mất độ phân giải `< 15 phút`, nhưng vẫn giữ tốt khoảng nghỉ `>= 1 giờ` và đa ngày) |
| **EdNet (`KT1`)** | Unix epoch **mili-giây** trong 2 năm | **VERIFIED** (`131M+` tương tác trên `784k` HS) | `UNKNOWN` phân bố chi tiết trước khi tải; thực tế luyện thi TOEIC thường có các phiên cách nhau nhiều ngày/tuần | **TRUNG BÌNH** (timestamp rất mịn, nhưng multi-skill `tags` làm phức tạp việc tách chuỗi `skill_id` đơn nhất cho BKT chuẩn) |
| **KDD Cup 2010** | `First Transaction Time` cấp bước (`step-record`) | **VERIFIED** (nhiều bước trong tutor Algebra) | `UNKNOWN` trước khi tải | **TRUNG BÌNH** (đặc thù bước giải nhỏ trong 1 bài toán hơn là quiz đa ngày) |
| **ASSISTments 2009–2010** | Thiếu calendar timestamp ở bản chuẩn | **VERIFIED** | **NOT APPLICABLE** | **KHÔNG KHẢ THI (`MISSING`)** |

## Các rủi ro cần kiểm chứng sau khi được phép tải (Phase 7.3)
1. **Lọc `skill_id` null / multi-skill** (ASSISTments 2012–2013) để không làm sai chuỗi `(student_id, skill_id)`.
2. **Đo tỷ lệ `delta_days == 0` vs `delta_days >= 1` và số quan sát sau gap (`obs_after_gap`)** — tránh kịch bản `S5_short_gaps` hoặc `S10_no_post_gap_obs` đã phát hiện ở Phase 5 Stage 5.
3. **Chuẩn hóa múi giờ về UTC** (đặc biệt `timestamp_TW` là UTC+8 nếu dùng Junyi Kaggle).
