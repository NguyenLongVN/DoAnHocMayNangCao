# KỊCH BẢN KIỂM THỬ BÀN GIAO HỆ THỐNG SMARTCLASS

Tài liệu này hướng dẫn người nhận bàn giao thực hiện kiểm thử chức năng (thủ công trên trình duyệt) và kiểm thử hồi quy tự động trên môi trường cục bộ đã cô lập.

---

## 1. Chuẩn bị trước khi kiểm thử

1. Đảm bảo Docker services đang chạy (`postgres`, `redis`, `api`, `ai-service`, `ai-worker`):
   ```powershell
   docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
   ```
2. Đảm bảo Frontend đang chạy tại `http://localhost:5173/` (`npm run dev -- --port 5173 --strictPort` trong `src/web`).
3. **Bảo toàn dữ liệu:** Không chạy lệnh `docker compose down -v`, không `DROP`/`TRUNCATE` database `aiclassroom`.
4. **Tài khoản kiểm thử nhanh (Dev Login tại `http://localhost:5173/login`):**
   - **Giáo viên:** `teacher_demo@gmail.com` (hoặc bất kỳ email `@gmail.com` nào không bắt đầu bằng `admin`).
   - **Học sinh:** `student_demo@gmail.com` (mở ở tab Ẩn danh / trình duyệt khác để kiểm thử song song).
   - **Quản trị viên:** `admin@gmail.com` (email bắt đầu bằng `admin` sẽ nhận quyền Quản trị viên trong Dev Mode).

---

## 2. Kịch bản kiểm thử thủ công trên trình duyệt

### Kịch bản A — Luồng Giáo viên (Tạo lớp → Chủ đề/DAG → Đề thi → Duyệt lộ trình)

| Bước | Thao tác trên giao diện | Kết quả kỳ vọng |
|---|---|---|
| A1 | Vào `/login`, nhập `teacher_demo@gmail.com` → nhấn **Vào ngay** | Chuyển vào `/classes`, hiển thị giao diện tiếng Việt. |
| A2 | Nhấn **Tạo lớp mới**, nhập tên lớp (vd: `Lớp Toán 10A`), chọn môn học → **Tạo lớp** | Lớp mới xuất hiện. Mở lớp thấy **Mã lớp** (vd: `ABC12345`) để chia sẻ cho học sinh. |
| A3 | Vào `/question-bank`, chọn đúng môn học của lớp → nhấn **`+ Chủ đề`** tạo 2 chủ đề: `Chủ đề A` và `Chủ đề B` | 2 chủ đề hiển thị trong danh sách chủ đề của môn. |
| A4 | Nhấn **`+ Tiên quyết`**, chọn Chủ đề đích = `Chủ đề B`, Tiên quyết = `Chủ đề A` → **Lưu cạnh tiên quyết** | Thiết lập thành công (`A → B`). Nếu thử tạo ngược `B → A`, hệ thống báo lỗi không cho tạo vòng lặp. |
| A5 | Nhấn **Tạo câu hỏi**, tạo ít nhất 2 câu (`Trắc nghiệm 1 đáp án` gắn `Chủ đề A` & `Chủ đề B`, có thể tạo thêm 1 câu `Tự luận ngắn`) | Danh sách hiển thị câu hỏi với nhãn tiếng Việt (`Trắc nghiệm 1 đáp án`), không hiện enum `SINGLE`. |
| A6 | Mở tab **Kiểm tra** trong lớp → nhấn tạo bài kiểm tra (hoặc truy cập trực tiếp URL `/classes/{classId}/quizzes/new`) | Trang tải được ngân hàng câu hỏi của lớp ngay cả khi URL không có `?subjectId=`. |
| A7 | Nhập tiêu đề, chọn câu hỏi, đặt tổng điểm khớp thang điểm → **Tạo đề kiểm tra nháp** → **Xuất bản ngay** | Trạng thái chuyển `Bản nháp` → `Đã xuất bản`. |

### Kịch bản B — Luồng Học sinh & Edge Cases phòng thi (Mở trình duyệt Ẩn danh)

| Bước | Thao tác trên giao diện | Kết quả kỳ vọng |
|---|---|---|
| B1 | Vào `/login`, nhập `student_demo@gmail.com` → **Vào ngay** | Vào `/classes`. |
| B2 | Nhấn **Tham gia bằng mã lớp**, nhập mã lớp từ Bước A2 → **Tham gia** | Học sinh vào được lớp học. |
| B3 | Vào tab **Kiểm tra** → mở bài kiểm tra → **Bắt đầu làm bài** | Hiện hộp thoại quy định phòng thi giám sát (`PHÒNG THI GIÁM SÁT`). |
| B4 | Vào phòng thi, chọn đáp án cho Câu 1, chờ ~1.5 giây | Hiện thông báo `✓ Đã lưu lúc ...`. |
| B5 | Nhấn **F5 (Tải lại trang)** | Câu 1 vẫn giữ nguyên đáp án đã chọn; đồng hồ đếm ngược tiếp tục giảm, không bị reset về ban đầu. |
| B6 | Mở DevTools → Network → chọn **Offline** → chuyển Câu 2 và chọn đáp án | Thanh trên cùng hiện cảnh báo `Mất mạng — lưu cục bộ (1 chờ đồng bộ)`. |
| B7 | Chuyển Network về **No throttling (Online)** → chờ ~2 giây | Hàng đợi tự động đồng bộ về máy chủ (`✓ Đã lưu lúc ...`). |
| B8 | Nhấn **Nộp bài** → xác nhận nộp | Chuyển sang trang kết quả hiển thị điểm số (nếu có câu tự luận sẽ báo chờ giáo viên chấm). |

