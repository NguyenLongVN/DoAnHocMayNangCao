import { QueryError } from '../ui/QueryError';
import React, { useState, useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calendar,
  Download,
  File,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Link2,
  Presentation,
  Sparkles,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import { API_BASE_URL, apiFetch, isApiError, type Schemas } from '../../lib/api-client';
import { formatMaterialTypeLabel, formatStatusLabel } from '../../lib/displayLabels';
import { formatDateTimeVi } from '../../lib/pkce';
import { presignAndUploadFile, validateUploadFile } from '../../lib/upload';
import { useToastStore } from '../../stores/toastStore';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../ui/Primitives';
import { ConfirmDialog, Modal } from '../ui/Modal';
import { useRowFeedback } from '../../hooks/useRowFeedback';

export interface MaterialDto {
  id: string;
  title: string;
  description?: string | null;
  materialType: string;
  storageKey?: string | null;
  externalUrl?: string | null;
  mimeType?: string | null;
  fileSizeBytes?: number | null;
  scanStatus: string;
  isPublished?: boolean;
  createdAt: string;
}

function resolveMaterialVisual(m: MaterialDto) {
  const mime = (m.mimeType ?? '').toLowerCase();
  const key = (m.storageKey ?? '').toLowerCase();
  const type = (m.materialType ?? '').toUpperCase();

  if (type === 'LINK') {
    return {
      Icon: Link2,
      kindLabel: formatMaterialTypeLabel(m.materialType),
      iconClass: 'bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300',
    };
  }
  if (type === 'VIDEO' || mime.startsWith('video/') || key.endsWith('.mp4')) {
    return {
      Icon: Video,
      kindLabel: type === 'VIDEO' ? formatMaterialTypeLabel(m.materialType) : 'Video',
      iconClass: 'bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300',
    };
  }
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(key)) {
    return {
      Icon: ImageIcon,
      kindLabel: 'Hình ảnh',
      iconClass: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300',
    };
  }
  if (mime.includes('spreadsheet') || mime.includes('excel') || /\.(xlsx|xls|csv)$/i.test(key)) {
    return {
      Icon: FileSpreadsheet,
      kindLabel: 'Bảng tính',
      iconClass: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
    };
  }
  if (mime.includes('presentation') || mime.includes('powerpoint') || /\.(pptx|ppt)$/i.test(key)) {
    return {
      Icon: Presentation,
      kindLabel: 'Trình chiếu',
      iconClass: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300',
    };
  }
  if (mime === 'application/pdf' || key.endsWith('.pdf')) {
    return {
      Icon: FileText,
      kindLabel: 'PDF',
      iconClass: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300',
    };
  }
  if (mime.includes('wordprocessingml') || mime.includes('msword') || /\.(docx|doc)$/i.test(key)) {
    return {
      Icon: FileText,
      kindLabel: 'Word',
      iconClass: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300',
    };
  }
  if (type === 'PDF') {
    return {
      Icon: FileText,
      kindLabel: formatMaterialTypeLabel(m.materialType),
      iconClass: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300',
    };
  }
  return {
    Icon: File,
    kindLabel: formatMaterialTypeLabel(m.materialType),
    iconClass: 'bg-slate-100 text-slate-600 dark:bg-[#1D2633] dark:text-slate-300',
  };
}

interface TopicDto {
  id: string;
  name: string;
}

