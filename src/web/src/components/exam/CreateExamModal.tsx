import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpenCheck, CheckCircle2, FileText, Plus, ShieldCheck } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Primitives';

export interface ExamClassOption {
  classId: string;
  className: string;
  subjectId?: string;
  subjectName?: string;
  status: string;
}

export type ExamFormatChoice = 'PROCTORED' | 'EXAM_ASSIGNMENT';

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
  const [selectedKind, setSelectedKind] = useState<ExamFormatChoice>('PROCTORED');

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
    if (selectedKind === 'PROCTORED') {
      const subjectQuery = effectiveClass.subjectId
        ? `?subjectId=${encodeURIComponent(effectiveClass.subjectId)}`
        : '';
      navigate(`/classes/${effectiveClass.classId}/quizzes/new${subjectQuery}`);
      return;
    }
    navigate(`/classes/${effectiveClass.classId}/exams/new`);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tạo đề thi mới"
      maxWidth="max-w-2xl"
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
          {/* Bước 1: Chọn lớp áp dụng */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 font-mono-num text-xs font-bold text-white">
                1
              </span>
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

          {/* Bước 2: Chọn hình thức đề kiểm tra */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 font-mono-num text-xs font-bold text-white">
                2
              </span>
              <span className="text-sm font-semibold text-slate-900">
                Chọn hình thức đề kiểm tra
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Hình thức đề kiểm tra">
              <button
                type="button"
                role="radio"
                aria-checked={selectedKind === 'PROCTORED'}
                onClick={() => setSelectedKind('PROCTORED')}
                className={`flex min-w-0 flex-col justify-between gap-3 rounded-2xl border p-4 text-left transition-all ${
                  selectedKind === 'PROCTORED'
                    ? 'border-indigo-500 bg-indigo-50/75 ring-2 ring-indigo-500/20 shadow-xs'
                    : 'border-slate-200 bg-white hover:border-indigo-200 hover:bg-slate-50/60'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        selectedKind === 'PROCTORED'
                          ? 'bg-indigo-600 text-white'
                          : 'bg-indigo-50 text-indigo-600'
                      }`}
                    >
                      <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                    </span>
                    {selectedKind === 'PROCTORED' && (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-indigo-600" aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Thi có giám sát (Chống gian lận &amp; AI)
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Có đếm ngược thời gian, khóa toàn màn hình, ma trận ngẫu nhiên, đảo câu/đáp án, nhập Word/PDF và phân tích năng lực AI.
                    </p>
                  </div>
                </div>
                <span className="inline-flex w-fit rounded-full border border-indigo-200/80 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                  Khuyên dùng cho kiểm tra 15p / Giữa kỳ / Cuối kỳ
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={selectedKind === 'EXAM_ASSIGNMENT'}
                onClick={() => setSelectedKind('EXAM_ASSIGNMENT')}
                className={`flex min-w-0 flex-col justify-between gap-3 rounded-2xl border p-4 text-left transition-all ${
                  selectedKind === 'EXAM_ASSIGNMENT'
                    ? 'border-indigo-500 bg-indigo-50/75 ring-2 ring-indigo-500/20 shadow-xs'
                    : 'border-slate-200 bg-white hover:border-indigo-200 hover:bg-slate-50/60'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        selectedKind === 'EXAM_ASSIGNMENT'
                          ? 'bg-sky-600 text-white'
                          : 'bg-sky-50 text-sky-600'
                      }`}
                    >
                      <FileText className="h-5 w-5" aria-hidden="true" />
                    </span>
                    {selectedKind === 'EXAM_ASSIGNMENT' && (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-indigo-600" aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Kiểm tra tổng hợp (Linh hoạt)
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Đa dạng câu hỏi (trắc nghiệm, ghép nối, điền khuyết, sắp xếp), tự luận dài, hình ảnh, nộp tệp bài làm và chấm từng câu.
                    </p>
                  </div>
                </div>
                <span className="inline-flex w-fit rounded-full border border-sky-200/80 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-sky-700">
                  Phù hợp bài kiểm tra thực hành / Tự luận
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
