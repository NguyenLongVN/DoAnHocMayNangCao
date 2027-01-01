import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Image as ImageIcon,
  Lock,
  Plus,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AssignmentQuestionDto,
  AssignmentQuestionOptionDto,
  AssignmentQuestionType,
  QuestionImageRef,
} from '../../types/assignment';
import {
  isAudioMediaUrl,
  isUploadedObjectKey,
  parseRichContent,
  serializeRichContent,
  type AttachmentFileRef,
} from '../../lib/richContent';
import { presignAndUploadFile, uploadQuestionBankMedia, uploadQuestionImage } from '../../lib/upload';
import {
  createDefaultEssayUploadConfig,
  createDefaultFillBlankConfig,
  createDefaultMatchingConfig,
  createDefaultOrderingConfig,
  createDefaultTrueFalseGroupConfig,
  type EssayUploadConfig,
  type FillBlankConfig,
  type InteractionConfig,
  type InteractionType,
  type MatchingConfig,
  type OrderingConfig,
  type TrueFalseGroupConfig,
} from '../../types/interaction';
import { QuestionAudioOrFilePreview, RichContentRenderer } from '../assignment/RichContentRenderer';
import { QuestionTypePicker } from '../question/QuestionTypePicker';
import {
  EssayUploadEditor,
  FillBlankEditor,
  MatchingEditor,
  OrderingEditor,
  TrueFalseGroupEditor,
} from '../question/InteractionEditors';
import { Textarea } from '../ui/Primitives';

export type BuilderQuestionKind =
  | 'SINGLE'
  | 'TRUE_FALSE_PRESET'
  | 'MULTI'
  | 'TRUE_FALSE_GROUP'
  | 'MATCHING'
  | 'FILL_BLANK'
  | 'ORDERING'
  | 'SHORT'
  | 'ESSAY'
  | 'FILE';

export interface BuilderTopicOption {
  id: string;
  name: string;
  depth?: number;
}

export interface BuilderQuestionDraft {
  localId: string;
  sectionId: string;
  /** DB id when synced as AssignmentQuestion */
  assignmentQuestionId?: string;
  /** DB id in QuestionBank */
  questionBankId?: string;
  sourceQuestionId?: string | null;
  rowVersion?: number;
  /** True when inserted from QuestionBank (for badge & editability rules) */
  isFromBank?: boolean;
  /** True when owned by another teacher (SHARED) so inline content cannot be patched */
  isReadOnlyBank?: boolean;
  topicId: string;
  difficulty: number;
  kind: BuilderQuestionKind;
  interactionConfig?: InteractionConfig | null;
  content: string;
  imageUrl?: string;
  audioUrl?: string;
  existingImages?: QuestionImageRef[];
  existingAttachments?: AttachmentFileRef[];
  options: AssignmentQuestionOptionDto[];
  acceptedAnswers: string[];
  gradingRubric: string;
  explanation: string;
  maxPoints: number;
  /** Preserved multi-topic weights if question already had > 1 topic in QuestionBank */
  existingTopics?: Array<{ topicId: string; weight: number }>;
}

export interface ExamSection {
  id: string;
  title: string;
  instructions: string;
}

export function hydrateDraftContentFields(raw?: string | null): {
  content: string;
  imageUrl: string;
  audioUrl: string;
  existingImages: QuestionImageRef[];
  existingAttachments: AttachmentFileRef[];
} {
  const parsed = parseRichContent(raw);
  let imageUrl = parsed.mediaImageUrl ?? '';
  let existingImages = parsed.images;
  if (!imageUrl && existingImages.length > 0) {
    imageUrl = existingImages[0].objectKey;
    existingImages = existingImages.slice(1);
  }
  return {
    content: parsed.text,
    imageUrl,
    audioUrl: parsed.mediaAudioUrl ?? '',
    existingImages,
    existingAttachments: parsed.attachments ?? [],
  };
}

export function serializeDraftContentFields(draft: BuilderQuestionDraft): string {
  return serializeRichContent(
    draft.content,
    draft.existingImages ?? [],
    draft.existingAttachments ?? [],
    {
      imageUrl: draft.imageUrl,
      audioUrl: draft.audioUrl,
    },
  );
}

export function isTrueFalseOptionSet(options?: Array<{ content: string }> | null): boolean {
  if (!options || options.length !== 2) return false;
  const a = options[0].content.trim().toLowerCase();
  const b = options[1].content.trim().toLowerCase();
  return (a === 'đúng' && b === 'sai') || (a === 'sai' && b === 'đúng');
}

export function detectBuilderKind(
  backendType: string,
  options?: Array<{ content: string }> | null,
  interactionType?: string | null,
): BuilderQuestionKind {
  if (interactionType) {
    const it = interactionType.trim().toUpperCase();
    if (it === 'TRUE_FALSE_GROUP') return 'TRUE_FALSE_GROUP';
    if (it === 'MATCHING') return 'MATCHING';
    if (it === 'FILL_BLANK') return 'FILL_BLANK';
    if (it === 'ORDERING') return 'ORDERING';
    if (it === 'TRUE_FALSE') return 'TRUE_FALSE_PRESET';
    if (it === 'MULTI_CHOICE') return 'MULTI';
    if (it === 'SHORT_ANSWER') return 'SHORT';
    if (it === 'ESSAY') return 'ESSAY';
    if (it === 'FILE_UPLOAD') return 'FILE';
    if (it === 'SINGLE_CHOICE') return isTrueFalseOptionSet(options) ? 'TRUE_FALSE_PRESET' : 'SINGLE';
  }
  const upper = backendType.trim().toUpperCase();
  if (upper === 'TRUE_FALSE') return 'TRUE_FALSE_PRESET';
  if (upper === 'SINGLE' && isTrueFalseOptionSet(options)) return 'TRUE_FALSE_PRESET';
  if (upper === 'MULTI') return 'MULTI';
  if (upper === 'SHORT') return 'SHORT';
  if (upper === 'ESSAY') return 'ESSAY';
  if (upper === 'FILE') return 'FILE';
  return 'SINGLE';
}

