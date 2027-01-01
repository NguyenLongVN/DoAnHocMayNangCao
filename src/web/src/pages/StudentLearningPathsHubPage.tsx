import { SubjectMark, subjectKind } from '../components/class/SubjectMark';
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Compass,
  Play,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import {
  formatSourceLabel,
  formatLearningItemStatusLabel,
  formatPathItemTypeLabel,
} from '../lib/displayLabels';
import { formatDateTimeVi, formatPercent } from '../lib/pkce';
import { useToastStore } from '../stores/toastStore';
import { useRowFeedback } from '../hooks/useRowFeedback';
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

export function StudentLearningPathsHubPage() {
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const [subjectId, setSubjectId] = useState('');
  const [classId, setClassId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [recentItem, markCompleted] = useRowFeedback();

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
    onSuccess: (_, { itemId, status }) => {
      pushToast({ tone: 'success', title: 'Đã cập nhật tiến độ mục học tập' });
      void qc.invalidateQueries({ queryKey: ['student-hub-overview'] }).then(() => {
        if (status === 'COMPLETED') markCompleted(itemId);
      });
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
  const subjectOptions = useMemo(
    () =>
      knownSubjects.length > 0
        ? knownSubjects
        : (data?.subjects ?? []).map((s) => ({ subjectId: s.subjectId, subjectName: s.subjectName })),
    [knownSubjects, data?.subjects],
  );
  const classOptions = useMemo(
    () =>
      knownClasses.length > 0
        ? knownClasses
        : (data?.classes ?? []).map((c) => ({
            classId: c.classId,
            className: c.className,
            subjectId: c.subjectId,
          })),
    [knownClasses, data?.classes],
  );
  const visibleClassesForFilter = useMemo(
    () => (subjectId ? classOptions.filter((c) => c.subjectId === subjectId) : classOptions),
    [classOptions, subjectId],
  );

  const filtered = Boolean(subjectId || classId || statusFilter);
  const showFilters = filtered || !!summary?.totalPublishedPaths;
  const reset = () => {
    setSubjectId('');
    setClassId('');
    setStatusFilter('');
  };

  return (
    <div className="lesson-page study-plan">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1>Lộ trình học tập</h1>
        <Link to="/my-schedule" className="lesson-link">Xem lịch học <ArrowRight size={16} /></Link>
      </div>

      {showFilters && <details className="plan-tools" open={filtered || undefined}>
        <summary>Lọc theo môn, lớp và trạng thái</summary>
      {/* Quick Filters */}
      <div className="path-filters">
        <div className="flex min-w-0 flex-col gap-1">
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
            {subjectOptions.map((s) => (
              <option key={s.subjectId} value={s.subjectId}>
                {s.subjectName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 flex-col gap-1">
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

        <div className="flex min-w-0 flex-col gap-1">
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

        {filtered && !!summary?.totalPublishedPaths && <button className="lesson-link" onClick={reset}>Xóa bộ lọc</button>}
      </details>}
      {overviewQuery.isError ? (
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C]">
          Không thể tải lộ trình. <button className="lesson-link" onClick={() => void overviewQuery.refetch()}>Thử lại</button>
        </div>
      ) : overviewQuery.isLoading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : filtered && !data?.summary.totalPublishedPaths ? (
        <div className="lesson-empty">
          <h2>Không có lộ trình phù hợp</h2>
          <Button variant="secondary" onClick={reset}>Xóa bộ lọc</Button>
        </div>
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
        <section className="waiting-plan">
          <div>
            <p className="lesson-kicker">Lộ trình cá nhân</p>
            <h2>Chưa có lộ trình được duyệt</h2>
            <p className="lesson-caption">Khi giáo viên duyệt, các chủ đề cần ôn sẽ hiện ở đây. Trong lúc chờ, bạn có thể học từ tài liệu của lớp.</p>
          </div>
          <div>
            <h3 className="lesson-section">Học liệu theo lớp</h3>
            {data.classes.map(c => (
              <Link key={c.classId} to={'/classes/' + c.classId + '?tab=materials'} data-subject={subjectKind(c.subjectCode)}>
                <SubjectMark code={c.subjectCode}/>
                <div><strong>{c.className}</strong><p className="lesson-caption">{c.teacherName}</p></div>
                <ArrowRight size={18} aria-hidden="true"/>
              </Link>
            ))}
          </div>
        </section>
      ) : (
        <div className="space-y-6">
          {data.priorityQueue.length > 0 && (
            <section className="path-lead" data-subject={subjectKind(data.priorityQueue[0].subjectCode)}>
              <div>
                <h2 className="lesson-kicker">Ưu tiên học ngay</h2>
                {data.priorityQueue.slice(0, 1).map(item => (
                  <div key={item.itemId}>
                    <h3>{item.topicName}</h3>
                    <p className="lesson-caption">{item.className}{item.estimatedMinutes > 0 && ' · ' + item.estimatedMinutes + ' phút'}</p>
                    <div className="plan-reason mt-3 flex flex-wrap items-center gap-2">
                      <MasteryBadge status={item.masteryStatus} score={item.masteryScore ?? undefined}/>
                      {item.reason && <p className="text-sm">{item.reason}</p>}
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Link className="lesson-primary" to={item.materialIds.length
                        ? '/classes/' + item.classId + '?tab=materials&materialId=' + encodeURIComponent(item.materialIds[0])
                        : '/classes/' + item.classId + '/my-learning-path'}>
                        {item.materialIds.length ? 'Mở học liệu' : 'Vào học'} <ArrowRight size={16}/>
                      </Link>
                      {item.hasPractice && <Button variant="secondary" loading={practiceMut.isPending} onClick={() => practiceMut.mutate(item.itemId)}>Luyện tập</Button>}
                    </div>
                  </div>
                ))}
              </div>
              <div className="path-upcoming">
                <h3 className="font-semibold">{data.priorityQueue.length > 1 ? 'Ôn tiếp theo' : 'Tiến độ học tập'}</h3>
                {data.priorityQueue.slice(1).map(item => (
                  <Link key={item.itemId} to={'/classes/' + item.classId + '/my-learning-path'}>
                    <strong>{item.topicName}</strong>
                    <span className="lesson-caption">{item.className}{item.estimatedMinutes > 0 && ' · ' + item.estimatedMinutes + ' phút'}</span>
                  </Link>
                ))}
                {summary && summary.totalItems > 0 && <p className="lesson-caption">
                  {summary.completedItems > 0 && <>Đã học {summary.completedItems}/{summary.totalItems} mục · <span>{summary.completionRate}%</span></>}
                  {summary.totalEstimatedMinutesRemaining > 0 && <>{summary.completedItems > 0 && ' · '}Còn <span>{summary.totalEstimatedMinutesRemaining} phút</span> ôn tập</>}
                </p>}
              </div>
            </section>
          )}

          {!data.priorityQueue.length && summary && summary.totalItems > 0 && (
            <p className="lesson-caption">Đã học {summary.completedItems}/{summary.totalItems} mục · {summary.completionRate}%</p>
          )}
          {/* Grouped by Subject -> Class */}
          <section className="space-y-6">
            {data.subjects.slice().sort((a, b) => Number(b.classes.some(c => c.publishedPath)) - Number(a.classes.some(c => c.publishedPath))).map((subj) => {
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
                  className="plan-subject space-y-4" data-subject={subjectKind(subj.subjectCode)}
                >
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-lg font-bold text-[#0F172A]">{subj.subjectName}</h2>
                        <span className="lesson-caption">{subj.classCount} lớp</span>
                      </div>
                      <p className="mt-1 text-xs text-[#475569]">
                        Mức nắm vững trung bình{' '}
                        <strong className="text-[#0F172A]">
                          {formatPercent(subj.avgMastery)}
                        </strong>{' '}
                        {subj.remainingItemsCount > 0 && <>· Còn {subj.remainingItemsCount} mục chưa hoàn thành</>}
                      </p>
                    </div>

                    {subjectTotal > 0 && <div className="w-full sm:w-56">
                      <div className="flex items-center justify-between text-xs font-medium text-[#475569]">
                        <span>Tiến độ môn</span>
                        <span className="tabular-nums text-[#0F172A]">
                          {subjectCompleted}/{subjectTotal} ({subjectPct}%)
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]"
                        role="progressbar" aria-label={`Tiến độ môn ${subj.subjectName}`}
                        aria-valuemin={0} aria-valuemax={subjectTotal} aria-valuenow={subjectCompleted}
                        aria-valuetext={`${subjectCompleted}/${subjectTotal} mục (${subjectPct}%)`}>
                        <div
                          className="plan-progress h-full rounded-full bg-[#047857]"
                          style={{ transform: `scaleX(${subjectCompleted / subjectTotal})` }}
                        />
                      </div>
                    </div>}
                  </div>

                  <div className="space-y-4">
                    {subj.classes.map((cls) => {
                      const lp = cls.publishedPath;
                      const summaryText = parseSummaryText(lp?.summary);
                      return (
                        <div
                          key={cls.classId}
                          className="space-y-3 border-b border-slate-100 pb-4 last:border-0 last:pb-0"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h3 className="text-base font-bold text-[#0F172A]">{cls.className}</h3>
                              <p className="text-xs text-[#475569]">
                                Giáo viên: {cls.teacherName}
                                {lp?.publishedAt && <span className="block sm:inline"> · Duyệt lúc {formatDateTimeVi(lp.publishedAt)}</span>}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {lp && (
                                <Badge tone={lp.source === 'RULE_BASED' ? 'warning' : 'info'}>
                                  {formatSourceLabel(lp.source)}
                                </Badge>
                              )}
                              <Link
                                to={lp ? `/classes/${cls.classId}/my-learning-path` : `/classes/${cls.classId}?tab=materials`}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                              >
                                <span>{lp ? 'Chi tiết lộ trình' : 'Xem học liệu'}</span>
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
                                <p className="lesson-caption">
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
                                      className="plan-step"
                                      data-recent={(recentItem === item.itemId && item.status === 'DONE') || undefined}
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
                                          <span className="lesson-caption">{formatPathItemTypeLabel(item.itemType)}</span>
                                          <span className="text-xs text-[#64748B]">
                                            ~{item.estimatedMinutes} phút
                                          </span>
                                        </div>
                                        {item.reason && (
                                          <p className="text-xs text-[#475569]">{item.reason}</p>
                                        )}
                                      </div>

                                      <div className="flex flex-wrap items-center gap-2">
                                        {item.materialIds.length > 0 && (
                                          <Link
                                            to={`/classes/${cls.classId}?tab=materials&materialId=${encodeURIComponent(item.materialIds[0])}`}
                                            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                                          >
                                            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                                            Mở học liệu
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
                                            variant="ghost"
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
