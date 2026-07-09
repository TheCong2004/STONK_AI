// STONK AI GMV — Login Popup JS
// Auth token GIỐNG HỆT STONK AI DATA/App.py:
//   sha256(username-SECRET-YYYY-MM-DD)[:16]
// + SSO: đọc URL tab STONK AI DATA → tự đăng nhập
// + Đăng ký: gọi /api/register trên sync server
// =============================================

const AUTH_SECRET   = 'stonk_agency_secure_2024_v11'; // Giống App.py
const SESSION_TTL   = 7 * 24 * 60 * 60 * 1000;
const STORAGE_AUTH  = 'stonk_v30_auth';
const SYNC_URL_KEY  = 'stonk_sync_url';
const LEGACY_SYNC_URL_KEY = 'stonk_v30_sync_url';
const AUTO_SYNC_KEY = 'stonk_auto_sync_cloud';
const ACCOUNT_SYNC_KEY = 'stonk_account_cloud_sync_enabled';
const SHOP_VIDEO_TOGGLE_KEY = 'stonk_shop_video_enabled';
const VIDEO_TOOLS_SETTINGS_KEY = 'ext_settings';
const UI_THEME_KEY = 'stonk_ui_theme';
const STONK_AI_DATA_URL = 'https://data.stonkagency.vn';
const STONK_CLIENT_VERSION = '56.5.1';
const STONK_UPDATE_URL = 'https://gmv.stonkagency.vn/';
const STONK_RENEW_URL = 'https://zalo.me/g/3trx1z5sfruwwxeumtum';
const STONK_RENEW_DEEP_LINK = 'zalo://zalo.me/g/3trx1z5sfruwwxeumtum';
const STONK_RENEW_QR = 'assets/zalo-renew-qr.png';
const TIKTOK_SYNC_KINDS = ['orders','map','ads','income','onhold','koc_creators','koc_videos','koc_orders'];

function initTikTokFileSyncControls() {
  const from = document.getElementById('tiktok-sync-from'), to = document.getElementById('tiktok-sync-to');
  if (!from || !to) return;
  const panel=document.getElementById('tiktok-file-panel'), footer=document.querySelector('.popup-footer');
  if(panel&&footer&&panel.parentElement!==footer.parentElement) footer.parentElement.insertBefore(panel,footer);
  const button = document.getElementById('btn-tiktok-file-sync');
  const status = document.getElementById('tiktok-file-sync-status');
  const detail = document.getElementById('tiktok-file-sync-detail');
  const bar = document.getElementById('tiktok-file-sync-progress');
  const selectAll = document.getElementById('tiktok-file-select-all');
  const kindInputs = Array.from(document.querySelectorAll('[data-tiktok-file-kind]'));
  const reuseExistingAds=document.getElementById('tiktok-reuse-existing-ads');
  const reuseExistingMap=document.getElementById('tiktok-reuse-existing-map');
  const profileStatus=document.getElementById('tiktok-profile-status'), adsList=document.getElementById('tiktok-ads-account-list');
  const selectedAdsIds=new Set();
  const reuseByKind={}; let profileLoaded=false;
  const labels = {orders:'Đơn hàng',map:'Map SKU',ads:'Ads',income:'Income',onhold:'Onhold',koc_creators:'KOC Creator',koc_videos:'Video KOC',koc_orders:'Đơn KOC'};
  const local = d => new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,10);
  const end = new Date(), start = new Date(); start.setDate(start.getDate()-7);
  if (!from.value) from.value = local(start); if (!to.value) to.value = local(end);
  document.querySelectorAll('[data-tiktok-sync-days]').forEach(preset=>preset.addEventListener('click',()=>{const finish=new Date(),begin=new Date();begin.setDate(begin.getDate()-Number(preset.dataset.tiktokSyncDays||7));from.value=local(begin);to.value=local(finish);}));
  async function loadSyncPreflight(payload={}){
    profileStatus.textContent='Đang tải tên shop và tài khoản Ads…'; adsList.replaceChildren();
    const response=await chrome.runtime.sendMessage({action:'STONK_SYNC_PREFLIGHT_START',payload}).catch(error=>({ok:false,error:error.message}));
    if(!response?.ok){profileStatus.textContent=`Lỗi: ${response?.error||'Không lấy được Seller'}`;return false;}
    const profile=response.profile||{},accounts=profile.accounts||[]; selectedAdsIds.clear(); (response.selected_ids||[]).forEach(id=>selectedAdsIds.add(String(id)));
    if(!selectedAdsIds.size){const primary=accounts.find(account=>account.isPrimary)||accounts[0];if(primary)selectedAdsIds.add(String(primary.aadvid));}
    profileStatus.textContent=`${profile.shopName||'TikTok Shop'} · Seller ID ${profile.sellerId||'-'}`;
    for(const account of accounts){const label=document.createElement('label');label.style.cssText='display:block;margin:3px 0';const input=document.createElement('input');input.type='checkbox';input.checked=selectedAdsIds.has(String(account.aadvid));input.addEventListener('change',async()=>{if(input.checked)selectedAdsIds.add(String(account.aadvid));else selectedAdsIds.delete(String(account.aadvid));await chrome.runtime.sendMessage({action:'STONK_SET_ADS_SELECTION',ids:[...selectedAdsIds]});});label.append(input,document.createTextNode(` ${account.name||account.aadvid}${account.isPrimary?' · Chính':''} · ${account.aadvid}`));adsList.append(label);}
    for(const kind of (payload.kinds||[])){const candidate=response.candidates?.[kind];reuseByKind[kind]=true;const label=document.createElement('label');label.style.cssText='display:block;margin:4px 0;color:#c4b5fd';const input=document.createElement('input');input.type='checkbox';input.checked=candidate?.availability&&candidate.availability!=='none';input.disabled=!input.checked;input.addEventListener('change',()=>reuseByKind[kind]=input.checked);label.append(input,document.createTextNode(candidate?.availability&&candidate.availability!=='none'?` ${kind}: dùng ${candidate.file_name||candidate.task_id||'file cũ'}`:` ${kind}: kiểm tra lịch sử TikTok/tạo mới`));adsList.append(label);}
    await chrome.runtime.sendMessage({action:'STONK_SET_ADS_SELECTION',ids:[...selectedAdsIds]});profileLoaded=true;return true;
  }
  document.getElementById('btn-tiktok-load-profile')?.addEventListener('click',()=>loadSyncPreflight({date_start:from.value,date_end:to.value,kinds:kindInputs.filter(input=>input.checked).map(input=>input.dataset.tiktokFileKind)}));
  selectAll?.addEventListener('change', () => kindInputs.forEach(input => { input.checked=selectAll.checked; }));
  kindInputs.forEach(input => input.addEventListener('change', () => { if(selectAll) selectAll.checked=kindInputs.every(item=>item.checked); }));
  button?.addEventListener('click', async () => {
    if (!from.value || !to.value || from.value > to.value) { status.textContent='Khoảng ngày không hợp lệ.'; return; }
    const kinds=kindInputs.filter(input=>input.checked).map(input=>input.dataset.tiktokFileKind);
    if (!kinds.length) { status.textContent='Chọn ít nhất một file cần tải.'; return; }
    if(!profileLoaded){status.textContent='Đang kiểm tra shop, Ads và file lịch sử…';const loaded=await loadSyncPreflight({date_start:from.value,date_end:to.value,kinds});if(loaded){status.textContent='Đã kiểm tra. Xác nhận lựa chọn rồi bấm tải lại.';}return;}
    const request_id = crypto.randomUUID(); status.textContent='Đang kiểm tra đăng nhập Seller…'; detail.textContent=''; bar.style.width='2%'; button.disabled=true;
    const response = await chrome.runtime.sendMessage({ action:'STONK_MANUAL_FILE_EXPORT_START', payload:{request_id,date_start:from.value,date_end:to.value,kinds,ads_account_ids:[...selectedAdsIds],reuse_existing_by_kind:reuseByKind,reuse_existing_ads:reuseExistingAds?.checked!==false,reuse_existing_map:reuseExistingMap?.checked!==false} }).catch(e=>({ok:false,error:e.message}));
    if (!response?.ok) { status.textContent=`Lỗi: ${response?.error||'Không khởi chạy được'}`; bar.style.width='0'; button.disabled=false; }
  });
  window.setInterval(async () => {
    const active = (await chrome.storage.local.get('stonk_tiktok_manual_export')).stonk_tiktok_manual_export;
    if (!active) return;
    const done = Object.values(active.states||{}).filter(s=>['completed','failed'].includes(s.status)).length;
    const total=active.kinds?.length||1, failed=Object.values(active.states||{}).filter(s=>s.status==='failed').length;
    const fileExpected=Object.values(active.states||{}).reduce((sum,s)=>sum+Math.max(1,Number(s.expectedFiles||1)),0);
    const fileDone=Object.values(active.states||{}).reduce((sum,s)=>sum+Number(s.completedFiles||0)+Number(s.failedFiles||0),0);
    const progress=Math.round(done*100/total); if(bar)bar.style.width=`${progress}%`;
    if(status) status.textContent=active.running ? `${done}/${total} loại · ${fileDone}/${fileExpected} file · đang tải về Downloads/STONK-TikTok…` : `Hoàn tất ${done-failed}/${total} loại · ${fileDone}/${fileExpected} file${failed?` · ${failed} loại lỗi`:''}.`;
    if(detail) detail.textContent=active.kinds.map(kind=>`${labels[kind]}: ${active.states?.[kind]?.message||'Chờ xử lý'}`).join(' · ');
    if(button) button.disabled=Boolean(active.running);
  }, 1500);
}

