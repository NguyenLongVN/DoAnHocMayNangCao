import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  CheckCircle2,
  FileUp,
  Upload,
  X,
} from 'lucide-react';
import {
  formatFileSizeDisplay,
  normalizeAllowedExtensions,
  validateSubmissionFileAgainstRules,
} from '../../lib/upload';
import {
  countWords,
  type EssayUploadConfig,
  type FillBlankConfig,
  type InteractionType,
  type MatchingConfig,
  type OrderingConfig,
  type StudentStructuredAnswer,
  type TrueFalseGroupConfig,
} from '../../types/interaction';
import { parseRichContent } from '../../lib/richContent';
import { RichContentRenderer } from '../assignment/RichContentRenderer';
import { RichContentEditor } from '../assignment/RichContentEditor';

export interface QuestionInteractionViewProps {
  interactionType: InteractionType;
  mode: 'preview' | 'attempt' | 'result';
  content: string;
  interactionConfig?: unknown;
  correctInteractionAnswer?: unknown;
  structuredAnswer?: StudentStructuredAnswer | null;
  textAnswer?: string | null;
  showAnswer?: boolean;
  classId?: string;
  onChangeStructured?: (next: StudentStructuredAnswer) => void;
  onChangeText?: (next: string) => void;
  onUploadFile?: (file: File) => void;
  onFileErrorChange?: (error: string | null) => void;
  uploadingFile?: boolean;
}

const PAIR_BADGE_COLORS = [
  'border-indigo-300 bg-indigo-50 text-indigo-800',
  'border-sky-300 bg-sky-50 text-sky-800',
  'border-emerald-300 bg-emerald-50 text-emerald-800',
  'border-amber-300 bg-amber-50 text-amber-800',
  'border-purple-300 bg-purple-50 text-purple-800',
  'border-teal-300 bg-teal-50 text-teal-800',
];

