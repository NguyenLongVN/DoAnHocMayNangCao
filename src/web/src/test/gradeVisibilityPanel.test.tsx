import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AssignmentGradingPanel } from '../components/assignment/AssignmentGradingPanel';
import * as apiClient from '../lib/api-client';

function renderPanel(assignmentId = 'a1') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AssignmentGradingPanel assignmentId={assignmentId} />
    </QueryClientProvider>,
  );
}

describe('AssignmentGradingPanel grade visibility & auto-selection hydration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    {
      label: 'legacy ungraded AFTER_GRADING -> checked',
      kind: 'legacy',
      policy: 'AFTER_GRADING',
      status: 'SUBMITTED',
      needsManualGrading: false,
      gradesPublished: false,
      expectedChecked: true,
    },
    {
      label: 'legacy ungraded MANUAL -> unchecked',
      kind: 'legacy',
      policy: 'MANUAL',
      status: 'SUBMITTED',
      needsManualGrading: false,
      gradesPublished: true,
      expectedChecked: false,
    },
    {
      label: 'legacy graded unpublished (AFTER_GRADING) -> unchecked',
      kind: 'legacy',
      policy: 'AFTER_GRADING',
      status: 'GRADED',
      needsManualGrading: false,
      gradesPublished: false,
      expectedChecked: false,
    },
    {
      label: 'legacy graded published (MANUAL) -> checked',
      kind: 'legacy',
      policy: 'MANUAL',
      status: 'GRADED',
      needsManualGrading: false,
      gradesPublished: true,
      expectedChecked: true,
    },
    {
      label: 'question-based ungraded AFTER_GRADING -> checked',
      kind: 'questions',
      policy: 'AFTER_GRADING',
      status: 'SUBMITTED',
      needsManualGrading: true,
      gradesPublished: false,
      expectedChecked: true,
    },
    {
      label: 'question-based ungraded MANUAL -> unchecked',
      kind: 'questions',
      policy: 'MANUAL',
      status: 'SUBMITTED',
      needsManualGrading: true,
      gradesPublished: true,
      expectedChecked: false,
    },
    {
      label: 'question-based graded unpublished (AFTER_GRADING) -> unchecked',
      kind: 'questions',
      policy: 'AFTER_GRADING',
      status: 'GRADED',
      needsManualGrading: false,
      gradesPublished: false,
      expectedChecked: false,
    },
    {
      label: 'question-based graded published (MANUAL) -> checked',
      kind: 'questions',
      policy: 'MANUAL',
      status: 'GRADED',
      needsManualGrading: false,
      gradesPublished: true,
      expectedChecked: true,
    },
  ])('sets initial publish checkbox correctly: $label', async (tc) => {
    const answers =
      tc.kind === 'questions'
        ? [
            {
              id: 'ans-1',
              assignmentQuestionId: 'q-1',
              questionTypeSnapshot: 'ESSAY',
              contentSnapshot: 'Câu tự luận',
              maxPointsSnapshot: 10,
              textAnswer: 'Bài làm',
              gradingStatus: tc.needsManualGrading ? 'NEEDS_MANUAL' : 'GRADED',
              awardedPoints: tc.needsManualGrading ? null : 7,
              feedback: tc.needsManualGrading ? null : 'Ổn',
            },
          ]
        : [];

    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      assignment: {
        id: 'a1',
        classId: 'c1',
        maxScore: 10,
        publishGradesPolicy: tc.policy,
      },
      stats: {
        totalStudents: 1,
        submittedCount: 1,
        unsubmittedCount: 0,
        pendingGradingCount: tc.status === 'GRADED' ? 0 : 1,
        gradedCount: tc.status === 'GRADED' ? 1 : 0,
      },
      questions: [],
      students: [
        {
          studentId: 's1',
          fullName: 'Nguyễn An',
          email: 'an@gmail.com',
          hasSubmitted: true,
          latestSubmission: {
            id: 'sub-1',
            version: 1,
            status: tc.status,
            isLate: false,
            needsManualGrading: tc.needsManualGrading,
            gradesPublished: tc.gradesPublished,
            score: tc.status === 'GRADED' ? 7 : null,
            feedback: tc.status === 'GRADED' ? 'Nhận xét' : null,
            textContent: tc.kind === 'legacy' ? 'Nội dung bài nộp' : null,
            scanStatus: 'CLEAN',
            submittedAt: '2027-01-01T10:00:00Z',
            answers,
          },
        },
      ],
    });

    renderPanel();

    const checkbox = await screen.findByRole('checkbox', { name: /Công bố điểm/ });
    if (tc.expectedChecked) {
      expect(checkbox).toBeChecked();
    } else {
      expect(checkbox).not.toBeChecked();
    }
  });

  it('hydrates auto-selected legacy student score/feedback/publish and sends publishGrades on save', async () => {
    let savedPublishGrades = false;
    const apiSpy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path, init) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { publishGrades?: boolean };
        savedPublishGrades = Boolean(body.publishGrades);
        return { ok: true };
      }
      return {
        assignment: {
          id: 'a1',
          classId: 'c1',
          maxScore: 10,
          publishGradesPolicy: 'MANUAL',
        },
        stats: {
          totalStudents: 1,
          submittedCount: 1,
          unsubmittedCount: 0,
          pendingGradingCount: 0,
          gradedCount: 1,
        },
        questions: [],
        students: [
          {
            studentId: 's1',
            fullName: 'Trần Bình',
            email: 'binh@gmail.com',
            hasSubmitted: true,
            latestSubmission: {
              id: 'sub-legacy-1',
              version: 1,
              status: 'GRADED',
              isLate: false,
              needsManualGrading: false,
              gradesPublished: savedPublishGrades,
              score: 8.5,
              feedback: 'Làm tốt',
              textContent: 'Bài tự luận nộp tay',
              scanStatus: 'CLEAN',
              submittedAt: '2027-01-01T10:00:00Z',
              answers: [],
            },
          },
        ],
      };
    });

    renderPanel();

    const scoreInput = await screen.findByLabelText('Điểm');
    const feedbackInput = screen.getByLabelText('Nhận xét');
    const checkbox = screen.getByRole('checkbox', { name: /Công bố điểm/ });

    await waitFor(() => {
      expect(scoreInput).toHaveValue(8.5);
      expect(feedbackInput).toHaveValue('Làm tốt');
      expect(checkbox).not.toBeChecked();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Lưu điểm' }));
    await waitFor(() => {
      expect(apiSpy.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
    });
    const firstPut = apiSpy.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(firstPut[0]).toBe('/api/v1/submissions/sub-legacy-1/grade');
    expect(JSON.parse(String(firstPut[1]?.body))).toEqual({
      score: 8.5,
      feedback: 'Làm tốt',
      publishGrades: false,
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Lưu điểm' })).toBeEnabled();
    });

    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu điểm' }));
    await waitFor(() => {
      expect(apiSpy.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(2);
    });
    const secondPut = apiSpy.mock.calls.filter(([, init]) => init?.method === 'PUT')[1];
    expect(JSON.parse(String(secondPut[1]?.body))).toEqual({
      score: 8.5,
      feedback: 'Làm tốt',
      publishGrades: true,
    });
  });

  it('hydrates auto-selected question-based student answer score/feedback/overall/publish on mount', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      assignment: {
        id: 'a2',
        classId: 'c1',
        maxScore: 10,
        publishGradesPolicy: 'AFTER_GRADING',
      },
      stats: {
        totalStudents: 1,
        submittedCount: 1,
        unsubmittedCount: 0,
        pendingGradingCount: 0,
        gradedCount: 1,
      },
      questions: [],
      students: [
        {
          studentId: 's1',
          fullName: 'Lê Chi',
          email: 'chi@gmail.com',
          hasSubmitted: true,
          latestSubmission: {
            id: 'sub-q-1',
            version: 1,
            status: 'GRADED',
            isLate: false,
            needsManualGrading: false,
            gradesPublished: false,
            score: 4,
            feedback: 'Nhận xét chung',
            scanStatus: 'CLEAN',
            submittedAt: '2027-01-01T10:00:00Z',
            answers: [
              {
                id: 'ans-1',
                assignmentQuestionId: 'q-1',
                questionTypeSnapshot: 'ESSAY',
                contentSnapshot: 'Trình bày ý kiến',
                maxPointsSnapshot: 5,
                textAnswer: 'Ý kiến của em',
                gradingStatus: 'GRADED',
                awardedPoints: 4,
                feedback: 'Tốt',
              },
            ],
          },
        },
      ],
    });

    renderPanel('a2');

    const scoreInput = await screen.findByLabelText('Điểm câu');
    await waitFor(() => {
      expect(scoreInput).toHaveValue(4);
      expect(screen.getByLabelText('Nhận xét câu')).toHaveValue('Tốt');
      expect(screen.getByLabelText('Nhận xét chung của giáo viên')).toHaveValue('Nhận xét chung');
      expect(screen.getByRole('checkbox', { name: /Công bố điểm/ })).not.toBeChecked();
    });
  });

  it('preserves dirty inputs on refetch with same student & version, reloads on new version or student switch', async () => {
    let subVersion = 1;
    let subId = 'sub-v1';
    let s1Score = 6;
    let s1Feedback = 'Bản cũ';
    let s1Published = false;

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async () => ({
      assignment: {
        id: 'a3',
        classId: 'c1',
        maxScore: 10,
        publishGradesPolicy: 'MANUAL',
      },
      stats: {
        totalStudents: 2,
        submittedCount: 2,
        unsubmittedCount: 0,
        pendingGradingCount: 0,
        gradedCount: 2,
      },
      questions: [],
      students: [
        {
          studentId: 's1',
          fullName: 'Học sinh Một',
          email: 'hs1@gmail.com',
          hasSubmitted: true,
          latestSubmission: {
            id: subId,
            version: subVersion,
            status: 'GRADED',
            isLate: false,
            needsManualGrading: false,
            gradesPublished: s1Published,
            score: s1Score,
            feedback: s1Feedback,
            textContent: 'Bài nộp HS 1',
            scanStatus: 'CLEAN',
            submittedAt: '2027-01-01T10:00:00Z',
            answers: [],
          },
        },
        {
          studentId: 's2',
          fullName: 'Học sinh Hai',
          email: 'hs2@gmail.com',
          hasSubmitted: true,
          latestSubmission: {
            id: 'sub-s2-v1',
            version: 1,
            status: 'GRADED',
            isLate: false,
            needsManualGrading: false,
            gradesPublished: true,
            score: 9,
            feedback: 'Xuất sắc',
            textContent: 'Bài nộp HS 2',
            scanStatus: 'CLEAN',
            submittedAt: '2027-01-01T11:00:00Z',
            answers: [],
          },
        },
      ],
    }));

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AssignmentGradingPanel assignmentId="a3" />
      </QueryClientProvider>,
    );

    const scoreInput = await screen.findByLabelText('Điểm');
    const feedbackInput = screen.getByLabelText('Nhận xét');
    const checkbox = screen.getByRole('checkbox', { name: /Công bố điểm/ });

    await waitFor(() => {
      expect(scoreInput).toHaveValue(6);
      expect(feedbackInput).toHaveValue('Bản cũ');
      expect(checkbox).not.toBeChecked();
    });

    // Teacher edits in-progress values
    fireEvent.change(scoreInput, { target: { value: '7.5' } });
    fireEvent.change(feedbackInput, { target: { value: 'Đang nhập dở' } });
    fireEvent.click(checkbox);

    // Trigger refetch with SAME student & SAME submission id:version (e.g. tab focus / save refetch)
    s1Score = 5;
    s1Feedback = 'Dữ liệu cũ trên server';
    s1Published = false;
    await qc.invalidateQueries({ queryKey: ['assignment-overview', 'a3'] });

    await waitFor(() => {
      expect(scoreInput).toHaveValue(7.5);
      expect(feedbackInput).toHaveValue('Đang nhập dở');
      expect(checkbox).toBeChecked();
    });

    // Refetch with a NEW submission version -> must re-hydrate
    subId = 'sub-v2';
    subVersion = 2;
    s1Score = 8;
    s1Feedback = 'Nộp lại v2';
    s1Published = false;
    await qc.invalidateQueries({ queryKey: ['assignment-overview', 'a3'] });

    await waitFor(() => {
      expect(scoreInput).toHaveValue(8);
      expect(feedbackInput).toHaveValue('Nộp lại v2');
      expect(checkbox).not.toBeChecked();
    });

    // Switching to another student -> must re-hydrate
    fireEvent.click(screen.getByRole('button', { name: /Học sinh Hai/ }));
    await waitFor(() => {
      expect(scoreInput).toHaveValue(9);
      expect(feedbackInput).toHaveValue('Xuất sắc');
      expect(checkbox).toBeChecked();
    });
  });
});
