import { chromium } from 'playwright-core';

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

async function checkAccessibilityAndResponsive(page, label) {
  const viewports = [
    { name: '1440x900', width: 1440, height: 900 },
    { name: '1366x768', width: 1366, height: 768 },
    { name: '1024x768', width: 1024, height: 768 },
    { name: '768x1024', width: 768, height: 1024 },
    { name: '390x844', width: 390, height: 844 },
  ];
  const responsive = {};
  for (const vp of viewports) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      hasOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }));
    responsive[vp.name] = overflow;
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  const a11y = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button'));
    const unlabeledButtons = buttons.filter((b) => {
      const text = (b.textContent || '').trim();
      const aria = (b.getAttribute('aria-label') || b.getAttribute('title') || '').trim();
      return !text && !aria;
    }).length;
    const inputs = Array.from(document.querySelectorAll('input, textarea, select'));
    const unlabeledInputs = inputs.filter((el) => {
      const id = el.getAttribute('id');
      const hasFor = id ? !!document.querySelector(`label[for="${id}"]`) : false;
      const aria = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim();
      const parentLabel = !!el.closest('label');
      return !hasFor && !aria && !parentLabel;
    }).length;
    const hasMain = !!document.querySelector('main');
    const h1Count = document.querySelectorAll('h1').length;
    return { unlabeledButtons, unlabeledInputs, hasMain, h1Count };
  });

  return { label, responsive, a11y };
}