// Token là UUID ngẫu nhiên do SERVER cấp khi login — không tự tính client-side
// (Giữ sha256 để SSO STONK AI DATA compat)
async function sha256(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function todayStr() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
}

async function getSession() {
  const store = await chrome.storage.local.get(STORAGE_AUTH);
  const sess = store[STORAGE_AUTH];
  if (!sess || !sess.username || !sess.token || !sess.expiry) return null;
  if (sess.serverAuth !== true) {
    await chrome.storage.local.remove(STORAGE_AUTH);
    return null;
  }
  if (Date.now() > sess.expiry) { await chrome.storage.local.remove(STORAGE_AUTH); return null; }
  // Token là UUID server-issued — chỉ kiểm tra expiry, không verify locally
  return sess;
}

async function setSession(username, role, display, serverToken, syncUrl, meta = {}) {
  // serverToken: UUID ngẫu nhiên do server cấp
  await chrome.storage.local.set({
    [STORAGE_AUTH]: {
      username, role, display,
      token: serverToken,   // UUID server-issued
      syncUrl: syncUrl || 'https://sync.stonkagency.vn',
      serverAuth: true,
      clientVersion: STONK_CLIENT_VERSION,
      expires_at: meta.expires_at || null,
      days_left: Number.isFinite(Number(meta.days_left)) ? Number(meta.days_left) : null,
      license_label: meta.license_label || (meta.expires_at ? '' : 'Vĩnh viễn'),
      renew_warning: !!meta.renew_warning,
      renew_url: meta.renew_url || STONK_RENEW_URL,
      update_url: meta.update_url || STONK_UPDATE_URL,
      session_version: meta.session_version || 1,
      notices: Array.isArray(meta.notices) ? meta.notices : [],
      lastRemoteOkAt: Date.now(),
      expiry: Date.now() + SESSION_TTL,
      loginAt: Date.now()
    }
  });
  await chrome.storage.local.set({
    [SYNC_URL_KEY]: syncUrl || 'https://sync.stonkagency.vn',
    [LEGACY_SYNC_URL_KEY]: syncUrl || 'https://sync.stonkagency.vn'
  });
  // Notify content scripts
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach(tab => {
      chrome.tabs.sendMessage(tab.id, { action: 'STONK_AUTH_UPDATED' }).catch(() => {});
    });
  });
}

function cloudSyncPromptKey(username) {
  return `stonk_cloud_sync_prompted:${String(username || '').trim().toLowerCase() || 'user'}`;
}

async function getPopupSyncUrl() {
  const store = await chrome.storage.local.get([SYNC_URL_KEY, LEGACY_SYNC_URL_KEY]);
  return store[SYNC_URL_KEY] || store[LEGACY_SYNC_URL_KEY] || 'https://sync.stonkagency.vn';
}

async function promptCloudSyncConsentOnce(sess = {}) {
  const username = String(sess.username || '').trim().toLowerCase();
  if (!username) return;
  const key = cloudSyncPromptKey(username);
  const store = await chrome.storage.local.get([key, ACCOUNT_SYNC_KEY]);
  if (store[key]) return;

  return new Promise(resolve => {
    stonkModal({
      title: 'Đồng bộ dữ liệu shop?',
      body: 'Bạn có muốn đồng bộ dữ liệu shop/cookie lên server để dùng tính năng đăng nhập ở nhiều nơi không? Chọn Không thì hệ thống sẽ tắt tự động đồng bộ, chỉ đồng bộ khi bạn bật lại hoặc bấm upload thủ công.',
      icon: '☁️',
      confirmText: 'Đồng bộ',
      cancelText: 'Không, tắt',
      onConfirm: async () => {
        await chrome.storage.local.set({ [ACCOUNT_SYNC_KEY]: true, [key]: Date.now() });
        resolve(true);
      },
      onCancel: async () => {
        await chrome.storage.local.set({ [ACCOUNT_SYNC_KEY]: false, [key]: Date.now() });
        resolve(false);
      }
    });
  });
}

async function getAccountCloudSyncEnabled() {
  const store = await chrome.storage.local.get(ACCOUNT_SYNC_KEY);
  return store[ACCOUNT_SYNC_KEY] !== false;
}

async function setAccountCloudSyncEnabled(enabled, username = '') {
  const payload = { [ACCOUNT_SYNC_KEY]: !!enabled };
  if (username) payload[cloudSyncPromptKey(username)] = Date.now();
  await chrome.storage.local.set(payload);
  return !!enabled;
}

async function renderAccountSyncButton() {
  const btn = document.getElementById('btn-account-sync-toggle');
  const status = document.getElementById('account-sync-status');
  if (!btn) return;
  const enabled = await getAccountCloudSyncEnabled();
  btn.textContent = enabled ? '✅ Đồng bộ tài khoản: Bật' : '🚫 Đồng bộ tài khoản: Tắt';
  btn.style.background = enabled ? 'rgba(16,185,129,0.14)' : 'rgba(220,38,38,0.14)';
  btn.style.borderColor = enabled ? 'rgba(16,185,129,0.38)' : 'rgba(220,38,38,0.38)';
  btn.style.color = enabled ? '#86efac' : '#fca5a5';
  if (status) {
    status.textContent = enabled
      ? 'Cho phép tự đồng bộ cookie/shop account lên server khi hệ thống cần dùng đa thiết bị.'
      : 'Đã tắt tự đồng bộ tài khoản. Hệ thống không tự đẩy cookie/shop account lên server.';
  }
}

async function toggleAccountCloudSync() {
  const sess = await getSession();
  const next = !(await getAccountCloudSyncEnabled());
  await setAccountCloudSyncEnabled(next, sess?.username || '');
  await renderAccountSyncButton();
  showMsg('sync-msg', next ? '✅ Đã bật đồng bộ tài khoản.' : '🔕 Đã tắt đồng bộ tài khoản.', next ? 'success' : 'info');
}

