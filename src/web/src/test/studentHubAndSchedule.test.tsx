import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  StudentLearningPathsHubPage,
  type StudentLearningPathsOverviewDto,
} from '../pages/StudentLearningPathsHubPage';
import {
  StudentSchedulePage,
  type StudentScheduleResponseDto,
} from '../pages/StudentSchedulePage';
import * as apiClient from '../lib/api-client';

function wrap(node: React.ReactNode, initialPath = '/') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialPath]}>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const sampleOverview: StudentLearningPathsOverviewDto = {
  summary: {
    totalActiveClasses: 2,
    totalSubjects: 2,
    totalPublishedPaths: 2,
    totalItems: 3,
    completedItems: 1,
    completionRate: 33.3,
    totalEstimatedMinutesRemaining: 45,
    gapTopicsCount: 1,
    shakyTopicsCount: 1,
    strongTopicsCount: 2,
  },
  subjects: [
    {
      subjectId: 'sub-cs',
      subjectCode: 'CS',
      subjectName: 'Tin học',
      avgMastery: 0.45,
      classCount: 1,
      remainingItemsCount: 1,
      classes: [
        {
          classId: 'cls-cs',
          className: 'Tin học 11A1',
          subjectId: 'sub-cs',
          subjectCode: 'CS',
          subjectName: 'Tin học',
          teacherName: 'Thầy Tuấn',
          publishedPath: {
            pathId: 'lp-cs',
            title: 'Lộ trình CS',
            summary: 'Ôn lại khóa ngoại trước khi học SQL JOIN.',
            publishedAt: '2026-12-20T08:00:00Z',
            source: 'AI',
            totalItems: 2,
            completedItems: 1,
            items: [
              {
                itemId: 'item-cs-1',
                topicId: 'top-key',
                topicName: 'Bảng, Khóa chính và Khóa ngoại',
                itemType: 'REVIEW_MATERIAL',
                status: 'TODO',
                estimatedMinutes: 25,
                reason: 'Bổ sung kiến thức gốc',
                materialIds: ['mat-1'],
                materialTitle: 'Bài giảng Khóa ngoại',
                hasPractice: true,
                targetQuizId: null,
                priorityOrder: 1,
                completedAt: null,
              },
              {
                itemId: 'item-cs-2',
                topicId: 'top-os',
                topicName: 'Hệ điều hành',
                itemType: 'PRACTICE_QUIZ',
                status: 'DONE',
                estimatedMinutes: 15,
                reason: 'Đã ôn tập xong',
                materialIds: [],
                hasPractice: false,
                targetQuizId: null,
                priorityOrder: 2,
                completedAt: '2026-12-21T08:00:00Z',
              },
            ],
          },
        },
      ],
    },
    {
      subjectId: 'sub-math',
      subjectCode: 'MATH',
      subjectName: 'Toán học',
      avgMastery: 0.65,
      classCount: 1,
      remainingItemsCount: 1,
      classes: [
        {
          classId: 'cls-math',
          className: 'Toán 11A1',
          subjectId: 'sub-math',
          subjectCode: 'MATH',
          subjectName: 'Toán học',
          teacherName: 'Thầy Tuấn',
          publishedPath: {
            pathId: 'lp-math',
            title: 'Lộ trình Toán',
            summary: 'Luyện tập phương trình bậc nhất.',
            publishedAt: '2026-12-20T09:00:00Z',
            source: 'AI',
            totalItems: 1,
            completedItems: 0,
            items: [
              {
                itemId: 'item-math-1',
                topicId: 'top-eq',
                topicName: 'Phương trình bậc nhất',
                itemType: 'PRACTICE_QUIZ',
                status: 'IN_PROGRESS',
                estimatedMinutes: 20,
                reason: 'Ôn phương trình',
                materialIds: [],
                hasPractice: true,
                targetQuizId: null,
                priorityOrder: 1,
                completedAt: null,
              },
            ],
          },
        },
      ],
    },
  ],
  classes: [
    {
      classId: 'cls-cs',
      className: 'Tin học 11A1',
      subjectId: 'sub-cs',
      subjectCode: 'CS',
      subjectName: 'Tin học',
      teacherName: 'Thầy Tuấn',
      publishedPath: null,
    },
    {
      classId: 'cls-math',
      className: 'Toán 11A1',
      subjectId: 'sub-math',
      subjectCode: 'MATH',
      subjectName: 'Toán học',
      teacherName: 'Thầy Tuấn',
      publishedPath: null,
    },
  ],
  priorityQueue: [
    {
      itemId: 'item-cs-1',
      classId: 'cls-cs',
      className: 'Tin học 11A1',
      subjectId: 'sub-cs',
      subjectCode: 'CS',
      subjectName: 'Tin học',
      topicId: 'top-key',
      topicName: 'Bảng, Khóa chính và Khóa ngoại',
      masteryScore: 0.28,
      masteryStatus: 'GAP',
      itemType: 'REVIEW_MATERIAL',
      status: 'TODO',
      estimatedMinutes: 25,
      reason: 'Bổ sung kiến thức gốc',
      materialIds: ['mat-1'],
      hasPractice: true,
    },
  ],
};

