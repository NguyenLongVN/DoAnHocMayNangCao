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
  SINGLE_CHOICE: 'Trắc nghiệm 1 đáp án',
  MULTI: 'Trắc nghiệm nhiều đáp án',
  MULTI_CHOICE: 'Trắc nghiệm nhiều đáp án',
  TRUE_FALSE: 'Đúng / Sai',
  TRUE_FALSE_GROUP: 'Đúng / Sai nhiều ý',
  MATCHING: 'Ghép nối cặp',
  FILL_BLANK: 'Điền chỗ trống',
  ORDERING: 'Sắp xếp thứ tự',
  SHORT: 'Tự luận ngắn',
  SHORT_ANSWER: 'Tự luận ngắn',
  ESSAY: 'Tự luận dài',
  FILE: 'Nộp tệp bài làm',
  FILE_UPLOAD: 'Nộp tệp bài làm',
};

const MATERIAL_TYPE_LABELS: Record<string, string> = {
  FILE: 'Tệp tài liệu',
  VIDEO_LINK: 'Liên kết video',
  LINK: 'Liên kết',
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  USER_STATUS_LOCKED: 'Khóa tài khoản',
  USER_STATUS_ACTIVE: 'Mở khóa tài khoản',
  USER_ROLE_CHANGED: 'Đổi vai trò tài khoản',
  USER_LOGIN_GOOGLE: 'Đăng nhập bằng Google',
  TOKEN_REUSE_DETECTED: 'Phát hiện sử dụng lại mã phiên',
  AI_CONFIG_UPDATED: 'Cập nhật cấu hình AI',
  ANSWER_REGRADED: 'Sửa điểm câu tự luận',
  SUBMISSION_REGRADED: 'Sửa điểm bài nộp',
  ATTEMPT_DECISION_VOID: 'Hủy kết quả lượt thi',
  ATTEMPT_DECISION_VALID: 'Công nhận kết quả lượt thi',
  VIOLATION_DISMISSED: 'Bỏ qua vi phạm',
  PASSWORD_RESET: 'Đặt lại mật khẩu',
  PASSWORD_CHANGED: 'Đổi mật khẩu',
  MEMBER_APPROVED: 'Duyệt thành viên',
  MEMBER_REJECTED: 'Từ chối yêu cầu vào lớp',
  MEMBER_REMOVED_BY_TEACHER: 'Xóa thành viên khỏi lớp',
  MEMBER_REMOVED_BY_ADMIN: 'Quản trị viên gỡ thành viên khỏi lớp',
  MEMBER_LEFT: 'Rời lớp',
  CLASS_RESTORED: 'Khôi phục lớp học',
  CLASS_JOIN_CODE_ROTATED: 'Cấp lại mã tham gia lớp',
  USER_LOCKED: 'Khóa tài khoản',
  USER_UNLOCKED: 'Mở khóa tài khoản',
  USER_LOGIN: 'Đăng nhập hệ thống',
  CLASS_CREATED: 'Tạo lớp học',
  CLASS_UPDATED: 'Cập nhật lớp học',
  CLASS_ARCHIVED: 'Lưu trữ lớp học',
  MATERIAL_CREATED: 'Tạo học liệu',
  MATERIAL_UPDATED: 'Cập nhật học liệu',
  MATERIAL_REVOKED: 'Thu hồi học liệu',
  MATERIAL_PUBLISHED: 'Xuất bản học liệu',
  MATERIAL_DELETED: 'Xóa học liệu',
  ASSIGNMENT_CREATED: 'Tạo bài tập',
  ASSIGNMENT_UPDATED: 'Cập nhật bài tập',
  ASSIGNMENT_QUESTIONS_UPDATED: 'Cập nhật câu hỏi bài tập',
  ASSIGNMENT_REVOKED: 'Thu hồi bài tập',
  ASSIGNMENT_PUBLISHED: 'Xuất bản bài tập',
  ASSIGNMENT_DELETED: 'Xóa bài tập',
  ASSIGNMENT_GRADED: 'Chấm điểm bài tập',
  QUESTION_CREATED: 'Tạo câu hỏi',
  QUESTION_UPDATED: 'Cập nhật câu hỏi',
  QUESTION_ARCHIVED: 'Lưu trữ câu hỏi',
  QUESTION_CLONED: 'Sao chép câu hỏi',
  QUIZ_CREATED: 'Tạo bài kiểm tra',
  QUIZ_UPDATED: 'Cập nhật bài kiểm tra',
  QUIZ_REVOKED: 'Thu hồi bài kiểm tra',
  QUIZ_PUBLISHED: 'Xuất bản bài kiểm tra',
  QUIZ_CLOSED: 'Đóng bài kiểm tra',
  QUIZ_DELETED: 'Xóa bài kiểm tra',
  QUIZ_CLONED: 'Nhân bản bài kiểm tra',
  ATTEMPT_GRADED: 'Chấm điểm lượt thi',
  ATTEMPT_REOPENED: 'Mở lại lượt làm bài',
  ATTEMPT_VOIDED: 'Hủy kết quả bài thi',
  LEARNING_PATH_CREATED: 'Tạo lộ trình học tập',
  LEARNING_PATH_UPDATED: 'Cập nhật lộ trình học tập',
  LEARNING_PATH_PUBLISHED: 'Xuất bản lộ trình học tập',
  LEARNING_PATH_REJECTED: 'Từ chối lộ trình học tập',
  MANUAL_GRADE_SAVED: 'Lưu điểm chấm tự luận',
};

