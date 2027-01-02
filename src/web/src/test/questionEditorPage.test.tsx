import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';
import { QuestionEditorPage } from '../pages/QuestionEditorPage';
import { QuestionDetailPage } from '../pages/QuestionDetailPage';
import { AppShell } from '../components/layout/AppShell';

function renderEditor(initialEntry: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AppShell>
          <Routes>
            <Route path="/question-bank" element={<div>Danh sách ngân hàng câu hỏi</div>} />
            <Route path="/question-bank/new" element={<QuestionEditorPage />} />
            <Route path="/question-bank/:questionId" element={<QuestionDetailPage />} />
            <Route path="/question-bank/:questionId/edit" element={<QuestionEditorPage />} />
          </Routes>
        </AppShell>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('QuestionEditorPage', () => {
  beforeEach(() => {
    useToastStore.setState({ items: [] });
    useAuthStore.setState({
      user: {
        id: 'teacher-1',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Minh Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('pre-fills subjectId and topicId from query string and keeps sidebar active', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/notifications') return { items: [], unreadCount: 0 };
      if (path === '/api/v1/subjects') {
        return [
          { id: 'subj-math', code: 'MATH', name: 'Toán học', canWrite: true },
          { id: 'subj-cs', code: 'CS', name: 'Tin học', canWrite: true },
        ];
      }
      if (path === '/api/v1/subjects/subj-cs/topics') {
        return [
          { id: 'top-os', name: 'Hệ điều hành', slug: 'os', depth: 1, isActive: true },
          { id: 'top-sql', name: 'Truy vấn SQL', slug: 'sql', depth: 2, isActive: true },
        ];
      }
      return [];
    });

    renderEditor('/question-bank/new?subjectId=subj-cs&topicId=top-sql');

    const subjectSelect = (await screen.findByLabelText('Môn học')) as HTMLSelectElement;
    await waitFor(() => expect(subjectSelect.value).toBe('subj-cs'));

    const topicSelect = (await screen.findByLabelText(/Chủ đề kiến thức/)) as HTMLSelectElement;
    await waitFor(() => expect(topicSelect.value).toBe('top-sql'));

    // Sidebar "Ngân hàng câu hỏi" remains active on /question-bank/new
    const navLink = screen.getByRole('link', { name: /Ngân hàng câu hỏi/i });
    expect(navLink.className).toContain('bg-indigo-50');
  });

  it('places save actions in bottom bar and uses radio for SINGLE, adds session item on "Lưu & tạo câu tiếp" with Xem preview', async () => {
    const scrollSpy = vi.fn();
    window.scrollTo = scrollSpy;
    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/notifications') return { items: [], unreadCount: 0 };
      if (path === '/api/v1/subjects') {
        return [{ id: 'subj-cs', code: 'CS', name: 'Tin học', canWrite: true }];
      }
      if (path === '/api/v1/subjects/subj-cs/topics') {
        return [
          { id: 'top-os', name: 'Hệ điều hành', slug: 'os', depth: 1, isActive: true },
          { id: 'top-sql', name: 'Truy vấn SQL', slug: 'sql', depth: 2, isActive: true },
        ];
      }
      if (path === '/api/v1/questions' && init?.method === 'POST') {
        return { id: 'created-q-1' };
      }
      return [];
    });

    renderEditor('/question-bank/new?subjectId=subj-cs&topicId=top-sql');

    await screen.findByRole('heading', { name: 'Tạo câu hỏi mới' });
    await waitFor(() => {
      expect((screen.getByLabelText(/Chủ đề kiến thức/) as HTMLSelectElement).value).toBe('top-sql');
    });

    // Save actions live only in the bottom bar (not duplicated in top header)
    const bottomBar = screen.getByTestId('question-editor-bottom-actions');
    expect(within(bottomBar).getByRole('button', { name: /Hủy \/ Quay lại/i })).toBeInTheDocument();
    expect(within(bottomBar).getByRole('button', { name: /Lưu & tạo câu tiếp/i })).toBeInTheDocument();
    expect(within(bottomBar).getByRole('button', { name: /^Lưu câu hỏi$/i })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Lưu & tạo câu tiếp/i })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /^Lưu câu hỏi$/i })).toHaveLength(1);

    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Thêm phương án' }).textContent).not.toContain('++');

    // Leave option B/C/D blank -> validation prevents POST and shows error
    fireEvent.change(screen.getByPlaceholderText('Nhập đề bài…'), { target: { value: 'Lệnh lọc dữ liệu trong SQL?' } });
    fireEvent.click(screen.getByLabelText('Đáp án A đúng'));
    fireEvent.change(screen.getByLabelText('Nội dung đáp án A'), { target: { value: 'WHERE' } });

    fireEvent.click(screen.getByRole('button', { name: /Lưu & tạo câu tiếp/i }));
    expect(await screen.findByText('Tất cả phương án trả lời không được để trống.')).toBeInTheDocument();
    expect(spy.mock.calls.some(([p, i]) => p === '/api/v1/questions' && i?.method === 'POST')).toBe(false);

    // Fill options B, C, D and open live Preview modal before saving
    fireEvent.change(screen.getByLabelText('Nội dung đáp án B'), { target: { value: 'ORDER BY' } });
    fireEvent.change(screen.getByLabelText('Nội dung đáp án C'), { target: { value: 'GROUP BY' } });
    fireEvent.change(screen.getByLabelText('Nội dung đáp án D'), { target: { value: 'HAVING' } });

    fireEvent.click(screen.getByRole('button', { name: /Xem trước/i }));
    const previewDialog = await screen.findByRole('dialog');
    expect(within(previewDialog).getByText('Lệnh lọc dữ liệu trong SQL?')).toBeInTheDocument();
    fireEvent.click(within(previewDialog).getByRole('button', { name: /Đóng xem trước/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Save & create next
    fireEvent.click(screen.getByRole('button', { name: /Lưu & tạo câu tiếp/i }));

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith(
        '/api/v1/questions',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(scrollSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });

    // Session created questions list appears with "Xem" button
    expect(await screen.findByText(/Câu hỏi vừa tạo trong phiên này \(1\)/)).toBeInTheDocument();
    const sessionViewBtn = screen.getByRole('button', { name: 'Xem' });
    fireEvent.click(sessionViewBtn);
    const sessionDialog = await screen.findByRole('dialog');
    expect(within(sessionDialog).getByText('Lệnh lọc dữ liệu trong SQL?')).toBeInTheDocument();
    expect(within(sessionDialog).getByText('Đáp án đúng')).toBeInTheDocument();
    fireEvent.click(within(sessionDialog).getByRole('button', { name: 'Đóng' }));

    // Preserves subject & topic, resets content, options, and radios
    await waitFor(() => {
      expect((screen.getByPlaceholderText('Nhập đề bài…') as HTMLTextAreaElement).value).toBe('');
    });
    expect((screen.getByLabelText('Nội dung đáp án A') as HTMLTextAreaElement).value).toBe('');
    expect((screen.getByLabelText('Nội dung đáp án B') as HTMLTextAreaElement).value).toBe('');
    screen.getAllByRole('radio').forEach((radio) => expect(radio).not.toBeChecked());
    expect((screen.getByLabelText('Môn học') as HTMLSelectElement).value).toBe('subj-cs');
    expect((screen.getByLabelText(/Chủ đề kiến thức/) as HTMLSelectElement).value).toBe('top-sql');
  });

  it('supports TRUE_FALSE_PRESET and SHORT types and navigates straight to /question-bank/:id on save', async () => {
    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/notifications') return { items: [], unreadCount: 0 };
      if (path === '/api/v1/subjects') {
        return [{ id: 'subj-cs', code: 'CS', name: 'Tin học', canWrite: true }];
      }
      if (path === '/api/v1/subjects/subj-cs/topics') {
        return [{ id: 'top-sql', name: 'Truy vấn SQL', slug: 'sql', depth: 2, isActive: true }];
      }
      if (path === '/api/v1/questions' && init?.method === 'POST') {
        return { id: 'created-tf-99' };
      }
      if (path === '/api/v1/questions/created-tf-99') {
        return {
          id: 'created-tf-99',
          subjectId: 'subj-cs',
          subjectCode: 'CS',
          subjectName: 'Tin học',
          rowVersion: 1,
          type: 'SINGLE',
          questionType: 'SINGLE',
          content: 'Khóa chính không được chứa giá trị NULL.',
          difficulty: 1,
          visibility: 'PRIVATE',
          canEdit: true,
          explanation: 'PRIMARY KEY luôn NOT NULL và UNIQUE.',
          options: [
            { id: 'o1', label: 'A', content: 'Đúng', isCorrect: true, position: 1 },
            { id: 'o2', label: 'B', content: 'Sai', isCorrect: false, position: 2 },
          ],
          topics: [{ topicId: 'top-sql', topicName: 'Truy vấn SQL', weight: 1 }],
        };
      }
      return [];
    });

    renderEditor('/question-bank/new?subjectId=subj-cs&topicId=top-sql');
    await screen.findByRole('heading', { name: 'Tạo câu hỏi mới' });

    const kindSelect = screen.getByLabelText('Dạng câu hỏi') as HTMLSelectElement;
    expect(kindSelect.tagName).toBe('SELECT');

    // Type content first and confirm switching <select> keeps content intact
    fireEvent.change(screen.getByPlaceholderText('Nhập đề bài…'), {
      target: { value: 'Khóa chính không được chứa giá trị NULL.' },
    });

    // Test SHORT type inputs via compact <select>
    fireEvent.change(kindSelect, { target: { value: 'SHORT' } });
    expect(await screen.findByLabelText('Đáp án chấp nhận 1')).toBeInTheDocument();
    expect(screen.getByLabelText('Tiêu chí chấm điểm')).toBeInTheDocument();
    expect((screen.getByLabelText(/Nội dung câu hỏi/i) as HTMLTextAreaElement).value).toBe(
      'Khóa chính không được chứa giá trị NULL.',
    );

    // Switch to Đúng / Sai and verify 2 cards + preserved content
    fireEvent.change(kindSelect, { target: { value: 'TRUE_FALSE_PRESET' } });
    expect(await screen.findByRole('radio', { name: /✓ Đúng/i })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: /✗ Sai/i })).toHaveAttribute('aria-checked', 'false');
    expect((screen.getByLabelText(/Nội dung câu hỏi/i) as HTMLTextAreaElement).value).toBe(
      'Khóa chính không được chứa giá trị NULL.',
    );

    fireEvent.change(screen.getByPlaceholderText('Nhập đề bài…'), {
      target: { value: 'Khóa chính không được chứa giá trị NULL.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Lưu câu hỏi$/i }));

    await waitFor(() => {
      const postCall = spy.mock.calls.find(([p, i]) => p === '/api/v1/questions' && i?.method === 'POST');
      expect(postCall).toBeTruthy();
      const body = JSON.parse(String(postCall?.[1]?.body));
      expect(body.type).toBe('SINGLE');
      expect(body.options).toHaveLength(2);
      expect(body.options[0].content).toBe('Đúng');
      expect(body.options[1].content).toBe('Sai');
    });

    // Redirects straight to QuestionDetailPage (/question-bank/created-tf-99)
    expect(await screen.findByRole('heading', { name: 'Chi tiết câu hỏi' })).toBeInTheDocument();
    expect(screen.getByText('Khóa chính không được chứa giá trị NULL.')).toBeInTheDocument();
  });

  it('hydrates existing question in edit mode and submits PATCH then navigates to detail page', async () => {
    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/notifications') return { items: [], unreadCount: 0 };
      if (path === '/api/v1/subjects') {
        return [{ id: 'subj-cs', code: 'CS', name: 'Tin học', canWrite: true }];
      }
      if (path === '/api/v1/subjects/subj-cs/topics') {
        return [{ id: 'top-sql', name: 'Truy vấn SQL', slug: 'sql', depth: 2, isActive: true }];
      }
      if (path === '/api/v1/questions/q-99' && !init?.method) {
        return {
          id: 'q-99',
          subjectId: 'subj-cs',
          subjectName: 'Tin học',
          rowVersion: 3,
          type: 'SINGLE',
          content: 'Khóa chính dùng để làm gì?',
          difficulty: 2,
          explanation: 'Định danh duy nhất mỗi bản ghi.',
          visibility: 'PRIVATE',
          canEdit: true,
          options: [
            { label: 'A', content: 'Định danh duy nhất', isCorrect: true, position: 1 },
            { label: 'B', content: 'Sắp xếp bảng', isCorrect: false, position: 2 },
          ],
          topics: [{ topicId: 'top-sql', topicName: 'Truy vấn SQL', weight: 1 }],
        };
      }
      if (path === '/api/v1/questions/q-99' && init?.method === 'PATCH') {
        return { id: 'q-99', rowVersion: 4 };
      }
      return [];
    });

    renderEditor('/question-bank/q-99/edit');

    expect(await screen.findByRole('heading', { name: 'Chỉnh sửa câu hỏi' })).toBeInTheDocument();
    expect((screen.getByPlaceholderText('Nhập đề bài…') as HTMLTextAreaElement).value).toBe('Khóa chính dùng để làm gì?');
    expect((screen.getByLabelText('Nội dung đáp án A') as HTMLTextAreaElement).value).toBe('Định danh duy nhất');
    expect((screen.getByLabelText('Nội dung đáp án B') as HTMLTextAreaElement).value).toBe('Sắp xếp bảng');
    expect(screen.getByLabelText('Đáp án A đúng')).toBeChecked();
    expect((screen.getByLabelText(/Lời giải thích chi tiết/) as HTMLTextAreaElement).value).toBe('Định danh duy nhất mỗi bản ghi.');

    // Update content and click "Cập nhật câu hỏi"
    fireEvent.change(screen.getByPlaceholderText('Nhập đề bài…'), {
      target: { value: 'Khóa chính (PRIMARY KEY) dùng để làm gì?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Cập nhật câu hỏi/i }));

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith(
        '/api/v1/questions/q-99',
        expect.objectContaining({
          method: 'PATCH',
          body: expect.stringContaining('Khóa chính (PRIMARY KEY) dùng để làm gì?'),
        }),
      );
    });

    expect(await screen.findByRole('heading', { name: 'Chi tiết câu hỏi' })).toBeInTheDocument();
  });

  it('saves PRIVATE visibility and classId when ADMIN creates a question in their own class', async () => {
    useAuthStore.setState({
      user: {
        id: 'admin-1',
        email: 'admin@gmail.com',
        fullName: 'Quản trị viên',
        sysRole: 'ADMIN',
        status: 'ACTIVE',
      },
    });

    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path.startsWith('/api/v1/classes')) {
        return [{ id: 'cls-adm-1', subjectId: 'subj-cs', subjectName: 'Tin học', ownerTeacherId: 'admin-1', name: 'Tin học Admin', status: 'ACTIVE', membershipStatus: 'ACTIVE' }];
      }
      if (path === '/api/v1/notifications') return { items: [], unreadCount: 0 };
      if (path === '/api/v1/subjects') return [{ id: 'subj-cs', code: 'CS', name: 'Tin học' }];
      if (path === '/api/v1/subjects/subj-cs/topics') {
        return [{ id: 'top-sql', name: 'Truy vấn SQL', slug: 'sql', depth: 2, isActive: true }];
      }
      if (path === '/api/v1/questions' && init?.method === 'POST') {
        return { id: 'created-class-q-1' };
      }
      if (path === '/api/v1/questions/created-class-q-1') {
        return {
          id: 'created-class-q-1',
          subjectId: 'subj-cs',
          classId: 'cls-adm-1',
          subjectName: 'Tin học',
          rowVersion: 1,
          type: 'SINGLE',
          content: 'Câu hỏi lớp của Admin?',
          difficulty: 1,
          visibility: 'PRIVATE',
          canEdit: true,
          options: [
            { id: 'o1', label: 'A', content: 'Có', isCorrect: true, position: 1 },
            { id: 'o2', label: 'B', content: 'Không', isCorrect: false, position: 2 },
          ],
          topics: [{ topicId: 'top-sql', topicName: 'Truy vấn SQL', weight: 1 }],
        };
      }
      return [];
    });

    renderEditor('/question-bank/new?classId=cls-adm-1&subjectId=subj-cs&topicId=top-sql');

    expect(await screen.findByLabelText('Lớp học')).toBeInTheDocument();
    expect(screen.queryByText(/Dùng chung/i)).toBeNull();
    expect(screen.getByRole('link', { name: /Ngân hàng câu hỏi/i })).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Nhập đề bài…'), { target: { value: 'Câu hỏi lớp của Admin?' } });
    fireEvent.click(screen.getByLabelText('Đáp án A đúng'));
    fireEvent.change(screen.getByLabelText('Nội dung đáp án A'), { target: { value: 'Có' } });
    fireEvent.change(screen.getByLabelText('Nội dung đáp án B'), { target: { value: 'Không' } });
    fireEvent.change(screen.getByLabelText('Nội dung đáp án C'), { target: { value: 'Khác' } });
    fireEvent.change(screen.getByLabelText('Nội dung đáp án D'), { target: { value: 'Bỏ qua' } });

    fireEvent.click(screen.getByRole('button', { name: /^Lưu câu hỏi$/i }));

    await waitFor(() => {
      const postCall = spy.mock.calls.find(([p, i]) => p === '/api/v1/questions' && i?.method === 'POST');
      expect(postCall).toBeTruthy();
      const body = JSON.parse(String(postCall?.[1]?.body));
      expect(body.visibility).toBe('PRIVATE');
      expect(body.classId).toBe('cls-adm-1');
    });
  });
});
