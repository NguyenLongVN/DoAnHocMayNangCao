import { useEffect, useRef, useState } from 'react';
import { Bell, Check } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { API_BASE_URL, apiFetch } from '../../lib/api-client';
import { formatDateTimeVi } from '../../lib/pkce';
import { useAuthStore } from '../../stores/authStore';
import { Link, useLocation } from 'react-router-dom';

interface NotificationPayload {
  classId?: string;
  assignmentId?: string;
  assignmentType?: string;
  quizId?: string;
  attemptId?: string;
}

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string;
  payload?: string | NotificationPayload;
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function destination(n: NotificationItem): string | undefined {
  try {
    const raw = typeof n.payload === 'string' ? JSON.parse(n.payload) : n.payload;
    if (n.type === 'MEMBER_REJECTED') return '/classes';
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const data = raw as NotificationPayload;

    if (n.type === 'ASSIGNMENT_GRADED') {
      const assignmentId = nonEmpty(data.assignmentId);
      if (!assignmentId) return undefined;
      const assignmentType = nonEmpty(data.assignmentType)?.toUpperCase();
      if (assignmentType === 'EXAM') {
        return `/exams/${encodeURIComponent(assignmentId)}/work`;
      }
      const classId = nonEmpty(data.classId);
      const base = `/assignments/${encodeURIComponent(assignmentId)}/work`;
      return classId ? `${base}?classId=${encodeURIComponent(classId)}` : base;
    }

    if (n.type === 'QUIZ_GRADED') {
      const attemptId = nonEmpty(data.attemptId);
      if (!attemptId) return undefined;
      return `/attempts/${encodeURIComponent(attemptId)}/result`;
    }

    const classId = nonEmpty(data.classId);
    if (!classId) return undefined;
    const path = `/classes/${encodeURIComponent(classId)}`;
    if (n.type === 'JOIN_REQUESTED') return path + '?tab=members';
    if (n.type === 'MEMBER_APPROVED') return path;
    const assignmentId = nonEmpty(data.assignmentId);
    if (n.type === 'SUBMISSION_REJECTED' && assignmentId) {
      return `/assignments/${encodeURIComponent(assignmentId)}/work?classId=${encodeURIComponent(classId)}`;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function invalidateForNotification(
  qc: ReturnType<typeof useQueryClient>,
  type?: string,
) {
  if (type === 'ASSIGNMENT_GRADED') {
    for (const key of [
      'assignment-my-work',
      'assignments',
      'submissions',
      'my-progress',
      'student-hub-overview',
      'student-schedule',
    ]) {
      void qc.invalidateQueries({ queryKey: [key] });
    }
    return;
  }
  if (type === 'QUIZ_GRADED') {
    for (const key of [
      'attempt-result',
      'quizzes',
      'my-progress',
      'student-hub-overview',
      'student-schedule',
    ]) {
      void qc.invalidateQueries({ queryKey: [key] });
    }
    return;
  }
  for (const key of ['classes', 'members', 'assignment-my-work']) {
    void qc.invalidateQueries({ queryKey: [key] });
  }
}

export function NotificationBell() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const qc = useQueryClient();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDownOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target;
      if (target instanceof Node && containerRef.current && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDownOutside);
    document.addEventListener('touchstart', handlePointerDownOutside);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handlePointerDownOutside);
      document.removeEventListener('touchstart', handlePointerDownOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const listQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiFetch<NotificationItem[]>('/api/v1/notifications'),
    enabled: Boolean(accessToken),
    // Auto-fallback to 15s polling when SSE is not connected
    refetchInterval: sseConnected ? false : 15_000,
  });

  useEffect(() => {
    if (!accessToken) return;
    const abort = new AbortController();
    let reconnectTimer: number | undefined;

    const connectSse = async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/v1/notifications/stream`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          credentials: 'include',
          signal: abort.signal,
        });
        if (!res.ok || !res.body) {
          setSseConnected(false);
          return;
        }
        setSseConnected(true);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!abort.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            if (frame.includes('data:') && !frame.includes('"CONNECTED"')) {
              void qc.invalidateQueries({ queryKey: ['notifications'] });
              const dataLine = frame.split('\n').find((line) => line.startsWith('data:'));
              if (dataLine) {
                try {
                  const parsed = JSON.parse(dataLine.slice(5).trim()) as {
                    type?: string;
                    Type?: string;
                  };
                  const eventType = parsed.type ?? parsed.Type;
                  if (eventType === 'ASSIGNMENT_GRADED' || eventType === 'QUIZ_GRADED') {
                    invalidateForNotification(qc, eventType);
                  }
                } catch {
                  // Ignore malformed SSE payload
                }
              }
            }
          }
        }
      } catch {
        // Fallback to 15s polling automatically
      } finally {
        setSseConnected(false);
        if (!abort.signal.aborted) {
          reconnectTimer = window.setTimeout(() => void connectSse(), 15_000);
        }
      }
    };

    void connectSse();
    return () => {
      abort.abort();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
    };
  }, [accessToken, qc]);

  const items = listQuery.data ?? [];
  const unreadCount = items.filter((n) => !n.isRead).length;

  const markRead = async (id: string) => {
    await apiFetch(`/api/v1/notifications/${id}/read`, { method: 'PATCH' });
    void qc.invalidateQueries({ queryKey: ['notifications'] });
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Thông báo (${unreadCount} chưa đọc)`}
        aria-expanded={open}
        className="relative rounded-lg p-2 text-[#334155] dark:text-slate-300 hover:bg-[#F1F5F9] dark:hover:bg-[#151C27] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1]"
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#B91C1C] px-1 text-[10px] font-bold text-white tabular-nums">
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="region"
          aria-label="Danh sách thông báo"
          className="absolute right-0 z-40 mt-2 w-80 max-w-[90vw] rounded-xl border border-[#E2E8F0] dark:border-[#282E36] bg-white dark:bg-[#131A24] shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#202733] px-4 py-2.5">
            <span className="text-sm font-semibold text-[#0F172A] dark:text-white">Thông báo</span>
            <span className="text-[11px] text-[#64748B] dark:text-slate-400">
              {sseConnected ? 'Cập nhật trực tiếp' : 'Tự động đồng bộ'}
            </span>
          </div>
          <div className="max-h-80 divide-y divide-[#E2E8F0] dark:divide-[#202733] overflow-y-auto">
            {items.length === 0 ? (
              <p className="p-4 text-center text-xs text-[#64748B] dark:text-slate-400">Chưa có thông báo nào.</p>
            ) : (
              items.map((n) => {
                const to = destination(n);
                const content = <><strong className="block text-sm text-slate-900 dark:text-white">{n.title}</strong>
                  <span className="block text-sm text-slate-700 dark:text-slate-300">{n.body}</span></>;
                return (
                <div key={n.id} className={`p-3 ${n.isRead ? 'bg-white dark:bg-[#131A24]' : 'bg-blue-50 dark:bg-[#151C27]'}`}>
                  <div className="flex items-start justify-between gap-2">
                    {to ? <Link className="flex-1 hover:underline" to={to} onClick={() => {
                      setOpen(false);
                      if (!n.isRead) void markRead(n.id);
                      invalidateForNotification(qc, n.type);
                    }}>{content}</Link> : <div>{content}</div>}
                    {!n.isRead && (
                      <button
                        type="button"
                        onClick={() => void markRead(n.id)}
                        aria-label="Đánh dấu đã đọc"
                        className="rounded p-1 text-[#1D4ED8] hover:bg-[#DBEAFE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <p className="mt-1 font-mono-num text-[10px] text-[#64748B]">
                    {formatDateTimeVi(n.createdAt)}
                  </p>
                </div>
                ); })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
