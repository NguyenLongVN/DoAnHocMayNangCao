# CHECKPOINT C3.4.3 – READ-ONLY TEACHER/STUDENT & RBAC AUDIT

**Thời điểm audit:** `2026-12-09`  
**Chế độ:** READ-ONLY AUDIT  
**Các tệp mã nguồn đã đọc trực tiếp:**
- `src/api/Modules/LearningPath/Endpoints/LearningPathModule.cs`
- `src/api/Modules/LearningPath/Application/LearningPathService.cs`
- `src/api/Shared.Kernel/Authorization/AuthorizationContracts.cs`
- `src/api/Shared.Kernel/Authorization/AuthorizationExtensions.cs`
- `src/api/Shared.Kernel/Authorization/ClassRoleAuthorizationHandler.cs`

---

## 1. Phân quyền tuyến đường (`LearningPathModule.cs` & `ClassRoleAuthorizationHandler.cs`)
- **Cơ chế phân quyền:** `ClassRoleAuthorizationHandler` chỉ đọc ID tài nguyên từ `RouteValues` (`classId`, `pathId`, `itemId` — bỏ qua hoàn toàn query string để chặn query-param IDOR) và kiểm tra membership đang `ACTIVE` qua `IClassMembershipChecker`.
  - Thiếu JWT (`Anonymous`) -> **`401 Unauthorized`**.
  - Đã đăng nhập nhưng không có vai trò phù hợp trong lớp (hoặc tài nguyên không tồn tại với user thường) -> **`403 Forbidden`** (riêng `ADMIN` vượt qua `ClassRoleRequirement` sẽ tới Service và nhận `404 Not Found` nếu `pathId` không tồn tại).
- **Danh sách endpoint & chính sách:**
  - `GET /api/v1/classes/{classId}/my-learning-path` (`RequireClassMember`): lấy `studentId = http.User.GetUserId()` từ JWT; chỉ trả về path có `Status == "PUBLISHED"` (nếu chỉ có `DRAFT`/`REJECTED`/`SUPERSEDED` trả `200 {"path": null, "items": []}`).
  - `GET /api/v1/classes/{classId}/my-progress` (`RequireClassMember`): chỉ lấy `student_topic_mastery` của `studentId` từ JWT.
  - `GET /api/v1/classes/{classId}/learning-paths` (`RequireClassTeacher`): trả toàn bộ lộ trình trong lớp.
  - `PATCH /api/v1/learning-paths/{pathId}` (`RequireClassTeacher`): cập nhật tiêu đề, tóm tắt, danh sách item, đặt `Source = "TEACHER_EDITED"`, kiểm tra `RowVersion` (`409 Conflict` nếu lệch).
  - `POST /api/v1/learning-paths/{pathId}/publish` (`RequireClassTeacher`): khóa `pg_advisory_xact_lock('lp:' || StudentId || ':' || ClassId)`, chuyển các path `PUBLISHED` khác cùng `(StudentId, ClassId)` sang `SUPERSEDED`, đặt `Status = "PUBLISHED"`, gửi thông báo và audit log.
  - `POST /api/v1/learning-paths/{pathId}/reject` (`RequireClassTeacher`): đặt `Status = "REJECTED"`, ghi audit log.
  - `PATCH /api/v1/learning-path-items/{itemId}/status` & `POST .../practice` (`RequireClassMember`): trong Service kiểm tra thêm `if (path.StudentId != studentId) throw new ForbiddenException()` (`403`) để chặn học sinh cùng lớp truy cập chéo item của nhau.

## 2. Điểm nghi vấn phát hiện khi đọc code (`LearningPathService.cs:269-332`)
- **Thiếu kiểm tra chuyển trạng thái trong `PublishLearningPathAsync` & `RejectLearningPathAsync`:**
  - `PublishLearningPathAsync` không kiểm tra `path.Status == "REJECTED"` hoặc `path.Status == "PUBLISHED"` trước khi gán `path.Status = "PUBLISHED"`. Về mặt lý thuyết, gọi `/publish` lên path đã `REJECTED` vẫn có thể chuyển `REJECTED -> PUBLISHED` (`200 OK`) và gọi `/publish` hai lần vẫn trả `200 OK`. Cần kiểm thử thực tế để xác nhận và ghi nhận defect nếu xảy ra.
