import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BookOpen, GraduationCap, ShieldAlert, Sparkles } from 'lucide-react';
import { apiFetch, devLogin, isApiError } from '../lib/api-client';
import { createPkcePair } from '../lib/pkce';
import { useAuthStore, type AuthUser } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { Button, Input } from '../components/ui/Primitives';

const PKCE_EPHEMERAL_KEY = 'smartclass_pkce_txn';

export function LoginPage() {
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const { user, isAccountLocked } = useAuthStore();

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
        JSON.stringify({ state: start.state, codeVerifier }),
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

  const handleDevLogin = async (email: string, sysRole: 'USER' | 'ADMIN' = 'USER') => {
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
    const role = devEmail.trim().toLowerCase().startsWith('admin') ? 'ADMIN' : 'USER';
    void handleDevLogin(devEmail.trim(), role);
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

        <div className="mt-6 space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs text-[#334155]">
          <div className="flex items-start gap-2">
            <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
            <span>Quản lý lớp học, ngân hàng câu hỏi theo sơ đồ tiên quyết & thi trực tuyến an toàn.</span>
          </div>
          <div className="flex items-start gap-2">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#047857]" aria-hidden="true" />
            <span>Phân tích lỗ hổng kiến thức và gợi ý lộ trình ôn tập cá nhân hóa.</span>
          </div>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="mt-6">
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            onClick={handleGoogleLogin}
            loading={loading}
          >
            Đăng nhập với Google
          </Button>
          <p className="mt-2 text-center text-[11px] text-[#64748B]">
            Chỉ hỗ trợ tài khoản @gmail.com / @googlemail.com qua Google OAuth 2.0 PKCE.
          </p>
        </div>

        {import.meta.env.DEV && (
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
                onClick={() => handleDevLogin('teacher@gmail.com', 'USER')}
              >
                Giáo viên
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={loading}
                onClick={() => handleDevLogin('student1@gmail.com', 'USER')}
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

  useEffect(() => {
    const code = params.get('code');
    const state = params.get('state');
    const rawTxn = sessionStorage.getItem(PKCE_EPHEMERAL_KEY);
    sessionStorage.removeItem(PKCE_EPHEMERAL_KEY);

    if (!code || !state || !rawTxn) {
      setError('Thiếu tham số xác thực Google OAuth PKCE. Vui lòng thử đăng nhập lại.');
      return;
    }

    const parsed = JSON.parse(rawTxn) as { state: string; codeVerifier: string };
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
