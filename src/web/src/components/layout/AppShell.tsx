import React, { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  Database,
  GraduationCap,
  LogOut,
  Menu,
  Shield,
  User,
  X,
} from 'lucide-react';
import { apiFetch, logout } from '../../lib/api-client';
import { useAuthStore } from '../../stores/authStore';
import { NotificationBell } from './NotificationBell';

export interface ClassItemDto {
  id: string;
  subjectId: string;
  ownerTeacherId: string;
  joinCode: string;
  joinCodeExpiresAt: string;
  name: string;
  description?: string | null;
  status: string;
  settings: string;
  rowVersion: number;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const classesQuery = useQuery({
    queryKey: ['classes', 'mine'],
    queryFn: () => apiFetch<ClassItemDto[]>('/api/v1/classes'),
    enabled: Boolean(user),
  });

  const allClasses = classesQuery.data ?? [];
  const teachingClasses = allClasses.filter((c) => c.ownerTeacherId === user?.id);
  const activeTeachingClasses = teachingClasses.filter((c) => c.status === 'ACTIVE');
  const learningClasses = allClasses.filter((c) => c.ownerTeacherId !== user?.id);
  const canAccessQuestionBank = user?.sysRole === 'ADMIN' || activeTeachingClasses.length > 0;

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const navContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <Link
          to="/classes"
          className="flex items-center gap-2.5 rounded-lg px-2 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1D4ED8] text-white">
            <GraduationCap className="h-5 w-5" aria-hidden="true" />
          </div>
          <span className="text-base font-bold text-[#0F172A]">SmartClass</span>
        </Link>

        <nav aria-label="Điều hướng chính" className="space-y-5">
          <div className="space-y-1">
            <NavLink
              to="/classes"
              end
              onClick={() => setMobileNavOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                  isActive ? 'bg-[#EFF6FF] text-[#1D4ED8]' : 'text-[#334155] hover:bg-[#F1F5F9]'
                }`
              }
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />
              <span>Tất cả lớp học</span>
            </NavLink>

            {canAccessQuestionBank && (
              <NavLink
                to="/question-bank"
                onClick={() => setMobileNavOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                    isActive ? 'bg-[#EFF6FF] text-[#1D4ED8]' : 'text-[#334155] hover:bg-[#F1F5F9]'
                  }`
                }
              >
                <Database className="h-4 w-4" aria-hidden="true" />
                <span>Ngân hàng câu hỏi</span>
              </NavLink>
            )}

            {user?.sysRole === 'ADMIN' && (
              <NavLink
                to="/admin"
                onClick={() => setMobileNavOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                    isActive ? 'bg-[#EFF6FF] text-[#1D4ED8]' : 'text-[#334155] hover:bg-[#F1F5F9]'
                  }`
                }
              >
                <Shield className="h-4 w-4" aria-hidden="true" />
                <span>Quản trị hệ thống</span>
              </NavLink>
            )}
          </div>

          <div>
            <p className="px-3 text-xs font-semibold text-[#64748B]">Lớp tôi dạy ({teachingClasses.length})</p>
            <div className="mt-1.5 space-y-1">
              {teachingClasses.length === 0 ? (
                <p className="px-3 py-1 text-xs text-[#475569]">Chưa tạo lớp nào</p>
              ) : (
                teachingClasses.map((c) => (
                  <NavLink
                    key={c.id}
                    to={`/classes/${c.id}`}
                    onClick={() => setMobileNavOpen(false)}
                    className={({ isActive }) =>
                      `block truncate rounded-lg px-3 py-1.5 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                        isActive ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8]' : 'text-[#334155] hover:bg-[#F1F5F9]'
                      }`
                    }
                  >
                    {c.name}
                  </NavLink>
                ))
              )}
            </div>
          </div>

          <div>
            <p className="px-3 text-xs font-semibold text-[#64748B]">Lớp tôi học ({learningClasses.length})</p>
            <div className="mt-1.5 space-y-1">
              {learningClasses.length === 0 ? (
                <p className="px-3 py-1 text-xs text-[#475569]">Chưa tham gia lớp nào</p>
              ) : (
                learningClasses.map((c) => (
                  <NavLink
                    key={c.id}
                    to={`/classes/${c.id}`}
                    onClick={() => setMobileNavOpen(false)}
                    className={({ isActive }) =>
                      `block truncate rounded-lg px-3 py-1.5 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                        isActive ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8]' : 'text-[#334155] hover:bg-[#F1F5F9]'
                      }`
                    }
                  >
                    {c.name}
                  </NavLink>
                ))
              )}
            </div>
          </div>
        </nav>
      </div>

      <div className="border-t border-[#E2E8F0] pt-3 space-y-1">
        <NavLink
          to="/profile"
          onClick={() => setMobileNavOpen(false)}
          className={({ isActive }) =>
            `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
              isActive ? 'bg-[#EFF6FF] text-[#1D4ED8]' : 'text-[#334155] hover:bg-[#F1F5F9]'
            }`
          }
        >
          <User className="h-4 w-4" aria-hidden="true" />
          <span className="truncate">{user?.fullName ?? 'Hồ sơ'}</span>
        </NavLink>

        <button
          type="button"
          onClick={handleLogout}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-[#B91C1C] hover:bg-[#FEF2F2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          <span>Đăng xuất</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F7F9FC]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[#1D4ED8] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Bỏ qua tới nội dung chính
      </a>

      <aside className="hidden w-64 shrink-0 border-r border-[#E2E8F0] bg-white lg:block">
        {navContent}
      </aside>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden overscroll-contain" role="dialog" aria-modal="true" aria-label="Menu điều hướng">
          <div className="fixed inset-0 bg-[#0F172A]/40" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 h-full w-72 bg-white shadow-xl">
            <div className="flex justify-end p-2">
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Đóng menu"
                className="rounded-lg p-2 text-[#475569] hover:bg-[#F1F5F9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            {navContent}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[#E2E8F0] bg-white/95 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Mở menu điều hướng"
              className="rounded-lg p-2 text-[#334155] hover:bg-[#F1F5F9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="text-sm font-medium text-[#475569] truncate">
              {user?.email}
            </span>
          </div>
          <NotificationBell />
        </header>

        <main id="main-content" className="min-w-0 flex-1 p-4 sm:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
