import React, { useEffect, useRef, useState } from 'react';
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
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface AuthFieldErrors {
  fullName?: string;
  email?: string;
  password?: string;
  confirm?: string;
}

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
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});

  const fullNameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  const resetCredentialFormErrors = () => {
    setFieldErrors({});
    setErrorMsg(null);
  };

  const switchAuthMode = (nextRegister: boolean) => {
    setRegister(nextRegister);
    resetCredentialFormErrors();
  };

  useEffect(() => {
    setRegister(initialMode === 'register');
    setFieldErrors({});
    setErrorMsg(null);
  }, [initialMode]);

  async function submitCredentials(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedEmail = email.trim();
    const trimmedName = fullName.trim();
    const nextErrors: AuthFieldErrors = {};

    if (register) {
      if (!trimmedName) {
        nextErrors.fullName = 'Vui lòng nhập họ và tên.';
      } else if (trimmedName.length < 2 || trimmedName.length > 100) {
        nextErrors.fullName = 'Họ và tên cần từ 2 đến 100 ký tự.';
      }
    }

    if (!trimmedEmail) {
      nextErrors.email = 'Vui lòng nhập địa chỉ email.';
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      nextErrors.email = 'Địa chỉ email không đúng định dạng.';
    }

    if (!password) {
      nextErrors.password = 'Vui lòng nhập mật khẩu.';
    } else if (register && password.length < 8) {
      nextErrors.password = `Mật khẩu cần có ít nhất 8 ký tự (hiện tại ${password.length} ký tự).`;
    }

    if (register) {
      if (!confirm) {
        nextErrors.confirm = 'Vui lòng xác nhận lại mật khẩu.';
      } else if (confirm !== password) {
        nextErrors.confirm = 'Mật khẩu xác nhận không khớp.';
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setErrorMsg(null);
      if (nextErrors.fullName) fullNameRef.current?.focus();
      else if (nextErrors.email) emailRef.current?.focus();
      else if (nextErrors.password) passwordRef.current?.focus();
      else if (nextErrors.confirm) confirmRef.current?.focus();
      return;
    }

    setFieldErrors({});
    setLoading(true);
    setErrorMsg(null);
    try {
      const result = await apiFetch<{ accessToken: string; user: AuthUser }>(
        register ? '/api/v1/auth/register' : '/api/v1/auth/login',
        {
          method: 'POST',
          skipAuthRefresh: true,
          body: JSON.stringify(
            register
              ? { fullName: trimmedName, email: trimmedEmail, password, role }
              : { email: trimmedEmail, password },
          ),
        },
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
  const [devEmailError, setDevEmailError] = useState<string | undefined>();
  const devEmailRef = useRef<HTMLInputElement>(null);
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
    const trimmed = devEmail.trim().toLowerCase();
    if (!trimmed) {
      setDevEmailError('Vui lòng nhập địa chỉ email.');
      devEmailRef.current?.focus();
      return;
    }
    if (!EMAIL_PATTERN.test(trimmed)) {
      setDevEmailError('Địa chỉ email không đúng định dạng.');
      devEmailRef.current?.focus();
      return;
    }
    setDevEmailError(undefined);
    void handleDevLogin(trimmed, trimmed === 'admin@gmail.com' ? 'ADMIN' : trimmed === 'teacher@gmail.com' ? 'TEACHER' : 'STUDENT');
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#F8F9FC] px-4 py-10 text-[#0F172A] dark:bg-[#0B0F14] dark:text-[#F8FAFC]">
      <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-sm sm:p-8 dark:border-[#282E36] dark:bg-[#131A24]">
        <Link
          to="/"
          title="Về trang giới thiệu SmartClass"
          className="inline-flex items-center gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] focus-visible:ring-offset-2 dark:focus-visible:ring-[#6366F1] dark:focus-visible:ring-offset-[#131A24]"
        >
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#4F46E5] text-white dark:bg-[#6366F1]">
            <GraduationCap className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[#0F172A] text-balance dark:text-[#F8FAFC]">SmartClass</h1>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">Lớp học trực tuyến &amp; Lộ trình học cá nhân hóa</p>
          </div>
        </Link>

        <div className="mt-6 grid grid-cols-2 border-b border-slate-200 dark:border-[#282E36]">
          {[false, true].map((mode) => (
            <button type="button" key={String(mode)} disabled={isBusy} aria-pressed={mode === register}
              className="border-b-2 border-transparent py-3 text-sm font-semibold text-slate-500 transition-colors hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 aria-pressed:border-[#4F46E5] aria-pressed:text-[#4F46E5] dark:aria-pressed:border-[#6366F1] dark:aria-pressed:text-[#818CF8]"
              onClick={() => switchAuthMode(mode)}>
              {mode ? 'Đăng ký' : 'Đăng nhập'}
            </button>
          ))}
        </div>
        <form key={String(register)} className="mt-5 space-y-4" onSubmit={submitCredentials} noValidate>
          {register && <>
            <fieldset>
              <legend className="mb-2 text-sm font-semibold text-[#0F172A] dark:text-slate-100">Vai trò của bạn</legend>
              <div className="grid grid-cols-2 gap-3">
                {(['TEACHER', 'STUDENT'] as const).map(value => (
                  <label key={value} className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm font-medium text-[#0F172A] transition-colors dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100 has-checked:border-[#4F46E5] has-checked:bg-[#EEF2FF] dark:has-checked:border-[#6366F1] dark:has-checked:bg-[#1D2738]">
                    <input type="radio" name="role" value={value} checked={role === value} onChange={() => setRole(value)} className="accent-[#4F46E5] dark:accent-[#6366F1]" />
                    {value === 'TEACHER' ? 'Giáo viên' : 'Học sinh'}
                  </label>
                ))}
              </div>
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">Mỗi email chỉ đăng ký 1 vai trò Giáo viên hoặc Học sinh</p>
            </fieldset>
            <Input
              ref={fullNameRef}
              label="Họ và tên"
              name="fullName"
              autoComplete="name"
              value={fullName}
              error={fieldErrors.fullName}
              onChange={(e) => {
                setFullName(e.target.value);
                if (fieldErrors.fullName) setFieldErrors((prev) => ({ ...prev, fullName: undefined }));
              }}
            />
          </>}
          <Input
            ref={emailRef}
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            error={fieldErrors.email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
            }}
          />
          <PasswordInput
            ref={passwordRef}
            label="Mật khẩu"
            name="password"
            value={password}
            error={fieldErrors.password}
            hint={register ? 'Tối thiểu 8 ký tự.' : undefined}
            placeholder={register ? 'Ít nhất 8 ký tự' : undefined}
            autoComplete={register ? 'new-password' : 'current-password'}
            onChange={(e) => {
              const nextVal = e.target.value;
              setPassword(nextVal);
              setFieldErrors((prev) => ({
                ...prev,
                password: undefined,
                confirm: prev.confirm && nextVal === confirm ? undefined : prev.confirm,
              }));
            }}
          />
          {!register && <div className="text-right">
            <Link className="text-sm font-medium text-[#4F46E5] hover:underline dark:text-[#818CF8]" to="/forgot-password">Quên mật khẩu?</Link>
          </div>}
          {register && (
            <PasswordInput
              ref={confirmRef}
              label="Xác nhận mật khẩu"
              name="confirm"
              value={confirm}
              error={fieldErrors.confirm}
              autoComplete="new-password"
              onChange={(e) => {
                setConfirm(e.target.value);
                if (fieldErrors.confirm) setFieldErrors((prev) => ({ ...prev, confirm: undefined }));
              }}
            />
          )}
          <Button type="submit" loading={loading} disabled={isBusy} className="w-full">{register ? 'Tạo tài khoản' : 'Đăng nhập'}</Button>
        </form>
        {errorMsg && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-rose-500/40 dark:bg-rose-950/35 dark:text-rose-200"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="mt-3">
          <p className="mb-3 text-center text-xs text-slate-500 dark:text-slate-400">hoặc</p>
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
          <p className="mt-2 text-center text-[11px] text-[#64748B] dark:text-[#94A3B8]">
            Đăng nhập Google hỗ trợ địa chỉ @gmail.com và @googlemail.com.
          </p>
        </div>

        {!register && import.meta.env.DEV && (
          <section
            aria-label="Đăng nhập nhanh chế độ phát triển"
            className="mt-6 border-t border-[#E2E8F0] pt-5 dark:border-[#282E36]"
          >
            <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">Đăng nhập nhanh (Dev Mode)</p>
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

            <form onSubmit={onDevFormSubmit} noValidate className="mt-3 flex items-end gap-2">
              <div className="flex-1">
                <Input
                  ref={devEmailRef}
                  label="Email thử nghiệm"
                  type="email"
                  name="devEmail"
                  spellCheck={false}
                  autoComplete="email"
                  value={devEmail}
                  error={devEmailError}
                  onChange={(e) => {
                    setDevEmail(e.target.value);
                    if (devEmailError) setDevEmailError(undefined);
                  }}
                  placeholder="ten_ban@gmail.com…"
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
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#F8F9FC] px-4 py-10 text-[#0F172A] dark:bg-[#0B0F14] dark:text-[#F8FAFC]">
        <div className="w-full max-w-lg rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-sm sm:p-8 dark:border-[#282E36] dark:bg-[#131A24]">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#4F46E5] text-white dark:bg-[#6366F1]">
              <GraduationCap className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">Chọn vai trò của bạn</h1>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Hoàn tất đăng ký tài khoản SmartClass lần đầu với Google
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-sm dark:border-[#282E36] dark:bg-[#151C27]">
            <p className="font-semibold text-[#0F172A] dark:text-slate-100">{pendingReg.fullName}</p>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">{pendingReg.email}</p>
          </div>

          <form className="mt-5 space-y-4" onSubmit={handleCompleteRole}>
            <fieldset disabled={completing}>
              <legend className="mb-2.5 text-sm font-semibold text-[#0F172A] dark:text-slate-100">
                Bạn sử dụng SmartClass với vai trò nào?
              </legend>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label
                  className={`flex cursor-pointer flex-col gap-2 rounded-xl border p-4 transition-colors ${
                    selectedRole === 'STUDENT'
                      ? 'border-[#4F46E5] bg-[#EEF2FF] ring-1 ring-[#4F46E5] dark:border-[#6366F1] dark:bg-[#1D2738] dark:ring-[#6366F1]'
                      : 'border-[#CBD5E1] bg-white hover:border-[#94A3B8] dark:border-[#282E36] dark:bg-[#151C27] dark:hover:border-[#475569]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-[#0F172A] dark:text-slate-100">
                      <BookOpen className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" aria-hidden="true" />
                      Học sinh
                    </span>
                    <input
                      type="radio"
                      name="googleRole"
                      value="STUDENT"
                      className="accent-[#4F46E5] dark:accent-[#6366F1]"
                      checked={selectedRole === 'STUDENT'}
                      onChange={() => {
                        setSelectedRole('STUDENT');
                        setRoleError(null);
                      }}
                    />
                  </div>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                    Tham gia lớp học, làm bài tập, kiểm tra.
                  </p>
                </label>

                <label
                  className={`flex cursor-pointer flex-col gap-2 rounded-xl border p-4 transition-colors ${
                    selectedRole === 'TEACHER'
                      ? 'border-[#4F46E5] bg-[#EEF2FF] ring-1 ring-[#4F46E5] dark:border-[#6366F1] dark:bg-[#1D2738] dark:ring-[#6366F1]'
                      : 'border-[#CBD5E1] bg-white hover:border-[#94A3B8] dark:border-[#282E36] dark:bg-[#151C27] dark:hover:border-[#475569]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-[#0F172A] dark:text-slate-100">
                      <Users className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" aria-hidden="true" />
                      Giáo viên
                    </span>
                    <input
                      type="radio"
                      name="googleRole"
                      value="TEACHER"
                      className="accent-[#4F46E5] dark:accent-[#6366F1]"
                      checked={selectedRole === 'TEACHER'}
                      onChange={() => {
                        setSelectedRole('TEACHER');
                        setRoleError(null);
                      }}
                    />
                  </div>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                    Tạo lớp học, quản lý học sinh, tạo bài tập và đề thi.
                  </p>
                </label>
              </div>
              <p className="mt-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
                Mỗi email chỉ gắn với 1 vai trò Học sinh hoặc Giáo viên.
              </p>
            </fieldset>

            {roleError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-rose-500/40 dark:bg-rose-950/35 dark:text-rose-200"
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
    <main className="flex min-h-screen items-center justify-center bg-[#F8F9FC] p-4 text-[#0F172A] dark:bg-[#0B0F14] dark:text-[#F8FAFC]">
      <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6 text-center dark:border-[#282E36] dark:bg-[#131A24]">
        {error ? (
          <>
            <h1 className="text-lg font-semibold text-[#B91C1C] dark:text-rose-400">Đăng nhập không thành công</h1>
            <p role="alert" className="mt-2 text-sm text-[#475569] dark:text-[#CBD5E1]">{error}</p>
            <Button className="mt-4" onClick={() => navigate('/login', { replace: true })}>
              Quay lại trang đăng nhập
            </Button>
          </>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-[#334155] dark:text-[#CBD5E1]">Đang xác thực tài khoản Google…</p>
            <Button variant="secondary" size="sm" onClick={handleCancelCallback}>
              Hủy và quay lại trang đăng nhập
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
