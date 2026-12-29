import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BookOpen, GraduationCap, ShieldAlert, Users } from 'lucide-react';
import { apiFetch, devLogin, isApiError } from '../lib/api-client';
import { createPkcePair } from '../lib/pkce';
import { useAuthStore, type AuthUser } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { PasswordInput } from '../components/ui/PasswordInput';
import { Button, Input } from '../components/ui/Primitives';

const PKCE_EPHEMERAL_KEY = 'smartclass_pkce_txn';
const OAUTH_REQUEST_TIMEOUT_MS = 15000;
const GOOGLE_REDIRECT_FALLBACK_MS = 12000;

export const oauthBrowser = {
  redirect(url: string) {
    window.location.assign(url);
  },
};

export function LoginPage({ initialMode = 'login' }: { initialMode?: 'login' | 'register' } = {}) {
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const { user, isAccountLocked } = useAuthStore();

  const [register, setRegister] = useState(initialMode === 'register');
  const [role, setRole] = useState<'TEACHER' | 'STUDENT'>('STUDENT');

  useEffect(() => {
    setRegister(initialMode === 'register');
    setErrorMsg(null);
  }, [initialMode]);

  async function submitCredentials(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email')).trim();
    const password = String(data.get('password'));
    const fullName = String(data.get('fullName') ?? '').trim();
    if (register && fullName.length < 2) return setErrorMsg('Họ và tên cần ít nhất 2 ký tự.');
    if (register && password !== data.get('confirm')) return setErrorMsg('Mật khẩu xác nhận không khớp.');
    setLoading(true);
    setErrorMsg(null);
    try {
      const result = await apiFetch<{ accessToken: string; user: AuthUser }>(
        register ? '/api/v1/auth/register' : '/api/v1/auth/login',
        { method: 'POST', skipAuthRefresh: true,
          body: JSON.stringify(register ? { fullName, email, password, role } : { email, password }) },
      );
      useAuthStore.getState().setSession(result.accessToken, result.user);
      navigate('/classes', { replace: true });
    } catch (err) {
      setErrorMsg(isApiError(err) ? err.message : 'Không thể kết nối máy chủ. Vui lòng thử lại.');
    } finally {
      setLoading(false);
    }
  }

  const [devEmail, setDevEmail] = useState('teacher@gmail.com');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const isBusy = loading || googleLoading;
  const pendingGoogleRedirectRef = React.useRef<{ startedAt: number } | null>(null);
  const sawPageHideRef = React.useRef(false);
  const sawBlurOrHiddenRef = React.useRef(false);
  const redirectTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const startAbortRef = React.useRef<AbortController | null>(null);

  const clearGoogleRedirectTimer = React.useCallback(() => {
    if (redirectTimerRef.current !== null) {
      clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
  }, []);

  const resetGoogleAuthState = React.useCallback(
    (message?: string, clearPkce = true) => {
      clearGoogleRedirectTimer();
      pendingGoogleRedirectRef.current = null;
      sawPageHideRef.current = false;
      sawBlurOrHiddenRef.current = false;
      if (clearPkce) {
        sessionStorage.removeItem(PKCE_EPHEMERAL_KEY);
      }
      setGoogleLoading(false);
      if (message) {
        setErrorMsg(message);
      }
    },
    [clearGoogleRedirectTimer],
  );

  useEffect(() => {
    if (isAccountLocked) {
      navigate('/account-locked', { replace: true });
    } else if (user) {
      navigate('/classes', { replace: true });
    }
  }, [user, isAccountLocked, navigate]);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (pendingGoogleRedirectRef.current && (event.persisted || sawPageHideRef.current)) {
        resetGoogleAuthState(
          'Quá trình đăng nhập Google đã bị hủy hoặc chưa hoàn tất. Vui lòng thử lại.',
        );
      } else if (!pendingGoogleRedirectRef.current) {
        setGoogleLoading(false);
      }
    };

    const onPageHide = () => {
      if (pendingGoogleRedirectRef.current) {
        sawPageHideRef.current = true;
      }
      clearGoogleRedirectTimer();
    };

    const onBlurOrHide = () => {
      if (!pendingGoogleRedirectRef.current) return;
      if (document.visibilityState === 'hidden') {
        sawBlurOrHiddenRef.current = true;
        clearGoogleRedirectTimer();
      }
    };

    const onWindowBlur = () => {
      if (pendingGoogleRedirectRef.current) {
        sawBlurOrHiddenRef.current = true;
      }
    };

    const onReturnFocus = () => {
      const pending = pendingGoogleRedirectRef.current;
      if (!pending || !sawBlurOrHiddenRef.current) return;
      if (document.visibilityState !== 'hidden' && Date.now() - pending.startedAt >= 300) {
        resetGoogleAuthState(
          'Quá trình đăng nhập Google đã bị hủy hoặc cửa sổ đã đóng. Vui lòng thử lại.',
        );
      }
    };

    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focus', onReturnFocus);
    document.addEventListener('visibilitychange', onBlurOrHide);
    document.addEventListener('visibilitychange', onReturnFocus);

    return () => {
      clearGoogleRedirectTimer();
      startAbortRef.current?.abort();
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onReturnFocus);
      document.removeEventListener('visibilitychange', onBlurOrHide);
      document.removeEventListener('visibilitychange', onReturnFocus);
    };
  }, [clearGoogleRedirectTimer, resetGoogleAuthState]);

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setGoogleLoading(true);
    startAbortRef.current?.abort();
    const controller = new AbortController();
    startAbortRef.current = controller;

    try {
      const { codeVerifier, codeChallenge } = await createPkcePair();
      const start = await apiFetch<{ state: string; codeChallenge: string; nonce: string }>(
        '/api/v1/auth/google/start',
        {
          method: 'POST',
          body: JSON.stringify({ codeChallenge }),
          skipAuthRefresh: true,
          timeoutMs: OAUTH_REQUEST_TIMEOUT_MS,
          signal: controller.signal,
        },
      );

      const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
      if (!clientId) {
        setErrorMsg(
          'Chưa cấu hình VITE_GOOGLE_CLIENT_ID. Trong môi trường phát triển, bạn có thể dùng Đăng nhập nhanh (Dev Mode) bên dưới.',
        );
        setGoogleLoading(false);
        return;
      }

      // Ephemeral PKCE verifier (never stores tokens or auto-assigns STUDENT role)
      sessionStorage.setItem(
        PKCE_EPHEMERAL_KEY,
        JSON.stringify({ state: start.state, codeVerifier }),
      );

      const redirectUri = `${window.location.origin}/auth/google/callback`;
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state: start.state,
        nonce: start.nonce,
        code_challenge: start.codeChallenge,
        code_challenge_method: 'S256',
      });

      pendingGoogleRedirectRef.current = { startedAt: Date.now() };
      sawPageHideRef.current = false;
      sawBlurOrHiddenRef.current = false;
      clearGoogleRedirectTimer();
      redirectTimerRef.current = setTimeout(() => {
        if (pendingGoogleRedirectRef.current) {
          // Keep PKCE transaction in sessionStorage so slow-network redirects can still finish.
          resetGoogleAuthState(
            'Không thể mở hoặc chuyển hướng sang Google. Vui lòng thử lại.',
            false,
          );
        }
      }, GOOGLE_REDIRECT_FALLBACK_MS);

      oauthBrowser.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setGoogleLoading(false);
        return;
      }
      sessionStorage.removeItem(PKCE_EPHEMERAL_KEY);
      setErrorMsg(
        isApiError(err)
          ? err.message
          : 'Không thể khởi tạo đăng nhập Google. Vui lòng thử lại.',
      );
      setGoogleLoading(false);
    }
  };

  const handleDevLogin = async (email: string, sysRole: AuthUser['sysRole'] = 'STUDENT') => {
    setErrorMsg(null);
    setLoading(true);
    try {
      await devLogin({ email, sysRole });
      pushToast({ tone: 'success', title: 'Đăng nhập thành công', description: email });
      navigate('/classes', { replace: true });
    } catch (err) {
      setErrorMsg(isApiError(err) ? err.message : 'Đăng nhập DevAuth thất bại.');
    } finally {
      setLoading(false);
    }
  };

  const onDevFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const email = devEmail.trim().toLowerCase();
    void handleDevLogin(email, email === 'admin@gmail.com' ? 'ADMIN' : email === 'teacher@gmail.com' ? 'TEACHER' : 'STUDENT');
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#F7F9FC] px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 sm:p-8 shadow-sm">
        <Link
          to="/"
          title="Về trang giới thiệu SmartClass"
          className="inline-flex items-center gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] focus-visible:ring-offset-2"
        >
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#4F46E5] text-white dark:bg-[#6366F1]">
            <GraduationCap className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[#0F172A] text-balance">SmartClass</h1>
            <p className="text-xs text-[#475569]">Lớp học trực tuyến & Lộ trình học cá nhân hóa</p>
          </div>
        </Link>

        <div className="mt-6 grid grid-cols-2 border-b border-slate-200">
          {[false, true].map((mode) => (
            <button type="button" key={String(mode)} disabled={isBusy} aria-pressed={mode === register}
              className="border-b-2 border-transparent py-3 text-sm font-semibold text-slate-500 aria-pressed:border-blue-700 aria-pressed:text-blue-700"
              onClick={() => { setRegister(mode); setErrorMsg(null); }}>
              {mode ? 'Đăng ký' : 'Đăng nhập'}
            </button>
          ))}
        </div>
        <form key={String(register)} className="mt-5 space-y-4" onSubmit={submitCredentials}>
          {register && <>
            <fieldset>
              <legend className="mb-2 text-sm font-semibold">Vai trò của bạn</legend>
              <div className="grid grid-cols-2 gap-3">
                {(['TEACHER', 'STUDENT'] as const).map(value => (
                  <label key={value} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 p-3 text-sm font-medium has-checked:border-blue-700 has-checked:bg-blue-50">
                    <input type="radio" name="role" value={value} checked={role === value} onChange={() => setRole(value)} />
                    {value === 'TEACHER' ? 'Giáo viên' : 'Học sinh'}
                  </label>
                ))}
              </div>
              <p className="mt-2 text-xs text-slate-600">Mỗi email chỉ đăng ký 1 vai trò Giáo viên hoặc Học sinh</p>
            </fieldset>
            <Input label="Họ và tên" name="fullName" autoComplete="name" required minLength={2} maxLength={100} />
          </>}
          <Input label="Email" name="email" type="email" autoComplete="email" required />
          <PasswordInput label="Mật khẩu" name="password" required minLength={register ? 8 : undefined}
            placeholder={register ? 'Ít nhất 8 ký tự' : undefined} autoComplete={register ? 'new-password' : 'current-password'} />
          {!register && <div className="text-right">
            <Link className="text-sm font-medium text-blue-700 hover:underline" to="/forgot-password">Quên mật khẩu?</Link>
          </div>}
          {register && <PasswordInput label="Xác nhận mật khẩu" name="confirm" required minLength={8} autoComplete="new-password" />}
          <Button type="submit" loading={loading} disabled={isBusy} className="w-full">{register ? 'Tạo tài khoản' : 'Đăng nhập'}</Button>
        </form>
        {errorMsg && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="mt-3">
          <p className="mb-3 text-center text-xs text-slate-500">hoặc</p>
          <Button
            variant="secondary"
            size="lg"
            className="w-full"
            onClick={handleGoogleLogin}
            loading={googleLoading}
            disabled={isBusy}
          >
            Tiếp tục với Google
          </Button>
          <p className="mt-2 text-center text-[11px] text-[#64748B]">
            Đăng nhập Google hỗ trợ địa chỉ @gmail.com và @googlemail.com.
          </p>
        </div>

        {!register && import.meta.env.DEV && (
          <section
            aria-label="Đăng nhập nhanh chế độ phát triển"
            className="mt-6 border-t border-[#E2E8F0] pt-5"
          >
            <p className="text-xs font-semibold text-[#475569]">Đăng nhập nhanh (Dev Mode)</p>
            <div className="mt-2.5 grid grid-cols-3 gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={isBusy}
                onClick={() => handleDevLogin('teacher@gmail.com', 'TEACHER')}
              >
                Giáo viên
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={isBusy}
                onClick={() => handleDevLogin('student1@gmail.com', 'STUDENT')}
              >
                Học sinh
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={isBusy}
                onClick={() => handleDevLogin('admin@gmail.com', 'ADMIN')}
              >
                Quản trị
              </Button>
            </div>

            <form onSubmit={onDevFormSubmit} className="mt-3 flex items-end gap-2">
              <div className="flex-1">
                <Input
                  label="Email thử nghiệm"
                  type="email"
                  name="devEmail"
                  spellCheck={false}
                  autoComplete="email"
                  value={devEmail}
                  onChange={(e) => setDevEmail(e.target.value)}
                  placeholder="ten_ban@gmail.com…"
                  required
                />
              </div>
              <Button type="submit" variant="secondary" loading={loading} disabled={isBusy}>
                Vào ngay
              </Button>
            </form>
          </section>
        )}
      </div>
    </main>
  );
}

