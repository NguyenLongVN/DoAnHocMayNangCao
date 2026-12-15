import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ClientSeqManager,
  computeBackoffDelayMs,
  enqueuePendingAnswer,
  flushPendingAnswers,
  getPendingAnswers,
  resetInMemoryExamQueueForTests,
} from '../lib/examOfflineQueue';
import { createBlurGraceTracker } from '../hooks/useExamLockdown';

describe('Step 3 — Exam offline queue, client_seq & blur grace', () => {
  beforeEach(() => {
    resetInMemoryExamQueueForTests();
    vi.useRealTimers();
  });

  it('maintains monotonic client_seq and prevents stale overwrites in offline queue', async () => {
    const seqMgr = new ClientSeqManager('attempt-1', 2);
    const s3 = await seqMgr.next();
    const s4 = await seqMgr.next();
    expect(s3).toBe(3);
    expect(s4).toBe(4);

    // Enqueue newer seq first, then stale seq -> stale must NOT overwrite newer
    await enqueuePendingAnswer({
      attemptId: 'attempt-1',
      snapshotId: 'snap-1',
      selectedOptionIds: ['opt-b'],
      textAnswer: null,
      clientSeq: s4,
      updatedAt: '2026-12-02T10:00:05Z',
    });
    await enqueuePendingAnswer({
      attemptId: 'attempt-1',
      snapshotId: 'snap-1',
      selectedOptionIds: ['opt-a'],
      textAnswer: null,
      clientSeq: s3,
      updatedAt: '2026-12-02T10:00:01Z',
    });

    const pending = await getPendingAnswers('attempt-1');
    expect(pending).toHaveLength(1);
    expect(pending[0].selectedOptionIds).toEqual(['opt-b']);
    expect(pending[0].clientSeq).toBe(4);

    // Flush succeeds and clears sent batch
    const sent: number[] = [];
    const flushedCount = await flushPendingAnswers('attempt-1', async (batch) => {
      sent.push(...batch.map((b) => b.clientSeq));
    });
    expect(flushedCount).toBe(1);
    expect(sent).toEqual([4]);
    expect(await getPendingAnswers('attempt-1')).toHaveLength(0);
  });

  it('caps exponential backoff at 30 seconds', () => {
    expect(computeBackoffDelayMs(1)).toBe(1000);
    expect(computeBackoffDelayMs(2)).toBe(2000);
    expect(computeBackoffDelayMs(3)).toBe(4000);
    expect(computeBackoffDelayMs(8)).toBe(30000);
  });

  it('enforces blur_grace_seconds threshold before recording WINDOW_BLUR', () => {
    vi.useFakeTimers();
    const onViolation = vi.fn();
    const tracker = createBlurGraceTracker(3000, onViolation);

    // Blur and regain focus before 3s -> no violation
    tracker.handleBlur();
    vi.advanceTimersByTime(2500);
    tracker.handleFocus();
    vi.advanceTimersByTime(1000);
    expect(onViolation).not.toHaveBeenCalled();

    // Blur >= 3s -> records violation once
    tracker.handleBlur();
    vi.advanceTimersByTime(3000);
    expect(onViolation).toHaveBeenCalledTimes(1);

    tracker.dispose();
  });
});
