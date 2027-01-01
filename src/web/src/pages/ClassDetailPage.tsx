import { SubjectMark, subjectKind } from '../components/class/SubjectMark';
import { ClassBrief } from '../components/class/ClassBrief';
import { QueryError } from '../components/ui/QueryError';
import { ExamRules, type Supervision } from '../components/exam/Supervision';
import React, { useLayoutEffect, useRef, useState } from 'react';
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
import { ConfirmDialog, Modal } from '../components/ui/Modal';
import { ChangeClassCodeModal } from '../components/class/ChangeClassCodeModal';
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

  const [rotateOpen, setRotateOpen] = useState(false);

  const cls = classQuery.data;
  const isTeacher = cls?.ownerTeacherId === user?.id;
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
    <div className={isTeacher ? "lesson-page teacher-room" : "mx-auto max-w-6xl space-y-4"} data-subject={subjectKind(resolvedSubjectCode)}>
      <div className={isTeacher ? "class-cover" : "page-heading flex flex-wrap items-start justify-between gap-4"}>
        {isTeacher && <SubjectMark code={resolvedSubjectCode}/>}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {isTeacher ? (
              <span className="lesson-kicker">{resolvedSubjectName ?? 'Lớp học'} · {isArchived ? 'Đã lưu trữ · Chỉ xem' : 'Giáo viên'}</span>
            ) : (
              <>
                <Badge tone="neutral">Học sinh</Badge>
                <Badge tone={isArchived ? 'neutral' : 'success'}>{isArchived ? 'Đã lưu trữ · Chỉ xem' : 'Đang hoạt động'}</Badge>
              </>
            )}
          </div>
          <h1 className="mt-2 text-2xl font-bold text-[#0F172A]">{cls.name}</h1>
          {cls.description && <p className="mt-1 text-sm text-[#475569]">{cls.description}</p>}
        </div>

        {isTeacher && (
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

      <nav aria-label="Phân mục lớp học" className={isTeacher ? "class-tabs" : "flex flex-wrap gap-2 border-b border-[#E2E8F0] pb-3"}>
        {isTeacher && <ClassTabIndicator activeTab={activeTab} />}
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
                isTeacher ? '' : activeTab === t.key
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
      {activeTab === 'quizzes' && <QuizzesTab classId={classId} subjectId={cls.subjectId} isTeacher={isTeacher} readOnly={isArchived} />}
      {activeTab === 'members' && <MembersTab className={cls.name} classId={classId} isTeacher={isTeacher} readOnly={isArchived} currentUserId={user?.id ?? ''} />}
      {activeTab === 'settings' && isTeacher && (
        <SettingsTab
          cls={cls}
          parsedSettings={parsedSettings}
          subjectName={resolvedSubjectName}
          subjectOptions={subjectList}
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
    const isHomework = (a.assignmentType ?? 'HOMEWORK') === 'HOMEWORK';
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
            const subQuery = fallbackSubQueries[idx];
            const needsFallbackFetch = !isTeacher && a.mySubmissionStatus === undefined;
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
                      <Button disabled={readOnly} variant="secondary" size="sm" onClick={() => navigate(`/assignments/${a.id}/manage?classId=${classId}`)}>
                        Chỉnh sửa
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
  if (quizzesQuery.isError) return <QueryError query={quizzesQuery} label="đề kiểm tra" />;
  if (examsQuery.isError) return <QueryError query={examsQuery} label="đề kiểm tra tổng hợp" />;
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
                <div className="flex flex-wrap gap-2">
                  {isTeacher ? (
                    <>
                      <Button disabled={readOnly} variant="secondary" size="sm" onClick={() => navigate(`/exams/${a.id}/manage`)}>
                        Chỉnh sửa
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
            ))}
          </div>
        </div>
      )}

      {quizzesQuery.isLoading || examsQuery.isLoading ? (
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
                  {q.hasSupervision && <Badge tone="info">Có giám sát</Badge>}
                </div>
                <p className="mt-1 text-xs text-[#64748B]">
                  Thời lượng: <span className="font-mono-num">{q.durationMinutes}</span> phút • Thang điểm: <span className="font-mono-num">{q.maxScore}</span> • Chế độ: {q.selectionMode === 'MATRIX' ? 'Ma trận ngẫu nhiên' : 'Chọn thủ công'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {isTeacher ? (
                  <>
                    {!readOnly && (
                    <Link
                      to={`/quizzes/${q.id}/manage?classId=${classId}&subjectId=${subjectId}`}
                      className="inline-flex h-8 items-center rounded-md border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                    >
                      Quản lý / Chấm tự luận
                    </Link>
                    )}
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
                      onClick={() => q.activeAttemptId ? navigate("/attempts/" + q.activeAttemptId) : setRules(q)}>
                      {q.activeAttemptId ? 'Tiếp tục làm bài' : 'Bắt đầu làm bài'}
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : null}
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
  cls,
  parsedSettings,
  subjectName: initialSubjectName,
  subjectOptions = [],
}: {
  cls: ClassItemDto;
  parsedSettings: Record<string, unknown>;
  subjectName?: string;
  subjectOptions?: Array<{ id: string; code: string; name: string }>;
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
      qc.setQueryData(['class', cls.id], saved);
      pushToast({ tone: 'success', title: 'Đã lưu cài đặt lớp' });
      void qc.invalidateQueries({ queryKey: ['class', cls.id] });
      void qc.invalidateQueries({ queryKey: ['classes', 'mine'] });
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

  if (cls.status === 'ARCHIVED') return (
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
        saveMut.mutate('ACTIVE');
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
      {(subjectNameTouched || subjectName || subjectOptions.length > 0) && (
        <div>
          <Input
            label="Môn học"
            list="settings-subjects-list"
            value={subjectName}
            error={subjectErr}
            placeholder="Ví dụ: Toán học, Tin học, Ngữ văn..."
            onChange={(e) => {
              setSubjectNameTouched(true);
              setSubjectName(e.target.value);
              if (subjectErr) setSubjectErr(undefined);
            }}
          />
          {subjectOptions.length > 0 && (
            <datalist id="settings-subjects-list">
              {subjectOptions.map((s) => (
                <option key={s.id} value={s.name} />
              ))}
            </datalist>
          )}
        </div>
      )}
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
        <Button variant="danger" type="button" onClick={() => setArchiveOpen(true)}>Lưu trữ lớp</Button>
      </div>
      <ConfirmDialog open={archiveOpen} onClose={() => setArchiveOpen(false)} danger loading={saveMut.isPending}
        title={`Lưu trữ lớp ${cls.name}?`} confirmLabel="Lưu trữ lớp"
        description="Giáo viên và học sinh chỉ có thể xem dữ liệu. Học sinh sẽ không thể làm hoặc nộp bài."
        onConfirm={() => saveMut.mutate('ARCHIVED')} />
    </form>
  );
}
