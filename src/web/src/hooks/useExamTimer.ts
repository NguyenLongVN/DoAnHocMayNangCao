import { useEffect, useMemo, useRef, useState } from 'react';

export interface UseExamTimerOptions {
  enabled: boolean;
  enteredExam: boolean;
  deadlineAt?: string | null;
  receivedAt?: number;
  serverTime?: string | null;
  onTimeExpired: () => void;
}

/**
 * Server-synced exam countdown hook.
 * Computes remaining seconds from serverTime/deadlineAt so page reloads never reset the clock.
 */
export function useExamTimer({
  enabled,
  enteredExam,
  deadlineAt,
  serverTime,
  receivedAt,
  onTimeExpired,
}: UseExamTimerOptions): number {
  const [remainingSec, setRemainingSec] = useState(0);
  const autoSubmitTriggeredRef = useRef(false);
  const onTimeExpiredRef = useRef(onTimeExpired);
  onTimeExpiredRef.current = onTimeExpired;
  const serverOffsetMs = useMemo(() => serverTime ? Date.parse(serverTime) - (receivedAt ?? Date.now()) : 0, [serverTime, receivedAt]);
  useEffect(() => { autoSubmitTriggeredRef.current = false; }, [deadlineAt]);

  useEffect(() => {
    if (!enabled || !deadlineAt || !serverTime) return;
    const deadlineMs = new Date(deadlineAt).getTime();

    const tick = () => {
      const syncedNow = Date.now() + serverOffsetMs;
      const secs = Math.max(0, Math.floor((deadlineMs - syncedNow) / 1000));
      setRemainingSec(secs);
      if (secs === 0 && !autoSubmitTriggeredRef.current && enteredExam) {
        autoSubmitTriggeredRef.current = true;
        onTimeExpiredRef.current();
      }
    };

    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [enabled, enteredExam, deadlineAt, serverTime, serverOffsetMs]);

  return remainingSec;
}
