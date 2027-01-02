import { defaults, supervisionOptions, type Supervision } from '../components/exam/Supervision';
import { useDraftChanges } from '../hooks/useDraftChanges';
import { toDatetimeLocalValue, vietnamInputToIso } from '../lib/vietnamTime';
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Database,
  Eye,
  EyeOff,
  FileText,
  FileUp,
  KeyRound,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  Shuffle,
  Trash2,
} from 'lucide-react';
import { apiFetch, isApiError, type Schemas } from '../lib/api-client';
import { useBackNavigation } from '../lib/navigation';
import { formatUserFriendlyError, formatQuestionTypeLabel, formatStatusLabel } from '../lib/displayLabels';
import { formatDateTimeVi, formatScore } from '../lib/pkce';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { parseRichContent, serializeRichContent } from '../lib/richContent';
import type { ClassItemDto } from '../components/layout/AppShell';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../components/ui/Primitives';
import { VietnamDateTimePicker } from '../components/ui/VietnamDateTimePicker';
import { ConfirmDialog, Modal } from '../components/ui/Modal';
import { ManualGradingPanel } from '../components/quiz/ManualGradingPanel';
import { QuizSubmissionsPanel } from '../components/quiz/QuizSubmissionsPanel';
import { CloneQuizModal } from '../components/exam/CloneQuizModal';
import {
  builderKindToInteractionType,
  buildShuffledPreview,
  createDefaultDraft,
  detectBuilderKind,
  ExamQuestionCardEditor,
  hydrateDraftContentFields,
  parseAcceptedAnswersList,
  parseRubricText,
  reindexDraftOptions,
  serializeDraftContentFields,
  toBackendQuestionType,
  type BuilderQuestionDraft,
  type BuilderQuestionKind,
  type ExamSection,
} from '../components/exam/ExamQuestionCardEditor';
import { RichContentRenderer } from '../components/assignment/RichContentRenderer';
import { QuestionInteractionView } from '../components/question/QuestionInteractionView';
import { SectionTabsBar } from '../components/exam/SectionTabsBar';
import { ImportQuestionsModal, type CommitImportedQuestionsResponse } from '../components/question/ImportQuestionsModal';
import {
  createDefaultEssayUploadConfig,
  interactionToCoreType,
  isInteractiveStructuredType,
  type EssayUploadConfig,
  type FillBlankConfig,
  type InteractionConfig,
  type MatchingConfig,
  type OrderingConfig,
  type TrueFalseGroupConfig,
} from '../types/interaction';

interface TopicDto {
  id: string;
  name: string;
  depth: number;
}

interface QuestionBankItem {
  id: string;
  type: 'SINGLE' | 'MULTI' | 'SHORT' | string;
  interactionType?: string | null;
  interactionConfig?: unknown;
  content: string;
  difficulty: number;
  status: string;
  visibility?: string;
  createdBy?: string;
  rowVersion?: number;
}

interface EditableBankDetail {
  id: string;
  rowVersion: number;
  type: 'SINGLE' | 'MULTI' | 'SHORT';
  interactionType?: string | null;
  interactionConfig?: unknown;
  content: string;
  difficulty: number;
  explanation?: string | null;
  acceptedAnswers?: string | null;
  gradingRubric?: string | null;
  options?: Array<{ id?: string; label: string; content: string; isCorrect: boolean; position: number }>;
  topics?: Array<{ topicId: string; weight: number }>;
}

