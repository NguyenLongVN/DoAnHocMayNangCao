import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Clock, EyeOff, XCircle } from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { useBackNavigation } from '../lib/navigation';
import { formatStatusLabel, formatQuestionTypeLabel } from '../lib/displayLabels';
import { formatDateTimeVi, formatScore } from '../lib/pkce';
import { Badge, EmptyState, Skeleton } from '../components/ui/Primitives';
import { RichContentRenderer } from '../components/assignment/RichContentRenderer';
import { QuestionInteractionView } from '../components/question/QuestionInteractionView';
import {
  isInteractiveStructuredType,
  resolveInteractionType,
  type StudentStructuredAnswer,
} from '../types/interaction';

interface ResultItemDto {
  snapshotId: string;
  position: number;
  type: string;
  interactionType?: string | null;
  interactionConfig?: unknown;
  contentSnapshot: string;
  maxPoints: number;
  optionsSnapshot?: { id: string; label: string; content: string }[];
  gradingStatus?: string;
  feedback?: string | null;
  selectedOptionIds?: string[] | null;
  textAnswer?: string | null;
  structuredAnswer?: StudentStructuredAnswer | null;
  awardedPoints?: number | null;
  isCorrect?: boolean | null;
  correctOptionIds?: string[] | null;
  correctInteractionAnswer?: unknown;
  acceptedAnswers?: unknown;
  explanation?: string | null;
}

interface AttemptResultDto {
  attemptId: string;
  quizId?: string;
  classId?: string;
  purpose?: 'EXAM' | 'HOMEWORK' | string;
  linkedAssignmentId?: string | null;
  status: string;
  attemptMode?: string;
  decision?: string;
  finalScore?: number | null;
  maxScore?: number | null;
  needsManualGrading?: boolean;
  submittedAt?: string | null;
  resultsHidden?: boolean;
  policy?: string;
  closeAt?: string | null;
  items?: ResultItemDto[];
}

function renderChoices(item: ResultItemDto, ids: string[] | null | undefined, classId: string) {
  const options = (item.optionsSnapshot ?? [])
    .map((o, idx) => ({ ...o, displayLabel: String.fromCharCode(65 + idx) }))
    .filter((o) => ids?.includes(o.id));
  if (options.length === 0) {
    return <span>{ids?.length ? 'Không còn nội dung phương án' : '(Bỏ trống)'}</span>;
  }
  const hasRichOption = options.some((o) => o.content.trim().startsWith('{"__rich":1,'));
  if (!hasRichOption) {
    return <span>{options.map((o) => `${o.displayLabel}. ${o.content}`).join(' · ')}</span>;
  }
  return (
    <span className="inline-flex flex-wrap items-start gap-2 align-top">
      {options.map((o) => (
        <span key={o.id} className="inline-flex items-start gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
          <strong>{o.displayLabel}.</strong>
          <RichContentRenderer content={o.content} classId={classId} compact />
        </span>
      ))}
    </span>
  );
}

