# FRONTEND USER-FRIENDLY DISPLAY & LOCALIZATION REPORT

**Dự án:** SmartClass (Smart Classroom / AI Education Platform)  
**Workspace:** `E:\nam4\DA-hocmay`  
**Ngày hoàn thành:** 2026-12-15  

---

## 1. Tổng quan kết quả

Đã rà soát toàn bộ Frontend (`src/web/src/`), xây dựng lớp mapping hiển thị và xử lý lỗi tập trung bằng tiếng Việt tại [`displayLabels.ts`](file:///e:/nam4/DA-hocmay/src/web/src/lib/displayLabels.ts), chuẩn hóa thông báo lỗi tại [`api-client.ts`](file:///e:/nam4/DA-hocmay/src/web/src/lib/api-client.ts), và thay thế các UUID cắt ngắn, enum thô, mã lỗi kỹ thuật và thuật ngữ AI tiếng Anh trên tất cả các màn hình người dùng cuối (Giáo viên, Học sinh, Quản trị viên).

- **TypeScript (`tsc -b`):** PASS (`0` lỗi).
- **Frontend Unit Tests (`vitest run --run`):** **9/9 files, 25/25 tests PASS** (gồm 3 unit tests mới trong [`displayLabels.test.ts`](file:///e:/nam4/DA-hocmay/src/web/src/test/displayLabels.test.ts)).
- **Production Build (`vite build`):** PASS (`5.97s`).
- **Browser Verification (Chrome):** PASS trên cả 3 vai trò Admin, Student, Teacher (`0` `pageErrors`, `0` `http5xx`).

---

## 2. Danh sách màn hình đã kiểm tra

- Đăng nhập & Tài khoản bị khóa (`LoginPage`, `LockedAccountPage`, `ProfilePage`)
- Quản trị viên (`AdminPage` — quản lý người dùng & nhật ký quản trị)
- Lớp học & Chi tiết lớp (`ClassesPage`, `ClassDetailPage`, `MaterialsTab`)
- Ngân hàng câu hỏi, Chủ đề & Tiên quyết (`QuestionBankPage`)
- Tạo & Quản lý bài kiểm tra, Chấm tự luận (`QuizBuilderPage`, `ManualGradingPanel`)
- Phòng thi & Kết quả bài thi (`ExamAttemptPage`, `ExamTopBar`, `AttemptResultPage`)
- Phân tích lớp học & Giám sát vi phạm (`TeacherDashboardPage`)
- Duyệt lộ trình AI & Lộ trình học tập cá nhân (`TeacherLearningPathsPage`, `StudentLearningPathPage`, `MasteryBadge`)

---

## 3. Danh sách key kỹ thuật / UUID / Enum phát hiện

1. **UUID kỹ thuật hiển thị trực tiếp:**
   - `TeacherLearningPathsPage.tsx`: `Học sinh: {lp.studentId.slice(0, 8)}…`
   - `StudentLearningPathPage.tsx`: `Topic: {item.topic_id.slice(0, 8)}…` và `Topic: {m.topicId.slice(0, 8)}…`
   - `ManualGradingPanel.tsx`: `Attempt: {item.attempt_id.slice(0, 8)}…`
   - `AdminPage.tsx`: `{a.targetType}: {a.targetId ?? '—'}` và raw JSON `{a.metadata}`
2. **Enum & mã trạng thái thô:**
   - `DRAFT`, `PUBLISHED`, `REJECTED`, `SUPERSEDED`, `CLOSED`, `TODO`, `IN_PROGRESS`, `COMPLETED`, `GRADED`, `NEEDS_GRADING`, `ACTIVE`, `LOCKED`, `TEACHER`, `STUDENT`, `ADMIN`, `SINGLE`, `MULTI`, `SHORT`, `FILE`, `CLEAN`, `VOID`.
3. **Thuật ngữ AI & mã kỹ thuật:**
   - `Mastery`, `PHÒNG THI LOCKDOWN`, `Chấm câu tự luận (UC-20)`, `Tạo đề kiểm tra (DRAFT)`, `Thêm cạnh tiên quyết (DAG)`, `(AFTER_CLOSE)`, `(NEVER)`, ``403 ACCOUNT_LOCKED``, `m.confidenceLevel.toFixed(2)`.

---

## 4. Nội dung trước và sau khi sửa

| Vị trí | Trước khi sửa | Sau khi sửa |
|---|---|---|
| `TeacherLearningPathsPage.tsx` | `Học sinh: {lp.studentId.slice(0, 8)}…` / `DRAFT` / `PUBLISHED` | Tên/email học sinh từ `/api/v1/classes/{id}/members` / `Bản nháp` / `Đã xuất bản` |
| `StudentLearningPathPage.tsx` | `Topic: {topic_id.slice(0, 8)}…` / `TODO` / `Tiến độ Mastery` / `0.85` | Tên chủ đề từ `/api/v1/topics` / `Chưa bắt đầu` / `Tiến độ nắm vững kiến thức` / `85%` (kèm tooltip) |
| `ManualGradingPanel.tsx` | `Attempt: {attempt_id.slice(0, 8)}…` / `NEEDS_GRADING` | `Bài tự luận câu #{position}` / `Chờ chấm điểm` |
| `QuizBuilderPage.tsx` | `Chấm câu tự luận (UC-20)` / `Tạo đề kiểm tra (DRAFT)` / `SINGLE` | `Chấm câu tự luận` / `Tạo đề kiểm tra nháp` / `Trắc nghiệm 1 đáp án` |
| `QuestionBankPage.tsx` | `Thêm cạnh tiên quyết (DAG)` / `SINGLE (1 đáp án đúng)` | `Thiết lập kiến thức cần học trước` / `Trắc nghiệm 1 đáp án` |
| `ExamTopBar.tsx` & `ExamAttemptPage.tsx` | `PHÒNG THI LOCKDOWN` / `SINGLE` | `PHÒNG THI GIÁM SÁT` / `Trắc nghiệm 1 đáp án` |
| `AttemptResultPage.tsx` | `(AFTER_CLOSE)` / `(NEVER)` / `SINGLE` | Tiếng Việt tự nhiên không kèm mã enum |
| `AdminPage.tsx` | `ADMIN` / `USER_LOCKED` / `targetId` UUID / raw JSON | `Quản trị viên` / `Khóa tài khoản` / `Tài khoản người dùng` / `Đã ghi nhận thay đổi hệ thống` |
| `TeacherDashboardPage.tsx` | `Mastery trung bình` / `Mastery trung vị` / `{r.status}` | `Mức độ nắm vững trung bình` (kèm tooltip) / `Đã nộp bài` |
| `LockedAccountPage.tsx` | ``(`403 ACCOUNT_LOCKED`)`` | Đã loại bỏ mã lỗi kỹ thuật khỏi thông báo |
| `api-client.ts` | Trả thẳng `err.message` tiếng Anh khi HTTP 401/403/404/500 | Chuẩn hóa qua `formatUserFriendlyError` |

---

## 5. Danh sách file đã chỉnh sửa

- [`src/web/src/lib/displayLabels.ts`](file:///e:/nam4/DA-hocmay/src/web/src/lib/displayLabels.ts) *(Mới)*
- [`src/web/src/lib/api-client.ts`](file:///e:/nam4/DA-hocmay/src/web/src/lib/api-client.ts)
- [`src/web/src/components/quiz/ManualGradingPanel.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/components/quiz/ManualGradingPanel.tsx)
- [`src/web/src/components/exam/ExamTopBar.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/components/exam/ExamTopBar.tsx)
- [`src/web/src/components/class/MaterialsTab.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/components/class/MaterialsTab.tsx)
- [`src/web/src/pages/LockedAccountPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/LockedAccountPage.tsx)
- [`src/web/src/pages/AttemptResultPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/AttemptResultPage.tsx)
- [`src/web/src/pages/AdminPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/AdminPage.tsx)
- [`src/web/src/pages/ExamAttemptPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/ExamAttemptPage.tsx)
- [`src/web/src/pages/QuestionBankPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/QuestionBankPage.tsx)
- [`src/web/src/pages/QuizBuilderPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/QuizBuilderPage.tsx)
- [`src/web/src/pages/ClassDetailPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/ClassDetailPage.tsx)
- [`src/web/src/pages/TeacherLearningPathsPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/TeacherLearningPathsPage.tsx)
- [`src/web/src/pages/StudentLearningPathPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/StudentLearningPathPage.tsx)
- [`src/web/src/pages/TeacherDashboardPage.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/pages/TeacherDashboardPage.tsx)
- [`src/web/src/test/td01Closure.test.tsx`](file:///e:/nam4/DA-hocmay/src/web/src/test/td01Closure.test.tsx)
- [`src/web/src/test/displayLabels.test.ts`](file:///e:/nam4/DA-hocmay/src/web/src/test/displayLabels.test.ts) *(Mới)*

---

## 6–7. Kết quả kiểm thử & Bằng chứng Browser

- **TypeScript (`npx tsc -b`):** PASS (`0` lỗi).
- **Vitest (`npx vitest run --run`):** **9 files, 25 tests PASS** (`5.30s`).
- **Production Build (`npm run build`):** PASS (`5.97s`).
- **Chrome Browser Verification:**
  - `AdminPage`: `adminOk: true` (hiển thị `Quản trị viên`, `Đang hoạt động`).
  - `StudentLearningPathPage`: `slpTabOk: true`, `progOk: true` (hiển thị `Tiến độ nắm vững kiến thức`, `Đã hoàn thành`, `Độ tin cậy đánh giá: %`, không còn `Topic: <uuid>`).
  - `TeacherLearningPathsPage`: `tlpOk: true` (hiển thị `Đã xuất bản`, `Bản nháp`, tên học sinh, không còn `.slice(0, 8)`).
  - `QuestionBankPage` (modal tạo câu hỏi): `QB_MODAL_OK: true` (hiển thị `Trắc nghiệm 1 đáp án`, không còn `SINGLE`).
  - `pageErrors: []`, `http5xx: []`.

---

## 8. Các vấn đề chưa xử lý được

- Không có blocker kỹ thuật. Lưu ý: tên học sinh và tên chủ đề hiển thị phụ thuộc vào query `members` và `topics` của lớp học (trong lúc đang tải hoặc nếu chủ đề đã bị xóa ngoài lớp, giao diện hiển thị giá trị dự phòng thân thiện như `Học sinh lớp` / `Chủ đề học tập` thay cho UUID).

---

## 9. Kết luận

**PASS** — Toàn bộ giao diện Frontend đã được chuẩn hóa tiếng Việt thân thiện, loại bỏ UUID/enum/mã lỗi kỹ thuật thô và được xác minh qua TypeScript, Vitest (25/25) và Chrome thực tế.
