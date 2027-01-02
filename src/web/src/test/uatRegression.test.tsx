import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Button } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';
import { FillBlankEditor } from '../components/question/InteractionEditors';
import { useDraftChanges } from '../hooks/useDraftChanges';
import { QuestionBankPage } from '../pages/QuestionBankPage';
import { useAuthStore } from '../stores/authStore';
import * as client from '../lib/api-client';
import { presignAndUploadFile } from '../lib/upload';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAuthStore.setState(useAuthStore.getInitialState(), true);
});

it('ignores a repeated click on a save action while keeping keyboard activation', () => {
  const save = vi.fn();
  render(<Button loading={false} onClick={save}>Lưu</Button>);
  const button = screen.getByRole('button');
  fireEvent.click(button, { detail: 1 });
  fireEvent.click(button, { detail: 2 });
  expect(save).toHaveBeenCalledTimes(1);
  fireEvent.click(button, { detail: 0 });
  expect(save).toHaveBeenCalledTimes(2);
});

it('does not mark changes made during a slow save as saved', () => {
  const { result, rerender } = renderHook((title: string) => useDraftChanges([title], true), { initialProps: 'Đề' });
  expect(result.current.dirty).toBe(false);
  rerender('Đề 1');
  const inFlight = result.current.capture();
  rerender('Đề 2');
  act(() => result.current.markSaved(inFlight));
  expect(result.current.dirty).toBe(true);
  rerender('Đề 1');
  expect(result.current.dirty).toBe(false);
});

it('dismisses a dialog on its backdrop without dismissing clicks inside', () => {
  const close = vi.fn();
  render(<Modal open title="Kiểm tra" onClose={close}><p>Nội dung</p></Modal>);
  fireEvent.click(screen.getByText('Nội dung'));
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('dialog'));
  expect(close).toHaveBeenCalledOnce();
});

it.each(['pdf', 'docx'])('rejects renamed text before requesting a %s upload URL', async ext => {
  const fetch = vi.spyOn(client, 'apiFetch');
  const file = new File(['test 123'], 'test.' + ext);
  await expect(presignAndUploadFile('c', 'SUBMISSION', file)).rejects.toThrow(/Nội dung tệp/);
  expect(fetch).not.toHaveBeenCalled();
});

it('retains the first fill-in answer while typing and adding a variant', () => {
  function Editor() {
    const [value, setValue] = useState({
      blanks: [{ id: 'b', index: 1, caseSensitive: false, acceptedAnswers: [''] }],
    });
    return <FillBlankEditor value={value} onChange={setValue} />;
  }
  render(<Editor />);
  const input = screen.getByRole('textbox');
  for (const value of ['V', 'Vi', 'Việt Nam']) {
    fireEvent.change(input, { target: { value } });
    expect(input).toHaveValue(value);
  }
  fireEvent.click(screen.getByRole('button', { name: 'Thêm biến thể' }));
  expect(screen.getAllByRole('textbox')[0]).toHaveValue('Việt Nam');
});

it('filters class questions by difficulty and clears an empty search', async () => {
  useAuthStore.setState({ user: { id: 't', fullName: 'Cô An', email: 't@example.org', sysRole: 'TEACHER', status: 'ACTIVE' } });
  vi.spyOn(client, 'apiFetch').mockImplementation(async path => {
    if (path === '/api/v1/classes') {
      return [{ id: 'cls-cs-1', subjectId: 'cs', ownerTeacherId: 't', name: 'Tin học 11A1', subjectName: 'Tin học', status: 'ACTIVE', membershipStatus: 'ACTIVE' }];
    }
    if (path === '/api/v1/subjects') return [{ id: 'cs', code: 'CS', name: 'Tin học' }];
    if (path.startsWith('/api/v1/questions?classId=')) return [
      { id: '1', type: 'SINGLE', difficulty: 1, content: 'Câu A', visibility: 'PRIVATE' },
      { id: '2', type: 'SHORT', difficulty: 2, content: 'Câu B', visibility: 'PRIVATE' },
      { id: '3', type: 'SINGLE', difficulty: 3, content: 'Câu C', visibility: 'PRIVATE' },
    ];
    return [];
  });
  render(<QueryClientProvider client={new QueryClient()}>
    <MemoryRouter><QuestionBankPage /></MemoryRouter>
  </QueryClientProvider>);
  await screen.findByText('Câu A');
  expect(screen.queryByLabelText('Phạm vi câu hỏi')).toBeNull();
  expect(screen.queryByText('Dùng chung')).toBeNull();
  expect(screen.queryByText('Riêng tư')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Khó (3+)' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Khó' }));
  expect(screen.queryByText('Câu A')).toBeNull();
  expect(screen.queryByText('Câu B')).toBeNull();
  expect(screen.getByText('Câu C')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Trung bình' }));
  expect(screen.queryByText('Câu A')).toBeNull();
  expect(screen.getByText('Câu B')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Tìm nội dung câu hỏi'), { target: { value: 'khác' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xóa bộ lọc' }));
  expect(screen.getByText('Câu A')).toBeVisible();
  expect(screen.getByText('Câu B')).toBeVisible();
  expect(screen.getByText('Câu C')).toBeVisible();
});
