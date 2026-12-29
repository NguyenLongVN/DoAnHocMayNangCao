import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import * as api from '../lib/api-client';
import { StudentAgenda } from '../components/class/StudentAgenda';
import { ClassBrief } from '../components/class/ClassBrief';
import { StudentLearningPathsHubPage } from '../pages/StudentLearningPathsHubPage';

function show(element: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>
    <MemoryRouter>{element}</MemoryRouter>
  </QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('shows the closest outstanding deadline, ignoring completed and past events', async () => {
  const event = (title: string, hours: number, status = 'UPCOMING') => ({
    title, eventType: 'ASSIGNMENT_DUE', className: 'Toán 11', status,
    dueAt: new Date(Date.now() + hours * 3600000).toISOString(), actionUrl: '/assignments/' + hours + '/work',
  });
  vi.spyOn(api, 'apiFetch').mockImplementation(async path =>
    path.includes('/schedule?') ? { events: [
      event('Đã nộp', 1, 'COMPLETED'), event('Đã đóng', -1), event('Bài tuần sau', 48), event('Vẽ đồ thị', 3),
    ] } : { priorityQueue: [] },
  );
  show(<StudentAgenda/>);
  expect(await screen.findByText('Vẽ đồ thị')).toBeVisible();
  expect(screen.getByRole('link', { name: /Mở bài tập/ })).toHaveAttribute('href', '/assignments/3/work');
  expect(screen.getAllByRole('listitem')).toHaveLength(7);
  expect(screen.getByRole('listitem', { current: 'date' })).toBeVisible();
});

it('keeps seven days and offers the next topic when the calendar is empty', async () => {
  vi.spyOn(api, 'apiFetch').mockImplementation(async path =>
    path.includes('/schedule?') ? { events: [] } : { priorityQueue: [{ topicName: 'Hàm số', status: 'TODO' }] },
  );
  show(<StudentAgenda/>);
  expect(await screen.findByText('Hàm số')).toBeVisible();
  expect(screen.getAllByRole('listitem')).toHaveLength(7);
  expect(screen.getByRole('link', { name: /Mở lộ trình/ })).toHaveAttribute('href', '/my-learning-paths');
});

it('offers class materials instead of a join prompt when no path has been published', async () => {
  vi.spyOn(api, 'apiFetch').mockResolvedValue({
    summary: { totalActiveClasses: 1, totalPublishedPaths: 0 }, subjects: [], priorityQueue: [],
    classes: [{ classId: 'one', className: 'Tin học 11', subjectCode: 'CS', publishedPath: null }],
  });
  show(<StudentLearningPathsHubPage/>);
  expect(await screen.findByRole('link', { name: /Tin học 11/ })).toHaveAttribute('href', '/classes/one?tab=materials');
  expect(screen.queryByText(/Tham gia lớp/)).toBeNull();
  expect(screen.queryByLabelText('Môn học')).toBeNull();
});

it('shows the actual fraction and marks only a newly confirmed completion once', async () => {
  let completed = false;
  vi.spyOn(api, 'apiFetch').mockImplementation(async (path) => {
    if (path.endsWith('/new/status')) {
      completed = true;
      return {};
    }
    const count = completed ? 2 : 1;
    const item = (itemId: string, status: string) => ({
      itemId, topicName: itemId, status, materialIds: [], estimatedMinutes: 10, itemType: 'READ_MATERIAL',
    });
    const cls = {
      classId: 'one', className: 'Toán 11', subjectId: 'math',
      publishedPath: { totalItems: 3, completedItems: count, source: 'AI', items: [
        item('old', 'DONE'), item('new', completed ? 'DONE' : 'IN_PROGRESS'), item('next', 'SKIPPED'),
      ] },
    };
    return {
      summary: { totalActiveClasses: 1, totalPublishedPaths: 1, completedItems: count, totalItems: 3 },
      subjects: [{ subjectId: 'math', subjectName: 'Toán', classes: [cls], classCount: 1 }],
      classes: [cls], priorityQueue: [],
    };
  });
  show(<StudentLearningPathsHubPage/>);
  const bar = await screen.findByRole('progressbar', { name: 'Tiến độ môn Toán' });
  expect(bar).toHaveAttribute('aria-valuemax', '3');
  expect(bar.firstElementChild).toHaveStyle({ transform: `scaleX(${1 / 3})` });
  expect(document.querySelector('[data-recent]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Hoàn thành' }));
  await waitFor(() => expect(screen.getByText('new').closest('[data-recent]')).not.toBeNull());
  expect(document.querySelectorAll('[data-recent]')).toHaveLength(1);
  expect(bar).toHaveAttribute('aria-valuenow', '2');
  expect(bar.firstElementChild).toHaveStyle({ transform: `scaleX(${2 / 3})` });
  await waitFor(() => expect(document.querySelector('[data-recent]')).toBeNull());
});

it('shows real pending work and excludes closed tests from the teacher brief', async () => {
  vi.spyOn(api, 'apiFetch').mockImplementation(async path => {
    if (path.endsWith('/overview')) return { pendingManualGrading: 2 };
    if (path.endsWith('/members')) return [{ status: 'PENDING' }, { status: 'ACTIVE' }];
    if (path.endsWith('/quizzes')) return [
      { title: 'Đã đóng', closeAt: '2020-01-01T00:00:00Z', status: 'PUBLISHED' },
      { title: 'Kiểm tra SQL', closeAt: new Date(Date.now() + 3600000).toISOString(), status: 'PUBLISHED' },
    ];
    return [];
  });
  show(<ClassBrief classId="x"/>);
  expect(await screen.findByText('2 lượt thi chờ chấm tự luận')).toBeVisible();
  expect(screen.getByText('1 yêu cầu vào lớp')).toHaveAttribute('href', '/classes/x?tab=members');
  expect(screen.getByText('Kiểm tra SQL')).toBeVisible();
  expect(screen.queryByText('Đã đóng')).toBeNull();
});
