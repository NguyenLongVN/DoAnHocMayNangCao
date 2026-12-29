import { formatVietnamDateTime } from '../lib/vietnamTime';
import { QueryError } from '../components/ui/QueryError';
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, isApiError } from '../lib/api-client';
import { AUDIT_ACTION_LABELS, formatStatusLabel, formatAuditActionLabel, formatRoleLabel } from '../lib/displayLabels';
import { MASTERY } from '../components/ui/MasteryBadge';
import { useAuthStore, type AuthUser } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { DataTable } from '../components/ui/DataTable';
import { Badge, Button, EmptyState, Input, ListSkeleton, Skeleton } from '../components/ui/Primitives';
import { ConfirmDialog } from '../components/ui/Modal';

interface AiConfigDto {
  updatedAt?: string;
  enabled: boolean;
  model: string;
  defaultDailyQuota: number;
  temperature: number;
  mastery_gap_threshold: number;
  mastery_strong_threshold: number;
  ai_auto_approve: boolean;
}

interface AuditLogRow {
  id: number;
  actorName?: string;
  actorEmail?: string;
  meta?: unknown;
  actorUserId?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata: string;
  createdAt: string;
}

const targetNames: Record<string, string> = {
  QUIZ: 'Đề thi', USER: 'Tài khoản', CLASS: 'Lớp học', SYSTEM_CONFIG: 'Cấu hình hệ thống', CLASS_MEMBER: 'Thành viên',
  ATTEMPT_ANSWER: 'Câu trả lời', QUIZ_ATTEMPT: 'Lượt thi', EXAM_VIOLATION_LOG: 'Vi phạm',
  SUBMISSION: 'Bài nộp', LEARNING_PATH: 'Lộ trình', REFRESH_TOKEN_FAMILY: 'Phiên đăng nhập',
};

function summarize(raw: unknown) {
  const labels: Record<string, string> = {
    oldScore: 'Điểm cũ', newScore: 'Điểm mới', extraMinutes: 'Số phút bù', newDeadline: 'Hạn mới',
    id: 'Mã định danh', userId: 'Người dùng', temperature: 'Độ sáng tạo của AI',
    title: 'Tiêu đề', assignment: 'Bài tập', score: 'Điểm', subject: 'Môn', student: 'Học sinh',
    oldPoints: 'Điểm cũ', newPoints: 'Điểm mới', oldStatus: 'Trạng thái cũ', newStatus: 'Trạng thái mới',
    oldRole: 'Vai trò cũ', newRole: 'Vai trò mới',
    reason: 'Lý do', decision: 'Quyết định', enabled: 'Bật AI', model: 'Mô hình', defaultDailyQuota: 'Hạn mức',
    ai_auto_approve: 'Tự duyệt', mastery_gap_threshold: 'Ngưỡng cần củng cố', mastery_strong_threshold: 'Ngưỡng thành thạo',
    classId: 'Lớp', studentId: 'Học sinh', attemptId: 'Lượt thi', newViolationScore: 'Điểm vi phạm mới', name: 'Tên',
    mode: 'Nguồn',
  };
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Object.entries(data ?? {}).filter(([key, val]) => val != null && !/token|password|secret|joinCode|isEnabled|updatedAt/i.test(key))
      .map(([key, val]) => {
        const name = key[0]?.toLowerCase() + key.slice(1);
        const text = name === 'newDeadline' ? formatVietnamDateTime(String(val)) :
          val === 'VALID' ? 'Hợp lệ' : val === 'VOID' ? 'Đã hủy' : val === 'demo_seed' ? 'Dữ liệu mẫu' :
          name.endsWith('Role') ? formatRoleLabel(String(val)) :
          name.endsWith('Status') ? formatStatusLabel(String(val)) : typeof val === 'boolean' ? val ? 'Có' : 'Không' : typeof val === 'object' ? JSON.stringify(val) : String(val);
        const shortText = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(text) ? `${text.slice(0, 8)}…` : text;
        return (labels[name] ?? name) + ' · ' + shortText;
      }).join(' | ') || '—';
  } catch { return 'Không đọc được chi tiết'; }
}

