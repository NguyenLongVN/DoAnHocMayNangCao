# ĐỀ XUẤT BƯỚC TIẾP THEO CHO PHASE 7.4 (`PHASE_7_4_RECOMMENDATION`)

**Trạng thái hiện tại:** Đã hoàn tất kiểm toán `7.3.1–7.3.4` (`READY FOR BKT5`). **Chưa chạy EM/fine-tune.** Chờ người dùng phê duyệt trước khi bắt đầu Phase 7.4.

---

## 1. Quy trình tiền xử lý đề xuất cho Phase 7.4
1. **Lọc & Sắp xếp chuẩn:**
   - Lọc bản ghi `skill_id` không null (`2,711,813` dòng, `29,018` HS, `265` skills).
   - Loại `211` dòng fractional (`0.0078%`) hoặc đánh dấu `label_observed=False` giống Timeline B (chỉ `0.0078%`, nhỏ hơn rất nhiều so với `3.50%` của ASSISTments 2015).
   - **Sắp xếp bắt buộc** theo `(user_id, skill_id, start_time, problem_log_id)` để khắc phục `1,164,103` dòng bị đảo thứ tự trong CSV gốc.
   - Tính `delta_days = (start_time[t] - start_time[t-1]) / 86400.0` trong từng `(user_id, skill_id)`.
2. **Chia tập không rò rỉ học sinh (`Student-Grouped Split`):**
   - Lọc cohort học sinh có `>= 2` quan sát (hoặc `>= 1` chuỗi `len >= 2`), chia `70% Train / 15% Validation / 15% Test` theo `user_id` với random seed cố định (`42`).
   - Tuyệt đối **không gộp** với ASSISTments 2015 (`experiments/phase5/`).

## 2. Thiết kế thực nghiệm đề xuất cho Phase 7.4 (Offline Only)
1. **Baseline Production (`0.25, 0.15, 0.25, 0.10, 0.03`):** Chấm trực tiếp trên Test của ASSISTments 2012–2013 để làm mốc đối chiếu.
2. **BKT 4 tham số (`P(F) = 0.0`, `batched_em.py`):** Đo ảnh hưởng khi bỏ qua Forget trên dữ liệu thật đa ngày.
3. **BKT 5 tham số (`forget_em.py`, multi-seed):** Học đồng thời `(P(L0), P(T), P(G), P(S), P(F))` trên Train, chọn seed theo Validation NLL, đánh giá 1 lần trên Test (NLL, Brier, Accuracy, F1, ROC-AUC, ECE).
4. **Kiểm chứng chéo & Chống áp dụng mù quáng vào Production:**
   - Đối chiếu 4 tham số học được với `Experiment B1` (ASSISTments 2015).
   - Giữ nguyên **Production Baseline `(0.25, 0.15, 0.25, 0.10, 0.03)`** trên Smart Classroom cho đến khi có đánh giá trên dữ liệu nội bộ hoặc quyết định riêng ở cuối Phase 7.
