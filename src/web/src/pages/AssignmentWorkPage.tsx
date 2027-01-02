import { formatUserFriendlyError } from '../lib/displayLabels';
import { AnalysisScope } from '../components/ui/AnalysisScope';
import React, { useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/ui/Modal';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarClock, CheckCircle2, Clock, Download, FileText, PlayCircle, Save, Send, Upload, X } from 'lucide-react';
import { API_BASE_URL, apiFetch, isApiError } from '../lib/api-client';
import { useBackNavigation } from '../lib/navigation';
import { formatQuestionTypeLabel, formatStatusLabel } from '../lib/displayLabels';
import { formatDateTimeVi, formatScore } from '../lib/pkce';
import { parseRichContent, serializeRichContent } from '../lib/richContent';
import {
  getHomeworkProgressDisplay,
  getHomeworkProgressStatus,
  isHomeworkGraded,
} from '../lib/homeworkProgress';
import {
  checkDocumentHeader,
  formatFileSizeDisplay,
  normalizeAllowedExtensions,
  presignAndUploadFile,
  validateSubmissionFileAgainstRules,
} from '../lib/upload';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import type { AssignmentRecordDto, StudentWorkResponse } from '../types/assignment';
import {
  isInteractiveStructuredType,
  resolveInteractionType,
  type EssayUploadConfig,
  type StudentStructuredAnswer,
} from '../types/interaction';
import { QuestionInteractionView } from '../components/question/QuestionInteractionView';
import { Badge, Button, EmptyState, Skeleton, Textarea } from '../components/ui/Primitives';
import { RichContentRenderer } from '../components/assignment/RichContentRenderer';
import { RichContentEditor } from '../components/assignment/RichContentEditor';

interface LocalAnswerState {
  selectedOptionIds: string[];
  textAnswer: string;
  structuredAnswer?: StudentStructuredAnswer | null;
  attachmentKey?: string | null;
  attachmentMime?: string | null;
  fileSizeBytes?: number | null;
  clientSeq: number;
}

function getHiddenScoreReason(
  assignment: AssignmentRecordDto,
  isHomework: boolean,
  submissionStatus?: string | null,
): string {
  const policy = (assignment.publishGradesPolicy ?? '').trim().toUpperCase();
  if (policy === 'NEVER') return 'Bài này không công bố điểm';
  const isClosed =
    assignment.status === 'CLOSED' ||
    (Boolean(assignment.closeAt) && new Date(assignment.closeAt!).getTime() <= Date.now());
  if (policy === 'AFTER_CLOSE' && !isClosed) return 'Điểm được xem sau khi bài đóng';
  if (isHomework && (submissionStatus ?? '').trim().toUpperCase() !== 'GRADED') {
    return 'Đang chờ giáo viên chấm';
  }
  return 'Điểm chưa được công bố';
}

export function AssignmentWorkPage() {
  const { assignmentId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const classIdFromQuery = searchParams.get('classId') ?? '';
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();
  const [startingQuizHomework, setStartingQuizHomework] = useState(false);

  const [answersMap, setAnswersMap] = useState<Record<string, LocalAnswerState>>({});
  const [draftRowVersion, setDraftRowVersion] = useState<number | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [uploadingQId, setUploadingQId] = useState<string | null>(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [imageUploads, setImageUploads] = useState(0);
  const trackImages = (busy: boolean) => setImageUploads(n => n + (busy ? 1 : -1));
  const uploading = !!uploadingQId || imageUploads > 0;

  // Legacy fallback state (for old assignments without questions)
  const [legacyText, setLegacyText] = useState('');
  const selectionVersion = React.useRef(0);
  const [legacyFile, setLegacyFile] = useState<File | null>(null);
  const [legacyFileErr, setLegacyFileErr] = useState<string | null>(null);
  const [questionFileErrors, setQuestionFileErrors] = useState<Record<string, string | null>>({});
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [confirmRead, setConfirmRead] = useState(false);
  const hasLegacyDraft = Boolean(legacyText.trim() || legacyFile);

  const workQuery = useQuery({
    queryKey: ['assignment-my-work', assignmentId, classIdFromQuery],
    enabled: Boolean(assignmentId),
    refetchInterval: q => q.state.data?.submittedVersions?.[0]?.scanStatus === 'PENDING' ? 4000 : false,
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

  const latestSubmission = workQuery.data?.submittedVersions?.[0];
  useEffect(() => {
    if (latestSubmission?.scanStatus !== 'REJECTED') return;
    setLegacyText(current => current || latestSubmission.textContent || '');
    void qc.invalidateQueries({ queryKey: ['assignments', workQuery.data?.assignment.classId] });
  }, [latestSubmission, qc, workQuery.data?.assignment.classId]);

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
          structuredAnswer: a.structuredAnswer ?? null,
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
          structuredAnswer: st?.structuredAnswer ?? null,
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
      setConfirmSubmit(false);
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
      const asg = workQuery.data?.assignment;
      const requireFile = Boolean(asg?.requireFileSubmission);
      const allowedExts = normalizeAllowedExtensions(asg?.allowedFileExtensions);
      const maxMb = asg?.maxFileSizeMb ?? (requireFile ? 10 : 20);

      if (overrideText && (hasLegacyDraft || requireFile)) {
        throw new Error(requireFile ? 'Bài tập này bắt buộc nộp tệp bài làm.' : 'Bạn đang có nội dung chưa nộp.');
      }
      if (requireFile && !legacyFile) {
        throw new Error('Bài tập này bắt buộc phải tải lên tệp bài làm trước khi nộp.');
      }
      if (!overrideText && !hasLegacyDraft) throw new Error('Hãy nhập nội dung hoặc chọn tệp để nộp.');
      if (legacyFile) {
        const err = validateSubmissionFileAgainstRules(legacyFile, allowedExts, maxMb);
        if (err) throw new Error(err);
      }

      const clsId = asg?.classId;
      if (!clsId || !assignmentId) return;
      let attachmentKey: string | null = null;
      let attachmentMime: string | null = null;
      if (!overrideText && legacyFile) {
        const up = await presignAndUploadFile(clsId, 'SUBMISSION', legacyFile, undefined, {
          assignmentId,
          allowedExtensions: allowedExts,
          maxFileSizeMb: maxMb,
        });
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
      setLegacyFileErr(null);
      setSubmitErr(null);
      void qc.invalidateQueries({ queryKey: ['assignment-my-work', assignmentId] });
      void qc.invalidateQueries({ queryKey: ['assignments', workQuery.data?.assignment.classId] });
      void qc.invalidateQueries({ queryKey: ['submissions', assignmentId] });
    },
    onError: (e) => {
      const msg = isApiError(e) ? e.message : formatUserFriendlyError(null, e instanceof Error ? e.message : null, undefined, 'Không thể nộp bài. Vui lòng thử lại.');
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
        if (res.status === 403) throw new Error('Bạn không có quyền tải tệp đính kèm này.');
        if (res.status === 404) throw new Error('Không tìm thấy tệp. Hãy liên hệ giáo viên để kiểm tra lại.');
        throw new Error('Không thể tải tệp. Vui lòng thử lại.');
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
        description: formatUserFriendlyError(null, err instanceof Error ? err.message : null),
      });
    }
  };

  const handleFileUploadForQuestion = async (
    qId: string,
    file: File,
    allowedExts?: string[] | null,
    maxMb?: number | null,
  ) => {
    const clsId = workQuery.data?.assignment.classId;
    if (!clsId) return;
    const validationErr = validateSubmissionFileAgainstRules(file, allowedExts, maxMb);
    if (validationErr) {
      setQuestionFileErrors((prev) => ({ ...prev, [qId]: validationErr }));
      return;
    }
    setQuestionFileErrors((prev) => ({ ...prev, [qId]: null }));
    setUploadingQId(qId);
    try {
      const up = await presignAndUploadFile(clsId, 'SUBMISSION', file, undefined, {
        assignmentId,
        questionId: qId,
        allowedExtensions: allowedExts,
        maxFileSizeMb: maxMb,
      });
      setAnswersMap((prev) => {
        const cur = prev[qId] ?? { selectedOptionIds: [], textAnswer: '', clientSeq: 0 };
        return {
          ...prev,
          [qId]: {
            ...cur,
            attachmentKey: up.objectKey,
            attachmentMime: up.mimeType,
            fileSizeBytes: file.size,
            structuredAnswer: {
              ...(cur.structuredAnswer ?? {}),
              fileKey: up.objectKey,
              fileName: file.name,
              fileSizeBytes: file.size,
              attachmentMime: up.mimeType,
            },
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

  const backFallback = workQuery.data?.assignment
    ? `/classes/${workQuery.data.assignment.classId}?tab=${
        (workQuery.data.assignment.assignmentType
          ? workQuery.data.assignment.assignmentType === 'HOMEWORK'
          : (workQuery.data.questions?.length ?? 0) === 0)
          ? 'assignments'
          : 'quizzes'
      }`
    : '/classes';
  const backNav = useBackNavigation(backFallback);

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
  if (assignment.status === 'NOT_OPENED' && assignment.openAt) {
    const time = formatDateTimeVi(assignment.openAt);
    return <section className="space-y-4 p-6">
      <h1>{assignment.title}</h1>
        <AnalysisScope />
      <p role="status">Bài kiểm tra chưa mở — mở lúc {time}</p>
      <Button onClick={() => void workQuery.refetch()}>Kiểm tra lại</Button>
    </section>;
  }

  if (assignment.assignmentType === 'QUIZ_HOMEWORK' && assignment.linkedQuizId) {
    const linkedQuiz = workQuery.data.linkedQuiz;
    const attempts = workQuery.data.attempts ?? [];
    const activeAttemptId = workQuery.data.activeAttemptId ?? null;
    const bestScore = workQuery.data.bestScore ?? null;
    const durationLimit = linkedQuiz?.durationMinutes ?? assignment.durationMinutes ?? null;
    const maxAttemptsLimit = linkedQuiz?.maxAttempts ?? assignment.maxAttempts ?? null;
    const questionCount = linkedQuiz?.questionCount ?? assignment.questionCount ?? 0;
    const dueMs = assignment.dueAt ? new Date(assignment.dueAt).getTime() : null;
    const isOverdue = Boolean(dueMs !== null && Date.now() > dueMs);
    const attemptsExhausted = Boolean(maxAttemptsLimit && maxAttemptsLimit > 0 && attempts.length >= maxAttemptsLimit);
    const canStartNew =
      assignment.status === 'PUBLISHED' &&
      !workQuery.data.readOnly &&
      !isOverdue &&
      !attemptsExhausted;

    const handleStartQuizHomework = async () => {
      if (startingQuizHomework || !assignment.linkedQuizId) return;
      setStartingQuizHomework(true);
      try {
        const res = await apiFetch<{ attemptId: string }>(`/api/v1/quizzes/${assignment.linkedQuizId}/attempts`, {
          method: 'POST',
        });
        navigate(`/attempts/${res.attemptId}`, {
          state: { initialAttempt: { ...res, receivedAt: Date.now() }, rulesAccepted: true },
        });
      } catch (err) {
        pushToast({
          tone: 'error',
          title: 'Không thể bắt đầu làm bài tập',
          description: isApiError(err) ? err.message : '',
        });
      } finally {
        setStartingQuizHomework(false);
      }
    };

    return (
      <div className="mx-auto max-w-4xl space-y-6 pb-10">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs dark:border-[#242B35] dark:bg-[#131A24]">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-2">
              <Link
                to={`/classes/${assignment.classId}?tab=assignments`}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Quay lại danh sách bài tập
              </Link>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  {assignment.title}
                </h1>
                <Badge tone="info">Trắc nghiệm · {questionCount} câu</Badge>
                <Badge tone={assignment.status === 'PUBLISHED' ? 'success' : 'neutral'}>
                  {formatStatusLabel(assignment.status)}
                </Badge>
              </div>
              {(assignment.description || assignment.instructions) && (
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {assignment.description || assignment.instructions}
                </p>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {activeAttemptId ? (
                <Button variant="primary" onClick={() => navigate(`/attempts/${activeAttemptId}`)}>
                  <PlayCircle className="h-4 w-4" aria-hidden="true" />
                  Tiếp tục làm bài
                </Button>
              ) : (
                <Button
                  variant="primary"
                  disabled={!canStartNew}
                  loading={startingQuizHomework}
                  onClick={() => void handleStartQuizHomework()}
                >
                  <PlayCircle className="h-4 w-4" aria-hidden="true" />
                  {attempts.length > 0 ? 'Làm lại bài tập' : 'Bắt đầu làm bài'}
                </Button>
              )}
            </div>
          </div>

          <div className="mt-5 grid gap-3 border-t border-slate-100 pt-5 sm:grid-cols-2 lg:grid-cols-4 dark:border-[#242B35]">
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-[#282E36] dark:bg-[#151C27]">
              <p className="text-xs text-slate-500 dark:text-slate-400">Số câu &amp; Thang điểm</p>
              <p className="mt-1 font-mono-num text-base font-bold text-slate-900 dark:text-slate-100">
                {questionCount} câu • {formatScore(assignment.maxScore)} điểm
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-[#282E36] dark:bg-[#151C27]">
              <p className="text-xs text-slate-500 dark:text-slate-400">Thời gian làm</p>
              <p className="mt-1 flex items-center gap-1.5 font-mono-num text-base font-bold text-slate-900 dark:text-slate-100">
                <Clock className="h-4 w-4 text-indigo-500" aria-hidden="true" />
                {durationLimit ? `${durationLimit} phút` : 'Không giới hạn'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-[#282E36] dark:bg-[#151C27]">
              <p className="text-xs text-slate-500 dark:text-slate-400">Số lượt làm</p>
              <p className="mt-1 font-mono-num text-base font-bold text-slate-900 dark:text-slate-100">
                {maxAttemptsLimit ? `${attempts.length} / ${maxAttemptsLimit} lượt` : `${attempts.length} lượt · Không giới hạn`}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-[#282E36] dark:bg-[#151C27]">
              <p className="text-xs text-slate-500 dark:text-slate-400">Hạn nộp</p>
              <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <CalendarClock className="h-3.5 w-3.5 shrink-0 text-indigo-500" aria-hidden="true" />
                <span>{assignment.dueAt ? formatDateTimeVi(assignment.dueAt) : 'Không giới hạn'}</span>
              </p>
            </div>
          </div>

          {!canStartNew && !activeAttemptId && (
            <div role="status" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
              {isOverdue
                ? 'Bài tập đã quá hạn nộp bài.'
                : attemptsExhausted
                  ? 'Bạn đã hoàn thành hết số lượt làm bài cho phép.'
                  : 'Bài tập hiện không mở để làm mới.'}
            </div>
          )}

          {bestScore !== null && bestScore !== undefined && (
            <div className="mt-4 inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              Điểm cao nhất: <span className="font-mono-num">{formatScore(bestScore)} / {formatScore(assignment.maxScore)}</span>
            </div>
          )}
        </div>

        <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs dark:border-[#242B35] dark:bg-[#131A24]">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Lịch sử các lượt làm ({attempts.length})
          </h2>
          {attempts.length === 0 ? (
            <EmptyState
              title="Bạn chưa làm bài tập này"
              description="Bấm nút Bắt đầu làm bài ở phía trên để làm bài tập câu hỏi."
            />
          ) : (
            <div className="space-y-2.5">
              {attempts.map((att) => (
                <div
                  key={att.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-[#282E36] dark:bg-[#151C27]"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        Lượt #{att.attemptNumber}
                      </span>
                      <Badge tone={att.status === 'SUBMITTED' ? 'success' : 'warning'}>
                        {formatStatusLabel(att.status)}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Bắt đầu: {formatDateTimeVi(att.startedAt)}
                      {att.submittedAt ? ` • Nộp lúc: ${formatDateTimeVi(att.submittedAt)}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {att.status === 'SUBMITTED' && (
                      <div className="text-right">
                        <span className="font-mono-num text-sm font-bold text-indigo-700 dark:text-indigo-300">
                          {att.finalScore !== null && att.finalScore !== undefined
                            ? `${formatScore(att.finalScore)} / ${formatScore(att.maxScore)}`
                            : 'Đang chờ chấm'}
                        </span>
                      </div>
                    )}
                    {att.status === 'IN_PROGRESS' ? (
                      <Button size="sm" onClick={() => navigate(`/attempts/${att.id}`)}>
                        Tiếp tục làm
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => navigate(`/attempts/${att.id}/result`)}
                      >
                        Xem kết quả &amp; đáp án
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }
  const isClosed = assignment.status === 'CLOSED' || workQuery.data.readOnly;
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
  const homeworkGraded = isHomework
    ? isHomeworkGraded({ submissions: submittedVersions })
    : false;
  const homeworkProgressDisplay = getHomeworkProgressDisplay(homeworkProgressStatus, homeworkGraded);
  const validHomeworkSubmission =
    isHomework && homeworkProgressStatus === 'DA_LAM'
      ? submittedVersions.find(
          s => s.scanStatus !== 'REJECTED' && ['SUBMITTED', 'LATE', 'GRADED'].includes(s.status),
        ) ?? null
      : null;
  const latest = submittedVersions[0];
  const rejected = latest?.scanStatus === 'REJECTED';
  const answered = buildPayloadAnswers().filter((a) => {
    if (a.selectedOptionIds.length || a.textAnswer?.trim() || a.attachmentKey) return true;
    const sa = a.structuredAnswer;
    if (!sa) return false;
    return Boolean(
      Object.keys(sa.choices ?? {}).length ||
        Object.keys(sa.pairs ?? {}).length ||
        Object.values(sa.blanks ?? {}).some((v) => v.trim().length > 0) ||
        (sa.orderedIds?.length ?? 0) > 0 ||
        sa.fileKey,
    );
  }).length;
  const parsedInstructions = parseRichContent(assignment.instructions);
  const instructionsDisplay = serializeRichContent(parsedInstructions.text, parsedInstructions.images);
  const teacherAttachments = parsedInstructions.attachments ?? [];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to={backNav.to}
          onClick={backNav.onClick}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] hover:bg-[#F8FAFC]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Quay lại lớp học
        </Link>
        {isHomework ? (
          rejected ? <Badge tone="danger">Tệp bị từ chối</Badge> :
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
        <AnalysisScope />
        {assignment.description && <p className="text-sm text-[#475569]">{assignment.description}</p>}
        <div className="flex flex-wrap gap-4 text-xs text-[#64748B] dark:text-slate-400">
          <span>
            Điểm tối đa:{' '}
            <strong className="font-mono-num text-[#0F172A] dark:text-slate-100">
              {formatScore(assignment.maxScore)}
            </strong>
          </span>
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
          {latest?.score != null ? (
            <div className="space-y-4">
              <h3 className="font-semibold text-[#0F172A] dark:text-slate-100">
                Điểm bài kiểm tra · {formatScore(latest.score)}/{formatScore(assignment.maxScore)}
              </h3>
              {latest.feedback && <p>Nhận xét của giáo viên · {latest.feedback}</p>}
              {questions.map((q, index) => {
                const answer = latest.answers.find(a => a.assignmentQuestionId === q.id);
                const accepted = Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers : q.acceptedAnswers?.answers;
                const it = resolveInteractionType(q.interactionType, q.questionType, q.options);
                const isInteractive = isInteractiveStructuredType(it);
                const hasAnyStructured = Boolean(
                  answer?.structuredAnswer &&
                    (Object.keys(answer.structuredAnswer.choices ?? {}).length ||
                      Object.keys(answer.structuredAnswer.pairs ?? {}).length ||
                      Object.keys(answer.structuredAnswer.blanks ?? {}).length ||
                      (answer.structuredAnswer.orderedIds?.length ?? 0) > 0 ||
                      answer.structuredAnswer.fileKey),
                );
                return <article key={q.id} className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#282E36] dark:bg-[#131A24]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-medium text-[#0F172A] dark:text-slate-100">
                      Câu {index + 1} · {formatScore(answer?.awardedPoints ?? 0)}/{formatScore(q.maxPoints)} điểm
                    </h4>
                    <Badge tone="neutral">{formatQuestionTypeLabel(it)}</Badge>
                  </div>
                  {it !== 'FILL_BLANK' && <RichContentRenderer content={q.content} classId={assignment.classId} />}
                  {isInteractive || it === 'FILE_UPLOAD' ? (
                    <QuestionInteractionView
                      interactionType={it}
                      mode="result"
                      content={q.content}
                      interactionConfig={q.interactionConfig}
                      correctInteractionAnswer={assignment.showCorrectAnswers ? q.interactionConfig : undefined}
                      structuredAnswer={
                        answer?.structuredAnswer ??
                        (answer?.attachmentKey ? { fileKey: answer.attachmentKey } : null)
                      }
                      textAnswer={answer?.textAnswer}
                      showAnswer={assignment.showCorrectAnswers}
                      classId={assignment.classId}
                    />
                  ) : (
                    <>
                      {answer?.textAnswer && <RichContentRenderer content={answer.textAnswer} classId={assignment.classId} />}
                      {answer?.attachmentKey && <p>Đã nộp tệp</p>}
                      {!answer?.textAnswer && !answer?.attachmentKey && !answer?.selectedOptionIds?.length && !hasAnyStructured && <p>Bỏ trống</p>}
                      {q.options?.map((o, oIdx) => {
                        const displayLabel = String.fromCharCode(65 + oIdx);
                        const selected = answer?.selectedOptionIds?.includes(o.id ?? o.label);
                        const correct = assignment.showCorrectAnswers && o.isCorrect;
                        return (selected || correct) && <div key={o.id ?? oIdx}>
                          <strong>{selected && 'Bạn chọn '}{correct && 'Đáp án đúng '}{displayLabel}</strong>
                          <RichContentRenderer content={o.content} images={o.images} classId={assignment.classId} />
                        </div>;
                      })}
                      {assignment.showCorrectAnswers && !!accepted?.length && <p>Đáp án đúng · {accepted.join(', ')}</p>}
                    </>
                  )}
                  {assignment.showCorrectAnswers && q.explanation && <p>{q.explanation}</p>}
                  {answer?.feedback && <p>Nhận xét · {answer.feedback}</p>}
                </article>;
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-[#CBD5E1] bg-white/80 px-4 py-3 text-sm text-[#334155] dark:border-[#282E36] dark:bg-[#131A24] dark:text-slate-200">
              {getHiddenScoreReason(assignment, false, latest?.status)}
            </div>
          )}
          <div>
            <Link
              to={backNav.to}
              onClick={backNav.onClick}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Quay lại lớp học
            </Link>
          </div>
        </section>
      ) : isClosed && !validHomeworkSubmission ? (
        <p role="status">{workQuery.data.readOnly ? 'Lớp đã lưu trữ. Bạn chỉ có thể xem nội dung.' : 'Đã đóng nhận bài.'}</p>
      ) : (
        <section className="space-y-4 rounded-2xl border border-[#E2E8F0] bg-white p-6">
          <h2 className="text-base font-semibold text-[#0F172A]">
            {!isHomework ? 'Làm bài kiểm tra' : 'Nộp bài tập'}
          </h2>

          {isHomework ? (
            validHomeworkSubmission ? (
              <div className="space-y-3 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-4 dark:border-emerald-500/30 dark:bg-[#0F1B1A]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-sm font-semibold text-[#15803D] dark:text-emerald-300">
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    <span>Đã nộp</span>
                  </div>
                  {validHomeworkSubmission.scanStatus === 'PENDING' && <Badge tone="warning">Đang kiểm tra an toàn</Badge>}
                  {validHomeworkSubmission.submittedAt && (
                    <span className="text-xs text-[#166534] dark:text-emerald-200/80">
                      Nộp lúc: {formatDateTimeVi(validHomeworkSubmission.submittedAt)}
                    </span>
                  )}
                </div>

                {validHomeworkSubmission.score != null ? (
                  <div className="rounded-lg border border-[#BBF7D0] bg-white px-4 py-3 dark:border-[#282E36] dark:bg-[#131A24]">
                    <p className="text-xs font-medium text-[#64748B] dark:text-slate-400">Điểm bài tập</p>
                    <p className="mt-0.5 font-mono-num text-xl font-bold text-[#0F172A] dark:text-slate-100">
                      {formatScore(validHomeworkSubmission.score)} / {formatScore(assignment.maxScore)}
                    </p>
                  </div>
                ) : (
                  <div className="rounded-lg border border-[#CBD5E1] bg-white/90 px-3.5 py-2.5 text-sm text-[#334155] dark:border-[#282E36] dark:bg-[#131A24] dark:text-slate-200">
                    {getHiddenScoreReason(assignment, true, validHomeworkSubmission.status)}
                  </div>
                )}

                {validHomeworkSubmission.textContent && (
                  <div className="rounded-lg border border-[#DCFCE7] bg-white p-3 dark:border-[#282E36] dark:bg-[#131A24]">
                    <RichContentRenderer
                      content={validHomeworkSubmission.textContent}
                      classId={assignment.classId}
                      compact
                    />
                  </div>
                )}

                {validHomeworkSubmission.feedback && (
                  <div className="rounded-lg border border-[#BBF7D0] bg-white p-3 text-xs text-[#166534] dark:border-emerald-500/30 dark:bg-[#131A24] dark:text-emerald-200">
                    <strong>Nhận xét của giáo viên:</strong> {validHomeworkSubmission.feedback}
                  </div>
                )}

                {validHomeworkSubmission.score != null &&
                  validHomeworkSubmission.answers &&
                  validHomeworkSubmission.answers.length > 0 && (
                    <div className="space-y-2.5 pt-1">
                      <h3 className="text-sm font-semibold text-[#0F172A] dark:text-slate-100">
                        Chi tiết từng câu
                      </h3>
                      {validHomeworkSubmission.answers.map((ans, idx) => {
                        const qObj = questions.find((q) => q.id === ans.assignmentQuestionId);
                        return (
                          <article
                            key={ans.id ?? `${ans.assignmentQuestionId}-${idx}`}
                            className="space-y-1.5 rounded-lg border border-[#E2E8F0] bg-white p-3.5 text-sm dark:border-[#282E36] dark:bg-[#131A24]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F172A] dark:text-slate-100">
                                Câu {qObj?.position ?? idx + 1}
                              </span>
                              {ans.awardedPoints != null && (
                                <span className="font-mono-num text-xs font-semibold text-[#0F172A] dark:text-slate-100">
                                  {formatScore(ans.awardedPoints)}/{formatScore(ans.maxPointsSnapshot)} điểm
                                </span>
                              )}
                            </div>
                            {(qObj?.content || ans.contentSnapshot) && (
                              <div className="text-xs text-[#475569] dark:text-slate-300">
                                <RichContentRenderer
                                  content={qObj?.content ?? ans.contentSnapshot}
                                  classId={assignment.classId}
                                  compact
                                />
                              </div>
                            )}
                            {ans.feedback && (
                              <p className="rounded-md bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#334155] dark:bg-[#151C27] dark:text-slate-200">
                                <strong>Nhận xét:</strong> {ans.feedback}
                              </p>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
              </div>
            ) : (() => {
              const requireFileSubmission = Boolean(assignment.requireFileSubmission);
              const allowedFileExts = normalizeAllowedExtensions(assignment.allowedFileExtensions);
              const maxFileMb = assignment.maxFileSizeMb ?? (requireFileSubmission ? 10 : 20);
              const acceptAttr = allowedFileExts.join(',');
              const missingRequiredFile = requireFileSubmission && (!legacyFile || Boolean(legacyFileErr));
              const legacyExt = legacyFile?.name.includes('.')
                ? `.${legacyFile.name.split('.').pop()?.toLowerCase()}`
                : '';

              const handleLegacyFileSelect = async (file: File | null) => {
                const version = ++selectionVersion.current;
                if (!file) {
                  setLegacyFile(null);
                  setLegacyFileErr(null);
                  return;
                }
                const err = validateSubmissionFileAgainstRules(file, allowedFileExts, maxFileMb);
                if (err) {
                  setLegacyFile(null);
                  setLegacyFileErr(err);
                  return;
                }
                setLegacyFileErr(null);
                if (requireFileSubmission) {
                  setLegacyFile(null);
                  const headerError = await checkDocumentHeader(file);
                  if (selectionVersion.current !== version) return;
                  if (headerError) {
                    setLegacyFileErr(headerError);
                    return;
                  }
                }
                setLegacyFile(file);
              };

              return (
              <div className="space-y-4">
                {requireFileSubmission && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/75 px-4 py-3 text-xs text-indigo-950">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                        Bắt buộc nộp tệp
                      </span>
                      <span className="font-semibold">
                        Định dạng chấp nhận:{' '}
                        {allowedFileExts.length > 0 ? allowedFileExts.join(', ') : 'Theo quy định'} • Tối đa {maxFileMb} MB
                      </span>
                    </div>
                  </div>
                )}

                {submitErr && (
                  <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">
                    {submitErr}
                  </div>
                )}

                {rejected && <p role="alert">Tệp bị từ chối khi kiểm tra an toàn. Hãy chọn tệp hợp lệ để nộp lại.</p>}
                {!requireFileSubmission && !rejected && !uploading && !hasLegacyDraft && !draftSubmission && questions.length === 0 && (<>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3">
                  <span className="text-xs text-[#166534]">
                    Nếu bài tập chỉ yêu cầu đọc tài liệu hoặc tự luyện, bạn có thể bấm đánh dấu hoàn thành ngay.
                  </span>
                  <Button
                    size="sm"
                    disabled={legacySubmitMut.isPending}
                    loading={legacySubmitMut.isPending}
                    onClick={() => setConfirmRead(true)}
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    {legacySubmitMut.isPending ? 'Đang nộp...' : 'Đánh dấu đã hoàn thành'}
                  </Button>
                </div>
                <ConfirmDialog open={confirmRead} onClose={() => setConfirmRead(false)}
                  title="Xác nhận đã hoàn thành bài tự học?"
                  description="Chỉ xác nhận nếu giáo viên không yêu cầu nộp nội dung hay tệp. Sau khi xác nhận, bạn không thể nộp thêm."
                  confirmLabel="Xác nhận hoàn thành"
                  onConfirm={() => {
                    setConfirmRead(false);
                    legacySubmitMut.mutate('Đã hoàn thành bài tập');
                  }} />
                </>)}
                <RichContentEditor
                  imagePurpose="SUBMISSION_IMAGE"
                  onUploadingChange={trackImages}
                  label={requireFileSubmission ? 'Ghi chú / nội dung kèm theo (tùy chọn)' : 'Hoặc nhập nội dung / hình ảnh bài nộp (tùy chọn)'}
                  classId={assignment.classId}
                  value={legacyText}
                  onChange={setLegacyText}
                  rows={4}
                  placeholder="Nhập câu trả lời, ghi chú hoặc dán/kéo thả ảnh bài làm…"
                />
                <div className="space-y-2">
                  <label htmlFor="legacy-sub-file" className="block text-sm font-medium text-[#0F172A]">
                    {requireFileSubmission
                      ? `Tệp bài làm bắt buộc (${allowedFileExts.join(', ')}, ≤ ${maxFileMb} MB)`
                      : `Tệp đính kèm (≤ ${maxFileMb} MB)`}
                  </label>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const dropped = e.dataTransfer?.files?.[0] ?? null;
                      if (dropped && !legacySubmitMut.isPending) handleLegacyFileSelect(dropped);
                    }}
                    className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-3.5"
                  >
                    <input
                      id="legacy-sub-file"
                      type="file"
                      accept={acceptAttr || undefined}
                      disabled={legacySubmitMut.isPending}
                      onChange={(e) => handleLegacyFileSelect(e.target.files?.[0] ?? null)}
                      className="text-sm"
                    />
                  </div>
                  {legacyFileErr && (
                    <p role="alert" className="text-xs font-medium text-rose-600">
                      {legacyFileErr}
                    </p>
                  )}
                  {legacyFile && !legacyFileErr && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
                      <div className="flex min-w-0 items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                        <span className="truncate font-semibold">{legacyFile.name}</span>
                        {legacyExt && (
                          <span className="rounded bg-white px-1.5 py-0.5 font-mono-num text-[10px] font-bold uppercase text-emerald-700 ring-1 ring-emerald-200">
                            {legacyExt}
                          </span>
                        )}
                        <span className="shrink-0 font-mono-num text-[11px] text-emerald-700">
                          ({formatFileSizeDisplay(legacyFile.size)})
                        </span>
                      </div>
                      <button
                        type="button"
                        aria-label="Xóa tệp đã chọn"
                        onClick={() => handleLegacyFileSelect(null)}
                        className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    disabled={
                      legacySubmitMut.isPending ||
                      uploading ||
                      !hasLegacyDraft ||
                      missingRequiredFile ||
                      Boolean(legacyFileErr) ||
                      (rejected && !legacyFile)
                    }
                    loading={legacySubmitMut.isPending}
                    onClick={() => legacySubmitMut.mutate(undefined)}
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    {legacySubmitMut.isPending ? 'Đang nộp...' : 'Nộp bài'}
                  </Button>
                  {missingRequiredFile && (
                    <span className="text-xs font-medium text-amber-700">
                      Vui lòng tải lên tệp đúng định dạng để kích hoạt nút nộp bài.
                    </span>
                  )}
                </div>
              </div>
              );
            })()
          ) : (
            <div className="space-y-5">
              {questions.map((q, idx) => {
                const qId = q.id!;
                const state = answersMap[qId] ?? { selectedOptionIds: [], textAnswer: '', structuredAnswer: null, clientSeq: 0 };
                const it = resolveInteractionType(q.interactionType, q.questionType, q.options);
                const isInteractive = isInteractiveStructuredType(it);
                return (
                  <div key={qId} className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-[#1D4ED8]">Câu {idx + 1}</span>
                        <Badge tone="neutral">{formatQuestionTypeLabel(it)}</Badge>
                      </div>
                      <span className="font-mono-num text-xs font-semibold text-[#0F172A]">
                        {q.maxPoints} điểm
                      </span>
                    </div>

                    {it !== 'FILL_BLANK' && (
                      <RichContentRenderer content={q.content} classId={assignment.classId} />
                    )}

                    {isInteractive ? (
                      <QuestionInteractionView
                        interactionType={it}
                        mode="attempt"
                        content={q.content}
                        interactionConfig={q.interactionConfig}
                        structuredAnswer={state.structuredAnswer ?? null}
                        textAnswer={state.textAnswer}
                        classId={assignment.classId}
                        onChangeStructured={(nextStructured) =>
                          setAnswersMap((prev) => {
                            const cur = prev[qId] ?? { selectedOptionIds: [], textAnswer: '', clientSeq: 0 };
                            return {
                              ...prev,
                              [qId]: {
                                ...cur,
                                structuredAnswer: nextStructured,
                                clientSeq: cur.clientSeq + 1,
                              },
                            };
                          })
                        }
                      />
                    ) : (q.questionType === 'SINGLE' || q.questionType === 'MULTI' || q.questionType === 'TRUE_FALSE') && (
                      <div className="space-y-2">
                        {(q.options ?? []).map((opt, optIdx) => {
                          const optId = opt.id ?? opt.label;
                          const displayLabel = String.fromCharCode(65 + optIdx);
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
                                <strong className="mt-0.5 shrink-0">{displayLabel}.</strong>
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

                    {q.questionType === 'ESSAY' && (
                      <RichContentEditor label="Câu trả lời của bạn" classId={assignment.classId}
                        imagePurpose="SUBMISSION_IMAGE" onUploadingChange={trackImages}
                        value={state.textAnswer} placeholder="Nhập câu trả lời…"
                        onChange={textAnswer => setAnswersMap(prev => ({
                          ...prev, [qId]: { ...state, textAnswer, clientSeq: state.clientSeq + 1 },
                        }))} />
                    )}
                    {q.questionType === 'SHORT' && (
                      <Textarea
                        label="Câu trả lời của bạn"
                        rows={2}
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

                    {it === 'FILE_UPLOAD' ? (
                      <div className="space-y-2">
                        {(() => {
                          const fileCfg = (q.interactionConfig ?? {}) as EssayUploadConfig;
                          const hasFile = Boolean(state.attachmentKey || state.structuredAnswer?.fileKey);
                          const hasErr = Boolean(questionFileErrors[qId]);
                          return (
                            <>
                              <div className="flex items-center justify-between text-xs">
                                <span
                                  className={`font-semibold ${
                                    hasErr
                                      ? 'text-rose-600'
                                      : hasFile
                                        ? 'text-emerald-700'
                                        : 'text-amber-700'
                                  }`}
                                >
                                  {hasErr ? 'Tệp không hợp lệ' : hasFile ? 'Đã tải tệp hợp lệ' : 'Chưa tải tệp'}
                                </span>
                              </div>
                              <QuestionInteractionView
                                interactionType="FILE_UPLOAD"
                                mode="attempt"
                                content={q.content}
                                interactionConfig={q.interactionConfig}
                                structuredAnswer={
                                  state.structuredAnswer ??
                                  (state.attachmentKey ? { fileKey: state.attachmentKey } : null)
                                }
                                classId={assignment.classId}
                                uploadingFile={uploadingQId === qId}
                                onFileErrorChange={(err) =>
                                  setQuestionFileErrors((prev) => ({ ...prev, [qId]: err }))
                                }
                                onChangeStructured={(nextStructured) =>
                                  setAnswersMap((prev) => {
                                    const cur = prev[qId] ?? { selectedOptionIds: [], textAnswer: '', clientSeq: 0 };
                                    return {
                                      ...prev,
                                      [qId]: {
                                        ...cur,
                                        attachmentKey: nextStructured.fileKey ?? null,
                                        structuredAnswer: nextStructured,
                                        clientSeq: cur.clientSeq + 1,
                                      },
                                    };
                                  })
                                }
                                onUploadFile={(file) =>
                                  void handleFileUploadForQuestion(
                                    qId,
                                    file,
                                    fileCfg.allowedExtensions,
                                    fileCfg.maxFileSizeMb,
                                  )
                                }
                              />
                            </>
                          );
                        })()}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {(() => {
                const fileQuestions = questions.filter(
                  (q) => resolveInteractionType(q.interactionType, q.questionType, q.options) === 'FILE_UPLOAD',
                );
                const onlyFileQuestions = questions.length > 0 && fileQuestions.length === questions.length;
                const missingFileQCount = fileQuestions.filter((q) => {
                  const st = q.id ? answersMap[q.id] : undefined;
                  return !(st?.attachmentKey || st?.structuredAnswer?.fileKey);
                }).length;
                const hasAnyFileErr = Object.values(questionFileErrors).some(Boolean);
                const blockFileSubmit = hasAnyFileErr || (onlyFileQuestions && missingFileQCount === fileQuestions.length);

                return (
                  <>
                    <div className="flex flex-wrap justify-end gap-2 pt-2">
                      <Button
                        variant="secondary"
                        disabled={uploading || saveDraftMut.isPending || submitAnswersMut.isPending}
                        loading={saveDraftMut.isPending}
                        onClick={() => saveDraftMut.mutate()}
                      >
                        <Save className="h-4 w-4" aria-hidden="true" />
                        Lưu nháp
                      </Button>
                      <Button
                        disabled={uploading || saveDraftMut.isPending || submitAnswersMut.isPending || blockFileSubmit}
                        loading={submitAnswersMut.isPending}
                        onClick={() => setConfirmSubmit(true)}
                      >
                        <Send className="h-4 w-4" aria-hidden="true" />
                        Nộp bài
                      </Button>
                    </div>
                    <ConfirmDialog
                      open={confirmSubmit}
                      title="Xác nhận nộp bài?"
                      confirmLabel="Xác nhận nộp bài"
                      description={
                        `Đã làm ${answered}/${questions.length} câu, bỏ trống ${questions.length - answered} câu.` +
                        (missingFileQCount > 0 ? ` Còn ${missingFileQCount} câu nộp tệp chưa đính kèm tệp.` : '') +
                        ' Sau khi nộp, bạn không thể sửa bài.'
                      }
                      loading={submitAnswersMut.isPending}
                      onClose={() => setConfirmSubmit(false)}
                      onConfirm={() => {
                        if (!uploading && !submitAnswersMut.isPending && !blockFileSubmit) {
                          submitAnswersMut.mutate();
                        }
                      }}
                    />
                  </>
                );
              })()}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
