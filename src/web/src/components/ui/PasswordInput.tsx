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
      {label && <label htmlFor={inputId} className="text-sm font-medium text-slate-900">{label}</label>}
      <div className="relative">
        <input {...props} id={inputId} ref={ref} disabled={disabled} type={visible ? 'text' : 'password'}
          className={`h-10 w-full rounded-lg border border-slate-300 bg-white pl-3 pr-12 text-sm text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 disabled:bg-slate-100 [&::-ms-reveal]:hidden ${className}`} />
        <button type="button" disabled={disabled} aria-controls={inputId} aria-pressed={visible}
          aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          onClick={() => setVisible(v => !v)}
          className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-lg text-slate-500 hover:text-blue-700 focus-visible:ring-2 focus-visible:ring-blue-700">
          <Icon size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
});
