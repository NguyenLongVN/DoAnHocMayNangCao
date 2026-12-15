# CHECKPOINT C3.4.2 – READ-ONLY LEARNING PATH GENERATION AUDIT

**Thời điểm audit:** `2026-12-09`  
**Chế độ:** READ-ONLY AUDIT  
**Các tệp mã nguồn đã đọc trực tiếp:**
- `src/ai-service/app/pipeline.py`
- `src/ai-service/app/llm_provider.py`
- `src/ai-service/app/anonymizer.py`
- `src/api/Modules/LearningPath/Domain/LearningPathEntities.cs`
- `src/api/Modules/LearningPath/Infrastructure/Configurations/LearningPathConfigurations.cs`
- `src/api/Modules/LearningPath/Application/LearningPathService.cs`
- `src/api/Modules/LearningPath/Endpoints/LearningPathModule.cs`
- `src/api/Modules/Classroom/Application/ClassService.cs` & `MaterialAndAssignmentService.cs`

---

## 1. Luồng xử lý sinh Learning Path (`pipeline.py` & `llm_provider.py`)
1. **Mastery & DAG đầu vào (`pipeline.py:107-214`):**
   - `replay_student_class_from_db(db, student_id, class_id)` tính BKT theo từng `(student_id, class_id)` và upsert vào `student_topic_mastery`.
   - `load_knowledge_dag_from_db(db, subject_id)` nạp đúng DAG của `subject_id` thuộc lớp.
   - `analyze_root_knowledge_gaps` phân vùng `root_gaps`, `downstream_gaps`, `shaky_topics`, `insufficient_data_topics`, `strong_topics`, trả về `recommended_learning_order` (chỉ gồm `GAP`/`SHAKY`) và `dag_topological_order` (toàn bộ DAG theo thứ tự tiên quyết).
2. **Tài nguyên lớp học (`pipeline.py:216-243`):**
   - `available_materials`: lọc `materials WHERE class_id = :class_id AND is_active = true AND scan_status = 'CLEAN'` join `material_topics`.
   - `practice_pool`: ghép các quiz `PUBLISHED` của lớp với `pool_topics = actionable_order[:3] if actionable_order else topo_order[:3]`.
3. **Ẩn danh hóa & Quyết định nhánh AI / Fallback (`pipeline.py:259-370`):**
   - `build_anonymized_input` thay `student_id` bằng `stu_<hmac12>` và gọi `strip_pii`.
   - `has_actionable_data = bool(root_gaps or downstream_gaps or shaky_topics)`.
   - `all_topics_strong = bool(strong_topics) and not has_actionable_data and not insufficient_data_topics`.
   - `if not topics_payload`: không có topic active -> `path_schema = None`, `status = FALLBACK`, `llm_status = SKIPPED_NO_ACTIONABLE_DATA`.
   - `elif all_topics_strong`: gọi `build_phase3_fallback_recommendation(..., fallback_used=False, maintenance_only=True)` -> **`status = DONE`**, `llm_status = SKIPPED_ALL_STRONG`, sinh item `MAINTENANCE` (`REINFORCE`).
   - `elif not has_actionable_data`: chỉ có `INSUFFICIENT_DATA` -> **`status = FALLBACK`**, `llm_status = SKIPPED_NO_ACTIONABLE_DATA`, sinh item `DIAGNOSTIC_ASSESSMENT`.
   - `else` (`has_actionable_data = True`): nếu thiếu `GEMINI_API_KEY` -> fallback `RULE_BASED` (`llm_status = FALLBACK_RULE_BASED`, `status = FALLBACK`).
   - *Lưu ý hành vi triển khai:* `pipeline.py:214` dùng `topo_order = dag_topological_order or actionable_order`, nên trong `build_phase3_fallback_recommendation`, toàn bộ topic trong `topo_order` (bao gồm `STRONG` và `INSUFFICIENT_DATA`) đều có mặt với `recommendation_type` tương ứng (`REMEDIAL_GAP`, `REINFORCE_SHAKY`, `DIAGNOSTIC_ASSESSMENT`, `MAINTENANCE`) — trong đó topic `STRONG` chỉ nhận khuyến nghị `MAINTENANCE` ("Duy trì mức thành thạo..."), không nhận `REMEDIAL_GAP` và không có `target_quiz_id` từ `actionable_order`.

---

## 2. Cấu trúc DB, Activity Mapping & Auto-Approve (`pipeline.py:371-475` & `LearningPathEntities.cs`)
- **Entity `learning_paths`:** `id`, `student_id`, `class_id`, `generated_by_job_id` (FK `SetNull`, dùng để check idempotency `SELECT id FROM learning_paths WHERE generated_by_job_id = :job_id LIMIT 1`), `title`, `goal_summary`, `status` (`DRAFT | PUBLISHED | SUPERSEDED | REJECTED`), `source` (`AI | RULE_BASED | TEACHER_EDITED`), `mastery_snapshot` (`jsonb`), `fingerprint`, `published_at`, `row_version` (`DEFAULT 1`, concurrency token).
- **Entity `learning_path_items`:** `id`, `learning_path_id`, `topic_id`, `target_material_id`, `target_quiz_id`, `item_type` (`"REVIEW_MATERIAL" if mat_id else "PRACTICE_QUIZ"`), `priority_order` (`1..N` theo thứ tự `topo_order`), `reason`, `status` (`TODO`).
- **Quy tắc `ai_auto_approve` (`pipeline.py:385-448`):**
  - Lấy từ `classes.settings.ai_auto_approve` (mặc định `false`).
  - Khi `ai_auto_approve = false`: luôn tạo `status = 'DRAFT'`, `published_at = NULL`, không đụng tới các lộ trình `PUBLISHED` hiện có.
  - Khi `ai_auto_approve = true`: chỉ tự đặt `status = 'PUBLISHED'` (và chuyển các lộ trình `PUBLISHED` không phải `TEACHER_EDITED` sang `SUPERSEDED`) **nếu chưa tồn tại** bản ghi `status = 'PUBLISHED' AND source = 'TEACHER_EDITED'`; nếu đã có `TEACHER_EDITED PUBLISHED`, vẫn chỉ tạo `DRAFT` để bảo vệ lộ trình giáo viên đã sửa/duyệt.
