<script setup>
// 畫面分區（看 template 就能掌握整頁結構）：
//   LoadingMask 全畫面遮罩（後端請求進行中時顯示，擋住重複操作）
//   頁首（標題 + 分頁導覽）
//   未連接 → SetupGate 連接表單
//   已連接 → SummaryCards 摘要卡片（跟著預算年度選單的 selectedYear 切換，
//            只吃已儲存資料，待儲存修改儲存後才更新）
//            待儲存列（預算/花費各一，有待儲存變更時出現：筆數＋全部儲存/放棄變更）
//            分頁：BudgetTable 預算（依年度切換，新增年度複製前一年度）/
//                  ExpensePanel 花費 / ReportPanel 報表 / SettingsPanel 設定
// 批量編輯：預算與花費的增刪改先進待儲存清單（pendingBudget / pendingExpenses，
// 由 App 持有，切分頁不消失），按「全部儲存」才一次送後端。
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import BudgetTable from './components/BudgetTable.vue';
import ExpensePanel from './components/ExpensePanel.vue';
import LoadingMask from './components/LoadingMask.vue';
import ReportPanel from './components/ReportPanel.vue';
import SettingsPanel from './components/SettingsPanel.vue';
import SetupGate from './components/SetupGate.vue';
import SummaryCards from './components/SummaryCards.vue';
import { callApi, clearPassphrase, loadRuntimeConfig, loadSavedConnection, saveConnection } from './lib/api.js';
import { budgetYearsOf, copySourceYear, defaultSelectedYearOf, itemsForYear } from './lib/budget.js';
import { demoData } from './lib/demo.js';
import {
  applyPending, commitPending, discardPending, emptyPending, hasPending, newId,
  pendingCount as countPending, pendingPayload, resolveExpenseSnapshots, stageDelete, stageUpsert,
  unstageDelete, validateBudgetItem, validateExpense, validatePending,
} from './lib/pending.js';

const config = ref({ apiUrl: '', title: '預算追蹤', currencySymbol: '$' });
const connection = ref(loadSavedConnection());
const connected = ref(false);
const demoMode = ref(false);
const connecting = ref(false);
const saving = ref(false);
// 後端請求計數：> 0 就顯示 loading mask。用計數而不是布林，
// 是因為初次載入會巢狀呼叫（讀 config 後自動連接），
// 或多個請求重疊時，mask 要等全部結束才消失。
const pendingCount = ref(0);
const loadingMessage = ref('處理中…');
const isLoading = computed(() => pendingCount.value > 0);
const error = ref('');
const notice = ref('');
const tab = ref('budget');
// 報表期間（模式/年/月）放在 App 而不是 ReportPanel：切 tab 會銷毀
// ReportPanel，狀態放元件裡的話切回來會重置回當年。
// 年度與預算分頁雙向連動：reportPeriod.year 永遠等於 selectedYear，
// 兩邊改年度都走 changeYear()，有待儲存變更時一併擋下。
const reportPeriod = reactive({
  mode: 'year',
  year: new Date().getFullYear(),
  month: new Date().getMonth() + 1,
});

const categories = ref([]);
const budgetItems = ref([]);
const budgetYears = ref([]);
const expenses = ref([]);
const selectedYear = ref(new Date().getFullYear());
let preferredYear = null; // 剛建立的年度，資料回來後切換過去看

// 待儲存清單（批量編輯）：預算、花費各一份，由 App 持有，
// 切分頁（v-if 銷毀元件）不會消失。預算清單綁定當下年度：
// 有待儲存預算變更時不准切換年度/新增年度/重新載入，先儲存或放棄。
const pendingBudget = ref(emptyPending());
const pendingExpenses = ref(emptyPending());
const pendingBudgetCount = computed(() => countPending(pendingBudget.value));
const pendingExpensesCount = computed(() => countPending(pendingExpenses.value));
const hasAnyPending = computed(
  () => hasPending(pendingBudget.value) || hasPending(pendingExpenses.value),
);

