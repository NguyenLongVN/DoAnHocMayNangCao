import React, { useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CalendarClock,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  PlayCircle,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, isApiError } from '../lib/api-client';
import { formatStatusLabel } from '../lib/displayLabels';
import { formatDateTimeVi, formatScore } from '../lib/pkce';
import { formatVietnamDateTime } from '../lib/vietnamTime';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { ExamRules, type Supervision } from '../components/exam/Supervision';
import { Badge, Button, Skeleton } from '../components/ui/Primitives';
import { ConfirmDialog } from '../components/ui/Modal';

interface StudentAttemptItemDto {
  id: string;
  attemptNumber: number;
  status: string;
  startedAt: string;
  submittedAt?: string | null;
  finalScore?: number | null;
  maxScore: number;
  needsManualGrading: boolean;
}

interface StudentQuizDetailDto {
  quiz: Supervision & {
    id: string;
    classId: string;
    title: string;
    description?: string | null;
    status: string;
    selectionMode: string;
    purpose?: 'EXAM' | 'HOMEWORK' | string;
    linkedAssignmentId?: string | null;
    maxScore: number;
    durationMinutes: number | null;
    maxAttempts: number | null;
    openAt?: string | null;
    closeAt?: string | null;
    strictClose: boolean;
    shuffleQuestions: boolean;
    shuffleOptions: boolean;
    showResultPolicy: 'IMMEDIATE' | 'AFTER_CLOSE' | 'NEVER' | string;
    showCorrectAnswers: boolean;
    hasSupervision: boolean;
    hasPassword: boolean;
    maxViolations: number;
    autoSubmitOnLimit: boolean;
    questionCount: number;
  };
  attempts?: StudentAttemptItemDto[];
  activeAttemptId?: string | null;
}

