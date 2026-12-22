import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, KeyRound, Plus, Users } from 'lucide-react';
import { apiFetch, isApiError, type Schemas } from '../lib/api-client';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import type { ClassItemDto } from '../components/layout/AppShell';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';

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
  const teaching = allClasses.filter((c) => c.ownerTeacherId === user?.id);
  const activeOwnedCount = teaching.filter((c) => c.status === 'ACTIVE').length;
  const learning = allClasses.filter((c) => c.ownerTeacherId !== user?.id);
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
    <div className="mx-auto max-w-6xl space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Lớp học của tôi</h1>
          <p className="mt-1 text-sm text-[#475569]">
            {isTeacherAccount
              ? 'Tạo lớp và quản lý các lớp bạn phụ trách.'
              : 'Tham gia lớp học bằng mã lớp do giáo viên cung cấp.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {!isTeacherAccount && <Button
            variant="secondary"
            onClick={() => {
              setFormErr(null);
              setJoinOpen(true);
            }}
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            Tham gia bằng mã lớp
          </Button>}
          {isTeacherAccount && (
            <Button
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

      {classesQuery.data && (
        <dl className="flex divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white py-4 text-sm text-slate-600">
          <div className="flex-1 px-5"><dt>{isTeacherAccount ? 'Lớp đang dạy' : 'Lớp đang học'}</dt>
            <dd className="text-2xl font-bold text-blue-700">{isTeacherAccount ? activeOwnedCount : learning.filter(c => c.status === 'ACTIVE').length}</dd>
          </div>
          <div className="flex-1 px-5"><dt>{isTeacherAccount ? 'Hạn mức lớp' : 'Lớp lưu trữ'}</dt>
            <dd className="text-2xl font-bold text-slate-900">{isTeacherAccount ? activeOwnedCount + ' / 5' : learning.filter(c => c.status === 'ARCHIVED').length}</dd>
          </div>
        </dl>
      )}
      {classesQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      ) : (
        <>
          {isTeacherAccount && (
            <section aria-labelledby="teaching-heading" className="space-y-3">
              <h2 id="teaching-heading" className="text-base font-semibold text-[#0F172A]">
                Lớp tôi dạy ({teaching.length})
              </h2>
              {teaching.length === 0 ? (
                <EmptyState
                  icon={<BookOpen className="h-5 w-5" aria-hidden="true" />}
                  title="Bạn chưa tạo lớp nào"
                  description="Tạo lớp học đầu tiên để đăng học liệu, giao bài tập và tổ chức kiểm tra."
                />
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {teaching.map((c) => (
                    <Link
                      key={c.id}
                      to={`/classes/${c.id}`}
                      className="group flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-5 transition-colors duration-150 hover:border-[#1D4ED8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone="info">Giáo viên</Badge>
                          <Badge tone={c.status === 'ACTIVE' ? 'success' : 'neutral'}>
                            {c.status === 'ACTIVE' ? 'Đang mở' : 'Lưu trữ'}
                          </Badge>
                        </div>
                        <h3 className="mt-3 text-base font-semibold text-[#0F172A] group-hover:text-[#1D4ED8] line-clamp-1">
                          {c.name}
                        </h3>
                        <p className="mt-1 text-xs text-[#475569] line-clamp-2">
                          {c.description || 'Không có mô tả.'}
                        </p>
                      </div>
                      <div className="mt-4 flex items-center justify-between border-t border-[#F1F5F9] pt-3 text-xs text-[#64748B]">
                        <span>Mã lớp:</span>
                        <span translate="no" className="font-mono-num font-semibold text-[#0F172A]">
                          {c.joinCode}
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          )}

          {!isTeacherAccount && <section aria-labelledby="learning-heading" className="space-y-3">
            <h2 id="learning-heading" className="text-base font-semibold text-[#0F172A]">
              Lớp tôi đang học ({learning.length})
            </h2>
            {learning.length === 0 ? (
              <EmptyState
                icon={<Users className="h-5 w-5" aria-hidden="true" />}
                title="Bạn chưa tham gia lớp học nào"
                description="Nhập mã lớp 8 ký tự do giáo viên cung cấp để vào lớp."
              />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {learning.map((c) => (
                  <Link
                    key={c.id}
                    to={`/classes/${c.id}`}
                    className="group flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-5 transition-colors duration-150 hover:border-[#1D4ED8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <Badge tone="neutral">Học sinh</Badge>
                        <Badge tone={c.status === 'ACTIVE' ? 'success' : 'neutral'}>
                          {c.status === 'ACTIVE' ? 'Đang mở' : 'Lưu trữ'}
                        </Badge>
                      </div>
                      <h3 className="mt-3 text-base font-semibold text-[#0F172A] group-hover:text-[#1D4ED8] line-clamp-1">
                        {c.name}
                      </h3>
                      <p className="mt-1 text-xs text-[#475569] line-clamp-2">
                        {c.description || 'Không có mô tả.'}
                      </p>
                    </div>
                    <div className="mt-4 border-t border-[#F1F5F9] pt-3 text-xs font-medium text-[#1D4ED8]">
                      Mở lớp học
                    </div>
                  </Link>
                ))}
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
            <Button type="submit" form="create-class-form" loading={createMut.isPending}>
              Tạo lớp
            </Button>
          </>
        }
      >
        <form id="create-class-form" onSubmit={onCreateSubmit} className="space-y-4">
          <div className="flex flex-col gap-1.5">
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
