# KẾ HOẠCH TRIỂN KHAI PHASE 7 ĐỀ XUẤT (`PHASE7_RECOMMENDED_EXECUTION_PLAN`)

**Nguyên tắc:** Tận dụng tối đa kết quả Phase 5 đã nghiệm thu (`B1`, `forget_em.py`, Synthetic Benchmark), không làm lại công việc đã PASS, và không tự tạo dữ liệu học sinh giả.

---

## 1. Đánh giá các Phương án Chiến lược (Mục 7)

| Phương án | Mô tả | Tham số nghiên cứu được | Tham số KHÔNG nghiên cứu được | Rủi ro Overfitting / Tổng quát hóa | Trạng thái khuyến nghị |
|---|---|---|---|---|---|
| **Phương án A** | Dùng lại ASSISTments B1 (Phase 5) + Synthetic Forget Benchmark | `P(L0), P(T), P(G), P(S)` trên ASSISTments; kiểm chứng toán học `P(F)` trên Synthetic | `P(F)` trên học sinh thật | Không overfit nhờ split HS `70/15/15`; tổng quát hóa sang Smart Classroom VN bị giới hạn miền | **Khả thi ngay (nếu không thêm dataset)** |
| **Phương án B** | Dùng Junyi hiện có | Không có | Cả 5 tham số (thiếu `correct` & `Info_Content`) | Không áp dụng được | **LOẠI** (trừ khi bổ sung bảng `correct + Info_Content`) |
| **Phương án C** | Huấn luyện & đối chiếu độc lập nhiều dataset thực tế (ASSISTments + 1 dataset ngoài có timestamp + correctness) | Đủ cả 5 tham số trên dataset có timestamp; đối chiếu chéo 4 tham số với ASSISTments B1 | Miền VN nếu chưa có dữ liệu nội bộ | Thấp nếu split theo student & tách riêng benchmark từng dataset | **TỐI ƯU NẾU BỔ SUNG 1 DATASET CÓ TIMESTAMP + CORRECTNESS** |
| **Phương án D** | Giữ cố định tham số thiếu điều kiện (`P(F)=0.03` hoặc toàn bộ production baseline) | Không ép EM ước lượng trên dữ liệu không đủ điều kiện | `P(F)` trên dữ liệu thật | Tránh hoàn toàn overfitting & parameter degeneracy | **BẮT BUỘC ÁP DỤNG CHO PHẦN THIẾU DỮ LIỆU** |

**Khuyến nghị kết hợp (`A + D`, hoặc nâng lên `C + D` nếu bổ sung 1 dataset công khai có timestamp):**
- **Nếu KHÔNG tải thêm dataset mới:** Áp dụng **Phương án A + D**:
  - Giữ nguyên kết quả **B1** trên ASSISTments làm mốc nghiên cứu BKT 4 tham số (`experiments/phase5/`).
  - Giữ nguyên **Production Baseline `(0.25, 0.15, 0.25, 0.10, 0.03)`** trên Smart Classroom (vì dữ liệu nội bộ `aiclassroom` chỉ có `18` obs và không có căn cứ khoa học để thay thế bằng tham số Mỹ `L0=0.682, G=0.384`).
  - Chỉ mở rộng nghiên cứu offline nếu người dùng muốn làm thêm ablation/regularization (vd hierarchical/L2 prior cho `19/98` skill phân tán của ASSISTments) hoặc kiểm thử độ nhạy pipeline Smart Classroom.
- **Nếu muốn thực sự fine-tune & kiểm chứng `P(F)` trên dữ liệu thật (Phương án C):** Cần người dùng cung cấp/tải thêm **01 dataset giáo dục công khai có đủ cả 4 trường `(student_id, skill_id, correct, timestamp)`** (ví dụ: *Junyi Academy 2015/2019 full problem log + Info_Content* hoặc *ASSISTments 2012-2013 / 2017*), **không trộn chung** với ASSISTments 2015.

---

## 2. Thứ tự công việc Phase 7 đề xuất

1. **Bước 7.2 — Chốt quyết định phạm vi dữ liệu với người dùng:**
   - Chọn **(1) Dừng fine-tune production & giữ nguyên Baseline `(0.25, 0.15, 0.25, 0.10, 0.03)`** do dữ liệu nội bộ `NOT READY`, chỉ dùng kết quả Phase 5 làm tài liệu nghiên cứu; **HOẶC**
   - Chọn **(2) Bổ sung 01 dataset công khai có `correct + timestamp + skill_id`** để thực nghiệm EM 5 tham số (`P(F)`) trên dữ liệu thật, tách biệt hoàn toàn khỏi ASSISTments 2015.
2. **Bước 7.3 — Nếu có dataset mới có timestamp:** Chuẩn hóa về schema thống nhất `(student_id, skill_id, correct, timestamp_utc, source_id)` tái sử dụng `normalizer.py` & `forget_em.py`, chia `Train/Val/Test` theo `student_id`, chạy lệnh fine-tune ở terminal (do người dùng thực hiện hoặc phê duyệt).
3. **Bước 7.4 — Đánh giá Production Gate:** Không cập nhật `src/ai-service/app/config.py` cho đến khi có bằng chứng cải thiện trên dữ liệu mục tiêu hoặc quyết định nghiệm thu rõ ràng.
