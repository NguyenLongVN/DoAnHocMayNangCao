import { Badge } from '../ui/Primitives';

const TEACHER_FEATURES = [
  {
    title: 'Lớp học và mã lớp',
    body: 'Tạo lớp theo môn, phát mã mời 8 ký tự dùng xuyên suốt (chỉ hết hạn khi lưu trữ lớp hoặc khi giáo viên đổi mã mới). Chọn cho học sinh vào thẳng hoặc duyệt từng yêu cầu.',
  },
  {
    title: 'Học liệu gắn chủ đề',
    body: 'Đăng tệp PDF, liên kết hoặc video cho cả lớp. Có gợi ý gắn chủ đề từ tiêu đề và mô tả để thầy cô rà soát trước khi lưu.',
  },
  {
    title: 'Bài tập',
    body: 'Giao bài tập dạng câu hỏi hoặc nộp tệp, văn bản kèm hạn nộp. Theo dõi ai đã nộp, chấm điểm và gửi nhận xét ngay trên từng bài.',
  },
  {
    title: 'Ngân hàng câu hỏi và cây chủ đề',
    body: 'Sắp xếp câu hỏi theo chủ đề phân cấp, đặt quan hệ tiên quyết và dùng nhiều dạng câu: trắc nghiệm một/nhiều đáp án, đúng/sai nhiều ý, điền khuyết, ghép nối, sắp xếp, tự luận, nộp tệp.',
  },
  {
    title: 'Nhập đề từ Word và PDF',
    body: 'Tải tệp .docx hoặc .pdf (tối đa 10 MB), xem trước từng câu đã tách, chọn chủ đề và chỉnh đáp án đúng trước khi chèn vào đề.',
  },
  {
    title: 'Giám sát thi bật/tắt theo từng đề',
    body: 'Giáo viên tự bật/tắt và cấu hình ngưỡng cho từng bài kiểm tra: toàn màn hình, chặn sao chép/dán, ghi nhật ký rời tab hoặc thoát toàn màn hình, tùy chọn tự nộp khi vượt ngưỡng để làm bằng chứng xem xét.',
  },
  {
    title: 'Phân tích lớp học',
    body: 'Xem phổ điểm, điểm trung bình, trung vị, tỷ lệ nộp bài, các chủ đề học sinh còn yếu và nhật ký vi phạm để quyết định công nhận hay hủy lượt thi.',
  },
];

export function TeacherSection() {
  return (
    <section
      aria-labelledby="teacher-heading"
      className="border-t border-[#E2E8F0] bg-[#F8F9FC] py-14 sm:py-16 lg:py-20 dark:border-[#282E36] dark:bg-[#0B0F14]"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start lg:gap-12">
          {/* Cột trái: tiêu đề + mảnh UI phân tích lớp */}
          <div className="lg:col-span-5">
            <h2
              id="teacher-heading"
              className="text-2xl font-bold leading-tight tracking-[-0.02em] text-[#0F172A] sm:text-[30px] dark:text-[#F8FAFC]"
            >
              Dành cho giáo viên
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#475569] dark:text-[#CBD5E1]">
              Gom việc mở lớp, giao bài, soạn đề và theo dõi kết quả về một chỗ — thầy cô luôn nắm quyền duyệt trước khi gửi cho học sinh.
            </p>

            <figure className="m-0 mt-6">
              <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#282E36] dark:bg-[#131A24]">
                <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8F9FC] px-4 py-2.5 dark:border-[#282E36] dark:bg-[#0F141D]">
                  <span className="truncate text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">
                    Phân tích · Toán 12A1 - Học kỳ I
                  </span>
                  <span className="shrink-0 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    Thầy Nguyễn Minh Tuấn
                  </span>
                </div>

                <div className="p-4">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-xl border border-[#E2E8F0] bg-[#F8F9FC] p-2.5 dark:border-[#282E36] dark:bg-[#151C27]">
                      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">Tỷ lệ nộp</p>
                      <p className="mt-0.5 font-mono-num text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        100%
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#E2E8F0] bg-[#F8F9FC] p-2.5 dark:border-[#282E36] dark:bg-[#151C27]">
                      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">Điểm TB</p>
                      <p className="mt-0.5 font-mono-num text-base font-bold text-[#4F46E5] dark:text-[#818CF8]">
                        6,85
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#E2E8F0] bg-[#F8F9FC] p-2.5 dark:border-[#282E36] dark:bg-[#151C27]">
                      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">Trung vị</p>
                      <p className="mt-0.5 font-mono-num text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        7,00
                      </p>
                    </div>
                  </div>

                  <div className="mt-3.5 space-y-2">
                    <p className="text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">
                      Chủ đề cả lớp còn yếu
                    </p>
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8F9FC]/70 px-3 py-2 dark:border-[#282E36] dark:bg-[#151C27]">
                      <span className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        Tính đơn điệu và cực trị của hàm số
                      </span>
                      <Badge tone="danger" className="shrink-0">
                        Cần củng cố
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8F9FC]/70 px-3 py-2 dark:border-[#282E36] dark:bg-[#151C27]">
                      <span className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        Khảo sát và vẽ đồ thị hàm số
                      </span>
                      <Badge tone="warning" className="shrink-0">
                        Chưa vững
                      </Badge>
                    </div>
                  </div>
                </div>
              </div>
              <figcaption className="mt-2.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                Giao diện minh họa với dữ liệu mẫu
              </figcaption>
            </figure>
          </div>

          {/* Cột phải: danh sách tính năng cấu trúc sạch */}
          <dl className="m-0 divide-y divide-[#E2E8F0] border-y border-[#E2E8F0] lg:col-span-7 dark:divide-[#282E36] dark:border-[#282E36]">
            {TEACHER_FEATURES.map((item) => (
              <div key={item.title} className="grid grid-cols-1 gap-1.5 py-4 sm:grid-cols-12 sm:gap-4">
                <dt className="text-sm font-semibold text-[#0F172A] sm:col-span-4 dark:text-[#F8FAFC]">
                  {item.title}
                </dt>
                <dd className="m-0 text-sm leading-relaxed text-[#475569] sm:col-span-8 dark:text-[#CBD5E1]">
                  {item.body}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
