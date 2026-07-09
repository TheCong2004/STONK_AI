(() => {
  const allowed = location.hostname === 'tool.stonkagency.vn' || location.hostname === 'data.stonkagency.vn' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (!allowed || window.top !== window) return;
  const AUTH_SECRET = 'stonk_agency_secure_2024_v11';
  async function sha256(text) {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  async function legacyToken(username) {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
    return (await sha256(`${username}-${AUTH_SECRET}-${today}`)).slice(0, 16);
  }
  async function restoreWebSessionIfLoginPage() {
    try {
      const url = new URL(location.href);
      if (url.searchParams.get('auth_user') || url.searchParams.get('share')) return;
      const text = document.body?.innerText || '';
      if (!/Đăng nhập STONK AI DATA|Nhập username|VÀO HỆ THỐNG/i.test(text)) return;
      const store = await chrome.storage.local.get('stonk_v30_auth');
      const username = String(store?.stonk_v30_auth?.username || '').trim().toLowerCase();
      if (!username) return;
      url.searchParams.set('auth_user', username);
      url.searchParams.set('token', await legacyToken(username));
      location.replace(url.toString());
    } catch {}
  }
  if (!new URL(location.href).searchParams.get('auth_user')) {
    window.addEventListener('DOMContentLoaded', () => setTimeout(restoreWebSessionIfLoginPage, 350));
    setTimeout(restoreWebSessionIfLoginPage, 1800);
  }
  const clients = new Map();
  window.addEventListener('message', event => {
    const data = event.data || {};
    if (data.source === 'STONK_AI_DATA' && data.type === 'STONK_EXTENSION_PING' && data.request_id) {
      event.source?.postMessage({source:'STONK_GMV_EXTENSION',type:'STONK_EXTENSION_PONG',request_id:data.request_id,version:chrome.runtime.getManifest().version},'*');
      return;
    }
    if (data.source === 'STONK_AI_DATA' && data.type === 'STONK_APP_PROFILE_REQUEST' && data.request_id) {
      chrome.runtime.sendMessage({action:'STONK_SYNC_PREFLIGHT_START',payload:data.payload||{}}).then(response => event.source?.postMessage({source:'STONK_GMV_EXTENSION',type:'STONK_PROFILE_RESULT',request_id:data.request_id,...response},'*')).catch(error => event.source?.postMessage({source:'STONK_GMV_EXTENSION',type:'STONK_PROFILE_RESULT',request_id:data.request_id,ok:false,error:String(error?.message||error)},'*'));
      return;
    }
    if (data.source === 'STONK_AI_DATA' && data.type === 'STONK_APP_ADS_SELECTION') {
      chrome.runtime.sendMessage({action:'STONK_SET_ADS_SELECTION',ids:data.ids||[]}).catch(()=>{}); return;
    }
    if (data.source === 'STONK_AI_DATA' && data.type === 'STONK_APP_SYNC_RECHECK_KIND' && data.request_id && data.kind) {
      clients.set(data.request_id, event.source);
      event.source?.postMessage({ source:'STONK_GMV_EXTENSION', type:'STONK_SYNC_PROGRESS', request_id:data.request_id, kind:data.kind, status:'retrying', message:`Đang check lại ${data.kind}…` }, '*');
      chrome.runtime.sendMessage({action:'STONK_APP_SYNC_RECHECK_KIND',request_id:data.request_id,kind:data.kind}).then(response => {
        if (response?.ok === false) event.source?.postMessage({ source:'STONK_GMV_EXTENSION', type:'STONK_SYNC_ERROR', request_id:data.request_id, message:response.error || `Không check lại được ${data.kind}.` }, '*');
      }).catch(error => event.source?.postMessage({ source:'STONK_GMV_EXTENSION', type:'STONK_SYNC_ERROR', request_id:data.request_id, message:String(error?.message||error) }, '*'));
      return;
    }
    if (data.source !== 'STONK_AI_DATA' || data.type !== 'STONK_APP_SYNC_START' || !data.payload?.request_id) return;
    clients.set(data.payload.request_id, event.source);
    event.source?.postMessage({ source: 'STONK_GMV_EXTENSION', type: 'STONK_SYNC_CONNECTED', request_id: data.payload.request_id }, '*');
    chrome.runtime.sendMessage({ action: 'STONK_APP_SYNC_START', payload: data.payload }).then(response => {
      if (response?.ok === false) event.source?.postMessage({ source: 'STONK_GMV_EXTENSION', type: 'STONK_SYNC_ERROR', request_id: data.payload.request_id, message: response.error || 'Không khởi chạy được đồng bộ.' }, '*');
    }).catch(error => {
      event.source?.postMessage({ source: 'STONK_GMV_EXTENSION', type: 'STONK_SYNC_ERROR', request_id: data.payload.request_id, message: String(error?.message || error) }, '*');
    });
  });
  chrome.runtime.onMessage.addListener(message => {
    if (message?.action !== 'STONK_APP_SYNC_UPDATE' || !message.request_id) return;
    const target = clients.get(message.request_id);
    target?.postMessage({ source: 'STONK_GMV_EXTENSION', ...message.payload, request_id: message.request_id }, '*');
  });
})();
