import { formatVietnamTime } from '../lib/vietnamTime';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType, useParams } from 'react-router-dom';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  EyeOff,
  Flag,
  Lock,
  Maximize2,
  Send,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { formatQuestionTypeLabel } from '../lib/displayLabels';
import { presignAndUploadFile } from '../lib/upload';
import {
  isInteractiveStructuredType,
  resolveInteractionType,
  type StudentStructuredAnswer,
} from '../types/interaction';
import {
  ClientSeqManager,
  clearAttemptOfflineQueue,
  computeBackoffDelayMs,
  enqueuePendingAnswer,
  flushPendingAnswers,
  getPendingAnswers,
} from '../lib/examOfflineQueue';
import { useExamLockdown } from '../hooks/useExamLockdown';
import { useExamTimer } from '../hooks/useExamTimer';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { Badge, Button, Skeleton, Textarea } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';
import { ExamTopBar } from '../components/exam/ExamTopBar';
import { ExamQuestionNavigator } from '../components/exam/ExamQuestionNavigator';
import { ExamWatermark } from '../components/exam/ExamWatermark';
import { RichContentRenderer } from '../components/assignment/RichContentRenderer';
import { QuestionInteractionView } from '../components/question/QuestionInteractionView';
import { hasSupervision, type Supervision } from '../components/exam/Supervision';

export interface PublicOptionDto {
  id: string;
  label: string;
  content: string;
}

export interface AttemptQuestionDto {
  id: string;
  attemptId: string;
  position: number;
  type: 'SINGLE' | 'MULTI' | 'SHORT';
  interactionType?: string | null;
  interactionConfig?: unknown;
  contentSnapshot: string;
  optionsSnapshot: PublicOptionDto[];
  maxPoints: number;
}

export interface SavedAnswerDto {
  snapshotId: string;
  selectedOptionIds: string[];
  textAnswer?: string | null;
  structuredAnswer?: StudentStructuredAnswer | null;
  clientSeq: number;
  updatedAt: string;
}

export interface AttemptPayload {
  attemptId: string;
  quizId: string;
  classId?: string;
  title?: string;
  purpose?: 'EXAM' | 'HOMEWORK' | string;
  linkedAssignmentId?: string | null;
  hasTimeLimit?: boolean;
  durationMinutes?: number | null;
  closeAt?: string | null;
  showAnswersAfterSubmit?: boolean;
  status: string;
  attemptMode: 'GRADED' | 'PRACTICE';
  startedAt: string;
  deadlineAt: string;
  serverTime: string;
  server_time?: string;
  receivedAt?: number;
  remainingSeconds: number;
  maxViolations: number;
  violationScore: number;
  remainingViolationPoints: number;
  autoSubmitOnLimit: boolean;
  supervision?: Supervision & {
    version?: number;
    maxViolations?: number;
    autoSubmitOnLimit?: boolean;
  };
  sessionToken?: string | null;
  questions: AttemptQuestionDto[];
  savedAnswers: SavedAnswerDto[];
}

interface AnswerDraft {
  selectedOptionIds: string[];
  textAnswer: string;
  structuredAnswer?: StudentStructuredAnswer | null;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, seconds);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

const syncError = (count: number) =>
  `Chưa đồng bộ được ${count} câu trả lời. Đang giữ trên thiết bị, vui lòng thử nộp lại.`;

