// 與 Google Apps Script 後端的溝通層。
//
// 用 text/plain 送 JSON，避免瀏覽器對 Apps Script 發 CORS preflight
// （Apps Script 不處理 OPTIONS，preflight 會直接失敗）。
// 通行密碼只存在使用者瀏覽器的 localStorage，每次請求帶上，
// 後端比對雜湊後才處理。密碼不進 repo、不進 config.json。

const STORAGE_KEYS = {
  apiUrl: 'budgetTracker.apiUrl',
  passphrase: 'budgetTracker.passphrase',
};

export function loadSavedConnection() {
  return {
    apiUrl: localStorage.getItem(STORAGE_KEYS.apiUrl) || '',
    passphrase: localStorage.getItem(STORAGE_KEYS.passphrase) || '',
  };
}

export function saveConnection({ apiUrl, passphrase }) {
  if (apiUrl !== undefined) localStorage.setItem(STORAGE_KEYS.apiUrl, apiUrl.trim());
  if (passphrase !== undefined) localStorage.setItem(STORAGE_KEYS.passphrase, passphrase);
}

export function clearPassphrase() {
  localStorage.removeItem(STORAGE_KEYS.passphrase);
}

// public/config.json 是執行期設定，改它不需要改程式碼。
// apiUrl 留空時，改用使用者在設定頁輸入、存在 localStorage 的值。
export async function loadRuntimeConfig() {
  try {
    const res = await fetch('config.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`config.json ${res.status}`);
    return await res.json();
  } catch {
    return { apiUrl: '', title: '預算追蹤', currencySymbol: '$' };
  }
}

export async function callApi(apiUrl, passphrase, action, payload = {}) {
  let res;
  try {
    res = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, passphrase, payload }),
      redirect: 'follow',
    });
  } catch (err) {
    throw new Error(`連不到後端，請檢查 API 網址是否正確（${err.message}）`);
  }
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(
      '後端回應不是 JSON。常見原因：Apps Script 部署的存取權不是「所有人」，' +
        '或貼到的是編輯器網址而不是 Web App 網址（/exec 結尾）。',
    );
  }
  if (!data.ok) {
    throw new Error(data.error || '後端回傳錯誤');
  }
  return data.result;
}
