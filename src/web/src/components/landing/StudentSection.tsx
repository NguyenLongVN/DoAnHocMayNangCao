import { BookOpen, CalendarDays, ClipboardList } from 'lucide-react';
import { Badge } from '../ui/Primitives';

const STUDENT_FEATURES = [
  {
    title: 'Vào lớp bằng mã',
    body: 'Nhập mã 8 ký tự giáo viên gửi để vào lớp Toán 12 hay môn khác, mở ngay học liệu, bài tập và bài kiểm tra đang giao.',
  },
  {
    title: 'Lịch học và hạn nộp',
    body: 'Xem tập trung giờ mở/đóng bài kiểm tra, hạn nộp bài tập và gợi ý ôn tập theo tuần, tách rõ việc bắt buộc và việc tự ôn.',
  },
  {
    title: 'Làm bài tập trung',
    body: 'Đồng hồ đếm ngược theo máy chủ, đáp án tự động lưu khi đang làm (lưu tạm cục bộ khi mất mạng), xem kết quả theo cài đặt của giáo viên.',
  },
  {
    title: 'Lộ trình ôn tập cá nhân',
    body: 'Khi giáo viên duyệt, xem rõ điểm mạnh, phần cần ưu tiên bổ sung, mở học liệu liên quan và luyện tập đúng chủ đề còn yếu.',
  },
];

export function StudentSection() {
  return (
    <section
      aria-labelledby="student-heading"
      className="border-t border-[#E2E8F0] bg-[#FFFFFF] py-14 sm:py-16 lg:py-20 dark:border-[#282E36] dark:bg-[#0F141D]"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center lg:gap-12">
          {/* Cột trái trên desktop: mảnh UI lịch học & lộ trình học sinh */}
          <figure className="m-0 order-2 lg:order-1 lg:col-span-6">
            <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#282E36] dark:bg-[#131A24]">
              <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8F9FC] px-4 py-2.5 dark:border-[#282E36] dark:bg-[#0F141D]">
                <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">
                  <CalendarDays className="h-3.5 w-3.5 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" aria-hidden="true" />
                  Lịch học và lộ trình · Trần Gia Huy
                </span>
                <span className="shrink-0 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  Toán 12A1 - Học kỳ I
                </span>
              </div>

              <div className="space-y-4 p-4 sm:p-5">
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">
                    Việc sắp tới trong tuần
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FC] px-3.5 py-2.5 dark:border-[#282E36] dark:bg-[#151C27]">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                        Kiểm tra 45 phút: Ứng dụng đạo hàm
                      </p>
                      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        Lịch bắt buộc · Hạn đóng 20:00 Thứ Năm
                      </p>
                    </div>
                    <Badge tone="info">Đang mở</Badge>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FC] px-3.5 py-2.5 dark:border-[#282E36] dark:bg-[#151C27]">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                        Bài tập: Khảo sát hàm số bậc ba
                      </p>
                      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        Lịch bắt buộc · Hạn nộp 21:00 Thứ Sáu
                      </p>
                    </div>
                    <Badge tone="warning">Sắp đến hạn</Badge>
                  </div>
                </div>

                <div className="border-t border-[#E2E8F0] pt-4 dark:border-[#282E36]">
                  <p className="text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">
                    Lộ trình ôn tập đã được thầy duyệt
                  </p>
                  <div className="mt-2 space-y-2">
                    <div className="flex items-start justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 dark:border-[#282E36] dark:bg-[#151C27]">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                            Ôn học liệu: Tính đơn điệu và cực trị của hàm số
                          </p>
                          <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                            Bước 1 · Học liệu PDF
                          </p>
                        </div>
                      </div>
                      <Badge tone="danger" className="shrink-0">
                        Cần bổ sung
                      </Badge>
                    </div>

                    <div className="flex items-start justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 dark:border-[#282E36] dark:bg-[#151C27]">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <ClipboardList className="mt-0.5 h-4 w-4 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                            Luyện trắc nghiệm: Khảo sát và vẽ đồ thị hàm số
                          </p>
                          <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                            Bước 2 · Bộ câu ôn tập
                          </p>
                        </div>
                      </div>
                      <Badge tone="danger" className="shrink-0">
                        Cần bổ sung
                      </Badge>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <figcaption className="mt-2.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
              Giao diện minh họa với dữ liệu mẫu
            </figcaption>
          </figure>

          {/* Cột phải: tiêu đề + 4 lợi ích */}
          <div className="order-1 lg:order-2 lg:col-span-6">
            <h2
              id="student-heading"
              className="text-2xl font-bold leading-tight tracking-[-0.02em] text-[#0F172A] sm:text-[30px] dark:text-[#F8FAFC]"
            >
              Dành cho học sinh
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#475569] dark:text-[#CBD5E1]">
              Không phải đoán xem mình cần học lại chương nào trước — lịch hạn nộp và thứ tự ôn tập đều nằm gọn trong một màn hình.
            </p>

            <dl className="m-0 mt-6 divide-y divide-[#E2E8F0] border-y border-[#E2E8F0] dark:divide-[#282E36] dark:border-[#282E36]">
              {STUDENT_FEATURES.map((item) => (
                <div key={item.title} className="py-4">
                  <dt className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    {item.title}
                  </dt>
                  <dd className="m-0 mt-1 text-sm leading-relaxed text-[#475569] dark:text-[#CBD5E1]">
                    {item.body}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}
