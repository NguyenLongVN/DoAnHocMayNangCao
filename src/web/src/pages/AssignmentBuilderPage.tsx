import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Database,
  Eye,
  Lock,
  Pencil,
  Plus,
  Save,
  Send,
  Trash2,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { formatQuestionTypeLabel, formatStatusLabel } from '../lib/displayLabels';
import { formatDateTimeVi } from '../lib/pkce';
import { useToastStore } from '../stores/toastStore';
import type { ClassItemDto } from '../components/layout/AppShell';
import type {
  AssignmentDetailResponse,
  AssignmentQuestionDto,
  AssignmentRecordDto,
} from '../types/assignment';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../components/ui/Primitives';
import { AssignmentQuestionEditorModal } from '../components/assignment/AssignmentQuestionEditorModal';
import { QuestionBankPickerModal } from '../components/assignment/QuestionBankPickerModal';
import { AssignmentGradingPanel } from '../components/assignment/AssignmentGradingPanel';
import { RichContentRenderer } from '../components/assignment/RichContentRenderer';

interface TopicDto {
  id: string;
  name: string;
  depth: number;
}

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AssignmentBuilderPage() {
  const { classId: paramClassId, assignmentId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const isEditMode = Boolean(assignmentId);
  const activePanel = searchParams.get('panel') === 'grading' ? 'grading' : 'builder';

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [topicId, setTopicId] = useState('');
  const [maxScore, setMaxScore] = useState<number>(10);
  const [openAt, setOpenAt] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [closeAt, setCloseAt] = useState('');
  const [allowLate, setAllowLate] = useState<boolean>(true);
  const [publishGradesPolicy, setPublishGradesPolicy] = useState<'AFTER_GRADING' | 'MANUAL'>('AFTER_GRADING');
  const [showCorrectAnswers, setShowCorrectAnswers] = useState(false);
  const [questions, setQuestions] = useState<AssignmentQuestionDto[]>([]);
  const [hydrated, setHydrated] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [bankPickerOpen, setBankPickerOpen] = useState(false);
  const [previewShowAnswers, setPreviewShowAnswers] = useState(true);
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null);
  const [isConflictError, setIsConflictError] = useState(false);
  const createdExamRef = React.useRef<{ id: string; rowVersion: number } | null>(null);

  const detailQuery = useQuery({
    queryKey: ['assignment-detail', assignmentId],
    enabled: isEditMode,
    queryFn: () => apiFetch<AssignmentDetailResponse>(`/api/v1/assignments/${assignmentId}`),
  });

  const effectiveClassId =
    paramClassId ||
    searchParams.get('classId') ||
    detailQuery.data?.assignment.classId ||
    '';

  const classQuery = useQuery({
    queryKey: ['class', effectiveClassId],
    enabled: Boolean(effectiveClassId),
    queryFn: () => apiFetch<ClassItemDto>(`/api/v1/classes/${effectiveClassId}`),
  });

  const effectiveSubjectId = classQuery.data?.subjectId ?? '';
  const isArchived = classQuery.data?.status === 'ARCHIVED';
  const hasSubmissions = detailQuery.data?.hasSubmissions ?? false;
  const assignmentStatus = detailQuery.data?.assignment.status ?? 'DRAFT';

  const topicsQuery = useQuery({
    queryKey: ['topics', effectiveSubjectId],
    enabled: Boolean(effectiveSubjectId),
    queryFn: () => apiFetch<TopicDto[]>(`/api/v1/subjects/${effectiveSubjectId}/topics`),
  });

  useEffect(() => {
    if (!detailQuery.data || hydrated) return;
    const { assignment, topics, questions: loadedQuestions } = detailQuery.data;
    setTitle(assignment.title);
    setDescription(assignment.description ?? '');
    setInstructions(assignment.instructions ?? '');
    setTopicId(topics[0]?.topicId ?? '');
    setMaxScore(assignment.maxScore);
    setOpenAt(toDatetimeLocalValue(assignment.openAt));
    setDueAt(toDatetimeLocalValue(assignment.dueAt));
    setCloseAt(toDatetimeLocalValue(assignment.closeAt));
    setAllowLate(assignment.allowLate ?? true);
    setPublishGradesPolicy(
      assignment.publishGradesPolicy === 'MANUAL' ? 'MANUAL' : 'AFTER_GRADING',
    );
    setShowCorrectAnswers(Boolean(assignment.showCorrectAnswers));
    setQuestions(loadedQuestions);
    setHydrated(true);
  }, [detailQuery.data, hydrated]);

  const totalQuestionPoints = useMemo(
    () => Math.round(questions.reduce((acc, q) => acc + (Number(q.maxPoints) || 0), 0) * 100) / 100,
    [questions],
  );

  const validationErrors = useMemo(() => {
    const errs: string[] = [];
    if (!title.trim()) errs.push('Thiếu tiêu đề bài tập.');
    if (!Number.isFinite(maxScore) || maxScore <= 0) errs.push('Điểm tối đa phải lớn hơn 0.');
    if (questions.length === 0 && !instructions.trim()) {
      errs.push('Cần có ít nhất 1 câu hỏi hoặc hướng dẫn làm bài hợp lệ.');
    }
    if (questions.length > 0 && Math.round(maxScore * 100) !== Math.round(totalQuestionPoints * 100)) {
      errs.push(`Tổng điểm các câu (${totalQuestionPoints}) chưa khớp điểm tối đa (${maxScore}).`);
    }
    questions.forEach((q, idx) => {
      if (q.maxPoints <= 0) errs.push(`Câu ${idx + 1} có điểm không hợp lệ.`);
      if (q.questionType === 'SINGLE' || q.questionType === 'MULTI' || q.questionType === 'TRUE_FALSE') {
        if (!q.sourceQuestionId || q.content) {
          const opts = q.options ?? [];
          if (opts.length < 2) errs.push(`Câu ${idx + 1} cần ít nhất 2 lựa chọn.`);
          if (!opts.some((o) => o.isCorrect)) errs.push(`Câu ${idx + 1} chưa chọn đáp án đúng.`);
        }
      }
    });
    if (openAt && closeAt && new Date(closeAt) <= new Date(openAt)) {
      errs.push('Thời gian đóng bài phải sau thời gian mở bài.');
    }
    if (openAt && dueAt && new Date(dueAt) <= new Date(openAt)) {
      errs.push('Hạn nộp phải sau thời gian mở bài.');
    }
    if (dueAt && closeAt && new Date(closeAt) < new Date(dueAt)) {
      errs.push('Thời gian đóng bài không được trước hạn nộp.');
    }
    return errs;
  }, [title, maxScore, questions, instructions, totalQuestionPoints, openAt, dueAt, closeAt]);

  const saveMutation = useMutation({
    mutationFn: async (targetStatus: 'DRAFT' | 'PUBLISHED') => {
      setSaveErrorMsg(null);
      setIsConflictError(false);
      if (targetStatus === 'PUBLISHED' && validationErrors.length > 0) {
        throw new Error(validationErrors[0]);
      }

      const topicsPayload = topicId ? [{ topicId, weight: 1.0 }] : [];
      const openIso = openAt ? new Date(openAt).toISOString() : null;
      const dueIso = dueAt ? new Date(dueAt).toISOString() : null;
      const closeIso = closeAt ? new Date(closeAt).toISOString() : null;

      let targetId = assignmentId || createdExamRef.current?.id;
      let currentRowVersion =
        detailQuery.data?.assignment.rowVersion ?? createdExamRef.current?.rowVersion ?? 1;

      if (!targetId) {
        const created = await apiFetch<AssignmentRecordDto>(
          `/api/v1/classes/${effectiveClassId}/assignments`,
          {
            method: 'POST',
            body: JSON.stringify({
              title: title.trim() || 'Đề kiểm tra chưa đặt tên',
              description: description.trim() || null,
              instructions: instructions.trim() || null,
              maxScore,
              openAt: openIso,
              dueAt: dueIso,
              closeAt: closeIso,
              allowLate,
              showCorrectAnswers,
              publishGradesPolicy,
              status: 'DRAFT',
              assignmentType: 'EXAM',
              topics: topicsPayload,
            }),
          },
        );
        targetId = created.id;
        currentRowVersion = created.rowVersion;
        createdExamRef.current = { id: created.id, rowVersion: created.rowVersion };
      }

      if (!hasSubmissions && (questions.length > 0 || isEditMode)) {
        const synced = await apiFetch<
          { rowVersion: number; questions: AssignmentQuestionDto[] } | AssignmentQuestionDto[]
        >(`/api/v1/assignments/${targetId}/questions`, {
          method: 'PUT',
          body: JSON.stringify({
            questions: questions.map((q, idx) => ({
              id: q.id ?? null,
              sourceQuestionId: q.sourceQuestionId ?? null,
              topicId: q.topicId ?? (topicId || null),
              position: idx + 1,
              questionType: q.questionType,
              content: q.content,
              options: q.options ?? null,
              acceptedAnswers: q.acceptedAnswers ?? null,
              gradingRubric: q.gradingRubric ?? null,
              explanation: q.explanation ?? null,
              maxPoints: q.maxPoints,
            })),
          }),
        });
        if (Array.isArray(synced)) {
          setQuestions(synced);
        } else {
          setQuestions(synced.questions);
          currentRowVersion = synced.rowVersion;
          createdExamRef.current = { id: targetId, rowVersion: synced.rowVersion };
        }
      }

      const updated = await apiFetch<AssignmentRecordDto>(`/api/v1/assignments/${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: title.trim() || 'Đề kiểm tra chưa đặt tên',
          description: description.trim() || null,
          instructions: instructions.trim() || null,
          maxScore,
          openAt: openIso,
          dueAt: dueIso,
          closeAt: closeIso,
          allowLate,
          showCorrectAnswers,
          publishGradesPolicy,
          status: targetStatus,
          assignmentType: 'EXAM',
          rowVersion: currentRowVersion,
          topics: topicsPayload,
        }),
      });
      createdExamRef.current = { id: updated.id, rowVersion: updated.rowVersion };

      return { id: updated.id, targetStatus };
    },
    onSuccess: ({ id, targetStatus }) => {
      setSaveErrorMsg(null);
      pushToast({
        tone: 'success',
        title: targetStatus === 'PUBLISHED' ? 'Đã xuất bản đề kiểm tra' : 'Đã lưu bản nháp đề kiểm tra',
      });
      void qc.invalidateQueries({ queryKey: ['assignment-detail', id] });
      void qc.invalidateQueries({ queryKey: ['assignments', effectiveClassId] });
      if (!isEditMode) {
        navigate(`/exams/${id}/manage`, { replace: true });
      }
    },
    onError: (e) => {
      let desc = 'Đã xảy ra lỗi khi lưu đề kiểm tra.';
      if (isApiError(e)) {
        if (e.statusCode === 400) desc = `Dữ liệu không hợp lệ: ${e.message}`;
        else if (e.statusCode === 401) desc = 'Chưa đăng nhập hoặc phiên đã hết hạn.';
        else if (e.statusCode === 403) desc = 'Bạn không có quyền tạo hoặc chỉnh sửa đề kiểm tra.';
        else if (e.statusCode === 404)
          desc = 'Không tìm thấy API lưu câu hỏi hoặc đề kiểm tra (HTTP 404). Vui lòng kiểm tra phiên bản backend.';
        else if (e.statusCode === 409) {
          desc = `Xung đột dữ liệu: ${e.message}`;
          setIsConflictError(true);
        }
        else if (e.statusCode >= 500) desc = `Lỗi máy chủ (HTTP ${e.statusCode}). Vui lòng thử lại sau.`;
        else desc = e.message;
      } else if (e instanceof Error && e.message) {
        desc = e.message;
      }
      setSaveErrorMsg(desc);
      pushToast({
        tone: 'error',
        title: 'Không thể lưu đề kiểm tra',
        description: desc,
      });
    },
  });

  const moveQuestion = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= questions.length) return;
    setQuestions((prev) => {
      const next = [...prev];
      const temp = next[idx];
      next[idx] = next[target];
      next[target] = temp;
      return next.map((q, i) => ({ ...q, position: i + 1 }));
    });
  };

  if (isEditMode && detailQuery.isLoading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to={effectiveClassId ? `/classes/${effectiveClassId}?tab=quizzes` : '/classes'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] hover:bg-[#F8FAFC]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại lớp học
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-[#0F172A]">
                {isEditMode ? title || 'Chỉnh sửa bài kiểm tra' : 'Soạn bài kiểm tra'}
              </h1>
              <Badge tone={assignmentStatus === 'PUBLISHED' ? 'success' : 'neutral'}>
                {formatStatusLabel(assignmentStatus)}
              </Badge>
            </div>
            <p className="text-xs text-[#64748B]">
              {classQuery.data?.name ?? 'Lớp học'}
            </p>
          </div>
        </div>

        {isEditMode && (
          <div className="flex rounded-lg border border-[#E2E8F0] bg-white p-1">
            <button
              type="button"
              onClick={() => setSearchParams({})}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                activePanel === 'builder' ? 'bg-[#1D4ED8] text-white' : 'text-[#475569] hover:bg-[#F8FAFC]'
              }`}
            >
              Soạn bài (4 bước)
            </button>
            <button
              type="button"
              onClick={() => setSearchParams({ panel: 'grading' })}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                activePanel === 'grading' ? 'bg-[#1D4ED8] text-white' : 'text-[#475569] hover:bg-[#F8FAFC]'
              }`}
            >
              Quản lý & Chấm bài
            </button>
          </div>
        )}
      </div>

      {activePanel === 'grading' && assignmentId ? (
        <AssignmentGradingPanel assignmentId={assignmentId} readOnly={isArchived} />
      ) : (
        <>
          {saveErrorMsg && (
            <div
              role="alert"
              className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs font-medium text-[#991B1B]"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Không thể lưu đề kiểm tra</p>
                  <p>{saveErrorMsg}</p>
                </div>
              </div>
              {isConflictError && (isEditMode || createdExamRef.current) && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setHydrated(false);
                    setIsConflictError(false);
                    setSaveErrorMsg(null);
                    void qc.invalidateQueries({
                      queryKey: ['assignment-detail', assignmentId || createdExamRef.current?.id],
                    });
                  }}
                >
                  Tải lại dữ liệu mới nhất
                </Button>
              )}
            </div>
          )}
          {/* 4-step stepper */}
          <nav aria-label="Các bước soạn bài tập" className="grid gap-2 sm:grid-cols-4">
            {(
              [
                [1, '1. Thông tin bài tập'],
                [2, '2. Xây dựng câu hỏi'],
                [3, '3. Cấu hình chấm điểm'],
                [4, '4. Xem trước & Giao bài'],
              ] as Array<[1 | 2 | 3 | 4, string]>
            ).map(([num, label]) => (
              <button
                key={num}
                type="button"
                onClick={() => setStep(num)}
                className={`rounded-xl border px-3 py-2.5 text-left text-sm font-semibold transition ${
                  step === num
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* STEP 1 */}
          {step === 1 && (
            <section className="space-y-4 rounded-2xl border border-[#E2E8F0] bg-white p-6">
              <h2 className="text-base font-semibold text-[#0F172A]">Bước 1: Thông tin bài tập</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Input
                    label="Tiêu đề bài tập"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Ví dụ: Bài tập tuần 3 — Phương trình bậc hai"
                    required
                  />
                </div>
                <div className="sm:col-span-2">
                  <Textarea
                    label="Mô tả ngắn"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Mục tiêu và nội dung chính của bài tập…"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Textarea
                    label="Hướng dẫn làm bài cho học sinh"
                    rows={3}
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    placeholder="Ghi rõ yêu cầu trình bày, lưu ý khi làm bài hoặc nộp tệp…"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="ab-topic" className="text-sm font-medium text-[#0F172A]">
                    Chủ đề kiến thức chính
                  </label>
                  <select
                    id="ab-topic"
                    value={topicId}
                    onChange={(e) => setTopicId(e.target.value)}
                    className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm"
                  >
                    <option value="">Không gắn chủ đề</option>
                    {(topicsQuery.data ?? []).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <Input
                  label="Điểm tối đa"
                  type="number"
                  step="0.5"
                  min="0.5"
                  disabled={hasSubmissions}
                  value={maxScore}
                  onChange={(e) => setMaxScore(Number(e.target.value))}
                />

                <Input
                  label="Thời gian mở bài (tùy chọn)"
                  type="datetime-local"
                  value={openAt}
                  onChange={(e) => setOpenAt(e.target.value)}
                />
                <Input
                  label="Hạn nộp bài"
                  type="datetime-local"
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                />
                <Input
                  label="Thời gian đóng nộp (tùy chọn)"
                  type="datetime-local"
                  value={closeAt}
                  onChange={(e) => setCloseAt(e.target.value)}
                />
                <div className="flex items-center pt-6">
                  <label className="flex items-center gap-2 text-sm text-[#0F172A]">
                    <input
                      type="checkbox"
                      checked={allowLate}
                      onChange={(e) => setAllowLate(e.target.checked)}
                      className="h-4 w-4 accent-[#1D4ED8]"
                    />
                    Cho phép nộp muộn sau hạn nộp
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" disabled={isArchived || saveMutation.isPending} loading={saveMutation.isPending} onClick={() => saveMutation.mutate('DRAFT')}>
                  <Save className="h-4 w-4" aria-hidden="true" />
                  Lưu nháp
                </Button>
                <Button onClick={() => setStep(2)}>Tiếp tục: Xây dựng câu hỏi</Button>
              </div>
            </section>
          )}

          {/* STEP 2 */}
          {step === 2 && (
            <section className="space-y-4 rounded-2xl border border-[#E2E8F0] bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[#0F172A]">
                    Bước 2: Xây dựng câu hỏi ({questions.length} câu • Tổng {totalQuestionPoints}đ)
                  </h2>
                  <p className="text-xs text-[#64748B]">
                    Tạo câu hỏi trực tiếp hoặc chọn từ ngân hàng câu hỏi môn học.
                  </p>
                </div>

                {!hasSubmissions && (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => setBankPickerOpen(true)}>
                      <Database className="h-4 w-4" aria-hidden="true" />
                      Chọn từ ngân hàng
                    </Button>
                    <Button
                      onClick={() => {
                        setEditingIndex(null);
                        setEditorOpen(true);
                      }}
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Tạo câu hỏi mới
                    </Button>
                  </div>
                )}
              </div>

              {hasSubmissions && (
                <div className="flex items-start gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Bài tập đã có học sinh làm hoặc nộp bài. Hệ thống khóa chỉnh sửa/xóa câu hỏi để bảo vệ dữ liệu bài làm đã nộp.
                  </span>
                </div>
              )}

              {questions.length === 0 ? (
                <EmptyState
                  title="Chưa có câu hỏi nào"
                  description="Hãy tạo câu hỏi mới hoặc chọn từ Ngân hàng câu hỏi để xây dựng nội dung bài tập."
                />
              ) : (
                <div className="space-y-3">
                  {questions.map((q, idx) => (
                    <div key={q.id ?? `${idx}-${q.sourceQuestionId ?? 'new'}`} className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-[#1D4ED8]">Câu {idx + 1}</span>
                            <Badge tone="info">{formatQuestionTypeLabel(q.questionType)}</Badge>
                            {q.sourceQuestionId && <Badge tone="neutral">Từ ngân hàng</Badge>}
                          </div>
                          {q.content ? (
                            <RichContentRenderer content={q.content} classId={effectiveClassId} compact />
                          ) : (
                            <p className="text-sm text-[#64748B]">
                              (Câu hỏi từ ngân hàng — nội dung sẽ được nạp tự động khi lưu)
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <input
                            type="number"
                            step="0.25"
                            min="0.25"
                            disabled={hasSubmissions}
                            aria-label={`Điểm câu ${idx + 1}`}
                            value={q.maxPoints}
                            onChange={(e) => {
                              const val = Math.max(0.25, Number(e.target.value) || 0.25);
                              setQuestions((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, maxPoints: val } : item)),
                              );
                            }}
                            className="h-8 w-20 rounded-lg border border-[#CBD5E1] bg-white px-2 text-center text-xs font-semibold"
                          />
                          <span className="text-xs text-[#64748B]">đ</span>

                          {!hasSubmissions && (
                            <>
                              <button
                                type="button"
                                aria-label="Di chuyển lên"
                                disabled={idx === 0}
                                onClick={() => moveQuestion(idx, -1)}
                                className="rounded p-1.5 text-[#475569] hover:bg-white disabled:opacity-40"
                              >
                                <ArrowUp className="h-4 w-4" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label="Di chuyển xuống"
                                disabled={idx === questions.length - 1}
                                onClick={() => moveQuestion(idx, 1)}
                                className="rounded p-1.5 text-[#475569] hover:bg-white disabled:opacity-40"
                              >
                                <ArrowDown className="h-4 w-4" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label="Sửa câu hỏi"
                                onClick={() => {
                                  setEditingIndex(idx);
                                  setEditorOpen(true);
                                }}
                                className="rounded p-1.5 text-[#1D4ED8] hover:bg-white"
                              >
                                <Pencil className="h-4 w-4" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label="Xóa câu hỏi"
                                onClick={() =>
                                  setQuestions((prev) =>
                                    prev.filter((_, i) => i !== idx).map((item, i) => ({ ...item, position: i + 1 })),
                                  )
                                }
                                className="rounded p-1.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
                              >
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-between pt-2">
                <Button variant="secondary" onClick={() => setStep(1)}>
                  Quay lại Bước 1
                </Button>
                <div className="flex gap-2">
                  <Button variant="secondary" disabled={isArchived || saveMutation.isPending} loading={saveMutation.isPending} onClick={() => saveMutation.mutate('DRAFT')}>
                    Lưu nháp
                  </Button>
                  <Button onClick={() => setStep(3)}>Tiếp tục: Cấu hình chấm điểm</Button>
                </div>
              </div>
            </section>
          )}

          {/* STEP 3 */}
          {step === 3 && (
            <section className="space-y-5 rounded-2xl border border-[#E2E8F0] bg-white p-6">
              <h2 className="text-base font-semibold text-[#0F172A]">Bước 3: Cấu hình chấm điểm & Công bố kết quả</h2>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <div>
                  <p className="text-sm font-semibold text-[#0F172A]">
                    Tổng điểm câu hỏi: <span className="font-mono-num text-[#1D4ED8]">{totalQuestionPoints}</span> / Điểm tối đa bài tập: <span className="font-mono-num">{maxScore}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-[#64748B]">
                    Khi xuất bản bài có câu hỏi, tổng điểm các câu phải khớp với điểm tối đa bài tập.
                  </p>
                </div>
                {questions.length > 0 && Math.round(totalQuestionPoints * 100) !== Math.round(maxScore * 100) && !hasSubmissions && (
                  <Button variant="secondary" size="sm" onClick={() => setMaxScore(totalQuestionPoints)}>
                    Đồng bộ Điểm tối đa = {totalQuestionPoints}
                  </Button>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="ab-policy" className="text-sm font-medium text-[#0F172A]">
                    Chính sách công bố điểm
                  </label>
                  <select
                    id="ab-policy"
                    value={publishGradesPolicy}
                    onChange={(e) => setPublishGradesPolicy(e.target.value as 'AFTER_GRADING' | 'MANUAL')}
                    className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm"
                  >
                    <option value="AFTER_GRADING">Tự động công bố khi đã chấm xong toàn bộ câu</option>
                    <option value="MANUAL">Giáo viên duyệt & công bố thủ công</option>
                  </select>
                </div>

                <div className="flex items-center pt-6">
                  <label className="flex items-center gap-2 text-sm text-[#0F172A]">
                    <input
                      type="checkbox"
                      checked={showCorrectAnswers}
                      onChange={(e) => setShowCorrectAnswers(e.target.checked)}
                      className="h-4 w-4 accent-[#1D4ED8]"
                    />
                    Cho phép học sinh xem đáp án đúng sau khi bài đã chấm xong
                  </label>
                </div>
              </div>

              {questions.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-[#E2E8F0]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F8FAFC] text-[#475569]">
                      <tr>
                        <th className="px-3 py-2">Câu</th>
                        <th className="px-3 py-2">Loại</th>
                        <th className="px-3 py-2">Điểm</th>
                        <th className="px-3 py-2">Phương thức chấm</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {questions.map((q, i) => {
                        const isAuto = ['SINGLE', 'MULTI', 'TRUE_FALSE', 'SHORT'].includes(q.questionType);
                        return (
                          <tr key={q.id ?? i}>
                            <td className="px-3 py-2 font-semibold">Câu {i + 1}</td>
                            <td className="px-3 py-2">{formatQuestionTypeLabel(q.questionType)}</td>
                            <td className="px-3 py-2 font-mono-num">{q.maxPoints}đ</td>
                            <td className="px-3 py-2">
                              <Badge tone={isAuto ? 'success' : 'warning'}>
                                {isAuto ? 'Chấm tự động' : 'Giáo viên chấm tay'}
                              </Badge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex justify-between pt-2">
                <Button variant="secondary" onClick={() => setStep(2)}>
                  Quay lại Bước 2
                </Button>
                <div className="flex gap-2">
                  <Button variant="secondary" disabled={isArchived || saveMutation.isPending} loading={saveMutation.isPending} onClick={() => saveMutation.mutate('DRAFT')}>
                    Lưu nháp
                  </Button>
                  <Button onClick={() => setStep(4)}>Tiếp tục: Xem trước & Giao bài</Button>
                </div>
              </div>
            </section>
          )}

          {/* STEP 4 */}
          {step === 4 && (
            <section className="space-y-5 rounded-2xl border border-[#E2E8F0] bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Eye className="h-5 w-5 text-[#1D4ED8]" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-[#0F172A]">Bước 4: Xem trước giao diện học sinh & Giao bài</h2>
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-[#475569]">
                  <input
                    type="checkbox"
                    checked={previewShowAnswers}
                    onChange={(e) => setPreviewShowAnswers(e.target.checked)}
                  />
                  Hiển thị đáp án & giải thích (chế độ giáo viên)
                </label>
              </div>

              {validationErrors.length > 0 ? (
                <div className="space-y-1 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs text-[#991B1B]">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    Chưa đủ điều kiện xuất bản:
                  </div>
                  <ul className="list-disc pl-5">
                    {validationErrors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-xs font-medium text-[#166534]">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Bài tập hợp lệ, sẵn sàng lưu nháp hoặc giao cho lớp.
                </div>
              )}

              {/* Preview card */}
              <div className="space-y-4 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-5">
                <div className="border-b border-[#E2E8F0] pb-3">
                  <h3 className="text-lg font-bold text-[#0F172A]">{title || '(Chưa có tiêu đề)'}</h3>
                  {description && <p className="mt-1 text-sm text-[#475569]">{description}</p>}
                  <p className="mt-2 text-xs text-[#64748B]">
                    Điểm tối đa: <strong>{maxScore}</strong> • Hạn nộp: {dueAt ? formatDateTimeVi(new Date(dueAt).toISOString()) : 'Không giới hạn'}
                  </p>
                  {instructions && (
                    <div className="mt-3 rounded-lg border border-[#E2E8F0] bg-white p-3 text-xs text-[#334155] whitespace-pre-wrap">
                      <strong>Hướng dẫn:</strong> {instructions}
                    </div>
                  )}
                </div>

                {questions.map((q, idx) => (
                  <div key={q.id ?? idx} className="space-y-2 rounded-lg border border-[#E2E8F0] bg-white p-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-[#1D4ED8]">Câu {idx + 1} ({formatQuestionTypeLabel(q.questionType)})</span>
                      <span className="font-mono-num font-semibold text-[#0F172A]">{q.maxPoints} điểm</span>
                    </div>
                    <RichContentRenderer content={q.content} classId={effectiveClassId} />
                    {q.options && q.options.length > 0 && (
                      <ul className="space-y-1.5 text-xs">
                        {q.options.map((o, oIdx) => (
                          <li
                            key={o.id ?? oIdx}
                            className={`rounded border px-2.5 py-2 ${
                              previewShowAnswers && o.isCorrect
                                ? 'border-[#86EFAC] bg-[#F0FDF4] text-[#166534]'
                                : 'border-[#E2E8F0] text-[#334155]'
                            }`}
                          >
                            <div className="flex items-start gap-2">
                              <strong className="mt-0.5 shrink-0">{o.label}.</strong>
                              <div className="min-w-0 flex-1">
                                <RichContentRenderer
                                  content={o.content}
                                  images={o.images}
                                  classId={effectiveClassId}
                                  compact
                                />
                              </div>
                              {previewShowAnswers && o.isCorrect && (
                                <span className="shrink-0 font-semibold text-[#15803D]">✓</span>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    {previewShowAnswers && q.explanation && (
                      <div className="rounded bg-[#EFF6FF] px-3 py-2 text-xs text-[#1E3A8A]">
                        <strong className="block mb-1">Giải thích:</strong>
                        <RichContentRenderer content={q.explanation} classId={effectiveClassId} compact />
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap justify-between gap-2 pt-2">
                <Button variant="secondary" onClick={() => setStep(3)}>
                  Quay lại chỉnh sửa
                </Button>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    disabled={isArchived || saveMutation.isPending}
                    loading={saveMutation.isPending}
                    onClick={() => saveMutation.mutate('DRAFT')}
                  >
                    <Save className="h-4 w-4" aria-hidden="true" />
                    Lưu bản nháp
                  </Button>
                  <Button
                    disabled={isArchived || saveMutation.isPending || validationErrors.length > 0}
                    loading={saveMutation.isPending}
                    onClick={() => saveMutation.mutate('PUBLISHED')}
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    Giao bài cho lớp
                  </Button>
                </div>
              </div>
            </section>
          )}
        </>
      )}

      <AssignmentQuestionEditorModal
        open={editorOpen}
        classId={effectiveClassId}
        initial={editingIndex !== null ? questions[editingIndex] ?? null : null}
        topics={topicsQuery.data ?? []}
        defaultTopicId={topicId}
        onClose={() => setEditorOpen(false)}
        onSave={(saved) => {
          setQuestions((prev) => {
            if (editingIndex !== null) {
              return prev.map((item, i) => (i === editingIndex ? { ...saved, position: i + 1 } : item));
            }
            return [...prev, { ...saved, position: prev.length + 1 }];
          });
        }}
      />

      <QuestionBankPickerModal
        open={bankPickerOpen}
        subjectId={effectiveSubjectId}
        existingSourceIds={
          new Set(questions.map((q) => q.sourceQuestionId).filter((x): x is string => Boolean(x)))
        }
        onClose={() => setBankPickerOpen(false)}
        onImport={(imported) => {
          setQuestions((prev) => [
            ...prev,
            ...imported.map((item, i) => ({ ...item, position: prev.length + i + 1 })),
          ]);
        }}
      />
    </div>
  );
}
