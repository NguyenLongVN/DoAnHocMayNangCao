# PHASE 2 REPORT – BKT 4 THAM SỐ + FORGET + CONFIDENCE

**Dự án:** Smart Classroom / AI Education Platform  
**Module:** `src/ai-service`  
**Phase:** 2 — BKT 4 Parameters + Forget + Confidence  
**Ngày hoàn thành:** 2026-12-08  
**Kết luận nghiệm thu:** **PASS**

---

## 1. Thông tin phase và phạm vi

- **Mục tiêu:** Xây dựng bộ máy đánh giá mức độ nắm vững kiến thức theo từng cặp `(student_id, primary_topic_id)` bằng Bayesian Knowledge Tracing (BKT 4 tham số) kết hợp suy giảm trí nhớ theo thời gian (Forget `P(F)`), chỉ số độ tin cậy (Confidence), phân loại trạng thái (`GAP` / `SHAKY` / `STRONG`), cơ chế Full Replay & Idempotency, và tích hợp vào `app/pipeline.py` mà không làm hỏng hợp đồng hiện tại.
- **Trong phạm vi:** `src/ai-service/app/config.py`, `src/ai-service/app/scoring/`, `src/ai-service/app/pipeline.py`, bộ test `src/ai-service/tests/`.
- **Ngoài phạm vi (không triển khai ở Phase 2):** EM Training, NetworkX DAG mới, Gemini Structured Output mới, Auto-Tagging, Embedding/pgvector/RAG, đọc PDF/DOCX, sửa Backend ASP.NET Core, kết hợp điểm tổng `submissions`.

---

## 2. Tóm tắt kết quả nghiệm thu

- **BKT 4 tham số & Forget:** Tách riêng thành các hàm thuần độc lập (`apply_forget`, `bayesian_update`, `apply_learning_transition`, `step_bkt`), cấu hình tập trung tại `app/config.py`, kiểm tra miền `[0, 1]` và xử lý an toàn mẫu số bằng 0.
- **Mastery & Confidence tách biệt:** Confidence được tính theo công thức heuristic đa yếu tố (số lượng observation, độ đa dạng câu hỏi, độ nhất quán `raw_score`), hoàn toàn độc lập với Mastery.
- **Phân loại trạng thái:** Hỗ trợ `GAP` / `SHAKY` / `STRONG` theo ngưỡng cấu hình (`0.50` / `0.80` / `min_confidence = 0.30`); không gắn nhãn `STRONG` khi độ tin cậy chưa đủ (`< 0.30`), đồng thời giữ tương thích UI `INSUFFICIENT_DATA`.
- **Full Replay & Idempotency:** Toàn bộ chuỗi `BktObservation` hợp lệ được nạp lại từ nguồn gốc (`attempt_answers`), replay từ `P(L0)` theo thứ tự tất định `(submitted_at, attempt_number, source_id)`, bảo vệ đồng thời bằng `pg_advisory_xact_lock` trên PostgreSQL và `ON CONFLICT ... DO UPDATE` idempotent.
- **Kiểm chứng thực tế:** `pytest -v` tại `E:\nam4\DA-hocmay\src\ai-service` đạt **31 passed in 2.08s** (4 tests pipeline cũ + 17 tests Phase 1 + 10 tests G1–G5 Phase 2).

---

## 3. Audit hiện trạng trước triển khai

### 3.1. Kiểm tra Phase 1 (`src/ai-service/app/scoring/`)
- Cấu trúc hiện có: `__init__.py`, `schemas.py`, `score_converter.py`, `topic_resolver.py`, `validators.py`, `normalizer.py`.
- `BktObservation` gồm 13 trường: `source_id`, `student_id`, `question_id`, `primary_topic_id`, `raw_score`, `correct`, `question_type`, `num_options`, `difficulty`, `submitted_at` (UTC), `attempt_number`, `status`, `delta_days`.
- `normalizer.py` lọc chặt chỉ nhận `attempt_status == "SUBMITTED"`, `attempt_decision == "VALID"`, `answer_status == "GRADED"`, loại `VOID`, `NEEDS_MANUAL`, `IN_PROGRESS`, `PENDING`, deduplicate theo `source_id` (`attempt_answers.id`), chọn 1 `primary_topic_id` có trọng số lớn nhất, và tính `delta_days` riêng theo từng `(student_id, primary_topic_id)`.
- Chạy baseline trước khi sửa: **21/21 tests PASS**.

### 3.2. Kiểm tra pipeline hiện tại (`app/pipeline.py`, `app/mastery.py`)
- `pipeline.py` trước đây tự query `exam_rows` (nhân bản 1 câu thành nhiều `TopicObservation`) và `assign_rows` (`submissions`), rồi gọi `compute_topic_mastery` trong `mastery.py`.
- Đầu ra truyền cho `analyze_dag_gaps` và bảng `student_topic_mastery` sử dụng dataclass `TopicMasteryResult(topic_id, mastery_score, previous_mastery_score, trend, confidence_level, classification, total_attempts, correct_count)`.
- Backend (`LearningPathService.cs`, `AnalyticsService.cs`) và Frontend (`MasteryBadge.tsx`, `StudentLearningPathPage.tsx`) đọc trực tiếp bảng `student_topic_mastery`.

### 3.3. Kiểm tra Celery, Outbox & Persistence
- `POST /internal/jobs/analyze` (`main.py`) → Celery task `ai.analyze_attempt` (`worker.py`) → `process_ai_job` (`pipeline.py`).
- Backend `OutboxSweeperJob` quét lại job `PENDING > 2 phút` hoặc `RUNNING > 5 phút`; `RecalculateAfterVoidAsync` hủy job cũ và tạo job mới khi attempt chuyển `VOID`.
- Bảng `student_topic_mastery` có unique constraint `(student_id, class_id, topic_id)`; dữ liệu gốc nằm ở `attempt_answers` + `attempt_question_snapshots` + `quiz_attempts` cho phép Full Replay mà không cần bảng phụ.

---

## 4. Các vấn đề phát hiện

1. **Thiếu khóa đồng thời theo `(student_id, class_id)` trong `process_ai_job`:** Hai Celery worker chạy song song cho cùng một học sinh/lớp có thể ghi đè chéo `student_topic_mastery`.
2. **Nguy cơ sai lệch `trend` / `consecutive_strong_count` khi retry:** `pipeline.py` cũ đọc `prior_mastery` từ bảng đích `student_topic_mastery` và dùng `SET previous_mastery_score = student_topic_mastery.mastery_score`, khiến lần retry thứ 2 ghi đè `previous_mastery_score = mastery_score` (`trend = 0.0`) và cộng dồn sai `consecutive_strong_count`.
3. **`pipeline.py` chưa dùng chuẩn Phase 1:** Vẫn dùng query nhân bản multi-topic và trộn điểm tổng `submissions` với điểm câu hỏi.
4. **Hành vi regrade ở Backend:** `ExamService.GradeManualAnswerAsync` chỉ tự kích hoạt job AI khi chuyển `WAITING_MANUAL_GRADING -> PENDING`, chưa tự tạo job mới khi sửa điểm một câu đã `GRADED`; tuy nhiên với Full Replay, mọi lần chạy AI tiếp theo đều tự lấy điểm mới nhất từ `attempt_answers`.

---

## 5. Quyết định kiến trúc và lý do

