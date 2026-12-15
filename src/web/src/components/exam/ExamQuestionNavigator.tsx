export interface NavigatorQuestionItem {
  id: string;
  position: number;
}

export interface ExamQuestionNavigatorProps<T extends NavigatorQuestionItem> {
  questions: T[];
  currentIdx: number;
  flaggedIds: Set<string>;
  isAnswered: (q: T) => boolean;
  onSelectIndex: (idx: number) => void;
}

export function ExamQuestionNavigator<T extends NavigatorQuestionItem>({
  questions,
  currentIdx,
  flaggedIds,
  isAnswered,
  onSelectIndex,
}: ExamQuestionNavigatorProps<T>) {
  return (
    <aside className="rounded-2xl border border-[#E2E8F0] bg-white p-4 lg:col-span-1">
      <h2 className="text-sm font-semibold text-[#0F172A]">Danh sách câu hỏi</h2>
      <div className="mt-3 grid grid-cols-5 gap-2">
        {questions.map((q, i) => {
          const done = isAnswered(q);
          const flagged = flaggedIds.has(q.id);
          const active = i === currentIdx;
          return (
            <button
              key={q.id}
              type="button"
              onClick={() => onSelectIndex(i)}
              className={`relative flex h-10 items-center justify-center rounded-lg border font-mono-num text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                active
                  ? 'border-[#1D4ED8] bg-[#1D4ED8] text-white'
                  : done
                    ? 'border-[#BBF7D0] bg-[#DCFCE7] text-[#15803D]'
                    : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
              }`}
              aria-label={`Câu ${q.position}${done ? ', đã trả lời' : ', chưa trả lời'}${flagged ? ', đã đánh dấu' : ''}`}
            >
              {q.position}
              {flagged && (
                <span
                  className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-[#B45309]"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>

      <div className="mt-4 space-y-1.5 border-t border-[#E2E8F0] pt-3 text-xs text-[#64748B]">
        <p className="flex items-center gap-2">
          <span className="h-3 w-3 rounded bg-[#DCFCE7] border border-[#BBF7D0]" /> Đã trả lời
        </p>
        <p className="flex items-center gap-2">
          <span className="h-3 w-3 rounded bg-white border border-[#E2E8F0]" /> Chưa trả lời
        </p>
        <p className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#B45309]" /> Đánh dấu xem lại
        </p>
      </div>
    </aside>
  );
}