export function ExamAttemptPage() {
  const { attemptId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);

  const navState = useNavigationType() === 'POP'
    ? null
    : (location.state as { initialAttempt?: AttemptPayload; rulesAccepted?: boolean } | null);
  const initialFromNav = navState?.initialAttempt;
  const rulesAcceptedFromClass = Boolean(navState?.rulesAccepted);
  const flagsStorageKey = attemptId ? `smartclass_exam_flags_${attemptId}` : '';

  const [attempt, setAttempt] = useState<AttemptPayload | null>(initialFromNav ?? null);
  const [sessionToken, setSessionToken] = useState<string | null>(initialFromNav?.sessionToken ?? null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [preExamGateOpen, setPreExamGateOpen] = useState<boolean>(
    (initialFromNav?.attemptMode ?? 'GRADED') === 'GRADED',
  );
  const [enteredExam, setEnteredExam] = useState<boolean>(
    initialFromNav?.attemptMode === 'PRACTICE',
  );

  const [drafts, setDrafts] = useState<Record<string, AnswerDraft>>({});
  const [flaggedIds, setFlaggedIds] = useState<Set<string>>(() => {
    if (!attemptId) return new Set();
    try {
      const raw = window.localStorage.getItem(`smartclass_exam_flags_${attemptId}`);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return new Set(arr.filter((x): x is string => typeof x === 'string'));
      }
    } catch {
      // ignore storage errors
    }
    return new Set();
  });
  const [currentIdx, setCurrentIdx] = useState(0);

  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [pendingAnswerCount, setPendingAnswerCount] = useState(0);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [isSessionConflict, setIsSessionConflict] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingFileQId, setUploadingFileQId] = useState<string | null>(null);
  const [fullscreenFallbackAccepted, setFullscreenFallbackAccepted] = useState(false);
  const [fullscreenDenied, setFullscreenDenied] = useState(false);

  const seqManagerRef = useRef<ClientSeqManager>(new ClientSeqManager(attemptId));
  const retryCountRef = useRef(0);
  const debounceFlushRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writing = useRef(Promise.resolve());
  const savingFailed = useRef(new Set<string>());
  const submittingRef = useRef(false);
  const submitRef = useRef<(reason?: 'USER_CLICK' | 'TIME_EXPIRED' | 'VIOLATION_LIMIT') => void>(() => {});

  const isGraded = attempt?.attemptMode === 'GRADED';
  const isHomeworkAttempt = (attempt?.purpose ?? '').toUpperCase() === 'HOMEWORK';
  const hasExplicitSupervision = attempt?.supervision !== undefined;
  const policyRequireFullscreen = !isHomeworkAttempt && (hasExplicitSupervision ? Boolean(attempt?.supervision?.requireFullscreen) : isGraded);
  const policyTrackFocusLoss = !isHomeworkAttempt && (hasExplicitSupervision ? Boolean(attempt?.supervision?.trackFocusLoss) : isGraded);
  const policyBlockClipboard = !isHomeworkAttempt && (hasExplicitSupervision ? Boolean(attempt?.supervision?.blockClipboard) : isGraded);
  const policyPreventScreenshot = !isHomeworkAttempt && (hasExplicitSupervision ? Boolean(attempt?.supervision?.preventScreenshot) : false);
  const policyDetectDevTools = !isHomeworkAttempt && (hasExplicitSupervision ? Boolean(attempt?.supervision?.detectDevTools) : isGraded);
  const policyTrackResizeAnomaly = !isHomeworkAttempt && (hasExplicitSupervision ? Boolean(attempt?.supervision?.trackResizeAnomaly) : isGraded);
  const policyHasAnySupervision =
    !isHomeworkAttempt &&
    (policyRequireFullscreen || policyTrackFocusLoss || policyBlockClipboard || policyPreventScreenshot || policyDetectDevTools || policyTrackResizeAnomaly);
  const lockdownEnabled =
    enteredExam && isGraded && policyHasAnySupervision && attempt?.status === 'IN_PROGRESS' && !isSessionConflict;
  const hasCountdownTimer = !isHomeworkAttempt || Boolean(attempt?.durationMinutes && attempt.durationMinutes > 0);

  const handleAutoSubmitted = useCallback(() => submitRef.current('VIOLATION_LIMIT'), []);
  const handleBlockedShortcut = useCallback((msg: string) =>
    pushToast({ tone: 'warning', title: 'Thao tác bị khóa', description: msg }), [pushToast]);

  const handleSessionConflict = useCallback(() => {
    setIsSessionConflict(true);
  }, []);

  const [focusWarning, setFocusWarning] = useState(false);
  const showFocusWarning = useCallback(() => setFocusWarning(true), []);

  const [privacyShield, setPrivacyShield] = useState<{ reason: 'blur' | 'hidden' | 'fullscreen' | 'screenshot' } | null>(null);
  const [windowFocusedForShield, setWindowFocusedForShield] = useState(true);
  const shieldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handlePrivacyShieldTrigger = useCallback(
    (reason: 'blur' | 'hidden' | 'fullscreen' | 'screenshot', autoHideAfterMs?: number) => {
      if (shieldTimerRef.current) {
        clearTimeout(shieldTimerRef.current);
        shieldTimerRef.current = null;
      }
      setPrivacyShield({ reason });
      if (reason !== 'screenshot') {
        setWindowFocusedForShield(false);
      }
      if (autoHideAfterMs && autoHideAfterMs > 0) {
        shieldTimerRef.current = setTimeout(() => {
          shieldTimerRef.current = null;
          setPrivacyShield((cur) => (cur?.reason === reason ? null : cur));
        }, autoHideAfterMs);
      }
    },
    [],
  );

  const handleWindowRestored = useCallback(() => {
    setWindowFocusedForShield(true);
  }, []);

  useEffect(() => {
    return () => {
      if (shieldTimerRef.current) clearTimeout(shieldTimerRef.current);
    };
  }, []);

  const lockdown = useExamLockdown({
    onFocusViolation: showFocusWarning,
    attemptId,
    sessionToken,
    enabled: lockdownEnabled,
    requireFullscreen: policyRequireFullscreen,
    trackFocusLoss: policyTrackFocusLoss,
    blockClipboard: policyBlockClipboard,
    preventScreenshot: policyPreventScreenshot,
    detectDevTools: policyDetectDevTools,
    trackResizeAnomaly: policyTrackResizeAnomaly,
    blurGraceSeconds: 3,
    initialViolationScore: attempt?.violationScore,
    initialRemainingViolations: attempt?.remainingViolationPoints ?? Math.max(0, (attempt?.maxViolations ?? 0) - (attempt?.violationScore ?? 0)),
    onAutoSubmitted: handleAutoSubmitted,
    onSessionConflict: handleSessionConflict,
    onBlockedShortcut: handleBlockedShortcut,
    onPrivacyShieldTrigger: handlePrivacyShieldTrigger,
    onWindowRestored: handleWindowRestored,
  });

  // Load state & hydrate savedAnswers + IndexedDB offline drafts on mount
  useEffect(() => {
    let active = true;
    async function hydrate() {
      try {
        let data = initialFromNav ?? null;
        if (!data || (data.attemptMode === 'PRACTICE' && !data.sessionToken)) {
          data = await apiFetch<AttemptPayload>(`/api/v1/attempts/${attemptId}/state`);
        }
        if (!active) return;

        if (data.status !== 'IN_PROGRESS') {
          const pending = await getPendingAnswers(attemptId);
          const confirmed = pending.every(p => data?.savedAnswers?.some(a =>
            a.snapshotId === p.snapshotId && a.clientSeq === p.clientSeq &&
            (a.textAnswer ?? null) === p.textAnswer &&
            JSON.stringify(a.selectedOptionIds ?? []) === JSON.stringify(p.selectedOptionIds)));
          if (!confirmed) {
            setLoadError(syncError(pending.length));
            return;
          }
          await clearAttemptOfflineQueue(attemptId, pending);
          navigate(`/attempts/${attemptId}/result`, { replace: true });
          return;
        }

        // Reacquire sessionToken if page was refreshed during an active attempt
        if (!data.sessionToken && data.attemptMode === 'GRADED') {
          const resumed = await apiFetch<AttemptPayload>(`/api/v1/quizzes/${data.quizId}/attempts`, {
            method: 'POST',
          });
          if (!active) return;
          data = resumed;
        }

        if (!data.sessionToken || data.attemptId !== attemptId) {
          setLoadError('Không thể xác thực phiên làm bài. Vui lòng tải lại.');
          return;
        }
        setAttempt({ ...data, receivedAt: data.receivedAt ?? Date.now() });
        setSessionToken(data.sessionToken ?? null);

        const initialMode = data.attemptMode === 'PRACTICE';
        const isHomework = (data.purpose ?? '').toUpperCase() === 'HOMEWORK';
        const anySupervision = !isHomework && (data.supervision ? hasSupervision(data.supervision) : !initialMode);
        const requiresFs = !isHomework && (data.supervision ? Boolean(data.supervision.requireFullscreen) : !initialMode);
        const alreadyFullscreen = typeof document !== 'undefined' && Boolean(document.fullscreenElement);
        const bypassSecondRulesGate =
          isHomework ||
          (!initialMode &&
          (!anySupervision ||
            !requiresFs ||
            (rulesAcceptedFromClass && (!document.fullscreenEnabled || alreadyFullscreen))));
        setPreExamGateOpen(!initialMode && !isHomework && anySupervision && !bypassSecondRulesGate);
        setEnteredExam(isHomework || initialMode || !anySupervision || bypassSecondRulesGate);

        // Build draft map from server + IndexedDB offline queue
        const map: Record<string, AnswerDraft> = {};
        let maxSeq = 0;
        for (const sa of data.savedAnswers ?? []) {
          maxSeq = Math.max(maxSeq, sa.clientSeq || 0);
          map[sa.snapshotId] = {
            selectedOptionIds: sa.selectedOptionIds ?? [],
            textAnswer: sa.textAnswer ?? '',
            structuredAnswer: sa.structuredAnswer ?? null,
          };
        }

        const localPending = await getPendingAnswers(attemptId);
        for (const lp of localPending) {
          maxSeq = Math.max(maxSeq, lp.clientSeq);
          map[lp.snapshotId] = {
            selectedOptionIds: lp.selectedOptionIds ?? [],
            textAnswer: lp.textAnswer ?? '',
            structuredAnswer: lp.structuredAnswer ?? null,
          };
        }

        seqManagerRef.current = new ClientSeqManager(attemptId, maxSeq);
        setDrafts(map);
        setPendingAnswerCount(localPending.length);
      } catch (e) {
        if (active) {
          setLoadError(isApiError(e) ? e.message : 'Không thể tải phiên thi.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void hydrate();
    return () => {
      active = false;
    };
  }, [attemptId, initialFromNav, navigate]);

  const flushAnswersNow = useCallback(async (): Promise<boolean> => {
    const tok = sessionToken;
    if (!attemptId || isSessionConflict || !tok || submittingRef.current) return false;

    try {
      await flushPendingAnswers(attemptId, async (batch) => {
        const result = await apiFetch<{ saved: number }>(`/api/v1/attempts/${attemptId}/answers`, {
          method: 'PATCH',
          headers: tok ? { 'X-Exam-Session': tok } : {},
          body: JSON.stringify({
            sessionToken: tok,
            answers: batch.map((b) => ({
              snapshotId: b.snapshotId,
              selectedOptionIds: b.selectedOptionIds,
              textAnswer: b.textAnswer,
              structuredAnswer: b.structuredAnswer ?? null,
              clientSeq: b.clientSeq,
            })),
          }),
        });
        if (result.saved !== batch.length || submittingRef.current) throw new Error('Chưa xác nhận đủ đáp án.');
      });

      retryCountRef.current = 0;
      setIsOffline(false);
      const rem = await getPendingAnswers(attemptId);
      setPendingAnswerCount(rem.length);
      setLastSavedAt(formatVietnamTime(new Date()));
      return rem.length === 0;
    } catch (err) {
      if (submittingRef.current) return false;
      if (isApiError(err)) {
        if (err.errorCode === 'EXAM_SESSION_CONFLICT') {
          setIsSessionConflict(true);
          return false;
        }
        if (err.statusCode === 409 || err.statusCode === 400) {
          // Attempt already closed/submitted
          return false;
        }
      }
      // Network or transient error -> exponential backoff retry (1s, 2s, 4s... max 30s)
      retryCountRef.current += 1;
      setIsOffline(true);
      const delay = computeBackoffDelayMs(retryCountRef.current);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(() => void flushAnswersNow(), delay);
      return false;
    }
  }, [attemptId, isSessionConflict, sessionToken]);

  const handleSubmitExam = useCallback(
    async (reason: 'USER_CLICK' | 'TIME_EXPIRED' | 'VIOLATION_LIMIT') => {
      if (submittingRef.current || !sessionToken) return;
      submittingRef.current = true;
      setSubmitting(true);
      let count = 0;
      try {
        await writing.current;
        if (savingFailed.current.size) throw new Error('Không lưu được đáp án trên thiết bị.');
        const finalAnswers = await getPendingAnswers(attemptId);
        count = finalAnswers.length;
        await lockdown.flushEvents();
        if (reason === 'VIOLATION_LIMIT') {
          try {
            await apiFetch<{ status: string; confirmedAnswerCount: number }>(
              `/api/v1/attempts/${attemptId}/submit`, {
                method: 'POST',
                headers: { 'X-Exam-Session': sessionToken },
                body: JSON.stringify({ finalAnswers }),
              });
          } catch {
            // Server already finalized submission when VIOLATION_LIMIT triggered.
          }
          await clearAttemptOfflineQueue(attemptId, finalAnswers);
          if (flagsStorageKey) {
            try { window.localStorage.removeItem(flagsStorageKey); } catch { /* ignore */ }
          }
          if (document.fullscreenElement && document.exitFullscreen) {
            void document.exitFullscreen().catch(() => {});
          }
          pushToast({
            tone: 'warning',
            title: 'Đã đạt ngưỡng vi phạm — Hệ thống tự động thu bài',
          });
          navigate(`/attempts/${attemptId}/result`, { replace: true });
          return;
        }
        const result = await apiFetch<{ status: string; confirmedAnswerCount: number }>(
          `/api/v1/attempts/${attemptId}/submit`, {
            method: 'POST',
            headers: { 'X-Exam-Session': sessionToken },
            body: JSON.stringify({ finalAnswers }),
          });
        if (result.status !== 'SUBMITTED' || result.confirmedAnswerCount !== count)
          throw new Error('Chưa xác nhận đủ đáp án.');
        await clearAttemptOfflineQueue(attemptId, finalAnswers);
        if (flagsStorageKey) {
          try {
            window.localStorage.removeItem(flagsStorageKey);
          } catch {
            // ignore storage errors
          }
        }
        if (document.fullscreenElement && document.exitFullscreen) {
          void document.exitFullscreen().catch(() => {});
        }
        pushToast({
          tone: 'success',
          title: reason === 'TIME_EXPIRED' ? 'Hết giờ — Đã tự động nộp bài' : 'Đã nộp bài thành công',
        });
        navigate(`/attempts/${attemptId}/result`, { replace: true });
      } catch (e) {
        if (isApiError(e) && e.errorCode === 'EXAM_SESSION_CONFLICT') setIsSessionConflict(true);
        const description = savingFailed.current.size
          ? 'Không lưu được đáp án trên thiết bị. Hãy nhập lại câu vừa sửa trước khi nộp.'
          : count ? syncError(count) : isApiError(e) ? e.message : 'Vui lòng thử nộp lại.';
        pushToast({ tone: 'error', title: 'Lỗi khi nộp bài', description });
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
        setConfirmSubmitOpen(false);
      }
    },
    [attemptId, sessionToken, lockdown.flushEvents, navigate, pushToast],
  );
  submitRef.current = (reason = 'TIME_EXPIRED') => void handleSubmitExam(reason);

  const remainingSec = useExamTimer({
    enabled: Boolean(!loading && attempt && attempt.status === 'IN_PROGRESS' && !isSessionConflict && hasCountdownTimer),
    enteredExam,
    deadlineAt: attempt?.deadlineAt,
    serverTime: attempt?.serverTime ?? attempt?.server_time,
    receivedAt: attempt?.receivedAt,
    onTimeExpired: () => {
      if (hasCountdownTimer) void handleSubmitExam('TIME_EXPIRED');
    },
  });

  // Periodic auto-save (every 10s + random 0–3s jitter) & Heartbeat (every 10s)
  useEffect(() => {
    if (!enteredExam || isSessionConflict || !attempt || attempt.status !== 'IN_PROGRESS') return;

    const jitterMs = Math.floor(Math.random() * 3000);
    const saveTimer = setInterval(() => {
      void flushAnswersNow();
    }, 10_000 + jitterMs);

    const hbTimer = setInterval(() => {
      if (!isGraded || !sessionToken) return;
      void apiFetch(`/api/v1/attempts/${attemptId}/heartbeat`, {
        method: 'POST',
        headers: { 'X-Exam-Session': sessionToken },
      }).catch((err) => {
        if (isApiError(err) && err.errorCode === 'EXAM_SESSION_CONFLICT') {
          setIsSessionConflict(true);
        }
      });
    }, 10_000);

    const onOnline = () => {
      setIsOffline(false);
      retryCountRef.current = 0;
      void flushAnswersNow();
      void lockdown.flushEvents();
    };
    const onOffline = () => setIsOffline(true);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      clearInterval(saveTimer);
      clearInterval(hbTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (debounceFlushRef.current) clearTimeout(debounceFlushRef.current);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, [
    attempt,
    attemptId,
    enteredExam,
    flushAnswersNow,
    isGraded,
    isSessionConflict,
    lockdown.flushEvents,
    sessionToken,
  ]);

  const updateAnswer = async (snapshotId: string, updater: (prev: AnswerDraft) => AnswerDraft) => {
    if (submittingRef.current) return;
    const prev = drafts[snapshotId] ?? { selectedOptionIds: [], textAnswer: '' };
    const next = updater(prev);
    setDrafts((cur) => ({ ...cur, [snapshotId]: next }));

    writing.current = writing.current.then(async () => {
      const seq = await seqManagerRef.current.next();
      await enqueuePendingAnswer({
        attemptId,
        snapshotId,
        selectedOptionIds: next.selectedOptionIds,
        textAnswer: next.textAnswer.trim() ? next.textAnswer : null,
        structuredAnswer: next.structuredAnswer ?? null,
        clientSeq: seq,
        updatedAt: new Date().toISOString(),
      });
      savingFailed.current.delete(snapshotId);
      const pending = await getPendingAnswers(attemptId);
      setPendingAnswerCount(pending.length);
      if (debounceFlushRef.current) clearTimeout(debounceFlushRef.current);
      debounceFlushRef.current = setTimeout(() => void flushAnswersNow(), 1500);
    }).catch(() => {
      savingFailed.current.add(snapshotId);
      pushToast({ tone: 'error', title: 'Không lưu được đáp án. Hãy nhập lại câu vừa sửa.' });
    });
  };

  const toggleOption = (q: AttemptQuestionDto, optionId: string) => {
    void updateAnswer(q.id, (prev) => {
      if (q.type === 'SINGLE') {
        return { ...prev, selectedOptionIds: [optionId] };
      }
      const exists = prev.selectedOptionIds.includes(optionId);
      return {
        ...prev,
        selectedOptionIds: exists
          ? prev.selectedOptionIds.filter((id) => id !== optionId)
          : [...prev.selectedOptionIds, optionId],
      };
    });
  };

  const recordFullscreenFallback = (reason: string) => {
    if (!attemptId || !sessionToken) return;
    void apiFetch(`/api/v1/attempts/${attemptId}/events`, {
      method: 'POST',
      headers: { 'X-Exam-Session': sessionToken },
      body: JSON.stringify({
        events: [{
          eventUid: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `fs-${Date.now()}`,
          violationType: 'FULLSCREEN_UNSUPPORTED',
          occurredAt: new Date().toISOString(),
          details: { reason },
        }],
      }),
    }).catch(() => {});
  };

  const enterFullscreenExam = async () => {
    if (!policyRequireFullscreen) {
      setPreExamGateOpen(false);
      setEnteredExam(true);
      return;
    }
    if (!document.fullscreenEnabled) {
      recordFullscreenFallback('fullscreen_disabled');
      setFullscreenFallbackAccepted(true);
      setPreExamGateOpen(false);
      setEnteredExam(true);
      return;
    }
    const ok = await lockdown.requestFullscreen();
    if (!ok) {
      setFullscreenDenied(true);
      setFullscreenFallbackAccepted(true);
      recordFullscreenFallback('fullscreen_denied');
      pushToast({
        tone: 'warning',
        title: 'Trình duyệt từ chối toàn màn hình',
        description: 'Bạn vẫn có thể làm và nộp bài bình thường (hệ thống đã ghi nhận).',
      });
    }
    setPreExamGateOpen(false);
    setEnteredExam(true);
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 p-6">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (loadError || !attempt) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-[#FECACA] bg-white p-8 text-center shadow-sm">
        <AlertOctagon className="mx-auto h-10 w-10 text-[#B91C1C]" aria-hidden="true" />
        <h1 className="mt-3 text-lg font-bold text-[#0F172A]">Không thể mở phòng thi</h1>
        <p className="mt-1 text-sm text-[#475569]">{loadError || 'Phiên thi không tồn tại.'}</p>
        <Button className="mt-5" onClick={() => navigate('/classes')}>
          Về danh sách lớp
        </Button>
      </div>
    );
  }

  const questions = attempt.questions ?? [];
  const activeQ = questions[currentIdx];

  const isAnswered = (q: AttemptQuestionDto) => {
    const d = drafts[q.id];
    if (!d) return false;
    const it = resolveInteractionType(q.interactionType, q.type, q.optionsSnapshot);
    if (it === 'TRUE_FALSE_GROUP') return Object.keys(d.structuredAnswer?.choices ?? {}).length > 0;
    if (it === 'MATCHING') return Object.keys(d.structuredAnswer?.pairs ?? {}).length > 0;
    if (it === 'FILL_BLANK') {
      return Object.values(d.structuredAnswer?.blanks ?? {}).some((v) => v.trim().length > 0);
    }
    if (it === 'ORDERING') return (d.structuredAnswer?.orderedIds ?? []).length > 0;
    if (it === 'FILE_UPLOAD') return Boolean(d.structuredAnswer?.fileKey);
    if (it === 'SHORT_ANSWER' || it === 'ESSAY') return d.textAnswer.trim().length > 0;
    return d.selectedOptionIds.length > 0;
  };

  const activeInteractionType = activeQ
    ? resolveInteractionType(activeQ.interactionType, activeQ.type, activeQ.optionsSnapshot)
    : 'SINGLE_CHOICE';

  const answeredCount = questions.filter(isAnswered).length;
  const fsSupported = typeof document !== 'undefined' ? document.fullscreenEnabled !== false : true;
  const needsFullscreenRestore =
    enteredExam &&
    isGraded &&
    policyRequireFullscreen &&
    fsSupported &&
    !fullscreenFallbackAccepted &&
    !lockdown.isFullscreen &&
    !isSessionConflict;

  const shieldActive =
    enteredExam &&
    isGraded &&
    policyPreventScreenshot &&
    attempt.status === 'IN_PROGRESS' &&
    !isSessionConflict &&
    Boolean(privacyShield);

  const studentWatermarkLabel = user?.fullName?.trim()
    ? `${user.fullName.trim()} (${user.email})`
    : user?.email ?? 'Thí sinh SmartClass';

  return (
    <div
      className={`min-h-screen bg-[#F7F9FC] text-[#0F172A] select-none dark:bg-[#0B0F14] dark:text-slate-100 ${
        policyPreventScreenshot ? 'exam-print-protected' : ''
      }`}
    >
      {policyPreventScreenshot && (
        <div className="exam-print-blocked-notice hidden" role="note">
          Nội dung đề thi được bảo vệ, không cho phép in hoặc xuất tệp.
        </div>
      )}

      <ExamWatermark
        active={enteredExam && isGraded && !isHomeworkAttempt && policyPreventScreenshot && attempt.status === 'IN_PROGRESS' && !isSessionConflict}
        studentLabel={studentWatermarkLabel}
        attemptId={attemptId}
        onTamper={() => lockdown.recordWatermarkTamper()}
      />

      <ExamTopBar
        isGraded={isGraded}
        purpose={attempt.purpose}
        hasTimeLimit={hasCountdownTimer}
        dueAt={attempt.closeAt}
        answeredCount={answeredCount}
        totalQuestions={questions.length}
        isOffline={isOffline}
        pendingAnswerCount={pendingAnswerCount}
        lastSavedAt={lastSavedAt}
        remainingViolations={lockdown.remainingViolations}
        remainingSec={remainingSec}
        formatCountdown={formatCountdown}
        submitting={submitting}
        onOpenConfirmSubmit={() => setConfirmSubmitOpen(true)}
      />

      {/* Main Split View: Navigator + Active Question */}
      <main
        className={`mx-auto grid max-w-6xl gap-6 p-4 sm:p-6 lg:grid-cols-4 transition duration-150 ${
          shieldActive ? 'blur-md opacity-20 pointer-events-none' : ''
        }`}
      >
        {isGraded && !isHomeworkAttempt && focusWarning && lockdown.remainingViolations > 0 && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 lg:col-span-4">
            <p>Bạn đã rời cửa sổ thi. Hệ thống đã ghi nhận lần này. Hãy giữ bài thi ở tab hiện tại.</p>
            <Button size="sm" variant="secondary" onClick={() => setFocusWarning(false)}>Đã hiểu</Button>
          </div>
        )}
        {isGraded && !isHomeworkAttempt && lockdown.remainingViolations === 0 && (
          <div
            role="alert"
            className="lg:col-span-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-medium text-[#B91C1C]"
          >
            {attempt.autoSubmitOnLimit ? 'Đã đạt ngưỡng vi phạm. Hệ thống tự động nộp bài.'
              : 'Đã đạt ngưỡng vi phạm. Bài làm được đánh dấu để giáo viên xem xét.'}
          </div>
        )}
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs dark:border-[#242B35] dark:bg-[#131A24] sm:p-6 lg:order-1 lg:col-span-3">
          {activeQ ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-4 dark:border-[#202733]">
                <div className="flex items-center gap-2.5">
                  <span className="text-lg font-bold text-[#0F172A] dark:text-slate-100">
                    Câu {activeQ.position}
                  </span>
                  <Badge tone="neutral">{formatQuestionTypeLabel(activeInteractionType)}</Badge>
                  <span className="text-xs text-[#64748B] dark:text-slate-400">
                    (<span className="font-mono-num">{activeQ.maxPoints}</span> điểm)
                  </span>
                </div>

                <Button
                  variant={flaggedIds.has(activeQ.id) ? 'secondary' : 'ghost'}
                  size="sm"
                  onClick={() =>
                    setFlaggedIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(activeQ.id)) next.delete(activeQ.id);
                      else next.add(activeQ.id);
                      if (flagsStorageKey) {
                        try {
                          window.localStorage.setItem(flagsStorageKey, JSON.stringify(Array.from(next)));
                        } catch {
                          // ignore storage errors
                        }
                      }
                      return next;
                    })
                  }
                >
                  <Flag className="h-4 w-4 text-[#B45309]" aria-hidden="true" />
                  {flaggedIds.has(activeQ.id) ? 'Bỏ đánh dấu' : 'Đánh dấu xem lại'}
                </Button>
              </div>

              {activeInteractionType !== 'FILL_BLANK' && (
                <RichContentRenderer content={activeQ.contentSnapshot} classId={attempt.classId ?? ''} />
              )}

              {isInteractiveStructuredType(activeInteractionType) ||
              activeInteractionType === 'ESSAY' ||
              activeInteractionType === 'FILE_UPLOAD' ? (
                <QuestionInteractionView
                  interactionType={activeInteractionType}
                  mode="attempt"
                  content={activeQ.contentSnapshot}
                  interactionConfig={activeQ.interactionConfig}
                  structuredAnswer={drafts[activeQ.id]?.structuredAnswer ?? null}
                  textAnswer={drafts[activeQ.id]?.textAnswer ?? ''}
                  classId={attempt.classId ?? ''}
                  uploadingFile={uploadingFileQId === activeQ.id}
                  onChangeStructured={(nextStructured) => {
                    void updateAnswer(activeQ.id, (prev) => ({
                      ...prev,
                      structuredAnswer: nextStructured,
                    }));
                  }}
                  onChangeText={(val) => {
                    void updateAnswer(activeQ.id, (prev) => ({
                      ...prev,
                      textAnswer: val,
                    }));
                  }}
                  onUploadFile={async (file) => {
                    if (!attempt.classId) {
                      pushToast({ tone: 'error', title: 'Không xác định được lớp học để tải tệp.' });
                      return;
                    }
                    setUploadingFileQId(activeQ.id);
                    try {
                      const fileCfg = (activeQ.interactionConfig ?? {}) as { allowedExtensions?: string[] | null; maxFileSizeMb?: number | null };
                      const res = await presignAndUploadFile(attempt.classId, 'SUBMISSION', file, undefined, {
                        questionId: activeQ.id,
                        allowedExtensions: fileCfg.allowedExtensions,
                        maxFileSizeMb: fileCfg.maxFileSizeMb,
                      });
                      void updateAnswer(activeQ.id, (prev) => ({
                        ...prev,
                        structuredAnswer: {
                          ...(prev.structuredAnswer ?? {}),
                          fileKey: res.objectKey,
                          fileName: file.name,
                          fileSizeBytes: file.size,
                          attachmentMime: res.mimeType,
                        },
                      }));
                    } catch (err) {
                      pushToast({
                        tone: 'error',
                        title: 'Tải tệp thất bại',
                        description: err instanceof Error ? err.message : '',
                      });
                    } finally {
                      setUploadingFileQId(null);
                    }
                  }}
                />
              ) : activeQ.type === 'SHORT' ? (
                <Textarea
                  label="Câu trả lời tự luận của bạn"
                  rows={5}
                  value={drafts[activeQ.id]?.textAnswer ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    void updateAnswer(activeQ.id, (prev) => ({
                      ...prev,
                      textAnswer: val,
                    }));
                  }}
                  placeholder="Nhập câu trả lời ngắn gọn, rõ ràng…"
                />
              ) : (
                <div className="space-y-3" role={activeQ.type === 'SINGLE' ? 'radiogroup' : 'group'}>
                  {(activeQ.optionsSnapshot ?? []).map((opt, optIdx) => {
                    const displayLabel = String.fromCharCode(65 + optIdx);
                    const selected = (drafts[activeQ.id]?.selectedOptionIds ?? []).includes(opt.id);
                    return (
                      <label
                        key={opt.id}
                        className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
                          selected
                            ? 'border-indigo-500 bg-indigo-50/70 dark:border-indigo-500/60 dark:bg-indigo-500/15'
                            : 'border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] dark:border-[#242B35] dark:bg-[#151C27] dark:hover:bg-[#1D2738]'
                        }`}
                      >
                        <input
                          type={activeQ.type === 'SINGLE' ? 'radio' : 'checkbox'}
                          name={`q-${activeQ.id}`}
                          checked={selected}
                          onChange={() => toggleOption(activeQ, opt.id)}
                          className="mt-1 h-4 w-4 accent-indigo-600"
                        />
                        <div className="min-w-0 flex-1 text-[15px] leading-relaxed text-[#0F172A] dark:text-slate-100">
                          <span className="font-bold">{displayLabel}.</span>{' '}
                          {opt.content.trim().startsWith('{"__rich":1,') ? (
                            <RichContentRenderer content={opt.content} classId={attempt.classId ?? ''} compact />
                          ) : (
                            opt.content
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-4 dark:border-[#202733]">
                <Button
                  variant="secondary"
                  disabled={currentIdx === 0}
                  onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                >
                  Câu trước
                </Button>
                <Button
                  variant="secondary"
                  disabled={currentIdx >= questions.length - 1}
                  onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                >
                  Câu tiếp theo
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-[#475569]">Không có câu hỏi nào trong đề.</p>
          )}
        </section>
        <ExamQuestionNavigator
          questions={questions}
          currentIdx={currentIdx}
          flaggedIds={flaggedIds}
          isAnswered={isAnswered}
          onSelectIndex={setCurrentIdx}
        />
      </main>

      {/* Pre-exam Fullscreen Gate Modal */}
      {preExamGateOpen && isGraded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 p-4 overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pre-exam-title"
        >
          {rulesAcceptedFromClass ? (
            <div className="max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center shadow-xl space-y-4">
              <Maximize2 className="mx-auto h-9 w-9 text-[#1D4ED8]" aria-hidden="true" />
              <div>
                <h2 id="pre-exam-title" className="text-lg font-bold text-[#0F172A]">
                  Bật chế độ toàn màn hình để làm bài
                </h2>
                <p className="mt-1 text-sm text-[#475569]">
                  Phòng thi giám sát yêu cầu toàn màn hình. Bấm nút bên dưới để vào bài thi ngay.
                </p>
              </div>
              <div className="flex justify-center gap-2 pt-1">
                <Button variant="secondary" onClick={() => navigate('/classes')}>
                  Thoát
                </Button>
                <Button onClick={() => void enterFullscreenExam()}>
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                  Vào toàn màn hình
                </Button>
              </div>
            </div>
          ) : (
            <div className="max-w-lg rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl space-y-4">
              <div className="flex items-center gap-3">
                <ShieldCheck className="h-8 w-8 text-[#1D4ED8]" aria-hidden="true" />
                <div>
                  <h2 id="pre-exam-title" className="text-lg font-bold text-[#0F172A]">
                    Quy định phòng thi trực tuyến
                  </h2>
                  <p className="text-xs text-[#64748B]">Đồng hồ đang chạy. Hãy vào toàn màn hình để làm bài.</p>
                </div>
              </div>
              <ul className="space-y-2 text-sm text-[#475569]">
                {policyRequireFullscreen && (
                  <li>• Hệ thống bật chế độ <strong>toàn màn hình</strong> trong suốt giờ làm bài.</li>
                )}
                {(policyTrackFocusLoss || policyBlockClipboard || policyDetectDevTools) && (
                  <li>• Không chuyển tab, mở công cụ nhà phát triển hoặc sao chép/dán nội dung theo quy định đề.</li>
                )}
                {policyPreventScreenshot && (
                  <li>• Đề thi có gắn <strong>watermark truy vết</strong>, che mờ khi rời màn hình và chặn chụp/in màn hình.</li>
                )}
                <li>• Câu trả lời được tự động lưu liên tục vào bộ nhớ cục bộ và đồng bộ về máy chủ.</li>
                {policyRequireFullscreen && !fsSupported && (
                  <li role="status" className="rounded-lg bg-amber-50 p-2.5 text-[#B45309]">
                    • Thiết bị hiện tại không hỗ trợ toàn màn hình. Bạn vẫn có thể làm và nộp bài bình thường mà không bị phạt thoát toàn màn hình.
                  </li>
                )}
              </ul>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" onClick={() => navigate('/classes')}>
                  Thoát
                </Button>
                <Button onClick={() => void enterFullscreenExam()}>
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                  {policyRequireFullscreen && fsSupported ? 'Vào toàn màn hình & Làm bài' : 'Bắt đầu làm bài'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Fullscreen Exit Lockdown Overlay */}
      {needsFullscreenRestore && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/90 p-4 overscroll-contain"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="fs-restore-title"
        >
          <div className="max-w-md rounded-2xl bg-white p-6 text-center shadow-xl space-y-4">
            <AlertTriangle className="mx-auto h-10 w-10 text-[#B45309]" aria-hidden="true" />
            <h2 id="fs-restore-title" className="text-lg font-bold text-[#0F172A]">
              Bạn đã thoát chế độ toàn màn hình
            </h2>
            <p className="text-sm text-[#475569]">
              {fullscreenDenied
                ? 'Trình duyệt từ chối bật toàn màn hình. Bạn có thể thử lại hoặc tiếp tục làm bài an toàn (trạng thái đã được ghi nhận).'
                : 'Sự kiện này đã được ghi nhận. Vui lòng quay lại chế độ toàn màn hình để tiếp tục làm bài.'}
            </p>
            <div className="space-y-2">
              <Button
                onClick={async () => {
                  const ok = await lockdown.requestFullscreen();
                  if (!ok) setFullscreenDenied(true);
                }}
                className="w-full"
              >
                <Maximize2 className="h-4 w-4" aria-hidden="true" />
                Quay lại toàn màn hình
              </Button>
              {fullscreenDenied && (
                <Button
                  variant="secondary"
                  className="w-full"
                  onClick={() => {
                    recordFullscreenFallback('fullscreen_restore_denied');
                    setFullscreenFallbackAccepted(true);
                  }}
                >
                  Tiếp tục làm bài (đã ghi nhận)
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Privacy Shield Overlay */}
      {shieldActive && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/75 p-4 backdrop-blur-md overscroll-contain"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="privacy-shield-title"
          data-testid="exam-privacy-shield"
        >
          <div className="max-w-md rounded-2xl border border-slate-200/80 bg-white p-6 text-center shadow-xl space-y-4 dark:border-[#242B35] dark:bg-[#131A24]">
            <EyeOff className="mx-auto h-10 w-10 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <h2 id="privacy-shield-title" className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Nội dung bài thi đang được bảo vệ
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Nội dung bài thi tạm ẩn để bảo vệ đề thi. Vui lòng quay lại màn hình làm bài.
            </p>
            {(privacyShield?.reason === 'screenshot' || windowFocusedForShield) && (
              <Button
                variant="primary"
                className="w-full"
                onClick={() => setPrivacyShield(null)}
              >
                Tiếp tục làm bài
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Session Conflict (409 EXAM_SESSION_CONFLICT) Lock Screen */}
      {isSessionConflict && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/90 p-4 overscroll-contain"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="session-conflict-title"
        >
          <div className="max-w-md rounded-2xl bg-white p-6 text-center shadow-xl space-y-4">
            <Lock className="mx-auto h-10 w-10 text-[#B91C1C]" aria-hidden="true" />
            <h2 id="session-conflict-title" className="text-lg font-bold text-[#0F172A]">
              Phiên thi đã được mở ở thiết bị khác
            </h2>
            <p className="text-sm text-[#475569]">
              Bài thi đã được mở ở cửa sổ hoặc thiết bị khác. Hãy tiếp tục làm bài tại đó.
            </p>
            <Button variant="secondary" onClick={() => navigate('/classes')} className="w-full">
              Quay lại danh sách lớp
            </Button>
          </div>
        </div>
      )}

      {/* Confirm Submit Modal */}
      <Modal
        open={confirmSubmitOpen}
        onClose={() => setConfirmSubmitOpen(false)}
        title="Xác nhận nộp bài"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmSubmitOpen(false)}>
              Làm tiếp
            </Button>
            <Button loading={submitting} onClick={() => void handleSubmitExam('USER_CLICK')}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Chắc chắn nộp bài
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-sm text-[#475569]">
          <p>
            Bạn đã trả lời{' '}
            <strong className="font-mono-num text-[#0F172A]">
              {answeredCount}/{questions.length}
            </strong>{' '}
            câu hỏi.
          </p>
          {answeredCount < questions.length && (
            <p className="text-[#B45309]">
              Vẫn còn{' '}
              <strong className="font-mono-num">{questions.length - answeredCount}</strong> câu chưa trả lời. Sau khi nộp sẽ không thể chỉnh sửa.
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}