1. **Source of truth:** Chỉ dùng `attempt_answers` (kết hợp `attempt_question_snapshots`, `quiz_attempts`, `quizzes`, `questions`, `topics`) qua loader Phase 1 `load_and_normalize_exam_observations`. Không tạo bảng DB mới; `student_topic_mastery` là bảng tổng hợp tái tạo được.
2. **Tách biệt công thức BKT:** Tách `apply_forget`, `bayesian_update`, `apply_learning_transition` thành hàm thuần trong `app/scoring/bkt_engine.py`, cấu hình tập trung trong `app/config.py`.
3. **Full Replay tất định:** Tính `mastery_score`, `previous_mastery_score`, `trend`, `confidence_level` và `consecutive_strong_count` hoàn toàn từ lịch sử từng lượt nộp bài `(submitted_at, attempt_number)` trong lần replay, không đọc ngược trạng thái cũ từ `student_topic_mastery`.
4. **Concurrency & Idempotency:** Dùng `pg_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))` trên PostgreSQL khi replay + upsert với `EXCLUDED.*`, giúp chạy lại N lần vẫn ra kết quả giống hệt nhau.
5. **Bảo toàn hợp đồng cũ:** Giữ nguyên `app/mastery.py` (`compute_topic_mastery`, `TopicMasteryResult`, `analyze_dag_gaps`) để không làm gãy `test_ai_pipeline.py` và các bước DAG / Learning Path phía sau.

---

## 6. Công thức BKT

Tham số mặc định cấu hình tập trung tại `app/config.py` (`BktParams`):
- `P(L0) = 0.25`: Xác suất nắm vững ban đầu.
- `P(T) = 0.15`: Xác suất học được sau một cơ hội quan sát.
- `P(G) = 0.25`: Xác suất đoán đúng khi chưa nắm vững.
- `P(S) = 0.10`: Xác suất làm sai do sơ suất dù đã nắm vững.
- Miền giá trị kiểm tra chặt: mỗi tham số $\in [0.0, 1.0]$ và $P(G) + P(S) < 1.0$.

Chuỗi cập nhật cho một observation `correct` $\in \{0, 1\}$ từ xác suất `p_prior` (sau bước Forget):
- Nếu `correct == 1`:
  $$P(L \mid \text{Correct}) = \frac{p \cdot (1 - P(S))}{p \cdot (1 - P(S)) + (1 - p) \cdot P(G)}$$
- Nếu `correct == 0`:
  $$P(L \mid \text{Incorrect}) = \frac{p \cdot P(S)}{p \cdot P(S) + (1 - p) \cdot (1 - P(G))}$$
- Bảo vệ mẫu số bằng 0 (`denominator <= 1e-15`): giữ nguyên `p` (kẹp trong `[0.0, 1.0]`).
- Learning transition:
  $$P(L_{\text{next}}) = P(L \mid \text{Obs}) + \big(1 - P(L \mid \text{Obs})\big) \cdot P(T)$$

---

## 7. Công thức Forget

- Tham số cấu hình tập trung: `P(F) = 0.03` (xác suất suy giảm ghi nhớ mỗi ngày, $\in [0.0, 1.0]$).
- Công thức lựa chọn cho Phase 2 (`apply_forget` trong `bkt_engine.py`):
  $$P(L_{\text{after\_gap}}) = P(L_{\text{previous}}) \times (1 - P(F))^{\Delta \text{days}}$$
- Ràng buộc áp dụng:
  - Không áp dụng cho observation đầu tiên của mỗi `(student_id, primary_topic_id)`.
  - Khi `delta_days == 0`, không suy giảm ($P(L_{\text{after\_gap}}) = P(L_{\text{previous}})$).
  - Không tính `delta_days` qua các observation `VOID` / `NEEDS_MANUAL` / chưa nộp, không trộn giữa hai học sinh hoặc hai chủ đề.
- **Ưu điểm & Giới hạn mô hình Forget đã chọn:**
  - *Ưu điểm:* Đơn giản, tính toán ổn định $O(1)$ theo từng khoảng nghỉ, luôn bị chặn trong `[0, 1]`, phù hợp tích hợp với EM tuning ở Phase 5.
  - *Giới hạn:* Giả định tốc độ quên `P(F)` đồng nhất cho mọi chủ đề và mọi học sinh, chưa phản ánh hiệu ứng ôn tập ngắt quãng (spaced repetition làm giảm tốc độ quên qua nhiều lần nhớ đúng).

---

## 8. Công thức Confidence

Confidence là **chỉ số heuristic** trong `[0.0, 1.0]` phản ánh khối lượng và chất lượng bằng chứng (KHÔNG phải xác suất thống kê đã hiệu chuẩn và hoàn toàn tách biệt với Mastery):

- Với $n$ là số observation hợp lệ trong `(student_id, primary_topic_id)`:
  - Nếu $n = 0 \Rightarrow \text{Confidence} = 0.0$.
  - **Yếu tố khối lượng (Volume):** $V = \frac{n}{n + k_{\text{vol}}}$ với $k_{\text{vol}} = 3.0$.
  - **Yếu tố đa dạng câu hỏi (Diversity):** $D = \min\big(1.0,\ \frac{\text{unique\_questions}}{k_{\text{div}}}\big)$ với $k_{\text{div}} = 3.0$.
  - **Yếu tố nhất quán (Consistency):** $C_{\text{cons}} = 0.5$ nếu $n = 1$; với $n \ge 2$, $C_{\text{cons}} = \max(0.0,\ 1.0 - 2.0 \cdot \sigma(\text{raw\_scores}))$.
  - **Tổng hợp:**
    $$\text{Confidence} = \text{round}\big(V \cdot (0.5 \cdot D + 0.5 \cdot C_{\text{cons}}),\ 3\big)$$

---

## 9. Quy tắc phân loại trạng thái

Ngưỡng cấu hình tập trung tại `app/config.py` (`BktThresholds`):
- `bkt_gap_threshold = 0.50`
- `bkt_strong_threshold = 0.80`
- `bkt_min_confidence = 0.30`

Quy tắc tại `classify_knowledge_state(mastery, confidence)`:
1. Nếu `mastery < 0.50` → `bkt_state = "GAP"`.
2. Nếu `0.50 <= mastery < 0.80` → `bkt_state = "SHAKY"`.
3. Nếu `mastery >= 0.80`:
   - Khi `confidence >= 0.30` → `bkt_state = "STRONG"`.
   - Khi `confidence < 0.30` → hạ xuống `bkt_state = "SHAKY"` (tuyệt đối không đánh dấu `STRONG` khi thiếu bằng chứng).
4. Trường tương thích UI/Analytics `classification`: trả `"INSUFFICIENT_DATA"` khi `confidence < 0.30`, ngược lại trả `"GAP" | "SHAKY" | "STRONG"`.

---

## 10. Thiết kế Full Replay

- **Hàm cốt lõi (`app/scoring/replay.py`):** `replay_topic_bkt`, `replay_from_observations`, `replay_from_raw_records`, `replay_student_class_from_db`.
- **Quy trình:**
  1. Nạp toàn bộ bản ghi từ nguồn gốc (`attempt_answers`) qua `load_and_normalize_exam_observations` (loại `VOID`, `NEEDS_MANUAL`, `IN_PROGRESS`, `PENDING`, deduplicate theo `source_id`).
  2. Gom nhóm chặt theo `(student_id, primary_topic_id)` và sắp xếp tất định theo `(submitted_at, attempt_number, source_id)`.
  3. Tính lại `delta_days` theo cặp observation hợp lệ liền kề trong nhóm (cùng timestamp $\Rightarrow \Delta = 0.0$).
  4. Khởi tạo $p = P(L_0)$ rồi chạy tuần tự qua từng batch `(submitted_at, attempt_number)` để tính `mastery_score`, `previous_mastery_score` (trước batch cuối), `trend`, `confidence_level` và `consecutive_strong_count`.
  5. Ghi đè toàn phần (`ON CONFLICT DO UPDATE SET ... = EXCLUDED.*`) bên trong lock `pg_advisory_xact_lock`.

