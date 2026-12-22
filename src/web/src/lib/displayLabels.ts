const STATUS_LABELS: Record<string, string> = {
  // Common / Filter
  ALL: 'Tất cả',
  ACTIVE: 'Đang hoạt động',
  INACTIVE: 'Ngừng hoạt động',
  ARCHIVED: 'Đã lưu trữ',
  LOCKED: 'Đã khóa',

  // AI Job
  PENDING: 'Đang chờ xử lý',
  RUNNING: 'Đang phân tích',
  DONE: 'Đã xử lý',
  FAILED: 'Xử lý thất bại',
  FALLBACK: 'Tạo theo phương án dự phòng',
  WAITING_MANUAL_GRADING: 'Chờ chấm tự luận',
  CANCELLED: 'Đã hủy',

  // Quiz & Learning Path
  DRAFT: 'Bản nháp',
  PUBLISHED: 'Đã xuất bản',
  CLOSED: 'Đã đóng',
  REJECTED: 'Đã từ chối',
  SUPERSEDED: 'Đã có phiên bản mới',

  // Learning Path Items
  TODO: 'Chưa bắt đầu',
  IN_PROGRESS: 'Đang thực hiện',
  COMPLETED: 'Đã hoàn thành',
  SKIPPED: 'Đã bỏ qua',

  // Schedule Events
  UPCOMING: 'Sắp diễn ra',
  OPEN_NOW: 'Đang mở',
  OVERDUE: 'Đã quá hạn',

  // Exam Attempt & Grading
  SUBMITTED: 'Đã nộp bài',
  LATE: 'Nộp muộn',
  AUTO_SUBMITTED: 'Tự động nộp bài',
  AUTO_GRADED: 'Đã chấm tự động',
  NEEDS_MANUAL: 'Chờ chấm tay',
  GRADED: 'Đã chấm điểm',
  NEEDS_GRADING: 'Chờ chấm điểm',
  VOIDED: 'Đã hủy kết quả',
  REOPENED: 'Đã mở lại lượt thi',

  // Material Scan
  CLEAN: 'An toàn',
  QUARANTINED: 'Đã cách ly',
};

const ROLE_LABELS: Record<string, string> = {
  TEACHER: 'Giáo viên',
  STUDENT: 'Học sinh',
  ADMIN: 'Quản trị viên',
  USER: 'Người dùng',
};

const QUESTION_TYPE_LABELS: Record<string, string> = {
  SINGLE: 'Trắc nghiệm 1 đáp án',
  MULTI: 'Trắc nghiệm nhiều đáp án',
  TRUE_FALSE: 'Đúng / Sai',
  SHORT: 'Tự luận ngắn',
  ESSAY: 'Tự luận',
  FILE: 'Nộp tệp',
};

const MATERIAL_TYPE_LABELS: Record<string, string> = {
  FILE: 'Tệp tài liệu',
  VIDEO_LINK: 'Liên kết video',
  LINK: 'Liên kết',
};

const AUDIT_ACTION_LABELS: Record<string, string> = {
  USER_LOCKED: 'Khóa tài khoản',
  USER_UNLOCKED: 'Mở khóa tài khoản',
  USER_LOGIN: 'Đăng nhập hệ thống',
  CLASS_CREATED: 'Tạo lớp học',
  CLASS_UPDATED: 'Cập nhật lớp học',
  CLASS_ARCHIVED: 'Lưu trữ lớp học',
  QUIZ_PUBLISHED: 'Xuất bản bài kiểm tra',
  QUIZ_CLOSED: 'Đóng bài kiểm tra',
  ATTEMPT_REOPENED: 'Mở lại lượt làm bài',
  ATTEMPT_VOIDED: 'Hủy kết quả bài thi',
  LEARNING_PATH_PUBLISHED: 'Xuất bản lộ trình học tập',
  LEARNING_PATH_REJECTED: 'Từ chối lộ trình học tập',
  MANUAL_GRADE_SAVED: 'Lưu điểm chấm tự luận',
};

const ERROR_CODE_MESSAGES: Record<string, string> = {
  EXAM_SESSION_CONFLICT: 'Bài thi đang được mở ở một phiên hoặc tab khác.',
  UNAUTHORIZED: 'Vui lòng đăng nhập để tiếp tục.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  NOT_FOUND: 'Không tìm thấy nội dung yêu cầu.',
  INTERNAL_SERVER_ERROR: 'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.',
  INVALID_OR_EXPIRED_RESET_TOKEN: 'Liên kết không hợp lệ hoặc đã hết hạn. Vui lòng yêu cầu liên kết mới.',
  INVALID_CREDENTIALS: 'Email hoặc mật khẩu không đúng.',
  EMAIL_ALREADY_EXISTS: 'Email đã được sử dụng. Hãy đăng nhập bằng tài khoản hiện có.',
  ACCOUNT_LOCKED: 'Tài khoản của bạn đang bị khóa. Vui lòng liên hệ quản trị viên.',
  CONCURRENCY_CONFLICT: 'Dữ liệu vừa được cập nhật bởi thao tác khác. Vui lòng tải lại trang.',
  CYCLIC_PREREQUISITE: 'Không thể thiết lập vì sẽ tạo vòng lặp kiến thức tiên quyết.',
  RATE_LIMITED: 'Bạn thao tác quá nhanh. Vui lòng chờ giây lát rồi thử lại.',
  VALIDATION_ERROR: 'Dữ liệu nhập chưa hợp lệ. Vui lòng kiểm tra lại.',
  AI_UNAVAILABLE: 'Dịch vụ AI tạm thời gián đoạn. Hệ thống sẽ thử lại sau.',
};

