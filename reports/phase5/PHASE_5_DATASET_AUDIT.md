# PHASE 5 – DATASET ACQUISITION & QUALITY AUDIT REPORT
## Checkpoint 0 – Read-Only Dataset Audit

**Dự án:** Smart Classroom AI Education Platform  
**Giai đoạn:** Phase 5 – Dataset / BKT Parameter Tuning / Ablation Study  
**Checkpoint:** 0 – Dataset Audit (READ-ONLY)  
**Ngày thực hiện:** 2026-12-09  
**Baseline BKT đang bảo lưu (Phase 2):** `P(L0) = 0.25`, `P(T) = 0.15`, `P(G) = 0.25`, `P(S) = 0.10`, `P(F) = 0.03`  
**Final Verdict:** **`PASS WITH LIMITATIONS`**

---

## 1. Executive Summary

Đợt kiểm toán độc lập (read-only) toàn bộ dữ liệu tại `datasets/phase5/` cho thấy **sự khác biệt rất lớn về mức độ sẵn sàng BKT giữa hai bộ dữ liệu**:

1. **ASSISTments (`datasets/phase5/assistments/2015_100_skill_builders_main_problems.csv`):**
   - Quy mô: **`708,631`** bản ghi, **`19,917`** học sinh (`user_id`), **`100`** skill-builder (`sequence_id`), **`124,936`** cặp `(user_id, sequence_id)`, **`0`** giá trị thiếu, **`0`** bản ghi trùng hoàn toàn, `log_id` tăng đơn điệu 100% theo file order của từng học sinh.
   - Đủ điều kiện thực nghiệm **BKT 4 tham số (`P(L0), P(T), P(G), P(S)`), EM Training và GroupKFold theo học sinh** nhưng có **3 giới hạn bắt buộc phải xử lý ở Checkpoint 1**:
     1. Cột `correct` là kiểu `float64`, trong đó **`24,830` dòng (`3.50%`) là giá trị thập phân** (`0.666666667`, `0.333333333`, `0.75`, `0.5`, `0.25`, ...) chứ không hoàn toàn nhị phân `0/1`.
     2. **Không có `submitted_at` (timestamp)** → không tính được `delta_days` → **không thể tối ưu hoặc kiểm chứng Forget `P(F)`**.
     3. **Không có `question_id` (`problem_id`) riêng lẻ**, chỉ có `sequence_id` đóng vai trò proxy kỹ năng/nhóm bài tập.

2. **Junyi Academy (`datasets/phase5/junyi/learning_activity_2019..2024.parquet`):**
   - Quy mô rất lớn: **6 tệp Parquet**, tổng **`4,569,207,435` bytes (~4.26 GiB)**, **`1,187,428,574`** bản ghi, **`2,022,914`** học sinh (`user_key`), **`149,275`** học liệu (`content_key`), **`0`** giá trị null, có timestamp theo giờ Đài Loan (`activity_hour_tw`, `2019-01-01` → `2024-12-31`).
   - Tuy nhiên, **bộ Junyi hiện có KHÔNG đủ điều kiện dùng trực tiếp cho BKT/EM/Forget** vì **2 khoảng trống chí mạng**:
     1. **Không có nhãn đúng/sai (`correct` / `is_correct`):** Cột `points_earned` (`0..750`, 41 giá trị trên `Exercise`) là điểm thưởng/năng lượng gamification (bằng chứng thực nghiệm: `15,164,807 / 15,164,808` dòng `Exam` và `100%` dòng `Article` có `points_earned = 0`; trên `Exercise` có các mức `225, 0, 75, 25, 70, 210, 195...`). Không có tài liệu codebook đi kèm nên việc tự quy đổi `points_earned` thành `correct = 0/1` là **`UNSAFE`**.
     2. **Không có bảng metadata nội dung/kỹ năng (`Info_Content`) và không có `question_id` riêng lẻ**, đồng thời lẫn cả `Video` (`50.22%`), `Article` (`0.68%`), `Exam` (`1.28%`) và `Exercise` (`47.82%`).

3. **Kết luận tổng quát (`PASS WITH LIMITATIONS`):**
   - **ASSISTments 2015** có thể dùng làm **dataset chính cho thực nghiệm BKT 4 tham số + EM Training** (không gồm `P(F)`), sau khi chốt quy tắc xử lý phần thập phân của `correct` ở Checkpoint 1.
   - **Junyi 2019–2024** ở trạng thái hiện tại **chưa đủ điều kiện làm dataset BKT/Forget có nhãn** do thiếu nhãn `correct` và thiếu metadata `topic/skill` (chỉ có thể dùng phân tích hành vi/chuỗi thời gian hoặc cần bổ sung bảng attempt-correctness & content-metadata gốc từ Junyi).
   - **Forget `P(F)`:** Không có dataset thực tế nào trong kho hiện tại vừa có nhãn `correct` tin cậy vừa có `timestamp` → đề xuất bổ sung nguồn Junyi gốc (hoặc dataset có timestamp + correctness) hoặc dùng **Synthetic Dataset có kiểm soát** ở checkpoint sau để kiểm thử cơ chế `P(F)` (phải ghi rõ là dữ liệu tổng hợp).

---

## 2. Dataset Inventory

