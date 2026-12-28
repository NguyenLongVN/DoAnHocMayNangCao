import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { normalizeAllowedExtensions } from '../../lib/upload';

export const FILE_REQUIREMENT_PRESETS: Array<{ label: string; exts: string[] }> = [
  { label: 'PDF (.pdf)', exts: ['.pdf'] },
  { label: 'Word (.docx)', exts: ['.docx'] },
  { label: 'Ảnh (.jpg, .jpeg, .png)', exts: ['.jpg', '.jpeg', '.png', '.webp'] },
  { label: 'Nén (.zip)', exts: ['.zip'] },
  { label: 'Code (.py, .cpp, .cs)', exts: ['.py', '.cpp', '.cs'] },
];

interface FileRequirementFieldsProps {
  allowedExtensions: string[];
  maxFileSizeMb: number;
  maxLimitMb?: number;
  disabled?: boolean;
  onChangeExtensions: (next: string[]) => void;
  onChangeMaxSizeMb: (next: number) => void;
}

export function FileRequirementFields({
  allowedExtensions,
  maxFileSizeMb,
  maxLimitMb = 20,
  disabled = false,
  onChangeExtensions,
  onChangeMaxSizeMb,
}: FileRequirementFieldsProps) {
  const [customExtInput, setCustomExtInput] = useState('');
  const normalized = normalizeAllowedExtensions(allowedExtensions);
  const activeSet = new Set(normalized);

  const togglePreset = (exts: string[]) => {
    const next = new Set(activeSet);
    const allPresent = exts.every((e) => next.has(e));
    if (allPresent) {
      exts.forEach((e) => next.delete(e));
    } else {
      exts.forEach((e) => next.add(e));
    }
    onChangeExtensions(Array.from(next));
  };

  const addCustomExtensions = () => {
    const parts = customExtInput
      .split(/[,\s;]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const merged = normalizeAllowedExtensions([...normalized, ...parts]);
    onChangeExtensions(merged);
    setCustomExtInput('');
  };

  const removeExt = (ext: string) => {
    onChangeExtensions(normalized.filter((x) => x !== ext));
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="space-y-1.5 sm:col-span-2">
          <span className="block text-xs font-medium text-slate-700">Định dạng tệp cho phép</span>
          <div className="flex flex-wrap gap-1.5">
            {FILE_REQUIREMENT_PRESETS.map((preset) => {
              const selected = preset.exts.every((e) => activeSet.has(e));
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
            max={maxLimitMb}
            disabled={disabled}
            value={maxFileSizeMb}
            onChange={(e) =>
              onChangeMaxSizeMb(
                Math.min(maxLimitMb, Math.max(1, Number(e.target.value) || 10)),
              )
            }
            className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
          />
        </label>
      </div>

      {/* Custom extension input + selected chips */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            disabled={disabled}
            aria-label="Đuôi tệp tùy chỉnh"
            value={customExtInput}
            onChange={(e) => setCustomExtInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addCustomExtensions();
              }
            }}
            placeholder="Đuôi tùy chỉnh (vd: .txt, .csv)…"
            className="h-9 min-w-[180px] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="button"
            disabled={disabled || !customExtInput.trim()}
            onClick={addCustomExtensions}
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Thêm đuôi
          </button>
        </div>

        {normalized.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500">Đang chấp nhận:</span>
            {normalized.map((ext) => (
              <span
                key={ext}
                className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 font-mono-num text-[11px] font-semibold text-indigo-700"
              >
                {ext}
                {!disabled && (
                  <button
                    type="button"
                    aria-label={`Bỏ định dạng ${ext}`}
                    onClick={() => removeExt(ext)}
                    className="rounded-full p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
