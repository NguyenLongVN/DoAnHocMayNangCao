import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  FileUp,
  Info,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  EssayUploadConfig,
  FillBlankConfig,
  MatchingConfig,
  OrderingConfig,
  TrueFalseGroupConfig,
} from '../../types/interaction';

interface BaseEditorProps<T> {
  value: T;
  disabled?: boolean;
  onChange: (next: T) => void;
  idPrefix?: string;
}

/* ------------------------------------------------------------------ */
/* 1. TRUE_FALSE_GROUP Editor (4 ý a, b, c, d)                        */
/* ------------------------------------------------------------------ */
export function TrueFalseGroupEditor({
  value,
  disabled = false,
  onChange,
  idPrefix = 'tfg',
}: BaseEditorProps<TrueFalseGroupConfig>) {
  const statements = value.statements ?? [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">
          Nhập 2–6 mệnh đề (a, b, c, d...). Mỗi ý được chấm tỉ lệ điểm bằng nhau.
        </p>
      </div>

      <div className="space-y-2">
        {statements.map((st, idx) => {
          const letter = String.fromCharCode(97 + idx); // a, b, c, d...
          return (
            <div
              key={st.id}
              className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-900 font-mono-num text-xs font-bold text-white">
                  {letter})
                </span>
                <input
                  type="text"
                  disabled={disabled}
                  aria-label={`Nội dung ý ${letter} ${idPrefix}`}
                  value={st.text}
                  onChange={(e) => {
                    const next = statements.map((item, i) =>
                      i === idx ? { ...item, text: e.target.value } : item,
                    );
                    onChange({ statements: next });
                  }}
                  placeholder={`Nhập nội dung mệnh đề ${letter})…`}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/40 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
                />
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={disabled}
                  aria-pressed={st.isCorrect}
                  onClick={() =>
                    onChange({
                      statements: statements.map((item, i) =>
                        i === idx ? { ...item, isCorrect: true } : item,
                      ),
                    })
                  }
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition ${
                    st.isCorrect
                      ? 'border-emerald-400 bg-emerald-50 text-emerald-700 ring-1 ring-emerald-400/30'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Đúng
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  aria-pressed={!st.isCorrect}
                  onClick={() =>
                    onChange({
                      statements: statements.map((item, i) =>
                        i === idx ? { ...item, isCorrect: false } : item,
                      ),
                    })
                  }
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition ${
                    !st.isCorrect
                      ? 'border-rose-300 bg-rose-50 text-rose-700 ring-1 ring-rose-300/30'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Sai
                </button>

                {!disabled && (
                  <button
                    type="button"
                    aria-label={`Xóa ý ${letter}`}
                    disabled={statements.length <= 2}
                    onClick={() =>
                      onChange({
                        statements: statements.filter((_, i) => i !== idx),
                      })
                    }
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {!disabled && statements.length < 6 && (
        <button
          type="button"
          onClick={() =>
            onChange({
              statements: [
                ...statements,
                { id: `st-${Date.now()}-${statements.length + 1}`, text: '', isCorrect: true },
              ],
            })
          }
          className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Thêm ý
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 2. MATCHING Editor (Ghép nối cặp)                                  */
/* ------------------------------------------------------------------ */
export function MatchingEditor({
  value,
  disabled = false,
  onChange,
  idPrefix = 'match',
}: BaseEditorProps<MatchingConfig>) {
  const leftItems = value.leftItems ?? [];
  const rightItems = value.rightItems ?? [];
  const correctPairs = value.correctPairs ?? [];

  const pairedRightIds = new Set(correctPairs.map((p) => p.rightId));
  const distractorRights = rightItems.filter((r) => !pairedRightIds.has(r.id));

  const getRightForLeft = (leftId: string) => {
    const pair = correctPairs.find((p) => p.leftId === leftId);
    return rightItems.find((r) => r.id === pair?.rightId);
  };

  const addPair = () => {
    const uid = `${Date.now().toString(36)}-${leftItems.length + 1}`;
    const newLeft = { id: `l-${uid}`, text: '' };
    const newRight = { id: `r-${uid}`, text: '' };
    onChange({
      ...value,
      leftItems: [...leftItems, newLeft],
      rightItems: [...rightItems, newRight],
      correctPairs: [...correctPairs, { leftId: newLeft.id, rightId: newRight.id }],
    });
  };

  const addDistractor = () => {
    const uid = `${Date.now().toString(36)}-d${rightItems.length + 1}`;
    onChange({
      ...value,
      rightItems: [...rightItems, { id: `r-${uid}`, text: '' }],
    });
  };

  const removePair = (leftId: string) => {
    if (leftItems.length <= 2) return;
    const pair = correctPairs.find((p) => p.leftId === leftId);
    const nextLefts = leftItems.filter((l) => l.id !== leftId);
    const nextPairs = correctPairs.filter((p) => p.leftId !== leftId);
    const stillUsedRightIds = new Set(nextPairs.map((p) => p.rightId));
    const nextRights = rightItems.filter(
      (r) => r.id !== pair?.rightId || stillUsedRightIds.has(r.id),
    );
    onChange({
      ...value,
      leftItems: nextLefts,
      rightItems: nextRights,
      correctPairs: nextPairs,
    });
  };

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">
          Nhập các cặp tương ứng Cột trái ⇄ Cột phải (tối thiểu 2 cặp). Có thể thêm đáp án nhiễu ở cột phải.
        </p>
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
          <input
            type="checkbox"
            disabled={disabled}
            checked={value.shuffleRight !== false}
            onChange={(e) => onChange({ ...value, shuffleRight: e.target.checked })}
            className="h-3.5 w-3.5 rounded accent-indigo-600"
          />
          <span>Tự động trộn cột phải khi học sinh làm bài</span>
        </label>
      </div>

      <div className="space-y-2.5">
        {leftItems.map((left, idx) => {
          const matchedRight = getRightForLeft(left.id);
          const rightLetter = String.fromCharCode(65 + idx);
          return (
            <div
              key={left.id}
              className="flex min-w-0 flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50/40 p-3 md:flex-row md:items-center"
            >
              {/* Left */}
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 font-mono-num text-xs font-bold text-white">
                  {idx + 1}
                </span>
                <input
                  type="text"
                  disabled={disabled}
                  aria-label={`Vế trái ${idx + 1} ${idPrefix}`}
                  value={left.text}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      leftItems: leftItems.map((l) =>
                        l.id === left.id ? { ...l, text: e.target.value } : l,
                      ),
                    })
                  }
                  placeholder={`Nội dung cột trái ${idx + 1}…`}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
                />
              </div>

              <span className="flex shrink-0 items-center justify-center text-indigo-500">
                <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
              </span>

              {/* Right */}
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-600 font-mono-num text-xs font-bold text-white">
                  {rightLetter}
                </span>
                <input
                  type="text"
                  disabled={disabled}
                  aria-label={`Vế phải ${rightLetter} ${idPrefix}`}
                  value={matchedRight?.text ?? ''}
                  onChange={(e) => {
                    if (!matchedRight) return;
                    onChange({
                      ...value,
                      rightItems: rightItems.map((r) =>
                        r.id === matchedRight.id ? { ...r, text: e.target.value } : r,
                      ),
                    });
                  }}
                  placeholder={`Đáp án cột phải ${rightLetter}…`}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-emerald-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                />
                {!disabled && (
                  <button
                    type="button"
                    aria-label={`Xóa cặp ${idx + 1}`}
                    disabled={leftItems.length <= 2}
                    onClick={() => removePair(left.id)}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {distractorRights.map((dist, dIdx) => (
          <div
            key={dist.id}
            className="flex min-w-0 items-center gap-2 rounded-xl border border-dashed border-amber-300 bg-amber-50/40 p-2.5"
          >
            <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
              Phương án nhiễu #{dIdx + 1}
            </span>
            <input
              type="text"
              disabled={disabled}
              aria-label={`Phương án nhiễu cột phải ${dIdx + 1}`}
              value={dist.text}
              onChange={(e) =>
                onChange({
                  ...value,
                  rightItems: rightItems.map((r) =>
                    r.id === dist.id ? { ...r, text: e.target.value } : r,
                  ),
                })
              }
              placeholder="Nhập đáp án nhiễu ở cột phải…"
              className="h-8 min-w-0 flex-1 rounded-lg border border-amber-200 bg-white px-2.5 text-sm text-slate-900 focus:border-amber-500 focus:outline-none"
            />
            {!disabled && (
              <button
                type="button"
                aria-label={`Xóa phương án nhiễu ${dIdx + 1}`}
                onClick={() =>
                  onChange({
                    ...value,
                    rightItems: rightItems.filter((r) => r.id !== dist.id),
                  })
                }
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
      </div>

      {!disabled && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={addPair}
            className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Thêm cặp nối
          </button>
          <button
            type="button"
            onClick={addDistractor}
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3.5 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Thêm phương án nhiễu (cột phải)
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 3. FILL_BLANK Editor (Điền chỗ trống {{1}}, {{2}})                 */
/* ------------------------------------------------------------------ */
interface FillBlankEditorProps extends BaseEditorProps<FillBlankConfig> {
  onInsertPlaceholder?: (token: string) => void;
  showAddButton?: boolean;
}

export function FillBlankEditor({
  value,
  disabled = false,
  onChange,
  onInsertPlaceholder,
  idPrefix = 'fb',
  showAddButton = true,
}: FillBlankEditorProps) {
  const blanks = value.blanks ?? [];
  const [chipInputs, setChipInputs] = useState<Record<string, string>>({});

  const addBlank = () => {
    const nextIdx = blanks.reduce((max, b) => Math.max(max, b.index), 0) + 1;
    const token = `{{${nextIdx}}}`;
    const newBlank = {
      id: `b-${Date.now()}-${nextIdx}`,
      index: nextIdx,
      acceptedAnswers: [''],
      caseSensitive: false,
    };
    onChange({ blanks: [...blanks, newBlank] });
    onInsertPlaceholder?.(token);
  };

  const commitChip = (blankId: string) => {
    const raw = (chipInputs[blankId] ?? '').trim();
    if (!raw) return;
    onChange({
      blanks: blanks.map((b) => {
        if (b.id !== blankId) return b;
        const cleaned = b.acceptedAnswers.filter((a) => a.trim().length > 0);
        if (cleaned.includes(raw)) return b;
        return { ...b, acceptedAnswers: [...cleaned, raw] };
      }),
    });
    setChipInputs((prev) => ({ ...prev, [blankId]: '' }));
  };

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-100 bg-sky-50/70 px-3.5 py-2.5">
        <p className="text-xs text-sky-900">
          Dùng <code className="rounded bg-white px-1.5 py-0.5 font-mono-num font-semibold text-indigo-700">{'{{1}}'}</code>,{' '}
          <code className="rounded bg-white px-1.5 py-0.5 font-mono-num font-semibold text-indigo-700">{'{{2}}'}</code> trong nội dung câu hỏi để đánh dấu vị trí chỗ trống.
        </p>
        {!disabled && showAddButton && (
          <button
            type="button"
            onClick={addBlank}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-indigo-700"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Chèn chỗ trống {`{{${blanks.reduce((m, b) => Math.max(m, b.index), 0) + 1}}}`}
          </button>
        )}
      </div>

      <div className="space-y-2.5">
        {blanks.map((blank) => {
          const nonEmptyChips = blank.acceptedAnswers.filter((a) => a.trim().length > 0);
          return (
            <div
              key={blank.id}
              className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-lg bg-indigo-600 px-2.5 py-1 font-mono-num text-xs font-bold text-white">
                    Ô #{blank.index} ({`{{${blank.index}}}`})
                  </span>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={blank.caseSensitive}
                      onChange={(e) =>
                        onChange({
                          blanks: blanks.map((b) =>
                            b.id === blank.id ? { ...b, caseSensitive: e.target.checked } : b,
                          ),
                        })
                      }
                      className="h-3.5 w-3.5 rounded accent-indigo-600"
                    />
                    <span>Phân biệt chữ hoa/thường</span>
                  </label>
                </div>

                {!disabled && blanks.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Xóa ô trống ${blank.index}`}
                    onClick={() =>
                      onChange({ blanks: blanks.filter((b) => b.id !== blank.id) })
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {nonEmptyChips.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {nonEmptyChips.map((chip, cIdx) => (
                    <span
                      key={`${chip}-${cIdx}`}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800"
                    >
                      <span>{chip}</span>
                      {!disabled && (
                        <button
                          type="button"
                          aria-label={`Xóa đáp án ${chip}`}
                          onClick={() =>
                            onChange({
                              blanks: blanks.map((b) => {
                                if (b.id !== blank.id) return b;
                                const remaining = b.acceptedAnswers.filter((_, idx) => idx !== cIdx);
                                return { ...b, acceptedAnswers: remaining.length > 0 ? remaining : [''] };
                              }),
                            })
                          }
                          className="rounded-full p-0.5 text-emerald-600 hover:bg-emerald-100"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}

              <div className="flex min-w-0 items-center gap-2">
                <input
                  type="text"
                  disabled={disabled}
                  aria-label={`Đáp án ô #${blank.index} ${idPrefix}`}
                  value={chipInputs[blank.id] ?? (nonEmptyChips.length === 0 ? blank.acceptedAnswers[0] ?? '' : '')}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (nonEmptyChips.length === 0) {
                      onChange({
                        blanks: blanks.map((b) =>
                          b.id === blank.id ? { ...b, acceptedAnswers: [val] } : b,
                        ),
                      });
                    } else {
                      setChipInputs((prev) => ({ ...prev, [blank.id]: val }));
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitChip(blank.id);
                    }
                  }}
                  placeholder={`Nhập đáp án đúng cho {{${blank.index}}} rồi nhấn Enter hoặc + Thêm…`}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/40 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
                />
                {!disabled && nonEmptyChips.length > 0 && (
                  <button
                    type="button"
                    onClick={() => commitChip(blank.id)}
                    className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Thêm biến thể
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 4. ORDERING Editor (Sắp xếp thứ tự)                                */
/* ------------------------------------------------------------------ */
export function OrderingEditor({
  value,
  disabled = false,
  onChange,
  idPrefix = 'ord',
}: BaseEditorProps<OrderingConfig>) {
  const items = value.items ?? [];

  const updateItems = (nextItems: OrderingConfig['items']) => {
    onChange({
      items: nextItems,
      correctOrder: nextItems.map((i) => i.id),
    });
  };

  const move = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    updateItems(copy);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-indigo-900">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true" />
        <span>
          Nhập các bước theo <strong>ĐÚNG thứ tự chuẩn</strong> từ trên xuống dưới (tối thiểu 3 bước). Hệ thống sẽ tự động xáo trộn khi giao cho học sinh.
        </span>
      </div>

      <div className="space-y-2">
        {items.map((item, idx) => (
          <div
            key={item.id}
            className="flex min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-white p-2.5"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-900 font-mono-num text-xs font-bold text-white">
              {idx + 1}
            </span>
            <input
              type="text"
              disabled={disabled}
              aria-label={`Bước thứ ${idx + 1} ${idPrefix}`}
              value={item.text}
              onChange={(e) =>
                updateItems(
                  items.map((it, i) => (i === idx ? { ...it, text: e.target.value } : it)),
                )
              }
              placeholder={`Nhập nội dung bước ${idx + 1}…`}
              className="h-9 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/40 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
            />
            {!disabled && (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  aria-label={`Đưa bước ${idx + 1} lên`}
                  disabled={idx === 0}
                  onClick={() => move(idx, -1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Đưa bước ${idx + 1} xuống`}
                  disabled={idx === items.length - 1}
                  onClick={() => move(idx, 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Xóa bước ${idx + 1}`}
                  disabled={items.length <= 3}
                  onClick={() => updateItems(items.filter((_, i) => i !== idx))}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {!disabled && (
        <button
          type="button"
          onClick={() =>
            updateItems([...items, { id: `ord-${Date.now()}-${items.length + 1}`, text: '' }])
          }
          className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Thêm bước
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 5. ESSAY & FILE_UPLOAD Editor                                      */
/* ------------------------------------------------------------------ */
const FILE_PRESETS: Array<{ label: string; exts: string[] }> = [
  { label: 'PDF', exts: ['pdf'] },
  { label: 'Word (.docx)', exts: ['docx'] },
  { label: 'Ảnh (PNG/JPG)', exts: ['png', 'jpg', 'jpeg', 'webp'] },
  { label: 'Code / Nén (.py/.cpp/.zip)', exts: ['py', 'cpp', 'zip'] },
];

export function EssayUploadEditor({
  mode,
  value,
  disabled = false,
  onChange,
  rubric,
  onRubricChange,
}: {
  mode: 'ESSAY' | 'FILE_UPLOAD';
  value: EssayUploadConfig;
  disabled?: boolean;
  onChange: (next: EssayUploadConfig) => void;
  rubric: string;
  onRubricChange: (next: string) => void;
}) {
  const activeExts = new Set((value.allowedExtensions ?? []).map((e) => e.toLowerCase()));

  const togglePreset = (exts: string[]) => {
    const next = new Set(activeExts);
    const allPresent = exts.every((e) => next.has(e));
    if (allPresent) exts.forEach((e) => next.delete(e));
    else exts.forEach((e) => next.add(e));
    onChange({ ...value, allowedExtensions: Array.from(next) });
  };

  return (
    <div className="space-y-3.5">
      <div className="flex items-start gap-2.5 rounded-xl border border-indigo-100 bg-indigo-50/55 p-3 text-xs text-indigo-900">
        <FileUp className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true" />
        <span>
          {mode === 'FILE_UPLOAD'
            ? 'Học sinh sẽ tải lên tệp bài làm. Sau khi nộp, bài sẽ tự động đưa vào hàng đợi chờ giáo viên chấm điểm.'
            : 'Học sinh trình bày câu trả lời tự luận dài. Sau khi nộp, bài sẽ tự động đưa vào hàng đợi chờ giáo viên chấm điểm.'}
        </span>
      </div>

      {mode === 'ESSAY' ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1 text-xs font-medium text-slate-700">
            <span>Số từ tối thiểu gợi ý</span>
            <input
              type="number"
              min={0}
              disabled={disabled}
              value={value.minWords ?? ''}
              onChange={(e) =>
                onChange({
                  ...value,
                  minWords: e.target.value ? Math.max(0, Number(e.target.value)) : null,
                })
              }
              placeholder="Ví dụ: 50"
              className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-slate-700">
            <span>Số từ tối đa gợi ý</span>
            <input
              type="number"
              min={0}
              disabled={disabled}
              value={value.maxWords ?? ''}
              onChange={(e) =>
                onChange({
                  ...value,
                  maxWords: e.target.value ? Math.max(0, Number(e.target.value)) : null,
                })
              }
              placeholder="Ví dụ: 500"
              className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
          </label>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1.5 sm:col-span-2">
            <span className="block text-xs font-medium text-slate-700">Định dạng tệp cho phép</span>
            <div className="flex flex-wrap gap-1.5">
              {FILE_PRESETS.map((preset) => {
                const selected = preset.exts.every((e) => activeExts.has(e));
                return (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={disabled}
                    aria-pressed={selected}
                    onClick={() => togglePreset(preset.exts)}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                      selected
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block space-y-1 text-xs font-medium text-slate-700">
            <span>Dung lượng tối đa (MB)</span>
            <input
              type="number"
              min={1}
              max={50}
              disabled={disabled}
              value={value.maxFileSizeMb ?? 10}
              onChange={(e) =>
                onChange({
                  ...value,
                  maxFileSizeMb: Math.min(50, Math.max(1, Number(e.target.value) || 10)),
                })
              }
              className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
          </label>
        </div>
      )}

      <div className="space-y-1.5">
        <label className="block text-sm font-medium text-slate-800">
          Tiêu chí chấm điểm (Rubric)
        </label>
        <textarea
          rows={3}
          disabled={disabled}
          value={rubric}
          onChange={(e) => {
            onRubricChange(e.target.value);
            onChange({ ...value, gradingRubric: e.target.value });
          }}
          placeholder="Mô tả thang điểm chi tiết, ý chính cần có hoặc yêu cầu trình bày…"
          className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
        />
      </div>
    </div>
  );
}
