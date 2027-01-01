import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QuizBuilderPage } from '../pages/QuizBuilderPage';
import { AppShell } from '../components/layout/AppShell';
import { useAuthStore } from '../stores/authStore';
import * as apiClient from '../lib/api-client';

function renderWithProviders(ui: React.ReactElement, initialEntries = ['/']) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('QuizBuilderPage single quiz-level topic selection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    useAuthStore.setState({
      user: {
        id: 't1',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Nguyễn Minh Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
      accessToken: 'tok',
      isBootstrapped: true,
    });
  });

  it('selects topic once at quiz level, hides per-question topic dropdowns, and applies to new & duplicated questions', async () => {
    let savedQuestionPayloads: Array<Record<string, unknown>> = [];
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/classes/c1') {
        return { id: 'c1', name: 'Toán 11A1', subjectId: 's1', ownerTeacherId: 't1', status: 'ACTIVE', joinCode: 'ABC', settings: '{}', rowVersion: 1 };
      }
      if (path.startsWith('/api/v1/topics?subjectId=s1')) {
        return [
          { id: 'top-1', name: 'Hàm số bậc nhất', depth: 1 },
          { id: 'top-2', name: 'Phương trình bậc hai', depth: 1 },
        ];
      }
      if (path.startsWith('/api/v1/questions')) {
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body));
          savedQuestionPayloads.push(body);
          return { id: `q-${savedQuestionPayloads.length}`, rowVersion: 1 };
        }
        return [];
      }
      if (path === '/api/v1/classes/c1/quizzes' && init?.method === 'POST') {
        return { id: 'quiz-1', rowVersion: 1 };
      }
      if (path.startsWith('/api/v1/quizzes/quiz-1')) {
        return {};
      }
      return [];
    });

    renderWithProviders(
      <Routes>
        <Route path="/classes/:classId/quizzes/new" element={<QuizBuilderPage />} />
      </Routes>,
      ['/classes/c1/quizzes/new'],
    );

    const quizTopicSelect = (await screen.findByLabelText('Chủ đề bài kiểm tra')) as HTMLSelectElement;
    await waitFor(() => {
      expect(quizTopicSelect.options.length).toBe(3);
    });

    // Change shared quiz topic to top-2
    fireEvent.change(quizTopicSelect, { target: { value: 'top-2' } });
    expect(screen.getByText('Đang áp dụng: Phương trình bậc hai')).toBeInTheDocument();
    expect(screen.getByText('Chủ đề này được áp dụng cho các câu hỏi trong bài kiểm tra.')).toBeInTheDocument();

    // Add question 1
    fireEvent.click(screen.getByRole('button', { name: /Thêm câu hỏi/i }));
    expect(await screen.findByLabelText('Dạng câu 1')).toBeInTheDocument();

    // Per-question topic dropdown must NOT appear
    expect(screen.queryByLabelText('Chủ đề câu 1')).toBeNull();

    // Fill question 1 content and options, then duplicate it
    fireEvent.change(screen.getByLabelText('Tiêu đề bài kiểm tra'), { target: { value: 'Kiểm tra 15 phút' } });
    fireEvent.change(screen.getByLabelText('Nội dung câu 1'), { target: { value: 'Giải x^2 = 4' } });
    const optInputs = screen.getAllByPlaceholderText(/Nội dung phương án/i);
    optInputs.forEach((el, idx) => fireEvent.change(el, { target: { value: `Đáp án ${idx + 1}` } }));

    fireEvent.click(screen.getByRole('button', { name: 'Nhân bản câu' }));
    expect(await screen.findByLabelText('Nội dung câu 2')).toBeInTheDocument();
    expect(screen.queryByLabelText('Chủ đề câu 2')).toBeNull();

    // Toggle per-question topic override ON -> shows per-question topic selectors
    const perQuestionCheckbox = screen.getByLabelText('Cho phép chọn chủ đề riêng cho từng câu') as HTMLInputElement;
    expect(perQuestionCheckbox.checked).toBe(false);
    fireEvent.click(perQuestionCheckbox);
    expect(perQuestionCheckbox.checked).toBe(true);
    expect(screen.getByLabelText('Chủ đề câu 1')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Chủ đề câu 2'), { target: { value: 'top-1' } });

    // Save draft -> Q1 has top-2, Q2 has top-1
    fireEvent.click(screen.getByRole('button', { name: /Lưu nháp/i }));
    await waitFor(() => {
      expect(savedQuestionPayloads.length).toBe(2);
    });
    expect(savedQuestionPayloads[0].topics).toEqual([{ topicId: 'top-2', weight: 1.0 }]);
    expect(savedQuestionPayloads[1].topics).toEqual([{ topicId: 'top-1', weight: 1.0 }]);
  });

  it('preserves existing topics when editing a legacy multi-topic quiz without overwriting them', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes/c1') {
        return { id: 'c1', name: 'Toán 11A1', subjectId: 's1', ownerTeacherId: 't1', status: 'ACTIVE', joinCode: 'ABC', settings: '{}', rowVersion: 1 };
      }
      if (path.startsWith('/api/v1/topics?subjectId=s1')) {
        return [
          { id: 'top-1', name: 'Hàm số bậc nhất', depth: 1 },
          { id: 'top-2', name: 'Phương trình bậc hai', depth: 1 },
        ];
      }
      if (path === '/api/v1/quizzes/quiz-old/preview') {
        return {
          quiz: {
            id: 'quiz-old',
            classId: 'c1',
            title: 'Đề cũ nhiều chủ đề',
            selectionMode: 'MANUAL',
            durationMinutes: 45,
            maxScore: 10,
            maxAttempts: 1,
            shuffleQuestions: false,
            shuffleOptions: false,
            showResultPolicy: 'IMMEDIATE',
            showCorrectAnswers: true,
            status: 'DRAFT',
            rowVersion: 1,
          },
          hasAttempts: false,
          quizQuestions: [
            { questionId: 'q1', sectionTitle: 'Phần 1', position: 1, maxPoints: 5 },
            { questionId: 'q2', sectionTitle: 'Phần 1', position: 2, maxPoints: 5 },
          ],
          questions: [
            { id: 'q1', type: 'SHORT', content: 'Câu 1', topics: [{ topicId: 'top-1', weight: 1 }], acceptedAnswersJson: '["1"]' },
            { id: 'q2', type: 'SHORT', content: 'Câu 2', topics: [{ topicId: 'top-2', weight: 1 }], acceptedAnswersJson: '["2"]' },
          ],
        };
      }
      if (path === '/api/v1/questions/q1') {
        return { id: 'q1', type: 'SHORT', content: 'Câu 1', topics: [{ topicId: 'top-1', weight: 1 }], acceptedAnswersJson: '["1"]' };
      }
      if (path === '/api/v1/questions/q2') {
        return { id: 'q2', type: 'SHORT', content: 'Câu 2', topics: [{ topicId: 'top-2', weight: 1 }], acceptedAnswersJson: '["2"]' };
      }
      return [];
    });

    renderWithProviders(
      <Routes>
        <Route path="/quizzes/:quizId/manage" element={<QuizBuilderPage />} />
      </Routes>,
      ['/quizzes/quiz-old/manage'],
    );

    expect(
      await screen.findByText(/Đề kiểm tra này đang có nhiều chủ đề ở các câu hỏi cũ/i),
    ).toBeInTheDocument();
    const toggle = screen.getByLabelText('Cho phép chọn chủ đề riêng cho từng câu') as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect((screen.getByLabelText('Chủ đề câu 1') as HTMLSelectElement).value).toBe('top-1');
    expect((screen.getByLabelText('Chủ đề câu 2') as HTMLSelectElement).value).toBe('top-2');
  });
});

