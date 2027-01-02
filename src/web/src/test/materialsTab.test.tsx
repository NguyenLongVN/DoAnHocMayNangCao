import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MaterialsTab } from '../components/class/MaterialsTab';
import * as apiClient from '../lib/api-client';
import * as uploadLib from '../lib/upload';

function renderTab() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MaterialsTab classId="c1" subjectId="s1" isTeacher readOnly={false} />
    </QueryClientProvider>,
  );
}

describe('MaterialsTab upload & optional topics', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('allows teacher to upload PDF/DOCX/PPTX/MP4 even when subject has no active topics', async () => {
    let createdPayload: Record<string, unknown> | null = null;
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/classes/c1/materials' && (!init?.method || init.method === 'GET')) {
        return [];
      }
      if (path === '/api/v1/subjects/s1/topics') {
        return [];
      }
      if (path === '/api/v1/classes/c1/materials' && init?.method === 'POST') {
        createdPayload = JSON.parse(String(init.body));
        return {
          id: 'mat-1',
          title: 'Bài giảng Chương 1',
          materialType: 'PDF',
          storageKey: 'uploads/c1/material/doc.pdf',
          scanStatus: 'PENDING',
          createdAt: '2026-12-16T07:00:00Z',
        };
      }
      return {};
    });

    vi.spyOn(uploadLib, 'presignAndUploadFile').mockResolvedValue({
      objectKey: 'uploads/c1/material/doc.pdf',
      mimeType: 'application/pdf',
    });

    renderTab();

    fireEvent.click(await screen.findByRole('button', { name: /Đăng học liệu/i }));
    fireEvent.change(screen.getByLabelText(/Tiêu đề học liệu/i), {
      target: { value: 'Bài giảng Chương 1' },
    });

    expect(screen.getByText('Chủ đề kiến thức liên quan')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Gợi ý chủ đề/i })).toBeNull();

    const pdf = new File(['%PDF-1.4 content'], 'bai1.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Chọn tệp học liệu/i), {
      target: { files: [pdf] },
    });

    expect(screen.getByText('bai1.pdf')).toBeInTheDocument();

    const submitButtons = screen.getAllByRole('button', { name: /^Đăng học liệu$/i });
    fireEvent.click(submitButtons[submitButtons.length - 1]);

    await waitFor(() => {
      expect(createdPayload).toMatchObject({
        title: 'Bài giảng Chương 1',
        materialType: 'PDF',
        storageKey: 'uploads/c1/material/doc.pdf',
        topicIds: null,
      });
    });
  });

  it('rejects files larger than 50 MB immediately and shows Vietnamese error', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue([]);
    renderTab();

    fireEvent.click(await screen.findByRole('button', { name: /Đăng học liệu/i }));
    const bigFile = new File(['x'], 'video-lon.mp4', { type: 'video/mp4' });
    Object.defineProperty(bigFile, 'size', { value: 51 * 1024 * 1024 });

    fireEvent.change(screen.getByLabelText(/Chọn tệp học liệu/i), {
      target: { files: [bigFile] },
    });

    expect(
      await screen.findByText('Dung lượng tệp vượt quá giới hạn tối đa 50 MB.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('video-lon.mp4')).toBeNull();
  });

  it('allows selecting related topics manually and submits topicIds without AI suggest button', async () => {
    let createdPayload: Record<string, unknown> | null = null;
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/classes/c1/materials' && (!init?.method || init.method === 'GET')) return [];
      if (path === '/api/v1/subjects/s1/topics') {
        return [
          { id: 't-1', name: 'Hàm số bậc nhất' },
          { id: 't-2', name: 'Đạo hàm' },
        ];
      }
      if (path === '/api/v1/classes/c1/materials' && init?.method === 'POST') {
        createdPayload = JSON.parse(String(init.body));
        return {
          id: 'mat-2',
          title: 'Tài liệu Hàm số',
          materialType: 'LINK',
          externalUrl: 'https://example.com/doc',
          scanStatus: 'CLEAN',
          createdAt: '2026-12-16T07:00:00Z',
        };
      }
      return {};
    });

    renderTab();
    fireEvent.click(await screen.findByRole('button', { name: /Đăng học liệu/i }));
    expect(screen.queryByRole('button', { name: /Gợi ý chủ đề/i })).toBeNull();

    fireEvent.change(screen.getByLabelText(/Tiêu đề học liệu/i), { target: { value: 'Tài liệu Hàm số' } });
    fireEvent.change(screen.getByLabelText(/Loại học liệu/i), { target: { value: 'LINK' } });
    fireEvent.change(screen.getByLabelText(/Đường dẫn URL/i), { target: { value: 'https://example.com/doc' } });

    const topicCheckbox = await screen.findByRole('checkbox', { name: 'Hàm số bậc nhất' });
    fireEvent.click(topicCheckbox);

    const submitButtons = screen.getAllByRole('button', { name: /^Đăng học liệu$/i });
    fireEvent.click(submitButtons[submitButtons.length - 1]);

    await waitFor(() => {
      expect(createdPayload).toMatchObject({
        title: 'Tài liệu Hàm số',
        materialType: 'LINK',
        externalUrl: 'https://example.com/doc',
        topicIds: ['t-1'],
      });
    });
  });

  it('renders STUDENT empty state without upload button', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue([]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MaterialsTab classId="c1" subjectId="s1" isTeacher={false} readOnly={false} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Chưa có học liệu')).toBeInTheDocument();
    expect(screen.getByText('Giáo viên chưa đăng tải tài liệu cho lớp học này.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Đăng học liệu/i })).toBeNull();
  });

  it('renders STUDENT materials as responsive cards with accurate badges, file types, and download action', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes/c1/materials') {
        return [
          {
            id: 'm1',
            title: 'sách tập 2',
            materialType: 'PDF',
            storageKey: 'uploads/c1/material/sach-tap-2.pdf',
            mimeType: 'application/pdf',
            scanStatus: 'CLEAN',
            createdAt: '2026-12-20T08:00:00Z',
          },
          {
            id: 'm2',
            title: 'Bài giảng trình chiếu',
            materialType: 'PDF',
            storageKey: 'uploads/c1/material/slides.pptx',
            scanStatus: 'PENDING',
            createdAt: '2026-12-21T09:00:00Z',
          },
        ];
      }
      if (path === '/api/v1/materials/m1/download') {
        return { downloadUrl: 'https://cdn.example.com/sach-tap-2.pdf' };
      }
      return {};
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MaterialsTab classId="c1" subjectId="s1" isTeacher={false} readOnly={false} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('sách tập 2')).toBeInTheDocument();
    expect(screen.getByText('PDF')).toBeInTheDocument();
    expect(screen.getByText('An toàn')).toBeInTheDocument();
    expect(screen.getByText('Trình chiếu')).toBeInTheDocument();
    expect(screen.getByText('Đang kiểm tra an toàn')).toBeInTheDocument();

    const downloadButtons = screen.getAllByRole('button', { name: /Mở \/ Tải xuống/i });
    expect(downloadButtons[0]).not.toBeDisabled();
    expect(downloadButtons[1]).toBeDisabled();

    fireEvent.click(downloadButtons[0]);
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(
        'https://cdn.example.com/sach-tap-2.pdf',
        '_blank',
        'noopener,noreferrer',
      );
    });
  });
});