export function formatStatusLabel(status?: string | null): string {
  if (!status) return 'Không xác định';
  const key = status.trim().toUpperCase();
  return STATUS_LABELS[key] ?? 'Đang cập nhật';
}

export function formatRoleLabel(role?: string | null): string {
  if (!role) return 'Thành viên';
  const key = role.trim().toUpperCase();
  return ROLE_LABELS[key] ?? 'Thành viên';
}

export function formatQuestionTypeLabel(type?: string | null): string {
  if (!type) return 'Câu hỏi';
  const key = type.trim().toUpperCase();
  return QUESTION_TYPE_LABELS[key] ?? 'Câu hỏi';
}

const PATH_ITEM_TYPE_LABELS: Record<string, string> = {
  REVIEW_MATERIAL: 'Ôn tập học liệu',
  PRACTICE_QUIZ: 'Luyện tập trắc nghiệm',
  REMEDIAL_ASSIGNMENT: 'Bài tập bổ trợ',
  REINFORCE: 'Củng cố nền tảng',
  ADD: 'Bước học tiếp theo',
};

const SCHEDULE_EVENT_TYPE_LABELS: Record<string, string> = {
  QUIZ_WINDOW: 'Bài kiểm tra',
  ASSIGNMENT_DUE: 'Hạn nộp bài tập',
  STUDY_PLAN: 'Lịch ôn lộ trình',
  REVIEW_REMINDER: 'Nhắc ôn chống quên',
};

const LEARNING_ITEM_STATUS_LABELS: Record<string, string> = {
  TODO: 'Chưa học',
  IN_PROGRESS: 'Đang học',
  DONE: 'Hoàn thành',
  COMPLETED: 'Hoàn thành',
  SKIPPED: 'Đã bỏ qua',
};

export function formatLearningItemStatusLabel(status?: string | null): string {
  if (!status) return 'Chưa học';
  const key = status.trim().toUpperCase();
  return LEARNING_ITEM_STATUS_LABELS[key] ?? 'Chưa học';
}

export function formatPathItemTypeLabel(type?: string | null): string {
  if (!type) return 'Hoạt động học tập';
  const key = type.trim().toUpperCase();
  return PATH_ITEM_TYPE_LABELS[key] ?? 'Hoạt động học tập';
}

export function formatScheduleEventTypeLabel(type?: string | null): string {
  if (!type) return 'Sự kiện học tập';
  const key = type.trim().toUpperCase();
  return SCHEDULE_EVENT_TYPE_LABELS[key] ?? 'Sự kiện học tập';
}

export function formatMaterialTypeLabel(type?: string | null): string {
  if (!type) return 'Học liệu';
  const key = type.trim().toUpperCase();
  return MATERIAL_TYPE_LABELS[key] ?? 'Học liệu';
}

export function formatAuditActionLabel(action?: string | null): string {
  if (!action) return 'Thao tác hệ thống';
  const key = action.trim().toUpperCase();
  return AUDIT_ACTION_LABELS[key] ?? 'Thao tác hệ thống';
}

export function formatUserFriendlyError(
  errorCode?: string | null,
  rawMessage?: string | null,
  status?: number,
  fallback = 'Không thể thực hiện thao tác. Vui lòng thử lại.',
): string {
  if (errorCode && ERROR_CODE_MESSAGES[errorCode]) {
    return ERROR_CODE_MESSAGES[errorCode];
  }
  if (status === 401) return ERROR_CODE_MESSAGES.UNAUTHORIZED;
  if (status === 403) return ERROR_CODE_MESSAGES.FORBIDDEN;
  if (status === 404) return ERROR_CODE_MESSAGES.NOT_FOUND;
  if (status === 429) return ERROR_CODE_MESSAGES.RATE_LIMITED;
  if (status && status >= 500) return ERROR_CODE_MESSAGES.INTERNAL_SERVER_ERROR;

  const msg = (rawMessage ?? '').trim();
  if (!msg) return fallback;
  // Filter raw English HTTP/exception messages
  if (/^(HTTP \d+|Request failed|NetworkError|Failed to fetch|Internal Server Error|Unauthorized|Forbidden|Not Found)/i.test(msg)) {
    return fallback;
  }
  return msg;
}