async function deleteAllCloudDataForLogout(sess) {
  if (!sess?.token) return { ok: false, error: 'Chưa đăng nhập' };
  const syncUrl = sess.syncUrl || await getPopupSyncUrl();
  const resp = await fetch(`${syncUrl}/api/remove-shops`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: sess.token, delete_all: true }),
    signal: AbortSignal.timeout(10000)
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`);
  return json;
}

async function clearSession() {
  // 1. Xóa session auth
  await chrome.storage.local.remove(STORAGE_AUTH);
  
  // 2. Xóa TOÀN BỘ dữ liệu shop để không bị lộ khi user khác log vào
  const keysToClear = [
    'stonk_multi_shops', 'stonk_shop_order', 'stonk_rp_config', 
    'rpConfig', 'rp_config', 'shop_cache', 'stonk_report_stats'
  ];
  await chrome.storage.local.remove(keysToClear);
  
  // 3. Thông báo cho các tab mở (Dashboard) để xóa RAM ngay lập tức
  chrome.runtime.sendMessage({ action: 'STONK_LOGOUT_EVENT' });
  
  console.log('[STONK] Session & Data cleared — Broadcasted logout event');
}

async function clearAuthOnly() {
  await chrome.storage.local.remove(STORAGE_AUTH);
  chrome.runtime.sendMessage({ action: 'STONK_LOGOUT_EVENT' });
}

function isInitialPassword(username, password) {
  return String(username || '').trim().toLowerCase() === String(password || '').trim().toLowerCase();
}

// ── UI Helpers ───────────────────────────────────────────────────────────────
function showMsg(id, text, type = 'error') {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.className = `msg msg-${type} show`;
}

function showMsgWithLink(id, text, url, linkText = 'Bấm để liên hệ', fallbackUrl = '') {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = '';
  const span = document.createElement('span');
  span.textContent = text + ' ';
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = linkText;
  a.style.color = '#f0abfc';
  a.style.fontWeight = '900';
  a.style.textDecoration = 'underline';
  el.append(span, a);
  if (fallbackUrl && fallbackUrl !== url) {
    const fallback = document.createElement('a');
    fallback.href = fallbackUrl;
    fallback.target = '_blank';
    fallback.rel = 'noopener noreferrer';
    fallback.textContent = ' · Link dự phòng';
    fallback.style.color = '#c4b5fd';
    fallback.style.fontWeight = '800';
    fallback.style.textDecoration = 'underline';
    el.append(fallback);
  }
  if ((url || fallbackUrl || '').includes('zalo')) {
    const qrWrap = document.createElement('div');
    qrWrap.style.cssText = 'margin-top:8px;display:flex;align-items:center;gap:8px;justify-content:center;flex-wrap:wrap';
    const img = document.createElement('img');
    img.src = chrome.runtime.getURL(STONK_RENEW_QR);
    img.alt = 'QR Zalo gia hạn';
    img.style.cssText = 'width:86px;height:86px;border-radius:10px;background:#fff;padding:4px';
    const hint = document.createElement('div');
    hint.textContent = 'Hoặc mở Zalo trên điện thoại để quét QR gia hạn';
    hint.style.cssText = 'font-size:11px;color:#f5d0fe;font-weight:800;max-width:190px;text-align:left';
    qrWrap.append(img, hint);
    el.appendChild(qrWrap);
  }
  el.className = 'msg msg-error show';
}

function loginLicenseLabel(sess = {}) {
  if (sess.license_label) return sess.license_label;
  if (!sess.expires_at) return 'Vĩnh viễn';
  const days = Number(sess.days_left);
  if (!Number.isFinite(days)) return 'Có hạn';
  if (days <= 0) return 'Đã hết hạn';
  return `Còn ${days} ngày`;
}

/**
 * ── STONK CUSTOM MODAL ──
 * Thay thế confirm() và alert() bằng giao diện Glassmorphism
 */
function stonkModal({ title, body, icon = '💡', confirmText = 'OK', cancelText = '', inputPlaceholder = '', inputType = 'password', onConfirm, onCancel, confirmClass = 'btn-primary', cancelClass = 'btn-secondary' }) {
  // 1. Tạo overlay nếu chưa có
  let overlay = document.querySelector('.stonk-modal-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'stonk-modal-overlay';
    overlay.innerHTML = `
      <div class="stonk-modal">
        <span class="stonk-modal-icon"></span>
        <div class="stonk-modal-title"></div>
        <div class="stonk-modal-body"></div>
        <div class="stonk-modal-input-container" style="display:none; margin:15px 0">
          <input type="password" class="stonk-modal-input" style="width:100%; padding:10px; border-radius:8px; border:1px solid rgba(255,255,255,0.1); background:rgba(0,0,0,0.2); color:#fff; outline:none">
        </div>
        <div class="stonk-modal-footer">
          <button class="btn btn-secondary stonk-modal-cancel" style="display:none"></button>
          <button class="btn btn-primary stonk-modal-confirm"></button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
  }

  const modal = overlay.querySelector('.stonk-modal');
  const btnConfirm = modal.querySelector('.stonk-modal-confirm');
  const btnCancel = modal.querySelector('.stonk-modal-cancel');
  const inputContainer = modal.querySelector('.stonk-modal-input-container');
  const inputEl = modal.querySelector('.stonk-modal-input');

  // 2. Set content
  modal.querySelector('.stonk-modal-icon').textContent = icon;
  modal.querySelector('.stonk-modal-title').textContent = title;
  modal.querySelector('.stonk-modal-body').textContent = body;
  btnConfirm.className = `btn ${confirmClass} stonk-modal-confirm`;
  btnCancel.className = `btn ${cancelClass} stonk-modal-cancel`;
  btnConfirm.textContent = confirmText;
  
  if (inputPlaceholder) {
    inputContainer.style.display = 'block';
    inputEl.type = inputType || 'text';
    inputEl.placeholder = inputPlaceholder;
    inputEl.value = '';
    inputEl.onkeydown = e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        modal.querySelector('.stonk-modal-confirm')?.click();
      }
    };
    setTimeout(() => inputEl.focus(), 150);
  } else {
    inputContainer.style.display = 'none';
    inputEl.type = 'password';
    inputEl.onkeydown = null;
  }

  if (cancelText) {
    btnCancel.textContent = cancelText;
    btnCancel.style.display = 'flex';
  } else {
    btnCancel.style.display = 'none';
  }

  // 3. Show
  overlay.classList.add('show');

  // 4. Events
  const cleanup = () => {
    overlay.classList.remove('show');
    // Remove listeners to avoid memory leaks/double calls
    const newConfirm = btnConfirm.cloneNode(true);
    const newCancel = btnCancel.cloneNode(true);
    btnConfirm.parentNode.replaceChild(newConfirm, btnConfirm);
    btnCancel.parentNode.replaceChild(newCancel, btnCancel);
  };

  modal.querySelector('.stonk-modal-confirm').onclick = () => {
    const result = inputPlaceholder ? inputEl.value : true;
    cleanup();
    if (onConfirm) onConfirm(result);
  };

  modal.querySelector('.stonk-modal-cancel').onclick = () => {
    cleanup();
    if (onCancel) onCancel();
  };
}

function stonkAlert(title, body, icon = 'ℹ️') {
  stonkModal({ title, body, icon });
}

function showLoginServerNotice(notice) {
  if (!notice || !notice.id) return;
  const seenKey = `stonk_notice_seen:${notice.id}`;
  chrome.storage.local.get(seenKey).then(store => {
    const displayMode = notice.display_mode || 'once';
    if (displayMode === 'once' && store[seenKey] && notice.priority !== 'force') return;
    const buttonUrl = notice.button_url || (notice.type === 'update' ? STONK_UPDATE_URL : '');
    loginTrackNotice(notice.id, 'view');
    stonkModal({
      title: notice.title || 'Thông báo STONK',
      body: notice.body || '',
      icon: notice.type === 'promo' ? '📣' : (notice.type === 'update' ? '⬆️' : 'ℹ️'),
      confirmText: notice.button_text || (buttonUrl ? 'Mở liên kết' : 'Đã hiểu'),
      cancelText: notice.priority === 'force' ? '' : 'Đóng',
      onConfirm: async () => {
        if (displayMode === 'once') await chrome.storage.local.set({ [seenKey]: Date.now() });
        await loginTrackNotice(notice.id, 'click');
        if (buttonUrl) chrome.tabs.create({ url: buttonUrl });
      },
      onCancel: async () => {
        if (notice.priority !== 'force' && displayMode === 'once') await chrome.storage.local.set({ [seenKey]: Date.now() });
      }
    });
  }).catch(() => {});
}

async function loginTrackNotice(noticeId, event) {
  if (!noticeId || !event) return;
  try {
    const sess = await getSession();
    if (!sess?.token) return;
    const syncUrl = sess.syncUrl || await getPopupSyncUrl();
    await fetch(`${syncUrl}/api/notice/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: sess.token, notice_id: noticeId, event, client_version: STONK_CLIENT_VERSION })
    });
  } catch (e) {
    console.warn('[STONK] notice track skipped:', e.message || e);
  }
}

async function openPasswordChangeModal(options = {}) {
  const sess = await getSession();
  if (!sess) {
    stonkAlert('Hết phiên đăng nhập', 'Vui lòng đăng nhập lại rồi đổi mật khẩu.', '⚠️');
    return;
  }

  const existing = document.querySelector('.stonk-password-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.className = 'stonk-modal-overlay stonk-password-overlay show';
  overlay.innerHTML = `
    <div class="stonk-modal stonk-password-modal">
      <span class="stonk-modal-icon">🔐</span>
      <div class="stonk-modal-title">Đổi mật khẩu</div>
      <div class="stonk-modal-body">Nhập mật khẩu cũ và đặt mật khẩu mới cho tài khoản STONK.</div>
      ${options.forceHint ? '<div class="stonk-password-hint">Tài khoản lần đầu đang dùng mật khẩu giống tên đăng nhập. Nên đổi ngay để tránh người khác đoán được.</div>' : ''}
      <div class="stonk-password-form">
        <label>
          MẬT KHẨU CŨ
          <input id="popup-old-password" class="stonk-password-input" type="password" autocomplete="current-password" placeholder="Mật khẩu hiện tại">
        </label>
        <label>
          MẬT KHẨU MỚI
          <input id="popup-new-password" class="stonk-password-input" type="password" autocomplete="new-password" placeholder="Tối thiểu 6 ký tự">
        </label>
        <label>
          NHẬP LẠI MẬT KHẨU MỚI
          <input id="popup-confirm-password" class="stonk-password-input" type="password" autocomplete="new-password" placeholder="Nhập lại mật khẩu mới">
        </label>
      </div>
      <div id="popup-password-msg" class="stonk-password-msg"></div>
      <div class="stonk-modal-footer">
        <button class="btn btn-secondary stonk-password-cancel">Để sau</button>
        <button class="btn btn-primary stonk-password-confirm">Đổi mật khẩu</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const oldInput = overlay.querySelector('#popup-old-password');
  const newInput = overlay.querySelector('#popup-new-password');
  const confirmInput = overlay.querySelector('#popup-confirm-password');
  const msg = overlay.querySelector('#popup-password-msg');
  const btnCancel = overlay.querySelector('.stonk-password-cancel');
  const btnConfirm = overlay.querySelector('.stonk-password-confirm');
  oldInput.value = options.oldPasswordPreset || '';

  const close = () => overlay.remove();
  const setMsg = text => { msg.textContent = text || ''; };

  btnCancel.onclick = close;
  btnConfirm.onclick = async () => {
    const oldPw = oldInput.value || '';
    const newPw = newInput.value || '';
    const confirmPw = confirmInput.value || '';
    setMsg('');

    if (!oldPw || !newPw || !confirmPw) return setMsg('Vui lòng nhập đủ mật khẩu cũ, mật khẩu mới và xác nhận.');
    if (newPw.length < 6) return setMsg('Mật khẩu mới tối thiểu 6 ký tự.');
    if (newPw !== confirmPw) return setMsg('Mật khẩu xác nhận không khớp.');
    if (isInitialPassword(sess.username, newPw)) return setMsg('Không nên đặt mật khẩu mới giống tên đăng nhập.');
    if (oldPw === newPw) return setMsg('Mật khẩu mới phải khác mật khẩu cũ.');

    try {
      btnConfirm.disabled = true;
      btnConfirm.textContent = 'Đang đổi...';
      const syncUrl = sess.syncUrl || await getPopupSyncUrl();
      const resp = await fetch(`${syncUrl}/api/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: sess.token, old_password: oldPw, new_password: newPw }),
        signal: AbortSignal.timeout(8000)
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`);

      close();
      await clearAuthOnly();
      renderLogin();
      const userInput = document.getElementById('inp-user');
      if (userInput) userInput.value = sess.username || '';
      stonkAlert('Đổi mật khẩu thành công', 'Vui lòng đăng nhập lại bằng mật khẩu mới.', '✅');
    } catch (e) {
      btnConfirm.disabled = false;
      btnConfirm.textContent = 'Đổi mật khẩu';
      setMsg(`Không đổi được mật khẩu: ${e.message || e}`);
    }
  };

  [oldInput, newInput, confirmInput].forEach(input => {
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        btnConfirm.click();
      }
      if (e.key === 'Escape') close();
    });
  });
  setTimeout(() => (oldInput.value ? newInput : oldInput).focus(), 80);
}

