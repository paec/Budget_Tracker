// e2e 專用測試副本設定。
//
// 警告：這個 repo 是 public，寫在這裡的 API 網址與通行密碼任何人都看得到、
// 也都能連上測試副本讀寫資料。這是刻意的取捨，前提是：
//   1. 測試副本只放假資料，絕不放正式預算金額；
//   2. 測試密碼與正式版及其他帳號完全不同；
//   3. 測試試算表本身保持「限制存取」，外人最多只能透過 API 操作測試資料。
// 正式版的 API 網址與密碼永遠不要寫進 repo。
export const TEST_API_URL =
  'https://script.google.com/macros/s/AKfycbwMTYFfX_eKA7Y8KsRBTUGPW-hGrlerrVyKS9gJ03A7U6kbRDjKuEIF4e897CvbriqN/exec';
export const TEST_PASSPHRASE = '12345678';

// e2e 假年度範圍：每次執行挑一組還沒用過的連續兩年來建立，
// 真正驗證「新增年度複製前一年度」。假年度無法刪除、會累積在測試副本，
// 範圍用完（約 35 次執行）後需手動重置測試副本的假年度。
// 上限 2100 是前端/後端允許的最大年度；下限 2030 是避開近期真實年度。
export const E2E_YEAR_MIN = 2030;
export const E2E_YEAR_MAX = 2100;
