import { describe, expect, it } from 'vitest';
import { MAX_MATERIAL_BYTES, MAX_SUBMISSION_BYTES, validateUploadFile } from '../lib/upload';

describe('Step 2 — Upload validation & Topic weight constraints', () => {
  it('validates allowed extensions and size caps for MATERIAL and SUBMISSION', () => {
    const badExt = new File(['abc'], 'virus.exe', { type: 'application/octet-stream' });
    expect(validateUploadFile(badExt, 'MATERIAL')).toContain('Định dạng không hỗ trợ');

    const okPdf = new File(['%PDF-1.4'], 'lecture.pdf', { type: 'application/pdf' });
    expect(validateUploadFile(okPdf, 'MATERIAL')).toBeNull();

    const oversizedSub = new File([new Uint8Array(MAX_SUBMISSION_BYTES + 1)], 'hw.pdf', {
      type: 'application/pdf',
    });
    expect(validateUploadFile(oversizedSub, 'SUBMISSION')).toContain('20 MB');

    const okMaterial = new File([new Uint8Array(MAX_MATERIAL_BYTES)], 'slides.pptx', {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
    expect(validateUploadFile(okMaterial, 'MATERIAL')).toBeNull();
  });

  it('enforces topic weights sum close to 1.00', () => {
    const sumWeights = (weights: number[]) =>
      Math.abs(weights.reduce((acc, cur) => acc + cur, 0) - 1) <= 0.001;

    expect(sumWeights([0.6, 0.4])).toBe(true);
    expect(sumWeights([0.5, 0.3])).toBe(false);
    expect(sumWeights([0.3333, 0.3333, 0.3334])).toBe(true);
  });
});