function promptInitialPasswordChange(username, password) {
  stonkModal({
    title: 'Nên đổi mật khẩu',
    body: 'Tài khoản đang dùng mật khẩu giống tên đăng nhập. Bạn có thể đổi ngay để bảo mật hơn, hoặc để sau.',
    icon: '🔐',
    confirmText: 'Đổi ngay',
    cancelText: 'Để sau',
    onConfirm: () => openPasswordChangeModal({ oldPasswordPreset: password, forceHint: true })
  });
}

function popupBgMessage(payload) {
  return new Promise(resolve => {
    try {
      chrome.runtime.sendMessage(payload, res => {
        const err = chrome.runtime.lastError;
        if (err) resolve({ ok: false, error: err.message });
        else resolve(res || { ok: false, error: 'Không có phản hồi' });
      });
    } catch (err) {
      resolve({ ok: false, error: err?.message || String(err) });
    }
  });
}

function popupSafeFilePart(v, fallback = 'video') {
  return String(v || fallback)
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || fallback;
}

function normalizeTikTokUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) return '';
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

function showSection(id) {
  document.querySelectorAll('.section').forEach(el => el.style.display = 'none');
  const el = document.getElementById(id);
  if (el) el.style.display = 'block';
}

function applyPopupTheme(theme) {
  const nextTheme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = nextTheme;
  const btn = document.getElementById('btn-theme-toggle');
  const icon = document.getElementById('theme-toggle-icon');
  if (btn) {
    btn.setAttribute('aria-pressed', nextTheme === 'light' ? 'true' : 'false');
    btn.title = nextTheme === 'light' ? 'Đang dùng giao diện sáng' : 'Đang dùng giao diện tối';
  }
  if (icon) icon.textContent = nextTheme === 'light' ? '🌙' : '☀️';
}

async function initPopupThemeToggle() {
  const store = await chrome.storage.local.get({ [UI_THEME_KEY]: 'dark' });
  applyPopupTheme(store[UI_THEME_KEY]);

  document.getElementById('btn-theme-toggle')?.addEventListener('click', async () => {
    const current = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    const nextTheme = current === 'light' ? 'dark' : 'light';
    await chrome.storage.local.set({ [UI_THEME_KEY]: nextTheme });
    applyPopupTheme(nextTheme);
  });
}

// ── SSO: Đọc tab STONK AI DATA đang mở, tự đăng nhập extension ─────────────
// STONK AI DATA lưu auth vào URL: ?auth_user=USERNAME&token=TOKEN
// Token GIỐNG HỆT → chỉ cần verify là xong
async function trySSOFromWebTool() {
  // Server-only auth: extension không tự đăng nhập từ URL token nữa.
  // User phải đăng nhập qua /api/login để nhận server session UUID.
  return null;
}

// ── SSO: Sau khi login extension → mở STONK AI DATA đã đăng nhập sẵn ───────
async function openStonkAiData(username) {
  let url = STONK_AI_DATA_URL;
  if (username) {
    const token = await legacyToken(username);
    url = `${STONK_AI_DATA_URL}/?auth_user=${encodeURIComponent(username)}&token=${token}`;
  }

  chrome.tabs.create({ url, active: true }, () => {
    if (chrome.runtime.lastError) {
      stonkAlert('Không mở được STONK AI DATA', chrome.runtime.lastError.message || 'Chrome chặn mở tab mới.', '⚠️');
      return;
    }
    window.close();
  });
}

// ── RENDER: Login Form ───────────────────────────────────────────────────────
function renderLogin() { showSection('section-login'); }

function renderTerms() { showSection('section-terms'); }

function setTermsAccepted(accepted) {
  const top = document.getElementById('terms-accept');
  const bottom = document.getElementById('terms-accept-bottom');
  if (top) top.checked = accepted;
  if (bottom) bottom.checked = accepted;
}

function isTermsAccepted() {
  return document.getElementById('terms-accept')?.checked === true;
}

// ── RENDER: Register Form ────────────────────────────────────────────────────
function renderRegister() {
  showSection('section-register');
  showMsg('reg-msg', 'Nhập thông tin để tạo tài khoản dùng thử 1 tháng.', 'info');
}

// ── RENDER: Menu sau đăng nhập ────────────────────────────────────────────────
async function renderMenu(sess) {
  document.getElementById('menu-user-name').textContent = sess.display || sess.username;
  document.getElementById('menu-user-role').textContent = sess.role === 'admin' ? '👑 Admin' : '👤 User';
  document.getElementById('menu-avatar-letter').textContent = (sess.display || sess.username)[0].toUpperCase();
  const licenseEl = document.getElementById('menu-license-label');
  if (licenseEl) {
    const label = loginLicenseLabel(sess);
    licenseEl.textContent = `⏳ ${label}`;
    const warn = /Còn [0-3] ngày|hết hạn/i.test(label);
    licenseEl.style.color = warn ? '#fbbf24' : '#86efac';
  }

  const webBtn = document.getElementById('btn-open-web');
  if (webBtn) webBtn.style.display = '';

  const adminBtn = document.getElementById('btn-admin');
  if (adminBtn) adminBtn.style.display = 'none'; // V30: Always hide, moved to dash tab

  showSection('section-menu');
  
  // Điền dropdown shop sau khi hiện menu
  await renderShopDropdown();
}

async function popupCheckRemoteSession(sess, { force = true } = {}) {
  if (!sess?.serverAuth || !sess?.token) return sess;
  const syncUrl = sess.syncUrl || await getPopupSyncUrl();
  try {
    const resp = await fetch(`${syncUrl}/api/session/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: sess.token, client_version: STONK_CLIENT_VERSION, session_version: sess.session_version || 1 }),
      signal: AbortSignal.timeout(6000)
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json.ok) {
      await chrome.storage.local.remove(STORAGE_AUTH);
      chrome.runtime.sendMessage({ action: 'STONK_LOGOUT_EVENT', reason: json.code || 'AUTH_INVALID' });
      renderLogin();
      if (json.code === 'UPGRADE_REQUIRED') {
        showMsgWithLink('login-msg', 'Cần cập nhật bản mới.', json.update_url || STONK_UPDATE_URL, 'Tải bản mới');
      } else if (json.code === 'SUBSCRIPTION_EXPIRED') {
        showMsgWithLink('login-msg', 'Tài khoản đã hết hạn.', json.renew_deep_link || STONK_RENEW_DEEP_LINK, 'Mở Zalo app', json.renew_url || STONK_RENEW_URL);
      } else if (json.code === 'USER_DISABLED' || json.code === 'SESSION_REVOKED') {
        showMsgWithLink('login-msg', 'Tài khoản đã bị khóa hoặc đăng xuất từ xa.', json.renew_deep_link || STONK_RENEW_DEEP_LINK, 'Mở Zalo app', json.renew_url || STONK_RENEW_URL);
      } else {
        showMsg('login-msg', json.error || 'Phiên đăng nhập không còn hợp lệ.', 'error');
      }
      return null;
    }
    const nextSess = {
      ...sess,
      role: json.role || sess.role,
      display: json.display || sess.display,
      expires_at: json.expires_at || null,
      days_left: Number.isFinite(Number(json.days_left)) ? Number(json.days_left) : null,
      license_label: json.license_label || loginLicenseLabel(sess),
      renew_warning: !!json.renew_warning,
      renew_url: json.renew_url || STONK_RENEW_URL,
      renew_deep_link: json.renew_deep_link || STONK_RENEW_DEEP_LINK,
      update_url: json.update_url || STONK_UPDATE_URL,
      session_version: json.session_version || sess.session_version || 1,
      notices: Array.isArray(json.notices) ? json.notices : [],
      clientVersion: STONK_CLIENT_VERSION,
      lastRemoteOkAt: Date.now()
    };
    await chrome.storage.local.set({ [STORAGE_AUTH]: nextSess });
    return nextSess;
  } catch (e) {
    console.warn('[STONK] popup remote session check skipped:', e.message || e);
    return sess;
  }
}

// ── RENDER: Shop Dropdown (Chọn nhanh) ───────────────────────────────
async function renderShopDropdown() {
  const wrap = document.getElementById('shop-quick-select-wrap');
  const sel = document.getElementById('shop-quick-select');
  if (!wrap || !sel) return;

  const store = await chrome.storage.local.get(['stonk_multi_shops', 'stonk_shop_order']);
  const shops = store.stonk_multi_shops || {};
  const order = store.stonk_shop_order || Object.keys(shops);

  const keys = order.filter(k => shops[k]);
  if (keys.length === 0) {
    wrap.style.display = 'none';
    return;
  }

  wrap.style.display = 'block';
  sel.innerHTML = '<option value="">—— Chọn Shop Để Mở ——</option>';
  keys.forEach(k => {
    const s = shops[k];
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = (s.name || s.shopRealName || k).slice(0, 40);
    sel.appendChild(opt);
  });

  // Xóa listener cũ, rồi add mới
  const newSel = sel.cloneNode(true);
  sel.parentNode.replaceChild(newSel, sel);
  newSel.addEventListener('change', async () => {
    const key = newSel.value;
    if (!key) return;
    newSel.value = ''; // reset về placeholder sau khi chọn

    const sh = shops[key];
    const sellerId = sh?.oec_seller_id || sh?.seller_id || '';
    if (!sellerId) {
      stonkModal({ title: 'Thông báo', body: 'Shop này chưa có Seller ID.\nVui lòng xuất lại trên trang Seller Ads.', icon: '⚠️', confirmText: 'Đã hiểu' });
      return;
    }
    // Mở Seller Ads cho shop này
    const now = new Date();
    const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).getTime();
    const e = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).getTime();
    const url = `https://seller-vn.tiktok.com/ads-creation/dashboard?shop_id=${sellerId}&type=product&shop_region=VN&list_order_field=cost&list_order_type=descend&list_status=delivery_ok&list_start_date=${s}&list_end_date=${e}`;
    chrome.tabs.create({ url, active: true });
    window.close();
  });
}

