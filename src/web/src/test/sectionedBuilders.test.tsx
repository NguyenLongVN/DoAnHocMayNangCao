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
          <Route path="/quizzes/:quizId/manage" element={<div>Đã lưu đề</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderAssignment(entry = '/classes/cls-1/exams/new') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/classes/:classId/exams/new" element={<AssignmentBuilderPage />} />
          <Route path="/exams/:assignmentId/manage" element={<AssignmentBuilderPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Sectioned Exam & Quiz Builders', () => {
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

  it('manages sections, updates counters, switches question kind preserving content, duplicates, reorders, and opens preview', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-cs', ownerTeacherId: 'teacher-1', name: 'Tin học 11A1', status: 'ACTIVE' };
      }
      if (path.startsWith('/api/v1/topics')) {
        return [{ id: 'top-1', name: 'Truy vấn SQL', depth: 1 }];
      }
      if (path.startsWith('/api/v1/questions?')) {
        return [];
      }
      return {};
    });

    renderQuizNew();
    await screen.findByText('Tin học 11A1 • 1 phần thi');

    // Add a SINGLE question in Phần 1 via the dashed bottom action bar
    fireEvent.click(screen.getByRole('button', { name: /\+ Thêm câu hỏi/i }));
    const tab1 = screen.getByRole('tab', { name: /Phần 1/i });
    expect(tab1).toHaveTextContent('1 câu • 1đ');

    // Type content and switch kind: SINGLE -> TRUE_FALSE_PRESET -> MULTI -> SHORT preserving content
    const contentBox = screen.getByLabelText('Nội dung câu 1');
    fireEvent.change(contentBox, { target: { value: 'SQL dùng để truy vấn CSDL?' } });

    const kindSelect = screen.getByLabelText('Dạng câu 1') as HTMLSelectElement;
    fireEvent.change(kindSelect, { target: { value: 'TRUE_FALSE_PRESET' } });
    expect((screen.getByLabelText('Nội dung câu 1') as HTMLTextAreaElement).value).toBe('SQL dùng để truy vấn CSDL?');
    expect(screen.getByRole('radio', { name: /Đúng/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Sai/i })).toBeInTheDocument();

    fireEvent.change(kindSelect, { target: { value: 'MULTI' } });
    expect(screen.getAllByRole('checkbox').length).toBeGreaterThanOrEqual(4);

    fireEvent.change(kindSelect, { target: { value: 'SHORT' } });
    expect((screen.getByLabelText('Nội dung câu 1') as HTMLTextAreaElement).value).toBe('SQL dùng để truy vấn CSDL?');
    expect(screen.getByLabelText('Đáp án chấp nhận 1 câu 1')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Đáp án chấp nhận 1 câu 1'), { target: { value: 'Đúng' } });

    // Duplicate question & change points on question 2, then reorder
    fireEvent.click(screen.getByRole('button', { name: 'Nhân bản câu' }));
    expect(screen.getByRole('tab', { name: /Phần 1/i })).toHaveTextContent('2 câu • 2đ');

    const content2 = screen.getByLabelText('Nội dung câu 2');
    fireEvent.change(content2, { target: { value: 'Câu hỏi đã nhân bản' } });

    const moveUpButtons = screen.getAllByRole('button', { name: 'Di chuyển lên' });
    fireEvent.click(moveUpButtons[1]);
    expect((screen.getByLabelText('Nội dung câu 1') as HTMLTextAreaElement).value).toBe('Câu hỏi đã nhân bản');

    // Add Phần 2 and switch back and forth
    fireEvent.click(screen.getByRole('button', { name: /Thêm phần thi/i }));
    const tab2 = screen.getByRole('tab', { name: /Phần 2/i });
    expect(tab2).toHaveAttribute('aria-selected', 'true');
    expect(tab2).toHaveTextContent('0 câu • 0đ');

    fireEvent.click(screen.getByRole('button', { name: /\+ Thêm câu hỏi/i }));
    fireEvent.change(screen.getByLabelText('Dạng câu 3'), { target: { value: 'TRUE_FALSE_PRESET' } });
    expect(screen.getByRole('tab', { name: /Phần 2/i })).toHaveTextContent('1 câu • 1đ');

    // Open Preview Modal and confirm both sections render
    fireEvent.click(screen.getByRole('button', { name: /Xem trước đề/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Phần 1')).toBeInTheDocument();
    expect(within(dialog).getByText('Phần 2')).toBeInTheDocument();
    expect(within(dialog).getByText('Câu hỏi đã nhân bản')).toBeInTheDocument();

    // Close preview modal and test deleting non-empty Phần 2 shows ConfirmDialog
    fireEvent.click(within(dialog).getByRole('button', { name: /Đóng hộp thoại/i }));
    fireEvent.click(screen.getByRole('button', { name: /Xóa phần này/i }));
    expect(await screen.findByText('Xóa phần thi này?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xóa phần thi' }));
    expect(screen.queryByRole('tab', { name: /Phần 2/i })).toBeNull();
  }, 15000);

  it('saves QuizBuilderPage with mixed inline + bank questions across sections in one flow', async () => {
    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-cs', ownerTeacherId: 'teacher-1', name: 'Tin học 11A1', status: 'ACTIVE' };
      }
      if (path.startsWith('/api/v1/topics')) {
        return [{ id: 'top-sql', name: 'Truy vấn SQL', depth: 1 }];
      }
      if (path.startsWith('/api/v1/questions?')) {
        return [
          {
            id: 'bank-q-1',
            type: 'SINGLE',
            content: 'Từ khóa lọc dòng trong SQL?',
            difficulty: 1,
            status: 'ACTIVE',
            visibility: 'SHARED',
            createdBy: 'admin-1',
          },
        ];
      }
      if (path === '/api/v1/questions' && init?.method === 'POST') {
        return { id: 'inline-q-1', rowVersion: 1 };
      }
      if (path === '/api/v1/classes/cls-1/quizzes' && init?.method === 'POST') {
        return { id: 'quiz-new-1' };
      }
      return {};
    });

    renderQuizNew();
    await screen.findByText('Tin học 11A1 • 1 phần thi');

    fireEvent.change(screen.getByLabelText(/Tiêu đề bài kiểm tra/i), { target: { value: 'Đề hỗn hợp' } });
    // Adjust maxScore = 2
    fireEvent.change(screen.getByLabelText(/Thang điểm tối đa/i), { target: { value: '2' } });

    // Open BankPickerModal from dashed bar and insert 1 question into Phần 1
    fireEvent.click(screen.getByRole('button', { name: /\+ Chọn từ ngân hàng/i }));
    const bankDialog = await screen.findByRole('dialog');
    const bankCheckbox = within(bankDialog).getByRole('checkbox');
    fireEvent.click(bankCheckbox);
    fireEvent.click(within(bankDialog).getByRole('button', { name: /Chèn 1 câu vào phần thi/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Add Phần 2 and create an inline Đúng / Sai question (persisted as SINGLE ["Đúng", "Sai"])
    fireEvent.click(screen.getByRole('button', { name: /Thêm phần thi/i }));
    fireEvent.click(screen.getByRole('button', { name: /\+ Thêm câu hỏi/i }));
    fireEvent.change(screen.getByLabelText('Dạng câu 2'), { target: { value: 'TRUE_FALSE_PRESET' } });
    fireEvent.change(screen.getByLabelText('Nội dung câu 2'), { target: { value: 'PRIMARY KEY không được chứa NULL?' } });

    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith(
        '/api/v1/questions',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"content":"PRIMARY KEY không được chứa NULL?"'),
        }),
      );
    });

    const quizCall = spy.mock.calls.find(([p, i]) => p === '/api/v1/classes/cls-1/quizzes' && i?.method === 'POST');
    expect(quizCall).toBeTruthy();
    const quizBody = JSON.parse(String(quizCall![1]?.body));
    expect(quizBody.questions).toEqual([
      expect.objectContaining({ questionId: 'bank-q-1', position: 1, maxPoints: 1, sectionTitle: 'Phần 1' }),
      expect.objectContaining({ questionId: 'inline-q-1', position: 2, maxPoints: 1, sectionTitle: 'Phần 2' }),
    ]);
  });

  it('hydrates SINGLE ["Đúng","Sai"] as TRUE_FALSE_PRESET and preserves AssignmentBuilderPage sections', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/assignments/asg-1') {
        return {
          assignment: {
            id: 'asg-1',
            classId: 'cls-1',
            title: 'Đề tổng hợp 2 phần',
            maxScore: 5,
            status: 'DRAFT',
            showCorrectAnswers: true,
            publishGradesPolicy: 'IMMEDIATE',
            rowVersion: 1,
          },
          topics: [{ topicId: 'top-1', weight: 1 }],
          questions: [
            {
              id: 'aq-1',
              position: 1,
              questionType: 'SINGLE',
              content: 'Mệnh đề đúng sai',
              maxPoints: 2,
              sectionTitle: 'Phần A: Đúng sai',
              sectionInstructions: 'Chọn Đúng hoặc Sai',
              options: [
                { id: 'o1', label: 'A', content: 'Đúng', isCorrect: true, position: 1 },
                { id: 'o2', label: 'B', content: 'Sai', isCorrect: false, position: 2 },
              ],
            },
            {
              id: 'aq-2',
              position: 2,
              questionType: 'ESSAY',
              content: 'Viết đoạn SQL truy vấn JOIN',
              maxPoints: 3,
              sectionTitle: 'Phần B: Tự luận',
            },
          ],
          hasSubmissions: false,
        };
      }
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-cs', name: 'Tin học 11A1', status: 'ACTIVE' };
      }
      if (path.includes('/topics')) {
        return [{ id: 'top-1', name: 'SQL', depth: 1 }];
      }
      return {};
    });

    renderAssignment('/exams/asg-1/manage');
    await screen.findByDisplayValue('Đề tổng hợp 2 phần');

    fireEvent.click(screen.getByRole('button', { name: /2\. Xây dựng câu hỏi/i }));

    expect(screen.getByRole('tab', { name: /Phần A: Đúng sai/i })).toHaveTextContent('1 câu • 2đ');
    expect(screen.getByRole('tab', { name: /Phần B: Tự luận/i })).toHaveTextContent('1 câu • 3đ');
    expect((screen.getByLabelText('Dạng câu 1') as HTMLSelectElement).value).toBe('TRUE_FALSE_PRESET');
    expect(screen.getByRole('radio', { name: /✓ Đúng/i })).toHaveAttribute('aria-checked', 'true');
  });
});
