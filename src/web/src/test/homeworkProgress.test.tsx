import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClassDetailPage } from '../pages/ClassDetailPage';
import { getHomeworkProgressStatus } from '../lib/homeworkProgress';
import { useAuthStore } from '../stores/authStore';
import * as apiClient from '../lib/api-client';

function renderClassAssignments(userId: string, sysRole: 'TEACHER' | 'STUDENT' = 'STUDENT') {
  useAuthStore.setState({
    user: { id: userId, email: `${userId}@gmail.com`, fullName: userId, sysRole, status: 'ACTIVE' },
    accessToken: 'tok',
    isBootstrapped: true,
    isAccountLocked: false,
  });

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/classes/c1?tab=assignments']}>
        <Routes>
          <Route path="/classes/:classId" element={<ClassDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Student HOMEWORK progress badges in ClassDetailPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows Chưa làm / Đang làm / Đã làm for STUDENT and hides Đã xuất bản', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes/c1') {
        return {
          id: 'c1',
          subjectId: 's1',
          ownerTeacherId: 'teacher-1',
          joinCode: 'ABC123',
          joinCodeExpiresAt: '2026-12-31T00:00:00Z',
          name: 'Toán 11A3',
          status: 'ACTIVE',
          settings: '{}',
          rowVersion: 1,
        };
      }
      if (path === '/api/v1/classes/c1/assignments') {
        return [
          {
            id: 'a1',
            classId: 'c1',
            createdBy: 'teacher-1',
            title: 'Bài 1 - Chưa làm',
            assignmentType: 'HOMEWORK',
            maxScore: 10,
            status: 'PUBLISHED',
            rowVersion: 1,
            questionCount: 0,
            mySubmissionStatus: null,
          },
          {
            id: 'a2',
            classId: 'c1',
            createdBy: 'teacher-1',
            title: 'Bài 2 - Đang làm',
            assignmentType: 'HOMEWORK',
            maxScore: 10,
            status: 'PUBLISHED',
            rowVersion: 1,
            questionCount: 0,
            mySubmissionStatus: 'DRAFT',
          },
          {
            id: 'a3',
            classId: 'c1',
            createdBy: 'teacher-1',
            title: 'Bài 3 - Đã nộp',
            assignmentType: 'HOMEWORK',
            maxScore: 10,
            status: 'PUBLISHED',
            rowVersion: 1,
            questionCount: 0,
            mySubmissionStatus: 'LATE',
          },
        ];
      }
      return [];
    });

    renderClassAssignments('student-1');

    expect(await screen.findByText('Chưa làm')).toBeInTheDocument();
    expect(screen.getByText('Đang làm')).toBeInTheDocument();
    expect(screen.getByText('Đã làm')).toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Xem & làm bài' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tiếp tục' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xem bài tập' })).toBeInTheDocument();

    expect(screen.queryByText('Đã xuất bản')).toBeNull();
  });

  it('keeps "Đã xuất bản" management badge for TEACHER', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes/c1') {
        return {
          id: 'c1',
          subjectId: 's1',
          ownerTeacherId: 'teacher-1',
          joinCode: 'ABC123',
          joinCodeExpiresAt: '2026-12-31T00:00:00Z',
          name: 'Toán 11A3',
          status: 'ACTIVE',
          settings: '{}',
          rowVersion: 1,
        };
      }
      if (path === '/api/v1/classes/c1/assignments') {
        return [
          {
            id: 'a1',
            classId: 'c1',
            createdBy: 'teacher-1',
            title: 'Bài 1',
            assignmentType: 'HOMEWORK',
            maxScore: 10,
            status: 'PUBLISHED',
            rowVersion: 1,
            questionCount: 0,
            submittedStudentCount: 1,
          },
        ];
      }
      return [];
    });

    renderClassAssignments('teacher-1', 'TEACHER');

    expect(await screen.findByText('Đã xuất bản')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xem chi tiết' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xem bài nộp & phản hồi' })).toBeInTheDocument();
  });

  it('fetches student submissions when API omits mySubmissionStatus so list matches detail ("Đã làm")', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes/c1') {
        return {
          id: 'c1',
          subjectId: 's1',
          ownerTeacherId: 'teacher-1',
          joinCode: 'ABC123',
          joinCodeExpiresAt: '2026-12-31T00:00:00Z',
          name: 'Toán 11A3',
          status: 'ACTIVE',
          settings: '{}',
          rowVersion: 1,
        };
      }
      if (path === '/api/v1/classes/c1/assignments') {
        // Legacy API shape without mySubmissionStatus
        return [
          {
            id: 'a-legacy',
            classId: 'c1',
            createdBy: 'teacher-1',
            title: 'bài 1',
            maxScore: 10,
            status: 'PUBLISHED',
            rowVersion: 2,
          },
        ];
      }
      if (path === '/api/v1/assignments/a-legacy/submissions') {
        return [
          { id: 'sub-2', version: 2, status: 'LATE' },
          { id: 'sub-1', version: 1, status: 'LATE' },
        ];
      }
      return [];
    });

    renderClassAssignments('student-1');

    expect(await screen.findByText('Đã làm')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xem bài tập' })).toBeInTheDocument();
    expect(screen.queryByText('Chưa làm')).toBeNull();
  });

  it('enforces priority DA_LAM > DANG_LAM > CHUA_LAM in getHomeworkProgressStatus', () => {
    expect(getHomeworkProgressStatus({ mySubmissionStatus: 'GRADED' })).toBe('DA_LAM');
    expect(getHomeworkProgressStatus({ mySubmissionStatus: 'LATE' })).toBe('DA_LAM');
    expect(getHomeworkProgressStatus({ mySubmissionStatus: 'DRAFT', submissions: [{ status: 'SUBMITTED' }] })).toBe('DA_LAM');
    expect(getHomeworkProgressStatus({ mySubmissionStatus: 'DRAFT' })).toBe('DANG_LAM');
    expect(getHomeworkProgressStatus({ hasDraft: true })).toBe('DANG_LAM');
    expect(getHomeworkProgressStatus({ mySubmissionStatus: null, submissions: [] })).toBe('CHUA_LAM');
  });
});
