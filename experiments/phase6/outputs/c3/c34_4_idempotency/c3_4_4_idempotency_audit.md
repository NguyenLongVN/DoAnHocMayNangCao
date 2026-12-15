# CHECKPOINT C3.4.4 – READ-ONLY IDEMPOTENCY & DUPLICATE PROCESSING AUDIT

**Thời điểm audit:** `2026-12-09`  
**Chế độ:** READ-ONLY AUDIT  
**Các tệp mã nguồn & migration đã đọc trực tiếp:**
- `src/api/Modules/LearningPath/Application/AiAnalysisDispatcher.cs`
- `src/api/Modules/LearningPath/Application/OutboxSweeperJob.cs`
- `src/api/Modules/LearningPath/Application/LearningPathService.cs`
- `src/api/Api.Host/Persistence/Migrations/20261202180038_InitialSchema.cs`
- `src/ai-service/app/main.py`, `app/worker.py`, `app/pipeline.py`

---

## 1. Các tầng bảo vệ chống xử lý trùng (`Idempotency & Locking`)
1. **Tầng FastAPI (`main.py:67-70`):** `POST /internal/jobs/analyze` gọi trực tiếp `analyze_job_task.delay(body.job_id)`, **không** dedup ở lớp HTTP hay Celery Broker (`TC-3.2-07` / `F-08`). Trách nhiệm idempotency nằm ở Celery Worker và PostgreSQL.
2. **Tầng Khóa hàng & Kiểm tra Terminal (`pipeline.py:40-62`):**
   - Dùng `SELECT ... FROM ai_analysis_jobs WHERE id = :job_id FOR UPDATE`.
   - Nếu `status in ("CANCELLED", "DONE", "FALLBACK")` -> trả về ngay trạng thái hiện tại, không sửa `student_topic_mastery` hay `learning_paths`.
   - Khi job còn `PENDING`: cập nhật `status = 'RUNNING', locked_at = now()` và `db.commit()` trước khi tính toán. *(Lưu ý: `db.commit()` giải phóng `FOR UPDATE`, nên nếu có request thứ 2 lọt vào sau commit nhưng trước khi Worker 1 xong, Worker 2 vẫn được tuần tự hóa an toàn bởi 2 advisory lock dưới đây).*
3. **Tầng PostgreSQL Advisory Locks (`pipeline.py:95-99, 371-379`):**
   - `pg_advisory_xact_lock(hashtext('bkt:' || student_id || ':' || class_id))`: Tuần tự hóa toàn bộ BKT replay + upsert `student_topic_mastery` theo cặp `(student_id, class_id)` (`ON CONFLICT (student_id, class_id, topic_id) DO UPDATE`). Vì BKT dùng Full Replay từ `P(L0)=0.25` và dedup `source_id`, chạy lại không bao giờ làm tăng giả `total_attempts` hay `mastery`.
   - `pg_advisory_xact_lock(hashtext('lp:' || student_id || ':' || class_id))` + kiểm tra `SELECT id FROM learning_paths WHERE generated_by_job_id = :job_id LIMIT 1`: Ngăn tuyệt đối việc tạo `2` `learning_paths` (hoặc nhân đôi `learning_path_items`) cho cùng `job_id`.
4. **Tầng Database Constraints (`InitialSchema.cs:1378-1380`):**
   - `uq_learning_path_published ON learning_paths (student_id, class_id) WHERE status = 'PUBLISHED'`: Đảm bảo ở mọi thời điểm chỉ tồn tại tối đa `1` Learning Path `PUBLISHED` cho mỗi `(student_id, class_id)` (cả khi AI auto-approve và Teacher publish dùng cùng khóa `lp:student:class`).
   - Lưu ý: `ai_analysis_jobs.attempt_id` (`ix_ai_analysis_jobs_attempt_id`) **không phải unique index**, nên về mặt schema có thể tồn tại `>= 2` `job_id` khác nhau tham chiếu cùng `attempt_id` — khi đó mỗi `job_id` sinh một `DRAFT` Learning Path riêng theo `generated_by_job_id` mà không làm sai `student_topic_mastery`.
