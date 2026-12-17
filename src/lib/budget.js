// 預算計算邏輯（純函式，不碰畫面與網路，方便測試）
//
// 資料模型：
//   BudgetItem { id, category, name, periodMonths, amount, note,
//                includeInTotal, active, sortOrder }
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

export function periodLabel(months) {
  const found = PERIOD_OPTIONS.find((p) => p.months === Number(months));
  return found ? found.label : `每 ${months} 個月`;
}

export function monthlyBudget(item) {
  if (!item.active || !item.includeInTotal) return 0;
  const months = Number(item.periodMonths) || 1;
  return Number(item.amount || 0) / months;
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
// 回傳該期間的預算（依月均攤提）與花費篩選函式。
export function periodBudget(item, period, now = new Date()) {
  const monthly = monthlyBudget(item);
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

export function expenseInPeriod(expense, period) {
  const [y, m] = String(expense.date).split('-').map(Number);
  if (y !== period.year) return false;
  if (period.mode === 'month') return m === period.month;
  return true; // year / ytd 都看整年（ytd 的預算已按已過月份攤提）
}

// 依大類彙總報表列：{ category, budget, actual, remaining, usage,
//                     items: [{ item, budget, actual, ... }] }
export function buildReport(items, expenses, categories, period, now = new Date()) {
  const itemById = new Map(items.map((i) => [i.id, i]));
  const actualByItem = new Map();
  const orphanActual = new Map(); // 條目已刪除的花費，依快照大類歸戶

  for (const expense of expenses) {
    if (!expenseInPeriod(expense, period)) continue;
    const item = itemById.get(expense.budgetItemId);
    if (item) {
      if (!item.includeInTotal) continue; // 不計入合計的條目，花費也不計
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
        const budget = periodBudget(item, period, now);
        const actual = actualByItem.get(item.id) || 0;
        return {
          item,
          budget,
          actual,
          remaining: budget - actual,
          usage: budget > 0 ? actual / budget : actual > 0 ? Infinity : 0,
        };
      });
    const budget = categoryItems.reduce((s, r) => s + r.budget, 0);
    const actual =
      categoryItems.reduce((s, r) => s + r.actual, 0) + (orphanActual.get(category) || 0);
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
