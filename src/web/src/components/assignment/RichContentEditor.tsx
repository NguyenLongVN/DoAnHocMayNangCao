import React, { useRef, useState } from 'react';
import { Eye, ImagePlus, Replace, Sigma, Trash2 } from 'lucide-react';
import { uploadQuestionImage } from '../../lib/upload';
import { parseRichContent, serializeRichContent } from '../../lib/richContent';
import type { QuestionImageRef } from '../../types/assignment';
import { RichContentRenderer } from './RichContentRenderer';

interface RichContentEditorProps {
  label: string;
  classId: string;
  value: string;
  onChange: (nextValue: string) => void;
  imagePurpose?: 'QUESTION' | 'SUBMISSION_IMAGE';
  onUploadingChange?: (uploading: boolean) => void;
  placeholder?: string;
  rows?: number;
  compact?: boolean;
  /** Optional external images array mode (used for Question Options where text & images are stored separately) */
  separateImages?: QuestionImageRef[];
  onSeparateImagesChange?: (nextImages: QuestionImageRef[]) => void;
}

const MATH_SNIPPETS: Array<{ label: string; snippet: string }> = [
  { label: 'Phân số', snippet: '$\\frac{a}{b}$' },
  { label: 'Số mũ', snippet: '$x^2$' },
  { label: 'Căn bậc 2', snippet: '$\\sqrt{x}$' },
  { label: 'Tích phân', snippet: '$$\\int_{a}^{b} f(x)\\,dx$$' },
  { label: 'Hệ PT', snippet: '$$\\begin{cases} x + y = 1 \\\\ x - y = 0 \\end{cases}$$' },
];

export function RichContentEditor({
  label,
  classId,
  value,
  onChange,
  imagePurpose,
  onUploadingChange,
  placeholder,
  rows = 3,
  compact = false,
  separateImages,
  onSeparateImagesChange,
}: RichContentEditorProps) {
  const isSeparateMode = Boolean(onSeparateImagesChange);
  const parsed = isSeparateMode
    ? { text: value, images: separateImages ?? [] }
    : parseRichContent(value);

  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceIdxRef = useRef<number | null>(null);

  const commit = (nextText: string, nextImages: QuestionImageRef[]) => {
    if (isSeparateMode && onSeparateImagesChange) {
      onChange(nextText);
      onSeparateImagesChange(nextImages);
    } else {
      onChange(serializeRichContent(nextText, nextImages));
    }
  };

  const handleFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (arr.length === 0 || uploading) return;
    onUploadingChange?.(true);

    setUploading(true);
    setUploadErr(null);
    try {
      const nextImages = [...parsed.images];
      for (const file of arr) {
        const uploaded = await uploadQuestionImage(classId, file, imagePurpose);
        const refObj: QuestionImageRef = {
          objectKey: uploaded.objectKey,
          mimeType: uploaded.mimeType,
          sizeBytes: uploaded.sizeBytes,
          alt: file.name.replace(/\.[^.]+$/, '') || 'Hình minh họa',
          position: nextImages.length + 1,
        };
        if (replaceIdxRef.current !== null && replaceIdxRef.current < nextImages.length) {
          nextImages[replaceIdxRef.current] = { ...refObj, position: replaceIdxRef.current + 1 };
          replaceIdxRef.current = null;
        } else {
          nextImages.push(refObj);
        }
      }
      commit(parsed.text, nextImages);
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'Không thể tải ảnh lên.');
    } finally {
      onUploadingChange?.(false);
      setUploading(false);
      replaceIdxRef.current = null;
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleFiles(imageFiles);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer?.files?.length) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-[#0F172A]">{label}</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {!compact &&
            MATH_SNIPPETS.map((m) => (
              <button
                key={m.label}
                type="button"
                onClick={() =>
                  commit(
                    parsed.text ? `${parsed.text} ${m.snippet}` : m.snippet,
                    parsed.images,
                  )
                }
                className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[11px] font-medium text-[#334155] hover:bg-[#F8FAFC]"
                title={`Chèn ${m.label}`}
              >
                <Sigma className="h-3 w-3 text-[#1D4ED8]" aria-hidden="true" />
                {m.label}
              </button>
            ))}

          <button
            type="button"
            disabled={uploading}
            onClick={() => {
              replaceIdxRef.current = null;
              fileInputRef.current?.click();
            }}
            className="inline-flex items-center gap-1 rounded border border-[#1D4ED8] bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] disabled:opacity-50"
          >
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            {uploading ? 'Đang tải…' : 'Chèn ảnh'}
          </button>

          <button
            type="button"
            onClick={() => setShowPreview((p) => !p)}
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
              showPreview
                ? 'border-[#1D4ED8] bg-[#1D4ED8] text-white'
                : 'border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F8FAFC]'
            }`}
          >
            <Eye className="h-3 w-3" aria-hidden="true" />
            Xem trước
          </button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple={!compact}
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {uploadErr && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-1.5 text-xs text-[#B91C1C]">
          {uploadErr}
        </div>
      )}

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-xl border transition ${
          isDragging ? 'border-[#1D4ED8] bg-[#EFF6FF]' : 'border-[#CBD5E1] bg-white'
        }`}
      >
        <textarea
          aria-label={label}
          disabled={uploading}
          rows={rows}
          value={parsed.text}
          onPaste={handlePaste}
          onChange={(e) => commit(e.target.value, parsed.images)}
          placeholder={placeholder || 'Nhập nội dung, công thức ($...$), dán ảnh Ctrl+V hoặc kéo thả ảnh vào đây…'}
          className="w-full rounded-xl bg-transparent px-3 py-2 text-sm text-[#0F172A] focus:outline-none"
        />

        {parsed.images.length > 0 && (
          <div className="space-y-2 border-t border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
            <p className="text-[11px] font-medium text-[#64748B]">
              Hình ảnh đính kèm ({parsed.images.length}) — nhấn thay thế hoặc xóa
            </p>
            <div className="flex flex-wrap gap-2">
              {parsed.images.map((img, idx) => (
                <div
                  key={`${img.objectKey}-${idx}`}
                  className="flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
                >
                  <span className="max-w-[140px] truncate font-medium text-[#0F172A]">
                    {img.alt || `Hình ${idx + 1}`}
                  </span>
                  <span className="text-[10px] text-[#64748B]">
                    ({Math.max(1, Math.round(img.sizeBytes / 1024))} KB)
                  </span>
                  <button
                    type="button"
                    title="Thay thế ảnh"
                    aria-label="Thay thế ảnh"
                    onClick={() => {
                      replaceIdxRef.current = idx;
                      fileInputRef.current?.click();
                    }}
                    className="rounded p-1 text-[#1D4ED8] hover:bg-[#EFF6FF]"
                  >
                    <Replace className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    title="Xóa ảnh"
                    aria-label="Xóa ảnh"
                    onClick={() =>
                      commit(
                        parsed.text,
                        parsed.images.filter((_, i) => i !== idx),
                      )
                    }
                    className="rounded p-1 text-[#B91C1C] hover:bg-[#FEF2F2]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {showPreview && (
        <div className="rounded-xl border border-[#BFDBFE] bg-[#F8FAFC] p-3">
          <p className="mb-1.5 text-[11px] font-semibold text-[#1D4ED8]">Xem trước hiển thị</p>
          <RichContentRenderer
            content={isSeparateMode ? parsed.text : serializeRichContent(parsed.text, parsed.images)}
            images={isSeparateMode ? parsed.images : undefined}
            classId={classId}
            compact={compact}
          />
        </div>
      )}
    </div>
  );
}
