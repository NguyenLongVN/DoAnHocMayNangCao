import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as api from '../lib/api-client';
import { formatUserFriendlyError } from '../lib/displayLabels';
import { formatVietnamDate, formatVietnamDateTime, toDatetimeLocalValue, vietnamInputToIso } from '../lib/vietnamTime';
import { useAuthStore } from '../stores/authStore';
import { AdminPage } from '../pages/AdminPage';
import { ClassDetailPage } from '../pages/ClassDetailPage';
import { QuizBuilderPage } from '../pages/QuizBuilderPage';
import { ProfilePage } from '../pages/ProfilePage';
import { StudentLearningPathPage } from '../pages/StudentLearningPathPage';
import { StudentSchedulePage } from '../pages/StudentSchedulePage';

const teacher = { id: 't', email: 'teacher@example.com', fullName: 'Lan', sysRole: 'TEACHER', status: 'ACTIVE' } as const;
const cls = { id: 'c', subjectId: 's', ownerTeacherId: 't', name: 'Toán 11', status: 'ACTIVE',
  settings: '{}', joinCode: 'ABC123', joinCodeExpiresAt: null };

function show(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/classes/:classId" element={<ClassDetailPage />} />
        <Route path="/classes/:classId/my-learning-path" element={<StudentLearningPathPage />} />
        <Route path="/quizzes/:quizId/manage" element={<QuizBuilderPage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/my-schedule" element={<StudentSchedulePage />} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>);
}

beforeEach(() => useAuthStore.setState({ user: teacher }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null });
});

it('formats Vietnam midnight and round trips local inputs independently of the browser time zone', () => {
  const iso = '2026-12-31T17:04:00.000Z';
  expect(formatVietnamDateTime(iso)).toBe('01/01/2027 00:04');
  expect(formatVietnamDate('2026-12-31T12:04:00-05:00')).toBe('01/01/2027');
  expect(toDatetimeLocalValue(iso)).toBe('2027-01-01T00:04');
  expect(vietnamInputToIso(toDatetimeLocalValue(iso))).toBe(iso);
  expect(formatVietnamDateTime(null)).toBe('—');
  expect(formatVietnamDateTime('invalid')).toBe('—');
});

it.each([
  ['Invalid or expired join code.', 'Mã lớp'],
  ['Maximum attempts reached for this quiz.', 'hết số lượt'],
  ['Quiz has not opened yet', 'chưa đến giờ mở'],
  ['Quiz has already closed', 'đã đóng'],
  ['Attempt deadline has passed.', 'hết thời gian'],
  ['Insufficient active questions for topic 1', 'Không đủ câu hỏi'],
])('translates %s before generic status mapping', (message, vietnamese) => {
  expect(formatUserFriendlyError('VALIDATION_ERROR', message, 400)).toContain(vietnamese);
});

it.each([
  [true, false, 'Email và mật khẩu', 'Google'],
  [false, true, 'Google', 'Email và mật khẩu'],
] as const)('shows actual sign-in methods for password=%s and Google=%s', (hasPassword, hasGoogleLogin, label, absent) => {
  useAuthStore.setState({ user: { ...teacher, hasPassword, hasGoogleLogin } });
  render(<ProfilePage />);
  const methods = screen.getByText(/Phương thức đăng nhập/);
  expect(methods).toHaveTextContent(label);
  expect(methods).not.toHaveTextContent(absent);
});

it.each([
  ['/classes/c?tab=assignments', 'Xóa', 'Xóa bài tập', '/api/v1/assignments/a', 'DELETE'],
  ['/quizzes/q/manage', 'Đóng bài kiểm tra sớm', 'Đóng đề ngay', '/api/v1/quizzes/q/close', 'POST'],
])('only calls the API after confirmation at %s', async (url, action, confirm, endpoint, method) => {
  const load = vi.spyOn(api, 'apiFetch').mockImplementation(async path => {
    if (path.endsWith('/assignments')) return [{ id: 'a', title: 'Ôn tập', status: 'PUBLISHED', assignmentType: 'HOMEWORK' }];
    if (path.endsWith('/preview')) return {
      hasAttempts: false, quizQuestions: [], questions: [],
      quiz: { id: 'q', classId: 'c', title: 'Kiểm tra', status: 'PUBLISHED', selectionMode: 'MANUAL',
        durationMinutes: 15, rowVersion: 1, maxScore: 10, maxAttempts: 1, maxViolations: 5, strictClose: true,
        showResultPolicy: 'NEVER', autoSubmitOnLimit: true, shuffleQuestions: false, shuffleOptions: false, showCorrectAnswers: false },
    };
    if (path === '/api/v1/classes/c' || path.endsWith('/rotate')) return cls;
    return [];
  });
  show(url);
  const trigger = await screen.findByRole('button', { name: action });
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger).toHaveFocus();
  expect(load.mock.calls.some(([path]) => path === endpoint)).toBe(false);
  fireEvent.click(trigger);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: confirm }));
  await waitFor(() => expect(load).toHaveBeenCalledWith(endpoint, { method }));
  expect(load.mock.calls.filter(([path]) => path === endpoint)).toHaveLength(1);
});

