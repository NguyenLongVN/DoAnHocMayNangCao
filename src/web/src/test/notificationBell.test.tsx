import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NotificationBell } from '../components/layout/NotificationBell';
import { useAuthStore } from '../stores/authStore';
import * as api from '../lib/api-client';

function renderNotificationBell() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/classes']}>
        <div>
          <div data-testid="outside-area">Vùng ngoài</div>
          <NotificationBell />
        </div>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('NotificationBell popover UX', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: {
        id: 'teacher-1',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Minh Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
      accessToken: 'tok-123',
      isBootstrapped: true,
      isAccountLocked: false,
    });

    vi.spyOn(window, 'fetch').mockImplementation(async () => {
      return new Response(null, { status: 503 });
    });

    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/notifications') {
        return [
          {
            id: 'notif-1',
            type: 'JOIN_REQUESTED',
            title: 'Yêu cầu tham gia lớp mới',
            body: 'Học sinh Ngô Thảo Vy xin vào lớp Tin học 11A1.',
            isRead: false,
            createdAt: '2026-12-27T08:00:00Z',
            payload: JSON.stringify({ classId: 'cls-1' }),
          },
        ];
      }
      return {};
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('closes when clicking outside and stays open when clicking inside', async () => {
    renderNotificationBell();

    const bellBtn = await screen.findByRole('button', { name: /Thông báo/i });
    fireEvent.click(bellBtn);
    const panel = await screen.findByRole('region', { name: 'Danh sách thông báo' });
    expect(panel).toBeInTheDocument();

    // Clicking inside keeps it open
    fireEvent.mouseDown(screen.getByText('Yêu cầu tham gia lớp mới'));
    expect(screen.getByRole('region', { name: 'Danh sách thông báo' })).toBeInTheDocument();

    // Clicking outside closes it
    fireEvent.mouseDown(screen.getByTestId('outside-area'));
    expect(screen.queryByRole('region', { name: 'Danh sách thông báo' })).not.toBeInTheDocument();
  });

  it('closes on Escape key and returns focus to bell button', async () => {
    renderNotificationBell();

    const bellBtn = await screen.findByRole('button', { name: /Thông báo/i });
    fireEvent.click(bellBtn);
    expect(await screen.findByRole('region', { name: 'Danh sách thông báo' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Danh sách thông báo' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(bellBtn);
  });

  it('toggles closed cleanly when clicking the bell button again without reopening', async () => {
    renderNotificationBell();

    const bellBtn = await screen.findByRole('button', { name: /Thông báo/i });
    fireEvent.click(bellBtn);
    expect(await screen.findByRole('region', { name: 'Danh sách thông báo' })).toBeInTheDocument();

    fireEvent.mouseDown(bellBtn);
    fireEvent.click(bellBtn);
    expect(screen.queryByRole('region', { name: 'Danh sách thông báo' })).not.toBeInTheDocument();
  });

  it('routes ASSIGNMENT_GRADED (HOMEWORK) and invalidates assignment keys on click', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/notifications') {
        return [
          {
            id: 'n-hw',
            type: 'ASSIGNMENT_GRADED',
            title: 'Đã có điểm bài tập',
            body: 'Bài "Hàm số" đã có điểm.',
            isRead: false,
            createdAt: '2027-01-01T08:00:00Z',
            payload: JSON.stringify({ classId: 'cls-1', assignmentId: 'asg-1', assignmentType: 'HOMEWORK' }),
          },
        ];
      }
      return {};
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/classes']}>
          <NotificationBell />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const bellBtn = await screen.findByRole('button', { name: /Thông báo/i });
    fireEvent.click(bellBtn);
    await screen.findByRole('region', { name: 'Danh sách thông báo' });

    const hwLink = screen.getByRole('link', { name: /Đã có điểm bài tập/ });
    expect(hwLink).toHaveAttribute('href', '/assignments/asg-1/work?classId=cls-1');

    invalidateSpy.mockClear();
    fireEvent.click(hwLink);
    const hwKeys = invalidateSpy.mock.calls.map(([arg]) => (arg?.queryKey as unknown[])?.[0]);
    for (const k of [
      'assignment-my-work',
      'assignments',
      'submissions',
      'my-progress',
      'student-hub-overview',
      'student-schedule',
    ]) {
      expect(hwKeys).toContain(k);
    }
  });

  it('routes ASSIGNMENT_GRADED (EXAM) to /exams/:id/work and invalidates exam page keys on click', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/notifications') {
        return [
          {
            id: 'n-ex',
            type: 'ASSIGNMENT_GRADED',
            title: 'Đã có điểm bài kiểm tra',
            body: 'Bài "Kiểm tra 15p" đã có điểm.',
            isRead: false,
            createdAt: '2027-01-01T08:01:00Z',
            payload: JSON.stringify({ classId: 'cls-1', assignmentId: 'ex-1', assignmentType: 'EXAM' }),
          },
        ];
      }
      return {};
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/classes']}>
          <NotificationBell />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const bellBtn = await screen.findByRole('button', { name: /Thông báo/i });
    fireEvent.click(bellBtn);
    await screen.findByRole('region', { name: 'Danh sách thông báo' });

    const exLink = screen.getByRole('link', { name: /Kiểm tra 15p/ });
    expect(exLink).toHaveAttribute('href', '/exams/ex-1/work');

    invalidateSpy.mockClear();
    fireEvent.click(exLink);
    const exKeys = invalidateSpy.mock.calls.map(([arg]) => (arg?.queryKey as unknown[])?.[0]);
    for (const k of [
      'assignment-my-work',
      'assignments',
      'submissions',
      'my-progress',
      'student-hub-overview',
      'student-schedule',
    ]) {
      expect(exKeys).toContain(k);
    }
  });

  it('routes QUIZ_GRADED and invalidates quiz keys on click', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/notifications') {
        return [
          {
            id: 'n-qz',
            type: 'QUIZ_GRADED',
            title: 'Đã có điểm bài kiểm tra quiz',
            body: 'Bài quiz đã có điểm.',
            isRead: false,
            createdAt: '2027-01-01T08:02:00Z',
            payload: JSON.stringify({ classId: 'cls-1', quizId: 'qz-1', attemptId: 'att-1' }),
          },
        ];
      }
      return {};
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/classes']}>
          <NotificationBell />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const bellBtn = await screen.findByRole('button', { name: /Thông báo/i });
    fireEvent.click(bellBtn);
    await screen.findByRole('region', { name: 'Danh sách thông báo' });

    const qzLink = screen.getByRole('link', { name: /Đã có điểm bài kiểm tra quiz/ });
    expect(qzLink).toHaveAttribute('href', '/attempts/att-1/result');

    invalidateSpy.mockClear();
    fireEvent.click(qzLink);
    const qzKeys = invalidateSpy.mock.calls.map(([arg]) => (arg?.queryKey as unknown[])?.[0]);
    for (const k of [
      'attempt-result',
      'quizzes',
      'my-progress',
      'student-hub-overview',
      'student-schedule',
    ]) {
      expect(qzKeys).toContain(k);
    }
  });

  it('invalidates grading query keys when receiving SSE ASSIGNMENT_GRADED and QUIZ_GRADED without clicking', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode('event: notification\ndata: {"type":"CONNECTED","userId":"teacher-1"}\n\n'),
        );
        controller.enqueue(
          encoder.encode(
            'event: notification\ndata: {"Id":"sse-1","Type":"ASSIGNMENT_GRADED","Title":"Đã có điểm","Body":"Bài mới","CreatedAt":"2027-01-01T09:00:00Z"}\n\n',
          ),
        );
        controller.enqueue(
          encoder.encode(
            'event: notification\ndata: {"Id":"sse-2","Type":"QUIZ_GRADED","Title":"Đã có điểm quiz","Body":"Quiz mới","CreatedAt":"2027-01-01T09:01:00Z"}\n\n',
          ),
        );
        controller.close();
      },
    });

    vi.spyOn(window, 'fetch').mockImplementation(async () => {
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/classes']}>
          <NotificationBell />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      const keys = invalidateSpy.mock.calls.map(([arg]) => (arg?.queryKey as unknown[])?.[0]);
      for (const k of [
        'notifications',
        'assignment-my-work',
        'assignments',
        'submissions',
        'attempt-result',
        'quizzes',
        'my-progress',
        'student-hub-overview',
        'student-schedule',
      ]) {
        expect(keys).toContain(k);
      }
    });
  });

  it('builds safe href without undefined when ASSIGNMENT_GRADED misses classId', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/notifications') {
        return [
          {
            id: 'n-no-cls',
            type: 'ASSIGNMENT_GRADED',
            title: 'Đã có điểm thiếu lớp',
            body: 'Bài "Nguyên hàm" đã có điểm.',
            isRead: true,
            createdAt: '2027-01-01T08:03:00Z',
            payload: JSON.stringify({ assignmentId: 'asg-no-cls', assignmentType: 'HOMEWORK' }),
          },
        ];
      }
      return {};
    });

    renderNotificationBell();
    const bellBtn = await screen.findByRole('button', { name: /Thông báo/i });
    fireEvent.click(bellBtn);
    await screen.findByRole('region', { name: 'Danh sách thông báo' });

    const link = screen.getByRole('link', { name: /Đã có điểm thiếu lớp/ });
    expect(link).toHaveAttribute('href', '/assignments/asg-no-cls/work');
    expect(link.getAttribute('href')).not.toContain('undefined');
  });

  it('does not render a broken link when QUIZ_GRADED payload is valid JSON missing attemptId', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/notifications') {
        return [
          {
            id: 'n-qz-no-att',
            type: 'QUIZ_GRADED',
            title: 'Quiz thiếu attemptId',
            body: 'Không thể điều hướng.',
            isRead: true,
            createdAt: '2027-01-01T08:04:00Z',
            payload: JSON.stringify({ classId: 'cls-1', quizId: 'qz-1' }),
          },
        ];
      }
      return {};
    });

    renderNotificationBell();
    const bellBtn = await screen.findByRole('button', { name: /Thông báo/i });
    fireEvent.click(bellBtn);
    await screen.findByRole('region', { name: 'Danh sách thông báo' });

    expect(screen.getByText('Quiz thiếu attemptId')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Quiz thiếu attemptId/ })).toBeNull();
  });

  it('does not crash or render links when payload is null, undefined, empty object, or malformed JSON', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/notifications') {
        return [
          {
            id: 'n-null',
            type: 'ASSIGNMENT_GRADED',
            title: 'Payload null',
            body: 'Không có payload',
            isRead: true,
            createdAt: '2027-01-01T08:05:00Z',
            payload: null,
          },
          {
            id: 'n-undef',
            type: 'QUIZ_GRADED',
            title: 'Payload undefined',
            body: 'Payload không được truyền',
            isRead: true,
            createdAt: '2027-01-01T08:06:00Z',
          },
          {
            id: 'n-empty',
            type: 'ASSIGNMENT_GRADED',
            title: 'Payload rỗng',
            body: 'Không có assignmentId',
            isRead: true,
            createdAt: '2027-01-01T08:07:00Z',
            payload: '{}',
          },
          {
            id: 'n-bad-json',
            type: 'QUIZ_GRADED',
            title: 'Payload lỗi JSON',
            body: 'JSON hỏng',
            isRead: true,
            createdAt: '2027-01-01T08:08:00Z',
            payload: '{invalid',
          },
        ];
      }
      return {};
    });

    renderNotificationBell();
    const bellBtn = await screen.findByRole('button', { name: /Thông báo/i });
    fireEvent.click(bellBtn);
    await screen.findByRole('region', { name: 'Danh sách thông báo' });

    expect(screen.getByText('Payload null')).toBeInTheDocument();
    expect(screen.getByText('Payload undefined')).toBeInTheDocument();
    expect(screen.getByText('Payload rỗng')).toBeInTheDocument();
    expect(screen.getByText('Payload lỗi JSON')).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('preserves exact links for all 4 legacy notification types', async () => {
    vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/notifications') {
        return [
          {
            id: 'n-old-join',
            type: 'JOIN_REQUESTED',
            title: 'Xin vào lớp',
            body: 'HS xin vào lớp',
            isRead: true,
            createdAt: '2027-01-01T08:09:00Z',
            payload: JSON.stringify({ classId: 'cls-9' }),
          },
          {
            id: 'n-old-approved',
            type: 'MEMBER_APPROVED',
            title: 'Đã duyệt vào lớp',
            body: 'Chào mừng',
            isRead: true,
            createdAt: '2027-01-01T08:10:00Z',
            payload: JSON.stringify({ classId: 'cls-9' }),
          },
          {
            id: 'n-old-rejected',
            type: 'MEMBER_REJECTED',
            title: 'Bị từ chối',
            body: 'Xin thử lại',
            isRead: true,
            createdAt: '2027-01-01T08:11:00Z',
            payload: '{}',
          },
          {
            id: 'n-old-sub-rej',
            type: 'SUBMISSION_REJECTED',
            title: 'Tệp bị từ chối',
            body: 'Hãy nộp lại',
            isRead: true,
            createdAt: '2027-01-01T08:12:00Z',
            payload: JSON.stringify({ classId: 'cls-9', assignmentId: 'asg-9' }),
          },
        ];
      }
      return {};
    });

    renderNotificationBell();
    const bellBtn = await screen.findByRole('button', { name: /Thông báo/i });
    fireEvent.click(bellBtn);
    await screen.findByRole('region', { name: 'Danh sách thông báo' });

    expect(screen.getByRole('link', { name: /Xin vào lớp/ })).toHaveAttribute('href', '/classes/cls-9?tab=members');
    expect(screen.getByRole('link', { name: /Đã duyệt vào lớp/ })).toHaveAttribute('href', '/classes/cls-9');
    expect(screen.getByRole('link', { name: /Bị từ chối/ })).toHaveAttribute('href', '/classes');
    expect(screen.getByRole('link', { name: /Tệp bị từ chối/ })).toHaveAttribute(
      'href',
      '/assignments/asg-9/work?classId=cls-9',
    );
  });
});