function asObject(val: unknown): Record<string, unknown> | null {
  if (!val) return null;
  if (typeof val === 'string') {
    try {
      const parsed: unknown = JSON.parse(val);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return typeof val === 'object' ? (val as Record<string, unknown>) : null;
}

export function QuestionInteractionView({
  interactionType,
  mode,
  content,
  interactionConfig,
  correctInteractionAnswer,
  structuredAnswer,
  textAnswer,
  showAnswer = false,
  classId = '',
  onChangeStructured,
  onChangeText,
  onUploadFile,
  onFileErrorChange,
  uploadingFile = false,
}: QuestionInteractionViewProps) {
  const [localFileError, setLocalFileError] = useState<string | null>(null);
  const cfgObj = asObject(interactionConfig);
  const ansObj = asObject(correctInteractionAnswer);
  const currentAnswer: StudentStructuredAnswer = structuredAnswer ?? {};
  const revealCorrect = mode === 'preview' ? showAnswer : mode === 'result';

  /* -------------------------------------------------------------- */
  /* 1. TRUE_FALSE_GROUP                                            */
  /* -------------------------------------------------------------- */
  if (interactionType === 'TRUE_FALSE_GROUP') {
    const cfg = (cfgObj ?? { statements: [] }) as unknown as TrueFalseGroupConfig;
    const statements = cfg.statements ?? [];
    const correctMap =
      (ansObj?.choices as Record<string, boolean> | undefined) ??
      Object.fromEntries(
        statements
          .filter((s) => typeof s.isCorrect === 'boolean')
          .map((s) => [s.id, Boolean(s.isCorrect)]),
      );
    const studentChoices = currentAnswer.choices ?? {};

    return (
      <div className="space-y-2.5">
        {statements.map((st, idx) => {
          const letter = String.fromCharCode(97 + idx);
          const studentPicked = studentChoices[st.id];
          const expected = correctMap[st.id];
          const isMatched =
            typeof studentPicked === 'boolean' &&
            typeof expected === 'boolean' &&
            studentPicked === expected;

          return (
            <div
              key={st.id}
              className={`flex min-w-0 flex-col gap-2.5 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between ${
                mode === 'result' && typeof expected === 'boolean'
                  ? isMatched
                    ? 'border-emerald-300 bg-emerald-50/60'
                    : 'border-rose-200 bg-rose-50/50'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-100 font-mono-num text-xs font-bold text-slate-700">
                  {letter})
                </span>
                <p className="min-w-0 flex-1 break-words text-sm text-slate-900">{st.text}</p>
              </div>

              {mode === 'attempt' ? (
                <div className="flex shrink-0 items-center gap-2" role="radiogroup" aria-label={`Ý ${letter}`}>
                  {[
                    { val: true, label: 'Đúng' },
                    { val: false, label: 'Sai' },
                  ].map(({ val, label }) => {
                    const active = studentPicked === val;
                    return (
                      <button
                        key={label}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() =>
                          onChangeStructured?.({
                            ...currentAnswer,
                            choices: { ...studentChoices, [st.id]: val },
                          })
                        }
                        className={`inline-flex h-9 min-w-[74px] items-center justify-center gap-1 rounded-xl border px-3 text-xs font-semibold transition ${
                          active
                            ? val
                              ? 'border-emerald-500 bg-emerald-50 text-emerald-700 ring-1 ring-emerald-500/30'
                              : 'border-indigo-500 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/30'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 text-xs">
                  {mode === 'result' && (
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-semibold ${
                        typeof studentPicked !== 'boolean'
                          ? 'bg-slate-100 text-slate-500'
                          : isMatched
                            ? 'bg-emerald-600 text-white'
                            : 'bg-rose-600 text-white'
                      }`}
                    >
                      Bạn chọn: {typeof studentPicked === 'boolean' ? (studentPicked ? 'Đúng' : 'Sai') : 'Bỏ trống'}
                    </span>
                  )}
                  {revealCorrect && typeof expected === 'boolean' && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold ${
                        expected
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-slate-300 bg-slate-100 text-slate-700'
                      }`}
                    >
                      <Check className="h-3 w-3" aria-hidden="true" />
                      Đáp án: {expected ? 'Đúng' : 'Sai'}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  /* -------------------------------------------------------------- */
  /* 2. MATCHING                                                    */
  /* -------------------------------------------------------------- */
  if (interactionType === 'MATCHING') {
    const cfg = (cfgObj ?? { leftItems: [], rightItems: [], correctPairs: [] }) as unknown as MatchingConfig;
    const leftItems = cfg.leftItems ?? [];
    const rightItems = cfg.rightItems ?? [];
    const correctMap: Record<string, string> =
      (ansObj?.pairs as Record<string, string> | undefined) ??
      Object.fromEntries((cfg.correctPairs ?? []).map((p) => [p.leftId, p.rightId]));
    const studentPairs = currentAnswer.pairs ?? {};

    const rightIndexMap = new Map(rightItems.map((r, idx) => [r.id, { item: r, letter: String.fromCharCode(65 + idx) }]));

    return (
      <div className="space-y-3">
        {mode === 'attempt' ? (
          <div className="grid gap-3 lg:grid-cols-12">
            <div className="space-y-2.5 lg:col-span-7">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Chọn ghép cặp Cột trái → Cột phải
              </p>
              {leftItems.map((left, idx) => {
                const pickedRightId = studentPairs[left.id] ?? '';
                const badgeTone = PAIR_BADGE_COLORS[idx % PAIR_BADGE_COLORS.length];
                return (
                  <div
                    key={left.id}
                    className="flex min-w-0 flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border font-mono-num text-xs font-bold ${badgeTone}`}>
                        {idx + 1}
                      </span>
                      <span className="min-w-0 flex-1 break-words text-sm font-medium text-slate-900">
                        {left.text}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <ArrowLeftRight className="hidden h-4 w-4 text-slate-400 sm:block" aria-hidden="true" />
                      <select
                        aria-label={`Ghép cho mục ${idx + 1}`}
                        value={pickedRightId}
                        onChange={(e) => {
                          const nextPairs = { ...studentPairs };
                          if (e.target.value) nextPairs[left.id] = e.target.value;
                          else delete nextPairs[left.id];
                          onChangeStructured?.({ ...currentAnswer, pairs: nextPairs });
                        }}
                        className="h-9 w-full min-w-[160px] max-w-full rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 text-sm text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none sm:w-52"
                      >
                        <option value="">-- Chọn đáp án --</option>
                        {rightItems.map((r, rIdx) => (
                          <option key={r.id} value={r.id}>
                            {String.fromCharCode(65 + rIdx)}. {r.text}
                          </option>
                        ))}
                      </select>
                      {pickedRightId && (
                        <button
                          type="button"
                          aria-label={`Bỏ ghép mục ${idx + 1}`}
                          onClick={() => {
                            const nextPairs = { ...studentPairs };
                            delete nextPairs[left.id];
                            onChangeStructured?.({ ...currentAnswer, pairs: nextPairs });
                          }}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 lg:col-span-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Danh sách vế cột phải
              </p>
              <ul className="space-y-2">
                {rightItems.map((r, rIdx) => {
                  const letter = String.fromCharCode(65 + rIdx);
                  const usedByIdx = leftItems.findIndex((l) => studentPairs[l.id] === r.id);
                  return (
                    <li
                      key={r.id}
                      className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-sm ${
                        usedByIdx >= 0
                          ? 'border-indigo-200 bg-indigo-50/70 text-indigo-950'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-100 font-mono-num text-xs font-bold text-slate-700">
                        {letter}
                      </span>
                      <span className="min-w-0 flex-1 break-words">{r.text}</span>
                      {usedByIdx >= 0 && (
                        <span className="shrink-0 rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white">
                          ↔ {usedByIdx + 1}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {leftItems.map((left, idx) => {
              const studentRightId = studentPairs[left.id];
              const studentRight = studentRightId ? rightIndexMap.get(studentRightId) : undefined;
              const expectedRightId = correctMap[left.id];
              const expectedRight = expectedRightId ? rightIndexMap.get(expectedRightId) : undefined;
              const isOk = Boolean(studentRightId && expectedRightId && studentRightId === expectedRightId);

              return (
                <div
                  key={left.id}
                  className={`flex min-w-0 flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between ${
                    mode === 'result' && expectedRight
                      ? isOk
                        ? 'border-emerald-300 bg-emerald-50/60'
                        : 'border-rose-200 bg-rose-50/50'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-indigo-600 font-mono-num text-xs font-bold text-white">
                      {idx + 1}
                    </span>
                    <span className="min-w-0 break-words text-sm font-medium text-slate-900">{left.text}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {mode === 'result' && (
                      <span
                        className={`rounded-lg px-2.5 py-1 font-semibold ${
                          isOk
                            ? 'bg-emerald-600 text-white'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        Bạn ghép: {studentRight ? `${studentRight.letter}. ${studentRight.item.text}` : '(Chưa nối)'}
                      </span>
                    )}
                    {revealCorrect && expectedRight && (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800">
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Đúng: {expectedRight.letter}. {expectedRight.item.text}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}

            {mode === 'preview' && !revealCorrect && rightItems.length > 0 && (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-3 text-xs text-slate-600">
                Cột phải: {rightItems.map((r, i) => `${String.fromCharCode(65 + i)}. ${r.text}`).join(' • ')}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  /* -------------------------------------------------------------- */
  /* 3. FILL_BLANK                                                  */
  /* -------------------------------------------------------------- */
  if (interactionType === 'FILL_BLANK') {
    const publicCfg = (cfgObj ?? { blanks: [] }) as unknown as FillBlankConfig;
    const answerCfg = (ansObj ?? cfgObj ?? { blanks: [] }) as unknown as FillBlankConfig;
    const blanks = publicCfg.blanks ?? [];
    const ansBlanksMap = new Map((answerCfg.blanks ?? []).map((b) => [b.index, b]));
    const blankByIndex = new Map(blanks.map((b) => [b.index, b]));
    const studentBlanks = currentAnswer.blanks ?? {};

    const plainText = parseRichContent(content).text;
    const tokenRegex = /(\{\{\s*\d+\s*\}\})/g;
    const parts = plainText.split(tokenRegex);
    const hasInlineTokens = parts.some((p) => /^\{\{\s*\d+\s*\}\}$/.test(p));

    const renderBlankSlot = (index: number) => {
      const b = blankByIndex.get(index) ?? ansBlanksMap.get(index);
      const ansSpec = ansBlanksMap.get(index);
      const blankId = b?.id ?? `b-${index}`;
      const studentVal = studentBlanks[blankId] ?? '';
      const accepted = ansSpec?.acceptedAnswers?.filter((a) => a.trim().length > 0) ?? [];
      const cmpExact = (cand: string) =>
        b?.caseSensitive || ansSpec?.caseSensitive
          ? cand.trim() === studentVal.trim()
          : cand.trim().toLowerCase() === studentVal.trim().toLowerCase();
      const isOk = Boolean(studentVal.trim() && accepted.some(cmpExact));

      if (mode === 'attempt') {
        return (
          <input
            type="text"
            aria-label={`Ô điền số ${index}`}
            value={studentVal}
            onChange={(e) =>
              onChangeStructured?.({
                ...currentAnswer,
                blanks: { ...studentBlanks, [blankId]: e.target.value },
              })
            }
            placeholder={`Ô #${index}…`}
            style={{ width: `${Math.max(11, Math.min(28, studentVal.length + 4))}ch` }}
            className="mx-1 my-0.5 inline-block h-8 min-w-[100px] max-w-full rounded-lg border-2 border-indigo-300 bg-white px-2.5 text-sm font-semibold text-indigo-900 placeholder:font-normal placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        );
      }

      if (mode === 'result') {
        return (
          <span className="mx-1 inline-flex flex-wrap items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-semibold align-baseline border-slate-200 bg-white">
            <span className={isOk ? 'text-emerald-700' : 'text-rose-700'}>
              {studentVal.trim() || '(trống)'}
            </span>
            {!isOk && accepted.length > 0 && (
              <span className="text-emerald-700">→ Đúng: {accepted.join(' / ')}</span>
            )}
          </span>
        );
      }

      // preview mode
      return revealCorrect && accepted.length > 0 ? (
        <span className="mx-1 inline-flex items-center rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
          {accepted.join(' / ')}
        </span>
      ) : (
        <span className="mx-1 inline-flex min-w-[76px] items-center justify-center rounded-lg border border-dashed border-indigo-300 bg-indigo-50/50 px-2 py-0.5 text-xs font-semibold text-indigo-600">
          [{index}] ______
        </span>
      );
    };

    return (
      <div className="space-y-3">
        {hasInlineTokens ? (
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 text-[15px] leading-8 text-slate-900 whitespace-pre-wrap break-words">
            {parts.map((part, idx) => {
              const m = /^\{\{\s*(\d+)\s*\}\}$/.exec(part);
              if (!m) return <React.Fragment key={idx}>{part}</React.Fragment>;
              return <React.Fragment key={idx}>{renderBlankSlot(Number(m[1]))}</React.Fragment>;
            })}
          </div>
        ) : (
          <div className="space-y-2">
            {blanks.map((b) => (
              <div key={b.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold text-slate-700">Ô #{b.index}:</span>
                {renderBlankSlot(b.index)}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  /* -------------------------------------------------------------- */
  /* 4. ORDERING                                                    */
  /* -------------------------------------------------------------- */
  if (interactionType === 'ORDERING') {
    const cfg = (cfgObj ?? { items: [], correctOrder: [] }) as unknown as OrderingConfig;
    const items = cfg.items ?? [];
    const itemById = new Map(items.map((it) => [it.id, it]));
    const correctOrder =
      (ansObj?.orderedIds as string[] | undefined) ??
      (cfg.correctOrder?.length ? cfg.correctOrder : items.map((i) => i.id));

    const activeOrder =
      currentAnswer.orderedIds && currentAnswer.orderedIds.length === items.length
        ? currentAnswer.orderedIds
        : mode === 'preview' && revealCorrect
          ? correctOrder
          : items.map((i) => i.id);

    const moveItem = (idx: number, dir: -1 | 1) => {
      const target = idx + dir;
      if (target < 0 || target >= activeOrder.length) return;
      const next = [...activeOrder];
      [next[idx], next[target]] = [next[target], next[idx]];
      onChangeStructured?.({ ...currentAnswer, orderedIds: next });
    };

    return (
      <div className="space-y-2">
        {activeOrder.map((itemId, idx) => {
          const item = itemById.get(itemId);
          if (!item) return null;
          const expectedId = correctOrder[idx];
          const isMatched = itemId === expectedId;
          const expectedItem = expectedId ? itemById.get(expectedId) : undefined;

          return (
            <div
              key={item.id}
              className={`flex min-w-0 items-center justify-between gap-2.5 rounded-xl border p-3 ${
                mode === 'result' && correctOrder.length > 0
                  ? isMatched
                    ? 'border-emerald-300 bg-emerald-50/60'
                    : 'border-rose-200 bg-rose-50/50'
                  : mode === 'preview' && revealCorrect
                    ? 'border-emerald-300 bg-emerald-50/60'
                    : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-900 font-mono-num text-xs font-bold text-white">
                  {idx + 1}
                </span>
                <span className="min-w-0 flex-1 break-words text-sm text-slate-900">{item.text}</span>
              </div>

              {mode === 'attempt' ? (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Đưa mục ${idx + 1} lên`}
                    disabled={idx === 0}
                    onClick={() => moveItem(idx, -1)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Đưa mục ${idx + 1} xuống`}
                    disabled={idx === activeOrder.length - 1}
                    onClick={() => moveItem(idx, 1)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                mode === 'result' &&
                !isMatched &&
                expectedItem && (
                  <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                    Vị trí #{idx + 1} đúng: {expectedItem.text}
                  </span>
                )
              )}
            </div>
          );
        })}
      </div>
    );
  }

  /* -------------------------------------------------------------- */
  /* 5. ESSAY                                                       */
  /* -------------------------------------------------------------- */
  if (interactionType === 'ESSAY') {
    const cfg = (cfgObj ?? {}) as EssayUploadConfig;
    const rubric = (ansObj?.gradingRubric as string | undefined) ?? cfg.gradingRubric;
    const words = countWords(textAnswer);

    if (mode === 'attempt') {
      return (
        <div className="space-y-2">
          {(cfg.minWords || cfg.maxWords) && (
            <p className="text-xs text-slate-500">
              Gợi ý độ dài: {cfg.minWords ? `tối thiểu ${cfg.minWords} từ` : ''}
              {cfg.minWords && cfg.maxWords ? ' • ' : ''}
              {cfg.maxWords ? `tối đa ${cfg.maxWords} từ` : ''}
            </p>
          )}
          {classId ? (
            <RichContentEditor
              label="Bài làm tự luận"
              classId={classId}
              imagePurpose="SUBMISSION_IMAGE"
              compact
              rows={6}
              value={textAnswer ?? ''}
              onChange={(val) => onChangeText?.(val)}
              placeholder="Nhập bài làm tự luận chi tiết của bạn, có thể chèn ảnh minh họa…"
            />
          ) : (
            <textarea
              rows={6}
              aria-label="Bài làm tự luận"
              value={textAnswer ?? ''}
              onChange={(e) => onChangeText?.(e.target.value)}
              placeholder="Nhập bài làm tự luận chi tiết của bạn…"
              className="min-h-[140px] w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
            />
          )}
          <p className="text-right font-mono-num text-xs text-slate-500">
            Số từ hiện tại: {words}
          </p>
        </div>
      );
    }

    return (
      <div className="space-y-2.5">
        {mode === 'result' && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <p className="text-xs font-semibold text-slate-500">Bài làm của bạn ({words} từ):</p>
            <div className="mt-1">
              {textAnswer?.trim() ? (
                <RichContentRenderer content={textAnswer} classId={classId} />
              ) : (
                <span className="text-sm italic text-slate-400">(Bỏ trống)</span>
              )}
            </div>
          </div>
        )}
        {mode === 'preview' && !revealCorrect && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-4 text-sm text-slate-500">
            Học sinh nhập bài làm tự luận dài ({cfg.minWords ? `tối thiểu ${cfg.minWords} từ` : 'không giới hạn từ'}).
          </div>
        )}
        {revealCorrect && rubric && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 text-sm text-indigo-950">
            <p className="text-xs font-bold uppercase tracking-wide text-indigo-700">Tiêu chí chấm điểm</p>
            <p className="mt-1 whitespace-pre-wrap">{rubric}</p>
          </div>
        )}
      </div>
    );
  }

  /* -------------------------------------------------------------- */
  /* 6. FILE_UPLOAD                                                 */
  /* -------------------------------------------------------------- */
  if (interactionType === 'FILE_UPLOAD') {
    const cfg = (cfgObj ?? {}) as EssayUploadConfig;
    const rubric = (ansObj?.gradingRubric as string | undefined) ?? cfg.gradingRubric;
    const normExts = normalizeAllowedExtensions(cfg.allowedExtensions);
    const acceptAttr = normExts.join(',');
    const maxMb = cfg.maxFileSizeMb ?? 10;

    const handlePickedFile = (file?: File) => {
      if (!file) return;
      const err = validateSubmissionFileAgainstRules(file, normExts, maxMb);
      if (err) {
        setLocalFileError(err);
        onFileErrorChange?.(err);
        return;
      }
      setLocalFileError(null);
      onFileErrorChange?.(null);
      onUploadFile?.(file);
    };

    if (mode === 'attempt') {
      const displayExt = currentAnswer.fileName?.includes('.')
        ? `.${currentAnswer.fileName.split('.').pop()?.toLowerCase()}`
        : '';

      return (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/40 p-4">
            <div className="space-y-1 text-xs text-slate-600">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-800">
                  Bắt buộc nộp tệp
                </span>
                <span className="font-semibold text-slate-800">Tải lên tệp bài làm</span>
              </div>
              <p>
                {normExts.length > 0
                  ? `Định dạng chấp nhận: ${normExts.join(', ')}`
                  : 'Hỗ trợ PDF, Word, ảnh, tệp nén'}
                {` • Tối đa ${maxMb} MB`}
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-indigo-700">
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{uploadingFile ? 'Đang tải lên…' : currentAnswer.fileKey ? 'Thay tệp khác' : 'Chọn tệp'}</span>
              <input
                type="file"
                accept={acceptAttr || undefined}
                disabled={uploadingFile}
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  handlePickedFile(file);
                }}
              />
            </label>
          </div>

          {localFileError && (
            <p role="alert" className="flex items-center gap-1.5 text-xs font-medium text-rose-600">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{localFileError}</span>
            </p>
          )}

          {currentAnswer.fileKey && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
              <div className="flex min-w-0 items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span className="truncate font-semibold">
                  {currentAnswer.fileName || currentAnswer.fileKey}
                </span>
                {displayExt && (
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono-num text-[10px] font-bold uppercase text-emerald-700 ring-1 ring-emerald-200">
                    {displayExt}
                  </span>
                )}
                {currentAnswer.fileSizeBytes ? (
                  <span className="shrink-0 font-mono-num text-[11px] text-emerald-700">
                    ({formatFileSizeDisplay(currentAnswer.fileSizeBytes)})
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                aria-label="Xóa tệp đã đính kèm"
                onClick={() => {
                  setLocalFileError(null);
                  onFileErrorChange?.(null);
                  onChangeStructured?.({
                    ...currentAnswer,
                    fileKey: undefined,
                    fileName: undefined,
                    fileSizeBytes: undefined,
                    attachmentMime: undefined,
                  });
                }}
                className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs text-slate-700">
          <FileUp className="h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true" />
          <span>
            {mode === 'result'
              ? currentAnswer.fileName || currentAnswer.fileKey
                ? `Tệp đã nộp: ${currentAnswer.fileName || currentAnswer.fileKey}`
                : 'Chưa tải tệp lên'
              : `Yêu cầu nộp tệp (${(cfg.allowedExtensions ?? ['PDF', 'DOCX']).join(', ').toUpperCase()}, ≤ ${cfg.maxFileSizeMb ?? 10} MB)`}
          </span>
        </div>
        {revealCorrect && rubric && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 text-sm text-indigo-950">
            <p className="text-xs font-bold uppercase tracking-wide text-indigo-700">Tiêu chí chấm điểm</p>
            <p className="mt-1 whitespace-pre-wrap">{rubric}</p>
          </div>
        )}
      </div>
    );
  }

  return null;
}
