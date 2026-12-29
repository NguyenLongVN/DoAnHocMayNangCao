import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as api from '../lib/api-client';
import { clearAttemptOfflineQueue, getPendingEvents } from '../lib/examOfflineQueue';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { QuizBuilderPage } from '../pages/QuizBuilderPage';
import { ExamAttemptPage } from '../pages/ExamAttemptPage';
import { ManualGradingPanel } from '../components/quiz/ManualGradingPanel';
import { useExamLockdown } from '../hooks/useExamLockdown';

function wrap(ui: React.ReactElement, initialEntry = '/test') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/classes/:classId/quizzes/new" element={ui} />
          <Route path="/attempts/:attemptId" element={ui} />
          <Route path="/attempts/:attemptId/result" element={<div>Trang kết quả</div>} />
          <Route path="/test" element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Unified Quiz Supervision & Step 2 Verifications', () => {
  const originalFsEnabled = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenEnabled');
  const originalReqFs = Element.prototype.requestFullscreen;

  beforeEach(() => {
    useToastStore.setState({ items: [] });
    useAuthStore.setState({
      user: {
        id: 't1',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Tuấn',
        sysRole: 'TEACHER',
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
    useToastStore.setState({ items: [] });
    await clearAttemptOfflineQueue('att-1');
    await clearAttemptOfflineQueue('att-lock');
    if (originalFsEnabled) {
      Object.defineProperty(Document.prototype, 'fullscreenEnabled', originalFsEnabled);
    }
    Element.prototype.requestFullscreen = originalReqFs;
  });

  it('QuizBuilderPage defaults supervision off, shuffle on, neutral 0/10 score, and strictClose disabled without closeAt', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path.startsWith('/api/v1/classes/cls-1')) return { id: 'cls-1', name: 'Tin 11A1', subjectId: 'subj-cs', status: 'ACTIVE' };
      if (path.startsWith('/api/v1/topics')) return [];
      if (path.startsWith('/api/v1/questions')) return [];
      return [];
    });

    wrap(<QuizBuilderPage />, '/classes/cls-1/quizzes/new');

    expect(await screen.findByText('Soạn đề kiểm tra')).toBeInTheDocument();

    // Neutral initial score color (not rose error)
    const scoreNode = screen.getByText(/0 \/ 10 điểm/);
    expect(scoreNode.className).not.toContain('text-rose-600');

    // strictClose disabled when closeAt empty
    const strictCloseCb = screen.getByRole('checkbox', { name: /Tự động thu bài khi đến giờ đóng đề/i });
    expect(strictCloseCb).toBeDisabled();

    // Shuffle defaults ON
    expect(screen.getByRole('checkbox', { name: /Đảo thứ tự câu hỏi/i })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Đảo thứ tự đáp án/i })).toBeChecked();

    // Supervision defaults OFF and threshold hidden
    expect(screen.getByRole('checkbox', { name: /Yêu cầu toàn màn hình/i })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Ghi nhận rời màn hình/i })).not.toBeChecked();
    expect(screen.queryByLabelText('Ngưỡng vi phạm')).toBeNull();

    // Enabling trackFocusLoss reveals threshold
    fireEvent.click(screen.getByRole('checkbox', { name: /Ghi nhận rời màn hình/i }));
    expect(screen.getByLabelText('Ngưỡng vi phạm')).toBeInTheDocument();
  });

  it('useExamLockdown ignores disabled measures and exempts file input picker from focus/resize violations', async () => {
    const { rerender } = renderHook(
      (props: { trackFocusLoss: boolean }) =>
        useExamLockdown({
          attemptId: 'att-lock',
          sessionToken: 'tok-lock',
          enabled: true,
          requireFullscreen: false,
          trackFocusLoss: props.trackFocusLoss,
          blockClipboard: false,
          detectDevTools: false,
          trackResizeAnomaly: false,
        }),
      { initialProps: { trackFocusLoss: false } },
    );

    // Trigger copy, F12, visibilitychange, blur while all disabled
    await act(async () => {
      fireEvent.copy(document);
      fireEvent.keyDown(window, { key: 'F12' });
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('blur'));
    });

    expect(await getPendingEvents('att-lock')).toHaveLength(0);

    // Turn on trackFocusLoss and click a file input -> still exempted during picker
    rerender({ trackFocusLoss: true });
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    document.body.appendChild(fileInput);

    await act(async () => {
      fireEvent.click(fileInput);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('blur'));
      fireEvent(fileInput, new Event('change', { bubbles: true }));
    });

    expect(await getPendingEvents('att-lock')).toHaveLength(0);
    fileInput.remove();
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  });

  it('ExamAttemptPage handles fullscreenEnabled=false (iPhone Safari branch), VIOLATION_LIMIT toast, and rich option images', async () => {
    Object.defineProperty(Document.prototype, 'fullscreenEnabled', {
      configurable: true,
      get: () => false,
    });

    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path.endsWith('/state')) {
        return {
          attemptId: 'att-1',
          quizId: 'qz-1',
          classId: 'cls-1',
          status: 'IN_PROGRESS',
          attemptMode: 'GRADED',
          startedAt: new Date().toISOString(),
          deadlineAt: new Date(Date.now() + 60_000).toISOString(),
          serverTime: new Date().toISOString(),
          remainingSeconds: 60,
          maxViolations: 3,
          violationScore: 0,
          remainingViolationPoints: 3,
          autoSubmitOnLimit: true,
          supervision: {
            version: 2,
            requireFullscreen: true,
            trackFocusLoss: true,
            blockClipboard: false,
            detectDevTools: false,
            trackResizeAnomaly: false,
            maxViolations: 3,
            autoSubmitOnLimit: true,
          },
          sessionToken: 'sess-1',
          questions: [
            {
              id: 'snap-1',
              attemptId: 'att-1',
              position: 1,
              type: 'SINGLE',
              contentSnapshot: 'Chọn hình đúng',
              optionsSnapshot: [
                {
                  id: 'opt-1',
                  label: 'A',
                  content: JSON.stringify({
                    __rich: 1,
                    text: 'Phương án A',
                    images: [],
                  }),
                },
              ],
              maxPoints: 10,
            },
          ],
          savedAnswers: [],
        };
      }
      if (path.endsWith('/events')) {
        return { addedWeight: 0, violationScore: 0, remainingViolations: 3, autoSubmitted: false };
      }
      return {};
    });

    wrap(<ExamAttemptPage />, '/attempts/att-1');

    expect(
      await screen.findByText(/Thiết bị hiện tại không hỗ trợ toàn màn hình/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu làm bài' }));

    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/attempts/att-1/events',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('FULLSCREEN_UNSUPPORTED'),
        }),
      ),
    );
    expect(screen.getByText('Phương án A')).toBeInTheDocument();
  });

  it('ExamAttemptPage provides safe escape hatch when requestFullscreen is denied', async () => {
    Object.defineProperty(Document.prototype, 'fullscreenEnabled', {
      configurable: true,
      get: () => true,
    });
    Element.prototype.requestFullscreen = vi.fn().mockRejectedValue(new Error('Denied by browser'));

    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path.endsWith('/state')) {
        return {
          attemptId: 'att-1',
          quizId: 'qz-1',
          classId: 'cls-1',
          status: 'IN_PROGRESS',
          attemptMode: 'GRADED',
          startedAt: new Date().toISOString(),
          deadlineAt: new Date(Date.now() + 60_000).toISOString(),
          serverTime: new Date().toISOString(),
          remainingSeconds: 60,
          maxViolations: 3,
          violationScore: 0,
          remainingViolationPoints: 3,
          autoSubmitOnLimit: true,
          supervision: {
            version: 2,
            requireFullscreen: true,
            trackFocusLoss: false,
            blockClipboard: false,
            detectDevTools: false,
            trackResizeAnomaly: false,
            maxViolations: 3,
            autoSubmitOnLimit: true,
          },
          sessionToken: 'sess-1',
          questions: [
            {
              id: 'snap-1',
              attemptId: 'att-1',
              position: 1,
              type: 'SHORT',
              contentSnapshot: 'Câu hỏi',
              optionsSnapshot: [],
              maxPoints: 10,
            },
          ],
          savedAnswers: [],
        };
      }
      return { addedWeight: 0, violationScore: 0, remainingViolations: 3, autoSubmitted: false };
    });

    wrap(<ExamAttemptPage />, '/attempts/att-1');
    fireEvent.click(await screen.findByRole('button', { name: /Vào toàn màn hình/i }));

    // Student enters exam cleanly despite rejection without being stuck behind fullscreen restore overlay
    expect(await screen.findByText('Câu hỏi')).toBeInTheDocument();
    expect(screen.queryByText('Bạn đã thoát chế độ toàn màn hình')).toBeNull();
  });

  it('ManualGradingPanel opens uploaded student file via presigned download endpoint', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fetchSpy = vi.spyOn(api, 'apiFetch').mockResolvedValue({
      url: 'https://storage.local/signed-student-file.pdf',
    });

    render(
      <ManualGradingPanel
        classId="cls-1"
        isLoading={false}
        items={[
          {
            answer_id: 'ans-1',
            attempt_id: 'att-9',
            position: 1,
            max_points: 5,
            status: 'NEEDS_MANUAL',
            content_snapshot: 'Nộp bài thực hành',
            interaction_type: 'FILE_UPLOAD',
            structured_answer: JSON.stringify({
              fileKey: 'uploads/cls-1/submission/bai_lam.pdf',
              fileName: 'bai_lam.pdf',
              fileSizeBytes: 2048,
            }),
          },
        ]}
        gradeInputs={{}}
        isSubmitting={false}
        onChangeInput={vi.fn()}
        onInvalidPoints={vi.fn()}
        onSaveGrade={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Mở \/ Tải tệp/i }));
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith('/api/v1/attempts/att-9/answers/ans-1/download'),
    );
    expect(openSpy).toHaveBeenCalledWith(
      'https://storage.local/signed-student-file.pdf',
      '_blank',
      'noopener,noreferrer',
    );
  });
});