### 2.1. Sai khác đường dẫn thư mục phát hiện khi kiểm toán
- Prompt dự kiến thư mục ASSISTments là `datasets/phase5/ass/*.csv`, nhưng thư mục thực tế trên đĩa là **`datasets/phase5/assistments/`** (`datasets/phase5/ass/` không tồn tại). Không tự ý đổi tên hay di chuyển tệp theo đúng quy tắc read-only.

### 2.2. Bảng kiểm kê tệp dữ liệu

| Dataset | Tên tệp | Đường dẫn tương đối | Định dạng (Magic Bytes) | Kích thước (bytes) | Số bản ghi | Số cột | Đọc hoàn chỉnh | Lỗi hỏng |
|---|---|---|---|---:|---:|---:|---|---|
| ASSISTments | `2015_100_skill_builders_main_problems.csv` | `datasets/phase5/assistments/2015_100_skill_builders_main_problems.csv` | CSV UTF-8 (`head=b'user'`) | 18,334,729 | 708,631 | 4 | Có (`pandas.read_csv`) | Không |
| Junyi (2019) | `learning_activity_2019.parquet` | `datasets/phase5/junyi/learning_activity_2019.parquet` | Parquet (`PAR1`) | 422,002,271 | 115,774,334 | 8 | Có (`pyarrow.parquet`) | Không |
| Junyi (2020) | `learning_activity_2020.parquet` | `datasets/phase5/junyi/learning_activity_2020.parquet` | Parquet (`PAR1`) | 646,038,011 | 170,327,918 | 8 | Có (`pyarrow.parquet`) | Không |
| Junyi (2021) | `learning_activity_2021.parquet` | `datasets/phase5/junyi/learning_activity_2021.parquet` | Parquet (`PAR1`) | 1,447,582,205 | 388,599,256 | 8 | Có (`pyarrow.parquet`) | Không |
| Junyi (2022) | `learning_activity_2022.parquet` | `datasets/phase5/junyi/learning_activity_2022.parquet` | Parquet (`PAR1`) | 877,330,548 | 218,677,664 | 8 | Có (`pyarrow.parquet`) | Không |
| Junyi (2023) | `learning_activity_2023.parquet` | `datasets/phase5/junyi/learning_activity_2023.parquet` | Parquet (`PAR1`) | 603,980,975 | 149,809,184 | 8 | Có (`pyarrow.parquet`) | Không |
| Junyi (2024) | `learning_activity_2024.parquet` | `datasets/phase5/junyi/learning_activity_2024.parquet` | Parquet (`PAR1`) | 572,273,425 | 144,240,218 | 8 | Có (`pyarrow.parquet`) | Không |
| **Tổng Junyi** | **6 tệp Parquet** | `datasets/phase5/junyi/*.parquet` | **Parquet (`PAR1`)** | **4,569,207,435** | **1,187,428,574** | **8** | **Có** | **Không** |

### 2.3. Quan hệ giữa nhiều tệp trong Junyi
- Cả 6 tệp Junyi (`2019`–`2024`) là **6 phân vùng theo năm dương lịch (`calendar year partitions`) của cùng một bảng `learning_activity`** với schema 8 cột giống hệt nhau:
  - Khoảng thời gian mỗi tệp tách rời hoàn toàn từ `YYYY-01-01 00:00:00` đến `YYYY-12-31 23:00:00`.
  - Có sự giao thoa học sinh liên năm (`longitudinal panel`): trong tổng `2,022,914` `user_key` duy nhất toàn bộ 6 năm, có **`673,362` học sinh (`33.29%`) xuất hiện ở từ 2 năm trở lên** (`423,250` ở 2 năm; `163,189` ở 3 năm; `63,876` ở 4 năm; `17,842` ở 5 năm; `5,205` ở đủ 6 năm).
  - Tuy nhiên **`content_kind == "Exam"` chỉ xuất hiện từ năm `2022` trở đi** (`2022`: `2,214,188`; `2023`: `6,581,414`; `2024`: `6,369,206`).

---

## 3. Source & License Verification

Không tìm thấy tệp `README`, `LICENSE`, `metadata.json` hoặc thông tin phiên bản đi kèm trong `datasets/` hay thư mục gốc repository.

| Dataset | Nguồn gốc tải ban đầu | Phiên bản / Phát hành | Giấy phép (License) | Điều kiện sử dụng | Trạng thái xác minh |
|---|---|---|---|---|---|
| ASSISTments | Tên tệp gợi ý bộ ASSISTments 2015 Skill Builders (`2015_100_skill_builders_main_problems.csv`), nhưng **không có URL/metadata nguồn trong repo** | `UNKNOWN` (chỉ có tên tệp mang chuỗi `2015_100_skill_builders`) | `UNKNOWN` | `UNKNOWN` | **Chưa xác minh nguồn & giấy phép** — cần bổ sung tài liệu nguồn/license trước khi công bố học thuật. |
| Junyi Academy | Tên tệp & cột (`activity_hour_tw`, `user_key`, `content_key`, `is_mission_mode`) phù hợp nhật ký hoạt động Junyi (`learning_activity_2019..2024`), nhưng **không có README/metadata/codebook trong repo** | `UNKNOWN` (dữ liệu phủ 2019–2024) | `UNKNOWN` | `UNKNOWN` | **Chưa xác minh nguồn & giấy phép** — yêu cầu bổ sung nguồn tải, codebook cho `points_earned`, và bảng `Info_Content`. |

