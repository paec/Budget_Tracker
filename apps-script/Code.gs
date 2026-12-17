/**
 * Budget Tracker 後端（Google Apps Script）
 *
 * 部署方式見 docs/SETUP.md。重點：
 * - 這支程式綁在你的預算試算表上，以你的身分執行，試算表本身保持私人。
 * - 網頁每次請求都要帶通行密碼；密碼以 SHA-256 雜湊存在 Script Properties，
 *   不寫在程式碼裡。第一次設定：到「專案設定 > 指令碼屬性」新增
 *   PASSPHRASE = 你自訂的密碼，然後執行一次 setup()，它會把密碼轉成雜湊
 *   並刪掉明碼，同時建立需要的分頁。
 * - 首次執行時若 BudgetItems 是空的，會自動從你原本的預算表
 *   （含「大類 / 項目名稱 / 計費頻率 / 輸入金額」欄位的分頁）匯入條目，
 *   原本的分頁不會被修改。
 */

var SHEETS = {
  budget: 'BudgetItems',
  expenses: 'Expenses',
  config: 'Config',
};

var HEADERS = {
  BudgetItems: ['id', 'category', 'name', 'periodMonths', 'amount', 'note', 'includeInTotal', 'active', 'sortOrder', 'updatedAt'],
  Expenses: ['id', 'date', 'budgetItemId', 'category', 'name', 'amount', 'note', 'createdAt', 'updatedAt'],
  Config: ['key', 'value'],
};

/** 第一次設定時手動執行一次（在 Apps Script 編輯器選 setup 後按執行）。 */
function setup() {
  var props = PropertiesService.getScriptProperties();
  var plain = props.getProperty('PASSPHRASE');
  if (plain) {
    props.setProperty('PASSPHRASE_SHA256', sha256Hex_(plain));
    props.deleteProperty('PASSPHRASE');
    Logger.log('通行密碼已轉為雜湊儲存，明碼已刪除。');
  }
  if (!props.getProperty('PASSPHRASE_SHA256')) {
    throw new Error('尚未設定密碼：請先在「專案設定 > 指令碼屬性」新增 PASSPHRASE，再執行 setup()。');
  }
  var seeded = ensureWorkbook_();
  Logger.log(seeded ? '已建立分頁並從原預算表匯入條目。' : '分頁已就緒（已有資料，未重新匯入）。');
}

function doGet() {
  return json_({ ok: true, result: { service: 'budget-tracker', message: '後端運作中，請從網頁連接。' } });
}

function doPost(e) {
  try {
    var request = JSON.parse(e.postData.contents);
    checkPassphrase_(request.passphrase);
    var payload = request.payload || {};
    var result;
    switch (request.action) {
      case 'bootstrap':
        result = withLock_(function () {
          var seeded = ensureWorkbook_();
          var data = readAll_();
          data.seeded = seeded;
          return data;
        });
        break;
      case 'saveBudgetItem':
        result = withLock_(function () { saveBudgetItem_(payload.item); return readAll_(); });
        break;
      case 'deleteBudgetItem':
        result = withLock_(function () { deleteRowById_(SHEETS.budget, payload.id); return readAll_(); });
        break;
      case 'saveExpense':
        result = withLock_(function () { saveExpense_(payload.expense); return readAll_(); });
        break;
      case 'deleteExpense':
        result = withLock_(function () { deleteRowById_(SHEETS.expenses, payload.id); return readAll_(); });
        break;
      case 'saveCategories':
        result = withLock_(function () { saveCategories_(payload.categories); return readAll_(); });
        break;
      default:
        throw new Error('未知操作：' + request.action);
    }
    return json_({ ok: true, result: result });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

/* ---------- 認證 ---------- */

function checkPassphrase_(passphrase) {
  var expected = PropertiesService.getScriptProperties().getProperty('PASSPHRASE_SHA256');
  if (!expected) {
    throw new Error('後端尚未設定通行密碼，請依 docs/SETUP.md 完成設定。');
  }
  if (!passphrase || sha256Hex_(String(passphrase)) !== expected) {
    throw new Error('通行密碼錯誤。');
  }
}

function sha256Hex_(text) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    var v = b < 0 ? b + 256 : b;
    return ('0' + v.toString(16)).slice(-2);
  }).join('');
}

