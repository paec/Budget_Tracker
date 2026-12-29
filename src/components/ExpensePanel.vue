<script setup>
// 花費記錄：表單送出與刪除都只是加入待儲存清單（emit save/remove），
// 按 App 的「全部儲存」才一次送後端。props.expenses 已疊上待儲存清單
// （列上 _pending 標記 new/modified/delete）；props.items 是疊加後的
// 預算條目，待刪除的條目不可選，快照在全部儲存當下由 App 重新解析。
import { computed, reactive, ref, watch } from 'vue';
import { filterExpenses, formatMoney, itemYear } from '../lib/budget.js';

const props = defineProps({
  expenses: { type: Array, required: true },
  items: { type: Array, required: true },
  symbol: { type: String, default: '$' },
  saving: { type: Boolean, default: false },
});
const emit = defineEmits(['save', 'remove', 'cancel-remove']);

const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const form = reactive({ id: '', date: today, budgetItemId: '', amount: null, note: '' });
// 篩選兩層：年份（預設今年）→ 月份（預設全部月份），空字串表示全部。
const filterYear = ref(now.getFullYear());
const filterMonth = ref('');
const filterYears = computed(() => {
  const set = new Set([now.getFullYear()]);
  for (const e of props.expenses) set.add(Number(String(e.date).slice(0, 4)));
  return [...set].sort((a, b) => b - a);
});
const keyword = ref('');

// 花費對應「花費日期那一年度」的預算條目，跨年度不會記到別年的預算上。
const formYear = computed(() => Number(String(form.date).slice(0, 4)));
const yearItems = computed(() =>
  props.items.filter((i) => itemYear(i) === formYear.value && i._pending !== 'delete'),
);
const selectableItems = computed(() => {
  const selected = props.items.find((i) => i.id === form.budgetItemId);
  return selected && !yearItems.value.includes(selected)
    ? [selected, ...yearItems.value]
    : yearItems.value;
});
const itemLabel = (item) => `${item.category} / ${item.name}`;

// 改日期跨到別的年度時，原本選的條目不屬於那一年就清掉，請重新選。
watch(formYear, () => {
  const selected = props.items.find((i) => i.id === form.budgetItemId);
  if (selected && itemYear(selected) !== formYear.value) form.budgetItemId = '';
});

const visible = computed(() =>
  filterExpenses(props.expenses, {
    year: filterYear.value, month: filterMonth.value, keyword: keyword.value,
  }).sort((a, b) => String(b.date).localeCompare(String(a.date))),
);
// 合計不含待刪除列（刪除線顯示），其餘含未儲存的新增/修改。
const visibleTotal = computed(() =>
  visible.value
    .filter((e) => e._pending !== 'delete')
    .reduce((s, e) => s + Number(e.amount || 0), 0),
);

function submit() {
  const item = props.items.find((i) => i.id === form.budgetItemId);
  if (!item) return;
  emit('save', {
    id: form.id, date: form.date, budgetItemId: item.id,
    category: item.category, name: item.name,
    amount: Number(form.amount), note: form.note,
  });
  Object.assign(form, { id: '', date: today, amount: null, note: '' });
}
function startEdit(expense) {
  Object.assign(form, { ...expense });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function confirmRemove(expense) {
  const message = expense._pending === 'new'
    ? `取消新增 ${expense.date} 的「${expense.category} / ${expense.name}」？這筆還沒儲存，取消後不會送到試算表。`
    : `刪除 ${expense.date} 的「${expense.category} / ${expense.name}」${formatMoney(expense.amount, props.symbol)}？會先加入待儲存清單，按「全部儲存」後才真的刪除。`;
  if (window.confirm(message)) {
    emit('remove', expense);
  }
}
</script>

<template>
  <section class="card">
    <h2>{{ form.id ? '編輯花費' : '記錄花費' }}</h2>
    <form class="form" @submit.prevent="submit">
      <label>日期 <input v-model="form.date" type="date" required /></label>
      <label>預算條目（{{ formYear }} 年）
        <select v-model="form.budgetItemId" required>
          <option value="" disabled>請選擇</option>
          <option v-for="item in selectableItems" :key="item.id" :value="item.id">{{ itemLabel(item) }}</option>
        </select>
      </label>
      <label>金額 <input v-model.number="form.amount" type="number" min="0" step="1" required placeholder="0" /></label>
      <label>備註 <input v-model="form.note" placeholder="選填" /></label>
      <div class="row">
        <button class="primary" type="submit" :disabled="saving">加入待儲存</button>
        <button v-if="form.id" type="button" @click="Object.assign(form, { id: '', amount: null, note: '' })">取消編輯</button>
        <span class="muted small">加入後可接著記下一筆，按上方「全部儲存」才一次送到試算表。</span>
      </div>
    </form>
    <p v-if="yearItems.length === 0" class="muted">
      {{ formYear }} 年還沒有預算條目，先到「預算」分頁按「新增年度」建立 {{ formYear }} 年預算（預設複製前一年度），再回來記錄花費。
    </p>

    <div class="row spread">
      <h3>花費明細</h3>
      <div class="row">
        <select v-model.number="filterYear" aria-label="篩選年份">
          <option value="">全部年份</option>
          <option v-for="y in filterYears" :key="y" :value="y">{{ y }} 年</option>
        </select>
        <select v-model.number="filterMonth" aria-label="篩選月份">
          <option value="">全部月份</option>
          <option v-for="m in 12" :key="m" :value="m">{{ m }} 月</option>
        </select>
        <input v-model="keyword" type="search" placeholder="搜尋關鍵字" />
      </div>
    </div>
    <p class="muted">共 {{ visible.length }} 筆，合計 {{ formatMoney(visibleTotal, symbol) }}</p>
    <table>
      <thead><tr><th>日期</th><th>條目</th><th class="num">金額</th><th>備註</th><th></th></tr></thead>
      <tbody>
        <tr
          v-for="expense in visible" :key="expense.id"
          :class="{ 'pending-delete': expense._pending === 'delete', 'pending-modified': expense._pending && expense._pending !== 'delete' }"
        >
          <td>{{ expense.date }}</td>
          <td>
            {{ expense.category }} / {{ expense.name }}
            <span v-if="expense._pending === 'delete'" class="tag pending-tag">待刪除</span>
            <span v-else-if="expense._pending" class="tag pending-tag">未儲存</span>
          </td>
          <td class="num">{{ formatMoney(expense.amount, symbol) }}</td>
          <td class="muted">{{ expense.note }}</td>
          <td class="actions">
            <template v-if="expense._pending === 'delete'">
              <button :disabled="saving" @click="emit('cancel-remove', expense)">取消刪除</button>
            </template>
            <template v-else>
              <button :disabled="saving" @click="startEdit(expense)">編輯</button>
              <button class="danger" :disabled="saving" @click="confirmRemove(expense)">刪除</button>
            </template>
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="visible.length === 0" class="muted">這個篩選條件下沒有花費記錄。</p>
  </section>
</template>
