# KẾ HOẠCH ĐỀ XUẤT CHO PHASE 7.3 (`PHASE7_3_PROPOSED_PLAN`)

**Trạng thái hiện tại:** Đề xuất chờ người dùng phê duyệt trước khi tải dữ liệu và triển khai. **Không thực hiện trong Phase 7.2.**

---

## 1. Dataset đề xuất tải cho Phase 7.3
- **Ứng viên chính:** **ASSISTments 2012–2013** (`2012-2013-data-with-predictions-4-final.csv`) từ nguồn chính thức Figshare / ASSISTments Data (`https://sites.google.com/site/assistmentsdata/`).
- **License:** Nghiên cứu & giáo dục (bắt buộc trích dẫn Feng et al. 2009 và Pardos et al. 2013).
- **Schema dự kiến cần trích xuất:** `user_id` (`student_id`), `skill_id` (`skill_id`), `correct` (`correct`), `start_time` (`timestamp`), `problem_id`, `end_time`.

## 2. Pipeline tái sử dụng từ Phase 5 & Phase 1
- Tái sử dụng quy trình kiểm toán & chia tập từ `experiments/phase5/src/` (student-grouped split `70% Train / 15% Validation / 15% Test`, random seed `42`, zero student leakage).
- Tái sử dụng công thức & engine BKT 5 tham số `experiments/phase5/bkt/forget_em.py` và `evaluation.py` (không sửa `src/ai-service/`).

## 3. Quy trình kiểm tra bắt buộc sau khi được phép tải (Phase 7.3 Gate — trước khi chạy EM)
1. **Kiểm toán chất lượng dữ liệu thực tế:**
   - Tỷ lệ dòng thiếu `skill_id`, `correct`, `start_time`.
   - Cách xử lý dòng `skill_id` null hoặc multi-skill (nếu có) và fractional `correct`.
   - Kiểm tra timestamp hợp lệ, múi giờ, thứ tự thời gian, trùng lặp.
2. **Kiểm toán chuỗi thời gian cho `P(F)`:**
   - Thống kê độ dài chuỗi `(student_id, skill_id)`.
   - Phân bố `delta_days`: `delta_days == 0`, `(0, 1h)`, `[1h, 1d)`, `[1d, 7d)`, `>= 7d`.
   - Đếm số chuỗi có khoảng nghỉ `>= 1 ngày` và **có quan sát hợp lệ sau khoảng nghỉ** (tránh kịch bản `S10_no_post_gap_obs`).
3. **Điều kiện PASS trước khi fine-tune:**
   - Số lượng chuỗi đa ngày đủ lớn (`>= 1,000` chuỗi có `gap >= 1 ngày` và quan sát sau gap).
   - Zero student leakage giữa Train/Val/Test.
   - Giữ nguyên BKT Production Baseline `(0.25, 0.15, 0.25, 0.10, 0.03)` cho đến khi có đánh giá domain shift sang Smart Classroom.

## 4. Kế hoạch Benchmark BKT 5 tham số (sau khi Gate PASS)
1. Chạy **Baseline Production** (`0.25, 0.15, 0.25, 0.10, 0.03`) trên tập Test của ASSISTments 2012–2013.
2. Chạy **BKT 4 tham số (`P(F) = 0.0`)** để đo sai lệch khi bỏ qua Forget (như ablation `F0`).
3. Chạy **BKT 5 tham số (`forget_em.py`, multi-seed)** để ước lượng đồng thời `(P(L0), P(T), P(G), P(S), P(F))` trên Train, chọn trên Validation NLL, chấm 1 lần trên Test (NLL, Brier, AUC, ECE).
4. **Đánh giá Domain Shift:** Không tự động đưa tham số học từ ASSISTments 2012–2013 vào production Smart Classroom khi chưa có dữ liệu nội bộ đủ điều kiện.
