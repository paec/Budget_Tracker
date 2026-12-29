# Budget Tracker 預算追蹤

個人年度預算追蹤網頁：在網頁上編輯預算條目、記錄每筆實際花費，
並以報表比較預算與花費。資料存放在自己的 Google 試算表，
網頁是部署在 GitHub Pages 的 Vue 靜態站。

## 功能

- **預算（依年度）**：每個年度是一份獨立的預算快照，可切換年度檢視與編輯；
  按「新增年度」建立新年度時，預設複製前一年度的全部條目，之後各年度
  獨立編輯，改新年度不會改變舊年度報表的基準。條目可新增、編輯、刪除；
  標記「不計入合計」的條目（例如已含在生活費裡的油錢）不會重複計算。
- **花費記錄**：每筆花費選日期、對應預算條目、金額、備註，
  條目清單依花費日期的年度顯示；可依月份與關鍵字篩選、編輯、刪除。
- **批量編輯**：預算與花費的增刪改先進「待儲存清單」（列上標未儲存/待刪除，
  可放棄變更），按「全部儲存」才一次送到試算表，改多筆只等一次後端往返。
  摘要與報表在儲存成功後才更新，不即時預覽待儲存數字。
- **報表**：依大類與條目比較期間預算 vs 實際花費（使用率、剩餘額度、長條圖），
  預算基準用所選年度的那份預算；可切換整年 / 今年累計 / 單月，
  年繳、兩年繳等項目以月均攤提計算期間預算。
- **Config 化**：預算條目與大類清單存在試算表裡，直接在網頁上增刪改，
  不用改程式碼；`public/config.json` 只放 API 網址、標題、幣別符號等
  非敏感的執行期設定。
- **示範模式**：未連接後端前可先用假資料看介面，修改不會儲存。

## 架構

```
Vue 網頁（GitHub Pages，公開靜態站）
   │  HTTPS + 通行密碼
   ▼
Google Apps Script Web App（綁在試算表上，以試算表擁有者身分執行）
   │
   ▼
Google 試算表（私人；BudgetItems / Expenses / Config 三個分頁）
```

- repo 與網頁不存放任何預算金額；金額只存在試算表。
- 通行密碼以 SHA-256 雜湊存在 Apps Script 的指令碼屬性，
  網頁端只存在使用者裝置的瀏覽器，不進 repo。
- 首次連接時，後端會自動把原預算表
  （含「大類 / 項目名稱 / 計費頻率 / 輸入金額」的分頁）
  匯入 `BudgetItems`，原分頁不修改、保留當備份。

## 前置相依平台與工具

| 用途 | 需要 |
|---|---|
| 資料與後端 | Google 帳號、Google 試算表、Google Apps Script（免費，試算表內建） |
| 網頁部署 | GitHub 帳號與 repo、GitHub Pages + GitHub Actions（公開 repo 免費） |
| 本機開發（選用） | Node.js 18 以上（建議 20+）、npm、Git |

不需要 Google Cloud 專案、不需要 API 金鑰、不需要付費服務。

## 第一次設定

後端（Apps Script）設定步驟較長，獨立寫在
**[docs/SETUP.md](docs/SETUP.md)**：貼上後端程式 → 設定通行密碼 →
部署 Web App → 在網頁輸入 API 網址與密碼連接。約 5–10 分鐘，做一次即可。

## 本機開發

```bash
npm install     # 安裝相依套件
npm run dev     # 開發伺服器（預設 http://localhost:5173）
npm test        # 預算計算與待儲存清單邏輯測試
npm run test:e2e  # 真實連結 e2e（連專用測試副本，不進 CI，見 docs/TESTING.md）
npm run build   # 建置到 dist/
npm run preview # 預覽建置結果
```

本機開發時網頁一樣要連 Apps Script 後端（或用示範模式）；
API 網址可在網頁連接畫面輸入，或填進 `public/config.json` 的 `apiUrl`。

## 部署（GitHub Pages）

repo 已附 GitHub Actions workflow（`.github/workflows/deploy.yml`）：
push 到 `main` 時自動跑測試、build，並部署到 GitHub Pages。

第一次部署前，確認 repo 的 **Settings → Pages → Build and deployment →
Source** 選 **GitHub Actions**（workflow 也會嘗試自動啟用）。
部署完成後網址為 `https://<你的帳號>.github.io/<repo 名稱>/`。

之後每次 push 到 `main` 都會自動重新部署；
只改 `public/config.json`（例如填入 API 網址）也會觸發部署，
不需要改程式碼。

## 專案結構

```
├── index.html                  # 進入頁面
├── public/config.json          # 執行期設定（API 網址、標題、幣別）
├── src/
│   ├── App.vue                 # 畫面分區總覽（頁首、摘要卡片、分頁）
│   ├── components/
│   │   ├── SetupGate.vue       # 連接表單（API 網址 + 通行密碼）
│   │   ├── SummaryCards.vue    # 摘要卡片（年預算、月均、已花費、剩餘）
│   │   ├── BudgetTable.vue     # 預算條目顯示與編輯
│   │   ├── ExpensePanel.vue    # 花費記錄與明細
│   │   ├── ReportPanel.vue     # 預算 vs 花費報表
│   │   └── SettingsPanel.vue   # 大類 config、連接設定
│   └── lib/
│       ├── budget.js           # 預算攤提與報表計算（純函式，有測試）
│       ├── pending.js          # 待儲存清單疊加/放棄/驗證（純函式，有測試）
│       ├── api.js              # 與 Apps Script 後端溝通
│       └── demo.js             # 示範模式假資料
├── apps-script/
│   ├── Code.gs                 # 後端程式（貼進試算表的 Apps Script）
│   ├── archive/                # 舊版 Code.gs 備份（退版用，不要部署）
│   └── appsscript.json         # Apps Script 專案設定（參考用）
├── docs/SETUP.md               # 後端設定教學
├── docs/TESTING.md             # 測試計劃與測試項目（手動 + e2e）
├── playwright.config.js        # e2e 設定（本機執行，不進 CI）
├── e2e/                        # 真實連結 e2e（測試副本設定在 test-config.js）
└── tests/                      # 計算邏輯與待儲存清單測試
```

## 資料模型

- **BudgetItem**：`id, category（大類）, name（項目）, periodMonths（金額涵蓋月數：
  月繳 1、季繳 3、半年繳 6、年繳 12、兩年繳 24）, amount, note,
  includeInTotal（是否計入合計）, sortOrder, year（所屬年度）`
- **Expense**：`id, date, budgetItemId（對應花費日期那一年度的條目）,
  category/name（記錄當下快照）, amount, note`
- **Config**：`categories` 大類清單（JSON，在網頁「設定」分頁維護）、
  `budgetYears` 已建立的預算年度清單（JSON，讓還沒有條目的空年度也存在）。

分頁細節與手動編輯注意事項見 [docs/SETUP.md](docs/SETUP.md)。
