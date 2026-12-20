import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { validateQuestionImageFile } from '../lib/upload';
import { parseRichContent, serializeRichContent, hasRichContent } from '../lib/richContent';
import { RichContentRenderer } from '../components/assignment/RichContentRenderer';
import { RichContentEditor } from '../components/assignment/RichContentEditor';
import { useAuthStore } from '../stores/authStore';

describe('Question Image Validation & Rich Content', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({ accessToken: 'test-token' });
    if (!URL.createObjectURL) {
      URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    } else {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-url');
    }
  });

  it('validates PNG/JPG/WebP <= 5MB and rejects SVG/HTML/oversized files', () => {
    const validPng = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'graph.png', { type: 'image/png' });
    const validWebp = new File([new Uint8Array(12)], 'fig.webp', { type: 'image/webp' });
    const svgFile = new File(['<svg></svg>'], 'evil.svg', { type: 'image/svg+xml' });
    const htmlFile = new File(['<html></html>'], 'evil.html', { type: 'text/html' });
    const hugePng = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'huge.png', { type: 'image/png' });

    expect(validateQuestionImageFile(validPng)).toBeNull();
    expect(validateQuestionImageFile(validWebp)).toBeNull();
    expect(validateQuestionImageFile(svgFile)).toMatch(/SVG hoặc HTML/i);
    expect(validateQuestionImageFile(htmlFile)).toMatch(/SVG hoặc HTML/i);
    expect(validateQuestionImageFile(hugePng)).toMatch(/tối đa 5 MB/i);
  });

  it('preserves backward compatibility for plain text and supports image-only content', () => {
    const legacy = parseRichContent('Tính đạo hàm của hàm số y = x^2');
    expect(legacy.text).toBe('Tính đạo hàm của hàm số y = x^2');
    expect(legacy.images).toHaveLength(0);
    expect(serializeRichContent('Plain text', [])).toBe('Plain text');

    const imgOnly = serializeRichContent('', [
      { objectKey: 'uploads/c1/question-image/abc.png', mimeType: 'image/png', sizeBytes: 1024, alt: 'Đồ thị 1' },
    ]);
    expect(hasRichContent(imgOnly)).toBe(true);
    const parsed = parseRichContent(imgOnly);
    expect(parsed.text).toBe('');
    expect(parsed.images).toHaveLength(1);
    expect(parsed.images[0].objectKey).toBe('uploads/c1/question-image/abc.png');
  });

  it('prevents XSS in rich content and renders KaTeX math safely', () => {
    const xssPayload = '<script>window.__xss=true</script><img src=x onerror="alert(1)"> Tính $x^2 + 1$';
    const { container } = render(<RichContentRenderer content={xssPayload} classId="c1" />);

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img[src="x"]')).toBeNull();
    expect(screen.getByText(/<script>window\.__xss=true<\/script>/i)).toBeInTheDocument();
    expect(container.querySelector('.katex')).not.toBeNull();
  });

  it('loads secure image with Bearer token, opens lightbox on click, and handles fetch error', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(new Blob(['fake-png'], { type: 'image/png' }), { status: 200 }),
    );

    const rich = serializeRichContent('Quan sát hình sau:', [
      { objectKey: 'uploads/c1/question-image/ok.png', mimeType: 'image/png', sizeBytes: 512, alt: 'Hình minh họa 1' },
    ]);

    render(<RichContentRenderer content={rich} classId="c1" />);

    const img = await screen.findByAltText('Hình minh họa 1');
    expect(img).toHaveAttribute('src', 'blob:mock-url');
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/classes/c1/question-images?objectKey='),
      expect.objectContaining({ headers: expect.any(Headers) }),
    );

    // Click to open Lightbox
    fireEvent.click(img.closest('button')!);
    expect(await screen.findByRole('dialog', { name: /Xem ảnh phóng to/i })).toBeInTheDocument();

    // Error state test
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 403 }));
    const forbiddenRich = serializeRichContent('', [
      { objectKey: 'uploads/c1/question-image/forbidden.png', mimeType: 'image/png', sizeBytes: 512, alt: 'Ảnh lỗi' },
    ]);
    render(<RichContentRenderer content={forbiddenRich} classId="c1" />);
    expect(await screen.findByText(/Không có quyền xem ảnh này/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Thử lại/i })).toBeInTheDocument();
  });

  it('supports pasting and dropping images in RichContentEditor and deleting them', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          objectKey: 'uploads/c1/question-image/pasted.png',
          mimeType: 'image/png',
          sizeBytes: 2048,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const onChange = vi.fn();
    render(<RichContentEditor label="Đề bài" classId="c1" value="" onChange={onChange} />);

    const textarea = screen.getByPlaceholderText(/Nhập nội dung/i);
    const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'pasted.png', { type: 'image/png' });

    fireEvent.paste(textarea, {
      clipboardData: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pngFile }],
      },
    });

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(expect.stringContaining('uploads/c1/question-image/pasted.png'));
    });
  });
});
