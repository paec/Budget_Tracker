// 預算計算邏輯（純函式，不碰畫面與網路，方便測試）
//
// 資料模型：
//   BudgetItem { id, year, category, name, periodMonths, amount, note,
//                includeInTotal, active, sortOrder }
//     year：這筆預算屬於哪一年度。每個年度是一份獨立快照：
//     新增年度時複製前一年度的條目（新 id），之後各年度獨立編輯，
//     改新年度不會改變舊年度報表的基準。
//     periodMonths：這筆金額涵蓋幾個月（月繳=1、季繳=3、半年繳=6、
//     年繳=12、兩年繳=24）。月均 = amount / periodMonths。
//     includeInTotal=false 表示不計入合計（例如已含在其他項目裡的油錢）。
//   Expense { id, date: 'YYYY-MM-DD', budgetItemId, category, name,
//             amount, note }
//     category/name 是記錄當下的快照，預算條目被刪掉時報表還看得懂。

export const PERIOD_OPTIONS = [
  { months: 1, label: '月繳' },
  { months: 3, label: '季繳' },
  { months: 6, label: '半年繳' },
  { months: 12, label: '年繳' },
  { months: 24, label: '兩年繳' },
];

/* ---------- 年度 ---------- */

// 條目所屬年度；舊資料（後端尚未更新）沒有 year 時回傳 null。
export function itemYear(item) {
  const year = Number(item && item.year);
  return Number.isInteger(year) && year > 0 ? year : null;
}

export function itemsForYear(items, year) {
  return items.filter((item) => itemYear(item) === Number(year));
}

// 已建立的預算年度（由小到大）。registeredYears 是後端 Config 裡登記的
// 年度清單，讓「已建立但還沒有條目」的空年度也存在。
export function budgetYearsOf(items, registeredYears = []) {
  const set = new Set();
  for (const y of registeredYears || []) {
    const year = Number(y);
    if (Number.isInteger(year) && year > 0) set.add(year);
  }
  for (const item of items) {
    const year = itemYear(item);
    if (year) set.add(year);
  }
  return [...set].sort((a, b) => a - b);
}

// 新增年度時預設的年份：最新年度 + 1；還沒有任何年度時用今年。
export function defaultNewBudgetYear(years, now = new Date()) {
  return years.length ? Math.max(...years) + 1 : now.getFullYear();
}

// 新增 targetYear 時要複製的來源年度：比它早的最新年度（通常就是前一年）；
// 沒有更早的年度時回傳 null（建立空年度）。
export function copySourceYear(years, targetYear) {
  const earlier = years.filter((y) => y < Number(targetYear));
  return earlier.length ? Math.max(...earlier) : null;
}

// 預算年度選單預設選哪一年：今年有預算就選今年；還沒建立今年預算時選最近的
// 已建立年度（避免跨年當下畫面變 0），完全沒有預算時用今年。
// 使用者切換年度選單後，摘要卡片跟著所選年度，不再回到這個預設值。
export function defaultSelectedYearOf(years, now = new Date()) {
  const current = now.getFullYear();
  if (!years.length || years.includes(current)) return current;
  const earlier = years.filter((y) => y < current);
  return earlier.length ? Math.max(...earlier) : Math.min(...years);
}

export function periodLabel(months) {
  const found = PERIOD_OPTIONS.find((p) => p.months === Number(months));
  return found ? found.label : `每 ${months} 個月`;
}

// 條目本身的月均金額（不看啟用/計入旗標），供顯示用：
// 不計入合計的條目在報表仍要看得到金額，只是不列入合計。
export function monthlyAmount(item) {
  const months = Number(item.periodMonths) || 1;
  return Number(item.amount || 0) / months;
}

// 列入合計的月均：不啟用或不計入合計的條目為 0。
export function monthlyBudget(item) {
  if (!item.active || !item.includeInTotal) return 0;
  return monthlyAmount(item);
}

export function annualBudget(item) {
  return monthlyBudget(item) * 12;
}

export function totalAnnualBudget(items) {
  return items.reduce((sum, item) => sum + annualBudget(item), 0);
}

export function totalMonthlyBudget(items) {
  return items.reduce((sum, item) => sum + monthlyBudget(item), 0);
}

// 報表期間：{ mode: 'year'|'month'|'ytd', year, month(1-12) }
// periodAmount 是條目在該期間的攤提金額（顯示用，不看旗標）；
// periodBudget 是列入合計的部分（不啟用/不計入為 0）。
export function periodAmount(item, period, now = new Date()) {
  const monthly = monthlyAmount(item);
  if (period.mode === 'month') return monthly;
  if (period.mode === 'ytd') {
    const elapsed =
      period.year < now.getFullYear()
        ? 12
        : period.year > now.getFullYear()
          ? 0
          : now.getMonth() + 1;
    return monthly * elapsed;
  }
  return monthly * 12; // year
}

