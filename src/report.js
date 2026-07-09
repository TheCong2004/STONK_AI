// STONK AI GMV V56.5.1 — Report Tab
// 2-Section Design: ADS (period tabs) + SHOP (today/yesterday fixed)
// ==============================================

let rpData   = {};  // { aadvid: { status, today, yesterday, monthly, adsYesterday, adsMonth, stats7d, ads7d, balance, ... } }
let rpConfig = {};  // { aadvid: { groupId, targetRevenue, targetAdsPct, sendTime, autoSend, sheetsUrl } }
let rpPeriod = {};  // { aadvid: 'yd'|'7d'|'month' }
let rpZaloServer = 'https://zalo.stonkagency.vn/';
let rpPreviewShop = null;
let rpSentToday  = {};
let rpLogs       = {};  // { aadvid: { zalo: {ts, status, msg}, sheet: {ts, status, msg}, tg: {ts, status, msg} } }
let rpAlertConfig = { reportNoteText: '', reportNoteDays: ['6', '0'] };
let rpBatchDelay = 8;   // Delay (giây) giữa mỗi shop khi gửi hàng loạt
let rpAutoLoadBeforeSend = true; // Tự load mới data trước khi gửi hàng loạt
let rpCurrencyConfig = null;

// Default values
const DEFAULT_SHEETS_URL = 'https://script.google.com/macros/s/AKfycbxxkDju1z-5rOgv0cHLsUqYonmzDOsjUHEvZYCI5VAQ_x9S6lrLF7yOX0uGN6nk6Qn73Q/exec';
const DEFAULT_TG_TOKEN   = '8725683698:AAEbbR2b7439eRGedkFj3wD_6EYDa3gI34Y';
const OLD_DEFAULT_TG_CHAT_ID = '8841929541650534652';
const DEFAULT_TG_CHAT_ID = '788617065';
const DEFAULT_TG_CHAT_ID_2 = '-1002539284517';
const DEFAULT_REPORT_SEND_TIME = '08:30';
const DEFAULT_TARGET_ROI = 5;
const LEGACY_DEFAULT_TARGET_REVENUE = '500000000';
const LEGACY_DEFAULT_TARGET_ADS_PCT = '20';
const DEFAULT_ZALO_SERVER = 'https://zalo.stonkagency.vn/';
const DEFAULT_ZALO_LABEL = 'mặc định';
const RP_AUTH_STORAGE_KEY = 'stonk_v30_auth';
let rpSenderNameCache = '';

async function rpGetSenderName() {
    if (rpSenderNameCache) return rpSenderNameCache;
    try {
        const store = await chrome.storage.local.get(RP_AUTH_STORAGE_KEY);
        const auth = store?.[RP_AUTH_STORAGE_KEY] || {};
        rpSenderNameCache = String(auth.username || auth.display || '').trim();
    } catch (_) {
        rpSenderNameCache = '';
    }
    return rpSenderNameCache;
}

function rpAppendSenderSignature(message, senderName) {
    const text = String(message || '').replace(/\s+$/, '');
    const name = String(senderName || '').trim();
    if (!name) return text;
    const lines = text.split('\n').slice(-4).join('\n');
    if (/Người gửi\s*:/i.test(lines)) return text;
    return `${text}\n\nNgười gửi: ${name}`;
}

function rpNormalizeZaloServer(value, fallback = DEFAULT_ZALO_SERVER) {
    let raw = String(value || '').trim();
    if (raw.toLowerCase() === DEFAULT_ZALO_LABEL) return fallback;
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

function rpZaloEndpoint(server, path) {
    return `${rpNormalizeZaloServer(server).replace(/\/+$/, '')}/${String(path || '').replace(/^\/+/, '')}`;
}

function rpDisplayZaloServer(value) {
    return rpNormalizeZaloServer(value) === DEFAULT_ZALO_SERVER ? DEFAULT_ZALO_LABEL : rpNormalizeZaloServer(value);
}

function rpLooksMaskedValue(value) {
    const raw = String(value || '').trim();
    return !!raw && (raw.includes('•') || /%e2%80%a2/i.test(raw) || /^\.\.\.+/.test(raw));
}

function rpLooksDefaultLabel(value) {
    return String(value || '').trim().toLowerCase() === DEFAULT_ZALO_LABEL;
}

function rpSensitiveDefaultValue(input) {
    if (!input) return '';
    if (input.id === 'rp-global-tg-token' || input.classList?.contains('rp-tg-token')) return DEFAULT_TG_TOKEN;
    if (input.id === 'rp-global-tg-chatid' || input.classList?.contains('rp-tg-chatid')) return DEFAULT_TG_CHAT_ID;
    if (input.id === 'rp-global-tg-chatid2' || input.classList?.contains('rp-tg-chatid2')) return DEFAULT_TG_CHAT_ID_2;
    return '';
}

function rpSafeConfigValue(input, current = '') {
    const value = rpInputValue(input).trim();
    return rpLooksMaskedValue(value) ? current : value;
}

function maskStr(s, visible = 4) {
    if (!s) return '';
    if (s.length <= visible * 2) return s;
    return s.substring(0, visible) + '...' + s.substring(s.length - visible);
}

function rpMaskSensitiveValue(value) {
    const raw = String(value || '');
    if (!raw) return '';
    const visible = Math.max(1, Math.ceil(raw.length / 2));
    const hidden = Math.max(1, raw.length - visible);
    return `${'•'.repeat(Math.min(hidden, 12))}${raw.slice(-visible)}`;
}

function rpInputValue(input) {
    if (!input) return '';
    if (rpLooksDefaultLabel(input.value)) return rpSensitiveDefaultValue(input) || input.dataset?.rawValue || '';
    if (input.dataset?.rpSensitive === '1' && input.dataset.rawValue !== undefined) {
        return input.dataset.rawValue;
    }
    return input.value || '';
}

function rpDefaultValueForBulkField(field) {
    if (field === 'tgToken') return DEFAULT_TG_TOKEN;
    if (field === 'tgChatId') return DEFAULT_TG_CHAT_ID;
    if (field === 'tgChatId2') return DEFAULT_TG_CHAT_ID_2;
    if (field === 'sheetsUrl') return DEFAULT_SHEETS_URL;
    return '';
}

function rpDisplayBulkConfigValue(field, value) {
    const raw = String(value || '');
    const fallback = rpDefaultValueForBulkField(field);
    if (fallback && raw === fallback) return DEFAULT_ZALO_LABEL;
    if (field === 'tgChatId' && raw === OLD_DEFAULT_TG_CHAT_ID) return DEFAULT_ZALO_LABEL;
    if (field === 'targetRevenue') return raw ? fmtDots(rpReadMoney(raw)) : '';
    return raw;
}

function rpNormalizeBulkConfigValue(field, value) {
    const raw = String(value || '').trim();
    if (rpLooksDefaultLabel(raw)) return rpDefaultValueForBulkField(field);
    if (field === 'targetRevenue') {
        const clean = rpCleanMoneyInput(raw);
        return Number(clean) > 0 ? clean : '';
    }
    if (field === 'targetAdsPct') {
        const clean = rpCleanPctInput(raw);
        return Number(clean) > 0 ? clean : '';
    }
    const compactFields = new Set(['tgToken', 'tgChatId', 'tgChatId2', 'tgThreadId']);
    return compactFields.has(field) ? raw.replace(/\s/g, '') : raw;
}

function rpCleanMoneyInput(value) {
    return String(value || '').replace(/[^\d]/g, '');
}

function rpCleanPctInput(value) {
    const normalized = String(value || '').replace(',', '.').replace(/[^\d.]/g, '');
    const parts = normalized.split('.');
    return parts.length > 1 ? `${parts[0]}.${parts.slice(1).join('')}` : normalized;
}

function rpReadMoney(value) {
    return Number(rpCleanMoneyInput(value)) || 0;
}

function rpFormatMoneyInput(input) {
    if (!input) return;
    const raw = rpCleanMoneyInput(input.value);
    input.value = raw ? fmtDots(Number(raw)) : '';
    try {
        input.setSelectionRange(input.value.length, input.value.length);
    } catch (_) {}
}

function rpReadPct(value) {
    return Number(rpCleanPctInput(value)) || 0;
}

function rpIsLegacyDefaultTargetConfig(cfg) {
    return rpCleanMoneyInput(cfg?.targetRevenue) === LEGACY_DEFAULT_TARGET_REVENUE
        && rpCleanPctInput(cfg?.targetAdsPct) === LEGACY_DEFAULT_TARGET_ADS_PCT;
}

function rpConfigTargetRevenue(cfg) {
    return rpIsLegacyDefaultTargetConfig(cfg) ? '' : (cfg?.targetRevenue || '');
}

function rpConfigTargetAdsPct(cfg) {
    return rpIsLegacyDefaultTargetConfig(cfg) ? '' : (cfg?.targetAdsPct || '');
}

function rpTargetRevenueInputValue(cfg) {
    const raw = rpConfigTargetRevenue(cfg);
    return raw ? fmtDots(rpReadMoney(raw)) : '';
}

function rpExportBulkConfigValue(field, cfg) {
    if (field === 'targetRevenue') return rpNormalizeBulkConfigValue(field, rpConfigTargetRevenue(cfg));
    if (field === 'targetAdsPct') return rpNormalizeBulkConfigValue(field, rpConfigTargetAdsPct(cfg));
    return cfg?.[field] || '';
}

function rpFmtPct(value, digits = 1) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return `${n.toFixed(digits).replace(/\.0$/, '')}%`;
}

function rpMaskSensitiveInput(input) {
    if (!input || input.dataset.rpSensitive !== '1') return;
    const raw = (input.dataset.rawValue !== undefined ? input.dataset.rawValue : input.value || '').trim();
    input.dataset.rawValue = raw;
    if (!raw || document.activeElement === input) return;
    const defaultValue = rpSensitiveDefaultValue(input);
    input.value = defaultValue && raw === defaultValue ? DEFAULT_ZALO_LABEL : rpMaskSensitiveValue(raw);
    input.dataset.masked = '1';
    input.classList.add('rp-sensitive-masked');
}

function rpBindSensitiveInput(input) {
    if (!input || input.dataset.rpSensitive !== '1' || input.dataset.rpMaskBound === '1') return;
    input.dataset.rpMaskBound = '1';
    input.addEventListener('focus', () => {
        if (input.dataset.masked === '1') {
            input.value = rpSensitiveDefaultValue(input) && input.dataset.rawValue === rpSensitiveDefaultValue(input) ? '' : (input.dataset.rawValue || '');
            input.dataset.masked = '0';
            input.classList.remove('rp-sensitive-masked');
        }
    });
    input.addEventListener('input', () => {
        input.dataset.rawValue = input.value;
        input.dataset.masked = '0';
        input.classList.remove('rp-sensitive-masked');
    });
    input.addEventListener('blur', () => {
        const defaultValue = rpSensitiveDefaultValue(input);
        input.dataset.rawValue = input.value.trim() || defaultValue || '';
        rpMaskSensitiveInput(input);
    });
    rpMaskSensitiveInput(input);
}

function rpMaskSensitiveInputs(root = document) {
    root.querySelectorAll?.('input[data-rp-sensitive="1"]').forEach(rpBindSensitiveInput);
}

// GLOBAL STATE FOR UI
let _bgLockActive = false; // cache để không read storage mỗi giây
let _bgLockCheck  = 0;     // timestamp lần check cuối

function updateRpClock() {
    const el = document.getElementById('rp-realtime-clock');
    const vn = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    if (el) el.textContent = `${String(vn.getHours()).padStart(2,'0')}:${String(vn.getMinutes()).padStart(2,'0')}:${String(vn.getSeconds()).padStart(2,'0')}`;

    // Poll lock mỗi 1s — phát hiện background xử lý ngay lập tức
    const now = Date.now();
    if (now - _bgLockCheck > 1000) {
        _bgLockCheck = now;
        chrome.storage.local.get('stonk_rp_lock', s => {
            const lock = s.stonk_rp_lock;
            const BG_LOCK_TTL_MS = 10 * 60 * 1000;
            _bgLockActive = !!(lock && lock.running && (Date.now() - lock.startedAt) < BG_LOCK_TTL_MS);
        });
    }

    const countdownEl = document.getElementById('rp-next-run-countdown');
    if (countdownEl) {
        if (_bgLockActive) {
            countdownEl.innerHTML = `<span style="color:#fbbf24;font-weight:bold;animation:pulse 1s infinite">⚙️ Background đang gửi tự động...</span>`;
        } else if (_schedulerRunning) {
            countdownEl.innerHTML = `<span style="color:#fbbf24;font-weight:bold">🔁 Đang gửi tự động...</span>`;
        } else if (_batchRunning) {
            countdownEl.innerHTML = `<span style="color:#a855f7;font-weight:bold">🚀 Đang xử lý hàng loạt...</span>`;
        } else {
            // Tìm lần gửi tiếp theo sớm nhất từ tất cả shop + kênh đang bật
            // (khớp chính xác với logic scheduler background)
            const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
            let earliestNext = null;

            const findNext = (timeStr, days) => {
                if (!timeStr) return null;
                const [h2, m2] = timeStr.split(':').map(Number);
                if (isNaN(h2)) return null;
                const validDays = (days && days.length) ? days.map(String) : ['1','2','3','4','5','6','0'];
                for (let i = 0; i < 8; i++) {
                    let d = new Date(vn.getTime() + i * 86400000);
                    d.setHours(h2, m2, 0, 0);
                    if (d.getTime() <= vn.getTime()) continue;
                    if (validDays.includes(String(d.getDay()))) return d;
                }
                return null;
            };

            keys.forEach(k => {
                const cfg = rpConfig[k] || {};
                const candidates = [];
                if (cfg.autoSend)     candidates.push(findNext(cfg.sendTime   || DEFAULT_REPORT_SEND_TIME, cfg.sendDays));
                if (cfg.autoSheets)   candidates.push(findNext(cfg.sheetsTime || '08:30', cfg.sheetsDays));
                if (cfg.autoSummarySheets) candidates.push(findNext(cfg.sheetsTime || '08:30', cfg.sheetsDays));
                if (cfg.autoTelegram) candidates.push(findNext(cfg.tgTime     || DEFAULT_REPORT_SEND_TIME, cfg.tgDays));
                candidates.forEach(d => {
                    if (d && (!earliestNext || d < earliestNext)) earliestNext = d;
                });
            });

            // Fallback: nếu không có shop nào bật auto → dùng global time field
            if (!earliestNext) {
                const timeField = document.getElementById('rp-global-time');
                const time = timeField ? timeField.value : (rpConfig.__global_time__ || DEFAULT_REPORT_SEND_TIME);
                const [h, m] = time.split(':').map(Number);
                if (!isNaN(h)) earliestNext = findNext(`${h}:${m}`, rpConfig.__global_days__);
            }

            if (earliestNext) {
                const diff = Math.floor((earliestNext.getTime() - vn.getTime()) / 1000);
                const hh = Math.floor(diff / 3600), mm = Math.floor((diff % 3600) / 60), ss = diff % 60;
                countdownEl.innerHTML = `<span style="color:#94a3b8;font-weight:normal">Gửi tiếp lúc ${String(earliestNext.getHours()).padStart(2,'0')}:${String(earliestNext.getMinutes()).padStart(2,'0')}:</span> <span style="color:#c084fc;font-weight:bold">${hh>0?hh+'h':''}${mm}m${ss}s</span>`;
            } else {
                countdownEl.innerHTML = `<span style="color:#ef4444">Chưa chọn ngày gửi</span>`;
            }
        }
    }
    updateRpCountdowns(vn);
}

function checkBgAlarmStatus() {
    const el = document.getElementById('rp-bg-alarm-status');
    if (!el) return;
    chrome.alarms.get('stonk_rp_check', alarm => {
        if (alarm) {
            const nextSec = Math.max(0, Math.round((alarm.scheduledTime - Date.now()) / 1000));
            chrome.storage.local.get('stonk_rp_scheduler_v2', data => {
                const scheduler = data.stonk_rp_scheduler_v2 || {};
                const pause = scheduler.pause;
                const run = scheduler.activeRun;
                if (pause) {
                    const label = pause.reason === 'dashboard' ? 'CẦN MỞ DASHBOARD' : (pause.reason === 'auth' ? 'CHỜ ĐĂNG NHẬP' : 'CHỜ BATCH THỦ CÔNG');
                    el.textContent = `⏸ Alarm đang chạy — ${label} (next: ${nextSec}s)`;
                    el.style.color = '#f59e0b';
                } else if (run) {
                    el.textContent = `⚙️ ${run.type === 'recap' ? 'RECAP' : 'REPORT'} ${run.status || 'running'} — ${Number(run.cursor) || 0}/${Array.isArray(run.jobs) ? run.jobs.length : 0}`;
                    el.style.color = '#60a5fa';
                } else {
                    el.textContent = `⏰ Alarm 24/7: SẴN SÀNG (next: ${nextSec}s)`;
                    el.style.color = '#22c55e';
                }
            });
        } else {
            el.textContent = '⚠️ Alarm: CHƯA ĐĂNG KÝ — Reload extension!';
            el.style.color = '#f97316';
            chrome.alarms.create('stonk_rp_check', { periodInMinutes: 1 });
        }
    });
}

async function rpStopAndResetScheduler(focusShop = '') {
    const label = focusShop ? ((shops[focusShop] || {}).shopRealName || (shops[focusShop] || {}).name || focusShop) : 'toàn bộ task hiện tại';
    if (!confirm(`Dừng và reset ${label}?\n\nShop, lịch gửi và cấu hình kênh sẽ được giữ nguyên.`)) return;
    showToast('⏹ Đang dừng task và xóa trạng thái kẹt...');
    const response = await new Promise(resolve => {
        chrome.runtime.sendMessage({ action: 'reset_report_scheduler', shopKey: focusShop || '' }, result => {
            if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
            else resolve(result || { ok: false, error: 'Không có phản hồi từ background' });
        });
    });
    if (!response.ok) {
        showToast(`❌ Reset lỗi: ${response.error || 'Không rõ lỗi'}`);
        return;
    }

    _batchRunning = false;
    _schedulerRunning = false;
    const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(key => shops && shops[key]);
    keys.forEach(key => {
        if (rpData[key]?.status === 'loading' || rpData[key]?.status === 'processing') {
            rpData[key] = { ...rpData[key], status: 'error', error: 'Đã dừng/reset thủ công', secondsLeft: 0 };
        }
    });
    const stored = await chrome.storage.local.get('stonk_rp_logs');
    rpLogs = stored.stonk_rp_logs || {};
    keys.forEach(key => refreshRpCard(key));
    renderBgLogs();
    checkBgAlarmStatus();
    showToast(`✅ Đã dừng/reset. Giữ nguyên ${keys.length} shop và toàn bộ cấu hình.`);
}

function updateGlobalToggles() {
    const z = document.getElementById('check-rp-global-zalo');
    const s = document.getElementById('check-rp-global-sheet');
    const sm = document.getElementById('check-rp-global-summary-sheet');
    const t = document.getElementById('check-rp-global-tg');
    if (z) z.checked = !!rpConfig.__global_zalo__;
    if (s) s.checked = !!rpConfig.__global_sheet__;
    if (sm) sm.checked = !!rpConfig.__global_summary_sheet__;
    if (t) t.checked = rpConfig.__global_tg__ !== false;
}

function rpCurrencyMessage(action, payload = {}) {
    return new Promise(resolve => {
        chrome.runtime.sendMessage({ action, ...payload }, response => {
            if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
            else resolve(response || { ok: false, error: 'Không có phản hồi' });
        });
    });
}

