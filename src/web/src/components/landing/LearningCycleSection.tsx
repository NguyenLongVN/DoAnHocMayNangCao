import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Clock,
  Edit3,
  FileText,
  Lock,
  Save,
  TrendingUp,
} from 'lucide-react';
import { Badge } from '../ui/Primitives';

interface CycleStep {
  id: string;
  title: string;
  description: string;
}

const STEPS: CycleStep[] = [
  {
    id: 'create-quiz',
    title: 'Thầy ra đề',
    description:
      'Tạo bài kiểm tra theo ma trận chủ đề hoặc chọn từ ngân hàng câu hỏi, đặt thời gian mở/đóng và bật giám sát thi nếu cần.',
  },
  {
    id: 'take-exam',
    title: 'Học sinh làm bài',
    description:
      'Làm bài ngay trên trình duyệt với đồng hồ đồng bộ máy chủ, đáp án tự động lưu và có lưu tạm khi rớt mạng.',
  },
  {
    id: 'diagnose',
    title: 'Chỉ ra chủ đề yếu',
    description:
      'Sau khi chấm, hệ thống tổng hợp mức nắm vững từng chủ đề và lần theo quan hệ tiên quyết để tìm chủ đề gốc còn hổng.',
  },
  {
    id: 'suggest-path',
    title: 'AI gợi ý lộ trình',
    description:
      'Từ kết quả đã tính, hệ thống soạn bản nháp lộ trình tách rõ nhóm Cần bổ sung và Cần củng cố kèm học liệu, bài luyện tập.',
  },
  {
    id: 'teacher-review',
    title: 'Giáo viên duyệt',
    description:
      'Thầy cô đọc lại, chỉnh sửa nội dung hoặc từ chối bản nháp trước khi xuất bản cho từng học sinh.',
  },
];

