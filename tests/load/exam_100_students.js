import http from 'k6/http';
import { check, sleep } from 'k6';

// SC-08 Load Test: 100 students start exam, auto-save answers, and submit within 1 minute.
// Usage:
//   k6 run -e BASE_URL=http://localhost:5000 -e QUIZ_ID=<uuid> -e JOIN_CODE=<code> tests/load/exam_100_students.js

export const options = {
  scenarios: {
    hundred_students_exam: {
      executor: 'ramping-vus',
      startVUs: 10,
      stages: [
        { duration: '15s', target: 100 },
        { duration: '35s', target: 100 },
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],       // < 1% error rate (SC-08)
    http_req_duration: ['p(95)<1500'],    // P95 <= 1.5s
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';
const QUIZ_ID = __ENV.QUIZ_ID;
const JOIN_CODE = __ENV.JOIN_CODE;

export default function () {
  const email = `load_stu_${__VU}_${__ITER}@gmail.com`;

  // 1. Dev login
  const loginRes = http.post(`${BASE_URL}/api/v1/auth/dev-login`, JSON.stringify({
    email,
    fullName: `Load Student ${__VU}`,
    sysRole: 'STUDENT',
  }), { headers: { 'Content-Type': 'application/json' } });

  check(loginRes, { 'login 200': (r) => r.status === 200 });
  if (loginRes.status !== 200) return;

  const token = loginRes.json('accessToken');
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  // 2. Join class
  if (JOIN_CODE) {
    const joinRes = http.post(`${BASE_URL}/api/v1/classes/join`, JSON.stringify({ joinCode: JOIN_CODE }), { headers: authHeaders });
    check(joinRes, { 'join ok': (r) => r.status === 200 });
  }

  // 3. Start attempt
  const startRes = http.post(`${BASE_URL}/api/v1/quizzes/${QUIZ_ID}/attempts`, null, { headers: authHeaders });
  check(startRes, { 'start attempt 200': (r) => r.status === 200 });
  if (startRes.status !== 200) return;

  const attemptId = startRes.json('attemptId');
  const sessionToken = startRes.json('sessionToken');
  const questions = startRes.json('questions') || [];

  sleep(0.5);

  // 4. Auto-save answers
  if (questions.length > 0) {
    const q0 = questions[0];
    const optId = q0.optionsSnapshot && q0.optionsSnapshot.length > 0 ? q0.optionsSnapshot[0].id : null;
    const saveRes = http.patch(
      `${BASE_URL}/api/v1/attempts/${attemptId}/answers`,
      JSON.stringify({
        answers: [{ snapshotId: q0.id, selectedOptionIds: optId ? [optId] : [], textAnswer: null, clientSeq: 1 }],
      }),
      { headers: { ...authHeaders, 'X-Exam-Session': sessionToken } }
    );
    check(saveRes, { 'autosave 200': (r) => r.status === 200 });
  }

  sleep(0.5);

  // 5. Submit attempt
  const submitRes = http.post(`${BASE_URL}/api/v1/attempts/${attemptId}/submit`, null, { headers: authHeaders });
  check(submitRes, { 'submit 200': (r) => r.status === 200 });
}
