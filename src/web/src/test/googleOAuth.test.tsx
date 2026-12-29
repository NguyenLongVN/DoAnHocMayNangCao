import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { GoogleCallbackPage, LoginPage, oauthBrowser } from '../pages/LoginPage';
import * as api from '../lib/api-client';
import * as pkce from '../lib/pkce';
import { useAuthStore } from '../stores/authStore';

const CLIENT_ID = '29845877896-testclient.apps.googleusercontent.com';

describe('Google OAuth Phase 1 & Phase 2 (redirect_uri, recovery, role selection)', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', CLIENT_ID);
    vi.spyOn(pkce, 'createPkcePair').mockResolvedValue({
      codeVerifier: 'verifier_123',
      codeChallenge: 'challenge_abc',
    });
    sessionStorage.clear();
    useAuthStore.getState().clearSession();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    sessionStorage.clear();
    useAuthStore.getState().clearSession();
  });

  it('builds exact redirect_uri from window.location.origin without pre-assigning STUDENT role', async () => {
    const startSpy = vi.spyOn(api, 'apiFetch').mockResolvedValue({
      state: 'state_xyz',
      codeChallenge: 'challenge_abc',
      nonce: 'nonce_999',
    });
    const redirectSpy = vi.spyOn(oauthBrowser, 'redirect').mockImplementation(() => {});

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục với Google' }));

    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    expect(startSpy).toHaveBeenCalledWith(
      '/api/v1/auth/google/start',
      expect.objectContaining({
        method: 'POST',
        skipAuthRefresh: true,
        timeoutMs: 15000,
      }),
    );

    const authUrl = new URL(redirectSpy.mock.calls[0][0]);
    expect(authUrl.origin + authUrl.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(authUrl.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(authUrl.searchParams.get('redirect_uri')).toBe(`${window.location.origin}/auth/google/callback`);
    expect(authUrl.searchParams.get('state')).toBe('state_xyz');
    expect(authUrl.searchParams.get('nonce')).toBe('nonce_999');
    expect(authUrl.searchParams.get('code_challenge')).toBe('challenge_abc');
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');

    const storedTxn = JSON.parse(sessionStorage.getItem('smartclass_pkce_txn') ?? '{}');
    expect(storedTxn).toEqual({ state: 'state_xyz', codeVerifier: 'verifier_123' });
  });

  it('stops loading on bfcache pageshow without false-resetting during active same-tab redirect', async () => {
    vi.useFakeTimers();
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vi.spyOn(api, 'apiFetch').mockResolvedValue({
      state: 'state_back',
      codeChallenge: 'challenge_abc',
      nonce: 'nonce_1',
    });
    const redirectSpy = vi.spyOn(oauthBrowser, 'redirect').mockImplementation(() => {});

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    const googleBtn = screen.getByRole('button', { name: 'Tiếp tục với Google' });
    await act(async () => {
      fireEvent.click(googleBtn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(redirectSpy).toHaveBeenCalledTimes(1);
    expect(googleBtn).toBeDisabled();

    // Same-tab focus before page ever hid/blurred must NOT wipe PKCE transaction
    now += 600;
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(googleBtn).toBeDisabled();
    expect(sessionStorage.getItem('smartclass_pkce_txn')).not.toBeNull();

    // Simulated bfcache navigation leave + back (pagehide -> pageshow)
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });

    expect(googleBtn).not.toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('đã bị hủy hoặc chưa hoàn tất');
    expect(sessionStorage.getItem('smartclass_pkce_txn')).toBeNull();

    // Verify user can immediately click Google login again
    await act(async () => {
      fireEvent.click(googleBtn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(redirectSpy).toHaveBeenCalledTimes(2);
  });

  it('recovers from popup/external-window close after blur+focus and preserves PKCE if fallback timer fires', async () => {
    vi.useFakeTimers();
    let now = 2_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vi.spyOn(api, 'apiFetch').mockResolvedValue({
      state: 'state_focus',
      codeChallenge: 'challenge_abc',
      nonce: 'nonce_2',
    });
    const redirectSpy = vi.spyOn(oauthBrowser, 'redirect').mockImplementation(() => {});

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    const googleBtn = screen.getByRole('button', { name: 'Tiếp tục với Google' });
    await act(async () => {
      fireEvent.click(googleBtn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(redirectSpy).toHaveBeenCalledTimes(1);
    expect(googleBtn).toBeDisabled();

    // Popup/external tab took focus (blur), then user closed it and returned (focus)
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    now += 500;
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    expect(googleBtn).not.toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('đã bị hủy hoặc cửa sổ đã đóng');
    expect(sessionStorage.getItem('smartclass_pkce_txn')).toBeNull();

    // Fallback timer unlocks UI if redirect stalled WITHOUT wiping PKCE transaction
    await act(async () => {
      fireEvent.click(googleBtn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(googleBtn).toBeDisabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12100);
    });
    expect(googleBtn).not.toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Không thể mở hoặc chuyển hướng sang Google');
    expect(sessionStorage.getItem('smartclass_pkce_txn')).not.toBeNull();
  });

  it('resets loading and shows localized timeout error when /google/start times out', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        });
      }),
    );

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    const googleBtn = screen.getByRole('button', { name: 'Tiếp tục với Google' });
    await act(async () => {
      fireEvent.click(googleBtn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(googleBtn).toBeDisabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15100);
    });

    expect(googleBtn).not.toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Yêu cầu quá thời gian chờ');
  });

  it('handles Google ?error=access_denied and ?error=redirect_uri_mismatch on callback page', async () => {
    sessionStorage.setItem(
      'smartclass_pkce_txn',
      JSON.stringify({ state: 's1', codeVerifier: 'v1' }),
    );

    render(
      <MemoryRouter initialEntries={['/auth/google/callback?error=access_denied&state=s1']}>
        <Routes>
          <Route path="/auth/google/callback" element={<GoogleCallbackPage />} />
          <Route path="/login" element={<div>LOGIN_PAGE</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Bạn đã hủy đăng nhập bằng Google');
    expect(sessionStorage.getItem('smartclass_pkce_txn')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại trang đăng nhập' }));
    expect(screen.getByText('LOGIN_PAGE')).toBeInTheDocument();

    cleanup();
    render(
      <MemoryRouter initialEntries={['/auth/google/callback?error=redirect_uri_mismatch']}>
        <Routes>
          <Route path="/auth/google/callback" element={<GoogleCallbackPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Đăng nhập Google không thành công');
  });

  it('renders role selection for new Google user, requires picking a role, and completes as TEACHER', async () => {
    sessionStorage.setItem(
      'smartclass_pkce_txn',
      JSON.stringify({ state: 's_new', codeVerifier: 'v_new' }),
    );

    const apiSpy = vi
      .spyOn(api, 'apiFetch')
      .mockResolvedValueOnce({
        status: 'ROLE_SELECTION_REQUIRED',
        requiresRoleSelection: true,
        registrationToken: 'reg_tok_abc',
        email: 'cothao@gmail.com',
        fullName: 'Cô Thảo',
      })
      .mockResolvedValueOnce({
        accessToken: 'jwt_teacher',
        user: {
          id: 'u_teacher',
          email: 'cothao@gmail.com',
          fullName: 'Cô Thảo',
          sysRole: 'TEACHER',
          status: 'ACTIVE',
        },
      });

    render(
      <MemoryRouter initialEntries={['/auth/google/callback?code=c_new&state=s_new']}>
        <Routes>
          <Route path="/auth/google/callback" element={<GoogleCallbackPage />} />
          <Route path="/classes" element={<div>CLASSES_PAGE</div>} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText('Chọn vai trò của bạn')).toBeInTheDocument());
    expect(screen.getByText('Cô Thảo')).toBeInTheDocument();
    expect(screen.getByText('cothao@gmail.com')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Quản trị/ })).toBeNull();

    // Must choose role before submitting
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Vui lòng chọn vai trò Học sinh hoặc Giáo viên');
    expect(apiSpy).toHaveBeenCalledTimes(1);

    // Choose Giáo viên and submit
    fireEvent.click(screen.getByRole('radio', { name: /Giáo viên/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));

    await waitFor(() => expect(screen.getByText('CLASSES_PAGE')).toBeInTheDocument());
    expect(apiSpy).toHaveBeenNthCalledWith(
      2,
      '/api/v1/auth/google/complete',
      expect.objectContaining({
        method: 'POST',
        skipAuthRefresh: true,
        timeoutMs: 15000,
        body: JSON.stringify({
          registrationToken: 'reg_tok_abc',
          role: 'TEACHER',
        }),
      }),
    );
    expect(useAuthStore.getState().user?.sysRole).toBe('TEACHER');
  });

  it('allows cancelling role selection and handles expired/failed /google/complete without infinite loading', async () => {
    sessionStorage.setItem(
      'smartclass_pkce_txn',
      JSON.stringify({ state: 's_cancel', codeVerifier: 'v_cancel' }),
    );
    const apiSpy = vi
      .spyOn(api, 'apiFetch')
      .mockResolvedValueOnce({
        status: 'ROLE_SELECTION_REQUIRED',
        requiresRoleSelection: true,
        registrationToken: 'reg_tok_cancel',
        email: 'hs@gmail.com',
        fullName: 'Minh',
      })
      .mockRejectedValueOnce({
        statusCode: 401,
        errorCode: 'INVALID_OAUTH_STATE',
        message: 'Phiên đăng nhập Google đã hết hạn hoặc không hợp lệ. Vui lòng thử đăng nhập lại.',
        requestId: 'r1',
      })
      .mockResolvedValueOnce(undefined);

    render(
      <MemoryRouter initialEntries={['/auth/google/callback?code=c_cancel&state=s_cancel']}>
        <Routes>
          <Route path="/auth/google/callback" element={<GoogleCallbackPage />} />
          <Route path="/login" element={<div>LOGIN_PAGE</div>} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText('Chọn vai trò của bạn')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('radio', { name: /Học sinh/ }));

    const continueBtn = screen.getByRole('button', { name: 'Tiếp tục' });
    fireEvent.click(continueBtn);

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('đã hết hạn hoặc không hợp lệ'));
    expect(continueBtn).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Hủy và quay lại' }));
    await waitFor(() => expect(screen.getByText('LOGIN_PAGE')).toBeInTheDocument());
    expect(apiSpy).toHaveBeenLastCalledWith(
      '/api/v1/auth/google/cancel',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ registrationToken: 'reg_tok_cancel' }),
      }),
    );
  });

  it('logs existing Google user directly into /classes without role selection screen', async () => {
    sessionStorage.setItem(
      'smartclass_pkce_txn',
      JSON.stringify({ state: 's_ok', codeVerifier: 'v_ok' }),
    );
    const cbSpy = vi.spyOn(api, 'apiFetch').mockResolvedValue({
      status: 'AUTHENTICATED',
      requiresRoleSelection: false,
      accessToken: 'jwt_123',
      user: {
        id: 'u_google',
        email: 'gv@gmail.com',
        fullName: 'Cô Lan',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
    });

    render(
      <MemoryRouter initialEntries={['/auth/google/callback?code=auth_code_1&state=s_ok']}>
        <Routes>
          <Route path="/auth/google/callback" element={<GoogleCallbackPage />} />
          <Route path="/classes" element={<div>CLASSES_PAGE</div>} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText('CLASSES_PAGE')).toBeInTheDocument());
    expect(cbSpy).toHaveBeenCalledWith(
      '/api/v1/auth/google/callback',
      expect.objectContaining({
        method: 'POST',
        skipAuthRefresh: true,
        timeoutMs: 15000,
        body: JSON.stringify({
          code: 'auth_code_1',
          state: 's_ok',
          codeVerifier: 'v_ok',
          redirectUri: `${window.location.origin}/auth/google/callback`,
        }),
      }),
    );
    expect(useAuthStore.getState().accessToken).toBe('jwt_123');
    expect(useAuthStore.getState().user?.sysRole).toBe('TEACHER');
  });
});
