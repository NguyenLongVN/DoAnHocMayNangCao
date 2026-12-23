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
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const out = {
    questionBankMobile390: {},
    questionBankOptions: [],
    studentAssignmentWork: {},
    pageErrors: [],
    server5xx: [],
  };

  // 1. Check QuestionBankPage at 390x844 + filter select options
  const ctx1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p1 = await ctx1.newPage();
  p1.on('pageerror', (e) => out.pageErrors.push(`p1: ${e.message}`));
  p1.on('response', (res) => {
    if (res.status() >= 500) out.server5xx.push(`p1: ${res.status()} ${res.url()}`);
  });
  try {
    await devLogin(p1, 'teacher@gmail.com');
    await p1.goto(`${BASE_URL}/question-bank`, { waitUntil: 'domcontentloaded' });
    await p1.waitForTimeout(1500);
    const dims = await p1.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    }));
    out.questionBankMobile390 = dims;

    const options = await p1.evaluate(() => {
      const sels = Array.from(document.querySelectorAll('select'));
      return sels.map((s) => Array.from(s.options).map((o) => ({ value: o.value, text: o.textContent?.trim() })));
    });
    out.questionBankOptions = options;
  } finally {
    await ctx1.close();
  }

  // 2. Check Student opening AssignmentWorkPage from ClassDetailPage?tab=assignments
  const ctx2 = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => out.pageErrors.push(`p2: ${e.message}`));
  p2.on('response', (res) => {
    if (res.status() >= 500) out.server5xx.push(`p2: ${res.status()} ${res.url()}`);
  });
  try {
    await devLogin(p2, 'student@gmail.com');
    await p2.waitForTimeout(800);
    const firstCls = p2.locator('a[href^="/classes/"]').first();
    await firstCls.click();
    await p2.waitForURL(/\/classes\/[0-9a-f-]+/);
    const classId = p2.url().match(/\/classes\/([0-9a-f-]+)/)[1];

    await p2.goto(`${BASE_URL}/classes/${classId}?tab=assignments`, { waitUntil: 'domcontentloaded' });
    await p2.waitForTimeout(1000);
    const btnTexts = await p2.locator('button').allTextContents();
    out.studentAssignmentWork.classId = classId;
    out.studentAssignmentWork.buttonsSeen = btnTexts.map((t) => t.trim()).filter(Boolean).slice(0, 20);

    const workBtn = p2.getByRole('button', { name: /Làm bài|Tiếp tục làm bài|Xem bài làm/i }).first();
    if (await workBtn.count()) {
      const clickedLabel = (await workBtn.textContent())?.trim();
      await workBtn.click();
      await p2.waitForURL(/\/assignments\/[0-9a-f-]+\/work/, { timeout: 10000 }).catch(() => {});
      await p2.waitForTimeout(1200);
      out.studentAssignmentWork.clickedButton = clickedLabel;
      out.studentAssignmentWork.navigatedUrl = p2.url();
      out.studentAssignmentWork.openedWorkPage = p2.url().includes('/work');
      const bodySample = await p2.evaluate(() => document.body.innerText.slice(0, 400));
      out.studentAssignmentWork.bodySample = bodySample;
    } else {
      out.studentAssignmentWork.openedWorkPage = false;
      out.studentAssignmentWork.reason = 'No Làm bài / Tiếp tục làm bài button found';
    }
  } finally {
    await ctx2.close();
  }

  await browser.close();
  console.log(JSON.stringify(out, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