const symbol = computed(() => config.value.currencySymbol || '$');
// 摘要與報表只吃已儲存資料（selectedYearItems / budgetItems / expenses），
// 待儲存期間不即時預覽；清單顯示才用疊加後的 display*。
const selectedYearItems = computed(() => itemsForYear(budgetItems.value, selectedYear.value));
const displayBudgetItems = computed(() => applyPending(budgetItems.value, pendingBudget.value));
const displaySelectedYearItems = computed(
  () => itemsForYear(displayBudgetItems.value, selectedYear.value),
);
const displayExpenses = computed(() => applyPending(expenses.value, pendingExpenses.value));
// 新增年度時可複製的來源：有條目的年度（空年度複製過去也沒有東西）。
const copyableYears = computed(() => budgetYearsOf(budgetItems.value));
const effectiveApiUrl = computed(() => connection.value.apiUrl || config.value.apiUrl || '');

function warnUnsaved(event) {
  if (!hasAnyPending.value) return;
  event.preventDefault();
  event.returnValue = ''; // 觸發瀏覽器「離開此頁？」警告，避免改了沒送就關頁
}
onBeforeUnmount(() => window.removeEventListener('beforeunload', warnUnsaved));

onMounted(async () => {
  window.addEventListener('beforeunload', warnUnsaved);
  await withLoading('載入中…', async () => {
    config.value = await loadRuntimeConfig();
    document.title = config.value.title || '預算追蹤';
    const params = new URLSearchParams(window.location.search);
    if (params.has('demo')) {
      startDemo();
      if (['budget', 'expenses', 'report', 'settings'].includes(params.get('tab'))) {
        tab.value = params.get('tab');
      }
      return;
    }
    if (effectiveApiUrl.value && connection.value.passphrase) {
      await connect({ apiUrl: effectiveApiUrl.value, passphrase: connection.value.passphrase });
    }
  });
});

// 所有跟後端溝通的操作都經過這裡（connect / mutate），
// 保證每種操作等待期間都有 loading mask，結束（含失敗）一定消失。
async function withLoading(message, task) {
  pendingCount.value += 1;
  loadingMessage.value = message;
  try {
    return await task();
  } finally {
    pendingCount.value -= 1;
  }
}

async function connect({ apiUrl, passphrase }, message = '連接後端中…') {
  connecting.value = true;
  error.value = '';
  try {
    const result = await withLoading(message, () => callApi(apiUrl, passphrase, 'bootstrap'));
    applyData(result);
    connection.value = { apiUrl, passphrase };
    saveConnection({ apiUrl, passphrase });
    demoMode.value = false;
    connected.value = true;
    if (result.seeded) notice.value = '已從你原本的預算表匯入條目到 BudgetItems 分頁。';
  } catch (err) {
    error.value = err.message;
    connected.value = false;
  } finally {
    connecting.value = false;
  }
}

function startDemo() {
  pendingBudget.value = emptyPending();
  pendingExpenses.value = emptyPending();
  applyData(demoData());
  demoMode.value = true;
  connected.value = true;
  error.value = '';
}

function applyData(result) {
  categories.value = result.categories || [];
  // 後端尚未更新到年度版時條目沒有 year，先視為今年預算，介面照常可用；
  // 更新 Code.gs 後後端會補上 year 並支援新增年度。
  const currentYear = new Date().getFullYear();
  budgetItems.value = (result.budgetItems || []).map((item) => ({
    ...item,
    year: Number(item.year) || currentYear,
  }));
  const years = budgetYearsOf(budgetItems.value, result.budgetYears);
  budgetYears.value = years.length ? years : [currentYear];
  expenses.value = result.expenses || [];
  if (preferredYear && budgetYears.value.includes(preferredYear)) {
    selectedYear.value = preferredYear;
  } else if (!budgetYears.value.includes(selectedYear.value)) {
    selectedYear.value = defaultSelectedYearOf(budgetYears.value);
  }
  preferredYear = null;
  reportPeriod.year = selectedYear.value;
}

const MUTATE_MESSAGES = {
  saveBudgetItems: '儲存預算條目中…',
  saveExpenses: '儲存花費記錄中…',
  saveCategories: '儲存大類設定中…',
  createBudgetYear: '建立年度預算中…',
};

