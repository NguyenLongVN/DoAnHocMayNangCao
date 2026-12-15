# PHASE 1 IMPLEMENTATION REPORT – CHUẨN HÓA DỮ LIỆU ĐẦU VÀO CHO BKT

Ngày hoàn thành: 2026-12-08  
Kết luận nghiệm thu: **PASS**

---

## 1. Tổng quan Phase 1

Phase 1 xây dựng tầng chuẩn hóa dữ liệu đầu vào (`app/scoring/`) bên trong Python AI Service (`src/ai-service`) để biến đổi dữ liệu kết quả làm bài từ Backend ASP.NET Core / PostgreSQL thành chuỗi quan sát thống nhất **`BktObservation`**, sẵn sàng cho Phase 2 (BKT 4 tham số + Forget `P(F)`), mà không thay đổi kiến trúc Backend, quy trình thi, bảng DB hay logic tính điểm hiện tại.

---

## 2. Tóm tắt kết quả Audit (`PHASE_1_AUDIT.md`)

- Đã rà soát đầy đủ cấu trúc thực tế tại `ExamEntities.cs`, `ExamConfigurations.cs`, `ExamService.cs`, `ClassroomEntities.cs`, `QuestionBankEntities.cs`, `LearningPathConfigurations.cs`, `AiAnalysisDispatcher.cs`, `OutboxSweeperJob.cs`, và `src/ai-service/app/*.py`.
- Xác định rõ các điểm cần vá ở tầng AI Service:
  1. `pipeline.py` trước đây nhân bản 1 câu hỏi nhiều topic thành nhiều `TopicObservation` và im lặng bỏ qua câu thiếu topic.
  2. Chưa có cấu hình threshold nhị phân tập trung (`0.50 / 0.70 / 0.80`) và chưa chuẩn hóa `BktObservation`.
  3. Chưa tính `delta_days` theo từng cặp `(student_id, primary_topic_id)` sau khi sắp xếp UTC.
  4. Chưa có deduplication theo định danh nguồn ổn định (`attempt_answers.id`) ở tầng chuẩn hóa.

---

## 3. Những file đã tạo hoặc chỉnh sửa

| File | Trạng thái | Vai trò |
|---|---|---|
| `PHASE_1_AUDIT.md` | Tạo mới | Báo cáo audit đầy đủ cấu trúc Backend & AI Service |
| `src/ai-service/app/config.py` | Chỉnh sửa (tối thiểu) | Bổ sung `bkt_correct_threshold` (mặc định `0.70`, cấu hình 1 chỗ) |
| `src/ai-service/app/scoring/__init__.py` | Tạo mới | Export công khai module `app.scoring` |
| `src/ai-service/app/scoring/schemas.py` | Tạo mới | `RawAnswerRecord` (hỗ trợ `source_id`/`event_id`), `BktObservation`, `DataQualityIssue`, `NormalizationResult` |
| `src/ai-service/app/scoring/score_converter.py` | Tạo mới | Tính `raw_score` liên tục `[0,1]` và `correct` theo threshold `0.50 / 0.70 / 0.80` |
| `src/ai-service/app/scoring/topic_resolver.py` | Tạo mới | Chọn duy nhất 1 `primary_topic_id` có trọng số cao nhất; báo lỗi nếu thiếu/không hợp lệ |
| `src/ai-service/app/scoring/validators.py` | Tạo mới | Lọc trạng thái Backend (`SUBMITTED`, `VALID`, `GRADED`), chuẩn hóa `submitted_at` về UTC, kiểm tra `raw_score` & `num_options` |
| `src/ai-service/app/scoring/normalizer.py` | Tạo mới | Pipeline chuẩn hóa `normalize_observations` & loader SQL `load_and_normalize_exam_observations` |
| `src/ai-service/tests/test_bkt_scoring_phase1.py` | Tạo mới | 17 unit & SQL integration test bao phủ toàn bộ 16 kịch bản yêu cầu + end-to-end DB loader |
| `PHASE_1_IMPLEMENTATION_REPORT.md` | Tạo mới | Báo cáo kết quả triển khai Phase 1 |

