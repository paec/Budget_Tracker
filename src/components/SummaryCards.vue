<script setup>
// 摘要卡片：只看 props.year 那一年度的預算與花費
// （props.items 已由 App 篩選為該年度條目）。
import { computed } from 'vue';
import { formatMoney, formatPercent, totalAnnualBudget, totalMonthlyBudget } from '../lib/budget.js';

const props = defineProps({
  items: { type: Array, required: true },
  expenses: { type: Array, required: true },
  year: { type: Number, required: true },
  symbol: { type: String, default: '$' },
});

const annual = computed(() => totalAnnualBudget(props.items));
const monthly = computed(() => totalMonthlyBudget(props.items));
const spentInYear = computed(() => {
  const excluded = new Set(props.items.filter((i) => !i.includeInTotal).map((i) => i.id));
  return props.expenses
    .filter((e) => Number(String(e.date).slice(0, 4)) === props.year && !excluded.has(e.budgetItemId))
    .reduce((s, e) => s + Number(e.amount || 0), 0);
});
const remaining = computed(() => annual.value - spentInYear.value);
</script>

<template>
  <section class="cards">
    <div class="card stat">
      <span class="muted">{{ year }} 年預算合計</span>
      <strong>{{ formatMoney(annual, symbol) }}</strong>
    </div>
    <div class="card stat">
      <span class="muted">月均預算</span>
      <strong>{{ formatMoney(monthly, symbol) }}</strong>
    </div>
    <div class="card stat">
      <span class="muted">{{ year }} 年已花費</span>
      <strong>{{ formatMoney(spentInYear, symbol) }}</strong>
      <span class="muted small">占年預算 {{ formatPercent(annual ? spentInYear / annual : 0) }}</span>
    </div>
    <div class="card stat">
      <span class="muted">{{ year }} 年剩餘</span>
      <strong :class="{ over: remaining < 0 }">{{ formatMoney(remaining, symbol) }}</strong>
    </div>
  </section>
</template>
