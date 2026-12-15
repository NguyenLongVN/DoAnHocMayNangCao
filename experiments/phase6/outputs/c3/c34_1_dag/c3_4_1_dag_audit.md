# CHECKPOINT C3.4.1 – READ-ONLY DAG ROOT GAP & GRAPH VALIDATION AUDIT

**Thời điểm audit:** `2026-12-09`  
**Chế độ:** READ-ONLY AUDIT  
**Các tệp mã nguồn đã đọc trực tiếp:**
- `src/ai-service/app/dag/schemas.py`
- `src/ai-service/app/dag/knowledge_dag.py`
- `src/ai-service/app/dag/gap_analyzer.py`
- `src/ai-service/app/llm_provider.py`
- `src/api/Modules/QuestionBank/Application/QuestionBankService.cs`

---

## 1. Cấu trúc và chiều cạnh của Knowledge DAG (`knowledge_dag.py`)
- **Chiều cạnh:** `prerequisite_topic_id -> topic_id` (tiên quyết trỏ tới chủ đề phụ thuộc).
- **Load từ DB (`load_knowledge_dag_from_db`, dòng 317–376):**
  - Lấy toàn bộ `topics WHERE subject_id = :subject_id AND is_active = true`.
  - Lấy toàn bộ `topic_prerequisites` có `t.subject_id = :subject_id OR p.subject_id = :subject_id` để không che giấu cạnh xuyên môn hoặc trỏ vào node không hoạt động / không tồn tại.
- **Thứ tự kiểm tra hợp lệ (`validate_knowledge_dag`, dòng 120–290):**
  - Tạo cảnh báo theo các mã: `INVALID_CYCLE` > `INVALID_SELF_LOOP` > `INVALID_CROSS_SUBJECT` > `INVALID_MISSING_NODE` (bao gồm cả node `is_active = false` hoặc ID rỗng) > `INVALID_DUPLICATE_EDGE` > `EMPTY` > `VALID`.
  - `is_valid = (status in ("VALID", "EMPTY") and not issues)`. Khi `not is_valid`, `topological_order = []`.
  - Khi hợp lệ và có node, sử dụng `nx.lexicographical_topological_sort(dag.graph)` nên **deterministic 100%**.
- **Lớp Backend (`QuestionBankService.AddPrerequisiteAsync`, dòng 176–209):**
  - Postgres dùng check constraints (self-loop) và trigger `trg_prevent_topic_prereq_cycle` (cycle/cross-subject) ném `SqlState = 23514 (CheckViolation)`, được C# chuyển thành `422 BusinessRuleException (CyclicPrerequisite)`.
  - Trùng cạnh (`SqlState = 23505`) chưa được bắt nên trả `500` (đã ghi nhận `F-07`).

---

## 2. Ngữ nghĩa Root Gap & Downstream Gap (`gap_analyzer.py`)
- **Lọc theo học sinh & DAG (`dòng 68–76`):** Chỉ giữ `ev.student_id == student_id` và `ev.topic_id in valid_dag_topics`.
- **Phân ngưỡng tin cậy (`dòng 105–114`):**
  - Chỉ khi `confidence_level >= min_confidence (0.30)` và `classification != "INSUFFICIENT_DATA"` thì topic mới vào `confirmed_gap_ids` (`GAP`), `confirmed_shaky_ids` (`SHAKY`) hoặc `strong_topics` (`STRONG`).
  - Topic có `confidence < 0.30` hoặc `0` lần làm bài đưa vào `insufficient_data_topics` — **không bao giờ** bị coi là `GAP` hoặc tiên quyết yếu.
- **Định nghĩa Root Gap vs Downstream Gap (`dòng 183–195`):**
  - Với mỗi topic `tid` trong `confirmed_gap_ids`, kiểm tra `ancs = get_ancestors(dag, tid)`:
    - Nếu không có ancestor nào thuộc `confirmed_gap_ids` (kể cả khi ancestor là `STRONG`, `SHAKY`, hay `INSUFFICIENT_DATA`) -> **`root_gaps`**.
    - Nếu có ít nhất 1 ancestor thuộc `confirmed_gap_ids` -> **`downstream_gaps`** (giữ nguyên bằng chứng GAP độc lập, lưu `weak_prerequisites` và `shortest_path`).
- **Thứ tự học khuyến nghị (`dòng 280–301`):**
  - Sắp xếp toàn đồ thị bằng `nx.lexicographical_topological_sort(dag.graph, key=_priority_key)` với tier ưu tiên: `0 = root_gap`, `1 = downstream_gap`, `2 = shaky`, `3 = khác`, rồi `(mastery_score, topic_id)`, sau đó lọc giữ `confirmed_gap_ids | confirmed_shaky_ids`. Nhờ dùng `lexicographical_topological_sort`, mọi cạnh tiên quyết `prereq -> dependent` được bảo toàn tuyệt đối.
- **Xử lý khi DAG không hợp lệ (`dòng 139–178`):** Không suy diễn quan hệ nhân quả tiên quyết, chuyển toàn bộ `confirmed_gap_ids` vào `root_gaps` (`affected_topics = []`) và tiếp tục trả `RootGapAnalysis` an toàn.

---

## 3. Gemini Post-Validation & Rule-Based Fallback (`llm_provider.py`)
- **`generate_phase3_recommendations_with_retry` (`dòng 916–1056`):**
  1. Kiểm tra schema Pydantic `LearningPathRecommendation` (`extra="forbid"`).
  2. Từ chối nếu có `topic_id` ngoài `valid_topic_ids` (`ValueError` -> retry hoặc fallback); lọc `material_ids`/`practice_set_ids` ngoài whitelist.
  3. Kiểm tra tiếng Việt tự nhiên (`validate_vietnamese_recommendation`) và cấm gán yếu cho `INSUFFICIENT_DATA` (`validate_insufficient_data_rules`).
  4. **Chèn bổ sung `root_gaps` bị LLM bỏ sót** (`INJECTED_ROOT_GAP:{rg}`).
  5. **Sắp xếp cưỡng bức lại theo `topo_order`** (`DAG_ORDER_CORRECTED`), Gemini không thể đảo ngược thứ tự tiên quyết.
  6. Che PII (`strip_pii`), cập nhật `CircuitBreaker`.
- **`build_phase3_fallback_recommendation` (`dòng 600–771`):** Sinh lộ trình tiếng Việt hợp lệ trực tiếp từ `topo_order` / `recommended_learning_order` khi thiếu `GEMINI_API_KEY` (`provider is None`), hết quota, hoặc breaker mở; chỉ dùng `topic_id` hợp lệ từ DAG.
