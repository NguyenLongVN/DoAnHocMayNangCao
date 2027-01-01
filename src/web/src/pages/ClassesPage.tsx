import { StudentAgenda } from '../components/class/StudentAgenda';
import { AdminClassesView } from '../components/class/AdminClassesView';
import { SubjectMark, subjectKind } from '../components/class/SubjectMark';
import { QueryError } from '../components/ui/QueryError';
import React, { useRef, useState } from 'react';
import { useRowFeedback } from '../hooks/useRowFeedback';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, BookOpen, KeyRound, Plus } from 'lucide-react';
import { apiFetch, isApiError, type Schemas } from '../lib/api-client';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import type { ClassItemDto } from '../components/layout/AppShell';
import { Button, EmptyState, Input, Skeleton, SummaryStrip, Textarea } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';
import { formatDateTimeVi } from '../lib/pkce';

interface SubjectDto {
  id: string;
  code: string;
  name: string;
}

type CreateClassPayload = Omit<Schemas['CreateClassRequest'], 'subjectId'> & {
  subjectId?: string;
  subjectName?: string;
};

const DEFAULT_MAX_ACTIVE_CLASSES = 20;

export function ClassesPage() {
  const user = useAuthStore((s) => s.user);
  if (user?.sysRole === 'ADMIN') {
    return <AdminClassesView />;
  }
  return <TeacherOrStudentClassesPage />;
}

