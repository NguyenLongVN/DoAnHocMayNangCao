import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ClassItemDto } from '../layout/AppShell';

type Option = {
  id: string;
  name: string;
  status?: string;
  ownerTeacherId?: string;
  ownerTeacherName?: string | null;
  ownerTeacherEmail?: string | null;
};

export function managementClasses(classes: ClassItemDto[], admin: boolean, userId?: string) {
  if (!admin) return classes.filter(c => c.status === 'ACTIVE' && c.membershipStatus !== 'PENDING'
    && (!c.ownerTeacherId || c.ownerTeacherId === userId));
  return [...classes.filter(c => c.ownerTeacherId === userId), ...classes.filter(c => c.ownerTeacherId !== userId)];
}

export function useSelectedClass(classes: ClassItemDto[], enabled: boolean) {
  const [params, setParams] = useSearchParams();
  const requested = params.get('classId');
  const selected = classes.find(c => c.id === requested) ?? classes[0];
  useEffect(() => {
    if (!enabled || !selected || requested === selected.id) return;
    const next = new URLSearchParams(params);
    next.set('classId', selected.id);
    setParams(next, { replace: true });
  }, [enabled, params, requested, selected, setParams]);
  return selected;
}

export function teacherName(cls: Option) {
  return cls.ownerTeacherName || cls.ownerTeacherEmail || 'Chưa rõ giáo viên';
}

export function ClassOptions({ classes, admin, userId }: { classes: Option[]; admin: boolean; userId?: string }) {
  const option = (cls: Option) => (
    <option key={cls.id} value={cls.id}>
      {cls.name}{admin && cls.ownerTeacherId !== userId && ' — ' + teacherName(cls)}
      {cls.status === 'ARCHIVED' && ' (Đã lưu trữ)'}
    </option>
  );
  if (!classes.length) return <option value="">Chưa có lớp học</option>;
  if (!admin) return <>{classes.map(option)}</>;
  return (
    <>
      <optgroup label="Lớp tôi dạy">{classes.filter(c => c.ownerTeacherId === userId).map(option)}</optgroup>
      <optgroup label="Các lớp khác trong hệ thống">{classes.filter(c => c.ownerTeacherId !== userId).map(option)}</optgroup>
    </>
  );
}

export function OwnerBadge({ cls }: { cls: Option }) {
  return <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">GV phụ trách: {teacherName(cls)}</span>;
}

export function ArchivedClassNotice() {
  return <p role="status" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">Lớp đang được lưu trữ. Khôi phục lớp tại trang Tất cả lớp học để tiếp tục chỉnh sửa.</p>;
}
