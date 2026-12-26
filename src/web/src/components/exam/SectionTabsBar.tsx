import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { formatScore } from '../../lib/pkce';
import { Button, Input } from '../ui/Primitives';
import { ConfirmDialog } from '../ui/Modal';
import type { BuilderQuestionDraft, ExamSection } from './ExamQuestionCardEditor';

interface SectionTabsBarProps {
  sections: ExamSection[];
  activeSectionId: string;
  questions: BuilderQuestionDraft[];
  disabled?: boolean;
  onSelectSection: (sectionId: string) => void;
  onAddSection: () => void;
  onUpdateSection: (sectionId: string, patch: Partial<ExamSection>) => void;
  onDeleteSection: (sectionId: string) => void;
}

export function SectionTabsBar({
  sections,
  activeSectionId,
  questions,
  disabled = false,
  onSelectSection,
  onAddSection,
  onUpdateSection,
  onDeleteSection,
}: SectionTabsBarProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const activeSection = sections.find((s) => s.id === activeSectionId) ?? sections[0];
  const activeSectionQuestions = questions.filter((q) => q.sectionId === activeSection?.id);

  const handleRequestDelete = () => {
    if (!activeSection || sections.length <= 1 || disabled) return;
    if (activeSectionQuestions.length > 0) {
      setConfirmDeleteId(activeSection.id);
    } else {
      onDeleteSection(activeSection.id);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div role="tablist" aria-label="Các phần thi" className="flex flex-wrap items-center gap-1.5">
          {sections.map((sec) => {
            const secQuestions = questions.filter((q) => q.sectionId === sec.id);
            const secPoints = secQuestions.reduce((acc, q) => acc + (Number(q.maxPoints) || 0), 0);
            const isSelected = sec.id === activeSection?.id;
            return (
              <button
                key={sec.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onSelectSection(sec.id)}
                className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                  isSelected
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span>{sec.title || 'Phần thi'}</span>
                <span
                  className={`rounded-full px-2 py-0.5 font-mono-num text-[11px] ${
                    isSelected ? 'bg-white/20 text-white' : 'bg-white text-slate-600'
                  }`}
                >
                  {secQuestions.length} câu • {formatScore(secPoints)}đ
                </span>
              </button>
            );
          })}

          {!disabled && (
            <Button size="sm" variant="soft" onClick={onAddSection}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Thêm phần thi
            </Button>
          )}
        </div>

        {!disabled && sections.length > 1 && activeSection && (
          <button
            type="button"
            onClick={handleRequestDelete}
            className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Xóa phần này
          </button>
        )}
      </div>

      {activeSection && (
        <div className="grid gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4 sm:grid-cols-2">
          <Input
            label="Tiêu đề phần thi"
            disabled={disabled}
            value={activeSection.title}
            onChange={(e) => onUpdateSection(activeSection.id, { title: e.target.value })}
            placeholder="Ví dụ: Phần 1: Trắc nghiệm khách quan…"
          />
          <Input
            label="Hướng dẫn riêng cho phần thi (tùy chọn)"
            disabled={disabled}
            value={activeSection.instructions}
            onChange={(e) => onUpdateSection(activeSection.id, { instructions: e.target.value })}
            placeholder="Ví dụ: Chọn đáp án đúng nhất cho mỗi câu hỏi…"
          />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteId)}
        danger
        title="Xóa phần thi này?"
        confirmLabel="Xóa phần thi"
        description={`Phần thi "${activeSection?.title}" đang chứa ${activeSectionQuestions.length} câu hỏi. Xóa phần này sẽ xóa toàn bộ câu hỏi bên trong.`}
        onClose={() => setConfirmDeleteId(null)}
        onConfirm={() => {
          if (confirmDeleteId) onDeleteSection(confirmDeleteId);
          setConfirmDeleteId(null);
        }}
      />
    </div>
  );
}