---

## 4. Schema Analysis

### 4.1. ASSISTments (`2015_100_skill_builders_main_problems.csv`)

| # | Cột | Kiểu (`pandas`) | Giá trị mẫu | Nhận xét |
|---|---|---|---|---|
| 1 | `user_id` | `int64` | `50121`, `50964` | Mã định danh học sinh. |
| 2 | `log_id` | `int64` | `167478035`, `167478043` | Mã tương tác duy nhất tăng dần theo thời gian ghi log (nhưng không có timestamp thực). |
| 3 | `sequence_id` | `int64` | `7014` | Mã chuỗi bài tập rèn kỹ năng (Skill Builder ID — có đúng `100` giá trị). Không phải `question_id` đơn lẻ. |
| 4 | `correct` | `float64` | `0.0`, `1.0`, `0.666666667` | Điểm đúng ở dạng thực `[0.0, 1.0]`, có giá trị thập phân do gợi ý/thử nhiều lần. |

### 4.2. Junyi (`learning_activity_2019..2024.parquet`)

| # | Cột | Kiểu (`Arrow`) | Khoảng giá trị thực tế | Nhận xét |
|---|---|---|---|---|
| 1 | `user_key` | `int64` | `1` .. `2,022,914` | Mã học sinh. |
| 2 | `content_key` | `int64` | `1` .. `149,275` | Mã nội dung học liệu (Exercise/Video/Article/Exam). Không kèm bảng tên topic/skill. |
| 3 | `content_kind` | `string` | `Exercise`, `Video`, `Article`, `Exam` | Phân loại loại nội dung; chỉ `Exercise`/`Exam` liên quan làm bài, nhưng không có nhãn đúng/sai. |
| 4 | `activity_hour_tw` | `timestamp[us]` | `2019-01-01 00:00:00` .. `2024-12-31 23:00:00` | Thời gian làm tròn tới giờ (`:00:00`), múi giờ Đài Loan (UTC+8 theo tên cột `_tw`, nhưng Arrow schema không gắn metadata `tz`). |
| 5 | `user_record_seq` | `int64` | `1` .. `294,675` | Thứ tự bản ghi của mỗi `user_key`. |
| 6 | `total_seconds_taken` | `int64` | `0` .. `1,800` | Thời lượng làm/xem tính bằng giây, bị cắt trần (`capped`) tại `1,800` giây (30 phút). |
| 7 | `points_earned` | `int64` | `0` .. `750` | Điểm thưởng tích lũy (energy points), **không phải nhãn `correct` nhị phân**. |
| 8 | `is_mission_mode` | `bool` | `False`, `True` | Cờ chế độ nhiệm vụ giao bài trên nền tảng Junyi. |

---

## 5. Data Quality Statistics

*Lưu ý minh bạch phương pháp đo:*
- **ASSISTments (`708,631` dòng):** Toàn bộ số liệu dưới đây được đo **chính xác 100%** trên toàn bộ tệp.
- **Junyi (`1,187,428,574` dòng):** Quy mô, missing, `unique_users`, `unique_contents`, phân phối `content_kind`, `points_earned`, `total_seconds_taken`, `is_mission_mode`, và phân bố theo tháng được đo **chính xác 100%** qua streaming toàn bộ `1,187,428,574` dòng bằng PyArrow/NumPy. Thống kê cấp chuỗi theo học sinh và khoảng cách `delta_days` được đo **chính xác trên phân nhóm tất định 1/64 học sinh toàn lịch sử 6 năm** (`user_key % 64 == 0`: **`18,468,142` dòng**, **`31,608` học sinh**, trong đó **`8,853,314` dòng `Exercise`** của **`24,289` học sinh**).

### 5.1. ASSISTments (`2015_100_skill_builders_main_problems.csv`)
- **Tổng số bản ghi:** `708,631`
- **Học sinh duy nhất (`user_id`):** `19,917`
- **Câu hỏi duy nhất (`question_id`):** `N/A` (không có cột câu hỏi)
- **Skill Builder duy nhất (`sequence_id`):** `100`
- **Cặp `(user_id, sequence_id)` duy nhất:** `124,936`
- **Phân bố `correct`:**
  - `1.0`: `500,379` (`70.61%`)
  - `0.0`: `183,422` (`25.88%`)
  - Giá trị thập phân (`24,830` dòng = `3.50%`): `0.666666667` (`15,981`), `0.333333333` (`8,383`), `0.75` (`282`), `0.5` (`101`), `0.25` (`75`), `0.9` (`3`), `0.8` (`2`), `0.2` (`2`), `0.1` (`1`).
  - Trung bình `correct` toàn tập: **`0.7255`**; trung vị tỷ lệ đúng theo từng `sequence_id`: `0.7411` (min `0.5091`, max `0.9303`).
- **Tương tác / học sinh:** min `1`, p25 `9`, median **`21`**, mean `35.58`, p75 `46`, p95 `116`, max `632`.
- **Tương tác / `sequence_id`:** min `268`, p25 `3,194`, median **`6,522.5`**, mean `7,086.31`, p75 `9,858`, p95 `16,004.55`, max `22,115`.
- **Tương tác / cặp `(user_id, sequence_id)`:** min `1`, p25 `3`, median **`4`**, mean `5.67`, p75 `7`, p95 `14`, max `130`. Có **`96.50%`** cặp có `>= 2` lần làm và **`94.75%`** cặp có `>= 3` lần làm.
- **Số `sequence_id` khác nhau / học sinh:** min `1`, p25 `2`, median **`4`**, mean `6.27`, p75 `8`, p95 `19`, max `45`.

