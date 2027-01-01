import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Button, Input } from '../components/ui/Primitives';
import { apiFetch, isApiError } from '../lib/api-client';
import { RecoveryLayout } from './RecoveryLayout';

type Response = { message: string; devResetLink?: string };
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ForgotPasswordPage() {
  const [result, setResult] = useState<Response>();
  const [emailError, setEmailError] = useState<string | undefined>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const token = (() => {
    if (!result?.devResetLink) return null;
    try {
      return new URL(result.devResetLink, location.origin).searchParams.get('token');
    } catch {
      return null;
    }
  })();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
    if (!email) {
      setEmailError('Vui lòng nhập địa chỉ email.');
      emailRef.current?.focus();
      return;
    }
    if (!EMAIL_PATTERN.test(email)) {
      setEmailError('Địa chỉ email không đúng định dạng.');
      emailRef.current?.focus();
      return;
    }
    setEmailError(undefined);
    setBusy(true);
    setError('');
    try {
      setResult(await apiFetch<Response>('/api/v1/auth/forgot-password', {
        method: 'POST',
        skipAuthRefresh: true,
        timeoutMs: 15000,
        body: JSON.stringify({ email }),
      }));
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Không thể gửi yêu cầu. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <RecoveryLayout
      title={
        result
          ? token
            ? 'Liên kết đặt lại mật khẩu (Dev Mode)'
            : 'Đã tiếp nhận yêu cầu đặt lại mật khẩu'
          : 'Quên mật khẩu?'
      }
    >
      {result ? <>
        <p role="status" className="text-sm leading-6 text-slate-700 dark:text-slate-300">{result.message}</p>
        {token ? (
          <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm dark:border-amber-700/60 dark:bg-amber-950/40">
            <p className="font-semibold text-amber-900 dark:text-amber-200">Chế độ phát triển (Dev Mode)</p>
            <p className="text-xs leading-5 text-amber-800 dark:text-amber-300">
              SMTP chưa được cấu hình ở môi trường phát triển nên hệ thống không gửi email tới Gmail. Dùng nút dưới đây trong vòng 15 phút để đặt lại mật khẩu.
            </p>
            <Link className="inline-block rounded-lg bg-[#4F46E5] px-4 py-2 font-medium text-white hover:bg-[#4338CA] dark:bg-[#6366F1] dark:hover:bg-[#818CF8]"
              to={'/reset-password?token=' + encodeURIComponent(token)}>Đặt lại mật khẩu ngay</Link>
          </div>
        ) : (
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Nếu tài khoản đủ điều kiện, liên kết đặt lại mật khẩu sẽ có hiệu lực trong 15 phút. Hãy kiểm tra cả hộp thư đến và thư mục thư rác (Spam).
          </p>
        )}
        <button type="button" className="block text-sm font-medium text-[#4F46E5] hover:underline dark:text-[#818CF8]"
          onClick={() => setResult(undefined)}>Nhập email khác</button>
      </> : <form onSubmit={submit} className="space-y-4" noValidate>
        <p className="text-sm leading-6 text-slate-600 dark:text-slate-400">Nhập email đã đăng ký để nhận liên kết đặt lại mật khẩu.</p>
        <Input
          ref={emailRef}
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          error={emailError}
          onChange={() => {
            if (emailError) setEmailError(undefined);
            if (error) setError('');
          }}
        />
        {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        <Button type="submit" className="w-full" loading={busy}>Gửi yêu cầu đặt lại mật khẩu</Button>
      </form>}
    </RecoveryLayout>
  );
}
