# BÁO CÁO TỔNG HỢP PHASE 7.1R — MULTI-DATASET READINESS AUDIT & RESEARCH REUSE ASSESSMENT

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 7.1R — Multi-Dataset Readiness Audit & Research Reuse Assessment  
**Thời điểm kiểm toán:** `2026-12-09T18:50:41Z`  
**Chế độ:** READ-ONLY AUDIT (Không fine-tune, không EM, không sửa code/schema/dữ liệu/baseline)  
**BKT Production Baseline giữ nguyên:** `P(L0)=0.25`, `P(T)=0.15`, `P(G)=0.25`, `P(S)=0.10`, `P(F)=0.03`, `CORRECT_THRESHOLD=0.70`

---

## 1. Phạm vi và Danh mục Báo cáo & Dataset đã kiểm toán

1. **Báo cáo cũ đã đọc toàn bộ:** `9` báo cáo thuộc Phase 5 & Phase 7.1 (chi tiết tại [EXISTING_REPORTS_INVENTORY.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1r_multi_dataset_audit/EXISTING_REPORTS_INVENTORY.md)), đồng thời xác minh chính xác các đường dẫn không tồn tại (`src/ai-service/phase5/PHASE_5_DATASET_AUDIT.md`, `PHASE5_CHECKPOINT1_REPORT.md`, `BKT_FINE_TUNING_READINESS.md`) và đối chiếu bản tương đương thực tế.
2. **Datasets đã kiểm toán trực tiếp trên đĩa / PostgreSQL:**
   - **ASSISTments 2015:** `datasets/phase5/assistments/2015_100_skill_builders_main_problems.csv` (`708,631` dòng, `19,917` HS, `100` `sequence_id`) + artifacts Timeline A/B & Stage 4 (`B1`).
   - **Junyi Academy 2019–2024:** `6` tệp Parquet `datasets/phase5/junyi/learning_activity_2019..2024.parquet` (`1,187,428,574` dòng, `4.57 GB`), `0` tệp metadata/CSV/JSON đi kèm.
   - **Synthetic Forget Benchmark (Stage 5):** `11` kịch bản tại `experiments/phase5/outputs/stage_5/` + Ablation `F0..F3`.
   - **PostgreSQL nội bộ (`aiclassroom` & `aiclassroom_phase6_test`):** Kế thừa từ Phase 7.1 ([BKT_INTERNAL_DATA_AUDIT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1_data_audit/BKT_INTERNAL_DATA_AUDIT.md)).

---

## 2. Kết quả tổng hợp

Chi tiết từng mảng được trình bày tại:
- Ma trận so sánh dataset: [DATASET_COMPARISON_MATRIX.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1r_multi_dataset_audit/DATASET_COMPARISON_MATRIX.md)
- Đánh giá lại Junyi: [JUNYI_REASSESSMENT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1r_multi_dataset_audit/JUNYI_REASSESSMENT.md)
- Tái sử dụng Phase 5: [PHASE5_REUSE_ASSESSMENT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1r_multi_dataset_audit/PHASE5_REUSE_ASSESSMENT.md)
- Sẵn sàng theo từng tham số BKT: [BKT_PARAMETER_DATA_READINESS.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1r_multi_dataset_audit/BKT_PARAMETER_DATA_READINESS.md)
- Kế hoạch Phase 7 đề xuất: [PHASE7_RECOMMENDED_EXECUTION_PLAN.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1r_multi_dataset_audit/PHASE7_RECOMMENDED_EXECUTION_PLAN.md)
- Kết quả có cấu trúc JSON: [DATASET_AUDIT_RESULTS.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1r_multi_dataset_audit/DATASET_AUDIT_RESULTS.json)

---

## 3. Kết luận bắt buộc (8 câu hỏi kết thúc)

1. **Dataset nào thực sự có thể dùng để nghiên cứu BKT 4 tham số?**  
   **ASSISTments 2015** (`708,631` dòng, `19,917` học sinh, `100` `sequence_id`, `94.75%` cặp `>= 3` quan sát) — và thí nghiệm BKT 4 tham số bằng EM đã được **hoàn thành và nghiệm thu ở Phase 5 Stage 4 (`Experiment B1`)**.
