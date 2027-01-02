import { ArchivedClassNotice, ClassOptions } from '../components/class/ManagementClasses';
import { useUnsavedWarning } from '../hooks/useDraftChanges';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  Image as ImageIcon,
  Lightbulb,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { useBackNavigation } from '../lib/navigation';
import { formatQuestionTypeLabel } from '../lib/displayLabels';
import {
  getRichContentSummary,
  isAudioMediaUrl,
  isUploadedObjectKey,
  parseRichContent,
  serializeRichContent,
  type AttachmentFileRef,
} from '../lib/richContent';
import { uploadQuestionBankMedia } from '../lib/upload';
import type { QuestionImageRef } from '../types/assignment';
import {
  createDefaultEssayUploadConfig,
  createDefaultFillBlankConfig,
  createDefaultMatchingConfig,
  createDefaultOrderingConfig,
  createDefaultTrueFalseGroupConfig,
  interactionToCoreType,
  isInteractiveStructuredType,
  resolveInteractionType,
  type EssayUploadConfig,
  type FillBlankConfig,
  type InteractionConfig,
  type InteractionType,
  type MatchingConfig,
  type OrderingConfig,
  type TrueFalseGroupConfig,
} from '../types/interaction';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { Button, EmptyState, Skeleton } from '../components/ui/Primitives';
import { ConfirmDialog, Modal } from '../components/ui/Modal';
import { QueryError } from '../components/ui/QueryError';
import { QuestionAudioOrFilePreview, RichContentRenderer } from '../components/assignment/RichContentRenderer';
import {
  normalizePreviewAcceptedAnswers,
  normalizePreviewRubric,
  QuestionPreviewCard,
  type QuestionPreviewData,
} from '../components/question/QuestionPreviewCard';
import { QuestionTypePicker } from '../components/question/QuestionTypePicker';
import {
  EssayUploadEditor,
  FillBlankEditor,
  MatchingEditor,
  OrderingEditor,
  TrueFalseGroupEditor,
} from '../components/question/InteractionEditors';

interface SubjectDto {
  id: string;
  code: string;
  name: string;
  canWrite?: boolean;
}

interface ClassItemDto {
  id: string;
  subjectId: string;
  subjectName?: string | null;
  subjectCode?: string | null;
  ownerTeacherId?: string;
  name: string;
  status: string;
  membershipStatus?: string;
}

interface TopicDto {
  id: string;
  parentId?: string | null;
  name: string;
  slug: string;
  depth: number;
  isActive: boolean;
}

interface OptionDraft {
  label: string;
  content: string;
  isCorrect: boolean;
  position: number;
}

interface EditableQuestionDto {
  id: string;
  subjectId?: string;
  subjectName?: string;
  subjectCode?: string;
  classId?: string | null;
  className?: string | null;
  rowVersion: number;
  type: 'SINGLE' | 'MULTI' | 'SHORT';
  interactionType?: string | null;
  interactionConfig?: unknown;
  content: string;
  difficulty: number;
  options: Array<{ label: string; content?: string; text?: string; isCorrect: boolean; position?: number; order?: number }>;
  topics: Array<{ topicId: string; topicName?: string; weight: number }>;
  explanation?: string | null;
  visibility?: string;
  canEdit?: boolean;
  canWrite?: boolean;
  acceptedAnswers?: unknown;
  gradingRubric?: unknown;
}

const createEmptyOptions = (): OptionDraft[] =>
  ['A', 'B', 'C', 'D'].map((label, idx) => ({
    label,
    content: '',
    isCorrect: false,
    position: idx + 1,
  }));

function reindexOptions(items: OptionDraft[]): OptionDraft[] {
  return items.map((opt, idx) => ({
    ...opt,
    label: String.fromCharCode(65 + idx),
    position: idx + 1,
  }));
}

function getDifficultyText(level: number): string {
  if (level <= 1) return 'Dễ';
  if (level === 2) return 'Trung bình';
  if (level === 3) return 'Khó';
  return `Nâng cao (${level})`;
}

function parseInteractionConfig(raw: unknown): InteractionConfig | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as InteractionConfig) : null;
    } catch {
      return null;
    }
  }
  return typeof raw === 'object' ? (raw as InteractionConfig) : null;
}