interface GoogleCallbackApiResponse {
  status?: 'AUTHENTICATED' | 'ROLE_SELECTION_REQUIRED';
  requiresRoleSelection?: boolean;
  accessToken?: string | null;
  user?: AuthUser | null;
  registrationToken?: string | null;
  email?: string | null;
  fullName?: string | null;
  avatarUrl?: string | null;
}

interface PendingGoogleRoleState {
  registrationToken: string;
  email: string;
  fullName: string;
  avatarUrl?: string | null;
}

export function GoogleCallbackPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);
  const [error, setError] = useState<string | null>(null);
  const [pendingReg, setPendingReg] = useState<PendingGoogleRoleState | null>(null);
  const [selectedRole, setSelectedRole] = useState<'STUDENT' | 'TEACHER' | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);
  const callbackAbortRef = React.useRef<AbortController | null>(null);
  const completeAbortRef = React.useRef<AbortController | null>(null);
  const userCancelledRef = React.useRef(false);

  // StrictMode replays effects; consume each PKCE transaction only once.
  const callbackStarted = React.useRef(false);
  useEffect(() => {
    if (callbackStarted.current) return;
    callbackStarted.current = true;

    const oauthError = params.get('error');
    const code = params.get('code');
    const state = params.get('state');
    const rawTxn = sessionStorage.getItem(PKCE_EPHEMERAL_KEY);
    sessionStorage.removeItem(PKCE_EPHEMERAL_KEY);

    if (oauthError) {
      if (oauthError === 'access_denied') {
        setError('Bạn đã hủy đăng nhập bằng Google. Vui lòng thử lại nếu muốn tiếp tục.');
      } else {
        setError('Đăng nhập Google không thành công hoặc bị từ chối. Vui lòng quay lại và thử lại.');
      }
      return;
    }

    if (!code || !state || !rawTxn) {
      setError('Chưa nhận được thông tin đăng nhập từ Google hoặc phiên đã hết hạn. Vui lòng thử đăng nhập lại.');
      return;
    }

    let parsed: { state: string; codeVerifier: string };
    try {
      parsed = JSON.parse(rawTxn) as { state: string; codeVerifier: string };
    } catch {
      setError('Dữ liệu phiên đăng nhập Google không hợp lệ. Vui lòng thử lại.');
      return;
    }

    if (!parsed?.state || !parsed?.codeVerifier || parsed.state !== state) {
      setError('Tham số xác thực không khớp. Phiên đăng nhập đã bị hủy để bảo vệ tài khoản.');
      return;
    }

    const controller = new AbortController();
    callbackAbortRef.current = controller;

    apiFetch<GoogleCallbackApiResponse>('/api/v1/auth/google/callback', {
      method: 'POST',
      skipAuthRefresh: true,
      timeoutMs: OAUTH_REQUEST_TIMEOUT_MS,
      signal: controller.signal,
      body: JSON.stringify({
        code,
        state,
        codeVerifier: parsed.codeVerifier,
        redirectUri: `${window.location.origin}/auth/google/callback`,
      }),
    })
      .then((res) => {
        if (userCancelledRef.current) return;
        if (res.requiresRoleSelection || res.status === 'ROLE_SELECTION_REQUIRED') {
          if (!res.registrationToken || !res.email) {
            setError('Không thể khởi tạo phiên chọn vai trò. Vui lòng thử đăng nhập lại.');
            return;
          }
          setPendingReg({
            registrationToken: res.registrationToken,
            email: res.email,
            fullName: res.fullName ?? res.email,
            avatarUrl: res.avatarUrl,
          });
          return;
        }

        if (!res.accessToken || !res.user) {
          setError('Phản hồi đăng nhập từ máy chủ chưa hợp lệ. Vui lòng thử lại.');
          return;
        }
        setSession(res.accessToken, res.user);
        navigate('/classes', { replace: true });
      })
      .catch((err) => {
        if (userCancelledRef.current) return;
        setError(isApiError(err) ? err.message : 'Xác thực Google thất bại. Vui lòng thử lại.');
      });
  }, [params, navigate, setSession]);

  const handleCancelCallback = () => {
    userCancelledRef.current = true;
    callbackAbortRef.current?.abort();
    completeAbortRef.current?.abort();
    sessionStorage.removeItem(PKCE_EPHEMERAL_KEY);
    if (pendingReg?.registrationToken) {
      void apiFetch('/api/v1/auth/google/cancel', {
        method: 'POST',
        skipAuthRefresh: true,
        timeoutMs: 5000,
        body: JSON.stringify({ registrationToken: pendingReg.registrationToken }),
      }).catch(() => {});
    }
    navigate('/login', { replace: true });
  };

  const handleCompleteRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingReg) return;
    if (!selectedRole) {
      setRoleError('Vui lòng chọn vai trò Học sinh hoặc Giáo viên để tiếp tục.');
      return;
    }

    setRoleError(null);
    setCompleting(true);
    completeAbortRef.current?.abort();
    const controller = new AbortController();
    completeAbortRef.current = controller;

    try {
      const res = await apiFetch<{ accessToken: string; user: AuthUser }>(
        '/api/v1/auth/google/complete',
        {
          method: 'POST',
          skipAuthRefresh: true,
          timeoutMs: OAUTH_REQUEST_TIMEOUT_MS,
          signal: controller.signal,
          body: JSON.stringify({
            registrationToken: pendingReg.registrationToken,
            role: selectedRole,
          }),
        },
      );
      if (userCancelledRef.current) return;
      setSession(res.accessToken, res.user);
      navigate('/classes', { replace: true });
    } catch (err) {
      if (userCancelledRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') {
        setCompleting(false);
        return;
      }
      setRoleError(
        isApiError(err) ? err.message : 'Không thể hoàn tất đăng ký tài khoản. Vui lòng thử lại.',
      );
    } finally {
      setCompleting(false);
    }
  };

  if (pendingReg && !error) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#F7F9FC] px-4 py-10">
        <div className="w-full max-w-lg rounded-2xl border border-[#E2E8F0] bg-white p-6 sm:p-8 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#1D4ED8] text-white">
              <GraduationCap className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-[#0F172A]">Chọn vai trò của bạn</h1>
              <p className="text-xs text-[#475569]">
                Hoàn tất đăng ký tài khoản SmartClass lần đầu với Google
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-sm">
            <p className="font-semibold text-[#0F172A]">{pendingReg.fullName}</p>
            <p className="text-xs text-[#475569]">{pendingReg.email}</p>
          </div>

          <form className="mt-5 space-y-4" onSubmit={handleCompleteRole}>
            <fieldset disabled={completing}>
              <legend className="mb-2.5 text-sm font-semibold text-[#0F172A]">
                Bạn sử dụng SmartClass với vai trò nào?
              </legend>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label
                  className={`flex cursor-pointer flex-col gap-2 rounded-xl border p-4 transition-colors ${
                    selectedRole === 'STUDENT'
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] ring-1 ring-[#1D4ED8]'
                      : 'border-[#CBD5E1] bg-white hover:border-[#94A3B8]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                      <BookOpen className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                      Học sinh
                    </span>
                    <input
                      type="radio"
                      name="googleRole"
                      value="STUDENT"
                      checked={selectedRole === 'STUDENT'}
                      onChange={() => {
                        setSelectedRole('STUDENT');
                        setRoleError(null);
                      }}
                    />
                  </div>
                  <p className="text-xs text-[#475569]">
                    Tham gia lớp học, làm bài tập, kiểm tra.
                  </p>
                </label>

                <label
                  className={`flex cursor-pointer flex-col gap-2 rounded-xl border p-4 transition-colors ${
                    selectedRole === 'TEACHER'
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] ring-1 ring-[#1D4ED8]'
                      : 'border-[#CBD5E1] bg-white hover:border-[#94A3B8]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                      <Users className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                      Giáo viên
                    </span>
                    <input
                      type="radio"
                      name="googleRole"
                      value="TEACHER"
                      checked={selectedRole === 'TEACHER'}
                      onChange={() => {
                        setSelectedRole('TEACHER');
                        setRoleError(null);
                      }}
                    />
                  </div>
                  <p className="text-xs text-[#475569]">
                    Tạo lớp học, quản lý học sinh, tạo bài tập và đề thi.
                  </p>
                </label>
              </div>
              <p className="mt-2 text-xs text-[#64748B]">
                Mỗi email chỉ gắn với 1 vai trò Học sinh hoặc Giáo viên.
              </p>
            </fieldset>

            {roleError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{roleError}</span>
              </div>
            )}

            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                className="w-full sm:w-auto"
                onClick={handleCancelCallback}
              >
                Hủy và quay lại
              </Button>
              <Button
                type="submit"
                loading={completing}
                className="w-full sm:w-auto"
              >
                Tiếp tục
              </Button>
            </div>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F7F9FC] p-4">
      <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6 text-center">
        {error ? (
          <>
            <h1 className="text-lg font-semibold text-[#B91C1C]">Đăng nhập không thành công</h1>
            <p role="alert" className="mt-2 text-sm text-[#475569]">{error}</p>
            <Button className="mt-4" onClick={() => navigate('/login', { replace: true })}>
              Quay lại trang đăng nhập
            </Button>
          </>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-[#334155]">Đang xác thực tài khoản Google…</p>
            <Button variant="secondary" size="sm" onClick={handleCancelCallback}>
              Hủy và quay lại trang đăng nhập
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