---

## 11. Danh sách file tạo mới / chỉnh sửa

| File | Hành động |
|---|---|
| `src/ai-service/app/config.py` | Chỉnh sửa |
| `src/ai-service/app/scoring/bkt_engine.py` | Tạo mới |
| `src/ai-service/app/scoring/replay.py` | Tạo mới |
| `src/ai-service/app/scoring/__init__.py` | Chỉnh sửa |
| `src/ai-service/app/pipeline.py` | Chỉnh sửa |
| `src/ai-service/tests/test_bkt_phase2.py` | Tạo mới |
| `PHASE_2_REPORT.md` | Tạo & cập nhật (báo cáo duy nhất) |

---

## 12. Mô tả thay đổi từng file

- **`app/config.py`:** Thêm các tham số BKT (`bkt_p_l0`, `bkt_p_t`, `bkt_p_g`, `bkt_p_s`, `bkt_p_f`), ngưỡng phân loại (`bkt_gap_threshold`, `bkt_strong_threshold`, `bkt_min_confidence`) và trọng số Confidence heuristic.
- **`app/scoring/bkt_engine.py`:** Cài đặt `BktParams`, `BktThresholds`, `InvalidBktParameterError`, `apply_forget`, `bayesian_update`, `apply_learning_transition`, `step_bkt`, `compute_bkt_confidence`, `classify_knowledge_state`.
- **`app/scoring/replay.py`:** Cài đặt `BktTopicEvaluation` và bộ hàm Full Replay (`replay_topic_bkt`, `replay_from_observations`, `replay_from_raw_records`, `replay_student_class_from_db`).
- **`app/scoring/__init__.py`:** Export đầy đủ API Phase 1 + Phase 2 của package `app.scoring`.
- **`app/pipeline.py`:** Thay bước tính `compute_topic_mastery` thô trong `process_ai_job` bằng `pg_advisory_xact_lock` + `replay_student_class_from_db`, giữ nguyên cấu trúc `TopicMasteryResult`, bước `analyze_dag_gaps`, LLM/Fallback và `student_topic_mastery` upsert idempotent.
- **`tests/test_bkt_phase2.py`:** Bổ sung 10 test cho đầy đủ các nhóm G1–G5.

---

## 13. Luồng dữ liệu sau triển khai

1. Học sinh nộp bài (hoặc giáo viên chấm tự luận / đánh dấu `VOID`) → Backend tạo/cập nhật `ai_analysis_jobs` (`PENDING`).
2. `POST /internal/jobs/analyze` → Celery `ai.analyze_attempt` → `process_ai_job(job_id, db)`.
3. `process_ai_job` kiểm tra trạng thái job (`CANCELLED`/`DONE`/`FALLBACK` trả về idempotent), đặt `RUNNING`, sau đó mở khóa advisory theo `(student_id, class_id)`.
4. `replay_student_class_from_db` gọi Phase 1 `load_and_normalize_exam_observations` đọc `attempt_answers` từ PostgreSQL → replay BKT 4 tham số + Forget + Confidence + phân loại trạng thái cho từng topic active.
5. `process_ai_job` map sang `TopicMasteryResult`, upsert `student_topic_mastery` idempotent, thực thi UC-05 auto-complete, rồi chuyển tiếp cho bước DAG / Learning Path hiện có.

---

## 14. Kết quả test thực tế

Chạy thực tế tại `E:\nam4\DA-hocmay\src\ai-service`:

```powershell
pytest -v
```

**Kết quả:** `31 passed, 1 warning in 2.08s` (0 failed, 0 skipped):
- **`tests/test_bkt_phase2.py` (10/10 PASSED):**
  - `test_g1_bkt_initialization_and_empty_topic` — PASSED
  - `test_g1_bayesian_update_correct_incorrect_guess_and_slip` — PASSED
  - `test_g1_zero_denominator_and_bounds_and_invalid_params` — PASSED
  - `test_g2_forget_zero_one_and_multi_days` — PASSED
  - `test_g2_forget_not_applied_on_first_obs_and_not_across_void_or_topics_or_students` — PASSED
  - `test_g3_confidence_distinct_from_mastery_and_thresholds` — PASSED
  - `test_g4_full_replay_idempotent_regrade_void_delete_and_same_timestamp` — PASSED
  - `test_g4_concurrent_replays_produce_consistent_result` — PASSED
  - `test_g5_db_full_replay_idempotent_across_retries_and_api_health` — PASSED
  - `test_g5_process_ai_job_status_idempotency_and_celery_dispatch` — PASSED

---

## 15. Kết quả regression

- **`tests/test_bkt_scoring_phase1.py` (17/17 PASSED):** Toàn bộ 16 kịch bản chuẩn hóa + 1 SQL loader Phase 1 hoạt động nguyên vẹn không lỗi.
- **`tests/test_ai_pipeline.py` (4/4 PASSED):** Các test `compute_topic_mastery`, `analyze_dag_gaps`, circuit breaker/anti-hallucination và `anonymizer` tiếp tục pass 100%.
- **FastAPI `/health` & `/internal/jobs/analyze`:** Kiểm chứng qua `TestClient(app)` trả `200`, chặn token sai (`401`), và accept job hợp lệ (`202`) gọi `analyze_job_task.delay`.

---

## 16. Các vấn đề còn tồn tại

- Do container Docker PostgreSQL (`localhost:5434`) đang tắt tại thời điểm chạy kiểm thử, SQL đầy đủ trong `process_ai_job` (nhánh `ON CONFLICT ... DO UPDATE` đặc thù PostgreSQL và `pg_advisory_xact_lock`) được kiểm tra bằng code inspection + test nhánh early-return/SQLite + test `replay_student_class_from_db` trên SQLite in-memory; chưa chạy thực thi `process_ai_job` trực tiếp trên instance PostgreSQL sống ở Phase 2 này.
- Bảng `class_topic_stats` và `submissions` bài tập vẫn giữ nguyên hành vi cũ (chưa gộp vào BKT theo đúng giới hạn phạm vi Phase 2).

---

## 17. Giới hạn và rủi ro

- Bộ 4 tham số BKT (`0.25, 0.15, 0.25, 0.10`) và `P(F) = 0.03` đang dùng giá trị mặc định tĩnh cho toàn hệ thống (chưa tối ưu bằng dữ liệu thực tế qua EM Training).
- Confidence hiện là chỉ số heuristic đánh giá lượng/chất bằng chứng, không phải khoảng tin cậy Bayes chuẩn xác.
- Regrade câu hỏi đã `GRADED` trước đó trên Backend không tự sinh job `ai_analysis_jobs` mới cho tới khi có job tiếp theo hoặc replay thủ công (do giới hạn không sửa Backend ở Phase 2).

---

## 18. Kết luận

**PASS** — Đạt đầy đủ 11/11 tiêu chí nghiệm thu của Phase 2, tuân thủ nghiêm ngặt phạm vi (không chạm Backend, không mở rộng sang Phase 3, giữ nguyên Phase 1 & pipeline hiện tại), với `31/31` test `pytest -v` đều **PASS**.

