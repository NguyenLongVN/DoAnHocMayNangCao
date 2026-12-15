# BÁO CÁO KIỂM TOÁN DỮ LIỆU NỘI BỘ & MỨC ĐỘ SẴN SÀNG FINE-TUNE BKT (PHASE 7.1)

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 7.1 — BKT Internal Data Audit & Fine-Tuning Readiness  
**Thời điểm kiểm toán:** `2026-12-09T18:31:28Z`  
**Chế độ:** READ-ONLY AUDIT (Không chạy EM, không fine-tune, không sửa dữ liệu/schema/baseline)  
**Kết luận tổng thể:** **`NOT READY`** — Dữ liệu nội bộ hiện tại **chưa đủ điều kiện** để fine-tune mô hình BKT 5 tham số bằng EM.

---

## 1. Phạm vi, Nguồn dữ liệu và Schema thực tế

Qua kiểm tra trực tiếp mã nguồn ([normalizer.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/scoring/normalizer.py), [replay.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/scoring/replay.py)) và PostgreSQL `aiclassroom-postgres`, luồng dữ liệu BKT thực tế đọc từ các bảng:

- `users`, `classes`, `subjects`, `topics` (`is_active`), `questions`, `quizzes`
- `quiz_attempts` (`student_id`, `status`, `decision`, `started_at`, `submitted_at`, `attempt_number`)
- `attempt_question_snapshots` (`source_question_id`, `type`, `max_points`, `topic_weights_snapshot`, `options_snapshot`)
- `attempt_answers` (`id`, `attempt_id`, `snapshot_id`, `status`, `awarded_points`)
- `submissions` (hiện có `0` bản ghi ở cả hai DB) và `student_topic_mastery` (trạng thái materialized đầu ra)

**Phân tách hai database trên cùng PostgreSQL instance:**
1. **`aiclassroom` (Primary Internal/Dev DB):** Chứa dữ liệu người dùng/dev thực tế của hệ thống — đây là đối tượng đánh giá chính.
2. **`aiclassroom_phase6_test` (Phase 6 Synthetic Test DB):** Chứa dữ liệu kiểm thử tự động tạo trong Phase 6 — **không phải dữ liệu học tập thật**, chỉ được đối chiếu riêng để kiểm tra năng lực kỹ thuật của pipeline chuẩn hóa.

**BKT Production Baseline được giữ nguyên:** `P(L0)=0.25`, `P(T)=0.15`, `P(G)=0.25`, `P(S)=0.10`, `P(F)=0.03`, `CORRECT_THRESHOLD=0.70`.

---

## 2. Kết quả Kiểm toán Chất lượng Dữ liệu (`BKT_DATA_QUALITY.json`)

Artifact: [BKT_DATA_QUALITY.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1_data_audit/BKT_DATA_QUALITY.json)

| Chỉ số | `aiclassroom` (Internal/Dev) | `aiclassroom_phase6_test` (Synthetic Test) |
|---|---:|---:|
| Tổng `users` | 140 | 54 |
| Học sinh có `quiz_attempts` | 21 | 47 |
| Tổng `classes` / `subjects` | 80 / 2 | 5 / 2 |
| Tổng `topics` (`is_active=true`) | 54 (54) | 6 (6) |
| Tổng `questions` / `quizzes` | 27 / 22 | 36 / 11 |
| Tổng `quiz_attempts` | 25 (`22 VALID`, `3 VOID`) | 65 (`64 VALID`, `1 VOID`) |
| Tổng `attempt_answers` | 25 | 439 |
| Tổng `submissions` | 0 | 0 |
| **Quan sát hợp lệ sau chuẩn hóa Phase 1** | **18** | **389** |
| Bị loại do trạng thái (`SKIPPED_VOID` / `NEEDS_MANUAL`) | 3 (`VOID`) | 5 (`1 VOID`, `4 NEEDS_MANUAL`) |
| Bị loại do thiếu/lỗi `submitted_at` | 4 | 45 |
| Nhãn `correct = 1` / `correct = 0` (`rate`) | 3 / 15 (`16.67%`) | 257 / 132 (`66.07%`) |
| Điểm lẻ `fractional` (`0 < raw_score < 1`) | 0 | 3 |
| Trùng lặp `answer_id` / trùng logic | 0 / 0 | 0 / 0 |
| Timestamp lỗi (`submitted < started` / future / đảo thứ tự) | 0 / 0 / 0 | 0 / 0 / 0 |

