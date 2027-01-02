import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api-client';
import { formatQuestionTypeLabel } from '../../lib/displayLabels';
import { getRichContentSummary } from '../../lib/richContent';
import { Badge, Button, EmptyState, Input, Skeleton } from '../ui/Primitives';
import { Modal } from '../ui/Modal';
import type { AssignmentQuestionDto } from '../../types/assignment';

interface BankQuestionRow {
  id: string;
  type: 'SINGLE' | 'MULTI' | 'SHORT';
  content: string;
  difficulty: number;
  status: string;
  visibility?: string;
}

interface Props {
  open: boolean;
  subjectId: string;
  classId?: string;
  existingSourceIds: Set<string>;
  onClose: () => void;
  onImport: (items: AssignmentQuestionDto[]) => void;
}

export function QuestionBankPickerModal({
  open,
  subjectId,
  classId,
  existingSourceIds,
  onClose,
  onImport,
}: Props) {
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('ALL');
  const [selectedIds, setSelectedIds] = useState<Record<string, number>>({});

  const bankQuery = useQuery({
    queryKey: ['questions', classId ?? '', subjectId],
    enabled: open && Boolean(classId || subjectId),
    queryFn: () =>
      classId
        ? apiFetch<BankQuestionRow[]>(`/api/v1/questions?classId=${classId}`)
        : apiFetch<BankQuestionRow[]>(`/api/v1/questions?subjectId=${subjectId}`),
  });

  const filtered = useMemo(() => {
    return (bankQuery.data ?? []).filter((q) => {
      if (q.status === 'ARCHIVED') return false;
      if (filterType !== 'ALL' && q.type !== filterType) return false;
      if (search.trim() && !q.content.toLowerCase().includes(search.trim().toLowerCase())) return false;
      return true;
    });
  }, [bankQuery.data, filterType, search]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = { ...prev };
      if (next[id] !== undefined) {
        delete next[id];
      } else {
        next[id] = 1;
      }
      return next;
    });
  };

  const handleConfirm = () => {
    const items: AssignmentQuestionDto[] = [];
    for (const q of bankQuery.data ?? []) {
      const pts = selectedIds[q.id];
      if (pts !== undefined && pts > 0) {
        items.push({
          sourceQuestionId: q.id,
          position: 1,
          questionType: q.type,
          content: '', // Backend resolves full snapshot via IQuestionBankSnapshotReader
          maxPoints: pts,
        });
      }
    }
    if (items.length > 0) {
      onImport(items);
    }
    setSelectedIds({});
    onClose();
  };

  const selectedCount = Object.keys(selectedIds).length;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Chọn câu hỏi từ Ngân hàng câu hỏi"
      maxWidth="max-w-3xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button disabled={selectedCount === 0} onClick={handleConfirm}>
            Thêm {selectedCount} câu đã chọn
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <div className="flex-1 min-w-[200px]">
            <Input
              label="Tìm theo nội dung"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nhập từ khóa câu hỏi…"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="qb-pick-type" className="text-sm font-medium text-[#0F172A]">
              Loại câu hỏi
            </label>
            <select
              id="qb-pick-type"
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm"
            >
              <option value="ALL">Tất cả</option>
              <option value="SINGLE">Trắc nghiệm 1 đáp án</option>
              <option value="MULTI">Trắc nghiệm nhiều đáp án</option>
              <option value="SHORT">Trả lời ngắn</option>
            </select>
          </div>
        </div>

        {bankQuery.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="Không tìm thấy câu hỏi phù hợp"
            description="Hãy thử từ khóa khác hoặc tạo câu hỏi mới trực tiếp trong bài tập."
          />
        ) : (
          <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {filtered.map((q) => {
              const checked = selectedIds[q.id] !== undefined;
              const alreadyAdded = existingSourceIds.has(q.id);
              return (
                <div
                  key={q.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${
                    checked ? 'border-[#1D4ED8] bg-[#EFF6FF]' : 'border-[#E2E8F0] bg-white'
                  }`}
                >
                  <label className="flex flex-1 cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={alreadyAdded}
                      onChange={() => toggleSelect(q.id)}
                      className="mt-1 h-4 w-4 accent-[#1D4ED8]"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="info">{formatQuestionTypeLabel(q.type)}</Badge>
                        <Badge tone="neutral">Độ khó {q.difficulty}</Badge>
                        {alreadyAdded && <Badge tone="success">Đã có trong bài</Badge>}
                      </div>
                      <p className="mt-1.5 text-sm text-[#0F172A]">{getRichContentSummary(q.content)}</p>
                    </div>
                  </label>

                  {checked && (
                    <div className="w-24">
                      <Input
                        label="Điểm"
                        type="number"
                        step="0.25"
                        min="0.25"
                        value={selectedIds[q.id]}
                        onChange={(e) =>
                          setSelectedIds((prev) => ({
                            ...prev,
                            [q.id]: Math.max(0.25, Number(e.target.value) || 1),
                          }))
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
