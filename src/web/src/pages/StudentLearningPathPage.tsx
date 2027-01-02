import { formatSourceLabel, formatPathItemTypeLabel } from '../lib/displayLabels';
import {
  parseLearningPathSummary,
  resolvePedagogicalGroup,
  type PedagogicalGroup,
} from '../lib/learningPathSummary';
import { QueryError } from '../components/ui/QueryError';
import React, { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Compass,
  Play,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { useBackNavigation } from '../lib/navigation';
import { formatStatusLabel } from '../lib/displayLabels';
import { formatDateTimeVi, formatPercent } from '../lib/pkce';
import { useToastStore } from '../stores/toastStore';
import { Badge, Button, EmptyState, Skeleton } from '../components/ui/Primitives';
import { type MasteryThresholds, MASTERY, MasteryBadge, classifyMasteryStatus } from '../components/ui/MasteryBadge';

interface PathDto {
  id: string;
  title: string;
  goalSummary?: string | null;
  status: string;
  source: string;
  publishedAt?: string | null;
  rowVersion: number;
}

interface PathItemDto {
  id: string;
  learning_path_id: string;
  topic_id: string;
  target_material_id?: string | null;
  target_quiz_id?: string | null;
  item_type: 'REVIEW_MATERIAL' | 'PRACTICE_QUIZ' | 'REMEDIAL_ASSIGNMENT';
  priority_order: number;
  reason?: string | null;
  status: 'TODO' | 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';
  completed_at?: string | null;
  material_status?: 'AVAILABLE' | 'UNAVAILABLE' | null;
  pedagogicalGroup?: PedagogicalGroup | null;
}

interface MasteryDto {
  id: string;
  topicId: string;
  masteryScore: number;
  previousMasteryScore?: number | null;
  trend: number;
  consecutiveStrongCount: number;
  confidenceLevel: number;
  totalAttempts: number;
  correctCount: number;
}

interface PracticeResponse {
  practiceAvailable: boolean;
  attemptId?: string;
  quizId?: string;
  attemptMode?: string;
  targetMaxDifficulty?: number;
  fallbackMaterialId?: string | null;
  message?: string;
}

export function StudentLearningPathPage() {
  const { classId = '' } = useParams();
  const backNav = useBackNavigation(classId ? `/classes/${classId}` : '/classes');
  const location = useLocation();
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const initialTab = location.pathname.endsWith('/my-progress') ? 'progress' : 'path';
  const [tab, setTab] = useState<'path' | 'progress'>(initialTab);
  const [practiceFallback, setPracticeFallback] = useState<{
    itemId: string;
    message: string;
    fallbackMaterialId?: string | null;
  } | null>(null);

  const pathQuery = useQuery({
    queryKey: ['my-learning-path', classId],
    enabled: Boolean(classId),
    queryFn: () =>
      apiFetch<{ path: PathDto | null; items: PathItemDto[] }>(
        `/api/v1/classes/${classId}/my-learning-path`,
      ),
  });

  const classQuery = useQuery({
    queryKey: ['class', classId],
    enabled: Boolean(classId),
    queryFn: () => apiFetch<{ id: string; subjectId: string }>(`/api/v1/classes/${classId}`),
  });

  const subjectId = classQuery.data?.subjectId ?? '';

  const topicsQuery = useQuery({
    queryKey: ['topics', subjectId],
    enabled: Boolean(subjectId),
    queryFn: () => apiFetch<Array<{ id: string; name: string }>>(`/api/v1/topics?subjectId=${subjectId}`),
  });

  const topicNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of topicsQuery.data ?? []) {
      map.set(t.id, t.name);
    }
    return map;
  }, [topicsQuery.data]);

  const progressQuery = useQuery({
    queryKey: ['my-progress', classId],
    enabled: Boolean(classId),
    queryFn: () =>
      apiFetch<{
        classId: string;
        studentId: string;
        thresholds?: MasteryThresholds;
        topicCount: number;
        avgMastery: number;
        masteries: MasteryDto[];
      }>(`/api/v1/classes/${classId}/my-progress`),
  });

  const statusMut = useMutation({
    mutationFn: ({
      itemId,
      status,
    }: {
      itemId: string;
      status: 'TODO' | 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';
    }) =>
      apiFetch(`/api/v1/learning-path-items/${itemId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã cập nhật tiến độ mục học tập' });
      void qc.invalidateQueries({ queryKey: ['my-learning-path', classId] });
      void qc.invalidateQueries({ queryKey: ['student-hub-overview'] });
      void qc.invalidateQueries({ queryKey: ['student-schedule'] });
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
      apiFetch<PracticeResponse>(`/api/v1/learning-path-items/${itemId}/practice`, {
        method: 'POST',
      }),
    onSuccess: (res, itemId) => {
      if (res.practiceAvailable && res.attemptId) {
        setPracticeFallback(null);
        navigate(`/attempts/${res.attemptId}`);
        return;
      }
      setPracticeFallback({
        itemId,
        message:
          res.message ||
          'Chưa đủ câu hỏi phù hợp trong ngân hàng cho chủ đề này. Bạn có thể ôn lại học liệu gợi ý.',
        fallbackMaterialId: res.fallbackMaterialId,
      });
      pushToast({
        tone: 'info',
        title: 'Chưa có bài luyện tập phù hợp',
        description: res.message || 'Hãy ôn lại học liệu liên quan.',
      });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể mở luyện tập',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const path = pathQuery.data?.path ?? null;
  const items = pathQuery.data?.items ?? [];

  const parsedGoal = useMemo(() => parseLearningPathSummary(path?.goalSummary), [path?.goalSummary]);

  const grouped = useMemo(() => {
    const add: PathItemDto[] = [];
    const reinforce: PathItemDto[] = [];
    for (const item of items) {
      const group = resolvePedagogicalGroup(item.topic_id, item.pedagogicalGroup, parsedGoal.stepGroups);
      if (group === 'ADD') add.push(item);
      else reinforce.push(item);
    }
    return { add, reinforce };
  }, [items, parsedGoal.stepGroups]);
  const masteries = progressQuery.data?.masteries ?? [];
  if (classQuery.isError) return <QueryError query={classQuery} label="lớp học" />;
  if (topicsQuery.isError) return <QueryError query={topicsQuery} label="chủ đề" />;
  const thresholds = progressQuery.data?.thresholds ?? MASTERY;
  const hasInsufficientData = masteries.some((m) => m.confidenceLevel < thresholds.confidence);

  return (
    <div className="mx-auto min-w-0 max-w-7xl space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            to={backNav.to}
            onClick={backNav.onClick}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-300 dark:hover:bg-[#1D2738] dark:hover:text-indigo-300"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại lớp học
          </Link>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-[#0F172A] dark:text-slate-100">Lộ trình cá nhân hóa &amp; Tiến độ</h1>
        </div>

        <div className="flex rounded-xl border border-[#E2E8F0] bg-white p-1 dark:border-[#242B35] dark:bg-[#131A24]">
          <button
            type="button"
            onClick={() => setTab('path')}
            className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors ${
              tab === 'path' ? 'bg-indigo-600 text-white shadow-xs' : 'text-[#475569] hover:text-[#0F172A] dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            Lộ trình học tập
          </button>
          <button
            type="button"
            onClick={() => setTab('progress')}
            className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors ${
              tab === 'progress' ? 'bg-indigo-600 text-white shadow-xs' : 'text-[#475569] hover:text-[#0F172A] dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            Tiến độ nắm vững kiến thức
          </button>
        </div>
      </div>

      {tab === 'path' ? (
        pathQuery.isError ? <QueryError query={pathQuery} label="lộ trình" /> : pathQuery.isLoading ? (
          <Skeleton className="h-48 w-full" />
        ) : !path ? (
          <EmptyState
            icon={<Compass className="h-10 w-10 text-[#64748B]" aria-hidden="true" />}
            title="Chưa có lộ trình được giáo viên duyệt"
            description="Sau khi bạn hoàn thành bài kiểm tra và giáo viên duyệt bản nháp lộ trình AI, các bước ôn tập cá nhân hóa sẽ hiển thị tại đây."
          />
        ) : (
          <div className="space-y-6">
            {path.source === 'RULE_BASED' && (
              <div className="flex items-start gap-3 rounded-xl border border-[#FDE68A] bg-[#FEF3C7] p-4 text-sm text-[#92400E]">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Gợi ý tự động</p>
                  <p className="text-xs">
                    Lộ trình này được tổng hợp theo quy tắc độ thành thạo và điều kiện tiên quyết trong lúc mô hình AI tạm bận hoặc dữ liệu còn ít.
                  </p>
                </div>
              </div>
            )}

            {hasInsufficientData && (
              <div className="flex items-start gap-3 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-4 text-sm text-[#334155]">
                <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
                <p>
                  Một số chủ đề vẫn ở mức <strong>Chưa đủ dữ liệu</strong> (độ tin cậy &lt; {thresholds.confidence.toLocaleString('vi-VN', { minimumFractionDigits: 2 })}). Hãy làm thêm bài tập hoặc luyện tập thích ứng để hệ thống đo lường chính xác hơn.
                </p>
              </div>
            )}

            <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs space-y-3 dark:border-[#242B35] dark:bg-[#131A24]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-[#0F172A] dark:text-slate-100">{path.title}</h2>
                <div className="flex items-center gap-2">
                  <Badge tone={path.source === 'RULE_BASED' ? 'warning' : 'info'}>
                    Nguồn · {formatSourceLabel(path.source)}
                  </Badge>
                  {path.publishedAt && (
                    <span className="text-xs text-[#64748B] dark:text-slate-400">
                      Duyệt lúc {formatDateTimeVi(path.publishedAt)}
                    </span>
                  )}
                </div>
              </div>
              {parsedGoal.summary && (
                <p className="text-sm leading-relaxed text-[#334155] dark:text-slate-300">{parsedGoal.summary}</p>
              )}
              {Boolean(parsedGoal.strengths?.length || parsedGoal.weaknesses?.length) && (
                <div className="grid gap-3 pt-2 sm:grid-cols-2">
                  {parsedGoal.strengths && parsedGoal.strengths.length > 0 && (
                    <div className="rounded-xl bg-[#DCFCE7]/50 p-3 text-xs text-[#14532D]">
                      <p className="font-semibold">Điểm mạnh nổi bật</p>
                      <ul className="mt-1 list-disc pl-4 space-y-0.5">
                        {parsedGoal.strengths.map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {parsedGoal.weaknesses.length > 0 && (
                    <div className="rounded-xl bg-[#FEE2E2]/50 p-3 text-xs text-[#7F1D1D]">
                      <p className="font-semibold">Chủ đề cần ưu tiên bổ sung</p>
                      <ul className="mt-1 list-disc pl-4 space-y-1">
                        {parsedGoal.weaknesses.map((w, i) => {
                          const label = w.topicName || (w.topicId ? topicNameMap.get(w.topicId) : '');
                          return (
                            <li key={w.topicId ?? i}>
                              {label ? <strong>{label}: </strong> : null}
                              <span>{w.explanation}</span>
                              {w.commonMistakes.length > 0 && (
                                <span className="mt-0.5 block text-[11px] opacity-90">
                                  Lỗi thường gặp: {w.commonMistakes.join(' • ')}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </section>

            {[
              {
                key: 'ADD',
                title: 'Kiến thức cần bổ sung',
                subtitle: 'Ưu tiên lấp lỗ hổng kiến thức nền tảng trước theo thứ tự tiên quyết.',
                badgeTone: 'danger' as const,
                badgeLabel: 'Cần bổ sung',
                rows: grouped.add,
              },
              {
                key: 'REINFORCE',
                title: 'Kiến thức cần củng cố',
                subtitle: 'Ôn luyện thêm để nâng độ vững chắc và tránh quên kiến thức.',
                badgeTone: 'warning' as const,
                badgeLabel: 'Cần củng cố',
                rows: grouped.reinforce,
              },
            ].map(
              (group) =>
                group.rows.length > 0 && (
                  <section key={group.key} className="space-y-3">
                    <div>
                      <h3 className="text-base font-semibold text-[#0F172A]">{group.title}</h3>
                      <p className="text-xs text-[#64748B]">{group.subtitle}</p>
                    </div>
                    <div className="space-y-3">
                      {group.rows.map((item) => {
                        const isUnavailable = item.material_status === 'UNAVAILABLE';
                        const isFallbackHit = practiceFallback?.itemId === item.id;
                        return (
                          <div
                            key={item.id}
                            className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono-num text-xs font-bold text-[#64748B]">
                                  #{item.priority_order}
                                </span>
                                <Badge tone={group.badgeTone}>{group.badgeLabel}</Badge>
                                <Badge tone="neutral">{formatPathItemTypeLabel(item.item_type)}</Badge>
                                <Badge
                                  tone={
                                    item.status === 'COMPLETED'
                                      ? 'success'
                                      : item.status === 'IN_PROGRESS'
                                        ? 'info'
                                        : 'neutral'
                                  }
                                >
                                  {formatStatusLabel(item.status)}
                                </Badge>
                                {isUnavailable && (
                                  <Badge tone="danger">Học liệu không còn khả dụng</Badge>
                                )}
                              </div>
                              <span className="text-xs font-medium text-[#475569]">
                                Chủ đề: <strong className="text-[#0F172A]">{topicNameMap.get(item.topic_id) ?? 'Chủ đề học tập'}</strong>
                              </span>
                            </div>

                            {item.reason && (
                              <p className="text-sm text-[#0F172A]">{item.reason}</p>
                            )}

                            {isFallbackHit && practiceFallback && (
                              <div className="rounded-lg border border-[#FDE68A] bg-[#FEF3C7] p-3 text-xs text-[#92400E]">
                                {practiceFallback.message}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <Button
                                size="sm"
                                loading={practiceMut.isPending}
                                onClick={() => practiceMut.mutate(item.id)}
                              >
                                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                                Luyện tập ngay
                              </Button>

                              {item.target_material_id && !isUnavailable && (
                                <Link
                                  to={`/classes/${classId}?tab=materials&materialId=${encodeURIComponent(item.target_material_id)}`}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                                >
                                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                                  Mở học liệu
                                </Link>
                              )}

                              {item.status === 'TODO' && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() =>
                                    statusMut.mutate({ itemId: item.id, status: 'IN_PROGRESS' })
                                  }
                                >
                                  Bắt đầu học
                                </Button>
                              )}
                              {item.status !== 'COMPLETED' && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() =>
                                    statusMut.mutate({ itemId: item.id, status: 'COMPLETED' })
                                  }
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                                  Hoàn thành
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ),
            )}
          </div>
        )
      ) : (
        <section className="space-y-4">
          {progressQuery.isError ? <QueryError query={progressQuery} label="tiến độ" /> : progressQuery.isLoading ? (
            <Skeleton className="h-48 w-full" />
          ) : masteries.length === 0 ? (
            <EmptyState
              icon={<TrendingUp className="h-10 w-10 text-[#64748B]" aria-hidden="true" />}
              title="Chưa có dữ liệu đánh giá"
              description="Hãy nộp bài tập hoặc hoàn thành bài kiểm tra để hệ thống đánh giá mức độ nắm vững kiến thức theo từng chủ đề."
            />
          ) : (
            <>
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-[#64748B]">Trung bình toàn môn</p>
                  <p className="font-mono-num text-2xl font-bold text-[#0F172A]">
                    {formatPercent(progressQuery.data?.avgMastery ?? 0)}
                  </p>
                </div>
                <div className="text-sm text-[#475569]">
                  Tổng số chủ đề đã theo dõi:{' '}
                  <strong className="font-mono-num text-[#0F172A]">
                    {progressQuery.data?.topicCount ?? 0}
                  </strong>
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                {masteries.map((m) => {
                  const status = classifyMasteryStatus(m.masteryScore, m.confidenceLevel, thresholds);
                  return (
                    <div
                      key={m.id}
                      className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#0F172A]">
                          {topicNameMap.get(m.topicId) ?? 'Chủ đề học tập'}
                        </span>
                        <MasteryBadge status={status} score={m.masteryScore} />
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-1 text-xs text-[#475569]">
                        <div title="Mức độ đầy đủ của dữ liệu để hệ thống đưa ra đánh giá (từ 0% đến 100%)">
                          Độ tin cậy đánh giá:{' '}
                          <strong className="font-mono-num text-[#0F172A]">
                            {Math.round(m.confidenceLevel * 100)}%
                          </strong>
                        </div>
                        <div>
                          Xu hướng:{' '}
                          <strong
                            className={`font-mono-num ${
                              m.trend >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                            }`}
                          >
                            {m.trend >= 0 ? '+' : ''}
                            {(m.trend * 100).toFixed(1)}%
                          </strong>
                        </div>
                        <div>
                          Đúng/Tổng:{' '}
                          <strong className="font-mono-num text-[#0F172A]">
                            {m.correctCount}/{m.totalAttempts}
                          </strong>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
