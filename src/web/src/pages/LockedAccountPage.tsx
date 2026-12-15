import { Lock } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { logout } from '../lib/api-client';
import { useAuthStore } from '../stores/authStore';
import { Button } from '../components/ui/Primitives';

export function LockedAccountPage() {
  const navigate = useNavigate();
  const setAccountLocked = useAuthStore((s) => s.setAccountLocked);

  const handleBack = async () => {
    await logout();
    setAccountLocked(false);
    navigate('/login', { replace: true });
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F7F9FC] p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#FECACA] bg-white p-6 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#FEF2F2] text-[#B91C1C]">
          <Lock className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-lg font-bold text-[#0F172A]">Tài khoản đã bị khóa</h1>
        <p className="mt-2 text-sm text-[#475569]">
          Quản trị viên đã tạm khóa tài khoản này. Toàn bộ phiên đăng nhập đã được thu hồi. Vui lòng liên hệ quản trị viên để được mở khóa.
        </p>
        <Button className="mt-5" variant="secondary" onClick={handleBack}>
          Quay về trang đăng nhập
        </Button>
      </div>
    </main>
  );
}
