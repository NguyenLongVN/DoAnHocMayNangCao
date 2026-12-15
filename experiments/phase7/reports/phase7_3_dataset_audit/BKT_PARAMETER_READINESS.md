# ĐÁNH GIÁ MỨC ĐỘ SẴN SÀNG TỪNG THAM SỐ BKT (`BKT_PARAMETER_READINESS`)

**Dataset:** `ASSISTments 2012-2013` (`2,711,813` quan sát hợp lệ trên `29,018` HS, `265` skills)  
**Chế độ:** Đánh giá trước fine-tuning (chưa chạy EM)

## 1. Đánh giá chi tiết 5 tham số

| Tham số | Verdict | Bằng chứng định lượng | Hạn chế & Rủi ro nhận dạng | Điều kiện bổ sung (nếu có) |
|---|---|---|---|---|
| **`P(L0)`** | **READY** | `378,661` chuỗi khởi đầu độc lập trên `29,018` học sinh và `265` skills; `correct` hợp lệ `100%` (`69.54%` đúng). | `22.54%` (`85,340`) chuỗi chỉ có độ dài `1`. | Lọc cohort nghiên cứu có `>= 2` quan sát/HS khi chia tập (giống Phase 5). |
| **`P(T)`** | **READY** | **`247,862` chuỗi (`65.46%`) có độ dài `>= 3`**, `166,609` chuỗi `>= 5`, `79,175` chuỗi `>= 10`; `21,490` HS có `>= 2` chuỗi `>= 3`. | Cần tách biệt chuyển trạng thái học `P(T)` với sụt giảm sau gap dài `P(F)` bằng EM 5 tham số (`forget_em.py`). | Bắt buộc sort theo `start_time` trước khi đánh chỉ số chuỗi (`1,164,103` dòng CSV gốc không theo thứ tự thời gian). |
| **`P(G)`** | **READY** | `825,935` quan sát `0.0` và `1,885,667` quan sát `1.0`; chỉ `211` (`0.0078%`) fractional `correct`. | Nếu giữ fractional làm nhị phân cần thống nhất ngưỡng `0.70` (hoặc loại `211` dòng quá nhỏ / mask unlabeled). | Áp dụng nhất quán quy tắc nhị phân/unlabeled với Phase 5. |
| **`P(S)`** | **READY** | Đủ chuỗi dài (`mean = 7.16`, `max = 335`) để quan sát lỗi sai xen kẽ sau khi đã nắm vững (`P(K)` cao). | Độ khó câu hỏi `problem_id` (`179,999` câu) không đồng nhất bên trong cùng `skill_id`. | Dùng multi-seed EM với ràng buộc `P(G) + P(S) < 1.0`. |
| **`P(F)`** | **READY** | `385,864` gap `>= 1d` (`143,710` chuỗi, `16,383` HS); `280,648` gap `>= 7d` (`122,198` chuỗi, `13,954` HS); `199,082` gap `>= 14d`; **`1,285,307` quan sát duy nhất sau gap `>= 1d`**; tỷ lệ đúng sụt từ `0.752 -> 0.680` (`>=1d`) đến `0.805 -> 0.692` (`>=14d`). | `55.71%` (`3.41M`) dòng gốc bị loại vì `skill_id = NaN` (nếu học sinh có luyện bài không gắn `skill_id` trong khoảng nghỉ, sự kiện đó không nằm trong chuỗi); `end_before_start` trên `727` dòng (nên dùng `start_time`). | So sánh ablation `F0 (P(F)=0)` vs `F1 (P(F)=0.03)` vs `F2 (EM 5 tham số)` ở Phase 7.4; tránh tự suy diễn cho miền Smart Classroom VN. |

## 2. Kết luận tổng thể

**Verdict tổng thể:** **`READY FOR BKT4` & `READY FOR BKT5`** (trên dữ liệu nghiên cứu ngoại tuyến `ASSISTments 2012-2013`).
