import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  KeyRound,
  Moon,
  ShieldCheck,
  Sun,
  User,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { getAvatarInitials, resolveAvatarUrl } from '../lib/avatar';
import { formatRoleLabel } from '../lib/displayLabels';
import { validateAvatarFile } from '../lib/upload';
import { useAuthStore, type AuthUser } from '../stores/authStore';
import { useThemeStore } from '../stores/themeStore';
import { useToastStore } from '../stores/toastStore';
import { Button } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';
import { PasswordInput } from '../components/ui/PasswordInput';

function evaluatePasswordStrength(pwd: string): {
  score: number;
  label: string;
  barColor: string;
  textColor: string;
} {
  if (!pwd) {
    return { score: 0, label: '', barColor: 'bg-slate-200 dark:bg-slate-700', textColor: 'text-slate-500' };
  }
  let score = 0;
  if (pwd.length >= 8) score++;
  if (pwd.length >= 12) score++;
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score++;
  if (/\d/.test(pwd) && /[^A-Za-z0-9]/.test(pwd)) score++;
  else if (/\d/.test(pwd) || /[^A-Za-z0-9]/.test(pwd)) score = Math.max(score, 2);

  const clamped = Math.min(4, Math.max(1, score));
  if (clamped === 1) {
    return { score: 1, label: 'Yếu', barColor: 'bg-rose-500', textColor: 'text-rose-700 dark:text-rose-400' };
  }
  if (clamped === 2) {
    return { score: 2, label: 'Trung bình', barColor: 'bg-amber-500', textColor: 'text-amber-700 dark:text-amber-400' };
  }
  if (clamped === 3) {
    return { score: 3, label: 'Khá', barColor: 'bg-sky-600', textColor: 'text-sky-700 dark:text-sky-400' };
  }
  return { score: 4, label: 'Mạnh', barColor: 'bg-emerald-600', textColor: 'text-emerald-700 dark:text-emerald-400' };
}

