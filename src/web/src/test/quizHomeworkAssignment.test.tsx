import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';
import { ClassDetailPage } from '../pages/ClassDetailPage';
import { QuizBuilderPage } from '../pages/QuizBuilderPage';
import { AssignmentWorkPage } from '../pages/AssignmentWorkPage';
import { ExamAttemptPage } from '../pages/ExamAttemptPage';

describe('Quiz Homework Assignments (QUIZ_HOMEWORK)', () => {
  beforeEach(() => {
    useToastStore.setState({ items: [] });
    useAuthStore.setState({
      accessToken: 'tok-test',
      user: {
        id: 'teacher-1',
        email: 'teacher@gmail.com',
        fullName: 'Cô Lan',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('allows choosing FILE_SUBMISSION vs QUIZ_HOMEWORK in ClassDetailPage and navigates to QuizBuilderPage', async () => {
    const captured: { createdBody: Record<string, unknown> | null } = { createdBody: null };
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes/cls-1') {
        return {
          id: 'cls-1',
          subjectId: 'subj-cs',
          subjectName: 'Tin học 11',
          ownerTeacherId: 'teacher-1',
          name: '11A1 Tin học',
          joinCode: 'TIN11A',
          status: 'ACTIVE',
        };
      }
      if (path === '/api/v1/classes/cls-1/assignments' && (!init || init.method !== 'POST')) {
        return [
          {
            id: 'asg-file-1',
            classId: 'cls-1',
            createdBy: 'teacher-1',
            title: 'Bài tập nộp báo cáo PDF',
            assignmentType: 'HOMEWORK',
            status: 'PUBLISHED',
            maxScore: 10,
            showCorrectAnswers: false,
            publishGradesPolicy: 'AFTER_GRADING',
            rowVersion: 1,
            submittedStudentCount: 3,
          },
          {
            id: 'asg-qh-existing',
            classId: 'cls-1',
            createdBy: 'teacher-1',
            title: 'Bài tập câu hỏi CSDL',
            assignmentType: 'QUIZ_HOMEWORK',
            linkedQuizId: 'quiz-hw-existing',
            questionCount: 5,
            durationMinutes: null,
            maxAttempts: null,
            status: 'PUBLISHED',
            maxScore: 10,
            showCorrectAnswers: true,
            publishGradesPolicy: 'IMMEDIATE',
            rowVersion: 1,
            submittedStudentCount: 2,
          },
        ];
      }
      if (path === '/api/v1/classes/cls-1/assignments' && init?.method === 'POST') {
        captured.createdBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return {
          id: 'asg-qh-new',
          linkedQuizId: 'quiz-hw-new',
          assignmentType: 'QUIZ_HOMEWORK',
          status: 'DRAFT',
        };
      }
      return [];
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/classes/cls-1?tab=assignments']}>
          <Routes>
            <Route path="/classes/:classId" element={<ClassDetailPage />} />
            <Route path="/quizzes/:quizId/manage" element={<div>Trang soạn câu hỏi bài tập</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Trắc nghiệm · 5 câu')).toBeInTheDocument();
    expect(screen.getByText('Nộp tệp')).toBeInTheDocument();

    // Click Giao bài tập mới -> modal shows 2 options
    fireEvent.click(screen.getByRole('button', { name: /Giao bài tập mới/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Bài tập nộp tệp / tự luận')).toBeInTheDocument();
    const quizCardRadio = within(dialog).getByDisplayValue('QUIZ_HOMEWORK');
    fireEvent.click(quizCardRadio);

    fireEvent.change(within(dialog).getByLabelText(/Tiêu đề bài tập/i), {
      target: { value: 'Bài tập Chương 2' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Tạo nháp & Soạn câu hỏi/i }));

    expect(await screen.findByText('Trang soạn câu hỏi bài tập')).toBeInTheDocument();
    expect(captured.createdBody).not.toBeNull();
    expect(captured.createdBody?.assignmentType).toBe('QUIZ_HOMEWORK');
    expect(captured.createdBody?.title).toBe('Bài tập Chương 2');
  });

  it('QuizBuilderPage hides exam password & supervision in HOMEWORK mode and supports Thu hồi về nháp để sửa', async () => {
    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes/cls-1') {
        return {
          id: 'cls-1',
          subjectId: 'subj-cs',
          subjectName: 'Tin học 11',
          ownerTeacherId: 'teacher-1',
          name: '11A1 Tin học',
          status: 'ACTIVE',
        };
      }
      if (path === '/api/v1/quizzes/quiz-hw-1/preview') {
        return {
          hasAttempts: false,
          linkedAssignmentId: 'asg-hw-1',
          quiz: {
            id: 'quiz-hw-1',
            classId: 'cls-1',
            title: 'Ôn tập SQL',
            description: 'Làm tại nhà',
            purpose: 'HOMEWORK',
            status: 'PUBLISHED',
            selectionMode: 'MANUAL',
            maxScore: 10,
            durationMinutes: null,
            maxAttempts: null,
            strictClose: false,
            shuffleQuestions: true,
            shuffleOptions: true,
            showResultPolicy: 'IMMEDIATE',
            showCorrectAnswers: true,
            maxViolations: 5,
            autoSubmitOnLimit: false,
            requireFullscreen: false,
            trackFocusLoss: false,
            blockClipboard: false,
            detectDevTools: false,
            trackResizeAnomaly: false,
            preventScreenshot: false,
            hasPassword: false,
            rowVersion: 2,
          },
          quizQuestions: [
            { questionId: 'q-1', position: 1, maxPoints: 10, sectionTitle: 'Phần 1' },
          ],
          questions: [
            {
              id: 'q-1',
              type: 'SINGLE',
              content: 'Lệnh nào truy vấn dữ liệu?',
              difficulty: 1,
              options: [
                { id: 'opt-1', label: 'A', content: 'SELECT', isCorrect: true, position: 1 },
                { id: 'opt-2', label: 'B', content: 'DELETE', isCorrect: false, position: 2 },
              ],
            },
          ],
        };
      }
      if (path === '/api/v1/assignments/asg-hw-1') {
        return {
          assignment: { id: 'asg-hw-1', classId: 'cls-1', title: 'Ôn tập SQL', status: 'PUBLISHED', rowVersion: 1 },
          studentAttempts: [
            {
              attemptId: 'att-1',
              studentId: 'stu-1',
              studentName: 'Nguyễn An',
              studentEmail: 'an@gmail.com',
              attemptNumber: 1,
              status: 'SUBMITTED',
              startedAt: '2027-01-01T08:00:00Z',
              submittedAt: '2027-01-01T08:05:00Z',
              finalScore: 10,
              maxScore: 10,
              needsManualGrading: false,
            },
          ],
        };
      }
      if (path.startsWith('/api/v1/topics')) return [{ id: 'top-1', name: 'SQL', depth: 1 }];
      if (path.startsWith('/api/v1/questions?')) return [];
      if (path === '/api/v1/quizzes/quiz-hw-1/revoke' && init?.method === 'POST') {
        return { id: 'quiz-hw-1', status: 'DRAFT' };
      }
      return {};
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/quizzes/quiz-hw-1/manage?classId=cls-1&assignmentId=asg-hw-1']}>
          <Routes>
            <Route path="/quizzes/:quizId/manage" element={<QuizBuilderPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/Soạn bài tập câu hỏi: Ôn tập SQL/i)).toBeInTheDocument();
    // Password & proctoring sections hidden
    expect(screen.queryByText(/Mật khẩu truy cập đề thi/i)).toBeNull();
    expect(screen.queryByText(/Bật tất cả giám sát/i)).toBeNull();
    // Student attempt score visible in PUBLISHED read-only view
    expect(await screen.findByText(/Nguyễn An/)).toBeInTheDocument();

    // Revoke to draft button works
    fireEvent.click(screen.getByRole('button', { name: /Thu hồi về nháp để sửa/i }));
    const confirmDialog = await screen.findByRole('dialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: /Xác nhận thu hồi về nháp/i }));

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith('/api/v1/quizzes/quiz-hw-1/revoke', { method: 'POST' });
    });
  });

  it('Student starts QUIZ_HOMEWORK from AssignmentWorkPage and runs ExamAttemptPage without countdown or supervision UI', async () => {
    useAuthStore.setState({
      accessToken: 'tok-stu',
      user: {
        id: 'stu-1',
        email: 'stu@gmail.com',
        fullName: 'Minh Anh',
        sysRole: 'STUDENT',
        status: 'ACTIVE',
      },
    });

    vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/assignments/asg-hw-1/my-work') {
        return {
          assignment: {
            id: 'asg-hw-1',
            classId: 'cls-1',
            createdBy: 'teacher-1',
            title: 'Bài tập SQL cơ bản',
            assignmentType: 'QUIZ_HOMEWORK',
            linkedQuizId: 'quiz-hw-1',
            maxScore: 10,
            status: 'PUBLISHED',
            showCorrectAnswers: true,
            publishGradesPolicy: 'IMMEDIATE',
            rowVersion: 1,
          },
          linkedQuiz: {
            id: 'quiz-hw-1',
            durationMinutes: null,
            maxAttempts: null,
            showAnswersAfterSubmit: true,
            selectionMode: 'MANUAL',
            questionCount: 1,
          },
          attempts: [],
          activeAttemptId: null,
          bestScore: null,
          questions: [],
          submittedVersions: [],
        };
      }
      if (path === '/api/v1/quizzes/quiz-hw-1/attempts' && init?.method === 'POST') {
        return {
          attemptId: 'att-hw-99',
          quizId: 'quiz-hw-1',
          classId: 'cls-1',
          title: 'Bài tập SQL cơ bản',
          purpose: 'HOMEWORK',
          linkedAssignmentId: 'asg-hw-1',
          hasTimeLimit: false,
          durationMinutes: null,
          closeAt: null,
          showAnswersAfterSubmit: true,
          status: 'IN_PROGRESS',
          attemptMode: 'GRADED',
          startedAt: '2027-01-01T08:00:00Z',
          deadlineAt: '2037-01-01T08:00:00Z',
          serverTime: '2027-01-01T08:00:00Z',
          remainingSeconds: 0,
          maxViolations: 5,
          violationScore: 0,
          remainingViolationPoints: 5,
          autoSubmitOnLimit: false,
          supervision: {
            requireFullscreen: false,
            trackFocusLoss: false,
            blockClipboard: false,
            detectDevTools: false,
            trackResizeAnomaly: false,
            preventScreenshot: false,
          },
          sessionToken: 'sess-hw-99',
          questions: [
            {
              id: 'snap-1',
              attemptId: 'att-hw-99',
              position: 1,
              type: 'SINGLE',
              contentSnapshot: 'Chọn câu đúng?',
              optionsSnapshot: [
                { id: 'o-1', label: 'A', content: 'Đúng' },
                { id: 'o-2', label: 'B', content: 'Sai' },
              ],
              maxPoints: 10,
            },
          ],
          savedAnswers: [],
        };
      }
      return {};
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/assignments/asg-hw-1/work?classId=cls-1']}>
          <Routes>
            <Route path="/assignments/:assignmentId/work" element={<AssignmentWorkPage />} />
            <Route path="/attempts/:attemptId" element={<ExamAttemptPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Bài tập SQL cơ bản')).toBeInTheDocument();
    expect(screen.getAllByText('Không giới hạn').length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu làm bài/i }));

    // Enters ExamAttemptPage in HOMEWORK mode directly (no rules modal, no violation badge, no countdown)
    expect(await screen.findByText('BÀI TẬP CÂU HỎI')).toBeInTheDocument();
    expect(screen.getByText('Không giới hạn thời gian')).toBeInTheDocument();
    expect(screen.queryByText(/Còn \d+ điểm vi phạm/i)).toBeNull();
    expect(screen.queryByText('PHÒNG THI GIÁM SÁT')).toBeNull();
    expect(screen.getByText('Chọn câu đúng?')).toBeInTheDocument();
  });
});
