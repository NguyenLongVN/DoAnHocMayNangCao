import { chromium } from 'playwright-core';

const BASE_URL = 'http://localhost:5173';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

async function checkResponsive(page, label) {
  const viewports = [
    { name: 'desktop_1440', w: 1440, h: 900 },
    { name: 'laptop_1366', w: 1366, h: 768 },
    { name: 'tablet_768', w: 768, h: 1024 },
    { name: 'mobile_390', w: 390, h: 844 },
  ];
  const res = {};
  for (const vp of viewports) {
    await page.setViewportSize({ width: vp.w, height: vp.h });
    await page.waitForTimeout(150);
    res[vp.name] = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }));
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return { label, res };
}

async function devLogin(page, email, roleLabel = null) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  if (roleLabel) {
    const quickBtn = page.getByRole('button', { name: new RegExp(roleLabel, 'i') }).first();
    if (await quickBtn.count()) {
      await quickBtn.click();
      await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 10000 });
      return;
    }
  }
  await page.getByLabel(/Email thử nghiệm/i).fill(email);
  await page.getByRole('button', { name: /Vào ngay/i }).click();
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 10000 });
}

async function main() {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const server5xx = [];
  const client4xx = [];

  const attachLogs = (page, role) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[${role}] ${msg.text()}`);
    });
    page.on('pageerror', (err) => pageErrors.push(`[${role}] ${err.message}`));
    page.on('response', (res) => {
      const st = res.status();
      if (st >= 500) server5xx.push(`[${role}] ${st} ${res.url()}`);
      else if (st >= 400 && !res.url().includes('/auth/me') && !res.url().includes('/auth/refresh')) {
        client4xx.push(`[${role}] ${st} ${res.url()}`);
      }
    });
  };

  const out = {
    firstImpression: {},
    authTests: {},
    teacherFlow: {},
    studentFlow: {},
    adminFlow: {},
    responsive: [],
    findings: [],
  };

  // === 1. FIRST-TIME USER & AUTH FLOWS (Password Register/Login/Wrong Password/Forgot Password) ===
  const authCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ap = await authCtx.newPage();
  attachLogs(ap, 'Auth');
  try {
    await ap.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
    await ap.waitForTimeout(800);
    const loginText = await ap.locator('body').innerText();
    out.firstImpression = {
      title: await ap.title(),
      hasBrandSmartClass: loginText.includes('SmartClass'),
      hasGoogleBtn: (await ap.getByRole('button', { name: /Google/i }).count()) > 0,
      hasPasswordForm: loginText.includes('Mật khẩu') || loginText.includes('Đăng ký'),
      hasForgotPasswordLink: (await ap.locator('a[href="/forgot-password"]').count()) > 0,
    };
    out.responsive.push(await checkResponsive(ap, 'LoginPage'));

    // Test Forgot Password page
    if (out.firstImpression.hasForgotPasswordLink) {
      await ap.locator('a[href="/forgot-password"]').click();
      await ap.waitForURL(/\/forgot-password/, { timeout: 5000 });
      await ap.waitForTimeout(400);
      const fpText = await ap.locator('body').innerText();
      // Submit empty/nonexistent email
      const emailInput = ap.locator('input[type="email"]').first();
      await emailInput.fill('nonexistent_qa@gmail.com');
      await ap.locator('button[type="submit"]').click();
      await ap.waitForTimeout(1000);
      const fpAfter = await ap.locator('body').innerText();
      out.authTests.forgotPassword = {
        loaded: fpText.length > 20,
        afterSubmitText: fpAfter.slice(0, 300),
      };
    }

    // Test wrong password login
    await ap.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
    await ap.waitForTimeout(500);
    const emailBox = ap.locator('input[type="email"]').first();
    const passBox = ap.locator('input[type="password"]').first();
    if ((await emailBox.count()) && (await passBox.count())) {
      await emailBox.fill('teacher@gmail.com');
      await passBox.fill('WrongPassword123!');
      const loginBtn = ap.getByRole('button', { name: /^Đăng nhập$/i }).first();
      if (await loginBtn.count()) {
        await loginBtn.click();
        await ap.waitForTimeout(1000);
        const errBody = await ap.locator('body').innerText();
        out.authTests.wrongPasswordMsg = errBody.match(/Mật khẩu|không đúng|thất bại|sai|lỗi.*/i)?.[0] ?? 'NO_CLEAR_MSG';
      }
    }
  } finally {
    await authCtx.close();
  }

  // === 2. TEACHER JOURNEY (Seeded TinHoc11 Demo + Create New Assignment/Exam + Materials AI Tagging + Dashboard + LP) ===
  const tCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const tp = await tCtx.newPage();
  attachLogs(tp, 'Teacher');
  let demoClassId = null;
  try {
    await devLogin(tp, 'teacher@gmail.com');
    await tp.waitForTimeout(1000);
    const classesText = await tp.locator('main').innerText();
    out.teacherFlow.classesLoaded = classesText.includes('Tin học') || (await tp.locator('a[href^="/classes/"]').count()) > 0;
    out.responsive.push(await checkResponsive(tp, 'TeacherClassesPage'));

    // Open first seeded class
    const firstClassLink = tp.locator('a[href^="/classes/"]').first();
    if (await firstClassLink.count()) {
      await firstClassLink.click();
      await tp.waitForURL(/\/classes\/[0-9a-f-]+/, { timeout: 10000 });
      demoClassId = tp.url().match(/\/classes\/([0-9a-f-]+)/)?.[1];
      await tp.waitForTimeout(1000);
      const classDetailText = await tp.locator('main').innerText();
      out.teacherFlow.demoClassId = demoClassId;
      out.teacherFlow.classDetailTabs = {
        hasMaterials: classDetailText.includes('Học liệu'),
        hasAssignments: classDetailText.includes('Bài tập'),
        hasQuizzes: classDetailText.includes('Kiểm tra'),
        hasMembers: classDetailText.includes('Thành viên'),
        hasLpReview: classDetailText.includes('Duyệt lộ trình'),
        hasDashboard: classDetailText.includes('Phân tích lớp'),
      };

      // Check Materials tab & AI auto-tagging
      await tp.goto(`${BASE_URL}/classes/${demoClassId}?tab=materials`, { waitUntil: 'domcontentloaded' });
      await tp.waitForTimeout(800);
      out.teacherFlow.materialsTabText = (await tp.locator('main').innerText()).slice(0, 400);

      // Check Assignments tab (new merged feature)
      await tp.goto(`${BASE_URL}/classes/${demoClassId}?tab=assignments`, { waitUntil: 'domcontentloaded' });
      await tp.waitForTimeout(800);
      const assignTabText = await tp.locator('main').innerText();
      out.teacherFlow.assignmentsTabHasItems = assignTabText.length > 50;

      // Test new 4-step AssignmentBuilderPage (/classes/:classId/exams/new)
      await tp.goto(`${BASE_URL}/classes/${demoClassId}/exams/new`, { waitUntil: 'domcontentloaded' });
      await tp.waitForTimeout(1000);
      out.teacherFlow.assignmentBuilderLoaded = (await tp.locator('main').innerText()).slice(0, 300);
      out.responsive.push(await checkResponsive(tp, 'AssignmentBuilderPage'));

      // Test SimpleAssignmentEditorPage (/classes/:classId/assignments/new)
      await tp.goto(`${BASE_URL}/classes/${demoClassId}/assignments/new`, { waitUntil: 'domcontentloaded' });
      await tp.waitForTimeout(800);
      out.teacherFlow.simpleAssignEditorLoaded = (await tp.locator('main').innerText()).slice(0, 300);

      // Check Teacher Dashboard (heatmap, at-risk, violations)
      await tp.goto(`${BASE_URL}/classes/${demoClassId}/dashboard`, { waitUntil: 'domcontentloaded' });
      await tp.waitForTimeout(1000);
      const dashText = await tp.locator('main').innerText();
      out.teacherFlow.dashboardLoaded = dashText.length > 100;
      out.teacherFlow.dashboardHasNaNOrUuid = /\bNaN\b|[0-9a-f]{8}-[0-9a-f]{4}-/i.test(dashText);
      out.responsive.push(await checkResponsive(tp, 'TeacherDashboardPage'));

      // Check Teacher Learning Paths review
      await tp.goto(`${BASE_URL}/classes/${demoClassId}/learning-paths`, { waitUntil: 'domcontentloaded' });
      await tp.waitForTimeout(1000);
      const tlpText = await tp.locator('main').innerText();
      out.teacherFlow.learningPathsSnippet = tlpText.slice(0, 500);
      out.teacherFlow.lpHasRawEnumOrUuid = /\b(DRAFT|PUBLISHED|REJECTED|SUPERSEDED|RULE_BASED)\b|[0-9a-f]{8}-[0-9a-f]{4}-/.test(tlpText);
    }

    // Check Question Bank & DAG prerequisites
    await tp.goto(`${BASE_URL}/question-bank`, { waitUntil: 'domcontentloaded' });
    await tp.waitForTimeout(1000);
    const qbText = await tp.locator('main').innerText();
    out.teacherFlow.questionBankHasTopics = qbText.length > 100;
    out.responsive.push(await checkResponsive(tp, 'QuestionBankPage'));
  } finally {
    await tCtx.close();
  }

  // === 3. STUDENT JOURNEY (Hub, Schedule, AssignmentWork, Learning Path, Progress) ===
  const sCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const sp = await sCtx.newPage();
  attachLogs(sp, 'Student');
  try {
    await devLogin(sp, 'student@gmail.com');
    await sp.waitForTimeout(1000);
    out.studentFlow.classesLoaded = (await sp.locator('main').innerText()).slice(0, 300);

    // New Student Hub (/my-learning-paths)
    await sp.goto(`${BASE_URL}/my-learning-paths`, { waitUntil: 'domcontentloaded' });
    await sp.waitForTimeout(1200);
    const hubText = await sp.locator('main').innerText();
    out.studentFlow.hubSnippet = hubText.slice(0, 500);
    out.studentFlow.hubHasRawTechnical = /\b(DRAFT|PUBLISHED|TODO|IN_PROGRESS|COMPLETED|Mastery|Confidence)\b|\bNaN\b|undefined|null/i.test(hubText);
    out.responsive.push(await checkResponsive(sp, 'StudentLearningPathsHubPage'));

    // New Student Schedule (/my-schedule)
    await sp.goto(`${BASE_URL}/my-schedule`, { waitUntil: 'domcontentloaded' });
    await sp.waitForTimeout(1200);
    const schedText = await sp.locator('main').innerText();
    out.studentFlow.scheduleSnippet = schedText.slice(0, 500);
    out.studentFlow.scheduleHasRawTechnical = /\b(PENDING|SUBMITTED|GRADED|PUBLISHED|QUIZ|ASSIGNMENT)\b|\bNaN\b|undefined/i.test(schedText);
    out.responsive.push(await checkResponsive(sp, 'StudentSchedulePage'));

    if (demoClassId) {
      await sp.goto(`${BASE_URL}/classes/${demoClassId}/my-learning-path`, { waitUntil: 'domcontentloaded' });
      await sp.waitForTimeout(1000);
      out.studentFlow.classLpSnippet = (await sp.locator('main').innerText()).slice(0, 400);
    }
  } finally {
    await sCtx.close();
  }

  // === 4. ADMIN JOURNEY (/admin users + audit logs) ===
  const adCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const adp = await adCtx.newPage();
  attachLogs(adp, 'Admin');
  try {
    await devLogin(adp, 'admin@gmail.com');
    await adp.goto(`${BASE_URL}/admin`, { waitUntil: 'domcontentloaded' });
    await adp.waitForTimeout(1000);
    const adminText = await adp.locator('main').innerText();
    out.adminFlow.usersSnippet = adminText.slice(0, 500);
    out.responsive.push(await checkResponsive(adp, 'AdminPage'));
  } finally {
    await adCtx.close();
  }

  await browser.close();
  out.consoleErrors = consoleErrors;
  out.pageErrors = pageErrors;
  out.server5xx = server5xx;
  out.client4xx = client4xx;
  console.log('QA_SIMULATOR_JSON:', JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error('QA_SIM_FATAL:', e);
  process.exit(1);
});
