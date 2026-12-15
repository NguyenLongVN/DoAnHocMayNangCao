import React, { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch, isApiError } from '../lib/api-client';
import { formatStatusLabel } from '../lib/displayLabels';
import { formatDateTimeVi, formatPercent, formatScore } from '../lib/pkce';
import { useToastStore } from '../stores/toastStore';
import { Badge, Button, EmptyState, Input, Skeleton } from '../components/ui/Primitives';
import { MasteryBadge, classifyMasteryStatus } from '../components/ui/MasteryBadge';
import { DataTable } from '../components/ui/DataTable';
import { Modal } from '../components/ui/Modal';
import { DashboardKpiCards } from '../components/dashboard/DashboardKpiCards';

interface OverviewDto {
  classId: string;
  totalStudents: number;
  submittedStudents: number;
  submissionRate: number;
  avgScore: number;
  medianScore: number;
  avgDurationSeconds: number;
  scoreDistribution: Array<{ bucket: string; count: number }>;
}

interface HeatmapTopicDto {
  topic_id: string;
  topic_name: string;
  student_count: number;
  avg_mastery: number;
  median_mastery: number;
  weak_student_count: number;
}

interface AtRiskDto {
  student_id: string;
  full_name: string;
  email: string;
  gap_count: number;
  negative_trend: boolean;
}

interface QuizSummaryDto {
  id: string;
  title: string;
  status: string;
}

interface QuizViolationRow {
  attempt_id: string;
  student_id: string;
  full_name: string;
  email: string;
  violation_score: number;
  flagged: boolean;
  decision: 'VALID' | 'VOID';
  status: string;
  submitted_at?: string | null;
  active_event_count: number;
}

interface ViolationLogDto {
  id: number;
  attempt_id: string;
  violation_type: string;
  weight: number;
  severity: string;
  occurred_at: string;
  details?: unknown;
  dismissed: boolean;
  review_status: string;
}

