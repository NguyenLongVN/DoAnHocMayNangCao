import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  FilterX,
  GraduationCap,
  Search,
  Users,
} from 'lucide-react';
import { apiFetch } from '../../lib/api-client';
import { formatDateTimeVi } from '../../lib/pkce';
import { Badge, Button, EmptyState, Skeleton } from '../ui/Primitives';
import { QueryError } from '../ui/QueryError';

interface SubjectDto {
  id: string;
  code: string;
  name: string;
}

interface AdminClassItemDto {
  id: string;
  name: string;
  joinCode: string;
  subjectId: string;
  subjectName?: string | null;
  subjectCode?: string | null;
  ownerTeacherId: string;
  ownerTeacherName?: string | null;
  status: string;
  studentCount: number;
  createdAt?: string | null;
}

interface AdminClassesResponse {
  summary: {
    totalClasses: number;
    activeClasses: number;
    uniqueStudents: number;
    totalTeachers: number;
  };
  teachers: Array<{ id: string; fullName: string }>;
  items: AdminClassItemDto[];
  totalCount: number;
  page: number;
  pageSize: number;
}

const PAGE_SIZE = 12;

export function AdminClassesView() {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [teacherFilter, setTeacherFilter] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(PAGE_SIZE),
  });
  if (debouncedSearch) params.set('search', debouncedSearch);
  if (statusFilter) params.set('status', statusFilter);
  if (subjectFilter) params.set('subjectId', subjectFilter);
  if (teacherFilter) params.set('teacherId', teacherFilter);

  const adminClassesQuery = useQuery({
    queryKey: ['admin-classes', debouncedSearch, statusFilter, subjectFilter, teacherFilter, page],
    queryFn: () => apiFetch<AdminClassesResponse>(`/api/v1/admin/classes?${params.toString()}`),
  });

  const subjectsQuery = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<SubjectDto[]>('/api/v1/subjects'),
  });

  const data = adminClassesQuery.data;
  const summary = data?.summary;
  const items = data?.items ?? [];
  const totalCount = data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const teachers = data?.teachers ?? [];
  const subjects = subjectsQuery.data ?? [];

  const hasActiveFilters = Boolean(debouncedSearch || statusFilter || subjectFilter || teacherFilter);

  const resetFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setStatusFilter('');
    setSubjectFilter('');
    setTeacherFilter('');
    setPage(1);
  };

  const statCards = [
    {
      label: 'Tổng số lớp học',
      value: summary?.totalClasses ?? 0,
      hint: 'Toàn hệ thống',
      icon: BookOpen,
      tone: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300',
    },
    {
      label: 'Lớp đang hoạt động',
      value: summary?.activeClasses ?? 0,
      hint: 'Trạng thái ACTIVE',
      icon: CheckCircle2,
      tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300',
    },
    {
      label: 'Tổng học sinh',
      value: summary?.uniqueStudents ?? 0,
      hint: 'Học sinh duy nhất đang học',
      icon: Users,
      tone: 'bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300',
    },
    {
      label: 'Tổng giáo viên phụ trách',
      value: summary?.totalTeachers ?? 0,
      hint: 'Giáo viên đang đứng lớp',
      icon: GraduationCap,
      tone: 'bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300',
    },
  ];

  const startIndex = totalCount === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endIndex = Math.min(totalCount, page * PAGE_SIZE);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <section className="page-heading">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[26px] dark:text-white">
            Quản lý lớp học
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Theo dõi và quản lý các lớp học trong toàn bộ hệ thống SmartClass.
          </p>
        </div>
      </section>

      {adminClassesQuery.isError ? (
        <QueryError query={adminClassesQuery} label="danh sách lớp học toàn hệ thống" />
      ) : (
        <>
          <section aria-label="Thống kê lớp học toàn hệ thống" className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {statCards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.label}
                  className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:border-[#282E36] dark:bg-[#131A24]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{card.label}</p>
                      {adminClassesQuery.isLoading ? (
                        <Skeleton className="mt-2 h-7 w-16" />
                      ) : (
                        <p className="mt-1 font-mono-num text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                          {card.value}
                        </p>
                      )}
                      <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">{card.hint}</p>
                    </div>
                    <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${card.tone}`}>
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                  </div>
                </div>
              );
            })}
          </section>

          <section
            aria-label="Tìm kiếm và bộ lọc lớp học"
            className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:border-[#282E36] dark:bg-[#131A24]"
          >
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Tìm kiếm theo tên lớp hoặc mã lớp"
                  placeholder="Tìm theo tên lớp hoặc mã lớp..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-100"
                />
              </div>

              <select
                aria-label="Lọc theo trạng thái"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-200"
              >
                <option value="">Tất cả trạng thái</option>
                <option value="ACTIVE">Đang hoạt động</option>
                <option value="ARCHIVED">Đã lưu trữ</option>
              </select>

              <select
                aria-label="Lọc theo môn học"
                value={subjectFilter}
                onChange={(e) => {
                  setSubjectFilter(e.target.value);
                  setPage(1);
                }}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-200"
              >
                <option value="">Tất cả môn học</option>
                {subjects.map((subj) => (
                  <option key={subj.id} value={subj.id}>
                    {subj.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Lọc theo giáo viên phụ trách"
                value={teacherFilter}
                onChange={(e) => {
                  setTeacherFilter(e.target.value);
                  setPage(1);
                }}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-200"
              >
                <option value="">Tất cả giáo viên</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.fullName}
                  </option>
                ))}
              </select>
            </div>

            {hasActiveFilters && (
              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-[#282E36]">
                <span>
                  Tìm thấy <strong className="font-mono-num text-slate-800 dark:text-slate-200">{totalCount}</strong> lớp học phù hợp
                </span>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1.5 font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  <FilterX className="h-3.5 w-3.5" aria-hidden="true" />
                  Xóa bộ lọc
                </button>
              </div>
            )}
          </section>

          <section aria-labelledby="admin-classes-heading" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="admin-classes-heading" className="text-base font-bold text-slate-900 dark:text-white">
                Danh sách lớp học ({totalCount})
              </h2>
            </div>

            {adminClassesQuery.isLoading ? (
              <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-[#282E36] dark:bg-[#131A24]">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : items.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 bg-white p-6 dark:border-[#282E36] dark:bg-[#131A24]">
                {(summary?.totalClasses ?? 0) === 0 ? (
                  <EmptyState
                    icon={<BookOpen className="h-5 w-5" aria-hidden="true" />}
                    title="Hệ thống chưa có lớp học nào."
                    description="Các lớp học do giáo viên tạo sẽ xuất hiện tại đây để quản trị viên theo dõi thành viên và trạng thái."
                  />
                ) : (
                  <EmptyState
                    icon={<Search className="h-5 w-5" aria-hidden="true" />}
                    title="Không tìm thấy lớp học phù hợp."
                    description="Thử thay đổi từ khóa tìm kiếm hoặc đặt lại bộ lọc."
                    action={
                      <Button variant="secondary" onClick={resetFilters}>
                        Xóa bộ lọc
                      </Button>
                    }
                  />
                )}
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:border-[#282E36] dark:bg-[#131A24]">
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200/80 text-left text-sm dark:divide-[#282E36]">
                    <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:bg-[#0B0F14]/60 dark:text-slate-400">
                      <tr>
                        <th scope="col" className="px-4 py-3.5">Tên lớp học</th>
                        <th scope="col" className="px-4 py-3.5">Mã lớp</th>
                        <th scope="col" className="px-4 py-3.5">Môn học</th>
                        <th scope="col" className="px-4 py-3.5">Giáo viên phụ trách</th>
                        <th scope="col" className="px-4 py-3.5">Số học sinh</th>
                        <th scope="col" className="px-4 py-3.5">Trạng thái</th>
                        <th scope="col" className="px-4 py-3.5">Ngày tạo</th>
                        <th scope="col" className="px-4 py-3.5 text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#282E36]">
                      {items.map((c) => (
                        <tr
                          key={c.id}
                          className="transition-colors hover:bg-slate-50/70 dark:hover:bg-[#1B2432]/60"
                        >
                          <td className="px-4 py-3.5 font-semibold text-slate-900 dark:text-white">
                            <Link
                              to={`/classes/${c.id}`}
                              className="hover:text-indigo-600 hover:underline dark:hover:text-indigo-400"
                            >
                              {c.name}
                            </Link>
                          </td>
                          <td className="px-4 py-3.5">
                            <span
                              translate="no"
                              className="inline-flex rounded-lg bg-slate-100 px-2 py-0.5 font-mono-num text-xs font-semibold text-slate-800 dark:bg-[#1D2633] dark:text-slate-200"
                            >
                              {c.joinCode}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-slate-600 dark:text-slate-300">
                            {c.subjectName || 'Chưa cập nhật'}
                          </td>
                          <td className="px-4 py-3.5 text-slate-700 dark:text-slate-200">
                            {c.ownerTeacherName || 'Chưa có giáo viên'}
                          </td>
                          <td className="px-4 py-3.5 font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                            {c.studentCount}
                          </td>
                          <td className="px-4 py-3.5">
                            <Badge tone={c.status === 'ACTIVE' ? 'success' : 'neutral'}>
                              {c.status === 'ACTIVE' ? 'Đang hoạt động' : 'Đã lưu trữ'}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                            {c.createdAt ? formatDateTimeVi(c.createdAt) : '—'}
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <Link
                              to={`/classes/${c.id}`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-200 dark:hover:border-indigo-500/40 dark:hover:text-indigo-300"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              Xem chi tiết
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {totalCount > PAGE_SIZE && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500 dark:border-[#282E36] dark:text-slate-400">
                    <span>
                      Hiển thị <strong className="font-mono-num text-slate-800 dark:text-slate-200">{startIndex}–{endIndex}</strong> trong{' '}
                      <strong className="font-mono-num text-slate-800 dark:text-slate-200">{totalCount}</strong> lớp học
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                        Trang trước
                      </Button>
                      <span className="font-mono-num px-1 font-medium text-slate-700 dark:text-slate-300">
                        {page} / {totalPages}
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      >
                        Trang sau
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
