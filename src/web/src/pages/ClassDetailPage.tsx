import React, { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileText,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { apiFetch, isApiError, type Schemas } from '../lib/api-client';
import { formatRoleLabel, formatStatusLabel } from '../lib/displayLabels';
import { formatDateTimeVi, formatScore } from '../lib/pkce';
import { presignAndUploadFile } from '../lib/upload';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import type { ClassItemDto } from '../components/layout/AppShell';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../components/ui/Primitives';
import { DataTable } from '../components/ui/DataTable';
import { Modal } from '../components/ui/Modal';
import { MaterialsTab } from '../components/class/MaterialsTab';

interface AssignmentDto {
  id: string;
  title: string;
  instructions?: string | null;
  maxScore: number;
  dueAt?: string | null;
  allowLate?: boolean | null;
  status: string;
  rowVersion: number;
}

interface SubmissionDto {
  id: string;
  studentId: string;
  version: number;
  textContent?: string | null;
  attachmentKey?: string | null;
  scanStatus: string;
  isLate: boolean;
  status: string;
  score?: number | null;
  feedback?: string | null;
  submittedAt?: string | null;
}

interface MemberDto {
  id: string;
  user_id: string;
  full_name: string;
  email: string;
  role: string;
  status: string;
  joined_at?: string | null;
}

interface TopicDto {
  id: string;
  name: string;
}

interface QuizSummaryDto {
  id: string;
  title: string;
  status: string;
  durationMinutes: number;
  maxScore: number;
  maxAttempts: number;
  selectionMode: string;
  rowVersion: number;
}

export function ClassDetailPage() {
  const { classId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') || 'materials';
  const user = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);
  const navigate = useNavigate();
  const qc = useQueryClient();

  const classQuery = useQuery({
    queryKey: ['class', classId],
    queryFn: () => apiFetch<ClassItemDto>(`/api/v1/classes/${classId}`),
    enabled: Boolean(classId),
  });

  const cls = classQuery.data;
  const isTeacher = cls?.ownerTeacherId === user?.id;
  const isArchived = cls?.status === 'ARCHIVED';

  const setTab = (t: string) => setSearchParams({ tab: t });

  if (classQuery.isLoading) {
    return <Skeleton className="h-64 w-full" />;
  }

  if (!cls) {
    return (
      <EmptyState
        title="Không tìm thấy lớp học"
        description="Lớp học không tồn tại hoặc bạn không có quyền truy cập."
        action={<Button onClick={() => navigate('/classes')}>Quay lại danh sách lớp</Button>}
      />
    );
  }

  const parsedSettings = (() => {
    try {
      return JSON.parse(cls.settings) as Record<string, unknown>;
    } catch {
      return {};
    }
  })();

  const tabs: Array<{ key: string; label: string; to?: string }> = [
    { key: 'materials', label: 'Học liệu' },
    { key: 'assignments', label: 'Bài tập' },
    { key: 'quizzes', label: 'Kiểm tra' },
    { key: 'members', label: 'Thành viên' },
    {
      key: 'path',
      label: isTeacher ? 'Duyệt lộ trình AI' : 'Lộ trình của tôi',
      to: isTeacher ? `/classes/${classId}/learning-paths` : `/classes/${classId}/my-learning-path`,
    },
    ...(isTeacher
      ? [
          { key: 'dashboard', label: 'Phân tích lớp', to: `/classes/${classId}/dashboard` },
          { key: 'settings', label: 'Cài đặt lớp' },
        ]
      : [{ key: 'progress', label: 'Tiến độ của tôi', to: `/classes/${classId}/my-progress` }]),
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[#E2E8F0] bg-white p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={isTeacher ? 'info' : 'neutral'}>{isTeacher ? 'Giáo viên' : 'Học sinh'}</Badge>
            <Badge tone={isArchived ? 'neutral' : 'success'}>{isArchived ? 'Đã lưu trữ (Chỉ-đọc)' : 'Đang hoạt động'}</Badge>
            {isTeacher && (
              <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 font-mono-num text-xs font-semibold text-[#0F172A]">
                Mã: {cls.joinCode}
              </span>
            )}
          </div>
          <h1 className="mt-2 text-2xl font-bold text-[#0F172A]">{cls.name}</h1>
          {cls.description && <p className="mt-1 text-sm text-[#475569]">{cls.description}</p>}
        </div>

        {isTeacher && !isArchived && (
          <Button
            variant="secondary"
            size="sm"
            onClick={async () => {
              const res = await apiFetch<{ joinCode: string }>(`/api/v1/classes/${classId}/join-code/rotate`, { method: 'POST' });
              pushToast({ tone: 'success', title: 'Đã đổi mã lớp mới', description: res.joinCode });
              void qc.invalidateQueries({ queryKey: ['class', classId] });
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Đổi mã lớp
          </Button>
        )}
      </div>

      <nav aria-label="Phân mục lớp học" className="flex flex-wrap gap-2 border-b border-[#E2E8F0] pb-3">
        {tabs.map((t) =>
          t.to ? (
            <Link
              key={t.key}
              to={t.to}
              className="rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-sm font-medium text-[#334155] hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              {t.label}
            </Link>
          ) : (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`rounded-lg px-3.5 py-2 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                activeTab === t.key
                  ? 'bg-[#1D4ED8] text-white'
                  : 'border border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]'
              }`}
            >
              {t.label}
            </button>
          ),
        )}
      </nav>

      {activeTab === 'materials' && <MaterialsTab classId={classId} subjectId={cls.subjectId} isTeacher={isTeacher} readOnly={isArchived} />}
      {activeTab === 'assignments' && <AssignmentsTab classId={classId} subjectId={cls.subjectId} isTeacher={isTeacher} readOnly={isArchived} />}
      {activeTab === 'quizzes' && <QuizzesTab classId={classId} subjectId={cls.subjectId} isTeacher={isTeacher} readOnly={isArchived} />}
      {activeTab === 'members' && <MembersTab classId={classId} isTeacher={isTeacher} readOnly={isArchived} currentUserId={user?.id ?? ''} />}
      {activeTab === 'settings' && isTeacher && <SettingsTab cls={cls} parsedSettings={parsedSettings} />}
    </div>
  );
}

function AssignmentsTab({ classId, subjectId, isTeacher, readOnly }: { classId: string; subjectId: string; isTeacher: boolean; readOnly: boolean }) {
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedAssign, setSelectedAssign] = useState<AssignmentDto | null>(null);
  const [title, setTitle] = useState('');
  const [maxScore, setMaxScore] = useState(10);
  const [dueAt, setDueAt] = useState('');
  const [topicId, setTopicId] = useState('');
  const [subText, setSubText] = useState('');
  const [subFile, setSubFile] = useState<File | null>(null);
  const [gradeMap, setGradeMap] = useState<Record<string, { score: string; feedback: string }>>({});

  const listQuery = useQuery({
    queryKey: ['assignments', classId],
    queryFn: () => apiFetch<AssignmentDto[]>(`/api/v1/classes/${classId}/assignments`),
  });

  const topicsQuery = useQuery({
    queryKey: ['topics', subjectId],
    queryFn: () => apiFetch<TopicDto[]>(`/api/v1/subjects/${subjectId}/topics`),
    enabled: Boolean(subjectId),
  });

  const subsQuery = useQuery({
    queryKey: ['submissions', selectedAssign?.id],
    queryFn: () => apiFetch<SubmissionDto[]>(`/api/v1/assignments/${selectedAssign!.id}/submissions`),
    enabled: Boolean(selectedAssign),
  });

  const createAssignMut = useMutation({
    mutationFn: () =>
      apiFetch<AssignmentDto>(`/api/v1/classes/${classId}/assignments`, {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          maxScore,
          dueAt: dueAt ? new Date(dueAt).toISOString() : null,
          topics: topicId ? [{ topicId, weight: 1.0 }] : [],
        }),
      }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã giao bài tập' });
      setCreateOpen(false);
      setTitle('');
      void qc.invalidateQueries({ queryKey: ['assignments', classId] });
    },
    onError: (e) => pushToast({ tone: 'error', title: 'Lỗi giao bài tập', description: isApiError(e) ? e.message : '' }),
  });

  const submitMut = useMutation({
    mutationFn: async () => {
      if (!selectedAssign) return;
      let attachmentKey: string | null = null;
      let attachmentMime: string | null = null;
      if (subFile) {
        const up = await presignAndUploadFile(classId, 'SUBMISSION', subFile);
        attachmentKey = up.objectKey;
        attachmentMime = up.mimeType;
      }
      return apiFetch(`/api/v1/assignments/${selectedAssign.id}/submissions`, {
        method: 'POST',
        body: JSON.stringify({ textContent: subText.trim() || null, attachmentKey, attachmentMime }),
      });
    },
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã nộp bài tập' });
      setSubText('');
      setSubFile(null);
      void qc.invalidateQueries({ queryKey: ['submissions', selectedAssign?.id] });
    },
    onError: (e) => pushToast({ tone: 'error', title: 'Không thể nộp bài', description: isApiError(e) ? e.message : '' }),
  });

  const gradeMut = useMutation({
    mutationFn: ({ subId, score, feedback }: { subId: string; score: number; feedback: string }) =>
      apiFetch(`/api/v1/submissions/${subId}/grade`, {
        method: 'PUT',
        body: JSON.stringify({ score, feedback }),
      }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã lưu điểm bài nộp' });
      void qc.invalidateQueries({ queryKey: ['submissions', selectedAssign?.id] });
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-[#0F172A]">Bài tập về nhà</h2>
        {isTeacher && !readOnly && (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Giao bài tập
          </Button>
        )}
      </div>

      {listQuery.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : (listQuery.data ?? []).length === 0 ? (
        <EmptyState title="Chưa có bài tập" description="Bài tập được giao sẽ xuất hiện tại đây." />
      ) : (
        <div className="grid gap-3">
          {(listQuery.data ?? []).map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4">
              <div>
                <h3 className="font-semibold text-[#0F172A]">{a.title}</h3>
                <p className="mt-1 text-xs text-[#64748B]">
                  Điểm tối đa: <span className="font-mono-num font-semibold">{a.maxScore}</span> • Hạn nộp: {formatDateTimeVi(a.dueAt)}
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => setSelectedAssign(a)}>
                {isTeacher ? 'Xem & chấm bài' : 'Nộp bài / Lịch sử'}
              </Button>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Giao bài tập mới"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button loading={createAssignMut.isPending} onClick={() => createAssignMut.mutate()}>Giao bài</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input label="Tiêu đề bài tập" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Bài tập tuần 1…" required />
          <Input label="Điểm tối đa" type="number" value={maxScore} onChange={(e) => setMaxScore(Number(e.target.value))} />
          <Input label="Hạn nộp" type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="assign-topic" className="text-sm font-medium text-[#0F172A]">Chủ đề liên quan (weight = 1.00)</label>
            <select
              id="assign-topic"
              value={topicId}
              onChange={(e) => setTopicId(e.target.value)}
              className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm"
            >
              <option value="">Không gắn chủ đề</option>
              {(topicsQuery.data ?? []).map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(selectedAssign)}
        onClose={() => setSelectedAssign(null)}
        title={selectedAssign?.title ?? 'Bài nộp'}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-5">
          {!isTeacher && !readOnly && (
            <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              <Textarea label="Nội dung bài làm" value={subText} onChange={(e) => setSubText(e.target.value)} placeholder="Nhập câu trả lời hoặc ghi chú…" />
              <div>
                <label htmlFor="sub-file" className="block text-sm font-medium text-[#0F172A]">Tệp đính kèm (≤ 20 MB)</label>
                <input id="sub-file" type="file" onChange={(e) => setSubFile(e.target.files?.[0] ?? null)} className="mt-1 text-sm" />
              </div>
              <Button loading={submitMut.isPending} onClick={() => submitMut.mutate()}>Nộp bài</Button>
            </div>
          )}

          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-[#0F172A]">Danh sách phiên bản đã nộp</h3>
            {(subsQuery.data ?? []).length === 0 ? (
              <p className="text-xs text-[#64748B]">Chưa có bài nộp nào.</p>
            ) : (
              (subsQuery.data ?? []).map((s) => {
                const g = gradeMap[s.id] ?? { score: s.score?.toString() ?? '', feedback: s.feedback ?? '' };
                return (
                  <div key={s.id} className="space-y-2 rounded-lg border border-[#E2E8F0] p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge tone="info">Phiên bản v{s.version}</Badge>
                        {s.isLate && <Badge tone="warning">Nộp muộn</Badge>}
                        <Badge tone={s.status === 'GRADED' ? 'success' : 'neutral'}>{formatStatusLabel(s.status)}</Badge>
                      </div>
                      <span className="font-mono-num font-semibold text-[#0F172A]">
                        Điểm: {formatScore(s.score)} / {selectedAssign?.maxScore}
                      </span>
                    </div>
                    {s.textContent && <p className="text-xs text-[#334155]">{s.textContent}</p>}
                    {isTeacher && !readOnly && (
                      <div className="flex flex-wrap items-end gap-2 pt-2">
                        <Input
                          label="Điểm"
                          type="number"
                          step="0.25"
                          value={g.score}
                          onChange={(e) => setGradeMap((m) => ({ ...m, [s.id]: { ...g, score: e.target.value } }))}
                          className="w-24"
                        />
                        <div className="flex-1">
                          <Input
                            label="Nhận xét"
                            value={g.feedback}
                            onChange={(e) => setGradeMap((m) => ({ ...m, [s.id]: { ...g, feedback: e.target.value } }))}
                          />
                        </div>
                        <Button
                          size="sm"
                          loading={gradeMut.isPending}
                          onClick={() => gradeMut.mutate({ subId: s.id, score: Number(g.score), feedback: g.feedback })}
                        >
                          Lưu điểm
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}

function QuizzesTab({ classId, subjectId, isTeacher, readOnly }: { classId: string; subjectId: string; isTeacher: boolean; readOnly: boolean }) {
  const navigate = useNavigate();
  const quizzesQuery = useQuery({
    queryKey: ['quizzes', classId],
    queryFn: () => apiFetch<QuizSummaryDto[]>(`/api/v1/classes/${classId}/quizzes`),
  });
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const items = (quizzesQuery.data ?? []).filter((q) => isTeacher || q.status !== 'DRAFT');

  const startAttempt = async (quizId: string) => {
    try {
      const res = await apiFetch<{ attemptId: string }>(`/api/v1/quizzes/${quizId}/attempts`, { method: 'POST' });
      navigate(`/attempts/${res.attemptId}`, { state: { initialAttempt: res } });
    } catch (e) {
      pushToast({ tone: 'error', title: 'Không thể bắt đầu thi', description: isApiError(e) ? e.message : '' });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-[#0F172A]">Bài kiểm tra</h2>
        {isTeacher && !readOnly && (
          <Link
            to={`/classes/${classId}/quizzes/new?subjectId=${subjectId}`}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#1E40AF]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Tạo đề kiểm tra
          </Link>
        )}
      </div>

      {quizzesQuery.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : items.length === 0 ? (
        <EmptyState title="Chưa có bài kiểm tra" description="Bài kiểm tra của lớp sẽ hiển thị tại đây." />
      ) : (
        <div className="grid gap-3">
          {items.map((q) => (
            <div key={q.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4">
              <div>
                <div className="flex items-center gap-2">
                  <Badge tone={q.status === 'PUBLISHED' ? 'success' : q.status === 'CLOSED' ? 'danger' : 'neutral'}>{formatStatusLabel(q.status)}</Badge>
                  <span className="font-semibold text-[#0F172A]">{q.title}</span>
                </div>
                <p className="mt-1 text-xs text-[#64748B]">
                  Thời lượng: <span className="font-mono-num">{q.durationMinutes}</span> phút • Thang điểm: <span className="font-mono-num">{q.maxScore}</span> • Chế độ: {q.selectionMode === 'MATRIX' ? 'Ma trận ngẫu nhiên' : 'Chọn thủ công'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {isTeacher ? (
                  <>
                    <Link
                      to={`/quizzes/${q.id}/manage?classId=${classId}&subjectId=${subjectId}`}
                      className="inline-flex h-8 items-center rounded-md border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                    >
                      Quản lý / Chấm tự luận
                    </Link>
                    {q.status === 'DRAFT' && !readOnly && (
                      <Button
                        size="sm"
                        onClick={async () => {
                          try {
                            await apiFetch(`/api/v1/quizzes/${q.id}/publish`, { method: 'POST' });
                            pushToast({ tone: 'success', title: 'Đã xuất bản đề thi' });
                            void qc.invalidateQueries({ queryKey: ['quizzes', classId] });
                          } catch (e) {
                            pushToast({ tone: 'error', title: 'Chưa thể xuất bản', description: isApiError(e) ? e.message : '' });
                          }
                        }}
                      >
                        Xuất bản
                      </Button>
                    )}
                  </>
                ) : (
                  <Button size="sm" disabled={q.status !== 'PUBLISHED'} onClick={() => void startAttempt(q.id)}>
                    Bắt đầu làm bài
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function MembersTab({ classId, isTeacher, readOnly, currentUserId }: { classId: string; isTeacher: boolean; readOnly: boolean; currentUserId: string }) {
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['members', classId],
    queryFn: () => apiFetch<MemberDto[]>(`/api/v1/classes/${classId}/members`),
  });

  const actionMut = useMutation({
    mutationFn: ({ memberId, action }: { memberId: string; action: string }) =>
      apiFetch(`/api/v1/classes/${classId}/members/${memberId}`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã cập nhật thành viên' });
      void qc.invalidateQueries({ queryKey: ['members', classId] });
    },
    onError: (e) => pushToast({ tone: 'error', title: 'Lỗi', description: isApiError(e) ? e.message : '' }),
  });

  return (
    <DataTable
      rows={query.data ?? []}
      rowKey={(m) => m.id}
      empty={<EmptyState title="Chưa có thành viên" description="Danh sách thành viên trống." />}
      columns={[
        { key: 'name', header: 'Họ tên', render: (m) => <span className="font-medium">{m.full_name}</span> },
        { key: 'email', header: 'Email', render: (m) => <span className="text-[#475569]">{m.email}</span> },
        { key: 'role', header: 'Vai trò', render: (m) => <Badge tone={m.role === 'TEACHER' ? 'info' : 'neutral'}>{formatRoleLabel(m.role)}</Badge> },
        { key: 'status', header: 'Trạng thái', render: (m) => <Badge tone={m.status === 'ACTIVE' ? 'success' : 'warning'}>{formatStatusLabel(m.status)}</Badge> },
        {
          key: 'act',
          header: 'Thao tác',
          align: 'right',
          render: (m) => {
            if (m.role === 'TEACHER' || readOnly) return null;
            if (isTeacher) {
              return m.status === 'PENDING' ? (
                <div className="flex justify-end gap-2">
                  <Button size="sm" onClick={() => actionMut.mutate({ memberId: m.id, action: 'APPROVE' })}>Duyệt</Button>
                  <Button size="sm" variant="danger" onClick={() => actionMut.mutate({ memberId: m.id, action: 'REJECT' })}>Từ chối</Button>
                </div>
              ) : (
                <Button size="sm" variant="danger" onClick={() => actionMut.mutate({ memberId: m.id, action: 'REMOVE' })}>Xóa khỏi lớp</Button>
              );
            }
            if (m.user_id === currentUserId) {
              return <Button size="sm" variant="secondary" onClick={() => actionMut.mutate({ memberId: m.id, action: 'LEAVE' })}>Rời lớp</Button>;
            }
            return null;
          },
        },
      ]}
    />
  );
}

function SettingsTab({ cls, parsedSettings }: { cls: ClassItemDto; parsedSettings: Record<string, unknown> }) {
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();
  const [name, setName] = useState(cls.name);
  const [desc, setDesc] = useState(cls.description ?? '');
  const [status, setStatus] = useState(cls.status);
  const [requireApproval, setRequireApproval] = useState(Boolean(parsedSettings.require_approval));
  const [allowLate, setAllowLate] = useState(parsedSettings.allow_late !== false);
  const [aiAutoApprove, setAiAutoApprove] = useState(Boolean(parsedSettings.ai_auto_approve));
  const [aiDailyQuota, setAiDailyQuota] = useState(Number(parsedSettings.ai_daily_quota ?? 50));

  const saveMut = useMutation({
    mutationFn: () =>
      apiFetch<ClassItemDto>(`/api/v1/classes/${cls.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          description: desc.trim() || null,
          status,
          settings: {
            ...parsedSettings,
            require_approval: requireApproval,
            allow_late: allowLate,
            ai_auto_approve: aiAutoApprove,
            ai_daily_quota: aiDailyQuota,
          },
          rowVersion: cls.rowVersion,
        }),
      }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã lưu cài đặt lớp' });
      void qc.invalidateQueries({ queryKey: ['class', cls.id] });
    },
    onError: (e) => {
      pushToast({
        tone: 'error',
        title: isApiError(e) && e.errorCode === 'CONCURRENCY_CONFLICT' ? 'Dữ liệu đã thay đổi ở phiên khác' : 'Không thể lưu',
        description: isApiError(e) ? `${e.message} Vui lòng tải lại trang.` : '',
      });
    },
  });

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); saveMut.mutate(); }}
      className="max-w-2xl space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-6"
    >
      <Input label="Tên lớp" value={name} onChange={(e) => setName(e.target.value)} required />
      <Textarea label="Mô tả" value={desc} onChange={(e) => setDesc(e.target.value)} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="cls-status" className="text-sm font-medium text-[#0F172A]">Trạng thái lớp</label>
        <select id="cls-status" value={status} onChange={(e) => setStatus(e.target.value)} className="h-10 rounded-lg border border-[#CBD5E1] px-3 text-sm">
          <option value="ACTIVE">ACTIVE (Đang hoạt động)</option>
          <option value="ARCHIVED">ARCHIVED (Lưu trữ chỉ-đọc)</option>
        </select>
      </div>
      <div className="space-y-2 pt-2 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={requireApproval} onChange={(e) => setRequireApproval(e.target.checked)} />
          Duyệt thủ công khi học sinh nhập mã tham gia lớp
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={allowLate} onChange={(e) => setAllowLate(e.target.checked)} />
          Cho phép nộp bài tập muộn
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={aiAutoApprove} onChange={(e) => setAiAutoApprove(e.target.checked)} />
          Tự động xuất bản lộ trình AI cho học sinh (không cần duyệt DRAFT)
        </label>
      </div>
      <Input label="Hạn mức gọi LLM / ngày" type="number" value={aiDailyQuota} onChange={(e) => setAiDailyQuota(Number(e.target.value))} />
      <Button type="submit" loading={saveMut.isPending}>Lưu cài đặt (rowVersion v{cls.rowVersion})</Button>
    </form>
  );
}
