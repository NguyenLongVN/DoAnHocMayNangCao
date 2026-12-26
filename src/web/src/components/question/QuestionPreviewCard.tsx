import React, { useState } from 'react';
import { Check, Eye, EyeOff, Lightbulb } from 'lucide-react';
import { formatQuestionTypeLabel } from '../../lib/displayLabels';
import { parseRichContent, serializeRichContent } from '../../lib/richContent';
import { isInteractiveStructuredType, resolveInteractionType, type InteractionType } from '../../types/interaction';
import { RichContentRenderer } from '../assignment/RichContentRenderer';
import { QuestionInteractionView } from './QuestionInteractionView';

export interface QuestionPreviewOption {
  id?: string;
  label?: string;
  content?: string;
  text?: string;
  isCorrect: boolean;
  position?: number;
  order?: number;
}

export interface QuestionPreviewTopic {
  topicId: string;
  topicName?: string;
  weight?: number;
}

export interface QuestionPreviewData {
  id?: string;
  subjectId?: string;
  subjectCode?: string;
  subjectName?: string;
  type?: string;
  questionType?: string;
  interactionType?: InteractionType | string | null;
  interactionConfig?: unknown;
  content: string;
  imageUrl?: string | null;
  audioUrl?: string | null;
  mediaImageUrl?: string | null;
  mediaAudioUrl?: string | null;
  difficulty: number;
  visibility?: string;
  explanation?: string | null;
  acceptedAnswers?: unknown;
  gradingRubric?: unknown;
  options?: QuestionPreviewOption[] | null;
  topics?: QuestionPreviewTopic[] | null;
}

interface QuestionPreviewCardProps {
  question: QuestionPreviewData;
  classId?: string;
  defaultShowAnswer?: boolean;
  showAnswer?: boolean;
  onToggleShowAnswer?: (next: boolean) => void;
}

export function normalizePreviewAcceptedAnswers(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return normalizePreviewAcceptedAnswers(parsed);
    } catch {
      return trimmed
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  if (typeof raw === 'object' && 'answers' in raw && Array.isArray((raw as { answers?: unknown }).answers)) {
    return ((raw as { answers: unknown[] }).answers).map((x) => String(x ?? '').trim()).filter(Boolean);
  }
  return [];
}

export function normalizePreviewRubric(raw: unknown): string {
  if (!raw) return '';
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return normalizePreviewRubric(parsed);
    } catch {
      return trimmed;
    }
  }
  if (typeof raw === 'object' && 'criteria' in raw) {
    return String((raw as { criteria?: unknown }).criteria ?? '').trim();
  }
  return '';
}

function getDifficultyBadge(level: number): { label: string; className: string } {
  if (level <= 1) {
    return { label: 'Dễ', className: 'border-emerald-200/80 bg-emerald-50 text-emerald-700' };
  }
  if (level === 2) {
    return { label: 'Trung bình', className: 'border-amber-200/80 bg-amber-50 text-amber-700' };
  }
  return { label: 'Khó', className: 'border-rose-200/80 bg-rose-50 text-rose-700' };
}

function isTrueFalsePresetOptions(options?: QuestionPreviewOption[] | null): boolean {
  if (!options || options.length !== 2) return false;
  const first = (options[0].content ?? options[0].text ?? '').trim().toLowerCase();
  const second = (options[1].content ?? options[1].text ?? '').trim().toLowerCase();
  return (first === 'đúng' && second === 'sai') || (first === 'sai' && second === 'đúng');
}

