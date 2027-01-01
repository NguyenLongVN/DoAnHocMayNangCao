export type HomeworkProgressStatus = 'CHUA_LAM' | 'DANG_LAM' | 'DA_LAM';

export interface SubmissionStatusLike {
  status: string;
  scanStatus?: string;
  needsManualGrading?: boolean;
}

export interface HomeworkProgressInput {
  mySubmissionStatus?: string | null;
  submissions?: SubmissionStatusLike[] | null;
  hasDraft?: boolean;
}

const DONE_STATUSES = new Set(['SUBMITTED', 'LATE', 'GRADED']);

/**
 * Unified student progress resolver for HOMEWORK across list and detail views.
 * Priority: DA_LAM > DANG_LAM > CHUA_LAM.
 * Never infers CHUA_LAM when mySubmissionStatus is undefined without checking submissions.
 */
export function getHomeworkProgressStatus(input: HomeworkProgressInput): HomeworkProgressStatus {
  const normalizedMyStatus = input.mySubmissionStatus?.trim().toUpperCase();
  const subs = (input.submissions ?? []).filter(s => s.scanStatus !== 'REJECTED');

  if (
    (normalizedMyStatus && DONE_STATUSES.has(normalizedMyStatus)) ||
    subs.some((s) => DONE_STATUSES.has(s.status?.trim().toUpperCase()))
  ) {
    return 'DA_LAM';
  }

  if (
    normalizedMyStatus === 'DRAFT' ||
    input.hasDraft ||
    subs.some((s) => s.status?.trim().toUpperCase() === 'DRAFT')
  ) {
    return 'DANG_LAM';
  }

  return 'CHUA_LAM';
}

export function isHomeworkGraded(input: HomeworkProgressInput): boolean {
  const normalizedMyStatus = input.mySubmissionStatus?.trim().toUpperCase();
  if (normalizedMyStatus === 'GRADED') return true;
  const subs = (input.submissions ?? []).filter((s) => s.scanStatus !== 'REJECTED');
  return subs.some(
    (s) => s.status?.trim().toUpperCase() === 'GRADED' && !s.needsManualGrading,
  );
}

export function getHomeworkProgressDisplay(
  status: HomeworkProgressStatus,
  graded = false,
): {
  label: string;
  tone: 'neutral' | 'warning' | 'success';
  actionLabel: string;
} {
  if (status === 'DA_LAM') {
    return { label: graded ? 'Đã chấm' : 'Đã làm', tone: 'success', actionLabel: 'Xem bài tập' };
  }
  if (status === 'DANG_LAM') {
    return { label: 'Đang làm', tone: 'warning', actionLabel: 'Tiếp tục' };
  }
  return { label: 'Chưa làm', tone: 'neutral', actionLabel: 'Xem & làm bài' };
}
