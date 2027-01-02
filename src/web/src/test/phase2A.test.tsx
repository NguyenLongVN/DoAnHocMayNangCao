import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MaterialsTab } from '../components/class/MaterialsTab';
import { NotificationBell } from '../components/layout/NotificationBell';
import * as upload from '../lib/upload';
import { useAuthStore } from '../stores/authStore';
import * as api from '../lib/api-client';
import { ClassesPage } from '../pages/ClassesPage';
import { ClassDetailPage } from '../pages/ClassDetailPage';
import { AssignmentWorkPage } from '../pages/AssignmentWorkPage';
import { AttemptResultPage } from '../pages/AttemptResultPage';
import { QuizBuilderPage } from '../pages/QuizBuilderPage';

const cls = { id: 'c', subjectId: 's', ownerTeacherId: 't', name: 'Toán 11', status: 'ACTIVE', settings: '{}' };

function show(path: string, element: React.ReactElement, url = '/c') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path={path} element={element} />
          <Route path="/classes" element={<p>Danh sách lớp</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => useAuthStore.setState({
  user: { id: 'student', email: 'student@example.com', fullName: 'An', sysRole: 'STUDENT', status: 'ACTIVE' },
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAuthStore.setState({ user: null });
});

it('separates pending requests from enrolled classes and cancels only the selected request', async () => {
  const fetch = vi.spyOn(api, 'apiFetch').mockImplementation(async path =>
    path.endsWith('/classes') ? [{ ...cls, membershipStatus: 'PENDING', requestedAt: '2026-01-01T00:00:00Z' }] : []);
  show('/c', <ClassesPage />);
  expect(await screen.findByText('Đang chờ giáo viên duyệt')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: /Lớp tôi đang học/ })).toBeNull();
  expect(screen.queryByRole('link', { name: /Toán 11/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Hủy yêu cầu' }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/v1/classes/c/join-request', { method: 'DELETE' }));
});

it('asks before leaving and returns to the class list', async () => {
  const fetch = vi.spyOn(api, 'apiFetch').mockImplementation(async path =>
    path.endsWith('/members') ? [{ id: 'm', user_id: 'student', full_name: 'An', role: 'STUDENT', status: 'ACTIVE' }] : cls);
  show('/:classId', <ClassDetailPage />, '/c?tab=members');
  fireEvent.click(await screen.findByRole('button', { name: 'Rời lớp' }));
  expect(await screen.findByText(/mất quyền truy cập.*Toán 11/)).toBeInTheDocument();
  expect(fetch.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  expect(await screen.findByText('Danh sách lớp')).toBeInTheDocument();
});

it('keeps the latest result link available for a closed quiz in an archived class', async () => {
  vi.spyOn(api, 'apiFetch').mockImplementation(async path => {
    if (path.endsWith('/quizzes')) return [{ id: 'q', title: 'Kiểm tra', status: 'CLOSED', durationMinutes: 15,
      selectionMode: 'MANUAL', latestAttempt: { id: 'last', attemptNumber: 2, submittedAt: '2026-01-01T00:00:00Z' } }];
    if (path.endsWith('/assignments')) return [];
    return { ...cls, status: 'ARCHIVED' };
  });
  show('/:classId', <ClassDetailPage />, '/c?tab=quizzes');
  expect(await screen.findByRole('link', { name: 'Xem kết quả' })).toHaveAttribute('href', '/attempts/last/result');
  expect(screen.getByRole('button', { name: 'Bắt đầu làm bài' })).toBeDisabled();
});

it('confirms answered and skipped questions before submitting the four-step exam', async () => {
  const fetch = vi.spyOn(api, 'apiFetch').mockResolvedValue({
    assignment: { id: 'c', title: 'Đề thi', classId: 'c', assignmentType: 'EXAM', status: 'PUBLISHED' },
    questions: [1, 2].map(position => ({ id: 'q' + position, position, questionType: 'SHORT', content: 'Câu hỏi', maxPoints: 5 })),
    submittedVersions: [],
  });
  show('/:assignmentId', <AssignmentWorkPage />);
  fireEvent.change((await screen.findAllByRole('textbox'))[0], { target: { value: '42' } });
  fireEvent.click(screen.getByRole('button', { name: 'Nộp bài' }));
  expect(await screen.findByText(/Đã làm 1\/2 câu, bỏ trống 1 câu/)).toBeInTheDocument();
  expect(fetch.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận nộp bài' }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/v1/assignments/c/submit-answers', expect.objectContaining({ method: 'POST' })));
});

