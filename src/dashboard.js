// ==============================================
// STONK AI GMV DASHBOARD
// Card-based layout + Campaign Panel
// + Auth Guard + Multi-Account Ads
// ==============================================
console.log("%c 🚀 STONK AI GMV V56.5.1 LOADED %c", "background:#c084fc;color:#fff;padding:5px 10px;border-radius:5px;font-weight:bold;", "");
// STONK AI GMV AUTH GUARD — Kiểm tra session đăng nhập
// Nếu chưa login → show overlay, block UI
// ══════════════════════════════════════════════
const STORAGE_AUTH_KEY = 'stonk_v30_auth';
const AUTH_SECRET_DASH = 'stonk_agency_secure_2024_v11';
const STONK_CLIENT_VERSION = '56.5.1';
const STONK_UPDATE_URL = 'https://gmv.stonkagency.vn/';
const STONK_RENEW_URL = 'https://zalo.me/g/3trx1z5sfruwwxeumtum';
const STONK_RENEW_DEEP_LINK = 'zalo://zalo.me/g/3trx1z5sfruwwxeumtum';
const STONK_RENEW_QR = 'assets/zalo-renew-qr.png';
const STORAGE_KEY = 'stonk_multi_shops';
const DASHBOARD_CACHE_KEY = 'stonk_dashboard_cache_v55_2';
const SYNC_URL_KEY = 'stonk_sync_url';
const LEGACY_SYNC_URL_KEY = 'stonk_v30_sync_url';
const AUTO_SYNC_KEY = 'stonk_auto_sync_cloud';
const ACCOUNT_SYNC_KEY = 'stonk_account_cloud_sync_enabled';
const UI_THEME_KEY = 'stonk_ui_theme';
const DASH_DEFAULT_ZALO_SERVER = 'https://zalo.stonkagency.vn/';
const DASH_DEFAULT_ZALO_LABEL = 'mặc định';
const DASH_DEFAULT_TG_TOKEN = '8725683698:AAEbbR2b7439eRGedkFj3wD_6EYDa3gI34Y';
const DASH_OLD_DEFAULT_TG_CHAT_ID = '8841929541650534652';
const DASH_DEFAULT_TG_CHAT_ID = '788617065';
const DASH_DEFAULT_TG_CHAT_ID_2 = '-1002539284517';

function dashNormalizeZaloServer(value, fallback = DASH_DEFAULT_ZALO_SERVER) {
    let raw = String(value || '').trim();
    if (raw.toLowerCase() === DASH_DEFAULT_ZALO_LABEL) return fallback;
    if (!raw || raw.includes('•') || /%e2%80%a2/i.test(raw)) return fallback;
    raw = raw.replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(raw)) {
        raw = /^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(raw) ? `http://${raw}` : `https://${raw}`;
    }
    try {
        const url = new URL(raw);
        const path = url.pathname.replace(/\/+$/, '');
        return path ? `${url.origin}${path}/` : `${url.origin}/`;
    } catch (_) {
        return fallback;
    }
}

function dashZaloEndpoint(server, path) {
    return `${dashNormalizeZaloServer(server).replace(/\/+$/, '')}/${String(path || '').replace(/^\/+/, '')}`;
}

function dashDisplayZaloServer(value) {
    return dashNormalizeZaloServer(value) === DASH_DEFAULT_ZALO_SERVER ? DASH_DEFAULT_ZALO_LABEL : dashNormalizeZaloServer(value);
}

function dashNormalizeDefaultText(value, fallback) {
    const raw = String(value || '').trim();
    if (!raw || raw.toLowerCase() === DASH_DEFAULT_ZALO_LABEL || raw.includes('•') || /%e2%80%a2/i.test(raw)) return fallback;
    if (fallback === DASH_DEFAULT_TG_CHAT_ID && raw === DASH_OLD_DEFAULT_TG_CHAT_ID) return fallback;
    return raw;
}

function dashDisplayDefaultText(value, fallback) {
    return String(value || '') === String(fallback) ? DASH_DEFAULT_ZALO_LABEL : String(value || '');
}

// --- Global Data Stonk ---
let shops = {}; // { aadvid: { shop info + cookies } }
let shopOrder = []; // [aadvid1, aadvid2, ...]
let shopData = {}; // { aadvid: { fetched data + campaigns[] } }
let dashboardCacheMeta = { loadedAt: 0, restored: false };
let sortCol = 'totalCost';
let sortAsc = false;
let currentDashSort = 'gmv';
let refreshTimer = null;
let activeShop = null; // currently selected shop aadvid
let viewMode = 'cards'; // 'cards' | 'table'
let activePerfFilter = 'all';
let isFetchingAll = false;
let fetchAllProgress = { active: false, current: 0, total: 0, label: 'Sẵn sàng', shopName: '', shopKey: '' };
let configSyncEnabled = true; // Công tắc cũ: tự động đồng bộ Dashboard/tab
let alertConfig = {
    recapEnabled: true,
    recapTimes: '11:45, 23:15',
    reportNoteText: '',
    reportNoteDays: ['6', '0'],
    tgMode: 'default',
    zaloMode: 'default',
    tgToken: DASH_DEFAULT_TG_TOKEN,
    tgChatId: DASH_DEFAULT_TG_CHAT_ID,
    tgChatId2: DASH_DEFAULT_TG_CHAT_ID_2,
    zaloServer: DASH_DEFAULT_ZALO_SERVER,
    zaloUser: '',
    zaloGroup: ''
};
let alertHistory = {}; // { aadvid: { lastStatus: 'ok'|'zero'|'threshold', count: 0, lastReportDate: 'YYYY-MM-DD' } }
const STORAGE_ALERT_CONFIG = 'stonk_alert_config';
const STORAGE_ALERT_HISTORY = 'stonk_alert_history';
const STORAGE_QUICK_RECAP_LAST = 'stonk_quick_recap_last';
let dashLastFocusSessionCheckAt = 0;

// --- Master Admin State ---
let adminUserList = [];
let adminViewUserShops = {}; // { aadvid: shopObj } - Temporary data for preview only
let adminGlobalShopPool = []; 
let masterFilterState = { search: '', owner: 'all', freshness: 'all', groupByShop: true };
let adminUserFilterState = 'all';
let adminUserSearchText = '';
let expandedShops = new Set(); // Set of shop IDs that are expanded in UI
let isAdminScanning = false; // Flag to prevent redundant background sweeps
let displayList = []; // Globalized for event delegation access

function applyDashboardTheme(theme) {
    const nextTheme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = nextTheme;
    const btn = document.getElementById('btn-theme-toggle');
    const icon = document.getElementById('theme-toggle-icon');
    const label = document.getElementById('theme-toggle-label');
    if (btn) {
        btn.setAttribute('aria-pressed', nextTheme === 'light' ? 'true' : 'false');
        btn.title = nextTheme === 'light' ? 'Đang dùng giao diện sáng' : 'Đang dùng giao diện tối';
    }
    if (icon) icon.textContent = nextTheme === 'light' ? '🌙' : '☀️';
    if (label) label.textContent = nextTheme === 'light' ? 'Sáng' : 'Tối';
}

async function initDashboardTheme() {
    const store = await chrome.storage.local.get({ [UI_THEME_KEY]: 'dark' });
    applyDashboardTheme(store[UI_THEME_KEY]);

    document.getElementById('btn-theme-toggle')?.addEventListener('click', async () => {
        const current = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
        const nextTheme = current === 'light' ? 'dark' : 'light';
        await chrome.storage.local.set({ [UI_THEME_KEY]: nextTheme });
        applyDashboardTheme(nextTheme);
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[UI_THEME_KEY]) {
            applyDashboardTheme(changes[UI_THEME_KEY].newValue);
        }
    });
}

/**
 * ── STONK CUSTOM MODAL (Jarvis Style) ──
 * Thay thế confirm() và alert() bằng giao diện Glassmorphism Jarivs
 */
