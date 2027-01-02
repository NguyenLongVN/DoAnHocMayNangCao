import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, FileText, Users } from 'lucide-react';
import { API_BASE_URL, apiFetch, isApiError } from '../../lib/api-client';
import { formatQuestionTypeLabel, formatStatusLabel } from '../../lib/displayLabels';
import { formatDateTimeVi, formatScore } from '../../lib/pkce';
import { useToastStore } from '../../stores/toastStore';
import type { AssignmentOverviewResponse } from '../../types/assignment';
import { isInteractiveStructuredType, resolveInteractionType } from '../../types/interaction';
import { QuestionInteractionView } from '../question/QuestionInteractionView';
import { Badge, Button, EmptyState, Input, Skeleton, Textarea } from '../ui/Primitives';
import { RichContentRenderer } from './RichContentRenderer';

interface Props {
  assignmentId: string;
  readOnly?: boolean;
}

type FilterMode = 'ALL' | 'SUBMITTED' | 'UNSUBMITTED' | 'NEEDS_MANUAL' | 'GRADED';

type OverviewSubmission = NonNullable<
  AssignmentOverviewResponse['students'][number]['latestSubmission']
>;

function getInitialPublishGrades(
  sub: OverviewSubmission | null | undefined,
  policy?: string | null,
): boolean {
  if (sub && sub.status === 'GRADED' && !sub.needsManualGrading) {
    return Boolean(sub.gradesPublished);
  }
  return (policy ?? '').trim().toUpperCase() !== 'MANUAL';
}

function getSubmissionKey(sub: OverviewSubmission | null | undefined): string {
  return sub ? `${sub.id}:${sub.version}` : 'none';
}

function SubmissionFile({ submissionId, answerId, name, bytes, status }: {
  submissionId: string; answerId?: string; name: string; bytes?: number | null; status: string;
}) {
  const pushToast = useToastStore(s => s.push);
  const download = useMutation({
    mutationFn: async () => {
      const query = answerId ? `?answerId=${answerId}` : '';
      const { url } = await apiFetch<{ url: string }>(`/api/v1/submissions/${submissionId}/download${query}`);
      const targetUrl = url.startsWith('http') ? url : `${API_BASE_URL}${url}`;
      const response = await fetch(targetUrl);
      if (!response.ok) throw new Error('Không thể tải tệp bài nộp.');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await response.blob());
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    },
    onError: () => pushToast({ tone: 'error', title: 'Không thể tải tệp bài nộp.' }),
  });
  return (
    <div className="space-y-2 break-words">
      <p>{name} {bytes != null && `· ${bytes.toLocaleString('vi-VN')} byte`} · {
        status === 'CLEAN' ? 'Đã quét an toàn' : status === 'REJECTED' ? 'Tệp bị từ chối' : 'Đang quét'
      }</p>
      <Button disabled={status !== 'CLEAN'} loading={download.isPending} onClick={() => download.mutate()}>
        Xem / Tải tệp bài nộp
      </Button>
    </div>
  );
}

