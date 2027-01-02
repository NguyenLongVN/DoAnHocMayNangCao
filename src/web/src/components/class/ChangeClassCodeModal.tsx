import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Check, CheckCircle2, Copy } from 'lucide-react';
import { apiFetch, isApiError } from '../../lib/api-client';
import { formatUserFriendlyError } from '../../lib/displayLabels';
import { useToastStore } from '../../stores/toastStore';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Primitives';

export interface ChangeClassCodeResult {
  id: string;
  joinCode: string;
  rowVersion?: number;
  joinCodeExpiresAt?: string | null;
}

interface ChangeClassCodeModalProps {
  open: boolean;
  classId: string;
  className: string;
  currentCode: string;
  onClose: () => void;
  onRotated: (result: ChangeClassCodeResult) => void;
}

export function ChangeClassCodeModal({
  open,
  classId,
  className,
  currentCode,
  onClose,
  onRotated,
}: ChangeClassCodeModalProps) {
  const pushToast = useToastStore(state => state.push);
  const [previousCode, setPreviousCode] = useState(currentCode);
  const [latestNewCode, setLatestNewCode] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<'current' | 'new' | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (open) {
      setPreviousCode(currentCode);
      setLatestNewCode(null);
      setServerError(null);
      setCopiedTarget(null);
    }
  }, [open, classId]);

  useEffect(() => {
    if (open && currentCode && !latestNewCode) {
      setPreviousCode(currentCode);
    }
  }, [open, currentCode, latestNewCode]);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
  }, []);

  const normalizedPrevious = previousCode.trim().toUpperCase();
  const normalizedNew = latestNewCode ? latestNewCode.trim().toUpperCase() : null;

  const rotateMutation = useMutation({
    mutationFn: () =>
      apiFetch<ChangeClassCodeResult>(`/api/v1/classes/${classId}/join-code/rotate`, {
        method: 'POST',
      }),
    onMutate: () => {
      setServerError(null);
    },
    onSuccess: (result) => {
      const nextCode = (result.joinCode ?? '').trim().toUpperCase();
      if (normalizedNew) {
        setPreviousCode(normalizedNew);
      }
      setLatestNewCode(nextCode);
      setServerError(null);
      onRotated({ ...result, joinCode: nextCode });
      pushToast({ tone: 'success', title: 'Đã đổi mã lớp', description: nextCode });
    },
    onError: (err) => {
      if (isApiError(err)) {
        setServerError(
          formatUserFriendlyError(
            err.errorCode,
            err.message,
            err.statusCode,
            'Không thể đổi mã lớp. Vui lòng thử lại.',
          ),
        );
        return;
      }
      setServerError('Không thể đổi mã lớp. Vui lòng thử lại.');
    },
  });

  const handleCopy = async (code: string, target: 'current' | 'new') => {
    if (!code) return;
    try {
      await navigator.clipboard?.writeText(code);
    } catch {
      // Ignore clipboard permission errors in headless/restricted environments
    }
    setCopiedTarget(target);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopiedTarget(null), 2000);
    pushToast({ tone: 'success', title: 'Đã sao chép mã lớp', description: code });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Đổi mã lớp"
      maxWidth="max-w-lg"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            {normalizedNew ? 'Đóng' : 'Hủy'}
          </Button>
          <Button
            type="button"
            variant="primary"
            loading={rotateMutation.isPending}
            disabled={rotateMutation.isPending}
            onClick={() => rotateMutation.mutate()}
          >
            Đổi mã lớp
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Lớp <span className="font-semibold text-slate-900 dark:text-white">{className}</span>
        </p>

        {/* Block 1: Current (or Previous after rotate) code */}
        <div className="space-y-1.5">
          <span className="block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            {normalizedNew ? 'MÃ LỚP CŨ' : 'MÃ LỚP HIỆN TẠI'}
          </span>
          <div className="rounded-xl bg-slate-50 dark:bg-[#151C27] border border-slate-200 dark:border-[#282E36] px-4 py-3 flex items-center justify-between gap-3">
            <span
              data-testid="current-class-code"
              className={`font-mono tabular-nums text-base sm:text-lg font-bold tracking-widest select-all break-all ${
                normalizedNew
                  ? 'text-slate-400 dark:text-slate-500 line-through'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {normalizedPrevious || '---'}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => handleCopy(normalizedPrevious, 'current')}
              disabled={!normalizedPrevious}
              aria-label={normalizedNew ? 'Sao chép mã lớp cũ' : 'Sao chép mã lớp hiện tại'}
            >
              {copiedTarget === 'current' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  Đã chép
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Sao chép
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Block 2: Read-only generated new code */}
        <div className="space-y-1.5">
          <span className="block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            MÃ LỚP MỚI
          </span>

          {normalizedNew ? (
            <div className="rounded-xl border border-emerald-300 dark:border-emerald-700/70 bg-emerald-50/70 dark:bg-emerald-950/30 px-4 py-3 flex items-center justify-between gap-3">
              <span
                data-testid="new-class-code"
                className="font-mono tabular-nums text-base sm:text-lg font-bold tracking-widest text-emerald-950 dark:text-emerald-100 select-all break-all"
              >
                {normalizedNew}
              </span>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => handleCopy(normalizedNew, 'new')}
                aria-label="Sao chép mã lớp mới"
              >
                {copiedTarget === 'new' ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Đã chép
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Sao chép
                  </>
                )}
              </Button>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#282E36] bg-slate-50/60 dark:bg-[#121822] px-4 py-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Hệ thống sẽ tự động tạo mã ngẫu nhiên không trùng khi bạn bấm Đổi mã lớp.
              </p>
            </div>
          )}
        </div>

        {normalizedNew && (
          <div
            role="status"
            className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/35 px-4 py-2.5 flex items-center gap-2 text-xs font-medium text-emerald-800 dark:text-emerald-200"
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>Đã đổi mã lớp thành công — bạn có thể sao chép mã mới ngay tại đây.</span>
          </div>
        )}

        {serverError && (
          <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
            {serverError}
          </p>
        )}

        <p className="text-xs text-slate-500 dark:text-slate-400">
          Mã lớp do hệ thống tự động tạo để tránh trùng lặp, có hiệu lực liên tục và chỉ hết hạn khi lớp được đưa vào lưu trữ.
        </p>
      </div>
    </Modal>
  );
}