export function builderKindToInteractionType(kind: BuilderQuestionKind): InteractionType {
  switch (kind) {
    case 'TRUE_FALSE_PRESET':
      return 'TRUE_FALSE';
    case 'MULTI':
      return 'MULTI_CHOICE';
    case 'TRUE_FALSE_GROUP':
      return 'TRUE_FALSE_GROUP';
    case 'MATCHING':
      return 'MATCHING';
    case 'FILL_BLANK':
      return 'FILL_BLANK';
    case 'ORDERING':
      return 'ORDERING';
    case 'SHORT':
      return 'SHORT_ANSWER';
    case 'ESSAY':
      return 'ESSAY';
    case 'FILE':
      return 'FILE_UPLOAD';
    default:
      return 'SINGLE_CHOICE';
  }
}

export function interactionTypeToBuilderKind(type: InteractionType): BuilderQuestionKind {
  switch (type) {
    case 'TRUE_FALSE':
      return 'TRUE_FALSE_PRESET';
    case 'MULTI_CHOICE':
      return 'MULTI';
    case 'TRUE_FALSE_GROUP':
      return 'TRUE_FALSE_GROUP';
    case 'MATCHING':
      return 'MATCHING';
    case 'FILL_BLANK':
      return 'FILL_BLANK';
    case 'ORDERING':
      return 'ORDERING';
    case 'SHORT_ANSWER':
      return 'SHORT';
    case 'ESSAY':
      return 'ESSAY';
    case 'FILE_UPLOAD':
      return 'FILE';
    default:
      return 'SINGLE';
  }
}

export function createDefaultInteractionConfigForKind(kind: BuilderQuestionKind): InteractionConfig | null {
  if (kind === 'TRUE_FALSE_GROUP') return createDefaultTrueFalseGroupConfig();
  if (kind === 'MATCHING') return createDefaultMatchingConfig();
  if (kind === 'FILL_BLANK') return createDefaultFillBlankConfig();
  if (kind === 'ORDERING') return createDefaultOrderingConfig();
  if (kind === 'ESSAY') return createDefaultEssayUploadConfig('ESSAY');
  if (kind === 'FILE') return createDefaultEssayUploadConfig('FILE_UPLOAD');
  return null;
}

export function toBackendQuestionType(kind: BuilderQuestionKind): 'SINGLE' | 'MULTI' | 'SHORT' | 'ESSAY' | 'FILE' {
  if (kind === 'TRUE_FALSE_PRESET') return 'SINGLE';
  if (kind === 'TRUE_FALSE_GROUP' || kind === 'MATCHING' || kind === 'FILL_BLANK' || kind === 'ORDERING') {
    return 'MULTI';
  }
  return kind;
}

export function reindexDraftOptions(items: AssignmentQuestionOptionDto[]): AssignmentQuestionOptionDto[] {
  return items.map((opt, idx) => ({
    ...opt,
    label: String.fromCharCode(65 + idx),
    position: idx + 1,
  }));
}

export function createDefaultDraft(
  kind: BuilderQuestionKind,
  sectionId: string,
  defaultTopicId = '',
): BuilderQuestionDraft {
  const localId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (kind === 'TRUE_FALSE_PRESET') {
    return {
      localId,
      sectionId,
      topicId: defaultTopicId,
      difficulty: 1,
      kind,
      content: '',
      imageUrl: '',
      audioUrl: '',
      options: [
        { label: 'A', content: 'Đúng', isCorrect: true, position: 1 },
        { label: 'B', content: 'Sai', isCorrect: false, position: 2 },
      ],
      acceptedAnswers: [''],
      gradingRubric: '',
      explanation: '',
      maxPoints: 1,
    };
  }
  if (kind === 'SINGLE' || kind === 'MULTI') {
    return {
      localId,
      sectionId,
      topicId: defaultTopicId,
      difficulty: 1,
      kind,
      content: '',
      imageUrl: '',
      audioUrl: '',
      options: [
        { label: 'A', content: '', isCorrect: true, position: 1 },
        { label: 'B', content: '', isCorrect: false, position: 2 },
        { label: 'C', content: '', isCorrect: false, position: 3 },
        { label: 'D', content: '', isCorrect: false, position: 4 },
      ],
      acceptedAnswers: [''],
      gradingRubric: '',
      explanation: '',
      maxPoints: 1,
    };
  }
  return {
    localId,
    sectionId,
    topicId: defaultTopicId,
    difficulty: 1,
    kind,
    interactionConfig: createDefaultInteractionConfigForKind(kind),
    content: '',
    imageUrl: '',
    audioUrl: '',
    options: [],
    acceptedAnswers: [''],
    gradingRubric: '',
    explanation: '',
    maxPoints: kind === 'ESSAY' || kind === 'FILE' ? 2 : 1,
  };
}

