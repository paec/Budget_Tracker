import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { annualBudget, buildReport, monthlyBudget, totalAnnualBudget } from '../src/lib/budget.js';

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
  it('單月報表預算為月均', () => {
    const report = buildReport(items, expenses, ['居住'], { mode: 'month', year: 2026, month: 3 });
    assert.equal(report.totalActual, 13000);
    assert.ok(Math.abs(report.totalBudget - (13000 + 11000 / 12 + 8900 / 24)) < 1e-9);
  });
});