it('renders released four-step scores, answers and teacher feedback', async () => {
  vi.spyOn(api, 'apiFetch').mockResolvedValue({
    assignment: { id: 'c', classId: 'c', assignmentType: 'EXAM', maxScore: 10, status: 'CLOSED', showCorrectAnswers: true },
    questions: [{ id: 'q', position: 1, questionType: 'SHORT', content: '2+2', acceptedAnswers: ['4'], maxPoints: 10 }],
    submittedVersions: [{ id: 'sub', score: 10, gradesPublished: true, feedback: 'Tốt',
      answers: [{ assignmentQuestionId: 'q', textAnswer: '4', awardedPoints: 10 }] }],
  });
  show('/:assignmentId', <AssignmentWorkPage />);
  expect(await screen.findByText(/Điểm bài kiểm tra · 10\/10/)).toBeInTheDocument();
  expect(screen.getByText(/Nhận xét của giáo viên · Tốt/)).toBeInTheDocument();
  expect(screen.getByText('Đáp án đúng · 4')).toBeInTheDocument();
});

it('renders snapshot option labels and provisional results without internal IDs', async () => {
  vi.spyOn(api, 'apiFetch').mockResolvedValue({
    status: 'SUBMITTED', maxScore: 10, finalScore: 0, needsManualGrading: true,
    items: [{ snapshotId: 'q1', type: 'SINGLE', selectedOptionIds: ['uuid-a'], correctOptionIds: ['uuid-b'],
      maxPoints: 5, awardedPoints: 0, optionsSnapshot: [
        { id: 'uuid-a', label: 'A', content: 'Ba' }, { id: 'uuid-b', label: 'B', content: 'Bốn' },
      ] }, { snapshotId: 'q2', type: 'SHORT', gradingStatus: 'NEEDS_MANUAL', maxPoints: 5 }],
  });
  show('/:attemptId', <AttemptResultPage />);
  expect(await screen.findByText(/A\. Ba/)).toBeInTheDocument();
  expect(screen.getByText(/B\. Bốn/)).toBeInTheDocument();
  expect(screen.queryByText(/uuid-/)).toBeNull();
  expect(screen.getByText('Điểm trắc nghiệm tạm tính')).toBeInTheDocument();
  expect(screen.getByText('Đang chờ giáo viên chấm tự luận')).toBeInTheDocument();
});

it('shows the Vietnam release time for a hidden result', async () => {
  vi.spyOn(api, 'apiFetch').mockResolvedValue({ resultsHidden: true, policy: 'AFTER_CLOSE', closeAt: '2027-03-10T01:15:00Z' });
  show('/:attemptId', <AttemptResultPage />);
  expect(await screen.findByText(/10\/03\/2027 08:15/)).toBeInTheDocument();
});

it('links join requests to the members tab', async () => {
  useAuthStore.setState({ accessToken: 'token' });
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
  vi.spyOn(api, 'apiFetch').mockResolvedValue([{
    id: 'n', type: 'JOIN_REQUESTED', title: 'Yêu cầu vào lớp', body: 'An xin tham gia',
    isRead: false, payload: JSON.stringify({ classId: 'c' }), createdAt: '2026-01-01T00:00:00Z',
  }]);
  show('/c', <NotificationBell />);
  fireEvent.click(await screen.findByRole('button', { name: 'Thông báo (1 chưa đọc)' }));
  expect(screen.getByRole('link', { name: /Yêu cầu vào lớp/ })).toHaveAttribute('href', '/classes/c?tab=members');
});

it('blocks opening a material while scanning', async () => {
  vi.spyOn(api, 'apiFetch').mockResolvedValue([{ id: 'm', title: 'File', materialType: 'PDF',
    scanStatus: 'PENDING', createdAt: '2026-01-01T00:00:00Z' }]);
  show('/c', <MaterialsTab classId="c" subjectId="s" isTeacher={false} readOnly={false} />);
  expect(await screen.findByText('Đang kiểm tra an toàn')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Tải xuống/ })).toBeDisabled();
});