---

## 19. Đề xuất đầu vào cho Phase 3

1. Kết hợp đầu ra `BktTopicEvaluation` (`mastery_score`, `bkt_state`, `confidence_level`, `trend`, `consecutive_strong_count`) vào bộ phân tích **DAG + NetworkX** để truy vết lỗ hổng tiên quyết gốc rễ theo năng lực thực của BKT.
2. Bổ sung trường/ngữ cảnh `confidence_sufficient` vào prompt cho **Google Gemini Structured Output** nhằm phân biệt rõ chủ đề yếu thực sự (`GAP`, tin cậy cao) với chủ đề thiếu dữ liệu (`INSUFFICIENT_DATA`).
3. Khi bật lại Docker PostgreSQL + Celery worker, thực hiện 1 lượt smoke-test `process_ai_job` end-to-end với `aiclassroom-postgres` để xác nhận khóa `pg_advisory_xact_lock` trên hạ tầng thật.

---

## 20. Post-Implementation Verification Audit

### 20.1. Audit Information
- **Ngày và giờ kiểm tra:** `2026-12-08 20:13 +07:00` (`13:13:52 UTC` trên PostgreSQL server)
- **Commit/hash được kiểm tra:** Không có `.git` repository trong `E:\nam4\DA-hocmay` (audit trực tiếp trên workspace hiện tại).
- **Repository path:** `E:\nam4\DA-hocmay`
- **AI Service path:** `E:\nam4\DA-hocmay\src\ai-service`
- **Python version & packages:** Python `3.10.11`, `pytest 9.2.0`, `psycopg 3.2.3`, `celery 5.4.0`, `kombu 5.7.0`, `redis 5.2.0`
- **PostgreSQL version:** `PostgreSQL 16.16 on x86_64-pc-linux-musl, compiled by gcc (Alpine 15.2.0) 15.2.0, 64-bit`
- **Docker container thực tế:** `aiclassroom-postgres` (`postgres:16-alpine`), đi kèm `aiclassroom-redis` (`redis:7-alpine`) và `aiclassroom-api` (`da-hocmay-api`). Các container `aiclassroom-ai-service` và `aiclassroom-ai-worker` chưa được build/chạy trong môi trường Docker hiện tại.
- **Database name:** `aiclassroom` (không ghi secret/password)
- **Port mapping:** `0.0.0.0:5434->5432/tcp`, `[::]:5434->5432/tcp` (PostgreSQL); `0.0.0.0:6379->6379/tcp` (Redis); `0.0.0.0:5000->8080/tcp` (API)
- **Môi trường thực thi:** AI Service & bộ kiểm thử chạy trên Windows host kết nối trực tiếp tới PostgreSQL 16 (`localhost:5434`) và Redis 7 (`localhost:6379`).

---

### 20.2. Pre-Audit Environment Verification
- **Docker status (`docker ps -a` / `docker ps`):** Docker Desktop đang chạy; phát hiện đúng bộ container của Smart Classroom gồm `aiclassroom-postgres` (`Up (healthy)`), `aiclassroom-redis` (`Up (healthy)`), `aiclassroom-api` (`Up (healthy)`). Ngoài ra còn có các container của dự án khác (`temporal-legal-postgres:5432`, `thuvien_postgres:5433`) không đụng chạm.
- **Port mapping (`docker port aiclassroom-postgres`):** `5432/tcp -> 0.0.0.0:5434`, `[::]:5434`. Khớp với `POSTGRES_PORT=5434` trong `.env`.
- **`pg_isready` (`docker exec aiclassroom-postgres pg_isready`):** `/var/run/postgresql:5432 - accepting connections`.
- **`SELECT version(), current_database(), current_timestamp`:**
  - Version: `PostgreSQL 16.16 on x86_64-pc-linux-musl, compiled by gcc (Alpine 15.2.0) 15.2.0, 64-bit`
  - `current_database`: `aiclassroom`
  - `current_timestamp`: `2026-12-08 13:13:52.110464+00:00`
- **AI Service database & Redis connectivity:**
  - `app/config.py`: đọc `DATABASE_URL` mặc định trỏ tới `localhost:5434/aiclassroom` bằng driver `postgresql+psycopg`; `REDIS_URL` DB `0`, `CELERY_BROKER_URL` DB `1`, `CELERY_RESULT_BACKEND` DB `2`.
  - `app/worker.py`: khởi tạo `_engine = create_engine(settings.database_url, pool_pre_ping=True)` và `_SessionLocal = sessionmaker(bind=_engine, autoflush=False, autocommit=False)`.
  - `docker-compose.yml`: định nghĩa service `ai-service` và `ai-worker` trỏ nội bộ `postgres:5432` / `redis:6379` (hiện chưa build image trong `docker images`).
  - Xác nhận kết nối trực tiếp từ AI Service: SQLAlchemy target `localhost:5434/aiclassroom` (`postgresql+psycopg`) truy vấn thành công; Redis `DB 0` (`PING=True`, `DBSIZE=29`), `DB 1` (`PING=True`, `DBSIZE=0`), `DB 2` (`PING=True`, `DBSIZE=0`).

---

### 20.3. Verification Matrix G1–G10