export function AdminPage() {
  const currentUser = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const [tab, setTab] = useState<'users' | 'ai' | 'audit' | 'subjects'>('users');
  const [auditPage, setAuditPage] = useState(1);
  const [confirmTarget, setConfirmTarget] = useState<AuthUser | null>(null);
  const [confirmRoleTarget, setConfirmRoleTarget] = useState<{ user: AuthUser; targetRole: 'STUDENT' | 'TEACHER' } | null>(null);

  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [actionInput, setActionInput] = useState('');
  const action = Object.keys(AUDIT_ACTION_LABELS).find(key =>
    AUDIT_ACTION_LABELS[key].toLowerCase() === actionInput.trim().toLowerCase(),
  ) ?? actionInput;
  const [page, setPage] = useState(1);
  const userParams = new URLSearchParams({ search, role, status, page: String(page), pageSize: '50' });
  const subjects = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ id: string; name: string; code: string }[]>('/api/v1/subjects'),
    enabled: tab === 'subjects',
  });
  const createSubject = useMutation({
    mutationFn: (form: HTMLFormElement) => apiFetch('/api/v1/admin/subjects', {
      method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form))),
    }),
    onSuccess: (_, form) => {
      form.reset();
      void qc.invalidateQueries({ queryKey: ['subjects'] });
      pushToast({ tone: 'success', title: 'Đã tạo môn học' });
    },
    onError: err => pushToast({ tone: 'error', title: isApiError(err) ? err.message : 'Không thể tạo môn học.' }),
  });

  const usersQuery = useQuery({
    queryKey: ['admin', 'users', userParams.toString()],
    enabled: tab === 'users',
    queryFn: () => apiFetch<{ items: AuthUser[]; total: number }>('/api/v1/admin/users?' + userParams),
  });

  const aiConfigQuery = useQuery({
    queryKey: ['admin', 'ai-config'],
    queryFn: () => apiFetch<AiConfigDto>('/api/v1/admin/ai-config'),
    enabled: tab === 'ai',
  });

  const auditQuery = useQuery({
    queryKey: ['admin', 'audit-logs', action, auditPage],
    queryFn: () => apiFetch<AuditLogRow[]>(`/api/v1/admin/audit-logs?page=${auditPage}&pageSize=50&action=${encodeURIComponent(action)}`),
    enabled: tab === 'audit',
  });

  const statusMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiFetch<AuthUser>(`/api/v1/admin/users/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: (updated) => {
      pushToast({
        tone: 'success',
        title: updated.status === 'LOCKED' ? 'Đã khóa tài khoản' : 'Đã mở khóa tài khoản',
        description: updated.email,
      });
      setConfirmTarget(null);
      void qc.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Thao tác thất bại',
        description: isApiError(err) ? err.message : 'Không thể đổi trạng thái người dùng.',
      });
    },
  });

  const roleMut = useMutation({
    mutationFn: ({ id, role }: { id: string; role: 'STUDENT' | 'TEACHER' }) =>
      apiFetch<AuthUser>(`/api/v1/admin/users/${id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }),
    onSuccess: (updated) => {
      pushToast({
        tone: 'success',
        title: `Đã chuyển sang ${formatRoleLabel(updated.sysRole)}`,
        description: updated.email,
      });
      setConfirmRoleTarget(null);
      void qc.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Đổi vai trò thất bại',
        description: isApiError(err) ? err.message : 'Không thể đổi vai trò người dùng.',
      });
    },
  });

  const [aiForm, setAiForm] = useState<AiConfigDto | null>(null);
  const effectiveAi = aiForm ?? (aiConfigQuery.data && {
    ...aiConfigQuery.data,
    model: aiConfigQuery.data.model || 'gemini-2.5-flash',
    mastery_gap_threshold: aiConfigQuery.data.mastery_gap_threshold ?? MASTERY.gap,
    mastery_strong_threshold: aiConfigQuery.data.mastery_strong_threshold ?? MASTERY.strong,
    ai_auto_approve: aiConfigQuery.data.ai_auto_approve ?? false,
  });

  const saveAiMut = useMutation({
    mutationFn: (dto: AiConfigDto) =>
      apiFetch<AiConfigDto>('/api/v1/admin/ai-config', {
        method: 'PATCH',
        body: JSON.stringify(dto),
      }),
    onSuccess: (saved) => {
      qc.setQueryData(['admin', 'ai-config'], saved);
      setAiForm(null);
      pushToast({ tone: 'success', title: 'Đã lưu cấu hình AI hệ thống' });
      void qc.invalidateQueries({ queryKey: ['admin', 'ai-config'] });
    },
  });

  const onSaveAi = (e: React.FormEvent) => {
    e.preventDefault();
    if (effectiveAi) saveAiMut.mutate(effectiveAi);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#0F172A]">Quản trị hệ thống</h1>
        <p className="mt-1 text-sm text-[#475569]">
          Quản lý trạng thái người dùng, cấu hình AI mặc định và nhật ký kiểm toán.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-[#E2E8F0] pb-3" role="tablist" aria-label="Mục quản trị">
        {(
          [
            ['users', 'Người dùng'],
            ['ai', 'Cấu hình AI'],
            ['subjects', 'Môn học'],
            ['audit', 'Nhật ký kiểm toán'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`rounded-lg px-3.5 py-2 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
              tab === k
                ? 'bg-[#1D4ED8] text-white'
                : 'bg-white text-[#334155] border border-[#E2E8F0] hover:bg-[#F8FAFC]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'subjects' && (
        <section className="space-y-5">
          <form className="flex flex-wrap items-end gap-3" onSubmit={e => {
            e.preventDefault();
            createSubject.mutate(e.currentTarget);
          }}>
            <Input name="code" label="Mã môn" required placeholder="VD: PHY" />
            <Input name="name" label="Tên môn học" required placeholder="VD: Vật lý" />
            <Button type="submit" loading={createSubject.isPending}>Tạo môn học</Button>
          </form>
          {subjects.isError ? <QueryError query={subjects} label="môn học" /> : subjects.isLoading ? <Skeleton className="h-32" /> : !subjects.data?.length && <p>Chưa có môn học.</p>}
          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {subjects.data?.map(s => <li key={s.id} className="flex gap-4 p-4"><Badge tone="info">{s.code}</Badge>{s.name}</li>)}
          </ul>
        </section>
      )}
      {tab === 'audit' && (
        <>
          <Input label="Lọc theo hành động" placeholder="Chọn hoặc nhập hành động" list="audit-actions" value={actionInput}
            onChange={e => { setAuditPage(1); setActionInput(e.target.value); }} />
          <datalist id="audit-actions">
            {Array.from(new Set(Object.values(AUDIT_ACTION_LABELS))).map(label => <option key={label} value={label} />)}
          </datalist>
        </>
      )}
      {tab === 'users' && (
        <div className="flex flex-wrap items-end gap-3">
          <Input label="Tìm người dùng" placeholder="Họ tên hoặc email" value={search} onChange={e => { setPage(1); setSearch(e.target.value); }} />
          <select className="rounded-lg border border-slate-300 bg-white p-2 text-sm" aria-label="Vai trò" value={role}
            onChange={e => { setPage(1); setRole(e.target.value); }}>
            <option value="">Tất cả vai trò</option>
            <option value="ADMIN">Quản trị viên</option><option value="TEACHER">Giáo viên</option><option value="STUDENT">Học sinh</option>
          </select>
          <select className="rounded-lg border border-slate-300 bg-white p-2 text-sm" aria-label="Trạng thái" value={status}
            onChange={e => { setPage(1); setStatus(e.target.value); }}>
            <option value="">Tất cả trạng thái</option>
            <option value="ACTIVE">Đang hoạt động</option><option value="LOCKED">Đã khóa</option>
          </select>
        </div>
      )}
      {tab === 'users' && (
        usersQuery.isError ? <QueryError query={usersQuery} label="danh sách người dùng" /> : usersQuery.isLoading ? (
          <ListSkeleton rows={6} />
        ) : (
          <DataTable
            rows={usersQuery.data?.items ?? []}
            rowKey={(u) => u.id}
            empty={<EmptyState title="Chưa có người dùng" description="Danh sách người dùng trống." />}
            columns={[
              {
                key: 'name',
                header: 'Họ tên và email',
                render: (u) => (
                  <div className="max-w-xs [overflow-wrap:anywhere] sm:min-w-44">
                    <span className="font-medium">{u.fullName}</span>
                    <p className="mt-0.5 text-xs text-slate-600">{u.email}</p>
                    <p className="mt-1 text-xs text-slate-600 sm:hidden">
                      {formatRoleLabel(u.sysRole)} · {u.status === 'ACTIVE' ? 'Đang hoạt động' : 'Đã khóa'}
                    </p>
                  </div>
                ),
              },
              { key: 'role', header: 'Quyền', hideOnMobile: true, render: (u) => <Badge tone={u.sysRole === 'ADMIN' ? 'info' : 'neutral'}>{formatRoleLabel(u.sysRole)}</Badge> },
              {
                key: 'status',
                hideOnMobile: true,
                header: 'Trạng thái',
                render: (u) => (
                  <Badge tone={u.status === 'ACTIVE' ? 'success' : 'danger'}>
                    {u.status === 'ACTIVE' ? 'Đang hoạt động' : 'Đã khóa'}
                  </Badge>
                ),
              },
              {
                key: 'actions',
                sticky: true,
                header: 'Hành động',
                align: 'right',
                render: (u) =>
                  u.id === currentUser?.id ? (
                    <span className="text-xs text-[#64748B]">Tài khoản hiện tại</span>
                  ) : (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {u.sysRole !== 'ADMIN' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setConfirmRoleTarget({
                              user: u,
                              targetRole: u.sysRole === 'TEACHER' ? 'STUDENT' : 'TEACHER',
                            })
                          }
                        >
                          {u.sysRole === 'TEACHER' ? 'Chuyển Học sinh' : 'Chuyển Giáo viên'}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant={u.status === 'ACTIVE' ? 'danger' : 'secondary'}
                        onClick={() => setConfirmTarget(u)}
                      >
                        {u.status === 'ACTIVE' ? 'Khóa' : 'Mở khóa'}
                      </Button>
                    </div>
                  ),
              },
            ]}
          />
        )
      )}

      {tab === 'users' && (page > 1 || (usersQuery.data?.total ?? 0) > 50) && (
        <div className="flex items-center gap-3">
          <Button disabled={page === 1} onClick={() => setPage(page - 1)}>Trước</Button>
          Trang {page}
          <Button disabled={page * 50 >= (usersQuery.data?.total ?? 0)} onClick={() => setPage(page + 1)}>Sau</Button>
        </div>
      )}
      {tab === 'ai' && (
        aiConfigQuery.isError ? <QueryError query={aiConfigQuery} label="cấu hình AI" /> : aiConfigQuery.isLoading || !effectiveAi ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <form onSubmit={onSaveAi} className="max-w-xl space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-6">
            <p className="text-sm text-slate-600">Bật hoặc tắt AI có hiệu lực ngay với lượt phân tích mới. Hạn mức, tự duyệt và ngưỡng mặc định áp dụng cho lớp tạo mới. Mô hình ngôn ngữ và độ ngẫu nhiên là cấu hình tham chiếu cho dịch vụ AI.</p>
            <p className="text-xs text-slate-600">{effectiveAi.updatedAt ? 'Cập nhật gần nhất ' + formatVietnamDateTime(effectiveAi.updatedAt) + ' (giờ Việt Nam)' : 'Đang dùng cấu hình mặc định'}</p>
            <label className="flex items-center gap-2 text-sm font-medium text-[#0F172A]">
              <input
                type="checkbox"
                checked={effectiveAi.enabled}
                onChange={(e) => setAiForm({ ...effectiveAi, enabled: e.target.checked })}
                className="h-4 w-4 rounded border-[#CBD5E1]"
              />
              Bật phân tích AI toàn hệ thống
            </label>

            <Input
              label="Mô hình ngôn ngữ mặc định"
              name="model"
              value={effectiveAi.model}
              onChange={(e) => setAiForm({ ...effectiveAi, model: e.target.value })}
            />
            <Input
              label="Số lượt phân tích AI mỗi lớp mỗi ngày"
              type="number"
              name="quota" min={1} max={1000} required
              value={effectiveAi.defaultDailyQuota}
              onChange={(e) => setAiForm({ ...effectiveAi, defaultDailyQuota: Number(e.target.value) })}
            />
            <Input
              label="Độ ngẫu nhiên của câu trả lời"
              type="number"
              step="0.1"
              min="0"
              max="1"
              name="temperature"
              value={effectiveAi.temperature}
              onChange={(e) => setAiForm({ ...effectiveAi, temperature: Number(e.target.value) })}
            />

            <Input label="Ngưỡng hổng kiến thức" type="number" min="0" max="1" step="0.01" required
              value={effectiveAi.mastery_gap_threshold} onChange={e => setAiForm({ ...effectiveAi, mastery_gap_threshold: Number(e.target.value) })} />
            <Input label="Ngưỡng thành thạo" type="number" min="0" max="1" step="0.01" required
              value={effectiveAi.mastery_strong_threshold} onChange={e => setAiForm({ ...effectiveAi, mastery_strong_threshold: Number(e.target.value) })} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={effectiveAi.ai_auto_approve} onChange={e => setAiForm({ ...effectiveAi, ai_auto_approve: e.target.checked })} />
              Tự động duyệt lộ trình AI
            </label>
            {saveAiMut.isError && <p role="alert">Không thể lưu. Kiểm tra ngưỡng hổng kiến thức phải thấp hơn ngưỡng thành thạo.</p>}
            <Button type="submit" loading={saveAiMut.isPending}>
              Lưu cấu hình AI
            </Button>
          </form>
        )
      )}

      {tab === 'audit' && (
        auditQuery.isError ? <QueryError query={auditQuery} label="nhật ký kiểm toán" /> : auditQuery.isLoading ? (
          <ListSkeleton rows={6} />
        ) : (
          <div className="space-y-3">
            <DataTable
              rows={auditQuery.data ?? []}
              rowKey={(a) => String(a.id)}
              empty={<EmptyState title="Chưa có nhật ký" description="Chưa ghi nhận thao tác quản trị nào." />}
              columns={[
                { key: 'actor', header: 'Người thực hiện', render: a => <div>{a.actorName ?? 'Hệ thống'}<p className="text-xs">{a.actorEmail}</p></div> },
                { key: 'action', header: 'Hành động', render: a => <Badge tone="info">{formatAuditActionLabel(a.action)}</Badge> },
                { key: 'target', header: 'Đối tượng', render: a => (
                  <div>
                    <span>{targetNames[a.targetType] ?? 'Đối tượng khác'}</span>
                    {a.targetType !== 'SYSTEM_CONFIG' && a.targetId && (
                      <p className="font-mono-num text-xs text-slate-500" title={a.targetId}>
                        {a.targetId.length > 14 ? `${a.targetId.slice(0, 8)}…` : a.targetId}
                      </p>
                    )}
                  </div>
                ) },
                { key: 'time', header: 'Thời gian (VN)', render: a => formatVietnamDateTime(a.createdAt) },
                { key: 'meta', header: 'Chi tiết', render: a => <span className="block max-w-xs whitespace-normal break-words text-xs">{summarize(a.meta ?? a.metadata)}</span> },
              ]}
            />
            <div className="flex items-center justify-between text-xs text-[#475569]">
              <span>Trang {auditPage}</span>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={auditPage <= 1 || auditQuery.isFetching}
                  onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                >
                  Trang trước
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={(auditQuery.data ?? []).length < 50 || auditQuery.isFetching}
                  onClick={() => setAuditPage((p) => p + 1)}
                >
                  Trang sau
                </Button>
              </div>
            </div>
          </div>
        )
      )}

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        onClose={() => setConfirmTarget(null)}
        title={confirmTarget?.status === 'ACTIVE' ? 'Khóa tài khoản người dùng?' : 'Mở khóa tài khoản?'}
        description={`Xác nhận thay đổi trạng thái của ${confirmTarget?.email ?? ''}. Khi khóa, tất cả phiên đăng nhập của tài khoản này sẽ kết thúc.`}
        confirmLabel={confirmTarget?.status === 'ACTIVE' ? 'Khóa tài khoản' : 'Mở khóa'}
        danger={confirmTarget?.status === 'ACTIVE'}
        loading={statusMut.isPending}
        onConfirm={() => {
          if (!confirmTarget) return;
          statusMut.mutate({
            id: confirmTarget.id,
            status: confirmTarget.status === 'ACTIVE' ? 'LOCKED' : 'ACTIVE',
          });
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmRoleTarget)}
        onClose={() => setConfirmRoleTarget(null)}
        title={`Đổi vai trò sang ${confirmRoleTarget?.targetRole === 'TEACHER' ? 'Giáo viên' : 'Học sinh'}?`}
        description={`Xác nhận chuyển tài khoản ${confirmRoleTarget?.user.email ?? ''} sang vai trò ${confirmRoleTarget?.targetRole === 'TEACHER' ? 'Giáo viên' : 'Học sinh'}. Các phiên đăng nhập cũ sẽ kết thúc để áp dụng quyền mới.`}
        confirmLabel="Xác nhận đổi vai trò"
        loading={roleMut.isPending}
        onConfirm={() => {
          if (!confirmRoleTarget) return;
          roleMut.mutate({
            id: confirmRoleTarget.user.id,
            role: confirmRoleTarget.targetRole,
          });
        }}
      />
    </div>
  );
}
