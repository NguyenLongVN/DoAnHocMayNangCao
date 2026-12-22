import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Compass,
  Play,
  Sparkles,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import {
  formatLearningItemStatusLabel,
  formatPathItemTypeLabel,
} from '../lib/displayLabels';
import { formatDateTimeVi, formatPercent } from '../lib/pkce';
import { useToastStore } from '../stores/toastStore';
import { Badge, Button, EmptyState, Skeleton } from '../components/ui/Primitives';
import { MasteryBadge, type MasteryStatus } from '../components/ui/MasteryBadge';

export interface StudentHubSummaryDto {
  totalActiveClasses: number;
  totalSubjects: number;
  totalPublishedPaths: number;
  totalItems: number;
  completedItems: number;
  completionRate: number;
  totalEstimatedMinutesRemaining: number;
  gapTopicsCount: number;
  shakyTopicsCount: number;
  strongTopicsCount: number;
}

export interface StudentHubPathItemDto {
  itemId: string;
  topicId: string;
  topicName: string;
  itemType: string;
  status: 'TODO' | 'IN_PROGRESS' | 'DONE' | 'SKIPPED' | string;
  estimatedMinutes: number;
  reason?: string | null;
  materialIds: string[];
  materialTitle?: string | null;
  hasPractice: boolean;
  targetQuizId?: string | null;
  priorityOrder: number;
  completedAt?: string | null;
}

export interface StudentHubPublishedPathDto {
  pathId: string;
  title: string;
  summary?: string | null;
  publishedAt?: string | null;
  source: string;
  totalItems: number;
  completedItems: number;
  items: StudentHubPathItemDto[];
}

export interface StudentHubClassDto {
  classId: string;
  className: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  teacherName: string;
  publishedPath: StudentHubPublishedPathDto | null;
}

export interface StudentHubSubjectGroupDto {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  avgMastery: number;
  classCount: number;
  remainingItemsCount: number;
  classes: StudentHubClassDto[];
}

export interface StudentHubPriorityItemDto {
  itemId: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  topicId: string;
  topicName: string;
  masteryScore?: number | null;
  masteryStatus: MasteryStatus;
  itemType: string;
  status: string;
  estimatedMinutes: number;
  reason?: string | null;
  materialIds: string[];
  hasPractice: boolean;
}

export interface StudentLearningPathsOverviewDto {
  summary: StudentHubSummaryDto;
  subjects: StudentHubSubjectGroupDto[];
  classes: StudentHubClassDto[];
  priorityQueue: StudentHubPriorityItemDto[];
}

function parseSummaryText(raw?: string | null): string {
  if (!raw) return '';
  try {
    const obj = JSON.parse(raw) as { summary?: string };
    if (obj && typeof obj === 'object' && typeof obj.summary === 'string') {
      return obj.summary;
    }
  } catch {
    // plain text
  }
  return raw;
}

function formatSourceLabel(source?: string | null): string {
  switch ((source ?? '').toUpperCase()) {
    case 'RULE_BASED':
      return 'Phương án dự phòng';
    case 'TEACHER_EDITED':
      return 'Giáo viên chỉnh sửa';
    default:
      return 'Trợ lý AI';
  }
}

