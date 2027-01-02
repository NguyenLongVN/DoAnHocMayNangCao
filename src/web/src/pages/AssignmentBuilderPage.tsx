import { useDraftChanges } from '../hooks/useDraftChanges';
import { toDatetimeLocalValue, vietnamInputToIso } from '../lib/vietnamTime';
import { AnalysisScope } from '../components/ui/AnalysisScope';
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Database,
  Eye,
  FileText,
  FileUp,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Send,
  Shuffle,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { useBackNavigation } from '../lib/navigation';
import { formatQuestionTypeLabel, formatStatusLabel, formatUserFriendlyError } from '../lib/displayLabels';
import { formatDateTimeVi, formatScore } from '../lib/pkce';
import { useToastStore } from '../stores/toastStore';
import type { ClassItemDto } from '../components/layout/AppShell';
import type {
  AssignmentDetailResponse,
  AssignmentQuestionDto,
  AssignmentRecordDto,
} from '../types/assignment';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../components/ui/Primitives';
import { ConfirmDialog, Modal } from '../components/ui/Modal';
import { VietnamDateTimePicker } from '../components/ui/VietnamDateTimePicker';
import { QuestionBankPickerModal } from '../components/assignment/QuestionBankPickerModal';
import { AssignmentGradingPanel } from '../components/assignment/AssignmentGradingPanel';
import { RichContentRenderer } from '../components/assignment/RichContentRenderer';
import {
  builderKindToInteractionType,
  buildShuffledPreview,
  createDefaultDraft,
  detectBuilderKind,
  ExamQuestionCardEditor,
  hydrateDraftContentFields,
  parseAcceptedAnswersList,
  parseRubricText,
  serializeDraftContentFields,
  serializeDraftToAssignmentQuestion,
  toBackendQuestionType,
  type BuilderQuestionDraft,
  type BuilderQuestionKind,
  type ExamSection,
} from '../components/exam/ExamQuestionCardEditor';
import { QuestionInteractionView } from '../components/question/QuestionInteractionView';
import {
  isInteractiveStructuredType,
  type FillBlankConfig,
  type InteractionConfig,
  type MatchingConfig,
  type OrderingConfig,
  type TrueFalseGroupConfig,
} from '../types/interaction';
import { SectionTabsBar } from '../components/exam/SectionTabsBar';
import { DocumentImportModal, type DocumentImportInsertPayload } from '../components/exam/DocumentImportModal';

interface TopicDto {
  id: string;
  name: string;
  depth: number;
}

