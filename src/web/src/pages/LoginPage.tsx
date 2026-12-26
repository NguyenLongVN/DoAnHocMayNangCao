import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { GraduationCap, ShieldAlert } from 'lucide-react';
import { apiFetch, devLogin, isApiError } from '../lib/api-client';
import { createPkcePair } from '../lib/pkce';
import { useAuthStore, type AuthUser } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { PasswordInput } from '../components/ui/PasswordInput';
import { Button, Input } from '../components/ui/Primitives';

const PKCE_EPHEMERAL_KEY = 'smartclass_pkce_txn';

export function LoginPage() {
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const { user, isAccountLocked } = useAuthStore();

  const [register, setRegister] = useState(false);
  const [role, setRole] = useState<'TEACHER' | 'STUDENT'>('STUDENT');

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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isAccountLocked) {
      navigate('/account-locked', { replace: true });
    } else if (user) {
      navigate('/classes', { replace: true });
    }
  }, [user, isAccountLocked, navigate]);

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setLoading(true);
    try {
      const { codeVerifier, codeChallenge } = await createPkcePair();
      const start = await apiFetch<{ state: string; codeChallenge: string; nonce: string }>(
        '/api/v1/auth/google/start',
        {
          method: 'POST',
          body: JSON.stringify({ codeChallenge }),
          skipAuthRefresh: true,
        },
      );

      // Ephemeral PKCE verifier (never stores tokens)
      sessionStorage.setItem(
        PKCE_EPHEMERAL_KEY,
        JSON.stringify({ state: start.state, codeVerifier, role: register ? role : 'STUDENT' }),
      );

      const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
      if (!clientId) {
        setErrorMsg(
          'Chưa cấu hình VITE_GOOGLE_CLIENT_ID. Trong môi trường phát triển, bạn có thể dùng Đăng nhập nhanh (Dev Mode) bên dưới.',
        );
        setLoading(false);
        return;
      }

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
      window.location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    } catch (err) {
      setErrorMsg(isApiError(err) ? err.message : 'Không thể khởi tạo đăng nhập Google.');
      setLoading(false);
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
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#1D4ED8] text-white">
            <GraduationCap className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[#0F172A] text-balance">SmartClass</h1>
            <p className="text-xs text-[#475569]">Lớp học trực tuyến & Lộ trình học cá nhân hóa</p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 border-b border-slate-200">
          {[false, true].map((mode) => (
            <button type="button" key={String(mode)} disabled={loading} aria-pressed={mode === register}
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
          <Button type="submit" loading={loading} className="w-full">{register ? 'Tạo tài khoản' : 'Đăng nhập'}</Button>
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
            loading={loading}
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
                disabled={loading}
                onClick={() => handleDevLogin('teacher@gmail.com', 'TEACHER')}
              >
                Giáo viên
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={loading}
                onClick={() => handleDevLogin('student1@gmail.com', 'STUDENT')}
              >
                Học sinh
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={loading}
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
              <Button type="submit" variant="secondary" loading={loading}>
                Vào ngay
              </Button>
            </form>
          </section>
        )}
      </div>
    </main>
  );
}

export function GoogleCallbackPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);
  const [error, setError] = useState<string | null>(null);

  // StrictMode replays effects; consume each PKCE transaction only once.
  const callbackStarted = React.useRef(false);
  useEffect(() => {
    if (callbackStarted.current) return;
    callbackStarted.current = true;
    const code = params.get('code');
    const state = params.get('state');
    const rawTxn = sessionStorage.getItem(PKCE_EPHEMERAL_KEY);
    sessionStorage.removeItem(PKCE_EPHEMERAL_KEY);

    if (!code || !state || !rawTxn) {
      setError('Chưa nhận được thông tin đăng nhập từ Google. Vui lòng thử đăng nhập lại.');
      return;
    }

    const parsed = JSON.parse(rawTxn) as { state: string; codeVerifier: string; role?: string };
    if (parsed.state !== state) {
      setError('Tham số state không khớp. Phiên đăng nhập đã bị hủy để bảo vệ tài khoản.');
      return;
    }

    apiFetch<{ accessToken: string; user: AuthUser }>('/api/v1/auth/google/callback', {
      method: 'POST',
      skipAuthRefresh: true,
      body: JSON.stringify({
        code,
        state,
        codeVerifier: parsed.codeVerifier,
        role: parsed.role,
        redirectUri: `${window.location.origin}/auth/google/callback`,
      }),
    })
      .then((res) => {
        setSession(res.accessToken, res.user);
        navigate('/classes', { replace: true });
      })
      .catch((err) => {
        setError(isApiError(err) ? err.message : 'Xác thực Google thất bại.');
      });
  }, [params, navigate, setSession]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F7F9FC] p-4">
      <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6 text-center">
        {error ? (
          <>
            <h1 className="text-lg font-semibold text-[#B91C1C]">Đăng nhập không thành công</h1>
            <p className="mt-2 text-sm text-[#475569]">{error}</p>
            <Button className="mt-4" onClick={() => navigate('/login', { replace: true })}>
              Quay lại trang đăng nhập
            </Button>
          </>
        ) : (
          <p className="text-sm text-[#334155]">Đang xác thực tài khoản Google…</p>
        )}
      </div>
    </main>
  );
}
