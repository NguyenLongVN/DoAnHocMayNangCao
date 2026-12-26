import { Button } from './Primitives';

export function QueryError({ query, label }: { query: { refetch: () => Promise<unknown> }; label: string }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
      <p>Không thể tải {label}. Vui lòng kiểm tra kết nối và thử lại.</p>
      <Button size="sm" variant="secondary" onClick={() => void query.refetch()}>Thử lại</Button>
    </div>
  );
}
