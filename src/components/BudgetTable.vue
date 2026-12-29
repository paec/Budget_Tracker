<script setup>
// 單一年度的預算條目：年份切換、新增年度（預設複製前一年度）、條目增刪改。
// props.items 已由 App 篩選為 props.year 那一年度的條目，並疊上待儲存清單
// （列上 _pending 標記 new/modified/delete）。表單送出與刪除都只是加入
// 待儲存清單（emit save/remove），按 App 的「全部儲存」才一次送後端。
import { computed, reactive, ref, watch } from 'vue';
import {
  PERIOD_OPTIONS, annualBudget, copySourceYear, defaultNewBudgetYear,
  formatMoney, monthlyBudget, periodLabel,
} from '../lib/budget.js';

const props = defineProps({
  items: { type: Array, required: true },
  categories: { type: Array, required: true },
  year: { type: Number, required: true },
  years: { type: Array, required: true },
  copyableYears: { type: Array, default: () => [] },
  symbol: { type: String, default: '$' },
  saving: { type: Boolean, default: false },
});
const emit = defineEmits(['save', 'remove', 'cancel-remove', 'change-year', 'create-year']);

const currentYear = new Date().getFullYear();
const missingCurrentYear = computed(() => !props.years.includes(currentYear));
// 年度與報表雙向連動後，selectedYear 可能是「有花費但未建預算」的年份，
// 不在 years 裡；選單要包含它，否則選單會顯示空白。
const yearOptions = computed(() => [...new Set([...props.years, props.year])].sort((a, b) => a - b));

const grouped = computed(() => {
  const order = [...props.categories];
  for (const item of props.items) {
    if (!order.includes(item.category)) order.push(item.category);
  }
  return order
    .map((category) => ({
      category,
      items: props.items
        .filter((i) => i.category === category)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    }))
    .filter((g) => g.items.length > 0);
});

/* 新增年度 */
const addingYear = ref(false);
const newYear = ref(defaultNewBudgetYear(props.years));
const newYearSource = computed(() => copySourceYear(props.copyableYears, newYear.value));
const newYearValid = computed(
  () => Number.isInteger(newYear.value) && newYear.value >= 2000 && newYear.value <= 2100
    && !props.years.includes(newYear.value),
);
function startAddYear() {
  newYear.value = defaultNewBudgetYear(props.years);
  addingYear.value = true;
}
function submitAddYear() {
  if (!newYearValid.value) return;
  emit('create-year', newYear.value);
  addingYear.value = false;
}

/* 條目編輯 */
const editing = ref(null); // null | 表單物件（id 空字串代表新增）
function startAdd() {
  editing.value = reactive({
    id: '', year: props.year, category: props.categories[0] || '', name: '', periodMonths: 1,
    amount: 0, note: '', includeInTotal: true,
    sortOrder: props.items.reduce((max, i) => Math.max(max, i.sortOrder ?? 0), 0) + 1,
  });
}
function startEdit(item) {
  editing.value = reactive({ ...item });
}
function submit() {
  emit('save', { ...editing.value, amount: Number(editing.value.amount), periodMonths: Number(editing.value.periodMonths) });
  editing.value = null;
}
function confirmRemove(item) {
  const message = item._pending === 'new'
    ? `取消新增「${item.category} / ${item.name}」？這筆還沒儲存，取消後不會送到試算表。`
    : `刪除 ${props.year} 年預算條目「${item.category} / ${item.name}」？會先加入待儲存清單，按「全部儲存」後才真的刪除；其他年度不受影響，已記錄的花費會保留。`;
  if (window.confirm(message)) {
    emit('remove', item);
  }
}

function onYearChange(event) {
  emit('change-year', Number(event.target.value));
  // App 可能擋下切換（有待儲存變更）：把選單視覺值重置回目前年度，
  // 否則綁定值沒變、Vue 不會重設 DOM，選單會停在被擋下的年份。
  // App 接受切換時 props.year 更新，綁定會把選單設到新年度。
  event.target.value = String(props.year);
}

// 切換年度時關掉進行中的表單，避免把條目存到錯的年度。
watch(() => props.year, () => {
  editing.value = null;
  addingYear.value = false;
});
</script>

