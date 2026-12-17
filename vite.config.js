import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// base 用相對路徑，GitHub Pages 專案站（/<repo>/）與本機預覽都能運作，
// 不需要把 repo 名稱寫死在設定裡。
export default defineConfig({
  base: './',
  plugins: [vue()],
});