2. **Dataset nào có thể dùng để nghiên cứu BKT 5 tham số?**  
   Hiện **chưa có dataset học sinh thật nào** trong kho dữ liệu đáp ứng đủ cho BKT 5 tham số (vì vừa cần `correct` + `skill`, vừa cần `timestamp` + khoảng nghỉ đa ngày). Chỉ có **Synthetic Forget Benchmark (Stage 5)** dùng để kiểm chứng thuật toán EM 5 tham số.
3. **Dataset nào có thể hỗ trợ nghiên cứu Forget?**  
   **Chỉ Synthetic Forget Benchmark (Stage 5)** hỗ trợ kiểm chứng toán học cơ chế `P(F)`. Junyi 2019–2024 chỉ cho biết phân bố hành vi khoảng nghỉ (`14.54%` lặp `Exercise` có `delta > 0`), không dùng để học `P(F)` được.
4. **Junyi có sử dụng được một phần hay không? Nếu không, thiếu chính xác những trường nào?**  
   **Không sử dụng được một phần** cho BKT có nhãn. Mọi phân tập con của Junyi hiện có đều thiếu chính xác **2 thành phần bắt buộc**: (1) trường nhãn đúng/sai **`correct` / `is_correct`** (vì `points_earned` là điểm thưởng gamification, trên `Exam` có tới `99.999993%` bằng `0`), và (2) bảng ánh xạ kỹ năng **`Info_Content`** (`content_key -> skill_id / topic_id`).
5. **Kết quả Phase 5 nào được tái sử dụng nguyên trạng?**  
   Toàn bộ: (a) Student-grouped split `70/15/15` (`19,350` HS, seed `42`), (b) Timeline A & B Parquet (`707,954` dòng), (c) kết quả **Experiment B1** (`P(L0)=0.6821, P(T)=0.1489, P(G)=0.3843, P(S)=0.1330`, Test `NLL=0.547662, AUC=0.662612, ECE=0.007369`) làm baseline nghiên cứu BKT 4 tham số, (d) bộ module `batched_em.py`, `forget_em.py`, `evaluation.py`, và (e) kết quả 11 kịch bản + Ablation `F0..F3` của Synthetic Forget Benchmark.
6. **Có cần tìm dataset mới không? Vì sao?**  
   **Chỉ cần nếu mục tiêu Phase 7 bắt buộc phải ước lượng/kiểm chứng `P(F)` trên dữ liệu học sinh thật** (vì không có dataset hiện có nào trong repo hội tụ đủ 4 trường `student_id, skill_id, correct, timestamp`). Nếu mục tiêu chỉ là tận dụng nghiên cứu BKT 4 tham số đã có trên ASSISTments + giữ nguyên Production Baseline `(0.25, 0.15, 0.25, 0.10, 0.03)` trên Smart Classroom thì **không bắt buộc** phải tìm dataset mới.
7. **Bước tiếp theo của Phase 7 là gì?**  
   Chốt chiến lược dữ liệu: giữ nguyên **Production Baseline** trên Smart Classroom (không đưa tham số Mỹ `L0=0.682, G=0.384` vào production) + quyết định có bổ sung 01 dataset công khai có `correct + timestamp + skill_id` (Phương án C) hay dừng ở Phương án A + D (kế thừa Phase 5 + giữ cố định `P(F)=0.03`).
8. **Có đủ điều kiện chuyển sang xây dựng benchmark/fine-tune hay chưa?**  
   - Với **BKT 4 tham số trên ASSISTments**: **Đã hoàn thành ở Phase 5** (không cần chạy lại).
   - Với **BKT 5 tham số (`P(F)`) trên dữ liệu thật hoặc trên dữ liệu nội bộ Smart Classroom**: **CHƯA ĐỦ ĐIỀU KIỆN** (`NOT READY` trên PostgreSQL nội bộ và thiếu `correct + Info_Content` trên Junyi / thiếu `timestamp` trên ASSISTments 2015).
