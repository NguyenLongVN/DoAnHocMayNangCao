import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, isApiError } from '../lib/api-client';
import {
  enqueuePendingEvent,
  getPendingEvents,
  removePendingEvents,
} from '../lib/examOfflineQueue';

export interface ViolationBatchResponse {
  addedWeight: number;
  violationScore: number;
  remainingViolations: number;
  autoSubmitted: boolean;
}

export interface UseExamLockdownOptions {
  attemptId: string;
  sessionToken: string | null;
  enabled: boolean;
  requireFullscreen: boolean;
  blockClipboard: boolean;
  blurGraceSeconds?: number;
  initialViolationScore?: number;
  initialRemainingViolations?: number;
  onAutoSubmitted?: () => void;
  onSessionConflict?: () => void;
  onBlockedShortcut?: (label: string) => void;
}

export function createBlurGraceTracker(
  graceMs: number,
  onViolation: () => void,
) {
  let timer: ReturnType<typeof setTimeout> | null = null;

  return {
    handleBlur() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        onViolation();
      }, graceMs);
    },
    handleFocus() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
    dispose() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function useExamLockdown({
  attemptId,
  sessionToken,
  enabled,
  requireFullscreen,
  blockClipboard,
  blurGraceSeconds = 3,
  initialViolationScore = 0,
  initialRemainingViolations = 0,
  onAutoSubmitted,
  onSessionConflict,
  onBlockedShortcut,
}: UseExamLockdownOptions) {
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false,
  );
  const [violationScore, setViolationScore] = useState(initialViolationScore);
  const [remainingViolations, setRemainingViolations] = useState(initialRemainingViolations);
  useEffect(() => {
    setViolationScore(initialViolationScore);
    setRemainingViolations(initialRemainingViolations);
  }, [attemptId, initialViolationScore, initialRemainingViolations]);
  const [pendingEventsCount, setPendingEventsCount] = useState(0);

  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushingRef = useRef(false);
  const baselineAreaRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerWidth * window.innerHeight : 1,
  );
  const lastDevtoolsReportRef = useRef<number>(0);

  const flushEvents = useCallback(async () => {
    if (!attemptId || !sessionToken || flushingRef.current) return;
    flushingRef.current = true;
    try {
      const queued = await getPendingEvents(attemptId);
      setPendingEventsCount(queued.length);
      if (queued.length === 0) return;

      const batch = queued.slice(0, 20);
      const res = await apiFetch<ViolationBatchResponse>(
        `/api/v1/attempts/${attemptId}/events`,
        {
          method: 'POST',
          headers: { 'X-Exam-Session': sessionToken },
          body: JSON.stringify({
            events: batch.map((e) => ({
              eventUid: e.eventUid,
              violationType: e.violationType,
              occurredAt: e.occurredAt,
              details: e.details ?? null,
            })),
          }),
        },
      );

      await removePendingEvents(batch.map((b) => b.eventUid));
      setViolationScore(res.violationScore);
      setRemainingViolations(res.remainingViolations);
      const remainingQueued = await getPendingEvents(attemptId);
      setPendingEventsCount(remainingQueued.length);

      if (res.autoSubmitted) {
        onAutoSubmitted?.();
      } else if (remainingQueued.length > 0) {
        // Drain next batch cleanly
        flushTimerRef.current = setTimeout(() => void flushEvents(), 300);
      }
    } catch (err) {
      if (isApiError(err) && err.errorCode === 'EXAM_SESSION_CONFLICT') {
        onSessionConflict?.();
      }
    } finally {
      flushingRef.current = false;
    }
  }, [attemptId, sessionToken, onAutoSubmitted, onSessionConflict]);

  const recordViolation = useCallback(
    async (violationType: string, details?: Record<string, unknown>) => {
      if (!enabled || !attemptId) return;
      await enqueuePendingEvent({
        eventUid: makeUuid(),
        attemptId,
        violationType,
        occurredAt: new Date().toISOString(),
        details,
      });
      const queued = await getPendingEvents(attemptId);
      setPendingEventsCount(queued.length);

      if (queued.length >= 20) {
        if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
        void flushEvents();
      } else {
        if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
        flushTimerRef.current = setTimeout(() => void flushEvents(), 2000);
      }
    },
    [enabled, attemptId, flushEvents],
  );

  const requestFullscreen = useCallback(async () => {
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
        baselineAreaRef.current = window.innerWidth * window.innerHeight;
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }, []);

  useEffect(() => {
    if (!enabled) return;

    baselineAreaRef.current = window.innerWidth * window.innerHeight;

    const onFullscreenChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      if (requireFullscreen && !fs) {
        void recordViolation('EXIT_FULLSCREEN');
      } else if (fs) {
        baselineAreaRef.current = window.innerWidth * window.innerHeight;
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        void recordViolation('TAB_HIDDEN');
      }
    };

    const blurTracker = createBlurGraceTracker(
      Math.max(1, blurGraceSeconds) * 1000,
      () => void recordViolation('WINDOW_BLUR', { blurGraceSeconds }),
    );

    const onWindowBlur = () => blurTracker.handleBlur();
    const onWindowFocus = () => blurTracker.handleFocus();

    const onResize = () => {
      const curArea = window.innerWidth * window.innerHeight;
      const base = baselineAreaRef.current || curArea;
      if (base > 0 && (base - curArea) / base > 0.15) {
        void recordViolation('RESIZE_ANOMALY', {
          width: window.innerWidth,
          height: window.innerHeight,
        });
      }
      const widthDiff = window.outerWidth - window.innerWidth;
      const heightDiff = window.outerHeight - window.innerHeight;
      const now = Date.now();
      if ((widthDiff > 160 || heightDiff > 180) && now - lastDevtoolsReportRef.current > 15_000) {
        lastDevtoolsReportRef.current = now;
        void recordViolation('DEVTOOLS_SUSPECTED', { widthDiff, heightDiff });
      }
    };

    const onClipboard = (e: ClipboardEvent) => {
      if (!blockClipboard) return;
      e.preventDefault();
      onBlockedShortcut?.('Sao chép/dán nội dung bị khóa trong giờ thi.');
      void recordViolation('CLIPBOARD_ATTEMPT', { type: e.type });
    };

    const onContextMenu = (e: MouseEvent) => {
      if (!blockClipboard) return;
      e.preventDefault();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;

      const isDevtools =
        e.key === 'F12' ||
        (mod && e.shiftKey && (key === 'i' || key === 'j' || key === 'c'));

      if (isDevtools) {
        e.preventDefault();
        onBlockedShortcut?.('Không được mở công cụ nhà phát triển khi làm bài.');
        void recordViolation('DEVTOOLS_SUSPECTED', { key: e.key });
        return;
      }

      if (e.key === 'PrintScreen') {
        e.preventDefault();
        onBlockedShortcut?.('Phím chụp màn hình đã bị vô hiệu hóa.');
        void recordViolation('SHORTCUT_BLOCKED', { key: 'PrintScreen' });
        return;
      }

      if (blockClipboard && mod && (key === 'c' || key === 'v' || key === 'x')) {
        e.preventDefault();
        onBlockedShortcut?.('Phím tắt sao chép/dán đã bị vô hiệu hóa.');
        void recordViolation('CLIPBOARD_ATTEMPT', { key: `${mod ? 'Ctrl+' : ''}${key}` });
      }
    };

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('resize', onResize);
    document.addEventListener('copy', onClipboard);
    document.addEventListener('cut', onClipboard);
    document.addEventListener('paste', onClipboard);
    document.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKeyDown, true);

    return () => {
      blurTracker.dispose();
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('copy', onClipboard);
      document.removeEventListener('cut', onClipboard);
      document.removeEventListener('paste', onClipboard);
      document.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [
    enabled,
    requireFullscreen,
    blockClipboard,
    blurGraceSeconds,
    recordViolation,
    onBlockedShortcut,
  ]);

  return useMemo(() => ({
    isFullscreen,
    violationScore,
    remainingViolations,
    pendingEventsCount,
    requestFullscreen,
    flushEvents,
  }), [isFullscreen, violationScore, remainingViolations, pendingEventsCount, requestFullscreen, flushEvents]);
}
