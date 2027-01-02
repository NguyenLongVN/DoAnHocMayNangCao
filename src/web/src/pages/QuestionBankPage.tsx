import type { ClassItemDto } from '../components/layout/AppShell';
import { managementClasses, useSelectedClass, OwnerBadge, ClassOptions, ArchivedClassNotice } from '../components/class/ManagementClasses';
import { QueryError } from '../components/ui/QueryError';
import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Copy, Eye, FilePlus2, FileUp, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { CloneQuestionsModal } from '../components/question/CloneQuestionsModal';
import { ImportQuestionsModal } from '../components/question/ImportQuestionsModal';
import { apiFetch, isApiError } from '../lib/api-client';
import { formatQuestionTypeLabel } from '../lib/displayLabels';
import { getRichContentSummary } from '../lib/richContent';
import { resolveInteractionType } from '../types/interaction';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { Button, EmptyState, Input, ListSkeleton, Skeleton } from '../components/ui/Primitives';
import { ConfirmDialog, Modal } from '../components/ui/Modal';

interface SubjectDto { id: string; code: string; name: string; canWrite?: boolean; }
interface TopicDto { id: string; parentId?: string | null; name: string; slug: string; depth: number; isActive: boolean; }
interface QuestionDto { id: string; type: string; interactionType?: string | null; content: string; difficulty: number; version: number; rowVersion: number; status: string; visibility?: string; createdBy?: string; }

