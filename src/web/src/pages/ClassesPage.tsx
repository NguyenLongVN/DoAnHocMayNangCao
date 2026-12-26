import { QueryError } from '../components/ui/QueryError';
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, BookOpen, GraduationCap, KeyRound, Layers, Plus, Users } from 'lucide-react';
import { apiFetch, isApiError, type Schemas } from '../lib/api-client';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import type { ClassItemDto } from '../components/layout/AppShell';
import { Button, EmptyState, Input, Skeleton, Textarea } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';
import { formatDateTimeVi } from '../lib/pkce';

interface SubjectDto {
  id: string;
  code: string;
  name: string;
}

export function ClassesPage() {
  const user = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);

  const [requireApproval, setRequireApproval] = useState(false);
  const [subjectId, setSubjectId] = useState('');
  const [className, setClassName] = useState('');
  const [classDesc, setClassDesc] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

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
  const pending = allClasses.filter(c => c.membershipStatus === 'PENDING');
  const learning = allClasses.filter(c => c.ownerTeacherId !== user?.id && c.membershipStatus !== 'PENDING');
  const cancelRequest = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/classes/${id}/join-request`, { method: 'DELETE' }),
    onSuccess: () => pushToast({ tone: 'success', title: 'Đã hủy yêu cầu tham gia lớp' }),
    onError: () => pushToast({ tone: 'error', title: 'Không thể hủy yêu cầu. Vui lòng kiểm tra lại trạng thái lớp.' }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['classes', 'mine'] }),
  });
  const isTeacherAccount = user?.sysRole === 'ADMIN' || user?.sysRole === 'TEACHER';

  const createMut = useMutation({
    mutationFn: (body: Schemas['CreateClassRequest']) =>
      apiFetch<ClassItemDto>('/api/v1/classes', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: (created) => {
      pushToast({ tone: 'success', title: 'Đã tạo lớp học', description: `Mã tham gia: ${created.joinCode}` });
      setCreateOpen(false);
      setClassName('');
      setClassDesc('');
      setRequireApproval(false);
      void qc.invalidateQueries({ queryKey: ['classes', 'mine'] });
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
      void qc.invalidateQueries({ queryKey: ['classes', 'mine'] });
    },
    onError: (err) => {
      setFormErr(isApiError(err) ? err.message : 'Không thể tham gia lớp.');
    },
  });

  const onCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    const chosenSubj = subjectId || subjectsQuery.data?.[0]?.id;
    if (!chosenSubj) {
      setFormErr('Vui lòng chọn môn học.');
      return;
    }
    createMut.mutate({ requireApproval, subjectId: chosenSubj, name: className.trim(), description: classDesc.trim() || null });
  };

  const onJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    joinMut.mutate({ joinCode: joinCode.trim().toUpperCase() });
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Hero Banner */}
      <section className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] sm:p-7">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-100 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
              <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
              {isTeacherAccount ? 'Không gian giảng dạy SmartClass' : 'Không gian học tập SmartClass'}
            </span>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[26px]">Lớp học của tôi</h1>
            <p className="text-sm text-slate-500">
              {isTeacherAccount
                ? 'Tạo lớp và quản lý các lớp bạn phụ trách.'
                : 'Tham gia lớp học bằng mã lớp do giáo viên cung cấp.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            {!isTeacherAccount && (
              <Button
                variant="soft"
                onClick={() => {
                  setFormErr(null);
                  setJoinOpen(true);
                }}
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                Tham gia bằng mã lớp
              </Button>
            )}
            {isTeacherAccount && (
              <Button
                variant="primary"
                onClick={() => {
                  setFormErr(null);
                  setCreateOpen(true);
                }}
                disabled={activeOwnedCount >= 5}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Tạo lớp mới
              </Button>
            )}
          </div>
        </div>
      </section>

      {classesQuery.data && (
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex items-center gap-4 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
              <BookOpen className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">{isTeacherAccount ? 'Lớp đang dạy' : 'Lớp đang học'}</dt>
              <dd className="mt-0.5 font-mono-num text-2xl font-bold text-indigo-700">
                {isTeacherAccount ? activeOwnedCount : learning.filter(c => c.status === 'ACTIVE').length}
              </dd>
            </div>
          </div>

          <div className="flex items-center gap-4 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-sky-50 text-sky-600">
              <Layers className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">{isTeacherAccount ? 'Hạn mức lớp' : 'Lớp lưu trữ'}</dt>
              <dd className="mt-0.5 font-mono-num text-2xl font-bold text-slate-900">
                {isTeacherAccount ? activeOwnedCount + ' / 5' : learning.filter(c => c.status === 'ARCHIVED').length}
              </dd>
            </div>
          </div>

          <div className="flex items-center gap-4 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] sm:col-span-2 lg:col-span-1">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
              <Users className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">{isTeacherAccount ? 'Tổng lớp phụ trách' : 'Yêu cầu chờ duyệt'}</dt>
              <dd className="mt-0.5 font-mono-num text-2xl font-bold text-slate-900">
                {isTeacherAccount ? teaching.length : pending.length}
              </dd>
            </div>
          </div>
        </dl>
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
                    description="Tạo lớp học đầu tiên để đăng học liệu, giao bài tập và tổ chức kiểm tra."
                  />
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {teaching.map((c) => {
                    const subj = subjectMap.get(c.subjectId);
                    return (
                      <Link
                        key={c.id}
                        to={`/classes/${c.id}`}
                        className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] transition-all duration-150 hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <div className={`h-1.5 w-full bg-gradient-to-r ${getSubjectAccent(subj?.code)}`} />
                        <div className="flex flex-1 flex-col justify-between p-5">
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                                  Giáo viên
                                </span>
                                {subj && (
                                  <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700">
                                    {subj.name}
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
                          <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500">
                            <span>Mã lớp:</span>
                            <span translate="no" className="rounded-lg bg-slate-100 px-2 py-0.5 font-mono-num font-semibold text-slate-900">
                              {c.joinCode}
                            </span>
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
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200/80 bg-amber-50/90 p-4 shadow-2xs">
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
          {!isTeacherAccount && <section aria-labelledby="learning-heading" className="space-y-4">
            <h2 id="learning-heading" className="text-base font-bold text-slate-900">
              Lớp tôi đang học ({learning.length})
            </h2>
            {learning.length === 0 ? (
              pending.length > 0 ? (
                <p className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3 text-sm text-slate-500">
                  Bạn có thể nhập thêm mã lớp khác trong lúc chờ giáo viên duyệt.
                </p>
              ) : (
                <div className="rounded-2xl border border-slate-200/80 bg-white p-6">
                  <EmptyState
                    icon={<Users className="h-5 w-5" aria-hidden="true" />}
                    title="Bạn chưa tham gia lớp học nào"
                    description="Nhập mã lớp 8 ký tự do giáo viên cung cấp để vào lớp."
                  />
                </div>
              )
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {learning.map((c) => {
                  const subj = subjectMap.get(c.subjectId);
                  return (
                    <Link
                      key={c.id}
                      to={`/classes/${c.id}`}
                      className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] transition-all duration-150 hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                    >
                      <div className={`h-1.5 w-full bg-gradient-to-r ${getSubjectAccent(subj?.code)}`} />
                      <div className="flex flex-1 flex-col justify-between p-5">
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                                Học sinh
                              </span>
                              {subj && (
                                <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700">
                                  {subj.name}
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
                        <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs font-semibold text-indigo-600">
                          <span>Mở lớp học</span>
                          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>}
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
            <Button type="submit" form="create-class-form" disabled={!subjectsQuery.data?.length || subjectsQuery.isError} loading={createMut.isPending}>
              Tạo lớp
            </Button>
          </>
        }
      >
        <form id="create-class-form" onSubmit={onCreateSubmit} className="space-y-4">
          <div className="flex flex-col gap-1.5">
            {subjectsQuery.isError ? <QueryError query={subjectsQuery} label="môn học" /> : subjectsQuery.isLoading ? <Skeleton className="h-10" /> : !subjectsQuery.data?.length && <p>Chưa có môn học.</p>}
            <label htmlFor="cls-subj" className="text-sm font-medium text-[#0F172A]">
              Môn học
            </label>
            <select
              id="cls-subj"
              value={subjectId || subjectsQuery.data?.[0]?.id || ''}
              onChange={(e) => setSubjectId(e.target.value)}
              className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              {(subjectsQuery.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </div>
          <Input
            label="Tên lớp học"
            name="className"
            value={className}
            onChange={(e) => setClassName(e.target.value)}
            placeholder="Toán 10A1 - Học kỳ I…"
            required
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
