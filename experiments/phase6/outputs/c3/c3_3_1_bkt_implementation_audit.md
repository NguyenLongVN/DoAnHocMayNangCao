# CHECKPOINT C3.3.1 – READ-ONLY BKT IMPLEMENTATION AUDIT
## Observation Normalization, Bayesian Knowledge Tracing, Forget & Persistence

**Thời điểm audit:** `2026-12-09`  
**Chế độ:** READ-ONLY AUDIT (chỉ đọc mã nguồn, không ghi DB, không sửa code)  
**Các tệp mã nguồn đã đọc trực tiếp:**
- `src/ai-service/app/scoring/schemas.py`
- `src/ai-service/app/scoring/validators.py`
- `src/ai-service/app/scoring/score_converter.py`
- `src/ai-service/app/scoring/topic_resolver.py`
- `src/ai-service/app/scoring/normalizer.py`
- `src/ai-service/app/scoring/bkt_engine.py`
- `src/ai-service/app/scoring/replay.py`
- `src/ai-service/app/pipeline.py`
- `src/api/Modules/Exam/Application/ExamService.cs` & `Infrastructure/Configurations/ExamConfigurations.cs`

---

## 1. Audit Observation Normalization (`normalizer.py`, `validators.py`, `score_converter.py`, `topic_resolver.py`)

### 1.1. Nguồn dữ liệu và ánh xạ trường từ PostgreSQL
Hàm `load_and_normalize_exam_observations(db, student_id, class_id)` (`normalizer.py`, dòng 203–283) truy vấn trực tiếp từ các bảng Exam:
- `attempt_answers aa`
- `JOIN attempt_question_snapshots aqs ON aqs.id = aa.snapshot_id`
- `JOIN quiz_attempts qa ON qa.id = aa.attempt_id`
- `JOIN quizzes q ON q.id = qa.quiz_id`
- `LEFT JOIN questions q2 ON q2.id = aqs.source_question_id`
- Điều kiện lọc SQL: `WHERE qa.student_id = :student_id AND q.class_id = :class_id`.
- *Giới hạn phạm vi:* Bảng `submissions` (Assignment) hiện không được đọc trong hàm này.

| Trường `RawAnswerRecord` / `BktObservation` | Nguồn thực tế | Ghi chú |
|---|---|---|
| `source_id` | `str(aa.id)` (`attempt_answers.id`) | Khóa deduplication ổn định theo từng câu trả lời trong từng lần làm bài |
| `student_id` | `str(qa.student_id)` | Không lấy từ JWT hay request bên ngoài |
| `question_id` | `str(aqs.source_question_id)` | Dùng để tính `unique_questions` trong Confidence |
| `primary_topic_id` | `resolve_primary_topic(aqs.topic_weights_snapshot, valid_topic_ids)` | Chỉ chọn trong `topics WHERE subject_id = :subject_id AND is_active = true`; chọn topic có `weight` lớn nhất, nếu bằng nhau ưu tiên `topic_id` nhỏ hơn theo thứ tự từ điển |
| `question_type` | `aqs.type` (`SINGLE \| MULTI \| SHORT`) | Dùng cho `resolve_num_options`; không làm thay đổi công thức BKT |
| `num_options` | `resolve_num_options(question_type, options_snapshot)` | `None` với `SHORT`; độ dài `options_snapshot` với `SINGLE`/`MULTI` (không đưa vào công thức `P(G)`) |
| `difficulty` | `q2.difficulty` | Lưu làm metadata (`int \| None`), không dùng trong công thức `step_bkt` |
| `raw_score` | `round(awarded_points / max_points, 6)` (`score_converter.py:57`) | Giữ nguyên điểm thành phần trong `[0.0, 1.0]` |
| `correct` | `1 if raw_score >= threshold else 0` (`score_converter.py:71`) | Mặc định `threshold = 0.70` (chỉ cho phép `0.50, 0.70, 0.80`) |
| `attempt_number` | `int(qa.attempt_number)` | Lấy trực tiếp từ `quiz_attempts.attempt_number` (`>= 1`) |
| `submitted_at` | `parse_utc_timestamp(qa.submitted_at)` | Cột DB là `timestamptz` (UTC). Naive datetime được gán UTC, aware datetime chuyển sang UTC |

