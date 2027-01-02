import { SubjectMark, subjectKind } from '../components/class/SubjectMark';
import { ClassBrief } from '../components/class/ClassBrief';
import { QueryError } from '../components/ui/QueryError';
import { ExamRules, type Supervision } from '../components/exam/Supervision';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Copy,
  FileText,
  Lock,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { apiFetch, isApiError, type Schemas } from '../lib/api-client';
import { formatRoleLabel, formatStatusLabel } from '../lib/displayLabels';
import { formatDateTimeVi, formatScore } from '../lib/pkce';
import { formatVietnamDateTime, vietnamInputToIso } from '../lib/vietnamTime';
import { presignAndUploadFile } from '../lib/upload';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { ClassStatusDialog } from '../components/class/ClassStatusDialog';
import type { ClassItemDto } from '../components/layout/AppShell';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../components/ui/Primitives';
import { DataTable } from '../components/ui/DataTable';
import { ConfirmDialog, Modal } from '../components/ui/Modal';
import { ChangeClassCodeModal } from '../components/class/ChangeClassCodeModal';
import { QuizPasswordModal } from '../components/exam/QuizPasswordModal';
import { CloneQuizModal } from '../components/exam/CloneQuizModal';
import { MaterialsTab } from '../components/class/MaterialsTab';

import type { AssignmentRecordDto } from '../types/assignment';
import {
  getHomeworkProgressDisplay,
  getHomeworkProgressStatus,
  isHomeworkGraded,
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

interface QuizSummaryDto extends Supervision {
  hasSupervision: boolean;
  hasPassword?: boolean;
  openAt?: string | null;
  closeAt?: string | null;
  id: string;
  title: string;
  status: string;
  durationMinutes: number;
  maxScore: number;
  maxAttempts: number;
  maxViolations: number;
  autoSubmitOnLimit: boolean;
  showResultPolicy: 'NEVER' | 'AFTER_CLOSE' | 'IMMEDIATE';
  selectionMode: string;
  rowVersion: number;
  latestAttempt?: { id: string; attemptNumber: number; submittedAt: string } | null;
  activeAttemptId?: string | null;
}

function ClassTabIndicator({ activeTab }: { activeTab: string }) {
  const indicator = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const line = indicator.current;
    const nav = line?.parentElement;
    if (!line || !nav) return;
    const current = nav.querySelector<HTMLElement>('[aria-current="page"]');
    line.hidden = !current;
    if (!current) return;

    // Tabs wrap on narrow screens. Measure both axes after layout and font changes.
    let position = '';
    const align = (slide = false) => {
      const y = current.offsetTop + current.offsetHeight - line.offsetHeight;
      const next = `translate(${current.offsetLeft}px, ${y}px) scaleX(${current.offsetWidth})`;
      if (next === position) return;
      // Initial placement and reflow are instant. Only a tab change should slide.
      line.classList.toggle('slide', slide);
      position = next;
      line.style.transform = next;
    };
    align(Boolean(line.style.transform));
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => align());
    observer.observe(nav);
    nav.querySelectorAll('button, a').forEach(tab => observer.observe(tab));
    return () => observer.disconnect();
  }, [activeTab]);

  return <span ref={indicator} className="class-tab-line" aria-hidden="true" />;
}

interface ClassDetails extends ClassItemDto {
  materialCount?: number;
  homeworkCount?: number;
  pendingStudentCount?: number;
}