| ID | Hạng mục | Trạng thái | Test/Evidence | Kết quả | Remaining Risk |
|---|---|---|---|---|---|
| **G1** | PostgreSQL Advisory Lock Verification | **PASS** *(sau vá `pipeline.py`)* | `tests/test_pg_audit_phase2.py::test_pg_g1_advisory_lock_commit_rollback_parallel_and_key_consistency` + kiểm tra trực tiếp `pg_locks` & `pg_stat_activity`. | `pg_advisory_xact_lock(hashtext('bkt:' \|\| :student_id \|\| ':' \|\| :class_id))` nằm trọn trong transaction replay + UPSERT + learning path (không có `commit` sớm sau line 97 của `pipeline.py`). Xác nhận trên `pg_locks` thật: holder `granted=True`, waiter `granted=False, wait_event='advisory'`; `COMMIT` & `ROLLBACK` giải phóng lock (`remaining_locks=0`); khác student chạy song song (`< 0.75s`). Trước khi vá, `INSERT INTO learning_paths` lỗi `AmbiguousParameter` trên PostgreSQL 16. | Dùng `hashtext(...)` 32-bit; xác suất collision rất nhỏ nhưng có thể chuyển `hashtextextended(..., 0)` 64-bit về dài hạn. |
| **G2** | Lock Scope vs Data Grouping | **PASS** | `tests/test_pg_audit_phase2.py::test_pg_g1_g2_g6_g10_e2e_upsert_scope_concurrent_replay_and_regrade`. | Cùng `student_id` học đồng thời `Class A` và `Class B` (chung `subject_id` và `topic_id=t1`) chạy lock độc lập: `ClassA` (`mastery > 0.50, correct=1`), `ClassB` (`mastery < 0.25, correct=0`), `cnt_a=2`, không ghi đè chéo và giữ nguyên `other_student` (`0.9123`). Lock theo `(student_id, class_id)` bảo vệ toàn bộ nhóm `(student_id, primary_topic_id)` của lớp đó. | Không có trong phạm vi Phase 2. |
| **G3** | Confidence Edge-Case Verification (Cases A–J) | **PASS** | `tests/test_bkt_phase2.py::test_audit_confidence_cases_a_to_j_exact` & `test_audit_confidence_diversity_thresholds_and_consecutive_strong_semantics`. | Đúng 100% công thức tại `bkt_engine.py`. Xác minh đủ 10 case A–J: A=`0.0`, B=`0.104`, C=`0.667` (`STRONG`), D=`0.667` (`GAP` – KHÔNG bị gắn `STRONG`), E=`0.333`, F=`0.444` < G=`0.667`, H=`SHAKY`/`INSUFFICIENT_DATA` dù `mastery >= 0.80`, I=`0.667` với `raw_score=0.25` ổn định nhưng `mastery < 0.50` (`GAP`), J=`0.286 < 0.30` (`[0,1,0,1]`). | Confidence là heuristic đánh giá bằng chứng (sai đều hoặc lặp câu vẫn tăng V/C_cons), không phải khoảng tin cậy thống kê. |
| **G4** | Classification & UI Mapping | **PARTIAL** | `test_audit_exact_boundaries_confidence_a_to_h_and_strong_to_shaky` (đủ 6 biên) + đọc `LearningPathService.cs`, `AnalyticsService.cs`, `MasteryBadge.tsx`, `StudentLearningPathPage.tsx`, `TeacherDashboardPage.tsx`. | • 6 giá trị biên trong Python PASS 100% (`0.499->GAP`, `0.500->SHAKY`, `0.799->SHAKY`, `0.800->STRONG`, `c=0.299->INSUFFICIENT_DATA/SHAKY`).<br>• `StudentLearningPathPage.tsx` (dòng 442) + `MasteryBadge.tsx` (dòng 5–10) và `AnalyticsService.GetAtRiskStudentsAsync` (dòng 148) xử lý đúng `confidence_level < 0.30`. | **Lệch Backend/FE (ngoài scope):**<br>1) `AnalyticsService.GetHeatmapAsync` (dòng 114) đếm `weak_student_count` bằng `stm.mastery_score < 0.50` thiếu `confidence_level >= 0.30`, và `TeacherDashboardPage.tsx` (dòng 386–388) truyền `t.student_count > 0 ? 1 : 0`, khiến topic chưa học (`P(L0)=0.25, conf=0.0`) bị coi là `GAP`.<br>2) Biên `0.8000`: `bkt_engine.py` dùng `>= 0.80` (`STRONG`), còn `MasteryBadge.tsx` (dòng 8) & `LearningPathService.cs` (dòng 93) dùng `> 0.80` (`SHAKY`). |
| **G5** | Consecutive Strong Count Semantics | **PARTIAL** *(NEEDS DECISION)* | `tests/test_bkt_phase2.py::test_audit_confidence_diversity_thresholds_and_consecutive_strong_semantics` & `test_audit_exact_boundaries_confidence_a_to_h_and_strong_to_shaky`. | Xác minh `replay.py` (dòng 117–123, 154–159) đếm theo **batch `(submitted_at, attempt_number)`**: 4 câu trong 1 attempt cùng timestamp chỉ tăng `1`; 2 attempt khác ngày tăng `2`; `STRONG -> SHAKY` reset về `0`; replay nhiều lần deterministic; `VOID` & regrade tính lại chuẩn xác. | **NEEDS DECISION:** Nghiệp vụ UC-05 (`pipeline.py` dòng 168) chỉ nêu *"two consecutive times"*; nếu 2 quiz khác nhau trùng cả `submitted_at` lẫn `attempt_number` sẽ gộp chung 1 batch (có thể bổ sung `attempt_id` nếu muốn tách tuyệt đối theo attempt). |
| **G6** | Regrade and Full Replay | **PARTIAL** | `test_pg_g1_g2_g6_g10_e2e_upsert_scope_concurrent_replay_and_regrade` + đọc `ExamService.cs`, `AnalyticsService.cs`, `AiAnalysisDispatcher.cs`, `OutboxSweeperJob.cs`. | • `VOID`: `SetAttemptDecisionAsync` gọi `RecalculateAfterVoidAsync` (hủy job cũ `WAITING_MANUAL_GRADING`/`PENDING`, tạo job `PENDING` mới). Full Replay loại `VOID` và tính lại `delta_days`.<br>• Full Replay sau regrade trên PostgreSQL 16 thật cập nhật in-place đúng mastery (`> 0.50` xuống `< 0.25`, `correct=0`). | **Hạn chế Backend (ngoài scope):** `ExamService.GradeManualAnswerAsync` (dòng 757–789) chỉ promote `WAITING_MANUAL_GRADING -> PENDING`, KHÔNG tạo job AI mới khi sửa điểm câu đã `GRADED` (`wasAlreadyGraded == true`), chỉ ghi audit log `ANSWER_REGRADED`. Mastery sẽ stale cho tới khi có job khác chạy. |
| **G7** | Phase 1 Regression | **PASS** | `tests/test_bkt_scoring_phase1.py` (`17/17 PASSED`). | Toàn bộ lọc `SUBMITTED + VALID + GRADED`, loại `VOID`/`NEEDS_MANUAL`/`IN_PROGRESS`/`PENDING`, `primary_topic_id` không nhân bản multi-topic, `source_id` dedup, UTC & `delta_days` độc lập giữ nguyên 100%. | Không có. |
| **G8** | Full Test Regression (`pytest -v`) | **PASS** | `pytest -v` tại `E:\nam4\DA-hocmay\src\ai-service`: **37 passed, 0 failed, 0 skipped (3.87s)**. | Tăng từ baseline 31 lên 37 tests (17 Phase 1 + 13 Phase 2 + 4 Pipeline + 3 PostgreSQL Real DB integration). | 1 `DeprecationWarning` từ `starlette.testclient` / `pytest_asyncio`. |
| **G9** | Pipeline and API Smoke Test | **PARTIAL** | Test riêng 4 mức: `TestClient(app)`, unmocked dispatch, Celery worker CLI, và `analyze_job_task` / `process_ai_job` trên PG 16 + Redis. | • **API TestClient:** PASS (`/health` `200`, token sai `401`, token đúng `202` khi mock `.delay`).<br>• **Celery dispatch thật:** FAIL trên host (`VersionMismatch: Redis transport requires redis-py versions 6.1.0 or later. You have 5.2.0` do `kombu 5.7.0` + `redis 5.2.0`).<br>• **Celery worker thật:** FAIL trên host cùng lỗi `VersionMismatch`; image `aiclassroom-ai-worker` chưa build.<br>• **Worker task callable + PostgreSQL persistence:** PASS (`analyze_job_task(job_id)` ghi đúng `student_topic_mastery`, `learning_paths`, `learning_path_items`, `ai_analysis_jobs` trên PG 16 + Redis 7). | Chưa chạy được bất đồng bộ qua Celery Redis broker thật do xung đột dependency `kombu 5.7.0` vs `redis 5.2.0` trong môi trường hiện tại và `requirements.txt`/`Dockerfile` thiếu pin/package. |
| **G10** | Data Integrity and Idempotency | **PARTIAL** *(Retry `RUNNING`)* | `tests/test_pg_audit_phase2.py::test_pg_g1_g2_g6_g10_e2e_upsert_scope_concurrent_replay_and_regrade` & `test_pg_g10_job_status_retry_and_worker_callable`. | • `ON CONFLICT (student_id, class_id, topic_id) DO UPDATE` với `EXCLUDED.*` không tạo duplicate (`stm_count=1`), giữ nguyên student/class khác, rollback không ghi dữ liệu dở.<br>• Replay 2–3 lần đồng thời cho kết quả giống hệt nhau.<br>• Retry `DONE`, `FALLBACK`, `CANCELLED` đều thoát sớm idempotent (0 duplicate `learning_paths`). | **Lỗi/hạn chế khi retry job `RUNNING` (`pipeline.py` dòng 56–63):** `RUNNING` không nằm trong `("CANCELLED", "DONE", "FALLBACK")`, nên nếu 2 delivery trùng thời điểm khi job đang `RUNNING`, `student_topic_mastery` vẫn idempotent nhưng `learning_paths` bị insert trùng 1 bản ghi. |

