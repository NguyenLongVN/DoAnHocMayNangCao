import { AlertTriangle, CheckCircle2, HelpCircle, TrendingUp } from 'lucide-react';

export type MasteryStatus = 'GAP' | 'SHAKY' | 'STRONG' | 'INSUFFICIENT_DATA';

export interface MasteryThresholds { confidence: number; gap: number; strong: number }

// Older API responses omit thresholds. Live pages prefer the rules returned by the API.
export const MASTERY = { confidence: 0.30, gap: 0.50, strong: 0.80 } as const;

export function classifyMasteryStatus(masteryScore: number, confidence: number, rules: MasteryThresholds = MASTERY): MasteryStatus {
  if (confidence < rules.confidence) return 'INSUFFICIENT_DATA';
  if (masteryScore < rules.gap) return 'GAP';
  if (masteryScore < rules.strong) return 'SHAKY';
  return 'STRONG';
}

const config: Record<
  MasteryStatus,
  { label: string; classes: string; Icon: typeof AlertTriangle }
> = {
  GAP: {
    label: 'Cần củng cố',
    classes: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
    Icon: AlertTriangle,
  },
  SHAKY: {
    label: 'Chưa vững',
    classes: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
    Icon: TrendingUp,
  },
  STRONG: {
    label: 'Thành thạo',
    classes: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]',
    Icon: CheckCircle2,
  },
  INSUFFICIENT_DATA: {
    label: 'Chưa đủ dữ liệu',
    classes: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
    Icon: HelpCircle,
  },
};

export function MasteryBadge({
  status,
  score,
}: {
  status: MasteryStatus;
  score?: number;
}) {
  const { label, classes, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold tabular-nums ${classes}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
      {score !== undefined && (
        <span className="font-mono-num opacity-90">({Math.round(score * 100)}%)</span>
      )}
    </span>
  );
}
