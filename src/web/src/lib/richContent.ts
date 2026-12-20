import type { QuestionImageRef } from '../types/assignment';

export interface AttachmentFileRef {
  objectKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface RichContentPayload {
  __rich: 1;
  text: string;
  images: QuestionImageRef[];
  attachments?: AttachmentFileRef[];
}

const RICH_PREFIX = '{"__rich":1,';

export function parseRichContent(raw?: string | null): RichContentPayload {
  if (!raw) {
    return { __rich: 1, text: '', images: [], attachments: [] };
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith(RICH_PREFIX)) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<RichContentPayload>;
      if (parsed && parsed.__rich === 1) {
        return {
          __rich: 1,
          text: typeof parsed.text === 'string' ? parsed.text : '',
          images: Array.isArray(parsed.images) ? parsed.images : [],
          attachments: Array.isArray(parsed.attachments) ? parsed.attachments : [],
        };
      }
    } catch {
      // Fallback to plain text if JSON parsing fails
    }
  }
  return { __rich: 1, text: raw, images: [], attachments: [] };
}

export function serializeRichContent(
  text: string,
  images: QuestionImageRef[],
  attachments: AttachmentFileRef[] = [],
): string {
  if (images.length === 0 && attachments.length === 0) {
    return text;
  }
  const payload: RichContentPayload = {
    __rich: 1,
    text,
    images: images.map((img, idx) => ({
      objectKey: img.objectKey,
      mimeType: img.mimeType,
      sizeBytes: img.sizeBytes,
      alt: img.alt || `Hình ${idx + 1}`,
      position: idx + 1,
    })),
    ...(attachments.length > 0 ? { attachments } : {}),
  };
  return JSON.stringify(payload);
}

export function hasRichContent(raw?: string | null): boolean {
  const parsed = parseRichContent(raw);
  return parsed.text.trim().length > 0 || parsed.images.length > 0;
}

export function getRichContentSummary(raw?: string | null): string {
  const parsed = parseRichContent(raw);
  const text = parsed.text.trim();
  if (text && parsed.images.length > 0) {
    return `${text} [${parsed.images.length} hình ảnh]`;
  }
  if (parsed.images.length > 0) {
    return `[Câu hỏi hình ảnh: ${parsed.images.length} hình]`;
  }
  return text;
}
