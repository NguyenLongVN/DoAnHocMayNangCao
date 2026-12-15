import { API_BASE_URL, apiFetch, type Schemas } from './api-client';

const ALLOWED_EXT = new Set(['pdf', 'docx', 'pptx', 'xlsx', 'png', 'jpg', 'jpeg', 'mp4']);
export const MAX_MATERIAL_BYTES = 50 * 1024 * 1024;
export const MAX_SUBMISSION_BYTES = 20 * 1024 * 1024;

export function validateUploadFile(file: File, purpose: 'MATERIAL' | 'SUBMISSION'): string | null {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!ALLOWED_EXT.has(ext)) {
    return 'Định dạng không hỗ trợ. Chỉ chấp nhận PDF, DOCX, PPTX, XLSX, PNG, JPG, MP4.';
  }
  const limit = purpose === 'MATERIAL' ? MAX_MATERIAL_BYTES : MAX_SUBMISSION_BYTES;
  if (file.size <= 0 || file.size > limit) {
    return purpose === 'MATERIAL'
      ? 'Dung lượng học liệu tối đa 50 MB.'
      : 'Dung lượng bài nộp tối đa 20 MB.';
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

  const presign = await apiFetch<{ objectKey: string; uploadUrl: string }>('/api/v1/uploads/presign', {
    method: 'POST',
    body: JSON.stringify(req),
  });

  const targetUrl = presign.uploadUrl.startsWith('http')
    ? presign.uploadUrl
    : `${API_BASE_URL}${presign.uploadUrl}`;

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', targetUrl, true);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new Error(`Tải tệp lên thất bại (HTTP ${xhr.status}).`));
      }
    };
    xhr.onerror = () => reject(new Error('Mất kết nối khi tải tệp lên kho lưu trữ.'));
    xhr.send(file);
  });

  return { objectKey: presign.objectKey, mimeType: file.type || 'application/octet-stream' };
}
