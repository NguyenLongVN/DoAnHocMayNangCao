import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Clock, Download, FileText, Users } from 'lucide-react';
import { apiFetch, isApiError } from '../../lib/api-client';
import { formatQuestionTypeLabel } from '../../lib/displayLabels';
import { formatDateTimeVi, formatScore } from '../../lib/pkce';
import { useToastStore } from '../../stores/toastStore';
import { RichContentRenderer } from '../assignment/RichContentRenderer';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../ui/Primitives';

export type QuizGradingStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'SUBMITTED_PENDING'
  | 'PARTIALLY_GRADED'
  | 'GRADED';

export interface QuizSubmissionStudentRow {
  studentId: string;
  fullName: string;
  email: string;
  attemptId?: string | null;
  attemptNumber?: number | null;
  attemptStatus?: string | null;
  gradingStatus: QuizGradingStatus;
  startedAt?: string | null;
  submittedAt?: string | null;
  totalQuestions: number;
  answeredCount: number;
  mcqScore?: number | null;
  essayScore?: number | null;
  totalScore?: number | null;
  maxScore: number;
  needsManualGrading: boolean;
  essayTotalCount: number;
  essayGradedCount: number;
  essayPendingCount: number;
}

export interface QuizSubmissionsOverviewResponse {
  quizId: string;
  quizTitle: string;
  classId: string;
  maxScore: number;
  quizStatus: string;
  students: QuizSubmissionStudentRow[];
}

interface ReviewOption {
  id: string;
  label?: string;
  content: string;
}

export interface AttemptReviewItem {
  answerId?: string | null;
  snapshotId: string;
  position: number;
  type: string;
  interactionType?: string | null;
  contentSnapshot: string;
  maxPoints: number;
  optionsSnapshot?: ReviewOption[] | null;
  correctOptionIds: string[];
  selectedOptionIds: string[];
  textAnswer?: string | null;
  structuredAnswer?: { fileKey?: string; fileName?: string; fileSizeBytes?: number } | null;
  acceptedAnswers?: unknown;
  gradingRubric?: unknown;
  explanation?: string | null;
  status: string;
  awardedPoints?: number | null;
  isCorrect?: boolean | null;
  graderFeedback?: string | null;
  gradedAt?: string | null;
  isManual: boolean;
}

export interface AttemptTeacherReviewResponse {
  attemptId: string;
  quizId: string;
  quizTitle: string;
  classId: string;
  className: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  attemptNumber: number;
  status: string;
  gradingStatus: QuizGradingStatus;
  startedAt: string;
  submittedAt?: string | null;
  maxScore: number;
  mcqScore?: number | null;
  essayScore?: number | null;
  finalScore?: number | null;
  needsManualGrading: boolean;
  essayTotalCount: number;
  essayGradedCount: number;
  essayPendingCount: number;
  items: AttemptReviewItem[];
}

type FilterMode = 'ALL' | 'NOT_STARTED' | 'IN_PROGRESS' | 'NEEDS_GRADING' | 'GRADED';

function statusBadge(status: QuizGradingStatus) {
  switch (status) {
    case 'NOT_STARTED':
      return <Badge tone="neutral">Chưa làm bài</Badge>;
    case 'IN_PROGRESS':
      return <Badge tone="info">Đang làm bài</Badge>;
    case 'SUBMITTED_PENDING':
      return <Badge tone="warning">Đã nộp - Chờ chấm</Badge>;
    case 'PARTIALLY_GRADED':
      return <Badge tone="warning">Đã chấm một phần</Badge>;
    case 'GRADED':
      return <Badge tone="success">Đã chấm xong</Badge>;
  }
}

