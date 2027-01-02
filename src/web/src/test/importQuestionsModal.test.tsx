import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';
import { QuestionBankPage } from '../pages/QuestionBankPage';
import { ImportQuestionsModal } from '../components/question/ImportQuestionsModal';

function renderQuestionBank(initialUrl = '/question-bank?classId=cls-1') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <Routes>
          <Route path="/question-bank" element={<QuestionBankPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function makeFakeDocx(name = 'de-tin-11.docx') {
  return new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])], name, {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

function makeFakePdf(name = 'de-scan.pdf') {
  return new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])], name, {
    type: 'application/pdf',
  });
}

describe('ImportQuestionsModal & QuestionBankPage hybrid import', () => {
  beforeEach(() => {
    useToastStore.setState({ items: [] });
    useAuthStore.setState({
      accessToken: 'test-token',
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

  it('opens from QuestionBankPage Thao tác khác menu, supports scan->AI retry, bulk actions without AI topic suggestion, commits to classId, and refreshes question list', async () => {
    const parseModes: string[] = [];
    let commitCalled = false;
    const captured: {
      commitPayload: { classId?: string; quizId?: string; items?: Array<Record<string, unknown>> } | null;
    } = { commitPayload: null };

    vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes') {
        return [
          {
            id: 'cls-1',
            subjectId: 'subj-cs',
            subjectName: 'Tin học 11',
            ownerTeacherId: 'teacher-1',
            name: '11A1 Tin học',
            status: 'ACTIVE',
          },
        ];
      }
      if (path === '/api/v1/subjects') {
        return [{ id: 'subj-cs', code: 'CS', name: 'Tin học 11' }];
      }
      if (path === '/api/v1/subjects/subj-cs/topics') {
        return [
          { id: 'top-1', name: 'CSDL quan hệ', slug: 'csdl-quan-he', depth: 1, isActive: true },
          { id: 'top-2', name: 'Khóa chính & Khóa ngoại', slug: 'khoa-chinh', depth: 2, isActive: true },
        ];
      }
      if (path.startsWith('/api/v1/questions?classId=cls-1')) {
        if (!commitCalled) return [];
        return [
          {
            id: 'q-1',
            type: 'SINGLE',
            content: 'Khóa chính trong bảng dùng để làm gì?',
            difficulty: 3,
            version: 1,
            rowVersion: 1,
            status: 'ACTIVE',
            visibility: 'PRIVATE',
          },
          {
            id: 'q-2',
            type: 'SHORT',
            content: 'Câu lệnh SQL nào lấy dữ liệu?',
            difficulty: 3,
            version: 1,
            rowVersion: 1,
            status: 'ACTIVE',
            visibility: 'PRIVATE',
          },
        ];
      }
      if (path === '/api/v1/questions/import/parse' && init?.method === 'POST') {
        const form = init.body as FormData;
        const mode = String(form.get('mode') ?? 'rule');
        parseModes.push(mode);
        if (mode === 'rule') {
          return {
            modeUsed: 'rule',
            fileName: 'de-scan.pdf',
            totalDetected: 0,
            validCount: 0,
            warningCount: 0,
            suggestAiMode: true,
            globalWarnings: ['Tệp PDF có thể là bản scan ảnh hoặc bố cục phức tạp.'],
            items: [],
          };
        }
        return {
          modeUsed: 'ai',
          fileName: 'de-scan.pdf',
          totalDetected: 2,
          validCount: 1,
          warningCount: 1,
          suggestAiMode: false,
          globalWarnings: [],
          items: [
            {
              tempId: 'ai-1',
              orderIndex: 1,
              content: 'Khóa chính trong bảng dùng để làm gì?',
              questionType: 'SINGLE',
              difficulty: 1,
              options: [
                { label: 'A', content: 'Xác định duy nhất mỗi bản ghi', isCorrect: false },
                { label: 'B', content: 'Tạo màu sắc cho bảng', isCorrect: false },
              ],
              correctAnswerText: null,
              explanation: '',
              validationErrors: ['Chưa chọn đáp án đúng cho câu trắc nghiệm.'],
            },
            {
              tempId: 'ai-2',
              orderIndex: 2,
              content: 'Câu lệnh SQL nào lấy dữ liệu?',
              questionType: 'SHORT',
              difficulty: 1,
              options: [],
              correctAnswerText: 'SELECT',
              explanation: 'Dùng SELECT.',
              validationErrors: [],
            },
          ],
        };
      }
      if (path === '/api/v1/questions/import/commit' && init?.method === 'POST') {
        commitCalled = true;
        captured.commitPayload = JSON.parse(String(init.body)) as {
          classId?: string;
          quizId?: string;
          items?: Array<Record<string, unknown>>;
        };
        return {
          importedCount: 2,
          questionIds: ['q-1', 'q-2'],
          addedToQuizCount: 0,
          createdQuestions: [],
        };
      }
      return {};
    });

    renderQuestionBank();

    const moreBtn = await screen.findByRole('button', { name: /Thao tác khác/i });
    await waitFor(() => expect(moreBtn).not.toBeDisabled());
    fireEvent.click(moreBtn);

    const importMenuItem = await screen.findByRole('menuitem', { name: /Nhập từ DOCX \/ PDF/i });
    fireEvent.click(importMenuItem);

    const dialog = await screen.findByRole('dialog');
    // No AI topic suggestion button allowed inside the modal
    expect(within(dialog).queryByText(/Gợi ý chủ đề \(AI\)/i)).toBeNull();

    // Upload a fake PDF and run rule mode first -> triggers suggestAiMode
    fireEvent.change(within(dialog).getByLabelText('Chọn tệp Word hoặc PDF'), {
      target: { files: [makeFakePdf()] },
    });
    const parseBtn = within(dialog).getByRole('button', { name: 'Phân tích tệp' });
    await waitFor(() => expect(parseBtn).not.toBeDisabled());
    fireEvent.click(parseBtn);

    expect(
      await within(dialog).findByText(/Tệp PDF có thể là bản scan ảnh/i),
    ).toBeInTheDocument();

    // 1-click AI retry transition into Step 2
    fireEvent.click(within(dialog).getByRole('button', { name: /Thử phân tích lại bằng AI/i }));
    expect(await within(dialog).findByText('Câu #1')).toBeInTheDocument();
    expect(parseModes).toEqual(['rule', 'ai']);

    // Commit button includes target class name and stays disabled while item #1 still misses correct answer
    const saveBtn = within(dialog).getByRole('button', { name: /Lưu 2 câu hỏi vào lớp 11A1 Tin học/i });
    expect(saveBtn).toBeDisabled();

    // Bulk assign difficulty 3 and manual topic 'top-2'
    fireEvent.change(within(dialog).getByLabelText('Độ khó hàng loạt'), { target: { value: '3' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Áp dụng độ khó' }));

    fireEvent.change(within(dialog).getByLabelText('Chủ đề hàng loạt'), { target: { value: 'top-2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Gán chủ đề' }));

    // Ensure still no AI topic suggestion button in Step 2
    expect(within(dialog).queryByText(/Gợi ý chủ đề/i)).toBeNull();

    // Fix item #1 by selecting option A as correct
    fireEvent.click(within(dialog).getByLabelText('Đáp án đúng câu 1 phương án A'));
    await waitFor(() => expect(saveBtn).not.toBeDisabled());

    fireEvent.click(saveBtn);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(captured.commitPayload).not.toBeNull();
    expect(captured.commitPayload?.classId).toBe('cls-1');
    expect(captured.commitPayload?.quizId).toBeUndefined();
    const items = captured.commitPayload?.items ?? [];
    expect(items).toHaveLength(2);
    expect(items[0].difficulty).toBe(3);
    expect(items[0].topicIds).toEqual(['top-2']);

    // QuestionBankPage reloads class question list & counter automatically
    expect(await screen.findByText('Khóa chính trong bảng dùng để làm gì?')).toBeInTheDocument();
    expect(screen.getByText('Câu lệnh SQL nào lấy dữ liệu?')).toBeInTheDocument();
  });

  it('disables Nhập từ DOCX / PDF on QuestionBankPage when selected class is ARCHIVED', async () => {
    useAuthStore.setState({
      accessToken: 'admin-token',
      user: {
        id: 'admin-1',
        email: 'admin@gmail.com',
        fullName: 'Quản trị viên',
        sysRole: 'ADMIN',
        status: 'ACTIVE',
      },
    });
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') {
        return [
          {
            id: 'cls-arch',
            subjectId: 'subj-cs',
            subjectName: 'Tin học 11',
            ownerTeacherId: 'teacher-1',
            name: '11A2 (Lưu trữ)',
            status: 'ARCHIVED',
          },
        ];
      }
      if (path === '/api/v1/subjects') return [{ id: 'subj-cs', code: 'CS', name: 'Tin học 11' }];
      if (path === '/api/v1/subjects/subj-cs/topics') return [];
      if (path.startsWith('/api/v1/questions?classId=cls-arch')) return [];
      return {};
    });

    renderQuestionBank('/question-bank?classId=cls-arch');

    expect(await screen.findByText(/Lớp đang được lưu trữ/i)).toBeInTheDocument();
    const moreBtn = await screen.findByRole('button', { name: /Thao tác khác/i });
    fireEvent.click(moreBtn);
    const importMenuItem = await screen.findByRole('menuitem', { name: /Nhập từ DOCX \/ PDF/i });
    expect(importMenuItem).toBeDisabled();
  });

  it('rejects unsupported file extension & invalid magic bytes locally and downloads sample docx template', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      blob: async () => new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    if (!URL.createObjectURL) {
      URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    } else {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-url');
    }
    if (!URL.revokeObjectURL) {
      URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    }
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(
      <QueryClientProvider client={qc}>
        <ImportQuestionsModal
          open={true}
          context="question-bank"
          classId="cls-1"
          topics={[]}
          onClose={() => {}}
          onCommitted={() => {}}
        />
      </QueryClientProvider>,
    );

    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByLabelText('Chọn tệp Word hoặc PDF');

    // Invalid extension
    fireEvent.change(input, {
      target: { files: [new File(['hello'], 'notes.txt', { type: 'text/plain' })] },
    });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/\.docx hoặc \.pdf/i);

    // Bad magic bytes disguised as .docx
    fireEvent.change(input, {
      target: { files: [new File(['not-a-zip'], 'fake.docx', { type: 'application/octet-stream' })] },
    });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/không đúng định dạng/i);

    // Valid .docx switches parse button active and lets user select AI mode
    fireEvent.change(input, { target: { files: [makeFakeDocx()] } });
    await waitFor(() => {
      expect(within(dialog).queryByRole('alert')).toBeNull();
      expect(within(dialog).getByRole('button', { name: 'Phân tích tệp' })).not.toBeDisabled();
    });

    // Template download invokes GET /api/v1/questions/import/template
    fireEvent.click(within(dialog).getByRole('button', { name: /Tải tệp mẫu \(\.docx\)/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    const [reqUrl, reqInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(reqUrl).toContain('/api/v1/questions/import/template');
    expect((reqInit.headers as Headers).get('Authorization')).toBe('Bearer test-token');
  });
});
