<script setup>
import { computed } from 'vue';
import { buildReport, formatMoney, formatPercent } from '../lib/budget.js';

const props = defineProps({
  items: { type: Array, required: true },
  expenses: { type: Array, required: true },
  categories: { type: Array, required: true },
  years: { type: Array, default: () => [] },
  symbol: { type: String, default: '$' },
});

// period 由 App 持有（v-model:period），切 tab 回來保持使用者選的期間。
// 年度與預算分頁雙向連動：改年份不直接寫 period.year，而是 emit 給
// App 的 changeYear()，由它同步 selectedYear（有待儲存變更時會擋下）。
const period = defineModel('period', { type: Object, required: true });
const emit = defineEmits(['change-year']);
function onYearChange(event) {
  emit('change-year', Number(event.target.value));
  // App 可能擋下切換（有待儲存變更）：把選單視覺值重置回目前年度。
  event.target.value = String(period.value.year);
}
const now = new Date();
const years = computed(() => {
  const set = new Set([now.getFullYear(), ...props.years]);
  for (const e of props.expenses) set.add(Number(String(e.date).slice(0, 4)));
  return [...set].sort((a, b) => b - a);
});
const hasBudgetForYear = computed(() => props.years.includes(period.value.year));
const report = computed(() => buildReport(props.items, props.expenses, props.categories, period.value));
const barWidth = (usage) => `${Math.min(100, Math.max(0, (isFinite(usage) ? usage : 1) * 100))}%`;
</script>

<template>
  <section class="card">
    <div class="row spread">
      <h2>預算 vs 花費報表</h2>
      <div class="row">
        <select v-model="period.mode" aria-label="報表期間">
          <option value="year">整年</option>
          <option value="ytd">今年累計（預算按已過月份攤提）</option>
          <option value="month">單月</option>
        </select>
        <select :value="period.year" aria-label="年份" @change="onYearChange">
          <option v-for="y in years" :key="y" :value="y">{{ y }} 年</option>
        </select>
        <select v-if="period.mode === 'month'" v-model.number="period.month" aria-label="月份">
          <option v-for="m in 12" :key="m" :value="m">{{ m }} 月</option>
        </select>
      </div>
    </div>
    <p class="muted">
      期間預算 {{ formatMoney(report.totalBudget, symbol) }}，已花費
      {{ formatMoney(report.totalActual, symbol) }}（{{ formatPercent(report.totalUsage) }}），
      剩餘 <strong :class="{ over: report.totalRemaining < 0 }">{{ formatMoney(report.totalRemaining, symbol) }}</strong>。
      預算基準為 {{ period.year }} 年預算；年繳等非月繳項目以月均攤提計算期間預算。
    </p>
    <p v-if="!hasBudgetForYear" class="muted">
      尚未建立 {{ period.year }} 年預算，所以期間預算為 0；到「預算」分頁按「新增年度」建立（預設複製前一年度）。
    </p>

    <div v-for="row in report.rows" :key="row.category" class="group">
      <div class="row spread">
        <h3>{{ row.category }}</h3>
        <span>
          {{ formatMoney(row.actual, symbol) }} / {{ formatMoney(row.budget, symbol) }}
          （{{ formatPercent(row.usage) }}）
        </span>
      </div>
      <div class="bar"><div class="fill" :class="{ over: row.usage > 1 }" :style="{ width: barWidth(row.usage) }"></div></div>
      <table>
        <thead><tr><th>項目</th><th class="num">期間預算</th><th class="num">實際花費</th><th class="num">剩餘</th><th class="num">使用率</th></tr></thead>
        <tbody>
          <tr v-for="r in row.items" :key="r.item.id" :class="{ dim: !r.item.includeInTotal }">
            <td>{{ r.item.name }}<span v-if="!r.item.includeInTotal" class="tag">不計</span></td>
            <td class="num">{{ formatMoney(r.budget, symbol) }}</td>
            <td class="num">{{ formatMoney(r.actual, symbol) }}</td>
            <td class="num" :class="{ over: r.remaining < 0 }">{{ formatMoney(r.remaining, symbol) }}</td>
            <td class="num" :class="{ over: r.usage > 1 }">{{ formatPercent(r.usage) }}</td>
          </tr>
          <tr v-if="row.orphanActual > 0">
            <td class="muted">（已刪除條目的花費）</td>
            <td class="num">—</td>
            <td class="num">{{ formatMoney(row.orphanActual, symbol) }}</td>
            <td class="num">—</td>
            <td class="num">—</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