export function formatSourceLabel(source?: string | null) {
  if (source === 'RULE_BASED') return 'Gợi ý tự động';
  if (source === 'TEACHER_EDITED') return 'Giáo viên chỉnh sửa';
  return 'Trợ lý AI';
}

const violationLabels: Record<string, string> = {
  EXIT_FULLSCREEN: 'Thoát toàn màn hình', TAB_HIDDEN: 'Chuyển thẻ trình duyệt',
  WINDOW_BLUR: 'Rời cửa sổ thi', RESIZE_ANOMALY: 'Thay đổi kích thước cửa sổ bất thường',
  SCREENSHOT_ATTEMPT: 'Phát hiện chụp hoặc in màn hình',
  WATERMARK_TAMPER: 'Phát hiện can thiệp lớp watermark',
  DEVTOOLS_SUSPECTED: 'Nghi mở công cụ nhà phát triển', MULTI_SESSION: 'Mở nhiều phiên thi',
  CLIPBOARD: 'Sao chép hoặc dán', CLIPBOARD_ATTEMPT: 'Thử sao chép hoặc dán',
  SHORTCUT: 'Dùng phím tắt', SHORTCUT_BLOCKED: 'Phím tắt bị chặn', HEARTBEAT_LOST: 'Mất kết nối',
};
export const formatViolation = (type: string) => violationLabels[type] ?? 'Sự kiện giám sát khác';

const errorPatterns: [RegExp, string][] = [
  [/invalid or expired join code/i, 'Mã lớp không đúng hoặc đã hết hạn. Hãy hỏi giáo viên để lấy mã mới.'],
  [/maximum attempts reached/i, 'Bạn đã dùng hết số lượt được phép làm bài.'],
  [/quiz has not opened yet/i, 'Bài kiểm tra chưa đến giờ mở.'],
  [/quiz has already closed/i, 'Bài kiểm tra đã đóng.'],
  [/attempt deadline has passed/i, 'Đã hết thời gian làm bài của lượt thi này.'],
  [/insufficient active questions|not enough (active )?questions/i, 'Không đủ câu hỏi phù hợp. Hãy giảm số câu hoặc bổ sung câu hỏi vào ngân hàng.'],
  [/only @gmail\.com or @googlemail\.com/i, 'Chỉ hỗ trợ đăng nhập Google bằng tài khoản @gmail.com hoặc @googlemail.com.'],
  [/google account email must be verified/i, 'Tài khoản Google chưa xác minh địa chỉ email.'],
  [/google token exchange failed|did not return an id_token/i, 'Không thể xác thực phiên đăng nhập với Google. Vui lòng thử lại.'],
  [/failed to fetch|networkerror|network request failed/i, 'Không thể kết nối. Hãy kiểm tra mạng và thử lại.'],
];