### 5.2. Junyi (`2019–2024`, tổng 6 tệp)
- **Tổng số bản ghi (100%):** **`1,187,428,574`**
- **Học sinh duy nhất (100%):** **`2,022,914`**
- **Nội dung duy nhất (`content_key`, 100%):** **`149,275`**
- **Phân bố theo `content_kind` (100%):**
  - `Video`: `596,281,241` (`50.22%`)
  - `Exercise`: `567,850,188` (`47.82%`)
  - `Exam`: `15,164,808` (`1.28%`, chỉ có từ năm 2022–2024)
  - `Article`: `8,132,337` (`0.68%`)
- **Phân bố `is_mission_mode` (100%):** `True`: `483,995,652` (`40.76%`), `False`: `703,432,922` (`59.24%`). Riêng trên `Exercise`: `True` `243,884,552`, `False` `323,965,636`. Trên `Exam`: `True` `14,254,363` (`94.00%`), `False` `910,445`.
- **Giá trị bất thường `total_seconds_taken` (100%):** min `0`, mean `32.59s`, max `1,800s`; có **`1,842,704`** dòng bằng `0s`, **`1,481,123`** dòng bị cắt trần tại `1,800s`, `0` giá trị âm.
- **Phân bố `points_earned` (100%):** min `0`, max `750`.
  - Trên `Exercise` (`41` giá trị rời rạc): phổ biến nhất là `225` (`233,204,774`), `0` (`97,928,818`), `75` (`79,281,643`), `25` (`52,320,177`), `70` (`12,913,959`), `210` (`12,363,157`), `195` (`11,422,525`), ...
  - Trên `Exam`: `15,164,807` dòng bằng `0` (`99.999993%`), `1` dòng bằng `25`.
  - Trên `Article`: `8,132,337` dòng bằng `0` (`100%`).
  - Trên `Video`: nhiều mức từ `0` (`125,411,573`) đến các mức `75..88+` theo phần trăm xem.
- **Chuỗi theo học sinh (`Exercise` trên phân nhóm 1/64 toàn lịch sử = `8,853,314` dòng, `24,289` học sinh, `6,243` `content_key`, `890,653` cặp `(user_key, content_key)`):**
  - Số dòng `Exercise` / học sinh: min `1`, p25 `20`, median **`79`**, mean `364.50`, p75 `302`, p95 `1,581.6`, max `26,514`.
  - Số dòng `Exercise` / cặp `(user_key, content_key)`: min `1`, p25 `5`, median **`7`**, mean `9.94`, p75 `12`, p95 `25`, max `2,681` (`96.93%` cặp có `>= 2` lần, `94.03%` có `>= 3` lần).

---

## 6. Missing Values Analysis

| Dataset | Cột | Số thiếu | Tỷ lệ (%) | Ảnh hưởng đến BKT |
|---|---|---:|---:|---|
| ASSISTments | `user_id`, `log_id`, `sequence_id`, `correct` | `0` trên tất cả 4 cột | `0.00%` | Không có missing trong bảng, nhưng thiếu hẳn các cột cần cho Phase 1–2 (`submitted_at`, `question_id`, `question_type`). |
| Junyi (6 tệp) | Tất cả 8 cột (`user_key`, `content_key`, `content_kind`, `activity_hour_tw`, `user_record_seq`, `total_seconds_taken`, `points_earned`, `is_mission_mode`) | `0` trên toàn bộ `1,187,428,574` dòng | `0.00%` | Không có null ở mức cột hiện có, nhưng thiếu hẳn cột `correct`/`is_correct`, thiếu `question_id`, và thiếu bảng topic/skill. |

---

## 7. Duplicate Analysis

| Kiểm tra trùng lặp | ASSISTments (100% toàn tập `708,631` dòng) | Junyi (phân nhóm 1/64 toàn lịch sử `18,468,142` dòng) | Đánh giá BKT |
|---|---|---|---|
| Bản ghi trùng hoàn toàn tất cả cột | **`0`** | **`0`** | Không có lỗi nhân bản bản ghi thô. |
| Trùng khóa tương tác (`log_id` / `(user_key, user_record_seq)`) | `0` (`log_id` duy nhất 100%) | `0` (`(user_key, user_record_seq)` duy nhất 100%) | Có khóa tương tác ổn định để map `source_id`. |
| Trùng `(student, skill/content)` | `583,695` dòng lặp lại trong `124,936` cặp `(user_id, sequence_id)` | `16,604,046` (toàn bộ loại) / `7,962,661` (`Exercise`) dòng lặp lại | Đây là **chuỗi luyện tập lặp lại hợp lệ của học sinh trên cùng kỹ năng/bài tập**, cần giữ nguyên thứ tự chứ không xóa. |
| Tương tác xuất hiện ở nhiều tệp | Không (1 tệp) | Các năm phân vùng rời nhau (`2019`..`2024`), `0` trùng `(user_key, user_record_seq)` liên năm | Không bị giao thoa trùng lặp giữa 6 tệp Parquet. |

---

## 8. Timestamp & Temporal Analysis

