// Budget Tracker e2e：對專用測試副本做真實連結測試。
//
// 設計原則（狀態污染處理）：
// - 所有測試資料都用 E2E- 前綴命名，beforeAll/afterAll 透過 API 清掉
//   上次殘留與本次產生的 E2E- 條目、花費、大類，不動測試副本的種子資料。
// - 新增年度無法刪除，所以每次執行挑一組還沒用過的假年度（2030-2100
//   範圍內的連續兩年）來建立，每次都真正驗證「新增年度複製前一年度」。
//   假年度與複製過來的種子條目會累積在測試副本，不要在假年度放正式資料；
//   範圍用完時 e2e 會明確報錯，屆時手動重置測試副本的假年度。
// - 測試共用同一個瀏覽器頁面與登入狀態，序列執行（見 playwright.config.js）。
// - 批量編輯：UI 編輯先進待儲存清單，按「全部儲存」才一次送後端；
//   清理也用批量 deleteIds 一次刪。需要測試副本已部署批量版 Code.gs。
import { test, expect } from '@playwright/test';
import {
  TEST_API_URL, TEST_PASSPHRASE, E2E_YEAR_MIN, E2E_YEAR_MAX,
} from './test-config.js';

const runId = Date.now().toString(36);
const CATEGORY = `E2E-${runId}大類`;
const ITEM_A = `E2E-${runId}-月繳項目`;
const ITEM_B = `E2E-${runId}-待刪項目`;
const ITEM_C = `E2E-${runId}-不計項目`;
const ITEM_D = `E2E-${runId}-批量新增項目`;
const NOTE_A = `E2E-${runId}-花費A`;
const NOTE_B = `E2E-${runId}-花費B`;
const NOTE_C = `E2E-${runId}-花費C`;

