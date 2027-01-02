import { StudentAgenda } from '../components/class/StudentAgenda';
import { SubjectMark, subjectKind } from '../components/class/SubjectMark';
import { QueryError } from '../components/ui/QueryError';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRowFeedback } from '../hooks/useRowFeedback';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowRight,
  BookOpen,
  Eye,
  KeyRound,
  MoreVertical,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { apiFetch, isApiError, type Schemas } from '../lib/api-client';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import type { ClassItemDto } from '../components/layout/AppShell';
import { DataTable } from '../components/ui/DataTable';
import { Badge, Button, EmptyState, Input, Skeleton, SummaryStrip, Textarea } from '../components/ui/Primitives';
import { ClassStatusDialog } from '../components/class/ClassStatusDialog';
import { Modal } from '../components/ui/Modal';
import { formatDateTimeVi } from '../lib/pkce';

interface SubjectDto {
  id: string;
  code: string;
  name: string;
}

interface AdminClassesSummaryDto {
  totalClasses: number;
  activeClasses: number;
  archivedClasses: number;
  uniqueStudentCount: number;
  uniqueTeacherCount: number;
}

interface ClassTeacherOption {
  id: string;
  fullName: string;
  email: string;
  sysRole: 'TEACHER' | 'ADMIN';
}

type CreateClassPayload = Omit<Schemas['CreateClassRequest'], 'subjectId'> & {
  subjectId?: string;
  subjectName?: string;
  teacherId?: string;
};

const DEFAULT_MAX_ACTIVE_CLASSES = 20;

export function ClassesPage() {
  return <TeacherOrStudentClassesPage />;
}