| Tiêu chí | ASSISTments | Junyi (`learning_activity_2019..2024.parquet`) |
|---|---|---|
| Có timestamp không? | **Không** (chỉ có số thứ tự `log_id`) | **Có** (`activity_hour_tw`) |
| Kiểu dữ liệu & múi giờ | N/A | `timestamp[us]`, naive trong schema Parquet; tên cột `_tw` biểu thị giờ Đài Loan (UTC+8), làm tròn xuống đầu giờ (`HH:00:00`). |
| Số hợp lệ / thiếu / lỗi | N/A | `1,187,428,574` hợp lệ / `0` thiếu / `0` lỗi |
| Khoảng thời gian | N/A | `2019-01-01 00:00:00` → `2024-12-31 23:00:00` (6 năm liên tục; đỉnh điểm tháng `2021-05` đạt `86.16M` và `2021-06` đạt `87.63M` dòng) |
| Phân bố `delta_days` | **Không tính được** | Trên `7,962,661` khoảng cách liên tiếp cùng `(user_key, content_key)` loại `Exercise` (nhóm 1/64): `0` ngày (cùng giờ): `6,805,127` (`85.46%`); `(0, 1]` ngày: `334,419` (`4.20%`); `(1, 7]` ngày: `456,750` (`5.74%`); `(7, 30]` ngày: `200,168` (`2.51%`); `> 30` ngày: `166,197` (`2.09%`), mean `4.20` ngày, p95 `6.625` ngày, max `2,099.92` ngày. |
| Đánh giá phục vụ Forget `P(F)` | **Không khả thi** | Có khoảng cách ngày đa dạng trên `Exercise` (~`14.54%` khoảng cách `> 0` ngày), nhưng độ phân giải bị làm tròn theo giờ (các lượt cùng giờ đều có `delta_days = 0`) và **không có nhãn `correct` đáng tin cậy** để huấn luyện/đánh giá Forget. |

---

## 9. BktObservation Mapping

### 9.1. Ánh xạ ASSISTments → `BktObservation` (Phase 1)

| Trường BKT (`BktObservation`) | Trường gốc | Quy tắc ánh xạ | Khả dụng | Hạn chế |
|---|---|---|---|---|
| `source_id` | `log_id` | Chuyển `str(log_id)` | **DIRECT** | Sạch, duy nhất 100%. |
| `student_id` | `user_id` | Chuyển `str(user_id)` | **DIRECT** | Độc lập, không trộn học sinh. |
| `question_id` | *Không có* | Không có ID câu hỏi riêng lẻ | **MISSING** | Không tách được câu hỏi khác nhau trong cùng `sequence_id` (lưu ý `sequence_id` không phải `question_id`). |
| `primary_topic_id` | `sequence_id` | Dùng làm proxy skill/topic (`str(sequence_id)`) | **DERIVED** | `sequence_id` là Skill Builder của ASSISTments 2015, **không tương đương** `topic_id` môn học Smart Classroom. |
| `raw_score` | `correct` | Giá trị thực `[0.0, 1.0]` | **DIRECT** | `3.50%` là điểm thành phần (`0.333`, `0.667`, `0.5`...). |
| `correct` | `correct` | Nhị phân hóa ở ngưỡng xác định (vd `>= 0.70` như Phase 1, hoặc thử nhạy ngưỡng) | **DERIVED** | Cần chốt quy tắc xử lý `24,830` dòng thập phân ở Checkpoint 1; không giả vờ dữ liệu gốc là nhị phân thuần. |
| `question_type` | *Không có* | Không cung cấp | **MISSING** | Không thể suy đoán `SINGLE/MULTI/SHORT`. |
| `num_options` | *Không có* | Không cung cấp | **MISSING** | Không có thông tin số phương án trắc nghiệm. |
| `difficulty` | *Không có* | Không cung cấp | **MISSING** | Không có độ khó câu hỏi. |
| `submitted_at` | *Không có* | Không có timestamp | **MISSING** | **Không được tự bịa timestamp.** |
| `attempt_number` | `log_id` | Đánh số thứ tự tăng dần `1..N` theo `log_id` trong mỗi `(user_id, sequence_id)` | **DERIVED** | Chỉ xác định được thứ tự tương đối, không xác định được lần thi lại tách phiên. |
| `status` | *Ngầm định* | Bản ghi đã hoàn thành làm bài | **DERIVED** | Không có trạng thái `VOID`/`PENDING`/`IN_PROGRESS` như Backend DB. |
| `delta_days` | *Không có* | Không thể tính do thiếu `submitted_at` | **MISSING** | Chặn mọi thực nghiệm Forget `P(F)` trên ASSISTments. |

### 9.2. Ánh xạ Junyi → `BktObservation` (Phase 1)

