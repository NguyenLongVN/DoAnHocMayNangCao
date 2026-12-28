import { forwardRef, useId, useState, type ComponentPropsWithoutRef } from 'react';
import { Eye, EyeOff } from 'lucide-react';

type PasswordProps = ComponentPropsWithoutRef<'input'> & { label?: string };

export const PasswordInput = forwardRef<HTMLInputElement, PasswordProps>(function PasswordInput(
  { label, id, className = '', disabled, ...props }, ref,
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <div className="flex flex-col gap-1.5">
      {label && <label htmlFor={inputId} className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</label>}
      <div className="relative">
        <input {...props} id={inputId} ref={ref} disabled={disabled} type={visible ? 'text' : 'password'}
          className={`h-10 w-full rounded-lg border border-slate-300 dark:border-[#282E36] bg-white dark:bg-[#121822] pl-3 pr-12 text-sm text-slate-900 dark:text-[#E2E8F0] placeholder:text-slate-400 hover:border-slate-400 dark:hover:border-[#374151] focus-visible:border-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/25 disabled:bg-slate-100 dark:disabled:bg-[#121822]/60 [&::-ms-reveal]:hidden ${className}`} />
        <button type="button" disabled={disabled} aria-controls={inputId} aria-pressed={visible}
          aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          onClick={() => setVisible(v => !v)}
          className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-indigo-400 focus-visible:ring-2 focus-visible:ring-blue-700">
          <Icon size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
});
