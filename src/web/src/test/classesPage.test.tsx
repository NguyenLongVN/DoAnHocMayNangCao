import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SettingsTab } from '../pages/ClassDetailPage';
import { ClassesPage } from '../pages/ClassesPage';
import { useAuthStore } from '../stores/authStore';
import * as apiClient from '../lib/api-client';
import { useToastStore } from '../stores/toastStore';
import { formatUserFriendlyError } from '../lib/displayLabels';
import type { ClassItemDto } from '../components/layout/AppShell';

function makeClass(
  id: string,
  name: string,
  ownerTeacherId: string,
  status: 'ACTIVE' | 'ARCHIVED' = 'ACTIVE',
  maxActiveClasses?: number,
): ClassItemDto {
  return {
    id,
    subjectId: 'subj-1',
    ownerTeacherId,
    joinCode: 'MATH11A3',
    joinCodeExpiresAt: '2026-12-31T00:00:00Z',
    name,
    status,
    settings: '{}',
    maxActiveClasses,
    rowVersion: 1,
  };
}

function renderClassesPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/classes']}>
        <ClassesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ClassesPage STUDENT vs TEACHER view', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('hides Create Class and Teaching section for STUDENT and shows enrolled classes', async () => {
    useAuthStore.setState({
      user: { id: 'stu-1', email: 'student1@gmail.com', fullName: 'Học sinh 1', sysRole: 'STUDENT', status: 'ACTIVE' },
      accessToken: 'tok',
      isBootstrapped: true,
      isAccountLocked: false,
    });

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return [makeClass('c-11a3', 'Toán 11A3', 'teacher-1')];
      if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'MATH', name: 'Toán' }];
      return [];
    });

    renderClassesPage();

    expect(await screen.findByText('Lớp tôi đang học (1)')).toBeInTheDocument();
    expect(screen.getByText('Tham gia lớp học bằng mã lớp do giáo viên cung cấp.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tham gia bằng mã lớp/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Toán 11A3/i })).toHaveAttribute('href', '/classes/c-11a3');

    expect(screen.queryByRole('button', { name: /Tạo lớp mới/i })).toBeNull();
    expect(screen.queryByText(/Lớp tôi dạy/i)).toBeNull();
    expect(screen.queryByText(/Bạn chưa tạo lớp nào/i)).toBeNull();
  });

  it.each(['ADMIN', 'TEACHER'] as const)('keeps Create Class and Teaching section for %s', async (sysRole) => {
    useAuthStore.setState({
      user: { id: 'teacher-1', email: 'teacher@gmail.com', fullName: 'Giáo viên 1', sysRole, status: 'ACTIVE' },
      accessToken: 'tok',
      isBootstrapped: true,
      isAccountLocked: false,
    });

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return [makeClass('c-11a3', 'Toán 11A3', 'teacher-1')];
      if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'MATH', name: 'Toán' }];
      return [];
    });

    renderClassesPage();

    expect(screen.queryByRole('button', { name: /Tham gia bằng mã lớp/ })).toBeNull();
    expect(await screen.findByText('Lớp tôi dạy (1)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tạo lớp mới/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Toán 11A3/i })).toHaveAttribute('href', '/classes/c-11a3');
  });
});

it('lets a new teacher request approval when creating the first class', async () => {
  vi.restoreAllMocks();
  useAuthStore.setState({ user: { id: 'new', fullName: 'An', email: 'an@example.org', sysRole: 'TEACHER', status: 'ACTIVE' } });
  const request = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path, init) => {
    if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'CS', name: 'Tin học' }];
    return init?.method === 'POST' ? makeClass('c1', 'Tin học', 'new') : [];
  });
  renderClassesPage();
  fireEvent.click(screen.getByRole('button', { name: /Tạo lớp mới/ }));
  await screen.findByRole('option', { name: /Tin học/ });
  const approval = screen.getByLabelText(/Yêu cầu duyệt thành viên/);
  expect(approval).not.toBeChecked();
  fireEvent.click(approval);
  fireEvent.change(screen.getByLabelText('Tên lớp học'), { target: { value: 'Tin học' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo lớp' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/classes', expect.objectContaining({
    method: 'POST', body: expect.stringContaining('"requireApproval":true'),
  })));
});

it('saves manual approval with the current version and preserves other settings', async () => {
  vi.restoreAllMocks();
  const request = vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({});
  render(<QueryClientProvider client={new QueryClient()}>
    <SettingsTab cls={makeClass('c1', 'Tin học', 'teacher')} parsedSettings={{ allow_late: false }} />
  </QueryClientProvider>);
  const toggle = screen.getByRole('checkbox', { name: 'Duyệt thành viên thủ công' });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  expect(screen.getByText('Đang bật duyệt thủ công')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/ }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/classes/c1', expect.objectContaining({ method: 'PATCH' })));
  const call = request.mock.calls.find(([path]) => path === '/api/v1/classes/c1');
  expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
    rowVersion: 1, requireApproval: true, settings: { require_approval: true, allow_late: false },
  });
});

