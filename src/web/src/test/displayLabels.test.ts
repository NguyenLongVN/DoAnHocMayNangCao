import { describe, expect, it } from 'vitest';
import {
  formatAuditActionLabel,
  formatMaterialTypeLabel,
  formatQuestionTypeLabel,
  formatRoleLabel,
  formatStatusLabel,
  formatUserFriendlyError,
} from '../lib/displayLabels';

describe('displayLabels centralized localization & error formatting', () => {
  it('maps AI job, quiz, learning path, and item statuses to Vietnamese', () => {
    expect(formatStatusLabel('PENDING')).toBe('Đang chờ xử lý');
    expect(formatStatusLabel('RUNNING')).toBe('Đang phân tích');
    expect(formatStatusLabel('DONE')).toBe('Đã xử lý');
    expect(formatStatusLabel('FAILED')).toBe('Xử lý thất bại');
    expect(formatStatusLabel('FALLBACK')).toBe('Tạo theo phương án dự phòng');
    expect(formatStatusLabel('DRAFT')).toBe('Bản nháp');
    expect(formatStatusLabel('PUBLISHED')).toBe('Đã xuất bản');
    expect(formatStatusLabel('TODO')).toBe('Chưa bắt đầu');
    expect(formatStatusLabel('IN_PROGRESS')).toBe('Đang thực hiện');
    expect(formatStatusLabel('COMPLETED')).toBe('Đã hoàn thành');
    expect(formatStatusLabel('CANCELLED')).toBe('Đã hủy');
    expect(formatStatusLabel('ACTIVE')).toBe('Đang hoạt động');
  });

  it('maps roles, question types, material types, and audit actions cleanly', () => {
    expect(formatRoleLabel('TEACHER')).toBe('Giáo viên');
    expect(formatRoleLabel('STUDENT')).toBe('Học sinh');
    expect(formatRoleLabel('ADMIN')).toBe('Quản trị viên');
    expect(formatQuestionTypeLabel('SINGLE')).toBe('Trắc nghiệm 1 đáp án');
    expect(formatQuestionTypeLabel('MULTI')).toBe('Trắc nghiệm nhiều đáp án');
    expect(formatQuestionTypeLabel('SHORT')).toBe('Tự luận ngắn');
    expect(formatMaterialTypeLabel('FILE')).toBe('Tệp tài liệu');
    expect(formatMaterialTypeLabel('VIDEO_LINK')).toBe('Liên kết video');
    expect(formatAuditActionLabel('USER_LOCKED')).toBe('Khóa tài khoản');
  });

  it('converts technical error codes and raw English HTTP errors into Vietnamese messages', () => {
    expect(formatUserFriendlyError('EXAM_SESSION_CONFLICT', 'Conflict', 409)).toBe(
      'Bài thi đang được mở ở một phiên hoặc tab khác.',
    );
    expect(formatUserFriendlyError('UNAUTHORIZED', 'Unauthorized', 401)).toBe(
      'Vui lòng đăng nhập để tiếp tục.',
    );
    expect(formatUserFriendlyError('FORBIDDEN', 'Forbidden', 403)).toBe(
      'Bạn không có quyền thực hiện thao tác này.',
    );
    expect(formatUserFriendlyError('NOT_FOUND', 'Not Found', 404)).toBe(
      'Không tìm thấy nội dung yêu cầu.',
    );
    expect(formatUserFriendlyError('INTERNAL_SERVER_ERROR', 'Error', 500)).toBe(
      'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.',
    );
    expect(formatUserFriendlyError('HTTP_ERROR', 'Internal Server Error', 500)).toBe(
      'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.',
    );
    expect(formatUserFriendlyError('CUSTOM_VI', 'Số điểm không hợp lệ.', 400)).toBe(
      'Số điểm không hợp lệ.',
    );
  });
});
