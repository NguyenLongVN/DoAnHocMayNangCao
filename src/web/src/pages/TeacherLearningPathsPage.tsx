import { formatSourceLabel, formatPathItemTypeLabel } from '../lib/displayLabels';
import {
  parseLearningPathSummary,
  resolvePedagogicalGroup,
  type PedagogicalGroup,
} from '../lib/learningPathSummary';
import { QueryError } from '../components/ui/QueryError';
import React, { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Edit3,
  Plus,
  Trash2,
  XCircle,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { useBackNavigation } from '../lib/navigation';
import { formatStatusLabel } from '../lib/displayLabels';
import { formatDateTimeVi } from '../lib/pkce';
import { useToastStore } from '../stores/toastStore';
import type { ClassItemDto } from '../components/layout/AppShell';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../components/ui/Primitives';
import { ConfirmDialog, Modal } from '../components/ui/Modal';

interface LearningPathRow {
  id: string;
  studentId: string;
  classId: string;
  title: string;
  goalSummary?: string | null;
  status: 'DRAFT' | 'PUBLISHED' | 'REJECTED' | 'SUPERSEDED';
  source: string;
  publishedAt?: string | null;
  createdAt: string;
  rowVersion: number;
  isStale?: boolean;
  masteryDrift?: number;
  items: EditItemDraft[];
}

interface TopicDto {
  id: string;
  name: string;
  depth: number;
}

interface EditItemDraft {
  topicId: string;
  id?: string;
  title?: string;
  targetMaterialId?: string | null;
  targetQuizId?: string | null;
  status?: string;
  itemType: 'REVIEW_MATERIAL' | 'PRACTICE_QUIZ' | 'REMEDIAL_ASSIGNMENT';
  pedagogicalGroup?: PedagogicalGroup | null;
  priorityOrder: number;
  reason: string;
}

export function TeacherLearningPathsPage() {
  const { classId = '' } = useParams();
  const backNav = useBackNavigation(classId ? `/classes/${classId}` : '/classes');
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const [filter, setFilter] = useState<string>('ALL');
  const [editingPath, setEditingPath] = useState<LearningPathRow | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editGoal, setEditGoal] = useState('');
  const [editItems, setEditItems] = useState<EditItemDraft[]>([]);
  const [removeIndex, setRemoveIndex] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<LearningPathRow | null>(null);

  const classQuery = useQuery({
    queryKey: ['class', classId],
    enabled: Boolean(classId),
    queryFn: () => apiFetch<ClassItemDto>(`/api/v1/classes/${classId}`),
  });

  const archived = classQuery.data?.status === 'ARCHIVED';
  const subjectId = classQuery.data?.subjectId ?? '';

  const membersQuery = useQuery({
    queryKey: ['class-members', classId],
    enabled: Boolean(classId),
    queryFn: () => apiFetch<Array<{ user_id: string; full_name: string; email: string }>>(`/api/v1/classes/${classId}/members`),
  });

  const studentNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of membersQuery.data ?? []) {
      map.set(m.user_id, m.full_name || m.email);
    }
    return map;
  }, [membersQuery.data]);

  const topicsQuery = useQuery({
    queryKey: ['topics', subjectId],
    enabled: Boolean(subjectId),
    queryFn: () => apiFetch<TopicDto[]>(`/api/v1/topics?subjectId=${subjectId}`),
  });

  const pathsQuery = useQuery({
    queryKey: ['class-learning-paths', classId],
    enabled: Boolean(classId),
    queryFn: () => apiFetch<LearningPathRow[]>(`/api/v1/classes/${classId}/learning-paths`),
  });

  const publishMut = useMutation({
    mutationFn: (pathId: string) =>
      apiFetch<{ path: LearningPathRow }>(
        `/api/v1/learning-paths/${pathId}/publish`,
        { method: 'POST' },
      ),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã duyệt và gửi lộ trình cho học sinh' });
      void qc.invalidateQueries({ queryKey: ['class-learning-paths', classId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể duyệt lộ trình',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const rejectMut = useMutation({
    mutationFn: (pathId: string) =>
      apiFetch(`/api/v1/learning-paths/${pathId}/reject`, { method: 'POST' }),
    onSuccess: () => {
      setRejecting(null);
      pushToast({ tone: 'info', title: 'Đã từ chối bản nháp lộ trình' });
      void qc.invalidateQueries({ queryKey: ['class-learning-paths', classId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Lỗi từ chối lộ trình',
        description: isApiError(e) ? e.message : '',
      }),
  });

  const saveEditMut = useMutation({
    mutationFn: async () => {
      if (!editingPath) return;
      const body = {
        title: editTitle.trim(),
        goalSummary: editGoal.trim() || null,
        items: editItems === editingPath.items ? undefined : editItems.map((i, idx) => ({
          id: i.id,
          targetMaterialId: i.targetMaterialId,
          targetQuizId: i.targetQuizId,
          topicId: i.topicId,
          itemType: i.itemType,
          priorityOrder: idx + 1,
          reason: i.reason?.trim() || null,
        })),
        rowVersion: editingPath.rowVersion,
      };
      return apiFetch(`/api/v1/learning-paths/${editingPath.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã lưu thay đổi lộ trình' });
      setEditingPath(null);
      void qc.invalidateQueries({ queryKey: ['class-learning-paths', classId] });
    },
    onError: (e) => {
      if (isApiError(e) && e.statusCode === 409) {
        pushToast({
          tone: 'warning',
          title: 'Xung đột phiên bản (409)',
          description: 'Lộ trình vừa được cập nhật ở nơi khác. Đang tải lại danh sách.',
        });
        setEditingPath(null);
        void qc.invalidateQueries({ queryKey: ['class-learning-paths', classId] });
        return;
      }
      pushToast({
        tone: 'error',
        title: 'Không thể lưu chỉnh sửa',
        description: isApiError(e) ? e.message : '',
      });
    },
  });

  const openEditModal = (lp: LearningPathRow) => {
    const items = lp.items ?? [];
    setEditingPath({ ...lp, items });
    setEditTitle(lp.title);
    setEditGoal(parseLearningPathSummary(lp.goalSummary).summary);
    setEditItems(items);
    setRemoveIndex(null);
  };

  const rows = useMemo(() => {
    const all = pathsQuery.data ?? [];
    if (filter === 'ALL') return all;
    return all.filter((p) => p.status === filter);
  }, [pathsQuery.data, filter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            to={backNav.to}
            onClick={backNav.onClick}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:underline"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại lớp học
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-[#0F172A]">Duyệt lộ trình học tập AI</h1>
        </div>

        <div className="flex flex-wrap gap-1.5 rounded-lg border border-[#E2E8F0] bg-white p-1">
          {['ALL', 'DRAFT', 'PUBLISHED', 'REJECTED', 'SUPERSEDED'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setFilter(st)}
              className={`rounded-md px-3 py-1 text-xs font-semibold ${
                filter === st ? 'bg-[#1D4ED8] text-white' : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {formatStatusLabel(st)}
            </button>
          ))}
        </div>
      </div>

      <ConfirmDialog open={!!rejecting} onClose={() => setRejecting(null)} danger
        title="Từ chối lộ trình?" confirmLabel="Từ chối lộ trình"
        description={<>Bản nháp “{rejecting?.title}” sẽ bị từ chối và không gửi cho học sinh.</>}
        loading={rejectMut.isPending} onConfirm={() => rejecting && rejectMut.mutate(rejecting.id)} />

      {archived && <p role="status">Lớp đã lưu trữ. Bạn chỉ có thể xem lộ trình.</p>}
      {pathsQuery.isError ? <QueryError query={pathsQuery} label="lộ trình" /> : pathsQuery.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Không có lộ trình nào"
          description="Khi học sinh nộp bài kiểm tra và hệ thống AI hoàn tất phân tích, bản nháp sẽ xuất hiện tại đây để bạn phê duyệt."
        />
      ) : (
        <div className="space-y-3">
          {rows.map((lp) => {
            const parsedGoal = parseLearningPathSummary(lp.goalSummary);
            return (
            <div
              key={lp.id}
              className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone={
                      lp.status === 'PUBLISHED'
                        ? 'success'
                        : lp.status === 'DRAFT'
                          ? 'warning'
                          : lp.status === 'REJECTED'
                            ? 'danger'
                            : 'neutral'
                    }
                  >
                    {formatStatusLabel(lp.status)}
                  </Badge>
                  <Badge tone="info">
                    {formatSourceLabel(lp.source)}
                  </Badge>
                  <span className="font-semibold text-[#0F172A]">{lp.title}</span>
                </div>
                <span className="text-xs text-[#64748B]">
                  Học sinh: <strong className="text-[#0F172A]">{studentNameMap.get(lp.studentId) ?? 'Học sinh lớp'}</strong> • Tạo: {formatDateTimeVi(lp.createdAt)}
                </span>
              </div>

              {parsedGoal.summary && (
                <p className="text-sm text-[#475569] line-clamp-3">{parsedGoal.summary}</p>
              )}

              {(parsedGoal.strengths.length > 0 || parsedGoal.weaknesses.length > 0) && (
                <div className="grid gap-2 sm:grid-cols-2 text-xs">
                  {parsedGoal.strengths.length > 0 && (
                    <div className="rounded-lg bg-[#DCFCE7]/50 p-2.5 text-[#14532D]">
                      <p className="font-semibold">Điểm mạnh nổi bật</p>
                      <ul className="mt-1 list-disc pl-4 space-y-0.5">
                        {parsedGoal.strengths.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {parsedGoal.weaknesses.length > 0 && (
                    <div className="rounded-lg bg-[#FEE2E2]/50 p-2.5 text-[#7F1D1D]">
                      <p className="font-semibold">Điểm cần ưu tiên bổ sung</p>
                      <ul className="mt-1 list-disc pl-4 space-y-0.5">
                        {parsedGoal.weaknesses.map((w, idx) => (
                          <li key={w.topicId ?? idx}>
                            {w.topicName ? <strong>{w.topicName}: </strong> : null}
                            {w.explanation}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {lp.status === 'DRAFT' && <>
                <ol className="list-decimal space-y-2 pl-5 text-sm">
                  {lp.items?.map(item => {
                    const group = resolvePedagogicalGroup(item.topicId, item.pedagogicalGroup, parsedGoal.stepGroups);
                    return (
                    <li key={item.id ?? item.priorityOrder}>
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <Badge tone={group === 'ADD' ? 'danger' : 'warning'}>
                          {group === 'ADD' ? 'Cần bổ sung' : 'Cần củng cố'}
                        </Badge>
                        <strong>{formatPathItemTypeLabel(item.itemType)}</strong> · {item.title ?? topicsQuery.data?.find(t => t.id === item.topicId)?.name}
                      </span>
                      {item.reason && <p className="text-slate-600">{item.reason}</p>}
                    </li>
                    );
                  })}
                </ol>
                {!lp.items?.length && <p>Bản nháp chưa có chặng học tập.</p>}
                {lp.isStale && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  Dữ liệu đã cũ. Mức độ nắm vững đã thay đổi {lp.masteryDrift != null ? (lp.masteryDrift * 100).toLocaleString('vi-VN') : 'hơn 5'} điểm phần trăm kể từ khi tạo bản nháp. Hãy xem lại các chặng trước khi xuất bản.
                </p>}
              </>}
              <div className="flex flex-wrap gap-2 pt-1">
                {!archived && lp.status === 'DRAFT' && (
                  <>
                    <Button
                      size="sm"
                      loading={publishMut.isPending}
                      onClick={() => publishMut.mutate(lp.id)}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      {lp.isStale ? 'Vẫn xuất bản' : 'Duyệt & Xuất bản'}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => openEditModal(lp)}>
                      <Edit3 className="h-4 w-4" aria-hidden="true" />
                      Chỉnh sửa
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      loading={rejectMut.isPending}
                      onClick={() => setRejecting(lp)}
                    >
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                      Từ chối
                    </Button>
                  </>
                )}
                {!archived && lp.status === 'PUBLISHED' && (
                  <Button variant="secondary" size="sm" onClick={() => openEditModal(lp)}>
                    <Edit3 className="h-4 w-4" aria-hidden="true" />
                    Chỉnh sửa nội dung
                  </Button>
                )}
              </div>
            </div>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(editingPath)}
        onClose={() => setEditingPath(null)}
        title="Chỉnh sửa lộ trình học tập"
        maxWidth="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditingPath(null)}>
              Hủy
            </Button>
            <Button disabled={!editTitle.trim() || editItems.some(i => !i.topicId)} loading={saveEditMut.isPending} onClick={() => saveEditMut.mutate()}>
              Lưu chỉnh sửa
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            label="Tiêu đề lộ trình"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            required
          />
          <Textarea
            label="Tóm tắt mục tiêu"
            rows={3}
            value={editGoal}
            onChange={(e) => setEditGoal(e.target.value)}
          />

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-[#0F172A]">Các chặng ôn tập</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  setEditItems((prev) => [
                    ...prev,
                    {
                      topicId: '',
                      itemType: 'REVIEW_MATERIAL',
                      priorityOrder: prev.length + 1,
                      reason: '',
                    },
                  ])
                }
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Thêm chặng
              </Button>
            </div>

            {editItems.map((it, idx) => (
              <div
                key={it.id ?? idx}
                className="grid gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 sm:grid-cols-6"
              >
                <div className="sm:col-span-2">
                  <select
                    value={it.topicId}
                    onChange={(e) =>
                      setEditItems((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, topicId: e.target.value } : row)),
                      )
                    }
                    className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-white px-2 text-xs"
                    aria-label={`Chủ đề chặng ${idx + 1}`}
                  >
                    <option value="">-- Chọn chủ đề --</option>
                    {it.topicId && !topicsQuery.data?.some(t => t.id === it.topicId) && (
                      <option value={it.topicId}>{it.title ?? 'Chủ đề hiện tại'}</option>
                    )}
                    {(topicsQuery.data ?? []).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <select
                    value={it.itemType}
                    onChange={(e) =>
                      setEditItems((prev) =>
                        prev.map((row, i) =>
                          i === idx
                            ? { ...row, itemType: e.target.value as EditItemDraft['itemType'] }
                            : row,
                        ),
                      )
                    }
                    className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-white px-2 text-xs"
                    aria-label={`Loại chặng ${idx + 1}`}
                  >
                    <option value="REVIEW_MATERIAL">Ôn tập học liệu</option>
                    <option value="PRACTICE_QUIZ">Luyện tập trắc nghiệm</option>
                    <option value="REMEDIAL_ASSIGNMENT">Bài tập bổ sung</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <input
                    value={it.reason ?? ''}
                    onChange={(e) =>
                      setEditItems((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, reason: e.target.value } : row)),
                      )
                    }
                    placeholder="Lý do / ghi chú cho học sinh…"
                    className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-white px-2 text-xs"
                  />
                </div>
                <div className="flex justify-end">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setRemoveIndex(idx)}
                    aria-label="Xóa chặng"
                  >
                    <Trash2 className="h-4 w-4 text-[#B91C1C]" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </Modal>
      <ConfirmDialog open={removeIndex !== null} title="Xóa chặng học tập?"
        description={`Khi lưu, chặng ${(removeIndex ?? 0) + 1} và tiến độ của học sinh ở chặng này sẽ bị xóa.`}
        confirmLabel="Xóa chặng" danger onClose={() => setRemoveIndex(null)}
        onConfirm={() => {
          setEditItems(prev => prev.filter((_, i) => i !== removeIndex));
          setRemoveIndex(null);
        }}
      />
    </div>
  );
}
