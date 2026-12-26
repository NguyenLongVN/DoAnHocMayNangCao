import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as apiClient from '../lib/api-client';
import { clearAttemptOfflineQueue, getPendingAnswers } from '../lib/examOfflineQueue';
import { useToastStore } from '../stores/toastStore';
import { ExamAttemptPage } from '../pages/ExamAttemptPage';
import { TeacherLearningPathsPage } from '../pages/TeacherLearningPathsPage';
import { AssignmentWorkPage } from '../pages/AssignmentWorkPage';
import { AssignmentGradingPanel } from '../components/assignment/AssignmentGradingPanel';
import { useExamLockdown } from '../hooks/useExamLockdown';
import { useExamTimer } from '../hooks/useExamTimer';

function show(path: string, element: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/test']}>
        <Routes>
          <Route path={path} element={element} />
          <Route path="/attempts/test/result" element={<div>Kết quả thi</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('P0 — bảo toàn bài làm và tiến độ', () => {
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    useToastStore.setState({ items: [] });
    await clearAttemptOfflineQueue('test');
  });

  it('keeps the final answer on network failure and incomplete acknowledgements, then retries', async () => {
    let attempts = 0;
    const api = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async path => {
      if (path.endsWith('/state')) return {
        status: 'IN_PROGRESS', attemptMode: 'PRACTICE', attemptId: 'test', sessionToken: 'practice-token',
        deadlineAt: new Date(Date.now() + 60000).toISOString(), serverTime: new Date().toISOString(),
        questions: [{ id: 'q', type: 'SHORT', contentSnapshot: 'Câu cuối', position: 1, maxPoints: 1 }],
        savedAnswers: [],
      };
      if (path.endsWith('/submit')) {
        attempts++;
        if (attempts === 1) throw new TypeError('offline');
        return { status: 'SUBMITTED', confirmedAnswerCount: attempts === 2 ? 0 : 1 };
      }
      throw new Error('offline');
    });
    show('/:attemptId', <ExamAttemptPage />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: '42' } });
    async function submit() {
      fireEvent.click(screen.getByRole('button', { name: 'Nộp bài' }));
      fireEvent.click(await screen.findByRole('button', { name: /Chắc chắn nộp bài/ }));
    }
    for (let i = 1; i <= 2; i++) {
      await submit();
      await waitFor(() => expect(useToastStore.getState().items.filter(t => t.tone === 'error')).toHaveLength(i));
      expect(useToastStore.getState().items.at(-1)?.description).toContain('Chưa đồng bộ được 1 câu trả lời');
      expect(useToastStore.getState().items.some(t => t.tone === 'success')).toBe(false);
      expect(await getPendingAnswers('test')).toMatchObject([{ textAnswer: '42' }]);
      expect(screen.queryByText('Kết quả thi')).toBeNull();
    }
    const options = api.mock.calls.find(([path]) => path.endsWith('/submit'))?.[1];
    expect(options?.headers).toMatchObject({ 'X-Exam-Session': 'practice-token' });
    expect(JSON.parse(String(options?.body)).finalAnswers[0]).toMatchObject({ textAnswer: '42', clientSeq: expect.any(Number) });
    await submit();
    expect(await screen.findByText('Kết quả thi')).toBeInTheDocument();
    expect(await getPendingAnswers('test')).toHaveLength(0);
  });

  it('keeps the lockdown callbacks and server clock stable while entering the exam', () => {
    vi.useFakeTimers();
    const serverTime = new Date().toISOString();
    const deadlineAt = new Date(Date.now() + 30000).toISOString();
    const { result, rerender } = renderHook((enteredExam: boolean) => {
      const lockdown = useExamLockdown({ attemptId: 'test', enabled: false, sessionToken: null,
        requireFullscreen: false, blockClipboard: false });
      const seconds = useExamTimer({ enabled: true, enteredExam, serverTime, deadlineAt, onTimeExpired: vi.fn() });
      return { lockdown, seconds };
    }, { initialProps: false });
    const first = result.current.lockdown;
    act(() => vi.advanceTimersByTime(4000));
    rerender(true);
    expect(result.current.seconds).toBe(26);
    expect(result.current.lockdown).toBe(first);
  });

  it('retries autosave and sends heartbeats across one-second countdown renders', async () => {
    vi.useFakeTimers();
    let saves = 0;
    let heartbeats = 0;
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async path => {
      if (path.endsWith('/state')) return {
        status: 'IN_PROGRESS', attemptMode: 'GRADED', attemptId: 'test', sessionToken: 'graded-token',
        deadlineAt: new Date(Date.now() + 60000).toISOString(), serverTime: new Date().toISOString(),
        questions: [{ id: 'q', type: 'SHORT', contentSnapshot: 'Câu cuối', position: 1, maxPoints: 1 }],
        savedAnswers: [],
      };
      if (path.endsWith('/heartbeat')) heartbeats++;
      if (path.endsWith('/answers')) {
        if (++saves === 1) throw new TypeError('offline');
        return { saved: 1 };
      }
      return {};
    });
    await act(async () => { show('/:attemptId', <ExamAttemptPage />); });
    fireEvent.click(screen.getByRole('button', { name: /Vào toàn màn hình/ }));
    await act(async () => {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: '42' } });
    });
    for (let i = 0; i < 11; i++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      if (i === 2) expect(saves).toBe(2);
    }
    expect(heartbeats).toBe(1);
    expect(await getPendingAnswers('test')).toHaveLength(0);
  });

  it('hydrates existing stages and omits items on title-only edits', async () => {
    const api = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async path => {
      if (path.endsWith('/learning-paths')) return [{
        id: 'lp', title: 'Lộ trình cũ', status: 'PUBLISHED', rowVersion: 4, createdAt: new Date().toISOString(),
        studentId: 'st', source: 'AI', items: [{ id: 'item', topicId: 'topic', itemType: 'PRACTICE_QUIZ',
          reason: 'Ôn chương một', targetQuizId: 'quiz', status: 'IN_PROGRESS', priorityOrder: 1 }],
      }];
      if (path.includes('/topics')) return [{ id: 'topic', name: 'Chương một' }];
      if (path.endsWith('/members')) return [];
      return { subjectId: 'subject' };
    });
    show('/:classId', <TeacherLearningPathsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Chỉnh sửa nội dung' }));
    expect(screen.getByDisplayValue('Ôn chương một')).toBeInTheDocument();
    expect(screen.getByLabelText('Loại chặng 1')).toHaveValue('PRACTICE_QUIZ');
    fireEvent.click(screen.getByRole('button', { name: 'Xóa chặng' }));
    expect(await screen.findByText('Xóa chặng học tập?')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Hủy' }).at(-1)!);
    fireEvent.change(screen.getByDisplayValue('Lộ trình cũ'), { target: { value: 'Đổi tên' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu chỉnh sửa' }));
    await waitFor(() => expect(api.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(true));
    const body = JSON.parse(String(api.mock.calls.find(([, o]) => o?.method === 'PATCH')![1]?.body));
    expect(body.title).toBe('Đổi tên');
    expect(body).not.toHaveProperty('items');
  });

  it('allows explicit zero, skips blanks on draft save and blocks publication', async () => {
    const api = vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      assignment: { classId: 'test', maxScore: 10 }, stats: {}, questions: [],
      students: [{ studentId: 's', fullName: 'An', hasSubmitted: true, latestSubmission: {
        id: 'sub', status: 'SUBMITTED', needsManualGrading: true, submittedAt: new Date().toISOString(),
        answers: ['a', 'b'].map(id => ({ id, questionTypeSnapshot: 'ESSAY', contentSnapshot: id,
          gradingStatus: 'NEEDS_MANUAL', maxPointsSnapshot: 5, awardedPoints: null })),
      } }],
    });
    show('/:id', <AssignmentGradingPanel assignmentId="test" />);
    const inputs = await screen.findAllByRole('spinbutton');
    fireEvent.change(inputs[0], { target: { value: '0' } });
    expect(screen.getByText('Còn 1 câu chưa nhập điểm')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Lưu kết quả chấm' });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Công bố điểm/ }));
    fireEvent.click(save);
    await waitFor(() => expect(api.mock.calls.some(([, o]) => o?.method === 'PUT')).toBe(true));
    const body = JSON.parse(String(api.mock.calls.find(([, o]) => o?.method === 'PUT')![1]?.body));
    expect(body.answers).toEqual([{ submissionAnswerId: 'a', awardedPoints: 0, feedback: '' }]);
    expect(body.publishGrades).toBe(false);
  });

  it.each(['PENDING', 'CLEAN'])('shows the file name and limits downloads for %s', async scanStatus => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      assignment: { classId: 'test', maxScore: 10 }, stats: {}, questions: [],
      students: [{ studentId: 's', fullName: 'An', hasSubmitted: true, latestSubmission: {
        id: 'sub', status: 'SUBMITTED', submittedAt: new Date().toISOString(), answers: [],
        fileName: 'Bài làm.pdf', fileSizeBytes: 42, scanStatus, attachmentKey: 'internal/path.pdf',
      } }],
    });
    show('/:id', <AssignmentGradingPanel assignmentId="test" />);
    const button = await screen.findByRole('button', { name: /Tải tệp bài nộp/ });
    expect(screen.getByText(/Bài làm.pdf.*42 byte/)).toBeInTheDocument();
    expect(screen.queryByText(/internal\/path/)).toBeNull();
    if (scanStatus === 'CLEAN') expect(button).toBeEnabled();
    else expect(button).toBeDisabled();
  });

  it('hides completion while homework has text or a file and preserves the draft', async () => {
    const api = vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      assignment: { id: 'test', classId: 'c', title: 'Bài đọc', status: 'PUBLISHED', assignmentType: 'HOMEWORK' },
      submittedVersions: [], questions: [],
    });
    show('/:assignmentId', <AssignmentWorkPage />);
    const mark = { name: 'Đánh dấu đã hoàn thành' };
    expect(await screen.findByRole('button', mark)).toBeInTheDocument();
    const input = screen.getByPlaceholderText(/Nhập câu trả lời/);
    fireEvent.change(input, { target: { value: 'Nháp' } });
    expect(screen.queryByRole('button', mark)).toBeNull();
    expect(input).toHaveValue('Nháp');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.change(document.getElementById('legacy-sub-file')!, { target: { files: [new File(['a'], 'a.pdf')] } });
    expect(screen.queryByRole('button', mark)).toBeNull();
    expect(api.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false);
  });

  it('renders only the opening time when the exam is not open', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      assignment: { title: 'Kiểm tra', status: 'NOT_OPENED', openAt: '2027-01-01T02:05:00Z' },
    });
    show('/:assignmentId', <AssignmentWorkPage />);
    expect(await screen.findByText('Bài kiểm tra chưa mở — mở lúc 01/01/2027 09:05')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nộp bài' })).toBeNull();
  });
});
