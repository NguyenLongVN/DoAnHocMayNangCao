# PHASE 3 REPORT – NETWORKX DAG + ROOT KNOWLEDGE GAPS + GEMINI STRUCTURED OUTPUT

**Dự án:** Smart Classroom / AI Education Platform  
**Module:** `src/ai-service`  
**Phase:** 3 — Knowledge DAG (NetworkX) + Root Knowledge Gap Analysis + Gemini Structured Output  
**Ngày hoàn thành:** 2026-12-08  
**Kết luận nghiệm thu:** **`PASS WITH KNOWN LIMITATIONS`**

---

## 1. Executive Summary

Phase 3 đã triển khai hoàn chỉnh tầng phân tích **Knowledge DAG bằng NetworkX**, **Root Knowledge Gap Analysis** dựa trên đầu ra **BKT 4 tham số + Forget + Confidence** của Phase 2, bộ **Google Gemini Structured Output** (Pydantic strict schema + HTTP REST client qua `httpx`), lớp **Post-Validation & Deterministic Vietnamese Fallback**, và tích hợp vào `app/pipeline.py` để tạo/cập nhật Personalized Learning Path (`DRAFT` / `PUBLISHED`) tuân thủ quy trình duyệt của giáo viên.

- **Bảo toàn Phase 1 & Phase 2:** Không sửa bộ chuẩn hóa Phase 1 (`app/scoring/normalizer.py`), không sửa công thức BKT / Forget / Confidence (`app/scoring/bkt_engine.py`, `replay.py`), không đọc điểm tổng `submissions`, giữ nguyên `pg_advisory_xact_lock`, và bổ sung guard idempotency theo `generated_by_job_id` khi retry job.
- **Kết quả kiểm thử toàn diện (`pytest -v`):** **`47 passed, 0 failed, 0 skipped` trong `4.47s`** (37 tests baseline + 10 test mới của Phase 3, bao gồm integration tests chạy trực tiếp trên PostgreSQL 16 + Redis 7 thật).
- **Lý do verdict `PASS WITH KNOWN LIMITATIONS`:** Do môi trường hiện tại chưa cấu hình `GEMINI_API_KEY` / `LLM_API_KEY`, luồng Gemini Structured Output đã được xác minh đầy đủ qua `httpx.MockTransport` (HTTP 200, timeout, HTTP 429, malformed JSON, sai ngôn ngữ, fake ID, sai thứ tự DAG, `INSUFFICIENT_DATA`), nhưng chưa gọi API Google Gemini thật; đồng thời các giới hạn liên tầng từ Phase 2 (Backend Heatmap/Regrade trigger, `kombu 5.7.0` + `redis 5.2.0` trên host) vẫn còn hiệu lực.

---

## 2. Pre-Implementation Audit

### 2.1. Bảng đánh giá hiện trạng trước triển khai

| Hạng mục | Hiện trạng | Có thể tái sử dụng | Cần bổ sung |
|---|---|---|---|
| **BKT Output** | `replay_student_class_from_db` trả `dict[str, BktTopicEvaluation]` với `mastery_score`, `previous_mastery_score`, `trend`, `confidence_level`, `confidence_sufficient`, `bkt_state`, `classification`, `consecutive_strong_count`. | Tái sử dụng 100% không sửa công thức. | Truyền trực tiếp `bkt_by_topic` vào tầng Root Gap Analysis. |
| **Knowledge DAG** | `app/mastery.py::analyze_dag_gaps` tạo `nx.DiGraph` thô, nuốt exception `NetworkXUnfeasible`, trộn `GAP` và `SHAKY`, chỉ trả `(root_gaps, topo_order)`. | Giữ nguyên `app/mastery.py` cho tương thích `test_ai_pipeline.py`. | Tạo `app/dag/knowledge_dag.py` + `schemas.py` kiểm tra cycle, self-loop, missing node, duplicate edge, cross-subject. |
| **Prerequisite Data** | Bảng `topic_prerequisites(topic_id, prerequisite_topic_id)` (composite PK, 9 cạnh hợp lệ trong môn `MATH`), `topics` (54 active rows thuộc 2 môn `MATH`, `CS`; chưa có cột `description`), có check chống cycle ở DB. | Tái sử dụng trực tiếp bảng `topics` và `topic_prerequisites`. | Loader `load_knowledge_dag_from_db` phát hiện cross-subject/missing/inactive node thay vì `JOIN` che lỗi. |
| **NetworkX** | `networkx 3.4.2` đã cài sẵn trong môi trường. | Dùng trực tiếp `nx.DiGraph`, `nx.is_directed_acyclic_graph`, `nx.find_cycle`, `nx.ancestors`, `nx.descendants`, `nx.shortest_path`, `nx.lexicographical_topological_sort`. | Gói trong module `app/dag/` với validation tường minh. |
| **Root Gap Analysis** | Chưa tách biệt `root_gaps` vs `downstream_gaps` vs `shaky_topics` vs `insufficient_data_topics`. | Ngưỡng `BktThresholds` (`0.50`, `0.80`, `0.30`) từ `app/scoring/bkt_engine.py`. | Tạo `app/dag/gap_analyzer.py` + Pydantic schema `RootGapAnalysis`, `RootGap`, `DownstreamGap`. |
| **Gemini Provider** | Chỉ có `LlmProvider` ABC và `DeterministicRuleLlmProvider`; chưa có Gemini SDK/REST client; `config.py` mặc định `gpt-4o-mini`; không có key trong env. | `LlmProvider`, `CircuitBreaker`, `httpx 0.28.1` đã cài. | Tạo `GeminiStructuredLlmProvider` gọi REST API qua `x-goog-api-key` + cấu hình tập trung trong `config.py`. |
| **Structured Output** | Đã có `AiPathOutputSchema` (`summary`, `strengths`, `weaknesses`, `path`) dùng để persist `learning_paths`. | Giữ adapter sang `AiPathOutputSchema` để tương thích DB & `test_ai_pipeline.py`. | Thêm `LearningRecommendation` & `LearningPathRecommendation` (`extra="forbid"`), schema cho Gemini. |
| **Response Validator** | Kiểm tra Pydantic + drop >30% + inject `root_gaps` + re-sort + `strip_pii`. Chưa kiểm tra tiếng Việt tự nhiên, chưa chặn khẳng định yếu với `INSUFFICIENT_DATA`, chưa từ chối khi 1 topic ID giả lọt vào tỉ lệ <=30%. | Tái sử dụng `strip_pii`, `build_anonymized_input`, retry backoff `[5, 30, 120]`. | Bổ sung `generate_phase3_recommendations_with_retry`, `validate_vietnamese_recommendation`, `validate_insufficient_data_rules`. |
| **Fallback** | `build_rule_based_path` cũ gộp `INSUFFICIENT_DATA` thành `"ADD"`. | Giữ `build_rule_based_path` cho backward compatibility. | Tạo `build_phase3_fallback_recommendation` đặt `fallback_used=True` và dùng `DIAGNOSTIC_ASSESSMENT` cho `INSUFFICIENT_DATA`. |
| **Learning Path** | Bảng `learning_paths` (`DRAFT`/`PUBLISHED`/`SUPERSEDED`/`REJECTED`, `source`: `AI`/`RULE_BASED`/`TEACHER_EDITED`, `mastery_snapshot`, `fingerprint`) & `learning_path_items`. | Schema DB hiện có đáp ứng hoàn toàn, không cần tạo bảng mới. | Thêm guard `generated_by_job_id` tránh duplicate khi retry job; không ghi đè bản `PUBLISHED`/`TEACHER_EDITED`. |
| **Teacher Review** | `ai_auto_approve = false` mặc định tạo `DRAFT`; `LearningPathService.cs` cho phép giáo viên sửa/duyệt (`PublishLearningPathAsync`) hoặc từ chối (`RejectLearningPathAsync`). | Cơ chế Backend hoàn chỉnh, không cần sửa ASP.NET Core. | Bảo đảm `pipeline.py` tạo `DRAFT` khi `ai_auto_approve=false` và giữ nguyên trạng thái giáo viên đã duyệt. |

### 2.2. Kiểm tra Schema Database thực tế (`aiclassroom` trên PostgreSQL 16.16)
- `topics` (54 rows): `id (uuid PK)`, `subject_id`, `parent_id`, `name`, `slug`, `depth`, `sort_order`, `is_active`.
- `topic_prerequisites` (9 rows): PK kép `(topic_id, prerequisite_topic_id)`, hỗ trợ nhiều prerequisite cho một topic, đều thuộc môn `MATH`, 0 cycle hiện hữu.
- `student_topic_mastery` (6 rows): unique `(student_id, class_id, topic_id)`.
- `learning_paths` (9 rows): FK `generated_by_job_id -> ai_analysis_jobs(id)` (`SetNull`), trạng thái `DRAFT | PUBLISHED | SUPERSEDED | REJECTED`, `source`: `AI | RULE_BASED | TEACHER_EDITED`.
- `learning_path_items` (9 rows): `item_type` (`REVIEW_MATERIAL | PRACTICE_QUIZ | REMEDIAL_ASSIGNMENT`), `priority_order`, `reason`, `status`.

---

## 3. Baseline Test Results

