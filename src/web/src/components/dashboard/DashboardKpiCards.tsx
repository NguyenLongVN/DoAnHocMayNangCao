import { Clock, Users } from 'lucide-react';
import { formatPercent, formatScore } from '../../lib/pkce';
import { Skeleton } from '../ui/Primitives';

export interface DashboardOverviewSummary {
  totalStudents: number;
  submittedStudents: number;
  submissionRate: number;
  gradedAttempts?: number;
  avgScore: number;
  medianScore: number;
  avgDurationSeconds: number;
}

function formatDurationMmSs(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${mm}m ${String(ss).padStart(2, '0')}s`;
}

export function DashboardKpiCards({
  loading,
  overview,
}: {
  loading: boolean;
  overview?: DashboardOverviewSummary | null;
}) {
  if (loading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24 w-full" />
        ))}
      </div>
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
        <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
          <span>Học sinh đã tham gia kiểm tra</span>
          <Users className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
        </div>
        <p className="mt-2 font-mono-num text-2xl font-bold text-[#0F172A]">
          {formatPercent(overview?.submissionRate ?? 0)}
        </p>
        <p className="mt-1 text-xs text-[#64748B]">
          <span className="font-mono-num">
            {overview?.submittedStudents ?? 0}/{overview?.totalStudents ?? 0}
          </span>{' '}
          học sinh đã nộp bài hợp lệ
        </p>
      </div>

      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
        <p className="text-xs font-medium text-[#64748B]">Điểm trung bình (thang 10)</p>
        <p className="mt-2 font-mono-num text-2xl font-bold text-[#1D4ED8]">
          {overview?.gradedAttempts === 0 ? '—' : formatScore(overview?.avgScore ?? 0)}
        </p>
        <p className="mt-1 text-xs text-[#64748B]">Các lượt hợp lệ đã chấm xong</p>
      </div>

      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
        <p className="text-xs font-medium text-[#64748B]">Trung vị (thang 10)</p>
        <p className="mt-2 font-mono-num text-2xl font-bold text-[#0F172A]">
          {overview?.gradedAttempts === 0 ? '—' : formatScore(overview?.medianScore ?? 0)}
        </p>
        <p className="mt-1 text-xs text-[#64748B]">Mức điểm ở giữa dãy điểm đã sắp xếp</p>
      </div>

      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
        <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
          <span>Thời gian làm trung bình</span>
          <Clock className="h-4 w-4 text-[#047857]" aria-hidden="true" />
        </div>
        <p className="mt-2 font-mono-num text-2xl font-bold text-[#0F172A]">
          {overview?.gradedAttempts === 0 ? '—' : formatDurationMmSs(overview?.avgDurationSeconds ?? 0)}
        </p>
        <p className="mt-1 text-xs text-[#64748B]">Từ lúc bắt đầu đến khi nộp</p>
      </div>
    </div>
  );
}
