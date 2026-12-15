import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  Lock,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { apiFetch, isApiError, type Schemas } from '../lib/api-client';
import { formatQuestionTypeLabel, formatStatusLabel } from '../lib/displayLabels';
import { formatDateTimeVi, formatScore } from '../lib/pkce';
import { useToastStore } from '../stores/toastStore';
import type { ClassItemDto } from '../components/layout/AppShell';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';
import { ManualGradingPanel } from '../components/quiz/ManualGradingPanel';

interface TopicDto {
  id: string;
  name: string;
  depth: number;
}

interface QuestionBankItem {
  id: string;
  type: string;
  content: string;
  difficulty: number;
  status: string;
}

interface PreviewResponse {
  quiz: {
    id: string;
    classId: string;
    title: string;
    description?: string | null;
    status: string;
    selectionMode: 'MANUAL' | 'MATRIX';
    matrix?: string | null;
    maxScore: number;
    durationMinutes: number;
    maxAttempts: number;
    openAt?: string | null;
    closeAt?: string | null;
    strictClose: boolean;
    shuffleQuestions: boolean;
    shuffleOptions: boolean;
    showResultPolicy: string;
    showCorrectAnswers: boolean;
    maxViolations: number;
    autoSubmitOnLimit: boolean;
    rowVersion: number;
  };
  quizQuestions: Array<{ questionId: string; position: number; maxPoints: number }>;
  questions: Array<{
    id: string;
    type: string;
    content: string;
    difficulty: number;
    options?: Array<{ id: string; label: string; content: string; isCorrect: boolean }>;
  }>;
}

interface ManualGradingRow {
  answer_id: string;
  attempt_id: string;
  student_id: string;
  position: number;
  content_snapshot: string;
  max_points: number;
  grading_rubric?: string | null;
  text_answer?: string | null;
  status: string;
  awarded_points?: number | null;
}

interface ManualQuestionRow {
  questionId: string;
  maxPoints: number;
}

