import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Clock, EyeOff, XCircle } from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { formatQuestionTypeLabel } from '../lib/displayLabels';
import { formatDateTimeVi, formatScore } from '../lib/pkce';
import { Badge, EmptyState, Skeleton } from '../components/ui/Primitives';

interface ResultItemDto {
  snapshotId: string;
  position: number;
  type: string;
  contentSnapshot: string;
  maxPoints: number;
  selectedOptionIds?: string[] | null;
  textAnswer?: string | null;
  awardedPoints?: number | null;
  isCorrect?: boolean | null;
  correctOptionIds?: string[] | null;
  acceptedAnswers?: unknown;
  explanation?: string | null;
}

interface AttemptResultDto {
  attemptId: string;
  status: string;
  attemptMode?: string;
  decision?: string;
  finalScore?: number | null;
  maxScore?: number | null;
  needsManualGrading?: boolean;
  submittedAt?: string | null;
  resultsHidden?: boolean;
  policy?: string;
  items?: ResultItemDto[];
}

export function AttemptResultPage() {
  const { attemptId = '' } = useParams();

  const resultQuery = useQuery({
    queryKey: ['attempt-result', attemptId],
    enabled: Boolean(attemptId),
    queryFn: () => apiFetch<AttemptResultDto>(`/api/v1/attempts/${attemptId}/result`),
  });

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

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/classes"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Về danh sách lớp
        </Link>
        <Badge tone={r.decision === 'VOID' ? 'danger' : 'info'}>
          {r.attemptMode || 'GRADED'} • {r.status}
        </Badge>
      </div>

      {r.resultsHidden ? (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center space-y-3">
          <EyeOff className="mx-auto h-10 w-10 text-[#64748B]" aria-hidden="true" />
          <h1 className="text-xl font-bold text-[#0F172A]">
            {r.decision === 'VOID'
              ? 'Bài làm đã bị hủy hiệu lực (VOID)'
              : 'Kết quả chưa được mở hiển thị'}
          </h1>
          <p className="text-sm text-[#475569]">
            {r.decision === 'VOID'
              ? 'Giáo viên đã xác nhận vi phạm quy chế cho lượt thi này.'
              : r.policy === 'AFTER_CLOSE'
                ? 'Theo cấu hình đề thi, điểm và chi tiết sẽ hiển thị sau khi bài kiểm tra đóng.'
                : 'Theo cấu hình đề thi, giáo viên không hiển thị chi tiết đáp án cho lượt thi này.'}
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
                <p className="text-xs font-medium text-[#1E40AF]">Tổng điểm</p>
                <p className="font-mono-num text-3xl font-bold text-[#1D4ED8]">
                  {formatScore(r.finalScore)} / {formatScore(r.maxScore)}
                </p>
              </div>
            </div>

            {r.needsManualGrading && (
              <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FEF3C7] px-4 py-3 text-sm text-[#92400E]">
                <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Bài thi có câu trả lời tự luận đang chờ giáo viên chấm. Điểm tổng kết và lộ trình AI sẽ tự động cập nhật sau khi chấm xong.
                </span>
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-[#0F172A]">Chi tiết từng câu hỏi</h2>
            {(r.items ?? []).map((item) => (
              <div
                key={item.snapshotId}
                className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[#0F172A]">Câu {item.position}</span>
                    <Badge tone="neutral">{formatQuestionTypeLabel(item.type)}</Badge>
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
                    {formatScore(item.awardedPoints)} / {formatScore(item.maxPoints)} điểm
                  </span>
                </div>

                <p className="text-sm text-[#0F172A]">{item.contentSnapshot}</p>

                {item.type === 'SHORT' ? (
                  <p className="rounded-lg bg-[#F8FAFC] p-2.5 text-sm text-[#334155]">
                    <strong>Câu trả lời của bạn:</strong> {item.textAnswer || '(Bỏ trống)'}
                  </p>
                ) : (
                  <p className="text-xs text-[#64748B]">
                    Số lựa chọn đã chọn:{' '}
                    <span className="font-mono-num font-semibold">
                      {item.selectedOptionIds?.length ?? 0}
                    </span>
                    {item.correctOptionIds && item.correctOptionIds.length > 0 && (
                      <>
                        {' '}
                        • Đáp án đúng (ID):{' '}
                        <code className="font-mono-num">{item.correctOptionIds.join(', ')}</code>
                      </>
                    )}
                  </p>
                )}

                {item.explanation && (
                  <div className="rounded-lg bg-[#DCFCE7]/50 p-3 text-xs text-[#14532D]">
                    <strong>Giải thích:</strong> {item.explanation}
                  </div>
                )}
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
