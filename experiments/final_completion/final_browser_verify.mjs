import { chromium } from 'playwright-core';
import AxeBuilder from '@axe-core/playwright';

const BASE_URL = 'http://localhost:5173';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

async function devLoginUi(page, email) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  const input = page.getByLabel(/Email thử nghiệm/i);
  await input.waitFor({ state: 'visible', timeout: 10000 });
  await input.fill(email);
  await page.getByRole('button', { name: /Vào ngay/i }).click();
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 10000 });
}

async function runAxe(page, label) {
  const res = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  const seriousOrCritical = res.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  return {
    label,
    totalViolations: res.violations.length,
    seriousOrCriticalCount: seriousOrCritical.length,
    seriousOrCriticalIds: seriousOrCritical.map((v) => `${v.id}(${v.impact}:${v.nodes.length})`),
  };
}

async function checkResponsive(page, label) {
  const viewports = [
    { name: '1440x900', width: 1440, height: 900 },
    { name: '1366x768', width: 1366, height: 768 },
    { name: '1024x768', width: 1024, height: 768 },
    { name: '768x1024', width: 768, height: 1024 },
    { name: '390x844', width: 390, height: 844 },
  ];
  const out = {};
  for (const vp of viewports) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(120);
    out[vp.name] = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      hasOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }));
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return { label, responsive: out };
}

