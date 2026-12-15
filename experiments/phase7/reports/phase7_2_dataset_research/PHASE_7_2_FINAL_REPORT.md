# BÁO CÁO TỔNG HỢP PHASE 7.2 — PUBLIC DATASET RESEARCH & FEASIBILITY VERIFICATION

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 7.2 — Public Dataset Research & Feasibility Verification  
**Ngày hoàn thành:** `2026-12-10`  
**Chế độ:** RESEARCH & VERIFICATION ONLY (Không tải dataset, không chạy EM/fine-tune, không sửa production/DB/baseline)  
**Verdict Phase 7.2:** **`PASS`** *(Đã hoàn tất nghiên cứu, xác minh nguồn/schema/license, xếp hạng ứng viên và lập kế hoạch Phase 7.3 — Đang dừng chờ người dùng lựa chọn & phê duyệt tải dataset)*

---

## 1. Phạm vi và Báo cáo cũ đã đọc

Đã kiểm tra và kế thừa đầy đủ kết quả từ:
- **Phase 5:** `reports/phase5/PHASE_5_DATASET_AUDIT.md`, `PHASE5_CHECKPOINT1_0_AUDIT.md`, `PHASE5_CHECKPOINT1_1_REPORT.md`, `CHECKPOINT_1_2_STAGE1_AUDIT.md`, `CHECKPOINT_1_2_STAGE_2_REPORT.md`, `CHECKPOINT_1_2_STAGE_3_REPORT.md`, `CHECKPOINT_1_2_STAGE_4_REPORT.md`, `PHASE5_STAGE5_FINAL_BKT_EVALUATION.md` (giữ nguyên **Experiment B1** làm baseline nghiên cứu BKT 4 tham số trên ASSISTments 2015). *(Xác nhận `src/ai-service/phase5/PHASE_5_DATASET_AUDIT.md` và `PHASE5_CHECKPOINT1_REPORT.md` không tồn tại theo đúng tên đó, đã đối chiếu bản thực tế tương đương.)*
- **Phase 7.1:** `experiments/phase7/reports/phase7_1_data_audit/BKT_INTERNAL_DATA_AUDIT.md` + 3 file JSON (`NOT READY` trên PostgreSQL nội bộ `aiclassroom`). *(Báo cáo readiness đã được gộp vào `BKT_INTERNAL_DATA_AUDIT.md`.)*
- **Phase 7.1R:** Toàn bộ `8` file tại `experiments/phase7/reports/phase7_1r_multi_dataset_audit/`.

---

## 2. Tài liệu chi tiết Phase 7.2

- Danh mục ứng viên: [DATASET_CANDIDATES_INVENTORY.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_2_dataset_research/DATASET_CANDIDATES_INVENTORY.md)
- Xác minh Schema 4 trường: [DATASET_SCHEMA_VERIFICATION.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_2_dataset_research/DATASET_SCHEMA_VERIFICATION.md)
- Đánh giá chuỗi thời gian & Forget: [TEMPORAL_SEQUENCE_FEASIBILITY.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_2_dataset_research/TEMPORAL_SEQUENCE_FEASIBILITY.md)
- License & Quyền truy cập: [DATASET_LICENSE_AND_ACCESS.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_2_dataset_research/DATASET_LICENSE_AND_ACCESS.md)
- Xếp hạng & Đề xuất: [DATASET_RANKING_AND_RECOMMENDATION.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_2_dataset_research/DATASET_RANKING_AND_RECOMMENDATION.md)
- Kế hoạch đề xuất Phase 7.3: [PHASE7_3_PROPOSED_PLAN.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_2_dataset_research/PHASE7_3_PROPOSED_PLAN.md)
- Bằng chứng nguồn JSON: [PHASE7_2_SOURCE_EVIDENCE.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_2_dataset_research/PHASE7_2_SOURCE_EVIDENCE.json)

---

## 3. Giải đáp 10 câu hỏi bắt buộc trước khi chuyển Phase 7.3

