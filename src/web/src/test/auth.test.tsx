import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { apiFetch } from '../lib/api-client';
import { useAuthStore } from '../stores/authStore';
import { MasteryBadge } from '../components/ui/MasteryBadge';
import { LoginPage } from '../pages/LoginPage';

describe('Step 1 Auth & Design System', () => {
  beforeEach(() => {
    useAuthStore.getState().clearSession();
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('automatically refreshes access token on 401 and never writes tokens to localStorage/sessionStorage', async () => {
    useAuthStore.getState().setSession('expired-token', {
      id: 'u1',
      email: 'sv@gmail.com',
      fullName: 'Sinh Vien',
      sysRole: 'STUDENT',
      status: 'ACTIVE',
    });

    const fetchMock = vi
      .fn()
      // 1st call -> 401
      .mockResolvedValueOnce(new Response(JSON.stringify({ statusCode: 401 }), { status: 401 }))
      // refresh call -> 200 with new token
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accessToken: 'fresh-token',
            user: {
              id: 'u1',
              email: 'sv@gmail.com',
              fullName: 'Sinh Vien',
              sysRole: 'STUDENT',
              status: 'ACTIVE',
            },
          }),
          { status: 200 },
        ),
      )
      // retried call -> 200
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    vi.stubGlobal('fetch', fetchMock);

    const res = await apiFetch<{ ok: boolean }>('/api/v1/users/me');
    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(useAuthStore.getState().accessToken).toBe('fresh-token');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('sets accountLocked on 403 ACCOUNT_LOCKED', async () => {
    useAuthStore.getState().setSession('tok', {
      id: 'u1',
      email: 'sv@gmail.com',
      fullName: 'SV',
      sysRole: 'STUDENT',
      status: 'ACTIVE',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            statusCode: 403,
            errorCode: 'ACCOUNT_LOCKED',
            message: 'Locked',
            requestId: 'r1',
          }),
          { status: 403 },
        ),
      ),
    );

    await expect(apiFetch('/api/v1/users/me')).rejects.toMatchObject({ errorCode: 'ACCOUNT_LOCKED' });
    expect(useAuthStore.getState().isAccountLocked).toBe(true);
  });

  it('renders colorblind-safe MasteryBadge labels', () => {
    render(
      <div>
        <MasteryBadge status="GAP" score={0.35} />
        <MasteryBadge status="SHAKY" score={0.65} />
        <MasteryBadge status="STRONG" score={0.92} />
        <MasteryBadge status="INSUFFICIENT_DATA" />
      </div>,
    );
    expect(screen.getByText('Cần củng cố')).toBeInTheDocument();
    expect(screen.getByText('Chưa vững')).toBeInTheDocument();
    expect(screen.getByText('Thành thạo')).toBeInTheDocument();
    expect(screen.getByText('Chưa đủ dữ liệu')).toBeInTheDocument();
  });
});

describe('LoginPage Vietnamese inline validation & brand sync', () => {
  beforeEach(() => {
    useAuthStore.getState().clearSession();
    vi.restoreAllMocks();
  });

  it('shows inline Vietnamese error under password when registering with 7 characters and skips API call', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    render(
      <MemoryRouter>
        <LoginPage initialMode="register" />
      </MemoryRouter>,
    );

    expect(screen.getByText('Tối thiểu 8 ký tự.')).toBeInTheDocument();
    const form = screen.getByRole('button', { name: 'Tạo tài khoản' }).closest('form');
    expect(form).toHaveAttribute('novalidate');

    fireEvent.change(screen.getByLabelText('Họ và tên'), { target: { value: 'Nguyễn Văn A' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@gmail.com' } });
    fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: '1234567' } });
    fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu'), { target: { value: '1234567' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));

    const pwdInput = screen.getByLabelText('Mật khẩu');
    const pwdErr = screen.getByText('Mật khẩu cần có ít nhất 8 ký tự (hiện tại 7 ký tự).');
    expect(pwdErr).toBeInTheDocument();
    expect(pwdInput).toHaveAttribute('aria-invalid', 'true');
    expect(pwdInput).toHaveAttribute('aria-describedby', pwdErr.id);
    expect(pwdInput).toHaveFocus();
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.change(pwdInput, { target: { value: '12345678' } });
    expect(screen.queryByText(/Mật khẩu cần có ít nhất 8 ký tự/)).toBeNull();
  });

  it('validates empty name, invalid email, and confirm password mismatch inline and clears each field error on input', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    render(
      <MemoryRouter>
        <LoginPage initialMode="register" />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'sai-email' } });
    fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: 'MatKhau@123' } });
    fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu'), { target: { value: 'KhacNhau@1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));

    const nameInput = screen.getByLabelText('Họ và tên');
    const emailInput = screen.getByLabelText('Email');
    const confirmInput = screen.getByLabelText('Xác nhận mật khẩu');

    expect(screen.getByText('Vui lòng nhập họ và tên.')).toBeInTheDocument();
    expect(screen.getByText('Địa chỉ email không đúng định dạng.')).toBeInTheDocument();
    expect(screen.getByText('Mật khẩu xác nhận không khớp.')).toBeInTheDocument();
    expect(nameInput).toHaveAttribute('aria-invalid', 'true');
    expect(emailInput).toHaveAttribute('aria-invalid', 'true');
    expect(confirmInput).toHaveAttribute('aria-invalid', 'true');
    expect(nameInput).toHaveFocus();
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: 'Trần Gia Huy' } });
    expect(screen.queryByText('Vui lòng nhập họ và tên.')).toBeNull();
    expect(screen.getByText('Địa chỉ email không đúng định dạng.')).toBeInTheDocument();

    fireEvent.change(emailInput, { target: { value: 'huy@gmail.com' } });
    expect(screen.queryByText('Địa chỉ email không đúng định dạng.')).toBeNull();

    fireEvent.change(confirmInput, { target: { value: 'MatKhau@123' } });
    expect(screen.queryByText('Mật khẩu xác nhận không khớp.')).toBeNull();
  });

  it('clears all validation errors when switching between Đăng nhập and Đăng ký tabs', () => {
    render(
      <MemoryRouter>
        <LoginPage initialMode="register" />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
    expect(screen.getByText('Vui lòng nhập họ và tên.')).toBeInTheDocument();
    expect(screen.getByText('Vui lòng nhập địa chỉ email.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập', pressed: false }));
    expect(screen.queryByText('Vui lòng nhập họ và tên.')).toBeNull();
    expect(screen.queryByText('Vui lòng nhập địa chỉ email.')).toBeNull();

    const submitButtons = screen.getAllByRole('button', { name: 'Đăng nhập' });
    fireEvent.click(submitButtons[submitButtons.length - 1]);
    expect(screen.getByText('Vui lòng nhập địa chỉ email.')).toBeInTheDocument();
    expect(screen.getByText('Vui lòng nhập mật khẩu.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký', pressed: false }));
    expect(screen.queryByText('Vui lòng nhập địa chỉ email.')).toBeNull();
    expect(screen.queryByText('Vui lòng nhập mật khẩu.')).toBeNull();
  });
});
