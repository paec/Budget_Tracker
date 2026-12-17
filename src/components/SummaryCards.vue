<script setup>
import { computed } from 'vue';
import { formatMoney, formatPercent, totalAnnualBudget, totalMonthlyBudget } from '../lib/budget.js';

const props = defineProps({
  items: { type: Array, required: true },
  expenses: { type: Array, required: true },
  symbol: { type: String, default: '$' },
});

const annual = computed(() => totalAnnualBudget(props.items));
const monthly = computed(() => totalMonthlyBudget(props.items));
const spentThisYear = computed(() => {
  const year = new Date().getFullYear();
  const excluded = new Set(props.items.filter((i) => !i.includeInTotal).map((i) => i.id));
  return props.expenses
    .filter((e) => Number(String(e.date).slice(0, 4)) === year && !excluded.has(e.budgetItemId))
    .reduce((s, e) => s + Number(e.amount || 0), 0);
});
const remaining = computed(() => annual.value - spentThisYear.value);
</script>

<template>
  <section class="cards">
    <div class="card stat">
      <span class="muted">年預算合計</span>
      <strong>{{ formatMoney(annual, symbol) }}</strong>
    </div>
    <div class="card stat">
      <span class="muted">月均預算</span>
      <strong>{{ formatMoney(monthly, symbol) }}</strong>
    </div>
    <div class="card stat">
      <span class="muted">今年已花費</span>
      <strong>{{ formatMoney(spentThisYear, symbol) }}</strong>
      <span class="muted small">占年預算 {{ formatPercent(annual ? spentThisYear / annual : 0) }}</span>
    </div>
    <div class="card stat">
      <span class="muted">今年剩餘</span>
      <strong :class="{ over: remaining < 0 }">{{ formatMoney(remaining, symbol) }}</strong>
    </div>
  </section>
</template>