Chạy trước khi sửa code tại `E:\nam4\DA-hocmay\src\ai-service`:
```powershell
Set-Location E:\nam4\DA-hocmay\src\ai-service; pytest -v
```
- **Tổng kết quả:** **`37 passed, 0 failed, 0 skipped`** trong **`3.76s`**, `1 warning` (`starlette.testclient` / `pytest_asyncio`).
  - `tests/test_ai_pipeline.py`: 4/4 PASSED
  - `tests/test_bkt_scoring_phase1.py`: 17/17 PASSED
  - `tests/test_bkt_phase2.py`: 13/13 PASSED
  - `tests/test_pg_audit_phase2.py`: 3/3 PASSED

---

## 4. Kiến trúc sau triển khai

```text
attempt_answers / attempt_question_snapshots / quiz_attempts
      |
      v  [Phase 1: app/scoring/normalizer.py]
BktObservation (UTC, deduplicated, 1 primary_topic_id)
      |
      v  [Phase 2: app/scoring/replay.py + bkt_engine.py]
BktTopicEvaluation (Mastery, Forget P(F), Confidence, 3-way State + INSUFFICIENT_DATA)
      |  (pg_advisory_xact_lock('bkt:' || student_id || ':' || class_id))
      v
UPSERT student_topic_mastery + UC-05 auto-complete
      |
      v  [Phase 3.1: app/dag/knowledge_dag.py]
load_knowledge_dag_from_db -> KnowledgeDag (NetworkX DiGraph + Validation)
      |
      v  [Phase 3.2: app/dag/gap_analyzer.py]
RootGapAnalysis (root_gaps, downstream_gaps, shaky_topics, insufficient_data_topics, recommended_learning_order)
      |
      v  [Anonymizer: app/anonymizer.py]
Anonymized Context (zero PII)
      |
      +--> Không có GAP/SHAKY actionable --> [SKIPPED_NO_ACTIONABLE_DATA + Diagnostic/Rule Fallback]
      |
      v  [Phase 3.3 & 3.4: app/llm_provider.py]
GeminiStructuredLlmProvider (HTTP REST JSON Schema) + CircuitBreaker + 3-attempt Retry
      |
      v
Post-Validation (Strict Pydantic extra='forbid', Topic/Resource IDs, Vietnamese Prose,
                 INSUFFICIENT_DATA guard, DAG Topological Order Override, strip_pii)
      |  (Nếu lỗi sau retry / thiếu key / circuit breaker mở -> Deterministic Vietnamese Fallback)
      v  [Phase 3.5: app/pipeline.py]
pg_advisory_xact_lock('lp:' || student_id || ':' || class_id)
      |  Check idempotency theo generated_by_job_id; bảo vệ PUBLISHED / TEACHER_EDITED
      v
learning_paths (DRAFT hoặc PUBLISHED theo ai_auto_approve) + learning_path_items + ai_analysis_jobs
```

---

## 5. Knowledge DAG Design

Module: [knowledge_dag.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/dag/knowledge_dag.py) & [schemas.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/dag/schemas.py).

- **Chiều cạnh:** `prerequisite_topic_id -> topic_id` trong `nx.DiGraph`.
- **Phạm vi:** Chỉ nạp active topics và edges thuộc một `subject_id`; không tự tạo node hay cạnh giả.
- **Validation bắt buộc (`validate_knowledge_dag`):**
  1. Node ID không rỗng và thuộc môn học (`INVALID_NODE_ID`, `INVALID_CROSS_SUBJECT`).
  2. Không có self-loop `u == v` (`INVALID_SELF_LOOP`).
  3. Cạnh không trỏ tới node không tồn tại hoặc inactive (`INVALID_MISSING_NODE`).
  4. Phát hiện duplicate edge (`INVALID_DUPLICATE_EDGE`).
  5. Phát hiện cycle bằng `nx.is_directed_acyclic_graph` và `nx.find_cycle` (`INVALID_CYCLE`), ghi log đầy đủ node/edge vi phạm (không tự xóa hoặc đảo cạnh, không nhờ Gemini sửa).
  6. Sinh `topological_order` tất định qua `nx.lexicographical_topological_sort`.
- **API nội bộ:** `build_knowledge_dag`, `validate_knowledge_dag`, `get_prerequisites`, `get_dependents`, `get_ancestors`, `get_topological_order`, `load_knowledge_dag_from_db`.

---

## 6. Root Gap Algorithm

Module: [gap_analyzer.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/dag/gap_analyzer.py).

1. **Lọc phạm vi nghiêm ngặt:** Chỉ nhận `BktTopicEvaluation` khớp `student_id` và thuộc `valid_dag_topics` của môn học; **không tính lại** `mastery_score` hay `confidence_level`.
2. **Phân tách trạng thái theo ngưỡng Phase 2 (`BktThresholds`):**
   - `confidence_level < min_confidence` (`0.30`) hoặc `classification == "INSUFFICIENT_DATA"` → đưa vào `insufficient_data_topics` (phân biệt `has_observations = total_attempts > 0` vs `0` bài làm), **tuyệt đối không** xem là `GAP` hay weak ancestor.
   - `bkt_state == "GAP"` và đủ confidence → tập `confirmed_gap_ids`.
   - `bkt_state == "SHAKY"` và đủ confidence → `shaky_topics`.
   - `bkt_state == "STRONG"` và đủ confidence → `strong_topics`.
3. **Phân biệt Root Gap vs Downstream Gap (khi DAG hợp lệ):**
   - Với mỗi `tid` trong `confirmed_gap_ids`, tìm `ancestors = nx.ancestors(graph, tid)`.
   - Nếu không có ancestor nào thuộc `confirmed_gap_ids` → `tid` là **`RootGap`** (kèm `affected_topics` là các hậu duệ thuộc `GAP | SHAKY`, `prerequisite_path` bằng `nx.shortest_path`, và ghi rõ `has_configured_prerequisites` để tránh gán nhãn "nền tảng" cho topic chưa cấu hình cạnh).
   - Nếu có ít nhất 1 ancestor thuộc `confirmed_gap_ids` → `tid` là **`DownstreamGap`** (vẫn **giữ nguyên** bằng chứng GAP độc lập của `tid`, không bị xóa bỏ, ghi kèm `weak_prerequisites` và `prerequisite_path`).
   - Khi DAG không hợp lệ (`INVALID_CYCLE`, v.v.): từ chối suy diễn quan hệ tiên quyết qua chu trình, giữ cảnh báo trong `graph_issues`.
4. **Thứ tự học đề xuất (`recommended_learning_order` & `dag_topological_order`):** Dùng `nx.lexicographical_topological_sort` theo khóa ưu tiên `(root_gap -> downstream_gap -> shaky, mastery_score tăng dần, topic_id)`, bảo đảm mọi ràng buộc tiên quyết `u -> v` luôn đứng đúng thứ tự.

---

## 7. BKT Integration

- `pipeline.py` tiếp tục gọi `replay_student_class_from_db(db, student_id, class_id)` trong `pg_advisory_xact_lock('bkt:' || student_id || ':' || class_id)` và upsert `student_topic_mastery` như Phase 2.
- `bkt_by_topic` (`BktTopicEvaluation`) được truyền trực tiếp cho `analyze_root_knowledge_gaps(...)` để phân tích DAG và `masteries` (`TopicMasteryResult`) được giữ nguyên cho hợp đồng cũ.
- Không đọc `submissions`, không cho phép Gemini tính hoặc sửa `mastery_score` / `confidence_level`.

---

## 8. Gemini Structured Output

Module: [llm_provider.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/llm_provider.py) & [config.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/config.py).

- **Cấu hình (`Settings`):** `gemini_api_key`, `gemini_model` (mặc định `"gemini-2.5-flash"`), `gemini_api_base_url`, `gemini_timeout_seconds` (`20.0`), `gemini_temperature` (`0.2`). API key truyền qua header `x-goog-api-key` (không đưa vào URL hoặc log).
- **Schema đầu ra nghiêm ngặt (`ConfigDict(extra="forbid")`):**
  - `LearningRecommendation(topic_id, recommendation_type, learning_objective, explanation, recommended_activities, estimated_difficulty, completion_criteria, suggested_assessment, estimated_minutes, material_ids, practice_set_ids)`
  - `LearningPathRecommendation(summary, strengths, recommendations, insufficient_data_notes, fallback_used)`
  - Có helper `build_gemini_response_schema()` gắn trực tiếp vào `generationConfig.responseMimeType = "application/json"` + `responseJsonSchema`.
- **Anonymization ([anonymizer.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/anonymizer.py)):** Chỉ gửi `student_ref` (HMAC-SHA256), tên môn học, danh sách topic với BKT metrics, `root_gap_analysis`, cạnh tiên quyết và `recommended_learning_order`; mọi chuỗi đều qua `strip_pii`.

---

## 9. Post-validation