function stonkModal({ title, body, icon = '💡', confirmText = 'OK', cancelText = '', onConfirm, onCancel, isInput = false, autoClose = true, confirmClass = 'btn-primary', cancelClass = 'btn-secondary' }) {
    let overlay = document.querySelector('.stonk-modal-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.className = 'stonk-modal-overlay';
        overlay.innerHTML = `
            <div class="stonk-modal">
                <span class="stonk-modal-icon"></span>
                <div class="stonk-modal-title"></div>
                <div class="stonk-modal-body"></div>
                <div class="stonk-modal-input-wrap" style="display:none; padding:15px">
                    <input type="text" class="stonk-modal-input" placeholder="Nhập tại đây..." style="width:100%; padding:10px; border-radius:8px; border:1px solid rgba(167,139,250,0.3); background:rgba(0,0,0,0.2); color:#fff; font-size:14px; outline:none">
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
    const bodyEl = modal.querySelector('.stonk-modal-body');

    modal.querySelector('.stonk-modal-icon').textContent = icon;
    modal.querySelector('.stonk-modal-title').textContent = title;
    
    if (typeof body === 'string') {
        bodyEl.innerHTML = body;
    } else {
        bodyEl.innerHTML = '';
        bodyEl.appendChild(body);
    }

    btnConfirm.className = `btn ${confirmClass} stonk-modal-confirm`;
    btnCancel.className = `btn ${cancelClass} stonk-modal-cancel`;
    btnConfirm.textContent = confirmText;
    if (cancelText) {
        btnCancel.textContent = cancelText;
        btnCancel.style.display = 'flex';
    } else {
        btnCancel.style.display = 'none';
    }

    overlay.querySelector('.stonk-modal-input-wrap').style.display = isInput ? 'block' : 'none';
    const inputEl = overlay.querySelector('.stonk-modal-input');
    if (isInput) {
        inputEl.value = '';
        setTimeout(() => inputEl.focus(), 200);
    }

    overlay.classList.add('show');

    const cleanup = () => {
        overlay.classList.remove('show');
        const newConfirm = btnConfirm.cloneNode(true);
        const newCancel = btnCancel.cloneNode(true);
        btnConfirm.parentNode.replaceChild(newConfirm, btnConfirm);
        btnCancel.parentNode.replaceChild(newCancel, btnCancel);
    };

    modal.querySelector('.stonk-modal-confirm').onclick = () => {
        const val = isInput ? inputEl.value : null;
        if (autoClose) cleanup();
        if (onConfirm) onConfirm(autoClose ? val : cleanup);
    };
    modal.querySelector('.stonk-modal-cancel').onclick = () => {
        cleanup();
        if (onCancel) onCancel();
    };
}

function stonkAlert(title, body, icon = 'ℹ️') {
    stonkModal({ title, body, icon });
}

function dashCloudSyncPromptKey(username) {
    return `stonk_cloud_sync_prompted:${String(username || '').trim().toLowerCase() || 'user'}`;
}

async function dashSetAccountCloudSyncEnabled(enabled, username = '') {
    const payload = { [ACCOUNT_SYNC_KEY]: !!enabled };
    if (username) payload[dashCloudSyncPromptKey(username)] = Date.now();
    await chrome.storage.local.set(payload);
    return !!enabled;
}

async function dashSetAutoSyncEnabled(enabled) {
    await chrome.storage.local.set({ [AUTO_SYNC_KEY]: !!enabled });
    configSyncEnabled = !!enabled;
    return configSyncEnabled;
}

async function dashGetAutoSyncEnabled() {
    const store = await chrome.storage.local.get(AUTO_SYNC_KEY);
    return store[AUTO_SYNC_KEY] !== false;
}

async function dashGetAccountCloudSyncEnabled() {
    const store = await chrome.storage.local.get(ACCOUNT_SYNC_KEY);
    return store[ACCOUNT_SYNC_KEY] !== false;
}

async function dashEnsureCloudSyncConsent(sess = {}) {
    const username = String(sess.username || '').trim().toLowerCase();
    if (!username) return false;
    const promptKey = dashCloudSyncPromptKey(username);
    const store = await chrome.storage.local.get([promptKey, ACCOUNT_SYNC_KEY]);
    if (store[promptKey]) {
        return store[ACCOUNT_SYNC_KEY] !== false;
    }
    return new Promise(resolve => {
        stonkModal({
            title: 'Đồng bộ dữ liệu shop?',
            body: 'Bạn có muốn đồng bộ dữ liệu shop/cookie lên server để dùng tính năng đăng nhập ở nhiều nơi không? Chọn Không thì hệ thống sẽ tắt tự động đồng bộ, chỉ đồng bộ khi bạn bật lại hoặc bấm upload thủ công.',
            icon: '☁️',
            confirmText: 'Đồng bộ',
            cancelText: 'Không, tắt',
            onConfirm: async () => {
                await dashSetAccountCloudSyncEnabled(true, username);
                showToast('✅ Đã bật đồng bộ tài khoản');
                resolve(true);
            },
            onCancel: async () => {
                await dashSetAccountCloudSyncEnabled(false, username);
                showToast('🔕 Đã tắt đồng bộ tài khoản');
                resolve(false);
            }
        });
    });
}

function dashRenewBody(message, fallbackUrl = STONK_RENEW_URL) {
    const wrap = document.createElement('div');
    wrap.innerHTML = `
        <div style="font-weight:800;color:#fecaca;margin-bottom:10px">${dashEscapeHtml(message || 'Tài khoản cần liên hệ gia hạn.')}</div>
        <div style="display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap">
            <img src="${chrome.runtime.getURL(STONK_RENEW_QR)}" alt="QR Zalo gia hạn" style="width:118px;height:118px;border-radius:12px;background:#fff;padding:5px">
            <div style="max-width:260px;text-align:left;color:#ddd6fe;font-weight:800;font-size:13px;line-height:1.45">
                Mở Zalo trên điện thoại, quét QR để liên hệ gia hạn.<br>
                <a href="${dashEscapeHtml(fallbackUrl || STONK_RENEW_URL)}" target="_blank" rel="noopener noreferrer" style="color:#67e8f9;text-decoration:underline">Link dự phòng trên web</a>
            </div>
        </div>
    `;
    return wrap;
}

function dashLicenseLabel(sess = {}) {
    if (sess.license_label) return sess.license_label;
    if (!sess.expires_at) return 'Vĩnh viễn';
    const days = Number(sess.days_left);
    if (!Number.isFinite(days)) return 'Có hạn';
    if (days <= 0) return 'Đã hết hạn';
    return `Còn ${days} ngày`;
}

function dashVersionTuple(value) {
    const nums = String(value || '').toUpperCase().replace('STONK AI GMV', '').replace('V', '').trim()
        .split('.')
        .map(part => Number(String(part).replace(/\D/g, '') || 0));
    while (nums.length < 3) nums.push(0);
    return nums.slice(0, 3);
}

function dashCompareVersion(a, b) {
    const aa = dashVersionTuple(a);
    const bb = dashVersionTuple(b);
    for (let i = 0; i < 3; i++) {
        if (aa[i] !== bb[i]) return aa[i] - bb[i];
    }
    return 0;
}

function dashUserVersionLabel(u = {}) {
    const version = String(u.last_client_version || '').trim();
    if (!version) return { text: 'Ver: chưa rõ', old: false, color: '#94a3b8' };
    const old = dashCompareVersion(version, STONK_CLIENT_VERSION) < 0;
    return {
        text: old ? `Cũ: V${version.replace(/^v/i, '')}` : `V${version.replace(/^v/i, '')}`,
        old,
        color: old ? '#f59e0b' : '#86efac'
    };
}

async function dashShowServerNotice(notice) {
    if (!notice || !notice.id) return;
    const seenKey = `stonk_notice_seen:${notice.id}`;
    const store = await chrome.storage.local.get(seenKey).catch(() => ({}));
    const displayMode = notice.display_mode || 'once';
    if (displayMode === 'once' && store[seenKey] && notice.priority !== 'force') return;
    const buttonUrl = notice.button_url || (notice.type === 'update' ? STONK_UPDATE_URL : '');
    dashTrackNotice(notice.id, 'view');
    stonkModal({
        title: notice.title || 'Thông báo STONK',
        body: notice.body || '',
        icon: notice.type === 'promo' ? '📣' : (notice.type === 'update' ? '⬆️' : 'ℹ️'),
        confirmText: notice.button_text || (buttonUrl ? 'Mở liên kết' : 'Đã hiểu'),
        cancelText: notice.priority === 'force' ? '' : 'Đóng',
        onConfirm: async () => {
            await chrome.storage.local.set({ [seenKey]: Date.now() });
            await dashTrackNotice(notice.id, 'click');
            if (buttonUrl) chrome.tabs.create({ url: buttonUrl });
        },
        onCancel: async () => {
            if (notice.priority !== 'force' && displayMode === 'once') await chrome.storage.local.set({ [seenKey]: Date.now() });
        }
    });
}

async function dashTrackNotice(noticeId, event) {
    if (!noticeId || !event) return;
    try {
        const store = await chrome.storage.local.get(STORAGE_AUTH_KEY);
        const sess = store[STORAGE_AUTH_KEY];
        if (!sess?.token) return;
        const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
        await fetch(`${syncUrl}/api/notice/track`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: sess.token, notice_id: noticeId, event, client_version: STONK_CLIENT_VERSION })
        });
    } catch (e) {
        console.warn('[STONK] notice track skipped:', e.message || e);
    }
}

async function dashLogoutForServer(reason, message, actionUrl) {
    await chrome.storage.local.remove(STORAGE_AUTH_KEY);
    chrome.runtime.sendMessage({ action: 'STONK_LOGOUT_EVENT', reason }).catch(() => {});
    const isRenew = reason === 'SUBSCRIPTION_EXPIRED' || reason === 'USER_DISABLED' || reason === 'SESSION_REVOKED' || reason === 'AUTH_INVALID';
    const renewDeepLink = actionUrl && String(actionUrl).startsWith('zalo:') ? actionUrl : STONK_RENEW_DEEP_LINK;
    const body = isRenew ? dashRenewBody(message || 'Tài khoản cần liên hệ admin.', STONK_RENEW_URL) : (message || 'Phiên đăng nhập không còn hợp lệ.');
    stonkModal({
        title: reason === 'UPGRADE_REQUIRED' ? 'Cần cập nhật STONK' : 'Tài khoản cần xử lý',
        body,
        icon: reason === 'UPGRADE_REQUIRED' ? '⬆️' : '⛔',
        confirmText: reason === 'UPGRADE_REQUIRED' ? 'Tải bản mới' : (isRenew ? 'Mở Zalo app' : (actionUrl ? 'Mở liên kết' : 'Đã hiểu')),
        onConfirm: () => {
            if (reason === 'UPGRADE_REQUIRED' && actionUrl) chrome.tabs.create({ url: actionUrl });
            else if (isRenew) chrome.tabs.create({ url: renewDeepLink });
            else if (actionUrl) chrome.tabs.create({ url: actionUrl });
        }
    });
}

async function dashCheckRemoteSession({ force = false } = {}) {
    const store = await chrome.storage.local.get(STORAGE_AUTH_KEY);
    const sess = store[STORAGE_AUTH_KEY];
    if (!sess || !sess.serverAuth || !sess.token) return null;
    const today = new Date().toLocaleDateString('en-CA');
    const checkKey = `stonk_license_checked_date:${sess.username}`;
    const marker = await chrome.storage.local.get(checkKey);
    if (!force && marker[checkKey] === today) return sess;
    const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
    try {
        const resp = await fetch(`${syncUrl}/api/session/check`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: sess.token, client_version: STONK_CLIENT_VERSION }),
            signal: AbortSignal.timeout(6000)
        });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok || !json.ok) {
            if (json.code === 'UPGRADE_REQUIRED') {
                await dashLogoutForServer('UPGRADE_REQUIRED', `Bản hiện tại cần cập nhật. Tải bản mới tại ${json.update_url || STONK_UPDATE_URL}`, json.update_url || STONK_UPDATE_URL);
            } else if (json.code === 'SUBSCRIPTION_EXPIRED') {
                await dashLogoutForServer('SUBSCRIPTION_EXPIRED', 'Tài khoản đã hết hạn. Vui lòng liên hệ để gia hạn.', json.renew_deep_link || STONK_RENEW_DEEP_LINK);
            } else if (json.code === 'USER_DISABLED' || json.code === 'SESSION_REVOKED' || json.code === 'AUTH_INVALID') {
                await dashLogoutForServer(json.code, json.error || 'Tài khoản đã bị đăng xuất hoặc khóa từ hệ thống.', json.renew_deep_link || STONK_RENEW_DEEP_LINK);
            }
            return null;
        }
        const nextSess = {
            ...sess,
            role: json.role || sess.role,
            display: json.display || sess.display,
            expires_at: json.expires_at || null,
            days_left: Number.isFinite(Number(json.days_left)) ? Number(json.days_left) : null,
            license_label: json.license_label || dashLicenseLabel(sess),
            renew_warning: !!json.renew_warning,
            renew_url: json.renew_url || STONK_RENEW_URL,
            renew_deep_link: json.renew_deep_link || STONK_RENEW_DEEP_LINK,
            session_version: json.session_version || sess.session_version || 1,
            notices: Array.isArray(json.notices) ? json.notices : [],
            lastRemoteOkAt: Date.now(),
            clientVersion: STONK_CLIENT_VERSION
        };
        await chrome.storage.local.set({ [STORAGE_AUTH_KEY]: nextSess, [checkKey]: today });
        if (nextSess.renew_warning) {
            stonkAlert('Sắp hết hạn tài khoản', `Tài khoản ${nextSess.username} còn ${nextSess.days_left} ngày. Gia hạn tại ${json.renew_url || STONK_RENEW_URL}`, '⏳');
        }
        if (nextSess.notices.length) {
            setTimeout(() => dashShowServerNotice(nextSess.notices[0]), 300);
        }
        return nextSess;
    } catch (e) {
        console.warn('[STONK] session check skipped:', e.message || e);
        return sess;
    }
}


async function dashSha256(str) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function dashTodayVN() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
}
async function dashMakeToken(username) {
    return (await dashSha256(`${username}-${AUTH_SECRET_DASH}-${dashTodayVN()}`)).slice(0, 16);
}

async function checkDashAuth() {
    const store = await chrome.storage.local.get(STORAGE_AUTH_KEY);
    const sess = store[STORAGE_AUTH_KEY];
    if (!sess || !sess.username || !sess.token || !sess.expiry) return null;
    if (sess.serverAuth !== true) {
        await chrome.storage.local.remove(STORAGE_AUTH_KEY);
        return null;
    }
    if (Date.now() > sess.expiry) return null;
    
    const headerUser = document.getElementById('dash-header-username');
    if (headerUser) {
        headerUser.textContent = sess.username || '';
        headerUser.title = 'Bấm để đổi mật khẩu';
        headerUser.style.cursor = 'pointer';
        headerUser.onclick = openAccountSettings;
    }
    const licenseBadge = document.getElementById('dash-license-badge');
    if (licenseBadge) {
        const label = dashLicenseLabel(sess);
        licenseBadge.textContent = label;
        const warn = label.includes('Còn 0') || label.includes('Còn 1') || label.includes('Còn 2') || label.includes('Còn 3') || label.includes('hết hạn');
        licenseBadge.style.background = warn ? 'rgba(245,158,11,0.14)' : 'rgba(34,197,94,0.12)';
        licenseBadge.style.borderColor = warn ? 'rgba(245,158,11,0.45)' : 'rgba(34,197,94,0.35)';
        licenseBadge.style.color = warn ? '#fbbf24' : '#86efac';
    }

    const btnAdmin = document.getElementById('tab-btn-admin');
    const btnRefresh = document.getElementById('btn-refresh');
    if (sess.role === 'admin') {
        if (btnAdmin) btnAdmin.style.display = 'flex';
        if (btnRefresh) btnRefresh.textContent = '🔄 Refresh';
    } else {
        if (btnAdmin) btnAdmin.style.display = 'none';
        if (btnRefresh) btnRefresh.textContent = '🔄 Làm mới toàn bộ dữ liệu';
    }
    
    return sess;
}

function showAuthOverlay(username) {
    const existingOverlay = document.getElementById('dash-auth-overlay');
    if (existingOverlay) existingOverlay.remove();

    const headerUser = document.getElementById('dash-header-username');
    if (headerUser && username) {
        headerUser.textContent = username;
        headerUser.title = 'Bấm để đổi mật khẩu';
        headerUser.style.cursor = 'pointer';
        headerUser.onclick = openAccountSettings;
    }
}

async function openAccountSettings() {
    const sess = await checkDashAuth();
    if (!sess) return;

    const content = document.createElement('div');
    content.innerHTML = `
        <div style="margin-top:10px">
            <div class="form-group">
                <label class="form-label">MẬT KHẨU CŨ</label>
                <div class="pw-wrapper">
                    <input type="password" id="modal-old-pw" class="form-input pw-input" placeholder="••••••">
                    <span class="pw-toggle">👁️</span>
                </div>
            </div>
            <div class="form-group">
                <label class="form-label">MẬT KHẨU MỚI</label>
                <div class="pw-wrapper">
                    <input type="password" id="modal-new-pw" class="form-input pw-input" placeholder="Tối thiểu 6 ký tự">
                    <span class="pw-toggle">👁️</span>
                </div>
            </div>
            <div class="form-group">
                <label class="form-label">XÁC NHẬN MẬT KHẨU MỚI</label>
                <div class="pw-wrapper">
                    <input type="password" id="modal-confirm-pw" class="form-input pw-input" placeholder="Nhập lại mật khẩu mới">
                    <span class="pw-toggle">👁️</span>
                </div>
            </div>
            <div id="modal-pw-msg" style="font-size:11px; color:#ff4d4d; margin-top:5px; text-align:center; min-height:16px"></div>
        </div>
    `;

    stonkModal({
        title: 'Cài Đặt Tài Khoản',
        body: content,
        icon: '🔐',
        confirmText: 'ĐỔI MẬT KHẨU',
        cancelText: 'HỦY',
        isInput: false,
        autoClose: false,
        onConfirm: async (cleanup) => {
            const oldPw = document.getElementById('modal-old-pw').value;
            const newPw = document.getElementById('modal-new-pw').value;
            const confirmPw = document.getElementById('modal-confirm-pw').value;
            const msgEl = document.getElementById('modal-pw-msg');

            if (!oldPw || !newPw || !confirmPw) { msgEl.textContent = '⚠️ Vui lòng nhập đủ!'; return; }
            if (newPw.length < 6) { msgEl.textContent = '⚠️ Mật khẩu mới quá ngắn!'; return; }
            if (newPw !== confirmPw) { msgEl.textContent = '❌ Mật khẩu xác nhận không khớp!'; return; }

            try {
                const syncUrl = sess.syncUrl || (await chrome.storage.local.get(SYNC_URL_KEY))[SYNC_URL_KEY] || 'https://sync.stonkagency.vn';
                const resp = await fetch(`${syncUrl}/api/change-password`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ token: sess.token, old_password: oldPw, new_password: newPw })
                });
                const res = await resp.json();
                if (res.ok) {
                    cleanup();
                    await chrome.storage.local.remove(STORAGE_AUTH_KEY);
                    stonkAlert('✅ Thành Công', 'Mật khẩu đã được cập nhật. Vui lòng đăng nhập lại bằng mật khẩu mới.', '🎉');
                } else {
                    msgEl.textContent = `❌ ${res.error || 'Lỗi không xác định'}`;
                }
            } catch (e) {
                msgEl.textContent = '❌ Không thể kết nối Server!';
            }
        }
    });

    // Add eye toggle listener for the new modal (since it's dynamic HTML)
    content.querySelectorAll('.pw-toggle').forEach(btn => {
        btn.addEventListener('click', () => {
            const input = btn.previousElementSibling;
            const isPass = input.type === 'password';
            input.type = isPass ? 'text' : 'password';
            btn.textContent = isPass ? '🙈' : '👁️';
        });
    });
}

function showNotLoggedIn() {
    const existing = document.getElementById('dash-auth-overlay');
    if (existing) return;

    const overlay = document.createElement('div');
    overlay.id = 'dash-auth-overlay';
    overlay.style.cssText = `
        position:fixed;inset:0;z-index:999999;
        background:rgba(10,5,30,1);backdrop-filter:blur(15px);
        display:flex;flex-direction:column;align-items:center;justify-content:center;
        font-family:'Plus Jakarta Sans',sans-serif;
    `;
    overlay.innerHTML = `
        <div style="text-align:center;padding:40px;max-width:360px">
            <div style="font-size:56px;margin-bottom:16px;filter:drop-shadow(0 0 24px rgba(207,67,247,0.6))">🔐</div>
            <div style="font-size:20px;font-weight:800;color:#fff;margin-bottom:8px">Chưa Đăng Nhập</div>
            <div style="font-size:13px;color:#a78bfa;margin-bottom:20px;line-height:1.5">Đăng nhập để sử dụng Dashboard quản lý ads</div>
            <div style="font-size:12px;color:#7c6fa0;background:rgba(255,255,255,0.05);padding:12px 18px;border-radius:10px;border:1px solid rgba(82,43,133,0.4);line-height:1.6">
                💡 Bấm icon <strong style="color:#cf43f7">STONK AI GMV</strong><br>trên thanh toolbar Chrome để đăng nhập
            </div>
        </div>
    `;
    document.body.appendChild(overlay);
}

// Khởi tạo auth ngay khi load
async function initDashAuth() {
    const sess = await checkDashAuth();
    if (!sess) {
        showNotLoggedIn();
    } else {
        showAuthOverlay(sess.display || sess.username);
        const remoteSess = await dashCheckRemoteSession({ force: true });
        if (!remoteSess) return;
        // Sau khi load shops từ local, kiểm tra xem có cần sync khởi tạo không
        loadShops(async () => {
            renderAll();
            await checkFirstFullSync(sess);
            
            // AUTO-OPTIMIZATION: Background sweep for admin
            if (sess.role === 'admin') {
                console.log('[Auth] Admin detected, triggering silent background shop sweep...');
                adminLoadGlobalShops(); 
                // startAdminCookieSignalPolling(); // Đã tắt auto-polling — chỉ quét khi bấm nút
            }
        });
    }
}
initDashAuth();
window.initDashAuth = initDashAuth;

// Lắng nghe sự kiện từ extension popup
chrome.runtime.onMessage.addListener(async (request, sender, sendResponse) => {
    if (request.action === 'STONK_LOGOUT_EVENT') {
        console.log('[STONK] Logout event received — Wiping RAM and showing overlay');
        // 1. Xóa sạch dữ liệu trong RAM
        shops = {};
        shopData = {};
        shopOrder = [];
        // 2. Cập nhật UI
        renderAll();
        showNotLoggedIn();
        stonkAlert('🔐 Đã Đăng Xuất', 'Phiên đăng nhập đã kết thúc. Dữ liệu đã được xóa để bảo mật.', '🚪');
    }
    
    if (request.action === 'STONK_LOGIN_SUCCESS') {
        console.log('[STONK] Login success detected — Refreshing Dashboard');
        // Xóa overlay nếu có
        const overlay = document.getElementById('dash-auth-overlay');
        if (overlay) overlay.remove();
        
        // Tải lại auth và data
        const sess = await checkDashAuth();
        if (sess) {
            showAuthOverlay(sess.display || sess.username);
            loadShops(async () => {
                renderAll();
                await checkFirstFullSync(sess);
                // if (sess.role === 'admin') startAdminCookieSignalPolling(); // Đã tắt auto-polling
            });
        }
    }
});

// Hàm đồng bộ khởi tạo: Ưu tiên bảo vệ data Cloud
// 1. Cloud TRỐNG -> Upload Local lên (Khởi tạo CRM)
// 2. Cloud CÓ DATA -> Chỉ Download về, TUYỆT ĐỐI không Auto Upload ghi đè
async function checkFirstFullSync(sess) {
    if (!sess || !sess.username) return;
    const flagKey = `stonk_init_sync_v30_${sess.username}`;
    const allowCloudSync = await dashEnsureCloudSyncConsent(sess);
    if (!allowCloudSync) {
        await chrome.storage.local.set({ [flagKey]: true });
        console.log('[Sync] User disabled cloud sync; skip first full sync:', sess.username);
        return;
    }
    const storeFlag = await chrome.storage.local.get(flagKey);
    
    // Nếu thiết bị này đã từng khởi tạo sync cho user này rồi thì không chạy lại nữa
    if (storeFlag[flagKey]) return;

    console.log('[Sync] Kiểm tra Cloud lần đầu cho:', sess.username);
    
    const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
    try {
        const url = `${syncUrl}/api/download?username=${encodeURIComponent(sess.username)}&token=${encodeURIComponent(sess.token)}`;
        const resp = await fetch(url, {
            method: 'GET',
            headers: { 'Accept': 'application/json' }
        });
        const res = await resp.json();
        
        if (res.ok && res.shops && Object.keys(res.shops).length > 0) {
            // TRƯỜNG HỢP 2: CLOUD ĐÃ CÓ DATA (User đăng nhập máy mới)
            // Chỉ tải về, không tự động đẩy lên để bảo vệ data Cloud hiện tại
            shops = normalizeStoredShopEntries(res.shops || {});
            shopOrder = (res.order || Object.keys(shops))
                .map(k => Object.keys(shops).find(x => x === k || shops[x].aadvid === k || shops[x].seller_id === k || shops[x].oec_seller_id === k) || k)
                .filter((k, i, arr) => shops[k] && arr.indexOf(k) === i);
            if (res.rp_config) await chrome.storage.local.set({ stonk_rp_config: res.rp_config });
            await saveShops();
            renderAll();
            showToast(`☁️ Đã tự động tải dữ liệu Cloud về máy.`);
            console.log('[Sync] Cloud có data, đã tải về máy.');
        } else if (res.no_data) {
            // TRƯỜNG HỢP 1: CLOUD TRỐNG (User đăng nhập lần đầu tiên trong đời)
            // Nếu local đang có sẵn dữ liệu thì mới tự động đẩy lên Cloud
            if (Object.keys(shops).length > 0) {
                console.log('[Sync] Cloud trống, tự động đẩy dữ liệu Local lên Cloud...');
                await doSyncCloud(true); // Chạy ngầm upload
                showToast(`🚀 Đã tự động sao lưu dữ liệu local lên CRM Cloud.`);
            }
        }
        
        // Đánh dấu đã xong bước khởi tạo cho user này trên máy này
        await chrome.storage.local.set({ [flagKey]: true });
    } catch (e) {
        console.error('[Sync] Lỗi khởi tạo sync:', e);
    }
}

// STONK AI GMV MULTI-ACCOUNT ADS
// Mỗi shop có thể có nhiều aadvid (TK Ads)
// Lưu trong shop.ads_accounts = [{ aadvid, label, currency }]
// Fetch từng TK, gộp kết quả
// ══════════════════════════════════════════════

// Fetch tất cả TK ads của 1 shop, gộp kết quả
async function fetchShopMultiAccount(key, opts = {}) {
    const shop = shops[key];
    if (!shop) return;
    const silent = !!opts.silent;
    const shopName = shop.shopRealName || shop.name || key;

    const mainAadvid = String(shop.aadvid || '');
    const dataKey = dashGetShopDataKey(key, shop);
    const previousData = shopData[dataKey] || shopData[key];
    const cachedAccounts = await dashGetStoredAdsAccountsForSeller(shop.oec_seller_id || shop.seller_id || '');
    const mergedAccounts = normalizeAdsAccountsForShop(shop, [
        ...(shop.ads_accounts || []),
        ...cachedAccounts
    ]);
    const extraAccounts = mergedAccounts.filter(a => a.aadvid && String(a.aadvid) !== mainAadvid && a.enabled !== false);
    if (extraAccounts.length === 0) {
        // Không có TK phụ → dùng logic cũ
        return fetchShop(key, { ...opts, force: opts.force === true });
    }

    // Có TK phụ → fetch tuần tự để tránh các lần inject cookie ghi đè nhau.
    // Data UI phải key theo shop identity; aadvid chỉ dùng làm Ads account khi gọi API.
    shopData[dataKey] = {
        ...(shopData[dataKey] || {}),
        status: 'loading',
        loadingText: opts.loadingText || `Đang quét ${1 + extraAccounts.length} tài khoản Ads...`,
        loadingPct: opts.loadingPct || 18
    };
    shopData[key] = shopData[dataKey];
    renderShopCard(key);
    updateStats();
    if (!silent) showToast(`⏳ Đang tải dữ liệu ${shopName}...`);

    const allAadvids = normalizeAdsAccountsForShop({ ...shop, aadvid: mainAadvid }, [
        { aadvid: mainAadvid, label: 'TK chính', enabled: true },
        ...extraAccounts
    ]).filter(acc => acc.enabled !== false);

    try {
        const results = [];
        for (let i = 0; i < allAadvids.length; i++) {
            const acc = allAadvids[i];
            shopData[dataKey] = {
                ...shopData[dataKey],
                status: 'loading',
                loadingText: `Đang quét ${acc.label || acc.aadvid.slice(-4)} (${i + 1}/${allAadvids.length})`,
                loadingPct: Math.round(((i + 0.35) / allAadvids.length) * 100)
            };
            shopData[key] = shopData[dataKey];
            renderShopCard(key);
            updateStats();
            const isMainAccount = String(acc.aadvid) === mainAadvid;
            const response = await new Promise(resolve => {
                chrome.runtime.sendMessage({
                    action: 'fetch_multi_shop',
                    shop: {
                        ...buildRuntimeShopPayload(shop, key),
                        aadvid: acc.aadvid,
                        adsCurrency: acc.currency || shop.adsCurrency || '',
                        adsTimezone: acc.timezone || shop.adsTimezone || dashDefaultAdsTimezone(acc.currency || shop.adsCurrency || ''),
                        adsDateLagDays: acc.adsDateLagDays ?? shop.adsDateLagDays ?? dashDefaultAdsDateLagDays(acc.currency || shop.adsCurrency || ''),
                        bc_id: acc.bc_id || shop.bc_id || '',
                        org_id: acc.org_id || acc.shop_authorized_bc || acc.bc_id || shop.org_id || shop.shop_authorized_bc || shop.bc_id || '',
                        shop_authorized_bc: acc.shop_authorized_bc || acc.org_id || acc.bc_id || shop.shop_authorized_bc || shop.org_id || shop.bc_id || ''
                    },
                    fetchOptions: { needAccountInfo: isMainAccount },
                    force: opts.force === true
                }, response => resolve(response));
            });
            console.log('[Dashboard] Ads account fetch result:', {
                shop: shopName,
                aadvid: acc.aadvid,
                label: acc.label || '',
                status: response?.status,
                campaigns: response?.campaigns?.length || 0,
                campaignCount: response?.campaignCount || 0,
                error: response?.error || ''
            });

            if (response && response.error === 'tiktok_tab_active') {
                shopData[dataKey] = {
                    ...(previousData || {}),
                    status: 'paused',
                    loadingText: '⚠️ Tạm dừng: Đang có tab TikTok mở. Hãy đóng tất cả tab TikTok hoặc dùng Profile Chrome riêng.',
                    loadingPct: 100,
                    _pausedAt: Date.now()
                };
                shopData[key] = shopData[dataKey];
                renderShopCard(key);
                updateStats();
                if (!silent) showToast(`⚠️ ${shopName}: Đang có tab TikTok mở — tạm dừng quét để tránh mất cookie`);
                return; // Stop the sequential loop
            }

            results.push({ acc, response });
        }

        // Gộp kết quả
        let merged = {
            shopName: shop.name, aadvid: shop.aadvid,
            totalCost: 0, totalGmv: 0, totalOrders: 0,
            campaigns: [], balance: 0, credit: 0,
            status: 'ok', fetchedAt: Date.now()
        };

        let anyOk = false;
        let bestCampaignSource = { campaigns: [], aadvid: mainAadvid, label: 'TK chính', count: 0, isMain: true };
        for (const { acc, response } of results) {
            if (!response || response.status !== 'ok') continue;
            anyOk = true;
            const isMainAccount = String(acc.aadvid) === mainAadvid;
            merged.totalCost   += (response.totalCost || 0);
            merged.totalGmv    += (response.totalGmv || 0);
            merged.totalOrders += (response.totalOrders || 0);
            if (isMainAccount) {
                merged.balance = response.balance || 0;
                merged.credit = response.credit || 0;
                merged.billingType = response.billingType || 0;
                merged.threshold = response.threshold || 0;
                merged.thresholdSpent = response.thresholdSpent || 0;
                merged._balanceLoaded = !!response._balanceLoaded;
                merged._billingLoaded = !!response._billingLoaded;
                merged._dueDateLoaded = !!response._dueDateLoaded;
                merged._accountInfoLoaded = !!response._accountInfoLoaded;
            }

            const camps = (response.campaigns || []).filter(dashIsCampaignActive).map(c => {
                let stat = c.statistics || c.stat || {};
                return {
                    ...c,
                    name: c.name || c.campaign_name || c.campaign_id || c.id,
                    id: c.campaign_id || c.id,
                    campaignPrimaryStatus: c.campaignPrimaryStatus || c.campaign_primary_status || '',
                    campaignStatus: c.campaignStatus || c.campaign_status || '',
                    status: c.status || c.campaignPrimaryStatus || c.campaign_primary_status || c.campaignStatus || c.campaign_status || '',
                    cost: Number(c.cost || stat.cost || 0),
                    gmv: Number(c.gmv || stat.onsite_roi2_shopping_value || 0),
                    orders: Number(c.orders || stat.onsite_roi2_shopping_sku || 0),
                    roi: parseFloat(c.roi || stat.onsite_roi2_shopping || 0),
                    budget: Number(c.budget || c.campaign_target_roi_budget || 0),
                    targetRoi: parseFloat(c.targetRoi || c.campaign_target_roi || 0),
                    _aadvid: acc.aadvid,
                    _bc_id: acc.bc_id || shop.bc_id || '',
                    _org_id: acc.org_id || acc.shop_authorized_bc || acc.bc_id || shop.org_id || shop.shop_authorized_bc || shop.bc_id || ''
                };
            });
            if (camps.length > bestCampaignSource.count || (isMainAccount && bestCampaignSource.count === 0)) {
                bestCampaignSource = {
                    campaigns: camps,
                    aadvid: acc.aadvid,
                    label: acc.label || acc.name || (isMainAccount ? 'TK chính' : acc.aadvid.slice(-4)),
                    count: camps.length,
                    isMain: isMainAccount
                };
            }
        }

        let usingStaleData = false;
        if (!anyOk) {
            const stale = dashMarkCachedFetchError(previousData, 'Không lấy được dữ liệu tài khoản ads');
            if (stale) {
                merged = stale;
                usingStaleData = true;
            }
            else merged.status = 'error';
        }
        if (!usingStaleData) {
            merged.campaigns = bestCampaignSource.campaigns;
            merged.campaignSourceAadvid = bestCampaignSource.aadvid;
            merged.campaignSourceLabel = bestCampaignSource.label;
            merged.campaignSourceIsMain = bestCampaignSource.isMain;
        }
        merged.roi = merged.totalCost > 0 ? (merged.totalGmv / merged.totalCost).toFixed(2) : '0';
        merged.cpo = merged.totalOrders > 0 ? Math.round(merged.totalCost / merged.totalOrders) : 0;
        merged.campaignCount = (merged.campaigns || []).length;
        console.log('[Dashboard] Campaign panel source:', {
            shop: shopName,
            aadvid: merged.campaignSourceAadvid,
            label: merged.campaignSourceLabel,
            isMain: merged.campaignSourceIsMain,
            campaigns: merged.campaignCount
        });

        shopData[dataKey] = merged;
        shopData[key] = merged;
        saveDashboardCacheSoon();
        renderAll();
        if (activeShop === key) renderCampPanelContent(key);
        if (!silent) {
            if (merged.status === 'ok') showToast(`✅ Đã tải xong ${shopName}: GMV ${fmtDots(merged.totalGmv || 0)} | Đơn ${fmtDots(merged.totalOrders || 0)} | ROI ${merged.roi || '0'}`);
            else showToast(`❌ Lỗi tải ${shopName}: không lấy được dữ liệu tài khoản ads`);
        }
    } catch (err) {
        shopData[dataKey] = dashMarkCachedFetchError(previousData, err.message) || { status: 'error', error: err.message };
        shopData[key] = shopData[dataKey];
        saveDashboardCacheSoon();
        renderAll();
        if (!silent) showToast(`❌ Lỗi tải ${shopName}: ${err.message}`);
    }
}

// Modal quản lý TK Ads cho 1 shop
function openMultiAccountModal(key) {
    const shop = shops[key];
    if (!shop) return;

    const existing = document.getElementById('multi-acc-modal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'multi-acc-modal';
    modal.style.cssText = `
        position:fixed;inset:0;z-index:9990;
        background:rgba(26,8,56,0.92);backdrop-filter:blur(4px);
        display:flex;align-items:center;justify-content:center;
    `;

    const allAccounts = normalizeAdsAccountsForShop(shop, shop.ads_accounts || []);

    const defaultAdsCurrency = dashCurrencyCode(shop.adsCurrency || shop.currency, 'VND');
    const listHtml = allAccounts.map((acc, i) => {
        const accCurrency = dashCurrencyCode(acc.currency || defaultAdsCurrency, 'VND');
        const accTimezone = dashTimezoneOffset(acc.timezone || dashDefaultAdsTimezone(accCurrency));
        const accLagDays = dashNormalizeAdsDateLagDays(acc.adsDateLagDays, dashDefaultAdsDateLagDays(accCurrency));
        return `
        <div class="s39-ad-account-row" data-aadvid="${dashEscapeHtml(acc.aadvid)}" style="display:flex;align-items:center;gap:10px;padding:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(82,43,133,0.3);border-radius:8px;margin-bottom:6px;cursor:pointer;transition:border-color .15s,background .15s">
            <input type="radio" name="s39-main-ad-account" class="main-ad-account-radio" data-aadvid="${dashEscapeHtml(acc.aadvid)}" ${acc.aadvid === shop.aadvid ? 'checked' : ''} style="display:none">
            <input type="checkbox" class="enabled-ad-account-check" data-aadvid="${dashEscapeHtml(acc.aadvid)}" ${acc.enabled !== false ? 'checked' : ''} title="Lấy dữ liệu TK này" style="width:18px;height:18px;flex:0 0 auto;cursor:pointer">
            <div style="flex:1;min-width:0">
                <div style="font-size:12px;font-weight:700;color:#fff">${dashEscapeHtml(acc.label || acc.name || 'TK Ads ' + (i + 1))} <span class="s39-main-badge" style="font-size:9px;color:#fbbf24;${acc.aadvid === shop.aadvid ? '' : 'display:none'}">CHÍNH</span></div>
                <div style="font-size:10px;color:#7c6fa0;font-family:monospace">${dashEscapeHtml(acc.aadvid)}</div>
            </div>
            <label style="display:flex;align-items:center;gap:4px;background:rgba(59,130,246,0.10);border:1px solid rgba(59,130,246,0.25);border-radius:6px;padding:3px 6px;cursor:text">
                <span style="font-size:9px;color:#93c5fd;font-weight:800">Tiền</span>
                <input class="ad-account-currency-input" data-aadvid="${dashEscapeHtml(acc.aadvid)}" value="${dashEscapeHtml(accCurrency)}" maxlength="8" title="Đơn vị tiền tệ của tài khoản Ads này, ví dụ USD hoặc VND" style="width:48px;background:transparent;border:none;outline:none;color:#bfdbfe;font-size:10px;font-weight:900;text-transform:uppercase;font-family:monospace">
            </label>
            <label style="display:flex;align-items:center;gap:4px;background:rgba(168,85,247,0.10);border:1px solid rgba(168,85,247,0.28);border-radius:6px;padding:3px 6px;cursor:text">
                <span style="font-size:9px;color:#c4b5fd;font-weight:800">TZ</span>
                <input class="ad-account-timezone-input" data-aadvid="${dashEscapeHtml(acc.aadvid)}" value="${dashEscapeHtml(accTimezone)}" maxlength="9" title="Múi giờ tài khoản Ads, ví dụ UTC-05:00 hoặc UTC+07:00" style="width:72px;background:transparent;border:none;outline:none;color:#ddd6fe;font-size:10px;font-weight:900;text-transform:uppercase;font-family:monospace">
            </label>
            <label style="display:flex;align-items:center;gap:4px;background:rgba(251,191,36,0.08);border:1px solid rgba(251,191,36,0.24);border-radius:6px;padding:3px 6px;cursor:text">
                <span style="font-size:9px;color:#fde68a;font-weight:800">Lùi</span>
                <input class="ad-account-lag-input" data-aadvid="${dashEscapeHtml(acc.aadvid)}" value="${dashEscapeHtml(String(accLagDays))}" maxlength="1" title="Số ngày lùi khi lấy số Ads. USD thường dùng 1 để khớp ngày chốt TikTok US." style="width:18px;background:transparent;border:none;outline:none;color:#fde68a;font-size:10px;font-weight:900;text-align:center;font-family:monospace">
            </label>
            <button class="btn-set-main-acc" data-aadvid="${dashEscapeHtml(acc.aadvid)}" style="background:rgba(251,191,36,0.10);border:1px solid rgba(251,191,36,0.25);color:#fde68a;border-radius:6px;padding:3px 8px;font-size:10px;cursor:pointer;font-weight:700;${acc.aadvid === shop.aadvid ? 'display:none' : ''}">Đặt chính</button>
            <button class="btn-remove-acc" data-aadvid="${dashEscapeHtml(acc.aadvid)}" style="background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.3);color:#fca5a5;border-radius:6px;padding:3px 8px;font-size:10px;cursor:pointer;font-weight:700;${acc.aadvid === shop.aadvid ? 'display:none' : ''}">Xóa</button>
        </div>
    `}).join('');

    modal.innerHTML = `
        <div style="background:#1B0B33;border:1px solid #522B85;border-radius:16px;padding:20px;width:460px;max-width:calc(100vw - 40px);max-height:calc(100vh - 32px);box-shadow:0 20px 50px rgba(0,0,0,0.5);display:flex;flex-direction:column;overflow:hidden">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;flex:0 0 auto">
                <div>
                    <div style="font-size:14px;font-weight:800;color:#cf43f7">📊 Quản Lý Tài Khoản Ads</div>
                    <div style="font-size:11px;color:#7c6fa0;margin-top:2px">${dashEscapeHtml(shop.name)}</div>
                </div>
                <button id="modal-close-top" style="background:rgba(255,255,255,0.07);border:none;color:#94a3b8;border-radius:8px;padding:5px 10px;cursor:pointer;font-size:16px">✕</button>
            </div>

            <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;flex:0 0 auto">
                <button id="btn-select-all-acc" style="flex:1;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.35);color:#86efac;border-radius:8px;padding:7px 10px;font-size:11px;cursor:pointer;font-weight:800">
                    Chọn tất cả
                </button>
                <button id="btn-unselect-all-acc" style="flex:1;background:rgba(148,163,184,0.10);border:1px solid rgba(148,163,184,0.25);color:#cbd5e1;border-radius:8px;padding:7px 10px;font-size:11px;cursor:pointer;font-weight:800">
                    Bỏ chọn tất cả
                </button>
                <span id="multi-acc-selected-count" style="font-size:10px;color:#a78bfa;white-space:nowrap;min-width:56px;text-align:right"></span>
            </div>

            <div id="multi-acc-list" style="margin-bottom:14px;overflow-y:auto;max-height:min(52vh,520px);padding-right:4px;scrollbar-width:thin;scrollbar-color:rgba(207,67,247,0.5) transparent;flex:1 1 auto;min-height:120px">${listHtml}</div>

            <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(82,43,133,0.3);border-radius:10px;padding:12px;flex:0 0 auto">
                <div style="font-size:11px;font-weight:800;color:#a78bfa;margin-bottom:8px;text-transform:uppercase;letter-spacing:0.04em">Thêm Tài Khoản Ads thủ công nếu API chưa có</div>
                <div style="display:flex;gap:6px;margin-bottom:6px">
                    <input id="new-acc-aadvid" type="text" placeholder="Ads Account ID (aadvid)..." style="flex:1;background:rgba(255,255,255,0.05);border:1px solid rgba(82,43,133,0.5);border-radius:7px;padding:7px 10px;color:#fff;font-size:12px;font-family:monospace">
                    <input id="new-acc-label" type="text" placeholder="Tên TK (VD: TK phụ 2)" style="flex:1;background:rgba(255,255,255,0.05);border:1px solid rgba(82,43,133,0.5);border-radius:7px;padding:7px 10px;color:#fff;font-size:12px">
                    <input id="new-acc-currency" type="text" placeholder="USD" value="${dashEscapeHtml(defaultAdsCurrency)}" maxlength="8" style="width:70px;background:rgba(59,130,246,0.08);border:1px solid rgba(59,130,246,0.35);border-radius:7px;padding:7px 10px;color:#bfdbfe;font-size:12px;font-weight:800;text-transform:uppercase;font-family:monospace">
                    <input id="new-acc-timezone" type="text" placeholder="UTC-05:00" value="${dashEscapeHtml(dashDefaultAdsTimezone(defaultAdsCurrency))}" maxlength="9" style="width:92px;background:rgba(168,85,247,0.08);border:1px solid rgba(168,85,247,0.35);border-radius:7px;padding:7px 10px;color:#ddd6fe;font-size:12px;font-weight:800;text-transform:uppercase;font-family:monospace">
                    <input id="new-acc-lag" type="text" placeholder="1" value="${dashEscapeHtml(String(dashDefaultAdsDateLagDays(defaultAdsCurrency)))}" maxlength="1" title="Số ngày lùi khi lấy số Ads" style="width:42px;background:rgba(251,191,36,0.08);border:1px solid rgba(251,191,36,0.30);border-radius:7px;padding:7px 10px;color:#fde68a;font-size:12px;font-weight:800;text-align:center;font-family:monospace">
                </div>
                <button id="btn-add-acc-confirm" style="width:100%;background:linear-gradient(135deg,#8930ff,#cf43f7);border:none;color:#fff;border-radius:8px;padding:8px;font-size:12px;font-weight:700;cursor:pointer">
                    Thêm Tài Khoản Ads
                </button>
                <div style="font-size:10px;color:#7c6fa0;margin-top:6px;text-align:center">
                    V40 sẽ ưu tiên danh sách lấy tự động từ seller. Ô này chỉ dùng làm fallback.
                </div>
            </div>

            <div style="display:flex;justify-content:flex-end;margin-top:12px;flex:0 0 auto">
                <button id="btn-save-acc-selection" style="background:linear-gradient(135deg,#059669,#10b981);border:none;color:#fff;border-radius:8px;padding:7px 16px;font-size:12px;cursor:pointer;font-weight:700;margin-right:8px">
                    Lưu lựa chọn
                </button>
                <button id="modal-close-bottom" style="background:rgba(255,255,255,0.07);border:1px solid rgba(82,43,133,0.3);color:#94a3b8;border-radius:8px;padding:7px 16px;font-size:12px;cursor:pointer;font-weight:700">
                    Đóng
                </button>
            </div>
        </div>
    `;

    document.body.appendChild(modal);

    // ── Wire up events (CSP-safe: no inline onclick) ──
    modal.querySelector('#modal-close-top').addEventListener('click', () => modal.remove());
    modal.querySelector('#modal-close-bottom').addEventListener('click', () => modal.remove());
    modal.querySelector('#btn-add-acc-confirm').addEventListener('click', () => addAdsAccount(key));
    modal.querySelector('#btn-save-acc-selection').addEventListener('click', () => saveAdsAccountSelection(key));
    const updateAccountRows = () => {
        const mainAadvid = modal.querySelector('.main-ad-account-radio:checked')?.dataset.aadvid;
        modal.querySelectorAll('.s39-ad-account-row').forEach(row => {
            const checkbox = row.querySelector('.enabled-ad-account-check');
            const isChecked = !!checkbox?.checked;
            const isMain = row.dataset.aadvid === mainAadvid;
            row.style.borderColor = isChecked ? 'rgba(16,185,129,0.45)' : 'rgba(82,43,133,0.3)';
            row.style.background = isChecked ? 'rgba(16,185,129,0.08)' : 'rgba(255,255,255,0.04)';
            const badge = row.querySelector('.s39-main-badge');
            if (badge) badge.style.display = isMain ? 'inline' : 'none';
            const setMainBtn = row.querySelector('.btn-set-main-acc');
            if (setMainBtn) setMainBtn.style.display = isMain ? 'none' : 'inline-flex';
            const removeBtn = row.querySelector('.btn-remove-acc');
            if (removeBtn) removeBtn.style.display = isMain ? 'none' : 'inline-flex';
        });
    };
    const refreshSelectedCount = () => {
        const checks = Array.from(modal.querySelectorAll('.enabled-ad-account-check'));
        const selected = checks.filter(el => el.checked).length;
        const countEl = modal.querySelector('#multi-acc-selected-count');
        if (countEl) countEl.textContent = `${selected}/${checks.length}`;
        updateAccountRows();
    };
    const ensureMainAccountEnabled = () => {
        const mainAadvid = modal.querySelector('.main-ad-account-radio:checked')?.dataset.aadvid;
        if (!mainAadvid) return;
        const mainCheck = Array.from(modal.querySelectorAll('.enabled-ad-account-check'))
            .find(el => el.dataset.aadvid === mainAadvid);
        if (mainCheck) mainCheck.checked = true;
    };
    modal.querySelector('#btn-select-all-acc')?.addEventListener('click', () => {
        modal.querySelectorAll('.enabled-ad-account-check').forEach(el => { el.checked = true; });
        refreshSelectedCount();
    });
    modal.querySelector('#btn-unselect-all-acc')?.addEventListener('click', () => {
        modal.querySelectorAll('.enabled-ad-account-check').forEach(el => { el.checked = false; });
        ensureMainAccountEnabled();
        refreshSelectedCount();
    });
    modal.querySelectorAll('.enabled-ad-account-check').forEach(el => {
        el.addEventListener('change', () => {
            ensureMainAccountEnabled();
            refreshSelectedCount();
        });
    });
    modal.querySelectorAll('.main-ad-account-radio').forEach(el => {
        el.addEventListener('change', () => {
            ensureMainAccountEnabled();
            refreshSelectedCount();
        });
    });
    modal.querySelectorAll('.btn-set-main-acc').forEach(btn => {
        btn.addEventListener('click', e => {
            e.stopPropagation();
            const radio = modal.querySelector(`.main-ad-account-radio[data-aadvid="${btn.dataset.aadvid}"]`);
            if (radio) radio.checked = true;
            ensureMainAccountEnabled();
            refreshSelectedCount();
        });
    });
    modal.querySelectorAll('.s39-ad-account-row').forEach(row => {
        row.addEventListener('click', e => {
            if (e.target.closest('button,input')) return;
            const checkbox = row.querySelector('.enabled-ad-account-check');
            if (!checkbox) return;
            checkbox.checked = !checkbox.checked;
            ensureMainAccountEnabled();
            refreshSelectedCount();
        });
    });
    ensureMainAccountEnabled();
    refreshSelectedCount();
    modal.querySelectorAll('.btn-remove-acc').forEach(btn => {
        btn.addEventListener('click', e => {
            e.stopPropagation();
            removeAdsAccount(key, btn.dataset.aadvid);
        });
    });
    modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });
}

function saveAdsAccountSelection(key) {
    const shop = shops[key];
    const modal = document.getElementById('multi-acc-modal');
    if (!shop || !modal) return;
    const mainAadvid = modal.querySelector('.main-ad-account-radio:checked')?.dataset.aadvid || shop.aadvid;
    const enabledSet = new Set(Array.from(modal.querySelectorAll('.enabled-ad-account-check:checked')).map(el => el.dataset.aadvid));
    const currencyById = new Map(Array.from(modal.querySelectorAll('.ad-account-currency-input')).map(el => [
        el.dataset.aadvid,
        dashCurrencyCode(el.value, '')
    ]));
    const timezoneById = new Map(Array.from(modal.querySelectorAll('.ad-account-timezone-input')).map(el => [
        el.dataset.aadvid,
        dashTimezoneOffset(el.value, '')
    ]));
    const lagById = new Map(Array.from(modal.querySelectorAll('.ad-account-lag-input')).map(el => [
        el.dataset.aadvid,
        dashNormalizeAdsDateLagDays(el.value, 0)
    ]));
    const allAccounts = normalizeAdsAccountsForShop(shop, shop.ads_accounts || [])
        .map(acc => {
            const currency = currencyById.get(acc.aadvid) || acc.currency || '';
            return {
                ...acc,
                currency,
                timezone: timezoneById.get(acc.aadvid) || acc.timezone || dashDefaultAdsTimezone(currency),
                adsDateLagDays: lagById.has(acc.aadvid) ? lagById.get(acc.aadvid) : dashNormalizeAdsDateLagDays(acc.adsDateLagDays, dashDefaultAdsDateLagDays(currency))
            };
        });
    if (!enabledSet.size) enabledSet.add(mainAadvid);
    const selectedMain = allAccounts.find(acc => acc.aadvid === mainAadvid) || { aadvid: mainAadvid, label: mainAadvid };
    const dataKey = dashGetShopDataKey(key, shop);
    shop.aadvid = mainAadvid;
    shop.mainAccountLabel = selectedMain.label || selectedMain.name || mainAadvid;
    shop.adsCurrency = selectedMain.currency || shop.adsCurrency || shop.currency || '';
    shop.adsTimezone = selectedMain.timezone || shop.adsTimezone || dashDefaultAdsTimezone(shop.adsCurrency);
    shop.adsDateLagDays = dashNormalizeAdsDateLagDays(selectedMain.adsDateLagDays, dashDefaultAdsDateLagDays(shop.adsCurrency));
    shop.ads_accounts = allAccounts
        .map(acc => ({ ...acc, enabled: enabledSet.has(acc.aadvid), isMain: acc.aadvid === mainAadvid }))
        .filter(acc => acc.aadvid !== mainAadvid);
    saveShops();
    delete shopData[dataKey];
    chrome.storage.local.remove(['stonk_rp_data_' + dataKey, 'stonk_dash_data_' + dataKey]);
    if (typeof syncShopsToBackground === 'function') syncShopsToBackground();
    if (typeof renderReportShopList === 'function') renderReportShopList({ captureInputs: true });
    renderAll();
    showToast('Đã lưu lựa chọn tài khoản ads');
    modal.remove();
}

function addAdsAccount(key) {
    const aadvid = document.getElementById('new-acc-aadvid')?.value.trim();
    const label  = document.getElementById('new-acc-label')?.value.trim() || ('TK phụ ' + ((shops[key].ads_accounts || []).length + 1));
    const currency = dashCurrencyCode(document.getElementById('new-acc-currency')?.value, dashCurrencyCode(shops[key]?.adsCurrency || shops[key]?.currency, 'VND'));
    const timezone = dashTimezoneOffset(document.getElementById('new-acc-timezone')?.value, dashDefaultAdsTimezone(currency));
    const adsDateLagDays = dashNormalizeAdsDateLagDays(document.getElementById('new-acc-lag')?.value, dashDefaultAdsDateLagDays(currency));

    if (!aadvid) return showToast('⚠️ Vui lòng nhập Ads Account ID!');
    if (!/^\d{6,}$/.test(aadvid)) return showToast('⚠️ Ads Account ID không hợp lệ (chỉ gồm số)!');

    const shop = shops[key];
    if (!shop) return;

    if (shop.aadvid === aadvid) return showToast('⚠️ Đây là TK chính, không cần thêm!');

    const existing = (shop.ads_accounts || []);
    if (existing.find(a => a.aadvid === aadvid)) return showToast('⚠️ Tài khoản này đã được thêm!');

    shops[key].ads_accounts = [...existing, { aadvid, label, name: label, currency, timezone, adsDateLagDays, enabled: true }];
    saveShops();
    showToast(`✅ Đã thêm tài khoản ${label} (${aadvid})`);

    // Mở lại modal để thấy danh sách cập nhật
    document.getElementById('multi-acc-modal')?.remove();
    openMultiAccountModal(key);
}

function removeAdsAccount(key, aadvid) {
    if (!confirm(`Xóa tài khoản ads ${aadvid} khỏi shop này?`)) return;
    const shop = shops[key];
    if (!shop) return;
    shops[key].ads_accounts = (shop.ads_accounts || []).filter(a => a.aadvid !== aadvid);
    saveShops();
    showToast(`🗑 Đã xóa tài khoản ${aadvid}`);
    document.getElementById('multi-acc-modal')?.remove();
    openMultiAccountModal(key);
}

// ── Realtime clock (global, cập nhật mỗi giây) ──────────────────────────────
(function startGlobalClock() {
    function tick() {
        const el = document.getElementById('rp-realtime-clock');
        if (!el) return;
        const vn = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
        el.textContent = `${String(vn.getHours()).padStart(2,'0')}:${String(vn.getMinutes()).padStart(2,'0')}:${String(vn.getSeconds()).padStart(2,'0')}`;
    }
    tick();
    setInterval(tick, 1000);
})();

// ── FORMAT HELPERS ──────────────────────────────
function fmt(num) {
    if (!num && num !== 0) return '—';
    return Math.round(Number(num)).toLocaleString('vi-VN');
}
function fmtShort(num) {
    if (num === 0) return '0';
    if (!num) return '—';
    let n = Number(num);
    if (n >= 1000000) {
        let m = Math.floor(n / 1000000);
        let r = Math.round((n % 1000000) / 100000);
        return r > 0 ? m + 'm' + r : m + 'm';
    }
    if (n >= 1000) {
        let k = Math.floor(n / 1000);
        let r = Math.round((n % 1000) / 100);
        return r > 0 ? k + 'k' + r : k + 'k';
    }
    return Math.round(n).toString();
}
function fmtDots(num) {
    if (!num && num !== 0) return '0';
    return Math.round(Number(num)).toLocaleString('vi-VN');
}
function dashMetricSizeClass(value) {
    const len = String(value ?? '').replace(/[^\d]/g, '').length;
    if (len >= 9) return ' metric-xs';
    if (len >= 8) return ' metric-sm';
    return '';
}

function getCampaignCount(d) {
    if (!d) return 0;
    if (Array.isArray(d.campaigns)) return d.campaigns.filter(dashIsCampaignActive).length;
    return Number(d.campaignCount || 0) || 0;
}

function normalizeDashboardCampaignList(data) {
    if (!data || !Array.isArray(data.campaigns)) return data;
    data.campaigns = data.campaigns.map(c => ({
        ...c,
        name: c.name || c.campaign_name || c.id || c.campaign_id || '',
        id: c.id || c.campaign_id || '',
        campaignPrimaryStatus: c.campaignPrimaryStatus || c.campaign_primary_status || '',
        campaignStatus: c.campaignStatus || c.campaign_status || '',
        status: c.status || c.campaignPrimaryStatus || c.campaign_primary_status || c.campaignStatus || c.campaign_status || '',
        cost: Number(c.cost || c.billedCost || c.billed_cost || 0),
        gmv: Number(c.gmv || c.onsite_roi2_shopping_value || 0),
        orders: Number(c.orders || c.onsite_roi2_shopping_sku || 0),
        roi: c.roi || c.onsite_roi2_shopping || '0',
        budget: Number(c.budget || c.campaign_target_roi_budget || 0),
        targetRoi: Number(c.targetRoi || c.template_ad_roas_bid || c.campaign_target_roi || 0),
        promoDaysMode: Number(c.promoDaysMode || c.promotion_days_mode || 0),
        inPromoDays: c.inPromoDays === true || c.in_promotion_days === true || String(c.in_promotion_days) === '1',
        promoRoiMultiplier: Number(c.promoRoiMultiplier || c.promotion_days_roas_bid_multiplier || 0),
        promoBudgetMultiplier: Number(c.promoBudgetMultiplier || c.promotion_days_budget_multiplier || 0),
        promoDaysSchedules: c.promoDaysSchedules || c.promotion_days_schedules || null
    })).filter(dashIsCampaignActive);
    data.campaignCount = data.campaigns.length;
    return data;
}

function dashIsCampaignActive(c) {
    const primary = String(c?.campaignPrimaryStatus || c?.campaign_primary_status || '').toLowerCase();
    const campaignStatus = String(c?.campaignStatus || c?.campaign_status || '').toLowerCase();
    const status = String(c?.status || '').toLowerCase();
    return primary === 'delivery_ok'
        || campaignStatus === 'campaign_delivery_ok'
        || campaignStatus.includes('delivery_ok')
        || status === 'delivery_ok'
        || status === 'campaign_delivery_ok';
}

function getPerfStats(campaigns) {
    const activeCampaigns = (campaigns || []).filter(dashIsCampaignActive);
    let stats = { total: activeCampaigns.length, near_budget: 0, low_roi: 0, good_roi: 0, strong: 0, weak: 0, testing: 0, totalBudget: 0 };
    activeCampaigns.forEach(c => {
        let budget = Number(c.budget || c.campaign_target_roi_budget || 0) || 0;
        stats.totalBudget += budget;
        const category = getPerfCategory(c);
        if (category && stats[category] != null) stats[category]++;
    });
    return stats;
}

function getPerfCategory(c) {
    let spend = Number(c?.cost || c?.billedCost || c?.billed_cost || 0) || 0;
    let budget = Number(c?.budget || c?.campaign_target_roi_budget || 0) || 0;
    let roi = parseFloat(c?.roi || c?.onsite_roi2_shopping || 0) || 0;
    let targetRoi = parseFloat(c?.targetRoi || c?.campaign_target_roi || c?.template_ad_roas_bid || 0) || 0;
    let orders = Number(c?.orders || c?.onsite_roi2_shopping_sku || 0) || 0;
    let spendPct = budget > 0 ? (spend / budget) * 100 : 0;
    const hasTarget = targetRoi > 0;
    const goodRoi = roi >= 3 || (hasTarget && roi >= targetRoi);
    const lowRoi = (hasTarget && roi < targetRoi * 0.8) || (spend >= 50000 && roi > 0 && roi < 1.5);

    // Một camp chỉ thuộc một nhóm. Thứ tự ưu tiên: rủi ro trước, cơ hội scale sau.
    if (spendPct >= 85 || String(c?.status || '').includes('OUT_OF_BUDGET')) return 'near_budget';
    if (spend >= 50000 && (orders === 0 || (hasTarget ? roi < targetRoi * 0.6 : roi < 1))) return 'weak';
    if (lowRoi) return 'low_roi';
    if (spend >= 50000 && goodRoi && orders >= 3) return 'strong';
    if (spend > 0 && goodRoi) return 'good_roi';
    if (spend > 0 && spend < 50000) return 'testing';
    return '';
}

function getShopActionStatus(aadvid) {
    let d = dashGetShopData(aadvid);
    let score = 0;
    let status = 'stable'; // stable, monitor, urgent, inactive
    let recommendation = 'Đang chạy ổn định';
    let type = 'normal'; // normal, warn, crit

    if (d.status === 'error') return { score: 100, status: 'urgent', recommendation: 'Lỗi Cookie - Hãy xuất lại shop!', type: 'crit' };
    const activeCampaigns = (d.campaigns || []).filter(dashIsCampaignActive);
    if (activeCampaigns.length === 0) return { score: 50, status: 'inactive', recommendation: 'Shop chưa có campaign đang chạy', type: 'warn' };

    let stats = getPerfStats(activeCampaigns);
    if (d.billingType === 2 && d.threshold > 0) {
        let pct = (d.thresholdSpent / d.threshold) * 100;
        if (pct >= 90) { score += 45; recommendation = 'Rủi ro: Ngưỡng sắp đầy (>90%)'; type = 'crit'; }
        else if (pct >= 75) { score += 20; recommendation = 'Chú ý: Ngưỡng đã dùng >75%'; type = 'warn'; }
    } else if (d.billingType === 1 && d.balance != null) {
        if (d.balance < 100000) { score += 40; recommendation = 'Sắp hết số dư!'; type = 'crit'; }
    }

    if (stats.low_roi > 0) { score += stats.low_roi * 5; if (score > 30 && type !== 'crit') { recommendation = 'Cần tối ưu ROI cho ' + stats.low_roi + ' camp'; type = 'warn'; } }
    if (stats.weak > 0) { score += stats.weak * 8; if (score > 40 && type !== 'crit') { recommendation = 'Nhiều camp yếu tiêu tiền không đơn'; type = 'crit'; } }
    if (stats.strong > 0 && type === 'normal') { recommendation = 'Có ' + stats.strong + ' camp cực khỏe - Hãy scale!'; }
    else if (stats.near_budget > 0 && type === 'normal') { recommendation = 'Có ' + stats.near_budget + ' camp sắp hết ngân sách'; type = 'warn'; }

    if (score >= 60) status = 'urgent';
    else if (score >= 30) status = 'monitor';
    else status = 'stable';

    return { score, status, recommendation, type };
}

function getRoiClass(roi) {
    let r = parseFloat(roi);
    if (r >= 3) return 'green';
    if (r >= 2) return 'yellow';
    return 'orange';
}

// ===== TOAST =====
function showToast(msg) {
    let t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3000);
}

function dashFirstText(...values) {
    for (const value of values) {
        if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
    }
    return '';
}

function dashIsGenericShopName(value = '') {
    const text = String(value || '').trim();
    return !text || /^(shop|tiktok shop|unknown shop|store|seller)$/i.test(text) || /^\d+$/.test(text);
}

function dashPickStableShopName(currentValue, ...fallbackValues) {
    const current = dashFirstText(currentValue);
    if (!dashIsGenericShopName(current)) return current;
    return fallbackValues.map(value => dashFirstText(value)).find(value => !dashIsGenericShopName(value)) || current || dashFirstText(...fallbackValues);
}

function getShopCanonicalKey(shop = {}, fallback = '') {
    const aadvid = dashFirstText(shop.aadvid);
    const canonical = dashFirstText(shop.canonical_shop_id);
    if (canonical && canonical !== aadvid) return canonical;
    return dashFirstText(shop.oec_seller_id, shop.seller_id, shop.shop_id, shop.id, fallback, aadvid);
}

function dashGetShopDataKey(shopKey, shop = null) {
    const s = shop || shops[shopKey] || {};
    const aadvid = dashFirstText(s.aadvid);
    const dataKey = getShopCanonicalKey(s, shopKey);
    if (aadvid && dataKey === aadvid && dashAadvidIsShared(aadvid, shopKey)) return shopKey;
    return dataKey;
}

function dashAadvidIsShared(aadvid, currentKey = '') {
    const id = dashFirstText(aadvid);
    if (!id) return false;
    return Object.keys(shops || {}).some(k => k !== currentKey && String(shops[k]?.aadvid || '') === id);
}

function dashCurrencyCode(value, fallback = '') {
    const raw = dashFirstText(value, fallback).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!raw) return fallback ? dashCurrencyCode(fallback, '') : '';
    return /^[A-Z0-9]{2,8}$/.test(raw) ? raw : (fallback ? dashCurrencyCode(fallback, '') : '');
}

function dashTimezoneOffset(value, fallback = 'UTC+07:00') {
    const raw = dashFirstText(value, fallback).trim();
    const m = raw.match(/(?:UTC|GMT)?\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?/i);
    if (!m) return fallback;
    const sign = m[1] === '-' ? '-' : '+';
    const hours = Math.min(14, Number(m[2]) || 0);
    const minutes = Math.min(59, Number(m[3] || 0) || 0);
    return `UTC${sign}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function dashDefaultAdsTimezone(currency = '') {
    const code = dashCurrencyCode(currency, '');
    if (code === 'USD') return 'UTC-05:00';
    return 'UTC+07:00';
}

function dashNormalizeAdsDateLagDays(value, fallback = 0) {
    const raw = value === undefined || value === null || String(value).trim() === '' ? fallback : value;
    const n = Number(raw);
    return Math.max(0, Math.min(7, Number.isFinite(n) ? Math.round(n) : 0));
}

function dashDefaultAdsDateLagDays(currency = '') {
    return dashCurrencyCode(currency, '') === 'USD' ? 1 : 0;
}

function normalizeAdsAccountsForShop(shop = {}, rawAccounts = []) {
    const primaryAadvid = dashFirstText(shop.aadvid);
    const map = new Map();
    const push = (acc, fallbackLabel = '') => {
        if (!acc) return;
        const aadvid = dashFirstText(acc.aadvid, acc.id, acc.advertiser_id, acc.adv_id);
        if (!aadvid) return;
        const prev = map.get(aadvid) || {};
        map.set(aadvid, {
            ...prev,
            ...acc,
            aadvid,
            label: dashFirstText(acc.label, acc.name, acc.advertiser_name, fallbackLabel, aadvid),
            name: dashFirstText(acc.name, acc.label, acc.advertiser_name, fallbackLabel, aadvid),
            bc_id: dashFirstText(acc.bc_id, acc.business_center_id, acc.parent_bc_id, acc.org_id, prev.bc_id),
            org_id: dashFirstText(acc.org_id, acc.shop_authorized_bc, acc.bc_id, acc.business_center_id, acc.parent_bc_id, prev.org_id, prev.bc_id),
            shop_authorized_bc: dashFirstText(acc.shop_authorized_bc, acc.org_id, acc.bc_id, acc.business_center_id, acc.parent_bc_id, prev.shop_authorized_bc, prev.bc_id),
            currency: dashCurrencyCode(acc.currency || acc.currency_code || acc.currencyCode || acc.ad_currency || acc.adCurrency || prev.currency || shop.adsCurrency || shop.adCurrency || ''),
            timezone: dashTimezoneOffset(acc.timezone || acc.adsTimezone || acc.adTimezone || acc.accountTimezone || acc.timezone_offset || prev.timezone || shop.adsTimezone || shop.adTimezone || dashDefaultAdsTimezone(acc.currency || prev.currency || shop.adsCurrency || shop.currency)),
            adsDateLagDays: dashNormalizeAdsDateLagDays(acc.adsDateLagDays ?? acc.dateLagDays ?? acc.ads_date_lag_days ?? prev.adsDateLagDays ?? shop.adsDateLagDays, dashDefaultAdsDateLagDays(acc.currency || prev.currency || shop.adsCurrency || shop.currency)),
            enabled: acc.enabled !== false,
            isMain: aadvid === primaryAadvid
        });
    };
    (rawAccounts || []).forEach(acc => push(acc));
    (shop.ads_accounts || []).forEach(acc => push(acc));
    if (primaryAadvid) {
        if (map.has(primaryAadvid)) {
            map.set(primaryAadvid, { ...map.get(primaryAadvid), isMain: true });
        } else {
            push({ aadvid: primaryAadvid, enabled: true, isMain: true }, shop.mainAccountLabel || 'TK chính');
        }
    }
    return Array.from(map.values()).sort((a, b) => {
        if (a.aadvid === primaryAadvid) return -1;
        if (b.aadvid === primaryAadvid) return 1;
        return String(a.label || a.aadvid).localeCompare(String(b.label || b.aadvid));
    });
}

async function dashGetStoredAdsAccountsForSeller(sellerId) {
    const id = dashFirstText(sellerId);
    if (!id) return [];
    try {
        const data = await new Promise(resolve => chrome.storage.local.get('stonk_ads_accounts_by_seller', resolve));
        const bySeller = data.stonk_ads_accounts_by_seller || {};
        return normalizeAdsAccountsForShop({ aadvid: '' }, bySeller[id] || []);
    } catch (e) {
        console.warn('[Dashboard] stored ads accounts load failed:', e.message);
        return [];
    }
}

async function dashSaveStoredAdsAccountsForSeller(sellerId, incomingAccounts = []) {
    const id = dashFirstText(sellerId);
    if (!id || !incomingAccounts || incomingAccounts.length === 0) return;
    try {
        const data = await new Promise(resolve => chrome.storage.local.get('stonk_ads_accounts_by_seller', resolve));
        const bySeller = data.stonk_ads_accounts_by_seller || {};
        bySeller[id] = incomingAccounts;
        await new Promise(resolve => chrome.storage.local.set({ stonk_ads_accounts_by_seller: bySeller }, resolve));
        console.log(`[Dashboard] Saved ${incomingAccounts.length} ads accounts for seller ${id}`);
    } catch (e) {
        console.warn('[Dashboard] stored ads accounts save failed:', e.message);
    }
}

function mergeAdsAccountsPreservingSelection(existingShop = {}, incomingAccounts = [], primaryAadvid = '') {
    const mainAadvid = dashFirstText(primaryAadvid, existingShop.aadvid);
    const existingAccounts = normalizeAdsAccountsForShop(existingShop, existingShop.ads_accounts || []);
    const incomingNormalized = normalizeAdsAccountsForShop({ ...existingShop, aadvid: mainAadvid, ads_accounts: [] }, incomingAccounts || []);
    const enabledById = new Map(existingAccounts.map(acc => [acc.aadvid, acc.enabled !== false]));
    const mergedById = new Map();

    incomingNormalized.forEach(acc => mergedById.set(acc.aadvid, acc));
    existingAccounts.forEach(acc => {
        const incoming = mergedById.get(acc.aadvid);
        mergedById.set(acc.aadvid, incoming ? {
            ...acc,
            ...incoming,
            currency: dashCurrencyCode(incoming.currency, '') || acc.currency || '',
            timezone: dashTimezoneOffset(incoming.timezone, '') || acc.timezone || dashDefaultAdsTimezone(incoming.currency || acc.currency || ''),
            adsDateLagDays: dashNormalizeAdsDateLagDays(incoming.adsDateLagDays ?? acc.adsDateLagDays, dashDefaultAdsDateLagDays(incoming.currency || acc.currency || ''))
        } : acc);
    });

    return normalizeAdsAccountsForShop({ ...existingShop, aadvid: mainAadvid, ads_accounts: [] }, Array.from(mergedById.values()).map(acc => ({
        ...acc,
        enabled: enabledById.has(acc.aadvid) ? enabledById.get(acc.aadvid) : acc.enabled !== false,
        isMain: acc.aadvid === mainAadvid
    })));
}

function normalizeIncomingShopRecord(data = {}, fallbackKey = '', sourceMeta = {}) {
    const base = (data.shop && typeof data.shop === 'object') ? data.shop : data;
    const allAccounts = normalizeAdsAccountsForShop(base, [
        ...(data.ads_accounts || []),
        ...(base.ads_accounts || [])
    ]);
    const primaryAadvid = dashFirstText(base.aadvid, allAccounts[0]?.aadvid, fallbackKey);
    const canonical = getShopCanonicalKey(base, fallbackKey);
    const stableShopName = dashPickStableShopName(base.shopRealName, data.shopRealName, base.name, data.name, fallbackKey);
    return {
        ...base,
        name: dashPickStableShopName(stableShopName, base.name, data.name, fallbackKey),
        shopRealName: stableShopName,
        shopAvatar: dashFirstText(base.shopAvatar, base.shopLogo, data.shopAvatar, data.shopLogo),
        aadvid: primaryAadvid,
        oec_seller_id: dashFirstText(base.oec_seller_id, data.oec_seller_id),
        seller_id: dashFirstText(base.seller_id, data.seller_id),
        bc_id: dashFirstText(base.bc_id, data.bc_id),
        org_id: dashFirstText(base.org_id, base.shop_authorized_bc, data.org_id, data.shop_authorized_bc, base.bc_id, data.bc_id),
        shop_authorized_bc: dashFirstText(base.shop_authorized_bc, base.org_id, data.shop_authorized_bc, data.org_id, base.bc_id, data.bc_id),
        uid: dashFirstText(base.uid, data.uid),
        canonical_shop_id: canonical,
        cookies: data.cookies || base.cookies || [],
        ads_accounts: allAccounts.filter(acc => acc.aadvid !== primaryAadvid),
        version: data.version || base.version || '42',
        exportedAt: data.exportedAt || base.exportedAt || '',
        importedAt: data.importedAt || base.importedAt || Date.now(),
        source_username: dashFirstText(sourceMeta.source_username, data.source_username, base.source_username, data.owner, base.owner),
        source_shop_key: dashFirstText(sourceMeta.source_shop_key, data.source_shop_key, base.source_shop_key, fallbackKey),
        cookieFingerprint: dashFirstText(data.cookieFingerprint, base.cookieFingerprint),
        cookieUpdatedAt: dashFirstText(data.cookieUpdatedAt, base.cookieUpdatedAt)
    };
}

function findExistingShopKeyByIdentity(shopObj = {}, preferredKey = '') {
    const canonical = getShopCanonicalKey(shopObj, preferredKey);
    return Object.keys(shops || {}).find(k => {
        const s = shops[k] || {};
        return k === preferredKey ||
            getShopCanonicalKey(s, k) === canonical ||
            (shopObj.oec_seller_id && s.oec_seller_id === shopObj.oec_seller_id) ||
            (shopObj.seller_id && s.seller_id === shopObj.seller_id);
    });
}

function upsertShopRecord(data = {}, fallbackKey = '', sourceMeta = {}) {
    const shopObj = normalizeIncomingShopRecord(data, fallbackKey, sourceMeta);
    const shopKey = getShopCanonicalKey(shopObj, fallbackKey);
    if (!shopKey || !shopObj.aadvid) return null;
    const existingKey = findExistingShopKeyByIdentity(shopObj, shopKey);
    const finalKey = shopKey;
    const existing = (existingKey && shops[existingKey]) || shops[finalKey] || {};
    const mergedAccounts = mergeAdsAccountsPreservingSelection(existing, shopObj.ads_accounts || [], shopObj.aadvid);
    const stableShopName = dashPickStableShopName(shopObj.shopRealName, shopObj.name, existing.shopRealName, existing.name);
    shops[finalKey] = {
        ...existing,
        ...shopObj,
        name: stableShopName,
        shopRealName: stableShopName,
        canonical_shop_id: shopKey,
        ads_accounts: mergedAccounts.filter(acc => acc.aadvid !== shopObj.aadvid)
    };
    if (existingKey && existingKey !== finalKey) {
        delete shops[existingKey];
        shopOrder = shopOrder.map(k => k === existingKey ? finalKey : k);
    }
    if (!shopOrder.includes(finalKey)) shopOrder.unshift(finalKey);
    shopOrder = shopOrder.filter((k, idx, arr) => shops[k] && arr.indexOf(k) === idx);
    return finalKey;
}

function buildRuntimeShopPayload(shop = {}, localKey = '') {
    return {
        name: shop.name,
        shopRealName: shop.shopRealName || shop.name,
        shopAvatar: shop.shopAvatar || '',
        aadvid: shop.aadvid,
        oec_seller_id: shop.oec_seller_id,
        seller_id: shop.seller_id,
        adsCurrency: shop.adsCurrency || shop.adCurrency || '',
        adsTimezone: shop.adsTimezone || shop.adTimezone || dashDefaultAdsTimezone(shop.adsCurrency || shop.adCurrency || shop.currency || ''),
        adsDateLagDays: dashNormalizeAdsDateLagDays(shop.adsDateLagDays, dashDefaultAdsDateLagDays(shop.adsCurrency || shop.adCurrency || shop.currency || '')),
        currency: shop.currency || '',
        bc_id: shop.bc_id,
        org_id: shop.org_id || shop.shop_authorized_bc || shop.bc_id || '',
        shop_authorized_bc: shop.shop_authorized_bc || shop.org_id || shop.bc_id || '',
        cookies: shop.cookies || [],
        ads_accounts: shop.ads_accounts || [],
        local_key: localKey,
        canonical_shop_id: shop.canonical_shop_id || getShopCanonicalKey(shop, localKey),
        source_username: shop.source_username || '',
        source_shop_key: shop.source_shop_key || '',
        cookieFingerprint: shop.cookieFingerprint || '',
        cookieUpdatedAt: shop.cookieUpdatedAt || ''
    };
}

// ===== STORAGE =====
function saveShops() {
    chrome.storage.local.set({ [STORAGE_KEY]: shops, 'stonk_shop_order': shopOrder });
}

function dashFormatCacheTime(ts) {
    if (!ts) return '';
    try {
        const d = new Date(ts);
        return d.toLocaleString('vi-VN', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
        });
    } catch (_) {
        return '';
    }
}

function dashIsUsableCachedData(data) {
    return data && typeof data === 'object' && data.status !== 'loading' && (
        data.status === 'ok' ||
        Array.isArray(data.campaigns) ||
        Number(data.totalCost || data.totalGmv || data.totalOrders || 0) > 0
    );
}

function dashMarkCachedFetchError(previous, error) {
    if (!dashIsUsableCachedData(previous)) return null;
    return {
        ...previous,
        status: 'ok',
        _cacheStale: true,
        _cacheError: true,
        _cacheErrorAt: Date.now(),
        loadingText: 'Lỗi lấy dữ liệu mới, dùng dữ liệu cũ',
        loadingPct: 100,
        error: error || previous.error || 'Không lấy được dữ liệu mới'
    };
}

function dashBuildDashboardCachePayload() {
    const cleanShopData = {};
    Object.keys(shopData || {}).forEach(key => {
        const d = shopData[key];
        if (!d || d.status === 'loading') return;
        cleanShopData[key] = {
            ...d,
            _cacheStale: !!d._cacheError,
            _cacheError: !!d._cacheError,
            _cachedAt: Date.now()
        };
    });
    return {
        version: '56',
        updatedAt: Date.now(),
        shopData: cleanShopData
    };
}

let dashboardCacheSaveTimer = null;
function saveDashboardCacheSoon() {
    clearTimeout(dashboardCacheSaveTimer);
    dashboardCacheSaveTimer = setTimeout(() => {
        try {
            chrome.storage.local.set({ [DASHBOARD_CACHE_KEY]: dashBuildDashboardCachePayload() });
        } catch (e) {
            console.warn('[Dashboard] save cache failed:', e.message);
        }
    }, 250);
}

function restoreDashboardCache(cache = {}) {
    const cachedData = cache.shopData || {};
    let restored = 0;
    Object.keys(shops || {}).forEach(shopKey => {
        const shop = shops[shopKey] || {};
        const dataKey = dashGetShopDataKey(shopKey, shop);
        const cached = cachedData[dataKey] || cachedData[shopKey] || cachedData[shop.aadvid];
        if (!dashIsUsableCachedData(cached)) return;
        const restoredData = {
            ...cached,
            _cacheStale: true,
            _cacheRestored: true
        };
        shopData[dataKey] = restoredData;
        shopData[shopKey] = restoredData;
        restored++;
    });
    dashboardCacheMeta = {
        loadedAt: Number(cache.updatedAt || 0),
        restored: restored > 0
    };
    return restored;
}

function normalizeStoredShopEntries(rawShops = {}) {
    const normalized = {};
    Object.keys(rawShops || {}).forEach(oldKey => {
        const shopObj = normalizeIncomingShopRecord(rawShops[oldKey] || {}, oldKey);
        const newKey = getShopCanonicalKey(shopObj, oldKey);
        if (!newKey || !shopObj.aadvid) return;
        const existingKey = Object.keys(normalized).find(k => getShopCanonicalKey(normalized[k], k) === newKey);
        const finalKey = existingKey || newKey;
        normalized[finalKey] = {
            ...(normalized[finalKey] || {}),
            ...shopObj,
            ads_accounts: normalizeAdsAccountsForShop(shopObj, [
                ...(normalized[finalKey]?.ads_accounts || []),
                ...(shopObj.ads_accounts || [])
            ]).filter(acc => acc.aadvid !== shopObj.aadvid)
        };
    });
    return normalized;
}

function loadShops(cb) {
    chrome.storage.local.get([STORAGE_KEY, 'stonk_shop_order', DASHBOARD_CACHE_KEY], (data) => {
        let rawShops = normalizeStoredShopEntries(data[STORAGE_KEY] || {});
        
        // V40: key dashboard theo seller/oec identity, aadvid chỉ là ads account vận hành
        shops = rawShops;

        shopOrder = data['stonk_shop_order'] || Object.keys(shops);
        
        // Đồng bộ lại shopOrder theo định danh mới
        let newOrder = [];
        shopOrder.forEach(id => {
            let foundKey = Object.keys(shops).find(k => k === id || shops[k].aadvid === id || shops[k].seller_id === id || shops[k].oec_seller_id === id);
            if (foundKey && !newOrder.includes(foundKey)) newOrder.push(foundKey);
        });
        shopOrder = newOrder;

        // Đảm bảo mọi shop đều có trong danh sách hiển thị
        Object.keys(shops).forEach(id => {
            if (!shopOrder.includes(id)) shopOrder.push(id);
        });

        saveShops(); // Lưu lại định danh chuẩn
        restoreDashboardCache(data[DASHBOARD_CACHE_KEY] || {});
        if (cb) cb();
    });
}

// ===== IMPORT =====
// ===== DELETE SHOP =====
function removeLocalShopState(shopKey) {
    let shop = shops[shopKey];
    const aadvid = shop?.aadvid;
    const dataKey = dashGetShopDataKey(shopKey, shop);
    delete shops[shopKey];
    delete shopData[shopKey];
    if (dataKey && dataKey !== shopKey) delete shopData[dataKey];
    if (aadvid && !dashAadvidIsShared(aadvid, shopKey)) delete shopData[aadvid];
    shopOrder = shopOrder.filter(id => id !== shopKey);
    if (typeof closeCampPanel === 'function' && activeShop === shopKey) closeCampPanel();
    chrome.storage.local.remove(['stonk_rp_data_' + dataKey, 'stonk_dash_data_' + dataKey]);
}

function dashCloudDeleteAliases(shopKey) {
    const shop = shops?.[shopKey] || {};
    return Array.from(new Set([
        shopKey,
        shop.canonical_shop_id,
        shop.oec_seller_id,
        shop.seller_id,
        shop.aadvid,
        getShopCanonicalKey(shop, shopKey)
    ].map(v => String(v || '').trim()).filter(Boolean)));
}

async function removeShopsFromOwnCloud(shopKeys = [], options = {}) {
    const sess = await checkDashAuth();
    if (!sess?.token) return { ok: false, error: 'Chưa đăng nhập' };
    const aliases = Array.from(new Set((shopKeys || []).flatMap(key => dashCloudDeleteAliases(key))));
    return callBackend('/api/remove-shops', {
        token: sess.token,
        shop_keys: aliases,
        delete_all: options.deleteAll === true
    });
}

async function deleteShopLocalOnly(shopKey, { confirmFirst = true, rerenderManage = false } = {}) {
    let shop = shops[shopKey];
    let name = shop?.shopRealName || shop?.name || shopKey;
    if (confirmFirst && !confirm('Chỉ xóa shop "' + name + '" khỏi máy này? Shop trên Cloud vẫn còn.')) return;
    removeLocalShopState(shopKey);
    saveShops();
    renderAll();
    if (rerenderManage) openManageShopsModal();
    showToast('🗑️ Đã xóa local: ' + name);
}

async function deleteShopCloudAndLocal(shopKey, { confirmFirst = true, rerenderManage = false } = {}) {
    let shop = shops[shopKey];
    let name = shop?.shopRealName || shop?.name || shopKey;
    if (confirmFirst && !confirm('Xóa shop "' + name + '" khỏi Cloud & máy này?')) return;

    showToast('⏳ Đang xóa shop trên Cloud...');
    const res = await removeShopsFromOwnCloud([shopKey]);
    if (!res.ok) {
        showToast('❌ Lỗi xóa Cloud: ' + (res.error || 'unknown'));
        return;
    }

    removeLocalShopState(shopKey);
    saveShops();
    renderAll();
    if (rerenderManage) openManageShopsModal();
    showToast('🗑️ Đã xóa ' + name + ' khỏi Cloud & máy');
}

async function clearDashboardLocalData() {
    const storageKeys = [STORAGE_KEY, 'stonk_shop_order', 'stonk_rp_config'];
    Object.keys(shops || {}).forEach(key => {
        const dataKey = dashGetShopDataKey(key, shops[key]);
        storageKeys.push('stonk_rp_data_' + key);
        storageKeys.push('stonk_dash_data_' + key);
        if (dataKey && dataKey !== key) storageKeys.push('stonk_rp_data_' + dataKey);
        if (dataKey && dataKey !== key) storageKeys.push('stonk_dash_data_' + dataKey);
        if (shops[key]?.aadvid) storageKeys.push('stonk_rp_data_' + shops[key].aadvid);
        if (shops[key]?.aadvid) storageKeys.push('stonk_dash_data_' + shops[key].aadvid);
    });
    await chrome.storage.local.remove([...new Set(storageKeys)]);
    shops = {};
    shopData = {};
    shopOrder = [];
    if (typeof closeCampPanel === 'function') closeCampPanel();
    renderAll();
}

function deleteShop(shopKey) {
    const shop = shops[shopKey] || {};
    const name = shop.shopRealName || shop.name || shopKey;
    const body = document.createElement('div');
    body.innerHTML = `
        <div style="font-size:13px;line-height:1.5;color:#cbd5e1;margin-bottom:12px">
            Chọn cách xóa shop <b style="color:#fff">${dashEscapeHtml(name)}</b>.
        </div>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
            <button id="delete-local-only" class="btn btn-secondary" style="font-size:12px">Chỉ máy</button>
            <button id="delete-cloud-only" class="btn btn-secondary" style="font-size:12px;background:rgba(59,130,246,0.14);border-color:rgba(59,130,246,0.38);color:#93c5fd">Chỉ Cloud</button>
            <button id="delete-cloud-local" class="btn btn-danger" style="font-size:12px;background:rgba(239,68,68,0.18);border-color:rgba(239,68,68,0.45);color:#fca5a5">Cloud & máy</button>
        </div>
    `;
    stonkModal({
        title: 'Xóa Shop',
        body,
        icon: '🗑️',
        confirmText: 'Đóng',
        autoClose: true
    });
    setTimeout(() => {
        body.querySelector('#delete-local-only')?.addEventListener('click', () => {
            document.querySelector('.stonk-modal-overlay')?.classList.remove('show');
            deleteShopLocalOnly(shopKey, { confirmFirst: false });
        });
        body.querySelector('#delete-cloud-only')?.addEventListener('click', async () => {
            showToast('⏳ Đang xóa shop trên Cloud...');
            const res = await removeShopsFromOwnCloud([shopKey]);
            if (!res.ok && !res.success) {
                showToast('❌ Lỗi xóa Cloud: ' + (res.error || 'unknown'));
                return;
            }
            document.querySelector('.stonk-modal-overlay')?.classList.remove('show');
            showToast('☁️ Đã xóa ' + name + ' khỏi Cloud. Dữ liệu trên máy vẫn giữ nguyên.');
        });
        body.querySelector('#delete-cloud-local')?.addEventListener('click', () => {
            document.querySelector('.stonk-modal-overlay')?.classList.remove('show');
            deleteShopCloudAndLocal(shopKey, { confirmFirst: false });
        });
    }, 0);
}

// ══════════════════════════════════════════════
// STONK AI GMV AUTO-SYNC TRONG THỜI GIAN THỰC
// Theo dõi thay đổi Cookie để đẩy lên Cloud luôn
// ══════════════════════════════════════════════
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEY]) {
        console.log('[Realtime] Phát hiện thay đổi dữ liệu shop (Cookie mới)...');
        // Cập nhật lại biến shops cục bộ
        const newShops = changes[STORAGE_KEY].newValue || {};
        shops = newShops;
        
        // === FIX: Chỉ auto-sync khi bật VÀ khi shops không rỗng (tránh ghi đè cloud khi xóa)
        (async () => {
            if (await dashGetAutoSyncEnabled() && await dashGetAccountCloudSyncEnabled() && Object.keys(newShops).length > 0) {
                console.log('[Realtime] Đang tự động đẩy dữ liệu mới lên Cloud (Cookie update)...');
                doSyncCloud(true);
            } else if (await dashGetAutoSyncEnabled() && Object.keys(newShops).length === 0) {
                console.log('[Realtime] Bỏ qua auto-sync vì danh sách shop rỗng (tránh xóa Cloud).');
            }
        })();
    }
});