export function MaterialsTab({
  materialId,
  classId,
  subjectId,
  isTeacher,
  readOnly,
}: {
  classId: string;
  materialId?: string | null;
  subjectId: string;
  isTeacher: boolean;
  readOnly: boolean;
}) {
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [recentMaterial, markPosted] = useRowFeedback();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [matType, setMatType] = useState<'PDF' | 'LINK' | 'VIDEO'>('PDF');
  const [extUrl, setExtUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [progress, setProgress] = useState(0);
  const [selectedTopicIds, setSelectedTopicIds] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['materials', classId],
    queryFn: () => apiFetch<MaterialDto[]>(`/api/v1/classes/${classId}/materials`),
    refetchInterval: q => q.state.data?.some(m => m.scanStatus === 'PENDING') ? 4000 : false,
  });

  const [change, setChange] = useState<{ item: MaterialDto; action: 'edit' | 'revoke' | 'publish' | 'delete' } | null>(null);
  const update = useMutation({
    mutationFn: async ({ item, action }: NonNullable<typeof change>) => {
      const url = '/api/v1/materials/' + item.id;
      if (action === 'delete') return apiFetch(url, { method: 'DELETE' });
      if (action === 'edit') return apiFetch(url, {
        method: 'PATCH',
        body: JSON.stringify({ title: item.title.trim(), description: item.description, externalUrl: item.externalUrl }),
      });
      return apiFetch(url + '/' + action, { method: 'POST' });
    },
    onSuccess: () => {
      setChange(null);
      void qc.invalidateQueries({ queryKey: ['materials', classId] });
      void qc.invalidateQueries({ queryKey: ['class', classId] });
      pushToast({ tone: 'success', title: 'Đã cập nhật học liệu' });
    },
    onError: (error) => pushToast({ tone: 'error', title: 'Không thể cập nhật học liệu', description: isApiError(error) ? error.message : '' }),
  });
  const changeLabel = change && { edit: 'Sửa', revoke: 'Thu hồi', publish: 'Xuất bản', delete: 'Xóa' }[change.action];

  const target = useRef<HTMLDivElement>(null);
  const targetFound = !!materialId && query.data?.some(item => item.id === materialId);
  useEffect(() => {
    if (!targetFound || !target.current) return;
    target.current.focus({ preventScroll: true });
    target.current.scrollIntoView?.({ block: 'center' });
  }, [materialId, targetFound]);

  const topicsQuery = useQuery({
    queryKey: ['topics', subjectId],
    queryFn: () => apiFetch<TopicDto[]>(`/api/v1/subjects/${subjectId}/topics`),
    enabled: Boolean(subjectId) && open,
  });

  const toggleTopic = (topicId: string) => {
    setSelectedTopicIds((prev) =>
      prev.includes(topicId) ? prev.filter((id) => id !== topicId) : [...prev, topicId]
    );
  };

  const handleSelectFile = (selected: File | null) => {
    setErr(null);
    setProgress(0);
    if (!selected) {
      setFile(null);
      return;
    }
    const validationErr = validateUploadFile(selected, 'MATERIAL');
    if (validationErr) {
      setFile(null);
      setErr(validationErr);
      return;
    }
    setFile(selected);
  };

  const formatFileSizeLabel = (bytes: number) => {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${bytes} B`;
  };

  const createMut = useMutation({
    mutationFn: async () => {
      if (!title.trim()) throw new Error('Vui lòng nhập tiêu đề học liệu.');
      let storageKey: string | null = null;
      let mimeType: string | null = null;
      if (matType === 'PDF') {
        if (!file) throw new Error('Vui lòng chọn tệp học liệu.');
        const validationErr = validateUploadFile(file, 'MATERIAL');
        if (validationErr) throw new Error(validationErr);
        const up = await presignAndUploadFile(classId, 'MATERIAL', file, setProgress);
        storageKey = up.objectKey;
        mimeType = up.mimeType;
      } else if (!extUrl.trim()) {
        throw new Error('Vui lòng nhập đường dẫn URL.');
      }
      const body: Schemas['CreateMaterialRequest'] = {
        title: title.trim(),
        description: description.trim() || null,
        materialType: matType,
        storageKey,
        externalUrl: matType === 'PDF' ? null : extUrl.trim(),
        mimeType,
        topicIds: selectedTopicIds.length > 0 ? selectedTopicIds : null,
      };
      return apiFetch<MaterialDto>(`/api/v1/classes/${classId}/materials`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    onSuccess: (created) => {
      pushToast({ tone: 'success', title: 'Đã đăng học liệu' });
      setOpen(false);
      setTitle('');
      setDescription('');
      setExtUrl('');
      setFile(null);
      setProgress(0);
      setSelectedTopicIds([]);
      void qc.invalidateQueries({ queryKey: ['class', classId] });
      void qc.invalidateQueries({ queryKey: ['materials', classId] }).then(() => markPosted(created.id));
    },
    onError: (e) => {
      setErr(isApiError(e) ? e.message : e instanceof Error ? e.message : 'Không thể đăng học liệu.');
    },
  });

  const handleDownload = async (m: MaterialDto) => {
    if (m.scanStatus !== 'CLEAN') return;
    try {
      const res = await apiFetch<{ downloadUrl: string }>(`/api/v1/materials/${m.id}/download`);
      const url = res.downloadUrl.startsWith('http') ? res.downloadUrl : `${API_BASE_URL}${res.downloadUrl}`;
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      pushToast({ tone: 'error', title: 'Không thể tải học liệu', description: isApiError(e) ? e.message : '' });
    }
  };

  return (
    <div className={isTeacher ? "class-resources" : "space-y-4"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-[#0F172A] dark:text-white">Học liệu lớp học</h2>
        {isTeacher && !readOnly && (
          <Button onClick={() => { setErr(null); setOpen(true); }}>
            <Upload className="h-4 w-4" aria-hidden="true" />
            Đăng học liệu
          </Button>
        )}
      </div>

      {materialId && query.isSuccess && !targetFound && (
        <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Học liệu được gợi ý không còn trong lớp. Hãy hỏi giáo viên để được hỗ trợ.</p>
      )}
      {query.isError ? <QueryError query={query} label="học liệu" /> : query.isLoading ? (
        isTeacher ? (
          <Skeleton className="h-32 w-full" />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Skeleton className="h-44 rounded-2xl" />
            <Skeleton className="h-44 rounded-2xl" />
            <Skeleton className="h-44 rounded-2xl" />
          </div>
        )
      ) : (query.data ?? []).length === 0 ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" aria-hidden="true" />}
          title="Chưa có học liệu"
          description={
            isTeacher
              ? 'Giáo viên có thể tải lên PDF, DOCX, PPTX, MP4 (≤ 50 MB) hoặc gắn link YouTube/Vimeo.'
              : 'Giáo viên chưa đăng tải tài liệu cho lớp học này.'
          }
        />
      ) : isTeacher ? (
        <div className="class-library">
          {(query.data ?? []).map((m) => (
            <div key={m.id} ref={materialId === m.id ? target : null}
              data-recent={recentMaterial === m.id || undefined}
              tabIndex={materialId === m.id ? -1 : undefined}
              aria-current={materialId === m.id || undefined}
              className={'flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ' +
                (materialId === m.id ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-300' : 'border-slate-200 bg-white')}>
              <div className="min-w-0 flex-1">
                <p className="lesson-caption">
                  {formatMaterialTypeLabel(m.materialType)} · {formatDateTimeVi(m.createdAt)}
                  {m.scanStatus !== 'CLEAN' && <strong> · {m.scanStatus === 'PENDING' ? 'Đang kiểm tra an toàn' : formatStatusLabel(m.scanStatus)}</strong>}
                  {materialId === m.id && ' · Học liệu trong lộ trình'}
                </p>
                <h3 className="mt-1 font-semibold">{m.title}</h3>
                {m.description && <p className="lesson-caption mt-1 line-clamp-2">{m.description}</p>}
              </div>
              {m.isPublished === false && <Badge tone="warning">Đã thu hồi</Badge>}
              {!readOnly && (
                <div className="mt-2 flex flex-wrap gap-2 sm:mt-0">
                  <Button size="sm" variant="secondary" onClick={() => setChange({ item: m, action: 'edit' })}>Sửa</Button>
                  <Button size="sm" variant="secondary" onClick={() => setChange({ item: m, action: m.isPublished === false ? 'publish' : 'revoke' })}>
                    {m.isPublished === false ? 'Xuất bản' : 'Thu hồi'}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => setChange({ item: m, action: 'delete' })}>Xóa</Button>
                </div>
              )}
              <Button variant="ghost" size="sm" onClick={() => void handleDownload(m)} disabled={m.scanStatus !== 'CLEAN'}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {m.materialType === 'LINK' ? 'Mở liên kết' : 'Mở / Tải xuống'}
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(query.data ?? []).map((m) => {
            const { Icon, kindLabel, iconClass } = resolveMaterialVisual(m);
            const isHighlighted = materialId === m.id;
            return (
              <article
                key={m.id}
                ref={isHighlighted ? target : null}
                data-recent={recentMaterial === m.id || undefined}
                tabIndex={isHighlighted ? -1 : undefined}
                aria-current={isHighlighted || undefined}
                className={
                  'group flex flex-col justify-between rounded-2xl border p-5 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ' +
                  (isHighlighted
                    ? 'border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-300/70 dark:border-indigo-400 dark:bg-indigo-950/30 dark:ring-indigo-500/40'
                    : 'border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md dark:border-[#282E36] dark:bg-[#131A24] dark:hover:border-indigo-500/45')
                }
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${iconClass}`}>
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      <Badge tone="info">{kindLabel}</Badge>
                      {m.scanStatus && (
                        <Badge tone={m.scanStatus === 'CLEAN' ? 'success' : m.scanStatus === 'REJECTED' ? 'danger' : 'warning'}>
                          {m.scanStatus === 'PENDING' ? 'Đang kiểm tra an toàn' : formatStatusLabel(m.scanStatus)}
                        </Badge>
                      )}
                    </div>
                  </div>

                  <div>
                    {isHighlighted && (
                      <div className="mb-1.5">
                        <Badge tone="info">Học liệu trong lộ trình</Badge>
                      </div>
                    )}
                    <h3 className="text-base font-bold leading-snug text-slate-900 line-clamp-2 dark:text-slate-100">
                      {m.title}
                    </h3>
                    {m.description && (
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-500 line-clamp-2 dark:text-slate-400">
                        {m.description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3.5 dark:border-[#282E36]">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                    <span className="truncate">{formatDateTimeVi(m.createdAt)}</span>
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleDownload(m)}
                    disabled={m.scanStatus !== 'CLEAN'}
                    className="shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Mở / Tải xuống
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {change && !readOnly && (change.action === 'edit' ? (
        <Modal open title="Sửa học liệu" onClose={() => setChange(null)}
          footer={<Button disabled={!change.item.title.trim()} loading={update.isPending} onClick={() => update.mutate(change)}>Lưu thay đổi</Button>}>
          <div className="space-y-3">
            <Input label="Tên học liệu" maxLength={255} value={change.item.title}
              onChange={e => setChange({ ...change, item: { ...change.item, title: e.target.value } })} />
            <Textarea label="Mô tả" value={change.item.description ?? ''}
              onChange={e => setChange({ ...change, item: { ...change.item, description: e.target.value } })} />
            {change.item.externalUrl != null && <Input label="Liên kết" type="url" value={change.item.externalUrl}
              onChange={e => setChange({ ...change, item: { ...change.item, externalUrl: e.target.value } })} />}
          </div>
        </Modal>
      ) : (
        <ConfirmDialog open title={changeLabel + ' học liệu “' + change.item.title + '”?'}
          description={change.action === 'publish' ? 'Học sinh trong lớp sẽ xem được học liệu này.' : 'Học sinh trong lớp sẽ không còn xem được học liệu này.'}
          danger={change.action === 'delete'} confirmLabel={changeLabel ?? undefined} loading={update.isPending}
          onClose={() => setChange(null)} onConfirm={() => update.mutate(change)} />
      ))}

      <Modal
        open={open}
        onClose={() => {
          if (createMut.isPending) return;
          setErr(null);
          setOpen(false);
        }}
        title="Đăng học liệu mới"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={createMut.isPending}
              onClick={() => {
                setErr(null);
                setOpen(false);
              }}
            >
              Hủy
            </Button>
            <Button
              disabled={createMut.isPending}
              loading={createMut.isPending}
              onClick={() => {
                setErr(null);
                createMut.mutate();
              }}
            >
              Đăng học liệu
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input label="Tiêu đề học liệu" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Bài giảng Chương 1…" required />
          <Textarea
            label="Mô tả ngắn"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Tóm tắt ngắn gọn nội dung học liệu (tùy chọn)…"
            rows={2}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="mat-type" className="text-sm font-medium text-[#0F172A]">Loại học liệu</label>
            <select
              id="mat-type"
              value={matType}
              onChange={(e) => {
                setMatType(e.target.value as 'PDF' | 'LINK' | 'VIDEO');
                setErr(null);
              }}
              className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
            >
              <option value="PDF">Tệp tải lên (PDF, DOCX, PPTX, MP4 ≤ 50 MB)</option>
              <option value="LINK">Liên kết ngoài (http/https)</option>
              <option value="VIDEO">Video nhúng (YouTube / Vimeo)</option>
            </select>
          </div>
          {matType === 'PDF' ? (
            <div className="space-y-2">
              <label htmlFor="mat-file" className="block text-sm font-medium text-[#0F172A]">
                Chọn tệp học liệu
              </label>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragOver(false);
                  handleSelectFile(e.dataTransfer.files?.[0] ?? null);
                }}
                className={`rounded-lg border border-dashed p-3 transition-colors ${
                  isDragOver
                    ? 'border-[#2563EB] bg-[#EFF6FF]'
                    : 'border-[#CBD5E1] bg-[#F8FAFC]'
                }`}
              >
                <input
                  id="mat-file"
                  type="file"
                  accept=".pdf,.docx,.pptx,.xlsx,.png,.jpg,.jpeg,.webp,.mp4"
                  disabled={createMut.isPending}
                  onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-sm text-[#334155] file:mr-3 file:rounded-md file:border-0 file:bg-[#EFF6FF] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[#1D4ED8] hover:file:bg-[#DBEAFE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
                />
                <p className="mt-1.5 text-xs text-[#64748B]">
                  Kéo thả hoặc chọn tệp PDF, DOCX, PPTX, MP4 (tối đa 50 MB).
                </p>
              </div>
              {file && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2 text-xs text-[#166534]">
                  <div className="min-w-0 truncate">
                    <span className="font-semibold">{file.name}</span>{' '}
                    <span className="text-[#15803D]">({formatFileSizeLabel(file.size)})</span>
                  </div>
                  {!createMut.isPending && (
                    <button
                      type="button"
                      onClick={() => handleSelectFile(null)}
                      aria-label="Xóa tệp đã chọn"
                      className="rounded p-1 text-[#B91C1C] hover:bg-[#FEE2E2]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
              {progress > 0 && (
                <div className="space-y-1">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                    <div className="h-full bg-[#1D4ED8] transition-all" style={{ width: `${progress}%` }} />
                  </div>
                  <p className="text-[11px] text-[#475569]">Đang tải tệp lên: {progress}%</p>
                </div>
              )}
            </div>
          ) : (
            <Input
              label="Đường dẫn URL"
              type="url"
              value={extUrl}
              onChange={(e) => setExtUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=…"
            />
          )}

          <div className="space-y-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#282E36] dark:bg-[#151C27]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-[#0F172A] dark:text-slate-100">Chủ đề kiến thức liên quan</span>
              <span className="text-xs text-[#64748B] dark:text-slate-400">Tùy chọn</span>
            </div>

            {topicsQuery.isError ? <QueryError query={topicsQuery} label="chủ đề" /> : topicsQuery.isLoading ? (
              <Skeleton className="h-10 w-full" />
            ) : (topicsQuery.data ?? []).length === 0 ? (
              <p className="text-xs text-[#64748B] dark:text-slate-400">Môn học chưa có chủ đề hoạt động. Bạn vẫn có thể đăng học liệu.</p>
            ) : (
              <div className="grid max-h-40 gap-1.5 overflow-y-auto pr-1">
                {(topicsQuery.data ?? []).map((t) => {
                  const checked = selectedTopicIds.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                        checked
                          ? 'border-indigo-400 bg-indigo-50/70 dark:border-indigo-500/60 dark:bg-indigo-500/15'
                          : 'border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] dark:border-[#282E36] dark:bg-[#131A24] dark:hover:bg-[#1D2738]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleTopic(t.id)}
                        className="h-3.5 w-3.5 rounded border-[#CBD5E1] accent-indigo-600 focus-visible:ring-2 focus-visible:ring-indigo-500"
                      />
                      <span className="min-w-0 flex-1 font-medium text-[#0F172A] dark:text-slate-100">
                        {t.name}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {err && (
            <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">
              {err}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
