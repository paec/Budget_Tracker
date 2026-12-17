// Budget Tracker e2e：對專用測試副本做真實連結測試。
//
// 設計原則（狀態污染處理）：
// - 所有測試資料都用 E2E- 前綴命名，beforeAll/afterAll 透過 API 清掉
//   上次殘留與本次產生的 E2E- 條目、花費、大類，不動測試副本的種子資料。
// - 新增年度無法刪除，所以固定用 2098/2099 兩個專用年度：第一次執行時
//   建立並驗證「複製前一年度」，之後重複使用同一組年度驗證隔離與重複建立擋下。
//   第一次建立時從種子年度複製過來的條目會留在 2098/2099，這是預期的，
//   之後不要在這兩個年度放正式資料。
// - 測試共用同一個瀏覽器頁面與登入狀態，序列執行（見 playwright.config.js）。
import { test, expect } from '@playwright/test';
import {
  TEST_API_URL, TEST_PASSPHRASE, E2E_BASE_YEAR, E2E_COPY_YEAR,
} from './test-config.js';

const runId = Date.now().toString(36);
const CATEGORY = `E2E-${runId}大類`;
const ITEM_A = `E2E-${runId}-月繳項目`;
const ITEM_B = `E2E-${runId}-待刪項目`;
const ITEM_C = `E2E-${runId}-不計項目`;
const ITEM_COPY_YEAR = `E2E-${runId}-複製年度項目`;
const NOTE_A = `E2E-${runId}-花費A`;
const NOTE_B = `E2E-${runId}-花費B`;

const state = { yearsBefore: [], createdCopyYear: false };
let page;
let context;

/* ---------- API（清理與前置檢查用，情境本身走 UI） ---------- */

async function api(action, payload = {}, passphrase = TEST_PASSPHRASE) {
  const res = await fetch(TEST_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, passphrase, payload }),
    redirect: 'follow',
    signal: AbortSignal.timeout(60_000),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`API ${action} 失敗：${data.error}`);
  return data.result;
}

async function cleanupE2E() {
  const data = await api('bootstrap');
  for (const expense of data.expenses) {
    if (String(expense.name).startsWith('E2E-') || String(expense.note).startsWith('E2E-')
      || String(expense.category).startsWith('E2E-')) {
      await api('deleteExpense', { id: expense.id });
    }
  }
  for (const item of data.budgetItems) {
    if (String(item.name).startsWith('E2E-') || String(item.category).startsWith('E2E-')) {
      await api('deleteBudgetItem', { id: item.id });
    }
  }
  const categories = data.categories.filter((c) => !String(c).startsWith('E2E-'));
  if (categories.length !== data.categories.length) {
    await api('saveCategories', { categories });
  }
  return api('bootstrap');
}

/* ---------- UI helpers ---------- */

async function connect(passphrase = TEST_PASSPHRASE) {
  await page.getByLabel('API 網址').fill(TEST_API_URL);
  await page.getByLabel('通行密碼').fill(passphrase);
  await page.getByRole('button', { name: '連接', exact: true }).click();
}

async function gotoTab(name) {
  await page.locator('nav.tabs').getByRole('button', { name, exact: true }).click();
}

function rowWith(text) {
  return page.locator('tr', { hasText: text });
}

async function selectBudgetYear(year) {
  await page.getByLabel('預算年度').selectOption(String(year));
  await expect(page.getByRole('heading', { name: `${year} 年預算條目` })).toBeVisible();
}

async function yearOptions() {
  return page.getByLabel('預算年度').locator('option')
    .evaluateAll((options) => options.map((o) => Number(o.value)));
}

async function addBudgetItem({ name, amount, includeInTotal = true }) {
  await page.getByRole('button', { name: /新增條目/ }).click();
  await page.getByRole('combobox', { name: '大類' }).selectOption(CATEGORY);
  await page.getByLabel('項目名稱').fill(name);
  await page.getByRole('combobox', { name: '計費頻率' }).selectOption('1'); // 月繳
  await page.getByLabel('金額').fill(String(amount));
  if (!includeInTotal) await page.getByLabel('計入合計').uncheck();
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(rowWith(name)).toBeVisible();
}

