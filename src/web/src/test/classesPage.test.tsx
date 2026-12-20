import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClassesPage } from '../pages/ClassesPage';
import { useAuthStore } from '../stores/authStore';
import * as apiClient from '../lib/api-client';
import type { ClassItemDto } from '../components/layout/AppShell';

function makeClass(id: string, name: string, ownerTeacherId: string): ClassItemDto {
  return {
    id,
    subjectId: 'subj-1',
    ownerTeacherId,
    joinCode: 'MATH11A3',
    joinCodeExpiresAt: '2026-12-31T00:00:00Z',
    name,
    status: 'ACTIVE',
    settings: '{}',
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
      user: { id: 'stu-1', email: 'student1@gmail.com', fullName: 'Học sinh 1', sysRole: 'USER', status: 'ACTIVE' },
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

  it('keeps Create Class and Teaching section for TEACHER', async () => {
    useAuthStore.setState({
      user: { id: 'teacher-1', email: 'teacher@gmail.com', fullName: 'Giáo viên 1', sysRole: 'USER', status: 'ACTIVE' },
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

    expect(await screen.findByText('Lớp tôi dạy (1)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tạo lớp mới/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Toán 11A3/i })).toHaveAttribute('href', '/classes/c-11a3');
  });
});
