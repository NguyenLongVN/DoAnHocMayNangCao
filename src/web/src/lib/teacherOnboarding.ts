import type { AuthUser } from '../stores/authStore';

export type TeacherGuideStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'DISMISSED';

export interface TeacherGuideState {
  status: TeacherGuideStatus;
  lastStep: number;
  updatedAt: string;
}

export interface TeacherGuideGroup {
  id: string;
  title: string;
  goal: string;
  related: string;
}

export interface TeacherGuideStep {
  id: string;
  groupId: string;
  title: string;
  purpose: string;
  whenToUse: string;
  relatedFeatures: string;
  practiceSteps: string[];
  targetPath?: string;
  navLabel?: string;
  targetSelector?: string;
}

const STORAGE_PREFIX = 'smartclass_teacher_guide_v1:';
const NEW_TEACHER_WINDOW_MS = 24 * 60 * 60 * 1000;

export const TEACHER_GUIDE_GROUPS: TeacherGuideGroup[] = [
  {
    id: 'start',
    title: '1. Bắt đầu với SmartClass',
    goal: 'Hiểu quy trình giảng dạy khép kín từ tạo lớp đến theo dõi tiến độ học sinh.',
    related: 'Tất cả lớp học → Học liệu → Bài tập / Kiểm tra → Phân tích & Lộ trình AI',
  },
  {
    id: 'classes',
    title: '2. Quản lý lớp học',
    goal: 'Tạo lớp mới, lấy mã lớp mời học sinh và duyệt thành viên trong lớp.',
    related: 'Trang Tất cả lớp học, tab Thành viên và tab Cài đặt lớp',
  },
  {
    id: 'materials-homework',
    title: '3. Học liệu và bài tập',
    goal: 'Đăng tài liệu học tập (PDF, DOCX, PPTX, MP4, liên kết) và giao bài tập về nhà.',
    related: 'Tab Học liệu và tab Bài tập trong chi tiết lớp học',
  },
  {
    id: 'bank-exams',
    title: '4. Ngân hàng câu hỏi và kiểm tra',
    goal: 'Xây dựng kho câu hỏi dùng chung và soạn đề kiểm tra với một chủ đề thống nhất.',
    related: 'Ngân hàng câu hỏi ↔ Đề thi & Kiểm tra ↔ Tab Kiểm tra của lớp',
  },
  {
    id: 'results',
    title: '5. Kết quả và đánh giá',
    goal: 'Chấm bài tự luận, xem điểm bài kiểm tra và theo dõi phân tích mức độ nắm vững.',
    related: 'Tab Kiểm tra (Chấm bài), tab Phân tích lớp (/dashboard)',
  },
  {
    id: 'ai-path',
    title: '6. Lộ trình học tập AI',
    goal: 'Duyệt và xuất bản lộ trình ôn tập cá nhân hóa dựa trên kết quả làm bài của học sinh.',
    related: 'Phân tích lớp học → Tab Duyệt lộ trình AI',
  },
];