export function AssignmentGradingPanel({ assignmentId, readOnly = false }: Props) {
  const pushToast = useToastStore((s) => s.push);
  const qc = useQueryClient();

  const [filter, setFilter] = useState<FilterMode>('ALL');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [answerGrades, setAnswerGrades] = useState<Record<string, { score: string; feedback: string }>>({});
  const [overallFeedback, setOverallFeedback] = useState('');
  const [legacyScore, setLegacyScore] = useState('');
  const [publishGrades, setPublishGrades] = useState(true);

  const overviewQuery = useQuery({
    queryKey: ['assignment-overview', assignmentId],
    queryFn: () => apiFetch<AssignmentOverviewResponse>(`/api/v1/assignments/${assignmentId}/overview`),
  });

  const filteredStudents = useMemo(() => {
    const rows = overviewQuery.data?.students ?? [];
    return rows.filter((st) => {
      if (filter === 'SUBMITTED') return st.hasSubmitted;
      if (filter === 'UNSUBMITTED') return !st.hasSubmitted;
      if (filter === 'NEEDS_MANUAL')
        return Boolean(st.latestSubmission && (st.latestSubmission.needsManualGrading || st.latestSubmission.status !== 'GRADED'));
      if (filter === 'GRADED')
        return Boolean(st.latestSubmission && st.latestSubmission.status === 'GRADED' && !st.latestSubmission.needsManualGrading);
      return true;
    });
  }, [overviewQuery.data?.students, filter]);

  const selectedStudent = useMemo(() => {
    const rows = overviewQuery.data?.students ?? [];
    if (!selectedStudentId) return rows.find((r) => r.hasSubmitted) ?? rows[0] ?? null;
    return rows.find((r) => r.studentId === selectedStudentId) ?? null;
  }, [overviewQuery.data?.students, selectedStudentId]);

  const lastHydratedRef = useRef<{
    studentId: string | null;
    submissionKey: string;
  }>({ studentId: null, submissionKey: '' });

  const hydrateSubmissionForm = (
    sub: OverviewSubmission | null | undefined,
    policy?: string | null,
  ) => {
    if (sub) {
      const nextMap: Record<string, { score: string; feedback: string }> = {};
      for (const a of sub.answers) {
        nextMap[a.id] = {
          score: a.awardedPoints !== null && a.awardedPoints !== undefined ? String(a.awardedPoints) : '',
          feedback: a.feedback ?? '',
        };
      }
      setAnswerGrades(nextMap);
      setOverallFeedback(sub.feedback ?? '');
      setLegacyScore(sub.score !== null && sub.score !== undefined ? String(sub.score) : '');
      setPublishGrades(getInitialPublishGrades(sub, policy));
      return;
    }
    setAnswerGrades({});
    setOverallFeedback('');
    setLegacyScore('');
    setPublishGrades(getInitialPublishGrades(null, policy));
  };

  useEffect(() => {
    const overviewData = overviewQuery.data;
    if (!overviewData || !selectedStudent) return;
    const nextSubKey = getSubmissionKey(selectedStudent.latestSubmission);
    if (
      lastHydratedRef.current.studentId === selectedStudent.studentId &&
      lastHydratedRef.current.submissionKey === nextSubKey
    ) {
      return;
    }
    lastHydratedRef.current = {
      studentId: selectedStudent.studentId,
      submissionKey: nextSubKey,
    };
    hydrateSubmissionForm(
      selectedStudent.latestSubmission,
      overviewData.assignment.publishGradesPolicy,
    );
  }, [overviewQuery.data, selectedStudent]);

  const selectStudent = (studentId: string) => {
    setSelectedStudentId(studentId);
    if (studentId === selectedStudent?.studentId) {
      return;
    }
    const st = overviewQuery.data?.students.find((r) => r.studentId === studentId);
    lastHydratedRef.current = {
      studentId,
      submissionKey: getSubmissionKey(st?.latestSubmission),
    };
    hydrateSubmissionForm(
      st?.latestSubmission,
      overviewQuery.data?.assignment.publishGradesPolicy,
    );
  };

  const missing = selectedStudent?.latestSubmission?.answers.filter(a =>
    !(answerGrades[a.id]?.score ?? a.awardedPoints?.toString())?.trim()).length ?? 0;

  const gradeAnswersMut = useMutation({
    mutationFn: () => {
      const sub = selectedStudent?.latestSubmission;
      if (!sub) throw new Error('Không có bài nộp.');
      if (missing && publishGrades) throw new Error(`Còn ${missing} câu chưa nhập điểm`);
      if (missing) pushToast({ tone: 'warning', title: `Còn ${missing} câu chưa nhập điểm` });
      const payload = sub.answers.flatMap((a) => {
        const g = answerGrades[a.id];
        const rawScore = g?.score ?? a.awardedPoints?.toString() ?? '';
        if (!rawScore.trim()) return [];
        const parsed = Number(rawScore);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > a.maxPointsSnapshot) {
          throw new Error(`Điểm câu hỏi phải trong khoảng [0, ${a.maxPointsSnapshot}].`);
        }
        return {
          submissionAnswerId: a.id,
          awardedPoints: parsed,
          feedback: g?.feedback ?? a.feedback ?? '',
        };
      });
      return apiFetch(`/api/v1/submissions/${sub.id}/grade-answers`, {
        method: 'PUT',
        body: JSON.stringify({
          answers: payload,
          overallFeedback: overallFeedback.trim() || null,
          publishGrades,
        }),
      });
    },
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã lưu kết quả chấm bài' });
      void qc.invalidateQueries({ queryKey: ['assignment-overview', assignmentId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể lưu điểm',
        description: isApiError(e) ? e.message : e instanceof Error ? e.message : '',
      }),
  });

  const legacyGradeMut = useMutation({
    mutationFn: () => {
      const sub = selectedStudent?.latestSubmission;
      if (!sub) throw new Error('Không có bài nộp.');
      if (!legacyScore.trim()) throw new Error('Còn 1 câu chưa nhập điểm');
      return apiFetch(`/api/v1/submissions/${sub.id}/grade`, {
        method: 'PUT',
        body: JSON.stringify({
          score: Number(legacyScore),
          feedback: overallFeedback.trim() || null,
          publishGrades,
        }),
      });
    },
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Đã lưu điểm bài nộp' });
      void qc.invalidateQueries({ queryKey: ['assignment-overview', assignmentId] });
    },
    onError: (e) =>
      pushToast({
        tone: 'error',
        title: 'Không thể lưu điểm',
        description: isApiError(e) || e instanceof Error ? e.message : '',
      }),
  });

  if (overviewQuery.isLoading) {
    return <Skeleton className="h-64 w-full" />;
  }

  const data = overviewQuery.data;
  if (!data) {
    return <EmptyState title="Không tải được dữ liệu chấm bài" description="Vui lòng thử tải lại trang." />;
  }

  const { stats, assignment } = data;
  const sub = selectedStudent?.latestSubmission ?? null;

  return (
    <div className="space-y-6">
      {/* Summary KPI cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Tổng học sinh</span>
            <Users className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
          </div>
          <p className="mt-2 font-mono-num text-2xl font-bold text-[#0F172A]">{stats.totalStudents}</p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Đã nộp bài</span>
            <FileText className="h-4 w-4 text-[#0284C7]" aria-hidden="true" />
          </div>
          <p className="mt-2 font-mono-num text-2xl font-bold text-[#0F172A]">{stats.submittedCount}</p>
          <p className="mt-0.5 text-xs text-[#64748B]">Chưa nộp: {stats.unsubmittedCount}</p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Chờ chấm điểm</span>
            <Clock className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
          </div>
          <p className="mt-2 font-mono-num text-2xl font-bold text-[#D97706]">{stats.pendingGradingCount}</p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Đã hoàn tất chấm</span>
            <CheckCircle2 className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
          </div>
          <p className="mt-2 font-mono-num text-2xl font-bold text-[#15803D]">{stats.gradedCount}</p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Student list */}
        <section className="space-y-3 lg:col-span-5">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['ALL', 'Tất cả'],
                ['SUBMITTED', 'Đã nộp'],
                ['UNSUBMITTED', 'Chưa nộp'],
                ['NEEDS_MANUAL', 'Chờ chấm'],
                ['GRADED', 'Đã chấm'],
              ] as Array<[FilterMode, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  filter === key
                    ? 'bg-[#1D4ED8] text-white'
                    : 'border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredStudents.length === 0 ? (
            <EmptyState title="Không có học sinh nào" description="Thử đổi bộ lọc để xem danh sách." />
          ) : (
            <div className="max-h-[540px] space-y-2 overflow-y-auto pr-1">
              {filteredStudents.map((st) => {
                const active = selectedStudent?.studentId === st.studentId;
                const s = st.latestSubmission;
                return (
                  <button
                    key={st.studentId}
                    type="button"
                    onClick={() => selectStudent(st.studentId)}
                    className={`w-full rounded-xl border p-3 text-left transition ${
                      active
                        ? 'border-[#1D4ED8] bg-[#EFF6FF]'
                        : 'border-[#E2E8F0] bg-white hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#0F172A]">{st.fullName}</p>
                        <p className="truncate text-xs text-[#64748B]">{st.email}</p>
                      </div>
                      {s ? (
                        <Badge
                          tone={
                            s.status === 'GRADED' && !s.needsManualGrading
                              ? 'success'
                              : s.needsManualGrading
                                ? 'warning'
                                : 'info'
                          }
                        >
                          {s.needsManualGrading ? 'Chờ chấm tay' : formatStatusLabel(s.status)}
                        </Badge>
                      ) : (
                        <Badge tone="neutral">Chưa nộp</Badge>
                      )}
                    </div>
                    {s && (
                      <div className="mt-2 flex items-center justify-between text-xs text-[#475569]">
                        <span>
                          Nộp lúc: {formatDateTimeVi(s.submittedAt)}
                          {s.isLate ? ' (Muộn)' : ''}
                        </span>
                        <span className="font-mono-num font-semibold text-[#0F172A]">
                          {s.score !== null && s.score !== undefined
                            ? `${formatScore(s.score)} / ${assignment.maxScore}`
                            : '—'}
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Submission detail & grading */}
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 lg:col-span-7">
          {!selectedStudent ? (
            <EmptyState title="Chọn học sinh" description="Chọn một học sinh bên trái để xem chi tiết bài làm." />
          ) : !sub ? (
            <EmptyState
              title={`${selectedStudent.fullName} chưa nộp bài`}
              description="Học sinh này chưa có phiên bản nộp bài nào."
            />
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
                <div>
                  <h3 className="text-base font-semibold text-[#0F172A]">{selectedStudent.fullName}</h3>
                  <p className="text-xs text-[#64748B]">
                    Phiên bản v{sub.version} • Nộp lúc {formatDateTimeVi(sub.submittedAt)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {sub.isLate && <Badge tone="warning">Nộp muộn</Badge>}
                  <Badge tone={sub.status === 'GRADED' && !sub.needsManualGrading ? 'success' : 'warning'}>
                    {sub.needsManualGrading ? 'Chờ chấm tay' : formatStatusLabel(sub.status)}
                  </Badge>
                </div>
              </div>

              {sub.answers.length > 0 ? (
                <div className="space-y-4">
                  {sub.answers.map((ans, idx) => {
                    const g = answerGrades[ans.id] ?? {
                      score: ans.awardedPoints !== null && ans.awardedPoints !== undefined ? String(ans.awardedPoints) : '',
                      feedback: ans.feedback ?? '',
                    };
                    const qObj = data.questions.find((q) => q.id === ans.assignmentQuestionId);
                    let selectedIds: string[] = [];
                    if (ans.selectedOptionIdsJson) {
                      try {
                        selectedIds = JSON.parse(ans.selectedOptionIdsJson) as string[];
                      } catch {
                        selectedIds = [];
                      }
                    }

                    const it = qObj
                      ? resolveInteractionType(qObj.interactionType, qObj.questionType, qObj.options)
                      : resolveInteractionType(null, ans.questionTypeSnapshot, null);
                    const isInteractive = isInteractiveStructuredType(it);

                    return (
                      <div key={ans.id} className="space-y-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-[#1D4ED8]">Câu {idx + 1}</span>
                            <Badge tone="neutral">{formatQuestionTypeLabel(it)}</Badge>
                            <Badge tone={ans.gradingStatus === 'NEEDS_MANUAL' ? 'warning' : 'success'}>
                              {formatStatusLabel(ans.gradingStatus)}
                            </Badge>
                          </div>
                          <span className="font-mono-num text-xs font-semibold text-[#0F172A]">
                            Tối đa: {ans.maxPointsSnapshot}đ
                          </span>
                        </div>

                        {it !== 'FILL_BLANK' && (
                          <RichContentRenderer content={ans.contentSnapshot} classId={assignment.classId} compact />
                        )}

                        {isInteractive && qObj ? (
                          <QuestionInteractionView
                            interactionType={it}
                            mode="result"
                            content={ans.contentSnapshot}
                            interactionConfig={qObj.interactionConfig}
                            correctInteractionAnswer={qObj.interactionConfig}
                            structuredAnswer={ans.structuredAnswer ?? null}
                            textAnswer={ans.textAnswer}
                            showAnswer
                            classId={assignment.classId}
                          />
                        ) : (
                          qObj?.options && qObj.options.length > 0 && (
                          <ul className="space-y-1 text-xs">
                            {qObj.options.map((o) => {
                              const picked = o.id ? selectedIds.includes(o.id) : false;
                              return (
                                <li
                                  key={o.id ?? o.label}
                                  className={`flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 ${
                                    picked && o.isCorrect
                                      ? 'border-[#86EFAC] bg-[#F0FDF4] text-[#166534]'
                                      : picked && !o.isCorrect
                                        ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                                        : o.isCorrect
                                          ? 'border-[#BBF7D0] bg-white text-[#166534]'
                                          : 'border-[#E2E8F0] bg-white text-[#334155]'
                                  }`}
                                >
                                  <div className="flex min-w-0 flex-1 items-start gap-2">
                                    <strong className="mt-0.5 shrink-0">{o.label}.</strong>
                                    <div className="min-w-0 flex-1">
                                      <RichContentRenderer
                                        content={o.content}
                                        images={o.images}
                                        classId={assignment.classId}
                                        compact
                                      />
                                    </div>
                                  </div>
                                  <span className="shrink-0">
                                    {picked ? 'HS chọn' : ''} {o.isCorrect ? '✓ Đáp án đúng' : ''}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        )
                        )}

                        {ans.textAnswer && (
                          <div className="rounded-lg border border-[#E2E8F0] bg-white p-3 text-sm text-[#0F172A] whitespace-pre-wrap">
                              <RichContentRenderer content={ans.textAnswer} classId={assignment.classId} compact />
                          </div>
                        )}

                          {ans.fileName && <SubmissionFile submissionId={sub.id} answerId={ans.id}
                            name={ans.fileName} bytes={ans.fileSizeBytes} status={sub.scanStatus} />}

                        {!readOnly && (
                          <div className="grid gap-2 pt-1 sm:grid-cols-4">
                            <Input
                              label="Điểm câu"
                              type="number"
                              step="0.25"
                              min="0"
                              max={ans.maxPointsSnapshot}
                              value={g.score}
                              onChange={(e) =>
                                setAnswerGrades((prev) => ({
                                  ...prev,
                                  [ans.id]: { ...g, score: e.target.value },
                                }))
                              }
                            />
                            <div className="sm:col-span-3">
                              <Input
                                label="Nhận xét câu"
                                value={g.feedback}
                                onChange={(e) =>
                                  setAnswerGrades((prev) => ({
                                    ...prev,
                                    [ans.id]: { ...g, feedback: e.target.value },
                                  }))
                                }
                                placeholder="Góp ý cho câu trả lời này…"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {!readOnly && (
                    <div className="space-y-3 border-t border-[#E2E8F0] pt-4">
                      <Textarea
                        label="Nhận xét chung của giáo viên"
                        rows={2}
                        value={overallFeedback}
                        onChange={(e) => setOverallFeedback(e.target.value)}
                        placeholder="Nhận xét tổng quan về bài làm của học sinh…"
                      />
                      <label className="flex items-center gap-2 text-xs text-[#334155]">
                        <input
                          type="checkbox"
                          checked={publishGrades}
                          onChange={(e) => setPublishGrades(e.target.checked)}
                        />
                        Công bố điểm cho học sinh sau khi chấm xong toàn bộ câu
                      </label>
                    {missing > 0 && <p role="status">Còn {missing} câu chưa nhập điểm</p>}
                    <Button disabled={publishGrades && missing > 0} loading={gradeAnswersMut.isPending} onClick={() => gradeAnswersMut.mutate()}>
                        Lưu kết quả chấm
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                /* Legacy submission view */
                <div className="space-y-3">
                  {sub.textContent && (
                    <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                      <RichContentRenderer content={sub.textContent} classId={assignment.classId} compact />
                    </div>
                  )}
                  {sub.fileName && <SubmissionFile submissionId={sub.id}
                    name={sub.fileName} bytes={sub.fileSizeBytes} status={sub.scanStatus} />}
                  {!readOnly && (
                    <div className="space-y-3 pt-2">
                      <div className="flex flex-wrap items-end gap-3">
                        <Input
                          label="Điểm"
                          type="number"
                          step="0.25"
                          value={legacyScore}
                          onChange={(e) => setLegacyScore(e.target.value)}
                          className="w-28"
                        />
                        <div className="flex-1 min-w-[200px]">
                          <Input
                            label="Nhận xét"
                            value={overallFeedback}
                            onChange={(e) => setOverallFeedback(e.target.value)}
                          />
                        </div>
                        <Button disabled={!!sub.fileName && sub.scanStatus !== 'CLEAN'} loading={legacyGradeMut.isPending} onClick={() => legacyGradeMut.mutate()}>
                          Lưu điểm
                        </Button>
                      </div>
                      <label className="flex items-center gap-2 text-xs text-[#334155] dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={publishGrades}
                          onChange={(e) => setPublishGrades(e.target.checked)}
                        />
                        Công bố điểm cho học sinh
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
