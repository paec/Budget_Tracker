<script setup>
import { ref } from 'vue';

const props = defineProps({
  categories: { type: Array, required: true },
  apiUrl: { type: String, default: '' },
  demoMode: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
});
const emit = defineEmits(['saveCategories', 'saveConnection', 'logout', 'exitDemo']);

const newCategory = ref('');
const apiUrl = ref(props.apiUrl);
const passphrase = ref('');

function addCategory() {
  const name = newCategory.value.trim();
  if (!name || props.categories.includes(name)) return;
  emit('saveCategories', [...props.categories, name]);
  newCategory.value = '';
}
function removeCategory(name) {
  if (window.confirm(`移除大類「${name}」？屬於這個大類的預算條目不會被刪除，但會在清單最後顯示。`)) {
    emit('saveCategories', props.categories.filter((c) => c !== name));
  }
}
function move(index, delta) {
  const next = [...props.categories];
  const target = index + delta;
  if (target < 0 || target >= next.length) return;
  [next[index], next[target]] = [next[target], next[index]];
  emit('saveCategories', next);
}
</script>

<template>
  <section class="card">
    <h2>設定</h2>

    <h3>預算大類（config）</h3>
    <p class="muted">大類清單存在試算表的 Config 分頁，在這裡增刪排序，不用改程式碼。</p>
    <ul class="category-list">
      <li v-for="(category, index) in categories" :key="category">
        <span>{{ category }}</span>
        <span class="actions">
          <button @click="move(index, -1)">↑</button>
          <button @click="move(index, 1)">↓</button>
          <button class="danger" @click="removeCategory(category)">移除</button>
        </span>
      </li>
    </ul>
    <div class="row">
      <input v-model="newCategory" placeholder="新大類名稱" @keyup.enter="addCategory" />
      <button class="primary" :disabled="saving" @click="addCategory">新增大類</button>
    </div>

    <template v-if="!demoMode">
      <h3>連接設定</h3>
      <label>API 網址 <input v-model="apiUrl" type="url" /></label>
      <label>通行密碼（留空表示不變更） <input v-model="passphrase" type="password" autocomplete="current-password" /></label>
      <div class="row">
        <button class="primary" @click="emit('saveConnection', { apiUrl, passphrase })">儲存並重新連接</button>
        <button class="danger" @click="emit('logout')">登出（清除這台裝置的密碼）</button>
      </div>
      <p class="muted small">
        也可以把 API 網址寫進 repo 的 <code>public/config.json</code>，這樣換裝置時不用重打；
        網址本身不是秘密，密碼才是。密碼不要寫進任何檔案。
      </p>
    </template>
    <template v-else>
      <h3>示範模式</h3>
      <p class="muted">目前顯示的是假資料，修改不會儲存。</p>
      <button class="primary" @click="emit('exitDemo')">離開示範模式，連接我的試算表</button>
    </template>
  </section>
</template>
