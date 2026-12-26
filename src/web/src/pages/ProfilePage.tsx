import React, { useEffect, useMemo, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Calendar,
  CalendarDays,
  CheckCircle2,
  Clock,
  Compass,
  KeyRound,
  Lock,
  Mail,
  RotateCcw,
  Shield,
  ShieldCheck,
  Trash2,
  User,
  UserRound,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { getAvatarInitials } from '../lib/avatar';
import { formatRoleLabel, formatStatusLabel } from '../lib/displayLabels';
import { formatVietnamDateTime } from '../lib/vietnamTime';
import { useAuthStore, type AuthUser } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { Badge, Button, Skeleton } from '../components/ui/Primitives';
import { PasswordInput } from '../components/ui/PasswordInput';
import type { ClassItemDto } from '../components/layout/AppShell';

interface SubjectDto {
  id: string;
  code: string;
  name: string;
}

const AVATAR_PRESETS = [
  { url: '/avatars/indigo.svg', label: 'Xanh Indigo' },
  { url: '/avatars/sky.svg', label: 'Xanh Da trời' },
  { url: '/avatars/emerald.svg', label: 'Xanh Ngọc' },
  { url: '/avatars/amber.svg', label: 'Vàng Hổ phách' },
  { url: '/avatars/violet.svg', label: 'Tím Học thuật' },
];

function SmartLink({
  to,
  className,
  children,
}: {
  to: string;
  className?: string;
  children: React.ReactNode;
}) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return (
      <Link to={to} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a href={to} className={className}>
      {children}
    </a>
  );
}

function evaluatePasswordStrength(pwd: string): {
  score: number;
  label: string;
  barColor: string;
  textColor: string;
} {
  if (!pwd) {
    return { score: 0, label: '', barColor: 'bg-slate-200', textColor: 'text-slate-500' };
  }
  let score = 0;
  if (pwd.length >= 8) score++;
  if (pwd.length >= 12) score++;
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score++;
  if (/\d/.test(pwd) && /[^A-Za-z0-9]/.test(pwd)) score++;
  else if (/\d/.test(pwd) || /[^A-Za-z0-9]/.test(pwd)) score = Math.max(score, 2);

  const clamped = Math.min(4, Math.max(1, score));
  if (clamped === 1) {
    return { score: 1, label: 'Yếu', barColor: 'bg-rose-500', textColor: 'text-rose-700' };
  }
  if (clamped === 2) {
    return { score: 2, label: 'Trung bình', barColor: 'bg-amber-500', textColor: 'text-amber-700' };
  }
  if (clamped === 3) {
    return { score: 3, label: 'Khá', barColor: 'bg-sky-600', textColor: 'text-sky-700' };
  }
  return { score: 4, label: 'Mạnh', barColor: 'bg-emerald-600', textColor: 'text-emerald-700' };
}

