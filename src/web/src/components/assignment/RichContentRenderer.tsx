import { formatUserFriendlyError } from '../../lib/displayLabels';
import React, { useEffect, useMemo, useState } from 'react';
import katex from 'katex';
import { AlertCircle, ExternalLink, FileAudio, Paperclip, RefreshCw, X, ZoomIn } from 'lucide-react';
import { API_BASE_URL } from '../../lib/api-client';
import {
  extractClassIdFromObjectKey,
  isAudioMediaUrl,
  isQuestionBankMediaKey,
  isUploadedObjectKey,
  parseRichContent,
} from '../../lib/richContent';
import { useAuthStore } from '../../stores/authStore';
import type { QuestionImageRef } from '../../types/assignment';

const blobUrlCache = new Map<string, string>();

interface SecureImageProps {
  classId: string;
  image: QuestionImageRef;
  compact?: boolean;
  onZoom: (url: string, alt: string) => void;
}

function SecureQuestionImage({ classId, image, compact, onZoom }: SecureImageProps) {
  const token = useAuthStore((s) => s.accessToken);
  const effectiveClassId = classId || extractClassIdFromObjectKey(image.objectKey);
  const cacheKey = `${effectiveClassId}:${image.objectKey}`;
  const [src, setSrc] = useState<string | null>(() => blobUrlCache.get(cacheKey) ?? null);
  const [loading, setLoading] = useState<boolean>(() => !blobUrlCache.has(cacheKey));
  const [error, setError] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    const cached = blobUrlCache.get(cacheKey);
    if (cached) {
      setSrc(cached);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const url = isQuestionBankMediaKey(image.objectKey)
      ? `${API_BASE_URL}/api/v1/questions/media?objectKey=${encodeURIComponent(image.objectKey)}`
      : `${API_BASE_URL}/api/v1/classes/${effectiveClassId}/question-images?objectKey=${encodeURIComponent(image.objectKey)}`;
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);

    fetch(url, { headers, credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(res.status === 403 ? 'Không có quyền xem ảnh này.' : 'Không thể tải tệp. Vui lòng thử lại.');
        }
        return res.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        const objUrl = URL.createObjectURL(blob);
        blobUrlCache.set(cacheKey, objUrl);
        setSrc(objUrl);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(formatUserFriendlyError(null, err instanceof Error ? err.message : null, undefined, 'Không thể tải hình ảnh.'));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, effectiveClassId, image.objectKey, token, retrySeq]);

  const altText = image.alt || 'Hình ảnh câu hỏi';

  if (loading) {
    return (
      <div
        className={`animate-pulse rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] ${
          compact ? 'h-24 w-36' : 'h-40 w-64'
        }`}
        aria-label="Đang tải hình ảnh"
      />
    );
  }

  if (error || !src) {
    return (
      <div className="inline-flex items-center gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
        <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{error || 'Tải ảnh thất bại.'}</span>
        <button
          type="button"
          onClick={() => setRetrySeq((n) => n + 1)}
          className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 font-medium text-[#991B1B] shadow-xs hover:bg-[#FEE2E2]"
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          Thử lại
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onZoom(src, altText)}
      className="group relative inline-block overflow-hidden rounded-lg border border-[#E2E8F0] bg-white text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
      title="Nhấn để phóng to ảnh"
    >
      <img
        src={src}
        alt={altText}
        className={`${compact ? 'max-h-36' : 'max-h-72'} w-auto max-w-full object-contain`}
      />
      <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white opacity-0 transition group-hover:opacity-100">
        <ZoomIn className="h-3 w-3" aria-hidden="true" />
        Phóng to
      </span>
    </button>
  );
}

