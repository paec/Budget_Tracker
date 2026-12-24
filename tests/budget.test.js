import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  annualBudget, budgetYearsOf, buildReport, copySourceYear, defaultNewBudgetYear,
  defaultSelectedYearOf, filterExpenses, itemsForYear, monthlyBudget, totalAnnualBudget, totalMonthlyBudget,
} from '../src/lib/budget.js';

const items = [
  { id: 'a', category: '居住', name: '房租', periodMonths: 1, amount: 13000, includeInTotal: true, active: true, sortOrder: 1 },
  { id: 'b', category: '交通', name: '牌照稅', periodMonths: 12, amount: 11000, includeInTotal: true, active: true, sortOrder: 2 },
  { id: 'c', category: '交通', name: '油錢', periodMonths: 1, amount: 3000, includeInTotal: false, active: true, sortOrder: 3 },
  { id: 'd', category: '通訊', name: '網路', periodMonths: 24, amount: 8900, includeInTotal: true, active: true, sortOrder: 4 },
];

describe('預算攤提', () => {
  it('月繳與年繳換算', () => {
    assert.equal(monthlyBudget(items[0]), 13000);
    assert.equal(annualBudget(items[0]), 156000);
    assert.ok(Math.abs(monthlyBudget(items[1]) - 11000 / 12) < 1e-9);
    assert.equal(annualBudget(items[1]), 11000);
  });
  it('兩年繳年金額為一半', () => {
    assert.equal(annualBudget(items[3]), 4450);
  });
  it('不計入合計的條目不算進總額', () => {
    assert.equal(monthlyBudget(items[2]), 0);
    assert.equal(totalAnnualBudget(items), 156000 + 11000 + 4450);
    assert.ok(Math.abs(totalMonthlyBudget(items) - (13000 + 11000 / 12 + 8900 / 24)) < 1e-9);
  });
});

describe('報表', () => {
  const expenses = [
    { id: 'e1', date: '2026-03-01', budgetItemId: 'a', category: '居住', name: '房租', amount: 13000 },
    { id: 'e2', date: '2026-04-01', budgetItemId: 'b', category: '交通', name: '牌照稅', amount: 11500 },
    { id: 'e3', date: '2026-04-02', budgetItemId: 'c', category: '交通', name: '油錢', amount: 2800 },
    { id: 'e4', date: '2025-12-31', budgetItemId: 'a', category: '居住', name: '房租', amount: 13000 },
    { id: 'e5', date: '2026-05-01', budgetItemId: 'gone', category: '居住', name: '舊項目', amount: 500 },
  ];
  it('整年報表只算該年度、不計條目的花費不算、孤兒花費歸大類', () => {
    const report = buildReport(items, expenses, ['居住', '交通', '通訊'], { mode: 'year', year: 2026 });
    assert.equal(report.totalBudget, 156000 + 11000 + 4450);
    assert.equal(report.totalActual, 13000 + 11500 + 500);
    const housing = report.rows.find((r) => r.category === '居住');
    assert.equal(housing.orphanActual, 500);
  });
  it('不啟用條目報表顯示金額，但預算與花費都不列入合計', () => {
    const withInactive = [
      ...items,
      { id: 'f', category: '居住', name: '水電費', periodMonths: 1, amount: 1200, includeInTotal: true, active: false, sortOrder: 5 },
    ];
    const report = buildReport(
      withInactive,
      [...expenses, { id: 'e6', date: '2026-03-05', budgetItemId: 'f', category: '居住', name: '水電費', amount: 1000 }],
      ['居住', '交通', '通訊'],
      { mode: 'year', year: 2026 },
    );
    const row = report.rows.find((r) => r.category === '居住').items.find((r) => r.item.id === 'f');
    assert.equal(row.budget, 14400); // 顯示期間預算，不是 0
    assert.equal(row.actual, 1000); // 顯示實際花費
    assert.equal(report.totalBudget, 156000 + 11000 + 4450); // 不含水電費
    assert.equal(report.totalActual, 13000 + 11500 + 500); // 不含水電費花費
  });
  it('單月報表預算為月均', () => {
    const report = buildReport(items, expenses, ['居住'], { mode: 'month', year: 2026, month: 3 });
    assert.equal(report.totalActual, 13000);
    assert.ok(Math.abs(report.totalBudget - (13000 + 11000 / 12 + 8900 / 24)) < 1e-9);
  });
});

