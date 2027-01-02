import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';
import { QuestionBankPage } from '../pages/QuestionBankPage';
import { QuestionDetailPage } from '../pages/QuestionDetailPage';
import { QuestionEditorPage } from '../pages/QuestionEditorPage';

describe('QuestionDetailPage & QuestionBankPage Xem navigation', () => {
  beforeEach(() => {
    useToastStore.setState({ items: [] });
    useAuthStore.setState({
      user: {
        id: 'teacher-1',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Nguyễn Minh Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders QuestionDetailPage, toggles "Hiện đáp án & giải thích", and navigates to edit & create', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') {
        return [{ id: 'cls-cs-1', subjectId: 'subj-cs', ownerTeacherId: 'teacher-1', name: 'Tin học 11A1', subjectName: 'Tin học', status: 'ACTIVE', membershipStatus: 'ACTIVE' }];
      }
      if (path === '/api/v1/subjects') {
        return [{ id: 'subj-cs', code: 'CS', name: 'Tin học' }];
      }
      if (path === '/api/v1/subjects/subj-cs/topics') {
        return [{ id: 'top-sql', name: 'Truy vấn SQL', slug: 'sql', depth: 2, isActive: true }];
      }
      if (path === '/api/v1/questions/q-detail-1') {
        return {
          id: 'q-detail-1',
          subjectId: 'subj-cs',
          subjectCode: 'CS',
          subjectName: 'Tin học',
          rowVersion: 1,
          type: 'SINGLE',
          questionType: 'SINGLE',
          content: 'Hàm nào dùng để đếm số bản ghi trong SQL?',
          difficulty: 2,
          visibility: 'SHARED',
          canEdit: true,
          canWrite: true,
          explanation: 'COUNT(*) trả về tổng số dòng thỏa điều kiện.',
          options: [
            { id: 'o1', label: 'A', content: 'COUNT()', text: 'COUNT()', isCorrect: true, position: 1, order: 1 },
            { id: 'o2', label: 'B', content: 'SUM()', text: 'SUM()', isCorrect: false, position: 2, order: 2 },
          ],
          topics: [{ topicId: 'top-sql', topicName: 'Truy vấn SQL', weight: 1 }],
        };
      }
      return [];
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/question-bank/q-detail-1']}>
          <Routes>
            <Route path="/question-bank" element={<div>Danh sách ngân hàng câu hỏi</div>} />
            <Route path="/question-bank/new" element={<QuestionEditorPage />} />
            <Route path="/question-bank/:questionId" element={<QuestionDetailPage />} />
            <Route path="/question-bank/:questionId/edit" element={<QuestionEditorPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Chi tiết câu hỏi' })).toBeInTheDocument();
    const backButtons = screen.getAllByRole('button', { name: 'Quay lại Ngân hàng câu hỏi' });
    expect(backButtons).toHaveLength(1);
    expect(backButtons[0]).not.toHaveTextContent('Quay lại Ngân hàng câu hỏi');
    expect(screen.getByText('Hàm nào dùng để đếm số bản ghi trong SQL?')).toBeInTheDocument();
    expect(screen.getByText('Tin học')).toBeInTheDocument();
    expect(screen.getByText('Truy vấn SQL')).toBeInTheDocument();
    expect(screen.getByText('Đáp án đúng')).toBeInTheDocument();
    expect(screen.getByText('COUNT(*) trả về tổng số dòng thỏa điều kiện.')).toBeInTheDocument();

    // Toggle "Hiện đáp án & giải thích" off -> hides answer badge and explanation
    const toggleBtn = screen.getByRole('switch', { name: /Hiện đáp án & giải thích/i });
    expect(toggleBtn).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByText('Đáp án đúng')).toBeNull();
    expect(screen.queryByText('COUNT(*) trả về tổng số dòng thỏa điều kiện.')).toBeNull();

    // Toggle back on
    fireEvent.click(toggleBtn);
    expect(screen.getByText('Đáp án đúng')).toBeInTheDocument();

    // Navigate to Edit
    fireEvent.click(screen.getByRole('button', { name: /Chỉnh sửa câu hỏi/i }));
    expect(await screen.findByRole('heading', { name: 'Chỉnh sửa câu hỏi' })).toBeInTheDocument();
  });

  it('navigates to QuestionDetailPage when clicking "Tạo câu hỏi mới" or from QuestionBankPage "Xem" link', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') {
        return [{ id: 'cls-cs-1', subjectId: 'subj-cs', ownerTeacherId: 'teacher-1', name: 'Tin học 11A1', subjectName: 'Tin học', status: 'ACTIVE', membershipStatus: 'ACTIVE' }];
      }
      if (path === '/api/v1/subjects') {
        return [{ id: 'subj-cs', code: 'CS', name: 'Tin học' }];
      }
      if (path === '/api/v1/subjects/subj-cs/topics') {
        return [{ id: 'top-sql', name: 'Truy vấn SQL', slug: 'sql', depth: 2, isActive: true }];
      }
      if (path === '/api/v1/questions?classId=cls-cs-1') {
        return [
          {
            id: 'q-shared-1',
            type: 'SHORT',
            content: 'Từ khóa sắp xếp kết quả trong SQL?',
            difficulty: 1,
            version: 1,
            rowVersion: 1,
            status: 'ACTIVE',
            visibility: 'SHARED',
            createdBy: 'admin-1',
          },
        ];
      }
      if (path === '/api/v1/questions/q-shared-1') {
        return {
          id: 'q-shared-1',
          subjectId: 'subj-cs',
          subjectCode: 'CS',
          subjectName: 'Tin học',
          rowVersion: 1,
          type: 'SHORT',
          questionType: 'SHORT',
          content: 'Từ khóa sắp xếp kết quả trong SQL?',
          difficulty: 1,
          visibility: 'SHARED',
          canEdit: false,
          canWrite: true,
          explanation: 'Dùng ORDER BY để sắp xếp tăng/giảm dần.',
          acceptedAnswers: '["ORDER BY"]',
          gradingRubric: '{"criteria":"Đúng cú pháp ORDER BY"}',
          options: [],
          topics: [{ topicId: 'top-sql', topicName: 'Truy vấn SQL', weight: 1 }],
        };
      }
      return [];
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/question-bank']}>
          <Routes>
            <Route path="/question-bank" element={<QuestionBankPage />} />
            <Route path="/question-bank/new" element={<QuestionEditorPage />} />
            <Route path="/question-bank/:questionId" element={<QuestionDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const viewLink = await screen.findByRole('link', { name: 'Xem chi tiết câu hỏi' });
    expect(viewLink).toHaveAttribute('href', '/question-bank/q-shared-1?classId=cls-cs-1');
    fireEvent.click(viewLink);

    expect(await screen.findByRole('heading', { name: 'Chi tiết câu hỏi' })).toBeInTheDocument();
    expect(screen.getByText('ORDER BY')).toBeInTheDocument();
    expect(screen.getByText('Đúng cú pháp ORDER BY')).toBeInTheDocument();
    // SHARED question owned by admin -> teacher cannot edit/archive, but can create new
    expect(screen.queryByRole('button', { name: /Chỉnh sửa câu hỏi/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Tạo câu hỏi mới/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Tạo câu hỏi mới' })).toBeInTheDocument();
    });
  });
});
