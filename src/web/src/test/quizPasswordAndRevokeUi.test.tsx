import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';
import { ClassDetailPage } from '../pages/ClassDetailPage';
import { QuizDetailPage } from '../pages/QuizDetailPage';
import { QuizBuilderPage } from '../pages/QuizBuilderPage';
import { SimpleAssignmentEditorPage } from '../pages/SimpleAssignmentEditorPage';

function renderRoutes(initialUrl: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <Routes>
          <Route path="/classes/:classId" element={<ClassDetailPage />} />
          <Route path="/quizzes/:quizId" element={<QuizDetailPage />} />
          <Route path="/quizzes/:quizId/manage" element={<QuizBuilderPage />} />
          <Route path="/assignments/:assignmentId/manage" element={<SimpleAssignmentEditorPage />} />
          <Route path="/assignments/:assignmentId/work" element={<div>Trang làm bài tập</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Direct click viewing, Quiz password gate & Revoke-to-draft workflows', () => {
  beforeEach(() => {
    useToastStore.setState({ items: [] });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useAuthStore.setState({ user: null });
  });

  it('STUDENT clicking free assignment card navigates directly to work page, and passwordless quiz card opens QuizDetailPage', async () => {
    useAuthStore.setState({
      user: { id: 's-1', email: 's@gmail.com', fullName: 'Học sinh An', sysRole: 'STUDENT', status: 'ACTIVE' },
    });

    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-1', ownerTeacherId: 't-1', name: 'Tin 11A1', status: 'ACTIVE', settings: '{}' };
      }
      if (path === '/api/v1/classes/cls-1/quizzes') {
        return [
          {
            id: 'qz-free',
            title: 'Đề mở tự do',
            status: 'PUBLISHED',
            durationMinutes: 20,
            maxScore: 10,
            maxAttempts: 2,
            selectionMode: 'MANUAL',
            hasSupervision: false,
            hasPassword: false,
            maxViolations: 5,
            autoSubmitOnLimit: true,
            showResultPolicy: 'IMMEDIATE',
            rowVersion: 1,
          },
        ];
      }
      if (path === '/api/v1/classes/cls-1/assignments') {
        return [
          {
            id: 'asg-hw',
            classId: 'cls-1',
            createdBy: 't-1',
            title: 'Bài tập Chương 1',
            assignmentType: 'HOMEWORK',
            status: 'PUBLISHED',
            maxScore: 10,
            rowVersion: 1,
            mySubmissionStatus: null,
          },
        ];
      }
      if (path === '/api/v1/quizzes/qz-free') {
        return {
          quiz: {
            id: 'qz-free',
            classId: 'cls-1',
            title: 'Đề mở tự do',
            description: 'Mô tả đề mở tự do',
            status: 'PUBLISHED',
            selectionMode: 'MANUAL',
            maxScore: 10,
            durationMinutes: 20,
            maxAttempts: 2,
            strictClose: true,
            shuffleQuestions: true,
            shuffleOptions: true,
            showResultPolicy: 'IMMEDIATE',
            showCorrectAnswers: true,
            requireFullscreen: false,
            trackFocusLoss: false,
            blockClipboard: false,
            detectDevTools: false,
            trackResizeAnomaly: false,
            hasSupervision: false,
            hasPassword: false,
            maxViolations: 5,
            autoSubmitOnLimit: true,
            questionCount: 5,
          },
          attempts: [],
        };
      }
      return [];
    });

    renderRoutes('/classes/cls-1?tab=assignments');
    const hwTitle = await screen.findByText('Bài tập Chương 1');
    fireEvent.click(hwTitle);
    await screen.findByText('Trang làm bài tập');

    cleanup();
    renderRoutes('/classes/cls-1?tab=quizzes');
    const quizTitle = await screen.findByText('Đề mở tự do');
    fireEvent.click(quizTitle);
    await screen.findByText('Lịch sử lượt làm bài (0)');
    expect(screen.getByText('Mô tả đề mở tự do')).toBeInTheDocument();
  });

  it('STUDENT clicking password quiz BEFORE OpenAt sees time-lock warning and AFTER OpenAt unlocks via QuizPasswordModal', async () => {
    useAuthStore.setState({
      user: { id: 's-1', email: 's@gmail.com', fullName: 'Học sinh An', sysRole: 'STUDENT', status: 'ACTIVE' },
    });

    const futureIso = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
    const pastIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    let unlocked = false;

    vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-1', ownerTeacherId: 't-1', name: 'Tin 11A1', status: 'ACTIVE', settings: '{}' };
      }
      if (path === '/api/v1/classes/cls-1/quizzes') {
        return [
          {
            id: 'qz-future',
            title: 'Đề khóa trước giờ mở',
            status: 'PUBLISHED',
            durationMinutes: 15,
            maxScore: 10,
            maxAttempts: 1,
            openAt: futureIso,
            selectionMode: 'MANUAL',
            hasSupervision: false,
            hasPassword: true,
            maxViolations: 5,
            autoSubmitOnLimit: true,
            showResultPolicy: 'IMMEDIATE',
            rowVersion: 1,
          },
          {
            id: 'qz-open',
            title: 'Đề mật khẩu đã mở',
            status: 'PUBLISHED',
            durationMinutes: 15,
            maxScore: 10,
            maxAttempts: 1,
            openAt: pastIso,
            selectionMode: 'MANUAL',
            hasSupervision: false,
            hasPassword: true,
            maxViolations: 5,
            autoSubmitOnLimit: true,
            showResultPolicy: 'IMMEDIATE',
            rowVersion: 1,
          },
        ];
      }
      if (path === '/api/v1/classes/cls-1/assignments') return [];
      if (path === '/api/v1/quizzes/qz-open' && !unlocked) {
        throw { statusCode: 403, errorCode: 'QUIZ_PASSWORD_REQUIRED', message: 'Vui lòng nhập mật khẩu', requestId: '1' };
      }
      if (path === '/api/v1/quizzes/qz-open/verify-password' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { password: string };
        if (body.password !== 'Secret2027') {
          throw { statusCode: 403, errorCode: 'INVALID_QUIZ_PASSWORD', message: 'Mật khẩu đề thi không đúng.', requestId: '2' };
        }
        unlocked = true;
        return { unlocked: true };
      }
      if (path === '/api/v1/quizzes/qz-open' && unlocked) {
        return {
          quiz: {
            id: 'qz-open',
            classId: 'cls-1',
            title: 'Đề mật khẩu đã mở',
            status: 'PUBLISHED',
            selectionMode: 'MANUAL',
            maxScore: 10,
            durationMinutes: 15,
            maxAttempts: 1,
            openAt: pastIso,
            strictClose: true,
            shuffleQuestions: true,
            shuffleOptions: true,
            showResultPolicy: 'IMMEDIATE',
            showCorrectAnswers: true,
            requireFullscreen: false,
            trackFocusLoss: false,
            blockClipboard: false,
            detectDevTools: false,
            trackResizeAnomaly: false,
            hasSupervision: false,
            hasPassword: true,
            maxViolations: 5,
            autoSubmitOnLimit: true,
            questionCount: 2,
          },
          attempts: [],
        };
      }
      return [];
    });

    renderRoutes('/classes/cls-1?tab=quizzes');
    const futureQuiz = await screen.findByText('Đề khóa trước giờ mở');
    expect(screen.getAllByText('Có mật khẩu')).toHaveLength(2);

    // Click before open time -> warning toast, stays on page
    fireEvent.click(futureQuiz);
    await waitFor(() => {
      expect(useToastStore.getState().items.some((t) => t.title === 'Đề thi chưa đến giờ mở')).toBe(true);
    });
    expect(screen.queryByRole('dialog')).toBeNull();

    // Click after open time -> opens QuizPasswordModal
    fireEvent.click(screen.getByText('Đề mật khẩu đã mở'));
    expect(await screen.findByRole('heading', { name: 'Nhập mật khẩu đề thi' })).toBeInTheDocument();

    const pwdInput = screen.getByPlaceholderText('Nhập mật khẩu...');
    fireEvent.change(pwdInput, { target: { value: 'WrongPwd' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mở khóa đề thi' }));
    expect(await screen.findByText('Mật khẩu đề thi không đúng.')).toBeInTheDocument();

    fireEvent.change(pwdInput, { target: { value: 'Secret2027' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mở khóa đề thi' }));
    expect(await screen.findByText('Lịch sử lượt làm bài (0)')).toBeInTheDocument();
  });

  it('TEACHER revokes PUBLISHED quiz to DRAFT before editing and sees password openAt validation', async () => {
    useAuthStore.setState({
      user: { id: 't-1', email: 't@gmail.com', fullName: 'Thầy Nam', sysRole: 'TEACHER', status: 'ACTIVE' },
    });

    let status: 'PUBLISHED' | 'DRAFT' = 'PUBLISHED';
    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-1', ownerTeacherId: 't-1', name: 'Tin 11A1', status: 'ACTIVE', settings: '{}' };
      }
      if (path === '/api/v1/topics?subjectId=subj-1') return [{ id: 'top-1', name: 'CSDL', depth: 1 }];
      if (path.startsWith('/api/v1/questions')) return [];
      if (path === '/api/v1/quizzes/qz-1/preview') {
        return {
          hasAttempts: false,
          quizQuestions: [],
          questions: [],
          quiz: {
            id: 'qz-1',
            classId: 'cls-1',
            title: 'Đề kiểm tra 15p',
            status,
            selectionMode: 'MANUAL',
            maxScore: 10,
            durationMinutes: 15,
            maxAttempts: 1,
            strictClose: true,
            shuffleQuestions: true,
            shuffleOptions: true,
            showResultPolicy: 'IMMEDIATE',
            showCorrectAnswers: true,
            requireFullscreen: false,
            trackFocusLoss: false,
            blockClipboard: false,
            detectDevTools: false,
            trackResizeAnomaly: false,
            hasPassword: false,
            maxViolations: 5,
            autoSubmitOnLimit: true,
            rowVersion: status === 'PUBLISHED' ? 1 : 2,
          },
        };
      }
      if (path === '/api/v1/quizzes/qz-1/revoke' && init?.method === 'POST') {
        status = 'DRAFT';
        return { id: 'qz-1', status: 'DRAFT', rowVersion: 2 };
      }
      return [];
    });

    renderRoutes('/quizzes/qz-1/manage?classId=cls-1');
    const revokeBtn = await screen.findByRole('button', { name: /Thu hồi về nháp để sửa/i });
    expect(screen.queryByRole('button', { name: /Lưu thay đổi đề thi/i })).toBeNull();

    fireEvent.click(revokeBtn);
    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận thu hồi về nháp' }));

    await waitFor(() => expect(spy).toHaveBeenCalledWith('/api/v1/quizzes/qz-1/revoke', { method: 'POST' }));
    expect(await screen.findByRole('button', { name: 'Lưu thay đổi đề thi' })).toBeInTheDocument();

    // Entering password without OpenAt triggers inline Vietnamese alert
    const pwdField = screen.getByLabelText(/Mật khẩu truy cập đề thi/i);
    fireEvent.change(pwdField, { target: { value: 'Pass1234' } });
    expect(await screen.findByText(/Đề thi có mật khẩu bắt buộc phải cấu hình Thời gian mở đề/i)).toBeInTheDocument();
  });

  it('TEACHER revokes PUBLISHED homework assignment to DRAFT before editing', async () => {
    useAuthStore.setState({
      user: { id: 't-1', email: 't@gmail.com', fullName: 'Thầy Nam', sysRole: 'TEACHER', status: 'ACTIVE' },
    });

    let status: 'PUBLISHED' | 'DRAFT' = 'PUBLISHED';
    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/assignments/asg-1/revoke' && init?.method === 'POST') {
        status = 'DRAFT';
        return { id: 'asg-1', status: 'DRAFT', rowVersion: 2 };
      }
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', subjectId: 'subj-1', ownerTeacherId: 't-1', name: 'Tin 11A1', status: 'ACTIVE', settings: '{}' };
      }
      if (path.startsWith('/api/v1/assignments/asg-1')) {
        return {
          assignment: {
            id: 'asg-1',
            classId: 'cls-1',
            createdBy: 't-1',
            title: 'Bài tập 1',
            assignmentType: 'HOMEWORK',
            instructions: 'Hoàn thành bài tập',
            maxScore: 10,
            status,
            rowVersion: status === 'PUBLISHED' ? 1 : 2,
          },
          topics: [],
          questions: [],
          hasSubmissions: false,
        };
      }
      return [];
    });

    renderRoutes('/assignments/asg-1/manage?classId=cls-1');
    const revokeBtn = await screen.findByRole('button', { name: 'Thu hồi về nháp' });
    expect(screen.queryByRole('button', { name: 'Lưu nháp' })).toBeNull();

    fireEvent.click(revokeBtn);
    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận thu hồi về nháp' }));

    await waitFor(() => expect(spy).toHaveBeenCalledWith('/api/v1/assignments/asg-1/revoke', { method: 'POST' }));
    expect(await screen.findByRole('button', { name: 'Lưu nháp' })).toBeInTheDocument();
  });
});
