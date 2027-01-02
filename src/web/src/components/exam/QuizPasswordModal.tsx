import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock } from 'lucide-react';
import { apiFetch, isApiError } from '../../lib/api-client';
import { formatVietnamDateTime } from '../../lib/vietnamTime';
import { Button } from '../ui/Primitives';
import { Modal } from '../ui/Modal';

interface QuizPasswordModalProps {
  open: boolean;
  quizId: string;
  quizTitle: string;
  onClose: () => void;
  onUnlocked: () => void;
}

export function QuizPasswordModal({
  open,
  quizId,
  quizTitle,
  onClose,
  onUnlocked,
}: QuizPasswordModalProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setPassword('');
      setShowPassword(false);
      setErrorMsg(null);
      setSubmitting(false);
    }
  }, [open, quizId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setErrorMsg('Vui lòng nhập mật khẩu đề thi.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      await apiFetch(`/api/v1/quizzes/${quizId}/verify-password`, {
        method: 'POST',
        body: JSON.stringify({ password: password.trim() }),
      });
      onUnlocked();
    } catch (err) {
      if (isApiError(err)) {
        if (err.errorCode === 'QUIZ_LOCKED_BEFORE_OPEN_TIME' && err.openAt) {
          setErrorMsg(
            `Đề thi này có mật khẩu bảo vệ và chỉ mở xem từ ${formatVietnamDateTime(err.openAt)}.`,
          );
        } else {
          setErrorMsg(err.message);
        }
      } else {
        setErrorMsg('Không thể xác thực mật khẩu. Vui lòng thử lại.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Nhập mật khẩu đề thi"
      footer={
        <>
          <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
            Hủy
          </Button>
          <Button
            type="submit"
            form="quiz-password-verify-form"
            loading={submitting}
            variant="primary"
          >
            Mở khóa đề thi
          </Button>
        </>
      }
    >
      <form id="quiz-password-verify-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-indigo-200/80 bg-indigo-50/70 p-3.5 text-sm text-indigo-900 dark:border-indigo-500/30 dark:bg-[#192332] dark:text-indigo-100">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-semibold">{quizTitle}</p>
            <p className="mt-0.5 text-xs text-indigo-700 dark:text-indigo-200/80">
              Vui lòng nhập mật khẩu do giáo viên cung cấp để xem thông tin chi tiết và làm bài.
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="quiz-access-password-input"
            className="flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-slate-100"
          >
            <KeyRound className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            Mật khẩu đề thi
          </label>
          <div className="relative">
            <input
              id="quiz-access-password-input"
              type={showPassword ? 'text' : 'password'}
              autoFocus
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder="Nhập mật khẩu..."
              aria-invalid={Boolean(errorMsg)}
              aria-describedby={errorMsg ? 'quiz-password-error' : undefined}
              className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-3.5 pr-10 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-[#1D2738] dark:hover:text-slate-200"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
          {errorMsg && (
            <p id="quiz-password-error" role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {errorMsg}
            </p>
          )}
        </div>
      </form>
    </Modal>
  );
}
