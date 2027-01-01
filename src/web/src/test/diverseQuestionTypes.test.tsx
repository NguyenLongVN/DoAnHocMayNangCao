import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';
import { QuestionEditorPage } from '../pages/QuestionEditorPage';
import { QuestionDetailPage } from '../pages/QuestionDetailPage';
import { QuestionInteractionView } from '../components/question/QuestionInteractionView';
import { ExamQuestionCardEditor, createDefaultDraft } from '../components/exam/ExamQuestionCardEditor';
import type { StudentStructuredAnswer } from '../types/interaction';

function renderQuestionRoute(initialEntry: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/question-bank/new" element={<QuestionEditorPage />} />
          <Route path="/question-bank/:questionId" element={<QuestionDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Diverse Question Types (UI + Editors + Interactive Runner)', () => {
  beforeEach(() => {
    useToastStore.setState({ items: [] });
    useAuthStore.setState({
      user: {
        id: 'teacher-1',
        email: 'teacher@gmail.com',
        fullName: 'Cô Minh Anh',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('allows creating a MATCHING question and sends interactionType=MATCHING + core type=MULTI', async () => {
    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/subjects?mine=true') {
        return [{ id: 'subj-cs', code: 'CS', name: 'Tin học', canWrite: true }];
      }
      if (path === '/api/v1/subjects/subj-cs/topics') {
        return [{ id: 'top-sql', name: 'Truy vấn SQL', slug: 'sql', depth: 2, isActive: true }];
      }
      if (path === '/api/v1/questions' && init?.method === 'POST') {
        return { id: 'created-matching-1' };
      }
      if (path === '/api/v1/questions/created-matching-1') {
        return {
          id: 'created-matching-1',
          subjectId: 'subj-cs',
          subjectCode: 'CS',
          subjectName: 'Tin học',
          rowVersion: 1,
          type: 'MULTI',
          questionType: 'MULTI',
          interactionType: 'MATCHING',
          interactionConfig: {
            leftItems: [
              { id: 'l1', text: 'SELECT' },
              { id: 'l2', text: 'WHERE' },
            ],
            rightItems: [
              { id: 'r1', text: 'Chọn cột' },
              { id: 'r2', text: 'Lọc bản ghi' },
            ],
            correctPairs: [
              { leftId: 'l1', rightId: 'r1' },
              { leftId: 'l2', rightId: 'r2' },
            ],
            shuffleRight: true,
          },
          content: 'Nối từ khóa SQL với chức năng đúng',
          difficulty: 2,
          visibility: 'PRIVATE',
          canEdit: true,
          options: [],
          topics: [{ topicId: 'top-sql', topicName: 'Truy vấn SQL', weight: 1 }],
        };
      }
      return [];
    });

    renderQuestionRoute('/question-bank/new?subjectId=subj-cs&topicId=top-sql');
    await screen.findByRole('heading', { name: 'Tạo câu hỏi mới' });

    const kindSelect = screen.getByLabelText('Dạng câu hỏi') as HTMLSelectElement;
    expect(kindSelect.tagName).toBe('SELECT');
    fireEvent.change(kindSelect, { target: { value: 'MATCHING' } });

    fireEvent.change(screen.getByPlaceholderText('Nhập đề bài…'), {
      target: { value: 'Nối từ khóa SQL với chức năng đúng' },
    });

    const leftInputs = screen.getAllByPlaceholderText(/Nội dung cột trái \d+/);
    const rightInputs = screen.getAllByPlaceholderText(/Đáp án cột phải [A-Z]/);
    fireEvent.change(leftInputs[0], { target: { value: 'SELECT' } });
    fireEvent.change(rightInputs[0], { target: { value: 'Chọn cột' } });
    fireEvent.change(leftInputs[1], { target: { value: 'WHERE' } });
    fireEvent.change(rightInputs[1], { target: { value: 'Lọc bản ghi' } });

    fireEvent.click(screen.getByRole('button', { name: /^Lưu câu hỏi$/i }));

    await waitFor(() => {
      const postCall = spy.mock.calls.find(([p, i]) => p === '/api/v1/questions' && i?.method === 'POST');
      expect(postCall).toBeTruthy();
      const body = JSON.parse(String(postCall?.[1]?.body));
      expect(body.type).toBe('MULTI');
      expect(body.interactionType).toBe('MATCHING');
      expect(body.interactionConfig.leftItems).toHaveLength(2);
      expect(body.interactionConfig.correctPairs).toHaveLength(2);
    });

    expect(await screen.findByRole('heading', { name: 'Chi tiết câu hỏi' })).toBeInTheDocument();
    expect(screen.getByText('Nối từ khóa SQL với chức năng đúng')).toBeInTheDocument();
  });

  it('inserts {{1}} placeholder cleanly when editing FILL_BLANK question', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/subjects?mine=true') return [{ id: 'subj-cs', code: 'CS', name: 'Tin học', canWrite: true }];
      if (path === '/api/v1/subjects/subj-cs/topics') {
        return [{ id: 'top-sql', name: 'Truy vấn SQL', slug: 'sql', depth: 2, isActive: true }];
      }
      return [];
    });

    renderQuestionRoute('/question-bank/new?subjectId=subj-cs&topicId=top-sql');
    await screen.findByRole('heading', { name: 'Tạo câu hỏi mới' });

    const kindSelect = screen.getByLabelText('Dạng câu hỏi') as HTMLSelectElement;
    fireEvent.change(kindSelect, { target: { value: 'FILL_BLANK' } });
    const promptBox = screen.getByLabelText(/Nội dung câu hỏi/i) as HTMLTextAreaElement;
    fireEvent.change(promptBox, { target: { value: 'Lệnh SQL dùng để {{1}} và ' } });
    fireEvent.click(screen.getByRole('button', { name: /Chèn chỗ trống/i }));

    expect((screen.getByLabelText(/Nội dung câu hỏi/i) as HTMLTextAreaElement).value).toContain('{{2}}');
  });

  it('switches ExamQuestionCardEditor <select> across all diverse types while preserving question content', () => {
    let latestDraft = {
      ...createDefaultDraft('SINGLE', 'sec-1', 'topic-1'),
      content: 'Nội dung câu hỏi giữ nguyên khi đổi dạng',
      explanation: 'Giải thích giữ nguyên',
      maxPoints: 2.5,
    };

    const { rerender } = render(
      <ExamQuestionCardEditor
        displayNumber={1}
        indexInSection={0}
        totalInSection={1}
        mode="assignment"
        classId="cls-1"
        topics={[{ id: 'topic-1', name: 'SQL', depth: 1 }]}
        draft={latestDraft}
        onChange={(next) => {
          latestDraft = next;
        }}
        onMoveUp={vi.fn()}
        onMoveDown={vi.fn()}
        onDuplicate={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    const kindSelect = screen.getByLabelText('Dạng câu 1') as HTMLSelectElement;
    expect(kindSelect.tagName).toBe('SELECT');
    expect(kindSelect.querySelectorAll('option')).toHaveLength(10);

    for (const kind of ['TRUE_FALSE_PRESET', 'TRUE_FALSE_GROUP', 'MATCHING', 'FILL_BLANK', 'ORDERING', 'SHORT', 'ESSAY', 'FILE'] as const) {
      fireEvent.change(kindSelect, { target: { value: kind } });
      expect(latestDraft.kind).toBe(kind);
      expect(latestDraft.content).toBe('Nội dung câu hỏi giữ nguyên khi đổi dạng');
      expect(latestDraft.explanation).toBe('Giải thích giữ nguyên');
      expect(latestDraft.maxPoints).toBe(2.5);

      rerender(
        <ExamQuestionCardEditor
          displayNumber={1}
          indexInSection={0}
          totalInSection={1}
          mode="assignment"
          classId="cls-1"
          topics={[{ id: 'topic-1', name: 'SQL', depth: 1 }]}
          draft={latestDraft}
          onChange={(next) => {
            latestDraft = next;
          }}
          onMoveUp={vi.fn()}
          onMoveDown={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
        />,
      );
    }

    expect(screen.getByText(/Định dạng tệp cho phép/i)).toBeInTheDocument();
  });

  it('renders interactive attempt controls for TRUE_FALSE_GROUP, MATCHING, FILL_BLANK, ORDERING and ESSAY', () => {
    let latestTf: StudentStructuredAnswer = {};
    const { rerender } = render(
      <QuestionInteractionView
        interactionType="TRUE_FALSE_GROUP"
        mode="attempt"
        content="Xét các phát biểu:"
        interactionConfig={{
          statements: [
            { id: 's1', text: 'Khóa chính không được NULL' },
            { id: 's2', text: 'Khóa ngoại bắt buộc duy nhất' },
          ],
        }}
        structuredAnswer={latestTf}
        onChangeStructured={(next) => {
          latestTf = next;
        }}
      />,
    );

    const radios = screen.getAllByRole('radio', { name: 'Đúng' });
    fireEvent.click(radios[0]);
    expect(latestTf.choices?.s1).toBe(true);

    let latestPairs: StudentStructuredAnswer = {};
    rerender(
      <QuestionInteractionView
        interactionType="MATCHING"
        mode="attempt"
        content="Nối cặp"
        interactionConfig={{
          leftItems: [
            { id: 'l1', text: 'AND' },
            { id: 'l2', text: 'OR' },
          ],
          rightItems: [
            { id: 'r1', text: 'Cả hai đều đúng' },
            { id: 'r2', text: 'Ít nhất một đúng' },
          ],
          shuffleRight: false,
        }}
        structuredAnswer={latestPairs}
        onChangeStructured={(next) => {
          latestPairs = next;
        }}
      />,
    );

    const pairSelect = screen.getByLabelText(/Ghép cho mục 1/i);
    fireEvent.change(pairSelect, { target: { value: 'r1' } });
    expect(latestPairs.pairs?.l1).toBe('r1');

    let latestBlanks: StudentStructuredAnswer = {};
    rerender(
      <QuestionInteractionView
        interactionType="FILL_BLANK"
        mode="attempt"
        content="Từ khóa {{1}} dùng để sắp xếp và {{2}} để lọc nhóm."
        interactionConfig={{
          blanks: [
            { id: 'b1', index: 1 },
            { id: 'b2', index: 2 },
          ],
        }}
        structuredAnswer={latestBlanks}
        onChangeStructured={(next) => {
          latestBlanks = next;
        }}
      />,
    );

    const b1Input = screen.getByLabelText('Ô điền số 1');
    fireEvent.change(b1Input, { target: { value: 'ORDER BY' } });
    expect(latestBlanks.blanks?.b1).toBe('ORDER BY');

    let latestOrder: StudentStructuredAnswer = {};
    rerender(
      <QuestionInteractionView
        interactionType="ORDERING"
        mode="attempt"
        content="Sắp xếp các bước:"
        interactionConfig={{
          items: [
            { id: 'i1', text: 'Bước A' },
            { id: 'i2', text: 'Bước B' },
            { id: 'i3', text: 'Bước C' },
          ],
        }}
        structuredAnswer={{ orderedIds: ['i1', 'i2', 'i3'] }}
        onChangeStructured={(next) => {
          latestOrder = next;
        }}
      />,
    );

    const moveDownBtn = screen.getByRole('button', { name: 'Đưa mục 1 xuống' });
    fireEvent.click(moveDownBtn);
    expect(latestOrder.orderedIds).toEqual(['i2', 'i1', 'i3']);

    rerender(
      <QuestionInteractionView
        interactionType="ESSAY"
        mode="attempt"
        content="Phân tích thuật toán tìm kiếm nhị phân"
        interactionConfig={{ minWords: 10, maxWords: 200 }}
        textAnswer="Một hai ba bốn năm"
        onChangeText={vi.fn()}
      />,
    );
    expect(screen.getByText(/Số từ hiện tại:\s*5/)).toBeInTheDocument();
  });

  it('shows answer key on QuestionDetailPage only when Hiện đáp án & giải thích is toggled ON', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/questions/q-order-1') {
        return {
          id: 'q-order-1',
          subjectId: 'subj-cs',
          subjectCode: 'CS',
          subjectName: 'Tin học',
          rowVersion: 1,
          type: 'MULTI',
          questionType: 'MULTI',
          interactionType: 'ORDERING',
          interactionConfig: {
            items: [
              { id: 'step1', text: 'Phân tích bài toán' },
              { id: 'step2', text: 'Thiết kế thuật toán' },
              { id: 'step3', text: 'Cài đặt chương trình' },
            ],
            correctOrder: ['step2', 'step1', 'step3'],
          },
          content: 'Sắp xếp quy trình giải bài toán tin học',
          difficulty: 1,
          visibility: 'PRIVATE',
          canEdit: true,
          explanation: 'Cần phân tích trước khi thiết kế.',
          options: [],
          topics: [{ topicId: 'top-algo', topicName: 'Thuật toán', weight: 1 }],
        };
      }
      return [];
    });

    renderQuestionRoute('/question-bank/q-order-1');
    expect(await screen.findByText('Sắp xếp quy trình giải bài toán tin học')).toBeInTheDocument();

    // Initially toggle switch is ON on QuestionDetailPage -> hides then reveals when clicked twice
    const toggleSwitch = screen.getByRole('switch', { name: /Hiện đáp án/i });
    expect(toggleSwitch).toBeInTheDocument();
    expect(screen.getByText('Cần phân tích trước khi thiết kế.')).toBeInTheDocument();
    fireEvent.click(toggleSwitch);
    expect(screen.queryByText('Cần phân tích trước khi thiết kế.')).not.toBeInTheDocument();
    fireEvent.click(toggleSwitch);
    expect(screen.getByText('Cần phân tích trước khi thiết kế.')).toBeInTheDocument();
  });
});