export function QuizDetailPage() {
  const { quizId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);
  const isTeacherOrAdmin = user?.sysRole === 'TEACHER' || user?.sysRole === 'ADMIN';

  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [verifyingPwd, setVerifyingPwd] = useState(false);
  const [confirmStartOpen, setConfirmStartOpen] = useState(false);
  const [starting, setStarting] = useState(false);

  const detailQuery = useQuery({
    queryKey: ['quiz-detail', quizId],
    enabled: Boolean(quizId) && !isTeacherOrAdmin,
    retry: false,
    queryFn: () => apiFetch<StudentQuizDetailDto>(`/api/v1/quizzes/${quizId}`),
  });

  if (isTeacherOrAdmin) {
    const qs = searchParams.toString();
    return <Navigate to={`/quizzes/${quizId}/manage${qs ? `?${qs}` : ''}`} replace />;
  }

  const classIdFallback = searchParams.get('classId') ?? '';
  const backUrl = classIdFallback ? `/classes/${classIdFallback}?tab=quizzes` : '/classes';

  if (detailQuery.isLoading) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Skeleton className="h-14 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (detailQuery.isError) {
    const err = detailQuery.error;
    if (isApiError(err) && err.errorCode === 'QUIZ_LOCKED_BEFORE_OPEN_TIME') {
      const openText = err.openAt ? formatVietnamDateTime(err.openAt) : '';
      return (
        <div className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-amber-200 bg-white p-6 shadow-xs dark:border-amber-500/30 dark:bg-[#131A24]">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Chưa đến thời gian mở đề thi
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                {openText
                  ? `Đề thi này có mật khẩu bảo vệ và chỉ mở xem từ ${openText}.`
                  : err.message}
              </p>
            </div>
          </div>
          <div>
            <Button variant="secondary" onClick={() => navigate(backUrl)}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Quay lại lớp học
            </Button>
          </div>
        </div>
      );
    }

    if (isApiError(err) && err.errorCode === 'QUIZ_PASSWORD_REQUIRED') {
      const submitPwd = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!password.trim()) {
          setPwdError('Vui lòng nhập mật khẩu đề thi.');
          return;
        }
        setVerifyingPwd(true);
        setPwdError(null);
        try {
          await apiFetch(`/api/v1/quizzes/${quizId}/verify-password`, {
            method: 'POST',
            body: JSON.stringify({ password: password.trim() }),
          });
          setPassword('');
          await qc.invalidateQueries({ queryKey: ['quiz-detail', quizId] });
          await detailQuery.refetch();
        } catch (verifyErr) {
          if (isApiError(verifyErr)) {
            setPwdError(verifyErr.message);
          } else {
            setPwdError('Không thể xác thực mật khẩu. Vui lòng thử lại.');
          }
        } finally {
          setVerifyingPwd(false);
        }
      };

      return (
        <div className="mx-auto max-w-lg space-y-5 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs dark:border-[#242B35] dark:bg-[#131A24]">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Đề thi được bảo vệ bằng mật khẩu
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                Nhập mật khẩu do giáo viên cung cấp để xem chi tiết đề thi và bắt đầu làm bài.
              </p>
            </div>
          </div>

          <form onSubmit={submitPwd} className="space-y-4">
            <div className="relative">
              <input
                type={showPwd ? 'text' : 'password'}
                aria-label="Mật khẩu đề thi"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (pwdError) setPwdError(null);
                }}
                placeholder="Nhập mật khẩu đề thi..."
                className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-3.5 pr-10 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                aria-label={showPwd ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#1D2738]"
              >
                {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {pwdError && (
              <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {pwdError}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="secondary" onClick={() => navigate(backUrl)}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Quay lại lớp học
              </Button>
              <Button type="submit" variant="primary" loading={verifyingPwd}>
                Mở khóa đề thi
              </Button>
            </div>
          </form>
        </div>
      );
    }

    return (
      <div className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-rose-200 bg-white p-6 shadow-xs dark:border-rose-500/30 dark:bg-[#131A24]">
        <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
          Không thể tải thông tin đề thi
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {isApiError(err) ? err.message : 'Đề thi không tồn tại hoặc bạn không có quyền xem.'}
        </p>
        <Button variant="secondary" onClick={() => navigate(backUrl)}>
          Quay lại lớp học
        </Button>
      </div>
    );
  }

  const data = detailQuery.data;
  if (!data) return null;

  const { quiz, attempts = [], activeAttemptId } = data;
  const isHomework = (quiz.purpose ?? '').toUpperCase() === 'HOMEWORK';
  const now = Date.now();
  const openAtMs = quiz.openAt ? new Date(quiz.openAt).getTime() : null;
  const closeAtMs = quiz.closeAt ? new Date(quiz.closeAt).getTime() : null;
  const withinWindow =
    quiz.status === 'PUBLISHED' &&
    (openAtMs === null || now >= openAtMs) &&
    (closeAtMs === null || now < closeAtMs);
  const attemptsExhausted = Boolean(quiz.maxAttempts && quiz.maxAttempts > 0 && attempts.length >= quiz.maxAttempts);
  const canStartNew = withinWindow && !attemptsExhausted;

  const startAttempt = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const res = await apiFetch<{ attemptId: string }>(`/api/v1/quizzes/${quiz.id}/attempts`, {
        method: 'POST',
      });
      navigate(`/attempts/${res.attemptId}`, {
        state: { initialAttempt: { ...res, receivedAt: Date.now() }, rulesAccepted: true },
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể bắt đầu làm bài',
        description: isApiError(err) ? err.message : '',
      });
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-10">
      <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs dark:border-[#242B35] dark:bg-[#131A24]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <Link
              to={`/classes/${quiz.classId}?tab=${isHomework ? 'assignments' : 'quizzes'}`}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {isHomework ? 'Quay lại danh sách bài tập' : 'Quay lại danh sách đề kiểm tra'}
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {quiz.title}
              </h1>
              {isHomework && <Badge tone="info">Bài tập câu hỏi</Badge>}
              <Badge tone={quiz.status === 'PUBLISHED' ? 'success' : 'danger'}>
                {formatStatusLabel(quiz.status)}
              </Badge>
              {!isHomework && quiz.hasPassword && (
                <Badge tone="warning">
                  <Lock className="mr-1 h-3 w-3" aria-hidden="true" />
                  Có mật khẩu
                </Badge>
              )}
              {!isHomework && quiz.hasSupervision && (
                <Badge tone="info">
                  <ShieldCheck className="mr-1 h-3 w-3" aria-hidden="true" />
                  Có giám sát
                </Badge>
              )}
            </div>
            {quiz.description && (
              <p className="text-sm text-slate-600 dark:text-slate-300">{quiz.description}</p>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {activeAttemptId ? (
              <Button variant="primary" onClick={() => navigate(`/attempts/${activeAttemptId}`)}>
                <PlayCircle className="h-4 w-4" aria-hidden="true" />
                Tiếp tục làm bài
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={!canStartNew}
                loading={starting}
                onClick={() => (isHomework ? void startAttempt() : setConfirmStartOpen(true))}
              >
                <PlayCircle className="h-4 w-4" aria-hidden="true" />
                {isHomework && attempts.length > 0 ? 'Làm lại bài tập' : 'Bắt đầu làm bài'}
              </Button>
            )}
          </div>
        </div>

        <div className="mt-5 grid gap-3 border-t border-slate-100 pt-5 sm:grid-cols-2 lg:grid-cols-4 dark:border-[#242B35]">
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-[#282E36] dark:bg-[#151C27]">
            <p className="text-xs text-slate-500 dark:text-slate-400">Thời lượng</p>
            <p className="mt-1 flex items-center gap-1.5 font-mono-num text-base font-bold text-slate-900 dark:text-slate-100">
              <Clock className="h-4 w-4 text-indigo-500" aria-hidden="true" />
              {quiz.durationMinutes ? `${quiz.durationMinutes} phút` : 'Không giới hạn'}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-[#282E36] dark:bg-[#151C27]">
            <p className="text-xs text-slate-500 dark:text-slate-400">Số câu hỏi &amp; Thang điểm</p>
            <p className="mt-1 font-mono-num text-base font-bold text-slate-900 dark:text-slate-100">
              {quiz.questionCount} câu • {formatScore(quiz.maxScore)} điểm
            </p>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-[#282E36] dark:bg-[#151C27]">
            <p className="text-xs text-slate-500 dark:text-slate-400">Số lượt làm tối đa</p>
            <p className="mt-1 font-mono-num text-base font-bold text-slate-900 dark:text-slate-100">
              {quiz.maxAttempts ? `${attempts.length} / ${quiz.maxAttempts} lượt` : `${attempts.length} lượt · Không giới hạn`}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-[#282E36] dark:bg-[#151C27]">
            <p className="text-xs text-slate-500 dark:text-slate-400">Khung giờ thi</p>
            <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <CalendarClock className="h-3.5 w-3.5 shrink-0 text-indigo-500" aria-hidden="true" />
              <span>
                {quiz.openAt ? formatVietnamDateTime(quiz.openAt) : 'Mở tự do'}
                {quiz.closeAt ? ` → ${formatVietnamDateTime(quiz.closeAt)}` : ''}
              </span>
            </p>
          </div>
        </div>

        {!isHomework && (
        <div className="mt-5 space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 text-sm dark:border-[#282E36] dark:bg-[#151C27]">
          <p className="font-semibold text-slate-900 dark:text-slate-100">Quy định bài thi</p>
          <ExamRules policy={quiz} />
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {quiz.showResultPolicy === 'NEVER'
              ? 'Bài thi này không công bố điểm và đáp án.'
              : quiz.showResultPolicy === 'AFTER_CLOSE'
                ? 'Xem kết quả sau khi hết hạn đóng đề.'
                : 'Xem kết quả ngay sau khi nộp bài.'}
          </p>
          {!activeAttemptId && !canStartNew && (
            <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
              {attemptsExhausted
                ? 'Bạn đã sử dụng hết số lượt thi cho phép.'
                : openAtMs !== null && now < openAtMs
                  ? `Chưa đến thời gian mở bài (${formatVietnamDateTime(quiz.openAt!)}).`
                  : 'Đề kiểm tra hiện đã đóng hoặc ngoài thời gian làm bài.'}
            </p>
          )}
        </div>
        )}
      </div>

      {/* Attempts history */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs dark:border-[#242B35] dark:bg-[#131A24]">
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
          Lịch sử lượt làm bài ({attempts.length})
        </h2>
        {attempts.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            Bạn chưa có lượt làm bài nào cho đề thi này.
          </p>
        ) : (
          <div className="mt-3 divide-y divide-slate-100 dark:divide-[#242B35]">
            {attempts.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Lượt {a.attemptNumber} • {formatStatusLabel(a.status)}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Bắt đầu: {formatDateTimeVi(a.startedAt)}
                    {a.submittedAt ? ` • Nộp lúc: ${formatDateTimeVi(a.submittedAt)}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {a.finalScore != null && (
                    <span className="font-mono-num text-sm font-bold text-indigo-700 dark:text-indigo-400">
                      {formatScore(a.finalScore)} / {formatScore(a.maxScore)} điểm
                    </span>
                  )}
                  {a.status === 'IN_PROGRESS' ? (
                    <Button size="sm" variant="primary" onClick={() => navigate(`/attempts/${a.id}`)}>
                      Tiếp tục làm
                    </Button>
                  ) : (
                    <Link
                      to={`/attempts/${a.id}/result`}
                      className="inline-flex h-8 items-center rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-[#192332] dark:text-indigo-300"
                    >
                      Xem kết quả
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmStartOpen}
        title="Quy định trước khi thi"
        onClose={() => !starting && setConfirmStartOpen(false)}
        loading={starting}
        confirmLabel="Xác nhận bắt đầu"
        onConfirm={() => void startAttempt()}
        description={
          <div className="space-y-2">
            <strong>{quiz.title}</strong>
            <p>
              Thời lượng {quiz.durationMinutes} phút · Tối đa {quiz.maxAttempts} lượt thi
            </p>
            <ExamRules policy={quiz} />
            <p>Đồng hồ bắt đầu chạy ngay khi bạn xác nhận.</p>
          </div>
        }
      />
    </div>
  );
}
