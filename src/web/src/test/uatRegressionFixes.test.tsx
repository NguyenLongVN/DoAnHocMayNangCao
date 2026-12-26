import React, { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';
import { getAvatarInitials } from '../lib/avatar';
import { QuizBuilderPage } from '../pages/QuizBuilderPage';
import { ExamAttemptPage } from '../pages/ExamAttemptPage';

describe('UAT Regression Fixes', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useToastStore.setState({ items: [] });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('getAvatarInitials strips Vietnamese honorifics consistently', () => {
    expect(getAvatarInitials('Thầy Nguyễn Minh Tuấn')).toBe('MT');
    expect(getAvatarInitials('Cô Lê Thị Lan')).toBe('TL');
    expect(getAvatarInitials('Trần Gia Huy')).toBe('GH');
    expect(getAvatarInitials('', 'admin@gmail.com')).toBe('A');
  });

  it('QuizBuilderPage moves questions up and down repeatedly in StrictMode without crashing', async () => {
    useAuthStore.setState({
      user: {
        id: 'teacher-1',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Nguyễn Minh Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
    });
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-cs', ownerTeacherId: 'teacher-1', name: 'Tin học 11A1', status: 'ACTIVE' };
      }
      if (path.startsWith('/api/v1/topics')) return [{ id: 'top-1', name: 'SQL', depth: 1 }];
      if (path.startsWith('/api/v1/questions?')) return [];
      return {};
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <StrictMode>
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/classes/cls-1/quizzes/new']}>
            <Routes>
              <Route path="/classes/:classId/quizzes/new" element={<QuizBuilderPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </StrictMode>,
    );

    await screen.findByText(/Tin học 11A1/);
    fireEvent.click(screen.getByRole('button', { name: /\+ Thêm câu hỏi/i }));
    fireEvent.click(screen.getByRole('button', { name: /\+ Thêm câu hỏi/i }));
    fireEvent.change(screen.getByLabelText('Nội dung câu 1'), { target: { value: 'Câu A' } });
    fireEvent.change(screen.getByLabelText('Nội dung câu 2'), { target: { value: 'Câu B' } });

    // Move #2 up -> becomes #1; move #1 down -> goes back to #2; repeat
    fireEvent.click(screen.getAllByRole('button', { name: 'Di chuyển lên' })[1]);
    expect((screen.getByLabelText('Nội dung câu 1') as HTMLTextAreaElement).value).toBe('Câu B');
    expect((screen.getByLabelText('Nội dung câu 2') as HTMLTextAreaElement).value).toBe('Câu A');

    fireEvent.click(screen.getAllByRole('button', { name: 'Di chuyển xuống' })[0]);
    expect((screen.getByLabelText('Nội dung câu 1') as HTMLTextAreaElement).value).toBe('Câu A');
    expect((screen.getByLabelText('Nội dung câu 2') as HTMLTextAreaElement).value).toBe('Câu B');
  });

  it('ExamAttemptPage renders sequential A, B, C, D labels on shuffled options and persists flaggedIds across reload', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/attempts/att-123/state') {
        return {
          attemptId: 'att-123',
          quizId: 'q-1',
          status: 'IN_PROGRESS',
          attemptMode: 'PRACTICE',
          startedAt: new Date().toISOString(),
          deadlineAt: new Date(Date.now() + 600_000).toISOString(),
          serverTime: new Date().toISOString(),
          remainingSeconds: 600,
          maxViolations: 5,
          violationScore: 0,
          remainingViolationPoints: 5,
          autoSubmitOnLimit: false,
          sessionToken: 'tok-123',
          questions: [
            {
              id: 'snap-1',
              attemptId: 'att-123',
              position: 1,
              type: 'SINGLE',
              contentSnapshot: 'Chọn phương án đúng',
              maxPoints: 1,
              optionsSnapshot: [
                { id: 'o4', label: 'D', content: 'Nội dung 4' },
                { id: 'o1', label: 'A', content: 'Nội dung 1' },
                { id: 'o3', label: 'C', content: 'Nội dung 3' },
                { id: 'o2', label: 'B', content: 'Nội dung 2' },
              ],
            },
          ],
          savedAnswers: [],
        };
      }
      return {};
    });

    const renderAttempt = () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      return render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/attempts/att-123']}>
            <Routes>
              <Route path="/attempts/:attemptId" element={<ExamAttemptPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    };

    const firstMount = renderAttempt();
    expect(await screen.findByText('Nội dung 4')).toBeInTheDocument();

    // Displayed labels must be A, B, C, D in visual order (not D, A, C, B)
    const optionLabels = screen
      .getAllByText(/^[A-D]\.$/)
      .map((el) => el.textContent);
    expect(optionLabels).toEqual(['A.', 'B.', 'C.', 'D.']);

    // Flag question -> unmount -> remount (F5 simulation) -> flag persists
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Đánh dấu xem lại/i }));
    });
    expect(screen.getByRole('button', { name: /Bỏ đánh dấu/i })).toBeInTheDocument();
    firstMount.unmount();

    renderAttempt();
    expect(await screen.findByRole('button', { name: /Bỏ đánh dấu/i })).toBeInTheDocument();
  });
});