export function AttemptResultPage() {
  const { attemptId = '' } = useParams();

  const resultQuery = useQuery({
    queryKey: ['attempt-result', attemptId],
    enabled: Boolean(attemptId),
    queryFn: () => apiFetch<AttemptResultDto>(`/api/v1/attempts/${attemptId}/result`),
  });

  const resultClassId = resultQuery.data?.classId;
  const backNav = useBackNavigation(
    resultClassId ? `/classes/${resultClassId}?tab=quizzes` : '/classes',
  );

  if (resultQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (resultQuery.isError || !resultQuery.data) {
    return (
      <EmptyState
        title="Không tải được kết quả bài làm"
        description={
          isApiError(resultQuery.error) ? resultQuery.error.message : 'Vui lòng thử lại sau.'
        }
      />
    );
  }

  const r = resultQuery.data;
  const isHomework = (r.purpose ?? '').toUpperCase() === 'HOMEWORK';
  const backLink = isHomework
    ? r.linkedAssignmentId
      ? `/assignments/${r.linkedAssignmentId}/work${r.classId ? `?classId=${r.classId}` : ''}`
      : r.classId
        ? `/classes/${r.classId}?tab=assignments`
        : '/classes'
    : '/classes';

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to={isHomework ? backLink : backNav.to}
          onClick={isHomework ? undefined : backNav.onClick}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:underline dark:text-indigo-400"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {isHomework ? 'Về trang bài tập' : 'Về danh sách lớp'}
        </Link>
        <Badge tone={r.decision === 'VOID' ? 'danger' : 'info'}>
          {r.attemptMode === 'PRACTICE'
            ? 'Luyện tập'
            : isHomework
              ? 'Bài tập câu hỏi'
              : 'Kiểm tra tính điểm'} • {formatStatusLabel(r.status)}
        </Badge>
      </div>

      {r.resultsHidden ? (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center space-y-3">
          <EyeOff className="mx-auto h-10 w-10 text-[#64748B]" aria-hidden="true" />
          <h1 className="text-xl font-bold text-[#0F172A]">
            {r.decision === 'VOID'
              ? 'Kết quả bài làm đã bị hủy'
              : 'Kết quả chưa được mở hiển thị'}
          </h1>
          <p className="text-sm text-[#475569]">
            {r.decision === 'VOID'
              ? 'Giáo viên đã xác nhận vi phạm quy chế cho lượt thi này.'
              : r.policy === 'AFTER_CLOSE'
                ? r.closeAt ? `Kết quả mở lúc ${formatDateTimeVi(r.closeAt)} (giờ Việt Nam)` : 'Kết quả được công bố sau khi đóng đề.'
                : 'Giáo viên không công bố điểm và đáp án của đề này.'}
          </p>
          {r.submittedAt && (
            <p className="text-xs text-[#64748B]">Nộp lúc: {formatDateTimeVi(r.submittedAt)}</p>
          )}
        </div>
      ) : (
        <>
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-[#0F172A]">Kết quả bài làm</h1>
                <p className="mt-1 text-sm text-[#64748B]">
                  Nộp lúc: {formatDateTimeVi(r.submittedAt)}
                </p>
              </div>

              <div className="rounded-xl bg-[#EFF6FF] px-5 py-3 text-right">
                <p className="text-xs font-medium text-[#1E40AF]">{r.needsManualGrading ? 'Điểm trắc nghiệm tạm tính' : 'Tổng điểm'}</p>
                <p className="font-mono-num text-3xl font-bold text-[#1D4ED8]">
                  {formatScore(r.needsManualGrading
                    ? r.items?.filter(i => i.gradingStatus !== 'NEEDS_MANUAL').reduce((n, i) => n + (i.awardedPoints ?? 0), 0)
                    : r.finalScore)} / {formatScore(r.needsManualGrading
                    ? r.items?.filter(i => i.gradingStatus !== 'NEEDS_MANUAL').reduce((n, i) => n + i.maxPoints, 0)
                    : r.maxScore)}
                </p>
              </div>
            </div>

            {r.needsManualGrading && (
              <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FEF3C7] px-4 py-3 text-sm text-[#92400E]">
                <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Đang chờ giáo viên chấm tự luận
                </span>
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-[#0F172A]">Chi tiết từng câu hỏi</h2>
            {(r.items ?? []).map((item) => {
              const interactionType = resolveInteractionType(
                item.interactionType,
                item.type,
                item.optionsSnapshot,
              );
              const isInteractive =
                isInteractiveStructuredType(interactionType) ||
                interactionType === 'ESSAY' ||
                interactionType === 'FILE_UPLOAD';
              return (
                <div
                  key={item.snapshotId}
                  className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#0F172A]">Câu {item.position}</span>
                      <Badge tone="neutral">{formatQuestionTypeLabel(interactionType)}</Badge>
                      {item.isCorrect === true && (
                        <Badge tone="success">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Đúng
                        </Badge>
                      )}
                      {item.isCorrect === false && (
                        <Badge tone="danger">
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          Chưa đúng
                        </Badge>
                      )}
                    </div>
                    <span className="font-mono-num text-sm font-semibold text-[#0F172A]">
                      {item.gradingStatus === 'NEEDS_MANUAL'
                        ? 'Chờ chấm'
                        : `${formatScore(item.awardedPoints)} / ${formatScore(item.maxPoints)} điểm`}
                    </span>
                  </div>

                  {interactionType !== 'FILL_BLANK' && (
                    <RichContentRenderer content={item.contentSnapshot} classId={r.classId ?? ''} />
                  )}

                  {isInteractive ? (
                    <QuestionInteractionView
                      interactionType={interactionType}
                      mode="result"
                      content={item.contentSnapshot}
                      interactionConfig={item.interactionConfig}
                      correctInteractionAnswer={item.correctInteractionAnswer}
                      structuredAnswer={item.structuredAnswer ?? null}
                      textAnswer={item.textAnswer ?? ''}
                      showAnswer={Boolean(item.correctInteractionAnswer)}
                      classId={r.classId ?? ''}
                    />
                  ) : item.type === 'SHORT' ? (
                    <div className="rounded-lg bg-[#F8FAFC] p-2.5 text-sm text-[#334155]">
                      <strong>Câu trả lời của bạn:</strong>{' '}
                      {item.textAnswer?.trim() ? (
                        <RichContentRenderer content={item.textAnswer} classId={r.classId ?? ''} compact />
                      ) : (
                        '(Bỏ trống)'
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1 text-sm">
                      <p>Bạn chọn · {renderChoices(item, item.selectedOptionIds, r.classId ?? '')}</p>
                      {!!item.correctOptionIds?.length && (
                        <p>Đáp án đúng · {renderChoices(item, item.correctOptionIds, r.classId ?? '')}</p>
                      )}
                    </div>
                  )}

                  {item.feedback && <p className="text-sm text-slate-700">Nhận xét · {item.feedback}</p>}
                  {item.explanation && (
                    <div className="rounded-lg bg-[#DCFCE7]/50 p-3 text-xs text-[#14532D]">
                      <strong>Giải thích:</strong> {item.explanation}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        </>
      )}
    </div>
  );
}
