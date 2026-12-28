import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  File as FileIcon,
  FileImage,
  FileText,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { API_BASE_URL } from '../../lib/api-client';
import {
  normalizeAllowedExtensions,
  presignAndUploadFile,
  validateSubmissionFileAgainstRules,
  validateUploadFile,
} from '../../lib/upload';
import { useAuthStore } from '../../stores/authStore';
import { Button } from '../ui/Primitives';

export type AttachmentUploadStatus = 'WAITING' | 'UPLOADING' | 'SUCCESS' | 'ERROR';

export interface AttachmentUploadItem {
  localId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: AttachmentUploadStatus;
  progress: number;
  objectKey?: string;
  errorMessage?: string;
  file?: File;
  fingerprint?: string;
}

interface Props {
  classId: string;
  classLoading?: boolean;
  items: AttachmentUploadItem[];
  onChange: React.Dispatch<React.SetStateAction<AttachmentUploadItem[]>>;
  disabled?: boolean;
  purpose?: 'MATERIAL' | 'SUBMISSION';
  assignmentId?: string;
  allowedExtensions?: string[] | null;
  maxFileSizeMb?: number | null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function renderFileIcon(mimeType: string, fileName: string) {
  const lower = fileName.toLowerCase();
  if (mimeType.startsWith('image/') || /\.(png|jpe?g|webp)$/.test(lower)) {
    return <FileImage className="h-4 w-4 shrink-0 text-[#0284C7]" aria-hidden="true" />;
  }
  if (mimeType === 'application/pdf' || /\.(pdf|docx?|pptx?|xlsx?)$/.test(lower)) {
    return <FileText className="h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />;
  }
  return <FileIcon className="h-4 w-4 shrink-0 text-[#475569]" aria-hidden="true" />;
}

export function AttachmentUploadSection({
  classId,
  classLoading = false,
  items,
  onChange,
  disabled = false,
  purpose = 'MATERIAL',
  assignmentId,
  allowedExtensions,
  maxFileSizeMb,
}: Props) {
  const [isDragging, setIsDragging] = useState(false);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const startedIdsRef = useRef<Set<string>>(new Set());
  const classIdRef = useRef(classId);
  classIdRef.current = classId;
  const uploadDisabled = disabled || classLoading;

  // Prevent browser from opening dropped files anywhere on the page
  useEffect(() => {
    const prevent = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  const startUploadForItem = async (localId: string, file: File) => {
    const activeClassId = classIdRef.current.trim();
    const normAllowed = normalizeAllowedExtensions(allowedExtensions);
    const validationErr =
      purpose === 'SUBMISSION' || normAllowed.length > 0 || maxFileSizeMb
        ? validateSubmissionFileAgainstRules(file, normAllowed, maxFileSizeMb)
        : validateUploadFile(file, 'MATERIAL');
    if (validationErr) {
      onChange((prev) =>
        prev.map((it) =>
          it.localId === localId
            ? { ...it, status: 'ERROR', progress: 0, errorMessage: validationErr }
            : it,
        ),
      );
      return;
    }

    if (!activeClassId) {
      onChange((prev) =>
        prev.map((it) =>
          it.localId === localId
            ? {
                ...it,
                status: 'ERROR',
                progress: 0,
                errorMessage: 'Không xác định được lớp học để tải tệp lên. Vui lòng thử lại.',
              }
            : it,
        ),
      );
      return;
    }

    onChange((prev) =>
      prev.map((it) =>
        it.localId === localId
          ? { ...it, status: 'UPLOADING', progress: 0, errorMessage: undefined }
          : it,
      ),
    );

    try {
      const up = await presignAndUploadFile(
        activeClassId,
        purpose,
        file,
        (pct) => {
          onChange((prev) =>
            prev.map((it) =>
              it.localId === localId && it.status === 'UPLOADING'
                ? { ...it, progress: Math.min(99, pct) }
                : it,
            ),
          );
        },
        purpose === 'SUBMISSION'
          ? { assignmentId, allowedExtensions: normAllowed, maxFileSizeMb }
          : undefined,
      );

      onChange((prev) =>
        prev.map((it) =>
          it.localId === localId
            ? {
                ...it,
                status: 'SUCCESS',
                progress: 100,
                objectKey: up.objectKey,
                mimeType: up.mimeType,
                errorMessage: undefined,
                file: undefined,
              }
            : it,
        ),
      );
    } catch (err) {
      onChange((prev) =>
        prev.map((it) =>
          it.localId === localId
            ? {
                ...it,
                status: 'ERROR',
                progress: 0,
                errorMessage: err instanceof Error ? err.message : 'Tải lên thất bại.',
              }
            : it,
        ),
      );
    }
  };

  // Automatically process any WAITING items as soon as they enter the queue (and classId is ready)
  useEffect(() => {
    for (const item of items) {
      if (item.status === 'WAITING' && item.file && !startedIdsRef.current.has(item.localId)) {
        startedIdsRef.current.add(item.localId);
        void startUploadForItem(item.localId, item.file);
      }
    }
  }, [items, classId]);

  const enqueueFiles = (fileList: FileList | File[]) => {
    if (uploadDisabled) return;
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const existingFingerprints = new Set(
      items.map((it) => it.fingerprint).filter((f): f is string => Boolean(f)),
    );

    const toAdd: AttachmentUploadItem[] = [];
    for (const file of incoming) {
      const fp = `${file.name}:${file.size}:${file.lastModified}`;
      if (existingFingerprints.has(fp)) continue;
      existingFingerprints.add(fp);

      toAdd.push({
        localId: crypto.randomUUID(),
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        status: 'WAITING',
        progress: 0,
        file,
        fingerprint: fp,
      });
    }

    if (toAdd.length === 0) return;

    onChange((prev) => [...prev, ...toAdd]);
  };

  const handlePreview = async (item: AttachmentUploadItem) => {
    if (!item.objectKey || !classId) return;
    setPreviewErr(null);
    try {
      const token = useAuthStore.getState().accessToken;
      const headers = new Headers();
      if (token) headers.set('Authorization', `Bearer ${token}`);
      const res = await fetch(
        `${API_BASE_URL}/api/v1/classes/${classId}/files?objectKey=${encodeURIComponent(item.objectKey)}`,
        { headers, credentials: 'include' },
      );
      if (!res.ok) throw new Error('Không thể tải tệp. Vui lòng thử lại.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      setPreviewErr(`Không thể xem trước tệp "${item.fileName}".`);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-[#0F172A]">
          Tệp đính kèm (PDF, DOCX, PPTX, XLSX, PNG, JPG, WebP, MP4 — tối đa 50 MB/tệp)
        </span>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={uploadDisabled}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          {classLoading ? 'Đang tải lớp…' : 'Chọn tệp'}
        </Button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={normalizeAllowedExtensions(allowedExtensions).join(',') || undefined}
        disabled={uploadDisabled}
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) {
            enqueueFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      <div
        role="region"
        aria-label="Khu vực kéo thả tệp đính kèm"
        onDragEnter={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (uploadDisabled) return;
          dragDepthRef.current += 1;
          setIsDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          e.stopPropagation();
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) {
            setIsDragging(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          dragDepthRef.current = 0;
          setIsDragging(false);
          if (!uploadDisabled && e.dataTransfer?.files?.length) {
            enqueueFiles(e.dataTransfer.files);
          }
        }}
        className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
          isDragging
            ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
            : 'border-[#CBD5E1] bg-[#F8FAFC] text-[#64748B]'
        }`}
      >
        <Upload
          className={`h-6 w-6 ${isDragging ? 'text-[#1D4ED8]' : 'text-[#94A3B8]'}`}
          aria-hidden="true"
        />
        <p className="text-xs font-medium">
          {classLoading
            ? 'Đang tải thông tin lớp học...'
            : isDragging
              ? 'Thả tệp để tải lên'
              : 'Kéo thả một hoặc nhiều tệp vào đây, hoặc bấm "Chọn tệp"'}
        </p>
      </div>

      {previewErr && (
        <p className="text-xs font-medium text-[#B91C1C]">{previewErr}</p>
      )}

      {items.length > 0 && (
        <ul className="space-y-2" aria-label="Danh sách tệp đính kèm">
          {items.map((item) => {
            const canPreview =
              item.status === 'SUCCESS' &&
              Boolean(item.objectKey) &&
              (item.mimeType.startsWith('image/') ||
                item.mimeType === 'application/pdf' ||
                /\.(pdf|png|jpe?g|webp)$/i.test(item.fileName));

            return (
              <li
                key={item.localId}
                className="space-y-2 rounded-xl border border-[#E2E8F0] bg-white p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    {renderFileIcon(item.mimeType, item.fileName)}
                    <span className="truncate font-medium text-[#0F172A]">{item.fileName}</span>
                    <span className="shrink-0 text-[#64748B]">({formatBytes(item.sizeBytes)})</span>
                  </div>

                  <div className="flex items-center gap-2">
                    {item.status === 'WAITING' && (
                      <span className="text-[#64748B]">Đang chờ tải lên</span>
                    )}
                    {item.status === 'UPLOADING' && (
                      <span className="inline-flex items-center gap-1 font-medium text-[#1D4ED8]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        Đang tải lên... ({item.progress}%)
                      </span>
                    )}
                    {item.status === 'SUCCESS' && (
                      <span className="inline-flex items-center gap-1 font-medium text-[#15803D]">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Đã tải lên thành công
                      </span>
                    )}
                    {item.status === 'ERROR' && (
                      <span className="inline-flex items-center gap-1 font-medium text-[#B91C1C]">
                        <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Tải lên thất bại
                      </span>
                    )}

                    {canPreview && (
                      <button
                        type="button"
                        onClick={() => void handlePreview(item)}
                        aria-label={`Xem trước ${item.fileName}`}
                        className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] px-2 py-1 text-[11px] font-medium text-[#334155] hover:bg-[#F8FAFC]"
                      >
                        <Eye className="h-3 w-3" aria-hidden="true" />
                        Xem trước
                      </button>
                    )}

                    {item.status === 'ERROR' && item.file && !disabled && (
                      <button
                        type="button"
                        onClick={() => {
                          startedIdsRef.current.add(item.localId);
                          void startUploadForItem(item.localId, item.file!);
                        }}
                        aria-label={`Thử lại ${item.fileName}`}
                        className="inline-flex items-center gap-1 rounded border border-[#FCA5A5] bg-[#FEF2F2] px-2 py-1 text-[11px] font-medium text-[#B91C1C] hover:bg-[#FEE2E2]"
                      >
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        Thử lại
                      </button>
                    )}

                    {!disabled && (
                      <button
                        type="button"
                        aria-label={`Xóa tệp ${item.fileName}`}
                        onClick={() => {
                          startedIdsRef.current.delete(item.localId);
                          onChange((prev) => prev.filter((it) => it.localId !== item.localId));
                        }}
                        className="rounded p-1 text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                {item.status === 'UPLOADING' && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                    <div
                      className="h-full bg-[#1D4ED8] transition-all duration-150"
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>
                )}

                {item.status === 'ERROR' && item.errorMessage && (
                  <p className="text-[11px] text-[#B91C1C]">{item.errorMessage}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
