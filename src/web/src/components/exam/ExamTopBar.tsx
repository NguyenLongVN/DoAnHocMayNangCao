import { Clock, Send, WifiOff } from 'lucide-react';
import { Badge, Button } from '../ui/Primitives';

export interface ExamTopBarProps {
  isGraded: boolean;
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
  return (
    <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white px-4 py-3 shadow-xs">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Badge tone={isGraded ? 'info' : 'success'}>
            {isGraded ? 'PHÒNG THI GIÁM SÁT' : 'LUYỆN TẬP THÍCH ỨNG'}
          </Badge>
          <span className="text-sm font-semibold">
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
            <span className="text-xs text-[#475569]">Đang đồng bộ ({pendingAnswerCount})…</span>
          ) : lastSavedAt ? (
            <span className="text-xs text-[#15803D]">✓ Đã lưu lúc {lastSavedAt}</span>
          ) : null}

          {isGraded && (
            <Badge tone={remainingViolations <= 1 ? 'danger' : 'neutral'}>
              Vi phạm còn lại: <span className="font-mono-num">{remainingViolations}</span>
            </Badge>
          )}

          <div
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-mono-num text-base font-bold ${
              remainingSec <= 120
                ? 'bg-[#FEE2E2] text-[#B91C1C]'
                : 'bg-[#EFF6FF] text-[#1D4ED8]'
            }`}
            aria-live="off"
          >
            <Clock className="h-4 w-4" aria-hidden="true" />
            {formatCountdown(remainingSec)}
          </div>

          <Button onClick={onOpenConfirmSubmit} loading={submitting}>
            <Send className="h-4 w-4" aria-hidden="true" />
            Nộp bài
          </Button>
        </div>
      </div>
    </header>
  );
}
