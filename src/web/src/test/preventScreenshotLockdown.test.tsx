import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as api from '../lib/api-client';
import { clearAttemptOfflineQueue } from '../lib/examOfflineQueue';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { QuizBuilderPage } from '../pages/QuizBuilderPage';
import { ExamAttemptPage } from '../pages/ExamAttemptPage';
import { ExamWatermark } from '../components/exam/ExamWatermark';
import { ExamRules, defaults } from '../components/exam/Supervision';

describe('PreventScreenshot supervision, Watermark & Privacy Shield', () => {
  beforeEach(() => {
    useToastStore.setState({ items: [] });
    useAuthStore.setState({
      user: {
        id: 'stu-1',
        email: 'an.nguyen@gmail.com',
        fullName: 'Nguyễn Văn An',
        sysRole: 'STUDENT',
        status: 'ACTIVE',
      },
      accessToken: 'tok',
      isBootstrapped: true,
      isAccountLocked: false,
    });
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    await clearAttemptOfflineQueue('att-ss-1');
    useAuthStore.setState({ user: null });
  });

  it('QuizBuilderPage toggles preventScreenshot in POST payload and ExamRules displays it', async () => {
    useAuthStore.setState({
      user: { id: 't-1', email: 't@gmail.com', fullName: 'Thầy Nam', sysRole: 'TEACHER', status: 'ACTIVE' },
    });

    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes/cls-1') return { id: 'cls-1', name: 'Tin 11A1', subjectId: 'subj-1', status: 'ACTIVE' };
      if (path.startsWith('/api/v1/topics')) return [];
      if (path.startsWith('/api/v1/questions')) return [];
      if (path === '/api/v1/classes/cls-1/quizzes' && init?.method === 'POST') return { id: 'qz-new' };
      return [];
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/classes/cls-1/quizzes/new']}>
          <Routes>
            <Route path="/classes/:classId/quizzes/new" element={<QuizBuilderPage />} />
            <Route path="/quizzes/:quizId/manage" element={<div>Manage</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const titleInput = await screen.findByLabelText(/Tiêu đề bài kiểm tra/i);
    fireEvent.change(titleInput, { target: { value: 'Đề chống chụp màn hình' } });

    const toggle = screen.getByRole('checkbox', { name: /Chống chụp màn hình & gắn watermark truy vết/i });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => {
      const post = spy.mock.calls.find(([p, init]) => p === '/api/v1/classes/cls-1/quizzes' && init?.method === 'POST');
      expect(post).toBeTruthy();
      const body = JSON.parse(String(post![1]?.body)) as { preventScreenshot: boolean };
      expect(body.preventScreenshot).toBe(true);
    });

    cleanup();
    render(<ExamRules policy={{ ...defaults, preventScreenshot: true, maxViolations: 3, autoSubmitOnLimit: true }} />);
    expect(screen.getByText(/Chống chụp màn hình & gắn watermark truy vết/)).toBeInTheDocument();
  });

  it('ExamWatermark renders student trace info and self-heals on DOM removal or style tampering', async () => {
    const onTamper = vi.fn();
    render(
      <ExamWatermark
        active
        studentLabel="Nguyễn Văn An (an.nguyen@gmail.com)"
        attemptId="12345678-abcd-ef00"
        onTamper={onTamper}
      />,
    );

    const wm = await screen.findByTestId('exam-watermark');
    expect(wm).toHaveTextContent('Nguyễn Văn An (an.nguyen@gmail.com)');
    expect(wm).toHaveTextContent('12345678');

    // Tamper style (display: none) -> MutationObserver restores visibility & invokes onTamper
    act(() => {
      wm.style.display = 'none';
    });
    await waitFor(() => {
      expect(onTamper).toHaveBeenCalled();
      expect(wm.style.display).toBe('block');
    });

    // Tamper DOM removal -> remounts watermark overlay
    act(() => {
      wm.remove();
    });
    await waitFor(() => {
      expect(screen.getByTestId('exam-watermark')).toBeInTheDocument();
    });
  });

  it('ExamAttemptPage activates Privacy Shield on blur and reports SCREENSHOT_ATTEMPT on PrintScreen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/attempts/att-ss-1/state') {
        return {
          attemptId: 'att-ss-1',
          quizId: 'qz-ss-1',
          classId: 'cls-1',
          status: 'IN_PROGRESS',
          attemptMode: 'GRADED',
          startedAt: new Date().toISOString(),
          deadlineAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          serverTime: new Date().toISOString(),
          remainingSeconds: 900,
          maxViolations: 3,
          violationScore: 0,
          remainingViolationPoints: 3,
          autoSubmitOnLimit: true,
          sessionToken: 'tok-ss-1',
          supervision: {
            requireFullscreen: false,
            trackFocusLoss: false,
            blockClipboard: true,
            preventScreenshot: true,
            detectDevTools: false,
            trackResizeAnomaly: false,
          },
          questions: [
            {
              id: 'q1',
              attemptId: 'att-ss-1',
              position: 1,
              type: 'SINGLE',
              contentSnapshot: 'Câu hỏi bảo mật',
              optionsSnapshot: [
                { id: 'opt-1', label: 'A', content: 'Đúng' },
                { id: 'opt-2', label: 'B', content: 'Sai' },
              ],
              maxPoints: 10,
            },
          ],
          savedAnswers: [],
        };
      }
      if (path === '/api/v1/attempts/att-ss-1/events' && init?.method === 'POST') {
        return { addedWeight: 1, violationScore: 1, remainingViolations: 2, autoSubmitted: false };
      }
      return {};
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/attempts/att-ss-1']}>
          <Routes>
            <Route path="/attempts/:attemptId" element={<ExamAttemptPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByText('Câu hỏi bảo mật');
    expect(screen.getByTestId('exam-watermark')).toBeInTheDocument();

    // Blur window -> Privacy Shield immediately appears
    fireEvent(window, new Event('blur'));
    const shield = await screen.findByTestId('exam-privacy-shield');
    expect(shield).toHaveTextContent('Nội dung bài thi tạm ẩn để bảo vệ đề thi');

    // Focus back and dismiss shield
    fireEvent(window, new Event('focus'));
    fireEvent.click(await screen.findByRole('button', { name: 'Tiếp tục làm bài' }));
    await waitFor(() => expect(screen.queryByTestId('exam-privacy-shield')).toBeNull());

    // PrintScreen -> shows Privacy Shield & queues SCREENSHOT_ATTEMPT -> flushes to Backend
    fireEvent.keyDown(window, { key: 'PrintScreen', code: 'PrintScreen' });
    expect(await screen.findByTestId('exam-privacy-shield')).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2200);
    });

    await waitFor(() => {
      const eventCall = spy.mock.calls.find(([p]) => p === '/api/v1/attempts/att-ss-1/events');
      expect(eventCall).toBeTruthy();
      const body = JSON.parse(String(eventCall![1]?.body)) as { events: Array<{ violationType: string }> };
      expect(body.events.some((ev) => ev.violationType === 'SCREENSHOT_ATTEMPT')).toBe(true);
    });

    vi.useRealTimers();
  });
});
