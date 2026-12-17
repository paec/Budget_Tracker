<script setup>
import { computed, reactive, ref } from 'vue';
import { PERIOD_OPTIONS, annualBudget, formatMoney, monthlyBudget, periodLabel } from '../lib/budget.js';

const props = defineProps({
  items: { type: Array, required: true },
  categories: { type: Array, required: true },
  symbol: { type: String, default: '$' },
  saving: { type: Boolean, default: false },
});
const emit = defineEmits(['save', 'remove']);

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

const editing = ref(null); // null | 表單物件（id 空字串代表新增）
function startAdd() {
  editing.value = reactive({
    id: '', category: props.categories[0] || '', name: '', periodMonths: 1,
    amount: 0, note: '', includeInTotal: true, active: true,
    sortOrder: props.items.length + 1,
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
  if (window.confirm(`刪除預算條目「${item.category} / ${item.name}」？已記錄的花費會保留。`)) {
    emit('remove', item);
  }
}
</script>

<template>
  <section class="card">
    <div class="row spread">
      <h2>預算條目</h2>
      <button class="primary" @click="startAdd">＋ 新增條目</button>
    </div>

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
      <label class="check"><input v-model="editing.active" type="checkbox" /> 啟用</label>
      <div class="row">
        <button class="primary" type="submit" :disabled="saving">儲存</button>
        <button type="button" @click="editing = null">取消</button>
      </div>
    </form>

    <div v-for="group in grouped" :key="group.category" class="group">
      <h3>{{ group.category }}</h3>
      <table>
        <thead>
          <tr><th>項目</th><th>頻率</th><th class="num">金額</th><th class="num">月均</th><th class="num">年金額</th><th>備註</th><th></th></tr>
        </thead>
        <tbody>
          <tr v-for="item in group.items" :key="item.id" :class="{ dim: !item.active || !item.includeInTotal }">
            <td>{{ item.name }}<span v-if="!item.includeInTotal" class="tag">不計</span><span v-if="!item.active" class="tag">停用</span></td>
            <td>{{ periodLabel(item.periodMonths) }}</td>
            <td class="num">{{ formatMoney(item.amount, symbol) }}</td>
            <td class="num">{{ formatMoney(monthlyBudget(item) || item.amount / item.periodMonths, symbol) }}</td>
            <td class="num">{{ formatMoney(annualBudget(item) || (item.amount / item.periodMonths) * 12, symbol) }}</td>
            <td class="muted">{{ item.note }}</td>
            <td class="actions">
              <button @click="startEdit(item)">編輯</button>
              <button class="danger" @click="confirmRemove(item)">刪除</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="items.length === 0" class="muted">還沒有預算條目，按「新增條目」建立第一筆。</p>
  </section>
</template>