const ERROR_CODE_MESSAGES: Record<string, string> = {
  INVALID_JOIN_CODE: 'Mã lớp không đúng. Hãy kiểm tra lại hoặc hỏi giáo viên để lấy mã mới.',
  SAME_JOIN_CODE: 'Mã lớp mới phải khác mã hiện tại.',
  JOIN_CODE_ALREADY_EXISTS: 'Mã lớp này đã tồn tại, vui lòng chọn mã khác.',
  CLASS_ARCHIVED: 'Lớp đã lưu trữ. Bạn chỉ có thể xem nội dung.',
  MAX_ACTIVE_CLASSES_REACHED: 'Bạn đã đạt giới hạn 20 lớp đang hoạt động. Hãy lưu trữ bớt lớp cũ trước khi tạo lớp mới.',
  QUIZ_LOCKED_BY_ATTEMPTS: 'Đã có học sinh làm bài. Bạn không thể thay đổi cấu trúc đề.',
  QUIZ_MUST_REVOKE_TO_DRAFT: 'Cần thu hồi đề thi về trạng thái Nháp trước khi chỉnh sửa.',
  QUIZ_HAS_ACTIVE_ATTEMPTS: 'Đang có học sinh làm bài, không thể thu hồi đề lúc này.',
  QUIZ_LOCKED_BEFORE_OPEN_TIME: 'Đề thi này có mật khẩu bảo vệ và chưa đến giờ mở.',
  QUIZ_PASSWORD_REQUIRED: 'Vui lòng nhập mật khẩu đề thi để tiếp tục.',
  INVALID_QUIZ_PASSWORD: 'Mật khẩu đề thi không đúng. Vui lòng kiểm tra lại.',
  ASSIGNMENT_MUST_REVOKE_TO_DRAFT: 'Cần thu hồi bài tập về trạng thái Nháp trước khi chỉnh sửa.',
  RATE_LIMIT_EXCEEDED: 'Bạn đã thử quá số lần cho phép. Vui lòng chờ ít phút rồi thử lại.',
  EXAM_SESSION_CONFLICT: 'Bài thi đang được mở ở một phiên hoặc tab khác.',
  UNAUTHORIZED: 'Vui lòng đăng nhập để tiếp tục.',
  INVALID_OAUTH_STATE: 'Phiên đăng nhập Google đã hết hạn hoặc không hợp lệ. Vui lòng thử đăng nhập lại.',
  REQUEST_TIMEOUT: 'Yêu cầu quá thời gian chờ. Vui lòng kiểm tra kết nối mạng và thử lại.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  NOT_FOUND: 'Không tìm thấy nội dung yêu cầu.',
  INTERNAL_SERVER_ERROR: 'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.',
  INVALID_OR_EXPIRED_RESET_TOKEN: 'Liên kết không hợp lệ hoặc đã hết hạn. Vui lòng yêu cầu liên kết mới.',
  INVALID_CURRENT_PASSWORD: 'Mật khẩu hiện tại không đúng.',
  PASSWORD_LOGIN_NOT_ENABLED: 'Tài khoản chưa bật đăng nhập bằng mật khẩu.',
  PASSWORD_TOO_SHORT: 'Mật khẩu mới cần ít nhất 8 ký tự.',
  PASSWORD_UNCHANGED: 'Mật khẩu mới phải khác mật khẩu hiện tại.',
  INVALID_FULL_NAME: 'Họ và tên cần từ 2 đến 100 ký tự.',
  INVALID_AVATAR_URL: 'Đường dẫn ảnh đại diện không hợp lệ.',
  INVALID_CREDENTIALS: 'Email hoặc mật khẩu không đúng.',
  EMAIL_ALREADY_EXISTS: 'Email đã được sử dụng. Hãy đăng nhập bằng tài khoản hiện có.',
  ACCOUNT_LOCKED: 'Tài khoản của bạn đang bị khóa. Vui lòng liên hệ quản trị viên.',
  CONCURRENCY_CONFLICT: 'Dữ liệu vừa được cập nhật bởi thao tác khác. Vui lòng tải lại trang.',
  CYCLIC_PREREQUISITE: 'Không thể thiết lập vì sẽ tạo vòng lặp kiến thức tiên quyết.',
  RATE_LIMITED: 'Bạn thao tác quá nhanh. Vui lòng chờ giây lát rồi thử lại.',
  VALIDATION_ERROR: 'Dữ liệu nhập chưa hợp lệ. Vui lòng kiểm tra lại.',
  FILE_REQUIRED: 'Bài tập này bắt buộc phải tải lên tệp bài làm trước khi nộp.',
  INVALID_FILE_FORMAT: 'Định dạng hoặc dung lượng tệp không hợp lệ. Vui lòng kiểm tra lại yêu cầu.',
  FILE_REJECTED: 'Tệp bài làm không đạt kiểm tra an toàn. Vui lòng chọn tệp hợp lệ khác.',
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
  const msg = typeof rawMessage === 'string' ? rawMessage.trim() : '';
  const match = errorPatterns.find(([pattern]) => pattern.test(msg));
  if (match) return match[1];
  if (errorCode && Object.hasOwn(ERROR_CODE_MESSAGES, errorCode)) {
    if (
      (errorCode === 'INVALID_FILE_FORMAT' ||
        errorCode === 'FILE_REQUIRED' ||
        errorCode === 'INVALID_JOIN_CODE' ||
        errorCode === 'CLASS_ARCHIVED' ||
        errorCode === 'MAX_ACTIVE_CLASSES_REACHED' ||
        errorCode === 'QUIZ_MUST_REVOKE_TO_DRAFT' ||
        errorCode === 'QUIZ_HAS_ACTIVE_ATTEMPTS' ||
        errorCode === 'ASSIGNMENT_MUST_REVOKE_TO_DRAFT' ||
        errorCode === 'RATE_LIMIT_EXCEEDED') &&
      msg &&
      /[À-ỹ]/u.test(msg)
    ) {
      return msg;
    }
    return ERROR_CODE_MESSAGES[errorCode];
  }
  if (status === 401) return ERROR_CODE_MESSAGES.UNAUTHORIZED;
  if (status === 403) return ERROR_CODE_MESSAGES.FORBIDDEN;
  if (status === 404) return ERROR_CODE_MESSAGES.NOT_FOUND;
  if (status === 429) return ERROR_CODE_MESSAGES.RATE_LIMITED;
  if (status && status >= 500) return ERROR_CODE_MESSAGES.INTERNAL_SERVER_ERROR;

  if (!msg || /^(HTTP |Request failed|NetworkError|Internal Server Error)/i.test(msg)) return fallback;
  return /[À-ỹ]/u.test(msg) ? msg : fallback;
}
