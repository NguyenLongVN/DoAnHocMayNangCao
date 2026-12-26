import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileEdit,
  FileText,
  Lock,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api-client';
import { formatScore } from '../lib/pkce';
import { formatVietnamDateTime } from '../lib/vietnamTime';
import { Button, EmptyState, Skeleton } from '../components/ui/Primitives';
import { QueryError } from '../components/ui/QueryError';
import { CreateExamModal, type ExamClassOption } from '../components/exam/CreateExamModal';

export interface TeacherExamsSummaryDto {
  totalExams: number;
  draftCount: number;
  publishedCount: number;
  closedCount: number;
  proctoredCount: number;
  examAssignmentCount: number;
}

export interface TeacherExamItemDto {
  id: string;
  kind: 'PROCTORED' | 'EXAM_ASSIGNMENT' | string;
  title: string;
  classId: string;
  className: string;
  classStatus: 'ACTIVE' | 'ARCHIVED' | string;
  subjectId: string;
  subjectName: string;
  status: 'DRAFT' | 'PUBLISHED' | 'CLOSED' | string;
  durationMinutes?: number | null;
  maxScore: number;
  questionCount: number;
  attemptOrSubmissionCount: number;
  openAt?: string | null;
  closeAt?: string | null;
  updatedAt: string;
  editUrl: string;
  monitorUrl: string;
}

export interface TeacherExamsResponseDto {
  summary: TeacherExamsSummaryDto;
  classes: ExamClassOption[];
  items: TeacherExamItemDto[];
}

type StatusFilter = 'ALL' | 'DRAFT' | 'PUBLISHED' | 'CLOSED';
type KindFilter = 'ALL' | 'PROCTORED' | 'EXAM_ASSIGNMENT';

function getStatusBadge(status: string) {
  switch (status) {
    case 'PUBLISHED':
      return {
        label: 'Đang mở',
        className: 'border-emerald-200/80 bg-emerald-50 text-emerald-700',
      };
    case 'CLOSED':
      return {
        label: 'Đã đóng',
        className: 'border-slate-200 bg-slate-100 text-slate-600',
      };
    default:
      return {
        label: 'Bản nháp',
        className: 'border-amber-200/80 bg-amber-50 text-amber-700',
      };
  }
}

