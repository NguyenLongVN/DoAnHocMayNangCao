import { useDraftChanges } from '../hooks/useDraftChanges';
import { toDatetimeLocalValue, vietnamInputToIso } from '../lib/vietnamTime';
import React, { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Eye,
  FileText,
  Lock,
  RotateCcw,
  Save,
  Send,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { useBackNavigation } from '../lib/navigation';
import { formatStatusLabel } from '../lib/displayLabels';
import { formatDateTimeVi } from '../lib/pkce';
import {
  parseRichContent,
  serializeRichContent,
  type AttachmentFileRef,
} from '../lib/richContent';
import { useToastStore } from '../stores/toastStore';
import type { ClassItemDto } from '../components/layout/AppShell';
import type { AssignmentDetailResponse, AssignmentRecordDto } from '../types/assignment';
import { Badge, Button, EmptyState, Input, Skeleton } from '../components/ui/Primitives';
import { ConfirmDialog } from '../components/ui/Modal';
import { VietnamDateTimePicker } from '../components/ui/VietnamDateTimePicker';
import { RichContentEditor } from '../components/assignment/RichContentEditor';
import { RichContentRenderer } from '../components/assignment/RichContentRenderer';
import { AssignmentGradingPanel } from '../components/assignment/AssignmentGradingPanel';
import {
  AttachmentUploadSection,
  type AttachmentUploadItem,
} from '../components/assignment/AttachmentUploadSection';
import { FileRequirementFields } from '../components/assignment/FileRequirementFields';
import { normalizeAllowedExtensions } from '../lib/upload';

export function SimpleAssignmentEditorPage() {
  const { classId: paramClassId, assignmentId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const isEditMode = Boolean(assignmentId);
  const activePanel = searchParams.get('panel') === 'submissions' ? 'submissions' : 'editor';

  const [title, setTitle] = useState('');
  const [bodyContent, setBodyContent] = useState('');
  const [attachmentItems, setAttachmentItems] = useState<AttachmentUploadItem[]>([]);
  const [dueAt, setDueAt] = useState('');
  const [allowLate, setAllowLate] = useState(true);
  const [requireFileSubmission, setRequireFileSubmission] = useState(false);
  const [allowedFileExtensions, setAllowedFileExtensions] = useState<string[]>(['.pdf', '.docx']);
  const [maxFileSizeMb, setMaxFileSizeMb] = useState(10);
  const [showPreview, setShowPreview] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const draftChanges = useDraftChanges([
    title, bodyContent, dueAt, allowLate, requireFileSubmission, allowedFileExtensions,
    maxFileSizeMb, attachmentItems,
  ], !isEditMode || hydrated);


  const classIdFromQuery = searchParams.get('classId') ?? '';

  const detailQuery = useQuery({
    queryKey: ['assignment-detail', assignmentId, classIdFromQuery],
    enabled: isEditMode,
    queryFn: async (): Promise<AssignmentDetailResponse> => {
      try {
        return await apiFetch<AssignmentDetailResponse>(`/api/v1/assignments/${assignmentId}`);
      } catch (err) {
        if (isApiError(err) && err.statusCode === 404 && classIdFromQuery) {
          const list = await apiFetch<AssignmentRecordDto[]>(
            `/api/v1/classes/${classIdFromQuery}/assignments`,
          );
          const found = list.find((a) => a.id === assignmentId);
          if (found) {
            return { assignment: found, topics: [], questions: [], hasSubmissions: false };
          }
        }
        throw err;
      }
    },
  });

  const effectiveClassId =
    paramClassId ||
    searchParams.get('classId') ||
    detailQuery.data?.assignment.classId ||
    '';

  const backNav = useBackNavigation(
    effectiveClassId ? `/classes/${effectiveClassId}?tab=assignments` : '/classes',
  );

  const classQuery = useQuery({
    queryKey: ['class', effectiveClassId],
    enabled: Boolean(effectiveClassId),
    queryFn: () => apiFetch<ClassItemDto>(`/api/v1/classes/${effectiveClassId}`),
  });

  const isArchived = classQuery.data?.status === 'ARCHIVED';
  const assignmentStatus = detailQuery.data?.assignment.status ?? 'DRAFT';
  const isDraftEditable = !isEditMode || assignmentStatus === 'DRAFT';

  if (
    isEditMode &&
    detailQuery.data?.assignment.assignmentType === 'QUIZ_HOMEWORK' &&
    detailQuery.data.assignment.linkedQuizId
  ) {
    return (
      <Navigate
        to={`/quizzes/${detailQuery.data.assignment.linkedQuizId}/manage?classId=${effectiveClassId || detailQuery.data.assignment.classId}&assignmentId=${assignmentId}`}
        replace
      />
    );
  }
  const [revokeOpen, setRevokeOpen] = useState(false);

  const revokeMutation = useMutation({
    mutationFn: () => apiFetch(`/api/v1/assignments/${assignmentId}/revoke`, { method: 'POST' }),
    onSuccess: () => {
      setRevokeOpen(false);
      setHydrated(false);
      pushToast({
        tone: 'success',
        title: 'Đã thu hồi bài tập về trạng thái Nháp',
        description: 'Bạn có thể chỉnh sửa nội dung và xuất bản lại khi hoàn tất.',
      });
      void qc.invalidateQueries({ queryKey: ['assignment-detail', assignmentId] });
      void qc.invalidateQueries({ queryKey: ['assignments', effectiveClassId] });
    },
    onError: (e) => {
      setRevokeOpen(false);
      pushToast({
        tone: 'error',
        title: 'Không thể thu hồi bài tập',
        description: isApiError(e) ? e.message : '',
      });
    },
  });

  useEffect(() => {
    if (!detailQuery.data || hydrated) return;
    const { assignment } = detailQuery.data;
    setTitle(assignment.title);
    const parsed = parseRichContent(assignment.instructions ?? assignment.description ?? '');
    setBodyContent(serializeRichContent(parsed.text, parsed.images));
    setAttachmentItems(
      (parsed.attachments ?? []).map((att) => ({
        localId: crypto.randomUUID(),
        fileName: att.fileName,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
        status: 'SUCCESS',
        progress: 100,
        objectKey: att.objectKey,
      })),
    );
    setDueAt(toDatetimeLocalValue(assignment.dueAt));
    setAllowLate(assignment.allowLate ?? true);
    setRequireFileSubmission(Boolean(assignment.requireFileSubmission));
    if (assignment.allowedFileExtensions && assignment.allowedFileExtensions.length > 0) {
      setAllowedFileExtensions(normalizeAllowedExtensions(assignment.allowedFileExtensions));
    }
    if (assignment.maxFileSizeMb && assignment.maxFileSizeMb > 0) {
      setMaxFileSizeMb(assignment.maxFileSizeMb);
    }
    setHydrated(true);
  }, [detailQuery.data, hydrated]);

  const hasUploading = attachmentItems.some(
    (it) => it.status === 'WAITING' || it.status === 'UPLOADING',
  );

  const successfulAttachments: AttachmentFileRef[] = attachmentItems
    .filter((it) => it.status === 'SUCCESS' && Boolean(it.objectKey))
    .map((it) => ({
      objectKey: it.objectKey!,
      fileName: it.fileName,
      mimeType: it.mimeType,
      sizeBytes: it.sizeBytes,
    }));

  useEffect(() => {
    if (!hasUploading) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUploading]);

  const saveMutation = useMutation({
    onMutate: draftChanges.capture,
    mutationFn: async (targetStatus: 'DRAFT' | 'PUBLISHED') => {
      if (targetStatus === 'PUBLISHED' && hasUploading) {
        throw new Error('Vui lòng đợi các tệp đính kèm tải lên hoàn tất trước khi giao bài.');
      }
      if (!title.trim()) throw new Error('Vui lòng nhập tiêu đề bài tập.');
      const parsed = parseRichContent(bodyContent);
      if (
        targetStatus === 'PUBLISHED' &&
        !parsed.text.trim() &&
        parsed.images.length === 0 &&
        successfulAttachments.length === 0
      ) {
        throw new Error('Vui lòng nhập nội dung, hình ảnh hoặc tệp đính kèm trước khi giao bài.');
      }

      const normalizedAllowed = normalizeAllowedExtensions(allowedFileExtensions);
      if (requireFileSubmission && normalizedAllowed.length === 0) {
        throw new Error('Khi bật bắt buộc nộp tệp, vui lòng chọn ít nhất 1 định dạng cho phép.');
      }

      const serializedInstructions = serializeRichContent(
        parsed.text,
        parsed.images,
        successfulAttachments,
      );
      const dueIso = dueAt ? vietnamInputToIso(dueAt) : null;

      if (!assignmentId) {
        return apiFetch<AssignmentRecordDto>(`/api/v1/classes/${effectiveClassId}/assignments`, {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            instructions: serializedInstructions,
            maxScore: 10,
            dueAt: dueIso,
            allowLate,
            status: targetStatus,
            assignmentType: 'HOMEWORK',
            requireFileSubmission,
            allowedFileExtensions: requireFileSubmission ? normalizedAllowed : [],
            maxFileSizeMb: requireFileSubmission ? maxFileSizeMb : null,
            topics: [],
          }),
        });
      }

      return apiFetch<AssignmentRecordDto>(`/api/v1/assignments/${assignmentId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: title.trim(),
          instructions: serializedInstructions,
          maxScore: detailQuery.data?.assignment.maxScore ?? 10,
          dueAt: dueIso,
          allowLate,
          status: targetStatus,
          assignmentType: 'HOMEWORK',
          requireFileSubmission,
          allowedFileExtensions: requireFileSubmission ? normalizedAllowed : [],
          maxFileSizeMb: requireFileSubmission ? maxFileSizeMb : null,
          rowVersion: detailQuery.data?.assignment.rowVersion ?? 1,
          topics: [],
        }),
      });
    },
    onSuccess: (res, targetStatus, snapshot) => {
      draftChanges.markSaved(snapshot);
      pushToast({
        tone: 'success',
        title: targetStatus === 'PUBLISHED' ? 'Đã giao bài tập cho lớp' : 'Đã lưu bản nháp bài tập',
      });
      void qc.invalidateQueries({ queryKey: ['assignments', effectiveClassId] });
      void qc.invalidateQueries({ queryKey: ['assignment-detail', res.id] });
      if (!isEditMode) {
        navigate(`/assignments/${res.id}/manage`, { replace: true });
      }
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể lưu bài tập',
        description: isApiError(e) ? e.message : e instanceof Error ? e.message : '',
      }),
  });

  if (isEditMode && detailQuery.isLoading) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Skeleton className="h-12 w-64" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (isEditMode && detailQuery.isError && !effectiveClassId) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <EmptyState
          title="Không tải được thông tin bài tập"
          description={
            isApiError(detailQuery.error)
              ? detailQuery.error.message
              : 'Không thể kết nối máy chủ hoặc bạn không có quyền truy cập bài tập này.'
          }
          action={
            <Button onClick={() => void detailQuery.refetch()}>Thử lại</Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col items-start gap-3 sm:flex-row sm:items-center">
          <Link
            to={backNav.to}
            onClick={backNav.onClick}
            className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-indigo-700 hover:underline"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại lớp học
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-[#0F172A]">
                {isEditMode ? title || 'Chỉnh sửa bài tập' : 'Giao bài tập mới'}
              </h1>
              <Badge tone={assignmentStatus === 'PUBLISHED' ? 'success' : 'neutral'}>
                {formatStatusLabel(assignmentStatus)}
              </Badge>
            </div>
            <p className="text-xs text-[#64748B]">{classQuery.data?.name ?? 'Lớp học'}</p>
          </div>
        </div>

        {isEditMode && (
          <div className="flex rounded-lg border border-[#E2E8F0] bg-white p-1">
            <button
              type="button"
              onClick={() => {
                const next = new URLSearchParams(searchParams);
                next.delete('panel');
                setSearchParams(next);
              }}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                activePanel === 'editor' ? 'bg-[#1D4ED8] text-white' : 'text-[#475569] hover:bg-[#F8FAFC]'
              }`}
            >
              Nội dung bài tập
            </button>
            <button
              type="button"
              onClick={() => {
                const next = new URLSearchParams(searchParams);
                next.set('panel', 'submissions');
                setSearchParams(next);
              }}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                activePanel === 'submissions' ? 'bg-[#1D4ED8] text-white' : 'text-[#475569] hover:bg-[#F8FAFC]'
              }`}
            >
              Bài nộp & Phản hồi
            </button>
          </div>
        )}
      </div>

      {isArchived && <p role="status">Lớp đã lưu trữ. Bạn chỉ có thể xem bài tập.</p>}
      {activePanel === 'submissions' && assignmentId ? (
        <AssignmentGradingPanel assignmentId={assignmentId} readOnly={isArchived} />
      ) : (
        <>
          {isEditMode && !isDraftEditable && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200/80 bg-indigo-50/80 p-4 text-sm text-indigo-950 dark:border-indigo-500/30 dark:bg-[#192332] dark:text-indigo-100">
              <div className="flex items-start gap-3">
                <Lock className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Bài tập đang ở trạng thái {formatStatusLabel(assignmentStatus)} (chỉ đọc)</p>
                  <p className="text-xs text-indigo-800 dark:text-indigo-200/80">
                    Để chỉnh sửa tiêu đề, nội dung, tệp đính kèm hoặc hạn nộp, vui lòng thu hồi bài tập về trạng thái Nháp trước.
                  </p>
                </div>
              </div>
              <Button
                variant="primary"
                size="sm"
                disabled={isArchived}
                loading={revokeMutation.isPending}
                onClick={() => setRevokeOpen(true)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Thu hồi về nháp
              </Button>
            </div>
          )}

        <fieldset disabled={isArchived || !isDraftEditable} className="min-w-0 space-y-5 rounded-xl border border-[#E2E8F0] bg-white p-4 sm:p-6 dark:border-[#242B35] dark:bg-[#131A24]">
          <Input
            label="Tiêu đề bài tập"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ví dụ: Đọc tài liệu và hoàn thành bài tập chương 2"
            required
          />

          <RichContentEditor
            label="Nội dung & Hình ảnh hướng dẫn"
            classId={effectiveClassId}
            value={bodyContent}
            onChange={setBodyContent}
            rows={5}
            placeholder="Nhập nội dung bài tập, yêu cầu học sinh cần thực hiện, dán ảnh Ctrl+V hoặc kéo thả ảnh…"
          />

          {/* File attachments */}
          <AttachmentUploadSection
            classId={effectiveClassId}
            classLoading={isEditMode && detailQuery.isLoading}
            items={attachmentItems}
            onChange={setAttachmentItems}
            disabled={isArchived}
          />

          {/* File submission requirement config */}
          <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-slate-900">
              <input
                type="checkbox"
                disabled={isArchived}
                checked={requireFileSubmission}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setRequireFileSubmission(checked);
                  if (checked && allowedFileExtensions.length === 0) {
                    setAllowedFileExtensions(['.pdf', '.docx']);
                  }
                }}
                className="h-4 w-4 rounded accent-indigo-600"
              />
              <span>Bắt buộc học sinh nộp tệp đính kèm</span>
            </label>

            {requireFileSubmission && (
              <div className="border-t border-slate-200/70 pt-3">
                <FileRequirementFields
                  allowedExtensions={allowedFileExtensions}
                  maxFileSizeMb={maxFileSizeMb}
                  maxLimitMb={20}
                  disabled={isArchived}
                  onChangeExtensions={setAllowedFileExtensions}
                  onChangeMaxSizeMb={setMaxFileSizeMb}
                />
                {allowedFileExtensions.length === 0 && (
                  <p role="alert" className="mt-2 text-xs font-medium text-rose-600">
                    Vui lòng chọn ít nhất 1 định dạng tệp cho phép.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Due date */}
          <div className="grid gap-4 sm:grid-cols-2">
            <VietnamDateTimePicker
              label="Hạn nộp bài tập"
              value={dueAt}
              onChange={setDueAt}
              disabled={isArchived}
            />
            <div className="flex items-center pt-6">
              <label className="flex items-center gap-2 text-sm text-[#0F172A]">
                <input
                  type="checkbox"
                  checked={allowLate}
                  onChange={(e) => setAllowLate(e.target.checked)}
                  className="h-4 w-4 accent-[#1D4ED8]"
                />
                Cho phép nộp / đánh dấu hoàn thành sau hạn
              </label>
            </div>
          </div>

          {/* Preview toggle */}
          <div>
            <Button type="button" variant="secondary" size="sm" onClick={() => setShowPreview((p) => !p)}>
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              {showPreview ? 'Ẩn xem trước' : 'Xem trước bài tập'}
            </Button>

            {showPreview && (
              <div className="mt-3 space-y-3 rounded-xl border border-[#BFDBFE] bg-[#F8FAFC] p-4">
                <h3 className="text-base font-bold text-[#0F172A]">{title || '(Chưa có tiêu đề)'}</h3>
                {dueAt && (
                  <p className="text-xs text-[#64748B]">
                    Hạn hoàn thành: {formatDateTimeVi(vietnamInputToIso(dueAt))}
                  </p>
                )}
                <RichContentRenderer content={bodyContent} classId={effectiveClassId} />
                {successfulAttachments.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-[#475569]">Tệp đính kèm:</p>
                    {successfulAttachments.map((att, idx) => (
                      <div key={idx} className="flex items-center gap-1.5 text-xs text-[#1D4ED8]">
                        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{att.fileName}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="draft-actions flex flex-wrap items-center justify-end gap-2">
            {draftChanges.dirty && isDraftEditable && <span role="status" className="draft-note mr-auto">Chưa lưu</span>}
            {hasUploading && (
              <span className="mr-auto text-xs font-medium text-[#D97706]">
                Đang tải tệp lên, vui lòng đợi hoàn tất trước khi giao bài.
              </span>
            )}
            {isDraftEditable && (
              <>
                <Button
                  variant="secondary"
                  disabled={isArchived}
                  loading={saveMutation.isPending}
                  onClick={() => saveMutation.mutate('DRAFT')}
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  Lưu nháp
                </Button>
                <Button
                  disabled={isArchived || hasUploading}
                  loading={saveMutation.isPending}
                  onClick={() => saveMutation.mutate('PUBLISHED')}
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {isEditMode ? 'Xuất bản lại' : 'Giao bài'}
                </Button>
              </>
            )}
          </div>
        </fieldset>
        </>
      )}

      <ConfirmDialog
        open={revokeOpen && !isArchived}
        title="Thu hồi bài tập về Nháp?"
        confirmLabel="Xác nhận thu hồi về nháp"
        description={
          <>
            Bài tập “{title}” sẽ tạm ẩn với học sinh cho đến khi bạn xuất bản lại.
            Toàn bộ bài học sinh đã nộp trước đó vẫn được giữ nguyên.
          </>
        }
        onClose={() => setRevokeOpen(false)}
        loading={revokeMutation.isPending}
        onConfirm={() => revokeMutation.mutate()}
      />
    </div>
  );
}