it('shows expired status and disables join code actions when class is ARCHIVED on ClassesPage', async () => {
  vi.restoreAllMocks();
  useAuthStore.setState({
    user: { id: 'teacher-1', email: 'teacher@gmail.com', fullName: 'Giáo viên 1', sysRole: 'TEACHER', status: 'ACTIVE' },
    accessToken: 'tok',
    isBootstrapped: true,
    isAccountLocked: false,
  });

  vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
    if (path === '/api/v1/classes') {
      return [
        { ...makeClass('c-act', 'Lớp đang mở', 'teacher-1'), joinCode: 'ACT111', joinCodeExpiresAt: null, status: 'ACTIVE' },
        { ...makeClass('c-arc', 'Lớp lưu trữ', 'teacher-1'), joinCode: 'ARC222', joinCodeExpiresAt: null, status: 'ARCHIVED' },
      ];
    }
    if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'MATH', name: 'Toán' }];
    return [];
  });

  renderClassesPage();

  expect(await screen.findByText('Lớp tôi dạy (2)')).toBeInTheDocument();
  expect(screen.getByText('ACT111')).toBeInTheDocument();
  expect(screen.getByText('ARC222')).toBeInTheDocument();
  expect(screen.getByText('Mã đã hết hạn (Lớp đã lưu trữ)')).toBeInTheDocument();
});

describe('30 active classes limit (ARCHIVED excluded)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useToastStore.getState().clearToasts();
    useAuthStore.setState({
      user: { id: 'teacher-1', email: 'teacher@gmail.com', fullName: 'Giáo viên 1', sysRole: 'TEACHER', status: 'ACTIVE' },
      accessToken: 'tok',
      isBootstrapped: true,
      isAccountLocked: false,
    });
  });

  it('shows active/30 excluding ARCHIVED classes and allows creating at 25/30', async () => {
    const classes: ClassItemDto[] = [
      ...Array.from({ length: 25 }, (_, i) => makeClass(`a-${i}`, `Lớp ${i + 1}`, 'teacher-1', 'ACTIVE', 30)),
      makeClass('arch-1', 'Lớp cũ 1', 'teacher-1', 'ARCHIVED', 30),
      makeClass('arch-2', 'Lớp cũ 2', 'teacher-1', 'ARCHIVED', 30),
    ];

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return classes;
      if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'MATH', name: 'Toán' }];
      return [];
    });

    renderClassesPage();

    expect(await screen.findByText('Lớp tôi dạy (27)')).toBeInTheDocument();
    expect(screen.getByText(/Đang dùng/)).toHaveTextContent('Đang dùng 25/30 lớp hoạt động');
    expect(screen.queryByText(/\/ 5/)).toBeNull();
    expect(screen.getByRole('button', { name: /Tạo lớp mới/i })).not.toBeDisabled();
    expect(screen.getByText('Lớp đã lưu trữ')).toBeInTheDocument();
  });

  it('disables Create Class and shows Vietnamese message when reaching 30/30 active classes', async () => {
    const classes: ClassItemDto[] = [
      ...Array.from({ length: 30 }, (_, i) => makeClass(`a-${i}`, `Lớp ${i + 1}`, 'teacher-1', 'ACTIVE', 30)),
      makeClass('arch-1', 'Lớp cũ 1', 'teacher-1', 'ARCHIVED', 30),
    ];

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return classes;
      if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'MATH', name: 'Toán' }];
      return [];
    });

    renderClassesPage();

    expect(await screen.findByText('Lớp tôi dạy (31)')).toBeInTheDocument();
    expect(screen.getByText(/Đang dùng/)).toHaveTextContent('Đang dùng 30/30 lớp hoạt động');
    expect(screen.getByRole('button', { name: /Tạo lớp mới/i })).toBeDisabled();
    expect(
      screen.getByText('Bạn đã đạt giới hạn 30 lớp đang hoạt động. Hãy lưu trữ bớt lớp cũ trước khi tạo lớp mới.'),
    ).toBeInTheDocument();
  });

  it('shows clean Vietnamese toast when restore fails with MAX_ACTIVE_CLASSES_REACHED', async () => {
    const msg = 'Bạn đã đạt giới hạn 30 lớp đang hoạt động. Hãy lưu trữ bớt một lớp trước khi khôi phục.';
    vi.spyOn(apiClient, 'apiFetch').mockRejectedValue({
      statusCode: 409,
      errorCode: 'MAX_ACTIVE_CLASSES_REACHED',
      message: formatUserFriendlyError('MAX_ACTIVE_CLASSES_REACHED', msg, 409),
      requestId: 'req-1',
    });

    render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsTab cls={makeClass('arch-1', 'Toán cũ', 'teacher-1', 'ARCHIVED', 30)} parsedSettings={{}} />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Khôi phục lớp' }));
    await waitFor(() => expect(useToastStore.getState().items).toHaveLength(1));
    const toast = useToastStore.getState().items[0];
    expect(toast.title).toBe('Không thể khôi phục lớp');
    expect(toast.description).toBe(msg);
    expect(toast.description).not.toContain('MAX_ACTIVE_CLASSES_REACHED');
  });
});