**Nhận xét chất lượng (`aiclassroom`):**
- Mặc dù có `140` users và `80` classes, **phần lớn tài khoản không có hoạt động làm bài** (`119/140` users không có `quiz_attempts`).
- Trong `25` câu trả lời hiện có, `7` câu bị loại (`3` do `VOID`, `4` do thiếu/lỗi `submitted_at`), chỉ còn **`18` quan sát hợp lệ**.
- Không có dữ liệu trùng lặp hay sai thứ tự thời gian trên `18` quan sát hợp lệ, nhưng quy mô mẫu quá nhỏ và lệch nhãn mạnh (`16.67%` đúng).

---

## 3. Độ phủ Topic & Chuỗi Thời gian (`BKT_TOPIC_COVERAGE.json`, `BKT_TEMPORAL_COVERAGE.json`)

Artifacts: [BKT_TOPIC_COVERAGE.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1_data_audit/BKT_TOPIC_COVERAGE.json), [BKT_TEMPORAL_COVERAGE.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1_data_audit/BKT_TEMPORAL_COVERAGE.json)

### 3.1. Độ phủ Topic trên `aiclassroom`
- Tổng số topic active: **`54`**.
- Số topic có ít nhất 1 quan sát hợp lệ: **`16 / 54` (`29.6%`)**.
- Phân bố số quan sát theo topic:
  - `0` quan sát: **`38` topics (`70.4%`)**
  - `< 5` quan sát: **`16` topics (`29.6%`)**
  - `5–19` / `20–49` / `>= 50` quan sát: **`0` topics**

### 3.2. Độ dài chuỗi & Phân bố thời gian trên `aiclassroom`
- Học sinh có quan sát hợp lệ: **`16`**.
- Tổng số chuỗi `(student_id, topic_id)`: **`16`**.
- Độ dài chuỗi `(student_id, topic_id)`:
  - Độ dài `1`: **`14` chuỗi (`87.5%`)**
  - Độ dài `2`: **`2` chuỗi (`12.5%`)**
  - Độ dài `>= 3`: **`0` chuỗi (`0%`)**
- Khoảng thời gian quan sát: `2026-12-02T18:54:59Z` → `2026-12-03T06:35:14Z` (~`11.7 giờ`).
- Chuỗi có `>= 2` mốc thời gian khác nhau: **`2`** (đều nằm trong khoảng `1 giờ – < 1 ngày`).
- Chuỗi có khoảng gián đoạn **`>= 1 ngày`** hoặc **`>= 7 ngày`**: **`0`**.

*(Đối chiếu `aiclassroom_phase6_test`: có `389` quan sát synthetic trong cùng `1` ngày `2026-12-09`, `232/265` bước chuyển có `delta_days = 0`, `32` bước `< 1 giờ`, `1` bước `1h–1d`, và vẫn có `0` chuỗi có khoảng gián đoạn `>= 1 ngày`.)*

---

## 4. Đánh giá Khả năng Chuẩn hóa Schema & Huấn luyện 5 Tham số BKT

### 4.1. Khả năng chuẩn hóa về `(student_id, topic_id, correct, timestamp)`
- **Về mặt kỹ thuật: HOÀN TOÀN KHẢ THI.** Pipeline [normalizer.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/scoring/normalizer.py) đã trích xuất đầy đủ `student_id`, `primary_topic_id`, `correct` (theo ngưỡng `0.70`), `submitted_at` (UTC), kèm metadata quan trọng cho chuỗi: `attempt_number`, `source_id` (dedup), `raw_score`, `delta_days`.
- **Về mặt dữ liệu thực tế:** Không thể bù dữ liệu thiếu bằng dữ liệu giả; `4` bản ghi thiếu `submitted_at` và `3` bản ghi `VOID` bắt buộc phải loại bỏ.