function AvatarDisplay({
  src,
  name,
  email,
  sizeClass,
  textClass,
  className = '',
}: {
  src?: string | null;
  name?: string | null;
  email?: string | null;
  sizeClass: string;
  textClass: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const trimmed = (src ?? '').trim();

  useEffect(() => {
    setFailed(false);
  }, [trimmed]);

  const showImg = Boolean(trimmed) && !failed;
  const initials = getAvatarInitials(name, email);

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-indigo-600 via-blue-600 to-sky-500 font-bold text-white select-none ${sizeClass} ${className}`}
    >
      {showImg ? (
        <img
          src={trimmed}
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
  const pushToast = useToastStore((s) => s.push);

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPwd, setChangingPwd] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);

  // Quick summary data (loaded only when session token exists)
  const [classes, setClasses] = useState<ClassItemDto[]>([]);
  const [subjects, setSubjects] = useState<SubjectDto[]>([]);
  const [loadingClasses, setLoadingClasses] = useState(false);

  useEffect(() => {
    setFullName(user?.fullName ?? '');
    setAvatarUrl(user?.avatarUrl ?? '');
  }, [user?.id, user?.fullName, user?.avatarUrl]);

  useEffect(() => {
    if (!user || !accessToken) return;
    let active = true;

    const loadContext = async () => {
      setLoadingClasses(true);
      try {
        const [meRes, clsRes, subRes] = await Promise.allSettled([
          apiFetch<AuthUser>('/api/v1/users/me'),
          apiFetch<ClassItemDto[]>('/api/v1/classes'),
          apiFetch<SubjectDto[]>('/api/v1/subjects'),
        ]);
        if (!active) return;

        if (meRes.status === 'fulfilled' && meRes.value && typeof meRes.value === 'object' && meRes.value.id) {
          setUser(meRes.value);
        }
        if (clsRes.status === 'fulfilled' && Array.isArray(clsRes.value)) {
          setClasses(clsRes.value);
        }
        if (subRes.status === 'fulfilled' && Array.isArray(subRes.value)) {
          setSubjects(subRes.value);
        }
      } finally {
        if (active) setLoadingClasses(false);
      }
    };

    void loadContext();
    return () => {
      active = false;
    };
  }, [user?.id, accessToken, setUser]);

  const subjectMap = useMemo(
    () => new Map(subjects.map((s) => [s.id, s])),
    [subjects],
  );

  if (!user) return null;

  const hasPassword = Boolean(user.hasPassword);
  const hasGoogle = Boolean(user.hasGoogleLogin ?? user.hasGoogleLink);
  const authMethodsText =
    [hasPassword && 'Email và mật khẩu', hasGoogle && 'Google'].filter(Boolean).join(' hoặc ') ||
    'Đăng nhập nhanh (Dev)';

  const isDirty =
    fullName.trim() !== (user.fullName ?? '').trim() ||
    avatarUrl.trim() !== (user.avatarUrl ?? '').trim();

  const onResetProfile = () => {
    setFullName(user.fullName ?? '');
    setAvatarUrl(user.avatarUrl ?? '');
    setProfileError(null);
  };

  const onSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);

    const trimmedName = fullName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 100) {
      setProfileError('Họ và tên cần từ 2 đến 100 ký tự.');
      return;
    }

    setSaving(true);
    try {
      const updated = await apiFetch<AuthUser>('/api/v1/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: trimmedName,
          avatarUrl: avatarUrl.trim() || null,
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

  const pwdStrength = evaluatePasswordStrength(newPassword);

  const onChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);

    if (!currentPassword) {
      setPwdError('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (newPassword.length < 8) {
      setPwdError('Mật khẩu mới cần ít nhất 8 ký tự.');
      return;
    }
    if (newPassword === currentPassword) {
      setPwdError('Mật khẩu mới phải khác mật khẩu hiện tại.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError('Xác nhận mật khẩu mới không khớp.');
      return;
    }

    setChangingPwd(true);
    try {
      await apiFetch<{ message?: string }>('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      pushToast({ tone: 'success', title: 'Đã cập nhật mật khẩu' });
    } catch (err) {
      setPwdError(isApiError(err) ? err.message : 'Không thể đổi mật khẩu. Vui lòng thử lại.');
    } finally {
      setChangingPwd(false);
    }
  };

  const isEducator = user.sysRole === 'TEACHER' || user.sysRole === 'ADMIN';
  const relevantClasses = isEducator
    ? classes.filter((c) => c.ownerTeacherId === user.id)
    : classes.filter((c) => c.ownerTeacherId !== user.id);
  const activeTeachingCount = relevantClasses.filter((c) => c.status === 'ACTIVE').length;
  const previewClasses = relevantClasses.slice(0, 4);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* 1.1 Profile Hero Banner */}
      <section className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
        <div
          className="relative h-28 bg-gradient-to-r from-indigo-700 via-blue-700 to-sky-600"
          aria-hidden="true"
        >
          <div
            className="absolute inset-0 opacity-20"
            style={{
              backgroundImage:
                'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.7) 1px, transparent 0)',
              backgroundSize: '20px 20px',
            }}
          />
        </div>

        <div className="px-6 pb-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
              <div className="-mt-11 sm:-mt-12">
                <AvatarDisplay
                  src={avatarUrl || user.avatarUrl}
                  name={fullName || user.fullName}
                  email={user.email}
                  sizeClass="h-[88px] w-[88px] sm:h-24 sm:w-24 ring-4 ring-white shadow-md"
                  textClass="text-2xl sm:text-3xl tracking-tight"
                />
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
                    {user.fullName || 'Hồ sơ cá nhân'}
                  </h1>
                  <Badge tone={user.sysRole === 'ADMIN' ? 'info' : 'neutral'}>
                    {formatRoleLabel(user.sysRole)}
                  </Badge>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                      user.status === 'ACTIVE'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-rose-200 bg-rose-50 text-rose-700'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        user.status === 'ACTIVE' ? 'bg-emerald-500' : 'bg-rose-500'
                      }`}
                      aria-hidden="true"
                    />
                    {formatStatusLabel(user.status)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <Mail className="h-4 w-4 text-slate-400" aria-hidden="true" />
                    <span>{user.email}</span>
                  </span>

                  {(hasPassword || hasGoogle) && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                      Phương thức đăng nhập · {authMethodsText}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Two-Column Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* 1.2 Left Column (7 cols): Personal Info + Security */}
        <div className="space-y-6 lg:col-span-7">
          {/* Card 1: Personal Info */}
          <form
            onSubmit={onSaveProfile}
            className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-5"
          >
            <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
                <UserRound className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">Thông tin cá nhân</h2>
                <p className="text-xs text-slate-500">
                  Cập nhật tên hiển thị và ảnh đại diện xuất hiện trong lớp học.
                </p>
              </div>
            </div>

            <div className="space-y-4">
              {/* Full Name */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="profile-fullName" className="text-sm font-medium text-slate-900">
                  Họ và tên
                </label>
                <div className="relative">
                  <User
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="profile-fullName"
                    name="fullName"
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Nguyễn Văn A…"
                    required
                    minLength={2}
                    maxLength={100}
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3 text-sm text-slate-900 placeholder:text-slate-400 transition-colors hover:border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                  />
                </div>
              </div>

              {/* Email (locked) */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="profile-email" className="text-sm font-medium text-slate-900">
                  Email đăng nhập
                </label>
                <div className="relative">
                  <Lock
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="profile-email"
                    name="email"
                    type="email"
                    value={user.email}
                    disabled
                    readOnly
                    className="h-10 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-50 pl-10 pr-3 text-sm text-slate-500"
                  />
                </div>
                <p className="text-xs text-slate-500">
                  Email dùng để định danh tài khoản và không thể thay đổi.
                </p>
              </div>

              {/* Avatar URL + Live Preview + Presets */}
              <div className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  <AvatarDisplay
                    src={avatarUrl}
                    name={fullName || user.fullName}
                    email={user.email}
                    sizeClass="h-16 w-16 ring-2 ring-white shadow-sm"
                    textClass="text-lg"
                  />

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <label htmlFor="profile-avatarUrl" className="text-sm font-medium text-slate-900">
                      Ảnh đại diện (URL)
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="profile-avatarUrl"
                        name="avatarUrl"
                        type="url"
                        value={avatarUrl}
                        onChange={(e) => setAvatarUrl(e.target.value)}
                        placeholder="https://…"
                        className="h-10 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 transition-colors hover:border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                      />
                      {avatarUrl.trim() && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="md"
                          onClick={() => setAvatarUrl('')}
                          aria-label="Xóa ảnh"
                        >
                          <Trash2 className="h-4 w-4 text-slate-500" aria-hidden="true" />
                          <span>Xóa ảnh</span>
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-xs font-medium text-slate-600">Ảnh mẫu nhanh:</span>
                  {AVATAR_PRESETS.map((preset) => {
                    const selected = avatarUrl.trim() === preset.url;
                    return (
                      <button
                        key={preset.url}
                        type="button"
                        onClick={() => setAvatarUrl(preset.url)}
                        aria-label={`Chọn ảnh đại diện mẫu ${preset.label}`}
                        aria-pressed={selected}
                        className={`h-8 w-8 overflow-hidden rounded-full transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                          selected
                            ? 'ring-2 ring-[#1D4ED8] ring-offset-2'
                            : 'ring-1 ring-slate-300 opacity-85 hover:opacity-100'
                        }`}
                      >
                        <img src={preset.url} alt="" className="h-full w-full object-cover" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {profileError && (
              <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
                {profileError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <div className="text-xs">
                {isDirty ? (
                  <span className="font-medium text-amber-700">Có thay đổi chưa lưu</span>
                ) : (
                  <span className="text-slate-400">Thông tin đã đồng bộ</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!isDirty || saving}
                  onClick={onResetProfile}
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>Hủy thay đổi</span>
                </Button>
                <Button type="submit" loading={saving} disabled={!isDirty}>
                  Lưu thay đổi
                </Button>
              </div>
            </div>
          </form>

          {/* Card 2: Security & Change Password */}
          <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-5">
            <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#1D4ED8]">
                <KeyRound className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">Bảo mật & Mật khẩu</h2>
                <p className="text-xs text-slate-500">
                  Quản lý mật khẩu đăng nhập và bảo vệ tài khoản học tập của bạn.
                </p>
              </div>
            </div>

            {hasPassword ? (
              <form onSubmit={onChangePassword} className="space-y-4">
                <PasswordInput
                  label="Mật khẩu hiện tại"
                  name="currentPassword"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Nhập mật khẩu hiện tại"
                  required
                />

                <div className="space-y-2">
                  <PasswordInput
                    label="Mật khẩu mới"
                    name="newPassword"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Tối thiểu 8 ký tự"
                    required
                    minLength={8}
                  />

                  {newPassword && (
                    <div className="space-y-1">
                      <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                        {[1, 2, 3, 4].map((level) => (
                          <div
                            key={level}
                            className={`h-1.5 rounded-full transition-colors ${
                              level <= pwdStrength.score ? pwdStrength.barColor : 'bg-slate-200'
                            }`}
                          />
                        ))}
                      </div>
                      <p className="text-xs text-slate-500">
                        Độ mạnh mật khẩu:{' '}
                        <span className={`font-semibold ${pwdStrength.textColor}`}>
                          {pwdStrength.label}
                        </span>
                      </p>
                    </div>
                  )}
                  <p className="text-xs text-slate-500">
                    Mật khẩu cần tối thiểu 8 ký tự và khác mật khẩu hiện tại.
                  </p>
                </div>

                <PasswordInput
                  label="Xác nhận mật khẩu mới"
                  name="confirmPassword"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Nhập lại mật khẩu mới"
                  required
                />

                {pwdError && (
                  <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
                    {pwdError}
                  </p>
                )}

                <div className="flex justify-end border-t border-slate-100 pt-4">
                  <Button type="submit" loading={changingPwd}>
                    Cập nhật mật khẩu
                  </Button>
                </div>
              </form>
            ) : (
              <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-emerald-900">
                    {hasGoogle
                      ? 'Tài khoản đang được bảo vệ bởi Google OAuth'
                      : 'Tài khoản đang sử dụng đăng nhập không mật khẩu'}
                  </p>
                  <p className="text-xs leading-relaxed text-emerald-800">
                    Bạn đăng nhập trực tiếp qua phiên xác thực an toàn nên không cần đặt hoặc thay đổi mật khẩu riêng tại đây.
                  </p>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* 1.3 Right Column (5 cols): Account Details + Classes Summary */}
        <div className="space-y-6 lg:col-span-5">
          {/* Card 3: Account Details */}
          <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-4">
            <h2 className="text-base font-bold text-slate-900">Chi tiết tài khoản</h2>

            <dl className="divide-y divide-slate-100 text-sm">
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="flex items-center gap-2 text-slate-500">
                  <Shield className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  <span>Vai trò hệ thống</span>
                </dt>
                <dd className="font-semibold text-slate-900">{formatRoleLabel(user.sysRole)}</dd>
              </div>

              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="flex items-center gap-2 text-slate-500">
                  <KeyRound className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  <span>Phương thức xác thực</span>
                </dt>
                <dd className="text-right font-medium text-slate-900">{authMethodsText}</dd>
              </div>

              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="flex items-center gap-2 text-slate-500">
                  <CheckCircle2 className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  <span>Trạng thái tài khoản</span>
                </dt>
                <dd className="font-medium text-slate-900">{formatStatusLabel(user.status)}</dd>
              </div>

              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="flex items-center gap-2 text-slate-500">
                  <Clock className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  <span>Lần đăng nhập gần nhất</span>
                </dt>
                <dd className="font-mono-num text-right text-xs font-medium text-slate-700">
                  {formatVietnamDateTime(user.lastLoginAt)}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="flex items-center gap-2 text-slate-500">
                  <Calendar className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  <span>Ngày tham gia</span>
                </dt>
                <dd className="font-mono-num text-right text-xs font-medium text-slate-700">
                  {formatVietnamDateTime(user.createdAt)}
                </dd>
              </div>
            </dl>
          </section>

          {/* Card 4: My Classes Quick Summary */}
          <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                <h2 className="text-base font-bold text-slate-900">Lớp học của tôi</h2>
              </div>
              <Badge tone="info">
                {user.sysRole === 'TEACHER'
                  ? `${activeTeachingCount}/5 lớp đang dạy`
                  : isEducator
                    ? `${relevantClasses.length} lớp đang dạy`
                    : `${relevantClasses.length} lớp đang học`}
              </Badge>
            </div>

            {loadingClasses ? (
              <div className="space-y-2">
                <Skeleton className="h-11 w-full rounded-xl" />
                <Skeleton className="h-11 w-full rounded-xl" />
              </div>
            ) : previewClasses.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-center text-xs text-slate-500">
                {isEducator
                  ? 'Bạn chưa tạo lớp học nào.'
                  : 'Bạn chưa tham gia lớp học nào.'}
              </p>
            ) : (
              <ul className="space-y-2">
                {previewClasses.map((cls) => {
                  const subj = subjectMap.get(cls.subjectId);
                  return (
                    <li key={cls.id}>
                      <SmartLink
                        to={`/classes/${cls.id}`}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-sm transition-colors hover:border-blue-200 hover:bg-blue-50/50"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-slate-900">{cls.name}</p>
                        </div>
                        {subj && <Badge tone="neutral">{subj.name}</Badge>}
                      </SmartLink>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="space-y-2 border-t border-slate-100 pt-3">
              {user.sysRole === 'STUDENT' && (
                <div className="grid grid-cols-2 gap-2">
                  <SmartLink
                    to="/my-learning-paths"
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Compass className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                    <span>Lộ trình học tập</span>
                  </SmartLink>
                  <SmartLink
                    to="/my-schedule"
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <CalendarDays className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                    <span>Lịch học</span>
                  </SmartLink>
                </div>
              )}

              <SmartLink
                to="/classes"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold text-[#1D4ED8] hover:underline"
              >
                <span>Xem tất cả lớp học</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </SmartLink>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