<template>
  <section class="card">
    <div class="row spread">
      <h2>{{ year }} 年預算條目</h2>
      <div class="row">
        <select :value="year" aria-label="預算年度" @change="onYearChange">
          <option v-for="y in yearOptions" :key="y" :value="y">{{ y }} 年</option>
        </select>
        <button @click="startAddYear">＋ 新增年度</button>
        <button class="primary" @click="startAdd">＋ 新增條目</button>
      </div>
    </div>

    <p v-if="missingCurrentYear" class="muted">
      尚未建立 {{ currentYear }} 年預算。
      <button @click="newYear = currentYear; addingYear = true">建立 {{ currentYear }} 年預算</button>
    </p>

    <form v-if="addingYear" class="form" @submit.prevent="submitAddYear">
      <label>新年度
        <input v-model.number="newYear" type="number" min="2000" max="2100" step="1" required />
      </label>
      <p class="muted">
        <template v-if="!newYearValid">{{ newYear }} 年預算已存在，請換一個年份。</template>
        <template v-else-if="newYearSource">
          將複製 {{ newYearSource }} 年的全部條目作為 {{ newYear }} 年預算，之後可獨立編輯，不影響 {{ newYearSource }} 年。
        </template>
        <template v-else>沒有更早的年度可複製，將建立空的 {{ newYear }} 年預算。</template>
      </p>
      <div class="row">
        <button class="primary" type="submit" :disabled="saving || !newYearValid">建立 {{ newYear }} 年預算</button>
        <button type="button" @click="addingYear = false">取消</button>
      </div>
    </form>

    <form v-if="editing" class="form" @submit.prevent="submit">
      <label>大類
        <select v-model="editing.category" required>
          <option v-for="c in categories" :key="c" :value="c">{{ c }}</option>
        </select>
      </label>
      <label>項目名稱 <input v-model="editing.name" required placeholder="例如：房租" /></label>
      <label>計費頻率
        <select v-model.number="editing.periodMonths">
          <option v-for="p in PERIOD_OPTIONS" :key="p.months" :value="p.months">{{ p.label }}</option>
        </select>
      </label>
      <label>金額 <input v-model.number="editing.amount" type="number" min="0" step="1" required /></label>
      <label>備註 <input v-model="editing.note" placeholder="選填" /></label>
      <label class="check"><input v-model="editing.includeInTotal" type="checkbox" /> 計入合計</label>
      <div class="row">
        <button class="primary" type="submit" :disabled="saving">加入待儲存</button>
        <button type="button" @click="editing = null">取消</button>
        <span class="muted small">加入後可接著改下一筆，按上方「全部儲存」才一次送到試算表。</span>
      </div>
    </form>

    <div v-for="group in grouped" :key="group.category" class="group">
      <h3>{{ group.category }}</h3>
      <table>
        <thead>
          <tr><th>項目</th><th>頻率</th><th class="num">金額</th><th class="num">月均</th><th class="num">年金額</th><th>備註</th><th></th></tr>
        </thead>
        <tbody>
          <tr
            v-for="item in group.items" :key="item.id"
            :class="{ dim: !item.includeInTotal, 'pending-delete': item._pending === 'delete', 'pending-modified': item._pending && item._pending !== 'delete' }"
          >
            <td>
              {{ item.name }}<span v-if="!item.includeInTotal" class="tag">不計</span>
              <span v-if="item._pending === 'delete'" class="tag pending-tag">待刪除</span>
              <span v-else-if="item._pending" class="tag pending-tag">未儲存</span>
            </td>
            <td>{{ periodLabel(item.periodMonths) }}</td>
            <td class="num">{{ formatMoney(item.amount, symbol) }}</td>
            <td class="num">{{ formatMoney(monthlyBudget(item) || item.amount / item.periodMonths, symbol) }}</td>
            <td class="num">{{ formatMoney(annualBudget(item) || (item.amount / item.periodMonths) * 12, symbol) }}</td>
            <td class="muted">{{ item.note }}</td>
            <td class="actions">
              <template v-if="item._pending === 'delete'">
                <button :disabled="saving" @click="emit('cancel-remove', item)">取消刪除</button>
              </template>
              <template v-else>
                <button :disabled="saving" @click="startEdit(item)">編輯</button>
                <button class="danger" :disabled="saving" @click="confirmRemove(item)">刪除</button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="items.length === 0" class="muted">{{ year }} 年還沒有預算條目，按「新增條目」建立第一筆。</p>
  </section>
</template>
