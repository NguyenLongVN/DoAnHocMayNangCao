import { formatUserFriendlyError } from './displayLabels';
import { API_BASE_URL, apiFetch } from './api-client';
import { useAuthStore } from '../stores/authStore';

const ALLOWED_EXT = new Set([
  'pdf',
  'docx',
  'doc',
  'pptx',
  'xlsx',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'zip',
  'mp4',
  'mp3',
  'wav',
  'm4a',
  'ogg',
  'py',
  'cpp',
  'c',
  'cs',
  'java',
  'ts',
  'tsx',
  'txt',
  'md',
  'csv',
  'json',
]);

const DANGEROUS_EXT = new Set([
  '.exe', '.dll', '.bat', '.cmd', '.msi', '.scr', '.com', '.pif', '.vbs', '.vbe', '.ps1', '.sh', '.elf', '.html', '.htm', '.svg',
]);

export function normalizeAllowedExtensions(raw?: string[] | null): string[] {
  if (!raw || raw.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned = item.trim().toLowerCase();
    if (!cleaned) continue;
    const withDot = cleaned.startsWith('.') ? cleaned : `.${cleaned}`;
    if (withDot.length < 2 || withDot.includes(' ') || DANGEROUS_EXT.has(withDot)) continue;
    if (!seen.has(withDot)) {
      seen.add(withDot);
      out.push(withDot);
    }
  }
  return out;
}

export function formatFileSizeDisplay(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
const ALLOWED_IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp']);
const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
export const MAX_MATERIAL_BYTES = 50 * 1024 * 1024;
export const MAX_SUBMISSION_BYTES = 20 * 1024 * 1024;
export const MAX_QUESTION_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const ALLOWED_AVATAR_EXT = new Set(['jpg', 'jpeg', 'png', 'webp']);
const ALLOWED_AVATAR_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const INVALID_AVATAR_MSG = 'Chỉ chấp nhận ảnh JPG, PNG hoặc WebP (tối đa 5 MB).';

export function validateAvatarFile(file: File): string | null {
  const ext = file.name.includes('.') ? (file.name.split('.').pop()?.toLowerCase() ?? '') : '';
  const mime = (file.type || '').toLowerCase();
  if (!ALLOWED_AVATAR_EXT.has(ext)) {
    return INVALID_AVATAR_MSG;
  }
  if (mime && !ALLOWED_AVATAR_MIME.has(mime)) {
    return INVALID_AVATAR_MSG;
  }
  if (file.size <= 0 || file.size > MAX_AVATAR_BYTES) {
    return INVALID_AVATAR_MSG;
  }
  return null;
}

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

export function validateSubmissionFileAgainstRules(
  file: File,
  allowedExtensions?: string[] | null,
  maxFileSizeMb?: number | null,
): string | null {
  if (file.size <= 0) {
    return 'Tệp rỗng, không thể tải lên.';
  }
  const rawExt = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() ?? '' : '';
  const dotExt = rawExt ? `.${rawExt}` : '';
  if (dotExt && DANGEROUS_EXT.has(dotExt)) {
    return 'Không cho phép tải lên tệp thực thi hoặc mã độc.';
  }

  const normAllowed = normalizeAllowedExtensions(allowedExtensions);
  if (normAllowed.length > 0) {
    if (!dotExt || !normAllowed.includes(dotExt)) {
      return `Tệp "${file.name}" không đúng định dạng yêu cầu. Vui lòng chọn tệp: ${normAllowed.join(', ')}.`;
    }
  } else if (!rawExt || !ALLOWED_EXT.has(rawExt)) {
    return 'Định dạng không hỗ trợ. Chỉ chấp nhận PDF, DOCX, PPTX, XLSX, PNG, JPG, WebP, ZIP, MP4, MP3, PY, CPP, CS.';
  }

  const limitBytes = maxFileSizeMb && maxFileSizeMb > 0
    ? maxFileSizeMb * 1024 * 1024
    : MAX_SUBMISSION_BYTES;
  if (file.size > limitBytes) {
    return `Dung lượng tệp "${file.name}" vượt quá giới hạn tối đa ${Math.round(limitBytes / (1024 * 1024))} MB.`;
  }
  return null;
}

/** Reject renamed documents before requesting an upload URL. The server still checks the uploaded object. */
export async function checkDocumentHeader(file: File): Promise<string | null> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext !== 'pdf' && ext !== 'docx') return null;

  const signature = ext === 'pdf' ? [0x25, 0x50, 0x44, 0x46, 0x2d] : [0x50, 0x4b, 0x03, 0x04];
  try {
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = reader.onabort = () => reject(reader.error);
      reader.readAsArrayBuffer(file.slice(0, signature.length));
    });
    return signature.every((byte, i) => bytes[i] === byte)
      ? null
      : `Nội dung tệp không đúng định dạng ${ext.toUpperCase()}. Hãy xuất lại tệp gốc thay vì đổi đuôi.`;
  } catch {
    return 'Không đọc được tệp. Hãy chọn lại tệp trên thiết bị.';
  }
}

export async function presignAndUploadFile(
  classId: string,
  purpose: 'MATERIAL' | 'SUBMISSION',
  file: File,
  onProgress?: (pct: number) => void,
  options?: {
    assignmentId?: string;
    questionId?: string;
    allowedExtensions?: string[] | null;
    maxFileSizeMb?: number | null;
  },
): Promise<{ objectKey: string; mimeType: string }> {
  const validationErr =
    purpose === 'SUBMISSION' && (options?.allowedExtensions?.length || options?.maxFileSizeMb)
      ? validateSubmissionFileAgainstRules(file, options.allowedExtensions, options.maxFileSizeMb)
      : validateUploadFile(file, purpose);
  if (validationErr) throw new Error(validationErr);
  if (purpose === 'SUBMISSION') {
    const error = await checkDocumentHeader(file);
    if (error) throw new Error(error);
  }

  const req = {
    classId,
    purpose,
    fileName: file.name,
    contentType: file.type || 'application/octet-stream',
    fileSizeBytes: file.size,
    ...(options?.assignmentId ? { assignmentId: options.assignmentId } : {}),
    ...(options?.questionId ? { questionId: options.questionId } : {}),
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
