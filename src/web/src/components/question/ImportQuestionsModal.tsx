import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Download,
  FileText,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { API_BASE_URL, apiFetch, isApiError } from '../../lib/api-client';
import { checkDocumentHeader } from '../../lib/upload';
import { useAuthStore } from '../../stores/authStore';
import { useToastStore } from '../../stores/toastStore';
import { Badge, Button } from '../ui/Primitives';
import { Modal } from '../ui/Modal';

export interface ImportTopicOption {
  id: string;
  name: string;
  depth?: number;
}

export interface HybridParsedOption {
  label: string;
  content: string;
  isCorrect: boolean;
}

export interface HybridParsedQuestion {
  tempId: string;
  orderIndex: number;
  content: string;
  questionType: 'SINGLE' | 'MULTI' | 'SHORT';
  difficulty: number;
  options: HybridParsedOption[];
  correctAnswerText: string;
  explanation: string;
  topicIds: string[];
  selected: boolean;
  validationErrors: string[];
}

export interface ParseQuestionsApiResponse {
  modeUsed: 'rule' | 'ai' | string;
  fileName: string;
  totalDetected: number;
  validCount: number;
  warningCount: number;
  suggestAiMode: boolean;
  globalWarnings: string[];
  items: Array<{
    tempId: string;
    orderIndex: number;
    content: string;
    questionType: string;
    difficulty: number;
    options: Array<{ label: string; content: string; isCorrect: boolean }>;
    correctAnswerText?: string | null;
    explanation?: string | null;
    validationErrors: string[];
  }>;
}

export interface CommittedQuestionSummary {
  id: string;
  content: string;
  questionType: 'SINGLE' | 'MULTI' | 'SHORT' | string;
  difficulty: number;
  options: Array<{ label: string; content: string; isCorrect: boolean }>;
  correctAnswerText?: string | null;
  explanation?: string | null;
  topicIds: string[];
}

export interface CommitImportedQuestionsResponse {
  importedCount: number;
  questionIds: string[];
  addedToQuizCount: number;
  createdQuestions: CommittedQuestionSummary[];
}

interface ImportQuestionsModalProps {
  open: boolean;
  context: 'question-bank' | 'quiz-builder';
  classId: string;
  className?: string;
  subjectId?: string;
  quizId?: string;
  topics: ImportTopicOption[];
  onClose: () => void;
  onCommitted: (response: CommitImportedQuestionsResponse) => void;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;

function formatBytesLabel(size: number): string {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(2)} MB`;
  if (size >= 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${size} B`;
}

export function validateEditableQuestion(item: {
  content: string;
  questionType: 'SINGLE' | 'MULTI' | 'SHORT';
  options: HybridParsedOption[];
  correctAnswerText: string;
}): string[] {
  const errors: string[] = [];
  if (!item.content.trim()) {
    errors.push('Nội dung câu hỏi đang trống.');
  }
  if (item.questionType === 'SINGLE' || item.questionType === 'MULTI') {
    if (item.options.length < 2) {
      errors.push('Cần ít nhất 2 phương án trả lời.');
    }
    if (item.options.some((o) => !o.content.trim())) {
      errors.push('Không được để trống nội dung phương án trả lời.');
    }
    const correctCount = item.options.filter((o) => o.isCorrect).length;
    if (correctCount === 0) {
      errors.push('Chưa xác định được đáp án đúng.');
    } else if (item.questionType === 'SINGLE' && correctCount > 1) {
      errors.push('Câu trắc nghiệm 1 đáp án chỉ được chọn đúng 1 đáp án.');
    }
  } else if (!item.correctAnswerText.trim()) {
    errors.push('Chưa nhập đáp án chấp nhận cho câu tự luận ngắn.');
  }
  return errors;
}

function reindexImportOptions(options: HybridParsedOption[]): HybridParsedOption[] {
  return options.map((opt, idx) => ({
    ...opt,
    label: String.fromCharCode(65 + idx),
  }));
}