async function main() {
  const tag = Date.now().toString(36).slice(-6);
  const teacherEmail = `be2e_t_${tag}@gmail.com`;
  const studentEmail = `be2e_s_${tag}@gmail.com`;

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const http5xx = [];

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('response', (res) => {
    if (res.status() >= 500) http5xx.push(`${res.status()} ${res.url()}`);
  });

  const report = { tag, steps: {}, checks: [] };

  try {
    // 1. Teacher Login + Create Classroom via UI
    await devLoginUi(page, teacherEmail);
    await page.goto(`${BASE_URL}/classes`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Tạo lớp mới/i }).click();
    const classModal = page.locator('[role="dialog"]');
    await classModal.waitFor({ state: 'visible' });
    await classModal.locator('input').first().fill(`E2E Class ${tag}`);
    await classModal.getByRole('button', { name: /Tạo lớp/i }).click();
    await page.waitForTimeout(800);

    // Open the newly created class
    await page.getByText(`E2E Class ${tag}`).first().click();
    await page.waitForURL(/\/classes\/[0-9a-f-]+/, { timeout: 10000 });
    const classId = page.url().match(/\/classes\/([0-9a-f-]+)/)[1];

    // Wait for class detail & grab joinCode shown in class header/info
    const joinLabel = page.getByText(/Mã:\s*[A-Z0-9]{6,10}/i).first();
    await joinLabel.waitFor({ state: 'visible', timeout: 10000 });
    const bodyText = await page.locator('main').innerText();
    const joinMatch = bodyText.match(/Mã[:\s]+([A-Z0-9]{6,10})/i);
    const joinCode = joinMatch ? joinMatch[1] : null;
    if (!joinCode) throw new Error('joinCode not found on ClassDetailPage: ' + bodyText.slice(0, 300));
    report.steps.teacherCreateClass = { ok: !!classId && !!joinCode, classId, joinCode };

    report.checks.push(await checkAccessibilityAndResponsive(page, 'ClassDetailPage'));

    // 2. Question Bank UI: Create Topic + Questions (select Toán học to match class subject)
    await page.goto(`${BASE_URL}/question-bank`, { waitUntil: 'domcontentloaded' });
    const subjSelect = page.locator('select[aria-label="Chọn môn học"]');
    await subjSelect.waitFor({ state: 'visible', timeout: 10000 });
    await subjSelect.selectOption({ index: 0 });
    await page.waitForTimeout(400);
    report.checks.push(await checkAccessibilityAndResponsive(page, 'QuestionBankPage'));

    // Create Topic 1 & Topic 2 via UI
    const createTopicBtn = page.getByRole('button', { name: /\+ Chủ đề/i });
    await createTopicBtn.first().click();
    for (const tName of [`E2E Topic1 ${tag}`, `E2E Topic2 ${tag}`]) {
      const dlg = page.locator('[role="dialog"]');
      if (!(await dlg.isVisible())) {
        await createTopicBtn.first().click();
        await dlg.waitFor({ state: 'visible' });
      }
      await dlg.getByLabel(/Tên chủ đề/i).fill(tName);
      await dlg.getByRole('button', { name: /Lưu chủ đề/i }).click();
      await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    }
    report.steps.createTopicsUi = { ok: true };

    // Configure Prerequisite Topic1 -> Topic2 via UI
    await page.getByRole('button', { name: /\+ Tiên quyết/i }).click();
    const preDlg = page.locator('[role="dialog"]');
    await preDlg.waitFor({ state: 'visible' });
    await preDlg.locator('#edge-topic').selectOption({ label: `E2E Topic2 ${tag}` });
    await preDlg.locator('#edge-pre').selectOption({ label: `E2E Topic1 ${tag}` });
    await preDlg.getByRole('button', { name: /Lưu cạnh tiên quyết/i }).click();
    await preDlg.waitFor({ state: 'hidden', timeout: 10000 });
    report.steps.createPrereqUi = { ok: true };

    // Create 2 Questions via UI
    const createQBtn = page.getByRole('button', { name: /Tạo câu hỏi/i });
    for (let qi = 1; qi <= 2; qi++) {
      await createQBtn.first().click();
      const dlg = page.locator('[role="dialog"]');
      await dlg.waitFor({ state: 'visible' });
      await dlg.getByLabel(/Nội dung câu hỏi/i).fill(`E2E Question ${qi} (${tag})`);
      await dlg.locator('#q-topic').selectOption({ label: `E2E Topic${qi} ${tag}` });
      const optInputs = dlg.locator('input[placeholder*="Nội dung đáp án"]');
      const cnt = await optInputs.count();
      for (let oi = 0; oi < cnt; oi++) {
        await optInputs.nth(oi).fill(oi === 0 ? `Correct ${tag}` : `Wrong ${oi} ${tag}`);
      }
      await dlg.locator('input[type="checkbox"]').first().check();
      await dlg.getByRole('button', { name: /Lưu câu hỏi/i }).click();
      await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    }
    report.steps.createQuestionsUi = { ok: true };

    // 3. Quiz Builder UI (navigate via ClassDetailPage -> Quizzes tab -> Tạo bài kiểm tra)
    await page.goto(`${BASE_URL}/classes/${classId}?tab=quizzes`, { waitUntil: 'domcontentloaded' });
    const newQuizLink = page.locator(`a[href*="/classes/${classId}/quizzes/new"]`).first();
    await newQuizLink.waitFor({ state: 'visible', timeout: 10000 });
    await newQuizLink.click();
    await page.waitForURL(/\/quizzes\/new/, { timeout: 10000 });
    await page.waitForTimeout(800);
    report.checks.push(await checkAccessibilityAndResponsive(page, 'QuizBuilderPage'));
    const titleInput = page.getByLabel(/Tiêu đề/i).first();
    await titleInput.fill(`E2E Quiz ${tag}`);
    // Select the 2 questions we just created via UI and set 5 points each (total 10 = maxScore)
    for (let qi = 1; qi <= 2; qi++) {
      const qLabel = page.locator('label', { hasText: `E2E Question ${qi} (${tag})` }).first();
      await qLabel.waitFor({ state: 'visible', timeout: 10000 });
      await qLabel.locator('input[type="checkbox"]').check();
      const row = qLabel.locator('..');
      const ptsInput = row.locator('input[type="number"]');
      if (await ptsInput.count()) {
        await ptsInput.fill('5');
      }
    }
    const saveQuizBtn = page.getByRole('button', { name: /Tạo đề kiểm tra \(DRAFT\)/i });
    await saveQuizBtn.click();
    await page.waitForURL(/\/quizzes\/[0-9a-f-]+\/manage/, { timeout: 10000 });
    const quizId = page.url().match(/\/quizzes\/([0-9a-f-]+)\/manage/)[1];
    await page.getByRole('button', { name: /Xuất bản ngay/i }).click();
    await page.waitForTimeout(800);
    report.steps.publishQuizUi = { ok: true, quizId };

    // 4. Student Join + Exam Attempt + Reload + Offline Queue + Submit (in fresh Student context)
    const studentCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const sPage = await studentCtx.newPage();
    sPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    sPage.on('pageerror', (err) => pageErrors.push(String(err)));
    sPage.on('response', (res) => {
      if (res.status() >= 500) http5xx.push(`${res.status()} ${res.url()}`);
    });

    await devLoginUi(sPage, studentEmail);
    await sPage.goto(`${BASE_URL}/classes`, { waitUntil: 'domcontentloaded' });
    await sPage.getByRole('button', { name: /Tham gia bằng mã lớp/i }).click();
    const joinDlg = sPage.locator('[role="dialog"]');
    await joinDlg.waitFor({ state: 'visible' });
    await joinDlg.locator('input').first().fill(joinCode);
    await joinDlg.getByRole('button', { name: /Tham gia/i }).click();
    await sPage.waitForTimeout(800);

    await sPage.goto(`${BASE_URL}/classes/${classId}?tab=quizzes`, { waitUntil: 'domcontentloaded' });
    await sPage.getByText(`E2E Quiz ${tag}`).first().click();
    await sPage.waitForTimeout(500);
    const startBtn = sPage.getByRole('button', { name: /Bắt đầu làm bài|Làm bài/i }).first();
    await startBtn.click();
    await sPage.waitForURL(/\/attempts\/[0-9a-f-]+/, { timeout: 10000 });
    const attemptId = sPage.url().match(/\/attempts\/([0-9a-f-]+)/)[1];

    // Pre-exam gate if present
    const preGate = sPage.locator('[aria-labelledby="pre-exam-title"]');
    if (await preGate.isVisible()) {
      await preGate.locator('button').last().click();
      await preGate.waitFor({ state: 'hidden', timeout: 5000 });
    }

    // Select an option on Câu 1 -> wait autosave -> reload -> verify restored
    const radios = sPage.locator('input[type="radio"], input[type="checkbox"]');
    await radios.last().check();
    await sPage.waitForTimeout(1600);
    const savedIndicator = await sPage.getByText(/Đã lưu lúc/i).count();
    await sPage.reload({ waitUntil: 'domcontentloaded' });
    await sPage.waitForTimeout(600);
    const preGate2 = sPage.locator('[aria-labelledby="pre-exam-title"]');
    if (await preGate2.isVisible()) {
      await preGate2.locator('button').last().click();
      await preGate2.waitFor({ state: 'hidden', timeout: 5000 });
    }
    const restoredChecked = await sPage.locator('input[type="radio"]:checked, input[type="checkbox"]:checked').count();

    // Offline edge case: go offline -> select option -> verify offline badge -> go online
    await studentCtx.setOffline(true);
    const navQ2 = sPage.getByRole('button', { name: /Câu 2/i });
    if (await navQ2.count()) await navQ2.first().click();
    await sPage.locator('input[type="radio"], input[type="checkbox"]').first().check();
    await sPage.waitForTimeout(800);
    const offlineBadgeCount = await sPage.getByText(/Mất mạng — lưu cục bộ/i).count();
    await studentCtx.setOffline(false);
    await sPage.waitForTimeout(2000);

    // Submit
    await sPage.getByRole('button', { name: /Nộp bài/i }).first().click();
    const confirmDlg = sPage.locator('[role="dialog"]');
    await confirmDlg.waitFor({ state: 'visible' });
    await confirmDlg.getByRole('button', { name: /Xác nhận nộp|Nộp bài/i }).last().click();
    await sPage.waitForURL(/\/attempts\/[0-9a-f-]+\/result/, { timeout: 10000 });

    report.steps.studentExamEdgeCases = {
      ok: true,
      attemptId,
      savedIndicator: savedIndicator > 0,
      restoredAfterReload: restoredChecked > 0,
      offlineQueueBadgeShown: offlineBadgeCount > 0,
    };

    // 5. Wait for AI Job -> Teacher Publish LP -> Student Complete LP
    await page.waitForTimeout(6000);
    await page.goto(`${BASE_URL}/classes/${classId}/learning-paths`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    const pubLpBtn = page.getByRole('button', { name: /Duyệt & Xuất bản/i }).first();
    let lpPublished = false;
    if (await pubLpBtn.count()) {
      await pubLpBtn.click();
      await page.waitForTimeout(1000);
      lpPublished = true;
    }
    report.steps.teacherPublishLp = { ok: lpPublished };

    await sPage.goto(`${BASE_URL}/classes/${classId}/my-learning-path`, { waitUntil: 'domcontentloaded' });
    await sPage.waitForTimeout(1000);
    report.checks.push(await checkAccessibilityAndResponsive(sPage, 'StudentLearningPathPage'));
    const startItemBtn = sPage.getByRole('button', { name: /Bắt đầu học/i }).first();
    if (await startItemBtn.count()) {
      await startItemBtn.click();
      await sPage.waitForTimeout(700);
    }
    const completeBtn = sPage.getByRole('button', { name: /Hoàn thành|Đánh dấu hoàn thành/i }).first();
    let itemCompleted = false;
    if (await completeBtn.count()) {
      await completeBtn.click();
      await sPage.waitForTimeout(800);
      itemCompleted = true;
    }
    report.steps.studentCompleteLp = { ok: itemCompleted };
    await studentCtx.close();

    report.consoleErrors = consoleErrors;
    report.pageErrors = pageErrors;
    report.http5xx = http5xx;
    console.log('E2E_REPORT_JSON:', JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('E2E_FATAL:', err);
  process.exit(1);
});
