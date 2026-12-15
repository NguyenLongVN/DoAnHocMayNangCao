import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ExamTopBar } from '../components/exam/ExamTopBar';
import { ExamQuestionNavigator } from '../components/exam/ExamQuestionNavigator';
import { ManualGradingPanel } from '../components/quiz/ManualGradingPanel';

describe('TD-01 Extracted Components Characterization Tests', () => {
  it('ExamTopBar renders lockdown badge, offline queue status, and low-time warning', () => {
    const onSubmit = vi.fn();
    render(
      <ExamTopBar
        isGraded={true}
        answeredCount={2}
        totalQuestions={5}
        isOffline={true}
        pendingAnswerCount={3}
        lastSavedAt={null}
        remainingViolations={1}
        remainingSec={90}
        formatCountdown={(s) => `01:${String(s - 60).padStart(2, '0')}`}
        submitting={false}
        onOpenConfirmSubmit={onSubmit}
      />,
    );

    expect(screen.getByText('PHÒNG THI GIÁM SÁT')).toBeTruthy();
    expect(screen.getByText('2/5')).toBeTruthy();
    expect(screen.getByText(/Mất mạng — lưu cục bộ \(3 chờ đồng bộ\)/)).toBeTruthy();
    expect(screen.getByText('01:30')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Nộp bài/ }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('ExamQuestionNavigator reflects answered/flagged states and triggers onSelectIndex', () => {
    const onSelect = vi.fn();
    const questions = [
      { id: 'q1', position: 1 },
      { id: 'q2', position: 2 },
    ];
    render(
      <ExamQuestionNavigator
        questions={questions}
        currentIdx={0}
        flaggedIds={new Set(['q2'])}
        isAnswered={(q) => q.id === 'q1'}
        onSelectIndex={onSelect}
      />,
    );

    const btn1 = screen.getByRole('button', { name: 'Câu 1, đã trả lời' });
    const btn2 = screen.getByRole('button', { name: 'Câu 2, chưa trả lời, đã đánh dấu' });
    expect(btn1).toBeTruthy();
    expect(btn2).toBeTruthy();

    fireEvent.click(btn2);
    expect(onSelect).toHaveBeenCalledWith(1);
  });

  it('ManualGradingPanel validates bounds and submits valid scores', () => {
    const onInvalid = vi.fn();
    const onSave = vi.fn();
    const onChange = vi.fn();

    render(
      <ManualGradingPanel
        isLoading={false}
        items={[
          {
            answer_id: 'ans-1',
            attempt_id: 'att-12345678',
            position: 3,
            max_points: 10,
            status: 'NEEDS_GRADING',
            content_snapshot: 'Giải thích thuật toán Dijkstra',
            grading_rubric: 'Đúng ý chính 10đ',
            text_answer: 'Dùng hàng đợi ưu tiên',
          },
        ]}
        gradeInputs={{ 'ans-1': { points: '15', feedback: 'Tốt' } }}
        isSubmitting={false}
        onChangeInput={onChange}
        onInvalidPoints={onInvalid}
        onSaveGrade={onSave}
      />,
    );

    expect(screen.getByText(/Tiêu chí chấm \(Rubric\):/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Lưu điểm/ }));
    expect(onInvalid).toHaveBeenCalledWith(10);
    expect(onSave).not.toHaveBeenCalled();

    render(
      <ManualGradingPanel
        isLoading={false}
        items={[
          {
            answer_id: 'ans-2',
            attempt_id: 'att-87654321',
            position: 4,
            max_points: 10,
            status: 'NEEDS_GRADING',
            content_snapshot: 'Câu 4',
            text_answer: 'Trả lời hợp lệ',
          },
        ]}
        gradeInputs={{ 'ans-2': { points: '8.5', feedback: 'Khá' } }}
        isSubmitting={false}
        onChangeInput={onChange}
        onInvalidPoints={onInvalid}
        onSaveGrade={onSave}
      />,
    );

    const saveButtons = screen.getAllByRole('button', { name: /Lưu điểm/ });
    fireEvent.click(saveButtons[1]);
    expect(onSave).toHaveBeenCalledWith({
      attemptId: 'att-87654321',
      answerId: 'ans-2',
      awardedPoints: 8.5,
      feedback: 'Khá',
    });
  });
});
