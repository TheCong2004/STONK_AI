const STONK_DEFAULT_SYNC_URL = 'https://sync.stonkagency.vn';
const STONK_CLIENT_VERSION = '56.5.1';
const STONK_UPDATE_URL = 'https://gmv.stonkagency.vn/';
const STONK_RENEW_URL = 'https://zalo.me/g/3trx1z5sfruwwxeumtum';
const STONK_AUTH_STORAGE_KEY = 'stonk_v30_auth';
const STONK_LICENSE_DAILY_ALARM = 'stonk_license_daily_check';
const STONK_ADS_PAYMENT_URL = 'https://ads.tiktok.com/i18n/account/payment';
const STONK_ADS_HOME_URL = 'https://ads.tiktok.com/i18n/home';
const STONK_ADS_WARMUP_SESSION_KEY = 'stonk_ads_cookie_warmup_opened_this_profile_v1';
const STONK_TIKTOK_MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const STONK_TIKTOK_FETCH_UA_RULE_ID = 420001;
const STONK_TIKTOK_POPUP_UA_RULE_ID = 420002;
const STONK_CURRENCY_CONFIG_KEY = 'stonk_currency_config_v1';
const STONK_CURRENCY_ALARM = 'stonk_currency_rates_refresh_24h';
const STONK_VCB_RATES_URL = 'https://portal.vietcombank.com.vn/Usercontrols/TVPortal.TyGia/pXML.aspx';
const STONK_OPEN_ER_RATES_URL = 'https://open.er-api.com/v6/latest/USD';
const STONK_FXRATES_URL = 'https://api.fxratesapi.com/latest?base=USD';
let bgAdsWarmupProfileFallback = false;
let bgAdsWarmupInFlight = null;
const bgTikTokProductInFlight = new Map();
const bgTikTokProductMissUntil = new Map();
const bgTikTokProductCache = new Map();
let bgTikTokFetchUaReady = false;
let bgCookieMutationQueue = Promise.resolve();
let bgCookieMutationDepth = 0;
let bgSenderNameCache = '';

// Global cache for fetches (5-minute TTL)
const bgFetchCache = {};

const STONK_DEFAULT_CURRENCY_CONFIG = {
    enabled: true,
    targetCurrency: 'VND',
    autoUpdateEveryHours: 24,
    primaryProvider: 'vietcombank',
    fallbackProviders: ['open_er_api', 'fxratesapi'],
    vcbRateType: 'Transfer',
    lastFetchedAt: 0,
    rates: { VND: 1 },
    providerRates: {
        vietcombank: {},
        open_er_api: {},
        fxratesapi: {}
    },
    providerMeta: {},
    manualRates: {},
    fallbackRates: { VND: 1, USD: 26300 }
};

function bgCurrencyCode(value, fallback = 'VND') {
    if ((value === undefined || value === null || String(value).trim() === '') && fallback === '') return '';
    const code = String(value || fallback || 'VND').trim().toUpperCase();
    return /^[A-Z0-9]{2,8}$/.test(code) ? code : 'VND';
}

function bgParseRateNumber(value) {
    const raw = String(value ?? '').trim();
    if (!raw || raw === '-') return 0;
    const cleaned = raw.replace(/[^\d,.-]/g, '').replace(/,/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
}

function bgMergeCurrencyConfig(raw = {}) {
    return {
        ...STONK_DEFAULT_CURRENCY_CONFIG,
        ...(raw || {}),
        targetCurrency: 'VND',
        autoUpdateEveryHours: Math.max(1, Number(raw?.autoUpdateEveryHours || STONK_DEFAULT_CURRENCY_CONFIG.autoUpdateEveryHours) || 24),
        vcbRateType: ['Buy', 'Transfer', 'Sell'].includes(raw?.vcbRateType) ? raw.vcbRateType : 'Transfer',
        rates: { ...STONK_DEFAULT_CURRENCY_CONFIG.rates, ...(raw?.rates || {}) },
        providerRates: {
            vietcombank: { ...(raw?.providerRates?.vietcombank || {}) },
            open_er_api: { ...(raw?.providerRates?.open_er_api || {}) },
            fxratesapi: { ...(raw?.providerRates?.fxratesapi || {}) }
        },
        providerMeta: { ...(raw?.providerMeta || {}) },
        manualRates: { ...(raw?.manualRates || {}) },
        fallbackRates: { ...STONK_DEFAULT_CURRENCY_CONFIG.fallbackRates, ...(raw?.fallbackRates || {}) }
    };
}

async function bgGetCurrencyConfig() {
    const store = await chrome.storage.local.get(STONK_CURRENCY_CONFIG_KEY).catch(() => ({}));
    return bgMergeCurrencyConfig(store?.[STONK_CURRENCY_CONFIG_KEY] || {});
}

async function bgSaveCurrencyConfig(config) {
    const normalized = bgMergeCurrencyConfig(config || {});
    await chrome.storage.local.set({ [STONK_CURRENCY_CONFIG_KEY]: normalized });
    bgEnsureCurrencyAlarm(normalized).catch(() => {});
    return normalized;
}

function bgXmlAttr(tag, attr) {
    const re = new RegExp(`${attr}\\s*=\\s*"([^"]*)"`, 'i');
    return String(tag || '').match(re)?.[1] || '';
}

function bgParseVietcombankRates(xmlText = '') {
    const rates = {};
    const rows = String(xmlText || '').match(/<Exrate\s+[^>]*\/>/gi) || [];
    rows.forEach(row => {
        const code = bgCurrencyCode(bgXmlAttr(row, 'CurrencyCode'), '');
        if (!code) return;
        const buy = bgParseRateNumber(bgXmlAttr(row, 'Buy'));
        const transfer = bgParseRateNumber(bgXmlAttr(row, 'Transfer'));
        const sell = bgParseRateNumber(bgXmlAttr(row, 'Sell'));
        rates[code] = {
            Buy: buy,
            Transfer: transfer || buy || sell,
            Sell: sell || transfer || buy
        };
    });
    rates.VND = { Buy: 1, Transfer: 1, Sell: 1 };
    const dateTime = String(xmlText || '').match(/<DateTime>([^<]+)<\/DateTime>/i)?.[1] || '';
    return { rates, dateTime };
}

async function bgFetchTextWithTimeout(url, timeoutMs = 12000) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timer = null;
    try {
        if (controller) timer = setTimeout(() => controller.abort(), timeoutMs);
        const response = await fetch(url, { cache: 'no-store', ...(controller ? { signal: controller.signal } : {}) });
        return { ok: response.ok, status: response.status, text: await response.text() };
    } catch (error) {
        return { ok: false, status: 0, text: '', error: error?.message || String(error) };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

async function bgFetchJsonForRates(url, timeoutMs = 12000) {
    const res = await bgFetchTextWithTimeout(url, timeoutMs);
    if (!res.ok) return { ok: false, error: res.error || `HTTP ${res.status}` };
    try {
        return { ok: true, json: JSON.parse(res.text) };
    } catch (error) {
        return { ok: false, error: error?.message || 'json_parse_failed' };
    }
}

function bgRateFromUsdBaseRates(currency, rates = {}) {
    const code = bgCurrencyCode(currency);
    if (code === 'VND') return 1;
    const vnd = Number(rates.VND || 0);
    const from = Number(rates[code] || 0);
    return vnd > 0 && from > 0 ? vnd / from : 0;
}

function bgResolveCurrencyRate(config, currency) {
    const cfg = bgMergeCurrencyConfig(config || {});
    const code = bgCurrencyCode(currency);
    if (code === 'VND') return { rate: 1, source: 'native' };
    const manual = Number(cfg.manualRates?.[code] || 0);
    if (manual > 0) return { rate: manual, source: 'manual' };
    const vcbRow = cfg.providerRates?.vietcombank?.[code];
    const vcbRate = Number(vcbRow?.[cfg.vcbRateType] || vcbRow?.Transfer || 0);
    if (vcbRate > 0) return { rate: vcbRate, source: 'vietcombank' };
    const openRate = bgRateFromUsdBaseRates(code, cfg.providerRates?.open_er_api || {});
    if (openRate > 0) return { rate: openRate, source: 'open_er_api' };
    const fxRate = bgRateFromUsdBaseRates(code, cfg.providerRates?.fxratesapi || {});
    if (fxRate > 0) return { rate: fxRate, source: 'fxratesapi' };
    const fallback = Number(cfg.fallbackRates?.[code] || 0);
    if (fallback > 0) return { rate: fallback, source: 'fallback' };
    return { rate: 0, source: 'missing' };
}

function bgBuildEffectiveVndRates(config) {
    const cfg = bgMergeCurrencyConfig(config || {});
    const codes = new Set(['VND', 'USD']);
    [cfg.manualRates, cfg.fallbackRates].forEach(map => Object.keys(map || {}).forEach(code => codes.add(bgCurrencyCode(code))));
    Object.keys(cfg.providerRates?.vietcombank || {}).forEach(code => codes.add(bgCurrencyCode(code)));
    Object.keys(cfg.providerRates?.open_er_api || {}).forEach(code => codes.add(bgCurrencyCode(code)));
    Object.keys(cfg.providerRates?.fxratesapi || {}).forEach(code => codes.add(bgCurrencyCode(code)));
    const out = {};
    codes.forEach(code => {
        const resolved = bgResolveCurrencyRate(cfg, code);
        if (resolved.rate > 0) out[code] = resolved.rate;
    });
    out.VND = 1;
    return out;
}

async function bgRefreshCurrencyRates(options = {}) {
    const force = !!options.force;
    let config = await bgGetCurrencyConfig();
    const now = Date.now();
    const maxAgeMs = Math.max(1, Number(config.autoUpdateEveryHours) || 24) * 60 * 60 * 1000;
    if (!force && config.lastFetchedAt && (now - config.lastFetchedAt < maxAgeMs)) {
        return { ok: true, skipped: true, config, message: 'cache_valid' };
    }

    const next = bgMergeCurrencyConfig(config);
    const providerMeta = { ...(next.providerMeta || {}) };
    const providerRates = {
        vietcombank: { ...(next.providerRates?.vietcombank || {}) },
        open_er_api: { ...(next.providerRates?.open_er_api || {}) },
        fxratesapi: { ...(next.providerRates?.fxratesapi || {}) }
    };
    const errors = [];

    const hasVcbRates = Object.keys(providerRates.vietcombank || {}).length > 0;
    const shouldFetchVcb = !hasVcbRates || !providerMeta.vietcombank?.fetchedAt || (now - providerMeta.vietcombank.fetchedAt > 5 * 60 * 1000);
    if (shouldFetchVcb) {
        const vcb = await bgFetchTextWithTimeout(STONK_VCB_RATES_URL, 12000);
        if (vcb.ok && vcb.text) {
            const parsed = bgParseVietcombankRates(vcb.text);
            providerRates.vietcombank = parsed.rates;
            providerMeta.vietcombank = { ok: true, fetchedAt: now, dateTime: parsed.dateTime, source: STONK_VCB_RATES_URL };
        } else {
            errors.push(`vietcombank:${vcb.error || vcb.status || 'failed'}`);
            providerMeta.vietcombank = { ...(providerMeta.vietcombank || {}), ok: false, lastError: vcb.error || `HTTP ${vcb.status}`, failedAt: now };
        }
    }

    const [openRes, fxRes] = await Promise.all([
        bgFetchJsonForRates(STONK_OPEN_ER_RATES_URL, 12000),
        bgFetchJsonForRates(STONK_FXRATES_URL, 12000)
    ]);
    if (openRes.ok && openRes.json?.rates) {
        providerRates.open_er_api = openRes.json.rates;
        providerMeta.open_er_api = {
            ok: true,
            fetchedAt: now,
            base: openRes.json.base_code || 'USD',
            dateTime: openRes.json.time_last_update_utc || '',
            source: STONK_OPEN_ER_RATES_URL
        };
    } else {
        errors.push(`open_er_api:${openRes.error || 'failed'}`);
        providerMeta.open_er_api = { ...(providerMeta.open_er_api || {}), ok: false, lastError: openRes.error || 'failed', failedAt: now };
    }
    if (fxRes.ok && fxRes.json?.rates) {
        providerRates.fxratesapi = fxRes.json.rates;
        providerMeta.fxratesapi = {
            ok: true,
            fetchedAt: now,
            base: fxRes.json.base || 'USD',
            dateTime: fxRes.json.date || '',
            source: STONK_FXRATES_URL
        };
    } else {
        errors.push(`fxratesapi:${fxRes.error || 'failed'}`);
        providerMeta.fxratesapi = { ...(providerMeta.fxratesapi || {}), ok: false, lastError: fxRes.error || 'failed', failedAt: now };
    }

    next.providerRates = providerRates;
    next.providerMeta = providerMeta;
    next.lastFetchedAt = now;
    next.rates = bgBuildEffectiveVndRates(next);
    config = await bgSaveCurrencyConfig(next);
    return { ok: errors.length < 3, errors, config };
}

function bgConvertMoneyToVnd(amount, currency, config, warnings = [], label = '') {
    const value = Number(amount || 0);
    const code = bgCurrencyCode(currency);
    if (!Number.isFinite(value) || value === 0 || code === 'VND') {
        return { value: Number.isFinite(value) ? value : 0, currency: code, rate: 1, source: 'native', converted: false };
    }
    const resolved = bgResolveCurrencyRate(config, code);
    if (!(resolved.rate > 0)) {
        if (value > 0) warnings.push(`Thiếu tỷ giá ${code}${label ? ` (${label})` : ''}`);
        return { value: 0, currency: code, rate: 0, source: 'missing', converted: false, missing: true, original: value };
    }
    return {
        value: value * resolved.rate,
        currency: code,
        rate: resolved.rate,
        source: resolved.source,
        converted: true,
        original: value
    };
}

function bgMoneyAmount(raw) {
    if (raw == null || raw === '') return 0;
    if (typeof raw === 'number') return raw;
    if (typeof raw === 'string') {
        if (raw.trim().startsWith('{')) {
            try {
                const parsed = JSON.parse(raw);
                return bgMoneyAmount(parsed);
            } catch (_) {}
        }
        return Number(raw) || 0;
    }
    if (typeof raw === 'object') {
        return Number(raw.amount ?? raw.value ?? raw.amount_value ?? raw.display_amount ?? 0) || 0;
    }
    return 0;
}

function bgMoneyCurrency(raw, fallback = 'VND') {
    const emptyFallback = fallback === '';
    if (!raw || typeof raw !== 'object') return bgCurrencyCode(fallback, emptyFallback ? '' : 'VND');
    const directCurrency = typeof raw.currency === 'object'
        ? (raw.currency.currency || raw.currency.code || raw.currency.currency_code || '')
        : raw.currency;
    return bgCurrencyCode(
        directCurrency ||
        raw.currency_code ||
        raw.currencyCode ||
        raw.currency_format?.code ||
        fallback,
        emptyFallback ? '' : 'VND'
    );
}

function bgInferShopCurrency(shop = {}, fallback = 'VND') {
    const explicit = shop.shopCurrency || shop.currency || shop.currency_code || shop.currencyCode;
    if (explicit) return bgCurrencyCode(explicit);
    const region = String(shop.shopRegion || shop.shop_region || shop.region || shop.country || '').trim().toUpperCase();
    const byRegion = {
        VN: 'VND',
        US: 'USD',
        TH: 'THB',
        SG: 'SGD',
        MY: 'MYR',
        PH: 'PHP',
        ID: 'IDR'
    };
    return bgCurrencyCode(byRegion[region] || fallback || 'VND');
}

function bgInferAdsCurrency(shop = {}, fallback = '') {
    const explicit = shop.adsCurrency || shop.adCurrency || shop.ads_currency || shop.accountCurrency || shop.account_currency;
    if (explicit) return bgCurrencyCode(explicit, fallback);
    return bgCurrencyCode(fallback || '', '');
}

function bgParseTimezoneOffsetMinutes(value, fallbackMinutes = 7 * 60) {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.max(-14 * 60, Math.min(14 * 60, value));
    const raw = String(value || '').trim();
    if (!raw) return fallbackMinutes;
    const seconds = raw.match(/^([+-]?\d{1,2})$/);
    if (seconds) {
        const n = Number(seconds[1]);
        if (Math.abs(n) <= 14) return n * 60;
    }
    const match = raw.match(/(?:UTC|GMT)?\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?/i);
    if (match) {
        const sign = match[1] === '-' ? -1 : 1;
        const hours = Math.min(14, Number(match[2]) || 0);
        const minutes = Math.min(59, Number(match[3] || 0) || 0);
        return sign * (hours * 60 + minutes);
    }
    return fallbackMinutes;
}

function bgFormatTimezoneOffset(minutes = 7 * 60) {
    const n = bgParseTimezoneOffsetMinutes(minutes, 7 * 60);
    const sign = n < 0 ? '-' : '+';
    const abs = Math.abs(n);
    return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

function bgDateKeyForOffset(baseDate, offsetMinutes, addDays = 0) {
    const local = new Date(baseDate.getTime() + offsetMinutes * 60 * 1000);
    const shifted = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + addDays));
    return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

function bgDateContextForOffset(offsetMinutes = 7 * 60, now = new Date(), lagDays = 0) {
    const offset = bgParseTimezoneOffsetMinutes(offsetMinutes, 7 * 60);
    const lag = Math.max(0, Math.min(7, Number(lagDays) || 0));
    const today = bgDateKeyForOffset(now, offset, -lag);
    const yesterday = bgDateKeyForOffset(now, offset, -lag - 1);
    const tomorrow = bgDateKeyForOffset(now, offset, -lag + 1);
    const dayBeforeYesterday = bgDateKeyForOffset(now, offset, -lag - 2);
    const start7 = bgDateKeyForOffset(now, offset, -lag - 6);
    const start7Legacy = bgDateKeyForOffset(now, offset, -lag - 7);
    const compare7Start = bgDateKeyForOffset(now, offset, -lag - 13);
    const monthStart = today.slice(0, 8) + '01';
    return { offset, label: bgFormatTimezoneOffset(offset), lagDays: lag, today, yesterday, tomorrow, dayBeforeYesterday, start7, start7Legacy, compare7Start, monthStart };
}

function bgInferAdsTimezone(shop = {}, fallback = '') {
    const explicit = shop.adsTimezone || shop.adTimezone || shop.accountTimezone || shop.account_timezone || shop.timezone || shop.timezoneOffset || shop.timezone_offset;
    if (explicit !== undefined && explicit !== null && String(explicit).trim() !== '') {
        return bgFormatTimezoneOffset(bgParseTimezoneOffsetMinutes(explicit, bgParseTimezoneOffsetMinutes(fallback || 'UTC+07:00')));
    }
    const currency = bgInferAdsCurrency(shop, '');
    if (currency === 'USD') return 'UTC-05:00';
    if (currency === 'VND') return 'UTC+07:00';
    return fallback ? bgFormatTimezoneOffset(bgParseTimezoneOffsetMinutes(fallback, 7 * 60)) : 'UTC+07:00';
}

function bgInferAdsDateLagDays(shop = {}, fallback = null) {
    const explicit = shop.adsDateLagDays ?? shop.adDateLagDays ?? shop.dateLagDays ?? shop.ads_date_lag_days ?? shop.dataLagDays;
    if (explicit !== undefined && explicit !== null && String(explicit).trim() !== '') {
        return Math.max(0, Math.min(7, Number(explicit) || 0));
    }
    if (fallback !== null && fallback !== undefined && String(fallback).trim() !== '') {
        return Math.max(0, Math.min(7, Number(fallback) || 0));
    }
    return bgInferAdsCurrency(shop, '') === 'USD' ? 1 : 0;
}

function bgApplyMoneyConversion(row, field, currency, config, warnings, label, metaBucket) {
    if (!row || row[field] == null) return;
    const original = Number(row[field] || 0);
    const converted = bgConvertMoneyToVnd(original, currency, config, warnings, label);
    row[field] = converted.value;
    if (converted.converted || converted.missing) {
        row[`${field}Original`] = converted.original;
        row[`${field}Currency`] = converted.currency;
        row[`${field}Rate`] = converted.rate;
        row[`${field}RateSource`] = converted.source;
        if (metaBucket) {
            metaBucket.push({
                label,
                field,
                currency: converted.currency,
                original: converted.original,
                rate: converted.rate,
                source: converted.source,
                missing: !!converted.missing
            });
        }
    }
}

function bgRecomputeAdsRoi(row) {
    if (!row) return;
    const cost = Number(row.cost || 0);
    const gmv = Number(row.gmv || 0);
    row.roi = cost > 0 ? parseFloat((gmv / cost).toFixed(2)) : 0;
}

function bgNormalizeReportCurrencyData(data = {}, shop = {}, config = null) {
    const cfg = bgMergeCurrencyConfig(config || STONK_DEFAULT_CURRENCY_CONFIG);
    if (cfg.enabled === false) return data;
    const warnings = [];
    const conversions = [];
    const shopCurrency = bgCurrencyCode(data.shopCurrency || bgInferShopCurrency(shop, 'VND'));
    const adsCurrency = bgCurrencyCode(data.adsCurrency || shop.adsCurrency || data.currency || shop.currency || 'VND');

    ['today', 'yesterday', 'stats7d', 'monthly'].forEach(field => {
        if (data[field]) {
            data[field].currency = bgCurrencyCode(data[field].currency || shopCurrency);
            bgApplyMoneyConversion(data[field], 'revenue', data[field].currency, cfg, warnings, `${field}.revenue`, conversions);
        }
    });
    (data.dailyStats || []).forEach(row => {
        row.currency = bgCurrencyCode(row.currency || shopCurrency);
        bgApplyMoneyConversion(row, 'revenue', row.currency, cfg, warnings, `dailyStats.${row.date || ''}.revenue`, conversions);
    });

    ['adsToday', 'adsYesterday', 'ads7d', 'adsMonth'].forEach(field => {
        if (data[field]) {
            data[field].currency = bgCurrencyCode(data[field].currency || adsCurrency);
            bgApplyMoneyConversion(data[field], 'cost', data[field].currency, cfg, warnings, `${field}.cost`, conversions);
            bgApplyMoneyConversion(data[field], 'gmv', data[field].currency, cfg, warnings, `${field}.gmv`, conversions);
            bgRecomputeAdsRoi(data[field]);
        }
    });
    (data.dailyAds || []).forEach(row => {
        row.currency = bgCurrencyCode(row.currency || adsCurrency);
        bgApplyMoneyConversion(row, 'cost', row.currency, cfg, warnings, `dailyAds.${row.date || ''}.cost`, conversions);
        bgApplyMoneyConversion(row, 'gmv', row.currency, cfg, warnings, `dailyAds.${row.date || ''}.gmv`, conversions);
        bgRecomputeAdsRoi(row);
    });

    ['balance', 'credit', 'threshold', 'thresholdSpent'].forEach(field => {
        if (data[field] != null) bgApplyMoneyConversion(data, field, bgCurrencyCode(data.currency || adsCurrency), cfg, warnings, `account.${field}`, conversions);
    });
    (data.campaigns || []).forEach((campaign, idx) => {
        const currency = bgCurrencyCode(campaign.currency || adsCurrency);
        ['cost', 'gmv', 'budget', 'billedCost'].forEach(field => bgApplyMoneyConversion(campaign, field, currency, cfg, warnings, `campaign.${idx}.${field}`, conversions));
        const cost = Number(campaign.cost || 0);
        const gmv = Number(campaign.gmv || 0);
        campaign.roi = cost > 0 ? (gmv / cost).toFixed(2) : '0';
    });
    data.currency = 'VND';
    data.adsCurrency = 'VND';
    data.shopCurrency = 'VND';
    data._currency = {
        target: 'VND',
        originalShopCurrency: shopCurrency,
        originalAdsCurrency: adsCurrency,
        conversions,
        warnings: Array.from(new Set(warnings)),
        ratesUpdatedAt: cfg.lastFetchedAt || 0,
        vcbRateType: cfg.vcbRateType || 'Transfer'
    };
    if (warnings.length) {
        data._warnCurrency = Array.from(new Set(warnings)).join(' | ');
    }
    return data;
}

async function bgEnsureCurrencyAlarm(config = null) {
    const cfg = config ? bgMergeCurrencyConfig(config) : await bgGetCurrencyConfig().catch(() => STONK_DEFAULT_CURRENCY_CONFIG);
    const periodInMinutes = Math.max(1, Number(cfg.autoUpdateEveryHours) || 24) * 60;
    const current = await chrome.alarms.get(STONK_CURRENCY_ALARM).catch(() => null);
    if (!current || Number(current.periodInMinutes || 0) !== periodInMinutes) {
        await chrome.alarms.create(STONK_CURRENCY_ALARM, { periodInMinutes });
    }
    return current || await chrome.alarms.get(STONK_CURRENCY_ALARM).catch(() => null);
}

async function bgHasActiveTikTokTabs() {
    return new Promise(resolve => {
        chrome.tabs.query({ url: ['*://*.tiktok.com/*', '*://*.byteoversea.com/*'] }, tabs => {
            if (chrome.runtime.lastError) {
                resolve(false);
            } else {
                resolve(tabs && tabs.length > 0);
            }
        });
    });
}


async function bgFetchResponseOnce(url, options = {}, timeoutMs = 15000) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timer = null;
    try {
        if (controller) timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || 15000));
        const response = await fetch(url, { ...options, ...(controller ? { signal: controller.signal } : {}) });
        let json = {};
        let text = '';
        try {
            text = await response.text();
            if (text) json = JSON.parse(text);
        } catch (_) {
            json = {};
        }
        return { ok: response.ok, status: response.status, json, text };
    } catch (error) {
        const timedOut = error?.name === 'AbortError';
        return {
            ok: false,
            status: 0,
            json: {},
            text: '',
            timedOut,
            error: timedOut ? `Timeout sau ${Math.round((Number(timeoutMs) || 15000) / 1000)}s` : (error?.message || String(error))
        };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

async function bgGetSenderName() {
    if (bgSenderNameCache) return bgSenderNameCache;
    try {
        const store = await chrome.storage.local.get(STONK_AUTH_STORAGE_KEY);
        const auth = store?.[STONK_AUTH_STORAGE_KEY] || {};
        bgSenderNameCache = String(auth.username || auth.display || '').trim();
    } catch (_) {
        bgSenderNameCache = '';
    }
    return bgSenderNameCache;
}

function bgAppendSenderSignature(message, senderName) {
    const text = String(message || '').replace(/\s+$/, '');
    const name = String(senderName || '').trim();
    if (!name) return text;
    const tail = text.split('\n').slice(-4).join('\n');
    if (/Người gửi\s*:/i.test(tail)) return text;
    return `${text}\n\nNgười gửi: ${name}`;
}

function bgAppendSenderSignatureToLastMessage(messages, senderName) {
    const list = Array.isArray(messages) ? [...messages] : [];
    if (!list.length) return list;
    list[list.length - 1] = bgAppendSenderSignature(list[list.length - 1], senderName);
    return list;
}

function bgDashboardRequiredError(reason = 'cookie_mutation') {
    const error = new Error('Mở Quản Lý Đa Shop để thao tác cookie');
    error.code = 'DASHBOARD_REQUIRED_COOKIE_GUARD';
    error.reason = reason;
    return error;
}

async function bgIsDashboardOpen() {
    const dashboardUrl = chrome.runtime.getURL('pages/dashboard.html');
    const tabs = await chrome.tabs.query({});
    return (tabs || []).some(tab => tab?.id && String(tab.url || '').startsWith(dashboardUrl));
}

async function bgRequireDashboardOpen(reason = 'cookie_mutation') {
    if (await bgIsDashboardOpen()) return true;
    console.warn('[Stonk BG] Cookie guard blocked:', reason, 'dashboard_not_open');
    throw bgDashboardRequiredError(reason);
}

async function bgAcquireCookieMutationLease(reason, shop) {
    let releaseQueue;
    const lock = new Promise(resolve => { releaseQueue = resolve; });
    const previous = bgCookieMutationQueue;
    bgCookieMutationQueue = previous.then(() => lock, () => lock);
    await previous.catch(() => {});
    
    // Check if user has active/open TikTok tabs before starting mutation
    if (await bgHasActiveTikTokTabs()) {
        releaseQueue();
        throw new Error('tiktok_tab_active');
    }

    try {
        await bgRequireDashboardOpen(reason);
    } catch (error) {
        releaseQueue();
        throw error;
    }
    
    // Outermost lease: backup current browser cookies
    let backupCookies = [];
    if (bgCookieMutationDepth === 0) {
        try {
            backupCookies = await bgCollectTikTokCookiesSafe();
            console.log(`[Stonk BG] Outermost lease acquired: backed up ${backupCookies.length} current cookies`);
        } catch (e) {
            console.warn('[Stonk BG] Outermost lease backup failed:', e);
        }
    }

    bgCookieMutationDepth++;
    console.log('[Stonk BG] Cookie lease acquired:', reason, shop?.name || bgCanonicalShopId(shop) || '');
    let released = false;
    return async () => {
        if (released) return;
        released = true;
        bgCookieMutationDepth = Math.max(0, bgCookieMutationDepth - 1);
        
        // Outermost lease exit: restore original browser cookies by overwriting
        // V56.5.1 FIX: Do NOT call cleanTikTokCookies() before restore.
        // If restore fails midway, browser keeps last shop's cookies instead of empty.
        if (bgCookieMutationDepth === 0 && backupCookies && backupCookies.length > 0) {
            try {
                bgCookieMutationDepth = 1; // Temporarily bypass depth check for restoration
                let restored = 0;
                for (let c of backupCookies) {
                    if (await bgSetTikTokCookie(c)) restored++;
                }
                bgCookieMutationDepth = 0;
                console.log(`[Stonk BG] Outermost lease released: restored ${restored}/${backupCookies.length} user session cookies (overwrite mode)`);
            } catch (e) {
                bgCookieMutationDepth = 0;
                console.warn('[Stonk BG] Outermost lease restore failed:', e);
            }
        }
        
        releaseQueue();
        console.log('[Stonk BG] Cookie lease released:', reason);
    };
}

async function bgRunCookieMutation(reason, shop, fn) {
    const release = await bgAcquireCookieMutationLease(reason, shop);
    try {
        return await fn();
    } finally {
        release();
    }
}

try {
    importScripts('../vendor/stonk_video/assets/index.ts-CgfWn4EP.js');
    console.log('[Stonk BG] Video tools loaded');
} catch (e) {
    console.warn('[Stonk BG] Video tools failed to load:', e?.message || e);
}

function bgFirstText(...values) {
    for (const value of values) {
        if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
    }
    return '';
}

function bgIsGenericShopName(value = '') {
    const text = String(value || '').trim();
    return !text || /^(shop|tiktok shop|unknown shop|store|seller)$/i.test(text) || /^\d+$/.test(text);
}

function bgPickStableShopName(currentValue, ...fallbackValues) {
    const current = bgFirstText(currentValue);
    if (!bgIsGenericShopName(current)) return current;
    return fallbackValues.map(value => bgFirstText(value)).find(value => !bgIsGenericShopName(value)) || current || bgFirstText(...fallbackValues);
}

function bgCanonicalShopId(shop = {}) {
    const aadvid = bgFirstText(shop.aadvid);
    const canonical = bgFirstText(shop.canonical_shop_id);
    if (canonical && canonical !== aadvid) return canonical;
    return bgFirstText(shop.oec_seller_id, shop.seller_id, shop.shop_id, shop.id, aadvid);
}

function bgNormalizeAdsAccounts(accounts = [], primaryAadvid = '') {
    const map = new Map();
    const push = (acc, fallbackLabel = '') => {
        if (!acc) return;
        const aadvid = bgFirstText(acc.aadvid, acc.id, acc.advertiser_id, acc.adv_id);
        if (!aadvid) return;
        const existing = map.get(aadvid) || {};
        map.set(aadvid, {
            ...existing,
            ...acc,
            aadvid,
            label: bgFirstText(acc.label, acc.name, acc.advertiser_name, fallbackLabel, aadvid),
            name: bgFirstText(acc.name, acc.label, acc.advertiser_name, fallbackLabel, aadvid),
            enabled: acc.enabled !== false,
            isMain: aadvid === primaryAadvid
        });
    };
    (accounts || []).forEach(acc => push(acc));
    if (primaryAadvid) {
        if (map.has(primaryAadvid)) {
            map.set(primaryAadvid, { ...map.get(primaryAadvid), isMain: true });
        } else {
            push({ aadvid: primaryAadvid, enabled: true, isMain: true }, 'TK chính');
        }
    }
    return Array.from(map.values()).sort((a, b) => {
        if (a.aadvid === primaryAadvid) return -1;
        if (b.aadvid === primaryAadvid) return 1;
        return String(a.label || a.aadvid).localeCompare(String(b.label || b.aadvid));
    });
}

function bgMergeAdsAccountsPreservingSelection(shop = {}, incomingAccounts = [], primaryAadvid = '') {
    const mainAadvid = bgFirstText(primaryAadvid, shop.aadvid);
    const existingAccounts = bgNormalizeAdsAccounts(shop.ads_accounts || [], mainAadvid);
    const incomingNormalized = bgNormalizeAdsAccounts(incomingAccounts || [], mainAadvid);
    const enabledById = new Map(existingAccounts.map(acc => [acc.aadvid, acc.enabled !== false]));
    const mergedById = new Map();

    incomingNormalized.forEach(acc => mergedById.set(acc.aadvid, acc));
    existingAccounts.forEach(acc => {
        const incoming = mergedById.get(acc.aadvid);
        mergedById.set(acc.aadvid, incoming ? { ...acc, ...incoming } : acc);
    });

    return bgNormalizeAdsAccounts(Array.from(mergedById.values()).map(acc => ({
        ...acc,
        enabled: enabledById.has(acc.aadvid) ? enabledById.get(acc.aadvid) : acc.enabled !== false,
        isMain: acc.aadvid === mainAadvid
    })), mainAadvid);
}

async function bgGetCsrfTokenForUrl(url) {
    const names = ['csrf_session_id', 'csrftoken', 'tt_csrf_token'];
    try {
        const cookies = await bgCookiesGetAllSafe({ url }, 1000);
        const found = cookies.find(c => names.includes(c.name) && c.value);
        if (found) return found.value;
    } catch (e) { }
    return bgGetTikTokCsrfToken();
}

async function bgGetCookieValueForUrl(url, name) {
    try {
        const cookies = await bgCookiesGetAllSafe({ url }, 1000);
        const found = cookies.find(c => c.name === name && c.value);
        return found ? found.value : '';
    } catch (e) {
        return '';
    }
}

async function bgGetTikTokCsrfToken() {
    const names = ['csrf_session_id', 'csrftoken', 'tt_csrf_token'];
    const domains = ['https://seller-vn.tiktok.com', 'https://ads.tiktok.com'];
    for (const url of domains) {
        try {
            const cookies = await chrome.cookies.getAll({ url });
            const found = cookies.find(c => names.includes(c.name) && c.value);
            if (found) return found.value;
        } catch (e) { }
    }
    return '';
}

async function bgFetchJsonSafe(url, options = {}) {
    try {
        const res = await fetch(url, options);
        if (!res.ok) return null;
        return await res.json();
    } catch (e) {
        console.warn('[Stonk BG] metadata fetch failed:', url, e.message);
        return null;
    }
}

function bgWithTimeout(promise, ms, fallbackValue) {
    let timer = null;
    const timeout = new Promise(resolve => {
        timer = setTimeout(() => resolve(fallbackValue), ms);
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

function bgDelay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function bgBuildAdsPaymentUrl(aadvid = '') {
    const id = String(aadvid || '').trim();
    return id ? `${STONK_ADS_PAYMENT_URL}?aadvid=${encodeURIComponent(id)}` : STONK_ADS_PAYMENT_URL;
}

function bgBuildAdsWarmupUrl() {
    return STONK_ADS_HOME_URL;
}

async function bgFetchTikwmNoLogo(tiktokUrl) {
    if (!tiktokUrl) throw new Error('missing TikTok url');
    const normalizedUrl = bgNormalizeTikTokVideoUrl(tiktokUrl);
    const requestedVideoId = (new URL(normalizedUrl).pathname.match(/\/(?:video|v)\/(\d+)/) || [])[1] || '';
    const body = new URLSearchParams({ url: normalizedUrl, hd: '1' });
    const res = await fetch('https://tikwm.com/api/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
    });
    if (!res.ok) throw new Error('tikwm HTTP ' + res.status);
    const json = await res.json();
    if (!json || json.code !== 0) throw new Error(json?.msg || 'tikwm API error');
    const returnedVideoId = String(json?.data?.id || json?.data?.aweme_id || json?.data?.item_id || '');
    if (requestedVideoId && returnedVideoId && requestedVideoId !== returnedVideoId) {
        throw new Error(`tikwm video mismatch: requested ${requestedVideoId}, returned ${returnedVideoId}`);
    }
    return json.data || {};
}

function bgNormalizeTikTokVideoUrl(rawUrl, opts = {}) {
    const value = String(rawUrl || '').trim();
    if (!value) throw new Error('missing TikTok url');
    const url = new URL(value);
    const videoId = (url.pathname.match(/\/video\/(\d+)/) || url.pathname.match(/\/v\/(\d+)/) || [])[1] || '';
    if (!videoId) return url.href;
    const author = (url.pathname.match(/^\/@[^/]+/) || [''])[0];
    const next = new URL(`https://www.tiktok.com${author || ''}/video/${videoId}`);
    ['shop_id', 'shop_region', 'region', 'lang'].forEach(key => {
        const v = url.searchParams.get(key);
        if (v) next.searchParams.set(key, v);
    });
    if (opts.probeHash) next.hash = 'stonk_product_probe=1';
    return next.href;
}

async function bgSetTikTokMobileUaForTab(tabId) {
    if (!tabId || !chrome.declarativeNetRequest?.updateSessionRules) return 0;
    const ruleId = STONK_TIKTOK_POPUP_UA_RULE_ID;
    const rule = {
        id: ruleId,
        priority: 2,
        action: {
            type: 'modifyHeaders',
            requestHeaders: [
                { header: 'User-Agent', operation: 'set', value: STONK_TIKTOK_MOBILE_UA }
            ]
        },
        condition: {
            tabIds: [tabId],
            urlFilter: '||tiktok.com/',
            resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest', 'script', 'image', 'media', 'other']
        }
    };
    return new Promise(resolve => {
        try {
            chrome.declarativeNetRequest.updateSessionRules({
                removeRuleIds: [ruleId],
                addRules: [rule]
            }, () => {
                const err = chrome.runtime.lastError;
                if (err) {
                    console.warn('[Stonk BG] mobile UA rule failed:', err.message);
                    resolve(0);
                } else {
                    resolve(ruleId);
                }
            });
        } catch (e) {
            console.warn('[Stonk BG] mobile UA rule exception:', e.message);
            resolve(0);
        }
    });
}

function bgRemoveDnrRuleSafe(ruleId) {
    if (!ruleId || !chrome.declarativeNetRequest?.updateSessionRules) return;
    try {
        chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] }, () => void chrome.runtime.lastError);
    } catch (e) { }
}

function bgCleanupStaleTikTokProbeTabs() {
    try {
        chrome.tabs.query({}, tabs => {
            for (const tab of tabs || []) {
                if (tab.id && /(?:[?&]|#)stonk_product_probe=1(?:&|$)/.test(tab.url || '')) {
                    try { chrome.tabs.remove(tab.id); } catch (e) { }
                }
            }
        });
    } catch (e) { }
}

async function bgEnsureTikTokFetchMobileUa() {
    if (bgTikTokFetchUaReady || !chrome.declarativeNetRequest?.updateSessionRules) return;
    const rule = {
        id: STONK_TIKTOK_FETCH_UA_RULE_ID,
        priority: 1,
        action: {
            type: 'modifyHeaders',
            requestHeaders: [
                { header: 'User-Agent', operation: 'set', value: STONK_TIKTOK_MOBILE_UA }
            ]
        },
        condition: {
            tabIds: [-1],
            urlFilter: '||tiktok.com/',
            resourceTypes: ['xmlhttprequest', 'main_frame', 'sub_frame', 'other']
        }
    };
    await new Promise(resolve => {
        try {
            chrome.declarativeNetRequest.updateSessionRules({
                removeRuleIds: [STONK_TIKTOK_FETCH_UA_RULE_ID],
                addRules: [rule]
            }, () => {
                const err = chrome.runtime.lastError;
                if (err) console.warn('[Stonk BG] fetch mobile UA rule failed:', err.message);
                else bgTikTokFetchUaReady = true;
                resolve();
            });
        } catch (e) {
            console.warn('[Stonk BG] fetch mobile UA rule exception:', e.message);
            resolve();
        }
    });
}

async function bgWaitForTabComplete(tabId, timeoutMs = 6500) {
    await new Promise(resolve => {
        let done = false;
        let timer = null;
        const finish = () => {
            if (done) return;
            done = true;
            if (timer) clearTimeout(timer);
            try { chrome.tabs.onUpdated.removeListener(listener); } catch (e) { }
            resolve(true);
        };
        const listener = (updatedTabId, changeInfo) => {
            if (updatedTabId === tabId && changeInfo.status === 'complete') finish();
        };
        try {
            chrome.tabs.onUpdated.addListener(listener);
            chrome.tabs.get(tabId, tab => {
                if (chrome.runtime.lastError || tab?.status === 'complete') finish();
            });
        } catch (e) {
            finish();
        }
        timer = setTimeout(finish, timeoutMs);
    });
    await bgDelay(500);
}

function bgWakeLiveTabs(reason = 'alarm') {
    try {
        chrome.tabs.query({ url: ['https://seller-vn.tiktok.com/*', 'https://shop.tiktok.com/*'] }, tabs => {
            for (const tab of tabs || []) {
                if (!tab.id) continue;
                chrome.tabs.sendMessage(tab.id, {
                    action: 'STONK_LIVE_WAKE_CHECK',
                    reason,
                    ts: Date.now()
                }, () => void chrome.runtime.lastError);
            }
        });
    } catch (e) {
        console.warn('[Stonk BG] live wake ping failed:', e.message);
    }
}

chrome.alarms.create('stonk_live_wake_check', { periodInMinutes: 1 });
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('stonk_live_wake_check', { periodInMinutes: 1 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create('stonk_live_wake_check', { periodInMinutes: 1 }));
chrome.runtime.onInstalled.addListener(() => {
    bgEnsureCurrencyAlarm().catch(() => {});
    bgRefreshCurrencyRates({ force: false }).catch(error => console.warn('[Stonk BG] currency init refresh failed:', error?.message || error));
});
chrome.runtime.onStartup.addListener(() => {
    bgEnsureCurrencyAlarm().catch(() => {});
    bgRefreshCurrencyRates({ force: false }).catch(error => console.warn('[Stonk BG] currency startup refresh failed:', error?.message || error));
});
bgEnsureCurrencyAlarm().catch(() => {});
chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'stonk_live_wake_check') bgWakeLiveTabs('background alarm');
    if (alarm.name === STONK_CURRENCY_ALARM) {
        bgRefreshCurrencyRates({ force: true }).catch(error => console.warn('[Stonk BG] currency alarm refresh failed:', error?.message || error));
    }
});

function bgExtractTikTokProductInPage(timeoutMs = 4200) {
    const started = Date.now();
    const PRODUCT_FIELDS = [
        'commerceProductInfo',
        'commerce_product_info',
        'commerce_info',
        'commerceInfo',
        'tcm_anchor',
        'tcmAnchor',
        'videoEcomShoppingTagList',
        'video_ecom_shopping_tag_list',
        'ecomShoppingTagList',
        'ec_anchor_info',
        'ecAnchorInfo',
        'ecAnchor',
        'product_anchor',
        'productAnchor',
        'shop_info',
        'shopInfo',
        'productInfo',
        'product_info',
        'vmpAnchor',
        'vmp_anchor',
        'additionalAnchors',
        'additional_anchors',
        'eh_anchor',
        'ehAnchor'
    ];

    function badTitle(value) {
        return /(?:^|\s)(âm thanh gốc|am thanh goc|original sound|nhạc nền|nhac nen|music|sound)(?:\s|$|-)/i.test(String(value || ''));
    }

    function productLike(value) {
        return /\/shop\/|\/pdp\/|product_id|product%5Fid|tcm|ecommerce|ec_/i.test(String(value || ''));
    }

    function imageFrom(value) {
        if (!value) return '';
        if (typeof value === 'string') return value;
        if (Array.isArray(value)) return value[0] || '';
        return (value.urlList && value.urlList[0]) || (value.url_list && value.url_list[0]) || value.url || '';
    }

    function slugify(value) {
        return String(value || 'tiktok-shop-product')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 90) || 'tiktok-shop-product';
    }

    function productIdFromSchema(schema) {
        if (typeof schema !== 'string') return '';
        const decoded = decodeNested(schema);
        const m = decoded.match(/product_id%22%3A%5B%22(\d+)%22/) ||
            decoded.match(/product_id["']?\s*[:=]\s*["']?(\d+)/) ||
            decoded.match(/product_id%3D(\d+)/) ||
            decoded.match(/[?&]product_id=(\d+)/) ||
            decoded.match(/\/pdp\/[^/?#]+\/(\d+)/);
        return m ? m[1] : '';
    }

    function decodeNested(value) {
        let text = String(value || '').replace(/\\\//g, '/');
        for (let i = 0; i < 3; i++) {
            try {
                const decoded = decodeURIComponent(text);
                if (decoded === text) break;
                text = decoded;
            } catch (e) {
                break;
            }
        }
        return text;
    }

    function directPdpUrl(value) {
        const decoded = decodeNested(value);
        const direct = decoded.match(/https:\/\/www\.tiktok\.com\/shop\/[^"' <>()]+\/pdp\/[^"' <>()]+\/\d+[^"' <>()]*/i) ||
            decoded.match(/\/shop\/[^"' <>()]+\/pdp\/[^"' <>()]+\/\d+[^"' <>()]*/i);
        if (direct) return new URL(direct[0], location.origin).href;
        try {
            const query = decoded.includes('?') ? decoded.slice(decoded.indexOf('?') + 1) : decoded;
            const params = new URLSearchParams(query);
            for (const key of ['url', 'target_url', 'redirect_url', 'fallback_url', 'landing_url']) {
                const nested = params.get(key);
                const found = nested && directPdpUrl(nested);
                if (found) return found;
            }
        } catch (e) { }
        return '';
    }

    function chainKeyFromSchema(schema) {
        if (typeof schema !== 'string') return '';
        try {
            const query = schema.includes('?') ? schema.slice(schema.indexOf('?') + 1) : schema;
            const params = new URLSearchParams(query);
            const raw = params.get('visitReportParams');
            if (!raw) return '';
            const parsed = JSON.parse(raw);
            return typeof parsed.chain_key === 'string' ? parsed.chain_key : '';
        } catch (e) {
            return '';
        }
    }

    function buildProductUrl(rawUrl, id, title, schema) {
        const direct = typeof rawUrl === 'string' ? rawUrl : '';
        const pdp = directPdpUrl(direct) || directPdpUrl(schema);
        if (pdp) return pdp;
        if (/^https:\/\/www\.tiktok\.com\/shop\/[^/]+\/pdp\//i.test(direct)) return direct;
        if (/^\/shop\/[^/]+\/pdp\//i.test(direct)) return new URL(direct, location.origin).href;
        if (/^https?:\/\/[^/]+\/shop\/[^/]+\/pdp\//i.test(direct)) return direct;
        const productId = productIdFromSchema(schema) || productIdFromSchema(direct) || (String(id || '').match(/\d{8,}/) || [''])[0];
        if (!productId) return direct && /^https?:\/\//i.test(direct) ? direct : '';
        const chainKey = chainKeyFromSchema(schema || direct);
        return `https://www.tiktok.com/shop/vn/pdp/${slugify(title)}/${productId}${chainKey ? `?chain_key=${encodeURIComponent(chainKey)}` : ''}`;
    }

    function parseJson(value) {
        if (!value) return null;
        if (typeof value === 'object') return value;
        try { return JSON.parse(value); } catch (e) { return null; }
    }

    function normalizeProduct(product, via) {
        if (!product || typeof product !== 'object') return null;
        const title = product.title || product.product_name || product.productName || product.name || product.elastic_title || '';
        if (!title || badTitle(title)) return null;
        const rawUrl = product.url || product.product_link || product.productLink || product.detail_url || product.detailUrl || product.actionUrl || product.action_url || product.schema || '';
        const id = product.product_id || product.productId || product.id || product.spu_id || '';
        const url = buildProductUrl(rawUrl, id, title, product.schema || rawUrl);
        if (!url || !productLike(url)) return null;
        const price = product.price_str || product.format_price || product.formatPrice || product.price || '';
        const imageUrl = imageFrom(product.imageUrl || product.image_url || product.cover || product.image || product.icon || product.thumbnail);
        const shopName = product.shop_name || product.shopName || product.seller_name || product.sellerName || 'TikTok Shop';
        return {
            id: id ? String(id) : productIdFromSchema(url),
            title: String(title).replace(/\s+/g, ' ').trim().slice(0, 180),
            price: price ? String(price) : '',
            imageUrl: imageUrl ? String(imageUrl) : '',
            shopName: shopName ? String(shopName) : '',
            url,
            via
        };
    }

    function productFromPlainObject(obj, via, depth = 0, seen = new WeakSet()) {
        if (!obj || typeof obj !== 'object' || depth > 6) return null;
        if (seen.has(obj)) return null;
        seen.add(obj);
        if (Array.isArray(obj)) {
            for (const item of obj) {
                const found = productFromPlainObject(item, via, depth + 1, seen);
                if (found) return found;
            }
            return null;
        }
        const product = obj.product && typeof obj.product === 'object' ? obj.product : {};
        const merged = Object.assign({}, product, obj, {
            title: obj.product_name || obj.productName || obj.title || obj.name || obj.elastic_title || product.title || product.product_name,
            price: obj.price_str || obj.format_price || obj.formatPrice || obj.price || product.price_str || product.format_price || product.price,
            imageUrl: imageFrom(obj.cover) || imageFrom(product.cover) || obj.cover_url || obj.coverUrl || obj.image_url || obj.imageUrl || obj.image || product.cover_url || product.image,
            url: obj.product_link || obj.productLink || obj.detail_url || obj.detailUrl || obj.actionUrl || obj.action_url || obj.schema || product.detail_url || product.product_link,
            product_id: obj.product_id || obj.productId || product.product_id || product.id || product.spu_id || obj.id,
            shopName: obj.shop_name || obj.shopName || obj.seller_name || obj.sellerName || product.shop_name || product.seller_name
        });
        const direct = normalizeProduct(merged, via);
        if (direct) return direct;
        for (const key of Object.keys(obj)) {
            if (obj[key] && typeof obj[key] === 'object') {
                const found = productFromPlainObject(obj[key], via, depth + 1, seen);
                if (found) return found;
            }
        }
        return null;
    }

    function itemStructFromData(data) {
        const scope = data && data.__DEFAULT_SCOPE__;
        const candidates = [
            scope && scope['webapp.video-detail'] && scope['webapp.video-detail'].itemInfo && scope['webapp.video-detail'].itemInfo.itemStruct,
            scope && scope['webapp.reflow.video.detail'] && scope['webapp.reflow.video.detail'].itemStruct,
            scope && scope['webapp.reflow.video.detail'] && scope['webapp.reflow.video.detail'].itemInfo && scope['webapp.reflow.video.detail'].itemInfo.itemStruct,
            data && data.itemInfo && data.itemInfo.itemStruct
        ].filter(Boolean);
        if (data && data.ItemModule) candidates.push(...Object.values(data.ItemModule));
        return candidates;
    }

    function productFromAnchors(anchors, via) {
        if (!Array.isArray(anchors)) return null;
        for (const anchor of anchors) {
            if (!anchor || typeof anchor !== 'object') continue;
            const extra = parseJson(anchor.extra || anchor.extra_info || anchor.extraInfo) || {};
            const logExtra = parseJson(anchor.logExtra || anchor.log_extra) || {};
            const productLikePayload = extra.product_id || extra.product_name || extra.price_str || extra.price ||
                extra.shop_id || extra.seller_id || logExtra.product_id || logExtra.product_name;
            const type = String(anchor.type || anchor.anchorType || '');
            if (anchor.type === 35 || anchor.id === 35 || anchor.type === 47 || anchor.type === 50) continue;
            if (!['1', '2', '3', '4', '33', '106'].includes(type) && !productLikePayload) continue;
            const merged = Object.assign({}, logExtra, extra, {
                title: anchor.keyword || anchor.description || anchor.name || extra.title || extra.product_name,
                url: anchor.actionUrl || anchor.action_url || anchor.schema || extra.product_link || extra.detail_url,
                schema: anchor.schema || extra.schema,
                imageUrl: imageFrom(anchor.icon || anchor.thumbnail),
                product_id: extra.product_id || logExtra.product_id || anchor.product_id || anchor.id
            });
            const found = productFromPlainObject(merged, `${via}:anchor:${type}`);
            if (found) return found;
        }
        return null;
    }

    function productFromScripts() {
        const scripts = document.querySelectorAll('script[id*="UNIVERSAL_DATA"], script[id="__UNIVERSAL_DATA_FOR_REHYDRATION__"], script[id="SIGI_STATE"], script[id="__SIGI_STATE__"], script[type="application/json"]');
        for (const script of scripts) {
            const text = script.textContent || '';
            if (!text || text.length > 3500000) continue;
            if (!/anchor|commerce|product|shop|seller|pdp|tcm/i.test(text)) continue;
            let data;
            try { data = JSON.parse(text); } catch (e) { continue; }
            for (const item of itemStructFromData(data)) {
                const anchorProduct = productFromAnchors(item.anchors || item.descTextExtra, 'script');
                if (anchorProduct) return anchorProduct;
                for (const field of PRODUCT_FIELDS) {
                    const found = productFromPlainObject(item[field], `script:${field}`);
                    if (found) return found;
                }
                const commerce = item.commerce_info || item.commerceInfo;
                const commerceProduct = productFromPlainObject(commerce, 'script:commerceInfo');
                if (commerceProduct) return commerceProduct;
                const itemProduct = productFromPlainObject(item, 'script:item');
                if (itemProduct) return itemProduct;
            }
            const recursive = productFromPlainObject(data, 'script:recursive');
            if (recursive) return recursive;
        }
        return null;
    }

    function productFromDom() {
        const selectors = [
            'a[href*="/shop/"][href*="/pdp/"]',
            'a[href*="tiktok.com/shop"][href*="/pdp/"]',
            'a[href*="/product/"]',
            'a[href*="tcm"]',
            '[class*="DivProductAnchor"]',
            '[class*="EcomNameMobile"]',
            '[class*="DivEcomAnchorMobile"]',
            '[class*="EcomAnchor"]',
            '[data-e2e="product-anchor"]',
            '[data-e2e="anchor-product-link"]',
            '[data-e2e="anchor-name"]',
            '[data-e2e="video-product"]',
            '[class*="ProductAnchor"]',
            '[class*="ShoppingAnchor"]',
            '[class*="anchor-container"]',
            '[class*="DivAnchorView"]'
        ];
        for (const sel of selectors) {
            for (const el of document.querySelectorAll(sel)) {
                const linkNode = el.tagName === 'A' ? el : el.querySelector('a[href*="/shop/"], a[href*="/pdp/"], a[href*="/product/"], a[href*="tcm"]');
                const link = linkNode && (linkNode.href || linkNode.getAttribute('href'));
                let title = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                const img = el.querySelector && el.querySelector('img');
                if (!title && img) title = img.getAttribute('alt') || '';
                if (!title || /^Shop$|^TikTok Shop$/i.test(title)) title = 'Xem sản phẩm TikTok Shop';
                const url = link ? new URL(link, location.href).href : '';
                const product = normalizeProduct({
                    title,
                    url,
                    imageUrl: img ? img.src : '',
                    product_id: productIdFromSchema(url)
                }, `dom:${sel}`);
                if (product) return product;
            }
        }
        const bodyText = (document.body && document.body.innerText) || '';
        const textMatch = bodyText.match(/Shop\s*[|｜]\s*([^\n|｜]{3,200})/i);
        if (textMatch) {
            const link = document.querySelector('a[href*="/shop/"][href*="/pdp/"], a[href*="/pdp/"], a[href*="tcm"]');
            const product = normalizeProduct({
                title: textMatch[1].trim(),
                url: link && link.href,
                product_id: link && productIdFromSchema(link.href)
            }, 'dom:text');
            if (product) return product;
        }
        return null;
    }

    function attempt() {
        return productFromScripts() || productFromDom();
    }

    return new Promise(resolve => {
        const tick = () => {
            const product = attempt();
            if (product) {
                resolve({ product, href: location.href });
                return;
            }
            if (Date.now() - started >= timeoutMs) {
                resolve({ product: null, href: location.href });
                return;
            }
            setTimeout(tick, 250);
        };
        tick();
    });
}

function bgExtractTikTokProductFromUniversalData(data) {
    function badTitle(value) {
        return /(?:^|\s)(âm thanh gốc|am thanh goc|original sound|nhạc nền|nhac nen|music|sound)(?:\s|$|-)/i.test(String(value || ''));
    }
    function productLike(value) {
        return /\/shop\/|\/pdp\/|product_id|product%5Fid|tcm|ecommerce|ec_/i.test(String(value || ''));
    }
    function imageFrom(value) {
        if (!value) return '';
        if (typeof value === 'string') return value;
        if (Array.isArray(value)) return value[0] || '';
        return (value.urlList && value.urlList[0]) || (value.url_list && value.url_list[0]) || value.url || '';
    }
    function slugify(value) {
        return String(value || 'tiktok-shop-product')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 90) || 'tiktok-shop-product';
    }
    function productIdFromSchema(schema) {
        if (typeof schema !== 'string') return '';
        const decoded = decodeNested(schema);
        const m = decoded.match(/product_id%22%3A%5B%22(\d+)%22/) ||
            decoded.match(/product_id["']?\s*[:=]\s*["']?(\d+)/) ||
            decoded.match(/product_id%3D(\d+)/) ||
            decoded.match(/[?&]product_id=(\d+)/) ||
            decoded.match(/\/pdp\/[^/?#]+\/(\d+)/);
        return m ? m[1] : '';
    }

    function decodeNested(value) {
        let text = String(value || '').replace(/\\\//g, '/');
        for (let i = 0; i < 3; i++) {
            try {
                const decoded = decodeURIComponent(text);
                if (decoded === text) break;
                text = decoded;
            } catch (e) {
                break;
            }
        }
        return text;
    }

    function directPdpUrl(value) {
        const decoded = decodeNested(value);
        const direct = decoded.match(/https:\/\/www\.tiktok\.com\/shop\/[^"' <>()]+\/pdp\/[^"' <>()]+\/\d+[^"' <>()]*/i) ||
            decoded.match(/\/shop\/[^"' <>()]+\/pdp\/[^"' <>()]+\/\d+[^"' <>()]*/i);
        if (direct) return new URL(direct[0], 'https://www.tiktok.com').href;
        try {
            const query = decoded.includes('?') ? decoded.slice(decoded.indexOf('?') + 1) : decoded;
            const params = new URLSearchParams(query);
            for (const key of ['url', 'target_url', 'redirect_url', 'fallback_url', 'landing_url']) {
                const nested = params.get(key);
                const found = nested && directPdpUrl(nested);
                if (found) return found;
            }
        } catch (e) { }
        return '';
    }
    function chainKeyFromSchema(schema) {
        if (typeof schema !== 'string') return '';
        try {
            const query = schema.includes('?') ? schema.slice(schema.indexOf('?') + 1) : schema;
            const params = new URLSearchParams(query);
            const raw = params.get('visitReportParams');
            if (!raw) return '';
            const parsed = JSON.parse(raw);
            return typeof parsed.chain_key === 'string' ? parsed.chain_key : '';
        } catch (e) {
            return '';
        }
    }
    function buildProductUrl(rawUrl, id, title, schema) {
        const direct = typeof rawUrl === 'string' ? rawUrl : '';
        const pdp = directPdpUrl(direct) || directPdpUrl(schema);
        if (pdp) return pdp;
        if (/^https:\/\/www\.tiktok\.com\/shop\/[^/]+\/pdp\//i.test(direct)) return direct;
        if (/^\/shop\/[^/]+\/pdp\//i.test(direct)) return new URL(direct, 'https://www.tiktok.com').href;
        if (/^https?:\/\/[^/]+\/shop\/[^/]+\/pdp\//i.test(direct)) return direct;
        const productId = productIdFromSchema(schema) || productIdFromSchema(direct) || (String(id || '').match(/\d{8,}/) || [''])[0];
        if (!productId) return direct && /^https?:\/\//i.test(direct) ? direct : '';
        const chainKey = chainKeyFromSchema(schema || direct);
        return `https://www.tiktok.com/shop/vn/pdp/${slugify(title)}/${productId}${chainKey ? `?chain_key=${encodeURIComponent(chainKey)}` : ''}`;
    }
    function parseJson(value) {
        if (!value) return null;
        if (typeof value === 'object') return value;
        try { return JSON.parse(value); } catch (e) { return null; }
    }
    function normalizeProduct(product, via) {
        if (!product || typeof product !== 'object') return null;
        const title = product.title || product.product_name || product.productName || product.name || product.elastic_title || '';
        if (!title || badTitle(title)) return null;
        const rawUrl = product.url || product.product_link || product.productLink || product.detail_url || product.detailUrl || product.actionUrl || product.action_url || product.schema || '';
        const id = product.product_id || product.productId || product.id || product.spu_id || '';
        const url = buildProductUrl(rawUrl, id, title, product.schema || rawUrl);
        if (!url || !productLike(url)) return null;
        const price = product.price_str || product.format_price || product.formatPrice || product.price || '';
        const imageUrl = imageFrom(product.imageUrl || product.image_url || product.cover || product.image || product.icon || product.thumbnail);
        const shopName = product.shop_name || product.shopName || product.seller_name || product.sellerName || 'TikTok Shop';
        return {
            id: id ? String(id) : productIdFromSchema(url),
            title: String(title).replace(/\s+/g, ' ').trim().slice(0, 180),
            price: price ? String(price) : '',
            imageUrl: imageUrl ? String(imageUrl) : '',
            shopName: shopName ? String(shopName) : '',
            url,
            via
        };
    }
    function fromAnchors(anchors) {
        if (!Array.isArray(anchors)) return null;
        for (const anchor of anchors) {
            if (!anchor || typeof anchor !== 'object') continue;
            if (anchor.type === 35 || anchor.id === 35 || anchor.type === 47 || anchor.type === 50) continue;
            const extra = parseJson(anchor.extra || anchor.extra_info || anchor.extraInfo) || {};
            const logExtra = parseJson(anchor.logExtra || anchor.log_extra) || {};
            const type = String(anchor.type || anchor.id || '');
            const productLikePayload = extra.product_id || extra.product_name || extra.price_str || extra.price ||
                extra.shop_id || extra.seller_id || logExtra.product_id || logExtra.product_name;
            if (!['1', '2', '3', '4', '33', '106'].includes(type) && !productLikePayload) continue;
            const product = normalizeProduct(Object.assign({}, logExtra, extra, {
                title: anchor.keyword || anchor.description || anchor.name || extra.product_name || logExtra.product_name,
                url: anchor.actionUrl || anchor.action_url || anchor.schema || extra.product_link || extra.detail_url,
                schema: anchor.schema || extra.schema,
                imageUrl: imageFrom(anchor.icon || anchor.thumbnail),
                product_id: extra.product_id || logExtra.product_id || anchor.product_id || anchor.id
            }), `anchor_type_${anchor.type || anchor.id || ''}`);
            if (product) return product;
        }
        return null;
    }
    function fromItemStruct(item) {
        if (!item || typeof item !== 'object') return null;
        const commerce = item.commerceProductInfo || item.commerce_product_info;
        if (commerce) {
            const products = commerce.products || commerce.product_list || (commerce.title ? [commerce] : []);
            const first = Array.isArray(products) ? products[0] : null;
            const product = normalizeProduct(first, 'commerceProductInfo');
            if (product) return product;
        }
        const anchorProduct = fromAnchors(item.anchors || item.descTextExtra);
        if (anchorProduct) return anchorProduct;
        const commerceProduct = normalizeProduct(item.commerce_info || item.commerceInfo, 'commerceInfo');
        if (commerceProduct) return commerceProduct;
        const json = JSON.stringify(item);
        const titleMatch = json.match(/"product_name"\s*:\s*"([^"]{3,200})"/) || json.match(/"title"\s*:\s*"([^"]{3,200})"[^}]*"price/);
        if (titleMatch) {
            const idMatch = json.match(/"product_id"\s*:\s*"?(\d{6,})"?/);
            const priceMatch = json.match(/"format_price"\s*:\s*"([^"]+)"/) || json.match(/"price_str"\s*:\s*"([^"]+)"/);
            const coverMatch = json.match(/"cover_url"\s*:\s*"([^"]+)"/);
            return normalizeProduct({
                title: titleMatch[1],
                product_id: idMatch && idMatch[1],
                price: priceMatch && priceMatch[1],
                imageUrl: coverMatch && coverMatch[1]
            }, 'regex_scan');
        }
        return null;
    }
    const scope = data && data.__DEFAULT_SCOPE__;
    const candidates = [
        scope && scope['webapp.video-detail'] && scope['webapp.video-detail'].itemInfo && scope['webapp.video-detail'].itemInfo.itemStruct,
        scope && scope['webapp.reflow.video.detail'] && scope['webapp.reflow.video.detail'].itemStruct,
        scope && scope['webapp.reflow.video.detail'] && scope['webapp.reflow.video.detail'].itemInfo && scope['webapp.reflow.video.detail'].itemInfo.itemStruct,
        data && data.itemInfo && data.itemInfo.itemStruct
    ].filter(Boolean);
    if (data && data.ItemModule) candidates.push(...Object.values(data.ItemModule));
    for (const item of candidates) {
        const product = fromItemStruct(item);
        if (product) return product;
    }
    return null;
}

async function bgFetchTikTokProductMobile(rawUrl) {
    await bgEnsureTikTokFetchMobileUa();
    const url = bgNormalizeTikTokVideoUrl(rawUrl);
    const res = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        redirect: 'follow',
        headers: {
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
            'User-Agent': STONK_TIKTOK_MOBILE_UA
        }
    });
    if (!res.ok) throw new Error('mobile fetch ' + res.status);
    const html = await res.text();
    const match = html.match(/<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
    if (!match) return null;
    const data = JSON.parse(match[1]);
    return bgExtractTikTokProductFromUniversalData(data);
}

async function bgHiddenTikTokProduct(rawUrl) {
    return null;
}

async function bgGetTikTokProduct(rawUrl) {
    return null;
}

function bgSafeDownloadFilename(name = 'stonk-video.mp4') {
    return String(name || 'stonk-video.mp4')
        .replace(/[\\:*?"<>|]+/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 180) || 'stonk-video.mp4';
}

function bgCookiesGetAllSafe(details, timeoutMs = 1800) {
    return new Promise(resolve => {
        let settled = false;
        let timer = null;
        const finish = (cookies = []) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            resolve(Array.isArray(cookies) ? cookies : []);
        };
        timer = setTimeout(() => {
            console.warn('[Stonk BG] cookies.getAll timeout:', JSON.stringify(details));
            finish([]);
        }, timeoutMs);

        try {
            const maybePromise = chrome.cookies.getAll(details, cookies => {
                const err = chrome.runtime.lastError;
                if (err) console.warn('[Stonk BG] cookies.getAll callback error:', err.message, details);
                finish(cookies || []);
            });
            if (maybePromise && typeof maybePromise.then === 'function') {
                maybePromise.then(finish).catch(err => {
                    console.warn('[Stonk BG] cookies.getAll promise error:', err?.message || err, details);
                    finish([]);
                });
            }
        } catch (err) {
            console.warn('[Stonk BG] cookies.getAll call error:', err?.message || err, details);
            try {
                const maybePromise = chrome.cookies.getAll(details);
                if (maybePromise && typeof maybePromise.then === 'function') {
                    maybePromise.then(finish).catch(e => {
                        console.warn('[Stonk BG] cookies.getAll fallback error:', e?.message || e, details);
                        finish([]);
                    });
                } else {
                    finish([]);
                }
            } catch (e) {
                console.warn('[Stonk BG] cookies.getAll fallback call error:', e?.message || e, details);
                finish([]);
            }
        }
    });
}

async function bgCollectTikTokCookiesSafe() {
    const cookieQueries = [
        { url: 'https://seller-vn.tiktok.com' },
        { url: 'https://seller.tiktok.com' },
        { url: 'https://ads.tiktok.com' },
        { url: 'https://business.tiktok.com' },
        { url: 'https://shop.tiktok.com' },
        { url: 'https://www.tiktok.com' },
        { url: 'https://tiktok.com' },
        { domain: '.tiktok.com' },
        { domain: 'tiktok.com' },
        { domain: '.seller-vn.tiktok.com' },
        { domain: 'seller-vn.tiktok.com' },
        { domain: '.seller.tiktok.com' },
        { domain: 'seller.tiktok.com' },
        { domain: '.ads.tiktok.com' },
        { domain: 'ads.tiktok.com' },
        { domain: '.business.tiktok.com' },
        { domain: 'business.tiktok.com' },
        { domain: '.shop.tiktok.com' },
        { domain: 'shop.tiktok.com' },
        { domain: '.www.tiktok.com' },
        { domain: 'www.tiktok.com' },
        { domain: '.byteoversea.com' }
    ];
    const cookieBuckets = await Promise.all(cookieQueries.map(q => bgCookiesGetAllSafe(q, 2200)));
    const allCookies = {};
    cookieBuckets.flat().forEach(c => {
        if (!c || !c.name) return;
        allCookies[`${c.domain}|${c.path || '/'}|${c.name}`] = {
            name: c.name,
            value: c.value,
            domain: c.domain,
            path: c.path || '/',
            secure: c.secure,
            httpOnly: c.httpOnly,
            sameSite: c.sameSite,
            expirationDate: c.expirationDate,
            hostOnly: c.hostOnly,
            session: c.session
        };
    });
    const cookies = Object.values(allCookies);
    const score = bgAdsCookieScore(cookies);
    if (score < 4) {
        console.warn('[Stonk BG] Cookie export may be incomplete:', {
            count: cookies.length,
            score,
            names: cookies.map(c => c.name).slice(0, 80)
        });
    }
    return cookies;
}

function bgMergeCookieArrays(...cookieSets) {
    const map = new Map();
    cookieSets.flat().forEach(c => {
        if (!c || !c.name || c.value == null) return;
        const domain = c.domain || '.tiktok.com';
        const path = c.path || '/';
        map.set(`${domain}|${path}|${c.name}`, {
            ...c,
            domain,
            path
        });
    });
    return Array.from(map.values());
}

function bgCookieFingerprint(cookies = []) {
    const source = (cookies || [])
        .filter(c => c?.name && c.value != null)
        .map(c => `${c.domain || ''}|${c.path || '/'}|${c.name}|${String(c.value).slice(0, 24)}`)
        .sort()
        .join('\n');
    let hash = 2166136261;
    for (let i = 0; i < source.length; i++) {
        hash ^= source.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return `fp_${(hash >>> 0).toString(16)}_${cookies.length}`;
}

async function bgGetFreshSellerLiteIdentity() {
    const store = await chrome.storage.local.get(['stonk_seller_lite_identity']);
    const identity = store.stonk_seller_lite_identity || {};
    if (!identity.verifiedAt || Date.now() - Number(identity.verifiedAt) > 15 * 60 * 1000) return null;
    return identity;
}

function bgBuildCookieSetDetails(c = {}) {
    const rawDomain = String(c.domain || '.tiktok.com').trim();
    const cleanDomain = rawDomain.startsWith('.') ? rawDomain.slice(1) : rawDomain;
    const path = String(c.path || '/').startsWith('/') ? String(c.path || '/') : '/' + String(c.path || '/');
    const details = {
        url: `https://${cleanDomain}${path}`,
        name: String(c.name || ''),
        value: String(c.value ?? ''),
        path,
        secure: c.secure !== false
    };

    // Host-only cookies break if we force a domain attribute. TikTok Ads is
    // sensitive to this, so only preserve explicit domain cookies.
    if (rawDomain.startsWith('.') || c.hostOnly === false) details.domain = rawDomain;

    if (typeof c.httpOnly === 'boolean') details.httpOnly = c.httpOnly;
    if (['no_restriction', 'lax', 'strict', 'unspecified'].includes(c.sameSite)) {
        details.sameSite = c.sameSite;
        if (details.sameSite === 'no_restriction') details.secure = true;
    }
    const exp = Number(c.expirationDate || 0);
    if (!c.session && Number.isFinite(exp) && exp > Date.now() / 1000) {
        details.expirationDate = exp;
    }
    return details;
}

async function bgSetTikTokCookie(c = {}) {
    if (!c || !c.name || c.value == null) return false;
    if (bgCookieMutationDepth <= 0) {
        throw bgDashboardRequiredError('set_tiktok_cookie_outside_lease');
    }
    try {
        await chrome.cookies.set(bgBuildCookieSetDetails(c));
        return true;
    } catch (e) {
        if (/UNIFIED_SELLER_TOKEN|tt_ticket_guard|tt_session_tlb|uid_tt|sso_|ttwid/i.test(c.name || '')) {
            console.warn('[Stonk BG] Failed to set auth cookie:', c.name, c.domain || '', e?.message || e);
        }
        return false;
    }
}

async function bgPersistCurrentTikTokCookiesForShop(shop = {}, reason = 'cookie_use_refresh') {
    try {
        const currentIdentity = await bgGetFreshSellerLiteIdentity();
        if (!currentIdentity || !bgShopIdentityHasStrongMatch(currentIdentity, '', shop)) {
            console.warn('[Stonk BG] Skip cookie use-refresh; seller identity mismatch/unverified:', {
                reason,
                requestedSeller: bgCanonicalShopId(shop),
                currentSeller: currentIdentity ? bgCanonicalShopId(currentIdentity) : '(unverified)'
            });
            return shop;
        }
        const currentCookies = await bgCollectTikTokCookiesSafe();
        const currentScore = bgAdsCookieScore(currentCookies);
        const storedScore = bgAdsCookieScore(shop.cookies || []);
        if (!currentCookies.length || currentScore < Math.max(4, Math.min(storedScore, 6))) {
            console.warn('[Stonk BG] Skip cookie use-refresh; current cookie jar looks incomplete:', {
                reason,
                currentCount: currentCookies.length,
                currentScore,
                storedScore,
                shop: shop.name || shop.aadvid || ''
            });
            return shop;
        }
	        const updated = {
	            ...shop,
	            cookies: bgMergeCookieArrays(shop.cookies || [], currentCookies),
	            cookieFingerprint: bgCookieFingerprint(currentCookies),
	            cookieUpdatedAt: new Date().toISOString(),
	            cookieRefreshReason: reason,
	            verifiedSellerId: bgFirstText(currentIdentity.oec_seller_id, currentIdentity.seller_id),
	            verifiedAt: new Date().toISOString(),
	            lastGoodAt: new Date().toISOString(),
	            failureReason: ''
	        };
        await bgPersistFreshCookieShop(updated);
        return updated;
    } catch (e) {
        console.warn('[Stonk BG] Cookie use-refresh failed:', e?.message || e);
        return shop;
    }
}

function bgAdsCookieScore(cookies = []) {
    const important = new Set([
        'sessionid', 'sessionid_ss', 'sid_guard', 'uid_tt', 'uid_tt_ss',
        'sso_uid_tt', 'sso_uid_tt_ss', 'passport_csrf_token',
        'csrf_session_id', 'csrftoken', 'tt_csrf_token', 'msToken', 'odin_tt', 'ttwid',
        'UNIFIED_SELLER_TOKEN', 'user_oec_info', 'tt_ticket_guard_client_data',
        'tt_ticket_guard_client_web_domain', 'tt_session_tlb_tag',
        'tt_session_tlb_tag_ads', 'tt_session_tlb_tag_tiktokseller',
        'uid_tt_tiktokseller', 'uid_tt_ss_tiktokseller',
        'uid_tt_ads', 'uid_tt_ss_ads', 'sso_user_ads', 'sso_user_ss_ads',
        'sso_uid_tt_ss_ads'
    ]);
    const names = new Set((cookies || []).map(c => c?.name).filter(Boolean));
    let score = 0;
    important.forEach(name => { if (names.has(name)) score++; });
    return score;
}

async function bgGetAdsCookieSnapshot() {
    const [adsCookies, tiktokCookies] = await Promise.all([
        bgCookiesGetAllSafe({ url: 'https://ads.tiktok.com' }, 1800),
        bgCookiesGetAllSafe({ domain: '.tiktok.com' }, 1800)
    ]);
    const cookies = bgMergeCookieArrays(adsCookies, tiktokCookies);
    return {
        cookies,
        count: cookies.length,
        score: bgAdsCookieScore(cookies)
    };
}

async function bgAdsWarmupWasAttemptedThisProfile() {
    try {
        if (chrome.storage?.session) {
            const data = await chrome.storage.session.get(STONK_ADS_WARMUP_SESSION_KEY);
            return data?.[STONK_ADS_WARMUP_SESSION_KEY] === true;
        }
    } catch (e) { }
    return bgAdsWarmupProfileFallback === true;
}

async function bgMarkAdsWarmupAttemptedThisProfile() {
    bgAdsWarmupProfileFallback = true;
    try {
        if (chrome.storage?.session) {
            await chrome.storage.session.set({ [STONK_ADS_WARMUP_SESSION_KEY]: true });
        }
    } catch (e) { }
}

function bgCreateTabSafe(createProperties) {
    return new Promise(resolve => {
        try {
            chrome.tabs.create(createProperties, tab => {
                const err = chrome.runtime.lastError;
                if (err) console.warn('[Stonk BG] create warmup tab failed:', err.message);
                resolve(err ? null : tab);
            });
        } catch (e) {
            console.warn('[Stonk BG] create warmup tab exception:', e.message);
            resolve(null);
        }
    });
}

function bgFindAdsHomeTabSafe() {
    return new Promise(resolve => {
        try {
            chrome.tabs.query({ url: ['https://ads.tiktok.com/*'] }, tabs => {
                if (chrome.runtime.lastError) return resolve(null);
                const list = tabs || [];
                resolve(list.find(t => String(t.url || '').includes('/i18n/home')) || list[0] || null);
            });
        } catch (e) {
            resolve(null);
        }
    });
}

function bgReloadTabSafe(tabId) {
    return new Promise(resolve => {
        try {
            chrome.tabs.reload(tabId, {}, () => resolve(!chrome.runtime.lastError));
        } catch (e) {
            resolve(false);
        }
    });
}

function bgCloseTabSafe(tabId) {
    return new Promise(resolve => {
        try {
            chrome.tabs.remove(tabId, () => resolve(!chrome.runtime.lastError));
        } catch (e) {
            resolve(false);
        }
    });
}

function bgWaitForTabLoad(tabId, timeoutMs = 7000) {
    return new Promise(resolve => {
        let done = false;
        let timer = null;
        const finish = () => {
            if (done) return;
            done = true;
            if (timer) clearTimeout(timer);
            try { chrome.tabs.onUpdated.removeListener(listener); } catch (e) { }
            resolve(true);
        };
        const listener = (updatedTabId, changeInfo) => {
            if (updatedTabId === tabId && (changeInfo.status === 'complete' || changeInfo.status === 'loading')) {
                finish();
            }
        };
        try {
            chrome.tabs.onUpdated.addListener(listener);
            chrome.tabs.get(tabId, tab => {
                if (chrome.runtime.lastError || tab?.status === 'complete') finish();
            });
        } catch (e) {
            finish();
        }
        timer = setTimeout(finish, timeoutMs);
    });
}

async function bgWarmAdsCookiesFromSeller(opts = {}) {
    const sessionOnce = opts.sessionOnce !== false && opts.force !== true;
    const reason = opts.reason || 'ads_cookie_warmup';
    if (!sessionOnce) return bgWarmAdsCookiesFromSellerUncached(opts);

    if (bgAdsWarmupInFlight) {
        console.log('[Stonk BG] Ads cookie warmup reuse in-flight session:', reason);
        return bgAdsWarmupInFlight;
    }

    if (await bgAdsWarmupWasAttemptedThisProfile()) {
        const snapshot = await bgGetAdsCookieSnapshot();
        console.log('[Stonk BG] Ads cookie warmup skipped, already attempted this Chrome profile:', {
            reason,
            aadvid: opts.aadvid || '(none)',
            cookies: snapshot.count,
            score: snapshot.score
        });
        return {
            ok: snapshot.count > 0,
            reason,
            opened: false,
            skipped: true,
            sessionOnce: true,
            before: snapshot,
            after: snapshot,
            cookies: snapshot.cookies
        };
    }

    await bgMarkAdsWarmupAttemptedThisProfile();
    bgAdsWarmupInFlight = bgWarmAdsCookiesFromSellerUncached(opts).finally(() => {
        bgAdsWarmupInFlight = null;
    });
    return bgAdsWarmupInFlight;
}

async function bgWarmAdsCookiesFromSellerUncached(opts = {}) {
    const aadvid = opts.aadvid || '';
    const reason = opts.reason || 'ads_cookie_warmup';
    const started = Date.now();
    const before = await bgGetAdsCookieSnapshot();
    console.log('[Stonk BG] Ads cookie warmup disabled:', {
        reason,
        aadvid: aadvid || '(none)',
        before: before.count,
        ms: Date.now() - started
    });
    return {
        ok: before.count > 0,
        reason,
        opened: false,
        disabled: true,
        before,
        after: before,
        cookies: before.cookies
    };
}

async function bgWarmAdsCookiesForShop(shop = {}, reason = 'ads_cookie_warmup', opts = {}) {
    const warm = await bgWarmAdsCookiesFromSeller({
        aadvid: shop.aadvid || opts.aadvid || '',
        reason,
        maxWaitMs: opts.maxWaitMs || 5000,
        active: false,
        keepTab: opts.keepTab === true
    });
    if (!warm.cookies || warm.cookies.length === 0) return { shop, warm };

    const updatedShop = {
        ...shop,
        cookies: bgMergeCookieArrays(shop.cookies || [], warm.cookies),
        cookieUpdatedAt: new Date().toISOString(),
        adsCookieWarmupAt: new Date().toISOString(),
        __adsCookieWarmed: true
    };
    await bgPersistFreshCookieShop(updatedShop);
    return { shop: updatedShop, warm };
}

async function bgSendMessageToTabWithRetry(tabId, message, attempts = 12, delayMs = 700) {
    let lastError = '';
    for (let i = 0; i < attempts; i++) {
        const response = await new Promise(resolve => {
            try {
                chrome.tabs.sendMessage(tabId, message, res => {
                    const err = chrome.runtime.lastError;
                    if (err) return resolve({ __error: err.message });
                    resolve(res);
                });
            } catch (e) {
                resolve({ __error: e.message });
            }
        });
        if (!response?.__error) return response;
        lastError = response.__error;
        await bgDelay(delayMs);
    }
    throw new Error(lastError || 'content script không phản hồi');
}

async function bgEditCampaignInSellerPageContext({ aadvid, sellerId, orgId, bcId, campaignId, newBudget, newRoi }) {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).getTime();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).getTime();
    const url = `https://seller-vn.tiktok.com/ads-creation/dashboard?type=product&shop_region=VN&list_order_field=cost&list_order_type=descend&list_status=delivery_ok&list_start_date=${start}&list_end_date=${end}&campaign_id=${encodeURIComponent(campaignId)}`;
    let tab = null;
    try {
        tab = await bgCreateTabSafe({ url, active: false });
        if (!tab?.id) throw new Error('Không mở được Seller tab để sửa camp');
        await bgWaitForTabLoad(tab.id, 12000);
        await bgDelay(1500);
        const res = await bgSendMessageToTabWithRetry(tab.id, {
            action: 'STONK_EDIT_CAMPAIGN_IN_PAGE',
            ids: {
                aadvid,
                oec_seller_id: sellerId,
                seller_id: sellerId,
                org_id: orgId || '',
                shop_authorized_bc: orgId || '',
                bc_id: bcId || ''
            },
            campaignId: String(campaignId),
            newBudget,
            newRoi
        });
        if (res?.success) return res;
        throw new Error(res?.error || 'Page-context edit failed');
    } finally {
        if (tab?.id) {
            try { await bgCloseTabSafe(tab.id); } catch (e) { }
        }
    }
}

function bgBuildExportShopData(request, cookies, metadata = {}) {
    const { aadvid, oec_seller_id, seller_id, bc_id, shopName, uid, shopAvatar, shopRealName } = request;
    const sellerIdForExport = oec_seller_id || seller_id || '';
    const adsAccounts = bgNormalizeAdsAccounts([
        ...(metadata.adsAccounts || []),
        ...(request.ads_accounts || [])
    ], aadvid);
    const primaryAadvid = aadvid || adsAccounts[0]?.aadvid || '';
    const shopMeta = metadata.shopMeta || {};
    const canonicalShopId = bgFirstText(oec_seller_id, seller_id, sellerIdForExport);
    return {
        version: '42',
        exportedAt: new Date().toISOString(),
        shop: {
            name: shopMeta.shopRealName || shopRealName || shopName || 'Unknown Shop',
            aadvid: primaryAadvid,
            oec_seller_id: oec_seller_id || '',
            seller_id: seller_id || '',
            bc_id: bc_id || '',
            uid: uid || '',
            shopAvatar: shopAvatar || shopMeta.shopAvatar || '',
            shopRealName: shopMeta.shopRealName || shopRealName || shopName || '',
            canonical_shop_id: canonicalShopId,
            ads_accounts: adsAccounts.filter(acc => acc.aadvid !== primaryAadvid),
            mainAccountLabel: adsAccounts.find(acc => acc.aadvid === primaryAadvid)?.label || '',
            shopTimezone: shopMeta.shopTimezone || '',
            shopRegion: shopMeta.shopRegion || '',
            shopCode: shopMeta.shopCode || '',
            passportEmail: shopMeta.passportEmail || ''
        },
        shop_meta: {
            ...shopMeta,
            canonical_shop_id: canonicalShopId,
            ads_accounts_count: adsAccounts.length
        },
        ads_accounts: adsAccounts,
        cookies
    };
}

function bgIsBusinessCenterAccountNode(item = {}) {
    return !!(
        item.user_role ||
        item.adv_count_in_bc !== undefined ||
        item.user_count_in_bc !== undefined ||
        item.customer_record_type !== undefined ||
        item.billing_info_exist !== undefined ||
        String(item.role || '') === '99'
    );
}

function bgExtractAccountSwitchAdsAccounts(json) {
    const roots = json?.data?.data || json?.data?.list || json?.data || [];
    const map = new Map();
    const addAccount = (item = {}, parentBc = null) => {
        const aadvid = bgFirstText(item.aadvid, item.advertiser_id, item.adv_id, item.id);
        if (!/^\d{12,}$/.test(aadvid)) return;
        const label = bgFirstText(item.label, item.name, item.advertiser_name, item.account_name, aadvid);
        const prev = map.get(aadvid) || {};
        const bcId = bgFirstText(item.bc_id, item.business_center_id, item.parent_bc_id, item.org_id, parentBc?.id, prev.bc_id, prev.org_id);
        map.set(aadvid, {
            ...prev,
            aadvid,
            label,
            name: label,
            enabled: item.enabled !== false,
            status: item.status,
            role: item.role,
            country: item.country || prev.country || '',
            currency: item.currency || prev.currency || '',
            bc_id: bcId,
            org_id: bgFirstText(item.org_id, item.shop_authorized_bc, bcId, prev.org_id),
            shop_authorized_bc: bgFirstText(item.shop_authorized_bc, item.org_id, bcId, prev.shop_authorized_bc),
            bc_name: bgFirstText(item.bc_name, item.business_center_name, parentBc?.name, prev.bc_name),
            source: 'account_switch_list'
        });
    };
    const walk = (node, parentBc = null, depth = 0) => {
        if (!node || depth > 8) return;
        if (Array.isArray(node)) {
            node.forEach(item => walk(item, parentBc, depth + 1));
            return;
        }
        if (typeof node !== 'object') return;
        const isBc = bgIsBusinessCenterAccountNode(node);
        if (!isBc) addAccount(node, parentBc);
        const nextParent = isBc && node.id ? node : parentBc;
        if (Array.isArray(node.child)) {
            node.child.forEach(item => walk(item, nextParent, depth + 1));
        }
        Object.keys(node).forEach(k => {
            if (k === 'child' || /cookie|token|csrf|html|style|script/i.test(k)) return;
            const value = node[k];
            if (value && typeof value === 'object') walk(value, nextParent, depth + 1);
        });
    };
    walk(roots);
    return Array.from(map.values());
}

async function bgFetchAccountSwitchAdsAccounts(currentAadvid = '') {
    if (!currentAadvid) return [];
    const csrf = await bgGetCsrfTokenForUrl('https://ads.tiktok.com');
    const msToken = await bgGetCookieValueForUrl('https://ads.tiktok.com', 'msToken');
    const tokenPart = msToken ? `&msToken=${encodeURIComponent(msToken)}` : '';
    const url = `https://ads.tiktok.com/api/v2/i18n/account/account_switch_list/?aadvid=${encodeURIComponent(currentAadvid)}${tokenPart}`;
    const headers = {
        'accept': 'application/json, text/plain, */*',
        'x-csrftoken': csrf,
        'trace-log-adv-id': currentAadvid
    };
    const referrer = `https://ads.tiktok.com/i18n/dashboard?aadvid=${encodeURIComponent(currentAadvid)}`;
    const json = await bgWithTimeout(
        bgFetchJsonSafe(url, { headers, credentials: 'include', referrer }),
        3500,
        null
    );
    if (!json || json.code !== 0) return [];
    const accounts = bgExtractAccountSwitchAdsAccounts(json);
    if (accounts.length) {
        console.log('[Stonk BG] account_switch_list ads accounts:', accounts.length);
    }
    return accounts;
}

async function bgFetchSellerExportMetadata(sellerId, currentAadvid = '') {
    if (!sellerId) return { adsAccounts: [], shopMeta: {} };
    const csrf = await bgGetTikTokCsrfToken();
    const headers = {
        'accept': 'application/json, text/plain, */*',
        'x-csrftoken': csrf
    };
    const qs = `locale=vi&language=vi&oec_seller_id=${encodeURIComponent(sellerId)}`;
    const referrer = 'https://seller-vn.tiktok.com/ads-creation/dashboard?origin=SC_ads_tab_button_PC&mpa=1&type=product';

    const [advsRes, prefillRes, ttListRes, accountSwitchAccounts] = await Promise.all([
        bgFetchJsonSafe(`https://seller-vn.tiktok.com/oec_ads/shopping/v1/adv/get_user_own_advs?${qs}`, { headers, credentials: 'include', referrer }),
        bgFetchJsonSafe(`https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/get_bc_creation_prefill_info?${qs}`, { headers, credentials: 'include', referrer }),
        bgFetchJsonSafe(`https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/tt_list?${qs}`, { headers, credentials: 'include', referrer }),
        bgFetchAccountSwitchAdsAccounts(currentAadvid).catch(() => [])
    ]);

    const advs = advsRes?.code === 0 ? (advsRes.data?.user_own_advs || []) : [];
    const adsAccounts = bgNormalizeAdsAccounts([
        ...advs.map(a => ({
            aadvid: bgFirstText(a.id, a.aadvid, a.advertiser_id),
            label: bgFirstText(a.name, a.label),
            name: bgFirstText(a.name, a.label),
            enabled: true,
            source: 'get_user_own_advs'
        })),
        ...(accountSwitchAccounts || [])
    ], currentAadvid);

    const prefill = prefillRes?.code === 0 ? (prefillRes.data || {}) : {};
    const ttInfo = (ttListRes?.code === 0 && ttListRes.data)
        ? ((ttListRes.data.tt_of_oec && ttListRes.data.tt_of_oec[0]) || (ttListRes.data.tt_of_bc && ttListRes.data.tt_of_bc[0]) || {})
        : {};

    return {
        adsAccounts,
        shopMeta: {
            shopRealName: bgFirstText(prefill.shop_name, ttInfo.name),
            shopAvatar: bgFirstText(ttInfo.avatar, ttInfo.logo),
            shopTimezone: bgFirstText(prefill.shop_timezone),
            shopRegion: bgFirstText(prefill.shop_region),
            shopCode: bgFirstText(prefill.shop_code),
            passportEmail: bgFirstText(prefill.passport_email),
            source: 'seller_export_metadata'
        }
    };
}

async function bgGetSyncContext() {
    const store = await chrome.storage.local.get(['stonk_v30_auth', 'stonk_sync_url', 'stonk_v30_sync_url']);
    const auth = store.stonk_v30_auth || {};
    return {
        auth,
        syncUrl: auth.syncUrl || store.stonk_sync_url || store.stonk_v30_sync_url || STONK_DEFAULT_SYNC_URL
    };
}

async function bgBroadcastAuthInvalid(reason, payload = {}) {
    await chrome.storage.local.remove('stonk_v30_auth');
    chrome.runtime.sendMessage({ action: 'STONK_LOGOUT_EVENT', reason, ...payload }).catch(() => {});
    const tabs = await chrome.tabs.query({}).catch(() => []);
    (tabs || []).forEach(tab => {
        if (tab?.id) chrome.tabs.sendMessage(tab.id, { action: 'STONK_LOGOUT_EVENT', reason, ...payload }).catch(() => {});
    });
}

async function bgCheckRemoteSession(force = false) {
    const { auth, syncUrl } = await bgGetSyncContext();
    if (!auth?.serverAuth || !auth?.token) return { ok: false, skipped: true };
    const today = new Date().toLocaleDateString('en-CA');
    const markerKey = `stonk_license_checked_date:${auth.username || 'user'}`;
    const marker = await chrome.storage.local.get(markerKey).catch(() => ({}));
    if (!force && marker[markerKey] === today) return { ok: true, skipped: true };
    try {
        const resp = await fetch(`${syncUrl}/api/session/check`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: auth.token, client_version: STONK_CLIENT_VERSION })
        });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok || !json.ok) {
            if (['UPGRADE_REQUIRED', 'SUBSCRIPTION_EXPIRED', 'USER_DISABLED', 'SESSION_REVOKED', 'AUTH_INVALID'].includes(json.code)) {
                await bgBroadcastAuthInvalid(json.code, {
                    error: json.error || '',
                    update_url: json.update_url || STONK_UPDATE_URL,
                    renew_url: json.renew_url || STONK_RENEW_URL
                });
            }
            return { ok: false, error: json.error || 'session_check_failed', code: json.code || '' };
        }
        const nextAuth = {
            ...auth,
            role: json.role || auth.role,
            display: json.display || auth.display,
            expires_at: json.expires_at || null,
            days_left: Number.isFinite(Number(json.days_left)) ? Number(json.days_left) : null,
            license_label: json.license_label || auth.license_label || '',
            renew_warning: !!json.renew_warning,
            notices: Array.isArray(json.notices) ? json.notices : [],
            session_version: json.session_version || auth.session_version || 1,
            clientVersion: STONK_CLIENT_VERSION,
            lastRemoteOkAt: Date.now()
        };
        await chrome.storage.local.set({ stonk_v30_auth: nextAuth, [markerKey]: today });
        return { ok: true };
    } catch (error) {
        console.warn('[Stonk BG] license daily check skipped:', error?.message || error);
        return { ok: false, skipped: true };
    }
}

function bgEnsureLicenseDailyAlarm() {
    try {
        const maybePromise = chrome.alarms.create(STONK_LICENSE_DAILY_ALARM, { periodInMinutes: 24 * 60 });
        if (maybePromise && typeof maybePromise.catch === 'function') maybePromise.catch(() => {});
    } catch (_) {}
}
bgEnsureLicenseDailyAlarm();
chrome.runtime.onInstalled.addListener(bgEnsureLicenseDailyAlarm);
chrome.runtime.onStartup.addListener(bgEnsureLicenseDailyAlarm);
chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name === STONK_LICENSE_DAILY_ALARM) bgCheckRemoteSession(false);
});

function bgCookieRefreshQuery(shop = {}, force = false) {
    return {
        force: !!force,
        key: shop.local_key || shop.shop_key || bgCanonicalShopId(shop),
        target_username: shop.source_username || shop.owner_username || shop.owner || '',
        source_username: shop.source_username || shop.owner_username || shop.owner || '',
        source_shop_key: shop.source_shop_key || shop.shop_key || '',
        shop_key: shop.source_shop_key || shop.shop_key || '',
        canonical_shop_id: bgCanonicalShopId(shop),
        aadvid: shop.aadvid || '',
        seller_id: shop.seller_id || '',
        oec_seller_id: shop.oec_seller_id || '',
        cookieFingerprint: shop.cookieFingerprint || shop.cookie_signal || ''
    };
}

function bgIsCookiePayloadNewer(shop = {}, payload = {}, force = false) {
    if (!payload || !Array.isArray(payload.cookies) || payload.cookies.length === 0) return false;
    const nextFp = bgFirstText(payload.cookieFingerprint, payload.cookie_fingerprint, payload.shop?.cookieFingerprint, payload.shop?.cookie_signal);
    const curFp = bgFirstText(shop.cookieFingerprint, shop.cookie_fingerprint, shop.cookie_signal);
    if (nextFp && curFp && nextFp === curFp && !force) return false;
    const nextAt = Date.parse(bgFirstText(payload.cookieUpdatedAt, payload.cookie_updated_at, payload.exportedAt, payload.shop?.cookieUpdatedAt));
    const curAt = Date.parse(bgFirstText(shop.cookieUpdatedAt, shop.cookie_updated_at, shop.exportedAt));
    if (!force && nextAt && curAt && nextAt <= curAt && (!nextFp || !curFp)) return false;
    return true;
}

function bgMergeFreshCookiePayload(shop = {}, payload = {}) {
    const payloadShop = payload.shop || {};
    const nextAadvid = bgFirstText(shop.aadvid, payloadShop.aadvid);
    const mergedAccounts = bgMergeAdsAccountsPreservingSelection(
        shop,
        payloadShop.ads_accounts || payload.ads_accounts || [],
        nextAadvid
    );
    const stableShopName = bgPickStableShopName(shop.shopRealName, shop.name, payloadShop.shopRealName, payloadShop.name);
    return {
        ...shop,
        name: stableShopName,
        shopRealName: stableShopName,
        shopAvatar: bgFirstText(payloadShop.shopAvatar, payloadShop.shopLogo, shop.shopAvatar),
        aadvid: nextAadvid,
        oec_seller_id: bgFirstText(payloadShop.oec_seller_id, shop.oec_seller_id),
        seller_id: bgFirstText(payloadShop.seller_id, shop.seller_id),
        bc_id: bgFirstText(payloadShop.bc_id, shop.bc_id),
        uid: bgFirstText(payloadShop.uid, shop.uid),
        canonical_shop_id: bgFirstText(payloadShop.canonical_shop_id, payload.canonical_shop_id, shop.canonical_shop_id, bgCanonicalShopId(payloadShop), bgCanonicalShopId(shop)),
        source_username: bgFirstText(shop.source_username, payload.owner_username, payload.source_username),
        source_shop_key: bgFirstText(shop.source_shop_key, payload.shop_key, payload.source_shop_key),
        cookies: payload.cookies || shop.cookies || [],
        ads_accounts: mergedAccounts.filter(a => a.aadvid !== nextAadvid),
        cookieFingerprint: bgFirstText(payload.cookieFingerprint, payload.cookie_fingerprint, payloadShop.cookieFingerprint, shop.cookieFingerprint),
        cookieUpdatedAt: bgFirstText(payload.cookieUpdatedAt, payload.cookie_updated_at, payloadShop.cookieUpdatedAt, payload.exportedAt, shop.cookieUpdatedAt),
        exportedAt: bgFirstText(payload.exportedAt, shop.exportedAt),
        __cookieRefreshed: true
    };
}

function bgCookiePayloadShop(payload = {}) {
    const payloadShop = payload.shop || {};
    return {
        ...payloadShop,
        canonical_shop_id: bgFirstText(payloadShop.canonical_shop_id, payload.canonical_shop_id),
        source_shop_key: bgFirstText(payloadShop.source_shop_key, payload.shop_key, payload.source_shop_key),
        oec_seller_id: bgFirstText(payloadShop.oec_seller_id, payload.oec_seller_id),
        seller_id: bgFirstText(payloadShop.seller_id, payload.seller_id),
        shop_id: bgFirstText(payloadShop.shop_id, payload.shop_id),
        aadvid: bgFirstText(payloadShop.aadvid, payload.aadvid)
    };
}

function bgNormalizeNameForIdentity(value = '') {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function bgCookiePayloadMatchesRequestedShop(shop = {}, payload = {}) {
    const payloadShop = bgCookiePayloadShop(payload);
    const requestedStrong = bgStrongShopIdentityTokens(shop);
    const payloadStrong = bgStrongShopIdentityTokens(payloadShop);

    if (requestedStrong.size && payloadStrong.size) {
        for (const token of requestedStrong) {
            if (payloadStrong.has(token)) return true;
        }
        return false;
    }

    const requestSourceKey = String(shop.source_shop_key || shop.shop_key || '').trim();
    const payloadSourceKey = String(payloadShop.source_shop_key || payloadShop.shop_key || '').trim();
    if (requestSourceKey && payloadSourceKey && requestSourceKey !== payloadSourceKey) return false;

    const requestName = bgNormalizeNameForIdentity(shop.shopRealName || shop.name);
    const payloadName = bgNormalizeNameForIdentity(payloadShop.shopRealName || payloadShop.name);
    if (!requestedStrong.size && !payloadStrong.size && requestName && payloadName && requestName !== payloadName) return false;

    return true;
}

function bgStrongShopIdentityTokens(shop = {}, key = '') {
    const aadvid = String(shop.aadvid || '').trim();
    const tokens = [
        key,
        shop.local_key,
        shop.canonical_shop_id,
        shop.source_shop_key,
        shop.oec_seller_id,
        shop.seller_id,
        shop.shop_id,
        shop.id
    ]
        .map(v => String(v || '').trim())
        .filter(v => v && v !== aadvid);
    return new Set(tokens);
}

function bgShopIdentityHasStrongMatch(record = {}, key = '', shop = {}) {
    const recordTokens = bgStrongShopIdentityTokens(record, key);
    const shopTokens = bgStrongShopIdentityTokens(shop);
    for (const token of shopTokens) {
        if (recordTokens.has(token)) return true;
    }
    return false;
}

function bgIsAadvidSharedInBucket(bucket = {}, aadvid = '') {
    const id = String(aadvid || '').trim();
    if (!id) return false;
    let count = 0;
    Object.keys(bucket || {}).forEach(key => {
        const record = bucket[key] || {};
        if (String(record.aadvid || '') === id) count++;
    });
    return count > 1;
}

function bgShopRecordMatches(record = {}, key = '', shop = {}) {
    if (bgShopIdentityHasStrongMatch(record, key, shop)) return true;

    const recordAadvid = String(record.aadvid || '').trim();
    const shopAadvid = String(shop.aadvid || '').trim();
    const recordHasStrongId = bgStrongShopIdentityTokens(record, key).size > 0;
    const shopHasStrongId = bgStrongShopIdentityTokens(shop).size > 0;

    // aadvid is an Ads account id, not a shop id. Only use it as a last-resort
    // match when neither side has a stronger shop identity.
    return !!recordAadvid && recordAadvid === shopAadvid && !recordHasStrongId && !shopHasStrongId;
}

async function bgPersistFreshCookieShop(updatedShop) {
    try {
        const store = await chrome.storage.local.get(['stonk_multi_shops', 'stonk_rp_shops']);
        const patchBucket = (bucket = {}) => {
            let changed = false;
            const out = { ...bucket };
            const aadvidIsShared = bgIsAadvidSharedInBucket(out, updatedShop.aadvid);
            Object.keys(out).forEach(key => {
                const record = out[key] || {};
                if (!bgShopRecordMatches(record, key, updatedShop)) return;
                if (aadvidIsShared && !bgShopIdentityHasStrongMatch(record, key, updatedShop)) return;
                const stableShopName = bgPickStableShopName(record.shopRealName, record.name, updatedShop.shopRealName, updatedShop.name);
                out[key] = {
                    ...record,
                    ...updatedShop,
                    name: stableShopName,
                    shopRealName: stableShopName,
                    local_key: record.local_key || key,
                    cookies: updatedShop.cookies,
                    ads_accounts: updatedShop.ads_accounts || record.ads_accounts || []
                };
                delete out[key].__cookieRefreshed;
                changed = true;
            });
            return { out, changed };
        };
        const multi = patchBucket(store.stonk_multi_shops || {});
        const report = patchBucket(store.stonk_rp_shops || {});
        const setObj = {};
        if (multi.changed) setObj.stonk_multi_shops = multi.out;
        if (report.changed) setObj.stonk_rp_shops = report.out;
        if (Object.keys(setObj).length) await chrome.storage.local.set(setObj);
        if (Object.keys(setObj).length && updatedShop.__adsCookieWarmed) {
            await bgUploadLocalShopsAfterCookieWarmup(updatedShop);
        }
    } catch (e) {
        console.warn('[Stonk BG] persist refreshed cookies failed:', e.message);
    }
}

async function bgUploadLocalShopsAfterCookieWarmup(updatedShop = {}) {
    try {
        const { auth, syncUrl } = await bgGetSyncContext();
        if (!auth || !auth.username || !auth.token || !syncUrl) return;
        if (auth.role === 'admin' && updatedShop.source_username && updatedShop.source_username !== auth.username) {
            console.log('[Stonk BG] Skip cloud upload for warmed Ads cookie from child shop:', updatedShop.source_username);
            return;
        }

        const store = await chrome.storage.local.get(['stonk_multi_shops', 'stonk_shop_order']);
        const shops = store.stonk_multi_shops || {};
        if (!Object.keys(shops).length) return;
        const order = Array.isArray(store.stonk_shop_order) ? store.stonk_shop_order : Object.keys(shops);
        const resp = await fetch(`${syncUrl}/api/upload`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: auth.username,
                token: auth.token,
                shops,
                order,
                uploaded_at: new Date().toISOString(),
                reason: 'ads_cookie_warmup'
            })
        });
        const payload = await resp.json().catch(() => null);
        if (!resp.ok || !payload?.ok) {
            console.warn('[Stonk BG] Ads cookie warmup cloud upload failed:', resp.status, payload?.error || payload?.msg || '');
            return;
        }
        console.log('[Stonk BG] Ads cookie warmup uploaded to cloud:', updatedShop.name || updatedShop.aadvid || '');
    } catch (e) {
        console.warn('[Stonk BG] Ads cookie warmup cloud upload exception:', e.message);
    }
}

async function bgRefreshShopCookiesFromServer(shop = {}, opts = {}) {
    const shopLabel = shop.name || shop.aadvid || '(unknown)';
    try {
        const { auth, syncUrl } = await bgGetSyncContext();
        if (!auth || auth.role !== 'admin' || !auth.token || !syncUrl) return shop;

        const query = bgCookieRefreshQuery(shop, !!opts.force);
        console.log(`[Stonk BG] 🍪 CookieRefresh [${shopLabel}] query:`, {
            reason: opts.reason || '?',
            target_username: query.target_username || '(empty!)',
            canonical_shop_id: query.canonical_shop_id || '(empty!)',
            cookieFingerprint: query.cookieFingerprint ? query.cookieFingerprint.slice(0, 12) + '...' : '(none)',
            force: query.force
        });

        const resp = await fetch(`${syncUrl}/api/admin/get-latest-shop-cookies`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...query, admin_token: auth.token })
        });

        const payload = await resp.json().catch(() => null);

        if (!resp.ok || !payload) {
            console.warn(`[Stonk BG] 🍪 CookieRefresh [${shopLabel}] ❌ HTTP ${resp.status} hoặc parse lỗi`, payload);
            return shop;
        }
        if (!payload.ok) {
            console.warn(`[Stonk BG] 🍪 CookieRefresh [${shopLabel}] ❌ Server trả ok=false:`, payload.error || payload.msg || JSON.stringify(payload).slice(0, 120));
            return shop;
        }
        if (!bgCookiePayloadMatchesRequestedShop(shop, payload)) {
            const payloadShop = bgCookiePayloadShop(payload);
            console.warn(`[Stonk BG] 🍪 CookieRefresh [${shopLabel}] ⛔ Bỏ qua payload không khớp shop`, {
                requested: {
                    local_key: shop.local_key || '',
                    source_shop_key: shop.source_shop_key || '',
                    oec_seller_id: shop.oec_seller_id || '',
                    seller_id: shop.seller_id || '',
                    aadvid: shop.aadvid || '',
                    name: shop.shopRealName || shop.name || ''
                },
                received: {
                    source_shop_key: payloadShop.source_shop_key || '',
                    oec_seller_id: payloadShop.oec_seller_id || '',
                    seller_id: payloadShop.seller_id || '',
                    aadvid: payloadShop.aadvid || '',
                    name: payloadShop.shopRealName || payloadShop.name || ''
                }
            });
            return shop;
        }

        const isNewer = bgIsCookiePayloadNewer(shop, payload, !!opts.force);
        if (!isNewer) {
            const nextFp = bgFirstText(payload.cookieFingerprint, payload.cookie_fingerprint, payload.shop?.cookieFingerprint);
            const curFp  = bgFirstText(shop.cookieFingerprint, shop.cookie_fingerprint, shop.cookie_signal);
            const nextAt = bgFirstText(payload.cookieUpdatedAt, payload.cookie_updated_at, payload.exportedAt);
            const curAt  = bgFirstText(shop.cookieUpdatedAt, shop.cookie_updated_at, shop.exportedAt);
            console.log(`[Stonk BG] 🍪 CookieRefresh [${shopLabel}] ⏩ Bỏ qua — cookie không mới hơn`, {
                serverFP: nextFp ? nextFp.slice(0, 12) : '(none)',
                localFP: curFp ? curFp.slice(0, 12) : '(none)',
                serverAt: nextAt || '(none)',
                localAt: curAt || '(none)',
                serverCookieCount: Array.isArray(payload.cookies) ? payload.cookies.length : 0
            });
            return shop;
        }

        const updated = bgMergeFreshCookiePayload(shop, payload);
        await bgPersistFreshCookieShop(updated);
        console.log(`[Stonk BG] ✅ Cookie refreshed from server [${shopLabel}]:`, {
            cookieCount: (updated.cookies || []).length,
            updatedAt: updated.cookieUpdatedAt || '(none)',
            fingerprint: updated.cookieFingerprint ? updated.cookieFingerprint.slice(0, 12) + '...' : '(none)'
        });
        return updated;

    } catch (e) {
        console.warn(`[Stonk BG] 🍪 CookieRefresh [${shopLabel}] ❌ Exception:`, e.message);
        return shop;
    }
}

function bgAutoChatBaseUrl() {
    return chrome.runtime.getURL('pages/auto_chat.html');
}

function bgEnsureAutoChatRuntime() {
    const autoChatUrl = bgAutoChatBaseUrl();
    chrome.tabs.query({ url: `${autoChatUrl}*` }, tabs => {
        if ((tabs || []).some(tab => tab.id)) return;
        chrome.tabs.create({ url: `${autoChatUrl}?runtime=1`, active: false }, tab => {
            if (tab?.id) chrome.tabs.update(tab.id, { autoDiscardable: false }, () => {});
        });
    });
}

function bgCloseAutoChatRuntime() {
    const runtimeUrl = `${bgAutoChatBaseUrl()}?runtime=1`;
    chrome.tabs.query({ url: runtimeUrl }, tabs => {
        const ids = (tabs || []).map(tab => tab.id).filter(Boolean);
        if (ids.length) chrome.tabs.remove(ids, () => {});
    });
}

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes.stonk_auto_chat_live_runner) return;
    const runner = changes.stonk_auto_chat_live_runner.newValue || {};
    if (runner.desired) bgEnsureAutoChatRuntime();
    else if (runner.source === 'live_tab' || runner.source === 'live_stop') bgCloseAutoChatRuntime();
});

chrome.storage.local.get(['stonk_auto_chat_live_runner'], data => {
    if (data.stonk_auto_chat_live_runner?.desired) bgEnsureAutoChatRuntime();
});

async function bgHandleSellerLiteSignal(payload = {}, sender = {}) {
    const info = payload.info || {};
    const ids = payload.ids || {};
    const sourceUrl = String(sender?.tab?.url || payload.url || '');
    const identity = {
        seller_id: bgFirstText(info.seller_id, ids.seller_id, ids.oec_seller_id),
        oec_seller_id: bgFirstText(ids.oec_seller_id, info.oec_seller_id, info.seller_id),
        aadvid: bgFirstText(ids.aadvid, payload.aadvid),
        shopRealName: bgFirstText(info.shop_name, payload.shop_name),
        name: bgFirstText(info.shop_name, payload.shop_name),
        sourceUrl,
        verifiedAt: Date.now(),
        source: 'seller_cookie_lite'
    };
    if (!identity.seller_id && !identity.oec_seller_id) {
        await chrome.storage.local.set({
            stonk_seller_lite_status: {
                captured: false,
                reason: /\/(account\/register|login|passport)(?:[/?#]|$)/i.test(sourceUrl)
                    ? 'login_or_register_page'
                    : 'seller_identity_missing',
                sourceUrl,
                checkedAt: Date.now()
            }
        });
        return { ok: true, captured: false, reason: 'seller_identity_missing' };
    }
    await chrome.storage.local.set({
        stonk_seller_lite_identity: identity,
        stonk_seller_lite_status: {
            captured: true,
            reason: 'verified_identity',
            sourceUrl,
            checkedAt: Date.now()
        }
    });

    const store = await chrome.storage.local.get(['stonk_multi_shops', 'stonk_rp_shops']);
    const candidates = [];
    for (const bucket of [store.stonk_multi_shops || {}, store.stonk_rp_shops || {}]) {
        Object.keys(bucket).forEach(key => {
            const shop = bucket[key] || {};
            if (bgShopRecordMatches(shop, key, identity)) candidates.push(shop);
        });
    }
    if (!candidates.length) return { ok: true, captured: true, matched: false };

    const cookies = await bgCollectTikTokCookiesSafe();
    const score = bgAdsCookieScore(cookies);
    if (!cookies.length || score < 4) {
        console.warn('[Stonk BG] Seller-lite cookie capture skipped: weak/login cookie jar', { score, count: cookies.length });
        return { ok: true, captured: true, matched: true, saved: false, reason: 'weak_cookie_jar' };
    }

    const shop = candidates[0];
    const updated = {
        ...shop,
        cookies: bgMergeCookieArrays(shop.cookies || [], cookies),
        cookieFingerprint: bgCookieFingerprint(cookies),
        cookieUpdatedAt: new Date().toISOString(),
        cookieRefreshReason: 'seller_lite_verified',
        verifiedSellerId: bgFirstText(identity.oec_seller_id, identity.seller_id),
        verifiedAt: new Date().toISOString(),
        lastGoodAt: new Date().toISOString(),
        failureReason: ''
    };
    await bgPersistFreshCookieShop(updated);
    console.log('[Stonk BG] Seller-lite saved verified current cookies:', updated.name || updated.verifiedSellerId);
    return { ok: true, captured: true, matched: true, saved: true, score };
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'STONK_SELLER_LITE_SIGNAL') {
        bgHandleSellerLiteSignal(request, sender)
            .then(sendResponse)
            .catch(err => sendResponse({ ok: false, error: err.message, code: err.code || '' }));
        return true;
    }
    if (request.action === 'STONK_BG_HEALTH') {
	        sendResponse({
	            ok: true,
	            version: 'V56.5.1',
	            ts: Date.now()
	        });
        return true;
    }
    if (request.action === 'reset_report_scheduler') {
        bgRpResetSchedulerState('Đã dừng/reset thủ công')
            .then(sendResponse)
            .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
        return true;
    }
    if (request.action === 'STONK_LIVE_STORAGE_GET') {
        chrome.storage.local.get(request.keys || null, data => {
            sendResponse({ ok: !chrome.runtime.lastError, data: data || {}, error: chrome.runtime.lastError?.message || '' });
        });
        return true;
    }
	    if (request.action === 'STONK_LIVE_STORAGE_SET') {
	        chrome.storage.local.set(request.data || {}, () => {
	            sendResponse({ ok: !chrome.runtime.lastError, error: chrome.runtime.lastError?.message || '' });
	        });
	        return true;
	    }
	    if (request.action === 'STONK_OPEN_AUTO_CHAT_TAB') {
	        const autoChatUrl = bgAutoChatBaseUrl();
	        const targetUrl = request.url || `${autoChatUrl}?embedded=tab`;
	        chrome.tabs.query({ url: `${autoChatUrl}*` }, tabs => {
	            const existing = (tabs || []).find(t => t.id);
	            if (existing) {
	                chrome.tabs.update(existing.id, { active: true, url: targetUrl, autoDiscardable: false }, () => {
	                    if (existing.windowId) chrome.windows.update(existing.windowId, { focused: true }, () => {});
	                    sendResponse({ ok: !chrome.runtime.lastError, tabId: existing.id, reused: true, error: chrome.runtime.lastError?.message || '' });
	                });
	            } else {
	                chrome.tabs.create({ url: targetUrl, active: true }, tab => {
	                    sendResponse({ ok: !chrome.runtime.lastError, tabId: tab?.id || null, reused: false, error: chrome.runtime.lastError?.message || '' });
	                });
	            }
	        });
	        return true;
	    }
	    if (request.action === 'STONK_TIKWM_FETCH' || request.type === 'TIKWM_FETCH') {
        bgFetchTikwmNoLogo(request.url)
            .then(data => sendResponse({ ok: true, data }))
            .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
        return true;
    }
    if (request.action === 'STONK_DOWNLOAD_FILE') {
        try {
            const url = request.url || '';
            if (!url) {
                sendResponse({ ok: false, error: 'missing download url' });
                return true;
            }
            chrome.downloads.download({
                url,
                filename: bgSafeDownloadFilename(request.filename || 'stonk-video.mp4'),
                saveAs: false,
                conflictAction: 'uniquify'
            }, downloadId => {
                const err = chrome.runtime.lastError;
                if (err) sendResponse({ ok: false, error: err.message });
                else sendResponse({ ok: true, downloadId });
            });
        } catch (err) {
            sendResponse({ ok: false, error: err?.message || String(err) });
        }
        return true;
    }
    // V30 Master Admin Access Handler
    if (request.action === 'ADMIN_ACCESS_SHOP') {
        const shop = request.shop;
        if (!shop || !shop.cookies) {
            sendResponse({ success: false, error: 'Dữ liệu shop không hợp lệ' });
            return true;
        }
        (async () => {
	            const freshShop = await bgRefreshShopCookiesFromServer(shop, { force: false, reason: 'admin_access' });
	            console.log('[Stonk BG] 👑 Admin Access Shop triggered for:', freshShop.name);
	            await bgRunCookieMutation('admin_access_shop', freshShop, async () => {
	                await cleanTikTokCookies();
	                await applyShopCookies(freshShop.cookies);
	            });
	            chrome.tabs.create({ url: 'https://seller-vn.tiktok.com/', active: true });
	            sendResponse({ success: true });
	        })().catch(err => sendResponse({ success: false, error: err.message, code: err.code || '' }));
        return true;
    }
    if (request.action === 'keep_alive_ping') {
        if (Math.random() > 0.95) console.log('[Stonk BG] Heartbeat ping received');
        sendResponse({ ok: true });
        return true;
    }
    if (request.action === 'STONK_LOGIN_SUCCESS') {
        bgSenderNameCache = '';
        (async () => {
            await bgEnsureReportAlarm();
            await bgRpSetSchedulerPause('', '');
            bgScheduleReportContinuation(1000);
            sendResponse({ ok: true });
        })().catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
        return true;
    }
    // Lắng nghe sự kiện LOGOUT để dọn dẹp tiến trình chạy ngầm
    if (request.action === 'STONK_LOGOUT_EVENT' || request.action === 'STONK_LOGOUT') {
        console.log('[Stonk BG] LOGOUT event received — Pausing scheduler, alarm remains active');
        (async () => {
            await bgRpSetSchedulerPause('auth', request.reason || 'Đã đăng xuất');
            await bgEnsureReportAlarm();
            sendResponse({ ok: true });
        })().catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
        return true;
    }
    if (request.action === 'get_currency_config') {
        (async () => {
            const config = await bgGetCurrencyConfig();
            bgRefreshCurrencyRates({ force: false }).catch(() => {});
            sendResponse({ ok: true, config });
        })().catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
        return true;
    }
    if (request.action === 'save_currency_config') {
        (async () => {
            const current = await bgGetCurrencyConfig();
            const incoming = request.config || {};
            const config = await bgSaveCurrencyConfig({
                ...current,
                ...incoming,
                manualRates: incoming.manualRates || current.manualRates || {},
                fallbackRates: { ...(current.fallbackRates || {}), ...(incoming.fallbackRates || {}) }
            });
            sendResponse({ ok: true, config });
        })().catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
        return true;
    }
    if (request.action === 'refresh_currency_rates') {
        (async () => {
            const result = await bgRefreshCurrencyRates({ force: true });
            sendResponse({ ok: !!result.ok, config: result.config, errors: result.errors || [], skipped: !!result.skipped });
        })().catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
        return true;
    }
    if (request.action === "open_perf_window") {
        let now = new Date();
        let startTs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).getTime();
        let endTs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).getTime();
        let dashUrl = `https://seller-vn.tiktok.com/ads-creation/dashboard?type=product&shop_region=VN&list_order_field=cost&list_order_type=descend&list_status=delivery_ok&list_start_date=${startTs}&list_end_date=${endTs}`;
        chrome.windows.create({
            url: dashUrl,
            type: 'popup',
            width: 1200,
            height: 800,
            focused: true
        });
        sendResponse({ success: true });
        return true;
    }
    if (request.action === "open_tabs") {
        const urls = request.urls || [];
        urls.forEach(item => {
            if (typeof item === 'string') chrome.tabs.create({ url: item, active: true });
            else if (item && item.url) chrome.tabs.create({ url: item.url, active: item.active !== false });
        });
        sendResponse({ success: true });
        return true;
    }
    if (request.action === "activate_tab") {
        if (sender.tab && sender.tab.id) {
            chrome.tabs.update(sender.tab.id, { active: true });
        }
        sendResponse({ success: true });
        return true;
    }
    if (request.action === "activate_parent_tab") {
        // Return to the tab that opened this edit tab (or first dashboard tab)
        if (sender.tab) {
            chrome.tabs.query({ windowId: sender.tab.windowId }, (tabs) => {
                // Find dashboard tab (not the current edit tab)
                let dashTab = tabs.find(t => t.id !== sender.tab.id && t.url && t.url.includes('/ads-creation/dashboard'));
                if (dashTab) {
                    chrome.tabs.update(dashTab.id, { active: true });
                } else if (tabs.length > 0) {
                    // Fallback: activate previous tab
                    let idx = tabs.findIndex(t => t.id === sender.tab.id);
                    let prevTab = tabs[Math.max(0, idx - 1)];
                    if (prevTab && prevTab.id !== sender.tab.id) chrome.tabs.update(prevTab.id, { active: true });
                }
            });
        }
        sendResponse({ success: true });
        return true;
    }
    if (request.action === "close_current_tab") {
        if (sender.tab && sender.tab.id) {
            chrome.tabs.remove(sender.tab.id);
        }
        sendResponse({ success: true });
        return true;
    }
    if (request.action === "toggle_panel") {
        sendResponse({ success: true });
        return true;
    }
    // Direct GMV Max API — fetch overview + all campaigns
    if (request.action === "fetch_gmv_api") {
        let { aadvid, oec_seller_id, bc_id } = request;
        if (!aadvid || !oec_seller_id) { sendResponse({ error: 'missing ids' }); return true; }

        let base = `https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/stat`;
        let params = `locale=vi&language=vi&oec_seller_id=${oec_seller_id}&aadvid=${aadvid}${bc_id ? '&bc_id=' + bc_id : ''}`;
        let hdrs = { 'Accept': 'application/json, text/plain, */*', 'Content-Type': 'application/json; charset=UTF-8' };

        const adsTimezone = bgInferAdsTimezone({
            adsTimezone: request.adsTimezone || request.timezone || '',
            adsCurrency: request.adsCurrency || request.currency || ''
        }, '');
        const adsLagDays = bgInferAdsDateLagDays(request, null);
        const adsDateCtx = bgDateContextForOffset(bgParseTimezoneOffsetMinutes(adsTimezone), new Date(), adsLagDays);
        const adsDate = adsDateCtx.today;
        let startTs = new Date(`${adsDate}T00:00:00${adsDateCtx.label.replace('UTC', '')}`).getTime();
        let endTs = new Date(`${adsDate}T23:59:59${adsDateCtx.label.replace('UTC', '')}`).getTime();

        // Overview stats body
	        let overviewBody = bgBuildAdsOverviewBody(adsDate, adsDate);

        // Campaign list body
        let campaignBody = {
            query_list: [
                "campaign_eligible_status", "campaign_eligible_reject_reason", "campaign_eligible_roi",
                "campaign_opt_status", "campaign_name", "campaign_primary_status", "campaign_status",
                "campaign_target_roi_budget", "cost", "compensation_info", "gmax_advance_mode",
                "template_ad_schedule_type", "campaign_no_bid_budget", "campaign_additional_budget",
                "template_ad_roas_bid", "campaign_budget_mode", "campaign_create_channel",
                "template_ad_start_time", "template_ad_end_time", "billed_cost",
                "auto_increase_budget_effective_budget", "onsite_roi2_shopping_sku",
                "cost_per_onsite_roi2_shopping_sku", "onsite_roi2_shopping_value",
                "onsite_roi2_shopping", "basic_cost", "basic_onsite_roi2_shopping",
                "creative_nobid_cost", "session_info", "gmv_max_bid_type",
                "campaign_target_roi_budget_mode", "promotion_days_mode", "in_promotion_days",
                "promotion_days_roas_bid_multiplier", "promotion_days_budget_multiplier",
                "promotion_days_schedules", "all_boost_cost"
            ],
            campaign_shop_automation_type: 2,
            campaign_status: ["delivery_ok", "campaign_not_delivery"],
            start_time: adsDate,
            end_time: adsDate,
            external_type_list: ["307", "304", "305"],
            keyword: "",
            keyword_type: 0,
            order_field: "cost",
            order_type: 1,
            page: 1,
            page_size: 100
        };

        // Fetch overview + campaigns in parallel
        Promise.all([
            fetch(`${base}/post_overview_stat?${params}`, { method: 'POST', credentials: 'include', headers: hdrs, body: JSON.stringify(overviewBody) }).then(r => r.json()).catch(() => null),
            fetch(`${base}/post_campaign_list?${params}`, { method: 'POST', credentials: 'include', headers: hdrs, body: JSON.stringify(campaignBody) }).then(r => r.json()).catch(() => null)
        ]).then(async ([overview, campaigns]) => {
            let result = { overview: null, campaigns: [], adsTimezone: adsDateCtx.label, adsDateLagDays: adsDateCtx.lagDays, adsDateRange: { start: adsDate, end: adsDate, lagDays: adsDateCtx.lagDays } };

            if (overview && overview.code === 0) result.overview = overview.data;

            if (campaigns && campaigns.code === 0 && campaigns.data) {
                result.campaigns = campaigns.data.table || [];
                // Handle pagination — fetch remaining pages
                let pagination = campaigns.data.pagination;
                if (pagination && pagination.page_count > 1) {
                    for (let p = 2; p <= pagination.page_count; p++) {
                        try {
                            let pageBody = { ...campaignBody, page: p };
                            let pageRes = await fetch(`${base}/post_campaign_list?${params}`, { method: 'POST', credentials: 'include', headers: hdrs, body: JSON.stringify(pageBody) });
                            let pageJson = await pageRes.json();
                            if (pageJson && pageJson.code === 0 && pageJson.data && pageJson.data.table) {
                                result.campaigns = result.campaigns.concat(pageJson.data.table);
                            }
                        } catch (e) { }
                    }
                }
            }

            sendResponse(result);
        }).catch(err => {
            sendResponse({ error: err.message });
        });
        return true;
    }
    // Fetch access token and use it for API calls
    if (request.action === "fetch_access_token") {
        let aadvid = request.aadvid;
        let uid = request.uid || '';
        if (!aadvid) { sendResponse({ error: 'no aadvid' }); return true; }

        let tokenUrl = `https://ads.tiktok.com/api/v1/self-serve/athena/access_token/?aadvid=${aadvid}&app_id=6&lib_token=ad_platform&country=VN${uid ? '&uid=' + uid : ''}&employee_id=0`;
        fetch(tokenUrl, { credentials: 'include', headers: { 'Accept': 'application/json' } })
            .then(res => res.json())
            .then(tokenJson => {
                if (!tokenJson || tokenJson.code !== 0) {
                    sendResponse({ error: 'token_error', msg: tokenJson?.msg });
                    return;
                }
                let token = tokenJson.data?.access_token || tokenJson.data?.token || '';
                sendResponse({ token: token, data: tokenJson.data });
            })
            .catch(err => sendResponse({ error: err.message }));
        return true;
    }
    // Direct API call for balance + billing type + threshold detection (all-in-one)
    if (request.action === "fetch_balance_api") {
        let aadvid = request.aadvid;
        if (!aadvid) { sendResponse({ error: 'no aadvid' }); return true; }
        (async () => {
            let result = await bgFetchBalanceApiPayload(aadvid, 'balance_api');
            if (result.error === 'balance_fail' || !result.data) {
                const retry = await bgFetchBalanceApiPayload(aadvid, 'balance_api_retry_no_warmup');
                result = retry && (!retry.error || retry.data) ? retry : result;
            }
            sendResponse(result);
        })().catch(err => sendResponse({ error: err.message }));
        return true;
    }
    // Detect prepaid vs postpay via query_payment_account API
    if (request.action === "fetch_billing_type") {
        let aadvid = request.aadvid;
        if (!aadvid) { sendResponse({ error: 'no aadvid' }); return true; }
        let apiUrl = `https://ads.tiktok.com/pa/api/spider/query_payment_account/?aadvid=${aadvid}`;
        fetch(apiUrl, { credentials: 'include', headers: { 'Accept': 'application/json' } })
            .then(r => r.json())
            .then(json => {
                if (json && json.code === 0 && json.data) {
                    let opts = json.data.billing_options || [];
                    let payType = opts.length > 0 ? opts[0].pay_method_type : 0;
                    // pay_method_type: 1 = prepaid (trả trước), 2 = postpaid (trả sau)
                    console.log('[Stonk BG] Payment account type:', payType, payType === 2 ? 'POSTPAY' : 'PREPAID');
                    sendResponse({ payMethodType: payType, data: json.data });
                } else {
                    sendResponse({ error: 'api_error', code: json?.code, msg: json?.msg });
                }
            })
            .catch(err => sendResponse({ error: err.message }));
        return true;
    }
    // Fetch postpay threshold + spent via due_date API
    if (request.action === "fetch_due_date") {
        let aadvid = request.aadvid;
        if (!aadvid) { sendResponse({ error: 'no aadvid' }); return true; }
        let apiUrl = `https://ads.tiktok.com/pa/api/common/show/payment/query_due_date?aadvid=${aadvid}`;
        fetch(apiUrl, { credentials: 'include', headers: { 'Accept': 'application/json' } })
            .then(r => r.json())
            .then(json => {
                if (json && json.code === 0 && json.data && json.data.due_date_items) {
                    let items = json.data.due_date_items;
                    let item = items.length > 0 ? items[0] : null;
                    if (item) {
                        sendResponse({
                            threshold: Number(item.bill_balance) || 0,
                            currentCost: Number(item.current_cost) || 0,
                            payMethod: item.pay_method,
                            currency: item.currency?.currency || 'VND',
                            startDate: json.data.start_date,
                            endDate: item.end_date
                        });
                    } else {
                        sendResponse({ error: 'no_items' });
                    }
                } else {
                    sendResponse({ error: 'api_error', code: json?.code });
                }
            })
            .catch(err => sendResponse({ error: err.message }));
        return true;
    }
    if (request.action === "fetch_balance") {
        let url = request.url;
        if (!url) { sendResponse({ error: 'no url' }); return true; }

        // Open hidden tab to scrape balance
        chrome.tabs.create({ url: url, active: false }, (tab) => {
            let tabId = tab.id;
            let checkCount = 0;
            let checker = setInterval(() => {
                checkCount++;
                if (checkCount > 20) { // 10s timeout
                    clearInterval(checker);
                    try { chrome.tabs.remove(tabId); } catch (e) { }
                    sendResponse({ cash: null, credit: null, error: 'timeout' });
                    return;
                }
                chrome.scripting.executeScript({
                    target: { tabId: tabId },
                    func: () => {
                        // Detect login redirect — if page is not payment page, user needs to login
                        if (location.href.includes('/login') || location.href.includes('/sign') ||
                            document.querySelector('[data-testid="login-form"], form[action*="login"]')) {
                            return { error: 'login_required' };
                        }

                        // Helper: extract number from element text
                        function getNum(el) {
                            if (!el) return '';
                            return el.textContent.replace(/[^\d.,]/g, '').trim();
                        }

                        // === TRY PREPAID LAYOUT ===
                        let cashEl = document.querySelector('.payment-balance-left .valid, .payment-balance-item:first-child .valid');
                        let creditEl = document.querySelector('[data-testid="ad-credit"] .valid, .payment-balance-right .valid');

                        // === TRY POSTPAID LAYOUT ===
                        if (!cashEl && !creditEl) {
                            let allText = document.querySelectorAll('.payment-portfolio .valid, .payment-portfolio-card .valid, [class*="portfolio"] .valid');
                            if (allText.length === 0) {
                                let allDivs = document.querySelectorAll('div');
                                for (let d of allDivs) {
                                    let t = (d.textContent || '').trim();
                                    if (t.includes('Available cash balance') || t.includes('Số dư khả dụng') || t.includes('Số dư tiền mặt')) {
                                        let vals = d.parentElement.querySelectorAll('.valid, [class*="value"], [class*="amount"]');
                                        if (vals.length > 0) cashEl = vals[0];
                                    }
                                    if (t.includes('Available ad credit') || t.includes('Tín dụng')) {
                                        let vals = d.parentElement.querySelectorAll('.valid, [class*="value"], [class*="amount"]');
                                        if (vals.length > 0) creditEl = vals[0];
                                    }
                                }
                            } else {
                                cashEl = allText[0] || null;
                                creditEl = allText[1] || null;
                            }
                        }

                        // === BUDGET: Spent / Remaining ===
                        let spent = '', remaining = '';
                        let budgetSection = document.querySelector('.budget-section, [class*="budget"]');
                        if (budgetSection) {
                            let spentEl = budgetSection.querySelector('.spent .value, [class*="spent"] .value, .spent');
                            let remEl = budgetSection.querySelector('.remaining .value, [class*="remaining"] .value, .remaining');
                            if (spentEl) spent = getNum(spentEl);
                            if (remEl) remaining = getNum(remEl);
                        }
                        if (!spent && !remaining) {
                            let allSpans = document.querySelectorAll('div, span');
                            for (let s of allSpans) {
                                let t = (s.textContent || '').trim();
                                if (/^Spent$|^Đã chi$/i.test(t)) {
                                    let next = s.nextElementSibling || s.parentElement.querySelector('[class*="value"]');
                                    if (next) spent = getNum(next);
                                }
                                if (/^Remaining$|^Còn lại$/i.test(t)) {
                                    let next = s.nextElementSibling || s.parentElement.querySelector('[class*="value"]');
                                    if (next) remaining = getNum(next);
                                }
                            }
                        }

                        // === POSTPAY THRESHOLD (trả sau) ===
                        let threshold = '', thresholdSpent = '';
                        // Method 1: CSS selectors (specific TikTok classes)
                        let thresholdEl = document.querySelector('.otrade-next-billing-date-line-item-threshold-spend');
                        if (thresholdEl) {
                            let thresholdSpan = thresholdEl.querySelector('span[data-testid*="billing-date-span"]') || thresholdEl.querySelector('span');
                            if (thresholdSpan) threshold = getNum(thresholdSpan);
                        }
                        let thresholdSpentEl = document.querySelector('.otrade-next-billing-date-line-item-threshold-spending');
                        if (thresholdSpentEl) {
                            let spentSpan = thresholdSpentEl.querySelector('span[data-testid*="billing-date-span"]') || thresholdSpentEl.querySelector('span');
                            if (spentSpan) thresholdSpent = getNum(spentSpan);
                        }

                        // Method 2: Broader CSS selectors
                        if (!threshold) {
                            let allBillingItems = document.querySelectorAll('[class*="billing-date"], [class*="threshold"], [class*="next-billing"]');
                            for (let el of allBillingItems) {
                                let spans = el.querySelectorAll('span');
                                for (let s of spans) {
                                    let num = (s.textContent || '').replace(/[^\d]/g, '');
                                    if (num && Number(num) > 100000) {
                                        if (!threshold) threshold = s.textContent.trim();
                                        else if (!thresholdSpent) thresholdSpent = s.textContent.trim();
                                    }
                                }
                            }
                        }

                        // Method 3: Regex on page text (most robust fallback)
                        if (!threshold) {
                            let bodyText = document.body.innerText || '';
                            // English: "reaches 7,576,320 VND" or "reaches ₫7,576,320"
                            let matchEN = bodyText.match(/reaches\s+([\d,.\s]+)\s*(VND|₫|đ)/i);
                            // Vietnamese: "đạt 7.576.320 VND" or "đạt 7.576.320 đ"
                            let matchVI = bodyText.match(/đạt\s+([\d,.\s]+)\s*(VND|₫|đ)/i);
                            let matchGeneric = bodyText.match(/(?:threshold|ngưỡng)[^\d]*([\d,.\s]+)\s*(VND|₫|đ)/i);
                            let bestMatch = matchEN || matchVI || matchGeneric;
                            if (bestMatch) {
                                threshold = bestMatch[1].trim();
                            }
                            // Spent: "Spending to date: 762,637 VND" or "Chi tiêu tính đến nay: 762.637"
                            let spentEN = bodyText.match(/spending\s+to\s+date[^\d]*([\d,.\s]+)\s*(VND|₫|đ)/i);
                            let spentVI = bodyText.match(/chi\s+tiêu\s+tính\s+đến\s+nay[^\d]*([\d,.\s]+)\s*(VND|₫|đ)/i);
                            let spentMatch = spentEN || spentVI;
                            if (spentMatch && !thresholdSpent) {
                                thresholdSpent = spentMatch[1].trim();
                            }
                        }

                        if (!cashEl && !creditEl && !spent && !remaining && !threshold && !thresholdSpent) return null;
                        return {
                            cash: getNum(cashEl),
                            credit: getNum(creditEl),
                            spent: spent,
                            remaining: remaining,
                            threshold: threshold,
                            thresholdSpent: thresholdSpent
                        };
                    }
                }).then(results => {
                    if (results && results[0] && results[0].result) {
                        let data = results[0].result;
                        // Login required — close tab and report
                        if (data.error === 'login_required') {
                            clearInterval(checker);
                            try { chrome.tabs.remove(tabId); } catch (e) { }
                            sendResponse({ cash: null, credit: null, error: 'login_required' });
                            return;
                        }
                        clearInterval(checker);
                        try { chrome.tabs.remove(tabId); } catch (e) { }
                        sendResponse(data);
                    }
                }).catch(err => {
                    // Page not ready yet, keep trying
                });
            }, 500);
        });
        return true; // async
    }
    // === PROXY: Fetch from shop.tiktok.com for LIVE Level 3 APIs ===
    if (request.action === "fetch_shop_api") {
        let { url, method, body } = request;
        if (!url) { sendResponse({ error: 'no url' }); return true; }

        // Must manually get cookies — service worker has no cookie jar
        (async () => {
            try {
                // Get all cookies for shop.tiktok.com
                let cookies = await chrome.cookies.getAll({ url: 'https://shop.tiktok.com' });
                let cookieStr = cookies.map(c => c.name + '=' + c.value).join('; ');
                let bodyStr = body ? (typeof body === 'string' ? body : JSON.stringify(body)) : '';

                console.log('[STONK BG] Request:', url.split('?')[0].split('/').slice(-2).join('/'),
                    'cookies:', cookies.length, 'bodyLen:', bodyStr.length);

                let resp = await fetch(url, {
                    method: method || 'GET',
                    headers: {
                        'Accept': 'application/json, text/plain, */*',
                        'Content-Type': 'application/json',
                        'Cookie': cookieStr
                    },
                    body: bodyStr || undefined
                });

                let text = await resp.text();
                console.log('[STONK BG] Response:', resp.status, 'len:', text.length, text.substring(0, 150));

                try {
                    let json = JSON.parse(text);
                    sendResponse({ success: true, data: json, status: resp.status });
                } catch (e) {
                    sendResponse({ error: 'non-JSON', status: resp.status, body: text.substring(0, 200) });
                }
            } catch (err) {
                console.warn('[STONK BG] proxy error:', err.message);
                sendResponse({ error: err.message });
            }
        })();
        return true;
    }
    // === PROXY: Send Telegram message from background (guaranteed CORS) ===
    if (request.action === "send_telegram") {
        let { bot_token, chat_id, message_thread_id, text, parse_mode } = request;
        // Aggressive cleaning: Remove all spaces
        if (bot_token) bot_token = bot_token.replace(/\s/g, '');
        if (chat_id) chat_id = String(chat_id).replace(/\s/g, '');
        if (message_thread_id !== undefined && message_thread_id !== null) {
            message_thread_id = String(message_thread_id).replace(/\s/g, '');
            if (!message_thread_id) message_thread_id = undefined;
        }

        if (!bot_token || !chat_id || !text) {
            sendResponse({ ok: false, error: 'missing params' });
            return true;
        }
        const payload = { chat_id, text, parse_mode: parse_mode || 'HTML' };
        if (message_thread_id !== undefined) {
            const parsedThreadId = Number(message_thread_id);
            if (Number.isFinite(parsedThreadId) && parsedThreadId > 0) {
                payload.message_thread_id = parsedThreadId;
            }
        }
        bgFetchResponseOnce(`https://api.telegram.org/bot${bot_token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        }, 15000)
            .then(result => {
                const json = result.json || {};
                if (!result.ok && !json.description && !json.error) {
                    json.ok = false;
                    json.error = result.error || `HTTP ${result.status || 0}`;
                }
                console.log('[STONK BG] Telegram send:', json.ok ? 'OK' : 'FAIL', json.description || '');
                sendResponse(json);
            })
            .catch(err => {
                console.error('[STONK BG] Telegram error:', err.message);
                sendResponse({ ok: false, error: err.message });
            });
        return true;
    }
    // === PROXY: Send Zalo relay message from background (avoids content-script CORS) ===
    if (request.action === "send_zalo") {
        let { server, user_id, group_id, message } = request;
        server = bgNormalizeZaloServer(server);
        user_id = String(user_id || '').trim();
        group_id = String(group_id || '').trim();
        message = String(message || '').trim();
        if (!server || !message || (!user_id && !group_id)) {
            sendResponse({ ok: false, error: 'missing params' });
            return true;
        }
        const payload = { message };
        if (user_id) payload.user_id = user_id;
        if (group_id) payload.group_id = group_id;
        bgFetchResponseOnce(bgZaloEndpoint(server, 'send'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        }, 15000)
            .then(result => {
                const json = result.json || {};
                const ok = !!(json.ok || json.success || result.ok);
                console.log('[STONK BG] Zalo send:', ok ? 'OK' : 'FAIL', json.message || json.error || result.error || result.status);
                sendResponse({ ...json, ok, status: result.status, error: json.error || result.error || '' });
            })
            .catch(err => {
                console.error('[STONK BG] Zalo error:', err.message);
                sendResponse({ ok: false, error: err.message });
            });
        return true;
    }
    // === PROXY: Poll Telegram getUpdates from background ===
    if (request.action === "poll_telegram") {
        let { bot_token, offset } = request;
        if (!bot_token) { sendResponse({ ok: false }); return true; }
        let url = `https://api.telegram.org/bot${bot_token}/getUpdates?timeout=5&allowed_updates=["message"]`;
        if (offset) url += `&offset=${offset}`;
        fetch(url)
            .then(r => r.json())
            .then(json => sendResponse(json))
            .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;
    }
	    if (request.action === 'send_quick_recap_now') {
	        bgRequireDashboardOpen('send_quick_recap_now').then(() => bgRunQuickRecap({ force: true })).then(sendResponse).catch(err => {
	            sendResponse({ ok: false, error: err.message, code: err.code || '' });
	        });
        return true;
    }
    // === RELAY: Poll backend for commands ===
    if (request.action === "poll_relay") {
        let { relay_url, device_id, secret } = request;
        if (!relay_url) { sendResponse({ ok: false, error: 'no relay_url' }); return true; }
        let url = `${relay_url}/commands/pull?device_id=${encodeURIComponent(device_id || 'default')}`;
        if (secret) url += `&secret=${encodeURIComponent(secret)}`;
        fetch(url, { headers: { 'Accept': 'application/json' } })
            .then(r => r.json())
            .then(json => {
                if (json.commands?.length) console.log('[STONK BG] Relay:', json.commands.length, 'command(s) received');
                sendResponse(json);
            })
            .catch(err => {
                console.error('[STONK BG] Relay poll error:', err.message);
                sendResponse({ ok: false, error: err.message });
            });
        return true;
    }
    // === RELAY: Report command result to backend ===
    if (request.action === "report_result") {
        let { relay_url, secret, result } = request;
        if (!relay_url || !result) { sendResponse({ ok: false, error: 'missing params' }); return true; }
        fetch(`${relay_url}/commands/result`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Device-Secret': secret || '' },
            body: JSON.stringify({ ...result, secret })
        })
            .then(r => r.json())
            .then(json => {
                console.log('[STONK BG] Relay result reported:', json.ok ? 'OK' : 'FAIL');
                sendResponse(json);
            })
            .catch(err => {
                console.error('[STONK BG] Relay report error:', err.message);
                sendResponse({ ok: false, error: err.message });
            });
        return true;
    }
    // === EXPORT SHOP: Capture cookies + IDs for multi-shop dashboard ===
    if (request.action === "export_shop_plain_safe") {
        let { oec_seller_id, seller_id } = request;
        const sellerIdForExport = oec_seller_id || seller_id || '';
        if (!sellerIdForExport) { sendResponse({ success: false, error: 'no seller_id' }); return true; }
        (async () => {
            try {
                console.log('[Stonk BG] Safe plain export start:', sellerIdForExport);
                await bgWarmAdsCookiesFromSeller({
                    aadvid: request.aadvid || '',
                    reason: 'export_shop_plain_safe',
                    maxWaitMs: request.adsWarmupMs || 18000,
                    active: request.showAdsWarmupTab === true
                });
                const cookies = await bgCollectTikTokCookiesSafe();
                const metadata = { adsAccounts: [], shopMeta: { source: 'plain_safe_export' } };
                const shopData = bgBuildExportShopData(request, cookies, metadata);
                console.log('[Stonk BG] Safe plain export done:', shopData.shop.name, '| cookies:', cookies.length);
                sendResponse({ success: true, data: shopData, plainSafe: true });
            } catch (err) {
                console.error('[Stonk BG] Safe plain export error:', err);
                sendResponse({ success: false, error: err.message || 'Lỗi lấy Cookie safe' });
            }
        })();
        return true;
    }
    if (request.action === "export_shop") {
        let { aadvid, oec_seller_id, seller_id, bc_id, shopName, uid, shopAvatar, shopRealName } = request;
        const sellerIdForExport = oec_seller_id || seller_id || '';
        if (!sellerIdForExport) { sendResponse({ error: 'no seller_id' }); return true; }
        (async () => {
            try {
                console.log('[Stonk BG] Export shop start:', sellerIdForExport, '| skipMetadata:', !!request.skipMetadata);
                await bgWarmAdsCookiesFromSeller({
                    aadvid,
                    reason: 'export_shop',
                    maxWaitMs: request.adsWarmupMs || 18000,
                    active: request.showAdsWarmupTab === true
                });
                const cookies = await bgCollectTikTokCookiesSafe();
                const emptyMetadata = { adsAccounts: [], shopMeta: { source: 'metadata_skipped_or_timeout' } };
                const metadata = request.skipMetadata
                    ? emptyMetadata
                    : await bgWithTimeout(bgFetchSellerExportMetadata(sellerIdForExport, aadvid), 3500, emptyMetadata);
                const shopData = bgBuildExportShopData(request, cookies, metadata);
                console.log('[Stonk BG] Export shop:', shopData.shop.name, '| seller:', sellerIdForExport, '| ads_accounts:', shopData.ads_accounts.length, '| cookies:', shopData.cookies.length);
                sendResponse({ success: true, data: shopData });
            } catch (err) {
                console.error('[Stonk BG] Export error:', err);
                sendResponse({ success: false, error: err.message || 'Lỗi lấy Cookie' });
            }
        })();
        return true;
    }
    if (request.action === "fetch_multi_shop") {
        let { shop } = request;
        if (!shop || !shop.aadvid) { sendResponse({ error: 'no shop data' }); return true; }
        
        // Cache Check (5-minute TTL)
        const shopKey = shop.oec_seller_id || shop.seller_id || shop.aadvid;
        const cacheKey = `fetch_multi_shop:${shopKey}`;
        const cached = bgFetchCache[cacheKey];
        const cacheTimeoutMs = 5 * 60 * 1000;
        if (!request.force && cached && (Date.now() - cached.fetchedAt < cacheTimeoutMs) && cached.data?.status === 'ok') {
            console.log(`[Stonk BG] Returning 5-minute cached fetch_multi_shop for ${shop.name}`);
            sendResponse(cached.data);
            return true;
        }

        const needAccountInfo = request.fetchOptions?.needAccountInfo !== false;
        let cookies = shop.cookies || [];
        let aadvid = shop.aadvid;
        let sellerId = shop.oec_seller_id || shop.seller_id || '';
        let bcId = shop.bc_id || '';
        let orgId = shop.org_id || shop.shop_authorized_bc || bcId || '';
        let sourceAdsCurrency = bgInferAdsCurrency(shop, '');
        let sourceAdsTimezone = bgInferAdsTimezone(shop, '');
        let sourceAdsDateLagDays = bgInferAdsDateLagDays(shop, null);
        if (!sellerId) console.warn(`[Stonk BG] ⚠️ Shop ${shop.name}: oec_seller_id rỗng → không thể fetch camp data`);

        (async () => {
            let releaseCookieLease = null;
            try {
                shop = await bgRefreshShopCookiesFromServer(shop, { force: false, reason: 'fetch_multi_shop' });
                cookies = shop.cookies || [];
                aadvid = shop.aadvid || aadvid;
                sellerId = shop.oec_seller_id || shop.seller_id || sellerId;
                bcId = shop.bc_id || bcId;
                orgId = shop.org_id || shop.shop_authorized_bc || orgId || bcId;
                sourceAdsCurrency = bgInferAdsCurrency(shop, sourceAdsCurrency);
                sourceAdsTimezone = bgInferAdsTimezone(shop, sourceAdsTimezone);
                sourceAdsDateLagDays = bgInferAdsDateLagDays(shop, sourceAdsDateLagDays);
                
                releaseCookieLease = await bgAcquireCookieMutationLease('fetch_multi_shop', shop);
                // Cookie header is FORBIDDEN in fetch() — browsers strip it silently.
                // The lease is held until all API calls finish so another shop cannot replace the jar midway.
                await cleanTikTokCookies();
                let injected = 0;
                for (let c of cookies) {
                    try {
                        if (await bgSetTikTokCookie(c)) injected++;
                    } catch (e) {}
                }
                console.log(`[Stonk BG] Injected ${injected}/${cookies.length} cookies for ${shop.name}`);

                // === STEP 2: Fetch data with credentials:'include' ===
                const adsDateCtx = bgDateContextForOffset(bgParseTimezoneOffsetMinutes(sourceAdsTimezone), new Date(), sourceAdsDateLagDays);
                const adsDate = adsDateCtx.today;
                console.log(`[Stonk BG] Dashboard Ads date ${shop.name}: ${adsDate} (${adsDateCtx.label}, lag=${adsDateCtx.lagDays}, currency=${sourceAdsCurrency || 'unknown'})`);
                const csrfToken = await bgGetCsrfTokenForUrl('https://seller-vn.tiktok.com');
                let hdrs = {
                    'Accept': 'application/json, text/plain, */*',
                    'Content-Type': 'application/json',
                    ...(csrfToken ? { 'x-csrftoken': csrfToken } : {})
                };

                // V56.5.1 FIX: Separate CSRF for ads.tiktok.com (balance/billing/dueDate use this domain)
                const adsCsrfToken = await bgGetCsrfTokenForUrl('https://ads.tiktok.com');
                let adsHdrs = {
                    'Accept': 'application/json, text/plain, */*',
                    'Content-Type': 'application/json',
                    ...(adsCsrfToken ? { 'x-csrftoken': adsCsrfToken } : {})
                };

                let balanceUrl = `https://ads.tiktok.com/api/v3/i18n/statistics/transaction/balance/query/?aadvid=${aadvid}&source=3&req_src=bidding`;
                let billingUrl = `https://ads.tiktok.com/pa/api/spider/query_payment_account`;
                let dueDateUrl = `https://ads.tiktok.com/pa/api/common/show/payment/query_due_date?aadvid=${aadvid}`;
                let overviewUrl = sellerId ? `https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/stat/post_overview_stat?locale=vi&language=vi&oec_seller_id=${sellerId}&aadvid=${aadvid}` : null;
                let campaignUrl = sellerId ? `https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/stat/post_campaign_list?locale=vi&language=vi&oec_seller_id=${sellerId}&aadvid=${aadvid}` : null;
                
                let metadataUrl = sellerId ? `https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/tt_list?locale=vi&language=vi&oec_seller_id=${sellerId}` : null;
                let prefillUrl = sellerId ? `https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/get_bc_creation_prefill_info?locale=vi&language=vi&oec_seller_id=${sellerId}` : null;
                let advsUrl = sellerId ? `https://seller-vn.tiktok.com/oec_ads/shopping/v1/adv/get_user_own_advs?locale=vi&language=vi&oec_seller_id=${sellerId}` : null;
                let switchUrl = aadvid ? `https://ads.tiktok.com/api/v2/i18n/account/account_switch_list/?aadvid=${aadvid}` : null;

                let overviewBody = {
                    // API TikTok trả đúng số với same-date range (xác nhận thực tế)
                    start_time: adsDate, end_time: adsDate,
                    query_list: ["cost", "onsite_roi2_shopping_sku", "cost_per_onsite_roi2_shopping_sku", "onsite_roi2_shopping_value", "onsite_roi2_shopping"],
                    campaign_shop_automation_type: 2,
                    external_type_list: ["307", "304", "305"]
                };
                let campaignBody = {
                    query_list: [
                        "campaign_eligible_status", "campaign_eligible_reject_reason", "campaign_eligible_roi",
                        "campaign_opt_status", "campaign_name", "campaign_primary_status", "campaign_status",
                        "campaign_target_roi_budget", "cost", "compensation_info", "gmax_advance_mode",
                        "template_ad_schedule_type", "campaign_no_bid_budget", "campaign_additional_budget",
                        "template_ad_roas_bid", "campaign_budget_mode", "campaign_create_channel",
                        "template_ad_start_time", "template_ad_end_time", "billed_cost",
                        "auto_increase_budget_effective_budget", "onsite_roi2_shopping_sku",
                        "cost_per_onsite_roi2_shopping_sku", "onsite_roi2_shopping_value",
                        "onsite_roi2_shopping", "basic_cost", "basic_onsite_roi2_shopping",
                        "creative_nobid_cost", "session_info", "gmv_max_bid_type",
                        "campaign_target_roi_budget_mode", "promotion_days_mode", "in_promotion_days",
                        "promotion_days_roas_bid_multiplier", "promotion_days_budget_multiplier",
                        "promotion_days_schedules", "all_boost_cost"
                    ],
                    campaign_shop_automation_type: 2,
                    // Khớp với content.js: TikTok trả thiếu camp nếu gửi thêm campaign_not_delivery/305/page_size lớn.
                    campaign_status: ["delivery_ok"],
                    start_time: adsDate, end_time: adsDate,
                    external_type_list: ["304", "307"],
                    keyword: "", keyword_type: 0, order_field: "cost", order_type: 1,
                    page: 1,
                    page_size: 10
                };

                const accountInfoTimeoutMs = 12000;
                const fetchCampaignJsonForDashboard = async (body, label) => {
                    let lastPayload = null;
                    for (let attempt = 1; attempt <= 3; attempt++) {
                        try {
                            lastPayload = await bgFetchCampaignJsonAllPages(campaignUrl, hdrs, body, `dashboard_${label}`);
                            if (lastPayload && lastPayload.code === 0 && lastPayload.data) return lastPayload;
                        } catch (e) {
                            lastPayload = { error: e.message };
                        }
                        if (attempt < 3) await new Promise(r => setTimeout(r, 700 * attempt));
                    }
                    console.warn(`[Stonk BG] Dashboard campaign fetch failed after retry (${label})`, lastPayload);
                    return lastPayload || { error: 'campaign_retry_failed' };
                };

                const fetchProductCampaignJsonForDashboard = async () => {
                    const primaryStatusBody = { ...campaignBody, campaign_primary_status: 'delivery_ok' };
                    delete primaryStatusBody.campaign_status;
                    const variants = [
                        { label: 'product_304_307', body: campaignBody },
                        { label: 'product_304', body: { ...campaignBody, external_type_list: ['304'] } },
                        { label: 'product_307', body: { ...campaignBody, external_type_list: ['307'] } },
                        { label: 'product_primary_304_307', body: primaryStatusBody }
                    ];
                    let firstOk = null;
                    let mergedRows = [];
                    for (const variant of variants) {
                        const payload = await fetchCampaignJsonForDashboard(variant.body, variant.label);
                        if (payload?.code === 0 && payload.data) {
                            if (!firstOk) firstOk = payload;
                            const rows = bgExtractCampaignRows(payload);
                            console.log(`[Stonk BG] dashboard_${variant.label}: variant loaded=${rows.length}`);
                            mergedRows.push(...rows);
                        }
                        await new Promise(r => setTimeout(r, 120));
                    }
                    const dedupedRows = bgDeduplicateCampaignRows(mergedRows).filter(bgIsActiveCampaignRow);
                    if (!firstOk) return { code: -1, error: 'product_campaign_variants_failed' };
                    console.log(`[Stonk BG] dashboard_product_merged: loaded=${dedupedRows.length}`);
                    return {
                        ...firstOk,
                        data: {
                            ...firstOk.data,
                            table: dedupedRows,
                            pagination: {
                                ...(firstOk.data.pagination || {}),
                                total_count: dedupedRows.length,
                                loaded_count: dedupedRows.length,
                                page_count: 1
                            }
                        }
                    };
                };

                let fetches = [
                    // V56.5.1 FIX: Use adsHdrs (CSRF from ads.tiktok.com) for balance/billing/dueDate
                    needAccountInfo ? bgFetchJsonWithTimeout(balanceUrl, { headers: adsHdrs, credentials: 'include' }, accountInfoTimeoutMs, `dashboard_balance:${aadvid}`) : Promise.resolve(null),
                    needAccountInfo ? bgFetchJsonWithTimeout(billingUrl, { method: 'POST', headers: { ...adsHdrs, 'X-Requested-With': 'XMLHttpRequest' }, credentials: 'include', body: JSON.stringify({ module_list: [0, 3], Context: bgPaymentContext(aadvid) }) }, accountInfoTimeoutMs, `dashboard_payment_account:${aadvid}`) : Promise.resolve(null),
                    needAccountInfo ? bgFetchJsonWithTimeout(dueDateUrl, { method: 'POST', headers: { ...adsHdrs, 'X-Requested-With': 'XMLHttpRequest' }, credentials: 'include', body: JSON.stringify({ Context: bgPaymentContext(aadvid) }) }, accountInfoTimeoutMs, `dashboard_duedate:${aadvid}`) : Promise.resolve(null),
                ];
                if (overviewUrl) {
                    fetches.push(fetch(overviewUrl, { method: 'POST', headers: hdrs, credentials: 'include', body: JSON.stringify(overviewBody) }).then(r => r.json()).catch(e => ({ error: e.message })));
                }
                if (campaignUrl) {
                    fetches.push(fetchProductCampaignJsonForDashboard());
                    // Also fetch LIVE campaigns
                    let liveCampBody = { ...campaignBody, external_type_list: ["306"] };
                    fetches.push(fetchCampaignJsonForDashboard(liveCampBody, 'live'));
                }

                let metadataIdx = -1;
                if (needAccountInfo && metadataUrl) {
                    metadataIdx = fetches.length;
                    fetches.push(bgFetchJsonWithTimeout(metadataUrl, { method: 'GET', headers: hdrs, credentials: 'include' }, accountInfoTimeoutMs, `dashboard_metadata:${sellerId}`).catch(e => ({ error: e.message })));
                }
                let prefillIdx = -1;
                if (needAccountInfo && prefillUrl) {
                    prefillIdx = fetches.length;
                    fetches.push(bgFetchJsonWithTimeout(prefillUrl, { method: 'GET', headers: hdrs, credentials: 'include' }, accountInfoTimeoutMs, `dashboard_prefill:${sellerId}`).catch(e => ({ error: e.message })));
                }
                let advsIdx = -1;
                if (needAccountInfo && advsUrl) {
                    advsIdx = fetches.length;
                    fetches.push(bgFetchJsonWithTimeout(advsUrl, { method: 'GET', headers: hdrs, credentials: 'include' }, accountInfoTimeoutMs, `dashboard_advs:${sellerId}`).catch(e => ({ error: e.message })));
                }
                let switchIdx = -1;
                if (needAccountInfo && switchUrl) {
                    switchIdx = fetches.length;
                    const adsCsrf = await bgGetCsrfTokenForUrl('https://ads.tiktok.com');
                    const adsHdrs = {
                        ...hdrs,
                        'trace-log-adv-id': aadvid,
                        ...(adsCsrf ? { 'x-csrftoken': adsCsrf } : {})
                    };
                    fetches.push(bgFetchJsonWithTimeout(switchUrl, { method: 'GET', headers: adsHdrs, credentials: 'include' }, accountInfoTimeoutMs, `dashboard_switch:${aadvid}`).catch(e => ({ error: e.message })));
                }

                let results = await Promise.allSettled(fetches);
                let result = { shopName: shop.name, aadvid: aadvid, ...(sourceAdsCurrency ? { adsCurrency: sourceAdsCurrency } : {}), ...(sourceAdsTimezone ? { adsTimezone: sourceAdsTimezone } : {}), adsDateLagDays: sourceAdsDateLagDays };
                const sellerSessionOk = [3, 4, 5].some(idx => {
                    const payload = results[idx]?.status === 'fulfilled' ? results[idx].value : null;
                    return bgIsTikTokApiOk(payload);
                });

                // Số dư/ngưỡng chỉ lấy từ TK chính. TK phụ khi gọi fetch_multi_shop sẽ truyền needAccountInfo=false.
                let bal = results[0]?.status === 'fulfilled' ? results[0].value : null;
                let bill = results[1]?.status === 'fulfilled' ? results[1].value : null;
                let dd = results[2]?.status === 'fulfilled' ? results[2].value : null;
                let paymentSummary = null;
                const paymentMeta = bgExtractPaymentAccountMeta(bill);
                if (needAccountInfo && paymentMeta.paId) {
                    const paymentContext = bgPaymentContext(aadvid, paymentMeta);
                    paymentSummary = await bgFetchJsonWithTimeout(
                        `https://ads.tiktok.com/pa/api/common/query/payment/query_payment_summary`,
                        {
                            method: 'POST',
                            headers: { ...adsHdrs, 'X-Requested-With': 'XMLHttpRequest' },
                            credentials: 'include',
                            body: JSON.stringify({
                                adv_id: String(aadvid),
                                pa_id: paymentMeta.paId,
                                currency: paymentMeta.currency || 'VND',
                                display_option: [1],
                                options: [7, 11, 13],
                                Context: paymentContext
                            })
                        },
                        accountInfoTimeoutMs,
                        `dashboard_payment_summary:${aadvid}`
                    );
                }
                bgApplyAdsAccountFinanceInfo(result, bgParseAdsAccountFinanceInfo({
                    balanceJson: bal,
                    dueDateJson: dd,
                    paymentAccountJson: bill,
                    paymentSummaryJson: paymentSummary
                }));
                if (needAccountInfo && !result._balanceLoaded) {
                    const retryInfo = await bgFetchAdsAccountFinanceInfo(aadvid, hdrs, 12000, 'dashboard_account_retry');
                    bgApplyAdsAccountFinanceInfo(result, retryInfo);
                }
                if (needAccountInfo && !result._balanceLoaded) {
                    if (!sellerSessionOk) {
                        console.warn(`[Stonk BG] Seller session also failed for ${shop.name}; skip Ads account retry.`);
                        result._warnAccount = 'Seller cookie hết hạn, không retry Ads account';
                    } else {
                        result._warnAccount = 'Không lấy đủ số dư Ads sau retry, không tự mở ads.tiktok.com';
                    }
                }

                // Overview stats — dùng statistics.cost làm nguồn chính xác cho CHI TIÊU
                // (campaign list chỉ có delivery_ok → bỏ sót campaign đã pause nhưng vẫn có chi tiêu)
                if (results[3]) {
                    let ov = results[3]?.status === 'fulfilled' ? results[3].value : null;
                    if (ov && ov.code === 0 && ov.data) {
                        result.overview = ov.data;
                        // Lấy luôn tổng cost/gmv/orders từ overview (chính xác nhất)
                        const parsedOverview = bgParseAdsOverviewPayload(ov, sourceAdsCurrency);
                        result.totalCost = Number(parsedOverview.cost || 0);
                        result.totalGmv = Number(parsedOverview.gmv || 0);
                        result.totalOrders = Number(parsedOverview.orders || 0);
                        result.adsCurrency = parsedOverview.currency || result.adsCurrency || sourceAdsCurrency || '';
                    }
                }

                // Campaigns (product) — có pagination loop để load hết
                if (results[4]) {
                    let camp = results[4]?.status === 'fulfilled' ? results[4].value : null;
                    if (camp && camp.code === 0 && camp.data) {
                        if (result.totalCost == null) { result.totalCost = 0; result.totalGmv = 0; result.totalOrders = 0; }
                        result.campaigns = [];
                        // Helper map campaigns table
                        const mapCamp = (c, type) => {
                            let cost = Number(c.cost || 0);
                            let gmv = Number(c.onsite_roi2_shopping_value || 0);
                            let orders = Number(c.onsite_roi2_shopping_sku || 0);
                            return {
                                id: c.campaign_id || c.id || '',
                                name: (type === 'live' ? '📺 ' : '') + (c.campaign_name || c.campaign_id || c.id || ''),
                                campaignPrimaryStatus: c.campaign_primary_status || '',
                                campaignStatus: c.campaign_status || '',
                                status: c.campaign_primary_status || c.campaign_status || '',
                                cost, gmv, orders,
                                currency: sourceAdsCurrency || result.adsCurrency || '',
                                roi: cost > 0 ? (gmv / cost).toFixed(2) : '0',
                                cpo: orders > 0 ? Math.round(cost / orders) : 0,
                                budget: Number(c.campaign_target_roi_budget || 0),
                                targetRoi: Number(c.template_ad_roas_bid || 0),
                                billedCost: Number(c.billed_cost || 0),
                                promoDaysMode: Number(c.promotion_days_mode || 0),
                                inPromoDays: c.in_promotion_days === true || String(c.in_promotion_days) === '1',
                                promoRoiMultiplier: Number(c.promotion_days_roas_bid_multiplier || 0),
                                promoBudgetMultiplier: Number(c.promotion_days_budget_multiplier || 0),
                                promoDaysSchedules: c.promotion_days_schedules || null,
                                type
                            };
                        };

                        bgExtractCampaignRows(camp).filter(bgIsActiveCampaignRow).forEach(c => result.campaigns.push(mapCamp(c, 'product')));
                        result.campaignCount = result.campaigns.length;
                    }
                }
                // Campaigns (LIVE) — cộng thêm vào result.campaigns
                if (results[5]) {
                    let camp = results[5]?.status === 'fulfilled' ? results[5].value : null;
                    if (camp && camp.code === 0 && camp.data) {
                        if (!result.campaigns) result.campaigns = [];
                        if (result.totalCost == null) { result.totalCost = 0; result.totalGmv = 0; result.totalOrders = 0; }
                        const liveRows = bgExtractCampaignRows(camp).filter(bgIsActiveCampaignRow);
                        liveRows.forEach(c => {
                            let cost = Number(c.cost || 0);
                            let gmv = Number(c.onsite_roi2_shopping_value || 0);
                            let orders = Number(c.onsite_roi2_shopping_sku || 0);
                            result.totalCost += cost;
                            result.totalGmv += gmv;
                            result.totalOrders += orders;
                            result.campaigns.push({
                                id: c.campaign_id || c.id || '',
                                name: '📺 ' + (c.campaign_name || c.campaign_id || c.id || ''),
                                campaignPrimaryStatus: c.campaign_primary_status || '',
                                campaignStatus: c.campaign_status || '',
                                status: c.campaign_primary_status || c.campaign_status || '',
                                cost, gmv, orders,
                                currency: sourceAdsCurrency || result.adsCurrency || '',
                                roi: cost > 0 ? (gmv / cost).toFixed(2) : '0',
                                cpo: orders > 0 ? Math.round(cost / orders) : 0,
                                budget: Number(c.campaign_target_roi_budget || 0),
                                targetRoi: Number(c.template_ad_roas_bid || 0),
                                billedCost: Number(c.billed_cost || 0),
                                promoDaysMode: Number(c.promotion_days_mode || 0),
                                inPromoDays: c.in_promotion_days === true || String(c.in_promotion_days) === '1',
                                promoRoiMultiplier: Number(c.promotion_days_roas_bid_multiplier || 0),
                                promoBudgetMultiplier: Number(c.promotion_days_budget_multiplier || 0),
                                promoDaysSchedules: c.promotion_days_schedules || null,
                                type: 'live'
                            });
                        });
                        result.campaignCount = result.campaigns.length;
                    }
                }
                // Finalize totals
                if (result.totalCost != null) {
                    if (Array.isArray(result.campaigns) && result.campaigns.length) {
                        const seenCampaignIds = new Set();
                        result.campaigns = result.campaigns.filter(c => {
                            const key = c.id ? `${c.type || ''}:${c.id}` : `${c.type || ''}:${c.name}`;
                            if (seenCampaignIds.has(key)) return false;
                            seenCampaignIds.add(key);
                            return true;
                        });
                    }
                    result.roi = result.totalCost > 0 ? (result.totalGmv / result.totalCost).toFixed(2) : '0';
                    result.cpo = result.totalOrders > 0 ? Math.round(result.totalCost / result.totalOrders) : 0;
                    result.campaignCount = (result.campaigns || []).length;
                }

                // Extract metadata (avatar, real shop name, shop code)
                let metaRes = (metadataIdx !== -1 && results[metadataIdx]?.status === 'fulfilled') ? results[metadataIdx].value : null;
                let prefillRes = (prefillIdx !== -1 && results[prefillIdx]?.status === 'fulfilled') ? results[prefillIdx].value : null;
                let prefillData = (prefillRes && prefillRes.code === 0) ? (prefillRes.data || {}) : {};
                if (metaRes && metaRes.code === 0 && metaRes.data) {
                    let info = (metaRes.data.tt_of_oec && metaRes.data.tt_of_oec[0]) || (metaRes.data.tt_of_bc && metaRes.data.tt_of_bc[0]);
                    if (info) {
                        result.shopMeta = {
                            shopRealName: info.name || prefillData.shop_name || '',
                            shopAvatar: info.avatar || info.logo || '',
                            shopCode: prefillData.shop_code || '',
                            shopRegion: prefillData.shop_region || '',
                            passportEmail: prefillData.passport_email || ''
                        };
                    }
                } else if (prefillData.shop_name || prefillData.shop_code) {
                    // Fallback: prefill succeeded but tt_list failed
                    result.shopMeta = {
                        shopRealName: prefillData.shop_name || '',
                        shopAvatar: '',
                        shopCode: prefillData.shop_code || '',
                        shopRegion: prefillData.shop_region || '',
                        passportEmail: prefillData.passport_email || ''
                    };
                }

                // Extract and normalize ad accounts list
                let advsRes = (advsIdx !== -1 && results[advsIdx]?.status === 'fulfilled') ? results[advsIdx].value : null;
                let switchRes = (switchIdx !== -1 && results[switchIdx]?.status === 'fulfilled') ? results[switchIdx].value : null;
                let adAccountsList = [];
                if (advsRes && advsRes.code === 0 && advsRes.data?.user_own_advs) {
                    adAccountsList.push(...advsRes.data.user_own_advs.map(a => ({
                        aadvid: a.id || a.aadvid || a.advertiser_id || '',
                        name: a.name || a.label || '',
                        label: a.name || a.label || '',
                        currency: a.currency || a.currency_code || a.currencyCode || a.ad_currency || '',
                        enabled: true
                    })));
                }
                if (switchRes && switchRes.code === 0 && switchRes.data?.list) {
                    adAccountsList.push(...switchRes.data.list.map(a => ({
                        aadvid: a.advertiser_id || a.aadvid || '',
                        name: a.advertiser_name || a.name || '',
                        label: a.advertiser_name || a.name || '',
                        currency: a.currency || a.currency_code || a.currencyCode || a.ad_currency || '',
                        enabled: true
                    })));
                }
                if (adAccountsList.length) {
                    const seenAadvids = new Set();
                    result.adAccounts = adAccountsList.filter(acc => {
                        const id = String(acc.aadvid).trim();
                        if (!id || seenAadvids.has(id)) return false;
                        seenAadvids.add(id);
                        return true;
                    });
                }

                try {
                    const rateRefresh = await bgRefreshCurrencyRates({ force: false }).catch(() => null);
                    const currencyConfig = rateRefresh?.config || await bgGetCurrencyConfig();
                    const dashboardCurrency = bgCurrencyCode(result.currency || result.adsCurrency || sourceAdsCurrency || shop.adsCurrency || 'VND');
                    const warnings = [];
                    const conversions = [];
                    ['totalCost', 'totalGmv', 'balance', 'credit', 'threshold', 'thresholdSpent', 'totalBudget'].forEach(field => {
                        if (result[field] != null) bgApplyMoneyConversion(result, field, dashboardCurrency, currencyConfig, warnings, `dashboard.${field}`, conversions);
                    });
                    (result.campaigns || []).forEach((campaign, idx) => {
                        const campaignCurrency = bgCurrencyCode(campaign.currency || dashboardCurrency);
                        ['cost', 'gmv', 'budget', 'billedCost'].forEach(field => bgApplyMoneyConversion(campaign, field, campaignCurrency, currencyConfig, warnings, `dashboard.campaign.${idx}.${field}`, conversions));
                        const cost = Number(campaign.cost || 0);
                        const gmv = Number(campaign.gmv || 0);
                        campaign.roi = cost > 0 ? (gmv / cost).toFixed(2) : '0';
                        campaign.cpo = Number(campaign.orders || 0) > 0 ? Math.round(cost / Number(campaign.orders || 0)) : 0;
                        campaign.currency = 'VND';
                    });
                    result.currency = 'VND';
                    result.adsCurrency = 'VND';
                    result.roi = Number(result.totalCost || 0) > 0 ? (Number(result.totalGmv || 0) / Number(result.totalCost || 0)).toFixed(2) : '0';
                    result.cpo = Number(result.totalOrders || 0) > 0 ? Math.round(Number(result.totalCost || 0) / Number(result.totalOrders || 0)) : 0;
                    if (warnings.length) result._warnCurrency = Array.from(new Set(warnings)).join(' | ');
                    if (conversions.length) result._currency = { target: 'VND', originalAdsCurrency: dashboardCurrency, adsTimezone: sourceAdsTimezone, adsDateLagDays: sourceAdsDateLagDays, adsDateRange: { start: adsDate, end: adsDate, lagDays: sourceAdsDateLagDays }, conversions, warnings: Array.from(new Set(warnings)) };
                } catch (currencyErr) {
                    result._warnCurrency = `Không chuẩn hóa được tỷ giá dashboard: ${currencyErr?.message || currencyErr}`;
                    console.warn('[Stonk BG] Dashboard currency normalization failed:', currencyErr);
                }

                result.fetchedAt = Date.now();
                result.status = (result.balance != null || result.totalCost != null) ? 'ok' : 'error';
                if (result.status === 'ok' || sellerSessionOk) {
                    await bgPersistCurrentTikTokCookiesForShop(shop, 'fetch_multi_shop_success');
                }
                if (!sellerId) result.missingIds = 'oec_seller_id (cần xuất lại trên trang Ads)';
                if (result.status === 'error') result.error = 'API không trả data — cookie có thể đã hết hạn';
                console.log('[Stonk BG] Multi-shop fetch:', shop.name, result.status, `(injected ${injected} cookies, sellerId=${sellerId || 'EMPTY'})`);
                
                // Save to Cache
                if (result.status === 'ok') {
                    bgFetchCache[cacheKey] = { data: result, fetchedAt: Date.now() };
                }

                sendResponse(result);
	            } catch (err) {
	                console.error('[Stonk BG] Multi-shop error:', err);
	                sendResponse({ status: 'error', error: err.message, code: err.code || '' });
	            } finally {
	                if (releaseCookieLease) releaseCookieLease();
	            }
        })();
        return true;
    }
    // === FETCH SHOP REPORT DATA (Báo cáo doanh thu Zalo) ===
    // === REFACTORED: UNIFIED SHOP FETCH HANDLER ===
	    if (request.action === "fetch_shop_report") {
	        const shop = request.shop || {};
	        const shopKey = shop.oec_seller_id || shop.seller_id || shop.aadvid;
	        const cacheKey = `fetch_shop_report:${shopKey}`;
	        const cached = bgFetchCache[cacheKey];
	        const cacheTimeoutMs = 5 * 60 * 1000;
	        if (!request.force && cached && (Date.now() - cached.fetchedAt < cacheTimeoutMs) && cached.data?.status === 'ok') {
	            console.log(`[Stonk BG] Returning 5-minute cached fetch_shop_report for ${shop.name}`);
	            sendResponse(cached.data);
	            return true;
	        }
	        // isManual=true: Báo scheduler biết đang có người dùng load thủ công → scheduler sẽ bỏ qua
	        bgRequireDashboardOpen('fetch_shop_report')
	            .then(() => executeCompleteShopFetch(request.shop, request.timeoutMs, true, request.fetchOptions || { needCampaigns: false }))
	            .then(res => {
	                if (res && res.status === 'ok') {
	                    bgFetchCache[cacheKey] = { data: res, fetchedAt: Date.now() };
                        // V56.5.1: Cross-cache sync — seed fetch_multi_shop cache from report data
                        const dashKey = `fetch_multi_shop:${shopKey}`;
                        if (!bgFetchCache[dashKey] || (Date.now() - (bgFetchCache[dashKey]?.fetchedAt || 0) > 60000)) {
                            bgFetchCache[dashKey] = {
                                data: {
                                    status: 'ok',
                                    shopName: shop.name,
                                    aadvid: shop.aadvid,
                                    balance: res.balance,
                                    credit: res.credit,
                                    billingType: res.billingType,
                                    threshold: res.threshold,
                                    thresholdSpent: res.thresholdSpent,
                                    totalCost: res.totalCost,
                                    totalGmv: res.totalGmv,
                                    totalOrders: res.totalOrders,
                                    campaigns: res.campaigns || [],
                                    campaignCount: (res.campaigns || []).length,
                                    fetchedAt: Date.now(),
                                    _crossCachedFromReport: true
                                },
                                fetchedAt: Date.now()
                            };
                            console.log(`[Stonk BG] Cross-cached report→dashboard for ${shop.name}`);
                        }
	                }
	                sendResponse(res);
	            })
	            .catch(err => sendResponse({ status: 'error', error: err.message, code: err.code || '' }));
	        return true;
	    }

    // === PUSH DATA TO GOOGLE SHEETS VIA APPS SCRIPT ===
    if (request.action === 'push_to_sheets') {
        const { url, payload } = request;
        if (!url) { sendResponse({ ok: false, error: 'no url' }); return true; }
        (async () => {
            try {
                const res = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const text = await res.text();
                let json; try { json = JSON.parse(text); } catch { json = { ok: true, raw: text }; }
                sendResponse(json);
            } catch (err) {
                sendResponse({ ok: false, error: err.message });
            }
        })();
        return true;
    }

    // === EDIT CAMPAIGN FROM MULTI-SHOP DASHBOARD ===

    if (request.action === "edit_campaign_multi") {
        let { shop, campaignId, newBudget, newRoi } = request;
        if (!shop || !shop.aadvid || !campaignId) { sendResponse({ error: 'missing params' }); return true; }
        let cookies = shop.cookies || [];
        let aadvid = shop.aadvid;
        let sellerId = shop.oec_seller_id || shop.seller_id || '';
        let bcId = shop.bc_id || '';
        let orgId = shop.org_id || shop.shop_authorized_bc || bcId || '';
	        if (!sellerId) { sendResponse({ error: 'missing oec_seller_id' }); return true; }

	        (async () => {
	            let releaseCookieLease = null;
	            try {
	                shop = await bgRefreshShopCookiesFromServer(shop, { force: false, reason: 'edit_campaign' });
                cookies = shop.cookies || [];
                aadvid = shop.aadvid || aadvid;
	                sellerId = shop.oec_seller_id || shop.seller_id || sellerId;
	                bcId = shop.bc_id || bcId;
	                orgId = shop.org_id || shop.shop_authorized_bc || orgId || bcId;
	                releaseCookieLease = await bgAcquireCookieMutationLease('edit_campaign_multi', shop);
	                const cleared = await cleanTikTokCookies();
	                await applyShopCookies(cookies);
	                console.log(`[Stonk BG] 🧹 Cleared ${cleared || 0} old cookies before editing ${shop.name}`);

                // Add a small delay for cookies to propagate
                await new Promise(r => setTimeout(r, 800));
                const editCsrfToken = await bgGetCsrfTokenForUrl('https://seller-vn.tiktok.com');
                const editHeaders = {
                    'Accept': 'application/json',
                    'Content-Type': 'application/json',
                    ...(editCsrfToken ? { 'x-csrftoken': editCsrfToken } : {})
                };

                // Step 2: Fetch campaign detail to get full payload
                let detailUrl = `https://seller-vn.tiktok.com/oec_ads/shopping/v1/creation/all_ad_data/detail?locale=vi&language=vi&oec_seller_id=${sellerId}&aadvid=${aadvid}&campaign_id=${campaignId}${orgId ? '&org_id=' + encodeURIComponent(orgId) : ''}`;
                let detailRes = await fetch(detailUrl, {
                    method: 'GET', credentials: 'include',
                    headers: editHeaders
                });

                let detailText = await detailRes.text();
                let detailJson;
                try {
                    detailJson = JSON.parse(detailText);
                } catch (e) {
                    sendResponse({ error: 'detail_fail', msg: 'Not JSON: ' + detailText });
                    return;
                }

                if (!detailJson || detailJson.code !== 0 || !detailJson.data) {
                    sendResponse({ error: 'detail_fail', msg: detailJson?.msg || 'Unknown API Error' });
                    return;
                }

                // Step 3: Build update payload from detail
                let rawBody = detailJson.data;
                let ci = rawBody.campaign_info || {};
                let ai = rawBody.ad_info || {};
                const findNestedEditValue = (obj, keys, depth = 0) => {
                    if (!obj || typeof obj !== 'object' || depth > 5) return '';
                    for (const key of keys) {
                        if (obj[key] !== undefined && obj[key] !== null && String(obj[key]).trim()) return obj[key];
                    }
                    for (const value of Object.values(obj)) {
                        const found = findNestedEditValue(value, keys, depth + 1);
                        if (found !== undefined && found !== null && String(found).trim()) return found;
                    }
                    return '';
                };
                const detailAdId = bgFirstText(
                    ai.ad_id,
                    ai.adId,
                    ai.id,
                    rawBody.ad_id,
                    rawBody.adId,
                    findNestedEditValue(rawBody, ['ad_id', 'adId'])
                );

                let finalBudget = newBudget != null ? newBudget : Number(ai.budget || ci.budget || 0);
                let finalRoi = newRoi != null ? newRoi : Number(ai.roas_bid || 0);
                let finalBudgetNum = parseInt(String(finalBudget || '').replace(/[^\d]/g, ''), 10) || 0;
                let finalRoiNum = parseFloat(String(finalRoi || '').replace(/,/g, '.')) || 0;
                let finalRoiValue = finalRoiNum || Number(finalRoi) || 0;

                // Rebuild Campaign Name logic like content.js:
                // new format = first 50 chars of product name + API-E tag + suffix.
                let oldName = ci.campaign_name || ci.name || '';
                const STONK_NAME_SUFFIX_BG = ' - By StonkAgency.vn';
                const STONK_PRODUCT_NAME_PREFIX_MAX_BG = 50;

                let stonkShortVN = (num) => {
                    if (!num || num <= 0) return '-';
                    if (num >= 1000000) {
                        let tr = Math.floor(num / 1000000);
                        let remainder = Math.round((num % 1000000) / 100000);
                        return remainder > 0 ? tr + 'tr' + remainder : tr + 'tr';
                    }
                    if (num >= 1000) return Math.round(num / 1000) + 'K';
                    return Math.round(num).toString();
                };
                let cleanProductName = (name) => {
                    let s = String(name || '').replace(/\s+/g, ' ').trim();
                    s = s.replace(/\s*-?\s*By StonkAgency\.vn\s*$/i, '').trim();
                    s = s.replace(/\s*\[API-[SE]-[^\]]+\]\s*/gi, ' ').replace(/\s+/g, ' ').trim();
                    s = s.replace(/^ST\.?\s*AI?\s*/i, '');
                    s = s.replace(/^[\d.]+\s+/, '');
                    s = s.replace(/\s*(ED\s+)?(up\s+)?\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}/gi, ' ');
                    return s.replace(/\s+/g, ' ').replace(/^[\s\-–—|·]+|[\s\-–—|·]+$/g, '').trim();
                };
                let smartTruncate = (text, maxLen) => {
                    text = String(text || '').replace(/\s+/g, ' ').trim();
                    if (text.length <= maxLen) return text;
                    return text.substring(0, maxLen).trim();
                };

                let now = new Date();
                let dd = String(now.getDate()).padStart(2, '0');
                let mm = String(now.getMonth() + 1).padStart(2, '0');
                let hh = String(now.getHours()).padStart(2, '0');
                let mi = String(now.getMinutes()).padStart(2, '0');

                let budgetTag = stonkShortVN(finalBudgetNum);
                let roundRoi = Math.round(finalRoiNum * 10) / 10;
                let spMatch = oldName.match(/\[API-[SE]-[^\]]*?-(\d+SP)-[^\]]*\]/i);
                let spCountPart = spMatch ? `-${spMatch[1]}` : '';
                let tag = `[API-E-${budgetTag}-R${roundRoi}${spCountPart}-${dd}/${mm} ${hh}:${mi}]`;
                let spName = smartTruncate(cleanProductName(oldName) || 'Sản phẩm', STONK_PRODUCT_NAME_PREFIX_MAX_BG);
                let newCampName = `${spName} ${tag}${STONK_NAME_SUFFIX_BG}`;

                rawBody.campaign_info = {
                    campaign_id: String(campaignId),
                    campaign_name: newCampName,
                    budget_mode: ci.budget_mode != null ? ci.budget_mode : -1,
                    budget: String(finalBudgetNum || finalBudget),
                    shop_automation_type: ci.shop_automation_type || 2
                };

                ai.name = newCampName;
                ai.ad_id = detailAdId ? String(detailAdId) : (ai.ad_id ? String(ai.ad_id) : '');
                ai.roas_bid = String(finalRoiValue);
                ai.budget = String(finalBudgetNum || finalBudget);
                ai.campaign_id = String(campaignId);
                ai.external_type = 0;
                ai.external_action = 0;
                if (ai.schedule_type !== 2) delete ai.end_time;
                delete ai.classify;
                delete ai.shopping_identity_list;
                delete ai.custom_anchor_video_ref_id;
                delete ai.gmv_max_flow_type;
                if (ai.product_bid_type == null) ai.product_bid_type = 0;
                if (ai.product_specific_type == null) ai.product_specific_type = 3;
                if (ai.product_source == null) ai.product_source = 2;
                if (!ai.custom_anchor_videos) ai.custom_anchor_videos = [];
                if (!ai.shop_video_filters) ai.shop_video_filters = [];
                if (!ai.pre_item_list) ai.pre_item_list = [];
                // Keep the campaign's existing promotion-day mode. If it is enabled,
                // TikTok expects adjusted_roas_bid = benchmark * multiplier.
                if (ai.promotion_days_setting) {
                    let pds = ai.promotion_days_setting;
                    pds.benchmark_roas_bid = finalRoiValue;
                    const promoEnabled = pds.is_enable === true || String(pds.is_enable) === 'true' || pds.is_enable === 1 || String(pds.is_enable) === '1';
                    let budgetMul = parseInt(pds.budget_multiplier) || 100;
                    pds.adjusted_budget = Math.round((finalBudgetNum || finalBudget) * budgetMul / 100);
                    let roasMul = promoEnabled ? (parseInt(pds.roas_bid_multiplier) || 100) : 100;
                    pds.adjusted_roas_bid = parseFloat((finalRoiValue * roasMul / 100).toFixed(1));
                }
                if (ai.gmax_budget_adjust_setting) {
                    ai.gmax_budget_adjust_setting.effective_budget = finalBudgetNum || finalBudget;
                }
                rawBody.ad_info = ai;
                if (!rawBody.risk_info) {
                    rawBody.risk_info = {
                        cookie_enabled: true, screen_width: 1680, screen_height: 1050,
                        browser_language: "vi-VN", browser_platform: "MacIntel",
                        browser_name: "Mozilla", browser_version: (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : "5.0",
                        browser_online: true, timezone_name: "Asia/Ho_Chi_Minh"
                    };
                }
                console.log('[Stonk BG] Edit payload meta:', {
                    shop: shop.name,
                    campaignId: String(campaignId),
                    aadvid: String(aadvid || ''),
                    sellerId: String(sellerId || ''),
                    orgId: String(orgId || ''),
                    bcId: String(bcId || ''),
                    adId: String(ai.ad_id || ''),
                    budget: finalBudgetNum || finalBudget,
                    roi: finalRoiValue
                });

                // Step 4: Send update
                const sendUpdate = async (mode) => {
                    let updateUrl = `https://seller-vn.tiktok.com/oec_ads/shopping/v1/creation/all_ad_data/update?locale=vi&language=vi&oec_seller_id=${sellerId}&aadvid=${aadvid}`;
                    if (mode === 'org' && orgId) updateUrl += `&org_id=${encodeURIComponent(orgId)}`;
                    if (mode === 'bc' && bcId) updateUrl += `&bc_id=${encodeURIComponent(bcId)}`;
                    let updateRes = await fetch(updateUrl, {
                        method: 'POST', credentials: 'include',
                        headers: editHeaders,
                        body: JSON.stringify(rawBody)
                    });
                    let updateText = await updateRes.text();
                    try {
                        return JSON.parse(updateText);
                    } catch (e) {
                        return { code: -1, msg: 'Not JSON: ' + updateText };
                    }
                };
                let updateMode = orgId ? 'org' : (bcId ? 'bc' : 'none');
                let updateJson = await sendUpdate(updateMode);
                if (updateJson.code !== 0 && updateMode !== 'none') {
                    console.warn(`[Stonk BG] Edit retry without ${updateMode}_id after fail:`, updateJson);
                    updateMode = 'none';
                    updateJson = await sendUpdate('none');
                }
                if (updateJson.code !== 0 && updateMode !== 'bc' && bcId) {
                    console.warn('[Stonk BG] Edit retry with bc_id after fail:', updateJson);
                    updateMode = 'bc';
                    updateJson = await sendUpdate('bc');
                }

	                if (updateJson.code === 0) {
	                    try {
	                        let stored = await new Promise(r => chrome.storage.local.get(['tt_campaign_name_edit_times'], r));
	                        let editMap = stored.tt_campaign_name_edit_times || {};
	                        editMap[String(campaignId)] = { ts: Date.now(), name: newCampName, savedAt: Date.now(), source: 'dashboard' };
                        await new Promise(r => chrome.storage.local.set({ tt_campaign_name_edit_times: editMap }, r));
                    } catch (e) { console.warn('[Stonk BG] save edit time failed:', e); }
	                    console.log('[Stonk BG] ✅ Campaign edited:', campaignId, 'budget:', finalBudgetNum || finalBudget, 'roi:', finalRoiNum || finalRoi);
	                    sendResponse({ success: true, budget: finalBudgetNum || finalBudget, roi: finalRoiNum || finalRoi, name: newCampName });
	                } else {
	                    console.error('[Stonk BG] ❌ Edit failed:', updateJson);
	                    try {
	                        console.warn('[Stonk BG] Edit direct API failed, trying page-context fallback...');
	                        const fallback = await bgEditCampaignInSellerPageContext({
	                            aadvid,
	                            sellerId,
	                            orgId,
	                            bcId,
	                            campaignId,
	                            newBudget: finalBudgetNum || finalBudget,
	                            newRoi: finalRoiValue
	                        });
	                        const fallbackResult = fallback?.result || fallback || {};
	                        console.log('[Stonk BG] ✅ Campaign edited by page-context fallback:', campaignId, fallbackResult);
	                        sendResponse({
	                            success: true,
	                            fallback: 'page_context',
	                            budget: fallbackResult.budget || finalBudgetNum || finalBudget,
	                            roi: fallbackResult.roi || finalRoiNum || finalRoi,
	                            name: fallbackResult.name || newCampName
	                        });
	                    } catch (fallbackErr) {
	                        console.error('[Stonk BG] ❌ Page-context fallback failed:', fallbackErr);
	                        const directMsg = updateJson?.msg || updateJson?.message || updateJson?.extra?.system_msg || JSON.stringify(updateJson || {});
	                        sendResponse({
	                            error: 'update_fail',
	                            code: updateJson.code,
	                            msg: directMsg,
	                            fallback_error: fallbackErr?.message || String(fallbackErr)
	                        });
	                    }
	                }
	            } catch (err) {
	                console.error('[Stonk BG] Edit error:', err);
	                sendResponse({ error: err.message, code: err.code || '' });
	            } finally {
	                if (releaseCookieLease) releaseCookieLease();
	            }
        })();
        return true;
    }
    // === OPEN SHOP DASHBOARD: Inject cookies + open seller page ===
    if (request.action === "open_shop_dash") {
        let { shop } = request;
        if (!shop || !shop.aadvid) { sendResponse({ error: 'no shop' }); return true; }
        let cookies = shop.cookies || [];
        (async () => {
            try {
                shop = await bgRefreshShopCookiesFromServer(shop, { force: false, reason: 'open_shop' });
                cookies = shop.cookies || [];
	                let injected = await bgRunCookieMutation('open_shop_dash', shop, async () => {
	                    await cleanTikTokCookies();
	                    let count = 0;
	                    for (let c of cookies) {
	                        try {
	                            if (await bgSetTikTokCookie(c)) count++;
	                        } catch (e) {}
	                    }
	                    return count;
	                });
                console.log(`[Stonk BG] Injected ${injected} cookies for ${shop.name}, opening seller page...`);

                // Open seller-vn ads dashboard or targetUrl
                let now = new Date();
                let startTs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).getTime();
                let endTs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).getTime();
                let dashUrl = request.targetUrl || `https://seller-vn.tiktok.com/ads-creation/dashboard?type=product&shop_region=VN&list_order_field=cost&list_order_type=descend&list_status=delivery_ok&list_start_date=${startTs}&list_end_date=${endTs}`;

                chrome.tabs.create({ url: dashUrl, active: request.noFocus ? false : true }, (tab) => {
                    if (tab && request.noFocus) {
                        // Store the tabId so we can close it later
                        if (!globalThis.warmupTabs) globalThis.warmupTabs = {};
                        globalThis.warmupTabs[shop.aadvid] = tab.id;
                    }
                });
                sendResponse({ success: true, injected });
	            } catch (err) {
	                sendResponse({ error: err.message, code: err.code || '' });
	            }
        })();
        return true;
    }
    // === CLOSE SHOP TAB after warmup ===
    if (request.action === "close_shop_tab") {
        let { aadvid } = request;
        if (globalThis.warmupTabs && globalThis.warmupTabs[aadvid]) {
            chrome.tabs.remove(globalThis.warmupTabs[aadvid]);
            delete globalThis.warmupTabs[aadvid];
        } else {
            // Fallback: search for tabs with this aadvid in URL
            chrome.tabs.query({}, (tabs) => {
                let target = tabs.find(t => t.url && t.url.includes(aadvid));
                if (target) chrome.tabs.remove(target.id);
            });
        }
        sendResponse({ success: true });
        return true;
    }
    // === OPEN DASHBOARD ===
    if (request.action === "open_dashboard") {
        let dashUrl = chrome.runtime.getURL('pages/dashboard.html');
        chrome.tabs.query({ url: dashUrl }, (tabs) => {
            if (tabs.length > 0) {
                chrome.tabs.update(tabs[0].id, { active: true });
            } else {
                chrome.tabs.create({ url: dashUrl, active: true });
            }
        });
        sendResponse({ success: true });
        return true;
    }
    // === OPEN LOGIN / POPUP PAGE ===
    if (request.action === "open_login") {
        const loginUrl = chrome.runtime.getURL('pages/login.html');
        chrome.tabs.query({ url: loginUrl }, (tabs) => {
            if (tabs.length > 0) {
                chrome.tabs.update(tabs[0].id, { active: true });
            } else {
                chrome.tabs.create({ url: loginUrl, active: true });
            }
        });
        sendResponse({ success: true });
        return true;
    }
});

// Context menu: Mở Dashboard
chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({
        id: 'open-dashboard',
        title: '📊 Mở Dashboard STONK AI GMV',
        contexts: ['action']
    });
    chrome.contextMenus.create({
        id: 'stonk_open_seller',
        title: '🛒 Mở Seller Ads (Hôm nay)',
        contexts: ['action']
    });
    chrome.contextMenus.create({
        id: 'stonk_open_report',
        title: '📩 Send reports',
        contexts: ['action']
    });
});
chrome.contextMenus.onClicked.addListener((info) => {
    if (info.menuItemId === 'open-dashboard') {
        let dashUrl = chrome.runtime.getURL('pages/dashboard.html');
        chrome.tabs.query({}, (allTabs) => {
            let found = allTabs.find(t => t.url && t.url.includes(dashUrl));
            if (found) chrome.tabs.update(found.id, { active: true });
            else chrome.tabs.create({ url: dashUrl, active: true });
        });
    } else if (info.menuItemId === 'stonk_open_seller') {
        stonkOpenSellerAdsToday();
    } else if (info.menuItemId === 'stonk_open_report') {
        // Mở dashboard và auto-switch sang tab Báo Cáo
        let dashUrl = chrome.runtime.getURL('pages/dashboard.html') + '?tab=report';
        chrome.tabs.query({}, (allTabs) => {
            let found = allTabs.find(t => t.url && t.url.includes('dashboard.html'));
            if (found) {
                chrome.tabs.update(found.id, { active: true, url: dashUrl });
            } else {
                chrome.tabs.create({ url: dashUrl, active: true });
            }
        });
    }
});


function stonkOpenSellerAdsToday(focusTab) {
    let now = new Date();
    let startTs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).getTime();
    let endTs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).getTime();
    let sellerUrl = `https://seller-vn.tiktok.com/ads-creation/dashboard?type=product&shop_region=VN&list_order_field=cost&list_order_type=descend&list_status=delivery_ok&list_start_date=${startTs}&list_end_date=${endTs}`;
    chrome.tabs.query({ url: '*://seller-vn.tiktok.com/*' }, (tabs) => {
        if (tabs && tabs.length > 0) {
            chrome.tabs.update(tabs[0].id, { active: true, url: sellerUrl });
        } else {
            chrome.tabs.create({ url: sellerUrl, active: true });
        }
    });
}

// V30: Đã chuyển sang dùng default_popup (login.html)
// chrome.action.onClicked không dùng khi có default_popup
// Người dùng bấm icon → hiện login popup → chọn Dashboard hoặc Seller Ads từ menu

async function applyShopCookies(cookies) {
    if (bgCookieMutationDepth <= 0) await bgRequireDashboardOpen('apply_shop_cookies');
    if (!cookies || !Array.isArray(cookies)) return;
    for (let c of cookies) {
        await bgSetTikTokCookie(c);
    }
}

async function cleanTikTokCookies() {
    if (bgCookieMutationDepth <= 0) await bgRequireDashboardOpen('clean_tiktok_cookies');
    let domains = ['https://seller-vn.tiktok.com', 'https://seller.tiktok.com', 'https://ads.tiktok.com', 'https://business.tiktok.com', 'https://shop.tiktok.com', 'https://www.tiktok.com', 'https://tiktok.com'];
    let cleared = 0;
    for (let domainUrl of domains) {
        try {
            let existing = await chrome.cookies.getAll({ url: domainUrl });
            for (let c of existing) {
                try { await chrome.cookies.remove({ url: domainUrl + c.path, name: c.name }); cleared++; } catch (e) { }
            }
        } catch (e) { }
    }
    try {
        let dotCookies = await chrome.cookies.getAll({ domain: '.tiktok.com' });
        for (let c of dotCookies) {
            try {
                let cUrl = `https://${c.domain.startsWith('.') ? c.domain.substring(1) : c.domain}${c.path || '/'}`;
                await chrome.cookies.remove({ url: cUrl, name: c.name }); cleared++;
            } catch (e) { }
        }
    } catch (e) { }
    try {
        let byteCookies = await chrome.cookies.getAll({ domain: '.byteoversea.com' });
        for (let c of byteCookies) {
            try {
                let cUrl = `https://${c.domain.startsWith('.') ? c.domain.substring(1) : c.domain}${c.path || '/'}`;
                await chrome.cookies.remove({ url: cUrl, name: c.name }); cleared++;
            } catch (e) { }
        }
    } catch (e) { }
    console.log(`[Stonk BG] 🧹 Total cleared: ${cleared} cookies`);
    // Đợi 300ms để trình duyệt đồng bộ trạng thái cookie trống
    await new Promise(r => setTimeout(r, 300));
    return cleared;
}

// ============================================================
// STONK REPORT BACKGROUND SCHEDULER (24/7 — chrome.alarms)
// ============================================================

const BG_RP_ALARM = 'stonk_rp_check';
const BG_RP_CONTINUE_ALARM = 'stonk_rp_continue';

async function bgEnsureReportAlarm() {
    const current = await chrome.alarms.get(BG_RP_ALARM).catch(() => null);
    if (!current) await chrome.alarms.create(BG_RP_ALARM, { periodInMinutes: 1 });
    return current || await chrome.alarms.get(BG_RP_ALARM).catch(() => null);
}

function bgScheduleReportContinuation(delayMs = 30000) {
    const when = Date.now() + Math.max(1000, Number(delayMs) || 30000);
    chrome.alarms.create(BG_RP_CONTINUE_ALARM, { when }).catch(() => {});
}

// Khi extension cài/khởi động: tạo alarm kiểm tra mỗi phút
chrome.runtime.onInstalled.addListener(() => {
    bgEnsureReportAlarm().catch(() => {});
    console.log('[Stonk BG] ✅ stonk_rp_check alarm registered');
});
chrome.runtime.onInstalled.addListener(details => {
    if (details?.reason === 'update') {
        bgRpResetSchedulerState('Tự reset trạng thái cũ sau khi cập nhật extension').catch(error => {
            console.warn('[Stonk BG] Post-update scheduler reset failed:', error?.message || error);
        });
    }
});
chrome.runtime.onStartup.addListener(() => {
    bgEnsureReportAlarm().catch(() => {});
    console.log('[Stonk BG] ✅ stonk_rp_check alarm re-registered on startup');
});
bgEnsureReportAlarm().catch(() => {});

// Listener xử lý alarm
chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== BG_RP_ALARM && alarm.name !== BG_RP_CONTINUE_ALARM) return;
    await bgRpCheckScheduler();
});

// DANH SÁCH MẶC ĐỊNH (SYNC VỚI report.js)
const DEFAULT_SHEETS_URL = 'https://script.google.com/macros/s/AKfycbxxkDju1z-5rOgv0cHLsUqYonmzDOsjUHEvZYCI5VAQ_x9S6lrLF7yOX0uGN6nk6Qn73Q/exec';
const DEFAULT_TG_TOKEN = '8725683698:AAEbbR2b7439eRGedkFj3wD_6EYDa3gI34Y';
const OLD_DEFAULT_TG_CHAT_ID = '8841929541650534652';
const DEFAULT_TG_CHAT_ID = '788617065';
const DEFAULT_TG_CHAT_ID_2 = '-1002539284517';
const DEFAULT_REPORT_SEND_TIME = '08:30';
const DEFAULT_TARGET_ROI = 5;
const LEGACY_DEFAULT_TARGET_REVENUE = '500000000';
const LEGACY_DEFAULT_TARGET_ADS_PCT = '20';
const DEFAULT_ZALO_SERVER = 'https://zalo.stonkagency.vn/';
const DEFAULT_ZALO_LABEL = 'mặc định';
const STORAGE_ALERT_CONFIG = 'stonk_alert_config';
const STORAGE_QUICK_RECAP_LAST = 'stonk_quick_recap_last';

function bgNormalizeZaloServer(value, fallback = DEFAULT_ZALO_SERVER) {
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

function bgZaloEndpoint(server, path) {
    return `${bgNormalizeZaloServer(server).replace(/\/+$/, '')}/${String(path || '').replace(/^\/+/, '')}`;
}

function bgScheduledReportNote(alertConfig, vnNow) {
    const text = String(alertConfig?.reportNoteText || '').trim();
    const days = Array.isArray(alertConfig?.reportNoteDays)
        ? alertConfig.reportNoteDays.map(String)
        : [];
    return text && days.includes(String(vnNow.getDay())) ? text : '';
}

// ============================================================
// SCHEDULER V2: Persistent Lock + Giờ cài đặt = Giờ BẮT ĐẦU LOAD
// Lock lưu vào storage (tồn tại qua SW restart), TTL 10 phút
// Luồng: đến giờ → load → xác nhận OK → gửi → shop tiếp theo
// ============================================================
// ============================================================
// SCHEDULER V2.1 — durable queue, one snapshot per shop/slot
// ============================================================
const BG_RP_SCHEDULER_STATE = 'stonk_rp_scheduler_v2';
const BG_RP_LAST_RUN = 'stonk_rp_last_run';
const BG_RP_EVENT_BUDGET_MS = 180 * 1000;
const BG_RP_STALE_MS = 5 * 60 * 1000;
const BG_RP_CHANNEL_ORDER = ['zalo', 'sheet', 'summarySheet', 'telegram'];
const BG_RP_FINAL_STATUSES = new Set(['success', 'partial', 'failed', 'interrupted', 'cancelled', 'skipped_fetch_error', 'missed_superseded']);
let bgRpSchedulerActive = false;
let bgRpStopRequested = false;

function bgRpVnNow() {
    return new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
}

function bgRpTodayKey(vnNow = bgRpVnNow()) {
    return vnNow.toLocaleDateString('en-CA');
}

function bgRpNewSchedulerState(today = bgRpTodayKey()) {
    return {
        version: 2,
        date: today,
        pause: null,
        attempts: {},
        activeRun: null,
        lastReportSummary: null,
        updatedAt: Date.now()
    };
}

function bgRpMakeId(prefix = 'run') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function bgRpIsFinalStatus(status) {
    return BG_RP_FINAL_STATUSES.has(String(status || ''));
}

function bgRpAttemptKey(date, shopKey, slot, channel) {
    return `${date}|report|${shopKey}|${slot}|${channel}`;
}

function bgRpRecapAttemptKey(date, slot) {
    return `${date}|recap|${slot}`;
}

function bgRpLegacySentKey(shopKey, channel, slot) {
    const suffix = {
        zalo: '_zalo',
        sheet: '_sheet',
        summarySheet: '_summary_sheet',
        telegram: '_tg'
    }[channel] || `_${channel}`;
    return `${shopKey}${suffix}_${slot}`;
}

function bgRpRecoverInterruptedState(state, force = false) {
    const run = state?.activeRun;
    if (!run || (!force && (!run.heartbeatAt || (Date.now() - run.heartbeatAt) < BG_RP_STALE_MS))) return false;
    let changed = false;
    (run.jobs || []).forEach(job => {
        if (job?.fetch?.status === 'loading') {
            job.fetch.status = 'interrupted';
            job.fetch.error = 'Service worker dừng khi đang tải dữ liệu';
            job.fetch.completedAt = Date.now();
            changed = true;
        }
        Object.values(job?.results || {}).forEach(channelResult => {
            Object.values(channelResult?.targets || {}).forEach(target => {
                if (target.status === 'sending') {
                    target.status = 'interrupted';
                    target.error = 'Service worker dừng khi đang gửi';
                    target.completedAt = Date.now();
                    changed = true;
                }
            });
        });
    });
    Object.values(run?.delivery || {}).forEach(channelResult => {
        Object.values(channelResult?.targets || {}).forEach(target => {
            if (target.status === 'sending') {
                target.status = 'interrupted';
                target.error = 'Service worker dừng khi đang gửi recap';
                target.completedAt = Date.now();
                changed = true;
            }
        });
    });
    if (changed) {
        run.status = 'queued';
        run.heartbeatAt = Date.now();
    }
    return changed;
}

async function bgRpLoadSchedulerState(options = {}) {
    const today = bgRpTodayKey();
    const store = await chrome.storage.local.get(BG_RP_SCHEDULER_STATE);
    const raw = store[BG_RP_SCHEDULER_STATE];
    let state = raw && raw.version === 2 && raw.date === today ? raw : bgRpNewSchedulerState(today);
    if (!state.attempts || typeof state.attempts !== 'object') state.attempts = {};
    if (raw?.lastReportSummary && !state.lastReportSummary) state.lastReportSummary = raw.lastReportSummary;
    if (bgRpRecoverInterruptedState(state, options.recoverInFlight === true)) await bgRpSaveSchedulerState(state);
    return state;
}

async function bgRpSaveSchedulerState(state) {
    state.updatedAt = Date.now();
    await chrome.storage.local.set({ [BG_RP_SCHEDULER_STATE]: state });
    return state;
}

async function bgRpResetSchedulerState(reason = 'Đã dừng/reset thủ công') {
    bgRpStopRequested = true;
    const store = await chrome.storage.local.get([
        BG_RP_SCHEDULER_STATE, BG_RP_LAST_RUN, 'stonk_rp_logs', 'stonk_rp_lock', 'stonk_manual_batch_lock'
    ]);
    const state = store[BG_RP_SCHEDULER_STATE] && store[BG_RP_SCHEDULER_STATE].version === 2
        ? store[BG_RP_SCHEDULER_STATE]
        : bgRpNewSchedulerState();
    const run = state.activeRun;
    const now = Date.now();

    if (run) {
        (run.jobs || []).forEach(job => {
            if (job.status === 'completed') return;
            job.status = 'cancelled';
            job.completedAt = now;
            if (!bgRpIsFinalStatus(job.fetch?.status)) {
                job.fetch = { ...(job.fetch || {}), status: 'cancelled', error: reason, completedAt: now };
            }
            job.results = job.results || {};
            (job.channels || []).forEach(channel => {
                const result = job.results?.[channel] || { targets: {} };
                if (!bgRpIsFinalStatus(result.status)) {
                    result.status = 'cancelled';
                    result.error = reason;
                    result.completedAt = now;
                    job.results[channel] = result;
                }
                state.attempts[bgRpAttemptKey(state.date, job.shopKey, job.slot, channel)] = {
                    status: 'cancelled', error: reason, at: now, runId: run.id
                };
            });
        });
        if (run.type === 'recap') {
            state.attempts[bgRpRecapAttemptKey(state.date, run.slot)] = { status: 'cancelled', error: reason, at: now, runId: run.id };
        }
    }

    const logs = store.stonk_rp_logs || {};
    Object.keys(logs).forEach(shopKey => {
        Object.keys(logs[shopKey] || {}).forEach(channel => {
            const item = logs[shopKey][channel] || {};
            if (item.status === 'idle' && /đang\s+(tải|load|gửi)|loading|processing/i.test(String(item.msg || ''))) {
                logs[shopKey][channel] = { ...item, status: 'error', msg: `⏹ ${reason}` };
            }
        });
    });

    const summary = {
        runId: run?.id || bgRpMakeId('manual_reset'),
        type: run?.type || 'reset',
        taskName: 'Dừng / Reset thủ công',
        date: state.date,
        startedAt: run?.startedAt || run?.createdAt || now,
        completedAt: now,
        scheduledSlots: run?.slot ? [run.slot] : bgRpUniqueTexts((run?.jobs || []).map(job => job.slot)),
        totalShops: new Set((run?.jobs || []).map(job => job.shopKey)).size,
        successfulShops: [],
        failedShops: (run?.jobs || []).filter(job => job.status === 'cancelled').map(job => ({ name: job.shopName, reasons: [reason] })),
        errors: [{ shop: 'SYSTEM', channel: 'scheduler', target: '', error: reason }],
        ok: false,
        cancelled: true
    };
    state.activeRun = null;
    state.pause = null;
    state.lastReportSummary = summary;
    state.updatedAt = now;
    await chrome.storage.local.set({
        [BG_RP_SCHEDULER_STATE]: state,
        [BG_RP_LAST_RUN]: summary,
        stonk_rp_logs: logs,
        stonk_manual_batch_lock: { running: false, startedAt: 0, total: 0, resetAt: now }
    });
    const allStored = await chrome.storage.local.get(null);
    const dataReset = {};
    Object.keys(allStored).forEach(key => {
        if (!key.startsWith('stonk_rp_data_')) return;
        const value = allStored[key];
        if (value?.status === 'loading' || value?.status === 'processing') {
            dataReset[key] = { ...value, status: 'error', error: reason, secondsLeft: 0, resetAt: now };
        }
    });
    if (Object.keys(dataReset).length) await chrome.storage.local.set(dataReset);
    await chrome.storage.local.remove('stonk_rp_lock').catch(() => {});
    await bgLog('system', 'scheduler', 'warn', `⏹ ${reason}; giữ nguyên shop và cấu hình`);
    return { ok: true, cancelledRun: !!run, resetLogs: true };
}

async function bgRpSetSchedulerPause(reason = '', detail = '') {
    const state = await bgRpLoadSchedulerState();
    if (reason) {
        state.pause = { reason, detail, at: Date.now() };
        if (state.activeRun) state.activeRun.status = 'paused';
    } else {
        state.pause = null;
        if (state.activeRun?.status === 'paused') state.activeRun.status = 'queued';
    }
    return bgRpSaveSchedulerState(state);
}

async function bgRpGetSchedulerPrecondition() {
    const store = await chrome.storage.local.get([STONK_AUTH_STORAGE_KEY, 'stonk_manual_batch_lock']);
    const auth = store[STONK_AUTH_STORAGE_KEY] || {};
    if (!auth.username || !auth.token || !auth.expiry || Date.now() > Number(auth.expiry)) {
        return { ready: false, reason: 'auth', detail: 'Chưa đăng nhập hoặc phiên đã hết hạn' };
    }
    const manualLock = store.stonk_manual_batch_lock;
    if ((manualLock?.running && (Date.now() - Number(manualLock.startedAt || 0)) < (15 * 60 * 1000)) || _manualFetchCount > 0) {
        return { ready: false, reason: 'manual', detail: 'Đang có batch/tải dữ liệu thủ công' };
    }
    if (!(await bgIsDashboardOpen())) {
        return { ready: false, reason: 'dashboard', detail: 'Cần mở Quản Lý Đa Shop' };
    }
    return { ready: true, reason: '', detail: '' };
}

function bgRpSlotSeconds(slot) {
    const [h, m] = String(slot || '').split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? (h * 3600 + m * 60) : Number.MAX_SAFE_INTEGER;
}

function bgRpReportChannelMeta(cfg, channel) {
    if (channel === 'zalo') return { enabled: !!cfg.autoSend, time: cfg.sendTime || DEFAULT_REPORT_SEND_TIME, extra: cfg.sendExtra, days: cfg.sendDays };
    if (channel === 'sheet') return { enabled: !!cfg.autoSheets, time: cfg.sheetsTime || '08:30', extra: cfg.sheetsExtra, days: cfg.sheetsDays };
    if (channel === 'summarySheet') return { enabled: !!cfg.autoSummarySheets, time: cfg.sheetsTime || '08:30', extra: cfg.sheetsExtra, days: cfg.sheetsDays };
    return { enabled: !!cfg.autoTelegram, time: cfg.tgTime || DEFAULT_REPORT_SEND_TIME, extra: cfg.tgExtra, days: cfg.tgDays };
}

function bgRpReportSlots(meta) {
    const slots = [meta.time, ...bgNormalizeTimeSlots(meta.extra || '')]
        .map(value => String(value || '').trim())
        .filter(value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value));
    return Array.from(new Set(slots)).sort((a, b) => bgRpSlotSeconds(a) - bgRpSlotSeconds(b));
}

function bgRpDayAllowed(days, dow) {
    return !Array.isArray(days) || !days.length || days.map(String).includes(String(dow));
}

function bgRpCollectDueReportJobs(state, rpConfig, sentMap, shops, keys, vnNow) {
    const nowSec = vnNow.getHours() * 3600 + vnNow.getMinutes() * 60 + vnNow.getSeconds();
    const today = state.date;
    const dow = String(vnNow.getDay());
    const jobs = [];

    keys.forEach(shopKey => {
        const shop = shops[shopKey];
        if (!shop) return;
        const cfg = bgResolveReportConfig(rpConfig, shopKey, shop);
        const groups = new Map();

        BG_RP_CHANNEL_ORDER.forEach(channel => {
            const meta = bgRpReportChannelMeta(cfg, channel);
            if (!meta.enabled || !bgRpDayAllowed(meta.days, dow)) return;
            const dueSlots = bgRpReportSlots(meta).filter(slot => bgRpSlotSeconds(slot) <= nowSec);
            if (!dueSlots.length) return;
            const latest = dueSlots[dueSlots.length - 1];

            dueSlots.slice(0, -1).forEach(slot => {
                const key = bgRpAttemptKey(today, shopKey, slot, channel);
                const legacyKey = bgRpLegacySentKey(shopKey, channel, slot);
                if (!bgRpIsFinalStatus(state.attempts[key]?.status) && sentMap[legacyKey] !== today) {
                    state.attempts[key] = { status: 'missed_superseded', at: Date.now(), error: `Bỏ slot cũ; slot mới nhất là ${latest}` };
                }
            });

            const attemptKey = bgRpAttemptKey(today, shopKey, latest, channel);
            const legacyKey = bgRpLegacySentKey(shopKey, channel, latest);
            if (bgRpIsFinalStatus(state.attempts[attemptKey]?.status) || sentMap[legacyKey] === today) return;
            if (!groups.has(latest)) groups.set(latest, []);
            groups.get(latest).push(channel);
        });

        Array.from(groups.entries())
            .sort((a, b) => bgRpSlotSeconds(a[0]) - bgRpSlotSeconds(b[0]))
            .forEach(([slot, channels]) => {
                jobs.push({
                    id: bgRpMakeId('report_job'),
                    shopKey,
                    shopName: shop.shopRealName || shop.name || shopKey,
                    slot,
                    scheduledAt: new Date(`${today}T${slot}:00+07:00`).getTime(),
                    channels: BG_RP_CHANNEL_ORDER.filter(channel => channels.includes(channel)),
                    status: 'pending',
                    fetch: { status: 'pending' },
                    results: {},
                    createdAt: Date.now()
                });
            });
    });
    return jobs;
}

function bgRpBuildReportRun(state, jobs) {
    return {
        id: bgRpMakeId('report'),
        type: 'report',
        date: state.date,
        status: 'queued',
        createdAt: Date.now(),
        startedAt: 0,
        heartbeatAt: Date.now(),
        cursor: 0,
        jobs
    };
}

function bgRpResolveRecapConfig(store, rpConfig) {
    const savedAlert = store[STORAGE_ALERT_CONFIG] || {};
    const tgMode = savedAlert.tgMode || 'default';
    const zaloMode = savedAlert.zaloMode || 'default';
    const result = {
        recapEnabled: true,
        recapTimes: '11:45, 23:15',
        ...savedAlert,
        tgMode,
        zaloMode,
        tgToken: tgMode === 'default' ? DEFAULT_TG_TOKEN : (tgMode === 'manual' ? (savedAlert.tgToken || '') : ''),
        tgChatId: tgMode === 'default' ? DEFAULT_TG_CHAT_ID : (tgMode === 'manual' ? (savedAlert.tgChatId || '') : ''),
        tgChatId2: tgMode === 'default' ? DEFAULT_TG_CHAT_ID_2 : (tgMode === 'manual' ? (savedAlert.tgChatId2 || '') : ''),
        zaloServer: zaloMode === 'default' ? (rpConfig.__server__ || DEFAULT_ZALO_SERVER) : (zaloMode === 'manual' ? (savedAlert.zaloServer || DEFAULT_ZALO_SERVER) : ''),
        zaloUser: zaloMode === 'default' ? (rpConfig.__global_zalo_user__ || '') : (zaloMode === 'manual' ? (savedAlert.zaloUser || '') : ''),
        zaloGroup: zaloMode === 'default' ? (rpConfig.__global_zalo_group__ || '') : (zaloMode === 'manual' ? (savedAlert.zaloGroup || '') : '')
    };
    if (result.tgMode === 'default' && (!result.tgChatId || result.tgChatId === OLD_DEFAULT_TG_CHAT_ID)) result.tgChatId = DEFAULT_TG_CHAT_ID;
    if (result.tgMode === 'default' && !result.tgChatId2) result.tgChatId2 = DEFAULT_TG_CHAT_ID_2;
    return result;
}

function bgRpFindDueRecapSlot(state, recapConfig, sentMap, vnNow) {
    if (!recapConfig.recapEnabled) return null;
    const nowSec = vnNow.getHours() * 3600 + vnNow.getMinutes() * 60 + vnNow.getSeconds();
    const due = bgNormalizeTimeSlots(recapConfig.recapTimes || '')
        .filter(slot => bgRpSlotSeconds(slot) <= nowSec)
        .sort((a, b) => bgRpSlotSeconds(a) - bgRpSlotSeconds(b));
    if (!due.length) return null;
    const latest = due[due.length - 1];
    due.slice(0, -1).forEach(slot => {
        const key = bgRpRecapAttemptKey(state.date, slot);
        if (!bgRpIsFinalStatus(state.attempts[key]?.status) && sentMap[`__quick_recap_${slot}`] !== state.date) {
            state.attempts[key] = { status: 'missed_superseded', at: Date.now(), error: `Bỏ slot cũ; slot mới nhất là ${latest}` };
        }
    });
    const attemptKey = bgRpRecapAttemptKey(state.date, latest);
    if (bgRpIsFinalStatus(state.attempts[attemptKey]?.status) || sentMap[`__quick_recap_${latest}`] === state.date) return null;
    return latest;
}

function bgRpBuildRecapRun(state, slot, shops, keys) {
    return {
        id: bgRpMakeId('recap'),
        type: 'recap',
        date: state.date,
        slot,
        scheduledAt: new Date(`${state.date}T${slot}:00+07:00`).getTime(),
        status: 'queued',
        phase: 'fetch',
        createdAt: Date.now(),
        startedAt: 0,
        heartbeatAt: Date.now(),
        cursor: 0,
        jobs: keys.filter(key => shops[key]).map(key => ({
            id: bgRpMakeId('recap_job'),
            shopKey: key,
            shopName: shops[key].shopRealName || shops[key].name || key,
            status: 'pending',
            fetch: { status: 'pending' },
            results: {}
        })),
        rows: [],
        failedDetails: [],
        delivery: {}
    };
}

function bgRpChannelResultStatus(channelResult) {
    const targets = Object.values(channelResult?.targets || {});
    if (!targets.length) return channelResult?.status || 'failed';
    const statuses = targets.map(target => target.status);
    if (statuses.every(status => status === 'success')) return 'success';
    if (statuses.some(status => status === 'success')) return 'partial';
    if (statuses.some(status => status === 'interrupted')) return 'interrupted';
    return 'failed';
}

async function bgRpMarkLegacyChannelSuccess(shopKey, channel, slot, today) {
    const store = await chrome.storage.local.get('stonk_rp_sent');
    const sent = store.stonk_rp_sent || {};
    sent[bgRpLegacySentKey(shopKey, channel, slot)] = today;
    await chrome.storage.local.set({ stonk_rp_sent: sent });
}

async function bgRpAttemptTarget(state, holder, targetKey, label, sendFn, options = {}) {
    if (!holder.targets) holder.targets = {};
    let target = holder.targets[targetKey];
    if (target && bgRpIsFinalStatus(target.status)) return { done: true, result: target };
    if (bgRpStopRequested) return { stopped: true };

    const requiredMs = Math.max(0, Number(options.timeoutMs) || 0);
    if (options.deadlineAt && bgRemainingMs(options.deadlineAt) < (requiredMs + 1500)) {
        return { budget: true };
    }

    const precondition = await bgRpGetSchedulerPrecondition();
    if (!precondition.ready) return { paused: true, precondition };

    target = holder.targets[targetKey] = {
        ...(target || {}),
        label,
        status: 'sending',
        startedAt: Date.now(),
        error: ''
    };
    if (state.activeRun) state.activeRun.heartbeatAt = Date.now();
    await bgRpSaveSchedulerState(state);

    let outcome;
    try {
        outcome = await sendFn();
    } catch (error) {
        outcome = { ok: false, error: error?.message || String(error) };
    }
    if (bgRpStopRequested) return { stopped: true };
    target.status = outcome?.ok ? 'success' : 'failed';
    target.error = outcome?.ok ? '' : (outcome?.error || 'Gửi thất bại');
    target.httpStatus = Number(outcome?.httpStatus || outcome?.status) || 0;
    target.retryAfter = Number(outcome?.retryAfter) || 0;
    target.completedAt = Date.now();
    if (state.activeRun) state.activeRun.heartbeatAt = Date.now();
    await bgRpSaveSchedulerState(state);
    return { done: true, result: target };
}

async function bgRpSendTelegramTargetOnce(token, target, text, parseMode = 'HTML') {
    if (!token || !target?.chatId) return { ok: false, error: 'Thiếu Token/Chat ID Telegram' };
    const payload = { chat_id: String(target.chatId).trim(), text, ...(parseMode ? { parse_mode: parseMode } : {}) };
    const parsedThreadId = Number(target.threadId);
    if (Number.isFinite(parsedThreadId) && parsedThreadId > 0) payload.message_thread_id = parsedThreadId;
    const result = await bgFetchResponseOnce(`https://api.telegram.org/bot${String(token).replace(/\s/g, '')}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    }, 15000);
    const json = result.json || {};
    return {
        ok: !!json.ok,
        error: json.description || json.error || result.error || (!result.ok ? `HTTP ${result.status || 0}` : 'Telegram không xác nhận thành công'),
        httpStatus: result.status,
        retryAfter: Number(json.parameters?.retry_after) || 0
    };
}

async function bgRpSendZaloTargetOnce(server, target, message) {
    if (!server || (!target?.groupId && !target?.userId)) return { ok: false, error: 'Thiếu đích Zalo' };
    const payload = { message };
    if (target.groupId) payload.group_id = target.groupId;
    if (target.userId) payload.user_id = target.userId;
    const result = await bgFetchResponseOnce(bgZaloEndpoint(server, 'send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    }, 15000);
    const json = result.json || {};
    return {
        ok: !!(json.ok || json.success),
        error: json.message || json.error || result.error || (!result.ok ? `HTTP ${result.status || 0}` : 'Zalo relay không xác nhận thành công'),
        httpStatus: result.status
    };
}

function bgRpNormalizeStructuredResult(result, fallbackError) {
    if (result && typeof result === 'object') return { ok: !!result.ok, error: result.error || (result.ok ? '' : fallbackError), httpStatus: result.httpStatus || result.status || 0 };
    return { ok: result === true, error: result === true ? '' : fallbackError };
}

async function bgRpPauseActiveRun(state, precondition) {
    state.pause = { reason: precondition.reason, detail: precondition.detail, at: Date.now() };
    if (state.activeRun) {
        state.activeRun.status = 'paused';
        state.activeRun.pauseReason = precondition.reason;
        state.activeRun.pauseDetail = precondition.detail;
        state.activeRun.heartbeatAt = Date.now();
    }
    await bgRpSaveSchedulerState(state);
    bgScheduleReportContinuation(30000);
}

async function bgRpFinalizeFetchFailure(state, job, error) {
    const message = error || 'Không tải được dữ liệu shop';
    job.fetch = { ...(job.fetch || {}), status: job.fetch?.status === 'interrupted' ? 'interrupted' : 'failed', error: message, completedAt: Date.now() };
    for (const channel of job.channels || []) {
        const result = job.results[channel] || { targets: {} };
        result.status = 'skipped_fetch_error';
        result.error = message;
        result.completedAt = Date.now();
        result.targets = result.targets || {};
        if (!Object.keys(result.targets).length) {
            result.targets.fetch = { label: 'Data', status: 'skipped_fetch_error', error: message, completedAt: Date.now() };
        }
        job.results[channel] = result;
        state.attempts[bgRpAttemptKey(state.date, job.shopKey, job.slot, channel)] = {
            status: 'skipped_fetch_error', error: message, at: Date.now(), runId: state.activeRun?.id || ''
        };
    }
    job.status = 'completed';
    job.completedAt = Date.now();
    if (state.activeRun) state.activeRun.heartbeatAt = Date.now();
    await bgRpSaveSchedulerState(state);
    await bgLog(job.shopKey, 'fetch', 'error', `❌ ${job.shopName}: ${message}`);
    // Replace the per-channel "Đang tải dữ liệu" marker with a terminal state.
    for (const channel of job.channels || []) {
        await bgRpLog(job.shopKey, channel === 'telegram' ? 'tg' : channel, 'error', `❌ Lỗi tải dữ liệu: ${message}`);
    }
}

async function bgRpProcessReportChannel(state, job, channel, cfg, shop, data, deadlineAt) {
    if (bgRpStopRequested) return { stopped: true };
    const attemptKey = bgRpAttemptKey(state.date, job.shopKey, job.slot, channel);
    let channelResult = job.results[channel] || { status: 'pending', targets: {}, startedAt: Date.now() };
    job.results[channel] = channelResult;
    if (bgRpIsFinalStatus(channelResult.status)) {
        if (!bgRpIsFinalStatus(state.attempts[attemptKey]?.status)) {
            state.attempts[attemptKey] = { status: channelResult.status, error: channelResult.error || '', at: Date.now(), runId: state.activeRun?.id || '' };
            await bgRpSaveSchedulerState(state);
        }
        return { done: true };
    }

    const targets = [];
    if (channel === 'zalo') {
        const message = bgAppendSenderSignature(bgBuildReportMessage(data, cfg, shop.shopRealName || shop.name), await bgGetSenderName());
        const server = bgNormalizeZaloServer(cfg.zaloServer);
        if (cfg.zaloGroupOn !== false && cfg.groupId) {
            targets.push({ key: 'group', label: 'Zalo nhóm', timeoutMs: 15000, send: () => bgRpSendZaloTargetOnce(server, { groupId: cfg.groupId }, message) });
        }
        if (cfg.zaloUserOn !== false && cfg.zaloUserId) {
            targets.push({ key: 'user', label: 'Zalo cá nhân', timeoutMs: 15000, send: () => bgRpSendZaloTargetOnce(server, { userId: cfg.zaloUserId }, message) });
        }
    } else if (channel === 'sheet') {
        targets.push({
            key: 'main',
            label: 'Sheet đơn',
            timeoutMs: 25000,
            send: async () => bgRpNormalizeStructuredResult(await bgRpAutoSheet(job.shopKey, shop, cfg, data, { structured: true, timeoutMs: 25000 }), 'Gửi Sheet đơn thất bại')
        });
    } else if (channel === 'summarySheet') {
        targets.push({
            key: 'main',
            label: 'Tổng Sheet',
            timeoutMs: 25000,
            send: async () => bgRpNormalizeStructuredResult(await bgRpAutoSummarySheet(job.shopKey, shop, cfg, data, { structured: true, timeoutMs: 25000 }), 'Gửi Tổng Sheet thất bại')
        });
    } else if (channel === 'telegram') {
        const token = cfg.tgToken || DEFAULT_TG_TOKEN;
        const message = bgAppendSenderSignature(bgBuildReportMessage(data, cfg, shop.shopRealName || shop.name), await bgGetSenderName());
        if (cfg.tgOn1 !== false && (cfg.tgChatId || DEFAULT_TG_CHAT_ID)) {
            targets.push({
                key: 'id1',
                label: 'Telegram ID 1',
                timeoutMs: 15000,
                send: () => bgRpSendTelegramTargetOnce(token, { chatId: cfg.tgChatId || DEFAULT_TG_CHAT_ID, threadId: (cfg.tgThreadId || '').trim() }, message, 'HTML')
            });
        }
        if (cfg.tgOn2 !== false && cfg.tgChatId2) {
            targets.push({ key: 'id2', label: 'Telegram ID 2', timeoutMs: 15000, send: () => bgRpSendTelegramTargetOnce(token, { chatId: cfg.tgChatId2 }, message, 'HTML') });
        }
    }

    if (!targets.length) {
        channelResult.targets.config = { label: 'Cấu hình', status: 'failed', error: `Thiếu hoặc tắt toàn bộ đích ${channel}`, completedAt: Date.now() };
    } else {
        for (const target of targets) {
            const attempted = await bgRpAttemptTarget(state, channelResult, target.key, target.label, target.send, { deadlineAt, timeoutMs: target.timeoutMs });
            if (attempted.stopped) return { stopped: true };
            if (attempted.budget) return { budget: true };
            if (attempted.paused) {
                await bgRpPauseActiveRun(state, attempted.precondition);
                return { paused: true };
            }
        }
    }

    channelResult.status = bgRpChannelResultStatus(channelResult);
    channelResult.completedAt = Date.now();
    const errors = Object.values(channelResult.targets || {}).filter(target => target.status !== 'success').map(target => `${target.label}: ${target.error || target.status}`);
    channelResult.error = errors.join(' | ');
    state.attempts[attemptKey] = { status: channelResult.status, error: channelResult.error, at: Date.now(), runId: state.activeRun?.id || '' };
    if (channelResult.status === 'success') await bgRpMarkLegacyChannelSuccess(job.shopKey, channel, job.slot, state.date);
    await bgRpSaveSchedulerState(state);

    const logType = channel === 'telegram' ? 'tg' : channel;
    const logStatus = channelResult.status === 'success' ? 'success' : (channelResult.status === 'partial' ? 'warn' : 'error');
    await bgRpLog(job.shopKey, logType, logStatus, channelResult.status === 'success' ? `✅ ${channel} hoàn tất` : `⚠️ ${channel}: ${channelResult.error || channelResult.status}`);
    return { done: true };
}

function bgRpUniqueTexts(values = []) {
    return Array.from(new Set(values.map(value => String(value || '').trim()).filter(Boolean)));
}

function bgRpReportJobReasons(job = {}) {
    const reasons = [];
    if (job.fetch?.status !== 'success') reasons.push(`Data: ${job.fetch?.error || job.fetch?.status || 'Lỗi tải dữ liệu'}`);
    (job.channels || []).forEach(channel => {
        const result = job.results?.[channel] || {};
        if (result.status === 'success') return;
        const targetErrors = Object.values(result.targets || {})
            .filter(target => target.status !== 'success')
            .map(target => `${target.label || channel}: ${target.error || target.status || 'Lỗi'}`);
        reasons.push(...(targetErrors.length ? targetErrors : [`${channel}: ${result.error || result.status || 'Chưa hoàn tất'}`]));
    });
    return bgRpUniqueTexts(reasons);
}

function bgRpBuildReportSummary(run) {
    const shopMap = new Map();
    const summary = {
        runId: run.id,
        type: 'report',
        taskName: 'Auto Report',
        date: run.date,
        startedAt: run.startedAt || run.createdAt,
        completedAt: Date.now(),
        totalShops: new Set((run.jobs || []).map(job => job.shopKey)).size,
        totalJobs: (run.jobs || []).length,
        channelSuccess: 0,
        channelFailed: 0,
        channelPartial: 0,
        scheduledSlots: bgRpUniqueTexts((run.jobs || []).map(job => job.slot)).sort((a, b) => bgRpSlotSeconds(a) - bgRpSlotSeconds(b)),
        successfulShops: [],
        failedShops: [],
        shopResults: [],
        errors: []
    };
    (run.jobs || []).forEach(job => {
        const reasons = bgRpReportJobReasons(job);
        const entry = shopMap.get(job.shopKey) || { shopKey: job.shopKey, name: job.shopName, slots: [], channels: [], reasons: [] };
        entry.slots.push(job.slot);
        entry.channels.push(...(job.channels || []));
        entry.reasons.push(...reasons);
        shopMap.set(job.shopKey, entry);
        if (job.fetch?.status !== 'success') {
            summary.errors.push({ shop: job.shopName, channel: 'Data', target: 'Fetch', error: job.fetch?.error || job.fetch?.status || 'Lỗi tải dữ liệu' });
        }
        (job.channels || []).forEach(channel => {
            const result = job.results?.[channel] || {};
            if (result.status === 'success') summary.channelSuccess++;
            else if (result.status === 'partial') summary.channelPartial++;
            else summary.channelFailed++;
            Object.values(result.targets || {}).forEach(target => {
                if (target.status !== 'success') summary.errors.push({ shop: job.shopName, channel, target: target.label || '', error: target.error || target.status || 'Lỗi' });
            });
        });
    });
    summary.shopResults = Array.from(shopMap.values()).map(entry => ({
        ...entry,
        slots: bgRpUniqueTexts(entry.slots),
        channels: bgRpUniqueTexts(entry.channels),
        reasons: bgRpUniqueTexts(entry.reasons),
        ok: entry.reasons.length === 0
    }));
    summary.successfulShops = summary.shopResults.filter(item => item.ok).map(item => item.name);
    summary.failedShops = summary.shopResults.filter(item => !item.ok).map(item => ({ name: item.name, reasons: item.reasons }));
    const scheduledTimes = (run.jobs || []).map(job => Number(job.scheduledAt) || 0).filter(Boolean);
    summary.scheduleLagMs = scheduledTimes.length ? Math.max(0, summary.startedAt - Math.min(...scheduledTimes)) : 0;
    summary.durationMs = Math.max(0, summary.completedAt - summary.startedAt);
    summary.errors = summary.errors.slice(0, 100);
    summary.ok = summary.failedShops.length === 0 && summary.channelFailed === 0 && summary.channelPartial === 0;
    return summary;
}

function bgRpBuildRecapSummary(run, finalStatus, errors = []) {
    const failuresByShop = new Map();
    (run.failedDetails || []).forEach(item => {
        const key = item.shopKey || item.name;
        const entry = failuresByShop.get(key) || { name: item.name || key, reasons: [] };
        entry.reasons.push(item.error || 'Thiếu dữ liệu');
        failuresByShop.set(key, entry);
    });
    const deliveryReasons = errors
        .filter(item => item.channel !== 'Data')
        .map(item => `${item.channel}${item.target ? `/${item.target}` : ''}: ${item.error || 'Lỗi gửi'}`);
    const shopResults = (run.jobs || []).map(job => {
        const failure = failuresByShop.get(job.shopKey) || failuresByShop.get(job.shopName);
        const reasons = bgRpUniqueTexts([
            ...(failure?.reasons || []),
            ...(job.fetch?.status === 'success' ? [] : [job.fetch?.error || job.fetch?.status || 'Lỗi tải dữ liệu']),
            ...deliveryReasons
        ]);
        return { shopKey: job.shopKey, name: job.shopName, slots: [run.slot], channels: ['telegram', 'zalo'], reasons, ok: reasons.length === 0 };
    });
    const completedAt = Date.now();
    return {
        runId: run.id,
        type: 'recap',
        taskName: 'Quick Recap',
        date: run.date,
        startedAt: run.startedAt || run.createdAt,
        completedAt,
        durationMs: Math.max(0, completedAt - (run.startedAt || run.createdAt)),
        scheduleLagMs: run.scheduledAt ? Math.max(0, (run.startedAt || run.createdAt) - run.scheduledAt) : 0,
        scheduledSlots: [run.slot],
        totalShops: (run.jobs || []).length,
        totalJobs: (run.jobs || []).length,
        sentShops: (run.rows || []).length,
        successfulShops: shopResults.filter(item => item.ok).map(item => item.name),
        failedShops: shopResults.filter(item => !item.ok).map(item => ({ name: item.name, reasons: item.reasons })),
        shopResults,
        delivery: run.delivery || {},
        errors: errors.slice(0, 100),
        ok: finalStatus === 'success'
    };
}

async function bgRpSendOpsLog(summary) {
    const store = await chrome.storage.local.get('stonk_rp_config');
    const cfg = store.stonk_rp_config || {};
    // Ops summaries are UI-only. Clear the legacy opt-in so an extension update
    // cannot keep sending task errors from previously persisted configuration.
    if (cfg.__ops_log_telegram__ !== false) {
        await chrome.storage.local.set({
            stonk_rp_config: { ...cfg, __ops_log_telegram__: false }
        });
    }
    await bgLog('system', 'ops', summary?.ok ? 'success' : 'warn', `OPS log lưu UI: ${summary?.taskName || summary?.type || 'task'} · OK ${summary?.successfulShops?.length || 0}/${summary?.totalShops || 0}`);
    return { ok: true, skipped: true, uiOnly: true };
}

async function bgRpFinalizeReportRun(state) {
    const run = state.activeRun;
    const summary = bgRpBuildReportSummary(run);
    summary.opsLog = { pending: true };
    state.lastReportSummary = summary;
    state.activeRun = null;
    state.pause = null;
    await chrome.storage.local.set({ [BG_RP_LAST_RUN]: summary, [BG_RP_SCHEDULER_STATE]: { ...state, updatedAt: Date.now() } });
    summary.opsLog = await bgRpSendOpsLog(summary).catch(error => ({ ok: false, error: error?.message || String(error) }));
    state.lastReportSummary = summary;
    await chrome.storage.local.set({ [BG_RP_LAST_RUN]: summary, [BG_RP_SCHEDULER_STATE]: { ...state, updatedAt: Date.now() } });
    await bgLog('system', 'scheduler', summary.ok ? 'success' : 'warn', `✅ Report xong: ${summary.totalShops} shop | OK ${summary.channelSuccess} | Lỗi ${summary.channelFailed + summary.channelPartial}`);
    return summary;
}

async function bgRpProcessReportRun(state, store, deadlineAt) {
    const run = state.activeRun;
    if (!run || run.type !== 'report') return { completed: true };
    run.status = 'running';
    run.startedAt = run.startedAt || Date.now();
    run.heartbeatAt = Date.now();
    state.pause = null;
    await bgRpSaveSchedulerState(state);

    const rpConfig = store.stonk_rp_config || {};
    const { shops } = bgGetManagedShopsFromStore(store);
    while (run.cursor < run.jobs.length) {
        if (bgRpStopRequested) return { completed: false, stopped: true };
        if (Date.now() >= deadlineAt) {
            run.status = 'queued';
            run.heartbeatAt = Date.now();
            await bgRpSaveSchedulerState(state);
            bgScheduleReportContinuation(30000);
            return { completed: false, budget: true };
        }
        const precondition = await bgRpGetSchedulerPrecondition();
        if (!precondition.ready) {
            await bgRpPauseActiveRun(state, precondition);
            return { completed: false, paused: true };
        }

        const job = run.jobs[run.cursor];
        if (job.status === 'completed') {
            run.cursor++;
            continue;
        }
        const shop = shops[job.shopKey];
        if (!shop) {
            await bgRpFinalizeFetchFailure(state, job, 'Shop không còn trong danh sách');
            run.cursor++;
            await bgRpSaveSchedulerState(state);
            continue;
        }
        const cfg = bgResolveReportConfig(rpConfig, job.shopKey, shop);
        cfg.scheduledReportNote = bgScheduledReportNote(store[STORAGE_ALERT_CONFIG] || {}, bgRpVnNow());
        job.status = 'running';
        job.startedAt = job.startedAt || Date.now();
        run.heartbeatAt = Date.now();

        let data = null;
        if (job.fetch?.status === 'success') {
            const cached = await chrome.storage.local.get(`stonk_rp_data_${job.shopKey}`);
            data = cached[`stonk_rp_data_${job.shopKey}`] || null;
            if (!data || data.status !== 'ok') {
                await bgRpFinalizeFetchFailure(state, job, 'Snapshot đã tải không còn trong cache; không tự load lại');
                run.cursor++;
                await bgRpSaveSchedulerState(state);
                continue;
            }
        } else if (job.fetch?.status === 'interrupted' || job.fetch?.status === 'failed') {
            await bgRpFinalizeFetchFailure(state, job, job.fetch.error || 'Lượt tải dữ liệu đã thất bại');
            run.cursor++;
            await bgRpSaveSchedulerState(state);
            continue;
        } else {
            const availableFetchMs = bgRemainingMs(deadlineAt) - 30000;
            if (availableFetchMs < 20000) {
                run.status = 'queued';
                run.heartbeatAt = Date.now();
                await bgRpSaveSchedulerState(state);
                bgScheduleReportContinuation(30000);
                return { completed: false, budget: true };
            }
            job.fetch = { status: 'loading', startedAt: Date.now(), error: '' };
            await bgRpSaveSchedulerState(state);
            const fetchTimeoutMs = Math.min(bgGetFetchBudgetMs((Number(rpConfig.__fetchTimeout__) || 60) * 1000), availableFetchMs);
            data = await executeCompleteShopFetch(shop, fetchTimeoutMs, false, { needDailyAds: job.channels.includes('sheet') || job.channels.includes('summarySheet'), needCampaigns: false });
            if (bgRpStopRequested) return { completed: false, stopped: true };
            if (!data || data.status !== 'ok') {
                await bgRpFinalizeFetchFailure(state, job, data?.error || 'Lỗi tải dữ liệu từ TikTok');
                run.cursor++;
                await bgRpSaveSchedulerState(state);
                continue;
            }
            data = await bgMergeExtraAdsAccounts(shop, data, fetchTimeoutMs, deadlineAt);
            if (bgRpStopRequested) return { completed: false, stopped: true };
            data.fetchedAt = Date.now();
            data._mainAadvid = shop.aadvid || data.aadvid || '';
            await chrome.storage.local.set({ [`stonk_rp_data_${job.shopKey}`]: data });
            job.fetch = { status: 'success', startedAt: job.fetch.startedAt, completedAt: Date.now() };
            run.heartbeatAt = Date.now();
            await bgRpSaveSchedulerState(state);
        }

        for (const channel of BG_RP_CHANNEL_ORDER) {
            if (!job.channels.includes(channel)) continue;
            const processed = await bgRpProcessReportChannel(state, job, channel, cfg, shop, data, deadlineAt);
            if (processed.stopped) return { completed: false, stopped: true };
            if (processed.paused) return { completed: false, paused: true };
            if (processed.budget || Date.now() >= deadlineAt) {
                run.status = 'queued';
                run.heartbeatAt = Date.now();
                await bgRpSaveSchedulerState(state);
                bgScheduleReportContinuation(30000);
                return { completed: false, budget: true };
            }
        }

        job.status = 'completed';
        job.completedAt = Date.now();
        run.cursor++;
        run.heartbeatAt = Date.now();
        await bgRpSaveSchedulerState(state);
        const delay = Number(rpConfig.__delay__ || 8);
        if (run.cursor < run.jobs.length && delay > 0) {
            const delayMs = delay * 1000;
            if (bgRemainingMs(deadlineAt) < (delayMs + 1000)) {
                run.status = 'queued';
                run.heartbeatAt = Date.now();
                await bgRpSaveSchedulerState(state);
                bgScheduleReportContinuation(30000);
                return { completed: false, budget: true };
            }
            await new Promise(resolve => setTimeout(resolve, delayMs));
        }
    }

    await bgRpFinalizeReportRun(state);
    return { completed: true };
}

function bgRpRecapRowFromSnapshot(shopName, snap) {
    return {
        name: shopName,
        revenue: snap.totalGmv || 0,
        orders: snap.totalOrders || 0,
        cost: snap.totalCost || 0,
        remaining: snap.remaining || 0,
        remainingKnown: !!snap.remainingKnown,
        balance: snap.balance || 0,
        credit: snap.credit || 0,
        threshold: snap.threshold || 0,
        thresholdSpent: snap.thresholdSpent || 0,
        billingType: snap.billingType || 0,
        accountErrors: Array.isArray(snap.accountErrors) ? snap.accountErrors : [],
        stats: bgGetPerfStats(snap.campaigns || [])
    };
}

async function bgRpFinalizeRecapRun(state, run, recapConfig, built = null) {
    const tgStatus = bgRpChannelResultStatus(run.delivery?.telegram || { status: 'failed', targets: {} });
    const zaloStatus = bgRpChannelResultStatus(run.delivery?.zalo || { status: 'failed', targets: {} });
    const deliveryHolders = [run.delivery?.telegram, run.delivery?.zalo].filter(Boolean);
    const targetResults = deliveryHolders.flatMap(holder => Object.values(holder.targets || {}));
    const anySuccess = targetResults.some(target => target.status === 'success');
    const allSuccess = targetResults.length > 0 && targetResults.every(target => target.status === 'success');
    const errors = [
        ...(run.failedDetails || []).map(item => ({ shop: item.name, channel: 'Data', target: '', error: item.error })),
        ...Object.entries(run.delivery || {}).flatMap(([channel, holder]) => Object.values(holder.targets || {}).filter(target => target.status !== 'success').map(target => ({ shop: 'RECAP', channel, target: target.label || '', error: target.error || target.status })))
    ].slice(0, 100);
    const finalStatus = allSuccess && !(run.failedDetails || []).length ? 'success' : (anySuccess ? 'partial' : 'failed');
    const summary = bgRpBuildRecapSummary(run, finalStatus, errors);
    summary.opsLog = { pending: true };
    state.attempts[bgRpRecapAttemptKey(state.date, run.slot)] = { status: finalStatus, error: errors.map(item => item.error).filter(Boolean).join(' | ').slice(0, 1000), at: Date.now(), runId: run.id };
    if (allSuccess) {
        const sentStore = await chrome.storage.local.get('stonk_rp_sent');
        const sent = sentStore.stonk_rp_sent || {};
        sent[`__quick_recap_${run.slot}`] = state.date;
        await chrome.storage.local.set({ stonk_rp_sent: sent });
    }

    await bgSaveQuickRecapState({
        date: state.date,
        slot: run.slot,
        ok: finalStatus === 'success',
        sentShops: (run.rows || []).length,
        totalShops: (run.jobs || []).length,
        failedDetails: run.failedDetails || [],
        error: errors.length ? `${errors.length} lỗi trong lượt recap` : '',
        telegram: tgStatus === 'success',
        zalo: zaloStatus === 'success',
        telegramError: run.delivery?.telegram?.error || '',
        zaloError: run.delivery?.zalo?.error || '',
        recapMessages: built?.recapMessages?.length || 0,
        adsMessages: built?.adsMessages?.length || 0,
        errorMessages: built?.errorMessages?.length || 0,
        channelResults: { telegram: run.delivery?.telegram || null, zalo: run.delivery?.zalo || null },
        errors
    });
    state.lastReportSummary = summary;
    state.activeRun = null;
    state.pause = null;
    await chrome.storage.local.set({ [BG_RP_LAST_RUN]: summary, [BG_RP_SCHEDULER_STATE]: { ...state, updatedAt: Date.now() } });
    summary.opsLog = await bgRpSendOpsLog(summary).catch(error => ({ ok: false, error: error?.message || String(error) }));
    state.lastReportSummary = summary;
    await chrome.storage.local.set({ [BG_RP_LAST_RUN]: summary, [BG_RP_SCHEDULER_STATE]: { ...state, updatedAt: Date.now() } });
    await bgLog('system', 'recap', finalStatus === 'success' ? 'success' : 'warn', `✅ Recap ${run.slot}: ${(run.rows || []).length}/${(run.jobs || []).length} shop | ${finalStatus}`);
    return { ok: finalStatus === 'success', partial: finalStatus === 'partial', errors };
}

async function bgRpProcessRecapRun(state, store, deadlineAt) {
    const run = state.activeRun;
    if (!run || run.type !== 'recap') return { completed: true };
    run.status = 'running';
    run.startedAt = run.startedAt || Date.now();
    run.heartbeatAt = Date.now();
    state.pause = null;
    await bgRpSaveSchedulerState(state);
    const { shops } = bgGetManagedShopsFromStore(store);
    const rpConfig = store.stonk_rp_config || {};
    const recapConfig = bgRpResolveRecapConfig(store, rpConfig);

    while (run.phase === 'fetch' && run.cursor < run.jobs.length) {
        if (bgRpStopRequested) return { completed: false, stopped: true };
        if (Date.now() >= deadlineAt) {
            run.status = 'queued';
            run.heartbeatAt = Date.now();
            await bgRpSaveSchedulerState(state);
            bgScheduleReportContinuation(30000);
            return { completed: false, budget: true };
        }
        const precondition = await bgRpGetSchedulerPrecondition();
        if (!precondition.ready) {
            await bgRpPauseActiveRun(state, precondition);
            return { completed: false, paused: true };
        }
        const job = run.jobs[run.cursor];
        const shop = shops[job.shopKey];
        if (!shop) {
            job.fetch = { status: 'failed', error: 'Shop không còn trong danh sách', completedAt: Date.now() };
            job.status = 'completed';
            run.failedDetails.push({ name: job.shopName, error: job.fetch.error });
            run.cursor++;
            await bgRpSaveSchedulerState(state);
            continue;
        }
        if (job.fetch?.status === 'interrupted' || job.fetch?.status === 'failed') {
            if (!run.failedDetails.some(item => item.shopKey === job.shopKey)) run.failedDetails.push({ shopKey: job.shopKey, name: job.shopName, error: job.fetch.error || 'Lượt recap bị gián đoạn' });
            job.status = 'completed';
            run.cursor++;
            await bgRpSaveSchedulerState(state);
            continue;
        }
        if (bgRemainingMs(deadlineAt) < 20000) {
            run.status = 'queued';
            run.heartbeatAt = Date.now();
            await bgRpSaveSchedulerState(state);
            bgScheduleReportContinuation(30000);
            return { completed: false, budget: true };
        }
        job.status = 'running';
        job.fetch = { status: 'loading', startedAt: Date.now(), error: '' };
        run.heartbeatAt = Date.now();
        await bgRpSaveSchedulerState(state);
        const snap = await bgFetchQuickRecapSnapshot(shop, deadlineAt);
        if (bgRpStopRequested) return { completed: false, stopped: true };
        if (snap?.status === 'ok') {
            const row = bgRpRecapRowFromSnapshot(job.shopName, snap);
            run.rows = (run.rows || []).filter(item => item.shopKey !== job.shopKey);
            run.rows.push({ ...row, shopKey: job.shopKey });
            (snap.accountErrors || []).forEach(item => {
                run.failedDetails.push({
                    shopKey: job.shopKey,
                    name: `${job.shopName}${item.label || item.aadvid ? ` / ${item.label || item.aadvid}` : ''}`,
                    error: item.error || 'Lỗi tải tài khoản Ads'
                });
            });
            job.fetch = { status: 'success', completedAt: Date.now() };
        } else {
            const error = snap?.error || 'Không lấy được snapshot Dashboard';
            job.fetch = { status: 'failed', error, completedAt: Date.now() };
            run.failedDetails.push({ shopKey: job.shopKey, name: job.shopName, error });
            await bgLog(job.shopKey, 'recap', 'warn', `⚠️ ${job.shopName}: ${error}`);
        }
        job.status = 'completed';
        run.cursor++;
        run.heartbeatAt = Date.now();
        await bgRpSaveSchedulerState(state);
        if (run.cursor < run.jobs.length) await new Promise(resolve => setTimeout(resolve, 500));
    }

    if (run.phase === 'fetch') {
        if (bgRpStopRequested) return { completed: false, stopped: true };
        run.phase = 'delivery';
        run.status = 'running';
        await bgRpSaveSchedulerState(state);
    }

    if (!(run.rows || []).length) {
        run.delivery = run.delivery || {};
        return { completed: true, result: await bgRpFinalizeRecapRun(state, run, recapConfig, null) };
    }

    const rows = (run.rows || []).map(({ shopKey, ...row }) => row).sort((a, b) => (b.revenue || 0) - (a.revenue || 0));
    const built = bgBuildQuickRecapMessages(rows, run.failedDetails || [], (run.jobs || []).length);
    const messages = bgAppendSenderSignatureToLastMessage(built.messages, await bgGetSenderName());
    run.delivery = run.delivery || {};

    const deliveryPlans = [];
    if (recapConfig.tgMode !== 'off') {
        const holder = run.delivery.telegram || { status: 'pending', targets: {} };
        run.delivery.telegram = holder;
        const chatIds = [recapConfig.tgChatId, recapConfig.tgChatId2].filter(Boolean);
        chatIds.forEach((chatId, chatIndex) => messages.forEach((message, messageIndex) => {
            deliveryPlans.push({
                channel: 'telegram', holder,
                key: `chat${chatIndex + 1}_msg${messageIndex + 1}`,
                label: `Telegram ${chatIndex + 1} tin ${messageIndex + 1}`,
                timeoutMs: 15000,
                send: () => bgRpSendTelegramTargetOnce(recapConfig.tgToken, { chatId }, message, ''),
                delayAfter: String(chatId).startsWith('-') ? 3100 : 1100
            });
        }));
        if (!chatIds.length || !recapConfig.tgToken) holder.targets.config = { label: 'Cấu hình Telegram', status: 'failed', error: 'Thiếu Telegram recap', completedAt: Date.now() };
    }
    if (recapConfig.zaloMode !== 'off') {
        const holder = run.delivery.zalo || { status: 'pending', targets: {} };
        run.delivery.zalo = holder;
        const zaloTargets = [
            recapConfig.zaloUser ? { key: 'user', label: 'Zalo cá nhân', target: { userId: recapConfig.zaloUser } } : null,
            recapConfig.zaloGroup ? { key: 'group', label: 'Zalo nhóm', target: { groupId: recapConfig.zaloGroup } } : null
        ].filter(Boolean);
        zaloTargets.forEach(target => messages.forEach((message, messageIndex) => {
            deliveryPlans.push({
                channel: 'zalo', holder,
                key: `${target.key}_msg${messageIndex + 1}`,
                label: `${target.label} tin ${messageIndex + 1}`,
                timeoutMs: 15000,
                send: () => bgRpSendZaloTargetOnce(recapConfig.zaloServer, target.target, message),
                delayAfter: 350
            });
        }));
        if (!zaloTargets.length) holder.targets.config = { label: 'Cấu hình Zalo', status: 'failed', error: 'Thiếu Zalo recap', completedAt: Date.now() };
    }

    if (!deliveryPlans.length && !Object.keys(run.delivery).length) {
        run.delivery.config = { status: 'failed', targets: { config: { label: 'Cấu hình', status: 'failed', error: 'Chưa bật kênh recap', completedAt: Date.now() } } };
    }

    for (let i = 0; i < deliveryPlans.length; i++) {
        if (bgRpStopRequested) return { completed: false, stopped: true };
        if (Date.now() >= deadlineAt) {
            run.status = 'queued';
            run.heartbeatAt = Date.now();
            await bgRpSaveSchedulerState(state);
            bgScheduleReportContinuation(30000);
            return { completed: false, budget: true };
        }
        const plan = deliveryPlans[i];
        const attempted = await bgRpAttemptTarget(state, plan.holder, plan.key, plan.label, plan.send, { deadlineAt, timeoutMs: plan.timeoutMs });
        if (attempted.stopped) return { completed: false, stopped: true };
        if (attempted.budget) {
            run.status = 'queued';
            run.heartbeatAt = Date.now();
            await bgRpSaveSchedulerState(state);
            bgScheduleReportContinuation(30000);
            return { completed: false, budget: true };
        }
        if (attempted.paused) {
            await bgRpPauseActiveRun(state, attempted.precondition);
            return { completed: false, paused: true };
        }
        const next = deliveryPlans[i + 1];
        if (next && next.channel === plan.channel && plan.delayAfter > 0) {
            if (bgRemainingMs(deadlineAt) < (plan.delayAfter + 1000)) {
                run.status = 'queued';
                run.heartbeatAt = Date.now();
                await bgRpSaveSchedulerState(state);
                bgScheduleReportContinuation(30000);
                return { completed: false, budget: true };
            }
            await new Promise(resolve => setTimeout(resolve, plan.delayAfter));
        }
    }
    Object.values(run.delivery).forEach(holder => {
        holder.status = bgRpChannelResultStatus(holder);
        holder.error = Object.values(holder.targets || {}).filter(target => target.status !== 'success').map(target => `${target.label}: ${target.error || target.status}`).join(' | ');
        holder.completedAt = Date.now();
    });
    await bgRpSaveSchedulerState(state);
    return { completed: true, result: await bgRpFinalizeRecapRun(state, run, recapConfig, built) };
}

async function bgRpCheckScheduler() {
    await bgEnsureReportAlarm();
    if (bgRpSchedulerActive) return;
    bgRpStopRequested = false;
    const lockStore = await chrome.storage.local.get('stonk_rp_lock');
    const lock = lockStore.stonk_rp_lock;
    // Nếu biến in-memory đang false nhưng storage vẫn còn lock, worker cũ đã bị dừng.
    // Khôi phục mọi fetch/target đang chạy thành interrupted ngay, tuyệt đối không gửi lại.
    const recoverInFlight = !!lock?.running;

    bgRpSchedulerActive = true;
    await chrome.storage.local.set({ stonk_rp_lock: { running: true, startedAt: Date.now(), mode: 'scheduler_v2' } });
    const deadlineAt = Date.now() + BG_RP_EVENT_BUDGET_MS;
    let state = null;
    try {
        state = await bgRpLoadSchedulerState({ recoverInFlight });
        const precondition = await bgRpGetSchedulerPrecondition();
        if (!precondition.ready) {
            const changed = state.pause?.reason !== precondition.reason || state.pause?.detail !== precondition.detail;
            await bgRpPauseActiveRun(state, precondition);
            if (changed) await bgLog('system', 'scheduler', 'warn', `⏸ Scheduler tạm dừng: ${precondition.detail}`);
            return;
        }
        state.pause = null;
        if (state.activeRun?.status === 'paused') state.activeRun.status = 'queued';
        await bgRpSaveSchedulerState(state);

        for (let cycle = 0; cycle < 3 && Date.now() < deadlineAt; cycle++) {
            const store = await chrome.storage.local.get([
                'stonk_rp_config', 'stonk_rp_sent', 'stonk_rp_shops', 'stonk_rp_shop_order',
                'stonk_multi_shops', 'stonk_shop_order', STORAGE_ALERT_CONFIG
            ]);
            const rpConfig = store.stonk_rp_config || {};
            const sentMap = store.stonk_rp_sent || {};
            const { shops, keys } = bgGetManagedShopsFromStore(store);
            const vnNow = bgRpVnNow();

            if (!state.activeRun) {
                if (!keys.length) {
                    await bgLog('system', 'scheduler', 'warn', '⚠️ Không tìm thấy danh sách Shop để kiểm tra.');
                    break;
                }
                const reportJobs = bgRpCollectDueReportJobs(state, rpConfig, sentMap, shops, keys, vnNow);
                if (reportJobs.length) {
                    state.activeRun = bgRpBuildReportRun(state, reportJobs);
                    await bgRpSaveSchedulerState(state);
                    await bgLog('system', 'scheduler', 'idle', `🚀 Tạo hàng đợi report: ${reportJobs.length} job / ${new Set(reportJobs.map(job => job.shopKey)).size} shop`);
                } else {
                    const recapConfig = bgRpResolveRecapConfig(store, rpConfig);
                    const recapSlot = bgRpFindDueRecapSlot(state, recapConfig, sentMap, vnNow);
                    if (recapSlot) {
                        state.activeRun = bgRpBuildRecapRun(state, recapSlot, shops, keys);
                        await bgRpSaveSchedulerState(state);
                        await bgLog('system', 'recap', 'idle', `⚡ Tạo hàng đợi recap ${recapSlot}: ${keys.length} shop`);
                    } else {
                        await bgRpSaveSchedulerState(state);
                        break;
                    }
                }
            }

            if (state.activeRun?.type === 'report') await bgRpProcessReportRun(state, store, deadlineAt);
            else if (state.activeRun?.type === 'recap') await bgRpProcessRecapRun(state, store, deadlineAt);

            if (bgRpStopRequested) break;

            if (state.activeRun) {
                bgScheduleReportContinuation(30000);
                break;
            }
            state = await bgRpLoadSchedulerState();
        }
    } catch (error) {
        console.error('[Stonk BG] Scheduler V2 Error:', error);
        try {
            state = state || await bgRpLoadSchedulerState();
            if (state?.activeRun) {
                bgRpRecoverInterruptedState(state, true);
                state.activeRun.lastError = error?.message || String(error);
                state.activeRun.heartbeatAt = Date.now();
                await bgRpSaveSchedulerState(state);
            }
        } catch (persistError) {
            console.error('[Stonk BG] Scheduler recovery failed:', persistError);
        }
        await bgLog('system', 'scheduler', 'error', `🔴 Scheduler V2: ${error?.message || String(error)}`);
        bgScheduleReportContinuation(1000);
    } finally {
        await chrome.storage.local.remove('stonk_rp_lock').catch(() => {});
        bgRpSchedulerActive = false;
        bgRpStopRequested = false;
    }
}

// Ghi log vào storage
async function bgRpLog(aadvid, channel, status, msg) {
    // Gọi sang hàm log mới để tập trung dữ liệu
    await bgLog(aadvid, channel, status, msg);

    // Vẫn giữ lại bảng log cũ cho UI hiện tại (card report.js)
    try {
        const store = await chrome.storage.local.get('stonk_rp_logs');
        const logs = store.stonk_rp_logs || {};
        if (!logs[aadvid]) logs[aadvid] = {};
        const vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
        const ts = `${String(vnNow.getHours()).padStart(2, '0')}:${String(vnNow.getMinutes()).padStart(2, '0')}`;
        logs[aadvid][channel] = { ts, status, msg };
        await chrome.storage.local.set({ stonk_rp_logs: logs });
    } catch (e) { }
}

/**
 * Ghi nhật ký chạy ngầm tập trung (Background Logs)
 * @param {string} aadvid - ID Shop hoặc 'system'
 * @param {string} type - 'scheduler'|'fetch'|'zalo'|'sheet'|'tg'|'offscreen'
 * @param {string} status - 'success'|'error'|'warn'|'idle'
 * @param {string} msg - Nội dung thông báo
 */
async function bgLog(aadvid, type, status, msg) {
    try {
        const store = await chrome.storage.local.get('stonk_bg_logs');
        let logs = store.stonk_bg_logs || [];

        const vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
        const timeStr = vnNow.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
        const dateStr = vnNow.toLocaleDateString('vi-VN');

        logs.unshift({
            ts: `${dateStr} ${timeStr}`,
            aadvid,
            type,
            status,
            msg
        });

        // Giữ tối đa 200 log gần nhất
        if (logs.length > 200) logs = logs.slice(0, 200);

        await chrome.storage.local.set({ stonk_bg_logs: logs });
    } catch (e) {
        console.error('[Stonk BG] bgLog Error:', e);
    }
}

function bgGetManagedShopsFromStore(store) {
    // Dashboard storage is the live source of truth. stonk_rp_shops is only a
    // compatibility snapshot and can be stale when shops are added/removed
    // without opening the Report tab (for example 19 live shops vs 11 cached).
    const dashboardShops = store.stonk_multi_shops || {};
    const reportShops = store.stonk_rp_shops || {};
    const useDashboard = Object.keys(dashboardShops).length > 0;
    const rawShops = useDashboard ? dashboardShops : reportShops;
    const rawOrder = useDashboard
        ? (store.stonk_shop_order || Object.keys(rawShops))
        : (store.stonk_rp_shop_order || Object.keys(rawShops));

    const shops = {};
    const keyMap = {};
    Object.keys(rawShops || {}).forEach((oldKey) => {
        const raw = rawShops[oldKey] || {};
        const base = (raw.shop && typeof raw.shop === 'object') ? raw.shop : raw;
        const normalized = {
            ...base,
            name: base.name || raw.name || base.shopRealName || raw.shopRealName || oldKey,
            shopRealName: base.shopRealName || raw.shopRealName || base.name || raw.name || oldKey,
            shopAvatar: base.shopAvatar || raw.shopAvatar || '',
            aadvid: base.aadvid || raw.aadvid || '',
            oec_seller_id: base.oec_seller_id || raw.oec_seller_id || '',
            seller_id: base.seller_id || raw.seller_id || '',
            bc_id: base.bc_id || raw.bc_id || '',
            cookies: raw.cookies || base.cookies || [],
            ads_accounts: raw.ads_accounts || base.ads_accounts || [],
            canonical_shop_id: base.canonical_shop_id || raw.canonical_shop_id || '',
            local_key: base.local_key || raw.local_key || oldKey,
            source_username: base.source_username || raw.source_username || raw.owner_username || '',
            source_shop_key: base.source_shop_key || raw.source_shop_key || '',
            cookieFingerprint: raw.cookieFingerprint || base.cookieFingerprint || '',
            cookieUpdatedAt: raw.cookieUpdatedAt || base.cookieUpdatedAt || ''
        };
        let newKey = bgReportShopKey(oldKey, normalized);
        if (shops[newKey] && keyMap[oldKey] !== newKey) {
            // Never silently overwrite a shop. This guard protects old cloud
            // payloads whose seller/account metadata is duplicated.
            newKey = String(oldKey || `${newKey}_${Object.keys(shops).length + 1}`);
        }
        shops[newKey] = normalized;
        keyMap[oldKey] = newKey;
        [normalized.local_key, normalized.canonical_shop_id, normalized.oec_seller_id, normalized.seller_id, normalized.source_shop_key, normalized.aadvid]
            .filter(Boolean)
            .forEach(alias => { keyMap[alias] = newKey; });
    });

    const shopOrder = [];
    (rawOrder || Object.keys(rawShops || {})).forEach((key) => {
        const mapped = keyMap[key] || key;
        if (shops[mapped] && !shopOrder.includes(mapped)) shopOrder.push(mapped);
    });
    Object.keys(shops).forEach((key) => {
        if (!shopOrder.includes(key)) shopOrder.push(key);
    });

    return {
        shops,
        shopOrder,
        keys: (shopOrder || Object.keys(shops)).filter(k => shops && shops[k])
    };
}

function bgReportShopKey(oldKey, shop = {}) {
    const canonical = bgCanonicalShopId(shop);
    const aadvid = bgFirstText(shop.aadvid);
    return String(
        // Storage object keys are already unique per dashboard card. Keep that
        // identity end-to-end so cache, logs and sent ledgers address the same
        // shop even when multiple records share seller/aadvid metadata.
        oldKey ||
        shop.local_key ||
        (canonical && canonical !== aadvid ? canonical : '') ||
        shop.oec_seller_id ||
        shop.seller_id ||
        aadvid ||
        ''
    ).trim();
}

function bgReportConfigAliases(shopKey, shop = {}) {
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

function bgFindReportConfig(rpConfig, shopKey, shop = {}) {
    const root = rpConfig || {};
    const aliases = bgReportConfigAliases(shopKey, shop);
    const merged = {};
    aliases.forEach((key, index) => {
        if (!Object.prototype.hasOwnProperty.call(root, key)) return;
        const cfg = root[key] || {};
        Object.keys(cfg).forEach(field => {
            const value = cfg[field];
            if (index === 0 || bgShouldUseAliasConfigValue(field, merged[field], value)) {
                merged[field] = Array.isArray(value) ? [...value] : value;
            }
        });
    });
    return merged;
}

function bgShouldUseAliasConfigValue(field, currentValue, nextValue) {
    if (nextValue === undefined || nextValue === null || nextValue === '') return false;
    if (currentValue === undefined || currentValue === null || currentValue === '') return true;
    if (field === 'tgToken' && currentValue === DEFAULT_TG_TOKEN && nextValue !== DEFAULT_TG_TOKEN) return true;
    if (field === 'tgChatId' && currentValue === DEFAULT_TG_CHAT_ID && nextValue !== DEFAULT_TG_CHAT_ID) return true;
    if (field === 'tgChatId' && currentValue === OLD_DEFAULT_TG_CHAT_ID && nextValue !== OLD_DEFAULT_TG_CHAT_ID) return true;
    if (field === 'tgChatId2' && currentValue === DEFAULT_TG_CHAT_ID_2 && nextValue !== DEFAULT_TG_CHAT_ID_2) return true;
    if (field === 'sheetsUrl' && currentValue === DEFAULT_SHEETS_URL && nextValue !== DEFAULT_SHEETS_URL) return true;
    return false;
}

function bgPickConfigValue(shopCfg, globalCfg, shopKey, globalKey, fallback) {
    const value = shopCfg ? shopCfg[shopKey] : undefined;
    if (value !== undefined && value !== null && value !== '') return value;
    const globalValue = globalCfg ? globalCfg[globalKey] : undefined;
    if (globalValue !== undefined && globalValue !== null && globalValue !== '') return globalValue;
    return fallback;
}

function bgPickConfigBool(shopCfg, globalCfg, shopKey, globalKey, fallback = false) {
    const value = shopCfg ? shopCfg[shopKey] : undefined;
    if (value !== undefined && value !== null) return !!value;
    const globalValue = globalCfg ? globalCfg[globalKey] : undefined;
    if (globalValue !== undefined && globalValue !== null) return !!globalValue;
    return fallback;
}

function bgResolveReportConfig(rpConfig, aadvid, shop = {}) {
    const root = rpConfig || {};
    const cfg = bgFindReportConfig(root, aadvid, shop);
    return {
        ...cfg,
        autoSend: bgPickConfigBool(cfg, root, 'autoSend', '__global_zalo__', false),
        autoSheets: bgPickConfigBool(cfg, root, 'autoSheets', '__global_sheet__', false),
        autoSummarySheets: bgPickConfigBool(cfg, root, 'autoSummarySheets', '__global_summary_sheet__', false),
        autoTelegram: bgPickConfigBool(cfg, root, 'autoTelegram', '__global_tg__', false),
        groupId: bgPickConfigValue(cfg, root, 'groupId', '__global_zalo_group__', ''),
        zaloUserId: bgPickConfigValue(cfg, root, 'zaloUserId', '__global_zalo_user__', ''),
        zaloServer: bgNormalizeZaloServer(bgPickConfigValue(cfg, root, 'zaloServer', '__server__', DEFAULT_ZALO_SERVER)),
        sendTime: bgPickConfigValue(cfg, root, 'sendTime', '__global_time__', DEFAULT_REPORT_SEND_TIME),
        sendExtra: bgPickConfigValue(cfg, root, 'sendExtra', '__global_send_extra__', ''),
        sendDays: bgPickConfigValue(cfg, root, 'sendDays', '__global_days__', undefined),
        sheetsUrl: bgPickConfigValue(cfg, root, 'sheetsUrl', '__global_sheets_url__', DEFAULT_SHEETS_URL),
        sheetsTime: bgPickConfigValue(cfg, root, 'sheetsTime', '__global_sheets_time__', '08:30'),
        sheetsExtra: bgPickConfigValue(cfg, root, 'sheetsExtra', '__global_sheets_extra__', ''),
        sheetsDays: bgPickConfigValue(cfg, root, 'sheetsDays', '__global_days__', undefined),
        tgToken: bgPickConfigValue(cfg, root, 'tgToken', '__global_tg_token__', DEFAULT_TG_TOKEN),
        tgChatId: bgPickConfigValue(cfg, root, 'tgChatId', '__global_tg_chatid__', DEFAULT_TG_CHAT_ID) === OLD_DEFAULT_TG_CHAT_ID ? DEFAULT_TG_CHAT_ID : bgPickConfigValue(cfg, root, 'tgChatId', '__global_tg_chatid__', DEFAULT_TG_CHAT_ID),
        tgChatId2: bgPickConfigValue(cfg, root, 'tgChatId2', '__global_tg_chatid2__', DEFAULT_TG_CHAT_ID_2),
        tgTime: bgPickConfigValue(cfg, root, 'tgTime', '__global_tg_time__', DEFAULT_REPORT_SEND_TIME),
        tgExtra: bgPickConfigValue(cfg, root, 'tgExtra', '__global_tg_extra__', ''),
        tgDays: bgPickConfigValue(cfg, root, 'tgDays', '__global_days__', undefined),
        targetRevenue: bgPickConfigValue(cfg, root, 'targetRevenue', '__global_target_revenue__', ''),
        targetAdsPct: bgPickConfigValue(cfg, root, 'targetAdsPct', '__global_target_ads_pct__', ''),
        tgOn1: cfg.tgOn1 !== undefined ? cfg.tgOn1 : root.__global_tg_on1__,
        tgOn2: cfg.tgOn2 !== undefined ? cfg.tgOn2 : root.__global_tg_on2__,
        zaloGroupOn: cfg.zaloGroupOn !== undefined ? cfg.zaloGroupOn : root.__global_zalo_group_on__,
        zaloUserOn: cfg.zaloUserOn !== undefined ? cfg.zaloUserOn : root.__global_zalo_user_on__
    };
}

function bgNormalizeTimeSlots(raw) {
    const seen = new Set();
    return String(raw || '')
        .split(',')
        .map(s => s.trim())
        .filter(s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s))
        .filter(s => {
            if (seen.has(s)) return false;
            seen.add(s);
            return true;
        });
}

function bgCompactMoney(num) {
    const n = Math.max(0, Math.round(Number(num) || 0));
    if (n >= 1e9) {
        const ty = Math.floor(n / 1e9);
        const dec = Math.floor((n % 1e9) / 1e8);
        return dec > 0 ? `${ty}ty${dec}` : `${ty}ty`;
    }
    if (n >= 1e6) {
        const tr = Math.floor(n / 1e6);
        const dec = Math.floor((n % 1e6) / 1e5);
        return dec > 0 ? `${tr}tr${dec}` : `${tr}tr`;
    }
    if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
    return String(n);
}

function bgCompactMoneyReadable(num) {
    const n = Math.max(0, Number(num) || 0);
    if (n >= 1e9) {
        const ty = Math.floor(n / 1e9);
        const dec = Math.floor((n % 1e9) / 1e8);
        return dec > 0 ? `${ty}.${dec}ty` : `${ty}ty`;
    }
    if (n >= 1e6) {
        const tr = Math.floor(n / 1e6);
        const dec = Math.floor((n % 1e6) / 1e5);
        return dec > 0 ? `${tr}.${dec}tr` : `${tr}tr`;
    }
    if (n >= 1e3) {
        const k = Math.floor(n / 1e3);
        const dec = Math.floor((n % 1e3) / 1e2);
        return dec > 0 ? `${k}.${dec}k` : `${k}k`;
    }
    return String(Math.round(n));
}

function bgReadMoney(value) {
    return Number(String(value || '').replace(/[^\d]/g, '')) || 0;
}

function bgReadPct(value) {
    const normalized = String(value || '').replace(',', '.').replace(/[^\d.]/g, '');
    const parts = normalized.split('.');
    const clean = parts.length > 1 ? `${parts[0]}.${parts.slice(1).join('')}` : normalized;
    return Number(clean) || 0;
}

function bgIsLegacyDefaultTargetConfig(cfg) {
    return bgReadMoney(cfg?.targetRevenue) === Number(LEGACY_DEFAULT_TARGET_REVENUE)
        && bgReadPct(cfg?.targetAdsPct) === Number(LEGACY_DEFAULT_TARGET_ADS_PCT);
}

function bgConfigTargetRevenue(cfg) {
    return bgIsLegacyDefaultTargetConfig(cfg) ? '' : (cfg?.targetRevenue || '');
}

function bgConfigTargetAdsPct(cfg) {
    return bgIsLegacyDefaultTargetConfig(cfg) ? '' : (cfg?.targetAdsPct || '');
}

function bgFmtPct(value, digits = 1) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return `${n.toFixed(digits).replace(/\.0$/, '')}%`;
}

function bgFormatPctAds(cost, revenue) {
    const rev = Number(revenue) || 0;
    const ads = Number(cost) || 0;
    if (rev <= 0) return ads > 0 ? '100%' : '0%';
    return `${Math.round((ads / rev) * 100)}%`;
}

function bgFormatRoi(revenue, cost) {
    const rev = Number(revenue) || 0;
    const ads = Number(cost) || 0;
    if (ads <= 0) return rev > 0 ? '∞' : '0';
    return (rev / ads).toFixed(2);
}

function bgFormatAdsRevenuePct(cost, revenue) {
    const ads = Number(cost) || 0;
    const rev = Number(revenue) || 0;
    if (rev <= 0) return ads > 0 ? '100%' : '0%';
    return `${Math.round((ads / rev) * 100)}%`;
}

function bgFormatQuickCount(num) {
    return Math.round(Number(num) || 0).toLocaleString('vi-VN');
}

function bgGetPerfStats(campaigns) {
    const stats = { total: (campaigns || []).length, near_budget: 0, low_roi: 0, good_roi: 0, strong: 0, weak: 0, testing: 0, totalBudget: 0 };
    (campaigns || []).forEach(c => {
        const spend = Number(c.cost) || 0;
        const budget = Number(c.budget) || 0;
        const roi = parseFloat(c.roi) || 0;
        const targetRoi = parseFloat(c.targetRoi) || 0;
        const orders = Number(c.orders) || 0;
        const spendPct = budget > 0 ? (spend / budget) * 100 : 0;

        stats.totalBudget += budget;
        if (spendPct >= 85 || String(c.status || '').includes('OUT_OF_BUDGET')) stats.near_budget++;
        if (targetRoi > 0 && roi < targetRoi * 0.8) stats.low_roi++;
        if (targetRoi > 0 && roi >= targetRoi) stats.good_roi++;
        if (targetRoi > 0 && roi >= targetRoi && orders >= 10 && spendPct >= 50) stats.strong++;
        if (spend >= 50000 && (orders === 0 || (targetRoi > 0 && roi < targetRoi * 0.6))) stats.weak++;
        if (spend > 0 && spend < 50000) stats.testing++;
    });
    return stats;
}

function bgShortShopName(name, maxLen = 18) {
    const s = String(name || '').trim();
    if (s.length <= maxLen) return s;
    return `${s.slice(0, Math.max(6, maxLen - 1)).trim()}…`;
}

function bgQuickRecapTs() {
    const vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    return `${String(vnNow.getDate()).padStart(2, '0')}/${String(vnNow.getMonth() + 1).padStart(2, '0')} ${String(vnNow.getHours()).padStart(2, '0')}:${String(vnNow.getMinutes()).padStart(2, '0')}`;
}

function bgQuickRecapTodayKey() {
    const vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    return vnNow.toLocaleDateString('en-CA');
}

function bgQuickRecapDisplayDate(dateKey = '') {
    const parts = String(dateKey || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return '';
    return `${String(parts[2]).padStart(2, '0')}/${String(parts[1]).padStart(2, '0')}`;
}

function bgQuickRecapStateIsToday(state, today) {
    if (!state) return false;
    if (state.date === today) return true;
    const displayDate = bgQuickRecapDisplayDate(today);
    return !!displayDate && String(state.ts || '').startsWith(`${displayDate} `);
}

function bgNormalizeQuickRecapErrorReason(error) {
    const text = String(error || '').replace(/\s+/g, ' ').trim();
    if (!text) return 'Lỗi khác';
    if (/chưa đăng nhập|ban chua dang nhap/i.test(text)) return 'Login lỗi';
    if (/cookie/i.test(text)) return 'Cookie lỗi';
    if (/seller_id|aadvid/i.test(text)) return 'Thiếu ID shop ads';
    if (/timeout|deadline/i.test(text)) return 'Timeout lấy dữ liệu';
    return 'Lỗi khác';
}

function bgBuildQuickRecapErrorSummary(failedDetails = []) {
    const groups = new Map();
    failedDetails.forEach((item) => {
        const reason = bgNormalizeQuickRecapErrorReason(item.error);
        const names = groups.get(reason) || [];
        names.push(bgShortShopName(item.name, 30));
        groups.set(reason, names);
    });
    const lines = [];
    Array.from(groups.entries()).forEach(([reason, names]) => {
        lines.push(`⚠ ${reason}: ${names.length} shop`);
        names.forEach(name => lines.push(`- ${name}`));
    });
    return lines;
}

function bgQuickRecapLowBalanceInfo(row = {}) {
    if (!row.remainingKnown) return null;
    const remaining = Number(row.remaining || 0);
    const billingType = Number(row.billingType || 0);
    const threshold = Number(row.threshold || 0);
    const thresholdSpent = Number(row.thresholdSpent || 0);
    if ((billingType === 2 || threshold > 0) && threshold > 0) {
        const usedPct = thresholdSpent / Math.max(1, threshold);
        if (usedPct >= 0.8) {
            return {
                level: usedPct >= 0.92 ? 'critical' : 'warning',
                text: `${bgShortShopName(row.name, 22)} đã dùng ${bgFmtPct(usedPct * 100, 0)} ngưỡng`
            };
        }
        return null;
    }
    if (remaining <= 300000) {
        return {
            level: remaining <= 100000 ? 'critical' : 'warning',
            text: `${bgShortShopName(row.name, 22)} ${bgCompactMoneyReadable(remaining)}`
        };
    }
    return null;
}

function bgQuickRecapRoi(row = {}) {
    const cost = Number(row.cost || 0);
    const revenue = Number(row.revenue || 0);
    return cost > 0 ? revenue / cost : (revenue > 0 ? Infinity : 0);
}

function bgQuickRecapShopSignal(row = {}) {
    const roi = bgQuickRecapRoi(row);
    const cost = Number(row.cost || 0);
    const revenue = Number(row.revenue || 0);
    const orders = Number(row.orders || 0);
    const stats = row.stats || {};
    if (cost >= 100000 && revenue <= 0) return { level: 'critical', label: 'đang tiêu chưa ra đơn', reason: `Ads ${bgCompactMoneyReadable(cost)} chưa có DT` };
    if (cost >= 150000 && roi > 0 && roi < 1.5) return { level: 'critical', label: 'ROI rất thấp', reason: `ROI ${bgFormatRoi(revenue, cost)} · Ads ${bgCompactMoneyReadable(cost)}` };
    if (roi > 0 && roi < 3) return { level: 'warning', label: 'ROI thấp', reason: `ROI ${bgFormatRoi(revenue, cost)}` };
    if (orders <= 1 && cost >= 150000) return { level: 'warning', label: 'đơn mỏng', reason: `${bgFormatQuickCount(orders)} đơn · Ads ${bgCompactMoneyReadable(cost)}` };
    if (roi >= 5 && orders >= 3) return { level: 'good', label: 'đang ổn', reason: `ROI ${bgFormatRoi(revenue, cost)} · ${bgFormatQuickCount(orders)} đơn` };
    if ((stats.weak || 0) > 0) return { level: 'warning', label: 'camp yếu', reason: `${stats.weak} camp yếu` };
    return { level: 'neutral', label: 'theo dõi', reason: `ROI ${bgFormatRoi(revenue, cost)}` };
}

function bgQuickRecapOneLine(row = {}, idx = 0) {
    const rank = String(idx + 1).padStart(2, '0');
    return `${rank} ▸ ${bgShortShopName(row.name, 28)} | ${bgCompactMoneyReadable(row.revenue)} | ${bgCompactMoneyReadable(row.cost)} | ${bgFormatAdsRevenuePct(row.cost, row.revenue)} | ${bgFormatQuickCount(row.orders)} | ${bgQuickRecapFinanceValue(row)}`;
}

function bgQuickRecapFinanceValue(row = {}) {
    if (!row.remainingKnown) return '—';
    const remaining = Math.max(0, Number(row.remaining || 0));
    const threshold = Number(row.threshold || 0);
    const billingType = Number(row.billingType || 0);
    if ((billingType === 2 || threshold > 0) && threshold > 0) {
        const usedPct = bgPostpayUsedPct(row);
        const cashText = (row.balance > 0 || row.credit > 0 || remaining > 0) ? bgCompactMoneyReadable(bgAdsCashTotal(row) || remaining) : '—';
        return `${usedPct}%/${cashText}`;
    }
    return bgCompactMoneyReadable(remaining);
}

function bgQuickRecapFinanceLine(row = {}) {
    if (!row.remainingKnown) return '';
    const balance = Number(row.balance || 0);
    const credit = Number(row.credit || 0);
    const threshold = Number(row.threshold || 0);
    const billingType = Number(row.billingType || 0);
    if ((billingType === 2 || threshold > 0) && threshold > 0) {
        const usedPct = bgPostpayUsedPct(row);
        const cashText = (balance > 0 || credit > 0) ? bgCompactMoneyReadable(balance + credit) : '—';
        return `- Dư Ads: ${usedPct}% ngưỡng / ${cashText}`;
    }
    if (balance > 0 || credit > 0) {
        return `- Dư Ads: ${bgCompactMoneyReadable(balance + credit)}${credit > 0 ? ` (tiền mặt ${bgCompactMoneyReadable(balance)} + tín dụng ${bgCompactMoneyReadable(credit)})` : ''}`;
    }
    return `- Dư Ads: ${bgQuickRecapFinanceValue(row)}`;
}

function bgQuickRecapCampText(stats = {}, mode = 'normal') {
    const items = [];
    if (stats.near_budget > 0) items.push(`Hết NS ${stats.near_budget}`);
    if (stats.low_roi > 0) items.push(`ROI thấp ${stats.low_roi}`);
    if (stats.weak > 0) items.push(`Yếu ${stats.weak}`);
    if (mode !== 'quiet' && stats.good_roi > 0) items.push(`ROI ngon ${stats.good_roi}`);
    if (mode !== 'quiet' && stats.strong > 0) items.push(`Scale ${stats.strong}`);
    return items.join(' | ');
}

function bgQuickRecapIssueText(row = {}, signal = bgQuickRecapShopSignal(row)) {
    const roi = bgQuickRecapRoi(row);
    const cost = Number(row.cost || 0);
    const revenue = Number(row.revenue || 0);
    const orders = Number(row.orders || 0);
    const stats = row.stats || {};
    const issues = [];
    const lowBalance = bgQuickRecapLowBalanceInfo(row);
    if (cost > 0 && revenue <= 0) issues.push('đang tiêu Ads nhưng chưa có doanh thu');
    else if (cost >= 150000 && roi > 0 && roi < 1.5) issues.push('ROI rất thấp');
    else if (roi > 0 && roi < 3) issues.push('ROI thấp');
    else if (orders <= 1 && cost >= 150000) issues.push('đơn mỏng so với chi phí');
    if (lowBalance) issues.push(lowBalance.level === 'critical' ? 'gần hết tiền Ads' : 'số dư Ads thấp');
    if ((stats.near_budget || 0) > 0) issues.push('có camp gần/hết ngân sách');
    if ((stats.weak || 0) > 0 && signal.level !== 'good') issues.push('có camp yếu');
    if (Array.isArray(row.accountErrors) && row.accountErrors.length) issues.push(`thiếu ${row.accountErrors.length} tài khoản Ads`);
    return issues.length ? issues.join(', ') : signal.label || 'theo dõi';
}

function bgQuickRecapSuggestion(row = {}, group = 'watch') {
    const roi = bgQuickRecapRoi(row);
    const cost = Number(row.cost || 0);
    const revenue = Number(row.revenue || 0);
    const orders = Number(row.orders || 0);
    const stats = row.stats || {};
    const lowBalance = bgQuickRecapLowBalanceInfo(row);
    if (group === 'empty') return 'chưa cần can thiệp nếu shop không có lịch chạy; nếu đang có lịch bán thì kiểm tra vì chưa phát sinh Ads/đơn.';
    if (lowBalance?.level === 'critical' && roi < 3) return 'xử lý camp yếu trước, chỉ nạp thêm khi đã rõ camp nào đang kéo đơn.';
    if (lowBalance) return 'chuẩn bị nạp tiền hoặc giảm camp yếu để tránh dừng phân phối giữa ngày.';
    if (cost > 0 && revenue <= 0) return 'kiểm tra ngay camp đang chạy, nếu chưa có tín hiệu thì tạm dừng và xem lại sản phẩm/giá/content.';
    if (roi > 0 && roi < 1.5) return 'giảm hoặc tắt camp yếu, kiểm tra sản phẩm, giá, content và tệp traffic trước khi scale.';
    if (roi > 0 && roi < 3.5) return 'theo dõi sát ROI, lọc camp yếu và chưa scale mạnh.';
    if ((stats.near_budget || 0) > 0) return 'kiểm tra camp còn hiệu quả trước khi nạp thêm ngân sách.';
    if ((stats.weak || 0) > 0) return 'lọc lại camp yếu, tránh để tiêu dàn trải.';
    if (group === 'good' && roi >= 6) return 'có thể soi camp tốt để scale có kiểm soát, vẫn theo dõi đơn/giờ.';
    if (group === 'good') return 'giữ nhịp, chỉ scale các camp ROI tốt.';
    if (orders <= 1 && cost >= 150000) return 'kiểm tra chuyển đổi sản phẩm và không tăng ngân sách khi đơn còn mỏng.';
    return 'theo dõi thêm một nhịp, ưu tiên xử lý camp yếu trước khi tăng ngân sách.';
}

function bgQuickRecapGroupForRow(row = {}) {
    const roi = bgQuickRecapRoi(row);
    const cost = Number(row.cost || 0);
    const revenue = Number(row.revenue || 0);
    const orders = Number(row.orders || 0);
    const stats = row.stats || {};
    const lowBalance = bgQuickRecapLowBalanceInfo(row);
    if (cost <= 0 && revenue <= 0 && orders <= 0) return { group: 'empty', score: 0 };
    let score = 0;
    if (cost > 0 && revenue <= 0) score += 100;
    if (cost >= 150000 && roi > 0 && roi < 1.5) score += 80;
    else if (roi > 0 && roi < 3) score += 35;
    if (lowBalance?.level === 'critical') score += 45;
    else if (lowBalance) score += 20;
    if ((stats.weak || 0) > 0) score += Math.min(30, stats.weak * 8);
    if ((stats.near_budget || 0) > 0) score += Math.min(25, stats.near_budget * 7);
    if (orders <= 1 && cost >= 150000) score += 20;
    if (score >= 70) return { group: 'critical', score };
    if (score >= 18 || (roi > 0 && roi < 4.5)) return { group: 'watch', score };
    if (roi >= 4.5 && revenue > 0) return { group: 'good', score: Math.max(1, roi) };
    return { group: 'watch', score: score || 5 };
}

function bgQuickRecapShopBlock(row = {}, idx = 0, group = 'watch') {
    const stats = row.stats || {};
    const lines = [
        `${idx + 1}. ${bgShortShopName(row.name, 30)}`,
        `- DT: ${bgCompactMoneyReadable(row.revenue)} | Đơn: ${bgFormatQuickCount(row.orders)} | Ads: ${bgCompactMoneyReadable(row.cost)} | ROI: ${bgFormatRoi(row.revenue, row.cost)}`
    ];
    const finance = bgQuickRecapFinanceLine(row);
    if (finance) lines.push(finance);
    const campText = bgQuickRecapCampText(stats, group === 'good' ? 'quiet' : 'normal');
    if (group === 'good') {
        lines.push(`- Trạng thái: ROI đang ổn, ưu tiên giữ nhịp.`);
    } else if (group === 'empty') {
        lines.push(`- Trạng thái: chưa có phát sinh Ads/doanh thu.`);
    } else {
        lines.push(`- Vấn đề: ${bgQuickRecapIssueText(row)}`);
    }
    if (campText && group !== 'good') lines.push(`- Camp: ${campText}`);
    lines.push(`- Gợi ý: ${bgQuickRecapSuggestion(row, group)}`);
    return lines;
}

async function bgSaveQuickRecapState(payload = {}) {
    const state = {
        date: payload.date || bgQuickRecapTodayKey(),
        ts: payload.ts || bgQuickRecapTs(),
        slot: payload.slot || '',
        ok: !!payload.ok,
        skipped: !!payload.skipped,
        sentShops: Number(payload.sentShops) || 0,
        totalShops: Number(payload.totalShops) || 0,
        failedDetails: Array.isArray(payload.failedDetails) ? payload.failedDetails : [],
        error: payload.error || '',
        telegram: !!payload.telegram,
        zalo: !!payload.zalo,
        telegramError: payload.telegramError || '',
        zaloError: payload.zaloError || '',
        recapMessages: Number(payload.recapMessages) || 0,
        adsMessages: Number(payload.adsMessages) || 0,
        errorMessages: Number(payload.errorMessages) || 0,
        channelResults: payload.channelResults && typeof payload.channelResults === 'object' ? payload.channelResults : {},
        errors: Array.isArray(payload.errors) ? payload.errors.slice(0, 100) : []
    };
    await chrome.storage.local.set({ [STORAGE_QUICK_RECAP_LAST]: state });
    return state;
}

function bgChunkQuickRecapMessages(header, lines, footer = '') {
    // Dùng ngưỡng an toàn cho Zalo relay; Telegram cho phép dài hơn.
    const maxLen = 1800;
    const messages = [];
    let current = header;

    lines.forEach((line) => {
        const next = current ? `${current}\n${line}` : line;
        if (next.length > maxLen && current) {
            messages.push(current);
            current = `${header} (tiếp ${messages.length + 1})\n${line}`;
        } else {
            current = next;
        }
    });

    if (footer) {
        const next = current ? `${current}\n${footer}` : footer;
        if (next.length > maxLen && current) {
            messages.push(current);
            current = `${header} (tiếp ${messages.length + 1})\n${footer}`;
        } else {
            current = next;
        }
    }

    if (current) messages.push(current);
    return messages;
}

function bgBuildQuickRecapMessages(rows, failedDetails = [], expectedTotal = rows.length) {
    const stamp = bgQuickRecapTs();
    const totalShops = Math.max(rows.length, Number(expectedTotal) || 0);
    const totalRevenue = rows.reduce((sum, row) => sum + (Number(row.revenue) || 0), 0);
    const totalOrders = rows.reduce((sum, row) => sum + (Number(row.orders) || 0), 0);
    const totalCost = rows.reduce((sum, row) => sum + (Number(row.cost) || 0), 0);
    const knownRemainingRows = rows.filter(row => row.remainingKnown);
    const loginFailed = failedDetails.filter(item => bgNormalizeQuickRecapErrorReason(item.error) === 'Login lỗi');
    const otherFailed = failedDetails.filter(item => bgNormalizeQuickRecapErrorReason(item.error) !== 'Login lỗi');
    const otherFailedShopCount = new Set(otherFailed.map(item => item.shopKey || item.name).filter(Boolean)).size;
    const missingFinanceCount = Math.max(0, rows.length - knownRemainingRows.length);
    const header = `⚡ RECAP ADS ${stamp} · ${totalShops} shop`;
    const lines = [
        'Shop | Doanh thu | Ads | Ads/DT | Đơn | Dư Ads',
        `✅ Data ${rows.length}/${totalShops} · 🔐 Login ${loginFailed.length} · TC Ads ${knownRemainingRows.length}/${totalShops}`,
        `Tổng: DT ${bgCompactMoneyReadable(totalRevenue)} · Ads ${bgCompactMoneyReadable(totalCost)} · Ads/DT ${bgFormatAdsRevenuePct(totalCost, totalRevenue)} · Đơn ${bgFormatQuickCount(totalOrders)}`,
        '',
        ...rows.map((row, idx) => bgQuickRecapOneLine(row, idx))
    ];

    if (loginFailed.length) {
        lines.push('');
        lines.push(`🔐 Login: ${loginFailed.map(item => bgShortShopName(item.name, 22)).join(', ')}`);
    }

    if (missingFinanceCount > 0 || otherFailedShopCount > 0) {
        const parts = [];
        if (missingFinanceCount > 0) parts.push(`Thiếu TC Ads: ${missingFinanceCount} shop`);
        if (otherFailedShopCount > 0) parts.push(`Lỗi khác: ${otherFailedShopCount} shop`);
        lines.push(`⚠ ${parts.join(' · ')} · xem Nhật ký`);
    }

    const recapMessages = bgChunkQuickRecapMessages(header, lines, '');
    return {
        recapMessages,
        adsMessages: [],
        errorMessages: [],
        messages: recapMessages
    };
}

function bgGetDueQuickRecapSlots(alertConfig, sentMap, today, nowSec) {
    if (!alertConfig?.recapEnabled) return [];
    const slots = bgNormalizeTimeSlots(alertConfig.recapTimes || '');
    return slots
        .map(slot => {
            const [h, m] = slot.split(':').map(Number);
            return { slot, scheduledSec: h * 3600 + m * 60 };
        })
        .filter(item => sentMap[`__quick_recap_${item.slot}`] !== today && nowSec >= item.scheduledSec)
        .sort((a, b) => a.scheduledSec - b.scheduledSec)
        .map(item => item.slot);
}

function bgGetDueQuickRecapSlot(alertConfig, sentMap, today, nowSec) {
    const dueSlots = bgGetDueQuickRecapSlots(alertConfig, sentMap, today, nowSec);
    return dueSlots.length ? dueSlots[dueSlots.length - 1] : null;
}

async function bgSendQuickRecapToTelegram(alertConfig, messages) {
    if (alertConfig.tgMode === 'off') {
        return { ok: false, error: 'Tắt Telegram recap' };
    }
    const token = String(alertConfig.tgToken || '').trim();
    const targets = [];
    if (alertConfig.tgChatId) {
        targets.push(String(alertConfig.tgChatId).trim());
    }
    if (alertConfig.tgChatId2) {
        targets.push(String(alertConfig.tgChatId2).trim());
    }
    if (!token || !targets.length) {
        return { ok: false, error: 'Thiếu Telegram recap' };
    }

    let successCount = 0;
    let lastError = '';
    let attemptedCount = 0;
    const errors = [];
    for (const chatId of targets) {
        for (const text of messages) {
            attemptedCount++;
            const result = await bgRpSendTelegramTargetOnce(token, { chatId }, text, '');
            if (result.ok) successCount++;
            else {
                lastError = result.error || 'Lỗi Telegram API';
                errors.push({ chatId: String(chatId), error: lastError, retryAfter: result.retryAfter || 0 });
            }
            await new Promise(r => setTimeout(r, String(chatId).startsWith('-') ? 3100 : 1100));
        }
    }

    return {
        ok: attemptedCount > 0 && successCount === attemptedCount,
        partial: successCount > 0 && successCount < attemptedCount,
        successCount,
        attemptedCount,
        targetCount: targets.length,
        error: lastError,
        errors
    };
}

async function bgSendQuickRecapToZalo(alertConfig, messages) {
    if (alertConfig.zaloMode === 'off') {
        return { ok: false, error: 'Tắt Zalo recap' };
    }
    const server = bgNormalizeZaloServer(alertConfig.zaloServer);
    const targets = [];
    if (alertConfig.zaloUser) {
        targets.push({ label: 'user', payload: { user_id: String(alertConfig.zaloUser).trim() } });
    }
    if (alertConfig.zaloGroup) {
        targets.push({ label: 'group', payload: { group_id: String(alertConfig.zaloGroup).trim() } });
    }
    if (!server || !targets.length) {
        return { ok: false, error: 'Thiếu Zalo recap' };
    }

    let successCount = 0;
    let lastError = '';
    let attemptedCount = 0;
    const errors = [];
    for (const target of targets) {
        for (const message of messages) {
            attemptedCount++;
            const result = await bgRpSendZaloTargetOnce(server, {
                userId: target.payload.user_id,
                groupId: target.payload.group_id
            }, message);
            if (result.ok) successCount++;
            else {
                lastError = `${target.label}: ${result.error || 'Lỗi Zalo relay'}`;
                errors.push({ target: target.label, error: lastError });
            }
            await new Promise(r => setTimeout(r, 350));
        }
    }

    return {
        ok: attemptedCount > 0 && successCount === attemptedCount,
        partial: successCount > 0 && successCount < attemptedCount,
        successCount,
        attemptedCount,
        targetCount: targets.length,
        error: lastError,
        errors
    };
}

async function bgFetchDashOverviewForAadvid(shop, aadvid, options = {}) {
    const sellerId = shop.oec_seller_id || shop.seller_id || '';
    if (!sellerId || !aadvid) {
        return { status: 'error', error: 'Thiếu seller_id hoặc aadvid' };
    }

    const bcPart = shop.bc_id ? `&bc_id=${encodeURIComponent(shop.bc_id)}` : '';
    const url = `https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/stat/post_overview_stat?locale=vi&language=vi&oec_seller_id=${encodeURIComponent(sellerId)}&aadvid=${encodeURIComponent(aadvid)}${bcPart}`;
    const adsDateCtx = bgDateContextForOffset(bgParseTimezoneOffsetMinutes(bgInferAdsTimezone(shop, '')), new Date(), bgInferAdsDateLagDays(shop, null));
    const todayStr = adsDateCtx.today;
	    const body = bgBuildAdsOverviewBody(todayStr, todayStr);

    try {
        const timeoutMs = options.deadlineAt
            ? Math.min(15000, Math.max(0, bgRemainingMs(options.deadlineAt) - 750))
            : 15000;
        if (timeoutMs < 1000) return { status: 'error', error: 'Deadline recap đã hết' };
        const result = await bgFetchResponseOnce(url, {
            method: 'POST',
            credentials: 'include',
            headers: {
                'Accept': 'application/json, text/plain, */*',
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(body)
        }, timeoutMs);
        const json = result.json || {};
        if (json?.code !== 0 || !json.data?.statistics) {
            return { status: 'error', error: json?.msg || result.error || (!result.ok ? `Overview HTTP ${result.status || 0}` : 'Overview API lỗi') };
        }
        const st = bgParseAdsOverviewPayload(json, bgInferAdsCurrency(shop, ''));
	        const totalCost = Number(st.cost || 0);
	        const totalGmv = Number(st.gmv || 0);
	        const totalOrders = Number(st.orders || 0);
	        return {
	            status: 'ok',
	            totalCost,
	            totalGmv,
	            totalOrders,
	            currency: st.currency || '',
	            adsTimezone: adsDateCtx.label,
	            adsDateLagDays: adsDateCtx.lagDays,
	            adsDateRange: { start: todayStr, end: todayStr, lagDays: adsDateCtx.lagDays },
	            roi: Number(st.roi || 0)
	        };
    } catch (e) {
        return { status: 'error', error: e.message };
    }
}

async function bgFetchDashCampaignList(url, headers, body, options = {}) {
    try {
        const table = [];
        const fetchPage = async (page) => {
            const timeoutMs = options.deadlineAt
                ? Math.min(15000, Math.max(0, bgRemainingMs(options.deadlineAt) - 750))
                : 15000;
            if (timeoutMs < 1000) return { code: -1, msg: 'Deadline recap đã hết', _deadline: true };
            const result = await bgFetchResponseOnce(url, {
                method: 'POST',
                credentials: 'include',
                headers,
                body: JSON.stringify({ ...body, page })
            }, timeoutMs);
            return Object.keys(result.json || {}).length
                ? result.json
                : { code: -1, msg: result.error || `Campaign HTTP ${result.status || 0}`, _deadline: result.timedOut };
        };

        const first = await fetchPage(1);
        if (first?.code !== 0 || !first.data) {
            return { status: 'error', error: first?.msg || 'Campaign API lỗi' };
        }

        table.push(...bgExtractCampaignRows(first));
        let pageCount = bgInferCampaignPageCount(first, body);
        if (pageCount <= 1 && table.length > 0) pageCount = 10;
        for (let page = 2; page <= pageCount; page++) {
            if (options.deadlineAt && bgRemainingMs(options.deadlineAt) < 1500) break;
            const next = await fetchPage(page);
            if (next?._deadline) break;
            const rows = bgExtractCampaignRows(next);
            if (next?.code === 0 && next.data) {
                table.push(...rows);
            }
            await new Promise(r => setTimeout(r, 180));
        }

        return { status: 'ok', table: bgDeduplicateCampaignRows(table) };
    } catch (e) {
        return { status: 'error', error: e.message };
    }
}

function bgExtractCampaignRows(payload) {
    const data = payload?.data || {};
    if (Array.isArray(data.table) && data.table.length) return data.table;
    if (Array.isArray(data.table_v2) && data.table_v2.length) return data.table_v2;
    return [];
}

function bgInferCampaignPageCount(payload, body = {}) {
    const pg = payload?.data?.pagination || {};
    const total = Number(pg.total || pg.total_count || pg.count || payload?.data?.total || payload?.data?.total_count || 0);
    const rows = bgExtractCampaignRows(payload).length;
    for (const key of ['total_pages', 'page_count', 'totalPages', 'pageCount']) {
        const n = Number(pg[key] || 0);
        if (n > 1) return n;
        if (n === 1 && !(total > rows && rows > 0)) return n;
    }
    const explicitPageSize = Number(pg.page_size || pg.pageSize || 0);
    const bodyPageSize = Number(body.page_size || body.pageSize || 10);
    // TikTok đôi khi trả total_count=33 nhưng page đầu chỉ 4 dòng và không trả page_count.
    // Khi đó dùng số dòng thực nhận làm page size hiệu dụng để không bỏ sót trang sau.
    let pageSize = explicitPageSize || bodyPageSize;
    if (total > rows && rows > 0 && (!pageSize || pageSize > rows)) pageSize = rows;
    if (total > 0 && pageSize > 0) return Math.min(25, Math.max(1, Math.ceil(total / pageSize)));
    return rows >= bodyPageSize ? 3 : 1;
}

async function bgFetchCampaignJsonAllPages(url, headers, body, label = 'campaign') {
    const fetchPage = async (page) => {
        const pageBody = { ...body, page };
        const res = await fetch(url, { method: 'POST', headers, credentials: 'include', body: JSON.stringify(pageBody) });
        return res.json();
    };
    const first = await fetchPage(1);
    if (!first || first.code !== 0 || !first.data) return first;
    const allRows = bgExtractCampaignRows(first).slice();
    let pageCount = bgInferCampaignPageCount(first, body);
    if (pageCount <= 1 && allRows.length > 0) pageCount = 10;
    console.log(`[Stonk BG] ${label}: page1 rows=${allRows.length}, pagination=`, first.data?.pagination || {});
    if (pageCount > 1) {
        const pageJobs = [];
        for (let page = 2; page <= pageCount; page++) {
            pageJobs.push(fetchPage(page)
                .then(next => {
                    const rows = bgExtractCampaignRows(next);
                    console.log(`[Stonk BG] ${label}: page${page} rows=${rows.length}, code=${next?.code}, pagination=`, next?.data?.pagination || {});
                    return rows;
                })
                .catch(e => {
                    console.warn(`[Stonk BG] ${label} page ${page} failed:`, e.message);
                    return [];
                }));
        }
        const pages = await Promise.all(pageJobs);
        pages.forEach(rows => allRows.push(...rows));
    }
    const dedupedRows = bgDeduplicateCampaignRows(allRows);
    console.log(`[Stonk BG] ${label}: campaign pages=${pageCount}, loaded=${dedupedRows.length}`);
    return {
        ...first,
        data: {
            ...first.data,
            table: dedupedRows,
            pagination: {
                ...(first.data.pagination || {}),
                page_count: pageCount,
                loaded_count: dedupedRows.length
            }
        }
    };
}

function bgDeduplicateCampaignRows(rows) {
    if (!Array.isArray(rows)) return [];
    const seen = new Set();
    return rows.filter(row => {
        const key = row?.campaign_id || row?.id || row?.campaign_name;
        if (!key) return true;
        if (seen.has(String(key))) return false;
        seen.add(String(key));
        return true;
    });
}

function bgIsActiveCampaignRow(c) {
    const primary = String(c?.campaign_primary_status || c?.campaignPrimaryStatus || '').toLowerCase();
    const campaignStatus = String(c?.campaign_status || c?.campaignStatus || '').toLowerCase();
    const status = String(c?.status || '').toLowerCase();
    return primary === 'delivery_ok'
        || campaignStatus === 'campaign_delivery_ok'
        || campaignStatus.includes('delivery_ok')
        || status === 'delivery_ok'
        || status === 'campaign_delivery_ok';
}

async function bgFetchDashAccountSummaryForAadvid(aadvid, options = {}) {
    if (!aadvid) return { status: 'error', error: 'Thiếu aadvid' };
    const headers = {
        'Accept': 'application/json, text/plain, */*',
        'Content-Type': 'application/json'
    };

    try {
        const result = {
            status: 'ok',
            balance: 0,
            credit: 0,
            threshold: 0,
            thresholdSpent: 0,
            billingType: 0,
            remaining: 0,
            remainingKnown: false
        };
        const timeoutMs = options.deadlineAt
            ? Math.min(12000, Math.max(0, bgRemainingMs(options.deadlineAt) - 750))
            : 12000;
        if (timeoutMs < 1000) return { status: 'error', error: 'Deadline recap đã hết' };
        let financeInfo = await bgFetchAdsAccountFinanceInfo(aadvid, headers, timeoutMs, 'dash_summary');
        bgApplyAdsAccountFinanceInfo(result, financeInfo);
        if (!result._balanceLoaded) {
            const retryTimeoutMs = options.deadlineAt
                ? Math.min(12000, Math.max(0, bgRemainingMs(options.deadlineAt) - 750))
                : 12000;
            if (retryTimeoutMs >= 1000) {
                await new Promise(r => setTimeout(r, 350));
                financeInfo = await bgFetchAdsAccountFinanceInfo(aadvid, headers, retryTimeoutMs, 'dash_summary_retry');
                bgApplyAdsAccountFinanceInfo(result, financeInfo);
            }
        }

        if (result.billingType === 2 && result.threshold > 0) {
            result.remaining = bgAdsCashTotal(result);
            result.remainingKnown = !!result._balanceLoaded || result.balance > 0 || result.credit > 0;
        } else if (result._balanceLoaded || result.balance > 0 || result.credit > 0 || result.billingType === 1) {
            result.remaining = bgAdsCashTotal(result);
            result.remainingKnown = true;
        }

        if (!result.remainingKnown && !result._balanceLoaded && !result._dueDateLoaded) {
            return { status: 'error', error: 'Không lấy được số dư/ngưỡng Ads sau 2 lần thử' };
        }
        return result;
    } catch (e) {
        return { status: 'error', error: e.message };
    }
}

async function bgFetchDashRecapForAadvid(shop, aadvid, options = {}) {
    const sellerId = shop.oec_seller_id || shop.seller_id || '';
    if (!sellerId || !aadvid) {
        return { status: 'error', error: 'Thiếu seller_id hoặc aadvid' };
    }

    const bcPart = shop.bc_id ? `&bc_id=${encodeURIComponent(shop.bc_id)}` : '';
    const baseParams = `locale=vi&language=vi&oec_seller_id=${encodeURIComponent(sellerId)}&aadvid=${encodeURIComponent(aadvid)}${bcPart}`;
    const overviewUrl = `https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/stat/post_overview_stat?${baseParams}`;
    const campaignUrl = `https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/stat/post_campaign_list?${baseParams}`;
    const adsDateCtx = bgDateContextForOffset(bgParseTimezoneOffsetMinutes(bgInferAdsTimezone(shop, '')), new Date(), bgInferAdsDateLagDays(shop, null));
    const todayStr = adsDateCtx.today;
    const headers = {
        'Accept': 'application/json, text/plain, */*',
        'Content-Type': 'application/json'
    };

	    const overviewBody = bgBuildAdsOverviewBody(todayStr, todayStr);
    const campaignBaseBody = {
        query_list: [
            'campaign_name', 'campaign_primary_status', 'campaign_status', 'campaign_target_roi_budget',
            'cost', 'template_ad_roas_bid', 'onsite_roi2_shopping_sku',
            'onsite_roi2_shopping_value', 'onsite_roi2_shopping', 'billed_cost',
            'promotion_days_mode', 'in_promotion_days', 'promotion_days_roas_bid_multiplier',
            'promotion_days_budget_multiplier', 'promotion_days_schedules'
        ],
        campaign_shop_automation_type: 2,
        campaign_status: ['delivery_ok'],
        start_time: todayStr,
        end_time: todayStr,
        keyword: '',
        keyword_type: 0,
        order_field: 'cost',
        order_type: 1,
        page: 1,
        page_size: 10
    };

    try {
        const needAccountInfo = options.needAccountInfo !== false;
        const [overviewRes, productRes, liveRes, accountRes] = await Promise.all([
            bgFetchDashOverviewForAadvid(shop, aadvid, options),
            bgFetchDashCampaignList(campaignUrl, headers, { ...campaignBaseBody, external_type_list: ['304', '307'] }, options),
            bgFetchDashCampaignList(campaignUrl, headers, { ...campaignBaseBody, external_type_list: ['306'] }, options),
            needAccountInfo
                ? bgFetchDashAccountSummaryForAadvid(aadvid, options)
                : Promise.resolve({ status: 'ok', remaining: 0, remainingKnown: false, _accountInfoSkipped: true })
        ]);

	        const result = { status: 'ok', totalCost: 0, totalGmv: 0, totalOrders: 0, campaigns: [], remaining: 0, remainingKnown: false, balance: 0, credit: 0, threshold: 0, thresholdSpent: 0, billingType: 0, accountErrors: [], adsTimezone: adsDateCtx.label, adsDateLagDays: adsDateCtx.lagDays, adsDateRange: { start: todayStr, end: todayStr, lagDays: adsDateCtx.lagDays } };
        const hasOverview = overviewRes?.status === 'ok';
        if (hasOverview) {
            result.totalCost = Number(overviewRes.totalCost || 0);
            result.totalGmv = Number(overviewRes.totalGmv || 0);
            result.totalOrders = Number(overviewRes.totalOrders || 0);
            result.currency = overviewRes.currency || result.currency || '';
        }

        const appendCampaigns = (items, type, addToTotals) => {
            (items || []).filter(bgIsActiveCampaignRow).forEach(c => {
                const cost = Number(c.cost || 0);
                const gmv = Number(c.onsite_roi2_shopping_value || 0);
                const orders = Number(c.onsite_roi2_shopping_sku || 0);
                if (addToTotals) {
                    result.totalCost += cost;
                    result.totalGmv += gmv;
                    result.totalOrders += orders;
                }
                result.campaigns.push({
                    id: c.campaign_id || c.id || '',
                    name: `${type === 'live' ? '📺 ' : ''}${c.campaign_name || c.name || c.campaign_id || c.id || ''}`,
                    campaignPrimaryStatus: c.campaign_primary_status || '',
                    campaignStatus: c.campaign_status || '',
                    status: c.campaign_primary_status || c.campaign_status || '',
                    cost,
                    gmv,
                    orders,
                    roi: cost > 0 ? (gmv / cost).toFixed(2) : '0',
                    budget: Number(c.campaign_target_roi_budget || 0),
                    targetRoi: Number(c.template_ad_roas_bid || c.campaign_target_roi || 0),
                    billedCost: Number(c.billed_cost || 0),
                    promoDaysMode: Number(c.promotion_days_mode || 0),
                    inPromoDays: c.in_promotion_days === true || String(c.in_promotion_days) === '1',
                    promoRoiMultiplier: Number(c.promotion_days_roas_bid_multiplier || 0),
                    promoBudgetMultiplier: Number(c.promotion_days_budget_multiplier || 0),
                    promoDaysSchedules: c.promotion_days_schedules || null
                });
            });
        };

        const productOk = productRes?.status === 'ok';
        const liveOk = liveRes?.status === 'ok';
        appendCampaigns(productOk ? productRes.table : [], 'product', !hasOverview);
        appendCampaigns(liveOk ? liveRes.table : [], 'live', true);

        if (!hasOverview && !productOk && !liveOk) {
            return {
                status: 'error',
                error: [overviewRes?.error, productRes?.error, liveRes?.error].filter(Boolean).join(' | ') || 'Không lấy được snapshot Dashboard'
            };
        }

	        if (accountRes?.status === 'ok') {
	            result.remaining = Number(accountRes.remaining || 0);
	            result.remainingKnown = !!accountRes.remainingKnown;
	            result.balance = Number(accountRes.balance || 0);
	            result.credit = Number(accountRes.credit || 0);
	            result.threshold = Number(accountRes.threshold || 0);
	            result.thresholdSpent = Number(accountRes.thresholdSpent || 0);
	            result.billingType = Number(accountRes.billingType || 0);
	            result.currency = accountRes.currency || result.currency || shop.adsCurrency || 'VND';
	        } else if (needAccountInfo) {
	            result.accountErrors.push({ aadvid, error: accountRes?.error || 'Không lấy được số dư/ngưỡng Ads' });
	        }

	        try {
	            const rateRefresh = await bgRefreshCurrencyRates({ force: false }).catch(() => null);
	            const currencyConfig = rateRefresh?.config || await bgGetCurrencyConfig();
	            const currency = bgCurrencyCode(result.currency || shop.adsCurrency || 'VND');
	            const warnings = [];
	            const conversions = [];
	            ['totalCost', 'totalGmv', 'remaining', 'balance', 'credit', 'threshold', 'thresholdSpent'].forEach(field => {
	                if (result[field] != null) bgApplyMoneyConversion(result, field, currency, currencyConfig, warnings, `recap.${field}`, conversions);
	            });
	            (result.campaigns || []).forEach((campaign, idx) => {
	                ['cost', 'gmv', 'budget', 'billedCost'].forEach(field => bgApplyMoneyConversion(campaign, field, currency, currencyConfig, warnings, `recap.campaign.${idx}.${field}`, conversions));
	                const cost = Number(campaign.cost || 0);
	                const gmv = Number(campaign.gmv || 0);
	                campaign.roi = cost > 0 ? (gmv / cost).toFixed(2) : '0';
	            });
	            result.currency = 'VND';
	            if (warnings.length) result._warnCurrency = Array.from(new Set(warnings)).join(' | ');
	            if (conversions.length) result._currency = { target: 'VND', originalCurrency: currency, conversions, warnings: Array.from(new Set(warnings)) };
	        } catch (currencyErr) {
	            result._warnCurrency = `Không chuẩn hóa được tỷ giá: ${currencyErr?.message || currencyErr}`;
	        }
	        result.roi = result.totalCost > 0 ? Number((result.totalGmv / result.totalCost).toFixed(2)) : 0;
	        result.campaignCount = result.campaigns.length;
	        return result;
    } catch (e) {
        return { status: 'error', error: e.message };
    }
}

async function bgFetchQuickRecapSnapshot(shop, deadlineAt = 0) {
    shop = await bgRefreshShopCookiesFromServer(shop, { force: false, reason: 'quick_recap' });
    const accounts = [];
    const seen = new Set();
    const pushAccount = (account) => {
        const aadvid = String(typeof account === 'string' ? account : account?.aadvid || '').trim();
        if (!aadvid || seen.has(aadvid)) return;
        seen.add(aadvid);
        accounts.push(typeof account === 'string' ? { aadvid, bc_id: shop.bc_id || '' } : { ...account, aadvid });
    };

    pushAccount({ aadvid: shop.aadvid, bc_id: shop.bc_id || '', label: shop.mainAccountLabel || shop.name });
    (shop.ads_accounts || []).filter(acc => acc && acc.enabled !== false).forEach(acc => pushAccount(acc));

    if (!accounts.length) {
        return { status: 'error', error: 'Thiếu aadvid để lấy snapshot' };
    }
    if (deadlineAt && bgRemainingMs(deadlineAt) < 5000) {
        return { status: 'error', error: 'Không đủ thời gian để bắt đầu snapshot recap' };
    }

	    const releaseCookieLease = await bgAcquireCookieMutationLease('quick_recap_snapshot', shop);
	    try {
	        await cleanTikTokCookies();
	        await applyShopCookies(shop.cookies || []);
	        await new Promise(r => setTimeout(r, 1200));

    const mainAadvid = String(shop.aadvid || '');
	    const merged = { status: 'ok', totalCost: 0, totalGmv: 0, totalOrders: 0, campaigns: [], remaining: 0, remainingKnown: false, balance: 0, credit: 0, threshold: 0, thresholdSpent: 0, billingType: 0 };
    let okCount = 0;
    const accountErrors = [];

    for (let accountIndex = 0; accountIndex < accounts.length; accountIndex++) {
        const acc = accounts[accountIndex];
        if (deadlineAt && bgRemainingMs(deadlineAt) < 2000) {
            accounts.slice(accountIndex).forEach(pending => accountErrors.push({
                aadvid: pending.aadvid,
                label: pending.label || pending.name || '',
                error: 'Bỏ qua do hết ngân sách 180 giây'
            }));
            break;
        }
        const aadvid = acc.aadvid;
        const snapShop = {
            ...shop,
            adsCurrency: acc.currency || acc.currency_code || acc.currencyCode || shop.adsCurrency || '',
            adsTimezone: acc.timezone || acc.adsTimezone || acc.adTimezone || shop.adsTimezone || '',
            adsDateLagDays: acc.adsDateLagDays ?? acc.dateLagDays ?? shop.adsDateLagDays ?? '',
            bc_id: acc.bc_id || shop.bc_id || ''
        };
        const isMainAccount = String(aadvid) === mainAadvid;
		        const snap = await bgFetchDashRecapForAadvid(snapShop, aadvid, { needAccountInfo: true, deadlineAt });
	        if (snap.status === 'ok') {
            okCount++;
            merged.totalCost += snap.totalCost || 0;
            merged.totalGmv += snap.totalGmv || 0;
            merged.totalOrders += snap.totalOrders || 0;
            merged.campaigns = merged.campaigns.concat(snap.campaigns || []);
	            if (snap.remainingKnown) {
	                merged.remaining += Number(snap.remaining || 0);
	                merged.remainingKnown = true;
	            }
	            merged.balance += Number(snap.balance || 0);
	            merged.credit += Number(snap.credit || 0);
	            merged.threshold += Number(snap.threshold || 0);
	            merged.thresholdSpent += Number(snap.thresholdSpent || 0);
	            if (!merged.billingType || Number(snap.billingType || 0) === 2) merged.billingType = Number(snap.billingType || 0);
	            (snap.accountErrors || []).forEach(item => accountErrors.push({
	                aadvid: item.aadvid || aadvid,
	                label: acc.label || acc.name || '',
	                error: item.error || 'Không lấy được số dư/ngưỡng Ads'
	            }));
        } else {
            accountErrors.push({ aadvid, label: acc.label || acc.name || '', error: snap.error || 'Lỗi snapshot dashboard' });
        }
        await new Promise(r => setTimeout(r, 250));
    }

    if (!okCount) {
        return {
            status: 'error',
            error: accountErrors.map(item => `${item.aadvid}: ${item.error}`).join(' | ') || 'Không lấy được snapshot dashboard'
        };
    }

    merged.roi = merged.totalCost > 0 ? Number((merged.totalGmv / merged.totalCost).toFixed(2)) : 0;
    merged.fetchedAt = Date.now();
	        merged.accountErrors = accountErrors;
	        return merged;
	    } finally {
	        releaseCookieLease();
	    }
}

async function bgRunQuickRecap({ force = false, preloadedStore = null, skipBecauseReport = false, skipReason = '', ignoreLockCheck = false } = {}) {
    const manualStartedAt = Date.now();
    const manualRunId = bgRpMakeId('recap_manual');
    if (!ignoreLockCheck) {
        const lockStore = await chrome.storage.local.get(['stonk_manual_batch_lock', 'stonk_rp_lock']);
        const manualLock = lockStore.stonk_manual_batch_lock;
        const reportLock = lockStore.stonk_rp_lock;
        const manualLockActive = !!(manualLock && manualLock.running && (Date.now() - manualLock.startedAt) < (15 * 60 * 1000));
        const reportLockActive = !!(reportLock && reportLock.running && (Date.now() - reportLock.startedAt) < (10 * 60 * 1000));
        if (manualLockActive || reportLockActive || _manualFetchCount > 0) {
            await bgSaveQuickRecapState({
                ok: false,
                skipped: true,
                slot: force ? 'manual' : '',
                error: 'Report đang chạy, quick recap tạm dừng'
            });
            return { ok: false, error: 'Report đang chạy, quick recap tạm dừng' };
        }
    }

    const store = preloadedStore || await chrome.storage.local.get([
        'stonk_rp_config',
        'stonk_rp_sent',
        'stonk_rp_shops',
        'stonk_rp_shop_order',
        'stonk_multi_shops',
        'stonk_shop_order',
        STORAGE_ALERT_CONFIG,
        STORAGE_QUICK_RECAP_LAST
    ]);
    let sentMap = store.stonk_rp_sent || {};
    const rpConfig = store.stonk_rp_config || {};
    const savedAlert = store[STORAGE_ALERT_CONFIG] || {};
    const tgMode = savedAlert.tgMode || 'default';
    const zaloMode = savedAlert.zaloMode || 'default';
    const alertConfig = {
        recapEnabled: true,
        recapTimes: '11:45, 23:15',
        ...savedAlert,
        tgMode,
        zaloMode,
        tgToken: tgMode === 'default' ? DEFAULT_TG_TOKEN : (tgMode === 'manual' ? (savedAlert.tgToken || '') : ''),
        tgChatId: tgMode === 'default' ? DEFAULT_TG_CHAT_ID : (tgMode === 'manual' ? (savedAlert.tgChatId || '') : ''),
        tgChatId2: tgMode === 'default' ? DEFAULT_TG_CHAT_ID_2 : (tgMode === 'manual' ? (savedAlert.tgChatId2 || '') : ''),
        zaloServer: zaloMode === 'default' ? (rpConfig.__server__ || DEFAULT_ZALO_SERVER) : (zaloMode === 'manual' ? (savedAlert.zaloServer || DEFAULT_ZALO_SERVER) : ''),
        zaloUser: zaloMode === 'default' ? (rpConfig.__global_zalo_user__ || '') : (zaloMode === 'manual' ? (savedAlert.zaloUser || '') : ''),
        zaloGroup: zaloMode === 'default' ? (rpConfig.__global_zalo_group__ || '') : (zaloMode === 'manual' ? (savedAlert.zaloGroup || '') : '')
    };
    if (alertConfig.tgMode === 'default' && (!alertConfig.tgChatId || alertConfig.tgChatId === OLD_DEFAULT_TG_CHAT_ID)) alertConfig.tgChatId = DEFAULT_TG_CHAT_ID;
    if (alertConfig.tgMode === 'default' && !alertConfig.tgChatId2) alertConfig.tgChatId2 = DEFAULT_TG_CHAT_ID_2;
    const { shops, keys } = bgGetManagedShopsFromStore(store);

    const publishManualSummary = async (finalStatus, rows = [], failedDetails = [], deliveryErrors = []) => {
        const rowKeys = new Set(rows.map(row => row.shopKey).filter(Boolean));
        const run = {
            id: manualRunId,
            type: 'recap',
            date: bgRpTodayKey(),
            slot: 'manual',
            scheduledAt: manualStartedAt,
            createdAt: manualStartedAt,
            startedAt: manualStartedAt,
            jobs: keys.map(key => ({
                shopKey: key,
                shopName: shops[key]?.shopRealName || shops[key]?.name || key,
                fetch: { status: rowKeys.has(key) ? 'success' : 'failed', error: rowKeys.has(key) ? '' : (failedDetails.find(item => item.shopKey === key)?.error || 'Thiếu dữ liệu') }
            })),
            rows,
            failedDetails,
            delivery: {}
        };
        const summary = bgRpBuildRecapSummary(run, finalStatus, deliveryErrors);
        summary.taskName = 'Quick Recap thủ công';
        summary.opsLog = await bgRpSendOpsLog(summary).catch(error => ({ ok: false, error: error?.message || String(error) }));
        await chrome.storage.local.set({ [BG_RP_LAST_RUN]: summary });
        return summary;
    };

    if (!keys.length) {
        await bgSaveQuickRecapState({ ok: false, error: 'Không có shop để recap', totalShops: 0, sentShops: 0 });
        return { ok: false, error: 'Không có shop để recap' };
    }

    const vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    const today = vnNow.toLocaleDateString('en-CA');
    const nowSec = vnNow.getHours() * 3600 + vnNow.getMinutes() * 60 + vnNow.getSeconds();
    const lastState = store[STORAGE_QUICK_RECAP_LAST] || null;
    const lastStateToday = bgQuickRecapStateIsToday(lastState, today);
    if (!force && !lastStateToday) {
        const staleKeys = Object.keys(sentMap).filter(key => key.startsWith('__quick_recap_') && sentMap[key] === today);
        if (staleKeys.length) {
            const cleanedSent = { ...sentMap };
            staleKeys.forEach(key => delete cleanedSent[key]);
            sentMap = cleanedSent;
            await chrome.storage.local.set({ stonk_rp_sent: cleanedSent });
            await bgLog('system', 'recap', 'warn', `⚠️ Xoá dấu quick recap stale hôm nay (${staleKeys.length} slot) vì lịch sử cuối chưa phải hôm nay.`);
        }
    }
    const slot = force ? 'manual' : bgGetDueQuickRecapSlot(alertConfig, sentMap, today, nowSec);

    if (!force && !slot) {
        if (alertConfig.recapEnabled && !lastStateToday) {
            const slots = bgNormalizeTimeSlots(alertConfig.recapTimes || '');
            const pastSlots = slots.filter(item => {
                const [h, m] = item.split(':').map(Number);
                return nowSec >= (h * 3600 + m * 60);
            });
            if (pastSlots.length) {
                await bgSaveQuickRecapState({
                    ok: false,
                    skipped: true,
                    slot: pastSlots[pastSlots.length - 1],
                    totalShops: keys.length,
                    sentShops: 0,
                    error: 'Không chạy: slot đã được đánh dấu hôm nay hoặc chưa đủ điều kiện'
                });
            }
        }
        return { ok: false, skipped: true, reason: 'not_due' };
    }
    if (!force && skipBecauseReport) {
        await bgLog('system', 'recap', 'idle', `⏸ Quick recap ${slot} tạm dừng vì Report đang chạy`);
        await bgSaveQuickRecapState({
            ok: false,
            skipped: true,
            slot,
            totalShops: keys.length,
            sentShops: 0,
            error: skipReason || 'Bị bỏ qua vì Report đang chạy'
        });
        return { ok: false, skipped: true, reason: 'report_running' };
    }

    await bgLog('system', 'recap', 'idle', force ? '🚀 Gửi quick recap thủ công...' : `⚡ Bắt đầu quick recap slot ${slot}...`);

    const rows = [];
    const failedDetails = [];
    for (const key of keys) {
        if (bgRpStopRequested) return { ok: false, cancelled: true, error: 'Đã dừng/reset thủ công' };
        const shop = shops[key];
        if (!shop) continue;
        const shopName = shop.shopRealName || shop.name || key;
        const snap = await bgFetchQuickRecapSnapshot(shop);
        if (bgRpStopRequested) return { ok: false, cancelled: true, error: 'Đã dừng/reset thủ công' };
        if (snap.status === 'ok') {
            if (Array.isArray(snap.accountErrors) && snap.accountErrors.length) {
                await bgLog(shop.aadvid || key, 'recap', 'warn', `⚠️ ${shopName}: thiếu ${snap.accountErrors.length} tài khoản ads khi recap`);
                snap.accountErrors.forEach(item => failedDetails.push({
                    shopKey: key,
                    name: `${shopName}${item.label || item.aadvid ? ` / ${item.label || item.aadvid}` : ''}`,
                    error: item.error || 'Không lấy được số dư/ngưỡng Ads'
                }));
            }
		            rows.push({
		                shopKey: key,
	                name: shopName,
	                revenue: snap.totalGmv || 0,
	                orders: snap.totalOrders || 0,
	                cost: snap.totalCost || 0,
	                remaining: snap.remaining || 0,
	                remainingKnown: !!snap.remainingKnown,
	                balance: snap.balance || 0,
	                credit: snap.credit || 0,
		                threshold: snap.threshold || 0,
		                thresholdSpent: snap.thresholdSpent || 0,
		                billingType: snap.billingType || 0,
		                accountErrors: Array.isArray(snap.accountErrors) ? snap.accountErrors : [],
		                stats: bgGetPerfStats(snap.campaigns || [])
		            });
        } else {
            const detail = {
                shopKey: key,
                name: shopName,
                error: snap.error || 'Không lấy được snapshot Dashboard'
            };
            failedDetails.push(detail);
            await bgLog(shop.aadvid || key, 'recap', 'warn', `⚠️ ${shopName}: ${detail.error}`);
        }
        await new Promise(r => setTimeout(r, 500));
    }

    if (!rows.length) {
        const err = failedDetails.length
            ? `Không lấy được dữ liệu (${failedDetails.map(item => item.name).join(', ')})`
            : 'Không lấy được dữ liệu shop nào';
        await bgLog('system', 'recap', 'error', err);
        await bgSaveQuickRecapState({
            ok: false,
            slot,
            totalShops: keys.length,
            sentShops: 0,
            failedDetails,
            error: err
        });
        await publishManualSummary('failed', rows, failedDetails, [{ shop: 'RECAP', channel: 'Data', target: '', error: err }]);
        return { ok: false, error: err };
    }

    rows.sort((a, b) => (b.revenue || 0) - (a.revenue || 0));
    const built = bgBuildQuickRecapMessages(rows, failedDetails, keys.length);
    const messages = bgAppendSenderSignatureToLastMessage(built.messages, await bgGetSenderName());

    const [tgResult, zaloResult] = await Promise.all([
        bgSendQuickRecapToTelegram(alertConfig, messages),
        bgSendQuickRecapToZalo(alertConfig, messages)
    ]);

    if (!tgResult.ok && !zaloResult.ok) {
        const err = [tgResult.error, zaloResult.error].filter(Boolean).join(' | ') || 'Chưa có kênh recap nào được cấu hình';
        await bgLog('system', 'recap', 'error', err);
        await bgSaveQuickRecapState({
            ok: false,
            slot,
            totalShops: keys.length,
            sentShops: rows.length,
            failedDetails,
            error: err,
            telegramError: tgResult.error || '',
            zaloError: zaloResult.error || '',
            recapMessages: built.recapMessages.length,
            adsMessages: built.adsMessages.length,
            errorMessages: built.errorMessages.length
        });
        await publishManualSummary('failed', rows, failedDetails, [
            ...(!tgResult.ok ? [{ shop: 'RECAP', channel: 'telegram', target: '', error: tgResult.error || 'Lỗi gửi Telegram' }] : []),
            ...(!zaloResult.ok ? [{ shop: 'RECAP', channel: 'zalo', target: '', error: zaloResult.error || 'Lỗi gửi Zalo' }] : [])
        ]);
        return { ok: false, error: err, sentShops: rows.length };
    }

    if (!force && slot !== 'manual') {
        const nextSent = { ...sentMap, [`__quick_recap_${slot}`]: today };
        // Một lần recap thành công đại diện cho snapshot hiện tại. Đánh dấu luôn
        // các slot cũ bị lỡ trong ngày để không gửi liên tiếp các bản recap cũ.
        bgGetDueQuickRecapSlots(alertConfig, sentMap, today, nowSec).forEach(dueSlot => {
            nextSent[`__quick_recap_${dueSlot}`] = today;
        });
        await chrome.storage.local.set({ stonk_rp_sent: nextSent });
    }

    await bgSaveQuickRecapState({
        ok: failedDetails.length === 0,
        slot,
        totalShops: keys.length,
        sentShops: rows.length,
        failedDetails,
        error: failedDetails.length ? `Thiếu dữ liệu ${failedDetails.length} shop` : '',
        telegram: tgResult.ok,
        zalo: zaloResult.ok,
        telegramError: tgResult.error || '',
        zaloError: zaloResult.error || '',
        recapMessages: built.recapMessages.length,
        adsMessages: built.adsMessages.length,
        errorMessages: built.errorMessages.length
    });

    const deliveryErrors = [
        ...(alertConfig.tgMode !== 'off' && !tgResult.ok ? [{ shop: 'RECAP', channel: 'telegram', target: '', error: tgResult.error || 'Lỗi gửi Telegram' }] : []),
        ...(alertConfig.zaloMode !== 'off' && !zaloResult.ok ? [{ shop: 'RECAP', channel: 'zalo', target: '', error: zaloResult.error || 'Lỗi gửi Zalo' }] : [])
    ];
    await publishManualSummary(failedDetails.length || deliveryErrors.length ? 'partial' : 'success', rows, failedDetails, deliveryErrors);

    await bgLog(
        'system',
        'recap',
        'success',
        `✅ Quick recap ${force ? 'manual' : slot}: ${rows.length}/${keys.length} shop | TG ${tgResult.ok ? 'OK' : 'skip'} | Zalo ${zaloResult.ok ? 'OK' : 'skip'}`
    );
    return {
        ok: true,
        partial: failedDetails.length > 0,
        sentShops: rows.length,
        failedShops: failedDetails.length,
        telegram: tgResult.ok,
        zalo: zaloResult.ok,
        telegramError: tgResult.error || '',
        zaloError: zaloResult.error || ''
    };
}

function bgFriendlySeed(...parts) {
    return parts.join('|').split('').reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7);
}

function bgFriendlyPick(list, seed) {
    if (!Array.isArray(list) || !list.length) return '';
    return list[Math.abs(Number(seed) || 0) % list.length];
}

function bgFriendlyReportOpening(shopName, timeStr, todayFull) {
    const seed = bgFriendlySeed(shopName, todayFull, timeStr);
    const lines = [
        'Dạ em gửi anh/chị báo cáo vận hành mới nhất nha',
        'Dạ em cập nhật nhanh số liệu vận hành cho anh/chị nha',
        'Em gửi anh/chị phần số liệu mới nhất của shop nha',
        'Dạ báo cáo vận hành của shop em gửi anh/chị đây ạ',
        'Em tổng hợp nhanh tình hình shop để anh/chị tiện theo dõi nha'
    ];
    return `${bgFriendlyPick(lines, seed)}\n🛍️ ${shopName}\n🕐 Cập nhật: ${timeStr} · ${todayFull}\n`;
}

function bgFriendlyReportFooter(shopName, forecastRev) {
    const seed = bgFriendlySeed(shopName, forecastRev, 'footer');
    const line = bgFriendlyPick([
        'Em tiếp tục theo dõi thêm trong ngày, nếu đơn giữ nhịp và tỷ lệ Ads cải thiện thì có thể cân nhắc nới nhẹ ở camp hiệu quả.',
        'Em sẽ bám tiếp nhịp đơn, chi phí Ads và hiệu quả camp để báo anh/chị khi có điểm cần chỉnh.',
        'Em tiếp tục theo sát trong ngày để anh/chị dễ quyết định giữ nhịp hay tăng nhẹ ngân sách ở camp tốt.'
    ], seed);
    return `${line}\n\nDiệu Anh - Stonk AI System`;
}

function bgReportRoiNumber(revenue, cost) {
    return Number(cost || 0) > 0 ? Number(revenue || 0) / Number(cost || 0) : 0;
}

function bgBuildReportInsight({ ydRev, ydCost, ydOrd, w7Rev, w7Cost, w7Ord, moRev, moCost, moOrd, forecastRev, targetRev, targetAdsPct, monthStr, sevenDayWindow, fmt }) {
    const monthRoi = bgReportRoiNumber(moRev, moCost);
    const ydRoi = bgReportRoiNumber(ydRev, ydCost);
    const w7Roi = bgReportRoiNumber(w7Rev, w7Cost);
    const monthAdsPct = moRev > 0 ? (moCost / moRev * 100) : 0;
    const safeWindow = Math.max(1, Math.min(7, Number(sevenDayWindow || 7)));
    const w7DailyRev = w7Rev > 0 ? w7Rev / safeWindow : 0;
    const lines = [];

    const adsTargetText = targetAdsPct > 0 ? `so với mục tiêu ${bgFmtPct(targetAdsPct)}` : 'vì shop chưa đặt mục tiêu Ads riêng';
    if (monthAdsPct > 0 && targetAdsPct > 0 && monthAdsPct > targetAdsPct * 1.15) {
        lines.push(`Shop vẫn đang có đơn và doanh thu, tuy nhiên tỷ lệ Ads tháng ${bgFmtPct(monthAdsPct)} đang cao hơn mục tiêu nên ưu tiên tối ưu chi phí trước khi scale mạnh.`);
    } else if (monthRoi >= DEFAULT_TARGET_ROI && monthAdsPct > 0) {
        lines.push(`Shop đang giữ nhịp khá tốt, ROI tháng ${monthRoi.toFixed(2)} và tỷ lệ Ads ${bgFmtPct(monthAdsPct)}; có thể duy trì nhịp hiện tại.`);
    } else {
        lines.push(`Shop vẫn có phát sinh đơn/doanh thu, hiệu quả Ads đang cần tối ưu thêm ${monthAdsPct ? `với tỷ lệ Ads tháng ${bgFmtPct(monthAdsPct)} ${adsTargetText}` : ''}.`);
    }

    if (ydRev > 0 && w7DailyRev > 0) {
        const trend = ydRev >= w7DailyRev * 1.1 ? 'cao hơn nhịp trung bình' : ydRev <= w7DailyRev * 0.9 ? 'thấp hơn nhịp trung bình' : 'gần tương đương nhịp trung bình';
        lines.push(`Hôm qua đạt ${fmt(ydRev)}đ doanh thu, ROI ${ydRoi > 0 ? ydRoi.toFixed(2) : '—'}; so với trung bình 7 ngày khoảng ${fmt(w7DailyRev)}đ/ngày và ROI ${w7Roi > 0 ? w7Roi.toFixed(2) : '—'}, doanh thu hôm qua đang ${trend}.`);
    } else if (ydRev > 0) {
        lines.push(`Hôm qua đạt ${fmt(ydRev)}đ doanh thu với ROI ${ydRoi > 0 ? ydRoi.toFixed(2) : '—'}, nên dùng nhịp này làm mốc chính thay vì kết luận theo dữ liệu đầu ngày.`);
    }

    if (targetRev > 0) {
        const progress = targetRev > 0 ? (forecastRev / targetRev * 100) : 0;
        lines.push(`Dự kiến tháng ${monthStr} đang đạt khoảng ${bgFmtPct(progress)} KPI doanh thu (${fmt(forecastRev)}đ/${fmt(targetRev)}đ), nên cần kéo thêm doanh thu nhưng vẫn kiểm soát tỷ lệ Ads.`);
    } else if (monthAdsPct > 0) {
        lines.push(`Tháng ${monthStr} hiện ROI ${monthRoi > 0 ? monthRoi.toFixed(2) : '—'} và Ads chiếm ${bgFmtPct(monthAdsPct)} doanh thu, nên tiếp tục theo dõi chi phí theo từng camp.`);
    }

    lines.push('Hướng xử lý đề xuất: giữ ngân sách ở mức ổn định, rà camp tiêu chính, ưu tiên sản phẩm đang ra đơn tốt và chỉ tăng nhẹ ở camp có tín hiệu khỏe.');

    return lines.slice(0, 4);
}

function bgCurrencyReportNote(data = {}) {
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

function bgBuildReportMessage(data, cfg, shopName) {
    const vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    const timeStr = `${String(vnNow.getHours()).padStart(2, '0')}:${String(vnNow.getMinutes()).padStart(2, '0')}`;
    const ydDate = new Date(vnNow.getTime() - 86400000);
    const ydDateStr = `${String(ydDate.getDate()).padStart(2, '0')}/${String(ydDate.getMonth() + 1).padStart(2, '0')}`;
    const todayFull = `${String(vnNow.getDate()).padStart(2, '0')}/${String(vnNow.getMonth() + 1).padStart(2, '0')}/${vnNow.getFullYear()}`;
    const todayShort = `${String(vnNow.getDate()).padStart(2, '0')}/${String(vnNow.getMonth() + 1).padStart(2, '0')}`;
    const monthStr = `${String(vnNow.getMonth() + 1).padStart(2, '0')}/${vnNow.getFullYear()}`;
    const fmtShortDate = (date) => `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}`;
    const sevenStartDate = new Date(vnNow.getTime() - 6 * 86400000);
    const sevenRangeStr = `${fmtShortDate(sevenStartDate)} - ${todayShort}`;
    const monthRangeStr = `01/${String(vnNow.getMonth() + 1).padStart(2, '0')} - ${todayShort}`;

    const fmt = (n) => { if (!n || n === 0) return '0'; return Math.round(Number(n)).toLocaleString('vi-VN'); };
    const pct = (cost, rev) => rev > 0 ? (cost / rev * 100).toFixed(0) + '%' : '—';
    const roi = (rev, cost) => cost > 0 ? (rev / cost).toFixed(2) : '—';
    const roiEmoji = (rev, cost) => {
        if (!cost || cost === 0) return '';
        const r = rev / cost;
        if (r >= 5) return ' 🔥';
        if (r >= 3) return ' 📈';
        if (r >= 2) return ' 📊';
        if (r < 1) return ' ⚠️';
        return '';
    };

    const td = data.today || {}, tdAds = data.adsToday || {}, yd = data.yesterday || {}, ydAds = data.adsYesterday || {}, w7 = data.stats7d || {}, w7Ads = data.ads7d || {}, mo = data.monthly || {}, moAds = data.adsMonth || {};
    const hasAccountFlags = ('_balanceLoaded' in data) || ('_billingLoaded' in data) || ('_dueDateLoaded' in data) || ('_accountInfoLoaded' in data);
    const balanceKnown = hasAccountFlags ? !!data._balanceLoaded : (data.balance != null || data.credit != null);
    const thresholdKnown = hasAccountFlags ? (!!data._dueDateLoaded || (data.threshold || 0) > 0) : ((data.threshold || 0) > 0 || data.billingType === 2);

    const tdRev = td.revenue || 0;
    const ydRev = yd.revenue || 0;
    const w7Rev = w7.revenue || 0;
    const moRev = mo.revenue || 0;
    const tdCost = tdAds.cost || 0;
    const ydCost = ydAds.cost || 0;
    const w7Cost = w7Ads.cost || 0;
    const moCost = moAds.cost || 0;
    const SEP = '─────────────────────';
    const targetRev = bgReadMoney(bgConfigTargetRevenue(cfg));
    const targetAdsPct = bgReadPct(bgConfigTargetAdsPct(cfg));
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
    let msg = bgFriendlyReportOpening(shopName, timeStr, todayFull);
    msg += `${SEP}\n\n`;

    // HÔM NAY
    msg += `☀️ HÔM NAY (${todayShort})\n`;
    msg += `   Đơn: ${fmt(td.orders || 0)}  |  Doanh thu: ${fmt(tdRev)}đ\n`;
    msg += `   Ads: ${fmt(tdCost)}đ  |  ROI: ${roi(tdRev, tdCost)}${roiEmoji(tdRev, tdCost)}  (${pct(tdCost, tdRev)})\n\n`;

    // HÔM QUA
    msg += `🌙 HÔM QUA (${ydDateStr})\n`;
    msg += `   Đơn: ${fmt(yd.orders || 0)}  |  Doanh thu: ${fmt(ydRev)}đ\n`;
    msg += `   Ads: ${fmt(ydCost)}đ  |  ROI: ${roi(ydRev, ydCost)}${roiEmoji(ydRev, ydCost)}  (${pct(ydCost, ydRev)})\n\n`;

    // 7 NGÀY
    msg += `🗃 7 NGÀY QUA (${sevenRangeStr})\n`;
    msg += `   Đơn: ${fmt(w7.orders || 0)}  |  Doanh thu: ${fmt(w7Rev)}đ\n`;
    msg += `   Ads: ${fmt(w7Cost)}đ  |  ROI: ${roi(w7Rev, w7Cost)}${roiEmoji(w7Rev, w7Cost)}  (${pct(w7Cost, w7Rev)})\n\n`;

    // THÁNG
    msg += `📅 THÁNG ${monthStr} (${monthRangeStr})\n`;
    msg += `   Đơn: ${fmt(mo.orders || 0)}  |  Doanh thu: ${fmt(moRev)}đ\n`;
    msg += `   Ads: ${fmt(moCost)}đ  |  ROI: ${roi(moRev, moCost)}${roiEmoji(moRev, moCost)}  (${pct(moCost, moRev)})\n`;

    // NGÂN SÁCH
    msg += `\n${SEP}\n`;
    const isPostpay = data.billingType === 2 || (data.threshold || 0) > 0;
    if (isPostpay) {
        const threshold = data.threshold || 0;
        const used = data.thresholdSpent || 0;
        const usedPct = threshold > 0 ? Math.max(0, Math.round((used / threshold) * 100)) : 0;
        const cashTotal = bgAdsCashTotal(data);
        msg += `💳 Tài khoản: Trả sau\n`;
        if (thresholdKnown) {
            msg += `   Ngưỡng đã dùng: ${usedPct}% · Đã tiêu: ${fmt(used)}đ / ${fmt(threshold)}đ\n`;
        } else {
            msg += `   Ngưỡng: chưa tải được\n`;
        }
        if (balanceKnown) {
            msg += `   Số dư: ${fmt(cashTotal)}đ (TM: ${fmt(data.balance || 0)} + Tín: ${fmt(data.credit || 0)})`;
        } else {
            msg += `   Số dư: chưa tải được`;
        }
        if (thresholdKnown && usedPct >= 80) {
            msg += `\n⚠️ Ngưỡng đã dùng cao, anh/chị kiểm tra số dư thẻ hoặc chủ động thanh toán cho TikTok giúp em để tránh gián đoạn nha!`;
        }
    } else {
        msg += `💳 Tài khoản: Trả trước\n`;
        if (balanceKnown) {
            const total = (data.balance || 0) + (data.credit || 0);
            msg += `   Số dư: ${fmt(total)}đ · TM: ${fmt(data.balance || 0)} + Tín: ${fmt(data.credit || 0)}`;
            if (total < 500000) {
                msg += `\n⚠️ Anh/chị kiểm tra số dư thẻ hoặc nạp thêm tiền giúp em để tránh gián đoạn nha!`;
            }
        } else {
            msg += `   Số dư: chưa tải được`;
        }
    }
    msg += `\n\n${SEP}\n`;
    msg += `🎯 Mục tiêu: ${targetRev > 0 ? fmt(targetRev) + 'đ doanh thu' : 'chưa đặt doanh thu'} | ${targetAdsPct > 0 ? bgFmtPct(targetAdsPct) + ' Ads' : 'chưa đặt Ads'}\n`;
    msg += `🔮 Dự kiến tháng: ${fmt(forecastRev)}đ | ${forecastAdsPct === null ? 'chưa đủ dữ liệu Ads' : bgFmtPct(forecastAdsPct) + ' Ads'}\n\n`;
    const currencyNote = bgCurrencyReportNote(data);
    if (currencyNote) msg += `${currencyNote}\n\n`;
    msg += `📌 NHẬN XÉT VẬN HÀNH\n`;
    bgBuildReportInsight({
        ydRev, ydCost, ydOrd: yd.orders || 0,
        w7Rev, w7Cost, w7Ord: w7.orders || 0,
        moRev, moCost, moOrd: mo.orders || 0,
        forecastRev, targetRev, targetAdsPct, monthStr, sevenDayWindow, fmt
    }).forEach(line => {
        msg += line.startsWith('Hướng xử lý')
            ? `\n${line}\n`
            : `   • ${line}\n`;
    });
    if (cfg.scheduledReportNote) msg += `\n📌 ${cfg.scheduledReportNote}\n`;
    msg += `\n${bgFriendlyReportFooter(shopName, forecastRev)}`;
    return msg;
}

function bgGetFetchBudgetMs(customTimeoutMs) {
    const n = Number(customTimeoutMs);
    if (Number.isFinite(n) && n > 0) return Math.max(20000, n);
    return 45000;
}

function bgRemainingMs(deadlineAt) {
    return Math.max(0, deadlineAt - Date.now());
}

function bgAllocateTimeout(deadlineAt, preferredMs, minMs = 3000) {
    const remaining = bgRemainingMs(deadlineAt);
    if (remaining <= 1500) return 0;
    return Math.max(minMs, Math.min(preferredMs, Math.max(1500, remaining - 250)));
}

async function bgFetchJsonWithTimeout(url, options = {}, timeoutMs = 10000, label = '') {
    if (!timeoutMs || timeoutMs <= 0) {
        return { _timeout: true, _label: label || url, _reason: 'deadline_exceeded' };
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timer = null;
    try {
        const fetchPromise = fetch(url, {
            ...options,
            signal: controller ? controller.signal : options.signal
        });
        const response = await Promise.race([
            fetchPromise,
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    try { if (controller) controller.abort(); } catch (e) { }
                    const err = new Error(`timeout:${label || url}`);
                    err.name = 'AbortError';
                    reject(err);
                }, timeoutMs);
            })
        ]);
        return await response.json();
    } catch (err) {
        return {
            _timeout: err?.name === 'AbortError',
            _label: label || url,
            _reason: err?.message || 'fetch_failed'
        };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

const BG_ADS_OVERVIEW_QUERY_LIST = ['cost', 'onsite_roi2_shopping_sku', 'cost_per_onsite_roi2_shopping_sku', 'onsite_roi2_shopping_value', 'onsite_roi2_shopping'];

function bgBuildAdsOverviewBody(startDate, endDate) {
    return {
        query_list: BG_ADS_OVERVIEW_QUERY_LIST,
        start_time: startDate,
        end_time: endDate,
        campaign_shop_automation_type: 2,
        external_type_list: ['307', '304', '305']
    };
}

function bgParseAdsOverviewPayload(payload, defaultCurrency = '') {
    const s = payload?.data?.statistics || payload?.statistics || {};
    const costRaw = s.cost;
    const gmvRaw = s.onsite_roi2_shopping_value;
    const cost = bgMoneyAmount(costRaw);
    const orders = Number(s.onsite_roi2_shopping_sku || 0);
    const gmv = bgMoneyAmount(gmvRaw);
    const roi = Number.isFinite(parseFloat(s.onsite_roi2_shopping))
        ? parseFloat(s.onsite_roi2_shopping)
        : (cost > 0 ? parseFloat((gmv / cost).toFixed(2)) : 0);
    const currency = bgCurrencyCode(
        bgMoneyCurrency(costRaw, '') ||
        bgMoneyCurrency(gmvRaw, '') ||
        s.currency ||
        s.currency_code ||
        s.currencyCode ||
        payload?.data?.currency ||
        payload?.currency ||
        defaultCurrency ||
        '',
        ''
    );
    return {
        cost,
        orders,
        gmv,
        roi,
        cpo: Number(s.cost_per_onsite_roi2_shopping_sku || 0),
        ...(currency ? { currency } : {})
    };
}

async function bgFetchAdsOverviewRange(url, headers, startDate, endDate, timeoutMs, label, defaultCurrency = '') {
    const body = JSON.stringify(bgBuildAdsOverviewBody(startDate, endDate));
    const payload = await bgFetchJsonWithTimeout(
        url,
        { method: 'POST', headers, credentials: 'include', body },
        timeoutMs,
        label
    );
    if (payload?.code === 0 && payload.data?.statistics) {
        return { ...payload, _parsedAds: bgParseAdsOverviewPayload(payload, defaultCurrency) };
    }
    return payload;
}

function bgIsTikTokApiOk(payload) {
    return payload && Number(payload.code) === 0 && payload.data !== undefined;
}

async function bgCheckSellerSessionAlive(sellerId = '', timeoutMs = 5000) {
    const id = String(sellerId || '').trim();
    if (!id) return false;
    const url = `https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/tt_list?locale=vi&language=vi&oec_seller_id=${encodeURIComponent(id)}`;
    const res = await bgFetchJsonWithTimeout(
        url,
        { method: 'GET', headers: { 'Accept': 'application/json, text/plain, */*' }, credentials: 'include' },
        timeoutMs,
        `seller_session_check:${id}`
    );
    return bgIsTikTokApiOk(res);
}

function bgNum(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

function bgExtractPaymentAccountMeta(paymentAccountJson = null) {
    if (!paymentAccountJson || Number(paymentAccountJson.code) !== 0 || !paymentAccountJson.data) return {};
    const d = paymentAccountJson.data || {};
    return {
        paId: String(d.pa_info?.pa_id || d.pa_id || d.pa_info_list?.[0]?.pa_id || ''),
        bcId: String(d.bc_info_vo?.id || d.bc_id || ''),
        currency: d.currency_format?.code || d.adv_info_vo?.currency || d.pa_info?.pa_currency_list?.[0] || 'VND'
    };
}

function bgPaymentContext(aadvid, meta = {}) {
    const ctx = { platform: 1, adv_id: String(aadvid || '') };
    if (meta.paId) ctx.pa_id = String(meta.paId);
    if (meta.bcId) ctx.bc_id = String(meta.bcId);
    return ctx;
}

function bgParsePaymentSummaryBalance(summaryJson = null) {
    if (!summaryJson || Number(summaryJson.code) !== 0 || !summaryJson.data) return null;
    const d = summaryJson.data || {};
    const full = d.adv_full_balance || d.pa_full_balance || {};
    const creditBlock = d.adv_ad_credit || full.sum_credit_balance || full.wallet_credit_balance || {};
    const cash = bgNum(
        full.sum_cash_balance?.valid_amount ||
        full.wallet_prepay_balance?.valid_amount ||
        full.sum_prepay_balance?.valid_amount ||
        full.sum_total_balance?.valid_amount ||
        d.mixed_amount?.adv_dashboard_amount_v2?.amount ||
        d.mixed_amount?.adv_ad_credit_and_cash_valid_amount?.amount ||
        0
    );
    const credit = bgNum(
        creditBlock.total_valid_amount ||
        creditBlock.valid_amount ||
        full.sum_grant_balance?.valid_amount ||
        full.sum_credit_balance?.valid_amount ||
        0
    );
    return {
        balance: cash,
        credit,
        currency: d.adv_full_balance?.sum_cash_balance?.currency?.currency ||
            d.pa_full_balance?.sum_cash_balance?.currency?.currency ||
            d.adv_ad_credit?.currency_format?.currency ||
            d.mixed_amount?.adv_dashboard_amount_v2?.currency?.currency ||
            'VND'
    };
}

function bgPostpayUsedPct(row = {}) {
    const threshold = bgNum(row.threshold);
    if (threshold <= 0) return 0;
    return Math.max(0, Math.round((bgNum(row.thresholdSpent) / threshold) * 100));
}

function bgAdsCashTotal(row = {}) {
    return Math.max(0, bgNum(row.balance) + bgNum(row.credit));
}

function bgParseAdsAccountFinanceInfo({ balanceJson = null, paymentSummaryJson = null, dueDateJson = null, billingJson = null, paymentAccountJson = null } = {}) {
    const info = {};
    const isApiOk = (payload) => payload && Number(payload.code) === 0;
    const summaryBalance = bgParsePaymentSummaryBalance(paymentSummaryJson);
    if (summaryBalance) {
        info._balanceLoaded = true;
        info.balance = summaryBalance.balance;
        info.credit = summaryBalance.credit;
        info.currency = summaryBalance.currency || 'VND';
    } else if (isApiOk(balanceJson) && balanceJson.data) {
        const d = balanceJson.data;
        info._balanceLoaded = true;
        info.balance = Number(d.cash_balance_valid || d.valid_account_balance || d.cash_balance || d.available_cash_balance || 0);
        info.credit = Number(d.ad_credit_valid || d.cashback_coupon_total_balance || d.ad_credit_balance || d.credit_balance || 0);
        info.currency = d.currency || d.currency_code || 'VND';
    } else {
        info._balanceLoaded = false;
    }

    if (isApiOk(dueDateJson)) {
        info._dueDateLoaded = true;
        const item = dueDateJson.data?.due_date_items?.[0];
        if (item) {
            info.threshold = Number(item.bill_balance) || 0;
            info.thresholdSpent = Number(item.current_cost) || 0;
        }
    } else {
        info._dueDateLoaded = false;
    }

    const billingData = isApiOk(billingJson) ? billingJson.data : null;
    const paymentData = isApiOk(paymentAccountJson) ? paymentAccountJson.data : null;
    const opts = billingData?.current_billing_option ||
        billingData?.billing_options ||
        paymentData?.billing_options ||
        paymentData?.current_billing_option ||
        [];
    info._billingLoaded = !!(billingData || paymentData);
    if (opts.length > 0) {
        info.billingType = opts[0].pay_method_type || 0;
        if (info.billingType === 2 && opts[0].threshold_payment_info) {
            info.threshold = Number(opts[0].threshold_payment_info.threshold_amount) || info.threshold || 0;
            info.thresholdSpent = Number(opts[0].threshold_payment_info.current_order_amount) || info.thresholdSpent || 0;
        }
        if (!info.billingType && opts[0].threshold_payment_info) info.billingType = 2;
    }

    if (info.threshold > 0) info.billingType = 2;
    else if ((info.billingType === 0 || !info.billingType) && (info.balance > 0 || info.credit > 0)) {
        info.billingType = 1;
    }
    info._accountInfoLoaded = !!(info._balanceLoaded || info._billingLoaded || info._dueDateLoaded);
    return info;
}

function bgApplyAdsAccountFinanceInfo(target, info = {}) {
    if (!target || !info) return target;
    if (info._balanceLoaded) {
        target.balance = info.balance || 0;
        target.credit = info.credit || 0;
        target.currency = info.currency || target.currency || 'VND';
    }
    if (info._billingLoaded && info.billingType) {
        target.billingType = info.billingType;
    }
    if (info._dueDateLoaded || (info.threshold || 0) > 0) {
        target.threshold = info.threshold || target.threshold || 0;
        target.thresholdSpent = info.thresholdSpent || target.thresholdSpent || 0;
    }
    target._balanceLoaded = !!(target._balanceLoaded || info._balanceLoaded);
    target._billingLoaded = !!(target._billingLoaded || info._billingLoaded);
    target._dueDateLoaded = !!(target._dueDateLoaded || info._dueDateLoaded);
    target._accountInfoLoaded = !!(target._accountInfoLoaded || info._accountInfoLoaded);
    if (target.threshold > 0) target.billingType = 2;
    else if ((target.billingType === 0 || !target.billingType) && (target.balance > 0 || target.credit > 0)) {
        target.billingType = 1;
    }
    return target;
}

async function bgFetchAdsAccountFinanceInfo(aadvid, headers = {}, timeoutMs = 12000, labelPrefix = 'account') {
    const encoded = encodeURIComponent(aadvid);
    const csrf = await bgGetCsrfTokenForUrl('https://ads.tiktok.com');
    const commonHeaders = {
        'Accept': 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        ...(csrf ? { 'x-csrftoken': csrf } : {}),
        ...headers
    };
    const balanceUrl = `https://ads.tiktok.com/api/v3/i18n/statistics/transaction/balance/query/?aadvid=${encoded}&source=3&req_src=bidding`;
    const dueDateUrl = `https://ads.tiktok.com/pa/api/common/show/payment/query_due_date?aadvid=${encoded}`;
    const billingUrl = `https://ads.tiktok.com/pa/api/common/query/payment/query_available_billing_options?aadvid=${encoded}`;
    const paymentAccountUrl = `https://ads.tiktok.com/pa/api/spider/query_payment_account`;
    const paymentAccountRes = await bgFetchJsonWithTimeout(paymentAccountUrl, {
        method: 'POST',
        headers: { ...commonHeaders, 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
        body: JSON.stringify({ module_list: [0, 3], Context: bgPaymentContext(aadvid) })
    }, timeoutMs, `${labelPrefix}:payment_account:${aadvid}`);
    const meta = bgExtractPaymentAccountMeta(paymentAccountRes);
    const context = bgPaymentContext(aadvid, meta);
    const paymentSummaryUrl = `https://ads.tiktok.com/pa/api/common/query/payment/query_payment_summary`;
    const summaryBody = meta.paId ? JSON.stringify({
        adv_id: String(aadvid),
        pa_id: meta.paId,
        currency: meta.currency || 'VND',
        display_option: [1],
        options: [7, 11, 13],
        Context: context
    }) : null;
    const [balanceRes, dueDateRes, billingRes, paymentSummaryRes] = await Promise.allSettled([
        bgFetchJsonWithTimeout(balanceUrl, { headers: commonHeaders, credentials: 'include' }, timeoutMs, `${labelPrefix}:balance:${aadvid}`),
        bgFetchJsonWithTimeout(dueDateUrl, { method: 'POST', headers: { ...commonHeaders, 'X-Requested-With': 'XMLHttpRequest' }, credentials: 'include', body: JSON.stringify({ Context: context }) }, timeoutMs, `${labelPrefix}:duedate:${aadvid}`),
        bgFetchJsonWithTimeout(billingUrl, { method: 'POST', headers: { ...commonHeaders, 'X-Requested-With': 'XMLHttpRequest' }, credentials: 'include', body: JSON.stringify({ Context: context }) }, timeoutMs, `${labelPrefix}:billing_options:${aadvid}`),
        summaryBody ? bgFetchJsonWithTimeout(paymentSummaryUrl, { method: 'POST', headers: { ...commonHeaders, 'X-Requested-With': 'XMLHttpRequest' }, credentials: 'include', body: summaryBody }, timeoutMs, `${labelPrefix}:payment_summary:${aadvid}`) : Promise.resolve(null)
    ]);
    return bgParseAdsAccountFinanceInfo({
        balanceJson: balanceRes.status === 'fulfilled' ? balanceRes.value : null,
        dueDateJson: dueDateRes.status === 'fulfilled' ? dueDateRes.value : null,
        billingJson: billingRes.status === 'fulfilled' ? billingRes.value : null,
        paymentAccountJson: paymentAccountRes,
        paymentSummaryJson: paymentSummaryRes.status === 'fulfilled' ? paymentSummaryRes.value : null
    });
}

async function bgFetchBalanceApiPayload(aadvid, labelPrefix = 'balance_api') {
    const encoded = encodeURIComponent(aadvid);
    const csrf = await bgGetCsrfTokenForUrl('https://ads.tiktok.com');
    const hdrs = { 
        'Accept': 'application/json', 
        'Content-Type': 'application/json', 
        'X-Requested-With': 'XMLHttpRequest',
        ...(csrf ? { 'x-csrftoken': csrf } : {})
    };
    const balanceUrl = `https://ads.tiktok.com/api/v3/i18n/statistics/transaction/balance/query/?aadvid=${encoded}&source=3&req_src=bidding`;
    const billingUrl = `https://ads.tiktok.com/pa/api/common/query/payment/query_available_billing_options?aadvid=${encoded}`;
    const dueDateUrl = `https://ads.tiktok.com/pa/api/common/show/payment/query_due_date?aadvid=${encoded}`;
    const paymentAccountUrl = `https://ads.tiktok.com/pa/api/spider/query_payment_account`;
    const paymentAccountJson = await bgFetchJsonWithTimeout(paymentAccountUrl, {
        method: 'POST',
        credentials: 'include',
        headers: hdrs,
        body: JSON.stringify({ module_list: [0, 3], Context: bgPaymentContext(aadvid) })
    }, 12000, `${labelPrefix}:payment_account:${aadvid}`);
    const paymentMeta = bgExtractPaymentAccountMeta(paymentAccountJson);
    const paymentContext = bgPaymentContext(aadvid, paymentMeta);
    const paymentSummaryUrl = `https://ads.tiktok.com/pa/api/common/query/payment/query_payment_summary`;
    const paymentSummaryBody = paymentMeta.paId ? JSON.stringify({
        adv_id: String(aadvid),
        pa_id: paymentMeta.paId,
        currency: paymentMeta.currency || 'VND',
        display_option: [1],
        options: [7, 11, 13],
        Context: paymentContext
    }) : null;

    const [balanceResult, billingResult, dueDateResult, paymentSummaryResult] = await Promise.allSettled([
        bgFetchJsonWithTimeout(balanceUrl, { credentials: 'include', headers: { 'Accept': 'application/json', ...(csrf ? { 'x-csrftoken': csrf } : {}) } }, 12000, `${labelPrefix}:balance:${aadvid}`),
        bgFetchJsonWithTimeout(billingUrl, {
            method: 'POST',
            credentials: 'include',
            headers: hdrs,
            body: JSON.stringify({ Context: paymentContext })
        }, 12000, `${labelPrefix}:billing:${aadvid}`),
        bgFetchJsonWithTimeout(dueDateUrl, {
            method: 'POST',
            credentials: 'include',
            headers: hdrs,
            body: JSON.stringify({ Context: paymentContext })
        }, 12000, `${labelPrefix}:duedate:${aadvid}`),
        paymentSummaryBody ? bgFetchJsonWithTimeout(paymentSummaryUrl, {
            method: 'POST',
            credentials: 'include',
            headers: hdrs,
            body: paymentSummaryBody
        }, 12000, `${labelPrefix}:payment_summary:${aadvid}`) : Promise.resolve(null)
    ]);

    const balanceJson = balanceResult.status === 'fulfilled' ? balanceResult.value : null;
    const billingJson = billingResult.status === 'fulfilled' ? billingResult.value : null;
    const dueDateJson = dueDateResult.status === 'fulfilled' ? dueDateResult.value : null;
    const paymentSummaryJson = paymentSummaryResult.status === 'fulfilled' ? paymentSummaryResult.value : null;
    const summaryBalance = bgParsePaymentSummaryBalance(paymentSummaryJson);
    let result = {};

    if (balanceJson?.code === 0) {
        result = balanceJson;
        console.log('[Stonk BG] Balance OK');
    } else {
        result.error = 'balance_fail';
        console.error('[Stonk BG] Balance FAILED:', balanceJson || balanceResult.reason?.message);
    }
    if (summaryBalance) {
        result.code = 0;
        result.msg = result.msg || 'Success';
        result.data = {
            ...(result.data || {}),
            cash_balance_valid: summaryBalance.balance,
            valid_account_balance: summaryBalance.balance,
            ad_credit_valid: summaryBalance.credit,
            cashback_coupon_total_balance: summaryBalance.credit,
            currency: summaryBalance.currency || 'VND'
        };
        delete result.error;
        console.log('[Stonk BG] Payment summary balance OK:', summaryBalance);
    }

    console.log('[Stonk BG] Billing options response:', JSON.stringify({ code: billingJson?.code, msg: billingJson?.msg }));
    if (billingJson?.code === 0 && billingJson.data) {
        const opts = billingJson.data.current_billing_option || billingJson.data.billing_options || [];
        const payType = opts.length > 0 ? opts[0].pay_method_type : 0;
        result.billingType = payType;
        console.log('[Stonk BG] Billing type:', payType, payType === 2 ? 'POSTPAY' : 'PREPAID');
    } else if (paymentAccountJson?.code === 0 && paymentAccountJson.data) {
        const opts = paymentAccountJson.data.billing_options || paymentAccountJson.data.current_billing_option || [];
        const payType = opts.length > 0 ? opts[0].pay_method_type : 0;
        result.billingType = payType;
    }

    console.log('[Stonk BG] DueDate response:', JSON.stringify({ code: dueDateJson?.code, hasItems: !!(dueDateJson?.data?.due_date_items?.length) }));
    if (dueDateJson?.code === 0 && dueDateJson.data?.due_date_items?.length > 0) {
        const item = dueDateJson.data.due_date_items[0];
        result.postpay = {
            threshold: Number(item.bill_balance) || 0,
            currentCost: Number(item.current_cost) || 0,
            payMethod: item.pay_method,
            currency: item.currency?.currency || 'VND',
            endDate: item.end_date
        };
        console.log('[Stonk BG] POSTPAY threshold:', result.postpay);
    }

    return result;
}

// ===== BG MULTI-ACCOUNT ADS MERGE =====
// Fetch tuần tự từng TK phụ (ads_accounts) và cộng tổng 4 period Ads vào data chính.
// Chỉ cộng Ads — shop revenue/orders giữ nguyên.
async function bgMergeExtraAdsAccounts(shop, mainData, customTimeoutMs = null, deadlineAt = 0) {
    const mainAadvid = String(shop.aadvid || '');
    const extraAccounts = (shop.ads_accounts || [])
        .filter(a => a.aadvid && String(a.aadvid) !== mainAadvid && a.enabled !== false);

    if (extraAccounts.length === 0) return mainData;

    console.log(`[Stonk BG] "${shop.name}" có ${extraAccounts.length} TK phụ, fetch Ads tuần tự...`);
    const merged = { ...mainData };
    const extraTimeoutMs = customTimeoutMs ? Math.max(15000, Math.floor(customTimeoutMs * 0.6)) : null;

    const addAds = (field, src) => {
        if (!src || !src[field]) return;
        if (!merged[field]) merged[field] = { cost: 0, gmv: 0, orders: 0, roi: 0 };
        merged[field].cost = (merged[field].cost || 0) + (src[field].cost || 0);
        merged[field].gmv = (merged[field].gmv || 0) + (src[field].gmv || 0);
        merged[field].orders = (merged[field].orders || 0) + (src[field].orders || 0);
    };

    for (const acc of extraAccounts) {
        const remainingMs = deadlineAt ? bgRemainingMs(deadlineAt) : Number.MAX_SAFE_INTEGER;
        if (deadlineAt && remainingMs < 30000) {
            merged._warnExtraAds = `Bỏ ${extraAccounts.length - extraAccounts.indexOf(acc)} TK Ads phụ do gần hết ngân sách 180 giây`;
            break;
        }
        try {
            // executeCompleteShopFetch dùng globalFetchLock → tự động tuần tự, không xung đột cookie
            const accountTimeoutMs = deadlineAt
                ? Math.min(extraTimeoutMs || 45000, Math.max(20000, remainingMs - 10000))
                : extraTimeoutMs;
            const res = await executeCompleteShopFetch({
                name: shop.name,
                aadvid: acc.aadvid,
                adsCurrency: acc.currency || acc.currency_code || acc.currencyCode || shop.adsCurrency || '',
                adsTimezone: acc.timezone || acc.adsTimezone || acc.adTimezone || shop.adsTimezone || '',
                adsDateLagDays: acc.adsDateLagDays ?? acc.dateLagDays ?? shop.adsDateLagDays ?? '',
                oec_seller_id: shop.oec_seller_id,
                seller_id: shop.seller_id,
                bc_id: acc.bc_id || shop.bc_id,
                cookies: shop.cookies,
                source_username: shop.source_username,
                source_shop_key: shop.source_shop_key,
                canonical_shop_id: shop.canonical_shop_id,
                cookieFingerprint: shop.cookieFingerprint,
                cookieUpdatedAt: shop.cookieUpdatedAt
            }, accountTimeoutMs, false, { needDailyAds: false, needCampaigns: false, needAccountInfo: false, needShopUnifiedOrders: false });
            if (!res || res.status !== 'ok') {
                console.warn(`[Stonk BG] TK phụ ${acc.aadvid}: lỗi fetch, bỏ qua`);
                continue;
            }
            addAds('adsToday', res);
            addAds('adsYesterday', res);
            addAds('ads7d', res);
            addAds('adsMonth', res);
            // Số dư/ngưỡng chỉ lấy từ TK chính; TK phụ chỉ cộng Ads metrics.
            console.log(`[Stonk BG] ✅ Cộng TK phụ "${acc.label || acc.aadvid}": hôm nay=${res.adsToday?.cost || 0}, tháng=${res.adsMonth?.cost || 0}`);
        } catch (e) {
            console.warn(`[Stonk BG] TK phụ ${acc.aadvid}: exception, bỏ qua —`, e.message);
        }
    }

    ['adsToday', 'adsYesterday', 'ads7d', 'adsMonth'].forEach(field => {
        if (merged[field] && merged[field].cost > 0) {
            merged[field].roi = parseFloat((merged[field].gmv / merged[field].cost).toFixed(2));
        }
    });

    merged._multiAccount = true;
    return merged;
}

// === HẬU CẦN TẢI DỮ LIỆU TUẦN TỰ (GLOBAL LOCK) ===
let globalFetchLock = Promise.resolve();
// Đếm số lượt manual fetch đang hoạt động (>0 = scheduler nên chờ)
let _manualFetchCount = 0;

async function executeCompleteShopFetch(shop, customTimeoutMs = null, isManual = false, fetchOptions = {}) {
    const aadvid = shop.aadvid;
    console.log(`[Stonk BG] ➕ Đưa shop ${shop.name} vào hàng đợi fetch tuần tự... (manual=${isManual})`);

    // Nếu là manual fetch: tăng biến đếm để block scheduler
    if (isManual) _manualFetchCount++;

    // Xếp hàng: Phải đợi các shop trước hoàn thành mới được chạy
    const result = await (globalFetchLock = globalFetchLock.then(async () => {
        return await _internalAtomicFetch(shop, customTimeoutMs, fetchOptions);
    }).catch(e => {
        console.error(`[Stonk BG] ❌ Lỗi trong hàng đợi fetch:`, e);
        return { status: 'error', error: e.message, aadvid };
    }));

    // Giải phóng manual lock
    if (isManual) _manualFetchCount = Math.max(0, _manualFetchCount - 1);

    return result;
}

async function _internalAtomicFetch(shop, customTimeoutMs, fetchOptions = {}) {
    let activeShop = await bgRefreshShopCookiesFromServer(shop, { force: false, reason: 'complete_fetch' });
    let aadvid = activeShop.aadvid;
    let cookies = activeShop.cookies || [];
    let sellerId = activeShop.oec_seller_id || activeShop.seller_id || '';
    let attempt = 0;
    const maxAttempts = 2;
    const sourceAdsCurrency = bgInferAdsCurrency(activeShop, '');
    const sourceAdsTimezone = bgInferAdsTimezone(activeShop, '');
    const sourceAdsDateLagDays = bgInferAdsDateLagDays(activeShop, null);
    let result = { shopName: activeShop.name || aadvid, aadvid, sellerId, fetchedAt: Date.now(), ...(sourceAdsCurrency ? { adsCurrency: sourceAdsCurrency } : {}), ...(sourceAdsTimezone ? { adsTimezone: sourceAdsTimezone } : {}), adsDateLagDays: sourceAdsDateLagDays };
    const totalBudgetMs = bgGetFetchBudgetMs(customTimeoutMs);
    const shopDeadlineAt = Date.now() + totalBudgetMs;
    const hasMeaningfulData = (r) => (r.today?.revenue > 0) || (r.yesterday?.revenue > 0) ||
        (r.monthly?.revenue > 0) ||
        (r.adsToday?.cost > 0) || (r.adsYesterday?.cost > 0) ||
        (r.ads7d?.cost > 0) || (r.adsMonth?.cost > 0);
    const finishWithCurrentResult = (message) => {
        const finalResult = { ...result, fetchedAt: Date.now(), aadvid, sellerId };
        if (hasMeaningfulData(finalResult)) {
            finalResult.status = 'ok';
            finalResult._fetchTimedOut = true;
            finalResult._warn = finalResult._warn ? `${finalResult._warn} | ${message}` : message;
            return finalResult;
        }
        return { ...finalResult, status: 'error', error: message };
	    };

	    console.log(`[Stonk BG] 🔒 Bắt đầu tải Shop: ${activeShop.name} (SellerID: ${sellerId})`);
	    const releaseCookieLease = await bgAcquireCookieMutationLease('complete_shop_fetch', activeShop);
	    try {
	    while (attempt < maxAttempts) {
        attempt++;
        try {
            aadvid = activeShop.aadvid;
            cookies = activeShop.cookies || [];
            sellerId = activeShop.oec_seller_id || activeShop.seller_id || '';
            const attemptAdsCurrency = bgInferAdsCurrency(activeShop, sourceAdsCurrency);
            const attemptAdsTimezone = bgInferAdsTimezone(activeShop, sourceAdsTimezone);
            const attemptAdsDateLagDays = bgInferAdsDateLagDays(activeShop, sourceAdsDateLagDays);
            if (attemptAdsCurrency) result.adsCurrency = attemptAdsCurrency;
            if (attemptAdsTimezone) result.adsTimezone = attemptAdsTimezone;
            result.adsDateLagDays = attemptAdsDateLagDays;
            const remainingAtAttemptStart = bgRemainingMs(shopDeadlineAt);
            if (remainingAtAttemptStart <= 5000) {
                return finishWithCurrentResult(`Quá thời gian tải dữ liệu shop (${Math.round(totalBudgetMs / 1000)}s)`);
            }
            const waitTime = Math.min(attempt === 1 ? 600 : 2000, Math.max(0, remainingAtAttemptStart - 4000));
            await new Promise(r => setTimeout(r, waitTime));

	            await cleanTikTokCookies();
	            await applyShopCookies(cookies);

            // Đợi cookie ngấm — 1500ms để đảm bảo browser sync xong trước khi gọi API
            await new Promise(r => setTimeout(r, 1500));

            const hdrs = { 'Accept': 'application/json, text/plain, */*', 'Content-Type': 'application/json', 'x-tt-oec-region': 'VN' };
            const needAccountInfo = fetchOptions.needAccountInfo !== false;
            const statsUrl = `https://seller-vn.tiktok.com/api/v2/insights/seller/shop/overview/performance/stats`;
            // API riêng cho hôm nay + hôm qua (real-time, scenario:2)
            const todayStatsUrl = `https://seller-vn.tiktok.com/api/v2/insights/seller/shop/overview/performance/today/stats?app_name=i18n_ecom_shop&device_platform=web&use_content_type_definition=1&aid=4068&oec_seller_id=${sellerId}&seller_id=${sellerId}&locale=vi-VN&language=vi-VN&timezone_name=Asia%2FHo_Chi_Minh`;
            const unifiedOverviewUrl = sellerId ? `https://seller-vn.tiktok.com/api/v2/insights/seller/unified/query/us_overview_stats?app_name=i18n_ecom_shop&device_platform=web&use_content_type_definition=1&aid=4068&oec_seller_id=${sellerId}&seller_id=${sellerId}&locale=vi-VN&language=vi-VN&timezone_name=Asia%2FHo_Chi_Minh` : null;
            const balUrl = `https://ads.tiktok.com/api/v3/i18n/statistics/transaction/balance/query/?aadvid=${aadvid}&source=3&req_src=bidding`;
            const billingUrl = `https://ads.tiktok.com/pa/api/common/query/payment/query_available_billing_options?aadvid=${aadvid}`;
            const ddUrl = `https://ads.tiktok.com/pa/api/common/show/payment/query_due_date?aadvid=${aadvid}`;
            const adsBase = `https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/stat/post_overview_stat?locale=vi&language=vi&oec_seller_id=${sellerId}&aadvid=${aadvid}`;
            const campUrl = sellerId ? `https://seller-vn.tiktok.com/oec_ads/shopping/v1/oec/stat/post_campaign_list?locale=vi&language=vi&oec_seller_id=${sellerId}&aadvid=${aadvid}` : null;

            const vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
            const todayStr = vnNow.toLocaleDateString('en-CA');
            const ydStr = new Date(vnNow.getTime() - 86400000).toLocaleDateString('en-CA');
            const tomorrowStr = new Date(vnNow.getTime() + 86400000).toLocaleDateString('en-CA');
            const dayB4YdStr = new Date(vnNow.getTime() - 2 * 86400000).toLocaleDateString('en-CA');
	            const mStart = `${vnNow.getFullYear()}-${String(vnNow.getMonth() + 1).padStart(2, '0')}-01`;
	            const d7Start = new Date(vnNow.getTime() - 6 * 86400000).toLocaleDateString('en-CA'); // 7 ngày gồm hôm nay, khớp TikTok Shop Analytics
	            const d7LegacyStart = new Date(vnNow.getTime() - 7 * 86400000).toLocaleDateString('en-CA');
	            const d7CompareStart = new Date(vnNow.getTime() - 13 * 86400000).toLocaleDateString('en-CA');
	            const unifiedReadyTime = new Date(vnNow.getTime() - 3 * 86400000).toLocaleDateString('en-CA');
            const monthElapsedDays = Math.max(1, vnNow.getDate());
            const monthCompareStart = new Date(new Date(mStart + 'T00:00:00+07:00').getTime() - monthElapsedDays * 86400000).toLocaleDateString('en-CA');
            const monthCompareEnd = ydStr;
            const yesterdayInCurrentMonth = ydStr >= mStart;
            const hasShopMonthHistory = ydStr > mStart;
            const adsDateCtx = bgDateContextForOffset(bgParseTimezoneOffsetMinutes(attemptAdsTimezone), new Date(), attemptAdsDateLagDays);
            const adsTodayStr = adsDateCtx.today;
            const adsYdStr = adsDateCtx.yesterday;
            const ads7LegacyStart = adsDateCtx.start7Legacy;
            const adsMonthStart = adsDateCtx.monthStart;
            const adsYesterdayInCurrentMonth = adsYdStr >= adsMonthStart;
            const hasAdsMonthHistory = adsMonthStart <= adsTodayStr;
            result.adsTimezone = adsDateCtx.label;
            result._adsDateRange = { today: adsTodayStr, yesterday: adsYdStr, start7: ads7LegacyStart, monthStart: adsMonthStart, timezone: adsDateCtx.label, lagDays: adsDateCtx.lagDays };
            console.log(`[Stonk BG] Report Ads date ${activeShop.name || aadvid}: today=${adsTodayStr}, yesterday=${adsYdStr}, 7d=${ads7LegacyStart}->${adsTodayStr}, month=${adsMonthStart}->${adsTodayStr} (${adsDateCtx.label}, lag=${adsDateCtx.lagDays}, currency=${attemptAdsCurrency || 'unknown'})`);
            const coreStatsTimeoutMs = bgAllocateTimeout(shopDeadlineAt, Math.min(18000, Math.floor(totalBudgetMs * 0.4)), 8000);
            const accountTimeoutMs = bgAllocateTimeout(shopDeadlineAt, Math.min(12000, Math.floor(totalBudgetMs * 0.25)), 4000);
            const adsTimeoutMs = bgAllocateTimeout(shopDeadlineAt, Math.min(15000, Math.floor(totalBudgetMs * 0.35)), 6000);
            const campaignTimeoutMs = bgAllocateTimeout(shopDeadlineAt, Math.min(15000, Math.floor(totalBudgetMs * 0.3)), 6000);

            // Fetch hôm nay + hôm qua: /today/stats scenario:2 + with_previous_period
            const fetchTodayStats = () => {
                const body = JSON.stringify({ request: { params: [{ time_descriptor: { start: todayStr, end: tomorrowStr + 'T00:00:00', scenario: 2, with_previous_period: true, granularity: '1D' }, stats_types: [1, 10, 11, 12, 20] }] } });
                return bgFetchJsonWithTimeout(todayStatsUrl, { method: 'POST', headers: hdrs, credentials: 'include', body }, coreStatsTimeoutMs, `today_stats:${aadvid}`);
            };

            // Fetch tháng/per-day lịch sử: /stats scenario:10 — LUÔN dùng granularity '1D'
            const fetchStat = (start, end, desc) => {
                const body = JSON.stringify({ request: { params: [{ time_descriptor: { start, end, timezone_offset: 25200, scenario: 10, granularity: '1D' }, stats_types: [1, 10, 12, 20] }] } });
                return bgFetchJsonWithTimeout(statsUrl, { method: 'POST', headers: { ...hdrs, 'x-csrftoken': '' }, credentials: 'include', body }, coreStatsTimeoutMs, `stat:${desc || aadvid}`);
            };

            // Fetch 7 ngày cửa hàng: scenario:4 (=TikTok dashboard) — aggregate 7D + per-day 1D trong 1 call
            const statsUrlWithId = sellerId
                ? `${statsUrl}?app_name=i18n_ecom_shop&device_platform=web&use_content_type_definition=1&aid=4068&oec_seller_id=${sellerId}&seller_id=${sellerId}&locale=vi-VN&language=vi-VN&timezone_name=Asia%2FHo_Chi_Minh`
                : statsUrl;
            const fetchShop7d = (startDate = d7Start, desc = 'shop7d') => {
                const body = JSON.stringify({
                    request: {
                        params: [
                            { time_descriptor: { start: startDate, end: todayStr, timezone_offset: 25200, scenario: 4, granularity: '7D', with_previous_period: true }, stats_types: [1, 4, 7, 10, 11, 12, 13, 14, 15, 20] },
                            { time_descriptor: { start: startDate, end: todayStr, timezone_offset: 25200, scenario: 4, granularity: '1D' }, stats_types: [1, 4, 7, 10, 11, 12, 13, 14, 15, 20] }
                        ]
                    }
                });
                return bgFetchJsonWithTimeout(statsUrlWithId, { method: 'POST', headers: { ...hdrs, 'x-csrftoken': '' }, credentials: 'include', body }, coreStatsTimeoutMs, `${desc}:${aadvid}`);
            };

            // === FETCH THÁNG ===
            // TikTok dùng EXCLUSIVE end: end='ydStr'(Apr5) → data đến Apr4(today-2) ← ĐÚNG
            //                            end='dayB4YdStr'(Apr4) → data đến Apr3(today-3) ← THIẾU 1 NGÀY!
            // 1M aggregate: cho monthly total chính xác (khớp TikTok UI)
            // 1D per-day:   cho dailyStats breakdown (Google Sheets)
            const fetchShopMonth = () => {
                const body = JSON.stringify({
                    request: {
                        params: [
                            { time_descriptor: { start: mStart, end: ydStr, timezone_offset: 25200, scenario: 10, granularity: '1M', with_previous_period: true }, stats_types: [1, 4, 7, 10, 11, 12, 13, 14, 15, 20] },
                            { time_descriptor: { start: mStart, end: ydStr, timezone_offset: 25200, scenario: 10, granularity: '1D' }, stats_types: [1, 4, 7, 10, 11, 12, 13, 14, 15, 20] }
                        ]
                    }
                });
                return bgFetchJsonWithTimeout(statsUrlWithId, { method: 'POST', headers: { ...hdrs, 'x-csrftoken': '' }, credentials: 'include', body }, coreStatsTimeoutMs, `shopMonth:${aadvid}`);
            };

            const fetchAdsAccountInfo = async () => {
                if (!needAccountInfo) return {};
                const retryAccountTimeoutMs = bgAllocateTimeout(shopDeadlineAt, Math.min(15000, Math.floor(totalBudgetMs * 0.25)), 6000);
                return bgFetchAdsAccountFinanceInfo(aadvid, hdrs, retryAccountTimeoutMs, 'report_account_retry');
            };


            const [todayYdRes, stats7Res, stats7LegacyRes, statsMonRes, balRes, ddRes, billingRes, adsTodayRes, adsYdRes, ads7dRes, adsMonRes, campProdRes, campLiveRes] = await Promise.allSettled([
                fetchTodayStats(),                  // hôm nay + hôm qua từ /today/stats
                fetchShop7d(),                     // 7 ngày shop: scenario:4 giống TikTok dashboard (aggregate 7D + per-day 1D)
                fetchShop7d(d7LegacyStart, 'shop7d_legacy'), // fallback khi TikTok chưa nhận cửa sổ today-6
                hasShopMonthHistory ? fetchShopMonth() : Promise.resolve(null), // đầu tháng chưa có khoảng lịch sử hợp lệ
                needAccountInfo ? bgFetchJsonWithTimeout(balUrl, { headers: hdrs, credentials: 'include' }, accountTimeoutMs, `balance:${aadvid}`) : Promise.resolve(null),
                needAccountInfo ? bgFetchJsonWithTimeout(ddUrl, { method: 'POST', headers: { ...hdrs, 'X-Requested-With': 'XMLHttpRequest' }, credentials: 'include', body: JSON.stringify({ Context: { platform: 1, adv_id: aadvid } }) }, accountTimeoutMs, `duedate:${aadvid}`) : Promise.resolve(null),
                needAccountInfo ? bgFetchJsonWithTimeout(billingUrl, { method: 'POST', headers: { ...hdrs, 'X-Requested-With': 'XMLHttpRequest' }, credentials: 'include', body: JSON.stringify({ Context: { platform: 1, adv_id: aadvid } }) }, accountTimeoutMs, `billing:${aadvid}`) : Promise.resolve(null),
	                // Ads API dùng inclusive date range giống TikTok UI: cùng ngày thì start=end.
	                bgFetchAdsOverviewRange(adsBase, hdrs, adsTodayStr, adsTodayStr, adsTimeoutMs, `ads_today:${aadvid}`, attemptAdsCurrency),
	                bgFetchAdsOverviewRange(adsBase, hdrs, adsYdStr, adsYdStr, adsTimeoutMs, `ads_yesterday:${aadvid}`, attemptAdsCurrency),
	                // Ads 7 NGÀY theo date picker Ads TikTok: today-7 → today.
	                bgFetchAdsOverviewRange(adsBase, hdrs, ads7LegacyStart, adsTodayStr, adsTimeoutMs, `ads_7d:${aadvid}`, attemptAdsCurrency),
	                // Ads THÁNG: TikTok Ads hiện đã trả đủ range đến hôm nay.
	                hasAdsMonthHistory ? bgFetchAdsOverviewRange(adsBase, hdrs, adsMonthStart, adsTodayStr, adsTimeoutMs, `ads_month:${aadvid}`, attemptAdsCurrency) : Promise.resolve(null),
	                // Campaigns (Product)
	                (campUrl && fetchOptions.needCampaigns !== false) ? bgFetchJsonWithTimeout(campUrl, { method: 'POST', headers: hdrs, credentials: 'include', body: JSON.stringify({ query_list: ["campaign_target_roi_budget"], campaign_shop_automation_type: 2, campaign_status: ["delivery_ok"], start_time: adsTodayStr, end_time: adsTodayStr, external_type_list: ["307", "304", "305"], page: 1, page_size: 100 }) }, campaignTimeoutMs, `camp_prod:${aadvid}`) : Promise.resolve(null),
	                // Campaigns (LIVE)
	                (campUrl && fetchOptions.needCampaigns !== false) ? bgFetchJsonWithTimeout(campUrl, { method: 'POST', headers: hdrs, credentials: 'include', body: JSON.stringify({ query_list: ["campaign_target_roi_budget"], campaign_shop_automation_type: 2, campaign_status: ["delivery_ok"], start_time: adsTodayStr, end_time: adsTodayStr, external_type_list: ["306"], page: 1, page_size: 100 }) }, campaignTimeoutMs, `camp_live:${aadvid}`) : Promise.resolve(null)
            ]);

            // Parse hôm nay + hôm qua từ /today/stats (1 response chứa cả 2)
            const tyS = todayYdRes.status === 'fulfilled' ? todayYdRes.value : null;
            if (tyS?.code === 0 && tyS.data?.segments) {
                // Gom tất cả timed_stats từ mọi segment
                const allTs = tyS.data.segments.flatMap(seg => seg.timed_stats || []);
                // Hôm nay: entry có start chứa todayStr
                const tdEntry = allTs.find(t => t.start && t.start.startsWith(todayStr));
                // Hôm qua: entry có start chứa ydStr
                const ydEntry = allTs.find(t => t.start && t.start.startsWith(ydStr));
                if (tdEntry) result.today = {
                    revenue: bgMoneyAmount(tdEntry.stats.revenue),
                    currency: bgMoneyCurrency(tdEntry.stats.revenue, bgInferShopCurrency(activeShop)),
                    orders: tdEntry.stats.item_sold_cnt || 0
                };
                if (ydEntry) result.yesterday = {
                    revenue: bgMoneyAmount(ydEntry.stats.revenue),
                    currency: bgMoneyCurrency(ydEntry.stats.revenue, bgInferShopCurrency(activeShop)),
                    orders: ydEntry.stats.item_sold_cnt || 0
                };
                console.log(`[Stonk BG] /today/stats → today=${result.today?.revenue || 0}, yesterday=${result.yesterday?.revenue || 0}`);
            } else {
                console.warn('[Stonk BG] /today/stats failed, code:', tyS?.code, tyS?.message);
            }
            const readShopOrderCount = (stats = {}) => Number(
                stats.main_order_cnt ??
                stats.pay_main_order_cnt ??
                stats.order_cnt ??
                stats.order_count ??
                stats.pay_order_cnt ??
                stats.cl_pay_main_order_cnt ??
                stats.item_sold_cnt ??
                0
            );
            if (result.today && tyS?.code === 0 && tyS.data?.segments) {
                const allTs = tyS.data.segments.flatMap(seg => seg.timed_stats || []);
                const tdEntry = allTs.find(t => t.start && t.start.startsWith(todayStr));
                const ydEntry = allTs.find(t => t.start && t.start.startsWith(ydStr));
                if (tdEntry) result.today.orders = readShopOrderCount(tdEntry.stats);
                if (ydEntry && result.yesterday) result.yesterday.orders = readShopOrderCount(ydEntry.stats);
            }
            const readUnifiedMetric = (raw) => {
                if (raw == null || raw === '') return 0;
                if (typeof raw === 'number') return raw;
                if (typeof raw === 'string' && raw.trim().startsWith('{')) {
                    try {
                        const obj = JSON.parse(raw);
                        return Number(obj.value ?? obj.amount ?? 0);
		                    } catch (_) {
		                        return 0;
		                    }
	                }
	                return Number(raw || 0);
            };
            const parseUnifiedShopStat = (block) => {
                const stat = { revenue: 0, orders: 0, currency: bgInferShopCurrency(activeShop) };
                (Array.isArray(block?.intervals) ? block.intervals : []).forEach(interval => {
                    (Array.isArray(interval?.rows) ? interval.rows : []).forEach(row => {
                        const values = row?.values || {};
                        stat.revenue += readUnifiedMetric(values['4024'] ?? values['4025']); // GMV
                        // us_overview_stats: 4031 = Đơn hàng, 4027 = Số món bán ra, 4035 = Đơn hàng SKU.
                        // 4032/cl_pay_main_order_cnt chỉ là fallback cho một số response hourly trend.
                        stat.orders += readUnifiedMetric(values['4031'] ?? values['4032'] ?? values.cl_pay_main_order_cnt); // Đơn hàng
                    });
                });
                return stat;
            };
	            const fetchUnifiedShopOrders = async () => {
	                if (fetchOptions.needShopUnifiedOrders === false) return null;
	                if (!unifiedOverviewUrl) return null;
	                const metrics = [
	                    { metric_id: 4024, metric_type: 201, abilities: [{ ability_code: 'CompareAbility' }] },
	                    { metric_id: 4031, metric_type: 1, abilities: [{ ability_code: 'CompareAbility' }] }
	                ];
	                const condition = (start, end, compareStart, compareEnd) => ({
	                    query_time: { start, end, timezone_offset: 25200 },
	                    compare_to_time: { start: compareStart, end: compareEnd },
	                    date_completion: { enabled: true, granularity: 0 },
	                    where_filter: { ready_time: { value_list: [unifiedReadyTime] } },
	                    group_by: [],
	                    metrics
	                });
	                const requests = [
	                    ['today', condition(todayStr, todayStr, ydStr, ydStr)],
	                    ['yesterday', condition(ydStr, ydStr, dayB4YdStr, dayB4YdStr)],
	                    ['7d', condition(d7Start, todayStr, d7CompareStart, d7LegacyStart)],
	                    ['month', condition(mStart, todayStr, monthCompareStart, monthCompareEnd)]
	                ];
	                const timeoutMs = Math.min(5000, coreStatsTimeoutMs);
	                const settled = await Promise.allSettled(requests.map(([label, queryCondition]) => {
	                    const body = JSON.stringify({ query_condition: [queryCondition] });
	                    return bgFetchJsonWithTimeout(unifiedOverviewUrl, { method: 'POST', headers: hdrs, credentials: 'include', body }, timeoutMs, `unified_gmv_orders_${label}:${aadvid}`);
	                }));
	                const data = settled.map((entry, idx) => {
	                    if (entry.status === 'fulfilled' && entry.value?.code === 0 && Array.isArray(entry.value.data)) return entry.value.data[0] || null;
	                    return null;
	                });
	                const failed = settled
	                    .map((entry, idx) => entry.status === 'fulfilled' && entry.value?.code === 0 ? null : requests[idx][0])
	                    .filter(Boolean);
	                return { code: data.some(Boolean) ? 0 : -1, data, _failed: failed, _readyTime: unifiedReadyTime };
	            };
            const unifiedShopOrders = await fetchUnifiedShopOrders();
            let unified7dShopStats = null;
            let unifiedMonthShopStats = null;
            result._shopOrdersSource = 'legacy_shop_overview';
            result._shopOrdersMetric = 'legacy_order_fields_or_item_sold_fallback';
            if (unifiedShopOrders?.code === 0 && Array.isArray(unifiedShopOrders.data)) {
                const uToday = parseUnifiedShopStat(unifiedShopOrders.data[0]);
                const uYesterday = parseUnifiedShopStat(unifiedShopOrders.data[1]);
                const u7d = parseUnifiedShopStat(unifiedShopOrders.data[2]);
                const uMonth = parseUnifiedShopStat(unifiedShopOrders.data[3]);
                if (uToday.revenue > 0 || uToday.orders > 0) result.today = uToday;
                if (uYesterday.revenue > 0 || uYesterday.orders > 0) result.yesterday = uYesterday;
                if (u7d.revenue > 0 || u7d.orders > 0) unified7dShopStats = u7d;
                if (uMonth.revenue > 0 || uMonth.orders > 0) unifiedMonthShopStats = uMonth;
	                result._shopOrdersSource = 'unified_overview_stats';
	                result._shopOrdersMetric = '4024_gmv_4031_orders';
	                result._shopOrdersReadyTime = unifiedShopOrders._readyTime || unifiedReadyTime;
	                if (Array.isArray(unifiedShopOrders._failed) && unifiedShopOrders._failed.length) {
	                    result._warnShopOrdersPartial = `Unified GMV/order thiếu kỳ: ${unifiedShopOrders._failed.join(', ')}`;
	                }
	                console.log(`[Stonk BG] Unified GMV/orders (4024/4031, ready_time=${result._shopOrdersReadyTime}) → today=${uToday.revenue || 0}/${uToday.orders || 0}, yesterday=${uYesterday.revenue || 0}/${uYesterday.orders || 0}, 7d=${u7d.revenue || 0}/${u7d.orders || 0}, month=${uMonth.revenue || 0}/${uMonth.orders || 0}`);
            } else if (fetchOptions.needShopUnifiedOrders !== false) {
                result._warnShopOrders = `Không lấy được unified shop orders (${unifiedShopOrders?._reason || unifiedShopOrders?.message || unifiedShopOrders?.code || 'empty'})`;
                console.warn('[Stonk BG] Unified shop orders failed, fallback legacy shop overview:', unifiedShopOrders);
            }

            result.stats7d = { revenue: 0, orders: 0 };
            const s7 = stats7Res.status === 'fulfilled' ? stats7Res.value : null;
            const s7Legacy = stats7LegacyRes.status === 'fulfilled' ? stats7LegacyRes.value : null;
            const parseShop7dStats = (payload, startDate) => {
                const stat = { revenue: 0, orders: 0, currency: bgInferShopCurrency(activeShop) };
                if (!(payload?.code === 0 && payload.data?.segments)) return stat;
                const seg7d = payload.data.segments.find(seg => seg.time_descriptor?.granularity === '7D');
                const timed7d = Array.isArray(seg7d?.timed_stats) ? seg7d.timed_stats : [];
                const exact7dSeg = timed7d.find(t => String(t.start || '').startsWith(startDate));
                const cur7dSeg = exact7dSeg ||
                    timed7d.slice().sort((a, b) => String(b.start || '').localeCompare(String(a.start || '')))[0];
                if (cur7dSeg) {
                    stat.revenue = bgMoneyAmount(cur7dSeg.stats?.revenue);
                    stat.currency = bgMoneyCurrency(cur7dSeg.stats?.revenue, stat.currency);
                    stat.orders = readShopOrderCount(cur7dSeg.stats);
                }
                const comboRecentRev = (result.today?.revenue || 0) + (result.yesterday?.revenue || 0);
                const comboRecentOrders = (result.today?.orders || 0) + (result.yesterday?.orders || 0);
                const seg1d7 = payload.data.segments.find(seg => seg.time_descriptor?.granularity === '1D');
                const daily7Map = {};
                (Array.isArray(seg1d7?.timed_stats) ? seg1d7.timed_stats : []).forEach(t => {
                    const dateKey = String(t.start || '').substring(0, 10);
                    if (dateKey >= startDate && dateKey <= todayStr) {
                        daily7Map[dateKey] = {
                            revenue: bgMoneyAmount(t.stats?.revenue),
                            currency: bgMoneyCurrency(t.stats?.revenue, stat.currency),
                            orders: readShopOrderCount(t.stats)
                        };
                    }
                });
                if (ydStr >= startDate && result.yesterday) daily7Map[ydStr] = { revenue: result.yesterday.revenue || 0, orders: result.yesterday.orders || 0 };
                if (result.today) daily7Map[todayStr] = { revenue: result.today.revenue || 0, orders: result.today.orders || 0 };
                const daily7Rows = Object.entries(daily7Map).filter(([date]) => date >= startDate && date <= todayStr);
                if (daily7Rows.length > 0) {
                    const daily7Total = daily7Rows.reduce((acc, [, row]) => {
                        acc.revenue += row.revenue || 0;
                        acc.orders += row.orders || 0;
                        return acc;
                    }, { revenue: 0, orders: 0 });
                    const aggregateMissingRecent = (comboRecentRev > 0 && stat.revenue < comboRecentRev) ||
                        (comboRecentOrders > 0 && stat.orders < comboRecentOrders);
	                    if (!exact7dSeg || aggregateMissingRecent || daily7Total.revenue > stat.revenue) {
	                        stat.revenue = daily7Total.revenue;
	                        stat.orders = daily7Total.orders;
	                    }
	                }
	                return stat;
            };
            result.stats7d = parseShop7dStats(s7, d7Start);
            if (!(result.stats7d.revenue > 0 || result.stats7d.orders > 0)) {
                result.stats7d = parseShop7dStats(s7Legacy, d7LegacyStart);
            }
            if (unified7dShopStats) result.stats7d = unified7dShopStats;

            // === PARSE THÁNG ===
            // monthly.revenue/orders: lấy từ 1M aggregate (chính xác, khớp TikTok UI)
            // dailyStats: lấy từ 1D per-day (cho Google Sheets breakdown)
            // end=ydStr → data đến today-2, cộng thêm yesterday + today từ /today/stats
                result.monthly = { revenue: 0, orders: 0, currency: bgInferShopCurrency(activeShop) };

            result.dailyStats = [];
            const mS = statsMonRes.status === 'fulfilled' ? statsMonRes.value : null;
            if (hasShopMonthHistory && mS?.code === 0 && mS.data?.segments) {
                // 1M aggregate: timed_stats[0] = tháng trước, timed_stats[1] = tháng hiện tại đến today-2
                const seg1m = mS.data.segments.find(seg => seg.time_descriptor?.granularity === '1M');
                if (seg1m?.timed_stats) {
                    // Lấy segment của tháng hiện tại (start = mStart)
                    const curMonSeg = seg1m.timed_stats.find(t => (t.start || '').startsWith(mStart)) ||
                        seg1m.timed_stats[seg1m.timed_stats.length - 1];
                    if (curMonSeg) {
                        result.monthly.revenue = bgMoneyAmount(curMonSeg.stats.revenue);
                        result.monthly.currency = bgMoneyCurrency(curMonSeg.stats.revenue, result.monthly.currency);
                        result.monthly.orders = readShopOrderCount(curMonSeg.stats);
                        console.log(`[Stonk BG] 1M aggregate: revenue=${result.monthly.revenue}, start=${curMonSeg.start}`);
                    }
                }
                // 1D per-day: từng ngày từ mStart đến today-2 cho dailyStats
                const seg1d = mS.data.segments.find(seg => seg.time_descriptor?.granularity === '1D');
                if (seg1d?.timed_stats) {
                    seg1d.timed_stats.forEach(t => {
                        const rev = bgMoneyAmount(t.stats.revenue);
                        const ord = readShopOrderCount(t.stats);
                        const dateKey = (t.start || '').substring(0, 10);
                        if (dateKey) result.dailyStats.push({ date: dateKey, revenue: rev, currency: bgMoneyCurrency(t.stats.revenue, result.monthly.currency), orders: ord });
                    });
                }
            } else if (hasShopMonthHistory) {
                console.warn('[Stonk BG] fetchShopMonth failed:', mS?.code, mS?.message);
            } else {
                console.log(`[Stonk BG] Skip month history: start=${mStart}, end=${ydStr}`);
            }
            // Cộng các ngày gần nhất còn nằm trong tháng hiện tại.
            if (yesterdayInCurrentMonth && result.yesterday) {
                result.monthly.revenue += result.yesterday.revenue || 0;
                result.monthly.orders += result.yesterday.orders || 0;
            }
            if (result.today) {
                result.monthly.revenue += result.today.revenue || 0;
                result.monthly.orders += result.today.orders || 0;
            }
            if (unifiedMonthShopStats) result.monthly = unifiedMonthShopStats;
            console.log(`[Stonk BG] Monthly FINAL (history+valid days): revenue=${result.monthly.revenue}, orders=${result.monthly.orders}, dailyDays=${result.dailyStats.length}`);

            // Thêm yesterday và today vào dailyStats (để Google Sheets có đủ data)
            if (yesterdayInCurrentMonth && result.yesterday) result.dailyStats.push({ date: ydStr, revenue: result.yesterday.revenue || 0, orders: result.yesterday.orders || 0 });
            if (result.today) result.dailyStats.push({ date: todayStr, revenue: result.today.revenue || 0, orders: result.today.orders || 0 });
            const seenDates = new Set();
            result.dailyStats = result.dailyStats
                .filter(s => { if (seenDates.has(s.date)) return false; seenDates.add(s.date); return true; })
                .sort((a, b) => a.date.localeCompare(b.date));

            // === DAILY ADS PER-DAY (cho Google Sheets — giống backup) ===
            if (fetchOptions.needDailyAds !== false && result.dailyStats.length > 0) {
                const remainingForDailyAds = bgRemainingMs(shopDeadlineAt);
                if (remainingForDailyAds > 7000) {
                    const dayList = result.dailyStats.map(s => s.date);
                    const dailyAdsTimeoutMs = bgAllocateTimeout(shopDeadlineAt, Math.min(6000, Math.floor(totalBudgetMs * 0.15)), 2500);
                    const dayAdsResults = await Promise.allSettled(
                        dayList.map(day => {
	                            const body = JSON.stringify(bgBuildAdsOverviewBody(day, day));
	                            return bgFetchJsonWithTimeout(
	                                adsBase,
	                                { method: 'POST', headers: { ...hdrs, 'x-csrftoken': '' }, credentials: 'include', body },
	                                dailyAdsTimeoutMs,
                                `daily_ads:${aadvid}:${day}`
                            );
                        })
                    );
                    result.dailyAds = dayList.map((day, i) => {
                        const r = dayAdsResults[i]?.status === 'fulfilled' ? dayAdsResults[i].value : null;
	                        const parsed = r?.code === 0 ? bgParseAdsOverviewPayload(r, attemptAdsCurrency) : {};
	                        return { date: day, cost: parsed.cost || 0, orders: parsed.orders || 0, gmv: parsed.gmv || 0, roi: parsed.roi || 0, currency: parsed.currency || attemptAdsCurrency || '' };
                    });
                    console.log(`[Stonk BG] Daily ads/day: ${result.dailyAds.length} ngày`);
                } else {
                    result._warnDailyAds = 'Bỏ qua daily ads do gần hết ngân sách thời gian';
                }
            }

            // Parse ads hôm nay
            const adsTd = adsTodayRes.status === 'fulfilled' ? adsTodayRes.value : null;
	            if (adsTd?.code === 0 && adsTd.data?.statistics) result.adsToday = adsTd._parsedAds || bgParseAdsOverviewPayload(adsTd, attemptAdsCurrency);
	            // Parse ads hôm qua
	            const adsY = adsYdRes.status === 'fulfilled' ? adsYdRes.value : null;
	            if (adsY?.code === 0 && adsY.data?.statistics) result.adsYesterday = adsY._parsedAds || bgParseAdsOverviewPayload(adsY, attemptAdsCurrency);
	            // Parse ads 7 ngày
	            const ads7d = ads7dRes.status === 'fulfilled' ? ads7dRes.value : null;
	            if (ads7d?.code === 0 && ads7d.data?.statistics) result.ads7d = ads7d._parsedAds || bgParseAdsOverviewPayload(ads7d, attemptAdsCurrency);
            // Parse ads tháng: lịch sử trong tháng + các ngày gần nhất còn hợp lệ trong tháng.
            const adsM = adsMonRes.status === 'fulfilled' ? adsMonRes.value : null;
            let monthCost = 0;
            let monthOrders = 0;
            let monthGmv = 0;
            let monthCurrency = result.adsToday?.currency || result.adsYesterday?.currency || result.ads7d?.currency || '';
            let adsMonthDirectOk = false;
            if (hasAdsMonthHistory && adsM?.code === 0 && adsM.data?.statistics) {
	                const parsedMonthAds = adsM._parsedAds || bgParseAdsOverviewPayload(adsM, attemptAdsCurrency);
	                monthCost = parsedMonthAds.cost || 0;
	                monthOrders = parsedMonthAds.orders || 0;
	                monthGmv = parsedMonthAds.gmv || 0;
	                monthCurrency = parsedMonthAds.currency || monthCurrency;
                adsMonthDirectOk = true;
            } else if (hasAdsMonthHistory) {
                console.warn('[Stonk BG] adsMonth failed:', adsM?.code, adsM?.message);
            }
            if (!adsMonthDirectOk) {
                monthCost += (result.adsToday?.cost || 0) + (adsYesterdayInCurrentMonth ? (result.adsYesterday?.cost || 0) : 0);
                monthOrders += (result.adsToday?.orders || 0) + (adsYesterdayInCurrentMonth ? (result.adsYesterday?.orders || 0) : 0);
                monthGmv += (result.adsToday?.gmv || 0) + (adsYesterdayInCurrentMonth ? (result.adsYesterday?.gmv || 0) : 0);
            }
            result.adsMonth = {
                cost: monthCost,
                orders: monthOrders,
                gmv: monthGmv,
                currency: monthCurrency || attemptAdsCurrency || '',
                roi: monthCost > 0 ? parseFloat((monthGmv / monthCost).toFixed(2)) : 0
            };
            console.log(`[Stonk BG] Ads Month (history+valid days): cost=${result.adsMonth.cost}`);

            // Parse finance from TK chính only. Extra accounts are merged later for Ads metrics only.
            let bal = balRes?.status === 'fulfilled' ? balRes.value : null;
            let dd = ddRes?.status === 'fulfilled' ? ddRes.value : null;
            let bill = billingRes?.status === 'fulfilled' ? billingRes.value : null;
            bgApplyAdsAccountFinanceInfo(result, bgParseAdsAccountFinanceInfo({ balanceJson: bal, dueDateJson: dd, billingJson: bill }));
            if (needAccountInfo) {
                const financeInfo = await bgFetchAdsAccountFinanceInfo(aadvid, hdrs, Math.min(12000, accountTimeoutMs || 12000), 'full_fetch_account_summary');
                bgApplyAdsAccountFinanceInfo(result, financeInfo);
            }

            // Milestone (Total Budget) calculation & Campaign collection (Flattened for Dashboard)
            result.totalBudget = 0;
            result.campaigns = [];
            [campProdRes, campLiveRes].forEach(res => {
                let camp = res?.status === 'fulfilled' ? res.value : null;
                if (camp?.code === 0 && camp.data?.table) {
                    camp.data.table.forEach(c => {
                        result.totalBudget += Number(c.campaign_target_roi_budget || 0);
                        let costVal = Number(c.cost || 0);
                        let gmvVal = Number(c.onsite_roi2_shopping_value || 0);
                        let ordersVal = Number(c.onsite_roi2_shopping_sku || 0);
                        let roiVal = costVal > 0 ? (gmvVal / costVal).toFixed(2) : '0';

                        result.campaigns.push({
                            id: c.campaign_id || c.id || '',
                            name: c.campaign_name || c.name || '',
                            status: c.campaign_primary_status || c.campaign_status || '',
                            cost: costVal,
                            gmv: gmvVal,
                            orders: ordersVal,
                            currency: attemptAdsCurrency || result.adsCurrency || '',
                            roi: roiVal,
                            budget: Number(c.campaign_target_roi_budget || 0),
                            targetRoi: Number(c.template_ad_roas_bid || c.campaign_target_roi || 0),
                            billedCost: Number(c.billed_cost || 0)
                        });
                    });
                }
            });

            const tdRev = result.today?.revenue || 0;
            const ydRev = result.yesterday?.revenue || 0;
            const comboMin = tdRev + ydRev;
            const s7Rev = result.stats7d.revenue;
            const moRev = result.monthly.revenue;
            const sellerSessionOk = [tyS, s7, mS].some(bgIsTikTokApiOk);

            // Kiểm tra nhất quán CHỈ retry nếu có dữ liệu hoàn toàn sai (không block khi store chưa cập nhật)
            let isInconsistent = false;
            if (comboMin > 0 && (s7Rev < comboMin || moRev < comboMin)) { isInconsistent = true; }

            let missingBalanceInfo = needAccountInfo && !result._balanceLoaded;
            let missingThresholdInfo = needAccountInfo && result.billingType === 2 && !result._dueDateLoaded && !(result.threshold > 0);
            const canRetryFullAttempt = () => attempt < maxAttempts && bgRemainingMs(shopDeadlineAt) > 12000;

            // Retry lần 2 nếu inconsistent (TikTok API glitch)
            if (isInconsistent && canRetryFullAttempt()) {
                console.warn(`[Stonk BG] ⚠️ Inconsistent data attempt ${attempt}, retrying...`);
                continue;
            }
            if (missingBalanceInfo || missingThresholdInfo) {
                console.warn(`[Stonk BG] ⚠️ Account info missing after primary fetch for ${shop.name}, retrying account endpoints once...`, {
                    balanceLoaded: result._balanceLoaded,
                    billingLoaded: result._billingLoaded,
                    dueDateLoaded: result._dueDateLoaded,
                    billingType: result.billingType || 0
                });
                await new Promise(r => setTimeout(r, 1200));
                try {
                    const accountRetry = await fetchAdsAccountInfo();
                    if (accountRetry._balanceLoaded) {
                        result.balance = accountRetry.balance || 0;
                        result.credit = accountRetry.credit || 0;
                        result.currency = accountRetry.currency || result.currency || 'VND';
                    }
                    if (accountRetry._billingLoaded && accountRetry.billingType) {
                        result.billingType = accountRetry.billingType;
                    }
                    if (accountRetry._dueDateLoaded || (accountRetry.threshold || 0) > 0) {
                        result.threshold = accountRetry.threshold || result.threshold || 0;
                        result.thresholdSpent = accountRetry.thresholdSpent || result.thresholdSpent || 0;
                    }
                    result._balanceLoaded = !!(result._balanceLoaded || accountRetry._balanceLoaded);
                    result._billingLoaded = !!(result._billingLoaded || accountRetry._billingLoaded);
                    result._dueDateLoaded = !!(result._dueDateLoaded || accountRetry._dueDateLoaded);
                    result._accountInfoLoaded = !!(result._accountInfoLoaded || accountRetry._accountInfoLoaded);
                    if (result.threshold > 0) result.billingType = 2;
                    else if ((result.billingType === 0 || !result.billingType) && (result.balance > 0 || result.credit > 0)) {
                        result.billingType = 1;
                    }
                } catch (retryErr) {
                    console.warn(`[Stonk BG] Account info retry failed for ${shop.name}:`, retryErr.message);
                }
                missingBalanceInfo = needAccountInfo && !result._balanceLoaded;
                missingThresholdInfo = needAccountInfo && result.billingType === 2 && !result._dueDateLoaded && !(result.threshold > 0);
            }
            if ((missingBalanceInfo || missingThresholdInfo) && needAccountInfo && sellerSessionOk && bgRemainingMs(shopDeadlineAt) > 12000) {
                console.warn(`[Stonk BG] Ads account info still missing for ${shop.name}; ads.tiktok.com warmup disabled.`, {
                    balanceLoaded: result._balanceLoaded,
                    billingLoaded: result._billingLoaded,
                    dueDateLoaded: result._dueDateLoaded,
                    billingType: result.billingType || 0
                });
                missingBalanceInfo = needAccountInfo && !result._balanceLoaded;
                missingThresholdInfo = needAccountInfo && result.billingType === 2 && !result._dueDateLoaded && !(result.threshold > 0);
            } else if ((missingBalanceInfo || missingThresholdInfo) && needAccountInfo && !sellerSessionOk) {
                result._warnAccount = 'Seller cookie hết hạn, không retry Ads account';
                console.warn(`[Stonk BG] Seller session also failed for ${shop.name}; skip Ads account retry.`);
            }
            if ((missingBalanceInfo || missingThresholdInfo) && canRetryFullAttempt()) {
                console.warn(`[Stonk BG] ⚠️ Missing account info attempt ${attempt} for ${shop.name}, retrying...`, {
                    balanceLoaded: result._balanceLoaded,
                    billingLoaded: result._billingLoaded,
                    dueDateLoaded: result._dueDateLoaded,
                    billingType: result.billingType || 0
                });
                continue;
            }

	            try {
	                const rateRefresh = await bgRefreshCurrencyRates({ force: false }).catch(() => null);
	                const currencyConfig = rateRefresh?.config || await bgGetCurrencyConfig();
	                result = bgNormalizeReportCurrencyData(result, activeShop, currencyConfig);
	            } catch (currencyErr) {
	                result._warnCurrency = `Không chuẩn hóa được tỷ giá: ${currencyErr?.message || currencyErr}`;
	                console.warn('[Stonk BG] Currency normalization failed:', currencyErr);
	            }

	            // hasAnyData: có ít nhất 1 dữ liệu hợp lệ (shop hoặc ads bất kỳ kỳ)
	            const hasAnyData = (result.today?.revenue > 0) || (result.yesterday?.revenue > 0) ||
	                (result.monthly?.revenue > 0) ||
	                (result.adsToday?.cost > 0) || (result.adsYesterday?.cost > 0) ||
                (result.ads7d?.cost > 0) || (result.adsMonth?.cost > 0);

            if (!hasAnyData) {
                if (attempt < maxAttempts) {
                    const refreshed = await bgRefreshShopCookiesFromServer(activeShop, { force: true, reason: 'complete_fetch_empty_retry' });
                    if (refreshed && refreshed.__cookieRefreshed) {
                        activeShop = refreshed;
                        result = { shopName: activeShop.name || activeShop.aadvid, aadvid: activeShop.aadvid, sellerId: activeShop.oec_seller_id || activeShop.seller_id || '', fetchedAt: Date.now() };
                        console.warn(`[Stonk BG] Cookie cũ không trả dữ liệu, đã nạp cookie mới và retry: ${activeShop.name}`);
                        continue;
                    }
                }
                result.status = 'error';
                result.error = 'Không lấy được dữ liệu — cookie có thể hết hạn';
            } else {
                // Có dữ liệu → OK dù có thể inconsistent một phần (vẫn gửi báo cáo)
                if (isInconsistent) {
                    result._warn = 'Dữ liệu có thể chưa đầy đủ (TikTok API)';
                    console.warn(`[Stonk BG] ⚠️ Sending with partial data for ${shop.name}`);
                }
                if (missingBalanceInfo || missingThresholdInfo) {
                    result._warnAccount = 'Thiếu dữ liệu số dư/ngưỡng ads';
                }
                result.status = 'ok';
            }

            if (result.status === 'ok') {
                const store = await chrome.storage.local.get('stonk_rp_data');
                const rpData = store.stonk_rp_data || {};
                rpData[aadvid] = { ...result, fetchedAt: Date.now(), status: 'ok', _mainAadvid: aadvid };
                await chrome.storage.local.set({ stonk_rp_data: rpData });

                // V56.5.1: Auto-seed bgFetchCache từ mọi nguồn fetch (scheduler, recap, manual)
                // → Dashboard + Report đều dùng được ngay mà không cần gọi API lại (nếu < 5 phút)
                try {
                    const shopKey = activeShop.oec_seller_id || activeShop.seller_id || activeShop.aadvid || aadvid;
                    if (shopKey) {
                        const now = Date.now();
                        const resultSnapshot = { ...result, fetchedAt: now, status: 'ok', _mainAadvid: aadvid };
                        // Seed report cache
                        bgFetchCache[`fetch_shop_report:${shopKey}`] = { data: resultSnapshot, fetchedAt: now };
                        // Seed dashboard cache (subset of report data)
                        bgFetchCache[`fetch_multi_shop:${shopKey}`] = {
                            data: {
                                status: 'ok',
                                shopName: activeShop.name || result.shopName || '',
                                aadvid: aadvid,
                                adAccounts: result.adAccounts || [],
                                balance: result.balance,
                                credit: result.credit,
                                billingType: result.billingType,
                                threshold: result.threshold,
                                thresholdSpent: result.thresholdSpent,
                                dueDate: result.dueDate,
                                totalCost: result.totalCost,
                                totalGmv: result.totalGmv,
                                totalOrders: result.totalOrders,
                                adsCurrency: result.adsCurrency,
                                adsTimezone: result.adsTimezone,
                                adsDateLagDays: result.adsDateLagDays,
                                _adsDateRange: result._adsDateRange,
                                campaigns: result.campaigns || [],
                                campaignCount: (result.campaigns || []).length,
                                shopMeta: result.shopMeta || null,
                                fetchedAt: now,
                                _crossCachedFromExecute: true
                            },
                            fetchedAt: now
                        };
                        console.log(`[Stonk BG] 🔄 Auto-seeded report+dashboard caches for ${activeShop.name || shopKey}`);
                    }
                } catch (cacheErr) {
                    console.warn('[Stonk BG] Cache seed error (non-critical):', cacheErr);
                }
            }

            console.log(`[Stonk BG] 🔓 Hoàn thành & Mở khóa cho shop: ${shop.name}`);
            return result;

        } catch (err) {
            console.error(`[Stonk BG] Fetch failed (Attempt ${attempt}):`, err);
            if (attempt < maxAttempts) {
                const refreshed = await bgRefreshShopCookiesFromServer(activeShop, { force: true, reason: 'complete_fetch_exception_retry' });
                if (refreshed && refreshed.__cookieRefreshed) {
                    activeShop = refreshed;
                    continue;
                }
            }
            if (attempt >= maxAttempts) return { status: 'error', error: err.message, aadvid };
	        }
	    }
	    } finally {
	        releaseCookieLease();
	    }
}

// ===== BG AUTO SEND FUNCTIONS =====

async function bgRpAutoZalo(aadvid, shop, cfg, data) {
    const groupId = cfg.zaloGroupOn !== false ? cfg.groupId : '';
    const userId = cfg.zaloUserOn !== false ? cfg.zaloUserId : '';
    if (!groupId && !userId) {
        await bgRpLog(aadvid, 'zalo', 'error', 'Thiếu Group/User ID Zalo hoặc đang tắt cả hai đích');
        return false;
    }
    const server = bgNormalizeZaloServer(cfg.zaloServer);
    const msg = bgAppendSenderSignature(bgBuildReportMessage(data, cfg, shop.shopRealName || shop.name), await bgGetSenderName());
    try {
        await bgRpLog(aadvid, 'zalo', 'idle', '📤 Đang gửi Zalo...');
        const payload = { message: msg };
        if (groupId) payload.group_id = groupId;
        if (userId) payload.user_id = userId;
        const res = await fetch(bgZaloEndpoint(server, 'send'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const json = await res.json();
        if (json.ok || json.success) {
            await bgRpLog(aadvid, 'zalo', 'success', '✅ Gửi Zalo thành công');
            return true;
        } else {
            await bgRpLog(aadvid, 'zalo', 'error', json.message || json.error || 'Lỗi server Zalo');
            return false;
        }
    } catch (e) {
        await bgRpLog(aadvid, 'zalo', 'error', `Lỗi kết nối: ${e.message}`);
        return false;
    }
}

async function bgRpAutoSheet(aadvid, shop, cfg, data, options = {}) {
    const finish = (ok, error = '', extra = {}) => options.structured ? { ok, error, ...extra } : ok;
    const url = cfg.sheetsUrl || DEFAULT_SHEETS_URL;
    if (!url || !url.includes('script.google.com/macros')) {
        await bgRpLog(aadvid, 'sheet', 'error', 'Thiếu/sai URL Sheets');
        return finish(false, 'Thiếu/sai URL Sheets');
    }
    const shopName = shop.shopRealName || shop.name;
    const vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    const todayStr2 = vnNow.toLocaleDateString('en-CA');
    const ydStr = new Date(vnNow.getTime() - 86400000).toLocaleDateString('en-CA');

    // Account info (gửi một lần như accountDataRow trong Apps Script)
    const isPostpay = data.billingType === 2 || (data.threshold || 0) > 0;
    const accountInfo = {
        billingType: isPostpay ? 'Trả sau' : 'Trả trước',
        balanceTotal: (data.balance || 0) + (data.credit || 0),
        cash: data.balance || 0,
        credit: data.credit || 0,
        threshold: data.threshold || 0,
        thresholdSpent: data.thresholdSpent || 0
    };

    // Ưu tiên dailyStats (per-day cả tháng), fallback về yesterday+today
    let rows = [];
    const dailyStats = data.dailyStats || [];
    const dailyAdsArr = data.dailyAds || [];
    const hasDailyAds = dailyAdsArr.length > 0;
    const dailyAdsMap = {};
    dailyAdsArr.forEach(a => { dailyAdsMap[a.date] = a; });
    const ydAdsCost = data.adsYesterday?.cost || 0;

    if (dailyStats.length > 0) {
        rows = dailyStats
            .filter(s => (s.revenue > 0 || s.orders > 0) && s.date <= todayStr2)
            .map(s => {
                const [y, m, d] = s.date.split('-');
                let adsForDay;
                if (hasDailyAds) {
                    adsForDay = dailyAdsMap[s.date]?.cost || 0;
                } else {
                    adsForDay = (s.date === ydStr) ? ydAdsCost
                        : (s.date === todayStr2) ? (data.adsToday?.cost || 0) : 0;
                }
                return {
                    date: `${d}/${m}/${y}`,
                    revenue: s.revenue,
                    orders: s.orders,
                    adsCost: adsForDay,
                    adsPct: s.revenue > 0 ? parseFloat((adsForDay / s.revenue * 100).toFixed(2)) : 0,
                    ...accountInfo
                };
            });
    } else {
        if (data.yesterday) {
            const [y, m, d] = ydStr.split('-');
            rows.push({ date: `${d}/${m}/${y}`, revenue: data.yesterday.revenue || 0, orders: data.yesterday.orders || 0, adsCost: ydAdsCost, adsPct: data.yesterday.revenue > 0 ? parseFloat((ydAdsCost / data.yesterday.revenue * 100).toFixed(2)) : 0, ...accountInfo });
        }
    }

    if (!rows.length) {
        await bgRpLog(aadvid, 'sheet', 'error', 'Không có dữ liệu để gửi');
        return finish(false, 'Không có dữ liệu để gửi');
    }

    const payload = { shop: shopName, rows };
    try {
        await bgRpLog(aadvid, 'sheet', 'idle', `📊 Đang gửi ${rows.length} dòng lên Sheets...`);
        // Từ SW: dùng redirect:'follow' + application/json — SW bypass CORS tự động
        const result = await bgFetchResponseOnce(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            redirect: 'follow'
        }, Number(options.timeoutMs) || 25000);
        const json = result.json || {};
        const isOk = json.ok === true || json.success === true || (json.rows_written > 0) || (result.status === 200 && !json.error);
        if (isOk) {
            await bgRpLog(aadvid, 'sheet', 'success', `✅ Sheets OK: ${json.rows_written || rows.length} dòng`);
            return finish(true, '', { httpStatus: result.status });
        } else {
            const errDetail = json.error || result.error || `HTTP ${result.status || 0}`;
            await bgRpLog(aadvid, 'sheet', 'error', `Lỗi: ${errDetail}`);
            return finish(false, errDetail, { httpStatus: result.status });
        }
    } catch (e) {
        await bgRpLog(aadvid, 'sheet', 'error', `Lỗi kết nối: ${e.message}`);
        return finish(false, e.message);
    }
}

function bgCurrentMonthDatePrefix() {
    const vnNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    return vnNow.toLocaleDateString('en-CA').slice(0, 7);
}

function bgSumCurrentMonthRows(rows, field) {
    const prefix = bgCurrentMonthDatePrefix();
    return (rows || []).reduce((sum, row) => {
        const date = String(row?.date || '');
        if (!date.startsWith(prefix)) return sum;
        return sum + (Number(row?.[field]) || 0);
    }, 0);
}

function bgBuildSummarySheetPayload(aadvid, shop, cfg, data) {
    const targetRevenue = bgReadMoney(bgConfigTargetRevenue(cfg));
    const targetAdsPct = bgReadPct(bgConfigTargetAdsPct(cfg));
    const monthlyRevenue = Number(data.monthly?.revenue) || bgSumCurrentMonthRows(data.dailyStats, 'revenue') || 0;
    const monthlyAdsCost = Number(data.adsMonth?.cost) || bgSumCurrentMonthRows(data.dailyAds, 'cost') || 0;
    const monthlyOrders = Number(data.monthly?.orders) || bgSumCurrentMonthRows(data.dailyStats, 'orders') || 0;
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

async function bgRpAutoSummarySheet(aadvid, shop, cfg, data, options = {}) {
    const finish = (ok, error = '', extra = {}) => options.structured ? { ok, error, ...extra } : ok;
    const url = cfg.sheetsUrl || DEFAULT_SHEETS_URL;
    if (!url || !url.includes('script.google.com/macros')) {
        await bgRpLog(aadvid, 'summarySheet', 'error', 'Thiếu/sai URL Sheets');
        return finish(false, 'Thiếu/sai URL Sheets');
    }

    const payload = bgBuildSummarySheetPayload(aadvid, shop, cfg, data);
    try {
        await bgRpLog(aadvid, 'summarySheet', 'idle', '📊 Đang gửi Tổng Sheet...');
        const result = await bgFetchResponseOnce(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            redirect: 'follow'
        }, Number(options.timeoutMs) || 25000);
        const json = result.json || {};
        const isOk = json.ok === true || json.success === true || (result.status === 200 && !json.error);
        if (isOk) {
            await bgRpLog(aadvid, 'summarySheet', 'success', '✅ Tổng Sheet OK');
            return finish(true, '', { httpStatus: result.status });
        }
        const errDetail = json.error || result.error || `HTTP ${result.status || 0}`;
        await bgRpLog(aadvid, 'summarySheet', 'error', `Lỗi: ${errDetail}`);
        return finish(false, errDetail, { httpStatus: result.status });
    } catch (e) {
        await bgRpLog(aadvid, 'summarySheet', 'error', `Lỗi kết nối: ${e.message}`);
        return finish(false, e.message);
    }
}

async function bgRpAutoTelegram(aadvid, shop, cfg, data) {
    const token = cfg.tgToken || DEFAULT_TG_TOKEN;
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
        await bgRpLog(aadvid, 'tg', 'idle', '— Tắt hoặc thiếu ID Telegram');
        return false;
    }

    const msg = bgAppendSenderSignature(bgBuildReportMessage(data, cfg, shop.shopRealName || shop.name), await bgGetSenderName());
    let successCount = 0;
    let lastError = '';

    for (const target of targets) {
        const cid = target.chatId;
        const threadId = target.threadId;
        try {
            const payload = { chat_id: cid.trim(), text: msg, parse_mode: 'HTML' };
            if (threadId) {
                const parsedThreadId = Number(threadId);
                if (Number.isFinite(parsedThreadId) && parsedThreadId > 0) payload.message_thread_id = parsedThreadId;
            }
            const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const json = await res.json();
            if (json.ok) {
                successCount++;
            } else {
                lastError = json.description || 'Lỗi API';
            }
        } catch (e) {
            lastError = e.message;
        }
        await new Promise(r => setTimeout(r, 1000)); // Delay chống spam
    }

    if (successCount === targets.length) {
        await bgRpLog(aadvid, 'tg', 'success', `✅ Gửi Telegram thành công (${successCount} mục tiêu)`);
        return true;
    } else if (successCount > 0) {
        await bgRpLog(aadvid, 'tg', 'warn', `⚠️ Telegram chỉ thành công ${successCount}/${targets.length}: ${lastError}`);
        return false;
    } else {
        await bgRpLog(aadvid, 'tg', 'error', `❌ Thất bại: ${lastError}`);
        return false;
    }
}

async function bgFetchShopReport(shop) {
    return executeCompleteShopFetch(shop);
}

// ==============================================
// 24/7 PERSISTENCE: OFFSCREEN MANAGEMENT
// ==============================================
let creatingOffscreen; // A global promise to avoid race conditions creating multiple offscreen documents

async function setupOffscreen() {
    if (!chrome.runtime.getContexts || !chrome.offscreen || !chrome.offscreen.createDocument) {
        console.warn('[Stonk BG] Offscreen API unavailable; skip keep-alive setup.');
        return;
    }
    // Check if offscreen document already exists
    const existingContexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT']
    });

    if (existingContexts.length > 0) {
        return;
    }

    // Create offscreen document
    if (creatingOffscreen) {
        await creatingOffscreen;
    } else {
        creatingOffscreen = chrome.offscreen.createDocument({
            url: 'pages/offscreen.html',
            // AUDIO_PLAYBACK is the most robust reason for 24/7 background persistence
            reasons: ['AUDIO_PLAYBACK'],
            justification: 'Keep service worker alive 24/7 for automated reporting on VPS'
        });
        await creatingOffscreen;
        creatingOffscreen = null;
        console.log('[Stonk BG] Offscreen (Audio) created successfully.');
        await bgLog('system', 'offscreen', 'success', '🔈 Đã kích hoạt Offscreen Audio (Keep Alive 24/7)');
    }
}

function safeSetupOffscreen() {
    try {
        setupOffscreen().catch(err => {
            console.warn('[Stonk BG] Offscreen setup skipped:', err?.message || err);
            creatingOffscreen = null;
        });
    } catch (err) {
        console.warn('[Stonk BG] Offscreen setup unavailable:', err?.message || err);
        creatingOffscreen = null;
    }
}

// Initial setup on startup
chrome.runtime.onStartup.addListener(() => {
    safeSetupOffscreen();
});

// Setup on installation/update
chrome.runtime.onInstalled.addListener(() => {
    safeSetupOffscreen();
    // Ensure alarm is created
    bgEnsureReportAlarm().catch(() => {});
});

// Removed redundant onMessage listener (moved keep_alive_ping to main listener)

// Periodically check if offscreen is still there (e.g. every 5 mins via alarm)
chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === BG_RP_ALARM || alarm.name === BG_RP_CONTINUE_ALARM) {
        safeSetupOffscreen();
    }
});

// Attempt to setup offscreen immediately when this script loads
setTimeout(() => { safeSetupOffscreen(); }, 1000);
importScripts('file_sync_background.js');
