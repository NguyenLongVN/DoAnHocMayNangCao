import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { AppShell, type ClassItemDto } from '../components/layout/AppShell';
import { ExamsHubPage, type ScopedQuizItemDto } from '../pages/ExamsHubPage';
import * as api from '../lib/api-client';

function renderExamsShell(initialEntry = '/exams') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AppShell>
          <Routes>
            <Route path="/exams" element={<ExamsHubPage />} />
            <Route path="/classes" element={<div>Trang lớp học</div>} />
            <Route path="/question-bank" element={<div>Ngân hàng câu hỏi</div>} />
            <Route path="/classes/:classId/quizzes/new" element={<div>Quiz Builder Mới</div>} />
            <Route path="/quizzes/:quizId/manage" element={<div>Quản lý đề thi</div>} />
            <Route path="/quizzes/:quizId" element={<div>Chi tiết đề thi học sinh</div>} />
            <Route path="/classes/:classId/dashboard" element={<div>Giám sát lớp</div>} />
          </Routes>
        </AppShell>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const SAMPLE_CLASSES: ClassItemDto[] = [
  {
    id: 'cls-11a1',
    subjectId: 'subj-cs',
    subjectName: 'Tin học',
    subjectCode: 'CS',
    ownerTeacherId: 'teacher-1',
    joinCode: 'CS11A1',
    name: 'Tin học 11A1',
    status: 'ACTIVE',
    settings: '{}',
    rowVersion: 1,
  },
  {
    id: 'cls-11a3',
    subjectId: 'subj-math',
    subjectName: 'Toán học',
    subjectCode: 'MATH',
    ownerTeacherId: 'teacher-1',
    joinCode: 'MT11A3',
    name: 'Toán 11A3',
    status: 'ACTIVE',
    settings: '{}',
    rowVersion: 1,
  },
  {
    id: 'cls-archived',
    subjectId: 'subj-cs',
    subjectName: 'Tin học',
    subjectCode: 'CS',
    ownerTeacherId: 'teacher-1',
    joinCode: 'CSOLD',
    name: 'Tin học 11A2 (Cũ)',
    status: 'ARCHIVED',
    settings: '{}',
    rowVersion: 1,
  },
];

const QUIZZES_A1: ScopedQuizItemDto[] = [
  {
    id: 'qz-a1-1',
    classId: 'cls-11a1',
    className: 'Tin học 11A1',
    classStatus: 'ACTIVE',
    subjectId: 'subj-cs',
    subjectName: 'Tin học',
    createdBy: 'teacher-1',
    title: 'Kiểm tra 15 phút SQL',
    description: null,
    status: 'PUBLISHED',
    selectionMode: 'MANUAL',
    maxScore: 10,
    durationMinutes: 15,
    maxAttempts: 1,
    openAt: '2026-12-26T01:00:00Z',
    closeAt: '2026-12-27T16:00:00Z',
    strictClose: true,
    rowVersion: 1,
    hasSupervision: true,
    hasPassword: false,
    questionCount: 10,
    attemptCount: 4,
    createdAt: '2026-12-26T00:00:00Z',
    updatedAt: '2026-12-26T02:00:00Z',
    editUrl: '/quizzes/qz-a1-1/manage?classId=cls-11a1&subjectId=subj-cs',
    monitorUrl: '/classes/cls-11a1/dashboard?quizId=qz-a1-1',
  },
  {
    id: 'qz-a1-2',
    classId: 'cls-11a1',
    className: 'Tin học 11A1',
    classStatus: 'ACTIVE',
    subjectId: 'subj-cs',
    subjectName: 'Tin học',
    createdBy: 'teacher-1',
    title: 'Đề nháp Python cơ bản',
    description: null,
    status: 'DRAFT',
    selectionMode: 'MANUAL',
    maxScore: 10,
    durationMinutes: 30,
    maxAttempts: 1,
    openAt: null,
    closeAt: null,
    strictClose: true,
    rowVersion: 1,
    hasSupervision: false,
    hasPassword: false,
    questionCount: 5,
    attemptCount: 0,
    createdAt: '2026-12-25T00:00:00Z',
    updatedAt: '2026-12-25T10:00:00Z',
    editUrl: '/quizzes/qz-a1-2/manage?classId=cls-11a1&subjectId=subj-cs',
    monitorUrl: '/classes/cls-11a1/dashboard?quizId=qz-a1-2',
  },
];