let s39CookieSignalTimer = null;
let s39CookieSignalBusy = false;

function applyCookieSignalUpdate(localKey, payload = {}) {
    const shop = shops[localKey];
    if (!shop || !payload.cookies || !payload.cookies.length) return false;
    const payloadShop = payload.shop || {};
    const preservedAccounts = mergeAdsAccountsPreservingSelection(
        shop,
        payloadShop.ads_accounts || payload.ads_accounts || [],
        shop.aadvid || payloadShop.aadvid || localKey
    );
    const merged = normalizeIncomingShopRecord({
        ...payload,
        shop: { ...shop, ...payloadShop, aadvid: shop.aadvid || payloadShop.aadvid, ads_accounts: preservedAccounts },
        cookies: payload.cookies,
        ads_accounts: preservedAccounts
    }, localKey, {
        source_username: payload.source_username || payload.owner_username || shop.source_username,
        source_shop_key: payload.source_shop_key || payload.shop_key || shop.source_shop_key
    });
    shops[localKey] = {
        ...shop,
        ...merged,
        aadvid: shop.aadvid || merged.aadvid,
        cookies: payload.cookies,
        cookieFingerprint: payload.cookieFingerprint || payload.cookie_signal || merged.cookieFingerprint,
        cookieUpdatedAt: payload.cookieUpdatedAt || merged.cookieUpdatedAt
    };
    return true;
}

async function checkAdminCookieSignalsOnce() {
    if (s39CookieSignalBusy) return;
    const sess = await checkDashAuth();
    if (!sess || sess.role !== 'admin') return;
    const linked = Object.keys(shops || {})
        .filter(k => shops[k]?.source_username || shops[k]?.owner_username)
        .map(k => ({
            key: k,
            local_key: k,
            target_username: shops[k].source_username || shops[k].owner_username,
            source_shop_key: shops[k].source_shop_key || '',
            canonical_shop_id: shops[k].canonical_shop_id || getShopCanonicalKey(shops[k], k),
            aadvid: shops[k].aadvid || '',
            seller_id: shops[k].seller_id || '',
            oec_seller_id: shops[k].oec_seller_id || '',
            cookieFingerprint: shops[k].cookieFingerprint || shops[k].cookie_signal || ''
        }));
    if (!linked.length) return;
    s39CookieSignalBusy = true;
    try {
        const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
        const resp = await fetch(`${syncUrl}/api/admin/check-cookie-signals`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ admin_token: sess.token, shops: linked })
        });
        const res = await resp.json();
        if (!res.ok || !res.updates) return;
        let changed = 0;
        Object.entries(res.updates).forEach(([key, payload]) => {
            if (applyCookieSignalUpdate(key, payload)) changed++;
        });
        if (changed > 0) {
            saveShops();
            renderAll();
            if (typeof syncShopsToBackground === 'function') syncShopsToBackground();
            showToast(`Cookie mới: đã nạp ${changed} shop từ user con`);
        }
    } catch (e) {
        console.warn('[V40] cookie signal check failed:', e.message);
    } finally {
        s39CookieSignalBusy = false;
    }
}

function startAdminCookieSignalPolling() {
    if (s39CookieSignalTimer) return;
    checkAdminCookieSignalsOnce();
    s39CookieSignalTimer = setInterval(checkAdminCookieSignalsOnce, 60 * 1000);
}

// ===== OPEN SHOP =====
function openShopPage(shopKey) {
    let shop = shops[shopKey];
    if (!shop) return;
    showToast('🔄 Đang inject cookies & mở shop...');
    chrome.runtime.sendMessage({
        action: 'open_shop_dash',
        shop: buildRuntimeShopPayload(shop, shopKey)
    }, (response) => {
        if (response && response.success) showToast('✅ Đã mở shop ' + shop.name);
        else showToast('❌ Lỗi: ' + ((response && response.error) || 'unknown'));
    });
}

// ===== FETCH DATA FOR ONE SHOP =====
function fetchShop(shopKey, opts = {}) {
    return new Promise((resolve) => {
        let shop = shops[shopKey];
        const silent = !!opts.silent;
        if (!shop) {
            if (!silent) showToast('❌ Lỗi tải: không tìm thấy shop');
            return resolve({ error: 'no shop' });
        }
        const shopName = shop.shopRealName || shop.name || shopKey;
        
        const aadvid = shop.aadvid;
        const dataKey = dashGetShopDataKey(shopKey, shop);
        const previousData = shopData[dataKey] || shopData[shopKey];
        if (!aadvid) {
            if (!silent) showToast(`❌ Lỗi tải ${shopName}: thiếu Ads Account ID`);
            return resolve({ error: 'no aadvid' });
        }

        shopData[dataKey] = shopData[dataKey] || {};
        shopData[dataKey] = {
            ...shopData[dataKey],
            status: 'loading',
            loadingText: opts.loadingText || 'Đang bơm cookie và lấy Ads...',
            loadingPct: opts.loadingPct || 20
        };
        shopData[shopKey] = shopData[dataKey];
        renderShopCard(shopKey);
        updateStats();
        if (!silent) showToast(`⏳ Đang tải dữ liệu ${shopName}...`);

        chrome.runtime.sendMessage({
            action: 'fetch_multi_shop',
            shop: buildRuntimeShopPayload(shop, shopKey),
            force: opts.force === true
        }, (response) => {
            if (chrome.runtime.lastError) {
                shopData[dataKey] = dashMarkCachedFetchError(previousData, chrome.runtime.lastError.message) || { status: 'error', error: chrome.runtime.lastError.message, loadingText: 'Lỗi kết nối background', loadingPct: 100 };
                shopData[shopKey] = shopData[dataKey];
                if (!silent) showToast(`❌ Lỗi tải ${shopName}: ${chrome.runtime.lastError.message}`);
            } else if (response && response.status === 'ok') {
                // STONK V31 FIX: Align mapping with background.js flattened result
                normalizeDashboardCampaignList(response);
                response.loadingText = 'Đã lấy xong dữ liệu shop';
                response.loadingPct = 100;

                // Lưu theo shop identity; aadvid có thể bị dùng chung giữa nhiều shop.
                shopData[dataKey] = response;
                shopData[shopKey] = response;

                // Đồng bộ Storage
                chrome.storage.local.set({ [`stonk_dash_data_${dataKey}`]: response });
                saveDashboardCacheSoon();

                // === V56.5.1: Đồng bộ danh sách TK ads từ background ===
                if (response.adAccounts && response.adAccounts.length > 0) {
                    const sellerId = shop.oec_seller_id || shop.seller_id || '';
                    if (sellerId) {
                        dashSaveStoredAdsAccountsForSeller(sellerId, response.adAccounts);
                    }
                }

                // Check alerts
                processAdsAlerts(shopKey, response);
                if (!silent) {
                    const roi = response.roi || (response.totalCost > 0 ? (response.totalGmv / response.totalCost).toFixed(2) : '0');
                    showToast(`✅ Đã tải xong ${shopName}: GMV ${fmtDots(response.totalGmv || 0)} | Đơn ${fmtDots(response.totalOrders || 0)} | ROI ${roi}`);
                }
            } else {
                const errMsg = (response && response.error) || 'unknown';
                if (errMsg === 'tiktok_tab_active') {
                    shopData[dataKey] = {
                        ...(previousData || {}),
                        status: 'paused',
                        loadingText: '⚠️ Tạm dừng: Đang có tab TikTok mở. Hãy đóng tất cả tab TikTok hoặc dùng Profile Chrome riêng.',
                        loadingPct: 100,
                        _pausedAt: Date.now()
                    };
                    shopData[shopKey] = shopData[dataKey];
                    if (!silent) showToast(`⚠️ ${shopName}: Đang có tab TikTok mở — tạm dừng quét để tránh mất cookie`);
                } else {
                    shopData[dataKey] = dashMarkCachedFetchError(previousData, errMsg) || { status: 'error', error: errMsg, loadingText: 'Lỗi lấy dữ liệu shop', loadingPct: 100 };
                    shopData[shopKey] = shopData[dataKey];
                    if (!silent) showToast(`❌ Lỗi tải ${shopName}: ${shopData[dataKey].error}`);
                }
            }
            saveDashboardCacheSoon();
            renderAll();
            if (activeShop === shopKey) renderCampPanelContent();

            // === V56.5.1: Ưu tiên shopMeta từ background (đăng ký trong lease, tránh trôi cookie) ===
            if (response && response.shopMeta) {
                const meta = response.shopMeta;
                if (meta.shopRealName) {
                    shops[shopKey].shopRealName = dashPickStableShopName(
                        shops[shopKey].shopRealName || shops[shopKey].name,
                        meta.shopRealName,
                        meta.shopRealName
                    );
                }
                if (meta.shopAvatar) shops[shopKey].shopAvatar = meta.shopAvatar;
                if (meta.shopCode) shops[shopKey].shopCode = meta.shopCode;
                saveShops();
                renderShopCard(shopKey);
                resolve(shopData[dataKey]);
                return;
            }

            // Khi paused (tab TikTok đang mở) hoặc lỗi nặng → skip fallback OEC fetch rời rạc
            // (Cookie đang trong trạng thái bị chặn/sai, fetch ngoài lease sẽ fail hoặc trả sai shop)
            const curStatus = shopData[dataKey]?.status;
            if (curStatus === 'paused' || curStatus === 'error') {
                resolve(shopData[dataKey]);
                return;
            }

            // Lấy thêm thông tin Shop Name từ OEC API (FALLBACK khi background không trả shopMeta)
            const oecId = shop.oec_seller_id || '';
            if (oecId) {
                const oecUrl = `https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/tt_list?locale=vi&language=vi&oec_seller_id=${oecId}`;
                fetch(oecUrl).then(r => {
                    if (!r.ok) {
                        console.error(`Fetch failed with status: ${r.status}`);
                        throw new Error(`HTTP error! status: ${r.status}`);
                    }
                    return r.json();
                }).then(oecRes => {
                    if (oecRes.code === 0 && oecRes.data) {
                        let info = (oecRes.data.tt_of_oec && oecRes.data.tt_of_oec[0]) || (oecRes.data.tt_of_bc && oecRes.data.tt_of_bc[0]);
                        if (info) {
                            // STONK V30.2: Dùng shopKey (seller_id) làm key, không phải aadvid
                            shops[shopKey].shopRealName = dashPickStableShopName(
                                shops[shopKey].shopRealName || shops[shopKey].name,
                                info.shop_name,
                                info.name
                            );
                            if (info.avatar) shops[shopKey].shopAvatar = info.avatar;
                            saveShops(); // Lưu lại vào storage
                            renderShopCard(shopKey); // Cập nhật card ngay để hiện avatar/tên mới
                        }
                    } else {
                        console.warn(`API returned an error: ${oecRes.msg}`);
                    }
                    resolve(shopData[dataKey]);
                }).catch(error => {
                    console.error("Error during fetch or processing:", error);
                    resolve(shopData[dataKey]);
                });
            } else {
                resolve(shopData[dataKey]);
            }
        });
    });
}

// ===== FETCH ALL =====
async function fetchAll() {
    if (isFetchingAll) return;
    isFetchingAll = true;
    let keys = Object.keys(shops);
    if (keys.length === 0) {
        isFetchingAll = false;
        fetchAllProgress = { active: false, current: 0, total: 0, label: 'Chưa có shop', shopName: '', shopKey: '' };
        updateStats();
        return;
    }

    fetchAllProgress = { active: true, current: 0, total: keys.length, label: `Chuẩn bị quét ${keys.length} shop`, shopName: '', shopKey: '' };
    updateStats();
    setStatus(`⏳ Đang cập nhật dữ liệu cho ${keys.length} shop...`);
    for (let i = 0; i < keys.length; i++) {
        let key = keys[i];
        const shopName = shops[key].shopRealName || shops[key].name || key;
        fetchAllProgress = { active: true, current: i + 1, total: keys.length, label: `Đang quét ${i + 1}/${keys.length}`, shopName, shopKey: key };
        updateStats();
        setStatus(`⏳ [${i+1}/${keys.length}] Đang quét ${shopName}...`);
        const res = await fetchShop(key, {
            silent: true,
            loadingText: 'Đang bơm cookie và lấy dữ liệu Ads',
            loadingPct: 20
        }); // Tải tất cả đã có status riêng, tránh spam toast từng shop
        
        if (res && res.status === 'paused') {
            setStatus('⚠️ Dừng quét: Có tab TikTok đang mở trên trình duyệt');
            break;
        }
        await new Promise(r => setTimeout(r, 1000)); // Delay nhẹ 1s giữa các shop
    }

    setStatus('✅ Đã cập nhật xong dữ liệu!');
    isFetchingAll = false;
    dashboardCacheMeta = { loadedAt: Date.now(), restored: false };
    saveDashboardCacheSoon();
    fetchAllProgress = { active: false, current: keys.length, total: keys.length, label: 'Đã quét xong', shopName: '', shopKey: '' };
    updateStats();
    setTimeout(() => setStatus('Sẵn sàng'), 5000);
}

function dashGetFailedShopKeys() {
    return Object.keys(shops || {}).filter(key => {
        const d = dashGetShopData(key);
        return d && (d.status === 'error' || d._cacheError);
    });
}

async function fetchFailedShops() {
    if (isFetchingAll) return;
    const keys = dashGetFailedShopKeys();
    if (!keys.length) {
        showToast('✅ Không có shop lỗi cần quét lại');
        updateStats();
        return;
    }

    isFetchingAll = true;
    fetchAllProgress = { active: true, current: 0, total: keys.length, label: `Quét lại ${keys.length} shop lỗi`, shopName: '', shopKey: '' };
    updateStats();
    setStatus(`⏳ Đang quét lại ${keys.length} shop lỗi...`);

    for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (!shops[key]) continue;
        const shopName = shops[key].shopRealName || shops[key].name || key;
        fetchAllProgress = { active: true, current: i + 1, total: keys.length, label: `Quét lỗi ${i + 1}/${keys.length}`, shopName, shopKey: key };
        updateStats();
        setStatus(`⏳ [${i + 1}/${keys.length}] Quét lại shop lỗi: ${shopName}...`);
        await fetchShop(key, {
            silent: true,
            loadingText: 'Đang quét lại shop lỗi',
            loadingPct: 20
        });
        await new Promise(r => setTimeout(r, 650));
    }

    isFetchingAll = false;
    dashboardCacheMeta = { loadedAt: Date.now(), restored: false };
    saveDashboardCacheSoon();
    fetchAllProgress = { active: false, current: keys.length, total: keys.length, label: 'Đã quét lại shop lỗi', shopName: '', shopKey: '' };
    updateStats();
    setStatus('✅ Đã quét lại xong các shop lỗi');
    setTimeout(() => setStatus('Sẵn sàng'), 5000);
}