// ── RENDER: Admin Panel ──────────────────────────────────────────────────────
// --- Master Admin Logic moved to dashboard.js in V30 ---


// ── RENDER: Admin Panel (stub — moved to dashboard in V30) ─────────────────
async function renderAdminPanel() {
  // Admin panel đã được chuyển vào dashboard.js
  // Popup chỉ giữ stub này để tránh crash khi doAddUser gọi
  console.log('[Stonk] renderAdminPanel: noop in V30 popup');
}

// ── RENDER: Cloud Sync Panel ─────────────────────────────────────────────────
async function renderSyncPanel() {
  showSection('section-sync');
  const url = await getPopupSyncUrl();
  const inp = document.getElementById('sync-url');
  if (inp && url) inp.value = url;

  // Điền trạng thái auto-sync toggle
  const store = await chrome.storage.local.get(AUTO_SYNC_KEY);
  const toggle = document.getElementById('popup-auto-sync-toggle');
  if (toggle) {
    toggle.checked = store[AUTO_SYNC_KEY] !== false;
    toggle.addEventListener('change', async (e) => {
      await chrome.storage.local.set({ [AUTO_SYNC_KEY]: e.target.checked });
      console.log('[Popup] Auto-sync:', e.target.checked ? 'BẬT' : 'TẮT');
    });
  }
  await renderAccountSyncButton();
}

// ── ACTION: Đăng nhập ──────────────────────────────────────────────────────
async function doLogin() {
  const user = document.getElementById('inp-user')?.value.trim().toLowerCase();
  const pass = document.getElementById('inp-pass')?.value;
  if (!user || !pass) return showMsg('login-msg', '⚠️ Vui lòng nhập đầy đủ!', 'error');
  if (!isTermsAccepted()) return showMsg('login-msg', '⚠️ Vui lòng đọc và đồng ý Điều khoản sử dụng trước khi đăng nhập.', 'error');

  const syncUrl = await getPopupSyncUrl();

  try {
    showMsg('login-msg', '⏳ Đang xác thực trên server...', 'info');
    const resp = await fetch(`${syncUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: user, password: pass, client_version: STONK_CLIENT_VERSION }),
      signal: AbortSignal.timeout(5000)
    });
    const json = await resp.json().catch(() => ({}));
    if (resp.ok && json.ok && json.token) {
      const nextSess = { username: user, role: json.role || 'user', display: json.display || json.username || user, ...json };
      await setSession(user, nextSess.role, nextSess.display, json.token, syncUrl, json);
      await promptCloudSyncConsentOnce(nextSess);
      await chrome.storage.local.remove('stonk_v30_credentials');
      showMsg('login-msg', '✅ Đăng nhập thành công!', 'success');
      if (json.renew_warning) {
        stonkAlert('Sắp hết hạn tài khoản', `Tài khoản còn ${json.days_left} ngày. Gia hạn tại: ${json.renew_url || STONK_RENEW_URL}`, '⏳');
      }
      if (Array.isArray(json.notices)) {
        setTimeout(() => showLoginServerNotice(json.notices[0]), 700);
      }
      chrome.runtime.sendMessage({ action: 'STONK_LOGIN_SUCCESS', username: user });
      setTimeout(async () => {
        await renderMenu(nextSess);
        if (isInitialPassword(user, pass)) {
          setTimeout(() => promptInitialPasswordChange(user, pass), 160);
        }
      }, 400);
      return;
    }
    if (json.code === 'UPGRADE_REQUIRED') {
      return showMsgWithLink('login-msg', 'Cần cập nhật bản mới.', json.update_url || STONK_UPDATE_URL, 'Tải tại đây');
    }
    if (json.code === 'SUBSCRIPTION_EXPIRED') {
      return showMsgWithLink('login-msg', 'Tài khoản đã hết hạn.', json.renew_deep_link || STONK_RENEW_DEEP_LINK, 'Mở Zalo app', json.renew_url || STONK_RENEW_URL);
    }
    if (json.code === 'USER_DISABLED') {
      return showMsgWithLink('login-msg', 'Tài khoản đã bị khóa.', json.renew_deep_link || STONK_RENEW_DEEP_LINK, 'Mở Zalo app', json.renew_url || STONK_RENEW_URL);
    }
    return showMsg('login-msg', `❌ ${json.error || 'Sai tài khoản hoặc mật khẩu!'}`, 'error');
  } catch (e) {
    return showMsg('login-msg', `❌ Không kết nối được server: ${e.message}`, 'error');
  }
}

// ── ACTION: Đăng ký ──────────────────────────────────────────────────────────
async function doRegister() {
  const username = document.getElementById('reg-user')?.value.trim().toLowerCase() || '';
  const display = document.getElementById('reg-display')?.value.trim() || '';
  const email = document.getElementById('reg-email')?.value.trim().toLowerCase() || '';
  const phone = document.getElementById('reg-phone')?.value.trim() || '';
  const password = document.getElementById('reg-pass')?.value || '';
  const password2 = document.getElementById('reg-pass2')?.value || '';
  const termsAccepted = document.getElementById('reg-terms')?.checked === true;

  if (!username || !display || !email || !phone || !password || !password2) {
    return showMsg('reg-msg', '⚠️ Vui lòng nhập đầy đủ username, tên, email, số điện thoại và mật khẩu.', 'error');
  }
  if (password.length < 8) return showMsg('reg-msg', '⚠️ Mật khẩu tối thiểu 8 ký tự.', 'error');
  if (password !== password2) return showMsg('reg-msg', '⚠️ Xác nhận mật khẩu không khớp.', 'error');
  if (!termsAccepted) return showMsg('reg-msg', '⚠️ Vui lòng đồng ý Điều khoản sử dụng trước khi đăng ký.', 'error');

  const syncUrl = await getPopupSyncUrl();
  const btn = document.getElementById('btn-register');
  try {
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ ĐANG ĐĂNG KÝ...';
    }
    showMsg('reg-msg', '⏳ Đang tạo tài khoản dùng thử...', 'info');
    const resp = await fetch(`${syncUrl}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username,
        display,
        email,
        phone,
        password,
        password_confirmation: password2,
        terms_accepted: true,
        client_version: STONK_CLIENT_VERSION
      }),
      signal: AbortSignal.timeout(8000)
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json.ok || !json.token) {
      if (json.code === 'REGISTER_UPGRADE_REQUIRED' || json.code === 'UPGRADE_REQUIRED') {
        return showMsgWithLink('reg-msg', json.error || 'Cần cập nhật bản mới.', json.update_url || STONK_UPDATE_URL, 'Tải tại đây');
      }
      if (json.renew_url || json.renew_deep_link) {
        return showMsgWithLink('reg-msg', json.error || 'Không thể đăng ký.', json.renew_deep_link || STONK_RENEW_DEEP_LINK, 'Mở Zalo app', json.renew_url || STONK_RENEW_URL);
      }
      return showMsg('reg-msg', `❌ ${json.error || `Đăng ký thất bại (HTTP ${resp.status})`}`, 'error');
    }

    await setSession(json.username || username, json.role || 'user', json.display || display || username, json.token, syncUrl, json);
    await promptCloudSyncConsentOnce({ username: json.username || username });
    await chrome.storage.local.remove('stonk_v30_credentials');
    chrome.runtime.sendMessage({ action: 'STONK_LOGIN_SUCCESS', username: json.username || username });
    showMsg('reg-msg', '✅ Đăng ký thành công. Đang mở hệ thống...', 'success');
    setTimeout(async () => {
      const sess = await getSession();
      await renderMenu(sess || { username: json.username || username, role: 'user', display: json.display || display || username });
      stonkAlert('Đăng ký thành công', `Tài khoản dùng thử đã được tạo cho ${json.display || display || username}.`, '✅');
    }, 350);
  } catch (e) {
    showMsg('reg-msg', `❌ Không kết nối được server: ${e.message || e}`, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '✅ ĐĂNG KÝ';
    }
  }
}