it('allows replacing a rejected file without marking the work complete', async () => {
  vi.spyOn(api, 'apiFetch').mockResolvedValue({
    assignment: { id: 'c', title: 'Nộp tệp', classId: 'c', assignmentType: 'HOMEWORK', status: 'PUBLISHED' },
    questions: [], submittedVersions: [{ id: 'old', status: 'SUBMITTED', scanStatus: 'REJECTED', textContent: 'Bản cũ' }],
  });
  show('/:assignmentId', <AssignmentWorkPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Tệp bị từ chối');
  expect(screen.queryByText('Đã nộp')).toBeNull();
  expect(await screen.findByDisplayValue('Bản cũ')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Nộp bài' })).toBeDisabled();
  fireEvent.change(document.getElementById('legacy-sub-file')!, { target: { files: [new File(['pdf'], 'new.pdf')] } });
  expect(screen.getByRole('button', { name: 'Nộp bài' })).toBeEnabled();
});

it('blocks confirmation while the answer file is uploading', async () => {
  vi.spyOn(api, 'apiFetch').mockResolvedValue({
    assignment: { id: 'c', title: 'Đề thi', classId: 'c', assignmentType: 'EXAM', status: 'PUBLISHED' },
    questions: [{ id: 'file', position: 1, questionType: 'FILE', content: 'Gửi tệp', maxPoints: 5 }], submittedVersions: [],
  });
  let finish!: (result: { objectKey: string; mimeType: string }) => void;
  vi.spyOn(upload, 'presignAndUploadFile').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  show('/:assignmentId', <AssignmentWorkPage />);
  const button = await screen.findByRole('button', { name: 'Nộp bài' });
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['pdf'], 'answer.pdf')] } });
  expect(button).toBeDisabled();
  finish({ objectKey: 'saved.pdf', mimeType: 'application/pdf' });
  await waitFor(() => expect(button).toBeEnabled());
});

it.each([
  ['PUBLISHED', true], ['PUBLISHED', false], ['DRAFT', false],
] as const)('hydrates the matrix and enforces draft-only edits for %s (locked %s)', async (status, hasAttempts) => {
  let currentStatus = status;
  const fetch = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
    if (path.endsWith('/revoke') && init?.method === 'POST') {
      currentStatus = 'DRAFT';
      return { id: 'c', status: 'DRAFT', rowVersion: 3 };
    }
    if (path.endsWith('/preview')) return {
      hasAttempts, quizQuestions: [], questions: [],
      quiz: { id: 'c', classId: 'c', title: 'Ma trận', status: currentStatus, selectionMode: 'MATRIX', rowVersion: 2,
        maxScore: 10, durationMinutes: 30, maxAttempts: 1, maxViolations: 9, autoSubmitOnLimit: false,
        showResultPolicy: 'NEVER', strictClose: true, shuffleQuestions: false, shuffleOptions: false, showCorrectAnswers: false,
        matrix: [{ topicId: 'topic', difficulty: 2, count: 4, pointsPerQuestion: 2.5 }] },
    };
    if (path.includes('/available-count')) return { count: 7 };
    if (path.includes('/topics')) return [{ id: 'topic', name: 'Đại số', depth: 1 }];
    if (path.includes('/questions')) return [];
    if (init?.method === 'PATCH') return { id: 'c', rowVersion: 3 };
    return cls;
  });
  show('/:quizId', <QuizBuilderPage />);
  expect(await screen.findByText('7 câu khả dụng')).toBeInTheDocument();
  const topic = screen.getByLabelText('Chủ đề ô 1') as HTMLSelectElement;
  expect(topic).toHaveValue('topic');
  const titleInput = screen.getByDisplayValue('Ma trận') as HTMLInputElement;

  if (status !== 'DRAFT') {
    expect(topic).toBeDisabled();
    expect(titleInput).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Lưu thay đổi đề thi' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Thu hồi về nháp để sửa' })).toBeInTheDocument();
    return;
  }

  expect(topic.disabled).toBe(hasAttempts);
  expect(screen.getByDisplayValue('4')).toBeInTheDocument();
  fireEvent.change(titleInput, { target: { value: 'Tên mới' } });
  const points = screen.getByDisplayValue('2.5');
  fireEvent.change(points, { target: { value: '2.49' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xuất bản ngay' }));
  expect(await screen.findByText(/Tổng điểm các câu \(9[.,]96\) phải bằng thang điểm/)).toBeInTheDocument();
  expect(fetch.mock.calls.some(([p]) => String(p).endsWith('/publish'))).toBe(false);
  fireEvent.change(points, { target: { value: '2.5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xuất bản ngay' }));
  await waitFor(() => expect(fetch.mock.calls.filter(([, o]) => o?.method).map(([, o]) => o?.method)).toEqual(['PATCH', 'POST']));
  const patch = JSON.parse(String(fetch.mock.calls.find(([, o]) => o?.method === 'PATCH')![1]?.body));
  expect(patch.title).toBe('Tên mới');
  expect(patch).not.toHaveProperty('matrix');
  expect(patch).not.toHaveProperty('questions');
});
