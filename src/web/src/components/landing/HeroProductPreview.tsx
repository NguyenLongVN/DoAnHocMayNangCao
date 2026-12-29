import { AlertTriangle, BookOpen, ClipboardList, TrendingUp } from 'lucide-react';
import { Badge } from '../ui/Primitives';

interface TopicRow {
  id: string;
  name: string;
  percent: number;
  status: 'GAP' | 'SHAKY';
  label: string;
  barClass: string;
  tone: 'danger' | 'warning';
  note: string;
}

const DEMO_TOPICS: TopicRow[] = [
  {
    id: 'math12-monotone',
    name: 'Tính đơn điệu và cực trị của hàm số',
    percent: 28,
    status: 'GAP',
    label: 'Cần củng cố',
    barClass: 'bg-rose-500 dark:bg-rose-400',
    tone: 'danger',
    note: 'Chủ đề gốc cần bổ sung trước',
  },
  {
    id: 'math12-graph',
    name: 'Khảo sát và vẽ đồ thị hàm số',
    percent: 31,
    status: 'GAP',
    label: 'Cần củng cố',
    barClass: 'bg-rose-500 dark:bg-rose-400',
    tone: 'danger',
    note: 'Phụ thuộc Tính đơn điệu và cực trị',
  },
  {
    id: 'math12-extrema',
    name: 'Giá trị lớn nhất, nhỏ nhất của hàm số',
    percent: 68,
    status: 'SHAKY',
    label: 'Chưa vững',
    barClass: 'bg-amber-500 dark:bg-amber-400',
    tone: 'warning',
    note: 'Nên luyện thêm để đạt mức thành thạo',
  },
  {
    id: 'math12-vector',
    name: 'Tọa độ của vectơ trong không gian',
    percent: 76,
    status: 'SHAKY',
    label: 'Chưa vững',
    barClass: 'bg-amber-500 dark:bg-amber-400',
    tone: 'warning',
    note: 'Cần ôn thêm câu hỏi vận dụng',
  },
];

const DEMO_STEPS = [
  {
    order: 1,
    group: 'Cần bổ sung',
    topic: 'Tính đơn điệu và cực trị của hàm số',
    action: 'Ôn tập học liệu',
    icon: BookOpen,
  },
  {
    order: 2,
    group: 'Cần bổ sung',
    topic: 'Khảo sát và vẽ đồ thị hàm số',
    action: 'Luyện tập trắc nghiệm',
    icon: ClipboardList,
  },
];

export function HeroProductPreview() {
  return (
    <figure className="m-0">
      <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-[0_18px_45px_-24px_rgba(15,23,42,0.22)] dark:border-[#282E36] dark:bg-[#131A24] dark:shadow-[0_18px_45px_-24px_rgba(0,0,0,0.65)]">
        {/* Thanh tiêu đề thẻ minh họa */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] bg-[#F8F9FC] px-4 py-2.5 dark:border-[#282E36] dark:bg-[#0F141D]">
          <span className="min-w-0 truncate text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">
            Toán 12A1 - Học kỳ I · Trần Gia Huy
          </span>
          <Badge tone="warning" className="shrink-0">
            Chờ giáo viên duyệt
          </Badge>
        </div>

        {/* Thân mảnh giao diện */}
        <div className="p-4 sm:p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#E2E8F0] pb-3 dark:border-[#282E36]">
            <div>
              <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Mức độ nắm vững theo chủ đề
              </p>
              <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
                Cập nhật từ bài kiểm tra và bài luyện tập đã chấm
              </p>
            </div>
            <span className="text-xs font-medium text-[#475569] dark:text-[#94A3B8]">
              GV: Thầy Nguyễn Minh Tuấn
            </span>
          </div>

          {/* Danh sách chủ đề */}
          <ul className="mt-3.5 space-y-2.5" aria-label="Ví dụ mức độ nắm vững theo chủ đề">
            {DEMO_TOPICS.map((topic) => (
              <li
                key={topic.id}
                className="rounded-xl border border-[#E2E8F0] bg-[#F8F9FC]/70 px-3.5 py-2.5 dark:border-[#282E36] dark:bg-[#151C27]"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#0F172A] sm:truncate dark:text-[#F8FAFC]">
                      {topic.name}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                      {topic.note}
                    </p>
                  </div>
                  <Badge tone={topic.tone} className="w-fit shrink-0 tabular-nums">
                    {topic.status === 'GAP' ? (
                      <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                    ) : (
                      <TrendingUp className="h-3 w-3 shrink-0" aria-hidden="true" />
                    )}
                    {topic.label} ({topic.percent}%)
                  </Badge>
                </div>
                <div
                  className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#0B0F14]"
                  aria-hidden="true"
                >
                  <div
                    className={`h-full rounded-full ${topic.barClass}`}
                    style={{ width: `${topic.percent}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>

          {/* Lộ trình đề xuất */}
          <div className="mt-4 rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/75 p-3.5 dark:border-[#6366F1]/35 dark:bg-[#151C27]">
            <p className="text-xs font-semibold text-[#312E81] dark:text-[#C7D2FE]">
              Lộ trình nháp đề xuất (ưu tiên chủ đề gốc)
            </p>
            <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
              {DEMO_STEPS.map((step) => {
                const Icon = step.icon;
                return (
                  <div
                    key={step.order}
                    className="flex items-start gap-2.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 dark:border-[#282E36] dark:bg-[#131A24]"
                  >
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#EEF2FF] font-mono-num text-[11px] font-semibold text-[#4F46E5] dark:bg-[#1D2738] dark:text-[#818CF8]">
                      {step.order}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold leading-snug text-[#0F172A] dark:text-[#F8FAFC]">
                        {step.topic}
                      </p>
                      <div className="mt-1 flex flex-col gap-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        <span className="inline-flex items-center gap-1">
                          <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                          {step.action}
                        </span>
                        <span className="font-medium text-rose-700 dark:text-rose-300">
                          Nhóm: {step.group}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <figcaption className="mt-2.5 text-center text-xs text-[#64748B] dark:text-[#94A3B8] lg:text-left">
        Giao diện minh họa với dữ liệu mẫu
      </figcaption>
    </figure>
  );
}
