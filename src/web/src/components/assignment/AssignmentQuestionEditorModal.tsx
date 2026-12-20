import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button, Input, Textarea } from '../ui/Primitives';
import { Modal } from '../ui/Modal';
import { RichContentEditor } from './RichContentEditor';
import { hasRichContent } from '../../lib/richContent';
import type {
  AcceptedAnswersConfig,
  AssignmentQuestionDto,
  AssignmentQuestionOptionDto,
  AssignmentQuestionType,
} from '../../types/assignment';

interface TopicOption {
  id: string;
  name: string;
}

interface Props {
  open: boolean;
  classId: string;
  initial: AssignmentQuestionDto | null;
  topics: TopicOption[];
  defaultTopicId?: string;
  onClose: () => void;
  onSave: (question: AssignmentQuestionDto) => void;
}

const DEFAULT_OPTIONS: AssignmentQuestionOptionDto[] = [
  { id: 'opt-1', label: 'A', content: '', isCorrect: true, position: 1 },
  { id: 'opt-2', label: 'B', content: '', isCorrect: false, position: 2 },
  { id: 'opt-3', label: 'C', content: '', isCorrect: false, position: 3 },
  { id: 'opt-4', label: 'D', content: '', isCorrect: false, position: 4 },
];

const TRUE_FALSE_OPTIONS: AssignmentQuestionOptionDto[] = [
  { id: 'tf-true', label: 'A', content: 'Đúng', isCorrect: true, position: 1 },
  { id: 'tf-false', label: 'B', content: 'Sai', isCorrect: false, position: 2 },
];