| Trường BKT (`BktObservation`) | Trường gốc | Quy tắc ánh xạ | Khả dụng | Hạn chế |
|---|---|---|---|---|
| `source_id` | `user_key` + `user_record_seq` | Tổ hợp `f"{user_key}:{user_record_seq}"` | **DERIVED** | Duy nhất trên phân nhóm 1/64 kiểm tra. |
| `student_id` | `user_key` | Chuyển `str(user_key)` | **DIRECT** | Độc lập, theo dõi được xuyên suốt 2019–2024. |
| `question_id` | *Không có* | `content_key` là bài tập/học liệu cấp module, không phải từng câu hỏi cụ thể | **UNSAFE** | Một `content_key` lặp lại nhiều lượt làm liên tiếp trong cùng một giờ (`mean 9.94` lượt/cặp). |
| `primary_topic_id` | *Không có* | Thiếu bảng ánh xạ `content_key -> skill/topic/subject` | **MISSING** | Không có hệ thống skill/topic để nhóm kiến thức đúng nghĩa BKT. |
| `raw_score` | `points_earned` | Điểm thưởng `0..750` | **UNSAFE** | Là gamification energy points, không nằm trong `[0, 1]` và không phản ánh tỷ lệ điểm câu hỏi (`Exam` = `0` điểm 99.999993%). |
| `correct` | *Không có* | Không có `is_correct` / `correct`; suy từ `points_earned` không có căn cứ codebook | **UNSAFE** | **Nghiêm cấm tự đặt ngưỡng trên `points_earned` để gán `0/1` khi chưa có đặc tả chính thức.** |
| `question_type` | *Không có* | `content_kind` là `Exercise/Video/Article/Exam` | **MISSING** | Không phải `SINGLE/MULTI/SHORT`. |
| `num_options` | *Không có* | Không cung cấp | **MISSING** | Không có dữ liệu. |
| `difficulty` | *Không có* | Không cung cấp | **MISSING** | Không có dữ liệu. |
| `submitted_at` | `activity_hour_tw` | Chuyển từ UTC+8 (`Asia/Taipei`) sang UTC | **DERIVED** | Bị làm tròn xuống mức giờ (`:00:00`), mất thứ tự nội bộ trong cùng giờ nếu không ghép `user_record_seq`. |
| `attempt_number` | `user_record_seq` | Sắp thứ tự nội bộ theo `user_record_seq` | **DERIVED** | Cẩn thận nhầm lẫn với video/article xen giữa nếu không lọc `content_kind`. |
| `status` | `content_kind` | Chỉ `Exercise` là tương tác luyện tập (50.22% là `Video`) | **DERIVED** | `Video` và `Article` không phải bài làm đánh giá kiến thức. |
| `delta_days` | `activity_hour_tw` | Hiệu số ngày giữa 2 lần `Exercise` cùng `(user_key, content_key)` | **DERIVED** | Tính được về mặt số học (`max 2,099.9` ngày), nhưng bị lượng tử hóa theo giờ và vô nghĩa nếu không có `correct`. |

---

## 10. ASSISTments Suitability

- **Phù hợp cho BKT 4 tham số (`P(L0), P(T), P(G), P(S)`):** **CÓ (mức độ TỐT về cấu trúc chuỗi).** Có đủ `19,917` học sinh, `100` skill-builders (`sequence_id`), thứ tự `log_id` tăng chặt, `96.50%` chuỗi `(user_id, sequence_id)` có từ `2` tương tác trở lên (`median = 4`, `mean = 5.67`).
- **Điểm cần xử lý trước Checkpoint 1:** Quy tắc nhị phân hóa `3.50%` (`24,830` dòng) giá trị `correct` thập phân (ví dụ áp dụng đúng ngưỡng Phase 1 `threshold = 0.70`, tương tự `score_to_correct`, và kiểm thử độ nhạy khi loại bỏ hoặc giữ điểm thập phân).
- **Không phù hợp cho:** Tối ưu/đánh giá `P(F)` (vì thiếu hoàn toàn timestamp), và đánh giá đa dạng câu hỏi trong một topic (thiếu `question_id`).

## 11. Junyi Suitability

- **Phù hợp cho BKT / EM / Forget trên dữ liệu hiện có:** **CHƯA ĐỦ ĐIỀU KIỆN (`UNSUITABLE AS-IS`).**
- **Nguyên nhân kỹ thuật:**
  1. Thiếu hoàn toàn cột nhãn đúng/sai (`correct` / `is_correct`). Bằng chứng thực nghiệm chứng minh `points_earned` là điểm thưởng gamification, không dùng được thay nhãn `correct` một cách an toàn.
  2. Thiếu bảng metadata `Info_Content` (không biết `content_key` thuộc môn học nào, skill/topic nào, hay độ khó ra sao).
  3. Hơn một nửa dữ liệu (`50.90%`) là `Video` và `Article`, không phải câu trả lời bài tập.
- **Giá trị hiện có:** Chứng minh được về mặt quy mô log thời gian rằng `14.54%` các lần lặp lại `Exercise` diễn ra cách nhau `> 0` ngày (phù hợp phân tích khoảng cách học tập nếu sau này chủ đầu tư bổ sung đúng bảng log câu hỏi + nhãn đúng/sai + `Info_Content` của Junyi).

## 12. Cross-Dataset Comparison

