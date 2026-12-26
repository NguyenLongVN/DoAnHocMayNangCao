import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';
import {
  createDefaultDraft,
  ExamQuestionCardEditor,
  serializeDraftContentFields,
} from '../components/exam/ExamQuestionCardEditor';
import { RichContentRenderer } from '../components/assignment/RichContentRenderer';
import { QuizBuilderPage } from '../pages/QuizBuilderPage';
import { AssignmentBuilderPage } from '../pages/AssignmentBuilderPage';

describe('ExamQuestionCardEditor Card Style & Dashed Bottom Bar', () => {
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

  it('supports True/False emerald radio cards, duplicate/reorder, media URLs, explanation, and RichContentRenderer playback', () => {
    const onChange = vi.fn();
    const onMoveUp = vi.fn();
    const onMoveDown = vi.fn();
    const onDuplicate = vi.fn();
    const onDelete = vi.fn();

    const initialDraft = createDefaultDraft('TRUE_FALSE_PRESET', 'sec-1', 'top-1');
    initialDraft.content = 'Khóa ngoại dùng để liên kết hai bảng?';
    initialDraft.imageUrl = 'https://cdn.example.com/diagram.png';
    initialDraft.audioUrl = 'https://cdn.example.com/explain.mp3';
    initialDraft.explanation = 'Khóa ngoại tham chiếu khóa chính của bảng khác.';

    render(
      <ExamQuestionCardEditor
        displayNumber={2}
        indexInSection={1}
        totalInSection={3}
        mode="quiz"
        classId="cls-1"
        topics={[{ id: 'top-1', name: 'CSDL quan hệ', depth: 1 }]}
        draft={initialDraft}
        onChange={onChange}
        onMoveUp={onMoveUp}
        onMoveDown={onMoveDown}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
      />,
    );

    // Number box + toolbar controls
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByLabelText('Link hình ảnh câu 2')).toHaveValue('https://cdn.example.com/diagram.png');
    expect(screen.getByLabelText('Link âm thanh câu 2')).toHaveValue('https://cdn.example.com/explain.mp3');
    expect(screen.getByAltText('Hình ảnh minh họa câu 2')).toBeInTheDocument();
    expect(screen.getByLabelText('Nghe thử âm thanh câu 2')).toBeInTheDocument();
    expect(screen.getByLabelText('Giải thích đáp án câu 2')).toHaveValue(
      'Khóa ngoại tham chiếu khóa chính của bảng khác.',
    );

    // Radio cards: ✓ Đúng (selected with emerald styling) and ✗ Sai
    const trueCard = screen.getByRole('radio', { name: /✓ Đúng/i });
    const falseCard = screen.getByRole('radio', { name: /✗ Sai/i });
    expect(trueCard).toHaveAttribute('aria-checked', 'true');
    expect(trueCard.className).toContain('border-emerald-400');
    expect(falseCard).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(falseCard);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        options: [
          expect.objectContaining({ content: 'Đúng', isCorrect: false }),
          expect.objectContaining({ content: 'Sai', isCorrect: true }),
        ],
      }),
    );

    // Reorder and Duplicate buttons
    fireEvent.click(screen.getByRole('button', { name: 'Di chuyển lên' }));
    fireEvent.click(screen.getByRole('button', { name: 'Di chuyển xuống' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nhân bản câu' }));
    expect(onMoveUp).toHaveBeenCalledTimes(1);
    expect(onMoveDown).toHaveBeenCalledTimes(1);
    expect(onDuplicate).toHaveBeenCalledTimes(1);

    // Verify RichContent serialization & student-side rendering of image + audio
    const serialized = serializeDraftContentFields(initialDraft);
    const { container } = render(<RichContentRenderer content={serialized} classId="cls-1" />);
    expect(within(container).getByText('Khóa ngoại dùng để liên kết hai bảng?')).toBeInTheDocument();
    expect(container.querySelector('audio')).toHaveAttribute('src', 'https://cdn.example.com/explain.mp3');
  });

  it('renders 3-pill dashed bottom bar on QuizBuilderPage and triggers BankPicker, Inline Add, and DocImport', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-cs', ownerTeacherId: 'teacher-1', name: 'Tin học 11A1', status: 'ACTIVE' };
      }
      if (path.startsWith('/api/v1/topics')) return [{ id: 'top-1', name: 'Thuật toán', depth: 1 }];
      if (path.startsWith('/api/v1/questions?')) return [];
      return {};
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/classes/cls-1/quizzes/new']}>
          <Routes>
            <Route path="/classes/:classId/quizzes/new" element={<QuizBuilderPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/DANH SÁCH CÂU HỎI: Phần 1 \(0 CÂU\)/i)).toBeInTheDocument();

    const bankBtn = screen.getByRole('button', { name: /\+ Chọn từ ngân hàng/i });
    const addBtn = screen.getByRole('button', { name: /\+ Thêm câu hỏi/i });
    const importBtn = screen.getByRole('button', { name: /\+ Nhập từ Word \/ PDF/i });
    expect(bankBtn).toBeInTheDocument();
    expect(addBtn).toBeInTheDocument();
    expect(importBtn).toBeInTheDocument();

    // Add question updates heading count
    fireEvent.click(addBtn);
    expect(screen.getByText(/DANH SÁCH CÂU HỎI: Phần 1 \(1 CÂU\)/i)).toBeInTheDocument();

    // Bank picker modal opens
    fireEvent.click(bankBtn);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Đóng hộp thoại/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Document import modal opens
    fireEvent.click(importBtn);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('renders 3-pill dashed bottom bar on AssignmentBuilderPage and hides it when locked by submissions', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-cs', name: 'Tin học 11A1', status: 'ACTIVE' };
      }
      if (path.includes('/topics')) return [{ id: 'top-1', name: 'SQL', depth: 1 }];
      return {};
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/classes/cls-1/exams/new']}>
          <Routes>
            <Route path="/classes/:classId/exams/new" element={<AssignmentBuilderPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /2\. Xây dựng câu hỏi/i }));
    expect(screen.getByText(/DANH SÁCH CÂU HỎI: Phần 1 \(0 CÂU\)/i)).toBeInTheDocument();

    const addEssayBtn = screen.getByRole('button', { name: /\+ Thêm câu tự luận \/ nộp tệp/i });
    const addQuestionBtn = screen.getByRole('button', { name: /\+ Thêm câu hỏi/i });
    const importBtn = screen.getByRole('button', { name: /\+ Nhập từ Word \/ PDF/i });
    expect(addEssayBtn).toBeInTheDocument();
    expect(addQuestionBtn).toBeInTheDocument();
    expect(importBtn).toBeInTheDocument();

    fireEvent.click(addEssayBtn);
    expect((screen.getByLabelText('Dạng câu 1') as HTMLSelectElement).value).toBe('ESSAY');
    expect(screen.getByText(/DANH SÁCH CÂU HỎI: Phần 1 \(1 CÂU\)/i)).toBeInTheDocument();
  });

  it('hides dashed bottom action bar when Assignment is locked by submissions', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/assignments/asg-locked') {
        return {
          assignment: {
            id: 'asg-locked',
            classId: 'cls-1',
            title: 'Đề đã có bài làm',
            maxScore: 10,
            status: 'PUBLISHED',
            showCorrectAnswers: false,
            publishGradesPolicy: 'IMMEDIATE',
            rowVersion: 1,
          },
          topics: [],
          questions: [],
          hasSubmissions: true,
        };
      }
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-cs', name: 'Tin học 11A1', status: 'ACTIVE' };
      }
      if (path.includes('/topics')) return [];
      return {};
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/exams/asg-locked/manage']}>
          <Routes>
            <Route path="/exams/:assignmentId/manage" element={<AssignmentBuilderPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByDisplayValue('Đề đã có bài làm');
    fireEvent.click(screen.getByRole('button', { name: /2\. Xây dựng câu hỏi/i }));
    expect(screen.getByText(/hệ thống khóa chỉnh sửa\/xóa câu hỏi/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /\+ Thêm câu hỏi/i })).toBeNull();
  });
});
