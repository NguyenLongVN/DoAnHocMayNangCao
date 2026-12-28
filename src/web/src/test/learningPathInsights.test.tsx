import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseLearningPathSummary } from '../lib/learningPathSummary';
import { StudentLearningPathPage } from '../pages/StudentLearningPathPage';
import { TeacherLearningPathsPage } from '../pages/TeacherLearningPathsPage';
import * as apiClient from '../lib/api-client';

function renderWithQuery(ui: React.ReactElement, initialEntry: string, routePath: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path={routePath} element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Learning path structured AI insights and ADD/REINFORCE grouping', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('parses structured JSON summary with strengths, object weaknesses, and step_groups', () => {
    const raw = JSON.stringify({
      summary: 'Cần ôn nền tảng trước khi luyện nâng cao.',
      strengths: ['Thành thạo Số học cơ bản'],
      weaknesses: [
        {
          topic_id: 't-gap',
          topic_name: 'Phương trình bậc nhất',
          explanation: 'Chưa vững phép biến đổi tương đương',
          common_mistakes: ['Nhầm dấu chuyển vế'],
        },
      ],
      step_groups: { 't-gap': 'ADD', 't-shaky': 'REINFORCE' },
    });

    const parsed = parseLearningPathSummary(raw);
    expect(parsed.summary).toBe('Cần ôn nền tảng trước khi luyện nâng cao.');
    expect(parsed.strengths).toEqual(['Thành thạo Số học cơ bản']);
    expect(parsed.weaknesses).toHaveLength(1);
    expect(parsed.weaknesses[0].topicName).toBe('Phương trình bậc nhất');
    expect(parsed.weaknesses[0].commonMistakes).toEqual(['Nhầm dấu chuyển vế']);
    expect(parsed.stepGroups).toEqual({ 't-gap': 'ADD', 't-shaky': 'REINFORCE' });
  });

  it('renders strengths, weaknesses, and ADD/REINFORCE sections on StudentLearningPathPage', async () => {
    const structuredGoal = JSON.stringify({
      summary: 'Nhận xét tổng quan AI cho học sinh.',
      strengths: ['Làm tốt chủ đề Số học'],
      weaknesses: [
        {
          topic_id: 't1',
          topic_name: 'Phương trình bậc nhất',
          explanation: 'Hổng kiến thức biến đổi phương trình',
          common_mistakes: ['Quên đổi dấu'],
        },
      ],
      step_groups: { t1: 'ADD', t2: 'REINFORCE' },
    });

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (url: string) => {
      if (url.includes('/my-learning-path')) {
        return {
          path: {
            id: 'lp-1',
            title: 'Lộ trình Toán 11',
            goalSummary: structuredGoal,
            status: 'PUBLISHED',
            source: 'AI',
            rowVersion: 1,
          },
          items: [
            {
              id: 'i1',
              learning_path_id: 'lp-1',
              topic_id: 't1',
              item_type: 'REVIEW_MATERIAL',
              priority_order: 1,
              reason: 'Ôn nền tảng phương trình',
              status: 'TODO',
              pedagogicalGroup: 'ADD',
            },
            {
              id: 'i2',
              learning_path_id: 'lp-1',
              topic_id: 't2',
              item_type: 'PRACTICE_QUIZ',
              priority_order: 2,
              reason: 'Luyện tập củng cố hàm số',
              status: 'IN_PROGRESS',
              pedagogicalGroup: 'REINFORCE',
            },
          ],
        } as never;
      }
      if (url.includes('/my-progress')) {
        return { classId: 'c1', studentId: 's1', topicCount: 0, avgMastery: 0, masteries: [] } as never;
      }
      if (url.includes('/topics')) {
        return [
          { id: 't1', name: 'Phương trình bậc nhất' },
          { id: 't2', name: 'Hàm số bậc nhất' },
        ] as never;
      }
      return { id: 'c1', subjectId: 'sub1' } as never;
    });

    renderWithQuery(<StudentLearningPathPage />, '/classes/c1/my-learning-path', '/classes/:classId/my-learning-path');

    expect(await screen.findByText('Nhận xét tổng quan AI cho học sinh.')).toBeTruthy();
    expect(screen.getByText('Làm tốt chủ đề Số học')).toBeTruthy();
    expect(screen.getByText(/Hổng kiến thức biến đổi phương trình/)).toBeTruthy();
    expect(screen.getByText(/Quên đổi dấu/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Kiến thức cần bổ sung' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Kiến thức cần củng cố' })).toBeTruthy();
  });

  it('displays parsed summary without raw JSON on TeacherLearningPathsPage and populates clean text in edit modal', async () => {
    const structuredGoal = JSON.stringify({
      summary: 'Tóm tắt lộ trình sạch sẽ cho giáo viên.',
      strengths: ['Nắm vững đại số'],
      weaknesses: [{ topic_id: 't1', topic_name: 'Hàm số', explanation: 'Cần ôn đồ thị', common_mistakes: [] }],
      step_groups: { t1: 'ADD' },
    });

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (url: string) => {
      if (url.includes('/learning-paths')) {
        return [
          {
            id: 'lp-1',
            studentId: 's1',
            classId: 'c1',
            title: 'Bản nháp AI',
            goalSummary: structuredGoal,
            status: 'DRAFT',
            source: 'AI',
            createdAt: '2026-12-28T10:00:00Z',
            rowVersion: 1,
            items: [
              {
                id: 'i1',
                topicId: 't1',
                title: 'Hàm số',
                itemType: 'REVIEW_MATERIAL',
                pedagogicalGroup: 'ADD',
                priorityOrder: 1,
                reason: 'Ôn lại lý thuyết đồ thị',
              },
            ],
          },
        ] as never;
      }
      if (url.includes('/members')) return [{ user_id: 's1', full_name: 'Trần Gia Huy', email: 'student@gmail.com' }] as never;
      if (url.includes('/topics')) return [{ id: 't1', name: 'Hàm số', depth: 1 }] as never;
      return { id: 'c1', subjectId: 'sub1', name: 'Toán 11' } as never;
    });

    renderWithQuery(<TeacherLearningPathsPage />, '/classes/c1/learning-paths', '/classes/:classId/learning-paths');

    expect(await screen.findByText('Tóm tắt lộ trình sạch sẽ cho giáo viên.')).toBeTruthy();
    expect(screen.queryByText(/\{"summary"/)).toBeNull();
    expect(screen.getByText('Nắm vững đại số')).toBeTruthy();
    expect(screen.getByText('Cần bổ sung')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Chỉnh sửa/i }));
    const textarea = await screen.findByLabelText('Tóm tắt mục tiêu') as HTMLTextAreaElement;
    expect(textarea.value).toBe('Tóm tắt lộ trình sạch sẽ cho giáo viên.');
  });
});
