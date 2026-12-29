import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ChangeClassCodeModal } from '../components/class/ChangeClassCodeModal';
import * as api from '../lib/api-client';
import { useToastStore } from '../stores/toastStore';

function renderModal(onRotated = vi.fn(), onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ChangeClassCodeModal
        open
        classId="cls-1"
        className="Tin học 11A1"
        currentCode="OLD1234"
        onClose={onClose}
        onRotated={onRotated}
      />
    </QueryClientProvider>,
  );
}

describe('ChangeClassCodeModal (Server Random Generation Only)', () => {
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    useToastStore.setState({ items: [] });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    writeText.mockClear();
  });

  it('has no manual input, shows current code with inline Copy without closing dialog', async () => {
    const onClose = vi.fn();
    renderModal(vi.fn(), onClose);

    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Tạo ngẫu nhiên/i })).toBeNull();

    expect(screen.getByText('MÃ LỚP HIỆN TẠI')).toBeInTheDocument();
    expect(screen.getByTestId('current-class-code')).toHaveTextContent('OLD1234');
    expect(screen.getByText('MÃ LỚP MỚI')).toBeInTheDocument();
    expect(screen.getByText(/Hệ thống sẽ tự động tạo mã ngẫu nhiên không trùng/)).toBeInTheDocument();
    expect(
      screen.getByText(/Mã lớp do hệ thống tự động tạo để tránh trùng lặp, có hiệu lực liên tục/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sao chép mã lớp hiện tại' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('OLD1234'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('generates server code on submit, keeps modal open, displays old vs new codes and copies new code', async () => {
    const onRotated = vi.fn();
    const onClose = vi.fn();
    const fetchSpy = vi
      .spyOn(api, 'apiFetch')
      .mockResolvedValueOnce({
        id: 'cls-1',
        joinCode: 'RND89ABC',
        joinCodeExpiresAt: null,
      })
      .mockResolvedValueOnce({
        id: 'cls-1',
        joinCode: 'XYZ234MN',
        joinCodeExpiresAt: null,
      });

    renderModal(onRotated, onClose);
    const dialog = screen.getByRole('dialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Đổi mã lớp' }));
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith('/api/v1/classes/cls-1/join-code/rotate', {
        method: 'POST',
      }),
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(onRotated).toHaveBeenCalledWith(expect.objectContaining({ joinCode: 'RND89ABC' }));

    expect(screen.getByText('MÃ LỚP CŨ')).toBeInTheDocument();
    expect(screen.getByTestId('current-class-code')).toHaveTextContent('OLD1234');
    expect(screen.getByTestId('new-class-code')).toHaveTextContent('RND89ABC');
    expect(screen.getByRole('status')).toHaveTextContent('Đã đổi mã lớp thành công');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Sao chép mã lớp mới' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('RND89ABC'));

    // Rotating again moves previous new code to MÃ LỚP CŨ
    fireEvent.click(within(dialog).getByRole('button', { name: 'Đổi mã lớp' }));
    await waitFor(() => expect(screen.getByTestId('new-class-code')).toHaveTextContent('XYZ234MN'));
    expect(screen.getByTestId('current-class-code')).toHaveTextContent('RND89ABC');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Đóng' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows server error inline without closing modal', async () => {
    vi.spyOn(api, 'apiFetch').mockRejectedValue(
      Object.assign(new Error('Lớp đã lưu trữ.'), {
        statusCode: 409,
        errorCode: 'CLASS_ARCHIVED',
        requestId: 'req-1',
      }),
    );

    renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Đổi mã lớp' }));

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
