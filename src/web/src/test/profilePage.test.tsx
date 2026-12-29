import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ProfilePage } from '../pages/ProfilePage';
import { useAuthStore, type AuthUser } from '../stores/authStore';
import { THEME_STORAGE_KEY, useThemeStore } from '../stores/themeStore';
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

describe('ProfilePage 1-column Floating Cards, Theme Switcher, Avatar Upload & Password Modal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    useThemeStore.getState().setTheme('light');
    useAuthStore.getState().clearSession();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    useThemeStore.getState().setTheme('light');
    useAuthStore.getState().clearSession();
  });

  it('renders 3 core cards, switches Light/Dark theme, uploads/removes avatar, and updates display name', async () => {
    const uploadedAvatarUrl = '/api/v1/users/avatars/t1_abc123.png';

    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path, init) => {
      if (path === '/api/v1/users/me/avatar' && init?.method === 'POST') {
        return { ...baseTeacher, avatarUrl: uploadedAvatarUrl };
      }
      if (path === '/api/v1/users/me' && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        return { ...baseTeacher, fullName: body.fullName, avatarUrl: body.avatarUrl };
      }
      if (path === '/api/v1/users/me') return baseTeacher;
      return [];
    });

    useAuthStore.setState({ accessToken: 'tok-1', user: baseTeacher });

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    // 1. Header role pill & 3 cards present; old account details & URL field absent
    expect(screen.getByText('Hồ sơ cá nhân')).toBeInTheDocument();
    expect(screen.getByText('Giáo viên')).toBeInTheDocument();
    expect(screen.getByText('Giao diện hiển thị')).toBeInTheDocument();
    expect(screen.getByText('Thông tin tài khoản')).toBeInTheDocument();
    expect(screen.getByText('Bảo mật tài khoản')).toBeInTheDocument();
    expect(screen.queryByText('Chi tiết tài khoản')).toBeNull();
    expect(screen.queryByLabelText(/Ảnh đại diện \(URL\)/i)).toBeNull();

    // 2. Theme switching adds/removes `.dark` on documentElement and persists to localStorage
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Giao diện tối/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    fireEvent.click(screen.getByRole('button', { name: /Giao diện sáng/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');

    // 3. Initials fallback ("MT" for "Thầy Nguyễn Minh Tuấn") appears before image upload
    expect(screen.getByText('MT')).toBeInTheDocument();

    // 4. Invalid file (.txt) shows error without calling upload API
    const fileInput = screen.getByLabelText('Tệp ảnh đại diện') as HTMLInputElement;
    const badFile = new File(['hello'], 'doc.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Chỉ chấp nhận ảnh JPG, PNG hoặc WebP (tối đa 5 MB).',
    );
    expect(fetchSpy).not.toHaveBeenCalledWith('/api/v1/users/me/avatar', expect.anything());

    // 5. Click "Thay đổi ảnh" & select valid PNG -> POST /api/v1/users/me/avatar & updates store
    const clickSpy = vi.spyOn(fileInput, 'click');
    fireEvent.click(screen.getByRole('button', { name: /Thay đổi ảnh/i }));
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const validPng = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'avatar.png', {
      type: 'image/png',
    });
    fireEvent.change(fileInput, { target: { files: [validPng] } });

    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/users/me/avatar',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    await waitFor(() => expect(useAuthStore.getState().user?.avatarUrl).toBe(uploadedAvatarUrl));
    expect(screen.getByRole('img', { name: /Ảnh đại diện của/i })).toHaveAttribute(
      'src',
      expect.stringContaining(uploadedAvatarUrl),
    );

    // 6. Remove avatar -> PATCH with avatarUrl: null
    fireEvent.click(screen.getByRole('button', { name: 'Xóa ảnh' }));
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/users/me',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ fullName: 'Thầy Nguyễn Minh Tuấn', avatarUrl: null }),
        }),
      ),
    );
    expect(useAuthStore.getState().user?.avatarUrl).toBeNull();

    // 7. Edit TÊN HIỂN THỊ and save
    const nameInput = screen.getByLabelText('TÊN HIỂN THỊ');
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

  it('hides password inputs by default, opens modal on click, clears on cancel, and hides button for Google-only', async () => {
    const fetchSpy = vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
      if (path === '/api/v1/auth/change-password') return { message: 'Đã cập nhật mật khẩu.' };
      return [];
    });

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

    expect(screen.getByText('Học sinh')).toBeInTheDocument();
    expect(screen.queryByLabelText('Mật khẩu hiện tại')).toBeNull();

    // Open modal -> type & cancel resets values
    fireEvent.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
    expect(screen.getByLabelText('Mật khẩu hiện tại')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Mật khẩu hiện tại'), { target: { value: 'temp1234' } });
    const cancelButtons = screen.getAllByRole('button', { name: 'Hủy' });
    fireEvent.click(cancelButtons[cancelButtons.length - 1]);
    expect(screen.queryByLabelText('Mật khẩu hiện tại')).toBeNull();

    // Open modal -> fields reset -> short/mismatched password shows inline Vietnamese errors without calling API
    fireEvent.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
    expect(screen.getByLabelText('Mật khẩu hiện tại')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Mật khẩu hiện tại'), { target: { value: 'Demo@123456' } });
    fireEvent.change(screen.getByLabelText('Mật khẩu mới'), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cập nhật mật khẩu' }));
    expect(screen.getByText('Mật khẩu mới cần có ít nhất 8 ký tự (hiện tại 5 ký tự).')).toBeInTheDocument();
    expect(screen.getByText('Vui lòng xác nhận lại mật khẩu mới.')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Fill valid fields & submit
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
    await waitFor(() => expect(screen.queryByLabelText('Mật khẩu hiện tại')).toBeNull());

    // Google-only account -> hides password change button & shows Google OAuth notice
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

    expect(screen.queryByRole('button', { name: 'Đổi mật khẩu' })).toBeNull();
    expect(screen.getByText(/Tài khoản đang được bảo vệ bởi Google OAuth/i)).toBeInTheDocument();
  });
});
