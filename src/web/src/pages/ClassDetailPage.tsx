import React, { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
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

import type { AssignmentRecordDto } from '../types/assignment';
import {
  getHomeworkProgressDisplay,
  getHomeworkProgressStatus,
} from '../lib/homeworkProgress';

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

function AssignmentsTab({ classId, isTeacher, readOnly }: { classId: string; subjectId: string; isTeacher: boolean; readOnly: boolean }) {
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const listQuery = useQuery({
    queryKey: ['assignments', classId],
    queryFn: () => apiFetch<AssignmentRecordDto[]>(`/api/v1/classes/${classId}/assignments`),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/assignments/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã xóa bài tập' });
      void qc.invalidateQueries({ queryKey: ['assignments', classId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể xóa bài tập',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const items = (listQuery.data ?? []).filter((a) => {
    const isHomework = a.assignmentType ? a.assignmentType === 'HOMEWORK' : (a.questionCount ?? 0) === 0;
    if (!isHomework) return false;
    if (!isTeacher && a.status === 'DRAFT') return false;
    return true;
  });

  // Fallback for older API responses that omit mySubmissionStatus: fetch student's own submissions per assignment
  const fallbackSubQueries = useQueries({
    queries: items.map((a) => ({
      queryKey: ['submissions', a.id],
      queryFn: () => apiFetch<Array<{ id: string; status: string }>>(`/api/v1/assignments/${a.id}/submissions`),
      enabled: !isTeacher && a.mySubmissionStatus === undefined,
    })),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-[#0F172A]">Bài tập về nhà</h2>
          <p className="text-xs text-[#64748B]">Nội dung học tập, tài liệu và nhiệm vụ giáo viên giao cho lớp.</p>
        </div>
        {isTeacher && !readOnly && (
          <Button onClick={() => navigate(`/classes/${classId}/assignments/new`)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Giao bài tập mới
          </Button>
        )}
      </div>

      {listQuery.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : items.length === 0 ? (
        <EmptyState title="Chưa có bài tập" description="Bài tập được giao sẽ xuất hiện tại đây." />
      ) : (
        <div className="grid gap-3">
          {items.map((a, idx) => {
            const subQuery = fallbackSubQueries[idx];
            const needsFallbackFetch = !isTeacher && a.mySubmissionStatus === undefined;
            const isProgressLoading = needsFallbackFetch && subQuery?.isLoading;
            const progressStatus = getHomeworkProgressStatus({
              mySubmissionStatus: a.mySubmissionStatus,
              submissions: subQuery?.data,
            });
            const progressDisplay = getHomeworkProgressDisplay(progressStatus);

            return (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-[#0F172A]">{a.title}</h3>
                    {isTeacher ? (
                      <Badge tone={a.status === 'PUBLISHED' ? 'success' : 'neutral'}>
                        {formatStatusLabel(a.status)}
                      </Badge>
                    ) : isProgressLoading ? (
                      <Skeleton className="h-5 w-20" />
                    ) : subQuery?.isError && a.mySubmissionStatus === undefined ? (
                      <Badge tone="warning">Không tải được trạng thái</Badge>
                    ) : (
                      <Badge tone={progressDisplay.tone}>{progressDisplay.label}</Badge>
                    )}
                  </div>
                  <p className="text-xs text-[#64748B]">
                    Hạn hoàn thành: {formatDateTimeVi(a.dueAt)}
                    {isTeacher && typeof a.submittedStudentCount === 'number' && (
                      <> • Đã nộp / hoàn thành: <span className="font-mono-num font-semibold">{a.submittedStudentCount}</span> HS</>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {isTeacher ? (
                    <>
                      <Button variant="secondary" size="sm" onClick={() => navigate(`/assignments/${a.id}/manage?classId=${classId}`)}>
                        Chỉnh sửa
                      </Button>
                      <Button size="sm" onClick={() => navigate(`/assignments/${a.id}/manage?classId=${classId}&panel=submissions`)}>
                        Xem bài nộp & phản hồi
                      </Button>
                      {!readOnly && (a.submittedStudentCount ?? 0) === 0 && (
                        <Button
                          variant="danger"
                          size="sm"
                          loading={deleteMut.isPending}
                          onClick={() => deleteMut.mutate(a.id)}
                        >
                          Xóa
                        </Button>
                      )}
                    </>
                  ) : (
                    <Button
                      size="sm"
                      disabled={Boolean(isProgressLoading)}
                      onClick={() => navigate(`/assignments/${a.id}/work?classId=${classId}`)}
                    >
                      {isProgressLoading ? 'Đang tải...' : progressDisplay.actionLabel}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function QuizzesTab({ classId, subjectId, isTeacher, readOnly }: { classId: string; subjectId: string; isTeacher: boolean; readOnly: boolean }) {
  const navigate = useNavigate();
  const quizzesQuery = useQuery({
    queryKey: ['quizzes', classId],
    queryFn: () => apiFetch<QuizSummaryDto[]>(`/api/v1/classes/${classId}/quizzes`),
  });
  const examsQuery = useQuery({
    queryKey: ['assignments', classId],
    queryFn: () => apiFetch<AssignmentRecordDto[]>(`/api/v1/classes/${classId}/assignments`),
  });
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const items = (quizzesQuery.data ?? []).filter((q) => isTeacher || q.status !== 'DRAFT');
  const questionExams = (examsQuery.data ?? []).filter((a) => {
    const isExam = a.assignmentType ? a.assignmentType === 'EXAM' : (a.questionCount ?? 0) > 0;
    if (!isExam) return false;
    if (!isTeacher && a.status === 'DRAFT') return false;
    return true;
  });

  const startAttempt = async (quizId: string) => {
    try {
      const res = await apiFetch<{ attemptId: string }>(`/api/v1/quizzes/${quizId}/attempts`, { method: 'POST' });
      navigate(`/attempts/${res.attemptId}`, { state: { initialAttempt: res } });
    } catch (e) {
      pushToast({ tone: 'error', title: 'Không thể bắt đầu thi', description: isApiError(e) ? e.message : '' });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#0F172A]">Bài kiểm tra</h2>
          <p className="text-xs text-[#64748B]">Đề kiểm tra kiến thức, ngân hàng câu hỏi, chấm điểm và theo dõi kết quả.</p>
        </div>
        {isTeacher && !readOnly && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => navigate(`/classes/${classId}/exams/new`)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Soạn đề kiểm tra (4 bước)
            </Button>
            <Link
              to={`/classes/${classId}/quizzes/new?subjectId=${subjectId}`}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 text-sm font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Đề thi chống gian lận
            </Link>
          </div>
        )}
      </div>

      {/* Question-based Exams (4-step builder) */}
      {questionExams.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-[#334155]">Đề kiểm tra tổng hợp ({questionExams.length})</h3>
          <div className="grid gap-3">
            {questionExams.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={a.status === 'PUBLISHED' ? 'success' : 'neutral'}>
                      {formatStatusLabel(a.status)}
                    </Badge>
                    <span className="font-semibold text-[#0F172A]">{a.title}</span>
                    {!isTeacher &&
                      (a.mySubmissionStatus === 'SUBMITTED' ||
                        a.mySubmissionStatus === 'LATE' ||
                        a.mySubmissionStatus === 'GRADED') && (
                        <Badge tone="success">Đã hoàn thành</Badge>
                      )}
                  </div>
                  <p className="text-xs text-[#64748B]">
                    Số câu hỏi: <span className="font-mono-num font-semibold">{a.questionCount}</span> • Tổng điểm: <span className="font-mono-num font-semibold">{a.maxScore}</span> • Hạn nộp: {formatDateTimeVi(a.dueAt)}
                    {isTeacher && typeof a.submittedStudentCount === 'number' && (
                      <> • Đã nộp: <span className="font-mono-num font-semibold">{a.submittedStudentCount}</span> HS</>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {isTeacher ? (
                    <>
                      <Button variant="secondary" size="sm" onClick={() => navigate(`/exams/${a.id}/manage`)}>
                        Chỉnh sửa
                      </Button>
                      <Button size="sm" onClick={() => navigate(`/exams/${a.id}/manage?panel=grading`)}>
                        Xem kết quả & chấm bài
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" onClick={() => navigate(`/exams/${a.id}/work`)}>
                      {a.mySubmissionStatus === 'SUBMITTED' ||
                      a.mySubmissionStatus === 'LATE' ||
                      a.mySubmissionStatus === 'GRADED'
                        ? 'Đã hoàn thành'
                        : 'Làm bài'}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {quizzesQuery.isLoading && examsQuery.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : items.length === 0 && questionExams.length === 0 ? (
        <EmptyState title="Chưa có bài kiểm tra" description="Bài kiểm tra của lớp sẽ hiển thị tại đây." />
      ) : items.length > 0 ? (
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
      ) : null}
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

export function SettingsTab({ cls, parsedSettings }: { cls: ClassItemDto; parsedSettings: Record<string, unknown> }) {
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
          requireApproval,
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
      void qc.invalidateQueries({ queryKey: ['classes', 'mine'] });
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
          Duyệt thành viên thủ công
        </label>
        <Badge tone={requireApproval ? 'info' : 'success'}>
          {requireApproval ? 'Đang bật duyệt thủ công' : 'Vào thẳng bằng mã lớp'}
        </Badge>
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
