// 示範模式用的假資料（金額為虛構），讓使用者在完成 Apps Script 設定前
// 先看懂介面。示範模式的修改只存在記憶體，重新整理就消失，不會寫回試算表。

export function demoData() {
  const year = new Date().getFullYear();
  const month = String(new Date().getMonth() + 1).padStart(2, '0');
  return {
    categories: ['居住', '生活費', '交通', '娛樂'],
    budgetItems: [
      { id: 'demo-1', category: '居住', name: '房租', periodMonths: 1, amount: 15000, note: '', includeInTotal: true, active: true, sortOrder: 1 },
      { id: 'demo-2', category: '居住', name: '水電費', periodMonths: 1, amount: 1200, note: '', includeInTotal: true, active: true, sortOrder: 2 },
      { id: 'demo-3', category: '生活費', name: '伙食與日用品', periodMonths: 1, amount: 16000, note: '', includeInTotal: true, active: true, sortOrder: 3 },
      { id: 'demo-4', category: '交通', name: '汽車保險', periodMonths: 12, amount: 12000, note: '', includeInTotal: true, active: true, sortOrder: 4 },
      { id: 'demo-5', category: '交通', name: '油錢', periodMonths: 1, amount: 3000, note: '已含在生活費', includeInTotal: false, active: true, sortOrder: 5 },
      { id: 'demo-6', category: '娛樂', name: '旅遊預算', periodMonths: 12, amount: 60000, note: '年度上限', includeInTotal: true, active: true, sortOrder: 6 },
    ],
    expenses: [
      { id: 'demo-e1', date: `${year}-${month}-01`, budgetItemId: 'demo-1', category: '居住', name: '房租', amount: 15000, note: '' },
      { id: 'demo-e2', date: `${year}-${month}-05`, budgetItemId: 'demo-3', category: '生活費', name: '伙食與日用品', amount: 4200, note: '超市採買' },
      { id: 'demo-e3', date: `${year}-${month}-10`, budgetItemId: 'demo-6', category: '娛樂', name: '旅遊預算', amount: 8500, note: '機票訂金' },
    ],
  };
}
