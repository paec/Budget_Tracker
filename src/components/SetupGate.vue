<script setup>
import { ref } from 'vue';

const props = defineProps({
  initialApiUrl: { type: String, default: '' },
  error: { type: String, default: '' },
  connecting: { type: Boolean, default: false },
});
const emit = defineEmits(['connect', 'demo']);

const apiUrl = ref(props.initialApiUrl);
const passphrase = ref('');
</script>

<template>
  <section class="card gate">
    <h2>連接你的試算表</h2>
    <p class="muted">
      輸入 Apps Script 部署後的 Web App 網址（<code>/exec</code> 結尾）和你設定的通行密碼。
      還沒設定後端的話，先看 repo 裡的 <code>docs/SETUP.md</code>，或先用示範模式看介面。
    </p>
    <label>
      API 網址
      <input v-model="apiUrl" type="url" placeholder="https://script.google.com/macros/s/…/exec" />
    </label>
    <label>
      通行密碼
      <input v-model="passphrase" type="password" autocomplete="current-password" @keyup.enter="emit('connect', { apiUrl, passphrase })" />
    </label>
    <p v-if="error" class="error">{{ error }}</p>
    <div class="row">
      <button class="primary" :disabled="connecting || !apiUrl || !passphrase" @click="emit('connect', { apiUrl, passphrase })">
        {{ connecting ? '連接中…' : '連接' }}
      </button>
      <button @click="emit('demo')">先看示範模式</button>
    </div>
    <p class="muted small">密碼只存在這台裝置的瀏覽器裡，不會寫進 repo 或設定檔。</p>
  </section>
</template>
