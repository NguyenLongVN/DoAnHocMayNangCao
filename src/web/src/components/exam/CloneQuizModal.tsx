import { teacherName } from '../class/ManagementClasses';
import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Copy } from 'lucide-react';
import { apiFetch, isApiError } from '../../lib/api-client';
import { useAuthStore } from '../../stores/authStore';
import { useToastStore } from '../../stores/toastStore';
import { Button, EmptyState, Input, Skeleton } from '../ui/Primitives';
import { Modal } from '../ui/Modal';
import { QueryError } from '../ui/QueryError';

interface ClassOptionDto {
  id: string;
  subjectId: string;
  subjectName?: string | null;
  ownerTeacherId?: string;
  name: string;
  status: string;
  membershipStatus?: string;
}

interface CloneQuizToClassResponse {
  id: string;
  classId: string;
  title: string;
  status: string;
  clonedQuestionCount: number;
}

interface CloneQuizModalProps {
  open: boolean;
  quiz: { id: string; classId: string; title: string } | null;
  sourceSubjectId?: string;
  onClose: () => void;
}

export function CloneQuizModal({ open, quiz, sourceSubjectId, onClose }: CloneQuizModalProps) {
  const user = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();
  const navigate = useNavigate();

  const [targetClassId, setTargetClassId] = useState('');
  const [title, setTitle] = useState('');

  const isAdmin = user?.sysRole === 'ADMIN';
  const classesQuery = useQuery({
    queryKey: ['classes', isAdmin ? 'admin-all' : 'mine'],
    queryFn: () =>
      apiFetch<ClassOptionDto[]>('/api/v1/classes'),
    enabled: open && Boolean(quiz),
  });

  const resolvedSubjectId = useMemo(() => {
    if (sourceSubjectId) return sourceSubjectId;
    if (!quiz) return '';
    return (classesQuery.data ?? []).find((c) => c.id === quiz.classId)?.subjectId ?? '';
  }, [sourceSubjectId, quiz, classesQuery.data]);

  const eligibleTargetClasses = useMemo(
    () =>
      (classesQuery.data ?? []).filter(
        (c) =>
          c.status === 'ACTIVE' &&
          (isAdmin || c.membershipStatus !== 'PENDING') &&
          (isAdmin || !c.ownerTeacherId || c.ownerTeacherId === user?.id) &&
          Boolean(resolvedSubjectId) && c.subjectId === resolvedSubjectId,
      ),
    [classesQuery.data, isAdmin, user?.id, resolvedSubjectId],
  );

  const effectiveTargetClassId = useMemo(() => {
    if (targetClassId && eligibleTargetClasses.some((c) => c.id === targetClassId)) {
      return targetClassId;
    }
    const otherClass = eligibleTargetClasses.find((c) => c.id !== quiz?.classId);
    return otherClass?.id ?? eligibleTargetClasses[0]?.id ?? '';
  }, [targetClassId, eligibleTargetClasses, quiz?.classId]);

  useEffect(() => {
    if (open && quiz) {
      setTitle(`${quiz.title} (Bản sao)`);
      setTargetClassId('');
    }
  }, [open, quiz]);

  const cloneMut = useMutation({
    mutationFn: () => {
      if (!quiz) throw new Error('Không xác định được đề thi nguồn.');
      return apiFetch<CloneQuizToClassResponse>(`/api/v1/quizzes/${quiz.id}/clone-to-class`, {
        method: 'POST',
        body: JSON.stringify({
          targetClassId: effectiveTargetClassId,
          title: title.trim() || `${quiz.title} (Bản sao)`,
        }),
      });
    },
    onSuccess: (res) => {
      const targetName =
        eligibleTargetClasses.find((c) => c.id === res.classId)?.name ?? 'lớp đích';
      pushToast({
        tone: 'success',
        title: `Đã nhân bản đề thi sang ${targetName}`,
        description: `Bản nháp mới gồm ${res.clonedQuestionCount} câu hỏi độc lập.`,
      });
      void qc.invalidateQueries({ queryKey: ['quizzes'] });
      void qc.invalidateQueries({ queryKey: ['teacher-exams'] });
      void qc.invalidateQueries({ queryKey: ['questions', 'class', res.classId] });
      onClose();
      navigate(`/quizzes/${res.id}/manage?classId=${encodeURIComponent(res.classId)}`);
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Không thể nhân bản đề thi',
        description: isApiError(err) ? err.message : 'Vui lòng thử lại sau.',
      });
    },
  });

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!cloneMut.isPending) onClose();
      }}
      title="Nhân bản đề thi sang lớp khác"
      maxWidth="max-w-lg"
      footer={
        <>
          <Button variant="secondary" disabled={cloneMut.isPending} onClick={onClose}>
            Hủy
          </Button>
          <Button
            variant="primary"
            disabled={!effectiveTargetClassId || !title.trim() || cloneMut.isPending}
            loading={cloneMut.isPending}
            onClick={() => cloneMut.mutate()}
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
            Nhân bản đề thi
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {classesQuery.isLoading ? (
          <Skeleton className="h-28 w-full" />
        ) : classesQuery.isError ? (
          <QueryError query={classesQuery} label="danh sách lớp" />
        ) : eligibleTargetClasses.length === 0 ? (
          <EmptyState
            title="Chưa có lớp học hoạt động"
            description="Bạn chưa có lớp học đang hoạt động cùng môn để nhân bản đề thi."
          />
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="clone-quiz-target-class" className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Lớp đích (cùng môn học)
              </label>
              <select
                id="clone-quiz-target-class"
                aria-label="Lớp đích"
                value={effectiveTargetClassId}
                onChange={(e) => setTargetClassId(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#131A24] dark:text-slate-100"
              >
                {eligibleTargetClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}{isAdmin && ' — ' + teacherName(c)}
                    {c.id === quiz?.classId ? ' (Cùng lớp hiện tại)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <Input
              label="Tên đề thi mới"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Nhập tên đề thi bản sao…"
              required
            />

            <p className="rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              Đề thi nhân bản sẽ được tạo ở trạng thái <strong>Nháp</strong>; các câu hỏi được sao chép độc lập sang lớp đích và bạn cần cấu hình lại thời gian mở/mật khẩu.
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