function rpCurrencyCode(value) {
    return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function rpCurrencyFmtRate(value) {
    const n = Number(value || 0);
    if (!Number.isFinite(n) || n <= 0) return '—';
    return n >= 1000 ? Math.round(n).toLocaleString('vi-VN') : n.toLocaleString('vi-VN', { maximumFractionDigits: 6 });
}

function rpCurrencyRateFromUsdBase(code, rates = {}) {
    if (code === 'VND') return 1;
    const vnd = Number(rates.VND || 0);
    const from = Number(rates[code] || 0);
    return vnd > 0 && from > 0 ? vnd / from : 0;
}

function rpResolveCurrencyRate(cfg, code) {
    const c = rpCurrencyCode(code);
    if (!c || c === 'VND') return { rate: 1, source: 'VND' };
    const manual = Number(cfg?.manualRates?.[c] || 0);
    if (manual > 0) return { rate: manual, source: 'Tay' };
    const vcb = cfg?.providerRates?.vietcombank?.[c];
    const vcbRate = Number(vcb?.[cfg?.vcbRateType || 'Transfer'] || vcb?.Transfer || 0);
    if (vcbRate > 0) return { rate: vcbRate, source: 'VCB Transfer' };
    const openRate = rpCurrencyRateFromUsdBase(c, cfg?.providerRates?.open_er_api || {});
    if (openRate > 0) return { rate: openRate, source: 'Open ER' };
    const fxRate = rpCurrencyRateFromUsdBase(c, cfg?.providerRates?.fxratesapi || {});
    if (fxRate > 0) return { rate: fxRate, source: 'FXRates' };
    const fallback = Number(cfg?.fallbackRates?.[c] || 0);
    if (fallback > 0) return { rate: fallback, source: 'Fallback' };
    return { rate: 0, source: 'Thiếu' };
}

function rpCurrencyLastText(ts) {
    const n = Number(ts || 0);
    if (!n) return 'chưa cập nhật';
    return new Date(n).toLocaleString('vi-VN', { hour12: false });
}

function rpRenderCurrencyConfig() {
    const cfg = rpCurrencyConfig || {};
    const status = document.getElementById('rp-currency-status');
    const hours = document.getElementById('rp-currency-hours');
    const table = document.getElementById('rp-currency-table');
    if (hours) hours.value = cfg.autoUpdateEveryHours || 24;
    if (status) status.textContent = `Cập nhật: ${rpCurrencyLastText(cfg.lastFetchedAt)} · VCB ${cfg.vcbRateType || 'Transfer'}`;
    if (!table) return;
    const codes = new Set(['USD', 'VND', 'THB', 'SGD', 'MYR', 'PHP']);
    [cfg.manualRates, cfg.fallbackRates].forEach(map => Object.keys(map || {}).forEach(code => codes.add(rpCurrencyCode(code))));
    Object.keys(cfg.providerRates?.vietcombank || {}).forEach(code => codes.add(rpCurrencyCode(code)));
    Object.keys(cfg.providerRates?.open_er_api || {}).forEach(code => codes.add(rpCurrencyCode(code)));
    Object.keys(cfg.providerRates?.fxratesapi || {}).forEach(code => codes.add(rpCurrencyCode(code)));
    const ordered = Array.from(codes).filter(Boolean).sort((a, b) => (a === 'VND' ? -1 : b === 'VND' ? 1 : a.localeCompare(b)));
    table.innerHTML = ordered.map(code => {
        const resolved = rpResolveCurrencyRate(cfg, code);
        const manual = Number(cfg.manualRates?.[code] || 0);
        return `<div class="rp-currency-row" data-code="${code}" style="border:1px solid rgba(148,163,184,.18);border-radius:6px;padding:7px;background:rgba(15,23,42,.42)">
            <div style="display:flex;justify-content:space-between;gap:6px;align-items:center;margin-bottom:4px">
                <b style="font-size:12px;color:#e2e8f0">${code}</b>
                <span style="font-size:9px;color:${resolved.source === 'Thiếu' ? '#f87171' : '#94a3b8'}">${resolved.source}</span>
            </div>
            <input class="rp-input rp-currency-manual-rate" data-code="${code}" type="number" min="0" step="0.01" placeholder="${rpCurrencyFmtRate(resolved.rate)}" value="${manual > 0 ? manual : ''}" style="width:100%;font-size:11px;padding:4px 6px">
            <div style="font-size:9px;color:#64748b;margin-top:3px">Đang dùng: ${rpCurrencyFmtRate(resolved.rate)}đ</div>
        </div>`;
    }).join('');
}

async function rpLoadCurrencyConfig() {
    const res = await rpCurrencyMessage('get_currency_config');
    if (res.ok) {
        rpCurrencyConfig = res.config;
        rpRenderCurrencyConfig();
    } else {
        const status = document.getElementById('rp-currency-status');
        if (status) status.textContent = `Lỗi tỷ giá: ${res.error || 'không rõ'}`;
    }
}

async function rpSaveCurrencyConfig() {
    const cfg = { ...(rpCurrencyConfig || {}), manualRates: { ...((rpCurrencyConfig || {}).manualRates || {}) } };
    cfg.autoUpdateEveryHours = Math.max(1, Number(document.getElementById('rp-currency-hours')?.value || 24) || 24);
    document.querySelectorAll('.rp-currency-manual-rate').forEach(input => {
        const code = rpCurrencyCode(input.dataset.code);
        const rate = Number(input.value || 0);
        if (!code || code === 'VND') return;
        if (rate > 0) cfg.manualRates[code] = rate;
        else delete cfg.manualRates[code];
    });
    const res = await rpCurrencyMessage('save_currency_config', { config: cfg });
    if (res.ok) {
        rpCurrencyConfig = res.config;
        rpRenderCurrencyConfig();
        showToast('✅ Đã lưu tỷ giá tay');
    } else {
        showToast(`❌ Lỗi lưu tỷ giá: ${res.error || 'không rõ'}`);
    }
}

async function rpRefreshCurrencyRates() {
    showToast('⏳ Đang cập nhật tỷ giá...');
    const res = await rpCurrencyMessage('refresh_currency_rates');
    if (res.ok) {
        rpCurrencyConfig = res.config;
        rpRenderCurrencyConfig();
        showToast('✅ Đã cập nhật tỷ giá');
    } else {
        showToast(`❌ Lỗi cập nhật tỷ giá: ${res.error || (res.errors || []).join(' | ') || 'không rõ'}`);
    }
}

function rpAddManualCurrencyRate() {
    const codeInput = document.getElementById('rp-currency-new-code');
    const rateInput = document.getElementById('rp-currency-new-rate');
    const code = rpCurrencyCode(codeInput?.value);
    const rate = Number(rateInput?.value || 0);
    if (!code || code === 'VND' || !(rate > 0)) {
        showToast('⚠️ Nhập mã tiền và tỷ giá hợp lệ');
        return;
    }
    if (!rpCurrencyConfig) rpCurrencyConfig = { manualRates: {} };
    rpCurrencyConfig.manualRates = { ...(rpCurrencyConfig.manualRates || {}), [code]: rate };
    if (codeInput) codeInput.value = '';
    if (rateInput) rateInput.value = '';
    rpRenderCurrencyConfig();
}

// ===== INIT =====
function initReportTab() {
    loadRpConfig(() => {
        renderReportShopList();
        
        // --- AUTO-FILL GLOBAL CONFIG ---
        // V30 dùng rp-global-zalo-server, legacy fallback rp-zalo-server
        const srv = document.getElementById('rp-global-zalo-server') || document.getElementById('rp-zalo-server');
        if (srv) {
            srv.value = rpDisplayZaloServer(rpConfig.__server__ || DEFAULT_ZALO_SERVER);
            srv.dataset.rawValue = rpNormalizeZaloServer(rpConfig.__server__ || DEFAULT_ZALO_SERVER);
        }

        const delayInput = document.getElementById('rp-global-delay');
        if (delayInput) {
            delayInput.value = rpConfig.__delay__ !== undefined ? rpConfig.__delay__ : 8;
            rpBatchDelay = Number(delayInput.value);
        }

        const autoLoadChk = document.getElementById('rp-auto-load-before-send');
        if (autoLoadChk) {
            autoLoadChk.checked = rpConfig.__autoLoad__ !== undefined ? rpConfig.__autoLoad__ : true;
            rpAutoLoadBeforeSend = autoLoadChk.checked;
        }

        const gSheetsUrl = document.getElementById('rp-global-sheets-url');
        if (gSheetsUrl && rpConfig.__global_sheets_url__) {
            gSheetsUrl.value = rpConfig.__global_sheets_url__;
            gSheetsUrl.dataset.rawValue = gSheetsUrl.value;
        }

        const gTgToken = document.getElementById('rp-global-tg-token');
        if (gTgToken && rpConfig.__global_tg_token__) {
            gTgToken.value = rpConfig.__global_tg_token__;
            gTgToken.dataset.rawValue = gTgToken.value;
        }

        const gTgChatId = document.getElementById('rp-global-tg-chatid');
        if (gTgChatId && rpConfig.__global_tg_chatid__) {
            gTgChatId.value = rpConfig.__global_tg_chatid__;
            gTgChatId.dataset.rawValue = gTgChatId.value;
        }

        const gTgChatId2 = document.getElementById('rp-global-tg-chatid2');
        if (gTgChatId2 && rpConfig.__global_tg_chatid2__) {
            gTgChatId2.value = rpConfig.__global_tg_chatid2__;
            gTgChatId2.dataset.rawValue = gTgChatId2.value;
        }
        const gZaloGroupOn = document.getElementById('rp-global-zalo-group-on');
        if (gZaloGroupOn) gZaloGroupOn.checked = rpConfig.__global_zalo_group_on__ !== false;
        const gZaloGroup = document.getElementById('rp-global-zalo-group');
        if (gZaloGroup && rpConfig.__global_zalo_group__) {
            gZaloGroup.value = rpConfig.__global_zalo_group__;
            gZaloGroup.dataset.rawValue = gZaloGroup.value;
        }

        const gZaloUserOn = document.getElementById('rp-global-zalo-user-on');
        if (gZaloUserOn) gZaloUserOn.checked = rpConfig.__global_zalo_user_on__ !== false;
        const gZaloUser = document.getElementById('rp-global-zalo-user');
        if (gZaloUser && rpConfig.__global_zalo_user__) {
            gZaloUser.value = rpConfig.__global_zalo_user__;
            gZaloUser.dataset.rawValue = gZaloUser.value;
        }
        
        const gTime = document.getElementById('rp-global-time');
        if (gTime) gTime.value = rpConfig.__global_time__ || DEFAULT_REPORT_SEND_TIME;

        const gSendExtra = document.getElementById('rp-global-send-extra');
        if (gSendExtra && rpConfig.__global_send_extra__) gSendExtra.value = rpConfig.__global_send_extra__;

        const gZaloTime = document.getElementById('rp-global-zalo-time');
        if (gZaloTime) gZaloTime.value = rpConfig.__global_zalo_time__ || rpConfig.__global_time__ || DEFAULT_REPORT_SEND_TIME;

        const gZaloExtra = document.getElementById('rp-global-zalo-extra');
        if (gZaloExtra) gZaloExtra.value = rpConfig.__global_zalo_extra__ || rpConfig.__global_send_extra__ || '';

        const gApplyZalo = document.getElementById('rp-apply-time-zalo');
        const gApplyTg = document.getElementById('rp-apply-time-tg');
        const gApplySheet = document.getElementById('rp-apply-time-sheet');
        if (gApplyZalo) gApplyZalo.checked = rpConfig.__global_apply_time_zalo__ !== false;
        if (gApplyTg) gApplyTg.checked = rpConfig.__global_apply_time_tg__ !== false;
        if (gApplySheet) gApplySheet.checked = rpConfig.__global_apply_time_sheet__ !== false;

        const gSheetsTime = document.getElementById('rp-global-sheets-time');
        if (gSheetsTime && rpConfig.__global_sheets_time__) gSheetsTime.value = rpConfig.__global_sheets_time__;

        const gSheetsExtra = document.getElementById('rp-global-sheets-extra');
        if (gSheetsExtra && rpConfig.__global_sheets_extra__) gSheetsExtra.value = rpConfig.__global_sheets_extra__;

        const gTgTime = document.getElementById('rp-global-tg-time');
        if (gTgTime) gTgTime.value = rpConfig.__global_tg_time__ || DEFAULT_REPORT_SEND_TIME;

        const gTgExtra = document.getElementById('rp-global-tg-extra');
        if (gTgExtra && rpConfig.__global_tg_extra__) gTgExtra.value = rpConfig.__global_tg_extra__;

        // Restore global day pills
        if (rpConfig.__global_days__) {
            document.querySelectorAll('.global-day').forEach(btn => {
                const on = rpConfig.__global_days__.includes(btn.dataset.val);
                btn.classList.toggle('active', on);
                btn.style.background = on ? '#a855f7' : '#475569';
            });
        }

        updateGlobalToggles();
        document.querySelectorAll('input[type="time"]').forEach(input => {
            input.lang = 'en-GB';
            input.step = '60';
        });
        rpMaskSensitiveInputs(document);
        initReportTabListeners();
        rpLoadCurrencyConfig();
        checkBgAlarmStatus();

        // Restore global timeout
        const gTimeout = document.getElementById('rp-global-timeout');
        if (gTimeout) gTimeout.value = rpConfig.__fetchTimeout__ !== undefined ? rpConfig.__fetchTimeout__ : 60;
        
        // Restore global Telegram toggles
        const gTgOn1 = document.getElementById('rp-global-tg-chatid-on');
        const gTgOn2 = document.getElementById('rp-global-tg-chatid2-on');
        if (gTgOn1) gTgOn1.checked = rpConfig.__global_tg_on1__ !== false;
        if (gTgOn2) gTgOn2.checked = rpConfig.__global_tg_on2__ !== false;


    });

    // Clock và Scheduler khởi chạy độc lập
    updateRpClock();
    setInterval(updateRpClock, 1000);
    startRpScheduler();

    // Nhật ký khởi chạy độc lập
    renderBgLogs();
    setInterval(renderBgLogs, 10000);
    setInterval(checkBgAlarmStatus, 30000);
}

function initReportTabListeners() {
    // 1. Tab switching
    document.querySelectorAll('.main-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const tab = btn.dataset.tab;
            document.querySelectorAll('.main-tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const panelMain = document.getElementById('panel-main');
            const panelReport = document.getElementById('panel-report');
            if (tab === 'report') {
                if (panelMain) panelMain.classList.add('hide-on-report');
                if (panelReport) panelReport.style.display = 'block';
                document.body.classList.add('is-report-tab');
                renderReportShopList();
            } else {
                if (panelMain) panelMain.classList.remove('hide-on-report');
                if (panelReport) panelReport.style.display = 'none';
                document.body.classList.remove('is-report-tab');
            }
        });
    });

    // 2. Global Actions
    document.getElementById('btn-rp-fetch-all')?.addEventListener('click', rpFetchAll);
    document.getElementById('btn-rp-send-all')?.addEventListener('click', rpSendAll);
    document.getElementById('btn-rp-sheets-all')?.addEventListener('click', rpSheetsAll);
    document.getElementById('btn-rp-summary-sheets-all')?.addEventListener('click', rpSummarySheetsAll);
    document.getElementById('btn-rp-sheets-both-all')?.addEventListener('click', rpSheetsBothAll);
    document.getElementById('btn-rp-tele-all')?.addEventListener('click', rpTelegramAll);
    // V30 new toolbar buttons
    document.getElementById('btn-rp-refresh-all')?.addEventListener('click', () => {
        if (_batchRunning) { showToast('⚠️ Đang có tiến trình batch...'); return; }
        rpFetchAll();
    });
    document.getElementById('btn-rp-send-all-zalo')?.addEventListener('click', rpSendAllZalo);
    // Test server: dùng hàm mới đọc từ rp-global-zalo-server
    document.getElementById('btn-rp-test-server')?.addEventListener('click', rpTestZaloServer);

    // 3. Global Configuration Inputs (Persist on input)
    const bindInput = (id, key) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', e => { rpConfig[key] = rpSafeConfigValue(e.target, rpConfig[key] || ''); saveRpConfig(); });
    };
    bindInput('rp-global-sheets-url', '__global_sheets_url__');
    bindInput('rp-global-tg-token',    '__global_tg_token__');
    bindInput('rp-global-tg-chatid',   '__global_tg_chatid__');
    bindInput('rp-global-tg-chatid2',  '__global_tg_chatid2__');
    bindInput('rp-global-zalo-group',  '__global_zalo_group__');
    bindInput('rp-global-zalo-user',   '__global_zalo_user__');
    bindInput('rp-global-zalo-time',   '__global_zalo_time__');
    bindInput('rp-global-zalo-extra',  '__global_zalo_extra__');
    
    document.getElementById('rp-global-time')?.addEventListener('change', e => {
        rpConfig.__global_time__ = e.target.value;
        saveRpConfig();
    });
    bindInput('rp-global-send-extra', '__global_send_extra__');
    bindInput('rp-global-sheets-time', '__global_sheets_time__');
    bindInput('rp-global-sheets-extra', '__global_sheets_extra__');
    bindInput('rp-global-tg-time', '__global_tg_time__');
    bindInput('rp-global-tg-extra', '__global_tg_extra__');

    // 4. Apply Global Buttons
    document.getElementById('btn-rp-apply-sheets-url')?.addEventListener('click', () => {
        const urlEl = document.getElementById('rp-global-sheets-url');
        const url   = rpInputValue(urlEl).trim();
        const time  = document.getElementById('rp-global-sheets-time')?.value || '08:30';
        const extra = document.getElementById('rp-global-sheets-extra')?.value.trim() || '';
        
        if (!url || !url.includes('script.google.com/macros')) { showToast('⚠️ Cần URL Apps Script Web App hợp lệ!'); return; }
        
        // Sync to global config
        rpConfig.__global_sheets_url__ = url;
        rpConfig.__global_sheets_time__ = time;
        rpConfig.__global_sheets_extra__ = extra;

        const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
        keys.forEach(k => { 
            if (!rpConfig[k]) rpConfig[k] = {}; 
            rpConfig[k].sheetsUrl = url; 
            rpConfig[k].sheetsTime = time;
            rpConfig[k].sheetsExtra = extra;
        });
        saveRpConfig(); renderReportShopList({ captureInputs: false });
        showToast(`✅ Đã áp dụng Sheets URL & Giờ cho ${keys.length} shop!`);
    });

    document.getElementById('btn-rp-apply-tg')?.addEventListener('click', () => {
        const token   = rpInputValue(document.getElementById('rp-global-tg-token')).trim();
        const chatId  = rpInputValue(document.getElementById('rp-global-tg-chatid')).trim();
        const chatId2 = rpInputValue(document.getElementById('rp-global-tg-chatid2')).trim();
        const time    = document.getElementById('rp-global-tg-time')?.value || DEFAULT_REPORT_SEND_TIME;
        const extra   = document.getElementById('rp-global-tg-extra')?.value.trim() || '';
        const on1     = document.getElementById('rp-global-tg-chatid-on')?.checked !== false;
        const on2     = document.getElementById('rp-global-tg-chatid2-on')?.checked !== false;

        // Sync to global config
        if (token) rpConfig.__global_tg_token__ = token;
        rpConfig.__global_tg_chatid__ = chatId || DEFAULT_TG_CHAT_ID;
        rpConfig.__global_tg_chatid2__ = chatId2 || DEFAULT_TG_CHAT_ID_2;
        rpConfig.__global_tg_time__ = time;
        rpConfig.__global_tg_extra__ = extra;
        rpConfig.__global_tg_on1__ = on1;
        rpConfig.__global_tg_on2__ = on2;

        const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
        keys.forEach(k => { 
            if (!rpConfig[k]) rpConfig[k] = {}; 
            if (token) rpConfig[k].tgToken = token; 
            rpConfig[k].tgChatId = chatId || DEFAULT_TG_CHAT_ID;
            rpConfig[k].tgChatId2 = chatId2 || DEFAULT_TG_CHAT_ID_2;
            rpConfig[k].tgOn1 = on1;
            rpConfig[k].tgOn2 = on2;
            rpConfig[k].tgTime = time;
            rpConfig[k].tgExtra = extra;
        });
        saveRpConfig(); renderReportShopList({ captureInputs: false });
        const changedIds = [token && 'Token', chatId && 'ID1', chatId2 && 'ID2'].filter(Boolean).join(', ') || 'chỉ checkbox/giờ';
        showToast(`✅ Đã áp dụng Telegram (${changedIds}) cho ${keys.length} shop!`);
    });

    document.getElementById('btn-rp-apply-zalo')?.addEventListener('click', () => {
        const group    = rpInputValue(document.getElementById('rp-global-zalo-group')).trim();
        const personal = rpInputValue(document.getElementById('rp-global-zalo-user')).trim();
        const time     = document.getElementById('rp-global-zalo-time')?.value || DEFAULT_REPORT_SEND_TIME;
        const extra    = document.getElementById('rp-global-zalo-extra')?.value.trim() || '';
        const groupOn  = document.getElementById('rp-global-zalo-group-on')?.checked !== false;
        const userOn   = document.getElementById('rp-global-zalo-user-on')?.checked !== false;

        // Sync to global config
        rpConfig.__global_zalo_group__    = group;
        rpConfig.__global_zalo_user__     = personal;
        rpConfig.__global_zalo_time__     = time;
        rpConfig.__global_zalo_extra__    = extra;
        rpConfig.__global_zalo_group_on__ = groupOn;
        rpConfig.__global_zalo_user_on__  = userOn;

        const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
        keys.forEach(k => {
            if (!rpConfig[k]) rpConfig[k] = {};
            if (group)    rpConfig[k].groupId    = group;
            if (personal) rpConfig[k].zaloUserId = personal;
            rpConfig[k].sendTime  = time;
            rpConfig[k].sendExtra = extra;
            rpConfig[k].zaloGroupOn = groupOn;
            rpConfig[k].zaloUserOn  = userOn;
        });
        saveRpConfig(); renderReportShopList({ captureInputs: false });
        showToast(`✅ Đã áp dụng Zalo (Nhóm:${groupOn?'ON':'OFF'} / Cá nhân:${userOn?'ON':'OFF'}) cho ${keys.length} shop!`);
    });

    document.getElementById('btn-rp-apply-schedule')?.addEventListener('click', () => {
        const time  = document.getElementById('rp-global-time')?.value || DEFAULT_REPORT_SEND_TIME;
        const extra = document.getElementById('rp-global-send-extra')?.value.trim() || '';
        const days  = Array.from(document.querySelectorAll('.global-day.active')).map(b => b.dataset.val);
        const applyZalo = document.getElementById('rp-apply-time-zalo')?.checked !== false;
        const applyTg = document.getElementById('rp-apply-time-tg')?.checked !== false;
        const applySheet = document.getElementById('rp-apply-time-sheet')?.checked !== false;
        
        // Sync to global config
        rpConfig.__global_time__ = time;
        rpConfig.__global_send_extra__ = extra;
        rpConfig.__global_days__ = days; 
        rpConfig.__global_apply_time_zalo__ = applyZalo;
        rpConfig.__global_apply_time_tg__ = applyTg;
        rpConfig.__global_apply_time_sheet__ = applySheet;

        const keys  = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
        keys.forEach(k => { 
            if (!rpConfig[k]) rpConfig[k] = {}; 
            if (applyZalo) {
                rpConfig[k].sendTime  = time;
                rpConfig[k].sendExtra = extra;
                rpConfig[k].sendDays  = days;
            }
            if (applySheet) {
                rpConfig[k].sheetsTime  = time;
                rpConfig[k].sheetsExtra = extra;
                rpConfig[k].sheetsDays  = days;
            }
            if (applyTg) {
                rpConfig[k].tgTime  = time;
                rpConfig[k].tgExtra = extra;
                rpConfig[k].tgDays  = days;
            }
        });
        saveRpConfig(); renderReportShopList({ captureInputs: false });
        const labels = [applyZalo && 'Zalo', applyTg && 'Tele', applySheet && 'Sheet/Tổng Sheet'].filter(Boolean).join(', ') || 'không kênh nào';
        showToast(`✅ Đã áp dụng Lịch gửi (${time}) cho ${labels} — ${keys.length} shop!`);
    });

    // 5. Global Toggles (AUTO Zalo/Sheet/Tele)
    const setupGlobalToggle = (id, configKey, shopKey) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.onchange = (e) => {
            const val = e.target.checked;
            const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
            rpConfig[configKey] = val;
            keys.forEach(k => { if (!rpConfig[k]) rpConfig[k] = {}; rpConfig[k][shopKey] = val; });
            saveRpConfig(); renderReportShopList();
            showToast(`${val ? '🚀 ĐÃ KÍCH HOẠT' : '⏹️ ĐÃ TẮT'} TỰ ĐỘNG ${id.split('-').pop().toUpperCase()}`);
        };
    };
    setupGlobalToggle('check-rp-global-zalo',  '__global_zalo__',  'autoSend');
    setupGlobalToggle('check-rp-global-sheet', '__global_sheet__', 'autoSheets');
    setupGlobalToggle('check-rp-global-summary-sheet', '__global_summary_sheet__', 'autoSummarySheets');
    setupGlobalToggle('check-rp-global-tg',    '__global_tg__',    'autoTelegram');

    // 6. Day Pills global behavior
    document.querySelectorAll('.global-day').forEach(btn => {
        btn.addEventListener('click', () => { 
            btn.classList.toggle('active'); 
            const on = btn.classList.contains('active');
            btn.style.background = on ? '#a855f7' : '#475569';
            
            // Lưu ngay vào config global
            const days = Array.from(document.querySelectorAll('.global-day.active')).map(b => b.dataset.val);
            rpConfig.__global_days__ = days;
            saveRpConfig();
            console.log('[Stonk RP] Global days updated:', days);
        });
    });

    // 7. Modal & Misc
    document.getElementById('rp-modal-close')?.addEventListener('click', closeRpModal);
    document.getElementById('rp-copy-msg')?.addEventListener('click', () => {
        navigator.clipboard.writeText(document.getElementById('rp-msg-preview').textContent).then(() => showToast('✅ Đã copy!'));
    });
    document.getElementById('rp-confirm-send')?.addEventListener('click', () => {
        const previewMessage = document.getElementById('rp-msg-preview')?.textContent || '';
        if (rpPreviewShop) rpSendToZalo(rpPreviewShop, previewMessage);
        closeRpModal();
    });
    document.getElementById('rp-preview-modal')?.addEventListener('click', e => { if (e.target.id === 'rp-preview-modal') closeRpModal(); });
    document.getElementById('btn-rp-bulk-config')?.addEventListener('click', openRpBulkConfigModal);
    document.getElementById('rp-bulk-config-close')?.addEventListener('click', closeRpBulkConfigModal);
    document.getElementById('rp-bulk-config-refresh')?.addEventListener('click', renderRpBulkConfigTable);
    document.getElementById('rp-bulk-config-save')?.addEventListener('click', saveRpBulkConfigTable);
    document.getElementById('rp-bulk-config-export')?.addEventListener('click', exportRpBulkConfigXlsx);
    document.getElementById('rp-bulk-config-import')?.addEventListener('click', () => {
        document.getElementById('rp-bulk-config-file')?.click();
    });
    document.getElementById('rp-bulk-config-file')?.addEventListener('change', importRpBulkConfigFile);
    document.getElementById('rp-bulk-config-modal')?.addEventListener('click', e => {
        if (e.target.id === 'rp-bulk-config-modal') closeRpBulkConfigModal();
    });
    document.getElementById('rp-bulk-config-tbody')?.addEventListener('input', handleRpBulkConfigInput);
    
    // Server URL input (V30: id mới là rp-global-zalo-server)
    document.getElementById('rp-global-zalo-server')?.addEventListener('change', e => {
        rpZaloServer = rpNormalizeZaloServer(rpInputValue(e.target));
        e.target.value = rpDisplayZaloServer(rpZaloServer);
        e.target.dataset.rawValue = rpZaloServer;
        rpConfig.__server__ = rpZaloServer; saveRpConfig();
        showToast('✅ Đã lưu Zalo Server URL');
    });
    // Legacy fallback (bản cũ dùng rp-zalo-server)
    document.getElementById('rp-zalo-server')?.addEventListener('change', e => {
        rpZaloServer = rpNormalizeZaloServer(rpInputValue(e.target));
        e.target.value = rpDisplayZaloServer(rpZaloServer);
        e.target.dataset.rawValue = rpZaloServer;
        rpConfig.__server__ = rpZaloServer; saveRpConfig();
    });

    document.getElementById('btn-rp-clear-bg-logs')?.addEventListener('click', () => {
        chrome.storage.local.set({ stonk_bg_logs: [] }, () => { renderBgLogs(); showToast('🗑️ Đã xóa nhật ký chạy ngầm'); });
    });
    document.getElementById('btn-rp-stop-reset')?.addEventListener('click', () => rpStopAndResetScheduler());

    document.getElementById('btn-rp-toggle-all-shop')?.addEventListener('click', () => {
        const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
        if (!keys.length) return;
        const targetState = !rpConfig[keys[0]]?.showShopData;
        keys.forEach(k => { if (!rpConfig[k]) rpConfig[k] = {}; rpConfig[k].showShopData = targetState; });
        saveRpConfig(); renderReportShopList();
        showToast(targetState ? '👁️ Đã hiển thị tổng quan' : '🙈 Đã ẩn tổng quan');
    });

    // 8. Delay & Auto-load
    document.getElementById('rp-global-delay')?.addEventListener('change', e => {
        rpBatchDelay = Math.max(0, Number(e.target.value) || 0);
        rpConfig.__delay__ = rpBatchDelay; saveRpConfig();
        showToast(`⏱ Delay đã đặt: ${rpBatchDelay} giây`);
    });
    document.getElementById('rp-auto-load-before-send')?.addEventListener('change', e => {
        rpAutoLoadBeforeSend = e.target.checked;
        rpConfig.__autoLoad__ = rpAutoLoadBeforeSend; saveRpConfig();
        showToast(rpAutoLoadBeforeSend ? '✅ Sẽ tự load data trước khi gửi' : '⚠️ Tắt auto-load (dùng data hiện có)');
    });
    document.getElementById('rp-global-timeout')?.addEventListener('change', e => {
        const val = Math.max(10, Number(e.target.value) || 60);
        rpConfig.__fetchTimeout__ = val;
        saveRpConfig();
        showToast(`⏱ Timeout tải dữ liệu đặt: ${val} giây`);
    });
    document.getElementById('rp-global-tg-chatid-on')?.addEventListener('change', e => { rpConfig.__global_tg_on1__ = e.target.checked; saveRpConfig(); });
    document.getElementById('rp-global-tg-chatid2-on')?.addEventListener('change', e => { rpConfig.__global_tg_on2__ = e.target.checked; saveRpConfig(); });
    document.getElementById('btn-rp-currency-refresh')?.addEventListener('click', rpRefreshCurrencyRates);
    document.getElementById('btn-rp-currency-save')?.addEventListener('click', rpSaveCurrencyConfig);
    document.getElementById('btn-rp-currency-add')?.addEventListener('click', rpAddManualCurrencyRate);
    checkBgAlarmStatus();

    // Initial sync
    syncShopsToBackground();
}

function rpShopConfigAliases(shopKey) {
    const shop = shops?.[shopKey] || {};
    const aliases = [
        shopKey,
        shop.local_key,
        shop.canonical_shop_id,
        shop.oec_seller_id,
        shop.seller_id,
        shop.source_shop_key,
        shop.aadvid
    ];
    const seen = new Set();
    return aliases
        .map(v => String(v || '').trim())
        .filter(v => v && !seen.has(v) && seen.add(v));
}

function rpMergeMissingConfig(target, source) {
    let changed = false;
    Object.keys(source || {}).forEach(key => {
        const value = source[key];
        if (rpShouldUseAliasConfigValue(key, target[key], value)) {
            target[key] = Array.isArray(value) ? [...value] : value;
            changed = true;
        }
    });
    return changed;
}

function rpShouldUseAliasConfigValue(field, currentValue, nextValue) {
    if (nextValue === undefined || nextValue === null || nextValue === '') return false;
    if (currentValue === undefined || currentValue === null || currentValue === '') return true;
    if (field === 'tgToken' && currentValue === DEFAULT_TG_TOKEN && nextValue !== DEFAULT_TG_TOKEN) return true;
    if (field === 'tgChatId' && currentValue === DEFAULT_TG_CHAT_ID && nextValue !== DEFAULT_TG_CHAT_ID) return true;
    if (field === 'tgChatId' && currentValue === OLD_DEFAULT_TG_CHAT_ID && nextValue !== OLD_DEFAULT_TG_CHAT_ID) return true;
    if (field === 'tgChatId2' && currentValue === DEFAULT_TG_CHAT_ID_2 && nextValue !== DEFAULT_TG_CHAT_ID_2) return true;
    if (field === 'sheetsUrl' && currentValue === DEFAULT_SHEETS_URL && nextValue !== DEFAULT_SHEETS_URL) return true;
    return false;
}

function normalizeRpConfigForShopKey(shopKey) {
    if (!shopKey) return false;
    if (!rpConfig[shopKey]) rpConfig[shopKey] = {};
    let changed = false;
    rpShopConfigAliases(shopKey).forEach(alias => {
        if (alias === shopKey || !rpConfig[alias]) return;
        changed = rpMergeMissingConfig(rpConfig[shopKey], rpConfig[alias]) || changed;
    });
    return changed;
}

function normalizeAllRpConfigForShopKeys() {
    const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
    let changed = false;
    keys.forEach(k => {
        changed = normalizeRpConfigForShopKey(k) || changed;
    });
    return changed;
}

// ===== STORAGE =====
function loadRpConfig(cb) {
    chrome.storage.local.get(['stonk_rp_config','stonk_rp_sent','stonk_rp_logs','stonk_alert_config'], d => {
        rpConfig    = d.stonk_rp_config || {};
        rpSentToday = d.stonk_rp_sent   || {};
        rpLogs      = d.stonk_rp_logs   || {};
        rpAlertConfig = {
            reportNoteText: String(d.stonk_alert_config?.reportNoteText || ''),
            reportNoteDays: Array.isArray(d.stonk_alert_config?.reportNoteDays)
                ? d.stonk_alert_config.reportNoteDays.map(String)
                : ['6', '0']
        };
        rpZaloServer = rpNormalizeZaloServer(rpConfig.__server__ || DEFAULT_ZALO_SERVER);
        if (rpConfig.__server__ !== rpZaloServer) rpConfig.__server__ = rpZaloServer;

        // Ensure defaults for configuration values
        if (!rpConfig.__delay__) rpConfig.__delay__ = 8;
        if (rpConfig.__autoLoad__ === undefined) rpConfig.__autoLoad__ = true;
        if (rpConfig.__global_tg__ === undefined) rpConfig.__global_tg__ = true;
        // Task diagnostics stay in the background log UI; never notify shared channels.
        if (rpConfig.__ops_log_telegram__ !== false) rpConfig.__ops_log_telegram__ = false;
        if (!rpConfig.__global_tg_chatid__ || rpConfig.__global_tg_chatid__ === OLD_DEFAULT_TG_CHAT_ID) rpConfig.__global_tg_chatid__ = DEFAULT_TG_CHAT_ID;
        if (!rpConfig.__global_tg_chatid2__) rpConfig.__global_tg_chatid2__ = DEFAULT_TG_CHAT_ID_2;
        if (!rpConfig.__global_tg_time__ || rpConfig.__global_tg_time__ === '09:00') rpConfig.__global_tg_time__ = DEFAULT_REPORT_SEND_TIME;
        if (!rpConfig.__global_time__ || rpConfig.__global_time__ === '08:00') rpConfig.__global_time__ = DEFAULT_REPORT_SEND_TIME;

        const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
        let needsSave = false;
        keys.forEach(k => {
            if (normalizeRpConfigForShopKey(k)) needsSave = true;
            // Luôn populate default nếu thiếu — đảm bảo background alarm dùng được
            if (!rpConfig[k].sheetsUrl) { rpConfig[k].sheetsUrl = DEFAULT_SHEETS_URL; needsSave = true; }
            if (!rpConfig[k].tgToken)   { rpConfig[k].tgToken   = DEFAULT_TG_TOKEN;   needsSave = true; }
            if (!rpConfig[k].tgChatId || rpConfig[k].tgChatId === OLD_DEFAULT_TG_CHAT_ID)  { rpConfig[k].tgChatId  = DEFAULT_TG_CHAT_ID; needsSave = true; }
            if (!rpConfig[k].tgChatId2) { rpConfig[k].tgChatId2 = DEFAULT_TG_CHAT_ID_2; needsSave = true; }
            if (!rpConfig[k].tgTime || rpConfig[k].tgTime === '09:00') { rpConfig[k].tgTime = DEFAULT_REPORT_SEND_TIME; needsSave = true; }
            if (!rpConfig[k].sendTime || rpConfig[k].sendTime === '08:00') { rpConfig[k].sendTime = DEFAULT_REPORT_SEND_TIME; needsSave = true; }
            if (rpIsLegacyDefaultTargetConfig(rpConfig[k])) {
                delete rpConfig[k].targetRevenue;
                delete rpConfig[k].targetAdsPct;
                needsSave = true;
            }
            if (rpConfig[k].autoTelegram === undefined) { rpConfig[k].autoTelegram = true; needsSave = true; }
        });
        // LUÔN lưu để background alarm và các lần load sau đều có giá trị
        chrome.storage.local.set({ stonk_rp_config: rpConfig });
        // Sync shops để background scheduler có dữ liệu ngay cả khi chưa mở tab report
        syncShopsToBackground();

        if (cb) cb();
    });
}

