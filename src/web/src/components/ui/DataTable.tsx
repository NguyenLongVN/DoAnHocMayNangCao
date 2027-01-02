import React from 'react';

export interface Column<T> {
  key: string;
  header: string;
  sticky?: boolean;
  hideOnMobile?: boolean;
  align?: 'left' | 'right' | 'center';
  render: (row: T) => React.ReactNode;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  empty,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  empty?: React.ReactNode;
}) {
  if (rows.length === 0 && empty) {
    return <>{empty}</>;
  }

  return (
    <div className="max-h-[68vh] overflow-auto rounded-2xl border border-[#E2E8F0] bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] dark:border-[#242B35] dark:bg-[#131A24]">
      <table className="w-full border-separate border-spacing-0 text-left text-sm tabular-nums">
        <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold uppercase tracking-wider text-[#475569] dark:border-[#242B35] dark:bg-[#151C27] dark:text-slate-400">
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={`sticky top-0 whitespace-nowrap border-b border-slate-200/80 bg-[var(--surface-muted)] px-4 py-3.5 dark:border-[#242B35] ${c.hideOnMobile ? 'hidden sm:table-cell' : ''} ${c.sticky ? 'right-0 z-20' : 'z-10'} ${
                  c.align === 'right'
                    ? 'text-right'
                    : c.align === 'center'
                      ? 'text-center'
                      : 'text-left'
                }`}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="table-body">
          {rows.map((r) => (
            <tr key={rowKey(r)} className="bg-[var(--bg-surface)] transition-colors hover:bg-slate-50/80 focus-within:bg-slate-50/80 dark:hover:bg-[#192231] dark:focus-within:bg-[#192231]">
              {columns.map((c) => (
                <td
                  key={c.key}
                  data-column={c.key}
                  data-label={c.header}
                  className={`bg-inherit px-4 py-3.5 text-[#0F172A] dark:text-slate-100 ${c.hideOnMobile ? 'hidden sm:table-cell' : ''} ${c.sticky ? 'sticky right-0 border-l border-slate-100 dark:border-[#202733]' : ''} ${
                    c.align === 'right'
                      ? 'text-right tabular-nums'
                      : c.align === 'center'
                        ? 'text-center'
                        : 'text-left'
                  }`}
                >
                  {c.render(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
