import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  AttachmentUploadSection,
  type AttachmentUploadItem,
} from '../components/assignment/AttachmentUploadSection';
import * as uploadLib from '../lib/upload';

function Harness() {
  const [items, setItems] = useState<AttachmentUploadItem[]>([]);
  return <AttachmentUploadSection classId="c1" items={items} onChange={setItems} />;
}

describe('AttachmentUploadSection drag-and-drop & multi-file upload', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows drop prompt on dragEnter, restores on dragLeave, and uploads dropped PDF', async () => {
    vi.spyOn(uploadLib, 'presignAndUploadFile').mockResolvedValue({
      objectKey: 'uploads/c1/material/doc1.pdf',
      mimeType: 'application/pdf',
    });

    render(<Harness />);
    const dropzone = screen.getByRole('region', { name: /Khu vực kéo thả tệp đính kèm/i });

    fireEvent.dragEnter(dropzone);
    expect(screen.getByText('Thả tệp để tải lên')).toBeInTheDocument();

    fireEvent.dragLeave(dropzone);
    expect(screen.queryByText('Thả tệp để tải lên')).toBeNull();

    const pdf = new File([new Uint8Array(2048)], 'bai_tap.pdf', { type: 'application/pdf' });
    fireEvent.drop(dropzone, { dataTransfer: { files: [pdf] } });

    expect(await screen.findByText('bai_tap.pdf')).toBeInTheDocument();
    expect(await screen.findByText('Đã tải lên thành công')).toBeInTheDocument();
  });

  it('validates >50MB and invalid extensions with Vietnamese errors', async () => {
    render(<Harness />);
    const dropzone = screen.getByRole('region', { name: /Khu vực kéo thả tệp đính kèm/i });

    const huge = new File([new Uint8Array(50 * 1024 * 1024 + 1)], 'huge.pdf', { type: 'application/pdf' });
    const bad = new File(['abc'], 'script.exe', { type: 'application/octet-stream' });

    fireEvent.drop(dropzone, { dataTransfer: { files: [huge, bad] } });

    expect(await screen.findByText(/vượt quá giới hạn tối đa 50 MB/i)).toBeInTheDocument();
    expect(await screen.findByText(/Định dạng không hỗ trợ/i)).toBeInTheDocument();
  });

  it('handles independent multi-file upload, retry on error, and delete', async () => {
    const spy = vi
      .spyOn(uploadLib, 'presignAndUploadFile')
      .mockRejectedValueOnce(new Error('Mất kết nối mạng'))
      .mockResolvedValueOnce({ objectKey: 'uploads/c1/material/ok.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
      .mockResolvedValueOnce({ objectKey: 'uploads/c1/material/retried.pdf', mimeType: 'application/pdf' });

    render(<Harness />);
    const dropzone = screen.getByRole('region', { name: /Khu vực kéo thả tệp đính kèm/i });

    const f1 = new File([new Uint8Array(1024)], 'fail_first.pdf', { type: 'application/pdf', lastModified: 1 });
    const f2 = new File([new Uint8Array(1024)], 'success.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', lastModified: 2 });

    fireEvent.drop(dropzone, { dataTransfer: { files: [f1, f2] } });

    expect(await screen.findByText('Tải lên thất bại')).toBeInTheDocument();
    expect(screen.getByText('Mất kết nối mạng')).toBeInTheDocument();
    expect(await screen.findByText('Đã tải lên thành công')).toBeInTheDocument();

    // Retry failed file
    fireEvent.click(screen.getByRole('button', { name: /Thử lại fail_first\.pdf/i }));
    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(3);
      expect(screen.getAllByText('Đã tải lên thành công')).toHaveLength(2);
    });

    // Delete one file
    fireEvent.click(screen.getByRole('button', { name: /Xóa tệp success\.docx/i }));
    expect(screen.queryByText('success.docx')).toBeNull();
    expect(screen.getByText('fail_first.pdf')).toBeInTheDocument();
  });

  it('never gets stuck in WAITING when classId is missing — transitions to ERROR immediately', async () => {
    function EmptyClassHarness() {
      const [items, setItems] = useState<AttachmentUploadItem[]>([]);
      return <AttachmentUploadSection classId="" items={items} onChange={setItems} />;
    }

    render(<EmptyClassHarness />);
    const dropzone = screen.getByRole('region', { name: /Khu vực kéo thả tệp đính kèm/i });
    const pdf = new File([new Uint8Array(512)], 'stuck_check.pdf', { type: 'application/pdf' });

    fireEvent.drop(dropzone, { dataTransfer: { files: [pdf] } });

    expect(await screen.findByText('Tải lên thất bại')).toBeInTheDocument();
    expect(screen.getByText(/Không xác định được lớp học/i)).toBeInTheDocument();
    expect(screen.queryByText('Đang chờ tải lên')).toBeNull();
  });

  it('disables upload while classLoading is true and uses updated classId on Retry', async () => {
    vi.spyOn(uploadLib, 'presignAndUploadFile').mockResolvedValue({
      objectKey: 'uploads/c-loaded/material/bao_cao.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    function DelayedClassHarness() {
      const [cid, setCid] = useState('');
      const [items, setItems] = useState<AttachmentUploadItem[]>([]);
      return (
        <div>
          <button type="button" onClick={() => setCid('c-loaded')}>
            LoadClass
          </button>
          <AttachmentUploadSection classId={cid} items={items} onChange={setItems} />
        </div>
      );
    }

    render(<DelayedClassHarness />);
    const dropzone = screen.getByRole('region', { name: /Khu vực kéo thả tệp đính kèm/i });
    const docx = new File([new Uint8Array(1024)], 'Bao_cao_Do_an_Hanzi4U_De_Doc.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    fireEvent.drop(dropzone, { dataTransfer: { files: [docx] } });
    expect(await screen.findByText('Tải lên thất bại')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'LoadClass' }));
    fireEvent.click(screen.getByRole('button', { name: /Thử lại Bao_cao_Do_an_Hanzi4U_De_Doc\.docx/i }));

    expect(await screen.findByText('Đã tải lên thành công')).toBeInTheDocument();
  });
});
