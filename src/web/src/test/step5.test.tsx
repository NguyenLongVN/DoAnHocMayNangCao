import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  enqueuePendingEvent,
  getPendingEvents,
  removePendingEvents,
  resetInMemoryExamQueueForTests,
} from '../lib/examOfflineQueue';
import { formatPercent, formatScore } from '../lib/pkce';
import { DataTable } from '../components/ui/DataTable';

describe('Step 5 — Violation offline queue, formatters & accessible DataTable', () => {
  beforeEach(() => {
    resetInMemoryExamQueueForTests();
  });

  it('deduplicates pending violation events by eventUid and removes acknowledged batch', async () => {
    await enqueuePendingEvent({
      eventUid: 'uid-1',
      attemptId: 'att-1',
      violationType: 'TAB_HIDDEN',
      occurredAt: '2026-12-02T10:00:00Z',
    });
    await enqueuePendingEvent({
      eventUid: 'uid-1',
      attemptId: 'att-1',
      violationType: 'TAB_HIDDEN',
      occurredAt: '2026-12-02T10:00:00Z',
    });
    await enqueuePendingEvent({
      eventUid: 'uid-2',
      attemptId: 'att-1',
      violationType: 'WINDOW_BLUR',
      occurredAt: '2026-12-02T10:00:05Z',
    });

    const events = await getPendingEvents('att-1');
    expect(events).toHaveLength(2);

    await removePendingEvents(['uid-1']);
    const remaining = await getPendingEvents('att-1');
    expect(remaining).toHaveLength(1);
    expect(remaining[0].eventUid).toBe('uid-2');
  });

  it('formats Vietnamese scores and percentages using Intl.NumberFormat', () => {
    expect(formatScore(8.5)).toMatch(/8[,.]5/);
    expect(formatScore(null)).toBe('—');
    expect(formatPercent(0.75)).toContain('75%');
  });

  it('renders DataTable with proper headers and empty state fallback', () => {
    render(
      <DataTable<{ id: string }>
        rows={[]}
        rowKey={(x) => x.id}
        empty={<p>Chưa có dữ liệu vi phạm</p>}
        columns={[{ key: 'name', header: 'Học sinh', render: (x) => x.id }]}
      />,
    );
    expect(screen.getByText('Chưa có dữ liệu vi phạm')).toBeInTheDocument();
  });
});