---

### 20.4. PostgreSQL Integration Evidence
- **Môi trường:** `localhost:5434/aiclassroom` (`aiclassroom-postgres` PostgreSQL 16.16) + `localhost:6379` (`aiclassroom-redis` Redis 7), toàn bộ dữ liệu test tạo với UUID ngẫu nhiên riêng biệt và xóa sạch trong `finally:`.
- **Advisory Lock & `pg_locks` (`test_pg_g1_advisory_lock_commit_rollback_parallel_and_key_consistency`):**
  - Xác nhận `hashtext('bkt:' || :sid || ':' || :cid)` nhất quán giữa các session khác nhau.
  - Dùng 2 thread đồng bộ bằng `threading.Event` kiểm tra `pg_locks` kết hợp `pg_stat_activity`: khi thread 1 giữ lock (`granted=True, state='idle in transaction'`), thread 2 bị chặn thực sự tại lock (`granted=False, wait_event_type='Lock', wait_event='advisory', state='active'`).
  - Ngay khi thread 1 `COMMIT` (hoặc `ROLLBACK`), thread 2 lấy được lock và `pg_locks WHERE locktype = 'advisory'` trả `0`.
  - Cùng `(student_id, class_id)` chạy tuần tự (`a2 >= r1 - 0.02`); hai học sinh khác nhau `(sid1, cid)` và `(sid2, cid)` chạy song song (`< 0.75s` cho hai tác vụ ngủ `0.40s` mỗi tác vụ).
- **UPSERT, Multi-Class Scope, Regrade & Rollback (`test_pg_g1_g2_g6_g10_e2e_upsert_scope_concurrent_replay_and_regrade`):**
  - Chạy đồng thời 3 `process_ai_job` qua `ThreadPoolExecutor(max_workers=3)`: 2 job cho `(student, Class A)` + 1 job cho `(student, Class B)`.
  - `student_topic_mastery` của `Class A` giữ đúng 2 dòng (`cnt_a == 2`), không duplicate; `Class A` (`mastery > 0.50, correct=1`) tách biệt hoàn toàn với `Class B` (`mastery < 0.25, correct=0`) dù cùng `student_id` và `topic_id`; `other_student` giữ nguyên `0.9123`.
  - Mô phỏng regrade (`awarded_points` từ `1.00 -> 0.00`) + chạy replay mới cập nhật **cùng row `id`** in-place (`mastery_score < 0.25, correct_count == 0`).
  - `Session.rollback()` sau `UPDATE student_topic_mastery` không để lại thay đổi.
- **Job Retry States & Worker Callable (`test_pg_g10_job_status_retry_and_worker_callable`):**
  - Gọi trực tiếp `app.worker.analyze_job_task(job_run_id)` qua `_SessionLocal` + Redis thật: tạo đúng `student_topic_mastery`, `1` dòng `learning_paths`, `learning_path_items`, và chuyển job sang `FALLBACK`/`DONE`.
  - Retry các trạng thái `DONE`, `FALLBACK`, `CANCELLED`: trả nguyên status, số dòng `learning_paths` giữ nguyên `1`.
  - Retry trạng thái `RUNNING`: `student_topic_mastery` giữ nguyên số dòng (`1`) và giá trị giống hệt (`mastery_after_running == mastery_before`), nhưng phát sinh thêm dòng `learning_paths` thứ 2.
- **Lỗi thật phát hiện & đã vá trong quá trình kiểm tra PostgreSQL:**
  - `src/ai-service/app/pipeline.py` (dòng 324–347) từng lỗi `psycopg.errors.AmbiguousParameter: inconsistent types deduced for parameter $7 (text versus character varying)` do dùng `:status` cho cả cột `varchar(20)` và `CASE WHEN :status = 'PUBLISHED'`. Đã tách tham số boolean `:is_published` và xác minh lại PASS hoàn toàn trên PostgreSQL 16.

---

### 20.5. Confidence and Classification
- **Công thức Confidence (`app/scoring/bkt_engine.py` dòng 187–234):** Khớp 100% đặc tả `V = n / (n + 3)`, `D = min(1, unique_questions / 3)`, `C_cons = 0.5` (`n = 1`) hoặc `max(0, 1 - 2 * std(raw_scores))` (`n >= 2`), `Confidence = round(V * (0.5 * D + 0.5 * C_cons), 3)`.
- **Kết quả kiểm thử 10 cases A–J (`test_audit_confidence_cases_a_to_j_exact`):**
  - `A` (`n=0`): `0.0`
  - `B` (`n=1`): `0.104 < 0.30`
  - `C` (6 câu đúng đa dạng): `0.667`, `mastery >= 0.80` → `STRONG`
  - `D` (6 câu sai đa dạng): `0.667`, nhưng `mastery < 0.50` → `GAP` (xác nhận Confidence ≠ Mastery, không bị gắn `STRONG`)
  - `E` (6 câu đúng/sai xen kẽ): `0.333`
  - `F` (6 lần lặp cùng 1 `question_id`): `0.444` < `G` (6 câu đa dạng): `0.667`
  - `H` (`mastery >= 0.80` với `n=1`, `confidence = 0.104 < 0.30`): `bkt_state="SHAKY"`, `classification="INSUFFICIENT_DATA"`
  - `I` (`raw_score = 0.25` ổn định qua 6 câu): `confidence = 0.667`, `mastery < 0.50` → `GAP`
  - `J` (`raw_score` dao động mạnh `[0.0, 1.0, 0.0, 1.0]`, 4 câu): `C_cons = 0.0` → `confidence = 0.286 < 0.30` → `INSUFFICIENT_DATA`
- **Boundary tests (`classify_knowledge_state`, dòng 236–259):** Đã kiểm chứng PASS đủ 6 biên `(0.499, 0.300)->("GAP","GAP",True)`, `(0.500, 0.300)->("SHAKY","SHAKY",True)`, `(0.799, 0.300)->("SHAKY","SHAKY",True)`, `(0.800, 0.300)->("STRONG","STRONG",True)`, `(0.800, 0.299)->("SHAKY","INSUFFICIENT_DATA",False)`, `(0.499, 0.299)->("GAP","INSUFFICIENT_DATA",False)`.
- **Cross-layer compatibility (Backend & Frontend):**
  - `student_topic_mastery` không lưu cột `classification` nên Backend/FE tự tính lại từ `mastery_score` và `confidence_level`.
  - `AnalyticsService.cs` (`GetAtRiskStudentsAsync`, dòng 148) lọc đúng `mastery_score < 0.50 AND confidence_level >= 0.30`.
  - `StudentLearningPathPage.tsx` (dòng 442) + `MasteryBadge.tsx` (dòng 5–10) gọi `classifyMasteryStatus(m.masteryScore, m.confidenceLevel)`, hiển thị đúng nhãn `"Chưa đủ dữ liệu"` (`INSUFFICIENT_DATA`) khi `confidence < 0.30`.
  - **Sai lệch 1 (High):** `AnalyticsService.cs` (`GetHeatmapAsync`, dòng 114) đếm `weak_student_count` chỉ bằng `stm.mastery_score < 0.50` (thiếu `confidence_level >= 0.30`), và `TeacherDashboardPage.tsx` (dòng 386–388) gọi `classifyMasteryStatus(t.avg_mastery, t.student_count > 0 ? 1 : 0)` truyền confidence giả `= 1`, nên các topic chưa làm bài (`P(L0)=0.25, conf=0.0`) bị đếm vào học sinh yếu và tô màu `GAP` trên Heatmap giáo viên.
  - **Sai lệch 2 (Low):** Tại đúng `0.8000`, `bkt_engine.py` dùng `>= 0.80` (`STRONG`), trong khi `MasteryBadge.tsx` (dòng 8: `<= 0.8 -> 'SHAKY'`) và `LearningPathService.cs` (dòng 93: `> 0.80m -> STRONG`) yêu cầu lớn hơn hẳn `0.80`.