/* ---------- 工作表結構與種子匯入 ---------- */

/** 建立需要的分頁；BudgetItems 為空時嘗試從原預算表匯入。回傳是否匯入。 */
function ensureWorkbook_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEETS).forEach(function (key) {
    var name = SHEETS[key];
    var sheet = ss.getSheetByName(name);
    if (!sheet) sheet = ss.insertSheet(name);
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]);
      sheet.setFrozenRows(1);
    }
  });

  var budgetSheet = ss.getSheetByName(SHEETS.budget);
  if (budgetSheet.getLastRow() > 1) return false;

  var seed = readSeedFromOriginalSheet_(ss);
  if (!seed || seed.items.length === 0) return false;

  var now = new Date().toISOString();
  var rows = seed.items.map(function (item, index) {
    return [Utilities.getUuid(), item.category, item.name, item.periodMonths, item.amount,
      item.note, item.includeInTotal, true, index + 1, now];
  });
  budgetSheet.getRange(2, 1, rows.length, HEADERS.BudgetItems.length).setValues(rows);
  if (!readCategories_().length) saveCategories_(seed.categories);
  return true;
}

/** 在原有分頁中找含「大類/項目名稱/計費頻率/輸入金額」表頭的表格並解析。 */
function readSeedFromOriginalSheet_(ss) {
  var ownSheets = Object.keys(SHEETS).map(function (k) { return SHEETS[k]; });
  var sheets = ss.getSheets().filter(function (s) { return ownSheets.indexOf(s.getName()) === -1; });

  for (var s = 0; s < sheets.length; s++) {
    var values = sheets[s].getDataRange().getValues();
    for (var r = 0; r < Math.min(values.length, 10); r++) {
      var header = values[r].map(function (c) { return String(c).trim(); });
      var col = {
        category: header.indexOf('大類'),
        name: header.indexOf('項目名稱'),
        frequency: header.indexOf('計費頻率'),
        amount: header.indexOf('輸入金額'),
        note: header.indexOf('備註'),
      };
      if (col.category === -1 || col.name === -1 || col.amount === -1) continue;

      var items = [];
      var categories = [];
      for (var i = r + 1; i < values.length; i++) {
        var row = values[i];
        var rawCategory = String(row[col.category] || '').trim();
        var name = String(row[col.name] || '').trim();
        if (!rawCategory || !name) continue;
        var includeInTotal = rawCategory.indexOf('不計') === -1;
        var category = rawCategory.replace(/[（(]不計[）)]/g, '').trim();
        if (categories.indexOf(category) === -1) categories.push(category);
        items.push({
          category: category,
          name: name,
          periodMonths: frequencyToMonths_(col.frequency === -1 ? '' : String(row[col.frequency] || '')),
          amount: parseAmount_(row[col.amount]),
          note: col.note === -1 ? '' : String(row[col.note] || '').trim(),
          includeInTotal: includeInTotal,
        });
      }
      if (items.length) return { items: items, categories: categories };
    }
  }
  return null;
}

function frequencyToMonths_(text) {
  if (text.indexOf('兩年') !== -1 || text.indexOf('二年') !== -1) return 24;
  if (text.indexOf('半年') !== -1) return 6;
  if (text.indexOf('季') !== -1) return 3;
  if (text.indexOf('年') !== -1) return 12;
  return 1; // 月繳或無法辨識時以月繳計，之後可在網頁上改
}

function parseAmount_(value) {
  if (typeof value === 'number') return value;
  var n = Number(String(value).replace(/[^0-9.\-]/g, ''));
  return isNaN(n) ? 0 : n;
}

/* ---------- 讀取 ---------- */

function readAll_() {
  var budgetItems = readRows_(SHEETS.budget).map(function (row) {
    return {
      id: String(row.id),
      category: String(row.category || ''),
      name: String(row.name || ''),
      periodMonths: Number(row.periodMonths) || 1,
      amount: Number(row.amount) || 0,
      note: String(row.note || ''),
      includeInTotal: toBool_(row.includeInTotal, true),
      active: toBool_(row.active, true),
      sortOrder: Number(row.sortOrder) || 0,
    };
  });
  var expenses = readRows_(SHEETS.expenses).map(function (row) {
    return {
      id: String(row.id),
      date: normalizeDate_(row.date),
      budgetItemId: String(row.budgetItemId || ''),
      category: String(row.category || ''),
      name: String(row.name || ''),
      amount: Number(row.amount) || 0,
      note: String(row.note || ''),
    };
  });
  var categories = readCategories_();
  if (!categories.length) {
    budgetItems.forEach(function (item) {
      if (categories.indexOf(item.category) === -1) categories.push(item.category);
    });
  }
  return { categories: categories, budgetItems: budgetItems, expenses: expenses };
}

