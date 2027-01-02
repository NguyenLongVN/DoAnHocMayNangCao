import { Clock, Send, WifiOff } from 'lucide-react';
import { formatDateTimeVi } from '../../lib/pkce';
import { Badge, Button } from '../ui/Primitives';

export interface ExamTopBarProps {
  isGraded: boolean;
  purpose?: 'EXAM' | 'HOMEWORK' | string;
  hasTimeLimit?: boolean;
  dueAt?: string | null;
  answeredCount: number;
  totalQuestions: number;
  isOffline: boolean;
  pendingAnswerCount: number;
  lastSavedAt: string | null;
  remainingViolations: number;
  remainingSec: number;
  formatCountdown: (sec: number) => string;
  submitting: boolean;
  onOpenConfirmSubmit: () => void;
}

export function ExamTopBar({
  isGraded,
  purpose,
  hasTimeLimit = true,
  dueAt,
  answeredCount,
  totalQuestions,
  isOffline,
  pendingAnswerCount,
  lastSavedAt,
  remainingViolations,
  remainingSec,
  formatCountdown,
  submitting,
  onOpenConfirmSubmit,
}: ExamTopBarProps) {
  const isHomework = (purpose ?? '').toUpperCase() === 'HOMEWORK';

  return (
    <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white px-4 py-3 shadow-xs dark:border-[#242B35] dark:bg-[#131A24]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Badge tone={isHomework ? 'info' : isGraded ? 'info' : 'success'}>
            {isHomework ? 'BÀI TẬP CÂU HỎI' : isGraded ? 'PHÒNG THI GIÁM SÁT' : 'LUYỆN TẬP THÍCH ỨNG'}
          </Badge>
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Đã trả lời:{' '}
            <span className="font-mono-num">
              {answeredCount}/{totalQuestions}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isOffline ? (
            <Badge tone="warning">
              <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              Mất mạng — lưu cục bộ ({pendingAnswerCount} chờ đồng bộ)
            </Badge>
          ) : pendingAnswerCount > 0 ? (
            <span className="text-xs text-[#475569] dark:text-slate-300">Đang đồng bộ ({pendingAnswerCount})…</span>
          ) : lastSavedAt ? (
            <span className="text-xs text-[#15803D] dark:text-emerald-400">✓ Đã lưu lúc {lastSavedAt}</span>
          ) : null}

          {isGraded && !isHomework && (
            <Badge tone={remainingViolations <= 1 ? 'danger' : 'neutral'}>
              Còn {remainingViolations} điểm vi phạm
            </Badge>
          )}

          {isHomework && !hasTimeLimit ? (
            <div className="flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:bg-[#1D2738] dark:text-slate-200">
              <Clock className="h-4 w-4 text-indigo-500" aria-hidden="true" />
              {dueAt ? `Hạn nộp: ${formatDateTimeVi(dueAt)}` : 'Không giới hạn thời gian'}
            </div>
          ) : (
            <div
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-mono-num text-base font-bold ${
                remainingSec <= 120
                  ? 'bg-[#FEE2E2] text-[#B91C1C] dark:bg-rose-950/60 dark:text-rose-300'
                  : 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1D2738] dark:text-indigo-300'
              }`}
              aria-live="off"
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              {formatCountdown(remainingSec)}
            </div>
          )}

          <Button onClick={onOpenConfirmSubmit} loading={submitting}>
            <Send className="h-4 w-4" aria-hidden="true" />
            Nộp bài
          </Button>
        </div>
      </div>
    </header>
  );
}
