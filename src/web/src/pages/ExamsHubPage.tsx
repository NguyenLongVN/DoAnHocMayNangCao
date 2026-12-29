import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  CalendarClock,
  Clock,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api-client';
import { formatScore } from '../lib/pkce';
import { formatVietnamDateTime } from '../lib/vietnamTime';
import { Button, EmptyState, ListSkeleton, SummaryStrip } from '../components/ui/Primitives';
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
  hasSupervision: boolean;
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
type SupervisionFilter = 'ALL' | 'true' | 'false';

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
  const [supervisionFilter, setSupervisionFilter] = useState<SupervisionFilter>('ALL');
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
    if (supervisionFilter !== 'ALL') params.set('hasSupervision', supervisionFilter);
    if (statusFilter !== 'ALL') params.set('status', statusFilter);
    if (searchText.trim()) params.set('q', searchText.trim());
    const qs = params.toString();
    return `/api/v1/teacher/exams${qs ? `?${qs}` : ''}`;
  }, [classIdFilter, supervisionFilter, statusFilter, searchText]);

  const examsQuery = useQuery({
    queryKey: ['teacher-exams', classIdFilter, supervisionFilter, statusFilter, searchText.trim()],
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
    supervisionFilter !== 'ALL' ||
    Boolean(classIdFilter) ||
    searchText.trim().length > 0;

  const resetFilters = () => {
    setStatusFilter('ALL');
    setSupervisionFilter('ALL');
    setClassIdFilter('');
    setSearchText('');
  };

  return (
    <div className="mx-auto min-w-0 max-w-6xl space-y-4 pb-8">
      <section className="page-heading">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-2.5">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[26px]">
                Đề thi &amp; Kiểm tra
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                Quản lý đề và chấm bài theo lớp.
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

      <SummaryStrip label="Thống kê nhanh đề thi" items={[
        { label: 'Tổng số đề', value: summary.totalExams },
        { label: 'Bản nháp', value: summary.draftCount },
        { label: 'Đang mở / Đã xuất bản', value: summary.publishedCount },
        { label: 'Đã đóng', value: summary.closedCount },
      ]} />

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
                className={`rounded-lg px-2 py-2 sm:px-3 text-xs font-semibold transition ${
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
            aria-label="Lọc theo giám sát"
            value={supervisionFilter}
            onChange={(e) => setSupervisionFilter(e.target.value as SupervisionFilter)}
            className="h-10 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 sm:w-auto sm:min-w-[190px]"
          >
            <option value="ALL">Tất cả đề</option>
            <option value="true">Có giám sát</option>
            <option value="false">Không giám sát</option>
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
              placeholder="Tìm theo tên đề…"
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
        <ListSkeleton />
      ) : examsQuery.isError ? (
        <QueryError query={examsQuery} label="danh sách đề thi" />
      ) : items.length === 0 ? (
        <div className="min-w-0">
          {activeClasses.length === 0 && !hasFilters ? (
            <EmptyState
              title="Bạn chưa có lớp học đang hoạt động"
              description="Hãy tạo lớp học đầu tiên để bắt đầu soạn đề kiểm tra cho học sinh."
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
        <div className="record-list">
          {items.map((item) => {
            const statusBadge = getStatusBadge(item.status);
            const isQuiz = item.kind === 'PROCTORED';
            const isArchivedClass = item.classStatus === 'ARCHIVED';

            return (
              <article
                key={`${item.kind}-${item.id}`}
                className="flex min-w-0 flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {item.hasSupervision && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" /> Có giám sát
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadge.className}`}
                    >
                      {statusBadge.label}
                    </span>

                    <span className="max-w-full truncate text-xs text-slate-500">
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
                      {isQuiz ? 'lượt đã nộp' : 'bài đã nộp'}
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
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Sửa đề
                  </Link>
                  <Link
                    to={item.monitorUrl}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:hover:bg-[#253247]"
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
