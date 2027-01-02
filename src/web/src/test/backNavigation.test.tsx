import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import {
  RouteHistoryTracker,
  resetNavigationHistory,
  useBackNavigation,
} from '../lib/navigation';

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="current-location">{`${loc.pathname}${loc.search}`}</div>;
}

function BackLinkPage({
  label,
  fallback,
  disallowPreviousPatterns,
}: {
  label: string;
  fallback: string;
  disallowPreviousPatterns?: RegExp[];
}) {
  const back = useBackNavigation(fallback, { disallowPreviousPatterns });
  return (
    <div>
      <h1>{label}</h1>
      <Link to={back.to} onClick={back.onClick}>
        Quay lại
      </Link>
      <button type="button" onClick={back.goBack}>
        Quay lại (Button)
      </button>
    </div>
  );
}

describe('useBackNavigation & RouteHistoryTracker', () => {
  beforeEach(() => {
    resetNavigationHistory();
    window.history.replaceState(null, '', '/');
  });

  it('returns to exact previous page A (including query params) from B instead of hardcoded fallback', async () => {
    render(
      <MemoryRouter initialEntries={['/my-schedule?week=2026-12-28']}>
        <RouteHistoryTracker />
        <LocationProbe />
        <Routes>
          <Route
            path="/my-schedule"
            element={
              <div>
                <h1>Lịch học</h1>
                <Link to="/assignments/a1/work">Mở bài tập</Link>
              </div>
            }
          />
          <Route
            path="/assignments/:assignmentId/work"
            element={<BackLinkPage label="Làm bài tập" fallback="/classes/c1?tab=assignments" />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('current-location')).toHaveTextContent('/my-schedule?week=2026-12-28');

    fireEvent.click(screen.getByRole('link', { name: 'Mở bài tập' }));
    expect(await screen.findByText('Làm bài tập')).toBeInTheDocument();

    const backLink = screen.getByRole('link', { name: 'Quay lại' });
    expect(backLink).toHaveAttribute('href', '/my-schedule?week=2026-12-28');

    fireEvent.click(backLink);
    await waitFor(() => {
      expect(screen.getByTestId('current-location')).toHaveTextContent('/my-schedule?week=2026-12-28');
    });
  });

  it('supports nested A -> B -> C -> Quay lại -> B -> Quay lại -> A', async () => {
    render(
      <MemoryRouter initialEntries={['/question-bank?subjectId=math']}>
        <RouteHistoryTracker />
        <LocationProbe />
        <Routes>
          <Route
            path="/question-bank"
            element={
              <div>
                <h1>Ngân hàng câu hỏi</h1>
                <Link to="/question-bank/q1">Chi tiết câu hỏi</Link>
              </div>
            }
          />
          <Route
            path="/question-bank/:questionId"
            element={
              <div>
                <BackLinkPage label="Chi tiết câu hỏi" fallback="/question-bank" />
                <Link to="/question-bank/q1/edit">Chỉnh sửa</Link>
              </div>
            }
          />
          <Route
            path="/question-bank/:questionId/edit"
            element={<BackLinkPage label="Chỉnh sửa câu hỏi" fallback="/question-bank" />}
          />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('link', { name: 'Chi tiết câu hỏi' }));
    expect(await screen.findByText('Chi tiết câu hỏi')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: 'Chỉnh sửa' }));
    expect(await screen.findByText('Chỉnh sửa câu hỏi')).toBeInTheDocument();

    // C -> B
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại (Button)' }));
    expect(await screen.findByText('Chi tiết câu hỏi')).toBeInTheDocument();
    expect(screen.getByTestId('current-location')).toHaveTextContent('/question-bank/q1');

    // B -> A
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại (Button)' }));
    expect(await screen.findByText('Ngân hàng câu hỏi')).toBeInTheDocument();
    expect(screen.getByTestId('current-location')).toHaveTextContent('/question-bank?subjectId=math');
  });

  it('uses safe fallback when opened directly via URL with no prior history', async () => {
    render(
      <MemoryRouter initialEntries={['/exams/e1/manage']}>
        <RouteHistoryTracker />
        <LocationProbe />
        <Routes>
          <Route
            path="/exams/:assignmentId/manage"
            element={<BackLinkPage label="Soạn đề" fallback="/classes/c1?tab=quizzes" />}
          />
          <Route path="/classes/:classId" element={<h1>Chi tiết lớp</h1>} />
        </Routes>
      </MemoryRouter>,
    );

    const backLink = screen.getByRole('link', { name: 'Quay lại' });
    expect(backLink).toHaveAttribute('href', '/classes/c1?tab=quizzes');
    fireEvent.click(backLink);

    expect(await screen.findByText('Chi tiết lớp')).toBeInTheDocument();
    expect(screen.getByTestId('current-location')).toHaveTextContent('/classes/c1?tab=quizzes');
  });

  it('never navigates back to /login or active exam room /attempts/:id', async () => {
    render(
      <MemoryRouter initialEntries={['/login', '/attempts/att-1', '/attempts/att-1/result']} initialIndex={0}>
        <RouteHistoryTracker />
        <LocationProbe />
        <Routes>
          <Route
            path="/login"
            element={
              <div>
                <Link to="/exams/e1/work">Vào bài</Link>
              </div>
            }
          />
          <Route
            path="/exams/:assignmentId/work"
            element={<BackLinkPage label="Trang bài thi" fallback="/classes/c1?tab=quizzes" />}
          />
          <Route path="/classes/:classId" element={<h1>Chi tiết lớp</h1>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('link', { name: 'Vào bài' }));
    expect(await screen.findByText('Trang bài thi')).toBeInTheDocument();

    const backLink = screen.getByRole('link', { name: 'Quay lại' });
    expect(backLink).toHaveAttribute('href', '/classes/c1?tab=quizzes');
    fireEvent.click(backLink);
    expect(await screen.findByText('Chi tiết lớp')).toBeInTheDocument();
  });

  it('skips disallowed previous routes like /question-bank/new when returning from detail page', async () => {
    render(
      <MemoryRouter initialEntries={['/question-bank?subjectId=phys']}>
        <RouteHistoryTracker />
        <LocationProbe />
        <Routes>
          <Route
            path="/question-bank"
            element={
              <div>
                <h1>Ngân hàng</h1>
                <Link to="/question-bank/new">Tạo câu hỏi</Link>
              </div>
            }
          />
          <Route
            path="/question-bank/new"
            element={
              <div>
                <Link to="/question-bank/q-new">Lưu xong</Link>
              </div>
            }
          />
          <Route
            path="/question-bank/:questionId"
            element={
              <BackLinkPage
                label="Chi tiết câu hỏi mới"
                fallback="/question-bank"
                disallowPreviousPatterns={[/^\/question-bank\/new$/, /^\/question-bank\/[^/]+(\/edit)?$/]}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('link', { name: 'Tạo câu hỏi' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Lưu xong' }));
    expect(await screen.findByText('Chi tiết câu hỏi mới')).toBeInTheDocument();

    const backLink = screen.getByRole('link', { name: 'Quay lại' });
    expect(backLink).toHaveAttribute('href', '/question-bank?subjectId=phys');
    fireEvent.click(backLink);
    expect(await screen.findByText('Ngân hàng')).toBeInTheDocument();
    expect(screen.getByTestId('current-location')).toHaveTextContent('/question-bank?subjectId=phys');
  });

  it('preserves browser history across reload via sessionStorage idx tracking', async () => {
    window.history.replaceState({ idx: 0 }, '', '/exams?tab=all');
    window.sessionStorage.setItem(
      'smartclass_nav_history_v1',
      JSON.stringify([{ idx: 0, path: '/exams?tab=all' }]),
    );
    window.history.replaceState({ idx: 1 }, '', '/exams/e1/manage');

    const spyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {});

    render(
      <MemoryRouter initialEntries={['/exams/e1/manage']}>
        <RouteHistoryTracker />
        <Routes>
          <Route
            path="/exams/:assignmentId/manage"
            element={<BackLinkPage label="Soạn đề sau reload" fallback="/classes/c1?tab=quizzes" />}
          />
        </Routes>
      </MemoryRouter>,
    );

    const backLink = screen.getByRole('link', { name: 'Quay lại' });
    expect(backLink).toHaveAttribute('href', '/exams?tab=all');
    spyBack.mockRestore();
  });
});