| Tiêu chí | ASSISTments (`2015_100_skill_builders`) | Junyi (`learning_activity_2019..2024`) |
|---|---|---|
| Định dạng | CSV (`1` tệp, `18.33 MB`) | Parquet (`6` tệp, `4.57 GB`) |
| Số bản ghi | `708,631` | `1,187,428,574` (`567,850,188` `Exercise`) |
| Số học sinh | `19,917` | `2,022,914` |
| Số câu hỏi riêng lẻ | `0` (chỉ có `sequence_id` cấp skill-builder) | `0` (chỉ có `content_key` cấp học liệu) |
| Số skill / topic / content | `100` `sequence_id` | `149,275` `content_key` (chưa có ánh xạ skill/topic) |
| Có `correctness` tin cậy | **Có** (dạng `float64` `[0,1]`; `96.50%` là `0/1`, `3.50%` thập phân) | **Không** (`points_earned` là gamification points — `UNSAFE`) |
| Có timestamp | **Không** | **Có** (`activity_hour_tw`, làm tròn giờ UTC+8) |
| Có sequence theo học sinh | **Có** (qua `log_id`) | **Có** (`user_record_seq` + `activity_hour_tw`) |
| Có thể tính `delta_days` | **Không** | **Có về mặt thời gian** (nhưng vô dụng với BKT do thiếu `correct`) |
| Khả năng GroupKFold (theo student) | **Tốt** (`19,917` nhóm học sinh độc lập) | Khả thi theo `user_key`, nhưng thiếu nhãn `y` |
| Khả năng Temporal Split | **Kém** (chỉ tách theo thứ tự chuỗi, không có mốc ngày) | Tốt theo năm/tháng, nhưng thiếu nhãn `y` |
| Khả năng EM Training (`P(L0),P(T),P(G),P(S)`) | **Khả thi** | **Không khả thi trên tệp hiện tại** |
| Khả năng tối ưu Forget `P(F)` | **Không khả thi** | **Không khả thi trên tệp hiện tại** |

- **Khuyến nghị phân vai dữ liệu:**
  - **Dataset chính cho thực nghiệm BKT 4 tham số & EM Training:** **ASSISTments 2015** (`2015_100_skill_builders_main_problems.csv`), không gộp chung với Junyi.
  - **Dataset chưa đủ điều kiện sử dụng (cần bổ sung hoặc thay thế):** **Junyi 2019–2024** (hiện thiếu bảng `correct` và `Info_Content`).
  - **Synthetic Dataset:** Hiện dự án **chưa có synthetic dataset**. Đề xuất tạo ở Checkpoint 1+ **chỉ để kiểm thử có kiểm soát** cho bài toán nhận diện `P(F)` (nơi biết trước tham số thật `P(F)_true`), đồng thời đánh dấu rõ không phải dữ liệu học sinh thật.

---

## 13. EM Training Feasibility

- **Trên ASSISTments 2015:** **KHẢ THI** đối với BKT chuẩn 4 tham số `(P(L0), P(T), P(G), P(S))` theo từng `sequence_id` (với `100` kỹ năng, mỗi kỹ năng trung vị `6,522.5` lượt tương tác và `94.75%` cặp `(user_id, sequence_id)` có `>= 3` lần làm — đủ độ dài chuỗi để EM hội tụ và phân biệt `P(L0), P(T), P(G), P(S)`). Cần cố định `P(F) = 0.0` (hoặc tách thực nghiệm BKT không Forget do không có `delta_days`) và ràng buộc chống suy biến nhãn (`P(G) + P(S) < 1.0`, tránh label-flipping `P(G) > 0.5`).
- **Trên Junyi hiện có:** **KHÔNG KHẢ THI** vì không có biến quan sát nhị phân `correct` tin cậy cho bước E/M.

---

## 14. Forget P(F) Feasibility

- **ASSISTments 2015:** Không có timestamp nên `delta_days` không tồn tại → **Không tối ưu được `P(F)`.**
- **Junyi hiện có:** Mặc dù có timestamp theo giờ trải dài 6 năm (`14.54%` khoảng cách giữa 2 lần `Exercise` cùng `content_key` lớn hơn `0` ngày), tồn tại **3 rào cản ngăn cản tối ưu `P(F)` trên bộ tệp hiện tại**:
  1. Thiếu nhãn `correct` (yếu tố tiên quyết để đo sự sụt giảm xác suất trả lời đúng sau khoảng nghỉ).
  2. **Nguy cơ không định danh (non-identifiability) giữa Forget `P(F)` và Learning Transition `P(T)`:** Trong khoảng nghỉ giữa hai lần làm `Exercise`, học sinh có xem `Video` (`50.22%`) và đọc `Article` (`0.68%`), tức người học có thể **học thêm** chứ không chỉ **quên**; hơn nữa `85.46%` khoảng cách có `delta_days == 0` do timestamp làm tròn theo giờ.
  3. Thiếu ánh xạ `content_key -> skill/topic`.
- **Kết luận về `P(F)`:** Với kho dữ liệu thực tế hiện tại, **chưa thể tối ưu và kiểm chứng đáng tin cậy tham số `P(F)` từ dữ liệu thật**. Cần bổ sung một tập dữ liệu giáo dục công khai có cả **(1) timestamp chuẩn** và **(2) binary correctness + skill ID** (ví dụ *ASSISTments 2009/2012/2017* hoặc *Junyi Academy 2015/2019 full problem log* có `correct` & `topic`) trước khi tuyên bố tối ưu `P(F)` trên dữ liệu thật.

---

## 15. Evaluation Strategy Feasibility