it('opens ChangeClassCodeModal, hides external copy button, and calls rotate API without custom input', async () => {
  const load = vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
    if (path === '/api/v1/classes/c') return cls;
    if (path === '/api/v1/classes/c/join-code/rotate') return { ...cls, joinCode: 'RND999AA' };
    return [];
  });
  show('/classes/c?tab=members');
  const trigger = await screen.findByRole('button', { name: 'Đổi mã lớp' });
  expect(screen.queryByRole('button', { name: 'Sao chép mã lớp' })).toBeNull();
  expect(screen.queryByText(/hết hạn lúc/i)).toBeNull();
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog');
  expect(dialog).toContainElement(document.activeElement as HTMLElement);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger).toHaveFocus();
  expect(load.mock.calls.some(([path]) => path === '/api/v1/classes/c/join-code/rotate')).toBe(false);

  fireEvent.click(trigger);
  const dlg = screen.getByRole('dialog');
  expect(within(dlg).queryByRole('textbox')).toBeNull();
  fireEvent.click(within(dlg).getByRole('button', { name: 'Đổi mã lớp' }));
  await waitFor(() =>
    expect(load).toHaveBeenCalledWith('/api/v1/classes/c/join-code/rotate', {
      method: 'POST',
    }),
  );
  expect(within(dlg).getByTestId('new-class-code')).toHaveTextContent('RND999AA');
  expect(load.mock.calls.filter(([path]) => path === '/api/v1/classes/c/join-code/rotate')).toHaveLength(1);
});

it('navigates to the exact material, focuses and highlights it after the list arrives', async () => {
  useAuthStore.setState({ user: { ...teacher, id: 's', sysRole: 'STUDENT' } });
  vi.spyOn(api, 'apiFetch').mockImplementation(async path => {
    if (path.endsWith('/my-learning-path')) return {
      path: { title: 'Lộ trình', source: 'TEACHER_EDITED' },
      items: [{ id: 'i', item_type: 'REVIEW_MATERIAL', priority_order: 1, topic_id: 't', target_material_id: 'm2', status: 'TODO' }],
    };
    if (path.endsWith('/materials')) return ['m1', 'm2'].map(id => ({
      id, title: 'Học liệu ' + id, scanStatus: 'CLEAN', materialType: 'PDF', createdAt: '2026-01-01T10:00:00Z',
    }));
    if (path.endsWith('/my-progress')) return { masteries: [] };
    if (path.endsWith('/classes/c')) return cls;
    return [];
  });
  show('/classes/c/my-learning-path');
  const link = await screen.findByRole('link', { name: 'Mở học liệu' });
  expect(link).toHaveAttribute('href', '/classes/c?tab=materials&materialId=m2');
  fireEvent.click(link);
  const highlight = (await screen.findByText('Học liệu m2')).closest('[aria-current="true"]');
  expect(highlight).toHaveFocus();
  expect(highlight).toHaveTextContent('Học liệu trong lộ trình');
  expect(screen.getByText('Học liệu m1').closest('[aria-current="true"]')).toBeNull();
});

it('shows expired join code badge and disables join code button without external copy button when ARCHIVED', async () => {
  vi.spyOn(api, 'apiFetch').mockImplementation(async path => {
    if (path === '/api/v1/classes/c') return { ...cls, status: 'ARCHIVED' };
    return [];
  });
  show('/classes/c?tab=members');
  expect(await screen.findByText('Mã đã hết hạn (Lớp đã lưu trữ)')).toBeInTheDocument();
  expect(screen.getByText('Khôi phục lớp để kích hoạt lại mã lớp')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Sao chép mã lớp' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Đổi mã lớp' })).toBeDisabled();
  expect(screen.queryByText(/hết hạn lúc/i)).toBeNull();
  expect(
    formatUserFriendlyError('CLASS_ARCHIVED', 'Mã lớp đã hết hạn vì lớp học đang ở trạng thái lưu trữ.', 400),
  ).toBe('Mã lớp đã hết hạn vì lớp học đang ở trạng thái lưu trữ.');
});