function rpScheduledReportNote(vnNow) {
    const text = String(rpAlertConfig?.reportNoteText || '').trim();
    const days = Array.isArray(rpAlertConfig?.reportNoteDays)
        ? rpAlertConfig.reportNoteDays.map(String)
        : [];
    return text && days.includes(String(vnNow.getDay())) ? text : '';
}

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes.stonk_alert_config) return;
    const next = changes.stonk_alert_config.newValue || {};
    rpAlertConfig = {
        reportNoteText: String(next.reportNoteText || ''),
        reportNoteDays: Array.isArray(next.reportNoteDays) ? next.reportNoteDays.map(String) : ['6', '0']
    };
});
function saveRpConfig() {
    normalizeAllRpConfigForShopKeys();
    chrome.storage.local.set({ stonk_rp_config: rpConfig });
    // Sync shops lên background để alarm 24/7 hoạt động kể cả khi popup đóng
    syncShopsToBackground();
}
function saveRpSent()   { chrome.storage.local.set({ stonk_rp_sent: rpSentToday }); }
function saveRpLogs()   { chrome.storage.local.set({ stonk_rp_logs: rpLogs }); }

// Đồng bộ danh sách shops lên storage để background scheduler đọc được
function syncShopsToBackground() {
    const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
    const shopsData = {};
    keys.forEach(k => {
        const s = shops[k] || {};
        // Chỉ lưu những gì cần thiết để fetch (không cần toàn bộ)
        shopsData[k] = {
            name: s.name,
            shopRealName: s.shopRealName || s.name,
            shopAvatar: s.shopAvatar || '',
            aadvid: s.aadvid,
            oec_seller_id: s.oec_seller_id,
            seller_id: s.seller_id,
            bc_id: s.bc_id,
            cookies: s.cookies || [],
            ads_accounts: s.ads_accounts || [],   // TK phụ cho bgMergeExtraAdsAccounts
            local_key: k,
            canonical_shop_id: s.canonical_shop_id || '',
            source_username: s.source_username || '',
            source_shop_key: s.source_shop_key || '',
            cookieFingerprint: s.cookieFingerprint || '',
            cookieUpdatedAt: s.cookieUpdatedAt || ''
        };
    });
    chrome.storage.local.set({
        stonk_rp_shops: shopsData,
        stonk_rp_shop_order: keys
    });
}

// Countdown logic
function calcRpNextRun(timeStr, days) {
    if (!timeStr) return null;
    const [h, m] = timeStr.split(':').map(Number);
    const vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    const validDays = (days && days.length) ? days.map(String) : ['1','2','3','4','5','6','0'];
    for (let i = 0; i < 8; i++) {
        let d = new Date(vnNow.getTime() + i * 86400000);
        d.setHours(h, m, 0, 0);
        if (d.getTime() <= vnNow.getTime()) continue;
        if (validDays.includes(String(d.getDay()))) return d;
    }
    return null;
}
function updateRpCountdowns(vnNow) {
    document.querySelectorAll('.rp-countdown').forEach(el => {
        const av = el.dataset.aadvid, type = el.dataset.type;

        // Nếu hệ thống đang xử lý toàn cục (tự động hoặc hàng loạt) -> DỪNG ĐẾM, hiện xử lý
        if (_schedulerRunning || _batchRunning) {
            el.textContent = _schedulerRunning ? '⏳ Đang tự động gửi...' : '🚀 Đang xử lý...';
            el.style.color = '#fbbf24';
            return;
        }

        const cfg = rpConfig[av] || {};
        const d   = rpData[av] || {};

        if (d.status === 'loading' || d.status === 'processing') {
            el.textContent = d.status === 'loading' ? `⏳ ${d.secondsLeft||20}s` : '🚀 Đang gửi...';
            el.style.color = '#fbbf24';
            return;
        }
        el.style.color = ''; // Reset color

        let timeStr = '', days = [];
        if (type === 'zalo') { if (!cfg.autoSend) return el.textContent = ''; timeStr = cfg.sendTime || DEFAULT_REPORT_SEND_TIME; days = cfg.sendDays; el.style.color = 'var(--accent)'; }
        if (type === 'sheet') { if (!cfg.autoSheets) return el.textContent = ''; timeStr = cfg.sheetsTime || '08:30'; days = cfg.sheetsDays; el.style.color = '#22c55e'; }
        if (type === 'summarySheet') { if (!cfg.autoSummarySheets) return el.textContent = ''; timeStr = cfg.sheetsTime || '08:30'; days = cfg.sheetsDays; el.style.color = '#86efac'; }
        if (type === 'tg') { if (!cfg.autoTelegram) return el.textContent = ''; timeStr = cfg.tgTime || DEFAULT_REPORT_SEND_TIME; days = cfg.tgDays; el.style.color = '#60a5fa'; }
        
        const next = calcRpNextRun(timeStr, days);
        if (!next) return el.textContent = '';
        const diff = Math.floor((next.getTime() - vnNow.getTime()) / 1000);
        if (diff < 0) return el.textContent = '';
        const hh = Math.floor(diff / 3600), mm = Math.floor((diff % 3600) / 60), ss = diff % 60;
        el.textContent = `(Còn ${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}:${String(ss).padStart(2,'0')})`;
    });
}

// Helper: record log for a task
function recordRpLog(aadvid, channel, status, msg) {
    if (!rpLogs[aadvid]) rpLogs[aadvid] = {};
    const vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    const timeStr = `${String(vnNow.getHours()).padStart(2,'0')}:${String(vnNow.getMinutes()).padStart(2,'0')}`;
    rpLogs[aadvid][channel] = { ts: timeStr, status, msg };
    saveRpLogs();
    refreshRpCard(aadvid);
}

// ===== SCHEDULER =====
// ⚠️ UI scheduler CHỈ sync trạng thái từ background + refresh UI
// Background alarm (chrome.alarms) là nơi DUY NHẤT thực thi gửi tự động thật
let _schedulerInterval = null;
let _schedulerRunning  = false;
function startRpScheduler() {
    if (_schedulerInterval) clearInterval(_schedulerInterval);
    _schedulerInterval = setInterval(checkScheduler, 30000);
}
function rpIsFullReportData(d) {
    return !!(d && d.status === 'ok' && d.fetchedAt && (
        d.today || d.yesterday || d.stats7d || d.monthly ||
        d.adsToday || d.adsYesterday || d.ads7d || d.adsMonth
    ));
}
async function checkScheduler() {
    if (_schedulerRunning) return;
    _schedulerRunning = true;
    try {
        // Sync trạng thái sent từ background về UI
        const store = await chrome.storage.local.get('stonk_rp_sent');
        if (store.stonk_rp_sent) rpSentToday = store.stonk_rp_sent;

        // Đọc data đã được background fetch — render card giống "Tải tất cả" thủ công
        const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
        if (keys.length) {
            const dataKeys = keys.map(k => `stonk_rp_data_${k}`);
            const bgStore = await chrome.storage.local.get(dataKeys);
            let anyUpdated = false;
            keys.forEach(k => {
                const bgData = bgStore[`stonk_rp_data_${k}`];
                if (rpIsFullReportData(bgData)) {
                    // Chỉ dùng nếu mới hơn data hiện tại (hoặc chưa có)
                    const curFetch = rpData[k]?.fetchedAt || 0;
                    if (bgData.fetchedAt > curFetch) {
                        rpData[k] = { ...bgData };
                        refreshRpCard(k);
                        anyUpdated = true;
                    }
                }
            });
            if (anyUpdated) console.log('[Stonk RP] UI cập nhật data từ background scheduler');
        }

        // Sync log từ background
        rpPollBackgroundLogs();
        renderBgLogs();
    } catch(err) {
        console.error('[Stonk RP] checkScheduler error:', err);
    } finally {
        _schedulerRunning = false;
    }
}

/**
 * Hiển thị nhật ký hoạt động ngầm (VPS Diagnostics)
 */
function renderBgLogs() {
    const el = document.getElementById('rp-bg-logs-content');
    if (!el) return;

    chrome.storage.local.get(['stonk_bg_logs', 'stonk_rp_last_run', 'stonk_rp_scheduler_v2'], d => {
        const logs = d.stonk_bg_logs || [];
        let summaryEl = document.getElementById('rp-run-summary-v2');
        if (!summaryEl && el.parentNode) {
            summaryEl = document.createElement('div');
            summaryEl.id = 'rp-run-summary-v2';
            summaryEl.style.cssText = 'margin:0 0 10px;padding:10px;border:1px solid rgba(148,163,184,.25);border-radius:10px;background:rgba(15,23,42,.45);font-size:11px;line-height:1.5';
            el.parentNode.insertBefore(summaryEl, el);
        }
        if (summaryEl) {
            const summary = d.stonk_rp_last_run || {};
            const scheduler = d.stonk_rp_scheduler_v2 || {};
            const errors = Array.isArray(summary.errors) ? summary.errors : [];
            const currentJob = scheduler.activeRun?.jobs?.[Number(scheduler.activeRun?.cursor) || 0];
            const stateLine = scheduler.pause
                ? `⏸ Tạm dừng: ${rpSafeLogPart(scheduler.pause.detail || scheduler.pause.reason)}`
                : (scheduler.activeRun
                    ? `⚙️ ${rpSafeLogPart(scheduler.activeRun.type)} ${Number(scheduler.activeRun.cursor) || 0}/${Array.isArray(scheduler.activeRun.jobs) ? scheduler.activeRun.jobs.length : 0}${currentJob ? ` · ${rpSafeLogPart(currentJob.shopName || currentJob.shopKey)}` : ''}`
                    : '✅ Scheduler sẵn sàng');
            const successNames = Array.isArray(summary.successfulShops) ? summary.successfulShops : [];
            const failedShops = Array.isArray(summary.failedShops) ? summary.failedShops : [];
            const formatTs = value => value ? new Date(value).toLocaleString('vi-VN', { hour12: false }) : '—';
            const successHtml = successNames.length
                ? `<div style="margin-top:6px;color:#86efac"><b>Thành công (${successNames.length}):</b> ${successNames.map(rpSafeLogPart).join(', ')}</div>`
                : '';
            const failedHtml = failedShops.length
                ? `<div style="margin-top:6px;color:#fca5a5"><b>Thất bại/thiếu dữ liệu (${failedShops.length}):</b><br>${failedShops.slice(0, 30).map(item => `• ${rpSafeLogPart(item.name)}: ${(item.reasons || []).map(rpSafeLogPart).join(' | ') || 'Không rõ lý do'}`).join('<br>')}</div>`
                : (errors.length ? `<div style="margin-top:6px;color:#fca5a5"><b>Lỗi gần nhất:</b><br>${errors.slice(0, 10).map(item => `• ${rpSafeLogPart(item.shop)}: ${rpSafeLogPart(item.error)}`).join('<br>')}</div>` : '');
            const opsLogHtml = summary.opsLog && summary.opsLog.ok === false
                ? `<div style="margin-top:6px;color:#fbbf24">Telegram ops log lỗi: ${rpSafeLogPart(summary.opsLog.error || 'Không gửi được')}</div>`
                : '';
            summaryEl.innerHTML = `<div style="font-weight:800;color:${errors.length ? '#fbbf24' : '#86efac'}">${stateLine}</div>` +
                (summary.runId
                    ? `<div style="margin-top:4px"><b>Task gần nhất:</b> ${rpSafeLogPart(summary.taskName || summary.type)} · Run ${rpSafeLogPart(summary.runId)}</div>` +
                      `<div>Slot: ${(summary.scheduledSlots || []).map(rpSafeLogPart).join(', ') || '—'} · Bắt đầu ${rpSafeLogPart(formatTs(summary.startedAt))} · Xong ${rpSafeLogPart(formatTs(summary.completedAt))}</div>` +
                      `<div>Kết quả: ${successNames.length}/${Number(summary.totalShops) || 0} shop · Trễ ${Math.round((Number(summary.scheduleLagMs) || 0) / 1000)}s</div>`
                    : '<div>Chưa có tổng kết task tự động.</div>') + successHtml + failedHtml + opsLogHtml;
        }
        if (!logs.length) {
            el.innerHTML = '<div style="padding:10px;color:var(--text-dim);text-align:center">Chưa có nhật ký hoạt động ngầm...</div>';
            return;
        }

        let html = '';
        logs.forEach(lg => {
            const shopName = lg.aadvid === 'system' ? 'SYSTEM' : (shops[lg.aadvid]?.name || lg.aadvid);
            const statusCls = String(lg.status || 'idle').replace(/[^a-z0-9_-]/gi, '');
            html += `
                <div class="rp-bg-log-item ${statusCls}">
                    <div class="rp-bg-log-ts">${rpSafeLogPart(lg.ts)}</div>
                    <div class="rp-bg-log-type">${rpSafeLogPart(lg.type)}</div>
                    <div class="rp-bg-log-msg"><b>[${rpSafeLogPart(shopName)}]</b> ${rpSafeLogPart(lg.msg)}</div>
                </div>
            `;
        });
        el.innerHTML = html;
    });
}

// Helper: check if rpData is fresh enough (loaded within last 30 minutes)
function _isFresh(aadvid) {
    const d = rpData[aadvid];
    const shop = shops[aadvid] || {};
    const currentMainAadvid = String(shop.aadvid || '');
    const dataMainAadvid = String(d?._mainAadvid || d?.aadvid || '');
    if (currentMainAadvid && dataMainAadvid && currentMainAadvid !== dataMainAadvid) return false;
    return d && d.status === 'ok' && d.fetchedAt && (Date.now() - new Date(d.fetchedAt).getTime() < 1800000);
}
async function _ensureFreshData(aadvid, forceRefresh = false) {
    const d = rpData[aadvid] || {};
    
    // Nếu ĐANG LOAD, đợi nó load xong (polling — không gửi request trùng)
    if (d.status === 'loading') {
        return new Promise(resolve => {
            const check = setInterval(() => {
                if (rpData[aadvid]?.status !== 'loading') {
                    clearInterval(check);
                    resolve(rpData[aadvid]?.status === 'ok');
                }
            }, 500);
            setTimeout(() => { clearInterval(check); resolve(false); }, 90000); // Safety 90s
        });
    }

    if (!forceRefresh && _isFresh(aadvid)) return true; // Data còn mới, skip

    return new Promise(resolve => {
        // Set trạng thái loading — hiển thị spinner trên card
        rpData[aadvid] = { status: 'loading', secondsLeft: null };
        refreshRpCard(aadvid);

        // Animated dots để user biết đang load
        let dot = 0;
        const dotTimer = setInterval(() => {
            if (rpData[aadvid]?.status !== 'loading') { clearInterval(dotTimer); return; }
            rpData[aadvid].loadMsg = ['⏳ Đang tải.', '⏳ Đang tải..', '⏳ Đang tải...'][dot++ % 3];
            refreshRpCard(aadvid);
        }, 600);

        const timeoutMs = (Number(rpConfig.__fetchTimeout__) || 60) * 1000;
        chrome.runtime.sendMessage({ action: 'fetch_shop_report', shop: buildShopPayload(aadvid), timeoutMs }, async response => {
            clearInterval(dotTimer);
            if (chrome.runtime.lastError) {
                console.warn('[RP] _ensureFreshData runtime error:', chrome.runtime.lastError.message);
                rpData[aadvid] = { status: 'error', error: 'Background không phản hồi — thử reload extension' };
                refreshRpCard(aadvid);
                resolve(false);
                return;
            }
            if (response && response.status === 'ok') {
                rpData[aadvid] = { ...response, fetchedAt: Date.now(), status: 'ok', _mainAadvid: shops[aadvid]?.aadvid || response.aadvid || '' };
                // await để đảm bảo merge xong trước khi resolve (giống rpFetchShop)
                const merged = await _mergeExtraAdsAccounts(aadvid, rpData[aadvid]);
                rpData[aadvid] = merged;
                refreshRpCard(aadvid);
                resolve(true);
            } else {
                const errCode = (response && response.error) || 'Lỗi tải dữ liệu (Timeout?)';
                const isPaused = errCode === 'tiktok_tab_active';
                rpData[aadvid] = {
                    status: isPaused ? 'paused' : 'error',
                    error: errCode,
                    _pausedMsg: isPaused ? '⏸ Tab TikTok đang mở — Dashboard tạm dừng để tránh xung đột cookie. Đóng tab TikTok rồi thử lại.' : null
                };
                refreshRpCard(aadvid);
                if (isPaused) showToast('⏸ Tab TikTok đang mở! Đóng tab TikTok rồi thử lại.');
                resolve(false);
            }
        });
    });
}
async function rpAutoRun(aadvid) {
    const shop = (shops[aadvid]||{});
    showToast(`⏰ Auto Zalo: ${shop.shopRealName||shop.name||aadvid}...`);
    recordRpLog(aadvid, 'zalo', 'idle', 'Đang load dữ liệu mới...');
    await _ensureFreshData(aadvid, true); // LUÔN force-refresh khi auto-send
    if (rpData[aadvid].status !== 'ok') { 
        recordRpLog(aadvid, 'zalo', 'error', 'Lỗi tải dữ liệu');
        showToast(`❌ Auto Zalo lỗi fetch: ${shop.name||aadvid}`); 
        return; 
    }
    const cfg = rpConfig[aadvid] || {};
    if (cfg.groupId) await rpSendToZalo(aadvid);
    else recordRpLog(aadvid, 'zalo', 'error', 'Thiếu Group ID');
}
async function rpAutoSheetRun(aadvid) {
    const cfg = rpConfig[aadvid] || {};
    const shop = (shops[aadvid]||{});
    if (!cfg.sheetsUrl) {
        recordRpLog(aadvid, 'sheet', 'error', 'Thiếu URL Sheets');
        return;
    }
    showToast(`⏰ Auto Sheet: ${shop.shopRealName||shop.name||aadvid}...`);
    recordRpLog(aadvid, 'sheet', 'idle', 'Kiểm tra dữ liệu...');
    if (!_isFresh(aadvid)) await _ensureFreshData(aadvid, true);
    if (rpData[aadvid].status !== 'ok') { 
        recordRpLog(aadvid, 'sheet', 'error', 'Lỗi tải dữ liệu');
        showToast(`❌ Auto Sheet lỗi fetch: ${shop.name||aadvid}`); 
        return; 
    }
    await rpPushToSheets(aadvid);
}

// ===== CAPTURE ALL INPUTS (chống reset ID khi re-render) =====
// Gọi trước mọi lần render lại để đảm bảo giá trị người dùng đang gõ không bị mất
function captureAllCardsInputs() {
    const list = document.getElementById('rp-shop-list');
    if (!list) return;
    list.querySelectorAll('[data-aadvid-card]').forEach(cardEl => {
        const av = cardEl.dataset.aadvid_card || cardEl.dataset.aadvidCard;
        if (!av) return;
        _captureOneCard(cardEl, av);
    });
    // Fallback: scan tất cả input có data-aadvid trong list
    const avSeen = new Set();
    list.querySelectorAll('[data-aadvid]').forEach(el => {
        const av = el.dataset.aadvid;
        if (!av || avSeen.has(av)) return;
        avSeen.add(av);
        const card = document.getElementById('rp-card-' + av);
        if (card) _captureOneCard(card, av);
    });
}

function _captureOneCard(cardEl, av) {
    if (!cardEl || !av) return;
    if (!rpConfig[av]) rpConfig[av] = {};
    const g = cls => {
        const el = cardEl.querySelector(cls);
        return el ? rpInputValue(el) : null;
    };
    const set = (key, val) => {
        if (val !== null && val !== '' && !rpLooksMaskedValue(val)) rpConfig[av][key] = val.trim();
    };
    set('groupId',        g('.rp-group-id'));
    set('zaloUserId',     g('.rp-zalo-user-id'));
    set('tgToken',        g('.rp-tg-token'));
    set('tgChatId',       g('.rp-tg-chatid'));
    set('tgThreadId',     g('.rp-tg-threadid'));
    set('tgChatId2',      g('.rp-tg-chatid2'));
    set('sheetsUrl',      g('.rp-sheets-url'));
    set('sendTime',       g('.rp-send-time'));
    set('sendExtra',      g('.rp-send-extra'));
    set('sheetsTime',     g('.rp-sheets-time'));
    set('sheetsExtra',    g('.rp-sheets-extra'));
    set('tgTime',         g('.rp-tg-time'));
    set('tgExtra',        g('.rp-tg-extra'));
    const rev = g('.rp-target-rev');
    if (rev !== null) rpConfig[av].targetRevenue = rpNormalizeBulkConfigValue('targetRevenue', rev);
    const adsPct = g('.rp-target-ads-pct');
    if (adsPct !== null) rpConfig[av].targetAdsPct = rpNormalizeBulkConfigValue('targetAdsPct', adsPct);
}

// ===== RENDER =====
let _rpRenderRetryCount = 0;
function getRpSortMetrics(aadvid) {
    const shop = shops[aadvid] || {};
    const key = shop.aadvid || aadvid;
    const sharedAadvid = key && Object.keys(shops || {}).some(k => k !== aadvid && String(shops[k]?.aadvid || '') === String(key));
    const d = rpData[aadvid] || (!sharedAadvid ? rpData[key] : null) || {};
    const adsToday = d.adsToday || {};
    const today = d.today || {};
    const monthly = d.monthly || {};
    const cost = Number(adsToday.cost) || 0;
    const adsGmv = Number(adsToday.gmv) || 0;
    const shopGmv = Number(today.revenue) || 0;
    const orders = Number(today.orders) || Number(adsToday.orders) || 0;
    const roi = Number(adsToday.roi) || (cost > 0 ? adsGmv / cost : 0);
    const gmv = shopGmv || adsGmv || Number(monthly.revenue) || 0;
    const fetchedAt = Number(d.fetchedAt) || 0;
    return {
        name: (shop.shopRealName || shop.name || aadvid || '').toLowerCase(),
        hasData: d.status === 'ok',
        active: (cost > 0 ? 1 : 0) * 1e12 + gmv * 10 + orders * 100000 + roi * 1000 + fetchedAt / 1e9,
        gmv,
        roi,
        orders
    };
}

function renderReportShopList(options = {}) {
    if (options.captureInputs !== false) {
        captureAllCardsInputs(); // Bảo vệ giá trị đang nhập trước re-render
    }
    const el = document.getElementById('rp-shop-list');
    if (!el) return;
    const keys = (typeof shopOrder !== 'undefined' ? shopOrder : [])
        .filter(k => shops && shops[k])
        .slice()
        .sort((a, b) => {
            const sortKey = typeof currentRpSort !== 'undefined' ? currentRpSort : 'name';
            const mA = getRpSortMetrics(a);
            const mB = getRpSortMetrics(b);
            if (sortKey === 'name') return mA.name.localeCompare(mB.name, 'vi');
            if (mA.hasData !== mB.hasData) return mA.hasData ? -1 : 1;
            if (!mA.hasData && !mB.hasData) return mA.name.localeCompare(mB.name, 'vi');
            if (sortKey === 'active') return mB.active - mA.active || mA.name.localeCompare(mB.name, 'vi');
            if (sortKey === 'gmv') return mB.gmv - mA.gmv || mA.name.localeCompare(mB.name, 'vi');
            if (sortKey === 'roi') return mB.roi - mA.roi || mB.gmv - mA.gmv;
            if (sortKey === 'orders') return mB.orders - mA.orders || mB.gmv - mA.gmv;
            return 0;
        });
    
    // Nếu chưa có shop và có thể do chưa load xong — retry tối đa 10 lần
    if (!keys.length) {
        const hasShopsInMemory = typeof shops !== 'undefined' && Object.keys(shops).length > 0;
        if (!hasShopsInMemory && _rpRenderRetryCount < 10) {
            _rpRenderRetryCount++;
            el.innerHTML = '<div class="rp-empty" style="color:#fbbf24">⏳ Đang chờ tải danh sách shop... (thử lại ' + _rpRenderRetryCount + '/10)</div>';
            setTimeout(renderReportShopList, 800);
            return;
        }
        _rpRenderRetryCount = 0;
        el.innerHTML = '<div class="rp-empty">⚠️ Chưa có shop nào. Import shop từ tab Quản lý Shop trước.</div>'; return;
    }
    _rpRenderRetryCount = 0;
	    el.innerHTML = '';
	    syncShopsToBackground(); // Sync mỗi lần render để cập nhật cookies mới nhất
	    keys.forEach(aadvid => el.appendChild(buildRpShopCard(aadvid)));
	    rpMaskSensitiveInputs(el);
	    const q = document.getElementById('rp-shop-search')?.value || '';
	    if (q && typeof rpFilterShops === 'function') rpFilterShops(q);
	}

function getRpShopKeys() {
    return (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
}

function escapeRpHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function rpSafeImageUrl(value) {
    const raw = String(value || '').trim();
    return /^(https?:|chrome-extension:)/i.test(raw) ? escapeRpHtml(raw) : '';
}

function rpSafeLogPart(value, fallback = '') {
    return escapeRpHtml(value == null || value === '' ? fallback : value);
}

function getRpShopDisplayName(aadvid) {
    const shop = shops[aadvid] || {};
    return shop.shopRealName || shop.name || aadvid;
}

function openRpBulkConfigModal() {
    captureAllCardsInputs();
    renderRpBulkConfigTable();
    const modal = document.getElementById('rp-bulk-config-modal');
    if (modal) modal.style.display = 'flex';
}

function closeRpBulkConfigModal() {
    const modal = document.getElementById('rp-bulk-config-modal');
    if (modal) modal.style.display = 'none';
}

function renderRpBulkConfigTable(options = {}) {
    if (options.captureCards !== false) captureAllCardsInputs();
    const body = document.getElementById('rp-bulk-config-tbody');
    const count = document.getElementById('rp-bulk-config-count');
    if (!body) return;

    const keys = getRpShopKeys();
    if (count) count.textContent = `${keys.length} shop`;
    if (!keys.length) {
        body.innerHTML = '<tr><td colspan="11" class="rp-bulk-config-empty">Chưa có shop để cấu hình</td></tr>';
        return;
    }

    const input = (aadvid, field, value, placeholder = '', mono = true) => `
        <input
            type="text"
            class="rp-bulk-config-input ${mono ? 'mono' : ''} ${field === 'targetRevenue' ? 'rp-bulk-money-input' : ''}"
            data-aadvid="${escapeRpHtml(aadvid)}"
            data-field="${escapeRpHtml(field)}"
            inputmode="${field === 'targetRevenue' || field === 'targetAdsPct' ? 'decimal' : 'text'}"
            value="${escapeRpHtml(value || '')}"
            placeholder="${escapeRpHtml(placeholder)}"
        />`;

    body.innerHTML = keys.map((aadvid, index) => {
        const shop = shops[aadvid] || {};
        const cfg = rpConfig[aadvid] || {};
        const displayName = getRpShopDisplayName(aadvid);
        const subName = shop.name && shop.name !== displayName ? shop.name : aadvid;
        return `
            <tr data-aadvid="${escapeRpHtml(aadvid)}">
                <td class="rp-bulk-config-index-col" style="color:var(--text-dim);font-weight:800">${index + 1}</td>
                <td class="rp-bulk-config-shop-col">
                    <div class="rp-bulk-config-shop">
                        <div class="rp-bulk-config-shop-name" title="${escapeRpHtml(displayName)}">${escapeRpHtml(displayName)}</div>
                        <div class="rp-bulk-config-shop-id" title="${escapeRpHtml(subName)}">${escapeRpHtml(subName)}</div>
                    </div>
                </td>
                <td>${input(aadvid, 'tgToken', rpDisplayBulkConfigValue('tgToken', cfg.tgToken), 'mặc định')}</td>
                <td>${input(aadvid, 'tgChatId', rpDisplayBulkConfigValue('tgChatId', cfg.tgChatId), 'mặc định')}</td>
                <td>${input(aadvid, 'tgChatId2', rpDisplayBulkConfigValue('tgChatId2', cfg.tgChatId2), 'mặc định')}</td>
                <td>${input(aadvid, 'tgThreadId', cfg.tgThreadId, 'topic id')}</td>
                <td>${input(aadvid, 'groupId', cfg.groupId, 'Zalo Group ID')}</td>
                <td>${input(aadvid, 'zaloUserId', cfg.zaloUserId, 'Zalo User ID')}</td>
                <td>${input(aadvid, 'sheetsUrl', rpDisplayBulkConfigValue('sheetsUrl', cfg.sheetsUrl), 'mặc định', false)}</td>
                <td>${input(aadvid, 'targetRevenue', rpDisplayBulkConfigValue('targetRevenue', rpConfigTargetRevenue(cfg)), 'Để trống nếu chưa đặt')}</td>
                <td>${input(aadvid, 'targetAdsPct', rpConfigTargetAdsPct(cfg), 'Để trống')}</td>
            </tr>
        `;
    }).join('');
}

function setRpBulkConfigValue(aadvid, field, value) {
    if (!aadvid || !field) return;
    if (!rpConfig[aadvid]) rpConfig[aadvid] = {};
    rpConfig[aadvid][field] = rpNormalizeBulkConfigValue(field, value);
}

let rpBulkConfigSaveTimer = null;
function handleRpBulkConfigInput(e) {
    const input = e.target;
    if (!input || !input.classList.contains('rp-bulk-config-input')) return;
    if (input.dataset.field === 'targetRevenue') rpFormatMoneyInput(input);
    setRpBulkConfigValue(input.dataset.aadvid, input.dataset.field, input.value);
    if (rpBulkConfigSaveTimer) clearTimeout(rpBulkConfigSaveTimer);
    rpBulkConfigSaveTimer = setTimeout(() => saveRpConfig(), 600);
}

function saveRpBulkConfigTable() {
    document.querySelectorAll('#rp-bulk-config-tbody .rp-bulk-config-input').forEach(input => {
        setRpBulkConfigValue(input.dataset.aadvid, input.dataset.field, input.value);
    });
    saveRpConfig();
    renderReportShopList({ captureInputs: false });
    showToast(`✅ Đã lưu bảng cấu hình cho ${getRpShopKeys().length} shop`);
}

const RP_BULK_CONFIG_COLUMNS = [
    { key: 'oec_seller_id', label: 'oec_seller_id' },
    { key: 'seller_id', label: 'seller_id' },
    { key: 'aadvid', label: 'aadvid_ref' },
    { key: 'shop', label: 'shop' },
    { key: 'tgToken', label: 'bot_token' },
    { key: 'tgChatId', label: 'tele_id_1' },
    { key: 'tgChatId2', label: 'tele_id_2' },
    { key: 'tgThreadId', label: 'topic_id' },
    { key: 'groupId', label: 'zalo_group_id' },
    { key: 'zaloUserId', label: 'zalo_user_id' },
    { key: 'sheetsUrl', label: 'sheet_url' },
    { key: 'targetRevenue', label: 'target_revenue' },
    { key: 'targetAdsPct', label: 'target_ads_pct' }
];

function rpXmlEscape(value) {
    return String(value ?? '').replace(/[<>&'"]/g, ch => ({
        '<': '&lt;',
        '>': '&gt;',
        '&': '&amp;',
        "'": '&apos;',
        '"': '&quot;'
    }[ch]));
}