export function ExamsHubPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [kindFilter, setKindFilter] = useState<KindFilter>('ALL');
  const [classIdFilter, setClassIdFilter] = useState('');
  const [searchText, setSearchText] = useState('');
  const [createModalOpen, setCreateModalOpen] = useState(false);

  useEffect(() => {
    if (searchParams.get('create') === '1') {
      setCreateModalOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('create');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const queryPath = useMemo(() => {
    const params = new URLSearchParams();
    if (classIdFilter) params.set('classId', classIdFilter);
    if (kindFilter !== 'ALL') params.set('kind', kindFilter);
    if (statusFilter !== 'ALL') params.set('status', statusFilter);
    if (searchText.trim()) params.set('q', searchText.trim());
    const qs = params.toString();
    return `/api/v1/teacher/exams${qs ? `?${qs}` : ''}`;
  }, [classIdFilter, kindFilter, statusFilter, searchText]);

  const examsQuery = useQuery({
    queryKey: ['teacher-exams', classIdFilter, kindFilter, statusFilter, searchText.trim()],
    queryFn: () => apiFetch<TeacherExamsResponseDto>(queryPath),
  });

  const data = examsQuery.data;
  const summary = data?.summary ?? {
    totalExams: 0,
    draftCount: 0,
    publishedCount: 0,
    closedCount: 0,
    proctoredCount: 0,
    examAssignmentCount: 0,
  };
  const classes = data?.classes ?? [];
  const items = data?.items ?? [];
  const activeClasses = classes.filter((c) => c.status === 'ACTIVE');
  const hasFilters =
    statusFilter !== 'ALL' ||
    kindFilter !== 'ALL' ||
    Boolean(classIdFilter) ||
    searchText.trim().length > 0;

  const resetFilters = () => {
    setStatusFilter('ALL');
    setKindFilter('ALL');
    setClassIdFilter('');
    setSearchText('');
  };

  return (
    <div className="mx-auto min-w-0 max-w-6xl space-y-6 pb-8">
      {/* Hero Banner */}
      <section className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] sm:p-7">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-100 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
              <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
              Không gian quản lý đề kiểm tra SmartClass
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[26px]">
                Đề thi &amp; Kiểm tra
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                Tạo mới, chỉnh sửa và theo dõi đề thi có giám sát hoặc kiểm tra tổng hợp trên tất cả lớp học.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <Button variant="primary" onClick={() => setCreateModalOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Tạo đề thi mới
            </Button>
          </div>
        </div>
      </section>

      {/* KPI Cards */}
      <section className="grid grid-cols-2 gap-3.5 lg:grid-cols-4" aria-label="Thống kê nhanh đề thi">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">Tổng số đề</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <FileText className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2 font-mono-num text-2xl font-bold text-slate-900">{summary.totalExams}</p>
        </div>

        <div className="rounded-2xl border border-amber-200/70 bg-amber-50/45 p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-amber-800">Bản nháp</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <FileEdit className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2 font-mono-num text-2xl font-bold text-amber-900">{summary.draftCount}</p>
        </div>

        <div className="rounded-2xl border border-emerald-200/70 bg-emerald-50/45 p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-emerald-800">Đang mở / Đã xuất bản</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2 font-mono-num text-2xl font-bold text-emerald-900">{summary.publishedCount}</p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-slate-50/75 p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">Đã đóng</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-200/80 text-slate-600">
              <Lock className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2 font-mono-num text-2xl font-bold text-slate-800">{summary.closedCount}</p>
        </div>
      </section>

      {/* Filter Bar */}
      <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs sm:p-4">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Lọc theo trạng thái đề">
          {(
            [
              ['ALL', 'Tất cả'],
              ['DRAFT', 'Bản nháp'],
              ['PUBLISHED', 'Đang mở'],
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
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'border border-slate-200 bg-slate-50/80 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex min-w-0 flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
          <select
            aria-label="Lọc theo lớp học"
            value={classIdFilter}
            onChange={(e) => setClassIdFilter(e.target.value)}
            className="h-10 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 sm:w-auto sm:min-w-[200px] sm:max-w-[260px]"
          >
            <option value="">Tất cả lớp học</option>
            {classes.map((c) => (
              <option key={c.classId} value={c.classId}>
                {c.className} ({c.subjectName}){c.status === 'ARCHIVED' ? ' [Lưu trữ]' : ''}
              </option>
            ))}
          </select>

          <select
            aria-label="Lọc theo loại đề"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as KindFilter)}
            className="h-10 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 sm:w-auto sm:min-w-[190px]"
          >
            <option value="ALL">Tất cả loại đề</option>
            <option value="PROCTORED">Thi có giám sát</option>
            <option value="EXAM_ASSIGNMENT">Kiểm tra tổng hợp</option>
          </select>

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
              placeholder="Tìm theo tiêu đề đề thi…"
              className="h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50/50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Xóa bộ lọc
            </button>
          )}
        </div>
      </section>

      {/* Main Content */}
      {examsQuery.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 w-full rounded-2xl" />
          <Skeleton className="h-28 w-full rounded-2xl" />
          <Skeleton className="h-28 w-full rounded-2xl" />
        </div>
      ) : examsQuery.isError ? (
        <QueryError query={examsQuery} label="danh sách đề thi" />
      ) : items.length === 0 ? (
        <div className="rounded-3xl border border-slate-200/80 bg-white p-8 shadow-2xs">
          {activeClasses.length === 0 && !hasFilters ? (
            <EmptyState
              title="Bạn chưa có lớp học đang hoạt động"
              description="Hãy tạo lớp học đầu tiên để bắt đầu soạn đề thi có giám sát hoặc bài kiểm tra tổng hợp cho học sinh."
              action={
                <Link
                  to="/classes"
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white transition hover:bg-indigo-700"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Tạo lớp học đầu tiên
                </Link>
              }
            />
          ) : (
            <EmptyState
              title={hasFilters ? 'Không tìm thấy đề thi phù hợp' : 'Chưa có đề thi nào'}
              description={
                hasFilters
                  ? 'Thử đổi bộ lọc lớp học, trạng thái hoặc từ khóa tìm kiếm.'
                  : 'Bấm Tạo đề thi mới để chọn lớp và bắt đầu soạn đề ngay.'
              }
              action={
                hasFilters ? (
                  <Button variant="secondary" onClick={resetFilters}>
                    Xóa bộ lọc
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => setCreateModalOpen(true)}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Tạo đề thi mới
                  </Button>
                )
              }
            />
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const statusBadge = getStatusBadge(item.status);
            const isProctored = item.kind === 'PROCTORED';
            const isArchivedClass = item.classStatus === 'ARCHIVED';

            return (
              <article
                key={`${item.kind}-${item.id}`}
                className="flex min-w-0 flex-col gap-4 rounded-2xl border border-slate-200/85 bg-white p-5 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] transition hover:border-indigo-200/80 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        isProctored
                          ? 'border-indigo-200/80 bg-indigo-50 text-indigo-700'
                          : 'border-sky-200/80 bg-sky-50 text-sky-700'
                      }`}
                    >
                      {isProctored ? (
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <FileText className="h-3 w-3" aria-hidden="true" />
                      )}
                      {isProctored ? 'Thi có giám sát' : 'Kiểm tra tổng hợp'}
                    </span>

                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadge.className}`}
                    >
                      {statusBadge.label}
                    </span>

                    <span className="inline-flex max-w-full items-center truncate rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                      {item.className} • {item.subjectName}
                    </span>

                    {isArchivedClass && (
                      <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                        Lưu trữ
                      </span>
                    )}
                  </div>

                  <h2 className="break-words text-base font-bold text-slate-900">
                    {item.title}
                  </h2>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
                    <span className="font-mono-num">
                      <strong className="text-slate-900">{item.questionCount}</strong> câu
                    </span>
                    <span className="font-mono-num">
                      <strong className="text-slate-900">{formatScore(item.maxScore)}</strong> điểm tối đa
                    </span>
                    {item.durationMinutes != null && item.durationMinutes > 0 && (
                      <span className="inline-flex items-center gap-1 font-mono-num">
                        <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        {item.durationMinutes} phút
                      </span>
                    )}
                    <span className="font-mono-num">
                      <strong className="text-slate-900">{item.attemptOrSubmissionCount}</strong>{' '}
                      {isProctored ? 'lượt đã nộp' : 'bài đã nộp'}
                    </span>

                    {(item.openAt || item.closeAt) && (
                      <span className="inline-flex items-center gap-1 text-slate-500">
                        <CalendarClock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        {item.openAt ? `Mở ${formatVietnamDateTime(item.openAt)}` : 'Mở tự do'}
                        {item.closeAt ? ` • Đóng ${formatVietnamDateTime(item.closeAt)}` : ''}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Link
                    to={item.editUrl}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Sửa đề
                  </Link>
                  <Link
                    to={item.monitorUrl}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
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

      <CreateExamModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        classes={classes}
        defaultClassId={classIdFilter || undefined}
      />
    </div>
  );
}