export function AssignmentQuestionEditorModal({
  open,
  classId,
  initial,
  topics,
  defaultTopicId,
  onClose,
  onSave,
}: Props) {
  const [questionType, setQuestionType] = useState<AssignmentQuestionType>('SINGLE');
  const [content, setContent] = useState('');
  const [topicId, setTopicId] = useState('');
  const [maxPoints, setMaxPoints] = useState<number>(1);
  const [options, setOptions] = useState<AssignmentQuestionOptionDto[]>(DEFAULT_OPTIONS);
  const [acceptedText, setAcceptedText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [trimWhitespace, setTrimWhitespace] = useState(true);
  const [rubricText, setRubricText] = useState('');
  const [explanation, setExplanation] = useState('');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErr(null);
    if (initial) {
      setQuestionType(initial.questionType);
      setContent(initial.content);
      setTopicId(initial.topicId ?? defaultTopicId ?? '');
      setMaxPoints(initial.maxPoints || 1);
      setOptions(
        initial.options && initial.options.length > 0
          ? initial.options.map((o, idx) => ({
              id: o.id ?? `opt-${idx + 1}`,
              label: o.label || String.fromCharCode(65 + idx),
              content: o.content,
              isCorrect: Boolean(o.isCorrect),
              position: o.position || idx + 1,
            }))
          : initial.questionType === 'TRUE_FALSE'
            ? TRUE_FALSE_OPTIONS
            : DEFAULT_OPTIONS,
      );
      if (Array.isArray(initial.acceptedAnswers)) {
        setAcceptedText(initial.acceptedAnswers.join('; '));
        setCaseSensitive(false);
        setTrimWhitespace(true);
      } else if (initial.acceptedAnswers && typeof initial.acceptedAnswers === 'object') {
        const cfg = initial.acceptedAnswers as AcceptedAnswersConfig;
        setAcceptedText((cfg.answers ?? []).join('; '));
        setCaseSensitive(Boolean(cfg.caseSensitive));
        setTrimWhitespace(cfg.trimWhitespace !== false);
      } else {
        setAcceptedText('');
      }
      setRubricText(initial.gradingRubric?.criteria ?? '');
      setExplanation(initial.explanation ?? '');
    } else {
      setQuestionType('SINGLE');
      setContent('');
      setTopicId(defaultTopicId ?? '');
      setMaxPoints(1);
      setOptions(DEFAULT_OPTIONS.map((o) => ({ ...o, id: crypto.randomUUID() })));
      setAcceptedText('');
      setCaseSensitive(false);
      setTrimWhitespace(true);
      setRubricText('');
      setExplanation('');
    }
  }, [open, initial, defaultTopicId]);

  const handleTypeChange = (nextType: AssignmentQuestionType) => {
    setQuestionType(nextType);
    if (nextType === 'TRUE_FALSE') {
      setOptions([
        { id: crypto.randomUUID(), label: 'A', content: 'Đúng', isCorrect: true, position: 1 },
        { id: crypto.randomUUID(), label: 'B', content: 'Sai', isCorrect: false, position: 2 },
      ]);
    } else if ((nextType === 'SINGLE' || nextType === 'MULTI') && options.length < 2) {
      setOptions(DEFAULT_OPTIONS.map((o) => ({ ...o, id: crypto.randomUUID() })));
    }
  };

  const handleSave = () => {
    if (!hasRichContent(content)) {
      setErr('Vui lòng nhập nội dung câu hỏi hoặc chèn ít nhất 1 hình ảnh.');
      return;
    }
    if (!Number.isFinite(maxPoints) || maxPoints <= 0) {
      setErr('Điểm câu hỏi phải lớn hơn 0.');
      return;
    }

    let finalOptions: AssignmentQuestionOptionDto[] | undefined;
    if (questionType === 'SINGLE' || questionType === 'MULTI' || questionType === 'TRUE_FALSE') {
      const cleaned = options
        .map((o, idx) => ({
          ...o,
          id: o.id || crypto.randomUUID(),
          label: String.fromCharCode(65 + idx),
          content: o.content.trim(),
          position: idx + 1,
          images: o.images ?? [],
        }))
        .filter((o) => o.content.length > 0 || (o.images && o.images.length > 0));

      if (cleaned.length < 2) {
        setErr('Cần ít nhất 2 lựa chọn có nội dung.');
        return;
      }
      const correctCount = cleaned.filter((o) => o.isCorrect).length;
      if (correctCount === 0) {
        setErr('Vui lòng chọn ít nhất 1 đáp án đúng.');
        return;
      }
      if ((questionType === 'SINGLE' || questionType === 'TRUE_FALSE') && correctCount !== 1) {
        setErr('Dạng câu hỏi này chỉ được chọn đúng 1 đáp án đúng.');
        return;
      }
      finalOptions = cleaned;
    }

    let acceptedAnswers: AcceptedAnswersConfig | null = null;
    if (questionType === 'SHORT') {
      const answers = acceptedText
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      if (answers.length === 0) {
        setErr('Vui lòng nhập ít nhất 1 đáp án chấp nhận (ngăn cách bởi dấu ;).');
        return;
      }
      acceptedAnswers = { answers, caseSensitive, trimWhitespace };
    }

    onSave({
      id: initial?.id,
      sourceQuestionId: initial?.sourceQuestionId ?? null,
      topicId: topicId || null,
      position: initial?.position ?? 1,
      questionType,
      content: content.trim(),
      maxPoints: Math.round(maxPoints * 100) / 100,
      options: finalOptions,
      acceptedAnswers,
      gradingRubric:
        (questionType === 'ESSAY' || questionType === 'FILE') && rubricText.trim()
          ? { criteria: rubricText.trim() }
          : null,
      explanation: explanation.trim() || null,
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? 'Chỉnh sửa câu hỏi' : 'Tạo câu hỏi mới'}
      maxWidth="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Hủy
          </Button>
          <Button onClick={handleSave}>Lưu câu hỏi</Button>
        </>
      }
    >
      <div className="space-y-4">
        {err && (
          <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">
            {err}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="aq-type" className="text-sm font-medium text-[#0F172A]">
              Loại câu hỏi
            </label>
            <select
              id="aq-type"
              value={questionType}
              onChange={(e) => handleTypeChange(e.target.value as AssignmentQuestionType)}
              className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm"
            >
              <option value="SINGLE">Trắc nghiệm 1 đáp án</option>
              <option value="MULTI">Trắc nghiệm nhiều đáp án</option>
              <option value="TRUE_FALSE">Đúng / Sai</option>
              <option value="SHORT">Trả lời ngắn</option>
              <option value="ESSAY">Tự luận</option>
              <option value="FILE">Nộp tệp</option>
            </select>
          </div>

          <Input
            label="Điểm số"
            type="number"
            step="0.25"
            min="0.25"
            value={maxPoints}
            onChange={(e) => setMaxPoints(Number(e.target.value))}
          />

          <div className="flex flex-col gap-1.5">
            <label htmlFor="aq-topic" className="text-sm font-medium text-[#0F172A]">
              Chủ đề liên quan
            </label>
            <select
              id="aq-topic"
              value={topicId}
              onChange={(e) => setTopicId(e.target.value)}
              className="h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm"
            >
              <option value="">Theo chủ đề bài tập</option>
              {topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <RichContentEditor
          label="Nội dung câu hỏi (hỗ trợ văn bản, công thức toán $...$, nhiều hình ảnh)"
          classId={classId}
          value={content}
          onChange={setContent}
          rows={3}
        />

        {(questionType === 'SINGLE' || questionType === 'MULTI' || questionType === 'TRUE_FALSE') && (
          <div className="space-y-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#0F172A]">
                Các lựa chọn ({questionType === 'MULTI' ? 'chọn nhiều đáp án đúng' : 'chọn 1 đáp án đúng'})
              </span>
              {questionType !== 'TRUE_FALSE' && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setOptions((prev) => [
                      ...prev,
                      {
                        id: crypto.randomUUID(),
                        label: String.fromCharCode(65 + prev.length),
                        content: '',
                        isCorrect: false,
                        position: prev.length + 1,
                      },
                    ])
                  }
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Thêm đáp án
                </Button>
              )}
            </div>

            {options.map((opt, idx) => (
              <div key={opt.id ?? idx} className="space-y-2 rounded-lg border border-[#E2E8F0] bg-white p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
                    <input
                      type={questionType === 'MULTI' ? 'checkbox' : 'radio'}
                      name="aq-correct-opt"
                      checked={Boolean(opt.isCorrect)}
                      aria-label={`Đáp án ${String.fromCharCode(65 + idx)} đúng`}
                      onChange={(e) => {
                        if (questionType === 'MULTI') {
                          setOptions((prev) =>
                            prev.map((o, i) => (i === idx ? { ...o, isCorrect: e.target.checked } : o)),
                          );
                        } else {
                          setOptions((prev) =>
                            prev.map((o, i) => ({ ...o, isCorrect: i === idx })),
                          );
                        }
                      }}
                      className="h-4 w-4 accent-[#1D4ED8]"
                    />
                    <span>Phương án {String.fromCharCode(65 + idx)}</span>
                  </label>
                  {questionType !== 'TRUE_FALSE' && options.length > 2 && (
                    <button
                      type="button"
                      aria-label="Xóa lựa chọn"
                      onClick={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded p-1 text-[#B91C1C] hover:bg-[#FEF2F2]"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {questionType === 'TRUE_FALSE' ? (
                  <input
                    type="text"
                    value={opt.content}
                    disabled
                    className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-[#F1F5F9] px-3 text-sm"
                  />
                ) : (
                  <RichContentEditor
                    label={`Nội dung / Hình ảnh phương án ${String.fromCharCode(65 + idx)}`}
                    classId={classId}
                    value={opt.content}
                    onChange={(nextText) =>
                      setOptions((prev) =>
                        prev.map((o, i) => (i === idx ? { ...o, content: nextText } : o)),
                      )
                    }
                    separateImages={opt.images ?? []}
                    onSeparateImagesChange={(nextImgs) =>
                      setOptions((prev) =>
                        prev.map((o, i) => (i === idx ? { ...o, images: nextImgs } : o)),
                      )
                    }
                    rows={2}
                    compact
                    placeholder={`Nhập nội dung hoặc chèn ảnh cho phương án ${String.fromCharCode(65 + idx)}…`}
                  />
                )}
              </div>
            ))}
          </div>
        )}

        {questionType === 'SHORT' && (
          <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <Input
              label="Đáp án đúng chấp nhận (ngăn cách bằng dấu ;)"
              value={acceptedText}
              onChange={(e) => setAcceptedText(e.target.value)}
              placeholder="Ví dụ: Hà Nội; Ha Noi"
            />
            <div className="flex flex-wrap gap-4 text-xs text-[#334155]">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={trimWhitespace}
                  onChange={(e) => setTrimWhitespace(e.target.checked)}
                />
                Bỏ qua khoảng trắng đầu/cuối
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={caseSensitive}
                  onChange={(e) => setCaseSensitive(e.target.checked)}
                />
                Phân biệt chữ hoa / chữ thường
              </label>
            </div>
          </div>
        )}

        {(questionType === 'ESSAY' || questionType === 'FILE') && (
          <Textarea
            label="Hướng dẫn / Tiêu chí chấm điểm (Rubric)"
            rows={2}
            value={rubricText}
            onChange={(e) => setRubricText(e.target.value)}
            placeholder="Ví dụ: Trình bày đủ 3 ý chính (0.5đ/ý), kết luận rõ ràng (0.5đ)…"
          />
        )}

        <RichContentEditor
          label="Giải thích đáp án (tùy chọn — hỗ trợ văn bản, công thức, hình minh họa)"
          classId={classId}
          value={explanation}
          onChange={setExplanation}
          rows={2}
          placeholder="Giải thích từng bước hiển thị cho học sinh khi được phép xem đáp án…"
        />
      </div>
    </Modal>
  );
}