1. **Dataset nào phù hợp nhất cho BKT 5 tham số?**  
   **ASSISTments 2012–2013 (`2012-2013-data-with-predictions-4-final.csv`)** (Tier 1). Dự phòng: **Junyi Academy Kaggle 2018–2019** (`Log_Problem.csv` + `Info_Content.csv`).
2. **Có bằng chứng xác minh đủ `student_id`, `skill_id`, `correct`, `timestamp` không?**  
   **Có.** Từ tài liệu chính thức ASSISTments Data, Figshare và pyKT: `user_id`, `skill_id` (và `skill`), `correct`, và `start_time`/`end_time` ở cấp tương tác (~2.54M tương tác sau lọc, ~27k+ học sinh).
3. **Có đủ cơ sở nghiên cứu `P(F)` không?**  
   **Có cơ sở mạnh về cấu trúc** (dữ liệu trải dài cả năm học 2012–2013 với `start_time`/`end_time` chi tiết, không bị làm tròn 15–60 phút). Tuy nhiên, **phân bố cụ thể của `delta_days` (`<1h`, `1h–1d`, `1d–7d`, `>=7d`) chỉ có thể xác minh 100% sau khi được phép tải và kiểm toán file ở Phase 7.3**.
4. **License có cho phép sử dụng không?**  
   **Có cho nghiên cứu học thuật/giáo dục** (yêu cầu trích dẫn Feng et al. 2009 và Pardos et al. 2013; sử dụng thương mại bị hạn chế).
5. **Có cần đăng ký hoặc xin quyền không?**  
   **Không cần quy trình xin quyền phức tạp** đối với ASSISTments 2012–2013 (tải công khai trên Figshare / ASSISTments Data). *(Ngược lại, Junyi Kaggle cần tài khoản Kaggle; KDD Cup 2010 cần đăng ký PSLC DataShop.)*
6. **Dataset có thể tải từ nguồn chính thức nào?**  
   Trang chính thức ASSISTments Data (`https://sites.google.com/site/assistmentsdata/`) và bản lưu trữ Figshare (`2012-2013-data-with-predictions-4-final.csv`).
7. **Vì sao dataset này tốt hơn các ứng viên khác?**  
   (a) Có `start_time`/`end_time` chi tiết thay vì bị làm tròn 15 phút như Junyi Kaggle, (b) cùng miền Toán học K-12 & hệ thống ASSISTments giúp đối chiếu trực tiếp với Experiment B1 (ASSISTments 2015) ở Phase 5, (c) cỡ mẫu học sinh lớn hơn hẳn ASSISTments 2017 (~27k+ HS vs ~686 HS), (d) đơn giản về skill mapping hơn multi-skill TOEIC của EdNet và không vướng thủ tục DataShop như KDD Cup 2010.
8. **Có những rủi ro nào khi áp dụng kết quả sang Smart Classroom?**  
   **Domain shift rất rõ:** (a) Học sinh K-12 Mỹ trên nền tảng Skill Builder khác học sinh Việt Nam trên Smart Classroom; (b) cách tính điểm (`1` đúng lần đầu / `0` sai hoặc gợi ý) khác bài thi trắc nghiệm có `CORRECT_THRESHOLD = 0.70`; (c) không tự động ánh xạ `skill_id` của ASSISTments sang Knowledge Graph của Smart Classroom; (d) tham số học từ ASSISTments 2012–2013 **không được tự động thay thế** Production Baseline `(0.25, 0.15, 0.25, 0.10, 0.03)`.
9. **Có đủ điều kiện đề xuất Phase 7.3 không?**  
   **Có.** Đã xác minh đủ nguồn chính thức, schema 4 trường, license, quy trình truy cập và kế hoạch kiểm định.
10. **Những việc nào cần người dùng quyết định trước khi tiếp tục?**  
    (a) Phê duyệt chọn **ASSISTments 2012–2013** (và có kèm **Junyi Kaggle 2018–2019** làm tập đối chứng hay không), (b) Cho phép thực hiện tải dataset từ nguồn chính thức ở Phase 7.3, và (c) Xác nhận giữ nguyên mục tiêu Phase 7.3 là nghiên cứu ngoại tuyến (không thay đổi Production Baseline).
