import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { formatQuestionTypeLabel } from '../lib/displayLabels';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import type { ClassItemDto } from '../components/layout/AppShell';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';

interface SubjectDto { id: string; code: string; name: string; }
interface TopicDto { id: string; parentId?: string | null; name: string; slug: string; depth: number; isActive: boolean; }
interface QuestionDto { id: string; type: string; content: string; difficulty: number; version: number; rowVersion: number; status: string; visibility?: string; createdBy?: string; }

export function QuestionBankPage() {
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.sysRole === 'ADMIN';
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const classesQuery = useQuery({
    queryKey: ['classes', 'mine'],
    queryFn: () => apiFetch<ClassItemDto[]>('/api/v1/classes'),
    enabled: Boolean(user) && !isAdmin,
  });

  const teachingSubjectIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of classesQuery.data ?? []) {
      if (c.ownerTeacherId === user?.id && c.status === 'ACTIVE') {
        set.add(c.subjectId);
      }
    }
    return set;
  }, [classesQuery.data, user?.id]);

  const [subjectId, setSubjectId] = useState('');
  const [topicModal, setTopicModal] = useState(false);
  const [prereqModal, setPrereqModal] = useState(false);
  const [qModal, setQModal] = useState(false);

  const [tName, setTName] = useState('');
  const [tParent, setTParent] = useState('');
  const [edgeTopic, setEdgeTopic] = useState('');
  const [edgePrereq, setEdgePrereq] = useState('');
  const [dagErr, setDagErr] = useState<string | null>(null);

  const [qType, setQType] = useState<'SINGLE' | 'MULTI' | 'SHORT'>('SINGLE');
  const [qContent, setQContent] = useState('');
  const [qDiff, setQDiff] = useState<number>(1);
  const [qTopicId, setQTopicId] = useState('');
  const [qTopicWeight, setQTopicWeight] = useState<number>(1.0);
  const [qOptions, setQOptions] = useState([
    { label: 'A', content: '', isCorrect: true, position: 1 },
    { label: 'B', content: '', isCorrect: false, position: 2 },
  ]);
  const [qAccepted, setQAccepted] = useState('');
  const [qRubric, setQRubric] = useState('');
  const [qFilterType, setQFilterType] = useState('ALL');
  const [qSearch, setQSearch] = useState('');

  const subjectsQuery = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<SubjectDto[]>('/api/v1/subjects'),
  });

  const availableSubjects = useMemo(() => {
    const all = subjectsQuery.data ?? [];
    if (isAdmin) return all;
    return all.filter((s) => teachingSubjectIds.has(s.id));
  }, [subjectsQuery.data, isAdmin, teachingSubjectIds]);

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
          ? 'Lỗi đồ thị DAG: Quan hệ này tạo vòng lặp tiên quyết!'
          : isApiError(e)
            ? e.message
            : 'Không thể thêm cạnh tiên quyết.',
      );
    },
  });

  const weightRounded = Math.round(qTopicWeight * 100) / 100;
  const isWeightValid = weightRounded === 1.0;

  const createQuestionMut = useMutation({
    mutationFn: () => {
      const chosenTopic = qTopicId || topicsQuery.data?.[0]?.id;
      if (!chosenTopic) throw new Error('Vui lòng chọn ít nhất 1 chủ đề.');
      if (!isWeightValid) throw new Error('Tổng trọng số chủ đề phải bằng đúng 1.00.');

      return apiFetch('/api/v1/questions', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: activeSubjectId,
          type: qType,
          content: qContent.trim(),
          difficulty: qDiff,
          options: qType === 'SHORT' ? null : qOptions,
          acceptedAnswers: qType === 'SHORT' ? qAccepted.split(';').map((s) => s.trim()).filter(Boolean) : null,
          gradingRubric: qType === 'SHORT' && qRubric.trim() ? { criteria: qRubric.trim() } : null,
          topics: [{ topicId: chosenTopic, weight: weightRounded }],
        }),
      });
    },
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã tạo câu hỏi mới' });
      setQModal(false);
      setQContent('');
      void qc.invalidateQueries({ queryKey: ['questions', activeSubjectId] });
    },
    onError: (e) => pushToast({ tone: 'error', title: 'Không thể tạo câu hỏi', description: isApiError(e) ? e.message : e instanceof Error ? e.message : '' }),
  });

  const archiveMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/questions/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã ẩn câu hỏi (ARCHIVED)' });
      void qc.invalidateQueries({ queryKey: ['questions', activeSubjectId] });
    },
  });

  const filteredQuestions = (questionsQuery.data ?? []).filter((q) => {
    if (qFilterType !== 'ALL' && q.type !== qFilterType) return false;
    if (qSearch.trim() && !q.content.toLowerCase().includes(qSearch.trim().toLowerCase())) return false;
    return true;
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Ngân hàng câu hỏi & Sơ đồ kiến thức</h1>
          <p className="mt-1 text-sm text-[#475569]">
            Quản lý cây chủ đề ≤ 4 mức, quan hệ tiên quyết DAG và câu hỏi trắc nghiệm / tự luận ngắn.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Chọn môn học"
            value={activeSubjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm font-medium"
          >
            {availableSubjects.map((s) => (
              <option key={s.id} value={s.id}>{s.name} ({s.code})</option>
            ))}
          </select>
          <Button variant="secondary" onClick={() => setTopicModal(true)}>+ Chủ đề</Button>
          <Button variant="secondary" onClick={() => { setDagErr(null); setPrereqModal(true); }}>+ Tiên quyết DAG</Button>
          <Button onClick={() => setQModal(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Tạo câu hỏi
          </Button>
        </div>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 text-xs text-[#1E3A8A]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Phạm vi bảo mật đề thi: chỉ hiển thị câu hỏi <strong>PRIVATE</strong> do bạn tạo hoặc câu hỏi mẫu <strong>SHARED</strong> từ Quản trị viên trong các môn bạn đang giảng dạy.
        </span>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <h2 className="text-sm font-semibold text-[#0F172A]">Cây chủ đề ({(topicsQuery.data ?? []).length})</h2>
          {topicsQuery.isLoading ? (
            <Skeleton className="mt-3 h-32 w-full" />
          ) : (topicsQuery.data ?? []).length === 0 ? (
            <p className="mt-3 text-xs text-[#64748B]">Chưa có chủ đề nào cho môn này.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {(topicsQuery.data ?? []).map((t) => (
                <li
                  key={t.id}
                  style={{ paddingLeft: `${(t.depth - 1) * 14}px` }}
                  className="flex items-center justify-between rounded-md px-2 py-1 hover:bg-[#F8FAFC]"
                >
                  <span className="truncate text-[#0F172A]">{t.name}</span>
                  <span className="font-mono-num text-[11px] text-[#64748B]">Mức {t.depth}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-4 lg:col-span-2">
          <div className="flex flex-wrap gap-2">
            <div className="flex-1 min-w-[200px]">
              <Input label="Tìm nội dung câu hỏi" value={qSearch} onChange={(e) => setQSearch(e.target.value)} placeholder="Nhập từ khóa…" />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="q-filter-type" className="text-sm font-medium text-[#0F172A]">Loại</label>
              <select
                id="q-filter-type"
                value={qFilterType}
                onChange={(e) => setQFilterType(e.target.value)}
                className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm"
              >
                <option value="ALL">Tất cả</option>
                <option value="SINGLE">SINGLE</option>
                <option value="MULTI">MULTI</option>
                <option value="SHORT">SHORT</option>
              </select>
            </div>
          </div>

          {questionsQuery.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : filteredQuestions.length === 0 ? (
            <EmptyState title="Chưa có câu hỏi" description="Nhấn Tạo câu hỏi để bổ sung vào ngân hàng môn học." />
          ) : (
            <div className="space-y-2.5">
              {filteredQuestions.map((q) => (
                <div key={q.id} className="flex items-start justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="info">{formatQuestionTypeLabel(q.type)}</Badge>
                      <Badge tone="neutral">Độ khó {q.difficulty}</Badge>
                      <Badge tone={q.visibility === 'SHARED' ? 'success' : 'neutral'}>
                        {q.visibility === 'SHARED' ? 'SHARED (Hệ thống)' : 'PRIVATE'}
                      </Badge>
                      <span className="font-mono-num text-xs text-[#64748B]">v{q.version}</span>
                    </div>
                    <p className="mt-2 text-sm text-[#0F172A]">{q.content}</p>
                  </div>
                  <button
                    type="button"
                    aria-label="Lưu trữ câu hỏi"
                    onClick={() => archiveMut.mutate(q.id)}
                    className="rounded-lg p-2 text-[#B91C1C] hover:bg-[#FEF2F2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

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
            <Button loading={addEdgeMut.isPending} onClick={() => addEdgeMut.mutate()}>Lưu cạnh tiên quyết</Button>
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

      <Modal
        open={qModal}
        onClose={() => setQModal(false)}
        title="Tạo câu hỏi mới"
        maxWidth="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setQModal(false)}>Hủy</Button>
            <Button loading={createQuestionMut.isPending} disabled={!isWeightValid} onClick={() => createQuestionMut.mutate()}>
              Lưu câu hỏi
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="q-type" className="text-sm font-medium text-[#0F172A]">Loại câu hỏi</label>
              <select id="q-type" value={qType} onChange={(e) => setQType(e.target.value as 'SINGLE' | 'MULTI' | 'SHORT')} className="h-10 rounded-lg border border-[#CBD5E1] px-3 text-sm">
                <option value="SINGLE">Trắc nghiệm 1 đáp án</option>
                <option value="MULTI">Trắc nghiệm nhiều đáp án</option>
                <option value="SHORT">Tự luận ngắn</option>
              </select>
            </div>
            <Input label="Độ khó (1–3)" type="number" min={1} max={3} value={qDiff} onChange={(e) => setQDiff(Number(e.target.value))} />
          </div>

          <Textarea label="Nội dung câu hỏi" value={qContent} onChange={(e) => setQContent(e.target.value)} placeholder="Nhập đề bài…" required />

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="q-topic" className="text-sm font-medium text-[#0F172A]">Chủ đề chính</label>
              <select id="q-topic" value={qTopicId || topicsQuery.data?.[0]?.id || ''} onChange={(e) => setQTopicId(e.target.value)} className="h-10 rounded-lg border border-[#CBD5E1] px-3 text-sm">
                {(topicsQuery.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
            <Input
              label="Trọng số chủ đề (tổng phải = 1.00)"
              type="number"
              step="0.05"
              value={qTopicWeight}
              onChange={(e) => setQTopicWeight(Number(e.target.value))}
              error={!isWeightValid ? 'Tổng trọng số bắt buộc = 1.00' : undefined}
            />
          </div>

          {qType !== 'SHORT' ? (
            <div className="space-y-2">
              <p className="text-sm font-medium text-[#0F172A]">Các phương án trả lời</p>
              {qOptions.map((opt, idx) => (
                <div key={opt.label} className="flex items-center gap-2">
                  <span className="w-6 font-mono-num text-sm font-bold">{opt.label}</span>
                  <input
                    type="text"
                    aria-label={`Nội dung đáp án ${opt.label}`}
                    value={opt.content}
                    onChange={(e) =>
                      setQOptions((prev) => prev.map((o, i) => (i === idx ? { ...o, content: e.target.value } : o)))
                    }
                    placeholder={`Nội dung đáp án ${opt.label}…`}
                    className="h-9 flex-1 rounded-lg border border-[#CBD5E1] px-3 text-sm"
                  />
                  <label className="flex items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      aria-label={`Đáp án ${opt.label} đúng`}
                      checked={opt.isCorrect}
                      onChange={(e) =>
                        setQOptions((prev) =>
                          prev.map((o, i) =>
                            qType === 'SINGLE'
                              ? { ...o, isCorrect: i === idx }
                              : i === idx
                                ? { ...o, isCorrect: e.target.checked }
                                : o,
                          ),
                        )
                      }
                    />
                    Đúng
                  </label>
                </div>
              ))}
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setQOptions((prev) => [
                    ...prev,
                    { label: String.fromCharCode(65 + prev.length), content: '', isCorrect: false, position: prev.length + 1 },
                  ])
                }
              >
                + Thêm phương án
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <Input label="Đáp án chấp nhận (cách nhau bằng dấu ;)" value={qAccepted} onChange={(e) => setQAccepted(e.target.value)} placeholder="x = 2; 2…" />
              <Textarea label="Rubric chấm tự luận ngắn" value={qRubric} onChange={(e) => setQRubric(e.target.value)} placeholder="Tiêu chí cho điểm…" />
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
