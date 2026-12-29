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
    <div className="max-h-[68vh] overflow-auto rounded-xl border border-[#E2E8F0] bg-white">
      <table className="w-full border-separate border-spacing-0 text-left text-sm tabular-nums">
        <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={`sticky top-0 whitespace-nowrap border-b border-slate-200 bg-[var(--surface-muted)] px-4 py-3 ${c.hideOnMobile ? 'hidden sm:table-cell' : ''} ${c.sticky ? 'right-0 z-20' : 'z-10'} ${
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
            <tr key={rowKey(r)} className="bg-[var(--bg-surface)] hover:bg-[var(--surface-muted)] focus-within:bg-[var(--surface-muted)]">
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={`bg-inherit px-4 py-3 text-[#0F172A] ${c.hideOnMobile ? 'hidden sm:table-cell' : ''} ${c.sticky ? 'sticky right-0 border-l border-slate-100' : ''} ${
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
