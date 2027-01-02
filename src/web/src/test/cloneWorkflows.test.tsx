import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';
import { QuestionBankPage } from '../pages/QuestionBankPage';
import { ClassDetailPage } from '../pages/ClassDetailPage';

describe('CloneQuestionsModal & CloneQuizModal workflows', () => {
  beforeEach(() => {
    useToastStore.setState({ items: [] });
    useAuthStore.setState({
      user: {
        id: 't-1',
        email: 'teacher@gmail.com',
        fullName: 'Cô Linh',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
      accessToken: 'tok',
      isBootstrapped: true,
      isAccountLocked: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it.each(['TEACHER', 'ADMIN'] as const)('%s filters source classes by same subject in CloneQuestionsModal, selects all, clones questions, and refreshes target list', async (sysRole) => {
    useAuthStore.setState({ user: { ...useAuthStore.getState().user!, id: sysRole === 'ADMIN' ? 'adm' : 't-1', sysRole } });
    let clonedOnce = false;
    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes') {
        return [
          { id: 'cls-cs-a', subjectId: 'subj-cs', subjectName: 'Tin học', ownerTeacherId: 't-1', name: 'Tin học 11A1', status: 'ACTIVE', membershipStatus: 'ACTIVE' },
          { id: 'cls-cs-b', subjectId: 'subj-cs', subjectName: 'Tin học', ownerTeacherId: sysRole === 'ADMIN' ? 't-2' : 't-1', ownerTeacherName: 'Cô Mai', name: 'Tin học 11A2', status: 'ACTIVE', membershipStatus: 'ACTIVE' },
          { id: 'cls-cs-arch', subjectId: 'subj-cs', subjectName: 'Tin học', ownerTeacherId: 't-1', ownerTeacherName: 'Cô Linh', name: 'Tin học 11A0', status: 'ARCHIVED', membershipStatus: 'ACTIVE' },
          { id: 'cls-math', subjectId: 'subj-math', subjectName: 'Toán học', ownerTeacherId: 't-1', name: 'Toán 11A1', status: 'ACTIVE', membershipStatus: 'ACTIVE' },
        ];
      }
      if (path === '/api/v1/subjects') {
        return [{ id: 'subj-cs', code: 'CS', name: 'Tin học' }];
      }
      if (path === '/api/v1/subjects/subj-cs/topics') {
        return [{ id: 'top-1', name: 'CSDL', slug: 'csdl', depth: 1, isActive: true }];
      }
      if (path === '/api/v1/questions?classId=cls-cs-a') {
        return clonedOnce
          ? [
              { id: 'q-new-1', type: 'SINGLE', content: 'Khóa chính là gì?', difficulty: 1, version: 1, rowVersion: 1, status: 'ACTIVE' },
              { id: 'q-new-2', type: 'SHORT', content: 'Lệnh SELECT dùng để làm gì?', difficulty: 2, version: 1, rowVersion: 1, status: 'ACTIVE' },
            ]
          : [];
      }
      if (path === '/api/v1/questions?classId=cls-cs-b') {
        return [
          { id: 'q-src-1', type: 'SINGLE', content: 'Khóa chính là gì?', difficulty: 1, version: 1, rowVersion: 1, status: 'ACTIVE' },
          { id: 'q-src-2', type: 'SHORT', content: 'Lệnh SELECT dùng để làm gì?', difficulty: 2, version: 1, rowVersion: 1, status: 'ACTIVE' },
        ];
      }
      if (path === '/api/v1/questions/clone-from-class' && init?.method === 'POST') {
        clonedOnce = true;
        return {
          copiedCount: 2,
          sourceClassId: 'cls-cs-b',
          targetClassId: 'cls-cs-a',
          copiedQuestionIds: ['q-new-1', 'q-new-2'],
        };
      }
      return [];
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/question-bank?classId=cls-cs-a']}>
          <Routes>
            <Route path="/question-bank" element={<QuestionBankPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const moreBtn = await screen.findByRole('button', { name: /Thao tác khác/i });
    await waitFor(() => expect(moreBtn).toBeEnabled());
    fireEvent.click(moreBtn);
    const cloneBtn = await screen.findByRole('menuitem', { name: /Sao chép từ lớp khác/i });
    await waitFor(() => expect(cloneBtn).toBeEnabled());
    fireEvent.click(cloneBtn);

    const dialog = await screen.findByRole('dialog');
    const sourceSelect = within(dialog).getByLabelText('Chọn lớp nguồn') as HTMLSelectElement;
    // Excludes target cls-cs-a and different subject cls-math; keeps same-subject cls-cs-b and archived cls-cs-arch
    expect(within(dialog).queryByRole('option', { name: /Toán 11A1/ })).toBeNull();
    expect(within(dialog).queryByRole('option', { name: /Tin học 11A1/ })).toBeNull();
    expect(within(dialog).getByRole('option', { name: sysRole === 'ADMIN' ? 'Tin học 11A2 — Cô Mai' : 'Tin học 11A2' })).toBeInTheDocument();
    expect(within(dialog).getByRole('option', { name: sysRole === 'ADMIN' ? 'Tin học 11A0 — Cô Linh (Đã lưu trữ)' : 'Tin học 11A0 (Đã lưu trữ)' })).toBeInTheDocument();
    expect(sourceSelect.value).toBe('cls-cs-b');

    await within(dialog).findByText('Khóa chính là gì?');
    expect(within(dialog).getByText('Đã chọn 0 câu hỏi')).toBeInTheDocument();

    // Select all filtered questions
    const selectAllCheckbox = within(dialog).getByRole('checkbox', { name: /Chọn tất cả/i });
    fireEvent.click(selectAllCheckbox);
    expect(within(dialog).getByText('Đã chọn 2 câu hỏi')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: /Sao chép sang lớp hiện tại/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/questions/clone-from-class',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            sourceClassId: 'cls-cs-b',
            targetClassId: 'cls-cs-a',
            questionIds: ['q-src-1', 'q-src-2'],
          }),
        }),
      );
    });

    // Target list refreshes with cloned questions
    expect(await screen.findByText('Khóa chính là gì?')).toBeInTheDocument();
    expect(screen.getByText('Lệnh SELECT dùng để làm gì?')).toBeInTheDocument();
  });

  it('shows friendly Vietnamese message in CloneQuestionsModal when teacher has no other same-subject class', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes') {
        return [
          { id: 'cls-cs-a', subjectId: 'subj-cs', subjectName: 'Tin học', ownerTeacherId: 't-1', name: 'Tin học 11A1', status: 'ACTIVE', membershipStatus: 'ACTIVE' },
          { id: 'cls-math', subjectId: 'subj-math', subjectName: 'Toán học', ownerTeacherId: 't-1', name: 'Toán 11A1', status: 'ACTIVE', membershipStatus: 'ACTIVE' },
        ];
      }
      if (path === '/api/v1/subjects') return [{ id: 'subj-cs', code: 'CS', name: 'Tin học' }];
      return [];
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/question-bank?classId=cls-cs-a']}>
          <Routes>
            <Route path="/question-bank" element={<QuestionBankPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Thao tác khác/i }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Sao chép từ lớp khác/i }));
    expect(
      await screen.findByText('Hiện bạn chưa có lớp học nào khác cùng môn Tin học để sao chép câu hỏi.'),
    ).toBeInTheDocument();
  });

  it.each(['TEACHER', 'ADMIN'] as const)('%s opens CloneQuizModal from ClassDetailPage, filters same-subject active classes, clones quiz and navigates to builder', async (sysRole) => {
    useAuthStore.setState({ user: { ...useAuthStore.getState().user!, id: sysRole === 'ADMIN' ? 'adm' : 't-1', sysRole } });
    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes/cls-cs-a') {
        return {
          id: 'cls-cs-a',
          subjectId: 'subj-cs',
          subjectName: 'Tin học',
          ownerTeacherId: 't-1',
          joinCode: 'ABC12345',
          name: 'Tin học 11A1',
          status: 'ACTIVE',
          settings: '{}',
          rowVersion: 1,
        };
      }
      if (path === '/api/v1/classes') {
        return [
          { id: 'cls-cs-a', subjectId: 'subj-cs', subjectName: 'Tin học', ownerTeacherId: 't-1', name: 'Tin học 11A1', status: 'ACTIVE', membershipStatus: 'ACTIVE' },
          { id: 'cls-cs-b', subjectId: 'subj-cs', subjectName: 'Tin học', ownerTeacherId: sysRole === 'ADMIN' ? 't-2' : 't-1', ownerTeacherName: 'Cô Mai', name: 'Tin học 11A2', status: 'ACTIVE', membershipStatus: 'ACTIVE' },
          { id: 'cls-math', subjectId: 'subj-math', subjectName: 'Toán học', ownerTeacherId: 't-1', name: 'Toán 11A1', status: 'ACTIVE', membershipStatus: 'ACTIVE' },
        ];
      }
      if (path === '/api/v1/classes/cls-cs-a/quizzes') {
        return [
          {
            id: 'qz-src-1',
            classId: 'cls-cs-a',
            createdBy: 't-1',
            title: 'Kiểm tra giữa kỳ',
            status: 'PUBLISHED',
            selectionMode: 'MANUAL',
            maxScore: 10,
            durationMinutes: 45,
            maxAttempts: 1,
            strictClose: true,
            shuffleQuestions: true,
            shuffleOptions: true,
            showResultPolicy: 'IMMEDIATE',
            showCorrectAnswers: true,
            hasSupervision: false,
            hasPassword: true,
            maxViolations: 5,
            autoSubmitOnLimit: true,
          },
        ];
      }
      if (path === '/api/v1/classes/cls-cs-a/assignments') return [];
      if (path === '/api/v1/quizzes/qz-src-1/clone-to-class' && init?.method === 'POST') {
        return {
          id: 'qz-cloned-99',
          classId: 'cls-cs-b',
          title: 'Kiểm tra giữa kỳ (Bản sao)',
          status: 'DRAFT',
          clonedQuestionCount: 10,
        };
      }
      return [];
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/classes/cls-cs-a?tab=quizzes']}>
          <Routes>
            <Route path="/classes/:classId" element={<ClassDetailPage />} />
            <Route path="/quizzes/:quizId/manage" element={<div>Trang chỉnh sửa đề nhân bản</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const cloneTrigger = await screen.findByRole('button', { name: /^Nhân bản sang lớp khác$/i });
    fireEvent.click(cloneTrigger);

    const dialog = await screen.findByRole('dialog');
    const targetSelect = (await within(dialog).findByLabelText('Lớp đích')) as HTMLSelectElement;
    expect(targetSelect.value).toBe('cls-cs-b');
    if (sysRole === 'ADMIN') expect(targetSelect).toHaveDisplayValue('Tin học 11A2 — Cô Mai');
    expect(within(dialog).queryByRole('option', { name: /Toán 11A1/ })).toBeNull();
    expect((within(dialog).getByLabelText(/Tên đề thi mới/i) as HTMLInputElement).value).toBe('Kiểm tra giữa kỳ (Bản sao)');

    fireEvent.click(within(dialog).getByRole('button', { name: /^Nhân bản đề thi$/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/quizzes/qz-src-1/clone-to-class',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            targetClassId: 'cls-cs-b',
            title: 'Kiểm tra giữa kỳ (Bản sao)',
          }),
        }),
      );
    });

    expect(await screen.findByText('Trang chỉnh sửa đề nhân bản')).toBeInTheDocument();
  });
});
