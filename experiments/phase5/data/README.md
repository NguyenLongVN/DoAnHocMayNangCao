# Phase 5 Datasets Reference (Read-Only)

Thư mục này **chỉ lưu mô tả tham chiếu**, không sao chép dữ liệu lớn từ `datasets/phase5/`.

- **ASSISTments 2015 (Dataset chính cho BKT 4 tham số + EM):**
  - Đường dẫn: `../../datasets/phase5/assistments/2015_100_skill_builders_main_problems.csv`
  - Ghi chú: Sử dụng ở chế độ read-only. Không dùng `P(F)` trên dữ liệu này do thiếu timestamp.
- **Junyi Academy 2019–2024 (Chỉ phân tích hành vi & thời gian):**
  - Đường dẫn: `../../datasets/phase5/junyi/learning_activity_2019.parquet` .. `learning_activity_2024.parquet`
  - Ghi chú: Không dùng `points_earned` làm `correct`, không train BKT/EM, không tối ưu `P(F)` trên dữ liệu này.
- **Synthetic Forget Benchmark:**
  - Sinh động có kiểm soát trong bộ nhớ / file nhỏ theo seed ở Checkpoint 1.3; ghi rõ ground truth và giới hạn mô phỏng.
