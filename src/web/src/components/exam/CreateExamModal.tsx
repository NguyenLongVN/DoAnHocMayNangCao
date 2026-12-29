import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpenCheck, Plus } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Primitives';

export interface ExamClassOption {
  classId: string;
  className: string;
  subjectId?: string;
  subjectName?: string;
  status: string;
}

interface CreateExamModalProps {
  open: boolean;
  onClose: () => void;
  classes: ExamClassOption[];
  defaultClassId?: string;
}

export function CreateExamModal({
  open,
  onClose,
  classes,
  defaultClassId,
}: CreateExamModalProps) {
  const navigate = useNavigate();
  const activeClasses = useMemo(
    () => classes.filter((c) => c.status === 'ACTIVE'),
    [classes],
  );

  const [selectedClassId, setSelectedClassId] = useState('');

  useEffect(() => {
    if (!open) return;
    if (defaultClassId && activeClasses.some((c) => c.classId === defaultClassId)) {
      setSelectedClassId(defaultClassId);
    } else if (activeClasses.length > 0) {
      setSelectedClassId(activeClasses[0].classId);
    } else {
      setSelectedClassId('');
    }
  }, [open, defaultClassId, activeClasses]);

  const effectiveClass = activeClasses.find((c) => c.classId === selectedClassId) ?? activeClasses[0];

  const handleContinue = () => {
    if (!effectiveClass) return;
    onClose();
    navigate(`/classes/${effectiveClass.classId}/quizzes/new`);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tạo đề thi mới"
      maxWidth="max-w-md"
      footer={
        activeClasses.length > 0 ? (
          <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={onClose}>
              Hủy
            </Button>
            <Button
              variant="primary"
              disabled={!effectiveClass}
              onClick={handleContinue}
            >
              Tiếp tục soạn đề
            </Button>
          </div>
        ) : (
          <div className="flex w-full justify-end">
            <Button variant="ghost" onClick={onClose}>
              Đóng
            </Button>
          </div>
        )
      }
    >
      {activeClasses.length === 0 ? (
        <div className="space-y-4 rounded-2xl border border-amber-200/80 bg-amber-50/70 p-5 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
            <BookOpenCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-slate-900">
              Chưa có lớp học đang hoạt động
            </h3>
            <p className="text-sm text-slate-600">
              Vui lòng tạo ít nhất 1 lớp học đang hoạt động trước khi tạo đề thi hoặc bài kiểm tra.
            </p>
          </div>
          <div className="pt-1">
            <Button
              variant="primary"
              onClick={() => {
                onClose();
                navigate('/classes');
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Tạo lớp mới
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <label
                htmlFor="create-exam-class"
                className="text-sm font-semibold text-slate-900"
              >
                Chọn lớp áp dụng
              </label>
            </div>
            <select
              id="create-exam-class"
              aria-label="Chọn lớp áp dụng"
              value={effectiveClass?.classId ?? ''}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="h-10 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-800 transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            >
              {activeClasses.map((c) => (
                <option key={c.classId} value={c.classId}>
                  {c.className}
                  {c.subjectName ? ` — ${c.subjectName}` : ''}
                </option>
              ))}
            </select>
          </div>

        </div>
      )}
    </Modal>
  );
}