### 1.2. Status filtering & Thứ tự Deduplication (`normalize_observations`)
Thứ tự thực thi trong `normalize_observations` (`normalizer.py`, dòng 47–194):
1. Validate schema `RawAnswerRecord` (lỗi -> ghi `DataQualityIssue` mã `INVALID_RECORD_SCHEMA`).
2. Kiểm tra `source_id` không rỗng (`INVALID_SOURCE_ID`).
3. **Deduplication trước status filtering (dòng 76–78):** Nếu `source_id in seen_source_ids`, tăng `skipped_duplicate_count` và bỏ qua ngay. Sau khi một record hợp lệ hoàn tất toàn bộ validate (`dòng 137`), `seen_source_ids.add(source_id)` được cập nhật. *(Lưu ý: một record bị lọc ở bước status không được thêm vào `seen_source_ids`).*
4. **Status filtering (`is_eligible_backend_record`, `validators.py` dòng 16–43):**
   - `attempt_decision` phải là `'VALID'` (`'VOID'` -> `SKIPPED_VOID`).
   - `attempt_status` phải là `'SUBMITTED'` (`'IN_PROGRESS'` v.v. -> `SKIPPED_ATTEMPT_*`).
   - `answer_status` phải là `'GRADED'` (`'NEEDS_MANUAL'` -> `SKIPPED_NEEDS_MANUAL`, `'PENDING'` -> `SKIPPED_ANSWER_PENDING`).
   - Phải có điểm (`awarded_points is not None` hoặc `raw_score is not None`, nếu thiếu -> `SKIPPED_UNGRADED_SCORE`).
5. Chuẩn hóa `submitted_at` UTC (`INVALID_SUBMITTED_AT` nếu null hoặc sai định dạng — không tự gán mặc định).
6. Tính `raw_score` & `correct` (`INVALID_RAW_SCORE` nếu âm, > 1.0, hoặc `max_points <= 0`).
7. Xác định `primary_topic_id` (`MISSING_PRIMARY_TOPIC` nếu rỗng hoặc không thuộc topic active của môn).

### 1.3. Phân biệt 4 mốc thời gian & Cách tính `delta_days`
- **4 mốc thời gian riêng biệt trong DB:**
  - `quiz_attempts.started_at`: thời điểm bắt đầu làm bài.
  - `quiz_attempts.submitted_at`: thời điểm nộp bài (`DateTimeOffset.UtcNow` khi gọi `/submit`) -> **được BKT sử dụng**.
  - `attempt_answers.graded_at`: thời điểm chấm tự động hoặc giáo viên chấm tay.
  - `ai_analysis_jobs.locked_at` / `completed_at` / `now()`: thời điểm Celery Worker xử lý job.
- **Sắp xếp & `delta_days` (`normalizer.py:162-171`, `replay.py:48-62`):**
  - Gom nhóm theo từng cặp `(student_id, primary_topic_id)` và sắp xếp theo `(submitted_at, attempt_number, source_id)`.
  - Observation đầu tiên của cặp `(student_id, topic_id)`: `delta_days = 0.0`.
  - Các observation tiếp theo (`i >= 1`):
    \[
    \Delta\text{days}_i = \operatorname{round}\!\left(\max\!\left(0.0,\ \frac{(t_i - t_{i-1}).\text{total\_seconds}()}{86400.0}\right),\ 6\right)
    \]
  - *Lưu ý quan trọng:* `delta_days` là **số ngày thực liên tục theo giây UTC làm tròn 6 chữ số thập phân**, không làm tròn thành số nguyên ngày lịch. Hai attempt cách nhau vài giây trong cùng ngày sẽ có `delta_days > 0` rất nhỏ (ví dụ `10s -> 0.000116`), trong khi 2 câu hỏi thuộc cùng 1 lần nộp (`submitted_at` bằng nhau) có `delta_days = 0.0`.

---

## 2. Audit Thuật toán BKT, Forget & Confidence (`bkt_engine.py` & `replay.py`)

### 2.1. Tham số & Full Replay
- **Tham số mặc định (`settings`):** `P(L0)=0.25`, `P(T)=0.15`, `P(G)=0.25`, `P(S)=0.10`, `P(F)=0.03`, `CORRECT_THRESHOLD=0.70`, `gap_threshold=0.50`, `strong_threshold=0.80`, `min_confidence=0.30`.
- **Cơ chế Replay (`replay_topic_bkt`, `replay.py` dòng 65–180):**
  - **100% Deterministic Full Replay từ `P(L0) = 0.25`:** Không bao giờ đọc trạng thái `student_topic_mastery` cũ trong DB để cộng dồn; luôn replay lại toàn bộ chuỗi observation hợp lệ của `(student_id, topic_id)`.
  - Nếu chưa có observation nào: trả về `mastery_score = 0.25`, `confidence_level = 0.0`, `classification = "INSUFFICIENT_DATA"`, `total_attempts = 0`.
  - Gom observation theo batch `(submitted_at, attempt_number)` để tính `previous_mastery_score` (mastery của batch liền trước), `trend = round(mastery - prev_mastery, 3)` và `consecutive_strong_count`.