function AvatarDisplay({
  src,
  name,
  email,
  sizeClass,
  textClass,
}: {
  src?: string | null;
  name?: string | null;
  email?: string | null;
  sizeClass: string;
  textClass: string;
}) {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = resolveAvatarUrl(src);

  useEffect(() => {
    setFailed(false);
  }, [resolvedSrc]);

  const showImg = Boolean(resolvedSrc) && !failed;
  const initials = getAvatarInitials(name, email);

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-indigo-600 via-blue-600 to-sky-500 font-bold text-white ring-2 ring-white dark:ring-slate-700 shadow-sm select-none ${sizeClass}`}
    >
      {showImg ? (
        <img
          src={resolvedSrc!}
          alt={`Ảnh đại diện của ${name || email || 'người dùng'}`}
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <span aria-hidden="true" className={textClass}>
          {initials}
        </span>
      )}
    </div>
  );
}

export function ProfilePage() {
  const { user, accessToken, setUser } = useAuthStore();
  const { theme, setTheme } = useThemeStore();
  const pushToast = useToastStore((s) => s.push);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fullNameInputRef = useRef<HTMLInputElement | null>(null);
  const currentPasswordRef = useRef<HTMLInputElement | null>(null);
  const newPasswordRef = useRef<HTMLInputElement | null>(null);
  const confirmPasswordRef = useRef<HTMLInputElement | null>(null);

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [fullNameError, setFullNameError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Change password modal state (hidden by default)
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPwd, setChangingPwd] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdFieldErrors, setPwdFieldErrors] = useState<{
    currentPassword?: string;
    newPassword?: string;
    confirmPassword?: string;
  }>({});

  useEffect(() => {
    setFullName(user?.fullName ?? '');
  }, [user?.id, user?.fullName]);

  useEffect(() => {
    if (!user || !accessToken) return;
    let active = true;

    const loadProfile = async () => {
      try {
        const me = await apiFetch<AuthUser>('/api/v1/users/me');
        if (active && me && typeof me === 'object' && me.id) {
          setUser(me);
        }
      } catch {
        // Keep current session data on transient refresh errors
      }
    };

    void loadProfile();
    return () => {
      active = false;
    };
  }, [user?.id, accessToken, setUser]);

  if (!user) return null;

  const hasPassword = user.hasPassword !== false;
  const hasGoogle = Boolean(user.hasGoogleLogin ?? user.hasGoogleLink);
  const authMethodsText =
    [hasPassword && 'Email và mật khẩu', hasGoogle && 'Google'].filter(Boolean).join(' hoặc ') ||
    'Đăng nhập nhanh (Dev)';
  const trimmedName = fullName.trim();
  const isDirty = trimmedName !== (user.fullName ?? '').trim();
  const hasAvatar = Boolean((user.avatarUrl ?? '').trim());

  const onResetProfile = () => {
    setFullName(user.fullName ?? '');
    setProfileError(null);
  };

  const triggerAvatarPicker = () => {
    if (uploadingAvatar || removingAvatar) return;
    fileInputRef.current?.click();
  };

  const onAvatarFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setAvatarError(null);
    const clientErr = validateAvatarFile(file);
    if (clientErr) {
      setAvatarError(clientErr);
      return;
    }

    setUploadingAvatar(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiFetch<Partial<AuthUser> & { avatarUrl?: string | null }>(
        '/api/v1/users/me/avatar',
        {
          method: 'POST',
          body: form,
        },
      );
      setUser({
        ...user,
        ...res,
        avatarUrl: res.avatarUrl ?? user.avatarUrl,
      });
      pushToast({ tone: 'success', title: 'Đã cập nhật ảnh đại diện' });
    } catch (err) {
      setAvatarError(
        isApiError(err) ? err.message : 'Không thể tải ảnh đại diện lên. Vui lòng thử lại.',
      );
    } finally {
      setUploadingAvatar(false);
    }
  };

  const onRemoveAvatar = async () => {
    if (!hasAvatar || removingAvatar || uploadingAvatar) return;
    setProfileError(null);
    setRemovingAvatar(true);
    try {
      const safeName =
        trimmedName.length >= 2 && trimmedName.length <= 100
          ? trimmedName
          : user.fullName;
      const updated = await apiFetch<AuthUser>('/api/v1/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: safeName,
          avatarUrl: null,
        }),
      });
      setUser(updated);
      pushToast({ tone: 'success', title: 'Đã xóa ảnh đại diện' });
    } catch (err) {
      setProfileError(isApiError(err) ? err.message : 'Không thể xóa ảnh đại diện.');
    } finally {
      setRemovingAvatar(false);
    }
  };

  const onSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);

    if (!trimmedName) {
      setFullNameError('Vui lòng nhập họ và tên.');
      fullNameInputRef.current?.focus();
      return;
    }
    if (trimmedName.length < 2 || trimmedName.length > 100) {
      setFullNameError('Họ và tên cần từ 2 đến 100 ký tự.');
      fullNameInputRef.current?.focus();
      return;
    }
    setFullNameError(null);

    setSaving(true);
    try {
      const updated = await apiFetch<AuthUser>('/api/v1/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: trimmedName,
          avatarUrl: user.avatarUrl ?? null,
        }),
      });
      setUser(updated);
      pushToast({ tone: 'success', title: 'Đã lưu hồ sơ' });
    } catch (err) {
      setProfileError(isApiError(err) ? err.message : 'Không thể cập nhật hồ sơ.');
    } finally {
      setSaving(false);
    }
  };

  const closePwdModal = () => {
    setPwdModalOpen(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPwdFieldErrors({});
    setPwdError(null);
  };

  const pwdStrength = evaluatePasswordStrength(newPassword);

  const onChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    const nextErrors: {
      currentPassword?: string;
      newPassword?: string;
      confirmPassword?: string;
    } = {};

    if (hasPassword && !currentPassword) {
      nextErrors.currentPassword = 'Vui lòng nhập mật khẩu hiện tại.';
    }
    if (!newPassword) {
      nextErrors.newPassword = 'Vui lòng nhập mật khẩu mới.';
    } else if (newPassword.length < 8) {
      nextErrors.newPassword = `Mật khẩu mới cần có ít nhất 8 ký tự (hiện tại ${newPassword.length} ký tự).`;
    } else if (hasPassword && newPassword === currentPassword) {
      nextErrors.newPassword = 'Mật khẩu mới phải khác mật khẩu hiện tại.';
    }
    if (!confirmPassword) {
      nextErrors.confirmPassword = 'Vui lòng xác nhận lại mật khẩu mới.';
    } else if (newPassword !== confirmPassword) {
      nextErrors.confirmPassword = 'Mật khẩu xác nhận không khớp.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setPwdFieldErrors(nextErrors);
      if (nextErrors.currentPassword) currentPasswordRef.current?.focus();
      else if (nextErrors.newPassword) newPasswordRef.current?.focus();
      else if (nextErrors.confirmPassword) confirmPasswordRef.current?.focus();
      return;
    }
    setPwdFieldErrors({});

    setChangingPwd(true);
    try {
      await apiFetch<{ message?: string }>('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      closePwdModal();
      pushToast({ tone: 'success', title: 'Đã đổi mật khẩu thành công' });
    } catch (err) {
      setPwdError(isApiError(err) ? err.message : 'Không thể đổi mật khẩu. Vui lòng thử lại.');
    } finally {
      setChangingPwd(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-10">
      {/* 3.1 Page Header (outside cards) */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
            Hồ sơ cá nhân
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Cập nhật thông tin tài khoản, giao diện hiển thị và bảo mật.
          </p>
        </div>

        <span className="inline-flex w-fit items-center rounded-full border border-slate-200/80 bg-white px-4 py-1.5 text-xs font-semibold text-indigo-700 shadow-xs dark:border-[#282E36] dark:bg-[#141A25] dark:text-indigo-300">
          {formatRoleLabel(user.sysRole)}
        </span>
      </header>

      {/* 3.2 Card 1: Display Theme */}
      <section className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5 dark:border-[#282E36] dark:bg-[#131A24]">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-600 dark:bg-[#FDE68A]/15 dark:text-[#F2CB89]">
            <Sun className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Giao diện hiển thị
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-300">
              Áp dụng chế độ Sáng hoặc Tối cho toàn bộ hệ thống
            </p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setTheme('light')}
            aria-pressed={theme === 'light'}
            className={`flex items-center gap-3.5 rounded-2xl border p-4 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              theme === 'light'
                ? 'border-indigo-500 bg-indigo-50/40 ring-1 ring-indigo-500/20 dark:bg-[#1D2738]'
                : 'border-slate-200/80 bg-slate-50/50 hover:border-slate-300 hover:bg-slate-50 dark:border-[#282E36] dark:bg-[#151C27] dark:hover:border-[#374151] dark:hover:bg-[#192130]'
            }`}
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-600 dark:bg-[#FDE68A]/15 dark:text-[#F2CB89]">
              <Sun className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Giao diện sáng
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tươi sáng, rõ nét ban ngày
              </p>
            </div>
            {theme === 'light' && (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
                <Check className="h-3 w-3" aria-hidden="true" />
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTheme('dark')}
            aria-pressed={theme === 'dark'}
            className={`flex items-center gap-3.5 rounded-2xl border p-4 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              theme === 'dark'
                ? 'border-[1.5px] border-indigo-500 bg-indigo-950/40 ring-1 ring-indigo-500/30 dark:bg-[#1D2738]'
                : 'border-slate-200/80 bg-slate-50/50 hover:border-slate-300 hover:bg-slate-50 dark:border-[#282E36] dark:bg-[#151C27] dark:hover:border-[#374151]'
            }`}
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600 dark:bg-[#2B335D] dark:text-[#A5B4FC]">
              <Moon className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Giao diện tối
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Dịu mắt khi học ban đêm
              </p>
            </div>
            {theme === 'dark' && (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-500 text-white">
                <Check className="h-3 w-3" aria-hidden="true" />
              </span>
            )}
          </button>
        </div>
      </section>

      {/* 3.3 Card 2: Account Information */}
      <form
        onSubmit={onSaveProfile}
        noValidate
        className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5 dark:border-[#282E36] dark:bg-[#131A24]"
      >
        <div className="mb-5 flex items-center gap-2.5 border-b border-slate-100 pb-4 dark:border-[#202733]">
          <User className="h-5 w-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Thông tin tài khoản
          </h2>
        </div>

        {/* Avatar upload block */}
        <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-100 bg-slate-50/60 px-5 py-4 dark:border-[#2D333D] dark:bg-[#151C27]">
          <AvatarDisplay
            src={user.avatarUrl}
            name={fullName || user.fullName}
            email={user.email}
            sizeClass="w-20 h-20"
            textClass="text-xl"
          />

          <div className="flex min-w-0 flex-col items-start gap-2.5">
            <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Ảnh đại diện
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
              className="hidden"
              aria-label="Tệp ảnh đại diện"
              onChange={onAvatarFileSelected}
            />

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={triggerAvatarPicker}
                disabled={uploadingAvatar || removingAvatar}
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-600/25 transition hover:bg-indigo-700 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
                <span>{uploadingAvatar ? 'Đang tải...' : 'Thay đổi ảnh'}</span>
              </button>

              {hasAvatar && (
                <button
                  type="button"
                  onClick={onRemoveAvatar}
                  disabled={removingAvatar || uploadingAvatar}
                  className="px-1.5 py-1 text-xs font-medium text-slate-500 transition-colors hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50 dark:text-slate-400 dark:hover:text-rose-400"
                >
                  {removingAvatar ? 'Đang xóa...' : 'Xóa ảnh'}
                </button>
              )}
            </div>

            {avatarError && (
              <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {avatarError}
              </p>
            )}
          </div>
        </div>

        {/* 2-column Name & Email */}
        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
          <div>
            <label
              htmlFor="profile-fullName"
              className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400"
            >
              TÊN HIỂN THỊ
            </label>
            <input
              ref={fullNameInputRef}
              id="profile-fullName"
              name="fullName"
              autoComplete="name"
              value={fullName}
              aria-invalid={Boolean(fullNameError)}
              aria-describedby={fullNameError ? 'profile-fullName-err' : undefined}
              onChange={(e) => {
                setFullName(e.target.value);
                if (fullNameError) setFullNameError(null);
              }}
              placeholder="Nguyễn Văn A…"
              className={`w-full rounded-xl border bg-slate-50/70 px-4 py-3 text-sm font-medium text-slate-900 placeholder:text-slate-400 transition focus:bg-white focus:outline-none focus:ring-2 dark:bg-[#121822] dark:text-[#E2E8F0] dark:focus:bg-[#121822] ${
                fullNameError
                  ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/20 dark:border-rose-500/80'
                  : 'border-slate-200/70 focus:border-indigo-500 focus:ring-indigo-500/15 dark:border-[#282E36] dark:focus:border-[#6366F1]'
              }`}
            />
            {fullNameError && (
              <p id="profile-fullName-err" role="alert" className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
                {fullNameError}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="profile-email"
              className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400"
            >
              EMAIL
            </label>
            <input
              id="profile-email"
              name="email"
              type="email"
              value={user.email}
              disabled
              readOnly
              className="w-full cursor-not-allowed rounded-xl border border-slate-200/50 bg-slate-50/70 px-4 py-3 text-sm font-medium text-slate-500 dark:border-[#282E36] dark:bg-[#121822] dark:text-slate-400"
            />
          </div>
        </div>

        {profileError && (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300"
          >
            {profileError}
          </p>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4 dark:border-[#202733]">
          <Button
            type="button"
            variant="secondary"
            disabled={!isDirty || saving}
            onClick={onResetProfile}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            loading={saving}
            disabled={!isDirty || saving}
          >
            Lưu thay đổi
          </Button>
        </div>
      </form>

      {/* 3.4 Card 3: Account Security (1-row summary; password form opens in Modal on demand) */}
      <section className="flex flex-col gap-4 rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5 sm:flex-row sm:items-center sm:justify-between dark:border-[#282E36] dark:bg-[#131A24]">
        {hasPassword ? (
          <>
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-[#1D2738] dark:text-indigo-300">
                <KeyRound className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Bảo mật tài khoản
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-300">
                  Thay đổi mật khẩu định kỳ để bảo vệ tài khoản của bạn.
                </p>
                <p className="mt-1 text-xs text-slate-400 dark:text-slate-400">
                  Phương thức đăng nhập: {authMethodsText}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setPwdModalOpen(true)}
              className="inline-flex shrink-0 items-center justify-center gap-2 self-start rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 py-2.5 text-sm font-semibold text-indigo-700 transition-colors hover:bg-indigo-100/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 sm:self-center dark:border-indigo-500/45 dark:bg-[#151C27] dark:text-indigo-300 dark:hover:bg-[#1D2738]"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>Đổi mật khẩu</span>
            </button>
          </>
        ) : (
          <div className="flex w-full items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-800/70 dark:bg-emerald-950/40">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                {hasGoogle
                  ? 'Tài khoản đang được bảo vệ bởi Google OAuth'
                  : 'Tài khoản đang sử dụng đăng nhập không mật khẩu'}
              </p>
              <p className="text-xs leading-relaxed text-emerald-800 dark:text-emerald-300/90">
                Bạn đăng nhập trực tiếp qua phiên xác thực an toàn nên không cần đặt hoặc thay đổi mật khẩu riêng tại đây.
              </p>
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                Phương thức đăng nhập: {authMethodsText}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Change Password Modal */}
      <Modal
        open={pwdModalOpen}
        onClose={closePwdModal}
        title="Đổi mật khẩu"
        maxWidth="max-w-md"
      >
        <form onSubmit={onChangePassword} noValidate className="space-y-4">
          {hasPassword && (
            <PasswordInput
              ref={currentPasswordRef}
              label="Mật khẩu hiện tại"
              name="currentPassword"
              autoComplete="current-password"
              value={currentPassword}
              error={pwdFieldErrors.currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                if (pwdFieldErrors.currentPassword) {
                  setPwdFieldErrors((prev) => ({ ...prev, currentPassword: undefined }));
                }
              }}
              placeholder="Nhập mật khẩu hiện tại"
            />
          )}

          <div className="space-y-2">
            <PasswordInput
              ref={newPasswordRef}
              label="Mật khẩu mới"
              name="newPassword"
              autoComplete="new-password"
              value={newPassword}
              error={pwdFieldErrors.newPassword}
              onChange={(e) => {
                const nextVal = e.target.value;
                setNewPassword(nextVal);
                setPwdFieldErrors((prev) => ({
                  ...prev,
                  newPassword: undefined,
                  confirmPassword: prev.confirmPassword && nextVal === confirmPassword ? undefined : prev.confirmPassword,
                }));
              }}
              placeholder="Tối thiểu 8 ký tự"
            />

            {newPassword && (
              <div className="space-y-1">
                <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                  {[1, 2, 3, 4].map((level) => (
                    <div
                      key={level}
                      className={`h-1.5 rounded-full transition-colors ${
                        level <= pwdStrength.score
                          ? pwdStrength.barColor
                          : 'bg-slate-200 dark:bg-slate-700'
                      }`}
                    />
                  ))}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Độ mạnh mật khẩu:{' '}
                  <span className={`font-semibold ${pwdStrength.textColor}`}>
                    {pwdStrength.label}
                  </span>
                </p>
              </div>
            )}
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Mật khẩu cần tối thiểu 8 ký tự và khác mật khẩu hiện tại.
            </p>
          </div>

          <PasswordInput
            ref={confirmPasswordRef}
            label="Xác nhận mật khẩu mới"
            name="confirmPassword"
            autoComplete="new-password"
            value={confirmPassword}
            error={pwdFieldErrors.confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              if (pwdFieldErrors.confirmPassword) {
                setPwdFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
              }
            }}
            placeholder="Nhập lại mật khẩu mới"
          />

          {pwdError && (
            <p
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300"
            >
              {pwdError}
            </p>
          )}

          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end dark:border-[#202733]">
            <Button type="button" variant="secondary" disabled={changingPwd} onClick={closePwdModal}>
              Hủy
            </Button>
            <Button type="submit" loading={changingPwd}>
              Cập nhật mật khẩu
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