// 所有寫入都走這裡：示範模式只改記憶體（不連後端，不顯示 mask），
// 正式模式呼叫後端後以回傳資料為準，等待期間顯示 loading mask。
async function mutate(action, payload, localApply, message) {
  error.value = '';
  notice.value = '';
  if (demoMode.value) {
    localApply();
    return true;
  }
  saving.value = true;
  try {
    const result = await withLoading(
      message || MUTATE_MESSAGES[action] || '處理中…',
      () => callApi(effectiveApiUrl.value, connection.value.passphrase, action, payload),
    );
    applyData(result);
    notice.value = '已儲存到試算表。';
    return true;
  } catch (err) {
    // 後端還是舊版 Code.gs 時不認得批量 action，給明確提示；
    // 待儲存清單由呼叫端保留，部署新版後可直接重送。
    error.value = /未知操作/.test(err.message)
      ? `後端尚未更新到批量版（${err.message}），請先把新版 Code.gs 貼上並重新部署。待儲存清單已保留，部署後按「全部儲存」重送即可。`
      : err.message;
    return false;
  } finally {
    saving.value = false;
  }
}

/* ---------- 批量編輯：加入待儲存清單 / 全部儲存 / 放棄 ---------- */

// 表單送出只進待儲存清單，不連後端、不等 mask，可以接著改下一筆。
function stageBudgetItem(item) {
  const problem = validateBudgetItem(item);
  if (problem) { error.value = problem; return; }
  error.value = '';
  const row = { ...item, id: item.id || newId() };
  delete row._pending;
  pendingBudget.value = stageUpsert(pendingBudget.value, row);
}
function stageBudgetDelete(item) {
  error.value = '';
  const savedIds = new Set(budgetItems.value.map((i) => i.id));
  pendingBudget.value = stageDelete(pendingBudget.value, item.id, savedIds);
}
function unstageBudgetDelete(item) {
  pendingBudget.value = unstageDelete(pendingBudget.value, item.id);
}

async function savePendingBudget() {
  if (!hasPending(pendingBudget.value) || saving.value) return;
  const problem = validatePending(pendingBudget.value, validateBudgetItem, '預算條目');
  if (problem) { error.value = problem; return; }
  const payload = pendingPayload(pendingBudget.value);
  const count = pendingBudgetCount.value;
  const ok = await mutate(
    'saveBudgetItems',
    { items: payload.upserts, deleteIds: payload.deleteIds },
    () => { budgetItems.value = commitPending(budgetItems.value, pendingBudget.value); },
    `儲存 ${count} 筆預算條目中…`,
  );
  if (ok) {
    pendingBudget.value = emptyPending();
    if (demoMode.value) notice.value = `已儲存 ${count} 筆預算條目（示範模式，僅記憶體）。`;
  }
  // 失敗時不清清單：錯誤已顯示，修正或部署後端後可重送。
}

function discardPendingBudget() {
  if (!hasPending(pendingBudget.value)) return;
  if (!window.confirm(`放棄 ${pendingBudgetCount.value} 筆未儲存的預算變更？`)) return;
  pendingBudget.value = discardPending();
  error.value = '';
  notice.value = '已放棄未儲存的預算變更。';
}

function stageExpense(expense) {
  const problem = validateExpense(expense);
  if (problem) { error.value = problem; return; }
  error.value = '';
  const row = { ...expense, id: expense.id || newId() };
  delete row._pending;
  pendingExpenses.value = stageUpsert(pendingExpenses.value, row);
}
function stageExpenseDelete(expense) {
  error.value = '';
  const savedIds = new Set(expenses.value.map((e) => e.id));
  pendingExpenses.value = stageDelete(pendingExpenses.value, expense.id, savedIds);
}
function unstageExpenseDelete(expense) {
  pendingExpenses.value = unstageDelete(pendingExpenses.value, expense.id);
}