describe('年度預算', () => {
  // 同一項目在兩個年度金額不同（2027 房租調漲），各年度是獨立快照。
  const yearlyItems = [
    { id: 'rent-2026', year: 2026, category: '居住', name: '房租', periodMonths: 1, amount: 13000, includeInTotal: true, active: true, sortOrder: 1 },
    { id: 'rent-2027', year: 2027, category: '居住', name: '房租', periodMonths: 1, amount: 15000, includeInTotal: true, active: true, sortOrder: 1 },
  ];
  const yearlyExpenses = [
    { id: 'y1', date: '2026-06-01', budgetItemId: 'rent-2026', category: '居住', name: '房租', amount: 13000 },
    { id: 'y2', date: '2027-06-01', budgetItemId: 'rent-2027', category: '居住', name: '房租', amount: 15000 },
  ];

  it('報表只用該年度預算當基準，改新年度不影響舊年度', () => {
    const report2026 = buildReport(yearlyItems, yearlyExpenses, ['居住'], { mode: 'year', year: 2026 });
    assert.equal(report2026.totalBudget, 13000 * 12);
    assert.equal(report2026.totalActual, 13000);
    const report2027 = buildReport(yearlyItems, yearlyExpenses, ['居住'], { mode: 'year', year: 2027 });
    assert.equal(report2027.totalBudget, 15000 * 12);
    assert.equal(report2027.totalActual, 15000);
  });

  it('itemsForYear 與 budgetYearsOf（含空年度登記）', () => {
    assert.deepEqual(itemsForYear(yearlyItems, 2027).map((i) => i.id), ['rent-2027']);
    assert.deepEqual(budgetYearsOf(yearlyItems, [2028]), [2026, 2027, 2028]);
    assert.deepEqual(budgetYearsOf([], []), []);
  });

  it('新增年度預設年份與複製來源（前一年度）', () => {
    assert.equal(defaultNewBudgetYear([2026], new Date(2026, 11, 17)), 2027);
    assert.equal(defaultNewBudgetYear([], new Date(2026, 11, 17)), 2026);
    assert.equal(copySourceYear([2025, 2026], 2027), 2026);
    // 跳過一年建立時，複製比新年度早的最新年度。
    assert.equal(copySourceYear([2025, 2026], 2028), 2026);
    assert.equal(copySourceYear([2026], 2026), null);
    assert.equal(copySourceYear([], 2027), null);
  });

  it('預設選取年度：今年未建立時選最近已建立年度', () => {
    assert.equal(defaultSelectedYearOf([2026, 2027], new Date(2027, 0, 1)), 2027);
    assert.equal(defaultSelectedYearOf([2026], new Date(2027, 0, 1)), 2026);
    assert.equal(defaultSelectedYearOf([2028], new Date(2027, 0, 1)), 2028);
    assert.equal(defaultSelectedYearOf([], new Date(2027, 0, 1)), 2027);
  });
});

describe('花費篩選（年/月兩層）', () => {
  const list = [
    { id: '1', date: '2026-06-15', category: '居住', name: '房租', note: '', amount: 100 },
    { id: '2', date: '2026-07-01', category: '居住', name: '房租', note: '', amount: 100 },
    { id: '3', date: '2025-06-15', category: '交通', name: '油錢', note: '加油', amount: 50 },
  ];
  it('只選年份看整年、再選月份縮小、全部年份加月份跨年比對', () => {
    assert.deepEqual(filterExpenses(list, { year: 2026 }).map((e) => e.id), ['1', '2']);
    assert.deepEqual(filterExpenses(list, { year: 2026, month: 6 }).map((e) => e.id), ['1']);
    assert.deepEqual(filterExpenses(list, { month: 6 }).map((e) => e.id), ['1', '3']);
    assert.deepEqual(filterExpenses(list, {}).map((e) => e.id), ['1', '2', '3']);
    assert.deepEqual(filterExpenses(list, { year: '', month: '', keyword: '加油' }).map((e) => e.id), ['3']);
  });
});