// ===== EDIT CAMPAIGN =====
function editCampaign(aadvid, campId, newBudget, newRoi, btn, campAadvid = '', campBcId = '', campOrgId = '') {
    let shopKey = shops[aadvid] ? aadvid : Object.keys(shops).find(k => shops[k]?.aadvid === aadvid);
    let shop = shops[shopKey];
    if (!shop) return;
    const runtimeShop = buildRuntimeShopPayload(shop, shopKey);
    if (campAadvid) runtimeShop.aadvid = campAadvid;
    if (campBcId) {
        runtimeShop.bc_id = campBcId;
    }
    if (campOrgId) {
        runtimeShop.org_id = campOrgId;
        runtimeShop.shop_authorized_bc = campOrgId;
    }
    showToast('⏳ Đang sửa campaign...');
    chrome.runtime.sendMessage({
        action: 'edit_campaign_multi',
        shop: runtimeShop,
        campaignId: campId,
        newBudget: newBudget,
        newRoi: newRoi
    }, (response) => {
        globalSaveLock = false;
        if (response && response.success) {
            showToast('✅ Đã sửa! Budget: ' + fmtDots(response.budget) + ' | ROI: ' + response.roi);
            if (btn) { btn.textContent = '✅'; btn.style.background = '#16A34A'; }
            setTimeout(() => fetchShop(shopKey), 1000);
        } else {
            showToast('❌ Sửa thất bại: ' + ((response && response.error) || (response && response.msg) || 'unknown'));
            if (btn) { btn.textContent = '❌'; btn.disabled = false; }
        }
    });
}

// --- ADS ALERT PROCESSING ---
async function processAdsAlerts(shopKey, data) {
    const aadvid = data.aadvid;
    if (!aadvid) return;

    let shop = shops[shopKey] || {};
    if (!shop.alertSettings || !shop.alertSettings.alarm) return;
    if (!alertConfig) return;

    if (!alertHistory[aadvid]) {
        alertHistory[aadvid] = { lastStatus: 'ok', count: 0 };
    }
    const hist = alertHistory[aadvid];
    let shopName = shop.shopRealName || shop.name || shopKey;

    let alertMsg = "";
    let shouldNotify = false;

    // Billing types: 1 = Prepaid, 2 = Postpaid
    if (data.billingType === 1) {
        const total = (Number(data.balance) || 0) + (Number(data.credit) || 0);
        if (total === 0) {
            if (hist.lastStatus !== 'zero') {
                alertMsg = `⚠️ <b>CẢNH BÁO SỐ DƯ: 0đ</b>\n🏪 Shop: <b>${shopName}</b>\n💰 Tài khoản đã hết sạch tiền. Vui lòng nạp thêm để không gián đoạn quảng cáo.`;
                hist.lastStatus = 'zero';
                shouldNotify = true;
            }
        } else {
            hist.lastStatus = 'ok';
        }
    } else if (data.billingType === 2 && data.threshold > 0) {
        const spent = Number(data.thresholdSpent) || 0;
        const limit = Number(data.threshold) || 0;
        if (limit > 0 && spent >= limit) {
            hist.count = (hist.count || 0) + 1;
            if (hist.count >= 2 && hist.lastStatus !== 'threshold') {
                alertMsg = `⚠️ <b>CẢNH BÁO CHẠM NGƯỠNG (100%)</b>\n🏪 Shop: <b>${shopName}</b>\n💳 Đã tiêu: ${fmtDots(spent)} / ${fmtDots(limit)}\n🔔 Tài khoản đã đạt 100% ngưỡng thanh toán. Vui lòng kiểm tra để tránh bị dừng tài khoản.`;
                hist.lastStatus = 'threshold';
                shouldNotify = true;
            }
        } else {
            hist.count = 0;
            hist.lastStatus = 'ok';
        }
    }

    if (shouldNotify && alertMsg) {
        console.log(`[Alert] Sending notification for ${shopName}...`);
        sendAdsAlert(alertMsg);
        await chrome.storage.local.set({ [STORAGE_ALERT_HISTORY]: alertHistory });
    }
}
async function sendAdsAlert(msg) {
    if (!alertConfig) return;

    // Tự động lấy cấu hình từ Tab Report (rpConfig) nếu bên Alert chưa có
    const tgToken = alertConfig.tgToken || (typeof rpConfig !== 'undefined' ? rpConfig.__global_tg_token__ : '');
    const tgId1 = alertConfig.tgChatId || (typeof rpConfig !== 'undefined' ? rpConfig.__global_tg_chatid__ : '');
    const tgId2 = alertConfig.tgChatId2 || (typeof rpConfig !== 'undefined' ? rpConfig.__global_tg_chatid2__ : '');
    
    const zaloSrv = dashNormalizeZaloServer(alertConfig.zaloServer || (typeof rpConfig !== 'undefined' ? (rpConfig.__server__ || rpConfig.__global_zalo_server__) : ''));
    const zaloU = alertConfig.zaloUser || (typeof rpConfig !== 'undefined' ? rpConfig.__global_zalo_user__ : '');
    const zaloG = alertConfig.zaloGroup || (typeof rpConfig !== 'undefined' ? rpConfig.__global_zalo_group__ : '');

    // Telegram
    if (tgToken) {
        const targets = [];
        if (tgId1) targets.push(tgId1);
        if (tgId2) targets.push(tgId2);

        for (const cid of targets) {
            chrome.runtime.sendMessage({
                action: 'send_telegram',
                bot_token: tgToken,
                chat_id: cid,
                text: msg,
                parse_mode: 'HTML'
            });
        }
    }

    // Zalo
    if (zaloSrv) {
        const plainMsg = msg.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '');
        chrome.runtime.sendMessage({
            action: 'send_zalo',
            server: zaloSrv,
            user_id: zaloU || '',
            group_id: zaloG || '',
            message: plainMsg
        }, resp => {
            if (!resp?.ok) console.error('[Alert] Zalo send error:', resp?.message || resp?.error || resp?.status || 'unknown');
        });
    }
}

function normalizeRecapTimes(raw) {
    const seen = new Set();
    return String(raw || '')
        .split(',')
        .map(s => s.trim())
        .filter(s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s))
        .filter(s => {
            if (seen.has(s)) return false;
            seen.add(s);
            return true;
        })
        .join(', ');
}

function renderQuickRecapLastState(lastState) {
    const el = document.getElementById('alert-recap-last-status');
    if (!el) return;
    if (!lastState || (!lastState.ts && !lastState.error)) {
        el.innerHTML = 'Chưa có lịch sử recap.';
        return;
    }

    const statusColor = lastState.skipped ? '#7dd3fc' : (lastState.ok ? '#86efac' : '#fca5a5');
    const failed = Array.isArray(lastState.failedDetails) ? lastState.failedDetails : [];
    const deliveryErrors = Array.isArray(lastState.errors) ? lastState.errors : [];
    const title = lastState.skipped
        ? 'Lần recap gần nhất: Bỏ qua'
        : (lastState.ok ? 'Lần recap gần nhất: OK' : 'Lần recap gần nhất: Có lỗi');
    const failedHtml = failed.length
        ? `<div style="margin-top:6px;color:#fca5a5"><b>Shop lỗi:</b><br>${failed.map(f => `• ${dashEscapeHtml(f.name)}${f.error ? ` — ${dashEscapeHtml(f.error)}` : ''}`).join('<br>')}</div>`
        : '';
    const channelLine = (lastState.telegram || lastState.zalo || lastState.telegramError || lastState.zaloError)
        ? `<div style="margin-top:4px">📨 TG: ${lastState.telegram ? 'OK' : dashEscapeHtml(lastState.telegramError || 'skip')} | Zalo: ${lastState.zalo ? 'OK' : dashEscapeHtml(lastState.zaloError || 'skip')}</div>`
        : '';
    const messageLine = (lastState.recapMessages || lastState.adsMessages || lastState.errorMessages)
        ? `<div style="margin-top:4px">🧾 Tin recap: ${lastState.recapMessages || 0}</div>`
        : '';
    const deliveryErrorHtml = deliveryErrors.length
        ? `<div style="margin-top:6px;color:#fca5a5"><b>Lỗi gửi:</b><br>${deliveryErrors.slice(0, 20).map(item => `• ${dashEscapeHtml(item.shop || 'RECAP')} → ${dashEscapeHtml(item.channel || '')}${item.target ? `/${dashEscapeHtml(item.target)}` : ''}: ${dashEscapeHtml(item.error || 'Lỗi')}`).join('<br>')}</div>`
        : '';

    el.innerHTML = `
        <div style="color:${statusColor};font-weight:800">${title}</div>
        <div style="margin-top:4px">⏰ ${dashEscapeHtml(lastState.ts || '—')}${lastState.slot ? ` | Slot: ${dashEscapeHtml(lastState.slot)}` : ''}</div>
        <div style="margin-top:4px">🏪 ${Number(lastState.sentShops) || 0}/${Number(lastState.totalShops) || 0} shop${lastState.error ? ` | ${dashEscapeHtml(lastState.error)}` : ''}</div>
        ${channelLine}
        ${messageLine}
        ${failedHtml}
        ${deliveryErrorHtml}
    `;
}

// --- DAILY SIMPLE REPORT SCHEDULER ---
let _alertSchedulerRunning = false;
function startAlertScheduler() {
    if (_alertSchedulerRunning) return;
    _alertSchedulerRunning = true;
    console.log('[Alert] Popup quick recap scheduler disabled; background handles recap.');
}

function renderShopCard(shopKey) {
    let existing = document.getElementById('card-' + shopKey);
    if (!existing) return;
    let newCard = buildShopCard(shopKey);
    existing.replaceWith(newCard);
}

function buildShopCard(shopKey) {
    let shop = shops[shopKey] || {};
    let d = dashGetShopData(shopKey);
    let isLoading = d.status === 'loading';
    let isPaused = d.status === 'paused';
    let hasDisplayData = d.status === 'ok' || isPaused || (isLoading && (d.totalCost != null || d.totalGmv != null || d.totalOrders != null || getCampaignCount(d) > 0));
    let isOk = hasDisplayData;
    let stats = getPerfStats(d.campaigns);
    const campCount = getCampaignCount(d);
    
    // Financial formatting
    let totalBalanceVal = (Number(d.balance) || 0) + (Number(d.credit) || 0);
    let balanceStr = totalBalanceVal !== 0 ? fmtDots(totalBalanceVal) : '0';
    let gmvVal = Number(d.totalGmv) || 0;
    let costVal = Number(d.totalCost) || 0;
    let roiVal = costVal > 0 ? (gmvVal / costVal).toFixed(2) : '0.00';
    let cpoVal = (Number(d.totalOrders) || 0) > 0 ? Math.round(costVal / d.totalOrders) : 0;
    const costText = isOk ? fmtDots(d.totalCost) : '—';
    const gmvText = isOk ? fmtDots(d.totalGmv) : '—';
    const orderText = isOk ? fmtDots(d.totalOrders) : '—';
    const cpoText = isOk ? fmtDots(cpoVal) : '—';

    let billingBadge = '';
    if (d.billingType === 1) billingBadge = '<span class="v20-badge badge-prepaid">Trả trước</span>';
    if (d.billingType === 2) billingBadge = '<span class="v20-badge badge-postpaid">Trả sau</span>';

    let syncTime = d.fetchedAt ? new Date(d.fetchedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
    let isActive = activeShop === shopKey;
    let displayName = shop.shopRealName || shop.name || shopKey;
    const safeDisplayName = dashEscapeHtml(displayName);
    const safeShopName = dashEscapeHtml(shop.name || shopKey);
    const safeAvatar = dashSafeImageUrl(shop.shopAvatar);
    let avatarHtml = safeAvatar ? `<img src="${safeAvatar}" class="v20-avatar" />` : `<div class="v20-shop-icon"><i class="fa-solid fa-shop"></i></div>`;

    let card = document.createElement('div');
    const aadvid = shop.aadvid || shopKey;
    card.className = 'shop-card' + (isActive ? ' active' : '') + (isLoading ? ' loading' : '') + (isPaused ? ' paused' : '');
    card.id = 'card-' + shopKey; // id theo shopKey để tránh conflict

    let shopStatusObj = { text: 'BÌNH THƯỜNG', color: '#94a3b8', bg: 'rgba(255, 255, 255, 0.05)' };
    if (stats.strong > 0 || stats.good_roi > 0) shopStatusObj = { text: 'TỐT', color: '#4ADE80', bg: 'rgba(74, 222, 128, 0.1)' };
    else if (stats.weak > 0 || stats.low_roi > 0) shopStatusObj = { text: 'CẦN THEO DÕI', color: '#FBBF24', bg: 'rgba(251, 191, 36, 0.1)' };
    else if (d.totalCost === 0 || d.totalCost == undefined) shopStatusObj = { text: 'KHÔNG HOẠT ĐỘNG', color: '#94a3b8', bg: 'rgba(255, 255, 255, 0.05)' };

    // Tên hiển thị phụ: ưu tiên seller_id rồi mới tên shop (không dùng aadvid)
    const subName = shop.seller_id || shop.name || aadvid;
    const sourceUser = shop.source_username || shop.owner_username || shop.owner || '';
    const sourceShopKey = shop.source_shop_key || shop.shop_key || shop.canonical_shop_id || shopKey;
    const sourceTitle = sourceUser ? `Nguồn cookie: ${sourceUser}${sourceShopKey ? ' / shop ' + sourceShopKey : ''}` : '';
    const adsCurrencyBadge = dashCurrencyCode(shop.adsCurrency || d.originalAdsCurrency || d._currency?.originalAdsCurrency || d.adsCurrency || '', '');
    const adsTimezoneBadge = dashTimezoneOffset(shop.adsTimezone || d.adsTimezone || d._currency?.adsTimezone || '', '');
    const adsDateRange = d._adsDateRange || d.adsDateRange || d._currency?.adsDateRange || null;
    const adsLagBadge = dashNormalizeAdsDateLagDays(shop.adsDateLagDays ?? d.adsDateLagDays ?? d._currency?.adsDateLagDays ?? adsDateRange?.lagDays, dashDefaultAdsDateLagDays(adsCurrencyBadge));
    const adsTimezoneTitle = adsDateRange?.start
        ? `Múi giờ Ads: ${adsTimezoneBadge}. Lùi ${adsLagBadge} ngày. Range nguồn: ${adsDateRange.start}${adsDateRange.end && adsDateRange.end !== adsDateRange.start ? ' - ' + adsDateRange.end : ''}`
        : `Múi giờ Ads: ${adsTimezoneBadge}. Lùi ${adsLagBadge} ngày.`;
    const loadingPct = Math.max(8, Math.min(100, Number(d.loadingPct || 0) || 28));
    const loadingText = dashEscapeHtml(d.loadingText || 'Đang tải dữ liệu shop...');
    const safeSourceUser = dashEscapeHtml(sourceUser);
    const safeSourceTitle = dashEscapeHtml(sourceTitle);
    
    // V56.5.1: Hiển thị thanh cảnh báo nếu bị paused do tab TikTok đang mở
    const loadingHtml = (isLoading || isPaused) ? `
        <div class="v20-load-strip${isPaused ? ' paused-strip' : ''}">
            <div class="v20-load-text"><span>${loadingText}</span><span>${loadingPct}%</span></div>
            <div class="v20-load-bar"><div class="v20-load-fill" style="width:${loadingPct}%"></div></div>
        </div>
    ` : '';

    card.innerHTML = `
        <div class="v20-card-header">
            <div class="v20-card-main">
                ${avatarHtml}
                <div class="v20-card-title-wrap">
                    <div class="v20-shop-name" title="${safeDisplayName}">${safeDisplayName}</div>
                    <div class="v20-ads-acc-name" title="${safeShopName}">${safeShopName}</div>
                    ${sourceUser ? `<div class="v20-ads-acc-name" style="color:#a78bfa" title="${safeSourceTitle}">Nguồn: ${safeSourceUser}</div>` : ''}
                </div>
            </div>
            <div class="v20-header-right">
                <div class="v20-camp-top" title="Tổng campaign tải được"><i class="fa-solid fa-tv"></i> ${campCount} Camp</div>
            </div>
        </div>
        <div class="v20-card-meta">
            <span><i class="fa-solid fa-rotate"></i> Quét: ${syncTime}</span>
            ${adsCurrencyBadge ? `<span style="color:#93c5fd" title="Đơn vị tiền tệ nguồn của tài khoản Ads"><i class="fa-solid fa-coins"></i> Ads: ${dashEscapeHtml(adsCurrencyBadge)}</span>` : ''}
            ${adsTimezoneBadge ? `<span style="color:#c4b5fd" title="${dashEscapeHtml(adsTimezoneTitle)}"><i class="fa-solid fa-clock"></i> ${dashEscapeHtml(adsTimezoneBadge)}${adsLagBadge ? ` -${adsLagBadge}d` : ''}</span>` : ''}
            ${shop.exportedAt ? `<span style="color:#a78bfa" title="Lần cuối đẩy lên Cloud"><i class="fa-solid fa-cloud-arrow-up"></i> Cloud: ${new Date(shop.exportedAt).toLocaleTimeString('vi-VN', {hour:'2-digit', minute:'2-digit', hour12:false})}</span>` : ''}
        </div>
        ${loadingHtml}

        <div class="v20-grid">
            <div class="v20-cell" title="Chi phí hôm nay">
                <span class="v20-label"><i class="fa-solid fa-money-bill-transfer"></i> CHI TIÊU</span>
                <span class="v20-val orange${dashMetricSizeClass(costText)}">${costText}</span>
            </div>
            <div class="v20-cell" title="Doanh thu (GMV) hôm nay">
                <span class="v20-label"><i class="fa-solid fa-sack-dollar"></i> DOANH THU</span>
                <span class="v20-val green${dashMetricSizeClass(gmvText)}">${gmvText}</span>
            </div>
            <div class="v20-cell" title="ROI hôm nay">
                <span class="v20-label"><i class="fa-solid fa-chart-line"></i> ROI</span>
                <span class="v20-val ${getRoiClass(roiVal)}">${isOk ? roiVal : '—'}</span>
            </div>
            <div class="v20-cell" title="Tổng đơn qua Ads hôm nay">
                <span class="v20-label"><i class="fa-solid fa-box-open"></i> ĐƠN ADS</span>
                <span class="v20-val yellow${dashMetricSizeClass(orderText)}">${orderText}</span>
            </div>
            <div class="v20-cell" title="Cost per Order">
                <span class="v20-label"><i class="fa-solid fa-bullseye"></i> CPO</span>
                <span class="v20-val orange${dashMetricSizeClass(cpoText)}">${cpoText}</span>
            </div>
            <div class="v20-cell ${((Number(d.billingType) === 1 && d.balance < 200000) || ((Number(d.billingType) === 2 || d.threshold > 0) && d.threshold > 0 && (d.thresholdSpent / d.threshold) >= 0.8)) ? 'blink-red' : ''}" title="${(Number(d.billingType) === 2 || d.threshold > 0) ? 'Ngưỡng thanh toán (Đã tiêu / Hạn mức)' : 'Tổng số dư (Tiền mặt + Tín dụng)'}">
                <span class="v20-label">${(Number(d.billingType) === 2 || d.threshold > 0) ? '<i class="fa-solid fa-atm"></i> NGƯỠNG' : '<i class="fa-solid fa-wallet"></i> SỐ DƯ'}</span>
                <span class="v20-val ${(Number(d.billingType) === 2 || d.threshold > 0) ? '' : 'blue'}${(Number(d.billingType) === 2 || d.threshold > 0) ? '' : dashMetricSizeClass(balanceStr)}">
                ${(Number(d.billingType) === 2 || d.threshold > 0) ? 
                    `<div class="v20-th-compact">
                        <div class="th-spent">${fmtDots(d.thresholdSpent || 0)}</div>
                        <div class="th-sep"></div>
                        <div class="th-limit">${fmtDots(d.threshold || 0)}</div>
                     </div>` : 
                    balanceStr
                }
                </span>
            </div>
        </div>

    <div class="v20-ads-stripe">
        <div class="v20-stripe-row v20-billing-row">
            <span title="Tiền mặt thực tế"><i class="fa-solid fa-money-bill-1"></i> TM: ${isOk ? fmtDots(d.balance || 0) : '—'}</span>
            <span title="Tín dụng"><i class="fa-solid fa-credit-card"></i> Tín: ${isOk ? fmtDots(d.credit || 0) : '—'}</span>
        </div>
        <div class="v20-stripe-row" style="margin-top: 8px; justify-content: space-around;">
            <span style="display: flex; gap: 4px; align-items: center; opacity: 0.8; font-size: 11px;">🔥 ${stats.near_budget}</span>
            <span style="display: flex; gap: 4px; align-items: center; opacity: 0.8; font-size: 11px;">📈 ${stats.good_roi}</span>
            <span style="display: flex; gap: 4px; align-items: center; opacity: 0.8; font-size: 11px;">🚀 ${stats.strong}</span>
            <span style="display: flex; gap: 4px; align-items: center; opacity: 0.8; font-size: 11px;">📉 ${stats.low_roi}</span>
            <span style="display: flex; gap: 4px; align-items: center; opacity: 0.8; font-size: 11px;">❄️ ${stats.weak}</span>
        </div>
    </div>

        <div class="v20-alert-controls">
            <span style="font-size: 10px; color: rgba(255,255,255,0.4); font-weight: 700; margin-right: auto;">THÔNG BÁO:</span>
            <div class="v20-alert-item ${ (shop.alertSettings && shop.alertSettings.alarm) ? 'on' : 'off'}" data-type="alarm" title="Báo khi hết số dư / Chạm ngưỡng">
                <i class="fa-solid fa-bell"></i> Alarm
            </div>
            <div class="v20-alert-item ${ (shop.alertSettings && shop.alertSettings.report) ? 'on' : 'off'}" data-type="report" title="Báo cáo chi tiêu đơn giản hàng ngày">
                <i class="fa-solid fa-calendar-check"></i> Report
            </div>
        </div>

        <div class="v20-footer">
            <div class="v20-camp-count">
                <span class="v20-badge mini ${(Number(d.billingType) === 2 || d.threshold > 0) ? 'badge-postpaid' : 'badge-prepaid'}">${(Number(d.billingType) === 2 || d.threshold > 0) ? 'Trả sau' : 'Trả trước'}</span>
                <span class="v20-camp-inline"><i class="fa-solid fa-tv"></i><span>${campCount}</span><span>Camp</span></span>
                ${(shop.ads_accounts && shop.ads_accounts.length > 0) ? `<span class="v20-extra-accounts">+${shop.ads_accounts.length} TK</span>` : ''}
                <span class="v20-shop-status" style="color: ${shopStatusObj.color}; background: ${shopStatusObj.bg};">${shopStatusObj.text}</span>
            </div>
            <div class="v20-footer-actions">
                <button class="v20-action-btn safe" data-action="multi-acc" title="Quản lý TK Ads" style="font-size:10px;padding:2px 5px">📊 TK</button>
                <button class="v20-action-btn safe" data-action="login" title="Đăng nhập & Bơm Cookie"><i class="fas fa-key"></i></button>
                <button class="v20-action-btn safe" data-action="payment" title="Nạp tiền"><i class="fas fa-credit-card"></i></button>
                <button class="v20-action-btn" data-action="refresh" title="Tải lại data"><i class="fas fa-rotate"></i></button>
                <button class="v20-action-btn danger" data-action="delete" title="Xóa shop"><i class="fas fa-trash-can"></i></button>
            </div>
        </div>
    `;

    card.querySelectorAll('.v20-alert-item').forEach(item => {
        item.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!shop.alertSettings) shop.alertSettings = { alarm: false, report: false };
            const type = item.dataset.type;
            shop.alertSettings[type] = !shop.alertSettings[type];
            item.classList.toggle('on', shop.alertSettings[type]);
            item.classList.toggle('off', !shop.alertSettings[type]);
            saveShops();
            showToast(`🔔 ${type === 'alarm' ? 'Alarm' : 'Report'} ${displayName}: ${shop.alertSettings[type] ? 'BẬT' : 'TẮT'}`);
        });
    });

    card.querySelectorAll('.v20-action-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            let act = btn.dataset.action;
            // STONK V30.2: Tất cả actions dùng shopKey (seller_id) - fix nút TK/Refresh/Delete không hoạt động
            if (act === 'login') openShopPage(shopKey);
            else if (act === 'refresh') fetchShopMultiAccount(shopKey, { force: true });
            else if (act === 'payment') openPaymentPage(shopKey);
            else if (act === 'delete') deleteShop(shopKey);
            else if (act === 'multi-acc') openMultiAccountModal(shopKey);
        });
    });

    card.addEventListener('click', () => selectShop(shopKey));

    return card;
}

function openPaymentPage(shopKey) {
    let shop = shops[shopKey];
    if (!shop) return;
    const aadvid = shop.aadvid || shopKey;
    showToast('🔄 Đang bơm cookie & mở trang Nạp tiền...');
    chrome.runtime.sendMessage({
        action: 'open_shop_dash',
        shop: buildRuntimeShopPayload(shop, shopKey),
        targetUrl: `https://ads.tiktok.com/i18n/account/payment?aadvid=${aadvid}`
    }, (response) => {
        if (response && response.success) showToast('✅ Đã mở trang thanh toán cho ' + shop.name);
        else showToast('❌ Lỗi: ' + ((response && response.error) || 'unknown'));
    });
}

// ==========================================================
// RENDER — SHOP CARDS
// ==========================================================
function renderAll() {
    renderShopCards();
    renderTable();
    updateStats();

    let keys = Object.keys(shops);
    let emptyState = document.getElementById('empty-state');
    let cardGrid   = document.getElementById('shop-cards-grid');
    let tableWrap  = document.getElementById('table-wrap');
    if (keys.length === 0) {
        emptyState.style.display = '';
        if (cardGrid)  cardGrid.style.display  = 'none';
        if (tableWrap) tableWrap.style.display = 'none';
        return;
    }
    emptyState.style.display = 'none';

    if (viewMode === 'cards') {
        if (cardGrid)  cardGrid.style.display  = '';
        if (tableWrap) tableWrap.style.display = 'none';
    } else {
        if (cardGrid)  cardGrid.style.display  = 'none';
        if (tableWrap) tableWrap.style.display = '';
    }
}

function renderShopCards() {
    let grid = document.getElementById('shop-cards-grid');
    if (!grid) return;
    grid.innerHTML = '';
    
    // Đảm bảo shopOrder chứa đủ các shop hiện có
    const allKeys = Object.keys(shops);
    allKeys.forEach(k => {
        if (!shopOrder.includes(k)) shopOrder.push(k);
    });
    shopOrder = shopOrder.filter(k => allKeys.includes(k));

    if (shopOrder.length === 0) {
        document.getElementById('empty-state').style.display = 'flex';
        return;
    } else {
        document.getElementById('empty-state').style.display = 'none';
    }

    let viewOrder = shopOrder.slice().sort(dashCompareByCurrentSort);
    viewOrder.forEach(aadvid => {
        let card = buildShopCard(aadvid);
        card.draggable = true;
        
        card.addEventListener('dragstart', () => {
            card.classList.add('dragging');
        });
        card.addEventListener('dragend', () => {
            card.classList.remove('dragging');
            
            // Cập nhật order sau khi kéo xong
            const newOrder = [];
            grid.querySelectorAll('.shop-card').forEach(el => {
                newOrder.push(el.id.replace('card-', ''));
            });
            if (currentDashSort !== 'name') {
                showToast('ℹ️ Đang bật sắp xếp theo dữ liệu, kéo thả không lưu thứ tự.');
                renderAll();
                return;
            }
            shopOrder = newOrder;
            saveShops();
        });

        grid.appendChild(card);
    });

    // Chỉ add sự kiện dragover một lần duy nhất lên grid
    if (!grid.dataset.dragInit) {
        grid.addEventListener('dragover', e => {
            e.preventDefault();
            const afterElement = getDragAfterElement(grid, e.clientX, e.clientY);
            const draggable = document.querySelector('.dragging');
            if (!draggable) return;
            if (afterElement == null) {
                grid.appendChild(draggable);
            } else {
                grid.insertBefore(draggable, afterElement);
            }
        });
        grid.dataset.dragInit = 'true';
    }
}

function getDragAfterElement(container, x, y) {
    const draggableElements = [...container.querySelectorAll('.shop-card:not(.dragging)')];
    
    return draggableElements.reduce((closest, child) => {
        const box = child.getBoundingClientRect();
        // Tính toán khoảng cách Euclidean đến trung tâm của thẻ
        const centerX = box.left + box.width / 2;
        const centerY = box.top + box.height / 2;
        
        // Với grid 3 cột, ưu tiên Y rồi đến X
        const offset = y - centerY;
        
        if (offset < 0 && offset > closest.offset) {
            return { offset: offset, element: child };
        } else {
            return closest;
        }
    }, { offset: Number.NEGATIVE_INFINITY }).element;
}

// ==========================================================
// SHOP SELECTION & CAMPAIGN PANEL
// ==========================================================
let selectedShopId = null; // tracking for selection only
let campPanelRequestSeq = 0;
const campPanelAutoFetchKeys = new Set();

function openVerificationCenter(aadvid) {
    let shopKey = shops[aadvid] ? aadvid : Object.keys(shops).find(k => shops[k]?.aadvid === aadvid);
    let shop = shops[shopKey];
    if (!shop) return;
    aadvid = shop.aadvid || aadvid;
    showToast('🔄 Đang inject cookies & mở trang Ads...');
    chrome.runtime.sendMessage({
        action: 'open_shop_dash',
        shop: buildRuntimeShopPayload(shop, shopKey),
        targetUrl: `https://ads.tiktok.com/i18n/verification-center/setting?aadvid=${aadvid}`
    }, (response) => {
        if (response && response.success) showToast('✅ Đã mở trang Ads cho ' + shop.name);
        else showToast('❌ Lỗi: ' + ((response && response.error) || 'unknown'));
    });
}

function openShopAds(aadvid) {
    let now = new Date();
    let startTs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).getTime();
    let endTs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).getTime();
    chrome.tabs.create({ url: `https://ads.tiktok.com/i18n/ads-creation/dashboard?aadvid=${aadvid}&list_order_field=cost&list_order_type=descend&list_status=delivery_ok&list_start_date=${startTs}&list_end_date=${endTs}`, active: true });
}

// STONK V30.2: selectShop nhận shopKey (seller_id), tra aadvid nội bộ
function selectShop(shopKey) {
    if (activeShop === shopKey) {
        closeCampPanel();
        return;
    }
    // Deselect previous
    if (activeShop) {
        let prevCard = document.getElementById('card-' + activeShop);
        if (prevCard) prevCard.classList.remove('active');
    }
    activeShop = shopKey;
    const requestId = ++campPanelRequestSeq;
    let card = document.getElementById('card-' + shopKey);
    if (card) card.classList.add('active');

    let shop = shops[shopKey] || {};
    const dataKey = dashGetShopDataKey(shopKey, shop);
    const shopAadvid = shop.aadvid || shopKey;

    // STONK V31 FIX: Nạp dữ liệu chiến dịch từ storage vào shopData trước khi render
    const rpDataKey = 'stonk_dash_data_' + dataKey;
    const legacyRpDataKey = 'stonk_dash_data_' + shopAadvid;
    chrome.storage.local.get([rpDataKey, legacyRpDataKey], (res) => {
        if (activeShop !== shopKey || requestId !== campPanelRequestSeq) return;
        const shouldUseLegacy = !res[rpDataKey] && !dashAadvidIsShared(shopAadvid, shopKey);
        const stored = res[rpDataKey] || (shouldUseLegacy ? res[legacyRpDataKey] : null);
        if (stored) {
            let data = normalizeDashboardCampaignList({ ...stored, campaigns: Array.isArray(stored.campaigns) ? stored.campaigns.slice() : stored.campaigns });
            const current = dashGetShopData(shopKey);
            const storedListCount = getCampaignCount(data);
            const currentListCount = getCampaignCount(current);
            const storedTotalCount = getCampaignCount(data);
            const currentTotalCount = getCampaignCount(current);
            const shouldUseStored = !current || current.status !== 'ok' || storedListCount > currentListCount || (currentListCount === 0 && storedTotalCount > currentTotalCount);
            if (shouldUseStored) shopData[shopKey] = data;
            
            const summaryData = shouldUseStored ? data : current;
            let stats = getPerfStats(summaryData.campaigns || []);
            let summaryText = `${getCampaignCount(summaryData)} camp | ${stats.strong} scale | ${stats.weak} yếu | ${stats.near_budget} hết NS`;
            document.getElementById('camp-panel-status-summary').textContent = summaryText;
        }
        
        // Open panel UI
        let panel = document.getElementById('camp-panel');
        document.getElementById('camp-panel-shop-name').textContent = '📺 ' + (shop.shopRealName || shop.name || shopKey);

        let d = dashGetShopData(shopKey);
        let badge = document.getElementById('camp-panel-badge');
        if (d.billingType === 2) { badge.textContent = 'Trả sau'; badge.style.cssText = 'background:#7F1D1D;color:#FCA5A5;'; }
        else if (d.billingType === 1) { badge.textContent = 'Trả trước'; badge.style.cssText = 'background:#064E3B;color:#6EE7B7;'; }
        else { badge.textContent = ''; }

        panel.classList.add('open');
        renderCampPanelContent();
    });
}

function closeCampPanel() {
    if (activeShop) {
        let card = document.getElementById('card-' + activeShop);
        if (card) card.classList.remove('active');
    }
    activeShop = null;
    campPanelRequestSeq++;
    document.getElementById('camp-panel').classList.remove('open');
}

function setCampFilter(filter) {
    activePerfFilter = filter;
    renderCampPanelContent();
}

function openCampPanelFilter(shopKey, filter) {
    activePerfFilter = filter;
    if (activeShop !== shopKey) {
        selectShop(shopKey);
    } else {
        // Just refresh panel if already active
        let panel = document.getElementById('camp-panel');
        if (!panel.classList.contains('open')) panel.classList.add('open');
        renderCampPanelContent();
    }
}

function renderCampPanelContent() {
    const body = document.getElementById('camp-panel-body');
    if (!activeShop || !body) return;

    // === FIX: Thử tra cứu theo cả shopKey lẫn aadvid (tránh mismatch key)
    let d = dashGetShopData(activeShop);
    if (!d || !d.campaigns) {
        const shopObj = shops[activeShop];
        if (shopObj && shopObj.aadvid && !dashAadvidIsShared(shopObj.aadvid, activeShop)) {
            d = shopData[shopObj.aadvid] || shopData[shopObj.oec_seller_id] || shopData[shopObj.seller_id];
        }
    }
    const activeCampaigns = (d?.campaigns || []).filter(dashIsCampaignActive);
    if (!d || !d.campaigns || activeCampaigns.length === 0) {
        const knownCount = getCampaignCount(d);
        if (knownCount > 0 && !campPanelAutoFetchKeys.has(activeShop)) {
            const retryShop = activeShop;
            campPanelAutoFetchKeys.add(retryShop);
            body.innerHTML = '<div class="camp-panel-loading" style="padding:40px;color:rgba(255,255,255,0.4)">Đang quét lại danh sách camp TK chính...</div>';
            fetchShop(retryShop, { silent: true });
            return;
        }
        body.innerHTML = '<div class="camp-panel-loading" style="padding:40px;color:rgba(255,255,255,0.4)">Không có dữ liệu chiến dịch.</div>';
        return;
    }

    let filtered = activeCampaigns;
    if (activePerfFilter !== 'all') {
        filtered = activeCampaigns.filter(c => {
            return getPerfCategory(c) === activePerfFilter;
        });
    }

    const stats = getPerfStats(activeCampaigns);

    let html = `
        <div class="perf-filter-bar" id="camp-filter-bar">
            <div class="filter-btn ${activePerfFilter === 'all' ? 'active' : ''}" style="background:#4B5563" data-filter="all">Tất cả (${activeCampaigns.length})</div>
            <div class="filter-btn perf-fire ${activePerfFilter === 'near_budget' ? 'active' : ''}" data-filter="near_budget">🔥 Gần hết NS (${stats.near_budget})</div>
            <div class="filter-btn perf-roi-up ${activePerfFilter === 'good_roi' ? 'active' : ''}" data-filter="good_roi">📈 ROI Ngon (${stats.good_roi})</div>
            <div class="filter-btn perf-muscle ${activePerfFilter === 'strong' ? 'active' : ''}" data-filter="strong">🚀 Scale/Khỏe (${stats.strong})</div>
            <div class="filter-btn perf-roi-down ${activePerfFilter === 'low_roi' ? 'active' : ''}" data-filter="low_roi">📉 ROI thấp (${stats.low_roi})</div>
            <div class="filter-btn perf-snow ${activePerfFilter === 'weak' ? 'active' : ''}" data-filter="weak">❄️ Yếu (${stats.weak})</div>
        </div>
        <div class="camp-row camp-row-head"><span>#</span><span>Campaign</span><span>Spend</span><span>GMV</span><span>ROI</span><span>Đơn</span><span>CPO</span><span>Status</span><span>Budget / ROI</span><span></span></div>
    `;

    filtered.sort((a,b) => {
        const aLive = dashIsCampaignActive(a) ? 1 : 0;
        const bLive = dashIsCampaignActive(b) ? 1 : 0;
        if (aLive !== bLive) return bLive - aLive;
        return (b.cost || 0) - (a.cost || 0);
    }).forEach((c, i) => {
        let roiVal = parseFloat(c.roi) || 0;
        let roiClr = roiVal >= 3 ? '#4ADE80' : roiVal >= 2 ? '#FBBF24' : '#F87171';
        let statusOk = dashIsCampaignActive(c);
        let spendPct = c.budget > 0 ? Math.round((c.cost / c.budget) * 100) : 0;
        let promoOn = Number(c.promoDaysMode || 0) === 1 || c.inPromoDays === true;
        let promoMul = Number(c.promoRoiMultiplier || 0);
        let promoBadge = promoOn
            ? `<span title="Ngày khuyến mãi đang bật${promoMul ? ` · ROI x${promoMul}%` : ''}" style="display:inline-flex;margin-left:6px;padding:1px 5px;border-radius:999px;background:rgba(251,191,36,0.12);border:1px solid rgba(251,191,36,0.35);color:#FCD34D;font-size:9px;font-weight:800;">KM${promoMul ? ` ${promoMul}%` : ''}</span>`
            : `<span title="Ngày khuyến mãi đang tắt" style="display:inline-flex;margin-left:6px;padding:1px 5px;border-radius:999px;background:rgba(148,163,184,0.10);border:1px solid rgba(148,163,184,0.25);color:#94A3B8;font-size:9px;font-weight:800;">KM tắt</span>`;

        html += `
        <div class="camp-row">
            <span style="color:var(--text-dim)">${i + 1}</span>
            <span class="camp-name" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:280px;display:block;cursor:default;" title="${(c.name || '').replace(/"/g, '')}">${c.name || c.id || '—'} ${promoBadge}</span>
            <span style="color:var(--orange)">${fmtDots(c.cost)} <small style="color:var(--text-dim)">${spendPct}%</small></span>
            <span style="color:var(--green)">${fmtDots(c.gmv)}</span>
            <span style="color:${roiClr};font-weight:700">${c.roi}</span>
            <span style="color:var(--yellow)">${c.orders}</span>
            <span style="color:var(--text-dim)">${c.cpo ? fmtDots(c.cpo) : '—'}</span>
            <span><span class="camp-status-dot ${statusOk ? 'ok' : 'off'}"></span></span>
            <div style="display:flex;gap:4px;align-items:center">
                <input type="text" class="camp-edit-input camp-edit-budget" value="${fmtDots(c.budget)}" />
                <input type="text" class="camp-edit-input camp-edit-roi" value="${c.targetRoi || ''}" style="width:40px;color:var(--purple-light)" />
                <button class="btn btn-sm btn-primary camp-save-btn" data-camp-id="${c.id}" data-camp-aadvid="${c._aadvid || ''}" data-camp-bcid="${c._bc_id || ''}" data-camp-orgid="${c._org_id || ''}">Lưu</button>
            </div>
        </div>`;
    });

    body.innerHTML = html;

    // Attach filter listeners (CSP-safe)
    body.querySelectorAll('#camp-filter-bar .filter-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            setCampFilter(btn.dataset.filter);
        });
    });

    // Attach save listeners (CSP-safe)
    body.querySelectorAll('.camp-save-btn').forEach(btn => {
        btn.addEventListener('click', function() {
            handleEditSave(activeShop, this.dataset.campId, this, this.dataset.campAadvid || '', this.dataset.campBcid || '', this.dataset.campOrgid || '');
        });
    });

    body.querySelectorAll('.camp-edit-budget').forEach(input => {
        input.addEventListener('input', function() {
            let raw = this.value.replace(/[^\d]/g, '');
            if (raw) this.value = Number(raw).toLocaleString('vi-VN');
        });
    });
}

