import { formatVietnamDate, formatVietnamTime as formatTimeHm, vietnamDateKey } from '../lib/vietnamTime';
import { QueryError } from '../components/ui/QueryError';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ListTodo,
} from 'lucide-react';
import { apiFetch } from '../lib/api-client';
import {
  formatScheduleEventTypeLabel,
  formatStatusLabel,
} from '../lib/displayLabels';
import { Badge, Button, EmptyState, Skeleton } from '../components/ui/Primitives';

export interface StudentScheduleEventDto {
  id: string;
  eventType: 'QUIZ_WINDOW' | 'ASSIGNMENT_DUE' | 'STUDY_PLAN' | 'REVIEW_REMINDER' | string;
  title: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  startAt: string;
  endAt?: string | null;
  dueAt?: string | null;
  status: 'UPCOMING' | 'OPEN_NOW' | 'COMPLETED' | 'OVERDUE' | 'TODO' | string;
  estimatedMinutes?: number | null;
  actionUrl: string;
}

export interface StudentScheduleResponseDto {
  from: string;
  to: string;
  events: StudentScheduleEventDto[];
}

const WEEKDAY_NAMES = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];

const dayMs = 86_400_000;
const addDays = (base: Date, days: number) => new Date(base.getTime() + days * dayMs);
const midnight = (date: Date) => new Date(vietnamDateKey(date) + 'T00:00:00+07:00');
const formatDayShort = (date: Date) => formatVietnamDate(date).slice(0, 5);

function startOfMonday(date: Date) {
  const day = new Date(vietnamDateKey(date) + 'T00:00Z').getUTCDay();
  return addDays(midnight(date), -((day + 6) % 7));
}

function getEventCardStyle(ev: StudentScheduleEventDto): {
  card: string;
  badgeTone: 'info' | 'warning' | 'danger' | 'success' | 'neutral';
} {
  if (ev.eventType === 'QUIZ_WINDOW') {
    const closeMs = ev.endAt ? new Date(ev.endAt).getTime() : null;
    const closingSoon =
      closeMs !== null && closeMs - Date.now() <= 24 * 3600 * 1000 && ev.status !== 'COMPLETED';
    if (ev.status === 'OVERDUE' || closingSoon) {
      return {
        card: 'border-[#FECACA] bg-[#FEF2F2]',
        badgeTone: 'danger',
      };
    }
    return {
      card: 'border-[#BFDBFE] bg-[#EFF6FF]',
      badgeTone: 'info',
    };
  }
  if (ev.eventType === 'ASSIGNMENT_DUE') {
    return {
      card: 'border-[#FED7AA] bg-[#FFF7ED]',
      badgeTone: 'warning',
    };
  }
  if (ev.eventType === 'STUDY_PLAN') {
    return {
      card: 'border-[#A7F3D0] bg-[#ECFDF5]',
      badgeTone: 'success',
    };
  }
  return {
    card: 'border-[#FDE68A] bg-[#FFFBEB]',
    badgeTone: 'warning',
  };
}

type ScheduleSessionKey = 'MORNING' | 'AFTERNOON' | 'EVENING' | 'UNKNOWN';

const SCHEDULE_SESSIONS: Array<{
  key: Exclude<ScheduleSessionKey, 'UNKNOWN'>;
  label: string;
  timeHint: string;
  thClass: string;
}> = [
  {
    key: 'MORNING',
    label: 'Sáng',
    timeHint: '05:00 – 11:59',
    thClass: 'bg-[#FEFCE8] text-[#A16207]',
  },
  {
    key: 'AFTERNOON',
    label: 'Chiều',
    timeHint: '12:00 – 17:59',
    thClass: 'bg-[#EFF6FF] text-[#1D4ED8]',
  },
  {
    key: 'EVENING',
    label: 'Tối',
    timeHint: '18:00 – 04:59',
    thClass: 'bg-[#F5F3FF] text-[#6D28D9]',
  },
];

