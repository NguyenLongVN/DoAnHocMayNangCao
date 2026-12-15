import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Sparkles, Upload } from 'lucide-react';
import { API_BASE_URL, apiFetch, isApiError, type Schemas } from '../../lib/api-client';
import { formatMaterialTypeLabel, formatStatusLabel } from '../../lib/displayLabels';
import { formatDateTimeVi } from '../../lib/pkce';
import { presignAndUploadFile } from '../../lib/upload';
import { useToastStore } from '../../stores/toastStore';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../ui/Primitives';
import { Modal } from '../ui/Modal';

export interface MaterialDto {
  id: string;
  title: string;
  description?: string | null;
  materialType: string;
  storageKey?: string | null;
  externalUrl?: string | null;
  scanStatus: string;
  createdAt: string;
}

interface TopicDto {
  id: string;
  name: string;
}

interface MaterialTopicSuggestionItemDto {
  topic_id: string;
  topic_name: string;
  reason: string;
}

interface MaterialTopicSuggestionResponseDto {
  status: string;
  suggestions: MaterialTopicSuggestionItemDto[];
  fallback_used: boolean;
  message: string;
  warnings?: string[];
}

export function MaterialsTab({
  classId,
  subjectId,
  isTeacher,
  readOnly,
}: {
  classId: string;
  subjectId: string;
  isTeacher: boolean;
  readOnly: boolean;
}) {
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [matType, setMatType] = useState<'PDF' | 'LINK' | 'VIDEO'>('PDF');
  const [extUrl, setExtUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [selectedTopicIds, setSelectedTopicIds] = useState<string[]>([]);
  const [aiResult, setAiResult] = useState<MaterialTopicSuggestionResponseDto | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['materials', classId],
    queryFn: () => apiFetch<MaterialDto[]>(`/api/v1/classes/${classId}/materials`),
  });

  const topicsQuery = useQuery({
    queryKey: ['topics', subjectId],
    queryFn: () => apiFetch<TopicDto[]>(`/api/v1/subjects/${subjectId}/topics`),
    enabled: Boolean(subjectId) && open,
  });

  const suggestMut = useMutation({
    mutationFn: () =>
      apiFetch<MaterialTopicSuggestionResponseDto>(`/api/v1/classes/${classId}/materials/suggest-topics`, {
        method: 'POST',
        body: JSON.stringify({
          materialTitle: title.trim(),
          materialDescription: description.trim() || null,
        }),
      }),
    onSuccess: (res) => {
      setAiResult(res);
      if (res.suggestions.length > 0) {
        const suggestedIds = res.suggestions.map((s) => s.topic_id);
        setSelectedTopicIds((prev) => Array.from(new Set([...prev, ...suggestedIds])));
      }
    },
    onError: (e) => {
      setAiResult({
        status: 'FALLBACK',
        suggestions: [],
        fallback_used: true,
        message: isApiError(e) ? e.message : 'Không thể lấy gợi ý AI, vui lòng chọn chủ đề thủ công.',
      });
    },
  });

  const toggleTopic = (topicId: string) => {
    setSelectedTopicIds((prev) =>
      prev.includes(topicId) ? prev.filter((id) => id !== topicId) : [...prev, topicId]
    );
  };

  const createMut = useMutation({
    mutationFn: async () => {
      let storageKey: string | null = null;
      let mimeType: string | null = null;
      if (matType === 'PDF') {
        if (!file) throw new Error('Vui lòng chọn tệp học liệu.');
        const up = await presignAndUploadFile(classId, 'MATERIAL', file, setProgress);
        storageKey = up.objectKey;
        mimeType = up.mimeType;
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
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã đăng học liệu' });
      setOpen(false);
      setTitle('');
      setDescription('');
      setExtUrl('');
      setFile(null);
      setProgress(0);
      setSelectedTopicIds([]);
      setAiResult(null);
      void qc.invalidateQueries({ queryKey: ['materials', classId] });
    },
    onError: (e) => {
      setErr(isApiError(e) ? e.message : e instanceof Error ? e.message : 'Không thể đăng học liệu.');
    },
  });

  const handleDownload = async (m: MaterialDto) => {
    try {
      const res = await apiFetch<{ downloadUrl: string }>(`/api/v1/materials/${m.id}/download`);
      const url = res.downloadUrl.startsWith('http') ? res.downloadUrl : `${API_BASE_URL}${res.downloadUrl}`;
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      pushToast({ tone: 'error', title: 'Không thể tải học liệu', description: isApiError(e) ? e.message : '' });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-[#0F172A]">Học liệu lớp học</h2>
        {isTeacher && !readOnly && (
          <Button onClick={() => { setErr(null); setAiResult(null); setOpen(true); }}>
            <Upload className="h-4 w-4" aria-hidden="true" />
            Đăng học liệu
          </Button>
        )}
      </div>

      {query.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : (query.data ?? []).length === 0 ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" aria-hidden="true" />}
          title="Chưa có học liệu"
          description="Giáo viên có thể tải lên PDF, DOCX, PPTX, MP4 (≤ 50 MB) hoặc gắn link YouTube/Vimeo."
        />
      ) : (
        <div className="grid gap-3">
          {(query.data ?? []).map((m) => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="info">{formatMaterialTypeLabel(m.materialType)}</Badge>
                  <Badge tone={m.scanStatus === 'CLEAN' ? 'success' : m.scanStatus === 'REJECTED' ? 'danger' : 'warning'}>
                    {formatStatusLabel(m.scanStatus)}
                  </Badge>
                  <span className="font-semibold text-[#0F172A]">{m.title}</span>
                </div>
                <p className="mt-1 text-xs text-[#64748B]">{formatDateTimeVi(m.createdAt)}</p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => void handleDownload(m)} disabled={m.scanStatus === 'REJECTED'}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Mở / Tải xuống
              </Button>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Đăng học liệu mới"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>Hủy</Button>
            <Button loading={createMut.isPending} onClick={() => { setErr(null); createMut.mutate(); }}>Đăng học liệu</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input label="Tiêu đề học liệu" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Bài giảng Chương 1…" required />
          <Textarea
            label="Mô tả ngắn"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Tóm tắt nội dung chính để AI gợi ý chủ đề chính xác hơn…"
            rows={2}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="mat-type" className="text-sm font-medium text-[#0F172A]">Loại học liệu</label>
            <select
              id="mat-type"
              value={matType}
              onChange={(e) => setMatType(e.target.value as 'PDF' | 'LINK' | 'VIDEO')}
              className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
            >
              <option value="PDF">Tệp tải lên (PDF, DOCX, PPTX, MP4 ≤ 50 MB)</option>
              <option value="LINK">Liên kết ngoài (http/https)</option>
              <option value="VIDEO">Video nhúng (YouTube / Vimeo)</option>
            </select>
          </div>
          {matType === 'PDF' ? (
            <div className="space-y-2">
              <label htmlFor="mat-file" className="block text-sm font-medium text-[#0F172A]">Chọn tệp</label>
              <input id="mat-file" type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]" />
              {progress > 0 && (
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                  <div className="h-full bg-[#1D4ED8]" style={{ width: `${progress}%` }} />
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

          <div className="space-y-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-[#0F172A]">Chủ đề kiến thức liên quan</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={suggestMut.isPending}
                disabled={!title.trim() || suggestMut.isPending}
                onClick={() => suggestMut.mutate()}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {suggestMut.isPending ? 'Đang phân tích…' : 'Gợi ý chủ đề (AI)'}
              </Button>
            </div>

            {aiResult && (
              <div
                aria-live="polite"
                className={`rounded-md border px-3 py-2 text-xs ${
                  aiResult.status === 'SUGGESTED'
                    ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                    : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                }`}
              >
                <p className="font-medium">{aiResult.message}</p>
              </div>
            )}

            {topicsQuery.isLoading ? (
              <Skeleton className="h-10 w-full" />
            ) : (topicsQuery.data ?? []).length === 0 ? (
              <p className="text-xs text-[#64748B]">Môn học chưa có chủ đề hoạt động. Bạn vẫn có thể đăng học liệu.</p>
            ) : (
              <div className="grid max-h-40 gap-1.5 overflow-y-auto pr-1">
                {(topicsQuery.data ?? []).map((t) => {
                  const checked = selectedTopicIds.includes(t.id);
                  const aiMatch = aiResult?.suggestions.find((s) => s.topic_id === t.id);
                  return (
                    <label
                      key={t.id}
                      className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                        checked ? 'border-[#93C5FD] bg-[#EFF6FF]' : 'border-[#E2E8F0] bg-white hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleTopic(t.id)}
                        className="mt-0.5 h-3.5 w-3.5 rounded border-[#CBD5E1] text-[#2563EB] focus-visible:ring-2 focus-visible:ring-[#2563EB]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium text-[#0F172A]">{t.name}</span>
                        {aiMatch && (
                          <span className="mt-0.5 block text-[11px] text-[#1D4ED8]">
                            Gợi ý AI: {aiMatch.reason}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {err && <p role="alert" className="text-xs font-medium text-[#B91C1C]">{err}</p>}
        </div>
      </Modal>
    </div>
  );
}