let expandedShop = null;
let globalSaveLock = false;

function handleEditSave(aadvid, campId, btn, campAadvid = '', campBcId = '', campOrgId = '') {
    if (globalSaveLock) { showToast('⏳ Có một tiến trình lưu khác đang chạy, vui lòng chờ...'); return; }
    let row = btn.parentElement;
    let budgetInput = row.querySelector('.camp-edit-budget');
    let roiInput = row.querySelector('.camp-edit-roi');
    let rawBudget = parseInt(String(budgetInput.value).replace(/[^\d]/g, '')) || 0;
    let rawRoi = parseFloat(String(roiInput.value).replace(/,/g, '.')) || 0;
    if (rawBudget < 50000) { showToast('❌ Budget tối thiểu 50.000'); return; }
    if (rawRoi <= 0) { showToast('❌ ROI phải > 0'); return; }
    
    globalSaveLock = true;
    btn.textContent = '⏳'; btn.disabled = true;
    editCampaign(aadvid, campId, rawBudget, rawRoi, btn, campAadvid, campBcId, campOrgId);
}

function renderTable() {
    let keys = Object.keys(shops);
    if (keys.length === 0) return;

    // Sắp xếp danh sách shop trong bảng
    let sorted = keys.slice().sort((a, b) => {
        let dA = dashGetShopData(a), dB = dashGetShopData(b);
        let vA, vB;
        if (sortCol === 'name') {
            vA = (shops[a]?.name || '').toLowerCase();
            vB = (shops[b]?.name || '').toLowerCase();
        } else if (sortCol === 'billingType') {
            vA = dA.billingType || 0; vB = dB.billingType || 0;
        } else {
            vA = Number(dA[sortCol]) || 0; vB = Number(dB[sortCol]) || 0;
        }
        if (vA < vB) return sortAsc ? -1 : 1;
        if (vA > vB) return sortAsc ? 1 : -1;
        return 0;
    });

    let tbody = document.getElementById('shop-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    sorted.forEach((key, idx) => {
        let tr = document.createElement('tr');
        tr.id = 'row-' + key;
        tr.innerHTML = buildRowHTML(key, idx + 1);
        tbody.appendChild(tr);
        attachRowListeners(tr, key);
    });

    // Dòng tổng kết cuối bảng
    let totals = calcTotals();
    let totalTr = document.createElement('tr');
    totalTr.className = 'total-row';
    totalTr.innerHTML =
        '<td></td><td class="shop-name">TỔNG CỘNG (' + keys.length + ' shops)</td><td></td>' +
        '<td class="num">' + fmt(totals.balance) + '</td><td class="num">' + fmt(totals.credit) + '</td><td></td>' +
        '<td class="num" style="color:var(--red)">' + fmt(totals.cost) + '</td>' +
        '<td class="num" style="color:var(--yellow)">' + fmt(totals.orders) + '</td>' +
        '<td class="num" style="color:var(--green)">' + fmt(totals.gmv) + '</td>' +
        '<td class="num ' + getRoiClass(totals.roi) + '">' + totals.roi + '</td>' +
        '<td class="num">' + fmt(totals.cpo) + '</td>' +
        '<td class="num">' + totals.campaigns + '</td><td></td><td></td>';
    tbody.appendChild(totalTr);
}

function buildRowHTML(aadvid, idx) {
    let shop = shops[aadvid] || {};
    let d = dashGetShopData(aadvid);
    let isLoading = d.status === 'loading';
    let isError = d.status === 'error';

    let billingBadge = d.billingType === 2 ? '<span class="badge badge-postpaid">Trả sau</span>' :
                       d.billingType === 1 ? '<span class="badge badge-prepaid">Trả trước</span>' : '—';
    let statusBadge = isLoading ? '<span class="badge badge-loading">⏳</span>' :
                      isError ? '<span class="badge badge-error">❌</span>' :
                      d.status === 'ok' ? '<span class="badge badge-ok">✅</span>' : '—';

    let thresholdStr = (d.billingType === 2 && d.threshold > 0) ?
        '<span style="color:var(--red)">' + fmtShort(d.thresholdSpent || 0) + '</span>/<span style="color:var(--green)">' + fmtShort(d.threshold) + '</span>' : '—';

    let roi = d.roi || '0';
    let campCount = getCampaignCount(d);

    let displayName = shop.name || d.shopRealName || d.shop_name || aadvid.slice(-6);
    return '<td style="color:var(--text-dim)">' + idx + '</td>' +
        '<td class="shop-name" style="cursor:pointer" data-action="select">' + dashEscapeHtml(displayName) + '</td>' +
        '<td>' + billingBadge + '</td>' +
        '<td class="num">' + (d.balance != null ? fmt(d.balance) : '—') + '</td>' +
        '<td class="num">' + (d.credit != null ? fmt(d.credit) : '—') + '</td>' +
        '<td class="num">' + thresholdStr + '</td>' +
        '<td class="num" style="color:var(--red)">' + (d.totalCost != null ? fmt(d.totalCost) : '—') + '</td>' +
        '<td class="num" style="color:var(--yellow)">' + (d.totalOrders != null ? d.totalOrders : '—') + '</td>' +
        '<td class="num" style="color:var(--green)">' + (d.totalGmv != null ? fmt(d.totalGmv) : '—') + '</td>' +
        '<td class="num ' + getRoiClass(roi) + '">' + (d.totalCost != null ? roi : '—') + '</td>' +
        '<td class="num">' + (d.cpo ? fmt(d.cpo) : '—') + '</td>' +
        '<td class="num">' + (campCount || '—') + '</td>' +
        '<td>' + statusBadge + '</td>' +
        '<td><div class="action-cell">' +
            '<button class="btn-icon" data-action="open" title="Truy cập shop">🔑</button>' +
            '<button class="btn-icon" data-action="refresh" title="Refresh">🔄</button>' +
            '<button class="btn-icon danger" data-action="delete" title="Xóa">🗑</button>' +
        '</div></td>';
}

function attachRowListeners(tr, aadvid) {
    let nameCell = tr.querySelector('[data-action="select"]');
    if (nameCell) nameCell.addEventListener('click', () => selectShop(aadvid));
    let openBtn = tr.querySelector('[data-action="open"]');
    if (openBtn) openBtn.addEventListener('click', () => openShopPage(aadvid));
    let refreshBtn = tr.querySelector('[data-action="refresh"]');
    if (refreshBtn) refreshBtn.addEventListener('click', () => fetchShopMultiAccount(aadvid, { force: true }));
    let deleteBtn = tr.querySelector('[data-action="delete"]');
    if (deleteBtn) deleteBtn.addEventListener('click', () => deleteShop(aadvid));
}

// ===== TOTALS & STATS =====
function calcTotals() {
    let cost = 0, orders = 0, gmv = 0, balance = 0, credit = 0, campaigns = 0;
    let tStrong = 0, tWeak = 0, tFire = 0, tGoodRoi = 0, tLowRoi = 0;
    let listStrong = [], listWeak = [], listFire = [], listGoodRoi = [], listLowRoi = [];
    let cookieErrors = 0, listCookieError = [];

    // STONK V30: Dùng Set để tránh tính trùng nếu 1 Seller ID xuất hiện ở nhiều hàng
    const seenSellers = new Set();

    Object.keys(shops).forEach(aadvid => {
        let d = dashGetShopData(aadvid);
        let shop = shops[aadvid] || {};
        let name = shop.shopRealName || shop.name || aadvid.slice(-6);
        if (d && (d.status === 'error' || d._cacheError)) {
            cookieErrors++;
            listCookieError.push({ name, error: d.error || 'Không lấy được dữ liệu' });
        }
        if (!d || d.status !== 'ok') return;

        // Khôi phục logic cũ: Cộng dồn trực tiếp tất cả shop dựa trên định danh Ads ID
        cost += Number(d.totalCost) || 0;
        orders += Number(d.totalOrders) || 0;
        gmv += Number(d.totalGmv) || 0;
        balance += Number(d.balance) || 0;
        credit += Number(d.credit) || 0;
        const activeCampaigns = (d.campaigns || []).filter(dashIsCampaignActive);
        campaigns += activeCampaigns.length;
        
        let s = getPerfStats(activeCampaigns);
        tStrong += s.strong;
        tWeak += s.weak;
        tFire += s.near_budget;
        tGoodRoi += s.good_roi;
        tLowRoi += s.low_roi;

        if (s.strong > 0) listStrong.push({ name, count: s.strong });
        if (s.weak > 0) listWeak.push({ name, count: s.weak });
        if (s.near_budget > 0) listFire.push({ name, count: s.near_budget });
        if (s.good_roi > 0) listGoodRoi.push({ name, count: s.good_roi });
        if (s.low_roi > 0) listLowRoi.push({ name, count: s.low_roi });
    });
    let roi = cost > 0 ? (gmv / cost).toFixed(2) : '0';
    let cpo = orders > 0 ? Math.round(cost / orders) : 0;
    return { cost, orders, gmv, balance, credit, campaigns, roi, cpo, tStrong, tWeak, tFire, tGoodRoi, tLowRoi, cookieErrors, listStrong, listWeak, listFire, listGoodRoi, listLowRoi, listCookieError };
}

function renderAdsDetail(list) {
    if (!list || list.length === 0) return '';
    list.sort((a, b) => b.count - a.count);
    return list.map(item => `<div><span class="list-count">${Number(item.count) || 0}</span> ${dashEscapeHtml(item.name)}</div>`).join('');
}

function dashEscapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[ch]);
}

function dashSafeImageUrl(value) {
    const raw = String(value || '').trim();
    return /^(https?:|chrome-extension:)/i.test(raw) ? dashEscapeHtml(raw) : '';
}

function renderCookieErrorDetail(list) {
    if (!list || list.length === 0) return '';
    return list
        .sort((a, b) => String(a.name).localeCompare(String(b.name)))
        .map(item => {
            const reason = item.error ? ` — ${item.error}` : '';
            return `<div title="${dashEscapeHtml(item.name + reason)}"><span class="list-count">!</span> ${dashEscapeHtml(item.name)}</div>`;
        })
        .join('');
}

function renderLoadProgress() {
    const total = Math.max(0, Number(fetchAllProgress.total || 0));
    const current = Math.max(0, Number(fetchAllProgress.current || 0));
    const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
    const label = fetchAllProgress.label || (fetchAllProgress.active ? 'Đang tải dữ liệu' : 'Sẵn sàng');
    const shopName = fetchAllProgress.shopName || '';
    const labelEl = document.getElementById('stat-load-progress-label');
    const pctEl = document.getElementById('stat-load-progress-pct');
    const shopEl = document.getElementById('stat-load-progress-shop');
    const fillEl = document.getElementById('stat-load-progress-fill');
    if (labelEl) labelEl.textContent = label;
    if (pctEl) pctEl.textContent = pct + '%';
    if (shopEl) {
        shopEl.textContent = shopName;
        shopEl.title = shopName;
    }
    if (fillEl) fillEl.style.width = pct + '%';
}

function renderCurrentShopStep() {
    const stepEl = document.getElementById('stat-cookie-alert');
    if (!stepEl) return;

    if (fetchAllProgress.active && fetchAllProgress.shopKey) {
        const d = dashGetShopData(fetchAllProgress.shopKey) || {};
        const loadingText = d.loadingText || 'Đang lấy dữ liệu shop hiện tại';
        const loadingPct = Number(d.loadingPct || 0);
        stepEl.textContent = loadingPct > 0 ? `${loadingText} - ${Math.min(100, Math.round(loadingPct))}%` : loadingText;
        stepEl.title = stepEl.textContent;
        return;
    }

    const cacheTime = dashFormatCacheTime(dashboardCacheMeta.loadedAt);
    stepEl.textContent = dashboardCacheMeta.restored ? `Dữ liệu lần quét trước${cacheTime ? ': ' + cacheTime : ''}` : 'Sẵn sàng quét dữ liệu';
    stepEl.title = stepEl.textContent;
}

function updateStats() {
    let t = calcTotals();
    let shopCount = Object.keys(shops).length;
    document.getElementById('stat-shops').textContent = shopCount;
    const campTotalEl = document.getElementById('stat-campaigns');
    if (campTotalEl) campTotalEl.textContent = fmtDots(t.campaigns);
    const cookieErrorEl = document.getElementById('stat-total-cookie-error');
    if (cookieErrorEl) cookieErrorEl.textContent = fmtDots(t.cookieErrors || 0);
    const retryErrorBtn = document.getElementById('btn-retry-cookie-errors');
    if (retryErrorBtn) {
        const count = Number(t.cookieErrors || 0);
        retryErrorBtn.disabled = count === 0 || isFetchingAll;
        retryErrorBtn.textContent = count > 0 ? `↻ ${fmtDots(count)}` : '↻ Lỗi';
        retryErrorBtn.title = count > 0 ? `Load lại ${fmtDots(count)} shop lỗi` : 'Không có shop lỗi cần load lại';
    }
    const cookieErrorDetailEl = document.getElementById('stat-detail-cookie-error');
    if (cookieErrorDetailEl) cookieErrorDetailEl.innerHTML = renderCookieErrorDetail(t.listCookieError);
    renderLoadProgress();
    renderCurrentShopStep();
    document.getElementById('stat-cost').textContent = fmtDots(t.cost);
    document.getElementById('stat-orders').textContent = fmtDots(t.orders);
    document.getElementById('stat-gmv').textContent = fmtDots(t.gmv);
    let roiEl = document.getElementById('stat-roi');
    roiEl.textContent = t.roi;
    roiEl.className = 'stat-chip-val ' + getRoiClass(t.roi);
    document.getElementById('stat-cpo').textContent = fmtDots(t.cpo);
    
    // New stats with visible shop details (Sorted descending)
    document.getElementById('stat-total-strong').textContent = t.tStrong;
    document.getElementById('stat-detail-strong').innerHTML = renderAdsDetail(t.listStrong);

    document.getElementById('stat-total-weak').textContent = t.tWeak;
    document.getElementById('stat-detail-weak').innerHTML = renderAdsDetail(t.listWeak);

    document.getElementById('stat-total-fire').textContent = t.tFire;
    document.getElementById('stat-detail-fire').innerHTML = renderAdsDetail(t.listFire);

    document.getElementById('stat-total-good-roi').textContent = t.tGoodRoi;
    document.getElementById('stat-detail-good-roi').innerHTML = renderAdsDetail(t.listGoodRoi);

    document.getElementById('stat-total-low-roi').textContent = t.tLowRoi;
    document.getElementById('stat-detail-low-roi').innerHTML = renderAdsDetail(t.listLowRoi);
}

// ===== STATUS BAR =====
function setStatus(text) {
    document.getElementById('status-text').textContent = text;
    let now = new Date();
    document.getElementById('status-time').textContent =
        now.toLocaleDateString('vi-VN') + ' ' + now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

// ===== EVENT LISTENERS =====

// Sort (table view)
document.querySelector('#shop-table thead').addEventListener('click', (e) => {
    let th = e.target.closest('th');
    if (!th || !th.dataset.col || th.dataset.col === 'index') return;
    if (sortCol === th.dataset.col) sortAsc = !sortAsc;
    else { sortCol = th.dataset.col; sortAsc = false; }
    document.querySelectorAll('#shop-table th').forEach(h => h.classList.remove('sorted'));
    th.classList.add('sorted');
    renderTable();
});

// Drag & Drop
// Drag & Drop
let fileInput = document.getElementById('file-input');
fileInput.addEventListener('change', (e) => {
    importFiles(e.target.files);
    e.target.value = '';
});

// Buttons
document.getElementById('btn-retry-cookie-errors')?.addEventListener('click', () => fetchFailedShops());

document.getElementById('btn-export')?.addEventListener('click', () => {
    let dataList = Object.values(shops);
    if (!dataList || dataList.length === 0) return showToast('❌ Không có dữ liệu cấu hình shop để export!');

    // Chuyển đổi dữ liệu PHẲNG (Flatten) thành dạng LỒNG (Nested Standard JSON) cho từng shop
    let nestedList = dataList.map(s => {
        return {
            version: s.version || '42',
            exportedAt: s.exportedAt || new Date().toISOString(),
            shop: {
                name: s.name || '',
                aadvid: s.aadvid || '',
                oec_seller_id: s.oec_seller_id || '',
                seller_id: s.seller_id || '',
                bc_id: s.bc_id || '',
                uid: s.uid || '',
                // Inlcude metrics in nested shop object if they were part of the flattened structure
                totalCost: s.totalCost,
                totalGmv: s.totalGmv,
                totalOrders: s.totalOrders,
                roi: s.roi,
                cpo: s.cpo,
                balance: s.balance,
                credit: s.credit,
                threshold: s.threshold
            },
            cookies: s.cookies || []
        };
    });

    let blob = new Blob([JSON.stringify(nestedList, null, 2)], { type: 'application/json' });
    let url = URL.createObjectURL(blob);
    let a = document.createElement('a');
    a.href = url;
    a.download = `stonk_all_shops_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    showToast('📤 Đã export ' + nestedList.length + ' shop thành công!');
});

// Open Seller button
document.getElementById('btn-open-seller')?.addEventListener('click', () => {
    let now = new Date();
    let startTs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).getTime();
    let endTs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).getTime();
    chrome.tabs.create({ url: `https://seller-vn.tiktok.com/ads-creation/dashboard?type=product&shop_region=VN&list_order_field=cost&list_order_type=descend&list_status=delivery_ok&list_start_date=${startTs}&list_end_date=${endTs}`, active: true });
});

// View toggle
document.getElementById('btn-view-cards')?.addEventListener('click', () => {
    viewMode = 'cards';
    document.getElementById('btn-view-cards').classList.add('active');
    document.getElementById('btn-view-table').classList.remove('active');
    renderAll();
});
document.getElementById('btn-view-table')?.addEventListener('click', () => {
    viewMode = 'table';
    document.getElementById('btn-view-table').classList.add('active');
    document.getElementById('btn-view-cards').classList.remove('active');
    renderAll();
});

// Campaign panel close & refresh
document.getElementById('camp-panel-close')?.addEventListener('click', () => closeCampPanel());
document.getElementById('camp-panel-refresh')?.addEventListener('click', () => {
    if (activeShop) fetchShop(activeShop);
});

// ===== AUTO-REFRESH =====
let autoRefreshMinutes = 0; // Mặc định TẮT — tránh nhảy shop khi inject cookie
function startAutoRefresh() {
    if (refreshTimer) clearInterval(refreshTimer);
    if (autoRefreshMinutes <= 0) return;
    refreshTimer = setInterval(() => {
        if (Object.keys(shops).length > 0) {
            console.log(`[Dashboard] Auto-refreshing (${autoRefreshMinutes}m)...`);
            fetchAll();
        }
    }, autoRefreshMinutes * 60 * 1000);
}

document.getElementById('sel-auto-refresh')?.addEventListener('change', (e) => {
    autoRefreshMinutes = parseInt(e.target.value) || 0;
    startAutoRefresh();
    if (autoRefreshMinutes > 0) {
        showToast(`✅ Đã bật Tự động tải lại: ${autoRefreshMinutes} phút`);
    } else {
        showToast('⏸ Đã tắt tự động tải lại');
    }
});

// ===== INIT =====
loadShops(() => {
    renderAll();
    setStatus('Sẵn sàng — ' + Object.keys(shops).length + ' shops — Bấm 🔄 để tải dữ liệu');

    // AUTO-FETCH TẮT mặc định: tránh inject cookie làm nhảy shop trên trang seller
    // Người dùng BẤM NÚT REFRESH để load thủ công
    // startAutoRefresh() cũng không chạy vì autoRefreshMinutes = 0

    // Auto-switch sang tab Report nếu URL có ?tab=report
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('tab') === 'report') {
        switchMainTab('report');
    }
});

// ══════════════════════════════════════════════
// STONK AI GMV TAB SWITCHING SYSTEM
// ══════════════════════════════════════════════
// Listener cho tin nhắn từ Extension Popup (SSO/Auth)
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.action === 'STONK_AUTH_UPDATED') {
        console.log('[DASH] 🔐 Auth updated, refreshing dashboard UI...');
        initDashAuth(); // Re-run auth check and hide overlay
    }
});

function switchMainTab(tabName) {
    console.log('[Dashboard] Switching to tab:', tabName);
    const panels = {
        'main': document.getElementById('panel-main'),
        'report': document.getElementById('panel-report'),
        'admin': document.getElementById('panel-admin')
    };
    const buttons = {
        'main': document.getElementById('tab-btn-main'),
        'report': document.getElementById('tab-btn-report'),
        'admin': document.getElementById('tab-btn-admin')
    };

    // Hide all panels, deactivate all buttons
    Object.values(panels).forEach(p => { if (p) p.style.display = 'none'; });
    Object.values(buttons).forEach(b => { if (b) b.classList.remove('active'); });

    // Show active
    if (panels[tabName]) panels[tabName].style.display = 'block';
    if (buttons[tabName]) buttons[tabName].classList.add('active');

    // Show/hide search bar chỉ ở tab report
    const searchWrap = document.getElementById('rp-search-wrap');
    if (searchWrap) {
        if (tabName === 'report') {
            searchWrap.style.display = 'flex';
            // Cập nhật count khi vào tab
            setTimeout(() => {
                const cards = document.querySelectorAll('#rp-shop-list .shop-card');
                const countEl = document.getElementById('rp-search-count');
                if (countEl && cards.length) countEl.textContent = cards.length + ' shop';
            }, 200);
        } else {
            searchWrap.style.display = 'none';
            // Reset search khi rời tab
            const inp = document.getElementById('rp-shop-search');
            if (inp) { inp.value = ''; if (typeof rpFilterShops === 'function') rpFilterShops(''); }
        }
    }
}

document.getElementById('tab-btn-main')?.addEventListener('click', () => switchMainTab('main'));
document.getElementById('tab-btn-report')?.addEventListener('click', () => switchMainTab('report'));
document.getElementById('tab-btn-admin')?.addEventListener('click', () => {
    switchMainTab('admin');
    dashCheckRemoteSession({ force: true });
    fetchAdminUserList();
});

// Admin Tab Listeners
document.getElementById('btn-admin-refresh-users')?.addEventListener('click', fetchAdminUserList);
function dashEnsureAdminNoticeButton() {
    const addBtn = document.getElementById('btn-admin-add-user-toggle');
    if (!addBtn) return;
    if (!document.getElementById('btn-admin-create-notice')) {
        const btn = document.createElement('button');
        btn.id = 'btn-admin-create-notice';
        btn.className = addBtn.className || 'btn btn-primary';
        btn.textContent = '📣 Gửi thông báo';
        btn.style.marginLeft = '8px';
        btn.addEventListener('click', adminPromptCreateNotice);
        addBtn.parentElement?.insertBefore(btn, addBtn);
    }
    if (!document.getElementById('btn-admin-manage-notices')) {
        const manageBtn = document.createElement('button');
        manageBtn.id = 'btn-admin-manage-notices';
        manageBtn.className = addBtn.className || 'btn btn-secondary';
        manageBtn.textContent = '📋 Quản lý thông báo';
        manageBtn.style.marginLeft = '8px';
        manageBtn.addEventListener('click', adminShowNoticeManager);
        addBtn.parentElement?.insertBefore(manageBtn, addBtn);
    }
}
dashEnsureAdminNoticeButton();
bindAdminCreateUserButton();

// Nút Refresh All thủ công
document.getElementById('btn-refresh')?.addEventListener('click', () => {
    console.log('[Dashboard] Manual Refresh All triggered');
    fetchAll();
});

// ===== SORTING FUNCTIONS (DASHBOARD) =====
function dashGetShopData(key) {
    const shop = shops[key] || {};
    const dataKey = dashGetShopDataKey(key, shop);
    const aadvid = shop.aadvid || key;
    if (shopData[dataKey]) return shopData[dataKey];
    if (shopData[key]) return shopData[key];
    if (shopData[shop.oec_seller_id]) return shopData[shop.oec_seller_id];
    if (shopData[shop.seller_id]) return shopData[shop.seller_id];
    if (!dashAadvidIsShared(aadvid, key) && shopData[aadvid]) return shopData[aadvid];
    return {};
}

function dashGetShopMetrics(key) {
    const shop = shops[key] || {};
    const d = dashGetShopData(key);
    const cost = Number(d.totalCost) || 0;
    const gmv = Number(d.totalGmv) || 0;
    const orders = Number(d.totalOrders) || 0;
    const roi = Number(d.roi) || (cost > 0 ? gmv / cost : 0);
    const fetchedAt = Number(d.fetchedAt) || 0;
    const activeScore = (cost > 0 ? 1 : 0) * 1e12 + gmv * 10 + orders * 100000 + roi * 1000 + fetchedAt / 1e9;
    return {
        name: (shop.shopRealName || shop.name || key || '').toLowerCase(),
        hasData: d.status === 'ok',
        billingType: Number(d.billingType) || 0,
        balance: Number(d.balance) || 0,
        credit: Number(d.credit) || 0,
        threshold: Number(d.threshold) || 0,
        totalCost: cost,
        totalGmv: gmv,
        totalOrders: orders,
        roi,
        cpo: orders > 0 ? Math.round(cost / orders) : 0,
        active: activeScore
    };
}

function dashCompareByCurrentSort(a, b) {
    let mA = dashGetShopMetrics(a);
    let mB = dashGetShopMetrics(b);
    let criteria = currentDashSort || 'name';
    if (criteria === 'name') return mA.name.localeCompare(mB.name, 'vi');
    if (mA.hasData !== mB.hasData) return mA.hasData ? -1 : 1;
    if (!mA.hasData && !mB.hasData) return mA.name.localeCompare(mB.name, 'vi');
    if (criteria === 'active') return mB.active - mA.active || mA.name.localeCompare(mB.name, 'vi');
    if (criteria === 'gmv') return mB.totalGmv - mA.totalGmv || mA.name.localeCompare(mB.name, 'vi');
    if (criteria === 'roi') return mB.roi - mA.roi || mB.totalGmv - mA.totalGmv || mA.name.localeCompare(mB.name, 'vi');
    if (criteria === 'orders') return mB.totalOrders - mA.totalOrders || mB.totalGmv - mA.totalGmv || mA.name.localeCompare(mB.name, 'vi');
    return mA.name.localeCompare(mB.name, 'vi');
}

function dashSortBy(criteria) {
    console.log(`[Dashboard] Sorting by ${criteria}...`);
    currentDashSort = criteria;
    // Toggle active class on buttons
    ['name', 'active', 'gmv', 'roi', 'orders'].forEach(c => {
        document.getElementById(`btn-sort-${c}`)?.classList.toggle('active', c === criteria);
    });

    renderAll();
}

document.getElementById('btn-sort-name')?.addEventListener('click', () => dashSortBy('name'));
document.getElementById('btn-sort-active')?.addEventListener('click', () => dashSortBy('active'));
document.getElementById('btn-sort-activity')?.addEventListener('click', () => dashSortBy('active'));
document.getElementById('btn-sort-gmv')?.addEventListener('click', () => dashSortBy('gmv'));
document.getElementById('btn-sort-roi')?.addEventListener('click', () => dashSortBy('roi'));
document.getElementById('btn-sort-orders')?.addEventListener('click', () => dashSortBy('orders'));

// ===== SORTING FUNCTIONS (REPORT TAB) =====
let currentRpSort = 'name';
function rpSortBy(criteria) {
    console.log(`[Report] Sorting by ${criteria}...`);
    currentRpSort = criteria;
    // Toggle active class
    ['name', 'active', 'gmv', 'roi', 'orders'].forEach(c => {
        document.getElementById(`btn-rp-sort-${c}`)?.classList.toggle('active', c === criteria);
    });
    if (typeof renderReportShopList === 'function') renderReportShopList();
}

document.getElementById('btn-rp-sort-name')?.addEventListener('click', () => rpSortBy('name'));
document.getElementById('btn-rp-sort-active')?.addEventListener('click', () => rpSortBy('active'));
document.getElementById('btn-rp-sort-gmv')?.addEventListener('click', () => rpSortBy('gmv'));
document.getElementById('btn-rp-sort-roi')?.addEventListener('click', () => rpSortBy('roi'));
document.getElementById('btn-rp-sort-orders')?.addEventListener('click', () => rpSortBy('orders'));

function initializeDefaultURLs() {
    const defaultSheetURL = 'https://docs.google.com/spreadsheets/d/';
    const defaultTelegramURL = 'https://t.me/';
    const defaultZaloURL = 'https://zalo.me/';

    const elSheet = document.getElementById('sheet-url');
    const elTg = document.getElementById('telegram-url');
    const elZalo = document.getElementById('zalo-url');

    if (elSheet) elSheet.value = defaultSheetURL;
    if (elTg) elTg.value = defaultTelegramURL;
    if (elZalo) elZalo.value = defaultZaloURL;

    console.log('Default URLs initialization check complete.');
}

// --- ALERT SETTINGS LOGIC ---
function dashInferAlertChannelMode(savedAlert, channel) {
    const modeKey = channel === 'tg' ? 'tgMode' : 'zaloMode';
    if (['default', 'manual', 'off'].includes(savedAlert?.[modeKey])) return savedAlert[modeKey];
    if (channel === 'tg') {
        const hasManual = Boolean(savedAlert?.tgToken || savedAlert?.tgChatId || savedAlert?.tgChatId2);
        const onlyDefault = (!savedAlert?.tgToken || savedAlert.tgToken === DASH_DEFAULT_TG_TOKEN)
            && (!savedAlert?.tgChatId || savedAlert.tgChatId === DASH_DEFAULT_TG_CHAT_ID || savedAlert.tgChatId === DASH_OLD_DEFAULT_TG_CHAT_ID)
            && (!savedAlert?.tgChatId2 || savedAlert.tgChatId2 === DASH_DEFAULT_TG_CHAT_ID_2);
        return hasManual && !onlyDefault ? 'manual' : 'default';
    }
    const hasManual = Boolean(savedAlert?.zaloUser || savedAlert?.zaloGroup || (savedAlert?.zaloServer && dashNormalizeZaloServer(savedAlert.zaloServer) !== DASH_DEFAULT_ZALO_SERVER));
    return hasManual ? 'manual' : 'default';
}

function dashSetAlertInputState(channel, mode) {
    const ids = channel === 'tg'
        ? ['alert-tg-token', 'alert-tg-chatid', 'alert-tg-chatid2']
        : ['alert-zalo-server', 'alert-zalo-user', 'alert-zalo-group'];
    const disabled = mode !== 'manual';
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.disabled = disabled;
        el.style.opacity = disabled ? '0.55' : '1';
    });
    if (channel === 'tg' && mode === 'default') {
        document.getElementById('alert-tg-token').value = DASH_DEFAULT_ZALO_LABEL;
        document.getElementById('alert-tg-chatid').value = DASH_DEFAULT_ZALO_LABEL;
        document.getElementById('alert-tg-chatid2').value = DASH_DEFAULT_ZALO_LABEL;
    }
    if (channel === 'tg' && mode === 'off') {
        document.getElementById('alert-tg-token').value = '';
        document.getElementById('alert-tg-chatid').value = '';
        document.getElementById('alert-tg-chatid2').value = '';
    }
    if (channel === 'zalo' && mode === 'default') {
        document.getElementById('alert-zalo-server').value = DASH_DEFAULT_ZALO_LABEL;
        document.getElementById('alert-zalo-user').value = '';
        document.getElementById('alert-zalo-group').value = '';
        document.getElementById('alert-zalo-user').placeholder = 'Theo cấu hình Zalo chung';
        document.getElementById('alert-zalo-group').placeholder = 'Theo cấu hình Zalo chung';
    }
    if (channel === 'zalo' && mode === 'off') {
        document.getElementById('alert-zalo-server').value = '';
        document.getElementById('alert-zalo-user').value = '';
        document.getElementById('alert-zalo-group').value = '';
    }
}

function dashBindAlertModeControls() {
    const tgMode = document.getElementById('alert-tg-mode');
    const zaloMode = document.getElementById('alert-zalo-mode');
    tgMode?.addEventListener('change', () => dashSetAlertInputState('tg', tgMode.value));
    zaloMode?.addEventListener('change', () => dashSetAlertInputState('zalo', zaloMode.value));
}

async function openAlertSettingsModal() {
    const modal = document.getElementById('modal-alert-settings');
    if (!modal) return;

    // Load current config from storage to ensure we have latest
    const store = await chrome.storage.local.get([STORAGE_ALERT_CONFIG, STORAGE_QUICK_RECAP_LAST]);
    const savedAlert = store[STORAGE_ALERT_CONFIG] || {};

    alertConfig = { ...alertConfig, ...savedAlert };
    alertConfig.tgMode = dashInferAlertChannelMode(savedAlert, 'tg');
    alertConfig.zaloMode = dashInferAlertChannelMode(savedAlert, 'zalo');
    alertConfig.tgToken = dashNormalizeDefaultText(alertConfig.tgToken, DASH_DEFAULT_TG_TOKEN);
    alertConfig.tgChatId = dashNormalizeDefaultText(alertConfig.tgChatId, DASH_DEFAULT_TG_CHAT_ID);
    alertConfig.tgChatId2 = dashNormalizeDefaultText(alertConfig.tgChatId2, DASH_DEFAULT_TG_CHAT_ID_2);
    alertConfig.zaloServer = dashNormalizeZaloServer(alertConfig.zaloServer);

    // Set UI values
    document.getElementById('alert-recap-enabled').checked = !!alertConfig.recapEnabled;
    document.getElementById('alert-recap-times').value = normalizeRecapTimes(alertConfig.recapTimes || '11:45, 23:15');
    document.getElementById('alert-report-note-text').value = String(alertConfig.reportNoteText || '');
    const reportNoteDays = Array.isArray(alertConfig.reportNoteDays)
        ? alertConfig.reportNoteDays.map(String)
        : ['6', '0'];
    document.querySelectorAll('.alert-report-note-day input').forEach(input => {
        input.checked = reportNoteDays.includes(String(input.value));
    });
    document.getElementById('alert-tg-mode').value = alertConfig.tgMode || 'default';
    document.getElementById('alert-zalo-mode').value = alertConfig.zaloMode || 'default';
    document.getElementById('alert-tg-token').value = dashDisplayDefaultText(alertConfig.tgToken || DASH_DEFAULT_TG_TOKEN, DASH_DEFAULT_TG_TOKEN);
    document.getElementById('alert-tg-chatid').value = dashDisplayDefaultText(alertConfig.tgChatId || DASH_DEFAULT_TG_CHAT_ID, DASH_DEFAULT_TG_CHAT_ID);
    document.getElementById('alert-tg-chatid2').value = dashDisplayDefaultText(alertConfig.tgChatId2 || DASH_DEFAULT_TG_CHAT_ID_2, DASH_DEFAULT_TG_CHAT_ID_2);
    document.getElementById('alert-zalo-server').value = dashDisplayZaloServer(alertConfig.zaloServer || DASH_DEFAULT_ZALO_SERVER);
    document.getElementById('alert-zalo-user').value = alertConfig.zaloUser || '';
    document.getElementById('alert-zalo-group').value = alertConfig.zaloGroup || '';
    dashSetAlertInputState('tg', alertConfig.tgMode || 'default');
    dashSetAlertInputState('zalo', alertConfig.zaloMode || 'default');
    renderQuickRecapLastState(store[STORAGE_QUICK_RECAP_LAST]);

    const btn = document.getElementById('btn-open-alerts');
    const rect = btn?.getBoundingClientRect();
    modal.classList.add('alert-popover');
    modal.style.display = 'block';
    if (rect) {
        const width = Math.min(460, window.innerWidth - 24);
        const left = Math.max(12, Math.min(window.innerWidth - width - 12, rect.right - width));
        modal.style.setProperty('--alert-popover-top', `${Math.round(rect.bottom + 8)}px`);
        modal.style.setProperty('--alert-popover-left', `${Math.round(left)}px`);
        modal.style.setProperty('--alert-popover-width', `${Math.round(width)}px`);
    }
}

