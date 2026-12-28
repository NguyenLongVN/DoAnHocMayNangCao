import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell, type ClassItemDto } from '../components/layout/AppShell';
import { useAuthStore } from '../stores/authStore';
import * as apiClient from '../lib/api-client';

function makeClass(id: string, name: string, ownerTeacherId: string): ClassItemDto {
  return {
    id,
    subjectId: 'subj-1',
    ownerTeacherId,
    joinCode: 'ABC123',
    joinCodeExpiresAt: '2026-12-31T00:00:00Z',
    name,
    status: 'ACTIVE',
    settings: '{}',
    rowVersion: 1,
  };
}

function renderShell() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/classes']}>
        <AppShell>
          <div>Main Content</div>
        </AppShell>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AppShell Sidebar role-aware class list', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: { id: 'stu-1', email: 'student1@gmail.com', fullName: 'Học sinh 1', sysRole: 'STUDENT', status: 'ACTIVE' },
      accessToken: 'tok',
      isBootstrapped: true,
      isAccountLocked: false,
    });
  });

  it('shows "Lớp tôi đang học (0)" and "Chưa tham gia lớp nào" for student with 0 classes', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return [];
      return [];
    });

    renderShell();

    expect(await screen.findByText('Lớp tôi đang học (0)')).toBeInTheDocument();
    expect(screen.getByText('Chưa tham gia lớp nào')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Lớp học của tôi/i })).toHaveAttribute('href', '/classes');
    expect(screen.getByRole('link', { name: /Lộ trình học tập/i })).toHaveAttribute('href', '/my-learning-paths');
    expect(screen.getByRole('link', { name: /Lịch học & Kiểm tra/i })).toHaveAttribute('href', '/my-schedule');
    expect(screen.queryByText(/Lớp tôi dạy/i)).toBeNull();
  });

  it('shows "Lớp tôi đang học (1)" and navigates to class for student with 1 enrolled class', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return [makeClass('c1', 'Toán 10A1', 'teacher-1')];
      return [];
    });

    renderShell();

    expect(await screen.findByText('Lớp tôi đang học (1)')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Toán 10A1' });
    expect(link).toHaveAttribute('href', '/classes/c1');
    expect(screen.queryByText(/Lớp tôi dạy/i)).toBeNull();
  });

  it('shows "Lớp tôi đang học (2)" for student with multiple enrolled classes and renders in mobile drawer', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') {
        return [
          makeClass('c1', 'Toán 10A1', 'teacher-1'),
          makeClass('c2', 'Vật lý 10A1', 'teacher-2'),
        ];
      }
      return [];
    });

    renderShell();

    expect(await screen.findByText('Lớp tôi đang học (2)')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Toán 10A1' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Vật lý 10A1' })).toBeInTheDocument();

    // Open mobile drawer
    const openMenuBtn = screen.getByRole('button', { name: /Mở menu điều hướng/i });
    fireEvent.click(openMenuBtn);
    expect(screen.getAllByText('Lớp tôi đang học (2)').length).toBeGreaterThanOrEqual(2);
  });

  it('keeps "Lớp tôi dạy" unchanged for teacher accounts', async () => {
    useAuthStore.setState({
      user: { id: 'teacher-1', email: 'teacher@gmail.com', fullName: 'Giáo viên 1', sysRole: 'TEACHER', status: 'ACTIVE' },
    });

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return [makeClass('c1', 'Toán 12A1', 'teacher-1')];
      return [];
    });

    renderShell();

    expect(await screen.findByText('Lớp tôi dạy (1)')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Toán 12A1' })).toHaveAttribute('href', '/classes/c1');
    expect(screen.queryByText(/Lớp tôi đang học/i)).toBeNull();
  });

  it('shows only "Lớp tôi dạy" for ADMIN while keeping admin nav links', async () => {
    useAuthStore.setState({
      user: { id: 'admin-1', email: 'admin@gmail.com', fullName: 'Quản trị', sysRole: 'ADMIN', status: 'ACTIVE' },
    });

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return [makeClass('c-11a3', 'Toán 11A3', 'teacher-1')];
      return [];
    });

    renderShell();

    expect(await screen.findByRole('link', { name: /Quản trị hệ thống/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ngân hàng câu hỏi/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Tất cả lớp học/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Đăng xuất/i })).toBeInTheDocument();

    expect(screen.queryByText(/Lớp tôi đang học/i)).toBeNull();
    expect(screen.getByText(/Lớp tôi dạy/i)).toBeInTheDocument();
    expect(screen.queryByText('Toán 11A3')).toBeNull();
  });

  it('keeps desktop sidebar fixed at 100dvh with scrollable nav and pinned footer', async () => {
    useAuthStore.setState({
      user: { id: 'student-1', email: 'student@gmail.com', fullName: 'HS A', sysRole: 'STUDENT', status: 'ACTIVE' },
    });
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue([]);

    const { container } = renderShell();

    const aside = container.querySelector('aside');
    expect(aside).not.toBeNull();
    expect(aside?.className).toContain('lg:fixed');
    expect(aside?.className).toContain('lg:h-dvh');
    expect(aside?.className).toContain('lg:w-64');

    const nav = screen.getByRole('navigation', { name: 'Điều hướng chính' });
    expect(nav.className).toContain('flex-1');
    expect(nav.className).toContain('min-h-0');
    expect(nav.className).toContain('overflow-y-auto');

    const logoutBtn = screen.getByRole('button', { name: /Đăng xuất/i });
    expect(logoutBtn.parentElement?.className).toContain('shrink-0');

    const mainWrapper = screen.getByRole('main').parentElement;
    expect(mainWrapper?.className).toContain('lg:pl-64');

    const collapseBtn = screen.getByRole('button', { name: 'Thu gọn thanh điều hướng' });
    fireEvent.click(collapseBtn);
    expect(aside?.className).toContain('lg:w-20');
    expect(mainWrapper?.className).toContain('lg:pl-20');

    fireEvent.click(screen.getByRole('button', { name: 'Mở rộng thanh điều hướng' }));
    expect(aside?.className).toContain('lg:w-64');
    expect(mainWrapper?.className).toContain('lg:pl-64');
  });

  it('displays user fullName on topbar pill with email tooltip, and falls back to email when fullName is empty', async () => {
    useAuthStore.setState({
      user: {
        id: 'teacher-1',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Nguyễn Minh Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
    });
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue([]);

    const { rerender } = renderShell();

    const header = screen.getByRole('banner');
    const pill = header.querySelector('[title="teacher@gmail.com"]');
    expect(pill).not.toBeNull();
    expect(pill?.textContent).toBe('Thầy Nguyễn Minh Tuấn');
    const nameSpan = pill?.querySelector('span.truncate');
    expect(nameSpan?.className).toContain('max-w-[160px]');
    expect(nameSpan?.className).toContain('sm:max-w-[260px]');

    // Fallback to email when fullName is blank
    useAuthStore.setState({
      user: {
        id: 'teacher-1',
        email: 'teacher@gmail.com',
        fullName: '   ',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
    });
    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/classes']}>
          <AppShell>
            <div>Main Content</div>
          </AppShell>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const updatedPill = screen.getByRole('banner').querySelector('[title="teacher@gmail.com"]');
    expect(updatedPill?.textContent).toBe('teacher@gmail.com');
  });
});