export const TEACHER_GUIDE_STEPS: TeacherGuideStep[] = [
  {
    id: 'overview',
    groupId: 'start',
    title: 'Quy trình giảng dạy trong SmartClass',
    purpose: 'Nắm toàn bộ bức tranh tổng thể trước khi bắt đầu thao tác trên lớp học.',
    whenToUse: 'Ngay khi mới tạo tài khoản giáo viên hoặc cần định hướng lại quy trình.',
    relatedFeatures: 'Tạo lớp học → Mời học sinh → Đăng học liệu → Giao bài tập → Tạo bài kiểm tra → Xem kết quả & Lộ trình AI.',
    practiceSteps: [
      '1. Tạo lớp học cho môn giảng dạy của bạn.',
      '2. Chia sẻ mã lớp để học sinh tham gia lớp.',
      '3. Đăng học liệu và giao bài tập về nhà.',
      '4. Soạn đề kiểm tra từ câu hỏi mới hoặc Ngân hàng câu hỏi.',
      '5. Theo dõi điểm số, phân tích chủ đề và duyệt lộ trình học tập AI.',
    ],
    targetPath: '/classes',
    navLabel: 'Mở Tất cả lớp học',
    targetSelector: 'nav[aria-label="Điều hướng chính"] a[href="/classes"]',
  },
  {
    id: 'create-class',
    groupId: 'classes',
    title: 'Tạo lớp học & Mời học sinh',
    purpose: 'Khởi tạo không gian lớp học riêng, nhận mã tham gia và quản lý danh sách học sinh.',
    whenToUse: 'Khi bắt đầu học kỳ mới hoặc mở thêm một lớp giảng dạy mới.',
    relatedFeatures: 'Mỗi lớp có tab Học liệu, Bài tập, Kiểm tra, Thành viên, Phân tích lớp và Cài đặt.',
    practiceSteps: [
      '1. Tại trang Tất cả lớp học, nhấn nút "Tạo lớp mới".',
      '2. Nhập tên môn học (ví dụ: Toán học) và tên lớp (ví dụ: Toán 11A1).',
      '3. Bật tùy chọn "Yêu cầu duyệt thành viên" nếu muốn kiểm soát học sinh vào lớp.',
      '4. Sau khi tạo, sao chép "Mã lớp" gửi cho học sinh để học sinh nhập mã tham gia.',
      '5. Mở tab Thành viên trong chi tiết lớp để duyệt hoặc theo dõi danh sách học sinh.',
    ],
    targetPath: '/classes',
    navLabel: 'Đi tới danh sách lớp',
    targetSelector: 'nav[aria-label="Điều hướng chính"] a[href="/classes"]',
  },
  {
    id: 'materials',
    groupId: 'materials-homework',
    title: 'Đăng tải học liệu lớp học',
    purpose: 'Chia sẻ bài giảng, tài liệu đọc và video để học sinh ôn tập trước hoặc sau buổi học.',
    whenToUse: 'Trước khi giao bài tập hoặc khi cần bổ sung tài liệu tham khảo theo chủ đề.',
    relatedFeatures: 'Học liệu là nguồn tham chiếu để Lộ trình học tập AI gợi ý cho học sinh khi cần ôn lại.',
    practiceSteps: [
      '1. Mở một lớp học → chọn tab "Học liệu".',
      '2. Nhấn "Đăng học liệu" và nhập tiêu đề, mô tả ngắn.',
      '3. Chọn tệp tải lên (PDF, DOCX, PPTX, MP4) hoặc gắn liên kết ngoài / video.',
      '4. Có thể gắn chủ đề kiến thức (hoặc nhấn Gợi ý chủ đề AI) rồi đăng.',
    ],
    targetSelector: 'nav[aria-label="Điều hướng chính"] a[href="/classes"]',
  },
  {
    id: 'homework',
    groupId: 'materials-homework',
    title: 'Giao bài tập về nhà',
    purpose: 'Giao nhiệm vụ luyện tập kèm nội dung văn bản, hình ảnh, tệp đính kèm và hạn nộp.',
    whenToUse: 'Sau mỗi buổi học khi cần học sinh thực hành hoặc nộp tệp bài làm.',
    relatedFeatures: 'Bài tập hiển thị ở tab Bài tập của lớp và tự động đồng bộ vào Lịch học của học sinh.',
    practiceSteps: [
      '1. Mở một lớp học → chọn tab "Bài tập" → nhấn "Giao bài tập mới".',
      '2. Nhập tiêu đề, nội dung hướng dẫn (có thể dán/chèn ảnh) và tệp đính kèm.',
      '3. Bật "Bắt buộc học sinh nộp tệp đính kèm" nếu cần học sinh nộp PDF/DOCX/ảnh.',
      '4. Chọn hạn nộp bài tập theo định dạng 24 giờ (dd/MM/yyyy HH:mm), rồi nhấn "Lưu nháp" hoặc "Giao bài".',
    ],
    targetSelector: 'nav[aria-label="Điều hướng chính"] a[href="/classes"]',
  },
  {
    id: 'question-bank',
    groupId: 'bank-exams',
    title: 'Quản lý Ngân hàng câu hỏi',
    purpose: 'Lưu trữ và phân loại câu hỏi theo môn học, chủ đề và độ khó để tái sử dụng cho nhiều đề thi.',
    whenToUse: 'Khi muốn chuẩn bị sẵn kho câu hỏi dùng chung hoặc tái sử dụng giữa nhiều lớp.',
    relatedFeatures: 'Câu hỏi trong Ngân hàng câu hỏi có thể chọn trực tiếp vào các đề kiểm tra.',
    practiceSteps: [
      '1. Chọn mục "Ngân hàng câu hỏi" trên thanh điều hướng bên trái.',
      '2. Chọn môn học và lọc theo chủ đề hoặc độ khó.',
      '3. Nhấn "Tạo câu hỏi" để thêm câu hỏi trắc nghiệm, đúng/sai, ghép nối, điền khuyết, sắp xếp hoặc tự luận.',
      '4. Chia sẻ câu hỏi dùng chung nếu muốn giáo viên khác cùng sử dụng.',
    ],
    targetPath: '/question-bank',
    navLabel: 'Mở Ngân hàng câu hỏi',
    targetSelector: 'nav[aria-label="Điều hướng chính"] a[href="/question-bank"]',
  },
  {
    id: 'create-quiz',
    groupId: 'bank-exams',
    title: 'Tạo bài kiểm tra (Chọn chủ đề 1 lần)',
    purpose: 'Tổ chức bài kiểm tra có tính giờ, cấu hình trộn đề, giám sát thi và tự động chấm trắc nghiệm.',
    whenToUse: 'Khi cần đánh giá kiến thức theo chương, kiểm tra 15 phút, giữa kỳ hoặc cuối kỳ.',
    relatedFeatures: 'Kết nối trực tiếp với Ngân hàng câu hỏi, Phân tích lớp và Lộ trình học tập AI.',
    practiceSteps: [
      '1. Mở tab "Kiểm tra" trong lớp (hoặc vào "Đề thi & Kiểm tra") → chọn tạo bài kiểm tra.',
      '2. Nhập tiêu đề, thời lượng, thang điểm tối đa và thời gian mở/đóng đề.',
      '3. Chọn "Chủ đề bài kiểm tra" một lần ở Thông tin chung — chủ đề này tự động áp dụng cho các câu hỏi.',
      '4. Thêm phần thi, tạo câu hỏi mới, chọn từ Ngân hàng câu hỏi hoặc nhập từ Word/PDF.',
      '5. Thiết lập chế độ giám sát, xem trước giao diện học sinh rồi "Lưu nháp" hoặc "Xuất bản".',
    ],
    targetPath: '/exams',
    navLabel: 'Mở Đề thi & Kiểm tra',
    targetSelector: 'nav[aria-label="Điều hướng chính"] a[href="/exams"]',
  },
  {
    id: 'grading-analytics',
    groupId: 'results',
    title: 'Chấm bài & Phân tích lớp học',
    purpose: 'Chấm câu tự luận/nộp tệp, xem bảng điểm, nhật ký vi phạm thi và mức độ nắm vững kiến thức.',
    whenToUse: 'Sau khi học sinh hoàn thành bài tập hoặc bài kiểm tra.',
    relatedFeatures: 'Dữ liệu điểm kiểm tra cập nhật mức độ nắm vững (Mastery) theo từng chủ đề.',
    practiceSteps: [
      '1. Tại tab "Kiểm tra" của lớp hoặc "Đề thi & Kiểm tra", chọn "Theo dõi / Chấm bài".',
      '2. Chấm điểm và nhận xét cho các câu tự luận (câu trắc nghiệm được hệ thống chấm tự động).',
      '3. Mở tab "Phân tích lớp" trong chi tiết lớp để xem bản đồ nhiệt chủ đề yếu/mạnh và giám sát vi phạm.',
    ],
    targetSelector: 'nav[aria-label="Điều hướng chính"] a[href="/exams"]',
  },
  {
    id: 'ai-learning-path',
    groupId: 'ai-path',
    title: 'Lộ trình học tập AI',
    purpose: 'Xem đề xuất lộ trình ôn tập cá nhân hóa do AI tổng hợp theo từng học sinh và duyệt trước khi gửi.',
    whenToUse: 'Sau khi lớp đã có kết quả kiểm tra và muốn hỗ trợ học sinh củng cố lỗ hổng kiến thức.',
    relatedFeatures: 'Liên kết dữ liệu từ Phân tích lớp, Học liệu và Ngân hàng bài tập luyện tập.',
    practiceSteps: [
      '1. Mở chi tiết lớp học → chọn tab "Duyệt lộ trình AI".',
      '2. Xem danh sách lộ trình ở trạng thái Nháp kèm phân tích điểm mạnh / điểm cần củng cố.',
      '3. Chỉnh sửa mục tiêu hoặc danh sách học liệu/bài luyện tập nếu cần.',
      '4. Nhấn duyệt xuất bản để học sinh thấy lộ trình cá nhân hóa của mình.',
    ],
    targetSelector: 'nav[aria-label="Điều hướng chính"]',
  },
];

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`;
}

export function readTeacherGuideState(userId?: string | null): TeacherGuideState | null {
  if (!userId || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TeacherGuideState>;
    if (!parsed || typeof parsed.status !== 'string') return null;
    return {
      status: parsed.status as TeacherGuideStatus,
      lastStep: typeof parsed.lastStep === 'number' && parsed.lastStep >= 0 ? parsed.lastStep : 0,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function writeTeacherGuideState(
  userId: string | undefined | null,
  status: TeacherGuideStatus,
  lastStep = 0,
): void {
  if (!userId || typeof window === 'undefined') return;
  try {
    const payload: TeacherGuideState = {
      status,
      lastStep,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(storageKey(userId), JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

/**
 * Only new teachers (or teachers who explicitly paused mid-tour) are prompted automatically.
 * Veteran teachers (account created > 24h ago with prior login and no IN_PROGRESS state)
 * are never forced to see the onboarding popup, though they can always reopen it manually.
 */
export function shouldAutoShowTeacherWelcome(user: AuthUser | null | undefined): boolean {
  if (!user || user.sysRole !== 'TEACHER') return false;
  const saved = readTeacherGuideState(user.id);
  if (saved?.status === 'COMPLETED' || saved?.status === 'DISMISSED') return false;
  if (saved?.status === 'IN_PROGRESS') return false;

  if (user.createdAt) {
    const createdMs = Date.parse(user.createdAt);
    if (Number.isFinite(createdMs)) {
      return Date.now() - createdMs <= NEW_TEACHER_WINDOW_MS;
    }
  }
  return user.lastLoginAt === null;
}