---

### 20.6. Consecutive Strong Count
- **Đơn vị đếm thực tế (`app/scoring/replay.py` dòng 117–123, 154–159):** Đếm theo **batch đánh giá `(submitted_at, attempt_number)`** của `(student_id, primary_topic_id)` sau khi gom và sắp xếp tất định theo `(submitted_at, attempt_number, source_id)`.
- **Hành vi đã chứng minh bằng test (`test_audit_confidence_diversity_thresholds_and_consecutive_strong_semantics`, `test_audit_exact_boundaries_confidence_a_to_h_and_strong_to_shaky`):**
  - 4 câu hỏi trong cùng 1 attempt (`submitted_at` giống nhau, `attempt_number=1`) chỉ tăng `consecutive_strong_count` lên `1` (không tăng thành `4`).
  - Thêm attempt 2 ở ngày khác tiếp tục đạt `mastery >= 0.80` & `confidence >= 0.30` tăng thành `2`.
  - Một batch tiếp theo rớt xuống `SHAKY` (`0.50 <= mastery < 0.80`) reset count về `0`.
  - Replay lại nhiều lần cho kết quả giống hệt nhau; `VOID` hoặc regrade attempt 2 tính lại count chính xác (`2 -> 1` hoặc `2 -> 0`).
- **Điểm cần quyết định (`NEEDS DECISION`):** Đặc tả UC-05 (`pipeline.py` dòng 168) chỉ ghi *"when Mastery >= 0.80 two consecutive times"* mà chưa chốt rõ giữa per-attempt vs batch `(submitted_at, attempt_number)`. Nếu hai quiz khác nhau nộp trùng microsecond `submitted_at` và cùng `attempt_number=1`, `replay.py` hiện tại sẽ gộp làm 1 batch trừ khi bổ sung `attempt_id` vào `batch_key`.

---

### 20.7. Regrade and Full Replay
- **Regrade câu đã `GRADED`:** Tại `ExamService.cs` (`GradeManualAnswerAsync`, dòng 757–789), Backend chỉ cập nhật `ai_analysis_jobs` đang ở `WAITING_MANUAL_GRADING -> PENDING` và ghi audit log `ANSWER_REGRADED` khi `wasAlreadyGraded == true`, **không tạo job AI mới**. Đây là hạn chế của Backend (nằm ngoài phạm vi audit). Hệ quả: `student_topic_mastery` bị stale cho đến khi có một job AI mới kích hoạt cho `(student_id, class_id)` đó.
- **`VOID`:** `AnalyticsService.SetAttemptDecisionAsync` (dòng 320–323) gọi `AiAnalysisDispatcher.RecalculateAfterVoidAsync` (dòng 65–82) để hủy (`CANCELLED`) các job `WAITING_MANUAL_GRADING`/`PENDING` của attempt và enqueue + dispatch một job `PENDING` mới (`attempt_id = null`). Khi chạy, Full Replay loại hoàn toàn attempt `VOID` và tính lại `delta_days` từ nguồn gốc.
- **Full Replay & Outbox:** `replay_student_class_from_db` đọc trực tiếp từ `attempt_answers` + `attempt_question_snapshots` + `quiz_attempts` (không dùng lại `student_topic_mastery`), recompute `delta_days`, sort tất định, bảo đảm chạy lại nhiều lần không sai lệch. `OutboxSweeperJob.cs` định kỳ đẩy lại job `RUNNING > 5 phút -> PENDING` và re-dispatch `PENDING > 2 phút`.

---

### 20.8. Regression Test Results
Chạy tại `E:\nam4\DA-hocmay\src\ai-service`:
```powershell
Set-Location E:\nam4\DA-hocmay\src\ai-service; pytest -v
```
- **Tổng kết quả:** **`37 passed, 0 failed, 0 skipped`** trong **`3.87s`** (baseline trước audit: 31 tests).
- **Chi tiết từng nhóm:**
  - `tests/test_ai_pipeline.py`: **4/4 PASSED** (pipeline cũ, DAG, circuit breaker, anonymizer).
  - `tests/test_bkt_scoring_phase1.py`: **17/17 PASSED** (toàn bộ regression Phase 1).
  - `tests/test_bkt_phase2.py`: **13/13 PASSED** (10 test baseline + 3 test audit mới: `test_audit_confidence_diversity_thresholds_and_consecutive_strong_semantics`, `test_audit_exact_boundaries_confidence_a_to_h_and_strong_to_shaky`, `test_audit_confidence_cases_a_to_j_exact`).
  - `tests/test_pg_audit_phase2.py`: **3/3 PASSED** (PostgreSQL 16 + Redis 7 thật: `test_pg_g1_advisory_lock_commit_rollback_parallel_and_key_consistency`, `test_pg_g1_g2_g6_g10_e2e_upsert_scope_concurrent_replay_and_regrade`, `test_pg_g10_job_status_retry_and_worker_callable`).
- **Warnings:** `DeprecationWarning` từ `pytest_asyncio` (`asyncio_default_fixture_loop_scope` unset) và `starlette.testclient` (`anyio.abc.BlockingPortal`).
- **Kiểm tra thất bại trên môi trường hiện tại (G9 – ngoài pytest mock):**
  - Gửi thật `POST /internal/jobs/analyze` (không monkeypatch `.delay`) và khởi chạy Celery worker `python -m celery -A app.worker.celery_app worker --pool=solo`: cả hai đều fail ngay ở lớp kết nối Kombu Redis broker với lỗi `kombu.exceptions.VersionMismatch: Redis transport requires redis-py versions 6.1.0 or later. You have 5.2.0`.
  - Docker images `aiclassroom-ai-service` và `aiclassroom-ai-worker` chưa được build trên host.

---

### 20.9. Files Changed
- `src/ai-service/app/pipeline.py`: Vá lỗi PostgreSQL `AmbiguousParameter` trong câu `INSERT INTO learning_paths` bằng tham số boolean `:is_published`.
- `src/ai-service/tests/test_bkt_phase2.py`: Bổ sung 3 test audit (`test_audit_confidence_diversity_thresholds_and_consecutive_strong_semantics`, `test_audit_exact_boundaries_confidence_a_to_h_and_strong_to_shaky`, `test_audit_confidence_cases_a_to_j_exact`).
- `src/ai-service/tests/test_pg_audit_phase2.py`: Bổ sung 3 test tích hợp tái lập trên PostgreSQL 16 + Redis 7 thật cho G1 (`pg_locks`, `COMMIT`/`ROLLBACK`, concurrency), G2 (multi-class scope), G6 (regrade + Full Replay), G9 (`analyze_job_task` callable) và G10 (UPSERT, rollback, retry `DONE`/`FALLBACK`/`CANCELLED`/`RUNNING`).
- `PHASE_2_REPORT.md`: Cập nhật đầy đủ Mục 20 (`20.1`–`20.11`).

