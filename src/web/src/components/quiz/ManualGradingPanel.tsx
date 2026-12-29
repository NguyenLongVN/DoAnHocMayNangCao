import React, { useState } from 'react';
import { CheckCircle2, Download, FileText } from 'lucide-react';
import { apiFetch, isApiError } from '../../lib/api-client';
import { formatQuestionTypeLabel, formatStatusLabel } from '../../lib/displayLabels';
import { useToastStore } from '../../stores/toastStore';
import { RichContentRenderer } from '../assignment/RichContentRenderer';
import { Badge, Button, EmptyState, Input, Skeleton } from '../ui/Primitives';

export interface ManualGradeQueueItem {
  answer_id: string;
  attempt_id: string;
  position: number;
  max_points: number;
  status: string;
  content_snapshot: string;
  interaction_type?: string | null;
  interaction_config?: string | null;
  grading_rubric?: string | null;
  text_answer?: string | null;
  structured_answer?: string | null;
  awarded_points?: number | null;
}

function parseStructured(raw?: string | null): { fileKey?: string; fileName?: string; fileSizeBytes?: number } | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as { fileKey?: string; fileName?: string; fileSizeBytes?: number }) : null;
  } catch {
    return null;
  }
}

export interface GradeInputState {
  points: string;
  feedback: string;
}

export interface ManualGradingPanelProps {
  classId?: string;
  isLoading: boolean;
  items: ManualGradeQueueItem[];
  gradeInputs: Record<string, GradeInputState>;
  isSubmitting: boolean;
  onChangeInput: (answerId: string, next: GradeInputState) => void;
  onInvalidPoints: (maxPoints: number) => void;
  onSaveGrade: (payload: {
    attemptId: string;
    answerId: string;
    awardedPoints: number;
    feedback: string;
  }) => void;
  onDownloadFile?: (attemptId: string, answerId: string, fileName?: string) => Promise<void> | void;
}

function rubricText(raw: string) {
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'string') return parsed;
    return typeof parsed?.criteria === 'string' ? parsed.criteria : 'Xem hướng dẫn của giáo viên.';
  } catch {
    return raw;
  }
}

export function ManualGradingPanel({
  classId = '',
  isLoading,
  items,
  gradeInputs,
  isSubmitting,
  onChangeInput,
  onInvalidPoints,
  onSaveGrade,
  onDownloadFile,
}: ManualGradingPanelProps) {
  const pushToast = useToastStore((s) => s.push);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const handleOpenFile = async (attemptId: string, answerId: string, fileName?: string) => {
    setDownloadingId(answerId);
    try {
      if (onDownloadFile) {
        await onDownloadFile(attemptId, answerId, fileName);
        return;
      }
      const res = await apiFetch<{ url: string }>(`/api/v1/attempts/${attemptId}/answers/${answerId}/download`);
      if (res?.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể mở tệp bài làm',
        description: isApiError(err) ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setDownloadingId(null);
    }
  };
  const missing = items.filter(item =>
    !(gradeInputs[item.answer_id]?.points ?? item.awarded_points?.toString())?.trim()).length;
  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
        <h2 className="text-base font-semibold text-[#0F172A]">Hàng đợi câu trả lời tự luận</h2>
        <p className="mt-1 text-xs text-[#64748B]">
          Điểm tự luận hỗ trợ tối đa 2 chữ số thập phân. Sau khi chấm hết các câu chờ, hệ thống tự động đưa bài thi vào hàng đợi phân tích AI.
        </p>
        {missing > 0 && <p role="status">Còn {missing} câu chưa nhập điểm</p>}
      </div>

      {isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : items.length === 0 ? (
        <EmptyState
          title="Không có câu trả lời chờ chấm"
          description="Các câu hỏi tự luận hoặc chưa tự động khớp đáp án sẽ hiển thị tại đây."
        />
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const cur = gradeInputs[item.answer_id] ?? {
              points: item.awarded_points != null ? String(item.awarded_points) : '',
              feedback: '',
            };
            const structured = parseStructured(item.structured_answer);
            const isFileUpload = item.interaction_type === 'FILE_UPLOAD' || Boolean(structured?.fileKey);
            return (
              <div
                key={item.answer_id}
                className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge tone={item.status === 'GRADED' ? 'success' : 'warning'}>
                      {formatStatusLabel(item.status)}
                    </Badge>
                    {item.interaction_type && (
                      <Badge tone="neutral">{formatQuestionTypeLabel(item.interaction_type)}</Badge>
                    )}
                    <span className="text-sm font-semibold text-[#0F172A]">
                      Câu #{item.position} • Điểm tối đa: <span className="font-mono-num">{item.max_points}</span>
                    </span>
                  </div>
                  <span className="text-xs text-[#64748B]">
                    Bài tự luận câu #{item.position}
                  </span>
                </div>

                <div className="text-sm font-medium text-[#0F172A]">
                  <RichContentRenderer content={item.content_snapshot} classId={classId} compact />
                </div>

                {item.grading_rubric && (
                  <div className="rounded-lg bg-[#EFF6FF] p-3 text-xs text-[#1E3A8A]">
                    <span className="font-semibold">Tiêu chí chấm điểm:</span> {rubricText(item.grading_rubric)}
                  </div>
                )}

                <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm text-[#0F172A] space-y-2">
                  <span className="block text-xs font-semibold text-[#64748B]">Bài làm học sinh:</span>
                  {isFileUpload && structured?.fileKey ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-medium text-indigo-700">
                        <FileText className="h-4 w-4" aria-hidden="true" />
                        <span>{structured.fileName ?? structured.fileKey}</span>
                        {structured.fileSizeBytes ? (
                          <span className="text-[#64748B]">({(structured.fileSizeBytes / 1024).toFixed(1)} KB)</span>
                        ) : null}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        loading={downloadingId === item.answer_id}
                        onClick={() => void handleOpenFile(item.attempt_id, item.answer_id, structured.fileName)}
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        Mở / Tải tệp
                      </Button>
                    </div>
                  ) : null}
                  {(!isFileUpload || item.text_answer) && (
                    item.text_answer?.trim() ? (
                      <RichContentRenderer content={item.text_answer} classId={classId} compact />
                    ) : (
                      <p className="whitespace-pre-wrap">(Bỏ trống)</p>
                    )
                  )}
                </div>

                <div className="flex flex-wrap items-end gap-3 pt-1">
                  <Input
                    label={`Điểm (0 – ${item.max_points})`}
                    type="number"
                    step="0.01"
                    min={0}
                    max={item.max_points}
                    value={cur.points}
                    onChange={(e) =>
                      onChangeInput(item.answer_id, { ...cur, points: e.target.value })
                    }
                    className="w-36 font-mono-num"
                  />
                  <div className="min-w-[220px] flex-1">
                    <Input
                      label="Nhận xét cho học sinh"
                      value={cur.feedback}
                      onChange={(e) =>
                        onChangeInput(item.answer_id, { ...cur, feedback: e.target.value })
                      }
                      placeholder="Ghi chú lý do trừ/cộng điểm…"
                    />
                  </div>
                  <Button
                disabled={!cur.points.trim()}
                    loading={isSubmitting}
                    onClick={() => {
                      const parsed = Number(cur.points);
                  if (!cur.points.trim() || !Number.isFinite(parsed) || parsed < 0 || parsed > item.max_points) {
                        onInvalidPoints(item.max_points);
                        return;
                      }
                      onSaveGrade({
                        attemptId: item.attempt_id,
                        answerId: item.answer_id,
                        awardedPoints: parsed,
                        feedback: cur.feedback,
                      });
                    }}
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    Lưu điểm
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
