import { formatRoleLabel, formatStatusLabel } from '../lib/displayLabels';
import React, { useState } from 'react';
import { apiFetch, isApiError } from '../lib/api-client';
import { useAuthStore, type AuthUser } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { Badge, Button, Input } from '../components/ui/Primitives';

export function ProfilePage() {
  const { user, setUser } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user) return null;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const updated = await apiFetch<AuthUser>('/api/v1/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: fullName.trim(),
          avatarUrl: avatarUrl.trim() || null,
        }),
      });
      setUser(updated);
      pushToast({ tone: 'success', title: 'Đã lưu hồ sơ' });
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Không thể cập nhật hồ sơ.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#0F172A]">Hồ sơ cá nhân</h1>
        <p className="mt-1 text-sm text-[#475569]">
          Thông tin email Gmail gắn với Google OAuth không thể thay đổi trong phiên bản hiện tại.
        </p>
      </div>

      <form
        onSubmit={onSubmit}
        className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-6"
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-[#E2E8F0] pb-4">
          <span className="text-sm font-medium text-[#334155]">Vai trò hệ thống:</span>
          <Badge tone={user.sysRole === 'ADMIN' ? 'info' : 'neutral'}>{formatRoleLabel(user.sysRole)}</Badge>
          <Badge tone={user.status === 'ACTIVE' ? 'success' : 'danger'}>{formatStatusLabel(user.status)}</Badge>
        </div>

        <Input
          label="Email Gmail"
          type="email"
          name="email"
          value={user.email}
          disabled
          readOnly
          hint="Email định danh theo tài khoản Google và bị khóa chỉnh sửa."
        />

        <Input
          label="Họ và tên"
          name="fullName"
          autoComplete="name"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          placeholder="Nguyễn Văn A…"
          required
        />

        <Input
          label="Ảnh đại diện (URL)"
          type="url"
          name="avatarUrl"
          value={avatarUrl}
          onChange={(e) => setAvatarUrl(e.target.value)}
          placeholder="https://…"
        />

        {error && (
          <p role="alert" className="text-sm font-medium text-[#B91C1C]">
            {error}
          </p>
        )}

        <div className="flex justify-end">
          <Button type="submit" loading={saving}>
            Lưu thay đổi
          </Button>
        </div>
      </form>
    </div>
  );
}
