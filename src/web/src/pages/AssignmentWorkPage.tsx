import React, { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Download, FileText, Save, Send, Upload } from 'lucide-react';
import { API_BASE_URL, apiFetch, isApiError } from '../lib/api-client';
import { formatQuestionTypeLabel, formatStatusLabel } from '../lib/displayLabels';
import { formatDateTimeVi } from '../lib/pkce';
import { parseRichContent, serializeRichContent } from '../lib/richContent';
import {
  getHomeworkProgressDisplay,
  getHomeworkProgressStatus,
} from '../lib/homeworkProgress';
import { presignAndUploadFile } from '../lib/upload';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import type { AssignmentRecordDto, StudentWorkResponse } from '../types/assignment';
import { Badge, Button, EmptyState, Skeleton, Textarea } from '../components/ui/Primitives';
import { RichContentRenderer } from '../components/assignment/RichContentRenderer';
import { RichContentEditor } from '../components/assignment/RichContentEditor';

interface LocalAnswerState {
  selectedOptionIds: string[];
  textAnswer: string;
  attachmentKey?: string | null;
  attachmentMime?: string | null;
  fileSizeBytes?: number | null;
  clientSeq: number;
}

export function AssignmentWorkPage() {
  const { assignmentId } = useParams();
  const [searchParams] = useSearchParams();
  const classIdFromQuery = searchParams.get('classId') ?? '';
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const [answersMap, setAnswersMap] = useState<Record<string, LocalAnswerState>>({});
  const [draftRowVersion, setDraftRowVersion] = useState<number | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [uploadingQId, setUploadingQId] = useState<string | null>(null);

  // Legacy fallback state (for old assignments without questions)
  const [legacyText, setLegacyText] = useState('');
  const [legacyFile, setLegacyFile] = useState<File | null>(null);
  const [submitErr, setSubmitErr] = useState<string | null>(null);

  const workQuery = useQuery({
    queryKey: ['assignment-my-work', assignmentId, classIdFromQuery],
    enabled: Boolean(assignmentId),
    queryFn: async (): Promise<StudentWorkResponse> => {
      try {
        return await apiFetch<StudentWorkResponse>(`/api/v1/assignments/${assignmentId}/my-work`);
      } catch (err) {
        if (isApiError(err) && err.statusCode === 404 && classIdFromQuery) {
          const list = await apiFetch<AssignmentRecordDto[]>(
            `/api/v1/classes/${classIdFromQuery}/assignments`,
          );
          const found = list.find((a) => a.id === assignmentId);
          if (!found) {
            throw err;
          }
          if (found.status === 'DRAFT') {
            throw {
              statusCode: 403,
              errorCode: 'FORBIDDEN',
              message: 'Bài tập chưa được xuất bản.',
              requestId: '',
            };
          }
          const subs = await apiFetch<
            Array<{
              id: string;
              version: number;
              status: string;
              isLate: boolean;
              score?: number | null;
              feedback?: string | null;
              textContent?: string | null;
              attachmentKey?: string | null;
              scanStatus: string;
              submittedAt?: string | null;
            }>
          >(`/api/v1/assignments/${assignmentId}/submissions`).catch(() => []);

          return {
            assignment: found,
            questions: [],
            draftSubmission: null,
            submittedVersions: subs.map((s) => ({
              ...s,
              needsManualGrading: false,
              gradesPublished: true,
              answers: [],
            })),
          };
        }
        throw err;
      }
    },
  });

  useEffect(() => {
    if (!workQuery.data || hydrated) return;
    const draft = workQuery.data.draftSubmission;
    if (draft) {
      setDraftRowVersion(draft.rowVersion);
      const next: Record<string, LocalAnswerState> = {};
      for (const a of draft.answers) {
        next[a.assignmentQuestionId] = {
          selectedOptionIds: a.selectedOptionIds ?? [],
          textAnswer: a.textAnswer ?? '',
          attachmentKey: a.attachmentKey,
          attachmentMime: a.attachmentMime,
          fileSizeBytes: a.fileSizeBytes,
          clientSeq: a.clientSeq,
        };
      }
      setAnswersMap(next);
    }
    setHydrated(true);
  }, [workQuery.data, hydrated]);

  const buildPayloadAnswers = () =>
    (workQuery.data?.questions ?? [])
      .filter((q) => Boolean(q.id))
      .map((q) => {
        const st = answersMap[q.id!];
        return {
          assignmentQuestionId: q.id!,
          selectedOptionIds: st?.selectedOptionIds ?? [],
          textAnswer: st?.textAnswer ?? null,
          attachmentKey: st?.attachmentKey ?? null,
          attachmentMime: st?.attachmentMime ?? null,
          fileSizeBytes: st?.fileSizeBytes ?? null,
          clientSeq: st?.clientSeq ?? 0,
        };
      });

  const saveDraftMut = useMutation({
    mutationFn: () =>
      apiFetch<{ rowVersion: number }>(`/api/v1/assignments/${assignmentId}/draft`, {
        method: 'PUT',
        body: JSON.stringify({
          rowVersion: draftRowVersion,
          answers: buildPayloadAnswers(),
        }),
      }),
    onSuccess: (res) => {
      setDraftRowVersion(res.rowVersion);
      pushToast({ tone: 'success', title: 'Đã lưu bài nháp' });
      void qc.invalidateQueries({ queryKey: ['assignment-my-work', assignmentId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể lưu nháp',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const submitAnswersMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/assignments/${assignmentId}/submit-answers`, {
        method: 'POST',
        body: JSON.stringify({
          rowVersion: draftRowVersion,
          answers: buildPayloadAnswers(),
        }),
      }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã nộp bài tập thành công' });
      setDraftRowVersion(null);
      setAnswersMap({});
      setHydrated(false);
      void qc.invalidateQueries({ queryKey: ['assignment-my-work', assignmentId] });
      void qc.invalidateQueries({ queryKey: ['assignments', workQuery.data?.assignment.classId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể nộp bài',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const legacySubmitMut = useMutation({
    mutationFn: async (overrideText?: string) => {
      setSubmitErr(null);
      const clsId = workQuery.data?.assignment.classId;
      if (!clsId || !assignmentId) return;
      let attachmentKey: string | null = null;
      let attachmentMime: string | null = null;
      if (!overrideText && legacyFile) {
        const up = await presignAndUploadFile(clsId, 'SUBMISSION', legacyFile);
        attachmentKey = up.objectKey;
        attachmentMime = up.mimeType;
      }
      const textToSend = overrideText ?? (legacyText.trim() || null);
      return apiFetch(`/api/v1/assignments/${assignmentId}/submissions`, {
        method: 'POST',
        body: JSON.stringify({
          textContent: textToSend,
          attachmentKey,
          attachmentMime,
        }),
      });
    },
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã nộp bài tập' });
      setLegacyText('');
      setLegacyFile(null);
      setSubmitErr(null);
      void qc.invalidateQueries({ queryKey: ['assignment-my-work', assignmentId] });
      void qc.invalidateQueries({ queryKey: ['assignments', workQuery.data?.assignment.classId] });
      void qc.invalidateQueries({ queryKey: ['submissions', assignmentId] });
    },
    onError: (e) => {
      const msg = isApiError(e) ? e.message : e instanceof Error ? e.message : 'Không thể nộp bài. Vui lòng thử lại.';
      setSubmitErr(msg);
      pushToast({
        tone: 'error',
        title: 'Không thể nộp bài',
        description: msg,
      });
    },
  });

  const handleDownloadAttachment = async (classId: string, objectKey: string, fileName: string) => {
    try {
      const token = useAuthStore.getState().accessToken;
      const headers = new Headers();
      if (token) headers.set('Authorization', `Bearer ${token}`);
      const res = await fetch(
        `${API_BASE_URL}/api/v1/classes/${classId}/files?objectKey=${encodeURIComponent(objectKey)}`,
        { headers, credentials: 'include' },
      );
      if (!res.ok) {
        if (res.status === 403) throw new Error('Bạn không có quyền tải tệp đính kèm này (HTTP 403).');
        if (res.status === 404) throw new Error('Tệp không tồn tại trên kho lưu trữ hoặc API tải tệp chưa sẵn sàng (HTTP 404).');
        throw new Error(`Lỗi tải tệp (HTTP ${res.status}).`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể tải tài liệu đính kèm',
        description: err instanceof Error ? err.message : '',
      });
    }
  };

  const handleFileUploadForQuestion = async (qId: string, file: File) => {
    const clsId = workQuery.data?.assignment.classId;
    if (!clsId) return;
    setUploadingQId(qId);
    try {
      const up = await presignAndUploadFile(clsId, 'SUBMISSION', file);
      setAnswersMap((prev) => {
        const cur = prev[qId] ?? { selectedOptionIds: [], textAnswer: '', clientSeq: 0 };
        return {
          ...prev,
          [qId]: {
            ...cur,
            attachmentKey: up.objectKey,
            attachmentMime: up.mimeType,
            fileSizeBytes: file.size,
            clientSeq: cur.clientSeq + 1,
          },
        };
      });
      pushToast({ tone: 'success', title: 'Đã tải tệp lên', description: file.name });
    } catch (e) {
      pushToast({
        tone: 'error',
        title: 'Lỗi tải tệp',
        description: isApiError(e) ? e.message : '',
      });
    } finally {
      setUploadingQId(null);
    }
  };

  if (workQuery.isLoading) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Skeleton className="h-12 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (workQuery.isError || !workQuery.data) {
    const err = workQuery.error;
    const status = isApiError(err) ? err.statusCode : undefined;
    const errorTitle =
      status === 401
        ? 'Chưa xác thực tài khoản'
        : status === 403
          ? 'Không có quyền truy cập bài tập'
          : status === 404
            ? 'Không tìm thấy bài tập'
            : status && status >= 500
              ? 'Hệ thống đang gặp sự cố'
              : 'Không thể mở bài tập';
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <EmptyState
          title={errorTitle}
          description={
            isApiError(err)
              ? err.message
              : 'Không thể tải thông tin bài tập. Vui lòng thử lại.'
          }
        />
      </div>
    );
  }

  const { assignment, questions, draftSubmission, submittedVersions } = workQuery.data;
  const isClosed = assignment.status === 'CLOSED';
  const isHomework = assignment.assignmentType
    ? assignment.assignmentType === 'HOMEWORK'
    : questions.length === 0;
  const examAlreadySubmitted =
    !isHomework && (Boolean(workQuery.data.hasSubmitted) || submittedVersions.length > 0);
  const homeworkProgressStatus = isHomework
    ? getHomeworkProgressStatus({
        submissions: submittedVersions,
        hasDraft: Boolean(draftSubmission),
      })
    : 'CHUA_LAM';
  const homeworkProgressDisplay = getHomeworkProgressDisplay(homeworkProgressStatus);
  const validHomeworkSubmission =
    isHomework && homeworkProgressStatus === 'DA_LAM'
      ? submittedVersions.find(
          (s) => s.status === 'SUBMITTED' || s.status === 'LATE' || s.status === 'GRADED',
        ) ?? null
      : null;
  const parsedInstructions = parseRichContent(assignment.instructions);
  const instructionsDisplay = serializeRichContent(parsedInstructions.text, parsedInstructions.images);
  const teacherAttachments = parsedInstructions.attachments ?? [];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to={`/classes/${assignment.classId}?tab=${!isHomework ? 'quizzes' : 'assignments'}`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] hover:bg-[#F8FAFC]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Quay lại lớp học
        </Link>
        {isHomework ? (
          <Badge tone={homeworkProgressDisplay.tone}>{homeworkProgressDisplay.label}</Badge>
        ) : examAlreadySubmitted ? (
          <Badge tone="success">Đã hoàn thành</Badge>
        ) : (
          <Badge tone={assignment.status === 'PUBLISHED' ? 'success' : 'neutral'}>
            {formatStatusLabel(assignment.status)}
          </Badge>
        )}
      </div>

      {/* Assignment info */}
      <section className="space-y-3 rounded-2xl border border-[#E2E8F0] bg-white p-6">
        <h1 className="text-2xl font-bold text-[#0F172A]">{assignment.title}</h1>
        {assignment.description && <p className="text-sm text-[#475569]">{assignment.description}</p>}
        <div className="flex flex-wrap gap-4 text-xs text-[#64748B]">
          {!isHomework && (
            <span>
              Điểm tối đa: <strong className="font-mono-num text-[#0F172A]">{assignment.maxScore}</strong>
            </span>
          )}
          <span>Hạn hoàn thành: {formatDateTimeVi(assignment.dueAt)}</span>
          {assignment.closeAt && <span>Đóng bài: {formatDateTimeVi(assignment.closeAt)}</span>}
          {draftSubmission && (
            <span className="text-[#1D4ED8]">
              Đã lưu nháp lúc {formatDateTimeVi(draftSubmission.updatedAt)}
            </span>
          )}
        </div>
        {(parsedInstructions.text.trim() || parsedInstructions.images.length > 0) && (
          <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 text-sm text-[#1E3A8A]">
            <strong className="block mb-1.5">{!isHomework ? 'Hướng dẫn làm bài:' : 'Nội dung bài tập:'}</strong>
            <RichContentRenderer content={instructionsDisplay} classId={assignment.classId} />
          </div>
        )}
        {teacherAttachments.length > 0 && (
          <div className="space-y-2 pt-1">
            <p className="text-xs font-semibold text-[#475569]">Tài liệu đính kèm:</p>
            <div className="flex flex-wrap gap-2">
              {teacherAttachments.map((att, i) => (
                <button
                  key={`${att.objectKey}-${i}`}
                  type="button"
                  onClick={() => void handleDownloadAttachment(assignment.classId, att.objectKey, att.fileName)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{att.fileName}</span>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Question-based workspace or simple assignment completion/submission */}
      {examAlreadySubmitted ? (
        <section className="space-y-4 rounded-2xl border border-[#BBF7D0] bg-[#F0FDF4] p-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-[#15803D]" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[#166534]">
                Bạn đã hoàn thành bài kiểm tra.
              </h2>
              <p className="text-sm text-[#166534]">
                Bài kiểm tra này chỉ được nộp một lần.
              </p>
              {(workQuery.data.submittedAt || submittedVersions[0]?.submittedAt) && (
                <p className="text-xs text-[#15803D]">
                  Thời gian nộp: {formatDateTimeVi(workQuery.data.submittedAt ?? submittedVersions[0]?.submittedAt)}
                </p>
              )}
            </div>
          </div>
          <div>
            <Link
              to={`/classes/${assignment.classId}?tab=quizzes`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Quay lại lớp học
            </Link>
          </div>
        </section>
      ) : !isClosed && (
        <section className="space-y-4 rounded-2xl border border-[#E2E8F0] bg-white p-6">
          <h2 className="text-base font-semibold text-[#0F172A]">
            {!isHomework ? 'Làm bài kiểm tra' : 'Nộp bài tập'}
          </h2>

          {isHomework ? (
            validHomeworkSubmission ? (
              <div className="space-y-3 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-sm font-semibold text-[#15803D]">
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    <span>Đã nộp</span>
                  </div>
                  {validHomeworkSubmission.submittedAt && (
                    <span className="text-xs text-[#166534]">
                      Nộp lúc: {formatDateTimeVi(validHomeworkSubmission.submittedAt)}
                    </span>
                  )}
                </div>

                {validHomeworkSubmission.textContent && (
                  <div className="rounded-lg border border-[#DCFCE7] bg-white p-3">
                    <RichContentRenderer
                      content={validHomeworkSubmission.textContent}
                      classId={assignment.classId}
                      compact
                    />
                  </div>
                )}

                {validHomeworkSubmission.feedback && (
                  <div className="rounded-lg border border-[#BBF7D0] bg-white p-3 text-xs text-[#166534]">
                    <strong>Nhận xét của giáo viên:</strong> {validHomeworkSubmission.feedback}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {submitErr && (
                  <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">
                    {submitErr}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3">
                  <span className="text-xs text-[#166534]">
                    Nếu bài tập chỉ yêu cầu đọc tài liệu hoặc tự luyện, bạn có thể bấm đánh dấu hoàn thành ngay.
                  </span>
                  <Button
                    size="sm"
                    disabled={legacySubmitMut.isPending}
                    loading={legacySubmitMut.isPending}
                    onClick={() => legacySubmitMut.mutate('Đã hoàn thành bài tập')}
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    {legacySubmitMut.isPending ? 'Đang nộp...' : 'Đánh dấu đã hoàn thành'}
                  </Button>
                </div>

                <RichContentEditor
                  label="Hoặc nhập nội dung / hình ảnh bài nộp (tùy chọn)"
                  classId={assignment.classId}
                  value={legacyText}
                  onChange={setLegacyText}
                  rows={4}
                  placeholder="Nhập câu trả lời, ghi chú hoặc dán/kéo thả ảnh bài làm…"
                />
                <div>
                  <label htmlFor="legacy-sub-file" className="block text-sm font-medium text-[#0F172A]">
                    Tệp đính kèm (≤ 20 MB)
                  </label>
                  <input
                    id="legacy-sub-file"
                    type="file"
                    disabled={legacySubmitMut.isPending}
                    onChange={(e) => setLegacyFile(e.target.files?.[0] ?? null)}
                    className="mt-1 text-sm"
                  />
                </div>
                <Button
                  disabled={legacySubmitMut.isPending}
                  loading={legacySubmitMut.isPending}
                  onClick={() => legacySubmitMut.mutate(undefined)}
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {legacySubmitMut.isPending ? 'Đang nộp...' : 'Nộp bài'}
                </Button>
              </div>
            )
          ) : (
            <div className="space-y-5">
              {questions.map((q, idx) => {
                const qId = q.id!;
                const state = answersMap[qId] ?? { selectedOptionIds: [], textAnswer: '', clientSeq: 0 };
                return (
                  <div key={qId} className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-[#1D4ED8]">Câu {idx + 1}</span>
                        <Badge tone="neutral">{formatQuestionTypeLabel(q.questionType)}</Badge>
                      </div>
                      <span className="font-mono-num text-xs font-semibold text-[#0F172A]">
                        {q.maxPoints} điểm
                      </span>
                    </div>

                    <RichContentRenderer content={q.content} classId={assignment.classId} />

                    {(q.questionType === 'SINGLE' || q.questionType === 'MULTI' || q.questionType === 'TRUE_FALSE') && (
                      <div className="space-y-2">
                        {(q.options ?? []).map((opt) => {
                          const optId = opt.id ?? opt.label;
                          const checked = state.selectedOptionIds.includes(optId);
                          return (
                            <label
                              key={optId}
                              className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm transition ${
                                checked
                                  ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#0F172A]'
                                  : 'border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                              }`}
                            >
                              <input
                                type={q.questionType === 'MULTI' ? 'checkbox' : 'radio'}
                                name={`q-${qId}`}
                                checked={checked}
                                onChange={(e) => {
                                  setAnswersMap((prev) => {
                                    const cur = prev[qId] ?? {
                                      selectedOptionIds: [],
                                      textAnswer: '',
                                      clientSeq: 0,
                                    };
                                    const nextSelected =
                                      q.questionType === 'MULTI'
                                        ? e.target.checked
                                          ? [...cur.selectedOptionIds, optId]
                                          : cur.selectedOptionIds.filter((x) => x !== optId)
                                        : [optId];
                                    return {
                                      ...prev,
                                      [qId]: {
                                        ...cur,
                                        selectedOptionIds: nextSelected,
                                        clientSeq: cur.clientSeq + 1,
                                      },
                                    };
                                  });
                                }}
                                className="mt-1 h-4 w-4 shrink-0 accent-[#1D4ED8]"
                              />
                              <div className="flex min-w-0 flex-1 items-start gap-2">
                                <strong className="mt-0.5 shrink-0">{opt.label}.</strong>
                                <div className="min-w-0 flex-1">
                                  <RichContentRenderer
                                    content={opt.content}
                                    images={opt.images}
                                    classId={assignment.classId}
                                    compact
                                  />
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}

                    {(q.questionType === 'SHORT' || q.questionType === 'ESSAY') && (
                      <Textarea
                        label="Câu trả lời của bạn"
                        rows={q.questionType === 'ESSAY' ? 4 : 2}
                        value={state.textAnswer}
                        onChange={(e) =>
                          setAnswersMap((prev) => {
                            const cur = prev[qId] ?? {
                              selectedOptionIds: [],
                              textAnswer: '',
                              clientSeq: 0,
                            };
                            return {
                              ...prev,
                              [qId]: {
                                ...cur,
                                textAnswer: e.target.value,
                                clientSeq: cur.clientSeq + 1,
                              },
                            };
                          })
                        }
                        placeholder="Nhập câu trả lời…"
                      />
                    )}

                    {q.questionType === 'FILE' && (
                      <div className="space-y-2">
                        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]">
                          <Upload className="h-4 w-4" aria-hidden="true" />
                          {uploadingQId === qId ? 'Đang tải lên…' : 'Chọn tệp nộp bài (≤ 20 MB)'}
                          <input
                            type="file"
                            className="sr-only"
                            disabled={uploadingQId === qId}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void handleFileUploadForQuestion(qId, file);
                            }}
                          />
                        </label>
                        {state.attachmentKey && (
                          <p className="text-xs text-[#15803D]">
                            Đã đính kèm: <code>{state.attachmentKey}</code>
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <Button
                  variant="secondary"
                  disabled={saveDraftMut.isPending || submitAnswersMut.isPending}
                  loading={saveDraftMut.isPending}
                  onClick={() => saveDraftMut.mutate()}
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  Lưu nháp
                </Button>
                <Button
                  disabled={saveDraftMut.isPending || submitAnswersMut.isPending}
                  loading={submitAnswersMut.isPending}
                  onClick={() => submitAnswersMut.mutate()}
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  Nộp bài
                </Button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
