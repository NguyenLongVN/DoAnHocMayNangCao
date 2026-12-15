# PHASE 5 – CHECKPOINT 1.2 / STAGE 2 REPORT
## Sequence Builder – `student_interaction_index` & Timeline A/B

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 5 – Checkpoint 1.2  
**Stage:** 2 — Sequence Builder  
**Ngày thực hiện:** 2026-12-09  
**Verdict:** **`PASS`** (Dừng tại Stage 2 — chờ phê duyệt để chuyển sang Stage 3: BKT & EM)

---

## 1. Mục tiêu Stage 2

Xây dựng bộ tái dựng chuỗi (`Sequence Builder`) từ dữ liệu gốc ASSISTments 2015 nhằm:
1. Gán chỉ số tương tác liên tục `student_interaction_index` (`1..N`) cho từng học sinh trước mọi thao tác lọc.
2. Khôi phục đầy đủ `24,643` dòng fractional đã bị lọc khỏi `B_common` ở Checkpoint 1.1 và giữ nguyên vị trí trong Timeline B như **unlabeled observations** (`label_observed=False`, `correct=None`).
3. Đồng bộ 1-1 giữa Timeline A và Timeline B trên cùng `19,350` học sinh và `split_students.json` (`13,545 / 2,902 / 2,903`) của Checkpoint 1.1.
4. Viết unit tests độc lập và kiểm tra an toàn Git/Production — **không triển khai BKT/EM ở Stage 2**.

---

## 2. Các file đã đọc

- Dữ liệu gốc (Read-only): `datasets/phase5/assistments/2015_100_skill_builders_main_problems.csv`
- Metadata split Checkpoint 1.1 (Read-only): `experiments/phase5/outputs/assistments/split_metadata/split_students.json`
- Báo cáo Stage 1 Audit: `experiments/phase5/reports/CHECKPOINT_1_2_STAGE1_AUDIT.md`

---

## 3. Các file đã tạo / chỉnh sửa

Toàn bộ chỉ nằm trong `experiments/phase5/`:

### Tạo mới
- `experiments/phase5/sequence_builder/__init__.py`
- `experiments/phase5/sequence_builder/schemas.py` (`TIMELINE_COLUMNS`, `TimelineRowSchema`)
- `experiments/phase5/sequence_builder/builder.py` (`assign_student_interaction_index`, `build_timelines_a_and_b`, `load_split_students_metadata`)
- `experiments/phase5/sequence_builder/validation.py` (`validate_student_interaction_index`, `validate_timeline_a`, `validate_timeline_b`, `validate_split_integrity`, `validate_timeline_alignment`)
- `experiments/phase5/scripts/build_checkpoint_1_2_sequences.py`
- `experiments/phase5/tests/test_student_interaction_index.py`
- `experiments/phase5/tests/test_timeline_a.py`
- `experiments/phase5/tests/test_timeline_b.py`
- `experiments/phase5/tests/test_timeline_alignment.py`
- `experiments/phase5/tests/test_split_integrity.py`
- `experiments/phase5/tests/test_fractional_observations.py`
- `experiments/phase5/outputs/checkpoint_1_2/timeline_a/{train,val,test,timeline_a_all}.parquet` (được ignore bởi `outputs/.gitignore`)
- `experiments/phase5/outputs/checkpoint_1_2/timeline_b/{train,val,test,timeline_b_all}.parquet` (được ignore bởi `outputs/.gitignore`)
- `experiments/phase5/outputs/checkpoint_1_2/metadata/sequence_summary.json`
- `experiments/phase5/outputs/checkpoint_1_2/validation/alignment_report.json`
- `experiments/phase5/reports/CHECKPOINT_1_2_STAGE_2_REPORT.md`

### Chỉnh sửa
- **Không sửa bất kỳ file nào** của production (`src/`), datasets gốc (`datasets/`), hay output/báo cáo Checkpoint 1.1.

---

## 4. Cách tạo `student_interaction_index`

1. Đọc `2015_100_skill_builders_main_problems.csv` (`708,631` dòng, `19,917` học sinh) giữ nguyên thứ tự xuất hiện ban đầu trong tệp.
2. Áp dụng `groupby("student_id", sort=False).cumcount() + 1` trên toàn bộ tập dữ liệu gốc **trước** khi lọc tập học sinh chung hay phân loại fractional.
3. Giữ nguyên `interaction_order = log_id` và `skill_id = sequence_id`, **không** tự suy khoảng trống từ hiệu `log_id` và **không** sắp xếp lại theo `sequence_id`.
4. Kết quả kiểm tra trên Raw CSV (`raw_index_validation`):
   - `students_checked`: `19,917` | `total_rows`: `708,631`
   - `all_start_at_1`: `True` | `all_contiguous_1_to_n`: `True` | `zero_duplicate_student_index`: `True`
   - `raw_count_mismatches`: `0`
   - `skill_switch_events_preserved`: `143,875` lần chuyển kỹ năng trên dữ liệu gốc (`143,865` trong cohort `19,350` học sinh).

---

## 5. Cách xây dựng Timeline A

- Lọc `indexed_raw` theo tập `19,350` học sinh chung của `split_students.json`, sắp xếp giữ nguyên theo `(student_id, student_interaction_index)`.
- Áp dụng ngưỡng Phase 1: `correct = 1 if raw_score >= 0.70 else 0`, giữ kiểu `Int8`, mọi dòng có `label_observed = True`, `experiment = "A"`.
- Lược đồ 10 cột chuẩn: `student_id`, `skill_id`, `interaction_order`, `student_interaction_index`, `raw_score`, `correct`, `label_observed`, `is_fractional`, `split`, `experiment`.

---

## 6. Cách xây dựng Timeline B