### Kịch bản C — Chấm tự luận, AI Lộ trình & Hoàn thành 100%

| Bước | Thao tác | Kết quả kỳ vọng |
|---|---|---|
| C1 | *(Nếu đề có câu tự luận)* Giáo viên vào `/quizzes/{quizId}/manage?panel=grading` → nhập điểm & nhận xét → **Lưu điểm** | Điểm được cập nhật; nhãn hiển thị `Chờ chấm điểm` / `Đã chấm điểm` (không hiện UUID `Attempt`). |
| C2 | Giáo viên vào **Duyệt lộ trình AI** (`/classes/{classId}/learning-paths`) | Thấy bản nháp (`Bản nháp`) kèm **tên/email học sinh** (không hiện UUID). Nhấn **Duyệt & Xuất bản** → chuyển `Đã xuất bản`. |
| C3 | Học sinh vào **Lộ trình học tập** (`/classes/{classId}/my-learning-path`) | Hiện danh sách mục học tập kèm **tên chủ đề** (không hiện `Topic: UUID`), trạng thái `Chưa bắt đầu`. |
| C4 | Học sinh nhấn **Bắt đầu học** → **Hoàn thành** cho tất cả các mục, sau đó **F5** tải lại trang | Tất cả mục giữ trạng thái `Đã hoàn thành`. Chuyển sang tab **Tiến độ nắm vững kiến thức** xem tỷ lệ `%` và `Độ tin cậy đánh giá: %`. |

### Kịch bản D — Quản trị viên

| Bước | Thao tác | Kết quả kỳ vọng |
|---|---|---|
| D1 | Đăng nhập với `admin@gmail.com` → vào `/admin` | Bảng người dùng hiển thị quyền (`Quản trị viên`, `Người dùng`) và trạng thái (`Đang hoạt động`, `Đã khóa`) bằng tiếng Việt. |
| D2 | Thử **Khóa** 1 tài khoản test rồi **Mở khóa** lại | Khi bị khóa, tài khoản đó bị chặn ngay lập tức ở phiên đang đăng nhập; Nhật ký quản trị hiển thị hành động tiếng Việt (`Khóa tài khoản`, `Mở khóa tài khoản`) không lộ JSON thô. |

---

## 3. Kịch bản kiểm thử tự động (Regression)

### 3.1. Frontend (Vitest + TypeScript + Build + Security Audit)
```powershell
cd src/web
npx tsc -b
npx vitest run --run
npm run build
npm audit --omit=dev
```
**Tiêu chí đạt:** `tsc` 0 lỗi, `vitest` **9/9 files (25/25 tests)** PASS, `vite build` thành công, `npm audit` **0 vulnerabilities**.

### 3.2. Backend (`Api.IntegrationTests` — chạy qua `.NET 8.0` Docker)
```powershell
docker run --rm --add-host=host.docker.internal:host-gateway -v "${PWD}:/app" -w /app `
  -e "TEST_DB_CONNECTION=Host=host.docker.internal;Port=5434;Database=aiclassroom_it_test;Username=aiclassroom;Password=aiclassroom_dev_pwd" `
  -e "TEST_REDIS_CONNECTION=host.docker.internal:6379,password=redis_dev_pwd,defaultDatabase=6,abortConnect=false" `
  -e "ConnectionStrings__DefaultConnection=Host=host.docker.internal;Port=5434;Database=aiclassroom_it_test;Username=aiclassroom;Password=aiclassroom_dev_pwd" `
  -e "ConnectionStrings__Redis=host.docker.internal:6379,password=redis_dev_pwd,defaultDatabase=6,abortConnect=false" `
  mcr.microsoft.com/dotnet/sdk:8.0 dotnet test tests/Api.IntegrationTests/Api.IntegrationTests.csproj --nologo --verbosity minimal
```
**Tiêu chí đạt:** **47 passed, 0 failed, 0 skipped** (bao gồm phân quyền RBAC/IDOR, chống gian lận, multi-tab `409`, JWT hết hạn `401`, rollback & `OutboxSweeperJob`).

### 3.3. AI Service & Worker (`pytest`)
```powershell
cd src/ai-service
$env:DATABASE_URL="postgresql+psycopg://aiclassroom:aiclassroom_dev_pwd@localhost:5434/aiclassroom_final_test"
python -m pytest -m "not live" -q
```
**Tiêu chí đạt:** **94 passed, 1 skipped, 0 deselected** (1 skipped là test gọi Gemini Live opt-in).

---

## 4. Checklist nghiệm thu nhanh khi bàn giao

- [ ] Toàn bộ 5 container Docker (`postgres`, `redis`, `api`, `ai-service`, `ai-worker`) ở trạng thái `healthy`.
- [ ] Frontend `http://localhost:5173/` mở không lỗi console/HTTP 5xx.
- [ ] Kịch bản A, B, C, D chạy thông suốt bằng tiếng Việt, không lộ UUID hay enum thô.
- [ ] Backend `47/47`, Frontend `25/25`, AI `94/94` PASS.
- [ ] Tham số BKT tại `src/ai-service/app/config.py` vẫn giữ nguyên baseline `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)`.
