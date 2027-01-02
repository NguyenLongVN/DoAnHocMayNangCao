import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import * as api from '../lib/api-client';
import { ClassesPage } from '../pages/ClassesPage';
import { ClassDetailPage } from '../pages/ClassDetailPage';

import { TeacherDashboardPage } from '../pages/TeacherDashboardPage';
import { TeacherLearningPathsPage } from '../pages/TeacherLearningPathsPage';
import { QuestionBankPage } from '../pages/QuestionBankPage';
import { QuestionEditorPage } from '../pages/QuestionEditorPage';
import { StudentSchedulePage } from '../pages/StudentSchedulePage';
import { AdminPage } from '../pages/AdminPage';
import { MasteryBadge, classifyMasteryStatus } from '../components/ui/MasteryBadge';

const cls = { id: 'c', subjectId: 's', ownerTeacherId: 't', name: 'Toán 11', status: 'ACTIVE', settings: '{}' };

function show(path: string, element: React.ReactElement, url = '/c') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path={path} element={element} />
          <Route path="/question-bank/new" element={<QuestionEditorPage />} />
          <Route path="/question-bank/:questionId/edit" element={<QuestionEditorPage />} />
          <Route path="/attempts/:id" element={<p>Phòng thi</p>} />
          <Route path="/classes" element={<p>Danh sách lớp</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => useAuthStore.setState({
  user: { id: 'student', email: 'student@example.com', fullName: 'An', sysRole: 'TEACHER', status: 'ACTIVE' },
}));
afterEach(() => { cleanup(); vi.restoreAllMocks(); useAuthStore.setState({ user: null }); });

it.each([
  [.8, .30, 'Thành thạo'],
  [.7999, .30, 'Chưa vững'],
  [.5, .30, 'Chưa vững'],
  [.499, .30, 'Cần củng cố'],
  [.99, .299, 'Chưa đủ dữ liệu'],
] as const)('classifies mastery %s with confidence %s', (score, confidence, label) => {
  render(<MasteryBadge status={classifyMasteryStatus(score, confidence)} />);
  expect(screen.getByText(label)).toBeInTheDocument();
});

it('distinguishes an unevaluated topic from weak mastery', async () => {
  vi.spyOn(api, 'apiFetch').mockImplementation(async path => {
    if (path.endsWith('/heatmap')) return { topics: [{ topic_id: 't', topic_name: 'Số học',
      evaluated_student_count: 0, total_active_students: 23, avg_confidence: null, avg_mastery: null }] };
    if (path.endsWith('/overview')) return { scoreDistribution: [], gradedAttempts: 0, pendingManualGrading: 2 };
    return [];
  });
  show('/:classId', <TeacherDashboardPage />);
  expect(await screen.findByText('Đã đánh giá 0/23 học sinh')).toBeInTheDocument();
  expect(screen.getByText('Chưa đủ dữ liệu')).toBeInTheDocument();
  expect(screen.queryByText('Cần củng cố')).toBeNull();
});

it('retries at-risk instead of reporting every student as stable', async () => {
  const load = vi.spyOn(api, 'apiFetch').mockImplementation(async path => {
    if (path.endsWith('/at-risk-students')) throw new Error('offline');
    return [];
  });
  show('/:classId', <TeacherDashboardPage />);
  fireEvent.click(await screen.findByText('Thử lại'));
  await waitFor(() => expect(load.mock.calls.filter(([path]) => path.endsWith('/at-risk-students'))).toHaveLength(2));
  expect(screen.queryByText(/Tất cả học sinh đang giữ/)).toBeNull();
});

it('retries a failed class list', async () => {
  vi.spyOn(api, 'apiFetch').mockRejectedValue(new Error('offline'));
  show('/:id', <ClassesPage />);
  expect(await screen.findByText('Thử lại')).toBeInTheDocument();
  expect(screen.queryByText(/Chưa có lớp/)).toBeNull();
});

