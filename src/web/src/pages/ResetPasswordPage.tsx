import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../components/ui/Primitives';
import { PasswordInput } from '../components/ui/PasswordInput';
import { apiFetch, isApiError } from '../lib/api-client';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { RecoveryLayout } from './RecoveryLayout';

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token')?.trim();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || busy) return;
    const data = new FormData(event.currentTarget);
    const newPassword = String(data.get('password'));
    if (newPassword.length < 8) return setError('Mật khẩu phải có ít nhất 8 ký tự.');
    if (newPassword !== data.get('confirm')) return setError('Mật khẩu xác nhận không khớp.');
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/v1/auth/reset-password', {
        method: 'POST', skipAuthRefresh: true, referrerPolicy: 'no-referrer',
        body: JSON.stringify({ token, newPassword }),
      });
      useAuthStore.getState().clearSession();
      useAuthStore.getState().setAccountLocked(false);
      useToastStore.getState().push({ tone: 'success', title: 'Đặt lại mật khẩu thành công. Hãy đăng nhập bằng mật khẩu mới.' });
      navigate('/login', { replace: true });
    } catch (err) {
      if (isApiError(err) && err.errorCode === 'INVALID_OR_EXPIRED_RESET_TOKEN') setInvalid(true);
      else setError(isApiError(err) ? err.message : 'Không thể đặt lại mật khẩu. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <RecoveryLayout title="Đặt lại mật khẩu">
      {!token || invalid ? <>
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">Liên kết không hợp lệ hoặc đã hết hạn.</p>
        <Link to="/forgot-password" className="block rounded-xl bg-[#4F46E5] p-3 text-center text-sm font-medium text-white hover:bg-[#4338CA] dark:bg-[#6366F1] dark:hover:bg-[#818CF8]">
          Yêu cầu liên kết mới
        </Link>
      </> : <form onSubmit={submit} className="space-y-4" noValidate>
        <PasswordInput label="Mật khẩu mới" name="password" hint="Tối thiểu 8 ký tự." placeholder="Ít nhất 8 ký tự" autoComplete="new-password" onChange={() => error && setError('')} />
        <PasswordInput label="Xác nhận mật khẩu mới" name="confirm" autoComplete="new-password" onChange={() => error && setError('')} />
        {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        <Button type="submit" className="w-full" loading={busy}>Đặt lại mật khẩu</Button>
      </form>}
    </RecoveryLayout>
  );
}