async function main() {
  const tag = Date.now().toString(36).slice(-6);
  const teacherEmail = `fver_t_${tag}@gmail.com`;
  const studentEmail = `fver_s_${tag}@gmail.com`;

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const tCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const tp = await tCtx.newPage();
  const sCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const sp = await sCtx.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const http5xx = [];
  for (const p of [tp, sp]) {
    p.on('pageerror', (e) => pageErrors.push(String(e)));
    p.on('response', (r) => {
      if (r.status() >= 500) http5xx.push(`${r.status()} ${r.url()}`);
    });
  }

  const report = { tag, axe: [], responsive: [], lpCompletion: {}, directUrlQuizBuilder: false };

  try {
    // 1. Teacher Login & Create Class
    await devLoginUi(tp, teacherEmail);
    await tp.goto(`${BASE_URL}/classes`, { waitUntil: 'domcontentloaded' });
    await tp.getByRole('button', { name: /Tạo lớp mới/i }).click();
    const classModal = tp.locator('[role="dialog"]');
    await classModal.waitFor({ state: 'visible' });
    await classModal.locator('input').first().fill(`FVer Class ${tag}`);
    await classModal.getByRole('button', { name: /Tạo lớp/i }).click();
    await classModal.waitFor({ state: 'hidden', timeout: 10000 });
    await tp.getByText(`FVer Class ${tag}`).first().click();
    await tp.waitForURL(/\/classes\/[0-9a-f-]+/, { timeout: 10000 });
    const classId = tp.url().match(/\/classes\/([0-9a-f-]+)/)[1];
    const joinLabel = tp.getByText(/Mã:\s*[A-Z0-9]{6,10}/i).first();
    await joinLabel.waitFor({ state: 'visible', timeout: 10000 });
    const joinCode = (await tp.locator('main').innerText()).match(/Mã[:\s]+([A-Z0-9]{6,10})/i)[1];

    // 2. QuestionBank: Create Topic + 2 Questions + run axe-core WITH modal open
    await tp.goto(`${BASE_URL}/question-bank`, { waitUntil: 'domcontentloaded' });
    const subjSelect = tp.locator('select[aria-label="Chọn môn học"]');
    await subjSelect.waitFor({ state: 'visible', timeout: 10000 });
    await subjSelect.selectOption({ index: 0 });
    await tp.waitForTimeout(400);

    await tp.getByRole('button', { name: /\+ Chủ đề/i }).first().click();
    const tDlg = tp.locator('[role="dialog"]');
    await tDlg.waitFor({ state: 'visible' });
    await tDlg.getByLabel(/Tên chủ đề/i).fill(`FVer Topic ${tag}`);
    await tDlg.getByRole('button', { name: /Lưu chủ đề/i }).click();
    await tDlg.waitFor({ state: 'hidden', timeout: 10000 });

    await tp.getByRole('button', { name: /Tạo câu hỏi/i }).first().click();
    const qDlg = tp.locator('[role="dialog"]');
    await qDlg.waitFor({ state: 'visible' });
    // Run axe-core while Create Question modal is OPEN!
    report.axe.push(await runAxe(tp, 'QuestionBankPage+CreateQuestionModal'));

    await qDlg.getByLabel(/Nội dung câu hỏi/i).fill(`FVer Q1 (${tag})`);
    await qDlg.locator('#q-topic').selectOption({ label: `FVer Topic ${tag}` });
    for (const lbl of ['A', 'B']) {
      await qDlg.getByLabel(`Nội dung đáp án ${lbl}`).fill(lbl === 'A' ? `Correct ${tag}` : `Wrong ${lbl}`);
    }
    await qDlg.getByLabel('Đáp án A đúng').check();
    await qDlg.getByRole('button', { name: /Lưu câu hỏi/i }).click();
    await qDlg.waitFor({ state: 'hidden', timeout: 10000 });

    // 3. Direct URL to /classes/:classId/quizzes/new WITHOUT ?subjectId=
    await tp.goto(`${BASE_URL}/classes/${classId}/quizzes/new`, { waitUntil: 'domcontentloaded' });
    const qLabel = tp.locator('label', { hasText: `FVer Q1 (${tag})` }).first();
    await qLabel.waitFor({ state: 'visible', timeout: 10000 });
    report.directUrlQuizBuilder = true;
    report.axe.push(await runAxe(tp, 'QuizBuilderPage_DirectURL'));
    report.responsive.push(await checkResponsive(tp, 'QuizBuilderPage_DirectURL'));

    await tp.getByLabel(/Tiêu đề/i).first().fill(`FVer Quiz ${tag}`);
    await qLabel.locator('input[type="checkbox"]').check();
    const ptsInput = qLabel.locator('..').locator('input[type="number"]');
    if (await ptsInput.count()) await ptsInput.fill('10');
    await tp.getByRole('button', { name: /Tạo đề kiểm tra \(DRAFT\)/i }).click();
    await tp.waitForURL(/\/quizzes\/[0-9a-f-]+\/manage/, { timeout: 10000 });
    await tp.getByRole('button', { name: /Xuất bản ngay/i }).click();
    await tp.waitForTimeout(800);

    // 4. Student Join + Exam Attempt + Submit
    await devLoginUi(sp, studentEmail);
    await sp.goto(`${BASE_URL}/classes`, { waitUntil: 'domcontentloaded' });
    await sp.getByRole('button', { name: /Tham gia bằng mã lớp/i }).click();
    const jDlg = sp.locator('[role="dialog"]');
    await jDlg.waitFor({ state: 'visible' });
    await jDlg.locator('input').first().fill(joinCode);
    await jDlg.getByRole('button', { name: /Tham gia/i }).click();
    await sp.waitForTimeout(800);

    await sp.goto(`${BASE_URL}/classes/${classId}?tab=quizzes`, { waitUntil: 'domcontentloaded' });
    await sp.getByText(`FVer Quiz ${tag}`).first().click();
    await sp.getByRole('button', { name: /Bắt đầu làm bài|Làm bài/i }).first().click();
    await sp.waitForURL(/\/attempts\/[0-9a-f-]+/, { timeout: 10000 });
    const preGate = sp.locator('[aria-labelledby="pre-exam-title"]');
    await preGate.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
    if (await preGate.isVisible()) {
      await preGate.locator('button').last().click();
      await preGate.waitFor({ state: 'hidden', timeout: 5000 });
    }
    report.axe.push(await runAxe(sp, 'ExamAttemptPage'));
    await sp.locator('input[type="radio"]').last().check();
    await sp.waitForTimeout(800);
    await sp.getByRole('button', { name: /Nộp bài/i }).first().click();
    const cDlg = sp.locator('[role="dialog"]');
    await cDlg.waitFor({ state: 'visible' });
    await cDlg.getByRole('button', { name: /Xác nhận nộp|Nộp bài/i }).last().click();
    await sp.waitForURL(/\/attempts\/[0-9a-f-]+\/result/, { timeout: 10000 });

    // 5. Wait for AI Job -> Teacher Publish LP -> Student Complete ALL Items -> Reload & Verify
    await tp.waitForTimeout(5000);
    await tp.goto(`${BASE_URL}/classes/${classId}/learning-paths`, { waitUntil: 'domcontentloaded' });
    const pubBtn = tp.getByRole('button', { name: /Duyệt & Xuất bản/i }).first();
    await pubBtn.waitFor({ state: 'visible', timeout: 15000 });
    await pubBtn.click();
    await tp.waitForTimeout(1000);

    await sp.goto(`${BASE_URL}/classes/${classId}/my-learning-path`, { waitUntil: 'domcontentloaded' });
    await sp.waitForTimeout(1000);
    report.axe.push(await runAxe(sp, 'StudentLearningPathPage'));
    report.responsive.push(await checkResponsive(sp, 'StudentLearningPathPage'));

    // Complete EVERY TODO/IN_PROGRESS item via UI clicks
    let startedCount = 0;
    let completedCount = 0;
    for (let guard = 0; guard < 60; guard++) {
      const startBtn = sp.getByRole('button', { name: /Bắt đầu học/i }).first();
      if (await startBtn.count()) {
        await startBtn.click();
        startedCount++;
        await sp.waitForTimeout(300);
        continue;
      }
      const doneBtn = sp.getByRole('button', { name: /Hoàn thành/i }).first();
      if (await doneBtn.count()) {
        await doneBtn.click();
        completedCount++;
        await sp.waitForTimeout(300);
        continue;
      }
      break;
    }

    // Reload and verify 0 remaining TODO/IN_PROGRESS buttons
    await sp.reload({ waitUntil: 'domcontentloaded' });
    await sp.waitForTimeout(800);
    const remainingStart = await sp.getByRole('button', { name: /Bắt đầu học/i }).count();
    const remainingDone = await sp.getByRole('button', { name: /Hoàn thành/i }).count();

    report.lpCompletion = {
      classId,
      startedCount,
      completedCount,
      remainingStartAfterReload: remainingStart,
      remainingDoneAfterReload: remainingDone,
    };
    report.pageErrors = pageErrors;
    report.http5xx = http5xx;
    console.log('FINAL_BROWSER_VERIFY_JSON:', JSON.stringify(report, null, 2));
  } finally {
    await tCtx.close();
    await sCtx.close();
    await browser.close();
  }
}

main().catch((err) => {
  console.error('FINAL_BROWSER_FATAL:', err);
  process.exit(1);
});
