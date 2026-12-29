import { useEffect } from 'react';
import type React from 'react';
import { Link } from 'react-router-dom';
import { GraduationCap, Moon, Sun } from 'lucide-react';
import { useThemeStore } from '../stores/themeStore';
import { HeroProductPreview } from '../components/landing/HeroProductPreview';
import { LearningCycleSection } from '../components/landing/LearningCycleSection';
import { TeacherSection } from '../components/landing/TeacherSection';
import { StudentSection } from '../components/landing/StudentSection';

const PAGE_TITLE = 'SmartClass — Lớp học trực tuyến & lộ trình ôn tập theo chủ đề';
const PAGE_DESCRIPTION =
  'SmartClass giúp giáo viên tổ chức lớp học, kiểm tra trực tuyến và theo dõi mức nắm vững từng chủ đề để học sinh ôn đúng phần còn thiếu.';

export function LandingPage() {
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  useEffect(() => {
    document.title = PAGE_TITLE;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.appendChild(meta);
    }
    meta.content = PAGE_DESCRIPTION;
  }, []);

  const handleScrollToCycle = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const target = document.getElementById('vong-hoc-that');
    if (!target) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F8F9FC] text-[#0F172A] dark:bg-[#0B0F14] dark:text-[#F8FAFC]">
      {/* 1. Thanh trên */}
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-[#F8F9FC]/95 backdrop-blur-sm dark:border-[#282E36] dark:bg-[#0F141D]/95">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-3.5 sm:px-6">
          <Link
            to="/"
            className="flex min-h-[40px] shrink-0 items-center gap-2 rounded-xl pr-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] dark:focus-visible:ring-[#6366F1]"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#4F46E5] text-white sm:h-9 sm:w-9 dark:bg-[#6366F1]">
              <GraduationCap className="h-[18px] w-[18px] sm:h-5 sm:w-5" aria-hidden="true" />
            </span>
            <span className="text-[15px] font-bold tracking-tight text-[#0F172A] sm:text-base dark:text-[#F8FAFC]">
              SmartClass
            </span>
          </Link>

          <nav aria-label="Điều hướng tài khoản" className="flex shrink-0 items-center gap-1 sm:gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Chuyển sang chế độ sáng' : 'Chuyển sang chế độ tối'}
              title={theme === 'dark' ? 'Chế độ sáng' : 'Chế độ tối'}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] text-[#475569] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] dark:border-[#282E36] dark:bg-[#151C27] dark:text-[#CBD5E1] dark:hover:bg-[#1D2738] dark:hover:text-[#F8FAFC]"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <Link
              to="/login"
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center whitespace-nowrap rounded-xl px-2 text-[13px] font-medium text-[#334155] transition-colors hover:bg-[#EEF2FF]/70 hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] sm:px-3.5 sm:text-sm dark:text-[#CBD5E1] dark:hover:bg-[#151C27] dark:hover:text-[#F8FAFC]"
            >
              Đăng nhập
            </Link>

            <Link
              to="/register"
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center whitespace-nowrap rounded-xl bg-[#4F46E5] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#4338CA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] focus-visible:ring-offset-2 sm:px-4 sm:text-sm dark:bg-[#6366F1] dark:hover:bg-[#818CF8] dark:focus-visible:ring-offset-[#0F141D]"
            >
              Đăng ký
            </Link>
          </nav>
        </div>
      </header>

      <main>
        {/* 2. Mở đầu */}
        <section
          aria-labelledby="hero-heading"
          className="mx-auto max-w-6xl px-4 pb-12 pt-7 sm:px-6 lg:pb-16 lg:pt-12"
        >
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="lg:col-span-5">
              {/* Câu đề từ nổi bật ngay trên tiêu đề */}
              <figure className="m-0 mb-5 border-l-[3px] border-[#4F46E5] pl-3.5 dark:border-[#6366F1]">
                <blockquote className="m-0 whitespace-nowrap text-[18px] font-bold leading-snug tracking-[-0.01em] text-[#4F46E5] sm:text-[22px] dark:text-[#818CF8]">
                  “Học, học nữa, học mãi”
                </blockquote>
                <figcaption className="mt-0.5 text-[14px] font-normal text-[#475569] dark:text-[#94A3B8]">
                  — V.I. Lênin
                </figcaption>
              </figure>

              <h1
                id="hero-heading"
                className="text-[30px] font-bold leading-[1.16] tracking-[-0.025em] text-[#0F172A] text-balance sm:text-[38px] lg:text-[42px] dark:text-[#F8FAFC]"
              >
                Biết học sinh<br className="hidden lg:inline" /> đang hổng ở đâu,<br /> và ôn đúng chỗ đó
              </h1>

              <p className="mt-4 max-w-[52ch] text-[15px] leading-relaxed text-[#475569] sm:text-base dark:text-[#CBD5E1]">
                SmartClass gộp quản lý lớp, kiểm tra trực tuyến và lộ trình ôn tập vào một nơi — điểm bài làm cập nhật mức độ nắm từng chủ đề để thầy trò ôn đúng phần còn thiếu.
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Link
                  to="/register"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#4F46E5] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#4338CA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] focus-visible:ring-offset-2 sm:text-[15px] dark:bg-[#6366F1] dark:hover:bg-[#818CF8] dark:focus-visible:ring-offset-[#0B0F14]"
                >
                  Đăng ký tài khoản
                </Link>
                <a
                  href="#vong-hoc-that"
                  onClick={handleScrollToCycle}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#CBD5E1] bg-[#FFFFFF] px-5 text-sm font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] sm:text-[15px] dark:border-[#282E36] dark:bg-[#151C27] dark:text-[#F8FAFC] dark:hover:bg-[#1D2738]"
                >
                  Xem cách hoạt động
                </a>
              </div>

              <p className="mt-3.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                Tự đăng ký cho cả Giáo viên và Học sinh bằng email hoặc Google.
              </p>
            </div>

            <div className="lg:col-span-7">
              <HeroProductPreview />
            </div>
          </div>
        </section>

        {/* 3. Một vòng học thật */}
        <LearningCycleSection />

        {/* 4. Dành cho giáo viên */}
        <TeacherSection />

        {/* 5. Dành cho học sinh */}
        <StudentSection />

        {/* 6. Kết trang */}
        <section
          aria-labelledby="cta-heading"
          className="border-t border-[#E2E8F0] bg-[#EEF2FF]/60 py-14 sm:py-16 dark:border-[#282E36] dark:bg-[#131A24]"
        >
          <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-4 sm:px-6 md:flex-row md:items-center">
            <div className="max-w-2xl">
              <h2
                id="cta-heading"
                className="text-2xl font-bold tracking-[-0.02em] text-[#0F172A] sm:text-[28px] dark:text-[#F8FAFC]"
              >
                Sẵn sàng dùng thử với lớp học của bạn?
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#475569] sm:text-[15px] dark:text-[#CBD5E1]">
                Tạo tài khoản Giáo viên để mở lớp, hoặc tài khoản Học sinh để vào lớp bằng mã.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                to="/register"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#4F46E5] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#4338CA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] focus-visible:ring-offset-2 sm:text-[15px] dark:bg-[#6366F1] dark:hover:bg-[#818CF8] dark:focus-visible:ring-offset-[#131A24]"
              >
                Đăng ký tài khoản
              </Link>
              <Link
                to="/login"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#CBD5E1] bg-[#FFFFFF] px-5 text-sm font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] sm:text-[15px] dark:border-[#282E36] dark:bg-[#151C27] dark:text-[#F8FAFC] dark:hover:bg-[#1D2738]"
              >
                Đăng nhập
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E2E8F0] bg-[#F8F9FC] py-6 dark:border-[#282E36] dark:bg-[#0B0F14]">
        <div className="mx-auto max-w-6xl px-4 text-xs text-[#64748B] sm:px-6 dark:text-[#94A3B8]">
          SmartClass — Lớp học trực tuyến & lộ trình ôn tập theo chủ đề.
        </div>
      </footer>
    </div>
  );
}

export default LandingPage;