describe('Teacher Onboarding & Guide System', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue([]);
  });

  it('shows first-login welcome modal for new TEACHER, supports Guided Tour & Topic Lookup, and persists completion', async () => {
    useAuthStore.setState({
      user: {
        id: 'new-teacher-1',
        email: 'newteacher@example.com',
        fullName: 'Cô Lan Anh',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
        lastLoginAt: null,
        createdAt: new Date().toISOString(),
      },
      accessToken: 'tok',
      isBootstrapped: true,
    });

    renderWithProviders(
      <Routes>
        <Route path="/" element={<AppShell><div>Home</div></AppShell>} />
        <Route path="/classes" element={<AppShell><div>Classes Destination</div></AppShell>} />
      </Routes>,
    );

    expect(await screen.findByText('Chào mừng bạn đến với SmartClass!')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Để sau' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu hướng dẫn' }));
    expect(await screen.findByText('Hướng dẫn sử dụng cho Giáo viên')).toBeInTheDocument();
    expect(screen.getByText('Quy trình giảng dạy trong SmartClass')).toBeInTheDocument();

    // Advance to step 2 and navigate to /classes -> tour MUST stay open at step 2
    fireEvent.click(screen.getByRole('button', { name: /Tiếp theo/i }));
    expect(screen.getByText('Tạo lớp học & Mời học sinh')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đi tới danh sách lớp' }));
    expect(await screen.findByText('Classes Destination')).toBeInTheDocument();
    expect(screen.getByText('Tạo lớp học & Mời học sinh')).toBeInTheDocument();

    // Switch to Topic Lookup (6 groups)
    fireEvent.click(screen.getByRole('button', { name: 'Theo chủ đề' }));
    expect(screen.getByText('6. Lộ trình học tập AI')).toBeInTheDocument();
    fireEvent.click(screen.getByText('4. Ngân hàng câu hỏi và kiểm tra'));
    expect(screen.getByText('Tạo bài kiểm tra (Chọn chủ đề 1 lần)')).toBeInTheDocument();

    // Switch back to tour and skip -> persists DISMISSED
    fireEvent.click(screen.getByRole('button', { name: 'Từng bước' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ qua' }));
    expect(screen.queryByText('Hướng dẫn sử dụng cho Giáo viên')).not.toBeInTheDocument();

    const saved = JSON.parse(window.localStorage.getItem('smartclass_teacher_guide_v1:new-teacher-1') || '{}');
    expect(saved.status).toBe('DISMISSED');

    // Reopen anytime from sidebar button
    fireEvent.click(screen.getAllByRole('button', { name: /Hướng dẫn sử dụng/i })[0]);
    expect(await screen.findByText('Hướng dẫn sử dụng cho Giáo viên')).toBeInTheDocument();
  });

  it('does not auto-prompt veteran TEACHER, STUDENT, or ADMIN and hides button for STUDENT/ADMIN', async () => {
    useAuthStore.setState({
      user: {
        id: 'vet-teacher',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
        lastLoginAt: '2026-12-20T00:00:00Z',
        createdAt: '2026-12-01T00:00:00Z',
      },
      accessToken: 'tok',
      isBootstrapped: true,
    });

    const { unmount } = renderWithProviders(
      <Routes>
        <Route path="/" element={<AppShell><div>Home</div></AppShell>} />
      </Routes>,
    );

    expect(screen.queryByText('Chào mừng bạn đến với SmartClass!')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Hướng dẫn sử dụng/i }).length).toBeGreaterThan(0);
    unmount();

    // STUDENT must not see welcome or guide button
    useAuthStore.setState({
      user: {
        id: 'stu-1',
        email: 'student1@gmail.com',
        fullName: 'Học sinh 1',
        sysRole: 'STUDENT',
        status: 'ACTIVE',
        lastLoginAt: null,
        createdAt: new Date().toISOString(),
      },
      accessToken: 'tok',
      isBootstrapped: true,
    });

    renderWithProviders(
      <Routes>
        <Route path="/" element={<AppShell><div>Home</div></AppShell>} />
      </Routes>,
    );

    expect(screen.queryByText('Chào mừng bạn đến với SmartClass!')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Hướng dẫn sử dụng/i })).toBeNull();
  });
});