export function ImportQuestionsModal({
  open,
  context,
  classId,
  className,
  quizId,
  topics,
  onClose,
  onCommitted,
}: ImportQuestionsModalProps) {
  const pushToast = useToastStore((s) => s.push);
  const accessToken = useAuthStore((s) => s.accessToken);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<1 | 2>(1);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [mode, setMode] = useState<'rule' | 'ai'>('rule');
  const [fileError, setFileError] = useState<string | null>(null);
  const [parseNotice, setParseNotice] = useState<{
    message: string;
    suggestAiMode: boolean;
  } | null>(null);

  const [items, setItems] = useState<HybridParsedQuestion[]>([]);
  const [modeUsed, setModeUsed] = useState<'rule' | 'ai'>('rule');
  const [globalWarnings, setGlobalWarnings] = useState<string[]>([]);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [bulkDifficulty, setBulkDifficulty] = useState<number>(2);
  const [bulkTopicId, setBulkTopicId] = useState<string>('');
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);

  const defaultTopicId = topics[0]?.id ?? '';

  useEffect(() => {
    if (!open) {
      setStep(1);
      setSelectedFile(null);
      setMode('rule');
      setFileError(null);
      setParseNotice(null);
      setItems([]);
      setGlobalWarnings([]);
      setOnlyErrors(false);
      setBulkDifficulty(2);
      setBulkTopicId('');
    }
  }, [open]);

  const validateAndSetFile = async (file: File | null) => {
    setFileError(null);
    setParseNotice(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.docx') && !lower.endsWith('.pdf')) {
      setSelectedFile(null);
      setFileError('Chỉ hỗ trợ tệp định dạng .docx hoặc .pdf.');
      return;
    }
    if (file.size === 0 || file.size > MAX_FILE_BYTES) {
      setSelectedFile(null);
      setFileError(file.size === 0 ? 'Tệp đang rỗng.' : 'Kích thước tệp vượt quá giới hạn tối đa 10 MB.');
      return;
    }
    const headerError = await checkDocumentHeader(file);
    if (headerError) {
      setSelectedFile(null);
      setFileError(headerError);
      return;
    }
    setSelectedFile(file);
  };

  const parseMut = useMutation({
    mutationFn: async (targetMode: 'rule' | 'ai') => {
      if (!selectedFile) throw new Error('Vui lòng chọn tệp .docx hoặc .pdf.');
      if (!classId) throw new Error('Vui lòng chọn lớp học trước khi nhập câu hỏi.');
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('classId', classId);
      formData.append('mode', targetMode);
      return apiFetch<ParseQuestionsApiResponse>('/api/v1/questions/import/parse', {
        method: 'POST',
        body: formData,
        timeoutMs: targetMode === 'ai' ? 65_000 : 25_000,
      });
    },
    onSuccess: (res, targetMode) => {
      setParseNotice(null);
      const used = res.modeUsed === 'ai' ? 'ai' : 'rule';
      setModeUsed(used);
      setGlobalWarnings(res.globalWarnings ?? []);

      const mapped: HybridParsedQuestion[] = (res.items ?? []).map((raw) => {
        const qType: 'SINGLE' | 'MULTI' | 'SHORT' =
          raw.questionType === 'MULTI' ? 'MULTI' : raw.questionType === 'SHORT' ? 'SHORT' : 'SINGLE';
        const options = (raw.options ?? []).map((o, idx) => ({
          label: o.label || String.fromCharCode(65 + idx),
          content: o.content ?? '',
          isCorrect: Boolean(o.isCorrect),
        }));
        const draft: HybridParsedQuestion = {
          tempId: raw.tempId,
          orderIndex: raw.orderIndex,
          content: raw.content ?? '',
          questionType: qType,
          difficulty: Math.min(5, Math.max(1, Number(raw.difficulty || 2))),
          options,
          correctAnswerText: raw.correctAnswerText ?? '',
          explanation: raw.explanation ?? '',
          topicIds: defaultTopicId ? [defaultTopicId] : [],
          selected: true,
          validationErrors: [],
        };
        draft.validationErrors = validateEditableQuestion(draft);
        return draft;
      });

      if (mapped.length === 0) {
        setItems([]);
        setParseNotice({
          message:
            res.globalWarnings?.[0] ||
            'Không tách được câu hỏi nào từ tệp này. Bạn có thể chuyển sang chế độ AI nâng cao hoặc tải tệp mẫu.',
          suggestAiMode: Boolean(res.suggestAiMode) || targetMode === 'rule',
        });
        return;
      }

      setItems(mapped);
      setOnlyErrors(false);
      setStep(2);
    },
    onError: (err) => {
      const msg = isApiError(err) ? err.message : err instanceof Error ? err.message : 'Không thể phân tích tệp.';
      setParseNotice({
        message: msg,
        suggestAiMode: mode === 'rule',
      });
    },
  });

  const commitMut = useMutation({
    mutationFn: async () => {
      const chosen = items.filter((i) => i.selected);
      if (chosen.length === 0) throw new Error('Vui lòng chọn ít nhất 1 câu hỏi để lưu.');

      const payload = {
        classId,
        quizId: context === 'quiz-builder' && quizId ? quizId : undefined,
        items: chosen.map((c) => ({
          content: c.content.trim(),
          questionType: c.questionType,
          difficulty: c.difficulty,
          options:
            c.questionType === 'SHORT'
              ? null
              : reindexImportOptions(c.options).map((o) => ({
                  label: o.label,
                  content: o.content.trim(),
                  isCorrect: o.isCorrect,
                })),
          correctAnswerText: c.questionType === 'SHORT' ? c.correctAnswerText.trim() : null,
          explanation: c.explanation.trim() || null,
          topicIds: c.topicIds,
        })),
      };

      return apiFetch<CommitImportedQuestionsResponse>('/api/v1/questions/import/commit', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (res) => {
      pushToast({
        tone: 'success',
        title:
          context === 'quiz-builder' && res.addedToQuizCount > 0
            ? `Đã lưu ${res.importedCount} câu hỏi và thêm vào đề thi`
            : className
              ? `Đã lưu ${res.importedCount} câu hỏi vào lớp ${className}`
              : `Đã lưu ${res.importedCount} câu hỏi vào lớp học`,
      });
      onCommitted(res);
      onClose();
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Không thể lưu bộ câu hỏi',
        description: isApiError(err) ? err.message : err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    },
  });

  const handleDownloadTemplate = async () => {
    setDownloadingTemplate(true);
    try {
      const headers = new Headers();
      if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
      const resp = await fetch(`${API_BASE_URL}/api/v1/questions/import/template`, {
        method: 'GET',
        headers,
        credentials: 'include',
      });
      if (!resp.ok) throw new Error('Không thể tải tệp mẫu.');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Mau_Cau_Hoi_SmartClass.docx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      pushToast({ tone: 'error', title: 'Tải tệp mẫu thất bại', description: 'Vui lòng thử lại sau.' });
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const updateItem = (tempId: string, updater: (prev: HybridParsedQuestion) => HybridParsedQuestion) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.tempId !== tempId) return item;
        const next = updater(item);
        return {
          ...next,
          validationErrors: validateEditableQuestion(next),
        };
      }),
    );
  };

  const totalCount = items.length;
  const warningCount = useMemo(() => items.filter((i) => i.validationErrors.length > 0).length, [items]);
  const validCount = totalCount - warningCount;
  const selectedItems = useMemo(() => items.filter((i) => i.selected), [items]);
  const selectedCount = selectedItems.length;
  const selectedInvalidCount = useMemo(
    () => selectedItems.filter((i) => i.validationErrors.length > 0).length,
    [selectedItems],
  );
  const allSelected = items.length > 0 && selectedCount === items.length;

  const visibleItems = useMemo(
    () => (onlyErrors ? items.filter((i) => i.validationErrors.length > 0) : items),
    [items, onlyErrors],
  );

  const applyBulkDifficulty = () => {
    if (selectedCount === 0) return;
    setItems((prev) =>
      prev.map((it) => (it.selected ? { ...it, difficulty: bulkDifficulty } : it)),
    );
    pushToast({ tone: 'success', title: `Đã gán độ khó ${bulkDifficulty} cho ${selectedCount} câu đã chọn` });
  };

  const applyBulkTopic = () => {
    if (selectedCount === 0 || !bulkTopicId) return;
    setItems((prev) =>
      prev.map((it) => (it.selected ? { ...it, topicIds: [bulkTopicId] } : it)),
    );
    pushToast({ tone: 'success', title: `Đã gán chủ đề cho ${selectedCount} câu đã chọn` });
  };

  const footer =
    step === 1 ? (
      <div className="flex w-full flex-wrap items-center justify-between gap-3">
        <Button
          variant="soft"
          size="sm"
          loading={downloadingTemplate}
          onClick={() => void handleDownloadTemplate()}
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Tải tệp mẫu (.docx)
        </Button>
        <div className="flex items-center gap-2">
          <Button variant="secondary" disabled={parseMut.isPending} onClick={onClose}>
            Hủy
          </Button>
          <Button
            variant="primary"
            disabled={!selectedFile || parseMut.isPending}
            loading={parseMut.isPending}
            onClick={() => parseMut.mutate(mode)}
          >
            {parseMut.isPending
              ? mode === 'ai'
                ? 'Đang phân tích bằng AI nâng cao…'
                : 'Đang phân tích tệp…'
              : 'Phân tích tệp'}
          </Button>
        </div>
      </div>
    ) : (
      <div className="flex w-full flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={commitMut.isPending}
            onClick={() => setStep(1)}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại chọn tệp
          </Button>
          {selectedInvalidCount > 0 && (
            <span className="text-xs font-medium text-amber-700 dark:text-amber-300" role="status">
              Vui lòng sửa hoặc bỏ chọn {selectedInvalidCount} câu đang có lỗi
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" disabled={commitMut.isPending} onClick={onClose}>
            Hủy
          </Button>
          <Button
            variant="primary"
            disabled={selectedCount === 0 || selectedInvalidCount > 0 || commitMut.isPending}
            loading={commitMut.isPending}
            onClick={() => commitMut.mutate()}
          >
            {context === 'quiz-builder'
              ? `Lưu & thêm ${selectedCount} câu vào đề thi`
              : className
                ? `Lưu ${selectedCount} câu hỏi vào lớp ${className}`
                : `Lưu ${selectedCount} câu hỏi vào lớp`}
          </Button>
        </div>
      </div>
    );

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!parseMut.isPending && !commitMut.isPending) onClose();
      }}
      title="Nhập câu hỏi từ DOCX / PDF"
      maxWidth="max-w-5xl"
      footer={footer}
    >
      <div className="space-y-5">
        {/* Stepper */}
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-2.5 text-xs font-semibold dark:border-[#242B35] dark:bg-[#151C27]">
          <span
            className={`inline-flex items-center gap-2 ${
              step === 1 ? 'text-indigo-700 dark:text-indigo-300' : 'text-emerald-700 dark:text-emerald-300'
            }`}
          >
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                step === 1
                  ? 'bg-indigo-600 text-white'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              1
            </span>
            Tải tệp &amp; Chế độ phân tích
          </span>
          <span className="text-slate-300 dark:text-slate-600">→</span>
          <span
            className={`inline-flex items-center gap-2 ${
              step === 2 ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                step === 2
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-200 text-slate-600 dark:bg-[#242B35] dark:text-slate-300'
              }`}
            >
              2
            </span>
            Xem trước &amp; Hiệu chỉnh ({totalCount} câu)
          </span>
        </div>

        {step === 1 ? (
          <div className="space-y-4">
            {/* Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                void validateAndSetFile(e.dataTransfer.files?.[0] ?? null);
              }}
              className={`flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${
                isDragOver
                  ? 'border-indigo-500 bg-indigo-50/70 dark:border-indigo-400 dark:bg-indigo-500/10'
                  : 'border-slate-300 bg-slate-50/60 dark:border-[#282E36] dark:bg-[#151C27]'
              }`}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 dark:bg-[#1D2738] dark:text-indigo-300">
                <Upload className="h-5 w-5" aria-hidden="true" />
              </div>

              {selectedFile ? (
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-950/50 dark:text-emerald-200">
                    <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{selectedFile.name}</span>
                    <span className="text-xs opacity-80">({formatBytesLabel(selectedFile.size)})</span>
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-300"
                    >
                      Đổi tệp khác
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Kéo thả tệp .docx hoặc .pdf vào đây
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Dung lượng tối đa 10 MB • Hỗ trợ tối đa 100 câu hỏi mỗi lần nhập
                  </p>
                  <div className="pt-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Chọn tệp từ máy
                    </Button>
                  </div>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                aria-label="Chọn tệp Word hoặc PDF"
                accept=".docx,.pdf"
                className="sr-only"
                onChange={(e) => {
                  void validateAndSetFile(e.target.files?.[0] ?? null);
                  e.target.value = '';
                }}
              />
            </div>

            {fileError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-700/60 dark:bg-rose-950/50 dark:text-rose-200"
              >
                {fileError}
              </div>
            )}

            {/* Hybrid Mode Selector */}
            <div className="space-y-2">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Chọn chế độ phân tích (Hybrid)
              </p>
              <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Chế độ phân tích tệp">
                <label
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
                    mode === 'rule'
                      ? 'border-indigo-500 bg-indigo-50/60 dark:border-indigo-500/70 dark:bg-[#1D2738]'
                      : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-[#282E36] dark:bg-[#131A24] dark:hover:bg-[#192231]'
                  }`}
                >
                  <input
                    type="radio"
                    name="import-mode"
                    value="rule"
                    checked={mode === 'rule'}
                    onChange={() => setMode('rule')}
                    className="mt-1 h-4 w-4 accent-indigo-600"
                  />
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Phân tích chuẩn nhanh (Mặc định)
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      Tách tức thì tệp DOCX/PDF theo mẫu chuẩn (Câu 1:, A., B., C., D., Đáp án:). Không phụ thuộc AI.
                    </p>
                  </div>
                </label>

                <label
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
                    mode === 'ai'
                      ? 'border-indigo-500 bg-indigo-50/60 dark:border-indigo-500/70 dark:bg-[#1D2738]'
                      : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-[#282E36] dark:bg-[#131A24] dark:hover:bg-[#192231]'
                  }`}
                >
                  <input
                    type="radio"
                    name="import-mode"
                    value="ai"
                    checked={mode === 'ai'}
                    onChange={() => setMode('ai')}
                    className="mt-1 h-4 w-4 accent-indigo-600"
                  />
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Phân tích nâng cao bằng AI
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      Phù hợp đề bố cục phức tạp, chia 2 cột hoặc tệp PDF scan ảnh.
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {parseNotice && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-200"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
                  <span>{parseNotice.message}</span>
                </div>
                {parseNotice.suggestAiMode && selectedFile && (
                  <Button
                    size="sm"
                    variant="soft"
                    loading={parseMut.isPending}
                    onClick={() => {
                      setMode('ai');
                      parseMut.mutate('ai');
                    }}
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    Thử phân tích lại bằng AI
                  </Button>
                )}
              </div>
            )}

            <details className="rounded-xl border border-slate-200/80 bg-slate-50/50 px-4 py-3 text-xs dark:border-[#242B35] dark:bg-[#151C27]">
              <summary className="flex cursor-pointer items-center justify-between font-semibold text-slate-700 dark:text-slate-200">
                <span>Xem quy ước định dạng chuẩn</span>
                <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
              </summary>
              <div className="mt-2.5 space-y-1.5 text-slate-600 dark:text-slate-300">
                <p>• Bắt đầu câu bằng: <code>Câu 1:</code>, <code>Câu 1.</code>, <code>Bài 1:</code> hoặc <code>Question 1:</code>.</p>
                <p>• Phương án trắc nghiệm: <code>A.</code>, <code>B.</code>, <code>C.</code>, <code>D.</code> (tối đa 6 phương án). Đánh dấu đáp án đúng bằng dòng <code>Đáp án: B</code> / <code>Đáp án: A, C</code>, dấu <code>*A.</code>, hoặc gạch chân / bôi màu trong Word.</p>
                <p>• Câu tự luận ngắn: không ghi A/B/C/D, thêm <code>Loại: Tự luận ngắn</code> và dòng <code>Đáp án: ...</code>.</p>
                <p>• Có thể thêm <code>Giải thích: ...</code> và <code>Độ khó: 1..5</code> ở cuối mỗi câu.</p>
              </div>
            </details>
          </div>
        ) : (
          <div className="space-y-4">
            {globalWarnings.length > 0 && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-200"
              >
                <div className="space-y-0.5">
                  {globalWarnings.map((w, idx) => (
                    <p key={idx}>{w}</p>
                  ))}
                </div>
                {modeUsed === 'rule' && selectedFile && (
                  <Button
                    size="sm"
                    variant="soft"
                    loading={parseMut.isPending}
                    onClick={() => {
                      setMode('ai');
                      parseMut.mutate('ai');
                    }}
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    Thử phân tích lại bằng AI
                  </Button>
                )}
              </div>
            )}

            {/* Summary & Bulk Action Bar */}
            <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-[#242B35] dark:bg-[#151C27]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="neutral">Tổng số câu: {totalCount}</Badge>
                  <Badge tone="success">Hợp lệ: {validCount}</Badge>
                  <Badge tone={warningCount > 0 ? 'warning' : 'neutral'}>
                    Cần kiểm tra: {warningCount}
                  </Badge>
                  <Badge tone="info">
                    {modeUsed === 'ai' ? 'AI nâng cao' : 'Chuẩn nhanh'}
                  </Badge>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={onlyErrors}
                    onChange={(e) => setOnlyErrors(e.target.checked)}
                    className="h-4 w-4 rounded accent-amber-600"
                  />
                  Chỉ xem câu cần sửa
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/70 pt-3 dark:border-[#242B35]">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setItems((prev) => prev.map((it) => ({ ...it, selected: next })));
                    }}
                    className="h-4 w-4 rounded accent-indigo-600"
                  />
                  Chọn tất cả ({selectedCount}/{totalCount})
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Độ khó hàng loạt"
                      value={bulkDifficulty}
                      onChange={(e) => setBulkDifficulty(Number(e.target.value))}
                      className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 dark:border-[#282E36] dark:bg-[#131A24] dark:text-slate-100"
                    >
                      {[1, 2, 3, 4, 5].map((lvl) => (
                        <option key={lvl} value={lvl}>
                          Độ khó {lvl}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={selectedCount === 0}
                      onClick={applyBulkDifficulty}
                    >
                      Áp dụng độ khó
                    </Button>
                  </div>

                  {topics.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Chủ đề hàng loạt"
                        value={bulkTopicId}
                        onChange={(e) => setBulkTopicId(e.target.value)}
                        className="h-8 max-w-[200px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 dark:border-[#282E36] dark:bg-[#131A24] dark:text-slate-100"
                      >
                        <option value="">Chọn chủ đề áp dụng…</option>
                        {topics.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={selectedCount === 0 || !bulkTopicId}
                        onClick={applyBulkTopic}
                      >
                        Gán chủ đề
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {parseMut.isPending && (
              <div className="flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs font-medium text-indigo-800 dark:border-indigo-500/30 dark:bg-[#1D2738] dark:text-indigo-200">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Đang phân tích lại tệp bằng AI nâng cao…
              </div>
            )}

            {/* Question List */}
            {visibleItems.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 py-8 text-center text-sm text-slate-500 dark:border-[#282E36] dark:text-slate-400">
                Không có câu hỏi nào trong bộ lọc hiện tại.
              </div>
            ) : (
              <div className="space-y-4">
                {visibleItems.map((item) => {
                  const hasErrors = item.validationErrors.length > 0;
                  return (
                    <article
                      key={item.tempId}
                      className={`space-y-3 rounded-2xl border p-4 sm:p-5 ${
                        hasErrors
                          ? 'border-amber-300 bg-amber-50/30 dark:border-amber-600/60 dark:bg-amber-950/20'
                          : 'border-slate-200/80 bg-white dark:border-[#242B35] dark:bg-[#131A24]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <input
                            type="checkbox"
                            aria-label={`Chọn câu ${item.orderIndex}`}
                            checked={item.selected}
                            onChange={(e) =>
                              updateItem(item.tempId, (prev) => ({
                                ...prev,
                                selected: e.target.checked,
                              }))
                            }
                            className="h-4 w-4 rounded accent-indigo-600"
                          />
                          <span className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">
                            Câu #{item.orderIndex}
                          </span>
                          {hasErrors ? (
                            <Badge tone="warning">Cần kiểm tra</Badge>
                          ) : (
                            <Badge tone="success">
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              Hợp lệ
                            </Badge>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label={`Loại câu ${item.orderIndex}`}
                            value={item.questionType}
                            onChange={(e) => {
                              const nextType = e.target.value as 'SINGLE' | 'MULTI' | 'SHORT';
                              updateItem(item.tempId, (prev) => {
                                if (nextType === 'SHORT') {
                                  return { ...prev, questionType: nextType };
                                }
                                let nextOpts =
                                  prev.options.length >= 2
                                    ? prev.options
                                    : [
                                        { label: 'A', content: '', isCorrect: true },
                                        { label: 'B', content: '', isCorrect: false },
                                      ];
                                if (nextType === 'SINGLE') {
                                  const firstTrue = nextOpts.findIndex((o) => o.isCorrect);
                                  nextOpts = nextOpts.map((o, idx) => ({
                                    ...o,
                                    isCorrect: firstTrue >= 0 && idx === firstTrue,
                                  }));
                                }
                                return { ...prev, questionType: nextType, options: nextOpts };
                              });
                            }}
                            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
                          >
                            <option value="SINGLE">Trắc nghiệm 1 đáp án</option>
                            <option value="MULTI">Trắc nghiệm nhiều đáp án</option>
                            <option value="SHORT">Tự luận ngắn</option>
                          </select>

                          <select
                            aria-label={`Độ khó câu ${item.orderIndex}`}
                            value={item.difficulty}
                            onChange={(e) =>
                              updateItem(item.tempId, (prev) => ({
                                ...prev,
                                difficulty: Number(e.target.value),
                              }))
                            }
                            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
                          >
                            {[1, 2, 3, 4, 5].map((lvl) => (
                              <option key={lvl} value={lvl}>
                                Độ khó {lvl}
                              </option>
                            ))}
                          </select>

                          {topics.length > 0 && (
                            <select
                              aria-label={`Chủ đề câu ${item.orderIndex}`}
                              value={item.topicIds[0] ?? ''}
                              onChange={(e) =>
                                updateItem(item.tempId, (prev) => ({
                                  ...prev,
                                  topicIds: e.target.value ? [e.target.value] : [],
                                }))
                              }
                              className="h-8 max-w-[180px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 dark:border-[#282E36] dark:bg-[#151C27] dark:text-slate-100"
                            >
                              <option value="">Chọn chủ đề…</option>
                              {topics.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name}
                                </option>
                              ))}
                            </select>
                          )}

                          <button
                            type="button"
                            aria-label={`Xóa câu ${item.orderIndex} khỏi danh sách`}
                            onClick={() =>
                              setItems((prev) => prev.filter((x) => x.tempId !== item.tempId))
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-700 transition hover:bg-rose-100 dark:border-rose-700/60 dark:bg-rose-950/40 dark:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Xóa khỏi danh sách
                          </button>
                        </div>
                      </div>

                      {hasErrors && (
                        <ul className="space-y-0.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
                          {item.validationErrors.map((err, eIdx) => (
                            <li key={eIdx}>• {err}</li>
                          ))}
                        </ul>
                      )}

                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                          Nội dung câu hỏi
                        </label>
                        <textarea
                          rows={2}
                          aria-label={`Nội dung câu ${item.orderIndex}`}
                          value={item.content}
                          onChange={(e) =>
                            updateItem(item.tempId, (prev) => ({ ...prev, content: e.target.value }))
                          }
                          className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#121822] dark:text-slate-100"
                        />
                      </div>

                      {item.questionType === 'SHORT' ? (
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                            Đáp án chấp nhận (tách nhiều đáp án bằng |)
                          </label>
                          <input
                            type="text"
                            aria-label={`Đáp án ngắn câu ${item.orderIndex}`}
                            value={item.correctAnswerText}
                            onChange={(e) =>
                              updateItem(item.tempId, (prev) => ({
                                ...prev,
                                correctAnswerText: e.target.value,
                              }))
                            }
                            placeholder="Ví dụ: 3.14 | 3,14"
                            className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#121822] dark:text-slate-100"
                          />
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                              Phương án trả lời ({item.questionType === 'SINGLE' ? 'chọn 1 đáp án đúng' : 'chọn ≥ 1 đáp án đúng'})
                            </span>
                            {item.options.length < 6 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateItem(item.tempId, (prev) => ({
                                    ...prev,
                                    options: reindexImportOptions([
                                      ...prev.options,
                                      {
                                        label: String.fromCharCode(65 + prev.options.length),
                                        content: '',
                                        isCorrect: false,
                                      },
                                    ]),
                                  }))
                                }
                                className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-300"
                              >
                                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                Thêm phương án
                              </button>
                            )}
                          </div>

                          <div className="grid gap-2 sm:grid-cols-2">
                            {item.options.map((opt, optIdx) => (
                              <div
                                key={`${item.tempId}-${optIdx}`}
                                className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${
                                  opt.isCorrect
                                    ? 'border-emerald-300 bg-emerald-50/60 dark:border-emerald-700/60 dark:bg-emerald-950/30'
                                    : 'border-slate-200 bg-slate-50/50 dark:border-[#282E36] dark:bg-[#151C27]'
                                }`}
                              >
                                <input
                                  type={item.questionType === 'SINGLE' ? 'radio' : 'checkbox'}
                                  name={`correct-${item.tempId}`}
                                  aria-label={`Đáp án đúng câu ${item.orderIndex} phương án ${opt.label}`}
                                  checked={opt.isCorrect}
                                  onChange={(e) =>
                                    updateItem(item.tempId, (prev) => ({
                                      ...prev,
                                      options: prev.options.map((o, i) =>
                                        prev.questionType === 'SINGLE'
                                          ? { ...o, isCorrect: i === optIdx }
                                          : i === optIdx
                                            ? { ...o, isCorrect: e.target.checked }
                                            : o,
                                      ),
                                    }))
                                  }
                                  className="h-4 w-4 shrink-0 accent-emerald-600"
                                />
                                <span className="font-mono-num text-xs font-bold text-slate-700 dark:text-slate-200">
                                  {opt.label}.
                                </span>
                                <input
                                  type="text"
                                  aria-label={`Nội dung câu ${item.orderIndex} phương án ${opt.label}`}
                                  value={opt.content}
                                  onChange={(e) =>
                                    updateItem(item.tempId, (prev) => ({
                                      ...prev,
                                      options: prev.options.map((o, i) =>
                                        i === optIdx ? { ...o, content: e.target.value } : o,
                                      ),
                                    }))
                                  }
                                  className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-sm text-slate-900 focus:border-indigo-400 focus:bg-white focus:outline-none dark:text-slate-100 dark:focus:bg-[#121822]"
                                />
                                <button
                                  type="button"
                                  aria-label={`Xóa phương án ${opt.label} câu ${item.orderIndex}`}
                                  disabled={item.options.length <= 2}
                                  onClick={() =>
                                    updateItem(item.tempId, (prev) => ({
                                      ...prev,
                                      options: reindexImportOptions(
                                        prev.options.filter((_, i) => i !== optIdx),
                                      ),
                                    }))
                                  }
                                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-35 dark:hover:bg-rose-950/40"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                          Giải thích (tùy chọn)
                        </label>
                        <input
                          type="text"
                          aria-label={`Giải thích câu ${item.orderIndex}`}
                          value={item.explanation}
                          onChange={(e) =>
                            updateItem(item.tempId, (prev) => ({
                              ...prev,
                              explanation: e.target.value,
                            }))
                          }
                          placeholder="Giải thích đáp án (tùy chọn)…"
                          className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-[#282E36] dark:bg-[#121822] dark:text-slate-100"
                        />
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
