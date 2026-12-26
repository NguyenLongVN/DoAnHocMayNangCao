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
  mediaImageUrl?: string;
  mediaAudioUrl?: string;
}

export interface QuestionMediaUrls {
  imageUrl?: string;
  audioUrl?: string;
}

const RICH_PREFIX = '{"__rich":1,';
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|ogg|aac)(?:$|[?#])/i;

export function isAudioMediaUrl(url?: string | null): boolean {
  if (!url) return false;
  return AUDIO_EXT_RE.test(url.trim());
}

export function isUploadedObjectKey(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return trimmed.startsWith('uploads/') || trimmed.startsWith('question-bank/media/');
}

export function isQuestionBankMediaKey(url?: string | null): boolean {
  return Boolean(url && url.trim().startsWith('question-bank/media/'));
}

export function extractClassIdFromObjectKey(objectKey?: string | null): string {
  if (!objectKey) return '';
  const m = /^uploads\/([0-9a-f-]{36})\//i.exec(objectKey.trim());
  return m?.[1] ?? '';
}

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
          mediaImageUrl: typeof parsed.mediaImageUrl === 'string' ? parsed.mediaImageUrl : undefined,
          mediaAudioUrl: typeof parsed.mediaAudioUrl === 'string' ? parsed.mediaAudioUrl : undefined,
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
  media?: QuestionMediaUrls,
): string {
  const cleanImgUrl = media?.imageUrl?.trim() || undefined;
  const cleanAudioUrl = media?.audioUrl?.trim() || undefined;
  if (images.length === 0 && attachments.length === 0 && !cleanImgUrl && !cleanAudioUrl) {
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
    ...(cleanImgUrl ? { mediaImageUrl: cleanImgUrl } : {}),
    ...(cleanAudioUrl ? { mediaAudioUrl: cleanAudioUrl } : {}),
  };
  return JSON.stringify(payload);
}

export function hasRichContent(raw?: string | null): boolean {
  const parsed = parseRichContent(raw);
  return (
    parsed.text.trim().length > 0 ||
    parsed.images.length > 0 ||
    Boolean(parsed.mediaImageUrl?.trim()) ||
    Boolean(parsed.mediaAudioUrl?.trim())
  );
}

export function getRichContentSummary(raw?: string | null): string {
  const parsed = parseRichContent(raw);
  const text = parsed.text.trim();
  const imgCount = parsed.images.length + (parsed.mediaImageUrl?.trim() ? 1 : 0);
  const tags: string[] = [];
  if (imgCount > 0) tags.push(`${imgCount} hình ảnh`);
  if (parsed.mediaAudioUrl?.trim()) {
    tags.push(isAudioMediaUrl(parsed.mediaAudioUrl) ? 'âm thanh' : 'tệp đính kèm');
  }
  if (text && tags.length > 0) {
    return `${text} [${tags.join(', ')}]`;
  }
  if (tags.length > 0) {
    return `[Câu hỏi media: ${tags.join(', ')}]`;
  }
  return text;
}
