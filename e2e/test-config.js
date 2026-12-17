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

// e2e 專用年度：新增年度在 UI/API 都無法刪除，所以固定用這兩個遠未來年度，
// 第一次執行時建立（2099 複製 2098），之後重複使用，不會每跑一次就多一個年度。
export const E2E_BASE_YEAR = 2098;
export const E2E_COPY_YEAR = 2099;
