import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  HelpCircle,
  Loader2,
  Upload,
} from 'lucide-react';
import { checkDocumentHeader } from '../../lib/upload';
import { apiFetch, isApiError } from '../../lib/api-client';
import { formatQuestionTypeLabel } from '../../lib/displayLabels';
import { useToastStore } from '../../stores/toastStore';
import { Button } from '../ui/Primitives';
import { Modal } from '../ui/Modal';
import type {
  BuilderQuestionDraft,
  BuilderQuestionKind,
  BuilderTopicOption,
  ExamSection,
} from './ExamQuestionCardEditor';

interface ImportedOptionDto {
  label: string;
  text: string;
  isCorrect: boolean;
}

interface ImportedQuestionDto {
  tempId: string;
  sectionTitle: string;
  content: string;
  questionType: 'SINGLE' | 'MULTI' | 'SHORT' | 'ESSAY' | string;
  isTrueFalsePreset: boolean;
  difficulty: number;
  options: ImportedOptionDto[];
  acceptedAnswers: string[];
  explanation?: string | null;
  warnings: string[];
}

interface ImportedSectionDto {
  title: string;
  questions: ImportedQuestionDto[];
}

interface DocumentImportResponse {
  summary: {
    totalQuestions: number;
    sectionCount: number;
    singleCount: number;
    multiCount: number;
    trueFalseCount: number;
    shortCount: number;
    essayCount: number;
    warningCount: number;
  };
  sections: ImportedSectionDto[];
}

export interface DocumentImportInsertPayload {
  insertMode: 'append' | 'replace';
  sections: ExamSection[];
  drafts: BuilderQuestionDraft[];
}

