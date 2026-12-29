// 備份：批量編輯改版前的 Code.gs（2026-12-29），不要部署這份。
// 退版時才貼回，並須先手動把 active 欄加回 includeInTotal 與 sortOrder 之間（值填 TRUE），
// 否則舊版照欄位順序寫入會錯位。詳見 docs/PLAN-batch-edit.md 第 3、5 節。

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
 * - 預算依年度分開：BudgetItems 每列有 year 欄位，每個年度是一份獨立
 *   快照。新增年度（createBudgetYear）會複製前一年度的全部條目（新 id），
 *   之後各年度獨立編輯，舊年度報表基準不變。已建立的年度清單存在
 *   Config 的 budgetYears，讓還沒有條目的空年度也存在。
 * - 舊版遷移：BudgetItems 沒有 year 欄位或 year 空白的既有條目，
 *   會在第一次執行新版時自動補上「今年」；若既有預算其實屬於其他年度，
 *   直接在試算表把 year 欄改成正確年份即可。
 */

var SHEETS = {
  budget: 'BudgetItems',
  expenses: 'Expenses',
  config: 'Config',
};

var HEADERS = {
  // year 加在最後一欄，舊版試算表遷移時只需在尾端補欄位、不動既有欄位順序。
  BudgetItems: ['id', 'category', 'name', 'periodMonths', 'amount', 'note', 'includeInTotal', 'active', 'sortOrder', 'updatedAt', 'year'],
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
    var result = withLock_(function () {
      // 每個操作前先確保分頁結構與年度遷移完成（冪等，個人試算表成本很低）。
      var seeded = ensureWorkbook_();
      var data;
      switch (request.action) {
        case 'bootstrap':
          data = readAll_();
          data.seeded = seeded;
          return data;
        case 'saveBudgetItem':
          saveBudgetItem_(payload.item);
          return readAll_();
        case 'deleteBudgetItem':
          deleteRowById_(SHEETS.budget, payload.id);
          return readAll_();
        case 'createBudgetYear':
          var created = createBudgetYear_(payload.year);
          data = readAll_();
          data.createdYear = created;
          return data;
        case 'saveExpense':
          saveExpense_(payload.expense);
          return readAll_();
        case 'deleteExpense':
          deleteRowById_(SHEETS.expenses, payload.id);
          return readAll_();
        case 'saveCategories':
          saveCategories_(payload.categories);
          return readAll_();
        default:
          throw new Error('未知操作：' + request.action);
      }
    });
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

/**
 * 建立需要的分頁、補齊缺少的欄位（舊版遷移）、BudgetItems 為空時
 * 嘗試從原預算表匯入。回傳是否匯入。
 */
function ensureWorkbook_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEETS).forEach(function (key) {
    var name = SHEETS[key];
    var sheet = ss.getSheetByName(name);
    if (!sheet) sheet = ss.insertSheet(name);
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]);
      sheet.setFrozenRows(1);
      return;
    }
    // 舊版分頁缺新欄位（例如 year）時補在尾端，不動既有欄位順序。
    var header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
      .map(function (c) { return String(c).trim(); });
    HEADERS[name].forEach(function (col) {
      if (header.indexOf(col) === -1) {
        header.push(col);
        sheet.getRange(1, header.length).setValue(col);
      }
    });
  });

  migrateBudgetYears_();

  var budgetSheet = ss.getSheetByName(SHEETS.budget);
  if (budgetSheet.getLastRow() > 1) return false;

  var seed = readSeedFromOriginalSheet_(ss);
  if (!seed || seed.items.length === 0) return false;

  var now = new Date().toISOString();
  var year = currentYear_();
  var rows = seed.items.map(function (item, index) {
    return [Utilities.getUuid(), item.category, item.name, item.periodMonths, item.amount,
      item.note, item.includeInTotal, true, index + 1, now, year];
  });
  budgetSheet.getRange(2, 1, rows.length, HEADERS.BudgetItems.length).setValues(rows);
  if (!readCategories_().length) saveCategories_(seed.categories);
  registerBudgetYear_(year);
  return true;
}