---

## 4. Schema `BktObservation` cuối cùng

Định nghĩa tại `src/ai-service/app/scoring/schemas.py`:

- `source_id: str` (định danh duy nhất ổn định từ `attempt_answers.id`, chấp nhận alias đầu vào `event_id`)
- `student_id: str`
- `question_id: str` (từ `attempt_question_snapshots.source_question_id`)
- `primary_topic_id: str` (duy nhất 1 topic hợp lệ có trọng số cao nhất)
- `raw_score: float` (`[0.0, 1.0]` giữ nguyên partial credit của `MULTI`/`SHORT`)
- `correct: Literal[0, 1]` (`1` nếu `raw_score >= threshold` ngược lại `0`)
- `question_type: Literal["SINGLE", "MULTI", "SHORT"]`
- `num_options: int | None` (đếm từ `options_snapshot` cho `SINGLE`/`MULTI`, `None` với `SHORT`)
- `difficulty: int | None` (từ `questions.difficulty`, nullable khi `LEFT JOIN` không còn bản ghi gốc)
- `submitted_at: datetime` (timezone-aware UTC)
- `attempt_number: int` (`>= 1`)
- `status: str` (`"GRADED"` ánh xạ từ enum thực tế Backend sau lọc `SUBMITTED` + `VALID` + `GRADED`)
- `delta_days: float` (`>= 0.0`, tính theo từng cặp `(student_id, primary_topic_id)`, quan sát đầu tiên = `0.0`)

---

## 5. Quy tắc chuẩn hóa đã triển khai

1. **Quy tắc điểm (`score_converter.py`):** Giữ `raw_score = round(awarded_points / max_points, 6)` trong `[0.0, 1.0]`, bảo toàn điểm từng phần của `MULTI` và `SHORT`; tính `correct` từ cấu hình `settings.bkt_correct_threshold` hoặc tham số truyền vào (`0.50`, `0.70`, `0.80`).
2. **Quy tắc Primary Topic (`topic_resolver.py`):** 1 câu trả lời → tối đa 1 observation; chọn topic hợp lệ có `weight` lớn nhất (tie-break tất định); nếu rỗng/không hợp lệ không tự gán topic ngẫu nhiên mà ghi `DataQualityIssue(code="MISSING_PRIMARY_TOPIC")`.
3. **Quy tắc trạng thái (`validators.py`):** Chỉ nhận `attempt_status == "SUBMITTED"`, `attempt_decision == "VALID"`, `answer_status == "GRADED"`, có điểm. Loại `VOID` (`SKIPPED_VOID`), `NEEDS_MANUAL` (`SKIPPED_NEEDS_MANUAL`), `IN_PROGRESS`, `PENDING`.
4. **Quy tắc thời gian & `delta_days` (`normalizer.py`):** Chuẩn hóa mọi `submitted_at` về UTC; gom nhóm theo `(student_id, primary_topic_id)`, sắp xếp `(submitted_at, attempt_number, source_id)`; quan sát đầu tiên có `delta_days = 0.0`, các quan sát sau tính khoảng cách ngày chỉ với quan sát liền trước trong cùng `(student_id, primary_topic_id)`.
5. **Chống trùng dữ liệu (`normalizer.py`):** Deduplicate theo `source_id` ngay trong batch và qua `existing_source_ids` khi retry job hoặc Backend gửi lại sự kiện.

---

## 6. Luồng dữ liệu liên quan