export function QuestionBankPage() {
  const user = useAuthStore((s) => s.user);
  const canManageBank = user?.sysRole === 'ADMIN' || user?.sysRole === 'TEACHER';
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();

  const [topicModal, setTopicModal] = useState(false);
  const [prereqModal, setPrereqModal] = useState(false);
  const [cloneModalOpen, setCloneModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!actionsMenuOpen) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(e.target as Node)) {
        setActionsMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActionsMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [actionsMenuOpen]);

  const [tName, setTName] = useState('');
  const [tParent, setTParent] = useState('');
  const [edgeTopic, setEdgeTopic] = useState('');
  const [edgePrereq, setEdgePrereq] = useState('');
  const [dagErr, setDagErr] = useState<string | null>(null);

  const [qFilterType, setQFilterType] = useState('ALL');
  const [qFilterDiff, setQFilterDiff] = useState<'ALL' | '1' | '2' | '3+'>('ALL');
  const [qSearch, setQSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'questions' | 'topics'>('questions');

  const isAdmin = user?.sysRole === 'ADMIN';
  const classesQuery = useQuery({
    queryKey: ['classes', isAdmin ? 'admin-all' : 'mine'],
    queryFn: () =>
      apiFetch<ClassItemDto[]>('/api/v1/classes'),
    enabled: canManageBank,
  });

  const teachingClasses = managementClasses(classesQuery.data ?? [], isAdmin, user?.id);

  const selectedClass = useSelectedClass(teachingClasses, canManageBank);
  const archived = selectedClass?.status === 'ARCHIVED';
  const selectedClassId = selectedClass?.id ?? '';

  const subjectsQuery = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<SubjectDto[]>('/api/v1/subjects'),
    enabled: canManageBank,
  });

  const availableSubjects = canManageBank ? subjectsQuery.data ?? [] : [];
  const activeSubjectId = selectedClass?.subjectId ?? '';

  const handleClassChange = (nextClassId: string) => {
    setQFilterDiff('ALL');
    setQFilterType('ALL');
    setQSearch('');
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextClassId) next.set('classId', nextClassId);
      else next.delete('classId');
      next.delete('subjectId');
      return next;
    }, { replace: true });
  };

  const topicsQuery = useQuery({
    queryKey: ['topics', activeSubjectId],
    queryFn: () => apiFetch<TopicDto[]>(`/api/v1/subjects/${activeSubjectId}/topics`),
    enabled: Boolean(activeSubjectId),
  });

  const questionsQuery = useQuery({
    queryKey: ['questions', 'class', selectedClassId],
    queryFn: () => apiFetch<QuestionDto[]>(`/api/v1/questions?classId=${encodeURIComponent(selectedClassId)}`),
    enabled: Boolean(selectedClassId),
  });

  const createTopicMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/topics', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: activeSubjectId,
          parentId: tParent || null,
          name: tName.trim(),
          slug: `${tName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString().slice(-4)}`,
        }),
      }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã thêm chủ đề' });
      setTopicModal(false);
      setTName('');
      void qc.invalidateQueries({ queryKey: ['topics', activeSubjectId] });
    },
    onError: (e) => pushToast({ tone: 'error', title: 'Không thể thêm chủ đề', description: isApiError(e) ? e.message : '' }),
  });

  const addEdgeMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/topics/${edgeTopic}/prerequisites`, {
        method: 'POST',
        body: JSON.stringify({ prerequisiteTopicId: edgePrereq }),
      }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã thêm quan hệ tiên quyết' });
      setPrereqModal(false);
      setDagErr(null);
    },
    onError: (e) => {
      setDagErr(
        isApiError(e) && e.errorCode === 'CYCLIC_PREREQUISITE'
          ? 'Hai chủ đề không thể đồng thời yêu cầu học trước nhau.'
          : isApiError(e)
            ? e.message
            : 'Không thể thêm điều kiện học trước.',
      );
    },
  });

  const [archiving, setArchiving] = useState<QuestionDto | null>(null);
  const archiveMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/questions/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setArchiving(null);
      pushToast({ tone: 'success', title: 'Đã lưu trữ câu hỏi' });
      void qc.invalidateQueries({ queryKey: ['questions'] });
    },
    onError: () => pushToast({ tone: 'error', title: 'Không thể lưu trữ câu hỏi. Vui lòng thử lại.' }),
  });

  if (classesQuery.isError) return <QueryError query={classesQuery} label="lớp học" />;
  if (classesQuery.isLoading) return <Skeleton className="h-44" />;

  const activeSubject = availableSubjects.find((s) => s.id === activeSubjectId);
  const resolvedSubjectLabel = selectedClass?.subjectName || activeSubject?.name || '';
  const hasScope = Boolean(selectedClassId) && !archived;

  const buildEditorUrl = (extraTopicId?: string) => {
    const params = new URLSearchParams();
    if (selectedClassId) params.set('classId', selectedClassId);
    if (activeSubjectId) params.set('subjectId', activeSubjectId);
    if (extraTopicId) params.set('topicId', extraTopicId);
    const qs = params.toString();
    return `/question-bank/new${qs ? `?${qs}` : ''}`;
  };

  const buildQuestionDetailUrl = (qId: string, edit = false) => {
    const suffix = edit ? '/edit' : '';
    const qs = selectedClassId ? `?classId=${encodeURIComponent(selectedClassId)}` : '';
    return `/question-bank/${qId}${suffix}${qs}`;
  };
  const filteredQuestions = (questionsQuery.data ?? []).filter((q) => {
    const normType = resolveInteractionType(q.interactionType, q.type);
    if (qFilterType !== 'ALL') {
      if (qFilterType === 'SINGLE' || qFilterType === 'MULTI' || qFilterType === 'SHORT') {
        if (q.type !== qFilterType) return false;
      } else if (normType !== qFilterType) {
        return false;
      }
    }
    if (qFilterDiff === '1' && q.difficulty !== 1) return false;
    if (qFilterDiff === '2' && q.difficulty !== 2) return false;
    if (qFilterDiff === '3+' && q.difficulty < 3) return false;
    if (qSearch.trim() && !getRichContentSummary(q.content).toLowerCase().includes(qSearch.trim().toLowerCase())) return false;
    return true;
  });

  return (
    <div className="mx-auto min-w-0 max-w-7xl space-y-6 pb-8">
      <section className="page-heading">
        <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-[26px]">
              Ngân hàng câu hỏi
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <span>Soạn câu hỏi theo từng lớp học và quản lý chủ đề của lớp.</span>
              {resolvedSubjectLabel && (
                <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                  Môn: {resolvedSubjectLabel}
                </span>
              )}
              {isAdmin && selectedClass && selectedClass.ownerTeacherId !== user?.id && <OwnerBadge cls={selectedClass} />}
            </p>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2.5 lg:shrink-0 lg:flex-nowrap lg:justify-end">
            <select
              aria-label="Chọn lớp học"
              value={selectedClassId}
              disabled={teachingClasses.length === 0}
              onChange={(e) => {
                setActionsMenuOpen(false);
                handleClassChange(e.target.value);
              }}
              className="h-10 w-full min-w-0 truncate sm:w-auto sm:max-w-[240px] rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 shadow-2xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
            >
              <ClassOptions classes={teachingClasses} admin={isAdmin} userId={user?.id} />
            </select>
            <div className="relative" ref={actionsMenuRef}>
              <Button
                variant="secondary"
                aria-haspopup="menu"
                aria-expanded={actionsMenuOpen}
                disabled={!selectedClassId && teachingClasses.length === 0}
                onClick={() => setActionsMenuOpen((prev) => !prev)}
              >
                <span>Thao tác khác</span>
                <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
              </Button>
              {actionsMenuOpen && (
                <div
                  role="menu"
                  aria-label="Thao tác ngân hàng câu hỏi"
                  className="absolute right-0 z-30 mt-1.5 w-56 rounded-xl border border-slate-200/90 bg-white p-1.5 shadow-lg dark:border-[#282E36] dark:bg-[#131A24]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!hasScope}
                    onClick={() => {
                      setActionsMenuOpen(false);
                      setCloneModalOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 dark:text-slate-200 dark:hover:bg-[#1D2738]"
                  >
                    <Copy className="h-4 w-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                    <span>Sao chép từ lớp khác</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!hasScope}
                    title={archived ? 'Lớp học đang lưu trữ. Hãy khôi phục lớp trước khi nhập câu hỏi.' : undefined}
                    onClick={() => {
                      setActionsMenuOpen(false);
                      setImportModalOpen(true);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 dark:text-slate-200 dark:hover:bg-[#1D2738]"
                  >
                    <span className="flex items-center gap-2">
                      <FileUp className="h-4 w-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                      <span>Nhập từ DOCX / PDF</span>
                    </span>
                    {archived && (
                      <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                        Khôi phục lớp
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!selectedClassId || archived}
                    onClick={() => {
                      setActionsMenuOpen(false);
                      navigate(`/classes/${selectedClassId}/quizzes/new`);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 dark:text-slate-200 dark:hover:bg-[#1D2738]"
                  >
                    <FilePlus2 className="h-4 w-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                    <span>Tạo đề thi</span>
                  </button>
                </div>
              )}
            </div>

            <Button
              variant="primary"
              disabled={!hasScope || !topicsQuery.isSuccess}
              onClick={() => navigate(buildEditorUrl())}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Thêm câu hỏi mới
            </Button>
          </div>
        </div>
      </section>

      {archived && <ArchivedClassNotice />}
      {teachingClasses.length === 0 ? (
        <EmptyState
          title="Chưa có lớp học nào"
          description="Bạn chưa có lớp học nào. Hãy tạo lớp học trước để quản lý ngân hàng câu hỏi riêng của lớp."
          action={<Button variant="primary" onClick={() => navigate('/classes')}>Đi tới danh sách lớp</Button>}
        />
      ) : (
        <>

      {/* Segmented Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Chế độ xem ngân hàng câu hỏi" className="inline-flex max-w-full rounded-xl border border-slate-200/80 bg-white p-1 dark:border-[#242B35] dark:bg-[#131A24]">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'questions'}
            onClick={() => setActiveTab('questions')}
            className={`rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-all ${
              activeTab === 'questions'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#1D2738] dark:hover:text-white'
            }`}
          >
            Danh sách câu hỏi ({filteredQuestions.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'topics'}
            onClick={() => setActiveTab('topics')}
            className={`rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-all ${
              activeTab === 'topics'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#1D2738] dark:hover:text-white'
            }`}
          >
            Cây chủ đề &amp; Tiên quyết ({topicsQuery.data?.length ?? 0})
          </button>
        </div>
      </div>

      {activeTab === 'topics' ? (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] dark:border-[#242B35] dark:bg-[#131A24]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-[#202733]">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Cây chủ đề {topicsQuery.isSuccess && <>({topicsQuery.data.length})</>}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Cấu trúc phân cấp chủ đề và kiến thức tiên quyết cho môn {activeSubject?.name ?? ''}.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button disabled={!hasScope} size="sm" variant="secondary" onClick={() => setTopicModal(true)}>+ Chủ đề</Button>
              <Button disabled={!hasScope} size="sm" variant="soft" onClick={() => { setDagErr(null); setPrereqModal(true); }}>+ Kiến thức tiên quyết</Button>
            </div>
          </div>
          {topicsQuery.isError ? <QueryError query={topicsQuery} label="chủ đề" /> : topicsQuery.isLoading ? (
            <Skeleton className="mt-4 h-40 w-full" />
          ) : (topicsQuery.data ?? []).length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">Chưa có chủ đề nào cho môn này.</p>
          ) : (
            <ul className="mt-4 space-y-2 text-sm">
              {(topicsQuery.data ?? []).map((t) => (
                <li
                  key={t.id}
                  style={{ paddingLeft: `${Math.min(t.depth - 1, 3) * 20 + 12}px` }}
                  className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/50 py-2.5 pr-3 hover:bg-indigo-50/40 transition-colors"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-indigo-500" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate font-medium text-slate-800" title={t.name}>{t.name}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {!archived && <Link
                      to={buildEditorUrl(t.id)}
                      className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100"
                    >
                      + Thêm câu hỏi
                    </Link>}
                    <span className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 font-mono-num text-[11px] font-semibold text-slate-600">
                      Mức {t.depth}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <section className="space-y-4">
          {/* Pill Filter Bar */}
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-[#242B35] dark:bg-[#131A24] lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Lọc theo độ khó">
              {(
                [
                  ['ALL', 'Tất cả độ khó'],
                  ['1', 'Dễ'],
                  ['2', 'Trung bình'],
                  ['3+', 'Khó (3+)'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setQFilterDiff(val)}
                  className={`rounded-lg px-2.5 py-2 text-xs font-semibold transition-all ${
                    qFilterDiff === val
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200/75 hover:text-slate-900 dark:bg-[#151C27] dark:text-slate-300 dark:hover:bg-[#1D2738]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="grid min-w-0 grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap">
              <div className="relative col-span-2 min-w-0 sm:w-56">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  type="text"
                  aria-label="Tìm nội dung câu hỏi"
                  value={qSearch}
                  onChange={(e) => setQSearch(e.target.value)}
                  placeholder="Tìm nội dung câu hỏi…"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/50 pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#0F141D] dark:text-slate-100"
                />
              </div>
              <select
                id="q-filter-type"
                aria-label="Loại câu hỏi"
                value={qFilterType}
                onChange={(e) => setQFilterType(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-slate-50/50 px-3 text-sm font-medium text-slate-700 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
              >
                <option value="ALL">Tất cả loại câu</option>
                <option value="SINGLE_CHOICE">Trắc nghiệm 1 đáp án</option>
                <option value="MULTI_CHOICE">Nhiều đáp án</option>
                <option value="TRUE_FALSE">Đúng / Sai</option>
                <option value="TRUE_FALSE_GROUP">Đúng / Sai nhiều ý</option>
                <option value="MATCHING">Ghép nối cặp</option>
                <option value="FILL_BLANK">Điền chỗ trống</option>
                <option value="ORDERING">Sắp xếp thứ tự</option>
                <option value="SHORT_ANSWER">Tự luận ngắn</option>
                <option value="ESSAY">Tự luận dài</option>
                <option value="FILE_UPLOAD">Nộp tệp bài làm</option>
              </select>
            </div>
          </div>

          {questionsQuery.isError ? <QueryError query={questionsQuery} label="ngân hàng câu hỏi" /> : questionsQuery.isLoading ? (
            <ListSkeleton />
          ) : filteredQuestions.length === 0 ? (
            questionsQuery.data?.length ? (
              <EmptyState title="Không tìm thấy câu hỏi" description="Thử đổi từ khóa hoặc bộ lọc tìm kiếm."
                action={<Button variant="secondary" onClick={() => {
                  setQFilterDiff('ALL');
                  setQFilterType('ALL');
                  setQSearch('');
                }}>Xóa bộ lọc</Button>} />
            ) : (
              <EmptyState
                title="Chưa có câu hỏi"
                description="Thêm câu hỏi đầu tiên cho lớp học này."
                action={<Button variant="soft" disabled={archived} onClick={() => navigate(buildEditorUrl())}>Tạo câu hỏi</Button>}
              />
            )
          ) : (
            <div className="space-y-3">
              {filteredQuestions.map((q) => (
                <div
                  key={q.id}
                  className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs transition-colors hover:border-indigo-200/80 hover:bg-slate-50/40 dark:border-[#242B35] dark:bg-[#131A24] dark:hover:border-indigo-500/35 dark:hover:bg-[#161F2D] sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-300">
                        {formatQuestionTypeLabel(resolveInteractionType(q.interactionType, q.type))}
                      </span>
                      <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-600 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-300">
                        Độ khó {q.difficulty}
                      </span>
                    </div>
                    <Link
                      to={buildQuestionDetailUrl(q.id)}
                      className="line-clamp-2 block text-[15px] font-medium leading-relaxed text-slate-900 transition-colors hover:text-indigo-700 dark:text-slate-100 dark:hover:text-indigo-300"
                    >
                      {getRichContentSummary(q.content)}
                    </Link>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Link
                      to={buildQuestionDetailUrl(q.id)}
                      aria-label="Xem chi tiết câu hỏi"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200/80 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-700 transition hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Xem
                    </Link>
                    {!archived && (
                      <>
                        <Link
                          to={buildQuestionDetailUrl(q.id, true)}
                          aria-label="Chỉnh sửa câu hỏi"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200/80 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700 transition hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Sửa
                        </Link>
                        <button
                          type="button"
                          aria-label="Lưu trữ câu hỏi"
                          onClick={() => setArchiving(q)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200/80 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Lưu trữ
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      </>
      )}

      <ConfirmDialog open={!!archiving} title="Lưu trữ câu hỏi?" danger confirmLabel="Lưu trữ"
        description={<>Câu hỏi “{archiving?.content}” sẽ không còn trong danh sách chọn cho đề mới.</>}
        onClose={() => setArchiving(null)} loading={archiveMut.isPending}
        onConfirm={() => archiving && archiveMut.mutate(archiving.id)} />
      <Modal
        open={topicModal}
        onClose={() => setTopicModal(false)}
        title="Thêm chủ đề mới"
        footer={
          <>
            <Button variant="secondary" onClick={() => setTopicModal(false)}>Hủy</Button>
            <Button loading={createTopicMut.isPending} onClick={() => createTopicMut.mutate()}>Lưu chủ đề</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input label="Tên chủ đề" value={tName} onChange={(e) => setTName(e.target.value)} placeholder="Hàm số bậc hai…" required />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="t-parent" className="text-sm font-medium text-[#0F172A]">Chủ đề cha (tùy chọn)</label>
            <select id="t-parent" value={tParent} onChange={(e) => setTParent(e.target.value)} className="h-10 rounded-lg border border-[#CBD5E1] px-3 text-sm">
              <option value="">Cấp gốc (Mức 1)</option>
              {(topicsQuery.data ?? []).filter((t) => t.depth < 4).map((t) => (
                <option key={t.id} value={t.id}>{t.name} (Mức {t.depth})</option>
              ))}
            </select>
          </div>
        </div>
      </Modal>

      <Modal
        open={prereqModal}
        onClose={() => setPrereqModal(false)}
        title="Thiết lập kiến thức cần học trước"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPrereqModal(false)}>Hủy</Button>
            <Button loading={addEdgeMut.isPending} onClick={() => addEdgeMut.mutate()}>Lưu điều kiện học trước</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="edge-topic" className="text-sm font-medium text-[#0F172A]">Chủ đề đích</label>
            <select id="edge-topic" value={edgeTopic} onChange={(e) => setEdgeTopic(e.target.value)} className="h-10 rounded-lg border border-[#CBD5E1] px-3 text-sm">
              <option value="">Chọn chủ đề…</option>
              {(topicsQuery.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="edge-pre" className="text-sm font-medium text-[#0F172A]">Yêu cầu nắm vững trước (Tiên quyết)</label>
            <select id="edge-pre" value={edgePrereq} onChange={(e) => setEdgePrereq(e.target.value)} className="h-10 rounded-lg border border-[#CBD5E1] px-3 text-sm">
              <option value="">Chọn chủ đề tiên quyết…</option>
              {(topicsQuery.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          {dagErr && <p role="alert" className="text-xs font-medium text-[#B91C1C]">{dagErr}</p>}
        </div>
      </Modal>

      <CloneQuestionsModal
        open={cloneModalOpen}
        targetClassId={selectedClassId}
        targetClassName={selectedClass?.name ?? ''}
        targetSubjectId={activeSubjectId}
        targetSubjectName={resolvedSubjectLabel}
        onClose={() => setCloneModalOpen(false)}
        onCloned={() => {
          void qc.invalidateQueries({ queryKey: ['questions', 'class', selectedClassId] });
        }}
      />

      <ImportQuestionsModal
        open={importModalOpen}
        context="question-bank"
        classId={selectedClassId}
        className={selectedClass?.name ?? ''}
        subjectId={activeSubjectId}
        topics={topicsQuery.data ?? []}
        onClose={() => setImportModalOpen(false)}
        onCommitted={() => {
          void qc.invalidateQueries({ queryKey: ['questions', 'class', selectedClassId] });
          void qc.invalidateQueries({ queryKey: ['questions'] });
        }}
      />
    </div>
  );
}