async function editBudgetItemAmount(name, amount) {
  await rowWith(name).getByRole('button', { name: '編輯' }).click();
  await page.getByLabel('金額').fill(String(amount));
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(rowWith(name)).toContainText(`$${amount.toLocaleString('zh-TW')}`);
}

/* ---------- 前置 / 清理 ---------- */

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  let data;
  try {
    data = await cleanupE2E();
  } catch (err) {
    throw new Error(
      `連不上測試副本，e2e 無法執行：${err.message}\n`
      + '請確認 e2e/test-config.js 的 TEST_API_URL / TEST_PASSPHRASE '
      + '與測試副本 Apps Script 部署及通行密碼一致（密碼改過要同步更新 test-config.js）。',
    );
  }
  state.yearsBefore = data.budgetYears;
  context = await browser.newContext();
  if (process.env.E2E_RELAY_API) {
    // 某些沙箱環境的 egress proxy 需要 Chromium 不支援的認證方式，
    // 瀏覽器直接連 Apps Script 會 Failed to fetch，但 Node 連得到。
    // E2E_RELAY_API=1 時把瀏覽器對 Apps Script 的請求轉由 Node 發出：
    // 後端仍是真實測試副本，只是瀏覽器網路/CORS 那層在這種環境驗不到。
    // 一般電腦不要設這個變數，直接連才是完整驗證。
    await context.route('https://script.google.com/**', async (route) => {
      const request = route.request();
      try {
        const res = await fetch(request.url(), {
          method: request.method(),
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: request.postData() || undefined,
          redirect: 'follow',
          signal: AbortSignal.timeout(60_000),
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: await res.text(),
        });
      } catch {
        await route.abort('failed');
      }
    });
  }
  page = await context.newPage();
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/');
});

test.afterAll(async () => {
  test.setTimeout(300_000);
  try {
    const data = await cleanupE2E();
    const leftovers = [
      ...data.budgetItems.filter((i) => String(i.name).startsWith('E2E-')),
      ...data.expenses.filter((e) => String(e.name).startsWith('E2E-')),
      ...data.categories.filter((c) => String(c).startsWith('E2E-')),
    ];
    if (leftovers.length) {
      throw new Error(`e2e 清理後仍有 ${leftovers.length} 筆 E2E- 資料殘留在測試副本`);
    }
  } finally {
    await context?.close();
  }
});

/* ---------- 情境 ---------- */