describe('StudentLearningPathsHubPage & StudentSchedulePage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders empty state with join-class link when student has no active classes', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      summary: {
        totalActiveClasses: 0,
        totalSubjects: 0,
        totalPublishedPaths: 0,
        totalItems: 0,
        completedItems: 0,
        completionRate: 0,
        totalEstimatedMinutesRemaining: 0,
        gapTopicsCount: 0,
        shakyTopicsCount: 0,
        strongTopicsCount: 0,
      },
      subjects: [],
      classes: [],
      priorityQueue: [],
    } satisfies StudentLearningPathsOverviewDto);

    wrap(<StudentLearningPathsHubPage />);

    expect(await screen.findByText('Bạn chưa tham gia lớp học nào')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tham gia lớp bằng mã lớp' })).toHaveAttribute('href', '/classes');
  });

  it('renders multi-subject overview and filters by subject', async () => {
    const fetchSpy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path.includes('subjectId=sub-math')) {
        return {
          ...sampleOverview,
          subjects: [sampleOverview.subjects[1]],
          priorityQueue: [],
        };
      }
      return sampleOverview;
    });

    wrap(<StudentLearningPathsHubPage />);

    expect(await screen.findByText('Ưu tiên học ngay')).toBeInTheDocument();
    expect(screen.getByText('33.3%')).toBeInTheDocument();
    expect(screen.getByText('45 phút')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tin học' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Toán học' })).toBeInTheDocument();

    const subjSelect = screen.getByLabelText('Môn học') as HTMLSelectElement;
    expect(await screen.findByRole('option', { name: 'Toán học' })).toBeInTheDocument();
    fireEvent.change(subjSelect, { target: { value: 'sub-math' } });
    expect(subjSelect.value).toBe('sub-math');

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(expect.stringContaining('subjectId=sub-math'));
      expect(screen.queryByRole('heading', { name: 'Tin học' })).toBeNull();
      expect(screen.getByRole('heading', { name: 'Toán học' })).toBeInTheDocument();
    });

    fireEvent.change(subjSelect, { target: { value: '' } });
    expect(subjSelect.value).toBe('');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Tin học' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Toán học' })).toBeInTheDocument();
    });
  });

  it('switches StudentSchedulePage between Weekly calendar and Agenda timeline', async () => {
    const todayIso = new Date().toISOString();
    const mockSchedule: StudentScheduleResponseDto = {
      from: todayIso,
      to: todayIso,
      events: [
        {
          id: 'quiz:1',
          eventType: 'QUIZ_WINDOW',
          title: 'Kiểm tra giữa kỳ Tin 11',
          classId: 'cls-cs',
          className: 'Tin học 11A1',
          subjectId: 'sub-cs',
          subjectName: 'Tin học',
          startAt: todayIso,
          endAt: todayIso,
          dueAt: todayIso,
          status: 'OPEN_NOW',
          estimatedMinutes: null,
          actionUrl: '/classes/cls-cs?tab=quizzes',
        },
        {
          id: 'study:1',
          eventType: 'STUDY_PLAN',
          title: 'Ôn tập: Phương trình bậc nhất',
          classId: 'cls-math',
          className: 'Toán 11A1',
          subjectId: 'sub-math',
          subjectName: 'Toán học',
          startAt: todayIso,
          endAt: todayIso,
          dueAt: null,
          status: 'TODO',
          estimatedMinutes: 25,
          actionUrl: '/classes/cls-math/my-learning-path',
        },
      ],
    };

    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue(mockSchedule);

    wrap(<StudentSchedulePage />);

    // Weekly view is default
    expect(await screen.findByText('Kiểm tra giữa kỳ Tin 11')).toBeInTheDocument();
    expect(screen.getByText('Thứ 2')).toBeInTheDocument();
    expect(screen.getByText('Chủ nhật')).toBeInTheDocument();
    expect(screen.queryByText('QUIZ_WINDOW')).toBeNull();

    // Switch to Agenda timeline
    fireEvent.click(screen.getByRole('button', { name: /Dòng thời gian/i }));
    expect(await screen.findByRole('heading', { name: 'Hôm nay' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sắp tới trong tuần' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tuần sau' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Làm bài ngay' })).toHaveAttribute(
      'href',
      '/classes/cls-cs?tab=quizzes',
    );
  });

  it('opens month calendar Date Picker, selects 31/12/2026 -> week 28/12 – 03/01, handles leap year, preserves filters, and syncs with nav buttons', async () => {
    const fetchSpy = vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      from: '2026-12-28T00:00:00Z',
      to: '2027-01-11T00:00:00Z',
      events: [
        {
          id: 'quiz:1',
          eventType: 'QUIZ_WINDOW',
          title: 'Kiểm tra cuối năm',
          classId: 'cls-cs',
          className: 'Tin học 11A1',
          subjectId: 'sub-cs',
          subjectName: 'Tin học',
          startAt: '2026-12-30T08:00:00+07:00',
          endAt: '2026-12-30T10:00:00+07:00',
          dueAt: '2026-12-30T10:00:00+07:00',
          status: 'OPEN_NOW',
          estimatedMinutes: null,
          actionUrl: '/classes/cls-cs?tab=quizzes',
        },
      ],
    } satisfies StudentScheduleResponseDto);

    wrap(<StudentSchedulePage />);
    expect(await screen.findByText('Kiểm tra cuối năm')).toBeInTheDocument();

    // Apply eventType filter
    fireEvent.change(screen.getByLabelText('Loại sự kiện'), { target: { value: 'QUIZ_WINDOW' } });

    // Open month calendar Date Picker
    const weekBtn = screen.getByRole('button', { name: 'Chọn tuần' });
    fireEvent.click(weekBtn);
    expect(screen.getByRole('dialog', { name: 'Lịch chọn tuần' })).toBeInTheDocument();
    expect(screen.getByText('T2')).toBeInTheDocument();
    expect(screen.getByText('CN')).toBeInTheDocument();

    // Escape closes Date Picker
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Lịch chọn tuần' })).toBeNull();

    // Re-open, select month 12 / year 2026, click day 31/12/2026 -> week 28/12 - 03/01
    fireEvent.click(weekBtn);
    fireEvent.change(screen.getByLabelText('Chọn năm'), { target: { value: '2026' } });
    fireEvent.change(screen.getByLabelText('Chọn tháng'), { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: '31/12/2026' }));

    expect(screen.queryByRole('dialog', { name: 'Lịch chọn tuần' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Chọn tuần' })).toHaveTextContent('Tuần 28/12 – 03/01');
    expect((screen.getByLabelText('Loại sự kiện') as HTMLSelectElement).value).toBe('QUIZ_WINDOW');

    // Verify leap-year Feb 2024 (29/02/2024 -> week 26/02 - 03/03)
    fireEvent.click(screen.getByRole('button', { name: 'Chọn tuần' }));
    fireEvent.change(screen.getByLabelText('Chọn năm'), { target: { value: '2024' } });
    fireEvent.change(screen.getByLabelText('Chọn tháng'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: '29/02/2024' }));
    expect(screen.getByRole('button', { name: 'Chọn tuần' })).toHaveTextContent('Tuần 26/02 – 03/03');

    // Sync with Tuần sau (04/03 - 10/03) and Tuần trước (back to 26/02 - 03/03)
    fireEvent.click(screen.getByRole('button', { name: /Tuần sau/i }));
    expect(screen.getByRole('button', { name: 'Chọn tuần' })).toHaveTextContent('Tuần 04/03 – 10/03');
    fireEvent.click(screen.getByRole('button', { name: /Tuần trước/i }));
    expect(screen.getByRole('button', { name: 'Chọn tuần' })).toHaveTextContent('Tuần 26/02 – 03/03');
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('groups weekly schedule events into BUỔI SÁNG (05-11), BUỔI CHIỀU (12-17), and BUỔI TỐI (18-04) including 00:19 on the same day', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      from: '2026-12-28T00:00:00Z',
      to: '2027-01-11T00:00:00Z',
      events: [
        {
          id: 'ev-morning',
          eventType: 'STUDY_PLAN',
          title: 'Ôn buổi sáng',
          classId: 'cls-cs',
          className: 'Tin học 11A1',
          subjectId: 'sub-cs',
          subjectName: 'Tin học',
          startAt: '2026-12-30T08:00:00+07:00',
          endAt: null,
          dueAt: '2026-12-30T08:00:00+07:00',
          status: 'TODO',
          estimatedMinutes: 20,
          actionUrl: '/classes/cls-cs/my-learning-path',
        },
        {
          id: 'ev-afternoon',
          eventType: 'ASSIGNMENT_DUE',
          title: 'Nộp bài buổi chiều',
          classId: 'cls-cs',
          className: 'Tin học 11A1',
          subjectId: 'sub-cs',
          subjectName: 'Tin học',
          startAt: '2026-12-30T14:30:00+07:00',
          endAt: null,
          dueAt: '2026-12-30T14:30:00+07:00',
          status: 'UPCOMING',
          estimatedMinutes: null,
          actionUrl: '/assignments/a1/work',
        },
        {
          id: 'ev-evening',
          eventType: 'QUIZ_WINDOW',
          title: 'Kiểm tra buổi tối',
          classId: 'cls-cs',
          className: 'Tin học 11A1',
          subjectId: 'sub-cs',
          subjectName: 'Tin học',
          startAt: '2026-12-30T18:00:00+07:00',
          endAt: '2026-12-30T19:00:00+07:00',
          dueAt: '2026-12-30T19:00:00+07:00',
          status: 'OPEN_NOW',
          estimatedMinutes: null,
          actionUrl: '/classes/cls-cs?tab=quizzes',
        },
        {
          id: 'ev-late-night',
          eventType: 'REVIEW_REMINDER',
          title: 'Nhắc ôn lúc 00:19',
          classId: 'cls-cs',
          className: 'Tin học 11A1',
          subjectId: 'sub-cs',
          subjectName: 'Tin học',
          startAt: '2026-12-30T00:19:00+07:00',
          endAt: null,
          dueAt: '2026-12-30T00:19:00+07:00',
          status: 'TODO',
          estimatedMinutes: 15,
          actionUrl: '/classes/cls-cs/my-learning-path',
        },
      ],
    } satisfies StudentScheduleResponseDto);

    wrap(<StudentSchedulePage />);
    expect(await screen.findByText('Ôn buổi sáng')).toBeInTheDocument();

    // Jump to week containing 2026-12-30
    fireEvent.click(screen.getByRole('button', { name: 'Chọn tuần' }));
    fireEvent.change(screen.getByLabelText('Chọn năm'), { target: { value: '2026' } });
    fireEvent.change(screen.getByLabelText('Chọn tháng'), { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: '30/12/2026' }));

    const morningCell = await screen.findByTestId('day-2026-12-30-MORNING');
    const afternoonCell = screen.getByTestId('day-2026-12-30-AFTERNOON');
    const eveningCell = screen.getByTestId('day-2026-12-30-EVENING');

    expect(screen.getByRole('columnheader', { name: 'Buổi' })).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: /Sáng/i })).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: /Chiều/i })).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: /Tối/i })).toBeInTheDocument();

    expect(morningCell).toHaveTextContent('Ôn buổi sáng');
    expect(afternoonCell).toHaveTextContent('Nộp bài buổi chiều');
    expect(eveningCell).toHaveTextContent('Nhắc ôn lúc 00:19');
    expect(eveningCell).toHaveTextContent('Kiểm tra buổi tối');

    // Empty day cells show clean minimal dash without duplicating text
    expect(screen.getByTestId('day-2026-12-28-MORNING')).toHaveTextContent('—');
    expect(screen.getByTestId('day-2026-12-28-AFTERNOON')).toHaveTextContent('—');
    expect(screen.getByTestId('day-2026-12-28-EVENING')).toHaveTextContent('—');
  });
});
