# PHASE 1 AUDIT – CHUẨN HÓA DỮ LIỆU ĐẦU VÀO CHO BKT

Ngày kiểm toán: 2026-12-08  
Phạm vi: Backend ASP.NET Core (`src/api`) & Python AI Service (`src/ai-service`)

---

## 1. Thành phần đã có (trong mã nguồn & migration thực tế)

### 1.1. Backend (.NET 8 Modular Monolith)
- **M3 QuestionBank (`Modules/QuestionBank/Domain/QuestionBankEntities.cs`, `QuestionBankService.cs`):**
  - `questions`: `id`, `subject_id`, `created_by`, `type` (`SINGLE | MULTI | SHORT`), `difficulty` (`1..5`), `accepted_answers` (`jsonb`), `grading_rubric` (`jsonb`), `version`, `status` (`ACTIVE | ARCHIVED`).
  - `question_options`: `id`, `question_id`, `label`, `is_correct`, `position`.
  - `question_topics`: `(question_id, topic_id, weight numeric(4,2))` — `ValidateQuestionPayload` bắt buộc có ít nhất 1 topic và tổng `weight == 1.00`.
- **M4 Exam (`Modules/Exam/Domain/ExamEntities.cs`, `ExamConfigurations.cs`, `ExamService.cs`):**
  - `quizzes`: `id`, `class_id`, `max_score`, `status` (`DRAFT | PUBLISHED | CLOSED`).
  - `quiz_attempts`: `id`, `quiz_id`, `student_id`, `attempt_number`, `attempt_mode` (`GRADED | PRACTICE`), `status` (`IN_PROGRESS | SUBMITTED`), `submit_reason` (`MANUAL | TIMEOUT | VIOLATION_LIMIT`), `started_at`, `deadline_at`, `submitted_at` (`timestamptz`), `final_score`, `max_score`, `decision` (`VALID | VOID`), `needs_manual_grading`.
  - `attempt_question_snapshots`: `id`, `attempt_id`, `source_question_id`, `position`, `type` (`SINGLE | MULTI | SHORT`), `options_snapshot` (`jsonb` mảng `{id, label, content}`), `max_points numeric(6,2)`, `correct_option_ids uuid[]`, `accepted_answers jsonb`, `topic_weights_snapshot jsonb` (`[{"topic_id": "...", "weight": ...}]`).
  - `attempt_answers`: `id`, `attempt_id`, `snapshot_id`, `selected_option_ids uuid[]`, `text_answer`, `status` (`PENDING | GRADED | NEEDS_MANUAL`), `awarded_points numeric(6,2)`, `is_correct bool?`, `graded_at timestamptz?`. Có unique constraint trên `(attempt_id, snapshot_id)`.
- **M2 Classroom (`Modules/Classroom/Domain/ClassroomEntities.cs`, `MaterialAndAssignmentService.cs`):**
  - `assignments` (`max_score`, `status`), `assignment_topics` (`assignment_id, topic_id, weight`), `submissions` (`id, assignment_id, student_id, version, status` trong `DRAFT | SUBMITTED | LATE | GRADED`, `score`, `submitted_at`, `graded_at`).
- **M5 LearningPath & AI Bridge (`AiAnalysisDispatcher.cs`, `OutboxSweeperJob.cs`, `LearningPathConfigurations.cs`):**
  - `ai_analysis_jobs`: 7 trạng thái (`WAITING_MANUAL_GRADING`, `PENDING`, `RUNNING`, `DONE`, `FALLBACK`, `FAILED`, `CANCELLED`).
  - `SubmitAttemptAsync` tự động tạo job `WAITING_MANUAL_GRADING` (nếu còn `SHORT` chưa chấm) hoặc `PENDING` (nếu đã chấm xong), sau đó `GradeManualAnswerAsync` nâng trạng thái từ `WAITING_MANUAL_GRADING` lên `PENDING` khi câu tự luận cuối được chấm. `OutboxSweeperJob` quét lại job `PENDING > 2 phút` hoặc `RUNNING > 5 phút`.

### 1.2. AI Service (`src/ai-service`)
- `app/main.py`: endpoint `POST /internal/jobs/analyze` (xác thực `X-Service-Token`) đẩy vào Celery task `ai.analyze_attempt` (`app/worker.py`).
- `app/pipeline.py`: `process_ai_job(job_id, db, ...)` khóa dòng `ai_analysis_jobs FOR UPDATE`, truy vấn `exam_rows` (`attempt_answers` JOIN `attempt_question_snapshots` JOIN `quiz_attempts` JOIN `quizzes` LEFT JOIN `questions`) và `assign_rows`.
- `app/mastery.py`: có dataclass `TopicObservation(topic_id, earned_ratio, difficulty, activity_type, age_days, topic_weight)` và heuristic decay (`compute_topic_mastery`).