### 4.2. Đánh giá khả năng ước lượng từng tham số trên `aiclassroom`

| Tham số | Khả năng ước lượng bằng EM | Lý do chi tiết từ dữ liệu thực tế |
|---|---|---|
| **`P(L0)`** | **Rất thấp / Không đại diện** | Chỉ có `16` chuỗi trên `16/54` topic (`38` topic = `0` mẫu), tỷ lệ đúng lệch nặng (`16.67%`). |
| **`P(T)`** | **Không thể ước lượng** | `14/16` chuỗi có độ dài `1`, chỉ có `2` chuỗi độ dài `2`, `0` chuỗi `>= 3` → không quan sát được sự chuyển trạng thái học tập qua nhiều bước. |
| **`P(G)` & `P(S)`** | **Không định danh được (Non-identifiable)** | Với `18` quan sát rời rạc và chuỗi độ dài `1–2`, EM bị đồng nhất hóa (identifiability degeneration) giữa `P(L0)`, `P(G)` và `P(S)`. |
| **`P(F)`** | **Hoàn toàn không thể ước lượng** | `0` chuỗi có khoảng gián đoạn `>= 1 ngày`, toàn bộ dữ liệu gói gọn trong ~`11.7` giờ → không có tín hiệu suy giảm trí nhớ theo ngày. |

### 4.3. Nhận xét tổng hợp về rủi ro mô hình
- **Quy mô mẫu & độ phủ topic:** `18` quan sát cho `54` topic không đủ ước lượng ngay cả mô hình gộp toàn cục (global BKT), càng không thể ước lượng per-topic.
- **Hội tụ EM & Overfitting:** EM trên `18` điểm dữ liệu sẽ suy biến về các giá trị biên (`0.0` / `1.0`) và overfit tuyệt đối.
- **Data leakage khi chia tập:** Nếu chia `Train / Val / Test` theo học sinh (`16` học sinh), tập Val/Test gần như không có độ phủ topic chung với Train để đánh giá công bằng.

---

## 5. Kết luận & Điều kiện để đạt `READY` (`NOT READY`)

**Kết luận cuối cùng:** **`NOT READY`**

### Dữ liệu còn thiếu và lộ trình thu thập tối thiểu trước khi fine-tune
1. **Dữ liệu thiếu hiện tại:**
   - Số lượng học sinh làm bài thực tế (`16` học sinh có dữ liệu hợp lệ quá ít).
   - Chuỗi tương tác đa lượt trên cùng `(student_id, topic_id)` (`0` chuỗi có độ dài `>= 3`).
   - Chuỗi học tập trải dài nhiều ngày có khoảng gián đoạn (`0` chuỗi có `gap >= 1 ngày`) để học `P(F)`.
   - Độ phủ topic (`38/54` topic chưa có bất kỳ quan sát nào).
2. **Ngưỡng thu thập khuyến nghị từ hoạt động học tập thực tế (không dùng dữ liệu giả):**
   - Tối thiểu `>= 100–200` học sinh thật tham gia làm quiz/bài tập (để chia `Train/Val/Test` theo học sinh không bị rỗng).
   - Mỗi topic mục tiêu cần tối thiểu `>= 30–50` quan sát hợp lệ từ nhiều học sinh, với chuỗi `(student_id, topic_id)` dài `>= 3–5` lượt tương tác.
   - Riêng để fine-tune `P(F)`, cần thu thập dữ liệu lặp lại trên cùng `(student_id, topic_id)` cách nhau tối thiểu `1–14+` ngày (có quan sát sau khoảng gián đoạn) ở quy mô đủ lớn (`>= 50–100` chuỗi đa ngày).
   - Khắc phục bản ghi thiếu `submitted_at` ở luồng tạo attempt nếu có attempt hoàn tất nhưng chưa ghi `submitted_at`.
