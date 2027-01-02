import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Compass,
  Database,
  GraduationCap,
  HelpCircle,
  LogOut,
  Menu,
  Shield,
  X,
} from 'lucide-react';
import { apiFetch, logout } from '../../lib/api-client';
import { getAvatarInitials, resolveAvatarUrl } from '../../lib/avatar';
import { useAuthStore } from '../../stores/authStore';
import { NotificationBell } from './NotificationBell';
import { TeacherGuideSystem } from '../onboarding/TeacherGuideSystem';

export interface ClassItemDto {
  id: string;
  subjectId: string;
  subjectName?: string | null;
  subjectCode?: string | null;
  ownerTeacherId: string;
  ownerTeacherName?: string | null;
  ownerTeacherEmail?: string | null;
  joinCode: string;
  joinCodeExpiresAt?: string | null;
  name: string;
  description?: string | null;
  status: string;
  settings: string;
  maxActiveClasses?: number;
  studentCount?: number;
  membershipStatus?: 'ACTIVE' | 'PENDING' | null;
  requestedAt?: string | null;
  rowVersion: number;
}

function getRoleLabel(role?: string | null) {
  if (role === 'ADMIN') return 'Quản trị viên';
  if (role === 'TEACHER') return 'Giáo viên';
  return 'Học sinh';
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const location = useLocation();
  const menuTrigger = React.useRef<HTMLButtonElement>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [guideOpenReq, setGuideOpenReq] = useState(0);
  const resolvedAvatarUrl = resolveAvatarUrl(user?.avatarUrl);

  useEffect(() => {
    setAvatarFailed(false);
  }, [resolvedAvatarUrl]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
        menuTrigger.current?.focus();
      }
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [mobileNavOpen]);

  const isExamsAreaActive =
    location.pathname === '/exams' ||
    location.pathname.startsWith('/quizzes/') ||
    /^\/classes\/[^/]+\/(quizzes|exams)\/new$/.test(location.pathname) ||
    /^\/exams\/[^/]+\/manage$/.test(location.pathname);

  const isAdmin = user?.sysRole === 'ADMIN';
  const classesQuery = useQuery({
    queryKey: ['classes', isAdmin ? 'owned' : 'mine'],
    queryFn: () =>
      apiFetch<ClassItemDto[]>(
        isAdmin ? '/api/v1/classes?ownedOnly=true' : '/api/v1/classes',
      ),
    enabled: Boolean(user),
  });

  const allClasses = (classesQuery.data ?? []).filter(c => c.membershipStatus !== 'PENDING');
  const teachingClasses = allClasses.filter((c) => c.ownerTeacherId === user?.id);
  const learningClasses = allClasses.filter((c) => c.ownerTeacherId !== user?.id);
  const canAccessQuestionBank = isAdmin || user?.sysRole === 'TEACHER';

  const queryClient = useQueryClient();
  const handleLogout = async () => {
    try {
      await logout();
    } catch {
      // Session is cleared in logout()'s finally block; always return to LandingPage.
    } finally {
      queryClient.clear();
      navigate('/', { replace: true });
    }
  };

  const renderNavContent = (compact: boolean) => (
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${compact ? 'p-2.5' : 'p-3.5'}`}>
      <div className={`shrink-0 pb-4 ${compact ? 'flex justify-center' : ''}`}>
        <Link
          to="/classes"
          title="SmartClass"
          className={`flex items-center gap-2.5 rounded-xl px-1.5 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${compact ? 'justify-center' : ''}`}
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
            <GraduationCap className="h-5 w-5" aria-hidden="true" />
          </div>
          {!compact && (
            <div className="min-w-0">
              <span className="block text-base font-bold tracking-tight text-slate-900 dark:text-white">SmartClass</span>
            </div>
          )}
        </Link>
      </div>

      <nav aria-label="Điều hướng chính" className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-0.5">
          <div className="space-y-1">
            <NavLink
              to="/classes"
              end
              title={user?.sysRole === 'STUDENT' ? 'Lớp học của tôi' : 'Tất cả lớp học'}
              onClick={() => setMobileNavOpen(false)}
              className={({ isActive }) =>
                `flex items-center ${compact ? 'justify-center px-2 py-2.5' : 'gap-2 px-2 py-2'} rounded-xl text-sm transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  isActive
                    ? 'bg-indigo-50/90 text-indigo-700 font-semibold shadow-2xs border border-indigo-100 dark:bg-[#151C27] dark:text-indigo-300 dark:border-indigo-500/45'
                    : 'text-slate-600 border border-transparent hover:bg-slate-50 hover:text-slate-900 font-medium dark:text-slate-300 dark:hover:bg-[#151C27] dark:hover:text-white'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {!compact && <span className="min-w-0 [overflow-wrap:anywhere]">{user?.sysRole === 'STUDENT' ? 'Lớp học của tôi' : 'Tất cả lớp học'}</span>}
                  {!compact && isActive && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-600" aria-hidden="true" />}
                </>
              )}
            </NavLink>

            {user?.sysRole === 'STUDENT' && (
              <>
                <NavLink
                  to="/my-learning-paths"
                  title="Lộ trình học tập"
                  onClick={() => setMobileNavOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center ${compact ? 'justify-center px-2 py-2.5' : 'gap-2 px-2 py-2'} rounded-xl text-sm transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isActive
                        ? 'bg-indigo-50/90 text-indigo-700 font-semibold shadow-2xs border border-indigo-100 dark:bg-[#151C27] dark:text-indigo-300 dark:border-indigo-500/45'
                        : 'text-slate-600 border border-transparent hover:bg-slate-50 hover:text-slate-900 font-medium dark:text-slate-300 dark:hover:bg-[#151C27] dark:hover:text-white'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Compass className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {!compact && <span className="min-w-0 [overflow-wrap:anywhere]">Lộ trình học tập</span>}
                      {!compact && isActive && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-600" aria-hidden="true" />}
                    </>
                  )}
                </NavLink>

                <NavLink
                  to="/my-schedule"
                  title="Lịch học & Kiểm tra"
                  onClick={() => setMobileNavOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center ${compact ? 'justify-center px-2 py-2.5' : 'gap-2 px-2 py-2'} rounded-xl text-sm transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isActive
                        ? 'bg-indigo-50/90 text-indigo-700 font-semibold shadow-2xs border border-indigo-100 dark:bg-[#151C27] dark:text-indigo-300 dark:border-indigo-500/45'
                        : 'text-slate-600 border border-transparent hover:bg-slate-50 hover:text-slate-900 font-medium dark:text-slate-300 dark:hover:bg-[#151C27] dark:hover:text-white'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <CalendarDays className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {!compact && <span className="min-w-0 [overflow-wrap:anywhere]">Lịch học & Kiểm tra</span>}
                      {!compact && isActive && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-600" aria-hidden="true" />}
                    </>
                  )}
                </NavLink>
              </>
            )}

            {canAccessQuestionBank && (
              <>
                <NavLink
                  to="/question-bank"
                  title="Ngân hàng câu hỏi"
                  onClick={() => setMobileNavOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center ${compact ? 'justify-center px-2 py-2.5' : 'gap-2 px-2 py-2'} rounded-xl text-sm transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isActive
                        ? 'bg-indigo-50/90 text-indigo-700 font-semibold shadow-2xs border border-indigo-100 dark:bg-[#151C27] dark:text-indigo-300 dark:border-indigo-500/45'
                        : 'text-slate-600 border border-transparent hover:bg-slate-50 hover:text-slate-900 font-medium dark:text-slate-300 dark:hover:bg-[#151C27] dark:hover:text-white'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Database className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {!compact && <span className="min-w-0 [overflow-wrap:anywhere]">Ngân hàng câu hỏi</span>}
                      {!compact && isActive && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-600" aria-hidden="true" />}
                    </>
                  )}
                </NavLink>

                <NavLink
                  to="/exams"
                  title="Đề thi & Kiểm tra"
                  onClick={() => setMobileNavOpen(false)}
                  className={() =>
                    `flex items-center ${compact ? 'justify-center px-2 py-2.5' : 'gap-2 px-2 py-2'} rounded-xl text-sm transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isExamsAreaActive
                        ? 'bg-indigo-50/90 text-indigo-700 font-semibold shadow-2xs border border-indigo-100 dark:bg-[#151C27] dark:text-indigo-300 dark:border-indigo-500/45'
                        : 'text-slate-600 border border-transparent hover:bg-slate-50 hover:text-slate-900 font-medium dark:text-slate-300 dark:hover:bg-[#151C27] dark:hover:text-white'
                    }`
                  }
                >
                  {() => (
                    <>
                      <ClipboardList className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {!compact && <span className="min-w-0 [overflow-wrap:anywhere]">Đề thi &amp; Kiểm tra</span>}
                      {!compact && isExamsAreaActive && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-600" aria-hidden="true" />}
                    </>
                  )}
                </NavLink>
              </>
            )}

            {user?.sysRole === 'ADMIN' && (
              <NavLink
                to="/admin"
                title="Quản trị hệ thống"
                onClick={() => setMobileNavOpen(false)}
                className={({ isActive }) =>
                  `flex items-center ${compact ? 'justify-center px-2 py-2.5' : 'gap-2 px-2 py-2'} rounded-xl text-sm transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                    isActive
                      ? 'bg-indigo-50/90 text-indigo-700 font-semibold shadow-2xs border border-indigo-100 dark:bg-[#151C27] dark:text-indigo-300 dark:border-indigo-500/45'
                      : 'text-slate-600 border border-transparent hover:bg-slate-50 hover:text-slate-900 font-medium dark:text-slate-300 dark:hover:bg-[#151C27] dark:hover:text-white'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Shield className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {!compact && <span className="min-w-0 [overflow-wrap:anywhere]">Quản trị hệ thống</span>}
                    {!compact && isActive && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-600" aria-hidden="true" />}
                  </>
                )}
              </NavLink>
            )}
          </div>

          {!compact && (canAccessQuestionBank ? (
              <div>
                <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">Lớp tôi dạy ({teachingClasses.length})</p>
                <div className="mt-1.5 space-y-1">
                  {teachingClasses.map((c) => (
                    <NavLink
                      key={c.id}
                      to={`/classes/${c.id}`}
                      onClick={() => setMobileNavOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-2 rounded-xl px-3 py-1.5 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                        isActive
                          ? 'bg-indigo-50/80 font-semibold text-indigo-700 dark:bg-[#151C27] dark:text-indigo-300'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#151C27] dark:hover:text-white'
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${isActive ? 'bg-indigo-600' : 'bg-slate-300'}`} aria-hidden="true" />
                          <span className="min-w-0 [overflow-wrap:anywhere]">{c.name}</span>
                        </>
                      )}
                    </NavLink>
                  ))}
                </div>
              </div>
            ) : (
              <div>
                <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">Lớp tôi đang học ({learningClasses.length})</p>
                <div className="mt-1.5 space-y-1">
                  {learningClasses.length === 0 ? (
                    <p className="px-3 py-1 text-xs text-slate-500">Chưa tham gia lớp nào</p>
                  ) : (
                    learningClasses.map((c) => (
                      <NavLink
                        key={c.id}
                        to={`/classes/${c.id}`}
                        onClick={() => setMobileNavOpen(false)}
                        className={({ isActive }) =>
                          `flex items-center gap-2 rounded-xl px-3 py-1.5 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                          isActive
                          ? 'bg-indigo-50/80 font-semibold text-indigo-700 dark:bg-[#151C27] dark:text-indigo-300'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#151C27] dark:hover:text-white'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${isActive ? 'bg-indigo-600' : 'bg-slate-300'}`} aria-hidden="true" />
                            <span className="min-w-0 [overflow-wrap:anywhere]">{c.name}</span>
                          </>
                        )}
                      </NavLink>
                    ))
                  )}
                </div>
              </div>
            ))}
        </nav>

      {user?.sysRole === 'TEACHER' && (
        <div className="mt-2 shrink-0">
          <button
            type="button"
            title="Hướng dẫn sử dụng"
            onClick={() => {
              setMobileNavOpen(false);
              setGuideOpenReq((n) => n + 1);
            }}
            className={`flex w-full items-center ${compact ? 'justify-center px-2 py-2' : 'gap-2 px-3 py-2'} rounded-xl text-xs font-semibold text-indigo-700 bg-indigo-50/80 border border-indigo-100 transition hover:bg-indigo-100/80 dark:bg-[#151C27] dark:text-indigo-300 dark:border-indigo-500/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500`}
          >
            <HelpCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!compact && <span>Hướng dẫn sử dụng</span>}
          </button>
        </div>
      )}

      <div className={`mt-3 shrink-0 border-t border-slate-200 dark:border-[#282E36] pt-3 flex ${compact ? 'flex-col items-center gap-1.5' : 'items-center gap-2'}`}>
        <NavLink
          to="/profile"
          title="Hồ sơ cá nhân"
          onClick={() => setMobileNavOpen(false)}
          className={({ isActive }) =>
            `flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              isActive ? 'bg-indigo-50/80 text-indigo-700 dark:bg-[#151C27] dark:text-indigo-300' : 'text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-[#151C27]/80'
            }`
          }
        >
          {resolvedAvatarUrl && !avatarFailed ? (
            <img
              src={resolvedAvatarUrl}
              alt={user?.fullName ?? 'Avatar'}
              onError={() => setAvatarFailed(true)}
              className="h-8 w-8 shrink-0 rounded-full object-cover ring-2 ring-white dark:ring-slate-700"
            />
          ) : (
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold text-white shadow-2xs">
              {getAvatarInitials(user?.fullName, user?.email)}
            </div>
          )}
          {!compact && (
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold leading-5 [overflow-wrap:anywhere] text-slate-900 dark:text-slate-100">{user?.fullName?.trim() || user?.email || 'Hồ sơ'}</p>
              <p className="text-xs text-slate-600 dark:text-slate-400">{getRoleLabel(user?.sysRole)}</p>
            </div>
          )}
        </NavLink>

        <button
          type="button"
          onClick={handleLogout}
          aria-label="Đăng xuất"
          title="Đăng xuất"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-950/60 dark:hover:text-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="app-shell-bg flex min-h-screen bg-[#F8F9FC] dark:bg-[#0B0F14]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-indigo-600 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Bỏ qua tới nội dung chính
      </a>

      <aside className={`hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-40 lg:flex lg:h-dvh ${collapsed ? 'lg:w-20' : 'lg:w-64'} lg:flex-col transition-all duration-200`}>
        <div className="relative flex min-h-0 flex-1 flex-col border-r border-slate-200 dark:border-[#282E36] bg-white dark:bg-[#0F141D]">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
            className="absolute -right-3 top-7 z-50 flex h-6 w-6 items-center justify-center rounded-full border border-slate-200 dark:border-[#282E36] bg-white dark:bg-[#151C27] text-slate-500 dark:text-slate-300 shadow-sm transition-colors hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-[#1D2738] dark:hover:text-indigo-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            {collapsed ? <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
          {renderNavContent(collapsed)}
        </div>
      </aside>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden overscroll-contain" role="dialog" aria-modal="true" aria-label="Menu điều hướng">
          <div className="fixed inset-0 bg-slate-900/40 dark:bg-black/70" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 flex h-dvh w-72 flex-col p-3">
            <div className="flex min-h-0 flex-1 flex-col rounded-2xl border border-slate-200 dark:border-[#242B35] bg-white dark:bg-[#0F141D] shadow-xl">
              <div className="flex shrink-0 justify-end px-3 pt-3">
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  aria-label="Đóng menu"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#151C27] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              {renderNavContent(false)}
            </div>
          </aside>
        </div>
      )}

      <div className={`flex min-w-0 flex-1 flex-col overflow-x-clip transition-all duration-200 ${collapsed ? 'lg:pl-20' : 'lg:pl-64'}`}>
        <TeacherGuideSystem user={user} externalOpenRequest={guideOpenReq} />
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between bg-[#F8F9FC] dark:bg-[#0B0F14] px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              ref={menuTrigger}
              aria-expanded={mobileNavOpen}
              aria-label="Mở menu điều hướng"
              className="rounded-xl border border-slate-200/80 dark:border-[#282E36] bg-white dark:bg-[#141A25] p-2 text-slate-600 dark:text-slate-200 shadow-2xs hover:bg-slate-50 dark:hover:bg-[#1D2738] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="text-sm font-medium text-slate-600 dark:text-slate-300 lg:hidden">SmartClass</span>
          </div>
          <NotificationBell />
        </header>

        <main id="main-content" className="min-w-0 flex-1 px-5 pb-10 pt-5 sm:px-8 sm:pt-6">
          {children}
        </main>
      </div>
    </div>
  );
}