function TeacherOrStudentClassesPage() {
  const user = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [recentClass, markJoined] = useRowFeedback();

  const [requireApproval, setRequireApproval] = useState(false);
  const [subjectName, setSubjectName] = useState('');
  const [subjectNameError, setSubjectNameError] = useState<string | undefined>();
  const [className, setClassName] = useState('');
  const [classNameError, setClassNameError] = useState<string | undefined>();
  const [classDesc, setClassDesc] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);
  const subjectInputRef = useRef<HTMLInputElement>(null);
  const classNameInputRef = useRef<HTMLInputElement>(null);

  const classesQuery = useQuery({
    queryKey: ['classes', 'mine'],
    queryFn: () => apiFetch<ClassItemDto[]>('/api/v1/classes'),
  });

  const subjectsQuery = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<SubjectDto[]>('/api/v1/subjects'),
  });

  const allClasses = classesQuery.data ?? [];
  const subjectMap = new Map((subjectsQuery.data ?? []).map((s) => [s.id, s]));
  const getSubjectAccent = (code?: string) => {
    const upper = (code ?? '').toUpperCase();
    if (upper.includes('CS') || upper.includes('TIN')) return 'from-indigo-600 to-blue-500';
    if (upper.includes('MATH') || upper.includes('TOAN')) return 'from-sky-500 to-cyan-500';
    if (upper.includes('ENG') || upper.includes('ANH')) return 'from-violet-600 to-indigo-500';
    return 'from-indigo-500 to-sky-500';
  };
  const teaching = allClasses.filter((c) => c.ownerTeacherId === user?.id);
  const activeOwnedCount = teaching.filter((c) => c.status === 'ACTIVE').length;
  const archivedOwnedCount = teaching.filter((c) => c.status === 'ARCHIVED').length;
  const maxActiveClasses =
    teaching.find((c) => typeof c.maxActiveClasses === 'number')?.maxActiveClasses ??
    DEFAULT_MAX_ACTIVE_CLASSES;
  const isAtClassLimit = activeOwnedCount >= maxActiveClasses;
  const isNearClassLimit = !isAtClassLimit && activeOwnedCount >= Math.max(0, maxActiveClasses - 5);
  const pending = allClasses.filter(c => c.membershipStatus === 'PENDING');
  const learning = allClasses.filter(c => c.ownerTeacherId !== user?.id && c.membershipStatus !== 'PENDING');
  const cancelRequest = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/classes/${id}/join-request`, { method: 'DELETE' }),
    onSuccess: () => pushToast({ tone: 'success', title: 'Đã hủy yêu cầu tham gia lớp' }),
    onError: () => pushToast({ tone: 'error', title: 'Không thể hủy yêu cầu. Vui lòng kiểm tra lại trạng thái lớp.' }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['classes', 'mine'] }),
  });
  const isTeacherAccount = user?.sysRole === 'TEACHER';

  const createMut = useMutation({
    mutationFn: (body: CreateClassPayload) =>
      apiFetch<ClassItemDto>('/api/v1/classes', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: (created) => {
      pushToast({ tone: 'success', title: 'Đã tạo lớp học', description: `Mã tham gia: ${created.joinCode}` });
      setCreateOpen(false);
      setSubjectName('');
      setSubjectNameError(undefined);
      setClassName('');
      setClassNameError(undefined);
      setClassDesc('');
      setRequireApproval(false);
      void qc.invalidateQueries({ queryKey: ['classes', 'mine'] });
      void qc.invalidateQueries({ queryKey: ['subjects'] });
    },
    onError: (err) => {
      setFormErr(isApiError(err) ? err.message : 'Không thể tạo lớp học.');
    },
  });

  const joinMut = useMutation({
    mutationFn: (body: Schemas['JoinClassRequest']) =>
      apiFetch<{ classId: string; status: string }>('/api/v1/classes/join', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: (res) => {
      pushToast({
        tone: 'success',
        title: res.status === 'PENDING' ? 'Đã gửi yêu cầu tham gia lớp' : 'Đã tham gia lớp học',
      });
      setJoinOpen(false);
      setJoinCode('');
      void qc.invalidateQueries({ queryKey: ['classes', 'mine'] }).then(() => markJoined(res.classId));
    },
    onError: (err) => {
      setFormErr(isApiError(err) ? err.message : 'Không thể tham gia lớp.');
    },
  });

  const openCreateModal = () => {
    setFormErr(null);
    setSubjectNameError(undefined);
    setClassNameError(undefined);
    setCreateOpen(true);
  };

  const onCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    const trimmedSubject = subjectName.trim().replace(/\s+/g, ' ');
    const trimmedClass = className.trim();
    let nextSubjectErr: string | undefined;
    let nextClassErr: string | undefined;

    if (!trimmedSubject) {
      nextSubjectErr = 'Vui lòng nhập tên môn học.';
    } else if (trimmedSubject.length < 2 || trimmedSubject.length > 100) {
      nextSubjectErr = 'Tên môn học cần từ 2 đến 100 ký tự.';
    }

    if (!trimmedClass) {
      nextClassErr = 'Vui lòng nhập tên lớp học.';
    }

    if (nextSubjectErr || nextClassErr) {
      setSubjectNameError(nextSubjectErr);
      setClassNameError(nextClassErr);
      if (nextSubjectErr) subjectInputRef.current?.focus();
      else if (nextClassErr) classNameInputRef.current?.focus();
      return;
    }

    setSubjectNameError(undefined);
    setClassNameError(undefined);
    if (createMut.isPending) return;
    createMut.mutate({
      requireApproval,
      subjectName: trimmedSubject,
      name: trimmedClass,
      description: classDesc.trim() || null,
    });
  };

  const onJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    joinMut.mutate({ joinCode: joinCode.trim().toUpperCase() });
  };

  return (
    <div className={isTeacherAccount ? "mx-auto max-w-6xl space-y-4" : "lesson-page student-home"}>
      <section className="page-heading">
        <div className="flex flex-wrap gap-2 items-center justify-between">
          <div className="space-y-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[26px]">Lớp học của tôi</h1>
            <p className={isTeacherAccount || !learning.length ? "text-sm text-slate-500" : "sr-only"}>
              {isTeacherAccount
                ? 'Tạo lớp và quản lý các lớp bạn phụ trách.'
                : 'Tham gia lớp học bằng mã lớp do giáo viên cung cấp.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            {!isTeacherAccount && (
              <Button
                variant="ghost"
                aria-label="Tham gia bằng mã lớp"
                onClick={() => {
                  setFormErr(null);
                  setJoinOpen(true);
                }}
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                <span className="sm:hidden">Nhập mã</span>
                <span className="hidden sm:inline">Tham gia bằng mã lớp</span>
              </Button>
            )}
            {isTeacherAccount && (
              <div className="flex flex-col items-start gap-1.5 sm:items-end">
                <Button
                  variant="primary"
                  onClick={openCreateModal}
                  disabled={isAtClassLimit}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Tạo lớp mới
                </Button>
                <p
                  className={`text-xs font-medium ${
                    isAtClassLimit
                      ? 'text-rose-700 dark:text-rose-300'
                      : isNearClassLimit
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Đang dùng <span className="font-mono-num">{activeOwnedCount}/{maxActiveClasses}</span> lớp hoạt động
                </p>
                {isAtClassLimit && (
                  <p role="status" className="max-w-xs text-xs text-rose-700 sm:text-right dark:text-rose-300">
                    Bạn đã đạt giới hạn {maxActiveClasses} lớp đang hoạt động. Hãy lưu trữ bớt lớp cũ trước khi tạo lớp mới.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {classesQuery.data && isTeacherAccount && (
        <SummaryStrip label="Thống kê lớp học" items={[
          { label: 'Lớp đang dạy', value: activeOwnedCount },
          { label: 'Lớp đã lưu trữ', value: archivedOwnedCount },
          { label: 'Tổng lớp phụ trách', value: teaching.length },
        ]} />
      )}
      {classesQuery.isError ? <QueryError query={classesQuery} label="danh sách lớp" /> : classesQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-44 rounded-2xl" />
          <Skeleton className="h-44 rounded-2xl" />
          <Skeleton className="h-44 rounded-2xl" />
        </div>
      ) : (
        <>
          {isTeacherAccount && (
            <section aria-labelledby="teaching-heading" className="space-y-4">
              <h2 id="teaching-heading" className="text-base font-bold text-slate-900">
                Lớp tôi dạy ({teaching.length})
              </h2>
              {teaching.length === 0 ? (
                <div className="rounded-2xl border border-slate-200/80 bg-white p-6">
                  <EmptyState
                    icon={<BookOpen className="h-5 w-5" aria-hidden="true" />}
                    title="Bạn chưa tạo lớp nào"
                    action={<Button onClick={openCreateModal}>Tạo lớp đầu tiên</Button>}
                    description="Tạo lớp học đầu tiên để đăng học liệu, giao bài tập và tổ chức kiểm tra."
                  />
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {teaching.map((c) => {
                    const subj = subjectMap.get(c.subjectId);
                    const subjName = subj?.name ?? c.subjectName ?? undefined;
                    const subjCode = subj?.code ?? c.subjectCode ?? undefined;
                    return (
                      <Link
                        key={c.id}
                        to={`/classes/${c.id}`}
                        className="group flex flex-col justify-between overflow-hidden rounded-xl border border-slate-200/80 bg-white transition-colors duration-150 hover:border-indigo-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <div className={`h-1 w-full bg-gradient-to-r ${getSubjectAccent(subjCode)}`} />
                        <div className="flex flex-1 flex-col justify-between p-5">
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                {subjName && (
                                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                                    {subjName}
                                  </span>
                                )}
                              </div>
                              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                c.status === 'ACTIVE'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-slate-100 text-slate-600'
                              }`}>
                                {c.status === 'ACTIVE' ? 'Đang mở' : 'Lưu trữ'}
                              </span>
                            </div>
                            <h3 className="mt-3 text-base font-bold text-slate-900 group-hover:text-indigo-700 line-clamp-1">
                              {c.name}
                            </h3>
                            <p className="mt-1 text-xs text-slate-500 line-clamp-2">
                              {c.description || 'Không có mô tả.'}
                            </p>
                          </div>
                          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
                            <span>Mã lớp:</span>
                            {c.status === 'ARCHIVED' ? (
                              <span className="inline-flex items-center gap-1.5">
                                <span translate="no" className="rounded-lg bg-slate-100 px-2 py-0.5 font-mono-num text-slate-400 line-through">
                                  {c.joinCode}
                                </span>
                                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 border border-amber-200/80">
                                  Mã đã hết hạn (Lớp đã lưu trữ)
                                </span>
                              </span>
                            ) : (
                              <span translate="no" className="rounded-lg bg-slate-100 px-2 py-0.5 font-mono-num font-semibold text-slate-900">
                                {c.joinCode}
                              </span>
                            )}
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {pending.length > 0 && (
            <section aria-labelledby="pending-heading" className="space-y-3">
              <h2 id="pending-heading" className="text-base font-bold text-slate-900">Đang chờ giáo viên duyệt</h2>
              {pending.map(c => (
                <div key={c.id} data-recent={recentClass === c.id || undefined} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200/80 bg-amber-50/90 p-4 shadow-2xs">
                  <div>
                    <strong className="text-slate-900">{c.name}</strong>
                    <p className="text-xs text-amber-800">Đã gửi lúc {formatDateTimeVi(c.requestedAt)}</p>
                  </div>
                  <Button variant="secondary" size="sm" disabled={c.status === 'ARCHIVED' || cancelRequest.isPending}
                    onClick={() => cancelRequest.mutate(c.id)}>Hủy yêu cầu</Button>
                </div>
              ))}
            </section>
          )}
          {!isTeacherAccount && learning.some(c => c.status === 'ACTIVE') && <StudentAgenda />}
          {!isTeacherAccount && learning.length > 0 && (
            <section aria-labelledby="learning-heading">
              <h2 id="learning-heading" className="lesson-section">Lớp tôi đang học ({learning.length})</h2>
              <div className="course-shelf">
                {learning.map(c => {
                  const subject = subjectMap.get(c.subjectId);
                  const subjectNameLabel = subject?.name ?? c.subjectName ?? undefined;
                  const subjectCode = subject?.code ?? c.subjectCode ?? undefined;
                  return (
                    <Link key={c.id} to={'/classes/' + c.id} className="course-book" data-subject={subjectKind(subjectCode)}
                      data-recent={recentClass === c.id || undefined}>
                      <div className="course-cover"><SubjectMark code={subjectCode}/></div>
                      <div className="min-w-0">
                        <p className="lesson-kicker">{subjectNameLabel}{c.status === 'ARCHIVED' && ' · Đã lưu trữ'}</p>
                        <h3>{c.name}</h3>
                        {c.description && <p className="lesson-caption line-clamp-2">{c.description}</p>}
                      </div>
                      <ArrowRight size={18} aria-hidden="true"/>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}
          {!isTeacherAccount && learning.length === 0 && pending.length === 0 && (
            <div className="lesson-empty">
              <h2>Bạn chưa tham gia lớp học nào</h2>
              <p>Xin mã lớp từ giáo viên rồi chọn “Tham gia bằng mã lớp”.</p>
            </div>
          )}
        </>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Tạo lớp học mới"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" form="create-class-form" loading={createMut.isPending}>
              Tạo lớp
            </Button>
          </>
        }
      >
        <form id="create-class-form" onSubmit={onCreateSubmit} noValidate className="space-y-4">
          <div>
            <Input
              ref={subjectInputRef}
              id="cls-subj"
              label="Môn học"
              name="subjectName"
              type="text"
              list="existing-subjects-list"
              value={subjectName}
              error={subjectNameError}
              onChange={(e) => {
                setSubjectName(e.target.value);
                if (subjectNameError) setSubjectNameError(undefined);
              }}
              placeholder="Ví dụ: Toán học, Tin học, Ngữ văn..."
            />
            {(subjectsQuery.data ?? []).length > 0 && (
              <datalist id="existing-subjects-list">
                {(subjectsQuery.data ?? []).map((s) => (
                  <option key={s.id} value={s.name} />
                ))}
              </datalist>
            )}
          </div>
          <Input
            ref={classNameInputRef}
            label="Tên lớp học"
            name="className"
            value={className}
            error={classNameError}
            onChange={(e) => {
              setClassName(e.target.value);
              if (classNameError) setClassNameError(undefined);
            }}
            placeholder="Toán 10A1 - Học kỳ I…"
          />
          <label className="flex items-start gap-2 text-sm">
            <input className="mt-1" type="checkbox" checked={requireApproval} onChange={e => setRequireApproval(e.target.checked)} />
            Yêu cầu duyệt thành viên khi tham gia bằng mã lớp
          </label>
          <Textarea
            label="Mô tả ngắn"
            name="classDesc"
            value={classDesc}
            onChange={(e) => setClassDesc(e.target.value)}
            placeholder="Mục tiêu khóa học, lịch kiểm tra…"
          />
          {formErr && (
            <p role="alert" className="text-xs font-medium text-[#B91C1C]">
              {formErr}
            </p>
          )}
        </form>
      </Modal>

      <Modal
        open={joinOpen}
        onClose={() => setJoinOpen(false)}
        title="Tham gia lớp học"
        maxWidth="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setJoinOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" form="join-class-form" loading={joinMut.isPending}>
              Tham gia
            </Button>
          </>
        }
      >
        <form id="join-class-form" onSubmit={onJoinSubmit} className="space-y-4">
          <Input
            label="Mã lớp (8 ký tự)"
            name="joinCode"
            spellCheck={false}
            autoComplete="off"
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            placeholder="VD: 4HKK8ZWF…"
            maxLength={16}
            required
          />
          {formErr && (
            <p role="alert" className="text-xs font-medium text-[#B91C1C]">
              {formErr}
            </p>
          )}
        </form>
      </Modal>
    </div>
  );
}
