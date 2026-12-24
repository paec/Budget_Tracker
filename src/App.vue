<script setup>
// 畫面分區（看 template 就能掌握整頁結構）：
//   LoadingMask 全畫面遮罩（後端請求進行中時顯示，擋住重複操作）
//   頁首（標題 + 分頁導覽）
//   未連接 → SetupGate 連接表單
//   已連接 → SummaryCards 摘要卡片（跟著預算年度選單的 selectedYear 切換）
//            分頁：BudgetTable 預算（依年度切換，新增年度複製前一年度）/
//                  ExpensePanel 花費 / ReportPanel 報表 / SettingsPanel 設定
import { computed, onMounted, reactive, ref } from 'vue';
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

const symbol = computed(() => config.value.currencySymbol || '$');
const selectedYearItems = computed(() => itemsForYear(budgetItems.value, selectedYear.value));
// 新增年度時可複製的來源：有條目的年度（空年度複製過去也沒有東西）。
const copyableYears = computed(() => budgetYearsOf(budgetItems.value));
const effectiveApiUrl = computed(() => connection.value.apiUrl || config.value.apiUrl || '');

onMounted(async () => {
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
}

const MUTATE_MESSAGES = {
  saveBudgetItem: '儲存預算條目中…',
  deleteBudgetItem: '刪除預算條目中…',
  saveExpense: '儲存花費記錄中…',
  deleteExpense: '刪除花費記錄中…',
  saveCategories: '儲存大類設定中…',
  createBudgetYear: '建立年度預算中…',
};

// 所有寫入都走這裡：示範模式只改記憶體（不連後端，不顯示 mask），
// 正式模式呼叫後端後以回傳資料為準，等待期間顯示 loading mask。
async function mutate(action, payload, localApply) {
  error.value = '';
  notice.value = '';
  if (demoMode.value) {
    localApply();
    return;
  }
  saving.value = true;
  try {
    const result = await withLoading(
      MUTATE_MESSAGES[action] || '處理中…',
      () => callApi(effectiveApiUrl.value, connection.value.passphrase, action, payload),
    );
    applyData(result);
    notice.value = '已儲存到試算表。';
  } catch (err) {
    error.value = err.message;
  } finally {
    saving.value = false;
  }
}

const saveBudgetItem = (item) =>
  mutate('saveBudgetItem', { item }, () => {
    if (item.id) budgetItems.value = budgetItems.value.map((i) => (i.id === item.id ? item : i));
    else budgetItems.value = [...budgetItems.value, { ...item, id: `demo-${Date.now()}` }];
  });

const removeBudgetItem = (item) =>
  mutate('deleteBudgetItem', { id: item.id }, () => {
    budgetItems.value = budgetItems.value.filter((i) => i.id !== item.id);
  });

const saveExpense = (expense) =>
  mutate('saveExpense', { expense }, () => {
    if (expense.id) expenses.value = expenses.value.map((e) => (e.id === expense.id ? expense : e));
    else expenses.value = [...expenses.value, { ...expense, id: `demo-${Date.now()}` }];
  });

const removeExpense = (expense) =>
  mutate('deleteExpense', { id: expense.id }, () => {
    expenses.value = expenses.value.filter((e) => e.id !== expense.id);
  });

const saveCategories = (next) =>
  mutate('saveCategories', { categories: next }, () => {
    categories.value = next;
  });

// 新增年度：後端複製前一年度（比新年度早、且有條目的最新年度）的全部條目，
// 示範模式在記憶體裡做同樣的複製。建立後切換到新年度。
async function createBudgetYear(year) {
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
  });
  preferredYear = null;
  if (!error.value) {
    notice.value = sourceYear
      ? `已建立 ${year} 年預算（複製 ${sourceYear} 年條目），之後編輯 ${year} 年不會影響 ${sourceYear} 年。`
      : `已建立 ${year} 年預算。`;
  }
}

async function reload() {
  if (demoMode.value) return startDemo();
  await connect({ apiUrl: effectiveApiUrl.value, passphrase: connection.value.passphrase }, '重新載入中…');
  if (!error.value) notice.value = '已重新載入。';
}

function logout() {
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
        <button :class="{ active: tab === 'budget' }" @click="tab = 'budget'">預算</button>
        <button :class="{ active: tab === 'expenses' }" @click="tab = 'expenses'">花費記錄</button>
        <button :class="{ active: tab === 'report' }" @click="tab = 'report'">報表</button>
        <button :class="{ active: tab === 'settings' }" @click="tab = 'settings'">設定</button>
      </nav>

      <p v-if="notice" class="notice">{{ notice }}</p>
      <p v-if="error" class="error">{{ error }}</p>

      <BudgetTable
        v-if="tab === 'budget'"
        :items="selectedYearItems" :categories="categories"
        :year="selectedYear" :years="budgetYears" :copyable-years="copyableYears"
        :symbol="symbol" :saving="saving"
        @save="saveBudgetItem" @remove="removeBudgetItem"
        @change-year="selectedYear = $event" @create-year="createBudgetYear"
      />
      <ExpensePanel
        v-else-if="tab === 'expenses'"
        :expenses="expenses" :items="budgetItems" :symbol="symbol" :saving="saving"
        @save="saveExpense" @remove="removeExpense"
      />
      <ReportPanel
        v-else-if="tab === 'report'"
        v-model:period="reportPeriod"
        :items="budgetItems" :expenses="expenses" :categories="categories"
        :years="budgetYears" :symbol="symbol"
      />
      <SettingsPanel
        v-else
        :categories="categories" :api-url="effectiveApiUrl" :demo-mode="demoMode" :saving="saving"
        @save-categories="saveCategories"
        @save-connection="({ apiUrl, passphrase }) => connect({ apiUrl, passphrase: passphrase || connection.passphrase }, '儲存並重新連接中…')"
        @logout="logout"
        @exit-demo="connected = false; demoMode = false"
      />
    </template>
  </main>
</template>