- Xây dựng trực tiếp trên cùng bản `cohort_df` với Timeline A (**không** dùng `B_common` đã xóa fractional của Checkpoint 1.1).
- Ánh xạ:
  - `raw_score == 1.0` → `label_observed = True`, `correct = 1`
  - `raw_score == 0.0` → `label_observed = True`, `correct = 0`
  - `0.0 < raw_score < 1.0` → **`label_observed = False`, `correct = <NA>/None`, `is_fractional = True`** (giữ nguyên vị trí `student_interaction_index`, `skill_id`, `interaction_order`, `raw_score` trong chuỗi).

---

## 7. Số lượng interaction thực tế

| Tập / Split | Students | Tổng rows | Labeled (`label_observed=True`) | Unlabeled (`label_observed=False`) | Skills |
|---|---:|---:|---:|---:|---:|
| **Timeline A (All)** | `19,350` | `707,954` | `707,954` (`500,593` pos / `207,361` neg) | `0` | `100` |
| **Timeline B (All)** | `19,350` | `707,954` | `683,311` (`500,307` pos / `183,004` neg) | **`24,643`** | `100` |
| Train (A / B) | `13,545` | `501,392` | A: `501,392` / B: `484,083` | A: `0` / B: **`17,309`** | `100` |
| Validation (A / B) | `2,902` | `103,724` | A: `103,724` / B: `100,134` | A: `0` / B: **`3,590`** | `100` |
| Test (A / B) | `2,903` | `102,838` | A: `102,838` / B: `99,094` | A: `0` / B: **`3,744`** | `100` |

---

## 8. Kết quả đối chiếu Timeline A/B (`alignment_report.json`)

- `aligned_rows`: **`707,954`** (trùng khớp 100% giữa A và B).
- Các cột đồng nhất tuyệt đối ở mọi vị trí dòng: `student_id`, `student_interaction_index`, `skill_id`, `interaction_order`, `raw_score`, `is_fractional`, `split`.
- `binary_labels_identical`: **`True`** (toàn bộ `683,311` dòng nhị phân khớp nhãn `correct` giữa A và B).
- `fractional_a_observed_b_unlabeled`: **`True`** (`24,643` dòng fractional đều có nhãn ở A và `label_observed=False`, `correct=<NA>` ở B).

---

## 9. Kết quả kiểm tra Student Split

- Sử dụng nguyên `split_students.json` từ Checkpoint 1.1: `13,545` Train / `2,902` Val / `2,903` Test (`19,350` học sinh).
- `zero_overlap`: **`True`** | `exact_cohort_match`: **`True`** (cho cả Timeline A và Timeline B).

---

## 10. Kết quả Unit Tests & Regression

1. **Phase 5 Test Suite (`Set-Location E:\nam4\DA-hocmay\experiments\phase5; pytest -v`):**
   - **`14 passed, 0 failed, 0 skipped`** (`1.87s`):
     - `test_student_interaction_index.py`: `2 passed` (Test 1)
     - `test_timeline_a.py`: `1 passed` (Test 2)
     - `test_timeline_b.py`: `1 passed` (Test 3)
     - `test_timeline_alignment.py`: `1 passed` (Test 4)
     - `test_split_integrity.py`: `1 passed` (Test 5)
     - `test_fractional_observations.py`: `1 passed` (Test 6)
     - `test_preprocessing.py` + `test_split.py` (Checkpoint 1.1): `7 passed`
2. **Production Regression (`Set-Location E:\nam4\DA-hocmay\src\ai-service; pytest -v -m "not skip"`):**
   - **`75 passed, 1 skipped, 0 failed`** (`10.76s`; `1 skipped` là optional Live Gemini test).

---

## 11. Git Safety (Trước và Sau Stage 2)

- **Branch & Commit:** `* main d6639d3 [origin/main] Initial commit`
- **`git diff --stat`:** Trống (không có file tracked nào bị sửa đổi).
- **`git status -s`:** Chỉ có các file mới bên trong `experiments/phase5/`; các tệp `*.parquet` đầu ra trong `experiments/phase5/outputs/checkpoint_1_2/` đều nằm dưới rule ignore của `experiments/phase5/outputs/.gitignore`; chưa thực hiện commit hay push.

---

## 12. Xác nhận Production & Checkpoint 1.1 bất biến

- Toàn bộ `src/ai-service/`, `src/api/`, `src/web/`, `datasets/`, database schema, các tham số baseline `BktParams(0.25, 0.15, 0.25, 0.10, 0.03)` và toàn bộ tệp đầu ra/báo cáo Checkpoint 1.1 được giữ nguyên 100%.
- Chưa triển khai bất kỳ code BKT hay EM nào trong Stage 2.

---

## 13. Vấn đề và Hạn chế

- Quá trình đọc CSV gốc + xuất `8` tệp Parquet lớn (~`707,954` dòng x 2) mất ~3 phút I/O/Parquet serialization trên đĩa Windows khi chạy full script, trong khi toàn bộ `14` unit tests chạy chỉ mất `1.87s`.
- Các hạn chế vốn có của ASSISTments 2015 (không timestamp, không `question_id`) giữ nguyên như Stage 1.

---

## 14. Verdict

**`PASS`** — Toàn bộ `14/14` acceptance criteria của Stage 2 đạt 100%: `student_interaction_index` liên tục `1..N`, khôi phục đầy đủ `24,643` fractional interactions làm unlabeled observations trong Timeline B, đồng bộ 1-1 Timeline A/B (`707,954` dòng), zero regression (`75/75` Phase 1–4 PASS), production và Checkpoint 1.1 bất biến.

**Đang dừng hoàn toàn tại Stage 2 — Chờ phê duyệt của bạn để chuyển sang `Stage 3 — BKT 4 Parameters & EM (Missing Emission Support)`.**
