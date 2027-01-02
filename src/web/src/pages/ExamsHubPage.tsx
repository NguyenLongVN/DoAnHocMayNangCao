import { managementClasses, useSelectedClass, OwnerBadge, ClassOptions, ArchivedClassNotice } from '../components/class/ManagementClasses';
import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  CalendarClock,
  Clock,
  Copy,
  Lock,
  Pencil,
  PlayCircle,
  Plus,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api-client';
import { formatScore } from '../lib/pkce';
import { formatVietnamDateTime } from '../lib/vietnamTime';
import { useAuthStore } from '../stores/authStore';
import type { ClassItemDto } from '../components/layout/AppShell';
import { CloneQuizModal } from '../components/exam/CloneQuizModal';
import { Button, EmptyState, ListSkeleton, Skeleton, SummaryStrip } from '../components/ui/Primitives';
import { QueryError } from '../components/ui/QueryError';

export interface ScopedQuizItemDto {
  id: string;
  classId: string;
  className: string;
  classStatus: 'ACTIVE' | 'ARCHIVED' | string;
  subjectId: string;
  subjectName: string;
  createdBy: string;
  title: string;
  description?: string | null;
  status: 'DRAFT' | 'PUBLISHED' | 'CLOSED' | string;
  selectionMode: 'MANUAL' | 'MATRIX' | string;
  maxScore: number;
  durationMinutes: number;
  maxAttempts: number;
  openAt?: string | null;
  closeAt?: string | null;
  strictClose: boolean;
  rowVersion: number;
  hasSupervision: boolean;
  hasPassword: boolean;
  questionCount: number;
  attemptCount: number;
  createdAt: string;
  updatedAt: string;
  editUrl: string;
  monitorUrl: string;
  latestAttempt?: {
    id: string;
    attemptNumber: number;
    submittedAt?: string | null;
  } | null;
  activeAttemptId?: string | null;
}

type TeacherStatusFilter = 'ALL' | 'DRAFT' | 'PUBLISHED' | 'CLOSED';
type StudentStatusFilter = 'ALL' | 'PUBLISHED' | 'CLOSED';

function getStatusBadge(status: string) {
  switch (status) {
    case 'PUBLISHED':
      return {
        label: 'Đã xuất bản',
        className:
          'border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
      };
    case 'CLOSED':
      return {
        label: 'Đã đóng',
        className:
          'border-slate-200 bg-slate-100 text-slate-600 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-300',
      };
    default:
      return {
        label: 'Nháp',
        className:
          'border-amber-200/80 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300',
      };
  }
}