function rpXlsxColName(index) {
    let name = '';
    let n = index + 1;
    while (n > 0) {
        const r = (n - 1) % 26;
        name = String.fromCharCode(65 + r) + name;
        n = Math.floor((n - 1) / 26);
    }
    return name || 'A';
}

function rpXlsxColIndex(ref) {
    const letters = String(ref || '').match(/^[A-Z]+/i)?.[0] || 'A';
    let n = 0;
    for (const ch of letters.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
    return Math.max(0, n - 1);
}

const RP_CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        table[i] = c >>> 0;
    }
    return table;
})();

function rpCrc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = RP_CRC32_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

function rpU16(value) {
    const out = new Uint8Array(2);
    new DataView(out.buffer).setUint16(0, value, true);
    return out;
}

function rpU32(value) {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, value >>> 0, true);
    return out;
}

function rpBytes(text) {
    return new TextEncoder().encode(String(text ?? ''));
}

function rpConcatBytes(parts) {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

function rpDosDateTime(date = new Date()) {
    const year = Math.max(1980, date.getFullYear());
    return {
        date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
        time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
    };
}

function rpCreateStoredZip(files) {
    const localParts = [];
    const centralParts = [];
    const { date, time } = rpDosDateTime();
    let offset = 0;
    for (const file of files) {
        const nameBytes = rpBytes(file.name);
        const data = file.data instanceof Uint8Array ? file.data : rpBytes(file.data);
        const crc = rpCrc32(data);
        const localHeader = rpConcatBytes([
            rpU32(0x04034b50), rpU16(20), rpU16(0x0800), rpU16(0), rpU16(time), rpU16(date),
            rpU32(crc), rpU32(data.length), rpU32(data.length), rpU16(nameBytes.length), rpU16(0),
            nameBytes
        ]);
        localParts.push(rpConcatBytes([localHeader, data]));
        centralParts.push(rpConcatBytes([
            rpU32(0x02014b50), rpU16(20), rpU16(20), rpU16(0x0800), rpU16(0), rpU16(time), rpU16(date),
            rpU32(crc), rpU32(data.length), rpU32(data.length), rpU16(nameBytes.length), rpU16(0), rpU16(0),
            rpU16(0), rpU16(0), rpU32(0), rpU32(offset), nameBytes
        ]));
        offset += localHeader.length + data.length;
    }
    const centralStart = offset;
    const central = rpConcatBytes(centralParts);
    const eocd = rpConcatBytes([
        rpU32(0x06054b50), rpU16(0), rpU16(0), rpU16(files.length), rpU16(files.length),
        rpU32(central.length), rpU32(centralStart), rpU16(0)
    ]);
    return new Blob([rpConcatBytes([...localParts, central, eocd])], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
}

function rpBuildBulkConfigXlsxBlob(rows) {
    const now = new Date().toISOString();
    const lastCol = rpXlsxColName(Math.max(0, (rows[0]?.length || 1) - 1));
    const dimension = rows.length ? `A1:${lastCol}${rows.length}` : 'A1';
    const widths = [22, 22, 22, 30, 52, 18, 18, 14, 24, 24, 90, 18, 14];
    const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
    const sheetRows = rows.map((row, rIndex) => {
        const rowNum = rIndex + 1;
        const cells = row.map((value, cIndex) => {
            const ref = `${rpXlsxColName(cIndex)}${rowNum}`;
            const style = rIndex === 0 ? 1 : 2;
            return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${rpXmlEscape(value)}</t></is></c>`;
        }).join('');
        return `<row r="${rowNum}">${cells}</row>`;
    }).join('');
    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="${dimension}"/>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${cols}</cols>
<sheetData>${sheetRows}</sheetData>
<autoFilter ref="${dimension}"/>
</worksheet>`;
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="@"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Report IDs" sheetId="1" r:id="rId1"/></sheets></workbook>`;
    const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
    const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>STONK</dc:creator><cp:lastModifiedBy>STONK</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
    const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>STONK</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop><HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Worksheets</vt:lpstr></vt:variant><vt:variant><vt:i4>1</vt:i4></vt:variant></vt:vector></HeadingPairs><TitlesOfParts><vt:vector size="1" baseType="lpstr"><vt:lpstr>Report IDs</vt:lpstr></vt:vector></TitlesOfParts></Properties>`;
    return rpCreateStoredZip([
        { name: '[Content_Types].xml', data: contentTypes },
        { name: '_rels/.rels', data: rootRels },
        { name: 'docProps/core.xml', data: coreXml },
        { name: 'docProps/app.xml', data: appXml },
        { name: 'xl/workbook.xml', data: workbookXml },
        { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
        { name: 'xl/styles.xml', data: stylesXml },
        { name: 'xl/worksheets/sheet1.xml', data: sheetXml }
    ]);
}

async function rpInflateZipBytes(bytes) {
    if (typeof DecompressionStream === 'undefined') {
        throw new Error('Trình duyệt chưa hỗ trợ đọc XLSX nén');
    }
    try {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch (err) {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    }
}

async function rpReadZipTextFiles(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const decoder = new TextDecoder();
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0) throw new Error('File XLSX không hợp lệ');
    const entryCount = view.getUint16(eocd + 10, true);
    let pos = view.getUint32(eocd + 16, true);
    const files = {};
    for (let i = 0; i < entryCount; i++) {
        if (view.getUint32(pos, true) !== 0x02014b50) throw new Error('Central directory XLSX lỗi');
        const method = view.getUint16(pos + 10, true);
        const compressedSize = view.getUint32(pos + 20, true);
        const nameLen = view.getUint16(pos + 28, true);
        const extraLen = view.getUint16(pos + 30, true);
        const commentLen = view.getUint16(pos + 32, true);
        const localOffset = view.getUint32(pos + 42, true);
        const nameStart = pos + 46;
        const name = decoder.decode(bytes.slice(nameStart, nameStart + nameLen));
        if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error('Local header XLSX lỗi');
        const localNameLen = view.getUint16(localOffset + 26, true);
        const localExtraLen = view.getUint16(localOffset + 28, true);
        const dataStart = localOffset + 30 + localNameLen + localExtraLen;
        const compressed = bytes.slice(dataStart, dataStart + compressedSize);
        let data;
        if (method === 0) data = compressed;
        else if (method === 8) data = await rpInflateZipBytes(compressed);
        else throw new Error(`XLSX dùng kiểu nén chưa hỗ trợ: ${method}`);
        files[name] = decoder.decode(data);
        pos = nameStart + nameLen + extraLen + commentLen;
    }
    return files;
}

function rpParseXml(text) {
    return new DOMParser().parseFromString(String(text || ''), 'application/xml');
}

function rpNormalizeXlsxPath(baseDir, target) {
    if (!target) return '';
    if (target.startsWith('/')) return target.slice(1);
    const parts = `${baseDir}/${target}`.split('/');
    const out = [];
    for (const part of parts) {
        if (!part || part === '.') continue;
        if (part === '..') out.pop();
        else out.push(part);
    }
    return out.join('/');
}

function rpResolveXlsxSheetPath(files) {
    const workbookXml = files['xl/workbook.xml'];
    const relsXml = files['xl/_rels/workbook.xml.rels'];
    if (workbookXml && relsXml) {
        const workbookDoc = rpParseXml(workbookXml);
        const sheet = workbookDoc.getElementsByTagName('sheet')[0];
        const relId = sheet?.getAttribute('r:id') || sheet?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
        const relsDoc = rpParseXml(relsXml);
        const rel = Array.from(relsDoc.getElementsByTagName('Relationship')).find(item => item.getAttribute('Id') === relId);
        const target = rel?.getAttribute('Target');
        const resolved = rpNormalizeXlsxPath('xl', target);
        if (resolved && files[resolved]) return resolved;
    }
    return Object.keys(files).find(name => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name)) || 'xl/worksheets/sheet1.xml';
}

function rpExtractXlsxSharedStrings(files) {
    const xml = files['xl/sharedStrings.xml'];
    if (!xml) return [];
    const doc = rpParseXml(xml);
    return Array.from(doc.getElementsByTagName('si')).map(si =>
        Array.from(si.getElementsByTagName('t')).map(t => t.textContent || '').join('')
    );
}

function rpXlsxCellText(cell, sharedStrings) {
    const type = cell.getAttribute('t') || '';
    if (type === 'inlineStr') {
        return Array.from(cell.getElementsByTagName('t')).map(t => t.textContent || '').join('');
    }
    const v = cell.getElementsByTagName('v')[0];
    const raw = v ? (v.textContent || '') : '';
    if (type === 's') return sharedStrings[Number(raw)] ?? '';
    return raw;
}

async function rpParseXlsxRows(arrayBuffer) {
    const files = await rpReadZipTextFiles(arrayBuffer);
    const sheetPath = rpResolveXlsxSheetPath(files);
    const sheetXml = files[sheetPath];
    if (!sheetXml) throw new Error('Không tìm thấy sheet trong XLSX');
    const sharedStrings = rpExtractXlsxSharedStrings(files);
    const sheetDoc = rpParseXml(sheetXml);
    const rows = Array.from(sheetDoc.getElementsByTagName('row')).map(rowNode => {
        const row = [];
        Array.from(rowNode.getElementsByTagName('c')).forEach(cell => {
            row[rpXlsxColIndex(cell.getAttribute('r'))] = rpXlsxCellText(cell, sharedStrings);
        });
        return row.map(v => v ?? '');
    });
    return rows.filter(row => row.some(v => String(v || '').trim() !== ''));
}

async function rpReadBulkConfigRowsFromFile(file) {
    if (/\.xlsx$/i.test(file.name || '') || /spreadsheetml\.sheet/i.test(file.type || '')) {
        return rpParseXlsxRows(await file.arrayBuffer());
    }
    return rpParseBulkConfigRows(await file.text());
}

function rpDetectCsvDelimiter(raw) {
    const firstLine = String(raw || '').split(/\r?\n/).find(line => line.trim()) || '';
    const candidates = [',', ';', '\t'];
    return candidates
        .map(delimiter => ({ delimiter, count: firstLine.split(delimiter).length - 1 }))
        .sort((a, b) => b.count - a.count)[0]?.delimiter || ',';
}

function rpParseCsv(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    const raw = String(text || '').replace(/^\uFEFF/, '');
    const delimiter = rpDetectCsvDelimiter(raw);
    for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        const next = raw[i + 1];
        if (quoted) {
            if (ch === '"' && next === '"') {
                cell += '"';
                i++;
            } else if (ch === '"') {
                quoted = false;
            } else {
                cell += ch;
            }
        } else if (ch === '"') {
            quoted = true;
        } else if (ch === delimiter) {
            row.push(cell);
            cell = '';
        } else if (ch === '\n') {
            row.push(cell);
            rows.push(row);
            row = [];
            cell = '';
        } else if (ch !== '\r') {
            cell += ch;
        }
    }
    row.push(cell);
    rows.push(row);
    return rows.filter(r => r.some(v => String(v || '').trim() !== ''));
}

function rpParseBulkConfigRows(text) {
    const raw = String(text || '').replace(/^\uFEFF/, '');
    if (/<table[\s>]/i.test(raw) || /<html[\s>]/i.test(raw)) {
        const doc = new DOMParser().parseFromString(raw, 'text/html');
        const table = doc.querySelector('table');
        if (table) {
            return Array.from(table.querySelectorAll('tr'))
                .map(tr => Array.from(tr.children)
                    .filter(cell => /^(td|th)$/i.test(cell.tagName))
                    .map(cell => String(cell.textContent || '').trim()))
                .filter(row => row.some(v => v !== ''));
        }
    }
    return rpParseCsv(raw);
}

function rpCleanImportedCell(value) {
    let text = String(value ?? '').replace(/\u00a0/g, ' ').trim();
    const formulaText = text.match(/^=\s*"([\s\S]*)"$/);
    if (formulaText) text = formulaText[1].replace(/""/g, '"').trim();
    if (text.startsWith("'")) text = text.slice(1).trim();
    return text;
}

function captureRpBulkConfigTableInputs() {
    document.querySelectorAll('#rp-bulk-config-tbody .rp-bulk-config-input').forEach(input => {
        setRpBulkConfigValue(input.dataset.aadvid, input.dataset.field, input.value);
    });
}

function exportRpBulkConfigXlsx() {
    captureRpBulkConfigTableInputs();
    saveRpConfig();
    const keys = getRpShopKeys();
    if (!keys.length) {
        showToast('⚠️ Chưa có shop để xuất file');
        return;
    }
    const header = RP_BULK_CONFIG_COLUMNS.map(col => col.label);
    const rows = keys.map(aadvid => {
        const shop = shops[aadvid] || {};
        const cfg = rpConfig[aadvid] || {};
        return RP_BULK_CONFIG_COLUMNS.map(col => {
            if (col.key === 'aadvid') return aadvid;
            if (col.key === 'oec_seller_id') return shop.oec_seller_id || '';
            if (col.key === 'seller_id') return shop.seller_id || '';
            if (col.key === 'shop') return getRpShopDisplayName(aadvid);
            return rpExportBulkConfigValue(col.key, cfg);
        });
    });
    const blob = rpBuildBulkConfigXlsxBlob([header, ...rows]);
    const url = URL.createObjectURL(blob);
    const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' })).toLocaleDateString('en-CA');
    const a = document.createElement('a');
    a.href = url;
    a.download = `stonk-report-id-template-${today}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`✅ Đã xuất file XLSX cho ${keys.length} shop`);
}

async function importRpBulkConfigFile(e) {
    const fileInput = e.target;
    const file = fileInput?.files?.[0];
    if (!file) return;
    try {
        const rows = await rpReadBulkConfigRowsFromFile(file);
        if (rows.length < 2) {
            showToast('⚠️ File Excel chưa có dữ liệu');
            return;
        }
        const header = rows[0].map(h => rpCleanImportedCell(h).toLowerCase());
        const colIndex = (labels) => labels.map(l => header.indexOf(l)).find(i => i >= 0);
        const idx = {
            oec_seller_id: colIndex(['oec_seller_id', 'oic_seller_id']),
            seller_id: colIndex(['seller_id']),
            aadvid: colIndex(['aadvid_ref', 'aadvid', 'shop_id']),
            shop: colIndex(['shop', 'shop_name']),
            tgToken: colIndex(['bot_token', 'tg_token', 'telegram_token']),
            tgChatId: colIndex(['tele_id_1', 'tg_chat_id', 'telegram_id_1']),
            tgChatId2: colIndex(['tele_id_2', 'tg_chat_id_2', 'telegram_id_2']),
            tgThreadId: colIndex(['topic_id', 'thread_id', 'tg_thread_id']),
            groupId: colIndex(['zalo_group_id', 'group_id']),
            zaloUserId: colIndex(['zalo_user_id', 'user_id']),
            sheetsUrl: colIndex(['sheet_url', 'sheets_url', 'apps_script_url']),
            targetRevenue: colIndex(['target_revenue', 'doanh_thu_muc_tieu', 'doanh thu mt', 'doanh_thu_mt']),
            targetAdsPct: colIndex(['target_ads_pct', 'ads_muc_tieu', 'ads mt %', 'ads_pct'])
        };
        if (idx.oec_seller_id < 0 && idx.seller_id < 0 && idx.aadvid < 0 && idx.shop < 0) {
            showToast('⚠️ File thiếu cột oec_seller_id / seller_id / aadvid_ref');
            return;
        }
        const shopNameToKey = new Map();
        const aadvidToKey = new Map();
        const oecSellerToKey = new Map();
        const sellerToKey = new Map();
        getRpShopKeys().forEach(key => {
            const shop = shops[key] || {};
            shopNameToKey.set(getRpShopDisplayName(key).trim().toLowerCase(), key);
            aadvidToKey.set(String(key || '').trim(), key);
            if (shop.aadvid) aadvidToKey.set(String(shop.aadvid).trim(), key);
            if (shop.oec_seller_id) oecSellerToKey.set(String(shop.oec_seller_id).trim(), key);
            if (shop.seller_id) sellerToKey.set(String(shop.seller_id).trim(), key);
        });
        let imported = 0;
        let updated = 0;
        rows.slice(1).forEach(row => {
            const rawOecSellerId = idx.oec_seller_id >= 0 ? rpCleanImportedCell(row[idx.oec_seller_id]) : '';
            const rawSellerId = idx.seller_id >= 0 ? rpCleanImportedCell(row[idx.seller_id]) : '';
            const rawAadvid = idx.aadvid >= 0 ? rpCleanImportedCell(row[idx.aadvid]) : '';
            const rawShop = idx.shop >= 0 ? rpCleanImportedCell(row[idx.shop]).toLowerCase() : '';
            const aadvid = oecSellerToKey.get(rawOecSellerId) || sellerToKey.get(rawSellerId) || aadvidToKey.get(rawAadvid) || shopNameToKey.get(rawShop);
            if (!aadvid) return;
            ['tgToken', 'tgChatId', 'tgChatId2', 'tgThreadId', 'groupId', 'zaloUserId', 'sheetsUrl', 'targetRevenue', 'targetAdsPct'].forEach(field => {
                const i = idx[field];
                const value = i >= 0 ? rpCleanImportedCell(row[i]) : '';
                if (field === 'targetRevenue' || field === 'targetAdsPct') {
                    if (i >= 0) {
                        setRpBulkConfigValue(aadvid, field, value);
                        updated++;
                    }
                } else if (value) {
                    setRpBulkConfigValue(aadvid, field, value);
                    updated++;
                }
            });
            imported++;
        });
        saveRpConfig();
        renderRpBulkConfigTable({ captureCards: false });
        renderReportShopList({ captureInputs: false });
        showToast(imported ? `✅ Đã nhập ${updated} ô cấu hình cho ${imported} shop` : '⚠️ Không khớp shop nào trong file');
    } catch (err) {
        console.error('[Stonk RP] Import bulk config file error:', err);
        showToast(`❌ Lỗi đọc file Excel: ${err.message}`);
    } finally {
        if (fileInput) fileInput.value = '';
    }
}
function buildShopPayload(aadvid) {
    const s = shops[aadvid] || {};
    const adsCurrency = String(s.adsCurrency || s.adCurrency || s.currency || '').trim().toUpperCase();
    const adsDateLagDays = s.adsDateLagDays !== undefined && s.adsDateLagDays !== null && String(s.adsDateLagDays).trim() !== ''
        ? Math.max(0, Math.min(7, Number(s.adsDateLagDays) || 0))
        : (adsCurrency === 'USD' ? 1 : 0);
    return {
        name: s.name,
        aadvid: s.aadvid,
        oec_seller_id: s.oec_seller_id,
        seller_id: s.seller_id,
        bc_id: s.bc_id,
        cookies: s.cookies,
        adsCurrency,
        adsTimezone: s.adsTimezone || s.adTimezone || (adsCurrency === 'USD' ? 'UTC-05:00' : 'UTC+07:00'),
        adsDateLagDays,
        ads_accounts: s.ads_accounts || [],
        local_key: aadvid,
        canonical_shop_id: s.canonical_shop_id || '',
        source_username: s.source_username || '',
        source_shop_key: s.source_shop_key || '',
        cookieFingerprint: s.cookieFingerprint || '',
        cookieUpdatedAt: s.cookieUpdatedAt || ''
    };
}

// ===== MULTI-ACCOUNT ADS MERGE =====
// Gọi SAU KHI fetch TK chính xong (status ok).
// Fetch thêm Ads (hôm nay, hôm qua, 7 ngày, tháng) cho từng TK phụ rồi cộng tổng.
// Data Shop (revenue, orders) KHÔNG thay đổi vì đó là data của cả shop.
async function _mergeExtraAdsAccounts(aadvid, mainResult) {
    const shop = shops[aadvid] || {};
    const mainAadvid = String(shop.aadvid || aadvid || '');
    const extraAccounts = (shop.ads_accounts || [])
        .filter(a => a.aadvid && String(a.aadvid) !== mainAadvid && a.enabled !== false);

    if (extraAccounts.length === 0) return mainResult; // Không có TK phụ → trả nguyên

    console.log(`[Stonk RP] "${shop.name}" có ${extraAccounts.length} TK phụ, fetch Ads tuần tự...`);

    const merged = { ...mainResult };

    // Helper: cộng 1 period ads (cost, gmv, orders) từ src vào merged
    const addAds = (field, src) => {
        if (!src || !src[field]) return;
        if (!merged[field]) merged[field] = { cost: 0, gmv: 0, orders: 0, roi: 0 };
        merged[field].cost   = (merged[field].cost   || 0) + (src[field].cost   || 0);
        merged[field].gmv    = (merged[field].gmv    || 0) + (src[field].gmv    || 0);
        merged[field].orders = (merged[field].orders || 0) + (src[field].orders || 0);
    };

    // FETCH TUẦN TỰ (for...of, không song song):
    // - Background inject cookie từng shop → song song sẽ ghi đè cookie nhau
    // - Dùng fetch_shop_report (không phải fetch_multi_shop) vì nó trả đủ
    //   adsToday, adsYesterday, ads7d, adsMonth cho tất cả các period cần báo cáo
    for (const acc of extraAccounts) {
        try {
            const response = await new Promise(resolve => {
                chrome.runtime.sendMessage({
                    action: 'fetch_shop_report',
                    shop: {
                        name: shop.name,
                        aadvid: acc.aadvid,
                        oec_seller_id: shop.oec_seller_id,
                        seller_id: shop.seller_id,
                        bc_id: shop.bc_id,
                        cookies: shop.cookies,
                        adsCurrency: acc.currency || acc.currency_code || acc.currencyCode || shop.adsCurrency || '',
                        adsTimezone: acc.timezone || acc.adsTimezone || acc.adTimezone || shop.adsTimezone || '',
                        adsDateLagDays: acc.adsDateLagDays ?? acc.dateLagDays ?? shop.adsDateLagDays ?? '',
                        local_key: aadvid,
                        canonical_shop_id: shop.canonical_shop_id || '',
                        source_username: shop.source_username || '',
                        source_shop_key: shop.source_shop_key || '',
                        cookieFingerprint: shop.cookieFingerprint || '',
                        cookieUpdatedAt: shop.cookieUpdatedAt || ''
                    },
                    fetchOptions: { needDailyAds: false, needCampaigns: false, needAccountInfo: false, needShopUnifiedOrders: false }
                }, res => resolve(res));
            });

            if (!response || response.status !== 'ok') {
                console.warn(`[Stonk RP] TK phụ ${acc.aadvid} (${acc.label||''}): lỗi fetch, bỏ qua`);
                continue;
            }

            // Cộng 4 period Ads — KHÔNG đụng today/yesterday/monthly/stats7d (data shop)
            addAds('adsToday',     response);
            addAds('adsYesterday', response);
            addAds('ads7d',        response);
            addAds('adsMonth',     response);
            // Số dư/ngưỡng chỉ lấy từ TK chính; TK phụ chỉ cộng Ads metrics.
            console.log(`[Stonk RP] ✅ Cộng TK phụ "${acc.label||acc.aadvid}": hôm nay=${response.adsToday?.cost||0}, hôm qua=${response.adsYesterday?.cost||0}, tháng=${response.adsMonth?.cost||0}`);
        } catch (e) {
            console.warn(`[Stonk RP] TK phụ ${acc.aadvid}: exception, bỏ qua —`, e.message);
        }
    }

    // Tính lại ROI cho từng period sau khi cộng tổng
    ['adsToday','adsYesterday','ads7d','adsMonth'].forEach(field => {
        if (merged[field] && merged[field].cost > 0) {
            merged[field].roi = parseFloat((merged[field].gmv / merged[field].cost).toFixed(2));
        }
    });

    merged._multiAccount = true; // Debug flag
    return merged;
}

// Lấy ads data theo period được chọn
function getAdsByPeriod(aadvid) {
    const d = rpData[aadvid] || {};
    const p = rpPeriod[aadvid] || 'yd';
    let adsData = {};
    if (p === 'yd')    adsData = d.adsYesterday || {};
    if (p === '7d')    adsData = d.ads7d        || {};
    if (p === 'month') adsData = d.adsMonth     || {};
    return adsData;
}

function buildRpShopCard(aadvid) {
    const shop = shops[aadvid] || {};
    const cfg  = rpConfig[aadvid] || {};
    const d    = rpData[aadvid]   || {};
    const isLoaded  = d.status === 'ok';
    const isLoading = d.status === 'loading';
    const displayName = shop.shopRealName || shop.name || aadvid;
    const safeDisplayName = escapeRpHtml(displayName);
    const safeShopName = escapeRpHtml(shop.name || aadvid);
    const safeAvatar = rpSafeImageUrl(shop.shopAvatar);
    const avatarHtml = safeAvatar
        ? `<img src="${safeAvatar}" class="v20-avatar" style="width:30px;height:30px;border-radius:8px">`
        : `<div class="v20-shop-icon" style="width:30px;height:30px;border-radius:8px;font-size:14px"><i class="fa-solid fa-shop"></i></div>`;

    const p = rpPeriod[aadvid] || 'yd'; // giữ cho scheduler biết

    // ADS data — cả 4 periods (today, yesterday, 7d, month)
    const adsTd    = d.adsToday     || {};
    const adsYd    = d.adsYesterday || {};
    const ads7     = d.ads7d        || {};
    const adsMo    = d.adsMonth     || {};

    // SHOP data — hôm nay + hôm qua + 7 ngày + tháng này
    const tod    = d.today     || {};
    const yd     = d.yesterday || {};
    const w7shop = d.stats7d   || {};
    const todRev = tod.revenue || 0;
    const todOrd = tod.orders  || 0;
    const ydRev  = yd.revenue  || 0;
    const ydOrd  = yd.orders   || 0;
    const w7Rev  = w7shop.revenue || 0;
    const w7Ord  = w7shop.orders  || 0;

    // Monthly
    const target   = rpReadMoney(rpConfigTargetRevenue(cfg));
    const moRev    = (d.monthly || {}).revenue || 0;
    const moOrd    = (d.monthly || {}).orders  || 0;
    const progress = target > 0 ? (moRev / target * 100).toFixed(1) : null;

    // ROI tổng = DT cửa hàng / Chi phí Ads
    const roiTodShop = adsTd.cost > 0 ? (todRev / adsTd.cost) : 0;
    const roiYdShop  = adsYd.cost > 0 ? (ydRev  / adsYd.cost) : 0;
    const roiW7Shop  = ads7.cost  > 0 ? (w7Rev  / ads7.cost)  : 0;
    const roiMoShop  = adsMo.cost > 0 ? (moRev  / adsMo.cost) : 0;
    const roiColor   = (roi) => roi >= 5 ? '#22c55e' : roi >= 3 ? '#a3e635' : roi >= 2 ? '#facc15' : '#f97316';

    // Balance
    const balance   = d.balance   || 0;
    const credit    = d.credit    || 0;
    const threshold = d.threshold || 0;
    const thSpent   = d.thresholdSpent || 0;
    const hasAccountFlags = ('_balanceLoaded' in d) || ('_billingLoaded' in d) || ('_dueDateLoaded' in d) || ('_accountInfoLoaded' in d);
    const balanceKnown = hasAccountFlags ? !!d._balanceLoaded : (d.balance != null || d.credit != null);
    const thresholdKnown = hasAccountFlags ? (!!d._dueDateLoaded || threshold > 0) : (threshold > 0 || d.billingType === 2);
    const isPrepay = !((d.billingType === 2) || (d.threshold > 0));
    const isPostpay = !isPrepay;
    const thresholdUsedPct = threshold > 0 ? Math.max(0, Math.round((thSpent / threshold) * 100)) : 0;
    const cashTotal = Math.max(0, balance + credit);
    const blinkCls  = isPostpay && threshold > 0 && thresholdUsedPct >= 80 ? 'blink-red' : '';

    // Status
    let statusColor = '#64748b', statusBg = 'rgba(100,116,139,0.15)', statusText = 'CHƯA TẢI';
    if (d.status === 'processing') { 
        statusColor = '#a855f7'; statusBg = 'rgba(168,85,247,0.15)'; statusText = 'ĐANG GỬI'; 
    } else if (d.status === 'loading') { 
        statusColor = '#fbbf24'; statusBg = 'rgba(251,191,36,0.15)'; 
        statusText = `⏳ ${d.secondsLeft || 20}s`; 
    } else if (d.status === 'ok') { 
        statusColor = '#22c55e'; statusBg = 'rgba(34,197,94,0.15)'; 
        statusText = new Date(d.fetchedAt).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit',hour12:false}); 
    } else if (d.status === 'paused') {
        // V56.5.1: Tab TikTok đang mở → tạm dừng fetch để tránh xung đột cookie
        statusColor = '#f97316'; statusBg = 'rgba(249,115,22,0.15)'; statusText = '⏸ TẠM DỪNG';
    } else if (d.status === 'error') { 
        statusColor = '#ef4444'; statusBg = 'rgba(239,68,68,0.15)'; statusText = 'LỖI'; 
    }

    const vnNow = new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Ho_Chi_Minh'}));
    const todayKey = vnNow.toLocaleDateString('en-CA');
    const autoSentToday = rpSentToday[aadvid] === todayKey;

    // Balance cell
    let balHtml = '';
    if (!isLoaded) balHtml = '<span class="v20-val blue" style="font-size:20px">—</span>';
    else if (isPostpay && thresholdKnown && threshold > 0) {
        balHtml = `<div class="v20-th-compact">
            <span class="th-spent">${thresholdUsedPct}%</span>
            <div class="th-sep"></div>
            <span class="th-limit">${balanceKnown ? fmtM(cashTotal) + 'đ' : '—'}</span>
            <span style="font-size:10px;color:${thresholdUsedPct>=80?'#ef4444':'#94a3b8'}">ngưỡng/số dư</span>
        </div>`;
    } else if (isPostpay && !thresholdKnown) {
        balHtml = `<span class="v20-val blue" style="font-size:12px">Chưa tải ngưỡng</span>`;
    } else if (!balanceKnown) {
        balHtml = `<span class="v20-val blue" style="font-size:12px">Chưa tải số dư</span>`;
    } else {
        balHtml = `<span class="v20-val blue" style="font-size:14px">${fmtM(balance+credit)}đ</span>`;
    }

    // Helper: render 1 cột ADS (chi phí, dt ads, roi)
    const adsCol = (label, labelColor, borderColor, bgColor, ads) => {
        const cost = ads.cost || 0;
        const gmv  = ads.gmv  || 0;
        const roi  = parseFloat(ads.roi || 0);
        return `<div class="rp-period-card" style="background:${bgColor};border:1px solid ${borderColor};border-radius:8px;padding:7px 8px">
          <div style="font-size:9px;color:${labelColor};font-weight:700;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.3px">${label}</div>
          <div style="margin-bottom:3px">
            <div style="font-size:8px;color:var(--text-dim)">💸 Chi phí Ads</div>
            <div class="rp-metric-value rp-money" title="${isLoaded?fmtDots(cost)+'đ':''}" style="color:#f97316">${isLoaded?fmtDots(cost)+'đ':isLoading?'…':'—'}</div>
          </div>
          <div style="margin-bottom:3px">
            <div style="font-size:8px;color:var(--text-dim)">💰 DT qua Ads</div>
            <div class="rp-metric-value rp-money" title="${isLoaded?fmtDots(gmv)+'đ':''}" style="color:#22c55e">${isLoaded?fmtDots(gmv)+'đ':isLoading?'…':'—'}</div>
          </div>
          <div>
            <div style="font-size:8px;color:var(--text-dim)">📈 ROI Ads</div>
            <div class="rp-metric-value rp-roi" style="color:${roiColor(roi)}">${isLoaded?roi.toFixed(2):isLoading?'…':'—'}</div>
          </div>
        </div>`;
    };

    // Helper: render 1 cột SHOP (Dùng cho phần Cửa hàng tổng khi click Xem Thêm)
    const shopCol = (label, labelColor, borderColor, bgColor, rev, ord, roiShop) => {
        return `<div class="rp-period-card" style="background:${bgColor};border:1px solid ${borderColor};border-radius:8px;padding:6px 8px">
          <div style="font-size:9px;color:${labelColor};font-weight:700;margin-bottom:4px;text-transform:uppercase">${label}</div>
          <div style="margin-bottom:2px">
            <div style="font-size:8px;color:var(--text-dim)">💰 GMV</div>
            <div class="rp-metric-value rp-money" title="${isLoaded?fmtDots(rev)+'đ':''}" style="color:#e2e8f0">${isLoaded?fmtDots(rev)+'đ':isLoading?'…':'—'}</div>
          </div>
          <div style="margin-bottom:2px">
            <div style="font-size:8px;color:var(--text-dim)">📦 Đơn</div>
            <div class="rp-metric-value rp-money" title="${isLoaded?fmtDots(ord):''}" style="color:#facc15">${isLoaded?fmtDots(ord):isLoading?'…':'—'}</div>
          </div>
          <div>
            <div style="font-size:8px;color:var(--text-dim)">📈 ROI</div>
            <div class="rp-metric-value rp-money" style="color:${roiColor(roiShop)}">${isLoaded?roiShop.toFixed(2):isLoading?'…':'—'}</div>
          </div>
        </div>`;
    };

    const card = document.createElement('div');
    card.className = 'shop-card';
    card.id        = 'rp-card-' + aadvid;
    card.dataset.shopName = displayName.toLowerCase();
    card.innerHTML = `
      <!-- HEADER -->
      <div class="v20-card-header">
        <div style="display:flex;align-items:center;gap:8px;min-width:0">
          ${avatarHtml}
          <div style="min-width:0">
            <div class="v20-shop-name" title="${safeDisplayName}">${safeDisplayName}</div>
            <div class="v20-ads-acc-name" title="${safeShopName}">${safeShopName}</div>
          </div>
        </div>
        <div class="v20-header-right">
          <div class="v20-shop-status" style="color:${statusColor};background:${statusBg}">${statusText}</div>
          <div style="display:flex;gap:5px;align-items:center;margin-top:2px">
            ${cfg.autoSend ? `<span style="font-size:9px;color:var(--accent);font-weight:700">⏰ ${cfg.sendTime||DEFAULT_REPORT_SEND_TIME} ${autoSentToday?'✅':''}</span>` : ''}
            <i class="fa-solid fa-rotate" style="cursor:pointer;color:var(--text-dim);font-size:12px" id="rp-sync-${aadvid}"></i>
          </div>
        </div>
      </div>

      ${d.status === 'paused' ? `
      <!-- V56.5.1: PAUSED BANNER — Tab TikTok đang mở -->
      <div style="padding:6px 10px;background:rgba(249,115,22,0.12);border-top:1px solid rgba(249,115,22,0.3);display:flex;align-items:center;gap:6px">
        <span style="font-size:13px">⏸</span>
        <span style="font-size:10px;color:#f97316;font-weight:600;line-height:1.4">${d._pausedMsg || 'Tab TikTok đang mở — Đóng tab TikTok rồi thử lại.'}</span>
      </div>` : ''}

      <!-- ACTIONS ONLY -->
      <div class="v20-ads-stripe" style="padding:6px 10px;background:none;border:none;border-top:1px solid rgba(255,255,255,0.05)">
        <div style="display:flex;justify-content:space-between;align-items:center;width:100%">
          <div style="display:flex;gap:6px;align-items:center">
            <span class="v20-badge mini ${isPostpay?'badge-postpaid':'badge-prepaid'}">${isPostpay?'Trả sau':'Trả trước'}</span>
            <span style="font-size:10px;color:#94a3b8">${isPostpay ? 'Ngưỡng/Dư' : 'Dư'}: <b style="color:#60a5fa">${isPostpay && threshold > 0 ? `${thresholdUsedPct}% / ${balanceKnown ? fmtDots(cashTotal) + 'đ' : '—'}` : `${fmtDots(cashTotal)}đ`}</b></span>
          </div>
          <div style="display:flex;gap:5px">
            <button class="btn btn-sm btn-secondary rp-btn-fetch" data-aadvid="${aadvid}" style="padding:3px 8px;font-size:10px;font-weight:700">⬇️ Tải</button>
            <button class="btn btn-sm btn-ghost rp-btn-preview" data-aadvid="${aadvid}" ${!isLoaded?'disabled':''} style="padding:3px 8px;font-size:10px;font-weight:700">👁️ Xem</button>
            <button class="btn btn-sm btn-ghost rp-btn-toggle-channels" data-aadvid="${aadvid}" style="padding:3px 8px;font-size:10px;font-weight:700">⚙ Kênh gửi</button>
          </div>
        </div>
      </div>

      <!-- DETAILED SECTIONS -->
      <div id="rp-details-${aadvid}">
        <!-- SECTION: ADS — 3 cột (QUẢNG CÁO) -->
        <div style="padding:7px 10px 3px; border-top: 1px solid rgba(255,255,255,0.05)">
          <div style="font-size:9px;font-weight:800;letter-spacing:.6px;color:#f97316;margin-bottom:5px;display:flex;align-items:center;gap:5px">
            <span style="width:3px;height:11px;background:#f97316;border-radius:2px;display:inline-block"></span>
            📣 QUẢNG CÁO
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:5px">
            ${adsCol('📅 Hôm nay',   '#22c55e', 'rgba(34,197,94,0.25)',    'rgba(34,197,94,0.05)',    adsTd)}
            ${adsCol('📅 Hôm qua',   '#94a3b8', 'rgba(100,116,139,0.25)', 'rgba(100,116,139,0.08)', adsYd)}
            ${adsCol('🔹 7 Ngày',    '#60a5fa', 'rgba(96,165,250,0.25)',   'rgba(96,165,250,0.05)',   ads7)}
            ${adsCol('🗓️ Tháng này','#c084fc', 'rgba(192,132,252,0.25)', 'rgba(192,132,252,0.05)', adsMo)}
          </div>
        </div>

        <!-- SECTION: CỬA HÀNG TỔNG -->
        <div id="rp-shop-stats-${aadvid}" style="padding:3px 10px 6px; display: grid">
          <div style="font-size:9px;font-weight:800;letter-spacing:.6px;color:#22c55e;margin-bottom:5px;display:flex;align-items:center;gap:5px">
            <span style="width:3px;height:11px;background:#22c55e;border-radius:2px;display:inline-block"></span>
            🏪 CỬA HÀNG TỔNG
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:5px">
            ${shopCol('📅 Hôm nay',   '#22c55e', 'rgba(34,197,94,0.25)',    'rgba(34,197,94,0.05)',    todRev, todOrd, roiTodShop)}
            ${shopCol('📅 Hôm qua',   '#94a3b8', 'rgba(100,116,139,0.25)', 'rgba(100,116,139,0.08)', ydRev,  ydOrd,  roiYdShop)}
            ${shopCol('🔹 7 Ngày',    '#60a5fa', 'rgba(96,165,250,0.25)',   'rgba(96,165,250,0.06)',   w7Rev,  w7Ord,  roiW7Shop)}
            ${shopCol('🗓️ Tháng này','#c084fc', 'rgba(192,132,252,0.25)', 'rgba(192,132,252,0.05)', moRev,  moOrd,  roiMoShop)}
          </div>
        </div>

        <!-- FOOTER: Config (Zalo/Tele/Sheets) -->
        <div class="v20-footer rp-channel-settings" data-aadvid="${aadvid}" hidden style="flex-direction:column;gap:7px;padding:8px 10px; border-top: 1px solid rgba(255,255,255,0.05)">
        <div class="rp-channel-drawer-head">
          <div>
            <div class="rp-channel-drawer-title">⚙ Kênh gửi</div>
	            <div class="rp-channel-drawer-sub">${safeDisplayName}</div>
          </div>
	          <div style="display:flex;align-items:center;gap:8px">
	            <button class="v20-action-btn rp-btn-load" data-aadvid="${aadvid}" title="Tải dữ liệu mới ngay" style="background:linear-gradient(135deg,#7C3AED,#8B5CF6);color:white;font-size:9px;padding:5px 10px;border-radius:6px;border:none;cursor:pointer;font-weight:700;" ${isLoading?'disabled':''}>${isLoading?'⏳...':'🔄 Tải'}</button>
	            <button class="v20-action-btn rp-btn-stop-reset" data-aadvid="${aadvid}" title="Dừng task và reset trạng thái loading, không xóa shop/cấu hình" style="background:#7f1d1d;color:#fecaca;font-size:9px;padding:5px 9px;border:1px solid #ef4444;border-radius:6px;cursor:pointer;font-weight:800"><i class="fa-solid fa-stop"></i> RESET</button>
	            <button class="btn-rp-save" data-aadvid="${aadvid}"><i class="fa-solid fa-floppy-disk"></i> LƯU CẤU HÌNH</button>
            <button class="btn btn-sm btn-ghost rp-channel-drawer-close" data-aadvid="${aadvid}" type="button">✕</button>
          </div>
        </div>
        <!-- ROW 2a: Zalo IDs cạnh nhau -->
        <div class="rp-channel-group rp-channel-zalo-ids" style="display:flex;gap:7px;width:100%;margin-bottom:5px;order:2">
          <div style="flex:1;min-width:130px">
            <div style="font-size:10px;color:var(--text-dim);font-weight:700;margin-bottom:4px;text-transform:uppercase;display:flex;align-items:center;gap:6px">
              <input type="checkbox" class="rp-zalo-group-on" data-aadvid="${aadvid}" ${cfg.zaloGroupOn !== false ? 'checked' : ''} style="width:12px;height:12px;cursor:pointer;accent-color:#a855f7" />
              🔷 Zalo Nhóm
            </div>
	            <input type="text" class="rp-input rp-group-id" data-rp-sensitive="1" placeholder="ID nhóm Zalo..." value="${escapeRpHtml(cfg.groupId||'')}" data-aadvid="${aadvid}" style="width:100%;opacity:${cfg.zaloGroupOn === false ? '0.4' : '1'}" />
            <div style="font-size:9px;color:var(--text-dim);margin-top:2px">${escapeRpHtml(maskStr(cfg.groupId, 6))}</div>
          </div>
          <div style="flex:1;min-width:130px">
            <div style="font-size:10px;color:#60a5fa;font-weight:700;margin-bottom:4px;text-transform:uppercase;display:flex;align-items:center;gap:6px">
              <input type="checkbox" class="rp-zalo-user-on" data-aadvid="${aadvid}" ${cfg.zaloUserOn !== false ? 'checked' : ''} style="width:12px;height:12px;cursor:pointer;accent-color:#60a5fa" />
              👤 Zalo Cá Nhân
            </div>
	            <input type="text" class="rp-input rp-zalo-user-id" data-rp-sensitive="1" placeholder="ID cá nhân Zalo..." value="${escapeRpHtml(cfg.zaloUserId||'')}" data-aadvid="${aadvid}" style="width:100%;opacity:${cfg.zaloUserOn === false ? '0.4' : '1'}" />
            <div style="font-size:9px;color:var(--text-dim);margin-top:2px">${escapeRpHtml(maskStr(cfg.zaloUserId, 6))}</div>
          </div>
	        </div>

	        <!-- ROW 2a.1: Auto Zalo Schedule -->
	        <div class="rp-channel-group rp-channel-zalo-auto rp-group-end" style="width:100%;padding:5px 0;border-top:1px solid rgba(168,85,247,0.15);border-bottom:1px solid rgba(168,85,247,0.08);margin-bottom:3px;order:3">
	          <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;margin-bottom:3px">
	            <div style="font-size:9px;color:#a855f7;font-weight:700;text-transform:uppercase;white-space:nowrap">⏰ Auto Zalo <span class="rp-countdown" data-aadvid="${aadvid}" data-type="zalo" style="font-size:9px;color:#a855f7;margin-left:4px;font-weight:bold"></span></div>
	            <label class="rp-toggle-wrap" title="Bật/tắt tự động gửi Zalo">
	              <input type="checkbox" class="rp-auto-toggle" data-aadvid="${aadvid}" ${cfg.autoSend?'checked':''} />
	              <span class="rp-toggle" style="background:${cfg.autoSend?'#a855f7':''};">AUTO ZALO</span>
	            </label>
	            <div style="display:flex;gap:2px;flex-wrap:wrap">
	              <button class="rp-day-pill all" data-field="sendDays" data-aadvid="${aadvid}" style="padding:2px 6px;font-size:9px;border-radius:4px;border:1px solid #475569;background:#1e293b;color:#94a3b8;cursor:pointer">ALL</button>
	              ${['T2','T3','T4','T5','T6','T7','CN'].map((d,i)=>{const v=['1','2','3','4','5','6','0'][i];const on=(cfg.sendDays||['1','2','3','4','5','6','0']).includes(v);return `<button class="rp-day-pill" data-field="sendDays" data-val="${v}" data-aadvid="${aadvid}" style="padding:2px 6px;font-size:9px;border-radius:4px;border:1px solid ${on?'#a855f7':'#475569'};background:${on?'#a855f7':'#1e293b'};color:${on?'#fff':'#94a3b8'};cursor:pointer">${d}</button>`;}).join('')}
	            </div>
	          </div>
	          <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">
		            <input type="time" class="rp-input rp-send-time" value="${escapeRpHtml(cfg.sendTime||DEFAULT_REPORT_SEND_TIME)}" data-aadvid="${aadvid}" lang="en-GB" step="60" style="width:96px" />
		            <input type="text" class="rp-input rp-send-extra" placeholder="Lặp lại: 12:00, 18:00..." value="${escapeRpHtml(cfg.sendExtra||'')}" data-aadvid="${aadvid}" style="flex:1;min-width:120px;font-size:10px" />
                <button class="v20-action-btn rp-channel-send-btn rp-btn-zalo-now" data-aadvid="${aadvid}" title="Gửi Zalo ngay" ${!isLoaded?'disabled':''} style="white-space:nowrap">Gửi</button>
	          </div>
            <div class="rp-log-area rp-log-area-inline">
              <div class="rp-log-item">
                <span class="rp-log-label">Zalo:</span>
                <span class="rp-log-status ${rpSafeLogPart(rpLogs[aadvid]?.zalo?.status, 'idle')}"><span class="rp-status-dot ${rpSafeLogPart(rpLogs[aadvid]?.zalo?.status, 'idle')}"></span> ${rpSafeLogPart(rpLogs[aadvid]?.zalo?.ts, '--:--')} ${rpSafeLogPart(rpLogs[aadvid]?.zalo?.msg, 'Chưa chạy')}</span>
              </div>
            </div>
	        </div>

        <!-- ROW 2b: Target Tháng + Buttons -->
        <div class="rp-channel-group rp-channel-target rp-group-end" style="display:flex;gap:7px;align-items:flex-end;width:100%;margin-bottom:3px;order:1">
          <div style="flex:1;min-width:210px;display:grid;grid-template-columns:minmax(0,1fr) 105px;gap:6px">
            <div>
              <div style="font-size:9px;color:var(--text-dim);font-weight:700;margin-bottom:3px;text-transform:uppercase">🎯 Target doanh thu tháng</div>
              <input type="text" class="rp-input rp-target-rev" placeholder="Để trống nếu chưa đặt" value="${rpTargetRevenueInputValue(cfg)}" data-aadvid="${aadvid}" style="width:100%" />
            </div>
            <div>
              <div style="font-size:9px;color:var(--text-dim);font-weight:700;margin-bottom:3px;text-transform:uppercase">💸 Ads mục tiêu %</div>
              <input type="text" class="rp-input rp-target-ads-pct" placeholder="Để trống" value="${escapeRpHtml(rpConfigTargetAdsPct(cfg))}" data-aadvid="${aadvid}" style="width:100%" />
            </div>
          </div>
        </div>

        <!-- ROW 3: Telegram Config (Moved Up) -->
        <div class="rp-channel-group rp-channel-tele-config" style="display:flex;gap:7px;align-items:end;width:100%;flex-wrap:nowrap;padding-top:6px;border-top:1px solid rgba(96,165,250,0.15);order:4">
	          <div style="font-size:9px;color:#60a5fa;font-weight:700;text-transform:uppercase;white-space:nowrap;align-self:center">📨 Telegram</div>
          <div style="flex:1.4;min-width:130px">
            <div style="font-size:9px;color:var(--text-dim);font-weight:700;margin-bottom:3px;text-transform:uppercase;display:flex;align-items:center;gap:5px">📨 Bot Token <button class="rp-tg-eye" data-field="token" data-aadvid="${aadvid}" style="background:none;border:none;cursor:pointer;color:#64748b;font-size:11px;padding:0">👁</button></div>
	            <input type="text" class="rp-input rp-tg-token" data-rp-sensitive="1" placeholder="Bot Token..." value="${escapeRpHtml(cfg.tgToken || DEFAULT_TG_TOKEN)}" data-aadvid="${aadvid}" style="width:100%;font-size:10px" />
          </div>
          <div style="flex:3;min-width:260px;display:grid;grid-template-columns:1fr .8fr 1fr;gap:6px">
            <div>
              <div style="font-size:9px;color:var(--text-dim);font-weight:700;margin-bottom:4px;text-transform:uppercase"><input type="checkbox" class="rp-tg-on1" data-aadvid="${aadvid}" ${cfg.tgOn1 !== false ? 'checked' : ''} /> ID 1</div>
	              <input type="text" class="rp-input rp-tg-chatid" data-rp-sensitive="1" placeholder="ID 1..." value="${escapeRpHtml(cfg.tgChatId || DEFAULT_TG_CHAT_ID)}" data-aadvid="${aadvid}" style="width:100%" />
            </div>
            <div>
              <div style="font-size:9px;color:var(--text-dim);font-weight:700;margin-bottom:4px;text-transform:uppercase">Topic ID</div>
	              <input type="text" class="rp-input rp-tg-threadid" data-rp-sensitive="1" placeholder="Topic..." value="${escapeRpHtml(cfg.tgThreadId || '')}" data-aadvid="${aadvid}" style="width:100%" />
            </div>
            <div>
              <div style="font-size:9px;color:var(--text-dim);font-weight:700;margin-bottom:4px;text-transform:uppercase"><input type="checkbox" class="rp-tg-on2" data-aadvid="${aadvid}" ${cfg.tgOn2 !== false ? 'checked' : ''} /> ID 2</div>
	              <input type="text" class="rp-input rp-tg-chatid2" data-rp-sensitive="1" placeholder="ID 2..." value="${escapeRpHtml(cfg.tgChatId2 || '')}" data-aadvid="${aadvid}" style="width:100%" />
            </div>
          </div>
          <div style="display:flex;gap:4px;margin-top:10px">
            <button class="v20-action-btn rp-btn-tg-topic" data-aadvid="${aadvid}" title="Lấy Topic ID từ Telegram updates. Hãy gửi /id trong topic rồi bấm nút này.">🧭</button>
            <button class="v20-action-btn rp-btn-tg-preview" data-aadvid="${aadvid}" title="Preview Telegram" ${!isLoaded?'disabled':''}>👁️</button>
            <button class="v20-action-btn rp-channel-send-btn rp-btn-tg-send" data-aadvid="${aadvid}" title="Gửi Telegram ngay" ${!isLoaded?'disabled':''}>Gửi</button>
          </div>
        </div>
        <!-- ROW 3b: Auto Telegram Schedule -->
        <div class="rp-channel-group rp-channel-tele-auto rp-group-end" style="width:100%;padding-bottom:4px;order:5">
          <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;margin-bottom:3px">
            <div style="font-size:9px;color:#60a5fa;font-weight:700;text-transform:uppercase;white-space:nowrap">⏰ Auto Tele <span class="rp-countdown" data-aadvid="${aadvid}" data-type="tg" style="font-size:9px;color:#60a5fa;margin-left:4px;font-weight:bold"></span></div>
            <label class="rp-toggle-wrap" title="Bật/tắt tự động gửi Telegram">
              <input type="checkbox" class="rp-auto-tg-toggle" data-aadvid="${aadvid}" ${cfg.autoTelegram?'checked':''} />
              <span class="rp-toggle" style="background:${cfg.autoTelegram?'#3b82f6':''};">AUTO TG</span>
            </label>
            <div style="display:flex;gap:2px;flex-wrap:wrap">
              <button class="rp-day-pill all" data-field="tgDays" data-aadvid="${aadvid}" style="padding:2px 6px;font-size:9px;border-radius:4px;border:1px solid #475569;background:#1e293b;color:#94a3b8;cursor:pointer">ALL</button>
              ${['T2','T3','T4','T5','T6','T7','CN'].map((d,i)=>{const v=['1','2','3','4','5','6','0'][i];const on=(cfg.tgDays||['1','2','3','4','5','6','0']).includes(v);return `<button class="rp-day-pill" data-field="tgDays" data-val="${v}" data-aadvid="${aadvid}" style="padding:2px 6px;font-size:9px;border-radius:4px;border:1px solid ${on?'#3b82f6':'#475569'};background:${on?'#3b82f6':'#1e293b'};color:${on?'#fff':'#94a3b8'};cursor:pointer">${d}</button>`;}).join('')}
            </div>
          </div>
          <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">
	            <input type="time" class="rp-input rp-tg-time" value="${escapeRpHtml(cfg.tgTime||DEFAULT_REPORT_SEND_TIME)}" data-aadvid="${aadvid}" lang="en-GB" step="60" style="width:96px" />
	            <input type="text" class="rp-input rp-tg-extra" placeholder="Lặp lại: 11:00, 15:00..." value="${escapeRpHtml(cfg.tgExtra||'')}" data-aadvid="${aadvid}" style="flex:1;min-width:120px;font-size:10px" />
          </div>
          <div class="rp-log-area rp-log-area-inline">
            <div class="rp-log-item">
              <span class="rp-log-label">Tele:</span>
              <span class="rp-log-status ${rpSafeLogPart(rpLogs[aadvid]?.tg?.status, 'idle')}"><span class="rp-status-dot ${rpSafeLogPart(rpLogs[aadvid]?.tg?.status, 'idle')}"></span> ${rpSafeLogPart(rpLogs[aadvid]?.tg?.ts, '--:--')} ${rpSafeLogPart(rpLogs[aadvid]?.tg?.msg, 'Chưa chạy')}</span>
            </div>
          </div>
        </div>

        <!-- ROW 4: Sheets URL -->
        <div class="rp-channel-group rp-channel-sheet-url" style="width:100%;padding-top:6px;border-top:1px solid rgba(34,197,94,0.15);order:6">
          <div style="font-size:9px;color:var(--text-dim);font-weight:700;margin-bottom:3px;text-transform:uppercase">📊 Google Sheets URL</div>
	          <input type="text" class="rp-input rp-sheets-url" data-rp-sensitive="1" placeholder="Apps Script URL..." value="${escapeRpHtml(cfg.sheetsUrl || DEFAULT_SHEETS_URL)}" data-aadvid="${aadvid}" style="width:100%" />
        </div>
        <div class="rp-channel-group rp-channel-sheet-auto rp-group-end" style="width:100%;padding-bottom:6px;order:7">
          <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;margin-bottom:3px">
            <div style="font-size:9px;color:#22c55e;font-weight:700;text-transform:uppercase;white-space:nowrap">⏰ Auto Sheet <span class="rp-countdown" data-aadvid="${aadvid}" data-type="sheet" style="font-size:9px;color:#22c55e;margin-left:4px;font-weight:bold"></span></div>
            <label class="rp-toggle-wrap" title="Bật/tắt tự động gửi Sheet">
              <input type="checkbox" class="rp-auto-sheets-toggle" data-aadvid="${aadvid}" ${cfg.autoSheets?'checked':''} />
              <span class="rp-toggle" style="background:${cfg.autoSheets?'#22c55e':''};">AUTO SHEET</span>
            </label>
            <div style="display:flex;gap:2px;flex-wrap:wrap">
              <button class="rp-day-pill all" data-field="sheetsDays" data-aadvid="${aadvid}" style="padding:2px 6px;font-size:9px;border-radius:4px;border:1px solid #475569;background:#1e293b;color:#94a3b8;cursor:pointer">ALL</button>
              ${['T2','T3','T4','T5','T6','T7','CN'].map((d,i)=>{const v=['1','2','3','4','5','6','0'][i];const on=(cfg.sheetsDays||['1','2','3','4','5','6','0']).includes(v);return `<button class="rp-day-pill" data-field="sheetsDays" data-val="${v}" data-aadvid="${aadvid}" style="padding:2px 6px;font-size:9px;border-radius:4px;border:1px solid ${on?'#22c55e':'#475569'};background:${on?'#22c55e':'#1e293b'};color:${on?'#fff':'#94a3b8'};cursor:pointer">${d}</button>`;}).join('')}
            </div>
          </div>
          <div class="rp-sheet-send-row" style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">
	            <input type="time" class="rp-input rp-sheets-time" value="${escapeRpHtml(cfg.sheetsTime||'08:30')}" data-aadvid="${aadvid}" lang="en-GB" step="60" style="width:96px" />
	            <input type="text" class="rp-input rp-sheets-extra" placeholder="Lặp lại: 10:00, 14:00..." value="${escapeRpHtml(cfg.sheetsExtra||'')}" data-aadvid="${aadvid}" style="flex:1;min-width:120px;font-size:10px" />
            <button class="v20-action-btn rp-channel-send-btn rp-btn-sheets" data-aadvid="${aadvid}" title="Gửi Sheet đơn" style="white-space:nowrap">Gửi đơn</button>
          </div>
          <div class="rp-log-area rp-log-area-inline">
            <div class="rp-log-item">
              <span class="rp-log-label">Sheet:</span>
              <span class="rp-log-status ${rpSafeLogPart(rpLogs[aadvid]?.sheet?.status, 'idle')}"><span class="rp-status-dot ${rpSafeLogPart(rpLogs[aadvid]?.sheet?.status, 'idle')}"></span> ${rpSafeLogPart(rpLogs[aadvid]?.sheet?.ts, '--:--')} ${rpSafeLogPart(rpLogs[aadvid]?.sheet?.msg, 'Chưa chạy')}</span>
            </div>
          </div>
        </div>

        <div class="rp-channel-group rp-channel-summary-sheet-auto rp-group-end" style="width:100%;padding:6px 0;border-top:1px solid rgba(34,197,94,0.12);order:8">
          <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;margin-bottom:3px">
            <div style="font-size:9px;color:#86efac;font-weight:700;text-transform:uppercase;white-space:nowrap">⏰ Tổng Sheet <span class="rp-countdown" data-aadvid="${aadvid}" data-type="summarySheet" style="font-size:9px;color:#86efac;margin-left:4px;font-weight:bold"></span></div>
            <label class="rp-toggle-wrap" title="Bật/tắt tự động gửi Tổng Sheet. Dùng chung giờ, lặp lại và ngày gửi của Auto Sheet.">
              <input type="checkbox" class="rp-auto-summary-sheets-toggle" data-aadvid="${aadvid}" ${cfg.autoSummarySheets?'checked':''} />
              <span class="rp-toggle" style="background:${cfg.autoSummarySheets?'#16a34a':''};">AUTO TỔNG SHEET</span>
            </label>
            <div style="font-size:9px;color:#94a3b8;white-space:nowrap">Dùng lịch Auto Sheet</div>
          </div>
          <div class="rp-summary-sheet-actions" style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">
            <button class="v20-action-btn rp-channel-send-btn rp-btn-summary-sheets" data-aadvid="${aadvid}" title="Gửi Tổng Sheet" style="white-space:nowrap">Gửi tổng</button>
            <button class="v20-action-btn rp-channel-send-btn rp-btn-sheets-both" data-aadvid="${aadvid}" title="Gửi Sheet đơn và Tổng Sheet" style="white-space:nowrap">Cả 2</button>
          </div>
          <div class="rp-log-area rp-log-area-inline">
            <div class="rp-log-item">
              <span class="rp-log-label">Tổng Sheet:</span>
              <span class="rp-log-status ${rpSafeLogPart(rpLogs[aadvid]?.summarySheet?.status, 'idle')}"><span class="rp-status-dot ${rpSafeLogPart(rpLogs[aadvid]?.summarySheet?.status, 'idle')}"></span> ${rpSafeLogPart(rpLogs[aadvid]?.summarySheet?.ts, '--:--')} ${rpSafeLogPart(rpLogs[aadvid]?.summarySheet?.msg, 'Chưa chạy')}</span>
            </div>
          </div>
        </div>

	        <!-- ROW 5: Log Area -->
        <div class="rp-log-area" style="border-top:1px solid rgba(139,92,246,0.15);display:none">
          <div class="rp-log-item">
            <span class="rp-log-label">Zalo:</span>
            <span class="rp-log-status ${rpSafeLogPart(rpLogs[aadvid]?.zalo?.status, 'idle')}"><span class="rp-status-dot ${rpSafeLogPart(rpLogs[aadvid]?.zalo?.status, 'idle')}"></span> ${rpSafeLogPart(rpLogs[aadvid]?.zalo?.ts, '--:--')} ${rpSafeLogPart(rpLogs[aadvid]?.zalo?.msg, 'Chưa chạy')}</span>
          </div>
          <div class="rp-log-item">
            <span class="rp-log-label">Sheet:</span>
            <span class="rp-log-status ${rpSafeLogPart(rpLogs[aadvid]?.sheet?.status, 'idle')}"><span class="rp-status-dot ${rpSafeLogPart(rpLogs[aadvid]?.sheet?.status, 'idle')}"></span> ${rpSafeLogPart(rpLogs[aadvid]?.sheet?.ts, '--:--')} ${rpSafeLogPart(rpLogs[aadvid]?.sheet?.msg, 'Chưa chạy')}</span>
          </div>
          <div class="rp-log-item">
            <span class="rp-log-label">Tổng Sheet:</span>
            <span class="rp-log-status ${rpSafeLogPart(rpLogs[aadvid]?.summarySheet?.status, 'idle')}"><span class="rp-status-dot ${rpSafeLogPart(rpLogs[aadvid]?.summarySheet?.status, 'idle')}"></span> ${rpSafeLogPart(rpLogs[aadvid]?.summarySheet?.ts, '--:--')} ${rpSafeLogPart(rpLogs[aadvid]?.summarySheet?.msg, 'Chưa chạy')}</span>
          </div>
          <div class="rp-log-item">
            <span class="rp-log-label">Tele:</span>
            <span class="rp-log-status ${rpSafeLogPart(rpLogs[aadvid]?.tg?.status, 'idle')}"><span class="rp-status-dot ${rpSafeLogPart(rpLogs[aadvid]?.tg?.status, 'idle')}"></span> ${rpSafeLogPart(rpLogs[aadvid]?.tg?.ts, '--:--')} ${rpSafeLogPart(rpLogs[aadvid]?.tg?.msg, 'Chưa chạy')}</span>
          </div>
        </div>

        <div style="display:none;gap:7px;align-items:center;width:100%;flex-wrap:wrap;padding-top:2px;border-top:1px solid rgba(139,92,246,0.15)">
            <div style="font-size:9px;color:#a78bfa;font-weight:700;text-transform:uppercase">⚙️ CẤU HÌNH</div>
            <button class="btn-rp-save" data-aadvid="${aadvid}"><i class="fa-solid fa-floppy-disk"></i> LƯU CẤU HÌNH</button>
        </div>
      </div> <!-- End rp-details -->
    `;

    // ===== Bind events =====
    card.querySelector('.rp-btn-toggle-channels')?.addEventListener('click', e => {
        e.stopPropagation();
        const restoreChannelBox = (targetBox) => {
            if (!targetBox) return;
            targetBox.hidden = true;
            if (targetBox.__stonkPlaceholder?.parentNode) {
                targetBox.__stonkPlaceholder.parentNode.insertBefore(targetBox, targetBox.__stonkPlaceholder);
                targetBox.__stonkPlaceholder.remove();
                targetBox.__stonkPlaceholder = null;
            }
        };
        const box = card.querySelector('.rp-channel-settings') || document.querySelector(`.rp-channel-settings[data-aadvid="${aadvid}"]`);
        if (!box) return;
        const nextHidden = !box.hidden;
        document.querySelectorAll('.rp-channel-settings').forEach(other => {
            if (other !== box) restoreChannelBox(other);
        });
        document.querySelectorAll('#rp-shop-list .rp-btn-toggle-channels').forEach(btn => {
            if (btn !== e.currentTarget) btn.textContent = '⚙ Kênh gửi';
        });
        if (nextHidden) {
            restoreChannelBox(box);
        } else {
            box.hidden = false;
            if (!box.__stonkPlaceholder) {
                box.__stonkPlaceholder = document.createComment('rp-channel-settings-placeholder');
                box.parentNode.insertBefore(box.__stonkPlaceholder, box);
            }
            document.body.appendChild(box);
        }
        e.currentTarget.textContent = nextHidden ? '⚙ Kênh gửi' : '▸ Đang mở';
    });
    card.querySelector('.rp-channel-drawer-close')?.addEventListener('click', e => {
        e.stopPropagation();
        const box = e.currentTarget.closest('.rp-channel-settings');
        const btn = card.querySelector('.rp-btn-toggle-channels');
        if (box) {
            box.hidden = true;
            if (box.__stonkPlaceholder?.parentNode) {
                box.__stonkPlaceholder.parentNode.insertBefore(box, box.__stonkPlaceholder);
                box.__stonkPlaceholder.remove();
                box.__stonkPlaceholder = null;
            }
        }
        if (btn) btn.textContent = '⚙ Kênh gửi';
    });

    // Handler chung: lưu config khi input thay đổi (dùng cả 'change' lẫn 'input' cho tg fields)
    function handleRpInputChange(e) {
        const av = e.target.dataset.aadvid;
        if (!av) return;
        if (!rpConfig[av]) rpConfig[av] = {};
        const input = e.target;
        const value = rpInputValue(input);
        if (input.classList.contains('rp-group-id'))     rpConfig[av].groupId      = rpLooksMaskedValue(value) ? (rpConfig[av].groupId || '') : value.trim();
        if (input.classList.contains('rp-zalo-user-id')) rpConfig[av].zaloUserId   = rpLooksMaskedValue(value) ? (rpConfig[av].zaloUserId || '') : value.trim();
        if (input.classList.contains('rp-target-rev')) {
            rpFormatMoneyInput(input);
            rpConfig[av].targetRevenue = rpNormalizeBulkConfigValue('targetRevenue', input.value);
        }
        if (input.classList.contains('rp-target-ads-pct')) rpConfig[av].targetAdsPct = rpNormalizeBulkConfigValue('targetAdsPct', input.value);
        if (input.classList.contains('rp-send-time'))    rpConfig[av].sendTime     = input.value;
        if (input.classList.contains('rp-send-extra'))   rpConfig[av].sendExtra    = input.value.trim();
        if (input.classList.contains('rp-sheets-url'))   rpConfig[av].sheetsUrl    = rpLooksMaskedValue(value) ? (rpConfig[av].sheetsUrl || '') : value.trim();
        if (input.classList.contains('rp-sheets-time'))  rpConfig[av].sheetsTime   = input.value;
        if (input.classList.contains('rp-sheets-extra')) rpConfig[av].sheetsExtra  = input.value.trim();
        if (input.classList.contains('rp-tg-token'))     rpConfig[av].tgToken      = rpLooksMaskedValue(value) ? (rpConfig[av].tgToken || DEFAULT_TG_TOKEN) : (value.replace(/\s/g, '') || DEFAULT_TG_TOKEN);
        if (input.classList.contains('rp-tg-chatid'))    rpConfig[av].tgChatId     = rpLooksMaskedValue(value) ? (rpConfig[av].tgChatId || DEFAULT_TG_CHAT_ID) : (value.replace(/\s/g, '') || DEFAULT_TG_CHAT_ID);
        if (input.classList.contains('rp-tg-threadid'))  rpConfig[av].tgThreadId   = rpLooksMaskedValue(value) ? (rpConfig[av].tgThreadId || '') : value.replace(/\s/g, '');
        if (input.classList.contains('rp-tg-chatid2'))   rpConfig[av].tgChatId2    = rpLooksMaskedValue(value) ? (rpConfig[av].tgChatId2 || '') : value.replace(/\s/g, '');
        if (input.classList.contains('rp-tg-time'))      rpConfig[av].tgTime       = input.value;
        if (input.classList.contains('rp-tg-extra'))     rpConfig[av].tgExtra      = input.value.trim();
        saveRpConfig();
    }

    // Bind checkbox change cho Telegram ID toggles
    card.querySelectorAll('.rp-tg-on1, .rp-tg-on2').forEach(cb => {
        cb.addEventListener('change', e => {
            const av = e.target.dataset.aadvid;
            if (!rpConfig[av]) rpConfig[av] = {};
            if (e.target.classList.contains('rp-tg-on1')) rpConfig[av].tgOn1 = e.target.checked;
            if (e.target.classList.contains('rp-tg-on2')) rpConfig[av].tgOn2 = e.target.checked;
            saveRpConfig();
        });
    });

    // Bind 'change' cho tất cả (lưu khi blur)
    card.querySelectorAll('.rp-group-id,.rp-zalo-user-id,.rp-target-rev,.rp-target-ads-pct,.rp-send-time,.rp-send-extra,.rp-sheets-url,.rp-sheets-time,.rp-sheets-extra,.rp-tg-token,.rp-tg-chatid,.rp-tg-threadid,.rp-tg-chatid2,.rp-tg-time,.rp-tg-extra').forEach(input => {
        input.addEventListener('change', handleRpInputChange);
        // Thêm 'input' listener cho tg-token và tg-chatid để capture ngay khi gõ
        if (input.classList.contains('rp-target-rev') || input.classList.contains('rp-tg-token') || input.classList.contains('rp-tg-chatid') || input.classList.contains('rp-tg-threadid') || input.classList.contains('rp-tg-chatid2') || input.classList.contains('rp-zalo-user-id')) {
            input.addEventListener('input', handleRpInputChange);
        }
    });

    // Toggle hiện/ẩn token (click vào nút 👁)
    card.querySelectorAll('.rp-tg-eye').forEach(btn => {
        btn.addEventListener('click', e => {
            e.stopPropagation();
            const field = btn.dataset.field;
            const targetInput = card.querySelector(field === 'token' ? '.rp-tg-token' : '.rp-tg-chatid');
            if (!targetInput) return;
            // Toggle letter-spacing để giả ẩn (không dùng type=password để tránh browser clear)
            const isHidden = targetInput.dataset.hidden === '1';
            if (isHidden) {
                targetInput.style.letterSpacing = '1px';
                targetInput.dataset.hidden = '0';
                btn.textContent = '🙈';
            } else {
                targetInput.style.letterSpacing = '4px';
                targetInput.style.fontFamily = 'monospace';
                targetInput.dataset.hidden = '1';
                btn.textContent = '👁';
            }
        });
    });
    // === Helper: lưu tất cả giá trị input hiện tại vào rpConfig TRƯỚC khi re-render ===
    function captureCardInputs(cardEl, av) {
        if (!rpConfig[av]) rpConfig[av] = {};
        const g = (cls) => {
            const input = cardEl.querySelector(cls);
            const value = rpInputValue(input).trim();
            return value && !rpLooksMaskedValue(value) ? value : undefined;
        };
        const v = g('.rp-group-id'); if (v !== undefined) rpConfig[av].groupId = v;
        const u = g('.rp-zalo-user-id'); if (u !== undefined) rpConfig[av].zaloUserId = u;
        const targetRevInput = cardEl.querySelector('.rp-target-rev');
        if (targetRevInput) rpConfig[av].targetRevenue = rpNormalizeBulkConfigValue('targetRevenue', rpInputValue(targetRevInput));
        const targetAdsInput = cardEl.querySelector('.rp-target-ads-pct');
        if (targetAdsInput) rpConfig[av].targetAdsPct = rpNormalizeBulkConfigValue('targetAdsPct', rpInputValue(targetAdsInput));
        const st = g('.rp-send-time'); if (st !== undefined) rpConfig[av].sendTime = st;
        const se = g('.rp-send-extra'); if (se !== undefined) rpConfig[av].sendExtra = se;
        const su = g('.rp-sheets-url'); if (su !== undefined) rpConfig[av].sheetsUrl = su;
        const sht = g('.rp-sheets-time'); if (sht !== undefined) rpConfig[av].sheetsTime = sht;
        const she = g('.rp-sheets-extra'); if (she !== undefined) rpConfig[av].sheetsExtra = she;
        const tok = g('.rp-tg-token'); if (tok !== undefined) rpConfig[av].tgToken = tok;
        const cid = g('.rp-tg-chatid'); if (cid !== undefined) rpConfig[av].tgChatId = cid;
        const tid = g('.rp-tg-threadid'); if (tid !== undefined) rpConfig[av].tgThreadId = tid;
        const cid2 = g('.rp-tg-chatid2'); if (cid2 !== undefined) rpConfig[av].tgChatId2 = cid2;
        const tgt = g('.rp-tg-time'); if (tgt !== undefined) rpConfig[av].tgTime = tgt;
        const tge = g('.rp-tg-extra'); if (tge !== undefined) rpConfig[av].tgExtra = tge;
    }

    card.querySelectorAll('.rp-zalo-group-on').forEach(cb => {
        cb.addEventListener('change', e => {
            const av = e.target.dataset.aadvid;
            captureCardInputs(card, av);
            rpConfig[av].zaloGroupOn = e.target.checked;
            saveRpConfig(); refreshRpCard(av);
            showToast(e.target.checked ? '✅ Bật gửi Zalo Nhóm' : '🔕 Tắt gửi Zalo Nhóm');
        });
    });
    card.querySelectorAll('.rp-zalo-user-on').forEach(cb => {
        cb.addEventListener('change', e => {
            const av = e.target.dataset.aadvid;
            captureCardInputs(card, av);
            rpConfig[av].zaloUserOn = e.target.checked;
            saveRpConfig(); refreshRpCard(av);
            showToast(e.target.checked ? '✅ Bật gửi Zalo Cá nhân' : '🔕 Tắt gửi Zalo Cá nhân');
        });
    });
    card.querySelectorAll('.rp-auto-toggle').forEach(cb => {
        cb.addEventListener('change', e => {
            const av = e.target.dataset.aadvid;
            captureCardInputs(card, av);
            rpConfig[av].autoSend = e.target.checked;
            saveRpConfig(); refreshRpCard(av);
            showToast(e.target.checked ? `⏰ Auto Zalo ON lúc ${rpConfig[av].sendTime||DEFAULT_REPORT_SEND_TIME}` : '🔕 Tắt auto Zalo');
        });
    });
    card.querySelectorAll('.rp-auto-sheets-toggle').forEach(cb => {
        cb.addEventListener('change', e => {
            const av = e.target.dataset.aadvid;
            captureCardInputs(card, av);
            rpConfig[av].autoSheets = e.target.checked;
            saveRpConfig(); refreshRpCard(av);
            showToast(e.target.checked ? `📊 Auto Sheet ON lúc ${rpConfig[av].sheetsTime||'08:30'}` : '📊 Tắt auto Sheet');
        });
    });
    card.querySelectorAll('.rp-auto-summary-sheets-toggle').forEach(cb => {
        cb.addEventListener('change', e => {
            const av = e.target.dataset.aadvid;
            captureCardInputs(card, av);
            rpConfig[av].autoSummarySheets = e.target.checked;
            saveRpConfig(); refreshRpCard(av);
            showToast(e.target.checked ? `📊 Auto Tổng Sheet ON theo lịch Auto Sheet ${rpConfig[av].sheetsTime||'08:30'}` : '📊 Tắt auto Tổng Sheet');
        });
    });
    card.querySelectorAll('.rp-auto-tg-toggle').forEach(cb => {
        cb.addEventListener('change', e => {
            const av = e.target.dataset.aadvid;
            captureCardInputs(card, av);
            rpConfig[av].autoTelegram = e.target.checked;
            saveRpConfig(); refreshRpCard(av);
            showToast(e.target.checked ? `📨 Auto Telegram ON lúc ${rpConfig[av].tgTime||DEFAULT_REPORT_SEND_TIME}` : '📨 Tắt auto Telegram');
        });
    });
    // Day picker pills
    card.querySelectorAll('.rp-day-pill').forEach(btn => {
        btn.addEventListener('click', e => {
            e.stopPropagation();
            const av = btn.dataset.aadvid, field = btn.dataset.field, val = btn.dataset.val;
            captureCardInputs(card, av);
            if (!rpConfig[av]) rpConfig[av] = {};
            
            if (btn.classList.contains('all')) {
                const current = rpConfig[av][field] || [];
                if (current.length === 7) rpConfig[av][field] = [];
                else rpConfig[av][field] = ['1','2','3','4','5','6','0'];
            } else {
                const days = rpConfig[av][field] ? [...rpConfig[av][field]] : ['1','2','3','4','5','6','0'];
                const idx = days.indexOf(val);
                if (idx >= 0) days.splice(idx, 1); else days.push(val);
                rpConfig[av][field] = days;
            }
            saveRpConfig(); refreshRpCard(av);
        });
    });
    // Save button
    card.querySelector('.btn-rp-save')?.addEventListener('click', e => {
        const av = e.target.dataset.aadvid;
        const btn = e.target;
        captureCardInputs(card, av);
        btn.classList.add('saving');
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> ĐANG LƯU...';
        saveRpConfig();
        setTimeout(() => {
            btn.classList.remove('saving');
            btn.innerHTML = '<i class="fa-solid fa-check"></i> ĐÃ LƯU XONG';
            showToast(`✅ Đã lưu cấu hình shop ${(shops[av]||{}).name}`);
            setTimeout(() => {
                if (btn) btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> LƯU CẤU HÌNH';
            }, 2000);
        }, 800);
    });
    card.querySelector('.rp-btn-fetch')?.addEventListener('click', e => { e.stopPropagation(); rpFetchShop(aadvid); });
    card.querySelector('.rp-btn-preview')?.addEventListener('click', e => { e.stopPropagation(); rpShowPreview(aadvid); });
    card.querySelector('.rp-btn-stop-reset')?.addEventListener('click', e => {
        e.stopPropagation();
        rpStopAndResetScheduler(aadvid);
    });

    // Nút "🔄 Tải" thủ công — luôn hoạt động dù chưa có data
    card.querySelector('.rp-btn-load')?.addEventListener('click', async e => {
        e.stopPropagation();
        const btn = e.currentTarget;
        btn.textContent = '⏳...'; btn.disabled = true;
        showToast(`⏳ Đang tải dữ liệu: ${(shops[aadvid]||{}).name||aadvid}...`);
        const ok = await _ensureFreshData(aadvid, true);
        btn.textContent = '🔄 Tải'; btn.disabled = false;
        if (ok) {
            showToast(`✅ Đã tải xong: ${(shops[aadvid]||{}).name||aadvid}`);
        } else {
            showToast(`❌ Lỗi tải dữ liệu — kiểm tra kết nối`);
        }
    });

    
    card.querySelector('.rp-btn-send')?.addEventListener('click', async e => {
        e.stopPropagation();
        // Nếu chưa có data → load trước, nếu đã có → gửi ngay
        if (!_isFresh(aadvid)) {
            showToast('⏳ Đang tải dữ liệu...');
            await _ensureFreshData(aadvid, false);
        }
        if (rpData[aadvid]?.status === 'ok') {
            rpShowPreview(aadvid, true);
        } else {
            showToast('❌ Chưa có dữ liệu — hãy bấm 🔄 Tải trước!');
        }
    });

    card.querySelector('.rp-btn-zalo-now')?.addEventListener('click', async e => {
        e.stopPropagation();
        const btn = e.currentTarget;
        const oldText = btn.innerHTML;
        btn.innerHTML = '⏳...'; btn.disabled = true;
        
        await rpSendToZalo(aadvid);
        
        btn.innerHTML = oldText; btn.disabled = false;
    });

    card.querySelector('.rp-btn-sheets')?.addEventListener('click', async e => {
        e.stopPropagation();
        const btn = e.currentTarget;
        const oldText = btn.innerHTML;
        btn.innerHTML = '⏳...';
        btn.disabled = true;
        try {
            recordRpLog(aadvid, 'sheet', 'idle', 'Đang chuẩn bị gửi...');
            if (!_isFresh(aadvid)) {
                showToast('⏳ Đang tải dữ liệu...');
                await _ensureFreshData(aadvid, false);
            }
            if (rpData[aadvid]?.status === 'ok') {
                await rpPushToSheets(aadvid);
            } else {
                recordRpLog(aadvid, 'sheet', 'error', 'Chưa có dữ liệu');
                showToast('❌ Chưa có dữ liệu — hãy bấm 🔄 Tải trước!');
            }
        } finally {
            btn.innerHTML = oldText;
            btn.disabled = false;
        }
    });

    card.querySelector('.rp-btn-summary-sheets')?.addEventListener('click', async e => {
        e.stopPropagation();
        const btn = e.currentTarget;
        const oldText = btn.innerHTML;
        btn.innerHTML = '⏳...';
        btn.disabled = true;
        try {
            recordRpLog(aadvid, 'summarySheet', 'idle', 'Đang chuẩn bị gửi...');
            if (!_isFresh(aadvid)) {
                showToast('⏳ Đang tải dữ liệu...');
                await _ensureFreshData(aadvid, false);
            }
            if (rpData[aadvid]?.status === 'ok') {
                await rpPushSummaryToSheets(aadvid);
            } else {
                recordRpLog(aadvid, 'summarySheet', 'error', 'Chưa có dữ liệu');
                showToast('❌ Chưa có dữ liệu — hãy bấm 🔄 Tải trước!');
            }
        } finally {
            btn.innerHTML = oldText;
            btn.disabled = false;
        }
    });

    card.querySelector('.rp-btn-sheets-both')?.addEventListener('click', async e => {
        e.stopPropagation();
        const btn = e.currentTarget;
        const oldText = btn.innerHTML;
        btn.innerHTML = '⏳...';
        btn.disabled = true;
        try {
            await rpPushBothSheets(aadvid);
        } finally {
            btn.innerHTML = oldText;
            btn.disabled = false;
        }
    });

    card.querySelector('.rp-btn-tg-preview')?.addEventListener('click', e => { e.stopPropagation(); rpShowPreview(aadvid); });

    card.querySelector('.rp-btn-tg-topic')?.addEventListener('click', async e => {
        e.stopPropagation();
        captureCardInputs(card, aadvid);
        await rpDetectTelegramTopicId(aadvid);
    });

    card.querySelector('.rp-btn-tg-send')?.addEventListener('click', async e => {
        e.stopPropagation();
        if (!_isFresh(aadvid)) {
            showToast('⏳ Đang tải dữ liệu...');
            await _ensureFreshData(aadvid, false);
        }
        if (rpData[aadvid]?.status === 'ok') {
            await rpSendToTelegram(aadvid);
        } else {
            showToast('❌ Chưa có dữ liệu — hãy bấm 🔄 Tải trước!');
        }
    });

    card.querySelector(`#rp-sync-${aadvid}`)?.addEventListener('click', e => { e.stopPropagation(); rpFetchShop(aadvid); });

    return card;
}

function refreshRpCard(aadvid) {
    const el = document.getElementById('rp-card-' + aadvid);
    if (!el) return;
    // capture giá trị đang nhập TRƯỚC khi xóa/vẽ lại card
    _captureOneCard(el, aadvid);
    if ((typeof currentRpSort !== 'undefined' ? currentRpSort : 'name') !== 'name') {
        renderReportShopList({ captureInputs: false });
        const q = document.getElementById('rp-shop-search')?.value || '';
        if (typeof rpFilterShops === 'function') rpFilterShops(q);
        return;
    }
    el.replaceWith(buildRpShopCard(aadvid));
}

// Format helpers
function fmtDots(n) {
    if (n === undefined || n === null || isNaN(n)) return '0';
    return Number(n).toLocaleString('vi-VN');
}

function fmtM(n) {
    if (!n || n === 0) return '0';
    if (n >= 1e9) return (n/1e9).toFixed(1) + 'B';
    if (n >= 1e6) return (n/1e6).toFixed(1) + 'M';
    return fmtDots(Math.round(n));
}

// ===== FETCH =====
function rpFetchShop(aadvid) {
    const shop = shops[aadvid]; if (!shop) return;
    rpData[aadvid] = { status: 'loading' };
    refreshRpCard(aadvid);
    showToast(`⏳ Đang tải: ${shop.shopRealName || shop.name}...`);
    chrome.runtime.sendMessage({ action: 'fetch_shop_report', shop: buildShopPayload(aadvid) }, async response => {
        if (response && response.status === 'ok') {
            rpData[aadvid] = { ...response, fetchedAt: Date.now(), _mainAadvid: shop.aadvid || response.aadvid || '' };
            rpData[aadvid] = await _mergeExtraAdsAccounts(aadvid, rpData[aadvid]);
            refreshRpCard(aadvid);
            showToast(`✅ Xong: ${shop.shopRealName||shop.name}`);
        } else {
            const errCode = (response && response.error) || 'unknown';
            const isPaused = errCode === 'tiktok_tab_active';
            rpData[aadvid] = {
                status: isPaused ? 'paused' : 'error',
                error: errCode,
                _pausedMsg: isPaused ? '⏸ Tab TikTok đang mở — Đóng tab TikTok rồi thử lại.' : null
            };
            refreshRpCard(aadvid);
            showToast(isPaused ? '⏸ Tab TikTok đang mở! Đóng tab TikTok rồi thử lại.' : `❌ Lỗi: ${errCode}`);
        }
    });
}
async function rpFetchAll() {
    // Ngăn chạy đồng thời với batch gửi khác
    if (_batchRunning) { showToast('⚠️ Đang có batch khác chạy, chờ xong rồi thử lại!'); return; }
    _batchRunning = true;

    const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops[k]);
    if (!keys.length) { _batchRunning = false; showToast('⚠️ Không có shop'); return; }

    // === SET MANUAL BATCH LOCK vào storage ===
    // Scheduler đọc lock này và BỎ QUA hoàn toàn khi lock active
    // Lock tồn tại ngay cả khi Service Worker restart, TTL 15 phút
    await new Promise(r => chrome.storage.local.set({
        stonk_manual_batch_lock: { running: true, startedAt: Date.now(), total: keys.length }
    }, r));

    setStatus(`⏳ Tải báo cáo ${keys.length} shop...`);
    try {
        for (let i = 0; i < keys.length; i++) {
            const k = keys[i];
            const shopName = (shops[k]||{}).shopRealName || (shops[k]||{}).name || k;
            setStatus(`⏳ [${i+1}/${keys.length}] Đang tải: ${shopName}...`);
            showToast(`⏳ [${i+1}/${keys.length}] Đang tải: ${shopName}...`);

            await new Promise(res => {
                let done = false;
                // Timeout 90s cho VPS chậm
                const t = setTimeout(() => { if (!done) { done = true; res(); } }, 90000);
                rpData[k] = { status: 'loading' };
                refreshRpCard(k);
                chrome.runtime.sendMessage({ action: 'fetch_shop_report', shop: buildShopPayload(k) }, async response => {
                    if (!done) {
                        done = true;
                        clearTimeout(t);
                        if (response && response.status === 'ok') {
                            rpData[k] = { ...response, fetchedAt: Date.now(), _mainAadvid: shops[k]?.aadvid || response.aadvid || '' };
                            // Merge TK phụ (tuần tự, await để đảm bảo xong trước khi tiếp tục)
                            rpData[k] = await _mergeExtraAdsAccounts(k, rpData[k]);
                            // Ghi storage sau khi đã merge đủ data
                            chrome.storage.local.set({ [`stonk_rp_data_${k}`]: rpData[k] });
                            refreshRpCard(k);
                            showToast(`✅ [${i+1}/${keys.length}] Xong: ${shopName}`);
                        } else {
                            const errCode = (response && response.error) || 'Timeout hoặc lỗi không xác định';
                            const isPaused = errCode === 'tiktok_tab_active';
                            rpData[k] = {
                                status: isPaused ? 'paused' : 'error',
                                error: errCode,
                                _pausedMsg: isPaused ? '⏸ Tab TikTok đang mở — Đóng tab TikTok rồi thử lại.' : null
                            };
                            refreshRpCard(k);
                            if (isPaused) {
                                // Dừng toàn bộ batch — mọi shop tiếp theo cũng sẽ bị chặn
                                showToast('⏸ Tab TikTok đang mở! Batch bị dừng — Đóng tab TikTok rồi thử lại.');
                                setStatus('⏸ Batch bị tạm dừng — Tab TikTok đang mở');
                                setTimeout(res, 0);
                                _batchRunning = false;
                                // Giải phóng lock
                                chrome.storage.local.set({ stonk_manual_batch_lock: { running: false, startedAt: 0, total: 0 } });
                                return;
                            }
                            showToast(`❌ [${i+1}/${keys.length}] Lỗi: ${shopName} — ${errCode}`);
                        }
                        // Chờ 2 giây: đủ để cookie cũ của shop này được giải phóng
                        // trước khi background inject cookie shop tiếp theo
                        setTimeout(res, 2000);
                    }
                });
            });

        }
        setStatus('✅ Hoàn tất tất cả!');
        setTimeout(() => setStatus('Sẵn sàng'), 5000);
    } finally {
        _batchRunning = false;
        // LUÔN clear lock kể cả khi có lỗi giữa chừng
        chrome.storage.local.remove('stonk_manual_batch_lock');
    }
}


// ===== BUILD MESSAGE =====
function rpFriendlySeed(...parts) {
    return parts.join('|').split('').reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7);
}

function rpFriendlyPick(list, seed) {
    if (!Array.isArray(list) || !list.length) return '';
    return list[Math.abs(Number(seed) || 0) % list.length];
}

function rpFriendlyReportOpening(shopName, timeStr, todayFull) {
    const seed = rpFriendlySeed(shopName, todayFull, timeStr);
    const lines = [
        'Dạ em gửi anh/chị báo cáo vận hành mới nhất nha',
        'Dạ em cập nhật nhanh số liệu vận hành cho anh/chị nha',
        'Em gửi anh/chị phần số liệu mới nhất của shop nha',
        'Dạ báo cáo vận hành của shop em gửi anh/chị đây ạ',
        'Em tổng hợp nhanh tình hình shop để anh/chị tiện theo dõi nha'
    ];
    return `${rpFriendlyPick(lines, seed)}\n🛍️ ${shopName}\n🕐 Cập nhật: ${timeStr} · ${todayFull}\n`;
}

function rpFriendlyFooter(shopName, forecastRev) {
    const seed = rpFriendlySeed(shopName, forecastRev, 'footer');
    const line = rpFriendlyPick([
        'Em tiếp tục theo dõi thêm trong ngày, nếu đơn giữ nhịp và tỷ lệ Ads cải thiện thì có thể cân nhắc nới nhẹ ở camp hiệu quả.',
        'Em sẽ bám tiếp nhịp đơn, chi phí Ads và hiệu quả camp để báo anh/chị khi có điểm cần chỉnh.',
        'Em tiếp tục theo sát trong ngày để anh/chị dễ quyết định giữ nhịp hay tăng nhẹ ngân sách ở camp tốt.'
    ], seed);
    return `${line}\n\nDiệu Anh - Stonk AI System`;
}

function rpReportRoiNumber(revenue, cost) {
    return Number(cost || 0) > 0 ? Number(revenue || 0) / Number(cost || 0) : 0;
}

function rpBuildReportInsight({ ydRev, ydCost, ydOrd, w7Rev, w7Cost, w7Ord, moRev, moCost, moOrd, forecastRev, targetRev, targetAdsPct, monthStr, sevenDayWindow, fmt }) {
    const monthRoi = rpReportRoiNumber(moRev, moCost);
    const ydRoi = rpReportRoiNumber(ydRev, ydCost);
    const w7Roi = rpReportRoiNumber(w7Rev, w7Cost);
    const monthAdsPct = moRev > 0 ? (moCost / moRev * 100) : 0;
    const ydAdsPct = ydRev > 0 ? (ydCost / ydRev * 100) : 0;
    const safeWindow = Math.max(1, Math.min(7, Number(sevenDayWindow || 7)));
    const w7DailyRev = w7Rev > 0 ? w7Rev / safeWindow : 0;
    const lines = [];

    const adsTargetText = targetAdsPct > 0 ? `so với mục tiêu ${rpFmtPct(targetAdsPct)}` : 'vì shop chưa đặt mục tiêu Ads riêng';
    if (monthAdsPct > 0 && targetAdsPct > 0 && monthAdsPct > targetAdsPct * 1.15) {
        lines.push(`Shop vẫn đang có đơn và doanh thu, tuy nhiên tỷ lệ Ads tháng ${rpFmtPct(monthAdsPct)} đang cao hơn mục tiêu nên ưu tiên tối ưu chi phí trước khi scale mạnh.`);
    } else if (monthRoi >= DEFAULT_TARGET_ROI && monthAdsPct > 0) {
        lines.push(`Shop đang giữ nhịp khá tốt, ROI tháng ${monthRoi.toFixed(2)} và tỷ lệ Ads ${rpFmtPct(monthAdsPct)}; có thể duy trì nhịp hiện tại.`);
    } else {
        lines.push(`Shop vẫn có phát sinh đơn/doanh thu, hiệu quả Ads đang cần tối ưu thêm ${monthAdsPct ? `với tỷ lệ Ads tháng ${rpFmtPct(monthAdsPct)} ${adsTargetText}` : ''}.`);
    }

    if (ydRev > 0 && w7DailyRev > 0) {
        const trend = ydRev >= w7DailyRev * 1.1 ? 'cao hơn nhịp trung bình' : ydRev <= w7DailyRev * 0.9 ? 'thấp hơn nhịp trung bình' : 'gần tương đương nhịp trung bình';
        lines.push(`Hôm qua đạt ${fmt(ydRev)}đ doanh thu, ROI ${ydRoi > 0 ? ydRoi.toFixed(2) : '—'}; so với trung bình 7 ngày khoảng ${fmt(w7DailyRev)}đ/ngày và ROI ${w7Roi > 0 ? w7Roi.toFixed(2) : '—'}, doanh thu hôm qua đang ${trend}.`);
    } else if (ydRev > 0) {
        lines.push(`Hôm qua đạt ${fmt(ydRev)}đ doanh thu với ROI ${ydRoi > 0 ? ydRoi.toFixed(2) : '—'}, nên dùng nhịp này làm mốc chính thay vì kết luận theo dữ liệu đầu ngày.`);
    }

    if (targetRev > 0) {
        const progress = targetRev > 0 ? (forecastRev / targetRev * 100) : 0;
        lines.push(`Dự kiến tháng ${monthStr} đang đạt khoảng ${rpFmtPct(progress)} KPI doanh thu (${fmt(forecastRev)}đ/${fmt(targetRev)}đ), nên cần kéo thêm doanh thu nhưng vẫn kiểm soát tỷ lệ Ads.`);
    } else if (monthAdsPct > 0) {
        lines.push(`Tháng ${monthStr} hiện ROI ${monthRoi > 0 ? monthRoi.toFixed(2) : '—'} và Ads chiếm ${rpFmtPct(monthAdsPct)} doanh thu, nên tiếp tục theo dõi chi phí theo từng camp.`);
    }

    lines.push('Hướng xử lý đề xuất: giữ ngân sách ở mức ổn định, rà camp tiêu chính, ưu tiên sản phẩm đang ra đơn tốt và chỉ tăng nhẹ ở camp có tín hiệu khỏe.');

    return lines.slice(0, 4);
}

function rpCurrencyReportNote(data = {}) {
    const meta = data._currency || {};
    const warnings = Array.isArray(meta.warnings) ? meta.warnings : (data._warnCurrency ? [data._warnCurrency] : []);
    const converted = (meta.conversions || []).filter(item => item && item.converted !== false && !item.missing);
    const currencies = Array.from(new Set(converted.map(item => item.currency).filter(code => code && code !== 'VND')));
    const parts = [];
    if (currencies.length) {
        const samples = currencies.slice(0, 4).map(code => {
            const item = converted.find(row => row.currency === code);
            return `${code} ${Number(item?.rate || 0).toLocaleString('vi-VN')}đ`;
        });
        parts.push(`💱 Đã quy đổi ${currencies.join(', ')} về VND (${samples.join(', ')})`);
    }
    if (warnings.length) parts.push(`⚠️ ${Array.from(new Set(warnings)).join(' | ')}`);
    return parts.join('\n');
}

function buildReportMessage(aadvid) {
    const shop = shops[aadvid] || {};
    const d    = rpData[aadvid] || {};
    const cfg  = rpConfig[aadvid] || {};
    const displayName = shop.shopRealName || shop.name || aadvid;

    // Time helpers
    const vnNow  = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    const timeStr   = `${String(vnNow.getHours()).padStart(2,'0')}:${String(vnNow.getMinutes()).padStart(2,'0')}`;
    const ydDate    = new Date(vnNow.getTime() - 86400000);
    const ydDateStr = `${String(ydDate.getDate()).padStart(2,'0')}/${String(ydDate.getMonth()+1).padStart(2,'0')}`;
    const todayFull = `${String(vnNow.getDate()).padStart(2,'0')}/${String(vnNow.getMonth()+1).padStart(2,'0')}/${vnNow.getFullYear()}`;
    const todayShort = `${String(vnNow.getDate()).padStart(2,'0')}/${String(vnNow.getMonth()+1).padStart(2,'0')}`;
    const monthStr  = `${String(vnNow.getMonth()+1).padStart(2,'0')}/${vnNow.getFullYear()}`;
    const fmtShortDate = (date) => `${String(date.getDate()).padStart(2,'0')}/${String(date.getMonth()+1).padStart(2,'0')}`;
    const sevenStartDate = new Date(vnNow.getTime() - 6 * 86400000);
    const sevenRangeStr = `${fmtShortDate(sevenStartDate)} - ${todayShort}`;
    const monthRangeStr = `01/${String(vnNow.getMonth()+1).padStart(2,'0')} - ${todayShort}`;

    // Data sources
    const td    = d.today        || {};
    const tdAds = d.adsToday     || {};
    const yd    = d.yesterday    || {};
    const ydAds = d.adsYesterday || {};
    const w7    = d.stats7d      || {};
    const w7Ads = d.ads7d        || {};
    const mo    = d.monthly      || {};
    const moAds = d.adsMonth     || {};

    const pct = (cost, rev) => rev > 0 ? (cost / rev * 100).toFixed(0) + '%' : '—';
    const roi = (rev, cost)  => cost > 0 ? (rev / cost).toFixed(2) : '—';
    const roiEmoji = (rev, cost) => {
        if (!cost || cost === 0) return '';
        const r = rev / cost;
        if (r >= 5) return ' 🔥';
        if (r >= 3) return ' 📈';
        if (r >= 2) return ' 📊';
        if (r < 1)  return ' ⚠️';
        return '';
    };

    const tdRev  = td.revenue  || 0;  const tdOrd  = td.orders   || 0;  const tdCost = tdAds.cost  || 0;
    const ydRev  = yd.revenue  || 0;  const ydOrd  = yd.orders   || 0;  const ydCost = ydAds.cost  || 0;
    const w7Rev  = w7.revenue  || 0;  const w7Ord  = w7.orders   || 0;  const w7Cost = w7Ads.cost  || 0;
    const moRev  = mo.revenue  || 0;  const moOrd  = mo.orders   || 0;  const moCost = moAds.cost  || 0;

    const fmt = (n) => { if (!n || n === 0) return '0'; return Math.round(Number(n)).toLocaleString('vi-VN'); };
    const SEP = '─────────────────────';
    const targetRev = rpReadMoney(rpConfigTargetRevenue(cfg));
    const targetAdsPct = rpReadPct(rpConfigTargetAdsPct(cfg));
    const daysInMonth = new Date(vnNow.getFullYear(), vnNow.getMonth() + 1, 0).getDate();
    const elapsedDays = Math.min(Math.max(vnNow.getDate(), 1), daysInMonth);
    const remainingDays = Math.max(daysInMonth - elapsedDays, 0);
    const sevenDayWindow = Math.max(1, Math.min(7, elapsedDays));
    const weightedAvg = (items) => {
        const valid = items.filter(item => Number(item.value) > 0 && Number(item.weight) > 0);
        const totalWeight = valid.reduce((sum, item) => sum + item.weight, 0);
        if (!totalWeight) return 0;
        return valid.reduce((sum, item) => sum + item.value * item.weight, 0) / totalWeight;
    };
    const recentRevAvg = weightedAvg([
        { value: ydRev, weight: 0.65 },
        { value: w7Rev / sevenDayWindow, weight: 0.35 }
    ]);
    const recentCostAvg = weightedAvg([
        { value: ydCost, weight: 0.65 },
        { value: w7Cost / sevenDayWindow, weight: 0.35 }
    ]);
    const dailyRevForecast = weightedAvg([
        { value: moRev / elapsedDays, weight: 0.50 },
        { value: w7Rev / sevenDayWindow, weight: 0.30 },
        { value: recentRevAvg, weight: 0.20 }
    ]);
    const dailyCostForecast = weightedAvg([
        { value: moCost / elapsedDays, weight: 0.40 },
        { value: w7Cost / sevenDayWindow, weight: 0.40 },
        { value: recentCostAvg, weight: 0.20 }
    ]);
    const forecastRev = Math.round(moRev + dailyRevForecast * remainingDays);
    const forecastAds = Math.round(moCost + dailyCostForecast * remainingDays);
    const forecastAdsPct = forecastRev > 0 ? (forecastAds / forecastRev * 100) : null;
    let msg  = rpFriendlyReportOpening(displayName, timeStr, todayFull);
    msg     += `${SEP}\n\n`;

    // HÔM NAY
    msg += `☀️ HÔM NAY (${todayShort})\n`;
    msg += `   Đơn: ${fmt(tdOrd)}  |  Doanh thu: ${fmt(tdRev)}đ\n`;
    msg += `   Ads: ${fmt(tdCost)}đ  |  ROI: ${roi(tdRev,tdCost)}${roiEmoji(tdRev,tdCost)}  (${pct(tdCost,tdRev)})\n\n`;

    // HÔM QUA
    msg += `🌙 HÔM QUA (${ydDateStr})\n`;
    msg += `   Đơn: ${fmt(ydOrd)}  |  Doanh thu: ${fmt(ydRev)}đ\n`;
    msg += `   Ads: ${fmt(ydCost)}đ  |  ROI: ${roi(ydRev,ydCost)}${roiEmoji(ydRev,ydCost)}  (${pct(ydCost,ydRev)})\n\n`;

    // 7 NGÀY
    msg += `🗃 7 NGÀY QUA (${sevenRangeStr})\n`;
    msg += `   Đơn: ${fmt(w7Ord)}  |  Doanh thu: ${fmt(w7Rev)}đ\n`;
    msg += `   Ads: ${fmt(w7Cost)}đ  |  ROI: ${roi(w7Rev,w7Cost)}${roiEmoji(w7Rev,w7Cost)}  (${pct(w7Cost,w7Rev)})\n\n`;

    // THÁNG
    msg += `📅 THÁNG ${monthStr} (${monthRangeStr})\n`;
    msg += `   Đơn: ${fmt(moOrd)}  |  Doanh thu: ${fmt(moRev)}đ\n`;
    msg += `   Ads: ${fmt(moCost)}đ  |  ROI: ${roi(moRev,moCost)}${roiEmoji(moRev,moCost)}  (${pct(moCost,moRev)})\n`;

    // NGÂN SÁCH
    msg += `\n${SEP}\n`;
    const hasAccountFlags = ('_balanceLoaded' in d) || ('_billingLoaded' in d) || ('_dueDateLoaded' in d) || ('_accountInfoLoaded' in d);
    const balanceKnown = hasAccountFlags ? !!d._balanceLoaded : (d.balance != null || d.credit != null);
    const thresholdKnown = hasAccountFlags ? (!!d._dueDateLoaded || (d.threshold || 0) > 0) : ((d.threshold || 0) > 0 || d.billingType === 2);
    const isPostpay = d.billingType === 2 || (d.threshold || 0) > 0;
    if (isPostpay) {
        const threshold = d.threshold || 0;
        const used      = d.thresholdSpent || 0;
        const usedPct   = threshold > 0 ? Math.max(0, Math.round(used / threshold * 100)) : 0;
        const cashTotal = (d.balance || 0) + (d.credit || 0);
        msg += `💳 Tài khoản: Trả sau\n`;
        if (thresholdKnown) msg += `   Ngưỡng đã dùng: ${usedPct}% · Đã tiêu: ${fmt(used)}đ / ${fmt(threshold)}đ\n`;
        else msg += `   Ngưỡng: chưa tải được\n`;
        if (balanceKnown) msg += `   Số dư: ${fmt(cashTotal)}đ (TM: ${fmt(d.balance||0)} + Tín: ${fmt(d.credit||0)})`;
        else msg += `   Số dư: chưa tải được`;
        if (thresholdKnown && usedPct >= 80) msg += `\n⚠️ Ngưỡng đã dùng cao, anh/chị kiểm tra hoặc thanh toán sớm giúp em để tránh gián đoạn nha!`;
    } else {
        msg += `💳 Tài khoản: Trả trước\n`;
        if (balanceKnown) {
            const total = (d.balance || 0) + (d.credit || 0);
            msg += `   Số dư: ${fmt(total)}đ · TM: ${fmt(d.balance||0)} + Tín: ${fmt(d.credit||0)}`;
            if (total < 500000) msg += `\n⚠️ Anh/chị nạp thêm sớm giúp em để tránh gián đoạn nha!`;
        } else {
            msg += `   Số dư: chưa tải được`;
        }
    }

    msg += `\n\n${SEP}\n`;
    msg += `🎯 Mục tiêu: ${targetRev > 0 ? fmt(targetRev) + 'đ doanh thu' : 'chưa đặt doanh thu'} | ${targetAdsPct > 0 ? rpFmtPct(targetAdsPct) + ' Ads' : 'chưa đặt Ads'}\n`;
    msg += `🔮 Dự kiến tháng: ${fmt(forecastRev)}đ | ${forecastAdsPct === null ? 'chưa đủ dữ liệu Ads' : rpFmtPct(forecastAdsPct) + ' Ads'}\n\n`;
    const currencyNote = rpCurrencyReportNote(d);
    if (currencyNote) msg += `${currencyNote}\n\n`;
    msg += `📌 NHẬN XÉT VẬN HÀNH\n`;
    rpBuildReportInsight({ ydRev, ydCost, ydOrd, w7Rev, w7Cost, w7Ord, moRev, moCost, moOrd, forecastRev, targetRev, targetAdsPct, monthStr, sevenDayWindow, fmt })
        .forEach(line => {
            msg += line.startsWith('Hướng xử lý')
                ? `\n${line}\n`
                : `   • ${line}\n`;
        });
    const scheduledNote = rpScheduledReportNote(vnNow);
    if (scheduledNote) msg += `\n📌 ${scheduledNote}\n`;
    msg += `\n${rpFriendlyFooter(displayName, forecastRev)}`;
    return msg;
}

// ===== PREVIEW =====
function rpShowPreview(aadvid) {
    const d = rpData[aadvid];
    if (!d || d.status !== 'ok') { 
        showToast('⚠️ Chưa có dữ liệu — bấm 🔄 Tải trước!'); 
        return; 
    }
    rpPreviewShop = aadvid;
    document.getElementById('rp-modal-shop-name').textContent = `Preview: ${(shops[aadvid]||{}).shopRealName || (shops[aadvid]||{}).name}`;
    document.getElementById('rp-msg-preview').textContent = buildReportMessage(aadvid);
    document.getElementById('rp-preview-modal').style.display = 'flex';
}
function closeRpModal() {
    document.getElementById('rp-preview-modal').style.display = 'none';
    rpPreviewShop = null;
}

// ===== GỬI ZALO =====
async function rpSendToZalo(aadvid, preparedMessage = '') {
    // Caller (button handler / scheduler) đã đảm bảo data mới → chỉ load nếu stale
    if (!preparedMessage) {
        const ok = await _ensureFreshData(aadvid, false);
        if (!ok) { showToast('❌ Bỏ qua — Lỗi tải dữ liệu'); return { ok: false, error: 'Lỗi tải dữ liệu' }; }
    }

    const cfg = rpConfig[aadvid] || {};
    const sendGroup = cfg.zaloGroupOn !== false && cfg.groupId;
    const sendUser  = cfg.zaloUserOn  !== false && cfg.zaloUserId;
    if (!sendGroup && !sendUser) { showToast('⚠️ Chưa nhập ID hoặc đang tắt cả hai kênh Zalo!'); return { ok: false, error: 'Thiếu đích Zalo' }; }
    const server = rpNormalizeZaloServer(rpConfig.__server__ || rpZaloServer);
    const message = rpAppendSenderSignature(preparedMessage || buildReportMessage(aadvid), await rpGetSenderName());
    const targets = [
        sendGroup ? { label: 'Nhóm', group_id: cfg.groupId } : null,
        sendUser ? { label: 'Cá nhân', user_id: cfg.zaloUserId } : null
    ].filter(Boolean);
    let successCount = 0;
    const errors = [];
    for (const target of targets) {
        const result = await new Promise(resolve => {
            chrome.runtime.sendMessage({ action: 'send_zalo', server, group_id: target.group_id, user_id: target.user_id, message }, response => {
                if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
                else resolve(response || { ok: false, error: 'Không có phản hồi' });
            });
        });
        if (result.ok) {
            successCount++;
            recordRpLog(aadvid, 'zalo', 'success', `${target.label} - OK`);
        } else {
            const error = result.error || result.message || 'Lỗi server';
            errors.push(`${target.label}: ${error}`);
            recordRpLog(aadvid, 'zalo', 'error', `${target.label} - ${error}`);
        }
    }
    if (successCount === targets.length) {
        const _vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
        rpSentToday[aadvid + '_zalo'] = _vnNow.toLocaleDateString('en-CA');
        chrome.storage.local.set({ stonk_rp_sent: rpSentToday });
        showToast(`✅ Zalo (${targets.map(target => target.label).join('+')}): ${(shops[aadvid]||{}).name}`);
        return { ok: true, successCount, attemptedCount: targets.length, errors: [] };
    }
    const partial = successCount > 0;
    showToast(`${partial ? '⚠️' : '❌'} Zalo ${successCount}/${targets.length}: ${errors.join(' | ')}`);
    return { ok: false, partial, successCount, attemptedCount: targets.length, errors };
}

// ===== GỬI TẤT CẢ ZALO NGAY =====
async function rpSendAllZalo() {
    const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops[k]);
    if (!keys.length) { showToast('⚠️ Không có shop để gửi'); return; }
    if (!confirm(`🚀 Bắt đầu gửi báo cáo Zalo cho ${keys.length} shop?`)) return;
    setStatus(`🚀 Đang chuẩn bị gửi ${keys.length} báo cáo Zalo...`);
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        setStatus(`🚀 [${i+1}/${keys.length}] Đang gửi Zalo cho ${shops[k].name}...`);
        await rpSendToZalo(k);
        await new Promise(r => setTimeout(r, 1500));
    }
    setStatus('✅ Đã hoàn thành gửi báo cáo tất cả shop.');
    setTimeout(() => setStatus('Sẵn sàng'), 5000);
}

// ===== TEST SERVER =====
async function rpTestZaloServer() {
    const server = rpNormalizeZaloServer(rpInputValue(document.getElementById('rp-global-zalo-server')) || rpZaloServer);
    showToast(`⏳ Đang kiểm tra kết nối: ${server}...`);
    try {
        const res = await fetch(rpZaloEndpoint(server, 'status'), { method: 'GET' });
        const json = await res.json();
        if (res.ok && (json.ok || json.success || json.status === 'ready')) {
            showToast('✅ Kết nối Server Zalo OK!');
        } else {
            showToast('❌ Server phản hồi nhưng lỗi trạng thái');
        }
    } catch(e) {
        showToast(`❌ Không thể kết nối Server: ${e.message}`);
    }
}

let _batchRunning = false;
// ===== BATCH SEND ALL (per-shop: load → Zalo → Sheet → Tele → next shop) =====
async function rpSendAll() {
    if (_batchRunning) return;
    _batchRunning = true;
    try {
        const allKeys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops[k]);
        if (!allKeys.length) { showToast('⚠️ Không có shop!'); return; }
        if (!confirm(`Gửi báo cáo đủ 3 kênh Zalo + Telegram + Sheets cho ${allKeys.length} shop?\n(Sẽ tải mới dữ liệu trước khi gửi)`)) return;
        await _runBatchPerShop(allKeys, { zalo: true, sheet: true, tele: true }, '3 kênh');
    } catch(e) {
        console.error('[Stonk RP] rpSendAll error:', e);
        showToast(`❌ Lỗi: ${e.message}`);
    } finally { _batchRunning = false; }
}
async function rpTestServer() {
    const server = rpNormalizeZaloServer(rpInputValue(document.getElementById('rp-zalo-server')));
    rpConfig.__server__ = server; rpZaloServer = server; saveRpConfig();
    try {
        const json = await fetch(rpZaloEndpoint(server, 'status'), { signal: AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined }).then(r => r.json());
        showToast(json.ok ? `✅ Server OK: ${server}` : `⚠️ ${JSON.stringify(json)}`);
    } catch(e) { showToast(`❌ Không kết nối: ${e.message}`); }
}