/** 既有條目 year 空白時補今年，並把條目出現的年度登記到 Config。 */
function migrateBudgetYears_() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.budget);
  if (sheet.getLastRow() < 2) return;
  var values = sheet.getDataRange().getValues();
  var header = values[0].map(function (c) { return String(c).trim(); });
  var yearCol = header.indexOf('year');
  if (yearCol === -1) return; // ensureWorkbook_ 已先補欄位，正常不會走到這裡

  var year = currentYear_();
  var changed = false;
  var years = [];
  for (var i = 1; i < values.length; i++) {
    if (!String(values[i][0] || '').trim()) continue;
    var rowYear = Number(values[i][yearCol]);
    if (!rowYear || rowYear < 2000 || rowYear > 2100) {
      values[i][yearCol] = year;
      rowYear = year;
      changed = true;
    }
    if (years.indexOf(rowYear) === -1) years.push(rowYear);
  }
  if (changed) {
    var column = values.slice(1).map(function (row) { return [row[yearCol]]; });
    sheet.getRange(2, yearCol + 1, column.length, 1).setValues(column);
  }
  years.forEach(registerBudgetYear_);
}

function currentYear_() {
  var tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  return Number(Utilities.formatDate(new Date(), tz, 'yyyy'));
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
      year: Number(row.year) || currentYear_(),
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
  var budgetYears = readBudgetYears_();
  budgetItems.forEach(function (item) {
    if (budgetYears.indexOf(item.year) === -1) budgetYears.push(item.year);
  });
  budgetYears.sort(function (a, b) { return a - b; });
  return {
    categories: categories,
    budgetYears: budgetYears,
    budgetItems: budgetItems,
    expenses: expenses,
  };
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

function readConfigJson_(key) {
  var rows = readRows_(SHEETS.config);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].key) === key) {
      try {
        var parsed = JSON.parse(String(rows[i].value || '[]'));
        return Array.isArray(parsed) ? parsed : [];
      } catch (e) {
        return [];
      }
    }
  }
  return [];
}

function readCategories_() {
  return readConfigJson_('categories').map(String);
}

function readBudgetYears_() {
  return readConfigJson_('budgetYears')
    .map(Number)
    .filter(function (y) { return y >= 2000 && y <= 2100; });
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
  var year = Number(item.year) || currentYear_(); // 舊版前端沒帶 year 時視為今年
  if (year < 2000 || year > 2100) throw new Error('預算年度不正確。');

  var row = [
    item.id || Utilities.getUuid(), category, name, periodMonths, amount,
    String(item.note || ''), item.includeInTotal !== false, item.active !== false,
    Number(item.sortOrder) || 0, new Date().toISOString(), year,
  ];
  upsertRow_(SHEETS.budget, row);
  registerBudgetYear_(year);
}

/**
 * 新增一個年度的預算：複製「比新年度早、且有條目的最新年度」的全部條目
 * （新 id，其餘欄位相同），之後各年度獨立編輯。沒有可複製的年度時
 * 建立空年度。回傳 { year, sourceYear, copied }。
 */
function createBudgetYear_(yearValue) {
  var year = Number(yearValue);
  if (!year || year % 1 !== 0 || year < 2000 || year > 2100) {
    throw new Error('預算年度不正確。');
  }
  var existing = readAll_().budgetYears;
  if (existing.indexOf(year) !== -1) {
    throw new Error(year + ' 年預算已存在。');
  }

  var items = readRows_(SHEETS.budget);
  var sourceYear = null;
  items.forEach(function (row) {
    var rowYear = Number(row.year);
    if (rowYear && rowYear < year && (sourceYear === null || rowYear > sourceYear)) {
      sourceYear = rowYear;
    }
  });

  var copied = 0;
  if (sourceYear !== null) {
    var now = new Date().toISOString();
    var rows = items
      .filter(function (row) { return Number(row.year) === sourceYear; })
      .sort(function (a, b) { return (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0); })
      .map(function (row) {
        return [
          Utilities.getUuid(), String(row.category || ''), String(row.name || ''),
          Number(row.periodMonths) || 1, Number(row.amount) || 0, String(row.note || ''),
          toBool_(row.includeInTotal, true), toBool_(row.active, true),
          Number(row.sortOrder) || 0, now, year,
        ];
      });
    if (rows.length) {
      var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.budget);
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, HEADERS.BudgetItems.length)
        .setValues(rows);
      copied = rows.length;
    }
  }
  registerBudgetYear_(year);
  return { year: year, sourceYear: sourceYear, copied: copied };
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
  saveConfigValue_('categories', JSON.stringify(cleaned));
}

/** 把年度登記到 Config 的 budgetYears（已登記就不重複寫）。 */
function registerBudgetYear_(year) {
  var years = readBudgetYears_();
  if (years.indexOf(year) !== -1) return;
  years.push(year);
  years.sort(function (a, b) { return a - b; });
  saveConfigValue_('budgetYears', JSON.stringify(years));
}

function saveConfigValue_(key, value) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.config);
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]) === key) {
      sheet.getRange(i + 1, 2).setValue(value);
      return;
    }
  }
  sheet.appendRow([key, value]);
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