function hydrateSectionsAndDrafts(loadedQuestions: AssignmentQuestionDto[]): {
  sections: ExamSection[];
  drafts: BuilderQuestionDraft[];
} {
  if (loadedQuestions.length === 0) {
    return {
      sections: [{ id: 'sec-1', title: 'Phần 1', instructions: '' }],
      drafts: [],
    };
  }

  const builtSections: ExamSection[] = [];
  const keyToId = new Map<string, string>();

  const drafts: BuilderQuestionDraft[] = loadedQuestions.map((q, idx) => {
    const secTitle = q.sectionTitle?.trim() || 'Phần 1';
    const secInstr = q.sectionInstructions?.trim() || '';
    const key = `${secTitle}::${secInstr}`;
    let secId = keyToId.get(key);
    if (!secId) {
      secId = `sec-${builtSections.length + 1}`;
      keyToId.set(key, secId);
      builtSections.push({ id: secId, title: secTitle, instructions: secInstr });
    }

    const isUnresolvedBankRef = Boolean(q.sourceQuestionId && !q.content?.trim());

    const hydratedMedia = hydrateDraftContentFields(q.content ?? '');
    return {
      localId: q.id ?? `aq-${idx}-${Date.now()}`,
      sectionId: secId,
      assignmentQuestionId: q.id,
      sourceQuestionId: q.sourceQuestionId ?? null,
      isFromBank: Boolean(q.sourceQuestionId),
      isReadOnlyBank: isUnresolvedBankRef,
      topicId: q.topicId ?? '',
      difficulty: 1,
      kind: detectBuilderKind(q.questionType, q.options, q.interactionType),
      interactionConfig: (q.interactionConfig as InteractionConfig | null | undefined) ?? null,
      content: hydratedMedia.content,
      imageUrl: hydratedMedia.imageUrl,
      audioUrl: hydratedMedia.audioUrl,
      existingImages: hydratedMedia.existingImages,
      existingAttachments: hydratedMedia.existingAttachments,
      options: (q.options ?? []).map((o, oIdx) => ({
        ...o,
        position: o.position || oIdx + 1,
      })),
      acceptedAnswers: parseAcceptedAnswersList(q.acceptedAnswers),
      gradingRubric: parseRubricText(q.gradingRubric),
      explanation: q.explanation ?? '',
      maxPoints: q.maxPoints,
    };
  });

  return {
    sections: builtSections.length > 0 ? builtSections : [{ id: 'sec-1', title: 'Phần 1', instructions: '' }],
    drafts,
  };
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
  const [shuffleQuestions, setShuffleQuestions] = useState<boolean>(false);
  const [shuffleOptions, setShuffleOptions] = useState<boolean>(false);
  const [publishGradesPolicy, setPublishGradesPolicy] = useState('IMMEDIATE');
  const [showCorrectAnswers, setShowCorrectAnswers] = useState(false);

  const [sections, setSections] = useState<ExamSection[]>(() => [
    { id: 'sec-1', title: 'Phần 1', instructions: '' },
  ]);
  const [activeSectionId, setActiveSectionId] = useState('sec-1');
  const [drafts, setDrafts] = useState<BuilderQuestionDraft[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const draftChanges = useDraftChanges([
    title, description, instructions, topicId, maxScore, openAt, dueAt, closeAt, allowLate,
    shuffleQuestions, shuffleOptions, publishGradesPolicy, showCorrectAnswers, sections, drafts,
  ], !isEditMode || hydrated);


  const [docImportOpen, setDocImportOpen] = useState(false);
  const [bankPickerOpen, setBankPickerOpen] = useState(false);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [previewShuffleSeed, setPreviewShuffleSeed] = useState(0);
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

  const backNav = useBackNavigation(
    effectiveClassId ? `/classes/${effectiveClassId}?tab=quizzes` : '/classes',
  );

  const classQuery = useQuery({
    queryKey: ['class', effectiveClassId],
    enabled: Boolean(effectiveClassId),
    queryFn: () => apiFetch<ClassItemDto>(`/api/v1/classes/${effectiveClassId}`),
  });

  const effectiveSubjectId = classQuery.data?.subjectId ?? '';
  const isArchived = classQuery.data?.status === 'ARCHIVED';
  const hasSubmissions = detailQuery.data?.hasAnyWork ?? detailQuery.data?.hasSubmissions ?? false;
  const assignmentStatus = detailQuery.data?.assignment.status ?? 'DRAFT';
  const isDraftEditable = !isEditMode || assignmentStatus === 'DRAFT';
  const [revokeOpen, setRevokeOpen] = useState(false);

  const revokeMutation = useMutation({
    mutationFn: () => apiFetch(`/api/v1/assignments/${assignmentId}/revoke`, { method: 'POST' }),
    onSuccess: () => {
      setRevokeOpen(false);
      setHydrated(false);
      pushToast({
        tone: 'success',
        title: 'Đã thu hồi đề kiểm tra về Nháp',
        description: 'Bạn có thể chỉnh sửa và xuất bản lại khi hoàn tất.',
      });
      void qc.invalidateQueries({ queryKey: ['assignment-detail', assignmentId] });
      void qc.invalidateQueries({ queryKey: ['assignments', effectiveClassId] });
      void qc.invalidateQueries({ queryKey: ['teacher-exams'] });
    },
    onError: (e) => {
      setRevokeOpen(false);
      pushToast({
        tone: 'error',
        title: 'Không thể thu hồi đề kiểm tra',
        description: isApiError(e) ? e.message : '',
      });
    },
  });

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
    setShuffleQuestions(Boolean(assignment.shuffleQuestions));
    setShuffleOptions(Boolean(assignment.shuffleOptions));
    setPublishGradesPolicy(
      assignment.publishGradesPolicy === 'AFTER_GRADING'
        ? 'IMMEDIATE'
        : assignment.publishGradesPolicy ?? 'IMMEDIATE',
    );
    setShowCorrectAnswers(Boolean(assignment.showCorrectAnswers));

    const { sections: nextSecs, drafts: nextDrafts } = hydrateSectionsAndDrafts(loadedQuestions);
    setSections(nextSecs);
    setActiveSectionId(nextSecs[0].id);
    setDrafts(nextDrafts);
    setHydrated(true);
  }, [detailQuery.data, hydrated]);

  const orderedDrafts = useMemo(
    () => sections.flatMap((sec) => drafts.filter((d) => d.sectionId === sec.id)),
    [sections, drafts],
  );

  const totalQuestionPoints = useMemo(
    () => Math.round(orderedDrafts.reduce((acc, q) => acc + (Number(q.maxPoints) || 0), 0) * 100) / 100,
    [orderedDrafts],
  );

  const validationErrors = useMemo(() => {
    const errs: string[] = [];
    if (!title.trim()) errs.push('Thiếu tiêu đề bài tập.');
    if (!Number.isFinite(maxScore) || maxScore <= 0) errs.push('Điểm tối đa phải lớn hơn 0.');
    if (orderedDrafts.length === 0 && !instructions.trim()) {
      errs.push('Cần có ít nhất 1 câu hỏi hoặc hướng dẫn làm bài hợp lệ.');
    }
    if (orderedDrafts.length > 0 && Math.round(maxScore * 100) !== Math.round(totalQuestionPoints * 100)) {
      errs.push(`Tổng điểm các câu (${totalQuestionPoints}) chưa khớp điểm tối đa (${maxScore}).`);
    }
    orderedDrafts.forEach((q, idx) => {
      if (q.maxPoints <= 0) errs.push(`Câu ${idx + 1} có điểm không hợp lệ.`);
      if (!q.isReadOnlyBank && !q.content.trim()) {
        errs.push(`Câu ${idx + 1} chưa có nội dung.`);
      }
      if (q.kind === 'SINGLE' || q.kind === 'MULTI' || q.kind === 'TRUE_FALSE_PRESET') {
        if (!q.sourceQuestionId || q.content.trim()) {
          const opts = q.options ?? [];
          if (opts.length < 2) errs.push(`Câu ${idx + 1} cần ít nhất 2 lựa chọn.`);
          if (opts.some((o) => !o.content.trim() && !(o.images && o.images.length > 0))) {
            errs.push(`Câu ${idx + 1} có phương án còn trống.`);
          }
          if (!opts.some((o) => o.isCorrect)) errs.push(`Câu ${idx + 1} chưa chọn đáp án đúng.`);
        }
      } else if (q.kind === 'TRUE_FALSE_GROUP') {
        const st = (q.interactionConfig as TrueFalseGroupConfig | null)?.statements ?? [];
        if (st.length < 2 || st.some((s) => !s.text.trim())) {
          errs.push(`Câu ${idx + 1} (Đúng/Sai nhiều ý) cần ít nhất 2 mệnh đề có nội dung.`);
        }
      } else if (q.kind === 'MATCHING') {
        const m = q.interactionConfig as MatchingConfig | null;
        if (!m || m.leftItems.length < 2 || m.rightItems.length < 2 || m.leftItems.some((l) => !l.text.trim()) || m.rightItems.some((r) => !r.text.trim())) {
          errs.push(`Câu ${idx + 1} (Ghép nối) cần ít nhất 2 cặp có nội dung.`);
        }
      } else if (q.kind === 'FILL_BLANK') {
        const fb = q.interactionConfig as FillBlankConfig | null;
        if (!fb || fb.blanks.length < 1 || fb.blanks.some((b) => !b.acceptedAnswers.some((a) => a.trim()))) {
          errs.push(`Câu ${idx + 1} (Điền khuyết) cần đáp án cho mỗi ô trống.`);
        }
      } else if (q.kind === 'ORDERING') {
        const ord = q.interactionConfig as OrderingConfig | null;
        if (!ord || ord.items.length < 3 || ord.items.some((x) => !x.text.trim())) {
          errs.push(`Câu ${idx + 1} (Sắp xếp) cần ít nhất 3 bước có nội dung.`);
        }
      }
    });
    if (openAt && closeAt && closeAt <= openAt) {
      errs.push('Thời gian đóng bài phải sau thời gian mở bài.');
    }
    if (openAt && dueAt && dueAt <= openAt) {
      errs.push('Hạn nộp phải sau thời gian mở bài.');
    }
    if (dueAt && closeAt && closeAt < dueAt) {
      errs.push('Thời gian đóng bài không được trước hạn nộp.');
    }
    return errs;
  }, [title, maxScore, orderedDrafts, instructions, totalQuestionPoints, openAt, dueAt, closeAt]);

  const saveMutation = useMutation({
    onMutate: draftChanges.capture,
    mutationFn: async (targetStatus: 'DRAFT' | 'PUBLISHED') => {
      setSaveErrorMsg(null);
      setIsConflictError(false);
      if (targetStatus === 'PUBLISHED' && validationErrors.length > 0) {
        throw new Error(validationErrors[0]);
      }

      const topicsPayload = topicId ? [{ topicId, weight: 1.0 }] : [];
      const openIso = openAt ? vietnamInputToIso(openAt) : null;
      const dueIso = dueAt ? vietnamInputToIso(dueAt) : null;
      const closeIso = closeAt ? vietnamInputToIso(closeAt) : null;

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
              shuffleQuestions,
              shuffleOptions,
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

      if (!hasSubmissions && (orderedDrafts.length > 0 || isEditMode)) {
        const sectionMap = new Map(sections.map((s) => [s.id, s]));
        const synced = await apiFetch<
          { rowVersion: number; questions: AssignmentQuestionDto[] } | AssignmentQuestionDto[]
        >(`/api/v1/assignments/${targetId}/questions`, {
          method: 'PUT',
          body: JSON.stringify({
            questions: orderedDrafts.map((d, idx) =>
              serializeDraftToAssignmentQuestion(d, idx + 1, sectionMap.get(d.sectionId), topicId),
            ),
          }),
        });

        const returnedQuestions = Array.isArray(synced) ? synced : synced.questions;
        const { sections: nextSecs, drafts: nextDrafts } = hydrateSectionsAndDrafts(returnedQuestions);
        setSections(nextSecs);
        setActiveSectionId((prev) => (nextSecs.some((s) => s.id === prev) ? prev : nextSecs[0].id));
        setDrafts(nextDrafts);
        if (!Array.isArray(synced)) {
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
          shuffleQuestions,
          shuffleOptions,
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
    onSuccess: ({ id, targetStatus }, _variables, snapshot) => {
      draftChanges.markSaved(snapshot);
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
          desc = 'Không tìm thấy câu hỏi hoặc đề kiểm tra. Hãy tải lại trang và thử lại.';
        else if (e.statusCode === 409) {
          desc = `Xung đột dữ liệu: ${e.message}`;
          setIsConflictError(true);
        } else if (e.statusCode >= 500) desc = 'Không thể lưu đề lúc này. Vui lòng thử lại sau.';
        else desc = e.message;
      } else if (e instanceof Error && e.message) {
        desc = formatUserFriendlyError(null, e.message, undefined, desc);
      }
      setSaveErrorMsg(desc);
      pushToast({
        tone: 'error',
        title: 'Không thể lưu đề kiểm tra',
        description: desc,
      });
    },
  });

  const activeSection = sections.find((s) => s.id === activeSectionId) ?? sections[0];
  const activeSectionDrafts = drafts.filter((d) => d.sectionId === activeSection.id);

  const addInlineQuestion = (kind: BuilderQuestionKind) => {
    setDrafts((prev) => [...prev, createDefaultDraft(kind, activeSection.id, topicId)]);
  };

  const updateDraft = (localId: string, updated: BuilderQuestionDraft) => {
    setDrafts((prev) => prev.map((d) => (d.localId === localId ? updated : d)));
  };

  const moveDraftInSection = (localId: string, dir: -1 | 1) => {
    const activeSecId = activeSection?.id;
    if (!activeSecId) return;
    setDrafts((prev) => {
      const secDrafts = prev.filter((d) => d && d.sectionId === activeSecId);
      const idx = secDrafts.findIndex((d) => d.localId === localId);
      const targetIdx = idx + dir;
      if (idx < 0 || targetIdx < 0 || targetIdx >= secDrafts.length) return prev;
      const reordered = [...secDrafts];
      const tmp = reordered[idx];
      reordered[idx] = reordered[targetIdx];
      reordered[targetIdx] = tmp;

      let pointer = 0;
      return prev.map((d) => {
        if (!d || d.sectionId !== activeSecId) return d;
        const replacement = reordered[pointer++];
        return replacement ?? d;
      });
    });
  };

  const duplicateDraft = (localId: string) => {
    const idx = drafts.findIndex((d) => d.localId === localId);
    if (idx < 0) return;
    const src = drafts[idx];
    const copy: BuilderQuestionDraft = {
      ...src,
      localId: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      assignmentQuestionId: undefined,
      options: src.options.map((o) => ({ ...o, id: undefined })),
      acceptedAnswers: [...src.acceptedAnswers],
    };
    setDrafts((prev) => [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)]);
  };

  const deleteDraft = (localId: string) => {
    setDrafts((prev) => prev.filter((d) => d.localId !== localId));
  };

  if (isEditMode && detailQuery.isLoading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  const renderSectionedPreview = () => {
    if (orderedDrafts.length === 0) {
      return <p className="text-sm text-slate-500">Chưa có câu hỏi nào trong đề.</p>;
    }
    const previewGroups = buildShuffledPreview(
      sections,
      orderedDrafts,
      shuffleQuestions,
      shuffleOptions,
      previewShuffleSeed,
    );
    let globalCounter = 0;
    return previewGroups.map(({ section: sec, drafts: secDrafts }) => (
        <div key={sec.id} className="space-y-3">
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 px-4 py-2.5">
            <p className="text-sm font-bold text-indigo-900">{sec.title}</p>
            {sec.instructions && <p className="mt-0.5 text-xs text-indigo-700">{sec.instructions}</p>}
          </div>
          {secDrafts.map((q) => {
            const num = ++globalCounter;
            const interactionType = builderKindToInteractionType(q.kind);
            const displayType = formatQuestionTypeLabel(interactionType);
            return (
              <div key={q.localId} className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-indigo-700">
                    Câu {num} ({displayType})
                  </span>
                  <span className="font-mono-num font-semibold text-slate-900">{q.maxPoints} điểm</span>
                </div>
                {q.kind !== 'FILL_BLANK' && (
                  q.content || q.imageUrl || q.audioUrl ? (
                    <RichContentRenderer content={serializeDraftContentFields(q)} classId={effectiveClassId} />
                  ) : (
                    <p className="text-xs text-slate-500">(Câu hỏi từ ngân hàng — nội dung nạp tự động khi lưu)</p>
                  )
                )}
                {(isInteractiveStructuredType(interactionType) ||
                  q.kind === 'ESSAY' ||
                  q.kind === 'FILE') && (
                  <QuestionInteractionView
                    interactionType={interactionType}
                    mode="preview"
                    content={q.content}
                    interactionConfig={q.interactionConfig}
                    showAnswer={previewShowAnswers}
                    classId={effectiveClassId}
                  />
                )}
                {q.options && q.options.length > 0 && (
                  <ul className="space-y-1.5 text-xs">
                    {q.options.map((o, oIdx) => (
                      <li
                        key={o.id ?? oIdx}
                        className={`rounded-xl border px-3 py-2 ${
                          previewShowAnswers && o.isCorrect
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                            : 'border-slate-200 text-slate-700'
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
                            <span className="shrink-0 font-semibold text-emerald-700">✓</span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {previewShowAnswers && q.explanation && (
                  <div className="rounded-xl bg-indigo-50/70 px-3 py-2 text-xs text-indigo-900">
                    <strong className="mb-1 block">Giải thích:</strong>
                    <RichContentRenderer content={q.explanation} classId={effectiveClassId} compact />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ));
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      {/* Sticky Top Action Bar */}
      <div className="builder-bar sticky top-14 z-20">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              to={backNav.to}
              onClick={backNav.onClick}
              aria-label="Quay lại lớp học"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-indigo-600"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </Link>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
                  {isEditMode ? title || 'Soạn đề kiểm tra tổng hợp' : 'Soạn đề kiểm tra tổng hợp'}
                </h1>
                {draftChanges.dirty && <span role="status" className="draft-note">Chưa lưu</span>}
                <AnalysisScope />
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    assignmentStatus === 'PUBLISHED'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-amber-200 bg-amber-50 text-amber-700'
                  }`}
                >
                  {formatStatusLabel(assignmentStatus)}
                </span>
              </div>
              <p className="truncate text-xs text-slate-500">
                {classQuery.data?.name ?? 'Lớp học'} • {sections.length} phần thi • {orderedDrafts.length} câu hỏi • Tổng {totalQuestionPoints}/{maxScore} điểm
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isEditMode && (
              <div className="inline-flex rounded-full border border-slate-200 bg-slate-50/70 p-1">
                <button
                  type="button"
                  onClick={() => setSearchParams({})}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                    activePanel === 'builder' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Soạn bài (4 bước)
                </button>
                <button
                  type="button"
                  onClick={() => setSearchParams({ panel: 'grading' })}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                    activePanel === 'grading' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Quản lý &amp; Chấm bài
                </button>
              </div>
            )}

            {activePanel === 'builder' && (
              <>
                <Link
                  to={effectiveClassId ? `/classes/${effectiveClassId}?tab=quizzes` : '/classes'}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  Danh sách đề
                </Link>
                <Button
                  size="sm"
                  variant="soft"
                  onClick={() => {
                    setPreviewShuffleSeed(0);
                    setPreviewModalOpen(true);
                  }}
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  Xem trước
                </Button>
                {isDraftEditable ? (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={isArchived || saveMutation.isPending}
                      loading={saveMutation.isPending}
                      onClick={() => saveMutation.mutate('DRAFT')}
                    >
                      <Save className="h-3.5 w-3.5" aria-hidden="true" />
                      Lưu nháp
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={isArchived || saveMutation.isPending || validationErrors.length > 0}
                      loading={saveMutation.isPending}
                      onClick={() => saveMutation.mutate('PUBLISHED')}
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      Giao bài cho lớp
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={isArchived}
                    loading={revokeMutation.isPending}
                    onClick={() => setRevokeOpen(true)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Thu hồi về nháp để sửa
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {activePanel === 'grading' && assignmentId ? (
        <AssignmentGradingPanel assignmentId={assignmentId} readOnly={isArchived} />
      ) : (
        <fieldset className="min-w-0 space-y-6" disabled={isArchived || !isDraftEditable}>
          {isArchived && <p role="status">Lớp đã lưu trữ. Bạn chỉ có thể xem đề.</p>}
          {isEditMode && !isDraftEditable && (
            <div className="flex items-start gap-3 rounded-2xl border border-indigo-200/80 bg-indigo-50/80 p-4 text-sm text-indigo-950 dark:border-indigo-500/30 dark:bg-[#192332] dark:text-indigo-100">
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <div>
                <p className="font-semibold">Đề kiểm tra đang ở trạng thái {formatStatusLabel(assignmentStatus)} (chỉ đọc)</p>
                <p className="text-xs text-indigo-800 dark:text-indigo-200/80">
                  Cần thu hồi đề kiểm tra về trạng thái Nháp trước khi chỉnh sửa nội dung hoặc cấu hình.
                </p>
              </div>
            </div>
          )}
          {saveErrorMsg && (
            <div
              role="alert"
              className="flex flex-wrap items-start justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-medium text-rose-800"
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
                className={`rounded-2xl border px-3.5 py-2.5 text-left text-sm font-semibold transition-all ${
                  step === num
                    ? 'border-indigo-200 bg-indigo-50/90 text-indigo-700 shadow-2xs'
                    : 'border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* STEP 1 */}
          {step === 1 && (
            <section className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
                    1
                  </span>
                  <h2 className="text-base font-semibold text-slate-900">
                    Thông tin chung
                  </h2>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1 font-mono-num text-xs font-medium text-slate-600">
                  Tổng số câu: <strong className="text-slate-900">{orderedDrafts.length} câu</strong> ·{' '}
                  <strong className="text-indigo-700">{totalQuestionPoints} / {maxScore} điểm</strong>
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                  <label htmlFor="ab-topic" className="text-sm font-medium text-slate-900">
                    Chủ đề kiến thức chính
                  </label>
                  <select
                    id="ab-topic"
                    value={topicId}
                    onChange={(e) => setTopicId(e.target.value)}
                    className="h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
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

                <VietnamDateTimePicker
                  label="Thời gian mở bài (tùy chọn)"
                  value={openAt}
                  onChange={setOpenAt}
                  disabled={isArchived}
                />
                <VietnamDateTimePicker
                  label="Hạn nộp bài"
                  value={dueAt}
                  onChange={setDueAt}
                  disabled={isArchived}
                />
                <VietnamDateTimePicker
                  label="Thời gian đóng nộp (tùy chọn)"
                  value={closeAt}
                  onChange={setCloseAt}
                  disabled={isArchived}
                />
                <div className="flex items-center pt-6">
                  <label className="flex items-center gap-2 text-sm text-slate-900">
                    <input
                      type="checkbox"
                      checked={allowLate}
                      onChange={(e) => setAllowLate(e.target.checked)}
                      className="h-4 w-4 accent-indigo-600"
                    />
                    Cho phép nộp muộn sau hạn nộp
                  </label>
                </div>

                <div className="sm:col-span-2 grid gap-3 pt-1 sm:grid-cols-2">
                  <label className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 text-sm text-slate-900">
                    <input
                      type="checkbox"
                      disabled={hasSubmissions}
                      checked={shuffleQuestions}
                      onChange={(e) => setShuffleQuestions(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-indigo-600"
                    />
                    <span>
                      <strong className="block font-medium">Đảo thứ tự câu hỏi khi học sinh làm bài</strong>
                      <span className="text-xs text-slate-500">Giữ nguyên thứ tự các Phần thi.</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 text-sm text-slate-900">
                    <input
                      type="checkbox"
                      disabled={hasSubmissions}
                      checked={shuffleOptions}
                      onChange={(e) => setShuffleOptions(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-indigo-600"
                    />
                    <span>
                      <strong className="block font-medium">Đảo thứ tự đáp án trắc nghiệm (A, B, C, D)</strong>
                      <span className="text-xs text-slate-500">Giữ nguyên thứ tự Đúng / Sai.</span>
                    </span>
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button onClick={() => setStep(2)}>Tiếp tục: Xây dựng câu hỏi</Button>
              </div>
            </section>
          )}

          {/* STEP 2 */}
          {step === 2 && (
            <section className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
                    2
                  </span>
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Phần thi và câu hỏi ({orderedDrafts.length} câu • Tổng {totalQuestionPoints}đ)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Soạn trực tiếp theo từng phần thi hoặc chèn từ Ngân hàng câu hỏi.
                    </p>
                  </div>
                </div>
              </div>

              {hasSubmissions && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                  <span>
                    Bài tập đã có học sinh làm hoặc nộp bài. Hệ thống khóa chỉnh sửa/xóa câu hỏi để bảo vệ dữ liệu bài làm đã nộp.
                  </span>
                </div>
              )}

              <SectionTabsBar
                sections={sections}
                activeSectionId={activeSection.id}
                questions={drafts}
                disabled={hasSubmissions}
                onSelectSection={setActiveSectionId}
                onAddSection={() => {
                  const nextNum = sections.length + 1;
                  const created: ExamSection = {
                    id: `sec-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                    title: `Phần ${nextNum}`,
                    instructions: '',
                  };
                  setSections((prev) => [...prev, created]);
                  setActiveSectionId(created.id);
                }}
                onUpdateSection={(secId, patch) =>
                  setSections((prev) => prev.map((s) => (s.id === secId ? { ...s, ...patch } : s)))
                }
                onDeleteSection={(secId) => {
                  const remaining = sections.filter((s) => s.id !== secId);
                  setSections(remaining);
                  setDrafts((prev) => prev.filter((d) => d.sectionId !== secId));
                  if (remaining.length > 0) setActiveSectionId(remaining[0].id);
                }}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                  <FileText className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                  <span>
                    Danh sách câu hỏi: {activeSection.title} ({activeSectionDrafts.length} câu)
                  </span>
                </div>
                {!hasSubmissions && (
                  <button
                    type="button"
                    onClick={() => setBankPickerOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    <Database className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                    Chọn từ ngân hàng
                  </button>
                )}
              </div>

              {activeSectionDrafts.length === 0 ? (
                <EmptyState
                  title={`Chưa có câu hỏi trong ${activeSection.title}`}
                  description="Soạn câu hỏi, chọn từ ngân hàng hoặc nhập tệp Word, PDF."
                />
              ) : (
                <div className="space-y-4">
                  {activeSectionDrafts.map((q, idx) => {
                    const globalNum = orderedDrafts.findIndex((x) => x.localId === q.localId) + 1;
                    return (
                      <ExamQuestionCardEditor
                        key={q.localId}
                        displayNumber={globalNum > 0 ? globalNum : idx + 1}
                        indexInSection={idx}
                        totalInSection={activeSectionDrafts.length}
                        mode="assignment"
                        classId={effectiveClassId}
                        topics={topicsQuery.data ?? []}
                        draft={q}
                        disabled={hasSubmissions}
                        onChange={(next) => updateDraft(q.localId, next)}
                        onMoveUp={() => moveDraftInSection(q.localId, -1)}
                        onMoveDown={() => moveDraftInSection(q.localId, 1)}
                        onDuplicate={() => duplicateDraft(q.localId)}
                        onDelete={() => deleteDraft(q.localId)}
                      />
                    );
                  })}
                </div>
              )}

              {!hasSubmissions && (
                <div className="grid gap-2 sm:flex sm:flex-wrap sm:justify-center">
                  <button
                    type="button"
                    onClick={() => addInlineQuestion('ESSAY')}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span><span className="sr-only">+ </span>Thêm câu tự luận / nộp tệp</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => addInlineQuestion('SINGLE')}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-700"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span><span className="sr-only">+ </span>Thêm câu hỏi</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDocImportOpen(true)}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    <FileUp className="h-4 w-4" aria-hidden="true" />
                    <span><span className="sr-only">+ </span>Nhập từ Word / PDF</span>
                  </button>
                </div>
              )}

              <div className="flex justify-between pt-2">
                <Button variant="secondary" onClick={() => setStep(1)}>
                  Quay lại Bước 1
                </Button>
                <Button onClick={() => setStep(3)}>Tiếp tục: Cấu hình chấm điểm</Button>
              </div>
            </section>
          )}

          {/* STEP 3 */}
          {step === 3 && (
            <section className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
              <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
                  3
                </span>
                <h2 className="text-base font-semibold text-slate-900">
                  Chấm điểm và công bố kết quả
                </h2>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Tổng điểm câu hỏi: <span className="font-mono-num text-indigo-700">{totalQuestionPoints}</span> / Điểm tối đa bài tập:{' '}
                    <span className="font-mono-num">{maxScore}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Khi xuất bản bài có câu hỏi, tổng điểm các câu phải khớp với điểm tối đa bài tập.
                  </p>
                </div>
                {orderedDrafts.length > 0 && Math.round(totalQuestionPoints * 100) !== Math.round(maxScore * 100) && !hasSubmissions && (
                  <Button variant="secondary" size="sm" onClick={() => setMaxScore(totalQuestionPoints)}>
                    Đồng bộ Điểm tối đa = {totalQuestionPoints}
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="ab-policy" className="text-sm font-medium text-slate-900">
                    Chính sách công bố điểm
                  </label>
                  <select
                    id="ab-policy"
                    value={publishGradesPolicy}
                    onChange={(e) => setPublishGradesPolicy(e.target.value)}
                    className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
                  >
                    <option value="IMMEDIATE">Ngay sau khi chấm xong</option>
                    <option value="AFTER_CLOSE">Sau giờ đóng bài kiểm tra</option>
                    <option value="NEVER">Không công bố kết quả</option>
                    <option value="MANUAL">Giáo viên duyệt & công bố thủ công</option>
                  </select>
                </div>

                <div className="flex items-center pt-6">
                  <label className="flex items-center gap-2 text-sm text-slate-900">
                    <input
                      type="checkbox"
                      checked={showCorrectAnswers}
                      onChange={(e) => setShowCorrectAnswers(e.target.checked)}
                      className="h-4 w-4 accent-indigo-600"
                    />
                    Cho phép học sinh xem đáp án đúng sau khi bài đã chấm xong
                  </label>
                </div>
              </div>

              {orderedDrafts.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2">Câu</th>
                        <th className="px-3 py-2">Phần thi</th>
                        <th className="px-3 py-2">Loại</th>
                        <th className="px-3 py-2">Điểm</th>
                        <th className="px-3 py-2">Phương thức chấm</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {orderedDrafts.map((q, i) => {
                        const backendType = toBackendQuestionType(q.kind);
                        const isAuto = ['SINGLE', 'MULTI', 'SHORT'].includes(backendType);
                        const secTitle = sections.find((s) => s.id === q.sectionId)?.title ?? 'Phần 1';
                        return (
                          <tr key={q.localId}>
                            <td className="px-3 py-2 font-semibold">Câu {i + 1}</td>
                            <td className="px-3 py-2 text-slate-600">{secTitle}</td>
                            <td className="px-3 py-2">{formatQuestionTypeLabel(backendType)}</td>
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
                <Button onClick={() => setStep(4)}>Tiếp tục: Xem trước &amp; Giao bài</Button>
              </div>
            </section>
          )}

          {/* STEP 4 */}
          {step === 4 && (
            <section className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Eye className="h-5 w-5 text-indigo-600" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-slate-900">
                    Bước 4: Xem trước giao diện học sinh &amp; Giao bài
                  </h2>
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                  <input
                    type="checkbox"
                    checked={previewShowAnswers}
                    onChange={(e) => setPreviewShowAnswers(e.target.checked)}
                    className="h-4 w-4 accent-indigo-600"
                  />
                  Hiển thị đáp án &amp; giải thích (chế độ giáo viên)
                </label>
              </div>

              {validationErrors.length > 0 ? (
                <div className="space-y-1 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900">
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
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-900">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Bài tập hợp lệ, sẵn sàng lưu nháp hoặc giao cho lớp.
                </div>
              )}

              {/* Preview card */}
              <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
                <div className="border-b border-slate-200 pb-3">
                  <h3 className="text-lg font-bold text-slate-900">{title || '(Chưa có tiêu đề)'}</h3>
                  {description && <p className="mt-1 text-sm text-slate-600">{description}</p>}
                  <p className="mt-2 text-xs text-slate-500">
                    Điểm tối đa: <strong>{maxScore}</strong> • Hạn nộp:{' '}
                    {dueAt ? formatDateTimeVi(vietnamInputToIso(dueAt)) : 'Không giới hạn'}
                  </p>
                  {instructions && (
                    <div className="mt-3 whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-700">
                      <strong>Hướng dẫn:</strong> {instructions}
                    </div>
                  )}
                </div>

                {renderSectionedPreview()}
              </div>

              <div className="flex flex-wrap justify-between gap-2 pt-2">
                <Button variant="secondary" onClick={() => setStep(3)}>
                  Quay lại chỉnh sửa
                </Button>
              </div>
            </section>
          )}
        </fieldset>
      )}

      {/* Preview Modal */}
      <Modal
        open={previewModalOpen}
        onClose={() => setPreviewModalOpen(false)}
        title={`Xem trước đề: ${title || 'Đề kiểm tra mới'}`}
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
            <span>
              Điểm tối đa: <strong>{formatScore(maxScore)}</strong> • Số phần thi: <strong>{sections.length}</strong> • Tổng câu:{' '}
              <strong>{orderedDrafts.length}</strong>
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {shuffleQuestions && <Badge tone="info">Đang bật đảo câu</Badge>}
              {shuffleOptions && <Badge tone="info">Đang bật đảo đáp án</Badge>}
              {(shuffleQuestions || shuffleOptions) && orderedDrafts.length > 0 && (
                <>
                  <Button
                    size="sm"
                    variant="soft"
                    onClick={() => setPreviewShuffleSeed((s) => s + 1)}
                  >
                    <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                    Thử đảo đề mẫu
                  </Button>
                  {previewShuffleSeed > 0 && (
                    <Button size="sm" variant="secondary" onClick={() => setPreviewShuffleSeed(0)}>
                      Thứ tự gốc
                    </Button>
                  )}
                </>
              )}
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={previewShowAnswers}
                  onChange={(e) => setPreviewShowAnswers(e.target.checked)}
                  className="h-4 w-4 accent-indigo-600"
                />
                Hiện đáp án đúng
              </label>
            </div>
          </div>
          {renderSectionedPreview()}
        </div>
      </Modal>

      <DocumentImportModal
        open={docImportOpen}
        mode="assignment"
        maxScore={maxScore}
        topics={topicsQuery.data ?? []}
        defaultTopicId={topicId}
        classId={effectiveClassId}
        onClose={() => setDocImportOpen(false)}
        onInsert={(payload: DocumentImportInsertPayload) => {
          if (payload.insertMode === 'replace' || (drafts.length === 0 && sections.length === 1 && !sections[0].instructions)) {
            setSections(payload.sections);
            setActiveSectionId(payload.sections[0].id);
            setDrafts(payload.drafts);
            return;
          }
          const nextSections = [...sections];
          const secIdMap = new Map<string, string>();
          for (const impSec of payload.sections) {
            const matchExisting = nextSections.find(
              (s) => s.title.trim().toLowerCase() === impSec.title.trim().toLowerCase(),
            );
            if (matchExisting) {
              secIdMap.set(impSec.id, matchExisting.id);
            } else {
              nextSections.push(impSec);
              secIdMap.set(impSec.id, impSec.id);
            }
          }
          setSections(nextSections);
          setActiveSectionId(secIdMap.get(payload.sections[0].id) ?? nextSections[0].id);
          setDrafts((prev) => [
            ...prev,
            ...payload.drafts.map((d) => ({
              ...d,
              sectionId: secIdMap.get(d.sectionId) ?? d.sectionId,
            })),
          ]);
        }}
      />

      <QuestionBankPickerModal
        open={bankPickerOpen}
        subjectId={effectiveSubjectId}
        classId={effectiveClassId}
        existingSourceIds={
          new Set(drafts.map((q) => q.sourceQuestionId).filter((x): x is string => Boolean(x)))
        }
        onClose={() => setBankPickerOpen(false)}
        onImport={(imported) => {
          const { drafts: converted } = hydrateSectionsAndDrafts(
            imported.map((item, i) => ({
              ...item,
              position: drafts.length + i + 1,
              sectionTitle: activeSection.title,
              sectionInstructions: activeSection.instructions,
            })),
          );
          setDrafts((prev) => [
            ...prev,
            ...converted.map((d) => ({ ...d, sectionId: activeSection.id })),
          ]);
        }}
      />

      <ConfirmDialog
        open={revokeOpen && !isArchived}
        title="Thu hồi đề kiểm tra về Nháp?"
        confirmLabel="Xác nhận thu hồi về nháp"
        description={
          <>
            Đề kiểm tra “{title}” sẽ tạm ẩn với học sinh cho đến khi bạn xuất bản lại.
            Các bài học sinh đã nộp trước đó vẫn được giữ nguyên.
          </>
        }
        onClose={() => setRevokeOpen(false)}
        loading={revokeMutation.isPending}
        onConfirm={() => revokeMutation.mutate()}
      />
    </div>
  );
}
