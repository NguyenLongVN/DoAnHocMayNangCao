import { forwardRef, useId, useState, type ComponentPropsWithoutRef } from 'react';
import { Eye, EyeOff } from 'lucide-react';

type PasswordProps = ComponentPropsWithoutRef<'input'> & {
  label?: string;
  error?: string;
  hint?: string;
};

export const PasswordInput = forwardRef<HTMLInputElement, PasswordProps>(function PasswordInput(
  { label, error, hint, id, className = '', disabled, 'aria-describedby': ariaDescribedBy, ...props }, ref,
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errId = `${inputId}-err`;
  const hintId = `${inputId}-hint`;
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  const describedBy = error ? errId : hint ? hintId : ariaDescribedBy;

  return (
    <div className="flex flex-col gap-1.5">
      {label && <label htmlFor={inputId} className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</label>}
      <div className="relative">
        <input
          {...props}
          id={inputId}
          ref={ref}
          disabled={disabled}
          type={visible ? 'text' : 'password'}
          aria-invalid={error ? true : props['aria-invalid']}
          aria-describedby={describedBy}
          className={`h-10 w-full rounded-lg border bg-white dark:bg-[#121822] pl-3 pr-12 text-sm text-slate-900 dark:text-[#E2E8F0] placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 disabled:bg-slate-100 dark:disabled:bg-[#121822]/60 [&::-ms-reveal]:hidden ${
            error
              ? 'border-rose-500 dark:border-rose-500/80 focus-visible:border-rose-500 focus-visible:ring-rose-500/20'
              : 'border-slate-300 dark:border-[#282E36] hover:border-slate-400 dark:hover:border-[#374151] focus-visible:border-[#4F46E5] dark:focus-visible:border-[#6366F1] focus-visible:ring-[#4F46E5]/20 dark:focus-visible:ring-[#6366F1]/25'
          } ${className}`}
        />
        <button
          type="button"
          disabled={disabled}
          aria-controls={inputId}
          aria-pressed={visible}
          aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          onClick={() => setVisible(v => !v)}
          className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-[#4F46E5] dark:hover:text-[#818CF8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] dark:focus-visible:ring-[#6366F1]"
        >
          <Icon size={18} aria-hidden="true" />
        </button>
      </div>
      {hint && !error && (
        <p id={hintId} className="text-xs text-[#64748B] dark:text-slate-400">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} className="text-xs font-medium text-rose-600 dark:text-rose-400" role="alert">
          {error}
        </p>
      )}
    </div>
  );
});