export function parseAcceptedAnswersList(raw: AssignmentQuestionDto['acceptedAnswers'] | string | null | undefined): string[] {
  if (!raw) return [''];
  if (Array.isArray(raw)) {
    const list = raw.map((x) => String(x ?? '').trim()).filter(Boolean);
    return list.length > 0 ? list : [''];
  }
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return parseAcceptedAnswersList(parsed as AssignmentQuestionDto['acceptedAnswers']);
    } catch {
      const list = raw.split(';').map((s) => s.trim()).filter(Boolean);
      return list.length > 0 ? list : [''];
    }
  }
  if (typeof raw === 'object' && 'answers' in raw && Array.isArray(raw.answers)) {
    const list = raw.answers.map((x) => String(x ?? '').trim()).filter(Boolean);
    return list.length > 0 ? list : [''];
  }
  return [''];
}

export function parseRubricText(raw: AssignmentQuestionDto['gradingRubric'] | string | null | undefined): string {
  if (!raw) return '';
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && 'criteria' in parsed) {
        return String((parsed as { criteria?: unknown }).criteria ?? '');
      }
      return typeof parsed === 'string' ? parsed : '';
    } catch {
      return raw;
    }
  }
  if (typeof raw === 'object' && 'criteria' in raw) {
    return String(raw.criteria ?? '');
  }
  return '';
}

export function serializeDraftToAssignmentQuestion(
  draft: BuilderQuestionDraft,
  position: number,
  section?: ExamSection,
  fallbackTopicId?: string,
): AssignmentQuestionDto {
  const qType: AssignmentQuestionType = toBackendQuestionType(draft.kind);
  const interactionType = builderKindToInteractionType(draft.kind);
  const cleanedAccepted = draft.acceptedAnswers.map((s) => s.trim()).filter(Boolean);
  const isChoice = draft.kind === 'SINGLE' || draft.kind === 'TRUE_FALSE_PRESET' || draft.kind === 'MULTI';

  let interactionConfig = draft.interactionConfig ?? null;
  if (draft.kind === 'ESSAY' || draft.kind === 'FILE') {
    const base = (interactionConfig as EssayUploadConfig | null) ?? createDefaultEssayUploadConfig(draft.kind === 'FILE' ? 'FILE_UPLOAD' : 'ESSAY');
    interactionConfig = { ...base, gradingRubric: draft.gradingRubric.trim() || base.gradingRubric || null };
  }

  return {
    id: draft.assignmentQuestionId,
    sourceQuestionId: draft.sourceQuestionId ?? null,
    topicId: draft.topicId || fallbackTopicId || null,
    position,
    questionType: qType,
    interactionType,
    interactionConfig,
    content: serializeDraftContentFields(draft),
    options: isChoice
      ? reindexDraftOptions(draft.options).map((o) => ({
          id: o.id,
          label: o.label,
          content: o.content,
          isCorrect: Boolean(o.isCorrect),
          position: o.position,
          images: o.images,
        }))
      : undefined,
    acceptedAnswers: draft.kind === 'SHORT' && cleanedAccepted.length > 0 ? { answers: cleanedAccepted, caseSensitive: false, trimWhitespace: true } : null,
    gradingRubric:
      (draft.kind === 'SHORT' || draft.kind === 'ESSAY' || draft.kind === 'FILE') && draft.gradingRubric.trim()
        ? { criteria: draft.gradingRubric.trim() }
        : null,
    explanation: draft.explanation.trim() || null,
    maxPoints: Number(draft.maxPoints),
    sectionTitle: section?.title?.trim() || null,
    sectionInstructions: section?.instructions?.trim() || null,
  };
}

function seededNext(state: { s: number }): number {
  state.s = (state.s * 1664525 + 1013904223) >>> 0;
  return state.s / 4294967296;
}

