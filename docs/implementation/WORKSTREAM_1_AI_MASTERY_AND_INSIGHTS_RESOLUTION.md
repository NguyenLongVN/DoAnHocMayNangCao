# BÁO CÁO PHÂN TÍCH VẤN ĐỀ & GIẢI PHÁP — WORKSTREAM 1
## Khép kín luồng AI BKT Mastery từ Bài tập & Lưu/Hiển thị Nhận xét Điểm mạnh/Điểm yếu + Phân nhóm `ADD` / `REINFORCE`

**Dự án:** SmartClass — Nền tảng Lớp học Trực tuyến Tích hợp AI Cá nhân hóa Lộ trình Học tập  
**Nhánh phát triển:** `feat/ai-mastery-and-learning-path-insights`  
**Ngày hoàn thành:** `2026-12-28`  
**Tham chiếu SRS/SDD:** `Bao_cao_de_xuat_2_da_cap_nhat.docx` (`UC-04`, `UC-05`, `UC-15`, `FR-AI-01..06`, `FR-ASSIGN-03`, `BR-AI-01`)

---

## 1. VẤN ĐỀ GỐC LÀ GÌ?

Qua đối chiếu kế hoạch thiết kế hệ thống (SRS/SDD v1.0) với mã nguồn thực tế, phát hiện **2 lỗ hổng nghiệp vụ lớn** làm đứt gãy vòng khép kín của phân hệ AI cá nhân hóa lộ trình học tập:

### Vấn đề 1A — Điểm bài tập có gắn chủ đề bị AI bỏ qua khi tính Mastery
- **Biểu hiện:** Khi giáo viên giao bài tập có gắn chủ đề (`assignment_topics` hoặc `assignment_questions.topic_id`) và chấm điểm cho học sinh, Backend có tạo bản ghi `ai_analysis_jobs` gửi sang AI Service, nhưng mức độ nắm vững kiến thức (`student_topic_mastery`) của học sinh **không thay đổi theo kết quả bài tập**.
- **Nguyên nhân gốc trong code:**
  1. Tại `src/ai-service/app/scoring/normalizer.py` (`load_and_normalize_exam_observations`), AI Service **chỉ truy vấn dữ liệu bài kiểm tra** (`attempt_answers` + `attempt_question_snapshots` + `quiz_attempts`), hoàn toàn không đọc bảng `submissions`, `assignment_topics`, `submission_answers`, và `assignment_questions`.
  2. Tại `src/ai-service/app/scoring/replay.py`, hàm `replay_student_class_from_db` chỉ gọi `load_and_normalize_exam_observations`.
  3. Tại `src/api/Modules/Classroom/Application/AssignmentWorkflowService.cs` (`SubmitQuestionAnswersAsync` & `GradeSubmissionAnswersAsync`), Backend chỉ kiểm tra `db.AssignmentTopics.AnyAsync(...)` và chặn thêm điều kiện `submission.GradesPublished` — dẫn đến các bài tập dạng câu hỏi chỉ gắn chủ đề ở từng câu (`assignment_questions.topic_id`) hoặc đặt chế độ công bố điểm `MANUAL` không hề kích hoạt job AI.

### Vấn đề 1B — AI sinh `strengths`, `weaknesses` và phân loại `ADD`/`REINFORCE` nhưng bị mất khi lưu DB
- **Biểu hiện:**
  - Trên trang lộ trình học sinh (`StudentLearningPathPage.tsx`), dù giao diện đã thiết kế sẵn khung hiển thị **Điểm mạnh nổi bật** và **Chủ đề cần ưu tiên bổ sung**, nhưng 2 khung này **luôn trống**.
  - Các chặng trong lộ trình chỉ nhóm theo loại hành động (`Ôn tập học liệu`, `Luyện tập trắc nghiệm`) thay vì nhóm sư phạm theo mức độ hổng kiến thức (**Kiến thức cần bổ sung `ADD` — GAP** vs **Kiến thức cần củng cố `REINFORCE` — SHAKY**) như yêu cầu `FR-AI-06` và `UC-05`.
- **Nguyên nhân gốc trong code:**
  1. Tại `src/ai-service/app/pipeline.py`, sau khi Gemini hoặc Rule-Based Fallback sinh đầy đủ `AiPathOutputSchema` (`summary`, `strengths`, `weaknesses`, `path[].type`), câu lệnh `INSERT INTO learning_paths` **chỉ ghi chuỗi `path_schema.summary` vào cột `goal_summary`**, bỏ rơi hoàn toàn `strengths`, `weaknesses`, và loại chặng `ADD`/`REINFORCE`.
  2. Phía Backend (`LearningPathService.cs`) khi giáo viên chỉnh sửa tóm tắt lộ trình sẽ ghi đè thẳng chuỗi vào `goal_summary` và chưa trả về trường phân nhóm sư phạm `pedagogicalGroup` cho từng chặng.
  3. Phía Frontend (`TeacherLearningPathsPage.tsx`) hiển thị trực tiếp `lp.goalSummary` nên nếu lưu JSON có cấu trúc mà không giải mã sẽ bị lộ chuỗi JSON thô trên giao diện giáo viên.

