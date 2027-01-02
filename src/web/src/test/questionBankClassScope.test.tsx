import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';
import { QuestionBankPage } from '../pages/QuestionBankPage';

function renderQuestionBank(initialUrl = '/question-bank') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <Routes>
          <Route path="/question-bank" element={<QuestionBankPage />} />
          <Route path="/classes" element={<div>Trang danh sách lớp</div>} />
          <Route path="/classes/:classId/quizzes/new" element={<div>Trang soạn đề lớp</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('QuestionBankPage class scoping', () => {
  beforeEach(() => {
    useToastStore.setState({ items: [] });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useAuthStore.setState({ user: null });
  });

  it('shows active teaching class selector for TEACHER, resets filters on class change, and routes Tạo đề thi to selected class', async () => {
    useAuthStore.setState({
      user: { id: 't-1', email: 't@gmail.com', fullName: 'Thầy Nam', sysRole: 'TEACHER', status: 'ACTIVE' },
    });

    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') {
        return [
          { id: 'cls-cs-1', subjectId: 'subj-cs', subjectName: 'Tin học', ownerTeacherId: 't-1', name: 'Tin học 11A1 - Học kỳ I', status: 'ACTIVE', membershipStatus: 'ACTIVE' },
          { id: 'cls-math-1', subjectId: 'subj-math', subjectName: 'Toán học', ownerTeacherId: 't-1', name: 'Toán 12A2', status: 'ACTIVE', membershipStatus: 'ACTIVE' },
          { id: 'cls-arch', subjectId: 'subj-cs', ownerTeacherId: 't-1', name: 'Lớp đã lưu trữ', status: 'ARCHIVED', membershipStatus: 'ACTIVE' },
        ];
      }
      if (path === '/api/v1/subjects') {
        return [
          { id: 'subj-cs', code: 'CS', name: 'Tin học' },
          { id: 'subj-math', code: 'MATH', name: 'Toán học' },
        ];
      }
      if (path === '/api/v1/subjects/subj-cs/topics') {
        return [{ id: 'top-cs', name: 'CSDL quan hệ', depth: 1, slug: 'csdl', isActive: true }];
      }
      if (path === '/api/v1/subjects/subj-math/topics') {
        return [{ id: 'top-math', name: 'Đạo hàm', depth: 1, slug: 'dao-ham', isActive: true }];
      }
      if (path === '/api/v1/questions?classId=cls-cs-1') {
        return [{ id: 'q-a1', type: 'SINGLE', content: 'Câu hỏi lớp 11A1', difficulty: 1, version: 1, rowVersion: 1, status: 'ACTIVE', visibility: 'PRIVATE', createdBy: 't-1' }];
      }
      if (path === '/api/v1/questions?classId=cls-math-1') {
        return [{ id: 'q-m2', type: 'SINGLE', content: 'Câu hỏi lớp 12A2', difficulty: 1, version: 1, rowVersion: 1, status: 'ACTIVE', visibility: 'PRIVATE', createdBy: 't-1' }];
      }
      return [];
    });

    renderQuestionBank();

    const classSelect = (await screen.findByLabelText('Chọn lớp học')) as HTMLSelectElement;
    expect(classSelect.value).toBe('cls-cs-1');
    expect(screen.queryByLabelText('Chọn môn học')).toBeNull();
    // Archived class excluded & no (CS)/(MATH) codes in class labels
    expect(screen.queryByRole('option', { name: /Lớp đã lưu trữ/i })).toBeNull();
    expect(screen.getByRole('option', { name: 'Tin học 11A1 - Học kỳ I' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /\(CS\)|\(MATH\)/ })).toBeNull();

    await screen.findByText('Câu hỏi lớp 11A1');
    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/questions?classId=cls-cs-1');

    // Type search before switching class
    const searchInput = screen.getByLabelText('Tìm nội dung câu hỏi') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'từ khóa' } });
    expect(searchInput.value).toBe('từ khóa');

    // Switch class -> resets filters and loads second class questions
    fireEvent.change(classSelect, { target: { value: 'cls-math-1' } });
    await waitFor(() => expect(searchInput.value).toBe(''));
    await screen.findByText('Câu hỏi lớp 12A2');
    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/questions?classId=cls-math-1');
    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/subjects/subj-math/topics');

    fireEvent.click(screen.getByRole('button', { name: /Thao tác khác/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tạo đề thi' }));
    await screen.findByText('Trang soạn đề lớp');
  });

  it('disables action buttons and links to /classes when TEACHER has 0 active classes', async () => {
    useAuthStore.setState({
      user: { id: 't-empty', email: 'empty@gmail.com', fullName: 'Thầy Mới', sysRole: 'TEACHER', status: 'ACTIVE' },
    });

    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/subjects') return [{ id: 'subj-cs', code: 'CS', name: 'Tin học' }];
      return [];
    });

    renderQuestionBank();

    await screen.findByText('Bạn chưa có lớp học nào. Hãy tạo lớp học trước để quản lý ngân hàng câu hỏi riêng của lớp.');
    expect(screen.getByRole('button', { name: /Thao tác khác/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Thêm câu hỏi mới/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Đi tới danh sách lớp' }));
    await screen.findByText('Trang danh sách lớp');
  });

  it('uses class-scoped QuestionBank UI for ADMIN (no SHARED/PRIVATE controls or cross-teacher banner)', async () => {
    useAuthStore.setState({
      user: { id: 'adm-1', email: 'admin@gmail.com', fullName: 'Quản trị', sysRole: 'ADMIN', status: 'ACTIVE' },
    });

    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path.startsWith('/api/v1/classes')) {
        return [
          { id: 'foreign', subjectId: 'subj-math', ownerTeacherId: 't', ownerTeacherName: 'Cô Hà', name: 'Toán 11', status: 'ACTIVE' },
          { id: 'old', subjectId: 'subj-math', ownerTeacherId: 't', ownerTeacherName: 'Cô Hà', name: 'Toán 10', status: 'ARCHIVED' },
          { id: 'cls-adm-1', subjectId: 'subj-math', subjectName: 'Toán học', ownerTeacherId: 'adm-1', name: 'Lớp Toán Admin', status: 'ACTIVE', membershipStatus: 'ACTIVE' },
        ];
      }
      if (path === '/api/v1/subjects') {
        return [{ id: 'subj-math', code: 'MATH', name: 'Toán học' }];
      }
      if (path === '/api/v1/subjects/subj-math/topics') return [];
      if (path === '/api/v1/questions?classId=cls-adm-1') {
        return [
          { id: 'q-a1', type: 'SINGLE', content: 'Câu hỏi lớp Admin', difficulty: 2, version: 1, rowVersion: 1, status: 'ACTIVE', visibility: 'PRIVATE', createdBy: 'adm-1' },
        ];
      }
      return [];
    });

    renderQuestionBank();

    const classSelect = (await screen.findByLabelText('Chọn lớp học')) as HTMLSelectElement;
    expect(classSelect.value).toBe('cls-adm-1');
    expect(screen.queryByLabelText('Chọn môn học')).toBeNull();
    expect(screen.queryByLabelText('Phạm vi câu hỏi')).toBeNull();
    expect(screen.queryByText(/quản lý câu hỏi của tất cả giáo viên/i)).toBeNull();
    expect(screen.queryByText(/Dùng chung/i)).toBeNull();
    expect(screen.queryByText(/Riêng tư/i)).toBeNull();
    expect(screen.getByText('Soạn câu hỏi theo từng lớp học và quản lý chủ đề của lớp.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Thao tác khác/i })).toBeInTheDocument();

    await screen.findByText('Câu hỏi lớp Admin');
    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/classes');
    expect(fetchSpy).not.toHaveBeenCalledWith('/api/v1/classes?ownedOnly=true');
    expect(Array.from(classSelect.querySelectorAll('optgroup'), g => g.label)).toEqual(['Lớp tôi dạy', 'Các lớp khác trong hệ thống']);
    fireEvent.change(classSelect, { target: { value: 'foreign' } });
    expect(await screen.findByText('GV phụ trách: Cô Hà')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Thao tác khác/i }));
    expect(screen.getByRole('menuitem', { name: /Sao chép từ lớp khác/i })).toBeEnabled();
    expect(screen.getByRole('menuitem', { name: 'Tạo đề thi' })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Thêm câu hỏi mới/ })).toBeEnabled();
    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/questions?classId=foreign');
    fireEvent.change(classSelect, { target: { value: 'old' } });
    expect(await screen.findByText(/Lớp đang được lưu trữ/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Thêm câu hỏi mới/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Thao tác khác/i }));
    expect(screen.getByRole('menuitem', { name: 'Tạo đề thi' })).toBeDisabled();
    fireEvent.click(screen.getByRole('tab', { name: /Cây chủ đề/i }));
    expect(screen.getByRole('button', { name: '+ Chủ đề' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '+ Kiến thức tiên quyết' })).toBeDisabled();
    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/questions?classId=cls-adm-1');
  });
});