it('replaces failed AI config skeleton with retry', async () => {
  vi.spyOn(api, 'apiFetch').mockRejectedValue(new Error('offline'));
  show('/:id', <AdminPage />);
  fireEvent.click(screen.getByText('Cấu hình AI'));
  expect(await screen.findByText(/Không thể tải cấu hình AI/)).toBeInTheDocument();
  expect(screen.getByText('Thử lại')).toBeInTheDocument();
});

it('shows all draft steps and stale warning before publish and confirms rejection', async () => {
  const load = vi.spyOn(api, 'apiFetch').mockImplementation(async path => {
    if (path.endsWith('/learning-paths')) return [{ id: 'draft', status: 'DRAFT', studentId: 's', title: 'Ôn số',
      isStale: true, masteryDrift: .08, createdAt: '2026-01-01T00:00:00Z',
      items: [{ id: 'i', itemType: 'REVIEW_MATERIAL', title: 'Phân số' }, { id: 'j', itemType: 'PRACTICE_QUIZ', title: 'Đại số' }] }];
    return [];
  });
  show('/:classId', <TeacherLearningPathsPage />);
  expect(await screen.findByText(/Dữ liệu đã cũ/)).toBeInTheDocument();
  expect(screen.getByText(/Phân số/)).toBeInTheDocument();
  expect(screen.getByText(/Đại số/)).toBeInTheDocument();
  expect(screen.getByText('Vẫn xuất bản')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
  expect(screen.getByText('Từ chối lộ trình?')).toBeInTheDocument();
  expect(load.mock.calls.some(([path]) => /publish|reject/.test(path))).toBe(false);
});

it('navigates from QuestionBankPage to QuestionEditorPage for create and edit without inline modal', async () => {
  vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
    if (path === '/api/v1/classes') {
      return [{ id: 'cls-1', subjectId: 's', ownerTeacherId: 'student', name: 'Toán 11A1', subjectName: 'Toán', status: 'ACTIVE', membershipStatus: 'ACTIVE' }];
    }
    if (path.endsWith('/subjects')) return [{ id: 's', code: 'TOAN', name: 'Toán' }];
    if (path.endsWith('/topics')) return [{ id: 't', name: 'Hàm số', depth: 1, slug: 'ham-so', isActive: true }];
    if (path.startsWith('/api/v1/questions?classId=')) {
      return [
        { id: 'q1', type: 'SINGLE', content: '2 + 2 = ?', difficulty: 1, version: 1, rowVersion: 1, status: 'ACTIVE', visibility: 'PRIVATE', createdBy: 'student' },
      ];
    }
    if (path === '/api/v1/questions/q1') {
      return {
        id: 'q1',
        subjectId: 's',
        classId: 'cls-1',
        rowVersion: 1,
        type: 'SINGLE',
        content: '2 + 2 = ?',
        difficulty: 1,
        explanation: 'Hai cộng hai bằng bốn.',
        visibility: 'PRIVATE',
        options: [
          { label: 'A', content: '4', isCorrect: true, position: 1 },
          { label: 'B', content: '3', isCorrect: false, position: 2 },
        ],
        topics: [{ topicId: 't', weight: 1 }],
      };
    }
    return [];
  });

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { unmount } = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/question-bank']}>
        <Routes>
          <Route path="/question-bank" element={<QuestionBankPage />} />
          <Route path="/question-bank/new" element={<QuestionEditorPage />} />
          <Route path="/question-bank/:questionId/edit" element={<QuestionEditorPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  // Edit link goes to /question-bank/q1/edit?classId=cls-1
  const editLink = await screen.findByRole('link', { name: 'Chỉnh sửa câu hỏi' });
  expect(editLink).toHaveAttribute('href', '/question-bank/q1/edit?classId=cls-1');

  // Create button navigates to QuestionEditorPage (no modal inside QuestionBankPage)
  const createBtn = await screen.findByRole('button', { name: /Thêm câu hỏi mới/i });
  await waitFor(() => expect(createBtn).toBeEnabled());
  fireEvent.click(createBtn);

  expect(await screen.findByRole('heading', { name: 'Tạo câu hỏi mới' })).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getAllByRole('radio')).toHaveLength(4);
  unmount();
});

