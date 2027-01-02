import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch, isApiError } from '../../lib/api-client';
import { useToastStore } from '../../stores/toastStore';
import type { ClassItemDto } from '../layout/AppShell';
import { ConfirmDialog } from '../ui/Modal';

export function ClassStatusDialog({ cls, onClose }: { cls: ClassItemDto; onClose: () => void }) {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const restore = cls.status === 'ARCHIVED';
  const label = restore ? 'Khôi phục' : 'Lưu trữ';
  const path = '/api/v1/classes/' + cls.id;
  const mutation = useMutation({
    mutationFn: () => restore
      ? apiFetch<ClassItemDto>(path + '/restore', { method: 'POST' })
      : apiFetch<ClassItemDto>(path, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'ARCHIVED', rowVersion: cls.rowVersion }),
        }),
    onSuccess: (saved) => {
      qc.setQueryData<ClassItemDto>(['class', cls.id], previous => previous && { ...previous, ...saved });
      void qc.invalidateQueries({ queryKey: ['class', cls.id] });
      void qc.invalidateQueries({ queryKey: ['classes'] });
      pushToast({ tone: 'success', title: restore ? 'Đã khôi phục lớp học' : 'Đã lưu trữ lớp học' });
      onClose();
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Thao tác chưa thành công',
        description: isApiError(err) ? err.message : 'Vui lòng thử lại.',
      });
    },
  });

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      danger={!restore}
      loading={mutation.isPending}
      title={label + ' lớp ' + cls.name + '?'}
      confirmLabel={label}
      description={restore
        ? 'Lớp sẽ hoạt động trở lại. Học sinh có thể dùng mã lớp để tham gia.'
        : 'Giáo viên và học sinh chỉ có thể xem dữ liệu. Mã tham gia lớp sẽ tạm ngừng hiệu lực.'}
      onConfirm={() => mutation.mutate()}
    />
  );
}
