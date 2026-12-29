import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../lib/api-client';
import { formatVietnamDateTime } from '../../lib/vietnamTime';
import { Skeleton } from '../ui/Primitives';

export function ClassBrief({ classId }: { classId: string }) {
  const url = '/classes/' + classId;
  const root = '/api/v1' + url;
  const overview = useQuery({
    queryKey: ['dashboard-overview', classId, ''],
    queryFn: () => apiFetch<{ pendingManualGrading: number }>(root + '/dashboard/overview'),
  });
  const risk = useQuery({
    queryKey: ['dashboard-at-risk', classId],
    queryFn: () => apiFetch<{ student_id: string; full_name: string; gap_count: number }[]>(root + '/dashboard/at-risk-students'),
  });
  const paths = useQuery({
    queryKey: ['class-learning-paths', classId],
    queryFn: () => apiFetch<{ status: string }[]>(root + '/learning-paths'),
  });
  const members = useQuery({
    queryKey: ['members', classId],
    queryFn: () => apiFetch<{ status: string }[]>(root + '/members'),
  });
  const quizzes = useQuery({
    queryKey: ['quizzes', classId],
    queryFn: () => apiFetch<{ status: string; title: string; closeAt?: string }[]>(root + '/quizzes'),
  });
  const queries = [overview, risk, paths, members, quizzes];
  const pending = members.data?.filter(m => m.status === 'PENDING').length;
  const drafts = paths.data?.filter(p => p.status === 'DRAFT').length;
  const grading = overview.data?.pendingManualGrading;
  const closing = quizzes.data?.filter(q => q.status === 'PUBLISHED' && q.closeAt && Date.parse(q.closeAt) > Date.now())
    .sort((a, b) => Date.parse(a.closeAt!) - Date.parse(b.closeAt!))[0];
  const students = risk.data ?? [];
  const failed = queries.filter(q => q.isError);

  return (
    <aside className="class-brief" aria-label="Việc của giáo viên">
      <h2 className="lesson-section">Việc cần xem</h2>
      {queries.some(q => q.isLoading) ? <Skeleton className="h-20" /> : <>
        {!!grading && <Link to={url + '?tab=quizzes'}>{grading} lượt thi chờ chấm tự luận</Link>}
        {!!pending && <Link to={url + '?tab=members'}>{pending} yêu cầu vào lớp</Link>}
        {!!drafts && <Link to={url + '/learning-paths'}>{drafts} lộ trình chờ duyệt</Link>}
        {closing && <Link to={url + '?tab=quizzes'}>
          <span className="lesson-caption">Đóng lúc {formatVietnamDateTime(closing.closeAt)}</span>
          {closing.title}
        </Link>}
        {!failed.length && !grading && !pending && !drafts && !closing &&
          <p className="lesson-caption">Chưa có lượt thi chờ chấm, yêu cầu duyệt hay đề sắp đóng.</p>}
        {students.length > 0 && <section>
          <h3 className="font-semibold">Học sinh cần hỗ trợ</h3>
          <ul>{students.slice(0, 3).map(student => <li key={student.student_id}>
            {student.full_name}
            {student.gap_count > 0 && <span className="lesson-caption">{student.gap_count} chủ đề cần củng cố</span>}
          </li>)}</ul>
        </section>}
        {failed.length > 0 && <p className="lesson-caption">Một số dữ liệu chưa tải được. <button className="lesson-link" onClick={() => failed.forEach(q => void q.refetch())}>Thử lại</button></p>}
        <Link className="lesson-link" to={url + '/dashboard'}>Xem phân tích lớp →</Link>
      </>}
    </aside>
  );
}
