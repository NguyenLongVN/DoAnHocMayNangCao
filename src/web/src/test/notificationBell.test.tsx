import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
});
