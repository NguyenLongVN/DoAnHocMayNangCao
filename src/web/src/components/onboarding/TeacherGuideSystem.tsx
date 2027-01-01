import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Database,
  FileText,
  GraduationCap,
  HelpCircle,
  Sparkles,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { AuthUser } from '../../stores/authStore';
import {
  TEACHER_GUIDE_GROUPS,
  TEACHER_GUIDE_STEPS,
  readTeacherGuideState,
  shouldAutoShowTeacherWelcome,
  writeTeacherGuideState,
  type TeacherGuideStep,
} from '../../lib/teacherOnboarding';

const GROUP_ICONS: Record<string, LucideIcon> = {
  start: GraduationCap,
  classes: BookOpen,
  'materials-homework': FileText,
  'bank-exams': Database,
  results: BarChart3,
  'ai-path': Sparkles,
};

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface TeacherGuideSystemProps {
  user: AuthUser | null;
  externalOpenRequest: number;
}

function findVisibleTargetRect(selector?: string): SpotlightRect | null {
  if (!selector || typeof document === 'undefined') return null;
  try {
    const candidates = Array.from(document.querySelectorAll(selector));
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return {
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function TeacherGuideSystem({ user, externalOpenRequest }: TeacherGuideSystemProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [activeMode, setActiveMode] = useState<'tour' | 'topics'>('tour');
  const [stepIndex, setStepIndex] = useState(0);
  const [selectedGroupId, setSelectedGroupId] = useState<string>(TEACHER_GUIDE_GROUPS[0].id);
  const [spotlightRect, setSpotlightRect] = useState<SpotlightRect | null>(null);

  useEffect(() => {
    if (!user || user.sysRole !== 'TEACHER') {
      setWelcomeOpen(false);
      setGuideOpen(false);
      return;
    }
    const saved = readTeacherGuideState(user.id);
    if (saved && saved.lastStep < TEACHER_GUIDE_STEPS.length) {
      setStepIndex(saved.lastStep);
    }
    if (shouldAutoShowTeacherWelcome(user)) {
      setWelcomeOpen(true);
    }
  }, [user]);

  useEffect(() => {
    if (externalOpenRequest > 0 && user?.sysRole === 'TEACHER') {
      setWelcomeOpen(false);
      setGuideOpen(true);
    }
  }, [externalOpenRequest, user?.sysRole]);

  const currentStep = TEACHER_GUIDE_STEPS[stepIndex] ?? TEACHER_GUIDE_STEPS[0];

  useEffect(() => {
    if (!guideOpen || activeMode !== 'tour' || user?.sysRole !== 'TEACHER') {
      setSpotlightRect(null);
      return;
    }

    const updateSpotlight = () => {
      setSpotlightRect(findVisibleTargetRect(currentStep.targetSelector));
    };

    updateSpotlight();
    window.addEventListener('resize', updateSpotlight);
    window.addEventListener('scroll', updateSpotlight, true);
    return () => {
      window.removeEventListener('resize', updateSpotlight);
      window.removeEventListener('scroll', updateSpotlight, true);
    };
  }, [guideOpen, activeMode, currentStep.targetSelector, location.pathname, user?.sysRole]);

  if (!user || user.sysRole !== 'TEACHER') {
    return null;
  }

  const progressPercent = Math.round(((stepIndex + 1) / TEACHER_GUIDE_STEPS.length) * 100);
  const selectedGroup =
    TEACHER_GUIDE_GROUPS.find((g) => g.id === selectedGroupId) ?? TEACHER_GUIDE_GROUPS[0];
  const groupSteps = TEACHER_GUIDE_STEPS.filter((s) => s.groupId === selectedGroup.id);

  const handleStartTour = () => {
    setWelcomeOpen(false);
    setActiveMode('tour');
    setStepIndex(0);
    setGuideOpen(true);
    writeTeacherGuideState(user.id, 'IN_PROGRESS', 0);
  };

  const handleDeferWelcome = () => {
    setWelcomeOpen(false);
    writeTeacherGuideState(user.id, 'DISMISSED', stepIndex);
  };

  const handleSkipTour = () => {
    setGuideOpen(false);
    writeTeacherGuideState(user.id, 'DISMISSED', stepIndex);
  };

  const handleCompleteTour = () => {
    setGuideOpen(false);
    writeTeacherGuideState(user.id, 'COMPLETED', TEACHER_GUIDE_STEPS.length - 1);
  };

  const handleChangeStep = (nextIdx: number) => {
    const bounded = Math.max(0, Math.min(TEACHER_GUIDE_STEPS.length - 1, nextIdx));
    setStepIndex(bounded);
    writeTeacherGuideState(user.id, 'IN_PROGRESS', bounded);
  };

  // Keep Guided Tour open at the same step when navigating to another page.
  const handleNavigateTarget = (step: TeacherGuideStep) => {
    if (!step.targetPath) return;
    writeTeacherGuideState(user.id, 'IN_PROGRESS', stepIndex);
    if (activeMode === 'topics') {
      setGuideOpen(false);
    }
    navigate(step.targetPath);
  };

  const StepIcon = GROUP_ICONS[currentStep.groupId] ?? HelpCircle;

  const popoverStyle: React.CSSProperties | undefined = (() => {
    if (!spotlightRect || typeof window === 'undefined' || window.innerWidth < 768) {
      return undefined;
    }
    const width = Math.min(430, window.innerWidth - 32);
    const spaceRight = window.innerWidth - (spotlightRect.left + spotlightRect.width);
    const left =
      spaceRight >= width + 24
        ? spotlightRect.left + spotlightRect.width + 16
        : Math.max(16, Math.min(spotlightRect.left, window.innerWidth - width - 16));
    const top = Math.max(16, Math.min(spotlightRect.top, window.innerHeight - 460));
    return {
      position: 'fixed',
      top,
      left,
      width,
    };
  })();

  return (
    <>
      {/* First-login Welcome Modal */}
      {welcomeOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px] dark:bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-labelledby="teacher-welcome-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-[#282E36] dark:bg-[#131A24]">
            <div className="flex items-start justify-between gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                <GraduationCap className="h-6 w-6" aria-hidden="true" />
              </div>
              <button
                type="button"
                aria-label="Đóng thông báo chào mừng"
                onClick={handleDeferWelcome}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-[#1D2633] dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <h2
              id="teacher-welcome-title"
              className="mt-4 text-xl font-bold tracking-tight text-slate-900 dark:text-white"
            >
              Chào mừng bạn đến với SmartClass!
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Chúng tôi sẽ giúp bạn làm quen với các chức năng quản lý lớp học, giao bài tập và tổ chức kiểm tra theo quy trình thực tế.
            </p>

            <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3.5 text-xs leading-relaxed text-indigo-900 dark:border-indigo-500/30 dark:bg-indigo-950/30 dark:text-indigo-200">
              <strong className="block font-semibold">Quy trình gợi ý:</strong>
              Tạo lớp học → Mời học sinh → Đăng học liệu → Giao bài tập → Tạo bài kiểm tra → Theo dõi kết quả &amp; Lộ trình AI.
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={handleDeferWelcome}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-200 dark:hover:bg-[#1D2633]"
              >
                Để sau
              </button>
              <button
                type="button"
                onClick={handleStartTour}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                Bắt đầu hướng dẫn
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spotlight Ring (non-blocking) for Tour Mode */}
      {guideOpen && activeMode === 'tour' && spotlightRect && (
        <div
          aria-hidden="true"
          data-testid="tour-spotlight"
          className="pointer-events-none fixed z-40 rounded-xl ring-4 ring-indigo-500/80 transition-all duration-200"
          style={{
            top: Math.max(0, spotlightRect.top - 4),
            left: Math.max(0, spotlightRect.left - 4),
            width: spotlightRect.width + 8,
            height: spotlightRect.height + 8,
            boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.22)',
          }}
        />
      )}

      {/* Interactive Guided Tour (Floating Popover) or Topic Help Center */}
      {guideOpen && activeMode === 'tour' && (
        <div
          role="dialog"
          aria-modal="false"
          aria-labelledby="teacher-guide-title"
          style={popoverStyle}
          className={
            popoverStyle
              ? 'z-50 flex max-h-[85dvh] flex-col overflow-hidden rounded-2xl border border-indigo-200 bg-white shadow-2xl dark:border-indigo-500/40 dark:bg-[#131A24]'
              : 'fixed bottom-4 right-4 left-4 sm:left-auto sm:w-[420px] z-50 flex max-h-[82dvh] flex-col overflow-hidden rounded-2xl border border-indigo-200 bg-white shadow-2xl dark:border-indigo-500/40 dark:bg-[#131A24]'
          }
        >
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-[#282E36]">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                <HelpCircle className="h-4 w-4" aria-hidden="true" />
              </div>
              <h2 id="teacher-guide-title" className="text-sm font-bold text-slate-900 dark:text-white">
                Hướng dẫn sử dụng cho Giáo viên
              </h2>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 dark:border-[#282E36] dark:bg-[#0B0F14]">
                <button
                  type="button"
                  onClick={() => setActiveMode('tour')}
                  className="rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 shadow-2xs dark:bg-[#151C27] dark:text-indigo-300"
                >
                  Từng bước
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMode('topics')}
                  className="rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400"
                >
                  Theo chủ đề
                </button>
              </div>
              <button
                type="button"
                aria-label="Đóng hướng dẫn"
                onClick={handleSkipTour}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-[#1D2633]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Progress bar */}
          <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-2 dark:border-[#282E36] dark:bg-[#0B0F14]/60">
            <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
              <span>
                Bước <strong className="font-mono-num text-slate-900 dark:text-white">{stepIndex + 1}</strong> / {TEACHER_GUIDE_STEPS.length}
              </span>
              <span className="font-mono-num text-indigo-600 dark:text-indigo-400">{progressPercent}%</span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-[#282E36]">
              <div
                className="h-full rounded-full bg-indigo-600 transition-all duration-200"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {/* Tour body */}
          <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-3">
            <div className="flex items-start gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                <StepIcon className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">{currentStep.title}</h3>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{currentStep.purpose}</p>
              </div>
            </div>

            {!spotlightRect && (
              <p className="rounded-lg bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500 dark:bg-[#0B0F14] dark:text-slate-400">
                Mở mục tương ứng trên thanh điều hướng để thao tác trực tiếp.
              </p>
            )}

            <div className="space-y-2 text-xs">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-[#282E36] dark:bg-[#0B0F14]/60">
                <strong className="text-slate-700 dark:text-slate-200">Khi nào sử dụng:</strong>{' '}
                <span className="text-slate-600 dark:text-slate-300">{currentStep.whenToUse}</span>
              </div>
              <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-2.5 dark:border-indigo-500/25 dark:bg-indigo-950/25">
                <strong className="text-indigo-800 dark:text-indigo-300">Liên kết chức năng:</strong>{' '}
                <span className="text-indigo-950 dark:text-indigo-200">{currentStep.relatedFeatures}</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-white p-3 dark:border-[#282E36] dark:bg-[#0B0F14]">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                <ClipboardCheck className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                Các bước thao tác thực tế
              </p>
              <ol className="mt-1.5 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                {currentStep.practiceSteps.map((line) => (
                  <li key={line} className="leading-relaxed">
                    {line}
                  </li>
                ))}
              </ol>
            </div>

            {currentStep.targetPath && currentStep.navLabel && (
              <button
                type="button"
                onClick={() => handleNavigateTarget(currentStep)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-950/40 dark:text-indigo-300"
              >
                {currentStep.navLabel}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Tour footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 dark:border-[#282E36]">
            <button
              type="button"
              onClick={handleSkipTour}
              className="rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-[#1D2633]"
            >
              Bỏ qua
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={stepIndex === 0}
                onClick={() => handleChangeStep(stepIndex - 1)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-45 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-200"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Quay lại
              </button>

              {stepIndex < TEACHER_GUIDE_STEPS.length - 1 ? (
                <button
                  type="button"
                  onClick={() => handleChangeStep(stepIndex + 1)}
                  className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700"
                >
                  Tiếp theo
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCompleteTour}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Hoàn thành
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {guideOpen && activeMode === 'topics' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-4 backdrop-blur-[2px] dark:bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-labelledby="teacher-guide-topics-title"
        >
          <div className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-[#282E36] dark:bg-[#131A24]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-[#282E36]">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                  <HelpCircle className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 id="teacher-guide-topics-title" className="text-base font-bold text-slate-900 dark:text-white">
                    Hướng dẫn sử dụng cho Giáo viên
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Tra cứu nhanh theo từng nhóm chức năng
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 dark:border-[#282E36] dark:bg-[#0B0F14]">
                  <button
                    type="button"
                    onClick={() => setActiveMode('tour')}
                    className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400"
                  >
                    Từng bước
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveMode('topics')}
                    className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-indigo-700 shadow-2xs dark:bg-[#151C27] dark:text-indigo-300"
                  >
                    Theo chủ đề
                  </button>
                </div>
                <button
                  type="button"
                  aria-label="Đóng hướng dẫn"
                  onClick={handleSkipTour}
                  className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-[#1D2633]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="grid min-h-0 flex-1 overflow-hidden md:grid-cols-[240px_1fr]">
              <nav
                aria-label="Chủ đề hướng dẫn"
                className="overflow-y-auto border-b border-slate-100 bg-slate-50/70 p-3 space-y-1 md:border-b-0 md:border-r dark:border-[#282E36] dark:bg-[#0B0F14]/60"
              >
                {TEACHER_GUIDE_GROUPS.map((g) => {
                  const Icon = GROUP_ICONS[g.id] ?? HelpCircle;
                  const active = g.id === selectedGroup.id;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setSelectedGroupId(g.id)}
                      className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold transition ${
                        active
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-700 hover:bg-white dark:text-slate-300 dark:hover:bg-[#151C27]'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="line-clamp-2">{g.title}</span>
                    </button>
                  );
                })}
              </nav>

              <div className="overflow-y-auto p-5 space-y-4">
                <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-3.5 dark:border-indigo-500/25 dark:bg-indigo-950/25">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">{selectedGroup.title}</h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                    <strong>Mục tiêu:</strong> {selectedGroup.goal}
                  </p>
                  <p className="mt-1 text-xs text-indigo-800 dark:text-indigo-300">
                    <strong>Liên kết:</strong> {selectedGroup.related}
                  </p>
                </div>

                {groupSteps.map((st) => {
                  const idx = TEACHER_GUIDE_STEPS.findIndex((x) => x.id === st.id);
                  return (
                    <article
                      key={st.id}
                      className="rounded-xl border border-slate-200/80 bg-white p-4 space-y-2.5 dark:border-[#282E36] dark:bg-[#0B0F14]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white">{st.title}</h4>
                        <button
                          type="button"
                          onClick={() => {
                            setStepIndex(idx >= 0 ? idx : 0);
                            setActiveMode('tour');
                          }}
                          className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          Xem trong hướng dẫn từng bước
                        </button>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300">{st.purpose}</p>
                      <ol className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                        {st.practiceSteps.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ol>
                      {st.targetPath && st.navLabel && (
                        <button
                          type="button"
                          onClick={() => handleNavigateTarget(st)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          {st.navLabel}
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