---

### 20.10. Remaining Risks
1. **Xung đột Kombu/Redis và thiếu dependency build Docker của AI Worker/Service (`High`):**
   - *Mô tả:* Cả unmocked `analyze_job_task.delay` lẫn `celery worker` đều crash với `kombu.exceptions.VersionMismatch` (yêu cầu `redis-py >= 6.1.0`, hiện đang pin `redis==5.2.0` trong `requirements.txt` trong khi `kombu==5.7.0` cài kèm `celery==5.4.0`), đồng thời `src/ai-service/requirements.txt` cũng chưa liệt kê đủ runtime dependencies (`sqlalchemy`, `pydantic-settings`, `networkx`, `psycopg` vs imports khác) để build container `aiclassroom-ai-service`/`aiclassroom-ai-worker`.
   - *Nguyên nhân:* `requirements.txt` pin `celery==5.4.0` + `redis==5.2.0` nhưng không pin `kombu<5.5` (hoặc nâng `redis>=6.1.0` tương thích), và chưa đồng bộ full runtime dependencies.
   - *Đề xuất xử lý:* Đồng bộ `requirements.txt` (pin tương thích `celery` / `kombu` / `redis` và đủ packages cho `app.*`), build và smoke-test container `aiclassroom-ai-service` + `aiclassroom-ai-worker`.
   - *Chặn Phase 3?* **Không chặn logic thuật toán Phase 3**, nhưng **chặn chạy bất đồng bộ End-to-End** với Backend qua Celery/Redis cho tới khi vá dependency.

2. **Heatmap Backend & Frontend bỏ qua `confidence_level < 0.30` (`High`):**
   - *Mô tả:* Heatmap giáo viên có thể đếm nhầm topic chưa đủ dữ liệu (`P(L0)=0.25, confidence=0.0`) thành `weak_student_count` và hiển thị huy hiệu `GAP`.
   - *Nguyên nhân:* `AnalyticsService.GetHeatmapAsync` (`src/api/Modules/Analytics/Application/AnalyticsService.cs` dòng 114) chỉ kiểm tra `stm.mastery_score < 0.50`, và `TeacherDashboardPage.tsx` (dòng 386–388) truyền confidence giả `t.student_count > 0 ? 1 : 0`.
   - *Đề xuất xử lý:* Trong task sửa Backend/FE riêng, lọc `confidence_level >= 0.30` (hoặc tách `insufficient_student_count` / trả `avg_confidence`) tại `GetHeatmapAsync` và dùng ở `TeacherDashboardPage.tsx`.
   - *Chặn Phase 3?* **Không** (chỉ ảnh hưởng hiển thị dashboard Heatmap giáo viên, không ảnh hưởng dữ liệu BKT/DAG).

3. **Regrade câu hỏi đã `GRADED` không tự enqueue AI job mới (`Medium`):**
   - *Mô tả:* Giáo viên sửa điểm câu đã chấm xong làm `student_topic_mastery` bị lệch tạm thời cho đến lần phân tích kế tiếp.
   - *Nguyên nhân:* `ExamService.GradeManualAnswerAsync` (`src/api/Modules/Exam/Application/ExamService.cs` dòng 757–789) chỉ promote job `WAITING_MANUAL_GRADING -> PENDING`, không tạo job mới khi `wasAlreadyGraded == true`.
   - *Đề xuất xử lý:* Bổ sung enqueue + dispatch `ai_analysis_jobs` mới khi `wasAlreadyGraded == true` trong task Backend riêng.
   - *Chặn Phase 3?* **Không**.

4. **Retry job đang `RUNNING` có thể tạo trùng `learning_paths` (`Medium`):**
   - *Mô tả:* Nếu cùng `job_id` bị gửi trùng lúc trạng thái đang `RUNNING`, `process_ai_job` không dừng sớm, dẫn tới sinh thêm bản ghi `learning_paths` (dù `student_topic_mastery` vẫn an toàn nhờ advisory lock + Full Replay).
   - *Nguyên nhân:* `app/pipeline.py` dòng 56–63 chỉ guard `("CANCELLED", "DONE", "FALLBACK")`, không kiểm tra `RUNNING` hay chuyển đổi nguyên tử `UPDATE ... WHERE status = 'PENDING' RETURNING ...`.
   - *Đề xuất xử lý:* Dùng claim nguyên tử `PENDING -> RUNNING` hoặc bổ sung guard idempotent cho `learning_paths.generated_by_job_id` ở task sửa pipeline riêng.
   - *Chặn Phase 3?* **Không**.

5. **Chênh lệch biên `0.8000` giữa AI Service và Backend/FE (`Low`):**
   - *Mô tả:* Tại đúng `0.8000`, AI Service xếp `STRONG`, còn `MasteryBadge.tsx` (dòng 8) & `LearningPathService.cs` (dòng 93) xếp `SHAKY`.
   - *Nguyên nhân:* Toán tử `>= 0.80` vs `> 0.80`.
   - *Đề xuất xử lý:* Thống nhất `>= 0.80` trên cả Backend và Frontend.
   - *Chặn Phase 3?* **Không**.

6. **Đơn vị đếm `consecutive_strong_count` (`Low` – `NEEDS DECISION`):**
   - *Mô tả:* Hai quiz khác nhau nộp trùng cả microsecond `submitted_at` lẫn `attempt_number` sẽ bị gộp làm 1 batch trong `replay.py`.
   - *Nguyên nhân:* `batch_key = (obs.submitted_at, obs.attempt_number)` chưa bao gồm `attempt_id` và UC-05 chưa chốt quy tắc chính thức.
   - *Đề xuất xử lý:* Xác nhận nghiệp vụ UC-05; nếu cần tách tuyệt đối từng lần nộp bài, đưa `attempt_id` vào `BktObservation` và `batch_key`.
   - *Chặn Phase 3?* **Không**.

---

### 20.11. Final Verdict

**`PASS WITH KNOWN LIMITATIONS`**

Toàn bộ lõi BKT 4 tham số, Forget `P(F)`, Confidence heuristic (A–J), phân loại trạng thái (đủ 6 biên), Full Replay, cơ chế `pg_advisory_xact_lock` (`pg_locks`, `COMMIT`/`ROLLBACK`, song song đa học sinh), multi-class isolation và `ON CONFLICT DO UPDATE` đã được chứng minh hoạt động chính xác trên **PostgreSQL 16 + Redis 7 thật** với **`37/37` tests `pytest -v` PASS** (sau khi vá 1 lỗi SQL `AmbiguousParameter` tại `app/pipeline.py`). Hệ thống chưa thể gắn `PASS – VERIFIED` vì Celery Redis broker/worker trên môi trường hiện tại gặp `kombu.exceptions.VersionMismatch` (chưa kiểm chứng được worker bất đồng bộ end-to-end qua broker), kèm các hạn chế tương thích/trigger ở Backend/Frontend (`GetHeatmapAsync`, `GradeManualAnswerAsync`, biên `0.8000`) và case retry `RUNNING` đã ghi nhận minh bạch ở Mục 20.10.