function getScheduleSession(isoOrDate: string | Date): ScheduleSessionKey {
  const hm = formatTimeHm(isoOrDate);
  const match = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
  if (!match) return 'UNKNOWN';
  const hour = Number(match[1]);
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return 'UNKNOWN';
  if (hour >= 5 && hour <= 11) return 'MORNING';
  if (hour >= 12 && hour <= 17) return 'AFTERNOON';
  return 'EVENING';
}

function eventTime(ev: StudentScheduleEventDto) {
  return ev.eventType === 'QUIZ_WINDOW' ? ev.endAt ?? ev.dueAt ?? ev.startAt : ev.dueAt ?? ev.startAt;
}

function ScheduleKind({ ev }: { ev: StudentScheduleEventDto }) {
  const required = ev.eventType === 'QUIZ_WINDOW' || ev.eventType === 'ASSIGNMENT_DUE';
  return <p className="text-xs font-medium text-slate-700">
    {required ? 'Lịch bắt buộc' : 'Lịch ôn tập gợi ý · Khung giờ gợi ý'}
    {ev.eventType === 'QUIZ_WINDOW' && (ev.endAt || ev.dueAt) && <strong className="block text-amber-800">
      Hạn đóng {formatVietnamDate(new Date(eventTime(ev)))} · {formatTimeHm(eventTime(ev))}
    </strong>}
  </p>;
}

function getStatusBadgeTone(status: string): 'success' | 'danger' | 'info' | 'warning' | 'neutral' {
  switch (status.toUpperCase()) {
    case 'COMPLETED':
      return 'success';
    case 'OVERDUE':
      return 'danger';
    case 'IN_PROGRESS':
    case 'OPEN_NOW':
      return 'info';
    case 'UPCOMING':
      return 'warning';
    default:
      return 'neutral';
  }
}

function getActionLabel(ev: StudentScheduleEventDto): string {
  if (ev.eventType === 'QUIZ_WINDOW') {
    if (ev.status === 'IN_PROGRESS') return 'Tiếp tục làm bài';
    if (ev.status === 'OVERDUE' || ev.status === 'UPCOMING') return 'Xem đề trong lớp';
    return ev.status === 'COMPLETED' ? 'Xem kết quả' : 'Làm bài ngay';
  }
  if (ev.eventType === 'ASSIGNMENT_DUE') {
    return ev.status === 'COMPLETED' ? 'Xem bài nộp' : 'Nộp bài';
  }
  return 'Mở lộ trình';
}

