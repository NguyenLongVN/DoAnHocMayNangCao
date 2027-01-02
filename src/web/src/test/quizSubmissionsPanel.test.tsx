import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { QuizSubmissionsPanel } from '../components/quiz/QuizSubmissionsPanel';

const apiFetchMock = vi.fn();

vi.mock('../lib/api-client', () => ({
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
  isApiError: () => false,
}));

function renderPanel() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <QuizSubmissionsPanel quizId="quiz-1" />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('QuizSubmissionsPanel', () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
  });

  it('displays student submission list with distinct statuses and grades an essay answer', async () => {
    apiFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/v1/quizzes/quiz-1/submissions') {
        return {
          quizId: 'quiz-1',
          quizTitle: 'Kiểm tra cuối kỳ 1',
          classId: 'cls-1',
          maxScore: 10,
          quizStatus: 'PUBLISHED',
          students: [
            {
              studentId: 'stu-1',
              fullName: 'Nguyễn Văn A',
              email: 'a@student.vn',
              attemptId: 'att-1',
              attemptNumber: 1,
              attemptStatus: 'SUBMITTED',
              gradingStatus: 'SUBMITTED_PENDING',
              startedAt: '2027-01-02T08:00:00Z',
              submittedAt: '2027-01-02T08:30:00Z',
              totalQuestions: 2,
              answeredCount: 2,
              mcqScore: 4,
              essayScore: null,
              totalScore: null,
              maxScore: 10,
              needsManualGrading: true,
              essayTotalCount: 1,
              essayGradedCount: 0,
              essayPendingCount: 1,
            },
            {
              studentId: 'stu-2',
              fullName: 'Trần Thị B',
              email: 'b@student.vn',
              attemptId: null,
              gradingStatus: 'NOT_STARTED',
              totalQuestions: 0,
              answeredCount: 0,
              mcqScore: null,
              essayScore: null,
              totalScore: null,
              maxScore: 10,
              needsManualGrading: false,
              essayTotalCount: 0,
              essayGradedCount: 0,
              essayPendingCount: 0,
            },
          ],
        };
      }

      if (url === '/api/v1/attempts/att-1/review') {
        return {
          attemptId: 'att-1',
          quizId: 'quiz-1',
          quizTitle: 'Kiểm tra cuối kỳ 1',
          classId: 'cls-1',
          className: 'Toán 11A3',
          studentId: 'stu-1',
          studentName: 'Nguyễn Văn A',
          studentEmail: 'a@student.vn',
          attemptNumber: 1,
          status: 'SUBMITTED',
          gradingStatus: 'SUBMITTED_PENDING',
          startedAt: '2027-01-02T08:00:00Z',
          submittedAt: '2027-01-02T08:30:00Z',
          maxScore: 10,
          mcqScore: 4,
          essayScore: null,
          finalScore: null,
          needsManualGrading: true,
          essayTotalCount: 1,
          essayGradedCount: 0,
          essayPendingCount: 1,
          items: [
            {
              answerId: 'ans-mcq',
              snapshotId: 'snap-1',
              position: 1,
              type: 'SINGLE',
              contentSnapshot: '1 + 1 = ?',
              maxPoints: 4,
              optionsSnapshot: [
                { id: 'opt-1', label: 'A', content: '2' },
                { id: 'opt-2', label: 'B', content: '3' },
              ],
              correctOptionIds: ['opt-1'],
              selectedOptionIds: ['opt-1'],
              status: 'GRADED',
              awardedPoints: 4,
              isCorrect: true,
              isManual: false,
            },
            {
              answerId: 'ans-essay',
              snapshotId: 'snap-2',
              position: 2,
              type: 'ESSAY',
              contentSnapshot: 'Giải phương trình x^2 - 4 = 0',
              maxPoints: 6,
              correctOptionIds: [],
              selectedOptionIds: [],
              textAnswer: 'x = 2 hoặc x = -2',
              gradingRubric: 'Nêu đủ 2 nghiệm',
              status: 'NEEDS_MANUAL',
              awardedPoints: null,
              isCorrect: null,
              graderFeedback: null,
              isManual: true,
            },
          ],
        };
      }

      if (url === '/api/v1/attempts/att-1/answers/ans-essay/grade' && init?.method === 'PATCH') {
        return {
          answerId: 'ans-essay',
          awardedPoints: 5.5,
          finalScore: 9.5,
          needsManualGrading: false,
        };
      }

      throw new Error(`Unexpected call: ${url}`);
    });

    renderPanel();

    expect(screen.getByText('DANH SÁCH BÀI NỘP')).toBeInTheDocument();
    expect(await screen.findByText('Nguyễn Văn A')).toBeInTheDocument();
    expect(screen.getByText('Trần Thị B')).toBeInTheDocument();
    expect(screen.getByText('Đã nộp - Chờ chấm')).toBeInTheDocument();
    expect(screen.getAllByText('Chưa làm bài').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: 'Chấm bài' }));

    expect(await screen.findByText('Giải phương trình x^2 - 4 = 0')).toBeInTheDocument();
    expect(screen.getByText('x = 2 hoặc x = -2')).toBeInTheDocument();

    const scoreInput = screen.getByPlaceholderText('Nhập điểm');
    const feedbackInput = screen.getByPlaceholderText('Nhận xét cho câu trả lời...');

    // Invalid > maxPoints (7 > 6) should NOT trigger PATCH
    fireEvent.change(scoreInput, { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: /Lưu điểm/i }));
    expect(apiFetchMock).not.toHaveBeenCalledWith(
      '/api/v1/attempts/att-1/answers/ans-essay/grade',
      expect.anything(),
    );

    // Valid decimal score & feedback
    fireEvent.change(scoreInput, { target: { value: '5.5' } });
    fireEvent.change(feedbackInput, { target: { value: 'Trình bày rõ ràng' } });
    fireEvent.click(screen.getByRole('button', { name: /Lưu điểm/i }));

    await waitFor(() => {
      expect(apiFetchMock).toHaveBeenCalledWith('/api/v1/attempts/att-1/answers/ans-essay/grade', {
        method: 'PATCH',
        body: JSON.stringify({ awardedPoints: 5.5, feedback: 'Trình bày rõ ràng' }),
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /Quay lại danh sách bài nộp/i }));
    expect(await screen.findByText('DANH SÁCH BÀI NỘP')).toBeInTheDocument();
  });
});