async function saveAlertSettings() {
    const recapTimes = normalizeRecapTimes(document.getElementById('alert-recap-times').value.trim());
    const tgMode = document.getElementById('alert-tg-mode')?.value || 'default';
    const zaloMode = document.getElementById('alert-zalo-mode')?.value || 'default';
    const reportNoteDays = Array.from(document.querySelectorAll('.alert-report-note-day input:checked'))
        .map(input => String(input.value));
    alertConfig = {
        ...alertConfig,
        recapEnabled: document.getElementById('alert-recap-enabled').checked,
        recapTimes,
        reportNoteText: document.getElementById('alert-report-note-text').value.trim(),
        reportNoteDays,
        tgMode,
        zaloMode,
        tgToken: tgMode === 'manual' ? dashNormalizeDefaultText(document.getElementById('alert-tg-token').value, DASH_DEFAULT_TG_TOKEN) : '',
        tgChatId: tgMode === 'manual' ? dashNormalizeDefaultText(document.getElementById('alert-tg-chatid').value, DASH_DEFAULT_TG_CHAT_ID) : '',
        tgChatId2: tgMode === 'manual' ? dashNormalizeDefaultText(document.getElementById('alert-tg-chatid2').value.trim(), DASH_DEFAULT_TG_CHAT_ID_2) : '',
        zaloServer: zaloMode === 'manual' ? dashNormalizeZaloServer(document.getElementById('alert-zalo-server').value) : '',
        zaloUser: zaloMode === 'manual' ? document.getElementById('alert-zalo-user').value.trim() : '',
        zaloGroup: zaloMode === 'manual' ? document.getElementById('alert-zalo-group').value.trim() : ''
    };

    await chrome.storage.local.set({ [STORAGE_ALERT_CONFIG]: alertConfig });
    const modal = document.getElementById('modal-alert-settings');
    if (modal) modal.style.display = 'none';
    showToast('✅ Đã lưu cấu hình hạ tầng thông báo!');
}

async function sendQuickRecapNowFromDashboard() {
    const recapTimes = normalizeRecapTimes(document.getElementById('alert-recap-times')?.value || alertConfig.recapTimes || '');
    const tgMode = document.getElementById('alert-tg-mode')?.value || alertConfig.tgMode || 'default';
    const zaloMode = document.getElementById('alert-zalo-mode')?.value || alertConfig.zaloMode || 'default';
    const reportNoteDays = Array.from(document.querySelectorAll('.alert-report-note-day input:checked'))
        .map(input => String(input.value));
    alertConfig = {
        ...alertConfig,
        recapEnabled: document.getElementById('alert-recap-enabled')?.checked || false,
        recapTimes,
        reportNoteText: document.getElementById('alert-report-note-text')?.value.trim() || '',
        reportNoteDays,
        tgMode,
        zaloMode,
        tgToken: tgMode === 'manual' ? dashNormalizeDefaultText(document.getElementById('alert-tg-token')?.value, DASH_DEFAULT_TG_TOKEN) : '',
        tgChatId: tgMode === 'manual' ? dashNormalizeDefaultText(document.getElementById('alert-tg-chatid')?.value, DASH_DEFAULT_TG_CHAT_ID) : '',
        tgChatId2: tgMode === 'manual' ? dashNormalizeDefaultText(document.getElementById('alert-tg-chatid2')?.value.trim() || '', DASH_DEFAULT_TG_CHAT_ID_2) : '',
        zaloServer: zaloMode === 'manual' ? dashNormalizeZaloServer(document.getElementById('alert-zalo-server')?.value) : '',
        zaloUser: zaloMode === 'manual' ? document.getElementById('alert-zalo-user')?.value.trim() || '' : '',
        zaloGroup: zaloMode === 'manual' ? document.getElementById('alert-zalo-group')?.value.trim() || '' : ''
    };
    await chrome.storage.local.set({ [STORAGE_ALERT_CONFIG]: alertConfig });

    showToast('⏳ Đang gửi quick recap...');
    chrome.runtime.sendMessage({ action: 'send_quick_recap_now' }, (response) => {
        if (chrome.runtime.lastError) {
            showToast(`❌ Lỗi: ${chrome.runtime.lastError.message}`);
            return;
        }
        if (response?.ok) {
            const channelWarn = [];
            if (!response.telegram && response.telegramError && response.telegramError !== 'Thiếu Telegram recap') {
                channelWarn.push(`TG lỗi: ${response.telegramError}`);
            }
            if (!response.zalo && response.zaloError && response.zaloError !== 'Thiếu Zalo recap') {
                channelWarn.push(`Zalo lỗi: ${response.zaloError}`);
            }
            if (channelWarn.length) {
                showToast(`⚠️ Recap có kênh lỗi: ${channelWarn.join(' | ')}`);
            } else {
                showToast(response.partial
                    ? `⚠️ Recap đã gửi, còn lỗi ${response.failedShops || 0} shop`
                    : `✅ Recap OK: ${response.sentShops || 0} shop`);
            }
        } else {
            showToast(`⚠️ ${response?.error || 'Không gửi được quick recap'}`);
        }
        chrome.storage.local.get(STORAGE_QUICK_RECAP_LAST, (data) => {
            renderQuickRecapLastState(data[STORAGE_QUICK_RECAP_LAST]);
        });
    });
}

window.onload = function() {
    initializeDefaultURLs();
};
// ══════════════════════════════════════════════
// STONK AI GMV — QUẢN LÝ SHOP & SYNC CLOUD
// ══════════════════════════════════════════════

// 1. Quản lý hiển thị Shop
function openManageShopsModal() {
    const modal = document.getElementById('modal-manage-shops');
    const container = document.getElementById('manage-shops-list');
    if (!modal || !container) return;

    container.innerHTML = shopOrder.map(key => {
        const s = shops[key];
        if (!s) return '';
        return `
            <div style="display:flex;align-items:center;gap:12px;padding:10px;background:rgba(255,255,255,0.03);border:1px solid rgba(82,43,133,0.3);border-radius:10px;">
                <label style="flex:1;display:flex;align-items:center;gap:12px;cursor:pointer">
                    <input type="checkbox" class="manage-shop-check" data-key="${dashEscapeHtml(key)}" ${!s.hidden ? 'checked' : ''} style="width:16px;height:16px">
                    <div style="flex:1">
                        <div style="font-size:13px;font-weight:700;color:#fff">${dashEscapeHtml(s.name)}</div>
                        <div style="font-size:10px;color:#7c6fa0">${dashEscapeHtml(s.aadvid || key)}</div>
                    </div>
                </label>
                <button class="btn btn-sm btn-ghost btn-manage-delete-local" data-key="${dashEscapeHtml(key)}" title="Chỉ xóa khỏi máy này" style="color:#f97316;padding:4px 8px;font-size:13px">🗑</button>
                <button class="btn btn-sm btn-ghost btn-manage-delete-cloud" data-key="${dashEscapeHtml(key)}" title="Xóa khỏi Cloud & máy này" style="color:#ef4444;padding:4px 8px;font-size:13px">☁️🗑</button>
            </div>
        `;
    }).join('');

    // Bind click cho nút xóa local / cloud
    container.querySelectorAll('.btn-manage-delete-local').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const key = btn.dataset.key;
            adminDeleteLocalShop(key);
        });
    });
    container.querySelectorAll('.btn-manage-delete-cloud').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const key = btn.dataset.key;
            adminDeleteCloudShop(key);
        });
    });

    modal.style.display = 'flex';
}

async function saveManageShops() {
    const checks = document.querySelectorAll('.manage-shop-check');
    checks.forEach(cb => {
        const key = cb.dataset.key;
        if (shops[key]) shops[key].hidden = !cb.checked;
    });
    await saveShops();
    document.getElementById('modal-manage-shops').style.display = 'none';
    renderAll();
    showToast('✅ Đã cập nhật cài đặt hiển thị!');
    if (await dashGetAutoSyncEnabled()) doSyncCloud(true);
}

// 2. Đồng bộ Cloud (Enterprise)
async function doSyncCloud(isAuto = false) {
    const sess = await checkDashAuth();
    if (!sess) return isAuto ? null : showToast('⚠️ Bạn cần đăng nhập để đồng bộ!');
    if (isAuto && !(await dashGetAccountCloudSyncEnabled())) {
        console.log('[Sync] Auto-upload skipped because account cloud sync is disabled.');
        return null;
    }

    const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
    
    // Gom dữ liệu cấu hình từ report.js (stonk_rp_config)
    const store = await chrome.storage.local.get(['stonk_rp_config']);
    const rpConfig = store.stonk_rp_config || {};

    // STONK V30: Chuẩn hóa dữ liệu lồng nhau (Wrap) trước khi đẩy lên Cloud
    // Đảm bảo server luôn thấy node "shop" để merge metrics (GMV/Cost) chính xác
    const wrappedShops = {};
    Object.keys(shops).forEach(k => {
        const s = shops[k];
        wrappedShops[k] = {
            shop: { ...s },
            cookies: s.cookies || [],
            version: s.version || '42',
            exportedAt: s.exportedAt || new Date().toISOString()
        };
        // Xóa cookies khỏi node shop để tránh trùng lặp dữ liệu lớn
        if (wrappedShops[k].shop.cookies) delete wrappedShops[k].shop.cookies;
    });

    const payload = {
        username: sess.username,
        token: sess.token,
        shops: wrappedShops,
        order: shopOrder,
        rp_config: rpConfig,
        uploaded_at: new Date().toISOString()
    };

    if (!isAuto) showToast('⏳ Đang đẩy dữ liệu lên Cloud...');

    try {
        const resp = await fetch(`${syncUrl}/api/upload`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const res = await resp.json();
        if (res.ok) {
            if (!isAuto) showToast('✅ Đồng bộ Cloud thành công!');
            else console.log('[Sync] Auto-sync success');
        } else {
            throw new Error(res.error || 'Server error');
        }
    } catch (e) {
        if (!isAuto) showToast('❌ Lỗi đồng bộ: ' + e.message);
    }
}

async function doDownloadCloud() {
    const sess = await checkDashAuth();
    if (!sess) return showToast('⚠️ Bạn cần đăng nhập để tải dữ liệu!');

    const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
    showToast('⏳ Đang tải dữ liệu từ Cloud...');

    try {
        const url = `${syncUrl}/api/download?username=${encodeURIComponent(sess.username)}&token=${encodeURIComponent(sess.token)}`;
        const resp = await fetch(url, {
            method: 'GET',
            headers: { 'Accept': 'application/json' }
        });
        const res = await resp.json();
        if (res.ok) {
            // Cập nhật local - Chuẩn hóa dữ liệu từ Cloud (nếu lồng nhau -> làm phẳng)
            // STONK V30: Ưu tiên dữ liệu Cloud tuyệt đối, ghi đè và xóa cache cũ
            let rawShops = res.shops || {};
            
            // Xóa cache metrics cũ để tránh trộn số liệu
            const oldKeys = Object.keys(shops);
            for (const key of oldKeys) {
                if (rawShops[key]) {
                    await chrome.storage.local.remove(['stonk_rp_data_' + key, 'stonk_dash_data_' + key]);
                }
            }

            // Ghi đè dữ liệu mới
            shops = {};
            Object.keys(rawShops).forEach(key => {
                upsertShopRecord(rawShops[key], key);
            });

            // === FIX: Deduplicate theo seller_id — 1 seller_id chỉ giữ 1 entry mới nhất ===
            const seenSellerIds = new Map(); // seller_id -> shopKey
            const dupKeys = [];
            Object.entries(shops).forEach(([shopKey, s]) => {
                const sid = getShopCanonicalKey(s, shopKey);
                if (!sid) return; // không có seller_id → không dedup
                if (seenSellerIds.has(sid)) {
                    // So sánh thời gian import — giữ cái mới nhất
                    const existingKey = seenSellerIds.get(sid);
                    const existingAt = shops[existingKey]?.importedAt || shops[existingKey]?.exportedAt || 0;
                    const currentAt = s.importedAt || s.exportedAt || 0;
                    if (currentAt >= existingAt) {
                        dupKeys.push(existingKey); // xóa cái cũ
                        seenSellerIds.set(sid, shopKey);
                    } else {
                        dupKeys.push(shopKey); // xóa cái hiện tại (cũ hơn)
                    }
                } else {
                    seenSellerIds.set(sid, shopKey);
                }
            });
            if (dupKeys.length > 0) {
                console.log('[Stonk] Xóa', dupKeys.length, 'shop trùng seller_id:', dupKeys);
                dupKeys.forEach(k => delete shops[k]);
                showToast(`🗑️ Đã xóa ${dupKeys.length} shop trùng, giữ phiên bản mới nhất`);
            }
            
            shopOrder = (res.order || Object.keys(shops))
                .map(k => Object.keys(shops).find(x => x === k || shops[x].aadvid === k || shops[x].seller_id === k || shops[x].oec_seller_id === k) || k)
                .filter((k, idx, arr) => shops[k] && arr.indexOf(k) === idx); // Lọc bỏ key đã xóa

            if (res.rp_config) {
                await chrome.storage.local.set({ stonk_rp_config: res.rp_config });
            }
            await saveShops();
            renderAll();
            showToast(`✅ Đã tải ${Object.keys(shops).length} shop từ Cloud (${res.role || 'user'})`);
        } else {
            showToast('❌ Lỗi: ' + (res.error || 'Unknown'));
        }
    } catch (e) {
        showToast('❌ Lỗi kết nối server: ' + e.message);
    }
}

// 3. Xử lý Import bulk (Restored from V25)
async function importFiles(files) {
    const jsonFiles = Array.from(files).filter(f => f.name.endsWith('.json'));
    let count = 0;
    let processed = 0;

    if (jsonFiles.length === 0) {
        showToast('⚠️ Không tìm thấy file .json hợp lệ');
        return;
    }

    jsonFiles.forEach(f => {
        let reader = new FileReader();
        reader.onload = (e) => {
            processed++;
            try {
                let json = JSON.parse(e.target.result);
                // Xử lý cả file đơn và mảng shop
                const items = Array.isArray(json) ? json : [json];
                
                items.forEach(data => {
                    const key = upsertShopRecord(data, data.shop?.aadvid || data.aadvid || f.name);
                    if (key) count++;
                });
            } catch (err) {
                console.error('Import error for ' + f.name, err);
            }

            if (processed === jsonFiles.length) {
                if (count > 0) {
                    saveShops();
                    renderAll();
                    showToast(`✅ Thành công! Đã nhập ${count} shop(s)`);
                    if (typeof renderReportShopList === 'function') renderReportShopList();
                    setTimeout(() => fetchAll(), 800);
                } else {
                    showToast('❌ Không có shop hợp lệ nào được nhập');
                }
            }
        };
        reader.readAsText(f);
    });
}

// Wire up events
document.addEventListener('DOMContentLoaded', async () => {
    await initDashboardTheme();
    window.addEventListener('focus', () => {
        const now = Date.now();
        if (now - dashLastFocusSessionCheckAt < 30000) return;
        dashLastFocusSessionCheckAt = now;
        dashCheckRemoteSession({ force: true });
    });

    // === SEARCH BAR REPORT TAB ===
    const searchInp = document.getElementById('rp-shop-search');
    const searchClear = document.getElementById('rp-shop-search-clear');
    if (searchInp) {
        searchInp.addEventListener('input', () => {
            if (typeof rpFilterShops === 'function') rpFilterShops(searchInp.value);
        });
        searchInp.addEventListener('focus', () => {
            searchInp.style.borderColor = 'rgba(99,102,241,0.9)';
        });
        searchInp.addEventListener('blur', () => {
            searchInp.style.borderColor = 'rgba(99,102,241,0.35)';
        });
    }
    if (searchClear) {
        searchClear.addEventListener('click', () => {
            if (searchInp) searchInp.value = '';
            if (typeof rpFilterShops === 'function') rpFilterShops('');
        });
    }

    // Check auto-sync setting: mặc định bật, user tắt thì tuyệt đối không auto-upload cookie lên Cloud.
    const store = await chrome.storage.local.get(AUTO_SYNC_KEY);
    configSyncEnabled = store[AUTO_SYNC_KEY] !== false;
    const chk = document.getElementById('check-auto-sync-cloud');
    if (chk) {
        chk.checked = configSyncEnabled;
        chk.addEventListener('change', async (e) => {
            await dashSetAutoSyncEnabled(e.target.checked, (await checkDashAuth())?.username || '');
            showToast(configSyncEnabled ? '✅ Đã bật tự động đồng bộ Cloud' : '🔕 Đã tắt tự động đồng bộ Cloud');
        });
    }

    document.getElementById('btn-manage-shops')?.addEventListener('click', openManageShopsModal);
    document.getElementById('btn-rp-manage-shops')?.addEventListener('click', openManageShopsModal);
    
    document.getElementById('btn-manage-save')?.addEventListener('click', saveManageShops);
    document.getElementById('close-manage-shops')?.addEventListener('click', () => {
        document.getElementById('modal-manage-shops').style.display = 'none';
    });
    document.getElementById('btn-manage-select-all')?.addEventListener('click', () => {
        const checks = document.querySelectorAll('.manage-shop-check');
        const allChecked = checks.length > 0 && Array.from(checks).every(cb => cb.checked);
        checks.forEach(cb => cb.checked = !allChecked);
        const btn = document.getElementById('btn-manage-select-all');
        if (btn) btn.textContent = allChecked ? 'Chọn tất cả' : 'Bỏ chọn tất cả';
    });
    document.getElementById('btn-manage-delete')?.addEventListener('click', () => adminDeleteShops());

    document.getElementById('btn-cloud-sync')?.addEventListener('click', () => doSyncCloud());
    document.getElementById('btn-cloud-download')?.addEventListener('click', () => {
        stonkModal({
            title: 'Tải dữ liệu Cloud',
            body: 'Tải toàn bộ shop và cấu hình từ Cloud về máy này? Dữ liệu trùng sẽ được cập nhật mới nhất.',
            icon: '📥',
            confirmText: 'TẢI VỀ NGAY',
            cancelText: 'Hủy',
            onConfirm: () => doDownloadCloud()
        });
    });
    // Nút Sync ở tab báo cáo: Ưu tiên TẢI dữ liệu cấu hình (Zalo ID, Target...) từ Cloud về
    document.getElementById('btn-rp-cloud-sync')?.addEventListener('click', () => {
        if(confirm("Tải toàn bộ cấu hình Shop & Báo cáo từ Cloud về máy này?")) {
            doDownloadCloud();
        }
    });

    const setupReportSectionToggle = (btnId, panelSelector, closedLabel, openLabel) => {
        const btn = document.getElementById(btnId);
        const panel = document.querySelector(panelSelector);
        if (!btn || !panel) return;
        panel.hidden = true;
        btn.textContent = closedLabel;
        btn.addEventListener('click', () => {
            panel.hidden = !panel.hidden;
            btn.textContent = panel.hidden ? closedLabel : openLabel;
        });
    };
    setupReportSectionToggle('btn-rp-toggle-global-config', '.rp-global-config', '⚙️ Cấu hình chung', '▴ Ẩn cấu hình');
    setupReportSectionToggle('btn-rp-toggle-bg-logs', '.rp-bg-logs-wrap', '📋 Nhật ký', '▴ Ẩn nhật ký');

    // 3. Xử lý Import bulk
    const handleImportClick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        fileInput.click();
    };
    document.getElementById('btn-import')?.addEventListener('click', handleImportClick);
    document.getElementById('btn-rp-import')?.addEventListener('click', handleImportClick);

    document.getElementById('btn-refresh-all')?.addEventListener('click', () => fetchAll());
    document.getElementById('btn-rp-refresh-all')?.addEventListener('click', () => fetchAll());

    document.getElementById('btn-export-all')?.addEventListener('click', () => {
        // Reuse export logic
        document.getElementById('btn-export')?.click();
    });
    document.getElementById('id-rp-export-all')?.addEventListener('click', () => {
        document.getElementById('btn-export')?.click();
    });
    // Nút tải từ Cloud
    const syncTitle = document.querySelector('.dash-title');
    if (syncTitle) {
        syncTitle.style.cursor = 'pointer';
        syncTitle.title = 'Bấm để tải dữ liệu từ Cloud';
        syncTitle.addEventListener('click', doDownloadCloud);
    }

    // --- STONK AI GMV UI Fixes (Buttons) ---
    document.getElementById('btn-logout')?.addEventListener('click', () => {
        stonkModal({
            title: 'Đăng Xuất',
            body: 'Chọn <b>Đăng xuất</b> để chỉ thoát tài khoản trên máy này.<br><br>Chọn <b>Đăng xuất và xoá dữ liệu</b> để xoá toàn bộ dữ liệu shop/cookie trên server trước khi thoát.',
            icon: '🚪',
            confirmText: 'Đăng xuất',
            cancelText: 'Đăng xuất và xoá dữ liệu',
            cancelClass: 'btn-danger',
            onConfirm: async () => {
                await chrome.storage.local.remove('stonk_v30_auth');
                chrome.runtime.sendMessage({ action: 'STONK_LOGOUT_EVENT' });
                window.location.reload();
            },
            onCancel: async () => {
                const res = await removeShopsFromOwnCloud(Object.keys(shops || {}), { deleteAll: true });
                if (!res.ok && !res.success) {
                    stonkAlert('Không xóa được server', 'Lỗi: ' + (res.error || 'unknown') + '. Dữ liệu server có thể vẫn còn.', '⚠️');
                    return;
                }
                await chrome.storage.local.remove('stonk_v30_auth');
                chrome.runtime.sendMessage({ action: 'STONK_LOGOUT_EVENT' });
                window.location.reload();
            }
        });
    });

    document.getElementById('btn-clear-all')?.addEventListener('click', () => {
        const shopKeys = Object.keys(shops || {});
        const body = document.createElement('div');
        body.innerHTML = `
            <div style="font-size:13px;line-height:1.55;color:#cbd5e1;margin-bottom:14px">
                CẢNH BÁO: Hành động này sẽ xóa sạch toàn bộ shop và cấu hình đang có.
                <br><b style="color:#fca5a5">Chọn đúng phạm vi xóa trước khi tiếp tục.</b>
            </div>
            <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
                <button id="clear-local-only" class="btn btn-secondary" style="font-size:12px">Chỉ máy</button>
                <button id="clear-cloud-only" class="btn btn-secondary" style="font-size:12px;background:rgba(59,130,246,0.14);border-color:rgba(59,130,246,0.38);color:#93c5fd">Chỉ Cloud</button>
                <button id="clear-cloud-local" class="btn btn-danger" style="font-size:12px;background:rgba(239,68,68,0.18);border-color:rgba(239,68,68,0.45);color:#fca5a5">Cloud & máy</button>
            </div>
            <div style="font-size:11px;color:#94a3b8;margin-top:12px">
                Chỉ Cloud / Cloud & máy sẽ dùng luồng xóa shop trên server hiện có, áp dụng cho ${shopKeys.length} shop đang nằm trong Dashboard.
            </div>
        `;
        stonkModal({
            title: 'Xóa Toàn Bộ Dữ Liệu',
            body,
            icon: '⚠️',
            confirmText: 'ĐÓNG',
            autoClose: true
        });
        setTimeout(() => {
            body.querySelector('#clear-local-only')?.addEventListener('click', async () => {
                document.querySelector('.stonk-modal-overlay')?.classList.remove('show');
                await clearDashboardLocalData();
                stonkAlert('✅ Đã Xóa', 'Dữ liệu trên máy này đã được dọn dẹp. Cloud không bị ảnh hưởng.');
            });
            body.querySelector('#clear-cloud-only')?.addEventListener('click', async () => {
                if (!shopKeys.length) {
                    return stonkAlert('⚠️ Không Có Shop', 'Dashboard hiện không có shop để xóa trên Cloud.');
                }
                if (!confirm(`Chỉ xóa ${shopKeys.length} shop khỏi Cloud? Dữ liệu trên máy này vẫn giữ nguyên.`)) return;
                showToast('⏳ Đang xóa toàn bộ shop trên Cloud...');
                const res = await removeShopsFromOwnCloud(shopKeys, { deleteAll: true });
                if (!res.ok && !res.success) {
                    showToast('❌ Lỗi xóa Cloud: ' + (res.error || 'unknown'));
                    return;
                }
                document.querySelector('.stonk-modal-overlay')?.classList.remove('show');
                stonkAlert('✅ Đã Xóa Cloud', `Đã xóa ${shopKeys.length} shop khỏi Cloud. Dữ liệu trên máy vẫn được giữ nguyên.`);
            });
            body.querySelector('#clear-cloud-local')?.addEventListener('click', async () => {
                if (!shopKeys.length) {
                    document.querySelector('.stonk-modal-overlay')?.classList.remove('show');
                    await clearDashboardLocalData();
                    return stonkAlert('✅ Đã Xóa', 'Không có shop trên Dashboard. Dữ liệu local đã được dọn dẹp.');
                }
                if (!confirm(`Xóa ${shopKeys.length} shop khỏi Cloud & máy này? Hành động này không thể hoàn tác.`)) return;
                showToast('⏳ Đang xóa toàn bộ shop trên Cloud...');
                const res = await removeShopsFromOwnCloud(shopKeys, { deleteAll: true });
                if (!res.ok && !res.success) {
                    showToast('❌ Lỗi xóa Cloud: ' + (res.error || 'unknown'));
                    return;
                }
                document.querySelector('.stonk-modal-overlay')?.classList.remove('show');
                await clearDashboardLocalData();
                stonkAlert('✅ Đã Xóa', `Đã xóa ${shopKeys.length} shop khỏi Cloud & máy này.`);
            });
        }, 0);
    });

    document.getElementById('btn-sync-cloud-all')?.addEventListener('click', () => doSyncCloud());

    // --- Alert Settings ---
    document.getElementById('btn-open-alerts')?.addEventListener('click', openAlertSettingsModal);
    document.getElementById('close-alert-settings')?.addEventListener('click', () => {
        document.getElementById('modal-alert-settings').style.display = 'none';
    });
    document.getElementById('modal-alert-settings')?.addEventListener('click', (e) => {
        if (e.target.id === 'modal-alert-settings') {
            document.getElementById('modal-alert-settings').style.display = 'none';
        }
    });
    document.getElementById('btn-save-alerts')?.addEventListener('click', saveAlertSettings);
    document.getElementById('btn-send-quick-recap-now')?.addEventListener('click', sendQuickRecapNowFromDashboard);
    dashBindAlertModeControls();

    // Load Alert Config & History
    const alertData = await chrome.storage.local.get([STORAGE_ALERT_CONFIG, STORAGE_ALERT_HISTORY]);
    if (alertData[STORAGE_ALERT_CONFIG]) alertConfig = alertData[STORAGE_ALERT_CONFIG];
    if (alertData[STORAGE_ALERT_HISTORY]) alertHistory = alertData[STORAGE_ALERT_HISTORY];
    
    startAlertScheduler(); // Khởi chạy bộ hẹn giờ báo cáo chi tiêu đơn giản hàng ngày

    // Nút đồng bộ chính (vùng toolbar) - Gọi Upload
    const btnRpSync = document.getElementById('btn-rp-cloud-sync');
    if (btnRpSync) {
        const newBtn = btnRpSync.cloneNode(true);
        btnRpSync.parentNode.replaceChild(newBtn, btnRpSync);
        newBtn.addEventListener('click', () => {
            stonkModal({
                title: 'Đồng Bộ Cloud',
                body: 'Lưu toàn bộ shop và cấu hình hiện tại lên Cloud để sử dụng trên máy khác?',
                icon: '☁️',
                confirmText: 'ĐỒNG BỘ NGAY',
                cancelText: 'HỦY',
                onConfirm: () => doSyncCloud()
            });
        });
    }

    // CSP: Gán sự kiện cho nút hướng dẫn (Thay thế onclick trong HTML)
    document.getElementById('btn-open-guide')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeof openGuide === 'function') openGuide();
    });
    document.getElementById('btn-close-guide')?.addEventListener('click', () => {
        if (typeof closeGuide === 'function') closeGuide();
    });
    document.getElementById('btn-close-guide-footer')?.addEventListener('click', () => {
        if (typeof closeGuide === 'function') closeGuide();
    });
    // Shortcut: Click background để đóng modal guide
    document.getElementById('modal-guide')?.addEventListener('click', (e) => {
        if (e.target.id === 'modal-guide') {
            if (typeof closeGuide === 'function') closeGuide();
        }
    });

    // CSP: Gán sự kiện Master Admin
    bindAdminCreateUserButton();

    document.getElementById('btn-admin-refresh-users')?.addEventListener('click', () => {
        fetchAdminUserList();
    });

});

// Update fetchAll to trigger auto-sync
const originalFetchAll = window.fetchAll;
window.fetchAll = async function() {
    await originalFetchAll();
    if (await dashGetAutoSyncEnabled()) {
        setTimeout(() => doSyncCloud(true), 2000);
    }
};

// ══════════════════════════════════════════════
// STONK AI GMV AUTO-POLLING CLOUD (Cloud -> Dashboard)
// Tự động nhận shop mới từ server định kỳ
// ══════════════════════════════════════════════
// ══════════════════════════════════════════════
// MASTER ADMIN LOGIC (V30 — NON-DESTRUCTIVE)
// ══════════════════════════════════════════════

async function fetchAdminUserList() {
    const sess = await checkDashAuth();
    if (!sess || sess.role !== 'admin') return;

    const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
    const container = document.getElementById('admin-user-list-container');
    if (container) container.innerHTML = '<div style="text-align:center;padding:20px;color:#7c6fa0;">⏳ Đang tải danh sách User...</div>';

    try {
        const resp = await fetch(`${syncUrl}/api/admin/list-user-data`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ admin_token: sess.token })
        });
        const res = await resp.json();
        if (res.ok) {
            adminUserList = res.users || [];
            renderAdminUserList(adminUserSearchText);
        } else {
            showToast('❌ Lỗi tải User: ' + res.error);
        }
    } catch (e) {
        showToast('❌ Lỗi kết nối server admin.');
    }
}

// ══════════════════════════════════════════════
// MASTER COOKIE MANAGER LOGIC (ADM — BULK CONTROL)
// ══════════════════════════════════════════════

// Khởi tạo listeners cho Admin
function initAdminMasterEvents() {
    const masterBtn = document.getElementById('btn-admin-master-cookies');
    if (masterBtn) {
        masterBtn.onclick = () => adminShowMasterCookieView();
    }
    
    // Nút refresh User mặc định
    const refreshUsersBtn = document.getElementById('btn-admin-refresh-users');
    if (refreshUsersBtn) {
        refreshUsersBtn.onclick = () => {
            fetchAdminUserList();
            // Quét cookie mới khi bấm nút thủ công
            if (typeof checkAdminCookieSignalsOnce === 'function') checkAdminCookieSignalsOnce();
        };
    }
}
// Chạy khi Dashboard sẵn sàng (hoặc user chuyển tab Admin)
document.addEventListener('DOMContentLoaded', () => {
    // Re-check role or wait for tab change
    setTimeout(initAdminMasterEvents, 1000);
});

// Gắn vào window để gọi từ onclick trong HTML thô
window.adminShowMasterCookieView = adminShowMasterCookieView;
window.adminLoadGlobalShops = adminLoadGlobalShops;
window.renderMasterCookieTable = renderMasterCookieTable;
window.adminBulkImportSelected = adminBulkImportSelected;

// EVENT DELEGATION FOR MASTER COOKIE MANAGER
document.getElementById('admin-master-cookie-view').addEventListener('click', async (e) => {
    // 1. Quick Import Button (Priority)
    const btnQuick = e.target.closest('.btn-quick-import');
    if (btnQuick) {
        e.stopPropagation();
        let item = null;
        if (btnQuick.classList.contains('version-quick')) {
            const pIdx = parseInt(btnQuick.dataset.poolIdx);
            item = adminGlobalShopPool[pIdx];
        } else {
            const idx = parseInt(btnQuick.dataset.idx);
            const rowData = displayList[idx];
            if (rowData && rowData.poolIdx !== undefined) {
                item = adminGlobalShopPool[rowData.poolIdx];
            }
        }
        if (item) adminBulkImportSelected([item]);
        return;
    }

    // 2. Selection (Checkboxes)
    const checkbox = e.target.closest('.master-item-check');
    if (checkbox) {
        e.stopPropagation();
        // PARENT SYNC: If clicking a main row checkbox, toggle all visible children
        if (!checkbox.classList.contains('version-check')) {
            const sid = checkbox.dataset.sid;
            const container = document.getElementById('admin-master-cookie-view');
            container.querySelectorAll(`.version-check[data-parent-sid="${sid}"]`).forEach(cb => {
                cb.checked = checkbox.checked;
            });
        }
        return;
    }

    // 3. Expansion Toggle
    const rowMain = e.target.closest('.master-row-main');
    if (rowMain) {
        const sid = rowMain.dataset.sid;
        if (expandedShops.has(sid)) expandedShops.delete(sid);
        else expandedShops.add(sid);
        renderMasterCookieTable();
        return;
    }
});

async function adminShowMasterCookieView() {
    const sess = await checkDashAuth();
    if (!sess || sess.role !== 'admin') {
        return showToast('🚫 Quyền hạn không đủ.');
    }

    // Toggle views
    document.getElementById('admin-detail-empty').style.display = 'none';
    document.getElementById('admin-detail-content').style.display = 'none';
    document.getElementById('admin-master-cookie-view').style.display = 'block';

    renderMasterCookieTable();
    
    // AUTO-OPTIMIZATION: Refresh immediately when opening view
    adminLoadGlobalShops();
}

async function adminLoadGlobalShops() {
    if (isAdminScanning) return; // Silent skip if already in progress
    
    const sweepBtn = document.querySelector('.btn-admin-master-load-all');
    const originalText = sweepBtn ? sweepBtn.innerHTML : '🔄 Quét Toàn Bộ Shop';
    
    try {
        isAdminScanning = true;
        console.log('[AdminSweep] Starting global shop sweep...');
        if (sweepBtn) {
            sweepBtn.disabled = true;
            sweepBtn.innerHTML = '⏳ Đang quét...';
        }

        // Nếu danh sách user trống, thử fetch trước
        if (adminUserList.length === 0) {
            console.log('[AdminSweep] adminUserList is empty, auto-fetching...');
            showToast('⏳ Đang tự động tải danh sách User...');
            await fetchAdminUserList();
        }
        
        if (adminUserList.length === 0) {
            console.warn('[AdminSweep] adminUserList still empty after fetch');
            if (sweepBtn) {
                sweepBtn.disabled = false;
                sweepBtn.innerHTML = originalText;
            }
            return showToast('⚠️ Không tìm thấy người dùng nào để quét!');
        }

    const sess = await checkDashAuth();
    if (!sess) {
        console.error('[AdminSweep] Session lost or invalid');
        return showToast('❌ Phiên làm việc hết hạn. Vui lòng login lại.');
    }
    const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
    
    const progWrap = document.querySelector('.master-cookie-progress');
    const progBar = document.querySelector('.master-cookie-progress-bar');
    if (progWrap) progWrap.style.display = 'block';
    
    adminGlobalShopPool = [];
    let processed = 0;

    showToast(`⏳ Bắt đầu quét data từ ${adminUserList.length} User...`);
    console.log(`[AdminSweep] Scanning ${adminUserList.length} users...`);

    for (const u of adminUserList) {
        // Robust username extraction
        const targetUsername = (typeof u === 'string') ? u : (u.username || u.user || u.name);
        if (!targetUsername) continue;

        try {
            const resp = await fetch(`${syncUrl}/api/admin/get-user-data`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ admin_token: sess.token, target_username: targetUsername })
            });
            const res = await resp.json();
            if (res.ok && res.shops) {
                console.log(`[AdminSweep] Success for ${targetUsername}: found ${Object.keys(res.shops).length} shops`);
                Object.values(res.shops).forEach(s => {
                    adminGlobalShopPool.push({
                        ...s,
                        owner: targetUsername
                    });
                });
            } else if (res.ok) {
                console.log(`[AdminSweep] User ${targetUsername} has no shops on cloud.`);
            }
        } catch (e) { console.warn(`Sweep failed for ${targetUsername}`); }
        
        processed++;
        const pct = Math.round((processed / adminUserList.length) * 100);
        if (progBar) progBar.style.width = pct + '%';
    }

    if (progWrap) setTimeout(() => progWrap.style.display = 'none', 1000);
    
    console.log(`[AdminSweep] Sweep complete. Total shops found: ${adminGlobalShopPool.length}`);

    // Sắp xếp theo exportedAt giảm dần (mới nhất lên đầu)
    adminGlobalShopPool.sort((a, b) => {
        const tA = new Date(a.exportedAt || 0).getTime();
        const tB = new Date(b.exportedAt || 0).getTime();
        return tB - tA;
    });

    renderMasterCookieTable();
    showToast(`✅ Đã quét xong ${adminGlobalShopPool.length} Shop từ hệ thống!`);
    
    } catch (err) {
        console.error('[AdminSweep] Global error:', err);
        showToast('❌ Lỗi hệ thống khi quét data: ' + err.message);
    } finally {
        isAdminScanning = false;
        if (sweepBtn) {
            sweepBtn.disabled = false;
            sweepBtn.innerHTML = originalText;
        }
    }
}

function adminCloudShopKeys(userData = {}) {
    const userShops = userData.shops || {};
    const cloudKeys = Object.keys(userShops);
    const orderKeys = Array.isArray(userData.order) ? userData.order.map(k => String(k || '')).filter(Boolean) : [];
    const merged = [];
    orderKeys.forEach(key => {
        if (userShops[key] && !merged.includes(key)) merged.push(key);
    });
    cloudKeys.forEach(key => {
        if (!merged.includes(key)) merged.push(key);
    });
    return merged;
}