function readRows_(sheetName) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var header = values[0].map(function (c) { return String(c).trim(); });
  return values.slice(1)
    .filter(function (row) { return row.some(function (c) { return c !== '' && c !== null; }); })
    .map(function (row) {
      var obj = {};
      header.forEach(function (key, i) { obj[key] = row[i]; });
      return obj;
    });
}

function readCategories_() {
  var rows = readRows_(SHEETS.config);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].key) === 'categories') {
      try {
        var parsed = JSON.parse(String(rows[i].value || '[]'));
        return Array.isArray(parsed) ? parsed.map(String) : [];
      } catch (e) {
        return [];
      }
    }
  }
  return [];
}

function toBool_(value, fallback) {
  if (value === '' || value === null || value === undefined) return fallback;
  if (typeof value === 'boolean') return value;
  return String(value).toLowerCase() !== 'false';
}

function normalizeDate_(value) {
  if (value instanceof Date) {
    return Utilities.formatDate(value, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  }
  return String(value || '').slice(0, 10);
}

/* ---------- 寫入 ---------- */

function saveBudgetItem_(item) {
  if (!item) throw new Error('缺少預算條目資料。');
  var category = String(item.category || '').trim();
  var name = String(item.name || '').trim();
  var amount = Number(item.amount);
  var periodMonths = Number(item.periodMonths);
  if (!category || !name) throw new Error('大類與項目名稱不能空白。');
  if (!isFinite(amount) || amount < 0) throw new Error('金額必須是 0 以上的數字。');
  if (!isFinite(periodMonths) || periodMonths <= 0) throw new Error('計費頻率不正確。');

  var row = [
    item.id || Utilities.getUuid(), category, name, periodMonths, amount,
    String(item.note || ''), item.includeInTotal !== false, item.active !== false,
    Number(item.sortOrder) || 0, new Date().toISOString(),
  ];
  upsertRow_(SHEETS.budget, row);
}

function saveExpense_(expense) {
  if (!expense) throw new Error('缺少花費資料。');
  var date = String(expense.date || '');
  var amount = Number(expense.amount);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('日期格式應為 YYYY-MM-DD。');
  if (!expense.budgetItemId) throw new Error('請選擇預算條目。');
  if (!isFinite(amount) || amount < 0) throw new Error('金額必須是 0 以上的數字。');

  var existing = expense.id ? findRow_(SHEETS.expenses, expense.id) : null;
  var now = new Date().toISOString();
  var row = [
    expense.id || Utilities.getUuid(), date, String(expense.budgetItemId),
    String(expense.category || ''), String(expense.name || ''), amount,
    String(expense.note || ''), existing ? existing.createdAt : now, now,
  ];
  upsertRow_(SHEETS.expenses, row);
}

function saveCategories_(categories) {
  if (!Array.isArray(categories)) throw new Error('大類清單格式不正確。');
  var cleaned = categories.map(function (c) { return String(c).trim(); }).filter(Boolean);
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.config);
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]) === 'categories') {
      sheet.getRange(i + 1, 2).setValue(JSON.stringify(cleaned));
      return;
    }
  }
  sheet.appendRow(['categories', JSON.stringify(cleaned)]);
}

function findRow_(sheetName, id) {
  var rows = readRows_(sheetName);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id) === String(id)) return rows[i];
  }
  return null;
}

function upsertRow_(sheetName, row) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]) === String(row[0])) {
      sheet.getRange(i + 1, 1, 1, row.length).setValues([row]);
      return;
    }
  }
  sheet.appendRow(row);
}

function deleteRowById_(sheetName, id) {
  if (!id) throw new Error('缺少要刪除的 id。');
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]) === String(id)) {
      sheet.deleteRow(i + 1);
      return;
    }
  }
  throw new Error('找不到要刪除的資料（可能已被刪除，請重新載入）。');
}

/* ---------- 工具 ---------- */

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