function formatDurationMmSs(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}p ${String(s).padStart(2, '0')}s`;
}

export function TeacherDashboardPage() {
  const { classId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const activeTab = searchParams.get('tab') === 'violations' ? 'violations' : 'overview';
  const [selectedQuizId, setSelectedQuizId] = useState(searchParams.get('quizId') ?? '');
  const [selectedTopic, setSelectedTopic] = useState<HeatmapTopicDto | null>(null);
  const [reviewAttempt, setReviewAttempt] = useState<QuizViolationRow | null>(null);

  const [reopenExtraMin, setReopenExtraMin] = useState(10);
  const [reopenReason, setReopenReason] = useState('');

  const overviewQuery = useQuery({
    queryKey: ['dashboard-overview', classId],
    enabled: Boolean(classId),
    queryFn: () => apiFetch<OverviewDto>(`/api/v1/classes/${classId}/dashboard/overview`),
  });

  const heatmapQuery = useQuery({
    queryKey: ['dashboard-heatmap', classId],
    enabled: Boolean(classId),
    queryFn: () =>
      apiFetch<{ classId: string; topics: HeatmapTopicDto[] }>(
        `/api/v1/classes/${classId}/dashboard/heatmap`,
      ),
  });

  const atRiskQuery = useQuery({
    queryKey: ['dashboard-at-risk', classId],
    enabled: Boolean(classId),
    queryFn: () =>
      apiFetch<AtRiskDto[]>(`/api/v1/classes/${classId}/dashboard/at-risk-students`),
  });

  const quizzesQuery = useQuery({
    queryKey: ['quizzes', classId],
    enabled: Boolean(classId),
    queryFn: () => apiFetch<QuizSummaryDto[]>(`/api/v1/classes/${classId}/quizzes`),
  });

  useEffect(() => {
    if (!selectedQuizId && quizzesQuery.data && quizzesQuery.data.length > 0) {
      setSelectedQuizId(quizzesQuery.data[0].id);
    }
  }, [quizzesQuery.data, selectedQuizId]);

  const quizViolationsQuery = useQuery({
    queryKey: ['quiz-violations', selectedQuizId],
    enabled: activeTab === 'violations' && Boolean(selectedQuizId),
    queryFn: () =>
      apiFetch<QuizViolationRow[]>(`/api/v1/quizzes/${selectedQuizId}/violations`),
  });

  const attemptLogsQuery = useQuery({
    queryKey: ['attempt-violations', reviewAttempt?.attempt_id],
    enabled: Boolean(reviewAttempt?.attempt_id),
    queryFn: () =>
      apiFetch<ViolationLogDto[]>(
        `/api/v1/attempts/${reviewAttempt?.attempt_id}/violations`,
      ),
  });

  const dismissMut = useMutation({
    mutationFn: (logId: number) =>
      apiFetch(`/api/v1/violations/${logId}/dismiss`, { method: 'PATCH' }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã miễn trừ sự kiện vi phạm' });
      void qc.invalidateQueries({ queryKey: ['attempt-violations', reviewAttempt?.attempt_id] });
      void qc.invalidateQueries({ queryKey: ['quiz-violations', selectedQuizId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể miễn trừ vi phạm',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const decisionMut = useMutation({
    mutationFn: ({ attemptId, decision }: { attemptId: string; decision: 'VALID' | 'VOID' }) =>
      apiFetch(`/api/v1/attempts/${attemptId}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ decision }),
      }),
    onSuccess: (_res, vars) => {
      pushToast({
        tone: 'success',
        title:
          vars.decision === 'VOID'
            ? 'Đã hủy kết quả lượt thi (VOID)'
            : 'Đã xác nhận lượt thi hợp lệ (VALID)',
      });
      setReviewAttempt((prev) => (prev ? { ...prev, decision: vars.decision } : prev));
      void qc.invalidateQueries({ queryKey: ['quiz-violations', selectedQuizId] });
      void qc.invalidateQueries({ queryKey: ['dashboard-overview', classId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể cập nhật quyết định',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const reopenMut = useMutation({
    mutationFn: (attemptId: string) =>
      apiFetch(`/api/v1/attempts/${attemptId}/reopen`, {
        method: 'POST',
        body: JSON.stringify({
          extraMinutes: Number(reopenExtraMin),
          reason: reopenReason.trim() || 'Miễn trừ cảnh báo kỹ thuật & bù giờ thi',
        }),
      }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã mở lại bài thi và cộng thêm thời gian bù' });
      setReopenReason('');
      setReviewAttempt(null);
      void qc.invalidateQueries({ queryKey: ['quiz-violations', selectedQuizId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể mở lại lượt thi',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const setTab = (tab: 'overview' | 'violations') => {
    const next = new URLSearchParams(searchParams);
    if (tab === 'overview') next.delete('tab');
    else next.set('tab', 'violations');
    setSearchParams(next, { replace: true });
  };

  const ov = overviewQuery.data;
  const topics = heatmapQuery.data?.topics ?? [];
  const atRisk = atRiskQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            to={`/classes/${classId}`}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:underline"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại lớp học
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-[#0F172A]">Phân tích lớp học & Giám sát thi</h1>
        </div>

        <div className="flex rounded-lg border border-[#E2E8F0] bg-white p-1">
          <button
            type="button"
            onClick={() => setTab('overview')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold ${
              activeTab === 'overview'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <BarChart3 className="h-4 w-4" aria-hidden="true" />
            Tổng quan & Heatmap
          </button>
          <button
            type="button"
            onClick={() => setTab('violations')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold ${
              activeTab === 'violations'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            Quản lý vi phạm thi
          </button>
        </div>
      </div>

      {activeTab === 'overview' ? (
        <div className="space-y-6">
          {/* KPI Cards */}
          <DashboardKpiCards loading={overviewQuery.isLoading} overview={ov} />

          {/* Score Histogram + Heatmap */}
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6">
              <h2 className="text-base font-semibold text-[#0F172A]">Phân bố phổ điểm lớp</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">Số lượng bài thi hợp lệ theo từng khoảng điểm</p>

              <div className="mt-4 h-64 w-full">
                {(ov?.scoreDistribution ?? []).length === 0 ? (
                  <EmptyState
                    title="Chưa có dữ liệu điểm"
                    description="Biểu đồ phổ điểm sẽ hiển thị sau khi học sinh nộp bài kiểm tra."
                  />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ov?.scoreDistribution ?? []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="bucket" tick={{ fontSize: 12, fill: '#475569' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
                      <Tooltip />
                      <Bar dataKey="count" name="Số bài" fill="#1D4ED8" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#0F172A]">Heatmap độ thành thạo chủ đề</h2>
                  <p className="text-xs text-[#64748B]">Nhấn vào một chủ đề để xem chi tiết tỷ lệ học sinh yếu</p>
                </div>
                <Link
                  to={`/classes/${classId}/learning-paths`}
                  className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                >
                  Duyệt lộ trình AI →
                </Link>
              </div>

              {heatmapQuery.isLoading ? (
                <Skeleton className="h-52 w-full" />
              ) : topics.length === 0 ? (
                <EmptyState
                  title="Chưa có dữ liệu chủ đề"
                  description="Hãy gán chủ đề vào câu hỏi hoặc bài tập để thống kê Heatmap."
                />
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {topics.map((t) => {
                    const status = classifyMasteryStatus(
                      t.avg_mastery,
                      t.student_count > 0 ? 1 : 0,
                    );
                    return (
                      <button
                        key={t.topic_id}
                        type="button"
                        onClick={() => setSelectedTopic(t)}
                        className="flex flex-col items-start gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-left hover:border-[#1D4ED8] hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                      >
                        <span className="line-clamp-1 text-sm font-semibold text-[#0F172A]">
                          {t.topic_name}
                        </span>
                        <MasteryBadge status={status} score={t.avg_mastery} />
                        <span className="text-xs text-[#64748B]">
                          Học sinh yếu (GAP):{' '}
                          <strong className="font-mono-num text-[#B91C1C]">
                            {t.weak_student_count}
                          </strong>
                          /<span className="font-mono-num">{t.student_count}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* At-Risk Students */}
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">Học sinh cần hỗ trợ sớm (At-Risk)</h2>
                <p className="text-xs text-[#64748B]">
                  Học sinh có ≥ 2 chủ đề ở mức GAP hoặc điểm số giảm liên tiếp 3 bài kiểm tra gần nhất.
                </p>
              </div>
              <Badge tone={atRisk.length > 0 ? 'danger' : 'success'}>
                {atRisk.length} học sinh
              </Badge>
            </div>

            {atRiskQuery.isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : atRisk.length === 0 ? (
              <EmptyState
                title="Không có học sinh nào nằm trong nhóm cảnh báo"
                description="Tất cả học sinh đang giữ tiến độ ổn định."
              />
            ) : (
              <DataTable<AtRiskDto>
                rows={atRisk}
                rowKey={(s) => s.student_id}
                empty={<EmptyState title="Không có dữ liệu" description="" />}
                columns={[
                  {
                    key: 'name',
                    header: 'Học sinh',
                    render: (s) => (
                      <div>
                        <p className="font-semibold text-[#0F172A]">{s.full_name}</p>
                        <p className="text-xs text-[#64748B]">{s.email}</p>
                      </div>
                    ),
                  },
                  {
                    key: 'gap',
                    header: 'Số chủ đề GAP',
                    render: (s) => (
                      <Badge tone={s.gap_count >= 2 ? 'danger' : 'neutral'}>
                        <span className="font-mono-num">{s.gap_count}</span> chủ đề
                      </Badge>
                    ),
                  },
                  {
                    key: 'trend',
                    header: 'Cảnh báo xu hướng',
                    render: (s) =>
                      s.negative_trend ? (
                        <Badge tone="warning">
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                          Điểm giảm 3 bài liên tiếp
                        </Badge>
                      ) : (
                        <span className="text-xs text-[#64748B]">Ổn định</span>
                      ),
                  },
                ]}
              />
            )}
          </section>
        </div>
      ) : (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-[#E2E8F0] bg-white p-5">
            <div className="flex flex-col gap-1.5 min-w-[260px]">
              <label htmlFor="violation-quiz-select" className="text-sm font-medium text-[#0F172A]">
                Chọn bài kiểm tra cần kiểm tra vi phạm
              </label>
              <select
                id="violation-quiz-select"
                value={selectedQuizId}
                onChange={(e) => setSelectedQuizId(e.target.value)}
                className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm"
              >
                {(quizzesQuery.data ?? []).map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.title} ({formatStatusLabel(q.status)})
                  </option>
                ))}
              </select>
            </div>
            <p className="text-xs text-[#64748B]">
              Bạn có thể miễn trừ cảnh báo dương tính giả, hủy bài (VOID), hoặc mở lại bài thi kèm phút bù giờ.
            </p>
          </div>

          {!selectedQuizId ? (
            <EmptyState
              title="Lớp chưa có bài kiểm tra nào"
              description="Hãy tạo bài kiểm tra để theo dõi nhật ký vi phạm."
            />
          ) : quizViolationsQuery.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : (quizViolationsQuery.data ?? []).length === 0 ? (
            <EmptyState
              title="Không ghi nhận lượt thi vi phạm"
              description="Chưa có học sinh nào phát sinh điểm vi phạm trong bài kiểm tra này."
            />
          ) : (
            <DataTable<QuizViolationRow>
              rows={quizViolationsQuery.data ?? []}
              rowKey={(r) => r.attempt_id}
              empty={<EmptyState title="Không có vi phạm" description="" />}
              columns={[
                {
                  key: 'student',
                  header: 'Học sinh',
                  render: (r) => (
                    <div>
                      <p className="font-semibold text-[#0F172A]">{r.full_name}</p>
                      <p className="text-xs text-[#64748B]">{r.email}</p>
                    </div>
                  ),
                },
                {
                  key: 'score',
                  header: 'Điểm vi phạm',
                  render: (r) => (
                    <Badge tone={r.flagged ? 'danger' : 'warning'}>
                      <span className="font-mono-num">{r.violation_score}</span> ({r.active_event_count} sự kiện)
                    </Badge>
                  ),
                },
                {
                  key: 'decision',
                  header: 'Hiệu lực',
                  render: (r) => (
                    <Badge tone={r.decision === 'VOID' ? 'danger' : 'success'}>
                      {r.decision}
                    </Badge>
                  ),
                },
                {
                  key: 'submitted',
                  header: 'Trạng thái / Nộp lúc',
                  render: (r) => (
                    <span className="text-xs text-[#475569]">
                      {formatStatusLabel(r.status)} • {formatDateTimeVi(r.submitted_at)}
                    </span>
                  ),
                },
                {
                  key: 'action',
                  header: 'Thao tác',
                  render: (r) => (
                    <Button size="sm" variant="secondary" onClick={() => setReviewAttempt(r)}>
                      Xem log & Xử lý
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </section>
      )}

      {/* Topic Detail Modal */}
      <Modal
        open={Boolean(selectedTopic)}
        onClose={() => setSelectedTopic(null)}
        title={`Chi tiết chủ đề: ${selectedTopic?.topic_name ?? ''}`}
      >
        {selectedTopic && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-[#F8FAFC] p-3" title="Xác suất ước lượng học sinh đã nắm vững kiến thức (từ 0% đến 100%)">
                <p className="text-xs text-[#64748B]">Mức độ nắm vững trung bình</p>
                <p className="mt-1 font-mono-num text-xl font-bold text-[#0F172A]">
                  {formatPercent(selectedTopic.avg_mastery)}
                </p>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] p-3" title="Giá trị trung vị mức độ nắm vững kiến thức của cả lớp">
                <p className="text-xs text-[#64748B]">Mức độ nắm vững trung vị</p>
                <p className="mt-1 font-mono-num text-xl font-bold text-[#0F172A]">
                  {formatPercent(selectedTopic.median_mastery)}
                </p>
              </div>
              <div className="rounded-xl bg-[#FEF2F2] p-3">
                <p className="text-xs text-[#B91C1C]">Số học sinh yếu (GAP)</p>
                <p className="mt-1 font-mono-num text-xl font-bold text-[#B91C1C]">
                  {selectedTopic.weak_student_count}
                </p>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] p-3">
                <p className="text-xs text-[#64748B]">Học sinh có dữ liệu</p>
                <p className="mt-1 font-mono-num text-xl font-bold text-[#0F172A]">
                  {selectedTopic.student_count}
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <Link
                to="/question-bank"
                className="text-sm font-medium text-[#1D4ED8] hover:underline"
              >
                Mở ngân hàng câu hỏi bổ sung bài luyện →
              </Link>
            </div>
          </div>
        )}
      </Modal>

      {/* Attempt Violations Review Modal */}
      <Modal
        open={Boolean(reviewAttempt)}
        onClose={() => setReviewAttempt(null)}
        title={`Nhật ký vi phạm: ${reviewAttempt?.full_name ?? ''}`}
        maxWidth="max-w-3xl"
      >
        {reviewAttempt && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#0F172A]">
                  Quyết định hiện tại:{' '}
                  <Badge tone={reviewAttempt.decision === 'VOID' ? 'danger' : 'success'}>
                    {reviewAttempt.decision === 'VOID' ? 'Hủy kết quả' : 'Hợp lệ'}
                  </Badge>
                </p>
                <p className="text-xs text-[#64748B]">
                  Trạng thái bài thi: {formatStatusLabel(reviewAttempt.status)} • Điểm vi phạm:{' '}
                  <span className="font-mono-num font-bold">{reviewAttempt.violation_score}</span>
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={decisionMut.isPending}
                  onClick={() =>
                    decisionMut.mutate({ attemptId: reviewAttempt.attempt_id, decision: 'VALID' })
                  }
                >
                  <CheckCircle2 className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
                  Đánh dấu VALID
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={decisionMut.isPending}
                  onClick={() =>
                    decisionMut.mutate({ attemptId: reviewAttempt.attempt_id, decision: 'VOID' })
                  }
                >
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  Hủy bài (VOID)
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-[#0F172A]">Danh sách sự kiện ghi nhận</h3>
              {attemptLogsQuery.isLoading ? (
                <Skeleton className="h-32 w-full" />
              ) : (attemptLogsQuery.data ?? []).length === 0 ? (
                <p className="text-sm text-[#64748B]">Không có log vi phạm.</p>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0]">
                  {(attemptLogsQuery.data ?? []).map((log) => (
                    <div
                      key={log.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <Badge
                            tone={
                              log.dismissed
                                ? 'neutral'
                                : log.severity === 'HIGH'
                                  ? 'danger'
                                  : 'warning'
                            }
                          >
                            {log.violation_type}
                          </Badge>
                          <span className="font-mono-num text-xs text-[#475569]">
                            +{log.weight}đ ({log.severity})
                          </span>
                          {log.dismissed && <Badge tone="neutral">Đã miễn trừ</Badge>}
                        </div>
                        <p className="mt-1 text-xs text-[#64748B]">
                          Thời điểm: {formatDateTimeVi(log.occurred_at)}
                        </p>
                      </div>

                      {!log.dismissed && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={dismissMut.isPending}
                          onClick={() => dismissMut.mutate(log.id)}
                        >
                          Miễn trừ (Dismiss)
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* UC-06 Reopen with Extra Minutes */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#EFF6FF]/60 p-4 space-y-3">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#0F172A]">
                <RotateCcw className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                Mở lại bài thi & Bù giờ (UC-06)
              </h3>
              <div className="flex flex-wrap items-end gap-3">
                <Input
                  label="Số phút bù thêm"
                  type="number"
                  min={1}
                  max={120}
                  value={reopenExtraMin}
                  onChange={(e) => setReopenExtraMin(Number(e.target.value))}
                  className="w-32 font-mono-num"
                />
                <div className="min-w-[220px] flex-1">
                  <Input
                    label="Lý do mở lại (ghi Audit Log)"
                    value={reopenReason}
                    onChange={(e) => setReopenReason(e.target.value)}
                    placeholder="Sự cố mạng / Cảnh báo nhầm…"
                  />
                </div>
                <Button
                  loading={reopenMut.isPending}
                  onClick={() => reopenMut.mutate(reviewAttempt.attempt_id)}
                >
                  Mở lại & Bù giờ
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
