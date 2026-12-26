import type { InteractionType } from '../../types/interaction';

export interface QuestionTypeMeta {
  value: InteractionType;
  legacyBuilderValue: string;
  label: string;
  group: 'QUIZ' | 'INTERACTIVE' | 'WRITING';
}

export const QUESTION_TYPE_CATALOG: QuestionTypeMeta[] = [
  // Nhóm Trắc nghiệm
  {
    value: 'TRUE_FALSE',
    legacyBuilderValue: 'TRUE_FALSE_PRESET',
    label: 'Đúng / Sai',
    group: 'QUIZ',
  },
  {
    value: 'TRUE_FALSE_GROUP',
    legacyBuilderValue: 'TRUE_FALSE_GROUP',
    label: 'Đúng / Sai nhiều ý (a, b, c, d)',
    group: 'QUIZ',
  },
  {
    value: 'SINGLE_CHOICE',
    legacyBuilderValue: 'SINGLE',
    label: 'Trắc nghiệm (A, B, C, D...)',
    group: 'QUIZ',
  },
  {
    value: 'MULTI_CHOICE',
    legacyBuilderValue: 'MULTI',
    label: 'Trắc nghiệm nhiều đáp án',
    group: 'QUIZ',
  },
  // Nhóm Tương tác
  {
    value: 'MATCHING',
    legacyBuilderValue: 'MATCHING',
    label: 'Ghép nối (Cột A – Cột B)',
    group: 'INTERACTIVE',
  },
  {
    value: 'FILL_BLANK',
    legacyBuilderValue: 'FILL_BLANK',
    label: 'Điền vào chỗ trống',
    group: 'INTERACTIVE',
  },
  {
    value: 'ORDERING',
    legacyBuilderValue: 'ORDERING',
    label: 'Sắp xếp thứ tự',
    group: 'INTERACTIVE',
  },
  // Nhóm Tự luận
  {
    value: 'SHORT_ANSWER',
    legacyBuilderValue: 'SHORT',
    label: 'Trả lời ngắn (Điền từ / Số)',
    group: 'WRITING',
  },
  {
    value: 'ESSAY',
    legacyBuilderValue: 'ESSAY',
    label: 'Tự luận / Đoạn văn',
    group: 'WRITING',
  },
  {
    value: 'FILE_UPLOAD',
    legacyBuilderValue: 'FILE',
    label: 'Nộp tệp bài làm',
    group: 'WRITING',
  },
];

const GROUP_LABELS: Record<QuestionTypeMeta['group'], string> = {
  QUIZ: 'Nhóm Trắc nghiệm',
  INTERACTIVE: 'Nhóm Tương tác',
  WRITING: 'Nhóm Tự luận',
};

interface QuestionTypePickerProps {
  id?: string;
  value: InteractionType;
  onChange: (next: InteractionType) => void;
  variant?: 'select' | 'grid' | 'popover';
  allowedTypes?: InteractionType[];
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export function QuestionTypePicker({
  id,
  value,
  onChange,
  allowedTypes,
  disabled = false,
  ariaLabel = 'Dạng câu hỏi',
  className = '',
}: QuestionTypePickerProps) {
  const items = allowedTypes
    ? QUESTION_TYPE_CATALOG.filter((item) => allowedTypes.includes(item.value))
    : QUESTION_TYPE_CATALOG;

  const currentMeta = items.find((i) => i.value === value) ?? items[0];
  const groups: Array<QuestionTypeMeta['group']> = ['QUIZ', 'INTERACTIVE', 'WRITING'];

  return (
    <select
      id={id}
      aria-label={ariaLabel}
      disabled={disabled}
      value={currentMeta.legacyBuilderValue}
      onChange={(e) => {
        const found = items.find(
          (i) => i.legacyBuilderValue === e.target.value || i.value === e.target.value,
        );
        if (found) onChange(found.value);
      }}
      className={`h-9 sm:h-10 rounded-xl border border-slate-200 bg-white px-3 pr-8 text-sm font-medium text-slate-800 transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none min-w-0 max-w-full disabled:bg-slate-50 disabled:text-slate-500 ${className}`}
    >
      {groups.map((grp) => {
        const grpItems = items.filter((i) => i.group === grp);
        if (grpItems.length === 0) return null;
        return (
          <optgroup key={grp} label={GROUP_LABELS[grp]}>
            {grpItems.map((it) => (
              <option key={it.value} value={it.legacyBuilderValue}>
                {it.label}
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}
