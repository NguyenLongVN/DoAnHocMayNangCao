import { QueryError } from '../components/ui/QueryError';
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Pencil, Plus, Search, ShieldCheck, Trash2 } from 'lucide-react';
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
  const isAdmin = user?.sysRole === 'ADMIN';
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();
  const navigate = useNavigate();

  const [subjectId, setSubjectId] = useState('');
  const [topicModal, setTopicModal] = useState(false);
  const [prereqModal, setPrereqModal] = useState(false);

  const [tName, setTName] = useState('');
  const [tParent, setTParent] = useState('');
  const [edgeTopic, setEdgeTopic] = useState('');
  const [edgePrereq, setEdgePrereq] = useState('');
  const [dagErr, setDagErr] = useState<string | null>(null);

  const [qFilterType, setQFilterType] = useState('ALL');
  const [qFilterDiff, setQFilterDiff] = useState<'ALL' | '1' | '2' | '3+'>('ALL');
  const [visibility, setVisibility] = useState('ALL');
  const [qSearch, setQSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'questions' | 'topics'>('questions');

  const subjectsQuery = useQuery({
    queryKey: ['subjects', 'mine'],
    queryFn: () => apiFetch<SubjectDto[]>('/api/v1/subjects?mine=true'),
  });

  const availableSubjects = isAdmin || user?.sysRole === 'TEACHER' ? subjectsQuery.data ?? [] : [];

  const activeSubjectId =
    subjectId && availableSubjects.some((s) => s.id === subjectId)
      ? subjectId
      : availableSubjects[0]?.id || '';

  const topicsQuery = useQuery({
    queryKey: ['topics', activeSubjectId],
    queryFn: () => apiFetch<TopicDto[]>(`/api/v1/subjects/${activeSubjectId}/topics`),
    enabled: Boolean(activeSubjectId),
  });

  const questionsQuery = useQuery({
    queryKey: ['questions', activeSubjectId],
    queryFn: () => apiFetch<QuestionDto[]>(`/api/v1/questions?subjectId=${activeSubjectId}`),
    enabled: Boolean(activeSubjectId),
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
      void qc.invalidateQueries({ queryKey: ['questions', activeSubjectId] });
    },
    onError: () => pushToast({ tone: 'error', title: 'Không thể lưu trữ câu hỏi. Vui lòng thử lại.' }),
  });

  if (subjectsQuery.isError) return <QueryError query={subjectsQuery} label="môn học" />;
  if (subjectsQuery.isLoading) return <Skeleton className="h-44" />;
  if (!activeSubjectId) {
    return (
      <EmptyState
        title="Chưa có môn học nào"
        description={
          isAdmin
            ? 'Hãy thêm môn học trong trang quản trị để quản lý câu hỏi.'
            : 'Bạn cần tạo ít nhất một lớp học để sử dụng Ngân hàng câu hỏi theo môn tương ứng.'
        }
        action={
          !isAdmin ? (
            <Button onClick={() => navigate('/classes')}>Đi tới Lớp học</Button>
          ) : undefined
        }
      />
    );
  }
  const activeSubject = availableSubjects.find((s) => s.id === activeSubjectId);
  const canWrite = isAdmin || activeSubject?.canWrite === true;
  const filteredQuestions = (questionsQuery.data ?? []).filter((q) => {
    if (visibility !== 'ALL' && (q.visibility ?? 'PRIVATE') !== visibility) return false;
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
    <div className="mx-auto max-w-6xl space-y-4">
      <section className="page-heading">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="shrink-0">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[26px]">
                Ngân hàng câu hỏi
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                Soạn câu hỏi và quản lý chủ đề theo môn.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
            <select
              aria-label="Chọn môn học"
              value={activeSubjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="h-10 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            >
              {availableSubjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.code})</option>
              ))}
            </select>
            {!canWrite && (
              <span
                className="inline-flex h-8 items-center rounded-full border border-amber-200 bg-amber-50 px-3 text-xs font-semibold text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200"
              >
                Chỉ xem
              </span>
            )}
            {canWrite && (
              <>
                <Button variant="secondary" onClick={() => setTopicModal(true)}>+ Chủ đề</Button>
                <Button variant="soft" onClick={() => { setDagErr(null); setPrereqModal(true); }}>+ Kiến thức tiên quyết</Button>
                <Button variant="secondary" onClick={() => navigate('/exams?create=1')}>Tạo đề thi</Button>
                <Button
                  variant="primary"
                  disabled={!topicsQuery.isSuccess}
                  onClick={() => navigate(`/question-bank/new?subjectId=${encodeURIComponent(activeSubjectId)}`)}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Thêm câu hỏi mới
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
          <ShieldCheck className="h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true" />
          <span>
            {isAdmin
              ? 'Bạn có thể quản lý câu hỏi của tất cả giáo viên.'
              : !canWrite
                ? 'Chế độ chỉ xem: tất cả lớp thuộc môn học này đã lưu trữ. Khôi phục hoặc tạo lớp đang hoạt động để thêm, sửa hoặc xóa.'
                : <>Bạn có thể sử dụng câu hỏi <strong>Riêng tư</strong> do mình tạo và câu hỏi <strong>Dùng chung</strong> do quản trị viên cung cấp.</>}
          </span>
        </div>
      </section>

      {/* Segmented Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Chế độ xem ngân hàng câu hỏi" className="inline-flex max-w-full rounded-xl border border-slate-200/80 bg-white p-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'questions'}
            onClick={() => setActiveTab('questions')}
            className={`rounded-lg px-3 py-2 text-xs sm:text-sm font-semibold transition-all ${
              activeTab === 'questions'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            Danh sách câu hỏi ({filteredQuestions.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'topics'}
            onClick={() => setActiveTab('topics')}
            className={`rounded-lg px-3 py-2 text-xs sm:text-sm font-semibold transition-all ${
              activeTab === 'topics'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            Cây chủ đề &amp; Tiên quyết ({topicsQuery.data?.length ?? 0})
          </button>
        </div>
      </div>

      {activeTab === 'topics' ? (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Cây chủ đề {topicsQuery.isSuccess && <>({topicsQuery.data.length})</>}</h2>
              <p className="text-xs text-slate-500">Cấu trúc phân cấp chủ đề cho môn {activeSubject?.name ?? ''}.</p>
            </div>
            {canWrite && (
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => setTopicModal(true)}>+ Thêm chủ đề</Button>
                <Button size="sm" variant="soft" onClick={() => { setDagErr(null); setPrereqModal(true); }}>+ Thiết lập tiên quyết</Button>
              </div>
            )}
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
                    {canWrite && (
                      <Link
                        to={`/question-bank/new?subjectId=${encodeURIComponent(activeSubjectId)}&topicId=${encodeURIComponent(t.id)}`}
                        className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100"
                      >
                        + Thêm câu hỏi
                      </Link>
                    )}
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
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200/80 bg-white p-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Lọc theo độ khó">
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
                  className={`rounded-lg px-2 py-2 text-xs font-semibold transition-all ${
                    qFilterDiff === val
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200/75 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="grid min-w-0 grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap">
              <div className="relative col-span-2 min-w-0 sm:w-52">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  type="text"
                  aria-label="Tìm nội dung câu hỏi"
                  value={qSearch}
                  onChange={(e) => setQSearch(e.target.value)}
                  placeholder="Tìm nội dung câu hỏi…"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/50 pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>
              <select
                aria-label="Phạm vi câu hỏi"
                value={visibility}
                onChange={(event) => setVisibility(event.target.value)}
                className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700"
              >
                <option value="ALL">Tất cả phạm vi</option>
                <option value="SHARED">Dùng chung</option>
                <option value="PRIVATE">Riêng tư</option>
              </select>
              <select
                id="q-filter-type"
                aria-label="Loại câu hỏi"
                value={qFilterType}
                onChange={(e) => setQFilterType(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-slate-50/50 px-3 text-sm font-medium text-slate-700 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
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
              <EmptyState title="Không tìm thấy câu hỏi" description="Thử đổi từ khóa hoặc phạm vi tìm kiếm."
                action={<Button variant="secondary" onClick={() => {
                  setVisibility('ALL');
                  setQFilterDiff('ALL');
                  setQFilterType('ALL');
                  setQSearch('');
                }}>Xóa bộ lọc</Button>} />
            ) : (
              <EmptyState
                title="Chưa có câu hỏi"
                description={canWrite ? 'Thêm câu hỏi đầu tiên cho môn học này.' : 'Môn học này hiện chưa có câu hỏi nào.'}
                action={
                  canWrite ? (
                    <Button onClick={() => navigate(`/question-bank/new?subjectId=${encodeURIComponent(activeSubjectId)}`)}>Tạo câu hỏi</Button>
                  ) : undefined
                }
              />
            )
          ) : (
            <div className="record-list">
              {filteredQuestions.map((q) => (
                <div key={q.id} className="flex flex-col justify-between gap-4 p-4 transition-colors hover:bg-slate-50/60 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-slate-600">
                        {formatQuestionTypeLabel(resolveInteractionType(q.interactionType, q.type))} · Độ khó {q.difficulty}
                      </span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        {q.visibility === 'SHARED' ? 'Dùng chung' : 'Riêng tư'}
                      </span>
                    </div>
                    <Link
                      to={`/question-bank/${q.id}`}
                      className="mt-1 block text-[15px] font-medium leading-relaxed text-slate-900 transition-colors hover:text-indigo-700"
                    >
                      {getRichContentSummary(q.content)}
                    </Link>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Link
                      to={`/question-bank/${q.id}`}
                      aria-label="Xem chi tiết câu hỏi"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200/80 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-700 transition hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Xem
                    </Link>
                    {canWrite && (isAdmin || q.createdBy === user?.id) && (
                      <>
                        <Link
                          to={`/question-bank/${q.id}/edit`}
                          aria-label="Chỉnh sửa câu hỏi"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200/80 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700 transition hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Sửa
                        </Link>
                        <button
                          type="button"
                          aria-label="Lưu trữ câu hỏi"
                          onClick={() => setArchiving(q)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200/80 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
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
    </div>
  );
}
