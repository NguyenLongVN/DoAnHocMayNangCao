import { formatVietnamDate, formatVietnamTime as formatTimeHm, vietnamDateKey } from '../lib/vietnamTime';
import { QueryError } from '../components/ui/QueryError';
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarDays,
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
  const [subjectId, setSubjectId] = useState('');
  const [classId, setClassId] = useState('');
  const [eventTypeFilter, setEventTypeFilter] = useState('');

  const [knownSubjects, setKnownSubjects] = useState<Array<{ subjectId: string; subjectName: string }>>([]);
  const [knownClasses, setKnownClasses] = useState<Array<{ classId: string; className: string; subjectId: string }>>([]);

  const weekStart = useMemo(() => {
    const baseMonday = startOfMonday(new Date());
    return addDays(baseMonday, weekOffset * 7);
  }, [weekOffset]);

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
        <span className="text-sm font-semibold text-[#0F172A]">
          Tuần {formatDayShort(weekDays[0])} – {formatDayShort(weekDays[6])}
        </span>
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
        <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-7">
          {weekDays.map((day, idx) => {
            const key = vietnamDateKey(day);
            const isToday = key === todayKey;
            const dayEvents = eventsByDay.get(key) ?? [];

            return (
              <div
                key={key}
                className={`flex min-w-0 xl:min-h-[220px] flex-col rounded-xl border p-3 xl:p-2 break-words ${
                  isToday ? 'border-[#1D4ED8] bg-[#EFF6FF]/40' : 'border-[#E2E8F0] bg-white'
                }`}
              >
                <div className="mb-2.5 flex items-center justify-between border-b border-[#E2E8F0] pb-2">
                  <span className={`text-xs font-bold ${isToday ? 'text-[#1D4ED8]' : 'text-[#0F172A]'}`}>
                    {WEEKDAY_NAMES[idx]}
                  </span>
                  <span className="font-mono-num text-xs text-[#64748B]">
                    {formatDayShort(day)}
                  </span>
                </div>

                {dayEvents.length === 0 ? (
                  <p className="text-xs text-slate-500">Không có lịch</p>
                ) : (
                  <div className="space-y-2">
                    {dayEvents.map((ev) => {
                      const style = getEventCardStyle(ev);
                      return (
                        <div
                          key={ev.id}
                          className={`rounded-lg border p-3 xl:p-2 text-xs space-y-1.5 ${style.card}`}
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
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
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
