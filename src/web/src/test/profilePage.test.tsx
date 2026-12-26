import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ProfilePage } from '../pages/ProfilePage';
import { useAuthStore, type AuthUser } from '../stores/authStore';
import * as api from '../lib/api-client';

const baseTeacher: AuthUser = {
  id: 't-1',
  email: 'teacher@gmail.com',
  fullName: 'Thầy Nguyễn Minh Tuấn',
  avatarUrl: null,
  sysRole: 'TEACHER',
  status: 'ACTIVE',
  hasPassword: true,
  hasGoogleLogin: false,
  lastLoginAt: '2026-12-22T10:00:00Z',
  createdAt: '2026-12-01T08:00:00Z',
};

describe('ProfilePage redesign & password change', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession();
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clearSession();
  });

  it('renders initials fallback avatar, previews preset/URL avatar, and saves updated full name', async () => {
    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/users/me' && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        return { ...baseTeacher, fullName: body.fullName, avatarUrl: body.avatarUrl };
      }
      if (path === '/api/v1/users/me') return baseTeacher;
      if (path === '/api/v1/classes') {
        return [
          {
            id: 'c-1',
            subjectId: 'sub-cs',
            ownerTeacherId: 't-1',
            joinCode: 'TIN11A1K',
            joinCodeExpiresAt: '2027-01-01T00:00:00Z',
            name: 'Tin học 11A1',
            status: 'ACTIVE',
            settings: '{}',
            rowVersion: 1,
          },
        ];
      }
      if (path === '/api/v1/subjects') {
        return [{ id: 'sub-cs', code: 'CS', name: 'Tin học' }];
      }
      return [];
    });

    useAuthStore.setState({ accessToken: 'tok-1', user: baseTeacher });

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    // Initials fallback ("MT" for "Thầy Nguyễn Minh Tuấn") appears when no avatarUrl
    expect(screen.getAllByText('MT').length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText('Tin học 11A1')).toBeInTheDocument();
    expect(screen.getByText('1/5 lớp đang dạy')).toBeInTheDocument();
    expect(screen.getByText('22/12/2026 17:00')).toBeInTheDocument();

    // Select a preset avatar -> live preview image appears & "Có thay đổi chưa lưu" shown
    fireEvent.click(screen.getByRole('button', { name: /Chọn ảnh đại diện mẫu Xanh Indigo/i }));
    expect(screen.getByText('Có thay đổi chưa lưu')).toBeInTheDocument();
    const imgs = screen.getAllByRole('img', { name: /Ảnh đại diện của/i });
    expect(imgs[0]).toHaveAttribute('src', '/avatars/indigo.svg');

    // Clear avatar -> reverts to initials
    fireEvent.click(screen.getByRole('button', { name: 'Xóa ảnh' }));
    expect(screen.queryByRole('img', { name: /Ảnh đại diện của/i })).toBeNull();

    // Edit fullName and save
    const nameInput = screen.getByLabelText('Họ và tên');
    fireEvent.change(nameInput, { target: { value: 'Nguyễn Minh Tuấn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/users/me',
        expect.objectContaining({ method: 'PATCH' }),
      ),
    );
    expect(useAuthStore.getState().user?.fullName).toBe('Nguyễn Minh Tuấn');
  });

  it('submits change-password when hasPassword=true and hides form for Google-only accounts', async () => {
    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/auth/change-password') return { message: 'Đã cập nhật mật khẩu.' };
      return [];
    });

    // Password-enabled student
    useAuthStore.setState({
      accessToken: null,
      user: {
        ...baseTeacher,
        id: 's-1',
        email: 'student@gmail.com',
        fullName: 'Trần Gia Huy',
        sysRole: 'STUDENT',
        hasPassword: true,
        hasGoogleLogin: false,
      },
    });

    const { rerender } = render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Mật khẩu hiện tại')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Mật khẩu hiện tại'), { target: { value: 'Demo@123456' } });
    fireEvent.change(screen.getByLabelText('Mật khẩu mới'), { target: { value: 'NewStrong@99' } });
    fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu mới'), { target: { value: 'NewStrong@99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cập nhật mật khẩu' }));

    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/auth/change-password',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ currentPassword: 'Demo@123456', newPassword: 'NewStrong@99' }),
        }),
      ),
    );

    // Google-only account -> hides password form & shows Google OAuth notice
    useAuthStore.setState({
      accessToken: null,
      user: {
        ...baseTeacher,
        id: 'g-1',
        hasPassword: false,
        hasGoogleLogin: true,
      },
    });
    rerender(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    expect(screen.queryByLabelText('Mật khẩu hiện tại')).toBeNull();
    expect(screen.getByText(/Tài khoản đang được bảo vệ bởi Google OAuth/i)).toBeInTheDocument();
  });
});