it('defaults to the agenda below xl', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.spyOn(api, 'apiFetch').mockResolvedValue({ events: [
    { id: 'e', eventType: 'STUDY_PLAN', title: 'Ôn số', status: 'TODO', className: '11A', classId: 'c', subjectId: 's', subjectName: 'Toán', startAt: new Date().toISOString(), actionUrl: '/classes/c' },
  ] });
  show('/my-schedule');
  expect(await screen.findByRole('heading', { name: 'Hôm nay' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Lịch tuần' })).toBeNull();
});

it('filters audit entries by Vietnamese labels and formats both timestamps in Vietnam time', async () => {
  useAuthStore.setState({ user: { ...teacher, sysRole: 'ADMIN' } });
  const load = vi.spyOn(api, 'apiFetch').mockImplementation(async path =>
    path.includes('/audit-logs') ? [{
      id: 1, action: 'ATTEMPT_REOPENED', targetType: 'QUIZ_ATTEMPT', createdAt: '2026-12-31T16:55:00Z',
      metadata: JSON.stringify({ ExtraMinutes: 10, newDeadline: '2026-12-31T17:05:00Z' }),
    }] : { items: [], total: 0 });
  show('/admin');
  fireEvent.click(screen.getByRole('tab', { name: 'Nhật ký kiểm toán' }));
  expect(await screen.findByText('31/12/2026 23:55')).toBeInTheDocument();
  expect(screen.getByText(/Số phút bù · 10/)).toHaveTextContent('Hạn mới · 01/01/2027 00:05');
  fireEvent.change(screen.getByLabelText('Lọc theo hành động'), { target: { value: 'Mở lại lượt làm bài' } });
  await waitFor(() => expect(load).toHaveBeenCalledWith(expect.stringContaining('action=ATTEMPT_REOPENED')));
  expect(await screen.findByText('31/12/2026 23:55')).toBeInTheDocument();
});

it('lets Admin switch a registered user role between Student and Teacher after confirmation', async () => {
  useAuthStore.setState({ user: { id: 'admin-1', email: 'admin@gmail.com', fullName: 'Quản trị', sysRole: 'ADMIN', status: 'ACTIVE' } });
  const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
    if (path.startsWith('/api/v1/admin/users?')) {
      return {
        items: [
          { id: 'admin-1', email: 'admin@gmail.com', fullName: 'Quản trị', sysRole: 'ADMIN', status: 'ACTIVE' },
          { id: 'stu-1', email: 'hs1@gmail.com', fullName: 'Học Sinh 1', sysRole: 'STUDENT', status: 'ACTIVE' },
        ],
        total: 2,
      };
    }
    if (path === '/api/v1/admin/users/stu-1/role' && init?.method === 'PATCH') {
      return { id: 'stu-1', email: 'hs1@gmail.com', fullName: 'Học Sinh 1', sysRole: 'TEACHER', status: 'ACTIVE' };
    }
    return {};
  });

  show('/admin');
  const switchBtn = await screen.findByRole('button', { name: 'Chuyển Giáo viên' });
  fireEvent.click(switchBtn);
  expect(screen.getByText('Đổi vai trò sang Giáo viên?')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đổi vai trò' }));
  await waitFor(() =>
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/admin/users/stu-1/role',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ role: 'TEACHER' }),
      }),
    ),
  );
});

it('renders exactly 3 tabs on AdminPage without Subjects tab and falls back ?tab=subjects to Người dùng', async () => {
  useAuthStore.setState({ user: { id: 'admin-1', email: 'admin@gmail.com', fullName: 'Quản trị', sysRole: 'ADMIN', status: 'ACTIVE' } });
  const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
    if (path.startsWith('/api/v1/admin/users?')) return { items: [], total: 0 };
    return [];
  });

  show('/admin?tab=subjects');

  const tabs = await screen.findAllByRole('tab');
  expect(tabs.map((t) => t.textContent)).toEqual(['Người dùng', 'Cấu hình AI', 'Nhật ký kiểm toán']);
  expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  expect(screen.queryByRole('tab', { name: 'Môn học' })).toBeNull();
  expect(screen.queryByLabelText('Mã môn')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tạo môn học' })).toBeNull();
  expect(await screen.findByLabelText('Tìm người dùng')).toBeInTheDocument();
  expect(fetchSpy.mock.calls.some(([p]) => String(p).includes('/subjects'))).toBe(false);
});