function StepPreview({ stepIndex }: { stepIndex: number }) {
  if (stepIndex === 0) {
    return (
      <div className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3.5 dark:border-[#282E36]">
          <div>
            <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Kiểm tra 45 phút: Ứng dụng đạo hàm
            </p>
            <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
              Lớp Toán 12A1 - Học kỳ I · Chọn câu theo ma trận chủ đề
            </p>
          </div>
          <Badge tone="info">Bản nháp</Badge>
        </div>

        <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
          <div className="rounded-xl border border-[#E2E8F0] bg-[#F8F9FC] px-3 py-2.5 dark:border-[#282E36] dark:bg-[#151C27]">
            <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">Thời lượng</p>
            <p className="mt-0.5 font-mono-num text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              45 phút
            </p>
          </div>
          <div className="rounded-xl border border-[#E2E8F0] bg-[#F8F9FC] px-3 py-2.5 dark:border-[#282E36] dark:bg-[#151C27]">
            <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">Tổng số câu</p>
            <p className="mt-0.5 font-mono-num text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              20 câu
            </p>
          </div>
          <div className="rounded-xl border border-[#E2E8F0] bg-[#F8F9FC] px-3 py-2.5 dark:border-[#282E36] dark:bg-[#151C27]">
            <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">Giám sát thi</p>
            <p className="mt-0.5 text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Bật (5 điểm vi phạm)
            </p>
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <p className="text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">
            Phân bổ câu hỏi theo chủ đề Toán 12
          </p>
          {[
            { topic: 'Tính đơn điệu và cực trị của hàm số', count: '8 câu' },
            { topic: 'Khảo sát và vẽ đồ thị hàm số', count: '7 câu' },
            { topic: 'Giá trị lớn nhất, nhỏ nhất của hàm số', count: '5 câu' },
          ].map((row) => (
            <div
              key={row.topic}
              className="flex items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 text-xs dark:border-[#282E36] dark:bg-[#151C27]"
            >
              <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">{row.topic}</span>
              <span className="shrink-0 font-mono-num font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                {row.count}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-[#475569] dark:text-[#94A3B8]">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            Trộn thứ tự câu hỏi và đáp án
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" aria-hidden="true" />
            Cấu hình riêng cho từng đề
          </span>
        </div>
      </div>
    );
  }

  if (stepIndex === 1) {
    return (
      <div className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3.5 dark:border-[#282E36]">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Kiểm tra 45 phút: Ứng dụng đạo hàm
            </p>
            <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
              Thí sinh: Trần Gia Huy · Câu 4 / 20
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone="success">
              <Save className="h-3 w-3 shrink-0" aria-hidden="true" />
              Đã lưu tự động
            </Badge>
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-[#F8F9FC] px-2.5 py-1 font-mono-num text-xs font-semibold text-[#0F172A] dark:border-[#282E36] dark:bg-[#151C27] dark:text-[#F8FAFC]">
              <Clock className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" aria-hidden="true" />
              31:40
            </span>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8F9FC]/70 p-4 dark:border-[#282E36] dark:bg-[#151C27]">
          <p className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
            Câu 4 · Trắc nghiệm 1 đáp án
          </p>
          <p className="mt-1.5 text-sm font-semibold leading-relaxed text-[#0F172A] dark:text-[#F8FAFC]">
            Cho hàm số y = x³ − 3x + 2. Hàm số nghịch biến trên khoảng nào dưới đây?
          </p>

          <div className="mt-3.5 grid gap-2 sm:grid-cols-2">
            {[
              { label: 'A', text: '(−∞; −1)', selected: false },
              { label: 'B', text: '(−1; 1)', selected: true },
              { label: 'C', text: '(1; +∞)', selected: false },
              { label: 'D', text: '(−∞; +∞)', selected: false },
            ].map((opt) => (
              <div
                key={opt.label}
                className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs ${
                  opt.selected
                    ? 'border-[#4F46E5] bg-[#EEF2FF] font-semibold text-[#312E81] dark:border-[#6366F1] dark:bg-[#1D2738] dark:text-[#E0E7FF]'
                    : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#334155] dark:border-[#282E36] dark:bg-[#131A24] dark:text-[#CBD5E1]'
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono-num text-[11px] font-bold ${
                    opt.selected
                      ? 'bg-[#4F46E5] text-white dark:bg-[#6366F1]'
                      : 'border border-[#CBD5E1] text-[#64748B] dark:border-[#282E36] dark:text-[#94A3B8]'
                  }`}
                >
                  {opt.label}
                </span>
                <span>{opt.text}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-3.5 flex items-center justify-between text-xs text-[#64748B] dark:text-[#94A3B8]">
          <span>Đồng hồ tính theo máy chủ</span>
          <span>Đáp án được lưu tạm khi mất mạng</span>
        </div>
      </div>
    );
  }

  if (stepIndex === 2) {
    return (
      <div className="p-5 sm:p-6">
        <div className="border-b border-[#E2E8F0] pb-3.5 dark:border-[#282E36]">
          <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Truy vết chủ đề yếu của Trần Gia Huy
          </p>
          <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
            Xếp theo quan hệ kiến thức tiên quyết trong môn Toán 12
          </p>
        </div>

        <div className="mt-4 space-y-2">
          <div className="rounded-xl border border-rose-200 bg-rose-50/75 p-3.5 dark:border-rose-800/60 dark:bg-rose-950/35">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                1. Tính đơn điệu và cực trị của hàm số
              </span>
              <Badge tone="danger" className="tabular-nums">
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                Cần củng cố (28%)
              </Badge>
            </div>
            <p className="mt-1 text-xs text-rose-800 dark:text-rose-200">
              Chủ đề gốc — học sinh cần nắm chắc trước khi ôn phần đồ thị.
            </p>
          </div>

          <div className="flex justify-center text-[#94A3B8]" aria-hidden="true">
            <ArrowDown className="h-4 w-4" />
          </div>

          <div className="rounded-xl border border-rose-200 bg-rose-50/45 p-3.5 dark:border-rose-800/45 dark:bg-rose-950/20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                2. Khảo sát và vẽ đồ thị hàm số
              </span>
              <Badge tone="danger" className="tabular-nums">
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                Cần củng cố (31%)
              </Badge>
            </div>
            <p className="mt-1 text-xs text-[#475569] dark:text-[#94A3B8]">
              Phụ thuộc trực tiếp vào Tính đơn điệu và cực trị của hàm số.
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8F9FC] px-3 py-2.5 dark:border-[#282E36] dark:bg-[#151C27]">
            <span className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
              Giá trị lớn nhất, nhỏ nhất
            </span>
            <Badge tone="warning" className="shrink-0 tabular-nums">
              <TrendingUp className="h-3 w-3 shrink-0" aria-hidden="true" />
              Chưa vững (68%)
            </Badge>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8F9FC] px-3 py-2.5 dark:border-[#282E36] dark:bg-[#151C27]">
            <span className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
              Tọa độ vectơ không gian
            </span>
            <Badge tone="warning" className="shrink-0 tabular-nums">
              <TrendingUp className="h-3 w-3 shrink-0" aria-hidden="true" />
              Chưa vững (76%)
            </Badge>
          </div>
        </div>
      </div>
    );
  }

  if (stepIndex === 3) {
    return (
      <div className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3.5 dark:border-[#282E36]">
          <div>
            <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Lộ trình nháp ôn tập Ứng dụng đạo hàm
            </p>
            <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
              Sắp xếp theo thứ tự kiến thức nền trước, nâng cao sau
            </p>
          </div>
          <Badge tone="info">Nguồn · Trợ lý AI</Badge>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Kiến thức cần bổ sung
            </p>
            <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              Ưu tiên lấp lỗ hổng kiến thức nền tảng trước
            </p>
            <div className="mt-2 space-y-2">
              <div className="flex items-start gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8F9FC] p-3 dark:border-[#282E36] dark:bg-[#151C27]">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-rose-100 font-mono-num text-xs font-bold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                  1
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="danger">Cần bổ sung</Badge>
                    <Badge tone="neutral">
                      <BookOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                      Ôn tập học liệu
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    Tính đơn điệu và cực trị của hàm số
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    Ôn lại bảng xét dấu đạo hàm và cách xác định điểm cực trị.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8F9FC] p-3 dark:border-[#282E36] dark:bg-[#151C27]">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-rose-100 font-mono-num text-xs font-bold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                  2
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="danger">Cần bổ sung</Badge>
                    <Badge tone="neutral">
                      <ClipboardList className="h-3 w-3 shrink-0" aria-hidden="true" />
                      Luyện tập trắc nghiệm
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    Khảo sát và vẽ đồ thị hàm số
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    Thực hành đọc bảng biến thiên, tiệm cận và nhận dạng đồ thị.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Kiến thức cần củng cố
            </p>
            <div className="mt-2 flex items-start gap-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-3 dark:border-[#282E36] dark:bg-[#151C27]">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-amber-100 font-mono-num text-xs font-bold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                3
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="warning">Cần củng cố</Badge>
                  <Badge tone="neutral">Luyện tập trắc nghiệm</Badge>
                </div>
                <p className="mt-1 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Giá trị lớn nhất, nhỏ nhất của hàm số
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3.5 dark:border-[#282E36]">
        <div>
          <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Duyệt lộ trình · Trần Gia Huy
          </p>
          <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
            Người duyệt: Thầy Nguyễn Minh Tuấn · Toán 12A1 - Học kỳ I
          </p>
        </div>
        <Badge tone="warning">Bản nháp</Badge>
      </div>

      <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8F9FC] p-4 dark:border-[#282E36] dark:bg-[#151C27]">
        <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
          Tóm tắt gửi học sinh
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-[#475569] dark:text-[#CBD5E1]">
          Ưu tiên ôn lại Tính đơn điệu và cực trị của hàm số (chủ đề gốc) trước khi luyện tập Khảo sát và vẽ đồ thị hàm số. Sau khi nắm chắc hai phần này, tiếp tục củng cố Giá trị lớn nhất, nhỏ nhất.
        </p>
        <div className="mt-3 space-y-1.5 border-t border-[#E2E8F0] pt-3 text-xs text-[#334155] dark:border-[#282E36] dark:text-[#CBD5E1]">
          <p className="flex items-center gap-2">
            <FileText className="h-3.5 w-3.5 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" aria-hidden="true" />
            <span>1. Ôn học liệu: Tính đơn điệu và cực trị của hàm số</span>
          </p>
          <p className="flex items-center gap-2">
            <ClipboardList className="h-3.5 w-3.5 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" aria-hidden="true" />
            <span>2. Luyện trắc nghiệm: Khảo sát và vẽ đồ thị hàm số</span>
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        <span className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#4F46E5] px-4 text-xs font-semibold text-white dark:bg-[#6366F1]">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          Duyệt và gửi học sinh
        </span>
        <span className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-[#FFFFFF] px-3.5 text-xs font-medium text-[#334155] dark:border-[#282E36] dark:bg-[#151C27] dark:text-[#CBD5E1]">
          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
          Chỉnh sửa
        </span>
        <span className="inline-flex min-h-[38px] items-center rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-medium text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
          Từ chối
        </span>
      </div>
      <p className="mt-3 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
        Học sinh chỉ thấy lộ trình sau khi giáo viên duyệt và xuất bản.
      </p>
    </div>
  );
}

export function LearningCycleSection() {
  const [activeIndex, setActiveIndex] = useState(0);

  return (
    <section
      id="vong-hoc-that"
      aria-labelledby="cycle-heading"
      className="scroll-mt-20 border-t border-[#E2E8F0] bg-[#FFFFFF] py-14 sm:py-16 lg:py-20 dark:border-[#282E36] dark:bg-[#0F141D]"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="max-w-2xl">
          <h2
            id="cycle-heading"
            className="text-2xl font-bold leading-tight tracking-[-0.02em] text-[#0F172A] sm:text-[32px] dark:text-[#F8FAFC]"
          >
            Một vòng học diễn ra thế nào?
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-[#475569] sm:text-base dark:text-[#CBD5E1]">
            Chọn từng bước bên dưới để xem luồng xử lý từ lúc thầy ra đề đến khi giáo viên duyệt lộ trình ôn tập cho học sinh.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 lg:mt-10 lg:grid-cols-12 lg:items-start lg:gap-8">
          {/* Danh sách 5 bước chọn tay */}
          <div
            role="tablist"
            aria-label="5 bước của một vòng học"
            className="flex flex-col gap-2 lg:col-span-5"
          >
            {STEPS.map((step, index) => {
              const isActive = index === activeIndex;
              return (
                <button
                  key={step.id}
                  type="button"
                  role="tab"
                  id={`cycle-tab-${step.id}`}
                  aria-selected={isActive}
                  aria-controls={`cycle-panel-${step.id}`}
                  onClick={() => setActiveIndex(index)}
                  className={`flex min-h-[44px] w-full items-start gap-3.5 rounded-xl border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] dark:focus-visible:ring-[#6366F1] ${
                    isActive
                      ? 'border-[#4F46E5] bg-[#EEF2FF]/70 dark:border-[#6366F1] dark:bg-[#151C27]'
                      : 'border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8F9FC] dark:border-[#282E36] dark:bg-[#131A24] dark:hover:bg-[#151C27]'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg font-mono-num text-xs font-bold ${
                      isActive
                        ? 'bg-[#4F46E5] text-white dark:bg-[#6366F1]'
                        : 'bg-[#F1F5F9] text-[#475569] dark:bg-[#1D2738] dark:text-[#94A3B8]'
                    }`}
                  >
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block text-sm font-semibold ${
                        isActive
                          ? 'text-[#312E81] dark:text-[#F8FAFC]'
                          : 'text-[#0F172A] dark:text-[#E2E8F0]'
                      }`}
                    >
                      {step.title}
                    </span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                      {step.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {/* Khung xem trước đổi theo bước */}
          <figure className="m-0 lg:col-span-7">
            <div
              role="tabpanel"
              id={`cycle-panel-${STEPS[activeIndex].id}`}
              aria-labelledby={`cycle-tab-${STEPS[activeIndex].id}`}
              className="min-h-[340px] overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-[0_14px_38px_-24px_rgba(15,23,42,0.18)] transition-opacity duration-150 motion-reduce:transition-none dark:border-[#282E36] dark:bg-[#131A24] dark:shadow-[0_14px_38px_-24px_rgba(0,0,0,0.6)]"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8F9FC] px-4 py-2.5 dark:border-[#282E36] dark:bg-[#0F141D]">
                <span className="truncate text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">
                  Bước {activeIndex + 1} / {STEPS.length} · {STEPS[activeIndex].title}
                </span>
                <span className="shrink-0 text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                  Toán 12A1 - Học kỳ I
                </span>
              </div>
              <StepPreview key={STEPS[activeIndex].id} stepIndex={activeIndex} />
            </div>
            <figcaption className="mt-2.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
              Giao diện minh họa với dữ liệu mẫu
            </figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