it('does not start the exam timer before explicit confirmation', async () => {
  const load = vi.spyOn(api, 'apiFetch').mockImplementation(async path => {
    if (path.endsWith('/quizzes')) return [{ id: 'q', title: 'Đề số 1', status: 'PUBLISHED', durationMinutes: 25,
      maxAttempts: 2, maxViolations: 7, trackFocusLoss: true, showResultPolicy: 'AFTER_CLOSE' }];
    if (path.endsWith('/assignments')) return [];
    if (path.endsWith('/attempts')) return { attemptId: 'run' };
    return cls;
  });
  show('/:classId', <ClassDetailPage />, '/c?tab=quizzes');
  fireEvent.click(await screen.findByText('Bắt đầu làm bài'));
  expect(screen.getByText(/7 điểm vi phạm/)).toBeInTheDocument();
  expect(load.mock.calls.some(([path]) => path.endsWith('/attempts'))).toBe(false);
  fireEvent.click(screen.getByText('Xác nhận bắt đầu'));
  expect(await screen.findByText('Phòng thi')).toBeInTheDocument();
});

it('places a long exam on its closing day, resumes the live attempt and separates past study slots', async () => {
  const now = new Date();
  const lastWeek = new Date(now.getTime() - 8 * 86400000).toISOString();
  const common = { subjectId: 's', subjectName: 'Toán', classId: 'c', className: '11A', startAt: lastWeek };
  vi.spyOn(api, 'apiFetch').mockResolvedValue({ events: [
    { ...common, id: 'q', eventType: 'QUIZ_WINDOW', title: 'Đề dài ngày', status: 'IN_PROGRESS',
      actionUrl: '/attempts/live', endAt: now.toISOString() },
    { ...common, id: 'r', eventType: 'STUDY_PLAN', title: 'Ôn bài cũ', status: 'TODO', actionUrl: '/c' },
  ] });
  show('/:id', <StudentSchedulePage />);
  expect(await screen.findByText('Đang làm dở')).toBeInTheDocument();
  expect(screen.getByText('Tiếp tục làm bài')).toHaveAttribute('href', '/attempts/live');
  expect(screen.getByText(/Hạn đóng/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Dòng thời gian/ }));
  const past = screen.getByRole('heading', { name: 'Đã qua' }).closest('section')!;
  expect(within(past).getByText('Ôn bài cũ')).toBeInTheDocument();
  expect(within(past).getByText(/Khung giờ gợi ý/)).toBeInTheDocument();
});

it('requires an explanation before voiding an attempt', async () => {
  const load = vi.spyOn(api, 'apiFetch').mockImplementation(async path => {
    if (path.endsWith('/quizzes')) return [{ id: 'q', title: 'Kiểm tra cuối kỳ' }];
    if (path.endsWith('/quizzes/q/violations')) return [{ attempt_id: 'run', decision: 'VALID', full_name: 'An',
      final_score: 7, max_score: 10, status: 'SUBMITTED', violation_score: 3 }];
    return [];
  });
  show('/:classId', <TeacherDashboardPage />, '/c?tab=violations');
  fireEvent.click(await screen.findByText('Xem và xử lý'));
  fireEvent.click(screen.getByText('Hủy bài'));
  const confirm = screen.getByRole('button', { name: 'Hủy kết quả' });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Lý do hủy kết quả/), { target: { value: 'Sai quy định' } });
  fireEvent.click(confirm);
  await waitFor(() => expect(load).toHaveBeenCalledWith('/api/v1/attempts/run/decision', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ decision: 'VOID', reason: 'Sai quy định' }),
  })));
});