export function periodBudget(item, period, now = new Date()) {
  if (!item.active || !item.includeInTotal) return 0;
  return periodAmount(item, period, now);
}

export function expenseInPeriod(expense, period) {
  const [y, m] = String(expense.date).split('-').map(Number);
  if (y !== period.year) return false;
  if (period.mode === 'month') return m === period.month;
  return true; // year / ytd 都看整年（ytd 的預算已按已過月份攤提）
}

// 依大類彙總報表列：{ category, budget, actual, remaining, usage,
//                     items: [{ item, budget, actual, ... }] }
// 預算基準只用 period.year 那一年度的條目，改其他年度不影響這份報表。
// （沒有 year 的舊條目視為適用所有年度，僅供後端未更新時的相容。）
export function buildReport(allItems, expenses, categories, period, now = new Date()) {
  const items = allItems.filter((i) => itemYear(i) === null || itemYear(i) === Number(period.year));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const actualByItem = new Map();
  const orphanActual = new Map(); // 條目已刪除的花費，依快照大類歸戶

  for (const expense of expenses) {
    if (!expenseInPeriod(expense, period)) continue;
    const item = itemById.get(expense.budgetItemId);
    if (item) {
      // 先累計每條目的實際花費供顯示；是否列入合計在下方 countedActual 決定。
      actualByItem.set(item.id, (actualByItem.get(item.id) || 0) + Number(expense.amount || 0));
    } else {
      const key = expense.category || '未分類';
      orphanActual.set(key, (orphanActual.get(key) || 0) + Number(expense.amount || 0));
    }
  }

  const orderedCategories = [...categories];
  for (const item of items) {
    if (!orderedCategories.includes(item.category)) orderedCategories.push(item.category);
  }
  for (const key of orphanActual.keys()) {
    if (!orderedCategories.includes(key)) orderedCategories.push(key);
  }

  const rows = orderedCategories.map((category) => {
    const categoryItems = items
      .filter((i) => i.category === category)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((item) => {
        // 顯示：不計入合計的條目照常顯示期間預算與實際花費；
        // 停用條目維持原行為，期間預算顯示 0。
        const budget = item.active ? periodAmount(item, period, now) : 0;
        const actual = actualByItem.get(item.id) || 0;
        return {
          item,
          budget,
          actual,
          remaining: budget - actual,
          usage: budget > 0 ? actual / budget : actual > 0 ? Infinity : 0,
          // 合計：預算只有啟用且計入合計的條目才列入大類/總計；
          // 花費只有計入合計的條目才列入（停用條目的花費維持原行為列入）。
          countedBudget: periodBudget(item, period, now),
          countedActual: item.includeInTotal ? actual : 0,
        };
      });
    const budget = categoryItems.reduce((s, r) => s + r.countedBudget, 0);
    const actual =
      categoryItems.reduce((s, r) => s + r.countedActual, 0) + (orphanActual.get(category) || 0);
    return {
      category,
      budget,
      actual,
      remaining: budget - actual,
      usage: budget > 0 ? actual / budget : actual > 0 ? Infinity : 0,
      items: categoryItems,
      orphanActual: orphanActual.get(category) || 0,
    };
  });

  const totalBudget = rows.reduce((s, r) => s + r.budget, 0);
  const totalActual = rows.reduce((s, r) => s + r.actual, 0);
  return {
    rows,
    totalBudget,
    totalActual,
    totalRemaining: totalBudget - totalActual,
    totalUsage: totalBudget > 0 ? totalActual / totalBudget : 0,
  };
}

export function formatMoney(value, symbol = '$') {
  const rounded = Math.round(Number(value || 0));
  return `${symbol}${rounded.toLocaleString('zh-TW')}`;
}

export function formatPercent(usage) {
  if (!isFinite(usage)) return '—';
  return `${(usage * 100).toFixed(1)}%`;
}

// 花費明細篩選：第一層年份、第二層月份，year/month 為空（''/null）表示全部；
// keyword 比對大類、項目名稱與備註。排序由呼叫端決定。
export function filterExpenses(expenses, { year = '', month = '', keyword = '' } = {}) {
  return expenses.filter((e) => {
    const [y, m] = String(e.date).split('-').map(Number);
    if (year !== '' && year !== null && y !== Number(year)) return false;
    if (month !== '' && month !== null && m !== Number(month)) return false;
    if (keyword && !`${e.category} ${e.name} ${e.note}`.includes(keyword)) return false;
    return true;
  });
}