---

## 2. Thành phần còn thiếu cho BKT Observation (Phase 1)

1. **Chưa có tầng Schema chuẩn hóa `BktObservation`** riêng biệt tách khỏi heuristic `TopicObservation` hiện tại.
2. **Chưa có quy tắc Primary Topic (1 observation / 1 câu trả lời):** Hiện tại `pipeline.py` dòng 143–148 đang lặp qua `topic_weights_snapshot` và **nhân bản 1 câu trả lời thành nhiều `TopicObservation`** nếu câu có nhiều topic; đồng thời im lặng bỏ qua nếu `topic_weights_snapshot` rỗng hoặc topic không hợp lệ.
3. **Chưa có bộ chuyển đổi điểm & threshold cấu hình (`0.50`, `0.70`, `0.80`):** Hiện tại `pipeline.py` không có cấu hình threshold chuẩn hóa `correct` (`0/1`), còn `mastery.py` dòng 95 đang hardcode `o.earned_ratio >= 0.999` (làm mất thông tin partial credit của `MULTI` và `SHORT` ở ngưỡng linh hoạt).
4. **Chưa có tính toán `delta_days` theo từng cặp `(student_id, primary_topic_id)`:** Hiện tại chỉ tính `age_days` so với `now_utc`, chưa sắp xếp chuỗi thời gian lịch sử và tính `delta_days` giữa các lần quan sát liên tiếp cùng chủ đề (quan sát đầu tiên = `0.0`).
5. **Chưa có bộ lọc/validator tập trung & chống trùng (`event_id` / `source_id`):** Chưa có lớp kiểm tra chặt `raw_score` trong `[0,1]`, timestamp `submitted_at` hợp lệ (chuẩn hóa UTC), lọc `VOID` / `NEEDS_MANUAL` / `IN_PROGRESS` / `PENDING`, và deduplication ổn định theo `source_id` khi job retry hoặc Backend gửi lại sự kiện.

---

## 3. Trường dữ liệu tái sử dụng & Trường cần bổ sung trong chuẩn hóa

### Tái sử dụng trực tiếp từ DB hiện có (không sửa bảng/migration):
| Trường BKT Observation | Nguồn thực tế trong PostgreSQL |
|---|---|
| `source_id` / `event_id` | `attempt_answers.id` (unique `(attempt_id, snapshot_id)` — ổn định tuyệt đối qua các lần retry) |
| `student_id` | `quiz_attempts.student_id` |
| `question_id` | `attempt_question_snapshots.source_question_id` |
| `topic_weights_snapshot` → `primary_topic_id` | `attempt_question_snapshots.topic_weights_snapshot` (`[{"topic_id", "weight"}]`) |
| `awarded_points`, `max_points` → `raw_score` | `attempt_answers.awarded_points` / `attempt_question_snapshots.max_points` |
| `question_type` | `attempt_question_snapshots.type` (`SINGLE | MULTI | SHORT`) |
| `num_options` | `jsonb_array_length(attempt_question_snapshots.options_snapshot)` (hoặc `len(options_snapshot)` khi `type IN ('SINGLE','MULTI')`, `None` với `SHORT`) |
| `difficulty` | `questions.difficulty` (nullable vì `LEFT JOIN questions`) |
| `submitted_at` | `quiz_attempts.submitted_at` (chuẩn hóa UTC) |
| `attempt_number` | `quiz_attempts.attempt_number` |
| `status` | Kết hợp `quiz_attempts.status`, `quiz_attempts.decision`, `attempt_answers.status` (lọc `SUBMITTED` + `VALID` + `GRADED`) |

### Cần tính toán / suy diễn ở tầng AI Service (`app/scoring/`):
- `primary_topic_id`: chọn topic hợp lệ có `weight` lớn nhất từ `topic_weights_snapshot` (tie-break tất định nếu bằng trọng số).
- `raw_score`: `awarded_points / max_points` giới hạn kiểm tra `[0.0, 1.0]` (không làm tròn mất phần thập phân của `MULTI`/`SHORT`).
- `correct`: `1` nếu `raw_score >= threshold` else `0` (cấu hình tập trung, hỗ trợ `0.50`, `0.70`, `0.80`).
- `delta_days`: khoảng cách ngày (float ≥ 0) giữa `submitted_at` hiện tại và `submitted_at` liền trước của cùng `(student_id, primary_topic_id)` sau khi sắp xếp tăng dần; quan sát đầu tiên = `0.0`.
- `source_id`: định danh ổn định `f"attempt_answer:{answer_id}"` (hoặc `str(answer_id)`).

