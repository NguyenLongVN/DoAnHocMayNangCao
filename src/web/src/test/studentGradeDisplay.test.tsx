import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AssignmentWorkPage } from '../pages/AssignmentWorkPage';
import { ClassDetailPage } from '../pages/ClassDetailPage';
import {
  getHomeworkProgressDisplay,
  getHomeworkProgressStatus,
} from '../lib/homeworkProgress';
import { useAuthStore } from '../stores/authStore';
import * as apiClient from '../lib/api-client';

function renderWithRouter(ui: React.ReactElement, initialEntry: string, routePath: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path={routePath} element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Student grade display & hidden score reasons', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'student-1',
        email: 'hs@gmail.com',
        fullName: 'Trần Gia Huy',
        sysRole: 'STUDENT',
        status: 'ACTIVE',
      },
      accessToken: 'tok',
      isBootstrapped: true,
      isAccountLocked: false,
    });
  });

  it('keeps DA_LAM progress status for GRADED while separating "Đã chấm" label', () => {
    expect(getHomeworkProgressStatus({ mySubmissionStatus: 'GRADED' })).toBe('DA_LAM');
    expect(getHomeworkProgressDisplay('DA_LAM', true).label).toBe('Đã chấm');
    expect(getHomeworkProgressDisplay('DA_LAM', false).label).toBe('Đã làm');
  });

  it('shows HOMEWORK score, maxScore, question scores (including 0) and feedback', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      assignment: {
        id: 'hw-1',
        classId: 'c1',
        createdBy: 't1',
        title: 'Bài tập Hàm số',
        assignmentType: 'HOMEWORK',
        maxScore: 10,
        status: 'PUBLISHED',
        publishGradesPolicy: 'AFTER_GRADING',
        showCorrectAnswers: false,
        rowVersion: 1,
      },
      questions: [
        { id: 'q1', position: 1, questionType: 'ESSAY', content: 'Câu hỏi 1', maxPoints: 6 },
        { id: 'q2', position: 2, questionType: 'ESSAY', content: 'Câu hỏi 2', maxPoints: 4 },
      ],
      draftSubmission: null,
      submittedVersions: [
        {
          id: 'sub-1',
          version: 1,
          status: 'GRADED',
          isLate: false,
          needsManualGrading: false,
          gradesPublished: false, // UI trusts score != null only
          score: 6,
          feedback: 'Làm khá tốt',
          textContent: 'Bài nộp',
          scanStatus: 'CLEAN',
          submittedAt: '2027-01-01T10:00:00Z',
          answers: [
            {
              id: 'a1',
              assignmentQuestionId: 'q1',
              questionVersion: 1,
              questionTypeSnapshot: 'ESSAY',
              contentSnapshot: 'Câu hỏi 1',
              maxPointsSnapshot: 6,
              selectedOptionIds: [],
              clientSeq: 1,
              gradingStatus: 'GRADED',
              awardedPoints: 6,
              feedback: 'Đúng hoàn toàn',
              updatedAt: '2027-01-01T10:00:00Z',
            },
            {
              id: 'a2',
              assignmentQuestionId: 'q2',
              questionVersion: 1,
              questionTypeSnapshot: 'ESSAY',
              contentSnapshot: 'Câu hỏi 2',
              maxPointsSnapshot: 4,
              selectedOptionIds: [],
              clientSeq: 2,
              gradingStatus: 'GRADED',
              awardedPoints: 0,
              feedback: 'Thiếu lập luận',
              updatedAt: '2027-01-01T10:00:00Z',
            },
          ],
        },
      ],
    });

    renderWithRouter(
      <AssignmentWorkPage />,
      '/assignments/hw-1/work',
      '/assignments/:assignmentId/work',
    );

    expect(await screen.findByText('Đã chấm')).toBeInTheDocument();
    expect(screen.getByText(/Điểm tối đa:/)).toBeInTheDocument();
    expect(screen.getByText('6 / 10')).toBeInTheDocument();
    expect(screen.getByText('6/6 điểm')).toBeInTheDocument();
    expect(screen.getByText('0/4 điểm')).toBeInTheDocument();
    expect(screen.getByText(/Đúng hoàn toàn/)).toBeInTheDocument();
    expect(screen.getByText(/Thiếu lập luận/)).toBeInTheDocument();
    expect(screen.getByText(/Làm khá tốt/)).toBeInTheDocument();
  });

  it('shows score 0 on HOMEWORK when API returns score = 0', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      assignment: {
        id: 'hw-zero',
        classId: 'c1',
        createdBy: 't1',
        title: 'Bài tập 0 điểm',
        assignmentType: 'HOMEWORK',
        maxScore: 10,
        status: 'PUBLISHED',
        publishGradesPolicy: 'AFTER_GRADING',
        showCorrectAnswers: false,
        rowVersion: 1,
      },
      questions: [],
      draftSubmission: null,
      submittedVersions: [
        {
          id: 'sub-0',
          version: 1,
          status: 'GRADED',
          isLate: false,
          needsManualGrading: false,
          gradesPublished: false,
          score: 0,
          feedback: 'Cần làm lại',
          textContent: 'Trả lời sai',
          scanStatus: 'CLEAN',
          submittedAt: '2027-01-01T10:00:00Z',
          answers: [],
        },
      ],
    });

    renderWithRouter(
      <AssignmentWorkPage />,
      '/assignments/hw-zero/work',
      '/assignments/:assignmentId/work',
    );

    expect(await screen.findByText('0 / 10')).toBeInTheDocument();
    expect(screen.queryByText('Điểm chưa được công bố')).toBeNull();
  });

  it.each([
    {
      label: 'NEVER takes top priority',
      policy: 'NEVER',
      status: 'SUBMITTED',
      assignmentStatus: 'PUBLISHED',
      closeAt: '2099-01-01T00:00:00Z',
      expected: 'Bài này không công bố điểm',
    },
    {
      label: 'AFTER_CLOSE before closeAt',
      policy: 'AFTER_CLOSE',
      status: 'SUBMITTED',
      assignmentStatus: 'PUBLISHED',
      closeAt: '2099-01-01T00:00:00Z',
      expected: 'Điểm được xem sau khi bài đóng',
    },
    {
      label: 'HOMEWORK not yet GRADED',
      policy: 'MANUAL',
      status: 'SUBMITTED',
      assignmentStatus: 'PUBLISHED',
      closeAt: null,
      expected: 'Đang chờ giáo viên chấm',
    },
    {
      label: 'HOMEWORK GRADED but unpublished',
      policy: 'MANUAL',
      status: 'GRADED',
      assignmentStatus: 'PUBLISHED',
      closeAt: null,
      expected: 'Điểm chưa được công bố',
    },
  ])('shows hidden score reason for HOMEWORK: $label', async (tc) => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      assignment: {
        id: 'hw-hid',
        classId: 'c1',
        createdBy: 't1',
        title: 'Bài tập ẩn điểm',
        assignmentType: 'HOMEWORK',
        maxScore: 10,
        status: tc.assignmentStatus,
        publishGradesPolicy: tc.policy,
        closeAt: tc.closeAt,
        showCorrectAnswers: false,
        rowVersion: 1,
      },
      questions: [],
      draftSubmission: null,
      submittedVersions: [
        {
          id: 'sub-hid',
          version: 1,
          status: tc.status,
          isLate: false,
          needsManualGrading: false,
          gradesPublished: false,
          score: null,
          feedback: null,
          textContent: 'Bài đã nộp',
          scanStatus: 'CLEAN',
          submittedAt: '2027-01-01T10:00:00Z',
          answers: [],
        },
      ],
    });

    renderWithRouter(
      <AssignmentWorkPage />,
      '/assignments/hw-hid/work',
      '/assignments/:assignmentId/work',
    );

    expect(await screen.findByText(tc.expected)).toBeInTheDocument();
  });

  it.each([
    {
      policy: 'NEVER',
      closeAt: '2099-01-01T00:00:00Z',
      expected: 'Bài này không công bố điểm',
    },
    {
      policy: 'AFTER_CLOSE',
      closeAt: '2099-01-01T00:00:00Z',
      expected: 'Điểm được xem sau khi bài đóng',
    },
    {
      policy: 'MANUAL',
      closeAt: null,
      expected: 'Điểm chưa được công bố',
    },
  ])('shows hidden score reason for EXAM with policy $policy', async (tc) => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      assignment: {
        id: 'ex-hid',
        classId: 'c1',
        createdBy: 't1',
        title: 'Đề kiểm tra',
        assignmentType: 'EXAM',
        maxScore: 10,
        status: 'PUBLISHED',
        publishGradesPolicy: tc.policy,
        closeAt: tc.closeAt,
        showCorrectAnswers: false,
        rowVersion: 1,
      },
      hasSubmitted: true,
      submittedAt: '2027-01-01T10:00:00Z',
      questions: [],
      draftSubmission: null,
      submittedVersions: [],
    });

    renderWithRouter(
      <AssignmentWorkPage />,
      '/exams/ex-hid/work',
      '/exams/:assignmentId/work',
    );

    expect(await screen.findByText(tc.expected)).toBeInTheDocument();
  });

  it('shows score 0 on EXAM even when gradesPublished flag is false', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      assignment: {
        id: 'ex-zero',
        classId: 'c1',
        createdBy: 't1',
        title: 'Đề kiểm tra 0 điểm',
        assignmentType: 'EXAM',
        maxScore: 10,
        status: 'CLOSED',
        publishGradesPolicy: 'AFTER_GRADING',
        showCorrectAnswers: false,
        rowVersion: 1,
      },
      hasSubmitted: true,
      questions: [],
      draftSubmission: null,
      submittedVersions: [
        {
          id: 'sub-ex-0',
          version: 1,
          status: 'GRADED',
          isLate: false,
          needsManualGrading: false,
          gradesPublished: false,
          score: 0,
          feedback: null,
          scanStatus: 'CLEAN',
          submittedAt: '2027-01-01T10:00:00Z',
          answers: [],
        },
      ],
    });

    renderWithRouter(
      <AssignmentWorkPage />,
      '/exams/ex-zero/work',
      '/exams/:assignmentId/work',
    );

    expect(await screen.findByText('Điểm bài kiểm tra · 0/10')).toBeInTheDocument();
  });

  it('shows mySubmissionScore (including 0) and "Đã chấm" on ClassDetailPage', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes/c1') {
        return {
          id: 'c1',
          subjectId: 's1',
          ownerTeacherId: 'teacher-1',
          joinCode: 'ABC123',
          name: 'Toán 12A1',
          status: 'ACTIVE',
          settings: '{}',
          rowVersion: 1,
        };
      }
      if (path === '/api/v1/classes/c1/assignments') {
        return [
          {
            id: 'hw-scored',
            classId: 'c1',
            createdBy: 'teacher-1',
            title: 'HW Có điểm',
            assignmentType: 'HOMEWORK',
            maxScore: 10,
            status: 'PUBLISHED',
            rowVersion: 1,
            mySubmissionStatus: 'GRADED',
            mySubmissionScore: 8.5,
          },
          {
            id: 'hw-zero',
            classId: 'c1',
            createdBy: 'teacher-1',
            title: 'HW 0 điểm',
            assignmentType: 'HOMEWORK',
            maxScore: 10,
            status: 'PUBLISHED',
            rowVersion: 1,
            mySubmissionStatus: 'GRADED',
            mySubmissionScore: 0,
          },
          {
            id: 'hw-ungraded',
            classId: 'c1',
            createdBy: 'teacher-1',
            title: 'HW Chờ chấm',
            assignmentType: 'HOMEWORK',
            maxScore: 10,
            status: 'PUBLISHED',
            rowVersion: 1,
            mySubmissionStatus: 'SUBMITTED',
            mySubmissionScore: null,
          },
        ];
      }
      return [];
    });

    renderWithRouter(
      <ClassDetailPage />,
      '/classes/c1?tab=assignments',
      '/classes/:classId',
    );

    expect(await screen.findByText('Điểm: 8,5/10')).toBeInTheDocument();
    expect(screen.getByText('Điểm: 0/10')).toBeInTheDocument();
    expect(screen.getAllByText('Đã chấm')).toHaveLength(2);
    expect(screen.getByText('Đã làm')).toBeInTheDocument();
  });

  it('shows mySubmissionScore for EXAM on ClassDetailPage quizzes tab and leaves /quizzes unchanged', async () => {
    const spy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes/c1') {
        return {
          id: 'c1',
          subjectId: 's1',
          ownerTeacherId: 'teacher-1',
          joinCode: 'ABC123',
          name: 'Toán 12A1',
          status: 'ACTIVE',
          settings: '{}',
          rowVersion: 1,
        };
      }
      if (path === '/api/v1/classes/c1/assignments') {
        return [
          {
            id: 'ex-1',
            classId: 'c1',
            createdBy: 'teacher-1',
            title: 'Kiểm tra 15p có điểm',
            assignmentType: 'EXAM',
            maxScore: 10,
            status: 'PUBLISHED',
            questionCount: 5,
            rowVersion: 1,
            mySubmissionStatus: 'SUBMITTED',
            mySubmissionScore: 9,
          },
          {
            id: 'ex-2',
            classId: 'c1',
            createdBy: 'teacher-1',
            title: 'Kiểm tra 15p ẩn điểm',
            assignmentType: 'EXAM',
            maxScore: 10,
            status: 'PUBLISHED',
            questionCount: 5,
            rowVersion: 1,
            mySubmissionStatus: 'SUBMITTED',
            mySubmissionScore: null,
          },
        ];
      }
      if (path === '/api/v1/classes/c1/quizzes') {
        return [
          {
            id: 'qz-1',
            title: 'Quiz thường',
            status: 'PUBLISHED',
            durationMinutes: 15,
            maxScore: 10,
            selectionMode: 'MANUAL',
          },
        ];
      }
      return [];
    });

    renderWithRouter(
      <ClassDetailPage />,
      '/classes/c1?tab=quizzes',
      '/classes/:classId',
    );

    expect(await screen.findByText('Điểm: 9/10')).toBeInTheDocument();
    expect(screen.getByText('Quiz thường')).toBeInTheDocument();
    expect(spy.mock.calls.filter(([p]) => String(p).includes('/result'))).toHaveLength(0);
  });
});