// ===== GOOGLE SHEETS =====
async function rpPushToSheets(aadvid) {
    const shop = shops[aadvid]; if (!shop) return;
    const cfg  = rpConfig[aadvid] || {};
    // Đảm bảo data mới và đã merge TK phụ (giống rpSendToZalo / rpSendToTelegram)
    const freshOk = await _ensureFreshData(aadvid, false);
    if (!freshOk) { showToast('❌ Bỏ qua Sheets — Lỗi tải dữ liệu'); return; }
    const d    = rpData[aadvid] || {};
    if (d.status !== 'ok') { showToast('⚠️ Chưa có dữ liệu — bấm 🔄 Tải trước!'); return; }
    const shopDisplayName = shop.shopRealName || shop.name || aadvid;

    const sheetsUrlToUse = cfg.sheetsUrl || DEFAULT_SHEETS_URL;
    if (!sheetsUrlToUse || !sheetsUrlToUse.includes('script.google.com/macros')) {
        showToast('❌ Sai URL! Dùng Apps Script Web App URL (script.google.com/macros/s/...)');
        return;
    }
    showToast(`⏳ Gửi dữ liệu shop ${shopDisplayName} lên Sheets...`);

    // Compute yesterday string in VN time
    const vnNow2       = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    const ydDate2      = new Date(vnNow2.getTime() - 86400000);
    const yesterdayStr = ydDate2.toLocaleDateString('en-CA'); // 'YYYY-MM-DD'

    // Account info (per-shop, same for all rows)
    const isPostpay2   = d.billingType === 2 || (d.threshold || 0) > 0;
    const accountInfo  = {
        billingType:  isPostpay2 ? 'Trả sau' : 'Trả trước',
        balanceTotal: (d.balance || 0) + (d.credit || 0),
        cash:          d.balance   || 0,
        credit:        d.credit    || 0,
        threshold:     d.threshold || 0,
        thresholdSpent: d.thresholdSpent || 0
    };

    // Build rows — ưu tiên dailyStats, fallback về yesterday/today nếu không có
    const dailyStats  = d.dailyStats || [];
    const ydAdsCost   = d.adsYesterday?.cost || 0;
    const dailyAdsArr = d.dailyAds || [];
    const hasDailyAds = dailyAdsArr.length > 0;
    const dailyAdsMap = {};
    dailyAdsArr.forEach(a => { dailyAdsMap[a.date] = a; });

    let statsToPush = dailyStats.filter(s => s.revenue > 0 || s.orders > 0).map(s => {
        let adsCost = hasDailyAds ? (dailyAdsMap[s.date]?.cost || 0) : (s.date === yesterdayStr ? ydAdsCost : 0);
        const adsPct = s.revenue > 0 ? parseFloat((adsCost / s.revenue * 100).toFixed(2)) : 0;
        const [y, m, dd] = s.date.split('-');
        return { date: `${dd}/${m}/${y}`, revenue: s.revenue, orders: s.orders, adsCost, adsPct, ...accountInfo };
    });

    // Fallback: nếu không có dailyStats thì dùng dữ liệu hôm qua + hôm nay
    if (!statsToPush.length) {
        if (d.yesterday?.revenue > 0 || d.yesterday?.orders > 0) {
            const [y, m, dd] = yesterdayStr.split('-');
            statsToPush.push({ date:`${dd}/${m}/${y}`, revenue:d.yesterday.revenue||0, orders:d.yesterday.orders||0, adsCost:ydAdsCost, adsPct: d.yesterday.revenue>0?parseFloat((ydAdsCost/d.yesterday.revenue*100).toFixed(2)):0, ...accountInfo });
        }
        const vnNow3 = new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Ho_Chi_Minh'}));
        const todayStr2 = vnNow3.toLocaleDateString('en-CA');
        if (d.today?.revenue > 0 || d.today?.orders > 0) {
            const [y2,m2,dd2] = todayStr2.split('-');
            statsToPush.push({ date:`${dd2}/${m2}/${y2}`, revenue:d.today.revenue||0, orders:d.today.orders||0, adsCost:d.adsToday?.cost||0, adsPct:0, ...accountInfo });
        }
    }

    if (!statsToPush.length) { showToast('⚠️ Không có dữ liệu để gửi Sheets!'); return; }
    showToast(`⏳ Gửi ${statsToPush.length} dòng lên Sheets...`);

    // Direct fetch với redirect: 'manual' để bắt 302 trước khi browser đổi POST→GET
    try {
        const body = JSON.stringify({ shop: shopDisplayName, rows: statsToPush });
        const headers = { 'Content-Type': 'text/plain' };

        // Bước 1: POST với redirect manual để lấy location URL thực sự
        let res = await fetch(sheetsUrlToUse, { method: 'POST', headers, body, redirect: 'manual' });

        // Nếu Apps Script trả 302 → POST lại đến location đúng
        if (res.type === 'opaqueredirect' || (res.status >= 301 && res.status <= 308)) {
            const loc = res.headers.get('location');
            if (loc) res = await fetch(loc, { method: 'POST', headers, body });
        }

        const json = await res.json().catch(() => ({}));
        const ok = json.ok || (res.status === 200 && json.status === 'success');
        if (ok) {
            recordRpLog(aadvid, 'sheet', 'success', 'Thành công');
            // Reset countdown
            const _vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
            rpSentToday[aadvid + '_sheet'] = _vnNow.toLocaleDateString('en-CA');
            chrome.storage.local.set({ stonk_rp_sent: rpSentToday });
            showToast(`✅ Sheets OK: ${shopDisplayName} (${statsToPush.length} dòng)`);
        } else {
            recordRpLog(aadvid, 'sheet', 'error', json.error || 'Lỗi Sheets');
            showToast(`❌ Sheets lỗi: ${json.error || res.status}`);
        }
    } catch(e) { 
        recordRpLog(aadvid, 'sheet', 'error', e.message);
        showToast(`❌ Sheets lỗi: ${e.message}`); 
    }
}