---

## 2. GIẢI PHÁP ĐÃ TRIỂN KHAI

Toàn bộ giải pháp được thiết kế theo nguyên tắc **không phá vỡ DB schema hiện có**, **không thay đổi BKT Production Baseline** (`P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03, CORRECT_THRESHOLD=0.70`), và giữ nguyên tính idempotent của Full Replay.

```text
Bài kiểm tra (attempt_answers)  ─┐
Bài tập câu hỏi (submission_answers + assignment_questions) ─┼─► normalizer.py (gộp theo trục thời gian, tính delta_days)
Bài tập file/tự luận (submissions + assignment_topics)      ─┘           │
                                                                         ▼
                                                       BKT + Forget Full Replay (replay.py)
                                                                         │
                                                                         ▼
                                           pipeline.py lưu goal_summary JSON có cấu trúc:
                                           { summary, strengths, weaknesses, step_groups }
                                                                         │
                                                                         ▼
                           LearningPathService.cs bảo toàn insights khi GV sửa & trả pedagogicalGroup
                                                                         │
                                                                         ▼
                  StudentLearningPathPage & TeacherLearningPathsPage hiển thị sạch Điểm mạnh/Điểm yếu
                                   và tách rõ 2 nhóm: Cần bổ sung (ADD) / Cần củng cố (REINFORCE)
```

### 2.1. Tầng AI Service (Python — `src/ai-service`)
1. **Đọc & chuẩn hóa bài tập đã chấm (`app/scoring/normalizer.py`):**
   - Bổ sung `_load_assignment_raw_records` hỗ trợ đầy đủ cả 2 luồng bài tập:
     - **Bài tập dạng câu hỏi:** Lấy phiên bản nộp mới nhất hợp lệ (`DISTINCT ON (s.assignment_id) ... ORDER BY s.version DESC`, loại bỏ `DRAFT` và `REJECTED`), đọc các câu trả lời đã chấm (`grading_status IN ('AUTO_GRADED', 'GRADED')`, `awarded_points IS NOT NULL`), ưu tiên `assignment_questions.topic_id` và dự phòng `assignment_topics`. Tiền tố `source_id = "subans:{id}"`.
     - **Bài tập nộp file/tự luận đơn giản:** Lấy phiên bản mới nhất có `status = 'GRADED'`, `score IS NOT NULL` và không có `submission_answers` (tránh nhân đôi quan sát), chọn đúng **1 chủ đề chính** có trọng số lớn nhất từ `assignment_topics` (tuân thủ `BR-AI-01`). Tiền tố `source_id = "sub:{id}"`.
   - Thêm `load_and_normalize_student_class_observations` gộp quan sát bài thi + bài tập để tính `delta_days` chính xác trên cùng một trục thời gian.
2. **Tích hợp vào Full Replay (`app/scoring/replay.py`, `app/scoring/__init__.py`):**
   - Chuyển `replay_student_class_from_db` sang gọi `load_and_normalize_student_class_observations`, đảm bảo chạy lại nhiều lần luôn cho cùng kết quả Mastery/Confidence/Trend.
3. **Lưu nhận xét có cấu trúc (`app/pipeline.py`):**
   - Thêm `build_structured_goal_summary(path_schema, topic_names)` lưu JSON UTF-8 vào `learning_paths.goal_summary`:
     - `summary`: tóm tắt tổng quan.
     - `strengths`: danh sách điểm mạnh.
     - `weaknesses`: danh sách đối tượng `{ topic_id, topic_name, explanation, common_mistakes }`.
     - `step_groups`: ánh xạ `{ topic_id: "ADD" | "REINFORCE" }` lấy trực tiếp từ kết quả DAG/LLM/Fallback.

### 2.2. Tầng Backend Core (.NET 8 — `src/api`)
1. **Kích hoạt AI đầy đủ cho bài tập câu hỏi (`Modules/Classroom/Application/AssignmentWorkflowService.cs`):**
   - Thêm `HasAssignmentTopicMappingAsync` kiểm tra cả `assignment_topics` lẫn `assignment_questions.topic_id`.
   - Kích hoạt `ai_analysis_jobs` (`PENDING`) + Hangfire durable enqueue sau commit ở cả `SubmitQuestionAnswersAsync` (chấm tự động xong) lẫn `GradeSubmissionAnswersAsync` (chấm tay xong), không bỏ sót khi chính sách công bố điểm là `MANUAL`.
2. **Bảo toàn nhận xét AI & trả phân nhóm lộ trình (`Modules/LearningPath/Application/LearningPathService.cs`):**
   - Thêm `MergeGoalSummaryPreservingInsights`: khi giáo viên sửa tóm tắt lộ trình bằng văn bản thuần, hệ thống cập nhật trường `summary` bên trong JSON và giữ nguyên `strengths`, `weaknesses`, `step_groups`.
   - Thêm `ParseStepGroups` & `ResolvePedagogicalGroup`: trả thêm trường `pedagogicalGroup` (`ADD` | `REINFORCE`) cho từng chặng trên cả API học sinh (`/my-learning-path`) và API giáo viên (`/learning-paths`), có cơ chế dự phòng theo BKT Mastery (`GAP` → `ADD`) cho dữ liệu cũ.

