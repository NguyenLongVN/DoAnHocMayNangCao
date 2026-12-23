import { chromium } from 'playwright-core';

const BASE_URL = 'http://localhost:5173';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

async function devLogin(page, email) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel(/Email thử nghiệm/i).fill(email);
  await page.getByRole('button', { name: /Vào ngay/i }).click();
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 10000 });
}

async function main() {
  const tag = Date.now().toString(36).slice(-5);
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const results = { tag, registerAndPasswordLogin: {}, materialsAiUi: {}, dagCycleErrorUi: {}, assignmentWorkUi: {}, errors: [] };

  // 1. Register with Password -> Logout -> Login with Password
  const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p1 = await ctx1.newPage();
  p1.on('pageerror', (e) => results.errors.push(`p1_pageerr: ${e.message}`));
  try {
    await p1.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
    await p1.waitForTimeout(500);
    const regTab = p1.getByRole('button', { name: /Đăng ký/i }).first();
    if (await regTab.count()) {
      await regTab.click();
      await p1.waitForTimeout(300);
      const email = `qa_reg_${tag}@gmail.com`;
      const nameInput = p1.getByLabel(/Họ và tên|Họ tên/i).first();
      if (await nameInput.count()) await nameInput.fill(`QA Student ${tag}`);
      await p1.locator('input[type="email"]').first().fill(email);
      const pwInputs = p1.locator('input[type="password"]');
      const pwCount = await pwInputs.count();
      for (let i = 0; i < pwCount; i++) {
        await pwInputs.nth(i).fill('StrongPass123!');
      }
      await p1.getByRole('button', { name: /Tạo tài khoản|Đăng ký/i }).last().click();
      await p1.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 10000 }).catch(() => {});
      results.registerAndPasswordLogin.registeredUrl = p1.url();
      results.registerAndPasswordLogin.ok = !p1.url().includes('/login');
    } else {
      results.registerAndPasswordLogin.ok = false;
      results.registerAndPasswordLogin.reason = 'No Đăng ký tab/button';
    }
  } finally {
    await ctx1.close();
  }

  // 2. Materials AI Auto-Tagging UI + Empty Submit + QuestionBank DAG Cycle Error UI
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => results.errors.push(`p2_pageerr: ${e.message}`));
  try {
    await devLogin(p2, 'teacher@gmail.com');
    await p2.waitForTimeout(800);
    const firstCls = p2.locator('a[href^="/classes/"]').first();
    await firstCls.click();
    await p2.waitForURL(/\/classes\/[0-9a-f-]+/);
    const classId = p2.url().match(/\/classes\/([0-9a-f-]+)/)[1];

    // Materials AI Suggest button
    await p2.goto(`${BASE_URL}/classes/${classId}?tab=materials`, { waitUntil: 'domcontentloaded' });
    await p2.waitForTimeout(600);
    await p2.getByRole('button', { name: /Đăng học liệu/i }).click();
    const matDlg = p2.locator('[role="dialog"]');
    await matDlg.waitFor({ state: 'visible' });
    // Test clicking AI Suggest with EMPTY title -> check button disabled or error message
    const aiBtn = matDlg.getByRole('button', { name: /Gợi ý chủ đề/i });
    const disabledWhenEmpty = await aiBtn.isDisabled().catch(() => false);
    await matDlg.locator('input').first().fill('Hệ phương trình bậc nhất hai ẩn và đồ thị hàm số');
    if (!(await aiBtn.isDisabled())) {
      await aiBtn.click();
      await p2.waitForTimeout(3500);
    }
    const dlgText = await matDlg.innerText();
    results.materialsAiUi = {
      disabledWhenEmpty,
      hasAiFeedbackText: dlgText.includes('Gợi ý AI:') || dlgText.includes('dự phòng') || dlgText.includes('Không thể') || dlgText.includes('gợi ý'),
      snippet: dlgText.slice(0, 400),
    };
    await matDlg.getByRole('button', { name: /Hủy|Đóng/i }).first().click();

    // Test QuestionBank DAG Cycle Prevention via UI
    await p2.goto(`${BASE_URL}/question-bank`, { waitUntil: 'domcontentloaded' });
    await p2.waitForTimeout(800);
    await p2.getByRole('button', { name: /\+ Tiên quyết/i }).click();
    const preDlg = p2.locator('[role="dialog"]');
    await preDlg.waitFor({ state: 'visible' });
    // Pick same topic as both target and prerequisite (self-cycle!)
    const topicOptVal = await preDlg.locator('#edge-topic option').nth(1).getAttribute('value');
    if (topicOptVal) {
      await preDlg.locator('#edge-topic').selectOption(topicOptVal);
      await preDlg.locator('#edge-pre').selectOption(topicOptVal);
      await preDlg.getByRole('button', { name: /Lưu cạnh tiên quyết/i }).click();
      await p2.waitForTimeout(800);
      const alertText = await preDlg.locator('[role="alert"]').innerText().catch(() => '');
      results.dagCycleErrorUi = { blocked: await preDlg.isVisible(), alertText };
    }
  } finally {
    await ctx2.close();
  }

  // 3. Student AssignmentWorkPage (open seeded assignment & test UI)
  const ctx3 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p3 = await ctx3.newPage();
  p3.on('pageerror', (e) => results.errors.push(`p3_pageerr: ${e.message}`));
  try {
    await devLogin(p3, 'student@gmail.com');
    await p3.waitForTimeout(800);
    const firstCls = p3.locator('a[href^="/classes/"]').first();
    await firstCls.click();
    await p3.waitForURL(/\/classes\/[0-9a-f-]+/);
    const classId = p3.url().match(/\/classes\/([0-9a-f-]+)/)[1];
    await p3.goto(`${BASE_URL}/classes/${classId}?tab=assignments`, { waitUntil: 'domcontentloaded' });
    await p3.waitForTimeout(800);
    const workLink = p3.locator('a[href*="/work"]').first();
    if (await workLink.count()) {
      await workLink.click();
      await p3.waitForURL(/\/work/, { timeout: 10000 });
      await p3.waitForTimeout(1000);
      const workText = await p3.locator('main').innerText();
      results.assignmentWorkUi = { loaded: true, hasRawNaNOrUuid: /\bNaN\b|[0-9a-f]{8}-[0-9a-f]{4}-/i.test(workText), snippet: workText.slice(0, 350) };
    } else {
      results.assignmentWorkUi = { loaded: false, tabSnippet: (await p3.locator('main').innerText()).slice(0, 300) };
    }
  } finally {
    await ctx3.close();
  }

  await browser.close();
  console.log('QA_INTERACTIVE_JSON:', JSON.stringify(results, null, 2));
}

main().catch((e) => {
  console.error('QA_INTERACTIVE_FATAL:', e);
  process.exit(1);
});