function renderMathTextSegments(text: string): React.ReactNode[] {
  // Split by $$...$$ (display) or $...$ (inline)
  const regex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
  const parts = text.split(regex);

  return parts.map((part, idx) => {
    if (part.startsWith('$$') && part.endsWith('$$') && part.length > 4) {
      const expr = part.slice(2, -2).trim();
      const html = katex.renderToString(expr, {
        displayMode: true,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
      return <div key={idx} className="my-1.5 overflow-x-auto" dangerouslySetInnerHTML={{ __html: html }} />;
    }
    if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
      const expr = part.slice(1, -1).trim();
      const html = katex.renderToString(expr, {
        displayMode: false,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
      return <span key={idx} dangerouslySetInnerHTML={{ __html: html }} />;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

interface QuestionAudioOrFileProps {
  classId: string;
  url: string;
}

export function QuestionAudioOrFilePreview({ classId, url }: QuestionAudioOrFileProps) {
  const token = useAuthStore((s) => s.accessToken);
  const isUploaded = isUploadedObjectKey(url);
  const effectiveClassId = classId || extractClassIdFromObjectKey(url);
  const cacheKey = `file:${effectiveClassId}:${url}`;
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() =>
    isUploaded ? (blobUrlCache.get(cacheKey) ?? null) : url,
  );
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!isUploaded) {
      setResolvedSrc(url);
      setError(false);
      return;
    }
    const cached = blobUrlCache.get(cacheKey);
    if (cached) {
      setResolvedSrc(cached);
      setError(false);
      return;
    }
    let cancelled = false;
    setError(false);
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const mediaEndpoint = isQuestionBankMediaKey(url)
      ? `${API_BASE_URL}/api/v1/questions/media?objectKey=${encodeURIComponent(url)}`
      : `${API_BASE_URL}/api/v1/classes/${effectiveClassId}/files?objectKey=${encodeURIComponent(url)}`;
    fetch(mediaEndpoint, {
      headers,
      credentials: 'include',
    })
      .then((res) => {
        if (!res.ok) throw new Error('fetch failed');
        return res.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        const objUrl = URL.createObjectURL(blob);
        blobUrlCache.set(cacheKey, objUrl);
        setResolvedSrc(objUrl);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, effectiveClassId, isUploaded, token, url]);

  if (isAudioMediaUrl(url)) {
    if (error) {
      return <p className="text-xs text-rose-600">Không tải được tệp âm thanh.</p>;
    }
    if (!resolvedSrc) {
      return <div className="h-9 w-full max-w-sm animate-pulse rounded-lg bg-slate-100" />;
    }
    return (
      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
        <FileAudio className="h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true" />
        <audio controls preload="metadata" src={resolvedSrc} className="h-8 w-full max-w-md" />
      </div>
    );
  }

  const fileName = url.split('/').pop()?.split('?')[0] || 'Tệp minh họa';
  return resolvedSrc ? (
    <a
      href={resolvedSrc}
      target="_blank"
      rel="noopener noreferrer"
      download={isUploaded ? fileName : undefined}
      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50"
    >
      <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="max-w-[260px] truncate">{fileName}</span>
      <ExternalLink className="h-3 w-3 opacity-70" aria-hidden="true" />
    </a>
  ) : null;
}

interface RichContentRendererProps {
  content?: string | null;
  images?: QuestionImageRef[];
  classId: string;
  compact?: boolean;
  className?: string;
}

export function RichContentRenderer({
  content,
  images: extraImages,
  classId,
  compact = false,
  className = '',
}: RichContentRendererProps) {
  const [zoomed, setZoomed] = useState<{ url: string; alt: string } | null>(null);

  const parsed = useMemo(() => parseRichContent(content), [content]);
  const externalImageUrl = parsed.mediaImageUrl && !isUploadedObjectKey(parsed.mediaImageUrl) ? parsed.mediaImageUrl : null;
  const allImages = useMemo(() => {
    const mediaUploaded: QuestionImageRef[] =
      parsed.mediaImageUrl && isUploadedObjectKey(parsed.mediaImageUrl)
        ? [{ objectKey: parsed.mediaImageUrl, mimeType: 'image/png', sizeBytes: 0, alt: 'Hình minh họa' }]
        : [];
    const merged = [...parsed.images, ...mediaUploaded, ...(extraImages ?? [])];
    return merged.filter((img) => Boolean(img?.objectKey));
  }, [parsed.images, parsed.mediaImageUrl, extraImages]);

  useEffect(() => {
    if (!zoomed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomed(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomed]);

  return (
    <div className={`space-y-2 ${className}`}>
      {parsed.text.trim().length > 0 && (
        <div className="whitespace-pre-wrap break-words text-sm text-[#0F172A]">
          {renderMathTextSegments(parsed.text)}
        </div>
      )}

      {(allImages.length > 0 || externalImageUrl) && (
        <div className="flex flex-wrap gap-2.5">
          {allImages.map((img, idx) => (
            <SecureQuestionImage
              key={`${img.objectKey}-${idx}`}
              classId={classId}
              image={img}
              compact={compact}
              onZoom={(url, alt) => setZoomed({ url, alt })}
            />
          ))}
          {externalImageUrl && (
            <button
              type="button"
              onClick={() => setZoomed({ url: externalImageUrl, alt: 'Hình ảnh minh họa' })}
              className="group relative inline-block overflow-hidden rounded-lg border border-[#E2E8F0] bg-white text-left"
              title="Nhấn để phóng to ảnh"
            >
              <img
                src={externalImageUrl}
                alt="Hình ảnh minh họa"
                className={`${compact ? 'max-h-36' : 'max-h-72'} w-auto max-w-full object-contain`}
              />
            </button>
          )}
        </div>
      )}

      {parsed.mediaAudioUrl && (
        <QuestionAudioOrFilePreview classId={classId} url={parsed.mediaAudioUrl} />
      )}

      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh phóng to"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setZoomed(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-[95vw] overflow-auto rounded-xl bg-white p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              aria-label="Đóng ảnh phóng to"
              onClick={() => setZoomed(null)}
              className="absolute top-2 right-2 rounded-full bg-black/70 p-1.5 text-white hover:bg-black"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            <img
              src={zoomed.url}
              alt={zoomed.alt}
              className="max-h-[82vh] w-auto max-w-full object-contain"
            />
            {zoomed.alt && (
              <p className="mt-2 text-center text-xs text-[#475569]">{zoomed.alt}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