function rpCurrentMonthDatePrefix() {
    const vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    return vnNow.toLocaleDateString('en-CA').slice(0, 7);
}

function rpSumCurrentMonthRows(rows, field) {
    const prefix = rpCurrentMonthDatePrefix();
    return (rows || []).reduce((sum, row) => {
        const date = String(row?.date || '');
        if (!date.startsWith(prefix)) return sum;
        return sum + (Number(row?.[field]) || 0);
    }, 0);
}

function rpBuildSummarySheetPayload(aadvid) {
    const shop = shops[aadvid] || {};
    const cfg = rpConfig[aadvid] || {};
    const d = rpData[aadvid] || {};
    const targetRevenue = rpReadMoney(rpConfigTargetRevenue(cfg));
    const targetAdsPct = rpReadPct(rpConfigTargetAdsPct(cfg));
    const monthlyRevenue = Number(d.monthly?.revenue) || rpSumCurrentMonthRows(d.dailyStats, 'revenue') || 0;
    const monthlyAdsCost = Number(d.adsMonth?.cost) || rpSumCurrentMonthRows(d.dailyAds, 'cost') || 0;
    const monthlyOrders = Number(d.monthly?.orders) || rpSumCurrentMonthRows(d.dailyStats, 'orders') || 0;
    const targetAdsAmount = targetRevenue > 0 && targetAdsPct > 0
        ? Math.round(targetRevenue * targetAdsPct / 100)
        : 0;
    return {
        mode: 'summary',
        shop: shop.shopRealName || shop.name || aadvid,
        summary: {
            revenue: monthlyRevenue,
            adsCost: monthlyAdsCost,
            orders: monthlyOrders,
            targetRevenue,
            targetAds: targetAdsAmount,
            targetAdsPct,
            aadvid: shop.aadvid || aadvid
        }
    };
}

