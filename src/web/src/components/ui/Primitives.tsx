import React, { useId } from 'react';
import { Inbox, Loader2 } from 'lucide-react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'soft' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}

const variantStyles: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-700 border border-transparent shadow-xs',
  soft: 'bg-indigo-50 text-indigo-700 border border-indigo-200/80 hover:bg-indigo-100 dark:bg-[#1D2738] dark:text-indigo-300 dark:border-indigo-500/40 dark:hover:bg-[#253247]',
  secondary: 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-2xs dark:bg-[#151C27] dark:text-slate-200 dark:border-[#282E36] dark:hover:bg-[#1D2738]',
  danger: 'bg-rose-600 text-white hover:bg-rose-700 border border-transparent shadow-xs',
  ghost: 'bg-transparent text-slate-600 hover:bg-slate-100/80 border border-transparent dark:text-slate-300 dark:hover:bg-[#151C27]',
};

const sizeStyles: Record<NonNullable<ButtonProps['size']>, string> = {
  sm: 'h-8 px-3 text-xs rounded-lg',
  md: 'h-10 px-4 text-sm rounded-xl',
  lg: 'h-11 px-5 text-base rounded-xl',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  onClick,
  disabled,
  children,
  className = '',
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      onClick={(event) => {
        // A fast response can re-enable a save button before the second click.
        if (loading !== undefined && event.detail > 1) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      className={`inline-flex items-center justify-center gap-2 font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${variantStyles[variant]} ${sizeStyles[size]} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  hint?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, error, hint, id, className = '', ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const errId = `${inputId}-err`;
  const hintId = `${inputId}-hint`;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-sm font-medium text-[#0F172A] dark:text-slate-100">
        {label}
      </label>
      <input
        ref={ref}
        id={inputId}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errId : hint ? hintId : rest['aria-describedby']}
        className={`h-10 w-full rounded-lg border bg-white dark:bg-[#121822] px-3 text-sm text-[#0F172A] dark:text-slate-100 placeholder:text-[#94A3B8] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 ${
          error
            ? 'border-rose-500 dark:border-rose-500/80 focus-visible:ring-rose-500/25'
            : 'border-[#CBD5E1] dark:border-[#282E36] hover:border-[#94A3B8] focus-visible:border-[#4F46E5] dark:focus-visible:border-[#6366F1] focus-visible:ring-[#4F46E5]/20 dark:focus-visible:ring-[#6366F1]/25'
        } ${className}`}
        {...rest}
      />
      {hint && !error && <p id={hintId} className="text-xs text-[#64748B] dark:text-slate-400">{hint}</p>}
      {error && (
        <p id={errId} className="text-xs font-medium text-rose-600 dark:text-rose-400" role="alert">
          {error}
        </p>
      )}
    </div>
  );
});

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  error?: string;
}

export function Textarea({ label, error, id, className = '', ...rest }: TextareaProps) {
  const autoId = useId();
  const inputId = id ?? autoId;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-sm font-medium text-[#0F172A] dark:text-slate-100">
        {label}
      </label>
      <textarea
        id={inputId}
        aria-invalid={Boolean(error)}
        className={`min-h-[88px] w-full rounded-lg border bg-white dark:bg-[#121822] p-3 text-sm text-[#0F172A] dark:text-slate-100 placeholder:text-[#94A3B8] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1] ${
          error ? 'border-[#B91C1C]' : 'border-[#CBD5E1] dark:border-[#282E36] hover:border-[#94A3B8]'
        } ${className}`}
        {...rest}
      />
      {error && (
        <p className="text-xs font-medium text-[#B91C1C]" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const badgeTones: Record<BadgeTone, string> = {
  neutral: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1] dark:bg-[#151C27] dark:text-slate-300 dark:border-[#282E36]',
  info: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] dark:bg-[#1D2738] dark:text-indigo-300 dark:border-indigo-500/40',
  success: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0] dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-700/60',
  warning: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A] dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700/60',
  danger: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA] dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-700/60',
};

export function Badge({
  tone = 'neutral',
  children,
  className = '',
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${badgeTones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-md bg-[#E2E8F0] dark:bg-[#202733] ${className}`} />;
}

export function SummaryStrip({ label, items }: {
  label: string;
  items: { label: string; value: React.ReactNode }[];
}) {
  return (
    <dl
      aria-label={label}
      className={`summary-strip grid gap-4 ${
        items.length === 3
          ? 'grid-cols-1 sm:grid-cols-3'
          : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4'
      }`}
    >
      {items.map((item) => (
        <div
          key={item.label}
          className="flex min-h-[96px] min-w-0 flex-col justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] dark:border-[#242B35] dark:bg-[#131A24] sm:p-5"
        >
          <dt className="text-xs font-semibold text-slate-500 dark:text-slate-400">{item.label}</dt>
          <dd className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div
      role="status"
      className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white dark:divide-[#202733] dark:border-[#242B35] dark:bg-[#131A24]"
    >
      <span className="sr-only">Đang tải danh sách…</span>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-4 p-5">
          <div className="flex-1 space-y-2.5">
            <Skeleton className="h-3 w-1/3" />
            <Skeleton className="h-4 w-3/4" />
          </div>
          <Skeleton className="h-8 w-20" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  icon = <Inbox className="h-5 w-5" aria-hidden="true" />,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#CBD5E1] bg-white px-6 py-12 text-center dark:border-[#282E36] dark:bg-[#131A24]">
      {icon && (
        <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-[#F1F5F9] text-[#475569] dark:bg-[#151C27] dark:text-slate-300">
          {icon}
        </div>
      )}
      <h3 className="text-base font-semibold text-[#0F172A] dark:text-white">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-[#475569] text-pretty dark:text-slate-300">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