Hàm `generate_phase3_recommendations_with_retry(...)` thực thi 6 lớp kiểm tra trước khi chấp nhận output:
1. **Strict Pydantic Validation:** Chặn JSON sai, trường rỗng, enum sai, hoặc field dư (`extra="forbid"`).
2. **Topic & Resource ID Check:** Từ chối ngay nếu có bất kỳ `topic_id` nào ngoài `valid_topic_ids`; loại bỏ `material_id`/`practice_set_id` không tồn tại.
3. **Vietnamese Language Validation (`validate_vietnamese_recommendation`):** Kiểm tra có hệ thống mật độ từ có dấu tiếng Việt và phát hiện câu tiếng Anh (`_ENGLISH_FUNCTION_WORDS`) trên từng recommendation và summary, không dựa vào từ khóa đơn lẻ.
4. **INSUFFICIENT_DATA Guard (`validate_insufficient_data_rules`):** Chặn `recommendation_type == "REMEDIAL_GAP"` và các cụm từ khẳng định yếu kiến thức đối với chủ đề `INSUFFICIENT_DATA`; bắt buộc nêu rõ cần thu thập thêm dữ liệu / đánh giá bổ sung.
5. **Missing Root Gap Injection & DAG Topological Order Override:** Tự động chèn `RootGap` bị LLM bỏ sót, kiểm tra thứ tự tiên quyết, phát hiện sai thứ tự (`"DAG_ORDER_CORRECTED"`) và sắp xếp lại tất định theo `topo_order` do code quyết định.
6. **PII Sanitization:** Gọi `strip_pii` trên toàn bộ văn bản trước khi chuyển sang bước lưu DB.

---

## 10. Fallback Strategy

- **Hàm `build_phase3_fallback_recommendation`:** Sinh `LearningPathRecommendation` hoàn toàn bằng tiếng Việt tự nhiên từ `RootGapAnalysis` + `recommended_learning_order` + danh sách học liệu/quiz hợp lệ, luôn gán `fallback_used = True`.
- **Điều kiện kích hoạt:**
  - Chưa cấu hình `gemini_api_key` (khi không inject provider test).
  - Timeout (`httpx.TimeoutException`), HTTP 429 rate limit, HTTP >= 400, JSON hỏng, vi phạm schema/ngôn ngữ/ID giả/INSUFFICIENT_DATA sau 3 lần thử (`[5s, 30s, 120s]`).
  - `CircuitBreaker` đang mở (sau 5 job lỗi liên tiếp -> ngắt 300s) hoặc hết `ai_daily_quota`.
  - Học sinh không có chủ đề actionable (`SKIPPED_NO_ACTIONABLE_DATA`) -> không tiêu tốn lượt gọi Gemini.
- **Trạng thái tách biệt:** `result_summary` ghi rõ `llm_status` (`"AI_SUCCESS"` | `"FALLBACK_RULE_BASED"` | `"SKIPPED_NO_ACTIONABLE_DATA"`), `fallback_used`, `validation_notes`; AI fallback **không** được ghi vào Redis AI cache `ai:cache:{fingerprint}`.

---

## 11. Learning Path Integration

- Gắn `prompt_version = "path-v2-dag"` cùng `graph_validation_status`, `root_gaps`, `downstream_gaps`, `recommended_learning_order` vào `fingerprint`.
- Chuyển đổi qua `recommendation_to_ai_path_output` sang `learning_paths` & `learning_path_items` giữ nguyên ràng buộc DB (`item_type`: `REVIEW_MATERIAL` / `PRACTICE_QUIZ`, `priority_order`: `1..N`, `status`: `'TODO'`).
- **Idempotency khi retry job:** Bên trong `pg_advisory_xact_lock('lp:' || student_id || ':' || class_id)`, kiểm tra `SELECT id FROM learning_paths WHERE generated_by_job_id = :job_id LIMIT 1`. Nếu đã tồn tại, tái sử dụng `lp_id` hiện tại thay vì chèn trùng bản ghi.

---

## 12. Teacher Review Compatibility

- Khi `classes.settings.ai_auto_approve = false` (mặc định): `pipeline.py` tạo `learning_paths` với `status = 'DRAFT'` và `published_at = NULL`, chờ giáo viên xem xét, chỉnh sửa hoặc publish/reject qua `LearningPathService.cs`.
- Tuyệt đối **không** xóa hoặc ghi đè các bản ghi `PUBLISHED`, `REJECTED` hoặc `TEACHER_EDITED` đang có của giáo viên khi sinh `DRAFT` mới.
- Chỉ cập nhật `status = 'SUPERSEDED'` cho bản `PUBLISHED` cũ khi lớp bật `ai_auto_approve = true`.

---

## 13. Pipeline Integration

Toàn bộ các bước trên đã tích hợp trực tiếp vào `process_ai_job` tại [pipeline.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/pipeline.py), bảo toàn:
- `TopicMasteryResult`, UC-05 auto-complete (`consecutive_strong_count >= 2`),
- khóa đồng thời `pg_advisory_xact_lock`,
- trạng thái kết thúc `DONE` / `FALLBACK` / `FAILED` / `CANCELLED`,
- dữ liệu `student_topic_mastery` do Phase 2 tạo ra.

---

## 14. Danh sách file tạo mới

