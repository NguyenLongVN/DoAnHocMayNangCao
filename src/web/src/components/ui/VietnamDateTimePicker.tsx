import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import { vietnamDateKey } from '../../lib/vietnamTime';

export type VietnamPickerMode = 'datetime' | 'date' | 'time';

export interface VietnamDateTimePickerProps {
  label?: string;
  value: string;
  onChange: (nextValue: string) => void;
  mode?: VietnamPickerMode;
  disabled?: boolean;
  placeholder?: string;
  id?: string;
}

const WEEKDAY_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;
const MONTH_NAMES = [
  'Tháng 1',
  'Tháng 2',
  'Tháng 3',
  'Tháng 4',
  'Tháng 5',
  'Tháng 6',
  'Tháng 7',
  'Tháng 8',
  'Tháng 9',
  'Tháng 10',
  'Tháng 11',
  'Tháng 12',
] as const;

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function pad4(n: number): string {
  return String(n).padStart(4, '0');
}

export function getDaysInMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function getMondayBasedWeekday(year: number, monthIndex: number, day: number): number {
  // JS getUTCDay(): 0=Sun..6=Sat -> convert to 0=Mon..6=Sun
  const jsDay = new Date(Date.UTC(year, monthIndex, day)).getUTCDay();
  return (jsDay + 6) % 7;
}

interface ParsedDateTime {
  year: number;
  monthIndex: number; // 0..11
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
}

