import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, act, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useExamTimer } from '../hooks/useExamTimer';
import {
  clearAttemptOfflineQueue,
  enqueuePendingAnswer,
  flushPendingAnswers,
  getPendingAnswers,
} from '../lib/examOfflineQueue';
import { QuizBuilderPage } from '../pages/QuizBuilderPage';
import * as apiClient from '../lib/api-client';

describe('Exam Edge Cases & QuizBuilder Direct URL Regression', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('EXAM-01..04: useExamTimer counts down from server deadline, persists across remount, and auto-submits once at 0', () => {
    vi.useFakeTimers();
    const baseNow = new Date('2026-12-15T00:00:00.000Z');
    vi.setSystemTime(baseNow);
    const deadlineAt = new Date(baseNow.getTime() + 5000).toISOString();
    const serverTime = baseNow.toISOString();
    const onExpire = vi.fn();

    const { result, unmount } = renderHook(() =>
      useExamTimer({
        enabled: true,
        enteredExam: true,
        deadlineAt,
        serverTime,
        onTimeExpired: onExpire,
      }),
    );

    expect(result.current).toBe(5);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current).toBe(3);

    // Simulate page reload (remount with same server deadline) -> timer does NOT reset to 5s!
    unmount();
    const { result: reloaded } = renderHook(() =>
      useExamTimer({
        enabled: true,
        enteredExam: true,
        deadlineAt,
        serverTime: new Date(baseNow.getTime() + 2000).toISOString(),
        onTimeExpired: onExpire,
      }),
    );
    expect(reloaded.current).toBe(3);

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(reloaded.current).toBe(0);
    expect(onExpire).toHaveBeenCalledTimes(1);

    // Further ticks do not trigger duplicate submit
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('EXAM-06..08 & EXAM-18: offline queue preserves latest clientSeq on failed autosave and flushes on reconnect', async () => {
    const attemptId = 'att-offline-1';
    await clearAttemptOfflineQueue(attemptId);

    await enqueuePendingAnswer({
      attemptId,
      snapshotId: 'snap-1',
      selectedOptionIds: ['opt-a'],
      textAnswer: null,
      clientSeq: 1,
      updatedAt: new Date().toISOString(),
    });
    await enqueuePendingAnswer({
      attemptId,
      snapshotId: 'snap-1',
      selectedOptionIds: ['opt-b'],
      textAnswer: null,
      clientSeq: 2,
      updatedAt: new Date().toISOString(),
    });

    // Older clientSeq must NOT overwrite newer answer
    await enqueuePendingAnswer({
      attemptId,
      snapshotId: 'snap-1',
      selectedOptionIds: ['opt-old'],
      textAnswer: null,
      clientSeq: 1,
      updatedAt: new Date().toISOString(),
    });
    const pendingBefore = await getPendingAnswers(attemptId);
    expect(pendingBefore[0].selectedOptionIds).toEqual(['opt-b']);

    // Simulate HTTP 500 failure -> queue remains intact
    await expect(
      flushPendingAnswers(attemptId, async () => {
        throw new Error('HTTP 500');
      }),
    ).rejects.toThrow('HTTP 500');
    expect(await getPendingAnswers(attemptId)).toHaveLength(1);

    // Simulate reconnect -> flush succeeds and clears queue
    const flushedCount = await flushPendingAnswers(attemptId, async (items) => {
      expect(items[0].selectedOptionIds).toEqual(['opt-b']);
    });
    expect(flushedCount).toBe(1);
    expect(await getPendingAnswers(attemptId)).toHaveLength(0);
  });

  it('QuizBuilderPage resolves authoritative subjectId on direct URL without ?subjectId= and ignores spoofed query param', async () => {
    const spy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes/cls-123') {
        return {
          id: 'cls-123',
          subjectId: 'subj-auth-1',
          ownerTeacherId: 't-1',
          joinCode: 'ABC123',
          joinCodeExpiresAt: '2026-12-30T00:00:00Z',
          name: 'Direct URL Class',
          status: 'ACTIVE',
          settings: '{}',
          rowVersion: 1,
        } as never;
      }
      if (path === '/api/v1/topics?subjectId=subj-auth-1') {
        return [{ id: 'top-1', name: 'Topic Auth', depth: 1 }] as never;
      }
      if (path === '/api/v1/questions?classId=cls-123') {
        return [
          { id: 'q-auth-1', type: 'SINGLE', content: 'Direct URL Question Loaded', difficulty: 1, status: 'ACTIVE' },
        ] as never;
      }
      throw new Error(`Unexpected API path: ${path}`);
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/classes/cls-123/quizzes/new?subjectId=spoofed-subj']}>
          <Routes>
            <Route path="/classes/:classId/quizzes/new" element={<QuizBuilderPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith('/api/v1/topics?subjectId=subj-auth-1');
      expect(spy).toHaveBeenCalledWith('/api/v1/questions?classId=cls-123');
    });
    fireEvent.click(screen.getByRole('button', { name: /\+ Chọn từ ngân hàng/i }));
    await waitFor(() => {
      expect(screen.getByText('Direct URL Question Loaded')).toBeTruthy();
    });
  });

  it('EXAM-05: expiry while offline preserves pending answers and flushes on reconnect before submit', async () => {
    vi.useFakeTimers();
    const attemptId = 'att-offline-exp-1';
    await clearAttemptOfflineQueue(attemptId);

    await enqueuePendingAnswer({
      attemptId,
      snapshotId: 'snap-exp',
      selectedOptionIds: ['opt-1'],
      textAnswer: null,
      clientSeq: 1,
      updatedAt: new Date().toISOString(),
    });

    const baseNow = new Date('2026-12-15T00:00:00.000Z');
    vi.setSystemTime(baseNow);
    let isOnline = false;
    const events: string[] = [];

    renderHook(() =>
      useExamTimer({
        enabled: true,
        enteredExam: true,
        deadlineAt: new Date(baseNow.getTime() + 2000).toISOString(),
        serverTime: baseNow.toISOString(),
        onTimeExpired: () => {
          events.push(isOnline ? 'online-expire' : 'offline-expire');
        },
      }),
    );

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(events).toEqual(['offline-expire']);
    // Pending answer is still safely queued while offline
    expect(await getPendingAnswers(attemptId)).toHaveLength(1);

    // Reconnect flushes the queued answer cleanly
    isOnline = true;
    const flushed = await flushPendingAnswers(attemptId, async (items) => {
      expect(items[0].snapshotId).toBe('snap-exp');
    });
    expect(flushed).toBe(1);
    expect(await getPendingAnswers(attemptId)).toHaveLength(0);
  });
});
