import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';
import { QuestionBankPage } from '../pages/QuestionBankPage';
import { QuestionEditorPage } from '../pages/QuestionEditorPage';

function renderWithRouter(initialEntry: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/classes" element={<div>Trang lớp học</div>} />
          <Route path="/question-bank" element={<QuestionBankPage />} />
          <Route path="/question-bank/new" element={<QuestionEditorPage />} />
          <Route path="/question-bank/:questionId/edit" element={<QuestionEditorPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...result, qc };
}

describe('QuestionBank class-scoped access & read-only states', () => {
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

  it('shows empty state with link to /classes and hides create buttons when teacher has no classes', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/subjects') return [];
      return [];
    });

    const { qc } = renderWithRouter('/question-bank');

    expect(await screen.findByText('Chưa có lớp học nào')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Thêm câu hỏi mới/i })).toBeDisabled();
    expect(qc.getQueryState(['subjects'])).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Đi tới danh sách lớp' }));
    expect(await screen.findByText('Trang lớp học')).toBeInTheDocument();
  });

  it('shows archived class notice and disables write controls when ADMIN views an ARCHIVED class', async () => {
    useAuthStore.setState({
      user: {
        id: 'admin-1',
        email: 'admin@gmail.com',
        fullName: 'Quản trị',
        sysRole: 'ADMIN',
        status: 'ACTIVE',
      },
    });
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') {
        return [
          {
            id: 'cls-arch',
            subjectId: 'subj-math',
            subjectName: 'Toán học',
            ownerTeacherId: 'admin-1',
            name: 'Toán 11A1 (Lưu trữ)',
            status: 'ARCHIVED',
            membershipStatus: 'ACTIVE',
          },
        ];
      }
      if (path === '/api/v1/subjects') {
        return [{ id: 'subj-math', code: 'MATH', name: 'Toán học' }];
      }
      if (path === '/api/v1/subjects/subj-math/topics') {
        return [{ id: 't-1', name: 'Hàm số', slug: 'ham-so', depth: 1, isActive: true }];
      }
      if (path === '/api/v1/questions?classId=cls-arch') {
        return [
          {
            id: 'q-own',
            classId: 'cls-arch',
            type: 'SINGLE',
            content: 'Câu hỏi lớp đã lưu trữ',
            difficulty: 1,
            version: 1,
            rowVersion: 1,
            status: 'ACTIVE',
            visibility: 'PRIVATE',
            createdBy: 'admin-1',
          },
        ];
      }
      return [];
    });

    renderWithRouter('/question-bank');

    expect(await screen.findByText('Câu hỏi lớp đã lưu trữ')).toBeInTheDocument();
    expect(screen.getByText(/Lớp đang được lưu trữ/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Xem chi tiết câu hỏi' })).toBeInTheDocument();

    // Write controls disabled/hidden on questions tab for archived class
    expect(screen.getByRole('button', { name: /Thêm câu hỏi mới/i })).toBeDisabled();
    expect(screen.queryByRole('link', { name: 'Chỉnh sửa câu hỏi' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Lưu trữ câu hỏi' })).toBeNull();

    // Switch to topics tab -> write controls also disabled/hidden
    fireEvent.click(screen.getByRole('tab', { name: /Cây chủ đề/i }));
    expect(await screen.findByText('Hàm số')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /\+ Chủ đề/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /\+ Kiến thức tiên quyết/i })).toBeDisabled();
    expect(screen.queryByRole('link', { name: /\+ Thêm câu hỏi/i })).toBeNull();
  });

  it('blocks direct navigation to /question-bank/new when teacher has no subjects or only read-only subjects', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/subjects') return [];
      return [];
    });

    const first = renderWithRouter('/question-bank/new');
    expect(await screen.findByText('Chưa có môn học nào')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đi tới Lớp học' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Lưu câu hỏi$/i })).toBeNull();
    first.unmount();

    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/subjects') {
        return [{ id: 'subj-math', code: 'MATH', name: 'Toán học', canWrite: false }];
      }
      return [];
    });

    renderWithRouter('/question-bank/new?subjectId=subj-math');
    expect(await screen.findByText('Chỉ xem — không thể tạo câu hỏi')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đi tới Lớp học' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Lưu câu hỏi$/i })).toBeNull();
  });

  it('blocks direct navigation to /question-bank/:id/edit when question belongs to read-only subject', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/subjects') {
        return [{ id: 'subj-math', code: 'MATH', name: 'Toán học', canWrite: false }];
      }
      if (path === '/api/v1/subjects/subj-math/topics') {
        return [{ id: 't-1', name: 'Hàm số', slug: 'ham-so', depth: 1, isActive: true }];
      }
      if (path === '/api/v1/questions/q-arch') {
        return {
          id: 'q-arch',
          subjectId: 'subj-math',
          subjectCode: 'MATH',
          subjectName: 'Toán học',
          rowVersion: 1,
          type: 'SINGLE',
          content: 'Câu hỏi đã lưu trữ',
          difficulty: 1,
          visibility: 'PRIVATE',
          canEdit: false,
          canWrite: false,
          options: [
            { label: 'A', content: 'Đúng', isCorrect: true, position: 1 },
            { label: 'B', content: 'Sai', isCorrect: false, position: 2 },
          ],
          topics: [{ topicId: 't-1', topicName: 'Hàm số', weight: 1 }],
        };
      }
      return [];
    });

    renderWithRouter('/question-bank/q-arch/edit');
    expect(await screen.findByText('Không có quyền chỉnh sửa câu hỏi này')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Lưu câu hỏi$/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Đi tới Lớp học' })).toBeInTheDocument();
  });
});
