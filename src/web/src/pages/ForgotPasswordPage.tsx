import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Button, Input } from '../components/ui/Primitives';
import { apiFetch, isApiError } from '../lib/api-client';
import { RecoveryLayout } from './RecoveryLayout';

type Response = { message: string; devResetLink?: string };

export function ForgotPasswordPage() {
  const [result, setResult] = useState<Response>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const token = import.meta.env.DEV && result?.devResetLink
    ? new URL(result.devResetLink, location.origin).searchParams.get('token') : null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const email = String(new FormData(event.currentTarget).get('email')).trim();
    setBusy(true);
    setError('');
    try {
      setResult(await apiFetch<Response>('/api/v1/auth/forgot-password', {
        method: 'POST', skipAuthRefresh: true, body: JSON.stringify({ email }),
      }));
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Không thể gửi yêu cầu. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <RecoveryLayout title={result ? 'Kiểm tra email của bạn' : 'Quên mật khẩu?'}>
      {result ? <>
        <p role="status" className="text-sm leading-6 text-slate-700">{result.message}</p>
        <p className="text-sm text-slate-600">Liên kết có hiệu lực trong 15 phút. Hãy kiểm tra cả thư mục thư rác.</p>
        {token && <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm">
          <p className="font-semibold text-amber-900">Chế độ phát triển (Dev Mode)</p>
          <Link className="inline-block rounded-lg bg-blue-700 px-4 py-2 font-medium text-white hover:bg-blue-800"
            to={'/reset-password?token=' + encodeURIComponent(token)}>Đặt lại mật khẩu ngay</Link>
        </div>}
        <button type="button" className="block text-sm font-medium text-blue-700 hover:underline"
          onClick={() => setResult(undefined)}>Nhập email khác</button>
      </> : <form onSubmit={submit} className="space-y-4">
        <p className="text-sm leading-6 text-slate-600">Nhập email đã đăng ký để nhận liên kết đặt lại mật khẩu.</p>
        <Input label="Email" name="email" type="email" autoComplete="email" required />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <Button type="submit" className="w-full" loading={busy}>Gửi yêu cầu đặt lại mật khẩu</Button>
      </form>}
    </RecoveryLayout>
  );
}