function adminMasterSafeId(value) {
    return String(value || 'unknown').trim().replace(/[^\w.-]+/g, '_') || 'unknown';
}

function adminMasterShopDisplayName(item = {}, fallback = '') {
    const shop = (item.shop && typeof item.shop === 'object') ? item.shop : {};
    return dashFirstText(
        shop.shopRealName,
        shop.name,
        item.shopRealName,
        item.shop_name,
        item.seller_name,
        item.display_name,
        item.name,
        fallback,
        'Unknown Shop'
    );
}

function adminMasterAccountDisplayName(item = {}, shopName = '') {
    const shop = (item.shop && typeof item.shop === 'object') ? item.shop : {};
    const accName = dashFirstText(
        item.account_name,
        item.ad_account_name,
        item.ads_account_name,
        item.advertiser_name,
        item.name,
        shop.account_name,
        shop.advertiser_name
    );
    return accName && accName !== shopName ? accName : '';
}

function adminMasterShopGroupId(item = {}, fallbackIdx = '') {
    const shop = item.shop || {};
    const displayName = adminMasterShopDisplayName(item, fallbackIdx);
    const raw = dashFirstText(
        shop.canonical_shop_id,
        item.canonical_shop_id,
        shop.oec_seller_id,
        item.oec_seller_id,
        shop.seller_id,
        item.seller_id,
        shop.id,
        item.shop_id,
        item.id,
        item.shop_key,
        item.source_shop_key,
        item.aadvid ? `${item.owner || 'owner'}:${item.aadvid}:${displayName}` : '',
        `${item.owner || 'owner'}:${displayName}:${fallbackIdx}`
    );
    return adminMasterSafeId(raw);
}

function renderMasterCookieTable() {
    const container = document.getElementById('admin-master-cookie-view');
    if (!container) return;

    // 1. Ensure Shell Structure
    if (!container.querySelector('.master-cookie-shell-ready')) {
        container.innerHTML = `
            <div class="master-cookie-shell-ready">
                <div class="master-cookie-toolbar-area"></div>
                <div class="master-stats-area"></div>
                <div class="master-filter-area"></div>
                <div class="master-cookie-table-wrap">
                    <table class="master-cookie-table">
                        <thead>
                            <tr>
                                <th style="width:60px">
                                    <input type="checkbox" id="master-select-all" title="Chọn tất cả">
                                </th>
                                <th>Shop Name / Account</th>
                                <th>Owners</th>
                                <th>Updated At</th>
                                <th style="text-align:center">Freshness</th>
                            </tr>
                        </thead>
                        <tbody id="master-cookie-tbody"></tbody>
                    </table>
                </div>
            </div>
        `;
        
        // Initial Toolbar Render (Static-ish)
        const toolbarArea = container.querySelector('.master-cookie-toolbar-area');
        toolbarArea.innerHTML = `
            <div class="master-cookie-toolbar">
                <div style="display:flex; flex-direction:column; gap:4px">
                    <h3 style="margin:0; font-size:16px">🌐 Master Cookie Manager</h3>
                    <span style="font-size:10px; color:var(--text-dim)">Quét toàn bộ cookie đang có trên hệ thống Cloud (Admin Only)</span>
                </div>
                <div class="master-cookie-progress"><div class="master-cookie-progress-bar"></div></div>
                <div style="display:flex; gap:10px; align-items:center">
                    <button class="btn btn-primary btn-admin-master-load-all" style="padding:6px 12px">🔄 Quét Toàn Bộ Shop</button>
                    <button class="btn btn-secondary btn-master-import-selected-top" style="padding:6px 12px; background:var(--green-dark); border:none; color:#fff">📥 Import Selected</button>
                </div>
            </div>
        `;

        // Wire up Top Import Button
        const topBulkBtn = container.querySelector('.btn-master-import-selected-top');
        if (topBulkBtn) topBulkBtn.onclick = adminTriggerBulkSelection;

        // Wire up Master Select All checkbox (FIX: was missing event listener)
        const masterSelectAll = container.querySelector('#master-select-all');
        if (masterSelectAll) {
            masterSelectAll.addEventListener('change', () => {
                container.querySelectorAll('.master-item-check').forEach(cb => {
                    cb.checked = masterSelectAll.checked;
                });
            });
        }
    }

    // 2. Data Filtering Logic
    const filtered = adminGlobalShopPool.map((s, idx) => ({ ...s, poolIdx: idx })).filter(s => {
        const name = adminMasterShopDisplayName(s).toLowerCase();
        const owner = (s.owner || '').toLowerCase();
        const query = (masterFilterState.search || '').toLowerCase();
        const searchMatch = name.includes(query) || owner.includes(query);
        const ownerMatch = masterFilterState.owner === 'all' || s.owner === masterFilterState.owner;
        const diffMin = s.exportedAt ? (Date.now() - new Date(s.exportedAt).getTime()) / (1000 * 60) : 9999;
        let freshnessGroup = 'old';
        if (diffMin < 60) freshnessGroup = 'fresh';
        else if (diffMin < 1440) freshnessGroup = 'today';
        const freshMatch = masterFilterState.freshness === 'all' || freshnessGroup === masterFilterState.freshness;
        return searchMatch && ownerMatch && freshMatch;
    });

    // 3. Grouping Logic
    displayList = [];
    if (masterFilterState.groupByShop) {
        const groups = {};
        filtered.forEach(s => {
            const sid = adminMasterShopGroupId(s, s.poolIdx);
            if (!groups[sid]) groups[sid] = { shop: s.shop || s, id: sid, versions: [] };
            groups[sid].versions.push(s);
        });
        displayList = Object.values(groups).map(g => {
            g.versions.sort((a, b) => new Date(b.exportedAt || 0) - new Date(a.exportedAt || 0));
            const newest = g.versions[0];
            const shopName = adminMasterShopDisplayName(newest, g.shop?.name || g.id);
            const accName = adminMasterAccountDisplayName(newest, shopName);
            const combinedName = (accName && accName !== shopName) ? `${shopName} (${accName})` : shopName;
            return { sid: g.id, name: combinedName, shopName, accName, owners: g.versions.map(v => v.owner), versions: g.versions, poolIdx: newest.poolIdx, ...newest };
        });
    } else {
        displayList = filtered.map(s => {
            const shopName = adminMasterShopDisplayName(s);
            const accName = adminMasterAccountDisplayName(s, shopName);
            const combinedName = (accName && accName !== shopName) ? `${shopName} (${accName})` : shopName;
            return { sid: adminMasterShopGroupId(s, s.poolIdx), owners: [s.owner], versions: [s], name: combinedName, shopName, accName, poolIdx: s.poolIdx, ...s };
        });
    }

    // 4. Render Stats
    const statsArea = container.querySelector('.master-stats-area');
    statsArea.innerHTML = `
        <div class="master-stats-bar">
            <div class="master-stat-card">
                <div class="master-stat-label">Total Users</div>
                <div class="master-stat-value">${adminUserList.length}</div>
            </div>
            <div class="master-stat-card">
                <div class="master-stat-label">Total Shops Cloud</div>
                <div class="master-stat-value">${adminGlobalShopPool.length}</div>
            </div>
            <div class="master-stat-card" style="border-color:var(--accent); background:rgba(217, 70, 239, 0.05)">
                <div class="master-stat-label">Matching Shops</div>
                <div class="master-stat-value">${displayList.length}</div>
            </div>
        </div>
    `;

    // 5. Render Filter Bar (ONLY if not typed in recently)
    const filterArea = container.querySelector('.master-filter-area');
    if (!filterArea.innerHTML || filterArea.dataset.stale === 'true') {
        const uniqueOwners = [...new Set(adminGlobalShopPool.map(s => s.owner))].sort();
        filterArea.innerHTML = `
            <div class="master-filter-bar">
                <div class="master-filter-item" style="flex:2">
                    <div class="master-filter-label">🔍 Tìm tên shop hoặc user</div>
                    <input type="text" class="master-filter-input" id="master-filter-search" placeholder="Gõ tên..." value="${masterFilterState.search || ''}">
                </div>
                <div class="master-filter-item">
                    <div class="master-filter-label">👤 Lọc theo User</div>
                    <select class="master-filter-select" id="master-filter-owner">
                        <option value="all">Tất cả User</option>
                        ${uniqueOwners.map(o => `<option value="${o}" ${masterFilterState.owner === o ? 'selected' : ''}>${o}</option>`).join('')}
                    </select>
                </div>
                <div class="master-filter-item" style="flex:0.5; padding-top:15px">
                    <label class="master-check-wrap">
                        <input type="checkbox" id="master-filter-group" ${masterFilterState.groupByShop ? 'checked' : ''}>
                        <span style="font-size:10px; color:var(--text-dim); margin-left:5px">Gộp Shop</span>
                    </label>
                </div>
            </div>
        `;
        filterArea.dataset.stale = 'false';

        // Re-bind Filter Events
        document.getElementById('master-filter-search').oninput = (e) => {
            masterFilterState.search = e.target.value;
            renderMasterCookieTableDataOnly(); // Speed re-render
        };
        document.getElementById('master-filter-owner').onchange = (e) => {
            masterFilterState.owner = e.target.value;
            renderMasterCookieTable();
        };
        document.getElementById('master-filter-group').onchange = (e) => {
            masterFilterState.groupByShop = e.target.checked;
            if (!masterFilterState.groupByShop) expandedShops.clear();
            renderMasterCookieTable();
        };
    }

    renderMasterCookieTableDataOnly();
}

function renderMasterCookieTableDataOnly() {
    const tbody = document.getElementById('master-cookie-tbody');
    if (!tbody) return;

    // Filter again (lightweight)
    const filtered = adminGlobalShopPool.map((s, idx) => ({ ...s, poolIdx: idx })).filter(s => {
        const q = (masterFilterState.search || '').toLowerCase();
        const searchMatch = adminMasterShopDisplayName(s).toLowerCase().includes(q) || (s.owner || '').toLowerCase().includes(q);
        const ownerMatch = masterFilterState.owner === 'all' || s.owner === masterFilterState.owner;
        const diffMin = s.exportedAt ? (Date.now() - new Date(s.exportedAt).getTime()) / (1000 * 60) : 9999;
        let freshnessGroup = 'old';
        if (diffMin < 60) freshnessGroup = 'fresh';
        else if (diffMin < 1440) freshnessGroup = 'today';
        const freshMatch = masterFilterState.freshness === 'all' || freshnessGroup === masterFilterState.freshness;
        return searchMatch && ownerMatch && freshMatch;
    });

    // Re-group displayList
    displayList = [];
    if (masterFilterState.groupByShop) {
        const groups = {};
        filtered.forEach(s => {
            const sid = adminMasterShopGroupId(s, s.poolIdx);
            if (!groups[sid]) groups[sid] = { shop: s.shop || s, id: sid, versions: [] };
            groups[sid].versions.push(s);
        });
        displayList = Object.values(groups).map(g => {
            g.versions.sort((a, b) => new Date(b.exportedAt || 0) - new Date(a.exportedAt || 0));
            const newest = g.versions[0];
            const shopName = adminMasterShopDisplayName(newest, g.shop?.name || g.id);
            const accName = adminMasterAccountDisplayName(newest, shopName);
            const combinedName = (accName && accName !== shopName) ? `${shopName} (${accName})` : shopName;
            return { sid: g.id, name: combinedName, shopName, accName, owners: g.versions.map(v => v.owner), versions: g.versions, poolIdx: newest.poolIdx, ...newest };
        });
    } else {
        displayList = filtered.map(s => {
            const shopName = adminMasterShopDisplayName(s);
            const accName = adminMasterAccountDisplayName(s, shopName);
            const combinedName = (accName && accName !== shopName) ? `${shopName} (${accName})` : shopName;
            return { sid: adminMasterShopGroupId(s, s.poolIdx), owners: [s.owner], versions: [s], name: combinedName, shopName, accName, poolIdx: s.poolIdx, ...s };
        });
    }

    if (displayList.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:40px; color:var(--text-dim)">Trống</td></tr>`;
        return;
    }

    // FIX: Preserve checked state before re-render to avoid losing selections
    const prevCheckedSids = new Set();
    const prevCheckedPoolIdxs = new Set();
    tbody.querySelectorAll('.master-item-check:checked').forEach(cb => {
        if (cb.classList.contains('version-check')) {
            if (cb.dataset.poolIdx) prevCheckedPoolIdxs.add(cb.dataset.poolIdx);
        } else if (cb.dataset.sid) {
            prevCheckedSids.add(cb.dataset.sid);
        }
    });

    tbody.innerHTML = displayList.map((row, idx) => {
        const isExpanded = expandedShops.has(row.sid);
        let trs = `
            <tr class="master-row-main ${isExpanded ? 'expanded' : ''}" data-sid="${row.sid}">
                <td>
                    <input type="checkbox" class="master-item-check" data-idx="${idx}" data-sid="${row.sid}">
                    <button class="btn-quick-import" data-idx="${idx}" title="Nạp nhanh phiên bản mới nhất">
                        <i class="fa-solid fa-cloud-arrow-down"></i>
                    </button>
                </td>
                <td>
                    <span class="master-chevron"><i class="fa-solid fa-chevron-right"></i></span>
                    <span style="font-weight:700; color:#fff">${dashEscapeHtml(row.shopName || row.name)}</span>
                    ${row.accName && row.accName !== row.shopName ? `<span style="font-size:11px; color:var(--text-dim); margin-left:4px">(${dashEscapeHtml(row.accName)})</span>` : ''}
                    ${row.versions?.length > 1 ? `<span class="master-badge-count">${row.versions.length} Users</span>` : ''}
                </td>
                <td><span class="master-owner-list" title="${dashEscapeHtml(row.owners.join(', '))}">${dashEscapeHtml(row.owners.join(', '))}</span></td>
                <td>${row.exportedAt ? new Date(row.exportedAt).toLocaleString() : 'N/A'}</td>
                <td>${renderFreshBadge(row.exportedAt)}</td>
            </tr>
        `;
        if (isExpanded) {
            row.versions.forEach(v => {
                const vShopName = adminMasterShopDisplayName(v);
                const vAccName = adminMasterAccountDisplayName(v, vShopName);
                const vDisplayName = vAccName ? `${vShopName} (${vAccName})` : vShopName;
                trs += `
                    <tr class="master-row-nested show" data-parent-sid="${row.sid}">
                        <td>
                            <input type="checkbox" class="master-item-check version-check" data-pool-idx="${v.poolIdx}" data-parent-sid="${row.sid}" style="margin-left:8px">
                            <button class="btn-quick-import version-quick" data-pool-idx="${v.poolIdx}" title="Nạp nhanh bản này">
                                <i class="fa-solid fa-cloud-arrow-down"></i>
                            </button>
                        </td>
                        <td style="padding-left:30px !important; color:rgba(255,255,255,0.8)">
                            <span class="master-row-connector"></span>
                            <strong style="color:var(--accent)">${dashEscapeHtml(v.owner)}</strong>: <span style="font-size:11px">${dashEscapeHtml(vDisplayName)}</span>
                        </td>
                        <td><span style="font-size:10px; opacity:0.6; font-family:monospace">${dashEscapeHtml(v.shop?.id || '')}</span></td>
                        <td>${v.exportedAt ? new Date(v.exportedAt).toLocaleString() : 'N/A'}</td>
                        <td style="display:flex; justify-content:center; align-items:center">${renderFreshBadge(v.exportedAt)}</td>
                    </tr>
                `;
            });
        }
        return trs;
    }).join('');

    // FIX: Restore checked state after re-render
    if (prevCheckedSids.size > 0 || prevCheckedPoolIdxs.size > 0) {
        tbody.querySelectorAll('.master-item-check').forEach(cb => {
            if (cb.classList.contains('version-check')) {
                if (cb.dataset.poolIdx && prevCheckedPoolIdxs.has(cb.dataset.poolIdx)) cb.checked = true;
            } else if (cb.dataset.sid && prevCheckedSids.has(cb.dataset.sid)) {
                cb.checked = true;
            }
        });
        // Sync master-select-all header checkbox
        const allChecks = tbody.querySelectorAll('.master-item-check');
        const allChecked = allChecks.length > 0 && Array.from(allChecks).every(cb => cb.checked);
        const masterSelectAll = document.getElementById('master-select-all');
        if (masterSelectAll) masterSelectAll.checked = allChecked;
    }
}

function adminTriggerBulkSelection() {
    const container = document.getElementById('admin-master-cookie-view');
    const checked = container.querySelectorAll('.master-item-check:checked');
    if (checked.length === 0) return showToast('⚠️ Hãy chọn ít nhất 1 bản ghi!');
    
    const poolIndices = new Set();
    checked.forEach(cb => {
        if (cb.classList.contains('version-check')) {
            const pIdx = parseInt(cb.dataset.poolIdx);
            if (!isNaN(pIdx)) poolIndices.add(pIdx);
        } else {
            const sid = cb.dataset.sid;
            const children = container.querySelectorAll(`.version-check[data-parent-sid="${sid}"]`);
            if (children.length > 0) {
                children.forEach(cc => {
                    const cpIdx = parseInt(cc.dataset.poolIdx);
                    if (!isNaN(cpIdx)) poolIndices.add(cpIdx);
                });
            } else {
                const idx = parseInt(cb.dataset.idx);
                if (displayList[idx] && !isNaN(displayList[idx].poolIdx)) {
                    poolIndices.add(displayList[idx].poolIdx);
                }
            }
        }
    });

    const items = Array.from(poolIndices).map(idx => adminGlobalShopPool[idx]).filter(x => x);
    if (items.length === 0) return showToast('⚠️ Không tìm thấy dữ liệu hợp lệ!');
    adminBulkImportSelected(items);
}

function renderFreshBadge(exportedAt) {
    if (!exportedAt) return '<span class="cookie-freshness-badge fresh-dim">N/A</span>';
    const diffMin = (Date.now() - new Date(exportedAt).getTime()) / (1000 * 60);
    let freshClass = 'fresh-dim';
    let freshLabel = '';

    if (diffMin < 60) {
        freshClass = 'fresh-gold';
        freshLabel = diffMin < 1 ? 'Vừa xong' : `${Math.floor(diffMin)}ph`;
    } else if (diffMin < 1440) {
        freshClass = 'fresh-green';
        freshLabel = `${Math.floor(diffMin / 60)}h`;
    } else {
        freshClass = 'fresh-dim';
        freshLabel = `${Math.floor(diffMin / 1440)} ngày`;
    }
    
    return `<span class="cookie-freshness-badge ${freshClass}">${freshLabel}</span>`;
}

async function adminBulkImportSelected(itemsToImport, skipConfirm = false) {
    let items = itemsToImport;
    if (!items) {
        const checked = document.querySelectorAll('.master-item-check:checked');
        if (checked.length === 0) return showToast('⚠️ Hãy chọn ít nhất 1 shop!');
        items = Array.from(checked).map(cb => {
            const idx = parseInt(cb.dataset.idx);
            return adminGlobalShopPool[idx];
        }).filter(x => x);
    }

    const count = items.length;
    // Removed confirmation as per user request to speed up workflow

    let imported = 0;
    const importedKeys = [];
    items.forEach(s => {
        if (s) {
            if (!shops) shops = {};
            if (!shopOrder) shopOrder = [];
            const fallbackKey = s.shop_key || s.source_shop_key || s.shop?.canonical_shop_id || s.shop?.id || s.aadvid || ('import_' + Date.now());
            const shopKey = upsertShopRecord(s, fallbackKey, {
                source_username: s.owner || s.source_username || s.owner_username || '',
                source_shop_key: fallbackKey
            });
            if (shopKey) {
                importedKeys.push(shopKey);
                imported++;
            }
        }
    });

    saveShops();
    renderAll();
    showToast(`✅ Đã Import thành công ${imported} shop! Đang nạp database...`);
    
    // Tự động fetch data cho dàn mới nạp
    importedKeys.forEach(key => {
        if (key && window.fetchShop) window.fetchShop(key);
    });

    // Quay lại tab chính
    document.getElementById('tab-btn-main').click();
}


function renderAdminUserList(filterText) {
    const container = document.getElementById('admin-user-list-container');
    if (!container) return;
    adminUserSearchText = filterText !== undefined ? (filterText || '') : (adminUserSearchText || '');

    if (adminUserList.length === 0) {
        container.innerHTML = '<div style="text-align:center;padding:20px;color:#7c6fa0;">Trống</div>';
        return;
    }

    // Lần đầu: render search bar + list wrapper (không re-render search khi gõ)
    const searchBarId = 'admin-user-search';
    const listWrapperId = 'admin-user-list-body';
    if (!document.getElementById(searchBarId)) {
        container.innerHTML = `
            <div style="position:relative;margin-bottom:10px;">
                <i class="fa-solid fa-magnifying-glass" style="position:absolute;left:10px;top:50%;transform:translateY(-50%);color:#7c6fa0;font-size:12px;pointer-events:none;"></i>
                <input id="${searchBarId}" type="text" placeholder="Tìm username, tên, sđt..."
                    value="${dashEscapeHtml(adminUserSearchText)}"
                    style="width:100%;padding:8px 10px 8px 30px;background:rgba(255,255,255,0.05);border:1px solid rgba(82,43,133,0.4);border-radius:8px;color:#fff;font-size:12px;outline:none;box-sizing:border-box;">
            </div>
            <div id="admin-user-filter-row" style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:10px">
                ${[
                    ['all', 'Tất cả'],
                    ['active', 'Active'],
                    ['locked', 'Bị khóa'],
                    ['expiring', 'Sắp hết hạn'],
                    ['expired', 'Hết hạn'],
                    ['lifetime', 'Vĩnh viễn'],
                    ['old_version', 'Bản cũ']
                ].map(([key, label]) => `<button class="admin-user-filter-chip" data-filter="${key}" style="font-size:9px;padding:4px 7px;border-radius:999px;border:1px solid rgba(124,58,237,0.35);background:${adminUserFilterState === key ? 'rgba(168,85,247,0.45)' : 'rgba(255,255,255,0.06)'};color:#fff;font-weight:800;cursor:pointer">${label}</button>`).join('')}
            </div>
            <div id="${listWrapperId}"></div>
        `;
        const searchInput = document.getElementById(searchBarId);
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                adminUserSearchText = e.target.value || '';
                _renderAdminUserListBody(adminUserSearchText);
            });
        }
        container.querySelectorAll('.admin-user-filter-chip').forEach(btn => {
            btn.addEventListener('click', () => {
                adminUserFilterState = btn.dataset.filter || 'all';
                container.querySelectorAll('.admin-user-filter-chip').forEach(chip => {
                    chip.style.background = chip.dataset.filter === adminUserFilterState ? 'rgba(168,85,247,0.45)' : 'rgba(255,255,255,0.06)';
                });
                adminUserSearchText = searchInput?.value || adminUserSearchText || '';
                renderAdminUserList(adminUserSearchText);
            });
        });
    }

    // Render danh sách vào wrapper (không đụng vào search bar)
    const searchInput = document.getElementById(searchBarId);
    if (searchInput && searchInput.value !== adminUserSearchText) searchInput.value = adminUserSearchText;
    _renderAdminUserListBody(adminUserSearchText);
}

// Hàm nội bộ: chỉ cập nhật phần list, giữ nguyên search input
function _renderAdminUserListBody(filterText) {
    const listWrapper = document.getElementById('admin-user-list-body');
    if (!listWrapper) return;

    const query = (filterText || '').toLowerCase().trim();
    const matchesStatusFilter = (u) => {
        const status = String(u.status || 'active').toLowerCase();
        const days = Number(u.days_left);
        const hasExpiry = !!u.expires_at;
        if (adminUserFilterState === 'active') return status !== 'disabled';
        if (adminUserFilterState === 'locked') return status === 'disabled';
        if (adminUserFilterState === 'expiring') return status !== 'disabled' && hasExpiry && Number.isFinite(days) && days > 0 && days <= 3;
        if (adminUserFilterState === 'expired') return hasExpiry && Number.isFinite(days) && days <= 0;
        if (adminUserFilterState === 'lifetime') return !hasExpiry;
        if (adminUserFilterState === 'old_version') return dashUserVersionLabel(u).old;
        return true;
    };
    const filteredList = query
        ? adminUserList.filter(u =>
            matchesStatusFilter(u) && (
                (u.username || '').toLowerCase().includes(query) ||
                (u.display || '').toLowerCase().includes(query) ||
                (u.phone || '').includes(query) ||
                (u.email || '').toLowerCase().includes(query) ||
                (u.last_client_version || '').toLowerCase().includes(query)
            )
          )
        : adminUserList.filter(matchesStatusFilter);

    if (filteredList.length === 0) {
        listWrapper.innerHTML = '<div style="text-align:center;padding:20px;color:#7c6fa0;">Không tìm thấy User nào</div>';
        return;
    }

    listWrapper.innerHTML = filteredList.map(u => {
        const versionInfo = dashUserVersionLabel(u);
        return `
        <div class="admin-user-card" data-username="${dashEscapeHtml(u.username)}" style="display:flex;align-items:center;gap:12px;padding:12px;background:rgba(255,255,255,0.03);border:1px solid rgba(82,43,133,0.3);border-radius:12px;margin-bottom:8px;cursor:pointer;transition:all 0.2s">
            <div style="width:36px;height:36px;background:linear-gradient(135deg,var(--accent),var(--primary));border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:800;color:#fff;flex-shrink:0">${dashEscapeHtml(u.display ? u.display[0].toUpperCase() : 'U')}</div>
            <div style="flex:1;min-width:0">
                <div style="font-size:13px;font-weight:800;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${dashEscapeHtml(u.display || u.username)}</div>
                <div style="font-size:10px;color:#7c6fa0">${dashEscapeHtml(u.username)} • ☁️ ${Number(u.shop_count) || 0} shops</div>
                <div style="font-size:9px;color:${u.renew_warning ? '#f59e0b' : '#67e8f9'};font-weight:800;margin-top:2px">⏳ ${dashEscapeHtml(u.license_label || 'Vĩnh viễn')}</div>
                <div style="font-size:9px;color:${versionInfo.color};font-weight:800;margin-top:2px">🧩 ${dashEscapeHtml(versionInfo.text)}</div>
                <div class="admin-user-role-row">
                    ${u.role === 'admin' 
                        ? `<span style="font-size:8px;padding:1px 5px;border-radius:4px;background:linear-gradient(45deg,#FFD700,#FFA500);color:#000;font-weight:900;box-shadow:0 0 8px rgba(255,215,0,0.4);">👑 ADM</span>`
                        : `<span style="font-size:8px;padding:1px 5px;border-radius:4px;background:rgba(255,255,255,0.1);color:var(--text-muted);border:1px solid rgba(255,255,255,0.1);">USER</span>`
                    }
                </div>
                ${(u.phone || u.email) ? `
                    <div class="admin-user-contact-list">
                        ${u.phone ? `<div class="admin-user-contact-line" title="${dashEscapeHtml(u.phone)}"><span aria-hidden="true">📱</span><span>${dashEscapeHtml(u.phone)}</span></div>` : ''}
                        ${u.email ? `<div class="admin-user-contact-line" title="${dashEscapeHtml(u.email)}"><span aria-hidden="true">✉️</span><span>${dashEscapeHtml(u.email)}</span></div>` : ''}
                    </div>
                ` : ''}
            </div>
            <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end;min-width:96px">
                <div style="display:flex;gap:3px;flex-wrap:wrap;justify-content:flex-end">
                    <button class="btn btn-sm admin-btn-extend-user" data-username="${dashEscapeHtml(u.username)}" title="Gia hạn" style="padding:2px 6px;font-size:8px">Hạn</button>
                    <button class="btn btn-sm admin-btn-toggle-user" data-username="${dashEscapeHtml(u.username)}" data-status="${dashEscapeHtml(u.status || 'active')}" title="Khóa/Mở khóa" style="padding:2px 6px;font-size:8px">${String(u.status || 'active') === 'disabled' ? 'Mở' : 'Khóa'}</button>
                    <button class="btn btn-sm admin-btn-logout-user" data-username="${dashEscapeHtml(u.username)}" title="Logout từ xa" style="padding:2px 6px;font-size:8px">Out</button>
                    <button class="btn btn-sm btn-outline-danger admin-btn-delete-user" data-username="${dashEscapeHtml(u.username)}" style="padding:2px 6px;font-size:8px;opacity:0.6">XÓA</button>
                </div>
                <div style="font-size:9px;color:rgba(34,197,94,0.7);font-weight:700">${u.last_sync !== 'N/A' ? 'Active' : 'Offline'}</div>
            </div>
        </div>
        `;
    }).join('');

    // Bind click cho nút Xóa
    listWrapper.querySelectorAll('.admin-btn-delete-user').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            adminDeleteUser(btn.dataset.username);
        });
    });
    listWrapper.querySelectorAll('.admin-btn-extend-user').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            adminPromptExtendUser(btn.dataset.username);
        });
    });
    listWrapper.querySelectorAll('.admin-btn-toggle-user').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            adminToggleUser(btn.dataset.username, btn.dataset.status);
        });
    });
    listWrapper.querySelectorAll('.admin-btn-logout-user').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            adminLogoutUser(btn.dataset.username);
        });
    });

    // Bind click cho từng card
    listWrapper.querySelectorAll('.admin-user-card').forEach(card => {
        card.addEventListener('click', () => viewUserShops(card.dataset.username));
    });
}

async function viewUserShops(username) {
    const sess = await checkDashAuth();
    if (!sess) return;

    // Highlight card
    document.querySelectorAll('.admin-user-card').forEach(c => {
        c.style.borderColor = 'rgba(82,43,133,0.3)';
        c.style.background = 'rgba(255,255,255,0.03)';
    });
    const activeCard = Array.from(document.querySelectorAll('.admin-user-card')).find(c => c.dataset.username === username);
    if (activeCard) {
        activeCard.style.borderColor = 'var(--primary)';
        activeCard.style.background = 'rgba(207,67,247,0.08)';
    }

    const detailEmpty = document.getElementById('admin-detail-empty');
    const detailContent = document.getElementById('admin-detail-content');
    detailEmpty.style.display = 'none';
    detailContent.style.display = 'block';
    detailContent.innerHTML = `<div style="text-align:center;padding:50px;color:#7c6fa0;">⏳ Đang tải dữ liệu của <b>${dashEscapeHtml(username)}</b>...</div>`;

    const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
    try {
        const resp = await fetch(`${syncUrl}/api/admin/get-user-data`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ admin_token: sess.token, target_username: username })
        });
        const res = await resp.json();
        if (res.ok) {
            adminViewUserShops = res.shops || {};
            renderAdminUserDetail(username, res);
        } else {
            detailContent.innerHTML = `<div style="color:#ef4444;text-align:center;padding:20px;">❌ Lỗi: ${dashEscapeHtml(res.error)}</div>`;
        }
    } catch (e) {
        detailContent.innerHTML = `<div style="color:#ef4444;text-align:center;padding:20px;">❌ Lỗi kết nối server</div>`;
    }
}

function renderAdminUserDetail(username, userData) {
    const detailContent = document.getElementById('admin-detail-content');
    const userShops = userData.shops || {};
    // order chỉ dùng để ưu tiên sắp xếp. Cloud có thể thiếu order key nên vẫn phải cộng đủ Object.keys(shops).
    const shopKeys = adminCloudShopKeys(userData);

    const safeUsername = dashEscapeHtml(username);
    let html = `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;padding-bottom:15px;border-bottom:1px solid var(--border);">
            <div>
                <h3 style="font-family:var(--font-head);font-size:18px;color:#fff;">📂 Dữ liệu Shop: ${safeUsername}</h3>
                <p style="font-size:12px;color:var(--text-muted)">
                    Quyền hạn: ${userData.role === 'admin' 
                        ? `<span style="font-size:10px;padding:2px 8px;border-radius:6px;background:linear-gradient(45deg,#FFD700,#FFA500);color:#000;font-weight:900;margin:0 4px;">👑 ADMINISTRATOR</span>` 
                        : `<span style="font-size:10px;padding:2px 8px;border-radius:6px;background:rgba(255,255,255,0.1);color:#fff;font-weight:700;margin:0 4px;">USER</span>`
                    } • <b>${shopKeys.length}</b> shops trên Cloud
                </p>
            </div>
            <div style="display:flex;gap:8px;">
                <button class="btn btn-secondary btn-sm admin-btn-change-role" data-username="${safeUsername}" data-role="${dashEscapeHtml(userData.role || 'user')}" style="background:rgba(59,130,246,0.1);color:#60a5fa;border-color:rgba(59,130,246,0.2)">🛡 Đổi Quyền</button>
                <button class="btn btn-secondary btn-sm admin-btn-reset-pw" data-username="${safeUsername}">🔑 Reset Pass</button>
                <button class="btn btn-danger btn-sm admin-btn-delete-cloud-all" data-username="${safeUsername}">🗑 Xóa sạch Cloud</button>
            </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill, minmax(280px, 1fr));gap:12px;">
    `;

    if (shopKeys.length === 0) {
        html += `<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--text-muted);">Người dùng này chưa có dữ liệu shop nào trên Cloud.</div>`;
    } else {
        html += shopKeys.map(key => {
            const s = userShops[key] || {};
            // STONK V30: Hỗ trợ cả data lồng {shop:{...}, cookies:[...]} và flat {name,...}
            const brand = (s.shop && s.shop.aadvid) ? s.shop : s;
            const avatar = dashSafeImageUrl(brand.shopAvatar || brand.shopLogo || '');
            const realName = adminMasterShopDisplayName(s, key);
            // Hiển seller_id thay vì aadvid (như sếp đã thống nhất)
            const sellerId = brand.seller_id || brand.oec_seller_id || key;
            const aadvid = brand.aadvid || key;
            const exportTime = s.exportedAt ? new Date(s.exportedAt).toLocaleTimeString('vi-VN', {hour:'2-digit', minute:'2-digit', hour12:false}) : '--:--';

            // Trích xuất KPI thông minh (Hỗ trợ cả dữ liệu cũ và mới)
            const st = brand.statistics || {};
            const cost = brand.cost || st.cost || 0;
            const gmv  = brand.gmv  || st.onsite_roi2_shopping_value || 0;
            const roi  = brand.roi  || st.onsite_roi2_shopping || 0;

            return `
                <div class="admin-shop-card" style="background:rgba(255,255,255,0.04);border:1px solid rgba(207,67,247,0.2);border-radius:12px;padding:15px;display:flex;flex-direction:column;gap:12px;transition:all 0.2s;box-shadow:0 4px 15px rgba(0,0,0,0.1);">
                    <div style="display:flex;align-items:center;gap:12px;">
                        <div style="width:42px;height:42px;background:rgba(255,255,255,0.08);border:2px solid rgba(207,67,247,0.3);border-radius:50%;display:flex;align-items:center;justify-content:center;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.2);flex-shrink:0;">
                            ${avatar ? `<img src="${avatar}" style="width:100%;height:100%;object-fit:cover;">` : `<span style="font-size:20px">🏪</span>`}
                        </div>
                        <div style="flex:1;min-width:0">
                            <div style="font-size:14px;font-weight:900;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;letter-spacing:0.3px" title="${dashEscapeHtml(realName)}">${dashEscapeHtml(realName)}</div>
                            <div style="font-size:10px;color:rgba(167,139,250,0.8);font-family:monospace;">SID: <b>${dashEscapeHtml(sellerId)}</b> • Ads: <small>${dashEscapeHtml(String(aadvid).slice(-6))}</small></div>
                        </div>
                    </div>
                    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:5px;text-align:center;background:rgba(255,255,255,0.02);padding:8px;border-radius:8px;">
                        <div>
                            <div style="font-size:9px;color:var(--text-muted)">CHI TIÊU</div>
                            <div style="font-size:11px;font-weight:700;color:var(--orange)">${fmtShort(cost)}</div>
                        </div>
                        <div>
                            <div style="font-size:9px;color:var(--text-muted)">DOANH THU</div>
                            <div style="font-size:11px;font-weight:700;color:var(--green)">${fmtShort(gmv)}</div>
                        </div>
                        <div>
                            <div style="font-size:9px;color:var(--text-muted)">ROI</div>
                            <div style="font-size:11px;font-weight:700;color:#60a5fa">${roi}</div>
                        </div>
                    </div>
                    <div style="display:flex;gap:6px;">
                        <button class="btn btn-primary btn-sm admin-btn-access-shop" data-key="${dashEscapeHtml(key)}" style="flex:1.2;font-size:10px;padding:6px;border-radius:6px;" title="Vào trực tiếp shop (Nạp Cookie)">🔗 Vào Shop</button>
                        <button class="btn btn-secondary btn-sm admin-btn-view-config" data-key="${dashEscapeHtml(key)}" style="flex:0.8;font-size:10px;padding:6px;border-radius:6px;">⚙️ Config</button>
                        <button class="btn btn-primary btn-sm admin-btn-import-shop" data-key="${dashEscapeHtml(key)}" style="flex:1.5;font-size:10px;padding:6px;background:linear-gradient(90deg,#059669,#10b981);border:none;border-radius:6px;font-weight:700;" title="Chép shop này vào Dashboard của bạn">📥 Import Dash</button>
                        <button class="btn btn-danger btn-sm admin-btn-delete-single-cloud" data-username="${safeUsername}" data-key="${dashEscapeHtml(key)}" style="flex:0.5;font-size:10px;padding:6px;border-radius:6px;background:rgba(239,68,68,0.1);color:#ef4444;border:1px solid rgba(239,68,68,0.2)" title="Xóa shop này khỏi Cloud của User">🗑</button>
                    </div>
                </div>
            `;
        }).join('');
    }

    html += `</div>`;
    detailContent.innerHTML = html;

    // Gắn sự kiện cho các nút Admin (Cải thiện Master Admin)
    detailContent.querySelectorAll('.admin-btn-change-role').forEach(btn => {
        btn.addEventListener('click', () => adminChangeRole(btn.dataset.username, btn.dataset.role));
    });
    detailContent.querySelectorAll('.admin-btn-reset-pw').forEach(btn => {
        btn.addEventListener('click', () => adminResetPassword(btn.dataset.username));
    });
    detailContent.querySelectorAll('.admin-btn-delete-cloud-all').forEach(btn => {
        btn.addEventListener('click', () => {
            if(confirm("Xóa SẠCH TOÀN BỘ shop trên Cloud của user này? (Không xóa tài khoản).")) {
                adminDeleteUserCloud(btn.dataset.username);
            }
        });
    });
    detailContent.querySelectorAll('.admin-btn-delete-single-cloud').forEach(btn => {
        btn.addEventListener('click', () => adminDeleteUserSpecificShop(btn.dataset.username, btn.dataset.key));
    });

    detailContent.querySelectorAll('.admin-btn-access-shop').forEach(btn => {
        btn.addEventListener('click', () => adminAccessShop(username, btn.dataset.key));
    });
    detailContent.querySelectorAll('.admin-btn-view-config').forEach(btn => {
        btn.addEventListener('click', () => adminViewConfig(username, btn.dataset.key));
    });
    detailContent.querySelectorAll('.admin-btn-import-shop').forEach(btn => {
        btn.addEventListener('click', () => adminImportShop(username, btn.dataset.key));
    });
}

