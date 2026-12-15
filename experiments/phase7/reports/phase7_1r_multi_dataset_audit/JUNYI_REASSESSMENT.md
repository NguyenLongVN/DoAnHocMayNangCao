# BÁO CÁO ĐÁNH GIÁ LẠI JUNYI ACADEMY (`JUNYI_REASSESSMENT`)

**Thư mục kiểm tra:** `datasets/phase5/junyi/`  
**Artifact đối chiếu:** [DATASET_AUDIT_RESULTS.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1r_multi_dataset_audit/DATASET_AUDIT_RESULTS.json), [PHASE_5_DATASET_AUDIT.md](file:///E:/nam4/DA-hocmay/reports/phase5/PHASE_5_DATASET_AUDIT.md)

---

## 1. Cấu trúc thực tế đã xác minh trực tiếp trên đĩa

- **Số tệp:** Đúng `6` tệp Parquet (`learning_activity_2019.parquet` .. `learning_activity_2024.parquet`), tổng **`4,569,207,435` bytes (~4.26 GiB)**, tổng **`1,187,428,574` bản ghi**.
- **Tìm kiếm file phụ trợ (`CSV`, `JSON`, `metadata`, `mapping`, `Info_Content`):** `non_parquet_metadata_files = []` — **không có bất kỳ tệp metadata, codebook, hay bảng `Info_Content` nào** trong `datasets/phase5/junyi/` hoặc toàn bộ workspace.
- **Schema 8 cột xác minh qua PyArrow:** `user_key` (`int64`), `content_key` (`int64`), `content_kind` (`string`), `activity_hour_tw` (`timestamp[us]`), `user_record_seq` (`int64`), `total_seconds_taken` (`int64`), `points_earned` (`int64`), `is_mission_mode` (`bool`).

---

## 2. Kiểm tra từng khía cạnh cho BKT

### A. Khả năng tạo nhãn `correctness` — **KHÔNG KHẢ THI (`MISSING`)**
- Không có cột `correct`, `is_correct`, hay `answer/result` để đối chiếu đáp án.
- Kiểm tra trực tiếp trên Row Group 0 của cả 6 tệp cho thấy trên **`35,860` bản ghi `Exam`**, toàn bộ **`35,860/35,860` (100%) có `points_earned == 0`** (khớp với thống kê toàn tập `15,164,807 / 15,164,808` dòng `Exam` có `points_earned == 0` ở Checkpoint 0).
- Trên `Exercise`, `points_earned` nhận 41 giá trị gamification (`0, 25, 70, 75, 195, 210, 225... 750`) và không có codebook. Tự quy đổi `points_earned` thành `correct ∈ {0, 1}` là **không có căn cứ và bị cấm**.

### B. Knowledge Component / Topic Mapping — **KHÔNG KHẢ THI (`MISSING`)**
- Chỉ có `content_key` (`1..149,275`), không có `skill_id`, `topic_id`, `subject` hay bảng `Info_Content`.
- Không thể biết một `content_key` thuộc kỹ năng nào, có phải đa kỹ năng không, hay ánh xạ sang Knowledge Component ổn định.

### C. Temporal Sequence — **PARTIAL (chỉ phân tích hành vi không nhãn)**
- Có `activity_hour_tw` phủ 6 năm (`2019–2024`), làm tròn xuống đầu giờ (`:00:00`), múi giờ Đài Loan (UTC+8).
- `85.46%` các lần lặp lại `Exercise` cùng `content_key` diễn ra trong cùng giờ (`delta_days == 0`); `14.54%` có `delta_days > 0`.
- Ngoài ra `Video` (`50.22%`) và `Article` (`0.68%`) xen kẽ giữa các lần làm `Exercise`, gây nhiễu không phân tách được giữa *học thêm* và *quên*.

---

## 3. Kết luận sử dụng Junyi (kể cả khả năng dùng một phần)

- **BKT 4 tham số / 5 tham số / Forget / Tập kiểm chứng độc lập:** **KHÔNG SỬ DỤNG ĐƯỢC** (kể cả khi chỉ lấy một phần `Exercise` hoặc `Exam`), vì mọi phân tập con trong 6 tệp Parquet hiện có đều **thiếu đồng thời cả 2 trường bắt buộc**:
  1. `correct` / `is_correct` (hoặc đáp án chuẩn).
  2. `Info_Content` / bảng mapping `content_key -> skill_id / topic_id`.
- **Chỉ dùng được cho:** Phân tích hành vi sử dụng nền tảng & phân bố khoảng cách thời gian (như đã dùng để thiết kế kịch bản `S5_short_gaps` ở Stage 5).
- **Điều kiện để tái sử dụng Junyi sau này:** Phải bổ sung từ nguồn phát hành gốc bảng **problem/attempt log có `is_correct`** và bảng **`Info_Content` (`content_id -> topic/skill`)**.