export function StudentSchedulePage() {
  const [wideScreen, setWideScreen] = useState(() => window.matchMedia?.('(min-width: 80rem)').matches ?? true);
  const [preferredView, setViewMode] = useState<'week' | 'agenda'>('week');
  const viewMode = wideScreen ? preferredView : 'agenda';
  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 80rem)');
    if (!media) return;
    const update = () => setWideScreen(media.matches);
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);
  const [weekOffset, setWeekOffset] = useState(0);
  const [weekPickerOpen, setWeekPickerOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(() => Number(vietnamDateKey(new Date()).slice(0, 4)));
  const [pickerMonth, setPickerMonth] = useState(() => Number(vietnamDateKey(new Date()).slice(5, 7)) - 1);
  const [selectedDayKey, setSelectedDayKey] = useState(() => vietnamDateKey(new Date()));
  const weekPickerRef = useRef<HTMLDivElement>(null);
  const [subjectId, setSubjectId] = useState('');
  const [classId, setClassId] = useState('');
  const [eventTypeFilter, setEventTypeFilter] = useState('');

  const [knownSubjects, setKnownSubjects] = useState<Array<{ subjectId: string; subjectName: string }>>([]);
  const [knownClasses, setKnownClasses] = useState<Array<{ classId: string; className: string; subjectId: string }>>([]);

  const baseMonday = useMemo(() => startOfMonday(new Date()), []);
  const weekStart = useMemo(() => addDays(baseMonday, weekOffset * 7), [baseMonday, weekOffset]);

  useEffect(() => {
    if (!weekPickerOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (weekPickerRef.current && !weekPickerRef.current.contains(e.target as Node)) {
        setWeekPickerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setWeekPickerOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [weekPickerOpen]);

  const pickerCalendarDays = useMemo(() => {
    const firstOfMonth = new Date(
      `${pickerYear}-${String(pickerMonth + 1).padStart(2, '0')}-01T00:00:00+07:00`,
    );
    const gridStart = startOfMonday(firstOfMonth);
    return Array.from({ length: 42 }, (_, i) => {
      const date = addDays(gridStart, i);
      const key = vietnamDateKey(date);
      const y = Number(key.slice(0, 4));
      const m = Number(key.slice(5, 7)) - 1;
      const d = Number(key.slice(8, 10));
      return {
        date,
        key,
        dayNum: d,
        isCurrentMonth: y === pickerYear && m === pickerMonth,
        colIndex: i % 7,
      };
    });
  }, [pickerYear, pickerMonth]);

  const pickerYearOptions = useMemo(() => {
    const baseYear = Number(vietnamDateKey(new Date()).slice(0, 4));
    const minY = Math.min(baseYear - 4, pickerYear - 2);
    const maxY = Math.max(baseYear + 4, pickerYear + 2);
    return Array.from({ length: maxY - minY + 1 }, (_, i) => minY + i);
  }, [pickerYear]);

  const shiftPickerMonth = (delta: number) => {
    const next = new Date(Date.UTC(pickerYear, pickerMonth + delta, 1));
    setPickerYear(next.getUTCFullYear());
    setPickerMonth(next.getUTCMonth());
  };

  const handleSelectCalendarDate = (date: Date, dateKey: string) => {
    const targetMonday = startOfMonday(date);
    const diffWeeks = Math.round((targetMonday.getTime() - baseMonday.getTime()) / (7 * dayMs));
    setWeekOffset(diffWeeks);
    setSelectedDayKey(dateKey);
    setWeekPickerOpen(false);
  };

  const openWeekPicker = () => {
    const anchorKey = vietnamDateKey(weekStart);
    setPickerYear(Number(anchorKey.slice(0, 4)));
    setPickerMonth(Number(anchorKey.slice(5, 7)) - 1);
    setWeekPickerOpen((prev) => !prev);
  };

  const queryEnd = useMemo(() => addDays(weekStart, 14), [weekStart]);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
    [weekStart],
  );

  const scheduleUrl = useMemo(() => {
    const params = new URLSearchParams({
      from: weekStart.toISOString(),
      to: queryEnd.toISOString(),
    });
    if (subjectId) params.set('subjectId', subjectId);
    if (classId) params.set('classId', classId);
    return `/api/v1/student/schedule?${params.toString()}`;
  }, [weekStart, queryEnd, subjectId, classId]);

  const scheduleQuery = useQuery({
    queryKey: ['student-schedule', weekStart.toISOString(), subjectId, classId],
    queryFn: () => apiFetch<StudentScheduleResponseDto>(scheduleUrl),
  });

  useEffect(() => {
    const events = scheduleQuery.data?.events;
    if (!events || events.length === 0) return;
    if (!subjectId && !classId) {
      const subMap = new Map<string, { subjectId: string; subjectName: string }>();
      const clsMap = new Map<string, { classId: string; className: string; subjectId: string }>();
      for (const ev of events) {
        subMap.set(ev.subjectId, { subjectId: ev.subjectId, subjectName: ev.subjectName });
        clsMap.set(ev.classId, { classId: ev.classId, className: ev.className, subjectId: ev.subjectId });
      }
      setKnownSubjects(Array.from(subMap.values()));
      setKnownClasses(Array.from(clsMap.values()));
    }
  }, [scheduleQuery.data, subjectId, classId]);

  const filteredEvents = useMemo(() => {
    const all = scheduleQuery.data?.events ?? [];
    if (!eventTypeFilter) return all;
    return all.filter((e) => e.eventType === eventTypeFilter);
  }, [scheduleQuery.data, eventTypeFilter]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, StudentScheduleEventDto[]>();
    for (const ev of filteredEvents) {
      const start = new Date(ev.startAt);
      const deadline = new Date(eventTime(ev));
      const day = ev.eventType === 'QUIZ_WINDOW' && (deadline >= addDays(weekStart, 7) || (!ev.dueAt && !ev.endAt))
        ? (start < weekStart ? weekStart : start) : deadline;
      const key = vietnamDateKey(day);
      const list = map.get(key) ?? [];
      list.push(ev);
      map.set(key, list);
    }
    return map;
  }, [filteredEvents, weekStart]);

  const agendaBuckets = useMemo(() => {
    const now = new Date();
    const todayKey = vietnamDateKey(now);
    const todayEnd = new Date(addDays(midnight(now), 1).getTime() - 1);
    const currentWeekEnd = new Date(addDays(startOfMonday(now), 7).getTime() - 1);

    const pastEvents: StudentScheduleEventDto[] = [];
    const todayEvents: StudentScheduleEventDto[] = [];
    const thisWeekEvents: StudentScheduleEventDto[] = [];
    const laterEvents: StudentScheduleEventDto[] = [];
    const nextWeekEvents: StudentScheduleEventDto[] = [];

    for (const ev of [...filteredEvents].sort((a, b) => Date.parse(eventTime(a)) - Date.parse(eventTime(b)))) {
      const dt = new Date(eventTime(ev));
      if (dt < now && ev.status !== 'IN_PROGRESS' && ev.status !== 'OPEN_NOW') {
        pastEvents.push(ev);
      } else if (vietnamDateKey(dt) === todayKey) {
        todayEvents.push(ev);
      } else if (dt <= currentWeekEnd && dt > todayEnd) {
        thisWeekEvents.push(ev);
      } else if (dt > addDays(currentWeekEnd, 7)) {
        laterEvents.push(ev);
      } else if (dt > currentWeekEnd) {
        nextWeekEvents.push(ev);
      } else {
        todayEvents.push(ev);
      }
    }

    return [
      { key: 'today', label: 'Hôm nay', items: todayEvents },
      { key: 'this-week', label: 'Sắp tới trong tuần', items: thisWeekEvents },
      { key: 'next-week', label: 'Tuần sau', items: nextWeekEvents },
      ...(laterEvents.length ? [{ key: 'later', label: 'Các tuần tiếp theo', items: laterEvents }] : []),
      ...(pastEvents.length ? [{ key: 'past', label: 'Đã qua', items: pastEvents }] : []),
    ];
  }, [filteredEvents]);

  const visibleClasses = useMemo(
    () => (subjectId ? knownClasses.filter((c) => c.subjectId === subjectId) : knownClasses),
    [knownClasses, subjectId],
  );

  const todayKey = vietnamDateKey(new Date());

  return (
    <div className="mx-auto min-w-0 max-w-6xl space-y-6">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-[#0F172A]">Lịch học & Kiểm tra</h1>
          <p className="mt-1 text-sm text-[#475569]">
            Lịch kiểm tra, hạn nộp bài và các buổi ôn tập trong tuần.
          </p>
        </div>

        <div className="flex rounded-lg border border-[#E2E8F0] bg-white p-1">
          <button
            type="button"
            hidden={!wideScreen}
            aria-pressed={viewMode === 'week'}
            onClick={() => setViewMode('week')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold ${
              viewMode === 'week'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
            Lịch tuần
          </button>
          <button
            type="button"
            aria-pressed={viewMode === 'agenda'}
            onClick={() => setViewMode('agenda')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold ${
              viewMode === 'agenda'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <ListTodo className="h-4 w-4" aria-hidden="true" />
            Dòng thời gian
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="grid gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 sm:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="sched-subject-filter" className="text-xs font-semibold text-[#475569]">
            Môn học
          </label>
          <select
            id="sched-subject-filter"
            value={subjectId}
            onChange={(e) => {
              setSubjectId(e.target.value);
              setClassId('');
            }}
            className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
          >
            <option value="">Tất cả môn học</option>
            {knownSubjects.map((s) => (
              <option key={s.subjectId} value={s.subjectId}>
                {s.subjectName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="sched-class-filter" className="text-xs font-semibold text-[#475569]">
            Lớp học
          </label>
          <select
            id="sched-class-filter"
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
            className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
          >
            <option value="">Tất cả lớp học</option>
            {visibleClasses.map((c) => (
              <option key={c.classId} value={c.classId}>
                {c.className}
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="sched-type-filter" className="text-xs font-semibold text-[#475569]">
            Loại sự kiện
          </label>
          <select
            id="sched-type-filter"
            value={eventTypeFilter}
            onChange={(e) => setEventTypeFilter(e.target.value)}
            className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
          >
            <option value="">Tất cả loại sự kiện</option>
            <option value="QUIZ_WINDOW">Bài kiểm tra</option>
            <option value="ASSIGNMENT_DUE">Hạn nộp bài tập</option>
            <option value="STUDY_PLAN">Lịch ôn lộ trình</option>
            <option value="REVIEW_REMINDER">Nhắc ôn chống quên</option>
          </select>
        </div>
      </div>

      {/* Week switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setWeekOffset((w) => w - 1)}>
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Tuần trước
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setWeekOffset(0)}>
            Hôm nay
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setWeekOffset((w) => w + 1)}>
            Tuần sau
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        <div ref={weekPickerRef} className="relative">
          <button
            type="button"
            aria-expanded={weekPickerOpen}
            aria-haspopup="dialog"
            aria-label="Chọn tuần"
            onClick={openWeekPicker}
            className="inline-flex items-center gap-1.5 rounded-xl border border-transparent px-2.5 py-1.5 text-sm font-semibold text-slate-900 transition-colors hover:border-indigo-200 hover:bg-indigo-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-slate-100 dark:hover:border-indigo-500/40 dark:hover:bg-[#1D2633]"
          >
            <span>
              Tuần {formatDayShort(weekDays[0])} – {formatDayShort(weekDays[6])}
            </span>
            <ChevronDown
              className={`h-4 w-4 text-slate-500 transition-transform duration-150 dark:text-slate-400 ${weekPickerOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {weekPickerOpen && (
            <div
              role="dialog"
              aria-label="Lịch chọn tuần"
              className="absolute right-0 z-50 mt-2 w-[min(320px,calc(100vw-2rem))] rounded-2xl border border-slate-200 bg-white p-4 shadow-xl dark:border-[#282E36] dark:bg-[#131A24]"
            >
              {/* Month & Year Header */}
              <div className="flex items-center justify-between gap-1.5 pb-3">
                <button
                  type="button"
                  aria-label="Tháng trước"
                  onClick={() => shiftPickerMonth(-1)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50 hover:text-indigo-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:text-slate-300 dark:hover:bg-[#1D2633]"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>

                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Chọn tháng"
                    value={pickerMonth}
                    onChange={(e) => setPickerMonth(Number(e.target.value))}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-100"
                  >
                    {Array.from({ length: 12 }, (_, m) => (
                      <option key={m} value={m}>
                        Tháng {m + 1}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Chọn năm"
                    value={pickerYear}
                    onChange={(e) => setPickerYear(Number(e.target.value))}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2 font-mono-num text-xs font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:bg-[#0B0F14] dark:text-slate-100"
                  >
                    {pickerYearOptions.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  aria-label="Tháng sau"
                  onClick={() => shiftPickerMonth(1)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50 hover:text-indigo-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-[#282E36] dark:text-slate-300 dark:hover:bg-[#1D2633]"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {/* Weekday Labels (Mon -> Sun) */}
              <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((lbl) => (
                  <div key={lbl} className="py-1">
                    {lbl}
                  </div>
                ))}
              </div>

              {/* 6-week Calendar Grid */}
              <div className="mt-1 grid grid-cols-7 gap-y-0.5">
                {pickerCalendarDays.map((cell) => {
                  const activeStartKey = vietnamDateKey(weekDays[0]);
                  const activeEndKey = vietnamDateKey(weekDays[6]);
                  const inSelectedWeek = cell.key >= activeStartKey && cell.key <= activeEndKey;
                  const isToday = cell.key === todayKey;
                  const isSelectedDay = inSelectedWeek && cell.key === selectedDayKey;

                  const weekBandClass = inSelectedWeek
                    ? `bg-indigo-50 dark:bg-indigo-950/40 ${cell.colIndex === 0 ? 'rounded-l-xl' : ''} ${
                        cell.colIndex === 6 ? 'rounded-r-xl' : ''
                      }`
                    : '';

                  return (
                    <div key={cell.key} className={`flex items-center justify-center py-0.5 ${weekBandClass}`}>
                      <button
                        type="button"
                        aria-label={formatVietnamDate(cell.date)}
                        aria-pressed={isSelectedDay}
                        onClick={() => handleSelectCalendarDate(cell.date, cell.key)}
                        className={`relative flex h-9 w-9 items-center justify-center rounded-xl font-mono-num text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                          isSelectedDay
                            ? 'bg-indigo-600 font-bold text-white shadow-xs hover:bg-indigo-700'
                            : isToday
                              ? 'border-2 border-indigo-500 font-bold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-400 dark:text-indigo-300 dark:hover:bg-indigo-950/40'
                              : inSelectedWeek
                                ? 'font-semibold text-indigo-700 hover:bg-indigo-100/80 dark:text-indigo-300 dark:hover:bg-indigo-900/50'
                                : cell.isCurrentMonth
                                  ? 'font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 dark:text-slate-200 dark:hover:bg-[#1D2633]'
                                  : 'text-slate-300 hover:bg-slate-50 hover:text-slate-500 dark:text-slate-600 dark:hover:bg-[#1D2633]/60'
                        }`}
                      >
                        {cell.dayNum}
                        {isToday && !isSelectedDay && (
                          <span
                            className="absolute bottom-1 h-1 w-1 rounded-full bg-indigo-600 dark:bg-indigo-400"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Footer */}
              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs dark:border-[#282E36]">
                <span className="font-mono-num text-slate-500 dark:text-slate-400">
                  {formatVietnamDate(weekDays[0])} – {formatVietnamDate(weekDays[6])}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setWeekOffset(0);
                    setSelectedDayKey(todayKey);
                    setWeekPickerOpen(false);
                  }}
                  className="rounded-xl bg-indigo-50 px-3 py-1 font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-900/50"
                >
                  Hôm nay
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {scheduleQuery.isError ? (
        <QueryError query={scheduleQuery} label="lịch học" />
      ) : scheduleQuery.isLoading ? (
        <Skeleton className="h-72 w-full rounded-xl" />
      ) : filteredEvents.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="h-7 w-7 text-[#64748B]" aria-hidden="true" />}
          title="Chưa có lịch học hoặc bài kiểm tra nào trong khoảng thời gian này"
          description="Chọn tuần khác hoặc bỏ bớt bộ lọc để xem thêm sự kiện."
          action={subjectId || classId || eventTypeFilter ? (
            <Button variant="secondary" onClick={() => {
              setSubjectId('');
              setClassId('');
              setEventTypeFilter('');
            }}>Xóa bộ lọc</Button>
          ) : (
            <Button variant="secondary" onClick={() => setWeekOffset(weekOffset ? 0 : 1)}>
              {weekOffset ? 'Về tuần này' : 'Xem tuần sau'}
            </Button>
          )}
        />
      ) : viewMode === 'week' ? (
        (() => {
          const dayModels = weekDays.map((day, idx) => {
            const key = vietnamDateKey(day);
            const isToday = key === todayKey;
            const dayEvents = [...(eventsByDay.get(key) ?? [])].sort(
              (a, b) => Date.parse(eventTime(a)) - Date.parse(eventTime(b)),
            );
            const bySession: Record<ScheduleSessionKey, StudentScheduleEventDto[]> = {
              MORNING: [],
              AFTERNOON: [],
              EVENING: [],
              UNKNOWN: [],
            };
            for (const ev of dayEvents) {
              bySession[getScheduleSession(eventTime(ev))].push(ev);
            }
            return { day, idx, key, isToday, bySession };
          });

          const hasUnknownTime = dayModels.some((d) => d.bySession.UNKNOWN.length > 0);

          const renderEventCard = (ev: StudentScheduleEventDto) => {
            const style = getEventCardStyle(ev);
            return (
              <div
                key={ev.id}
                className={`rounded-lg border p-2 text-xs space-y-1 shadow-2xs ${style.card}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <Badge tone={style.badgeTone}>
                    {formatScheduleEventTypeLabel(ev.eventType)}
                  </Badge>
                  <span className="font-mono-num text-[11px] text-[#475569]">
                    {formatTimeHm(eventTime(ev))}
                  </span>
                </div>
                <ScheduleKind ev={ev} />
                <p className="font-semibold text-[#0F172A] leading-snug">{ev.title}</p>
                <p className="text-[11px] text-[#475569]">
                  {ev.subjectName} • {ev.className}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5">
                  <Badge tone={getStatusBadgeTone(ev.status)}>
                    {ev.status === 'IN_PROGRESS' ? 'Đang làm dở' : formatStatusLabel(ev.status)}
                  </Badge>
                  <Link
                    to={ev.actionUrl}
                    className="font-semibold text-[#1D4ED8] hover:underline"
                  >
                    {getActionLabel(ev)}
                  </Link>
                </div>
              </div>
            );
          };

          return (
            <div className="overflow-x-auto rounded-2xl border border-[#E2E8F0] bg-white shadow-xs">
              <table className="w-full min-w-[920px] table-fixed border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]">
                    <th
                      scope="col"
                      className="w-24 border-r border-[#E2E8F0] px-2 py-3 text-center text-xs font-bold text-[#475569]"
                    >
                      Buổi
                    </th>
                    {dayModels.map(({ day, idx, key, isToday }) => (
                      <th
                        key={key}
                        scope="col"
                        className={`border-r border-[#E2E8F0] last:border-r-0 px-2 py-2.5 text-center ${
                          isToday ? 'bg-[#EFF6FF]' : ''
                        }`}
                      >
                        <div className={`text-xs font-bold ${isToday ? 'text-[#1D4ED8]' : 'text-[#0F172A]'}`}>
                          {WEEKDAY_NAMES[idx]}
                        </div>
                        <div
                          className={`mt-0.5 font-mono-num text-[11px] ${
                            isToday ? 'font-semibold text-[#1D4ED8]' : 'text-[#64748B]'
                          }`}
                        >
                          {formatDayShort(day)}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {hasUnknownTime && (
                    <tr className="border-b border-[#E2E8F0] align-top">
                      <th
                        scope="row"
                        className="border-r border-[#E2E8F0] bg-[#F8FAFC] px-2 py-3 text-center align-middle text-[11px] font-bold text-[#475569]"
                      >
                        Cả ngày
                      </th>
                      {dayModels.map(({ key, isToday, bySession }) => (
                        <td
                          key={`${key}-UNKNOWN`}
                          data-testid={`day-${key}-UNKNOWN`}
                          className={`border-r border-[#E2E8F0] last:border-r-0 p-2 align-top ${
                            isToday ? 'bg-[#EFF6FF]/25' : 'bg-white'
                          }`}
                        >
                          {bySession.UNKNOWN.length === 0 ? (
                            <span className="block py-2 text-center text-xs text-slate-300">—</span>
                          ) : (
                            <div className="space-y-2">{bySession.UNKNOWN.map(renderEventCard)}</div>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}

                  {SCHEDULE_SESSIONS.map((session, sIdx) => (
                    <tr
                      key={session.key}
                      className={`${sIdx < SCHEDULE_SESSIONS.length - 1 ? 'border-b border-[#E2E8F0]' : ''} align-top`}
                    >
                      <th
                        scope="row"
                        className={`border-r border-[#E2E8F0] px-2 py-4 text-center align-middle ${session.thClass}`}
                      >
                        <div className="text-xs font-bold">{session.label}</div>
                        <div className="mt-0.5 font-mono-num text-[10px] font-medium opacity-80">
                          {session.timeHint}
                        </div>
                      </th>
                      {dayModels.map(({ key, isToday, bySession }) => {
                        const cellEvents = bySession[session.key];
                        return (
                          <td
                            key={`${key}-${session.key}`}
                            data-testid={`day-${key}-${session.key}`}
                            className={`border-r border-[#E2E8F0] last:border-r-0 p-2 align-top ${
                              isToday ? 'bg-[#EFF6FF]/25' : 'bg-white'
                            }`}
                          >
                            {cellEvents.length === 0 ? (
                              <span
                                aria-label="Không có lịch"
                                className="block py-6 text-center text-xs text-slate-300"
                              >
                                —
                              </span>
                            ) : (
                              <div className="space-y-2">{cellEvents.map(renderEventCard)}</div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()
      ) : (
        <div className="space-y-6">
          {agendaBuckets.map((bucket) => (
            <section key={bucket.key} className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-[#0F172A]">{bucket.label}</h2>
                <span className="text-xs text-[#64748B]">{bucket.items.length} sự kiện</span>
              </div>

              {bucket.items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white px-4 py-5 text-xs text-[#64748B]">
                  Không có sự kiện nào trong nhóm {bucket.label.toLowerCase()}.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {bucket.items.map((ev) => {
                    const style = getEventCardStyle(ev);
                    const startDate = new Date(eventTime(ev));
                    return (
                      <div
                        key={ev.id}
                        className={`flex flex-col justify-between gap-3 rounded-xl border p-4 sm:flex-row sm:items-center ${style.card}`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={style.badgeTone}>
                              {formatScheduleEventTypeLabel(ev.eventType)}
                            </Badge>
                            <Badge tone={getStatusBadgeTone(ev.status)}>
                              {ev.status === 'IN_PROGRESS' ? 'Đang làm dở' : formatStatusLabel(ev.status)}
                            </Badge>
                            <span className="text-xs font-medium text-[#475569]">
                              {formatVietnamDate(startDate)} • {formatTimeHm(eventTime(ev))}
                            </span>
                            {ev.estimatedMinutes ? (
                              <span className="inline-flex items-center gap-1 text-xs text-[#475569]">
                                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                ~{ev.estimatedMinutes} phút
                              </span>
                            ) : null}
                          </div>
                          <ScheduleKind ev={ev} />
                          <h3 className="text-sm font-bold text-[#0F172A]">{ev.title}</h3>
                          <p className="text-xs text-[#475569]">
                            {ev.subjectName} • {ev.className}
                          </p>
                        </div>

                        <Link
                          to={ev.actionUrl}
                          className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg bg-[#1D4ED8] px-3.5 text-xs font-semibold text-white hover:bg-[#1E40AF]"
                        >
                          {getActionLabel(ev)}
                        </Link>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