interface MatrixCellRow {
  topicId: string;
  difficulty: number;
  count: number;
  pointsPerQuestion: number;
}

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function QuizBuilderPage() {
  const { classId: paramClassId, quizId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const isEditMode = Boolean(quizId);
  const activePanel = searchParams.get('panel') === 'grading' ? 'grading' : 'config';

  const previewQuery = useQuery({
    queryKey: ['quiz-preview', quizId],
    enabled: isEditMode,
    queryFn: () => apiFetch<PreviewResponse>(`/api/v1/quizzes/${quizId}/preview`),
  });

  const effectiveClassId =
    paramClassId ||
    searchParams.get('classId') ||
    previewQuery.data?.quiz.classId ||
    '';

  const classQuery = useQuery({
    queryKey: ['class', effectiveClassId],
    enabled: Boolean(effectiveClassId),
    queryFn: () => apiFetch<ClassItemDto>(`/api/v1/classes/${effectiveClassId}`),
  });

  const effectiveSubjectId = useMemo(() => {
    // Authoritative subject comes from the classroom record; never trust a mismatched URL ?subjectId=
    if (classQuery.data?.subjectId) return classQuery.data.subjectId;
    if (classQuery.isLoading || classQuery.isError) return '';
    return searchParams.get('subjectId') || '';
  }, [classQuery.data, classQuery.isLoading, classQuery.isError, searchParams]);

  const topicsQuery = useQuery({
    queryKey: ['topics', effectiveSubjectId],
    enabled: Boolean(effectiveSubjectId),
    queryFn: () => apiFetch<TopicDto[]>(`/api/v1/topics?subjectId=${effectiveSubjectId}`),
  });

  const questionsQuery = useQuery({
    queryKey: ['questions', effectiveSubjectId],
    enabled: Boolean(effectiveSubjectId),
    queryFn: () => apiFetch<QuestionBankItem[]>(`/api/v1/questions?subjectId=${effectiveSubjectId}`),
  });

  const manualQueueQuery = useQuery({
    queryKey: ['manual-grading', quizId],
    enabled: isEditMode && activePanel === 'grading',
    queryFn: () => apiFetch<ManualGradingRow[]>(`/api/v1/quizzes/${quizId}/manual-grading`),
  });

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selectionMode, setSelectionMode] = useState<'MANUAL' | 'MATRIX'>('MANUAL');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [maxScore, setMaxScore] = useState(10);
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [openAt, setOpenAt] = useState('');
  const [closeAt, setCloseAt] = useState('');
  const [strictClose, setStrictClose] = useState(true);
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [showResultPolicy, setShowResultPolicy] = useState<'IMMEDIATE' | 'AFTER_CLOSE' | 'NEVER'>('IMMEDIATE');
  const [showCorrectAnswers, setShowCorrectAnswers] = useState(true);
  const [maxViolations, setMaxViolations] = useState(5);
  const [autoSubmitOnLimit, setAutoSubmitOnLimit] = useState(true);
  const [rowVersion, setRowVersion] = useState(1);

  const [manualRows, setManualRows] = useState<ManualQuestionRow[]>([]);
  const [matrixRows, setMatrixRows] = useState<MatrixCellRow[]>([
    { topicId: '', difficulty: 1, count: 2, pointsPerQuestion: 2.5 },
  ]);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);

  const [gradeInputs, setGradeInputs] = useState<Record<string, { points: string; feedback: string }>>({});

  useEffect(() => {
    const q = previewQuery.data?.quiz;
    if (!q) return;
    setTitle(q.title);
    setDescription(q.description ?? '');
    setSelectionMode(q.selectionMode === 'MATRIX' ? 'MATRIX' : 'MANUAL');
    setDurationMinutes(q.durationMinutes);
    setMaxScore(q.maxScore);
    setMaxAttempts(q.maxAttempts);
    setOpenAt(toDatetimeLocalValue(q.openAt));
    setCloseAt(toDatetimeLocalValue(q.closeAt));
    setStrictClose(q.strictClose);
    setShuffleQuestions(q.shuffleQuestions);
    setShuffleOptions(q.shuffleOptions);
    setShowResultPolicy(
      (q.showResultPolicy as 'IMMEDIATE' | 'AFTER_CLOSE' | 'NEVER') || 'IMMEDIATE',
    );
    setShowCorrectAnswers(q.showCorrectAnswers);
    setMaxViolations(q.maxViolations);
    setAutoSubmitOnLimit(q.autoSubmitOnLimit);
    setRowVersion(q.rowVersion);

    if (previewQuery.data?.quizQuestions?.length) {
      setManualRows(
        previewQuery.data.quizQuestions.map((x) => ({
          questionId: x.questionId,
          maxPoints: x.maxPoints,
        })),
      );
    }

    if (q.matrix) {
      try {
        const parsed = JSON.parse(q.matrix) as MatrixCellRow[];
        if (Array.isArray(parsed) && parsed.length > 0) setMatrixRows(parsed);
      } catch {
        // Ignore malformed matrix string
      }
    }
  }, [previewQuery.data]);

  const quizStatus = previewQuery.data?.quiz.status ?? 'DRAFT';
  const isLockedStructure = isEditMode && quizStatus !== 'DRAFT';

  const totalConfiguredPoints = useMemo(() => {
    if (selectionMode === 'MANUAL') {
      return manualRows.reduce((s, r) => s + Number(r.maxPoints || 0), 0);
    }
    return matrixRows.reduce(
      (s, c) => s + Number(c.count || 0) * Number(c.pointsPerQuestion || 0),
      0,
    );
  }, [selectionMode, manualRows, matrixRows]);

  const saveMut = useMutation({
    mutationFn: async () => {
      if (!title.trim()) throw new Error('Vui lòng nhập tiêu đề bài kiểm tra.');
      if (selectionMode === 'MANUAL' && manualRows.length === 0) {
        throw new Error('Chế độ MANUAL yêu cầu chọn ít nhất 1 câu hỏi.');
      }
      if (
        selectionMode === 'MATRIX' &&
        matrixRows.some((m) => !m.topicId || m.count <= 0 || m.pointsPerQuestion <= 0)
      ) {
        throw new Error('Vui lòng chọn chủ đề, số câu (>0) và điểm mỗi câu hợp lệ cho ma trận.');
      }

      const payloadBase: Schemas['CreateQuizRequest'] = {
        title: title.trim(),
        description: description.trim() || null,
        selectionMode,
        questions:
          selectionMode === 'MANUAL'
            ? manualRows.map((r, i) => ({
                questionId: r.questionId,
                position: i + 1,
                maxPoints: Number(r.maxPoints),
              }))
            : null,
        matrix:
          selectionMode === 'MATRIX'
            ? matrixRows.map((m) => ({
                topicId: m.topicId,
                difficulty: Number(m.difficulty),
                count: Number(m.count),
                pointsPerQuestion: Number(m.pointsPerQuestion),
              }))
            : null,
        maxScore: Number(maxScore),
        durationMinutes: Number(durationMinutes),
        maxAttempts: Number(maxAttempts),
        openAt: openAt ? new Date(openAt).toISOString() : null,
        closeAt: closeAt ? new Date(closeAt).toISOString() : null,
        strictClose,
        shuffleQuestions,
        shuffleOptions,
        showResultPolicy,
        showCorrectAnswers,
        maxViolations: Number(maxViolations),
        autoSubmitOnLimit,
      };

      if (!isEditMode) {
        return apiFetch<{ id: string }>(`/api/v1/classes/${effectiveClassId}/quizzes`, {
          method: 'POST',
          body: JSON.stringify(payloadBase),
        });
      }

      const patchPayload: Schemas['UpdateQuizRequest'] = {
        ...payloadBase,
        rowVersion,
      };
      return apiFetch<{ id: string; rowVersion: number }>(`/api/v1/quizzes/${quizId}`, {
        method: 'PATCH',
        body: JSON.stringify(patchPayload),
      });
    },
    onSuccess: (res) => {
      pushToast({
        tone: 'success',
        title: isEditMode ? 'Đã cập nhật đề kiểm tra' : 'Đã tạo đề kiểm tra nháp',
      });
      if (!isEditMode && res?.id) {
        navigate(`/quizzes/${res.id}/manage?classId=${effectiveClassId}&subjectId=${effectiveSubjectId}`, {
          replace: true,
        });
      } else {
        void qc.invalidateQueries({ queryKey: ['quiz-preview', quizId] });
        void qc.invalidateQueries({ queryKey: ['quizzes', effectiveClassId] });
      }
    },
    onError: (e) => {
      if (isApiError(e) && e.statusCode === 409) {
        pushToast({
          tone: 'warning',
          title: 'Xung đột phiên bản (409)',
          description: 'Đề kiểm tra đã được cập nhật ở tab khác. Vui lòng tải lại dữ liệu.',
        });
        void qc.invalidateQueries({ queryKey: ['quiz-preview', quizId] });
        return;
      }
      pushToast({
        tone: 'error',
        title: 'Không thể lưu đề kiểm tra',
        description: isApiError(e) ? e.message : e instanceof Error ? e.message : '',
      });
    },
  });

  const publishMut = useMutation({
    mutationFn: () => apiFetch(`/api/v1/quizzes/${quizId}/publish`, { method: 'POST' }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã xuất bản bài kiểm tra' });
      void qc.invalidateQueries({ queryKey: ['quiz-preview', quizId] });
      void qc.invalidateQueries({ queryKey: ['quizzes', effectiveClassId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Chưa thể xuất bản đề',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const closeMut = useMutation({
    mutationFn: () => apiFetch(`/api/v1/quizzes/${quizId}/close`, { method: 'POST' }),
    onSuccess: () => {
      pushToast({ tone: 'info', title: 'Đã đóng bài kiểm tra' });
      void qc.invalidateQueries({ queryKey: ['quiz-preview', quizId] });
      void qc.invalidateQueries({ queryKey: ['quizzes', effectiveClassId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể đóng bài kiểm tra',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const gradeAnswerMut = useMutation({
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
      pushToast({ tone: 'success', title: 'Đã lưu điểm tự luận' });
      void qc.invalidateQueries({ queryKey: ['manual-grading', quizId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Lỗi chấm điểm',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const toggleManualQuestion = (qId: string) => {
    setManualRows((prev) => {
      if (prev.some((x) => x.questionId === qId)) {
        return prev.filter((x) => x.questionId !== qId);
      }
      return [...prev, { questionId: qId, maxPoints: 2 }];
    });
  };

  if (isEditMode && previewQuery.isLoading) {
    return <Skeleton className="h-64 w-full" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            to={effectiveClassId ? `/classes/${effectiveClassId}?tab=quizzes` : '/classes'}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:underline"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại lớp học
          </Link>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-[#0F172A]">
              {isEditMode ? previewQuery.data?.quiz.title ?? 'Quản lý bài kiểm tra' : 'Tạo bài kiểm tra mới'}
            </h1>
            {isEditMode && (
              <Badge
                tone={
                  quizStatus === 'PUBLISHED'
                    ? 'success'
                    : quizStatus === 'CLOSED'
                      ? 'danger'
                      : 'neutral'
                }
              >
                {formatStatusLabel(quizStatus)}
              </Badge>
            )}
          </div>
        </div>

        {isEditMode && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => setPreviewModalOpen(true)}>
              <Eye className="h-4 w-4" aria-hidden="true" />
              Xem trước đề
            </Button>
            {effectiveClassId && (
              <Link
                to={`/classes/${effectiveClassId}/dashboard?tab=violations&quizId=${quizId}`}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                <ShieldAlert className="h-4 w-4 text-[#B45309]" aria-hidden="true" />
                Xem nhật ký vi phạm
              </Link>
            )}
            {quizStatus === 'DRAFT' && (
              <Button onClick={() => publishMut.mutate()} loading={publishMut.isPending}>
                <Send className="h-4 w-4" aria-hidden="true" />
                Xuất bản ngay
              </Button>
            )}
            {quizStatus === 'PUBLISHED' && (
              <Button variant="danger" onClick={() => closeMut.mutate()} loading={closeMut.isPending}>
                Đóng bài kiểm tra sớm
              </Button>
            )}
          </div>
        )}
      </div>

      {isEditMode && (
        <div className="flex gap-2 border-b border-[#E2E8F0]">
          <button
            type="button"
            onClick={() => {
              const next = new URLSearchParams(searchParams);
              next.delete('panel');
              setSearchParams(next, { replace: true });
            }}
            className={`border-b-2 px-4 py-2 text-sm font-semibold ${
              activePanel === 'config'
                ? 'border-[#1D4ED8] text-[#1D4ED8]'
                : 'border-transparent text-[#475569]'
            }`}
          >
            Cấu hình & Câu hỏi
          </button>
          <button
            type="button"
            onClick={() => {
              const next = new URLSearchParams(searchParams);
              next.set('panel', 'grading');
              setSearchParams(next, { replace: true });
            }}
            className={`border-b-2 px-4 py-2 text-sm font-semibold ${
              activePanel === 'grading'
                ? 'border-[#1D4ED8] text-[#1D4ED8]'
                : 'border-transparent text-[#475569]'
            }`}
          >
            Chấm câu tự luận
          </button>
        </div>
      )}

      {activePanel === 'grading' && isEditMode ? (
        <ManualGradingPanel
          isLoading={manualQueueQuery.isLoading}
          items={manualQueueQuery.data ?? []}
          gradeInputs={gradeInputs}
          isSubmitting={gradeAnswerMut.isPending}
          onChangeInput={(answerId, next) =>
            setGradeInputs((prev) => ({ ...prev, [answerId]: next }))
          }
          onInvalidPoints={(maxPoints) =>
            pushToast({ tone: 'warning', title: `Điểm phải nằm trong [0, ${maxPoints}]` })
          }
          onSaveGrade={(payload) => gradeAnswerMut.mutate(payload)}
        />
      ) : (
        <div className="space-y-6">
          {isLockedStructure && (
            <div className="flex items-start gap-3 rounded-xl border border-[#FDE68A] bg-[#FEF3C7] p-4 text-sm text-[#92400E]">
              <Lock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">Đề đã xuất bản hoặc kết thúc</p>
                <p className="text-xs">
                  Thay đổi cấu trúc câu hỏi/ma trận bị khóa nếu đã có học sinh bắt đầu làm bài để bảo toàn tính toàn vẹn snapshot.
                </p>
              </div>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-3">
            <div className="space-y-4 rounded-2xl border border-[#E2E8F0] bg-white p-6 lg:col-span-2">
              <h2 className="text-base font-semibold text-[#0F172A]">Thông tin chung & Lịch thi</h2>
              <Input
                label="Tiêu đề bài kiểm tra"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Kiểm tra giữa kỳ Chương 1…"
                required
              />
              <Textarea
                label="Hướng dẫn làm bài"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                placeholder="Đọc kỹ đề trước khi chọn đáp án…"
              />

              <div className="grid gap-4 sm:grid-cols-3">
                <Input
                  label="Thời lượng (phút)"
                  type="number"
                  min={1}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                />
                <Input
                  label="Thang điểm tối đa"
                  type="number"
                  step="0.5"
                  min={1}
                  value={maxScore}
                  onChange={(e) => setMaxScore(Number(e.target.value))}
                />
                <Input
                  label="Số lượt thi tối đa"
                  type="number"
                  min={1}
                  value={maxAttempts}
                  onChange={(e) => setMaxAttempts(Number(e.target.value))}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Input
                  label="Thời gian mở đề (tùy chọn)"
                  type="datetime-local"
                  value={openAt}
                  onChange={(e) => setOpenAt(e.target.value)}
                />
                <Input
                  label="Thời gian đóng đề (tùy chọn)"
                  type="datetime-local"
                  value={closeAt}
                  onChange={(e) => setCloseAt(e.target.value)}
                />
              </div>

              <div className="grid gap-3 pt-2 sm:grid-cols-2">
                <label className="flex items-center gap-2 text-sm text-[#0F172A]">
                  <input
                    type="checkbox"
                    checked={strictClose}
                    onChange={(e) => setStrictClose(e.target.checked)}
                    className="h-4 w-4 rounded border-[#CBD5E1]"
                  />
                  <span>Strict Close (tự nộp khi quá giờ đóng đề)</span>
                </label>
                <label className="flex items-center gap-2 text-sm text-[#0F172A]">
                  <input
                    type="checkbox"
                    checked={shuffleQuestions}
                    onChange={(e) => setShuffleQuestions(e.target.checked)}
                    className="h-4 w-4 rounded border-[#CBD5E1]"
                  />
                  <span>Xáo trộn thứ tự câu hỏi</span>
                </label>
                <label className="flex items-center gap-2 text-sm text-[#0F172A]">
                  <input
                    type="checkbox"
                    checked={shuffleOptions}
                    onChange={(e) => setShuffleOptions(e.target.checked)}
                    className="h-4 w-4 rounded border-[#CBD5E1]"
                  />
                  <span>Xáo trộn đáp án A/B/C/D</span>
                </label>
                <label className="flex items-center gap-2 text-sm text-[#0F172A]">
                  <input
                    type="checkbox"
                    checked={showCorrectAnswers}
                    onChange={(e) => setShowCorrectAnswers(e.target.checked)}
                    className="h-4 w-4 rounded border-[#CBD5E1]"
                  />
                  <span>Cho xem đáp án đúng & giải thích</span>
                </label>
              </div>
            </div>

            <div className="space-y-4 rounded-2xl border border-[#E2E8F0] bg-white p-6">
              <h2 className="text-base font-semibold text-[#0F172A]">Giám sát chống gian lận & Kết quả</h2>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="quiz-result-policy" className="text-sm font-medium text-[#0F172A]">
                  Chính sách hiển thị kết quả
                </label>
                <select
                  id="quiz-result-policy"
                  value={showResultPolicy}
                  onChange={(e) =>
                    setShowResultPolicy(e.target.value as 'IMMEDIATE' | 'AFTER_CLOSE' | 'NEVER')
                  }
                  className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm"
                >
                  <option value="IMMEDIATE">IMMEDIATE — Xem ngay sau khi nộp</option>
                  <option value="AFTER_CLOSE">AFTER_CLOSE — Xem sau khi đóng đề</option>
                  <option value="NEVER">NEVER — Ẩn chi tiết đáp án</option>
                </select>
              </div>

              <Input
                label="Ngưỡng điểm vi phạm (max_violations)"
                type="number"
                min={1}
                max={20}
                value={maxViolations}
                onChange={(e) => setMaxViolations(Number(e.target.value))}
                hint="Mặc định 5. Vượt ngưỡng sẽ kích hoạt nộp bài tự động nếu bật bên dưới."
              />

              <label className="flex items-center gap-2 text-sm text-[#0F172A]">
                <input
                  type="checkbox"
                  checked={autoSubmitOnLimit}
                  onChange={(e) => setAutoSubmitOnLimit(e.target.checked)}
                  className="h-4 w-4 rounded border-[#CBD5E1]"
                />
                <span>Tự động thu bài khi chạm ngưỡng vi phạm</span>
              </label>

              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs text-[#475569] space-y-1">
                <p className="font-semibold text-[#0F172A]">Cấu hình Lockdown mặc định khi thi</p>
                <p>• Bắt buộc Toàn màn hình (Fullscreen)</p>
                <p>• Khóa Copy / Paste / Chuột phải / DevTools</p>
                <p>• Thời gian ân hạn mất focus: <span className="font-mono-num">3s</span></p>
              </div>
            </div>
          </div>

          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">Chọn câu hỏi cho đề thi</h2>
                <p className="text-xs text-[#64748B]">
                  Tổng điểm cấu hình hiện tại:{' '}
                  <span className="font-mono-num font-semibold text-[#0F172A]">
                    {formatScore(totalConfiguredPoints)}
                  </span>{' '}
                  / Thang điểm đề: <span className="font-mono-num font-semibold">{maxScore}</span>
                </p>
              </div>

              <div className="flex rounded-lg border border-[#E2E8F0] p-1">
                {(['MANUAL', 'MATRIX'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={isLockedStructure}
                    onClick={() => setSelectionMode(m)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                      selectionMode === m
                        ? 'bg-[#1D4ED8] text-white'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    {m === 'MANUAL' ? 'Chọn thủ công (MANUAL)' : 'Ma trận ngẫu nhiên (MATRIX)'}
                  </button>
                ))}
              </div>
            </div>

            {Math.abs(totalConfiguredPoints - maxScore) > 0.01 && (
              <div className="flex items-center gap-2 rounded-lg border border-[#FDE68A] bg-[#FEF3C7] px-3 py-2 text-xs text-[#92400E]">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Lưu ý: Tổng điểm các câu/ô ma trận ({formatScore(totalConfiguredPoints)}) nên khớp với thang điểm tối đa ({maxScore}) trước khi xuất bản.
                </span>
              </div>
            )}

            {selectionMode === 'MANUAL' ? (
              <div className="space-y-2">
                {classQuery.isLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : classQuery.isError ? (
                  <p role="alert" className="text-sm text-[#B91C1C]">
                    Không thể tải thông tin lớp học hoặc bạn không có quyền truy cập lớp này.
                  </p>
                ) : !effectiveSubjectId ? (
                  <p className="text-sm text-[#B45309]">Không xác định được môn học của lớp để tải ngân hàng câu hỏi.</p>
                ) : questionsQuery.isLoading ? (
                  <Skeleton className="h-32 w-full" />
                ) : (questionsQuery.data ?? []).length === 0 ? (
                  <EmptyState
                    title="Ngân hàng câu hỏi trống"
                    description="Hãy tạo câu hỏi trong Ngân hàng câu hỏi trước khi thêm vào đề."
                  />
                ) : (
                  <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0]">
                    {(questionsQuery.data ?? [])
                      .filter((q) => q.status === 'ACTIVE')
                      .map((q) => {
                        const selected = manualRows.find((m) => m.questionId === q.id);
                        return (
                          <div
                            key={q.id}
                            className="flex flex-wrap items-center justify-between gap-3 p-3.5 hover:bg-[#F8FAFC]"
                          >
                            <label className="flex flex-1 cursor-pointer items-start gap-3">
                              <input
                                type="checkbox"
                                checked={Boolean(selected)}
                                disabled={isLockedStructure}
                                onChange={() => toggleManualQuestion(q.id)}
                                className="mt-1 h-4 w-4 rounded border-[#CBD5E1]"
                              />
                              <div>
                                <div className="flex items-center gap-2">
                                  <Badge tone="info">{formatQuestionTypeLabel(q.type)}</Badge>
                                  <span className="text-xs text-[#64748B]">Độ khó {q.difficulty}</span>
                                </div>
                                <p className="mt-1 text-sm text-[#0F172A]">{q.content}</p>
                              </div>
                            </label>

                            {selected && (
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-[#64748B]">Điểm:</span>
                                <input
                                  type="number"
                                  step="0.25"
                                  min={0.25}
                                  disabled={isLockedStructure}
                                  value={selected.maxPoints}
                                  onChange={(e) =>
                                    setManualRows((prev) =>
                                      prev.map((row) =>
                                        row.questionId === q.id
                                          ? { ...row, maxPoints: Number(e.target.value) }
                                          : row,
                                      ),
                                    )
                                  }
                                  className="h-8 w-20 rounded-md border border-[#CBD5E1] px-2 font-mono-num text-sm"
                                  aria-label={`Điểm cho câu ${q.content}`}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {matrixRows.map((cell, idx) => (
                  <div
                    key={idx}
                    className="grid gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 sm:grid-cols-5"
                  >
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-medium text-[#475569]">Chủ đề</label>
                      <select
                        value={cell.topicId}
                        disabled={isLockedStructure}
                        onChange={(e) =>
                          setMatrixRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, topicId: e.target.value } : r)),
                          )
                        }
                        className="h-10 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-sm"
                      >
                        <option value="">-- Chọn chủ đề --</option>
                        {(topicsQuery.data ?? []).map((t) => (
                          <option key={t.id} value={t.id}>
                            {'— '.repeat(Math.max(0, t.depth - 1))}
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#475569]">Độ khó</label>
                      <select
                        value={cell.difficulty}
                        disabled={isLockedStructure}
                        onChange={(e) =>
                          setMatrixRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, difficulty: Number(e.target.value) } : r,
                            ),
                          )
                        }
                        className="h-10 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-sm"
                      >
                        <option value={1}>1 (Dễ)</option>
                        <option value={2}>2 (Trung bình)</option>
                        <option value={3}>3 (Khó)</option>
                      </select>
                    </div>
                    <Input
                      label="Số câu"
                      type="number"
                      min={1}
                      disabled={isLockedStructure}
                      value={cell.count}
                      onChange={(e) =>
                        setMatrixRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, count: Number(e.target.value) } : r)),
                        )
                      }
                    />
                    <div className="flex items-end gap-2">
                      <Input
                        label="Điểm/câu"
                        type="number"
                        step="0.25"
                        min={0.25}
                        disabled={isLockedStructure}
                        value={cell.pointsPerQuestion}
                        onChange={(e) =>
                          setMatrixRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, pointsPerQuestion: Number(e.target.value) } : r,
                            ),
                          )
                        }
                      />
                      {!isLockedStructure && matrixRows.length > 1 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label="Xóa dòng ma trận"
                          onClick={() => setMatrixRows((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 className="h-4 w-4 text-[#B91C1C]" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}

                {!isLockedStructure && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setMatrixRows((prev) => [
                        ...prev,
                        { topicId: '', difficulty: 1, count: 1, pointsPerQuestion: 1 },
                      ])
                    }
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Thêm ô ma trận
                  </Button>
                )}
              </div>
            )}

            <div className="flex justify-end gap-3 border-t border-[#E2E8F0] pt-4">
              <Button loading={saveMut.isPending} onClick={() => saveMut.mutate()}>
                {isEditMode ? 'Lưu thay đổi đề thi' : 'Tạo đề kiểm tra nháp'}
              </Button>
            </div>
          </section>
        </div>
      )}

      <Modal
        open={previewModalOpen}
        onClose={() => setPreviewModalOpen(false)}
        title={`Xem trước đề: ${previewQuery.data?.quiz.title ?? ''}`}
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="rounded-lg bg-[#F8FAFC] p-3 text-xs text-[#475569]">
            Chế độ: <strong>{previewQuery.data?.quiz.selectionMode}</strong> • Mở:{' '}
            {formatDateTimeVi(previewQuery.data?.quiz.openAt)} • Đóng:{' '}
            {formatDateTimeVi(previewQuery.data?.quiz.closeAt)}
          </div>
          {(previewQuery.data?.questions ?? []).length === 0 ? (
            <p className="text-sm text-[#475569]">
              {previewQuery.data?.quiz.selectionMode === 'MATRIX'
                ? 'Đề thi sử dụng ma trận ngẫu nhiên — câu hỏi sẽ được bốc riêng cho từng học sinh khi bắt đầu thi.'
                : 'Chưa có câu hỏi nào.'}
            </p>
          ) : (
            (previewQuery.data?.questions ?? []).map((q, idx) => (
              <div key={q.id} className="rounded-xl border border-[#E2E8F0] p-4 space-y-2">
                <p className="text-sm font-semibold text-[#0F172A]">
                  Câu {idx + 1} ({formatQuestionTypeLabel(q.type)} • Độ khó {q.difficulty}): {q.content}
                </p>
                {q.options && q.options.length > 0 && (
                  <ul className="space-y-1 text-sm">
                    {q.options.map((o) => (
                      <li
                        key={o.id}
                        className={o.isCorrect ? 'font-semibold text-[#15803D]' : 'text-[#475569]'}
                      >
                        {o.label}. {o.content} {o.isCorrect ? '✓' : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))
          )}
        </div>
      </Modal>
    </div>
  );
}
