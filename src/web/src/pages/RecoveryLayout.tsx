import type { ReactNode } from 'react';
import { ArrowLeft, KeyRound } from 'lucide-react';
import { Link } from 'react-router-dom';

export function RecoveryLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F7F9FC] px-4 py-10">
      <section className="w-full max-w-md space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center gap-3 font-bold text-slate-900">
          <span className="rounded-xl bg-blue-700 p-2.5 text-white"><KeyRound aria-hidden="true" /></span>
          SmartClass
        </div>
        <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
        {children}
        <Link to="/login" className="inline-flex items-center gap-2 text-sm font-medium text-blue-700 hover:underline">
          <ArrowLeft size={16} aria-hidden="true" /> Quay lại Đăng nhập
        </Link>
      </section>
    </main>
  );
}