async function rpPushSummaryToSheets(aadvid) {
    const shop = shops[aadvid]; if (!shop) return;
    const cfg = rpConfig[aadvid] || {};
    const freshOk = await _ensureFreshData(aadvid, false);
    if (!freshOk) { showToast('❌ Bỏ qua Tổng Sheet — Lỗi tải dữ liệu'); return; }
    const d = rpData[aadvid] || {};
    if (d.status !== 'ok') { showToast('⚠️ Chưa có dữ liệu — bấm 🔄 Tải trước!'); return; }

    const sheetsUrlToUse = cfg.sheetsUrl || DEFAULT_SHEETS_URL;
    if (!sheetsUrlToUse || !sheetsUrlToUse.includes('script.google.com/macros')) {
        showToast('❌ Sai URL! Dùng Apps Script Web App URL (script.google.com/macros/s/...)');
        return;
    }

    const payload = rpBuildSummarySheetPayload(aadvid);
    const shopDisplayName = payload.shop;
    try {
        recordRpLog(aadvid, 'summarySheet', 'idle', 'Đang gửi Tổng Sheet...');
        const body = JSON.stringify(payload);
        const headers = { 'Content-Type': 'text/plain' };
        let res = await fetch(sheetsUrlToUse, { method: 'POST', headers, body, redirect: 'manual' });
        if (res.type === 'opaqueredirect' || (res.status >= 301 && res.status <= 308)) {
            const loc = res.headers.get('location');
            if (loc) res = await fetch(loc, { method: 'POST', headers, body });
        }
        const json = await res.json().catch(() => ({}));
        const ok = json.ok || json.success || (res.status === 200 && !json.error);
        if (ok) {
            recordRpLog(aadvid, 'summarySheet', 'success', 'Tổng Sheet OK');
            const _vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
            rpSentToday[aadvid + '_summary_sheet'] = _vnNow.toLocaleDateString('en-CA');
            chrome.storage.local.set({ stonk_rp_sent: rpSentToday });
            showToast(`✅ Tổng Sheet OK: ${shopDisplayName}`);
        } else {
            recordRpLog(aadvid, 'summarySheet', 'error', json.error || 'Lỗi Tổng Sheet');
            showToast(`❌ Tổng Sheet lỗi: ${json.error || res.status}`);
        }
    } catch(e) {
        recordRpLog(aadvid, 'summarySheet', 'error', e.message);
        showToast(`❌ Tổng Sheet lỗi: ${e.message}`);
    }
}

