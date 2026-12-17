import { defineConfig } from '@playwright/test';

// e2e 直接對專用測試副本做真實連結測試（前端 -> Apps Script -> 試算表），
// 不用假後端 mock。測試副本的 API 網址與密碼在 e2e/test-config.js。
// e2e 不進 CI：每次開發完成後在本機跑 `npm run test:e2e` 通過即可。
export default defineConfig({
  testDir: './e2e',
  // 測試共用同一份測試副本資料，必須序列執行，不能平行。
  workers: 1,
  fullyParallel: false,
  // Apps Script 回應較慢，給寬一點的逾時；失敗不自動重試，
  // 避免狀態型測試重跑造成資料重複（清理機制見 spec 的 beforeAll/afterAll）。
  timeout: 180_000,
  expect: { timeout: 30_000 },
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    // 測 production build，不是 dev server。
    command: 'npm run build && npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
