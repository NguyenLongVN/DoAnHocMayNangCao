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
  trackFocusLoss?: boolean;
  blockClipboard: boolean;
  preventScreenshot?: boolean;
  detectDevTools?: boolean;
  trackResizeAnomaly?: boolean;
  blurGraceSeconds?: number;
  initialViolationScore?: number;
  initialRemainingViolations?: number;
  onAutoSubmitted?: () => void;
  onSessionConflict?: () => void;
  onFocusViolation?: () => void;
  onBlockedShortcut?: (label: string) => void;
  onPrivacyShieldTrigger?: (reason: 'blur' | 'hidden' | 'fullscreen' | 'screenshot', autoHideAfterMs?: number) => void;
  onWindowRestored?: () => void;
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

function isFileInputTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement && target.type === 'file') return true;
  if (target instanceof HTMLLabelElement) {
    return Boolean(target.control instanceof HTMLInputElement && target.control.type === 'file') ||
      Boolean(target.querySelector('input[type="file"]'));
  }
  return Boolean(target.closest('label')?.querySelector('input[type="file"]'));
}

export function useExamLockdown({
  attemptId,
  sessionToken,
  enabled,
  requireFullscreen,
  trackFocusLoss = false,
  blockClipboard,
  preventScreenshot = false,
  detectDevTools = false,
  trackResizeAnomaly = false,
  blurGraceSeconds = 3,
  initialViolationScore = 0,
  initialRemainingViolations = 0,
  onAutoSubmitted,
  onSessionConflict,
  onBlockedShortcut,
  onFocusViolation,
  onPrivacyShieldTrigger,
  onWindowRestored,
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
  const lastScreenshotReportRef = useRef<number>(0);
  const lastScreenshotToastRef = useRef<number>(0);
  const lastWatermarkTamperRef = useRef<number>(0);
  const filePickerActiveRef = useRef(false);
  const filePickerSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      if (batch.some(event => event.violationType === 'TAB_HIDDEN' || event.violationType === 'WINDOW_BLUR')) {
        onFocusViolation?.();
      }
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
  }, [attemptId, sessionToken, onAutoSubmitted, onSessionConflict, onFocusViolation]);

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

  const recordWatermarkTamper = useCallback(() => {
    if (!enabled || !preventScreenshot || !attemptId) return;
    const now = Date.now();
    if (now - lastWatermarkTamperRef.current < 3500) return;
    lastWatermarkTamperRef.current = now;
    onBlockedShortcut?.('Phát hiện can thiệp lớp watermark bảo vệ đề thi.');
    void recordViolation('WATERMARK_TAMPER', { reason: 'dom_tamper' });
  }, [enabled, preventScreenshot, attemptId, onBlockedShortcut, recordViolation]);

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
    const graceMs = Math.max(1, blurGraceSeconds) * 1000;

    const isFilePickerExempt = () =>
      filePickerActiveRef.current ||
      (typeof document !== 'undefined' &&
        document.activeElement instanceof HTMLInputElement &&
        document.activeElement.type === 'file');

    const blurTracker = createBlurGraceTracker(
      graceMs,
      () => {
        if (trackFocusLoss && !isFilePickerExempt()) {
          void recordViolation('WINDOW_BLUR', { blurGraceSeconds, durationMs: graceMs });
        }
      },
    );

    const scheduleReleaseFilePicker = (delayMs: number) => {
      if (filePickerSafetyTimerRef.current) clearTimeout(filePickerSafetyTimerRef.current);
      filePickerSafetyTimerRef.current = setTimeout(() => {
        filePickerActiveRef.current = false;
        filePickerSafetyTimerRef.current = null;
      }, delayMs);
    };

    const onDocumentClickCapture = (e: MouseEvent) => {
      if (isFileInputTarget(e.target)) {
        filePickerActiveRef.current = true;
        blurTracker.handleFocus();
        scheduleReleaseFilePicker(60_000);
      }
    };

    const onFilePickerDoneCapture = (e: Event) => {
      if (e.target instanceof HTMLInputElement && e.target.type === 'file') {
        blurTracker.handleFocus();
        baselineAreaRef.current = window.innerWidth * window.innerHeight;
        scheduleReleaseFilePicker(1200);
      }
    };

    const onFullscreenChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      if (requireFullscreen && !fs && !isFilePickerExempt()) {
        if (preventScreenshot) onPrivacyShieldTrigger?.('fullscreen');
        void recordViolation('EXIT_FULLSCREEN');
      } else if (fs) {
        baselineAreaRef.current = window.innerWidth * window.innerHeight;
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden && !isFilePickerExempt()) {
        if (preventScreenshot) onPrivacyShieldTrigger?.('hidden');
        if (trackFocusLoss) void recordViolation('TAB_HIDDEN');
      } else if (!document.hidden && preventScreenshot) {
        onWindowRestored?.();
      }
    };

    const onWindowBlur = () => {
      if (!isFilePickerExempt()) {
        if (preventScreenshot) onPrivacyShieldTrigger?.('blur');
        if (trackFocusLoss) blurTracker.handleBlur();
      }
    };

    const onWindowFocus = () => {
      blurTracker.handleFocus();
      if (preventScreenshot) onWindowRestored?.();
      if (filePickerActiveRef.current) {
        baselineAreaRef.current = window.innerWidth * window.innerHeight;
        scheduleReleaseFilePicker(1200);
      }
    };

    const onResize = () => {
      if (isFilePickerExempt()) return;
      if (trackResizeAnomaly) {
        const curArea = window.innerWidth * window.innerHeight;
        const base = baselineAreaRef.current || curArea;
        if (base > 0 && (base - curArea) / base > 0.15) {
          void recordViolation('RESIZE_ANOMALY', {
            width: window.innerWidth,
            height: window.innerHeight,
          });
        }
      }
      if (detectDevTools) {
        const widthDiff = window.outerWidth - window.innerWidth;
        const heightDiff = window.outerHeight - window.innerHeight;
        const now = Date.now();
        if ((widthDiff > 160 || heightDiff > 180) && now - lastDevtoolsReportRef.current > 15_000) {
          lastDevtoolsReportRef.current = now;
          void recordViolation('DEVTOOLS_SUSPECTED', { widthDiff, heightDiff });
        }
      }
    };

    const onClipboard = (e: ClipboardEvent) => {
      if (!blockClipboard) return;
      e.preventDefault();
      onBlockedShortcut?.('Sao chép/dán nội dung bị khóa trong giờ thi.');
      void recordViolation('CLIPBOARD_ATTEMPT', { type: e.type });
    };

    const onContextMenu = (e: MouseEvent) => {
      if (!blockClipboard && !preventScreenshot) return;
      e.preventDefault();
    };

    const onDragStart = (e: DragEvent) => {
      if (!preventScreenshot) return;
      e.preventDefault();
    };

    const triggerScreenshotAttempt = (keyLabel: string, clearClipboard = false) => {
      if (clearClipboard) {
        try {
          void navigator.clipboard?.writeText?.('');
        } catch {
          // Ignore clipboard write refusal
        }
      }
      onPrivacyShieldTrigger?.('screenshot', 1800);
      const now = Date.now();
      if (now - lastScreenshotToastRef.current >= 1000) {
        lastScreenshotToastRef.current = now;
        onBlockedShortcut?.('Phát hiện thao tác chụp hoặc in màn hình. Nội dung đã được tạm ẩn.');
      }
      if (now - lastScreenshotReportRef.current >= 3000) {
        lastScreenshotReportRef.current = now;
        void recordViolation('SCREENSHOT_ATTEMPT', { key: keyLabel });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const code = (e.code || '').toLowerCase();
      const mod = e.ctrlKey || e.metaKey;

      const isPrintScreen = e.key === 'PrintScreen' || code === 'printscreen';
      const isPrintOrSaveShortcut = mod && (key === 'p' || key === 's');
      const isDevtools =
        e.key === 'F12' ||
        (mod && e.shiftKey && (key === 'i' || key === 'j' || key === 'c'));

      if (preventScreenshot && (isPrintScreen || isPrintOrSaveShortcut)) {
        e.preventDefault();
        triggerScreenshotAttempt(e.key || e.code, isPrintScreen || (mod && e.shiftKey && key === 's'));
        return;
      }

      if ((detectDevTools || preventScreenshot) && isDevtools) {
        e.preventDefault();
        if (preventScreenshot) {
          onPrivacyShieldTrigger?.('screenshot', 1800);
          onBlockedShortcut?.('Không được mở công cụ nhà phát triển trong phòng thi bảo vệ.');
          const now = Date.now();
          if (now - lastScreenshotReportRef.current >= 3000) {
            lastScreenshotReportRef.current = now;
            void recordViolation('SCREENSHOT_ATTEMPT', { key: e.key });
          }
        } else {
          onBlockedShortcut?.('Không được mở công cụ nhà phát triển khi làm bài.');
          void recordViolation('DEVTOOLS_SUSPECTED', { key: e.key });
        }
        return;
      }

      if ((requireFullscreen || blockClipboard || detectDevTools) && isPrintScreen) {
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

    const onKeyUp = (e: KeyboardEvent) => {
      if (!preventScreenshot) return;
      const code = (e.code || '').toLowerCase();
      if (e.key === 'PrintScreen' || code === 'printscreen') {
        e.preventDefault();
        triggerScreenshotAttempt('PrintScreen', true);
      }
    };

    document.addEventListener('click', onDocumentClickCapture, true);
    document.addEventListener('change', onFilePickerDoneCapture, true);
    document.addEventListener('cancel', onFilePickerDoneCapture, true);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('resize', onResize);
    document.addEventListener('copy', onClipboard);
    document.addEventListener('cut', onClipboard);
    document.addEventListener('paste', onClipboard);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('dragstart', onDragStart);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);

    return () => {
      blurTracker.dispose();
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
      if (filePickerSafetyTimerRef.current) clearTimeout(filePickerSafetyTimerRef.current);
      document.removeEventListener('click', onDocumentClickCapture, true);
      document.removeEventListener('change', onFilePickerDoneCapture, true);
      document.removeEventListener('cancel', onFilePickerDoneCapture, true);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('copy', onClipboard);
      document.removeEventListener('cut', onClipboard);
      document.removeEventListener('paste', onClipboard);
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('dragstart', onDragStart);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [
    enabled,
    requireFullscreen,
    trackFocusLoss,
    blockClipboard,
    preventScreenshot,
    detectDevTools,
    trackResizeAnomaly,
    blurGraceSeconds,
    recordViolation,
    onBlockedShortcut,
    onPrivacyShieldTrigger,
    onWindowRestored,
  ]);

  return useMemo(() => ({
    isFullscreen,
    violationScore,
    remainingViolations,
    pendingEventsCount,
    requestFullscreen,
    flushEvents,
    recordViolation,
    recordWatermarkTamper,
  }), [isFullscreen, violationScore, remainingViolations, pendingEventsCount, requestFullscreen, flushEvents, recordViolation, recordWatermarkTamper]);
}