- [src/ai-service/app/dag/__init__.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/dag/__init__.py)
- [src/ai-service/app/dag/schemas.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/dag/schemas.py)
- [src/ai-service/app/dag/knowledge_dag.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/dag/knowledge_dag.py)
- [src/ai-service/app/dag/gap_analyzer.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/dag/gap_analyzer.py)
- [src/ai-service/tests/test_dag_root_gaps_phase3.py](file:///E:/nam4/DA-hocmay/src/ai-service/tests/test_dag_root_gaps_phase3.py)
- [src/ai-service/tests/test_gemini_validation_phase3.py](file:///E:/nam4/DA-hocmay/src/ai-service/tests/test_gemini_validation_phase3.py)
- [src/ai-service/tests/test_phase3_integration.py](file:///E:/nam4/DA-hocmay/src/ai-service/tests/test_phase3_integration.py)
- [PHASE_3_REPORT.md](file:///E:/nam4/DA-hocmay/PHASE_3_REPORT.md)

---

## 15. Danh sách file chỉnh sửa

- [src/ai-service/app/config.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/config.py): Bổ sung cấu hình tập trung cho Gemini (`gemini_api_key`, `gemini_model`, `gemini_api_base_url`, `gemini_timeout_seconds`, `gemini_temperature`).
- [src/ai-service/app/anonymizer.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/anonymizer.py): Mở rộng `build_anonymized_input` truyền context DAG & Root Gap Analysis không PII (tương thích ngược).
- [src/ai-service/app/llm_provider.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/llm_provider.py): Bổ sung `LearningRecommendation`, `LearningPathRecommendation`, `GeminiStructuredLlmProvider`, validator tiếng Việt, guard `INSUFFICIENT_DATA`, `build_phase3_fallback_recommendation`, `generate_phase3_recommendations_with_retry`.
- [src/ai-service/app/pipeline.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/pipeline.py): Tích hợp Phase 3.1–3.5, guard skip Gemini khi không có dữ liệu actionable, bảo vệ Teacher Review và idempotency `generated_by_job_id`.

---

## 16. Unit Test Results

- **`tests/test_dag_root_gaps_phase3.py` (6/6 PASSED, unit offline):**
  - `test_dag_valid_multi_prereq_multi_dependent_isolated_and_topo_order` — PASSED
  - `test_dag_isolated_single_node` — PASSED
  - `test_dag_rejects_cycle_self_loop_missing_node_duplicate_and_cross_subject` — PASSED
  - `test_root_and_downstream_gaps_shaky_strong_and_insufficient_data` — PASSED
  - `test_root_gap_converging_strong_and_shaky_prerequisites_and_equal_mastery` — PASSED
  - `test_root_gap_empty_invalid_dag_and_student_subject_isolation` — PASSED
- **`tests/test_gemini_validation_phase3.py` (2/2 PASSED, unit + `httpx.MockTransport`):**
  - `test_gemini_http_provider_success_timeout_rate_limit_and_malformed` — PASSED (HTTP 200, `ReadTimeout`, HTTP 429, JSON hỏng, kiểm tra API key chỉ ở header `x-goog-api-key`)
  - `test_post_validation_guards_fake_topic_wrong_dag_order_english_and_insufficient_data` — PASSED (sai thứ tự DAG, thiếu root gap, topic ID giả, tiếng Anh, `INSUFFICIENT_DATA` khẳng định yếu, extra field, Circuit Breaker)

---

## 17. Integration Test Results

- **`tests/test_phase3_integration.py` (2/2 PASSED, chạy trên PostgreSQL 16.16 + Redis 7 thật, provider LLM dùng `httpx.MockTransport` / `SpyProvider`):**
  - `test_phase3_pg_integration_gemini_dag_order_fake_id_retry_and_teacher_review`: Xác minh đủ các kịch bản 1, 6, 7, 8, 9, 10, 11 (root GAP + downstream GAP + SHAKY + INSUFFICIENT_DATA, Gemini thành công, Gemini trả ngược DAG `tC -> tB -> tA` được sửa về `tA -> tB -> tC`, tạo `DRAFT`, retry job `RUNNING` không sinh duplicate `learning_paths`, bảo vệ bản `PUBLISHED` / `TEACHER_EDITED`, timeout fallback, fake topic ID bị chặn, không rò rỉ PII).
  - `test_phase3_pg_integration_strong_prereq_insufficient_only_and_invalid_dag`: Xác minh đủ các kịch bản 2, 3, 4, 5, 12 (toàn bộ `INSUFFICIENT_DATA` → không gọi Gemini `spy.calls == 0` với `SKIPPED_NO_ACTIONABLE_DATA`; prerequisite `STRONG` → downstream `GAP` trở thành root gap độc lập cùng với nhiều root gap; DAG có cycle `INVALID_CYCLE` qua `load_knowledge_dag_from_db` → chuyển fallback an toàn).

---

## 18. PostgreSQL Verification

- Chạy trực tiếp trên `aiclassroom-postgres` (`PostgreSQL 16.16`, `localhost:5434`, database `aiclassroom`) + `aiclassroom-redis` (`Redis 7`, `localhost:6379`):
  - **5/5 PostgreSQL integration tests PASS** (`3` test Phase 2 `tests/test_pg_audit_phase2.py` + `2` test Phase 3 `tests/test_phase3_integration.py`).
  - Dữ liệu test tạo bằng UUID tách biệt và dọn sạch trong `finally:`; kiểm tra lại số dòng hiện có của database (`subjects=2, classes=80, topics=54, topic_prerequisites=9, student_topic_mastery=6, learning_paths=9, learning_path_items=9, ai_analysis_jobs=28`) hoàn toàn nguyên vẹn.
  - Đã xác nhận constraint `pk_topic_prerequisites`, `learning_paths`, `learning_path_items`, transaction rollback và retry `generated_by_job_id` idempotent không tạo bản ghi trùng.

---

## 19. Gemini Real API Verification

- **Trạng thái:** **`NOT RUN` (không có API key thật trong môi trường).**
- Kiểm tra biến môi trường: `GEMINI_API_KEY` và `LLM_API_KEY` đều rỗng (`HAS_LLM_API_KEY_ENV = False`).
- Do đó, `GeminiStructuredLlmProvider` mới được xác minh về cấu trúc HTTP payload (`systemInstruction`, `generationConfig.responseMimeType`, `responseJsonSchema`, header `x-goog-api-key`) và xử lý phản hồi (200, 429, timeout, malformed JSON) thông qua `httpx.MockTransport`, **chưa** gọi endpoint thật của Google Gemini.

---

## 20. Regression Results

Lệnh chạy sau chỉnh sửa cuối cùng tại `E:\nam4\DA-hocmay\src\ai-service`:
```powershell
Set-Location E:\nam4\DA-hocmay\src\ai-service; pytest -v
```
- **Tổng kết quả:** **`47 passed, 0 failed, 0 skipped` trong `4.47s`** (`1` warning `DeprecationWarning` từ `starlette.testclient` / `pytest_asyncio`):
  - `tests/test_ai_pipeline.py`: **4/4 PASSED**
  - `tests/test_bkt_scoring_phase1.py`: **17/17 PASSED** (Phase 1 nguyên vẹn 100%)
  - `tests/test_bkt_phase2.py`: **13/13 PASSED** (Phase 2 nguyên vẹn 100%)
  - `tests/test_pg_audit_phase2.py`: **3/3 PASSED** (PostgreSQL 16 + Redis 7 Phase 2 nguyên vẹn 100%)
  - `tests/test_dag_root_gaps_phase3.py`: **6/6 PASSED**
  - `tests/test_gemini_validation_phase3.py`: **2/2 PASSED**
  - `tests/test_phase3_integration.py`: **2/2 PASSED**

---

## 21. Acceptance Criteria Matrix

| ID | Tiêu chí | Kết quả | Bằng chứng kiểm chứng |
|---|---|---|---|
| P3-01 | DAG Builder | **PASS** | `tests/test_dag_root_gaps_phase3.py` + `load_knowledge_dag_from_db` trên PostgreSQL 16 |
| P3-02 | DAG Validator | **PASS** | `test_dag_rejects_cycle_self_loop_missing_node_duplicate_and_cross_subject` + `test_phase3_pg_integration_strong_prereq_insufficient_only_and_invalid_dag` |
| P3-03 | BKT Integration | **PASS** | `app/pipeline.py` dùng `BktTopicEvaluation` trực tiếp, không tính lại Mastery |
| P3-04 | Root Gap | **PASS** | `test_root_and_downstream_gaps_shaky_strong_and_insufficient_data` + `test_phase3_pg_integration_gemini_dag_order_fake_id_retry_and_teacher_review` |
| P3-05 | Confidence | **PASS** | `INSUFFICIENT_DATA` tách riêng hoàn toàn khỏi `root_gaps` và chặn khẳng định yếu |
| P3-06 | Gemini Schema | **PASS** *(mock HTTP)* | `LearningPathRecommendation` (`extra="forbid"`) + `GeminiStructuredLlmProvider` qua `httpx.MockTransport` |
| P3-07 | Vietnamese | **PASS** | `validate_vietnamese_recommendation` từ chối tiếng Anh + template fallback tiếng Việt |
| P3-08 | DAG Guard | **PASS** | Chỉnh thứ tự `tC -> tB -> tA` về `tA -> tB -> tC` ở cả unit test & PG integration test |
| P3-09 | Invalid Output | **PASS** | Phát hiện fake topic ID, malformed JSON, extra fields; không ghi topic giả vào DB |
| P3-10 | Fallback | **PASS** | Timeout / 429 / malformed JSON / fake ID chuyển deterministic fallback (`fallback_used=True`) |
| P3-11 | Learning Path | **PASS** | Persist `learning_paths` + `learning_path_items` cá nhân theo `(student_id, class_id)` trên PG 16 |
| P3-12 | Teacher Review | **PASS** | Tạo `DRAFT`, giữ nguyên `PUBLISHED` / `TEACHER_EDITED` |
| P3-13 | Idempotency | **PASS** | Retry cùng `job_id` ở `RUNNING`/`DONE` tái sử dụng `lp_id`, không tạo duplicate |
| P3-14 | Regression | **PASS** | `47 passed, 0 failed, 0 skipped in 4.47s` |
| P3-15 | Scope | **PASS** | Không thêm Phase 4/5, RAG/pgvector, không sửa Backend ASP.NET Core hay Frontend |

---

## 22. Known Limitations

1. **Chưa gọi Google Gemini API thật (`GEMINI_API_KEY` chưa cấu hình):** Mới xác minh HTTP contract và structured output qua `httpx.MockTransport`.
2. **Hạn chế kế thừa từ Phase 2 (Backend/FE/Celery broker):**
   - `AnalyticsService.GetHeatmapAsync` và `TeacherDashboardPage.tsx` chưa lọc `confidence_level >= 0.30` khi hiển thị Heatmap.
   - `ExamService.GradeManualAnswerAsync` chưa tự tạo AI job mới khi regrade câu đã `GRADED`.
   - Ngưỡng `0.8000` giữa AI Service (`>= 0.80`) và Backend/FE (`> 0.80`) chưa đồng nhất.
   - Môi trường host có xung đột `kombu 5.7.0` vs `redis 5.2.0` (`VersionMismatch`) và image Docker `aiclassroom-ai-service` / `aiclassroom-ai-worker` chưa build.
3. **Metadata chủ đề:** Bảng `topics` hiện chưa có cột `description`, nên LLM context chủ yếu dùng tên chủ đề và cấu trúc DAG.

---

## 23. Risks and Recommendations

1. **[High] Cấu hình `GEMINI_API_KEY` & chạy 1 lượt smoke test API thật:** Trước khi nghiệm thu triển khai thực tế, cấu hình `GEMINI_API_KEY` trong `.env` và chạy 1 bài test end-to-end với Google Gemini API thật để xác nhận `responseJsonSchema` hoạt động với model `gemini-2.5-flash` trên endpoint live.
2. **[High] Đồng bộ `src/ai-service/requirements.txt` & build container `ai-service` / `ai-worker`:** Pin tương thích `celery` / `kombu` / `redis` và bổ sung đủ packages (`sqlalchemy`, `pydantic-settings`, `networkx`, `httpx`, `psycopg[binary]`) để chạy Celery worker bất đồng bộ thật.
3. **[Medium] Đồng bộ Backend/FE từ Phase 2:** Lọc `confidence_level >= 0.30` trong Heatmap, enqueue AI job khi regrade câu `GRADED`, và thống nhất ngưỡng `>= 0.80`.
4. **[Low] Bổ sung `description` cho `topics` (nếu cần ở giai đoạn sau):** Giúp Gemini giải thích phong phú hơn mà không cần đọc nội dung học liệu (thuộc Phase 4).

---

## 24. Final Verdict

**`PASS WITH KNOWN LIMITATIONS`**

Toàn bộ kiến trúc Phase 3 (**NetworkX Knowledge DAG + Root Knowledge Gap Analysis + Gemini Structured Output Schema + Post-Validation + Deterministic Vietnamese Fallback + Learning Path Integration**) đã được triển khai đúng phạm vi và chứng minh bằng **`47/47` test `pytest -v` PASS** (bao gồm integration tests trực tiếp trên PostgreSQL 16 + Redis 7). Hạn chế chính còn lại là chưa thực hiện cuộc gọi live tới Google Gemini API do môi trường chưa có API key thật và các vấn đề hạ tầng/liên tầng đã ghi nhận ở Mục 22–23.

---

## 25. Post-Implementation Verification Audit

### 25.1. Audit Scope & Environment
- **Ngày và giờ audit:** `2026-12-08 21:46 +07:00`
- **Tính chất đợt kiểm toán:** Read-only independent audit (không chỉnh sửa source code, không thay đổi package/database/`.env`/Docker images; chỉ cập nhật Mục 25 trong `PHASE_3_REPORT.md`).
- **Môi trường xác minh thực tế:**
  - **PostgreSQL:** `aiclassroom-postgres` (`postgres:16-alpine`, `PostgreSQL 16.16 on x86_64-pc-linux-musl`, `0.0.0.0:5434->5432/tcp`, `Up (healthy)`), database `aiclassroom` (`subjects=2`, `classes=80`, `topics=54`, `topic_prerequisites=9`, `student_topic_mastery=6`, `learning_paths=9`, `learning_path_items=9`, `ai_analysis_jobs=28`).
  - **Redis:** `aiclassroom-redis` (`redis:7-alpine`, `0.0.0.0:6379->6379/tcp`, `Up (healthy)`, `DB 0/1/2` `PING=True`).
  - **Backend API:** `aiclassroom-api` (`da-hocmay-api`, `0.0.0.0:5000->8080/tcp`, `Up (healthy)`).
  - **Docker AI containers (`docker ps -a`, `docker images`, `docker compose ps`):** `aiclassroom-ai-service` và `aiclassroom-ai-worker` **chưa build và chưa chạy** trong Docker.
  - **Python host:** Python `3.10.11`, `pytest 9.2.0`, `celery 5.4.0`, `kombu 5.4.2`, `redis 5.2.0`, `networkx 3.4.2`, `httpx 0.28.1`, `psycopg 3.2.3`, `SQLAlchemy 2.0.58`, `pydantic 2.12.5`, `pydantic-settings 2.8.1` (`pip check`: `No broken requirements found`).
  - **Gemini API Key:** `GEMINI_API_KEY = False`, `LLM_API_KEY = False` (chưa cấu hình).

---

### 25.2. G1 – Knowledge DAG Verification
| Trường | Nội dung |
|---|---|
| **ID** | **G1** |
| **Hạng mục** | Knowledge DAG (`prerequisite_topic_id -> topic_id`, validation, DB loader, topological sort) |
| **Source inspected** | `app/dag/knowledge_dag.py` (`build_knowledge_dag`, `validate_knowledge_dag`, `get_prerequisites`, `get_dependents`, `get_ancestors`, `get_topological_order`, `load_knowledge_dag_from_db`), `app/dag/schemas.py` |
| **Test executed** | `tests/test_dag_root_gaps_phase3.py` (3/3 DAG unit tests) + truy vấn trực tiếp `load_knowledge_dag_from_db` trên cả 2 môn thật trong PostgreSQL 16 (`aiclassroom`) |
| **Evidence** | • Môn `MATH` (`11111111-...-1101`): `VALID`, `nodes=48`, `edges=9`, `issues=0`; môn `CS` (`11111111-...-1102`): `VALID`, `nodes=6`, `edges=0`, `issues=0`.<br>• `validate_knowledge_dag` bắt đủ: `INVALID_NODE_ID`, `INVALID_SELF_LOOP`, `INVALID_MISSING_NODE`, `INVALID_CROSS_SUBJECT`, `INVALID_DUPLICATE_EDGE`, `INVALID_CYCLE` (qua `nx.is_directed_acyclic_graph` & `nx.find_cycle`), không tự xóa/đảo cạnh.<br>• `load_knowledge_dag_from_db` dùng `LEFT JOIN topics` để phát hiện cạnh trỏ sang topic inactive/missing hoặc subject khác thay vì bị `INNER JOIN` che mất.<br>• `nx.lexicographical_topological_sort` cho thứ tự deterministic. |
| **Result** | **PASS** |
| **Risk** | **Low** |
| **Recommendation** | Duy trì bộ kiểm tra hiện có; bổ sung thêm unit test riêng cho trường hợp `load_knowledge_dag_from_db` gặp cạnh trỏ sang topic `is_active = false`. |

---

### 25.3. G2 – Root Knowledge Gap Verification
| Trường | Nội dung |
|---|---|
| **ID** | **G2** |
| **Hạng mục** | Root Knowledge Gap Analysis & tích hợp BKT Phase 2 |
| **Source inspected** | `app/dag/gap_analyzer.py` (`analyze_root_knowledge_gaps`), `app/scoring/bkt_engine.py`, `app/scoring/replay.py` |
| **Test executed** | `tests/test_dag_root_gaps_phase3.py` (3/3 Root Gap tests) + `tests/test_phase3_integration.py` (PostgreSQL 16 thật) |
| **Evidence** | • Dùng trực tiếp `BktTopicEvaluation` & ngưỡng `default_bkt_thresholds()` (`0.50`/`0.80`/`0.30`), không tính lại Mastery/Confidence.<br>• `INSUFFICIENT_DATA` (`confidence < 0.30` hoặc `total_attempts=0`) tách vào `insufficient_data_topics`, không bao giờ thành `GAP` hoặc `weak_prerequisites`.<br>• `DownstreamGap` giữ lại bằng chứng GAP độc lập của chính topic và ghi rõ `weak_prerequisites`.<br>• Topic không có cạnh tiên quyết ghi rõ `"chưa có chủ đề tiên quyết được cấu hình trong DAG"`, không tự khẳng định kiến thức nền tảng.<br>• Cô lập theo `student_id` và `valid_dag_topics` của `subject_id`; từ chối suy diễn đường đi khi DAG `not is_valid` (`INVALID_CYCLE`); `recommended_learning_order` tuân thủ mọi cạnh tiên quyết. |
| **Result** | **PASS** |
| **Risk** | **Low** |
| **Recommendation** | Không cần sửa thuật toán Root Gap; giữ nguyên bất biến. |

---

### 25.4. G3 – Gemini Structured Output Verification
| Trường | Nội dung |
|---|---|
| **ID** | **G3** |
| **Hạng mục** | Gemini Structured Output client, config & REST schema compatibility |
| **Source inspected** | `app/llm_provider.py` (`GeminiStructuredLlmProvider`, `build_gemini_response_schema`, `LearningRecommendation`, `LearningPathRecommendation`, `CircuitBreaker`), `app/config.py`, đối chiếu tài liệu Gemini API REST |
| **Test executed** | `tests/test_gemini_validation_phase3.py` (`httpx.MockTransport` cho HTTP 200 / `ReadTimeout` / HTTP 429 / malformed JSON) + kiểm tra env `GEMINI_API_KEY`/`LLM_API_KEY` |
| **Evidence** | • Key đọc từ env (`config.py`), gửi qua header `x-goog-api-key` (không gắn URL/log), model mặc định `gemini-2.5-flash`, `timeout=20.0`, `extra="forbid"`, retry tối đa 3 lần (`[5s, 30s, 120s]`) + `CircuitBreaker` 5 lỗi -> 300s.<br>• **Live Smoke Test:** **`NOT RUN – GEMINI_API_KEY NOT CONFIGURED`** (`HAS_GEMINI_API_KEY=False`, `HAS_LLM_API_KEY=False`).<br>• **PHÁT HIỆN LỖI SCHEMA TƯƠNG THÍCH REST (HIGH):** `build_gemini_response_schema()` (dòng 136–185) dùng kiểu **UPPERCASE** kiểu OpenAPI (`"OBJECT"`, `"STRING"`, `"ARRAY"`, `"INTEGER"`, `"BOOLEAN"`), nhưng `build_request_payload()` (dòng 303) gắn vào trường **`"responseJsonSchema"`** thay vì **`"responseSchema"`** (Gemini API quy định `responseSchema` dùng UPPERCASE còn `responseJsonSchema` yêu cầu lowercase chuẩn JSON Schema như `"object"`, `"string"`). Lỗi này có thể gây **`400 Bad Request`** khi gọi endpoint Google Gemini thật. |
| **Result** | **PARTIAL** *(Mock HTTP PASS; Live API NOT RUN; có lỗi schema REST với `responseJsonSchema`)* |
| **Risk** | **HIGH** (chặn gọi Google Gemini thật thành công nếu bật `GEMINI_API_KEY`) |
| **Recommendation** | Trước khi bật `GEMINI_API_KEY` hoặc chạy Live Smoke Test, sửa `llm_provider.py` thành `"responseSchema"` (giữ UPPERCASE) hoặc chuẩn hóa schema lowercase cho `"responseJsonSchema"`, rồi chạy 1 Live Smoke Test được người dùng cho phép. |

---

### 25.5. G4 – Post-validation & Security Verification
| Trường | Nội dung |
|---|---|
| **ID** | **G4** |
| **Hạng mục** | Post-validation, chống hallucination, kiểm tra tiếng Việt & lọc PII |
| **Source inspected** | `app/llm_provider.py` (`validate_vietnamese_recommendation`, `_has_natural_vietnamese_prose`, `validate_insufficient_data_rules`, `generate_phase3_recommendations_with_retry`), `app/anonymizer.py` (`strip_pii`, `build_anonymized_input`) |
| **Test executed** | `tests/test_gemini_validation_phase3.py::test_post_validation_guards_fake_topic_wrong_dag_order_english_and_insufficient_data` + `tests/test_phase3_integration.py` |
| **Evidence** | • Từ chối toàn bộ output nếu có `topic_id` giả/ngoài subject (0% lọt); lọc bỏ `material_id`/`practice_set_id` không tồn tại; chặn `extra="forbid"`; chèn `RootGap` bị thiếu và chạy sort topological DAG ở bước sau cùng; chặn khẳng định yếu với `INSUFFICIENT_DATA`; `strip_pii` chạy trước persist.<br>• `student_ref` dùng HMAC-SHA256 (`stu_<12hex>`), không gửi `student_id` gốc, `class_id`, tên, email, SĐT.<br>• **Hạn chế phát hiện ở validator tiếng Việt (MEDIUM):** `_has_natural_vietnamese_prose` (dòng 201) chỉ chặn khi `len(en_stop_hits) >= 3 and len(en_stop_hits) > len(vn_words)` với danh sách 29 từ dừng tiếng Anh; câu pha trộn Anh-Việt có số từ dấu Việt >= số stopword tiếng Anh (ví dụ `"Làm 5 bài tập about the fractions"`) vẫn có thể lọt qua (`false negative`). |
| **Result** | **PARTIAL** *(cơ chế ID/DAG/INSUFFICIENT_DATA/PII đạt; validator tiếng Việt còn false-negative với câu pha trộn)* |
| **Risk** | **Medium** |
| **Recommendation** | Siết chặt `_has_natural_vietnamese_prose` theo tỷ lệ từ có dấu tiếng Việt trên tổng từ ASCII thông thường (bổ sung ở đợt chỉnh sửa AI Service trước Phase 4). |

---

### 25.6. G5 – Fallback Verification
| Trường | Nội dung |
|---|---|
| **ID** | **G5** |
| **Hạng mục** | Deterministic Vietnamese Fallback & điều kiện kích hoạt |
| **Source inspected** | `app/llm_provider.py` (`build_phase3_fallback_recommendation`), `app/pipeline.py` (dòng 316–353) |
| **Test executed** | `tests/test_gemini_validation_phase3.py` + `tests/test_phase3_integration.py` |
| **Evidence** | • Kích hoạt đúng với thiếu key, timeout, HTTP 429, JSON hỏng, sai schema, topic ID giả, sai ngôn ngữ, `INSUFFICIENT_DATA` assertion, `CircuitBreaker` mở, hết quota, và không có dữ liệu actionable.<br>• Fallback trả tiếng Việt chuẩn, `fallback_used=True`, dùng `DIAGNOSTIC_ASSESSMENT` cho `INSUFFICIENT_DATA`, không tự bịa ID.<br>• Không gọi Gemini khi chỉ có `INSUFFICIENT_DATA` (`llm_status="SKIPPED_NO_ACTIONABLE_DATA"`, `spy.calls==0`); chỉ cache Redis khi `source == "AI" and not path_rec.fallback_used`.<br>• **Ghi nhận nhỏ (LOW):** Khi học sinh đạt `STRONG` toàn bộ (`has_actionable_data=False`), `pipeline.py` dòng 328–331 vẫn tạo recommendation `"REINFORCE_SHAKY"` với `fallback_used=True` và đánh dấu job `status="FALLBACK"` dù không có lỗi LLM. |
| **Result** | **PASS** |
| **Risk** | **Low** |
| **Recommendation** | Có thể bổ sung recommendation type `"MAINTENANCE"` / status `"DONE"` cho trường hợp 100% `STRONG` trong đợt cải tiến sau. |

---

### 25.7. G6 – Learning Path Persistence Verification
| Trường | Nội dung |
|---|---|
| **ID** | **G6** |
| **Hạng mục** | Lưu `learning_paths` & `learning_path_items`, Idempotency, Teacher Review & Locks |
| **Source inspected** | `app/pipeline.py` (dòng 95–100, 354–481), đối chiếu `LearningPathConfigurations.cs` & `LearningPathService.cs` |
| **Test executed** | `tests/test_phase3_integration.py` (3/3 tests trên PostgreSQL 16 thật) + `tests/test_pg_audit_phase2.py` (3/3 tests trên PostgreSQL 16 thật) |
| **Evidence** | • Xác nhận lưu đúng `student_id`, `class_id`, `generated_by_job_id`, `fingerprint` (`prompt_version='path-v2-dag'`), `mastery_snapshot`, `result_summary`, `learning_path_items` (`REVIEW_MATERIAL`/`PRACTICE_QUIZ`, `priority_order` `1..N` liên tục).<br>• Retry cùng `job_id` ở `DONE` hoặc `RUNNING` tái sử dụng `existing_lp["id"]`, không tạo duplicate; 2 học sinh khác nhau chạy song song và cùng học sinh có 2 job khác nhau đều cô lập.<br>• `ai_auto_approve=false` tạo `DRAFT` (`published_at=NULL`), bảo toàn nguyên vẹn `PUBLISHED`, `TEACHER_EDITED`, `REJECTED`. Rollback giữa chừng giải phóng sạch cả khóa `bkt:` và `lp:`, không để lại dữ liệu rác (`COUNT(*)=0`).<br>• **Lưu ý (LOW):** Khi bật `ai_auto_approve=true`, câu lệnh `UPDATE learning_paths SET status='SUPERSEDED' ... WHERE status='PUBLISHED'` sẽ thay thế cả bản `PUBLISHED` có `source='TEACHER_EDITED'`. |
| **Result** | **PASS** |
| **Risk** | **Low** |
| **Recommendation** | Xác nhận nghiệp vụ nếu bật `ai_auto_approve=true` có muốn giữ lại bản `PUBLISHED` mang `source='TEACHER_EDITED'` hay không. |

---

### 25.8. G7 – Docker & Celery Worker Verification
| Trường | Nội dung |
|---|---|
| **ID** | **G7** |
| **Hạng mục** | Kiểm tra dependencies, Docker containers & Celery Worker E2E thực tế |
| **Source inspected** | `src/ai-service/Dockerfile`, `src/ai-service/requirements.txt`, `docker-compose.yml`, `app/worker.py`, `app/main.py`, `docker ps -a`, `docker images`, `docker compose ps`, `pip check` |
| **Test executed** | `tests/test_phase3_integration.py::test_phase3_real_celery_worker_e2e_rejected_preserve_and_rollback` (Host Celery `--pool=solo` worker E2E qua Redis DB 1/2 + PostgreSQL 16 thật) + `pip check` |
| **Evidence** | • **Dependency host:** `requirements.txt` hiện tại pin `celery==5.4.0`, `kombu>=5.4.0,<5.5`, `redis==5.2.0`, `psycopg[binary]==3.2.3`, `sqlalchemy>=2.0`, `pydantic>=2.10`, `pydantic-settings>=2.7`, `networkx>=3.4`, `httpx>=0.28`; môi trường host cài `kombu==5.4.2`, `pip check` báo `No broken requirements found`. (Nguyên nhân xung đột trước đây: `kombu 5.7.0` yêu cầu `redis>=6.1.0` xung đột với extra `[redis]` của `celery 5.4.0` là `redis<6.0,>=4.5.2`).<br>• **Host Celery Worker E2E:** Worker `celery -A app.worker.celery_app worker --pool=solo` đăng ký task `ai.analyze_attempt`, nhận job HTTP `202` thực tế từ `POST /internal/jobs/analyze` (không mock `.delay`) qua Redis broker DB 1, chạy pipeline và lưu `student_topic_mastery`, `learning_paths`, `learning_path_items`, `ai_analysis_jobs` vào PostgreSQL 16 thật — **PASS**.<br>• **Docker containers (`ai-service`, `ai-worker`):** **CHƯA BUILD / CHƯA CHẠY** (`docker images` & `docker compose ps` không có 2 service này). Ngoài ra, `docker-compose.yml` dòng 81 & 101 vẫn dùng `DATABASE_URL: "postgresql://..."` (SQLAlchemy mặc định nạp `psycopg2`, không phải `psycopg` v3), sẽ lỗi khi chạy container nếu không đổi sang `postgresql+psycopg://`. |
| **Result** | **PARTIAL** *(Host Celery Worker E2E PASS; Docker container `ai-service`/`ai-worker` NOT RUN và `docker-compose.yml` còn lỗi driver URL)* |
| **Risk** | **HIGH** (chặn chạy dockerized `ai-service` / `ai-worker` nếu không sửa `docker-compose.yml` và build image) |
| **Recommendation** | Cập nhật `DATABASE_URL` trong `docker-compose.yml` (dòng 81, 101) sang `postgresql+psycopg://...`, sau đó xin phép build và smoke-test container `aiclassroom-ai-service` & `aiclassroom-ai-worker`. |

---

### 25.9. G8 – Phase 1–3 Regression Verification
Lệnh chạy read-only trực tiếp tại `E:\nam4\DA-hocmay\src\ai-service`:
```powershell
Set-Location E:\nam4\DA-hocmay\src\ai-service; pytest -v
```
- **Kết quả tổng:** **`48 passed, 0 failed, 0 skipped`** trong **`7.94s`**, `1` warning (`DeprecationWarning` từ `starlette.testclient` / `pytest_asyncio`).
- **So sánh từng file test với baseline 47 tests của `PHASE_3_REPORT.md`:**

| Test file | Baseline báo cáo | Thực tế chạy | Passed / Failed / Skipped | Cấp độ kiểm thử |
|---|---:|---:|---|---|
| `tests/test_ai_pipeline.py` | 4 | 4 | 4 / 0 / 0 | Unit / Mock |
| `tests/test_bkt_scoring_phase1.py` | 17 | 17 | 17 / 0 / 0 | Unit + 1 SQLite |
| `tests/test_bkt_phase2.py` | 13 | 13 | 13 / 0 / 0 | Unit + 1 SQLite + TestClient mock `.delay` |
| `tests/test_pg_audit_phase2.py` | 3 | 3 | 3 / 0 / 0 | Real PostgreSQL 16 + Redis 7 Integration |
| `tests/test_dag_root_gaps_phase3.py` | 6 | 6 | 6 / 0 / 0 | Unit (DAG + Root Gap) |
| `tests/test_gemini_validation_phase3.py` | 2 | 2 | 2 / 0 / 0 | Unit + `httpx.MockTransport` |
| `tests/test_phase3_integration.py` | 2 | 3 | 3 / 0 / 0 | 2 PG 16 Integration + 1 Real Host Celery E2E *(tăng 1 test từ audit trước)* |
| **Tổng** | **47** | **48** | **48 / 0 / 0** | **Result: PASS** *(Live Gemini API & Docker AI containers vẫn `NOT RUN`)* |

---

### 25.10. Phase 2 Inherited Risks R1–R4
| ID | Hạng mục | Source inspected | Tình trạng hiện tại & Evidence | Mức độ | Khuyến nghị xử lý |
|---|---|---|---|---|---|
| **R1** | Heatmap Confidence | `src/api/Modules/Analytics/Application/AnalyticsService.cs` (dòng 114), `src/web/src/pages/TeacherDashboardPage.tsx` (dòng 386–388) | `GetHeatmapAsync` đếm `weak_student_count` bằng `stm.mastery_score < 0.50` thiếu lọc `confidence_level >= 0.30`, và FE truyền confidence giả `t.student_count > 0 ? 1 : 0`, khiến topic chưa học (`P(L0)=0.25, conf=0.0`) bị hiển thị thành `GAP`. | **HIGH** | Sửa Backend/FE ở task riêng (không chặn Phase 4). |
| **R2** | Regrade Trigger | `src/api/Modules/Exam/Application/ExamService.cs` (dòng 757–789) | `GradeManualAnswerAsync` chỉ promote job `WAITING_MANUAL_GRADING -> PENDING`, chỉ ghi audit log `ANSWER_REGRADED` khi câu đã `GRADED`, không tạo job AI mới. | **MEDIUM** | Enqueue job AI mới khi `wasAlreadyGraded == true` ở task Backend riêng (không chặn Phase 4). |
| **R3** | Boundary `0.80` | `app/scoring/bkt_engine.py` (dòng 253–256), `MasteryBadge.tsx` (dòng 8), `LearningPathService.cs` (dòng 93) | AI Service dùng `>= 0.80` (`STRONG`), trong khi FE/Backend dùng `> 0.80` (`SHAKY` tại đúng `0.8000`). | **LOW** | Thống nhất `>= 0.80` ở Backend/FE (để sau Phase 4). |
| **R4** | Celery Runtime | `requirements.txt`, `docker-compose.yml` (dòng 81, 101), `docker ps -a` | Host Python đã hết xung đột (`kombu==5.4.2` + `redis==5.2.0`), Celery E2E PASS; nhưng Docker `ai-service`/`ai-worker` chưa build và `docker-compose.yml` dùng `postgresql://` thay vì `postgresql+psycopg://`. | **HIGH** | Sửa scheme `postgresql+psycopg://` trong `docker-compose.yml` và test chạy container `ai-service`/`ai-worker`. |

---

### 25.11. Scope & Data Integrity Verification
- **Kiểm tra Scope (`Select-String` trên `src/ai-service/app/`):** Không phát hiện bất kỳ mã nguồn nào liên quan đến `pgvector`, `embedding`, `rag`, `chunk`, `pypdf`, `docx`, `ocr`, `auto_tag`, đọc nội dung tài liệu hay tự động phân loại `QuestionTopics`; không chỉnh sửa Backend ASP.NET Core hay Frontend trong audit.
- **Kiểm tra toàn vẹn dữ liệu PostgreSQL:** Số dòng trước và sau toàn bộ audit kiểm thử không đổi (`subjects=2`, `classes=80`, `topics=54`, `topic_prerequisites=9`, `student_topic_mastery=6`, `learning_paths=9`, `learning_path_items=9`, `ai_analysis_jobs=28`). Redis `DB 1` (`3` keys metadata Celery từ worker E2E) & `DB 2` (`3` keys kết quả Celery).

---

### 25.12. Issues Found & Recommendations
1. **[HIGH – Cần sửa trước khi gọi Gemini thật / trước Phase 4]** **Sai cặp trường `responseJsonSchema` vs UPPERCASE types (`app/llm_provider.py` dòng 136–185 & 303):** Đổi sang `"responseSchema"` hoặc xuất lowercase JSON Schema khi dùng `"responseJsonSchema"`, sau đó chạy 1 Live Smoke Test với `GEMINI_API_KEY` thật (khi được phép).
2. **[HIGH – Cần sửa trước khi triển khai Docker]** **`docker-compose.yml` dòng 81 & 101 dùng `postgresql://` không tương thích `psycopg` v3:** Đổi sang `postgresql+psycopg://` và build kiểm chứng container `aiclassroom-ai-service` / `aiclassroom-ai-worker`.
3. **[HIGH – Backend/FE ngoài AI Service]** **R1 Heatmap Confidence (`AnalyticsService.GetHeatmapAsync` & `TeacherDashboardPage.tsx`):** Bổ sung điều kiện `confidence_level >= 0.30` để tránh báo `GAP` giả cho topic chưa đủ dữ liệu.
4. **[MEDIUM – AI Service]** **Validator tiếng Việt (`_has_natural_vietnamese_prose`, dòng 201):** Siết kiểm tra tỷ lệ từ tiếng Việt có dấu trên tổng từ thông thường để chặn triệt để câu pha trộn Anh-Việt.
5. **[MEDIUM – Backend ngoài AI Service]** **R2 Regrade Trigger (`ExamService.GradeManualAnswerAsync`):** Tự động enqueue AI job khi sửa điểm câu đã `GRADED`.
6. **[LOW – Để sau Phase 4]**
   - R3 lệch biên `0.8000` (`>= 0.80` vs `> 0.80`).
   - Nhãn `FALLBACK` / `REINFORCE_SHAKY` khi học sinh đạt 100% `STRONG` (`pipeline.py` dòng 326–331).
   - Chính sách `ai_auto_approve=true` đối với bản `PUBLISHED` mang `source='TEACHER_EDITED'`.

---

### 25.13. Final Audit Verdict

**`PASS WITH KNOWN LIMITATIONS`**

- **Cơ sở kết luận:** Toàn bộ lõi logic Phase 3 (**Knowledge DAG + Root Gap Analysis + Post-validation + Vietnamese Fallback + Learning Path Persistence + Job Idempotency**), tính bất biến của Phase 1–2, PostgreSQL 16 + Redis 7 integration, và **Host Celery Worker E2E** đều đã được xác minh trực tiếp với **`48/48` tests `pytest -v` PASS**.
- **Lý do chưa kết luận `PASS – VERIFIED`:**
  1. **Gemini Live API** chưa được gọi (`NOT RUN` do chưa có `GEMINI_API_KEY`) và phát hiện lỗi cấu hình schema REST (`responseJsonSchema` nhận type UPPERCASE ở `app/llm_provider.py` dòng 303) cần sửa trước khi chạy API thật.
  2. **Docker `aiclassroom-ai-service` / `aiclassroom-ai-worker`** chưa được build/chạy (`NOT RUN` ở cấp container) và `docker-compose.yml` dùng `postgresql://` chưa khớp driver `psycopg` v3.

---

## 26. Post-Audit Remediation

### 26.1. Remediation Scope

Đợt khắc phục sau audit Phase 3 (Post-Audit Remediation) xử lý trực tiếp các tồn đọng kỹ thuật thuộc phạm vi `src/ai-service` và `docker-compose.yml` được chỉ ra tại Mục 25:

- **A1:** Chuẩn hóa Gemini REST `responseJsonSchema` sang JSON Schema lowercase.
- **A2:** Nâng cấp `_has_natural_vietnamese_prose()` chống false negative với thuật ngữ kỹ thuật/ký hiệu toán học và false positive với tiếng Anh / câu pha Anh-Việt.
- **A3:** Xử lý đúng trạng thái toàn bộ topic đạt `STRONG` (không ép `REINFORCE_SHAKY` / `FALLBACK`).
- **A4:** Bảo vệ lộ trình `TEACHER_EDITED` đang `PUBLISHED` trước `ai_auto_approve=true` và ràng buộc `uq_learning_path_published`.
- **D1–D4:** Sửa `DATABASE_URL` (`postgresql+psycopg://`) và cấu hình Redis/healthcheck trong `docker-compose.yml`, build `ai-service` & `ai-worker`, xác minh container runtime và chạy E2E thật qua Docker Celery Worker.
- **Ngoài phạm vi (không thay đổi):** Không sửa Backend ASP.NET Core hay Frontend React (`R1`–`R3` tại Mục 25.10 giữ nguyên); không triển khai Phase 4; không gọi Gemini Live API do không có `GEMINI_API_KEY` / `LLM_API_KEY`.

### 26.2. A1 – Gemini REST Schema Fix

- **Tệp sửa:** `src/ai-service/app/llm_provider.py` (`build_gemini_response_schema`, `GeminiStructuredLlmProvider.build_request_payload`).
- **Thay đổi:**
  - Giữ nguyên key `"responseJsonSchema"` trong `build_request_payload()`.
  - Cập nhật `build_gemini_response_schema()` phát sinh chuẩn JSON Schema lowercase (`"type": "object"|"string"|"array"|"integer"|"boolean"`, `"additionalProperties": False` khớp `extra="forbid"`, bổ sung `"MAINTENANCE"` vào enum `recommendation_type`), giữ nguyên toàn bộ các trường bắt buộc (`topic_id`, `recommendation_type`, `learning_objective`, `explanation`, `recommended_activities`, `estimated_difficulty`, `completion_criteria`, `suggested_assessment`, `estimated_minutes`, `material_ids`, `practice_set_ids`, ...).
- **Xác minh:** Test `test_a1_gemini_request_payload_and_lowercase_json_schema_and_http_400` (`tests/test_gemini_validation_phase3.py`) mô phỏng HTTP 400/429/500/timeout qua `httpx.MockTransport` — **PASS**. Gemini Live API: **`NOT RUN`** (chưa có key).

### 26.3. A2 – Vietnamese Validator Improvement

- **Tệp sửa:** `src/ai-service/app/llm_provider.py` (`_has_natural_vietnamese_prose`, `_TECH_ALLOWLIST`, `_VN_PURE_UNACCENTED`, `_ENGLISH_FUNCTION_WORDS`).
- **Thay đổi:** Bổ sung allowlist thuật ngữ kỹ thuật (`python`, `sql`, `html`, `css`, `bkt`, `dag`, ...), danh sách từ thuần Việt không dấu và từ chức năng tiếng Anh, loại bỏ biểu thức/biến toán học (vd. `x + 2 = 5`) trước khi kiểm tra đa tín hiệu tỷ lệ dấu tiếng Việt và từ tiếng Anh.
- **Xác minh:** Test `test_a2_vietnamese_validator_matrix_and_edge_cases` (`tests/test_gemini_validation_phase3.py`) kiểm tra đầy đủ ma trận case chuẩn, thuật ngữ kỹ thuật, pha Anh-Việt, tiếng Anh thuần và các biên dấu câu/rỗng/không dấu/tên riêng — **PASS**.

### 26.4. A3 – All-STRONG State Handling

- **Tệp sửa:** `src/ai-service/app/llm_provider.py` (`LearningRecommendation`, `build_phase3_fallback_recommendation`, `recommendation_to_ai_path_output`) và `src/ai-service/app/pipeline.py` (`process_ai_job`).
- **Thay đổi:**
  - Thêm `"MAINTENANCE"` vào `LearningRecommendation.recommendation_type`, bổ sung tùy chọn `fallback_used` và `maintenance_only` trong `build_phase3_fallback_recommendation()`.
  - Trong `process_ai_job()`, tách riêng nhánh `all_topics_strong`: gán `llm_status = "SKIPPED_ALL_STRONG"`, `fallback_used = False`, `final_job_status = "DONE"`, `recommendation_types = ["MAINTENANCE", ...]`, không gọi Gemini API; nhánh `INSUFFICIENT_DATA` tiếp tục giữ `SKIPPED_NO_ACTIONABLE_DATA` + `FALLBACK`.
- **Xác minh:** Test `test_a3_all_strong_no_fallback_and_a4_teacher_edited_protection` (`tests/test_phase3_integration.py`) trên PostgreSQL 16 thật — **PASS**.

### 26.5. A4 – TEACHER_EDITED Protection

- **Tệp sửa:** `src/ai-service/app/pipeline.py` (`process_ai_job`).
- **Thay đổi:**
  - Kiểm tra trước xem `(student_id, class_id)` đã có lộ trình `PUBLISHED` với `source = 'TEACHER_EDITED'` hay chưa (`has_teacher_published`).
  - Khi tồn tại bản `PUBLISHED` + `TEACHER_EDITED`, kể cả khi `ai_auto_approve = true`, ép `target_status = "DRAFT"` để không ghi đè công sức giáo viên và không vi phạm partial unique index `uq_learning_path_published`.
  - Lệnh cập nhật `SUPERSEDED` chỉ áp dụng `WHERE ... source <> 'TEACHER_EDITED'`, bảo toàn các bản `DRAFT`/`TEACHER_EDITED`/`REJECTED` hiện có.
- **Xác minh:** Test `test_a3_all_strong_no_fallback_and_a4_teacher_edited_protection` (`tests/test_phase3_integration.py`) trên PostgreSQL 16 thật — **PASS**.

### 26.6. Docker Database Driver Fix

- **Tệp sửa:** `docker-compose.yml` (`ai-service`, `ai-worker`).
- **Thay đổi:**
  - Sửa `DATABASE_URL` từ `postgresql://...` sang `postgresql+psycopg://...` cho cả `ai-service` và `ai-worker`.
  - Bổ sung `REDIS_URL`, `AI_ANON_SALT`, `GEMINI_API_KEY`, `LLM_API_KEY`, `GEMINI_MODEL` và `healthcheck` cho `ai-service` sử dụng Python `urllib` gọi `/health`.

### 26.7. Docker Build Verification

- Thực thi `docker compose build ai-service ai-worker`.
- Cả 2 image build thành công: `da-hocmay-ai-service:latest` (`370MB`), `da-hocmay-ai-worker:latest` (`370MB`).

### 26.8. Docker Runtime Verification

- Khởi chạy bằng `docker compose up -d --no-deps ai-service ai-worker`.
- Container `aiclassroom-ai-service` ở trạng thái `Up (healthy)` (`0.0.0.0:8000->8000/tcp`); container `aiclassroom-ai-worker` ở trạng thái `Up`, đăng ký task `ai.analyze_attempt` và kết nối `redis://:**@redis:6379/1`.
- Smoke check trong container `aiclassroom-ai-worker`: `WORKER_PG_OK: aiclassroom`, `WORKER_REDIS_PING: True`.

### 26.9. Celery Worker E2E

- Bổ sung và chạy test `test_docker_container_e2e_api_redis_worker_postgres` (`tests/test_phase3_integration.py`) không mock `.delay()`.
- Luồng thật: HTTP `POST http://localhost:8000/internal/jobs/analyze` (`202 Accepted`) → Redis DB 1 broker → Docker worker `aiclassroom-ai-worker` (`ForkPoolWorker-2`, `Task ai.analyze_attempt[...] succeeded` với `student_ref=stu_...` ẩn danh) → ghi dữ liệu thật xuống PostgreSQL 16 (`student_topic_mastery`, `learning_paths`, `learning_path_items`, `ai_analysis_jobs`) và dọn sạch bản ghi test sau khi kiểm tra.
- **Kết quả:** **PASS**.

### 26.10. Regression Test Results

- Lệnh kiểm thử toàn bộ suite tại `src/ai-service`: `pytest -v`.
- **Kết quả:** **`52 passed, 0 failed, 0 skipped`**:
  - `tests/test_ai_pipeline.py`: 4 passed
  - `tests/test_bkt_phase2.py`: 13 passed
  - `tests/test_bkt_scoring_phase1.py`: 17 passed
  - `tests/test_dag_root_gaps_phase3.py`: 6 passed
  - `tests/test_gemini_validation_phase3.py`: 4 passed
  - `tests/test_pg_audit_phase2.py`: 3 passed
  - `tests/test_phase3_integration.py`: 5 passed
- Dữ liệu gốc PostgreSQL được giữ nguyên sau test.

### 26.11. Files Changed

- `docker-compose.yml`
- `src/ai-service/app/llm_provider.py`
- `src/ai-service/app/pipeline.py`
- `src/ai-service/tests/test_gemini_validation_phase3.py`
- `src/ai-service/tests/test_phase3_integration.py`
- `PHASE_3_REPORT.md` (bổ sung Mục 26)

### 26.12. Remaining Limitations

1. **Gemini Live API (`NOT RUN`):** Chưa thực thi gọi API thật do không có `GEMINI_API_KEY` / `LLM_API_KEY`; phần Gemini mới được xác minh ở mức payload schema và HTTP mock (`httpx.MockTransport`).
2. **Backend ASP.NET Core / Frontend React (`R1`–`R3` tại Mục 25.10):** Giữ nguyên ngoài phạm vi đợt khắc phục này theo đúng rule dự án.

### 26.13. Final Remediation Verdict

**`PASS WITH KNOWN LIMITATIONS`**

- Toàn bộ 8 hạng mục khắc phục trong phạm vi (`A1`–`A4`, `D1`–`D4`) đã được sửa và kiểm chứng thành công trên PostgreSQL 16, Redis 7 và Docker containers (`ai-service`, `ai-worker`) với **`52/52` tests `pytest -v` PASS**.
- Chưa kết luận `PASS – VERIFIED` hoàn toàn vì **Gemini Live API** vẫn `NOT RUN` (chưa có API key) và các hạng mục tương thích Backend/Frontend (`R1`–`R3`) chưa nằm trong phạm vi sửa đổi lần này.

