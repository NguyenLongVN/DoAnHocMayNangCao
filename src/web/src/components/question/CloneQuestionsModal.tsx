import { teacherName } from '../class/ManagementClasses';
import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Search } from 'lucide-react';
import { apiFetch, isApiError } from '../../lib/api-client';
import { formatQuestionTypeLabel } from '../../lib/displayLabels';
import { getRichContentSummary } from '../../lib/richContent';
import { resolveInteractionType } from '../../types/interaction';
import { useAuthStore } from '../../stores/authStore';
import { useToastStore } from '../../stores/toastStore';
import { Badge, Button, EmptyState, Skeleton } from '../ui/Primitives';
import { Modal } from '../ui/Modal';
import { QueryError } from '../ui/QueryError';

interface ClassOptionDto {
  id: string;
  subjectId: string;
  subjectName?: string | null;
  ownerTeacherId?: string;
  name: string;
  status: string;
  membershipStatus?: string;
}

interface SourceQuestionDto {
  id: string;
  type: string;
  interactionType?: string | null;
  content: string;
  difficulty: number;
  status: string;
}

interface CloneQuestionsResponse {
  copiedCount: number;
  sourceClassId: string;
  targetClassId: string;
  copiedQuestionIds: string[];
}

interface CloneQuestionsModalProps {
  open: boolean;
  targetClassId: string;
  targetClassName: string;
  targetSubjectId: string;
  targetSubjectName?: string;
  onClose: () => void;
  onCloned: () => void;
}