export function QuestionEditorPage() {
  const { questionId } = useParams<{ questionId?: string }>();
  const isEditMode = Boolean(questionId);
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const duplicateFromId = !isEditMode ? searchParams.get('duplicateFrom') ?? '' : '';
  const stateDuplicate = (location.state as { duplicateQuestion?: EditableQuestionDto } | null)?.duplicateQuestion;
  const initialClassParam = searchParams.get('classId') ?? '';
  const initialSubjectParam = searchParams.get('subjectId') ?? '';
  const initialTopicParam = searchParams.get('topicId') ?? '';

  const navigate = useNavigate();
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.sysRole === 'ADMIN';
  const pushToast = useToastStore((s) => s.push);

  const contentRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const [classId, setClassId] = useState(initialClassParam);
  const [subjectId, setSubjectId] = useState(initialSubjectParam);
  const [topicId, setTopicId] = useState(initialTopicParam);
  const [interactionType, setInteractionType] = useState<InteractionType>('SINGLE_CHOICE');
  const [interactionConfig, setInteractionConfig] = useState<InteractionConfig | null>(null);
  const [qDiff, setQDiff] = useState<number>(1);
  const [qContent, setQContent] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [existingImages, setExistingImages] = useState<QuestionImageRef[]>([]);
  const [existingAttachments, setExistingAttachments] = useState<AttachmentFileRef[]>([]);
  const [qOptions, setQOptions] = useState<OptionDraft[]>(createEmptyOptions);
  const [acceptedList, setAcceptedList] = useState<string[]>(['']);
  const [qRubric, setQRubric] = useState('');
  const [qExplanation, setQExplanation] = useState('');

  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  useUnsavedWarning(isDirty);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sessionCreated, setSessionCreated] = useState<QuestionPreviewData[]>([]);
  const [sessionPreviewItem, setSessionPreviewItem] = useState<QuestionPreviewData | null>(null);

  const classesQuery = useQuery({
    queryKey: ['classes', isAdmin ? 'admin-all' : 'mine'],
    queryFn: () =>
      apiFetch<ClassItemDto[]>('/api/v1/classes'),
    enabled: isAdmin || user?.sysRole === 'TEACHER',
  });

  const teachingClasses = useMemo(
    () =>
      (classesQuery.data ?? []).filter(
        (c) =>
          c.status === 'ACTIVE' &&
          (isAdmin || c.membershipStatus !== 'PENDING') &&
          (isAdmin || !c.ownerTeacherId || c.ownerTeacherId === user?.id),
      ),
    [classesQuery.data, isAdmin, user?.id],
  );

  const subjectsQuery = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<SubjectDto[]>('/api/v1/subjects'),
  });

  const sourceQuestionId = isEditMode ? questionId : duplicateFromId;
  const questionQuery = useQuery({
    queryKey: ['question-detail', sourceQuestionId],
    enabled: Boolean(sourceQuestionId) && !(Boolean(duplicateFromId) && Boolean(stateDuplicate)),
    queryFn: () => apiFetch<EditableQuestionDto>(`/api/v1/questions/${sourceQuestionId}`),
  });

  const sourceQuestion = isEditMode ? questionQuery.data : stateDuplicate ?? questionQuery.data;

  const availableSubjects = useMemo(
    () => (isAdmin || user?.sysRole === 'TEACHER' ? subjectsQuery.data ?? [] : []),
    [isAdmin, user?.sysRole, subjectsQuery.data],
  );

  const writableSubjects = useMemo(
    () => availableSubjects.filter((s) => isAdmin || s.canWrite !== false),
    [availableSubjects, isAdmin],
  );

  useEffect(() => {
    const q = sourceQuestion;
    const key = isEditMode ? `edit:${q?.id}` : duplicateFromId ? `dup:${q?.id}` : '';
    if (!q || !key || hydratedKey === key) return;

    const parsedRich = parseRichContent(q.content);
    let nextImg = parsedRich.mediaImageUrl ?? '';
    let restImages = parsedRich.images;
    if (!nextImg && restImages.length > 0) {
      nextImg = restImages[0].objectKey;
      restImages = restImages.slice(1);
    }

    const mappedOptions: OptionDraft[] = (q.options ?? []).map((o, idx) => ({
      label: o.label || String.fromCharCode(65 + idx),
      content: o.content ?? o.text ?? '',
      isCorrect: Boolean(o.isCorrect),
      position: o.position ?? o.order ?? idx + 1,
    }));

    const nextInteractionType = resolveInteractionType(q.interactionType, q.type, mappedOptions);
    const parsedCfg = parseInteractionConfig(q.interactionConfig);

    setInteractionType(nextInteractionType);
    setInteractionConfig(parsedCfg);
    setQContent(parsedRich.text);
    setImageUrl(nextImg);
    setAudioUrl(parsedRich.mediaAudioUrl ?? '');
    setExistingImages(restImages);
    setExistingAttachments(parsedRich.attachments ?? []);
    setQDiff(q.difficulty ?? 1);
    setQExplanation(q.explanation ?? '');
    setQOptions(mappedOptions.length ? reindexOptions(mappedOptions) : createEmptyOptions());

    const parsedAccepted = normalizePreviewAcceptedAnswers(q.acceptedAnswers);
    setAcceptedList(parsedAccepted.length > 0 ? parsedAccepted : ['']);
    setQRubric(normalizePreviewRubric(q.gradingRubric));

    if (q.classId) setClassId(q.classId);
    if (q.subjectId) setSubjectId(q.subjectId);
    if (q.topics?.length) setTopicId(q.topics[0].topicId);
    setHydratedKey(key);
    setIsDirty(Boolean(duplicateFromId));
    setAttemptedSubmit(false);
  }, [isEditMode, duplicateFromId, sourceQuestion, hydratedKey]);

  const useClassSelector = teachingClasses.length > 0;

  const effectiveClassId = useMemo(() => {
    if (!useClassSelector) return classId || sourceQuestion?.classId || '';
    if (classId && teachingClasses.some((c) => c.id === classId)) return classId;
    if (sourceQuestion?.classId && teachingClasses.some((c) => c.id === sourceQuestion.classId)) {
      return sourceQuestion.classId;
    }
    if (initialSubjectParam) {
      const bySubj = teachingClasses.find((c) => c.subjectId === initialSubjectParam);
      if (bySubj) return bySubj.id;
    }
    return teachingClasses[0]?.id ?? '';
  }, [useClassSelector, classId, teachingClasses, sourceQuestion?.classId, initialSubjectParam]);

  const selectedTeachingClass = useMemo(
    () => teachingClasses.find((c) => c.id === effectiveClassId) ?? null,
    [teachingClasses, effectiveClassId],
  );

  const effectiveSubjectId = useMemo(() => {
    if (selectedTeachingClass?.subjectId) return selectedTeachingClass.subjectId;
    const pool = isEditMode ? availableSubjects : writableSubjects;
    if (subjectId && pool.some((s) => s.id === subjectId)) return subjectId;
    if (sourceQuestion?.subjectId && pool.some((s) => s.id === sourceQuestion.subjectId)) {
      return sourceQuestion.subjectId;
    }
    return pool[0]?.id ?? '';
  }, [selectedTeachingClass?.subjectId, isEditMode, subjectId, availableSubjects, writableSubjects, sourceQuestion?.subjectId]);

  const topicsQuery = useQuery({
    queryKey: ['topics', effectiveSubjectId],
    enabled: Boolean(effectiveSubjectId),
    queryFn: () => apiFetch<TopicDto[]>(`/api/v1/subjects/${effectiveSubjectId}/topics`),
  });

  const topics = topicsQuery.data ?? [];
  const effectiveTopicId = useMemo(() => {
    if (topicId && topics.some((t) => t.id === topicId)) return topicId;
    return topics[0]?.id ?? '';
  }, [topicId, topics]);

  const multiTopic = isEditMode && (questionQuery.data?.topics?.length ?? 0) > 1;
  const activeSubject = availableSubjects.find((s) => s.id === effectiveSubjectId);
  const activeTopic = topics.find((t) => t.id === effectiveTopicId);

  const coreType = interactionToCoreType(interactionType);
  const isClassicChoice =
    interactionType === 'SINGLE_CHOICE' ||
    interactionType === 'MULTI_CHOICE' ||
    interactionType === 'TRUE_FALSE';

  const hasEmptyOption = isClassicChoice && qOptions.some((o) => !o.content.trim());
  const correctCount = isClassicChoice ? qOptions.filter((o) => o.isCorrect).length : 0;
  const invalidCorrectCount =
    interactionType === 'SINGLE_CHOICE' || interactionType === 'TRUE_FALSE'
      ? correctCount !== 1
      : interactionType === 'MULTI_CHOICE'
        ? correctCount < 1
        : false;

  const cleanedAcceptedAnswers = acceptedList.map((s) => s.trim()).filter(Boolean);
  const missingShortCriteria =
    interactionType === 'SHORT_ANSWER' && cleanedAcceptedAnswers.length === 0 && !qRubric.trim();
  const missingContent =
    !qContent.trim() && !imageUrl.trim() && !audioUrl.trim() && existingImages.length === 0;
  const missingTopic = !multiTopic && !effectiveTopicId;

  const interactiveError = useMemo(() => {
    if (interactionType === 'TRUE_FALSE_GROUP') {
      const cfg = interactionConfig as TrueFalseGroupConfig | null;
      const st = cfg?.statements ?? [];
      if (st.length < 2) return 'Cần ít nhất 2 mệnh đề Đúng/Sai.';
      if (st.some((s) => !s.text.trim())) return 'Nội dung từng mệnh đề không được để trống.';
    } else if (interactionType === 'MATCHING') {
      const cfg = interactionConfig as MatchingConfig | null;
      const l = cfg?.leftItems ?? [];
      const r = cfg?.rightItems ?? [];
      if (l.length < 2 || r.length < 2) return 'Câu ghép nối cần ít nhất 2 cặp.';
      if (l.some((x) => !x.text.trim()) || r.some((x) => !x.text.trim())) {
        return 'Nội dung các vế ghép nối không được để trống.';
      }
    } else if (interactionType === 'FILL_BLANK') {
      const cfg = interactionConfig as FillBlankConfig | null;
      const bl = cfg?.blanks ?? [];
      if (bl.length < 1) return 'Cần ít nhất 1 chỗ trống.';
      if (bl.some((b) => !b.acceptedAnswers.some((a) => a.trim().length > 0))) {
        return 'Mỗi chỗ trống phải có ít nhất 1 đáp án chấp nhận.';
      }
    } else if (interactionType === 'ORDERING') {
      const cfg = interactionConfig as OrderingConfig | null;
      const items = cfg?.items ?? [];
      if (items.length < 3) return 'Câu sắp xếp thứ tự cần ít nhất 3 bước.';
      if (items.some((i) => !i.text.trim())) return 'Nội dung từng bước sắp xếp không được để trống.';
    }
    return null;
  }, [interactionType, interactionConfig]);

  const hasValidationErrors =
    missingContent ||
    missingTopic ||
    (isClassicChoice && (qOptions.length < 2 || hasEmptyOption || invalidCorrectCount)) ||
    missingShortCriteria ||
    Boolean(interactiveError);

  const serializedContent = serializeRichContent(
    qContent.trim(),
    existingImages,
    existingAttachments,
    { imageUrl: imageUrl.trim() || undefined, audioUrl: audioUrl.trim() || undefined },
  );

  const effectiveInteractionConfig = useMemo(() => {
    if (isInteractiveStructuredType(interactionType)) return interactionConfig;
    if (interactionType === 'ESSAY' || interactionType === 'FILE_UPLOAD') {
      const base = (interactionConfig as EssayUploadConfig | null) ?? createDefaultEssayUploadConfig(interactionType);
      return { ...base, gradingRubric: qRubric.trim() || base.gradingRubric || null };
    }
    return null;
  }, [interactionType, interactionConfig, qRubric]);

  const currentPreviewData: QuestionPreviewData = {
    subjectId: effectiveSubjectId,
    subjectCode: activeSubject?.code,
    subjectName: activeSubject?.name,
    type: coreType,
    questionType: coreType,
    interactionType,
    interactionConfig: effectiveInteractionConfig,
    content: serializedContent,
    difficulty: qDiff,
    visibility: 'PRIVATE',
    explanation: qExplanation.trim() || null,
    acceptedAnswers: interactionType === 'SHORT_ANSWER' ? cleanedAcceptedAnswers : null,
    gradingRubric:
      (interactionType === 'SHORT_ANSWER' || interactionType === 'ESSAY' || interactionType === 'FILE_UPLOAD') &&
      qRubric.trim()
        ? qRubric.trim()
        : null,
    options: isClassicChoice ? reindexOptions(qOptions) : [],
    topics: effectiveTopicId ? [{ topicId: effectiveTopicId, topicName: activeTopic?.name, weight: 1 }] : [],
  };

  const resetForNextQuestion = () => {
    setInteractionType('SINGLE_CHOICE');
    setInteractionConfig(null);
    setQContent('');
    setImageUrl('');
    setAudioUrl('');
    setExistingImages([]);
    setExistingAttachments([]);
    setQOptions(createEmptyOptions());
    setAcceptedList(['']);
    setQRubric('');
    setQExplanation('');
    setMediaError(null);
    setAttemptedSubmit(false);
    setIsDirty(false);
  };

  const saveMut = useMutation({
    mutationFn: async (mode: 'exit' | 'next') => {
      if (missingContent) throw new Error('Vui lòng nhập nội dung câu hỏi.');
      if (missingTopic) throw new Error('Vui lòng chọn chủ đề kiến thức.');
      if (interactiveError) throw new Error(interactiveError);
      if (isClassicChoice && hasEmptyOption) {
        throw new Error('Tất cả phương án trả lời không được để trống.');
      }
      if ((interactionType === 'SINGLE_CHOICE' || interactionType === 'TRUE_FALSE') && correctCount !== 1) {
        throw new Error('Câu hỏi 1 đáp án phải có đúng 1 đáp án đúng.');
      }
      if (interactionType === 'MULTI_CHOICE' && correctCount < 1) {
        throw new Error('Câu hỏi nhiều đáp án cần ít nhất 1 đáp án đúng.');
      }
      if (missingShortCriteria) {
        throw new Error('Câu tự luận ngắn cần ít nhất 1 đáp án chấp nhận hoặc tiêu chí chấm điểm.');
      }

      const payload = {
        subjectId: effectiveSubjectId,
        classId: effectiveClassId || null,
        type: coreType,
        interactionType,
        interactionConfig: effectiveInteractionConfig,
        rowVersion: isEditMode ? questionQuery.data?.rowVersion : undefined,
        explanation: qExplanation.trim() || null,
        visibility: 'PRIVATE',
        content: serializedContent,
        difficulty: qDiff,
        options: isClassicChoice
          ? reindexOptions(qOptions).map((o) => ({ ...o, content: o.content.trim() }))
          : null,
        acceptedAnswers: interactionType === 'SHORT_ANSWER' ? cleanedAcceptedAnswers : null,
        gradingRubric:
          (interactionType === 'SHORT_ANSWER' || interactionType === 'ESSAY' || interactionType === 'FILE_UPLOAD') &&
          qRubric.trim()
            ? { criteria: qRubric.trim() }
            : null,
        topics: multiTopic
          ? questionQuery.data?.topics
          : [{ topicId: effectiveTopicId, weight: 1.0 }],
      };

      const saved = await apiFetch<{ id?: string }>(
        isEditMode ? `/api/v1/questions/${questionId}` : '/api/v1/questions',
        {
          method: isEditMode ? 'PATCH' : 'POST',
          body: JSON.stringify(payload),
        },
      );

      return { mode, savedId: saved?.id ?? questionId ?? '', previewSnapshot: currentPreviewData };
    },
    onSuccess: ({ mode, savedId, previewSnapshot }) => {
      void qc.invalidateQueries({ queryKey: ['questions'] });
      if (isEditMode && questionId) {
        void qc.invalidateQueries({ queryKey: ['question-detail', questionId] });
      }
      if (mode === 'next') {
        if (savedId) {
          setSessionCreated((prev) => [{ ...previewSnapshot, id: savedId }, ...prev]);
        }
        pushToast({
          tone: 'success',
          title: 'Đã lưu câu hỏi',
          description: 'Sẵn sàng nhập câu hỏi tiếp theo trong cùng môn và chủ đề.',
        });
        resetForNextQuestion();
        if (typeof window.scrollTo === 'function') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      } else {
        pushToast({
          tone: 'success',
          title: 'Đã lưu câu hỏi thành công',
        });
        setIsDirty(false);
        const classSuffix = effectiveClassId ? `?classId=${encodeURIComponent(effectiveClassId)}` : '';
        navigate(savedId ? `/question-bank/${savedId}${classSuffix}` : `/question-bank${classSuffix}`);
      }
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Không thể lưu câu hỏi',
        description: isApiError(err) ? err.message : err instanceof Error ? err.message : '',
      });
    },
  });

  const handleTriggerSave = (mode: 'exit' | 'next') => {
    setAttemptedSubmit(true);
    if (hasValidationErrors) return;
    saveMut.mutate(mode);
  };

  const bankReturnUrl = effectiveClassId
    ? `/question-bank?classId=${encodeURIComponent(effectiveClassId)}`
    : '/question-bank';
  const backNav = useBackNavigation(bankReturnUrl);

  const handleBack = () => {
    if (isDirty && !saveMut.isPending) {
      setLeaveConfirmOpen(true);
      return;
    }
    backNav.goBack();
  };

  const handleSelectInteractionType = (nextType: InteractionType) => {
    if (nextType === interactionType) return;
    setInteractionType(nextType);
    setIsDirty(true);

    if (nextType === 'TRUE_FALSE') {
      const hasFalseCorrect = qOptions.some(
        (o) => o.content.trim().toLowerCase() === 'sai' && o.isCorrect,
      );
      setQOptions([
        { label: 'A', content: 'Đúng', isCorrect: !hasFalseCorrect, position: 1 },
        { label: 'B', content: 'Sai', isCorrect: hasFalseCorrect, position: 2 },
      ]);
      setInteractionConfig(null);
      return;
    }

    if (nextType === 'SINGLE_CHOICE' || nextType === 'MULTI_CHOICE') {
      const isCurrentlyTF =
        qOptions.length === 2 &&
        qOptions[0].content.trim().toLowerCase() === 'đúng' &&
        qOptions[1].content.trim().toLowerCase() === 'sai';
      let nextOpts = qOptions.length >= 2 && !isCurrentlyTF ? reindexOptions(qOptions) : createEmptyOptions();
      if (nextType === 'SINGLE_CHOICE') {
        const firstCorrectIdx = nextOpts.findIndex((o) => o.isCorrect);
        nextOpts = nextOpts.map((o, idx) => ({
          ...o,
          isCorrect: firstCorrectIdx >= 0 && idx === firstCorrectIdx,
        }));
      }
      setQOptions(nextOpts);
      setInteractionConfig(null);
      return;
    }

    if (nextType === 'TRUE_FALSE_GROUP') {
      setInteractionConfig(createDefaultTrueFalseGroupConfig());
    } else if (nextType === 'MATCHING') {
      setInteractionConfig(createDefaultMatchingConfig());
    } else if (nextType === 'FILL_BLANK') {
      setInteractionConfig(createDefaultFillBlankConfig());
    } else if (nextType === 'ORDERING') {
      setInteractionConfig(createDefaultOrderingConfig());
    } else if (nextType === 'ESSAY' || nextType === 'FILE_UPLOAD') {
      setInteractionConfig(createDefaultEssayUploadConfig(nextType));
    } else {
      setInteractionConfig(null);
    }
  };

  const insertPlaceholderAtCursor = (token: string) => {
    setIsDirty(true);
    const el = contentRef.current;
    if (!el) {
      setQContent((prev) => (prev.trim() ? `${prev} ${token}` : token));
      return;
    }
    const start = el.selectionStart ?? qContent.length;
    const end = el.selectionEnd ?? qContent.length;
    const next = `${qContent.slice(0, start)}${token}${qContent.slice(end)}`;
    setQContent(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleUploadImage = async (file?: File) => {
    if (!file) return;
    setMediaError(null);
    setUploadingImage(true);
    try {
      const res = await uploadQuestionBankMedia(file, 'image');
      setImageUrl(res.objectKey);
      setIsDirty(true);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Tải hình ảnh thất bại.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleUploadAudio = async (file?: File) => {
    if (!file) return;
    setMediaError(null);
    setUploadingAudio(true);
    try {
      const res = await uploadQuestionBankMedia(file, 'audio');
      setAudioUrl(res.objectKey);
      setIsDirty(true);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Tải tệp âm thanh thất bại.');
    } finally {
      setUploadingAudio(false);
    }
  };

  const requestedClass = classesQuery.data?.find(c => c.id === (isEditMode ? sourceQuestion?.classId : initialClassParam));
  if (requestedClass?.status === 'ARCHIVED') return <ArchivedClassNotice />;
  if (subjectsQuery.isError) return <QueryError query={subjectsQuery} label="môn học" />;
  if (subjectsQuery.isLoading || (Boolean(sourceQuestionId) && questionQuery.isLoading)) {
    return (
      <div className="mx-auto min-w-0 max-w-5xl space-y-5 pb-12">
        <Skeleton className="h-16 w-full rounded-2xl" />
        <Skeleton className="h-96 w-full rounded-2xl" />
      </div>
    );
  }

  if (isEditMode && questionQuery.isError) {
    return (
      <div className="mx-auto min-w-0 max-w-3xl space-y-4 rounded-2xl border border-rose-200 bg-white p-6 shadow-xs">
        <div className="flex items-start gap-3 text-rose-700">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <h1 className="text-base font-bold text-slate-900">Không thể tải thông tin câu hỏi</h1>
            <p className="mt-1 text-sm text-slate-600">
              {isApiError(questionQuery.error)
                ? questionQuery.error.message
                : 'Câu hỏi không tồn tại hoặc bạn không có quyền chỉnh sửa.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={backNav.goBack}>
            Quay lại danh sách
          </Button>
          <Button variant="soft" onClick={() => void questionQuery.refetch()}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Thử lại
          </Button>
        </div>
      </div>
    );
  }

  if (availableSubjects.length === 0) {
    return (
      <EmptyState
        title="Chưa có môn học nào"
        description={
          isAdmin
            ? 'Hệ thống chưa có môn học khả dụng để biên soạn câu hỏi.'
            : 'Bạn cần tạo ít nhất một lớp học để biên soạn câu hỏi theo môn tương ứng.'
        }
        action={
          !isAdmin ? (
            <Button onClick={() => navigate('/classes')}>Đi tới Lớp học</Button>
          ) : undefined
        }
      />
    );
  }

  if (isEditMode && questionQuery.data && !isAdmin) {
    const qData = questionQuery.data;
    const isReadOnlySubject =
      qData.canWrite === false || !writableSubjects.some((s) => s.id === qData.subjectId);
    if (qData.canEdit === false || isReadOnlySubject) {
      return (
        <div className="mx-auto min-w-0 max-w-3xl space-y-4 rounded-2xl border border-amber-200 bg-white p-6 shadow-xs dark:border-amber-500/30 dark:bg-[#131A24]">
          <div className="flex items-start gap-3 text-amber-700 dark:text-amber-300">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <h1 className="text-base font-bold text-slate-900 dark:text-white">
                Không có quyền chỉnh sửa câu hỏi này
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                {isReadOnlySubject
                  ? 'Chế độ chỉ xem: các lớp thuộc môn học này đã lưu trữ hoặc bạn không giảng dạy môn này.'
                  : 'Bạn chỉ có thể chỉnh sửa câu hỏi do chính mình tạo trong môn học đang giảng dạy.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => navigate('/question-bank')}>
              Quay lại Ngân hàng câu hỏi
            </Button>
            {isReadOnlySubject && (
              <Button variant="primary" onClick={() => navigate('/classes')}>
                Đi tới Lớp học
              </Button>
            )}
          </div>
        </div>
      );
    }
  }

  if (!isEditMode && !isAdmin) {
    const explicitSubjectId = initialSubjectParam || sourceQuestion?.subjectId || '';
    const explicitSubject = explicitSubjectId
      ? availableSubjects.find((s) => s.id === explicitSubjectId)
      : undefined;
    const isExplicitReadOnly = Boolean(explicitSubject && explicitSubject.canWrite === false);

    if (writableSubjects.length === 0 || isExplicitReadOnly) {
      return (
        <EmptyState
          title="Chỉ xem — không thể tạo câu hỏi"
          description={
            isExplicitReadOnly
              ? `Tất cả lớp thuộc môn ${explicitSubject?.name ?? ''} đã lưu trữ. Hãy khôi phục hoặc tạo lớp đang hoạt động để thêm câu hỏi mới.`
              : 'Bạn hiện chỉ có lớp đã lưu trữ. Hãy khôi phục hoặc tạo ít nhất một lớp đang hoạt động để tạo câu hỏi mới.'
          }
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="secondary" onClick={() => navigate('/question-bank')}>
                Quay lại Ngân hàng câu hỏi
              </Button>
              <Button variant="primary" onClick={() => navigate('/classes')}>
                Đi tới Lớp học
              </Button>
            </div>
          }
        />
      );
    }
  }

  const difficultyOptions = [1, 2, 3];
  if (qDiff > 3 && !difficultyOptions.includes(qDiff)) {
    difficultyOptions.push(qDiff);
  }

  return (
    <div className="mx-auto min-w-0 max-w-5xl space-y-6 pb-12">
      {/* Compact Header Bar */}
      <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.05)] sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={handleBack}
              aria-label="Quay lại ngân hàng câu hỏi"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-indigo-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
                {isEditMode ? 'Chỉnh sửa câu hỏi' : 'Tạo câu hỏi mới'}
              </h1>
              <p className="truncate text-xs text-slate-500">
                {isEditMode
                  ? 'Cập nhật nội dung, đáp án và lời giải cho câu hỏi trong ngân hàng.'
                  : 'Chọn chủ đề, nhập câu hỏi và kiểm tra đáp án.'}
              </p>
            </div>
          </div>

          <Button size="sm" variant="soft" onClick={() => setPreviewOpen(true)} className="shrink-0">
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            Xem trước
          </Button>
        </div>
      </div>

      {/* Seamless Hanzi4U Card */}
      <section className="min-w-0 rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] sm:p-6 space-y-5">
        {/* Layer 1: Subject, Topic, Difficulty & Visibility */}
        <div className="flex min-w-0 flex-wrap items-center gap-2.5 border-b border-slate-100 pb-4">
          <span className="inline-flex h-9 shrink-0 items-center rounded-xl bg-slate-900 px-3 font-mono-num text-xs font-bold text-white">
            {isEditMode && questionId ? `#${questionId.slice(0, 6)}` : 'Mới'}
          </span>

          <div className="flex min-w-0 w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            {useClassSelector ? (
              <select
                id="qe-class"
                aria-label="Lớp học"
                value={effectiveClassId}
                disabled={isEditMode}
                onChange={(e) => {
                  const nextCls = teachingClasses.find((c) => c.id === e.target.value);
                  setClassId(e.target.value);
                  if (nextCls?.subjectId) setSubjectId(nextCls.subjectId);
                  setTopicId('');
                  setIsDirty(true);
                }}
                className="h-9 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-50 disabled:text-slate-500 sm:w-auto sm:max-w-[230px]"
              >
                <ClassOptions classes={teachingClasses} admin={isAdmin} userId={user?.id} />
              </select>
            ) : (
              <select
                id="qe-subject"
                aria-label="Môn học"
                value={effectiveSubjectId}
                disabled={isEditMode}
                onChange={(e) => {
                  setSubjectId(e.target.value);
                  setTopicId('');
                  setIsDirty(true);
                }}
                className="h-9 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-50 disabled:text-slate-500 sm:w-auto sm:max-w-[210px]"
              >
                {(isEditMode ? availableSubjects : writableSubjects).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            )}

            <select
              id="qe-topic"
              aria-label="Chủ đề kiến thức"
              value={effectiveTopicId}
              disabled={multiTopic || topicsQuery.isLoading || topics.length === 0}
              onChange={(e) => {
                setTopicId(e.target.value);
                setIsDirty(true);
              }}
              className="h-9 sm:h-10 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-50 disabled:text-slate-500 sm:w-auto sm:max-w-[220px]"
            >
              {topics.length === 0 ? (
                <option value="">Chưa có chủ đề cho môn này</option>
              ) : (
                topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {'— '.repeat(Math.max(0, t.depth - 1))}
                    {t.name}
                  </option>
                ))
              )}
            </select>

            <QuestionTypePicker
              id="qe-type"
              value={interactionType}
              onChange={handleSelectInteractionType}
              ariaLabel="Dạng câu hỏi"
              className="w-full sm:w-auto sm:max-w-[245px]"
            />
          </div>

          <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
            <div
              className="inline-flex h-9 items-center gap-0.5 rounded-xl border border-slate-200 bg-slate-50/70 px-1"
              role="group"
              aria-label="Mức độ khó"
            >
              {difficultyOptions.map((lvl) => {
                const selected = qDiff === lvl;
                return (
                  <button
                    key={lvl}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setQDiff(lvl);
                      setIsDirty(true);
                    }}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      selected
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:bg-white hover:text-slate-900'
                    }`}
                  >
                    {getDifficultyText(lvl)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {attemptedSubmit && missingTopic && (
          <p role="alert" className="text-xs font-medium text-rose-600">
            Vui lòng chọn chủ đề kiến thức trước khi lưu.
          </p>
        )}
        {multiTopic && (
          <p className="text-xs text-slate-500">
            Câu hỏi nhiều chủ đề giữ nguyên phân bổ trọng số hiện có.
          </p>
        )}

        {/* Layer 2: Question Content */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="qe-content" className="block text-sm font-semibold text-slate-800">
              Nội dung câu hỏi <span className="text-rose-500">*</span>
            </label>
            {interactionType === 'FILL_BLANK' && (() => {
              const fbCfg = (interactionConfig as FillBlankConfig | null) ?? createDefaultFillBlankConfig();
              const nextBlankIdx = (fbCfg.blanks ?? []).reduce((m, b) => Math.max(m, b.index), 0) + 1;
              return (
                <button
                  type="button"
                  onClick={() => {
                    const token = `{{${nextBlankIdx}}}`;
                    const nextBlank = {
                      id: `b-${Date.now()}-${nextBlankIdx}`,
                      index: nextBlankIdx,
                      acceptedAnswers: [''],
                      caseSensitive: false,
                    };
                    setInteractionConfig({
                      blanks: [...(fbCfg.blanks ?? []), nextBlank],
                    });
                    insertPlaceholderAtCursor(token);
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-indigo-600 px-3 py-1 text-xs font-semibold text-white shadow-2xs transition hover:bg-indigo-700"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Chèn chỗ trống {`{{${nextBlankIdx}}}`}
                </button>
              );
            })()}
          </div>
          <textarea
            ref={contentRef}
            id="qe-content"
            rows={4}
            value={qContent}
            onChange={(e) => {
              setQContent(e.target.value);
              setIsDirty(true);
            }}
            placeholder={
              interactionType === 'FILL_BLANK'
                ? 'Ví dụ: Trong SQL, từ khóa {{1}} dùng để lọc nhóm sau {{2}}.'
                : 'Nhập đề bài…'
            }
            className="min-h-[96px] w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
          />
          {(attemptedSubmit || isDirty) && missingContent && (
            <p role="alert" className="text-xs font-medium text-rose-600">
              Nội dung câu hỏi không được để trống.
            </p>
          )}
        </div>

        {/* Layer 3: 2-Column Media Illustration Box */}
        <div className="grid min-w-0 grid-cols-1 gap-4 rounded-xl border border-slate-200/60 bg-slate-50/80 p-3.5 md:grid-cols-2">
          <div className="min-w-0 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <ImageIcon className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
              <span>Hình ảnh minh họa (tùy chọn)</span>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <input
                type="text"
                disabled={uploadingImage}
                aria-label="Link hình ảnh minh họa"
                value={imageUrl}
                onChange={(e) => {
                  setImageUrl(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="Link hình ảnh hoặc tải lên..."
                className="h-9 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-60"
              />
              <input
                ref={imageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleUploadImage(file);
                }}
              />
              <button
                type="button"
                disabled={uploadingImage}
                aria-label="Tải hình ảnh minh họa"
                onClick={() => imageInputRef.current?.click()}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                <span>{uploadingImage ? 'Đang tải…' : 'Tải'}</span>
              </button>
            </div>
            {imageUrl.trim() && (
              <div className="relative inline-flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-2">
                {isUploadedObjectKey(imageUrl) ? (
                  <RichContentRenderer
                    content={serializeRichContent('', [], [], { imageUrl })}
                    classId=""
                    compact
                  />
                ) : (
                  <img
                    src={imageUrl.trim()}
                    alt="Xem trước hình ảnh minh họa"
                    className="max-h-24 w-auto max-w-[200px] rounded-lg object-contain"
                  />
                )}
                <button
                  type="button"
                  aria-label="Xóa hình ảnh minh họa"
                  onClick={() => {
                    setImageUrl('');
                    setIsDirty(true);
                  }}
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-rose-100 hover:text-rose-700"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          <div className="min-w-0 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Volume2 className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
              <span>Âm thanh / Tệp minh họa (tùy chọn)</span>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <input
                type="text"
                disabled={uploadingAudio}
                aria-label="Link âm thanh minh họa"
                value={audioUrl}
                onChange={(e) => {
                  setAudioUrl(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="Link file audio hoặc tải lên..."
                className="h-9 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-60"
              />
              <input
                ref={audioInputRef}
                type="file"
                accept="audio/mpeg,audio/wav,audio/mp4,audio/ogg,.mp3,.wav,.m4a,.ogg,.pdf,.docx"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleUploadAudio(file);
                }}
              />
              <button
                type="button"
                disabled={uploadingAudio}
                aria-label="Tải âm thanh minh họa"
                onClick={() => audioInputRef.current?.click()}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                <span>{uploadingAudio ? 'Đang tải…' : 'Tải'}</span>
              </button>
            </div>
            {audioUrl.trim() && (
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  {isAudioMediaUrl(audioUrl) && !isUploadedObjectKey(audioUrl) ? (
                    <audio
                      controls
                      preload="metadata"
                      src={audioUrl.trim()}
                      aria-label="Nghe thử âm thanh minh họa"
                      className="h-8 w-full"
                    />
                  ) : (
                    <QuestionAudioOrFilePreview classId="" url={audioUrl.trim()} />
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Xóa âm thanh minh họa"
                  onClick={() => {
                    setAudioUrl('');
                    setIsDirty(true);
                  }}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-slate-500 ring-1 ring-slate-200 transition hover:bg-rose-50 hover:text-rose-700"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </div>

        {mediaError && (
          <p role="alert" className="text-xs font-medium text-rose-600">
            {mediaError}
          </p>
        )}

        {/* Layer 4: Type-specific Answer / Interaction Editor */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-slate-800">
              Cấu hình đáp án &amp; tương tác <span className="text-rose-500">*</span>
            </p>
            {(interactionType === 'SINGLE_CHOICE' || interactionType === 'MULTI_CHOICE') && (
              <span className="text-xs text-slate-500">
                {interactionType === 'SINGLE_CHOICE'
                  ? 'Chọn đúng 1 đáp án đúng'
                  : 'Chọn từ 1 đáp án đúng trở lên (hỗ trợ chấm từng phần)'}
              </span>
            )}
          </div>

          {interactionType === 'TRUE_FALSE' && (
            <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Đáp án Đúng Sai">
              {([
                { idx: 0, label: '✓ Đúng' },
                { idx: 1, label: '✗ Sai' },
              ] as const).map(({ idx, label }) => {
                const selected = Boolean(qOptions[idx]?.isCorrect);
                return (
                  <button
                    key={label}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      setIsDirty(true);
                      setQOptions([
                        { label: 'A', content: 'Đúng', isCorrect: idx === 0, position: 1 },
                        { label: 'B', content: 'Sai', isCorrect: idx === 1, position: 2 },
                      ]);
                    }}
                    className={`inline-flex min-w-[140px] items-center gap-2.5 rounded-xl border px-4 py-2.5 text-sm transition-all ${
                      selected
                        ? 'border-emerald-400 bg-emerald-50/75 font-semibold text-emerald-700 ring-2 ring-emerald-500/15'
                        : 'border-slate-200 bg-white font-medium text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                        selected ? 'border-emerald-600 bg-white' : 'border-slate-300 bg-white'
                      }`}
                    >
                      {selected && <span className="h-2 w-2 rounded-full bg-emerald-600" />}
                    </span>
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {(interactionType === 'SINGLE_CHOICE' || interactionType === 'MULTI_CHOICE') && (
            <div className="space-y-3">
              <div className="space-y-2">
                {qOptions.map((opt, idx) => (
                  <div
                    key={`${opt.label}-${idx}`}
                    className={`flex min-w-0 flex-col gap-2.5 rounded-xl border p-3 transition-colors sm:flex-row sm:items-start ${
                      opt.isCorrect
                        ? 'border-emerald-300 bg-emerald-50/50'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 pt-1">
                      <input
                        type={interactionType === 'SINGLE_CHOICE' ? 'radio' : 'checkbox'}
                        name="correct-option"
                        aria-label={`Đáp án ${opt.label} đúng`}
                        checked={opt.isCorrect}
                        onChange={(e) => {
                          setIsDirty(true);
                          setQOptions((prev) =>
                            prev.map((o, i) =>
                              interactionType === 'SINGLE_CHOICE'
                                ? { ...o, isCorrect: i === idx }
                                : i === idx
                                  ? { ...o, isCorrect: e.target.checked }
                                  : o,
                            ),
                          );
                        }}
                        className="h-4 w-4 accent-emerald-600"
                      />
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono-num text-xs font-bold ${
                          opt.isCorrect
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {opt.label}
                      </span>
                    </div>

                    <textarea
                      rows={1}
                      aria-label={`Nội dung đáp án ${opt.label}`}
                      value={opt.content}
                      onChange={(e) => {
                        setIsDirty(true);
                        setQOptions((prev) =>
                          prev.map((o, i) => (i === idx ? { ...o, content: e.target.value } : o)),
                        );
                      }}
                      placeholder={`Nội dung đáp án ${opt.label}…`}
                      className="min-h-[40px] min-w-0 flex-1 resize-y rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-300 focus:bg-white focus:outline-none"
                    />

                    <button
                      type="button"
                      aria-label={`Xóa phương án ${opt.label}`}
                      disabled={qOptions.length <= 2}
                      onClick={() => {
                        setIsDirty(true);
                        setQOptions((prev) => reindexOptions(prev.filter((_, i) => i !== idx)));
                      }}
                      className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>

              {(attemptedSubmit || isDirty) && hasEmptyOption && (
                <p role="alert" className="text-xs font-medium text-rose-600">
                  Tất cả phương án trả lời không được để trống.
                </p>
              )}
              {(attemptedSubmit || isDirty) && invalidCorrectCount && (
                <p role="alert" className="text-xs font-medium text-rose-600">
                  {interactionType === 'SINGLE_CHOICE'
                    ? 'Vui lòng chọn đúng 1 đáp án đúng.'
                    : 'Vui lòng chọn ít nhất 1 đáp án đúng.'}
                </p>
              )}

              <button
                type="button"
                onClick={() => {
                  setIsDirty(true);
                  setQOptions((prev) =>
                    reindexOptions([
                      ...prev,
                      {
                        label: String.fromCharCode(65 + prev.length),
                        content: '',
                        isCorrect: false,
                        position: prev.length + 1,
                      },
                    ]),
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Thêm phương án
              </button>
            </div>
          )}

          {interactionType === 'TRUE_FALSE_GROUP' && (
            <TrueFalseGroupEditor
              value={(interactionConfig as TrueFalseGroupConfig | null) ?? createDefaultTrueFalseGroupConfig()}
              onChange={(next) => {
                setInteractionConfig(next);
                setIsDirty(true);
              }}
            />
          )}

          {interactionType === 'MATCHING' && (
            <MatchingEditor
              value={(interactionConfig as MatchingConfig | null) ?? createDefaultMatchingConfig()}
              onChange={(next) => {
                setInteractionConfig(next);
                setIsDirty(true);
              }}
            />
          )}

          {interactionType === 'FILL_BLANK' && (
            <FillBlankEditor
              showAddButton={false}
              value={(interactionConfig as FillBlankConfig | null) ?? createDefaultFillBlankConfig()}
              onInsertPlaceholder={insertPlaceholderAtCursor}
              onChange={(next) => {
                setInteractionConfig(next);
                setIsDirty(true);
              }}
            />
          )}

          {interactionType === 'ORDERING' && (
            <OrderingEditor
              value={(interactionConfig as OrderingConfig | null) ?? createDefaultOrderingConfig()}
              onChange={(next) => {
                setInteractionConfig(next);
                setIsDirty(true);
              }}
            />
          )}

          {interactionType === 'SHORT_ANSWER' && (
            <div className="space-y-4">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-700">
                    Các đáp án chấp nhận tự động
                  </p>
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Khớp tự động (không phân biệt hoa thường)
                  </span>
                </div>

                <div className="space-y-2">
                  {acceptedList.map((ans, idx) => (
                    <div key={idx} className="flex min-w-0 items-center gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 font-mono-num text-xs font-bold text-slate-600">
                        {idx + 1}
                      </span>
                      <input
                        type="text"
                        aria-label={`Đáp án chấp nhận ${idx + 1}`}
                        value={ans}
                        onChange={(e) => {
                          setIsDirty(true);
                          setAcceptedList((prev) =>
                            prev.map((item, i) => (i === idx ? e.target.value : item)),
                          );
                        }}
                        placeholder="Nhập đáp án đúng chấp nhận (ví dụ: HAVING)…"
                        className="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                      <button
                        type="button"
                        aria-label={`Xóa đáp án chấp nhận ${idx + 1}`}
                        onClick={() => {
                          setIsDirty(true);
                          setAcceptedList((prev) =>
                            prev.length <= 1 ? [''] : prev.filter((_, i) => i !== idx),
                          );
                        }}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600 transition hover:bg-rose-100"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setIsDirty(true);
                    setAcceptedList((prev) => [...prev, '']);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Thêm đáp án chấp nhận
                </button>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="qe-rubric" className="block text-sm font-medium text-slate-800">
                  Tiêu chí chấm điểm
                </label>
                <textarea
                  id="qe-rubric"
                  rows={3}
                  value={qRubric}
                  onChange={(e) => {
                    setQRubric(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder="Hướng dẫn tiêu chí chấm tay khi bài làm học sinh cần xem xét thêm…"
                  className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
                />
              </div>

              {(attemptedSubmit || isDirty) && missingShortCriteria && (
                <p role="alert" className="text-xs font-medium text-rose-600">
                  Vui lòng nhập ít nhất 1 đáp án chấp nhận hoặc tiêu chí chấm điểm.
                </p>
              )}
            </div>
          )}

          {(interactionType === 'ESSAY' || interactionType === 'FILE_UPLOAD') && (
            <EssayUploadEditor
              mode={interactionType}
              value={(interactionConfig as EssayUploadConfig | null) ?? createDefaultEssayUploadConfig(interactionType)}
              onChange={(next) => {
                setInteractionConfig(next);
                setIsDirty(true);
              }}
              rubric={qRubric}
              onRubricChange={(val) => {
                setQRubric(val);
                setIsDirty(true);
              }}
            />
          )}

          {(attemptedSubmit || isDirty) && interactiveError && (
            <p role="alert" className="text-xs font-medium text-rose-600">
              {interactiveError}
            </p>
          )}
        </div>

        {/* Layer 5: Detailed Explanation */}
        <div className="space-y-1.5 border-t border-slate-100 pt-4">
          <label htmlFor="qe-explanation" className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
            <Lightbulb className="h-4 w-4 text-amber-500" aria-hidden="true" />
            <span>Lời giải thích chi tiết (học sinh xem sau khi nộp bài)</span>
          </label>
          <textarea
            id="qe-explanation"
            rows={3}
            value={qExplanation}
            onChange={(e) => {
              setQExplanation(e.target.value);
              setIsDirty(true);
            }}
            placeholder="Nhập phân tích hoặc giải thích vì sao đáp án đúng…"
            className="min-h-[84px] w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
          />
        </div>

        {/* Bottom Action Bar */}
        <div
          data-testid="question-editor-bottom-actions"
          className="draft-actions mt-6 flex flex-wrap items-center justify-between gap-2"
        >
          <Button
            size="md"
            variant="secondary"
            onClick={handleBack}
            className="h-auto rounded-lg px-3 py-2 sm:w-auto"
          >
            Hủy / Quay lại
          </Button>

          <div className="flex flex-wrap items-center gap-2">
            {isDirty && <span className="draft-note" role="status">Chưa lưu</span>}
            {!isEditMode && (
              <Button
                size="md"
                variant="soft"
                loading={saveMut.isPending && saveMut.variables === 'next'}
                disabled={saveMut.isPending}
                onClick={() => handleTriggerSave('next')}
                className="h-auto rounded-lg px-3 py-2 font-medium sm:w-auto"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Lưu &amp; tạo câu tiếp
              </Button>
            )}

            <Button
              size="md"
              variant="primary"
              loading={saveMut.isPending && saveMut.variables === 'exit'}
              disabled={saveMut.isPending}
              onClick={() => handleTriggerSave('exit')}
              className="h-auto rounded-lg px-3 py-2 font-semibold shadow-sm sm:w-auto"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {isEditMode ? 'Cập nhật câu hỏi' : 'Lưu câu hỏi'}
            </Button>
          </div>
        </div>
      </section>

      {/* Session Created Questions */}
      {!isEditMode && sessionCreated.length > 0 && (
        <section className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">
              Câu hỏi vừa tạo trong phiên này ({sessionCreated.length})
            </h2>
            <span className="text-xs text-slate-500">
              Kiểm tra nhanh câu vừa nhập hoặc mở trang chi tiết.
            </span>
          </div>

          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/70 bg-slate-50/40">
            {sessionCreated.map((item, idx) => (
              <div
                key={item.id ?? idx}
                className="flex flex-col justify-between gap-3 p-3.5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.subjectCode && (
                      <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                        {item.subjectCode}
                      </span>
                    )}
                    <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      {formatQuestionTypeLabel(String(item.interactionType ?? item.type ?? 'SINGLE'))}
                    </span>
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                      {getDifficultyText(item.difficulty)}
                    </span>
                  </div>
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {getRichContentSummary(item.content)}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSessionPreviewItem(item)}
                    className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-700 transition hover:bg-sky-100"
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    Xem
                  </button>
                  {item.id && (
                    <Link
                      to={`/question-bank/${item.id}/edit`}
                      className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700 transition hover:bg-amber-100"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Sửa
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Live Preview Modal */}
      <Modal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title="Xem trước câu hỏi (góc nhìn học sinh)"
        maxWidth="max-w-3xl"
        footer={
          <Button variant="secondary" onClick={() => setPreviewOpen(false)}>
            Đóng xem trước
          </Button>
        }
      >
        <QuestionPreviewCard question={currentPreviewData} defaultShowAnswer={false} />
      </Modal>

      {/* Session Item Quick Preview Modal */}
      <Modal
        open={Boolean(sessionPreviewItem)}
        onClose={() => setSessionPreviewItem(null)}
        title="Xem nhanh câu hỏi vừa tạo"
        maxWidth="max-w-3xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSessionPreviewItem(null)}>
              Đóng
            </Button>
            {sessionPreviewItem?.id && (
              <Button
                variant="primary"
                onClick={() => {
                  const targetId = sessionPreviewItem.id;
                  setSessionPreviewItem(null);
                  const classSuffix = effectiveClassId ? `?classId=${encodeURIComponent(effectiveClassId)}` : '';
                  navigate(`/question-bank/${targetId}${classSuffix}`);
                }}
              >
                Mở trang chi tiết
              </Button>
            )}
          </>
        }
      >
        {sessionPreviewItem && <QuestionPreviewCard question={sessionPreviewItem} defaultShowAnswer />}
      </Modal>

      <ConfirmDialog
        open={leaveConfirmOpen}
        title="Rời khỏi trang khi chưa lưu?"
        danger
        confirmLabel="Rời trang"
        description="Các thay đổi bạn vừa nhập sẽ bị mất nếu quay lại danh sách bây giờ."
        onClose={() => setLeaveConfirmOpen(false)}
        onConfirm={() => {
          setLeaveConfirmOpen(false);
          backNav.goBack();
        }}
      />
    </div>
  );
}