### 2.2. Công thức 3 bước trong `step_bkt` (`bkt_engine.py:93-184`)
Với trạng thái hiện tại \(p_{\text{cur}}\) (lần đầu bằng \(P(L_0) = 0.25\)) và giữ toàn bộ độ chính xác `float64` giữa các bước:
1. **Bước 1 – Forget (`apply_forget`):**
   - Nếu `is_first_observation == True` hoặc `delta_days == 0.0`: \(p_{\text{after\_forget}} = p_{\text{cur}}\).
   - Ngược lại:
     \[
     p_{\text{after\_forget}} = \operatorname{clamp}_{[0,1]}\!\left(p_{\text{cur}} \cdot (1 - P(F))^{\Delta\text{days}}\right)
     \]
2. **Bước 2 – Bayesian Posterior Update (`bayesian_update`):**
   - Nếu `correct == 1`:
     \[
     p_{\text{post}} = \frac{p_{\text{after\_forget}}(1 - P(S))}{p_{\text{after\_forget}}(1 - P(S)) + (1 - p_{\text{after\_forget}})P(G)}
     \]
   - Nếu `correct == 0`:
     \[
     p_{\text{post}} = \frac{p_{\text{after\_forget}}P(S)}{p_{\text{after\_forget}}P(S) + (1 - p_{\text{after\_forget}})(1 - P(G))}
     \]
3. **Bước 3 – Learning Transition (`apply_learning_transition`):**
   \[
   p_{\text{next}} = p_{\text{post}} + (1 - p_{\text{post}})P(T)
   \]
4. **Làm tròn khi lưu (`replay.py:147`):** Ở cuối mỗi batch `(submitted_at, attempt_number)`, `mastery` được lưu bằng `round(current_p, 3)` (`3` chữ số thập phân vào cột `DECIMAL(5,4)`).

### 2.3. Công thức Confidence & Phân loại trạng thái
- **`compute_bkt_confidence` (`bkt_engine.py:187-233`):** Dùng tham số mặc định `volume_k = 3.0`, `diversity_k = 3.0`, `diversity_weight = 0.50`, `consistency_weight = 0.50`:
  - `volume_factor = n / (n + 3.0)`
  - `diversity_factor = min(1.0, unique_questions / 3.0)`
  - `consistency_factor = 0.5` nếu `n == 1`; ngược lại `max(0.0, 1.0 - 2.0 * std_pop(raw_scores))`
  - `confidence = round(volume_factor * (0.5 * diversity_factor + 0.5 * consistency_factor), 3)`
- **Phân loại (`classify_knowledge_state`):**
  - Nếu `confidence < 0.30`: `ui_classification = "INSUFFICIENT_DATA"` (tuy nhiên `bkt_state` nội bộ hạ `STRONG` xuống `SHAKY`).
  - Nếu `confidence >= 0.30`: `< 0.50 -> "GAP"`, `[0.50, 0.80) -> "SHAKY"`, `>= 0.80 -> "STRONG"`.

---

## 3. Audit Persistence & Giới hạn cần lưu ý (`pipeline.py:95-185`)

- **Bảng đích:** `student_topic_mastery`, unique key `(student_id, class_id, topic_id)`.
- **Khóa đồng thời:** `SELECT pg_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))` trước khi gọi `replay_student_class_from_db` và `INSERT ... ON CONFLICT (student_id, class_id, topic_id) DO UPDATE`.
- **Giới hạn / Khác biệt thực tế phát hiện khi Audit:**
  1. **Mốc `last_assessed_at` trong DB (`pipeline.py:141, 150`):** `BktTopicEvaluation` tính đúng `last_observed_at = ordered[-1].submitted_at` (`replay.py:177`), **nhưng** `pipeline.py` lại ghi `last_assessed_at = now()` (thời điểm Worker chạy) thay vì `ev.last_observed_at` vào bảng `student_topic_mastery`. Cần đối chiếu độ lệch thực tế giữa `quiz_attempts.submitted_at` và `student_topic_mastery.last_assessed_at` trong C3.3.
  2. **API không cho truyền `submitted_at` lùi ngày:** `ExamService.SubmitAttemptCoreAsync` luôn gán `SubmittedAt = DateTimeOffset.UtcNow`, và `GradeManualAnswerAsync` cho phép truyền `awardedPoints` số thập phân (`Math.Round(req.AwardedPoints, 2)`). Do đó:
     - Có thể kiểm thử `0.69`, `0.70`, `0.71` và fractional score qua API thật bằng câu hỏi `SHORT` + `GradeManualAnswerAsync`!
     - Các ca gap dài (`1 ngày`, `7 ngày`, `30 ngày`, ranh giới UTC và thiếu `submitted_at`) không sửa trực tiếp timestamp DB mà kiểm thử qua fixture `RawAnswerRecord` kiểm soát chạy trực tiếp trên logic `replay_from_raw_records` trong Docker Worker container + kiểm chứng độc lập bằng `c3_3_forget_reference.py`.