export function ExamsHubPage() {
  const user = useAuthStore((s) => s.user);
  const isEducator = user?.sysRole === 'TEACHER' || user?.sysRole === 'ADMIN';
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [studentClassFilter, setStudentClassFilter] = useState(() => searchParams.get('classId') ?? '');
  const [statusFilter, setStatusFilter] = useState<TeacherStatusFilter>('ALL');
  const [searchText, setSearchText] = useState('');
  const [cloneTarget, setCloneTarget] = useState<{ id: string; classId: string; title: string } | null>(null);

  const isAdmin = user?.sysRole === 'ADMIN';
  const classesQuery = useQuery({
    queryKey: ['classes', isAdmin ? 'admin-all' : 'mine'],
    queryFn: () =>
      apiFetch<ClassItemDto[]>('/api/v1/classes'),
  });

  const teachingClasses = managementClasses(classesQuery.data ?? [], isAdmin, user?.id);

  const enrolledClasses = useMemo(
    () =>
      (classesQuery.data ?? []).filter(
        (c) => c.status === 'ACTIVE' && c.membershipStatus !== 'PENDING',
      ),
    [classesQuery.data],
  );

  const selectedClass = useSelectedClass(teachingClasses, isEducator);
  const archived = selectedClass?.status === 'ARCHIVED';
  const selectedClassId = selectedClass?.id ?? '';

  const handleTeacherClassChange = (nextClassId: string) => {
    setStatusFilter('ALL');
    setSearchText('');
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (nextClassId) next.set('classId', nextClassId);
        else next.delete('classId');
        return next;
      },
      { replace: true },
    );
  };

  const handleStudentClassChange = (nextClassId: string) => {
    setStudentClassFilter(nextClassId);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (nextClassId) next.set('classId', nextClassId);
        else next.delete('classId');
        return next;
      },
      { replace: true },
    );
  };

  const teacherQuizzesQuery = useQuery({
    queryKey: ['quizzes', 'class', selectedClassId],
    queryFn: () =>
      apiFetch<ScopedQuizItemDto[]>(
        `/api/v1/quizzes?classId=${encodeURIComponent(selectedClassId)}`,
      ),
    enabled: isEducator && Boolean(selectedClassId),
  });

  const studentQuizzesQuery = useQuery({
    queryKey: ['quizzes', 'student', studentClassFilter],
    queryFn: () => {
      const qs = studentClassFilter
        ? `?classId=${encodeURIComponent(studentClassFilter)}`
        : '';
      return apiFetch<ScopedQuizItemDto[]>(`/api/v1/quizzes${qs}`);
    },
    enabled: !isEducator,
  });

  if (classesQuery.isError) return <QueryError query={classesQuery} label="lớp học" />;
  if (classesQuery.isLoading) return <Skeleton className="h-44" />;

  if (!isEducator) {
    const studentItems = studentQuizzesQuery.data ?? [];
    const filteredStudentItems = studentItems.filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (
        searchText.trim() &&
        !item.title.toLowerCase().includes(searchText.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });

    const hasStudentFilters =
      Boolean(studentClassFilter) ||
      statusFilter !== 'ALL' ||
      searchText.trim().length > 0;

    return (
      <div className="mx-auto min-w-0 max-w-6xl space-y-4 pb-8">
        <section className="page-heading">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-[26px]">
                Đề thi &amp; Kiểm tra
              </h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Xem và làm các đề thi của các lớp bạn đang tham gia.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 lg:justify-end">
              <select
                aria-label="Lọc theo lớp học"
                value={studentClassFilter}
                onChange={(e) => handleStudentClassChange(e.target.value)}
                className="h-10 w-full min-w-0 truncate sm:w-auto sm:max-w-sm rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
              >
                <option value="">Tất cả lớp của tôi</option>
                {enrolledClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-[#242B35] dark:bg-[#131A24] sm:p-4">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Lọc theo trạng thái đề">
              {(
                [
                  ['ALL', 'Tất cả'],
                  ['PUBLISHED', 'Đã xuất bản'],
                  ['CLOSED', 'Đã đóng'],
                ] as readonly [StudentStatusFilter, string][]
              ).map(([val, label]) => {
                const active = statusFilter === val;
                return (
                  <button
                    key={val}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(val)}
                    className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${
                      active
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'border border-slate-200 bg-slate-50/80 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-300 dark:hover:bg-[#1D2738]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                aria-label="Tìm kiếm theo tên đề"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Tìm theo tên đề…"
                className="h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50/50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#0F141D] dark:text-slate-100"
              />
            </div>

            {hasStudentFilters && (
              <button
                type="button"
                onClick={() => {
                  handleStudentClassChange('');
                  setStatusFilter('ALL');
                  setSearchText('');
                }}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-300 dark:hover:bg-[#1D2738]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Xóa bộ lọc
              </button>
            )}
          </div>
        </section>

        {studentQuizzesQuery.isLoading ? (
          <ListSkeleton />
        ) : studentQuizzesQuery.isError ? (
          <QueryError query={studentQuizzesQuery} label="danh sách đề thi" />
        ) : filteredStudentItems.length === 0 ? (
          <EmptyState
            title={hasStudentFilters ? 'Không tìm thấy đề thi phù hợp' : 'Chưa có đề thi nào'}
            description={
              enrolledClasses.length === 0
                ? 'Bạn chưa tham gia lớp học đang hoạt động nào.'
                : 'Các đề thi được giáo viên xuất bản trong lớp sẽ hiển thị tại đây.'
            }
          />
        ) : (
          <div className="record-list">
            {filteredStudentItems.map((item) => {
              const statusBadge = getStatusBadge(item.status);
              return (
                <article
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => navigate(`/quizzes/${item.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate(`/quizzes/${item.id}`);
                    }
                  }}
                  className="flex cursor-pointer flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs transition hover:border-indigo-300 hover:shadow-xs dark:border-[#242B35] dark:bg-[#131A24] dark:hover:border-indigo-500/40 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadge.className}`}>
                        {statusBadge.label}
                      </span>
                      <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                        {item.className}
                      </span>
                      {item.hasPassword && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          Có mật khẩu
                        </span>
                      )}
                      {item.hasSupervision && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          Có giám sát
                        </span>
                      )}
                    </div>

                    <h2 className="truncate text-base font-bold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </h2>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                      <span className="font-mono-num">
                        <strong className="text-slate-900 dark:text-slate-100">{item.questionCount}</strong> câu
                      </span>
                      <span className="font-mono-num">
                        <strong className="text-slate-900 dark:text-slate-100">{formatScore(item.maxScore)}</strong> điểm tối đa
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono-num">
                        <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        {item.durationMinutes} phút
                      </span>
                      {(item.openAt || item.closeAt) && (
                        <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                          <CalendarClock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                          {item.openAt ? `Mở ${formatVietnamDateTime(item.openAt)}` : 'Mở tự do'}
                          {item.closeAt ? ` • Đóng ${formatVietnamDateTime(item.closeAt)}` : ''}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    {item.latestAttempt && (
                      <Link
                        to={`/attempts/${item.latestAttempt.id}/result`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-200 dark:hover:bg-[#1D2738]"
                      >
                        Xem kết quả
                      </Link>
                    )}
                    <Link
                      to={`/quizzes/${item.id}`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 text-xs font-semibold text-white transition hover:bg-indigo-700"
                    >
                      <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      {item.activeAttemptId ? 'Tiếp tục làm bài' : 'Xem chi tiết / Làm bài'}
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const classQuizzes = teacherQuizzesQuery.data ?? [];
  const summary = {
    total: classQuizzes.length,
    draft: classQuizzes.filter((q) => q.status === 'DRAFT').length,
    published: classQuizzes.filter((q) => q.status === 'PUBLISHED').length,
    closed: classQuizzes.filter((q) => q.status === 'CLOSED').length,
  };

  const filteredQuizzes = classQuizzes.filter((item) => {
    if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
    if (
      searchText.trim() &&
      !item.title.toLowerCase().includes(searchText.trim().toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const hasFilters = statusFilter !== 'ALL' || searchText.trim().length > 0;

  return (
    <div className="mx-auto min-w-0 max-w-7xl space-y-6 pb-8">
      <section className="page-heading">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-[26px]">
              Đề thi &amp; Kiểm tra
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <span>Tạo và quản lý đề thi, bài kiểm tra theo từng lớp học.</span>
              {selectedClass?.subjectName && (
                <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                  Môn: {selectedClass.subjectName}
                </span>
              )}
              {isAdmin && selectedClass && selectedClass.ownerTeacherId !== user?.id && <OwnerBadge cls={selectedClass} />}
            </p>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2.5 lg:justify-end">
            <select
              aria-label="Chọn lớp học"
              value={selectedClassId}
              disabled={teachingClasses.length === 0}
              onChange={(e) => handleTeacherClassChange(e.target.value)}
              className="h-10 w-full min-w-0 truncate sm:w-auto sm:min-w-[230px] sm:max-w-md rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 shadow-2xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
            >
              <ClassOptions classes={teachingClasses} admin={isAdmin} userId={user?.id} />
            </select>

            <Button
              variant="primary"
              disabled={!selectedClassId || archived}
              onClick={() => navigate(`/classes/${selectedClassId}/quizzes/new`)}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Tạo đề thi mới
            </Button>
          </div>
        </div>
      </section>

      {archived && <ArchivedClassNotice />}
      {teachingClasses.length === 0 ? (
        <EmptyState
          title="Bạn chưa có lớp học nào"
          description="Bạn chưa có lớp học nào. Hãy tạo lớp học trước để tạo và quản lý đề thi của lớp."
          action={
            <Button variant="primary" onClick={() => navigate('/classes')}>
              Đi tới danh sách lớp
            </Button>
          }
        />
      ) : (
        <>
          <SummaryStrip
            label="Thống kê nhanh đề thi của lớp"
            items={[
              { label: 'Tổng số đề', value: summary.total },
              { label: 'Nháp', value: summary.draft },
              { label: 'Đã xuất bản', value: summary.published },
              { label: 'Đã đóng', value: summary.closed },
            ]}
          />

          <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-[#242B35] dark:bg-[#131A24] sm:p-4">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Lọc theo trạng thái đề">
                {(
                  [
                    ['ALL', 'Tất cả'],
                    ['DRAFT', 'Nháp'],
                    ['PUBLISHED', 'Đã xuất bản'],
                    ['CLOSED', 'Đã đóng'],
                  ] as const
                ).map(([val, label]) => {
                  const active = statusFilter === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setStatusFilter(val)}
                      className={`rounded-lg px-2.5 py-2 text-xs font-semibold transition sm:px-3 ${
                        active
                          ? 'bg-indigo-600 text-white shadow-2xs'
                          : 'border border-slate-200 bg-slate-50/80 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-300 dark:hover:bg-[#1D2738]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="relative min-w-0 flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  aria-label="Tìm kiếm theo tên đề"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Tìm theo tên đề…"
                  className="h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50/50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#0F141D] dark:text-slate-100"
                />
              </div>

              {hasFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('ALL');
                    setSearchText('');
                  }}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-300 dark:hover:bg-[#1D2738]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Xóa bộ lọc
                </button>
              )}
            </div>
          </section>

          {teacherQuizzesQuery.isLoading ? (
            <ListSkeleton />
          ) : teacherQuizzesQuery.isError ? (
            <QueryError query={teacherQuizzesQuery} label="danh sách đề thi" />
          ) : filteredQuizzes.length === 0 ? (
            <EmptyState
              title={hasFilters ? 'Không tìm thấy đề thi phù hợp' : 'Lớp này chưa có đề thi nào'}
              description={
                hasFilters
                  ? 'Thử đổi trạng thái hoặc từ khóa tìm kiếm trong lớp đang chọn.'
                  : 'Bấm Tạo đề thi mới để bắt đầu soạn đề cho lớp học này.'
              }
              action={
                hasFilters ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setStatusFilter('ALL');
                      setSearchText('');
                    }}
                  >
                    Xóa bộ lọc
                  </Button>
                ) : (
                  <Button
                    variant="soft"
                    disabled={archived}
                    onClick={() => navigate(`/classes/${selectedClassId}/quizzes/new`)}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Soạn đề đầu tiên
                  </Button>
                )
              }
            />
          ) : (
            <div className="space-y-3">
              {filteredQuizzes.map((item) => {
                const statusBadge = getStatusBadge(item.status);
                const detailUrl = item.editUrl || `/quizzes/${item.id}/manage?classId=${item.classId}&subjectId=${item.subjectId}`;

                return (
                  <article
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate(detailUrl)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(detailUrl);
                      }
                    }}
                    className="flex cursor-pointer flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs transition hover:border-indigo-300 hover:shadow-xs dark:border-[#242B35] dark:bg-[#131A24] dark:hover:border-indigo-500/40 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadge.className}`}>
                          {statusBadge.label}
                        </span>
                        {item.hasPassword && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            Có mật khẩu
                          </span>
                        )}
                        {item.hasSupervision && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300">
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            Có giám sát
                          </span>
                        )}
                      </div>

                      <h2 className="truncate text-base font-bold text-slate-900 dark:text-slate-100">
                        {item.title}
                      </h2>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <span className="font-mono-num">
                          <strong className="text-slate-900 dark:text-slate-100">{item.questionCount}</strong> câu
                        </span>
                        <span className="font-mono-num">
                          <strong className="text-slate-900 dark:text-slate-100">{formatScore(item.maxScore)}</strong> điểm tối đa
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono-num">
                          <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                          {item.durationMinutes} phút
                        </span>
                        <span className="font-mono-num">
                          <strong className="text-slate-900 dark:text-slate-100">{item.attemptCount}</strong> lượt đã nộp
                        </span>

                        {(item.openAt || item.closeAt) && (
                          <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                            <CalendarClock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                            {item.openAt ? `Mở ${formatVietnamDateTime(item.openAt)}` : 'Mở tự do'}
                            {item.closeAt ? ` • Đóng ${formatVietnamDateTime(item.closeAt)}` : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
                      <Link
                        to={detailUrl}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-200 dark:hover:bg-[#1D2738]"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        {archived ? 'Xem chi tiết' : item.status === 'DRAFT' ? 'Chỉnh sửa' : 'Xem chi tiết / Thu hồi'}
                      </Link>
                      <button
                        type="button"
                        disabled={archived}
                        onClick={() =>
                          setCloneTarget({ id: item.id, classId: item.classId, title: item.title })
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-200 dark:hover:bg-[#1D2738]"
                      >
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        Nhân bản sang lớp khác
                      </button>
                      <Link
                        to={item.monitorUrl || `/classes/${item.classId}/dashboard?quizId=${item.id}`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 dark:hover:bg-indigo-500/25"
                      >
                        <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                        Theo dõi / Chấm bài
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      <CloneQuizModal
        open={Boolean(cloneTarget)}
        quiz={cloneTarget}
        sourceSubjectId={selectedClass?.subjectId}
        onClose={() => setCloneTarget(null)}
      />
    </div>
  );
}
