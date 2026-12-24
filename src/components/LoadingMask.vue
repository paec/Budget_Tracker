<script setup>
// 全畫面 loading mask：後端（Apps Script / Google Sheet）請求進行中時
// 顯示，擋住底下畫面的點擊，避免等待期間重複操作看起來像沒反應。
// 由 App.vue 的 pendingCount 控制顯示與訊息，這裡只負責呈現。
defineProps({
  message: { type: String, default: '處理中…' },
});
</script>

<template>
  <div class="loading-mask" data-testid="loading-mask" role="status" aria-live="polite" :aria-label="message">
    <div class="loading-box">
      <div class="spinner" aria-hidden="true"></div>
      <p>{{ message }}</p>
    </div>
  </div>
</template>

<style scoped>
.loading-mask {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(28, 39, 51, 0.45);
  cursor: wait;
}
.loading-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 28px 36px;
  box-shadow: 0 12px 32px rgba(28, 39, 51, 0.25);
}
.loading-box p { margin: 0; font-weight: 600; }
.spinner {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: 4px solid var(--border);
  border-top-color: var(--accent);
  animation: loading-spin 0.8s linear infinite;
}
@keyframes loading-spin {
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  .spinner { animation-duration: 2.4s; }
}
</style>