export function QuestionPreviewCard({
  question,
  classId = '',
  defaultShowAnswer = true,
  showAnswer: controlledShowAnswer,
  onToggleShowAnswer,
}: QuestionPreviewCardProps) {
  const [internalShowAnswer, setInternalShowAnswer] = useState(defaultShowAnswer);
  const showAnswer = controlledShowAnswer ?? internalShowAnswer;

  const handleToggle = () => {
    const next = !showAnswer;
    if (controlledShowAnswer === undefined) {
      setInternalShowAnswer(next);
    }
    onToggleShowAnswer?.(next);
  };

  const rawType = (question.questionType ?? question.type ?? 'SINGLE').toUpperCase();
  const options = question.options ?? [];
  const interactionType = resolveInteractionType(question.interactionType, rawType, options);
  const typeLabel = formatQuestionTypeLabel(interactionType);
  const diffBadge = getDifficultyBadge(question.difficulty ?? 1);
  const isShared = question.visibility === 'SHARED';
  const acceptedAnswers = normalizePreviewAcceptedAnswers(question.acceptedAnswers);
  const rubricText = normalizePreviewRubric(question.gradingRubric);

  const parsedContent = parseRichContent(question.content);
  const mergedImageUrl = question.imageUrl ?? question.mediaImageUrl ?? parsedContent.mediaImageUrl;
  const mergedAudioUrl = question.audioUrl ?? question.mediaAudioUrl ?? parsedContent.mediaAudioUrl;
  const renderableContent =
    parsedContent.images.length > 0 ||
    parsedContent.attachments?.length ||
    mergedImageUrl?.trim() ||
    mergedAudioUrl?.trim()
      ? serializeRichContent(
          parsedContent.text,
          parsedContent.images,
          parsedContent.attachments ?? [],
          {
            imageUrl: mergedImageUrl ?? undefined,
            audioUrl: mergedAudioUrl ?? undefined,
          },
        )
      : question.content;

  return (
    <article className="min-w-0 max-w-full overflow-hidden rounded-2xl border border-slate-200/85 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] sm:p-6 space-y-5">
      {/* Header Badges + Toggle Answer Switch */}
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {(question.subjectName || question.subjectCode) && (
            <span className="rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
              {question.subjectName || question.subjectCode}
            </span>
          )}
          {(question.topics ?? []).map((t) =>
            t.topicName ? (
              <span
                key={t.topicId}
                className="max-w-full truncate rounded-full border border-sky-200/80 bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700"
              >
                {t.topicName}
              </span>
            ) : null,
          )}
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
            {typeLabel}
          </span>
          <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${diffBadge.className}`}>
            {diffBadge.label}
          </span>
          {question.visibility && (
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                isShared
                  ? 'border-emerald-200/80 bg-emerald-50 text-emerald-700'
                  : 'border-indigo-200/80 bg-indigo-50 text-indigo-700'
              }`}
            >
              {isShared ? 'Dùng chung' : 'Riêng tư'}
            </span>
          )}
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={showAnswer}
          onClick={handleToggle}
          className={`inline-flex shrink-0 items-center gap-2 self-start rounded-full border px-3.5 py-1.5 text-xs font-semibold transition sm:self-auto ${
            showAnswer
              ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
          }`}
        >
          {showAnswer ? (
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>Hiện đáp án &amp; giải thích</span>
        </button>
      </div>

      {/* Question Content + Media */}
      {interactionType !== 'FILL_BLANK' && (
        <div className="min-w-0 space-y-3">
          <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
            {renderableContent?.trim() ? (
              <RichContentRenderer
                content={renderableContent}
                classId={classId}
                className="text-[15px] leading-relaxed font-medium text-slate-900"
              />
            ) : (
              <p className="text-sm italic text-slate-400">(Chưa nhập nội dung câu hỏi)</p>
            )}
          </div>
        </div>
      )}

      {/* Structured Interactive / Essay / File / Options / Short Answer */}
      {isInteractiveStructuredType(interactionType) ||
      interactionType === 'ESSAY' ||
      interactionType === 'FILE_UPLOAD' ? (
        <QuestionInteractionView
          interactionType={interactionType}
          mode="preview"
          content={question.content}
          interactionConfig={question.interactionConfig}
          showAnswer={showAnswer}
          classId={classId}
        />
      ) : interactionType !== 'SHORT_ANSWER' ? (
        <div className="space-y-2.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Phương án trả lời ({options.length})
          </p>
          <div className="grid gap-2.5">
            {options.map((opt, idx) => {
              const letter = opt.label?.trim() || String.fromCharCode(65 + idx);
              const optText = opt.content ?? opt.text ?? '';
              const highlight = showAnswer && Boolean(opt.isCorrect);

              return (
                <div
                  key={opt.id ?? `${letter}-${idx}`}
                  className={`flex min-w-0 items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition ${
                    highlight
                      ? 'border-emerald-300 bg-emerald-50/75 text-emerald-950'
                      : 'border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span
                      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono-num text-xs font-bold ${
                        highlight ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {letter}
                    </span>
                    <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm leading-relaxed">
                      {optText || <span className="italic text-slate-400">(Chưa nhập nội dung)</span>}
                    </p>
                  </div>

                  {highlight && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                      <Check className="h-3 w-3" aria-hidden="true" />
                      Đáp án đúng
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {showAnswer ? (
            <>
              <div className="space-y-2 rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
                  Đáp án tự động chấp nhận
                </p>
                {acceptedAnswers.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {acceptedAnswers.map((ans, idx) => (
                      <span
                        key={`${ans}-${idx}`}
                        className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-white px-3 py-1 text-xs font-semibold text-emerald-800"
                      >
                        <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                        {ans}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">Không cấu hình đáp án khớp tự động (chấm tay).</p>
                )}
              </div>

              {rubricText && (
                <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                    Tiêu chí chấm điểm
                  </p>
                  <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{rubricText}</p>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 p-4 text-sm text-slate-500">
              Học sinh sẽ nhập câu trả lời ngắn vào ô văn bản khi làm bài.
            </div>
          )}
        </div>
      )}

      {/* Explanation */}
      {showAnswer && question.explanation?.trim() && (
        <div className="rounded-xl border border-amber-200/80 bg-amber-50/60 p-4">
          <div className="flex items-start gap-2.5">
            <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-bold uppercase tracking-wide text-amber-900">
                Lời giải thích chi tiết
              </p>
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-amber-950">
                {question.explanation}
              </p>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