async function rpPushBothSheets(aadvid) {
    const shopName = (shops[aadvid] || {}).shopRealName || (shops[aadvid] || {}).name || aadvid;
    showToast(`⏳ Gửi Sheet đơn + Tổng Sheet: ${shopName}...`);
    if (!_isFresh(aadvid)) {
        recordRpLog(aadvid, 'sheet', 'idle', '⏳ Đang tải dữ liệu...');
        recordRpLog(aadvid, 'summarySheet', 'idle', '⏳ Đang tải dữ liệu...');
        await _ensureFreshData(aadvid, false);
    }
    if (rpData[aadvid]?.status !== 'ok') {
        recordRpLog(aadvid, 'sheet', 'error', 'Chưa có dữ liệu');
        recordRpLog(aadvid, 'summarySheet', 'error', 'Chưa có dữ liệu');
        showToast('❌ Chưa có dữ liệu — hãy bấm 🔄 Tải trước!');
        return;
    }
    await rpPushToSheets(aadvid);
    await rpPushSummaryToSheets(aadvid);
}

async function rpSheetsAll() {
    if (_batchRunning) return;
    _batchRunning = true;
    try {
        const allKeys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops[k]);
        if (!allKeys.length) { showToast('⚠️ Không có shop!'); return; }
        if (!confirm(`Đẩy dữ liệu ${allKeys.length} shop lên Google Sheets?\n(Sẽ tải mới dữ liệu trước khi gửi)`)) return;
        await _runBatchPerShop(allKeys, { zalo: false, sheet: true, tele: false }, 'Sheets');
    } catch(e) {
        console.error('[Stonk RP] rpSheetsAll error:', e);
        showToast(`❌ Lỗi: ${e.message}`);
    } finally { _batchRunning = false; }
}

async function rpSummarySheetsAll() {
    if (_batchRunning) return;
    _batchRunning = true;
    try {
        const allKeys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops[k]);
        if (!allKeys.length) { showToast('⚠️ Không có shop!'); return; }
        if (!confirm(`Đẩy tổng tháng của ${allKeys.length} shop vào tab Tổng?\n(Sẽ tải mới dữ liệu trước khi gửi)`)) return;
        await _runBatchPerShop(allKeys, { zalo: false, sheet: false, summarySheet: true, tele: false }, 'Tổng Sheet');
    } catch(e) {
        console.error('[Stonk RP] rpSummarySheetsAll error:', e);
        showToast(`❌ Lỗi: ${e.message}`);
    } finally { _batchRunning = false; }
}

async function rpSheetsBothAll() {
    if (_batchRunning) return;
    _batchRunning = true;
    try {
        const allKeys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops[k]);
        if (!allKeys.length) { showToast('⚠️ Không có shop!'); return; }
        if (!confirm(`Gửi Sheet đơn + Tổng Sheet cho ${allKeys.length} shop?\n(Sẽ tải mới dữ liệu trước khi gửi)`)) return;
        await _runBatchPerShop(allKeys, { zalo: false, sheet: true, summarySheet: true, tele: false }, 'Sheet đơn + Tổng Sheet');
    } catch(e) {
        console.error('[Stonk RP] rpSheetsBothAll error:', e);
        showToast(`❌ Lỗi: ${e.message}`);
    } finally { _batchRunning = false; }
}

// ===== TELEGRAM =====
async function rpDetectTelegramTopicId(aadvid) {
    const cfg = rpConfig[aadvid] || {};
    const token = (cfg.tgToken || DEFAULT_TG_TOKEN || '').trim();
    const chatId = String(cfg.tgChatId || DEFAULT_TG_CHAT_ID || '').trim();
    if (!token || !chatId) {
        showToast('⚠️ Cần nhập Bot Token và Chat ID trước');
        return;
    }

    showToast('🧭 Đang tìm Topic ID... Hãy gửi /id trong topic rồi bấm lại nếu chưa thấy');

    const updates = await new Promise((resolve) => {
        chrome.runtime.sendMessage(
            { action: 'poll_telegram', bot_token: token },
            (json) => resolve(json || { ok: false, error: 'no response' })
        );
    });

    if (!updates || !updates.ok) {
        const err = updates?.description || updates?.error || 'Không đọc được Telegram updates';
        showToast(`❌ ${err}`);
        return;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const candidates = (updates.result || [])
        .map(upd => upd.message || upd.edited_message)
        .filter(Boolean)
        .filter(msg => String(msg.chat?.id || '') === chatId)
        .filter(msg => !!msg.message_thread_id)
        .filter(msg => (nowSec - Number(msg.date || 0)) <= 1800)
        .filter(msg => {
            const text = String(msg.text || '').trim();
            return /^\/(?:id|chatid|stonkid|topicid)(?:@\w+)?(?:\s|$)/i.test(text) || !text.startsWith('/');
        })
        .sort((a, b) => Number(b.date || 0) - Number(a.date || 0));

    const match = candidates[0];
    if (!match) {
        showToast('⚠️ Chưa thấy topic gần đây trong group này. Hãy gửi /id trong đúng topic rồi bấm lại.');
        return;
    }

    if (!rpConfig[aadvid]) rpConfig[aadvid] = {};
    rpConfig[aadvid].tgThreadId = String(match.message_thread_id || '').trim();
    saveRpConfig();

    const card = document.getElementById('rp-card-' + aadvid);
    const input = card?.querySelector('.rp-tg-threadid');
    if (input) input.value = rpConfig[aadvid].tgThreadId;

    const shopName = (shops[aadvid] || {}).shopRealName || (shops[aadvid] || {}).name || aadvid;
    showToast(`✅ ${shopName}: Topic ID = ${rpConfig[aadvid].tgThreadId}`);
}

async function rpSendToTelegram(aadvid) {
    // Đảm bảo data mới và đã merge TK phụ (giống rpSendToZalo)
    const ok = await _ensureFreshData(aadvid, false);
    if (!ok) { showToast('❌ Bỏ qua — Lỗi tải dữ liệu'); return { ok: false, error: 'Lỗi tải dữ liệu' }; }
    const cfg = rpConfig[aadvid] || {};
    const token = cfg.tgToken || DEFAULT_TG_TOKEN;
    const msg   = rpAppendSenderSignature(buildReportMessage(aadvid), await rpGetSenderName());
    const targets = [];
    if (cfg.tgOn1 !== false && (cfg.tgChatId || DEFAULT_TG_CHAT_ID)) {
        targets.push({
            chatId: cfg.tgChatId || DEFAULT_TG_CHAT_ID,
            threadId: (cfg.tgThreadId || '').trim()
        });
    }
    if (cfg.tgOn2 !== false && cfg.tgChatId2) {
        targets.push({
            chatId: cfg.tgChatId2,
            threadId: ''
        });
    }

    if (!token || !targets.length) { 
        showToast('⚠️ Không có mục tiêu Telegram nào được chọn hoặc thiếu ID!'); 
        return { ok: false, error: 'Thiếu mục tiêu Telegram' }; 
    }

    recordRpLog(aadvid, 'tg', 'idle', `Đang gửi đến ${targets.length} nơi...`);
    let successCount = 0;
    const errors = [];
    
    for (const target of targets) {
        const chatId = target.chatId;
        const threadId = target.threadId;
        await new Promise((resolve) => {
            chrome.runtime.sendMessage(
                {
                    action: 'send_telegram',
                    bot_token: token,
                    chat_id: chatId.trim(),
                    message_thread_id: threadId || undefined,
                    text: msg,
                    parse_mode: 'HTML'
                },
                (json) => {
                    if (chrome.runtime.lastError) {
                        const err = chrome.runtime.lastError.message;
                        errors.push(err);
                        recordRpLog(aadvid, 'tg', 'error', `ID: ${maskStr(chatId,2)}${threadId ? ` / Topic ${threadId}` : ''} - ${err}`);
                    } else if (json && json.ok) {
                        successCount++;
                        recordRpLog(aadvid, 'tg', 'success', `ID: ${maskStr(chatId,2)}${threadId ? ` / Topic ${threadId}` : ''} - OK`);
                    } else {
                        const errMsg = json?.description || json?.error || 'Lỗi gửi';
                        errors.push(errMsg);
                        recordRpLog(aadvid, 'tg', 'error', `ID: ${maskStr(chatId,2)}${threadId ? ` / Topic ${threadId}` : ''} - ${errMsg}`);
                    }
                    resolve();
                }
            );
        });
        // Delay 300ms giữa các ID để tránh spam
        await new Promise(r => setTimeout(r, 300));
    }
    
    if (successCount === targets.length) {
        const _vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
        rpSentToday[aadvid + '_tg'] = _vnNow.toLocaleDateString('en-CA');
        chrome.storage.local.set({ stonk_rp_sent: rpSentToday });
        showToast(`✅ Telegram: ${(shops[aadvid]||{}).shopRealName || (shops[aadvid]||{}).name}`);
        return { ok: true, successCount, attemptedCount: targets.length, errors: [] };
    }
    const partial = successCount > 0;
    showToast(`${partial ? '⚠️' : '❌'} Telegram ${successCount}/${targets.length}: ${errors.join(' | ') || 'Gửi thất bại'}`);
    return { ok: false, partial, successCount, attemptedCount: targets.length, errors };
}
async function rpTelegramAll() {
    if (_batchRunning) return;
    _batchRunning = true;
    try {
        const allKeys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops[k]);
        if (!allKeys.length) { showToast('⚠️ Không có shop!'); return; }
        if (!confirm(`Gửi Telegram cho ${allKeys.length} shop?\n(Sẽ tải mới dữ liệu trước khi gửi)`)) return;
        await _runBatchPerShop(allKeys, { zalo: false, sheet: false, tele: true }, 'Telegram');
    } catch(e) {
        console.error('[Stonk RP] rpTelegramAll error:', e);
        showToast(`❌ Lỗi: ${e.message}`);
    } finally { _batchRunning = false; }
}

// ===== CORE: PER-SHOP BATCH (đúng thứ tự: 1 shop → all channels → next shop) =====
async function _runBatchPerShop(keys, channels, label) {
    const delay = rpBatchDelay > 0 ? rpBatchDelay * 1000 : 1000;
    setStatus(`🚀 Batch ${label}: ${keys.length} shop...`);

    // Set manual batch lock để scheduler không chen ngang
    await new Promise(r => chrome.storage.local.set({
        stonk_manual_batch_lock: { running: true, startedAt: Date.now(), total: keys.length, label }
    }, r));

    try {
        for (let i = 0; i < keys.length; i++) {
            const k = keys[i];
            const shopName = (shops[k]||{}).shopRealName || (shops[k]||{}).name || k;
            setStatus(`⏳ [${i+1}/${keys.length}] Load data: ${shopName}...`);

            // BƯỚC 1: Load data mới (bắt buộc)
            recordRpLog(k, 'zalo', 'idle', '⏳ Đang tải dữ liệu...');
            recordRpLog(k, 'sheet', 'idle', '⏳ Đang tải dữ liệu...');
            recordRpLog(k, 'summarySheet', 'idle', '⏳ Đang tải dữ liệu...');
            recordRpLog(k, 'tg', 'idle', '⏳ Đang tải dữ liệu...');
            const ok = await _ensureFreshData(k, true);

            if (!ok) {
                if (channels.zalo)  recordRpLog(k, 'zalo',  'error', '❌ Lỗi tải data');
                if (channels.sheet) recordRpLog(k, 'sheet', 'error', '❌ Lỗi tải data');
                if (channels.summarySheet) recordRpLog(k, 'summarySheet', 'error', '❌ Lỗi tải data');
                if (channels.tele)  recordRpLog(k, 'tg',    'error', '❌ Lỗi tải data');
                showToast(`⚠️ Bỏ qua ${shopName} — lỗi tải data`);
            } else {
                setStatus(`⏳ [${i+1}/${keys.length}] Gửi: ${shopName}...`);

                // BƯỚC 2: Gửi từng kênh tuần tự TRONG CÙNG SHOP
                if (channels.zalo) {
                    const cfg = rpConfig[k] || {};
                    if (cfg.groupId || cfg.zaloUserId) {
                        await rpSendToZalo(k, buildReportMessage(k));
                    } else { recordRpLog(k, 'zalo', 'idle', '— Không có Group/User ID'); }
                }

                if (channels.sheet) await rpPushToSheets(k);
                if (channels.summarySheet) await rpPushSummaryToSheets(k);

                if (channels.tele) {
                    await rpSendToTelegram(k);
                    await new Promise(r => setTimeout(r, 500));
                }
            }

            if (i < keys.length - 1 && delay > 0)
                await new Promise(r => setTimeout(r, delay));
        }
        setStatus(`✅ Hoàn tất ${label}!`);
        setTimeout(() => setStatus('Sẵn sàng'), 5000);
    } finally {
        // LUÔN clear lock kể cả khi lỗi giữa chừng
        chrome.storage.local.remove('stonk_manual_batch_lock');
    }
}

async function rpAutoTelegramRun(aadvid) {
    const cfg = rpConfig[aadvid] || {};
    const tokenToUse  = cfg.tgToken || DEFAULT_TG_TOKEN;
    const chatIdToUse = cfg.tgChatId || DEFAULT_TG_CHAT_ID;
    if (!tokenToUse || !chatIdToUse) {
        recordRpLog(aadvid, 'tg', 'error', 'Thiếu Token/ChatID');
        return;
    }
    showToast(`⏰ Auto Telegram: ${(shops[aadvid]||{}).name || aadvid}...`);
    recordRpLog(aadvid, 'tg', 'idle', 'Đang load dữ liệu mới...');
    await _ensureFreshData(aadvid, true);
    if (rpData[aadvid].status !== 'ok') {
        recordRpLog(aadvid, 'tg', 'error', 'Lỗi tải dữ liệu');
        return;
    }
    await rpSendToTelegram(aadvid);
}

// ===== BOOTSTRAP =====
document.addEventListener('DOMContentLoaded', () => { setTimeout(initReportTab, 250); });

// Reload logs từ storage (để nhận cập nhật từ background alarm)
function rpPollBackgroundLogs() {
    chrome.storage.local.get('stonk_rp_logs', d => {
        const newLogs = d.stonk_rp_logs || {};
        let changed = false;
        Object.keys(newLogs).forEach(av => {
            const old = rpLogs[av] || {};
            const neo = newLogs[av] || {};
            ['zalo','sheet','summarySheet','tg'].forEach(ch => {
                if (neo[ch] && JSON.stringify(neo[ch]) !== JSON.stringify(old[ch])) changed = true;
            });
        });
        if (changed) {
            rpLogs = newLogs;
            // Refresh tất cả cards để hiển thị log mới nhất từ background
            const keys = (typeof shopOrder !== 'undefined' ? shopOrder : []).filter(k => shops && shops[k]);
            keys.forEach(k => refreshRpCard(k));
        }
    });
}
// Poll mỗi 15 giây để cập nhật log từ background khi popup đang mở
setInterval(rpPollBackgroundLogs, 15000);

// ═══════════════════════════════════════════════════
// TÌM KIẾM SHOP TRONG TAB REPORT
// ═══════════════════════════════════════════════════
function rpFilterShops(query) {
    const q = (query || '').trim().toLowerCase();
    const cards = document.querySelectorAll('#rp-shop-list .shop-card');
    let visible = 0;
    cards.forEach(card => {
        const name = (card.dataset.shopName || card.querySelector('.rp-shop-name')?.textContent || '').toLowerCase();
        const match = !q || name.includes(q);
        card.style.display = match ? '' : 'none';
        if (match) visible++;
    });
    const countEl = document.getElementById('rp-search-count');
    if (countEl) {
        countEl.textContent = q ? `${visible}/${cards.length} shop` : `${cards.length} shop`;
        countEl.style.color = (q && visible === 0) ? '#f87171' : '#64748b';
    }
}