function parseRubricDisplay(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') return raw.trim() || null;
  if (typeof raw === 'object' && raw !== null && 'criteria' in raw) {
    const c = (raw as { criteria?: unknown }).criteria;
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  if (Array.isArray(raw)) {
    const vals = raw.map((x) => String(x)).filter(Boolean);
    return vals.length > 0 ? vals.join(', ') : null;
  }
  try {
    return JSON.stringify(raw);
  } catch {
    return null;
  }
}

interface Props {
  quizId: string;
  readOnly?: boolean;
}

export function QuizSubmissionsPanel({ quizId, readOnly = false }: Props) {
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const [filter, setFilter] = useState<FilterMode>('ALL');
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(null);
  const [gradeInputs, setGradeInputs] = useState<Record<string, { points: string; feedback: string }>>({});
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['quiz-submissions', quizId],
    queryFn: () => apiFetch<QuizSubmissionsOverviewResponse>(`/api/v1/quizzes/${quizId}/submissions`),
  });

  const reviewQuery = useQuery({
    queryKey: ['attempt-review', selectedAttemptId],
    enabled: Boolean(selectedAttemptId),
    queryFn: () => apiFetch<AttemptTeacherReviewResponse>(`/api/v1/attempts/${selectedAttemptId}/review`),
  });

  useEffect(() => {
    if (!reviewQuery.data) return;
    const next: Record<string, { points: string; feedback: string }> = {};
    for (const item of reviewQuery.data.items) {
      if (item.answerId && item.isManual) {
        next[item.answerId] = {
          points: item.awardedPoints != null ? String(item.awardedPoints) : '',
          feedback: item.graderFeedback ?? '',
        };
      }
    }
    setGradeInputs(next);
  }, [reviewQuery.data]);

  const gradeMut = useMutation({
    mutationFn: ({
      attemptId,
      answerId,
      awardedPoints,
      feedback,
    }: {
      attemptId: string;
      answerId: string;
      awardedPoints: number;
      feedback: string;
    }) =>
      apiFetch(`/api/v1/attempts/${attemptId}/answers/${answerId}/grade`, {
        method: 'PATCH',
        body: JSON.stringify({ awardedPoints, feedback: feedback.trim() || null }),
      }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã lưu điểm và nhận xét' });
      void qc.invalidateQueries({ queryKey: ['quiz-submissions', quizId] });
      if (selectedAttemptId) {
        void qc.invalidateQueries({ queryKey: ['attempt-review', selectedAttemptId] });
      }
      void qc.invalidateQueries({ queryKey: ['manual-grading', quizId] });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Không thể lưu điểm',
        description: isApiError(err) ? err.message : 'Vui lòng kiểm tra lại.',
      });
    },
  });

  const students = overviewQuery.data?.students ?? [];
  const counts = useMemo(() => {
    return {
      total: students.length,
      notStarted: students.filter((s) => s.gradingStatus === 'NOT_STARTED').length,
      inProgress: students.filter((s) => s.gradingStatus === 'IN_PROGRESS').length,
      needsGrading: students.filter(
        (s) => s.gradingStatus === 'SUBMITTED_PENDING' || s.gradingStatus === 'PARTIALLY_GRADED',
      ).length,
      graded: students.filter((s) => s.gradingStatus === 'GRADED').length,
    };
  }, [students]);

  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      if (filter === 'NOT_STARTED') return s.gradingStatus === 'NOT_STARTED';
      if (filter === 'IN_PROGRESS') return s.gradingStatus === 'IN_PROGRESS';
      if (filter === 'NEEDS_GRADING') {
        return s.gradingStatus === 'SUBMITTED_PENDING' || s.gradingStatus === 'PARTIALLY_GRADED';
      }
      if (filter === 'GRADED') return s.gradingStatus === 'GRADED';
      return true;
    });
  }, [students, filter]);

  const handleDownloadFile = async (attemptId: string, answerId: string) => {
    setDownloadingId(answerId);
    try {
      const res = await apiFetch<{ url: string }>(`/api/v1/attempts/${attemptId}/answers/${answerId}/download`);
      if (res?.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể mở tệp bài làm',
        description: isApiError(err) ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setDownloadingId(null);
    }
  };

  if (selectedAttemptId) {
    if (reviewQuery.isLoading) {
      return <Skeleton className="h-64 w-full" />;
    }
    if (reviewQuery.isError || !reviewQuery.data) {
      return (
        <div className="space-y-4">
          <Button variant="secondary" size="sm" onClick={() => setSelectedAttemptId(null)}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại danh sách bài nộp
          </Button>
          <EmptyState title="Không thể tải bài làm" description="Vui lòng thử lại hoặc quay lại danh sách bài nộp." />
        </div>
      );
    }

    const rev = reviewQuery.data;
    const isSubmitted = rev.status === 'SUBMITTED';

    return (
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="secondary" size="sm" onClick={() => setSelectedAttemptId(null)}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại danh sách bài nộp
          </Button>
          {statusBadge(rev.gradingStatus)}
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#242B35] dark:bg-[#131A24]">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <p className="text-xs text-[#64748B]">Học sinh</p>
              <p className="font-semibold text-[#0F172A] dark:text-slate-100">{rev.studentName}</p>
              <p className="text-xs text-[#64748B]">{rev.studentEmail}</p>
            </div>
            <div>
              <p className="text-xs text-[#64748B]">Lớp / Bài kiểm tra</p>
              <p className="font-semibold text-[#0F172A] dark:text-slate-100">{rev.quizTitle}</p>
              <p className="text-xs text-[#64748B]">{rev.className} · Lần làm {rev.attemptNumber}</p>
            </div>
            <div>
              <p className="text-xs text-[#64748B]">Thời gian</p>
              <p className="text-xs text-[#0F172A] dark:text-slate-200">Bắt đầu: {formatDateTimeVi(rev.startedAt)}</p>
              <p className="text-xs text-[#0F172A] dark:text-slate-200">
                Nộp bài: {rev.submittedAt ? formatDateTimeVi(rev.submittedAt) : 'Chưa nộp'}
              </p>
            </div>
          </div>

          <div className="mt-4 grid gap-3 border-t border-[#E2E8F0] pt-4 sm:grid-cols-3 dark:border-[#242B35]">
            <div className="rounded-lg bg-[#F8FAFC] p-3 dark:bg-[#1B2432]">
              <p className="text-xs text-[#64748B]">Điểm trắc nghiệm</p>
              <p className="mt-0.5 text-base font-bold text-[#0F172A] dark:text-slate-100">
                {rev.mcqScore != null ? formatScore(rev.mcqScore) : '—'}
              </p>
            </div>
            <div className="rounded-lg bg-[#F8FAFC] p-3 dark:bg-[#1B2432]">
              <p className="text-xs text-[#64748B]">Điểm tự luận</p>
              <p className="mt-0.5 text-base font-bold text-[#0F172A] dark:text-slate-100">
                {rev.essayTotalCount === 0
                  ? 'Không có'
                  : rev.essayScore != null
                    ? `${formatScore(rev.essayScore)} (${rev.essayGradedCount}/${rev.essayTotalCount} câu)`
                    : `Chờ chấm (0/${rev.essayTotalCount} câu)`}
              </p>
            </div>
            <div className="rounded-lg bg-indigo-50 p-3 dark:bg-indigo-950/30">
              <p className="text-xs text-indigo-700 dark:text-indigo-300">Tổng điểm bài kiểm tra</p>
              <p className="mt-0.5 text-base font-bold text-indigo-900 dark:text-indigo-100">
                {rev.finalScore != null
                  ? `${formatScore(rev.finalScore)} / ${formatScore(rev.maxScore)}`
                  : 'Chờ chấm đủ câu tự luận'}
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-4">
          {rev.items.map((item) => {
            const answerId = item.answerId ?? '';
            const state = (answerId && gradeInputs[answerId]) || {
              points: item.awardedPoints != null ? String(item.awardedPoints) : '',
              feedback: item.graderFeedback ?? '',
            };
            const selectedSet = new Set(item.selectedOptionIds ?? []);
            const correctSet = new Set(item.correctOptionIds ?? []);
            const rubric = parseRubricDisplay(item.gradingRubric);
            const accepted = parseRubricDisplay(item.acceptedAnswers);

            return (
              <div
                key={item.snapshotId}
                className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3 dark:border-[#242B35] dark:bg-[#131A24]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#0F172A] dark:text-slate-100">
                      Câu {item.position}
                    </span>
                    <Badge tone="neutral">{formatQuestionTypeLabel(item.type)}</Badge>
                    <Badge tone="info">Tối đa {formatScore(item.maxPoints)} điểm</Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    {!item.isManual ? (
                      <>
                        <Badge tone={item.isCorrect ? 'success' : 'danger'}>
                          {item.isCorrect ? 'Đúng' : 'Sai'}
                        </Badge>
                        <span className="text-sm font-semibold text-[#0F172A] dark:text-slate-100">
                          {item.awardedPoints != null ? `${formatScore(item.awardedPoints)} đ` : '—'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Badge tone={item.status === 'GRADED' ? 'success' : 'warning'}>
                          {item.status === 'GRADED' ? 'Đã chấm' : 'Chờ chấm'}
                        </Badge>
                        <span className="text-sm font-semibold text-[#0F172A] dark:text-slate-100">
                          {item.awardedPoints != null ? `${formatScore(item.awardedPoints)} đ` : 'Chưa có điểm'}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="rounded-lg bg-[#F8FAFC] p-3 text-sm text-[#0F172A] dark:bg-[#1B2432] dark:text-slate-100">
                  <RichContentRenderer content={item.contentSnapshot} classId={rev.classId} />
                </div>

                {!item.isManual && Array.isArray(item.optionsSnapshot) && item.optionsSnapshot.length > 0 && (
                  <div className="space-y-1.5">
                    {item.optionsSnapshot.map((opt, idx) => {
                      const isSelected = selectedSet.has(opt.id);
                      const isCorrect = correctSet.has(opt.id);
                      const label = opt.label || String.fromCharCode(65 + idx);
                      let cls = 'border-[#E2E8F0] bg-white dark:border-[#242B35] dark:bg-[#151C27]';
                      if (isCorrect && isSelected) {
                        cls = 'border-emerald-400 bg-emerald-50 dark:border-emerald-600 dark:bg-emerald-950/30';
                      } else if (isSelected && !isCorrect) {
                        cls = 'border-rose-400 bg-rose-50 dark:border-rose-600 dark:bg-rose-950/30';
                      } else if (isCorrect) {
                        cls = 'border-emerald-300 bg-emerald-50/50 dark:border-emerald-700 dark:bg-emerald-950/20';
                      }
                      return (
                        <div key={opt.id} className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${cls}`}>
                          <div>
                            <span className="font-semibold mr-2">{label}.</span>
                            <span>{opt.content}</span>
                          </div>
                          <div className="flex shrink-0 gap-1.5">
                            {isSelected && <Badge tone={isCorrect ? 'success' : 'danger'}>Học sinh chọn</Badge>}
                            {isCorrect && <Badge tone="success">Đáp án đúng</Badge>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {item.isManual && (
                  <div className="space-y-3">
                    <div className="rounded-lg border border-[#E2E8F0] p-3 text-sm dark:border-[#242B35]">
                      <p className="mb-1 text-xs font-semibold text-[#64748B]">Bài làm của học sinh:</p>
                      {item.interactionType === 'FILE_UPLOAD' ? (
                        item.structuredAnswer?.fileKey && answerId ? (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <FileText className="h-4 w-4 text-blue-600" aria-hidden="true" />
                              <span className="font-medium">{item.structuredAnswer.fileName ?? 'Tệp bài làm'}</span>
                            </div>
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={downloadingId === answerId}
                              onClick={() => void handleDownloadFile(rev.attemptId, answerId)}
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              Xem / Tải tệp
                            </Button>
                          </div>
                        ) : (
                          <p className="italic text-[#64748B]">Học sinh chưa tải tệp bài làm.</p>
                        )
                      ) : item.textAnswer?.trim() ? (
                        <p className="whitespace-pre-wrap text-[#0F172A] dark:text-slate-100">{item.textAnswer}</p>
                      ) : (
                        <p className="italic text-[#64748B]">Học sinh chưa nhập câu trả lời.</p>
                      )}
                    </div>

                    {(accepted || rubric || item.explanation) && (
                      <div className="rounded-lg bg-amber-50/70 p-3 text-xs text-amber-950 space-y-1 dark:bg-amber-950/20 dark:text-amber-100">
                        <p className="font-semibold">Đáp án tham khảo / Hướng dẫn chấm:</p>
                        {accepted && <p>Đáp án chấp nhận: {accepted}</p>}
                        {rubric && <p>Tiêu chí chấm: {rubric}</p>}
                        {item.explanation && <p>Giải thích: {item.explanation}</p>}
                      </div>
                    )}

                    {isSubmitted && answerId && !readOnly && (
                      <div className="grid gap-3 border-t border-[#E2E8F0] pt-3 sm:grid-cols-[160px_1fr_auto] sm:items-end dark:border-[#242B35]">
                        <Input
                          label={`Điểm (0 – ${formatScore(item.maxPoints)})`}
                          type="number"
                          min={0}
                          max={item.maxPoints}
                          step="0.01"
                          value={state.points}
                          onChange={(e) =>
                            setGradeInputs((prev) => ({
                              ...prev,
                              [answerId]: { ...state, points: e.target.value },
                            }))
                          }
                          placeholder="Nhập điểm"
                        />
                        <Textarea
                          label="Nhận xét"
                          rows={2}
                          value={state.feedback}
                          onChange={(e) =>
                            setGradeInputs((prev) => ({
                              ...prev,
                              [answerId]: { ...state, feedback: e.target.value },
                            }))
                          }
                          placeholder="Nhận xét cho câu trả lời..."
                        />
                        <Button
                          size="sm"
                          loading={gradeMut.isPending}
                          onClick={() => {
                            const num = Number(state.points);
                            if (!state.points.trim() || Number.isNaN(num) || num < 0 || num > item.maxPoints) {
                              pushToast({
                                tone: 'warning',
                                title: 'Điểm không hợp lệ',
                                description: `Điểm phải nằm trong khoảng [0, ${formatScore(item.maxPoints)}].`,
                              });
                              return;
                            }
                            gradeMut.mutate({
                              attemptId: rev.attemptId,
                              answerId,
                              awardedPoints: num,
                              feedback: state.feedback,
                            });
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {item.status === 'GRADED' ? 'Cập nhật điểm' : 'Lưu điểm'}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 dark:border-[#242B35] dark:bg-[#131A24]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A] dark:text-slate-100">
              DANH SÁCH BÀI NỘP
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Theo dõi tiến độ làm bài, xem chi tiết bài làm của từng học sinh và chấm điểm tự luận.
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-[#64748B]">
            <Users className="h-4 w-4" aria-hidden="true" />
            <span>Sĩ số lớp: {counts.total}</span>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-lg bg-[#F8FAFC] p-2.5 dark:bg-[#1B2432]">
            <p className="text-xs text-[#64748B]">Chưa làm bài</p>
            <p className="text-lg font-bold text-[#0F172A] dark:text-slate-100">{counts.notStarted}</p>
          </div>
          <div className="rounded-lg bg-sky-50 p-2.5 dark:bg-sky-950/30">
            <p className="text-xs text-sky-700 dark:text-sky-300">Đang làm bài</p>
            <p className="text-lg font-bold text-sky-900 dark:text-sky-100">{counts.inProgress}</p>
          </div>
          <div className="rounded-lg bg-amber-50 p-2.5 dark:bg-amber-950/30">
            <p className="text-xs text-amber-700 dark:text-amber-300">Chờ chấm / Một phần</p>
            <p className="text-lg font-bold text-amber-900 dark:text-amber-100">{counts.needsGrading}</p>
          </div>
          <div className="rounded-lg bg-emerald-50 p-2.5 dark:bg-emerald-950/30">
            <p className="text-xs text-emerald-700 dark:text-emerald-300">Đã chấm xong</p>
            <p className="text-lg font-bold text-emerald-900 dark:text-emerald-100">{counts.graded}</p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {(
            [
              ['ALL', `Tất cả (${counts.total})`],
              ['NEEDS_GRADING', `Chờ chấm (${counts.needsGrading})`],
              ['GRADED', `Đã chấm xong (${counts.graded})`],
              ['IN_PROGRESS', `Đang làm (${counts.inProgress})`],
              ['NOT_STARTED', `Chưa làm (${counts.notStarted})`],
            ] as Array<[FilterMode, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                filter === key
                  ? 'bg-indigo-600 text-white'
                  : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {overviewQuery.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : overviewQuery.isError ? (
        <EmptyState title="Không thể tải danh sách bài nộp" description="Vui lòng thử lại sau." />
      ) : filteredStudents.length === 0 ? (
        <EmptyState title="Không có học sinh phù hợp" description="Chưa có học sinh nào ở trạng thái đã chọn." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white dark:border-[#242B35] dark:bg-[#131A24]">
          <table className="min-w-full divide-y divide-[#E2E8F0] text-sm dark:divide-[#242B35]">
            <thead className="bg-[#F8FAFC] text-left text-xs font-semibold text-[#475569] dark:bg-[#1B2432] dark:text-slate-300">
              <tr>
                <th className="px-4 py-3">Học sinh</th>
                <th className="px-3 py-3">Bắt đầu</th>
                <th className="px-3 py-3">Nộp bài</th>
                <th className="px-3 py-3">Trạng thái</th>
                <th className="px-3 py-3">Đã trả lời</th>
                <th className="px-3 py-3">Điểm TN</th>
                <th className="px-3 py-3">Điểm TL</th>
                <th className="px-3 py-3">Tổng điểm</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#242B35]">
              {filteredStudents.map((st) => {
                const canReview = Boolean(st.attemptId);
                const needsManual =
                  st.gradingStatus === 'SUBMITTED_PENDING' || st.gradingStatus === 'PARTIALLY_GRADED';

                return (
                  <tr key={st.studentId} className="hover:bg-[#F8FAFC]/70 dark:hover:bg-[#1B2432]/50">
                    <td className="px-4 py-3">
                      <p className="font-medium text-[#0F172A] dark:text-slate-100">{st.fullName}</p>
                      <p className="text-xs text-[#64748B]">{st.email}</p>
                    </td>
                    <td className="px-3 py-3 text-xs text-[#475569]">
                      {st.startedAt ? formatDateTimeVi(st.startedAt) : '—'}
                    </td>
                    <td className="px-3 py-3 text-xs text-[#475569]">
                      {st.submittedAt ? formatDateTimeVi(st.submittedAt) : '—'}
                    </td>
                    <td className="px-3 py-3">{statusBadge(st.gradingStatus)}</td>
                    <td className="px-3 py-3 font-mono-num text-xs">
                      {st.attemptId ? `${st.answeredCount}/${st.totalQuestions}` : '—'}
                    </td>
                    <td className="px-3 py-3 font-mono-num text-xs">
                      {st.mcqScore != null ? formatScore(st.mcqScore) : '—'}
                    </td>
                    <td className="px-3 py-3 font-mono-num text-xs">
                      {st.essayTotalCount === 0
                        ? '—'
                        : st.essayScore != null
                          ? formatScore(st.essayScore)
                          : st.attemptStatus === 'SUBMITTED'
                            ? 'Chờ chấm'
                            : '—'}
                    </td>
                    <td className="px-3 py-3 font-mono-num text-xs font-semibold">
                      {st.totalScore != null ? (
                        `${formatScore(st.totalScore)}/${formatScore(st.maxScore)}`
                      ) : st.attemptStatus === 'SUBMITTED' ? (
                        <span className="inline-flex items-center gap-1 text-amber-700">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          Chờ chấm
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canReview ? (
                        <div className="inline-flex gap-2">
                          <Button
                            size="sm"
                            variant={needsManual ? 'primary' : 'secondary'}
                            onClick={() => setSelectedAttemptId(st.attemptId!)}
                          >
                            {needsManual && !readOnly ? 'Chấm bài' : 'Xem bài làm'}
                          </Button>
                        </div>
                      ) : (
                        <span className="text-xs text-[#94A3B8]">Chưa có bài</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