function shuffleWithSeed<T>(items: T[], seedState: { s: number }): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(seededNext(seedState) * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function buildShuffledPreview(
  sections: ExamSection[],
  orderedDrafts: BuilderQuestionDraft[],
  shuffleQuestions: boolean,
  shuffleOptions: boolean,
  previewSeed: number,
): Array<{ section: ExamSection; drafts: BuilderQuestionDraft[] }> {
  const seedState = { s: (previewSeed * 2654435761) >>> 0 };
  return sections
    .map((section) => {
      let secDrafts = orderedDrafts.filter((d) => d.sectionId === section.id);
      if (previewSeed > 0 && shuffleQuestions && secDrafts.length > 1) {
        secDrafts = shuffleWithSeed(secDrafts, seedState);
      }
      if (previewSeed > 0 && shuffleOptions) {
        secDrafts = secDrafts.map((d) => {
          if (
            (d.kind === 'SINGLE' || d.kind === 'MULTI') &&
            d.options.length > 1 &&
            !isTrueFalseOptionSet(d.options)
          ) {
            return {
              ...d,
              options: reindexDraftOptions(shuffleWithSeed(d.options, seedState)),
            };
          }
          return d;
        });
      }
      return { section, drafts: secDrafts };
    })
    .filter((g) => g.drafts.length > 0);
}

interface Props {
  displayNumber: number;
  indexInSection: number;
  totalInSection: number;
  mode: 'quiz' | 'assignment';
  classId: string;
  topics: BuilderTopicOption[];
  draft: BuilderQuestionDraft;
  disabled?: boolean;
  hideTopicSelector?: boolean;
  onChange: (next: BuilderQuestionDraft) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

const QUIZ_ALLOWED_TYPES: InteractionType[] = [
  'SINGLE_CHOICE',
  'MULTI_CHOICE',
  'TRUE_FALSE',
  'TRUE_FALSE_GROUP',
  'MATCHING',
  'FILL_BLANK',
  'ORDERING',
  'SHORT_ANSWER',
  'ESSAY',
  'FILE_UPLOAD',
];

const ASSIGNMENT_ALLOWED_TYPES: InteractionType[] = QUIZ_ALLOWED_TYPES;

export function ExamQuestionCardEditor({
  displayNumber,
  indexInSection,
  totalInSection,
  mode,
  classId,
  topics,
  draft,
  disabled = false,
  hideTopicSelector = false,
  onChange,
  onMoveUp,
  onMoveDown,
  onDuplicate,
  onDelete,
}: Props) {
  const contentInputRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [uploadingOptionIdx, setUploadingOptionIdx] = useState<number | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const handleUploadOptionImage = async (optIdx: number, file?: File) => {
    if (!file || readOnlyContent) return;
    setMediaError(null);
    setUploadingOptionIdx(optIdx);
    try {
      const uploaded = classId
        ? await uploadQuestionImage(classId, file, 'QUESTION')
        : await uploadQuestionBankMedia(file, 'image');
      const nextOpts = draft.options.map((item, idx) => {
        if (idx !== optIdx) return item;
        const nextImages: QuestionImageRef[] = [
          ...(item.images ?? []),
          {
            objectKey: uploaded.objectKey,
            mimeType: uploaded.mimeType,
            sizeBytes: uploaded.sizeBytes,
            alt: file.name.replace(/\.[^.]+$/, '') || `Ảnh đáp án ${item.label}`,
            position: (item.images?.length ?? 0) + 1,
          },
        ];
        return { ...item, images: nextImages };
      });
      onChange({ ...draft, options: nextOpts });
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Tải hình ảnh đáp án thất bại.');
    } finally {
      setUploadingOptionIdx(null);
    }
  };

  const readOnlyContent = disabled || Boolean(draft.isReadOnlyBank);
  const allowedTypes = mode === 'quiz' ? QUIZ_ALLOWED_TYPES : ASSIGNMENT_ALLOWED_TYPES;

  const handleKindChange = (nextKind: BuilderQuestionKind) => {
    if (nextKind === draft.kind || readOnlyContent) return;

    if (nextKind === 'TRUE_FALSE_PRESET') {
      const hasFalseCorrect = draft.options.some((o) => o.content.trim().toLowerCase() === 'sai' && o.isCorrect);
      onChange({
        ...draft,
        kind: nextKind,
        interactionConfig: null,
        options: [
          { label: 'A', content: 'Đúng', isCorrect: !hasFalseCorrect, position: 1 },
          { label: 'B', content: 'Sai', isCorrect: hasFalseCorrect, position: 2 },
        ],
      });
      return;
    }

    if (nextKind === 'SINGLE' || nextKind === 'MULTI') {
      let nextOpts =
        draft.options.length >= 2 && !isTrueFalseOptionSet(draft.options)
          ? reindexDraftOptions(draft.options)
          : [
              { label: 'A', content: '', isCorrect: true, position: 1 },
              { label: 'B', content: '', isCorrect: false, position: 2 },
              { label: 'C', content: '', isCorrect: false, position: 3 },
              { label: 'D', content: '', isCorrect: false, position: 4 },
            ];
      if (nextKind === 'SINGLE') {
        const firstCorrect = nextOpts.findIndex((o) => o.isCorrect);
        nextOpts = nextOpts.map((o, idx) => ({
          ...o,
          isCorrect: firstCorrect >= 0 ? idx === firstCorrect : idx === 0,
        }));
      }
      onChange({
        ...draft,
        kind: nextKind,
        interactionConfig: null,
        options: nextOpts,
      });
      return;
    }

    onChange({
      ...draft,
      kind: nextKind,
      interactionConfig: createDefaultInteractionConfigForKind(nextKind),
      acceptedAnswers: draft.acceptedAnswers.length > 0 ? draft.acceptedAnswers : [''],
    });
  };

  const insertPlaceholderToken = (token: string) => {
    if (readOnlyContent) return;
    const el = contentInputRef.current;
    if (!el) {
      onChange({
        ...draft,
        content: draft.content.trim() ? `${draft.content} ${token}` : token,
      });
      return;
    }
    const start = el.selectionStart ?? draft.content.length;
    const end = el.selectionEnd ?? draft.content.length;
    const nextContent = `${draft.content.slice(0, start)}${token}${draft.content.slice(end)}`;
    onChange({ ...draft, content: nextContent });
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleUploadImage = async (file?: File) => {
    if (!file || readOnlyContent || !classId) return;
    setMediaError(null);
    setUploadingImage(true);
    try {
      const res = await uploadQuestionImage(classId, file, 'QUESTION');
      onChange({ ...draft, imageUrl: res.objectKey });
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Tải hình ảnh thất bại.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleUploadAudioOrFile = async (file?: File) => {
    if (!file || readOnlyContent || !classId) return;
    setMediaError(null);
    setUploadingAudio(true);
    try {
      const res = await presignAndUploadFile(classId, 'MATERIAL', file);
      onChange({ ...draft, audioUrl: res.objectKey });
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Tải tệp âm thanh thất bại.');
    } finally {
      setUploadingAudio(false);
    }
  };

  const imageUrlValue = draft.imageUrl ?? '';
  const audioUrlValue = draft.audioUrl ?? '';

  return (
    <article className="rounded-2xl border border-slate-200/85 bg-white p-5 sm:p-6 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] space-y-4">
      {/* Row 1: Single-row Toolbar */}
      <div className="flex min-w-0 flex-wrap items-center gap-2.5 border-b border-slate-100 pb-3.5">
        <div className="flex min-w-0 w-full flex-wrap items-center gap-2 sm:w-auto sm:gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 font-mono-num text-sm font-bold text-white">
            {displayNumber}
          </span>

          {draft.isFromBank && (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700">
              {draft.isReadOnlyBank && <Lock className="h-3 w-3" aria-hidden="true" />}
              Từ ngân hàng
            </span>
          )}

          {!hideTopicSelector && (
            <select
              aria-label={`Chủ đề câu ${displayNumber}`}
              disabled={readOnlyContent}
              value={draft.topicId}
              onChange={(e) => onChange({ ...draft, topicId: e.target.value })}
              className="h-9 sm:h-10 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-60 sm:w-auto sm:min-w-[160px] sm:max-w-[220px]"
            >
              <option value="">{mode === 'quiz' ? '-- Chọn chủ đề (*) --' : '-- Chủ đề (tùy chọn) --'}</option>
              {topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {'— '.repeat(Math.max(0, (t.depth ?? 1) - 1))}
                  {t.name}
                </option>
              ))}
            </select>
          )}

          <QuestionTypePicker
            disabled={readOnlyContent}
            ariaLabel={`Dạng câu ${displayNumber}`}
            allowedTypes={allowedTypes}
            value={builderKindToInteractionType(draft.kind)}
            onChange={(nextType) => handleKindChange(interactionTypeToBuilderKind(nextType))}
            className="w-full sm:w-auto sm:max-w-[240px]"
          />
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!disabled && (
            <div className="inline-flex h-9 items-center divide-x divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
              <button
                type="button"
                aria-label="Di chuyển lên"
                disabled={indexInSection === 0}
                onClick={onMoveUp}
                className="flex h-full w-8 items-center justify-center text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
              >
                <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Di chuyển xuống"
                disabled={indexInSection === totalInSection - 1}
                onClick={onMoveDown}
                className="flex h-full w-8 items-center justify-center text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
              >
                <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {mode === 'quiz' && (
            <div
              className="inline-flex h-9 items-center gap-0.5 rounded-xl border border-slate-200 bg-white px-1.5"
              role="group"
              aria-label={`Độ khó câu ${displayNumber}`}
            >
              {(
                [
                  [1, 'Dễ'],
                  [2, 'Trung bình'],
                  [3, 'Khó'],
                ] as const
              ).map(([lvl, label]) => (
                <button
                  key={lvl}
                  type="button"
                  disabled={readOnlyContent}
                  onClick={() => onChange({ ...draft, difficulty: lvl })}
                  className={`rounded-lg px-2 py-1 text-xs font-medium transition ${
                    draft.difficulty === lvl
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <span className="text-xs text-slate-500">Điểm:</span>
            <input
              type="number"
              step="0.25"
              min={0.25}
              disabled={disabled}
              aria-label={`Điểm câu ${displayNumber}`}
              value={draft.maxPoints}
              onChange={(e) =>
                onChange({
                  ...draft,
                  maxPoints: Math.max(0.25, Number(e.target.value) || 0.25),
                })
              }
              className="h-9 w-16 rounded-xl border border-slate-200 bg-white text-center font-mono-num text-sm font-medium text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-60"
            />
          </div>

          {!disabled && (
            <>
              <button
                type="button"
                aria-label="Nhân bản câu"
                title="Nhân bản câu"
                onClick={onDuplicate}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-100/80 px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-200/70"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Nhân bản câu</span>
              </button>
              <button
                type="button"
                aria-label="Xóa câu"
                title="Xóa câu"
                onClick={onDelete}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Body */}
      {draft.isReadOnlyBank ? (
        <div className="space-y-3 rounded-xl border border-slate-200/70 bg-slate-50/50 p-4">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Câu hỏi dùng chung từ Ngân hàng câu hỏi (chỉ xem).</span>
          </div>
          {draft.content || imageUrlValue || audioUrlValue ? (
            <RichContentRenderer content={serializeDraftContentFields(draft)} classId={classId} compact />
          ) : (
            <p className="text-sm text-slate-500">(Nội dung sẽ được nạp từ ngân hàng câu hỏi khi lưu.)</p>
          )}
          {draft.options.length > 0 && (
            <ul className="grid gap-1.5 text-xs sm:grid-cols-2">
              {draft.options.map((opt, idx) => (
                <li
                  key={opt.id ?? idx}
                  className={`rounded-xl border px-3 py-2 ${
                    opt.isCorrect
                      ? 'border-emerald-300 bg-emerald-50/60 font-semibold text-emerald-900'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <div className="flex items-start gap-1.5">
                    <span>{opt.label}.</span>
                    <div className="min-w-0 flex-1">
                      <RichContentRenderer content={opt.content} images={opt.images} classId={classId} compact />
                    </div>
                    {opt.isCorrect ? <span>✓</span> : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Row 2: Question Content */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="block text-sm font-semibold text-slate-800">Nội dung câu hỏi</span>
              {draft.kind === 'FILL_BLANK' && !readOnlyContent && (() => {
                const fbCfg = (draft.interactionConfig as FillBlankConfig | null) ?? createDefaultFillBlankConfig();
                const nextBlankIdx = (fbCfg.blanks ?? []).reduce((m, b) => Math.max(m, b.index), 0) + 1;
                return (
                  <button
                    type="button"
                    onClick={() => {
                      const token = `{{${nextBlankIdx}}}`;
                      const el = contentInputRef.current;
                      const start = el?.selectionStart ?? draft.content.length;
                      const end = el?.selectionEnd ?? draft.content.length;
                      const nextContent = el
                        ? `${draft.content.slice(0, start)}${token}${draft.content.slice(end)}`
                        : draft.content.trim()
                          ? `${draft.content} ${token}`
                          : token;
                      const nextBlank = {
                        id: `b-${Date.now()}-${nextBlankIdx}`,
                        index: nextBlankIdx,
                        acceptedAnswers: [''],
                        caseSensitive: false,
                      };
                      onChange({
                        ...draft,
                        content: nextContent,
                        interactionConfig: {
                          blanks: [...(fbCfg.blanks ?? []), nextBlank],
                        },
                      });
                      if (el) {
                        window.requestAnimationFrame(() => {
                          el.focus();
                          const pos = start + token.length;
                          el.setSelectionRange(pos, pos);
                        });
                      }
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
              ref={contentInputRef}
              rows={3}
              disabled={readOnlyContent}
              aria-label={`Nội dung câu ${displayNumber}`}
              value={draft.content}
              onChange={(e) => onChange({ ...draft, content: e.target.value })}
              placeholder={
                draft.kind === 'FILL_BLANK'
                  ? 'Nhập nội dung có {{1}}, {{2}}…'
                  : 'Nhập nội dung câu hỏi…'
              }
              className="min-h-[84px] w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-60"
            />
          </div>

          {/* Row 3: 2-Column Media Illustration Box */}
          <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200/60 bg-slate-50/75 p-3.5 md:grid-cols-2">
            {/* Left column: Image */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <ImageIcon className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                <span>Hình ảnh minh họa (tùy chọn)</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  disabled={readOnlyContent || uploadingImage}
                  aria-label={`Link hình ảnh câu ${displayNumber}`}
                  value={imageUrlValue}
                  onChange={(e) => onChange({ ...draft, imageUrl: e.target.value })}
                  placeholder="Link hình ảnh hoặc tải lên..."
                  className="h-9 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-60"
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
                  disabled={readOnlyContent || uploadingImage || !classId}
                  aria-label={`Tải hình ảnh câu ${displayNumber}`}
                  onClick={() => imageInputRef.current?.click()}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                  <span>{uploadingImage ? 'Đang tải…' : 'Tải'}</span>
                </button>
              </div>
              {imageUrlValue.trim() && (
                <div className="relative inline-flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-2">
                  {isUploadedObjectKey(imageUrlValue) ? (
                    <RichContentRenderer
                      content={serializeRichContent('', [], [], { imageUrl: imageUrlValue })}
                      classId={classId}
                      compact
                    />
                  ) : (
                    <img
                      src={imageUrlValue.trim()}
                      alt={`Hình ảnh minh họa câu ${displayNumber}`}
                      className="max-h-24 w-auto max-w-[200px] rounded-lg object-contain"
                    />
                  )}
                  {!readOnlyContent && (
                    <button
                      type="button"
                      aria-label={`Xóa hình ảnh câu ${displayNumber}`}
                      onClick={() => onChange({ ...draft, imageUrl: '' })}
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-rose-100 hover:text-rose-700"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Right column: Audio / Attachment */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Volume2 className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                <span>Âm thanh / Tệp minh họa (tùy chọn)</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  disabled={readOnlyContent || uploadingAudio}
                  aria-label={`Link âm thanh câu ${displayNumber}`}
                  value={audioUrlValue}
                  onChange={(e) => onChange({ ...draft, audioUrl: e.target.value })}
                  placeholder="Link file audio hoặc tải lên..."
                  className="h-9 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-60"
                />
                <input
                  ref={audioInputRef}
                  type="file"
                  accept="audio/mpeg,audio/wav,audio/mp4,audio/ogg,.mp3,.wav,.m4a,.ogg,.pdf,.docx"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    void handleUploadAudioOrFile(file);
                  }}
                />
                <button
                  type="button"
                  disabled={readOnlyContent || uploadingAudio || !classId}
                  aria-label={`Tải âm thanh câu ${displayNumber}`}
                  onClick={() => audioInputRef.current?.click()}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                  <span>{uploadingAudio ? 'Đang tải…' : 'Tải'}</span>
                </button>
              </div>
              {audioUrlValue.trim() && (
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    {isAudioMediaUrl(audioUrlValue) && !isUploadedObjectKey(audioUrlValue) ? (
                      <audio
                        controls
                        preload="metadata"
                        src={audioUrlValue.trim()}
                        aria-label={`Nghe thử âm thanh câu ${displayNumber}`}
                        className="h-8 w-full"
                      />
                    ) : (
                      <QuestionAudioOrFilePreview classId={classId} url={audioUrlValue.trim()} />
                    )}
                  </div>
                  {!readOnlyContent && (
                    <button
                      type="button"
                      aria-label={`Xóa âm thanh câu ${displayNumber}`}
                      onClick={() => onChange({ ...draft, audioUrl: '' })}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-slate-500 ring-1 ring-slate-200 transition hover:bg-rose-50 hover:text-rose-700"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {mediaError && (
            <p role="alert" className="text-xs font-medium text-rose-600">
              {mediaError}
            </p>
          )}

          {/* Row 4: Options & Correct Answer */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-800">
                Lựa chọn &amp; Đáp án đúng <span className="text-rose-500">*</span>
              </p>
              {(draft.kind === 'SINGLE' || draft.kind === 'MULTI') && (
                <span className="text-xs text-slate-500">
                  {draft.kind === 'SINGLE'
                    ? 'Chọn 1 đáp án đúng'
                    : 'Hỗ trợ chọn nhiều đáp án đúng & chấm từng phần'}
                </span>
              )}
            </div>

            {/* TRUE_FALSE_PRESET */}
            {draft.kind === 'TRUE_FALSE_PRESET' && (
              <div className="flex flex-wrap gap-3" role="radiogroup" aria-label={`Đáp án Đúng Sai câu ${displayNumber}`}>
                {([
                  { idx: 0, text: '✓ Đúng', canonical: 'Đúng' },
                  { idx: 1, text: '✗ Sai', canonical: 'Sai' },
                ] as const).map(({ idx, text }) => {
                  const selected = Boolean(draft.options[idx]?.isCorrect);
                  return (
                    <button
                      key={text}
                      type="button"
                      role="radio"
                      disabled={readOnlyContent}
                      aria-checked={selected}
                      onClick={() =>
                        onChange({
                          ...draft,
                          options: [
                            { label: 'A', content: 'Đúng', isCorrect: idx === 0, position: 1 },
                            { label: 'B', content: 'Sai', isCorrect: idx === 1, position: 2 },
                          ],
                        })
                      }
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
                      <span>{text}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* SINGLE or MULTI */}
            {(draft.kind === 'SINGLE' || draft.kind === 'MULTI') && (
              <div className="space-y-2.5">
                <div className="space-y-2">
                  {draft.options.map((opt, oIdx) => (
                    <div
                      key={opt.id ?? `${opt.label}-${oIdx}`}
                      className={`flex items-start gap-2.5 rounded-xl border px-3 py-2 transition ${
                        opt.isCorrect
                          ? 'border-emerald-300 bg-emerald-50/50'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-2 pt-1.5">
                        <input
                          type={draft.kind === 'SINGLE' ? 'radio' : 'checkbox'}
                          name={`correct-${draft.localId}`}
                          disabled={readOnlyContent}
                          aria-label={`Đáp án ${opt.label} câu ${displayNumber} đúng`}
                          checked={Boolean(opt.isCorrect)}
                          onChange={(e) => {
                            const nextOpts = draft.options.map((item, idx) =>
                              draft.kind === 'SINGLE'
                                ? { ...item, isCorrect: idx === oIdx }
                                : idx === oIdx
                                  ? { ...item, isCorrect: e.target.checked }
                                  : item,
                            );
                            onChange({ ...draft, options: nextOpts });
                          }}
                          className="h-4 w-4 accent-emerald-600"
                        />
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono-num text-xs font-bold ${
                            opt.isCorrect
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {opt.label}
                        </span>
                      </div>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <textarea
                          rows={1}
                          disabled={readOnlyContent}
                          aria-label={`Nội dung đáp án ${opt.label} câu ${displayNumber}`}
                          value={opt.content}
                          onChange={(e) => {
                            const nextOpts = draft.options.map((item, idx) =>
                              idx === oIdx ? { ...item, content: e.target.value } : item,
                            );
                            onChange({ ...draft, options: nextOpts });
                          }}
                          placeholder={`Nội dung phương án ${opt.label}…`}
                          className="min-h-[38px] w-full resize-y rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-300 focus:bg-white focus:outline-none"
                        />
                        {opt.images && opt.images.length > 0 && (
                          <div className="flex flex-wrap gap-2 px-2 pb-1">
                            {opt.images.map((img, imgIdx) => (
                              <div
                                key={`${img.objectKey}-${imgIdx}`}
                                className="inline-flex items-start gap-1.5 rounded-lg border border-slate-200 bg-white p-1.5"
                              >
                                <RichContentRenderer
                                  content=""
                                  images={[img]}
                                  classId={classId}
                                  compact
                                />
                                {!readOnlyContent && (
                                  <button
                                    type="button"
                                    aria-label={`Xóa ảnh đáp án ${opt.label} câu ${displayNumber}`}
                                    onClick={() => {
                                      const nextOpts = draft.options.map((item, idx) =>
                                        idx === oIdx
                                          ? {
                                              ...item,
                                              images: (item.images ?? []).filter((_, k) => k !== imgIdx),
                                            }
                                          : item,
                                      );
                                      onChange({ ...draft, options: nextOpts });
                                    }}
                                    className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-rose-100 hover:text-rose-700"
                                  >
                                    <X className="h-3 w-3" aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {!readOnlyContent && (
                        <div className="mt-1 flex shrink-0 items-center gap-1">
                          <label
                            title={`Thêm ảnh cho đáp án ${opt.label}`}
                            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-600 transition hover:bg-slate-50"
                          >
                            <ImageIcon className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                            <span className="hidden sm:inline">
                              {uploadingOptionIdx === oIdx ? 'Đang tải…' : 'Ảnh'}
                            </span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              aria-label={`Tải ảnh đáp án ${opt.label} câu ${displayNumber}`}
                              disabled={uploadingOptionIdx !== null}
                              className="sr-only"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                void handleUploadOptionImage(oIdx, file);
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            aria-label={`Xóa phương án ${opt.label}`}
                            disabled={draft.options.length <= 2}
                            onClick={() =>
                              onChange({
                                ...draft,
                                options: reindexDraftOptions(draft.options.filter((_, idx) => idx !== oIdx)),
                              })
                            }
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {!readOnlyContent && (
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...draft,
                        options: reindexDraftOptions([
                          ...draft.options,
                          {
                            label: String.fromCharCode(65 + draft.options.length),
                            content: '',
                            isCorrect: false,
                            position: draft.options.length + 1,
                          },
                        ]),
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Thêm phương án
                  </button>
                )}
              </div>
            )}

            {/* SHORT */}
            {draft.kind === 'SHORT' && (
              <div className="space-y-3">
                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-500">
                    Đáp án chấp nhận tự động (không phân biệt hoa thường)
                  </p>
                  {(draft.acceptedAnswers.length > 0 ? draft.acceptedAnswers : ['']).map((ans, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 font-mono-num text-xs font-bold text-slate-600">
                        {idx + 1}
                      </span>
                      <input
                        type="text"
                        disabled={readOnlyContent}
                        aria-label={`Đáp án chấp nhận ${idx + 1} câu ${displayNumber}`}
                        value={ans}
                        onChange={(e) => {
                          const base = draft.acceptedAnswers.length > 0 ? draft.acceptedAnswers : [''];
                          const next = base.map((v, i) => (i === idx ? e.target.value : v));
                          onChange({ ...draft, acceptedAnswers: next });
                        }}
                        placeholder="Nhập đáp án đúng chấp nhận…"
                        className="h-9 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
                      />
                      {!readOnlyContent && (
                        <button
                          type="button"
                          aria-label={`Xóa đáp án chấp nhận ${idx + 1}`}
                          onClick={() => {
                            const base = draft.acceptedAnswers.length > 0 ? draft.acceptedAnswers : [''];
                            onChange({
                              ...draft,
                              acceptedAnswers: base.length <= 1 ? [''] : base.filter((_, i) => i !== idx),
                            });
                          }}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600 transition hover:bg-rose-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ))}
                  {!readOnlyContent && (
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...draft,
                          acceptedAnswers: [...(draft.acceptedAnswers.length > 0 ? draft.acceptedAnswers : ['']), ''],
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Thêm đáp án chấp nhận
                    </button>
                  )}
                </div>

                <Textarea
                  label="Tiêu chí chấm điểm"
                  rows={2}
                  disabled={readOnlyContent}
                  value={draft.gradingRubric}
                  onChange={(e) => onChange({ ...draft, gradingRubric: e.target.value })}
                  placeholder="Tiêu chí chấm tay nếu học sinh trả lời khác mẫu…"
                />
              </div>
            )}

            {/* Interactive Structured Types */}
            {draft.kind === 'TRUE_FALSE_GROUP' && (
              <TrueFalseGroupEditor
                disabled={readOnlyContent}
                idPrefix={`q${displayNumber}`}
                value={(draft.interactionConfig as TrueFalseGroupConfig | null) ?? createDefaultTrueFalseGroupConfig()}
                onChange={(nextCfg) => onChange({ ...draft, interactionConfig: nextCfg })}
              />
            )}

            {draft.kind === 'MATCHING' && (
              <MatchingEditor
                disabled={readOnlyContent}
                idPrefix={`q${displayNumber}`}
                value={(draft.interactionConfig as MatchingConfig | null) ?? createDefaultMatchingConfig()}
                onChange={(nextCfg) => onChange({ ...draft, interactionConfig: nextCfg })}
              />
            )}

            {draft.kind === 'FILL_BLANK' && (
              <FillBlankEditor
                showAddButton={false}
                disabled={readOnlyContent}
                idPrefix={`q${displayNumber}`}
                value={(draft.interactionConfig as FillBlankConfig | null) ?? createDefaultFillBlankConfig()}
                onInsertPlaceholder={insertPlaceholderToken}
                onChange={(nextCfg) => onChange({ ...draft, interactionConfig: nextCfg })}
              />
            )}

            {draft.kind === 'ORDERING' && (
              <OrderingEditor
                disabled={readOnlyContent}
                idPrefix={`q${displayNumber}`}
                value={(draft.interactionConfig as OrderingConfig | null) ?? createDefaultOrderingConfig()}
                onChange={(nextCfg) => onChange({ ...draft, interactionConfig: nextCfg })}
              />
            )}

            {/* ESSAY or FILE */}
            {(draft.kind === 'ESSAY' || draft.kind === 'FILE') && (
              <EssayUploadEditor
                mode={draft.kind === 'FILE' ? 'FILE_UPLOAD' : 'ESSAY'}
                disabled={readOnlyContent}
                value={
                  (draft.interactionConfig as EssayUploadConfig | null) ??
                  createDefaultEssayUploadConfig(draft.kind === 'FILE' ? 'FILE_UPLOAD' : 'ESSAY')
                }
                onChange={(nextCfg) => onChange({ ...draft, interactionConfig: nextCfg })}
                rubric={draft.gradingRubric}
                onRubricChange={(val) => onChange({ ...draft, gradingRubric: val })}
              />
            )}
          </div>

          {/* Row 5: Detailed Explanation */}
          <div className="space-y-1.5">
            <label className="block text-sm font-semibold text-slate-800">
              Lời giải thích chi tiết (học sinh xem sau khi nộp bài)
            </label>
            <textarea
              rows={2}
              disabled={readOnlyContent}
              aria-label={`Giải thích đáp án câu ${displayNumber}`}
              value={draft.explanation}
              onChange={(e) => onChange({ ...draft, explanation: e.target.value })}
              placeholder="Giải thích chi tiết cách làm hoặc lý do chọn đáp án đúng…"
              className="min-h-[76px] w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-60"
            />
          </div>
        </div>
      )}
    </article>
  );
}
