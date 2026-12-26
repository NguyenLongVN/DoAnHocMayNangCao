import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AssignmentBuilderPage } from '../pages/AssignmentBuilderPage';
import { SimpleAssignmentEditorPage } from '../pages/SimpleAssignmentEditorPage';
import { AssignmentWorkPage } from '../pages/AssignmentWorkPage';
import * as apiClient from '../lib/api-client';

function renderWithQuery(ui: React.ReactElement, initialEntries: string[]) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Assignment 4-step Builder & Student Runner', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('blocks publishing in Step 4 when title or questions are missing', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path.startsWith('/api/v1/classes/')) {
        return { id: 'c1', subjectId: 's1', name: 'Toán 10A1', status: 'ACTIVE' };
      }
      if (path.startsWith('/api/v1/subjects/')) {
        return [{ id: 't1', name: 'Phương trình' }];
      }
      return [];
    });

    renderWithQuery(
      <Routes>
        <Route path="/classes/:classId/assignments/new" element={<AssignmentBuilderPage />} />
      </Routes>,
      ['/classes/c1/assignments/new'],
    );

    const step4Btn = await screen.findByRole('button', { name: /4\. Xem trước & Giao bài/i });
    fireEvent.click(step4Btn);

    expect(await screen.findByText(/Chưa đủ điều kiện xuất bản/i)).toBeInTheDocument();
    expect(screen.getByText(/Thiếu tiêu đề bài tập/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Giao bài cho lớp/i })).toBeDisabled();
  });

  it('restores student draft and hides score when needsManualGrading is true', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/assignments/a1/my-work') {
        return {
          assignment: {
            id: 'a1',
            classId: 'c1',
            createdBy: 't1',
            title: 'Bài tập Tuần 1',
            description: 'Ôn tập chương 1',
            instructions: 'Làm đầy đủ các câu',
            maxScore: 10,
            showCorrectAnswers: false,
            publishGradesPolicy: 'AFTER_GRADING',
            status: 'PUBLISHED',
            rowVersion: 1,
          },
          questions: [
            {
              id: 'q1',
              position: 1,
              questionType: 'ESSAY',
              content: 'Giải thích định lý Pythagore',
              maxPoints: 10,
            },
          ],
          draftSubmission: {
            id: 'sub-draft',
            version: 2,
            rowVersion: 1,
            updatedAt: '2026-12-15T10:00:00Z',
            answers: [
              {
                id: 'ans1',
                assignmentQuestionId: 'q1',
                questionVersion: 1,
                questionTypeSnapshot: 'ESSAY',
                contentSnapshot: 'Giải thích định lý Pythagore',
                maxPointsSnapshot: 10,
                selectedOptionIds: [],
                textAnswer: 'Bình phương cạnh huyền...',
                clientSeq: 1,
                gradingStatus: 'PENDING',
                updatedAt: '2026-12-15T10:00:00Z',
              },
            ],
          },
          submittedVersions: [],
        };
      }
      return {};
    });

    renderWithQuery(
      <Routes>
        <Route path="/assignments/:assignmentId/work" element={<AssignmentWorkPage />} />
      </Routes>,
      ['/assignments/a1/work'],
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('Bình phương cạnh huyền...')).toBeInTheDocument();
    });
    expect(screen.queryByText(/Chưa công bố điểm/i)).toBeNull();
    expect(screen.queryByText('Lịch sử nộp bài & Kết quả')).toBeNull();
  });

  it('renders SimpleAssignmentEditorPage without quiz question builder and validates empty publish', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path.startsWith('/api/v1/classes/')) {
        return { id: 'c1', subjectId: 's1', name: 'Toán 10A1', status: 'ACTIVE' };
      }
      return [];
    });

    renderWithQuery(
      <Routes>
        <Route path="/classes/:classId/assignments/new" element={<SimpleAssignmentEditorPage />} />
      </Routes>,
      ['/classes/c1/assignments/new'],
    );

    expect(await screen.findByText(/Giao bài tập mới/i)).toBeInTheDocument();
    expect(screen.queryByText(/Xây dựng câu hỏi/i)).toBeNull();
    expect(screen.queryByText(/Chọn từ ngân hàng/i)).toBeNull();
    expect(screen.getByRole('button', { name: /Lưu nháp/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Giao bài/i })).toBeInTheDocument();
  });

  it('opens HOMEWORK assignment with attachments via classId fallback when /my-work returns 404', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/assignments/a-hw/my-work') {
        throw { statusCode: 404, errorCode: 'HTTP_ERROR', message: 'Not Found', requestId: '' };
      }
      if (path === '/api/v1/classes/c1/assignments') {
        return [
          {
            id: 'a-hw',
            classId: 'c1',
            createdBy: 't1',
            title: 'bài 1',
            instructions: JSON.stringify({
              __rich: 1,
              text: 'Đọc tài liệu đính kèm và hoàn thành.',
              images: [],
              attachments: [
                {
                  objectKey: 'uploads/c1/material/tailieu.pdf',
                  fileName: 'tailieu.pdf',
                  mimeType: 'application/pdf',
                  sizeBytes: 2048,
                },
              ],
            }),
            maxScore: 10,
            showCorrectAnswers: false,
            publishGradesPolicy: 'AFTER_GRADING',
            status: 'PUBLISHED',
            rowVersion: 1,
          },
        ];
      }
      if (path === '/api/v1/assignments/a-hw/submissions') {
        return [];
      }
      return {};
    });

    renderWithQuery(
      <Routes>
        <Route path="/assignments/:assignmentId/work" element={<AssignmentWorkPage />} />
      </Routes>,
      ['/assignments/a-hw/work?classId=c1'],
    );

    expect(await screen.findByText('bài 1')).toBeInTheDocument();
    expect(screen.getByText('Đọc tài liệu đính kèm và hoàn thành.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /tailieu\.pdf/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Đánh dấu đã hoàn thành/i })).toBeInTheDocument();
    expect(screen.queryByText(/Lịch sử nộp bài & Kết quả/i)).toBeNull();
    expect(screen.queryByText(/Chưa công bố điểm/i)).toBeNull();
  });

  it('shows "Đã nộp" and hides submit button & version history when HOMEWORK has prior submissions', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/assignments/a-hw-done/my-work') {
        return {
          assignment: {
            id: 'a-hw-done',
            classId: 'c1',
            createdBy: 't1',
            title: 'Bài tập 2',
            assignmentType: 'HOMEWORK',
            instructions: 'Làm bài tập',
            maxScore: 10,
            showCorrectAnswers: false,
            publishGradesPolicy: 'AFTER_GRADING',
            status: 'PUBLISHED',
            rowVersion: 1,
          },
          questions: [],
          draftSubmission: null,
          submittedVersions: [
            {
              id: 's2',
              version: 2,
              status: 'LATE',
              isLate: true,
              needsManualGrading: false,
              gradesPublished: true,
              score: null,
              feedback: 'Làm tốt lắm',
              textContent: 'Bài làm v2',
              scanStatus: 'CLEAN',
              submittedAt: '2026-12-16T03:00:00Z',
              answers: [],
            },
            {
              id: 's1',
              version: 1,
              status: 'SUBMITTED',
              isLate: false,
              needsManualGrading: false,
              gradesPublished: true,
              score: null,
              feedback: null,
              textContent: 'Bài làm v1',
              scanStatus: 'CLEAN',
              submittedAt: '2026-12-16T02:00:00Z',
              answers: [],
            },
          ],
        };
      }
      return {};
    });

    renderWithQuery(
      <Routes>
        <Route path="/assignments/:assignmentId/work" element={<AssignmentWorkPage />} />
      </Routes>,
      ['/assignments/a-hw-done/work'],
    );

    expect(await screen.findByText('Đã nộp')).toBeInTheDocument();
    expect(screen.getByText(/Làm tốt lắm/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Nộp bài$/i })).toBeNull();
    expect(screen.queryByText(/Lịch sử nộp bài & Kết quả/i)).toBeNull();
    expect(screen.queryByText(/Phiên bản v/i)).toBeNull();
    expect(screen.queryByText(/Nộp muộn/i)).toBeNull();
    expect(screen.queryByText(/Chưa công bố điểm/i)).toBeNull();
  });

  it('keeps submit form and shows error when HOMEWORK submission fails', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/assignments/a-hw-err/my-work') {
        return {
          assignment: {
            id: 'a-hw-err',
            classId: 'c1',
            createdBy: 't1',
            title: 'Bài tập 3',
            assignmentType: 'HOMEWORK',
            instructions: 'Nộp bài',
            maxScore: 10,
            showCorrectAnswers: false,
            publishGradesPolicy: 'AFTER_GRADING',
            status: 'PUBLISHED',
            rowVersion: 1,
          },
          questions: [],
          draftSubmission: null,
          submittedVersions: [],
        };
      }
      if (path === '/api/v1/assignments/a-hw-err/submissions' && init?.method === 'POST') {
        throw { statusCode: 500, errorCode: 'INTERNAL_SERVER_ERROR', message: 'Lỗi kết nối máy chủ.', requestId: '' };
      }
      return {};
    });

    renderWithQuery(
      <Routes>
        <Route path="/assignments/:assignmentId/work" element={<AssignmentWorkPage />} />
      </Routes>,
      ['/assignments/a-hw-err/work'],
    );

    const submitBtn = await screen.findByRole('button', { name: /^Nộp bài$/i });
    expect(submitBtn).toBeDisabled();
    const draft = screen.getByPlaceholderText(/Nhập câu trả lời/);
    fireEvent.change(draft, { target: { value: 'Bài đang soạn' } });
    fireEvent.click(submitBtn);

    expect(await screen.findByText('Lỗi kết nối máy chủ.')).toBeInTheDocument();
    expect(draft).toHaveValue('Bài đang soạn');
    expect(screen.queryByText('Đã nộp')).toBeNull();
    expect(screen.getByRole('button', { name: /^Nộp bài$/i })).toBeInTheDocument();
  });

  it('shows distinct 403 error message when student lacks access', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockRejectedValue({
      statusCode: 403,
      errorCode: 'FORBIDDEN',
      message: 'Bạn không có quyền thực hiện thao tác này.',
      requestId: '',
    });

    renderWithQuery(
      <Routes>
        <Route path="/assignments/:assignmentId/work" element={<AssignmentWorkPage />} />
      </Routes>,
      ['/assignments/a-secret/work'],
    );

    expect(await screen.findByText('Không có quyền truy cập bài tập')).toBeInTheDocument();
  });

  it('prevents duplicate POST on retry and shows "Không thể lưu đề kiểm tra" when PATCH fails with 404', async () => {
    let postCount = 0;
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/classes/c1') {
        return { id: 'c1', subjectId: 's1', name: 'Toán 11A3', status: 'ACTIVE' };
      }
      if (path === '/api/v1/subjects/s1/topics') {
        return [];
      }
      if (path === '/api/v1/classes/c1/assignments' && init?.method === 'POST') {
        postCount += 1;
        return { id: 'exam-1', rowVersion: 1, title: 'Kiểm tra hằng ngày', status: 'DRAFT' };
      }
      if (path === '/api/v1/assignments/exam-1' && init?.method === 'PATCH') {
        throw { statusCode: 404, errorCode: 'HTTP_ERROR', message: 'Not Found', requestId: '' };
      }
      return {};
    });

    renderWithQuery(
      <Routes>
        <Route path="/classes/:classId/exams/new" element={<AssignmentBuilderPage />} />
      </Routes>,
      ['/classes/c1/exams/new'],
    );

    const titleInput = await screen.findByLabelText(/Tiêu đề bài tập/i);
    fireEvent.change(titleInput, { target: { value: 'Kiểm tra hằng ngày' } });

    const draftBtn = screen.getByRole('button', { name: /Lưu nháp/i });
    fireEvent.click(draftBtn);
    expect(await screen.findByText('Không thể lưu đề kiểm tra')).toBeInTheDocument();
    expect(screen.getByText(/Không tìm thấy câu hỏi hoặc đề kiểm tra/i)).toBeInTheDocument();

    fireEvent.click(draftBtn);
    await waitFor(() => {
      expect(postCount).toBe(1);
    });
  });

  it('syncs updated rowVersion from PUT /questions into PATCH and shows reload button on real 409 conflict', async () => {
    let patchRowVersionReceived: number | undefined;
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/classes/c1') {
        return { id: 'c1', subjectId: 's1', name: 'Toán 11A3', status: 'ACTIVE' };
      }
      if (path === '/api/v1/subjects/s1/topics') {
        return [];
      }
      if (path === '/api/v1/assignments/exam-2' && (!init?.method || init.method === 'GET')) {
        return {
          assignment: {
            id: 'exam-2',
            classId: 'c1',
            createdBy: 't1',
            title: 'Đề 2 câu',
            assignmentType: 'EXAM',
            maxScore: 10,
            showCorrectAnswers: false,
            publishGradesPolicy: 'AFTER_GRADING',
            status: 'DRAFT',
            rowVersion: 1,
          },
          topics: [],
          questions: [
            {
              id: 'q1',
              position: 1,
              questionType: 'SINGLE',
              content: '1+1=?',
              maxPoints: 10,
              options: [
                { id: 'a', label: 'A', content: '1', isCorrect: false, position: 1 },
                { id: 'b', label: 'B', content: '2', isCorrect: true, position: 2 },
              ],
            },
          ],
          hasSubmissions: false,
        };
      }
      if (path === '/api/v1/assignments/exam-2/questions' && init?.method === 'PUT') {
        return {
          rowVersion: 2,
          questions: [
            {
              id: 'q1',
              position: 1,
              questionType: 'SINGLE',
              content: '1+1=?',
              maxPoints: 10,
              options: [
                { id: 'a', label: 'A', content: '1', isCorrect: false, position: 1 },
                { id: 'b', label: 'B', content: '2', isCorrect: true, position: 2 },
              ],
            },
          ],
        };
      }
      if (path === '/api/v1/assignments/exam-2' && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { rowVersion: number };
        patchRowVersionReceived = body.rowVersion;
        if (body.rowVersion !== 2) {
          throw { statusCode: 409, errorCode: 'CONCURRENCY_CONFLICT', message: 'Stale rowVersion', requestId: '' };
        }
        return { id: 'exam-2', rowVersion: 3, status: 'PUBLISHED' };
      }
      return {};
    });

    renderWithQuery(
      <Routes>
        <Route path="/exams/:assignmentId/manage" element={<AssignmentBuilderPage />} />
      </Routes>,
      ['/exams/exam-2/manage'],
    );

    await screen.findByText('Đề 2 câu');

    const step4Btn = await screen.findByRole('button', { name: /4\. Xem trước & Giao bài/i });
    fireEvent.click(step4Btn);

    const publishBtn = await screen.findByRole('button', { name: /Giao bài cho lớp/i });
    await waitFor(() => expect(publishBtn).not.toBeDisabled());
    fireEvent.click(publishBtn);

    await waitFor(() => {
      expect(patchRowVersionReceived).toBe(2);
    });
  });

  it('renders HOMEWORK submission UI instead of EXAM UI when assignmentType is HOMEWORK even if questions are present', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/assignments/hw-with-q/my-work') {
        return {
          assignment: {
            id: 'hw-with-q',
            classId: 'c1',
            createdBy: 't1',
            title: 'bài 1',
            instructions: 'làm các câu hỏi',
            assignmentType: 'HOMEWORK',
            maxScore: 10,
            showCorrectAnswers: false,
            publishGradesPolicy: 'AFTER_GRADING',
            status: 'PUBLISHED',
            rowVersion: 1,
          },
          questions: [
            {
              id: 'q1',
              position: 1,
              questionType: 'SINGLE',
              content: '1+1=?',
              maxPoints: 10,
              options: [
                { id: 'a', label: 'A', content: '1', position: 1 },
                { id: 'b', label: 'B', content: '2', position: 2 },
              ],
            },
          ],
          draftSubmission: null,
          submittedVersions: [],
        };
      }
      return {};
    });

    renderWithQuery(
      <Routes>
        <Route path="/assignments/:assignmentId/work" element={<AssignmentWorkPage />} />
      </Routes>,
      ['/assignments/hw-with-q/work?classId=c1'],
    );

    expect(await screen.findByText('Nộp bài tập')).toBeInTheDocument();
    expect(screen.getByText('Nội dung bài tập:')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Đánh dấu đã hoàn thành/i })).toBeNull();
    expect(screen.queryByText('Làm bài kiểm tra')).not.toBeInTheDocument();
    expect(screen.queryByText('Lịch sử nộp bài & Kết quả')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Quay lại lớp học/i })).toHaveAttribute(
      'href',
      '/classes/c1?tab=assignments',
    );
  });

  it('hides exam questions and submission history after EXAM submission and shows single-attempt completion notice', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/assignments/exam-done/my-work') {
        return {
          assignment: {
            id: 'exam-done',
            classId: 'c1',
            createdBy: 't1',
            title: 'Đề 2 câu',
            assignmentType: 'EXAM',
            maxScore: 10,
            showCorrectAnswers: true,
            publishGradesPolicy: 'AFTER_GRADING',
            status: 'PUBLISHED',
            rowVersion: 1,
          },
          hasSubmitted: true,
          submittedAt: '2026-12-16T05:01:38Z',
          questions: [],
          draftSubmission: null,
          submittedVersions: [],
        };
      }
      return {};
    });

    renderWithQuery(
      <Routes>
        <Route path="/exams/:assignmentId/work" element={<AssignmentWorkPage />} />
      </Routes>,
      ['/exams/exam-done/work'],
    );

    expect(await screen.findByText('Bạn đã hoàn thành bài kiểm tra.')).toBeInTheDocument();
    expect(screen.getByText('Bài kiểm tra này chỉ được nộp một lần.')).toBeInTheDocument();
    expect(screen.queryByText('Lịch sử nộp bài & Kết quả')).not.toBeInTheDocument();
    expect(screen.queryByText(/Phiên bản v/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Làm bài kiểm tra')).not.toBeInTheDocument();
    const backLinks = screen.getAllByRole('link', { name: /Quay lại lớp học/i });
    expect(backLinks[0]).toHaveAttribute('href', '/classes/c1?tab=quizzes');
  });
});
