# BÁO CÁO TỔNG HỢP PHASE 7.3.1–7.3.4 — ACQUISITION & TEMPORAL READINESS AUDIT

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 7.3.1–7.3.4 — ASSISTments 2012–2013 Acquisition & Temporal Readiness Audit  
**Ngày hoàn thành:** `2026-12-10`  
**Chế độ:** Research / Offline Audit Only (Không chạy EM/fine-tune, không thay đổi production baseline)  
**Final Verdict:** **`PASS` (`READY FOR BKT4` & `READY FOR BKT5`)**

---

## 1. Tóm tắt 13 mục báo cáo bắt buộc

1. **Dataset tải thành công hay không?** **Có.** Đã tải và giải nén thành công vào thư mục riêng `datasets/phase7/assistments_2012_2013/` (được `.gitignore` loại trừ).
2. **Nguồn và checksum (`DATASET_ACQUISITION_MANIFEST.json`):**
   - Nguồn chính thức: Figshare **ASSISTments2012** (`DOI: 10.6084/m9.figshare.25310431.v2`, `https://ndownloader.figshare.com/files/44736262`).
   - Archive `.zip`: `576,365,408` bytes, `MD5 = 049675fdba1f887fa7917c051e0e6c46` (khớp 100% Figshare), `SHA-256 = 7bb18f932f97e63c2eb34bb869c44cd4f46f4adec4d7fe02298578dbba572445` (đã xóa file `.zip` trùng lặp sau khi giải nén & xác minh).
   - File CSV giải nén (`2012-2013-data-with-predictions-4-final.csv`): `3,009,494,391` bytes, `MD5 = 291469a810da58d4638e5b105d19b57f`, `SHA-256 = 1d06aee9e649c5ba9db49052fe9a86e68d0c3ccb4709a7487289d7721f5464db`.
3. **Tổng số bản ghi thực tế (`raw_data_audit.json`):** `6,123,270` dòng gốc (`46,674` học sinh, `265` `skill_id`, `179,999` `problem_id`); sau lọc `skill_id` không null còn **`2,711,813` quan sát hợp lệ (`44.287%`)** trên **`29,018` học sinh** và **`265` `skill_id`**.
4. **Chất lượng dữ liệu:** `0` lỗi/null trên `user_id`, `problem_log_id`, `correct`, `start_time`, `end_time`; `0` trùng lặp; `3,411,457` (`55.71%`) dòng thiếu `skill_id` bị loại; trên tập hợp lệ có `69.535%` đúng, `30.457%` sai, `0.0078%` (`211` dòng) fractional; `727` dòng có `end_time < start_time`; **`1,164,103` dòng bị đảo thứ tự `start_time` trong CSV gốc** (bắt buộc sort).
5. **Phân phối độ dài sequence (`temporal_sequence_audit.json`):** `378,661` chuỗi `(user_id, skill_id)` (`len=1`: `85,340`; `len=2`: `45,459`; **`len >= 3`: `247,862` (`65.46%`)**; `len >= 5`: `166,609`; `len >= 10`: `79,175`; median `4`, mean `7.16`, max `335`).
6. **Phân phối temporal gap (`2,333,152` bước chuyển):** `eq_0`: `66`; `(0, 1h)`: `1,903,525` (`81.59%`); `1–6h`: `15,100`; `6–24h`: `28,597`; `1–3d`: `39,685`; `3–7d`: `65,531`; `7–14d`: `81,566`; `14–30d`: `98,289`; `>= 30d`: `100,793` (`p90 = 11.10d`, `p95 = 27.20d`, `mean = 4.62d`, `max = 361.51d`).
7. **Post-gap observations (`post_gap_analysis.json`):**
   - `>= 1 ngày`: `385,864` gaps / `143,710` chuỗi / `16,383` HS / `1,285,307` obs sau gap (`correct` sụt `0.7524 -> 0.6796`, `-7.28 pp`).
   - `>= 3 ngày`: `346,179` gaps / `134,489` chuỗi / `15,183` HS / `1,192,360` obs sau gap (`0.7724 -> 0.6832`, `-8.92 pp`).
   - `>= 7 ngày`: `280,648` gaps / `122,198` chuỗi / `13,954` HS / `1,026,237` obs sau gap (`0.7940 -> 0.6875`, `-10.65 pp`).
   - `>= 14 ngày`: `199,082` gaps / `105,339` chuỗi / `12,143` HS / `793,299` obs sau gap (`0.8052 -> 0.6917`, `-11.34 pp`).
8. **Verdict từng tham số (`BKT_PARAMETER_READINESS.md`):** `P(L0)=READY`, `P(T)=READY`, `P(G)=READY`, `P(S)=READY`, **`P(F)=READY`**.
9. **Có đủ điều kiện nghiên cứu BKT5 không?** **CÓ (`READY FOR BKT5`)** trong phạm vi nghiên cứu ngoại tuyến.
10. **Hạn chế và rủi ro:** `55.71%` dòng thiếu `skill_id`; `1.16M` dòng CSV gốc đảo thứ tự thời gian; domain shift giữa K-12 Mỹ và Smart Classroom VN; không gộp với ASSISTments 2015.
11. **Danh sách file đã tạo:**
    - Scripts: [phase7_3_acquire_assistments_2012.py](file:///E:/nam4/DA-hocmay/experiments/phase7/scripts/phase7_3_acquire_assistments_2012.py), [phase7_3_audit_assistments_2012.py](file:///E:/nam4/DA-hocmay/experiments/phase7/scripts/phase7_3_audit_assistments_2012.py)
    - Reports & JSONs (`experiments/phase7/reports/phase7_3_dataset_audit/`): [PHASE_7_3_FINAL_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/PHASE_7_3_FINAL_REPORT.md), [DATASET_ACQUISITION_MANIFEST.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/DATASET_ACQUISITION_MANIFEST.json), [RAW_DATA_QUALITY_AUDIT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/RAW_DATA_QUALITY_AUDIT.md), [TEMPORAL_SEQUENCE_AUDIT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/TEMPORAL_SEQUENCE_AUDIT.md), [POST_GAP_OBSERVATION_ANALYSIS.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/POST_GAP_OBSERVATION_ANALYSIS.md), [BKT_PARAMETER_READINESS.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/BKT_PARAMETER_READINESS.md), [PHASE_7_4_RECOMMENDATION.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/PHASE_7_4_RECOMMENDATION.md), [raw_data_audit.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/raw_data_audit.json), [temporal_sequence_audit.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/temporal_sequence_audit.json), [post_gap_analysis.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_3_dataset_audit/post_gap_analysis.json)
12. **Xác nhận không thay đổi production:** Giữ nguyên `P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03, CORRECT_THRESHOLD=0.70`, không chạy EM/fine-tune, không sửa code/DB/schema.
13. **Đề xuất bước tiếp theo cho Phase 7.4:** Chờ người dùng phê duyệt chạy Phase 7.4 (tiền xử lý sort theo `start_time`, student-grouped split `70/15/15`, benchmark `Baseline` vs `BKT4 (P(F)=0)` vs `BKT5 (forget_em.py)` trên `ASSISTments 2012-2013`).