async function savePendingExpenses() {
  if (!hasPending(pendingExpenses.value) || saving.value) return;
  const problem = validatePending(pendingExpenses.value, validateExpense, '花費');
  if (problem) { error.value = problem; return; }
  const payload = pendingPayload(pendingExpenses.value);
  const count = pendingExpensesCount.value;
  // category/name 快照在全部儲存當下依目前條目（已儲存＋待儲存預算）重新解析。
  const resolved = resolveExpenseSnapshots(payload.upserts, displayBudgetItems.value);
  const ok = await mutate(
    'saveExpenses',
    { expenses: resolved, deleteIds: payload.deleteIds },
    () => {
      const staged = { upserts: Object.fromEntries(resolved.map((e) => [e.id, e])), deleteIds: payload.deleteIds };
      expenses.value = commitPending(expenses.value, staged);
    },
    `儲存 ${count} 筆花費記錄中…`,
  );
  if (ok) {
    pendingExpenses.value = emptyPending();
    if (demoMode.value) notice.value = `已儲存 ${count} 筆花費記錄（示範模式，僅記憶體）。`;
  }
}

function discardPendingExpenses() {
  if (!hasPending(pendingExpenses.value)) return;
  if (!window.confirm(`放棄 ${pendingExpensesCount.value} 筆未儲存的花費變更？`)) return;
  pendingExpenses.value = discardPending();
  error.value = '';
  notice.value = '已放棄未儲存的花費變更。';
}

// 有待儲存變更時擋下會搞混狀態的操作，回傳 true 表示已擋下。
function blockedByPending(actionLabel) {
  if (!hasAnyPending.value) return false;
  error.value = `有待儲存變更（預算 ${pendingBudgetCount.value} 筆、花費 ${pendingExpensesCount.value} 筆），請先「全部儲存」或「放棄變更」，再${actionLabel}。`;
  return true;
}
function saveConnectionGuarded({ apiUrl, passphrase }) {
  if (blockedByPending('更換連接設定')) return;
  connect({ apiUrl, passphrase: passphrase || connection.value.passphrase }, '儲存並重新連接中…');
}
function changeYear(year) {
  if (hasPending(pendingBudget.value)) {
    error.value = `預算有 ${pendingBudgetCount.value} 筆待儲存變更，請先「全部儲存」或「放棄變更」，再切換年度。`;
    return;
  }
  error.value = '';
  selectedYear.value = year;
  reportPeriod.year = year;
}

const saveCategories = (next) =>
  mutate('saveCategories', { categories: next }, () => {
    categories.value = next;
  });

// 新增年度：後端複製前一年度（比新年度早、且有條目的最新年度）的全部條目，
// 示範模式在記憶體裡做同樣的複製。建立後切換到新年度。
async function createBudgetYear(year) {
  if (blockedByPending('新增年度')) return;
  const sourceYear = copySourceYear(copyableYears.value, year);
  preferredYear = year;
  await mutate('createBudgetYear', { year }, () => {
    const copies = sourceYear
      ? itemsForYear(budgetItems.value, sourceYear).map((item, index) => ({
          ...item, id: `demo-${year}-${index + 1}-${Date.now()}`, year,
        }))
      : [];
    budgetItems.value = [...budgetItems.value, ...copies];
    budgetYears.value = [...budgetYears.value, year].sort((a, b) => a - b);
    selectedYear.value = year;
    reportPeriod.year = year;
  });
  preferredYear = null;
  if (!error.value) {
    notice.value = sourceYear
      ? `已建立 ${year} 年預算（複製 ${sourceYear} 年條目），之後編輯 ${year} 年不會影響 ${sourceYear} 年。`
      : `已建立 ${year} 年預算。`;
  }
}

async function reload() {
  if (blockedByPending('重新載入')) return;
  if (demoMode.value) return startDemo();
  await connect({ apiUrl: effectiveApiUrl.value, passphrase: connection.value.passphrase }, '重新載入中…');
  if (!error.value) notice.value = '已重新載入。';
}

function logout() {
  if (hasAnyPending.value
    && !window.confirm('有待儲存變更，登出會放棄這些變更，確定登出？')) return;
  pendingBudget.value = emptyPending();
  pendingExpenses.value = emptyPending();
  clearPassphrase();
  connection.value = { ...connection.value, passphrase: '' };
  connected.value = false;
  applyData({ categories: [], budgetItems: [], expenses: [] });
}
</script>

