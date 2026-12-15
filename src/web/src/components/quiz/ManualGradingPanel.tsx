import { CheckCircle2 } from 'lucide-react';
import { formatStatusLabel } from '../../lib/displayLabels';
import { Badge, Button, EmptyState, Input, Skeleton } from '../ui/Primitives';

export interface ManualGradeQueueItem {
  answer_id: string;
  attempt_id: string;
  position: number;
  max_points: number;
  status: string;
  content_snapshot: string;
  grading_rubric?: string | null;
  text_answer?: string | null;
  awarded_points?: number | null;
}

export interface GradeInputState {
  points: string;
  feedback: string;
}

export interface ManualGradingPanelProps {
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
}

export function ManualGradingPanel({
  isLoading,
  items,
  gradeInputs,
  isSubmitting,
  onChangeInput,
  onInvalidPoints,
  onSaveGrade,
}: ManualGradingPanelProps) {
  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
        <h2 className="text-base font-semibold text-[#0F172A]">Hàng đợi câu trả lời tự luận (SHORT)</h2>
        <p className="mt-1 text-xs text-[#64748B]">
          Điểm tự luận hỗ trợ tối đa 2 chữ số thập phân. Sau khi chấm hết các câu chờ, hệ thống tự động đưa bài thi vào hàng đợi phân tích AI.
        </p>
      </div>

      {isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : items.length === 0 ? (
        <EmptyState
          title="Không có câu trả lời chờ chấm"
          description="Các câu hỏi tự luận (SHORT) hoặc chưa tự động khớp đáp án sẽ hiển thị tại đây."
        />
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const cur = gradeInputs[item.answer_id] ?? {
              points: item.awarded_points != null ? String(item.awarded_points) : '',
              feedback: '',
            };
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
                    <span className="text-sm font-semibold text-[#0F172A]">
                      Câu #{item.position} • Điểm tối đa: <span className="font-mono-num">{item.max_points}</span>
                    </span>
                  </div>
                  <span className="text-xs text-[#64748B]">
                    Bài tự luận câu #{item.position}
                  </span>
                </div>

                <p className="text-sm font-medium text-[#0F172A]">{item.content_snapshot}</p>

                {item.grading_rubric && (
                  <div className="rounded-lg bg-[#EFF6FF] p-3 text-xs text-[#1E3A8A]">
                    <span className="font-semibold">Tiêu chí chấm (Rubric):</span> {item.grading_rubric}
                  </div>
                )}

                <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm text-[#0F172A]">
                  <span className="block text-xs font-semibold text-[#64748B]">Bài làm học sinh:</span>
                  <p className="mt-1 whitespace-pre-wrap">{item.text_answer || '(Bỏ trống)'}</p>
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
                    loading={isSubmitting}
                    onClick={() => {
                      const parsed = Number(cur.points);
                      if (Number.isNaN(parsed) || parsed < 0 || parsed > item.max_points) {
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