function parseLocalDateTimeString(value: string, mode: VietnamPickerMode = 'datetime'): ParsedDateTime | null {
  const trimmed = value.trim();
  if (mode === 'time') {
    const tm = /^(\d{2}):(\d{2})$/.exec(trimmed);
    if (!tm) return null;
    const hour = Number(tm[1]);
    const minute = Number(tm[2]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
    const today = parseTodayVietnam();
    return { year: today.year, monthIndex: today.monthIndex, day: today.day, hour, minute };
  }
  if (mode === 'date') {
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (dm) {
      const year = Number(dm[1]);
      const monthIndex = Number(dm[2]) - 1;
      const day = Number(dm[3]);
      if (monthIndex < 0 || monthIndex > 11) return null;
      const maxDay = getDaysInMonth(year, monthIndex);
      if (day < 1 || day > maxDay) return null;
      return { year, monthIndex, day, hour: 0, minute: 0 };
    }
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(trimmed);
  if (!m) return null;
  const year = Number(m[1]);
  const monthIndex = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  if (monthIndex < 0 || monthIndex > 11) return null;
  const maxDay = getDaysInMonth(year, monthIndex);
  if (day < 1 || day > maxDay) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { year, monthIndex, day, hour, minute };
}

function parseTodayVietnam(): { year: number; monthIndex: number; day: number; key: string } {
  const key = vietnamDateKey(new Date());
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (m) {
    return {
      year: Number(m[1]),
      monthIndex: Number(m[2]) - 1,
      day: Number(m[3]),
      key,
    };
  }
  const now = new Date();
  return {
    year: now.getFullYear(),
    monthIndex: now.getMonth(),
    day: now.getDate(),
    key: `${pad4(now.getFullYear())}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`,
  };
}

export function formatDisplayVietnamDateTime(value: string, mode: VietnamPickerMode = 'datetime'): string {
  const parsed = parseLocalDateTimeString(value, mode);
  if (!parsed) return '';
  if (mode === 'date') {
    return `${pad2(parsed.day)}/${pad2(parsed.monthIndex + 1)}/${pad4(parsed.year)}`;
  }
  if (mode === 'time') {
    return `${pad2(parsed.hour)}:${pad2(parsed.minute)}`;
  }
  return `${pad2(parsed.day)}/${pad2(parsed.monthIndex + 1)}/${pad4(parsed.year)} ${pad2(parsed.hour)}:${pad2(parsed.minute)}`;
}

interface CalendarCell {
  year: number;
  monthIndex: number;
  day: number;
  inCurrentMonth: boolean;
  dateKey: string;
}

function buildCalendarGrid(viewYear: number, viewMonthIndex: number): CalendarCell[] {
  const firstWeekday = getMondayBasedWeekday(viewYear, viewMonthIndex, 1);
  const daysInMonth = getDaysInMonth(viewYear, viewMonthIndex);

  const prevMonthIndex = viewMonthIndex === 0 ? 11 : viewMonthIndex - 1;
  const prevYear = viewMonthIndex === 0 ? viewYear - 1 : viewYear;
  const daysInPrevMonth = getDaysInMonth(prevYear, prevMonthIndex);

  const nextMonthIndex = viewMonthIndex === 11 ? 0 : viewMonthIndex + 1;
  const nextYear = viewMonthIndex === 11 ? viewYear + 1 : viewYear;

  const cells: CalendarCell[] = [];

  for (let i = firstWeekday - 1; i >= 0; i--) {
    const day = daysInPrevMonth - i;
    cells.push({
      year: prevYear,
      monthIndex: prevMonthIndex,
      day,
      inCurrentMonth: false,
      dateKey: `${pad4(prevYear)}-${pad2(prevMonthIndex + 1)}-${pad2(day)}`,
    });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({
      year: viewYear,
      monthIndex: viewMonthIndex,
      day,
      inCurrentMonth: true,
      dateKey: `${pad4(viewYear)}-${pad2(viewMonthIndex + 1)}-${pad2(day)}`,
    });
  }

  let nextDay = 1;
  while (cells.length < 42) {
    cells.push({
      year: nextYear,
      monthIndex: nextMonthIndex,
      day: nextDay,
      inCurrentMonth: false,
      dateKey: `${pad4(nextYear)}-${pad2(nextMonthIndex + 1)}-${pad2(nextDay)}`,
    });
    nextDay++;
  }

  return cells;
}

export function VietnamDateTimePicker({
  label = 'Hạn nộp bài tập',
  value,
  onChange,
  mode = 'datetime',
  disabled = false,
  placeholder,
  id,
}: VietnamDateTimePickerProps) {
  const autoId = useId();
  const fieldId = id || autoId;
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const resolvedPlaceholder =
    placeholder ??
    (mode === 'date'
      ? 'Chọn ngày (dd/MM/yyyy)'
      : mode === 'time'
        ? 'Chọn giờ (HH:mm)'
        : 'Chọn ngày và giờ (dd/MM/yyyy HH:mm)');

  const [open, setOpen] = useState(false);
  const [openUpwards, setOpenUpwards] = useState(false);
  const [alignRight, setAlignRight] = useState(false);

  const todayVn = parseTodayVietnam();
  const initial = parseLocalDateTimeString(value, mode);

  const [viewYear, setViewYear] = useState(initial?.year ?? todayVn.year);
  const [viewMonthIndex, setViewMonthIndex] = useState(initial?.monthIndex ?? todayVn.monthIndex);
  const [draftYear, setDraftYear] = useState(initial?.year ?? todayVn.year);
  const [draftMonthIndex, setDraftMonthIndex] = useState(initial?.monthIndex ?? todayVn.monthIndex);
  const [draftDay, setDraftDay] = useState(initial?.day ?? todayVn.day);
  const [draftHour, setDraftHour] = useState(initial?.hour ?? 23);
  const [draftMinute, setDraftMinute] = useState(initial?.minute ?? 59);

  const openPicker = () => {
    if (disabled) return;
    const current = parseLocalDateTimeString(value, mode);
    const today = parseTodayVietnam();
    const y = current?.year ?? today.year;
    const m = current?.monthIndex ?? today.monthIndex;
    const d = current?.day ?? today.day;

    setViewYear(y);
    setViewMonthIndex(m);
    setDraftYear(y);
    setDraftMonthIndex(m);
    setDraftDay(d);
    setDraftHour(current?.hour ?? 23);
    setDraftMinute(current?.minute ?? 59);

    if (triggerRef.current && typeof window !== 'undefined') {
      const rect = triggerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      setOpenUpwards(spaceBelow < 410 && spaceAbove > spaceBelow);
      setAlignRight(rect.left + 320 > window.innerWidth && rect.right > 320);
    }

    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const calendarCells = useMemo(
    () => buildCalendarGrid(viewYear, viewMonthIndex),
    [viewYear, viewMonthIndex],
  );

  const yearOptions = useMemo(() => {
    const minYear = Math.min(todayVn.year - 5, viewYear - 2);
    const maxYear = Math.max(todayVn.year + 10, viewYear + 2);
    const list: number[] = [];
    for (let y = minYear; y <= maxYear; y++) list.push(y);
    return list;
  }, [todayVn.year, viewYear]);

  const selectedKey = `${pad4(draftYear)}-${pad2(draftMonthIndex + 1)}-${pad2(draftDay)}`;
  const displayValue = formatDisplayVietnamDateTime(value, mode);

  const handlePrevMonth = () => {
    if (viewMonthIndex === 0) {
      setViewYear((y) => y - 1);
      setViewMonthIndex(11);
    } else {
      setViewMonthIndex((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonthIndex === 11) {
      setViewYear((y) => y + 1);
      setViewMonthIndex(0);
    } else {
      setViewMonthIndex((m) => m + 1);
    }
  };

  const handleSelectCell = (cell: CalendarCell) => {
    setDraftYear(cell.year);
    setDraftMonthIndex(cell.monthIndex);
    setDraftDay(cell.day);
    if (!cell.inCurrentMonth) {
      setViewYear(cell.year);
      setViewMonthIndex(cell.monthIndex);
    }
  };

  const handleApply = () => {
    if (mode === 'time') {
      onChange(`${pad2(draftHour)}:${pad2(draftMinute)}`);
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    const maxDay = getDaysInMonth(draftYear, draftMonthIndex);
    const safeDay = Math.min(draftDay, maxDay);
    const datePart = `${pad4(draftYear)}-${pad2(draftMonthIndex + 1)}-${pad2(safeDay)}`;
    const formatted = mode === 'date' ? datePart : `${datePart}T${pad2(draftHour)}:${pad2(draftMinute)}`;
    onChange(formatted);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleCancel = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div ref={rootRef} className="relative flex flex-col gap-1.5">
      <label htmlFor={fieldId} className="text-sm font-medium text-[#0F172A] dark:text-slate-200">
        {label}
      </label>

      <div className="relative flex items-center">
        <button
          ref={triggerRef}
          id={fieldId}
          type="button"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => (open ? setOpen(false) : openPicker())}
          className={
            'flex h-10 w-full items-center justify-between gap-2 rounded-xl border px-3 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-60 ' +
            (open
              ? 'border-indigo-500 bg-white ring-2 ring-indigo-500/20 dark:border-indigo-400 dark:bg-[#0B0F14]'
              : 'border-slate-300 bg-white hover:border-indigo-300 dark:border-[#282E36] dark:bg-[#0B0F14] dark:hover:border-indigo-500/50')
          }
        >
          <span className="flex min-w-0 items-center gap-2 pr-6">
            {mode === 'time' ? (
              <Clock className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            ) : (
              <Calendar className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            )}
            <span
              className={
                displayValue
                  ? 'truncate font-mono-num font-medium text-slate-900 dark:text-slate-100'
                  : 'truncate text-slate-400 dark:text-slate-500'
              }
            >
              {displayValue || resolvedPlaceholder}
            </span>
          </span>
        </button>

        {displayValue && !disabled && (
          <button
            type="button"
            aria-label="Xóa hạn nộp"
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            className="absolute right-2 flex h-6 w-6 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:hover:bg-[#1D2633] dark:hover:text-slate-200"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {open && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label="Chọn ngày và giờ hạn nộp"
          className={`absolute z-50 w-[min(320px,calc(100vw-2rem))] rounded-2xl border border-slate-200 bg-white p-4 shadow-xl dark:border-[#282E36] dark:bg-[#131A24] ${
            openUpwards ? 'bottom-full mb-2' : 'top-full mt-2'
          } ${alignRight ? 'right-0' : 'left-0'}`}
        >
          {/* Month & Year Navigation + Calendar (hidden in time-only mode) */}
          {mode !== 'time' && (
            <>
              <div className="flex items-center justify-between gap-1.5 pb-3">
            <button
              type="button"
              aria-label="Tháng trước"
              onClick={handlePrevMonth}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-indigo-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:text-slate-300 dark:hover:bg-[#1D2633]"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>

            <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5">
              <select
                aria-label="Chọn tháng"
                value={viewMonthIndex}
                onChange={(e) => setViewMonthIndex(Number(e.target.value))}
                className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-100"
              >
                {MONTH_NAMES.map((name, idx) => (
                  <option key={name} value={idx}>
                    {name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Chọn năm"
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className="h-8 rounded-lg border border-slate-200 bg-white px-2 font-mono-num text-xs font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-100"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              aria-label="Tháng sau"
              onClick={handleNextMonth}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-indigo-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:text-slate-300 dark:hover:bg-[#1D2633]"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-1 pb-1 text-center">
            {WEEKDAY_LABELS.map((wd) => (
              <span
                key={wd}
                className="text-[11px] font-semibold text-slate-400 dark:text-slate-500"
              >
                {wd}
              </span>
            ))}
          </div>

          {/* Days Grid */}
          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((cell) => {
              const isSelected = cell.dateKey === selectedKey;
              const isToday = cell.dateKey === todayVn.key;
              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  aria-label={`${pad2(cell.day)}/${pad2(cell.monthIndex + 1)}/${pad4(cell.year)}`}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectCell(cell)}
                  className={
                    'flex h-9 w-full items-center justify-center rounded-xl font-mono-num text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ' +
                    (isSelected
                      ? 'bg-indigo-600 font-bold text-white shadow-xs hover:bg-indigo-700'
                      : isToday
                        ? 'border-2 border-indigo-500 font-bold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-400 dark:text-indigo-300 dark:hover:bg-indigo-950/40'
                        : cell.inCurrentMonth
                          ? 'font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 dark:text-slate-200 dark:hover:bg-[#1D2633]'
                          : 'text-slate-300 hover:bg-slate-50 hover:text-slate-500 dark:text-slate-600 dark:hover:bg-[#1D2633]/60')
                  }
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
            </>
          )}

          {/* 24-Hour Time Picker (hidden in date-only mode) */}
          {mode !== 'date' && (
          <div className={mode === 'time' ? '' : 'mt-3 border-t border-slate-100 pt-3 dark:border-[#282E36]'}>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <Clock className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                Thời gian (24h)
              </span>
              <div className="flex items-center gap-1.5">
                <label htmlFor={`${fieldId}-hour`} className="sr-only">
                  Giờ
                </label>
                <select
                  id={`${fieldId}-hour`}
                  aria-label="Giờ"
                  value={draftHour}
                  onChange={(e) => setDraftHour(Number(e.target.value))}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2 font-mono-num text-xs font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-100"
                >
                  {HOURS.map((h) => (
                    <option key={h} value={h}>
                      {pad2(h)}
                    </option>
                  ))}
                </select>
                <span className="font-mono-num text-xs font-bold text-slate-400">:</span>
                <label htmlFor={`${fieldId}-minute`} className="sr-only">
                  Phút
                </label>
                <select
                  id={`${fieldId}-minute`}
                  aria-label="Phút"
                  value={draftMinute}
                  onChange={(e) => setDraftMinute(Number(e.target.value))}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2 font-mono-num text-xs font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-100"
                >
                  {MINUTES.map((m) => (
                    <option key={m} value={m}>
                      {pad2(m)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
          )}

          {/* Confirm / Cancel */}
          <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-[#282E36]">
            <button
              type="button"
              onClick={handleCancel}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-300 dark:hover:bg-[#1D2633]"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleApply}
              className="rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              Áp dụng
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
