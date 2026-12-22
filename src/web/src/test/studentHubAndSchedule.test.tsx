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

    const subjSelect = screen.getByLabelText('Môn học');
    fireEvent.change(subjSelect, { target: { value: 'sub-math' } });

    expect(await screen.findByRole('heading', { name: 'Toán học' })).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(expect.stringContaining('subjectId=sub-math'));
    expect(screen.queryByRole('heading', { name: 'Tin học' })).toBeNull();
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
});
