import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { AppShell } from '../components/layout/AppShell';
import { ExamsHubPage, type TeacherExamsResponseDto } from '../pages/ExamsHubPage';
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
            <Route path="/quizzes/:quizId/manage" element={<ExamsHubPage />} />
            <Route path="/classes/:classId/exams/new" element={<div>Exam Assignment Builder Mới</div>} />
            <Route path="/exams/:assignmentId/manage" element={<div>Quản lý đề kiểm tra</div>} />
          </Routes>
        </AppShell>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const SAMPLE_RESPONSE: TeacherExamsResponseDto = {
  summary: {
    totalExams: 2,
    draftCount: 1,
    publishedCount: 1,
    closedCount: 0,
    proctoredCount: 1,
    examAssignmentCount: 1,
  },
  classes: [
    {
      classId: 'cls-11a1',
      className: 'Tin học 11A1',
      subjectId: 'subj-cs',
      subjectName: 'Tin học',
      status: 'ACTIVE',
    },
    {
      classId: 'cls-11a2',
      className: 'Tin học 11A2',
      subjectId: 'subj-cs',
      subjectName: 'Tin học',
      status: 'ARCHIVED',
    },
  ],
  items: [
    {
      id: 'qz-1',
      kind: 'PROCTORED',
      hasSupervision: true,
      title: 'Kiểm tra 15 phút SQL',
      classId: 'cls-11a1',
      className: 'Tin học 11A1',
      classStatus: 'ACTIVE',
      subjectId: 'subj-cs',
      subjectName: 'Tin học',
      status: 'PUBLISHED',
      durationMinutes: 15,
      maxScore: 10,
      questionCount: 10,
      attemptOrSubmissionCount: 4,
      openAt: '2026-12-26T01:00:00Z',
      closeAt: '2026-12-27T16:00:00Z',
      updatedAt: '2026-12-26T02:00:00Z',
      editUrl: '/quizzes/qz-1/manage?classId=cls-11a1&subjectId=subj-cs',
      monitorUrl: '/classes/cls-11a1/dashboard?quizId=qz-1',
    },
    {
      id: 'asg-1',
      kind: 'EXAM_ASSIGNMENT',
      hasSupervision: false,
      title: 'Thực hành tổng hợp Python',
      classId: 'cls-11a2',
      className: 'Tin học 11A2',
      classStatus: 'ARCHIVED',
      subjectId: 'subj-cs',
      subjectName: 'Tin học',
      status: 'DRAFT',
      durationMinutes: null,
      maxScore: 10,
      questionCount: 5,
      attemptOrSubmissionCount: 0,
      openAt: null,
      closeAt: null,
      updatedAt: '2026-12-25T10:00:00Z',
      editUrl: '/exams/asg-1/manage',
      monitorUrl: '/exams/asg-1/manage?panel=grading',
    },
  ],
};

describe('Sidebar "Đề thi & Kiểm tra", ExamsHubPage & CreateExamModal', () => {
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

  it('shows 3 primary nav links (including Đề thi & Kiểm tra) for TEACHER/ADMIN and hides it for STUDENT', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/notifications') return [];
      if (path.startsWith('/api/v1/teacher/exams')) return SAMPLE_RESPONSE;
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

    // STUDENT must NOT see Đề thi & Kiểm tra or Ngân hàng câu hỏi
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

  it('renders ExamsHubPage merged items, supports class/status filtering, and shows Thử lại on error', async () => {
    let shouldFail = true;
    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/notifications') return [];
      if (path.startsWith('/api/v1/teacher/exams')) {
        if (shouldFail) throw new Error('Network error');
        return SAMPLE_RESPONSE;
      }
      return [];
    });

    renderExamsShell('/exams');

    // Error state with Retry button
    expect(await screen.findByText(/Không thể tải danh sách đề thi/i)).toBeInTheDocument();
    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));

    expect(await screen.findByText('Kiểm tra 15 phút SQL')).toBeInTheDocument();
    expect(screen.getByText('Thực hành tổng hợp Python')).toBeInTheDocument();
    expect(screen.getByText('Lưu trữ')).toBeInTheDocument();

    // Filter by class & status -> triggers query with params
    fireEvent.change(screen.getByLabelText('Lọc theo lớp học'), { target: { value: 'cls-11a1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đang mở' }));

    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(([p]) => String(p).includes('/api/v1/teacher/exams?classId=cls-11a1&status=PUBLISHED')),
      ).toBe(true);
    });
  });

  it('opens CreateExamModal with class selector only and navigates to QuizBuilder', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/notifications') return [];
      if (path.startsWith('/api/v1/teacher/exams')) return SAMPLE_RESPONSE;
      return [];
    });

    renderExamsShell('/exams');
    await screen.findByText('Kiểm tra 15 phút SQL');

    // Open modal -> only asks class, no PROCTORED/EXAM_ASSIGNMENT radio cards
    fireEvent.click(screen.getByRole('button', { name: /Tạo đề thi mới/i }));
    expect(await screen.findByLabelText('Chọn lớp áp dụng')).toHaveValue('cls-11a1');
    expect(screen.queryByRole('radiogroup')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục soạn đề' }));

    expect(await screen.findByText('Quiz Builder Mới')).toBeInTheDocument();
  });

  it('navigates to Proctored QuizBuilder from CreateExamModal and shows Tạo lớp mới when 0 active classes exist', async () => {
    let classesMode: 'active' | 'none' = 'active';
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/notifications') return [];
      if (path.startsWith('/api/v1/teacher/exams')) {
        return classesMode === 'active'
          ? SAMPLE_RESPONSE
          : {
              summary: { totalExams: 0, draftCount: 0, publishedCount: 0, closedCount: 0, proctoredCount: 0, examAssignmentCount: 0 },
              classes: [],
              items: [],
            };
      }
      return [];
    });

    const first = renderExamsShell('/exams');
    await screen.findByText('Kiểm tra 15 phút SQL');
    fireEvent.click(screen.getByRole('button', { name: /Tạo đề thi mới/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục soạn đề' }));
    expect(await screen.findByText('Quiz Builder Mới')).toBeInTheDocument();
    first.unmount();

    // Case 0 active classes -> shows "Tạo lớp mới" navigating to /classes
    classesMode = 'none';
    renderExamsShell('/exams');
    await screen.findByText(/Bạn chưa có lớp học đang hoạt động/i);
    fireEvent.click(screen.getByRole('button', { name: /Tạo đề thi mới/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Tạo lớp mới/i }));
    expect(await screen.findByText('Trang lớp học')).toBeInTheDocument();
  });
});
