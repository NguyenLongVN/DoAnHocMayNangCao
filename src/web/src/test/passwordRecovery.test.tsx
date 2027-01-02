import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PasswordInput } from '../components/ui/PasswordInput';
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage';
import { ResetPasswordPage } from '../pages/ResetPasswordPage';
import { useToastStore } from '../stores/toastStore';
import * as api from '../lib/api-client';

afterEach(() => {
  vi.restoreAllMocks();
  useToastStore.getState().clearToasts();
});

function enter(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

it('toggles the password without submitting or losing its value', () => {
  const submit = vi.fn();
  render(<form onSubmit={submit}><PasswordInput label="Mật khẩu" defaultValue="secret" /></form>);
  const input = screen.getByLabelText('Mật khẩu');
  expect(input).toHaveAttribute('type', 'password');
  fireEvent.click(screen.getByRole('button', { name: 'Hiện mật khẩu', pressed: false }));
  expect(input).toHaveAttribute('type', 'text');
  fireEvent.click(screen.getByRole('button', { name: 'Ẩn mật khẩu', pressed: true }));
  expect(input).toHaveAttribute('type', 'password');
  expect(input).toHaveValue('secret');
  expect(submit).not.toHaveBeenCalled();
});

it.each([true, false])('shows the generic response and only a supplied dev link (%s)', async dev => {
  const request = vi.spyOn(api, 'apiFetch').mockResolvedValue({
    message: 'Đã gửi yêu cầu.', devResetLink: dev ? 'http://localhost:5173/reset-password?token=test' : undefined,
  });
  render(<MemoryRouter><ForgotPasswordPage /></MemoryRouter>);
  enter('Email', 'an@example.org');
  fireEvent.click(screen.getByText('Gửi yêu cầu đặt lại mật khẩu'));
  expect(await screen.findByRole('status')).toHaveTextContent('Đã gửi yêu cầu.');
  expect(request).toHaveBeenCalledWith('/api/v1/auth/forgot-password', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ email: 'an@example.org' }),
  }));
  const link = screen.queryByText('Đặt lại mật khẩu ngay');
  if (dev) {
    expect(link).toHaveAttribute('href', '/reset-password?token=test');
    expect(screen.getByRole('heading', { name: /Dev Mode/i })).toBeInTheDocument();
  } else {
    expect(link).toBeNull();
    expect(screen.getByRole('heading', { name: /Đã tiếp nhận yêu cầu/i })).toBeInTheDocument();
  }
});

it('displays backend errors instead of false success when forgot-password request fails', async () => {
  vi.spyOn(api, 'apiFetch').mockRejectedValue({
    statusCode: 500,
    errorCode: 'INTERNAL_ERROR',
    message: 'Lỗi hệ thống tạm thời',
    requestId: 'req-1',
  });
  render(<MemoryRouter><ForgotPasswordPage /></MemoryRouter>);
  enter('Email', 'an@gmail.com');
  fireEvent.click(screen.getByText('Gửi yêu cầu đặt lại mật khẩu'));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: /Đã tiếp nhận yêu cầu/i })).toBeNull();
});

function renderReset(query = '?token=abc') {
  render(<MemoryRouter initialEntries={['/reset-password' + query]}>
    <Routes>
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/login" element={<p>Đăng nhập lại</p>} />
    </Routes>
  </MemoryRouter>);
}

it('requires a token', () => {
  renderReset('');
  expect(screen.getByRole('alert')).toHaveTextContent('không hợp lệ');
  expect(screen.getByText('Yêu cầu liên kết mới')).toHaveAttribute('href', '/forgot-password');
});

it('validates length and confirmation, posts the token and redirects with a toast', async () => {
  const request = vi.spyOn(api, 'apiFetch').mockResolvedValue({});
  renderReset();
  const button = screen.getByRole('button', { name: 'Đặt lại mật khẩu' });
  enter('Mật khẩu mới', 'short');
  fireEvent.click(button);
  expect(screen.getByRole('alert')).toHaveTextContent('ít nhất 8');
  enter('Mật khẩu mới', 'new-password');
  enter('Xác nhận mật khẩu mới', 'different');
  fireEvent.click(button);
  expect(screen.getByRole('alert')).toHaveTextContent('không khớp');
  expect(request).not.toHaveBeenCalled();
  enter('Xác nhận mật khẩu mới', 'new-password');
  fireEvent.click(button);
  expect(await screen.findByText('Đăng nhập lại')).toBeInTheDocument();
  expect(request).toHaveBeenCalledWith('/api/v1/auth/reset-password', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ token: 'abc', newPassword: 'new-password' }),
  }));
  expect(useToastStore.getState().items[0].tone).toBe('success');
});

it('offers a fresh link when the API rejects an expired token', async () => {
  vi.spyOn(api, 'apiFetch').mockRejectedValue({ statusCode: 400, errorCode: 'INVALID_OR_EXPIRED_RESET_TOKEN' });
  renderReset();
  enter('Mật khẩu mới', 'new-password');
  enter('Xác nhận mật khẩu mới', 'new-password');
  fireEvent.click(screen.getByRole('button', { name: 'Đặt lại mật khẩu' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('hết hạn');
  expect(screen.getByText('Yêu cầu liên kết mới')).toHaveAttribute('href', '/forgot-password');
});
