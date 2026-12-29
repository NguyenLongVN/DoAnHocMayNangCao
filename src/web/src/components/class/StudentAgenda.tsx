import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { apiFetch } from '../../lib/api-client';
import { formatVietnamDate, formatVietnamTime, vietnamDateKey } from '../../lib/vietnamTime';
import type { StudentScheduleEventDto, StudentScheduleResponseDto } from '../../pages/StudentSchedulePage';
import type { StudentLearningPathsOverviewDto } from '../../pages/StudentLearningPathsHubPage';
import { Skeleton } from '../ui/Primitives';
import { QueryError } from '../ui/QueryError';

const day = 86400000;
const deadline = (e: StudentScheduleEventDto) => e.dueAt || e.endAt || e.startAt;
const required = (e: StudentScheduleEventDto) => e.eventType === 'ASSIGNMENT_DUE' || e.eventType === 'QUIZ_WINDOW';
const days = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

export function StudentAgenda() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const today = vietnamDateKey(new Date(now));
  const monday = Date.parse(today + 'T00:00:00+07:00') - ((new Date(today).getUTCDay() + 6) % 7) * day;
  const from = new Date(monday).toISOString();
  const params = new URLSearchParams({ from, to: new Date(monday + 14 * day).toISOString() });
  const schedule = useQuery({
    queryKey: ['student-schedule', from, '', ''],
    queryFn: () => apiFetch<StudentScheduleResponseDto>('/api/v1/student/schedule?' + params),
  });
  const hub = useQuery({
    queryKey: ['student-hub-overview', '', '', ''],
    queryFn: () => apiFetch<StudentLearningPathsOverviewDto>('/api/v1/student/learning-paths/overview'),
  });
  const events = schedule.data?.events ?? [];
  const upcoming = events.filter(e => !['COMPLETED', 'OVERDUE', 'DONE', 'SKIPPED'].includes(e.status)
    && Date.parse(deadline(e)) >= now).sort((a, b) => Date.parse(deadline(a)) - Date.parse(deadline(b)));
  const next = upcoming.find(required) ?? upcoming[0];
  const review = hub.data?.priorityQueue?.find(i => !['DONE', 'COMPLETED', 'SKIPPED'].includes(i.status));
  if (schedule.isLoading) return <Skeleton className="h-52 w-full" />;
  if (schedule.isError) return <QueryError query={schedule} label="lịch học" />;
  const quiz = next?.eventType === 'QUIZ_WINDOW';
  const when = next && deadline(next);
  const closest = when && vietnamDateKey(when);
  const date = closest === today ? 'Hôm nay' : closest === vietnamDateKey(new Date(now + day)) ? 'Ngày mai' : formatVietnamDate(when);
  return (
    <section className="lesson-agenda" aria-label="Việc học sắp tới">
      <div className="lesson-next">
        <p className="lesson-kicker">{next && required(next) ? 'Hạn gần nhất' : next || review ? 'Ôn tập tiếp' : 'Lịch học'}</p>
        <h2>{next?.title ?? review?.topicName ?? 'Chưa có bài sắp đến hạn'}</h2>
        <p className="lesson-caption">{next?.className ?? review?.className ?? 'Bạn có thể xem lại học liệu trong từng lớp.'}</p>
        {next && when ? (
          <div className="lesson-next-actions">
            <time dateTime={when} className={Date.parse(when) - now <= day ? 'lesson-soon' : ''}>
              {date} · {formatVietnamTime(when)}
            </time>
            <Link className="lesson-primary" to={next.actionUrl}>
              {quiz ? 'Xem bài kiểm tra' : required(next) ? 'Mở bài tập' : 'Xem lịch ôn'} <ArrowRight size={16} />
            </Link>
          </div>
        ) : review && <Link className="lesson-primary mt-4" to="/my-learning-paths">Mở lộ trình <ArrowRight size={16}/></Link>}
      </div>
      <div className="lesson-week">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Tuần này</h3>
          <Link className="lesson-link" to="/my-schedule">Xem lịch <ArrowRight size={15}/></Link>
        </div>
        <ol className="grid grid-cols-7 gap-1">
          {days.map((label, i) => {
            const d = new Date(monday + i * day);
            const key = vietnamDateKey(d);
            const tasks = upcoming.filter(e => vietnamDateKey(deadline(e)) === key);
            return <li key={key} aria-current={key === today ? 'date' : undefined} title={tasks.map(e => e.title).join(', ')}>
              {label}<time dateTime={key}>{formatVietnamDate(d).slice(0, 2)}</time>
              {tasks.length > 0 && <span className="lesson-day-marker"><span className="sr-only">{tasks.length} việc</span></span>}
            </li>;
          })}
        </ol>
        {next && review ? <Link className="lesson-link" to="/my-learning-paths">Ôn tiếp · {review.topicName}</Link>
          : <p className="lesson-caption mt-3">Hôm nay · {formatVietnamDate(new Date(now))}</p>}
      </div>
    </section>
  );
}
