import React, { useState } from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { VietnamDateTimePicker } from '../components/ui/VietnamDateTimePicker';
import { SimpleAssignmentEditorPage } from '../pages/SimpleAssignmentEditorPage';
import { vietnamInputToIso } from '../lib/vietnamTime';
import * as apiClient from '../lib/api-client';

function ControlledPicker({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <div>
      <VietnamDateTimePicker label="Hạn nộp bài tập" value={value} onChange={setValue} />
      <div data-testid="raw-value">{value}</div>
    </div>
  );
}

describe('VietnamDateTimePicker', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('displays dd/MM/yyyy HH:mm without AM/PM and enforces 24h bounds (00-23, 00-59)', () => {
    render(<ControlledPicker initial="2027-01-15T23:59" />);

    const trigger = screen.getByRole('button', { name: /Hạn nộp bài tập/i });
    expect(trigger).toHaveTextContent('15/01/2027 23:59');
    expect(trigger.textContent).not.toMatch(/AM|PM/i);

    fireEvent.click(trigger);

    const hourSelect = screen.getByLabelText('Giờ') as HTMLSelectElement;
    const minuteSelect = screen.getByLabelText('Phút') as HTMLSelectElement;

    expect(hourSelect.options.length).toBe(24);
    expect(minuteSelect.options.length).toBe(60);
    expect(Array.from(hourSelect.options).some((o) => o.value === '24')).toBe(false);
    expect(Array.from(minuteSelect.options).some((o) => o.value === '60')).toBe(false);
    expect(hourSelect.value).toBe('23');
    expect(minuteSelect.value).toBe('59');
  });

  it('supports selecting same month, another month/year, leap day 29/02/2028, and 00:00 / 12:00 / 23:59', () => {
    render(<ControlledPicker initial="2027-01-15T12:00" />);

    fireEvent.click(screen.getByRole('button', { name: /Hạn nộp bài tập/i }));

    // Switch to Feb 2028 (leap year)
    fireEvent.change(screen.getByLabelText('Chọn năm'), { target: { value: '2028' } });
    fireEvent.change(screen.getByLabelText('Chọn tháng'), { target: { value: '1' } }); // 0-indexed: 1 = Tháng 2

    const leapDayBtn = screen.getByRole('button', { name: '29/02/2028' });
    fireEvent.click(leapDayBtn);

    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('Phút'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));

    expect(screen.getByTestId('raw-value')).toHaveTextContent('2028-02-29T00:00');
    expect(screen.getByRole('button', { name: /Hạn nộp bài tập/i })).toHaveTextContent('29/02/2028 00:00');
    expect(vietnamInputToIso('2028-02-29T00:00')).toBe('2028-02-28T17:00:00.000Z');
  });

  it('handles year boundary 31/12/2026 -> 01/01/2027 and reopens with previously selected date/time', () => {
    render(<ControlledPicker initial="2026-12-31T23:59" />);

    fireEvent.click(screen.getByRole('button', { name: /Hạn nộp bài tập/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Tháng sau' }));
    expect((screen.getByLabelText('Chọn năm') as HTMLSelectElement).value).toBe('2027');
    expect((screen.getByLabelText('Chọn tháng') as HTMLSelectElement).value).toBe('0');

    fireEvent.click(screen.getByRole('button', { name: '01/01/2027' }));
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Phút'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));

    expect(screen.getByTestId('raw-value')).toHaveTextContent('2027-01-01T12:00');

    // Reopen and confirm it retains 01/01/2027 12:00
    fireEvent.click(screen.getByRole('button', { name: /Hạn nộp bài tập/i }));
    expect(screen.getByRole('button', { name: '01/01/2027' })).toHaveAttribute('aria-pressed', 'true');
    expect((screen.getByLabelText('Giờ') as HTMLSelectElement).value).toBe('12');
    expect((screen.getByLabelText('Phút') as HTMLSelectElement).value).toBe('0');
  });

  it('discards draft changes on Cancel, Escape, and outside click', () => {
    render(
      <div>
        <ControlledPicker initial="2027-01-15T23:59" />
        <button type="button">Outside target</button>
      </div>,
    );

    // 1. Cancel button
    fireEvent.click(screen.getByRole('button', { name: /Hạn nộp bài tập/i }));
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));
    expect(screen.getByTestId('raw-value')).toHaveTextContent('2027-01-15T23:59');

    // 2. Escape key
    fireEvent.click(screen.getByRole('button', { name: /Hạn nộp bài tập/i }));
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '9' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('raw-value')).toHaveTextContent('2027-01-15T23:59');

    // 3. Outside click
    fireEvent.click(screen.getByRole('button', { name: /Hạn nộp bài tập/i }));
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside target' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('raw-value')).toHaveTextContent('2027-01-15T23:59');
  });

  it('integrates with SimpleAssignmentEditorPage for editing existing deadline, saving draft, and publishing', async () => {
    let patchedPayloads: Array<Record<string, unknown>> = [];
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/classes/c1') {
        return { id: 'c1', name: 'Toán 11A1', status: 'ACTIVE', subjectId: 's1', ownerTeacherId: 't1', joinCode: 'ABC', settings: '{}', rowVersion: 1 };
      }
      if (path === '/api/v1/assignments/a1') {
        return {
          assignment: {
            id: 'a1',
            classId: 'c1',
            title: 'Bài tập Chương 1',
            assignmentType: 'HOMEWORK',
            instructions: 'Làm bài tập',
            maxScore: 100,
            dueAt: '2027-01-15T16:59:00.000Z', // 23:59 +07:00
            allowLate: true,
            status: 'DRAFT',
            rowVersion: 1,
          },
          questions: [],
        };
      }
      if (path === '/api/v1/assignments/a1' || (path === '/api/v1/assignments/a1' && init?.method === 'PATCH')) {
        patchedPayloads.push(JSON.parse(String(init?.body)));
        return { id: 'a1', classId: 'c1', status: 'DRAFT', rowVersion: 2 };
      }
      return {};
    });

    // Override properly by method
    vi.restoreAllMocks();
    patchedPayloads = [];
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/classes/c1') {
        return { id: 'c1', name: 'Toán 11A1', status: 'ACTIVE', subjectId: 's1', ownerTeacherId: 't1', joinCode: 'ABC', settings: '{}', rowVersion: 1 };
      }
      if (path === '/api/v1/assignments/a1' && (!init?.method || init.method === 'GET')) {
        return {
          assignment: {
            id: 'a1',
            classId: 'c1',
            title: 'Bài tập Chương 1',
            assignmentType: 'HOMEWORK',
            instructions: 'Làm bài tập',
            maxScore: 100,
            dueAt: '2027-01-15T16:59:00.000Z', // 23:59 +07:00
            allowLate: true,
            status: 'DRAFT',
            rowVersion: 1,
          },
          questions: [],
        };
      }
      if (path === '/api/v1/assignments/a1' && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        patchedPayloads.push(body);
        return { id: 'a1', classId: 'c1', status: body.status ?? 'DRAFT', rowVersion: 2 };
      }
      return {};
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/assignments/a1/manage']}>
          <Routes>
            <Route path="/assignments/:assignmentId/manage" element={<SimpleAssignmentEditorPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const pickerTrigger = await screen.findByRole('button', { name: /Hạn nộp bài tập/i });
    await waitFor(() => {
      expect(pickerTrigger).toHaveTextContent('15/01/2027 23:59');
    });

    // Change to 20/01/2027 18:30
    fireEvent.click(pickerTrigger);
    fireEvent.click(screen.getByRole('button', { name: '20/01/2027' }));
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '18' } });
    fireEvent.change(screen.getByLabelText('Phút'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));

    expect(pickerTrigger).toHaveTextContent('20/01/2027 18:30');

    // Save draft
    fireEvent.click(screen.getByRole('button', { name: /Lưu nháp/i }));
    await waitFor(() => {
      expect(patchedPayloads.length).toBe(1);
    });
    expect(patchedPayloads[0]).toMatchObject({
      title: 'Bài tập Chương 1',
      dueAt: '2027-01-20T11:30:00.000Z', // 18:30 +07:00
      status: 'DRAFT',
    });

    // Publish
    fireEvent.click(screen.getByRole('button', { name: /Giao bài|Xuất bản lại/i }));
    await waitFor(() => {
      expect(patchedPayloads.length).toBe(2);
    });
    expect(patchedPayloads[1]).toMatchObject({
      title: 'Bài tập Chương 1',
      dueAt: '2027-01-20T11:30:00.000Z',
      status: 'PUBLISHED',
    });
  });

  it('supports date-only and time-only modes with dd/MM/yyyy and HH:mm formatting', () => {
    function ModeTest() {
      const [d, setD] = useState('2027-02-15');
      const [t, setT] = useState('08:05');
      return (
        <div>
          <VietnamDateTimePicker mode="date" label="Ngày học" value={d} onChange={setD} />
          <VietnamDateTimePicker mode="time" label="Giờ bắt đầu" value={t} onChange={setT} />
          <span data-testid="date-out">{d}</span>
          <span data-testid="time-out">{t}</span>
        </div>
      );
    }

    render(<ModeTest />);

    const dateBtn = screen.getByRole('button', { name: /Ngày học/i });
    const timeBtn = screen.getByRole('button', { name: /Giờ bắt đầu/i });
    expect(dateBtn).toHaveTextContent('15/02/2027');
    expect(timeBtn).toHaveTextContent('08:05');

    // Date-only mode hides time dropdowns
    fireEvent.click(dateBtn);
    expect(screen.queryByLabelText('Giờ')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '20/02/2027' }));
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(screen.getByTestId('date-out')).toHaveTextContent('2027-02-20');

    // Time-only mode hides calendar and keeps 24h format
    fireEvent.click(timeBtn);
    expect(screen.queryByLabelText('Chọn tháng')).toBeNull();
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '19' } });
    fireEvent.change(screen.getByLabelText('Phút'), { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(screen.getByTestId('time-out')).toHaveTextContent('19:45');
  });
});