- **GroupKFold theo học sinh:** Khả thi hoàn toàn trên **ASSISTments 2015** (`19,917` `user_id` tách biệt, đảm bảo zero student leakage giữa Train/Val/Test).
- **Next-step / Sequence Holdout trong học sinh:** Với `94.75%` cặp `(user_id, sequence_id)` có `>= 3` quan sát (tăng theo `log_id`), có thể đánh giá khả năng dự đoán bước kế tiếp `t+1` từ chuỗi `1..t` trong tập Test học sinh độc lập (hoặc so sánh `BKT baseline` với `EM-tuned BKT`).
- **Temporal Split theo ngày lịch:** Chưa thực hiện được trên ASSISTments vì thiếu timestamp; trên Junyi làm được theo năm/tháng nhưng thiếu nhãn `correct`.
- **Cô lập đánh giá độc lập:** Không gộp ASSISTments và Junyi. Mọi đánh giá thực nghiệm trên ASSISTments giữ `sequence_id` độc lập với schema `topic_id` của Smart Classroom.

---

## 16. Risks & Limitations

1. **Nguy cơ rò rỉ hoặc sai lệch nhãn nếu nhị phân hóa sai trên ASSISTments (`3.50%` thập phân):** Phải báo cáo đồng thời hiệu quả trên (a) ngưỡng `>= 0.70` khớp Phase 1 `score_to_correct`, và (b) phân tích độ nhạy khi `== 1.0` hoặc loại bỏ điểm thập phân.
2. **Nguy cơ tự bịa `correct` từ `points_earned` trên Junyi:** Dữ liệu thực nghiệm trên `Exam` (`99.999993%` bằng `0`) chứng minh việc tự đoán `points_earned > 0 => correct = 1` là sai về bản chất dữ liệu.
3. **Thiếu nguồn & giấy phép gốc (`UNKNOWN`):** Cả 2 thư mục đều thiếu README/license/codebook.
4. **Không tối ưu được `P(F)` trên kho dữ liệu hiện tại:** Nếu cố ép chạy tuning `P(F)` mà không có timestamp + `correct` thì kết quả hoàn toàn thiếu căn cứ khoa học.
5. **Khác biệt phân bố giữa ASSISTments (Mỹ, Skill Builder) và Smart Classroom (Việt Nam):** Tham số EM tối ưu trên ASSISTments chỉ phản ánh đặc trưng bộ dữ liệu ASSISTments 2015; không được tự ý ghi đè tham số baseline production (`0.25, 0.15, 0.25, 0.10, 0.03`) nếu chưa có bước kiểm định trên dữ liệu mục tiêu.

---

## 17. Recommendation for Checkpoint 1

Trước khi bắt đầu Checkpoint 1 (Thiết kế quy trình chuẩn hóa thực nghiệm, EM Training, Ablation & Evaluation), đề xuất các quyết định rõ ràng sau:

1. **Phạm vi dữ liệu thực tế dùng cho EM Training & Ablation 4 tham số:** Sử dụng **ASSISTments 2015** (`datasets/phase5/assistments/2015_100_skill_builders_main_problems.csv`) ở pipeline nghiên cứu ngoại tuyến (`reports/phase5/` hoặc nhánh experiment độc lập), **không sửa Phase 1–4 production**.
2. **Chốt xử lý `correct` thập phân trên ASSISTments:** So sánh nhất quán phương pháp nhị phân hóa `correct >= 0.70` (đồng bộ ngưỡng mặc định `BKT_CORRECT_THRESHOLD = 0.70` của Phase 1) với ngưỡng `1.0` ở bước kiểm tra độ nhạy.
3. **Xử lý bài toán Forget `P(F)`:**
   - **Lựa chọn khuyến nghị A (Dữ liệu thật):** Người dùng bổ sung thêm một bộ dữ liệu có đủ `(student_id, skill_id, correct, timestamp)` (hoặc bổ sung bảng `correctness + Info_Content` cho Junyi) nếu muốn tuning & ablation `P(F)` trên dữ liệu thật.
   - **Lựa chọn B (Controlled Synthetic Validation):** Tạo thêm một **Synthetic BKT+Forget benchmark** trong Checkpoint 1+ với tham số sinh đã biết trước để kiểm chứng toán học rằng thuật toán tuning khôi phục đúng `P(F)` khi có `delta_days` (và gắn nhãn rạch ròi là *Synthetic Control Study*).
4. **Cung cấp tài liệu nguồn/license:** Bổ sung thông tin nguồn tải và giấy phép của bộ ASSISTments 2015 và Junyi 2019–2024 để hoàn thiện hồ sơ nghiên cứu.

---

## 18. Final Verdict

**`PASS WITH LIMITATIONS`**

- **Căn cứ kết luận:**
  - Bộ **ASSISTments 2015** (`708,631` bản ghi, `19,917` học sinh, `100` skill-builders, `0` null, `0` duplicate) đạt chất lượng dữ liệu tốt và **đủ điều kiện chuyển sang Checkpoint 1 để thực nghiệm BKT 4 tham số (`P(L0), P(T), P(G), P(S)`), EM Training và GroupKFold** sau khi thống nhất quy tắc nhị phân hóa `3.50%` giá trị thập phân.
  - Tuy nhiên, không thể kết luận `PASS` hoàn toàn vì **Junyi 2019–2024** thiếu nhãn `correct` và bảng `topic/skill`, còn **ASSISTments 2015** thiếu `timestamp` — dẫn đến **chưa có dataset thực tế nào trong kho hiện tại đủ cả `timestamp + correct + skill` để tối ưu và kiểm chứng tham số Forget `P(F)`**.