const QUIZZES_A3: ScopedQuizItemDto[] = [
  {
    id: 'qz-a3-1',
    classId: 'cls-11a3',
    className: 'Toán 11A3',
    classStatus: 'ACTIVE',
    subjectId: 'subj-math',
    subjectName: 'Toán học',
    createdBy: 'teacher-1',
    title: 'Kiểm tra Hàm số lượng giác',
    description: null,
    status: 'PUBLISHED',
    selectionMode: 'MANUAL',
    maxScore: 10,
    durationMinutes: 45,
    maxAttempts: 1,
    openAt: '2026-12-26T01:00:00Z',
    closeAt: null,
    strictClose: true,
    rowVersion: 1,
    hasSupervision: false,
    hasPassword: true,
    questionCount: 20,
    attemptCount: 0,
    createdAt: '2026-12-26T00:00:00Z',
    updatedAt: '2026-12-26T03:00:00Z',
    editUrl: '/quizzes/qz-a3-1/manage?classId=cls-11a3&subjectId=subj-math',
    monitorUrl: '/classes/cls-11a3/dashboard?quizId=qz-a3-1',
  },
];

describe('Sidebar "Đề thi & Kiểm tra" & Per-Class ExamsHubPage', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: {
        id: 'teacher-1',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Minh Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
      accessToken: 'tok',
      isBootstrapped: true,
      isAccountLocked: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('uses the full ADMIN scope in exams, honoring classId and restricting archived classes while keeping the sidebar personal', async () => {
    useAuthStore.setState({
      user: { id: 'adm', fullName: 'Quản trị', email: 'admin@example.org', sysRole: 'ADMIN', status: 'ACTIVE' },
      accessToken: null,
    });
    const own = { ...SAMPLE_CLASSES[0], ownerTeacherId: 'adm' };
    const foreign = { ...SAMPLE_CLASSES[1], id: 'foreign', name: 'Tin 10', ownerTeacherName: 'Cô Hà' };
    const request = vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes?ownedOnly=true') return [own];
      if (path === '/api/v1/classes') return [foreign, own, { ...foreign, id: 'old', name: 'Tin 9', status: 'ARCHIVED' }];
      return [];
    });
    renderExamsShell('/exams?classId=foreign');
    await waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/quizzes?classId=foreign'));
    expect(request).toHaveBeenCalledWith('/api/v1/classes?ownedOnly=true');
    expect(request).toHaveBeenCalledWith('/api/v1/classes');
    const select = screen.getByLabelText('Chọn lớp học');
    expect(Array.from(select.querySelectorAll('optgroup'), g => g.label)).toEqual(['Lớp tôi dạy', 'Các lớp khác trong hệ thống']);
    expect(select).toHaveDisplayValue('Tin 10 — Cô Hà');
    expect(screen.getByText('GV phụ trách: Cô Hà')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Tạo đề thi mới/ })[0]).toBeEnabled();
    fireEvent.change(select, { target: { value: 'old' } });
    expect(select).toHaveDisplayValue('Tin 9 — Cô Hà (Đã lưu trữ)');
    expect(await screen.findByText(/Lớp đang được lưu trữ/)).toBeInTheDocument();
    for (const button of screen.getAllByRole('button', { name: /Tạo đề thi mới/ })) expect(button).toBeDisabled();
  });

  it('shows 3 primary nav links (including Đề thi & Kiểm tra) for TEACHER/ADMIN and hides them for STUDENT', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return SAMPLE_CLASSES;
      if (path === '/api/v1/notifications') return [];
      if (path === '/api/v1/quizzes?classId=cls-11a1') return QUIZZES_A1;
      return [];
    });

    const { unmount } = renderExamsShell('/exams');

    expect(await screen.findByRole('link', { name: /Tất cả lớp học/i })).toHaveAttribute('href', '/classes');
    expect(screen.getByRole('link', { name: /Ngân hàng câu hỏi/i })).toHaveAttribute('href', '/question-bank');
    const examsNav = screen.getByRole('link', { name: /Đề thi & Kiểm tra/i });
    expect(examsNav).toHaveAttribute('href', '/exams');
    expect(examsNav.className).toContain('bg-indigo-50');
    unmount();

    // ADMIN also sees Đề thi & Kiểm tra
    useAuthStore.setState({
      user: {
        id: 'admin-1',
        email: 'admin@gmail.com',
        fullName: 'Quản trị viên',
        sysRole: 'ADMIN',
        status: 'ACTIVE',
      },
    });
    const adminRender = renderExamsShell('/classes/cls-11a1/quizzes/new');
    const adminExamsNav = await adminRender.findByRole('link', { name: /Đề thi & Kiểm tra/i });
    expect(adminExamsNav.className).toContain('bg-indigo-50');
    adminRender.unmount();

    // STUDENT must NOT see Đề thi & Kiểm tra or Ngân hàng câu hỏi in sidebar
    useAuthStore.setState({
      user: {
        id: 'stu-1',
        email: 'student@gmail.com',
        fullName: 'Trần Gia Huy',
        sysRole: 'STUDENT',
        status: 'ACTIVE',
      },
    });
    renderExamsShell('/classes');
    expect(await screen.findByRole('link', { name: /Lớp học của tôi/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Đề thi & Kiểm tra/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /Ngân hàng câu hỏi/i })).toBeNull();
  });

  it('defaults to first ACTIVE class, switches class via dropdown, supports status filtering and retry', async () => {
    let shouldFail = true;
    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return SAMPLE_CLASSES;
      if (path === '/api/v1/notifications') return [];
      if (path === '/api/v1/quizzes?classId=cls-11a1') {
        if (shouldFail) throw new Error('Network error');
        return QUIZZES_A1;
      }
      if (path === '/api/v1/quizzes?classId=cls-11a3') return QUIZZES_A3;
      return [];
    });

    renderExamsShell('/exams');

    expect(await screen.findByText(/Không thể tải danh sách đề thi/i)).toBeInTheDocument();
    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));

    expect(await screen.findByText('Kiểm tra 15 phút SQL')).toBeInTheDocument();
    expect(screen.getByText('Đề nháp Python cơ bản')).toBeInTheDocument();
    expect(screen.getByText('Môn: Tin học')).toBeInTheDocument();

    // ARCHIVED class must not appear in ACTIVE class selector
    const classSelect = screen.getByLabelText('Chọn lớp học') as HTMLSelectElement;
    expect(classSelect.value).toBe('cls-11a1');
    expect(Array.from(classSelect.options).map((o) => o.value)).toEqual(['cls-11a1', 'cls-11a3']);

    // Filter by Nháp pill inside cls-11a1
    fireEvent.click(screen.getByRole('button', { name: 'Nháp' }));
    expect(screen.queryByText('Kiểm tra 15 phút SQL')).toBeNull();
    expect(screen.getByText('Đề nháp Python cơ bản')).toBeInTheDocument();

    // Switch class -> automatically calls GET /api/v1/quizzes?classId=cls-11a3 and resets filters
    fireEvent.change(classSelect, { target: { value: 'cls-11a3' } });
    expect(await screen.findByText('Kiểm tra Hàm số lượng giác')).toBeInTheDocument();
    expect(screen.queryByText('Đề nháp Python cơ bản')).toBeNull();
    expect(screen.getByText('Môn: Toán học')).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([p]) => p === '/api/v1/quizzes?classId=cls-11a3')).toBe(true);
  });

  it('navigates directly to /classes/:selectedClassId/quizzes/new when clicking Tạo đề thi mới', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return SAMPLE_CLASSES;
      if (path === '/api/v1/notifications') return [];
      if (path === '/api/v1/quizzes?classId=cls-11a3') return QUIZZES_A3;
      return [];
    });

    renderExamsShell('/exams?classId=cls-11a3');
    expect(await screen.findByText('Kiểm tra Hàm số lượng giác')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Tạo đề thi mới/i }));
    expect(await screen.findByText('Quiz Builder Mới')).toBeInTheDocument();
  });

  it('shows empty state and disabled create button when teacher has 0 active classes', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/notifications') return [];
      return [];
    });

    renderExamsShell('/exams');

    expect(
      await screen.findByText(/Hãy tạo lớp học trước để tạo và quản lý đề thi của lớp/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tạo đề thi mới/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Đi tới danh sách lớp/i }));
    expect(await screen.findByText('Trang lớp học')).toBeInTheDocument();
  });

  it('supports STUDENT view with enrolled classes filter and password badge', async () => {
    useAuthStore.setState({
      user: {
        id: 'stu-1',
        email: 'student@gmail.com',
        fullName: 'Trần Gia Huy',
        sysRole: 'STUDENT',
        status: 'ACTIVE',
      },
    });

    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return [SAMPLE_CLASSES[0], SAMPLE_CLASSES[1]];
      if (path === '/api/v1/notifications') return [];
      if (path === '/api/v1/quizzes') return [QUIZZES_A1[0], QUIZZES_A3[0]];
      if (path === '/api/v1/quizzes?classId=cls-11a3') return [QUIZZES_A3[0]];
      return [];
    });

    renderExamsShell('/exams');
    expect(await screen.findByText('Kiểm tra 15 phút SQL')).toBeInTheDocument();
    expect(screen.getByText('Có mật khẩu')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Lọc theo lớp học'), { target: { value: 'cls-11a3' } });
    expect(await screen.findByText('Kiểm tra Hàm số lượng giác')).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([p]) => p === '/api/v1/quizzes?classId=cls-11a3')).toBe(true);
    expect(screen.queryByText('Kiểm tra 15 phút SQL')).toBeNull();
  });
});