// ── ACTION: Đăng xuất ────────────────────────────────────────────────────────
async function doLogout() {
  const sess = await getSession();
  stonkModal({
    title: 'Đăng Xuất',
    body: 'Chọn Đăng xuất để chỉ thoát tài khoản trên máy này.\nChọn Đăng xuất và xoá dữ liệu để xoá toàn bộ dữ liệu shop/cookie trên server trước khi thoát.',
    icon: '🚪',
    confirmText: 'Đăng xuất',
    cancelText: 'Đăng xuất và xoá dữ liệu',
    cancelClass: 'btn-danger',
    onConfirm: async () => {
      await clearSession();
      renderLogin();
    },
    onCancel: async () => {
      try {
        await deleteAllCloudDataForLogout(sess);
      } catch (e) {
        stonkAlert('Không xóa được server', `Lỗi: ${e.message || e}. Dữ liệu server có thể vẫn còn.`, '⚠️');
        return;
      }
      await clearSession(); 
      renderLogin();
    }
  });
}

// ── ACTION: Mở Dashboard ──────────────────────────────────────────────────────
async function openDashboard() {
  const dashUrl = chrome.runtime.getURL('pages/dashboard.html');
  const tabs = await chrome.tabs.query({});
  const found = tabs.find(t => t.url && t.url.includes('dashboard.html'));
  if (found) { chrome.tabs.update(found.id, { active: true }); chrome.windows.update(found.windowId, { focused: true }); }
  else chrome.tabs.create({ url: dashUrl, active: true });
  window.close();
}

async function openAutoChatLive() {
  const url = chrome.runtime.getURL('pages/auto_chat.html?embedded=tab');
  await new Promise(resolve => {
    chrome.runtime.sendMessage({ action: 'STONK_OPEN_AUTO_CHAT_TAB', url }, response => {
      if (chrome.runtime.lastError || !response?.ok) {
        chrome.tabs.create({ url, active: true }, () => resolve());
        return;
      }
      resolve();
    });
  });
  window.close();
}

// ── ACTION: Mở Seller Ads ────────────────────────────────────────────────────
function openSellerAds() {
  const now = new Date();
  const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).getTime();
  const e = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).getTime();
  chrome.tabs.create({ url: `https://seller-vn.tiktok.com/ads-creation/dashboard?type=product&shop_region=VN&list_order_field=cost&list_order_type=descend&list_status=delivery_ok&list_start_date=${s}&list_end_date=${e}`, active: true });
  window.close();
}

async function openExtensionDisablePage() {
  const extensionUrl = `chrome://extensions/?id=${chrome.runtime.id}`;
  const fallbackUrl = 'chrome://extensions/';
  const fallbackMsg = 'Mở chrome://extensions, tìm STONK AI GMV V56.5.1 rồi gạt công tắc sang Tắt để dừng hoàn toàn.';
  try {
    const tabs = await chrome.tabs.query({});
    const found = tabs.find(t => (t.url || '').startsWith('chrome://extensions'));
    if (found) {
      await chrome.tabs.update(found.id, { active: true, url: extensionUrl });
      await chrome.windows.update(found.windowId, { focused: true });
    } else {
      await chrome.tabs.create({ url: extensionUrl, active: true });
    }
    showMsg('menu-sso-msg', fallbackMsg, 'info');
    window.close();
  } catch (e) {
    try {
      await navigator.clipboard.writeText(fallbackUrl);
      showMsg('menu-sso-msg', `${fallbackMsg} Đã copy chrome://extensions vào clipboard.`, 'info');
    } catch (_) {
      showMsg('menu-sso-msg', fallbackMsg, 'info');
    }
  }
}

async function openGuide() {
  const guideUrl = chrome.runtime.getURL('pages/guide.html');
  const tabs = await chrome.tabs.query({});
  const found = tabs.find(t => t.url && t.url.startsWith(guideUrl));
  if (found) {
    chrome.tabs.update(found.id, { active: true });
    chrome.windows.update(found.windowId, { focused: true });
  } else {
    chrome.tabs.create({ url: guideUrl, active: true });
  }
  window.close();
}

function popupDownloadErrorText(err) {
  const msg = String(err || '').trim();
  if (!msg) return 'Stonk chưa lấy được video này.';
  if (/tikwm|api|http/i.test(msg)) return 'Stonk chưa lấy được video này, thử lại sau hoặc đổi link.';
  return msg;
}

async function downloadTikTokVideoByUrl(rawUrl) {
  const full = normalizeTikTokUrl(rawUrl);
  if (!full || !/tiktok\.com|vt\.tiktok\.com|vm\.tiktok\.com/i.test(full)) {
    stonkAlert('Thiếu link TikTok', 'Dán link TikTok hợp lệ rồi thử lại.', '⚠️');
    return;
  }

  stonkAlert('Stonk đang tải video', 'Stonk đang tải video của bạn...', '⏳');
  const fetchRes = await popupBgMessage({ action: 'STONK_TIKWM_FETCH', url: full });
  if (!fetchRes?.ok || !fetchRes.data) {
    stonkAlert('Không lấy được video', popupDownloadErrorText(fetchRes?.error), '❌');
    return;
  }

  const d = fetchRes.data || {};
  const downloadUrl = d.hdplay || d.play;
  if (!downloadUrl) {
    stonkAlert('Không có link tải', 'Stonk chưa lấy được video no-logo cho link này.', '❌');
    return;
  }

  const id = d.id || (full.match(/\/video\/(\d+)/)?.[1]) || Date.now();
  const title = popupSafeFilePart(d.title || id, 'tiktok-video');
  const filename = `STONK_Downloads/${id}_${title}.mp4`;
  const dlRes = await popupBgMessage({ action: 'STONK_DOWNLOAD_FILE', url: downloadUrl, filename });
  if (!dlRes?.ok) {
    stonkAlert('Tải thất bại', dlRes?.error || 'Chrome không nhận lệnh tải.', '❌');
    return;
  }
  stonkAlert('Đã gửi lệnh tải', 'Video đang được tải trong Chrome Downloads.', '✅');
}

function openVideoDownloadPrompt() {
  stonkModal({
    title: 'Tải video TikTok',
    body: 'Dán link video TikTok cần tải không logo.',
    icon: '⬇️',
    confirmText: 'Tải video',
    cancelText: 'Hủy',
    inputPlaceholder: 'https://www.tiktok.com/@.../video/...',
    inputType: 'url',
    onConfirm: downloadTikTokVideoByUrl
  });
}

// ── ACTION: Thêm user (Admin) ────────────────────────────────────────────────
async function doAddUser() {
  showMsg('admin-msg', 'Quản lý tài khoản chỉ thực hiện trên server/admin dashboard.', 'info');
}


// ── Legacy token helper (tương thích server cũ) ───────────────────────────────
async function legacyToken(username) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  return (await sha256(`${username}-${AUTH_SECRET}-${today}`)).slice(0, 16);
}

// ── ACTION: Cloud Sync Upload ─────────────────────────────────────────────────
async function doSyncUpload() {
  const syncUrl = document.getElementById('sync-url')?.value.trim();
  if (!syncUrl) return showMsg('sync-msg', '⚠️ Chưa nhập Server URL!', 'error');
  const sess = await getSession();
  if (!sess) return showMsg('sync-msg', '⚠️ Chưa đăng nhập!', 'error');

  const btn = document.getElementById('btn-sync-upload');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Đang upload...'; }

  await chrome.storage.local.set({ [SYNC_URL_KEY]: syncUrl, [LEGACY_SYNC_URL_KEY]: syncUrl });
  const store = await chrome.storage.local.get(['stonk_multi_shops', 'stonk_shop_order']);
  const shops = store.stonk_multi_shops || {};
  const order = store.stonk_shop_order || Object.keys(shops);

  if (Object.keys(shops).length === 0) {
    if (btn) { btn.disabled = false; btn.textContent = '☁️ Upload lên Cloud'; }
    return showMsg('sync-msg', '⚠️ Không có shop nào để upload!', 'error');
  }

  setSyncStatus('syncing', 'Đang upload...');
  showMsg('sync-msg', '☁️ Đang gửi dữ liệu lên cloud...', 'info');
  try {
    let resp = await fetch(`${syncUrl}/api/upload`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
        username: sess.username, 
        token: sess.token, 
        shops, order, 
        uploaded_at: new Date().toISOString() 
      })
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    if (json.ok) {
      setSyncStatus('ok', `OK lúc ${new Date().toLocaleTimeString('vi-VN', { hour12: false })}`);
      showMsg('sync-msg', `✅ Đã upload ${Object.keys(shops).length} shop(s)!`, 'success');
    } else throw new Error(json.error || 'Server từ chối');
  } catch (e) {
    setSyncStatus('err', 'Lỗi');
    showMsg('sync-msg', `❌ Upload thất bại: ${e.message}`, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '☁️ Upload lên Cloud'; }
  }
}