test.describe.serial('Budget Tracker 真實連結 e2e', () => {
  test('錯誤密碼被擋下，停留在連接畫面', async () => {
    await expect(page.getByRole('heading', { name: '連接你的試算表' })).toBeVisible();
    await connect('wrong-password-for-e2e');
    await expect(page.getByText('通行密碼錯誤')).toBeVisible();
    await expect(page.getByRole('heading', { name: '連接你的試算表' })).toBeVisible();
  });

  test('正確密碼連接，重新載入後自動連接（密碼存在瀏覽器）', async () => {
    await connect();
    await expect(page.getByText(/年預算合計/)).toBeVisible();
    await expect(page.locator('nav.tabs')).toBeVisible();
    await page.reload();
    await expect(page.locator('nav.tabs')).toBeVisible();
    await expect(page.getByRole('heading', { name: /年預算條目/ })).toBeVisible();
  });

  test('設定頁新增大類（config 化）', async () => {
    await gotoTab('設定');
    await page.getByPlaceholder('新大類名稱').fill(CATEGORY);
    await page.getByRole('button', { name: '新增大類' }).click();
    await expect(page.locator('.category-list li', { hasText: CATEGORY })).toBeVisible();
  });

  test(`確保 ${E2E_BASE_YEAR} 年預算存在並切換過去`, async () => {
    await gotoTab('預算');
    if (!(await yearOptions()).includes(E2E_BASE_YEAR)) {
      await page.getByRole('button', { name: /新增年度/ }).click();
      await page.getByLabel('新年度').fill(String(E2E_BASE_YEAR));
      await page.getByRole('button', { name: `建立 ${E2E_BASE_YEAR} 年預算` }).click();
      await expect(page.getByRole('heading', { name: `${E2E_BASE_YEAR} 年預算條目` }))
        .toBeVisible();
    } else {
      await selectBudgetYear(E2E_BASE_YEAR);
    }
  });

  test('新增預算條目：月繳換算與不計入合計標籤', async () => {
    await addBudgetItem({ name: ITEM_A, amount: 1000 });
    await expect(rowWith(ITEM_A)).toContainText('$12,000'); // 年金額
    await addBudgetItem({ name: ITEM_B, amount: 500 });
    await addBudgetItem({ name: ITEM_C, amount: 9999, includeInTotal: false });
    await expect(rowWith(ITEM_C)).toContainText('不計');
  });

  test('編輯條目金額，重新載入後仍在（持久化）', async () => {
    await editBudgetItemAmount(ITEM_A, 1500);
    await expect(rowWith(ITEM_A)).toContainText('$18,000');
    await page.reload();
    await expect(page.locator('nav.tabs')).toBeVisible();
    await selectBudgetYear(E2E_BASE_YEAR);
    await expect(rowWith(ITEM_A)).toContainText('$1,500');
    await expect(rowWith(ITEM_A)).toContainText('$18,000');
  });

  test(`新增年度複製前一年度，且各年度獨立編輯（${E2E_COPY_YEAR}）`, async () => {
    if (!(await yearOptions()).includes(E2E_COPY_YEAR)) {
      // 第一次執行：建立 2099，應複製 2098 全部條目（含本次 E2E 條目）。
      state.createdCopyYear = true;
      await page.getByRole('button', { name: /新增年度/ }).click();
      await page.getByLabel('新年度').fill(String(E2E_COPY_YEAR));
      await expect(page.getByText(`將複製 ${E2E_BASE_YEAR} 年的全部條目`)).toBeVisible();
      await page.getByRole('button', { name: `建立 ${E2E_COPY_YEAR} 年預算` }).click();
      await expect(page.getByRole('heading', { name: `${E2E_COPY_YEAR} 年預算條目` }))
        .toBeVisible();
      await expect(rowWith(ITEM_A)).toContainText('$1,500'); // 複製過來的條目
      await editBudgetItemAmount(ITEM_A, 2000);
    } else {
      // 之後執行：2099 已存在，重複建立要被擋下；改以在 2099 新增條目驗證隔離。
      await page.getByRole('button', { name: /新增年度/ }).click();
      await page.getByLabel('新年度').fill(String(E2E_COPY_YEAR));
      await expect(page.getByText(`${E2E_COPY_YEAR} 年預算已存在`)).toBeVisible();
      await expect(page.getByRole('button', { name: `建立 ${E2E_COPY_YEAR} 年預算` }))
        .toBeDisabled();
      await page.getByRole('button', { name: '取消' }).click();
      await selectBudgetYear(E2E_COPY_YEAR);
      await addBudgetItem({ name: ITEM_COPY_YEAR, amount: 2000 });
      await editBudgetItemAmount(ITEM_COPY_YEAR, 2100);
    }
    // 不論哪條路徑，2098 的條目都不受 2099 編輯影響。
    await selectBudgetYear(E2E_BASE_YEAR);
    await expect(rowWith(ITEM_A)).toContainText('$1,500');
    await expect(rowWith(ITEM_A)).toContainText('$18,000');
  });

  test('記錄跨年度花費、月份與關鍵字篩選、編輯花費', async () => {
    await gotoTab('花費記錄');
    // 沒有預算的年度：條目清單為空並提示先建立該年度預算。
    await page.getByLabel('日期').fill('2097-01-15');
    await expect(page.getByText('2097 年還沒有預算條目')).toBeVisible();

    await page.getByLabel('日期').fill(`${E2E_BASE_YEAR}-06-15`);
    await page.getByRole('combobox', { name: new RegExp(`預算條目（${E2E_BASE_YEAR} 年）`) })
      .selectOption({ label: `${CATEGORY} / ${ITEM_A}` });
    await page.getByLabel('金額').fill('400');
    await page.getByLabel('備註').fill(NOTE_A);
    await page.getByRole('button', { name: '新增記錄' }).click();

    await page.getByLabel('篩選月份').fill(`${E2E_BASE_YEAR}-06`);
    await page.getByPlaceholder('搜尋關鍵字').fill(runId);
    await expect(rowWith(NOTE_A)).toContainText('$400');

    await rowWith(NOTE_A).getByRole('button', { name: '編輯' }).click();
    await page.getByLabel('金額').fill('450');
    await page.getByRole('button', { name: '儲存修改' }).click();
    await expect(rowWith(NOTE_A)).toContainText('$450');

    await page.getByLabel('日期').fill(`${E2E_BASE_YEAR}-06-20`);
    await page.getByRole('combobox', { name: new RegExp(`預算條目（${E2E_BASE_YEAR} 年）`) })
      .selectOption({ label: `${CATEGORY} / ${ITEM_B}` });
    await page.getByLabel('金額').fill('300');
    await page.getByLabel('備註').fill(NOTE_B);
    await page.getByRole('button', { name: '新增記錄' }).click();
    await expect(rowWith(NOTE_B)).toContainText('$300');
    await expect(page.getByText('共 2 筆，合計 $750')).toBeVisible();
  });

  test('報表：整年 / 單月 / 今年累計的期間預算', async () => {
    await gotoTab('報表');
    const group = page.locator('.group').filter({ hasText: CATEGORY });
    await page.getByLabel('報表期間').selectOption('year');
    await page.getByLabel('年份').selectOption(String(E2E_BASE_YEAR));
    // A 年金額 18,000 + B 6,000 + C 不計 0 = 24,000；花費 450 + 300 = 750。
    await expect(group).toContainText('$750 / $24,000');
    await expect(group.locator('tr', { hasText: ITEM_A })).toContainText('$450');

    await page.getByLabel('報表期間').selectOption('month');
    await page.getByLabel('月份').selectOption('6');
    // 單月預算 = 月均合計 1,500 + 500 = 2,000。
    await expect(group).toContainText('$750 / $2,000');

    await page.getByLabel('報表期間').selectOption('ytd');
    // 2098 是未來年度，已過月份為 0，期間預算為 0（花費仍列出）。
    await expect(group).toContainText('$750 / $0');
  });

  test('刪除預算條目後，花費以孤兒歸戶到原大類', async () => {
    await gotoTab('預算');
    await selectBudgetYear(E2E_BASE_YEAR);
    await rowWith(ITEM_B).getByRole('button', { name: '刪除' }).click();
    await expect(rowWith(ITEM_B)).toHaveCount(0);

    await gotoTab('報表');
    await page.getByLabel('報表期間').selectOption('year');
    await page.getByLabel('年份').selectOption(String(E2E_BASE_YEAR));
    const group = page.locator('.group').filter({ hasText: CATEGORY });
    // 預算只剩 A 的 18,000，花費仍是 750（含已刪條目的 300）。
    await expect(group).toContainText('$750 / $18,000');
    await expect(group.locator('tr', { hasText: '已刪除條目的花費' }))
      .toContainText('$300');
  });

  test('刪除花費、移除大類、登出後重新連接', async () => {
    await gotoTab('花費記錄');
    await page.getByLabel('篩選月份').fill(`${E2E_BASE_YEAR}-06`);
    await page.getByPlaceholder('搜尋關鍵字').fill(runId);
    await rowWith(NOTE_B).getByRole('button', { name: '刪除' }).click();
    await expect(rowWith(NOTE_B)).toHaveCount(0);
    await expect(rowWith(NOTE_A)).toContainText('$450');

    await gotoTab('設定');
    await page.locator('.category-list li', { hasText: CATEGORY })
      .getByRole('button', { name: '移除' }).click();
    await expect(page.locator('.category-list li', { hasText: CATEGORY })).toHaveCount(0);

    await page.getByRole('button', { name: /登出/ }).click();
    await expect(page.getByRole('heading', { name: '連接你的試算表' })).toBeVisible();
    await connect();
    await expect(page.locator('nav.tabs')).toBeVisible();
  });
});