// Admin: Import shop của user vào Dashboard cá nhân của Admin
async function adminImportShop(username, key) {
    const rawShop = adminViewUserShops[key];
    if (!rawShop) return showToast('❌ Không tìm thấy dữ liệu shop');

    stonkModal({
        title: 'Import Shop User',
        body: `Sao chép shop <b>${adminMasterShopDisplayName(rawShop, key)}</b> vào Dashboard của bạn để theo dõi chỉ số?`,
        icon: '📥',
        confirmText: '📥 Import Ngay',
        cancelText: 'Hủy',
        onConfirm: () => {
            try {
                // Xử lý lỗi: Nếu server trả về mảng [ {shop...} ] thì giải nén lấy phần tử đầu
                let baseData = Array.isArray(rawShop) ? rawShop[0] : rawShop;
                const shopKey = upsertShopRecord(baseData, key, {
                    source_username: username,
                    source_shop_key: key
                });
                if (!shopKey) throw new Error("ID shop không hợp lệ (Missing SID/AdsID)");
                
                saveShops();
                renderAll();
                showToast(`✅ Đã Import shop ${shops[shopKey].shopRealName}! Đang nạp dữ liệu...`);
                
                // TỰ ĐỘNG FETCH DATA NGAY LẬP TỨC ĐỂ HIỆN SỐ
                if (window.fetchShop) {
                    window.fetchShop(shopKey);
                }
            } catch(e) {
                console.error('[Admin] Import failed:', e);
                showToast('❌ Lỗi khi import shop: ' + e.message);
            }
        }
    });
}

// Hàm hỗ trợ truy cập Shop an toàn (Non-destructive)
async function adminAccessShop(username, key) {
    const shop = adminViewUserShops[key];
    if (!shop) return showToast('❌ Lỗi: Không thấy dữ liệu shop');
    const accessShop = normalizeIncomingShopRecord(shop, key, { source_username: username, source_shop_key: key });

    stonkModal({
        title: 'Truy cập Shop User',
        body: `Hệ thống sẽ nạp Cookie của shop ${accessShop.shopRealName || accessShop.name} để bạn truy cập. Phiên làm việc của bạn trên Dashboard vẫn được giữ nguyên.`,
        confirmText: '🚀 Vào Shop',
        cancelText: 'Hủy',
        onConfirm: async () => {
            showToast('⏳ Đang nạp Cookie & Mở tab...');
            chrome.runtime.sendMessage({ action: 'ADMIN_ACCESS_SHOP', shop: accessShop }, (resp) => {
                if (resp && resp.success) {
                    showToast('✅ Đã mở tab TikTok Seller Center!');
                } else {
                    showToast('❌ Lỗi nạp Cookie.');
                }
            });
        }
    });
}

function bindAdminCreateUserButton() {
    const btn = document.getElementById('btn-admin-add-user-toggle');
    if (!btn || btn.dataset.createUserBound === '1') return;
    btn.dataset.createUserBound = '1';
    btn.addEventListener('click', adminPromptCreateUser);
}

function adminPromptCreateUser() {
    const wrap = document.createElement('div');
    wrap.innerHTML = `
        <div style="text-align:left;display:grid;gap:8px;width:min(360px,calc(100vw - 120px));max-width:100%;max-height:calc(100vh - 210px);box-sizing:border-box;overflow-y:auto;padding-right:3px">
            <div style="font-size:12px;color:#c4b5fd;line-height:1.45">Nhập đủ thông tin một lần để tạo tài khoản mới.</div>
            <label class="form-label">Tên đăng nhập</label>
            <input id="admin-create-username" class="form-input" autocomplete="off" placeholder="Ví dụ: user_shop01" style="width:100%;max-width:100%;box-sizing:border-box">
            <label class="form-label">Tên hiển thị</label>
            <input id="admin-create-display" class="form-input" autocomplete="off" placeholder="Ví dụ: Nguyễn Văn" style="width:100%;max-width:100%;box-sizing:border-box">
            <label class="form-label">Email</label>
            <input id="admin-create-email" class="form-input" type="email" autocomplete="off" placeholder="name@example.com" style="width:100%;max-width:100%;box-sizing:border-box">
            <label class="form-label">Số điện thoại</label>
            <input id="admin-create-phone" class="form-input" type="tel" autocomplete="off" placeholder="09xxxxxxxx" style="width:100%;max-width:100%;box-sizing:border-box">
            <label class="form-label">Mật khẩu</label>
            <input id="admin-create-password" class="form-input" type="password" autocomplete="new-password" placeholder="Nhập mật khẩu" style="width:100%;max-width:100%;box-sizing:border-box">
            <label class="form-label">Quyền tài khoản</label>
            <select id="admin-create-role" class="form-input" style="width:100%;max-width:100%;box-sizing:border-box">
                <option value="user">User</option>
                <option value="admin">Admin</option>
            </select>
            <label class="form-label">Thời hạn</label>
            <select id="admin-create-expiry-select" class="form-input" style="width:100%;max-width:100%;box-sizing:border-box">
                <option value="lifetime">Vĩnh viễn</option>
                <option value="1">1 tháng</option>
                <option value="2">2 tháng</option>
                <option value="3">3 tháng</option>
                <option value="custom">Tùy chỉnh số tháng</option>
            </select>
            <div id="admin-create-expiry-custom-wrap" style="display:none">
                <label class="form-label">Số tháng tùy chỉnh</label>
                <input id="admin-create-expiry-custom" class="form-input" type="number" min="1" max="36" value="1" style="width:100%;max-width:100%;box-sizing:border-box">
            </div>
        </div>
    `;
    const select = wrap.querySelector('#admin-create-expiry-select');
    select?.addEventListener('change', () => {
        const customWrap = wrap.querySelector('#admin-create-expiry-custom-wrap');
        if (customWrap) customWrap.style.display = select.value === 'custom' ? 'block' : 'none';
    });
    stonkModal({
        title: 'Tạo user mới',
        body: wrap,
        icon: '💡',
        confirmText: 'Tạo user',
        cancelText: 'Hủy',
        confirmClass: 'btn-create-user-confirm',
        cancelClass: 'btn-create-user-cancel',
        onConfirm: () => {
            const un = wrap.querySelector('#admin-create-username')?.value.trim();
            const display = wrap.querySelector('#admin-create-display')?.value.trim();
            const email = wrap.querySelector('#admin-create-email')?.value.trim().toLowerCase();
            let phone = wrap.querySelector('#admin-create-phone')?.value.trim().replace(/[\s.()\-]/g, '') || '';
            if (phone.startsWith('+84')) phone = `0${phone.slice(3)}`;
            else if (phone.startsWith('84')) phone = `0${phone.slice(2)}`;
            const pw = wrap.querySelector('#admin-create-password')?.value.trim();
            const role = wrap.querySelector('#admin-create-role')?.value || 'user';
            const mode = wrap.querySelector('#admin-create-expiry-select')?.value || 'lifetime';
            const durationValue = mode === 'custom'
                ? String(Math.max(1, Math.min(36, Number(wrap.querySelector('#admin-create-expiry-custom')?.value || 1))))
                : (mode === 'lifetime' ? 'vinhvien' : mode);
            if (!/^[a-z][a-z0-9._]{3,31}$/.test((un || '').toLowerCase())) return showToast('⚠️ Username chưa đúng định dạng');
            if (!display || display.length < 2) return showToast('⚠️ Chưa nhập tên hiển thị');
            if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(email || '')) return showToast('⚠️ Email chưa đúng định dạng');
            if (!/^0(?:3|5|7|8|9)\d{8}$/.test(phone)) return showToast('⚠️ Số điện thoại chưa đúng định dạng');
            if (!pw || pw.length < 6) return showToast('⚠️ Mật khẩu tối thiểu 6 ký tự');
            doAdminAddUser(un.toLowerCase(), pw, role, durationValue, display, email, phone);
        }
    });
    setTimeout(() => wrap.querySelector('#admin-create-username')?.focus(), 60);
}

function promptAdminUserExpiry(un, pw, role = 'user') {
    const wrap = document.createElement('div');
    wrap.innerHTML = `
        <div style="text-align:left">
            <div style="font-size:12px;color:#c4b5fd;margin-bottom:10px">Tài khoản: <b>${dashEscapeHtml(un)}</b> · Quyền: <b>${dashEscapeHtml(role)}</b></div>
            <label class="form-label">Thời hạn nhanh</label>
            <select id="admin-user-expiry-select" class="form-input" style="margin-bottom:10px">
                <option value="lifetime">Vĩnh viễn</option>
                <option value="1">1 tháng</option>
                <option value="2">2 tháng</option>
                <option value="3">3 tháng</option>
                <option value="custom">Tùy chỉnh số tháng</option>
            </select>
            <div id="admin-user-expiry-custom-wrap" style="display:none">
                <label class="form-label">Số tháng tùy chỉnh</label>
                <input id="admin-user-expiry-custom" class="form-input" type="number" min="1" max="36" value="1">
            </div>
        </div>
    `;
    const select = wrap.querySelector('#admin-user-expiry-select');
    select?.addEventListener('change', () => {
        const customWrap = wrap.querySelector('#admin-user-expiry-custom-wrap');
        if (customWrap) customWrap.style.display = select.value === 'custom' ? 'block' : 'none';
    });
    stonkModal({
        title: 'Chọn thời hạn',
        body: wrap,
        confirmText: 'Tạo user',
        cancelText: 'Vĩnh viễn',
        onConfirm: () => {
            const mode = wrap.querySelector('#admin-user-expiry-select')?.value || 'lifetime';
            const value = mode === 'custom'
                ? String(Math.max(1, Math.min(36, Number(wrap.querySelector('#admin-user-expiry-custom')?.value || 1))))
                : mode;
            doAdminAddUser(un, pw, role, value);
        },
        onCancel: () => doAdminAddUser(un, pw, role, 'vinhvien')
    });
}

async function adminShowNoticeManager() {
    const wrap = document.createElement('div');
    wrap.innerHTML = `
        <div style="text-align:left;width:min(760px,calc(100vw - 72px));max-width:100%;box-sizing:border-box;max-height:68vh;overflow:auto">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;flex-wrap:wrap">
                <div style="font-size:12px;color:#c4b5fd;font-weight:800">Quản lý thông báo đã gửi</div>
                <button id="notice-manager-refresh" class="btn btn-secondary" style="padding:6px 10px;font-size:11px;white-space:nowrap">↻ Làm mới</button>
            </div>
            <div id="notice-manager-list" style="display:flex;flex-direction:column;gap:8px;max-width:100%;overflow:hidden">
                <div style="padding:20px;text-align:center;color:#94a3b8">Đang tải...</div>
            </div>
        </div>
    `;
    stonkModal({
        title: 'Quản lý thông báo',
        body: wrap,
        icon: '📋',
        confirmText: 'Đóng'
    });
    const load = async () => {
        const listEl = wrap.querySelector('#notice-manager-list');
        if (!listEl) return;
        listEl.innerHTML = '<div style="padding:20px;text-align:center;color:#94a3b8">Đang tải...</div>';
        const sess = await checkDashAuth();
        const res = await callBackend('/api/admin/list-notices', { admin_token: sess.token });
        if (!res.ok) {
            listEl.innerHTML = `<div style="padding:20px;text-align:center;color:#fca5a5">❌ ${dashEscapeHtml(res.error || 'Lỗi tải thông báo')}</div>`;
            return;
        }
        const notices = Array.isArray(res.notices) ? res.notices : [];
        if (!notices.length) {
            listEl.innerHTML = '<div style="padding:20px;text-align:center;color:#94a3b8">Chưa có thông báo nào.</div>';
            return;
        }
        listEl.innerHTML = notices.map(n => {
            const active = n.active !== false;
            const typeLabel = n.type === 'update' ? 'Cập nhật' : (n.type === 'promo' ? 'Quảng cáo' : 'Thông báo');
            const target = n.target || 'all';
            const targetVersion = n.target_client_version ? ` · dưới V${dashEscapeHtml(n.target_client_version)}` : '';
            return `
                <div class="notice-manager-card" data-id="${dashEscapeHtml(n.id)}" style="border:1px solid ${active ? 'rgba(34,197,94,.35)' : 'rgba(148,163,184,.22)'};background:rgba(15,23,42,.62);border-radius:12px;padding:12px;box-sizing:border-box;max-width:100%;overflow:hidden">
                    <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;flex-wrap:wrap">
                        <div style="min-width:0;flex:1 1 360px;max-width:100%">
                            <div style="font-weight:900;color:#fff;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${dashEscapeHtml(n.title || 'Không tiêu đề')}</div>
                            <div style="font-size:10px;color:#a78bfa;margin-top:2px">${typeLabel} · ${dashEscapeHtml(target)}${targetVersion} · ${dashEscapeHtml(n.display_mode || 'once')} · ${dashEscapeHtml(n.priority || 'normal')}</div>
                            <div style="font-size:11px;color:#cbd5e1;margin-top:7px;line-height:1.35;max-height:42px;overflow:hidden">${dashEscapeHtml(n.body || '')}</div>
                            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;font-size:10px;color:#e5e7eb">
                                <span>👁 ${Number(n.view_count) || 0} user xem</span>
                                <span>🖱 ${Number(n.click_count) || 0} user bấm</span>
                                <span>📅 ${dashEscapeHtml((n.created_at || '').slice(0, 16).replace('T', ' '))}</span>
                                <span style="color:${active ? '#86efac' : '#fca5a5'}">${active ? 'Đang bật' : 'Đã tắt'}</span>
                            </div>
                        </div>
                        <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end;flex:0 1 190px;min-width:0">
                            <button class="btn btn-sm notice-toggle" data-active="${active ? '1' : '0'}" style="padding:4px 8px;font-size:10px">${active ? 'Tắt' : 'Bật lại'}</button>
                            <button class="btn btn-sm notice-detail" style="padding:4px 8px;font-size:10px">Chi tiết</button>
                            <button class="btn btn-sm btn-outline-danger notice-delete" style="padding:4px 8px;font-size:10px">Xóa</button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
        listEl.querySelectorAll('.notice-toggle').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                const card = e.target.closest('.notice-manager-card');
                const active = btn.dataset.active === '1';
                const sess = await checkDashAuth();
                const res = await callBackend('/api/admin/set-notice-active', { admin_token: sess.token, notice_id: card.dataset.id, active: !active });
                showToast(res.ok ? '✅ Đã cập nhật thông báo' : `❌ ${res.error || 'Lỗi cập nhật'}`);
                load();
            });
        });
        listEl.querySelectorAll('.notice-detail').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const card = e.target.closest('.notice-manager-card');
                const notice = notices.find(n => n.id === card.dataset.id);
                if (!notice) return;
                const usersViewed = (notice.view_users || []).join(', ') || '—';
                const usersClicked = (notice.click_users || []).join(', ') || '—';
                stonkAlert('Chi tiết thông báo', `Đã xem: ${usersViewed}\n\nĐã bấm: ${usersClicked}`, '📊');
            });
        });
        listEl.querySelectorAll('.notice-delete').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const card = e.target.closest('.notice-manager-card');
                stonkModal({
                    title: 'Xóa thông báo?',
                    body: 'Thông báo sẽ bị xóa khỏi server và không hiện lại cho user chưa cập nhật.',
                    icon: '🗑️',
                    confirmText: 'Xóa',
                    cancelText: 'Hủy',
                    onConfirm: async () => {
                        const sess = await checkDashAuth();
                        const res = await callBackend('/api/admin/delete-notice', { admin_token: sess.token, notice_id: card.dataset.id });
                        showToast(res.ok ? '✅ Đã xóa thông báo' : `❌ ${res.error || 'Lỗi xóa'}`);
                        adminShowNoticeManager();
                    }
                });
            });
        });
    };
    wrap.querySelector('#notice-manager-refresh')?.addEventListener('click', load);
    load();
}

function adminPromptCreateNotice() {
    const wrap = document.createElement('div');
    wrap.innerHTML = `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;text-align:left">
            <label>Loại
                <select id="notice-type" class="form-input">
                    <option value="update">Cập nhật bản mới</option>
                    <option value="promo">Quảng cáo/ưu đãi</option>
                    <option value="notice" selected>Thông báo chung</option>
                </select>
            </label>
            <label>Mẫu nhanh
                <select id="notice-template" class="form-input">
                    <option value="custom">Tự viết</option>
                    <option value="update">Yêu cầu cập nhật bản mới</option>
                    <option value="renew">Nhắc gia hạn tài khoản</option>
                    <option value="maintenance">Bảo trì hệ thống</option>
                    <option value="promo">Chương trình ưu đãi</option>
                </select>
            </label>
            <label>Đối tượng
                <select id="notice-target" class="form-input">
                    <option value="all">Tất cả</option>
                    <option value="users">Chỉ user</option>
                    <option value="admins">Chỉ admin</option>
                </select>
            </label>
            <label>Hiển thị
                <select id="notice-display-mode" class="form-input">
                    <option value="once" selected>Chỉ 1 lần</option>
                    <option value="every_login">Mỗi lần mở/login</option>
                </select>
            </label>
            <label>Mức độ
                <select id="notice-priority" class="form-input">
                    <option value="normal">Bình thường</option>
                    <option value="important">Quan trọng</option>
                    <option value="force">Bắt buộc</option>
                </select>
            </label>
            <label>Version cập nhật
                <input id="notice-target-version" class="form-input" value="56.5.1" placeholder="VD: 56.5.1">
            </label>
        </div>
        <label style="display:block;margin-top:10px;text-align:left">Tiêu đề
            <input id="notice-title" class="form-input" value="Thông báo STONK">
        </label>
        <label style="display:block;margin-top:10px;text-align:left">Nội dung
            <textarea id="notice-body" class="form-input" rows="4" style="resize:vertical">STONK AI GMV có thông báo mới. Vui lòng kiểm tra và thực hiện theo hướng dẫn.</textarea>
        </label>
        <label style="display:block;margin-top:10px;text-align:left">Link nút bấm
            <input id="notice-button-url" class="form-input" value="">
        </label>
    `;
    const templates = {
        update: {
            type: 'update',
            title: 'Cập nhật STONK AI GMV',
            body: 'Vui lòng cập nhật STONK AI GMV bản mới để tiếp tục sử dụng ổn định và đầy đủ tính năng.',
            url: STONK_UPDATE_URL,
            priority: 'important',
            display: 'every_login'
        },
        renew: {
            type: 'notice',
            title: 'Nhắc gia hạn tài khoản',
            body: 'Tài khoản STONK của bạn sắp hết hạn. Vui lòng liên hệ admin để gia hạn và tránh gián đoạn vận hành.',
            url: STONK_RENEW_URL,
            priority: 'important',
            display: 'once'
        },
        maintenance: {
            type: 'notice',
            title: 'Thông báo bảo trì',
            body: 'STONK sẽ có thời gian bảo trì ngắn. Nếu thao tác cloud bị gián đoạn, vui lòng thử lại sau ít phút.',
            url: '',
            priority: 'normal',
            display: 'once'
        },
        promo: {
            type: 'promo',
            title: 'Ưu đãi STONK',
            body: 'STONK đang có chương trình ưu đãi/dịch vụ mới dành cho seller. Bấm xem thêm để biết chi tiết.',
            url: STONK_UPDATE_URL,
            priority: 'normal',
            display: 'once'
        }
    };
    const applyTemplate = (key) => {
        const tpl = templates[key];
        if (!tpl) return;
        wrap.querySelector('#notice-type').value = tpl.type;
        wrap.querySelector('#notice-title').value = tpl.title;
        wrap.querySelector('#notice-body').value = tpl.body;
        wrap.querySelector('#notice-button-url').value = tpl.url;
        wrap.querySelector('#notice-priority').value = tpl.priority;
        wrap.querySelector('#notice-display-mode').value = tpl.display;
    };
    wrap.querySelector('#notice-template')?.addEventListener('change', e => applyTemplate(e.target.value));
    stonkModal({
        title: 'Gửi thông báo tới user',
        body: wrap,
        icon: '📣',
        confirmText: 'Gửi',
        cancelText: 'Hủy',
        onConfirm: async () => {
            const type = wrap.querySelector('#notice-type')?.value || 'notice';
            const title = wrap.querySelector('#notice-title')?.value.trim() || '';
            const body = wrap.querySelector('#notice-body')?.value.trim() || '';
            if (!title || !body) return showToast('⚠️ Thiếu tiêu đề hoặc nội dung');
            const targetVersion = wrap.querySelector('#notice-target-version')?.value.trim() || '';
            const sess = await checkDashAuth();
            const res = await callBackend('/api/admin/create-notice', {
                admin_token: sess.token,
                type,
                title,
                body,
                button_text: type === 'update' ? 'Cập nhật ngay' : 'Mở liên kết',
                button_url: wrap.querySelector('#notice-button-url')?.value.trim() || (type === 'update' ? STONK_UPDATE_URL : ''),
                target: wrap.querySelector('#notice-target')?.value || 'all',
                target_client_version: type === 'update' ? targetVersion : '',
                priority: wrap.querySelector('#notice-priority')?.value || 'normal',
                display_mode: wrap.querySelector('#notice-display-mode')?.value || 'once',
                active: true
            });
            showToast(res.ok ? '✅ Đã tạo thông báo' : `❌ ${res.error || 'Lỗi tạo thông báo'}`);
        }
    });
}

async function doAdminAddUser(un, pw, role = 'user', durationValue = 'vinhvien', display = '', email = '', phone = '') {
    const sess = await checkDashAuth();
    const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
    const rawDuration = String(durationValue || '').trim().toLowerCase();
    const months = /^\d+$/.test(rawDuration) ? Math.max(1, Math.min(36, Number(rawDuration))) : null;
    try {
        const resp = await fetch(`${syncUrl}/api/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                admin_token: sess.token,
                username: un,
                password: pw,
                display: display || un,
                email,
                phone,
                role,
                lifetime: months ? false : true,
                duration_months: months
            })
        });
        const res = await resp.json();
        if (res.ok) {
            showToast(`✅ Đã tạo user ${un} · ${res.license_label || (months ? `${months} tháng` : 'Vĩnh viễn')}`);
            fetchAdminUserList();
        } else {
            showToast('❌ Lỗi tạo user: ' + res.error);
        }
    } catch(e) { showToast('❌ Lỗi kết nối server.'); }
}

async function adminResetUserPassword(username) {
    stonkModal({
        title: 'Reset Password',
        body: `Đặt mật khẩu mới cho user: ${username}`,
        isInput: true,
        confirmText: 'Cập nhật',
        onConfirm: async (newPw) => {
            if (!newPw) return;
            const sess = await checkDashAuth();
            const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
            try {
                const resp = await fetch(`${syncUrl}/api/admin/reset-password`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ admin_token: sess.token, target_username: username, new_password: newPw })
                });
                const res = await resp.json();
                if (res.ok) showToast('✅ Reset mật khẩu thành công!');
                else showToast('❌ Lỗi: ' + res.error);
            } catch(e) { showToast('❌ Lỗi server.'); }
        }
    });
}

async function adminDeleteCloudData(username) {
    stonkModal({
        title: 'Bình tĩnh!',
        body: `Bạn có chắc muốn XÓA SẠCH dữ liệu Cloud của ${username}? Thao tác này không thể hoàn tác.`,
        confirmText: '🔥 Xóa Ngay',
        cancelText: 'Hủy',
        onConfirm: async () => {
            const sess = await checkDashAuth();
            const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
            try {
                const resp = await fetch(`${syncUrl}/api/admin/delete-user-data`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ admin_token: sess.token, target_username: username })
                });
                const res = await resp.json();
                if (res.ok) {
                    showToast('✅ Đã xóa sạch dữ liệu Cloud!');
                    fetchAdminUserList();
                    document.getElementById('admin-detail-empty').style.display = 'block';
                    document.getElementById('admin-detail-content').style.display = 'none';
                } else showToast('❌ Lỗi: ' + res.error);
            } catch(e) { showToast('❌ Lỗi server.'); }
        }
    });
}

setInterval(async () => {
    if (await dashGetAutoSyncEnabled()) {
        const sess = await checkDashAuth();
        if (!sess) return;
        
        try {
            const syncUrl = sess.syncUrl || 'https://sync.stonkagency.vn';
            const url = `${syncUrl}/api/download?username=${encodeURIComponent(sess.username)}&token=${encodeURIComponent(sess.token)}`;
            const resp = await fetch(url, {
                method: 'GET',
                headers: { 'Accept': 'application/json' }
            });
            const res = await resp.json();
            if (res.ok && res.shops) {
                const cloudIds = Object.keys(res.shops);
                const localIds = Object.keys(shops || {});
                
                // Chỉ cập nhật nếu có shop mới ở Cloud mà máy này chưa có
                const hasNew = cloudIds.some(id => !localIds.includes(id));
                if (hasNew) {
                    // Cập nhật local - Chuẩn hóa dữ liệu từ Cloud (Dùng key từ Cloud làm seller_id)
                    let rawShops = res.shops || {};
                    Object.keys(rawShops).forEach(key => {
                        upsertShopRecord(rawShops[key], key);
                    });
                    shopOrder = (res.order || Object.keys(shops))
                        .map(k => Object.keys(shops).find(x => x === k || shops[x].aadvid === k || shops[x].seller_id === k || shops[x].oec_seller_id === k) || k)
                        .filter((k, idx, arr) => shops[k] && arr.indexOf(k) === idx);
                    await saveShops();
                    renderAll();
                    showToast(`✨ CRM: Phát hiện ${cloudIds.length - localIds.length} shop mới từ Cloud!`);
                }
            }
        } catch (e) {
            console.error('[Sync] Polling error:', e);
        }
    }
}, 5 * 60 * 1000); // 5 phút quét 1 lần

// ===== MASTER ADMIN: FUNCTIONS =====

async function adminDeleteUser(username) {
    if (username === 'admin') return alert('Cấm xóa Master Admin');
    if (!confirm(`XÓA VĨNH VIỄN tài khoản "${username}" và TOÀN BỘ dữ liệu của họ? Hành động này không thể hoàn tác.`)) return;
    
    try {
        const sess = await checkDashAuth();
        const res = await callBackend('/api/admin/delete-user-data', { 
            admin_token: sess.token,
            target_username: username 
        });
        if (res.ok || res.success) {
            showToast('✅ Đã xóa vĩnh viễn user: ' + username);
            fetchAdminUserList();
            const modal = document.getElementById('modal-view-user-shops');
            if (modal) modal.style.display = 'none';
        } else {
            showToast('❌ Lỗi: ' + res.error);
        }
    } catch (e) {
        showToast('❌ Lỗi server khi xóa user.');
    }
}

function adminPromptExtendUser(username) {
    const wrap = document.createElement('div');
    wrap.innerHTML = `
        <div style="text-align:left">
            <div style="font-size:12px;color:#c4b5fd;margin-bottom:10px">Gia hạn cho: <b>${dashEscapeHtml(username)}</b></div>
            <label class="form-label">Thời hạn</label>
            <select id="admin-extend-expiry-select" class="form-input" style="margin-bottom:10px">
                <option value="1">1 tháng</option>
                <option value="2">2 tháng</option>
                <option value="3">3 tháng</option>
                <option value="custom">Tùy chỉnh số tháng</option>
                <option value="lifetime">Vĩnh viễn</option>
            </select>
            <div id="admin-extend-expiry-custom-wrap" style="display:none">
                <label class="form-label">Số tháng tùy chỉnh</label>
                <input id="admin-extend-expiry-custom" class="form-input" type="number" min="1" max="36" value="1">
            </div>
        </div>
    `;
    const select = wrap.querySelector('#admin-extend-expiry-select');
    select?.addEventListener('change', () => {
        const customWrap = wrap.querySelector('#admin-extend-expiry-custom-wrap');
        if (customWrap) customWrap.style.display = select.value === 'custom' ? 'block' : 'none';
    });
    stonkModal({
        title: 'Gia hạn tài khoản',
        body: wrap,
        confirmText: 'Gia hạn',
        cancelText: 'Hủy',
        onConfirm: async () => {
            const sess = await checkDashAuth();
            const body = { admin_token: sess.token, target_username: username };
            let endpoint = '/api/admin/extend-user';
            const mode = wrap.querySelector('#admin-extend-expiry-select')?.value || '1';
            if (mode === 'lifetime') {
                endpoint = '/api/admin/set-expiry';
                body.lifetime = true;
            } else {
                const months = mode === 'custom'
                    ? Math.max(1, Math.min(36, Number(wrap.querySelector('#admin-extend-expiry-custom')?.value || 1)))
                    : Number(mode);
                body.months = months;
            }
            const res = await callBackend(endpoint, body);
            showToast(res.ok ? `✅ Đã cập nhật hạn ${username}` : `❌ ${res.error || 'Lỗi gia hạn'}`);
            fetchAdminUserList();
        }
    });
}

async function adminToggleUser(username, status) {
    if (username === 'admin') return showToast('⚠️ Không khóa admin gốc');
    const sess = await checkDashAuth();
    const endpoint = status === 'disabled' ? '/api/admin/enable-user' : '/api/admin/disable-user';
    const res = await callBackend(endpoint, { admin_token: sess.token, target_username: username, reason: 'admin_action' });
    showToast(res.ok ? `✅ Đã ${status === 'disabled' ? 'mở khóa' : 'khóa'} ${username}` : `❌ ${res.error || 'Lỗi cập nhật'}`);
    fetchAdminUserList();
}

async function adminLogoutUser(username) {
    if (!confirm(`Đăng xuất từ xa user ${username}? User bản mới sẽ bị out ở lần check tiếp theo.`)) return;
    const sess = await checkDashAuth();
    const res = await callBackend('/api/admin/logout-user', { admin_token: sess.token, target_username: username });
    showToast(res.ok ? `✅ Đã gửi lệnh logout ${username}` : `❌ ${res.error || 'Lỗi logout'}`);
    fetchAdminUserList();
}

async function adminDeleteUserSpecificShop(username, key) {
    if (!confirm(`Xóa shop này khỏi tài khoản Cloud của user ${username}?`)) return;
    try {
        const sess = await checkDashAuth();
        const res = await callBackend('/api/admin/remove-shops', { 
            admin_token: sess.token,
            target_username: username,
            shop_keys: [key] 
        });
        if (res.ok || res.success) {
            showToast('✅ Đã xóa shop khỏi Cloud thành công!');
            viewUserShops(username); // Load lại danh sách shop của user đó
        } else {
            showToast('❌ Lỗi: ' + res.error);
        }
    } catch (e) {
        showToast('❌ Lỗi kết nối: ' + e.message);
    }
}

async function adminDeleteUserCloud(username) {
    if (!confirm(`Xóa TẤT CẢ shop trên Cloud của user ${username}?`)) return;
    try {
        const sess = await checkDashAuth();
        const res = await callBackend('/api/admin/remove-shops', { 
            admin_token: sess.token,
            target_username: username,
            delete_all: true 
        });
        if (res.ok || res.success) {
            showToast('✅ Đã dọn sạch Cloud của ' + username);
            viewUserShops(username);
        } else {
            showToast('❌ Lỗi: ' + res.error);
        }
    } catch (e) {
        showToast('❌ Lỗi server.');
    }
}

async function adminResetPassword(un) {
    const newPw = prompt(`Nhập mật khẩu MỚI cho user ${un}:`);
    if (!newPw) return;
    try {
        const sess = await checkDashAuth();
        const res = await callBackend('/api/admin/reset-password', { 
            admin_token: sess.token,
            target_username: un, 
            new_password: newPw
        });
        if (res.ok || res.success) {
            showToast(`✅ Đã đổi mật khẩu cho ${un}`);
        } else {
            showToast('❌ Lỗi: ' + res.error);
        }
    } catch (e) {
        showToast('❌ Lỗi server.');
    }
}

async function adminChangeRole(username, currentRole) {
    const newRole = (currentRole || 'user') === 'admin' ? 'user' : 'admin';
    const actionLabel = newRole === 'admin' ? 'NÂNG CẤP LÊN ADMIN' : 'HẠ CẤP XUỐNG USER';
    if (!confirm(`XÁC NHẬN: ${actionLabel} cho tài khoản "${username}"?`)) return;
    try {
        const sess = await checkDashAuth();
        const res = await callBackend('/api/register', { 
            admin_token: sess.token,
            username: username, 
            role: newRole,
            update_role: true
        });
        if (res.ok || res.success) {
            showToast(`✅ Đã đổi quyền ${username} thành ${newRole.toUpperCase()}`);
            fetchAdminUserList();
            viewUserShops(username); 
        } else {
            showToast('❌ Lỗi: ' + res.error);
        }
    } catch (e) {
        showToast('❌ Lỗi kết nối.');
    }
}

async function adminDeleteShops() {
    const selected = [];
    document.querySelectorAll('.manage-shop-check:checked').forEach(cb => selected.push(cb.dataset.key));
    if (selected.length === 0) return showToast('⚠️ Chọn ít nhất 1 shop để xóa');
    
    if (!confirm(`Xóa ${selected.length} shop đã chọn khỏi Cloud & Máy này?`)) return;

    try {
        const res = await removeShopsFromOwnCloud(selected);
        if (res.ok || res.success) {
            selected.forEach(k => {
                removeLocalShopState(k);
            });
            saveShops();
            renderAll();
            const modal = document.getElementById('modal-manage-shops');
            if (modal) modal.style.display = 'none';
            showToast(`✅ Đã xóa ${selected.length} shop(s)`);
        } else {
            showToast('❌ Lỗi: ' + res.error);
        }
    } catch (e) {
        showToast('❌ Lỗi: ' + e.message);
    }
}

async function adminDeleteLocalShop(key) {
    await deleteShopLocalOnly(key, { confirmFirst: true, rerenderManage: true });
}

async function adminDeleteCloudShop(key) {
    await deleteShopCloudAndLocal(key, { confirmFirst: true, rerenderManage: true });
}

// ===== REPORT TAB: SORTING =====
function renderReportShopList(filterText = '') {
    const container = document.getElementById('rp-shop-list');
    if (!container) return;

    let list = shopOrder.filter(k => shops[k]);
    if (filterText) {
        const query = filterText.toLowerCase();
        list = list.filter(k => (shops[k].name || '').toLowerCase().includes(query));
    }

    list.sort((a, b) => {
        let mA = dashGetShopMetrics(a), mB = dashGetShopMetrics(b);
        if (currentRpSort === 'name') return mA.name.localeCompare(mB.name, 'vi');
        if (currentRpSort === 'active') return mB.active - mA.active || mA.name.localeCompare(mB.name, 'vi');
        if (currentRpSort === 'gmv') return mB.totalGmv - mA.totalGmv || mA.name.localeCompare(mB.name, 'vi');
        if (currentRpSort === 'roi') return mB.roi - mA.roi || mB.totalGmv - mA.totalGmv;
        if (currentRpSort === 'orders') return mB.totalOrders - mA.totalOrders || mB.totalGmv - mA.totalGmv;
        return 0;
    });

    if (window.rpRenderManualList) window.rpRenderManualList(list);
}
window.renderReportShopList = renderReportShopList;

// ===== GUIDE MODAL =====
function openGuide() {
    const guideUrl = chrome.runtime.getURL('pages/guide.html');
    chrome.tabs.create({ url: guideUrl, active: true });
}
function closeGuide() {
    const modal = document.getElementById('modal-guide');
    if (modal) modal.style.display = 'none';
}
window.openGuide = openGuide; 
window.closeGuide = closeGuide;

/**
 * Utility: Gọi API Sync Server (Hỗ trợ Admin)
 */
async function callBackend(endpoint, body = {}) {
    try {
        const sess = await chrome.storage.local.get(STORAGE_AUTH_KEY);
        const auth = sess[STORAGE_AUTH_KEY] || {};
        const syncUrl = auth.syncUrl || 'https://sync.stonkagency.vn';
        
        const response = await fetch(`${syncUrl}${endpoint}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, client_version: STONK_CLIENT_VERSION })
        });
        
        if (!response.ok) {
            const err = await response.json().catch(() => ({ error: response.statusText }));
            if (err.code === 'UPGRADE_REQUIRED') {
                await dashLogoutForServer('UPGRADE_REQUIRED', `Cần cập nhật bản mới tại ${err.update_url || STONK_UPDATE_URL}`, err.update_url || STONK_UPDATE_URL);
            } else if (err.code === 'SUBSCRIPTION_EXPIRED') {
                await dashLogoutForServer('SUBSCRIPTION_EXPIRED', 'Tài khoản đã hết hạn. Vui lòng liên hệ để gia hạn.', err.renew_deep_link || STONK_RENEW_DEEP_LINK);
            } else if (err.code === 'USER_DISABLED' || err.code === 'SESSION_REVOKED' || err.code === 'AUTH_INVALID') {
                await dashLogoutForServer(err.code, err.error || 'Phiên đăng nhập không còn hợp lệ.', err.renew_deep_link || STONK_RENEW_DEEP_LINK);
            }
            return { ok: false, error: err.error || 'Server error' };
        }
        return await response.json();
    } catch (e) {
        console.error('[callBackend] Error:', e);
        return { ok: false, error: 'Kết nối server thất bại' };
    }
}