export function CloneQuestionsModal({
  open,
  targetClassId,
  targetClassName,
  targetSubjectId,
  targetSubjectName,
  onClose,
  onCloned,
}: CloneQuestionsModalProps) {
  const user = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const [sourceClassId, setSourceClassId] = useState('');
  const [search, setSearch] = useState('');
  const [filterDiff, setFilterDiff] = useState<'ALL' | '1' | '2' | '3+'>('ALL');
  const [filterType, setFilterType] = useState('ALL');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const isAdmin = user?.sysRole === 'ADMIN';
  const classesQuery = useQuery({
    queryKey: ['classes', isAdmin ? 'admin-all' : 'mine'],
    queryFn: () =>
      apiFetch<ClassOptionDto[]>('/api/v1/classes'),
    enabled: open,
  });

  const eligibleSourceClasses = useMemo(
    () =>
      (classesQuery.data ?? []).filter(
        (c) =>
          c.id !== targetClassId &&
          c.subjectId === targetSubjectId &&
          (isAdmin || c.membershipStatus !== 'PENDING') &&
          (isAdmin || !c.ownerTeacherId || c.ownerTeacherId === user?.id),
      ),
    [classesQuery.data, isAdmin, targetClassId, targetSubjectId, user?.id],
  );

  const effectiveSourceClassId = useMemo(() => {
    if (sourceClassId && eligibleSourceClasses.some((c) => c.id === sourceClassId)) {
      return sourceClassId;
    }
    return eligibleSourceClasses[0]?.id ?? '';
  }, [sourceClassId, eligibleSourceClasses]);

  useEffect(() => {
    if (!open) {
      setSourceClassId('');
      setSearch('');
      setFilterDiff('ALL');
      setFilterType('ALL');
      setSelectedIds(new Set());
    }
  }, [open]);

  const sourceQuestionsQuery = useQuery({
    queryKey: ['questions', 'class', effectiveSourceClassId, 'clone-picker'],
    queryFn: () =>
      apiFetch<SourceQuestionDto[]>(`/api/v1/questions?classId=${encodeURIComponent(effectiveSourceClassId)}`),
    enabled: open && Boolean(effectiveSourceClassId),
  });

  const filteredQuestions = useMemo(() => {
    return (sourceQuestionsQuery.data ?? []).filter((q) => {
      if (q.status === 'ARCHIVED') return false;
      const normType = resolveInteractionType(q.interactionType, q.type);
      if (filterType !== 'ALL') {
        if (filterType === 'SINGLE' || filterType === 'MULTI' || filterType === 'SHORT') {
          if (q.type !== filterType) return false;
        } else if (normType !== filterType) {
          return false;
        }
      }
      if (filterDiff === '1' && q.difficulty !== 1) return false;
      if (filterDiff === '2' && q.difficulty !== 2) return false;
      if (filterDiff === '3+' && q.difficulty < 3) return false;
      if (search.trim() && !getRichContentSummary(q.content).toLowerCase().includes(search.trim().toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [sourceQuestionsQuery.data, filterType, filterDiff, search]);

  const allFilteredSelected =
    filteredQuestions.length > 0 && filteredQuestions.every((q) => selectedIds.has(q.id));

  const toggleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filteredQuestions.forEach((q) => next.delete(q.id));
      } else {
        filteredQuestions.forEach((q) => next.add(q.id));
      }
      return next;
    });
  };

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const cloneMut = useMutation({
    mutationFn: () =>
      apiFetch<CloneQuestionsResponse>('/api/v1/questions/clone-from-class', {
        method: 'POST',
        body: JSON.stringify({
          sourceClassId: effectiveSourceClassId,
          targetClassId,
          questionIds: Array.from(selectedIds),
        }),
      }),
    onSuccess: (res) => {
      pushToast({
        tone: 'success',
        title: `Đã sao chép ${res.copiedCount} câu hỏi sang lớp ${targetClassName}`,
      });
      void qc.invalidateQueries({ queryKey: ['questions', 'class', targetClassId] });
      onCloned();
      onClose();
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Không thể sao chép câu hỏi',
        description: isApiError(err) ? err.message : 'Vui lòng thử lại sau.',
      });
    },
  });

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!cloneMut.isPending) onClose();
      }}
      title="Sao chép câu hỏi từ lớp khác"
      maxWidth="max-w-3xl"
      footer={
        <>
          <Button variant="secondary" disabled={cloneMut.isPending} onClick={onClose}>
            Hủy
          </Button>
          <Button
            variant="primary"
            disabled={selectedIds.size === 0 || !effectiveSourceClassId || cloneMut.isPending}
            loading={cloneMut.isPending}
            onClick={() => cloneMut.mutate()}
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
            Sao chép sang lớp hiện tại
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-600 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-300">
          Lớp đích: <strong className="text-slate-900 dark:text-white">{targetClassName}</strong>
          {targetSubjectName ? <> · Môn <strong>{targetSubjectName}</strong></> : null}
          . Bản sao sẽ độc lập hoàn toàn với lớp nguồn.
        </div>

        {classesQuery.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : classesQuery.isError ? (
          <QueryError query={classesQuery} label="danh sách lớp" />
        ) : eligibleSourceClasses.length === 0 ? (
          <EmptyState
            title="Chưa có lớp nguồn phù hợp"
            description={`Hiện bạn chưa có lớp học nào khác cùng môn ${targetSubjectName || 'này'} để sao chép câu hỏi.`}
          />
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="clone-source-class" className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Chọn lớp nguồn cùng môn
              </label>
              <select
                id="clone-source-class"
                aria-label="Chọn lớp nguồn"
                value={effectiveSourceClassId}
                onChange={(e) => {
                  setSourceClassId(e.target.value);
                  setSelectedIds(new Set());
                }}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#131A24] dark:text-slate-100"
              >
                {eligibleSourceClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}{isAdmin && ' — ' + teacherName(c)}
                    {c.status === 'ARCHIVED' ? ' (Đã lưu trữ)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/80 bg-white p-3 dark:border-[#282E36] dark:bg-[#121822]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <input
                    type="text"
                    aria-label="Tìm câu hỏi lớp nguồn"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Tìm nhanh theo nội dung câu hỏi…"
                    className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50/60 pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
                  />
                </div>
                <select
                  aria-label="Lọc độ khó lớp nguồn"
                  value={filterDiff}
                  onChange={(e) => setFilterDiff(e.target.value as 'ALL' | '1' | '2' | '3+')}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-200"
                >
                  <option value="ALL">Mọi độ khó</option>
                  <option value="1">Dễ</option>
                  <option value="2">Trung bình</option>
                  <option value="3+">Khó (3+)</option>
                </select>
                <select
                  aria-label="Lọc loại câu lớp nguồn"
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-200"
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

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 dark:border-[#242B35]">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    disabled={filteredQuestions.length === 0}
                    onChange={toggleSelectAllFiltered}
                    className="h-4 w-4 accent-indigo-600"
                  />
                  Chọn tất cả ({filteredQuestions.length} câu đang hiển thị)
                </label>
                <Badge tone={selectedIds.size > 0 ? 'info' : 'neutral'}>
                  Đã chọn {selectedIds.size} câu hỏi
                </Badge>
              </div>
            </div>

            {sourceQuestionsQuery.isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : sourceQuestionsQuery.isError ? (
              <QueryError query={sourceQuestionsQuery} label="câu hỏi lớp nguồn" />
            ) : filteredQuestions.length === 0 ? (
              <EmptyState
                title="Không có câu hỏi phù hợp"
                description="Lớp nguồn chưa có câu hỏi hoặc không khớp bộ lọc hiện tại."
              />
            ) : (
              <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
                {filteredQuestions.map((q) => {
                  const checked = selectedIds.has(q.id);
                  return (
                    <label
                      key={q.id}
                      className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${
                        checked
                          ? 'border-indigo-300 bg-indigo-50/70 dark:border-indigo-500/50 dark:bg-indigo-950/35'
                          : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-[#242B35] dark:bg-[#131A24] dark:hover:bg-[#151C27]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleItem(q.id)}
                        className="mt-1 h-4 w-4 shrink-0 accent-indigo-600"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                          <Badge tone="info">{formatQuestionTypeLabel(resolveInteractionType(q.interactionType, q.type))}</Badge>
                          <Badge tone="neutral">Độ khó {q.difficulty}</Badge>
                        </div>
                        <p className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                          {getRichContentSummary(q.content)}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