<template>
  <LoadingMask v-if="isLoading" :message="loadingMessage" />

  <header class="page-header">
    <h1>{{ config.title }}</h1>
    <span v-if="demoMode" class="tag">示範模式（假資料）</span>
    <button v-if="connected" @click="reload">重新載入</button>
  </header>

  <main :aria-busy="isLoading">
    <SetupGate
      v-if="!connected"
      :initial-api-url="effectiveApiUrl"
      :error="error"
      :connecting="connecting"
      @connect="connect"
      @demo="startDemo"
    />

    <template v-else>
      <SummaryCards :items="selectedYearItems" :expenses="expenses" :year="selectedYear" :symbol="symbol" />

      <nav class="tabs">
        <button aria-label="預算" :class="{ active: tab === 'budget' }" @click="tab = 'budget'">
          預算<span v-if="pendingBudgetCount" class="tag pending-tag">待儲存 {{ pendingBudgetCount }}</span>
        </button>
        <button aria-label="花費記錄" :class="{ active: tab === 'expenses' }" @click="tab = 'expenses'">
          花費記錄<span v-if="pendingExpensesCount" class="tag pending-tag">待儲存 {{ pendingExpensesCount }}</span>
        </button>
        <button :class="{ active: tab === 'report' }" @click="tab = 'report'">報表</button>
        <button :class="{ active: tab === 'settings' }" @click="tab = 'settings'">設定</button>
      </nav>

      <!-- 待儲存列：有待儲存變更才出現，全部儲存才一次送後端 -->
      <div v-if="pendingBudgetCount" class="pending-bar">
        <span>預算待儲存 {{ pendingBudgetCount }} 筆（尚未送到試算表）</span>
        <button class="primary" aria-label="全部儲存預算" :disabled="saving" @click="savePendingBudget">全部儲存</button>
        <button aria-label="放棄預算變更" :disabled="saving" @click="discardPendingBudget">放棄變更</button>
      </div>
      <div v-if="pendingExpensesCount" class="pending-bar">
        <span>花費待儲存 {{ pendingExpensesCount }} 筆（尚未送到試算表）</span>
        <button class="primary" aria-label="全部儲存花費" :disabled="saving" @click="savePendingExpenses">全部儲存</button>
        <button aria-label="放棄花費變更" :disabled="saving" @click="discardPendingExpenses">放棄變更</button>
      </div>

      <p v-if="notice" class="notice">{{ notice }}</p>
      <p v-if="error" class="error">{{ error }}</p>

      <BudgetTable
        v-if="tab === 'budget'"
        :items="displaySelectedYearItems" :categories="categories"
        :year="selectedYear" :years="budgetYears" :copyable-years="copyableYears"
        :symbol="symbol" :saving="saving"
        @save="stageBudgetItem" @remove="stageBudgetDelete" @cancel-remove="unstageBudgetDelete"
        @change-year="changeYear" @create-year="createBudgetYear"
      />
      <ExpensePanel
        v-else-if="tab === 'expenses'"
        :expenses="displayExpenses" :items="displayBudgetItems" :symbol="symbol" :saving="saving"
        @save="stageExpense" @remove="stageExpenseDelete" @cancel-remove="unstageExpenseDelete"
      />
      <ReportPanel
        v-else-if="tab === 'report'"
        v-model:period="reportPeriod"
        :items="budgetItems" :expenses="expenses" :categories="categories"
        :years="budgetYears" :symbol="symbol"
        @change-year="changeYear"
      />
      <SettingsPanel
        v-else
        :categories="categories" :api-url="effectiveApiUrl" :demo-mode="demoMode" :saving="saving"
        @save-categories="saveCategories"
        @save-connection="saveConnectionGuarded"
        @logout="logout"
        @exit-demo="connected = false; demoMode = false; pendingBudget = emptyPending(); pendingExpenses = emptyPending()"
      />
    </template>
  </main>
</template>
