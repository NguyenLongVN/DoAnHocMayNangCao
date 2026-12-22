import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, isApiError } from '../lib/api-client';
import { formatAuditActionLabel, formatRoleLabel } from '../lib/displayLabels';
import { formatDateTimeVi } from '../lib/pkce';
import { useAuthStore, type AuthUser } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { DataTable } from '../components/ui/DataTable';
import { Badge, Button, EmptyState, Input, Skeleton } from '../components/ui/Primitives';
import { ConfirmDialog } from '../components/ui/Modal';

interface AiConfigDto {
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
  actorUserId?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata: string;
  createdAt: string;
}

export function AdminPage() {
  const currentUser = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const [tab, setTab] = useState<'users' | 'ai' | 'audit' | 'subjects'>('users');
  const [auditPage, setAuditPage] = useState(1);
  const [confirmTarget, setConfirmTarget] = useState<AuthUser | null>(null);

  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [action, setAction] = useState('');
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

  const [aiForm, setAiForm] = useState<AiConfigDto | null>(null);
  const effectiveAi = aiForm ?? (aiConfigQuery.data && {
    ...aiConfigQuery.data,
    model: aiConfigQuery.data.model || 'gemini-2.5-flash',
    mastery_gap_threshold: aiConfigQuery.data.mastery_gap_threshold ?? 0.5,
    mastery_strong_threshold: aiConfigQuery.data.mastery_strong_threshold ?? 0.8,
    ai_auto_approve: aiConfigQuery.data.ai_auto_approve ?? false,
  });

  const saveAiMut = useMutation({
    mutationFn: (dto: AiConfigDto) =>
      apiFetch<AiConfigDto>('/api/v1/admin/ai-config', {
        method: 'PATCH',
        body: JSON.stringify(dto),
      }),
    onSuccess: () => {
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
          {subjects.isError && <p role="alert">Không thể tải môn học.</p>}
          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {subjects.data?.map(s => <li key={s.id} className="flex gap-4 p-4"><Badge tone="info">{s.code}</Badge>{s.name}</li>)}
          </ul>
        </section>
      )}
      {tab === 'audit' && <Input label="Lọc theo hành động" placeholder="VD: USER_LOGIN" value={action}
        onChange={e => { setAuditPage(1); setAction(e.target.value); }} />}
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
        usersQuery.isLoading ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <DataTable
            rows={usersQuery.data?.items ?? []}
            rowKey={(u) => u.id}
            empty={<EmptyState title="Chưa có người dùng" description="Danh sách người dùng trống." />}
            columns={[
              { key: 'name', header: 'Họ tên', render: (u) => <span className="font-medium">{u.fullName}</span> },
              { key: 'email', header: 'Email', render: (u) => <span className="text-[#475569]">{u.email}</span> },
              { key: 'role', header: 'Quyền', render: (u) => <Badge tone={u.sysRole === 'ADMIN' ? 'info' : 'neutral'}>{formatRoleLabel(u.sysRole)}</Badge> },
              {
                key: 'status',
                header: 'Trạng thái',
                render: (u) => (
                  <Badge tone={u.status === 'ACTIVE' ? 'success' : 'danger'}>
                    {u.status === 'ACTIVE' ? 'Đang hoạt động' : 'Đã khóa'}
                  </Badge>
                ),
              },
              {
                key: 'actions',
                header: 'Hành động',
                align: 'right',
                render: (u) =>
                  u.id === currentUser?.id ? (
                    <span className="text-xs text-[#64748B]">Tài khoản hiện tại</span>
                  ) : (
                    <Button
                      size="sm"
                      variant={u.status === 'ACTIVE' ? 'danger' : 'secondary'}
                      onClick={() => setConfirmTarget(u)}
                    >
                      {u.status === 'ACTIVE' ? 'Khóa' : 'Mở khóa'}
                    </Button>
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
        aiConfigQuery.isLoading || !effectiveAi ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <form onSubmit={onSaveAi} className="max-w-xl space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-6">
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
              label="Mô hình LLM mặc định"
              name="model"
              value={effectiveAi.model}
              onChange={(e) => setAiForm({ ...effectiveAi, model: e.target.value })}
            />
            <Input
              label="Hạn mức gọi LLM mặc định / lớp / ngày"
              type="number"
              name="quota"
              value={effectiveAi.defaultDailyQuota}
              onChange={(e) => setAiForm({ ...effectiveAi, defaultDailyQuota: Number(e.target.value) })}
            />
            <Input
              label="Temperature"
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
        auditQuery.isLoading ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <div className="space-y-3">
            <DataTable
              rows={auditQuery.data ?? []}
              rowKey={(a) => String(a.id)}
              empty={<EmptyState title="Chưa có nhật ký" description="Chưa ghi nhận thao tác quản trị nào." />}
              columns={[
                { key: 'time', header: 'Thời gian', render: (a) => <span className="font-mono-num text-xs">{formatDateTimeVi(a.createdAt)}</span> },
                { key: 'action', header: 'Hành động', render: (a) => <Badge tone="info">{formatAuditActionLabel(a.action)}</Badge> },
                {
                  key: 'target',
                  header: 'Đối tượng',
                  render: (a) => (
                    <span className="text-xs">
                      {a.targetType === 'USER' ? 'Tài khoản người dùng' : a.targetType === 'CLASS' ? 'Lớp học' : 'Hệ thống'}
                    </span>
                  ),
                },
                {
                  key: 'meta',
                  header: 'Chi tiết',
                  render: (a) => (
                    <span className="block max-w-xs truncate text-xs text-[#475569]">
                      {a.metadata && a.metadata !== '{}' ? 'Đã ghi nhận thay đổi hệ thống' : '—'}
                    </span>
                  ),
                },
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
        description={`Xác nhận thay đổi trạng thái của ${confirmTarget?.email ?? ''}. Khi khóa, toàn bộ Refresh Token sẽ bị thu hồi ngay lập tức.`}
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
    </div>
  );
}