- Backend Outbox (`SubmitAttemptAsync` / `GradeManualAnswerAsync` → `ai_analysis_jobs` → `OutboxSweeperJob`) đẩy job tới `POST /internal/jobs/analyze` → Celery worker `ai.analyze_attempt`.
- Hàm `load_and_normalize_exam_observations(db, student_id, class_id, ...)` trong `app/scoring/normalizer.py` truy vấn đúng cấu trúc bảng PostgreSQL hiện có (`attempt_answers`, `attempt_question_snapshots`, `quiz_attempts`, `quizzes`, `questions`, `topics`, `classes`) và trả về `NormalizationResult` sẵn sàng cho Phase 2 tích hợp vào `pipeline.py`.

---

## 7. Danh sách test và kết quả

Lệnh kiểm chứng đã chạy thực tế tại `E:\nam4\DA-hocmay\src\ai-service`:

```powershell
pytest -v
```

Kết quả thực tế: **`21 passed in 1.44s`** (0 failed, 0 skipped):
- `tests/test_ai_pipeline.py` (4 tests cũ: PASS 4/4)
- `tests/test_bkt_scoring_phase1.py` (17 tests mới: PASS 17/17):
  1. `test_01_single_correct` — PASSED
  2. `test_02_single_incorrect` — PASSED
  3. `test_03_multi_partial_credit_preserved` — PASSED
  4. `test_04_short_graded_partial_and_null_options` — PASSED
  5. `test_05_short_ungraded_pending_excluded` — PASSED
  6. `test_06_single_topic_selected` — PASSED
  7. `test_07_multi_topic_picks_highest_weight_without_duplicating` — PASSED
  8. `test_08_missing_or_invalid_topic_rejected_with_issue` — PASSED
  9. `test_09_void_attempt_excluded` — PASSED
  10. `test_10_needs_manual_and_in_progress_excluded` — PASSED
  11. `test_11_idempotent_deduplication_on_resend_and_retry` — PASSED
  12. `test_12_delta_days_same_topic_sorted_and_utc_normalized` — PASSED
  13. `test_13_delta_days_independent_across_topics` — PASSED
  14. `test_14_raw_score_out_of_bounds_rejected` — PASSED
  15. `test_15_invalid_submitted_at_rejected` — PASSED
  16. `test_16_supported_thresholds_50_70_80` — PASSED
  17. `test_17_end_to_end_sql_loader_with_backend_schema` — PASSED

---

## 8. Những vấn đề còn tồn tại & Nội dung chuyển sang Phase 2

- **Vấn đề còn tồn tại (trong phạm vi thiết kế hiện tại):**
  - `submissions` của bài tập (`assignments`) chỉ chấm theo tổng bài tập chứ không có câu hỏi `SINGLE/MULTI/SHORT`; hiện tại `load_and_normalize_exam_observations` chuẩn hóa nguồn câu trả lời `attempt_answers`. Khi chuyển sang Phase 2 cần quyết định rõ việc đưa điểm `submissions` vào nguồn bổ trợ hay giữ riêng theo trọng số hoạt động.
  - `pipeline.py` hiện vẫn đang chạy `compute_topic_mastery` cũ để bảo toàn chức năng hiện tại trong lúc chờ Phase 2 thay thế sang BKT.
- **Nội dung chuyển sang Phase 2:**
  - Triển khai thuật toán BKT 4 tham số (`P(L0)`, `P(T)`, `P(G)`, `P(S)`) + tham số quên `P(F)` theo `delta_days`.
  - Lưu trạng thái quan sát/tham số BKT (nếu cần bảng `bkt_observations` hoặc cập nhật trực tiếp trong `pipeline.py`), tính Mastery/Confidence/GAP/SHAKY/STRONG từ chuỗi `BktObservation`, và tích hợp lại vào DAG NetworkX & Learning Path Generation.

---

## 9. Kết luận

**PASS** — Toàn bộ tiêu chí nghiệm thu Phase 1 (1 → 10) đã đạt và được xác nhận bằng `pytest -v` (`21 passed in 1.44s`), không vi phạm phạm vi sang Phase 2 và không làm thay đổi kiến trúc Backend hay chức năng hiện có.
