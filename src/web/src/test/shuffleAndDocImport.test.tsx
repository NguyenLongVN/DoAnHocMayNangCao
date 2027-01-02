import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';
import { QuizBuilderPage } from '../pages/QuizBuilderPage';
import { AssignmentBuilderPage } from '../pages/AssignmentBuilderPage';

function renderQuizNew() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/classes/cls-1/quizzes/new']}>
        <Routes>
          <Route path="/classes/:classId/quizzes/new" element={<QuizBuilderPage />} />
          <Route path="/quizzes/:quizId/manage" element={<div>Đã lưu quiz</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderAssignmentNew() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/classes/cls-1/exams/new']}>
        <Routes>
          <Route path="/classes/:classId/exams/new" element={<AssignmentBuilderPage />} />
          <Route path="/exams/:assignmentId/manage" element={<div>Đã lưu bài tập</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Shuffle checkboxes & DocumentImportModal', () => {
  beforeEach(() => {
    useToastStore.setState({ items: [] });
    useAuthStore.setState({
      user: {
        id: 'teacher-1',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('toggles shuffle flags on QuizBuilderPage, previews sample shuffle, and imports DOCX/PDF questions', async () => {
    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-cs', ownerTeacherId: 'teacher-1', name: 'Tin học 11A1', status: 'ACTIVE' };
      }
      if (path.startsWith('/api/v1/topics')) {
        return [{ id: 'top-1', name: 'Cơ sở dữ liệu', depth: 1 }];
      }
      if (path.startsWith('/api/v1/questions?')) return [];
      if (path === '/api/v1/questions/import/parse' && init?.method === 'POST') {
        return {
          modeUsed: 'rule',
          fileName: 'de-sql.docx',
          totalDetected: 2,
          validCount: 1,
          warningCount: 1,
          suggestAiMode: false,
          globalWarnings: [],
          items: [
            {
              tempId: 'imp-1',
              orderIndex: 1,
              content: 'Lệnh SQL sắp xếp kết quả?',
              questionType: 'SINGLE',
              difficulty: 2,
              options: [
                { label: 'A', content: 'GROUP BY', isCorrect: false },
                { label: 'B', content: 'ORDER BY', isCorrect: false },
              ],
              correctAnswerText: null,
              explanation: 'Dùng ORDER BY.',
              validationErrors: ['Chưa chọn đáp án đúng cho câu trắc nghiệm.'],
            },
            {
              tempId: 'imp-2',
              orderIndex: 2,
              content: 'Lệnh SQL chọn cột?',
              questionType: 'SINGLE',
              difficulty: 1,
              options: [
                { label: 'A', content: 'SELECT', isCorrect: true },
                { label: 'B', content: 'DROP', isCorrect: false },
              ],
              correctAnswerText: null,
              explanation: null,
              validationErrors: [],
            },
          ],
        };
      }
      if (path === '/api/v1/questions/import/commit' && init?.method === 'POST') {
        return {
          importedCount: 2,
          questionIds: ['q-imp-1', 'q-imp-2'],
          addedToQuizCount: 0,
          createdQuestions: [
            {
              id: 'q-imp-1',
              content: 'Lệnh SQL sắp xếp kết quả?',
              questionType: 'SINGLE',
              difficulty: 2,
              options: [
                { label: 'A', content: 'GROUP BY', isCorrect: false },
                { label: 'B', content: 'ORDER BY', isCorrect: true },
              ],
              correctAnswerText: null,
              explanation: 'Dùng ORDER BY.',
              topicIds: ['top-1'],
            },
            {
              id: 'q-imp-2',
              content: 'Lệnh SQL chọn cột?',
              questionType: 'SINGLE',
              difficulty: 1,
              options: [
                { label: 'A', content: 'SELECT', isCorrect: true },
                { label: 'B', content: 'DROP', isCorrect: false },
              ],
              correctAnswerText: null,
              explanation: null,
              topicIds: ['top-1'],
            },
          ],
        };
      }
      if (path === '/api/v1/classes/cls-1/quizzes' && init?.method === 'POST') {
        return { id: 'quiz-99' };
      }
      return {};
    });

    renderQuizNew();
    await screen.findByText('Tin học 11A1 • 1 phần thi');

    // Toggle both shuffle flags off then back on
    const qShuffle = screen.getByLabelText(/Đảo thứ tự câu hỏi khi học sinh làm bài/i) as HTMLInputElement;
    const oShuffle = screen.getByLabelText(/Đảo thứ tự đáp án trắc nghiệm/i) as HTMLInputElement;
    expect(qShuffle.checked).toBe(true);
    expect(oShuffle.checked).toBe(true);
    fireEvent.click(qShuffle);
    expect(qShuffle.checked).toBe(false);
    fireEvent.click(qShuffle);
    expect(qShuffle.checked).toBe(true);

    // Open Hybrid ImportQuestionsModal
    fireEvent.click(screen.getByRole('button', { name: /Nhập từ DOCX \/ PDF/i }));
    const dialog = await screen.findByRole('dialog');
    const fileInput = within(dialog).getByLabelText('Chọn tệp Word hoặc PDF');
    const fakeDocx = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], 'de-sql.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    fireEvent.change(fileInput, { target: { files: [fakeDocx] } });
    const parseBtn = within(dialog).getByRole('button', { name: 'Phân tích tệp' });
    await waitFor(() => expect(parseBtn).not.toBeDisabled());
    fireEvent.click(parseBtn);

    // Preview step shows warning for missing answer and lets user mark option B to fix it
    expect(await within(dialog).findByText(/Cần kiểm tra: 1/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Chưa xác định được đáp án đúng/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByLabelText('Đáp án đúng câu 1 phương án B'));
    await waitFor(() => {
      expect(within(dialog).queryByText(/Chưa xác định được đáp án đúng/i)).toBeNull();
    });

    // Commit both questions into QuizBuilderPage
    fireEvent.click(within(dialog).getByRole('button', { name: /Lưu & thêm 2 câu vào đề thi/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(screen.getByDisplayValue('Lệnh SQL sắp xếp kết quả?')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Lệnh SQL chọn cột?')).toBeInTheDocument();

    // Open Preview Modal and click "Thử đảo đề mẫu"
    fireEvent.click(screen.getByRole('button', { name: /Xem trước đề/i }));
    const prevDialog = await screen.findByRole('dialog');
    expect(within(prevDialog).getByText('Đang bật đảo câu')).toBeInTheDocument();
    fireEvent.click(within(prevDialog).getByRole('button', { name: /Thử đảo đề mẫu/i }));
    expect(within(prevDialog).getByRole('button', { name: 'Thứ tự gốc' })).toBeInTheDocument();
    fireEvent.click(within(prevDialog).getByRole('button', { name: /Đóng hộp thoại/i }));

    // Save quiz and verify shuffleQuestions/shuffleOptions sent in payload
    fireEvent.change(screen.getByLabelText(/Tiêu đề bài kiểm tra/i), { target: { value: 'Đề SQL import' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));

    await waitFor(() => {
      expect(spy.mock.calls.some(([p, i]) => p === '/api/v1/classes/cls-1/quizzes' && i?.method === 'POST')).toBe(true);
    });
    const quizCall = spy.mock.calls.find(([p, i]) => p === '/api/v1/classes/cls-1/quizzes' && i?.method === 'POST');
    const body = JSON.parse(String(quizCall![1]?.body));
    expect(body.shuffleQuestions).toBe(true);
    expect(body.shuffleOptions).toBe(true);
  }, 15000);

  it('sends shuffleQuestions and shuffleOptions when saving AssignmentBuilderPage', async () => {
    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-cs', name: 'Tin học 11A1', status: 'ACTIVE' };
      }
      if (path.includes('/topics')) {
        return [{ id: 'top-1', name: 'SQL', depth: 1 }];
      }
      if (path === '/api/v1/classes/cls-1/assignments' && init?.method === 'POST') {
        return { id: 'asg-new', rowVersion: 1 };
      }
      if (path === '/api/v1/assignments/asg-new' && init?.method === 'PATCH') {
        return { id: 'asg-new', rowVersion: 2 };
      }
      return {};
    });

    renderAssignmentNew();
    await screen.findByLabelText(/Tiêu đề bài tập/i);

    fireEvent.change(screen.getByLabelText(/Tiêu đề bài tập/i), { target: { value: 'Bài tập đảo câu' } });
    fireEvent.change(screen.getByLabelText(/Hướng dẫn làm bài/i), { target: { value: 'Làm đủ các câu.' } });

    const qShuffle = screen.getByLabelText(/Đảo thứ tự câu hỏi khi học sinh làm bài/i) as HTMLInputElement;
    const oShuffle = screen.getByLabelText(/Đảo thứ tự đáp án trắc nghiệm/i) as HTMLInputElement;
    expect(qShuffle.checked).toBe(false);
    expect(oShuffle.checked).toBe(false);

    fireEvent.click(qShuffle);
    fireEvent.click(oShuffle);
    expect(qShuffle.checked).toBe(true);
    expect(oShuffle.checked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));

    await waitFor(() => {
      expect(spy.mock.calls.some(([p, i]) => p === '/api/v1/classes/cls-1/assignments' && i?.method === 'POST')).toBe(true);
    });
    const postCall = spy.mock.calls.find(([p, i]) => p === '/api/v1/classes/cls-1/assignments' && i?.method === 'POST');
    const postBody = JSON.parse(String(postCall![1]?.body));
    expect(postBody.shuffleQuestions).toBe(true);
    expect(postBody.shuffleOptions).toBe(true);
  });
});