interface DocumentImportModalProps {
  open: boolean;
  mode: 'quiz' | 'assignment';
  maxScore: number;
  topics: BuilderTopicOption[];
  defaultTopicId?: string;
  classId?: string;
  onClose: () => void;
  onInsert: (payload: DocumentImportInsertPayload) => void;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;

function toEditorKind(q: ImportedQuestionDto): BuilderQuestionKind {
  if (q.isTrueFalsePreset) return 'TRUE_FALSE_PRESET';
  if (q.questionType === 'MULTI') return 'MULTI';
  if (q.questionType === 'SHORT') return 'SHORT';
  if (q.questionType === 'ESSAY') return 'ESSAY';
  return 'SINGLE';
}

function distributePoints(count: number, maxScore: number): number[] {
  if (count <= 0) return [];
  const totalHundredths = Math.round(maxScore * 100);
  const base = Math.floor(totalHundredths / count);
  const remainder = totalHundredths - base * count;
  return Array.from({ length: count }, (_, idx) => {
    const val = (base + (idx === count - 1 ? remainder : 0)) / 100;
    return val > 0 ? val : 0.25;
  });
}

export function DocumentImportModal({
  open,
  mode,
  maxScore,
  topics,
  defaultTopicId = '',
  classId,
  onClose,
  onInsert,
}: DocumentImportModalProps) {
  const pushToast = useToastStore((s) => s.push);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<'upload' | 'preview'>('upload');
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [importData, setImportData] = useState<DocumentImportResponse | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [selectedTopicId, setSelectedTopicId] = useState(defaultTopicId || topics[0]?.id || '');
  const [splitPointsEvenly, setSplitPointsEvenly] = useState(true);
  const [insertMode, setInsertMode] = useState<'append' | 'replace'>('append');

  const allImportedQuestions = useMemo(
    () => (importData?.sections ?? []).flatMap((s) => s.questions),
    [importData],
  );

  const activeCount = useMemo(
    () => allImportedQuestions.filter((q) => selectedIds.has(q.tempId)).length,
    [allImportedQuestions, selectedIds],
  );

  const importVersion = useRef(0);
  const resetModal = () => {
    ++importVersion.current;
    setStep('upload');
    setErrorMsg(null);
    setImportData(null);
    setSelectedIds(new Set());
    setUploading(false);
    setDragging(false);
  };

  const handleClose = () => {
    resetModal();
    onClose();
  };

  const handleFile = async (file?: File | null) => {
    if (!file || uploading) return;
    setErrorMsg(null);

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.docx') && !lower.endsWith('.pdf')) {
      setErrorMsg('Chỉ hỗ trợ tệp Word (.docx) hoặc PDF (.pdf).');
      return;
    }
    if (file.size === 0) {
      setErrorMsg('Tệp đang rỗng.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setErrorMsg('Kích thước tệp vượt quá giới hạn 10 MB.');
      return;
    }

    const version = ++importVersion.current;
    setUploading(true);
    try {
      const headerError = await checkDocumentHeader(file);
      if (version !== importVersion.current) return;
      if (headerError) {
        setErrorMsg(headerError);
        return;
      }
      const formData = new FormData();
      formData.append('file', file);
      formData.append('targetMode', mode === 'quiz' ? 'QUIZ' : 'ASSIGNMENT');
      if (classId) {
        formData.append('classId', classId);
      }

      const res = await apiFetch<DocumentImportResponse>('/api/v1/questions/import-document', {
        method: 'POST',
        body: formData,
      });

      if (version !== importVersion.current) return;
      if (!res.sections?.length || res.summary.totalQuestions === 0) {
        setErrorMsg('Không tìm thấy câu hỏi nào khớp mẫu (Câu 1:, A., B., C., D.) trong tệp này.');
        return;
      }

      setImportData(res);
      setSelectedIds(new Set(res.sections.flatMap((s) => s.questions.map((q) => q.tempId))));
      setSelectedTopicId((prev) => prev || defaultTopicId || topics[0]?.id || '');
      setStep('preview');
    } catch (err) {
      if (version !== importVersion.current) return;
      let msg = 'Không thể trích xuất câu hỏi từ tệp này.';
      if (isApiError(err)) {
        if (err.statusCode === 400 || err.statusCode === 422) {
          msg = 'Không đọc được đề. Hãy kiểm tra tệp có mở được, bỏ mật khẩu và dùng PDF có lớp văn bản.';
        } else if (err.statusCode === 404 || err.statusCode === 405 || err.statusCode >= 500 || err.statusCode === 0) {
          msg = 'Máy chủ chưa sẵn sàng xử lý nhập tệp, vui lòng thử lại sau.';
        } else {
          msg = err.message || msg;
        }
      }
      setErrorMsg(msg);
    } finally {
      if (version === importVersion.current) setUploading(false);
    }
  };

  const toggleCorrectOption = (tempId: string, optionIdx: number) => {
    setImportData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        sections: prev.sections.map((sec) => ({
          ...sec,
          questions: sec.questions.map((q) => {
            if (q.tempId !== tempId) return q;
            const nextOpts = q.options.map((opt, idx) =>
              q.questionType === 'MULTI'
                ? idx === optionIdx
                  ? { ...opt, isCorrect: !opt.isCorrect }
                  : opt
                : { ...opt, isCorrect: idx === optionIdx },
            );
            const hasCorrect = nextOpts.some((o) => o.isCorrect);
            const nextWarnings = hasCorrect
              ? q.warnings.filter((w) => w !== 'MISSING_CORRECT_ANSWER')
              : q.warnings.includes('MISSING_CORRECT_ANSWER')
                ? q.warnings
                : [...q.warnings, 'MISSING_CORRECT_ANSWER'];
            return { ...q, options: nextOpts, warnings: nextWarnings };
          }),
        })),
      };
    });
  };

  const handleConfirmInsert = () => {
    if (!importData || activeCount === 0) return;

    const chosenTopic = selectedTopicId || defaultTopicId || topics[0]?.id || '';
    const pointsArray = splitPointsEvenly
      ? distributePoints(activeCount, maxScore)
      : Array.from({ length: activeCount }, () => 1);

    const newSections: ExamSection[] = [];
    const newDrafts: BuilderQuestionDraft[] = [];
    let pointCursor = 0;

    for (const sec of importData.sections) {
      const picked = sec.questions.filter((q) => selectedIds.has(q.tempId));
      if (picked.length === 0) continue;

      const secId = `sec-imp-${Date.now()}-${newSections.length + 1}`;
      newSections.push({
        id: secId,
        title: sec.title || `Phần ${newSections.length + 1}`,
        instructions: '',
      });

      for (const q of picked) {
        const kind = toEditorKind(q);
        const pts = pointsArray[pointCursor++] ?? 1;
        newDrafts.push({
          localId: `imp-${q.tempId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          sectionId: secId,
          topicId: chosenTopic,
          difficulty: q.difficulty || 2,
          kind,
          content: q.content,
          options: q.options.map((o, idx) => ({
            label: o.label || String.fromCharCode(65 + idx),
            content: o.text,
            isCorrect: o.isCorrect,
            position: idx + 1,
          })),
          acceptedAnswers: q.acceptedAnswers?.length ? q.acceptedAnswers : [''],
          gradingRubric: '',
          explanation: q.explanation ?? '',
          maxPoints: pts,
        });
      }
    }

    onInsert({
      insertMode,
      sections: newSections,
      drafts: newDrafts,
    });

    pushToast({
      tone: 'success',
      title: `Đã chèn ${newDrafts.length} câu hỏi vào đề`,
      description: 'Hãy rà soát lại đáp án, chủ đề và điểm trước khi lưu.',
    });
    handleClose();
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Nhập đề từ file Word (.docx) hoặc PDF (.pdf)"
      maxWidth="max-w-4xl"
      footer={
        step === 'upload' ? (
          <Button variant="secondary" onClick={handleClose}>
            Đóng
          </Button>
        ) : (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button variant="secondary" onClick={resetModal}>
              Chọn tệp khác
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={handleClose}>
                Hủy
              </Button>
              <Button variant="primary" disabled={activeCount === 0} onClick={handleConfirmInsert}>
                Chèn {activeCount} câu hỏi vào đề
              </Button>
            </div>
          </div>
        )
      }
    >
      {step === 'upload' ? (
        <div className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void handleFile(e.dataTransfer.files?.[0]);
            }}
            className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
              dragging
                ? 'border-indigo-500 bg-indigo-50/70'
                : 'border-slate-200 bg-slate-50/50 hover:border-indigo-300'
            }`}
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
              {uploading ? (
                <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-6 w-6" aria-hidden="true" />
              )}
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-900">
              {uploading ? 'Đang phân tích cấu trúc câu hỏi…' : 'Kéo thả file .docx hoặc .pdf vào đây'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Hỗ trợ file Word (.docx) hoặc PDF có lớp chữ (.pdf), tối đa 10 MB.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".docx,.pdf"
              aria-label="Chọn file Word hoặc PDF"
              className="sr-only"
              onChange={(e) => {
                void handleFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <Button
              size="sm"
              variant="soft"
              className="mt-4"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              Chọn tệp từ máy tính
            </Button>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <details className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
            <summary className="flex cursor-pointer items-center gap-1.5 font-semibold text-indigo-700">
              <HelpCircle className="h-4 w-4" aria-hidden="true" />
              Cách trình bày câu hỏi và đáp án
            </summary>
            <ul className="mt-3 list-disc space-y-1.5 pl-5">
              <li>
                <strong>Phần thi &amp; Câu hỏi:</strong> Dùng <code>Phần I:</code> / <code>Phần 1</code> để chia phần và <code>Câu 1:</code>, <code>Câu 2.</code> để bắt đầu câu hỏi.
              </li>
              <li>
                <strong>Phương án:</strong> Viết <code>A.</code>, <code>B.</code>, <code>C.</code>, <code>D.</code> (mỗi phương án 1 dòng hoặc nhiều phương án trên cùng dòng).
              </li>
              <li>
                <strong>Đánh dấu đáp án đúng:</strong> Hỗ trợ <code>*A.</code>, gạch chân hoặc tô màu chữ trong Word, dòng <code>Đáp án: B</code> ngay dưới câu, hoặc <code>BẢNG ĐÁP ÁN</code> cuối tệp.
              </li>
            </ul>
          </details>
        </div>
      ) : (
        importData && (
          <div className="space-y-4">
            {/* Summary Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-indigo-100 bg-indigo-50/50 p-3.5 text-xs">
              <div className="flex flex-wrap items-center gap-2 font-semibold text-indigo-900">
                <span>{importData.summary.sectionCount} phần thi</span>
                <span>•</span>
                <span>{importData.summary.totalQuestions} câu nhận diện</span>
                {importData.summary.singleCount > 0 && (
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-slate-700">
                    {importData.summary.singleCount} 1 đáp án
                  </span>
                )}
                {importData.summary.trueFalseCount > 0 && (
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-slate-700">
                    {importData.summary.trueFalseCount} Đúng/Sai
                  </span>
                )}
                {importData.summary.multiCount > 0 && (
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-slate-700">
                    {importData.summary.multiCount} nhiều đáp án
                  </span>
                )}
                {importData.summary.shortCount + importData.summary.essayCount > 0 && (
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-slate-700">
                    {importData.summary.shortCount + importData.summary.essayCount} tự luận
                  </span>
                )}
              </div>

              {importData.summary.warningCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  {importData.summary.warningCount} câu chưa rõ đáp án đúng
                </span>
              )}
            </div>

            {/* Insert Config */}
            <div className="grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/50 p-3.5 sm:grid-cols-3">
              {mode === 'quiz' && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="imp-topic" className="text-xs font-semibold text-slate-700">
                    Chủ đề mặc định
                  </label>
                  <select
                    id="imp-topic"
                    value={selectedTopicId}
                    onChange={(e) => setSelectedTopicId(e.target.value)}
                    className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800"
                  >
                    <option value="">-- Chọn chủ đề --</option>
                    {topics.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-slate-700">Chế độ chèn</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setInsertMode('append')}
                    className={`flex-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                      insertMode === 'append'
                        ? 'border-indigo-500 bg-indigo-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    Thêm vào cuối đề
                  </button>
                  <button
                    type="button"
                    onClick={() => setInsertMode('replace')}
                    className={`flex-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                      insertMode === 'replace'
                        ? 'border-indigo-500 bg-indigo-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    Thay thế toàn bộ
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 pt-3 text-xs font-medium text-slate-800 sm:pt-5">
                <input
                  type="checkbox"
                  checked={splitPointsEvenly}
                  onChange={(e) => setSplitPointsEvenly(e.target.checked)}
                  className="h-4 w-4 accent-indigo-600"
                />
                <span>Tự chia đều tổng điểm ({maxScore}đ)</span>
              </label>
            </div>

            {/* Preview Question List */}
            <div className="max-h-[420px] space-y-4 overflow-y-auto pr-1">
              {importData.sections.map((sec) => (
                <div key={sec.title} className="space-y-2.5">
                  <div className="sticky top-0 z-10 rounded-xl border border-slate-200 bg-slate-100/95 px-3 py-1.5 text-xs font-bold text-slate-800 backdrop-blur-xs">
                    {sec.title} ({sec.questions.length} câu)
                  </div>

                  {sec.questions.map((q) => {
                    const checked = selectedIds.has(q.tempId);
                    const hasMissingAnswer = q.warnings.includes('MISSING_CORRECT_ANSWER');
                    return (
                      <div
                        key={q.tempId}
                        className={`rounded-2xl border p-3.5 transition ${
                          hasMissingAnswer
                            ? 'border-amber-300 bg-amber-50/30'
                            : checked
                              ? 'border-slate-200 bg-white'
                              : 'border-slate-200/60 bg-slate-50/60 opacity-60'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <input
                            type="checkbox"
                            aria-label={`Chọn câu ${q.content}`}
                            checked={checked}
                            onChange={(e) =>
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(q.tempId);
                                else next.delete(q.tempId);
                                return next;
                              })
                            }
                            className="mt-1 h-4 w-4 accent-indigo-600"
                          />
                          <div className="min-w-0 flex-1 space-y-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                                {q.isTrueFalsePreset ? 'Đúng / Sai' : formatQuestionTypeLabel(q.questionType)}
                              </span>
                              {hasMissingAnswer ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                  Chưa nhận diện được đáp án đúng
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  Đã nhận diện đáp án
                                </span>
                              )}
                            </div>

                            <p className="text-sm font-medium text-slate-900">{q.content}</p>

                            {q.options.length > 0 && (
                              <div className="grid gap-1.5 sm:grid-cols-2">
                                {q.options.map((opt, oIdx) => (
                                  <button
                                    key={opt.label}
                                    type="button"
                                    onClick={() => toggleCorrectOption(q.tempId, oIdx)}
                                    className={`flex items-start gap-2 rounded-xl border px-3 py-1.5 text-left text-xs transition ${
                                      opt.isCorrect
                                        ? 'border-emerald-300 bg-emerald-50 font-semibold text-emerald-900'
                                        : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-200'
                                    }`}
                                  >
                                    <span className="font-mono-num font-bold">{opt.label}.</span>
                                    <span className="flex-1">{opt.text}</span>
                                    {opt.isCorrect && <span className="text-emerald-600">✓</span>}
                                  </button>
                                ))}
                              </div>
                            )}

                            {q.acceptedAnswers.length > 0 && (
                              <p className="text-xs text-emerald-700">
                                <strong>Đáp án ngắn:</strong> {q.acceptedAnswers.join(' | ')}
                              </p>
                            )}
                            {q.explanation && (
                              <p className="text-xs text-slate-500">
                                <strong>Giải thích:</strong> {q.explanation}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        )
      )}
    </Modal>
  );
}