export function ClassDetailPage() {
  const { classId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') || 'materials';
  const user = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const isAdmin = user?.sysRole === 'ADMIN';
  const rawFrom = (location.state as { from?: unknown } | null)?.from;
  const isValidClassesFrom =
    typeof rawFrom === 'string' &&
    (rawFrom === '/classes' || rawFrom.startsWith('/classes?') || rawFrom.startsWith('/classes/')) &&
    !rawFrom.startsWith(`/classes/${classId}`);
  const backTarget = isValidClassesFrom ? rawFrom : '/classes';
  const backLabel = isAdmin ? 'Quay lại Tất cả lớp học' : 'Quay lại danh sách lớp';

  const classQuery = useQuery({
    queryKey: ['class', classId],
    queryFn: () => apiFetch<ClassDetails>(`/api/v1/classes/${classId}`),
    enabled: Boolean(classId),
  });

  const [statusOpen, setStatusOpen] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);

  const cls = classQuery.data;
  const isOwnerTeacher = (user?.sysRole === 'TEACHER' || user?.sysRole === 'ADMIN') && cls?.ownerTeacherId === user.id;
  const canManageClass = isOwnerTeacher || isAdmin;
  const isAdminViewingForeignClass = isAdmin && !isOwnerTeacher;
  const isTeacher = canManageClass;
  const subjects = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ id: string; code: string; name: string }[]>('/api/v1/subjects'),
    enabled: Boolean(cls),
  });
  const subjectList = Array.isArray(subjects.data) ? subjects.data : [];
  const subject = subjectList.find(item => item.id === cls?.subjectId);
  const resolvedSubjectName = subject?.name ?? cls?.subjectName ?? undefined;
  const resolvedSubjectCode = subject?.code ?? cls?.subjectCode ?? undefined;
  const isArchived = cls?.status === 'ARCHIVED';

  const setTab = (t: string) => setSearchParams({ tab: t });

  if (classQuery.isError) return <QueryError query={classQuery} label="lớp học" />;
  if (classQuery.isLoading) {
    return <Skeleton className={user?.sysRole === 'TEACHER' ? 'h-64 w-full animate-none' : 'h-64 w-full'} />;
  }

  if (!cls) {
    return (
      <EmptyState
        title="Không tìm thấy lớp học"
        description="Lớp học không tồn tại hoặc bạn không có quyền truy cập."
        action={<Button onClick={() => navigate(backTarget)}>{backLabel}</Button>}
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
      to: '/classes/' + classId + (isTeacher ? '/learning-paths' : '/my-learning-path'),
    },
    isTeacher
      ? { key: 'dashboard', label: 'Phân tích lớp', to: '/classes/' + classId + '/dashboard' }
      : { key: 'progress', label: 'Tiến độ của tôi', to: '/classes/' + classId + '/my-progress' },
    ...(isTeacher ? [{ key: 'questions', label: 'Ngân hàng câu hỏi', to: '/question-bank?classId=' + classId }] : []),
    ...(canManageClass ? [{ key: 'settings', label: 'Cài đặt lớp' }] : []),
  ];

  return (
    <div className={canManageClass ? "lesson-page teacher-room" : "mx-auto max-w-6xl space-y-4"} data-subject={subjectKind(resolvedSubjectCode)}>
      <div className={canManageClass ? "space-y-3" : "space-y-3"}>
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => navigate(backTarget)}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-indigo-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-slate-300 dark:hover:bg-[#1D2738] dark:hover:text-indigo-300"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{backLabel}</span>
          </button>
        </div>

        <div className={canManageClass ? "class-cover" : "page-heading flex flex-wrap items-start justify-between gap-4"}>
          {canManageClass && <SubjectMark code={resolvedSubjectCode}/>}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {canManageClass ? (
                <span className="lesson-kicker">
                  {resolvedSubjectName ?? 'Lớp học'} · {isAdminViewingForeignClass ? 'Quản trị viên' : 'Giáo viên'} · {isArchived ? (isAdmin ? 'Đã lưu trữ' : 'Đã lưu trữ · Chỉ xem') : 'Đang hoạt động'}
                </span>
              ) : (
                <>
                  <Badge tone="neutral">Học sinh</Badge>
                  <Badge tone={isArchived ? 'neutral' : 'success'}>{isArchived ? 'Đã lưu trữ · Chỉ xem' : 'Đang hoạt động'}</Badge>
                </>
              )}
            </div>
            <h1 className="mt-2 break-words text-2xl font-bold text-[#0F172A] dark:text-slate-100">{cls.name}</h1>
            {isAdminViewingForeignClass && (cls.ownerTeacherName || cls.ownerTeacherEmail) && (
              <p className="mt-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                Giáo viên phụ trách: {cls.ownerTeacherName ?? cls.ownerTeacherEmail}
              </p>
            )}
            {cls.description && <p className="mt-1 text-sm text-[#475569]">{cls.description}</p>}
          </div>

          {canManageClass && (
            <div className="class-code">
              <span className={isArchived ? 'line-through' : ''} translate="no">Mã: {cls.joinCode}</span>
              {isArchived && <Badge tone="warning">Mã đã hết hạn (Lớp đã lưu trữ)</Badge>}
              {isArchived ? (
                <>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled
                      title="Khôi phục lớp để kích hoạt lại mã lớp"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Đổi mã lớp
                    </Button>
                  </div>
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Khôi phục lớp để kích hoạt lại mã lớp
                  </p>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setRotateOpen(true)}>
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Đổi mã lớp
                    </Button>
                  </div>
                  <ChangeClassCodeModal
                    open={rotateOpen}
                    classId={cls.id}
                    className={cls.name}
                    currentCode={cls.joinCode}
                    onClose={() => setRotateOpen(false)}
                    onRotated={(code) => {
                      qc.setQueryData<ClassItemDto>(['class', classId], previous => previous && {
                        ...previous,
                        rowVersion: code.rowVersion ?? previous.rowVersion,
                        joinCode: code.joinCode,
                        joinCodeExpiresAt: code.joinCodeExpiresAt ?? null,
                      });
                      void qc.invalidateQueries({ queryKey: ['class', classId] });
                      void qc.invalidateQueries({ queryKey: ['classes'] });
                    }}
                  />
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {isAdmin && (
        <section aria-label="Quản trị lớp học" className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {[
              cls.studentCount != null && cls.studentCount + ' học sinh',
              !!cls.pendingStudentCount && cls.pendingStudentCount + ' chờ duyệt',
              cls.materialCount != null && cls.materialCount + ' học liệu',
              cls.homeworkCount != null && cls.homeworkCount + ' bài tập',
            ].filter(Boolean).join(' · ')}
          </p>
          <div className="flex flex-wrap gap-2">
            {activeTab !== 'members' && (
              <Button size="sm" variant="secondary" onClick={() => setTab('members')}>Quản lý thành viên</Button>
            )}
            {activeTab !== 'settings' && (
              <Button size="sm" variant="primary" onClick={() => setTab('settings')}>Chỉnh sửa lớp</Button>
            )}
            <Button size="sm" variant={isArchived ? 'primary' : 'danger'} onClick={() => setStatusOpen(true)}>
              {isArchived ? 'Khôi phục lớp' : 'Lưu trữ lớp'}
            </Button>
          </div>
          {statusOpen && <ClassStatusDialog cls={cls} onClose={() => setStatusOpen(false)} />}
        </section>
      )}

      <nav aria-label="Phân mục lớp học" className={canManageClass ? "class-tabs" : "flex flex-wrap gap-2 border-b border-[#E2E8F0] pb-3"}>
        {canManageClass && <ClassTabIndicator activeTab={activeTab} />}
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
              aria-current={activeTab === t.key ? "page" : undefined}
              onClick={() => setTab(t.key)}
              className={`rounded-lg px-3.5 py-2 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                canManageClass ? '' : activeTab === t.key
                  ? 'bg-[#1D4ED8] text-white'
                  : 'border border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]'
              }`}
            >
              {t.label}
            </button>
          ),
        )}
      </nav>

      {activeTab === 'materials' && <div className={isTeacher && !isArchived ? 'class-desk' : undefined}>
        {isTeacher && !isArchived && <ClassBrief classId={classId} />}
        <MaterialsTab materialId={searchParams.get('materialId')} classId={classId} subjectId={cls.subjectId} isTeacher={isTeacher} readOnly={isArchived} />
      </div>}
      {activeTab === 'assignments' && <AssignmentsTab classId={classId} subjectId={cls.subjectId} isTeacher={isTeacher} readOnly={isArchived} />}
      {activeTab === 'quizzes' && (
        <QuizzesTab classId={classId} subjectId={cls.subjectId} isTeacher={isTeacher} readOnly={isArchived} />
      )}
      {activeTab === 'members' && <MembersTab className={cls.name} classId={classId} isTeacher={canManageClass} readOnly={isArchived} currentUserId={user?.id ?? ''} />}
      {activeTab === 'settings' && canManageClass && (
        <SettingsTab
          key={cls.id}
          adminManaged={isAdmin}
          cls={cls}
          parsedSettings={parsedSettings}
          subjectName={resolvedSubjectName}
        />
      )}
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

  const [deleting, setDeleting] = useState<AssignmentRecordDto | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createKind, setCreateKind] = useState<'FILE_SUBMISSION' | 'QUIZ_HOMEWORK'>('FILE_SUBMISSION');
  const [qhTitle, setQhTitle] = useState('');
  const [qhDescription, setQhDescription] = useState('');
  const [qhDueAt, setQhDueAt] = useState('');
  const [qhMaxScore, setQhMaxScore] = useState(10);
  const [qhLimitedAttempts, setQhLimitedAttempts] = useState(false);
  const [qhMaxAttempts, setQhMaxAttempts] = useState(1);
  const [qhLimitedDuration, setQhLimitedDuration] = useState(false);
  const [qhDurationMinutes, setQhDurationMinutes] = useState(30);
  const [qhShowAnswers, setQhShowAnswers] = useState(true);
  const [qhError, setQhError] = useState<string | null>(null);

  const resetCreateModal = () => {
    setCreateKind('FILE_SUBMISSION');
    setQhTitle('');
    setQhDescription('');
    setQhDueAt('');
    setQhMaxScore(10);
    setQhLimitedAttempts(false);
    setQhMaxAttempts(1);
    setQhLimitedDuration(false);
    setQhDurationMinutes(30);
    setQhShowAnswers(true);
    setQhError(null);
  };

  const createQuizHomeworkMut = useMutation({
    mutationFn: async () => {
      if (!qhTitle.trim()) throw new Error('Vui lòng nhập tiêu đề bài tập.');
      if (qhMaxScore <= 0) throw new Error('Thang điểm phải lớn hơn 0.');
      if (qhLimitedAttempts && qhMaxAttempts < 1) throw new Error('Số lượt làm phải từ 1 trở lên.');
      if (qhLimitedDuration && qhDurationMinutes < 1) throw new Error('Thời gian làm phải từ 1 phút trở lên.');
      return apiFetch<{ id: string; linkedQuizId?: string | null }>(`/api/v1/classes/${classId}/assignments`, {
        method: 'POST',
        body: JSON.stringify({
          title: qhTitle.trim(),
          description: qhDescription.trim() || null,
          instructions: qhDescription.trim() || null,
          assignmentType: 'QUIZ_HOMEWORK',
          status: 'DRAFT',
          maxScore: Number(qhMaxScore),
          dueAt: qhDueAt ? vietnamInputToIso(qhDueAt) : null,
          maxAttempts: qhLimitedAttempts ? Number(qhMaxAttempts) : null,
          durationMinutes: qhLimitedDuration ? Number(qhDurationMinutes) : null,
          showAnswersAfterSubmit: qhShowAnswers,
        }),
      });
    },
    onSuccess: (created) => {
      setCreateOpen(false);
      resetCreateModal();
      void qc.invalidateQueries({ queryKey: ['assignments', classId] });
      pushToast({ tone: 'success', title: 'Đã tạo nháp bài tập trắc nghiệm' });
      if (created.linkedQuizId) {
        navigate(`/quizzes/${created.linkedQuizId}/manage?classId=${classId}&assignmentId=${created.id}`);
      } else {
        navigate(`/assignments/${created.id}/manage?classId=${classId}`);
      }
    },
    onError: (e) => {
      const msg = isApiError(e) ? e.message : e instanceof Error ? e.message : 'Không thể tạo bài tập.';
      setQhError(msg);
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/assignments/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleting(null);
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
    const rawType = (a.assignmentType ?? 'HOMEWORK').toUpperCase();
    const isHomework = rawType === 'HOMEWORK' || rawType === 'FILE_SUBMISSION' || rawType === 'QUIZ_HOMEWORK';
    if (!isHomework) return false;
    if (!isTeacher && a.status === 'DRAFT') return false;
    return true;
  });

  // Fallback for older API responses that omit mySubmissionStatus: fetch student's own submissions per assignment
  const fallbackSubQueries = useQueries({
    queries: items.map((a) => ({
      queryKey: ['submissions', a.id],
      queryFn: () =>
        apiFetch<
          Array<{
            id: string;
            status: string;
            score?: number | null;
            scanStatus?: string;
            needsManualGrading?: boolean;
          }>
        >(`/api/v1/assignments/${a.id}/submissions`),
      enabled: !isTeacher && a.assignmentType !== 'QUIZ_HOMEWORK' && a.mySubmissionStatus === undefined,
    })),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-[#0F172A] dark:text-slate-100">Bài tập về nhà</h2>
          <p className="text-xs text-[#64748B] dark:text-slate-400">Nội dung học tập, tài liệu, bài nộp tệp và bộ câu hỏi trắc nghiệm cho lớp.</p>
        </div>
        {isTeacher && !readOnly && (
          <Button
            onClick={() => {
              resetCreateModal();
              setCreateOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Giao bài tập mới
          </Button>
        )}
      </div>

      <Modal
        open={createOpen && !readOnly}
        onClose={() => {
          if (!createQuizHomeworkMut.isPending) setCreateOpen(false);
        }}
        title="Giao bài tập mới"
        maxWidth="max-w-2xl"
        footer={
          <div className="flex w-full items-center justify-end gap-2">
            <Button variant="secondary" disabled={createQuizHomeworkMut.isPending} onClick={() => setCreateOpen(false)}>
              Hủy
            </Button>
            {createKind === 'FILE_SUBMISSION' ? (
              <Button
                variant="primary"
                onClick={() => {
                  setCreateOpen(false);
                  navigate(`/classes/${classId}/assignments/new`);
                }}
              >
                Tiếp tục soạn bài tập
              </Button>
            ) : (
              <Button
                variant="primary"
                loading={createQuizHomeworkMut.isPending}
                onClick={() => {
                  setQhError(null);
                  createQuizHomeworkMut.mutate();
                }}
              >
                Tạo nháp &amp; Soạn câu hỏi
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-5">
          <div className="space-y-2">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Chọn loại bài tập</p>
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Loại bài tập">
              <label
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
                  createKind === 'FILE_SUBMISSION'
                    ? 'border-indigo-500 bg-indigo-50/70 dark:border-indigo-500/70 dark:bg-[#1D2738]'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-[#282E36] dark:bg-[#131A24] dark:hover:bg-[#192231]'
                }`}
              >
                <input
                  type="radio"
                  name="assignment-create-kind"
                  value="FILE_SUBMISSION"
                  checked={createKind === 'FILE_SUBMISSION'}
                  onChange={() => setCreateKind('FILE_SUBMISSION')}
                  className="mt-1 h-4 w-4 accent-indigo-600"
                />
                <div className="space-y-1">
                  <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Bài tập nộp tệp / tự luận
                  </span>
                  <span className="block text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    Giao yêu cầu, đính kèm tài liệu để học sinh nộp bài dạng tệp hoặc văn bản.
                  </span>
                </div>
              </label>

              <label
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
                  createKind === 'QUIZ_HOMEWORK'
                    ? 'border-indigo-500 bg-indigo-50/70 dark:border-indigo-500/70 dark:bg-[#1D2738]'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-[#282E36] dark:bg-[#131A24] dark:hover:bg-[#192231]'
                }`}
              >
                <input
                  type="radio"
                  name="assignment-create-kind"
                  value="QUIZ_HOMEWORK"
                  checked={createKind === 'QUIZ_HOMEWORK'}
                  onChange={() => setCreateKind('QUIZ_HOMEWORK')}
                  className="mt-1 h-4 w-4 accent-indigo-600"
                />
                <div className="space-y-1">
                  <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Bài tập trắc nghiệm / câu hỏi
                  </span>
                  <span className="block text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    Soạn bộ câu hỏi từ ngân hàng lớp hoặc nhập DOCX/PDF, chấm điểm tự động và cập nhật lộ trình AI.
                  </span>
                </div>
              </label>
            </div>
          </div>

          {createKind === 'QUIZ_HOMEWORK' && (
            <div className="space-y-4 border-t border-slate-200/80 pt-4 dark:border-[#242B35]">
              {qhError && (
                <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700 dark:border-rose-700/60 dark:bg-rose-950/40 dark:text-rose-200">
                  {qhError}
                </p>
              )}

              <Input
                label="Tiêu đề bài tập"
                required
                value={qhTitle}
                onChange={(e) => setQhTitle(e.target.value)}
                placeholder="Ví dụ: Bài tập về nhà Chương 1…"
              />

              <Textarea
                label="Hướng dẫn làm bài (tùy chọn)"
                rows={2}
                value={qhDescription}
                onChange={(e) => setQhDescription(e.target.value)}
                placeholder="Ghi chú phạm vi ôn tập hoặc lưu ý cho học sinh…"
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <Input
                  label="Hạn nộp (tùy chọn)"
                  type="datetime-local"
                  value={qhDueAt}
                  onChange={(e) => setQhDueAt(e.target.value)}
                />
                <Input
                  label="Thang điểm tối đa"
                  type="number"
                  step="0.5"
                  min={1}
                  value={qhMaxScore}
                  onChange={(e) => setQhMaxScore(Number(e.target.value))}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-[#282E36] dark:bg-[#151C27]">
                  <label className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Số lượt làm
                  </label>
                  <select
                    aria-label="Chế độ số lượt làm"
                    value={qhLimitedAttempts ? 'LIMITED' : 'UNLIMITED'}
                    onChange={(e) => setQhLimitedAttempts(e.target.value === 'LIMITED')}
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 dark:border-[#282E36] dark:bg-[#131A24] dark:text-slate-100"
                  >
                    <option value="UNLIMITED">Không giới hạn lượt làm</option>
                    <option value="LIMITED">Giới hạn số lượt cụ thể</option>
                  </select>
                  {qhLimitedAttempts && (
                    <Input
                      label="Số lượt tối đa"
                      type="number"
                      min={1}
                      value={qhMaxAttempts}
                      onChange={(e) => setQhMaxAttempts(Number(e.target.value))}
                    />
                  )}
                </div>

                <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-[#282E36] dark:bg-[#151C27]">
                  <label className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Thời gian làm bài
                  </label>
                  <select
                    aria-label="Chế độ thời gian làm bài"
                    value={qhLimitedDuration ? 'LIMITED' : 'UNLIMITED'}
                    onChange={(e) => setQhLimitedDuration(e.target.value === 'LIMITED')}
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 dark:border-[#282E36] dark:bg-[#131A24] dark:text-slate-100"
                  >
                    <option value="UNLIMITED">Không giới hạn (không đếm ngược)</option>
                    <option value="LIMITED">Giới hạn thời gian (phút)</option>
                  </select>
                  {qhLimitedDuration && (
                    <Input
                      label="Thời lượng (phút)"
                      type="number"
                      min={1}
                      value={qhDurationMinutes}
                      onChange={(e) => setQhDurationMinutes(Number(e.target.value))}
                    />
                  )}
                </div>
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 text-sm text-slate-900 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={qhShowAnswers}
                  onChange={(e) => setQhShowAnswers(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded accent-indigo-600"
                />
                <span>
                  <strong className="block text-xs font-semibold">Hiện đáp án &amp; giải thích sau khi nộp</strong>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Học sinh tự xem lại đáp án đúng và lời giải thích ngay sau khi nộp bài.
                  </span>
                </span>
              </label>
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog open={!!deleting && !readOnly} title="Xóa bài tập?" danger confirmLabel="Xóa bài tập"
        description={<>Bài tập “{deleting?.title}” sẽ biến mất khỏi lớp. Học sinh sẽ không thể tiếp tục nộp bài.</>}
        loading={deleteMut.isPending} onClose={() => setDeleting(null)}
        onConfirm={() => deleting && deleteMut.mutate(deleting.id)} />
      {listQuery.isError ? <QueryError query={listQuery} label="bài tập" /> : listQuery.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : items.length === 0 ? (
        <EmptyState title="Chưa có bài tập" description="Bài tập được giao sẽ xuất hiện tại đây." />
      ) : (
        <div className="grid gap-3">
          {items.map((a, idx) => {
            const isQuizHomework = (a.assignmentType ?? '').toUpperCase() === 'QUIZ_HOMEWORK';
            const subQuery = fallbackSubQueries[idx];
            const needsFallbackFetch = !isTeacher && !isQuizHomework && a.mySubmissionStatus === undefined;
            const isProgressLoading = needsFallbackFetch && subQuery?.isLoading;
            const progressStatus = getHomeworkProgressStatus({
              mySubmissionStatus: a.mySubmissionStatus,
              submissions: subQuery?.data,
            });
            const graded = isHomeworkGraded({
              mySubmissionStatus: a.mySubmissionStatus,
              submissions: subQuery?.data,
            });
            const progressDisplay = getHomeworkProgressDisplay(progressStatus, graded);
            const displayScore =
              a.mySubmissionScore !== undefined
                ? a.mySubmissionScore
                : (subQuery?.data?.find((s) => s.scanStatus !== 'REJECTED')?.score ?? null);
            const openDetailUrl = isQuizHomework
              ? (isTeacher && a.linkedQuizId
                  ? `/quizzes/${a.linkedQuizId}/manage?classId=${classId}&assignmentId=${a.id}`
                  : `/assignments/${a.id}/work?classId=${classId}`)
              : (isTeacher
                  ? `/assignments/${a.id}/manage?classId=${classId}`
                  : `/assignments/${a.id}/work?classId=${classId}`);

            return (
              <div
                key={a.id}
                role="button"
                tabIndex={0}
                onClick={() => openDetailUrl && navigate(openDetailUrl)}
                onKeyDown={(e) => {
                  if (openDetailUrl && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    navigate(openDetailUrl);
                  }
                }}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 dark:border-[#242B35] dark:bg-[#131A24] ${openDetailUrl ? 'cursor-pointer transition hover:border-indigo-300 hover:shadow-xs dark:hover:border-indigo-500/40' : ''}`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-[#0F172A] dark:text-slate-100">{a.title}</h3>
                    {isQuizHomework ? (
                      <Badge tone="info">Trắc nghiệm · {a.questionCount ?? 0} câu</Badge>
                    ) : (
                      <Badge tone="neutral">Nộp tệp</Badge>
                    )}
                    {isTeacher ? (
                      <Badge tone={a.status === 'PUBLISHED' ? 'success' : 'neutral'}>
                        {formatStatusLabel(a.status)}
                      </Badge>
                    ) : isQuizHomework ? (
                      a.myActiveAttemptId ? (
                        <Badge tone="warning">Đang làm dở</Badge>
                      ) : (a.myAttemptCount ?? 0) > 0 ? (
                        <Badge tone="success">
                          Đã làm {a.myAttemptCount} lượt
                          {a.myBestScore !== null && a.myBestScore !== undefined
                            ? ` · Cao nhất ${formatScore(a.myBestScore)}/${formatScore(a.maxScore)}`
                            : ''}
                        </Badge>
                      ) : (
                        <Badge tone="neutral">Chưa làm</Badge>
                      )
                    ) : isProgressLoading ? (
                      <Skeleton className="h-5 w-20" />
                    ) : subQuery?.isError && a.mySubmissionStatus === undefined ? (
                      <QueryError query={subQuery} label="trạng thái bài nộp" />
                    ) : (
                      a.mySubmissionStatus === 'REJECTED' ? <Badge tone="danger">Tệp bị từ chối · Cần nộp lại</Badge>
                        : <Badge tone={progressDisplay.tone}>{progressDisplay.label}</Badge>
                    )}
                    {!isTeacher && displayScore != null && (
                      <Badge tone="info">
                        <span className="font-mono-num">
                          Điểm: {formatScore(displayScore)}/{formatScore(a.maxScore)}
                        </span>
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-slate-400">
                    Hạn hoàn thành: {a.dueAt ? formatDateTimeVi(a.dueAt) : 'Không giới hạn'}
                    {isQuizHomework && (
                      <>
                        {' • '}
                        {a.durationMinutes ? `${a.durationMinutes} phút` : 'Không giới hạn giờ'}
                        {' • '}
                        {a.maxAttempts ? `${a.maxAttempts} lượt` : 'Không giới hạn lượt'}
                      </>
                    )}
                    {isTeacher && typeof a.submittedStudentCount === 'number' && (
                      <> • Đã nộp / hoàn thành: <span className="font-mono-num font-semibold">{a.submittedStudentCount}</span> HS</>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                  {isTeacher ? (
                    isQuizHomework ? (
                      <>
                        <Button
                          disabled={readOnly}
                          variant="secondary"
                          size="sm"
                          onClick={() => navigate(openDetailUrl)}
                        >
                          {a.status === 'PUBLISHED' ? 'Xem chi tiết' : 'Soạn câu hỏi'}
                        </Button>
                        {!readOnly && (a.submittedStudentCount ?? 0) === 0 && (
                          <Button
                            variant="danger"
                            size="sm"
                            loading={deleteMut.isPending}
                            onClick={() => setDeleting(a)}
                          >
                            Xóa
                          </Button>
                        )}
                      </>
                    ) : (
                      <>
                        <Button disabled={readOnly} variant="secondary" size="sm" onClick={() => navigate(`/assignments/${a.id}/manage?classId=${classId}`)}>
                          {a.status === 'PUBLISHED' ? 'Xem chi tiết' : 'Chỉnh sửa'}
                        </Button>
                        <Button disabled={readOnly} size="sm" onClick={() => navigate(`/assignments/${a.id}/manage?classId=${classId}&panel=submissions`)}>
                          Xem bài nộp & phản hồi
                        </Button>
                        {!readOnly && (a.submittedStudentCount ?? 0) === 0 && (
                          <Button
                            variant="danger"
                            size="sm"
                            loading={deleteMut.isPending}
                            onClick={() => setDeleting(a)}
                          >
                            Xóa
                          </Button>
                        )}
                      </>
                    )
                  ) : isQuizHomework ? (
                    <Button
                      size="sm"
                      disabled={readOnly && (a.myAttemptCount ?? 0) === 0}
                      onClick={() => navigate(openDetailUrl)}
                    >
                      {a.myActiveAttemptId
                        ? 'Tiếp tục làm bài'
                        : (a.myAttemptCount ?? 0) > 0
                          ? 'Xem chi tiết & Làm lại'
                          : 'Bắt đầu làm bài'}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      disabled={Boolean(isProgressLoading) || (readOnly && progressStatus !== 'DA_LAM')}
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
    const isExam = a.assignmentType === 'EXAM';
    if (!isExam) return false;
    if (!isTeacher && a.status === 'DRAFT') return false;
    return true;
  });

  const [rules, setRules] = useState<QuizSummaryDto | null>(null);
  const [starting, setStarting] = useState(false);
  const [passwordQuiz, setPasswordQuiz] = useState<QuizSummaryDto | null>(null);
  const [cloneQuizTarget, setCloneQuizTarget] = useState<QuizSummaryDto | null>(null);
  const [pendingAction, setPendingAction] = useState<'detail' | 'start'>('detail');
  if (quizzesQuery.isError) return <QueryError query={quizzesQuery} label="đề kiểm tra" />;
  if (examsQuery.isError) return <QueryError query={examsQuery} label="đề kiểm tra tổng hợp" />;

  const handleStudentQuizAccess = async (q: QuizSummaryDto, action: 'detail' | 'start' = 'detail') => {
    if (action === 'start' && q.activeAttemptId) {
      navigate(`/attempts/${q.activeAttemptId}`);
      return;
    }

    if (q.hasPassword) {
      const now = Date.now();
      const openAtMs = q.openAt ? new Date(q.openAt).getTime() : null;
      if (openAtMs === null || now < openAtMs) {
        pushToast({
          tone: 'warning',
          title: 'Đề thi chưa đến giờ mở',
          description: q.openAt
            ? `Đề thi này có mật khẩu bảo vệ và chỉ mở xem từ ${formatVietnamDateTime(q.openAt)}.`
            : 'Đề thi có mật khẩu bảo vệ và chưa được mở.',
        });
        return;
      }

      try {
        await apiFetch(`/api/v1/quizzes/${q.id}`);
      } catch (err) {
        if (isApiError(err) && err.errorCode === 'QUIZ_LOCKED_BEFORE_OPEN_TIME') {
          const lockTime = err.openAt ?? q.openAt;
          pushToast({
            tone: 'warning',
            title: 'Đề thi chưa đến giờ mở',
            description: lockTime
              ? `Đề thi này có mật khẩu bảo vệ và chỉ mở xem từ ${formatVietnamDateTime(lockTime)}.`
              : err.message,
          });
          return;
        }
        if (isApiError(err) && err.errorCode === 'QUIZ_PASSWORD_REQUIRED') {
          setPendingAction(action);
          setPasswordQuiz(q);
          return;
        }
        pushToast({
          tone: 'error',
          title: 'Không thể mở đề thi',
          description: isApiError(err) ? err.message : '',
        });
        return;
      }
    }

    if (action === 'detail') {
      navigate(`/quizzes/${q.id}?classId=${classId}`);
    } else {
      setRules(q);
    }
  };
  const startAttempt = async (quizId: string) => {
    if (starting || readOnly) return;
    setStarting(true);
    try {
      const res = await apiFetch<{ attemptId: string }>(`/api/v1/quizzes/${quizId}/attempts`, { method: 'POST' });
      navigate(`/attempts/${res.attemptId}`, {
        state: { initialAttempt: { ...res, receivedAt: Date.now() }, rulesAccepted: true },
      });
    } catch (e) {
      pushToast({ tone: 'error', title: 'Không thể bắt đầu thi', description: isApiError(e) ? e.message : '' });
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#0F172A]">Bài kiểm tra</h2>
        </div>
      </div>
      {isTeacher && !readOnly && (
        <Link className="lesson-primary" to={'/classes/' + classId + '/quizzes/new'}>Tạo đề thi mới</Link>
      )}
      {rules && <ConfirmDialog open={!readOnly} title="Quy định trước khi thi"
        onClose={() => !starting && setRules(null)} loading={starting}
        confirmLabel="Xác nhận bắt đầu" onConfirm={() => void startAttempt(rules.id)}
        description={<div className="space-y-2">
          <strong>{rules.title}</strong>
          <p>Thời lượng {rules.durationMinutes} phút · Tối đa {rules.maxAttempts} lượt thi</p>
          <ExamRules policy={rules} />
          <p>{rules.showResultPolicy === 'NEVER' ? 'Không công bố kết quả.' : rules.showResultPolicy === 'AFTER_CLOSE' ? 'Xem kết quả sau khi đóng đề.' : 'Xem kết quả ngay sau khi nộp.'}</p>
          <p>Đồng hồ bắt đầu chạy khi bạn xác nhận.</p>
        </div>} />}
      {questionExams.length > 0 && (
        <div className="space-y-3">
          <div className="grid gap-3">
            {questionExams.map((a) => {
              const examUrl = isTeacher ? `/exams/${a.id}/manage` : `/exams/${a.id}/work`;
              const studentBlocked =
                !isTeacher && readOnly && !['SUBMITTED', 'GRADED', 'LATE'].includes(a.mySubmissionStatus ?? '');
              return (
              <div
                key={a.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (!studentBlocked) navigate(examUrl);
                }}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !studentBlocked) {
                    e.preventDefault();
                    navigate(examUrl);
                  }
                }}
                className="flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 transition hover:border-indigo-300 hover:shadow-xs dark:border-[#242B35] dark:bg-[#131A24] dark:hover:border-indigo-500/40"
              >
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
                    {!isTeacher && a.mySubmissionScore != null && (
                      <Badge tone="info">
                        <span className="font-mono-num">
                          Điểm: {formatScore(a.mySubmissionScore)}/{formatScore(a.maxScore)}
                        </span>
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-[#64748B]">
                    Số câu hỏi: <span className="font-mono-num font-semibold">{a.questionCount}</span> • Tổng điểm: <span className="font-mono-num font-semibold">{a.maxScore}</span> • Hạn nộp: {formatDateTimeVi(a.dueAt)}
                    {isTeacher && typeof a.submittedStudentCount === 'number' && (
                      <> • Đã nộp: <span className="font-mono-num font-semibold">{a.submittedStudentCount}</span> HS</>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                  {isTeacher ? (
                    <>
                      <Button disabled={readOnly} variant="secondary" size="sm" onClick={() => navigate(`/exams/${a.id}/manage`)}>
                        {a.status === 'PUBLISHED' ? 'Xem chi tiết' : 'Chỉnh sửa'}
                      </Button>
                      <Button disabled={readOnly} size="sm" onClick={() => navigate(`/exams/${a.id}/manage?panel=grading`)}>
                        Xem kết quả & chấm bài
                      </Button>
                    </>
                  ) : (
                    <Button disabled={readOnly && !['SUBMITTED','GRADED','LATE'].includes(a.mySubmissionStatus ?? '')} size="sm" onClick={() => navigate(`/exams/${a.id}/work`)}>
                      {a.mySubmissionStatus === 'SUBMITTED' ||
                      a.mySubmissionStatus === 'LATE' ||
                      a.mySubmissionStatus === 'GRADED'
                        ? 'Xem kết quả'
                        : 'Làm bài'}
                    </Button>
                  )}
                </div>
              </div>
              );
            })}
          </div>
        </div>
      )}

      {quizzesQuery.isLoading || examsQuery.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : items.length === 0 && questionExams.length === 0 ? (
        <EmptyState title="Chưa có bài kiểm tra" description="Bài kiểm tra của lớp sẽ hiển thị tại đây." />
      ) : items.length > 0 ? (
        <div className="grid gap-3">
          {items.map((q) => {
            const onCardClick = () => {
              if (isTeacher) {
                navigate(`/quizzes/${q.id}/manage?classId=${classId}&subjectId=${subjectId}`);
              } else {
                void handleStudentQuizAccess(q, 'detail');
              }
            };
            return (
            <div
              key={q.id}
              role="button"
              tabIndex={0}
              onClick={onCardClick}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onCardClick();
                }
              }}
              className="flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 transition hover:border-indigo-300 hover:shadow-xs dark:border-[#242B35] dark:bg-[#131A24] dark:hover:border-indigo-500/40"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={q.status === 'PUBLISHED' ? 'success' : q.status === 'CLOSED' ? 'danger' : 'neutral'}>{formatStatusLabel(q.status)}</Badge>
                  <span className="font-semibold text-[#0F172A]">{q.title}</span>
                  {q.hasPassword && (
                    <Badge tone="warning">
                      <Lock className="mr-1 h-3 w-3" aria-hidden="true" />
                      Có mật khẩu
                    </Badge>
                  )}
                  {q.hasSupervision && <Badge tone="info">Có giám sát</Badge>}
                </div>
                <p className="mt-1 text-xs text-[#64748B]">
                  Thời lượng: <span className="font-mono-num">{q.durationMinutes}</span> phút • Thang điểm: <span className="font-mono-num">{q.maxScore}</span> • Chế độ: {q.selectionMode === 'MATRIX' ? 'Ma trận ngẫu nhiên' : 'Chọn thủ công'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                {isTeacher ? (
                  <>
                    {!readOnly && (
                    <Link
                      to={`/quizzes/${q.id}/manage?classId=${classId}&subjectId=${subjectId}`}
                      className="inline-flex h-8 items-center rounded-md border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
                    >
                      {q.status === 'DRAFT' ? 'Soạn / Sửa đề' : 'Xem chi tiết / Thu hồi'}
                    </Link>
                    )}
                    {q.status !== 'DRAFT' && (
                      <Link
                        to={`/quizzes/${q.id}/manage?classId=${classId}&subjectId=${subjectId}&panel=grading`}
                        className="inline-flex h-8 items-center rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700"
                      >
                        Bài nộp &amp; Chấm bài
                      </Link>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={readOnly}
                      onClick={() => setCloneQuizTarget(q)}
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Nhân bản sang lớp khác
                    </Button>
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
                  <>
                    {q.latestAttempt && (
                      <div className="text-sm">
                        <p>Lượt {q.latestAttempt.attemptNumber} · {formatDateTimeVi(q.latestAttempt.submittedAt)}</p>
                        <Link className="font-medium text-blue-700 underline" to={`/attempts/${q.latestAttempt.id}/result`}>Xem kết quả</Link>
                      </div>
                    )}
                    <Button size="sm" disabled={readOnly || (!q.activeAttemptId && q.status !== 'PUBLISHED')}
                      onClick={() => void handleStudentQuizAccess(q, 'start')}>
                      {q.activeAttemptId ? 'Tiếp tục làm bài' : 'Bắt đầu làm bài'}
                    </Button>
                  </>
                )}
              </div>
            </div>
            );
          })}
        </div>
      ) : null}

      <QuizPasswordModal
        open={Boolean(passwordQuiz)}
        quizId={passwordQuiz?.id ?? ''}
        quizTitle={passwordQuiz?.title ?? ''}
        onClose={() => setPasswordQuiz(null)}
        onUnlocked={() => {
          const target = passwordQuiz;
          setPasswordQuiz(null);
          if (!target) return;
          if (pendingAction === 'detail') {
            navigate(`/quizzes/${target.id}?classId=${classId}`);
          } else {
            setRules(target);
          }
        }}
      />

      <CloneQuizModal
        open={Boolean(cloneQuizTarget)}
        quiz={cloneQuizTarget ? { id: cloneQuizTarget.id, classId, title: cloneQuizTarget.title } : null}
        sourceSubjectId={subjectId}
        onClose={() => setCloneQuizTarget(null)}
      />
    </div>
  );
}

function MembersTab({ classId, isTeacher, readOnly, currentUserId, className }: { classId: string; isTeacher: boolean; readOnly: boolean; className: string; currentUserId: string }) {
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState<{ member: MemberDto; action: 'LEAVE' | 'REMOVE' | 'REJECT' } | null>(null);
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
    onSuccess: (_, { action }) => {
      setConfirm(null);
      if (action === 'LEAVE') {
        navigate('/classes', { replace: true });
        for (const key of ['class', 'classes', 'members', 'student-hub-overview', 'student-schedule', 'my-learning-path'])
          void qc.invalidateQueries({ queryKey: [key], refetchType: key === 'class' || key === 'members' ? 'none' : 'active' });
        pushToast({ tone: 'success', title: 'Đã rời lớp' });
        return;
      }
      pushToast({ tone: 'success', title: 'Đã cập nhật thành viên' });
      void qc.invalidateQueries({ queryKey: ['members', classId] });
      void qc.invalidateQueries({ queryKey: ['classes'] });
      void qc.invalidateQueries({ queryKey: ['class', classId] });
    },
    onError: (e) => pushToast({ tone: 'error', title: 'Lỗi', description: isApiError(e) ? e.message : '' }),
  });

  if (query.isError) return <QueryError query={query} label="thành viên" />;
  if (query.isLoading) return <Skeleton className="h-40" />;
  return (
    <>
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
                  <Button size="sm" variant="danger" onClick={() => setConfirm({ member: m, action: 'REJECT' })}>Từ chối</Button>
                </div>
              ) : (
                <Button size="sm" variant="danger" onClick={() => setConfirm({ member: m, action: 'REMOVE' })}>Xóa khỏi lớp</Button>
              );
            }
            if (m.user_id === currentUserId) {
              return <Button size="sm" variant="secondary" onClick={() => setConfirm({ member: m, action: 'LEAVE' })}>Rời lớp</Button>;
            }
            return null;
          },
        },
      ]}
    />
    <ConfirmDialog open={!!confirm && !readOnly} onClose={() => setConfirm(null)} danger loading={actionMut.isPending}
      title={confirm?.action === 'LEAVE' ? 'Rời khỏi lớp?' : confirm?.action === 'REJECT' ? 'Từ chối yêu cầu?' : 'Xóa học sinh khỏi lớp?'}
      description={confirm?.action === 'LEAVE'
        ? `Bạn sẽ mất quyền truy cập học liệu và bài tập của lớp ${className}.`
        : confirm?.action === 'REJECT'
          ? `${confirm.member.full_name} sẽ phải gửi lại yêu cầu để tham gia lớp ${className}.`
          : `${confirm?.member.full_name} sẽ mất quyền truy cập lớp ${className}.`}
      onConfirm={() => confirm && actionMut.mutate({ memberId: confirm.member.id, action: confirm.action })} />
    </>
  );
}

export function SettingsTab({
  adminManaged = false,
  cls,
  parsedSettings,
  subjectName: initialSubjectName,
}: {
  adminManaged?: boolean;
  cls: ClassItemDto;
  parsedSettings: Record<string, unknown>;
  subjectName?: string;
}) {
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();
  const [name, setName] = useState(cls.name);
  const [subjectName, setSubjectName] = useState(initialSubjectName ?? cls.subjectName ?? '');
  const [subjectNameTouched, setSubjectNameTouched] = useState(false);
  const [subjectErr, setSubjectErr] = useState<string | undefined>();
  const [nameErr, setNameErr] = useState<string | undefined>();
  const [desc, setDesc] = useState(cls.description ?? '');
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [requireApproval, setRequireApproval] = useState(Boolean(parsedSettings.require_approval));
  const [allowLate, setAllowLate] = useState(parsedSettings.allow_late !== false);
  const [aiAutoApprove, setAiAutoApprove] = useState(Boolean(parsedSettings.ai_auto_approve));
  const [aiDailyQuota, setAiDailyQuota] = useState(Number(parsedSettings.ai_daily_quota ?? 50));

  React.useEffect(() => {
    if (!subjectNameTouched && initialSubjectName) {
      setSubjectName(initialSubjectName);
    }
  }, [initialSubjectName, subjectNameTouched]);

  const saveMut = useMutation({
    mutationFn: (status: 'ACTIVE' | 'ARCHIVED' | 'RESTORE') => status === 'RESTORE'
      ? apiFetch<ClassItemDto>(`/api/v1/classes/${cls.id}/restore`, { method: 'POST' }) :
      apiFetch<ClassItemDto>(`/api/v1/classes/${cls.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          ...(subjectNameTouched && subjectName.trim()
            ? { subjectName: subjectName.trim().replace(/\s+/g, ' ') }
            : {}),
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
    onSuccess: (saved) => {
      setArchiveOpen(false);
      qc.setQueryData<ClassItemDto>(['class', cls.id], previous => ({ ...previous, ...saved }));
      pushToast({ tone: 'success', title: 'Đã lưu cài đặt lớp' });
      void qc.invalidateQueries({ queryKey: ['class', cls.id] });
      void qc.invalidateQueries({ queryKey: ['classes'] });
      void qc.invalidateQueries({ queryKey: ['subjects'] });
    },
    onError: (e) => {
      if (isApiError(e) && e.errorCode === 'MAX_ACTIVE_CLASSES_REACHED') {
        pushToast({
          tone: 'error',
          title: 'Không thể khôi phục lớp',
          description: e.message,
        });
        return;
      }
      pushToast({
        tone: 'error',
        title: isApiError(e) && e.errorCode === 'CONCURRENCY_CONFLICT' ? 'Dữ liệu đã thay đổi ở phiên khác' : 'Không thể lưu',
        description: isApiError(e) ? `${e.message} Vui lòng tải lại trang.` : '',
      });
    },
  });

  if (!adminManaged && cls.status === 'ARCHIVED') return (
    <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#282E36] dark:bg-[#131A24]">
      <p className="text-sm text-[#334155] dark:text-[#CBD5E1]">Lớp đã lưu trữ. Khôi phục lớp để tiếp tục chỉnh sửa.</p>
      <Button loading={saveMut.isPending} onClick={() => saveMut.mutate('RESTORE')}>Khôi phục lớp</Button>
    </div>
  );

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const trimmedName = name.trim();
        const trimmedSubject = subjectName.trim().replace(/\s+/g, ' ');
        if (!trimmedName) {
          setNameErr('Vui lòng nhập tên lớp học.');
          return;
        }
        if (subjectNameTouched) {
          if (!trimmedSubject) {
            setSubjectErr('Vui lòng nhập tên môn học.');
            return;
          }
          if (trimmedSubject.length < 2 || trimmedSubject.length > 100) {
            setSubjectErr('Tên môn học cần từ 2 đến 100 ký tự.');
            return;
          }
        }
        setNameErr(undefined);
        setSubjectErr(undefined);
        saveMut.mutate(cls.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE');
      }}
      className="max-w-2xl space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-6 dark:border-[#282E36] dark:bg-[#131A24]"
    >
      <Input
        label="Tên lớp"
        value={name}
        error={nameErr}
        onChange={(e) => {
          setName(e.target.value);
          if (nameErr) setNameErr(undefined);
        }}
      />
      <Input
        label="Môn học"
        type="text"
        value={subjectName}
        error={subjectErr}
        placeholder="Ví dụ: Toán học, Tin học, Ngữ văn..."
        onChange={(e) => {
          setSubjectNameTouched(true);
          setSubjectName(e.target.value);
          if (subjectErr) setSubjectErr(undefined);
        }}
      />
      <Textarea label="Mô tả" value={desc} onChange={(e) => setDesc(e.target.value)} />
      <div className="class-settings space-y-2 pt-2 text-sm">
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
          Tự động xuất bản lộ trình AI cho học sinh (không cần duyệt bản nháp)
        </label>
      </div>
      <Input label="Số lượt phân tích AI mỗi ngày" type="number" value={aiDailyQuota} onChange={(e) => setAiDailyQuota(Number(e.target.value))} />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" loading={saveMut.isPending}>Lưu thay đổi</Button>
        {!adminManaged && <Button variant="danger" type="button" onClick={() => setArchiveOpen(true)}>Lưu trữ lớp</Button>}
      </div>
      <ConfirmDialog open={archiveOpen} onClose={() => setArchiveOpen(false)} danger loading={saveMut.isPending}
        title={`Lưu trữ lớp ${cls.name}?`} confirmLabel="Lưu trữ lớp"
        description="Giáo viên và học sinh chỉ có thể xem dữ liệu. Học sinh sẽ không thể làm hoặc nộp bài."
        onConfirm={() => saveMut.mutate('ARCHIVED')} />
    </form>
  );
}
