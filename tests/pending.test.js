import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyPending, commitPending, discardPending, emptyPending, hasPending,
  pendingCount, pendingPayload, resolveExpenseSnapshots, stageDelete,
  stageUpsert, unstageDelete, validateBudgetItem, validateExpense, validatePending,
} from '../src/lib/pending.js';

const saved = [
  { id: 'a', category: '居住', name: '房租', amount: 15000 },
  { id: 'b', category: '交通', name: '油錢', amount: 3000 },
  { id: 'c', category: '娛樂', name: '旅遊', amount: 60000 },
];
const savedIds = new Set(saved.map((r) => r.id));

describe('待儲存清單疊加', () => {
  it('新增、修改、刪除同時疊加顯示並標記', () => {
    let p = emptyPending();
    p = stageUpsert(p, { id: 'a', category: '居住', name: '房租', amount: 16000 });
    p = stageUpsert(p, { id: 'new1', category: '交通', name: '停車費', amount: 2000 });
    p = stageDelete(p, 'c', savedIds);
    assert.equal(pendingCount(p), 3);
    assert.ok(hasPending(p));

    const display = applyPending(saved, p);
    assert.deepEqual(
      display.map((r) => [r.id, r.amount, r._pending || null]),
      [
        ['a', 16000, 'modified'],
        ['b', 3000, null],
        ['c', 60000, 'delete'],
        ['new1', 2000, 'new'],
      ],
    );
    // 已儲存資料本身不被疊加影響（摘要/報表只看已儲存）。
    assert.equal(saved[0].amount, 15000);
  });

  it('同一筆重複編輯以最後一次為準，筆數不增加', () => {
    let p = stageUpsert(emptyPending(), { id: 'a', amount: 16000 });
    p = stageUpsert(p, { id: 'a', amount: 17000 });
    assert.equal(pendingCount(p), 1);
    assert.equal(pendingPayload(p).upserts[0].amount, 17000);
  });

  it('刪除還沒儲存的新增列只是取消新增，不進刪除清單', () => {
    let p = stageUpsert(emptyPending(), { id: 'new1', amount: 2000 });
    p = stageDelete(p, 'new1', savedIds);
    assert.equal(pendingCount(p), 0);
    assert.deepEqual(pendingPayload(p), { upserts: [], deleteIds: [] });
  });

  it('修改後再刪除既有列：只剩待刪除；取消刪除回到原列', () => {
    let p = stageUpsert(emptyPending(), { id: 'a', amount: 16000 });
    p = stageDelete(p, 'a', savedIds);
    assert.deepEqual(pendingPayload(p), { upserts: [], deleteIds: ['a'] });
    p = unstageDelete(p, 'a');
    assert.equal(pendingCount(p), 0);
    assert.equal(applyPending(saved, p)[0].amount, 15000);
  });

  it('待刪除的列重新編輯會改回修改', () => {
    let p = stageDelete(emptyPending(), 'b', savedIds);
    p = stageUpsert(p, { id: 'b', amount: 3500 });
    assert.deepEqual(pendingPayload(p).deleteIds, []);
    assert.equal(applyPending(saved, p)[1]._pending, 'modified');
  });

  it('放棄變更清空清單，顯示回到已儲存資料', () => {
    let p = stageUpsert(emptyPending(), { id: 'a', amount: 1 });
    p = stageDelete(p, 'b', savedIds);
    p = discardPending();
    assert.equal(hasPending(p), false);
    assert.deepEqual(applyPending(saved, p).map((r) => r.id), ['a', 'b', 'c']);
  });

  it('commitPending 套用新增/修改/刪除（示範模式全部儲存）', () => {
    let p = emptyPending();
    p = stageUpsert(p, { id: 'a', category: '居住', name: '房租', amount: 16000 });
    p = stageUpsert(p, { id: 'new1', category: '交通', name: '停車費', amount: 2000 });
    p = stageDelete(p, 'c', savedIds);
    const next = commitPending(saved, p);
    assert.deepEqual(next.map((r) => [r.id, r.amount]), [['a', 16000], ['b', 3000], ['new1', 2000]]);
  });
});

describe('待儲存驗證', () => {
  const goodItem = {
    id: 'x', year: 2026, category: '居住', name: '房租',
    periodMonths: 1, amount: 15000, includeInTotal: true,
  };
  it('預算條目驗證比照後端規則', () => {
    assert.equal(validateBudgetItem(goodItem), null);
    assert.match(validateBudgetItem({ ...goodItem, name: ' ' }), /不能空白/);
    assert.match(validateBudgetItem({ ...goodItem, amount: -1 }), /0 以上/);
    assert.match(validateBudgetItem({ ...goodItem, amount: 'abc' }), /0 以上/);
    assert.match(validateBudgetItem({ ...goodItem, periodMonths: 0 }), /頻率/);
    assert.match(validateBudgetItem({ ...goodItem, year: 1999 }), /年度/);
  });

  it('花費驗證比照後端規則', () => {
    const good = { id: 'e', date: '2026-01-01', budgetItemId: 'a', amount: 100 };
    assert.equal(validateExpense(good), null);
    assert.match(validateExpense({ ...good, date: '2026/01/01' }), /YYYY-MM-DD/);
    assert.match(validateExpense({ ...good, budgetItemId: '' }), /選擇預算條目/);
    assert.match(validateExpense({ ...good, amount: -5 }), /0 以上/);
  });

  it('validatePending 指出第幾筆不合格，合格回傳 null', () => {
    let p = stageUpsert(emptyPending(), goodItem);
    p = stageUpsert(p, { ...goodItem, id: 'y', amount: -1 });
    assert.match(validatePending(p, validateBudgetItem, '預算條目'), /第 2 筆預算條目/);
    assert.equal(validatePending(stageUpsert(emptyPending(), goodItem), validateBudgetItem, '預算條目'), null);
  });
});

describe('花費快照重新解析', () => {
  it('依目前條目更新 category/name，找不到條目保留原快照', () => {
    const items = [{ id: 'a', category: '居住', name: '房租（新名）' }];
    const expenses = [
      { id: 'e1', budgetItemId: 'a', category: '居住', name: '房租', amount: 1 },
      { id: 'e2', budgetItemId: 'gone', category: '娛樂', name: '旅遊', amount: 2 },
    ];
    const resolved = resolveExpenseSnapshots(expenses, items);
    assert.equal(resolved[0].name, '房租（新名）');
    assert.equal(resolved[1].name, '旅遊');
  });
});
