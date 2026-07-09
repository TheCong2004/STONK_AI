(function () {
  const K = {
    cfg: 'stonk_auto_chat_config',
    liveBetaCfg: 'tt_livebeta_config',
    shopIndex: 'stonk_auto_chat_shop_index',
    liveCtx: 'stonk_live_shop_context',
    publicCtx: 'stonk_public_live_context',
    liveProducts: 'stonk_live_dashboard_products',
    pinnedProduct: 'stonk_live_pinned_product',
	    liveRunner: 'stonk_auto_chat_live_runner',
	    comments: 'stonk_live_comments_recent',
	    events: 'stonk_live_events_recent',
	    purchases: 'stonk_live_purchases_visible',
	    decisions: 'stonk_auto_chat_decisions',
	    hostNames: 'stonk_auto_chat_host_names',
	    processLog: 'stonk_auto_chat_process_log',
	    productAiCacheIndex: 'stonk_auto_chat_product_ai_cache_index'
	  };
  const DEFAULT_PUBLIC_LIVE_URL = 'https://www.tiktok.com/@anvatnhatanh.official/live';
  const state = {
    parsedBase: null,
    shopId: '',
    shopName: '',
    hostNames: [],
    running: false,
    startedAt: 0,
    seen: new Set(),
    lastUserReply: {},
    lastGlobalReply: 0,
    lastModuleReply: { chat: 0, purchase: 0, event: 0 },
    lastModuleUserReply: { chat: {}, purchase: {}, event: {} },
    lastWelcomeReply: 0,
    aiPausedUntil: 0,
    aiKeyPausedUntil: {},
    aiKeyIndex: 0,
    liveStartText: '',
    liveGeminiKey: '',
    timer: null,
    refreshing: false,
    moduleBusy: { chat: false, purchase: false, event: false },
    queues: { chat: [], purchase: [], event: [] },
    queued: new Set(),
    lastTikTokActionAt: 0,
    lastToolActionAt: 0,
	    lastFeedSignature: '',
	    lastRenderSignatures: {},
	    lastPerfTickAt: 0,
	    processLogBuffer: [],
	    processLogFlushTimer: null,
	    lastEventQueueByUser: {},
    sendLock: Promise.resolve(),
    inFlight: new Set(),
    skipLogged: new Set()
  };
  const DEFAULT_SHIP_POLICY = 'Phí ship/freeship sẽ hiển thị theo TikTok khi bạn bấm đặt hàng, shop hỗ trợ chốt đúng sản phẩm trên live nha.';
  const DEFAULT_RETURN_POLICY = 'Shop hỗ trợ đổi/trả theo chính sách TikTok nếu sản phẩm lỗi, giao sai hoặc có vấn đề khi nhận hàng.';

  const $ = id => document.getElementById(id);
  const now = () => Date.now();
  const get = keys => chrome.storage.local.get(keys);
  const set = obj => chrome.storage.local.set(obj);
  const fmt = n => Number(n || 0).toLocaleString('vi-VN') + 'đ';
  const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function hashText(s) {
    let h = 0;
    const text = String(s || '');
    for (let i = 0; i < text.length; i += 1) h = ((h << 5) - h + text.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  function cleanText(v, limit) {
    let s = String(v || '').replace(/\r/g, ' ').replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
    return limit ? s.slice(0, limit) : s;
  }

  function htmlToText(v) {
    const tmp = document.createElement('div');
    tmp.innerHTML = String(v || '').replace(/<\s*br\s*\/?>/gi, '\n').replace(/<\/(p|div|h\d|li)>/gi, '\n');
    return cleanText(tmp.textContent || tmp.innerText || '', 1800);
  }

  function cleanId(v) {
    if (v === null || v === undefined) return '';
    const s = String(v).trim();
    return /\.0$/.test(s) ? s.replace(/\.0$/, '') : s;
  }

  function num(v) {
    const n = Number(String(v || '').replace(/[^\d.-]/g, ''));
    return Number.isFinite(n) ? Math.round(n) : 0;
  }

  function normText(v, limit = 900) {
    return cleanText(v, limit)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .replace(/\b(k|ko|kg|kh)\b/g, 'khong')
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function queryTokens(v) {
    const stop = new Set('shop gia ship phi mua chot con so bao nhieu bn nha nhe a da oi minh ban khach live dang co khong hoi tu van dat lay voi vs'.split(' '));
    return normText(v).split(/\s+/).filter(t => t.length >= 2 && !stop.has(t));
  }

  function firstValue(row, keys, fallbackIndex) {
    for (const key of keys) {
      if (row && row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') return row[key];
    }
    const cells = row?.__cells || [];
    return cells[fallbackIndex] !== undefined ? cells[fallbackIndex] : '';
  }

  function looksLikeTikTokId(v) {
    return /^\d{10,}$/.test(cleanId(v));
  }

  function readGeminiKey(fallback = '') {
    const raw = cleanText($('gemini-key').value);
    if (!raw || raw.toLowerCase() === 'mặc định' || raw.includes('•') || /%e2%80%a2/i.test(raw)) return fallback || '';
    return raw;
  }

  function splitGeminiKeys(raw) {
    return String(raw || '')
      .split(/[\n,;]+/)
      .map(x => cleanText(x, 220))
      .filter(x => x && x.toLowerCase() !== 'mặc định' && !x.includes('•') && !/%e2%80%a2/i.test(x));
  }

  function readGeminiKeys(fallback = '') {
    const keys = splitGeminiKeys($('gemini-key').value);
    if (keys.length) return keys;
    return splitGeminiKeys(fallback);
  }

  function formatTime(v) {
    const n = Number(v || 0);
    if (!n) return '';
    const d = new Date(n < 1e12 ? n * 1000 : n);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function isBadFeedItem(item) {
    const text = cleanText(item?.content || item?.text || item?.product_name || '', 260);
    const who = cleanText(item?.user_name || item?.title || '', 120);
    const full = cleanText([who, text].filter(Boolean).join(' '), 300);
    const source = cleanText(item?.source || '', 80);
    if (!text) return true;
    if (source.includes('public_live_dom') && item?.kind !== 'comment') return true;
    if (source.includes('public_live_dom') && /(\bGG\b|Recharge|More Recharge|Rec Phiê|Kem ốc quế|Mảnh hy vọng|Yêu bạn|Đỉnh|Hoa\s+\d|LIVE goal|Ranking|Weekly|TikTok\s+\d|Quà|gift|rose|coin|xu)/i.test(full)) return true;
    if (source.includes('public_live_dom') && ((full.match(/\b\d+\b/g) || []).length >= 4)) return true;
    if (item?.kind === 'comment' && (/^Số\s*\d+$/i.test(who) || /^(Mới|Người theo dõi|Người đăng ký)$/i.test(who))) return true;
    if (item?.kind === 'comment' && /^(Mới|Người theo dõi|Người đăng ký)$/i.test(text)) return true;
    if (item?.kind === 'comment' && source.includes('public_live_dom') && !/[?？]/.test(text) && !/(giá|ship|shop|mua|chốt|còn|số\s*\d+|bao nhiêu|bn|vị|loại|sale|giảm|đặt|tư vấn|hi|hello|chào|dạ|ok|ạ|nha|nhé|free|freeship|bao|hộp|combo|cọc|sấu|cóc|mơ|mận|ô mai|ngon|chua|ngọt|cay|bao lâu|date)/i.test(text)) return true;
    if (/^(Thời gian bắt đầu|Start time)\b/i.test(who) || /^(Thời gian bắt đầu|Start time)\b/i.test(text)) return true;
    if (/^(Phân tích LIVE|Bảng điều khiển LIVE|Tổng quan dữ liệu LIVE|Kịch bản|Gợi ý|Tổng quan phiên LIVE|Danh sách sản phẩm trong LIVE này|Flash Sale|Sản phẩm|Tặng phẩm|Chủ phòng)$/i.test(who) || /^(Phân tích LIVE|Bảng điều khiển LIVE|Tổng quan dữ liệu LIVE|Kịch bản|Gợi ý|Tổng quan phiên LIVE|Danh sách sản phẩm trong LIVE này|Flash Sale|Sản phẩm|Tặng phẩm|Chủ phòng)$/i.test(text)) return true;
    if (/^(GMV|GMV Net|ROI LIVE|ROI|Đơn tổng|Đơn ads|Người xem duy nhất|Lượt hiển thị|Tỷ lệ nhấn vào|Thời lượng phiên|Thời lượng xem TB|Lượt nhấp vào|Tổng số|Đã bán|Còn|Kho|Tồn kho)\b/i.test(full)) return true;
    if (/^(Click and hold to drag|auto|Tắt|Bật|Tải LIVE|Tất cả|Thêm|Quà tặng|\+\d+)$/i.test(text)) return true;
    if (/^\[[^\]]+\]\s+.+\s+-\s+.+/i.test(who) || /^\[[^\]]+\]\s+.+\s+-\s+.+/i.test(text)) return true;
    if (/^\d+\s*(giây|phút|h|hơn|tr|k)?$/i.test(text) || /^\d{1,2}:\d{2}(?::\d{2})?$/.test(text)) return true;
    if (/^(Còn|Kho|Tồn kho)\s*[:：]/i.test(text) || /^\+?\d+([,.]\d+)?\s*[kKmM]?$/.test(text)) return true;
    if (/Products clicks|Add to carts count|Items sold|Orders placed during your LIVE will show up here|Activity Orders|Lượt nhấp|Thêm vào giỏ hàng|Số món bán ra ghi nhận/i.test(full)) return true;
    if (/Tất cả bình luận|Tất cả hoạt động|Thêm vào giỏ và\s+\d+\s+khác/i.test(full)) return true;
    if (/đã mua|purchase/i.test(text) && ((text.match(/đã mua|purchase/gi) || []).length > 1 || (text.match(/Số\s*\d+/gi) || []).length > 1)) return true;
    if (/đang xem sản phẩm|viewing product|view_product/i.test(text) && ((text.match(/đang xem sản phẩm|viewing product/gi) || []).length > 1 || (text.match(/Số\s*\d+/gi) || []).length > 1)) return true;
    if (/^(Hạng|Rank)\s*\d+$/i.test(text) || /^L\d+$/i.test(text) || /^\d+$/.test(text)) return true;
    if (/Host\s+Stonk|Chủ phòng\s+Stonk|Stonk\s*:/i.test(text) && /Stonk\s+Agency/i.test(text)) return true;
    if (/Host\s+Stonk|Chủ phòng\s+Stonk/i.test(text) && /[?？]|giá|bao nhiêu|số\s*\d+/i.test(text)) return true;
    if (/^chào\s+/i.test(text) && who && text.toLowerCase().includes(who.toLowerCase())) return true;
    if (/^(tất cả|cả nhà|mọi người)\b/i.test(text) && /(bấm đặt|giữ giá|chốt|lên giỏ|ưu đãi|voucher|deal)/i.test(text)) return true;
    if (/(shop cảm ơn|shop nhận đơn|shop xử lý đơn|ưu tiên đi đơn|đã ghim|bấm đặt|giữ deal|giữ giá)/i.test(text) && /(stonk|shop|cả nhà|tất cả|ơi)/i.test(text)) return true;
    if ((item?.kind === 'event' || item?.type) && (text.match(/đã tham gia|vừa tham gia|joined/gi) || []).length > 1) return true;
    return false;
  }

  function detectRole(item) {
    const role = cleanText(item?.sender_role || '', 30).toLowerCase();
    const user = cleanText(item?.user_name || '', 120);
    const content = cleanText(item?.content || item?.text || '', 240);
    const text = cleanText([user, content].filter(Boolean).join(' '), 320);
    const shopName = cleanText(state.shopName || '', 120);
    const hostNames = Array.isArray(state.hostNames) ? state.hostNames.map(x => cleanText(x, 120).toLowerCase()).filter(Boolean) : [];
    if (role === 'shop' || role === 'host' || role === 'seller') return 'shop';
    if (user && hostNames.includes(user.toLowerCase())) return 'shop';
    if (shopName && user && user.toLowerCase() === shopName.toLowerCase()) return 'shop';
    if (shopName && user && cleanText(user).toLowerCase().includes(shopName.toLowerCase())) return 'shop';
    if (/host|seller|moderator|admin|creator/i.test(role)) return 'shop';
    if (/chủ phòng|host/i.test(user)) return 'shop';
    if (/^stonk\s*:/i.test(content)) return 'shop';
    if (/^(tất cả|cả nhà|mọi người)\b/i.test(content) && /(bấm đặt|giữ giá|chốt|lên giỏ|đã ghim|ưu đãi|voucher|deal)/i.test(content)) return 'shop';
    if (/(shop cảm ơn|shop nhận đơn|shop xử lý đơn|ưu tiên đi đơn|đã ghim|bấm đặt|giữ deal|giữ giá)/i.test(content) && /(stonk|shop|cả nhà|tất cả|ơi)/i.test(content)) return 'shop';
    if (user && new RegExp(`^chào\\s+${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(content)) return 'shop';
    return 'customer';
  }

  function sourceLabel(item) {
    const source = cleanText(item?.source || '', 80);
    if (source.includes('seller_live_comments_api')) return 'API comment';
    if (source.includes('seller_live_api')) return 'API seller';
    if (source.includes('seller_live_dom_pair')) return 'DOM seller chuẩn';
    if (source.includes('seller_live_dom')) return 'DOM seller';
    if (source.includes('public_live_dom')) return 'DOM public';
    return 'LIVE';
  }

  function roleLabel(item) {
    return detectRole(item) === 'shop' ? 'Shop/Host' : 'Khách';
  }

  function canonicalFeedText(item) {
    return cleanText(item?.content || item?.text || item?.product_name || '', 220)
      .toLowerCase()
      .replace(/^stonk\s*agency\s+/i, '')
      .replace(/^stonk\s*:\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function feedKey(item) {
    const user = cleanText(item?.user_name || item?.user_id || '', 80).toLowerCase();
    const product = cleanText(item?.product_no || item?.product_id || item?.sku_id || item?.product_name || '', 80).toLowerCase();
    return `${item?.kind || ''}|${item?.type || ''}|${detectRole(item)}|${user}|${product}|${canonicalFeedText(item)}`;
  }

  function dedupeFeedItems(items) {
    const out = [];
    const seen = new Set();
    for (const item of items || []) {
      if (isBadFeedItem(item)) continue;
      const key = feedKey(item);
      const text = canonicalFeedText(item);
      if (!text || seen.has(key)) continue;
      const near = out.find(x => {
        if ((x.kind || '') !== (item.kind || '') || detectRole(x) !== detectRole(item)) return false;
        const a = canonicalFeedText(x);
        const b = text;
        return a && b && a !== b && Math.abs(a.length - b.length) <= 28 && (a.includes(b) || b.includes(a));
      });
      if (near) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }

  function isDisplayFeedItem(item) {
    if (!item) return false;
    const text = cleanText(item?.content || item?.text || item?.product_name || '', 260);
    const who = cleanText(item?.user_name || item?.title || '', 120);
    const full = cleanText([who, text].filter(Boolean).join(' '), 300);
    if (!text) return false;
    if (/Tất cả bình luận|Tất cả hoạt động|Thêm vào giỏ và\s+\d+\s+khác/i.test(full)) return false;
    if (/Products clicks|Add to carts count|Items sold|Orders placed during your LIVE will show up here|Activity Orders/i.test(full)) return false;
    if (/^(Phân tích LIVE|Bảng điều khiển LIVE|Tổng quan dữ liệu LIVE|Kịch bản|Gợi ý|Danh sách sản phẩm trong LIVE này|Flash Sale|Sản phẩm)$/i.test(who)) return false;
    if (/^\d+\s*(giây|phút|h|hơn|tr|k)?$/i.test(text) || /^\d{1,2}:\d{2}(?::\d{2})?$/.test(text)) return false;
    return true;
  }

  function displayFeedItems(items) {
    const out = [];
    const seen = new Set();
    for (const item of items || []) {
      if (!isDisplayFeedItem(item)) continue;
      const key = feedKey(item);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }

  function sameIds(a, b) {
    if ((a || []).length !== (b || []).length) return false;
    return (a || []).every((x, i) => x?.id === b?.[i]?.id);
  }

  function isQuestionComment(item) {
    const text = cleanText(item?.content || item?.text || '', 220);
    return /[?？]|bao nhiêu|giá|ship|phí|mua|chốt|còn|size|loại|vị|số\s*\d+|mã|sale|giảm|đặt|tư vấn|dùng sao|thế nào|như nào|cách/i.test(text);
  }

  function shouldWelcomeJoin(item, cfg) {
    if (!/^join$/i.test(item?.type || '')) return false;
    if (now() - state.lastWelcomeReply < Math.max(180, cfg.cooldown_user_sec * 3) * 1000) return false;
    return Math.random() < 0.08;
  }

  function itemReplyIntent(item, cfg) {
    if (item.kind === 'comment') return 'answer';
    if (/^purchase$/i.test(item.type || '')) return 'thank_purchase';
    if (/^add_to_cart$/i.test(item.type || '')) return 'cart_nudge';
    if (/^view_product$/i.test(item.type || '')) return 'product_interest';
    if (shouldWelcomeJoin(item, cfg)) return 'welcome';
    return '';
  }

  function needsAiReply(item) {
    return item?._reply_intent === 'answer' && item.kind === 'comment' && isQuestionComment(item);
  }

  function startTimeText(items) {
    const item = (items || []).find(x => {
      const who = cleanText(x?.user_name || x?.title || '', 100);
      const body = cleanText(x?.content || x?.text || '', 120);
      return /^(Thời gian bắt đầu|Start time)\b/i.test(who) || /^(Thời gian bắt đầu|Start time)\b/i.test(body);
    });
    if (!item) return state.liveStartText || '';
    const body = cleanText(item.content || item.text || '', 180)
      .replace(/^(Thời gian bắt đầu|Start time)\s*/i, '')
      .replace(/^[:·\-\s]+/, '');
    const captured = formatTime(item.captured_at || item.created_at || item.timestamp || item.ts);
    state.liveStartText = body ? `Bắt đầu: ${body}` : (captured ? `Bắt đầu: ${captured}` : '');
    return state.liveStartText;
  }

  function moduleOfItem(item) {
    if (item?.kind === 'comment') return 'chat';
    if (/^purchase$/i.test(item?.type || '')) return 'purchase';
    return 'event';
  }

  function moduleDelaySec(module, cfg) {
    if (module === 'purchase') return Math.max(0, cfg.delay_purchase_sec || 0);
    if (module === 'event') return Math.max(15, cfg.delay_event_sec || 15);
    return Math.max(0, cfg.delay_chat_sec || 0);
  }

  function moduleGlobalCooldownSec(module, cfg) {
    if (module === 'purchase') return 0;
    if (module === 'event') return Math.max(5, cfg.cooldown_event_sec || cfg.cooldown_global_sec || 25);
    return 0;
  }

  function moduleUserCooldownSec(module, cfg) {
    if (module === 'purchase') return 0;
    if (module === 'event') return Math.max(30, cfg.cooldown_user_sec || 75);
    return 0;
  }

  function sendDelayMs(item, cfg) {
    const module = moduleOfItem(item);
    const base = moduleDelaySec(module, cfg) * 1000;
    const jitter = module === 'purchase' ? 200 : module === 'event' ? 1200 : 250;
    return base + Math.floor(Math.random() * jitter);
  }

  function expandSheetRange(sheet) {
    if (!sheet || !XLSX?.utils?.decode_cell || !XLSX?.utils?.encode_range) return;
    let minR = Infinity;
    let minC = Infinity;
    let maxR = -1;
    let maxC = -1;
    Object.keys(sheet).forEach(addr => {
      if (!addr || addr[0] === '!') return;
      try {
        const cell = XLSX.utils.decode_cell(addr);
        minR = Math.min(minR, cell.r);
        minC = Math.min(minC, cell.c);
        maxR = Math.max(maxR, cell.r);
        maxC = Math.max(maxC, cell.c);
      } catch (_) {}
    });
    if (maxR >= 0 && maxC >= 0) {
      sheet['!ref'] = XLSX.utils.encode_range({ s: { r: minR, c: minC }, e: { r: maxR, c: maxC } });
    }
  }

  function normalizePublicLiveUrl(raw) {
    let s = cleanText(raw, 500);
    if (!s) throw new Error('Chưa nhập link TikTok LIVE public');
    if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
    const url = new URL(s);
    if (!/(\.|^)tiktok\.com$/i.test(url.hostname)) throw new Error('Link phải là TikTok');
    const handle = url.pathname.match(/\/@([^/]+)/)?.[1] || '';
    if (!handle) throw new Error('Link cần có @shop');
    url.hostname = 'www.tiktok.com';
    url.pathname = `/@${handle}/live`;
    url.search = '';
    url.hash = '';
    return url.toString();
  }

  function normalizeProductRows(rows) {
    const products = [];
    const byProduct = new Map();
    rows.forEach(row => {
      const productId = cleanId(firstValue(row, ['product_id', 'Product ID', 'ID sản phẩm', 'id san pham'], 0));
      const name = cleanText(firstValue(row, ['product_name', 'Product Name', 'Tên sản phẩm', 'ten san pham'], 2), 255);
      if (!looksLikeTikTokId(productId)) return;
      if (!productId || !name) return;
      const sku = {
        sku_id: cleanId(firstValue(row, ['sku_id', 'SKU ID', 'ID SKU'], 3)),
        variation: cleanText(firstValue(row, ['variation_value', 'variation', 'Variation', 'Tùy chọn biến thể', 'tuy chon bien the'], 4), 180),
        base_price: num(firstValue(row, ['price', 'base_price', 'Retail Price (Local Currency)', 'Giá bán lẻ (Nội tệ)', 'gia ban le'], 7)),
        quantity: num(firstValue(row, ['quantity', 'Quantity', 'Số lượng', 'so luong'], 8)),
        seller_sku: cleanText(firstValue(row, ['seller_sku', 'Seller SKU', 'SKU người bán', 'sku nguoi ban'], 9), 80)
      };
      let p = byProduct.get(productId);
      if (!p) {
        p = {
          product_id: productId,
          product_name: name,
          description_text: htmlToText(firstValue(row, ['product_description', 'description_text', 'Product Description', 'Mô tả sản phẩm', 'mo ta san pham'], 5)),
          main_image: cleanText(firstValue(row, ['main_image', 'Main Image', 'Hình ảnh chính', 'hinh anh chinh'], 15), 500),
          skus: []
        };
        byProduct.set(productId, p);
        products.push(p);
      }
      p.skus.push(sku);
    });
    products.forEach(p => {
      const prices = p.skus.map(s => s.base_price).filter(Boolean);
      p.base_min_price = prices.length ? Math.min(...prices) : 0;
      p.base_max_price = prices.length ? Math.max(...prices) : 0;
      p.total_quantity = p.skus.reduce((a, s) => a + (s.quantity || 0), 0);
      enrichProductForAdvice(p);
    });
    return products;
  }

  function enrichProductForAdvice(product) {
    if (!product) return product;
    const skuText = (product.skus || []).map(s => [s.variation, s.seller_sku].filter(Boolean).join(' ')).join(' ');
    const desc = cleanText(product.description_text || '', 900);
    product.search_text = normText([product.product_id, product.product_name, desc, skuText].filter(Boolean).join(' '), 1600);
    product.aliases = Array.from(new Set([
      cleanText(product.product_name || '', 120),
      ...queryTokens(product.product_name || '').filter(t => t.length >= 3),
      ...(product.skus || []).map(s => cleanText(s.variation || '', 80)).filter(Boolean)
    ].filter(Boolean))).slice(0, 30);
    product.advice_summary = buildProductAdviceSummary(product);
    return product;
  }

  function buildProductAdviceSummary(product) {
    const name = cleanText(product?.product_name || '', 90);
    const price = product?.base_min_price ? `${fmt(product.base_min_price)}${product.base_max_price && product.base_max_price !== product.base_min_price ? '-' + fmt(product.base_max_price) : ''}` : '';
    const variations = (product?.skus || []).map(s => cleanText(s.variation || '', 40)).filter(Boolean).slice(0, 8);
    const stock = Number(product?.total_quantity || 0);
    const parts = [];
    if (name) parts.push(`SP: ${name}`);
    if (price) parts.push(`giá gốc ${price}`);
    if (variations.length) parts.push(`phân loại/vị: ${variations.join(', ')}`);
    if (stock > 0) parts.push(`tồn file ${stock}`);
    const desc = cleanText(product?.description_text || '', 220);
    if (desc) parts.push(`mô tả: ${desc}`);
    return parts.join(' | ').slice(0, 700);
  }

	  function enrichProductBase(base) {
	    if (!base?.products?.length) return base;
	    base.products.forEach(enrichProductForAdvice);
	    base.advice_ready_at = now();
	    base.advice_product_count = base.products.length;
	    return base;
	  }

	  function buildProductBaseFingerprint(base) {
	    const products = (base?.products || []).map(p => ({
	      id: String(p.product_id || ''),
	      name: cleanText(p.product_name || '', 120),
	      description: cleanText(p.description_text || '', 500),
	      sku: (p.skus || []).map(s => [String(s.sku_id || ''), cleanText(s.variation || '', 80), Number(s.base_price || 0), Number(s.quantity || 0)].join(':')).slice(0, 60)
	    }));
	    return String(hashText(JSON.stringify({
	      version: 2,
	      count: products.length,
	      sku_count: base?.sku_count || products.reduce((a, p) => a + p.sku.length, 0),
	      products
	    })));
	  }

	  function productAiCacheKey(shopId, fingerprint) {
	    return `stonk_auto_chat_product_ai_cache_${cleanText(shopId || 'unknown')}_${fingerprint}`;
	  }

	  async function loadProductBaseAiCache(shopId, fingerprint) {
	    if (!shopId || !fingerprint) return null;
	    const index = (await get(K.productAiCacheIndex))[K.productAiCacheIndex] || {};
	    const entry = index[`${shopId}|${fingerprint}`];
	    if (entry?.key) {
	      const cached = (await get(entry.key))[entry.key] || null;
	      if (cached?.products?.length && cached.ai_prepared_at) return cached;
	    }
	    const shopIndex = (await get(K.shopIndex))[K.shopIndex] || {};
	    const current = shopIndex[shopId];
	    if (!current?.productBaseKey) return null;
	    const saved = (await get(current.productBaseKey))[current.productBaseKey] || null;
	    if (!saved?.products?.length || !saved.ai_prepared_at) return null;
	    const savedFingerprint = saved.file_fingerprint || buildProductBaseFingerprint(saved);
	    if (savedFingerprint !== fingerprint) return null;
	    saved.file_fingerprint = savedFingerprint;
	    await saveProductBaseAiCache(shopId, saved);
	    return saved;
	  }

	  async function saveProductBaseAiCache(shopId, base, opts = {}) {
	    const fingerprint = base?.file_fingerprint || buildProductBaseFingerprint(base);
	    if (!shopId || !fingerprint || !base?.ai_prepared_at) return;
	    base.file_fingerprint = fingerprint;
	    const key = opts.key || productAiCacheKey(shopId, fingerprint);
	    const index = (await get(K.productAiCacheIndex))[K.productAiCacheIndex] || {};
	    index[`${shopId}|${fingerprint}`] = {
	      key,
	      shopId,
	      fingerprint,
	      productCount: base.product_count || base.products?.length || 0,
	      skuCount: base.sku_count || 0,
	      sourceFileName: base.source_file_name || '',
	      aiPreparedAt: base.ai_prepared_at,
	      updatedAt: now()
	    };
	    const entries = Object.entries(index)
	      .sort((a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0))
	      .slice(0, 20);
	    const payload = { [K.productAiCacheIndex]: Object.fromEntries(entries) };
	    if (!opts.key) payload[key] = base;
	    await set(payload);
	  }

  function parseWorkbook(file, ab) {
    const wb = XLSX.read(ab, { type: 'array', raw: false });
    const sheet = wb.Sheets.Template || wb.Sheets[wb.SheetNames[0]];
    expandSheetRange(sheet);
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    const headerIndex = Math.max(0, matrix.findIndex(r => {
      const joined = (r || []).map(x => cleanText(x).toLowerCase()).join('|');
      return joined.includes('product_id') && joined.includes('product_name') && joined.includes('sku_id');
    }));
    const headers = (matrix[headerIndex] || []).map(h => cleanText(h));
    const dataRows = matrix.slice(headerIndex + 1).filter(r => r.some(Boolean)).map(r => {
      const row = {};
      headers.forEach((h, i) => { if (h) row[h] = r[i]; });
      row.__cells = r;
      return row;
    });
    const products = normalizeProductRows(dataRows);
    return {
      source_file_name: file.name,
      schema_version: 'auto_chat_product_base_v1',
      price_semantics: 'base_price_not_live_sale_price',
      detected_header_row: headerIndex + 1,
      raw_row_count: dataRows.length,
      products
    };
  }

  async function parseSelectedFile() {
    const f = $('product-file').files?.[0];
    if (!f) throw new Error('Chưa chọn file');
    const ext = f.name.split('.').pop().toLowerCase();
    let base;
    if (ext === 'json') {
      const data = JSON.parse(await f.text());
      base = data.products ? data : { products: normalizeProductRows(Array.isArray(data) ? data : []) };
      base.source_file_name = f.name;
    } else if (ext === 'csv') {
      const wb = XLSX.read(await f.text(), { type: 'string' });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
      base = { source_file_name: f.name, schema_version: 'auto_chat_product_base_v1', price_semantics: 'base_price_not_live_sale_price', products: normalizeProductRows(rows) };
    } else {
      base = parseWorkbook(f, await f.arrayBuffer());
    }
	    base.product_count = base.products.length;
	    base.sku_count = base.products.reduce((a, p) => a + p.skus.length, 0);
	    base.updated_at = now();
	    base.file_fingerprint = buildProductBaseFingerprint(base);
	    const shopId = cleanText($('shop-id')?.value || state.shopId || '');
	    const cached = await loadProductBaseAiCache(shopId, base.file_fingerprint);
	    if (cached) {
	      state.parsedBase = cached;
	      $('btn-save-base').disabled = false;
	      renderBasePreview(cached);
	      $('base-status').textContent = `${cached.product_count || cached.products.length} SP + AI cache`;
	      return;
	    }
	    state.parsedBase = base;
	    $('btn-save-base').disabled = !base.products.length;
	    renderBasePreview(base);
    if (!base.products.length) throw new Error('Không đọc được sản phẩm. Kiểm tra file có sheet Template và dòng product_id/product_name/sku_id.');
  }

  function renderBasePreview(base) {
    const sample = base.products.slice(0, 5).map(p => {
      const ai = p.ai_advice?.consult_facts?.length ? `\n  AI: ${p.ai_advice.consult_facts.slice(0, 2).join(' | ')}` : '';
      return `- ${p.product_name}\n  SKU: ${p.skus.length} | Giá gốc: ${fmt(p.base_min_price)}${p.base_max_price !== p.base_min_price ? ' - ' + fmt(p.base_max_price) : ''}${ai}`;
    }).join('\n');
    const aiLine = base.ai_prepared_at ? `\nAI tư vấn: đã chuẩn hóa ${base.ai_prepared_count || 0} SP` : '\nAI tư vấn: chưa chuẩn hóa, bấm Lưu để AI lọc thông tin rồi mới lưu';
    $('base-preview').textContent = `File: ${base.source_file_name}\nHeader dòng: ${base.detected_header_row || '-'} | Dòng đọc: ${base.raw_row_count || '-'}\nSản phẩm: ${base.product_count}\nSKU: ${base.sku_count}${aiLine}\n\n${sample}`;
    $('base-status').textContent = base.ai_prepared_at ? `${base.product_count} SP + AI` : `${base.product_count} SP thô`;
  }

  function compactRawProductForAi(p) {
    return {
      product_id: p.product_id,
      product_name: p.product_name,
      base_price: [p.base_min_price || 0, p.base_max_price || 0],
      stock: p.total_quantity || 0,
      description: cleanText(p.description_text || '', 900),
      skus: (p.skus || []).slice(0, 24).map(s => ({
        sku_id: s.sku_id,
        variation: s.variation,
        base_price: s.base_price,
        quantity: s.quantity,
        seller_sku: s.seller_sku
      }))
    };
  }

  async function callProductBaseAiChunk(cfg, key, products, chunkNo, chunkTotal) {
    const prompt = `Bạn là AI chuẩn hóa dữ liệu sản phẩm cho bot tư vấn LIVE TikTok Shop.

Nhiệm vụ: đọc dữ liệu file seller thô và tạo base tư vấn gọn, đúng, dùng để trả lời comment khách thật nhanh.
Chỉ dùng dữ liệu có trong INPUT. Không bịa giá sale/live, không bịa ngày/date nếu file không có.
base_price là giá gốc trong file, không gọi là giá live nếu không có live_price.

Với mỗi sản phẩm trả:
- product_id: giữ nguyên
- public_name: tên gọi ngắn dễ nói trên live
- search_keywords: từ khóa/alias để match comment khách, gồm mã số, tên món, vị, loại, combo nếu có
- consult_facts: 3-8 gạch đầu dòng ngắn dùng tư vấn, ưu tiên vị/phân loại/combo/công dụng/cách chốt
- faq: câu hỏi phổ biến và câu trả lời ngắn <=100 ký tự, nhất là giá, ship, vị/loại, date/hạn dùng, combo, cách mua
- quick_replies: object có price, ship, date, combo, flavor, order; mỗi câu <=100 ký tự, rỗng nếu thiếu dữ liệu
- warnings: điều không được nói/bịa

INPUT chunk ${chunkNo}/${chunkTotal}:
${JSON.stringify(products.map(compactRawProductForAi), null, 2)}

Trả đúng JSON thuần:
{"products":[{"product_id":"","public_name":"","search_keywords":[],"consult_facts":[],"faq":[{"q":"","a":""}],"quick_replies":{"price":"","ship":"","date":"","combo":"","flavor":"","order":""},"warnings":[]}]}`
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.gemini_model || 'gemini-2.5-flash-lite')}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.15, maxOutputTokens: 8192, responseMimeType: 'application/json' }
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error?.message || `Gemini ${res.status}`);
      const text = json?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim() || '';
      const parsed = parseAiJsonText(text, 200000);
      if (!parsed?.products?.length) throw new Error('AI không trả products hợp lệ');
      return parsed.products;
    } finally {
      clearTimeout(timeout);
    }
  }

	  async function prepareProductBaseWithAi(base) {
	    if (!base?.products?.length) throw new Error('Không có sản phẩm để AI chuẩn hóa');
	    const shopId = cleanText($('shop-id')?.value || state.shopId || '');
	    base.file_fingerprint = base.file_fingerprint || buildProductBaseFingerprint(base);
	    if (base.ai_prepared_at) {
	      renderBasePreview(base);
	      return base;
	    }
	    const cached = await loadProductBaseAiCache(shopId, base.file_fingerprint);
	    if (cached) {
	      $('base-status').textContent = `${cached.product_count || cached.products.length} SP + AI cache`;
	      renderBasePreview(cached);
	      return cached;
	    }
	    const cfg = getConfigFromUI();
	    const keys = readGeminiKeys(state.liveGeminiKey);
	    if (!keys.length) throw new Error('Thiếu Gemini API key, không lưu base thô khi chưa AI lọc');
    const chunks = [];
    for (let i = 0; i < base.products.length; i += 18) chunks.push(base.products.slice(i, i + 18));
    const adviceById = new Map();
    for (let i = 0; i < chunks.length; i += 1) {
      $('base-status').textContent = `AI ${i + 1}/${chunks.length}`;
      $('base-preview').textContent = `AI đang lọc dữ liệu tư vấn...\nChunk ${i + 1}/${chunks.length}\nSản phẩm: ${base.products.length}`;
      let lastErr = null;
      for (const key of keys) {
        try {
          const rows = await callProductBaseAiChunk(cfg, key, chunks[i], i + 1, chunks.length);
          rows.forEach(row => {
            const id = cleanId(row.product_id);
            if (!id) return;
            adviceById.set(id, {
              public_name: cleanText(row.public_name || '', 120),
              search_keywords: (Array.isArray(row.search_keywords) ? row.search_keywords : []).map(x => cleanText(x, 60)).filter(Boolean).slice(0, 40),
              consult_facts: (Array.isArray(row.consult_facts) ? row.consult_facts : []).map(x => cleanText(x, 140)).filter(Boolean).slice(0, 10),
              faq: (Array.isArray(row.faq) ? row.faq : []).map(x => ({ q: cleanText(x.q || '', 100), a: cleanText(x.a || '', 100) })).filter(x => x.q && x.a).slice(0, 12),
              quick_replies: {
                price: cleanText(row.quick_replies?.price || '', 100),
                ship: cleanText(row.quick_replies?.ship || '', 100),
                date: cleanText(row.quick_replies?.date || '', 100),
                combo: cleanText(row.quick_replies?.combo || '', 100),
                flavor: cleanText(row.quick_replies?.flavor || '', 100),
                order: cleanText(row.quick_replies?.order || '', 100)
              },
              warnings: (Array.isArray(row.warnings) ? row.warnings : []).map(x => cleanText(x, 120)).filter(Boolean).slice(0, 8)
            });
          });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (lastErr) throw new Error(`AI lọc chunk ${i + 1}/${chunks.length} lỗi: ${lastErr.message || lastErr}`);
    }
    base.products.forEach(p => {
      const ai = adviceById.get(String(p.product_id));
      if (ai) {
        p.ai_advice = ai;
        p.ai_search_text = normText([ai.public_name, ...(ai.search_keywords || []), ...(ai.consult_facts || []), ...(ai.faq || []).map(x => `${x.q} ${x.a}`)].join(' '), 1800);
      }
      enrichProductForAdvice(p);
    });
	    base.ai_prepared_at = now();
	    base.ai_prepared_count = adviceById.size;
	    base.schema_version = 'auto_chat_product_base_ai_v2';
	    renderBasePreview(base);
	    return base;
	  }

  async function saveBaseForShop() {
    const shopId = cleanText($('shop-id').value);
    if (!shopId) throw new Error('Thiếu Shop ID');
    if (!state.parsedBase) throw new Error('Chưa đọc file');
    state.parsedBase = await prepareProductBaseWithAi(state.parsedBase);
    const id = `shop_${shopId}_current`;
	    const index = (await get(K.shopIndex))[K.shopIndex] || {};
	    const productBaseKey = `stonk_auto_chat_product_base_${id}`;
	    index[shopId] = {
	      shopId,
	      productBaseKey,
	      productCount: state.parsedBase.product_count,
	      skuCount: state.parsedBase.sku_count,
	      sourceFileName: state.parsedBase.source_file_name,
	      fileFingerprint: state.parsedBase.file_fingerprint || buildProductBaseFingerprint(state.parsedBase),
	      aiPreparedAt: state.parsedBase.ai_prepared_at || 0,
	      updatedAt: now()
	    };
	    await set({ [K.shopIndex]: index, [productBaseKey]: state.parsedBase });
	    await saveProductBaseAiCache(shopId, state.parsedBase, { key: productBaseKey });
	    $('base-status').textContent = 'Đã lưu';
	  }

  function getConfigFromUI() {
    const val = (id, fallback) => num($(id)?.value) || fallback;
    return {
      gemini_api_key: readGeminiKey(state.liveGeminiKey),
      gemini_api_keys: readGeminiKeys(state.liveGeminiKey),
      gemini_model: $('gemini-model').value,
	      public_live_url: cleanText($('public-live-url').value, 500),
	      auto_chat_lite_mode: $('auto-chat-lite-mode') ? $('auto-chat-lite-mode').checked !== false : true,
	      auto_open_live_tab: !!$('auto-open-live-tab')?.checked,
      shop_policy_ship: cleanText($('shop-policy-ship')?.value || DEFAULT_SHIP_POLICY, 500),
      shop_policy_return: cleanText($('shop-policy-return')?.value || DEFAULT_RETURN_POLICY, 500),
      shop_policy_note: cleanText($('shop-policy-note')?.value || '', 700),
      reply_mode: $('reply-mode').value,
      enable_comments: $('enable-comments').checked,
      enable_events: $('enable-events').checked,
      cooldown_user_sec: Math.max(10, num($('cooldown-user').value) || 75),
      cooldown_global_sec: Math.max(3, num($('cooldown-global').value) || 25),
      delay_chat_sec: Math.max(0, val('delay-chat', 2)),
      delay_purchase_sec: Math.max(0, val('delay-purchase', 1)),
      delay_event_sec: Math.max(0, val('delay-event', 4)),
      cooldown_chat_sec: Math.max(1, val('cooldown-chat', 8)),
      cooldown_purchase_sec: Math.max(1, val('cooldown-purchase', 4)),
      cooldown_event_sec: Math.max(5, val('cooldown-event', 25))
    };
  }

  async function loadConfig() {
    const d = await get([K.cfg, K.liveBetaCfg, K.liveCtx, K.publicCtx, K.shopIndex, K.decisions, K.hostNames, K.processLog]);
    const cfg = d[K.cfg] || {};
    const liveBetaCfg = d[K.liveBetaCfg] || {};
    state.liveGeminiKey = liveBetaCfg.gemini_api_key || '';
    const ctx = d[K.liveCtx] || {};
    const publicCtx = d[K.publicCtx] || {};
    state.shopId = cfg.shop_id || ctx.shopId || ctx.shop_id || '';
    state.shopName = cleanText(ctx.shopName || ctx.shop_name || '', 120);
    state.hostNames = Array.isArray(d[K.hostNames]) ? d[K.hostNames] : [];
    $('shop-id').value = state.shopId;
    $('shop-status').textContent = state.shopId ? `Shop hiện tại: ${state.shopName || state.shopId}` : 'Chưa nhận được shop_id, có thể nhập tay.';
    $('gemini-key').value = Array.isArray(cfg.gemini_api_keys) && cfg.gemini_api_keys.length
      ? cfg.gemini_api_keys.join('\n')
      : (cfg.gemini_api_key ? cfg.gemini_api_key : (state.liveGeminiKey ? 'mặc định' : ''));
    $('gemini-model').value = cfg.gemini_model || liveBetaCfg.gemini_model || 'gemini-2.5-flash-lite';
	    $('public-live-url').value = cfg.public_live_url || publicCtx.url || DEFAULT_PUBLIC_LIVE_URL;
	    if ($('auto-chat-lite-mode')) $('auto-chat-lite-mode').checked = cfg.auto_chat_lite_mode !== false;
	    if ($('auto-open-live-tab')) $('auto-open-live-tab').checked = cfg.auto_open_live_tab === true;
    if ($('shop-policy-ship')) $('shop-policy-ship').value = cfg.shop_policy_ship || DEFAULT_SHIP_POLICY;
    if ($('shop-policy-return')) $('shop-policy-return').value = cfg.shop_policy_return || DEFAULT_RETURN_POLICY;
    if ($('shop-policy-note')) $('shop-policy-note').value = cfg.shop_policy_note || '';
    $('public-live-status').textContent = publicCtx.url
      ? `Public LIVE đang bắt: ${publicCtx.handle || publicCtx.url}`
      : 'Dùng để đọc comment từ trang TikTok public.';
    $('reply-mode').value = cfg.reply_mode || 'suggest';
    $('enable-comments').checked = cfg.enable_comments !== false;
    $('enable-events').checked = cfg.enable_events !== false;
    $('cooldown-user').value = Math.max(75, cfg.cooldown_user_sec || 75);
    $('cooldown-global').value = Math.max(25, cfg.cooldown_global_sec || 25);
    if ($('delay-chat')) $('delay-chat').value = Math.max(0, cfg.delay_chat_sec ?? 2);
    if ($('delay-purchase')) $('delay-purchase').value = Math.max(0, cfg.delay_purchase_sec ?? 1);
    if ($('delay-event')) $('delay-event').value = Math.max(0, cfg.delay_event_sec ?? 4);
    if ($('cooldown-chat')) $('cooldown-chat').value = Math.max(1, cfg.cooldown_chat_sec ?? 8);
    if ($('cooldown-purchase')) $('cooldown-purchase').value = Math.max(1, cfg.cooldown_purchase_sec ?? 4);
    if ($('cooldown-event')) $('cooldown-event').value = Math.max(5, cfg.cooldown_event_sec ?? 25);
	    const index = d[K.shopIndex] || {};
	    const current = state.shopId && index[state.shopId];
	    if (current) {
	      const savedBase = current.productBaseKey ? ((await get(current.productBaseKey))[current.productBaseKey] || null) : null;
	      if (savedBase?.products?.length) state.parsedBase = savedBase;
	      $('base-status').textContent = `${current.productCount || savedBase?.products?.length || 0} SP${current.aiPreparedAt || savedBase?.ai_prepared_at ? ' + AI' : ''}`;
	      $('base-preview').textContent = `Đã lưu cho shop ${state.shopId}\nFile: ${current.sourceFileName || savedBase?.source_file_name || '-'}\nSản phẩm: ${current.productCount || savedBase?.products?.length || 0}\nSKU: ${current.skuCount || savedBase?.sku_count || 0}${current.fileFingerprint || savedBase?.file_fingerprint ? `\nCache file: ${current.fileFingerprint || savedBase.file_fingerprint}` : ''}`;
	    }
	    renderDecisions(d[K.decisions] || [], true);
	    renderProcessLog(d[K.processLog] || [], true);
  }

  async function saveConfig() {
    const cfg = getConfigFromUI();
    cfg.shop_id = cleanText($('shop-id').value);
    const rawGeminiKeys = readGeminiKeys('');
    const rawGeminiKey = rawGeminiKeys[0] || '';
    const d = await get(K.liveBetaCfg);
    const liveBetaCfg = d[K.liveBetaCfg] || {};
    await set({
      [K.cfg]: { ...cfg, gemini_api_key: rawGeminiKey, gemini_api_keys: rawGeminiKeys },
      [K.liveRunner]: { ...(await get(K.liveRunner))[K.liveRunner], desired: !!state.running, lite_mode: cfg.auto_chat_lite_mode !== false, updated_at: now(), source: 'auto_chat_config' },
      [K.liveBetaCfg]: {
        ...liveBetaCfg,
        gemini_enabled: true,
        gemini_api_key: rawGeminiKey || liveBetaCfg.gemini_api_key || '',
        gemini_api_keys: rawGeminiKeys.length ? rawGeminiKeys : (liveBetaCfg.gemini_api_keys || []),
        gemini_model: cfg.gemini_model || liveBetaCfg.gemini_model || 'gemini-2.5-flash-lite'
      }
    });
  }

  async function openPublicLive() {
    const url = normalizePublicLiveUrl($('public-live-url').value || DEFAULT_PUBLIC_LIVE_URL);
    $('public-live-url').value = url;
    await saveConfig();
    const tabs = await chrome.tabs.query({ url: ['https://www.tiktok.com/*', 'https://m.tiktok.com/*'] });
    const found = tabs.find(t => {
      try {
        return normalizePublicLiveUrl(t.url || '') === url;
      } catch (_) {
        return false;
      }
    });
    if (found) {
      await chrome.tabs.update(found.id, { active: false, pinned: true });
    } else {
      await chrome.tabs.create({ url, active: false, pinned: true });
    }
    $('public-live-status').textContent = `Đã mở nền: ${url}`;
    $('public-live-status').classList.remove('warn');
  }

  async function openStreamerLive() {
    const liveUrl = 'https://shop.tiktok.com/streamer/live/product/dashboard';
    const tabs = await chrome.tabs.query({});
    const found = tabs.find(t => t.url && /shop\.tiktok\.com\/streamer\/live\/product\/dashboard/i.test(t.url));
    let tabId = found?.id || 0;
    if (found) {
      await chrome.tabs.update(found.id, { active: true });
      try { await chrome.windows.update(found.windowId, { focused: true }); } catch (_) {}
    } else {
      const tab = await chrome.tabs.create({ url: liveUrl, active: true });
      tabId = tab?.id || 0;
    }
    if (tabId) {
      setTimeout(() => chrome.tabs.sendMessage(tabId, { type: 'STONK_TOGGLE_AUTO_CHAT_PANEL' }, () => {}), found ? 450 : 2500);
    }
    if ($('public-live-status')) {
      $('public-live-status').textContent = 'Đã mở tab quản lý LIVE để bắt comment/gửi chat.';
      $('public-live-status').classList.remove('warn');
    }
  }

  async function loadBase(shopId) {
    const index = (await get(K.shopIndex))[K.shopIndex] || {};
    const entry = index[shopId];
    if (!entry) return null;
    return (await get(entry.productBaseKey))[entry.productBaseKey] || null;
  }

  function compactProduct(product, liveProduct) {
    if (!product) return null;
    return {
      id: product.product_id,
      name: product.product_name,
      public_name: product.ai_advice?.public_name || '',
      desc: cleanText(product.description_text, 700),
      advice: product.ai_advice || null,
      base_price: [product.base_min_price, product.base_max_price],
      live_price: liveProduct ? cleanText(liveProduct.price || liveProduct.price_text || liveProduct.sale_price || '', 80) : '',
      skus: product.skus.slice(0, 12).map(s => ({ sku_id: s.sku_id, variation: s.variation, base_price: s.base_price, qty: s.quantity }))
    };
  }

  function findProduct(base, item) {
    if (!base?.products?.length) return null;
    const textRaw = [item.product_id, item.sku_id, item.product_no, item.product_name, item.content, item.text].filter(Boolean).join(' ');
    const text = cleanText(textRaw).toLowerCase();
    if (!text) return null;
    const exact = base.products.find(p => text.includes(String(p.product_id))) ||
      base.products.find(p => p.skus.some(s => s.sku_id && text.includes(String(s.sku_id)))) ||
      base.products.find(p => text.includes(p.product_name.toLowerCase().slice(0, 24))) ||
      base.products.find(p => (p.ai_advice?.search_keywords || []).some(k => k && text.includes(cleanText(k).toLowerCase())));
    if (exact) return exact;
    const tokens = queryTokens(textRaw);
    if (!tokens.length) return null;
    let best = null;
    let bestScore = 0;
    for (const p of base.products) {
      const hayName = normText(p.product_name);
      const hayDesc = normText(p.description_text);
      const haySku = normText((p.skus || []).map(s => [s.variation, s.seller_sku].filter(Boolean).join(' ')).join(' '));
      const hayAi = normText([p.ai_search_text, p.search_text, p.advice_summary].filter(Boolean).join(' '), 2600);
      const score = tokens.reduce((sum, t) => sum + (hayName.includes(t) ? 4 : 0) + (haySku.includes(t) ? 3 : 0) + (hayAi.includes(t) ? 3 : 0) + (hayDesc.includes(t) ? 1 : 0), 0);
      if (score > bestScore) {
        best = p;
        bestScore = score;
      }
    }
    return bestScore >= 3 ? best : null;
  }

  function findLiveProduct(liveProducts, product, item) {
    const list = Array.isArray(liveProducts) ? liveProducts : [];
    if (!list.length) return null;
    const text = cleanText([item.product_id, item.product_name, item.product_no, item.content, item.text].filter(Boolean).join(' ')).toLowerCase();
    return list.find(p => product?.product_id && String(p.product_id || p.id) === String(product.product_id)) ||
      list.find(p => p.product_no && item.product_no && cleanText(p.product_no).toLowerCase() === cleanText(item.product_no).toLowerCase()) ||
      list.find(p => p.product_no && text.includes(cleanText(p.product_no).toLowerCase())) ||
      list.find(p => p.name && text.includes(String(p.name).toLowerCase().slice(0, 24))) ||
      list.find(p => p.title && text.includes(String(p.title).toLowerCase().slice(0, 24))) ||
      null;
  }

  function splitMessage(text) {
    const s = cleanText(text, 220);
    if (/^\s*[{[]/.test(s) || /"should_reply"|"reply_type"|"lines"/i.test(s)) return [];
    if (s.length <= 100) return [s];
    const parts = [];
    let rest = s;
    while (rest.length && parts.length < 2) {
      if (rest.length <= 100) { parts.push(rest); break; }
      let cut = Math.max(rest.lastIndexOf(' ', 100), rest.lastIndexOf(',', 100), rest.lastIndexOf('.', 100));
      if (cut < 45) cut = 100;
      parts.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    return parts.filter(Boolean).map(x => x.slice(0, 100));
  }

  function buildPrompt(item, product, liveProduct, cfg = {}, pinnedContext = null) {
    const intent = item._reply_intent || 'answer';
    return `Bạn là trợ lý chat LIVE TikTok Shop. Trả lời tiếng Việt tự nhiên, tối đa 100 ký tự mỗi tin.
Nếu biết tên khách thì nhắc tên khách ở tin đầu. Không spam, không lan man.
Nếu intent=answer thì phải trả lời THẲNG câu hỏi khách bằng dữ liệu sản phẩm, không được nói kiểu "shop thấy câu hỏi rồi", "để shop tư vấn", "shop sẽ kiểm tra" trừ khi thật sự thiếu dữ liệu.
Nếu intent=thank_purchase thì cảm ơn mua hàng. Nếu intent=welcome thì chào ngắn và mời xem ưu đãi.
Nếu cần dài hơn, trả JSON lines tối đa 2 tin, mỗi tin <=100 ký tự.
Không bịa giá sale. base_price là giá gốc, live_price/flash_sale_price mới là giá đang bán.
Nếu product.advice có quick_replies/faq/consult_facts thì ưu tiên dùng chúng để trả lời nhanh.
Nếu khách hỏi ship/đổi trả thì dùng shop_policy, không trả lời chung chung.
Nếu có pinned_product và khách hỏi "món đang ghim/đang xem/số này" thì ưu tiên tư vấn pinned_product.

Intent: ${intent}
Tên khách: ${item.user_name || 'Khách'}
Dữ liệu sản phẩm đã AI lọc: ${JSON.stringify(compactProduct(product, liveProduct))}
Pinned product hiện tại: ${JSON.stringify(pinnedContext || null)}
Shop policy: ${JSON.stringify({
  ship: cfg.shop_policy_ship || DEFAULT_SHIP_POLICY,
  return_policy: cfg.shop_policy_return || DEFAULT_RETURN_POLICY,
  note: cfg.shop_policy_note || ''
})}
Sự kiện/comment: ${JSON.stringify(item)}

Chỉ trả JSON hợp lệ, không markdown, đúng dạng: {"should_reply":true,"reply_type":"answer|welcome|thank_purchase|push","lines":["tin 1","tin 2"],"reason":"ngắn"}`;
  }

  function parseAiJsonText(text, limit = 1200) {
    let s = cleanText(text, limit)
      .replace(/^```(?:json)?/i, '')
      .replace(/```$/i, '')
      .trim();
    const start = s.indexOf('{');
    const end = s.lastIndexOf('}');
    if (start >= 0 && end > start) s = s.slice(start, end + 1);
    try { return JSON.parse(s); } catch (_) {}
    try { return JSON.parse(s.replace(/\\"/g, '"')); } catch (_) {}
    return null;
  }

  function customerMentionName(item) {
    const name = cleanText(item?.user_name || '', 40);
    if (!name || /^(Khách|TikTok LIVE|LIVE)$/i.test(name)) return '';
    if (/Tất cả bình luận|Tất cả hoạt động|Thêm vào giỏ|Bảng điều khiển|Phân tích LIVE|Flash Sale|Sản phẩm/i.test(name)) return '';
    return name.split(/\s+/).slice(0, 3).join(' ');
  }

  function normalizeAiLines(lines, item) {
    let out = (Array.isArray(lines) ? lines : []).flatMap(x => splitMessage(x)).filter(Boolean);
    out = out.filter(x => !/^\s*[{[]/.test(x) && !/"should_reply"|"reply_type"|"lines"/i.test(x)).slice(0, 2);
    const name = customerMentionName(item);
    if (name && out.length && !out.some(line => line.toLowerCase().includes(name.toLowerCase()))) {
      const prefix = `${name} ơi, `;
      out[0] = (prefix + out[0]).slice(0, 100);
    }
    return out.filter(x => x && x.length <= 100);
  }

  function productShortName(product, item) {
    const raw = cleanText(product?.product_name || item?.product_name || item?.product_no || '', 70);
    if (!raw) return '';
    return raw.replace(/\s+-\s+.*$/, '').slice(0, 48);
  }

  function livePriceText(liveProduct, product) {
    const live = cleanText(liveProduct?.price || liveProduct?.price_text || liveProduct?.sale_price || '', 40);
    if (live) return live;
    if (product?.base_min_price) {
      const min = fmt(product.base_min_price);
      const max = product.base_max_price && product.base_max_price !== product.base_min_price ? `-${fmt(product.base_max_price)}` : '';
      return `${min}${max}`;
    }
    return '';
  }

  function pickVariant(arr, seed, salt = 0) {
    if (!arr?.length) return '';
    return arr[Math.abs(seed + salt * 9973) % arr.length];
  }

  function localTemplateLine(intent, item, productText, price, hi, seed) {
    const priceBit = price ? `giá live ${price}` : 'giá live đang tốt';
    const productBit = productText || 'món này';
    const banks = {
      thank_purchase: {
        a: ['shop cảm ơn bạn đã chốt đơn', 'cảm ơn bạn đã ủng hộ shop', 'shop thấy đơn rồi, cảm ơn bạn', 'cảm ơn bạn đã săn deal live', 'đơn lên rồi, shop cảm ơn bạn', 'cảm ơn bạn đã tin shop', 'shop nhận đơn rồi, cảm ơn bạn', 'cảm ơn bạn đã mua hàng', 'chốt đơn nhanh quá, shop cảm ơn', 'shop cảm ơn bạn nhiều'],
        b: ['shop chuẩn bị đơn cẩn thận nha', 'chúc bạn nhận hàng thật ưng ý', 'đơn live được ưu tiên xử lý ạ', 'cần thêm món nào cứ nhắn shop', 'ưng hàng nhớ quay lại ủng hộ shop', 'shop đóng gói kỹ cho mình nhé', 'cả nhà thích thì chốt theo nha', 'mua thêm vị/số nào shop tư vấn liền', 'deal live đang tốt, cả nhà chốt sớm nha', 'shop xử lý đơn sớm nhất có thể']
      },
      cart_nudge: {
        a: ['đã thêm giỏ rồi', 'món trong giỏ đang có ưu đãi', `ưng ${productBit} rồi`, 'để trong giỏ là đúng món hot rồi', 'giỏ đã có hàng rồi'],
        b: ['bấm đặt luôn để giữ giá nha', 'chốt sớm kẻo hết deal ạ', `${priceBit}, chốt luôn nha`, 'đặt ngay trên live giúp shop nha', 'mua lúc live thường lợi nhất đó ạ']
      },
      product_interest: {
        a: [`${productBit} đang được quan tâm nhiều`, `đang xem ${productBit}`, `${productBit} hôm nay đang hot`, 'món này đang có nhiều khách xem', 'sản phẩm này đang lên đơn tốt'],
        b: ['cần giá/ship cứ hỏi shop nha', `${priceBit}, ưng thì chốt sớm nha`, 'cần tư vấn vị/số nào shop hỗ trợ', 'thích thì bấm đặt ngay trên live ạ', 'deal live có thể đổi nên chốt sớm nha']
      },
      welcome: {
        a: ['chào mừng bạn vào live', 'bạn vào đúng lúc có deal tốt', 'shop chào bạn nha', 'mời bạn xem live hôm nay', 'vào live rồi lướt deal cùng shop nha'],
        b: ['cần tư vấn món nào cứ nhắn shop', 'có ưu đãi hot đang chạy đó ạ', 'thích món nào cứ hỏi shop liền', 'shop đang hỗ trợ chốt đơn trên live', 'xem sản phẩm ghim để săn giá tốt nha']
      }
    };
    const bank = banks[intent] || banks.welcome;
    const line = `${hi}${pickVariant(bank.a, seed, 1)}, ${pickVariant(bank.b, seed, 2)}`;
    return line.replace(/\s+/g, ' ').trim();
  }

  function localReply(item, product, liveProduct, reason = 'local_fallback') {
    const name = customerMentionName(item);
    const hi = name ? `${name} ơi, ` : '';
    const pName = productShortName(product, item);
    const price = livePriceText(liveProduct, product);
    const qr = product?.ai_advice?.quick_replies || {};
    const facts = product?.ai_advice?.consult_facts || [];
    const factLine = facts.length ? cleanText(facts[0], 90) : '';
    const seed = Math.abs(hashText([item.id, item.user_name, item.content, item.type, Date.now() >> 18].join('|')));
    const pick = arr => arr[seed % arr.length];
    const productText = pName || cleanText(item.product_no || item.product_name || 'món này', 26);
    let lines = [];
    if (item._reply_intent === 'thank_purchase' || /^purchase$/i.test(item.type || '')) {
      lines = [localTemplateLine('thank_purchase', item, productText, price, hi, seed)];
    } else if (item._reply_intent === 'cart_nudge' || /^add_to_cart$/i.test(item.type || '')) {
      lines = [localTemplateLine('cart_nudge', item, productText, price, hi, seed)];
    } else if (item._reply_intent === 'product_interest' || /^view_product$/i.test(item.type || '')) {
      lines = [localTemplateLine('product_interest', item, productText, price, hi, seed)];
    } else if (item._reply_intent === 'welcome' || /^join$/i.test(item.type || '')) {
      lines = [localTemplateLine('welcome', item, productText, price, hi, seed)];
    } else if (/ship|phí|van chuyen|vận chuyển|freeship/i.test(item.content || '')) {
      const cfg = getConfigFromUI();
      lines = [qr.ship || cfg.shop_policy_ship || `${hi}phí ship TikTok sẽ hiện khi bạn bấm đặt hàng nhé`];
    } else if (/đổi|doi|trả|tra|hoàn|hoan|lỗi|loi|sai hàng|sai hang|bảo hành|bao hanh/i.test(item.content || '')) {
      const cfg = getConfigFromUI();
      lines = [qr.return || qr.returns || cfg.shop_policy_return || `${hi}shop hỗ trợ đổi trả theo chính sách TikTok nếu hàng lỗi/sai nha`];
    } else if (/giá|bao nhiêu|sale|giảm/i.test(item.content || '')) {
      lines = [qr.price || `${hi}${pName ? pName + ' ' : ''}${price ? 'đang khoảng ' + price : 'đang có giá live tốt'} nha`];
    } else if (/date|hạn|han|ngày|ngay|mới|moi/i.test(item.content || '')) {
      lines = [qr.date || (factLine ? `${hi}${factLine}` : `${hi}date shop sẽ kiểm tra trên sản phẩm live giúp mình nha`)];
    } else if (/combo|set|trùm|trum|mấy|may|bao nhiêu loại|bao nhieu loai/i.test(item.content || '')) {
      lines = [qr.combo || qr.flavor || (factLine ? `${hi}${factLine}` : `${hi}shop đang có nhiều phân loại, bạn xem sản phẩm ghim giúp shop nha`)];
    } else if (/vị|vi|loại|loai|chua|ngọt|ngot|cay|mặn|man/i.test(item.content || '')) {
      lines = [qr.flavor || (factLine ? `${hi}${factLine}` : `${hi}bạn thích vị nào shop tư vấn theo sản phẩm đang ghim nha`)];
    } else if (/chốt|mua|đặt/i.test(item.content || '')) {
      lines = [qr.order || `${hi}bạn bấm vào sản phẩm rồi chốt giúp shop nha`, `Live đang ưu đãi, hết lượt là giá có thể đổi đó ạ`];
    } else if (product?.ai_advice?.faq?.length) {
      lines = [product.ai_advice.faq[0].a];
    } else {
      lines = [`${hi}shop thấy câu hỏi rồi, để shop tư vấn ngay nha`];
    }
    return {
      should_reply: true,
      reply_type: item._reply_intent || 'local',
      lines: normalizeAiLines(lines, item),
      reason
    };
  }

  function rateLimitPauseMs(message) {
    const s = String(message || '');
    const retry = s.match(/retry in\s+([0-9.]+)s/i)?.[1] || s.match(/Please retry in\s+([0-9.]+)s/i)?.[1];
    if (retry) return Math.ceil(Number(retry) * 1000) + 5000;
    if (/quota|rate.?limit|429|RESOURCE_EXHAUSTED|exceeded/i.test(s)) return 65000;
    return 0;
  }

  async function callGeminiWithKey(cfg, key, item, product, liveProduct, pinnedContext = null) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    const body = {
      contents: [{ role: 'user', parts: [{ text: buildPrompt(item, product, liveProduct, cfg, pinnedContext) }] }],
      generationConfig: { temperature: 0.35, maxOutputTokens: 160, responseMimeType: 'application/json' }
    };
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.gemini_model)}:generateContent?key=${encodeURIComponent(key)}`;
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal });
    } catch (err) {
      if (err?.name === 'AbortError') throw new Error('Gemini timeout 6s');
      throw err;
    } finally {
      clearTimeout(timeout);
    }
    const json = await res.json();
    if (!res.ok) {
      const err = new Error(json?.error?.message || `Gemini ${res.status}`);
      err.retryAfterMs = rateLimitPauseMs(err.message);
      throw err;
    }
    const text = json?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim() || '';
    let parsed = parseAiJsonText(text);
    if (!parsed) {
      const rawLines = splitMessage(text);
      parsed = { should_reply: rawLines.length > 0, lines: rawLines, reason: rawLines.length ? 'raw_text' : 'parse_failed' };
    }
    parsed.lines = normalizeAiLines(parsed.lines || splitMessage(parsed.reply || ''), item);
    if (!parsed.lines.length) parsed.should_reply = false;
    return parsed;
  }

  function availableGeminiKeys(cfg) {
    const keys = Array.isArray(cfg.gemini_api_keys) && cfg.gemini_api_keys.length ? cfg.gemini_api_keys : splitGeminiKeys(cfg.gemini_api_key);
    const t = now();
    return keys.filter(key => !state.aiKeyPausedUntil[key] || state.aiKeyPausedUntil[key] <= t);
  }

  async function callGemini(cfg, item, product, liveProduct, pinnedContext = null) {
    const keys = availableGeminiKeys(cfg);
    if (!keys.length) {
      const waits = Object.values(state.aiKeyPausedUntil).filter(v => v > now());
      if (waits.length) state.aiPausedUntil = Math.min(...waits);
      throw Object.assign(new Error('all_gemini_keys_paused'), { retryAfterMs: Math.max(0, state.aiPausedUntil - now()) });
    }
    let lastErr = null;
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[(state.aiKeyIndex + i) % keys.length];
      try {
        const parsed = await callGeminiWithKey(cfg, key, item, product, liveProduct, pinnedContext);
        state.aiKeyIndex = (state.aiKeyIndex + i + 1) % keys.length;
        return parsed;
      } catch (err) {
        lastErr = err;
        const pause = err.retryAfterMs || rateLimitPauseMs(err.message);
        if (pause) {
          state.aiKeyPausedUntil[key] = now() + pause;
          continue;
        }
        throw err;
      }
    }
    const waits = Object.values(state.aiKeyPausedUntil).filter(v => v > now());
    if (waits.length) state.aiPausedUntil = Math.min(...waits);
    throw lastErr || new Error('Gemini unavailable');
  }

  function shouldProcess(item, cfg) {
    const key = feedKey(item);
    if (!isQueueableItem(item, cfg) || state.inFlight.has(key)) return false;
    if (!moduleCooldownReady(item, cfg)) return false;
    return true;
  }

  function lineSignature(lines) {
    return (Array.isArray(lines) ? lines : [])
      .map(x => normText(x, 120))
      .filter(Boolean)
      .join('|');
  }

  function aiAddsValue(localAi, ai) {
    if (!ai?.should_reply || !ai.lines?.length) return false;
    const localSig = lineSignature(localAi?.lines || []);
    const aiSig = lineSignature(ai.lines || []);
    if (!aiSig || localSig === aiSig) return false;
    if (localSig && (localSig.includes(aiSig) || aiSig.includes(localSig))) return false;
    return true;
  }

  function queueSkipReason(item, cfg) {
    const key = feedKey(item);
    if (!item?.id) return 'thiếu id';
    if (!key) return 'thiếu key';
    if (state.seen.has(key)) return 'đã gửi/đã xử lý';
    if (isBadFeedItem(item)) return 'lọc nhiễu DOM';
    if (detectRole(item) !== 'customer') return 'không phải khách';
    if (item.kind === 'comment' && !cfg.enable_comments) return 'tắt trả lời comment';
    if (item.kind !== 'comment' && !cfg.enable_events) return 'tắt trả lời event';
    const intent = itemReplyIntent(item, cfg);
    if (!intent) return 'không có intent trả lời';
    item._reply_intent = intent;
    item._reply_module = moduleOfItem(item);
    return '';
  }

  function isQueueableItem(item, cfg) {
    return !queueSkipReason(item, cfg);
  }

  function pushSkipLogOnce(item, module, reason) {
    if (!reason) return;
    const key = `${module}|${feedKey(item)}|${reason}`;
    if (state.skipLogged.has(key)) return;
    state.skipLogged.add(key);
    if (state.skipLogged.size > 400) state.skipLogged = new Set(Array.from(state.skipLogged).slice(-200));
    pushProcessLog(`skip ${module}: ${reason} | ${item?.user_name || 'khách'} | ${cleanText(item?.content || item?.text || item?.type || '', 70)}`);
  }

  function moduleCooldownReady(item, cfg) {
    const module = item._reply_module || moduleOfItem(item);
    const userKey = item.user_name || item.user_id || 'unknown';
    const userMap = state.lastModuleUserReply[module] || {};
    if (now() - (userMap[userKey] || 0) < moduleUserCooldownSec(module, cfg) * 1000) return false;
    if (now() - (state.lastModuleReply[module] || 0) < moduleGlobalCooldownSec(module, cfg) * 1000) return false;
    return true;
  }

  function actionPriority(item) {
    if (/^purchase$/i.test(item?.type || '')) return 0;
    if (item?.kind === 'comment') return 1;
    if (/^add_to_cart$/i.test(item?.type || '')) return 2;
    if (/^view_product$/i.test(item?.type || '')) return 3;
    if (/^join$/i.test(item?.type || '')) return 4;
    return 9;
  }

  async function sendLinesUnlocked(lines) {
    const tabs = await chrome.tabs.query({ url: ['https://shop.tiktok.com/workbench/live/*', 'https://shop.tiktok.com/streamer/live/*'] });
    if (!tabs.length) throw new Error('Chưa mở tab live shop.tiktok.com');
    const liveTabs = tabs.sort((a, b) => {
      const au = a.url || '';
      const bu = b.url || '';
      const as = /\/streamer\/live\/product\/dashboard/i.test(au) ? 0 : /\/streamer\/live\//i.test(au) ? 1 : 2;
      const bs = /\/streamer\/live\/product\/dashboard/i.test(bu) ? 0 : /\/streamer\/live\//i.test(bu) ? 1 : 2;
      return as - bs;
    });
    for (const line of lines) {
      const safeLine = cleanText(line, 100);
      if (!safeLine || /^\s*[{[]/.test(safeLine) || /"should_reply"|"reply_type"|"lines"/i.test(safeLine)) continue;
      let sent = false;
      let lastError = '';
      for (const tab of liveTabs) {
        try {
          const resp = await chrome.tabs.sendMessage(tab.id, { type: 'STONK_AUTO_CHAT_SEND', content: safeLine });
          if (resp?.ok) {
            sent = true;
            break;
          }
          lastError = resp?.error || 'Gửi chat thất bại';
        } catch (err) {
          lastError = err.message || String(err);
        }
      }
      if (!sent) throw new Error(lastError || 'Gửi chat thất bại');
      await new Promise(r => setTimeout(r, 1200));
    }
  }

  async function sendLines(lines) {
    const job = state.sendLock.then(() => sendLinesUnlocked(lines));
    state.sendLock = job.catch(() => {});
    return job;
  }

  async function processItem(item) {
    const cfg = getConfigFromUI();
    if (!shouldProcess(item, cfg)) {
      const reason = queueSkipReason(item, cfg) || 'cooldown/chưa sẵn sàng';
      pushSkipLogOnce(item, moduleOfItem(item), reason);
      return;
    }
    await pushProcessLog(`xử lý ${moduleOfItem(item)}: ${item.user_name || 'khách'} | ${cleanText(item.content || item.text || item.type || '', 80)}`);
    const base = await loadBase(cleanText($('shop-id').value)) || state.parsedBase || { products: [] };
    const itemKey = feedKey(item);
    state.inFlight.add(itemKey);
    const liveStore = await get([K.liveProducts, K.pinnedProduct]);
    const liveProducts = liveStore[K.liveProducts] || [];
    const pinnedContext = liveStore[K.pinnedProduct] || null;
    let product = findProduct(base, item);
    const liveProduct = findLiveProduct(liveProducts, product, item);
    if (!product && liveProduct) {
      product = findProduct(base, {
        ...item,
        product_id: liveProduct.product_id || liveProduct.id,
        product_name: liveProduct.name || liveProduct.title || liveProduct.product_name,
        product_no: liveProduct.product_no || item.product_no
      });
    }
    if (product) {
      await pushProcessLog(`base ok: ${cleanText(product.product_name || product.product_id, 70)}`);
    } else if (item.product_no || item.product_name || item.content) {
      await pushProcessLog(`base miss: ${cleanText(item.product_no || item.product_name || item.content, 70)}`);
    }
    const decision = { id: `${item.id}_${now()}`, item, product_id: product?.product_id || '', created_at: now(), status: 'suggesting' };
    try {
      let ai;
      const localAi = localReply(item, product, liveProduct, !needsAiReply(item) ? 'local_action_template' : 'local_fast_first');
      if (cfg.reply_mode === 'auto_safe' && localAi?.should_reply && localAi.lines?.length) {
        const fastDelay = Math.min(1200, sendDelayMs(item, cfg));
        if (fastDelay > 0) await new Promise(r => setTimeout(r, fastDelay));
        await sendLines(localAi.lines);
        state.lastToolActionAt = now();
        await pushProcessLog(`đã gửi local nhanh: ${item.user_name || 'khách'} | ${localAi.lines.length} tin`);
      }
      if (!needsAiReply(item) || !cfg.gemini_api_keys?.length || now() < state.aiPausedUntil) {
        await pushProcessLog(`local reply: ${item.user_name || 'khách'}`);
        ai = cfg.reply_mode === 'auto_safe' ? { should_reply: false, lines: [], reason: 'local_already_sent' } : localAi;
      } else {
        try {
          await pushProcessLog(`chờ AI: ${item.user_name || 'khách'}`);
          ai = await callGemini(cfg, item, product, liveProduct, pinnedContext);
          if (cfg.reply_mode === 'auto_safe' && !aiAddsValue(localAi, ai)) {
            ai = { should_reply: false, lines: [], reason: 'AI trùng hoặc không bổ sung hơn local reply' };
          }
        } catch (err) {
          const pause = err.retryAfterMs || rateLimitPauseMs(err.message);
          if (pause) state.aiPausedUntil = now() + pause;
          await pushProcessLog(`AI lỗi, dùng local: ${cleanText(err.message || err, 80)}`);
          ai = cfg.reply_mode === 'auto_safe'
            ? { should_reply: false, lines: [], reason: 'local_already_sent_ai_error' }
            : localReply(item, product, liveProduct, pause ? `ai_rate_limited_${Math.round(pause / 1000)}s` : 'ai_error_local');
        }
      }
      if (!ai.should_reply || !ai.lines.length) {
        if (cfg.reply_mode === 'auto_safe' && localAi?.should_reply) {
          decision.lines = localAi.lines;
          decision.reason = localAi.reason || 'local_fast_first';
          decision.status = 'sent';
          state.seen.add(itemKey);
          const userKey = item.user_name || item.user_id || 'unknown';
          const module = item._reply_module || moduleOfItem(item);
          state.lastUserReply[userKey] = now();
          state.lastGlobalReply = now();
          if (!state.lastModuleUserReply[module]) state.lastModuleUserReply[module] = {};
          state.lastModuleUserReply[module][userKey] = now();
          state.lastModuleReply[module] = now();
          if (item._reply_intent === 'welcome') state.lastWelcomeReply = now();
          await pushDecision(decision);
        }
        await pushProcessLog(`không có nội dung AI bổ sung: ${item.user_name || 'khách'}`);
        return;
      }
      decision.lines = ai.lines;
      decision.reason = ai.reason || '';
      decision.status = cfg.reply_mode === 'auto_safe' ? 'queued' : 'suggested';
      if (cfg.reply_mode === 'auto_safe') {
        const delay = localAi?.should_reply ? 800 : sendDelayMs(item, cfg);
        if (delay > 0) await new Promise(r => setTimeout(r, delay));
        await sendLines(ai.lines);
        decision.status = 'sent';
        state.seen.add(itemKey);
        await pushProcessLog(`đã gửi: ${item.user_name || 'khách'} | ${ai.lines.length} tin`);
      } else {
        state.seen.add(itemKey);
      }
      const userKey = item.user_name || item.user_id || 'unknown';
      state.lastUserReply[userKey] = now();
      state.lastGlobalReply = now();
      const module = item._reply_module || moduleOfItem(item);
      if (!state.lastModuleUserReply[module]) state.lastModuleUserReply[module] = {};
      state.lastModuleUserReply[module][userKey] = now();
      state.lastModuleReply[module] = now();
      state.lastToolActionAt = now();
      if (item._reply_intent === 'welcome') state.lastWelcomeReply = now();
      await pushDecision(decision);
    } catch (e) {
      decision.status = 'error';
      decision.error = e.message || String(e);
      await pushProcessLog(`lỗi gửi: ${cleanText(decision.error, 100)}`);
      if (getConfigFromUI().reply_mode === 'auto_safe') state.seen.delete(itemKey);
      await pushDecision(decision);
    } finally {
      state.inFlight.delete(itemKey);
    }
  }

  async function pushDecision(decision) {
    const d = await get(K.decisions);
    const list = [decision, ...((d[K.decisions] || []).slice(0, 79))];
    await set({ [K.decisions]: list });
    renderDecisions(list);
  }

  function compactEventText(item) {
    const user = cleanText(item?.user_name || '', 60);
    const product = cleanText(item?.product_no || item?.product_name || '', 40);
    const content = cleanText(item?.content || item?.text || '', 160);
    if (/^view_product$/i.test(item?.type || '')) return cleanText(`${user} đang xem ${product || 'sản phẩm'}`, 120);
    if (/^add_to_cart$/i.test(item?.type || '')) return cleanText(`${user} thêm giỏ ${product || 'sản phẩm'}`, 120);
    if (/^purchase$/i.test(item?.type || '')) return cleanText(`${user} đã mua ${product || ''}`, 120);
    if (/^join$/i.test(item?.type || '')) return cleanText(`${user} vừa vào live`, 120);
    return content;
  }

  function compactFeedText(item, id) {
    if (id === 'event-list') return compactEventText(item);
    return cleanText(item?.content || item?.text || item?.product_name || item?.type || '', 160);
  }

	  function renderFeed(id, items, force = false) {
	    const visible = displayFeedItems(items).slice(0, 40);
	    const signature = visible.map(x => feedKey(x)).join('|');
	    if (!force && state.lastRenderSignatures[id] === signature) return;
	    state.lastRenderSignatures[id] = signature;
	    $(id).innerHTML = visible.map(x => `
      <div class="feed-item role-${detectRole(x) === 'shop' ? 'shop' : 'customer'}" title="${esc((x.user_name || '') + ': ' + compactFeedText(x, id))}">
        <div class="feed-line">
          <span class="feed-name role-${detectRole(x) === 'shop' ? 'shop' : 'customer'}">${esc(x.user_name || x.type || x.kind || 'LIVE')}</span>
          <span class="feed-sep">:</span>
          <span class="feed-text">${esc(compactFeedText(x, id))}</span>
        </div>
        <span class="time">${esc(formatTime(x.captured_at || x.created_at || x.timestamp || x.ts))}</span>
        <span class="feed-kind">${esc(detectRole(x) === 'shop' ? 'Host' : 'Khách')}</span>
      </div>
    `).join('') || '<div class="meta">Chưa có dữ liệu. Mở tab LIVE để sniffer bắt.</div>';
  }

	  function renderPurchases(items, force = false) {
	    const visible = dedupeFeedItems(items).filter(x => /^purchase$/i.test(x.type || '')).slice(0, 2);
	    const signature = visible.map(x => feedKey(x)).join('|');
	    if (!force && state.lastRenderSignatures.purchase === signature) return;
	    state.lastRenderSignatures.purchase = signature;
	    $('purchase-list').innerHTML = visible.map(x => {
      const content = cleanText(x.content || x.text || '', 160);
      const price = content.match(/\|\s*([\d.,]+đ)/i)?.[1] || content.match(/([\d.,]+đ)/i)?.[1] || '';
      const productNo = x.product_no || content.match(/Số\s*\d+/i)?.[0] || '';
      return `<div class="purchase-row" title="${esc(content)}"><strong>${esc(x.user_name || 'Khách')}</strong> đã mua ${esc(productNo)} ${price ? `<span class="price">${esc(price)}</span>` : ''}</div>`;
    }).join('') || '<div class="meta">Chưa có đơn mới.</div>';
  }

	  function renderDecisions(items, force = false) {
	    const visible = (items || []).slice(0, 40);
	    const signature = visible.map(x => `${x.id || ''}:${x.status || ''}:${(x.lines || []).join('|')}`).join('||');
	    if (!force && state.lastRenderSignatures.decisions === signature) return;
	    state.lastRenderSignatures.decisions = signature;
	    $('decision-list').innerHTML = visible.map(x => `
      <div class="decision-item" data-id="${esc(x.id)}">
        <div class="item-head">
          <strong>${esc(x.item?.user_name || x.item?.type || 'AI')}</strong>
          <span class="time">${esc(formatTime(x.created_at || x.sent_at))}</span>
        </div>
        <div class="meta">${esc(x.status)} ${x.reason ? '| ' + esc(x.reason) : ''}</div>
        <div class="reply-lines">${(x.lines || []).map(line => `<div class="reply-line">${esc(line)} <span class="meta">(${line.length}/100)</span></div>`).join('')}</div>
        ${x.error ? `<div class="meta">${esc(x.error)}</div>` : ''}
        ${(x.lines || []).length && x.status !== 'sent' ? `<div class="decision-actions"><button class="btn-send-suggestion" data-id="${esc(x.id)}">Gửi gợi ý</button></div>` : ''}
      </div>
    `).join('') || '<div class="meta">Chưa có gợi ý.</div>';
  }

	  function renderProcessLog(items, force = false) {
	    const el = $('process-log-list');
	    if (!el) return;
	    const visible = (items || []).slice(0, 4);
	    const signature = visible.map(x => `${x.ts || ''}:${x.message || ''}`).join('|');
	    if (!force && state.lastRenderSignatures.processLog === signature) return;
	    state.lastRenderSignatures.processLog = signature;
	    el.innerHTML = visible.map(x => `
      <div class="process-log-item" title="${esc(x.message || '')}">
        <b>${esc(formatTime(x.ts || x.created_at || now()))}</b> ${esc(x.message || '')}
      </div>
    `).join('') || '<div class="process-log-item">Chưa có log xử lý.</div>';
  }

	  async function flushProcessLogBuffer() {
	    const pending = state.processLogBuffer.splice(0, state.processLogBuffer.length);
	    state.processLogFlushTimer = null;
	    if (!pending.length) return;
	    const d = await get(K.processLog);
	    const list = [...pending.reverse(), ...((d[K.processLog] || []).slice(0, 80 - pending.length))].slice(0, 80);
	    await set({ [K.processLog]: list });
	    renderProcessLog(list);
	  }

	  function pushProcessLog(message) {
	    const msg = cleanText(message, 180);
	    if (!msg) return;
	    state.processLogBuffer.push({ ts: now(), message: msg });
	    if (state.processLogBuffer.length > 20) state.processLogBuffer = state.processLogBuffer.slice(-20);
	    if (!state.processLogFlushTimer) state.processLogFlushTimer = setTimeout(() => {
	      flushProcessLogBuffer().catch(() => {});
	    }, 450);
	  }

  async function sendDecisionById(id) {
    const d = await get(K.decisions);
    const list = d[K.decisions] || [];
    const item = list.find(x => x.id === id);
    if (!item?.lines?.length) return;
    try {
      await sendLines(item.lines);
      item.status = 'sent';
      item.sent_at = now();
    } catch (e) {
      item.status = 'error';
      item.error = e.message || String(e);
    }
    await set({ [K.decisions]: list });
    renderDecisions(list);
  }

  function enqueueModule(module, items, cfg) {
    const queue = state.queues[module] || [];
    const ordered = [...(items || [])].sort((a, b) => (a.captured_at || 0) - (b.captured_at || 0));
    for (const item of ordered) {
      item._reply_module = module;
      if (state.startedAt && Number(item.captured_at || item.created_at || item.timestamp || item.ts || 0) < state.startedAt - 1500) continue;
      const skipReason = queueSkipReason(item, cfg);
      if (skipReason) {
        if (module === 'chat' || module === 'purchase') pushSkipLogOnce(item, module, skipReason);
        continue;
      }
      const key = feedKey(item);
      if (state.queued.has(key) || state.inFlight.has(key) || state.seen.has(key)) continue;
      const userKey = cleanText(item.user_name || item.user_id || 'unknown', 80);
      if (module === 'event' && now() - (state.lastEventQueueByUser[userKey] || 0) < 60000) {
        state.seen.add(key);
        pushProcessLog(`skip event ${userKey}: khóa 60s`);
        continue;
      }
      if (module === 'event') state.lastEventQueueByUser[userKey] = now();
      state.queued.add(key);
      queue.push(item);
      pushProcessLog(`queue ${module}: ${userKey} | ${cleanText(item.content || item.text || item.type || '', 80)}`);
    }
    state.queues[module] = queue.slice(-80);
  }

  function resetRuntimeQueues() {
    state.inFlight.clear();
    state.queued.clear();
    state.queues = { chat: [], purchase: [], event: [] };
    state.moduleBusy = { chat: false, purchase: false, event: false };
    state.lastEventQueueByUser = {};
    state.skipLogged.clear();
  }

  async function primeRunBaseline() {
    const d = await get([K.comments, K.events]);
    const comments = dedupeFeedItems(d[K.comments] || []);
    const events = dedupeFeedItems(d[K.events] || []);
    [...comments, ...events].forEach(item => {
      const key = feedKey(item);
      if (key) state.seen.add(key);
    });
    state.lastFeedSignature = [...comments, ...events].slice(0, 60).map(x => feedKey(x)).join('|');
    state.lastTikTokActionAt = now();
    state.lastToolActionAt = now();
  }

  function moduleHasPriorityWork() {
    return (state.queues.chat?.length || 0) > 0 || (state.queues.purchase?.length || 0) > 0 ||
      state.moduleBusy.chat || state.moduleBusy.purchase;
  }

  function eventQuietEnough() {
    const t = now();
    return t - state.lastTikTokActionAt >= 15000 && t - state.lastToolActionAt >= 15000 && !moduleHasPriorityWork();
  }

  async function pumpModule(module) {
    if (!state.running || state.moduleBusy[module]) return;
    if (module === 'event' && !eventQuietEnough()) return;
    const queue = state.queues[module] || [];
    while (state.running && queue.length) {
      if (module === 'event' && !eventQuietEnough()) break;
      const item = queue[0];
      const key = feedKey(item);
      if (!key || state.seen.has(key) || isBadFeedItem(item) || detectRole(item) !== 'customer') {
        if (module === 'chat' || module === 'purchase') pushSkipLogOnce(item, module, !key ? 'thiếu key' : state.seen.has(key) ? 'đã gửi/đã xử lý' : isBadFeedItem(item) ? 'lọc nhiễu DOM' : 'không phải khách');
        queue.shift();
        state.queued.delete(key);
        continue;
      }
      const cfg = getConfigFromUI();
      const skipReason = queueSkipReason(item, cfg);
      if (skipReason) {
        if (module === 'chat' || module === 'purchase') pushSkipLogOnce(item, module, skipReason);
        queue.shift();
        state.queued.delete(key);
        continue;
      }
      if (!moduleCooldownReady(item, cfg)) break;
      state.moduleBusy[module] = true;
      queue.shift();
      state.queued.delete(key);
      try {
        await processItem(item);
      } finally {
        state.moduleBusy[module] = false;
      }
      if (module !== 'purchase') break;
    }
  }

  function pumpQueues() {
    pumpModule('purchase');
    pumpModule('chat');
    pumpModule('event');
  }

	  async function refreshLive() {
	    if (state.refreshing) return;
	    state.refreshing = true;
	    try {
	      const d = await get([K.comments, K.events, K.purchases, K.liveCtx, K.hostNames, K.liveRunner, 'lb_room_id', 'lb_ec_streamer_key', 'lb_last_chat_key', 'lb_room_id_ts']);
      const runner = d[K.liveRunner] || {};
      if (runner.desired && !state.running) {
        state.running = true;
        state.startedAt = now();
        resetRuntimeQueues();
        await primeRunBaseline();
        updateRunUi(true);
        pushProcessLog('Auto Chat chạy theo LIVE từ tab Live');
      }
      if (runner.desired === false && state.running && runner.source === 'live_tab') { state.running = false; updateRunUi(false); }
      if (document.hidden && !state.running) return;
	      if (Array.isArray(d[K.hostNames])) state.hostNames = d[K.hostNames];
	      const storedComments = d[K.comments] || [];
	      const rawPublicComments = storedComments.filter(x => cleanText(x?.source || '', 80).includes('public_live_dom'));
	      const rawSellerComments = storedComments.filter(x => !cleanText(x?.source || '', 80).includes('public_live_dom'));
	      const rawEvents = d[K.events] || [];
	      const publicComments = dedupeFeedItems(rawPublicComments);
	      const sellerComments = dedupeFeedItems(rawSellerComments);
	      const comments = publicComments.length ? publicComments : sellerComments;
	      const allEvents = dedupeFeedItems(rawEvents);
	      const purchases = allEvents.filter(x => /^purchase$/i.test(x.type || ''));
	      const visiblePurchases = dedupeFeedItems(d[K.purchases] || []).filter(x => /^purchase$/i.test(x.type || ''));
	      const events = allEvents.filter(x => !/^purchase$/i.test(x.type || ''));
	      const cleanup = {};
	      const cleanStoredComments = dedupeFeedItems([...rawPublicComments, ...rawSellerComments]);
	      if (!sameIds(cleanStoredComments, storedComments)) cleanup[K.comments] = cleanStoredComments.slice(0, 160);
	      if (!sameIds(allEvents, rawEvents)) cleanup[K.events] = allEvents.slice(0, 120);
	      if (Object.keys(cleanup).length) await set(cleanup);
      const skipRender = document.hidden;
      if (!skipRender) {
	        $('comment-count').textContent = comments.length;
	        $('event-count').textContent = events.length;
	        if ($('purchase-count')) $('purchase-count').textContent = visiblePurchases.length || purchases.length;
		      if ($('comment-start-time') && !state.lastPerfTickAt) $('comment-start-time').textContent = publicComments.length ? 'Public LIVE' : 'Seller DOM dự phòng';
		      if ($('purchase-list')) renderPurchases(visiblePurchases.length ? visiblePurchases : purchases);
		      renderFeed('comment-list', comments);
		      renderFeed('event-list', events);
		      updateSendStatus(d);
      }
	      if (d[K.liveCtx]?.shopId && !$('shop-id').value) $('shop-id').value = d[K.liveCtx].shopId;
		    const feedSignature = [...comments, ...purchases, ...events].slice(0, 40).map(x => feedKey(x)).join('|');
		    if (feedSignature && feedSignature !== state.lastFeedSignature) {
		      state.lastFeedSignature = feedSignature;
	      state.lastTikTokActionAt = now();
	      pushProcessLog(`bắt feed: ${comments.length} cmt | ${purchases.length} mua | ${events.length} event`);
	    }
	    if (!skipRender && $('comment-start-time') && now() - state.lastPerfTickAt > 2500) {
	      state.lastPerfTickAt = now();
	      const newestTs = [...comments, ...purchases, ...events]
	        .map(x => Number(x.captured_at || x.created_at || x.timestamp || x.ts || 0))
	        .filter(Boolean)
	        .sort((a, b) => b - a)[0] || 0;
	      const ageText = newestTs ? `${Math.max(0, Math.round((now() - newestTs) / 1000))}s trước` : 'chưa có feed';
	      const sourceText = publicComments.length ? 'Public LIVE' : 'Seller DOM';
	      $('comment-start-time').textContent = `${sourceText} · mới ${ageText} · UI tiết kiệm`;
	    }
	      if (state.running) {
	        const byTimeDesc = (a, b) => (b.captured_at || b.created_at || b.timestamp || b.ts || 0) - (a.captured_at || a.created_at || a.timestamp || a.ts || 0);
	        const cfg = getConfigFromUI();
	        const purchaseQueueItems = dedupeFeedItems([...(visiblePurchases || []), ...(purchases || [])]);
	        enqueueModule('purchase', purchaseQueueItems.sort(byTimeDesc).slice(0, 20), cfg);
	        enqueueModule('chat', comments.sort(byTimeDesc).slice(0, 20), cfg);
	        enqueueModule('event', events.filter(x => /^(add_to_cart|view_product|join)$/i.test(x.type || '')).sort(byTimeDesc).slice(0, 20), cfg);
	        pumpQueues();
	      }
	    } finally {
	      state.refreshing = false;
	    }
	  }

  function updateSendStatus(d) {
    const room = cleanText(d?.lb_room_id || d?.[K.liveCtx]?.roomId || '', 40);
    const key = cleanText(d?.lb_ec_streamer_key || d?.lb_last_chat_key || '', 80);
    if ($('room-status')) $('room-status').textContent = room ? `có ${room.slice(-6)}` : 'chưa có';
    if ($('stream-key-status')) $('stream-key-status').textContent = key ? `có ${key.slice(0, 4)}...` : 'chưa có';
    if ($('send-mode-status')) $('send-mode-status').textContent = key ? 'API tab LIVE' : 'DOM tab LIVE';
  }

  function updateRunUi(on) {
    $('run-status').textContent = on ? 'Đang chạy' : 'Tắt';
    $('run-status').classList.toggle('off', !on);
    $('btn-toggle-run').textContent = on ? 'Tắt bot' : 'Bật bot';
    $('btn-stop').textContent = on ? 'Dừng gửi' : 'Bật gửi';
    $('btn-stop').classList.toggle('danger-btn', on);
    $('btn-stop').classList.toggle('success-btn', !on);
  }

  async function setRunning(on, opts = {}) {
    state.running = on;
    const cfg = getConfigFromUI();
    if (!opts.silentRunner) {
      await set({ [K.liveRunner]: { desired: !!on, lite_mode: cfg.auto_chat_lite_mode !== false, updated_at: now(), source: 'auto_chat_tab' } });
    }
    if (on) {
      state.startedAt = now();
      resetRuntimeQueues();
      await primeRunBaseline();
      try {
	        if (!$('auto-chat-lite-mode')?.checked && $('auto-open-live-tab')?.checked && $('public-live-url')) await openPublicLive();
      } catch (err) {
        await pushProcessLog(`không mở được public live: ${cleanText(err.message || err, 80)}`);
      }
      try {
        await sendLines(['AI Chat Bot Stonk bắt đầu !']);
        state.lastToolActionAt = now();
      } catch (err) {
        await pushDecision({
          id: `startup_${now()}`,
          item: { user_name: 'Hệ thống' },
          created_at: now(),
          status: 'error',
          reason: 'startup_send',
          error: err.message || String(err),
          lines: ['AI Chat Bot Stonk bắt đầu !']
        });
      }
    } else {
      resetRuntimeQueues();
    }
    updateRunUi(on);
  }

  function setSettingsOpen(open) {
    document.body.classList.toggle('settings-open', !!open);
  }

  async function clearOldLogs() {
    state.seen.clear();
    state.inFlight.clear();
    state.queued.clear();
    state.queues = { chat: [], purchase: [], event: [] };
    state.moduleBusy = { chat: false, purchase: false, event: false };
    state.lastUserReply = {};
    state.lastGlobalReply = 0;
    state.lastModuleReply = { chat: 0, purchase: 0, event: 0 };
    state.lastModuleUserReply = { chat: {}, purchase: {}, event: {} };
    state.lastWelcomeReply = 0;
	    state.lastTikTokActionAt = 0;
	    state.lastToolActionAt = 0;
	    state.processLogBuffer = [];
	    if (state.processLogFlushTimer) {
	      clearTimeout(state.processLogFlushTimer);
	      state.processLogFlushTimer = null;
	    }
		    state.lastFeedSignature = '';
		    state.lastRenderSignatures = {};
    state.startedAt = state.running ? now() : 0;
    state.liveStartText = '';
    await set({
      [K.comments]: [],
      [K.events]: [],
      [K.decisions]: [],
      [K.processLog]: [],
      [K.purchases]: []
    });
    $('comment-count').textContent = '0';
    $('event-count').textContent = '0';
    if ($('purchase-count')) $('purchase-count').textContent = '0';
    if ($('comment-start-time')) $('comment-start-time').textContent = '';
	    if ($('purchase-list')) renderPurchases([], true);
	    renderFeed('comment-list', [], true);
	    renderFeed('event-list', [], true);
	    renderDecisions([], true);
	    renderProcessLog([], true);
    try {
      const tabs = await chrome.tabs.query({ url: ['https://shop.tiktok.com/workbench/live/*', 'https://shop.tiktok.com/streamer/live/*'] });
      tabs.forEach(tab => chrome.tabs.sendMessage(tab.id, { type: 'STONK_AUTO_CHAT_RESET_DOM_BASELINE' }, () => {}));
    } catch (_) {}
  }

  function bind() {
    $('btn-parse-file').addEventListener('click', () => parseSelectedFile().catch(e => { $('base-preview').textContent = e.message; }));
    $('btn-save-base').addEventListener('click', async () => {
      const btn = $('btn-save-base');
      try {
        btn.disabled = true;
        $('base-status').textContent = 'AI đang lọc';
        await saveBaseForShop();
      } catch (e) {
        $('base-preview').textContent = e.message || String(e);
        $('base-status').textContent = 'AI lỗi';
      } finally {
        btn.disabled = !(state.parsedBase?.products?.length);
      }
    });
    $('btn-save-config').addEventListener('click', () => saveConfig());
    $('btn-open-public-live').addEventListener('click', () => openPublicLive().catch(e => {
      $('public-live-status').textContent = e.message || String(e);
      $('public-live-status').classList.add('warn');
    }));
    $('btn-open-streamer-live')?.addEventListener('click', () => openStreamerLive().catch(e => {
      $('public-live-status').textContent = e.message || String(e);
      $('public-live-status').classList.add('warn');
    }));
    $('decision-list').addEventListener('click', e => {
      const btn = e.target.closest('.btn-send-suggestion');
      if (btn?.dataset?.id) sendDecisionById(btn.dataset.id);
    });
    $('btn-use-live-shop').addEventListener('click', async () => {
      const ctx = (await get(K.liveCtx))[K.liveCtx] || {};
      $('shop-id').value = ctx.shopId || ctx.shop_id || '';
    });
    $('btn-toggle-run').addEventListener('click', async () => {
      await saveConfig();
      await setRunning(!state.running);
    });
    $('btn-stop').addEventListener('click', async () => {
      if (!state.running && $('reply-mode')) $('reply-mode').value = 'auto_safe';
      await saveConfig();
      await setRunning(!state.running);
    });
    $('btn-refresh').addEventListener('click', refreshLive);
    $('btn-clear-log').addEventListener('click', clearOldLogs);
    $('btn-open-settings').addEventListener('click', () => setSettingsOpen(true));
    $('btn-close-settings').addEventListener('click', () => setSettingsOpen(false));
    $('settings-backdrop').addEventListener('click', () => setSettingsOpen(false));
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') setSettingsOpen(false);
    });
  }

  (async function init() {
    bind();
    await loadConfig();
    await setRunning(false, { silentRunner: true });
    await refreshLive();
	    state.timer = setInterval(refreshLive, 1800);
  })();
})();