const state = { yearsBefore: [], summaryBase: null, summaryCopySpent: null };
let baseYear; // 本次執行建立的第一個假年度（beforeAll 挑選）
let copyYear; // 本次執行建立的第二個假年度（複製 baseYear）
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
  const expenseIds = data.expenses
    .filter((expense) => String(expense.name).startsWith('E2E-')
      || String(expense.note).startsWith('E2E-')
      || String(expense.category).startsWith('E2E-'))
    .map((expense) => expense.id);
  if (expenseIds.length) {
    await api('saveExpenses', { expenses: [], deleteIds: expenseIds });
  }
  const itemIds = data.budgetItems
    .filter((item) => String(item.name).startsWith('E2E-')
      || String(item.category).startsWith('E2E-'))
    .map((item) => item.id);
  if (itemIds.length) {
    await api('saveBudgetItems', { items: [], deleteIds: itemIds });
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

// 頂部四張摘要卡片。種子條目的總額未知，所以情境用「建立假年度當下的
// 摘要」當基準，再驗證新增/編輯已知金額條目與切換年度造成的差額。
async function summaryCards() {
  const cards = await page.locator('section.cards .card').evaluateAll((elements) =>
    elements.map((card) => ({
      label: card.querySelector('span')?.textContent.trim(),
      value: Number(card.querySelector('strong')?.textContent.replace(/[^0-9-]/g, '')),
    })));
  return {
    annualLabel: cards[0]?.label,
    annual: cards[0]?.value,
    monthly: cards[1]?.value,
    spentLabel: cards[2]?.label,
    spent: cards[2]?.value,
    remainingLabel: cards[3]?.label,
    remaining: cards[3]?.value,
  };
}

async function expectSummary({ year, annual, monthly, spent, remaining }) {
  await expect.poll(async () => {
    const summary = await summaryCards();
    return [
      summary.annualLabel, summary.annual, summary.monthly,
      summary.spentLabel, summary.spent, summary.remainingLabel, summary.remaining,
    ];
  }, { timeout: 30_000 }).toEqual([
    `${year} 年預算合計`, annual, monthly,
    `${year} 年已花費`, spent, `${year} 年剩餘`, remaining,
  ]);
}

// 表單送出只是加入待儲存清單（列標「未儲存」），不送後端；
// 要真的儲存需再按 saveAllBudget()。摘要在全部儲存前不會變。
async function addBudgetItem({ name, amount, includeInTotal = true }) {
  await page.getByRole('button', { name: /新增條目/ }).click();
  await page.getByRole('combobox', { name: '大類' }).selectOption(CATEGORY);
  await page.getByLabel('項目名稱').fill(name);
  await page.getByRole('combobox', { name: '計費頻率' }).selectOption('1'); // 月繳
  await page.getByLabel('金額').fill(String(amount));
  if (!includeInTotal) await page.getByLabel('計入合計').uncheck();
  await page.getByRole('button', { name: '加入待儲存', exact: true }).click();
  await expect(rowWith(name)).toBeVisible();
  await expect(rowWith(name)).toContainText('未儲存');
}

async function editBudgetItemAmount(name, amount, { save = true } = {}) {
  await rowWith(name).getByRole('button', { name: '編輯' }).click();
  // 表單的大類要正確帶入才送得出（空值會被瀏覽器驗證擋下）；
  // 先等它同步好，等不到就明確失敗，不要默默改選其他大類。
  await expect(page.getByRole('combobox', { name: '大類' })).toHaveValue(CATEGORY);
  await page.getByLabel('金額').fill(String(amount));
  await page.getByRole('button', { name: '加入待儲存', exact: true }).click();
  await expect(rowWith(name)).toContainText(`$${amount.toLocaleString('zh-TW')}`);
  await expect(rowWith(name)).toContainText('未儲存');
  if (save) await saveAllBudget();
}

// 按「全部儲存」一次送出待儲存清單，等清單清空（後端回傳後）才返回。
async function saveAllBudget() {
  await page.getByRole('button', { name: '全部儲存預算' }).click();
  await expect(page.getByText(/預算待儲存/)).toHaveCount(0, { timeout: 30_000 });
}

async function saveAllExpenses() {
  await page.getByRole('button', { name: '全部儲存花費' }).click();
  await expect(page.getByText(/花費待儲存/)).toHaveCount(0, { timeout: 30_000 });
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
  if (data.budgetItems.some((i) => !i.category)) {
    throw new Error(
      '測試副本有預算條目的大類讀不到（空字串），通常是 BudgetItems 分頁'
      + '表頭 B1 不是 category。請檢查表頭後再跑 e2e。',
    );
  }
  // 挑一組還沒用過的連續假年度，確保這次執行真的走新增年度流程。
  for (let y = E2E_YEAR_MIN; y < E2E_YEAR_MAX; y++) {
    if (!data.budgetYears.includes(y) && !data.budgetYears.includes(y + 1)) {
      baseYear = y;
      copyYear = y + 1;
      break;
    }
  }
  if (!baseYear) {
    throw new Error(
      `假年度範圍 ${E2E_YEAR_MIN}-${E2E_YEAR_MAX} 已用完，`
      + '請手動重置測試副本的假年度（刪掉假年度條目並清 Config 的 budgetYears）後再跑 e2e。',
    );
  }
  console.log(`本次 e2e 假年度：${baseYear} / ${copyYear}（既有年度：${data.budgetYears.join(', ')}）`);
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

  test('新增假年度預算（複製前一年度）', async () => {
    await gotoTab('預算');
    expect(await yearOptions()).not.toContain(baseYear);
    const sourceYears = state.yearsBefore.filter((y) => y < baseYear);
    const sourceYear = sourceYears.length ? Math.max(...sourceYears) : null;
    await page.getByRole('button', { name: /新增年度/ }).click();
    await page.getByLabel('新年度').fill(String(baseYear));
    if (sourceYear) {
      await expect(page.getByText(`將複製 ${sourceYear} 年的全部條目`)).toBeVisible();
    }
    await page.getByRole('button', { name: `建立 ${baseYear} 年預算` }).click();
    await expect(page.getByRole('heading', { name: `${baseYear} 年預算條目` }))
      .toBeVisible();
    // 摘要要跟著切到剛建立的年度；先記下複製過來的種子總額當基準。
    await expect.poll(async () => (await summaryCards()).annualLabel)
      .toBe(`${baseYear} 年預算合計`);
    state.summaryBase = await summaryCards();
  });

  test('新增預算條目：月繳換算與不計入合計標籤', async () => {
    await addBudgetItem({ name: ITEM_A, amount: 1000 });
    await expect(rowWith(ITEM_A)).toContainText('$12,000'); // 年金額
    await addBudgetItem({ name: ITEM_B, amount: 500 });
    await addBudgetItem({ name: ITEM_C, amount: 9999, includeInTotal: false });
    await expect(rowWith(ITEM_C)).toContainText('不計');
    await expect(page.getByText('預算待儲存 3 筆')).toBeVisible();
    // 待儲存期間摘要不即時預覽，仍是建立假年度當下的基準。
    await expectSummary({
      year: baseYear,
      annual: state.summaryBase.annual,
      monthly: state.summaryBase.monthly,
      spent: state.summaryBase.spent,
      remaining: state.summaryBase.remaining,
    });
    await saveAllBudget();
    // A 1,000 + B 500 月繳 = 年預算 +18,000、月均 +1,500；
    // C 不計入合計，摘要不能把它的 9,999/月算進去。
    await expectSummary({
      year: baseYear,
      annual: state.summaryBase.annual + 18_000,
      monthly: state.summaryBase.monthly + 1_500,
      spent: state.summaryBase.spent,
      remaining: state.summaryBase.remaining + 18_000,
    });
  });

  test('編輯條目金額，重新載入後仍在（持久化）', async () => {
    await editBudgetItemAmount(ITEM_A, 1500);
    await expect(rowWith(ITEM_A)).toContainText('$18,000');
    // 試算表偶有讀寫一致性延遲：先輪詢 API 確認後端真的存到新金額
    // （逾時仍是舊值就判定失敗），再重新載入驗證畫面讀到的是新值。
    await expect.poll(async () => {
      const data = await api('bootstrap');
      return data.budgetItems.find((i) => i.name === ITEM_A)?.amount;
    }, { timeout: 60_000, intervals: [2_000, 5_000, 10_000] }).toBe(1500);
    await page.reload();
    await expect(page.locator('nav.tabs')).toBeVisible();
    await selectBudgetYear(baseYear);
    await expect(rowWith(ITEM_A)).toContainText('$1,500');
    await expect(rowWith(ITEM_A)).toContainText('$18,000');
    // 重新載入後切回 baseYear，摘要也要切回來：A 改 1,500 後
    // 年預算基準 +24,000（A 18,000 + B 6,000）、月均 +2,000。
    await expectSummary({
      year: baseYear,
      annual: state.summaryBase.annual + 24_000,
      monthly: state.summaryBase.monthly + 2_000,
      spent: state.summaryBase.spent,
      remaining: state.summaryBase.remaining + 24_000,
    });
  });

  test('再新增下一個假年度複製上一年度，且各年度獨立編輯', async () => {
    expect(await yearOptions()).not.toContain(copyYear);
    await page.getByRole('button', { name: /新增年度/ }).click();
    await page.getByLabel('新年度').fill(String(copyYear));
    await expect(page.getByText(`將複製 ${baseYear} 年的全部條目`)).toBeVisible();
    await page.getByRole('button', { name: `建立 ${copyYear} 年預算` }).click();
    await expect(page.getByRole('heading', { name: `${copyYear} 年預算條目` }))
      .toBeVisible();
    // 本次在 baseYear 新增/編輯的條目要被複製過來，金額一致。
    await expect(rowWith(ITEM_A)).toContainText('$1,500');
    await expect(rowWith(ITEM_B)).toContainText('$500');
    await expect(rowWith(ITEM_C)).toContainText('不計');
    // 摘要跟著切到 copyYear，複製過來的年預算/月均與 baseYear 相同。
    await expect.poll(async () => (await summaryCards()).annualLabel)
      .toBe(`${copyYear} 年預算合計`);
    state.summaryCopySpent = (await summaryCards()).spent;
    await expectSummary({
      year: copyYear,
      annual: state.summaryBase.annual + 24_000,
      monthly: state.summaryBase.monthly + 2_000,
      spent: state.summaryCopySpent,
      remaining: state.summaryBase.annual + 24_000 - state.summaryCopySpent,
    });
    await editBudgetItemAmount(ITEM_A, 2000);
    // 只改 copyYear 的 A（1,500 → 2,000/月）：摘要年預算再 +6,000。
    await expectSummary({
      year: copyYear,
      annual: state.summaryBase.annual + 30_000,
      monthly: state.summaryBase.monthly + 2_500,
      spent: state.summaryCopySpent,
      remaining: state.summaryBase.annual + 30_000 - state.summaryCopySpent,
    });

    // 重複建立同一個年度要被擋下。
    await page.getByRole('button', { name: /新增年度/ }).click();
    await page.getByLabel('新年度').fill(String(copyYear));
    await expect(page.getByText(`${copyYear} 年預算已存在`)).toBeVisible();
    await expect(page.getByRole('button', { name: `建立 ${copyYear} 年預算` }))
      .toBeDisabled();
    await page.getByRole('button', { name: '取消' }).click();

    // 改 copyYear 不影響 baseYear；切回 baseYear 時摘要也要跟著切回，
    // 不能停留在 copyYear 的總額。
    await selectBudgetYear(baseYear);
    await expect(rowWith(ITEM_A)).toContainText('$1,500');
    await expect(rowWith(ITEM_A)).toContainText('$18,000');
    await expectSummary({
      year: baseYear,
      annual: state.summaryBase.annual + 24_000,
      monthly: state.summaryBase.monthly + 2_000,
      spent: state.summaryBase.spent,
      remaining: state.summaryBase.remaining + 24_000,
    });
  });

  test('記錄跨年度花費、月份與關鍵字篩選、編輯花費', async () => {
    await gotoTab('花費記錄');
    // 沒有預算的年度：條目清單為空並提示先建立該年度預算。
    await page.getByLabel('日期').fill('2049-01-15');
    await expect(page.getByText('2049 年還沒有預算條目')).toBeVisible();

    await page.getByLabel('日期').fill(`${baseYear}-06-15`);
    await page.getByRole('combobox', { name: new RegExp(`預算條目（${baseYear} 年）`) })
      .selectOption({ label: `${CATEGORY} / ${ITEM_A}` });
    await page.getByLabel('金額').fill('400');
    await page.getByLabel('備註').fill(NOTE_A);
    await page.getByRole('button', { name: '加入待儲存', exact: true }).click();
    await expect(page.getByText('花費待儲存 1 筆')).toBeVisible();

    await page.getByLabel('篩選年份').selectOption(String(baseYear));
    await page.getByLabel('篩選月份').selectOption('6');
    await page.getByPlaceholder('搜尋關鍵字').fill(runId);
    await expect(rowWith(NOTE_A)).toContainText('$400');

    await rowWith(NOTE_A).getByRole('button', { name: '編輯' }).click();
    await page.getByLabel('金額').fill('450');
    await page.getByRole('button', { name: '加入待儲存', exact: true }).click();
    await expect(rowWith(NOTE_A)).toContainText('$450');
    // 編輯的是同一筆待儲存花費，筆數不增加。
    await expect(page.getByText('花費待儲存 1 筆')).toBeVisible();

    await page.getByLabel('日期').fill(`${baseYear}-06-20`);
    await page.getByRole('combobox', { name: new RegExp(`預算條目（${baseYear} 年）`) })
      .selectOption({ label: `${CATEGORY} / ${ITEM_B}` });
    await page.getByLabel('金額').fill('300');
    await page.getByLabel('備註').fill(NOTE_B);
    await page.getByRole('button', { name: '加入待儲存', exact: true }).click();
    await expect(rowWith(NOTE_B)).toContainText('$300');
    await expect(page.getByText('花費待儲存 2 筆')).toBeVisible();
    await expect(page.getByText('共 2 筆，合計 $750')).toBeVisible();
    await saveAllExpenses();
    // 摘要仍停在所選的 baseYear：已花費 +750，剩餘同步少 750。
    await expectSummary({
      year: baseYear,
      annual: state.summaryBase.annual + 24_000,
      monthly: state.summaryBase.monthly + 2_000,
      spent: state.summaryBase.spent + 750,
      remaining: state.summaryBase.remaining + 24_000 - 750,
    });
  });

  test('報表：整年 / 單月 / 今年累計的期間預算', async () => {
    await gotoTab('報表');
    const group = page.locator('.group').filter({ hasText: CATEGORY });
    await page.getByLabel('報表期間').selectOption('year');
    await page.getByLabel('年份').selectOption(String(baseYear));
    // A 年金額 18,000 + B 6,000 = 24,000（C 不計入合計）；花費 450 + 300 = 750。
    await expect(group).toContainText('$750 / $24,000');
    await expect(group.locator('tr', { hasText: ITEM_A })).toContainText('$450');
    // C 本身仍顯示期間預算 9,999/月 × 12 = 119,988，只是不列入大類合計。
    await expect(group.locator('tr', { hasText: ITEM_C })).toContainText('$119,988');

    await page.getByLabel('報表期間').selectOption('month');
    await page.getByLabel('月份').selectOption('6');
    // 單月預算 = 月均合計 1,500 + 500 = 2,000。
    await expect(group).toContainText('$750 / $2,000');

    await page.getByLabel('報表期間').selectOption('ytd');
    // 假年度是未來年度，已過月份為 0，期間預算為 0（花費仍列出）。
    await expect(group).toContainText('$750 / $0');

    // 年度雙向連動：報表改到 copyYear，預算分頁與摘要跟著切；
    // 預算改回 baseYear，報表年份也跟著回來。
    await page.getByLabel('報表期間').selectOption('year');
    await page.getByLabel('年份').selectOption(String(copyYear));
    await gotoTab('預算');
    await expect(page.getByRole('heading', { name: `${copyYear} 年預算條目` })).toBeVisible();
    await expect(page.getByLabel('預算年度')).toHaveValue(String(copyYear));
    await selectBudgetYear(baseYear);
    await gotoTab('報表');
    await expect(page.getByLabel('年份')).toHaveValue(String(baseYear));
  });

  test('刪除預算條目後，花費以孤兒歸戶到原大類', async () => {
    await gotoTab('預算');
    await selectBudgetYear(baseYear);
    await rowWith(ITEM_B).getByRole('button', { name: '刪除' }).click();
    // 刪除先進待儲存清單：列還在並標「待刪除」，全部儲存後才消失。
    await expect(rowWith(ITEM_B)).toContainText('待刪除');
    await expect(page.getByText('預算待儲存 1 筆')).toBeVisible();
    await saveAllBudget();
    await expect(rowWith(ITEM_B)).toHaveCount(0);
    // 刪 B 後摘要年預算少 6,000、月均少 500；已花費仍含 B 的 300。
    await expectSummary({
      year: baseYear,
      annual: state.summaryBase.annual + 18_000,
      monthly: state.summaryBase.monthly + 1_500,
      spent: state.summaryBase.spent + 750,
      remaining: state.summaryBase.remaining + 18_000 - 750,
    });

    await gotoTab('報表');
    await page.getByLabel('報表期間').selectOption('year');
    await page.getByLabel('年份').selectOption(String(baseYear));
    const group = page.locator('.group').filter({ hasText: CATEGORY });
    // 預算只剩 A 的 18,000，花費仍是 750（含已刪條目的 300）。
    await expect(group).toContainText('$750 / $18,000');
    await expect(group.locator('tr', { hasText: '已刪除條目的花費' }))
      .toContainText('$300');
  });

  test('批量編輯預算：放棄變更、切年度被擋、多筆一次儲存後重新載入正確', async () => {
    await gotoTab('預算');
    await selectBudgetYear(baseYear);
    // 先驗證放棄變更：改 A 金額後放棄，回到已儲存值。
    await editBudgetItemAmount(ITEM_A, 9999, { save: false });
    await page.getByRole('button', { name: '放棄預算變更' }).click();
    await expect(page.getByText(/預算待儲存/)).toHaveCount(0);
    await expect(rowWith(ITEM_A)).toContainText('$1,500');

    // 一次改多筆：A 1,500→1,600、新增 D 100、刪除 C（不計項目）。
    await editBudgetItemAmount(ITEM_A, 1600, { save: false });
    // 有待儲存變更時切換年度被擋下，停在 baseYear。
    await page.getByLabel('預算年度').selectOption(String(copyYear));
    await expect(page.getByText(/請先「全部儲存」或「放棄變更」，再切換年度/)).toBeVisible();
    await expect(page.getByRole('heading', { name: `${baseYear} 年預算條目` })).toBeVisible();
    await expect(page.getByLabel('預算年度')).toHaveValue(String(baseYear));
    await addBudgetItem({ name: ITEM_D, amount: 100 });
    await rowWith(ITEM_C).getByRole('button', { name: '刪除' }).click();
    await expect(rowWith(ITEM_C)).toContainText('待刪除');
    await expect(page.getByText('預算待儲存 3 筆')).toBeVisible();
    // 全部儲存前摘要不變（A 已刪 B 後的基準：年預算 +18,000）。
    await expectSummary({
      year: baseYear,
      annual: state.summaryBase.annual + 18_000,
      monthly: state.summaryBase.monthly + 1_500,
      spent: state.summaryBase.spent + 750,
      remaining: state.summaryBase.remaining + 18_000 - 750,
    });
    await saveAllBudget();
    await expect(rowWith(ITEM_C)).toHaveCount(0);
    // A +100/月、D +100/月：年預算再 +2,400、月均再 +200。
    await expectSummary({
      year: baseYear,
      annual: state.summaryBase.annual + 20_400,
      monthly: state.summaryBase.monthly + 1_700,
      spent: state.summaryBase.spent + 750,
      remaining: state.summaryBase.remaining + 20_400 - 750,
    });
    // 重新載入後三筆變更都還在（已寫入試算表）。
    await page.reload();
    await expect(page.locator('nav.tabs')).toBeVisible();
    await selectBudgetYear(baseYear);
    await expect(rowWith(ITEM_A)).toContainText('$1,600');
    await expect(rowWith(ITEM_D)).toContainText('$100');
    await expect(rowWith(ITEM_C)).toHaveCount(0);
  });

  test('批量編輯花費：新增、修改、刪除一次儲存後重新載入正確', async () => {
    await gotoTab('花費記錄');
    await page.getByLabel('篩選年份').selectOption(String(baseYear));
    await page.getByLabel('篩選月份').selectOption('6');
    await page.getByPlaceholder('搜尋關鍵字').fill(runId);
    await expect(rowWith(NOTE_A)).toContainText('$450');
    await expect(rowWith(NOTE_B)).toContainText('$300');

    // 新增 C 100、修改 A 450→500、刪除 B，累積成一批。
    await page.getByLabel('日期').fill(`${baseYear}-06-25`);
    await page.getByRole('combobox', { name: new RegExp(`預算條目（${baseYear} 年）`) })
      .selectOption({ label: `${CATEGORY} / ${ITEM_A}` });
    await page.getByLabel('金額').fill('100');
    await page.getByLabel('備註').fill(NOTE_C);
    await page.getByRole('button', { name: '加入待儲存', exact: true }).click();
    await rowWith(NOTE_A).getByRole('button', { name: '編輯' }).click();
    await page.getByLabel('金額').fill('500');
    await page.getByRole('button', { name: '加入待儲存', exact: true }).click();
    await rowWith(NOTE_B).getByRole('button', { name: '刪除' }).click();
    await expect(rowWith(NOTE_B)).toContainText('待刪除');
    await expect(page.getByText('花費待儲存 3 筆')).toBeVisible();
    // 明細合計不含待刪除的 B：500 + 100 = 600；摘要已花費尚未更新。
    await expect(page.getByText('共 3 筆，合計 $600')).toBeVisible();
    await expectSummary({
      year: baseYear,
      annual: state.summaryBase.annual + 20_400,
      monthly: state.summaryBase.monthly + 1_700,
      spent: state.summaryBase.spent + 750,
      remaining: state.summaryBase.remaining + 20_400 - 750,
    });
    await saveAllExpenses();
    await expect(rowWith(NOTE_B)).toHaveCount(0);
    await expect(page.getByText('共 2 筆，合計 $600')).toBeVisible();
    await expectSummary({
      year: baseYear,
      annual: state.summaryBase.annual + 20_400,
      monthly: state.summaryBase.monthly + 1_700,
      spent: state.summaryBase.spent + 600,
      remaining: state.summaryBase.remaining + 20_400 - 600,
    });
    // 重新載入後花費變更都還在。
    await page.reload();
    await expect(page.locator('nav.tabs')).toBeVisible();
    await gotoTab('花費記錄');
    await page.getByLabel('篩選年份').selectOption(String(baseYear));
    await page.getByLabel('篩選月份').selectOption('6');
    await page.getByPlaceholder('搜尋關鍵字').fill(runId);
    await expect(rowWith(NOTE_A)).toContainText('$500');
    await expect(rowWith(NOTE_C)).toContainText('$100');
    await expect(rowWith(NOTE_B)).toHaveCount(0);
  });

  test('移除大類、登出後重新連接', async () => {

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