// ── ACTION: Cloud Sync Download ───────────────────────────────────────────────
async function doSyncDownload() {
  const syncUrl = document.getElementById('sync-url')?.value.trim();
  if (!syncUrl) return showMsg('sync-msg', '⚠️ Chưa nhập Server URL!', 'error');
  const sess = await getSession();
  if (!sess) return showMsg('sync-msg', '⚠️ Chưa đăng nhập!', 'error');

  await chrome.storage.local.set({ [SYNC_URL_KEY]: syncUrl, [LEGACY_SYNC_URL_KEY]: syncUrl });

  const btn = document.getElementById('btn-sync-download');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Đang tải...'; }

  setSyncStatus('syncing', 'Đang tải...');
  showMsg('sync-msg', '⬇️ Đang tải dữ liệu từ cloud...', 'info');
  try {
    const resp = await fetch(
      `${syncUrl}/api/download?username=${encodeURIComponent(sess.username)}&token=${encodeURIComponent(sess.token)}`
    );
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    if (!json.ok) throw new Error(json.error || 'Không có dữ liệu');

    const { shops, order } = json;
    if (!shops || !Object.keys(shops).length) {
      if (btn) { btn.disabled = false; btn.textContent = '⬇️ Tải từ Cloud'; }
      return showMsg('sync-msg', '⚠️ Cloud chưa có dữ liệu!', 'error');
    }

    // Sửa lỗi: Nếu order rỗng [] thì phải lấy Object.keys để hiện shop
    const finalOrder = (order && order.length > 0) ? order : Object.keys(shops);
    await chrome.storage.local.set({ stonk_multi_shops: shops, stonk_shop_order: finalOrder });
    setSyncStatus('ok', `OK lúc ${new Date().toLocaleTimeString('vi-VN', { hour12: false })}`);
    showMsg('sync-msg', `✅ Đã tải ${Object.keys(shops).length} shop(s) từ cloud!`, 'success');

    // Cập nhật lại dropdown shop
    await renderShopDropdown();
  } catch (e) {
    setSyncStatus('err', 'Lỗi');
    showMsg('sync-msg', `❌ Download thất bại: ${e.message}`, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '⬇️ Tải từ Cloud'; }
  }
}

// ── ACTION: Xóa dữ liệu trên Cloud ────────────────────────────────────
async function doSyncDelete() {
  const syncUrl = document.getElementById('sync-url')?.value.trim();
  if (!syncUrl) return showMsg('sync-msg', '⚠️ Chưa nhập Server URL!', 'error');
  const sess = await getSession();
  if (!sess) return showMsg('sync-msg', '⚠️ Chưa đăng nhập!', 'error');

  stonkModal({
    title: 'Xóa dữ liệu Cloud',
    body: 'Bạn có chắc muốn XÓA TOÀN BỘ shop data trên cloud?\nHành động này KHÔNG thể hoàn tác.',
    icon: '🗑️',
    confirmText: 'XÓA CLOUD',
    cancelText: 'HỦY',
    onConfirm: async () => {
      const btn = document.getElementById('btn-sync-delete');
      if (btn) { btn.disabled = true; btn.textContent = '⏳ Đang xóa...'; }
      showMsg('sync-msg', '🗑️ Đang xóa dữ liệu cloud...', 'info');
      try {
        const resp = await fetch(`${syncUrl}/api/remove-shops`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: sess.token,
            delete_all: true
          })
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const json = await resp.json();
        if (json.ok) {
          setSyncStatus('ok', 'Cloud đã xóa');
          showMsg('sync-msg', '✅ Đã xóa toàn bộ dữ liệu trên cloud!', 'success');
        } else throw new Error(json.error || 'Server từ chối');
      } catch (e) {
        showMsg('sync-msg', `❌ Xóa thất bại: ${e.message}`, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '🗑️ Xóa toàn bộ dữ liệu trên Cloud'; }
      }
    }
  });
}

function setSyncStatus(type, text) {
  const dot = document.getElementById('sync-dot');
  const txt = document.getElementById('sync-status-text');
  if (dot) dot.className = `sync-dot ${type}`;
  if (txt) txt.textContent = text;
}

async function setShopVideoToggleUI(enabled) {
  const btn = document.getElementById('btn-shop-video-toggle');
  const txt = document.getElementById('shop-video-toggle-text');
  const icon = document.getElementById('shop-video-toggle-icon');
  if (!btn) return;
  btn.classList.toggle('is-on', !!enabled);
  btn.classList.toggle('is-off', !enabled);
  btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  btn.title = enabled
    ? 'Đang bật: module xem video TikTok Shop gắn giỏ cũ của STONK'
    : 'Đang tắt: module xem video TikTok Shop gắn giỏ cũ của STONK';
  if (txt) txt.textContent = `Xem video gắn giỏ STONK: ${enabled ? 'Bật' : 'Tắt'}`;
  if (icon) icon.textContent = enabled ? '🛒📹' : '🚫📹';
}

async function broadcastShopVideoToggle(enabled) {
  chrome.tabs.query({ url: ['*://*.tiktok.com/*'] }, tabs => {
    tabs.forEach(tab => {
      if (tab.id) chrome.tabs.sendMessage(tab.id, { action: 'STONK_SHOP_VIDEO_TOGGLE', enabled }).catch(() => {});
    });
  });
}

async function persistShopVideoEnabled(enabled) {
  await chrome.storage.local.set({ [SHOP_VIDEO_TOGGLE_KEY]: enabled });
  await setShopVideoToggleUI(enabled);
  broadcastShopVideoToggle(enabled);
}

async function initShopVideoToggle() {
  const btn = document.getElementById('btn-shop-video-toggle');
  if (!btn) return;
  let enabled = false;
  await persistShopVideoEnabled(enabled);
  btn.addEventListener('click', async () => {
    enabled = !enabled;
    await persistShopVideoEnabled(enabled);
  });
}

function videoToolsDefaultSettings() {
  return {
    autoScroll: false,
    backgroundPlay: true,
    autoPiP: false,
    unlockShopVideo: true,
    productViewer: true,
    volumeNormalizer: false,
    cleanVideoMode: false,
    playbackSpeed: 1,
    kocEnabled: false,
    aiProvider: 'deepseek-flash',
    aiApiKey: '',
    theme: 'dark',
    language: 'vi'
  };
}

async function getVideoToolsSettings() {
  const store = await chrome.storage.sync.get(VIDEO_TOOLS_SETTINGS_KEY);
  return { ...videoToolsDefaultSettings(), ...(store[VIDEO_TOOLS_SETTINGS_KEY] || {}) };
}

async function setProductViewerToggleUI(enabled) {
  const btn = document.getElementById('btn-product-viewer-toggle');
  const txt = document.getElementById('product-viewer-toggle-text');
  const icon = document.getElementById('product-viewer-toggle-icon');
  if (!btn) return;
  btn.classList.toggle('is-on', !!enabled);
  btn.classList.toggle('is-off', !enabled);
  btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  btn.title = enabled
    ? 'Đang bật: hiện tên, giá và link sản phẩm trên video TikTok'
    : 'Đang tắt: bấm để bật hiển thị sản phẩm trên video TikTok';
  if (txt) txt.textContent = `Xem sản phẩm: ${enabled ? 'Bật' : 'Tắt'}`;
  if (icon) icon.textContent = enabled ? '🏷️' : '🚫🏷️';
}

async function initProductViewerToggle() {
  const btn = document.getElementById('btn-product-viewer-toggle');
  if (!btn) return;
  let settings = await getVideoToolsSettings();
  let enabled = settings.productViewer !== false;
  await setProductViewerToggleUI(enabled);
  btn.addEventListener('click', async () => {
    enabled = !enabled;
    settings = { ...(await getVideoToolsSettings()), productViewer: enabled };
    await chrome.storage.sync.set({ [VIDEO_TOOLS_SETTINGS_KEY]: settings });
    await setProductViewerToggleUI(enabled);
  });
}

function videoToolSwitch(label, key, settings) {
  const checked = settings[key] !== false;
  return `
    <button type="button" class="video-setting-row" data-setting="${key}" aria-pressed="${checked ? 'true' : 'false'}">
      <span>${label}</span>
      <span class="video-setting-switch ${checked ? 'on' : ''}"><i></i></span>
    </button>
  `;
}

