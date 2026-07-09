(() => {
  if (window.top !== window || window.__STONK_FILE_EXPORT_CONTENT__) return;
  window.__STONK_FILE_EXPORT_CONTENT__ = true;
  const pending = new Map();
  async function validateExportBlob(kind, fileName, blob, response) {
    const contentType = String(response?.headers?.get('content-type') || blob?.type || '').toLowerCase();
    if (!blob || blob.size < 32) throw new Error(`${kind || 'file'}: TikTok trả file rỗng hoặc quá nhỏ`);
    const head = new Uint8Array(await blob.slice(0, 96).arrayBuffer());
    const headText = new TextDecoder('utf-8', { fatal: false }).decode(head).trim().toLowerCase();
    const name = String(fileName || '').toLowerCase();
    const looksHtmlOrJson = headText.startsWith('<!doctype') || headText.startsWith('<html') || headText.startsWith('{') || contentType.includes('text/html') || contentType.includes('application/json');
    if (looksHtmlOrJson) throw new Error(`${kind || 'file'}: TikTok trả trang lỗi/JSON thay vì file dữ liệu`);
    if (name.endsWith('.xlsx') && !(head[0] === 0x50 && head[1] === 0x4b)) throw new Error(`${kind || 'file'}: XLSX không hợp lệ, thiếu chữ ký PK`);
    return { contentType };
  }
  const script = document.createElement('script');
  script.src = chrome.runtime.getURL('src/tiktok_file_export_page.js');
  script.async = false;
  (document.head || document.documentElement).appendChild(script);
  script.onload = () => script.remove();

  window.addEventListener('message', event => {
    if (event.source !== window || !event.data) return;
    if (event.data.type === 'STONK_API_FILE_EXPORT_EVENT') {
      chrome.runtime.sendMessage({ action: 'STONK_SYNC_PAGE_EVENT', event: event.data.event || {} }).catch(() => {});
    } else if (event.data.type === 'STONK_API_ORDER_EXPORT_EVENT') {
      chrome.runtime.sendMessage({ action: 'STONK_SYNC_PAGE_EVENT', event: { kind: 'orders', ...(event.data.event || {}) } }).catch(() => {});
    } else if (event.data.type === 'STONK_API_ADS_ACCOUNTS_RESULT') {
      const item = pending.get(event.data.requestId);
      if (!item) return;
      pending.delete(event.data.requestId); clearTimeout(item.timer);
      event.data.error ? item.reject(new Error(event.data.error)) : item.resolve(event.data.result || {});
    } else if(event.data.type==='STONK_API_PREFLIGHT_RESULT'){
      const item=pending.get(event.data.requestId);if(!item)return;pending.delete(event.data.requestId);clearTimeout(item.timer);
      event.data.error?item.reject(new Error(event.data.error)):item.resolve(event.data.result||{});
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    (async () => {
      if (message?.action === 'STONK_SYNC_EXPORT_KINDS') {
        window.postMessage({ type: 'STONK_API_FILE_EXPORT_START', kinds: message.kinds || [], options: message.options || {} }, location.origin);
        return { ok: true };
      }
      if (message?.action === 'STONK_SYNC_EXPORT_ORDERS') {
        window.postMessage({ type: 'STONK_API_ORDER_EXPORT_START', jobId: message.jobId, options: message.options || {} }, location.origin);
        return { ok: true };
      }
      if (message?.action === 'STONK_SYNC_LOAD_ADS_ACCOUNTS') {
        const requestId = `accounts-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        const result = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('Timeout tải tài khoản Ads')); }, 30000);
          pending.set(requestId, { resolve, reject, timer });
          window.postMessage({ type: 'STONK_API_ADS_ACCOUNTS_LOAD', requestId, options: message.options || {} }, location.origin);
        });
        return { ok: true, ...result };
      }
      if(message?.action==='STONK_SYNC_PREFLIGHT'){
        const requestId=`preflight-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        const result=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(requestId);reject(new Error('Timeout kiểm tra lịch sử file'));},45000);pending.set(requestId,{resolve,reject,timer});window.postMessage({type:'STONK_API_PREFLIGHT_EVENT',requestId,kinds:message.kinds||[],options:message.options||{}},location.origin);});
        return {ok:true,result};
      }
      if (message?.action === 'STONK_FETCH_AND_UPLOAD_FILE' && message.downloadUrl && message.uploadUrl) {
        const response = await fetch(message.downloadUrl, { credentials: 'include', cache: 'no-store' });
        if (!response.ok) throw new Error(`Tab TikTok tải file HTTP ${response.status}`);
        const blob = await response.blob();
        const validation = await validateExportBlob(message.kind, message.fileName || `${message.kind || 'file'}.xlsx`, blob, response);
        const form = new FormData();
        form.set('token', String(message.token || ''));
        form.set('kind', String(message.kind || ''));
        form.set('run_id', String(message.runId || ''));
        form.set('index', String(message.index || 1));
        form.set('total', String(message.total || 1));
        form.set('source_size', String(blob.size || 0));
        form.set('client_content_type', validation.contentType || '');
        form.set('file', blob, message.fileName || `${message.kind || 'file'}.xlsx`);
        const uploaded = await fetch(message.uploadUrl, { method: 'POST', body: form });
        const result = await uploaded.json().catch(() => ({}));
        if (!uploaded.ok || result.ok === false) throw new Error(result.error || `Upload HTTP ${uploaded.status}`);
        return { ok: true, size: blob.size || 0, result };
      }
      return { ok: false, error: 'unknown-action' };
    })().then(sendResponse).catch(error => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  });
})();