---

## 4. Các rủi ro về dữ liệu đã phát hiện

1. **Rủi ro thiếu / rỗng `topic_weights_snapshot` hoặc `topic_id` không còn active:** Nếu bỏ qua im lặng như `pipeline.py` hiện tại sẽ làm sai lệch thống kê; cần ghi nhận lỗi dữ liệu có cấu trúc (`InvalidTopicError` / `DataQualityRecord`) để xử lý theo chính sách rõ ràng (reject observation lỗi và log cảnh báo, tuyệt đối không gán topic ngẫu nhiên).
2. **Rủi ro `max_points <= 0` hoặc `awarded_points` ngoài `[0, max_points]`:** Nếu chia trực tiếp có thể gây `ZeroDivisionError` hoặc `raw_score > 1.0`. Phải validate chặt và nâng lỗi/loại bản ghi không hợp lệ.
3. **Rủi ro `submitted_at` bị `NULL` hoặc naive datetime (thiếu timezone):** `quiz_attempts.submitted_at` là nullable trên schema; các bản ghi `IN_PROGRESS` hoặc dữ liệu thử nghiệm thiếu timezone cần bị từ chối hoặc chuẩn hóa rõ về `UTC`.
4. **Rủi ro trùng lặp khi retry Celery job hoặc OutboxSweeper re-dispatch:** `OutboxSweeperJob` có thể gửi lại `job_id`, hoặc nhiều `attempt_answers` cũ được query lại. Bộ chuẩn hóa phải deduplicate theo `source_id` trước khi tính `delta_days`.
5. **Rủi ro mất `num_options` cho `SHORT` vs `SINGLE`/`MULTI`:** Câu `SHORT` có `options_snapshot = '[]'` → `num_options` phải là `None` (`nullable`) chứ không nên là `0` gây nhầm lẫn phân tích Guessing `P(G)` ở Phase 2.

---

## 5. Đề xuất triển khai tối thiểu (Phạm vi Phase 1)

1. Tạo package `src/ai-service/app/scoring/` gồm:
   - `schemas.py`: `RawAnswerRecord`, `BktObservation`, `DataQualityIssue`, `NormalizationResult`, `QuestionType` (`SINGLE | MULTI | SHORT`), `AllowedThreshold` (`0.50 | 0.70 | 0.80`).
   - `score_converter.py`: Chuẩn hóa `raw_score` trong `[0.0, 1.0]`, giữ nguyên giá trị liên tục cho `MULTI`/`SHORT`, suy ra `correct` theo threshold cấu hình từ `config.py`.
   - `topic_resolver.py`: Chọn `primary_topic_id` duy nhất theo trọng số cao nhất, kiểm tra topic hợp lệ, phát hiện và báo lỗi dữ liệu khi không có topic hợp lệ.
   - `validators.py`: Kiểm tra trạng thái Backend (`SUBMITTED`, `VALID`, `GRADED`, loại bỏ `VOID`, `NEEDS_MANUAL`, `IN_PROGRESS`, `PENDING`), kiểm tra `raw_score` trong `[0,1]`, chuẩn hóa `submitted_at` về UTC, kiểm tra `source_id` và `difficulty`.
   - `normalizer.py`: Hàm thuần `normalize_observations(...)` thực hiện lọc trạng thái → dedup theo `source_id` → resolve `primary_topic_id` → chuyển điểm & validate → sắp xếp theo `(student_id, primary_topic_id, submitted_at, source_id)` → tính `delta_days` độc lập cho từng cặp `(student_id, primary_topic_id)`.
2. Giữ nguyên `mastery.py`, `pipeline.py`, Backend `.NET`, và schema PostgreSQL (không đụng đến BKT 4 tham số, `P(F)`, DAG, Gemini hay Learning Path ở Phase 1).
3. Bổ sung bộ test toàn diện trong `src/ai-service/tests/test_bkt_scoring_phase1.py` bao phủ đủ 16 kịch bản kiểm thử và test đọc dữ liệu giống SQL output thực tế từ PostgreSQL.
