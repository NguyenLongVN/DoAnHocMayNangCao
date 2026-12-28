import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useToastStore, type ToastTone } from '../../stores/toastStore';

const styles: Record<ToastTone, { box: string; Icon: typeof Info }> = {
  info: { box: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1E3A8A] dark:border-indigo-500/40 dark:bg-[#131A24] dark:text-indigo-200', Icon: Info },
  success: { box: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] dark:border-emerald-600/50 dark:bg-[#131A24] dark:text-emerald-300', Icon: CheckCircle2 },
  warning: { box: 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] dark:border-amber-600/50 dark:bg-[#131A24] dark:text-amber-300', Icon: AlertCircle },
  error: { box: 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] dark:border-rose-600/50 dark:bg-[#131A24] dark:text-rose-300', Icon: AlertCircle },
};

export function ToastContainer() {
  const { items, dismiss } = useToastStore();

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-[60] flex max-w-sm flex-col gap-2 sm:inset-x-auto sm:right-4 sm:w-full"
    >
      {items.map((t) => {
        const { box, Icon } = styles[t.tone];
        return (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border p-3.5 shadow-lg ${box}`}
          >
            <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{t.title}</p>
              {t.description && <p className="mt-0.5 text-xs opacity-90">{t.description}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Đóng thông báo"
              className="rounded p-1 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