export function StudentLearningPathsHubPage() {
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const [subjectId, setSubjectId] = useState('');
  const [classId, setClassId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [knownSubjects, setKnownSubjects] = useState<Array<{ subjectId: string; subjectName: string }>>([]);
  const [knownClasses, setKnownClasses] = useState<Array<{ classId: string; className: string; subjectId: string }>>([]);

  const queryPath = useMemo(() => {
    const params = new URLSearchParams();
    if (subjectId) params.set('subjectId', subjectId);
    if (classId) params.set('classId', classId);
    if (statusFilter) params.set('status', statusFilter);
    const qs = params.toString();
    return `/api/v1/student/learning-paths/overview${qs ? `?${qs}` : ''}`;
  }, [subjectId, classId, statusFilter]);

  const overviewQuery = useQuery({
    queryKey: ['student-hub-overview', subjectId, classId, statusFilter],
    queryFn: () => apiFetch<StudentLearningPathsOverviewDto>(queryPath),
  });

  useEffect(() => {
    const data = overviewQuery.data;
    if (!data) return;
    if (!subjectId && !classId && data.subjects.length > 0) {
      setKnownSubjects(data.subjects.map((s) => ({ subjectId: s.subjectId, subjectName: s.subjectName })));
    } else if (knownSubjects.length === 0 && data.subjects.length > 0) {
      setKnownSubjects(data.subjects.map((s) => ({ subjectId: s.subjectId, subjectName: s.subjectName })));
    }
    if (!classId && data.classes.length > 0) {
      setKnownClasses((prev) => {
        if (!subjectId) {
          return data.classes.map((c) => ({ classId: c.classId, className: c.className, subjectId: c.subjectId }));
        }
        const map = new Map(prev.map((c) => [c.classId, c]));
        for (const c of data.classes) {
          map.set(c.classId, { classId: c.classId, className: c.className, subjectId: c.subjectId });
        }
        return Array.from(map.values());
      });
    }
  }, [overviewQuery.data, subjectId, classId, knownSubjects.length]);

  const statusMut = useMutation({
    mutationFn: ({ itemId, status }: { itemId: string; status: 'TODO' | 'IN_PROGRESS' | 'COMPLETED' }) =>
      apiFetch(`/api/v1/learning-path-items/${itemId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã cập nhật tiến độ mục học tập' });
      void qc.invalidateQueries({ queryKey: ['student-hub-overview'] });
      void qc.invalidateQueries({ queryKey: ['student-schedule'] });
      void qc.invalidateQueries({ queryKey: ['my-learning-path'] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể cập nhật trạng thái',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const practiceMut = useMutation({
    mutationFn: (itemId: string) =>
      apiFetch<{ practiceAvailable: boolean; attemptId?: string; message?: string }>(
        `/api/v1/learning-path-items/${itemId}/practice`,
        { method: 'POST' },
      ),
    onSuccess: (res) => {
      if (res.practiceAvailable && res.attemptId) {
        navigate(`/attempts/${res.attemptId}`);
        return;
      }
      pushToast({
        tone: 'info',
        title: 'Chưa có bài luyện tập phù hợp',
        description: res.message || 'Hãy ôn lại học liệu liên quan trong lớp.',
      });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể mở luyện tập',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const data = overviewQuery.data;
  const summary = data?.summary;
  const visibleClassesForFilter = useMemo(
    () => (subjectId ? knownClasses.filter((c) => c.subjectId === subjectId) : knownClasses),
    [knownClasses, subjectId],
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Lộ trình học tập tổng hợp</h1>
          <p className="mt-1 text-sm text-[#475569]">
            Theo dõi toàn bộ lộ trình đã được giáo viên duyệt xuyên suốt các môn học và lớp học của bạn.
          </p>
        </div>

        <Link
          to="/my-schedule"
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 text-sm font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
        >
          <span>Xem lịch học & kiểm tra</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>

      {/* KPI Summary Cards */}
      {overviewQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((k) => (
            <Skeleton key={k} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      ) : summary ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <p className="text-xs font-medium text-[#64748B]">Môn & lớp có lộ trình</p>
            <p className="mt-1.5 text-2xl font-bold text-[#0F172A] tabular-nums">
              {summary.totalSubjects} môn / {summary.totalPublishedPaths} lớp
            </p>
            <p className="mt-1 text-xs text-[#475569]">
              Đang học tổng cộng {summary.totalActiveClasses} lớp
            </p>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <p className="text-xs font-medium text-[#64748B]">Tỉ lệ hoàn thành lộ trình</p>
            <p className="mt-1.5 text-2xl font-bold text-[#1D4ED8] tabular-nums">
              {summary.completionRate}%
            </p>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
              <div
                className="h-full rounded-full bg-[#1D4ED8] transition-all"
                style={{ width: `${Math.min(100, Math.max(0, summary.completionRate))}%` }}
              />
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <p className="text-xs font-medium text-[#64748B]">Chủ đề cần bổ sung</p>
            <p className="mt-1.5 text-2xl font-bold text-[#B91C1C] tabular-nums">
              {summary.gapTopicsCount} chủ đề
            </p>
            <p className="mt-1 text-xs text-[#475569]">
              Chưa vững: {summary.shakyTopicsCount} • Tốt: {summary.strongTopicsCount}
            </p>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <p className="text-xs font-medium text-[#64748B]">Thời lượng ôn tập còn lại</p>
            <p className="mt-1.5 flex items-center gap-1.5 text-2xl font-bold text-[#0F172A] tabular-nums">
              <Clock className="h-5 w-5 text-[#1D4ED8]" aria-hidden="true" />
              <span>{summary.totalEstimatedMinutesRemaining} phút</span>
            </p>
            <p className="mt-1 text-xs text-[#475569]">
              {summary.completedItems}/{summary.totalItems} mục đã hoàn thành
            </p>
          </div>
        </div>
      ) : null}

      {/* Quick Filters */}
      <div className="grid gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="hub-subject-filter" className="text-xs font-semibold text-[#475569]">
            Môn học
          </label>
          <select
            id="hub-subject-filter"
            value={subjectId}
            onChange={(e) => {
              setSubjectId(e.target.value);
              setClassId('');
            }}
            className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
          >
            <option value="">Tất cả môn học</option>
            {knownSubjects.map((s) => (
              <option key={s.subjectId} value={s.subjectId}>
                {s.subjectName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="hub-class-filter" className="text-xs font-semibold text-[#475569]">
            Lớp học
          </label>
          <select
            id="hub-class-filter"
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
            className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
          >
            <option value="">Tất cả lớp học</option>
            {visibleClassesForFilter.map((c) => (
              <option key={c.classId} value={c.classId}>
                {c.className}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="hub-status-filter" className="text-xs font-semibold text-[#475569]">
            Trạng thái mục học tập
          </label>
          <select
            id="hub-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="TODO">Chưa học</option>
            <option value="IN_PROGRESS">Đang học</option>
            <option value="DONE">Hoàn thành</option>
          </select>
        </div>
      </div>

      {overviewQuery.isError ? (
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C]">
          Không thể tải lộ trình học tập tổng hợp. Vui lòng thử lại sau.
        </div>
      ) : overviewQuery.isLoading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : !data || data.summary.totalActiveClasses === 0 ? (
        <EmptyState
          icon={<Compass className="h-7 w-7 text-[#64748B]" aria-hidden="true" />}
          title="Bạn chưa tham gia lớp học nào"
          description="Hãy tham gia lớp học bằng mã lớp do giáo viên cung cấp để nhận bài kiểm tra và lộ trình học tập cá nhân hóa."
          action={
            <Link
              to="/classes"
              className="inline-flex h-10 items-center rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#1E40AF]"
            >
              Tham gia lớp bằng mã lớp
            </Link>
          }
        />
      ) : data.summary.totalPublishedPaths === 0 ? (
        <EmptyState
          icon={<Compass className="h-7 w-7 text-[#64748B]" aria-hidden="true" />}
          title="Chưa có lộ trình học tập được duyệt"
          description="Các lớp bạn đang học hiện chưa có lộ trình được giáo viên xuất bản, hoặc bạn có thể tham gia thêm lớp mới bằng mã lớp."
          action={
            <Link
              to="/classes"
              className="inline-flex h-10 items-center rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#1E40AF]"
            >
              Tham gia lớp bằng mã lớp
            </Link>
          }
        />
      ) : (
        <div className="space-y-8">
          {/* Priority Queue */}
          {data.priorityQueue.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-[#B45309]" aria-hidden="true" />
                <h2 className="text-lg font-bold text-[#0F172A]">Ưu tiên học ngay</h2>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {data.priorityQueue.map((item) => (
                  <div
                    key={item.itemId}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB]/50 p-4"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="info">{item.subjectName}</Badge>
                          <Badge tone="neutral">{item.className}</Badge>
                        </div>
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#475569]">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          {item.estimatedMinutes} phút
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-[#0F172A]">{item.topicName}</h3>
                        <MasteryBadge
                          status={item.masteryStatus}
                          score={item.masteryScore ?? undefined}
                        />
                      </div>

                      {item.reason && (
                        <p className="text-xs leading-relaxed text-[#475569]">{item.reason}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Link
                        to={
                          item.materialIds.length > 0
                            ? `/classes/${item.classId}?tab=materials`
                            : `/classes/${item.classId}/my-learning-path`
                        }
                        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1D4ED8] px-3 text-xs font-medium text-white hover:bg-[#1E40AF]"
                      >
                        <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                        Vào học
                      </Link>
                      {item.hasPractice && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={practiceMut.isPending}
                          onClick={() => practiceMut.mutate(item.itemId)}
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          Luyện tập
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Grouped by Subject -> Class */}
          <section className="space-y-6">
            {data.subjects.map((subj) => {
              const subjectTotal = subj.classes.reduce(
                (acc, c) => acc + (c.publishedPath?.totalItems ?? 0),
                0,
              );
              const subjectCompleted = subj.classes.reduce(
                (acc, c) => acc + (c.publishedPath?.completedItems ?? 0),
                0,
              );
              const subjectPct =
                subjectTotal > 0 ? Math.round((subjectCompleted / subjectTotal) * 100) : 0;

              return (
                <div
                  key={subj.subjectId}
                  className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <Sparkles className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                        <h2 className="text-lg font-bold text-[#0F172A]">{subj.subjectName}</h2>
                        <Badge tone="neutral">{subj.classCount} lớp</Badge>
                      </div>
                      <p className="mt-1 text-xs text-[#475569]">
                        Điểm nắm vững trung bình:{' '}
                        <strong className="text-[#0F172A]">
                          {formatPercent(subj.avgMastery)}
                        </strong>{' '}
                        • Còn {subj.remainingItemsCount} mục chưa hoàn thành
                      </p>
                    </div>

                    <div className="w-full sm:w-56">
                      <div className="flex items-center justify-between text-xs font-medium text-[#475569]">
                        <span>Tiến độ môn</span>
                        <span className="tabular-nums text-[#0F172A]">
                          {subjectCompleted}/{subjectTotal} ({subjectPct}%)
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                        <div
                          className="h-full rounded-full bg-[#047857] transition-all"
                          style={{ width: `${subjectPct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-4">
                    {subj.classes.map((cls) => {
                      const lp = cls.publishedPath;
                      const summaryText = parseSummaryText(lp?.summary);
                      return (
                        <div
                          key={cls.classId}
                          className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h3 className="text-base font-bold text-[#0F172A]">{cls.className}</h3>
                              <p className="text-xs text-[#475569]">
                                Giáo viên: {cls.teacherName}
                                {lp?.publishedAt ? ` • Duyệt lúc ${formatDateTimeVi(lp.publishedAt)}` : ''}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {lp && (
                                <Badge tone={lp.source === 'RULE_BASED' ? 'warning' : 'info'}>
                                  {formatSourceLabel(lp.source)}
                                </Badge>
                              )}
                              <Link
                                to={`/classes/${cls.classId}/my-learning-path`}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                              >
                                <span>Xem chi tiết lộ trình lớp</span>
                                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                              </Link>
                            </div>
                          </div>

                          {!lp ? (
                            <p className="text-sm text-[#64748B]">
                              Lớp này hiện chưa có lộ trình được giáo viên duyệt.
                            </p>
                          ) : (
                            <>
                              {summaryText && (
                                <p className="rounded-lg border border-[#E2E8F0] bg-white p-3 text-sm text-[#334155]">
                                  {summaryText}
                                </p>
                              )}

                              {lp.items.length === 0 ? (
                                <p className="text-sm text-[#64748B]">
                                  Không có mục nào khớp với bộ lọc trạng thái hiện tại.
                                </p>
                              ) : (
                                <div className="space-y-2.5">
                                  {lp.items.map((item) => (
                                    <div
                                      key={item.itemId}
                                      className="flex flex-col gap-3 rounded-lg border border-[#E2E8F0] bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between"
                                    >
                                      <div className="min-w-0 space-y-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="font-mono-num text-xs font-bold text-[#64748B]">
                                            #{item.priorityOrder}
                                          </span>
                                          <span className="text-sm font-semibold text-[#0F172A]">
                                            {item.topicName}
                                          </span>
                                          <Badge
                                            tone={
                                              item.status === 'DONE'
                                                ? 'success'
                                                : item.status === 'IN_PROGRESS'
                                                  ? 'info'
                                                  : 'neutral'
                                            }
                                          >
                                            {formatLearningItemStatusLabel(item.status)}
                                          </Badge>
                                          <Badge tone="neutral">
                                            {formatPathItemTypeLabel(item.itemType)}
                                          </Badge>
                                          <span className="text-xs text-[#64748B]">
                                            ~{item.estimatedMinutes} phút
                                          </span>
                                        </div>
                                        {item.reason && (
                                          <p className="text-xs text-[#475569]">{item.reason}</p>
                                        )}
                                      </div>

                                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                                        {item.materialIds.length > 0 && (
                                          <Link
                                            to={`/classes/${cls.classId}?tab=materials`}
                                            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                                          >
                                            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                                            Học liệu
                                          </Link>
                                        )}

                                        {item.hasPractice && item.status !== 'DONE' && (
                                          <Button
                                            size="sm"
                                            variant="secondary"
                                            loading={practiceMut.isPending}
                                            onClick={() => practiceMut.mutate(item.itemId)}
                                          >
                                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                                            Luyện tập
                                          </Button>
                                        )}

                                        {item.status === 'TODO' && (
                                          <Button
                                            size="sm"
                                            variant="secondary"
                                            loading={statusMut.isPending}
                                            onClick={() =>
                                              statusMut.mutate({
                                                itemId: item.itemId,
                                                status: 'IN_PROGRESS',
                                              })
                                            }
                                          >
                                            Bắt đầu học
                                          </Button>
                                        )}

                                        {item.status !== 'DONE' && item.status !== 'SKIPPED' && (
                                          <Button
                                            size="sm"
                                            loading={statusMut.isPending}
                                            onClick={() =>
                                              statusMut.mutate({
                                                itemId: item.itemId,
                                                status: 'COMPLETED',
                                              })
                                            }
                                          >
                                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                            Hoàn thành
                                          </Button>
                                        )}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      )}
    </div>
  );
}