interface PreviewResponse {
  hasAttempts?: boolean;
  linkedAssignmentId?: string | null;
  draftContent?: { sections: ExamSection[]; drafts: BuilderQuestionDraft[]; dirtyIds: string[]; matrix: MatrixCellRow[] };
  quiz: Supervision & {
    id: string;
    classId: string;
    title: string;
    description?: string | null;
    purpose?: 'EXAM' | 'HOMEWORK' | string;
    status: string;
    selectionMode: 'MANUAL' | 'MATRIX';
    matrix?: MatrixCellRow[] | string | null;
    maxScore: number;
    durationMinutes: number | null;
    maxAttempts: number | null;
    openAt?: string | null;
    closeAt?: string | null;
    strictClose: boolean;
    shuffleQuestions: boolean;
    shuffleOptions: boolean;
    showResultPolicy: string;
    showCorrectAnswers: boolean;
    showAnswersAfterSubmit?: boolean;
    maxViolations: number;
    autoSubmitOnLimit: boolean;
    hasPassword?: boolean;
    rowVersion: number;
  };
  warning?: string;
  quizQuestions: Array<{
    questionId: string;
    position: number;
    maxPoints: number;
    sectionTitle?: string | null;
    sectionInstructions?: string | null;
  }>;
  questions: Array<{
    id: string;
    type: string;
    interactionType?: string | null;
    interactionConfig?: unknown;
    interactionConfigJson?: string | null;
    content: string;
    difficulty: number;
    explanation?: string | null;
    acceptedAnswersJson?: string | null;
    gradingRubricJson?: string | null;
    createdBy?: string | null;
    rowVersion?: number;
    options?: Array<{ id: string; label: string; content: string; isCorrect: boolean; position?: number }>;
    topics?: Array<{ topicId: string; weight: number }>;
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

interface MatrixCellRow {
  topicId: string;
  difficulty: number;
  count: number;
  pointsPerQuestion: number;
}

function AvailableQuestions({ classId, cell }: { classId: string; cell: MatrixCellRow }) {
  const { topicId, difficulty } = cell;
  const { data, isError } = useQuery({
    queryKey: ['quiz-available', classId, topicId, difficulty],
    enabled: !!classId && !!topicId,
    queryFn: () =>
      apiFetch<{ count: number }>(
        `/api/v1/classes/${classId}/quizzes/available-count?topicId=${encodeURIComponent(topicId)}&difficulty=${difficulty}`,
      ),
  });
  if (!topicId) return null;
  if (data && data.count < cell.count) {
    return <p role="alert" className="mt-1 text-sm font-medium text-rose-700 dark:text-rose-300">
      Thiếu {cell.count - data.count} câu. Có {data.count}/{cell.count} câu ở độ khó này.
      Hãy giảm số câu hoặc chọn chủ đề khác.
    </p>;
  }
  return (
    <p role="status" className="mt-1 text-sm text-slate-600">
      {isError ? 'Không thể đếm câu hỏi' : data ? `${data.count} câu khả dụng` : 'Đang đếm câu hỏi…'}
    </p>
  );
}

function readMatrix(value: PreviewResponse['quiz']['matrix']): MatrixCellRow[] {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  return JSON.parse(value, (_, row) =>
    row && typeof row === 'object' && 'TopicId' in row
      ? { topicId: row.TopicId, difficulty: row.Difficulty, count: row.Count, pointsPerQuestion: row.PointsPerQuestion }
      : row,
  );
}

function saveError(error: unknown) {
  if (isApiError(error)) {
    if (error.errorCode === 'QUIZ_LOCKED_BY_ATTEMPTS') return 'Đã có lượt làm bài. Cấu trúc đề đã bị khóa.';
    if (error.errorCode === 'CONCURRENCY_CONFLICT') return 'Đề đã được cập nhật ở phiên khác. Vui lòng tải lại.';
    return error.message;
  }
  return error instanceof Error ? error.message : 'Vui lòng thử lại.';
}

const DEFAULT_SECTION = (): ExamSection => ({
  id: `sec-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
  title: 'Phần 1',
  instructions: '',
});

export function QuizBuilderPage() {
  const { classId: paramClassId, quizId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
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

  const backNav = useBackNavigation(
    effectiveClassId ? `/classes/${effectiveClassId}?tab=quizzes` : '/classes',
  );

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
    queryKey: ['questions', effectiveClassId],
    enabled: Boolean(effectiveClassId),
    queryFn: () => apiFetch<QuestionBankItem[]>(`/api/v1/questions?classId=${effectiveClassId}`),
  });

  const manualQueueQuery = useQuery({
    queryKey: ['manual-grading', quizId],
    enabled: isEditMode && activePanel === 'grading',
    queryFn: () => apiFetch<ManualGradingRow[]>(`/api/v1/quizzes/${quizId}/manual-grading`),
  });

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selectionMode, setSelectionMode] = useState<'MANUAL' | 'MATRIX'>('MANUAL');
  const [durationMinutes, setDurationMinutes] = useState<number | null>(30);
  const [maxScore, setMaxScore] = useState(10);
  const [maxAttempts, setMaxAttempts] = useState<number | null>(1);
  const [openAt, setOpenAt] = useState('');
  const [closeAt, setCloseAt] = useState('');
  const [supervision, setSupervision] = useState<Supervision>(defaults);
  const [publishTried, setPublishTried] = useState(false);
  const [strictClose, setStrictClose] = useState(true);
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [showResultPolicy, setShowResultPolicy] = useState<'IMMEDIATE' | 'AFTER_CLOSE' | 'NEVER'>('IMMEDIATE');
  const [showCorrectAnswers, setShowCorrectAnswers] = useState(true);
  const [maxViolations, setMaxViolations] = useState(5);
  const [autoSubmitOnLimit, setAutoSubmitOnLimit] = useState(true);
  const [accessPassword, setAccessPassword] = useState('');
  const [clearAccessPassword, setClearAccessPassword] = useState(false);
  const [hasExistingPassword, setHasExistingPassword] = useState(false);
  const [showAccessPassword, setShowAccessPassword] = useState(false);
  const [rowVersion, setRowVersion] = useState(1);

  const [sections, setSections] = useState<ExamSection[]>(() => [{ id: 'sec-1', title: 'Phần 1', instructions: '' }]);
  const [activeSectionId, setActiveSectionId] = useState('sec-1');
  const [quizTopicId, setQuizTopicId] = useState('');
  const [hasLegacyMultiTopics, setHasLegacyMultiTopics] = useState(false);
  const [allowPerQuestionTopic, setAllowPerQuestionTopic] = useState(false);
  const [manualDrafts, setManualDrafts] = useState<BuilderQuestionDraft[]>([]);
  const [dirtyBankQuestionIds, setDirtyBankQuestionIds] = useState<Set<string>>(() => new Set());

  const [matrixRows, setMatrixRows] = useState<MatrixCellRow[]>([
    { topicId: '', difficulty: 1, count: 2, pointsPerQuestion: 2.5 },
  ]);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [cloneModalOpen, setCloneModalOpen] = useState(false);
  const [previewShuffleSeed, setPreviewShuffleSeed] = useState(0);
  const [docImportOpen, setDocImportOpen] = useState(false);
  const [bankPickerOpen, setBankPickerOpen] = useState(false);
  const [bankSearch, setBankSearch] = useState('');
  const [bankTypeFilter, setBankTypeFilter] = useState('ALL');
  const [bankSelected, setBankSelected] = useState<Record<string, number>>({});
  const [bankImporting, setBankImporting] = useState(false);

  const [gradeInputs, setGradeInputs] = useState<Record<string, { points: string; feedback: string }>>({});

  const [hydrated, setHydrated] = useState(false);
  const draftChanges = useDraftChanges([
    title, description, selectionMode, durationMinutes, maxScore, maxAttempts, openAt, closeAt,
    supervision, strictClose, shuffleQuestions, shuffleOptions, showResultPolicy, showCorrectAnswers,
    maxViolations, autoSubmitOnLimit, accessPassword, clearAccessPassword, sections, manualDrafts, matrixRows,
  ], !isEditMode || hydrated);

  useEffect(() => {
    const data = previewQuery.data;
    // Background refetches must not replace edits in progress.
    if (!data?.quiz || draftChanges.dirty) return;
    draftChanges.markSaved();
    setHydrated(true);
    const q = data.quiz;
    setTitle(q.title);
    setDescription(q.description ?? '');
    setSelectionMode(q.selectionMode === 'MATRIX' ? 'MATRIX' : 'MANUAL');
    const qIsHomework = (q.purpose ?? '').toUpperCase() === 'HOMEWORK';
    setDurationMinutes(qIsHomework ? (q.durationMinutes ?? null) : (q.durationMinutes ?? 30));
    setMaxScore(q.maxScore);
    setMaxAttempts(qIsHomework ? (q.maxAttempts ?? null) : (q.maxAttempts ?? 1));
    setOpenAt(toDatetimeLocalValue(q.openAt));
    setCloseAt(toDatetimeLocalValue(q.closeAt));
    setSupervision({
      requireFullscreen: !!q.requireFullscreen, trackFocusLoss: !!q.trackFocusLoss,
      blockClipboard: !!q.blockClipboard, preventScreenshot: !!q.preventScreenshot,
      detectDevTools: !!q.detectDevTools, trackResizeAnomaly: !!q.trackResizeAnomaly,
    });
    setStrictClose(q.strictClose);
    setShuffleQuestions(q.shuffleQuestions);
    setShuffleOptions(q.shuffleOptions);
    setShowResultPolicy((q.showResultPolicy as 'IMMEDIATE' | 'AFTER_CLOSE' | 'NEVER') || 'IMMEDIATE');
    setShowCorrectAnswers(q.showCorrectAnswers);
    setMaxViolations(q.maxViolations);
    setAutoSubmitOnLimit(q.autoSubmitOnLimit);
    setHasExistingPassword(Boolean(q.hasPassword));
    setAccessPassword('');
    setClearAccessPassword(false);
    setRowVersion(q.rowVersion);

    if (data.draftContent) {
      const draft = data.draftContent;
      setSections(draft.sections);
      setManualDrafts(draft.drafts);
      setMatrixRows(draft.matrix);
      setDirtyBankQuestionIds(new Set(draft.dirtyIds));
      setActiveSectionId(draft.sections[0]?.id ?? '');
      return;
    }
    if (q.selectionMode === 'MATRIX') {
      setMatrixRows(readMatrix(q.matrix));
    }

    const qq = data.quizQuestions ?? [];
    if (qq.length > 0) {
      const builtSections: ExamSection[] = [];
      const secKeyToId = new Map<string, string>();
      const questionMap = new Map((data.questions ?? []).map((item) => [item.id, item]));

      const hydratedDrafts: BuilderQuestionDraft[] = qq.map((item, idx) => {
        const secTitle = item.sectionTitle?.trim() || 'Phần 1';
        const secInstr = item.sectionInstructions?.trim() || '';
        const secKey = `${secTitle}::${secInstr}`;
        let secId = secKeyToId.get(secKey);
        if (!secId) {
          secId = `sec-${builtSections.length + 1}`;
          secKeyToId.set(secKey, secId);
          builtSections.push({ id: secId, title: secTitle, instructions: secInstr });
        }

        const src = questionMap.get(item.questionId);
        const isOwned =
          !src?.createdBy ||
          src.createdBy === user?.id;
        const opts = (src?.options ?? []).map((o, oIdx) => {
          const parsedOpt = parseRichContent(o.content);
          return {
            id: o.id,
            label: o.label,
            content: parsedOpt.text,
            images: parsedOpt.images.length > 0 ? parsedOpt.images : undefined,
            isCorrect: o.isCorrect,
            position: o.position ?? oIdx + 1,
          };
        });

        const hydratedMedia = hydrateDraftContentFields(src?.content);
        return {
          localId: `hyd-${item.questionId}-${idx}`,
          sectionId: secId,
          questionBankId: item.questionId,
          sourceQuestionId: item.questionId,
          rowVersion: src?.rowVersion ?? 1,
          isFromBank: true,
          isReadOnlyBank: !isOwned,
          topicId: src?.topics?.[0]?.topicId ?? '',
          existingTopics: src?.topics,
          difficulty: src?.difficulty ?? 1,
          kind: src ? detectBuilderKind(src.type, opts, src.interactionType) : 'SINGLE',
          interactionConfig: (() => {
            const raw = src?.interactionConfig ?? src?.interactionConfigJson;
            if (!raw) return null;
            if (typeof raw === 'string') {
              try {
                return JSON.parse(raw) as InteractionConfig;
              } catch {
                return null;
              }
            }
            return raw as InteractionConfig;
          })(),
          content: hydratedMedia.content,
          imageUrl: hydratedMedia.imageUrl,
          audioUrl: hydratedMedia.audioUrl,
          existingImages: hydratedMedia.existingImages,
          existingAttachments: hydratedMedia.existingAttachments,
          options: opts,
          acceptedAnswers: parseAcceptedAnswersList(src?.acceptedAnswersJson),
          gradingRubric: parseRubricText(src?.gradingRubricJson),
          explanation: src?.explanation ?? '',
          maxPoints: item.maxPoints,
        };
      });

      const finalSections = builtSections.length > 0 ? builtSections : [{ id: 'sec-1', title: 'Phần 1', instructions: '' }];
      setSections(finalSections);
      setActiveSectionId(finalSections[0].id);
      setManualDrafts(hydratedDrafts);
      setDirtyBankQuestionIds(new Set());

      const distinctTopicIds = Array.from(new Set(hydratedDrafts.map((d) => d.topicId).filter(Boolean)));
      if (distinctTopicIds.length > 1) {
        setHasLegacyMultiTopics(true);
        setAllowPerQuestionTopic(true);
        setQuizTopicId('');
      } else {
        setHasLegacyMultiTopics(false);
        setAllowPerQuestionTopic(false);
        setQuizTopicId(distinctTopicIds[0] ?? '');
      }
    } else {
      setManualDrafts([]);
      setDirtyBankQuestionIds(new Set());
      setHasLegacyMultiTopics(false);
      setAllowPerQuestionTopic(false);
    }
  }, [previewQuery.data, user?.id, user?.sysRole]);

  const quizStatus = previewQuery.data?.quiz.status ?? 'DRAFT';
  const isHomeworkMode = (previewQuery.data?.quiz.purpose ?? '').toUpperCase() === 'HOMEWORK';
  const linkedAssignmentId = previewQuery.data?.linkedAssignmentId ?? searchParams.get('assignmentId') ?? '';
  const homeworkAttemptsQuery = useQuery({
    queryKey: ['homework-quiz-attempts', linkedAssignmentId],
    enabled: isHomeworkMode && isEditMode && Boolean(linkedAssignmentId),
    queryFn: () =>
      apiFetch<{
        studentAttempts?: Array<{
          attemptId: string;
          studentId: string;
          studentName: string;
          studentEmail: string;
          attemptNumber: number;
          status: string;
          startedAt: string;
          submittedAt?: string | null;
          finalScore?: number | null;
          maxScore: number;
          needsManualGrading: boolean;
        }>;
      }>(`/api/v1/assignments/${linkedAssignmentId}`),
  });
  const archived = classQuery.data?.status === 'ARCHIVED';
  const isLockedStructure = archived || !!previewQuery.data?.hasAttempts;

  const orderedManualDrafts = useMemo(
    () => sections.flatMap((sec) => manualDrafts.filter((d) => d.sectionId === sec.id)),
    [sections, manualDrafts],
  );

  const totalConfiguredPoints = useMemo(() => {
    if (selectionMode === 'MANUAL') {
      return orderedManualDrafts.reduce((s, r) => s + Number(r.maxPoints || 0), 0);
    }
    return matrixRows.reduce(
      (s, c) => s + Number(c.count || 0) * Number(c.pointsPerQuestion || 0),
      0,
    );
  }, [selectionMode, orderedManualDrafts, matrixRows]);

  const totalConfiguredQuestions = useMemo(() => {
    if (selectionMode === 'MANUAL') return orderedManualDrafts.length;
    return matrixRows.reduce((s, c) => s + Number(c.count || 0), 0);
  }, [selectionMode, orderedManualDrafts, matrixRows]);

  const pointsMismatch =
    Math.round((totalConfiguredPoints + Number.EPSILON) * 100) !== Math.round(maxScore * 100);

  const syncInlineQuestionsToBank = async (drafts: BuilderQuestionDraft[], validateOnly = false): Promise<BuilderQuestionDraft[]> => {
    const resolved: BuilderQuestionDraft[] = [];
    const nextDirty = new Set(dirtyBankQuestionIds);

    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i];
      const num = i + 1;

      if (d.maxPoints <= 0) {
        throw new Error(`Câu ${num}: điểm câu hỏi phải lớn hơn 0.`);
      }

      if (d.isReadOnlyBank && d.questionBankId) {
        resolved.push(d);
        continue;
      }

      const effectiveDraftTopicId = d.topicId || quizTopicId || defaultTopicId;
      if (!effectiveDraftTopicId && !(d.existingTopics && d.existingTopics.length > 0)) {
        throw new Error(`Câu ${num}: vui lòng chọn Chủ đề bài kiểm tra.`);
      }
      if (!d.content.trim()) {
        throw new Error(`Câu ${num}: vui lòng nhập nội dung câu hỏi.`);
      }

      const interactionType = builderKindToInteractionType(d.kind);
      const backendType = interactionToCoreType(interactionType);
      const isClassicChoice = d.kind === 'SINGLE' || d.kind === 'TRUE_FALSE_PRESET' || d.kind === 'MULTI';
      if (isClassicChoice) {
        if (d.options.length < 2 || d.options.some((o) => !o.content.trim() && !(o.images && o.images.length > 0))) {
          throw new Error(`Câu ${num}: vui lòng điền đầy đủ nội dung hoặc ảnh cho các phương án.`);
        }
        const correctCount = d.options.filter((o) => o.isCorrect).length;
        if (backendType === 'SINGLE' && correctCount !== 1) {
          throw new Error(`Câu ${num}: cần chọn đúng 1 đáp án đúng.`);
        }
        if (backendType === 'MULTI' && correctCount < 1) {
          throw new Error(`Câu ${num}: cần chọn ít nhất 1 đáp án đúng.`);
        }
      }

      if (d.kind === 'TRUE_FALSE_GROUP') {
        const st = (d.interactionConfig as TrueFalseGroupConfig | null)?.statements ?? [];
        if (st.length < 2 || st.some((s) => !s.text.trim())) {
          throw new Error(`Câu ${num}: câu Đúng/Sai nhiều ý cần ít nhất 2 mệnh đề có nội dung.`);
        }
      } else if (d.kind === 'MATCHING') {
        const m = d.interactionConfig as MatchingConfig | null;
        if (!m || m.leftItems.length < 2 || m.rightItems.length < 2 || m.leftItems.some((l) => !l.text.trim()) || m.rightItems.some((r) => !r.text.trim())) {
          throw new Error(`Câu ${num}: câu ghép nối cần ít nhất 2 cặp có nội dung.`);
        }
      } else if (d.kind === 'FILL_BLANK') {
        const fb = d.interactionConfig as FillBlankConfig | null;
        if (!fb || fb.blanks.length < 1 || fb.blanks.some((b) => !b.acceptedAnswers.some((a) => a.trim()))) {
          throw new Error(`Câu ${num}: mỗi chỗ trống cần ít nhất 1 đáp án chấp nhận.`);
        }
      } else if (d.kind === 'ORDERING') {
        const ord = d.interactionConfig as OrderingConfig | null;
        if (!ord || ord.items.length < 3 || ord.items.some((x) => !x.text.trim())) {
          throw new Error(`Câu ${num}: câu sắp xếp cần ít nhất 3 bước có nội dung.`);
        }
      }

      const cleanedAccepted = d.acceptedAnswers.map((s) => s.trim()).filter(Boolean);
      if (d.kind === 'SHORT' && cleanedAccepted.length === 0 && !d.gradingRubric.trim()) {
        throw new Error(`Câu ${num}: câu tự luận ngắn cần đáp án chấp nhận hoặc tiêu chí chấm điểm.`);
      }

      let finalInteractionCfg: InteractionConfig | null = d.interactionConfig ?? null;
      if (d.kind === 'ESSAY' || d.kind === 'FILE') {
        const base = (finalInteractionCfg as EssayUploadConfig | null) ?? createDefaultEssayUploadConfig(d.kind === 'FILE' ? 'FILE_UPLOAD' : 'ESSAY');
        finalInteractionCfg = { ...base, gradingRubric: d.gradingRubric.trim() || base.gradingRubric || null };
      }

      const questionBody = {
        subjectId: effectiveSubjectId,
        classId: effectiveClassId || undefined,
        type: backendType,
        interactionType,
        interactionConfig: finalInteractionCfg,
        explanation: d.explanation.trim() || null,
        content: serializeDraftContentFields(d).trim(),
        difficulty: d.difficulty || 1,
        options: isClassicChoice
          ? reindexDraftOptions(d.options).map((o) => ({
              label: o.label,
              content: serializeRichContent(o.content.trim(), o.images ?? []),
              isCorrect: Boolean(o.isCorrect),
              position: o.position,
            }))
          : null,
        acceptedAnswers: d.kind === 'SHORT' ? cleanedAccepted : null,
        gradingRubric:
          (d.kind === 'SHORT' || d.kind === 'ESSAY' || d.kind === 'FILE') && d.gradingRubric.trim()
            ? { criteria: d.gradingRubric.trim() }
            : null,
        topics:
          d.existingTopics && d.existingTopics.length > 1
            ? d.existingTopics
            : [{ topicId: effectiveDraftTopicId || d.existingTopics![0].topicId, weight: 1.0 }],
      };

      if (validateOnly) continue;
      if (!d.questionBankId) {
        try {
          const created = await apiFetch<{ id: string; rowVersion?: number }>('/api/v1/questions', {
            method: 'POST',
            body: JSON.stringify({ ...questionBody, visibility: 'PRIVATE' }),
          });
          resolved.push({
            ...d,
            questionBankId: created.id,
            sourceQuestionId: created.id,
            rowVersion: created.rowVersion ?? 1,
          });
        } catch (err) {
          throw new Error(`Câu ${num}: ${isApiError(err) ? err.message : 'Không thể tạo câu hỏi.'}`);
        }
      } else if (nextDirty.has(d.localId)) {
        try {
          const updated = await apiFetch<{ id: string; rowVersion: number }>(
            `/api/v1/questions/${d.questionBankId}`,
            {
              method: 'PATCH',
              body: JSON.stringify({ ...questionBody, rowVersion: d.rowVersion ?? 1 }),
            },
          );
          nextDirty.delete(d.localId);
          resolved.push({
            ...d,
            rowVersion: updated.rowVersion,
          });
        } catch (err) {
          throw new Error(`Câu ${num}: ${isApiError(err) ? err.message : 'Không thể cập nhật câu hỏi.'}`);
        }
      } else {
        resolved.push(d);
      }
    }

    if (validateOnly) return drafts;
    setManualDrafts(resolved);
    setDirtyBankQuestionIds(nextDirty);
    return resolved;
  };

  const saveQuiz = async (publishing = false) => {
    const draft = quizStatus === 'DRAFT' && !publishing;
    if (!title.trim()) throw new Error(isHomeworkMode ? 'Vui lòng nhập tiêu đề bài tập.' : 'Vui lòng nhập tiêu đề bài kiểm tra.');
    if (!isHomeworkMode && (Boolean(accessPassword.trim()) || (hasExistingPassword && !clearAccessPassword)) && !openAt) {
      throw new Error('Đề thi có mật khẩu bắt buộc phải cấu hình thời gian mở đề.');
    }
    if (!draft && pointsMismatch) throw new Error('Tổng điểm phải khớp với thang điểm tối đa.');
    const manual = selectionMode === 'MANUAL';
    let unfinished = !manual && (!matrixRows.length ||
      matrixRows.some(m => !m.topicId || m.count <= 0 || m.pointsPerQuestion <= 0));
    if (!draft && unfinished) throw new Error('Vui lòng hoàn thiện chủ đề, số câu và điểm của từng ô ma trận.');
    if (!draft && manual && !orderedManualDrafts.length) throw new Error('Hãy thêm ít nhất một câu hỏi.');

    let resolvedDrafts = orderedManualDrafts;
    if (manual && !isLockedStructure) {
      // Validate the whole set before writing any question to the bank.
      try {
        await syncInlineQuestionsToBank(orderedManualDrafts, true);
      } catch (error) {
        if (!draft) throw error;
        unfinished = true;
      }
      if (!unfinished) resolvedDrafts = await syncInlineQuestionsToBank(orderedManualDrafts);
    }

    const sectionMap = new Map(sections.map((s) => [s.id, s]));

    const payloadBase = {
      ...supervision,
      draftContent: unfinished ? {
        sections, drafts: manualDrafts, dirtyIds: Array.from(dirtyBankQuestionIds), matrix: matrixRows,
      } : null,
      title: title.trim(),
      description: description.trim() || null,
      selectionMode,
      questions:
        selectionMode === 'MANUAL' && !unfinished
          ? resolvedDrafts.map((d, i) => {
              const sec = sectionMap.get(d.sectionId);
              return {
                questionId: d.questionBankId!,
                position: i + 1,
                maxPoints: Number(d.maxPoints),
                sectionTitle: sec?.title?.trim() || null,
                sectionInstructions: sec?.instructions?.trim() || null,
              };
            })
          : null,
      matrix:
        selectionMode === 'MATRIX' && !unfinished
          ? matrixRows.map((m) => ({
              topicId: m.topicId,
              difficulty: Number(m.difficulty),
              count: Number(m.count),
              pointsPerQuestion: Number(m.pointsPerQuestion),
            }))
          : null,
      maxScore: Number(maxScore),
      durationMinutes: isHomeworkMode
        ? (durationMinutes && durationMinutes > 0 ? Number(durationMinutes) : null)
        : Number(durationMinutes ?? 30),
      maxAttempts: isHomeworkMode
        ? (maxAttempts && maxAttempts > 0 ? Number(maxAttempts) : null)
        : Number(maxAttempts ?? 1),
      openAt: isHomeworkMode ? null : (openAt ? vietnamInputToIso(openAt) : null),
      closeAt: closeAt ? vietnamInputToIso(closeAt) : null,
      strictClose: isHomeworkMode ? Boolean(closeAt) : strictClose,
      shuffleQuestions,
      shuffleOptions,
      showResultPolicy: isHomeworkMode ? 'IMMEDIATE' : showResultPolicy,
      showCorrectAnswers,
      showAnswersAfterSubmit: showCorrectAnswers,
      maxViolations: Number(maxViolations),
      autoSubmitOnLimit: isHomeworkMode ? false : autoSubmitOnLimit,
      accessPassword: isHomeworkMode ? null : (accessPassword.trim() || null),
      clearAccessPassword: isHomeworkMode ? true : clearAccessPassword,
      ...(isHomeworkMode
        ? {
            requireFullscreen: false,
            trackFocusLoss: false,
            blockClipboard: false,
            detectDevTools: false,
            trackResizeAnomaly: false,
            preventScreenshot: false,
          }
        : {}),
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
    const original = previewQuery.data;
    const cells = readMatrix(original?.quiz.matrix);
    const unchanged =
      selectionMode === original?.quiz.selectionMode &&
      (selectionMode === 'MANUAL'
        ? original.quizQuestions.length === resolvedDrafts.length &&
          original.quizQuestions.every((item, i) => {
            const d = resolvedDrafts[i];
            const sec = sectionMap.get(d.sectionId);
            return (
              item.questionId === d.questionBankId &&
              item.maxPoints === d.maxPoints &&
              (item.sectionTitle ?? 'Phần 1') === (sec?.title?.trim() || 'Phần 1') &&
              (item.sectionInstructions ?? '') === (sec?.instructions?.trim() || '')
            );
          })
        : cells.length === matrixRows.length &&
          cells.every(
            (cell, i) =>
              cell.topicId === matrixRows[i].topicId &&
              cell.difficulty === matrixRows[i].difficulty &&
              cell.count === matrixRows[i].count &&
              cell.pointsPerQuestion === matrixRows[i].pointsPerQuestion,
          ));

    if (isLockedStructure || (unchanged && !original?.draftContent)) {
      delete patchPayload.questions;
      delete patchPayload.matrix;
    }

    const saved = await apiFetch<{ id: string; rowVersion: number }>(`/api/v1/quizzes/${quizId}`, {
      method: 'PATCH',
      body: JSON.stringify(patchPayload),
    });
    setRowVersion(saved.rowVersion);
    return saved;
  };

  const saveMut = useMutation({
    onMutate: draftChanges.capture,
    mutationFn: () => saveQuiz(),
    onSuccess: (res, _variables, snapshot) => {
      draftChanges.markSaved(snapshot);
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
        void qc.invalidateQueries({ queryKey: ['assignments', effectiveClassId] });
        void qc.invalidateQueries({ queryKey: ['questions', effectiveSubjectId] });
      }
    },
    onError: (e) => {
      if (isApiError(e) && e.statusCode === 409) {
        pushToast({ tone: 'warning', title: saveError(e) });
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
    onMutate: draftChanges.capture,
    mutationFn: async () => {
      const saved = await saveQuiz(true);
      const targetId = quizId || saved?.id;
      if (!targetId) throw new Error('Không xác định được mã đề thi.');
      await apiFetch(`/api/v1/quizzes/${targetId}/publish`, { method: 'POST' });
      return targetId;
    },
    onSuccess: (targetId, _variables, snapshot) => {
      draftChanges.markSaved(snapshot);
      pushToast({ tone: 'success', title: isHomeworkMode ? 'Đã giao bài tập cho học sinh' : 'Đã xuất bản bài kiểm tra' });
      if (!isEditMode) {
        navigate(`/quizzes/${targetId}/manage?classId=${effectiveClassId}&subjectId=${effectiveSubjectId}`, {
          replace: true,
        });
      } else {
        void qc.invalidateQueries({ queryKey: ['quiz-preview', quizId] });
        void qc.invalidateQueries({ queryKey: ['quizzes', effectiveClassId] });
        void qc.invalidateQueries({ queryKey: ['assignments', effectiveClassId] });
        if (linkedAssignmentId) {
          void qc.invalidateQueries({ queryKey: ['homework-quiz-attempts', linkedAssignmentId] });
        }
      }
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Chưa thể xuất bản đề',
        description: saveError(e),
      }),
  });

  const [closeOpen, setCloseOpen] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const revokeMut = useMutation({
    mutationFn: () => apiFetch(`/api/v1/quizzes/${quizId}/revoke`, { method: 'POST' }),
    onSuccess: () => {
      setRevokeOpen(false);
      setHydrated(false);
      pushToast({
        tone: 'success',
        title: isHomeworkMode ? 'Đã thu hồi bài tập về trạng thái Nháp' : 'Đã thu hồi đề thi về trạng thái Nháp',
        description: 'Bạn có thể chỉnh sửa và xuất bản lại khi hoàn tất.',
      });
      void qc.invalidateQueries({ queryKey: ['quiz-preview', quizId] });
      void qc.invalidateQueries({ queryKey: ['quizzes', effectiveClassId] });
      void qc.invalidateQueries({ queryKey: ['assignments', effectiveClassId] });
      void qc.invalidateQueries({ queryKey: ['teacher-exams'] });
    },
    onError: (e) => {
      setRevokeOpen(false);
      pushToast({
        tone: 'error',
        title: isHomeworkMode ? 'Không thể thu hồi bài tập' : 'Không thể thu hồi đề thi',
        description: isApiError(e) ? e.message : '',
      });
    },
  });

  const closeMut = useMutation({
    mutationFn: () => apiFetch(`/api/v1/quizzes/${quizId}/close`, { method: 'POST' }),
    onSuccess: () => {
      setCloseOpen(false);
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

  const defaultTopicId = topicsQuery.data?.[0]?.id ?? '';
  const activeQuizTopicId = quizTopicId || (!hasLegacyMultiTopics ? defaultTopicId : '');
  const activeTopicName = (topicsQuery.data ?? []).find((t) => t.id === activeQuizTopicId)?.name;

  useEffect(() => {
    if (!isEditMode && !quizTopicId && defaultTopicId) {
      setQuizTopicId(defaultTopicId);
    }
  }, [isEditMode, quizTopicId, defaultTopicId]);

  const handleQuizTopicChange = (nextTopicId: string) => {
    setQuizTopicId(nextTopicId);
    if (!nextTopicId || hasLegacyMultiTopics || allowPerQuestionTopic) return;
    // Sync inline/new questions with the shared quiz topic; keep Question Bank source metadata intact.
    setManualDrafts((prev) =>
      prev.map((d) => (d.isFromBank ? d : { ...d, topicId: nextTopicId })),
    );
  };

  const activeSection = sections.find((s) => s.id === activeSectionId) ?? sections[0];
  const activeSectionDrafts = manualDrafts.filter((d) => d.sectionId === activeSection?.id);

  const addInlineQuestion = (kind: BuilderQuestionKind) => {
    const draft = createDefaultDraft(kind, activeSection.id, activeQuizTopicId || defaultTopicId);
    setManualDrafts((prev) => [...prev, draft]);
  };

  const updateDraft = (localId: string, updated: BuilderQuestionDraft) => {
    setManualDrafts((prev) => prev.map((item) => (item.localId === localId ? updated : item)));
    if (updated.questionBankId && !updated.isReadOnlyBank) {
      setDirtyBankQuestionIds((prev) => new Set(prev).add(localId));
    }
  };

  const moveDraftInSection = (localId: string, dir: -1 | 1) => {
    const activeSecId = activeSection?.id;
    if (!activeSecId) return;
    setManualDrafts((prev) => {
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
    const idx = manualDrafts.findIndex((d) => d.localId === localId);
    if (idx < 0) return;
    const src = manualDrafts[idx];
    const copy: BuilderQuestionDraft = {
      ...src,
      localId: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      // Independent inline copy so QuizQuestion composite PK (quiz_id, question_id) never collides
      questionBankId: undefined,
      sourceQuestionId: undefined,
      rowVersion: undefined,
      isFromBank: false,
      isReadOnlyBank: false,
      topicId: src.topicId || activeQuizTopicId || defaultTopicId,
      options: src.options.map((o) => ({ ...o, id: undefined })),
      acceptedAnswers: [...src.acceptedAnswers],
    };
    setManualDrafts((prev) => [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)]);
  };

  const deleteDraft = (localId: string) => {
    setManualDrafts((prev) => prev.filter((d) => d.localId !== localId));
  };

  const insertSingleBankItem = async (item: QuestionBankItem, pts = 1) => {
    if (manualDrafts.some((d) => d.questionBankId === item.id)) {
      pushToast({ tone: 'info', title: 'Câu hỏi này đã có trong đề thi.' });
      return;
    }
    const isOwned = !item.createdBy || item.createdBy === user?.id;
    let detail: EditableBankDetail | null = null;
    if (isOwned) {
      try {
        detail = await apiFetch<EditableBankDetail>(`/api/v1/questions/${item.id}`);
      } catch {
        detail = null;
      }
    }
    const opts = (detail?.options ?? []).map((o, idx) => {
      const parsedOpt = parseRichContent(o.content);
      return {
        id: o.id,
        label: o.label,
        content: parsedOpt.text,
        images: parsedOpt.images.length > 0 ? parsedOpt.images : undefined,
        isCorrect: o.isCorrect,
        position: o.position ?? idx + 1,
      };
    });
    const hydratedMedia = hydrateDraftContentFields(detail?.content ?? item.content);
    const draft: BuilderQuestionDraft = {
      localId: `bank-${item.id}-${Date.now()}`,
      sectionId: activeSection.id,
      questionBankId: item.id,
      sourceQuestionId: item.id,
      rowVersion: detail?.rowVersion ?? item.rowVersion ?? 1,
      isFromBank: true,
      isReadOnlyBank: !isOwned,
      topicId: detail?.topics?.[0]?.topicId ?? (activeQuizTopicId || defaultTopicId),
      existingTopics: detail?.topics,
      difficulty: detail?.difficulty ?? item.difficulty ?? 1,
      kind: detectBuilderKind(detail?.type ?? item.type, opts, detail?.interactionType ?? item.interactionType),
      interactionConfig: ((detail?.interactionConfig ?? item.interactionConfig) as InteractionConfig | null | undefined) ?? null,
      content: hydratedMedia.content,
      imageUrl: hydratedMedia.imageUrl,
      audioUrl: hydratedMedia.audioUrl,
      existingImages: hydratedMedia.existingImages,
      existingAttachments: hydratedMedia.existingAttachments,
      options: opts,
      acceptedAnswers: parseAcceptedAnswersList(detail?.acceptedAnswers),
      gradingRubric: parseRubricText(detail?.gradingRubric),
      explanation: detail?.explanation ?? '',
      maxPoints: pts,
    };
    setManualDrafts((prev) => [...prev, draft]);
  };

  const importSelectedFromBank = async () => {
    const entries = Object.entries(bankSelected);
    if (entries.length === 0) return;
    setBankImporting(true);
    try {
      for (const [id, pts] of entries) {
        const found = (questionsQuery.data ?? []).find((q) => q.id === id);
        if (found) {
          await insertSingleBankItem(found, pts);
        }
      }
      setBankSelected({});
      setBankPickerOpen(false);
    } finally {
      setBankImporting(false);
    }
  };

  const activeBankQuestions = useMemo(
    () => (questionsQuery.data ?? []).filter((q) => q.status === 'ACTIVE'),
    [questionsQuery.data],
  );

  const filteredModalBankQuestions = useMemo(
    () =>
      activeBankQuestions.filter((q) => {
        if (bankTypeFilter !== 'ALL' && q.type !== bankTypeFilter) return false;
        if (bankSearch.trim() && !q.content.toLowerCase().includes(bankSearch.trim().toLowerCase())) {
          return false;
        }
        return true;
      }),
    [activeBankQuestions, bankTypeFilter, bankSearch],
  );

  const isDraftEditable = !isEditMode || quizStatus === 'DRAFT';
  const willHavePassword = Boolean(accessPassword.trim()) || (hasExistingPassword && !clearAccessPassword);
  const missingOpenAtForPassword = willHavePassword && !openAt;

  if (isEditMode && previewQuery.isLoading) {
    return <Skeleton className="h-64 w-full" />;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-12">
      {/* Sticky Top Action Bar */}
      <div className="builder-bar sticky top-14 z-20">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              to={isHomeworkMode && effectiveClassId ? `/classes/${effectiveClassId}?tab=assignments` : backNav.to}
              onClick={isHomeworkMode ? undefined : backNav.onClick}
              aria-label="Quay lại lớp học"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-indigo-600 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-300"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </Link>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-xl">
                  {isHomeworkMode
                    ? (isEditMode && previewQuery.data?.quiz.title
                        ? `Soạn bài tập câu hỏi: ${previewQuery.data.quiz.title}`
                        : 'Soạn bài tập câu hỏi')
                    : (isEditMode ? previewQuery.data?.quiz.title ?? 'Soạn đề kiểm tra' : 'Soạn đề kiểm tra')}
                </h1>
                {draftChanges.dirty && <span role="status" className="draft-note">Chưa lưu</span>}
                {isEditMode && (
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      quizStatus === 'PUBLISHED'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : quizStatus === 'CLOSED'
                          ? 'border-slate-200 bg-slate-100 text-slate-600'
                          : 'border-amber-200 bg-amber-50 text-amber-700'
                    }`}
                  >
                    {formatStatusLabel(quizStatus)}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {classQuery.data?.name ?? (isHomeworkMode ? 'Soạn bài tập về nhà' : 'Thiết lập đề kiểm tra')} •{' '}
                  {isHomeworkMode ? 'Soạn bài tập câu hỏi' : (selectionMode === 'MATRIX' ? 'Ma trận ngẫu nhiên' : `${sections.length} phần thi`)}
                </p>
                {classQuery.data?.subjectName && (
                  <span className="inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                    Môn: {classQuery.data.subjectName}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={effectiveClassId ? `/classes/${effectiveClassId}?tab=${isHomeworkMode ? 'assignments' : 'quizzes'}` : '/classes'}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-200"
            >
              {isHomeworkMode ? `Quay lại lớp ${classQuery.data?.name ?? ''}`.trim() : 'Danh sách đề'}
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
              {isHomeworkMode ? 'Xem trước bài tập' : 'Xem trước đề'}
            </Button>

            {!isHomeworkMode && isEditMode && effectiveClassId && (
              <Link
                to={`/classes/${effectiveClassId}/dashboard?tab=violations&quizId=${quizId}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <ShieldAlert className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                Nhật ký vi phạm
              </Link>
            )}

            {!isHomeworkMode && isEditMode && quizId && activePanel !== 'grading' && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setCloneModalOpen(true)}
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Nhân bản sang lớp khác
              </Button>
            )}

            {activePanel !== 'grading' && isDraftEditable && (
              <Button
                size="sm"
                variant="secondary"
                disabled={archived || publishMut.isPending || !title.trim() || (!isHomeworkMode && missingOpenAtForPassword)}
                loading={saveMut.isPending}
                onClick={() => saveMut.mutate()}
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                {isEditMode ? (isHomeworkMode ? 'Lưu thay đổi bài tập' : 'Lưu thay đổi đề thi') : 'Lưu nháp'}
              </Button>
            )}

            {isDraftEditable && activePanel !== 'grading' && (
              <Button
                size="sm"
                variant="primary"
                disabled={archived || saveMut.isPending || (!isHomeworkMode && missingOpenAtForPassword)}
                onClick={() => { setPublishTried(true); publishMut.mutate(); }}
                loading={publishMut.isPending}
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {isHomeworkMode ? 'Giao bài (Xuất bản)' : 'Xuất bản ngay'}
              </Button>
            )}

            {isEditMode && !isDraftEditable && activePanel !== 'grading' && (
              <Button
                size="sm"
                variant="primary"
                disabled={archived}
                loading={revokeMut.isPending}
                onClick={() => setRevokeOpen(true)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Thu hồi về nháp để sửa
              </Button>
            )}

            {!isHomeworkMode && isEditMode && quizStatus === 'PUBLISHED' && (
              <Button size="sm" disabled={archived} variant="danger" onClick={() => setCloseOpen(true)} loading={closeMut.isPending}>
                Đóng bài kiểm tra sớm
              </Button>
            )}
          </div>
        </div>
      </div>

      {isApiError(publishMut.error) && publishMut.error.statusCode === 422 ? (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
          {publishMut.error.message}
        </p>
      ) : (
        previewQuery.data?.warning && (
          <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
            {formatUserFriendlyError(null, previewQuery.data.warning, undefined, 'Hãy kiểm tra số câu hỏi khả dụng của đề.')}
          </p>
        )
      )}

      {isEditMode && (
        <div className="inline-flex rounded-full border border-slate-200/80 bg-white p-1.5 shadow-2xs">
          <button
            type="button"
            onClick={() => {
              const next = new URLSearchParams(searchParams);
              next.delete('panel');
              setSearchParams(next, { replace: true });
            }}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold transition-all ${
              activePanel === 'config'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            Cấu hình &amp; Câu hỏi
          </button>
          <button
            type="button"
            onClick={() => {
              const next = new URLSearchParams(searchParams);
              next.set('panel', 'grading');
              setSearchParams(next, { replace: true });
            }}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold transition-all ${
              activePanel === 'grading'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            Bài nộp &amp; Chấm điểm
          </button>
        </div>
      )}

      <fieldset className="min-w-0" disabled={archived || (activePanel !== 'grading' && !isDraftEditable)}>
        {activePanel === 'grading' && isEditMode && quizId ? (
          <div className="space-y-6">
            <QuizSubmissionsPanel quizId={quizId} readOnly={archived} />
            {(manualQueueQuery.data?.length ?? 0) > 0 && (
              <details className="rounded-xl border border-[#E2E8F0] bg-white p-4 dark:border-[#242B35] dark:bg-[#131A24]">
                <summary className="cursor-pointer text-sm font-semibold text-[#0F172A] dark:text-slate-100">
                  Hàng đợi chấm nhanh câu tự luận ({manualQueueQuery.data?.length ?? 0} câu chờ chấm)
                </summary>
                <div className="mt-4">
                  <ManualGradingPanel
                    classId={effectiveClassId}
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
                </div>
              </details>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {isEditMode && !isDraftEditable && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200/80 bg-indigo-50/80 p-4 text-sm text-indigo-950 dark:border-indigo-500/30 dark:bg-[#192332] dark:text-indigo-100">
                  <div className="flex items-start gap-3">
                    <Lock className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                    <div>
                      <p className="font-semibold">
                        {isHomeworkMode ? 'Bài tập' : 'Đề thi'} đang ở trạng thái {formatStatusLabel(quizStatus)} (chỉ đọc)
                      </p>
                      <p className="text-xs text-indigo-800 dark:text-indigo-200/80">
                        {isHomeworkMode
                          ? 'Cần thu hồi bài tập về trạng thái Nháp trước khi chỉnh sửa nội dung câu hỏi hoặc cấu hình.'
                          : (
                            <>
                              Cần thu hồi đề thi về trạng thái Nháp trước khi chỉnh sửa nội dung, cấu hình hoặc mật khẩu.
                              {' '}Trạng thái mật khẩu: <strong>{hasExistingPassword ? 'Đang đặt mật khẩu' : 'Không có mật khẩu'}</strong>.
                            </>
                          )}
                      </p>
                    </div>
                  </div>
                </div>

                {isHomeworkMode && (
                  <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs dark:border-[#242B35] dark:bg-[#131A24]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                        Bài làm học sinh ({homeworkAttemptsQuery.data?.studentAttempts?.length ?? 0})
                      </h2>
                    </div>
                    {(homeworkAttemptsQuery.data?.studentAttempts?.length ?? 0) === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">Chưa có học sinh nào làm bài tập này.</p>
                    ) : (
                      <div className="space-y-2">
                        {homeworkAttemptsQuery.data?.studentAttempts?.map((st) => (
                          <div
                            key={st.attemptId}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-3 text-sm dark:border-[#282E36] dark:bg-[#151C27]"
                          >
                            <div>
                              <p className="font-semibold text-slate-900 dark:text-slate-100">
                                {st.studentName} <span className="text-xs font-normal text-slate-500">({st.studentEmail})</span>
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                Lượt #{st.attemptNumber} • {formatStatusLabel(st.status)}
                                {st.submittedAt ? ` • Nộp lúc ${formatDateTimeVi(st.submittedAt)}` : ''}
                              </p>
                            </div>
                            <span className="font-mono-num text-sm font-bold text-indigo-700 dark:text-indigo-300">
                              {st.finalScore !== null && st.finalScore !== undefined
                                ? `${formatScore(st.finalScore)} / ${formatScore(st.maxScore)}`
                                : 'Đang làm / Chờ chấm'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}
            {isLockedStructure && (
              <div className="flex items-start gap-3 rounded-2xl border border-amber-200/80 bg-amber-50 p-4 text-sm text-amber-900">
                <Lock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
                <div>
                  <p className="font-semibold">{archived ? 'Lớp đã lưu trữ' : 'Đề đã có lượt làm bài'}</p>
                  <p className="text-xs text-amber-800">
                    Cấu trúc, trộn đề và giám sát được giữ nguyên để bảo toàn câu hỏi và điểm của các lượt thi.
                  </p>
                </div>
              </div>
            )}

            {/* Section 1: General Info */}
            <section className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] dark:border-[#242B35] dark:bg-[#131A24]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-[#202733]">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
                    1
                  </span>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Thông tin chung
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <span className="font-mono-num">
                    <strong className="text-slate-900 dark:text-slate-100">
                      {durationMinutes ? `${durationMinutes} phút` : 'Không giới hạn giờ'}
                    </strong> ·{' '}
                    <strong className="text-slate-900 dark:text-slate-100">{totalConfiguredQuestions} câu</strong> ·{' '}
                    <strong className={pointsMismatch && publishTried ? 'text-rose-600 dark:text-rose-400' : 'text-indigo-700 dark:text-indigo-300'}>
                      {formatScore(totalConfiguredPoints)} / {formatScore(maxScore)} điểm
                    </strong>
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      quizStatus === 'PUBLISHED'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-700/60 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : quizStatus === 'CLOSED'
                          ? 'border-slate-200 bg-slate-100 text-slate-600 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-300'
                          : 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-300'
                    }`}
                  >
                    {formatStatusLabel(quizStatus)}
                  </span>
                </div>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <Input
                  label={isHomeworkMode ? 'Tiêu đề bài tập' : 'Tiêu đề bài kiểm tra'}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={isHomeworkMode ? 'Bài tập về nhà Chương 1…' : 'Kiểm tra giữa kỳ Chương 1…'}
                  required
                />
                <Textarea
                  label="Hướng dẫn làm bài"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={1}
                  placeholder="Đọc kỹ câu hỏi trước khi chọn đáp án…"
                />
              </div>

              {selectionMode === 'MANUAL' && (
                <div className="space-y-1.5 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3.5 dark:border-indigo-500/25 dark:bg-indigo-950/20">
                  <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
                    <label htmlFor="quiz-shared-topic" className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      Chủ đề bài kiểm tra
                    </label>
                    {activeTopicName && !hasLegacyMultiTopics && (
                      <span className="inline-flex items-center rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                        Đang áp dụng: {activeTopicName}
                      </span>
                    )}
                  </div>
                  <select
                    id="quiz-shared-topic"
                    aria-label="Chủ đề bài kiểm tra"
                    disabled={isLockedStructure}
                    value={activeQuizTopicId}
                    onChange={(e) => handleQuizTopicChange(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-60 dark:border-[#282E36] dark:bg-[#121822] dark:text-slate-100"
                  >
                    <option value="">
                      {hasLegacyMultiTopics ? '-- Chọn chủ đề cho câu hỏi thêm mới (giữ nguyên câu cũ) --' : '-- Chọn chủ đề bài kiểm tra --'}
                    </option>
                    {(topicsQuery.data ?? []).map((t) => (
                      <option key={t.id} value={t.id}>
                        {'— '.repeat(Math.max(0, (t.depth ?? 1) - 1))}
                        {t.name}
                      </option>
                    ))}
                  </select>
                  {hasLegacyMultiTopics ? (
                    <p role="status" className="text-xs text-amber-800 dark:text-amber-300">
                      Đề kiểm tra này đang có nhiều chủ đề ở các câu hỏi cũ. Chủ đề cũ của từng câu được giữ nguyên; chủ đề chọn ở đây chỉ áp dụng cho câu hỏi thêm mới.
                    </p>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Chủ đề này được áp dụng cho các câu hỏi trong bài kiểm tra.
                    </p>
                  )}
                  <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      disabled={isLockedStructure}
                      checked={allowPerQuestionTopic}
                      onChange={(e) => setAllowPerQuestionTopic(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 accent-indigo-600"
                    />
                    <span>Cho phép chọn chủ đề riêng cho từng câu</span>
                  </label>
                </div>
              )}

              {isHomeworkMode ? (
                <>
                  <div className="grid gap-4 sm:grid-cols-4">
                    <Input
                      label="Thời lượng (phút)"
                      type="number"
                      min={1}
                      placeholder="Không giới hạn"
                      disabled={isLockedStructure}
                      value={durationMinutes ?? ''}
                      onChange={(e) => setDurationMinutes(e.target.value === '' ? null : Number(e.target.value))}
                    />
                    <Input
                      label="Thang điểm tối đa"
                      type="number"
                      step="0.5"
                      min={1}
                      disabled={isLockedStructure}
                      value={maxScore}
                      onChange={(e) => setMaxScore(Number(e.target.value))}
                    />
                    <Input
                      label="Số lượt làm tối đa"
                      type="number"
                      min={1}
                      placeholder="Không giới hạn"
                      disabled={isLockedStructure}
                      value={maxAttempts ?? ''}
                      onChange={(e) => setMaxAttempts(e.target.value === '' ? null : Number(e.target.value))}
                    />
                    <Input
                      label="Hạn nộp (tùy chọn)"
                      type="datetime-local"
                      value={closeAt}
                      onChange={(e) => setCloseAt(e.target.value)}
                    />
                  </div>
                  <label className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5 text-sm text-slate-900 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100">
                    <input
                      type="checkbox"
                      checked={showCorrectAnswers}
                      onChange={(e) => setShowCorrectAnswers(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-indigo-600"
                    />
                    <span>
                      <strong className="block font-medium">Hiện đáp án &amp; giải thích sau khi nộp</strong>
                      <span className="text-xs text-slate-500 dark:text-slate-400">Học sinh tự xem lại đáp án đúng và lời giải thích ngay sau khi nộp bài tập.</span>
                    </span>
                  </label>
                </>
              ) : (
                <>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Input
                      label="Thời lượng (phút)"
                      type="number"
                      min={1}
                      disabled={isLockedStructure}
                      value={durationMinutes ?? 30}
                      onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    />
                    <Input
                      label="Thang điểm tối đa"
                      type="number"
                      step="0.5"
                      min={1}
                      disabled={isLockedStructure}
                      value={maxScore}
                      onChange={(e) => setMaxScore(Number(e.target.value))}
                    />
                    <Input
                      label="Số lượt thi tối đa"
                      type="number"
                      min={1}
                      disabled={isLockedStructure}
                      value={maxAttempts ?? 1}
                      onChange={(e) => setMaxAttempts(Number(e.target.value))}
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="quiz-result-policy" className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        Chính sách hiển thị kết quả
                      </label>
                      <select
                        id="quiz-result-policy"
                        value={showResultPolicy}
                        onChange={(e) =>
                          setShowResultPolicy(e.target.value as 'IMMEDIATE' | 'AFTER_CLOSE' | 'NEVER')
                        }
                        className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#121822] dark:text-slate-100"
                      >
                        <option value="IMMEDIATE">Xem ngay sau khi nộp</option>
                        <option value="AFTER_CLOSE">Xem sau khi đóng đề</option>
                        <option value="NEVER">Không công bố điểm và đáp án</option>
                      </select>
                    </div>

                    <label className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5 text-sm text-slate-900 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={showCorrectAnswers}
                        onChange={(e) => setShowCorrectAnswers(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-indigo-600"
                      />
                      <span>
                        <strong className="block font-medium">Cho xem đáp án đúng &amp; giải thích</strong>
                        <span className="text-xs text-slate-500 dark:text-slate-400">Áp dụng theo chính sách hiển thị kết quả.</span>
                      </span>
                    </label>
                  </div>
                </>
              )}
            </section>

            {!isHomeworkMode && (
            <section className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] dark:border-[#242B35] dark:bg-[#131A24]">
              <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4 dark:border-[#202733]">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
                  2
                </span>
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Lịch mở &amp; Mật khẩu truy cập
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Thiết lập khung giờ mở/đóng đề và mật khẩu bảo vệ phòng thi nếu cần.
                  </p>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <VietnamDateTimePicker
                  label="Thời gian mở đề (tùy chọn)"
                  value={openAt}
                  onChange={setOpenAt}
                  disabled={archived}
                />
                <VietnamDateTimePicker
                  label="Thời gian đóng đề (tùy chọn)"
                  value={closeAt}
                  onChange={setCloseAt}
                  disabled={archived}
                />
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5 text-sm text-slate-900 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={strictClose} disabled={!closeAt}
                  onChange={(e) => setStrictClose(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-indigo-600"
                />
                <span>
                  <strong className="block font-medium">Tự động thu bài khi đến giờ đóng đề</strong>
                  <span className="text-xs text-slate-500 dark:text-slate-400">Bài luôn tự nộp khi hết thời lượng. {closeAt
                    ? 'Nếu bật, bài được thu khi đến giờ đóng dù còn thời gian. Nếu tắt, học sinh đã bắt đầu được làm đủ thời lượng.'
                    : 'Đặt giờ đóng đề để có thể thu bài sớm hơn.'}</span>
                </span>
              </label>

              {/* Password Access Control */}
              <div className="space-y-2.5 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 dark:border-[#282E36] dark:bg-[#151C27]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="quiz-access-password"
                    className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100"
                  >
                    <KeyRound className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                    Mật khẩu truy cập đề thi
                  </label>
                  <div className="flex items-center gap-2">
                    {hasExistingPassword && !clearAccessPassword && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        Đang đặt mật khẩu
                      </span>
                    )}
                    {hasExistingPassword && !clearAccessPassword && isDraftEditable && !archived && (
                      <button
                        type="button"
                        onClick={() => {
                          setClearAccessPassword(true);
                          setAccessPassword('');
                        }}
                        className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 dark:border-rose-500/30 dark:bg-[#131A24] dark:text-rose-400"
                      >
                        Gỡ mật khẩu
                      </button>
                    )}
                    {clearAccessPassword && (
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Sẽ gỡ mật khẩu khi lưu
                      </span>
                    )}
                  </div>
                </div>

                <div className="relative">
                  <input
                    id="quiz-access-password"
                    type={showAccessPassword ? 'text' : 'password'}
                    value={accessPassword}
                    disabled={archived || !isDraftEditable}
                    onChange={(e) => {
                      setAccessPassword(e.target.value);
                      if (clearAccessPassword && e.target.value.trim()) {
                        setClearAccessPassword(false);
                      }
                    }}
                    placeholder={
                      hasExistingPassword && !clearAccessPassword
                        ? 'Nhập mật khẩu mới nếu muốn thay đổi (để trống để giữ nguyên)…'
                        : 'Để trống nếu không đặt mật khẩu…'
                    }
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-3.5 pr-10 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-100 disabled:text-slate-500 dark:border-[#282E36] dark:bg-[#131A24] dark:text-slate-100 dark:disabled:bg-[#121822]"
                  />
                  <button
                    type="button"
                    disabled={archived || !isDraftEditable}
                    onClick={() => setShowAccessPassword((v) => !v)}
                    aria-label={showAccessPassword ? 'Ẩn mật khẩu đề thi' : 'Hiện mật khẩu đề thi'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#1D2738]"
                  >
                    {showAccessPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Khi đặt mật khẩu, học sinh chỉ mở xem và làm bài được sau khi đến giờ mở đề và nhập đúng mật khẩu.
                </p>
                {missingOpenAtForPassword && (
                  <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    Đề thi có mật khẩu bắt buộc phải cấu hình Thời gian mở đề ở trên.
                  </p>
                )}
              </div>
            </section>
            )}

            {/* Section 3: Sections & Questions */}
            <section className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] dark:border-[#242B35] dark:bg-[#131A24]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-[#202733]">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
                    3
                  </span>
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Phần thi và câu hỏi
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Đang chọn {totalConfiguredQuestions} câu • Tổng điểm {formatScore(totalConfiguredPoints)} / {formatScore(maxScore)}
                    </p>
                  </div>
                </div>

                <div className="inline-flex rounded-full border border-slate-200 bg-slate-50/70 p-1">
                  {(['MANUAL', 'MATRIX'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={isLockedStructure}
                      onClick={() => setSelectionMode(m)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                        selectionMode === m
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {m === 'MANUAL' ? 'Soạn & Chọn câu theo phần thi' : 'Ma trận ngẫu nhiên'}
                    </button>
                  ))}
                </div>
              </div>

              {publishTried && pointsMismatch && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-800">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                  <span>
                    Tổng điểm các câu ({formatScore(totalConfiguredPoints)}) phải bằng thang điểm ({maxScore}) trước khi xuất bản.
                  </span>
                </div>
              )}

              {selectionMode === 'MANUAL' ? (
                <div className="space-y-5">
                  <SectionTabsBar
                    sections={sections}
                    activeSectionId={activeSection.id}
                    questions={manualDrafts}
                    disabled={isLockedStructure}
                    onSelectSection={setActiveSectionId}
                    onAddSection={() => {
                      const nextNum = sections.length + 1;
                      const created: ExamSection = {
                        ...DEFAULT_SECTION(),
                        title: `Phần ${nextNum}`,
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
                      setManualDrafts((prev) => prev.filter((d) => d.sectionId !== secId));
                      if (remaining.length > 0) setActiveSectionId(remaining[0].id);
                    }}
                  />

                  <div className="flex items-center gap-2 pt-1 text-sm font-semibold text-slate-700">
                    <FileText className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                    <span>
                      Danh sách câu hỏi: {activeSection.title} ({activeSectionDrafts.length} câu)
                    </span>
                  </div>

                  {classQuery.isError ? (
                    <p role="alert" className="text-sm text-rose-700">
                      Không thể tải thông tin lớp học hoặc bạn không có quyền truy cập lớp này.
                    </p>
                  ) : activeSectionDrafts.length === 0 ? (
                    <EmptyState
                      title={`Chưa có câu hỏi trong ${activeSection.title}`}
                      description="Soạn câu hỏi, chọn từ ngân hàng hoặc nhập tệp Word, PDF."
                    />
                  ) : (
                    <div className="space-y-4">
                      {activeSectionDrafts.map((draft, idx) => {
                        const globalNumber =
                          orderedManualDrafts.findIndex((x) => x.localId === draft.localId) + 1;
                        return (
                          <ExamQuestionCardEditor
                            key={draft.localId}
                            displayNumber={globalNumber > 0 ? globalNumber : idx + 1}
                            indexInSection={idx}
                            totalInSection={activeSectionDrafts.length}
                            mode="quiz"
                            classId={effectiveClassId}
                            topics={topicsQuery.data ?? []}
                            draft={draft}
                            disabled={isLockedStructure}
                            hideTopicSelector={!allowPerQuestionTopic}
                            onChange={(next) => updateDraft(draft.localId, next)}
                            onMoveUp={() => moveDraftInSection(draft.localId, -1)}
                            onMoveDown={() => moveDraftInSection(draft.localId, 1)}
                            onDuplicate={() => duplicateDraft(draft.localId)}
                            onDelete={() => deleteDraft(draft.localId)}
                          />
                        );
                      })}
                    </div>
                  )}

                  {!isLockedStructure && (
                    <div className="grid gap-2 sm:flex sm:flex-wrap sm:justify-center">
                      <button
                        type="button"
                        disabled={!effectiveSubjectId}
                        onClick={() => setBankPickerOpen(true)}
                        className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Database className="h-4 w-4" aria-hidden="true" />
                        <span><span className="sr-only">+ </span>Chọn từ ngân hàng</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => addInlineQuestion('SINGLE')}
                        className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-700"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        <span><span className="sr-only">+ </span>Thêm câu hỏi</span>
                      </button>
                      {isDraftEditable && (
                        <button
                          type="button"
                          onClick={() => setDocImportOpen(true)}
                          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
                        >
                          <FileUp className="h-4 w-4" aria-hidden="true" />
                          <span><span className="sr-only">+ </span>Nhập từ DOCX / PDF</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {matrixRows.map((cell, idx) => (
                    <div
                      key={idx}
                      className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4 sm:flex-row sm:items-start"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 font-mono-num text-xs font-bold text-white">
                        {idx + 1}
                      </span>
                      <div className="grid flex-1 gap-3 sm:grid-cols-5">
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-xs font-medium text-slate-600">Chủ đề</label>
                          <select
                            aria-label={`Chủ đề ô ${idx + 1}`}
                            value={cell.topicId}
                            disabled={isLockedStructure}
                            onChange={(e) =>
                              setMatrixRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, topicId: e.target.value } : r)),
                              )
                            }
                            className="h-10 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                          >
                            <option value="">-- Chọn chủ đề --</option>
                            {(topicsQuery.data ?? []).map((t) => (
                              <option key={t.id} value={t.id}>
                                {'— '.repeat(Math.max(0, t.depth - 1))}
                                {t.name}
                              </option>
                            ))}
                          </select>
                          <AvailableQuestions classId={effectiveClassId} cell={cell} />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-600">Độ khó</label>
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
                            className="h-10 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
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
                            <button
                              type="button"
                              aria-label="Xóa dòng ma trận"
                              onClick={() => setMatrixRows((prev) => prev.filter((_, i) => i !== idx))}
                              className="mb-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600 transition hover:bg-rose-100"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}

                  {!isLockedStructure && (
                    <Button
                      variant="soft"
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
            </section>

            <section className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] dark:border-[#242B35] dark:bg-[#131A24] sm:p-6">
              <h2 className="flex items-center gap-2.5 border-b border-slate-100 pb-4 font-semibold text-slate-900 dark:border-[#202733] dark:text-slate-100">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-xs text-white">4</span>
                {isHomeworkMode ? 'Tùy chọn trộn câu hỏi' : 'Trộn đề & Giám sát chống chụp màn hình'}
              </h2>
              <fieldset disabled={isLockedStructure} className="min-w-0 space-y-3">
                <legend className="text-sm font-semibold text-slate-900 dark:text-slate-100">Trộn đề</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 text-sm text-slate-900 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100">
                  <input
                    type="checkbox"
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
              </fieldset>
              {!isHomeworkMode && (
              <fieldset disabled={isLockedStructure} className="min-w-0 space-y-3 border-t border-slate-100 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Giám sát làm bài</h3>
                  <Button size="sm" variant="secondary"
                    onClick={() => setSupervision({ requireFullscreen: true, trackFocusLoss: true, blockClipboard: true, preventScreenshot: true, detectDevTools: true, trackResizeAnomaly: true })}>
                    Bật tất cả giám sát
                  </Button>
                </div>
                {supervisionOptions.map(([key, label, hint]) => (
                  <label key={key} className="flex items-start gap-3 py-1 text-sm">
                    <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={supervision[key]}
                      onChange={e => setSupervision({ ...supervision, [key]: e.target.checked })}/>
                    <span><strong className="block font-medium">{label}</strong>
                      <span className="text-xs text-slate-600">{hint}</span>
                    </span>
                  </label>
                ))}
                {(supervision.requireFullscreen || supervision.trackFocusLoss || supervision.preventScreenshot) && (
                  <div className="grid gap-4 rounded-xl bg-slate-50 p-4 sm:grid-cols-2">
                    <Input label="Ngưỡng vi phạm" type="number" min={1} max={20} value={maxViolations}
                      onChange={e => setMaxViolations(Number(e.target.value))} hint="Tính theo tổng điểm vi phạm." />
                    <label className="flex flex-col gap-1.5 text-sm font-medium">
                      Khi đạt ngưỡng
                      <select className="h-10 rounded-lg border border-slate-300 bg-white px-2"
                        value={autoSubmitOnLimit ? 'submit' : 'flag'} onChange={e => setAutoSubmitOnLimit(e.target.value === 'submit')}>
                        <option value="submit">Tự thu bài khi đạt ngưỡng</option>
                        <option value="flag">Đánh dấu xem xét</option>
                      </select>
                    </label>
                  </div>
                )}
              </fieldset>
              )}
            </section>
          </div>
        )}
      </fieldset>

      <ConfirmDialog
        open={revokeOpen && !archived}
        title="Thu hồi đề thi về Nháp?"
        confirmLabel="Xác nhận thu hồi về nháp"
        description={
          <>
            Đề thi “{previewQuery.data?.quiz.title}” sẽ tạm ẩn khỏi danh sách của học sinh để bạn chỉnh sửa cho tới khi xuất bản lại.
            Các lượt thi đã nộp trước đó và điểm số vẫn được giữ nguyên. Nếu đang có học sinh làm bài dở, hệ thống sẽ từ chối thu hồi.
          </>
        }
        onClose={() => setRevokeOpen(false)}
        loading={revokeMut.isPending}
        onConfirm={() => revokeMut.mutate()}
      />

      <ConfirmDialog
        open={closeOpen && !archived}
        title="Đóng bài kiểm tra sớm?"
        danger
        confirmLabel="Đóng đề ngay"
        description={
          <>
            Học sinh sẽ không thể bắt đầu lượt mới cho “{previewQuery.data?.quiz.title}”.{' '}
            {strictClose && 'Các lượt đang làm sẽ được thu theo giờ đóng mới.'}
          </>
        }
        loading={closeMut.isPending}
        onClose={() => setCloseOpen(false)}
        onConfirm={() => closeMut.mutate()}
      />

      {/* Bank Question Picker Modal */}
      <Modal
        open={bankPickerOpen}
        onClose={() => setBankPickerOpen(false)}
        title={`Chọn từ Ngân hàng câu hỏi → ${activeSection.title}`}
        maxWidth="max-w-3xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setBankPickerOpen(false)}>
              Đóng
            </Button>
            <Button
              disabled={Object.keys(bankSelected).length === 0 || bankImporting}
              loading={bankImporting}
              onClick={() => void importSelectedFromBank()}
            >
              Chèn {Object.keys(bankSelected).length} câu vào phần thi
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <div className="min-w-[200px] flex-1">
              <Input
                label="Tìm theo nội dung"
                value={bankSearch}
                onChange={(e) => setBankSearch(e.target.value)}
                placeholder="Nhập từ khóa câu hỏi…"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="quiz-bank-type" className="text-sm font-medium text-slate-900">
                Loại câu hỏi
              </label>
              <select
                id="quiz-bank-type"
                value={bankTypeFilter}
                onChange={(e) => setBankTypeFilter(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
              >
                <option value="ALL">Tất cả</option>
                <option value="SINGLE">Trắc nghiệm 1 đáp án</option>
                <option value="MULTI">Trắc nghiệm nhiều đáp án</option>
                <option value="SHORT">Tự luận ngắn</option>
              </select>
            </div>
          </div>

          {questionsQuery.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : filteredModalBankQuestions.length === 0 ? (
            <EmptyState
              title="Không có câu hỏi phù hợp"
              description="Hãy thử bộ lọc khác hoặc tạo câu hỏi trực tiếp trong phần thi."
            />
          ) : (
            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
              {filteredModalBankQuestions.map((q) => {
                const already = manualDrafts.some((d) => d.questionBankId === q.id);
                const checked = bankSelected[q.id] !== undefined;
                return (
                  <div
                    key={q.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3 ${
                      checked ? 'border-indigo-300 bg-indigo-50/50' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <label className="flex flex-1 cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        disabled={already}
                        checked={checked}
                        onChange={() =>
                          setBankSelected((prev) => {
                            const next = { ...prev };
                            if (next[q.id] !== undefined) delete next[q.id];
                            else next[q.id] = 1;
                            return next;
                          })
                        }
                        className="mt-1 h-4 w-4 accent-indigo-600"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="info">{formatQuestionTypeLabel(q.type)}</Badge>
                          <Badge tone="neutral">Độ khó {q.difficulty}</Badge>
                          {already && <Badge tone="success">Đã có trong đề</Badge>}
                        </div>
                        <p className="mt-1 text-sm text-slate-900">{q.content}</p>
                      </div>
                    </label>
                    {checked && (
                      <div className="w-24">
                        <Input
                          label="Điểm"
                          type="number"
                          step="0.25"
                          min="0.25"
                          value={bankSelected[q.id]}
                          onChange={(e) =>
                            setBankSelected((prev) => ({
                              ...prev,
                              [q.id]: Math.max(0.25, Number(e.target.value) || 1),
                            }))
                          }
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modal>

      {/* Preview Modal grouped by Sections */}
      <Modal
        open={previewModalOpen}
        onClose={() => setPreviewModalOpen(false)}
        title={`Xem trước đề: ${title || previewQuery.data?.quiz.title || 'Đề thi mới'}`}
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
            <span>
              Chế độ: <strong>{selectionMode === 'MATRIX' ? 'Ma trận ngẫu nhiên' : 'Theo phần thi'}</strong> • Thời lượng:{' '}
              <strong>{durationMinutes ? `${durationMinutes} phút` : 'Không giới hạn giờ'}</strong> • Mở: {formatDateTimeVi(openAt ? vietnamInputToIso(openAt) : previewQuery.data?.quiz.openAt)} • Đóng:{' '}
              {formatDateTimeVi(closeAt ? vietnamInputToIso(closeAt) : previewQuery.data?.quiz.closeAt)}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {shuffleQuestions && <Badge tone="info">Đang bật đảo câu</Badge>}
              {shuffleOptions && <Badge tone="info">Đang bật đảo đáp án</Badge>}
              {selectionMode === 'MANUAL' && (shuffleQuestions || shuffleOptions) && orderedManualDrafts.length > 0 && (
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
            </div>
          </div>

          {selectionMode === 'MATRIX' ? (
            (previewQuery.data?.questions ?? []).length === 0 ? (
              <p className="text-sm text-slate-600">
                Đề thi sử dụng ma trận ngẫu nhiên — câu hỏi sẽ được bốc riêng cho từng học sinh khi bắt đầu thi.
              </p>
            ) : (
              (previewQuery.data?.questions ?? []).map((q, idx) => (
                <div key={q.id} className="rounded-2xl border border-slate-200 p-4 space-y-2">
                  <p className="text-sm font-semibold text-slate-900">
                    Câu {idx + 1} ({formatQuestionTypeLabel(q.type)} • Độ khó {q.difficulty}): {q.content}
                  </p>
                  {q.options && q.options.length > 0 && (
                    <ul className="space-y-1 text-sm">
                      {q.options.map((o) => (
                        <li key={o.id} className={o.isCorrect ? 'font-semibold text-emerald-700' : 'text-slate-600'}>
                          {o.label}. {o.content} {o.isCorrect ? '✓' : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))
            )
          ) : orderedManualDrafts.length === 0 ? (
            <p className="text-sm text-slate-600">Chưa có câu hỏi nào trong đề.</p>
          ) : (
            (() => {
              const previewGroups = buildShuffledPreview(
                sections,
                orderedManualDrafts,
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
                  {secDrafts.map((d) => {
                    const num = ++globalCounter;
                    const interactionType = builderKindToInteractionType(d.kind);
                    return (
                      <div key={d.localId} className="rounded-2xl border border-slate-200 p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-indigo-700">
                            Câu {num} • {formatQuestionTypeLabel(interactionType)}
                          </span>
                          <span className="font-mono-num text-xs font-semibold text-slate-700">
                            {formatScore(d.maxPoints)} điểm
                          </span>
                        </div>
                        {d.kind !== 'FILL_BLANK' && (
                          d.content || d.imageUrl || d.audioUrl ? (
                            <RichContentRenderer
                              content={serializeDraftContentFields(d)}
                              classId={effectiveClassId}
                              compact
                            />
                          ) : (
                            <p className="text-sm font-medium text-slate-900">(Chưa nhập nội dung)</p>
                          )
                        )}
                        {(isInteractiveStructuredType(interactionType) ||
                          d.kind === 'ESSAY' ||
                          d.kind === 'FILE') && (
                          <QuestionInteractionView
                            interactionType={interactionType}
                            mode="preview"
                            content={d.content}
                            interactionConfig={d.interactionConfig}
                            showAnswer
                            classId={effectiveClassId}
                          />
                        )}
                        {d.options.length > 0 && (
                          <ul className="space-y-1 text-sm">
                            {d.options.map((o, oIdx) => (
                              <li
                                key={o.id ?? oIdx}
                                className={o.isCorrect ? 'font-semibold text-emerald-700' : 'text-slate-600'}
                              >
                                <div className="flex items-start gap-1.5">
                                  <span>{o.label}.</span>
                                  <div className="min-w-0 flex-1">
                                    <RichContentRenderer content={o.content} images={o.images} classId={effectiveClassId} compact />
                                  </div>
                                  {o.isCorrect ? <span>✓</span> : null}
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                        {d.kind === 'SHORT' && d.acceptedAnswers.some((a) => a.trim()) && (
                          <p className="inline-flex items-center gap-1 text-xs text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Đáp án chấp nhận: {d.acceptedAnswers.filter((a) => a.trim()).join(' | ')}
                          </p>
                        )}
                        {d.explanation && (
                          <p className="rounded-lg bg-slate-50 p-2 text-xs text-slate-600">
                            <strong>Giải thích:</strong> {d.explanation}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              ));
            })()
          )}
        </div>
      </Modal>

      <ImportQuestionsModal
        open={docImportOpen}
        context="quiz-builder"
        classId={effectiveClassId}
        quizId={isEditMode && quizId && isDraftEditable ? quizId : undefined}
        topics={topicsQuery.data ?? []}
        onClose={() => setDocImportOpen(false)}
        onCommitted={(res: CommitImportedQuestionsResponse) => {
          const targetSecId = activeSection?.id || sections[0]?.id || 'sec-1';
          const stamp = Date.now();
          const importedDrafts: BuilderQuestionDraft[] = res.createdQuestions.map((q, idx) => {
            const opts = (q.options ?? []).map((o, oIdx) => {
              const parsedOpt = parseRichContent(o.content);
              return {
                label: o.label,
                content: parsedOpt.text,
                images: parsedOpt.images.length > 0 ? parsedOpt.images : undefined,
                isCorrect: Boolean(o.isCorrect),
                position: oIdx + 1,
              };
            });
            const hydratedMedia = hydrateDraftContentFields(q.content);
            return {
              localId: `imp-${q.id}-${stamp}-${idx}`,
              sectionId: targetSecId,
              questionBankId: q.id,
              sourceQuestionId: q.id,
              rowVersion: 1,
              isFromBank: true,
              isReadOnlyBank: false,
              topicId: q.topicIds?.[0] ?? defaultTopicId,
              existingTopics: (q.topicIds ?? []).map((tid) => ({ topicId: tid, weight: 1 })),
              difficulty: q.difficulty || 1,
              kind: detectBuilderKind(q.questionType, opts, null),
              interactionConfig: null,
              content: hydratedMedia.content,
              imageUrl: hydratedMedia.imageUrl,
              audioUrl: hydratedMedia.audioUrl,
              existingImages: hydratedMedia.existingImages,
              existingAttachments: hydratedMedia.existingAttachments,
              options: opts,
              acceptedAnswers: q.questionType === 'SHORT' && q.correctAnswerText ? [q.correctAnswerText] : [],
              gradingRubric: '',
              explanation: q.explanation ?? '',
              maxPoints: 1,
            };
          });
          setManualDrafts((prev) => [...prev, ...importedDrafts]);
          if (isEditMode && quizId && res.addedToQuizCount > 0) {
            setRowVersion((v) => v + 1);
            void qc.invalidateQueries({ queryKey: ['quiz-preview', quizId] });
          }
          void qc.invalidateQueries({ queryKey: ['questions', effectiveClassId] });
          void qc.invalidateQueries({ queryKey: ['questions', 'class', effectiveClassId] });
        }}
      />

      <CloneQuizModal
        open={cloneModalOpen}
        quiz={
          isEditMode && quizId && effectiveClassId
            ? {
                id: quizId,
                classId: effectiveClassId,
                title: previewQuery.data?.quiz.title ?? title,
              }
            : null
        }
        sourceSubjectId={effectiveSubjectId || undefined}
        onClose={() => setCloneModalOpen(false)}
      />
    </div>
  );
}
