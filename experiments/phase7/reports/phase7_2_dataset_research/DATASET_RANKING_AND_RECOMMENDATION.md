# XẾP HẠNG & ĐỀ XUẤT ỨNG VIÊN DATASET (`DATASET_RANKING_AND_RECOMMENDATION`)

## 1. Bảng so sánh tổng hợp (Mục 8)

| Dataset | Student ID | Skill ID | Correctness | Interaction Timestamp | Multi-day Sequence | License | Access | BKT 4 | BKT 5 |
|---|---|---|---|---|---|---|---|---|---|
| **ASSISTments 2012–2013** | **VERIFIED** | **VERIFIED** | **VERIFIED** | **VERIFIED** | **UNKNOWN** *(năm học 2012–2013, cần kiểm tra phân bố sau khi tải)* | **VERIFIED** *(Research/Edu + citation)* | **VERIFIED** *(Public Figshare)* | **VERIFIED** | **PARTIAL** *(đủ 4 trường; cần xác minh gap distribution thực tế)* |
| **Junyi Academy (Kaggle 2018–2019)** | **VERIFIED** | **VERIFIED** | **VERIFIED** | **PARTIAL** *(làm tròn 15 phút)* | **UNKNOWN** *(cần đo trên `Log_Problem.csv`)* | **VERIFIED** *(`CC BY-NC-SA 4.0`)* | **PARTIAL** *(cần tài khoản Kaggle)* | **VERIFIED** | **PARTIAL** *(làm tròn 15 phút + NC-SA)* |
| **EdNet (`KT1`)** | **VERIFIED** | **PARTIAL** *(multi-skill tags)* | **VERIFIED** *(qua `questions.csv`)* | **VERIFIED** *(epoch ms)* | **UNKNOWN** *(cần đo trên `KT1`)* | **VERIFIED** *(`CC BY-NC 4.0`)* | **VERIFIED** *(GitHub)* | **PARTIAL** | **PARTIAL** *(multi-skill + khác miền TOEIC)* |
| **KDD Cup 2010** | **VERIFIED** | **PARTIAL** *(multi-KC `~~`)* | **VERIFIED** | **VERIFIED** | **UNKNOWN** | **VERIFIED** *(DataShop Research)* | **PARTIAL** *(cần tài khoản DataShop)* | **PARTIAL** | **PARTIAL** *(step-level tutor)* |
| **ASSISTments 2017** | **VERIFIED** | **VERIFIED** | **VERIFIED** | **VERIFIED** | **UNKNOWN** | **VERIFIED** *(Research/Edu)* | **VERIFIED** | **VERIFIED** | **PARTIAL** *(chỉ ~686 HS)* |
| **ASSISTments 2009–2010** | **VERIFIED** | **VERIFIED** | **VERIFIED** | **MISSING** | **NOT APPLICABLE** | **VERIFIED** | **VERIFIED** | **VERIFIED** | **NOT APPLICABLE** |

---

## 2. Phân hạng ứng viên

- **Tier 1 (Ứng viên tốt nhất để đề xuất Phase 7.3):**
  1. **ASSISTments 2012–2013 (`2012-2013-data-with-predictions-4-final.csv`)** — **Khuyến nghị số 1**: Có đủ `user_id`, `skill_id`, `correct`, `start_time`/`end_time` độ phân giải cao (không bị làm tròn 15–60 phút), quy mô lớn (~2.54M tương tác, ~27k+ HS), cùng miền K-12 Math với ASSISTments 2015 giúp đối chiếu trực tiếp với **Experiment B1** của Phase 5, và tải công khai trên Figshare mà không cần thủ tục xin quyền phức tạp. *(Lưu ý trung thực: phân bố chính xác của các khoảng nghỉ đa ngày sẽ được kiểm định ngay ở bước Audit đầu tiên của Phase 7.3 sau khi người dùng cho phép tải.)*
- **Tier 2 (Ứng viên dự phòng / đối chứng độc lập):**
  2. **Junyi Academy Kaggle (2018–2019: `Log_Problem.csv` + `Info_Content.csv`)**: Khắc phục được hoàn toàn 2 lỗi chí mạng của bộ Junyi 2019–2024 Parquet (có `is_correct` và `Info_Content`), quy mô 16.2M dòng, nhưng `timestamp_TW` bị làm tròn 15 phút và vướng license `CC BY-NC-SA 4.0`.
  3. **EdNet (`KT1`)**: Timestamp mili-giây rất chính xác, nhưng `tags` là multi-skill và miền TOEIC khác biệt lớn với Smart Classroom.
- **Tier 3 / Rejected cho BKT 5 tham số:**
  - **ASSISTments 2009–2010**: Rejected cho BKT 5 tham số do thiếu calendar timestamp (`MISSING`).
  - **Junyi 2019–2024 Parquet hiện có trong repo**: Rejected cho BKT có nhãn (đã kết luận ở Phase 7.1R).
