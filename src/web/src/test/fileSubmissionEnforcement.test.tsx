import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { AssignmentWorkPage } from '../pages/AssignmentWorkPage';
import { SimpleAssignmentEditorPage } from '../pages/SimpleAssignmentEditorPage';
import * as api from '../lib/api-client';
import * as upload from '../lib/upload';

function renderWorkPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/assignments/asg-file-1/work']}>
        <Routes>
          <Route path="/assignments/:assignmentId/work" element={<AssignmentWorkPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderSimpleEditor() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/classes/cls-1/assignments/new']}>
        <Routes>
          <Route path="/classes/:classId/assignments/new" element={<SimpleAssignmentEditorPage />} />
          <Route path="/assignments/:assignmentId/manage" element={<div>Quản lý bài tập</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Required File Submission & Format Enforcement', () => {
  beforeEach(() => {
    useToastStore.setState({ items: [] });
    useAuthStore.setState({
      user: {
        id: 'stu-1',
        email: 'student@gmail.com',
        fullName: 'Trần Gia Huy',
        sysRole: 'STUDENT',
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

  it('blocks text-only submission, rejects wrong file extension without upload, and allows valid PDF submission', async () => {
    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/assignments/asg-file-1/my-work') {
        return {
          assignment: {
            id: 'asg-file-1',
            classId: 'cls-1',
            createdBy: 'teacher-1',
            title: 'Báo cáo thực hành SQL',
            assignmentType: 'HOMEWORK',
            instructions: 'Nộp file PDF báo cáo.',
            maxScore: 10,
            requireFileSubmission: true,
            allowedFileExtensions: ['.pdf'],
            maxFileSizeMb: 5,
            status: 'PUBLISHED',
            showCorrectAnswers: false,
            publishGradesPolicy: 'AFTER_GRADING',
            rowVersion: 1,
          },
          questions: [],
          draftSubmission: null,
          submittedVersions: [],
        };
      }
      if (path === '/api/v1/assignments/asg-file-1/submissions' && init?.method === 'POST') {
        return { id: 'sub-1', status: 'SUBMITTED', scanStatus: 'PENDING' };
      }
      return [];
    });

    const uploadSpy = vi.spyOn(upload, 'presignAndUploadFile').mockResolvedValue({
      objectKey: 'uploads/cls-1/submission/bao-cao.pdf',
      mimeType: 'application/pdf',
    });

    renderWorkPage();

    expect(await screen.findByText('Bắt buộc nộp tệp')).toBeInTheDocument();
    expect(screen.getByText(/Định dạng chấp nhận: \.pdf • Tối đa 5 MB/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Đánh dấu đã hoàn thành/i })).toBeNull();

    const submitBtn = screen.getByRole('button', { name: 'Nộp bài' });
    expect(submitBtn).toBeDisabled();

    // 1. Typing random text does NOT enable Nộp bài when requireFileSubmission=true
    const noteBox = screen.getByPlaceholderText(/Nhập câu trả lời, ghi chú/i);
    fireEvent.change(noteBox, { target: { value: 'ewrtdyfgyiu' } });
    expect(submitBtn).toBeDisabled();
    expect(screen.getByText(/Vui lòng tải lên tệp đúng định dạng để kích hoạt nút nộp bài/i)).toBeInTheDocument();

    // 2. Selecting wrong format (.txt) shows inline error and NEVER calls presignAndUploadFile
    const fileInput = document.getElementById('legacy-sub-file') as HTMLInputElement;
    expect(fileInput.accept).toBe('.pdf');
    fireEvent.change(fileInput, {
      target: { files: [new File(['hello'], 'notes.txt', { type: 'text/plain' })] },
    });

    const err = await screen.findByRole('alert');
    expect(err).toHaveTextContent(/notes\.txt.*không đúng định dạng yêu cầu/i);
    expect(uploadSpy).not.toHaveBeenCalled();
    expect(submitBtn).toBeDisabled();

    fireEvent.change(fileInput, {
      target: { files: [new File(['test 123'], 'fake.pdf', { type: 'application/pdf' })] },
    });
    expect(await screen.findByText(/Nội dung tệp không đúng định dạng PDF/)).toBeInTheDocument();
    expect(submitBtn).toBeDisabled();
    expect(uploadSpy).not.toHaveBeenCalled();

    // 3. Selecting valid .pdf enables Nộp bài, shows valid file card, and submits cleanly
    fireEvent.change(fileInput, {
      target: { files: [new File(['%PDF-1.4 ok'], 'bao-cao.pdf', { type: 'application/pdf' })] },
    });

    expect(screen.queryByText(/notes\.txt/i)).toBeNull();
    expect(await screen.findByText('bao-cao.pdf')).toBeInTheDocument();
    expect(submitBtn).toBeEnabled();

    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledTimes(1);
      const postCall = fetchSpy.mock.calls.find(
        ([p, i]) => p === '/api/v1/assignments/asg-file-1/submissions' && i?.method === 'POST',
      );
      expect(postCall).toBeTruthy();
      const body = JSON.parse(String(postCall?.[1]?.body));
      expect(body.attachmentKey).toBe('uploads/cls-1/submission/bao-cao.pdf');
    });
  });

  it('allows teacher in SimpleAssignmentEditorPage to require file submission with chosen formats and size', async () => {
    useAuthStore.setState({
      user: {
        id: 'teacher-1',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
    });

    const spy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/classes/cls-1') {
        return { id: 'cls-1', name: 'Tin học 11A1', status: 'ACTIVE' };
      }
      if (path === '/api/v1/classes/cls-1/assignments' && init?.method === 'POST') {
        return { id: 'created-asg-file', title: 'Bài nộp code' };
      }
      return {};
    });

    renderSimpleEditor();

    const titleInput = await screen.findByPlaceholderText(/Ví dụ: Đọc tài liệu/i);
    fireEvent.change(titleInput, { target: { value: 'Nộp mã nguồn Python' } });
    fireEvent.change(screen.getByPlaceholderText(/Nhập nội dung bài tập/i), {
      target: { value: 'Nộp file nén hoặc PDF báo cáo' },
    });

    fireEvent.click(screen.getByRole('checkbox', { name: /Bắt buộc học sinh nộp tệp đính kèm/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Nén (.zip)' }));

    fireEvent.change(screen.getByLabelText(/Dung lượng tối đa \(MB\)/i), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Giao bài' }));

    await waitFor(() => {
      const postCall = spy.mock.calls.find(
        ([p, i]) => p === '/api/v1/classes/cls-1/assignments' && i?.method === 'POST',
      );
      expect(postCall).toBeTruthy();
      const body = JSON.parse(String(postCall?.[1]?.body));
      expect(body.requireFileSubmission).toBe(true);
      expect(body.allowedFileExtensions).toContain('.pdf');
      expect(body.allowedFileExtensions).toContain('.zip');
      expect(body.maxFileSizeMb).toBe(8);
    });
  });
});
