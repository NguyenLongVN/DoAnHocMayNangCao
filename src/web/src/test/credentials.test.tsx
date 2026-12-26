import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LoginPage } from '../pages/LoginPage';
import { useToastStore } from '../stores/toastStore';
import { useAuthStore } from '../stores/authStore';
import * as api from '../lib/api-client';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAuthStore.getState().clearSession();
});

it.each([['Giáo viên', 'TEACHER'], ['Học sinh', 'STUDENT']])('registers %s and clears previous toasts', async (label, role) => {
  const request = vi.spyOn(api, 'apiFetch').mockResolvedValue({
    accessToken: 'token', user: { id: 'new', sysRole: role, status: 'ACTIVE' },
  });
  useToastStore.getState().push({ title: 'Cũ', tone: 'info' });
  render(<MemoryRouter><LoginPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
  expect(screen.queryByRole('radio', { name: /Quản trị/ })).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: label }));
  const enter = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
  enter('Họ và tên', 'Nguyễn An');
  enter('Email', 'an@example.org');
  enter('Mật khẩu', 'password123');
  enter('Xác nhận mật khẩu', 'different');
  const submit = screen.getByRole('button', { name: 'Tạo tài khoản' });
  fireEvent.click(submit);
  expect(screen.getByRole('alert')).toHaveTextContent('không khớp');
  expect(request).not.toHaveBeenCalled();
  enter('Xác nhận mật khẩu', 'password123');
  fireEvent.click(submit);
  await waitFor(() => expect(useAuthStore.getState().user?.sysRole).toBe(role));
  expect(request.mock.calls[0][0]).toBe('/api/v1/auth/register');
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
    fullName: 'Nguyễn An', email: 'an@example.org', password: 'password123', role,
  });
  expect(useToastStore.getState().items).toHaveLength(0);
});

it('clears notifications on logout', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
  useToastStore.getState().push({ title: 'Cũ', tone: 'info' });
  await api.logout();
  expect(useToastStore.getState().items).toHaveLength(0);
});