async function openVideoToolsSettings() {
  let overlay = document.querySelector('.video-tools-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'video-tools-overlay';
    overlay.innerHTML = `
      <div class="video-tools-modal">
        <div class="video-tools-head">
          <div>
            <div class="video-tools-title">Cài đặt xem video</div>
            <div class="video-tools-sub">STONK</div>
          </div>
          <button type="button" class="video-tools-close" aria-label="Đóng">×</button>
        </div>
        <div class="video-tools-body"></div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', e => {
      if (e.target === overlay || e.target.closest('.video-tools-close')) {
        overlay.classList.remove('show');
      }
    });
  }

  const settings = await getVideoToolsSettings();
  const body = overlay.querySelector('.video-tools-body');
  const speeds = [0.5, 1, 1.25, 1.5, 2, 3];
  body.innerHTML = `
    <section class="video-tools-card">
      <div class="video-tools-section">Tính năng</div>
      ${videoToolSwitch('Tự cuộn video', 'autoScroll', settings)}
      ${videoToolSwitch('Chạy nền khi đổi tab', 'backgroundPlay', settings)}
      ${videoToolSwitch('Tự bật Picture-in-Picture', 'autoPiP', settings)}
      ${videoToolSwitch('Ẩn giao diện TikTok', 'cleanVideoMode', settings)}
      ${videoToolSwitch('Mở video gắn giỏ', 'unlockShopVideo', settings)}
      ${videoToolSwitch('Xem sản phẩm', 'productViewer', settings)}
      ${videoToolSwitch('Cân bằng âm lượng', 'volumeNormalizer', settings)}
    </section>
    <section class="video-tools-card">
      <div class="video-tools-section video-tools-speed-head">
        <span>Tốc độ phát</span>
        <b>${settings.playbackSpeed || 1}x</b>
      </div>
      <div class="video-speed-grid">
        ${speeds.map(v => `<button type="button" class="${Number(settings.playbackSpeed || 1) === v ? 'active' : ''}" data-speed="${v}">${v}x</button>`).join('')}
      </div>
    </section>
  `;

  body.querySelectorAll('[data-setting]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const key = btn.dataset.setting;
      const latest = await getVideoToolsSettings();
      latest[key] = latest[key] === false;
      await chrome.storage.sync.set({ [VIDEO_TOOLS_SETTINGS_KEY]: latest });
      if (key === 'productViewer') await setProductViewerToggleUI(latest[key] !== false);
      openVideoToolsSettings();
    });
  });

  body.querySelectorAll('[data-speed]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const latest = await getVideoToolsSettings();
      latest.playbackSpeed = Number(btn.dataset.speed) || 1;
      await chrome.storage.sync.set({ [VIDEO_TOOLS_SETTINGS_KEY]: latest });
      openVideoToolsSettings();
    });
  });

  overlay.classList.add('show');
}

// ── INIT ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  await initPopupThemeToggle();

  // 1. Kiểm tra session cũ
  let sess = await getSession();

  // 2. Nếu chưa login → thử SSO từ tab STONK AI DATA đang mở
  if (!sess) {
    sess = await trySSOFromWebTool();
    if (sess) showMsg('login-msg', `✅ Tự đăng nhập qua Web Tool!`, 'success');
  }

  if (sess) {
    // Render cached session immediately so opening the extension is not blocked by network.
    await renderMenu(sess);
  } else {
    renderLogin();
  }

  // Load sync URL đã lưu (Mặc định: stonkagency.vn)
  const savedUrl = await getPopupSyncUrl();
  if (savedUrl) { const inp = document.getElementById('sync-url'); if (inp) inp.value = savedUrl; }

  // ── Binding: Login ────────────────────────────────────────────────────────
  document.getElementById('btn-login')?.addEventListener('click', doLogin);
  document.getElementById('inp-user')?.addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('inp-pass')?.focus(); });
  document.getElementById('inp-pass')?.addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
  document.getElementById('btn-go-register')?.addEventListener('click', renderRegister);
  document.getElementById('btn-open-terms')?.addEventListener('click', e => {
    e.preventDefault();
    renderTerms();
  });
  document.getElementById('terms-accept')?.addEventListener('change', e => setTermsAccepted(e.target.checked));
  document.getElementById('terms-accept-bottom')?.addEventListener('change', e => setTermsAccepted(e.target.checked));
  document.getElementById('btn-back-terms')?.addEventListener('click', renderLogin);
  document.getElementById('btn-terms-done')?.addEventListener('click', () => {
    setTermsAccepted(true);
    renderLogin();
  });

  // ── Binding: Register ─────────────────────────────────────────────────────
  document.getElementById('btn-register')?.addEventListener('click', doRegister);
  document.getElementById('btn-go-login')?.addEventListener('click', renderLogin);
  document.getElementById('reg-pass2')?.addEventListener('keydown', e => { if (e.key === 'Enter') doRegister(); });

  // ── Binding: Menu ─────────────────────────────────────────────────────────
  document.getElementById('btn-dashboard')?.addEventListener('click', openDashboard);
  document.getElementById('btn-auto-chat-live')?.addEventListener('click', openAutoChatLive);
  document.getElementById('btn-seller')?.addEventListener('click', openSellerAds);
  document.getElementById('btn-video-download')?.addEventListener('click', openVideoDownloadPrompt);
  initShopVideoToggle();
  initProductViewerToggle();
  document.getElementById('btn-video-tools-settings')?.addEventListener('click', openVideoToolsSettings);
  document.getElementById('btn-open-extension-disable')?.addEventListener('click', openExtensionDisablePage);
  initTikTokFileSyncControls();
  // Master Admin moved to dashboard
  document.getElementById('btn-change-password-menu')?.addEventListener('click', () => openPasswordChangeModal());
  document.getElementById('btn-sync-menu')?.addEventListener('click', renderSyncPanel);
  document.getElementById('btn-logout')?.addEventListener('click', doLogout);
  document.getElementById('btn-open-web')?.addEventListener('click', async () => {
    const s = await getSession();
    await openStonkAiData(s?.username || '');
  });

  // ── Binding: Guide ────────────────────────────────────────────────────────
  document.getElementById('btn-open-guide-login')?.addEventListener('click', openGuide);
  document.getElementById('btn-open-guide-menu')?.addEventListener('click', openGuide);

  // ── Binding: Admin (Obsolete in Popup for V30) ──

  // ── Binding: Sync ─────────────────────────────────────────────────────────
  document.getElementById('btn-back-sync')?.addEventListener('click', async () => { const s = await getSession(); if (s) renderMenu(s); });
  document.getElementById('btn-sync-upload')?.addEventListener('click', doSyncUpload);
  document.getElementById('btn-sync-download')?.addEventListener('click', doSyncDownload);
  document.getElementById('btn-sync-delete')?.addEventListener('click', doSyncDelete);
  document.getElementById('btn-account-sync-toggle')?.addEventListener('click', toggleAccountCloudSync);
  document.getElementById('btn-sync-test')?.addEventListener('click', async () => {
    const url = document.getElementById('sync-url')?.value.trim();
    if (!url) return showMsg('sync-msg', '⚠️ Chưa nhập URL!', 'error');
    setSyncStatus('syncing', 'Đang kiểm tra...');
    try {
      // Server root trả HTML, không có /api/health JSON — chỉ check HTTP 200
      const resp = await fetch(`${url}/`, { signal: AbortSignal.timeout(5000) });
      if (resp.ok || resp.status === 200) {
        setSyncStatus('ok', 'Kết nối OK');
        showMsg('sync-msg', `✅ Server phản hồi! (HTTP ${resp.status})`, 'success');
      } else throw new Error(`HTTP ${resp.status}`);
    } catch (e) { setSyncStatus('err', 'Lỗi'); showMsg('sync-msg', `❌ Không kết nối: ${e.message}`, 'error'); }
  });
  document.getElementById('sync-url')?.addEventListener('blur', async () => {
    const url = document.getElementById('sync-url')?.value.trim();
    if (url) {
      await chrome.storage.local.set({ [SYNC_URL_KEY]: url, [LEGACY_SYNC_URL_KEY]: url });
      // Hiện nút STONK AI DATA sau khi có URL
      const webBtn = document.getElementById('btn-open-web');
      if (webBtn) webBtn.style.display = '';
    }
  });

  // ── Global Password Toggle ────────────────────────────────────────────────
  document.addEventListener('click', e => {
    if (e.target.classList.contains('pw-toggle')) {
      const targetId = e.target.dataset.target;
      const input = document.getElementById(targetId) || e.target.previousElementSibling;
      if (input) {
        const isPass = input.type === 'password';
        input.type = isPass ? 'text' : 'password';
        e.target.textContent = isPass ? '🙈' : '👁️';
      }
    }
  });

  // Keep server validation on every popup open, but run it after the local UI is visible.
  // Invalid, expired, or remotely revoked sessions are still returned to the login screen.
  if (sess) {
    void popupCheckRemoteSession(sess, { force: true }).then(async checkedSession => {
      if (!checkedSession) return;
      const menu = document.getElementById('section-menu');
      if (menu && menu.style.display !== 'none') await renderMenu(checkedSession);
      if (checkedSession.trial_welcome_pending && typeof showTrialWelcome === 'function') {
        await showTrialWelcome(checkedSession);
      }
    });
  }
});
