import React, { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  Copy,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { useBackNavigation } from '../lib/navigation';
import { formatVietnamDateTime } from '../lib/vietnamTime';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { Button, Skeleton } from '../components/ui/Primitives';
import { ConfirmDialog } from '../components/ui/Modal';
import { QuestionPreviewCard, type QuestionPreviewData } from '../components/question/QuestionPreviewCard';

export interface QuestionDetailDto extends QuestionPreviewData {
  id: string;
  subjectId: string;
  subjectCode?: string;
  subjectName?: string;
  classId?: string | null;
  className?: string | null;
  rowVersion: number;
  createdBy?: string;
  canEdit?: boolean;
  canWrite?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export function QuestionDetailPage() {
  const { questionId } = useParams<{ questionId: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);
  const [archiveOpen, setArchiveOpen] = useState(false);

  const detailQuery = useQuery({
    queryKey: ['question-detail', questionId],
    enabled: Boolean(questionId),
    queryFn: () => apiFetch<QuestionDetailDto>(`/api/v1/questions/${questionId}`),
  });

  const effectiveClassId = searchParams.get('classId') ?? detailQuery.data?.classId ?? '';
  const bankBackUrl = effectiveClassId ? `/question-bank?classId=${encodeURIComponent(effectiveClassId)}` : '/question-bank';

  const archiveMut = useMutation({
    mutationFn: () => apiFetch(`/api/v1/questions/${questionId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setArchiveOpen(false);
      pushToast({ tone: 'success', title: 'Đã lưu trữ câu hỏi' });
      void qc.invalidateQueries({ queryKey: ['questions'] });
      navigate(bankBackUrl);
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Không thể lưu trữ câu hỏi',
        description: isApiError(err) ? err.message : '',
      });
    },
  });

  const backNav = useBackNavigation(bankBackUrl, {
    disallowPreviousPatterns: [/^\/question-bank\/new$/, /^\/question-bank\/[^/]+(\/edit)?$/],
  });

  if (detailQuery.isLoading) {
    return (
      <div className="mx-auto min-w-0 max-w-5xl space-y-5 pb-12">
        <Skeleton className="h-16 w-full rounded-2xl" />
        <Skeleton className="h-80 w-full rounded-2xl" />
      </div>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    const errStatus = isApiError(detailQuery.error) ? detailQuery.error.statusCode : undefined;
    const errMsg = isApiError(detailQuery.error)
      ? detailQuery.error.message
      : 'Câu hỏi không tồn tại hoặc bạn không có quyền xem.';

    return (
      <div className="mx-auto min-w-0 max-w-3xl space-y-4 rounded-2xl border border-rose-200 bg-white p-6 shadow-xs">
        <div className="flex items-start gap-3 text-rose-700">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <h1 className="text-base font-bold text-slate-900">
              {errStatus === 403 ? 'Không có quyền xem câu hỏi này' : 'Không thể tải chi tiết câu hỏi'}
            </h1>
            <p className="mt-1 text-sm text-slate-600">{errMsg}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={backNav.goBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại Ngân hàng câu hỏi
          </Button>
          {errStatus !== 403 && errStatus !== 404 && (
            <Button variant="soft" onClick={() => void detailQuery.refetch()}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Thử lại
            </Button>
          )}
        </div>
      </div>
    );
  }

  const question = detailQuery.data;
  const isAdmin = user?.sysRole === 'ADMIN';
  const canWrite = question.canWrite ?? question.canEdit ?? true;
  const canEdit = canWrite && (question.canEdit ?? (isAdmin || question.createdBy === user?.id));
  const firstTopicId = question.topics?.[0]?.topicId ?? '';
  const createQuery = new URLSearchParams();
  if (effectiveClassId) createQuery.set('classId', effectiveClassId);
  if (question.subjectId) createQuery.set('subjectId', question.subjectId);
  if (firstTopicId) createQuery.set('topicId', firstTopicId);
  const createSuffix = createQuery.toString() ? `?${createQuery.toString()}` : '';
  const editSuffix = effectiveClassId ? `?classId=${encodeURIComponent(effectiveClassId)}` : '';

  const duplicateQuery = new URLSearchParams(createQuery);
  duplicateQuery.set('duplicateFrom', question.id);

  return (
    <div className="mx-auto min-w-0 max-w-5xl space-y-6 pb-12">
      {/* Top Action Bar */}
      <div className="lg:sticky lg:top-14 z-20 rounded-xl border border-slate-200/80 bg-white/95 px-4 py-3.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] backdrop-blur-md sm:px-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={backNav.goBack}
              aria-label="Quay lại Ngân hàng câu hỏi"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-indigo-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
                Chi tiết câu hỏi
              </h1>
              <p className="text-xs text-slate-500">
                Kiểm tra đáp án và lời giải.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="hidden lg:inline-flex" variant="secondary" onClick={backNav.goBack}>
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Quay lại Ngân hàng câu hỏi
            </Button>

            {!canWrite && (
              <span className="inline-flex h-8 items-center rounded-full border border-amber-200 bg-amber-50 px-3 text-xs font-semibold text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
                Chỉ xem
              </span>
            )}

            {canEdit && (
              <Button
                size="sm"
                variant="soft"
                onClick={() => navigate(`/question-bank/${question.id}/edit${editSuffix}`)}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                Chỉnh sửa câu hỏi
              </Button>
            )}

            {canWrite && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    navigate(`/question-bank/new?${duplicateQuery.toString()}`, {
                      state: { duplicateQuestion: question },
                    })
                  }
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Nhân bản thành câu mới
                </Button>

                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => navigate(`/question-bank/new${createSuffix}`)}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Tạo câu hỏi mới
                </Button>
              </>
            )}

            {canEdit && (
              <button
                type="button"
                onClick={() => setArchiveOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Lưu trữ
              </button>
            )}
          </div>
        </div>
      </div>

      <QuestionPreviewCard question={question} defaultShowAnswer />

      {(question.createdAt || question.updatedAt) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/70 bg-white px-4 py-2.5 text-xs text-slate-500">
          {question.createdAt && <span>Tạo lúc: {formatVietnamDateTime(question.createdAt)}</span>}
          {question.updatedAt && <span>Cập nhật gần nhất: {formatVietnamDateTime(question.updatedAt)}</span>}
        </div>
      )}

      <ConfirmDialog
        open={archiveOpen}
        title="Lưu trữ câu hỏi?"
        danger
        confirmLabel="Lưu trữ"
        description="Câu hỏi sẽ được ẩn khỏi danh sách chọn cho đề kiểm tra mới."
        onClose={() => setArchiveOpen(false)}
        loading={archiveMut.isPending}
        onConfirm={() => archiveMut.mutate()}
      />
    </div>
  );
}