### 2.3. Tầng Frontend (React/TypeScript — `src/web`)
1. **Bộ giải mã dùng chung (`src/lib/learningPathSummary.ts`):**
   - Hỗ trợ đồng thời JSON có cấu trúc mới và văn bản thuần cũ (`plain text`), chuẩn hóa cả `weaknesses` dạng chuỗi lẫn dạng đối tượng có tên chủ đề và lỗi thường gặp.
2. **Màn hình Học sinh (`src/pages/StudentLearningPathPage.tsx`):**
   - Hiển thị đầy đủ **Điểm mạnh nổi bật**, **Chủ đề cần ưu tiên bổ sung** (kèm tên chủ đề + lỗi thường gặp).
   - Tách danh sách chặng lộ trình thành 2 nhóm sư phạm rõ ràng: **«Kiến thức cần bổ sung» (`ADD`)** và **«Kiến thức cần củng cố» (`REINFORCE`)**, giữ nguyên nhãn loại hoạt động (`Ôn tập học liệu`, `Luyện tập trắc nghiệm`).
3. **Màn hình Giáo viên (`src/pages/TeacherLearningPathsPage.tsx`):**
   - Giải mã `goalSummary` sạch sẽ (tuyệt đối không lộ chuỗi JSON thô), hiển thị thêm khung Điểm mạnh/Điểm yếu và badge `Cần bổ sung` / `Cần củng cố` trên từng chặng nháp; đưa văn bản tóm tắt thuần vào modal chỉnh sửa.

---

## 3. LỊCH SỬ CÁC COMMIT ĐÃ TÁCH RIÊNG TRÊN NHÁNH

| STT | Commit | Nội dung |
|---:|---|---|
| 1 | `2011b0f` | `feat(ai-service): bổ sung đọc bài tập đã chấm vào bộ chuẩn hóa BKT` |
| 2 | `2e15162` | `feat(ai-service): tích hợp bài tập đã chấm vào BKT Full Replay và bổ sung kiểm thử` |
| 3 | `583174f` | `feat(api/classroom): kích hoạt phân tích AI khi bài tập câu hỏi gắn chủ đề chấm xong` |
| 4 | `eb5fd81` | `feat(ai-service): lưu điểm mạnh, điểm yếu và phân nhóm ADD/REINFORCE vào lộ trình` |
| 5 | `7c7b424` | `feat(api/learning-path): bảo toàn nhận xét AI khi sửa và trả phân nhóm ADD/REINFORCE` |
| 6 | `8a5ae96` | `feat(web/learning-path): hiển thị điểm mạnh, điểm yếu và phân nhóm ADD/REINFORCE trên giao diện` |
| 7 | `4bb6397` | `test(web/learning-path): bổ sung kiểm thử hiển thị nhận xét AI và phân nhóm lộ trình` |
| 8 | *(commit này)* | `docs: bổ sung báo cáo phân tích và giải pháp cho luồng BKT bài tập và nhận xét AI` |

---

## 4. KẾT QUẢ KIỂM THỬ XÁC MINH TOÀN HỆ THỐNG

| Hạng mục kiểm thử | Phạm vi & Phương pháp | Kết quả |
|---|---|---|
| **AI Service — BKT Bài tập** | `tests/test_assignment_bkt_observations.py` trên PostgreSQL thực tế (bài tập tự luận + câu hỏi, version mới nhất, bỏ `DRAFT`/`REJECTED`, idempotent) + dữ liệu mẫu lớp Tin học 11 (`exam=18, assign=2 → combined=20, issues=0`) | **PASS** |
| **AI Service — Nhận xét & Phân nhóm** | `tests/test_learning_path_insights.py` trên PostgreSQL thực tế (`strengths`, `weaknesses`, `step_groups` `ADD`/`REINFORCE`, 0 rò rỉ PII) | **PASS** |
| **Backend (.NET 8.0)** | Toàn bộ bộ `Api.IntegrationTests` (gồm 2 file test mới `AssignmentAiTriggerTests.cs` & `LearningPathInsightsTests.cs`) trong container `mcr.microsoft.com/dotnet/sdk:8.0` | **PASS (`91/91` passed, `0` failed, `0` skipped)** |
| **Frontend (TypeScript + Vitest + Build)** | `npx tsc -b`, toàn bộ bộ kiểm thử `vitest` (gồm `learningPathInsights.test.tsx`), và `npm run build` | **PASS (`0` TS errors, toàn bộ Vitest PASS, build `4.20s`)** |
| **Docker Local Stack** | Rebuild `api`, `ai-service`, `ai-worker` và kiểm tra `GET /health` trên cổng `5000` & `8000` | **PASS (`Healthy` / `ok`)** |
| **BKT Production Baseline** | `git diff main -- src/ai-service/app/config.py` | **PASS (`0` bytes thay đổi)** |
