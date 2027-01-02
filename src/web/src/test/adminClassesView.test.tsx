import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ClassesPage } from '../pages/ClassesPage';
import { AdminClassesView } from '../components/class/AdminClassesView';
import { useAuthStore } from '../stores/authStore';
import * as apiClient from '../lib/api-client';

function renderAdminView() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AdminClassesView />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderClassesPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ClassesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ClassesPage ADMIN system class management', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'admin-1',
        email: 'admin@gmail.com',
        fullName: 'Quản trị viên Hệ thống',
        sysRole: 'ADMIN',
        status: 'ACTIVE',
      },
      accessToken: 'tok',
      isBootstrapped: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders system-wide stats, class list, filters, and Xem chi tiết for ADMIN without Teacher UI', async () => {
    const fetchSpy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path.startsWith('/api/v1/subjects')) {
        return [
          { id: 'sub-math', code: 'MATH', name: 'Toán học' },
          { id: 'sub-cs', code: 'CS', name: 'Tin học' },
        ];
      }
      if (path.startsWith('/api/v1/admin/classes')) {
        return {
          summary: {
            totalClasses: 3,
            activeClasses: 3,
            uniqueStudents: 42,
            totalTeachers: 1,
          },
          teachers: [{ id: 't-1', fullName: 'Thầy Nguyễn Minh Tuấn' }],
          items: [
            {
              id: 'c-1',
              name: 'Toán 11A1 - Học kỳ I',
              joinCode: 'JGTN7S9Q',
              subjectId: 'sub-math',
              subjectName: 'Toán học',
              subjectCode: 'MATH',
              ownerTeacherId: 't-1',
              ownerTeacherName: 'Thầy Nguyễn Minh Tuấn',
              status: 'ACTIVE',
              studentCount: 20,
              createdAt: '2026-12-01T00:00:00Z',
            },
            {
              id: 'c-2',
              name: 'Tin học 11A1 - Học kỳ I',
              joinCode: 'TIN11A1K',
              subjectId: 'sub-cs',
              subjectName: 'Tin học',
              subjectCode: 'CS',
              ownerTeacherId: 't-1',
              ownerTeacherName: null,
              status: 'ACTIVE',
              studentCount: 20,
              createdAt: '2026-12-02T00:00:00Z',
            },
          ],
          totalCount: 15,
          page: 1,
          pageSize: 12,
        };
      }
      return [];
    });

    renderAdminView();

    expect(await screen.findByRole('heading', { name: 'Quản lý lớp học' })).toBeInTheDocument();
    expect(screen.getByText('Theo dõi và quản lý các lớp học trong toàn bộ hệ thống SmartClass.')).toBeInTheDocument();
    expect(screen.queryByText(/Lớp tôi dạy/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Bạn chưa tạo lớp nào/i)).not.toBeInTheDocument();

    expect(await screen.findByText('42')).toBeInTheDocument();
    expect(screen.getByText('Tổng số lớp học')).toBeInTheDocument();
    expect(screen.getByText('Lớp đang hoạt động')).toBeInTheDocument();
    expect(screen.getByText('Tổng học sinh')).toBeInTheDocument();
    expect(screen.getByText('Tổng giáo viên phụ trách')).toBeInTheDocument();

    expect(screen.getByText('Toán 11A1 - Học kỳ I')).toBeInTheDocument();
    expect(screen.getByText('JGTN7S9Q')).toBeInTheDocument();
    expect(screen.getByText('Chưa có giáo viên')).toBeInTheDocument();

    const detailLinks = screen.getAllByRole('link', { name: /Xem chi tiết/i });
    expect(detailLinks[0]).toHaveAttribute('href', '/classes/c-1');

    // Test status filter & pagination trigger new backend queries
    fireEvent.change(screen.getByLabelText('Lọc theo trạng thái'), { target: { value: 'ACTIVE' } });
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(expect.stringContaining('status=ACTIVE'));
    });

    fireEvent.click(await screen.findByRole('button', { name: /Trang sau/i }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(expect.stringContaining('page=2'));
    });
  });

  it('shows admin-appropriate empty state when system has no classes', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path.startsWith('/api/v1/subjects')) return [];
      if (path.startsWith('/api/v1/admin/classes')) {
        return {
          summary: { totalClasses: 0, activeClasses: 0, uniqueStudents: 0, totalTeachers: 0 },
          teachers: [],
          items: [],
          totalCount: 0,
          page: 1,
          pageSize: 12,
        };
      }
      return [];
    });

    renderAdminView();

    expect(await screen.findByText('Hệ thống chưa có lớp học nào.')).toBeInTheDocument();
    expect(screen.queryByText('Bạn chưa tạo lớp nào')).not.toBeInTheDocument();
  });

  it('keeps TEACHER view untouched and does not call /api/v1/admin/classes', async () => {
    useAuthStore.setState({
      user: {
        id: 't-1',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Nguyễn Minh Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
      accessToken: 'tok',
      isBootstrapped: true,
    });

    const fetchSpy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return [];
      if (path === '/api/v1/subjects') return [];
      return [];
    });

    renderClassesPage();

    expect(await screen.findByText('Bạn chưa tạo lớp nào')).toBeInTheDocument();
    expect(screen.getByText('Lớp tôi dạy (0)')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalledWith(expect.stringContaining('/api/v1/admin/classes'));
  });
});
