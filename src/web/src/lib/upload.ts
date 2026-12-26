import { formatUserFriendlyError } from './displayLabels';
import { API_BASE_URL, apiFetch, type Schemas } from './api-client';
import { useAuthStore } from '../stores/authStore';

const ALLOWED_EXT = new Set([
  'pdf',
  'docx',
  'pptx',
  'xlsx',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'mp4',
  'mp3',
  'wav',
  'm4a',
  'ogg',
]);
const ALLOWED_IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp']);
const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
export const MAX_MATERIAL_BYTES = 50 * 1024 * 1024;
export const MAX_SUBMISSION_BYTES = 20 * 1024 * 1024;
export const MAX_QUESTION_IMAGE_BYTES = 5 * 1024 * 1024;

export function validateQuestionImageFile(file: File): string | null {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mime = (file.type || '').toLowerCase();
  if (mime === 'image/svg+xml' || mime === 'text/html' || ext === 'svg' || ext === 'html' || ext === 'htm') {
    return 'Không cho phép tải lên tệp SVG hoặc HTML. Chỉ hỗ trợ PNG, JPG/JPEG, WebP.';
  }
  if (!ALLOWED_IMAGE_EXT.has(ext) && !ALLOWED_IMAGE_MIME.has(mime)) {
    return 'Định dạng ảnh không hỗ trợ. Chỉ chấp nhận PNG, JPG/JPEG, WebP.';
  }
  if (mime && !ALLOWED_IMAGE_MIME.has(mime)) {
    return 'Loại MIME ảnh không hợp lệ. Chỉ chấp nhận image/png, image/jpeg, image/webp.';
  }
  if (file.size <= 0 || file.size > MAX_QUESTION_IMAGE_BYTES) {
    return 'Dung lượng mỗi ảnh tối đa 5 MB.';
  }
  return null;
}

export async function uploadQuestionImage(
  classId: string,
  file: File,
  purpose: 'QUESTION' | 'SUBMISSION_IMAGE' = 'QUESTION',
): Promise<{ objectKey: string; mimeType: string; sizeBytes: number }> {
  const err = validateQuestionImageFile(file);
  if (err) throw new Error(err);

  const form = new FormData();
  form.append('file', file);

  const token = useAuthStore.getState().accessToken;
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(`${API_BASE_URL}/api/v1/classes/${classId}/${purpose === 'SUBMISSION_IMAGE' ? 'submission-images' : 'question-images'}`, {
    method: 'POST',
    headers,
    body: form,
    credentials: 'include',
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(formatUserFriendlyError(null, body?.message, res.status, 'Tải ảnh lên thất bại. Hãy thử lại.'));
  }

  return (await res.json()) as { objectKey: string; mimeType: string; sizeBytes: number };
}

export async function uploadQuestionBankMedia(
  file: File,
  kind: 'image' | 'audio',
): Promise<{ objectKey: string; mimeType: string; sizeBytes: number }> {
  if (kind === 'image') {
    const err = validateQuestionImageFile(file);
    if (err) throw new Error(err);
  } else {
    const err = validateUploadFile(file, 'MATERIAL');
    if (err) throw new Error(err);
  }

  const form = new FormData();
  form.append('file', file);

  const token = useAuthStore.getState().accessToken;
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(`${API_BASE_URL}/api/v1/questions/media`, {
    method: 'POST',
    headers,
    body: form,
    credentials: 'include',
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(formatUserFriendlyError(null, body?.message, res.status, 'Tải tệp minh họa lên thất bại.'));
  }

  return (await res.json()) as { objectKey: string; mimeType: string; sizeBytes: number };
}

export function validateUploadFile(file: File, purpose: 'MATERIAL' | 'SUBMISSION'): string | null {
  if (file.size <= 0) {
    return 'Tệp rỗng, không thể tải lên.';
  }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!ALLOWED_EXT.has(ext)) {
    return 'Định dạng không hỗ trợ. Chỉ chấp nhận PDF, DOCX, PPTX, XLSX, PNG, JPG, WebP, MP4, MP3, WAV, M4A, OGG.';
  }
  const limit = purpose === 'MATERIAL' ? MAX_MATERIAL_BYTES : MAX_SUBMISSION_BYTES;
  if (file.size > limit) {
    return purpose === 'MATERIAL'
      ? 'Dung lượng tệp vượt quá giới hạn tối đa 50 MB.'
      : 'Dung lượng bài nộp vượt quá giới hạn tối đa 20 MB.';
  }
  return null;
}

export async function presignAndUploadFile(
  classId: string,
  purpose: 'MATERIAL' | 'SUBMISSION',
  file: File,
  onProgress?: (pct: number) => void,
): Promise<{ objectKey: string; mimeType: string }> {
  const validationErr = validateUploadFile(file, purpose);
  if (validationErr) throw new Error(validationErr);

  const req: Schemas['PresignUploadRequest'] = {
    classId,
    purpose,
    fileName: file.name,
    contentType: file.type || 'application/octet-stream',
    fileSizeBytes: file.size,
  };

  const controller = new AbortController();
  const presignTimer = window.setTimeout(() => controller.abort(), 15_000);
  let presign: { objectKey: string; uploadUrl: string };
  try {
    presign = await apiFetch<{ objectKey: string; uploadUrl: string }>('/api/v1/uploads/presign', {
      method: 'POST',
      body: JSON.stringify(req),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Máy chủ không phản hồi yêu cầu cấp quyền tải lên.');
    }
    throw err;
  } finally {
    window.clearTimeout(presignTimer);
  }

  const targetUrl = presign.uploadUrl.startsWith('http')
    ? presign.uploadUrl
    : `${API_BASE_URL}${presign.uploadUrl}`;

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', targetUrl, true);
    xhr.timeout = 60_000;
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
        onProgress(pct);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new Error('Không thể tải tệp lên. Vui lòng thử lại.'));
      }
    };
    xhr.onerror = () => reject(new Error('Mất kết nối khi tải tệp lên kho lưu trữ.'));
    xhr.ontimeout = () => reject(new Error('Quá thời gian tải tệp lên máy chủ.'));
    xhr.onabort = () => reject(new Error('Đã hủy tải tệp lên.'));
    xhr.send(file);
  });

  return { objectKey: presign.objectKey, mimeType: file.type || 'application/octet-stream' };
}