function TeacherOrStudentClassesPage() {
  const user = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);
  const location = useLocation();
  const classLinkState = { from: `${location.pathname}${location.search}` };
  const qc = useQueryClient();

  const isAdmin = user?.sysRole === 'ADMIN';
  const isTeacherAccount = user?.sysRole === 'ADMIN' || user?.sysRole === 'TEACHER';

  const [createOpen, setCreateOpen] = useState(false);
  const [teacherId, setTeacherId] = useState('');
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

  // Admin All-Classes Filters & Management Modals
  const [adminSearch, setAdminSearch] = useState('');
  const [adminStatusFilter, setAdminStatusFilter] = useState<'ALL' | 'ACTIVE' | 'ARCHIVED'>('ALL');
  const [adminSubjectFilter, setAdminSubjectFilter] = useState('');
  const [adminTeacherFilter, setAdminTeacherFilter] = useState('');

  const [editTarget, setEditTarget] = useState<ClassItemDto | null>(null);
  const [editClassName, setEditClassName] = useState('');
  const [editSubjectName, setEditSubjectName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editRequireApproval, setEditRequireApproval] = useState(false);
  const [editClassErr, setEditClassErr] = useState<string | undefined>();
  const [editSubjectErr, setEditSubjectErr] = useState<string | undefined>();
  const [editFormErr, setEditFormErr] = useState<string | null>(null);

  const [statusTarget, setStatusTarget] = useState<ClassItemDto | null>(null);
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);

  useEffect(() => {
    if (!openRowMenuId) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-class-action-menu]')) {
        setOpenRowMenuId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenRowMenuId(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openRowMenuId]);

  React.useLayoutEffect(() => {
    // A long page can leave the heading behind the sticky header on client-side navigation.
    if (isAdmin && window.scrollY > 0) window.scrollTo(0, 0);
  }, [isAdmin]);

  const teachersQuery = useQuery({
    queryKey: ['class-teachers'],
    queryFn: () => apiFetch<ClassTeacherOption[]>('/api/v1/classes/teachers'),
    enabled: isAdmin && createOpen,
    retry: false,
  });

  const classesQuery = useQuery({
    queryKey: ['classes', isAdmin ? 'admin-all' : 'mine'],
    queryFn: () => apiFetch<ClassItemDto[]>('/api/v1/classes'),
  });

  const adminSummaryQuery = useQuery({
    queryKey: ['classes', 'admin-summary'],
    queryFn: () => apiFetch<AdminClassesSummaryDto>('/api/v1/classes/admin-summary'),
    enabled: isAdmin,
    retry: false,
  });

  const subjectsQuery = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<SubjectDto[]>('/api/v1/subjects'),
  });

  const allClasses = classesQuery.data ?? [];
  const subjectMap = useMemo(
    () => new Map((subjectsQuery.data ?? []).map((s) => [s.id, s])),
    [subjectsQuery.data],
  );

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
  const assignedActiveCount = isAdmin && teacherId
    ? allClasses.filter(c => c.ownerTeacherId === teacherId && c.status === 'ACTIVE').length
    : activeOwnedCount;
  const assignedAtLimit = assignedActiveCount >= maxActiveClasses;
  const isNearClassLimit = !isAtClassLimit && activeOwnedCount >= Math.max(0, maxActiveClasses - 5);
  const pending = allClasses.filter((c) => c.membershipStatus === 'PENDING');
  const learning = allClasses.filter((c) => c.ownerTeacherId !== user?.id && c.membershipStatus !== 'PENDING');

  const clearAdminFilters = () => {
    setAdminSearch('');
    setAdminStatusFilter('ALL');
    setAdminSubjectFilter('');
    setAdminTeacherFilter('');
  };

  const invalidateAllClassQueries = async (id?: string) => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['classes'] }),
      qc.invalidateQueries({ queryKey: ['subjects'] }),
      id && qc.invalidateQueries({ queryKey: ['class', id] }),
    ]);
  };

  const cancelRequest = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/classes/${id}/join-request`, { method: 'DELETE' }),
    onSuccess: () => pushToast({ tone: 'success', title: 'Đã hủy yêu cầu tham gia lớp' }),
    onError: () => pushToast({ tone: 'error', title: 'Không thể hủy yêu cầu. Vui lòng kiểm tra lại trạng thái lớp.' }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['classes', 'mine'] }),
  });

  const createMut = useMutation({
    mutationFn: (body: CreateClassPayload) =>
      apiFetch<ClassItemDto>('/api/v1/classes', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: (created) => {
      pushToast({ tone: 'success', title: 'Đã tạo lớp học', description: `Mã tham gia: ${created.joinCode}` });
      setCreateOpen(false);
      setTeacherId('');
      if (isAdmin) clearAdminFilters();
      setSubjectName('');
      setSubjectNameError(undefined);
      setClassName('');
      setClassNameError(undefined);
      setClassDesc('');
      setRequireApproval(false);
      void invalidateAllClassQueries();
    },
    onError: (err) => {
      setFormErr(isApiError(err) ? err.message : 'Không thể tạo lớp học.');
    },
  });

  const editMut = useMutation({
    mutationFn: (vars: {
      id: string;
      name: string;
      subjectName: string;
      description: string | null;
      status: string;
      requireApproval: boolean;
      rowVersion: number;
    }) =>
      apiFetch<ClassItemDto>(`/api/v1/classes/${vars.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: vars.name,
          subjectName: vars.subjectName,
          description: vars.description,
          status: vars.status,
          requireApproval: vars.requireApproval,
          rowVersion: vars.rowVersion,
        }),
      }),
    onSuccess: (_, vars) => {
      pushToast({ tone: 'success', title: 'Đã cập nhật thông tin lớp học' });
      setEditTarget(null);
      void invalidateAllClassQueries(vars.id);
    },
    onError: (err) => {
      setEditFormErr(isApiError(err) ? err.message : 'Không thể cập nhật lớp học.');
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
    setTeacherId('');
    setFormErr(null);
    setSubjectNameError(undefined);
    setClassNameError(undefined);
    setCreateOpen(true);
  };

  const openEditModal = (cls: ClassItemDto) => {
    const resolvedSubj = cls.subjectName ?? subjectMap.get(cls.subjectId)?.name ?? '';
    let initialApproval = false;
    try {
      const parsed = JSON.parse(cls.settings || '{}') as Record<string, unknown>;
      initialApproval = Boolean(parsed.require_approval);
    } catch {
      initialApproval = false;
    }
    setEditTarget(cls);
    setEditClassName(cls.name);
    setEditSubjectName(resolvedSubj);
    setEditDesc(cls.description ?? '');
    setEditRequireApproval(initialApproval);
    setEditClassErr(undefined);
    setEditSubjectErr(undefined);
    setEditFormErr(null);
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
    if (createMut.isPending || assignedAtLimit) return;
    createMut.mutate({
      ...(isAdmin && teacherId ? { teacherId } : {}),
      requireApproval,
      subjectName: trimmedSubject,
      name: trimmedClass,
      description: classDesc.trim() || null,
    });
  };

  const onEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || editMut.isPending) return;
    setEditFormErr(null);
    const trimmedClass = editClassName.trim();
    const trimmedSubject = editSubjectName.trim().replace(/\s+/g, ' ');
    let nextClassErr: string | undefined;
    let nextSubjectErr: string | undefined;

    if (!trimmedClass) {
      nextClassErr = 'Vui lòng nhập tên lớp học.';
    }
    if (!trimmedSubject) {
      nextSubjectErr = 'Vui lòng nhập tên môn học.';
    } else if (trimmedSubject.length < 2 || trimmedSubject.length > 100) {
      nextSubjectErr = 'Tên môn học cần từ 2 đến 100 ký tự.';
    }

    if (nextClassErr || nextSubjectErr) {
      setEditClassErr(nextClassErr);
      setEditSubjectErr(nextSubjectErr);
      return;
    }

    editMut.mutate({
      id: editTarget.id,
      name: trimmedClass,
      subjectName: trimmedSubject,
      description: editDesc.trim() || null,
      status: editTarget.status,
      requireApproval: editRequireApproval,
      rowVersion: editTarget.rowVersion,
    });
  };

  const onJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    joinMut.mutate({ joinCode: joinCode.trim().toUpperCase() });
  };

  // Admin All-Classes derived filter options & rows
  const adminSubjectOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of subjectsQuery.data ?? []) {
      map.set(s.id, s.name);
    }
    for (const c of allClasses) {
      if (c.subjectId && (c.subjectName || subjectMap.get(c.subjectId)?.name)) {
        map.set(c.subjectId, c.subjectName ?? subjectMap.get(c.subjectId)!.name);
      }
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [allClasses, subjectsQuery.data, subjectMap]);

  const adminTeacherOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of allClasses) {
      if (c.ownerTeacherId) {
        const label =
          c.ownerTeacherName?.trim() ||
          c.ownerTeacherEmail?.trim() ||
          `GV ${c.ownerTeacherId.slice(0, 6)}`;
        map.set(c.ownerTeacherId, label);
      }
    }
    return Array.from(map.entries())
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'vi'));
  }, [allClasses]);

  const adminFilteredClasses = useMemo(() => {
    const kw = adminSearch.trim().toLowerCase();
    return allClasses.filter((c) => {
      if (adminStatusFilter !== 'ALL' && c.status !== adminStatusFilter) return false;
      if (adminSubjectFilter && c.subjectId !== adminSubjectFilter) return false;
      if (adminTeacherFilter && c.ownerTeacherId !== adminTeacherFilter) return false;
      if (kw) {
        const hay = `${c.name} ${c.joinCode ?? ''} ${c.subjectName ?? ''} ${c.ownerTeacherName ?? ''} ${c.ownerTeacherEmail ?? ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [allClasses, adminSearch, adminStatusFilter, adminSubjectFilter, adminTeacherFilter]);

  const adminHasFilters =
    adminSearch.trim().length > 0 ||
    adminStatusFilter !== 'ALL' ||
    Boolean(adminSubjectFilter) ||
    Boolean(adminTeacherFilter);

  const adminStats = {
    totalClasses: adminSummaryQuery.data?.totalClasses ?? allClasses.length,
    activeClasses:
      adminSummaryQuery.data?.activeClasses ??
      allClasses.filter((c) => c.status === 'ACTIVE').length,
    uniqueStudents: adminSummaryQuery.data?.uniqueStudentCount ?? '—',
    uniqueTeachers:
      adminSummaryQuery.data?.uniqueTeacherCount ??
      new Set(allClasses.map((c) => c.ownerTeacherId).filter(Boolean)).size,
  };

  const createModal = (
    <Modal
      open={createOpen}
      onClose={() => setCreateOpen(false)}
      title="Tạo lớp học mới"
      footer={
        <>
          <Button variant="secondary" onClick={() => setCreateOpen(false)}>
            Hủy
          </Button>
          <Button type="submit" form="create-class-form" disabled={assignedAtLimit} loading={createMut.isPending}>
            Tạo lớp
          </Button>
        </>
      }
    >
      <form id="create-class-form" onSubmit={onCreateSubmit} noValidate className="space-y-4">
        <Input
          ref={subjectInputRef}
          id="cls-subj"
          label="Môn học"
          name="subjectName"
          type="text"
          value={subjectName}
          error={subjectNameError}
          onChange={(e) => {
            setSubjectName(e.target.value);
            if (subjectNameError) setSubjectNameError(undefined);
          }}
          placeholder="Ví dụ: Toán học, Tin học, Ngữ văn..."
        />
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
        {isAdmin && (
          <div className="space-y-1.5">
            <label htmlFor="class-owner" className="block text-sm font-medium text-slate-900 dark:text-slate-100">
              Giáo viên phụ trách
            </label>
            <select
              id="class-owner"
              name="teacherId"
              value={teacherId}
              disabled={createMut.isPending}
              aria-describedby="class-owner-limit"
              onChange={e => { setTeacherId(e.target.value); setFormErr(null); }}
              className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#121822] dark:text-slate-100"
            >
              <option value="">Chính tôi ({user?.fullName || user?.email})</option>
              {teachersQuery.data?.filter(t => t.id !== user?.id).map(t => (
                <option key={t.id} value={t.id}>{t.fullName} · {t.email}</option>
              ))}
            </select>
            <p id="class-owner-limit" role="status" className={assignedAtLimit
              ? 'text-xs text-rose-700 dark:text-rose-300'
              : 'text-xs text-slate-600 dark:text-slate-400'}>
              {assignedAtLimit
                ? 'Đã đủ ' + maxActiveClasses + ' lớp hoạt động. Hãy chọn người khác hoặc lưu trữ bớt lớp.'
                : teachersQuery.isLoading ? 'Đang tải danh sách giáo viên…'
                : 'Đang phụ trách ' + assignedActiveCount + '/' + maxActiveClasses + ' lớp hoạt động.'}
            </p>
            {teachersQuery.isError && <QueryError query={teachersQuery} label="danh sách giáo viên" />}
          </div>
        )}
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
          <p role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-300">
            {formErr}
          </p>
        )}
      </form>
    </Modal>
  );

  if (isAdmin) {
    return (
      <div className="mx-auto min-w-0 max-w-7xl space-y-6 pb-8">
        <section className="scroll-mt-20 pt-2 pb-1">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1.5">
              <h1 className="scroll-mt-20 py-0.5 text-2xl font-bold leading-snug tracking-tight text-slate-900 dark:text-slate-100 sm:text-[26px]">
                Tất cả lớp học
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Quản trị toàn bộ lớp học hiện có trên hệ thống theo môn học, giáo viên phụ trách và trạng thái.
              </p>
            </div>

            <div className="flex shrink-0 flex-col items-start gap-1.5 sm:items-end">
              <Button variant="primary" onClick={openCreateModal}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Tạo lớp học mới
              </Button>
              <p
                className={`text-xs font-medium ${
                  isAtClassLimit
                    ? 'text-rose-700 dark:text-rose-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                Lớp tôi đang dạy{' '}
                <span className="font-mono-num">
                  {activeOwnedCount}/{maxActiveClasses}
                </span>
              </p>
            </div>
          </div>
        </section>

        <SummaryStrip
          label="Thống kê toàn bộ lớp học"
          items={[
            { label: 'Tổng số lớp học', value: adminStats.totalClasses },
            { label: 'Lớp đang hoạt động', value: adminStats.activeClasses },
            { label: 'Tổng học sinh', value: adminStats.uniqueStudents },
            { label: 'Tổng giáo viên phụ trách', value: adminStats.uniqueTeachers },
          ]}
        />

        {adminSummaryQuery.isError && <QueryError query={adminSummaryQuery} label="thống kê lớp học" />}
        <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-[#242B35] dark:bg-[#131A24] sm:p-4">
          <div className="flex min-w-0 flex-col gap-2.5 lg:flex-row lg:flex-wrap lg:items-center">
            <div className="relative min-w-0 flex-1 lg:min-w-[220px]">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                aria-label="Tìm theo tên lớp hoặc mã lớp"
                value={adminSearch}
                onChange={(e) => setAdminSearch(e.target.value)}
                placeholder="Tìm theo tên lớp hoặc mã lớp…"
                className="h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50/50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#0F141D] dark:text-slate-100"
              />
            </div>

            <select
              aria-label="Lọc theo trạng thái"
              value={adminStatusFilter}
              onChange={(e) => setAdminStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'ARCHIVED')}
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value="ACTIVE">Đang hoạt động</option>
              <option value="ARCHIVED">Đã lưu trữ</option>
            </select>

            <select
              aria-label="Lọc theo môn học"
              value={adminSubjectFilter}
              onChange={(e) => setAdminSubjectFilter(e.target.value)}
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
            >
              <option value="">Tất cả môn học</option>
              {adminSubjectOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Lọc theo giáo viên"
              value={adminTeacherFilter}
              onChange={(e) => setAdminTeacherFilter(e.target.value)}
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
            >
              <option value="">Tất cả giáo viên</option>
              {adminTeacherOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>

            {adminHasFilters && (
              <button
                type="button"
                onClick={clearAdminFilters}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-300 dark:hover:bg-[#1D2738]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Xóa bộ lọc
              </button>
            )}
          </div>
        </section>

        <section aria-labelledby="admin-classes-heading" className="admin-class-list space-y-3">
          <div className="flex items-center justify-between">
            <h2 id="admin-classes-heading" className="text-base font-bold text-slate-900 dark:text-slate-100">
              Danh sách lớp học ({adminFilteredClasses.length})
            </h2>
          </div>

          {classesQuery.isError ? (
            <QueryError query={classesQuery} label="danh sách lớp học" />
          ) : classesQuery.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-20 rounded-2xl" />
              <Skeleton className="h-20 rounded-2xl" />
              <Skeleton className="h-20 rounded-2xl" />
            </div>
          ) : (
            <DataTable
              rows={adminFilteredClasses}
              rowKey={(c) => c.id}
              empty={
                <EmptyState
                  icon={<BookOpen className="h-5 w-5" aria-hidden="true" />}
                  title={adminHasFilters ? 'Không tìm thấy lớp học phù hợp' : 'Hệ thống chưa có lớp học nào'}
                  description={
                    adminHasFilters
                      ? 'Thử thay đổi bộ lọc từ khóa, trạng thái, môn học hoặc giáo viên.'
                      : 'Nhấn Tạo lớp học mới để bắt đầu khởi tạo lớp học trên hệ thống.'
                  }
                  action={adminHasFilters && (
                    <Button variant="secondary" onClick={clearAdminFilters}>Xóa bộ lọc</Button>
                  )}
                />
              }
              columns={[
                {
                  key: 'name',
                  header: 'Lớp học',
                  render: (c) => (
                    <div className="min-w-0">
                      <Link
                        to={`/classes/${c.id}`}
                        state={classLinkState}
                        className="font-semibold text-slate-900 hover:text-indigo-600 dark:text-slate-100 dark:hover:text-indigo-300"
                      >
                        {c.name}
                      </Link>
                      {c.description && (
                        <p className="mt-0.5 line-clamp-1 text-xs text-slate-500 dark:text-slate-400">
                          {c.description}
                        </p>
                      )}
                    </div>
                  ),
                },
                {
                  key: 'joinCode',
                  header: 'Mã lớp',
                  render: (c) => (
                    <div className="flex flex-col gap-1 whitespace-nowrap">
                      <span
                        translate="no"
                        className={`inline-block w-fit rounded-lg px-2 py-0.5 font-mono-num text-xs font-semibold ${
                          c.status === 'ARCHIVED'
                            ? 'bg-slate-100 text-slate-400 line-through dark:bg-[#151C27] dark:text-slate-500'
                            : 'bg-slate-100 text-slate-900 dark:bg-[#151C27] dark:text-slate-100'
                        }`}
                      >
                        {c.joinCode}
                      </span>
                    </div>
                  ),
                },
                {
                  key: 'subject',
                  header: 'Môn học',
                  render: (c) => (
                    <span className="inline-block whitespace-nowrap text-sm font-medium text-slate-700 dark:text-slate-200">
                      {c.subjectName ?? subjectMap.get(c.subjectId)?.name ?? '—'}
                    </span>
                  ),
                },
                {
                  key: 'teacher',
                  header: 'Giáo viên phụ trách',
                  render: (c) => (
                    <div className="max-w-[200px] text-sm">
                      <p className="truncate font-medium text-slate-800 dark:text-slate-200" title={c.ownerTeacherName?.trim() || undefined}>
                        {c.ownerTeacherName?.trim() || '—'}
                      </p>
                      {c.ownerTeacherEmail && (
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400" title={c.ownerTeacherEmail}>
                          {c.ownerTeacherEmail}
                        </p>
                      )}
                    </div>
                  ),
                },
                {
                  key: 'students',
                  header: 'Học sinh',
                  align: 'center',
                  render: (c) => (
                    <span className="font-mono-num text-sm font-semibold text-slate-800 dark:text-slate-200">
                      {c.studentCount ?? 0}
                    </span>
                  ),
                },
                {
                  key: 'status',
                  header: 'Trạng thái',
                  render: (c) => (
                    <Badge className="whitespace-nowrap" tone={c.status === 'ACTIVE' ? 'success' : 'neutral'}>
                      {c.status === 'ACTIVE' ? 'Đang hoạt động' : 'Đã lưu trữ'}
                    </Badge>
                  ),
                },
                {
                  key: 'actions',
                  header: 'Thao tác',
                  align: 'right',
                  sticky: true,
                  render: (c) => {
                    const rowIndex = adminFilteredClasses.findIndex((item) => item.id === c.id);
                    const openUp = adminFilteredClasses.length > 2 && rowIndex >= adminFilteredClasses.length - 2;
                    const menuOpen = openRowMenuId === c.id;
                    return (
                      <div className="class-actions relative flex items-center justify-end gap-1.5 whitespace-nowrap" data-class-action-menu>
                        <Link
                          to={`/classes/${c.id}`}
                          state={classLinkState}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-200 dark:hover:bg-[#1D2738]"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          Xem chi tiết
                        </Link>
                        <button
                          type="button"
                          aria-label={`Thao tác khác cho lớp ${c.name}`}
                          aria-haspopup="menu"
                          aria-expanded={menuOpen}
                          onClick={() => setOpenRowMenuId((prev) => (prev === c.id ? null : c.id))}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-300 dark:hover:bg-[#1D2738]"
                        >
                          <MoreVertical className="h-4 w-4" aria-hidden="true" />
                        </button>
                        {menuOpen && (
                          <div
                            role="menu"
                            aria-label={`Thao tác lớp ${c.name}`}
                            className={`absolute right-0 z-30 w-40 rounded-xl border border-slate-200/90 bg-white p-1.5 text-left shadow-lg dark:border-[#282E36] dark:bg-[#131A24] ${
                              openUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
                            }`}
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenRowMenuId(null);
                                openEditModal(c);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-[#1D2738]"
                            >
                              <Pencil className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                              <span>Sửa</span>
                            </button>
                            {c.status === 'ACTIVE' ? (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenRowMenuId(null);
                                  setStatusTarget(c);
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-rose-700 transition hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/15"
                              >
                                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Lưu trữ</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenRowMenuId(null);
                                  setStatusTarget(c);
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-indigo-700 transition hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-[#1D2738]"
                              >
                                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Khôi phục</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  },
                },
              ]}
            />
          )}
        </section>

        {createModal}

        {/* Modal Chỉnh sửa thông tin lớp */}
        <Modal
          open={Boolean(editTarget)}
          onClose={() => setEditTarget(null)}
          title="Chỉnh sửa thông tin lớp"
          footer={
            <>
              <Button variant="secondary" onClick={() => setEditTarget(null)}>
                Hủy
              </Button>
              <Button type="submit" form="edit-class-form" loading={editMut.isPending}>
                Lưu thay đổi
              </Button>
            </>
          }
        >
          <form id="edit-class-form" onSubmit={onEditSubmit} noValidate className="space-y-4">
            <Input
              label="Môn học"
              name="editSubjectName"
              type="text"
              value={editSubjectName}
              error={editSubjectErr}
              onChange={(e) => {
                setEditSubjectName(e.target.value);
                if (editSubjectErr) setEditSubjectErr(undefined);
              }}
              placeholder="Ví dụ: Toán học, Tin học, Ngữ văn..."
            />
            <Input
              label="Tên lớp học"
              name="editClassName"
              value={editClassName}
              error={editClassErr}
              onChange={(e) => {
                setEditClassName(e.target.value);
                if (editClassErr) setEditClassErr(undefined);
              }}
              placeholder="Toán 10A1 - Học kỳ I…"
            />
            <label className="flex items-start gap-2 text-sm">
              <input
                className="mt-1"
                type="checkbox"
                checked={editRequireApproval}
                onChange={(e) => setEditRequireApproval(e.target.checked)}
              />
              Yêu cầu duyệt thành viên khi tham gia bằng mã lớp
            </label>
            <Textarea
              label="Mô tả ngắn"
              name="editClassDesc"
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              placeholder="Mục tiêu khóa học, lịch kiểm tra…"
            />
            {editFormErr && (
              <p role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-300">
                {editFormErr}
              </p>
            )}
          </form>
        </Modal>

        {/* Confirm Lưu trữ / Khôi phục */}
        {statusTarget && <ClassStatusDialog cls={statusTarget} onClose={() => setStatusTarget(null)} />}
      </div>
    );
  }

  return (
    <div className={isTeacherAccount ? "mx-auto min-w-0 max-w-7xl space-y-6 pb-8" : "lesson-page student-home"}>
      <section className="page-heading pt-2 pb-1">
        <div className="flex flex-wrap gap-2 items-center justify-between">
          <div className="space-y-2">
            <h1 className="text-2xl font-bold leading-snug tracking-tight text-slate-900 dark:text-slate-100 sm:text-[26px]">
              Lớp học của tôi
            </h1>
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
                        state={classLinkState}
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
                    <Link key={c.id} to={'/classes/' + c.id} state={classLinkState} className="course-book" data-subject={subjectKind(subjectCode)}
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

      {createModal}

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
            <p role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-300">
              {formErr}
            </p>
          )}
        </form>
      </Modal>
    </div>
  );
}
