// 待儲存清單（pending changes）純函式，不碰畫面與網路，方便測試。
//
// 批量編輯流程：編輯先進待儲存清單（本機），按「全部儲存」才一次送後端。
// 清單形狀：{ upserts: { [id]: row }, deleteIds: [id, ...] }
//   upserts：新增或修改的列（新增列的 id 由前端產生，見 newId）
//   deleteIds：要刪除的既有列 id
// 所有函式都回傳新的清單物件，不修改傳入的清單，方便 Vue 響應式更新。
//
// 顯示時用 applyPending 把清單疊到已儲存資料上，列上會多一個
// _pending 標記：'new'（新增未儲存）/ 'modified'（修改未儲存）/
// 'delete'（待刪除）。摘要與報表不吃疊加後的資料，只看已儲存資料，
// 所以待儲存期間摘要不會即時預覽，儲存成功後才更新。

export function emptyPending() {
  return { upserts: {}, deleteIds: [] };
}

export function pendingCount(pending) {
  return Object.keys(pending.upserts).length + pending.deleteIds.length;
}

export function hasPending(pending) {
  return pendingCount(pending) > 0;
}

// 新增列的 id 由前端產生：重送同一批時後端以 id 對應，不會產生重複資料。
export function newId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  // 非安全環境（randomUUID 不可用）時的退路，格式比照 UUID v4。
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// 把一筆新增/修改放進清單。同一筆重複編輯以最後一次為準；
// 若該筆原本標記待刪除，改為修改（從刪除清單移除）。
export function stageUpsert(pending, row) {
  return {
    upserts: { ...pending.upserts, [row.id]: row },
    deleteIds: pending.deleteIds.filter((id) => id !== row.id),
  };
}

// 把一筆刪除放進清單。savedIds 是已儲存資料的 id 集合：
// 刪的是還沒儲存的新增列時，直接把新增取消即可，不需要送刪除給後端；
// 刪的是既有列時，移除可能存在的修改，改標記待刪除。
export function stageDelete(pending, id, savedIds) {
  const upserts = { ...pending.upserts };
  delete upserts[id];
  const isSaved = savedIds && savedIds.has(id);
  return {
    upserts,
    deleteIds: isSaved && !pending.deleteIds.includes(id)
      ? [...pending.deleteIds, id]
      : [...pending.deleteIds],
  };
}

// 取消一筆待刪除（列回到已儲存狀態；刪除前若有未儲存修改，該修改已在
// stageDelete 時移除，不會復原）。
export function unstageDelete(pending, id) {
  return {
    upserts: { ...pending.upserts },
    deleteIds: pending.deleteIds.filter((d) => d !== id),
  };
}

// 放棄全部待儲存變更。
export function discardPending() {
  return emptyPending();
}

// 送後端的 payload：{ upserts: [row...], deleteIds: [id...] }
export function pendingPayload(pending) {
  return {
    upserts: Object.values(pending.upserts),
    deleteIds: [...pending.deleteIds],
  };
}

// 把待儲存清單疊到已儲存列上供顯示：修改列顯示新值、新增列出現在最後、
// 待刪除列保留原列並標記（畫面以刪除線呈現），每列帶 _pending 標記。
export function applyPending(savedRows, pending) {
  const deleteSet = new Set(pending.deleteIds);
  const savedIds = new Set(savedRows.map((row) => row.id));
  const display = savedRows.map((row) => {
    if (deleteSet.has(row.id)) return { ...row, _pending: 'delete' };
    const upsert = pending.upserts[row.id];
    if (upsert) return { ...upsert, _pending: 'modified' };
    return row;
  });
  for (const row of Object.values(pending.upserts)) {
    if (!savedIds.has(row.id)) display.push({ ...row, _pending: 'new' });
  }
  return display;
}

// 把待儲存清單真正套用到已儲存資料（示範模式全部儲存時用；
// 正式模式以後端回傳資料為準，不走這裡）。
export function commitPending(savedRows, pending) {
  const deleteSet = new Set(pending.deleteIds);
  const savedIds = new Set(savedRows.map((row) => row.id));
  const next = savedRows
    .filter((row) => !deleteSet.has(row.id))
    .map((row) => pending.upserts[row.id] || row);
  for (const row of Object.values(pending.upserts)) {
    if (!savedIds.has(row.id)) next.push(row);
  }
  return next;
}

/* ---------- 驗證（比照後端規則，加入清單前先擋下明顯錯誤） ---------- */

export function validateBudgetItem(item) {
  if (!item) return '缺少預算條目資料。';
  if (!String(item.category || '').trim() || !String(item.name || '').trim()) {
    return '大類與項目名稱不能空白。';
  }
  const amount = Number(item.amount);
  if (!Number.isFinite(amount) || amount < 0) return '金額必須是 0 以上的數字。';
  const periodMonths = Number(item.periodMonths);
  if (!Number.isFinite(periodMonths) || periodMonths <= 0) return '計費頻率不正確。';
  const year = Number(item.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return '預算年度不正確。';
  return null;
}

export function validateExpense(expense) {
  if (!expense) return '缺少花費資料。';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(expense.date || ''))) {
    return '日期格式應為 YYYY-MM-DD。';
  }
  if (!expense.budgetItemId) return '請選擇預算條目。';
  const amount = Number(expense.amount);
  if (!Number.isFinite(amount) || amount < 0) return '金額必須是 0 以上的數字。';
  return null;
}

// 檢查整份待儲存清單，回傳第一個錯誤訊息（含第幾筆），全部合格回傳 null。
export function validatePending(pending, validateRow, label) {
  const rows = Object.values(pending.upserts);
  for (let i = 0; i < rows.length; i += 1) {
    const problem = validateRow(rows[i]);
    if (problem) return `第 ${i + 1} 筆${label}：${problem}`;
  }
  return null;
}

// 花費的 category/name 快照在全部儲存當下依目前條目重新解析，
// 避免預算改名還沒儲存、花費先存了舊名。找不到條目（已刪除）時保留原快照。
export function resolveExpenseSnapshots(expenses, items) {
  const byId = new Map(items.map((item) => [item.id, item]));
  return expenses.map((expense) => {
    const item = byId.get(expense.budgetItemId);
    return item ? { ...expense, category: item.category, name: item.name } : expense;
  });
}
